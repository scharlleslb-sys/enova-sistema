import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  companyInputSchema,
  computeItem,
  computeTotals,
  customerInputSchema,
  equipmentInputSchema,
  formatMoney,
  schemas,
  type Permission,
} from '@enova/contracts';
import { AppError } from '@enova/core';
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

const svc = (data: Record<string, unknown>) => schemas['services.create'].parse(data);
const prod = (data: Record<string, unknown>, photoPath?: string) => schemas['products.create'].parse({ data, photoPath });

async function openOrder(env: Env, ctx: Ctx) {
  const c = await env.customers.create(
    ctx,
    schemas['customers.create'].parse({ data: customerInputSchema.parse({ name: 'João da Silva', phone: '11987654321' }) }),
  );
  const e = await env.equipment.create(
    ctx,
    equipmentInputSchema.parse({ customerId: c.id, type: 'notebook', brand: 'Dell', model: 'Inspiron 15' }),
  );
  return env.orders.open(
    ctx,
    schemas['orders.open'].parse({
      customerId: c.id,
      equipmentId: e.id,
      reportedDefect: 'Lento demais.',
      inspection: { generalCondition: 'bom', items: [], accessories: [] },
    }),
  );
}

const add = (env: Env, ctx: Ctx, orderId: string, kind: 'servico' | 'produto', catalogId: string, values: Record<string, unknown>) =>
  env.catalog.addItem(ctx, schemas['orders.addItem'].parse({ orderId, kind, catalogId, values }));

async function employee(env: Env, admin: Ctx, permissions: Permission[]) {
  await env.users.create(admin, { name: 'Maria', username: 'maria', email: null, role: 'funcionario', password: '1234', permissions });
  const s = await env.auth.login({ login: 'maria', password: '1234', keepConnected: false });
  return (await env.auth.resolve(s.token)).ctx;
}

describe('cálculo de itens', () => {
  it('desconto em reais ou percentual, nunca maior que o item', () => {
    expect(computeItem(2, 15000, 'valor', 2000)).toEqual({ grossCents: 30000, discountCents: 2000, totalCents: 28000 });
    expect(computeItem(3, 3333, 'percentual', 1000)).toEqual({ grossCents: 9999, discountCents: 1000, totalCents: 8999 });
    expect(computeItem(1, 5000, 'valor', 9000).totalCents).toBe(0);
    expect(formatMoney(123456)).toMatch(/R\$\s1\.234,56/);
    const v = { quantity: 1, unitPriceCents: 1000, discountType: 'valor', discountValue: 2000 };
    expect(
      schemas['orders.addItem'].safeParse({
        orderId: '0190f5c2-0000-7000-8000-000000000000',
        kind: 'servico',
        catalogId: '0190f5c2-0000-7000-8000-000000000000',
        values: v,
      }).success,
    ).toBe(false);
    expect(
      schemas['orders.addItem'].safeParse({
        orderId: '0190f5c2-0000-7000-8000-000000000000',
        kind: 'servico',
        catalogId: '0190f5c2-0000-7000-8000-000000000000',
        values: { ...v, discountType: 'percentual', discountValue: 10_001 },
      }).success,
    ).toBe(false);
  });

  it('totais separam serviços e produtos', () => {
    const t = computeTotals([
      { kind: 'servico', grossCents: 10000, discountCents: 1000, totalCents: 9000 },
      { kind: 'produto', grossCents: 30000, discountCents: 0, totalCents: 30000 },
    ]);
    expect(t).toMatchObject({ servicesGrossCents: 10000, servicesDiscountCents: 1000, productsTotalCents: 30000, totalCents: 39000 });
  });
});

