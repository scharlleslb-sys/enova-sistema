import { and, asc, eq, isNull } from 'drizzle-orm';
import type { AttachmentRecord, AttachmentRepository, AuditMeta } from '@enova/core';
import type { Db } from './database';
import { writeChange } from './repositories';
import { orderAttachments } from './schema';

/** Anexos da OS. Remover só marca como excluído; o arquivo continua na pasta de dados. */
export class SqliteAttachmentRepository implements AttachmentRepository {
  constructor(private readonly db: Db) {}

  private map(r: typeof orderAttachments.$inferSelect): AttachmentRecord {
    return {
      id: r.id,
      serviceOrderId: r.serviceOrderId,
      fileName: r.fileName,
      relativePath: r.relativePath,
      mimeType: r.mimeType,
      sizeBytes: r.sizeBytes,
      sha256: r.sha256,
      description: r.description,
      createdByName: r.createdByName,
      createdAt: new Date(r.createdAt),
    };
  }

  async insert(r: Omit<AttachmentRecord, 'createdAt'>, meta: AuditMeta) {
    const at = meta.at.toISOString();
    this.db
      .insert(orderAttachments)
      .values({ ...r, createdAt: at, updatedAt: at, createdBy: meta.actorId, updatedBy: meta.actorId, originDeviceId: meta.deviceId })
      .run();
    const saved = (await this.findById(r.id))!;
    writeChange(this.db, 'order_attachments', r.id, 'insert', 1, saved, meta);
    return saved;
  }

  async findById(id: string) {
    const r = this.db
      .select()
      .from(orderAttachments)
      .where(and(eq(orderAttachments.id, id), isNull(orderAttachments.deletedAt)))
      .get();
    return r ? this.map(r) : null;
  }

  async listByOrder(orderId: string) {
    return this.db
      .select()
      .from(orderAttachments)
      .where(and(eq(orderAttachments.serviceOrderId, orderId), isNull(orderAttachments.deletedAt)))
      .orderBy(asc(orderAttachments.createdAt))
      .all()
      .map((r) => this.map(r));
  }

  async softDelete(id: string, meta: AuditMeta) {
    const at = meta.at.toISOString();
    const cur = this.db.select().from(orderAttachments).where(eq(orderAttachments.id, id)).get();
    if (!cur || cur.deletedAt) return false;
    this.db
      .update(orderAttachments)
      .set({ deletedAt: at, deletedBy: meta.actorId, updatedAt: at, updatedBy: meta.actorId, version: cur.version + 1 })
      .where(eq(orderAttachments.id, id))
      .run();
    writeChange(this.db, 'order_attachments', id, 'delete', cur.version + 1, { id }, meta);
    return true;
  }
}
