import { describe, expect, it } from 'vitest';
import {
  companyInputSchema,
  customerInputSchema,
  equipmentInputSchema,
  OS_STATUSES,
  schemas,
  type OsStatusKey,
  type Permission,
} from '@enova/contracts';
import { AppError, localBounds } from '@enova/core';
import { setup, withAdmin, type Env } from './helpers';

type Ctx = Awaited<ReturnType<typeof withAdmin>>['ctx'];

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return e instanceof AppError ? e.code : String(e);
  }
};

async function base(env: Env, ctx: Ctx) {
  const c = await env.customers.create(
    ctx,
    schemas['customers.create'].parse({ data: customerInputSchema.parse({ name: 'João da Silva', phone: '11987654321' }) }),
  );
  const e = await env.equipment.create(
    ctx,
    equipmentInputSchema.parse({ customerId: c.id, type: 'notebook', brand: 'Dell', model: 'Inspiron 15', password: 'senha123' }),
  );
  return { c, e };
}

const openInput = (customerId: string, equipmentId: string, extra: Record<string, unknown> = {}) =>
  schemas['orders.open'].parse({
    customerId,
    equipmentId,
    reportedDefect: 'Não liga depois que caiu café no teclado.',
    inspection: { generalCondition: 'regular', items: [{ key: 'liquido', note: 'teclado' }], accessories: [{ key: 'carregador' }] },
    ...extra,
  });

const move = (env: Env, ctx: Ctx, id: string, version: number, to: OsStatusKey, extra: Record<string, unknown> = {}) =>
  env.orders.changeStatus(ctx, schemas['orders.changeStatus'].parse({ id, version, to, ...extra }));

async function employee(env: Env, admin: Ctx, permissions: Permission[]) {
  await env.users.create(admin, { name: 'Maria', username: 'maria', email: null, role: 'funcionario', password: '1234', permissions });
  const s = await env.auth.login({ login: 'maria', password: '1234', keepConnected: false });
  return (await env.auth.resolve(s.token)).ctx;
}

describe('configuração dos status', () => {
  it('tem os 11 status oficiais e Recusada (pedido do Scharlles) com as cores oficiais', () => {
    expect(OS_STATUSES.map((s) => [s.label, s.color])).toEqual([
      ['Aguardando avaliação', '#64748B'],
      ['Em avaliação', '#2563EB'],
      ['Aguardando aprovação', '#D97706'],
      ['Serviço em andamento', '#7C3AED'],
      ['Aguardando peça', '#C2410C'],
      ['Em testes', '#0891B2'],
      ['Serviço concluído', '#0D9488'],
      ['Cliente avisado', '#16A34A'],
      ['Pronta para retirada', '#65A30D'],
      ['Entregue', '#166534'],
      ['Recusada', '#9F1239'],
      ['Cancelada', '#DC2626'],
    ]);
  });

  it('cancelamento exige justificativa', () => {
    const id = '0190f5c2-0000-7000-8000-000000000000';
    expect(schemas['orders.changeStatus'].safeParse({ id, version: 1, to: 'cancelada' }).success).toBe(false);
    expect(schemas['orders.changeStatus'].safeParse({ id, version: 1, to: 'cancelada', note: 'Cliente desistiu' }).success).toBe(true);
  });
});

