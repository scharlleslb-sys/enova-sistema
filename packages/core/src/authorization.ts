import { ALL_PERMISSIONS, type Permission, type Role } from '@enova/contracts';
import type { ActorContext } from './context';
import { errors } from './errors';

export function effectivePermissions(role: Role, permissions: readonly Permission[]): Permission[] {
  if (role === 'admin') return [...ALL_PERMISSIONS];
  const allowed = new Set(ALL_PERMISSIONS);
  return [...new Set(permissions)].filter((p) => allowed.has(p)).sort();
}

export function can(ctx: ActorContext, permission: Permission): boolean {
  return ctx.role === 'admin' || ctx.permissions.has(permission);
}

/** Lança FORBIDDEN quando o usuário não tem a permissão. Usado no início de cada serviço. */
export function requirePermission(ctx: ActorContext, permission: Permission): void {
  if (!can(ctx, permission)) throw errors.forbidden();
}

export function requireAdmin(ctx: ActorContext): void {
  if (ctx.role !== 'admin') throw errors.forbidden('Somente o administrador pode realizar esta operação.');
}
