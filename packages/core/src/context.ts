import type { Permission, Role } from '@enova/contracts';

/** Quem está executando a operação. Todo serviço recebe este contexto. */
export interface ActorContext {
  userId: string;
  userName: string;
  role: Role;
  permissions: ReadonlySet<Permission>;
  sessionId: string;
  deviceId: string;
}

/** Contexto para operações do próprio sistema (migrações, backup automático). */
export interface SystemContext {
  deviceId: string;
}
