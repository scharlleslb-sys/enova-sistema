import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

/*
 * Esquema do banco local (SQLite).
 * Regras: ids UUID em texto, datas ISO 8601 em UTC, valores em centavos (inteiro),
 * exclusão lógica (deleted_at) e versão por registro — tudo compatível com PostgreSQL.
 */

/** Colunas comuns a toda tabela de negócio (preparação para sincronização). */
const common = () => ({
  id: text('id').primaryKey(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  createdBy: text('created_by'),
  updatedBy: text('updated_by'),
  version: integer('version').notNull().default(1),
  deletedAt: text('deleted_at'),
  deletedBy: text('deleted_by'),
  originDeviceId: text('origin_device_id').notNull(),
  legacyId: text('legacy_id'),
});

export const appMeta = sqliteTable('app_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

export const users = sqliteTable(
  'users',
  {
    ...common(),
    name: text('name').notNull(),
    username: text('username').notNull(),
    email: text('email'),
    passwordHash: text('password_hash').notNull(),
    role: text('role', { enum: ['admin', 'funcionario'] }).notNull(),
    blocked: integer('blocked', { mode: 'boolean' }).notNull().default(false),
    blockedReason: text('blocked_reason'),
    mustChangePassword: integer('must_change_password', { mode: 'boolean' }).notNull().default(false),
    failedAttempts: integer('failed_attempts').notNull().default(0),
    lockedUntil: text('locked_until'),
    lastLoginAt: text('last_login_at'),
  },
  (t) => [
    uniqueIndex('users_username_uq').on(t.username),
    uniqueIndex('users_email_uq').on(t.email).where(sql`${t.email} is not null`),
  ],
);

export const userPermissions = sqliteTable(
  'user_permissions',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    permission: text('permission').notNull(),
    grantedAt: text('granted_at').notNull(),
    grantedBy: text('granted_by'),
  },
  (t) => [uniqueIndex('user_permissions_uq').on(t.userId, t.permission)],
);

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    tokenHash: text('token_hash').notNull(),
    createdAt: text('created_at').notNull(),
    expiresAt: text('expires_at').notNull(),
    lastActivityAt: text('last_activity_at').notNull(),
    keepConnected: integer('keep_connected', { mode: 'boolean' }).notNull().default(false),
    locked: integer('locked', { mode: 'boolean' }).notNull().default(false),
    revokedAt: text('revoked_at'),
    deviceId: text('device_id').notNull(),
  },
  (t) => [uniqueIndex('sessions_token_uq').on(t.tokenHash), index('sessions_user_idx').on(t.userId)],
);

/** Histórico de atividades (somente inserção). */
export const auditLog = sqliteTable(
  'audit_log',
  {
    id: text('id').primaryKey(),
    at: text('at').notNull(),
    userId: text('user_id'),
    userName: text('user_name'),
    action: text('action').notNull(),
    entity: text('entity'),
    entityId: text('entity_id'),
    summary: text('summary').notNull(),
    detailsJson: text('details_json'),
    deviceId: text('device_id').notNull(),
  },
  (t) => [index('audit_at_idx').on(t.at), index('audit_user_idx').on(t.userId), index('audit_entity_idx').on(t.entity, t.entityId)],
);

/**
 * Registro de alterações por registro. Será a fila de envio da sincronização futura.
 * Nesta versão nada é enviado: synced_at fica sempre vazio.
 */
export const changeLog = sqliteTable(
  'change_log',
  {
    seq: integer('seq').primaryKey({ autoIncrement: true }),
    id: text('id').notNull(),
    entity: text('entity').notNull(),
    entityId: text('entity_id').notNull(),
    op: text('op', { enum: ['insert', 'update', 'delete'] }).notNull(),
    version: integer('version').notNull(),
    changedAt: text('changed_at').notNull(),
    changedBy: text('changed_by'),
    deviceId: text('device_id').notNull(),
    payloadJson: text('payload_json').notNull(),
    syncedAt: text('synced_at'),
  },
  (t) => [uniqueIndex('change_log_id_uq').on(t.id), index('change_log_entity_idx').on(t.entity, t.entityId), index('change_log_pending_idx').on(t.syncedAt)],
);

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  updatedAt: text('updated_at').notNull(),
  updatedBy: text('updated_by'),
  version: integer('version').notNull().default(1),
});

export const backupsHistory = sqliteTable(
  'backups_history',
  {
    id: text('id').primaryKey(),
    filePath: text('file_path').notNull(),
    createdAt: text('created_at').notNull(),
    createdBy: text('created_by'),
    kind: text('kind', { enum: ['manual', 'automatico', 'pre_migracao', 'pre_restauracao'] }).notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    verified: integer('verified', { mode: 'boolean' }).notNull().default(false),
    note: text('note'),
    manifestJson: text('manifest_json').notNull(),
  },
  (t) => [index('backups_created_idx').on(t.createdAt)],
);

/** Dados da Empresa (uma linha ativa). Alterações não mudam documentos já emitidos. */
export const companyProfile = sqliteTable('company_profile', {
  ...common(),
  legalName: text('legal_name').notNull(),
  tradeName: text('trade_name'),
  document: text('document'),
  stateRegistration: text('state_registration'),
  municipalRegistration: text('municipal_registration'),
  phone: text('phone'),
  whatsapp: text('whatsapp'),
  email: text('email'),
  website: text('website'),
  cep: text('cep'),
  street: text('street'),
  number: text('number'),
  complement: text('complement'),
  district: text('district'),
  city: text('city'),
  state: text('state'),
  country: text('country').notNull().default('Brasil'),
  businessHours: text('business_hours'),
  serviceDays: text('service_days'),
  defaultWarrantyDays: integer('default_warranty_days'),
  commercialNotes: text('commercial_notes'),
  documentMessage: text('document_message'),
  additionalInfo: text('additional_info'),
  brandColor: text('brand_color'),
  documentPreferencesJson: text('document_preferences_json').notNull(),
});

/** Imagens da empresa. Substituir cria um registro novo; o anterior fica inativo (histórico). */
export const companyAssets = sqliteTable(
  'company_assets',
  {
    ...common(),
    kind: text('kind', { enum: ['logo', 'assinatura', 'carimbo'] }).notNull(),
    relativePath: text('relative_path').notNull(),
    mimeType: text('mime_type').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    sha256: text('sha256').notNull(),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
  },
  (t) => [index('company_assets_kind_idx').on(t.kind, t.active)],
);

/**
 * Cada documento emitido (PDF), com cópia congelada dos dados da empresa no momento da emissão.
 * Somente inserção.
 */
export const documentIssues = sqliteTable(
  'document_issues',
  {
    id: text('id').primaryKey(),
    docType: text('doc_type').notNull(),
    title: text('title').notNull(),
    entity: text('entity'),
    entityId: text('entity_id'),
    issuedAt: text('issued_at').notNull(),
    issuedBy: text('issued_by'),
    companySnapshotJson: text('company_snapshot_json').notNull(),
    relativePath: text('relative_path').notNull(),
    sha256: text('sha256').notNull(),
    deviceId: text('device_id').notNull(),
  },
  (t) => [index('document_issues_entity_idx').on(t.entity, t.entityId), index('document_issues_type_idx').on(t.docType, t.issuedAt)],
);
