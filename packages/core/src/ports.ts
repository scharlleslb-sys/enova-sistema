import type { AssetKind, CompanyInput, Permission, Role } from '@enova/contracts';

/*
 * Interfaces de acesso a dados. As regras de negócio dependem só delas;
 * hoje são implementadas com SQLite (packages/data) e no futuro com PostgreSQL.
 * Todas são assíncronas para servir aos dois bancos.
 */

export interface AuditMeta {
  /** Usuário responsável pela alteração (null = sistema). */
  actorId: string | null;
  deviceId: string;
  at: Date;
}

export interface UserRecord {
  id: string;
  name: string;
  username: string;
  email: string | null;
  passwordHash: string;
  role: Role;
  permissions: Permission[];
  blocked: boolean;
  blockedReason: string | null;
  mustChangePassword: boolean;
  failedAttempts: number;
  lockedUntil: Date | null;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export type NewUser = Pick<UserRecord, 'id' | 'name' | 'username' | 'email' | 'passwordHash' | 'role' | 'permissions' | 'mustChangePassword'>;

export type UserPatch = Partial<
  Pick<
    UserRecord,
    | 'name'
    | 'username'
    | 'email'
    | 'passwordHash'
    | 'role'
    | 'permissions'
    | 'blocked'
    | 'blockedReason'
    | 'mustChangePassword'
    | 'failedAttempts'
    | 'lockedUntil'
    | 'lastLoginAt'
  >
>;

export interface UserRepository {
  count(): Promise<number>;
  findById(id: string): Promise<UserRecord | null>;
  findByLogin(login: string): Promise<UserRecord | null>;
  findByUsername(username: string): Promise<UserRecord | null>;
  findByEmail(email: string): Promise<UserRecord | null>;
  list(options: { includeBlocked: boolean }): Promise<UserRecord[]>;
  countActiveAdmins(): Promise<number>;
  insert(user: NewUser, meta: AuditMeta): Promise<UserRecord>;
  /** Atualiza e incrementa a versão. `track=false` para campos técnicos (tentativas de login). */
  update(id: string, patch: UserPatch, meta: AuditMeta, track?: boolean): Promise<UserRecord>;
}

export interface SessionRecord {
  id: string;
  userId: string;
  tokenHash: string;
  createdAt: Date;
  expiresAt: Date;
  lastActivityAt: Date;
  keepConnected: boolean;
  locked: boolean;
  revokedAt: Date | null;
  deviceId: string;
}

export interface SessionRepository {
  insert(session: SessionRecord): Promise<void>;
  findByTokenHash(tokenHash: string): Promise<SessionRecord | null>;
  update(id: string, patch: Partial<Pick<SessionRecord, 'lastActivityAt' | 'locked' | 'revokedAt' | 'expiresAt'>>): Promise<void>;
  revokeAllForUser(userId: string, at: Date): Promise<void>;
}

export interface AuditEntry {
  id: string;
  at: Date;
  userId: string | null;
  userName: string | null;
  action: string;
  entity: string | null;
  entityId: string | null;
  summary: string;
  details: unknown;
  deviceId: string;
}

export interface AuditRepository {
  insert(entry: AuditEntry): Promise<void>;
  list(filter: { limit: number; offset: number; userId?: string; action?: string }): Promise<{ items: AuditEntry[]; total: number }>;
}

export interface SettingsRepository {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, meta: AuditMeta): Promise<void>;
}

export interface CompanyRecord extends CompanyInput {
  id: string;
  updatedAt: Date;
  version: number;
}

export interface AssetRecord {
  id: string;
  kind: AssetKind;
  relativePath: string;
  mimeType: string;
  width: number;
  height: number;
  sizeBytes: number;
  sha256: string;
  active: boolean;
  updatedAt: Date;
}

export interface CompanyRepository {
  getCurrent(): Promise<CompanyRecord | null>;
  insert(id: string, data: CompanyInput, meta: AuditMeta): Promise<CompanyRecord>;
  update(id: string, data: CompanyInput, meta: AuditMeta): Promise<CompanyRecord>;
  activeAssets(): Promise<AssetRecord[]>;
  insertAsset(asset: Omit<AssetRecord, 'updatedAt' | 'active'>, meta: AuditMeta): Promise<AssetRecord>;
  deactivateAssets(kind: AssetKind, meta: AuditMeta): Promise<void>;
}

export interface DocumentIssueRecord {
  id: string;
  docType: string;
  title: string;
  entity: string | null;
  entityId: string | null;
  issuedAt: Date;
  issuedBy: string | null;
  companySnapshot: unknown;
  relativePath: string;
  sha256: string;
  deviceId: string;
}

export interface DocumentIssueRepository {
  insert(record: DocumentIssueRecord): Promise<void>;
  findById(id: string): Promise<DocumentIssueRecord | null>;
}

/** Conjunto de repositórios disponível dentro de uma transação. */
export interface Repositories {
  users: UserRepository;
  sessions: SessionRepository;
  audit: AuditRepository;
  settings: SettingsRepository;
  company: CompanyRepository;
  documents: DocumentIssueRepository;
}

// ---------- Serviços externos (implementados fora do core) ----------

export interface StoredImage {
  relativePath: string;
  mimeType: string;
  width: number;
  height: number;
  sizeBytes: number;
  sha256: string;
}

/** Guarda arquivos na pasta de dados. */
export interface FileStorage {
  /** Importa uma imagem (logo, assinatura, carimbo) sem distorcer; devolve os metadados. */
  importImage(sourcePath: string, folder: string, baseName: string): Promise<StoredImage>;
  /** Lê um arquivo da pasta de dados como data URL (para exibir ou embutir em documentos). */
  readDataUrl(relativePath: string, mimeType: string): Promise<string | null>;
  /** Grava um arquivo gerado (ex.: PDF) e devolve o hash. */
  writeFile(relativePath: string, content: Uint8Array): Promise<{ sha256: string }>;
}

export interface CepLookup {
  lookup(cep: string): Promise<import('@enova/contracts').CepDTO | null>;
}

/** Converte HTML em PDF (no desktop, pelo Electron). */
export interface PdfRenderer {
  render(html: string): Promise<Uint8Array>;
}

/**
 * Executa um bloco dentro de uma transação. Se o bloco lançar erro, nada é gravado.
 * Operações financeiras e qualquer escrita com auditoria devem passar por aqui.
 */
export interface UnitOfWork {
  run<T>(fn: (repos: Repositories) => Promise<T>): Promise<T>;
  /** Acesso somente leitura fora de transação. */
  readonly read: Repositories;
}
