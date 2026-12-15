import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  companyInputSchema,
  customerInputSchema,
  equipmentInputSchema,
  schemas,
  type OsStatusKey,
  type ReportFilter,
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
const run = (env: Env, ctx: Ctx, kind: ReportFilter['kind'], extra: Partial<ReportFilter> = {}) =>
  env.reports.run(ctx, schemas['reports.run'].parse({ kind, from: '2026-12-01', to: TODAY, ...extra }));

async function scenario() {
  const env = setup();
  const { ctx } = await withAdmin(env);
  await env.company.update(ctx, companyInputSchema.parse({ legalName: 'Enova Informática LTDA', documentPreferences: {} }));
  const m = await methods(env, ctx);
  const ssd = await env.catalog.createProduct(
    ctx,
    schemas['products.create'].parse({
      data: { name: 'SSD 480GB', category: 'Armazenamento', priceCents: 40000, costCents: 20000, stockQty: 3, minStock: 5 },
    }),
  );
  const addSsd = (orderId: string) =>
    env.catalog.addItem(
      ctx,
      schemas['orders.addItem'].parse({ orderId, kind: 'produto', catalogId: ssd.id, values: { quantity: 1, unitPriceCents: 40000 } }),
    );

  // OS finalizada: serviço R$ 600 + SSD R$ 400, paga no PIX
  const a = await orderWithService(env, ctx, 60000, 'Ana Prado');
  await addSsd(a.id);
  await approve(env, ctx, a.id);
  await pay(env, ctx, a.id, m.pix.id, 100000);
  await go(env, ctx, a.id, 'em_avaliacao');
  await go(env, ctx, a.id, 'servico_em_andamento');
  await go(env, ctx, a.id, 'servico_concluido');
  await go(env, ctx, a.id, 'pronta_para_retirada');
  await go(env, ctx, a.id, 'entregue');

  // OS aberta: R$ 100 + SSD R$ 400, R$ 150 em dinheiro
  const b = await orderWithService(env, ctx, 10000, 'Bruno Costa');
  await addSsd(b.id);
  await approve(env, ctx, b.id);
  await pay(env, ctx, b.id, m.dinheiro.id, 15000);
  return { env, ctx, a, b, ssd };
}

