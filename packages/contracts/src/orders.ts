import { z } from 'zod';
import type { OsItemDTO, OsTotalsDTO } from './catalog';
import type { FinancialSummaryDTO, PaymentDTO, QuoteDTO } from './payments';
import { isRichText, richTextToPlain, sanitizeRichText } from './richtext';
import {
  checkInspection,
  inspectionFieldsSchema,
  type CustomerDTO,
  type EquipmentDTO,
  type InspectionDTO,
  type PhotoDTO,
} from './customers';
import { OS_STATUSES, type OsStatusKey } from './os-status';

/*
 * Contratos da Etapa 4: Ordens de Serviço.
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

const dayString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida.');

export const OS_STATUS_KEYS = OS_STATUSES.map((s) => s.key) as [OsStatusKey, ...OsStatusKey[]];
export const osStatusSchema = z.enum(OS_STATUS_KEYS);

export const OS_STATUS_BY_KEY = Object.fromEntries(OS_STATUSES.map((s) => [s.key, s])) as Record<OsStatusKey, (typeof OS_STATUSES)[number]>;

/** Status em que a OS ainda está "aberta" (equipamento na loja). */
/** Status finais: a OS está encerrada. */
export const FINAL_STATUSES: OsStatusKey[] = ['entregue', 'recusada', 'cancelada'];

export const OPEN_STATUSES: OsStatusKey[] = [
  'aguardando_avaliacao',
  'em_avaliacao',
  'aguardando_aprovacao',
  'servico_em_andamento',
  'aguardando_peca',
  'em_testes',
  'servico_concluido',
  'cliente_avisado',
  'pronta_para_retirada',
];

/**
 * Fluxo de atendimento. Cada status lista para onde pode ir.
 * Segue o fluxo oficial, com voltas permitidas onde o dia a dia exige
 * (ex.: peça chegou → volta para "Serviço em andamento"; teste falhou → volta para o serviço).
 * Entregue, Recusada (orçamento recusado, equipamento devolvido sem reparo) e Cancelada são finais.
 * OS recusada aguardando retirada pode ficar em "Cliente avisado" e virar Recusada quando o cliente busca.
 */
export const OS_TRANSITIONS: Record<OsStatusKey, OsStatusKey[]> = {
  aguardando_avaliacao: ['em_avaliacao', 'cancelada'],
  em_avaliacao: ['aguardando_aprovacao', 'servico_em_andamento', 'aguardando_peca', 'recusada', 'cancelada'],
  aguardando_aprovacao: ['servico_em_andamento', 'em_avaliacao', 'cliente_avisado', 'recusada', 'cancelada'],
  servico_em_andamento: ['aguardando_peca', 'em_testes', 'servico_concluido', 'cancelada'],
  aguardando_peca: ['servico_em_andamento', 'cancelada'],
  em_testes: ['servico_concluido', 'servico_em_andamento', 'cancelada'],
  servico_concluido: ['cliente_avisado', 'pronta_para_retirada', 'em_testes'],
  cliente_avisado: ['pronta_para_retirada', 'entregue', 'recusada'],
  pronta_para_retirada: ['entregue', 'cliente_avisado', 'recusada'],
  entregue: [],
  recusada: [],
  cancelada: [],
};

export const osOpenSchema = z.object({
  customerId: id,
  equipmentId: id,
  /** Exatamente o que o cliente informou. Não é diagnóstico. */
  reportedDefect: z.string().trim().min(3, 'Descreva o defeito relatado pelo cliente.').max(4000),
  /** Avaliação visual e acessórios feitos na entrada (equipmentId vem da OS). */
  inspection: inspectionFieldsSchema.superRefine(checkInspection),
  notes: optText(4000),
  /** Confirma abertura mesmo havendo outra OS em aberto para o equipamento. */
  confirmOpenOrder: z.boolean().default(false),
});
export type OsOpenInput = z.output<typeof osOpenSchema>;

