import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { customerInputSchema, equipmentInputSchema, schemas, type OsStatusKey } from '@enova/contracts';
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

let seq = 0;
async function newOrder(env: Env, ctx: Ctx) {
  seq++;
  const c = await env.customers.create(
    ctx,
    schemas['customers.create'].parse({ data: customerInputSchema.parse({ name: `Cliente ${'ABCDEFGHIJ'[seq]} Teste` }) }),
  );
  const e = await env.equipment.create(ctx, equipmentInputSchema.parse({ customerId: c.id, type: 'notebook', brand: 'Dell' }));
  return env.orders.open(
    ctx,
    schemas['orders.open'].parse({
      customerId: c.id,
      equipmentId: e.id,
      reportedDefect: 'Não liga.',
      inspection: { generalCondition: 'bom', items: [], accessories: [] },
    }),
  );
}

const stockOf = async (env: Env, ctx: Ctx, id: string) => (await env.catalog.getProduct(ctx, id)).stockQty;
const version = async (env: Env, ctx: Ctx, id: string) => (await env.orders.get(ctx, id)).order.version;
const go = async (env: Env, ctx: Ctx, id: string, to: OsStatusKey, extra: Record<string, unknown> = {}) =>
  env.orders.changeStatus(
    ctx,
    schemas['orders.changeStatus'].parse({
      id,
      version: await version(env, ctx, id),
      to,
      ...(to === 'entregue' ? { acceptPending: true } : {}),
      ...extra,
    }),
  );
const addPart = (env: Env, ctx: Ctx, orderId: string, productId: string, quantity: number) =>
  env.catalog.addItem(
    ctx,
    schemas['orders.addItem'].parse({ orderId, kind: 'produto', catalogId: productId, values: { quantity, unitPriceCents: 5000 } }),
  );
const approve = async (env: Env, ctx: Ctx, orderId: string, decision: 'aprovado' | 'recusado' = 'aprovado') =>
  env.payments.decide(
    ctx,
    schemas['quotes.decide'].parse({
      orderId,
      version: await version(env, ctx, orderId),
      decision,
      customerName: 'Cliente',
      channel: 'presencial',
      note: decision === 'recusado' ? 'Achou caro' : null,
    }),
  );

async function product(env: Env, ctx: Ctx, stockQty = 10) {
  return env.catalog.createProduct(
    ctx,
    schemas['products.create'].parse({
      data: { name: `SSD ${randomUUID().slice(0, 4)}`, priceCents: 30000, costCents: 20000, stockQty, minStock: 2 },
    }),
  );
}

describe('estoque: movimentações manuais', () => {
  it('estoque inicial, entrada com custo médio, saída, ajuste, duplicidade e imutabilidade', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const p = await product(env, ctx, 10);
    let mov = await env.stock.movements(ctx, schemas['stock.movements'].parse({ productId: p.id }));
    expect(mov.items).toHaveLength(1);
    expect(mov.items[0]).toMatchObject({ kind: 'inicial', quantity: 10, balanceAfter: 10 });

    const req = randomUUID();
    const sup = await env.stock.createSupplier(
      ctx,
      schemas['suppliers.create'].parse({ name: 'Distribuidora X', document: '11.222.333/0001-81' }),
    );
    const entrada = { requestId: req, productId: p.id, kind: 'entrada', quantity: 10, unitCostCents: 26000, supplierId: sup.id };
    await env.stock.move(ctx, schemas['stock.move'].parse(entrada));
    await env.stock.move(ctx, schemas['stock.move'].parse(entrada)); // repetido
    let prod = await env.catalog.getProduct(ctx, p.id);
    expect(prod.stockQty).toBe(20);
    expect(prod.costCents).toBe(23000); // (10×200 + 10×260) / 20

    expect(
      await fail(
        env.stock.move(
          ctx,
          schemas['stock.move'].parse({ requestId: randomUUID(), productId: p.id, kind: 'saida', quantity: 99, reason: 'Venda' }),
        ),
      ),
    ).toContain('Só há 20');
    expect(schemas['stock.move'].safeParse({ requestId: randomUUID(), productId: p.id, kind: 'saida', quantity: 1 }).success).toBe(false);
    await env.stock.move(
      ctx,
      schemas['stock.move'].parse({ requestId: randomUUID(), productId: p.id, kind: 'saida', quantity: 3, reason: 'Venda no balcão' }),
    );
    await env.stock.move(
      ctx,
      schemas['stock.move'].parse({ requestId: randomUUID(), productId: p.id, kind: 'ajuste', quantity: 15, reason: 'Inventário' }),
    );
    expect(await stockOf(env, ctx, p.id)).toBe(15);

    mov = await env.stock.movements(ctx, schemas['stock.movements'].parse({ productId: p.id }));
    expect(mov.items.map((m) => [m.kind, m.quantity, m.balanceAfter])).toEqual([
      ['ajuste', -2, 15],
      ['saida', -3, 17],
      ['entrada', 10, 20],
      ['inicial', 10, 10],
    ]);
    expect(mov.items[2]!.supplierName).toBe('Distribuidora X');

    expect(() => env.opened.sqlite.prepare('delete from stock_movements').run()).toThrow(/não podem ser apagadas/);
    expect(() => env.opened.sqlite.prepare('update stock_movements set quantity = 1').run()).toThrow(/não podem ser alteradas/);

    // O cadastro do produto não muda o estoque
    prod = await env.catalog.getProduct(ctx, p.id);
    const up = await env.catalog.updateProduct(
      ctx,
      schemas['products.update'].parse({ id: p.id, version: prod.version, data: { ...prod, stockQty: 999 } }),
    );
    expect(up.stockQty).toBe(15);

    // Fornecedor com CPF/CNPJ repetido
    expect(
      await fail(env.stock.createSupplier(ctx, schemas['suppliers.create'].parse({ name: 'Outro', document: '11222333000181' }))),
    ).toContain('já é do fornecedor');

    // Permissões
    await env.users.create(ctx, {
      name: 'Maria',
      username: 'maria',
      email: null,
      role: 'funcionario',
      password: '1234',
      permissions: ['estoque.visualizar', 'estoque.movimentar'],
    });
    const s = await env.auth.login({ login: 'maria', password: '1234', keepConnected: false });
    const emp = (await env.auth.resolve(s.token)).ctx;
    expect(
      await fail(
        env.stock.move(
          emp,
          schemas['stock.move'].parse({ requestId: randomUUID(), productId: p.id, kind: 'ajuste', quantity: 1, reason: 'x' }),
        ),
      ),
    ).toContain('FORBIDDEN');
  });
});

