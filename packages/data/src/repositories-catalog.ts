import { and, asc, count, eq, inArray, isNotNull, isNull, like, lte, ne, sql, type SQL } from 'drizzle-orm';
import { normalizeSearch, onlyDigits, type ItemKind, type ProductInput, type ServiceInput } from '@enova/contracts';
import type {
  AuditMeta,
  CatalogQuery,
  OrderItemPatch,
  OrderItemRecord,
  OrderItemRepository,
  ProductPhoto,
  ProductRecord,
  ProductRepository,
  ServiceRecord,
  ServiceRepository,
} from '@enova/core';
import type { Db } from './database';
import { writeChange } from './repositories';
import { products, serviceOrderItems, services, users } from './schema';

/*
 * Repositórios da Etapa 5 (serviços, produtos e itens da OS).
 * Toda gravação incrementa a versão e registra no change_log (futura sincronização).
 */

const stamp = (meta: AuditMeta) => {
  const at = meta.at.toISOString();
  return { createdAt: at, updatedAt: at, createdBy: meta.actorId, updatedBy: meta.actorId, originDeviceId: meta.deviceId };
};
const touch = (meta: AuditMeta) => ({ updatedAt: meta.at.toISOString(), updatedBy: meta.actorId });
const likeAny = (v: string) => `%${v.replace(/[%_]/g, '')}%`;
const searchOf = (...parts: (string | null | undefined)[]) => normalizeSearch(parts.filter(Boolean).join(' '));

// ---------------- Serviços ----------------

class SqliteServiceRepository implements ServiceRepository {
  constructor(private readonly db: Db) {}

  private map(r: typeof services.$inferSelect): ServiceRecord {
    return {
      id: r.id,
      name: r.name,
      category: r.category,
      description: r.description,
      priceCents: r.priceCents,
      estimatedMinutes: r.estimatedMinutes,
      warrantyDays: r.warrantyDays,
      notes: r.notes,
      active: r.active,
      version: r.version,
      createdAt: new Date(r.createdAt),
      updatedAt: new Date(r.updatedAt),
    };
  }

  private values(d: ServiceInput) {
    return { ...d, searchText: searchOf(d.name, d.category, d.description) };
  }

  private get(id: string) {
    return this.map(this.db.select().from(services).where(eq(services.id, id)).get()!);
  }

  async insert(r: Omit<ServiceRecord, 'version' | 'createdAt' | 'updatedAt'>, meta: AuditMeta) {
    const { id, ...data } = r;
    this.db
      .insert(services)
      .values({ id, ...this.values(data), ...stamp(meta) })
      .run();
    const saved = this.get(id);
    writeChange(this.db, 'services', id, 'insert', 1, saved, meta);
    return saved;
  }

  async findById(id: string) {
    const r = this.db
      .select()
      .from(services)
      .where(and(eq(services.id, id), isNull(services.deletedAt)))
      .get();
    return r ? this.map(r) : null;
  }

  async search(q: CatalogQuery) {
    const conds: (SQL | undefined)[] = [isNull(services.deletedAt)];
    if (q.status !== 'todos') conds.push(eq(services.active, q.status === 'ativos'));
    if (q.category) conds.push(eq(services.category, q.category));
    const text = normalizeSearch(q.query);
    if (text) conds.push(like(services.searchText, likeAny(text)));
    const where = and(...conds);
    const items = this.db
      .select()
      .from(services)
      .where(where)
      .orderBy(asc(services.name))
      .limit(q.limit)
      .offset(q.offset)
      .all()
      .map((r) => this.map(r));
    const total = this.db.select({ n: count() }).from(services).where(where).get()?.n ?? 0;
    return { items, total };
  }

  async update(id: string, expectedVersion: number, data: ServiceInput, meta: AuditMeta) {
    const res = this.db
      .update(services)
      .set({ ...this.values(data), ...touch(meta), version: expectedVersion + 1 })
      .where(and(eq(services.id, id), eq(services.version, expectedVersion), isNull(services.deletedAt)))
      .run();
    if (res.changes === 0) return null;
    const saved = this.get(id);
    writeChange(this.db, 'services', id, 'update', saved.version, saved, meta);
    return saved;
  }

