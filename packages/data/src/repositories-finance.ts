import { and, asc, desc, eq, gte, inArray, isNull, lt, ne, sql, type SQL } from 'drizzle-orm';
import { normalizeSearch } from '@enova/contracts';
import type { AuditMeta, BillData, BillRecord, BillRepository, PurchaseItemRecord, PurchaseRecord, PurchaseRepository } from '@enova/core';
import type { Db } from './database';
import { writeChange } from './repositories';
import { customers, financeBills, purchaseItems, purchases, sequences, suppliers } from './schema';

/*
 * Repositórios da Etapa 8 (financeiro): contas a pagar/receber e compras.
 */

const stamp = (meta: AuditMeta) => {
  const at = meta.at.toISOString();
  return { createdAt: at, updatedAt: at, createdBy: meta.actorId, updatedBy: meta.actorId, originDeviceId: meta.deviceId };
};
const toDate = (s: string | null) => (s ? new Date(s) : null);

/** Próximo número de uma sequência, sem repetir números já usados na tabela. */
function next(db: Db, name: string, currentMax: number) {
  const cur = db.select().from(sequences).where(eq(sequences.name, name)).get();
  const value = Math.max(cur?.lastValue ?? 0, currentMax) + 1;
  if (cur) db.update(sequences).set({ lastValue: value }).where(eq(sequences.name, name)).run();
  else db.insert(sequences).values({ name, lastValue: value }).run();
  return value;
}

class SqliteBillRepository implements BillRepository {
  constructor(private readonly db: Db) {}

  private select() {
    return this.db
      .select({ b: financeBills, supplierName: suppliers.name, customerName: customers.name, purchaseNumber: purchases.number })
      .from(financeBills)
      .leftJoin(suppliers, eq(suppliers.id, financeBills.supplierId))
      .leftJoin(customers, eq(customers.id, financeBills.customerId))
      .leftJoin(purchases, eq(purchases.id, financeBills.purchaseId));
  }

  private map(r: {
    b: typeof financeBills.$inferSelect;
    supplierName: string | null;
    customerName: string | null;
    purchaseNumber: number | null;
  }): BillRecord {
    const b = r.b;
    return {
      id: b.id,
      number: b.number,
      kind: b.kind,
      description: b.description,
      category: b.category,
      supplierId: b.supplierId,
      supplierName: r.supplierName,
      customerId: b.customerId,
      customerName: r.customerName,
      purchaseId: b.purchaseId,
      purchaseNumber: r.purchaseNumber,
      amountCents: b.amountCents,
      dueDate: b.dueDate,
      status: b.status,
      paidAt: toDate(b.paidAt),
      paidVia: b.paidVia,
      paidMethodId: b.paidMethodId,
      paidMethodKind: b.paidMethodKind,
      paidMethodName: b.paidMethodName,
      paidByName: b.paidByName,
      cashMovementId: b.cashMovementId,
      cancelledAt: toDate(b.cancelledAt),
      cancelledByName: b.cancelledByName,
      cancelReason: b.cancelReason,
      notes: b.notes,
      requestId: b.requestId,
      createdAt: new Date(b.createdAt),
      version: b.version,
    };
  }

  async nextNumber() {
    const max =
      this.db
        .select({ m: sql<number>`coalesce(max(${financeBills.number}), 0)` })
        .from(financeBills)
        .get()?.m ?? 0;
    return next(this.db, 'conta', Number(max));
  }

  async insert(r: BillData & { id: string; number: number; purchaseId: string | null; requestId: string | null }, meta: AuditMeta) {
    this.db
      .insert(financeBills)
      .values({ ...r, ...stamp(meta) })
      .run();
    const saved = (await this.findById(r.id))!;
    writeChange(this.db, 'finance_bills', r.id, 'insert', 1, saved, meta);
    return saved;
  }

  async findById(id: string) {
    const r = this.select().where(eq(financeBills.id, id)).get();
    return r ? this.map(r) : null;
  }

  async findByIds(ids: string[]) {
    if (!ids.length) return [];
    return this.select()
      .where(inArray(financeBills.id, ids))
      .all()
      .map((r) => this.map(r));
  }