export const OS_EVENT_KINDS = {
  abertura: 'Abertura',
  status: 'Mudança de status',
  defeito: 'Defeito relatado alterado',
  diagnostico: 'Diagnóstico',
  observacao: 'Observação',
  avaliacao: 'Avaliação visual',
  fotos: 'Fotografias',
  entrega: 'Entrega do equipamento',
  cancelamento: 'Cancelamento',
  documento: 'Documento emitido',
  item: 'Serviços e produtos',
  orcamento: 'Orçamento',
  pagamento: 'Pagamento',
  estorno: 'Estorno',
  estoque: 'Estoque',
  anexo: 'Anexos',
  caixa: 'Saída do caixa',
  nfse: 'Nota fiscal (NFS-e)',
} as const;
export type OsEventKind = keyof typeof OS_EVENT_KINDS;

export interface OsEventDTO {
  id: string;
  at: string;
  kind: OsEventKind;
  userName: string | null;
  fromStatus: OsStatusKey | null;
  toStatus: OsStatusKey | null;
  summary: string;
  /** Texto anterior e novo (ex.: diagnóstico alterado). */
  before: string | null;
  after: string | null;
}

export interface OsListItemDTO {
  id: string;
  number: number;
  status: OsStatusKey;
  enteredAt: string;
  /** Saída do equipamento: entrega, recusa ou cancelamento. */
  leftAt: string | null;
  updatedAt: string;
  customerId: string;
  customerName: string;
  customerPhone: string | null;
  equipmentId: string;
  equipmentLabel: string;
  reportedDefect: string;
  /** Dias desde a última mudança (para destacar OS paradas). */
  daysSinceChange: number;
}

export interface OsDTO extends OsListItemDTO {
  version: number;
  diagnosis: string | null;
  notes: string | null;
  /** Observações internas (só técnicos). Não usar em PDF, relatório nem mensagem ao cliente. */
  internalNotes: string | null;
  /** NFS-e emitida no Emissor Nacional (registrada à mão). */
  nfseNumber: string | null;
  nfseIssuedOn: string | null;
  concludedAt: string | null;
  deliveredAt: string | null;
  deliveredTo: string | null;
  deliveryOpinion: string | null;
  /** Taxa de avaliação cobrada na OS Recusada. */
  evaluationFeeCents: number | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  openedByName: string | null;
  statusChangedAt: string;
}

/** Tipos de arquivo aceitos como anexo da OS (além das fotos). */
export const ATTACHMENT_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.odt': 'application/vnd.oasis.opendocument.text',
  '.txt': 'text/plain',
  '.xml': 'application/xml',
};
export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;

export interface AttachmentDTO {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  description: string | null;
  createdAt: string;
  createdByName: string | null;
}

export interface OsDetailDTO {
  order: OsDTO;
  customer: CustomerDTO;
  equipment: EquipmentDTO;
  inspection: InspectionDTO | null;
  photos: PhotoDTO[];
  attachments: AttachmentDTO[];
  events: OsEventDTO[];
  /** Próximos status permitidos para esta OS. */
  nextStatuses: OsStatusKey[];
  items: OsItemDTO[];
  totals: OsTotalsDTO;
  quote: QuoteDTO;
  payments: PaymentDTO[];
  financial: FinancialSummaryDTO;
  /** Peças da OS no estoque: quando saíram (null = ainda não) e qual evento dá a baixa. */
  stock: { consumedAt: string | null; consumeOn: 'orcamento_aprovado' | 'servico_concluido' | 'entregue'; hasProducts: boolean };
}

export interface OsCountsDTO {
  byStatus: Record<OsStatusKey, number>;
}