  async softDelete(id: string, meta: AuditMeta) {
    const at = meta.at.toISOString();
    this.db
      .update(services)
      .set({ deletedAt: at, deletedBy: meta.actorId, ...touch(meta), version: sql`${services.version} + 1` })
      .where(eq(services.id, id))
      .run();
    const v = this.db.select({ v: services.version }).from(services).where(eq(services.id, id)).get()?.v ?? 0;
    writeChange(this.db, 'services', id, 'delete', v, { id, deletedAt: at }, meta);
  }

  async categories() {
    return this.db
      .selectDistinct({ c: services.category })
      .from(services)
      .where(and(isNull(services.deletedAt), isNotNull(services.category)))
      .orderBy(asc(services.category))
      .all()
      .map((r) => r.c!);
  }
}

// ---------------- Produtos ----------------

class SqliteProductRepository implements ProductRepository {
  constructor(private readonly db: Db) {}

  private map(r: typeof products.$inferSelect): ProductRecord {
    return {
      id: r.id,
      name: r.name,
      category: r.category,
      brand: r.brand,
      model: r.model,
      specs: r.specs,
      internalCode: r.internalCode,
      barcode: r.barcode,
      costCents: r.costCents,
      priceCents: r.priceCents,
      stockQty: r.stockQty,
      minStock: r.minStock,
      supplier: r.supplier,
      supplierId: r.supplierId,
      warrantyDays: r.warrantyDays,
      active: r.active,
      photoPath: r.photoPath,
      photoThumbPath: r.photoThumbPath,
      photoMime: r.photoMime,
      version: r.version,
      createdAt: new Date(r.createdAt),
      updatedAt: new Date(r.updatedAt),
    };
  }

  private search_(d: Pick<ProductInput, 'name' | 'category' | 'brand' | 'model' | 'internalCode' | 'barcode' | 'supplier'>) {
    return searchOf(d.name, d.category, d.brand, d.model, d.internalCode, d.barcode, d.supplier);
  }

  private get(id: string) {
    return this.map(this.db.select().from(products).where(eq(products.id, id)).get()!);
  }

  async insert(r: Omit<ProductRecord, 'version' | 'createdAt' | 'updatedAt'>, meta: AuditMeta) {
    this.db
      .insert(products)
      .values({ ...r, searchText: this.search_(r), ...stamp(meta) })
      .run();
    const saved = this.get(r.id);
    writeChange(this.db, 'products', r.id, 'insert', 1, saved, meta);
    return saved;
  }

  async findById(id: string) {
    const r = this.db
      .select()
      .from(products)
      .where(and(eq(products.id, id), isNull(products.deletedAt)))
      .get();
    return r ? this.map(r) : null;
  }

  async findByCode(field: 'internalCode' | 'barcode', value: string, excludeId?: string) {
    const col = field === 'internalCode' ? products.internalCode : products.barcode;
    const r = this.db
      .select()
      .from(products)
      .where(and(eq(col, value), isNull(products.deletedAt), excludeId ? ne(products.id, excludeId) : undefined))
      .get();
    return r ? this.map(r) : null;
  }

  async search(q: CatalogQuery) {
    const conds: (SQL | undefined)[] = [isNull(products.deletedAt)];
    if (q.status !== 'todos') conds.push(eq(products.active, q.status === 'ativos'));
    if (q.category) conds.push(eq(products.category, q.category));
    if (q.lowStockOnly) conds.push(sql`${products.minStock} > 0`, lte(products.stockQty, products.minStock));
    if (q.negativeOnly) conds.push(sql`${products.stockQty} < 0`);
    const text = normalizeSearch(q.query);
    if (text) {
      const d = onlyDigits(q.query);
      conds.push(
        d.length >= 6 && d === (q.query ?? '').trim()
          ? sql`(${like(products.searchText, likeAny(text))} or ${eq(products.barcode, d)})`
          : like(products.searchText, likeAny(text)),
      );
    }
    const where = and(...conds);
    const items = this.db
      .select()
      .from(products)
      .where(where)
      .orderBy(asc(products.name))
      .limit(q.limit)
      .offset(q.offset)
      .all()
      .map((r) => this.map(r));
    const total = this.db.select({ n: count() }).from(products).where(where).get()?.n ?? 0;
    return { items, total };
  }

