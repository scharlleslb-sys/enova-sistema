import { and, asc, count, desc, eq, gte, inArray, isNull, lt, ne, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { normalizeSearch, type SupplierInput } from '@enova/contracts';
import type { AuditMeta, StockMovementRecord, StockMovementRepository, SupplierRecord, SupplierRepository } from '@enova/core';
import type { Db } from './database';
import { writeChange } from './repositories';
import { products, serviceOrderItems, serviceOrders, stockMovements, suppliers } from './schema';

/*
 * Repositórios da Etapa 8 (estoque e fornecedores).
 */

const stamp = (meta: AuditMeta) => {
  const at = meta.at.toISOString();
  return { createdAt: at, updatedAt: at, createdBy: meta.actorId, updatedBy: meta.actorId, originDeviceId: meta.deviceId };
};

class SqliteSupplierRepository implements SupplierRepository {
  constructor(private readonly db: Db) {}

  private map(r: typeof suppliers.$inferSelect): SupplierRecord {
    return {
      id: r.id,
      name: r.name,
      document: r.document,
      contactName: r.contactName,
      phone: r.phone,
      whatsapp: r.whatsapp,
      email: r.email,
      notes: r.notes,
      active: r.active,
      version: r.version,
      createdAt: new Date(r.createdAt),
    };
  }

  async insert(r: Omit<SupplierRecord, 'version' | 'createdAt'>, meta: AuditMeta) {
    this.db
      .insert(suppliers)
      .values({ ...r, ...stamp(meta) })
      .run();
    const saved = (await this.findById(r.id))!;
    writeChange(this.db, 'suppliers', r.id, 'insert', 1, saved, meta);
    return saved;
  }

  async findById(id: string) {
    const r = this.db.select().from(suppliers).where(eq(suppliers.id, id)).get();
    return r ? this.map(r) : null;
  }

  async findByDocument(document: string, excludeId?: string) {
    const r = this.db
      .select()
      .from(suppliers)
      .where(and(eq(suppliers.document, document), isNull(suppliers.deletedAt), excludeId ? ne(suppliers.id, excludeId) : undefined))
      .get();
    return r ? this.map(r) : null;
  }

  async list(q: { query?: string; includeInactive: boolean }) {
    const rows = this.db
      .select()
      .from(suppliers)
      .where(and(isNull(suppliers.deletedAt), q.includeInactive ? undefined : eq(suppliers.active, true)))
      .orderBy(asc(suppliers.name))
      .all()
      .map((r) => this.map(r));
    const text = normalizeSearch(q.query);
    if (!text) return rows;
    return rows.filter((r) => normalizeSearch([r.name, r.contactName, r.document, r.phone].filter(Boolean).join(' ')).includes(text));
  }

  async update(id: string, expectedVersion: number, data: SupplierInput, meta: AuditMeta) {
    const res = this.db
      .update(suppliers)
      .set({ ...data, updatedAt: meta.at.toISOString(), updatedBy: meta.actorId, version: expectedVersion + 1 })
      .where(and(eq(suppliers.id, id), eq(suppliers.version, expectedVersion)))
      .run();
    if (res.changes === 0) return null;
    const saved = (await this.findById(id))!;
    writeChange(this.db, 'suppliers', id, 'update', saved.version, saved, meta);
    return saved;
  }
}

class SqliteStockMovementRepository implements StockMovementRepository {
  constructor(private readonly db: Db) {}

  private select() {
    return this.db
      .select({ m: stockMovements, supplierName: suppliers.name, orderNumber: serviceOrders.number })
      .from(stockMovements)
      .leftJoin(suppliers, eq(suppliers.id, stockMovements.supplierId))
      .leftJoin(serviceOrders, eq(serviceOrders.id, stockMovements.orderId));
  }

  private map(r: { m: typeof stockMovements.$inferSelect; supplierName: string | null; orderNumber: number | null }): StockMovementRecord {
    const m = r.m;
    return {
      id: m.id,
      productId: m.productId,
      productName: m.productName,
      kind: m.kind,
      quantity: m.quantity,
      balanceAfter: m.balanceAfter,
      unitCostCents: m.unitCostCents,
      reason: m.reason,
      requestId: m.requestId,
      supplierId: m.supplierId,
      supplierName: r.supplierName,
      orderId: m.orderId,
      orderNumber: r.orderNumber,
      orderItemId: m.orderItemId,
      purchaseId: m.purchaseId,
      occurredAt: new Date(m.occurredAt),
      userName: m.userName,
    };
  }

  async insert(r: Omit<StockMovementRecord, 'supplierName' | 'orderNumber'>, meta: AuditMeta) {
    this.db
      .insert(stockMovements)
      .values({ ...r, occurredAt: r.occurredAt.toISOString(), ...stamp(meta) })
      .run();
    const saved = this.map(this.select().where(eq(stockMovements.id, r.id)).get()!);
    writeChange(this.db, 'stock_movements', r.id, 'insert', 1, saved, meta);
    return saved;
  }

  async findByRequestId(requestId: string) {
    const r = this.select().where(eq(stockMovements.requestId, requestId)).get();
    return r ? this.map(r) : null;
  }

  async list(q: { productId?: string; kind?: StockMovementRecord['kind']; from?: Date; to?: Date; limit: number; offset: number }) {
    const conds: (SQL | undefined)[] = [
      q.productId ? eq(stockMovements.productId, q.productId) : undefined,
      q.kind ? eq(stockMovements.kind, q.kind) : undefined,
      q.from ? gte(stockMovements.occurredAt, q.from.toISOString()) : undefined,
      q.to ? lt(stockMovements.occurredAt, q.to.toISOString()) : undefined,
    ];
    const where = and(...conds);
    const items = this.select()
      .where(where)
      .orderBy(desc(stockMovements.occurredAt), desc(stockMovements.createdAt))
      .limit(q.limit)
      .offset(q.offset)
      .all()
      .map((r) => this.map(r));
    const total = this.db.select({ n: count() }).from(stockMovements).where(where).get()?.n ?? 0;
    return { items, total };
  }

  async consumedByOrder(orderId: string) {
    return this.db
      .select({
        orderItemId: stockMovements.orderItemId,
        productId: stockMovements.productId,
        productName: stockMovements.productName,
        qty: sql<number>`-sum(${stockMovements.quantity})`,
      })
      .from(stockMovements)
      .where(and(eq(stockMovements.orderId, orderId), inArray(stockMovements.kind, ['uso_os', 'devolucao_os'])))
      .groupBy(stockMovements.orderItemId, stockMovements.productId, stockMovements.productName)
      .all()
      .map((r) => ({ orderItemId: r.orderItemId!, productId: r.productId, productName: r.productName, qty: Number(r.qty) }));
  }

  async partsCostByOrder(orderId: string) {
    const r = this.db
      .select({
        cost: sql<number>`coalesce(sum(-${stockMovements.quantity} * coalesce(${stockMovements.unitCostCents}, ${products.costCents}, 0)), 0)`,
        n: count(),
      })
      .from(stockMovements)
      .innerJoin(products, eq(products.id, stockMovements.productId))
      .where(and(eq(stockMovements.orderId, orderId), inArray(stockMovements.kind, ['uso_os', 'devolucao_os'])))
      .get();
    return { costCents: Number(r?.cost ?? 0), movements: Number(r?.n ?? 0) };
  }

  async reservedByProduct(productIds: string[]) {
    if (!productIds.length) return {};
    const rows = this.db
      .select({ productId: serviceOrderItems.productId, qty: sql<number>`sum(${serviceOrderItems.quantity})` })
      .from(serviceOrderItems)
      .innerJoin(serviceOrders, eq(serviceOrders.id, serviceOrderItems.orderId))
      .where(
        and(
          isNull(serviceOrderItems.deletedAt),
          inArray(serviceOrderItems.productId, productIds),
          isNull(serviceOrders.stockConsumedAt),
          notInArray(serviceOrders.status, ['entregue', 'recusada', 'cancelada']),
          or(isNull(serviceOrders.quoteStatus), ne(serviceOrders.quoteStatus, 'recusado')),
        ),
      )
      .groupBy(serviceOrderItems.productId)
      .all();
    return Object.fromEntries(rows.map((r) => [r.productId!, Number(r.qty)]));
  }
}

export function createStockRepositories(db: Db) {
  return {
    suppliers: new SqliteSupplierRepository(db),
    stockMovements: new SqliteStockMovementRepository(db),
  };
}
