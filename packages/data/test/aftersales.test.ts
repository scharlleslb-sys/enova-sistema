import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  companyInputSchema,
  customerInputSchema,
  equipmentInputSchema,
  schemas,
  techReportInputSchema,
  type OsStatusKey,
} from '@enova/contracts';
import { AppError } from '@enova/core';
import { setup, withAdmin, type Env } from './helpers';

type Ctx = Awaited<ReturnType<typeof withAdmin>>['ctx'];

const fail = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return e instanceof AppError ? `${e.code}: ${e.message}` : String(e);
  }
};

async function scenario(env: Env, ctx: Ctx) {
  await env.company.update(
    ctx,
    companyInputSchema.parse({ legalName: 'Enova Informática LTDA', documentPreferences: {}, defaultWarrantyDays: 30 }),
  );
  const c = await env.customers.create(
    ctx,
    schemas['customers.create'].parse({ data: customerInputSchema.parse({ name: 'João da Silva' }) }),
  );
  const e = await env.equipment.create(
    ctx,
    equipmentInputSchema.parse({ customerId: c.id, type: 'notebook', brand: 'Dell', model: 'Inspiron 15', processor: 'i5', ram: '8 GB' }),
  );
  const os = await env.orders.open(
    ctx,
    schemas['orders.open'].parse({
      customerId: c.id,
      equipmentId: e.id,
      reportedDefect: 'Não liga.',
      inspection: { generalCondition: 'bom', items: [], accessories: [] },
    }),
  );
  return { c, e, os };
}

const version = async (env: Env, ctx: Ctx, id: string) => (await env.orders.get(ctx, id)).order.version;
const go = async (env: Env, ctx: Ctx, id: string, to: OsStatusKey, extra: Record<string, unknown> = {}) =>
  env.orders.changeStatus(ctx, schemas['orders.changeStatus'].parse({ id, version: await version(env, ctx, id), to, ...extra }));

describe('laudos técnicos', () => {
  it('cria a partir da OS, edita o rascunho, emite (travado), gera PDF e cancela com motivo', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const { c, e, os } = await scenario(env, ctx);
    const r = await env.aftersales.reportFromOrder(ctx, os.id);
    expect(r).toMatchObject({
      number: 1,
      status: 'rascunho',
      customerName: 'João da Silva',
      orderNumber: os.number,
      reportedDefect: 'Não liga.',
    });
    expect(r.configuration).toContain('8 GB');
    expect(r.equipmentLabel).toContain('Dell');

    // Emitir exige diagnóstico e parecer
    expect(await fail(env.aftersales.issueReport(ctx, schemas['techReports.issue'].parse({ id: r.id, version: r.version })))).toMatch(
      /diagnóstico e o parecer/,
    );
    const data = techReportInputSchema.parse({
      ...r,
      diagnosis: 'Curto na placa-mãe.',
      opinion: 'Reparo inviável. Recomenda-se troca da placa.',
    });
    const r2 = await env.aftersales.updateReport(ctx, schemas['techReports.update'].parse({ id: r.id, version: r.version, data }));
    const issued = await env.aftersales.issueReport(ctx, schemas['techReports.issue'].parse({ id: r2.id, version: r2.version }));
    expect(issued.status).toBe('emitido');
    expect(
      await fail(env.aftersales.updateReport(ctx, schemas['techReports.update'].parse({ id: r.id, version: issued.version, data }))),
    ).toMatch(/não pode ser alterado/);
    expect(() => env.opened.sqlite.prepare("UPDATE technical_reports SET opinion = 'x'").run()).toThrow(/não pode ser alterado/);
    expect(() => env.opened.sqlite.prepare('DELETE FROM technical_reports').run()).toThrow(/não podem ser apagados/);

    const doc = await env.aftersales.reportPdf(ctx, r.id);
    expect(doc.relativePath).toMatch(/^Laudos\/\d{4}\/Laudo-OS-\d+-[A-Z][a-z]+\.pdf$/);
    const hist = (await env.orders.get(ctx, os.id)).events.map((x) => x.summary);
    expect(hist).toContain('Emitiu o laudo técnico nº 1.');

    // Laudo avulso (sem OS), equipamento de outro cliente é recusado
    const outro = await env.customers.create(
      ctx,
      schemas['customers.create'].parse({ data: customerInputSchema.parse({ name: 'Maria Souza' }) }),
    );
    const bad = techReportInputSchema.parse({ customerId: outro.id, equipmentId: e.id, technicianName: 'Técnico' });
    expect(
      await fail(env.aftersales.createReport(ctx, schemas['techReports.create'].parse({ requestId: randomUUID(), data: bad }))),
    ).toMatch(/não é deste cliente/);
    const avulso = await env.aftersales.createReport(
      ctx,
      schemas['techReports.create'].parse({
        requestId: randomUUID(),
        data: techReportInputSchema.parse({ customerId: c.id, equipmentId: e.id, technicianName: 'Técnico' }),
      }),
    );
    expect(avulso).toMatchObject({ number: 2, orderId: null });

    const cancelled = await env.aftersales.cancelReport(
      ctx,
      schemas['techReports.cancel'].parse({ id: r.id, version: issued.version, reason: 'Diagnóstico revisto' }),
    );
    expect(cancelled).toMatchObject({ status: 'cancelado', cancelReason: 'Diagnóstico revisto' });
    const list = await env.aftersales.listReports(ctx, schemas['techReports.list'].parse({ equipmentId: e.id }));
    expect(list.items.map((x) => x.number)).toEqual([2, 1]);
  });
});

