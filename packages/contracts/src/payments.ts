import { z } from 'zod';
import { computeItem, type DiscountType, type OsTotalsDTO } from './catalog';
import { isRichText, richTextToPlain, sanitizeRichText } from './richtext';

/*
 * Contratos da Etapa 6: orçamento (descontos e aprovação) e pagamentos da OS.
 * Valores em centavos. Pagamento nunca é apagado nem alterado: cancelamento = estorno com justificativa.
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

// ---------- Orçamento ----------

export const QUOTE_STATUSES = {
  em_elaboracao: 'Em elaboração',
  aprovado: 'Aprovado',
  recusado: 'Recusado',
  alterado: 'Alterado após a decisão',
} as const;
export type QuoteStatus = keyof typeof QUOTE_STATUSES;
export const QUOTE_STATUS_COLORS: Record<QuoteStatus, string> = {
  em_elaboracao: 'gray',
  aprovado: 'green',
  recusado: 'red',
  alterado: 'orange',
};

export const APPROVAL_CHANNELS = {
  presencial: 'Presencial',
  telefone: 'Telefone',
  whatsapp: 'WhatsApp',
  email: 'E-mail',
  outro: 'Outro',
} as const;
export type ApprovalChannel = keyof typeof APPROVAL_CHANNELS;

const discount = z
  .object({
    type: z.enum(['valor', 'percentual']).default('valor'),
    value: z.number().int().min(0).default(0),
  })
  .refine((d) => d.type === 'valor' || d.value <= 10_000, 'O desconto não pode passar de 100%.');
export type QuoteDiscount = z.output<typeof discount>;

export interface QuoteDiscounts {
  services: QuoteDiscount;
  products: QuoteDiscount;
  general: QuoteDiscount;
}

export interface QuoteDTO extends OsTotalsDTO {
  discounts: QuoteDiscounts;
  /** Desconto aplicado no grupo (além dos descontos dos itens). */
  servicesGroupDiscountCents: number;
  productsGroupDiscountCents: number;
  /** Item + grupo, para exibir "Desconto nos serviços/produtos". */
  servicesDiscountTotalCents: number;
  productsDiscountTotalCents: number;
  generalDiscountCents: number;
  /** Total final da OS. */
  finalCents: number;
  status: QuoteStatus;
  decidedAt: string | null;
  decidedByUser: string | null;
  customerName: string | null;
  channel: ApprovalChannel | null;
  note: string | null;
  /** Formas/condições de pagamento informadas no orçamento. */
  paymentTerms: string | null;
  /** Total no momento da aprovação/recusa. */
  decidedTotalCents: number | null;
}

const applyDiscount = (base: number, d: { type: DiscountType; value: number }) => computeItem(1, base, d.type, d.value).discountCents;

/** Composição do orçamento: itens → desconto do grupo → desconto geral. Mesma conta na tela e no serviço. */
export function computeQuote(t: OsTotalsDTO, d: QuoteDiscounts) {
  const servicesGroupDiscountCents = applyDiscount(t.servicesTotalCents, d.services);
  const productsGroupDiscountCents = applyDiscount(t.productsTotalCents, d.products);
  const afterGroups = t.servicesTotalCents - servicesGroupDiscountCents + (t.productsTotalCents - productsGroupDiscountCents);
  const generalDiscountCents = applyDiscount(afterGroups, d.general);
  return {
    ...t,
    servicesGroupDiscountCents,
    productsGroupDiscountCents,
    servicesDiscountTotalCents: t.servicesDiscountCents + servicesGroupDiscountCents,
    productsDiscountTotalCents: t.productsDiscountCents + productsGroupDiscountCents,
    generalDiscountCents,
    finalCents: afterGroups - generalDiscountCents,
  };
}

// ---------- Formas de pagamento ----------

/** Tipo usado pelo caixa para separar dinheiro físico de PIX, cartões etc. */
export const PAYMENT_KINDS = {
  dinheiro: 'Dinheiro',
  pix: 'PIX',
  cartao_credito: 'Cartão de crédito',
  cartao_debito: 'Cartão de débito',
  transferencia: 'Transferência bancária',
  boleto: 'Boleto',
  outro: 'Outra forma',
} as const;
export type PaymentKind = keyof typeof PAYMENT_KINDS;

export interface PaymentMethodDTO {
  id: string;
  name: string;
  kind: PaymentKind;
  active: boolean;
  /** Formas padrão do sistema não podem ser renomeadas. */
  builtIn: boolean;
  /** Taxa da maquininha em centésimos de por cento (2,99% = 299). */
  feeBp: number;
  /** Dias até o valor cair na conta (0 = no mesmo dia). */
  settleDays: number;
  version: number;
}

// ---------- Pagamentos ----------

export const FINANCIAL_STATUSES = {
  sem_valor: 'Sem valor',
  pendente: 'Pendente',
  parcial: 'Parcial',
  pago: 'Pago',
  estornado: 'Estornado',
} as const;
export type FinancialStatus = keyof typeof FINANCIAL_STATUSES;
export const FINANCIAL_STATUS_COLORS: Record<FinancialStatus, string> = {
  sem_valor: 'gray',
  pendente: 'red',
  parcial: 'orange',
  pago: 'green',
  estornado: 'grape',
};

export interface PaymentDTO {
  id: string;
  orderId: string;
  /** Número sequencial do comprovante. */
  receiptNumber: number;
  amountCents: number;
  /** Parte do valor que passou do saldo da OS (crédito/adiantamento do cliente). */
  excessCents: number;
  paidAt: string;
  methodId: string;
  methodName: string;
  methodKind: PaymentKind;
  notes: string | null;
  receivedByName: string | null;
  status: 'valido' | 'estornado';
  reversedAt: string | null;
  reversedByName: string | null;
  reverseReason: string | null;
  /** Caixa em que o pagamento entrou. Nulo = recebido com o caixa fechado, entra na próxima abertura. */
  cashSessionId: string | null;
  /** Taxa da forma de pagamento na hora do recebimento. */
  feeCents: number;
  /** Dia (AAAA-MM-DD) em que o valor fica disponível na conta. */
  availableOn: string | null;
}

