import { and, asc, count, desc, eq, gte, inArray, isNull, lt, lte, ne, sql, type SQL } from 'drizzle-orm';
import { normalizeSearch, type TechReportInput } from '@enova/contracts';
import type {
  AuditMeta,
  TechReportRecord,
  TechReportRepository,
  WarrantyClaimRecord,
  WarrantyData,
  WarrantyRecord,
  WarrantyRepository,
} from '@enova/core';
import type { Db } from './database';
import { writeChange } from './repositories';
import { customers, sequences, serviceOrders, technicalReports, warranties, warrantyClaims } from './schema';

/*
 * Repositórios da Etapa 9: laudos técnicos e garantias.
 */

const stamp = (meta: AuditMeta) => {
  const at = meta.at.toISOString();
  return { createdAt: at, updatedAt: at, createdBy: meta.actorId, updatedBy: meta.actorId, originDeviceId: meta.deviceId };
};
const toDate = (s: string | null) => (s ? new Date(s) : null);

function next(db: Db, name: string, currentMax: number) {
  const cur = db.select().from(sequences).where(eq(sequences.name, name)).get();
  const value = Math.max(cur?.lastValue ?? 0, currentMax) + 1;
  if (cur) db.update(sequences).set({ lastValue: value }).where(eq(sequences.name, name)).run();
  else db.insert(sequences).values({ name, lastValue: value }).run();
  return value;
}

const reportData = (d: TechReportInput) => ({
  customerId: d.customerId,
  equipmentId: d.equipmentId,
  orderId: d.orderId,
  configuration: d.configuration,
  reportedDefect: d.reportedDefect,
  diagnosis: d.diagnosis,
  testsPerformed: d.testsPerformed,
  results: d.results,
  defectiveComponents: d.defectiveComponents,
  recommendations: d.recommendations,
  opinion: d.opinion,
  photoIds: JSON.stringify(d.photoIds),
  technicianName: d.technicianName,
});

class SqliteTechReportRepository implements TechReportRepository {
  constructor(private readonly db: Db) {}

  private select() {
    return this.db
      .select({ r: technicalReports, customerName: customers.name, orderNumber: serviceOrders.number })
      .from(technicalReports)
      .innerJoin(customers, eq(customers.id, technicalReports.customerId))
      .leftJoin(serviceOrders, eq(serviceOrders.id, technicalReports.orderId));
  }

  private map(x: { r: typeof technicalReports.$inferSelect; customerName: string; orderNumber: number | null }): TechReportRecord {
    const r = x.r;
    return {
      id: r.id,
      number: r.number,
      status: r.status,
      customerId: r.customerId,
      customerName: x.customerName,
      equipmentId: r.equipmentId,
      orderId: r.orderId,
      orderNumber: x.orderNumber,
      configuration: r.configuration,
      reportedDefect: r.reportedDefect,
      diagnosis: r.diagnosis,
      testsPerformed: r.testsPerformed,
      results: r.results,
      defectiveComponents: r.defectiveComponents,
      recommendations: r.recommendations,
      opinion: r.opinion,
      photoIds: JSON.parse(r.photoIds) as string[],
      technicianName: r.technicianName,
      issuedAt: toDate(r.issuedAt),
      issuedByName: r.issuedByName,
      cancelledAt: toDate(r.cancelledAt),
      cancelledByName: r.cancelledByName,
      cancelReason: r.cancelReason,
      createdAt: new Date(r.createdAt),
      createdByName: r.createdByName,
      updatedAt: new Date(r.updatedAt),
      requestId: r.requestId,
      version: r.version,
    };
  }

  async nextNumber() {
    const max = this.db.select({ m: sql<number>`coalesce(max(${technicalReports.number}), 0)` }).from(technicalReports).get()?.m ?? 0;
    return next(this.db, 'laudo', Number(max));
  }