describe('garantias', () => {
  it('gera na entrega da OS, calcula vencimento, solicitação com parecer, encerramento e alerta', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const { e, os } = await scenario(env, ctx);
    const s = await env.catalog.createService(
      ctx,
      schemas['services.create'].parse({ name: 'Troca de tela', priceCents: 30000, warrantyDays: 90 }),
    );
    await env.catalog.addItem(
      ctx,
      schemas['orders.addItem'].parse({ orderId: os.id, kind: 'servico', catalogId: s.id, values: { quantity: 1, unitPriceCents: 30000 } }),
    );
    const p = await env.catalog.createProduct(
      ctx,
      schemas['products.create'].parse({ data: { name: 'Tela 15.6', priceCents: 50000, stockQty: 3 } }),
    );
    await env.catalog.addItem(
      ctx,
      schemas['orders.addItem'].parse({ orderId: os.id, kind: 'produto', catalogId: p.id, values: { quantity: 1, unitPriceCents: 50000 } }),
    );
    await env.payments.decide(
      ctx,
      schemas['quotes.decide'].parse({
        orderId: os.id,
        version: await version(env, ctx, os.id),
        decision: 'aprovado',
        customerName: 'João',
        channel: 'presencial',
      }),
    );
    for (const st of ['em_avaliacao', 'servico_em_andamento', 'servico_concluido', 'pronta_para_retirada'] as const)
      await go(env, ctx, os.id, st);
    // Entrega com saldo a receber precisa de confirmação; termo só depois de entregue
    expect(await fail(go(env, ctx, os.id, 'entregue'))).toMatch(/Ainda faltam R\$\s800,00 a receber/);
    expect(await fail(env.orders.deliveryTerm(ctx, os.id))).toMatch(/depois que a OS é entregue/);
    const methods = await env.payments.listMethods(ctx);
    await env.payments.register(
      ctx,
      schemas['payments.register'].parse({
        orderId: os.id,
        requestId: randomUUID(),
        methodId: methods.find((m) => m.kind === 'pix')!.id,
        amountCents: 80000,
      }),
    );
    const delivered = await go(env, ctx, os.id, 'entregue', { deliveryOpinion: 'Tela nova testada, sem pixels mortos.' });
    expect(delivered.deliveryOpinion).toBe('Tela nova testada, sem pixels mortos.');
    const term = await env.orders.deliveryTerm(ctx, os.id);
    const html = new TextDecoder().decode(env.files.files.get(term.relativePath));
    expect(html).toContain('Termo de entrega do equipamento');
    expect(html).toContain('Tela nova testada, sem pixels mortos.');
    expect(html).toContain('todos os valores foram acertados');
    expect(html).toContain('Para usar a garantia, apresente este comprovante com o equipamento.');
    expect(html).toContain('Troca de tela');

    let list = await env.aftersales.listWarranties(ctx, schemas['warranties.list'].parse({ orderId: os.id }));
    expect(list.items.map((w) => [w.description, w.days, w.endDate, w.status])).toEqual([
      ['Tela 15.6', 30, '2027-01-13', 'vigente'], // produto sem prazo: prazo padrão da empresa
      ['Troca de tela', 90, '2027-03-14', 'vigente'],
    ]);
    // Reabrir e entregar de novo não duplica
    await env.orders.reopen(
      ctx,
      schemas['orders.reopen'].parse({
        id: os.id,
        version: await version(env, ctx, os.id),
        to: 'servico_concluido',
        reason: 'Ajuste final',
      }),
    );
    await go(env, ctx, os.id, 'pronta_para_retirada');
    await go(env, ctx, os.id, 'entregue', { deliveryOpinion: 'Ok.' });
    list = await env.aftersales.listWarranties(ctx, schemas['warranties.list'].parse({ orderId: os.id }));
    expect(list.total).toBe(2);

    const w = list.items.find((x) => x.description === 'Tela 15.6')!;
    let d = await env.aftersales.openClaim(
      ctx,
      schemas['warranties.openClaim'].parse({ warrantyId: w.id, complaint: 'Tela com listras.' }),
    );
    expect(d.status).toBe('em_analise');
    expect(
      await fail(
        env.aftersales.closeWarranty(ctx, schemas['warranties.close'].parse({ id: w.id, version: d.version, reason: 'Teste encerra' })),
      ),
    ).toMatch(/Conclua a solicitação/);
    expect((await env.dashboard.summary(ctx)).alerts.map((a) => a.title)).toContain('1 solicitação(ões) de garantia em análise');
    d = await env.aftersales.concludeClaim(
      ctx,
      schemas['warranties.concludeClaim'].parse({
        id: d.claims[0]!.id,
        analysis: 'Defeito de fábrica.',
        verdict: 'procedente',
        resolution: 'Tela trocada sem custo.',
      }),
    );
    expect(d.status).toBe('vigente');
    expect(d.claims[0]).toMatchObject({ status: 'concluida', verdict: 'procedente' });

    const doc = await env.aftersales.warrantyPdf(ctx, w.id);
    expect(doc.relativePath).toMatch(/^Garantias\//);

    // Edição recalcula o vencimento; encerrar com motivo
    const ed = await env.aftersales.updateWarranty(
      ctx,
      schemas['warranties.update'].parse({
        id: w.id,
        version: d.version,
        data: { itemKind: 'produto', description: 'Tela 15.6', startDate: '2026-12-14', days: 5, terms: 'Termos.' },
      }),
    );
    expect(ed.endDate).toBe('2026-12-19');
    expect((await env.dashboard.summary(ctx)).alerts.map((a) => a.title)).toContain('1 garantia(s) vencendo nos próximos 7 dias');
    const vencendo = await env.aftersales.listWarranties(ctx, schemas['warranties.list'].parse({ status: 'vencendo' }));
    expect(vencendo.items.map((x) => x.id)).toEqual([w.id]);
    const closed = await env.aftersales.closeWarranty(
      ctx,
      schemas['warranties.close'].parse({ id: w.id, version: ed.version, reason: 'Cliente devolveu' }),
    );
    expect(closed.status).toBe('encerrada');

    // Vencida: o tempo passa
    env.clock.advance(100 * 86_400_000);
    const all = await env.aftersales.listWarranties(ctx, schemas['warranties.list'].parse({ equipmentId: e.id }));
    expect(all.items.map((x) => x.status).sort()).toEqual(['encerrada', 'vencida']);
    expect(() => env.opened.sqlite.prepare('DELETE FROM warranties').run()).toThrow(/não podem ser apagadas/);
  });

  it('garantia manual, termos padrão e permissões', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const { c } = await scenario(env, ctx);
    await env.aftersales.setTerms(ctx, 'Termos da Enova para garantia.');
    const w = await env.aftersales.createWarranty(
      ctx,
      schemas['warranties.create'].parse({
        requestId: randomUUID(),
        customerId: c.id,
        itemKind: 'outro',
        description: 'Formatação',
        startDate: '2026-12-01',
        days: 15,
      }),
    );
    expect(w).toMatchObject({ endDate: '2026-12-16', terms: 'Termos da Enova para garantia.', status: 'vigente', daysLeft: 2 });
    await env.users.create(ctx, {
      name: 'Maria',
      username: 'maria',
      email: null,
      role: 'funcionario',
      password: '1234',
      permissions: ['os.visualizar'],
    });
    const s = await env.auth.login({ login: 'maria', password: '1234', keepConnected: false });
    const emp = (await env.auth.resolve(s.token)).ctx;
    expect(await fail(env.aftersales.listWarranties(emp, schemas['warranties.list'].parse({})))).toMatch(/FORBIDDEN/);
    expect(await fail(env.aftersales.listReports(emp, schemas['techReports.list'].parse({})))).toMatch(/FORBIDDEN/);
  });
});
