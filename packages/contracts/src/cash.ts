import { z } from 'zod';
import { PAYMENT_KINDS, type PaymentKind } from './payments';

/*
 * Contratos da Etapa 7: caixa.
 * O caixa recebe sozinho os pagamentos das OS (sem lançar de novo) e separa o dinheiro físico da gaveta
 * do que entra por PIX, cartões, transferência e boleto. Movimentações nunca são apagadas: lançamento manual
 * errado é cancelado com justificativa enquanto o caixa está aberto.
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

export const CASH_MOVEMENT_KINDS = {
  entrada_os: 'Recebimento de OS',
  estorno_os: 'Estorno de pagamento de OS',
  entrada_manual: 'Entrada avulsa',
  saida: 'Saída',
  sangria: 'Sangria',
  suprimento: 'Suprimento',
} as const;
export type CashMovementKind = keyof typeof CASH_MOVEMENT_KINDS;

/** Lançamentos feitos à mão na tela do caixa. Os de OS entram sozinhos. */
export const MANUAL_CASH_KINDS = ['entrada_manual', 'saida', 'sangria', 'suprimento'] as const;
export type ManualCashKind = (typeof MANUAL_CASH_KINDS)[number];

export const CASH_DIRECTION: Record<CashMovementKind, 'entrada' | 'saida'> = {
  entrada_os: 'entrada',
  estorno_os: 'saida',
  entrada_manual: 'entrada',
  saida: 'saida',
  sangria: 'saida',
  suprimento: 'entrada',
};

export const CASH_OUT_CATEGORIES = {
  despesa: 'Despesa',
  compra: 'Compra',
  fornecedor: 'Pagamento de fornecedor',
  retirada: 'Retirada',
  outro: 'Outra saída',
} as const;
export type CashOutCategory = keyof typeof CASH_OUT_CATEGORIES;

/** O que fazer quando um pagamento de OS é registrado sem caixa aberto. */
export const CASH_NO_SESSION_RULES = {
  pendente: 'Registrar o pagamento e lançar no caixa quando ele for aberto',
  bloquear: 'Não deixar registrar pagamento sem caixa aberto',
} as const;
export type CashNoSessionRule = keyof typeof CASH_NO_SESSION_RULES;

export interface CashSessionDTO {
  id: string;
  number: number;
  status: 'aberto' | 'fechado';
  openedAt: string;
  openedByName: string | null;
  openingCashCents: number;
  openingNote: string | null;
  closedAt: string | null;
  closedByName: string | null;
  expectedCashCents: number | null;
  countedCashCents: number | null;
  differenceCents: number | null;
  closingNote: string | null;
  reopenCount: number;
  lastReopenedAt: string | null;
  lastReopenedByName: string | null;
  lastReopenReason: string | null;
  version: number;
}

export interface CashMovementDTO {
  id: string;
  sessionId: string;
  kind: CashMovementKind;
  direction: 'entrada' | 'saida';
  category: CashOutCategory | null;
  amountCents: number;
  methodKind: PaymentKind;
  methodName: string;
  paymentId: string | null;
  receiptNumber: number | null;
  orderId: string | null;
  orderNumber: number | null;
  customerName: string | null;
  description: string | null;
  occurredAt: string;
  userName: string | null;
  /** Pagamento recebido com o caixa fechado e lançado na abertura deste caixa. */
  carriedOver: boolean;
  status: 'valido' | 'cancelado';
  cancelledAt: string | null;
  cancelledByName: string | null;
  cancelReason: string | null;
}

export interface CashKindTotals {
  kind: PaymentKind;
  label: string;
  inCents: number;
  outCents: number;
  netCents: number;
}

export interface CashSummaryDTO {
  openingCashCents: number;
  /** Todas as entradas válidas (OS, avulsas e suprimentos), em qualquer forma. */
  inCents: number;
  /** Todas as saídas válidas (despesas, sangrias, estornos), em qualquer forma. */
  outCents: number;
  receivedFromOrdersCents: number;
  manualInCents: number;
  suprimentoCents: number;
  sangriaCents: number;
  expensesCents: number;
  reversalsCents: number;
  byKind: CashKindTotals[];
  /** Saldo atual do caixa = valor inicial + todas as entradas − todas as saídas (dinheiro + outras formas). */
  balanceCents: number;
  /** Dinheiro que deveria estar na gaveta: abertura + entradas em dinheiro − saídas em dinheiro. */
  expectedCashCents: number;
  /** Recebido por PIX, cartões, transferência, boleto e outras formas (não está na gaveta). */
  nonCashNetCents: number;
}

export interface CashSessionDetailDTO {
  session: CashSessionDTO;
  movements: CashMovementDTO[];
  summary: CashSummaryDTO;
}

/** OS aprovadas com saldo a receber: a previsão soma só o que falta receber de cada uma. */
export interface CashForecastDTO {
  totalCents: number;
  items: { orderId: string; orderNumber: number; customerName: string; totalCents: number; paidCents: number; balanceCents: number }[];
}

export interface CashCurrentDTO {
  forecast: CashForecastDTO;
  session: CashSessionDTO | null;
  summary: CashSummaryDTO | null;
  /** Pagamentos de OS recebidos com o caixa fechado, que entram na próxima abertura. */
  pending: { count: number; totalCents: number };
  rule: CashNoSessionRule;
}

const KIND_ORDER = Object.keys(PAYMENT_KINDS) as PaymentKind[];