export interface FinancialSummaryDTO {
  totalCents: number;
  paidCents: number;
  /** Saldo restante = total final − pagamentos válidos (nunca negativo). */
  balanceCents: number;
  /** Pago além do total (crédito/adiantamento do cliente). */
  creditCents: number;
  status: FinancialStatus;
}

export function financialSummary(totalCents: number, payments: Pick<PaymentDTO, 'amountCents' | 'status'>[]): FinancialSummaryDTO {
  const valid = payments.filter((p) => p.status === 'valido');
  const paidCents = valid.reduce((n, p) => n + p.amountCents, 0);
  const balanceCents = Math.max(totalCents - paidCents, 0);
  const creditCents = Math.max(paidCents - totalCents, 0);
  let status: FinancialStatus;
  if (!valid.length && payments.length) status = 'estornado';
  else if (totalCents === 0 && paidCents === 0) status = 'sem_valor';
  else if (paidCents === 0) status = 'pendente';
  else if (paidCents < totalCents) status = 'parcial';
  else status = 'pago';
  return { totalCents, paidCents, balanceCents, creditCents, status };
}

/** Formas de pagamento padrão do orçamento (vale enquanto a OS não tiver um texto próprio). */
export const DEFAULT_PAYMENT_TERMS =
  '<p><strong>Formas de Pagamento — Enova Informática</strong></p>' +
  '<ul>' +
  '<li><p>À vista: PIX ou dinheiro.</p></li>' +
  '<li><p>Cartão de débito ou crédito (até 12x): Com acréscimo das taxas da maquininha.</p></li>' +
  '</ul>' +
  '<p><strong>Condições de Pagamento:</strong></p>' +
  '<ul>' +
  '<li><p>Apenas mão de obra: Pago na retirada/entrega do equipamento (ou antecipado, se preferir).</p></li>' +
  '<li><p>Serviços com troca de peças: O valor das peças deve ser pago antecipadamente para realizarmos a compra.</p></li>' +
  '<li><p>Pagamento total no cartão (peças + serviço): O valor integral deve ser pago antecipadamente para darmos andamento ao pedido das peças.</p></li>' +
  '</ul>';

// ---------- Operações ----------

export const paymentSchemas = {
  'quotes.setDiscounts': z.object({
    orderId: id,
    version: z.number().int(),
    services: discount,
    products: discount,
    general: discount,
  }),
  'quotes.setPaymentTerms': z.object({
    orderId: id,
    version: z.number().int(),
    /** Texto formatado (mesmo editor do laudo) ou texto simples. */
    paymentTerms: optText(20000).transform((v) => (v && isRichText(v) ? (richTextToPlain(v) ? sanitizeRichText(v) : null) : v)),
  }),
  'quotes.decide': z
    .object({
      orderId: id,
      version: z.number().int(),
      decision: z.enum(['aprovado', 'recusado']),
      customerName: z.string().trim().min(2, 'Informe quem aprovou ou recusou.').max(160),
      channel: z.enum(['presencial', 'telefone', 'whatsapp', 'email', 'outro']),
      note: optText(1000),
    })
    .superRefine((v, ctx) => {
      if (v.decision === 'recusado' && !v.note)
        ctx.addIssue({
          code: 'custom',
          path: ['note'],
          message: 'Informe o motivo da recusa.',
        });
    }),
  'quotes.print': z.object({ orderId: id, reveal: z.boolean().optional() }),
  'paymentMethods.list': z.object({ includeInactive: z.boolean().default(false) }).optional(),
  'paymentMethods.create': z.object({
    name: z.string().trim().min(2, 'Informe o nome da forma de pagamento.').max(60),
  }),
  'paymentMethods.setActive': z.object({
    id,
    version: z.number().int(),
    active: z.boolean(),
  }),
  'paymentMethods.setFees': z.object({
    id,
    version: z.number().int(),
    feeBp: z.number().int().min(0).max(10_000, 'A taxa não pode passar de 100%.'),
    settleDays: z.number().int().min(0).max(365),
  }),
  'payments.register': z.object({
    orderId: id,
    /** Identificador gerado pela tela ao abrir o formulário: repetir o envio não duplica o pagamento. */
    requestId: id,
    amountCents: z.number().int().min(1, 'Informe o valor.').max(1_000_000_000),
    methodId: id,
    paidAt: z.string().datetime({ offset: true }).optional(),
    notes: optText(500),
    /** Confirma pagamento acima do saldo (fica como crédito/adiantamento do cliente). */
    confirmExcess: z.boolean().default(false),
  }),
  'payments.reverse': z.object({
    id,
    reason: z.string().trim().min(5, 'Escreva a justificativa do estorno (mínimo 5 letras).').max(500),
  }),
  'payments.receipt': z.object({ id }),
} as const;

export interface PaymentOutputs {
  'quotes.setDiscounts': QuoteDTO;
  'quotes.setPaymentTerms': QuoteDTO;
  'quotes.decide': QuoteDTO;
  'quotes.print': { filePath: string };
  'paymentMethods.list': PaymentMethodDTO[];
  'paymentMethods.create': PaymentMethodDTO;
  'paymentMethods.setActive': PaymentMethodDTO;
  'paymentMethods.setFees': PaymentMethodDTO;
  'payments.register': PaymentDTO;
  'payments.reverse': PaymentDTO;
  'payments.receipt': { filePath: string };
}
