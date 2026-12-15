import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  companyInputSchema,
  computeQuote,
  customerInputSchema,
  equipmentInputSchema,
  financialSummary,
  schemas,
  type Permission,
} from '@enova/contracts';
import { AppError } from '@enova/core';
import { setup, withAdmin, type Env } from './helpers';

type Ctx = Awaited<ReturnType<typeof withAdmin>>['ctx'];

const fail = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return e instanceof AppError ? e.code : String(e);
  }
};

async function scenario(env: Env, ctx: Ctx) {
  await env.company.update(
    ctx,
    companyInputSchema.parse({
      legalName: 'Enova Informática LTDA',
      documentPreferences: {},
    }),
  );
  const c = await env.customers.create(
    ctx,
    schemas['customers.create'].parse({
      data: customerInputSchema.parse({ name: 'João da Silva' }),
    }),
  );
  const e = await env.equipment.create(
    ctx,
    equipmentInputSchema.parse({
      customerId: c.id,
      type: 'notebook',
      brand: 'Dell',
    }),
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
  const s = await env.catalog.createService(
    ctx,
    schemas['services.create'].parse({
      name: 'Reparo de placa',
      priceCents: 30000,
    }),
  );
  const p = await env.catalog.createProduct(
    ctx,
    schemas['products.create'].parse({
      data: { name: 'Conector DC', priceCents: 5000 },
    }),
  );
  await env.catalog.addItem(
    ctx,
    schemas['orders.addItem'].parse({
      orderId: os.id,
      kind: 'servico',
      catalogId: s.id,
      values: { quantity: 1, unitPriceCents: 30000 },
    }),
  );
  await env.catalog.addItem(
    ctx,
    schemas['orders.addItem'].parse({
      orderId: os.id,
      kind: 'produto',
      catalogId: p.id,
      values: { quantity: 2, unitPriceCents: 5000 },
    }),
  );
  return { os, s, p };
}

const version = async (env: Env, ctx: Ctx, id: string) => (await env.orders.get(ctx, id)).order.version;
const methods = async (env: Env, ctx: Ctx) => Object.fromEntries((await env.payments.listMethods(ctx)).map((m) => [m.kind, m.id]));
const pay = (env: Env, ctx: Ctx, orderId: string, methodId: string, amountCents: number, extra: Record<string, unknown> = {}) =>
  env.payments.register(
    ctx,
    schemas['payments.register'].parse({
      orderId,
      requestId: randomUUID(),
      methodId,
      amountCents,
      ...extra,
    }),
  );

async function employee(env: Env, admin: Ctx, permissions: Permission[]) {
  await env.users.create(admin, {
    name: 'Maria',
    username: 'maria',
    email: null,
    role: 'funcionario',
    password: '1234',
    permissions,
  });
  const s = await env.auth.login({
    login: 'maria',
    password: '1234',
    keepConnected: false,
  });
  return (await env.auth.resolve(s.token)).ctx;
}

describe('composição do orçamento', () => {
  it('itens → desconto do grupo → desconto geral', () => {
    const q = computeQuote(
      {
        servicesGrossCents: 30000,
        servicesDiscountCents: 0,
        servicesTotalCents: 30000,
        productsGrossCents: 10000,
        productsDiscountCents: 1000,
        productsTotalCents: 9000,
        totalCents: 39000,
      },
      {
        services: { type: 'percentual', value: 1000 },
        products: { type: 'valor', value: 500 },
        general: { type: 'valor', value: 1500 },
      },
    );
    expect(q).toMatchObject({
      servicesGroupDiscountCents: 3000,
      servicesDiscountTotalCents: 3000,
      productsDiscountTotalCents: 1500,
      generalDiscountCents: 1500,
      finalCents: 34000,
    });
  });

  it('situação financeira', () => {
    expect(financialSummary(0, []).status).toBe('sem_valor');
    expect(financialSummary(1000, []).status).toBe('pendente');
    expect(financialSummary(1000, [{ amountCents: 400, status: 'valido' }])).toMatchObject({ status: 'parcial', balanceCents: 600 });
    expect(financialSummary(1000, [{ amountCents: 1200, status: 'valido' }])).toMatchObject({
      status: 'pago',
      balanceCents: 0,
      creditCents: 200,
    });
    expect(financialSummary(1000, [{ amountCents: 1000, status: 'estornado' }]).status).toBe('estornado');
  });
});

describe('orçamento na OS', () => {
  it('descontos, aprovação que libera o serviço e nova decisão após mudança', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const { os, s } = await scenario(env, ctx);
    let q = await env.payments.setDiscounts(
      ctx,
      schemas['quotes.setDiscounts'].parse({
        orderId: os.id,
        version: await version(env, ctx, os.id),
        services: { type: 'percentual', value: 1000 },
        products: {},
        general: { type: 'valor', value: 1000 },
      }),
    );
    expect(q.finalCents).toBe(30000 - 3000 + 10000 - 1000);
    expect(
      await fail(
        env.payments.setDiscounts(
          ctx,
          schemas['quotes.setDiscounts'].parse({
            orderId: os.id,
            version: await version(env, ctx, os.id),
            services: { type: 'valor', value: 999_999 },
            products: {},
            general: {},
          }),
        ),
      ),
    ).toBe('VALIDATION');

    // em avaliação → aguardando aprovação → aprovado leva a "serviço em andamento"
    let o = (await env.orders.get(ctx, os.id)).order;
    o = await env.orders.changeStatus(
      ctx,
      schemas['orders.changeStatus'].parse({
        id: o.id,
        version: o.version,
        to: 'em_avaliacao',
      }),
    );
    o = await env.orders.changeStatus(
      ctx,
      schemas['orders.changeStatus'].parse({
        id: o.id,
        version: o.version,
        to: 'aguardando_aprovacao',
      }),
    );
    // recusa exige motivo
    expect(
      schemas['quotes.decide'].safeParse({
        orderId: o.id,
        version: o.version,
        decision: 'recusado',
        customerName: 'João',
        channel: 'telefone',
      }).success,
    ).toBe(false);
    q = await env.payments.decide(
      ctx,
      schemas['quotes.decide'].parse({
        orderId: o.id,
        version: o.version,
        decision: 'aprovado',
        customerName: 'João da Silva',
        channel: 'whatsapp',
      }),
    );
    expect(q).toMatchObject({
      status: 'aprovado',
      customerName: 'João da Silva',
      channel: 'whatsapp',
      decidedTotalCents: 36000,
      decidedByUser: 'Administrador',
    });
    let d = await env.orders.get(ctx, os.id);
    expect(d.order.status).toBe('servico_em_andamento');
    expect(d.events.some((e) => e.summary.startsWith('Orçamento aprovado por João da Silva (whatsapp), total R$ 360,00'))).toBe(true);

    // novo item depois de aprovado: pede nova decisão
    await env.catalog.addItem(
      ctx,
      schemas['orders.addItem'].parse({
        orderId: os.id,
        kind: 'servico',
        catalogId: s.id,
        values: { quantity: 1, unitPriceCents: 1000 },
      }),
    );
    d = await env.orders.get(ctx, os.id);
    expect(d.quote.status).toBe('alterado');
  });

  it('aprovar exige permissão própria e itens lançados', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const c = await env.customers.create(
      ctx,
      schemas['customers.create'].parse({
        data: customerInputSchema.parse({ name: 'Ana' }),
      }),
    );
    const e = await env.equipment.create(
      ctx,
      equipmentInputSchema.parse({
        customerId: c.id,
        type: 'console',
        brand: 'Sony',
      }),
    );
    const os = await env.orders.open(
      ctx,
      schemas['orders.open'].parse({
        customerId: c.id,
        equipmentId: e.id,
        reportedDefect: 'Sem imagem.',
        inspection: { generalCondition: 'bom', items: [], accessories: [] },
      }),
    );
    const input = schemas['quotes.decide'].parse({
      orderId: os.id,
      version: os.version,
      decision: 'aprovado',
      customerName: 'Ana',
      channel: 'presencial',
    });
    expect(await fail(env.payments.decide(ctx, input))).toBe('INVALID_STATE');
    const emp = await employee(env, ctx, ['os.visualizar', 'os.editar']);
    expect(await fail(env.payments.decide(emp, input))).toBe('FORBIDDEN');
  });
});

