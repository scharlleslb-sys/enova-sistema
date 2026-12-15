import { z } from 'zod';
import { isValidCnpj, isValidCpf, onlyDigits, UFS } from './validators';

/*
 * Contratos da Etapa 3: clientes, equipamentos, avaliação visual e fotografias.
 */

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null));
const digits = (max: number) =>
  z
    .string()
    .nullable()
    .optional()
    .transform((v) => onlyDigits(v).slice(0, max) || null);
const id = z.string().uuid();

// ---------- Clientes ----------

export const CUSTOMER_KINDS = { pf: 'Pessoa física', pj: 'Pessoa jurídica' } as const;
export type CustomerKind = keyof typeof CUSTOMER_KINDS;

export const customerInputSchema = z
  .object({
    kind: z.enum(['pf', 'pj']).default('pf'),
    name: z.string().trim().min(2, 'Informe o nome.').max(160),
    document: digits(14),
    phone: digits(11),
    whatsapp: digits(11),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .max(120)
      .nullable()
      .optional()
      .transform((v) => v || null)
      .refine((v) => !v || z.string().email().safeParse(v).success, 'E-mail inválido.'),
    cep: digits(8),
    street: optText(160),
    number: optText(20),
    complement: optText(80),
    district: optText(80),
    city: optText(80),
    state: z
      .string()
      .nullable()
      .optional()
      .transform((v) => (v ? v.toUpperCase() : null))
      .refine((v) => !v || (UFS as readonly string[]).includes(v), 'UF inválida.'),
    notes: optText(4000),
  })
  .superRefine((v, ctx) => {
    if (v.document) {
      if (v.kind === 'pf' && !(v.document.length === 11 && isValidCpf(v.document)))
        ctx.addIssue({ code: 'custom', path: ['document'], message: 'CPF inválido.' });
      if (v.kind === 'pj' && !(v.document.length === 14 && isValidCnpj(v.document)))
        ctx.addIssue({ code: 'custom', path: ['document'], message: 'CNPJ inválido.' });
    }
    if (v.cep && v.cep.length !== 8) ctx.addIssue({ code: 'custom', path: ['cep'], message: 'CEP deve ter 8 dígitos.' });
    if (v.phone && v.phone.length < 10) ctx.addIssue({ code: 'custom', path: ['phone'], message: 'Telefone incompleto.' });
    if (v.whatsapp && v.whatsapp.length < 10) ctx.addIssue({ code: 'custom', path: ['whatsapp'], message: 'WhatsApp incompleto.' });
  });
export type CustomerInput = z.output<typeof customerInputSchema>;

export interface CustomerDTO extends CustomerInput {
  id: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  equipmentCount: number;
}

/** Cliente parecido encontrado ao cadastrar (possível duplicidade). */
export interface CustomerDuplicateDTO {
  id: string;
  name: string;
  document: string | null;
  phone: string | null;
  whatsapp: string | null;
  /** Por que foi considerado parecido. */
  reasons: ('documento' | 'telefone' | 'nome' | 'email')[];
}

// ---------- Equipamentos ----------

export const EQUIPMENT_TYPES = {
  notebook: 'Notebook',
  notebook_gamer: 'Notebook Gamer',
  pc_office: 'PC Office',
  pc_gamer: 'PC Gamer',
  console: 'Console',
  outro: 'Outros equipamentos',
} as const;
export type EquipmentType = keyof typeof EQUIPMENT_TYPES;

export type EquipmentConfigField = 'cpu' | 'ram' | 'gpu' | 'storage' | 'os';
export const EQUIPMENT_CONFIG_LABELS: Record<EquipmentConfigField, string> = {
  cpu: 'Processador',
  ram: 'Memória RAM',
  gpu: 'Placa de vídeo',
  storage: 'Armazenamento',
  os: 'Sistema operacional',
};

/** Campos de configuração que fazem sentido em cada tipo. Os demais ficam ocultos. */
export const EQUIPMENT_CONFIG_FIELDS: Record<EquipmentType, EquipmentConfigField[]> = {
  notebook: ['cpu', 'ram', 'storage', 'os'],
  notebook_gamer: ['cpu', 'ram', 'gpu', 'storage', 'os'],
  pc_office: ['cpu', 'ram', 'storage', 'os'],
  pc_gamer: ['cpu', 'ram', 'gpu', 'storage', 'os'],
  console: ['storage'],
  outro: ['cpu', 'ram', 'gpu', 'storage', 'os'],
};

