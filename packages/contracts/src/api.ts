import { z } from 'zod';
import { customerSchemas, type CustomerOutputs } from './customers';
import { orderSchemas, type OrderOutputs } from './orders';
import { catalogSchemas, type CatalogOutputs } from './catalog';
import { paymentSchemas, type PaymentOutputs } from './payments';
import { cashSchemas, type CashOutputs } from './cash';
import { stockSchemas, type StockOutputs } from './stock';
import { financeSchemas, type FinanceOutputs } from './finance';
import { aftersalesSchemas, type AftersalesOutputs } from './aftersales';
import { reportsSchemas, type ReportsOutputs } from './reports';
import { textsSchemas, type TextsOutputs } from './texts';
import { mobileSchemas, type MobileOutputs } from './mobile';
import { ALL_PERMISSIONS, type Permission, type Role } from './permissions';
import type { OsStatusKey } from './os-status';
import { isHexColor, isValidCnpj, isValidCpf, onlyDigits, UFS } from './validators';

/*
 * Contratos das operações do ENOVA.
 * Hoje são transportados pelo IPC do Electron; no futuro, as mesmas operações
 * serão expostas por HTTP sem mudança nas regras de negócio.
 */

const trimmed = (min: number, max: number, msg: string) => z.string().trim().min(min, msg).max(max);

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, 'O usuário deve ter pelo menos 3 caracteres.')
  .max(40)
  .regex(/^[a-z0-9._-]+$/, 'Use apenas letras sem acento, números, ponto, hífen ou sublinhado.');

/** Regra de senha definida pela Enova: mínimo de 4 caracteres; só números, só letras ou ambos. */
export const PASSWORD_MIN = 4;
export const PASSWORD_HINT = `Mínimo de ${PASSWORD_MIN} caracteres (números, letras ou ambos).`;
export const passwordRule = (v: string) => (v.length >= PASSWORD_MIN ? null : PASSWORD_HINT);
export const passwordSchema = z.string().min(PASSWORD_MIN, `A senha deve ter pelo menos ${PASSWORD_MIN} caracteres.`).max(128);

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email('E-mail inválido.')
  .max(120)
  .optional()
  .nullable()
  .or(z.literal('').transform(() => null));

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

export const documentPreferencesSchema = z.object({
  logoInHeader: z.boolean().default(true),
  companyDataPosition: z.enum(['cabecalho', 'rodape']).default('cabecalho'),
  showContacts: z.boolean().default(true),
  defaultObservations: optText(2000),
  technicianSignature: z.boolean().default(true),
  customerSignature: z.boolean().default(true),
  useSignatureImage: z.boolean().default(false),
  useStampImage: z.boolean().default(false),
});

export const companyInputSchema = z
  .object({
    legalName: z.string().trim().min(2, 'Informe a razão social.').max(160),
    tradeName: optText(160),
    document: digits(14),
    stateRegistration: optText(30),
    municipalRegistration: optText(30),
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
    website: optText(160),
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
    country: z.string().trim().max(60).default('Brasil'),
    businessHours: optText(200),
    serviceDays: optText(200),
    defaultWarrantyDays: z
      .number()
      .int()
      .min(0)
      .max(3650)
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    commercialNotes: optText(2000),
    documentMessage: optText(1000),
    additionalInfo: optText(2000),
    brandColor: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v || null)
      .refine((v) => !v || isHexColor(v), 'Use o formato #RRGGBB.'),
    documentPreferences: documentPreferencesSchema,
  })
  .superRefine((v, ctx) => {
    if (v.document) {
      const ok = v.document.length === 11 ? isValidCpf(v.document) : v.document.length === 14 ? isValidCnpj(v.document) : false;
      if (!ok)
        ctx.addIssue({
          code: 'custom',
          path: ['document'],
          message: 'CPF ou CNPJ inválido.',
        });
    }
    if (v.cep && v.cep.length !== 8)
      ctx.addIssue({
        code: 'custom',
        path: ['cep'],
        message: 'CEP deve ter 8 dígitos.',
      });
  });

export const assetKindSchema = z.enum(['logo', 'assinatura', 'carimbo']);

const permissionSchema = z.enum(ALL_PERMISSIONS as [Permission, ...Permission[]]);
const roleSchema = z.enum(['admin', 'funcionario']);
const idSchema = z.string().uuid();

