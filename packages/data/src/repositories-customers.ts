import { and, asc, count, desc, eq, inArray, isNull, like, ne, or, sql, type SQL } from 'drizzle-orm';
import { normalizeSearch, onlyDigits, type CustomerInput, type EquipmentInput, type PhotoCategory } from '@enova/contracts';
import type {
  AuditMeta,
  CustomerRecord,
  CustomerRepository,
  EquipmentRecord,
  EquipmentRepository,
  InspectionRecord,
  InspectionRepository,
  PhotoRecord,
  PhotoRepository,
} from '@enova/core';
import type { Db } from './database';
import { writeChange } from './repositories';
import { customers, equipment, photos, users, visualInspections } from './schema';

/*
 * Repositórios da Etapa 3 (clientes, equipamentos, avaliação visual e fotografias).
 * Toda gravação incrementa a versão e registra no change_log (futura sincronização).
 */

const stamp = (meta: AuditMeta) => {
  const at = meta.at.toISOString();
  return { createdAt: at, updatedAt: at, createdBy: meta.actorId, updatedBy: meta.actorId, originDeviceId: meta.deviceId };
};
const touch = (meta: AuditMeta) => ({ updatedAt: meta.at.toISOString(), updatedBy: meta.actorId });
const likeAny = (v: string) => `%${v.replace(/[%_]/g, '')}%`;

// ---------------- Clientes ----------------

class SqliteCustomerRepository implements CustomerRepository {
  constructor(private readonly db: Db) {}

  private map(r: typeof customers.$inferSelect): CustomerRecord {
    return {
      id: r.id,
      kind: r.kind,
      name: r.name,
      document: r.document,
      phone: r.phone,
      whatsapp: r.whatsapp,
      email: r.email,
      cep: r.cep,
      street: r.street,
      number: r.number,
      complement: r.complement,
      district: r.district,
      city: r.city,
      state: r.state,
      notes: r.notes,
      createdAt: new Date(r.createdAt),
      updatedAt: new Date(r.updatedAt),
      version: r.version,
    };
  }

  private values(d: CustomerInput) {
    return { ...d, nameSearch: normalizeSearch(d.name) };
  }

  async findById(id: string) {
    const r = this.db
      .select()
      .from(customers)
      .where(and(eq(customers.id, id), isNull(customers.deletedAt)))
      .get();
    return r ? this.map(r) : null;
  }

  async search(q: { query?: string; limit: number; offset: number }) {
    const conds: (SQL | undefined)[] = [isNull(customers.deletedAt)];
    const text = normalizeSearch(q.query);
    if (text) {
      const d = onlyDigits(q.query);
      const alts: SQL[] = [like(customers.nameSearch, likeAny(text)), like(customers.email, likeAny(text))];
      if (d.length >= 3)
        alts.push(like(customers.document, likeAny(d)), like(customers.phone, likeAny(d)), like(customers.whatsapp, likeAny(d)));
      conds.push(or(...alts));
    }
    const where = and(...conds);
    const equipmentCount = sql<number>`(select count(*) from ${equipment} where ${equipment.customerId} = ${customers.id} and ${equipment.deletedAt} is null)`;
    const rows = this.db
      .select({ c: customers, equipmentCount })
      .from(customers)
      .where(where)
      .orderBy(asc(customers.nameSearch))
      .limit(q.limit)
      .offset(q.offset)
      .all();
    const total = this.db.select({ n: count() }).from(customers).where(where).get()?.n ?? 0;
    return { total, items: rows.map((r) => ({ ...this.map(r.c), equipmentCount: Number(r.equipmentCount) })) };
  }

  async findSimilar(q: { excludeId?: string; nameSearch?: string; document?: string | null; phones: string[]; email?: string | null }) {
    const alts: SQL[] = [];
    if (q.document) alts.push(eq(customers.document, q.document));
    if (q.phones.length) alts.push(inArray(customers.phone, q.phones), inArray(customers.whatsapp, q.phones));
    if (q.email) alts.push(eq(customers.email, q.email.toLowerCase()));
    if (q.nameSearch) alts.push(eq(customers.nameSearch, q.nameSearch));
    if (!alts.length) return [];
    const conds: (SQL | undefined)[] = [isNull(customers.deletedAt), or(...alts)];
    if (q.excludeId) conds.push(ne(customers.id, q.excludeId));
    return this.db
      .select()
      .from(customers)
      .where(and(...conds))
      .limit(20)
      .all()
      .map((r) => this.map(r));
  }

