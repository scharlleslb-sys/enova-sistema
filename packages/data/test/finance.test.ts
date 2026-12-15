import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  addBusinessDays,
  companyInputSchema,
  customerInputSchema,
  equipmentInputSchema,
  schemas,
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

// Relógio dos testes: 14/12/2026 09:00 em Brasília.
const TODAY = '2026-12-14';

async function methods(env: Env, ctx: Ctx) {
  const list = await env.payments.listMethods(ctx);
  const by = (k: string) => list.find((m) => m.kind === k)!;
  return { dinheiro: by('dinheiro'), pix: by('pix'), credito: by('cartao_credito'), boleto: by('boleto') };
}

async function orderWithService(env: Env, ctx: Ctx, priceCents: number, name: string) {
  const c = await env.customers.create(ctx, schemas['customers.create'].parse({ data: customerInputSchema.parse({ name }) }));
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
  const s = await env.catalog.createService(ctx, schemas['services.create'].parse({ name: `Serviço ${name}`, priceCents }));
  await env.catalog.addItem(
    ctx,
    schemas['orders.addItem'].parse({
      orderId: os.id,
      kind: 'servico',
      catalogId: s.id,
      values: { quantity: 1, unitPriceCents: priceCents },
    }),
  );
  return os;
}

const version = async (env: Env, ctx: Ctx, id: string) => (await env.orders.get(ctx, id)).order.version;
const go = async (env: Env, ctx: Ctx, id: string, to: OsStatusKey) =>
  env.orders.changeStatus(
    ctx,
    schemas['orders.changeStatus'].parse({
      id,
      version: await version(env, ctx, id),
      to,
      ...(to === 'entregue' ? { deliveryOpinion: 'Equipamento testado e entregue.', acceptPending: true } : {}),
    }),
  );
const approve = async (env: Env, ctx: Ctx, orderId: string) =>
  env.payments.decide(
    ctx,
    schemas['quotes.decide'].parse({
      orderId,
      version: await version(env, ctx, orderId),
      decision: 'aprovado',
      customerName: 'Cliente',
      channel: 'presencial',
    }),
  );
const pay = (env: Env, ctx: Ctx, orderId: string, methodId: string, amountCents: number) =>
  env.payments.register(ctx, schemas['payments.register'].parse({ orderId, requestId: randomUUID(), methodId, amountCents }));
const bill = (env: Env, ctx: Ctx, input: Record<string, unknown>) =>
  env.finance.createBill(ctx, schemas['bills.create'].parse({ requestId: randomUUID(), dueDate: TODAY, ...input }));
const overview = (env: Env, ctx: Ctx, from = TODAY, to = TODAY) =>
  env.finance.overview(ctx, schemas['finance.overview'].parse({ from, to }));