describe('estoque integrado à OS', () => {
  it('lançar no orçamento não baixa; baixa ao concluir; ajusta quantidade, remoção e cancelamento', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const p = await product(env, ctx, 10);
    const os = await newOrder(env, ctx);
    const item = await addPart(env, ctx, os.id, p.id, 2);
    expect(await stockOf(env, ctx, p.id)).toBe(10);
    let ov = await env.stock.overview(ctx, schemas['stock.overview'].parse({}));
    expect(ov.items.find((i) => i.id === p.id)!.reservedQty).toBe(2);
    expect(ov.consumeOn).toBe('servico_concluido');

    await approve(env, ctx, os.id);
    expect(await stockOf(env, ctx, p.id)).toBe(10); // aprovado ainda não baixa (regra padrão)
    await go(env, ctx, os.id, 'em_avaliacao');
    await go(env, ctx, os.id, 'servico_em_andamento');
    await go(env, ctx, os.id, 'servico_concluido');
    expect(await stockOf(env, ctx, p.id)).toBe(8);
    let d = await env.orders.get(ctx, os.id);
    expect(d.stock.consumedAt).not.toBeNull();
    expect(d.events.some((e) => e.kind === 'estoque' && e.summary.includes('saída de 2'))).toBe(true);
    ov = await env.stock.overview(ctx, schemas['stock.overview'].parse({}));
    expect(ov.items.find((i) => i.id === p.id)!.reservedQty).toBe(0);

    // Depois da baixa, mudança de quantidade movimenta na hora
    await env.catalog.updateItem(
      ctx,
      schemas['orders.updateItem'].parse({ id: item.id, version: item.version, values: { quantity: 3, unitPriceCents: 5000 } }),
    );
    expect(await stockOf(env, ctx, p.id)).toBe(7);
    await env.catalog.removeItem(ctx, item.id);
    expect(await stockOf(env, ctx, p.id)).toBe(10);
    await addPart(env, ctx, os.id, p.id, 1);
    expect(await stockOf(env, ctx, p.id)).toBe(9);

    // Mudar de status de novo não baixa outra vez
    await go(env, ctx, os.id, 'cliente_avisado');
    await go(env, ctx, os.id, 'entregue');
    expect(await stockOf(env, ctx, p.id)).toBe(9);
    d = await env.orders.get(ctx, os.id);
    expect(d.order.status).toBe('entregue');
  });

  it('"dar baixa agora", cancelamento devolve, recusa não baixa e regra "orçamento aprovado"', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const p = await product(env, ctx, 5);

    const a = await newOrder(env, ctx);
    await addPart(env, ctx, a.id, p.id, 2);
    expect(await env.stock.releaseOrder(ctx, a.id)).toEqual({ moved: 2 });
    expect(await stockOf(env, ctx, p.id)).toBe(3);
    expect(await fail(env.stock.releaseOrder(ctx, a.id))).toContain('já saíram');
    await go(env, ctx, a.id, 'cancelada', { note: 'Cliente desistiu' });
    expect(await stockOf(env, ctx, p.id)).toBe(5);

    const b = await newOrder(env, ctx);
    await addPart(env, ctx, b.id, p.id, 1);
    await approve(env, ctx, b.id, 'recusado');
    await env.stock.setConsumeOn(ctx, 'orcamento_aprovado');
    await go(env, ctx, b.id, 'em_avaliacao');
    expect(await stockOf(env, ctx, p.id)).toBe(5);
    expect(await fail(env.stock.releaseOrder(ctx, b.id))).toContain('recusado');

    const c = await newOrder(env, ctx);
    await addPart(env, ctx, c.id, p.id, 4);
    await approve(env, ctx, c.id);
    expect(await stockOf(env, ctx, p.id)).toBe(1);

    // Peça usada mesmo sem estoque suficiente: fica negativo e aparece no filtro
    const d = await newOrder(env, ctx);
    await addPart(env, ctx, d.id, p.id, 3);
    await approve(env, ctx, d.id);
    expect(await stockOf(env, ctx, p.id)).toBe(-2);
    const ov = await env.stock.overview(ctx, schemas['stock.overview'].parse({ filter: 'negativo' }));
    expect(ov.items.map((i) => i.id)).toEqual([p.id]);
    expect(ov.negativeCount).toBe(1);
  });
});

