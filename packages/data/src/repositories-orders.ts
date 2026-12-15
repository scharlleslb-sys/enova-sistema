import { and, count, desc, eq, inArray, isNotNull, isNull, like, lt, ne, notInArray, or, sql, gte, type SQL } from 'drizzle-orm';
import { normalizeSearch, onlyDigits, OPEN_STATUSES, type OsStatusKey } from '@enova/contracts';
import type { AuditMeta, OrderEventRecord, OrderPatch, OrderRecord, OrderRepository, OrderRow } from '@enova/core';
import type { Db } from './database';
import { writeChange } from './repositories';
import { customers, equipment, sequences, serviceOrderEvents, serviceOrders, users } from './schema';

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const date = (s: string | null) => (s ? new Date(s) : null);
const likeAny = (v: string) => `%${v.replace(/[%_]/g, '')}%`;

class SqliteOrderRepository implements OrderRepository {
  constructor(private readonly db: Db) {}

  async nextNumber() {
    // Executa dentro da transação da abertura (BEGIN IMMEDIATE): nenhum outro processo grava ao mesmo tempo.
    const cur = this.db.select().from(sequences).where(eq(sequences.name, 'os')).get();
    // Se a sequência for apagada por algum motivo, continua do maior número existente.
    const max =
      this.db
        .select({ m: sql<number>`coalesce(max(${serviceOrders.number}), 0)` })
        .from(serviceOrders)
        .get()?.m ?? 0;
    const next = Math.max(cur?.lastValue ?? 0, Number(max)) + 1;
    if (cur) this.db.update(sequences).set({ lastValue: next }).where(eq(sequences.name, 'os')).run();
    else this.db.insert(sequences).values({ name: 'os', lastValue: next }).run();
    return next;
  }

  private mapRecord(r: typeof serviceOrders.$inferSelect): OrderRecord {
    return {
      id: r.id,
      number: r.number,
      customerId: r.customerId,
      equipmentId: r.equipmentId,
      status: r.status,
      enteredAt: new Date(r.enteredAt),
      statusChangedAt: new Date(r.statusChangedAt),
      reportedDefect: r.reportedDefect,
      diagnosis: r.diagnosis,
      notes: r.notes,
      internalNotes: r.internalNotes,
      nfseNumber: r.nfseNumber,
      nfseIssuedOn: r.nfseIssuedOn,
      concludedAt: date(r.concludedAt),
      deliveredAt: date(r.deliveredAt),
      deliveredTo: r.deliveredTo,
      deliveryOpinion: r.deliveryOpinion,
      evaluationFeeCents: r.evaluationFeeCents,
      cancelledAt: date(r.cancelledAt),
      cancelReason: r.cancelReason,
      servicesDiscountType: r.servicesDiscountType,
      servicesDiscountValue: r.servicesDiscountValue,
      productsDiscountType: r.productsDiscountType,
      productsDiscountValue: r.productsDiscountValue,
      generalDiscountType: r.generalDiscountType,
      generalDiscountValue: r.generalDiscountValue,
      quoteStatus: r.quoteStatus,
      quoteDecidedAt: date(r.quoteDecidedAt),
      quoteDecidedBy: r.quoteDecidedBy,
      quoteDecidedByName: r.quoteDecidedByName,
      quoteCustomerName: r.quoteCustomerName,
      quoteChannel: r.quoteChannel,
      quoteNote: r.quoteNote,
      paymentTerms: r.paymentTerms,
      quoteDecidedTotalCents: r.quoteDecidedTotalCents,
      stockConsumedAt: date(r.stockConsumedAt),
      createdBy: r.createdBy,
      createdAt: new Date(r.createdAt),
      updatedAt: new Date(r.updatedAt),
      version: r.version,
    };
  }

  private rows() {
    return this.db
      .select({
        o: serviceOrders,
        customerName: customers.name,
        customerPhone: sql<string | null>`coalesce(${customers.whatsapp}, ${customers.phone})`,
        equipmentType: equipment.type,
        equipmentBrand: equipment.brand,
        equipmentModel: equipment.model,
        openedByName: users.name,
      })
      .from(serviceOrders)
      .innerJoin(customers, eq(customers.id, serviceOrders.customerId))
      .innerJoin(equipment, eq(equipment.id, serviceOrders.equipmentId))
      .leftJoin(users, eq(users.id, serviceOrders.createdBy));
  }

  private mapRow(r: {
    o: typeof serviceOrders.$inferSelect;
    customerName: string;
    customerPhone: string | null;
    equipmentType: OrderRow['equipmentType'];
    equipmentBrand: string | null;
    equipmentModel: string | null;
    openedByName: string | null;
  }): OrderRow {
    return {
      ...this.mapRecord(r.o),
      customerName: r.customerName,
      customerPhone: r.customerPhone,
      equipmentType: r.equipmentType,
      equipmentBrand: r.equipmentBrand,
      equipmentModel: r.equipmentModel,
      openedByName: r.openedByName,
    };
  }