export const schemas = {
  'system.status': z.object({}).optional(),
  'updates.status': z.object({}).optional(),
  'updates.check': z.object({}).optional(),
  'updates.download': z.object({}).optional(),
  'updates.install': z.object({}).optional(),
  'importer.preview': z.object({ path: z.string().min(1, 'Escolha o backup do SHOficina.') }),
  'importer.run': z.object({ path: z.string().min(1, 'Escolha o backup do SHOficina.'), wipeTestData: z.boolean().default(false) }),
  'importer.openReport': z.object({ path: z.string().min(1) }),
  'system.setupAdmin': z.object({
    name: trimmed(2, 120, 'Informe o nome.'),
    username: usernameSchema,
    email: emailSchema,
    password: passwordSchema,
  }),
  'auth.login': z.object({
    login: trimmed(1, 120, 'Informe o usuário ou e-mail.'),
    password: z.string().min(1, 'Informe a senha.').max(128),
    keepConnected: z.boolean().default(false),
  }),
  'auth.logout': z.object({}).optional(),
  'auth.lock': z.object({}).optional(),
  'auth.unlock': z.object({
    password: z.string().min(1, 'Informe a senha.').max(128),
  }),
  'auth.me': z.object({}).optional(),
  'auth.changePassword': z.object({
    currentPassword: z.string().min(1).max(128),
    newPassword: passwordSchema,
  }),
  'users.list': z.object({ includeBlocked: z.boolean().default(true) }).optional(),
  'users.get': z.object({ id: idSchema }),
  'users.create': z.object({
    name: trimmed(2, 120, 'Informe o nome.'),
    username: usernameSchema,
    email: emailSchema,
    role: roleSchema,
    password: passwordSchema,
    permissions: z.array(permissionSchema).default([]),
  }),
  'users.update': z.object({
    id: idSchema,
    name: trimmed(2, 120, 'Informe o nome.'),
    username: usernameSchema,
    email: emailSchema,
    role: roleSchema,
  }),
  'users.setPermissions': z.object({
    id: idSchema,
    permissions: z.array(permissionSchema),
  }),
  'users.setBlocked': z.object({
    id: idSchema,
    blocked: z.boolean(),
    reason: z.string().trim().max(300).optional(),
  }),
  'users.resetPassword': z.object({
    id: idSchema,
    newPassword: passwordSchema,
  }),
  'audit.list': z
    .object({
      limit: z.number().int().min(1).max(500).default(100),
      offset: z.number().int().min(0).default(0),
      userId: idSchema.optional(),
      action: z.string().max(80).optional(),
    })
    .optional(),
  'settings.getSecurity': z.object({}).optional(),
  'settings.updateSecurity': z.object({
    maxLoginAttempts: z.number().int().min(3).max(20),
    lockoutMinutes: z.number().int().min(1).max(1440),
    idleLockMinutes: z.number().int().min(0).max(480),
  }),
  'company.get': z.object({}).optional(),
  'company.update': companyInputSchema,
  'company.setAsset': z.object({
    kind: assetKindSchema,
    filePath: z.string().min(1),
  }),
  'company.removeAsset': z.object({ kind: assetKindSchema }),
  'cep.lookup': z.object({
    cep: z
      .string()
      .transform((v) => onlyDigits(v))
      .refine((v) => v.length === 8, 'CEP deve ter 8 dígitos.'),
  }),
  'documents.preview': z.object({}).optional(),
  'dashboard.summary': z.object({}).optional(),
  'backup.create': z
    .object({
      destinationDir: z.string().min(1).optional(),
      note: z.string().max(200).optional(),
    })
    .optional(),
  'backup.list': z.object({}).optional(),
  'backup.inspect': z.object({ filePath: z.string().min(1) }),
  'backup.restore': z.object({
    filePath: z.string().min(1),
    confirm: z.literal(true),
  }),
  ...customerSchemas,
  ...orderSchemas,
  ...catalogSchemas,
  ...paymentSchemas,
  ...cashSchemas,
  ...stockSchemas,
  ...financeSchemas,
  ...aftersalesSchemas,
  ...reportsSchemas,
  ...textsSchemas,
  ...mobileSchemas,
} as const;