describe('ordens de serviço', () => {
  it('abre com número sequencial, avaliação de entrada e histórico', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const { c, e } = await base(env, ctx);
    const os1 = await env.orders.open(ctx, openInput(c.id, e.id));
    const e2 = await env.equipment.create(ctx, equipmentInputSchema.parse({ customerId: c.id, type: 'console', brand: 'Sony' }));
    const os2 = await env.orders.open(ctx, openInput(c.id, e2.id));
    expect([os1.number, os2.number]).toEqual([1, 2]);
    expect(os1.status).toBe('aguardando_avaliacao');

    const d = await env.orders.get(ctx, os1.id);
    expect(d.inspection).toMatchObject({
      generalCondition: 'regular',
      serviceOrderId: os1.id,
      items: [{ key: 'liquido', note: 'teclado' }],
    });
    expect(d.events.map((x) => x.kind).sort()).toEqual(['abertura', 'avaliacao']);
    expect(d.nextStatuses).toEqual(['em_avaliacao', 'cancelada']);
    // a avaliação da OS também aparece no equipamento
    expect((await env.equipment.get(ctx, e.id)).inspections).toHaveLength(1);
    // e a abertura aparece no histórico do cliente
    expect((await env.customers.history(ctx, c.id)).map((h) => h.summary)).toContain(
      'Abriu a OS nº 1 para Notebook Dell Inspiron 15 de João da Silva.',
    );
  });

  it('numeração não repete mesmo com aberturas simultâneas', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const { c } = await base(env, ctx);
    const eqs = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        env.equipment.create(ctx, equipmentInputSchema.parse({ customerId: c.id, type: 'outro', model: `Item ${i}` })),
      ),
    );
    const orders = await Promise.all(eqs.map((e) => env.orders.open(ctx, openInput(c.id, e.id))));
    expect(orders.map((o) => o.number).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('avisa quando o equipamento já tem OS aberta e não aceita equipamento de outro cliente', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const { c, e } = await base(env, ctx);
    await env.orders.open(ctx, openInput(c.id, e.id));
    expect(await code(env.orders.open(ctx, openInput(c.id, e.id)))).toBe('CONFLICT');
    expect(await code(env.orders.open(ctx, openInput(c.id, e.id, { confirmOpenOrder: true })))).toBe('OK');
    const other = await env.customers.create(
      ctx,
      schemas['customers.create'].parse({ data: customerInputSchema.parse({ name: 'Outra Pessoa' }) }),
    );
    expect(await code(env.orders.open(ctx, openInput(other.id, e.id)))).toBe('VALIDATION');
  });

  it('segue o fluxo completo até a entrega, registrando datas e histórico', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const { c, e } = await base(env, ctx);
    let os = await env.orders.open(ctx, openInput(c.id, e.id));
    const path: OsStatusKey[] = [
      'em_avaliacao',
      'aguardando_aprovacao',
      'servico_em_andamento',
      'aguardando_peca',
      'servico_em_andamento',
      'em_testes',
      'servico_concluido',
      'cliente_avisado',
      'pronta_para_retirada',
    ];
    for (const to of path) {
      env.clock.advance(3_600_000);
      os = await move(env, ctx, os.id, os.version, to);
    }
    expect(os.concludedAt).toBeTruthy();
    os = await move(env, ctx, os.id, os.version, 'entregue', { deliveredTo: 'Ana (esposa)' });
    expect(os.deliveredTo).toBe('Ana (esposa)');
    expect(os.deliveredAt).toBeTruthy();
    const d = await env.orders.get(ctx, os.id);
    expect(d.nextStatuses).toEqual([]);
    expect(d.events.filter((x) => x.kind === 'status')).toHaveLength(path.length);
    expect(d.events[0]).toMatchObject({
      kind: 'entrega',
      summary: 'Equipamento entregue a Ana (esposa). Valores acertados.',
      fromStatus: 'pronta_para_retirada',
      toStatus: 'entregue',
    });
    // entregue é final: não volta nem edita
    expect(await code(move(env, ctx, os.id, os.version, 'em_testes'))).toBe('INVALID_STATE');
    expect(
      await code(env.orders.updateTexts(ctx, { id: os.id, version: os.version, reportedDefect: 'x x x', diagnosis: null, notes: null })),
    ).toBe('INVALID_STATE');
  });

  it('recusa transições fora do fluxo e versão desatualizada', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const { c, e } = await base(env, ctx);
    const os = await env.orders.open(ctx, openInput(c.id, e.id));
    expect(await code(move(env, ctx, os.id, os.version, 'entregue'))).toBe('INVALID_STATE');
    const moved = await move(env, ctx, os.id, os.version, 'em_avaliacao');
    expect(await code(move(env, ctx, os.id, os.version, 'aguardando_aprovacao'))).toBe('CONFLICT');
    expect(await code(move(env, ctx, os.id, moved.version, 'aguardando_aprovacao'))).toBe('OK');
  });

  it('cancelamento com justificativa e permissão própria', async () => {
    const env = setup();
    const { ctx: admin } = await withAdmin(env);
    const { c, e } = await base(env, admin);
    const os = await env.orders.open(admin, openInput(c.id, e.id));
    const maria = await employee(env, admin, ['os.visualizar', 'os.alterar_status']);
    expect((await env.orders.get(maria, os.id)).nextStatuses).toEqual(['em_avaliacao']);
    expect(await code(move(env, maria, os.id, os.version, 'cancelada', { note: 'Cliente desistiu do conserto' }))).toBe('FORBIDDEN');
    const done = await move(env, admin, os.id, os.version, 'cancelada', { note: 'Cliente desistiu do conserto' });
    expect(done.cancelReason).toBe('Cliente desistiu do conserto');
    expect((await env.orders.get(admin, os.id)).events[0]!.summary).toBe('OS cancelada. Justificativa: Cliente desistiu do conserto');
  });

  it('diagnóstico separado do defeito relatado, com antes e depois no histórico', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const { c, e } = await base(env, ctx);
    let os = await env.orders.open(ctx, openInput(c.id, e.id));
    os = await env.orders.updateTexts(ctx, {
      id: os.id,
      version: os.version,
      reportedDefect: os.reportedDefect,
      diagnosis: 'Curto no circuito de carga.',
      notes: null,
    });
    os = await env.orders.updateTexts(ctx, {
      id: os.id,
      version: os.version,
      reportedDefect: os.reportedDefect,
      diagnosis: 'Curto no CI de carga; trocar o CI.',
      notes: null,
    });
    const ev = (await env.orders.get(ctx, os.id)).events.filter((x) => x.kind === 'diagnostico');
    expect(ev.map((x) => [x.summary, x.before, x.after])).toEqual([
      ['Alterou o laudo técnico.', 'Curto no circuito de carga.', 'Curto no CI de carga; trocar o CI.'],
      ['Registrou o laudo técnico.', null, 'Curto no circuito de carga.'],
    ]);
    expect(os.reportedDefect).toBe('Não liga depois que caiu café no teclado.');
  });

  it('histórico não pode ser alterado nem apagado, nem direto no banco', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const { c, e } = await base(env, ctx);
    const os = await env.orders.open(ctx, openInput(c.id, e.id));
    expect(() => env.opened.sqlite.prepare("update service_order_events set summary='x' where order_id=?").run(os.id)).toThrow(
      /não pode ser alterado/,
    );
    expect(() => env.opened.sqlite.prepare('delete from service_order_events where order_id=?').run(os.id)).toThrow(/não pode ser apagado/);
  });

  it('pesquisa por número, cliente e equipamento; filtro por status; fotos ligadas à OS', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const { c, e } = await base(env, ctx);
    const os = await env.orders.open(ctx, openInput(c.id, e.id));
    const s = (query?: string, statuses?: OsStatusKey[]) =>
      env.orders.list(ctx, { query, statuses, limit: 50, offset: 0 }).then((r) => r.items.map((i) => i.number));
    expect(await s('1')).toEqual([1]);
    expect(await s('OS 1')).toEqual([1]);
    expect(await s('joao')).toEqual([1]);
    expect(await s('inspiron')).toEqual([1]);
    expect(await s(undefined, ['entregue'])).toEqual([]);
    expect(await s(undefined, ['aguardando_avaliacao'])).toEqual([1]);
    // Período de entrada (dias de Brasília): OS 2 entra às 23h de 14/12 em Brasília (02h de 15/12 em UTC)
    env.clock.advance(14 * 3600_000);
    const os2 = await env.orders.open(ctx, { ...openInput(c.id, e.id), confirmOpenOrder: true });
    const p = (periodFrom?: string, periodTo?: string, periodBy?: 'entrada' | 'saida') =>
      env.orders.list(ctx, { periodFrom, periodTo, periodBy, limit: 50, offset: 0 }).then((r) => r.items.map((i) => i.number));
    expect(await p('2026-12-01', '2026-12-31')).toEqual([2, 1]);
    expect(await p('2026-12-14', '2026-12-14')).toEqual([2, 1]);
    expect(await p('2026-12-15')).toEqual([]);
    expect(await p('2026-11-01', '2026-11-30')).toEqual([]);
    expect(await p(undefined, '2026-12-13')).toEqual([]);
    // Pela data de saída: OS 2 cancelada no dia 16 (entrou no dia 14); OS 1 ainda não saiu
    env.clock.advance(2 * 86400_000);
    await env.orders.changeStatus(
      ctx,
      schemas['orders.changeStatus'].parse({
        id: os2.id,
        version: (await env.orders.get(ctx, os2.id)).order.version,
        to: 'cancelada',
        note: 'Cliente desistiu.',
      }),
    );
    expect(await p('2026-12-16', '2026-12-16', 'saida')).toEqual([2]);
    expect(await p('2026-12-14', '2026-12-15', 'saida')).toEqual([]);
    const listed = await env.orders.list(ctx, { limit: 50, offset: 0 });
    expect(listed.items.find((i) => i.number === 2)!.leftAt).toBe('2026-12-17T02:00:00.000Z'); // 23h do dia 16 em Brasília;
    expect(listed.items.find((i) => i.number === 1)!.leftAt).toBeNull();
    const photos = await env.orders.addPhotos(ctx, { id: os.id, filePaths: ['/a.jpg'], category: 'avarias', description: null });
    expect(photos[0]!.serviceOrderId).toBe(os.id);
    expect((await env.orders.get(ctx, os.id)).photos).toHaveLength(1);
    expect((await env.equipment.get(ctx, e.id)).photos).toHaveLength(1);
    // OS encerrada (cancelada) ainda aceita fotos novas
    const late = await env.orders.addPhotos(ctx, { id: os2.id, filePaths: ['/b.jpg'], category: 'completo', description: 'Na saída' });
    expect(late[0]!.serviceOrderId).toBe(os2.id);
    // equipamento com OS não pode ser excluído
    expect(await code(env.equipment.remove(ctx, e.id))).toBe('INVALID_STATE');
  });

  it('anexa PDF e documentos à OS, abre, remove com histórico e recusa outros tipos', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const { c, e } = await base(env, ctx);
    const os = await env.orders.open(ctx, openInput(c.id, e.id));
    const added = await env.orders.addAttachments(
      ctx,
      schemas['orders.addAttachments'].parse({
        id: os.id,
        filePaths: ['C:\\Docs\\Nota fiscal.pdf', '/tmp/orcamento.docx'],
        description: 'Peça comprada',
      }),
    );
    expect(added.map((a) => [a.fileName, a.mimeType])).toEqual([
      ['Nota fiscal.pdf', 'application/pdf'],
      ['orcamento.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ]);
    const path = await env.orders.attachmentPath(ctx, added[0]!.id);
    expect(path).toMatch(/^OrdensServico\/Anexos\/2026\/OS-1\/.+\.pdf$/);
    expect(env.files.files.has(path)).toBe(true);
    expect(
      await code(env.orders.addAttachments(ctx, schemas['orders.addAttachments'].parse({ id: os.id, filePaths: ['/tmp/virus.exe'] }))),
    ).toBe('VALIDATION');

    await env.orders.removeAttachment(ctx, added[1]!.id);
    const d = await env.orders.get(ctx, os.id);
    expect(d.attachments.map((a) => a.fileName)).toEqual(['Nota fiscal.pdf']);
    expect(d.events.map((x) => x.summary)).toEqual(
      expect.arrayContaining(['Anexou Nota fiscal.pdf, orcamento.docx. Peça comprada', 'Removeu o anexo orcamento.docx.']),
    );
    const emp = await employee(env, ctx, ['os.visualizar']);
    expect(await code(env.orders.removeAttachment(emp, added[0]!.id))).toBe('FORBIDDEN');
    expect(await env.orders.attachmentPath(emp, added[0]!.id)).toBe(path);
  });

  it('PDF da OS com dados da entrada', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    await env.company.update(ctx, companyInputSchema.parse({ legalName: 'Enova Informática LTDA', documentPreferences: {} }));
    const { c, e } = await base(env, ctx);
    const os = await env.orders.open(ctx, openInput(c.id, e.id));
    const issued = await env.orders.print(ctx, os.id);
    expect(issued.relativePath).toMatch(/^OrdensServico\/\d{4}\/OS-\d+-Jo(a|ã)o\.pdf$/);
    for (const t of [
      'Ordem de Serviço',
      'Nº 1',
      'João da Silva',
      'Não liga depois que caiu café',
      'Sinais de líquido ou umidade (teclado)',
      'Carregador',
      'Aguardando avaliação',
      'Condições de execução',
    ])
      expect(env.pdf.last).toContain(t);
    const html = env.pdf.last!;
    const defect = html.indexOf('Defeito relatado pelo cliente');
    const fee = html.indexOf('Taxa de avaliação');
    const terms = html.indexOf('Condições para deixar o equipamento');
    expect(defect).toBeGreaterThan(-1);
    expect(fee).toBeGreaterThan(defect);
    expect(terms).toBeGreaterThan(fee);
    const visual = html.indexOf('Avaliação visual e estado físico do equipamento');
    expect(visual).toBeGreaterThan(fee);
    expect(terms).toBeGreaterThan(visual);
    expect(html).not.toContain('senha123');
    expect(html).toContain('<strong>João da Silva</strong>, CPF: ______________________________, transfiro');
    expect((await env.equipment.get(ctx, e.id)).equipment.password).toBe('senha123');
  });
});