  async insert(r: Omit<OrderRecord, 'createdAt' | 'updatedAt' | 'version' | 'createdBy'>, meta: AuditMeta) {
    const at = meta.at.toISOString();
    this.db
      .insert(serviceOrders)
      .values({
        id: r.id,
        number: r.number,
        customerId: r.customerId,
        equipmentId: r.equipmentId,
        status: r.status,
        enteredAt: r.enteredAt.toISOString(),
        statusChangedAt: r.statusChangedAt.toISOString(),
        reportedDefect: r.reportedDefect,
        diagnosis: r.diagnosis,
        notes: r.notes,
        concludedAt: iso(r.concludedAt),
        deliveredAt: iso(r.deliveredAt),
        deliveredTo: r.deliveredTo,
        deliveryOpinion: r.deliveryOpinion,
        cancelledAt: iso(r.cancelledAt),
        cancelReason: r.cancelReason,
        createdAt: at,
        updatedAt: at,
        createdBy: meta.actorId,
        updatedBy: meta.actorId,
        originDeviceId: meta.deviceId,
      })
      .run();
    const saved = this.mapRecord(this.db.select().from(serviceOrders).where(eq(serviceOrders.id, r.id)).get()!);
    writeChange(this.db, 'service_orders', r.id, 'insert', 1, saved, meta);
    return saved;
  }

  async findById(id: string) {
    const r = this.rows().where(eq(serviceOrders.id, id)).get();
    return r ? this.mapRow(r) : null;
  }

  async search(q: {
    query?: string;
    statuses?: OsStatusKey[];
    customerId?: string;
    equipmentId?: string;
    staleBefore?: Date;
    periodFrom?: Date;
    periodBefore?: Date;
    periodBy?: 'entrada' | 'saida';
    limit: number;
    offset: number;
  }) {
    const conds: (SQL | undefined)[] = [sql`${serviceOrders.deletedAt} is null`];
    if (q.statuses?.length) conds.push(inArray(serviceOrders.status, q.statuses));
    if (q.customerId) conds.push(eq(serviceOrders.customerId, q.customerId));
    if (q.equipmentId) conds.push(eq(serviceOrders.equipmentId, q.equipmentId));
    if (q.staleBefore)
      conds.push(inArray(serviceOrders.status, OPEN_STATUSES), lt(serviceOrders.statusChangedAt, q.staleBefore.toISOString()));
    const dateCol =
      q.periodBy === 'saida' ? sql`coalesce(${serviceOrders.deliveredAt}, ${serviceOrders.cancelledAt})` : sql`${serviceOrders.enteredAt}`;
    if (q.periodFrom) conds.push(sql`${dateCol} >= ${q.periodFrom.toISOString()}`);
    if (q.periodBefore) conds.push(sql`${dateCol} < ${q.periodBefore.toISOString()}`);
    const text = normalizeSearch(q.query);
    if (text) {
      const d = onlyDigits(q.query);
      const alts: SQL[] = [like(customers.nameSearch, likeAny(text)), like(equipment.searchText, likeAny(text))];
      // "123", "#123", "OS 123", "nº 123" → número da OS
      const num = /^(?:os)?\s*(?:n[ºo°.]*)?\s*#?\s*(\d{1,9})$/i.exec((q.query ?? '').trim());
      if (num) alts.push(eq(serviceOrders.number, Number(num[1])));
      if (d.length >= 4)
        alts.push(like(customers.phone, likeAny(d)), like(customers.whatsapp, likeAny(d)), like(customers.document, likeAny(d)));
      conds.push(or(...alts));
    }
    const where = and(...conds);
    const items = this.rows()
      .where(where)
      .orderBy(desc(serviceOrders.number))
      .limit(q.limit)
      .offset(q.offset)
      .all()
      .map((r) => this.mapRow(r));
    const total =
      this.db
        .select({ n: count() })
        .from(serviceOrders)
        .innerJoin(customers, eq(customers.id, serviceOrders.customerId))
        .innerJoin(equipment, eq(equipment.id, serviceOrders.equipmentId))
        .where(where)
        .get()?.n ?? 0;
    return { items, total };
  }

  async update(id: string, expectedVersion: number, patch: OrderPatch, meta: AuditMeta) {
    const values: Partial<typeof serviceOrders.$inferInsert> = {};
    for (const [k, v] of Object.entries(patch) as [keyof OrderPatch, unknown][]) {
      (values as Record<string, unknown>)[k] = v instanceof Date ? v.toISOString() : v;
    }
    const res = this.db
      .update(serviceOrders)
      .set({
        ...values,
        updatedAt: meta.at.toISOString(),
        updatedBy: meta.actorId,
        version: expectedVersion + 1,
      })
      .where(and(eq(serviceOrders.id, id), eq(serviceOrders.version, expectedVersion)))
      .run();
    if (res.changes === 0) return null;
    const saved = this.mapRecord(this.db.select().from(serviceOrders).where(eq(serviceOrders.id, id)).get()!);
    writeChange(this.db, 'service_orders', id, 'update', saved.version, saved, meta);
    return saved;
  }