export const equipmentInputSchema = z
  .object({
    customerId: id,
    type: z.enum(Object.keys(EQUIPMENT_TYPES) as [EquipmentType, ...EquipmentType[]]),
    brand: optText(80),
    model: optText(120),
    serialNumber: optText(80),
    tag: optText(80),
    cpu: optText(120),
    ram: optText(80),
    gpu: optText(120),
    storage: optText(120),
    os: optText(80),
    /** Senha do equipamento (para o técnico testar). Não sai em PDF. */
    password: optText(120),
    notes: optText(4000),
  })
  .transform((v) => {
    // Campos que não pertencem ao tipo são descartados, para não guardar dados que a tela não mostra.
    const allowed = EQUIPMENT_CONFIG_FIELDS[v.type];
    const out = { ...v };
    for (const f of Object.keys(EQUIPMENT_CONFIG_LABELS) as EquipmentConfigField[]) if (!allowed.includes(f)) out[f] = null;
    return out;
  })
  .refine((v) => v.brand || v.model || v.serialNumber || v.tag || v.notes, {
    message: 'Informe ao menos marca, modelo, número de série, TAG ou uma observação.',
    path: ['model'],
  });
export type EquipmentInput = z.output<typeof equipmentInputSchema>;

export interface EquipmentDTO extends EquipmentInput {
  id: string;
  customerName: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  photoCount: number;
}

// ---------- Avaliação visual ----------

export const GENERAL_CONDITIONS = {
  excelente: 'Excelente: sem danos aparentes',
  bom: 'Bom: pequenas marcas de uso',
  regular: 'Regular: desgaste visível',
  ruim: 'Ruim: danos físicos',
  danificado: 'Danificado: avarias significativas',
} as const;
export type GeneralCondition = keyof typeof GENERAL_CONDITIONS;

export const INSPECTION_ITEMS = {
  riscos: 'Riscos',
  trincas: 'Trincas',
  carcaca_quebrada: 'Carcaça quebrada',
  dobradicas: 'Dobradiças danificadas',
  tela: 'Tela danificada',
  teclas: 'Teclas danificadas',
  parafusos: 'Parafusos ausentes',
  conectores: 'Conectores danificados',
  oxidacao: 'Oxidação',
  sujeira: 'Sujeira',
  liquido: 'Sinais de líquido ou umidade',
  outros: 'Outros',
} as const;
export type InspectionItem = keyof typeof INSPECTION_ITEMS;

export const ACCESSORIES = {
  carregador: 'Carregador',
  fonte: 'Fonte',
  cabo_alimentacao: 'Cabo de alimentação',
  bateria_interna: 'Bateria interna',
  bateria_externa: 'Bateria externa',
  sem_bateria: 'Sem bateria',
  mouse: 'Mouse',
  bolsa: 'Bolsa',
  outros: 'Outros',
} as const;
export type Accessory = keyof typeof ACCESSORIES;
/** Opções de bateria: só uma pode ser marcada. */
export const BATTERY_OPTIONS: Accessory[] = ['bateria_interna', 'bateria_externa', 'sem_bateria'];

const observed = <K extends string>(keys: readonly [K, ...K[]]) =>
  z
    .array(z.object({ key: z.enum(keys), note: optText(500) }))
    .max(keys.length)
    .default([])
    .refine((list) => new Set(list.map((i) => i.key)).size === list.length, 'Item repetido.');

/** Campos da avaliação (sem o equipamento), reaproveitados na abertura da OS. */
export const inspectionFieldsSchema = z.object({
  generalCondition: z.enum(Object.keys(GENERAL_CONDITIONS) as [GeneralCondition, ...GeneralCondition[]], {
    error: 'Escolha o estado geral.',
  }),
  /** Somente o que foi efetivamente observado. Itens não marcados não são registrados. */
  items: observed(Object.keys(INSPECTION_ITEMS) as [InspectionItem, ...InspectionItem[]]),
  accessories: observed(Object.keys(ACCESSORIES) as [Accessory, ...Accessory[]]),
  notes: optText(4000),
});

export function checkInspection(v: z.output<typeof inspectionFieldsSchema>, ctx: z.RefinementCtx) {
  const other = v.items.find((i) => i.key === 'outros');
  if (other && !other.note) ctx.addIssue({ code: 'custom', path: ['items'], message: 'Descreva o que foi observado em "Outros".' });
  const otherAcc = v.accessories.find((i) => i.key === 'outros');
  if (otherAcc && !otherAcc.note) ctx.addIssue({ code: 'custom', path: ['accessories'], message: 'Descreva o acessório em "Outros".' });
  if (v.accessories.filter((a) => BATTERY_OPTIONS.includes(a.key)).length > 1)
    ctx.addIssue({ code: 'custom', path: ['accessories'], message: 'Marque só uma opção de bateria: interna, externa ou sem bateria.' });
}

export const inspectionInputSchema = inspectionFieldsSchema.extend({ equipmentId: id }).superRefine(checkInspection);
export type InspectionInput = z.output<typeof inspectionInputSchema>;

