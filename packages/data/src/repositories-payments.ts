import { and, asc, desc, eq, gt, gte, isNull, lt, or, sql } from 'drizzle-orm';
import type { AuditMeta, PaymentMethodRecord, PaymentMethodRepository, PaymentRecord, PaymentRepository } from '@enova/core';
import type { Db } from './database';
import { writeChange } from './repositories';
import { paymentMethods, payments, sequences } from './schema';

/*
 * Repositórios da Etapa 6. Pagamentos só são inseridos e estornados (gatilhos no banco impedem o resto).
 */

const stamp = (meta: AuditMeta) => {
  const at = meta.at.toISOString();
  return {
    createdAt: at,
    updatedAt: at,
    createdBy: meta.actorId,
    updatedBy: meta.actorId,
    originDeviceId: meta.deviceId,
  };
};

class SqlitePaymentMethodRepository implements PaymentMethodRepository {
  constructor(private readonly db: Db) {}

  private map(r: typeof paymentMethods.$inferSelect): PaymentMethodRecord {
    return {
      id: r.id,
      name: r.name,
      kind: r.kind,
      active: r.active,
      builtIn: r.builtIn,
      feeBp: r.feeBp,
      settleDays: r.settleDays,
      version: r.version,
    };
  }

  async list(includeInactive: boolean) {
    return this.db
      .select()
      .from(paymentMethods)
      .where(and(isNull(paymentMethods.deletedAt), includeInactive ? undefined : eq(paymentMethods.active, true)))
      .orderBy(desc(paymentMethods.builtIn), asc(paymentMethods.createdAt), asc(paymentMethods.name))
      .all()
      .map((r) => this.map(r));
  }

  async findById(id: string) {
    const r = this.db.select().from(paymentMethods).where(eq(paymentMethods.id, id)).get();
    return r ? this.map(r) : null;
  }

  async findByName(name: string) {
    const r = this.db
      .select()
      .from(paymentMethods)
      .where(and(sql`lower(${paymentMethods.name}) = lower(${name})`, isNull(paymentMethods.deletedAt)))
      .get();
    return r ? this.map(r) : null;
  }

  async setFees(id: string, expectedVersion: number, feeBp: number, settleDays: number, meta: AuditMeta) {
    const res = this.db
      .update(paymentMethods)
      .set({ feeBp, settleDays, updatedAt: meta.at.toISOString(), updatedBy: meta.actorId, version: expectedVersion + 1 })
      .where(and(eq(paymentMethods.id, id), eq(paymentMethods.version, expectedVersion)))
      .run();
    if (res.changes === 0) return null;
    const saved = (await this.findById(id))!;
    writeChange(this.db, 'payment_methods', id, 'update', saved.version, saved, meta);
    return saved;
  }

  async insert(r: Omit<PaymentMethodRecord, 'version' | 'feeBp' | 'settleDays'>, meta: AuditMeta) {
    this.db
      .insert(paymentMethods)
      .values({ ...r, ...stamp(meta) })
      .run();
    const saved = (await this.findById(r.id))!;
    writeChange(this.db, 'payment_methods', r.id, 'insert', 1, saved, meta);
    return saved;
  }

  async setActive(id: string, expectedVersion: number, active: boolean, meta: AuditMeta) {
    const res = this.db
      .update(paymentMethods)
      .set({
        active,
        updatedAt: meta.at.toISOString(),
        updatedBy: meta.actorId,
        version: expectedVersion + 1,
      })
      .where(and(eq(paymentMethods.id, id), eq(paymentMethods.version, expectedVersion)))
      .run();
    if (res.changes === 0) return null;
    const saved = (await this.findById(id))!;
    writeChange(this.db, 'payment_methods', id, 'update', saved.version, saved, meta);
    return saved;
  }
}

class SqlitePaymentRepository implements PaymentRepository {
  constructor(private readonly db: Db) {}

  private map(r: typeof payments.$inferSelect): PaymentRecord {
    return {
      id: r.id,
      orderId: r.orderId,
      customerId: r.customerId,
      receiptNumber: r.receiptNumber,
      requestId: r.requestId,
      amountCents: r.amountCents,
      excessCents: r.excessCents,
      paidAt: new Date(r.paidAt),
      methodId: r.methodId,
      methodName: r.methodName,
      methodKind: r.methodKind,
      notes: r.notes,
      receivedBy: r.createdBy,
      receivedByName: r.receivedByName,
      status: r.status,
      reversedAt: r.reversedAt ? new Date(r.reversedAt) : null,
      reversedByName: r.reversedByName,
      reverseReason: r.reverseReason,
      cashSessionId: r.cashSessionId,
      feeCents: r.feeCents,
      availableOn: r.availableOn,
      createdAt: new Date(r.createdAt),
      version: r.version,
    };
  }