  async update(id: string, expectedVersion: number, patch: Partial<ProductInput & ProductPhoto>, meta: AuditMeta) {
    const cur = await this.findById(id);
    if (!cur) return null;
    const merged = { ...cur, ...patch };
    const res = this.db
      .update(products)
      .set({ ...patch, searchText: this.search_(merged), ...touch(meta), version: expectedVersion + 1 })
      .where(and(eq(products.id, id), eq(products.version, expectedVersion), isNull(products.deletedAt)))
      .run();
    if (res.changes === 0) return null;
    const saved = this.get(id);
    writeChange(this.db, 'products', id, 'update', saved.version, saved, meta);
    return saved;
  }

  async softDelete(id: string, meta: AuditMeta) {
    const at = meta.at.toISOString();
    this.db
      .update(products)
      .set({ deletedAt: at, deletedBy: meta.actorId, ...touch(meta), version: sql`${products.version} + 1` })
      .where(eq(products.id, id))
      .run();
    const v = this.db.select({ v: products.version }).from(products).where(eq(products.id, id)).get()?.v ?? 0;
    writeChange(this.db, 'products', id, 'delete', v, { id, deletedAt: at }, meta);
  }

  async categories() {
    return this.db
      .selectDistinct({ c: products.category })
      .from(products)
      .where(and(isNull(products.deletedAt), isNotNull(products.category)))
      .orderBy(asc(products.category))
      .all()
      .map((r) => r.c!);
  }

  async applyStock(id: string, delta: number, newCostCents: number | null | undefined, meta: AuditMeta) {
    this.db
      .update(products)
      .set({
        stockQty: sql`${products.stockQty} + ${delta}`,
        ...(newCostCents !== undefined ? { costCents: newCostCents } : {}),
        ...touch(meta),
        version: sql`${products.version} + 1`,
      })
      .where(eq(products.id, id))
      .run();
    const saved = (await this.findById(id))!;
    writeChange(this.db, 'products', id, 'update', saved.version, saved, meta);
    return saved.stockQty;
  }

  async countNegativeStock() {
    return (
      this.db
        .select({ n: count() })
        .from(products)
        .where(and(isNull(products.deletedAt), sql`${products.stockQty} < 0`))
        .get()?.n ?? 0
    );
  }

  async stockValueCents() {
    return Number(
      this.db
        .select({
          v: sql<number>`coalesce(sum(case when ${products.stockQty} > 0 then ${products.stockQty} * coalesce(${products.costCents}, 0) else 0 end), 0)`,
        })
        .from(products)
        .where(isNull(products.deletedAt))
        .get()?.v ?? 0,
    );
  }

  async countLowStock() {
    return (
      this.db
        .select({ n: count() })
        .from(products)
        .where(
          and(
            isNull(products.deletedAt),
            eq(products.active, true),
            sql`${products.minStock} > 0`,
            lte(products.stockQty, products.minStock),
          ),
        )
        .get()?.n ?? 0
    );
  }
}

// ---------------- Itens da OS ----------------

class SqliteOrderItemRepository implements OrderItemRepository {
  constructor(private readonly db: Db) {}