/** Totais do caixa a partir das movimentações válidas. Usado na tela, no fechamento e no PDF. */
export function cashSummary(
  openingCashCents: number,
  movements: Pick<CashMovementDTO, 'kind' | 'direction' | 'amountCents' | 'methodKind' | 'status'>[],
): CashSummaryDTO {
  const valid = movements.filter((m) => m.status === 'valido');
  const sum = (f: (m: (typeof valid)[number]) => boolean) => valid.filter(f).reduce((a, m) => a + m.amountCents, 0);
  const byKind = KIND_ORDER.map((kind) => {
    const inCents = sum((m) => m.methodKind === kind && m.direction === 'entrada');
    const outCents = sum((m) => m.methodKind === kind && m.direction === 'saida');
    return { kind, label: PAYMENT_KINDS[kind], inCents, outCents, netCents: inCents - outCents };
  });
  const cash = byKind.find((k) => k.kind === 'dinheiro')!;
  const inCents = sum((m) => m.direction === 'entrada');
  const outCents = sum((m) => m.direction === 'saida');
  return {
    openingCashCents,
    inCents,
    outCents,
    balanceCents: openingCashCents + inCents - outCents,
    receivedFromOrdersCents: sum((m) => m.kind === 'entrada_os'),
    manualInCents: sum((m) => m.kind === 'entrada_manual'),
    suprimentoCents: sum((m) => m.kind === 'suprimento'),
    sangriaCents: sum((m) => m.kind === 'sangria'),
    expensesCents: sum((m) => m.kind === 'saida'),
    reversalsCents: sum((m) => m.kind === 'estorno_os'),
    byKind,
    expectedCashCents: openingCashCents + cash.netCents,
    nonCashNetCents: byKind.filter((k) => k.kind !== 'dinheiro').reduce((a, k) => a + k.netCents, 0),
  };
}

const money = (msg: string) => z.number().int().min(1, msg).max(1_000_000_000);

export const cashSchemas = {
  'cash.current': z.object({}).optional(),
  /** Situação mínima do caixa para quem registra pagamento (não exige permissão do caixa). */
  'cash.status': z.object({}).optional(),
  'cash.list': z.object({
    limit: z.number().int().min(1).max(200).default(50),
    offset: z.number().int().min(0).default(0),
  }),
  'cash.get': z.object({ id }),
  'cash.open': z.object({
    openingCashCents: z.number().int().min(0, 'O valor inicial não pode ser negativo.').max(1_000_000_000),
    note: optText(500),
  }),
  'cash.addMovement': z
    .object({
      /** Gerado pela tela ao abrir o formulário: repetir o envio não duplica o lançamento. */
      requestId: id,
      kind: z.enum(MANUAL_CASH_KINDS),
      amountCents: money('Informe o valor.'),
      /** Forma de pagamento (entrada avulsa e saída). Sangria e suprimento são sempre em dinheiro. */
      methodId: id.nullable().optional(),
      category: z.enum(['despesa', 'compra', 'fornecedor', 'retirada', 'outro']).nullable().optional(),
      description: optText(300),
      /** Saída referente a uma OS em aberto (opcional). */
      orderId: id.nullable().optional(),
    })
    .superRefine((v, ctx) => {
      if ((v.kind === 'entrada_manual' || v.kind === 'saida') && !v.methodId)
        ctx.addIssue({ code: 'custom', path: ['methodId'], message: 'Escolha a forma de pagamento.' });
      if (v.orderId && v.kind !== 'saida')
        ctx.addIssue({ code: 'custom', path: ['orderId'], message: 'Só a saída pode ser ligada a uma OS.' });
      if (v.kind === 'saida' && !v.category) ctx.addIssue({ code: 'custom', path: ['category'], message: 'Escolha o tipo da saída.' });
      if ((v.kind === 'entrada_manual' || v.kind === 'saida') && !v.description)
        ctx.addIssue({ code: 'custom', path: ['description'], message: 'Descreva o lançamento.' });
    }),
  'cash.cancelMovement': z.object({
    id,
    reason: z.string().trim().min(5, 'Escreva o motivo do cancelamento (mínimo 5 letras).').max(500),
  }),
  'cash.close': z.object({
    id,
    version: z.number().int(),
    countedCashCents: z.number().int().min(0, 'O valor contado não pode ser negativo.').max(1_000_000_000),
    note: optText(1000),
  }),
  'cash.reopen': z.object({
    id,
    version: z.number().int(),
    reason: z.string().trim().min(5, 'Escreva o motivo da reabertura (mínimo 5 letras).').max(500),
  }),
  'cash.report': z.object({ id }),
  'cash.setRule': z.object({ rule: z.enum(['pendente', 'bloquear']) }),
} as const;

export interface CashOutputs {
  'cash.current': CashCurrentDTO;
  'cash.status': { openNumber: number | null; rule: CashNoSessionRule };
  'cash.list': { items: (CashSessionDTO & { inCents: number; outCents: number })[]; total: number };
  'cash.get': CashSessionDetailDTO;
  'cash.open': CashSessionDTO;
  'cash.addMovement': CashMovementDTO;
  'cash.cancelMovement': CashMovementDTO;
  'cash.close': CashSessionDTO;
  'cash.reopen': CashSessionDTO;
  'cash.report': { filePath: string };
  'cash.setRule': { rule: CashNoSessionRule };
}
