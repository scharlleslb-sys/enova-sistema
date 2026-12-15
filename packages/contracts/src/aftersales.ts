import { z } from 'zod';

/*
 * Contratos da Etapa 9: laudos técnicos e garantias.
 * Nada é apagado: laudo emitido não muda (cancela-se com motivo e emite-se outro); garantia encerrada guarda o motivo.
 */

const id = z.string().uuid();
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null));
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida.');

// ---------------- Laudos técnicos ----------------

export const TECH_REPORT_STATUSES = { rascunho: 'Rascunho', emitido: 'Emitido', cancelado: 'Cancelado' } as const;
export type TechReportStatus = keyof typeof TECH_REPORT_STATUSES;
export const TECH_REPORT_STATUS_COLORS: Record<TechReportStatus, string> = { rascunho: 'gray', emitido: 'green', cancelado: 'red' };

/** Campos do laudo, na ordem em que aparecem no PDF. */
export const TECH_REPORT_FIELDS = {
  configuration: 'Configuração do equipamento',
  reportedDefect: 'Defeito relatado',
  diagnosis: 'Diagnóstico',
  testsPerformed: 'Testes realizados',
  results: 'Resultados',
  defectiveComponents: 'Componentes defeituosos',
  recommendations: 'Recomendações',
  opinion: 'Parecer técnico',
} as const;
export type TechReportField = keyof typeof TECH_REPORT_FIELDS;

export const techReportInputSchema = z.object({
  customerId: id,
  equipmentId: id,
  orderId: id
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  configuration: text(3000),
  reportedDefect: text(3000),
  diagnosis: text(6000),
  testsPerformed: text(6000),
  results: text(6000),
  defectiveComponents: text(3000),
  recommendations: text(3000),
  opinion: text(6000),
  photoIds: z.array(id).max(24, 'No máximo 24 fotos por laudo.').default([]),
  technicianName: z.string().trim().min(2, 'Informe o técnico responsável.').max(120),
});
export type TechReportInput = z.output<typeof techReportInputSchema>;

export interface TechReportDTO extends TechReportInput {
  id: string;
  number: number;
  status: TechReportStatus;
  customerName: string;
  equipmentLabel: string;
  orderNumber: number | null;
  issuedAt: string | null;
  issuedByName: string | null;
  cancelledAt: string | null;
  cancelledByName: string | null;
  cancelReason: string | null;
  createdAt: string;
  createdByName: string | null;
  updatedAt: string;
  version: number;
}

// ---------------- Garantias ----------------

export const WARRANTY_STATUSES = { vigente: 'Vigente', vencida: 'Vencida', em_analise: 'Em análise', encerrada: 'Encerrada' } as const;
export type WarrantyStatus = keyof typeof WARRANTY_STATUSES;
export const WARRANTY_STATUS_COLORS: Record<WarrantyStatus, string> = {
  vigente: 'green',
  vencida: 'gray',
  em_analise: 'orange',
  encerrada: 'dark',
};
export const WARRANTY_ITEM_KINDS = { servico: 'Serviço', produto: 'Produto', outro: 'Outro' } as const;
export type WarrantyItemKind = keyof typeof WARRANTY_ITEM_KINDS;
export const CLAIM_VERDICTS = { procedente: 'Procedente (coberto pela garantia)', improcedente: 'Improcedente (não coberto)' } as const;
export type ClaimVerdict = keyof typeof CLAIM_VERDICTS;

/** Dias antes do vencimento para o alerta "garantia perto de vencer". */
export const WARRANTY_ALERT_DAYS = 7;

export const DEFAULT_WARRANTY_TERMS =
  'A garantia cobre apenas o serviço executado e as peças substituídas descritos neste comprovante, contados a partir da data de início. ' +
  'Não cobre mau uso, quedas, líquidos, oscilação de energia, vírus, violação do lacre ou reparo por terceiros. ' +
  'Para usar a garantia, apresente este comprovante com o equipamento.';

export interface WarrantyClaimDTO {
  id: string;
  warrantyId: string;
  openedAt: string;
  openedByName: string | null;
  complaint: string;
  analysis: string | null;
  verdict: ClaimVerdict | null;
  resolution: string | null;
  status: 'aberta' | 'concluida';
  concludedAt: string | null;
  concludedByName: string | null;
}

export interface WarrantyDTO {
  id: string;
  number: number;
  customerId: string;
  customerName: string;
  equipmentId: string | null;
  equipmentLabel: string | null;
  orderId: string | null;
  orderNumber: number | null;
  orderItemId: string | null;
  itemKind: WarrantyItemKind;
  description: string;
  startDate: string;
  days: number;
  endDate: string;
  terms: string | null;
  notes: string | null;
  status: WarrantyStatus;
  /** Dias até vencer (negativo = vencida há tantos dias). */
  daysLeft: number;
  openClaims: number;
  closedAt: string | null;
  closedByName: string | null;
  closeReason: string | null;
  createdAt: string;
  version: number;
}