  async nextReceiptNumber() {
    const cur = this.db.select().from(sequences).where(eq(sequences.name, 'recibo')).get();
    const max =
      this.db
        .select({ m: sql<number>`coalesce(max(${payments.receiptNumber}), 0)` })
        .from(payments)
        .get()?.m ?? 0;
    const next = Math.max(cur?.lastValue ?? 0, Number(max)) + 1;
    if (cur) this.db.update(sequences).set({ lastValue: next }).where(eq(sequences.name, 'recibo')).run();
    else this.db.insert(sequences).values({ name: 'recibo', lastValue: next }).run();
    return next;
  }

  async insert(
    r: Omit<
      PaymentRecord,
      'status' | 'reversedAt' | 'reversedByName' | 'reverseReason' | 'createdAt' | 'version' | 'receivedBy' | 'cashSessionId'
    >,
    meta: AuditMeta,
  ) {
    this.db
      .insert(payments)
      .values({ ...r, paidAt: r.paidAt.toISOString(), ...stamp(meta) })
      .run();
    const saved = (await this.findById(r.id))!;
    writeChange(this.db, 'payments', r.id, 'insert', 1, saved, meta);
    return saved;
  }

  async findById(id: string) {
    const r = this.db.select().from(payments).where(eq(payments.id, id)).get();
    return r ? this.map(r) : null;
  }

  async findByRequestId(requestId: string) {
    const r = this.db.select().from(payments).where(eq(payments.requestId, requestId)).get();
    return r ? this.map(r) : null;
  }

  async listByOrder(orderId: string) {
    return this.db
      .select()
      .from(payments)
      .where(eq(payments.orderId, orderId))
      .orderBy(asc(payments.paidAt), asc(payments.receiptNumber))
      .all()
      .map((r) => this.map(r));
  }

  async reverse(id: string, reason: string, byName: string | null, meta: AuditMeta) {
    const at = meta.at.toISOString();
    const res = this.db
      .update(payments)
      .set({
        status: 'estornado',
        reversedAt: at,
        reversedBy: meta.actorId,
        reversedByName: byName,
        reverseReason: reason,
        updatedAt: at,
        updatedBy: meta.actorId,
        version: sql`${payments.version} + 1`,
      })
      .where(and(eq(payments.id, id), eq(payments.status, 'valido')))
      .run();
    if (res.changes === 0) return null;
    const saved = (await this.findById(id))!;
    writeChange(this.db, 'payments', id, 'update', saved.version, saved, meta);
    return saved;
  }

  async attachToCash(id: string, sessionId: string, meta: AuditMeta) {
    const at = meta.at.toISOString();
    const res = this.db
      .update(payments)
      .set({ cashSessionId: sessionId, updatedAt: at, updatedBy: meta.actorId, version: sql`${payments.version} + 1` })
      .where(and(eq(payments.id, id), isNull(payments.cashSessionId)))
      .run();
    if (res.changes === 0) return;
    const saved = (await this.findById(id))!;
    writeChange(this.db, 'payments', id, 'update', saved.version, saved, meta);
  }

  async listWithoutCash() {
    return (
      this.db
        .select()
        .from(payments)
        // Recebimentos importados de outro sistema (legacy_id) nunca entram no caixa.
        .where(and(isNull(payments.cashSessionId), eq(payments.status, 'valido'), isNull(payments.legacyId)))
        .orderBy(asc(payments.paidAt), asc(payments.receiptNumber))
        .all()
        .map((r) => this.map(r))
    );
  }

  async listPaidOrSettlingBetween(from: Date, to: Date, fromDay: string) {
    return this.db
      .select()
      .from(payments)
      .where(and(lt(payments.paidAt, to.toISOString()), or(gte(payments.paidAt, from.toISOString()), gte(payments.availableOn, fromDay))))
      .orderBy(asc(payments.paidAt))
      .all()
      .map((r) => this.map(r));
  }

  async listPaidBetween(from: Date, to: Date) {
    return this.db
      .select()
      .from(payments)
      .where(and(gte(payments.paidAt, from.toISOString()), lt(payments.paidAt, to.toISOString())))
      .orderBy(asc(payments.paidAt))
      .all()
      .map((r) => this.map(r));
  }

  async listAvailableAfter(day: string) {
    return this.db
      .select()
      .from(payments)
      .where(and(eq(payments.status, 'valido'), gt(payments.availableOn, day)))
      .orderBy(asc(payments.availableOn))
      .all()
      .map((r) => this.map(r));
  }
}

export function createPaymentRepositories(db: Db) {
  return {
    paymentMethods: new SqlitePaymentMethodRepository(db),
    payments: new SqlitePaymentRepository(db),
  };
}