describe('financeiro: contas a pagar e a receber', () => {
  it('cadastra, quita pelo caixa e fora dele, cancela e não conta duas vezes', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const m = await methods(env, ctx);
    await env.cash.open(ctx, schemas['cash.open'].parse({ openingCashCents: 10000 }));

    // Conta a pagar em aberto (vencida) e outra futura
    const luz = await bill(env, ctx, {
      kind: 'pagar',
      description: 'Conta de luz',
      category: 'energia',
      amountCents: 25000,
      dueDate: '2026-12-10',
    });
    expect(luz).toMatchObject({ number: 1, status: 'aberto', overdue: true, categoryLabel: 'Energia elétrica' });
    const aluguel = await bill(env, ctx, {
      kind: 'pagar',
      description: 'Aluguel',
      category: 'aluguel',
      amountCents: 150000,
      dueDate: '2026-12-20',
    });
    expect(
      schemas['bills.create'].safeParse({
        requestId: randomUUID(),
        kind: 'pagar',
        description: 'Xy',
        category: 'venda',
        amountCents: 1,
        dueDate: TODAY,
      }).success,
    ).toBe(false);

    let o = await overview(env, ctx);
    expect(o.pending).toMatchObject({ payableCents: 175000, payableCount: 2, overduePayableCents: 25000, overduePayableCount: 1 });

    // Pagar pelo caixa em dinheiro: só há R$ 100 na gaveta
    expect(
      await fail(
        env.finance.payBill(ctx, schemas['bills.pay'].parse({ id: luz.id, version: luz.version, via: 'caixa', methodId: m.dinheiro.id })),
      ),
    ).toMatch(/Só há R\$\s?100,00 em dinheiro/);
    const luzPaga = await env.finance.payBill(
      ctx,
      schemas['bills.pay'].parse({ id: luz.id, version: luz.version, via: 'caixa', methodId: m.pix.id }),
    );
    expect(luzPaga).toMatchObject({ status: 'pago', paidVia: 'caixa', paidMethodName: 'PIX' });
    const caixa = await env.cash.current(ctx);
    const mov = (await env.cash.get(ctx, caixa.session!.id)).movements.find((x) => x.kind === 'saida')!;
    expect(mov).toMatchObject({ amountCents: 25000, category: 'despesa' });

    // Pagar fora do caixa (boleto no banco)
    await env.finance.payBill(
      ctx,
      schemas['bills.pay'].parse({ id: aluguel.id, version: aluguel.version, via: 'conta', methodId: m.boleto.id }),
    );
    // Conta já paga não pode ser paga de novo
    expect(
      await fail(
        env.finance.payBill(
          ctx,
          schemas['bills.pay'].parse({ id: aluguel.id, version: aluguel.version + 1, via: 'conta', methodId: m.pix.id }),
        ),
      ),
    ).toMatch(/não está em aberto/);

    // Entrada avulsa no caixa conta como receita; sangria não conta
    await env.cash.addMovement(
      ctx,
      schemas['cash.addMovement'].parse({
        requestId: randomUUID(),
        kind: 'entrada_manual',
        amountCents: 3000,
        methodId: m.dinheiro.id,
        description: 'Venda de cabo',
      }),
    );
    await env.cash.addMovement(ctx, schemas['cash.addMovement'].parse({ requestId: randomUUID(), kind: 'sangria', amountCents: 2000 }));
    await env.cash.addMovement(
      ctx,
      schemas['cash.addMovement'].parse({
        requestId: randomUUID(),
        kind: 'saida',
        category: 'retirada',
        amountCents: 1000,
        methodId: m.dinheiro.id,
        description: 'Pró-labore',
      }),
    );

    o = await overview(env, ctx);
    expect(o.expensesCents).toBe(175000); // luz pelo caixa + aluguel no banco, cada um uma vez
    expect(o.receivedCents).toBe(3000);
    expect(o.withdrawalsCents).toBe(1000);
    expect(o.resultCents).toBe(3000 - 175000);
    expect(o.pending.payableCount).toBe(0);
    expect(o.expensesByCategory.map((g) => [g.label, g.amountCents])).toEqual([
      ['Aluguel', 150000],
      ['Energia elétrica', 25000],
    ]);
    const ledger = await env.finance.ledger(ctx, schemas['finance.ledger'].parse({ from: TODAY, to: TODAY }));
    expect(ledger.total).toBe(4);

    // Cancelar o lançamento do caixa reabre a conta; ela sai das despesas
    await env.cash.cancelMovement(ctx, schemas['cash.cancelMovement'].parse({ id: mov.id, reason: 'Pago em duplicidade' }));
    expect((await env.finance.listBills(ctx, schemas['bills.list'].parse({ status: 'aberto' }))).items.map((b) => b.number)).toEqual([1]);
    o = await overview(env, ctx);
    expect(o.expensesCents).toBe(150000);

    // Conta quitada pelo caixa só se desfaz no caixa; aberta pode ser cancelada com motivo
    const reaberta = (await env.finance.listBills(ctx, schemas['bills.list'].parse({ status: 'aberto' }))).items[0]!;
    expect(schemas['bills.cancel'].safeParse({ id: reaberta.id, version: reaberta.version, reason: 'abc' }).success).toBe(false);
    const cancelada = await env.finance.cancelBill(
      ctx,
      schemas['bills.cancel'].parse({ id: reaberta.id, version: reaberta.version, reason: 'Lançada errada' }),
    );
    expect(cancelada.status).toBe('cancelado');

    // Contas não podem ser apagadas
    expect(() => env.opened.sqlite.prepare('DELETE FROM finance_bills').run()).toThrow(/não podem ser apagadas/);
  });

  it('conta a receber já recebida no cadastro e duplicidade pelo requestId', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const m = await methods(env, ctx);
    const requestId = randomUUID();
    const input = {
      requestId,
      kind: 'receber',
      description: 'Manutenção mensal empresa X',
      category: 'servico_avulso',
      amountCents: 40000,
      dueDate: TODAY,
      pay: { via: 'conta', methodId: m.pix.id },
    };
    const a = await env.finance.createBill(ctx, schemas['bills.create'].parse(input));
    const b = await env.finance.createBill(ctx, schemas['bills.create'].parse(input));
    expect(b.id).toBe(a.id);
    expect(a.status).toBe('pago');
    const o = await overview(env, ctx);
    expect(o.receivedCents).toBe(40000);
    expect(o.incomeByCategory[0]).toMatchObject({ label: 'Serviço avulso', amountCents: 40000 });
    // Sem caixa aberto, quitar pelo caixa é recusado
    expect(
      await fail(
        bill(env, ctx, {
          kind: 'receber',
          description: 'Outra',
          category: 'venda',
          amountCents: 100,
          pay: { via: 'caixa', methodId: m.pix.id },
        }),
      ),
    ).toMatch(/Não há caixa aberto/);
  });
});

