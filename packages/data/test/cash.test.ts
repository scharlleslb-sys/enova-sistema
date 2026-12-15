import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { cashSummary, companyInputSchema, customerInputSchema, equipmentInputSchema, schemas, type Permission } from '@enova/contracts';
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

async function scenario(env: Env, ctx: Ctx, n = 1) {
  await env.company.update(ctx, companyInputSchema.parse({ legalName: 'Enova Informática LTDA', documentPreferences: {} }));
  const c = await env.customers.create(
    ctx,
    schemas['customers.create'].parse({
      data: customerInputSchema.parse({ name: ['João da Silva', 'Ana Prado', 'Bruno Costa', 'Carla Dias'][n - 1] }),
    }),
  );
  const e = await env.equipment.create(ctx, equipmentInputSchema.parse({ customerId: c.id, type: 'notebook', brand: 'Dell' }));
  const os = await env.orders.open(
    ctx,
    schemas['orders.open'].parse({
      customerId: c.id,
      equipmentId: e.id,
      reportedDefect: 'Não liga.',
      inspection: { generalCondition: 'bom', items: [], accessories: [] },
    }),
  );
  const s = await env.catalog.createService(ctx, schemas['services.create'].parse({ name: `Reparo de placa ${n}`, priceCents: 50000 }));
  await env.catalog.addItem(
    ctx,
    schemas['orders.addItem'].parse({ orderId: os.id, kind: 'servico', catalogId: s.id, values: { quantity: 1, unitPriceCents: 50000 } }),
  );
  const m = Object.fromEntries((await env.payments.listMethods(ctx)).map((x) => [x.kind, x.id])) as { dinheiro: string; pix: string };
  return { os, m };
}

const pay = (env: Env, ctx: Ctx, orderId: string, methodId: string, amountCents: number, requestId = randomUUID()) =>
  env.payments.register(ctx, schemas['payments.register'].parse({ orderId, requestId, methodId, amountCents }));

const move = (env: Env, ctx: Ctx, input: Record<string, unknown>) =>
  env.cash.addMovement(ctx, schemas['cash.addMovement'].parse({ requestId: randomUUID(), ...input }));

const open = (env: Env, ctx: Ctx, openingCashCents: number) => env.cash.open(ctx, schemas['cash.open'].parse({ openingCashCents }));

async function employee(env: Env, admin: Ctx, permissions: Permission[]) {
  await env.users.create(admin, { name: 'Maria', username: 'maria', email: null, role: 'funcionario', password: '1234', permissions });
  const s = await env.auth.login({ login: 'maria', password: '1234', keepConnected: false });
  return (await env.auth.resolve(s.token)).ctx;
}

describe('cálculo do caixa', () => {
  it('separa o dinheiro da gaveta de PIX e cartões e ignora cancelados', () => {
    const s = cashSummary(10000, [
      { kind: 'entrada_os', direction: 'entrada', amountCents: 5000, methodKind: 'dinheiro', status: 'valido' },
      { kind: 'entrada_os', direction: 'entrada', amountCents: 20000, methodKind: 'pix', status: 'valido' },
      { kind: 'entrada_os', direction: 'entrada', amountCents: 15000, methodKind: 'cartao_credito', status: 'valido' },
      { kind: 'suprimento', direction: 'entrada', amountCents: 3000, methodKind: 'dinheiro', status: 'valido' },
      { kind: 'sangria', direction: 'saida', amountCents: 4000, methodKind: 'dinheiro', status: 'valido' },
      { kind: 'saida', direction: 'saida', amountCents: 1000, methodKind: 'dinheiro', status: 'valido' },
      { kind: 'entrada_manual', direction: 'entrada', amountCents: 99999, methodKind: 'dinheiro', status: 'cancelado' },
    ]);
    expect(s.expectedCashCents).toBe(10000 + 5000 + 3000 - 4000 - 1000);
    expect(s.nonCashNetCents).toBe(35000);
    expect(s.receivedFromOrdersCents).toBe(40000);
    expect(s.byKind.find((k) => k.kind === 'pix')!.inCents).toBe(20000);
    expect(s.inCents).toBe(43000);
    expect(s.outCents).toBe(5000);
    // Saldo atual = inicial + entradas − saídas (todas as formas) = gaveta + fora da gaveta
    expect(s.balanceCents).toBe(48000);
    expect(s.balanceCents).toBe(s.expectedCashCents + s.nonCashNetCents);
  });
});