describe('cadastro de serviços e produtos', () => {
  it('cadastra, pesquisa sem acento, filtra por categoria e inativa', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const f = await env.catalog.createService(
      ctx,
      svc({ name: 'Formatação', category: 'Software', priceCents: 12000, estimatedMinutes: 120, warrantyDays: 30 }),
    );
    await env.catalog.createService(ctx, svc({ name: 'Higienização de notebook', category: 'Manutenção', priceCents: 15000 }));
    expect(
      (await env.catalog.listServices(ctx, { query: 'formatacao', status: 'ativos', limit: 50, offset: 0 })).items.map((s) => s.name),
    ).toEqual(['Formatação']);
    expect((await env.catalog.listServices(ctx, { category: 'Manutenção', status: 'ativos', limit: 50, offset: 0 })).total).toBe(1);
    expect(await env.catalog.serviceCategories(ctx)).toEqual(['Manutenção', 'Software']);

    const off = await env.catalog.updateService(
      ctx,
      schemas['services.update'].parse({ id: f.id, version: f.version, data: { ...f, active: false } }),
    );
    expect(off.active).toBe(false);
    expect((await env.catalog.listServices(ctx, { status: 'ativos', limit: 50, offset: 0 })).total).toBe(1);
    expect((await env.catalog.listServices(ctx, { status: 'inativos', limit: 50, offset: 0 })).items[0]!.name).toBe('Formatação');
    // versão antiga é recusada
    expect(
      await code(env.catalog.updateService(ctx, schemas['services.update'].parse({ id: f.id, version: f.version, data: { ...f } }))),
    ).toBe('CONFLICT');
  });

  it('produto: códigos únicos, foto, estoque mínimo e alerta no Início', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const ssd = await env.catalog.createProduct(
      ctx,
      prod(
        {
          name: 'SSD 480GB',
          category: 'Armazenamento',
          brand: 'Kingston',
          model: 'A400',
          internalCode: 'SSD480',
          barcode: '7891234567890',
          costCents: 15000,
          priceCents: 25000,
          stockQty: 1,
          minStock: 2,
        },
        '/tmp/ssd.png',
      ),
    );
    expect(ssd).toMatchObject({ hasPhoto: true, lowStock: true });
    expect((await env.catalog.productPhoto(ctx, ssd.id)).dataUrl).toMatch(/^data:image\/jpeg/);
    expect(await code(env.catalog.createProduct(ctx, prod({ name: 'Outro', internalCode: 'SSD480', priceCents: 1 })))).toBe('CONFLICT');
    expect(await code(env.catalog.createProduct(ctx, prod({ name: 'Outro', barcode: '7891234567890', priceCents: 1 })))).toBe('CONFLICT');
    expect((await env.catalog.listProducts(ctx, { query: 'kingston', status: 'ativos', limit: 50, offset: 0 })).total).toBe(1);
    expect((await env.catalog.listProducts(ctx, { query: '7891234567890', status: 'ativos', limit: 50, offset: 0 })).total).toBe(1);
    expect((await env.catalog.listProducts(ctx, { lowStockOnly: true, status: 'ativos', limit: 50, offset: 0 })).total).toBe(1);

    const summary = await env.dashboard.summary(ctx);
    expect(summary.alerts.find((a) => a.to === '/produtos?baixo=1')?.title).toBe('1 produto(s) no estoque mínimo ou abaixo');

    const noPhoto = await env.catalog.removeProductPhoto(ctx, ssd.id);
    expect(noPhoto.hasPhoto).toBe(false);
    const up = await env.catalog.updateProduct(
      ctx,
      schemas['products.update'].parse({ id: ssd.id, version: noPhoto.version, data: { ...ssd, stockQty: 5 } }),
    );
    // Etapa 8: o estoque não muda pelo cadastro, só por movimentação
    expect(up.stockQty).toBe(ssd.stockQty);
    expect(up.lowStock).toBe(true);
    await env.stock.move(
      ctx,
      schemas['stock.move'].parse({ requestId: randomUUID(), productId: ssd.id, kind: 'entrada', quantity: 5, unitCostCents: 20000 }),
    );
    const after = await env.catalog.getProduct(ctx, ssd.id);
    expect(after.stockQty).toBe(ssd.stockQty + 5);
    expect(after.lowStock).toBe(false);
  });

  it('respeita as permissões', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const emp = await employee(env, ctx, ['servicos.visualizar', 'produtos.visualizar']);
    expect(await code(env.catalog.createService(emp, svc({ name: 'Formatação', priceCents: 1 })))).toBe('FORBIDDEN');
    expect(await code(env.catalog.createProduct(emp, prod({ name: 'SSD', priceCents: 1 })))).toBe('FORBIDDEN');
    expect(await code(env.catalog.listServices(emp, undefined))).toBe('OK');
  });
});