export interface WarrantyDetailDTO extends WarrantyDTO {
  claims: WarrantyClaimDTO[];
}

const warrantyData = z.object({
  itemKind: z.enum(['servico', 'produto', 'outro']),
  description: z.string().trim().min(2, 'Descreva o serviço ou produto coberto.').max(300),
  startDate: day,
  days: z.number().int().min(1, 'Informe o prazo em dias.').max(3650),
  terms: text(4000),
  notes: text(2000),
});

// ---------------- Operações ----------------

export const aftersalesSchemas = {
  'techReports.list': z.object({
    query: z.string().trim().max(120).optional(),
    status: z.enum(['rascunho', 'emitido', 'cancelado', 'todos']).default('todos'),
    customerId: id.optional(),
    equipmentId: id.optional(),
    orderId: id.optional(),
    limit: z.number().int().min(1).max(500).default(100),
    offset: z.number().int().min(0).default(0),
  }),
  'techReports.get': z.object({ id }),
  /** Cria o rascunho já preenchido com os dados da OS. */
  'techReports.fromOrder': z.object({ orderId: id }),
  'techReports.create': z.object({ requestId: id, data: techReportInputSchema }),
  'techReports.update': z.object({ id, version: z.number().int(), data: techReportInputSchema }),
  'techReports.issue': z.object({ id, version: z.number().int() }),
  'techReports.cancel': z.object({
    id,
    version: z.number().int(),
    reason: z.string().trim().min(5, 'Escreva o motivo do cancelamento (mínimo 5 letras).').max(500),
  }),
  /** reveal: em vez de abrir o PDF, mostra o arquivo selecionado na pasta (para anexar no WhatsApp). */
  'techReports.pdf': z.object({ id, reveal: z.boolean().optional() }),
  /** Fotos do equipamento e da OS que podem entrar no laudo. */
  'techReports.photos': z.object({ equipmentId: id, orderId: id.nullable().optional() }),

  'warranties.list': z.object({
    query: z.string().trim().max(120).optional(),
    status: z.enum(['vigente', 'vencendo', 'vencida', 'em_analise', 'encerrada', 'todas']).default('todas'),
    customerId: id.optional(),
    equipmentId: id.optional(),
    orderId: id.optional(),
    limit: z.number().int().min(1).max(500).default(100),
    offset: z.number().int().min(0).default(0),
  }),
  'warranties.get': z.object({ id }),
  'warranties.create': warrantyData.extend({
    requestId: id,
    customerId: id,
    equipmentId: id
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    orderId: id
      .nullable()
      .optional()
      .transform((v) => v ?? null),
  }),
  'warranties.update': z.object({ id, version: z.number().int(), data: warrantyData }),
  'warranties.close': z.object({
    id,
    version: z.number().int(),
    reason: z.string().trim().min(5, 'Escreva o motivo do encerramento (mínimo 5 letras).').max(500),
  }),
  'warranties.openClaim': z.object({
    warrantyId: id,
    complaint: z.string().trim().min(5, 'Descreva o problema relatado pelo cliente.').max(3000),
  }),
  'warranties.updateClaim': z.object({ id, analysis: text(6000) }),
  'warranties.concludeClaim': z.object({
    id,
    analysis: text(6000),
    verdict: z.enum(['procedente', 'improcedente']),
    resolution: z.string().trim().min(5, 'Escreva o parecer (o que foi feito ou por que não é coberto).').max(3000),
    /** Encerra a garantia junto (ex.: produto trocado, garantia usada). */
    closeWarranty: z.boolean().default(false),
  }),
  'warranties.pdf': z.object({ id }),
  'warranties.terms': z.undefined().optional(),
  'warranties.setTerms': z.object({ terms: z.string().trim().min(10, 'Escreva os termos da garantia.').max(4000) }),
} as const;

export interface AftersalesOutputs {
  'techReports.list': { items: TechReportDTO[]; total: number };
  'techReports.get': TechReportDTO;
  'techReports.fromOrder': TechReportDTO;
  'techReports.create': TechReportDTO;
  'techReports.update': TechReportDTO;
  'techReports.issue': TechReportDTO;
  'techReports.cancel': TechReportDTO;
  'techReports.pdf': { filePath: string };
  'techReports.photos': import('./customers').PhotoDTO[];
  'warranties.list': { items: WarrantyDTO[]; total: number };
  'warranties.get': WarrantyDetailDTO;
  'warranties.create': WarrantyDTO;
  'warranties.update': WarrantyDTO;
  'warranties.close': WarrantyDTO;
  'warranties.openClaim': WarrantyDetailDTO;
  'warranties.updateClaim': WarrantyDetailDTO;
  'warranties.concludeClaim': WarrantyDetailDTO;
  'warranties.pdf': { filePath: string };
  'warranties.terms': { terms: string };
  'warranties.setTerms': { terms: string };
}