  async setStockConsumedAt(id: string, at: Date | null, meta: AuditMeta) {
    this.db
      .update(serviceOrders)
      .set({ stockConsumedAt: at ? at.toISOString() : null })
      .where(eq(serviceOrders.id, id))
      .run();
    const saved = this.mapRecord(this.db.select().from(serviceOrders).where(eq(serviceOrders.id, id)).get()!);
    writeChange(this.db, 'service_orders', id, 'update', saved.version, saved, meta);
  }

  async listQuoteApproved() {
    return this.rows()
      .where(
        and(
          isNull(serviceOrders.deletedAt),
          eq(serviceOrders.quoteStatus, 'aprovado'),
          notInArray(serviceOrders.status, ['cancelada', 'recusada']),
        ),
      )
      .all()
      .map((r) => this.mapRow(r));
  }

  async listConcludedBetween(from: Date, to: Date) {
    return this.rows()
      .where(
        and(
          isNull(serviceOrders.deletedAt),
          // OS finalizada = entregue ao cliente (pedido do Scharlles), pela data da entrega;
          // Recusada com taxa de avaliação entra pela data em que foi recusada.
          or(
            and(
              eq(serviceOrders.status, 'entregue'),
              gte(serviceOrders.deliveredAt, from.toISOString()),
              lt(serviceOrders.deliveredAt, to.toISOString()),
            ),
            and(
              eq(serviceOrders.status, 'recusada'),
              sql`coalesce(${serviceOrders.evaluationFeeCents}, 0) > 0`,
              gte(serviceOrders.cancelledAt, from.toISOString()),
              lt(serviceOrders.cancelledAt, to.toISOString()),
            ),
          ),
        ),
      )
      .all()
      .map((r) => this.mapRow(r));
  }

  async countByStatus() {
    const rows = this.db
      .select({ status: serviceOrders.status, n: count() })
      .from(serviceOrders)
      .where(sql`${serviceOrders.deletedAt} is null`)
      .groupBy(serviceOrders.status)
      .all();
    return Object.fromEntries(rows.map((r) => [r.status, r.n])) as Partial<Record<OsStatusKey, number>>;
  }

  async insertEvent(e: OrderEventRecord) {
    this.db
      .insert(serviceOrderEvents)
      .values({
        id: e.id,
        orderId: e.orderId,
        at: e.at.toISOString(),
        userId: e.userId,
        userName: e.userName,
        kind: e.kind,
        fromStatus: e.fromStatus,
        toStatus: e.toStatus,
        summary: e.summary,
        beforeText: e.before,
        afterText: e.after,
        deviceId: e.deviceId,
      })
      .run();
    writeChange(
      this.db,
      'service_order_events',
      e.id,
      'insert',
      1,
      { ...e, at: e.at.toISOString() },
      { actorId: e.userId, deviceId: e.deviceId, at: e.at },
    );
  }

  async listEvents(orderId: string): Promise<OrderEventRecord[]> {
    return this.db
      .select()
      .from(serviceOrderEvents)
      .where(eq(serviceOrderEvents.orderId, orderId))
      .orderBy(desc(serviceOrderEvents.at), desc(serviceOrderEvents.id))
      .all()
      .map((r) => ({
        id: r.id,
        orderId: r.orderId,
        at: new Date(r.at),
        userId: r.userId,
        userName: r.userName,
        kind: r.kind as OrderEventRecord['kind'],
        fromStatus: r.fromStatus as OsStatusKey | null,
        toStatus: r.toStatus as OsStatusKey | null,
        summary: r.summary,
        before: r.beforeText,
        after: r.afterText,
        deviceId: r.deviceId,
      }));
  }

  async stats(q: { dayStart: Date; monthStart: Date; staleBefore: Date }) {
    const live = sql`${serviceOrders.deletedAt} is null`;
    const n = (where: SQL | undefined) => this.db.select({ n: count() }).from(serviceOrders).where(and(live, where)).get()?.n ?? 0;
    const avg = this.db
      .select({
        h: sql<number | null>`avg((julianday(${serviceOrders.concludedAt}) - julianday(${serviceOrders.enteredAt})) * 24)`,
      })
      .from(serviceOrders)
      .where(and(live, isNotNull(serviceOrders.concludedAt), gte(serviceOrders.concludedAt, q.monthStart.toISOString())))
      .get()?.h;
    return {
      enteredToday: n(gte(serviceOrders.enteredAt, q.dayStart.toISOString())),
      concludedMonth: n(gte(serviceOrders.concludedAt, q.monthStart.toISOString())),
      deliveredMonth: n(gte(serviceOrders.deliveredAt, q.monthStart.toISOString())),
      avgConclusionHours: avg == null ? null : Number(avg),
      staleOpen: n(and(inArray(serviceOrders.status, OPEN_STATUSES), lt(serviceOrders.statusChangedAt, q.staleBefore.toISOString()))),
    };
  }
}

export function createOrderRepositories(db: Db) {
  return { orders: new SqliteOrderRepository(db) };
}