export type OperationName = keyof typeof schemas;
export type OperationInput<N extends OperationName> = z.input<(typeof schemas)[N]>;
export type ParsedInput<N extends OperationName> = z.output<(typeof schemas)[N]>;

// ---------- Tipos de saída ----------

/** Atualização automática do programa (a pasta de dados nunca é tocada). */
/** Prévia da importação do SHOficina (nada é gravado). */
export interface ShPreviewDTO {
  counts: { label: string; source: number; willImport: number; note?: string }[];
  money: { label: string; cents: number }[];
  duplicates: string[];
  notImported: { label: string; quantity: number; reason: string }[];
  openOrders: { number: number; status: string; customer: string; balanceCents: number }[];
  existing: { customers: number; orders: number; alreadyImported: number };
  photos: number;
  attachments: number;
}

export interface ShImportResultDTO {
  created: { label: string; quantity: number }[];
  skipped: { label: string; quantity: number; reason: string }[];
  warnings: string[];
  filesCopied: number;
  filesFailed: string[];
  lastOrderNumber: number;
  backupPath: string;
  reportPath: string | null;
  wiped: boolean;
}

export interface UpdateStatusDTO {
  state: 'disabled' | 'idle' | 'checking' | 'up_to_date' | 'available' | 'downloading' | 'downloaded' | 'error';
  currentVersion: string;
  availableVersion: string | null;
  notes: string | null;
  percent: number | null;
  error: string | null;
  checkedAt: string | null;
}

