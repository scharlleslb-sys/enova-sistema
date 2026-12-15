import { z } from 'zod';
import type { PaymentKind } from './payments';

/*
 * Contratos da Etapa 8: financeiro (contas a pagar e a receber, compras, visão por período).
 * Regra central: cada real é contado uma única vez.
 * - Recebimento de OS: o pagamento registrado na OS é a origem (o caixa só o espelha).
 * - Entradas e saídas avulsas do caixa contam como receita e despesa.
 * - Conta quitada pelo caixa: conta o lançamento do caixa. Conta quitada fora do caixa (banco): conta a própria conta.
 * - Sangria e suprimento só mudam o dinheiro de lugar; retirada do dono não é despesa da empresa.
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
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida.');

// ---------- Datas no horário de Brasília (UTC−3, sem horário de verão desde 2019) ----------

const OFFSET_MS = 3 * 3_600_000;
/** Dia local (AAAA-MM-DD) de um instante. */
export function localDay(d: Date): string {
  return new Date(d.getTime() - OFFSET_MS).toISOString().slice(0, 10);
}
/** Instante (UTC) em que começa o dia local informado. */
export function localDayStart(dayStr: string): Date {
  return new Date(Date.parse(`${dayStr}T00:00:00.000Z`) + OFFSET_MS);
}
/** Soma dias a um dia local. */
export function addDays(dayStr: string, days: number): string {
  return new Date(Date.parse(`${dayStr}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher), como AAAA-MM-DD. */
function easter(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Feriados nacionais em que os bancos não compensam (fixos, Carnaval, Sexta-feira Santa e Corpus Christi). */
export function bankHolidays(year: number): Set<string> {
  const fixed = ['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25'].map((d) => `${year}-${d}`);
  const p = easter(year);
  return new Set([...fixed, addDays(p, -48), addDays(p, -47), addDays(p, -2), addDays(p, 60)]);
}

/** É dia útil bancário (segunda a sexta, fora dos feriados nacionais)? */
export function isBusinessDay(dayStr: string): boolean {
  const wd = new Date(`${dayStr}T00:00:00.000Z`).getUTCDay();
  return wd !== 0 && wd !== 6 && !bankHolidays(Number(dayStr.slice(0, 4))).has(dayStr);
}

/** Soma dias úteis a um dia local (0 = o próprio dia). */
export function addBusinessDays(dayStr: string, days: number): string {
  let d = dayStr;
  for (let n = 0; n < days; ) {
    d = addDays(d, 1);
    if (isBusinessDay(d)) n += 1;
  }
  return d;
}

/** "2026-12-14" → "14/12/2026". */
export function formatDay(dayStr: string): string {
  const [y, m, d] = dayStr.split('-');
  return `${d}/${m}/${y}`;
}

// ---------- Categorias ----------

export const EXPENSE_CATEGORIES = {
  aluguel: 'Aluguel',
  energia: 'Energia elétrica',
  agua: 'Água',
  internet: 'Internet e telefone',
  salarios: 'Salários e pró-labore',
  impostos: 'Impostos e taxas',
  compra: 'Compras de peças e mercadorias',
  fornecedor: 'Pagamento de fornecedor',
  servicos_terceiros: 'Serviços de terceiros',
  manutencao: 'Manutenção',
  marketing: 'Marketing',
  despesa: 'Outras despesas',
} as const;
export type ExpenseCategory = keyof typeof EXPENSE_CATEGORIES;

export const INCOME_CATEGORIES = {
  servico_avulso: 'Serviço avulso',
  venda: 'Venda no balcão',
  outra_receita: 'Outras receitas',
} as const;
export type IncomeCategory = keyof typeof INCOME_CATEGORIES;

/** Nome de qualquer categoria (contas, caixa ou OS). */
export function categoryLabel(key: string): string {
  const all: Record<string, string> = {
    ...EXPENSE_CATEGORIES,
    ...INCOME_CATEGORIES,
    os: 'Ordens de serviço',
    entrada_avulsa: 'Entradas avulsas do caixa',
    compra_os: 'Peças compradas para OS',
    outro: 'Outras saídas',
    retirada: 'Retiradas',
  };
  return all[key] ?? key;
}

/** Categoria que a saída do caixa recebe quando quita uma conta a pagar. */
export function cashCategoryForBill(category: string): 'compra' | 'fornecedor' | 'despesa' {
  return category === 'compra' || category === 'fornecedor' ? category : 'despesa';
}

// ---------- Contas ----------

export const BILL_KINDS = { pagar: 'A pagar', receber: 'A receber' } as const;
export type BillKind = keyof typeof BILL_KINDS;
export const BILL_STATUSES = { aberto: 'Em aberto', pago: 'Paga', cancelado: 'Cancelada' } as const;
export type BillStatus = keyof typeof BILL_STATUSES;
export const BILL_PAID_VIA = { caixa: 'Pelo caixa', conta: 'Fora do caixa (conta bancária)' } as const;
export type BillPaidVia = keyof typeof BILL_PAID_VIA;

export interface BillDTO {
  id: string;
  number: number;
  kind: BillKind;
  description: string;
  category: string;
  categoryLabel: string;
  supplierId: string | null;
  supplierName: string | null;
  customerId: string | null;
  customerName: string | null;
  purchaseId: string | null;
  purchaseNumber: number | null;
  amountCents: number;
  dueDate: string;
  status: BillStatus;
  overdue: boolean;
  paidAt: string | null;
  paidVia: BillPaidVia | null;
  paidMethodName: string | null;
  paidByName: string | null;
  cancelledAt: string | null;
  cancelledByName: string | null;
  cancelReason: string | null;
  notes: string | null;
  createdAt: string;
  version: number;
}

const payNow = z.object({
  via: z.enum(['caixa', 'conta']),
  methodId: id,
  /** Só para quitação fora do caixa: dia em que foi paga/recebida (padrão: hoje). */
  paidOn: day.optional(),
});

const billData = z.object({
  kind: z.enum(['pagar', 'receber']),
  description: z.string().trim().min(2, 'Descreva a conta.').max(200),
  category: z.string().min(1, 'Escolha a categoria.').max(40),
  supplierId: id.nullable().optional(),
  customerId: id.nullable().optional(),
  amountCents: z.number().int().min(1, 'Informe o valor.').max(1_000_000_000),
  dueDate: day,
  notes: optText(1000),
});
const validCategory = (v: { kind: BillKind; category: string }, ctx: z.RefinementCtx) => {
  const ok = v.kind === 'pagar' ? v.category in EXPENSE_CATEGORIES : v.category in INCOME_CATEGORIES;
  if (!ok) ctx.addIssue({ code: 'custom', path: ['category'], message: 'Categoria inválida para este tipo de conta.' });
};

// ---------- Compras ----------

export interface PurchaseItemDTO {
  id: string;
  productId: string;
  productName: string;
  quantity: number;
  unitCostCents: number;
  totalCents: number;
}

export interface PurchaseDTO {
  id: string;
  number: number;
  supplierId: string | null;
  supplierName: string | null;
  invoiceNumber: string | null;
  purchasedOn: string;
  totalCents: number;
  status: 'registrada' | 'cancelada';
  notes: string | null;
  userName: string | null;
  bill: BillDTO | null;
  items: PurchaseItemDTO[];
  cancelledAt: string | null;
  cancelledByName: string | null;
  cancelReason: string | null;
  createdAt: string;
  version: number;
}

// ---------- Visão financeira ----------

export interface LedgerEntryDTO {
  /** Instante em que o dinheiro entrou ou saiu. */
  at: string;
  type: 'receita' | 'despesa' | 'retirada';
  /** De onde veio o lançamento. */
  origin: 'os' | 'caixa' | 'conta';
  originLabel: string;
  description: string;
  category: string;
  categoryLabel: string;
  methodName: string;
  methodKind: PaymentKind;
  amountCents: number;
  /** Taxa de cartão (só recebimentos de OS). */
  feeCents: number;
  link: string | null;
}

export interface FinanceGroupDTO {
  key: string;
  label: string;
  amountCents: number;
  feeCents: number;
  netCents: number;
  count: number;
}

export interface FinanceOverviewDTO {
  from: string;
  to: string;
  /** Faturamento: valor das OS concluídas no período (serviços e produtos), recebido ou não. */
  billing: {
    totalCents: number;
    servicesCents: number;
    productsCents: number;
    orders: number;
    /** Custo das peças usadas nessas OS (custo do produto quando saiu do estoque). */
    partsCostCents: number;
    /** Faturamento − custo das peças. */
    grossProfitCents: number;
  };
  /** Recebimento efetivo no período. */
  receivedCents: number;
  /** Taxas de cartão sobre o recebido. */
  feesCents: number;
  /** Recebido menos as taxas. */
  receivedNetCents: number;
  /** Custo das peças usadas nas OS finalizadas no período. */
  partsCostCents: number;
  /** Despesas da empresa, sem as compras de peças/mercadorias (essas viram estoque e entram pelo custo da peça usada). */
  expensesCents: number;
  /** Compras de peças/mercadorias pagas no período (só informativo: não entra no resultado). */
  purchasesPaidCents: number;
  withdrawalsCents: number;
  /** Resultado: recebido − taxas − custo das peças usadas − despesas. */
  resultCents: number;
  /** Hoje, sem depender do período. */
  pending: {
    ordersCents: number;
    ordersCount: number;
    receivableCents: number;
    receivableCount: number;
    payableCents: number;
    payableCount: number;
    overduePayableCents: number;
    overduePayableCount: number;
    overdueReceivableCents: number;
    overdueReceivableCount: number;
  };
  /** Disponibilidade: cartões já recebidos que ainda vão cair na conta. */
  toSettle: { totalNetCents: number; items: { day: string; grossCents: number; feeCents: number; netCents: number; count: number }[] };
  byMethod: FinanceGroupDTO[];
  incomeByCategory: FinanceGroupDTO[];
  expensesByCategory: FinanceGroupDTO[];
}

// ---------- Operações ----------

const period = z
  .object({ from: day, to: day })
  .refine((v) => v.from <= v.to, { message: 'A data inicial deve ser antes da final.', path: ['to'] });

export const financeSchemas = {
  'finance.overview': period,
  'finance.ledger': z.object({
    from: day,
    to: day,
    type: z.enum(['receita', 'despesa', 'retirada']).optional(),
    limit: z.number().int().min(1).max(1000).default(200),
    offset: z.number().int().min(0).default(0),
  }),
  'finance.reportPdf': period,
  'bills.list': z.object({
    kind: z.enum(['pagar', 'receber']).optional(),
    status: z.enum(['aberto', 'vencido', 'pago', 'cancelado', 'todos']).default('aberto'),
    query: z.string().trim().max(120).optional(),
    limit: z.number().int().min(1).max(500).default(100),
    offset: z.number().int().min(0).default(0),
  }),
  'bills.create': billData
    .extend({
      /** Gerado pela tela ao abrir o formulário: repetir o envio não duplica a conta. */
      requestId: id,
      /** Já paga/recebida no cadastro. */
      pay: payNow.nullable().optional(),
    })
    .superRefine(validCategory),
  'bills.update': z.object({ id, version: z.number().int(), data: billData.superRefine(validCategory) }),
  'bills.pay': payNow.extend({ id, version: z.number().int() }),
  'bills.cancel': z.object({
    id,
    version: z.number().int(),
    reason: z.string().trim().min(5, 'Escreva o motivo do cancelamento (mínimo 5 letras).').max(500),
  }),
  'purchases.list': z.object({
    query: z.string().trim().max(120).optional(),
    status: z.enum(['registrada', 'cancelada', 'todas']).default('todas'),
    limit: z.number().int().min(1).max(500).default(100),
    offset: z.number().int().min(0).default(0),
  }),
  'purchases.get': z.object({ id }),
  'purchases.create': z.object({
    requestId: id,
    supplierId: id.nullable().optional(),
    invoiceNumber: optText(60),
    purchasedOn: day,
    items: z
      .array(
        z.object({
          productId: id,
          quantity: z.number().int('Use números inteiros.').min(1, 'Informe a quantidade.').max(1_000_000),
          unitCostCents: z.number().int().min(0).max(1_000_000_000),
        }),
      )
      .min(1, 'Adicione pelo menos um produto.')
      .max(200),
    notes: optText(1000),
    payment: z.discriminatedUnion('mode', [
      z.object({ mode: z.literal('prazo'), dueDate: day }),
      z.object({ mode: z.literal('pago'), via: z.enum(['caixa', 'conta']), methodId: id }),
    ]),
  }),
  'purchases.cancel': z.object({
    id,
    version: z.number().int(),
    reason: z.string().trim().min(5, 'Escreva o motivo do cancelamento (mínimo 5 letras).').max(500),
  }),
} as const;

export interface FinanceOutputs {
  'finance.overview': FinanceOverviewDTO;
  'finance.ledger': { items: LedgerEntryDTO[]; total: number };
  'finance.reportPdf': { filePath: string };
  'bills.list': { items: BillDTO[]; total: number; totalCents: number };
  'bills.create': BillDTO;
  'bills.update': BillDTO;
  'bills.pay': BillDTO;
  'bills.cancel': BillDTO;
  'purchases.list': { items: PurchaseDTO[]; total: number };
  'purchases.get': PurchaseDTO;
  'purchases.create': PurchaseDTO;
  'purchases.cancel': PurchaseDTO;
}