describe('financeiro: taxas de cartão, faturamento e recebimento', () => {
  it('guarda a taxa e o prazo do cartão no recebimento e separa faturamento de recebimento', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    await env.company.update(ctx, companyInputSchema.parse({ legalName: 'Enova Informática LTDA', documentPreferences: {} }));
    const m = await methods(env, ctx);
    await env.payments.setMethodFees(
      ctx,
      schemas['paymentMethods.setFees'].parse({ id: m.credito.id, version: m.credito.version, feeBp: 299, settleDays: 1 }),
    );

    const a = await orderWithService(env, ctx, 50000, 'Ana Prado');
    const b = await orderWithService(env, ctx, 30000, 'Bruno Costa');
    await approve(env, ctx, a.id);
    await approve(env, ctx, b.id);
    const p = await pay(env, ctx, a.id, m.credito.id, 50000);
    expect(p).toMatchObject({ feeCents: 1495, availableOn: '2026-12-15' }); // próximo dia útil
    // Dias úteis: sexta 18/12 + 1 → segunda 21/12; quinta 24/12 + 1 → segunda 28/12 (Natal)
    expect(addBusinessDays('2026-12-18', 1)).toBe('2026-12-21');
    expect(addBusinessDays('2026-12-24', 1)).toBe('2026-12-28');
    expect(addBusinessDays('2027-02-05', 1)).toBe('2027-02-10'); // Carnaval 08 e 09/02/2027
    expect(addBusinessDays('2027-02-05', 2)).toBe('2027-02-11');
    await pay(env, ctx, b.id, m.pix.id, 10000);
    await go(env, ctx, a.id, 'em_avaliacao');
    await go(env, ctx, a.id, 'servico_em_andamento');
    await go(env, ctx, a.id, 'servico_concluido');
    await go(env, ctx, a.id, 'pronta_para_retirada');
    await go(env, ctx, a.id, 'entregue');

    // Mudar a taxa depois não muda o que já foi recebido
    const cred = (await methods(env, ctx)).credito;
    await env.payments.setMethodFees(
      ctx,
      schemas['paymentMethods.setFees'].parse({ id: cred.id, version: cred.version, feeBp: 500, settleDays: 1 }),
    );

    const o = await overview(env, ctx);
    expect(o.billing).toMatchObject({ totalCents: 50000, servicesCents: 50000, productsCents: 0, orders: 1 });
    // O cartão só entra no recebido no dia em que cai na conta (15/12); hoje entra só o PIX
    expect(o.receivedCents).toBe(10000);
    expect(o.pending.ordersCents).toBe(20000); // OS B: 300 − 100
    expect(o.toSettle).toEqual({
      totalNetCents: 48505,
      items: [{ day: '2026-12-15', grossCents: 50000, feeCents: 1495, netCents: 48505, count: 1 }],
    });
    const o15 = await overview(env, ctx, TODAY, '2026-12-15');
    expect(o15.receivedCents).toBe(60000);
    expect(o15.feesCents).toBe(1495);
    expect(o15.receivedNetCents).toBe(58505);
    expect(o15.byMethod.find((g) => g.label === 'Cartão de crédito')).toMatchObject({
      amountCents: 50000,
      feeCents: 1495,
      netCents: 48505,
    });
    expect(o15.incomeByCategory).toEqual([expect.objectContaining({ label: 'Ordens de serviço', amountCents: 60000 })]);

    // Estorno sai do recebido
    await env.payments.reverse(ctx, schemas['payments.reverse'].parse({ id: p.id, reason: 'Cliente desistiu' }));
    const o2 = await overview(env, ctx);
    expect(o2.receivedCents).toBe(10000);
    expect(o2.toSettle.totalNetCents).toBe(0);

    // Relatório em PDF do período
    const doc = await env.finance.reportPdf(ctx, schemas['finance.reportPdf'].parse({ from: TODAY, to: TODAY }));
    expect(doc.relativePath).toMatch(/^Financeiro\/2026\/financeiro-/);

    // Período sem nada
    const vazio = await overview(env, ctx, '2026-11-01', '2026-11-30');
    expect(vazio.receivedCents).toBe(0);
    expect(vazio.billing.totalCents).toBe(0);
    expect(schemas['finance.overview'].safeParse({ from: '2026-12-31', to: '2026-12-01' }).success).toBe(false);
  });
});