  async insert(r: Parameters<TechReportRepository['insert']>[0], meta: AuditMeta) {
    this.db
      .insert(technicalReports)
      .values({ id: r.id, number: r.number, createdByName: r.createdByName, requestId: r.requestId, ...reportData(r), ...stamp(meta) })
      .run();
    const saved = (await this.findById(r.id))!;
    writeChange(this.db, 'technical_reports', r.id, 'insert', 1, saved, meta);
    return saved;
  }

  async findById(id: string) {
    const r = this.select().where(eq(technicalReports.id, id)).get();
    return r ? this.map(r) : null;
  }

  async findByRequestId(requestId: string) {
    const r = this.select().where(eq(technicalReports.requestId, requestId)).get();
    return r ? this.map(r) : null;
  }

  async list(q: Parameters<TechReportRepository['list']>[0]) {
    const where = and(
      isNull(technicalReports.deletedAt),
      q.status === 'todos' ? undefined : eq(technicalReports.status, q.status),
      q.customerId ? eq(technicalReports.customerId, q.customerId) : undefined,
      q.equipmentId ? eq(technicalReports.equipmentId, q.equipmentId) : undefined,
      q.orderId ? eq(technicalReports.orderId, q.orderId) : undefined,
    );
    let rows = this.select()
      .where(where)
      .orderBy(desc(technicalReports.number))
      .all()
      .map((r) => this.map(r));
    const text = normalizeSearch(q.query);
    if (text)
      rows = rows.filter((r) =>
        normalizeSearch([String(r.number), r.customerName, r.reportedDefect, r.diagnosis, r.technicianName, r.orderNumber ? `os ${r.orderNumber}` : null].filter(Boolean).join(' ')).includes(
          text,
        ),
      );
    return { items: rows.slice(q.offset, q.offset + q.limit), total: rows.length };
  }

  private async save(id: string, expectedVersion: number, set: Partial<typeof technicalReports.$inferInsert>, meta: AuditMeta, extra?: SQL) {
    const res = this.db
      .update(technicalReports)
      .set({ ...set, updatedAt: meta.at.toISOString(), updatedBy: meta.actorId, version: expectedVersion + 1 })
      .where(and(eq(technicalReports.id, id), eq(technicalReports.version, expectedVersion), extra))
      .run();
    if (res.changes === 0) return null;
    const saved = (await this.findById(id))!;
    writeChange(this.db, 'technical_reports', id, 'update', saved.version, saved, meta);
    return saved;
  }

  async update(id: string, expectedVersion: number, data: TechReportInput, meta: AuditMeta) {
    return this.save(id, expectedVersion, reportData(data), meta, eq(technicalReports.status, 'rascunho'));
  }

  async issue(id: string, expectedVersion: number, byName: string | null, meta: AuditMeta) {
    return this.save(id, expectedVersion, { status: 'emitido', issuedAt: meta.at.toISOString(), issuedByName: byName }, meta, eq(technicalReports.status, 'rascunho'));
  }

  async cancel(id: string, expectedVersion: number, reason: string, byName: string | null, meta: AuditMeta) {
    return this.save(
      id,
      expectedVersion,
      { status: 'cancelado', cancelledAt: meta.at.toISOString(), cancelledByName: byName, cancelReason: reason },
      meta,
      ne(technicalReports.status, 'cancelado'),
    );
  }
}

class SqliteWarrantyRepository implements WarrantyRepository {
  constructor(private readonly db: Db) {}

  private openClaimsSql = sql<number>`(select count(*) from ${warrantyClaims} c where c.warranty_id = ${warranties.id} and c.status = 'aberta')`;

  private select() {
    return this.db
      .select({ w: warranties, customerName: customers.name, orderNumber: serviceOrders.number, openClaims: this.openClaimsSql })
      .from(warranties)
      .innerJoin(customers, eq(customers.id, warranties.customerId))
      .leftJoin(serviceOrders, eq(serviceOrders.id, warranties.orderId));
  }