  async findByRequestId(requestId: string) {
    const r = this.select().where(eq(financeBills.requestId, requestId)).get();
    return r ? this.map(r) : null;
  }

  async list(q: Parameters<BillRepository['list']>[0]) {
    const conds: (SQL | undefined)[] = [isNull(financeBills.deletedAt), q.kind ? eq(financeBills.kind, q.kind) : undefined];
    if (q.status === 'aberto') conds.push(eq(financeBills.status, 'aberto'));
    else if (q.status === 'vencido') conds.push(eq(financeBills.status, 'aberto'), lt(financeBills.dueDate, q.today));
    else if (q.status !== 'todos') conds.push(eq(financeBills.status, q.status));
    const where = and(...conds);
    const open = q.status === 'aberto' || q.status === 'vencido';
    let rows = this.select()
      .where(where)
      .orderBy(open ? asc(financeBills.dueDate) : desc(financeBills.number))
      .all()
      .map((r) => this.map(r));
    const text = normalizeSearch(q.query);
    if (text)
      rows = rows.filter((b) =>
        normalizeSearch([b.description, b.supplierName, b.customerName, String(b.number)].filter(Boolean).join(' ')).includes(text),
      );
    return {
      items: rows.slice(q.offset, q.offset + q.limit),
      total: rows.length,
      totalCents: rows.reduce((a, b) => a + b.amountCents, 0),
    };
  }

  private async saveUpdate(id: string, expectedVersion: number, set: Partial<typeof financeBills.$inferInsert>, meta: AuditMeta) {
    const res = this.db
      .update(financeBills)
      .set({ ...set, updatedAt: meta.at.toISOString(), updatedBy: meta.actorId, version: expectedVersion + 1 })
      .where(and(eq(financeBills.id, id), eq(financeBills.version, expectedVersion)))
      .run();
    if (res.changes === 0) return null;
    const saved = (await this.findById(id))!;
    writeChange(this.db, 'finance_bills', id, 'update', saved.version, saved, meta);
    return saved;
  }

  async update(id: string, expectedVersion: number, data: BillData, meta: AuditMeta) {
    return this.saveUpdate(id, expectedVersion, data, meta);
  }

  async markPaid(id: string, expectedVersion: number, p: Parameters<BillRepository['markPaid']>[2], meta: AuditMeta) {
    return this.saveUpdate(
      id,
      expectedVersion,
      {
        status: 'pago',
        paidAt: p.paidAt.toISOString(),
        paidVia: p.via,
        paidMethodId: p.methodId,
        paidMethodKind: p.methodKind,
        paidMethodName: p.methodName,
        paidByName: p.byName,
        cashMovementId: p.cashMovementId,
      },
      meta,
    );
  }

  async reopen(id: string, meta: AuditMeta) {
    const cur = await this.findById(id);
    if (!cur) return;
    await this.saveUpdate(
      id,
      cur.version,
      {
        status: 'aberto',
        paidAt: null,
        paidVia: null,
        paidMethodId: null,
        paidMethodKind: null,
        paidMethodName: null,
        paidByName: null,
        cashMovementId: null,
      },
      meta,
    );
  }

  async cancel(id: string, expectedVersion: number, reason: string, byName: string | null, meta: AuditMeta) {
    return this.saveUpdate(
      id,
      expectedVersion,
      { status: 'cancelado', cancelledAt: meta.at.toISOString(), cancelledByName: byName, cancelReason: reason },
      meta,
    );
  }

  async listPaidOutsideCashBetween(from: Date, to: Date) {
    return this.select()
      .where(
        and(
          eq(financeBills.status, 'pago'),
          eq(financeBills.paidVia, 'conta'),
          gte(financeBills.paidAt, from.toISOString()),
          lt(financeBills.paidAt, to.toISOString()),
        ),
      )
      .orderBy(asc(financeBills.paidAt))
      .all()
      .map((r) => this.map(r));
  }
}

class SqlitePurchaseRepository implements PurchaseRepository {
  constructor(private readonly db: Db) {}