export const orderSchemas = {
  'orders.list': z
    .object({
      query: z.string().trim().max(120).optional(),
      statuses: z.array(osStatusSchema).max(OS_STATUS_KEYS.length).optional(),
      customerId: id.optional(),
      equipmentId: id.optional(),
      /** Só OS abertas sem mudança de status há 7 dias ou mais. */
      staleOnly: z.boolean().optional(),
      /** Período (dias no horário de Brasília, AAAA-MM-DD) pela data de entrada ou de saída (entrega, recusa ou cancelamento). */
      periodFrom: dayString.optional(),
      periodTo: dayString.optional(),
      periodBy: z.enum(['entrada', 'saida']).optional(),
      limit: z.number().int().min(1).max(200).default(50),
      offset: z.number().int().min(0).default(0),
    })
    .optional(),
  'orders.get': z.object({ id }),
  'orders.open': osOpenSchema,
  'orders.updateTexts': z.object({
    id,
    version: z.number().int(),
    reportedDefect: z.string().trim().min(3, 'Descreva o defeito relatado pelo cliente.').max(4000),
    /** Laudo técnico: texto formatado (negrito, itálico, sublinhado, tamanho) ou texto simples. */
    diagnosis: optText(20000).transform((v) => (v && isRichText(v) ? (richTextToPlain(v) ? sanitizeRichText(v) : null) : v)),
    notes: optText(4000),
  }),
  'orders.setNfse': z.object({ id, version: z.number().int(), number: optText(60), issuedOn: dayString.nullable().default(null) }),
  'orders.updateInternalNotes': z.object({ id, version: z.number().int(), internalNotes: optText(4000) }),
  'orders.changeStatus': z
    .object({
      id,
      version: z.number().int(),
      to: osStatusSchema,
      note: optText(1000),
      /** Quem retirou o equipamento (na entrega). */
      deliveredTo: optText(160),
      /** Parecer técnico de entrega. */
      deliveryOpinion: optText(6000),
      /** Taxa de avaliação cobrada ao recusar o orçamento (OS Recusada). */
      evaluationFeeCents: z.number().int().min(0).max(100_000_000).nullable().default(null),
      /** Entrega com saldo a receber: precisa confirmar. */
      acceptPending: z.boolean().default(false),
    })
    .superRefine((v, ctx) => {
      if (v.to === 'cancelada' && (!v.note || v.note.length < 5))
        ctx.addIssue({
          code: 'custom',
          path: ['note'],
          message: 'Informe a justificativa do cancelamento.',
        });
    }),
  'orders.addPhotos': z.object({
    id,
    filePaths: z.array(z.string().min(1)).min(1, 'Escolha ao menos uma foto.').max(30, 'Envie no máximo 30 fotos por vez.'),
    category: z.enum(['completo', 'tampa_carcaca', 'tela', 'teclado', 'base', 'conectores', 'avarias', 'outros']),
    description: optText(500),
  }),
  'orders.addAttachments': z.object({
    id,
    filePaths: z.array(z.string().min(1)).min(1, 'Escolha ao menos um arquivo.').max(20, 'Envie no máximo 20 arquivos por vez.'),
    description: optText(500),
  }),
  'orders.removeAttachment': z.object({ id }),
  'orders.openAttachment': z.object({ id }),
  /** Reabrir OS entregue ou cancelada, com motivo. */
  'orders.reopen': z.object({
    id,
    version: z.number().int(),
    to: z.enum([
      'aguardando_avaliacao',
      'em_avaliacao',
      'aguardando_aprovacao',
      'servico_em_andamento',
      'aguardando_peca',
      'em_testes',
      'servico_concluido',
      'cliente_avisado',
      'pronta_para_retirada',
    ]),
    reason: z.string().trim().min(5, 'Escreva o motivo da reabertura (mínimo 5 letras).').max(1000),
  }),
  'orders.print': z.object({ id }),
  'orders.deliveryTerm': z.object({ id }),
  'orders.printReport': z.object({ id, reveal: z.boolean().optional() }),
  'orders.counts': z.object({}).optional(),
  'orders.openForEquipment': z.object({ equipmentId: id }),
} as const;

export interface OrderOutputs {
  'orders.list': { items: OsListItemDTO[]; total: number };
  'orders.get': OsDetailDTO;
  'orders.open': OsDTO;
  'orders.updateTexts': OsDTO;
  'orders.updateInternalNotes': OsDTO;
  'orders.setNfse': OsDTO;
  'orders.changeStatus': OsDTO;
  'orders.reopen': OsDTO;
  'orders.addPhotos': PhotoDTO[];
  'orders.addAttachments': AttachmentDTO[];
  'orders.removeAttachment': { ok: true };
  'orders.openAttachment': { filePath: string };
  'orders.print': { filePath: string };
  'orders.deliveryTerm': { filePath: string };
  'orders.printReport': { filePath: string };
  'orders.counts': OsCountsDTO;
  'orders.openForEquipment': OsListItemDTO[];
}

/** Aviso impresso na via de abertura da OS (pedido do Scharlles, 2026-12-15). */
export const EVALUATION_FEE_NOTICE =
  'Se o orçamento não for aprovado, será cobrada uma taxa de avaliação entre R$ 70,00 e R$ 150,00 por equipamento. Essa taxa só é cobrada quando o orçamento não é aprovado.';