  private map(x: { w: typeof warranties.$inferSelect; customerName: string; orderNumber: number | null; openClaims: number }): WarrantyRecord {
    const w = x.w;
    return {
      id: w.id,
      number: w.number,
      customerId: w.customerId,
      customerName: x.customerName,
      equipmentId: w.equipmentId,
      orderId: w.orderId,
      orderNumber: x.orderNumber,
      orderItemId: w.orderItemId,
      itemKind: w.itemKind,
      description: w.description,
      startDate: w.startDate,
      days: w.days,
      endDate: w.endDate,
      terms: w.terms,
      notes: w.notes,
      state: w.state,
      openClaims: Number(x.openClaims),
      closedAt: toDate(w.closedAt),
      closedByName: w.closedByName,
      closeReason: w.closeReason,
      requestId: w.requestId,
      createdAt: new Date(w.createdAt),
      version: w.version,
    };
  }

  private mapClaim(c: typeof warrantyClaims.$inferSelect): WarrantyClaimRecord {
    return {
      id: c.id,
      warrantyId: c.warrantyId,
      openedAt: new Date(c.openedAt),
      openedByName: c.openedByName,
      complaint: c.complaint,
      analysis: c.analysis,
      verdict: c.verdict,
      resolution: c.resolution,
      status: c.status,
      concludedAt: toDate(c.concludedAt),
      concludedByName: c.concludedByName,
    };
  }

  async nextNumber() {
    const max = this.db.select({ m: sql<number>`coalesce(max(${warranties.number}), 0)` }).from(warranties).get()?.m ?? 0;
    return next(this.db, 'garantia', Number(max));
  }

  async insert(r: Parameters<WarrantyRepository['insert']>[0], meta: AuditMeta) {
    this.db
      .insert(warranties)
      .values({ ...r, ...stamp(meta) })
      .run();
    const saved = (await this.findById(r.id))!;
    writeChange(this.db, 'warranties', r.id, 'insert', 1, saved, meta);
    return saved;
  }

  async findById(id: string) {
    const r = this.select().where(eq(warranties.id, id)).get();
    return r ? this.map(r) : null;
  }

  async findByRequestId(requestId: string) {
    const r = this.select().where(eq(warranties.requestId, requestId)).get();
    return r ? this.map(r) : null;
  }

  async existingItemIds(orderItemIds: string[]) {
    if (!orderItemIds.length) return [];
    return this.db
      .select({ id: warranties.orderItemId })
      .from(warranties)
      .where(inArray(warranties.orderItemId, orderItemIds))
      .all()
      .map((r) => r.id!);
  }

  async list(q: Parameters<WarrantyRepository['list']>[0]) {
    const conds: (SQL | undefined)[] = [
      isNull(warranties.deletedAt),
      q.customerId ? eq(warranties.customerId, q.customerId) : undefined,
      q.equipmentId ? eq(warranties.equipmentId, q.equipmentId) : undefined,
      q.orderId ? eq(warranties.orderId, q.orderId) : undefined,
    ];
    if (q.status === 'vigente') conds.push(eq(warranties.state, 'ativa'), gte(warranties.endDate, q.today));
    else if (q.status === 'vencendo') conds.push(eq(warranties.state, 'ativa'), gte(warranties.endDate, q.today), lte(warranties.endDate, q.alertUntil));
    else if (q.status === 'vencida') conds.push(eq(warranties.state, 'ativa'), lt(warranties.endDate, q.today));
    else if (q.status === 'em_analise') conds.push(eq(warranties.state, 'em_analise'));
    else if (q.status === 'encerrada') conds.push(eq(warranties.state, 'encerrada'));
    const vigenteFirst = q.status === 'vigente' || q.status === 'vencendo';
    let rows = this.select()
      .where(and(...conds))
      .orderBy(vigenteFirst ? asc(warranties.endDate) : desc(warranties.number))
      .all()
      .map((r) => this.map(r));
    const text = normalizeSearch(q.query);
    if (text)
      rows = rows.filter((w) =>
        normalizeSearch([String(w.number), w.customerName, w.description, w.orderNumber ? `os ${w.orderNumber}` : null].filter(Boolean).join(' ')).includes(text),
      );
    return { items: rows.slice(q.offset, q.offset + q.limit), total: rows.length };
  }