describe('financeiro: compras', () => {
  it('dá entrada no estoque com custo médio, gera a conta a pagar e cancela devolvendo tudo', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const m = await methods(env, ctx);
    const sup = await env.stock.createSupplier(ctx, schemas['suppliers.create'].parse({ name: 'Distribuidora Alfa' }));
    const prod = await env.catalog.createProduct(
      ctx,
      schemas['products.create'].parse({ data: { name: 'SSD 480GB', priceCents: 30000, costCents: 20000, stockQty: 2, minStock: 1 } }),
    );
    const requestId = randomUUID();
    const input = schemas['purchases.create'].parse({
      requestId,
      supplierId: sup.id,
      invoiceNumber: '1234',
      purchasedOn: TODAY,
      items: [{ productId: prod.id, quantity: 2, unitCostCents: 26000 }],
      payment: { mode: 'prazo', dueDate: '2027-01-10' },
    });
    const c = await env.finance.createPurchase(ctx, input);
    expect((await env.finance.createPurchase(ctx, input)).id).toBe(c.id);
    expect(c).toMatchObject({ number: 1, totalCents: 52000, supplierName: 'Distribuidora Alfa', status: 'registrada' });
    expect(c.bill).toMatchObject({
      kind: 'pagar',
      status: 'aberto',
      amountCents: 52000,
      dueDate: '2027-01-10',
      category: 'compra',
      supplierName: 'Distribuidora Alfa',
      purchaseNumber: 1,
    });
    let p = await env.catalog.getProduct(ctx, prod.id);
    expect(p.stockQty).toBe(4);
    expect(p.costCents).toBe(23000);

    // A conta da compra não se cancela sozinha nem muda de valor
    expect(
      await fail(
        env.finance.cancelBill(
          ctx,
          schemas['bills.cancel'].parse({ id: c.bill!.id, version: c.bill!.version, reason: 'Teste de cancelamento' }),
        ),
      ),
    ).toMatch(/cancele a compra/);

    // Cancelar a compra: estoque volta e a conta é cancelada
    const x = await env.finance.cancelPurchase(
      ctx,
      schemas['purchases.cancel'].parse({ id: c.id, version: c.version, reason: 'Nota fiscal errada' }),
    );
    expect(x.status).toBe('cancelada');
    expect(x.bill!.status).toBe('cancelado');
    p = await env.catalog.getProduct(ctx, prod.id);
    expect(p.stockQty).toBe(2);
    const movs = await env.stock.movements(ctx, schemas['stock.movements'].parse({ productId: prod.id }));
    expect(movs.items.map((i) => i.kind)).toEqual(['compra_cancelada', 'compra', 'inicial']);

    // Compra paga na hora pelo banco entra como despesa do dia; paga não pode ser cancelada direto
    const pago = await env.finance.createPurchase(
      ctx,
      schemas['purchases.create'].parse({
        requestId: randomUUID(),
        purchasedOn: TODAY,
        items: [{ productId: prod.id, quantity: 1, unitCostCents: 20000 }],
        payment: { mode: 'pago', via: 'conta', methodId: m.pix.id },
      }),
    );
    expect(pago.bill).toMatchObject({ status: 'pago', paidVia: 'conta' });
    expect(
      await fail(
        env.finance.cancelPurchase(ctx, schemas['purchases.cancel'].parse({ id: pago.id, version: pago.version, reason: 'Desistência' })),
      ),
    ).toMatch(/já foi paga/);
    const o = await overview(env, ctx);
    // Compra de peça vira estoque: não é despesa (o custo entra quando a peça é usada numa OS finalizada)
    expect(o.expensesCents).toBe(0);
    expect(o.expensesByCategory).toEqual([]);
    expect(o.purchasesPaidCents).toBe(20000);
    expect(o.resultCents).toBe(0);
  });

  it('respeita as permissões do financeiro', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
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
    expect(await fail(overview(env, emp))).toMatch(/FORBIDDEN/);
    expect(await fail(bill(env, emp, { kind: 'pagar', description: 'Luz', category: 'energia', amountCents: 100 }))).toMatch(/FORBIDDEN/);
  });
});