  async insert(id: string, data: CustomerInput, meta: AuditMeta) {
    this.db
      .insert(customers)
      .values({ id, ...this.values(data), ...stamp(meta) })
      .run();
    const saved = (await this.findById(id))!;
    writeChange(this.db, 'customers', id, 'insert', saved.version, data, meta);
    return saved;
  }

  async update(id: string, expectedVersion: number, data: CustomerInput, meta: AuditMeta) {
    const res = this.db
      .update(customers)
      .set({ ...this.values(data), ...touch(meta), version: expectedVersion + 1 })
      .where(and(eq(customers.id, id), eq(customers.version, expectedVersion), isNull(customers.deletedAt)))
      .run();
    if (res.changes === 0) return null;
    const saved = (await this.findById(id))!;
    writeChange(this.db, 'customers', id, 'update', saved.version, data, meta);
    return saved;
  }

  async softDelete(id: string, meta: AuditMeta) {
    const at = meta.at.toISOString();
    this.db
      .update(customers)
      .set({ deletedAt: at, deletedBy: meta.actorId, ...touch(meta), version: sql`${customers.version} + 1` })
      .where(eq(customers.id, id))
      .run();
    const v = this.db.select({ v: customers.version }).from(customers).where(eq(customers.id, id)).get()?.v ?? 0;
    writeChange(this.db, 'customers', id, 'delete', v, { id, deletedAt: at }, meta);
  }

  async countEquipment(id: string) {
    return (
      this.db
        .select({ n: count() })
        .from(equipment)
        .where(and(eq(equipment.customerId, id), isNull(equipment.deletedAt)))
        .get()?.n ?? 0
    );
  }
}

// ---------------- Equipamentos ----------------

const equipmentSearchText = (d: EquipmentInput) => normalizeSearch([d.brand, d.model, d.serialNumber, d.tag].filter(Boolean).join(' '));

class SqliteEquipmentRepository implements EquipmentRepository {
  constructor(private readonly db: Db) {}

  private photoCount = sql<number>`(select count(*) from ${photos} where ${photos.equipmentId} = ${equipment.id} and ${photos.deletedAt} is null)`;

  private map(r: typeof equipment.$inferSelect, customerName: string, photoCount: number): EquipmentRecord {
    return {
      id: r.id,
      customerId: r.customerId,
      customerName,
      type: r.type,
      brand: r.brand,
      model: r.model,
      serialNumber: r.serialNumber,
      tag: r.tag,
      cpu: r.cpu,
      ram: r.ram,
      gpu: r.gpu,
      storage: r.storage,
      os: r.os,
      password: r.password,
      notes: r.notes,
      createdAt: new Date(r.createdAt),
      updatedAt: new Date(r.updatedAt),
      version: r.version,
      photoCount: Number(photoCount),
    };
  }

  async findById(id: string) {
    const r = this.db
      .select({ e: equipment, customerName: customers.name, photoCount: this.photoCount })
      .from(equipment)
      .innerJoin(customers, eq(customers.id, equipment.customerId))
      .where(and(eq(equipment.id, id), isNull(equipment.deletedAt)))
      .get();
    return r ? this.map(r.e, r.customerName, r.photoCount) : null;
  }