describe('caixa integrado às OS', () => {
  it('pagamento entra sozinho no caixa aberto, uma única vez', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const { os, m } = await scenario(env, ctx);
    const s = await open(env, ctx, 10000);
    expect(s.number).toBe(1);
    expect(await fail(open(env, ctx, 0))).toContain('já está aberto');

    const req = randomUUID();
    const p = await pay(env, ctx, os.id, m.dinheiro, 20000, req);
    await pay(env, ctx, os.id, m.dinheiro, 20000, req); // envio repetido
    await pay(env, ctx, os.id, m.pix, 30000);
    expect(p.cashSessionId).toBe(s.id);

    const d = await env.cash.get(ctx, s.id);
    expect(d.movements).toHaveLength(2);
    expect(d.movements[0]).toMatchObject({
      kind: 'entrada_os',
      orderNumber: os.number,
      customerName: 'João da Silva',
      receiptNumber: 1,
      methodKind: 'dinheiro',
    });
    expect(d.summary.expectedCashCents).toBe(30000);
    expect(d.summary.nonCashNetCents).toBe(30000);
  });

  it('sem caixa aberto, o pagamento fica pendente e entra na próxima abertura', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const { os, m } = await scenario(env, ctx);
    const p = await pay(env, ctx, os.id, m.dinheiro, 15000);
    expect(p.cashSessionId).toBeNull();
    expect((await env.cash.current(ctx)).pending).toEqual({ count: 1, totalCents: 15000 });
    let dash = await env.dashboard.summary(ctx);
    expect(dash.cash).toMatchObject({ openNumber: null, pendingCount: 1, pendingTotalCents: 15000 });
    expect(dash.alerts.some((a) => a.title === '1 pagamento(s) recebido(s) com o caixa fechado')).toBe(true);

    env.clock.advance(3_600_000);
    const s = await open(env, ctx, 5000);
    const d = await env.cash.get(ctx, s.id);
    expect(d.movements).toHaveLength(1);
    expect(d.movements[0]).toMatchObject({ kind: 'entrada_os', carriedOver: true, amountCents: 15000 });
    expect(d.summary.expectedCashCents).toBe(20000);
    expect((await env.cash.current(ctx)).pending.count).toBe(0);
    dash = await env.dashboard.summary(ctx);
    expect(dash.cash).toMatchObject({ openNumber: 1, expectedCashCents: 20000, pendingCount: 0 });
    // No dia seguinte, avisa que o caixa ficou aberto
    env.clock.advance(24 * 3_600_000);
    dash = await env.dashboard.summary(ctx);
    expect(dash.alerts.some((a) => a.title.startsWith('Caixa nº 1 aberto desde'))).toBe(true);
  });

  it('com a regra "bloquear", não registra pagamento sem caixa aberto', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const { os, m } = await scenario(env, ctx);
    await env.cash.setRule(ctx, 'bloquear');
    expect(await fail(pay(env, ctx, os.id, m.dinheiro, 1000))).toContain('Abra o caixa');
    await open(env, ctx, 0);
    expect(await fail(pay(env, ctx, os.id, m.dinheiro, 1000))).toBe('OK');
  });

  it('estorno de pagamento que estava no caixa sai do caixa aberto', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const { os, m } = await scenario(env, ctx);
    const s = await open(env, ctx, 0);
    const p = await pay(env, ctx, os.id, m.dinheiro, 20000);
    await env.payments.reverse(ctx, schemas['payments.reverse'].parse({ id: p.id, reason: 'Pagamento lançado errado' }));
    const d = await env.cash.get(ctx, s.id);
    expect(d.movements.map((x) => x.kind)).toEqual(['entrada_os', 'estorno_os']);
    expect(d.summary.expectedCashCents).toBe(0);

    // Pagamento que nunca entrou no caixa: estorno não mexe no caixa
    const s2 = await env.cash.close(
      ctx,
      schemas['cash.close'].parse({ id: s.id, version: (await env.cash.get(ctx, s.id)).session.version, countedCashCents: 0 }),
    );
    expect(s2.status).toBe('fechado');
    const p2 = await pay(env, ctx, os.id, m.pix, 1000);
    await env.payments.reverse(ctx, schemas['payments.reverse'].parse({ id: p2.id, reason: 'Cliente desistiu' }));
    const s3 = await open(env, ctx, 0);
    expect((await env.cash.get(ctx, s3.id)).movements).toHaveLength(0);
  });

  it('estorno feito com o caixa fechado sai do próximo caixa aberto', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const { os, m } = await scenario(env, ctx);
    const s = await open(env, ctx, 0);
    const p = await pay(env, ctx, os.id, m.pix, 20000);
    await env.cash.close(ctx, schemas['cash.close'].parse({ id: s.id, version: s.version, countedCashCents: 0 }));
    await env.payments.reverse(ctx, schemas['payments.reverse'].parse({ id: p.id, reason: 'PIX devolvido' }));
    const s2 = await open(env, ctx, 0);
    const d = await env.cash.get(ctx, s2.id);
    expect(d.movements).toHaveLength(1);
    expect(d.movements[0]).toMatchObject({ kind: 'estorno_os', amountCents: 20000, methodKind: 'pix' });
  });
});

