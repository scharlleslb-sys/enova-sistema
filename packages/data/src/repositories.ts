import { and, count, desc, eq, isNull, sql } from 'drizzle-orm';
import type { Permission } from '@enova/contracts';
import {
  newId,
  type AuditEntry,
  type AuditMeta,
  type AuditRepository,
  type NewUser,
  type Repositories,
  type SessionRecord,
  type SessionRepository,
  type SettingsRepository,
  type UnitOfWork,
  type UserPatch,
  type UserRecord,
  type UserRepository,
} from '@enova/core';
import type { Db, OpenedDatabase } from './database';
import { auditLog, changeLog, sessions, settings, userPermissions, users } from './schema';

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const date = (s: string | null) => (s ? new Date(s) : null);

/** Grava a alteração no change_log (futura fila de sincronização). */
function writeChange(
  db: Db,
  entity: string,
  entityId: string,
  op: 'insert' | 'update' | 'delete',
  version: number,
  payload: unknown,
  meta: AuditMeta,
): void {
  db.insert(changeLog)
    .values({
      id: newId(),
      entity,
      entityId,
      op,
      version,
      changedAt: meta.at.toISOString(),
      changedBy: meta.actorId,
      deviceId: meta.deviceId,
      payloadJson: JSON.stringify(payload),
    })
    .run();
}

class SqliteUserRepository implements UserRepository {
  constructor(private readonly db: Db) {}

  private permissionsOf(userId: string): Permission[] {
    return this.db
      .select({ p: userPermissions.permission })
      .from(userPermissions)
      .where(eq(userPermissions.userId, userId))
      .all()
      .map((r) => r.p as Permission)
      .sort();
  }

  private map(row: typeof users.$inferSelect): UserRecord {
    return {
      id: row.id,
      name: row.name,
      username: row.username,
      email: row.email,
      passwordHash: row.passwordHash,
      role: row.role,
      permissions: this.permissionsOf(row.id),
      blocked: row.blocked,
      blockedReason: row.blockedReason,
      mustChangePassword: row.mustChangePassword,
      failedAttempts: row.failedAttempts,
      lockedUntil: date(row.lockedUntil),
      lastLoginAt: date(row.lastLoginAt),
      createdAt: new Date(row.createdAt),
      updatedAt: new Date(row.updatedAt),
      version: row.version,
    };
  }

  private one(where: ReturnType<typeof eq>): UserRecord | null {
    const row = this.db.select().from(users).where(and(where, isNull(users.deletedAt))).get();
    return row ? this.map(row) : null;
  }

  /** Dados do usuário enviados ao change_log (sem o hash da senha). */
  private syncPayload(u: UserRecord) {
    const { passwordHash: _omit, failedAttempts: _a, lockedUntil: _b, ...rest } = u;
    return rest;
  }

  async count() {
    return this.db.select({ n: count() }).from(users).where(isNull(users.deletedAt)).get()?.n ?? 0;
  }
  async findById(id: string) {
    return this.one(eq(users.id, id));
  }
  async findByUsername(username: string) {
    return this.one(eq(users.username, username.toLowerCase()));
  }
  async findByEmail(email: string) {
    return this.one(eq(users.email, email.toLowerCase()));
  }
  async findByLogin(login: string) {
    const l = login.toLowerCase();
    return (await this.findByUsername(l)) ?? (await this.findByEmail(l));
  }
  async list({ includeBlocked }: { includeBlocked: boolean }) {
    const rows = this.db
      .select()
      .from(users)
      .where(includeBlocked ? isNull(users.deletedAt) : and(isNull(users.deletedAt), eq(users.blocked, false)))
      .orderBy(users.name)
      .all();
    return rows.map((r) => this.map(r));
  }
  async countActiveAdmins() {
    return (
      this.db
        .select({ n: count() })
        .from(users)
        .where(and(isNull(users.deletedAt), eq(users.role, 'admin'), eq(users.blocked, false)))
        .get()?.n ?? 0
    );
  }

  private replacePermissions(userId: string, permissions: Permission[], meta: AuditMeta) {
    this.db.delete(userPermissions).where(eq(userPermissions.userId, userId)).run();
    const unique = [...new Set(permissions)];
    if (unique.length) {
      this.db
        .insert(userPermissions)
        .values(unique.map((permission) => ({ userId, permission, grantedAt: meta.at.toISOString(), grantedBy: meta.actorId })))
        .run();
    }
  }