  async search(q: { query?: string; customerId?: string; type?: EquipmentInput['type']; limit: number; offset: number }) {
    const conds: (SQL | undefined)[] = [isNull(equipment.deletedAt)];
    if (q.customerId) conds.push(eq(equipment.customerId, q.customerId));
    if (q.type) conds.push(eq(equipment.type, q.type));
    const text = normalizeSearch(q.query);
    if (text) conds.push(or(like(equipment.searchText, likeAny(text)), like(customers.nameSearch, likeAny(text))));
    const where = and(...conds);
    const rows = this.db
      .select({ e: equipment, customerName: customers.name, photoCount: this.photoCount })
      .from(equipment)
      .innerJoin(customers, eq(customers.id, equipment.customerId))
      .where(where)
      .orderBy(desc(equipment.updatedAt))
      .limit(q.limit)
      .offset(q.offset)
      .all();
    const total =
      this.db.select({ n: count() }).from(equipment).innerJoin(customers, eq(customers.id, equipment.customerId)).where(where).get()?.n ??
      0;
    return { total, items: rows.map((r) => this.map(r.e, r.customerName, r.photoCount)) };
  }

  async insert(id: string, data: EquipmentInput, meta: AuditMeta) {
    this.db
      .insert(equipment)
      .values({ id, ...data, searchText: equipmentSearchText(data), ...stamp(meta) })
      .run();
    const saved = (await this.findById(id))!;
    writeChange(this.db, 'equipment', id, 'insert', saved.version, data, meta);
    return saved;
  }

  async update(id: string, expectedVersion: number, data: EquipmentInput, meta: AuditMeta) {
    const res = this.db
      .update(equipment)
      .set({ ...data, searchText: equipmentSearchText(data), ...touch(meta), version: expectedVersion + 1 })
      .where(and(eq(equipment.id, id), eq(equipment.version, expectedVersion), isNull(equipment.deletedAt)))
      .run();
    if (res.changes === 0) return null;
    const saved = (await this.findById(id))!;
    writeChange(this.db, 'equipment', id, 'update', saved.version, data, meta);
    return saved;
  }

  async softDelete(id: string, meta: AuditMeta) {
    const at = meta.at.toISOString();
    this.db
      .update(equipment)
      .set({ deletedAt: at, deletedBy: meta.actorId, ...touch(meta), version: sql`${equipment.version} + 1` })
      .where(eq(equipment.id, id))
      .run();
    const v = this.db.select({ v: equipment.version }).from(equipment).where(eq(equipment.id, id)).get()?.v ?? 0;
    writeChange(this.db, 'equipment', id, 'delete', v, { id, deletedAt: at }, meta);
  }

  async idsByCustomer(customerId: string) {
    return this.db
      .select({ id: equipment.id })
      .from(equipment)
      .where(eq(equipment.customerId, customerId))
      .all()
      .map((r) => r.id);
  }
}

// ---------------- Avaliação visual ----------------

class SqliteInspectionRepository implements InspectionRepository {
  constructor(private readonly db: Db) {}

  async insert(r: Omit<InspectionRecord, 'inspectedByName'>, meta: AuditMeta) {
    this.db
      .insert(visualInspections)
      .values({
        id: r.id,
        equipmentId: r.equipmentId,
        serviceOrderId: r.serviceOrderId,
        generalCondition: r.generalCondition,
        itemsJson: JSON.stringify(r.items),
        accessoriesJson: JSON.stringify(r.accessories),
        notes: r.notes,
        ...stamp(meta),
      })
      .run();
    writeChange(this.db, 'visual_inspections', r.id, 'insert', 1, { ...r, inspectedAt: r.inspectedAt.toISOString() }, meta);
  }

  async findByOrder(orderId: string): Promise<InspectionRecord | null> {
    return (await this.list(eq(visualInspections.serviceOrderId, orderId)))[0] ?? null;
  }

  async listByEquipment(equipmentId: string): Promise<InspectionRecord[]> {
    return this.list(eq(visualInspections.equipmentId, equipmentId));
  }

  private async list(cond: SQL): Promise<InspectionRecord[]> {
    return this.db
      .select({ i: visualInspections, userName: users.name })
      .from(visualInspections)
      .leftJoin(users, eq(users.id, visualInspections.createdBy))
      .where(and(cond, isNull(visualInspections.deletedAt)))
      .orderBy(desc(visualInspections.createdAt))
      .all()
      .map(({ i, userName }) => ({
        id: i.id,
        equipmentId: i.equipmentId,
        serviceOrderId: i.serviceOrderId,
        generalCondition: i.generalCondition,
        items: JSON.parse(i.itemsJson),
        accessories: JSON.parse(i.accessoriesJson),
        notes: i.notes,
        inspectedAt: new Date(i.createdAt),
        inspectedBy: i.createdBy,
        inspectedByName: userName,
      }));
  }
}