describe('lançamentos, fechamento e reabertura', () => {
  it('entradas avulsas, saídas, sangria, suprimento, cancelamento e fechamento com diferença', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const { m } = await scenario(env, ctx);
    const s = await open(env, ctx, 10000);
    const req = randomUUID();
    await move(env, ctx, { requestId: req, kind: 'entrada_manual', amountCents: 5000, methodId: m.dinheiro, description: 'Venda de cabo' });
    await move(env, ctx, { requestId: req, kind: 'entrada_manual', amountCents: 5000, methodId: m.dinheiro, description: 'Venda de cabo' });
    await move(env, ctx, { kind: 'suprimento', amountCents: 2000, description: 'Troco' });
    const out = await move(env, ctx, { kind: 'saida', category: 'despesa', amountCents: 3000, methodId: m.dinheiro, description: 'Café' });
    await move(env, ctx, { kind: 'saida', category: 'fornecedor', amountCents: 40000, methodId: m.pix, description: 'Fornecedor X' });
    await move(env, ctx, { kind: 'sangria', amountCents: 4000 });
    // Não deixa tirar mais dinheiro do que há na gaveta
    expect(await fail(move(env, ctx, { kind: 'sangria', amountCents: 999999 }))).toContain('Só há');
    // Saída exige tipo, forma e descrição
    expect(schemas['cash.addMovement'].safeParse({ requestId: randomUUID(), kind: 'saida', amountCents: 100 }).success).toBe(false);

    await env.cash.cancelMovement(ctx, schemas['cash.cancelMovement'].parse({ id: out.id, reason: 'Lançado em duplicidade' }));
    expect(await fail(env.cash.cancelMovement(ctx, schemas['cash.cancelMovement'].parse({ id: out.id, reason: 'de novo sim' })))).toContain(
      'já foi cancelada',
    );

    let d = await env.cash.get(ctx, s.id);
    expect(d.movements).toHaveLength(5);
    expect(d.summary.expectedCashCents).toBe(10000 + 5000 + 2000 - 4000);
    expect(d.summary.byKind.find((k) => k.kind === 'pix')!.outCents).toBe(40000);

    // Fechamento: diferença exige justificativa
    expect(
      await fail(env.cash.close(ctx, schemas['cash.close'].parse({ id: s.id, version: d.session.version, countedCashCents: 12500 }))),
    ).toContain('faltando R$ 5,00');
    const closed = await env.cash.close(
      ctx,
      schemas['cash.close'].parse({ id: s.id, version: d.session.version, countedCashCents: 12500, note: 'Troco dado a mais' }),
    );
    expect(closed).toMatchObject({ status: 'fechado', expectedCashCents: 13000, countedCashCents: 12500, differenceCents: -500 });
    expect(await fail(move(env, ctx, { kind: 'suprimento', amountCents: 100 }))).toContain('Não há caixa aberto');

    // Relatório em PDF
    await env.cash.report(ctx, s.id);
    const html = env.pdf.last!;
    expect(html).toContain('Relatório de caixa');
    expect(html).toContain('Dinheiro esperado');
    expect(html).toContain('Troco dado a mais');
    expect(html).toContain('CANCELADO');

    // Movimentações não podem ser apagadas nem alteradas no banco
    expect(() => env.opened.sqlite.prepare('delete from cash_movements').run()).toThrow(/não podem ser apagadas/);
    expect(() => env.opened.sqlite.prepare('update cash_movements set amount_cents = 1').run()).toThrow(/não podem ser alteradas/);

    // Reabrir: só administrador, com motivo
    const emp = await employee(env, ctx, ['caixa.visualizar', 'caixa.abrir_fechar', 'caixa.lancar', 'caixa.reabrir']);
    d = await env.cash.get(ctx, s.id);
    expect(
      await fail(env.cash.reopen(emp, schemas['cash.reopen'].parse({ id: s.id, version: d.session.version, reason: 'Conferir troco' }))),
    ).toContain('FORBIDDEN');
    const re = await env.cash.reopen(ctx, schemas['cash.reopen'].parse({ id: s.id, version: d.session.version, reason: 'Conferir troco' }));
    expect(re).toMatchObject({ status: 'aberto', reopenCount: 1, lastReopenReason: 'Conferir troco', countedCashCents: null });
    const audit = env.opened.sqlite.prepare("select details_json from audit_log where action = 'caixa.reabrir'").get() as {
      details_json: string;
    };
    expect(JSON.parse(audit.details_json).fechamentoAnterior.contado).toBe(12500);
  });

  it('saída referente a uma OS em aberto (ou nenhuma), com registro no histórico da OS', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const { os, m } = await scenario(env, ctx);
    await open(env, ctx, 10000);
    const out = await move(env, ctx, {
      kind: 'saida',
      category: 'compra',
      amountCents: 2500,
      methodId: m.dinheiro,
      description: 'Cabo flat',
      orderId: os.id,
    });
    expect(out).toMatchObject({ orderId: os.id, orderNumber: os.number, customerName: 'João da Silva' });
    const none = await move(env, ctx, {
      kind: 'saida',
      category: 'despesa',
      amountCents: 500,
      methodId: m.dinheiro,
      description: 'Café',
      orderId: null,
    });
    expect(none.orderId).toBeNull();
    let hist = (await env.orders.get(ctx, os.id)).events.map((e) => e.summary);
    expect(hist.some((h) => /^Saída do caixa nº 1 referente a esta OS: .*R\$\s25,00 \(Dinheiro\)\. Cabo flat$/.test(h))).toBe(true);
    await env.cash.cancelMovement(ctx, schemas['cash.cancelMovement'].parse({ id: out.id, reason: 'Lançado errado' }));
    hist = (await env.orders.get(ctx, os.id)).events.map((e) => e.summary);
    expect(hist.some((h) => /cancelada\. Motivo: Lançado errado$/.test(h))).toBe(true);
    // Só saída pode ter OS; OS fechada não aceita
    expect(
      schemas['cash.addMovement'].safeParse({ requestId: randomUUID(), kind: 'suprimento', amountCents: 100, orderId: os.id }).success,
    ).toBe(false);
    const v = (await env.orders.get(ctx, os.id)).order.version;
    await env.orders.changeStatus(
      ctx,
      schemas['orders.changeStatus'].parse({ id: os.id, version: v, to: 'cancelada', note: 'Cliente desistiu.' }),
    );
    expect(
      await fail(
        move(env, ctx, { kind: 'saida', category: 'compra', amountCents: 100, methodId: m.dinheiro, description: 'x', orderId: os.id }),
      ),
    ).toMatch(/não está em aberto/);
  });

  it('permissões: sem permissão não abre caixa nem lança', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    await scenario(env, ctx);
    const emp = await employee(env, ctx, ['caixa.visualizar']);
    expect(await fail(open(env, emp, 0))).toContain('FORBIDDEN');
    await open(env, ctx, 0);
    expect(await fail(move(env, emp, { kind: 'suprimento', amountCents: 100 }))).toContain('FORBIDDEN');
  });
});