  private map(r: typeof purchases.$inferSelect): PurchaseRecord {
    return {
      id: r.id,
      number: r.number,
      supplierId: r.supplierId,
      supplierName: r.supplierName,
      invoiceNumber: r.invoiceNumber,
      purchasedOn: r.purchasedOn,
      totalCents: r.totalCents,
      billId: r.billId,
      status: r.status,
      notes: r.notes,
      userName: r.userName,
      cancelledAt: toDate(r.cancelledAt),
      cancelledByName: r.cancelledByName,
      cancelReason: r.cancelReason,
      requestId: r.requestId,
      createdAt: new Date(r.createdAt),
      version: r.version,
    };
  }

  async nextNumber() {
    const max =
      this.db
        .select({ m: sql<number>`coalesce(max(${purchases.number}), 0)` })
        .from(purchases)
        .get()?.m ?? 0;
    return next(this.db, 'compra', Number(max));
  }

  async insert(r: Parameters<PurchaseRepository['insert']>[0], items: PurchaseItemRecord[], meta: AuditMeta) {
    this.db
      .insert(purchases)
      .values({ ...r, ...stamp(meta) })
      .run();
    for (const i of items)
      this.db
        .insert(purchaseItems)
        .values({ ...i, purchaseId: r.id, ...stamp(meta) })
        .run();
    const saved = (await this.findById(r.id))!;
    writeChange(this.db, 'purchases', r.id, 'insert', 1, { ...saved, items }, meta);
    return saved;
  }

  async findById(id: string) {
    const r = this.db.select().from(purchases).where(eq(purchases.id, id)).get();
    return r ? this.map(r) : null;
  }

  async findByRequestId(requestId: string) {
    const r = this.db.select().from(purchases).where(eq(purchases.requestId, requestId)).get();
    return r ? this.map(r) : null;
  }

  async listItems(purchaseId: string) {
    return this.db
      .select()
      .from(purchaseItems)
      .where(eq(purchaseItems.purchaseId, purchaseId))
      .orderBy(asc(purchaseItems.createdAt), asc(purchaseItems.productName))
      .all()
      .map((i) => ({
        id: i.id,
        productId: i.productId,
        productName: i.productName,
        quantity: i.quantity,
        unitCostCents: i.unitCostCents,
        totalCents: i.totalCents,
      }));
  }

  async list(q: Parameters<PurchaseRepository['list']>[0]) {
    const where = and(isNull(purchases.deletedAt), q.status === 'todas' ? undefined : eq(purchases.status, q.status));
    let rows = this.db
      .select()
      .from(purchases)
      .where(where)
      .orderBy(desc(purchases.number))
      .all()
      .map((r) => this.map(r));
    const text = normalizeSearch(q.query);
    if (text)
      rows = rows.filter((p) =>
        normalizeSearch([p.supplierName, p.invoiceNumber, String(p.number)].filter(Boolean).join(' ')).includes(text),
      );
    return { items: rows.slice(q.offset, q.offset + q.limit), total: rows.length };
  }

  async setBill(id: string, billId: string, meta: AuditMeta) {
    this.db.update(purchases).set({ billId, updatedAt: meta.at.toISOString(), updatedBy: meta.actorId }).where(eq(purchases.id, id)).run();
  }

  async cancel(id: string, expectedVersion: number, reason: string, byName: string | null, meta: AuditMeta) {
    const res = this.db
      .update(purchases)
      .set({
        status: 'cancelada',
        cancelledAt: meta.at.toISOString(),
        cancelledByName: byName,
        cancelReason: reason,
        updatedAt: meta.at.toISOString(),
        updatedBy: meta.actorId,
        version: expectedVersion + 1,
      })
      .where(and(eq(purchases.id, id), eq(purchases.version, expectedVersion), ne(purchases.status, 'cancelada')))
      .run();
    if (res.changes === 0) return null;
    const saved = (await this.findById(id))!;
    writeChange(this.db, 'purchases', id, 'update', saved.version, saved, meta);
    return saved;
  }
}

export function createFinanceRepositories(db: Db) {
  return { bills: new SqliteBillRepository(db), purchases: new SqlitePurchaseRepository(db) };
}