export interface InspectionDTO extends InspectionInput {
  id: string;
  inspectedAt: string;
  inspectedBy: string | null;
  inspectedByName: string | null;
  serviceOrderId: string | null;
}

// ---------- Fotografias ----------

export const PHOTO_CATEGORIES = {
  completo: 'Equipamento completo',
  tampa_carcaca: 'Tampa e carcaça',
  tela: 'Tela',
  teclado: 'Teclado',
  base: 'Base inferior',
  conectores: 'Conectores',
  avarias: 'Avarias',
  outros: 'Outros',
} as const;
export type PhotoCategory = keyof typeof PHOTO_CATEGORIES;
export const photoCategorySchema = z.enum(Object.keys(PHOTO_CATEGORIES) as [PhotoCategory, ...PhotoCategory[]]);

export interface PhotoDTO {
  id: string;
  equipmentId: string | null;
  serviceOrderId: string | null;
  category: PhotoCategory;
  description: string | null;
  width: number;
  height: number;
  sizeBytes: number;
  /** Miniatura para listas (data URL). A imagem inteira vem de photos.image. */
  thumbDataUrl: string | null;
  createdAt: string;
  createdBy: string | null;
  createdByName: string | null;
}

/** Linha do histórico de um cliente ou equipamento. */
export interface HistoryEntryDTO {
  id: string;
  at: string;
  userName: string | null;
  summary: string;
}

export interface CustomerDetailDTO {
  customer: CustomerDTO;
  equipment: EquipmentDTO[];
}

export interface EquipmentDetailDTO {
  equipment: EquipmentDTO;
  photos: PhotoDTO[];
  inspections: InspectionDTO[];
}

const listQuery = z
  .object({
    query: z.string().trim().max(120).optional(),
    limit: z.number().int().min(1).max(200).default(50),
    offset: z.number().int().min(0).default(0),
  })
  .optional();

export const customerSchemas = {
  'customers.list': listQuery,
  'customers.get': z.object({ id }),
  'customers.findDuplicates': z.object({
    excludeId: id.optional(),
    name: z.string().max(160).optional(),
    document: digits(14),
    phone: digits(11),
    whatsapp: digits(11),
    email: z.string().max(120).nullable().optional(),
  }),
  'customers.create': z.object({ data: customerInputSchema, confirmDuplicates: z.boolean().default(false) }),
  'customers.update': z.object({ id, version: z.number().int(), data: customerInputSchema, confirmDuplicates: z.boolean().default(false) }),
  'customers.remove': z.object({ id }),
  'customers.history': z.object({ id }),
  'equipment.list': z
    .object({
      query: z.string().trim().max(120).optional(),
      customerId: id.optional(),
      type: z.enum(Object.keys(EQUIPMENT_TYPES) as [EquipmentType, ...EquipmentType[]]).optional(),
      limit: z.number().int().min(1).max(200).default(50),
      offset: z.number().int().min(0).default(0),
    })
    .optional(),
  'equipment.get': z.object({ id }),
  'equipment.create': equipmentInputSchema,
  'equipment.update': z.object({ id, version: z.number().int(), data: equipmentInputSchema }),
  'equipment.remove': z.object({ id }),
  'equipment.history': z.object({ id }),
  'inspections.create': inspectionInputSchema,
  'photos.add': z.object({
    equipmentId: id,
    filePaths: z.array(z.string().min(1)).min(1, 'Escolha ao menos uma foto.').max(30, 'Envie no máximo 30 fotos por vez.'),
    category: photoCategorySchema,
    description: optText(500),
  }),
  'photos.update': z.object({ id, category: photoCategorySchema, description: optText(500) }),
  'photos.replace': z.object({ id, filePath: z.string().min(1) }),
  'photos.remove': z.object({ id }),
  'photos.image': z.object({ id }),
  'photos.report': z.object({ equipmentId: id }),
} as const;

export interface CustomerOutputs {
  'customers.list': { items: CustomerDTO[]; total: number };
  'customers.get': CustomerDetailDTO;
  'customers.findDuplicates': CustomerDuplicateDTO[];
  'customers.create': CustomerDTO;
  'customers.update': CustomerDTO;
  'customers.remove': { ok: true };
  'customers.history': HistoryEntryDTO[];
  'equipment.list': { items: EquipmentDTO[]; total: number };
  'equipment.get': EquipmentDetailDTO;
  'equipment.create': EquipmentDTO;
  'equipment.update': EquipmentDTO;
  'equipment.remove': { ok: true };
  'equipment.history': HistoryEntryDTO[];
  'inspections.create': InspectionDTO;
  'photos.add': PhotoDTO[];
  'photos.update': PhotoDTO;
  'photos.replace': PhotoDTO;
  'photos.remove': { ok: true };
  'photos.image': { dataUrl: string };
  'photos.report': { filePath: string };
}
