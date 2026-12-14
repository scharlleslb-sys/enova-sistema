import { and, desc, eq, gte, inArray, isNotNull, lt, sql } from 'drizzle-orm';
import type {
  AuditMeta,
  CashMovementRecord,
  CashMovementRepository,
  CashSessionPatch,
  CashSessionRecord,
  CashSessionRepository,
} from '@enova/core';
import type { Db } from './database';
import { writeChange } from './repositories';
import { cashMovements, cashSessions, payments, sequences } from './schema';

/*
 * Repositórios da Etapa 7 (caixa). Movimentações só são inseridas e canceladas; gatilhos no banco impedem o resto.
 */

const stamp = (meta: AuditMeta) => {
  const at = meta.at.toISOString();
  return { createdAt: at, updatedAt: at, createdBy: meta.actorId, updatedBy: meta.actorId, originDeviceId: meta.deviceId };
};
const toDate = (s: string | null) => (s ? new Date(s) : null);

class SqliteCashSessionRepository implements CashSessionRepository {
  constructor(private readonly db: Db) {}

  private map(r: typeof cashSessions.$inferSelect): CashSessionRecord {
    return {
      id: r.id,
      number: r.number,
      status: r.status,
      openedAt: new Date(r.openedAt),
      openedBy: r.createdBy,
      openedByName: r.openedByName,
      openingCashCents: r.openingCashCents,
      openingNote: r.openingNote,
      closedAt: toDate(r.closedAt),
      closedByName: r.closedByName,
      expectedCashCents: r.expectedCashCents,
      countedCashCents: r.countedCashCents,
      differenceCents: r.differenceCents,
      closingNote: r.closingNote,
      reopenCount: r.reopenCount,
      lastReopenedAt: toDate(r.lastReopenedAt),
      lastReopenedByName: r.lastReopenedByName,
      lastReopenReason: r.lastReopenReason,
      version: r.version,
    };
  }

  async nextNumber() {
    const cur = this.db.select().from(sequences).where(eq(sequences.name, 'caixa')).get();
    const max =
      this.db
        .select({ m: sql<number>`coalesce(max(${cashSessions.number}), 0)` })
        .from(cashSessions)
        .get()?.m ?? 0;
    const next = Math.max(cur?.lastValue ?? 0, Number(max)) + 1;
    if (cur) this.db.update(sequences).set({ lastValue: next }).where(eq(sequences.name, 'caixa')).run();
    else this.db.insert(sequences).values({ name: 'caixa', lastValue: next }).run();
    return next;
  }

  async insert(r: Parameters<CashSessionRepository['insert']>[0], meta: AuditMeta) {
    this.db
      .insert(cashSessions)
      .values({ ...r, openedAt: r.openedAt.toISOString(), status: 'aberto', ...stamp(meta) })
      .run();
    const saved = (await this.findById(r.id))!;
    writeChange(this.db, 'cash_sessions', r.id, 'insert', 1, saved, meta);
    return saved;
  }

  async findById(id: string) {
    const r = this.db.select().from(cashSessions).where(eq(cashSessions.id, id)).get();
    return r ? this.map(r) : null;
  }

  async findOpen() {
    const r = this.db.select().from(cashSessions).where(eq(cashSessions.status, 'aberto')).get();
    return r ? this.map(r) : null;
  }

  async list(limit: number, offset: number) {
    const rows = this.db.select().from(cashSessions).orderBy(desc(cashSessions.number)).limit(limit).offset(offset).all();
    const total = Number(
      this.db
        .select({ n: sql<number>`count(*)` })
        .from(cashSessions)
        .get()?.n ?? 0,
    );
    const ids = rows.map((r) => r.id);
    const sums = ids.length
      ? this.db
          .select({
            sessionId: cashMovements.sessionId,
            inCents: sql<number>`coalesce(sum(case when ${cashMovements.direction} = 'entrada' then ${cashMovements.amountCents} else 0 end), 0)`,
            outCents: sql<number>`coalesce(sum(case when ${cashMovements.direction} = 'saida' then ${cashMovements.amountCents} else 0 end), 0)`,
          })
          .from(cashMovements)
          .where(and(inArray(cashMovements.sessionId, ids), eq(cashMovements.status, 'valido')))
          .groupBy(cashMovements.sessionId)
          .all()
      : [];
    const bySession = new Map(sums.map((s) => [s.sessionId, s]));
    return {
      items: rows.map((r) => ({
        ...this.map(r),
        inCents: Number(bySession.get(r.id)?.inCents ?? 0),
        outCents: Number(bySession.get(r.id)?.outCents ?? 0),
      })),
      total,
    };
  }