describe('pagamentos', () => {
  it('parciais, formas combinadas, sem duplicar, excedente com confirmação, estorno e comprovante', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const { os } = await scenario(env, ctx); // total R$ 400,00
    const m = await methods(env, ctx);
    expect(Object.keys(m).sort()).toEqual(['boleto', 'cartao_credito', 'cartao_debito', 'dinheiro', 'pix', 'transferencia']);

    const p1 = await pay(env, ctx, os.id, m.dinheiro!, 10000, {
      notes: 'sinal',
    });
    expect(p1).toMatchObject({
      receiptNumber: 1,
      methodName: 'Dinheiro',
      receivedByName: 'Administrador',
      excessCents: 0,
    });
    // mesmo envio duas vezes não duplica
    const requestId = randomUUID();
    const a = await env.payments.register(
      ctx,
      schemas['payments.register'].parse({
        orderId: os.id,
        requestId,
        methodId: m.pix!,
        amountCents: 15000,
      }),
    );
    const b = await env.payments.register(
      ctx,
      schemas['payments.register'].parse({
        orderId: os.id,
        requestId,
        methodId: m.pix!,
        amountCents: 15000,
      }),
    );
    expect(b.id).toBe(a.id);
    let d = await env.orders.get(ctx, os.id);
    expect(d.payments).toHaveLength(2);
    expect(d.financial).toMatchObject({
      totalCents: 40000,
      paidCents: 25000,
      balanceCents: 15000,
      status: 'parcial',
    });

    // acima do saldo: pede confirmação e registra o crédito
    expect(await fail(pay(env, ctx, os.id, m.cartao_credito!, 20000))).toBe('CONFLICT');
    const p3 = await pay(env, ctx, os.id, m.cartao_credito!, 20000, {
      confirmExcess: true,
    });
    expect(p3.excessCents).toBe(5000);
    d = await env.orders.get(ctx, os.id);
    expect(d.financial).toMatchObject({
      status: 'pago',
      balanceCents: 0,
      creditCents: 5000,
    });

    // estorno: exige justificativa e permissão; não se repete
    expect(schemas['payments.reverse'].safeParse({ id: p3.id, reason: 'x' }).success).toBe(false);
    const emp = await employee(env, ctx, ['os.visualizar', 'os.registrar_pagamento']);
    expect(
      await fail(
        env.payments.reverse(
          emp,
          schemas['payments.reverse'].parse({
            id: p3.id,
            reason: 'Cobrado errado',
          }),
        ),
      ),
    ).toBe('FORBIDDEN');
    const r = await env.payments.reverse(
      ctx,
      schemas['payments.reverse'].parse({
        id: p3.id,
        reason: 'Cobrado no cartão errado',
      }),
    );
    expect(r).toMatchObject({
      status: 'estornado',
      reverseReason: 'Cobrado no cartão errado',
      reversedByName: 'Administrador',
    });
    expect(await fail(env.payments.reverse(ctx, schemas['payments.reverse'].parse({ id: p3.id, reason: 'de novo' })))).toBe(
      'INVALID_STATE',
    );
    d = await env.orders.get(ctx, os.id);
    expect(d.financial).toMatchObject({
      paidCents: 25000,
      balanceCents: 15000,
      status: 'parcial',
    });
    expect(d.payments).toHaveLength(3);
    expect(d.events.filter((e) => e.kind === 'pagamento')).toHaveLength(3);
    expect(d.events.some((e) => e.kind === 'estorno' && e.summary.includes('Justificativa: Cobrado no cartão errado'))).toBe(true);

    // o banco impede apagar ou mudar o valor
    expect(() => env.opened.sqlite.prepare('DELETE FROM payments WHERE id = ?').run(p1.id)).toThrow(/não podem ser apagados/);
    expect(() => env.opened.sqlite.prepare('UPDATE payments SET amount_cents = 1 WHERE id = ?').run(p1.id)).toThrow(
      /não podem ser alterados/,
    );

    // comprovantes
    await env.payments.receipt(ctx, p1.id);
    for (const t of [
      'Comprovante de pagamento',
      'Nº 1',
      'João da Silva',
      'R$ 100,00',
      'Dinheiro',
      'OS nº 1',
      'Saldo restante',
      'R$ 150,00',
      'sinal',
    ])
      expect(env.pdf.last).toContain(t);
    await env.payments.receipt(ctx, p3.id);
    expect(env.pdf.last).toContain('ESTORNADO');
    // Formas de pagamento do orçamento: saem no PDF e ficam no histórico
    expect((await env.orders.get(ctx, os.id)).quote.paymentTerms).toBeNull(); // segue o texto padrão
    await env.payments.printQuote(ctx, os.id);
    expect(env.pdf.last).toContain('Condições de Pagamento');
    const ver = (await env.orders.get(ctx, os.id)).order.version;
    const q = await env.payments.setPaymentTerms(
      ctx,
      schemas['quotes.setPaymentTerms'].parse({
        orderId: os.id,
        version: ver,
        paymentTerms: 'PIX à vista com 5% de desconto\nCartão em até 3x',
      }),
    );
    expect(q.paymentTerms).toBe('PIX à vista com 5% de desconto\nCartão em até 3x');
    expect((await env.orders.get(ctx, os.id)).events.some((e) => e.summary === 'Alterou as formas de pagamento do orçamento.')).toBe(true);
    await env.payments.printQuote(ctx, os.id);
    for (const t of ['Orçamento', 'Reparo de placa', 'Conector DC', 'Total final', 'R$ 400,00', 'Cartão em até 3x'])
      expect(env.pdf.last).toContain(t);
  });

  it('OS cancelada não recebe; formas de pagamento cadastráveis', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const { os } = await scenario(env, ctx);
    const outra = await env.payments.createMethod(ctx, 'Crediário da loja');
    expect(outra).toMatchObject({
      kind: 'outro',
      active: true,
      builtIn: false,
    });
    expect(await fail(env.payments.createMethod(ctx, 'crediário da loja'))).toBe('CONFLICT');
    await pay(env, ctx, os.id, outra.id, 1000);
    const off = await env.payments.setMethodActive(
      ctx,
      schemas['paymentMethods.setActive'].parse({
        id: outra.id,
        version: outra.version,
        active: false,
      }),
    );
    expect(await fail(pay(env, ctx, os.id, off.id, 1000))).toBe('INVALID_STATE');
    const o = (await env.orders.get(ctx, os.id)).order;
    await env.orders.changeStatus(
      ctx,
      schemas['orders.changeStatus'].parse({
        id: o.id,
        version: o.version,
        to: 'cancelada',
        note: 'Cliente desistiu',
      }),
    );
    expect(await fail(pay(env, ctx, os.id, (await methods(env, ctx)).pix!, 1000))).toBe('INVALID_STATE');
  });
});