export interface UserDTO {
  id: string;
  name: string;
  username: string;
  email: string | null;
  role: Role;
  permissions: Permission[];
  blocked: boolean;
  blockedReason: string | null;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SessionDTO {
  user: UserDTO;
  expiresAt: string;
  locked: boolean;
  /** Permissões efetivas (administrador = todas). */
  permissions: Permission[];
  /** Minutos sem uso até bloquear a tela (0 = desativado). */
  idleLockMinutes: number;
}

export interface BrandingDTO {
  companyName: string | null;
  logoDataUrl: string | null;
  brandColor: string | null;
}

export interface SystemStatusDTO {
  needsSetup: boolean;
  branding: BrandingDTO;
  appVersion: string;
  schemaVersion: string;
  dataDir: string;
  deviceId: string;
}

export interface AuditEntryDTO {
  id: string;
  at: string;
  userId: string | null;
  userName: string | null;
  action: string;
  entity: string | null;
  entityId: string | null;
  summary: string;
}

export interface SecuritySettingsDTO {
  maxLoginAttempts: number;
  lockoutMinutes: number;
  idleLockMinutes: number;
}

export interface BackupManifest {
  format: 'enova-backup';
  formatVersion: 1;
  createdAt: string;
  createdBy: string | null;
  appVersion: string;
  schemaVersion: string;
  deviceId: string;
  note: string | null;
  tableCounts: Record<string, number>;
  files: { path: string; size: number; sha256: string }[];
}

export interface BackupInfoDTO {
  id: string;
  filePath: string;
  createdAt: string;
  sizeBytes: number;
  kind: 'manual' | 'automatico' | 'pre_migracao' | 'pre_restauracao';
  verified: boolean;
  note: string | null;
}

export interface BackupInspectDTO {
  filePath: string;
  valid: boolean;
  problems: string[];
  manifest: BackupManifest | null;
}

export type DocumentPreferences = z.output<typeof documentPreferencesSchema>;
export type CompanyInput = z.output<typeof companyInputSchema>;
export type AssetKind = z.output<typeof assetKindSchema>;

export interface CompanyAssetDTO {
  id: string;
  kind: AssetKind;
  dataUrl: string;
  width: number;
  height: number;
  updatedAt: string;
}

export interface CompanyDTO extends CompanyInput {
  id: string | null;
  updatedAt: string | null;
  assets: Partial<Record<AssetKind, CompanyAssetDTO>>;
}

export interface CepDTO {
  cep: string;
  street: string | null;
  complement: string | null;
  district: string | null;
  city: string | null;
  state: string | null;
}

export interface DashboardAlertDTO {
  level: 'info' | 'warning' | 'critical';
  title: string;
  message: string;
  /** Rota da tela onde o usuário resolve o alerta. */
  to: string | null;
}

export interface DashboardSummaryDTO {
  generatedAt: string;
  alerts: DashboardAlertDTO[];
  /** Módulos de dados ainda não implementados; os cartões aparecem quando forem entregues. */
  sections: { key: string; available: boolean }[];
  /** Ordens de serviço (null sem permissão de ver OS). */
  os: {
    byStatus: Record<OsStatusKey, number>;
    enteredToday: number;
    concludedMonth: number;
    deliveredMonth: number;
    /** Média, em horas, entre entrada e conclusão das OS concluídas no mês. */
    avgConclusionHours: number | null;
  } | null;
  /** Caixa atual (null sem permissão de ver o caixa). */
  cash: {
    openNumber: number | null;
    openedAt: string | null;
    openedByName: string | null;
    balanceCents: number;
    /** Previsão de entrada: saldo a receber das OS aprovadas. */
    forecastCents: number;
    forecastCount: number;
    expectedCashCents: number;
    inCents: number;
    outCents: number;
    nonCashNetCents: number;
    pendingCount: number;
    pendingTotalCents: number;
  } | null;
  /** Indicadores financeiros (null sem permissão de ver o financeiro). */
  finance: {
    receivedTodayCents: number;
    receivedMonthCents: number;
    receivedNetMonthCents: number;
    expensesMonthCents: number;
    partsCostMonthCents: number;
    resultMonthCents: number;
    /** Faturamento do mês (OS concluídas), separado em serviços e produtos. */
    billingMonthCents: number;
    servicesMonthCents: number;
    productsMonthCents: number;
    ordersMonth: number;
    /** A receber: saldo das OS aprovadas + contas a receber em aberto. */
    receivableCents: number;
    payableCents: number;
    overduePayableCount: number;
    toSettleNetCents: number;
  } | null;
}

export interface OperationOutputs
  extends
    CustomerOutputs,
    OrderOutputs,
    CatalogOutputs,
    PaymentOutputs,
    CashOutputs,
    StockOutputs,
    FinanceOutputs,
    AftersalesOutputs,
    ReportsOutputs,
    TextsOutputs,
    MobileOutputs {
  'company.get': CompanyDTO;
  'company.update': CompanyDTO;
  'company.setAsset': CompanyDTO;
  'company.removeAsset': CompanyDTO;
  'cep.lookup': CepDTO;
  'documents.preview': { filePath: string };
  'dashboard.summary': DashboardSummaryDTO;
  'system.status': SystemStatusDTO;
  'updates.status': UpdateStatusDTO;
  'updates.check': UpdateStatusDTO;
  'updates.download': UpdateStatusDTO;
  'updates.install': { ok: boolean; backupPath: string | null };
  'importer.preview': ShPreviewDTO;
  'importer.run': ShImportResultDTO;
  'importer.openReport': { ok: true };
  'system.setupAdmin': SessionDTO;
  'auth.login': SessionDTO;
  'auth.logout': { ok: true };
  'auth.lock': { ok: true };
  'auth.unlock': SessionDTO;
  'auth.me': SessionDTO | null;
  'auth.changePassword': { ok: true };
  'users.list': UserDTO[];
  'users.get': UserDTO;
  'users.create': UserDTO;
  'users.update': UserDTO;
  'users.setPermissions': UserDTO;
  'users.setBlocked': UserDTO;
  'users.resetPassword': UserDTO;
  'audit.list': { items: AuditEntryDTO[]; total: number };
  'settings.getSecurity': SecuritySettingsDTO;
  'settings.updateSecurity': SecuritySettingsDTO;
  'backup.create': BackupInfoDTO;
  'backup.list': BackupInfoDTO[];
  'backup.inspect': BackupInspectDTO;
  'backup.restore': { ok: true; restartRequired: true };
}

export type OperationOutput<N extends OperationName> = OperationOutputs[N];

/** Cópia congelada dos dados da empresa guardada em cada documento emitido. */
export interface CompanySnapshot {
  takenAt: string;
  companyVersion: number | null;
  profile: CompanyInput;
  assets: Partial<
    Record<
      AssetKind,
      {
        assetId: string;
        sha256: string;
        relativePath: string;
        mimeType: string;
        width: number;
        height: number;
      }
    >
  >;
}
