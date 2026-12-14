import type { Permission, Role } from '@enova/contracts';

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

/** Conjunto de repositórios disponível dentro de uma transação. */
export interface Repositories {
  users: UserRepository;
  sessions: SessionRepository;
  audit: AuditRepository;
  settings: SettingsRepository;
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