describe('reabrir OS', () => {
  it('reabre OS entregue ou cancelada, com motivo, histórico, auditoria e estoque certo', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const p = await product(env, ctx, 5);
    const reopen = async (id: string, to: string, reason = 'Cliente voltou com o mesmo defeito') =>
      env.orders.reopen(ctx, schemas['orders.reopen'].parse({ id, version: await version(env, ctx, id), to, reason }));

    // Entregue → reaberta: peças continuam baixadas
    const a = await newOrder(env, ctx);
    await addPart(env, ctx, a.id, p.id, 1);
    await go(env, ctx, a.id, 'em_avaliacao');
    await go(env, ctx, a.id, 'servico_em_andamento');
    await go(env, ctx, a.id, 'servico_concluido');
    await go(env, ctx, a.id, 'cliente_avisado');
    await go(env, ctx, a.id, 'entregue', { deliveredTo: 'Cliente' });
    expect(await stockOf(env, ctx, p.id)).toBe(4);
    expect(await fail(reopen(a.id, 'servico_em_andamento', 'abc'))).toContain('mínimo 5');
    const ra = await reopen(a.id, 'servico_em_andamento');
    expect(ra).toMatchObject({ status: 'servico_em_andamento', deliveredAt: null, concludedAt: null });
    expect(await stockOf(env, ctx, p.id)).toBe(4);
    const d = await env.orders.get(ctx, a.id);
    expect(
      d.events.some((e) => e.summary === 'OS reaberta: Entregue → Serviço em andamento. Motivo: Cliente voltou com o mesmo defeito'),
    ).toBe(true);
    expect(await fail(reopen(a.id, 'em_testes'))).toContain('Só OS entregue, recusada ou cancelada');

    // Cancelada (peças devolvidas) → reaberta: baixa recomeça pela regra
    const b = await newOrder(env, ctx);
    await addPart(env, ctx, b.id, p.id, 2);
    await env.stock.releaseOrder(ctx, b.id);
    expect(await stockOf(env, ctx, p.id)).toBe(2);
    await go(env, ctx, b.id, 'cancelada', { note: 'Cliente desistiu' });
    expect(await stockOf(env, ctx, p.id)).toBe(4);
    const rb = await reopen(b.id, 'em_avaliacao', 'Cliente mudou de ideia');
    expect(rb).toMatchObject({ status: 'em_avaliacao', cancelledAt: null, cancelReason: null });
    expect(await stockOf(env, ctx, p.id)).toBe(4);
    expect((await env.orders.get(ctx, b.id)).stock.consumedAt).toBeNull();

    // Sem permissão
    await env.users.create(ctx, {
      name: 'Maria',
      username: 'maria',
      email: null,
      role: 'funcionario',
      password: '1234',
      permissions: ['os.visualizar', 'os.alterar_status'],
    });
    const s = await env.auth.login({ login: 'maria', password: '1234', keepConnected: false });
    const emp = (await env.auth.resolve(s.token)).ctx;
    await go(env, ctx, b.id, 'cancelada', { note: 'Desistiu de vez' });
    expect(
      await fail(
        env.orders.reopen(
          emp,
          schemas['orders.reopen'].parse({
            id: b.id,
            version: await version(env, ctx, b.id),
            to: 'em_avaliacao',
            reason: 'Tentativa sem permissão',
          }),
        ),
      ),
    ).toContain('FORBIDDEN');
  });
});