  async insert(user: NewUser, meta: AuditMeta) {
    const at = meta.at.toISOString();
    this.db
      .insert(users)
      .values({
        id: user.id,
        name: user.name,
        username: user.username.toLowerCase(),
        email: user.email?.toLowerCase() ?? null,
        passwordHash: user.passwordHash,
        role: user.role,
        mustChangePassword: user.mustChangePassword,
        createdAt: at,
        updatedAt: at,
        createdBy: meta.actorId,
        updatedBy: meta.actorId,
        originDeviceId: meta.deviceId,
      })
      .run();
    this.replacePermissions(user.id, user.permissions, meta);
    const created = (await this.findById(user.id))!;
    writeChange(this.db, 'users', user.id, 'insert', created.version, this.syncPayload(created), meta);
    return created;
  }

  async update(id: string, patch: UserPatch, meta: AuditMeta, track = true) {
    const values: Partial<typeof users.$inferInsert> = {};
    if (patch.name !== undefined) values.name = patch.name;
    if (patch.username !== undefined) values.username = patch.username.toLowerCase();
    if (patch.email !== undefined) values.email = patch.email?.toLowerCase() ?? null;
    if (patch.passwordHash !== undefined) values.passwordHash = patch.passwordHash;
    if (patch.role !== undefined) values.role = patch.role;
    if (patch.blocked !== undefined) values.blocked = patch.blocked;
    if (patch.blockedReason !== undefined) values.blockedReason = patch.blockedReason;
    if (patch.mustChangePassword !== undefined) values.mustChangePassword = patch.mustChangePassword;
    if (patch.failedAttempts !== undefined) values.failedAttempts = patch.failedAttempts;
    if (patch.lockedUntil !== undefined) values.lockedUntil = iso(patch.lockedUntil);
    if (patch.lastLoginAt !== undefined) values.lastLoginAt = iso(patch.lastLoginAt);

    if (track) {
      values.updatedAt = meta.at.toISOString();
      values.updatedBy = meta.actorId;
    }
    const setClause = track ? { ...values, version: sql`${users.version} + 1` } : values;
    if (Object.keys(setClause).length > 0) {
      const res = this.db
        .update(users)
        .set(setClause)
        .where(and(eq(users.id, id), isNull(users.deletedAt)))
        .run();
      if (res.changes === 0) throw new Error(`Usuário ${id} não encontrado para atualização.`);
    }
    if (patch.permissions !== undefined) this.replacePermissions(id, patch.permissions, meta);
    const updated = (await this.findById(id))!;
    if (track) writeChange(this.db, 'users', id, 'update', updated.version, this.syncPayload(updated), meta);
    return updated;
  }
}

class SqliteSessionRepository implements SessionRepository {
  constructor(private readonly db: Db) {}

  async insert(s: SessionRecord) {
    this.db
      .insert(sessions)
      .values({
        id: s.id,
        userId: s.userId,
        tokenHash: s.tokenHash,
        createdAt: s.createdAt.toISOString(),
        expiresAt: s.expiresAt.toISOString(),
        lastActivityAt: s.lastActivityAt.toISOString(),
        keepConnected: s.keepConnected,
        locked: s.locked,
        revokedAt: iso(s.revokedAt),
        deviceId: s.deviceId,
      })
      .run();
  }
  async findByTokenHash(tokenHash: string) {
    const r = this.db.select().from(sessions).where(eq(sessions.tokenHash, tokenHash)).get();
    if (!r) return null;
    return {
      id: r.id,
      userId: r.userId,
      tokenHash: r.tokenHash,
      createdAt: new Date(r.createdAt),
      expiresAt: new Date(r.expiresAt),
      lastActivityAt: new Date(r.lastActivityAt),
      keepConnected: r.keepConnected,
      locked: r.locked,
      revokedAt: date(r.revokedAt),
      deviceId: r.deviceId,
    };
  }
  async update(id: string, patch: Partial<Pick<SessionRecord, 'lastActivityAt' | 'locked' | 'revokedAt' | 'expiresAt'>>) {
    const values: Partial<typeof sessions.$inferInsert> = {};
    if (patch.lastActivityAt) values.lastActivityAt = patch.lastActivityAt.toISOString();
    if (patch.expiresAt) values.expiresAt = patch.expiresAt.toISOString();
    if (patch.locked !== undefined) values.locked = patch.locked;
    if (patch.revokedAt !== undefined) values.revokedAt = iso(patch.revokedAt);
    if (Object.keys(values).length) this.db.update(sessions).set(values).where(eq(sessions.id, id)).run();
  }
  async revokeAllForUser(userId: string, at: Date) {
    this.db
      .update(sessions)
      .set({ revokedAt: at.toISOString() })
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
      .run();
  }
}

