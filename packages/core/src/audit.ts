import type { AuditEntryDTO } from '@enova/contracts';
import type { ActorContext } from './context';
import { newId } from './ids';
import type { AuditEntry, Repositories, UnitOfWork } from './ports';
import { requirePermission } from './authorization';

export interface AuditInput {
  action: string;
  entity?: string | null;
  entityId?: string | null;
  summary: string;
  details?: unknown;
}

export function auditEntry(
  actor: { userId: string | null; userName: string | null; deviceId: string },
  at: Date,
  input: AuditInput,
): AuditEntry {
  return {
    id: newId(),
    at,
    userId: actor.userId,
    userName: actor.userName,
    action: input.action,
    entity: input.entity ?? null,
    entityId: input.entityId ?? null,
    summary: input.summary,
    details: input.details ?? null,
    deviceId: actor.deviceId,
  };
}

export async function recordAudit(repos: Repositories, ctx: ActorContext, at: Date, input: AuditInput): Promise<void> {
  await repos.audit.insert(auditEntry(ctx, at, input));
}

export class AuditService {
  constructor(private readonly uow: UnitOfWork) {}

  async list(
    ctx: ActorContext,
    filter: { limit: number; offset: number; userId?: string; action?: string },
  ): Promise<{ items: AuditEntryDTO[]; total: number }> {
    requirePermission(ctx, 'auditoria.visualizar');
    const result = await this.uow.read.audit.list(filter);
    return {
      total: result.total,
      items: result.items.map((e) => ({
        id: e.id,
        at: e.at.toISOString(),
        userId: e.userId,
        userName: e.userName,
        action: e.action,
        entity: e.entity,
        entityId: e.entityId,
        summary: e.summary,
      })),
    };
  }
}