describe('previsão de entrada', () => {
  it('soma o que falta receber das OS aprovadas', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const approve = async (orderId: string) => {
      const v = (await env.orders.get(ctx, orderId)).order.version;
      await env.payments.decide(
        ctx,
        schemas['quotes.decide'].parse({ orderId, version: v, decision: 'aprovado', customerName: 'Cliente', channel: 'presencial' }),
      );
    };
    // OS 1 aprovada sem pagamento: entra pelo total (R$ 500)
    const a = await scenario(env, ctx);
    await approve(a.os.id);
    // OS 2 aprovada com R$ 100 pago: entra só o que falta (R$ 400)
    const b = await scenario(env, ctx, 2);
    await approve(b.os.id);
    await pay(env, ctx, b.os.id, b.m.dinheiro, 10000);
    // OS 3 não aprovada: fora
    await scenario(env, ctx, 3);
    // OS 4 aprovada e paga: fora
    const d = await scenario(env, ctx, 4);
    await approve(d.os.id);
    await pay(env, ctx, d.os.id, d.m.pix, 50000);

    const f = (await env.cash.current(ctx)).forecast;
    expect(f.items.map((i) => [i.orderNumber, i.balanceCents])).toEqual([
      [a.os.number, 50000],
      [b.os.number, 40000],
    ]);
    expect(f.totalCents).toBe(90000);
    expect((await env.dashboard.summary(ctx)).cash).toMatchObject({ forecastCents: 90000, forecastCount: 2 });
  });
});