// ---------------- Fotografias ----------------

class SqlitePhotoRepository implements PhotoRepository {
  constructor(private readonly db: Db) {}

  private map(p: typeof photos.$inferSelect, userName: string | null): PhotoRecord {
    return {
      id: p.id,
      equipmentId: p.equipmentId,
      serviceOrderId: p.serviceOrderId,
      category: p.category,
      description: p.description,
      relativePath: p.relativePath,
      thumbPath: p.thumbPath,
      mimeType: p.mimeType,
      width: p.width,
      height: p.height,
      sizeBytes: p.sizeBytes,
      sha256: p.sha256,
      replacesId: p.replacesId,
      createdAt: new Date(p.createdAt),
      createdBy: p.createdBy,
      createdByName: userName,
      version: p.version,
    };
  }

  private select() {
    return this.db.select({ p: photos, userName: users.name }).from(photos).leftJoin(users, eq(users.id, photos.createdBy));
  }

  async findById(id: string) {
    const r = this.select()
      .where(and(eq(photos.id, id), isNull(photos.deletedAt)))
      .get();
    return r ? this.map(r.p, r.userName) : null;
  }

  async listByEquipment(equipmentId: string) {
    return this.select()
      .where(and(eq(photos.equipmentId, equipmentId), isNull(photos.deletedAt)))
      .orderBy(asc(photos.createdAt), asc(photos.id))
      .all()
      .map((r) => this.map(r.p, r.userName));
  }

  async listByOrder(orderId: string) {
    return this.select()
      .where(and(eq(photos.serviceOrderId, orderId), isNull(photos.deletedAt)))
      .orderBy(asc(photos.createdAt), asc(photos.id))
      .all()
      .map((r) => this.map(r.p, r.userName));
  }

  async insert(r: Omit<PhotoRecord, 'createdAt' | 'createdBy' | 'createdByName' | 'version'>, meta: AuditMeta) {
    this.db
      .insert(photos)
      .values({ ...r, ...stamp(meta) })
      .run();
    writeChange(this.db, 'photos', r.id, 'insert', 1, r, meta);
    return (await this.findById(r.id))!;
  }

  async update(id: string, patch: { category: PhotoCategory; description: string | null }, meta: AuditMeta) {
    this.db
      .update(photos)
      .set({ ...patch, ...touch(meta), version: sql`${photos.version} + 1` })
      .where(eq(photos.id, id))
      .run();
    const saved = (await this.findById(id))!;
    writeChange(this.db, 'photos', id, 'update', saved.version, patch, meta);
    return saved;
  }

  async softDelete(id: string, meta: AuditMeta) {
    const at = meta.at.toISOString();
    this.db
      .update(photos)
      .set({ deletedAt: at, deletedBy: meta.actorId, ...touch(meta), version: sql`${photos.version} + 1` })
      .where(eq(photos.id, id))
      .run();
    const v = this.db.select({ v: photos.version }).from(photos).where(eq(photos.id, id)).get()?.v ?? 0;
    writeChange(this.db, 'photos', id, 'delete', v, { id, deletedAt: at }, meta);
  }

  async softDeleteByEquipment(equipmentId: string, meta: AuditMeta) {
    const ids = this.db
      .select({ id: photos.id })
      .from(photos)
      .where(and(eq(photos.equipmentId, equipmentId), isNull(photos.deletedAt)))
      .all();
    for (const { id } of ids) await this.softDelete(id, meta);
    return ids.length;
  }
}

export function createCustomerRepositories(db: Db) {
  return {
    customers: new SqliteCustomerRepository(db),
    equipment: new SqliteEquipmentRepository(db),
    inspections: new SqliteInspectionRepository(db),
    photos: new SqlitePhotoRepository(db),
  };
}