class SqliteAuditRepository implements AuditRepository {
  constructor(private readonly db: Db) {}

  async insert(e: AuditEntry) {
    this.db
      .insert(auditLog)
      .values({
        id: e.id,
        at: e.at.toISOString(),
        userId: e.userId,
        userName: e.userName,
        action: e.action,
        entity: e.entity,
        entityId: e.entityId,
        summary: e.summary,
        detailsJson: e.details == null ? null : JSON.stringify(e.details),
        deviceId: e.deviceId,
      })
      .run();
  }

  async list(filter: { limit: number; offset: number; userId?: string; action?: string }) {
    const conds = [];
    if (filter.userId) conds.push(eq(auditLog.userId, filter.userId));
    if (filter.action) conds.push(sql`${auditLog.action} like ${filter.action + '%'}`);
    const where = conds.length ? and(...conds) : undefined;
    const rows = this.db.select().from(auditLog).where(where).orderBy(desc(auditLog.at), desc(auditLog.id)).limit(filter.limit).offset(filter.offset).all();
    const total = this.db.select({ n: count() }).from(auditLog).where(where).get()?.n ?? 0;
    return {
      total,
      items: rows.map((r) => ({
        id: r.id,
        at: new Date(r.at),
        userId: r.userId,
        userName: r.userName,
        action: r.action,
        entity: r.entity,
        entityId: r.entityId,
        summary: r.summary,
        details: r.detailsJson ? JSON.parse(r.detailsJson) : null,
        deviceId: r.deviceId,
      })),
    };
  }
}

class SqliteSettingsRepository implements SettingsRepository {
  constructor(private readonly db: Db) {}

  async get<T>(key: string): Promise<T | null> {
    const r = this.db.select().from(settings).where(eq(settings.key, key)).get();
    return r ? (JSON.parse(r.valueJson) as T) : null;
  }
  async set<T>(key: string, value: T, meta: AuditMeta) {
    const json = JSON.stringify(value);
    const at = meta.at.toISOString();
    this.db
      .insert(settings)
      .values({ key, valueJson: json, updatedAt: at, updatedBy: meta.actorId })
      .onConflictDoUpdate({
        target: settings.key,
        set: { valueJson: json, updatedAt: at, updatedBy: meta.actorId, version: sql`${settings.version} + 1` },
      })
      .run();
    const version = this.db.select({ v: settings.version }).from(settings).where(eq(settings.key, key)).get()?.v ?? 1;
    writeChange(this.db, 'settings', key, version === 1 ? 'insert' : 'update', version, value, meta);
  }
}

function createRepositories(db: Db): Repositories {
  return {
    users: new SqliteUserRepository(db),
    sessions: new SqliteSessionRepository(db),
    audit: new SqliteAuditRepository(db),
    settings: new SqliteSettingsRepository(db),
  };
}

/**
 * Unidade de trabalho sobre SQLite. As transações são serializadas por uma fila,
 * pois o SQLite usa uma única conexão e as regras de negócio são assíncronas.
 */
export class SqliteUnitOfWork implements UnitOfWork {
  readonly read: Repositories;
  private readonly repos: Repositories;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly opened: OpenedDatabase) {
    this.repos = createRepositories(opened.db);
    this.read = this.repos;
  }

  run<T>(fn: (repos: Repositories) => Promise<T>): Promise<T> {
    const task = this.queue.then(async () => {
      const { sqlite } = this.opened;
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const result = await fn(this.repos);
        sqlite.exec('COMMIT');
        return result;
      } catch (e) {
        if (sqlite.inTransaction) sqlite.exec('ROLLBACK');
        throw e;
      }
    });
    this.queue = task.catch(() => undefined);
    return task;
  }
}