  async update(id: string, expectedVersion: number, data: WarrantyData, meta: AuditMeta) {
    const res = this.db
      .update(warranties)
      .set({ ...data, updatedAt: meta.at.toISOString(), updatedBy: meta.actorId, version: expectedVersion + 1 })
      .where(and(eq(warranties.id, id), eq(warranties.version, expectedVersion), ne(warranties.state, 'encerrada')))
      .run();
    if (res.changes === 0) return null;
    const saved = (await this.findById(id))!;
    writeChange(this.db, 'warranties', id, 'update', saved.version, saved, meta);
    return saved;
  }

  async setState(id: string, state: WarrantyRecord['state'], close: { reason: string; byName: string | null } | null, meta: AuditMeta) {
    this.db
      .update(warranties)
      .set({
        state,
        ...(close ? { closedAt: meta.at.toISOString(), closedByName: close.byName, closeReason: close.reason } : {}),
        updatedAt: meta.at.toISOString(),
        updatedBy: meta.actorId,
        version: sql`${warranties.version} + 1`,
      })
      .where(eq(warranties.id, id))
      .run();
    const saved = (await this.findById(id))!;
    writeChange(this.db, 'warranties', id, 'update', saved.version, saved, meta);
    return saved;
  }

  async countExpiring(today: string, until: string) {
    return (
      this.db
        .select({ n: count() })
        .from(warranties)
        .where(and(isNull(warranties.deletedAt), eq(warranties.state, 'ativa'), gte(warranties.endDate, today), lte(warranties.endDate, until)))
        .get()?.n ?? 0
    );
  }

  async countOpenClaims() {
    return this.db.select({ n: count() }).from(warrantyClaims).where(eq(warrantyClaims.status, 'aberta')).get()?.n ?? 0;
  }

  async insertClaim(r: Parameters<WarrantyRepository['insertClaim']>[0], meta: AuditMeta) {
    this.db
      .insert(warrantyClaims)
      .values({ ...r, openedAt: r.openedAt.toISOString(), ...stamp(meta) })
      .run();
    const saved = (await this.findClaim(r.id))!;
    writeChange(this.db, 'warranty_claims', r.id, 'insert', 1, saved, meta);
    return saved;
  }

  async findClaim(id: string) {
    const r = this.db.select().from(warrantyClaims).where(eq(warrantyClaims.id, id)).get();
    return r ? this.mapClaim(r) : null;
  }

  async listClaims(warrantyId: string) {
    return this.db
      .select()
      .from(warrantyClaims)
      .where(eq(warrantyClaims.warrantyId, warrantyId))
      .orderBy(desc(warrantyClaims.openedAt))
      .all()
      .map((c) => this.mapClaim(c));
  }

  async updateClaim(id: string, patch: Parameters<WarrantyRepository['updateClaim']>[1], meta: AuditMeta) {
    this.db
      .update(warrantyClaims)
      .set({
        ...patch,
        concludedAt: patch.concludedAt === undefined ? undefined : (patch.concludedAt?.toISOString() ?? null),
        updatedAt: meta.at.toISOString(),
        updatedBy: meta.actorId,
        version: sql`${warrantyClaims.version} + 1`,
      })
      .where(eq(warrantyClaims.id, id))
      .run();
    const saved = (await this.findClaim(id))!;
    writeChange(this.db, 'warranty_claims', id, 'update', 0, saved, meta);
    return saved;
  }
}

export function createAftersalesRepositories(db: Db) {
  return { techReports: new SqliteTechReportRepository(db), warranties: new SqliteWarrantyRepository(db) };
}