describe('financeiro: custo das peças usadas', () => {
  it('desconta só o custo das peças das OS finalizadas (exemplo: recebe R$ 1.000, peça custou R$ 200, líquido R$ 800)', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const m = await methods(env, ctx);
    const ssd = await env.catalog.createProduct(
      ctx,
      schemas['products.create'].parse({ data: { name: 'SSD 480GB', priceCents: 40000, costCents: 20000, stockQty: 0, minStock: 0 } }),
    );
    // Compra da peça paga na hora: vira estoque, não despesa
    await env.finance.createPurchase(
      ctx,
      schemas['purchases.create'].parse({
        requestId: randomUUID(),
        purchasedOn: TODAY,
        items: [{ productId: ssd.id, quantity: 2, unitCostCents: 20000 }],
        payment: { mode: 'pago', via: 'conta', methodId: m.pix.id },
      }),
    );
    const addSsd = (orderId: string) =>
      env.catalog.addItem(
        ctx,
        schemas['orders.addItem'].parse({ orderId, kind: 'produto', catalogId: ssd.id, values: { quantity: 1, unitPriceCents: 40000 } }),
      );

    // OS finalizada: serviço R$ 600 + SSD R$ 400 = R$ 1.000
    const a = await orderWithService(env, ctx, 60000, 'Ana Prado');
    await addSsd(a.id);
    await approve(env, ctx, a.id);
    await pay(env, ctx, a.id, m.pix.id, 100000);
    await go(env, ctx, a.id, 'em_avaliacao');
    await go(env, ctx, a.id, 'servico_em_andamento');
    await go(env, ctx, a.id, 'servico_concluido');
    await go(env, ctx, a.id, 'pronta_para_retirada');
    await go(env, ctx, a.id, 'entregue');

    // OS ainda aberta com a outra peça: o custo dela não entra
    const b = await orderWithService(env, ctx, 10000, 'Bruno Costa');
    await addSsd(b.id);
    await approve(env, ctx, b.id);

    // O custo do produto muda depois: vale o custo de quando a peça saiu do estoque
    const p = await env.catalog.getProduct(ctx, ssd.id);
    await env.catalog.updateProduct(
      ctx,
      schemas['products.update'].parse({
        id: p.id,
        version: p.version,
        data: { name: p.name, priceCents: 40000, costCents: 25000, minStock: 0 },
      }),
    );

    const o = await overview(env, ctx);
    expect(o.receivedCents).toBe(100000);
    expect(o.partsCostCents).toBe(20000);
    expect(o.billing).toMatchObject({
      totalCents: 100000,
      productsCents: 40000,
      partsCostCents: 20000,
      grossProfitCents: 80000,
      orders: 1,
    });
    expect(o.expensesCents).toBe(0);
    expect(o.purchasesPaidCents).toBe(40000);
    expect(o.resultCents).toBe(80000);
    expect((await env.dashboard.summary(ctx)).finance).toMatchObject({ partsCostMonthCents: 20000, resultMonthCents: 80000 });
  });
});