describe('serviços e produtos na OS', () => {
  it('lança itens com preço próprio, sem alterar o cadastro, e registra no histórico', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const s = await env.catalog.createService(ctx, svc({ name: 'Instalação de SSD', priceCents: 8000, warrantyDays: 90 }));
    const p = await env.catalog.createProduct(
      ctx,
      prod({ name: 'SSD 480GB', brand: 'Kingston', model: 'A400', priceCents: 25000, stockQty: 3 }),
    );
    const os = await openOrder(env, ctx);

    const i1 = await add(env, ctx, os.id, 'servico', s.id, { quantity: 1, unitPriceCents: 7000, discountType: 'valor', discountValue: 0 });
    const i2 = await add(env, ctx, os.id, 'produto', p.id, {
      quantity: 1,
      unitPriceCents: 25000,
      discountType: 'percentual',
      discountValue: 1000,
      usage: 'substituicao',
      serialNumber: 'SN123',
    });
    expect(i1).toMatchObject({ name: 'Instalação de SSD', catalogPriceCents: 8000, totalCents: 7000, warrantyDays: 90 });
    expect(i2).toMatchObject({
      detail: 'Kingston A400',
      discountCents: 2500,
      totalCents: 22500,
      usage: 'substituicao',
      serialNumber: 'SN123',
    });
    // o cadastro continua com o preço original e o estoque não muda (baixa só no módulo de estoque)
    expect((await env.catalog.getService(ctx, s.id)).priceCents).toBe(8000);
    expect(await env.catalog.getProduct(ctx, p.id)).toMatchObject({ priceCents: 25000, stockQty: 3, usageCount: 1 });

    let d = await env.orders.get(ctx, os.id);
    expect(d.totals).toMatchObject({ servicesTotalCents: 7000, productsGrossCents: 25000, productsDiscountCents: 2500, totalCents: 29500 });
    expect(d.events.filter((e) => e.kind === 'item').map((e) => e.summary)).toContain(
      'Incluiu serviço: 1 × Instalação de SSD a R$ 70,00; total R$ 70,00.',
    );

    // alterar: quantidade e desconto
    const u = await env.catalog.updateItem(
      ctx,
      schemas['orders.updateItem'].parse({
        id: i1.id,
        version: i1.version,
        values: { quantity: 2, unitPriceCents: 7000, discountType: 'valor', discountValue: 1000 },
      }),
    );
    expect(u.totalCents).toBe(13000);
    expect(
      await code(
        env.catalog.updateItem(
          ctx,
          schemas['orders.updateItem'].parse({ id: i1.id, version: i1.version, values: { quantity: 1, unitPriceCents: 1 } }),
        ),
      ),
    ).toBe('CONFLICT');

    // renomear e inativar o cadastro não muda a OS
    await env.catalog.updateService(
      ctx,
      schemas['services.update'].parse({ id: s.id, version: s.version, data: { ...s, name: 'Troca de SSD', active: false } }),
    );
    d = await env.orders.get(ctx, os.id);
    expect(d.items.find((i) => i.id === i1.id)?.name).toBe('Instalação de SSD');
    // inativo não pode ser lançado de novo nem excluído do cadastro
    expect(await code(add(env, ctx, os.id, 'servico', s.id, { quantity: 1, unitPriceCents: 1 }))).toBe('INVALID_STATE');
    expect(await code(env.catalog.removeService(ctx, s.id))).toBe('INVALID_STATE');

    // remover item: some dos totais, fica no histórico
    await env.catalog.removeItem(ctx, i2.id);
    d = await env.orders.get(ctx, os.id);
    expect(d.items).toHaveLength(1);
    expect(d.totals.totalCents).toBe(13000);
    expect(d.events.some((e) => e.summary.startsWith('Removeu produto: 1 × SSD 480GB'))).toBe(true);
  });

  it('OS encerrada não aceita itens; PDF mostra os itens e o total', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    await env.company.update(ctx, companyInputSchema.parse({ legalName: 'Enova Informática LTDA', documentPreferences: {} }));
    const s = await env.catalog.createService(ctx, svc({ name: 'Formatação', priceCents: 12000 }));
    const os = await openOrder(env, ctx);
    await add(env, ctx, os.id, 'servico', s.id, {
      quantity: 1,
      unitPriceCents: 12000,
      discountType: 'valor',
      discountValue: 2000,
      notes: 'com backup',
    });
    await env.orders.print(ctx, os.id);
    for (const t of ['Serviços', 'Formatação', 'com backup', 'R$ 120,00', 'R$ 100,00', 'Desconto nos serviços'])
      expect(env.pdf.last).toContain(t);

    await env.orders.changeStatus(
      ctx,
      schemas['orders.changeStatus'].parse({ id: os.id, version: os.version, to: 'cancelada', note: 'Cliente desistiu' }),
    );
    expect(await code(add(env, ctx, os.id, 'servico', s.id, { quantity: 1, unitPriceCents: 1 }))).toBe('INVALID_STATE');
  });

  it('lançar item exige permissão de editar OS', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const s = await env.catalog.createService(ctx, svc({ name: 'Formatação', priceCents: 12000 }));
    const os = await openOrder(env, ctx);
    const emp = await employee(env, ctx, ['os.visualizar', 'servicos.visualizar']);
    expect(await code(add(env, emp, os.id, 'servico', s.id, { quantity: 1, unitPriceCents: 1 }))).toBe('FORBIDDEN');
  });
});