  async update(id: string, expectedVersion: number, patch: CashSessionPatch, meta: AuditMeta) {
    const iso = (d: Date | null | undefined) => (d === undefined ? undefined : d ? d.toISOString() : null);
    const set: Partial<typeof cashSessions.$inferInsert> = {
      ...patch,
      closedAt: iso(patch.closedAt),
      lastReopenedAt: iso(patch.lastReopenedAt),
      updatedAt: meta.at.toISOString(),
      updatedBy: meta.actorId,
      version: expectedVersion + 1,
    };
    if (patch.closedAt !== undefined) set.closedBy = patch.closedAt ? meta.actorId : null;
    for (const k of Object.keys(set) as (keyof typeof set)[]) if (set[k] === undefined) delete set[k];
    const res = this.db
      .update(cashSessions)
      .set(set)
      .where(and(eq(cashSessions.id, id), eq(cashSessions.version, expectedVersion)))
      .run();
    if (res.changes === 0) return null;
    const saved = (await this.findById(id))!;
    writeChange(this.db, 'cash_sessions', id, 'update', saved.version, saved, meta);
    return saved;
  }
}

class SqliteCashMovementRepository implements CashMovementRepository {
  constructor(private readonly db: Db) {}

  private map(r: typeof cashMovements.$inferSelect): CashMovementRecord {
    return {
      id: r.id,
      sessionId: r.sessionId,
      requestId: r.requestId,
      kind: r.kind,
      direction: r.direction,
      category: r.category,
      amountCents: r.amountCents,
      methodId: r.methodId,
      methodKind: r.methodKind,
      methodName: r.methodName,
      paymentId: r.paymentId,
      receiptNumber: r.receiptNumber,
      orderId: r.orderId,
      orderNumber: r.orderNumber,
      customerName: r.customerName,
      description: r.description,
      occurredAt: new Date(r.occurredAt),
      userName: r.userName,
      carriedOver: r.carriedOver,
      status: r.status,
      cancelledAt: toDate(r.cancelledAt),
      cancelledByName: r.cancelledByName,
      cancelReason: r.cancelReason,
      billId: r.billId,
    };
  }

  async insert(r: Parameters<CashMovementRepository['insert']>[0], meta: AuditMeta) {
    this.db
      .insert(cashMovements)
      .values({ ...r, occurredAt: r.occurredAt.toISOString(), ...stamp(meta) })
      .run();
    const saved = (await this.findById(r.id))!;
    writeChange(this.db, 'cash_movements', r.id, 'insert', 1, saved, meta);
    return saved;
  }

  async findById(id: string) {
    const r = this.db.select().from(cashMovements).where(eq(cashMovements.id, id)).get();
    return r ? this.map(r) : null;
  }

  async findByRequestId(requestId: string) {
    const r = this.db.select().from(cashMovements).where(eq(cashMovements.requestId, requestId)).get();
    return r ? this.map(r) : null;
  }

  async findByPayment(paymentId: string, kind: 'entrada_os' | 'estorno_os') {
    const r = this.db
      .select()
      .from(cashMovements)
      .where(and(eq(cashMovements.paymentId, paymentId), eq(cashMovements.kind, kind)))
      .get();
    return r ? this.map(r) : null;
  }

  async listBySession(sessionId: string) {
    return this.db
      .select()
      .from(cashMovements)
      .where(eq(cashMovements.sessionId, sessionId))
      .orderBy(cashMovements.occurredAt, cashMovements.createdAt)
      .all()
      .map((r) => this.map(r));
  }

  async listBetween(from: Date, to: Date) {
    return this.db
      .select()
      .from(cashMovements)
      .where(and(gte(cashMovements.occurredAt, from.toISOString()), lt(cashMovements.occurredAt, to.toISOString())))
      .orderBy(cashMovements.occurredAt, cashMovements.createdAt)
      .all()
      .map((r) => this.map(r));
  }

  async listPendingReversalIds() {
    return this.db
      .select({ id: payments.id })
      .from(payments)
      .where(
        and(
          eq(payments.status, 'estornado'),
          isNotNull(payments.cashSessionId),
          sql`not exists (select 1 from ${cashMovements} m where m.payment_id = ${payments.id} and m.kind = 'estorno_os')`,
        ),
      )
      .orderBy(payments.reversedAt)
      .all()
      .map((r) => r.id);
  }

  async cancel(id: string, reason: string, byName: string | null, meta: AuditMeta) {
    const at = meta.at.toISOString();
    const res = this.db
      .update(cashMovements)
      .set({
        status: 'cancelado',
        cancelledAt: at,
        cancelledBy: meta.actorId,
        cancelledByName: byName,
        cancelReason: reason,
        updatedAt: at,
        updatedBy: meta.actorId,
        version: sql`${cashMovements.version} + 1`,
      })
      .where(and(eq(cashMovements.id, id), eq(cashMovements.status, 'valido')))
      .run();
    if (res.changes === 0) return null;
    const saved = (await this.findById(id))!;
    const v = this.db.select({ v: cashMovements.version }).from(cashMovements).where(eq(cashMovements.id, id)).get()!.v;
    writeChange(this.db, 'cash_movements', id, 'update', v, saved, meta);
    return saved;
  }
}

export function createCashRepositories(db: Db) {
  return {
    cashSessions: new SqliteCashSessionRepository(db),
    cashMovements: new SqliteCashMovementRepository(db),
  };
}
