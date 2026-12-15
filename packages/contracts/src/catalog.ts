import { z } from 'zod';

/*
 * Contratos da Etapa 5: cadastro de serviços e produtos e itens da OS.
 * Valores sempre em centavos (inteiro). Percentuais em centésimos de ponto (1050 = 10,50%).
 */

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null));
const id = z.string().uuid();
const cents = (msg = 'Valor inválido.') =>
  z.number({ message: msg }).int(msg).min(0, 'O valor não pode ser negativo.').max(1_000_000_000, 'Valor muito alto.');
const optInt = (max: number) =>
  z
    .number()
    .int()
    .min(0)
    .max(max)
    .nullable()
    .optional()
    .transform((v) => v ?? null);

// ---------- Dinheiro ----------

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const formatMoney = (centsValue: number | null | undefined) =>
  centsValue == null ? '—' : brl.format(centsValue / 100).replace(/\u00a0/g, ' ');
export const toCents = (reais: number) => Math.round(reais * 100);
export const fromCents = (c: number) => c / 100;
export const formatPercent = (bp: number) => `${(bp / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;

export const DISCOUNT_TYPES = { valor: 'R$', percentual: '%' } as const;
export type DiscountType = keyof typeof DISCOUNT_TYPES;

/**
 * Calcula um item: bruto = quantidade × unitário; desconto em reais (centavos) ou percentual (centésimos de %).
 * O desconto nunca passa do valor bruto. Usado na tela e no serviço (mesma conta nos dois lados).
 */
export function computeItem(quantity: number, unitPriceCents: number, discountType: DiscountType, discountValue: number) {
  const grossCents = quantity * unitPriceCents;
  const raw = discountType === 'percentual' ? Math.round((grossCents * discountValue) / 10_000) : discountValue;
  const discountCents = Math.min(Math.max(raw, 0), grossCents);
  return { grossCents, discountCents, totalCents: grossCents - discountCents };
}

// ---------- Serviços ----------

export const serviceInputSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome do serviço.').max(160),
  category: optText(80),
  description: optText(2000),
  priceCents: cents('Informe o preço padrão.'),
  /** Tempo estimado em minutos. */
  estimatedMinutes: optInt(100_000),
  warrantyDays: optInt(3650),
  notes: optText(2000),
  active: z.boolean().default(true),
});
export type ServiceInput = z.output<typeof serviceInputSchema>;

export interface ServiceDTO extends ServiceInput {
  id: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  /** Quantas vezes já foi usado em OS (itens não removidos). */
  usageCount: number;
}

// ---------- Produtos ----------

export const productInputSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome do produto.').max(160),
  category: optText(80),
  brand: optText(80),
  model: optText(80),
  specs: optText(2000),
  internalCode: optText(40),
  barcode: z
    .string()
    .trim()
    .max(40)
    .nullable()
    .optional()
    .transform((v) => (v ? v.replace(/\s/g, '') : null)),
  costCents: cents('Informe o custo.')
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  priceCents: cents('Informe o preço de venda.'),
  stockQty: z.number().int('Use números inteiros.').min(0, 'O estoque não pode ser negativo.').max(1_000_000).default(0),
  minStock: z.number().int('Use números inteiros.').min(0).max(1_000_000).default(0),
  supplier: optText(160),
  /** Fornecedor cadastrado (Etapa 8). O campo de texto acima fica para dados antigos/importados. */
  supplierId: z
    .string()
    .uuid()
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  warrantyDays: optInt(3650),
  active: z.boolean().default(true),
});
export type ProductInput = z.output<typeof productInputSchema>;

export interface ProductDTO extends ProductInput {
  id: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  hasPhoto: boolean;
  usageCount: number;
  /** Estoque atual menor ou igual ao mínimo (com mínimo definido). */
  lowStock: boolean;
}

// ---------- Itens da OS ----------

export const ITEM_KINDS = { servico: 'Serviço', produto: 'Produto' } as const;
export type ItemKind = keyof typeof ITEM_KINDS;

/** Como a peça entra no equipamento. */
export const PRODUCT_USAGES = { instalacao: 'Instalação', substituicao: 'Substituição', adicao: 'Adição de componente' } as const;
export type ProductUsage = keyof typeof PRODUCT_USAGES;

const itemValues = z
  .object({
    quantity: z.number().int('Use números inteiros.').min(1, 'A quantidade mínima é 1.').max(10_000),
    unitPriceCents: cents('Informe o valor unitário.'),
    discountType: z.enum(['valor', 'percentual']).default('valor'),
    /** Centavos (valor) ou centésimos de ponto percentual (percentual). */
    discountValue: z.number().int().min(0).default(0),
    notes: optText(1000),
    usage: z
      .enum(['instalacao', 'substituicao', 'adicao'])
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    serialNumber: optText(80),
  })
  .superRefine((v, ctx) => {
    if (v.discountType === 'percentual' && v.discountValue > 10_000)
      ctx.addIssue({ code: 'custom', path: ['discountValue'], message: 'O desconto não pode passar de 100%.' });
    if (v.discountType === 'valor' && v.discountValue > v.quantity * v.unitPriceCents)
      ctx.addIssue({ code: 'custom', path: ['discountValue'], message: 'O desconto não pode ser maior que o valor do item.' });
  });
export type OsItemValues = z.output<typeof itemValues>;

/** Produto avulso: não vem do cadastro e não mexe no estoque. Os dados são digitados na própria OS. */
export const looseProductSchema = z.object({
  name: z.string().trim().min(1, 'Informe o nome do produto.').max(160),
  detail: optText(160),
  category: optText(80),
  warrantyDays: optInt(3650),
  /** Custo unitário: entra no custo das peças (líquido) quando a OS é entregue. */
  unitCostCents: cents('Custo inválido.')
    .nullable()
    .optional()
    .transform((v) => v ?? null),
});
export type LooseProductInput = z.output<typeof looseProductSchema>;

export interface OsItemDTO extends OsItemValues {
  id: string;
  orderId: string;
  kind: ItemKind;
  /** Cadastro de origem; null = produto avulso (fora do estoque). */
  catalogId: string | null;
  /** Custo unitário guardado no item (produto avulso ou OS importada). */
  unitCostCents?: number | null;
  /** Nome e dados copiados do cadastro no momento da inclusão (o cadastro pode mudar ou ser inativado). */
  name: string;
  category: string | null;
  detail: string | null;
  warrantyDays: number | null;
  /** Preço do cadastro no momento da inclusão (para comparar com o cobrado). */
  catalogPriceCents: number;
  grossCents: number;
  discountCents: number;
  totalCents: number;
  version: number;
  createdAt: string;
  createdByName: string | null;
}

export interface OsTotalsDTO {
  servicesGrossCents: number;
  servicesDiscountCents: number;
  servicesTotalCents: number;
  productsGrossCents: number;
  productsDiscountCents: number;
  productsTotalCents: number;
  totalCents: number;
}

export function computeTotals(items: Pick<OsItemDTO, 'kind' | 'grossCents' | 'discountCents' | 'totalCents'>[]): OsTotalsDTO {
  const sum = (k: ItemKind, f: 'grossCents' | 'discountCents' | 'totalCents') =>
    items.filter((i) => i.kind === k).reduce((n, i) => n + i[f], 0);
  const t = {
    servicesGrossCents: sum('servico', 'grossCents'),
    servicesDiscountCents: sum('servico', 'discountCents'),
    servicesTotalCents: sum('servico', 'totalCents'),
    productsGrossCents: sum('produto', 'grossCents'),
    productsDiscountCents: sum('produto', 'discountCents'),
    productsTotalCents: sum('produto', 'totalCents'),
  };
  return { ...t, totalCents: t.servicesTotalCents + t.productsTotalCents };
}

// ---------- Operações ----------

const activeFilter = z.enum(['ativos', 'inativos', 'todos']).default('ativos');
const catalogList = z
  .object({
    query: z.string().trim().max(120).optional(),
    category: z.string().trim().max(80).optional(),
    status: activeFilter,
    lowStockOnly: z.boolean().optional(),
    limit: z.number().int().min(1).max(500).default(50),
    offset: z.number().int().min(0).default(0),
  })
  .optional();

export const catalogSchemas = {
  'services.list': catalogList,
  'services.get': z.object({ id }),
  'services.create': serviceInputSchema,
  'services.update': z.object({ id, version: z.number().int(), data: serviceInputSchema }),
  'services.remove': z.object({ id }),
  'services.categories': z.undefined().optional(),
  'products.list': catalogList,
  'products.get': z.object({ id }),
  'products.create': z.object({ data: productInputSchema, photoPath: z.string().min(1).nullable().optional() }),
  'products.update': z.object({ id, version: z.number().int(), data: productInputSchema }),
  'products.remove': z.object({ id }),
  'products.categories': z.undefined().optional(),
  'products.setPhoto': z.object({ id, filePath: z.string().min(1) }),
  'products.removePhoto': z.object({ id }),
  'products.photo': z.object({ id }),
  'orders.addItem': z
    .object({
      orderId: id,
      kind: z.enum(['servico', 'produto']),
      catalogId: id.nullable().optional(),
      loose: looseProductSchema.optional(),
      values: itemValues,
    })
    .superRefine((v, ctx) => {
      if (v.loose && v.kind !== 'produto') ctx.addIssue({ code: 'custom', path: ['loose'], message: 'Só produto pode ser avulso.' });
      if (!v.loose && !v.catalogId)
        ctx.addIssue({ code: 'custom', path: ['catalogId'], message: `Escolha o ${v.kind === 'servico' ? 'serviço' : 'produto'}.` });
    }),
  'orders.updateItem': z.object({ id, version: z.number().int(), values: itemValues, loose: looseProductSchema.optional() }),
  'orders.removeItem': z.object({ id }),
} as const;

export interface CatalogOutputs {
  'services.list': { items: ServiceDTO[]; total: number };
  'services.get': ServiceDTO;
  'services.create': ServiceDTO;
  'services.update': ServiceDTO;
  'services.remove': { ok: true };
  'services.categories': string[];
  'products.list': { items: ProductDTO[]; total: number };
  'products.get': ProductDTO;
  'products.create': ProductDTO;
  'products.update': ProductDTO;
  'products.remove': { ok: true };
  'products.categories': string[];
  'products.setPhoto': ProductDTO;
  'products.removePhoto': ProductDTO;
  'products.photo': { dataUrl: string };
  'orders.addItem': OsItemDTO;
  'orders.updateItem': OsItemDTO;
  'orders.removeItem': { ok: true };
}