  private map(r: typeof serviceOrderItems.$inferSelect, createdByName: string | null): OrderItemRecord {
    return {
      id: r.id,
      orderId: r.orderId,
      kind: r.kind,
      catalogId: (r.kind === 'servico' ? r.serviceId : r.productId)!,
      name: r.name,
      category: r.category,
      detail: r.detail,
      warrantyDays: r.warrantyDays,
      catalogPriceCents: r.catalogPriceCents,
      quantity: r.quantity,
      unitPriceCents: r.unitPriceCents,
      discountType: r.discountType,
      discountValue: r.discountValue,
      grossCents: r.grossCents,
      discountCents: r.discountCents,
      totalCents: r.totalCents,
      notes: r.notes,
      usage: r.usage,
      serialNumber: r.serialNumber,
      unitCostCents: r.unitCostCents,
      version: r.version,
      createdAt: new Date(r.createdAt),
      createdBy: r.createdBy,
      createdByName,
    };
  }

  private rows() {
    return this.db
      .select({ i: serviceOrderItems, by: users.name })
      .from(serviceOrderItems)
      .leftJoin(users, eq(users.id, serviceOrderItems.createdBy));
  }

  async insert(r: Omit<OrderItemRecord, 'version' | 'createdAt' | 'createdBy' | 'createdByName'>, meta: AuditMeta) {
    const { catalogId, ...rest } = r;
    this.db
      .insert(serviceOrderItems)
      .values({
        ...rest,
        serviceId: r.kind === 'servico' ? catalogId : null,
        productId: r.kind === 'produto' ? catalogId : null,
        ...stamp(meta),
      })
      .run();
    const saved = (await this.findById(r.id))!;
    writeChange(this.db, 'service_order_items', r.id, 'insert', 1, saved, meta);
    return saved;
  }

  async findById(id: string) {
    const r = this.rows()
      .where(and(eq(serviceOrderItems.id, id), isNull(serviceOrderItems.deletedAt)))
      .get();
    return r ? this.map(r.i, r.by) : null;
  }

  async listByOrder(orderId: string) {
    return this.rows()
      .where(and(eq(serviceOrderItems.orderId, orderId), isNull(serviceOrderItems.deletedAt)))
      .orderBy(asc(serviceOrderItems.createdAt), asc(serviceOrderItems.id))
      .all()
      .map((r) => this.map(r.i, r.by));
  }

  async update(id: string, expectedVersion: number, patch: OrderItemPatch, meta: AuditMeta) {
    const res = this.db
      .update(serviceOrderItems)
      .set({ ...patch, ...touch(meta), version: expectedVersion + 1 })
      .where(and(eq(serviceOrderItems.id, id), eq(serviceOrderItems.version, expectedVersion), isNull(serviceOrderItems.deletedAt)))
      .run();
    if (res.changes === 0) return null;
    const saved = (await this.findById(id))!;
    writeChange(this.db, 'service_order_items', id, 'update', saved.version, saved, meta);
    return saved;
  }

  async softDelete(id: string, meta: AuditMeta) {
    const at = meta.at.toISOString();
    this.db
      .update(serviceOrderItems)
      .set({ deletedAt: at, deletedBy: meta.actorId, ...touch(meta), version: sql`${serviceOrderItems.version} + 1` })
      .where(eq(serviceOrderItems.id, id))
      .run();
    const v = this.db.select({ v: serviceOrderItems.version }).from(serviceOrderItems).where(eq(serviceOrderItems.id, id)).get()?.v ?? 0;
    writeChange(this.db, 'service_order_items', id, 'delete', v, { id, deletedAt: at }, meta);
  }

  async usageCounts(kind: ItemKind, catalogIds: string[]) {
    if (!catalogIds.length) return {};
    const col = kind === 'servico' ? serviceOrderItems.serviceId : serviceOrderItems.productId;
    const rows = this.db
      .select({ id: col, n: count() })
      .from(serviceOrderItems)
      .where(and(inArray(col, catalogIds), isNull(serviceOrderItems.deletedAt)))
      .groupBy(col)
      .all();
    return Object.fromEntries(rows.map((r) => [r.id!, r.n]));
  }
}

export function createCatalogRepositories(db: Db) {
  return {
    services: new SqliteServiceRepository(db),
    products: new SqliteProductRepository(db),
    orderItems: new SqliteOrderItemRepository(db),
  };
}
