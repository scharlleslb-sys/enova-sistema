import { z } from 'zod';
import { onlyDigits } from './validators';

/*
 * Contratos da Etapa 8 (parte 1): estoque e fornecedores.
 * O estoque do produto só muda por movimentação (entrada, saída, ajuste, uso em OS, devolução de OS).
 * Movimentações nunca são apagadas nem alteradas.
 * Lançar peça no orçamento não baixa o estoque: a baixa acontece quando a OS chega ao evento configurado
 * (ou quando o técnico confirma "dar baixa agora"), e é devolvida se a peça sair da OS ou a OS for cancelada.
 */

const id = z.string().uuid();
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null));

export const STOCK_MOVEMENT_KINDS = {
  inicial: 'Estoque inicial',
  entrada: 'Entrada',
  saida: 'Saída',
  ajuste: 'Ajuste de inventário',
  uso_os: 'Uso em OS',
  devolucao_os: 'Devolução de OS',
  compra: 'Compra',
  compra_cancelada: 'Compra cancelada',
} as const;
export type StockMovementKind = keyof typeof STOCK_MOVEMENT_KINDS;

export const STOCK_OUT_REASONS = {
  venda_balcao: 'Venda no balcão',
  perda: 'Perda ou quebra',
  defeito: 'Defeito / devolução ao fornecedor',
  uso_interno: 'Uso interno',
  outro: 'Outro motivo',
} as const;

/** Quando a peça lançada na OS sai do estoque. */
export const STOCK_CONSUME_EVENTS = {
  orcamento_aprovado: 'Quando o orçamento é aprovado',
  servico_concluido: 'Quando o serviço é concluído',
  entregue: 'Quando o equipamento é entregue',
} as const;
export type StockConsumeEvent = keyof typeof STOCK_CONSUME_EVENTS;

export interface StockMovementDTO {
  id: string;
  productId: string;
  productName: string;
  kind: StockMovementKind;
  /** Variação: positiva entra, negativa sai. */
  quantity: number;
  balanceAfter: number;
  unitCostCents: number | null;
  reason: string | null;
  supplierId: string | null;
  supplierName: string | null;
  orderId: string | null;
  orderNumber: number | null;
  purchaseId: string | null;
  occurredAt: string;
  userName: string | null;
}

export interface StockProductDTO {
  id: string;
  name: string;
  category: string | null;
  internalCode: string | null;
  stockQty: number;
  minStock: number;
  costCents: number | null;
  priceCents: number;
  active: boolean;
  lowStock: boolean;
  /** Peças lançadas em OS abertas que ainda não saíram do estoque. */
  reservedQty: number;
  supplierId: string | null;
  supplierName: string | null;
}

export interface StockOverviewDTO {
  items: StockProductDTO[];
  total: number;
  /** Valor do estoque pelo custo (produtos com custo informado). */
  stockValueCents: number;
  lowCount: number;
  negativeCount: number;
  consumeOn: StockConsumeEvent;
}

// ---------- Fornecedores ----------

export const supplierInputSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome do fornecedor.').max(160),
  document: z
    .string()
    .trim()
    .max(20)
    .nullable()
    .optional()
    .transform((v) => (v ? onlyDigits(v) || null : null))
    .refine((v) => !v || v.length === 11 || v.length === 14, 'CPF deve ter 11 dígitos e CNPJ 14.'),
  contactName: optText(120),
  phone: z
    .string()
    .trim()
    .max(20)
    .nullable()
    .optional()
    .transform((v) => (v ? onlyDigits(v) || null : null)),
  whatsapp: z
    .string()
    .trim()
    .max(20)
    .nullable()
    .optional()
    .transform((v) => (v ? onlyDigits(v) || null : null)),
  email: z
    .string()
    .trim()
    .max(160)
    .nullable()
    .optional()
    .transform((v) => (v ? v.toLowerCase() : null))
    .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'E-mail inválido.'),
  notes: optText(2000),
  active: z.boolean().default(true),
});
export type SupplierInput = z.output<typeof supplierInputSchema>;

export interface SupplierDTO extends SupplierInput {
  id: string;
  version: number;
  createdAt: string;
}

// ---------- Operações ----------

export const stockSchemas = {
  'stock.overview': z.object({
    query: z.string().trim().max(120).optional(),
    filter: z.enum(['todos', 'baixo', 'negativo']).default('todos'),
    limit: z.number().int().min(1).max(500).default(50),
    offset: z.number().int().min(0).default(0),
  }),
  'stock.movements': z.object({
    productId: id.optional(),
    kind: z.enum(['inicial', 'entrada', 'saida', 'ajuste', 'uso_os', 'devolucao_os', 'compra', 'compra_cancelada']).optional(),
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
    limit: z.number().int().min(1).max(500).default(100),
    offset: z.number().int().min(0).default(0),
  }),
  'stock.move': z
    .object({
      /** Gerado pela tela ao abrir o formulário: repetir o envio não duplica a movimentação. */
      requestId: id,
      productId: id,
      kind: z.enum(['entrada', 'saida', 'ajuste']),
      /** Entrada e saída: quantidade movimentada. Ajuste: quantidade contada no inventário. */
      quantity: z.number().int('Use números inteiros.').min(0).max(1_000_000),
      unitCostCents: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
      supplierId: id.nullable().optional(),
      reason: optText(300),
    })
    .superRefine((v, ctx) => {
      if (v.kind !== 'ajuste' && v.quantity < 1) ctx.addIssue({ code: 'custom', path: ['quantity'], message: 'Informe a quantidade.' });
      if (v.kind !== 'entrada' && !v.reason) ctx.addIssue({ code: 'custom', path: ['reason'], message: 'Informe o motivo.' });
    }),
  'stock.releaseOrder': z.object({ orderId: id }),
  'stock.setConsumeOn': z.object({ event: z.enum(['orcamento_aprovado', 'servico_concluido', 'entregue']) }),
  'suppliers.list': z.object({
    query: z.string().trim().max(120).optional(),
    includeInactive: z.boolean().default(false),
  }),
  'suppliers.create': supplierInputSchema,
  'suppliers.update': z.object({ id, version: z.number().int(), data: supplierInputSchema }),
} as const;

export interface StockOutputs {
  'stock.overview': StockOverviewDTO;
  'stock.movements': { items: StockMovementDTO[]; total: number };
  'stock.move': StockMovementDTO;
  'stock.releaseOrder': { moved: number };
  'stock.setConsumeOn': { event: StockConsumeEvent };
  'suppliers.list': SupplierDTO[];
  'suppliers.create': SupplierDTO;
  'suppliers.update': SupplierDTO;
}