describe('relatórios', () => {
  it('Total Bruto x Líquido: tudo que entrou, tudo que saiu (taxas, peças, despesas) e o líquido do mês', async () => {
    const { env, ctx } = await scenario();
    const m = await methods(env, ctx);
    await env.finance.createBill(
      ctx,
      schemas['bills.create'].parse({
        requestId: randomUUID(),
        kind: 'pagar',
        description: 'Conta de luz',
        category: 'energia',
        amountCents: 10000,
        dueDate: TODAY,
        pay: { via: 'conta', methodId: m.pix.id },
      }),
    );
    // Compra de peça no caixa para uma OS: é custo da OS e sai do líquido; compra sem OS vira estoque
    await env.cash.open(ctx, schemas['cash.open'].parse({ openingCashCents: 20000 }));
    const a = (await env.orders.list(ctx, { limit: 50, offset: 0 })).items.find((o) => o.number === 2)!; // OS em aberto
    const mv = (orderId: string | null, amountCents: number) =>
      env.cash.addMovement(
        ctx,
        schemas['cash.addMovement'].parse({
          requestId: randomUUID(),
          kind: 'saida',
          category: 'compra',
          amountCents,
          methodId: m.dinheiro.id,
          description: 'Cabo',
          orderId,
        }),
      );
    await mv(a.id, 3000);
    await mv(null, 4000);
    const rep = await run(env, ctx, 'entradas');
    expect(rep.rows).toEqual(expect.arrayContaining([expect.objectContaining({ category: 'Peças compradas para OS', outgo: 3000 })]));
    expect(rep.title).toBe('Total Bruto x Líquido');
    expect(rep.rows.filter((r) => r.type === 'Entrada').map((r) => r.income)).toEqual([100000, 15000]);
    expect(rep.rows.filter((r) => r.type === 'Saída').map((r) => [r.category, r.outgo])).toEqual(
      expect.arrayContaining([
        ['Custo das peças', 20000],
        ['Energia elétrica', 10000],
      ]),
    );
    expect(rep.totals).toMatchObject({ income: 115000, outgo: 33000 });
    const val = (label: RegExp) => rep.summary.find((x) => label.test(x.label))?.value.replace(/\s/g, ' ');
    expect(val(/^Total bruto/)).toBe('R$ 1.150,00');
    expect(val(/^Total de saídas/)).toBe('R$ 330,00');
    expect(val(/^Total líquido/)).toBe('R$ 820,00'); // 1.150 − peças 200 − luz 100 − peça comprada para a OS 30
    expect(val(/^Compras de peças pagas/)).toBe('R$ 40,00');
    const vazio = await run(env, ctx, 'entradas', { from: '2026-11-01', to: '2026-11-30' });
    expect(vazio.rows).toEqual([]);
    expect(vazio.totals).toBeNull();
  });

  it('OS, serviços, produtos com custo, estoque, clientes e produtividade', async () => {
    const { env, ctx, b } = await scenario();
    const os = await run(env, ctx, 'os');
    expect(os.rows.map((r) => [r.number, r.total, r.paid, r.balance])).toEqual([
      [1, 100000, 100000, 0],
      [2, 50000, 15000, 35000],
    ]);
    expect(os.totals).toMatchObject({ total: 150000, paid: 115000, balance: 35000 });
    expect((await run(env, ctx, 'os', { status: 'entregue' })).rows).toHaveLength(1);
    const bCustomer = (await env.orders.get(ctx, b.id)).order.customerId;
    expect((await run(env, ctx, 'os', { customerId: bCustomer })).rows.map((r) => r.number)).toEqual([2]);

    // Só a OS concluída entra em serviços/produtos
    expect((await run(env, ctx, 'servicos')).rows).toEqual([
      expect.objectContaining({ name: 'Serviço Ana Prado', quantity: 1, total: 60000 }),
    ]);
    expect((await run(env, ctx, 'produtos')).rows).toEqual([
      expect.objectContaining({ name: 'SSD 480GB', category: 'Armazenamento', quantity: 1, total: 40000, cost: 20000, profit: 20000 }),
    ]);

    const est = await run(env, ctx, 'estoque');
    expect(est.rows).toEqual([
      expect.objectContaining({ name: 'SSD 480GB', stock: 2, out: 1, value: 40000, situation: 'Abaixo do mínimo' }),
    ]);
    expect((await run(env, ctx, 'estoque', { category: 'Outra' })).rows).toEqual([]);

    const cli = await run(env, ctx, 'clientes');
    expect(cli.rows.map((r) => [r.name, r.orders, r.paid])).toEqual([
      ['Ana Prado', 1, 100000],
      ['Bruno Costa', 1, 15000],
    ]);
    expect((await run(env, ctx, 'equipamentos')).rows).toHaveLength(2);
    expect((await run(env, ctx, 'pagamentos')).totals).toMatchObject({ amount: 115000 });

    const prod = await run(env, ctx, 'produtividade');
    expect(prod.rows).toEqual([expect.objectContaining({ opened: 2, concluded: 1, delivered: 1, payments: 2, received: 115000 })]);
  });

  it('exporta PDF e planilha e respeita as permissões', async () => {
    const { env, ctx } = await scenario();
    const f = schemas['reports.pdf'].parse({ kind: 'entradas', from: '2026-12-01', to: TODAY });
    const doc = await env.reports.pdf(ctx, f);
    expect(doc.relativePath).toMatch(/^Relatorios\/2026\/relatorio-entradas-/);
    const html = new TextDecoder().decode(env.files.files.get(doc.relativePath));
    expect(html).toContain('Total Bruto x Líquido');
    expect(html).toContain('Total líquido (fechamento)');

    const csv = await env.reports.csv(ctx, schemas['reports.csv'].parse({ kind: 'os', from: '2026-12-01', to: TODAY }));
    const text = new TextDecoder().decode(env.files.files.get(csv.relativePath));
    const lines = text
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\r\n');
    expect(lines[0]).toBe('Nº;Entrada;Saída;Cliente;Equipamento;Status;Aberta por;Total;Pago;Saldo');
    expect(lines[1]).toContain(';1000,00;1000,00;0,00');
    expect(lines.at(-1)).toBe('Totais;;;;;;;1500,00;1150,00;350,00');
    // Pela data de saída: só as OS entregues, recusadas ou canceladas no período
    const bySaida = await env.reports.run(
      ctx,
      schemas['reports.run'].parse({ kind: 'os', from: '2026-12-01', to: TODAY, dateBy: 'saida' }),
    );
    const byEntrada = await env.reports.run(ctx, schemas['reports.run'].parse({ kind: 'os', from: '2026-12-01', to: TODAY }));
    expect(bySaida.rows.every((r) => r.leftAt !== null)).toBe(true);
    expect(bySaida.rows.length).toBe(byEntrada.rows.filter((r) => r.leftAt !== null).length);
    expect(bySaida.subtitle).toContain('Pela data de saída');

    await env.users.create(ctx, {
      name: 'Maria',
      username: 'maria',
      email: null,
      role: 'funcionario',
      password: '1234',
      permissions: ['relatorios.operacionais'],
    });
    const sess = await env.auth.login({ login: 'maria', password: '1234', keepConnected: false });
    const tec = (await env.auth.resolve(sess.token)).ctx;
    expect((await run(env, tec, 'os')).rows).toHaveLength(2);
    expect(await fail(run(env, tec, 'entradas'))).toMatch(/FORBIDDEN/);
  });
});