describe('produto avulso na OS', () => {
  it('não mexe no estoque, aparece no orçamento e o custo digitado entra no custo das peças', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const m = await methods(env, ctx);
    const a = await orderWithService(env, ctx, 60000, 'Ana Prado');
    const item = await env.catalog.addItem(
      ctx,
      schemas['orders.addItem'].parse({
        orderId: a.id,
        kind: 'produto',
        loose: { name: 'Fonte 65W', detail: 'Genérica', warrantyDays: 90, unitCostCents: 5000 },
        values: { quantity: 2, unitPriceCents: 10000 },
      }),
    );
    expect(item).toMatchObject({ catalogId: null, name: 'Fonte 65W', unitCostCents: 5000, totalCents: 20000, warrantyDays: 90 });
    // Sem produto e sem cadastro: precisa de um ou de outro
    expect(() => schemas['orders.addItem'].parse({ orderId: a.id, kind: 'produto', values: { quantity: 1, unitPriceCents: 1 } })).toThrow();
    expect(() =>
      schemas['orders.addItem'].parse({ orderId: a.id, kind: 'servico', loose: { name: 'X' }, values: { quantity: 1, unitPriceCents: 1 } }),
    ).toThrow();

    // Alterar o custo do avulso fica no histórico
    const upd = await env.catalog.updateItem(
      ctx,
      schemas['orders.updateItem'].parse({
        id: item.id,
        version: item.version,
        values: { quantity: 2, unitPriceCents: 10000 },
        loose: { name: 'Fonte 65W', detail: 'Genérica', warrantyDays: 90, unitCostCents: 6000 },
      }),
    );
    expect(upd.unitCostCents).toBe(6000);

    await approve(env, ctx, a.id);
    await pay(env, ctx, a.id, m.pix.id, 80000);
    await go(env, ctx, a.id, 'em_avaliacao');
    await go(env, ctx, a.id, 'servico_em_andamento');
    await go(env, ctx, a.id, 'servico_concluido');
    await go(env, ctx, a.id, 'pronta_para_retirada');
    await go(env, ctx, a.id, 'entregue');

    const d = await env.orders.get(ctx, a.id);
    expect(d.events.some((e) => e.summary.startsWith('Incluiu produto avulso: 2 × Fonte 65W'))).toBe(true);
    expect(d.events.some((e) => e.summary === 'Alterou produto "Fonte 65W".')).toBe(true);
    const ov = await env.stock.overview(ctx, schemas['stock.overview'].parse({}));
    expect(ov.items).toHaveLength(0);
    const o = await overview(env, ctx);
    expect(o.billing).toMatchObject({ totalCents: 80000, productsCents: 20000, partsCostCents: 12000, orders: 1 });
  });
});

describe('OS recusada com taxa de avaliação', () => {
  it('a taxa vira o valor da OS, pode ser recebida e conta no faturamento; sem taxa não gera valor', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    await env.company.update(ctx, companyInputSchema.parse({ legalName: 'Enova Informática LTDA', documentPreferences: {} }));
    const m = await methods(env, ctx);

    const a = await orderWithService(env, ctx, 45000, 'Carla Dias');
    const b = await orderWithService(env, ctx, 30000, 'Davi Lima');
    for (const id of [a.id, b.id]) {
      await go(env, ctx, id, 'em_avaliacao');
      await go(env, ctx, id, 'aguardando_aprovacao');
    }
    const ra = await env.orders.changeStatus(
      ctx,
      schemas['orders.changeStatus'].parse({
        id: a.id,
        version: await version(env, ctx, a.id),
        to: 'recusada',
        evaluationFeeCents: 8000,
        deliveredTo: 'Carla Dias',
        deliveryOpinion: 'Declaro estar recebendo materiais constantes nesta Ordem de Serviço exatamente como entreguei para orçamento.',
      }),
    );
    expect(ra).toMatchObject({ status: 'recusada', evaluationFeeCents: 8000, deliveredAt: null });
    const term = await env.orders.deliveryTerm(ctx, a.id);
    expect(term.relativePath).toMatch(/Termo-Devolucao-OS-\d+-Carla\.pdf$/);
    expect(env.pdf.last).toContain('exatamente como entreguei para orçamento');
    expect(env.pdf.last).toContain('Devolvido sem reparo em');
    expect(env.pdf.last).not.toContain('Serviços executados');
    await go(env, ctx, b.id, 'recusada');

    const da = await env.orders.get(ctx, a.id);
    expect(da.financial.balanceCents).toBe(8000);
    await pay(env, ctx, a.id, m.pix.id, 8000);
    expect((await env.orders.get(ctx, a.id)).financial.balanceCents).toBe(0);
    expect((await env.orders.get(ctx, b.id)).financial.balanceCents).toBe(0);
    expect(await fail(pay(env, ctx, b.id, m.pix.id, 1000))).not.toBe('OK');

    const o = await overview(env, ctx);
    expect(o.billing).toMatchObject({ totalCents: 8000, servicesCents: 8000, productsCents: 0, orders: 1 });
    expect(o.receivedCents).toBe(8000);
    expect(o.pending.ordersCents).toBe(0);
  });
});