describe('observações internas da OS', () => {
  it('salva, registra no histórico e não cria versão quando o texto não muda', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const { c, e } = await base(env, ctx);
    const os = await env.orders.open(ctx, openInput(c.id, e.id));
    const saved = await env.orders.updateInternalNotes(
      ctx,
      schemas['orders.updateInternalNotes'].parse({ id: os.id, version: os.version, internalNotes: 'Cliente difícil, conferir tela' }),
    );
    expect(saved.internalNotes).toBe('Cliente difícil, conferir tela');
    const d = await env.orders.get(ctx, os.id);
    expect(d.order.internalNotes).toBe('Cliente difícil, conferir tela');
    expect(d.events.some((x) => x.summary === 'Alterou as observações internas.')).toBe(true);
    // Mesmo texto: não gera versão nova nem histórico
    const again = await env.orders.updateInternalNotes(
      ctx,
      schemas['orders.updateInternalNotes'].parse({ id: os.id, version: saved.version, internalNotes: 'Cliente difícil, conferir tela' }),
    );
    expect(again.version).toBe(saved.version);
  });
});

describe('painel inicial com OS', () => {
  it('conta por status, indicadores do dia/mês e alertas', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const { c, e } = await base(env, ctx);
    let os = await env.orders.open(ctx, openInput(c.id, e.id));
    os = await move(env, ctx, os.id, os.version, 'em_avaliacao');
    os = await move(env, ctx, os.id, os.version, 'aguardando_aprovacao');
    let s = await env.dashboard.summary(ctx);
    expect(s.os!.byStatus.aguardando_aprovacao).toBe(1);
    expect(s.os!.enteredToday).toBe(1);
    expect(s.alerts.map((a) => a.title)).toContain('1 orçamento(s) aguardando aprovação');
    env.clock.advance(8 * 86_400_000);
    s = await env.dashboard.summary(ctx);
    expect(s.os!.enteredToday).toBe(0);
    expect(s.alerts.find((a) => a.title.startsWith('1 OS parada'))?.to).toBe('/os?parada=1');
  });

  it('dia e mês no horário de Brasília', () => {
    const { dayStart, monthStart } = localBounds(new Date('2026-12-01T02:00:00Z')); // 30/11 23h em Brasília
    expect(dayStart.toISOString()).toBe('2026-11-30T03:00:00.000Z');
    expect(monthStart.toISOString()).toBe('2026-11-01T03:00:00.000Z');
  });
});

describe('NFS-e emitida fora do sistema', () => {
  it('registra número e data, exige a data, registra no histórico e permite remover', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const { c, e } = await base(env, ctx);
    const os = await env.orders.open(ctx, openInput(c.id, e.id));
    await expect(
      env.orders.setNfse(ctx, schemas['orders.setNfse'].parse({ id: os.id, version: os.version, number: '123', issuedOn: null })),
    ).rejects.toThrow(/data de emissão/);
    const saved = await env.orders.setNfse(
      ctx,
      schemas['orders.setNfse'].parse({ id: os.id, version: os.version, number: '123', issuedOn: '2026-12-15' }),
    );
    expect(saved).toMatchObject({ nfseNumber: '123', nfseIssuedOn: '2026-12-15' });
    const d = await env.orders.get(ctx, os.id);
    expect(d.events.some((ev) => ev.kind === 'nfse' && ev.summary.includes('NFS-e nº 123, emitida em 15/12/2026'))).toBe(true);
    const cleared = await env.orders.setNfse(
      ctx,
      schemas['orders.setNfse'].parse({ id: os.id, version: saved.version, number: null, issuedOn: null }),
    );
    expect(cleared).toMatchObject({ nfseNumber: null, nfseIssuedOn: null });
  });
});
