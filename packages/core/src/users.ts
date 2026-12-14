import type { Permission, ParsedInput, UserDTO } from '@enova/contracts';
import type { ActorContext } from './context';
import { errors } from './errors';
import { newId, type Clock } from './ids';
import { hashPassword } from './passwords';
import type { AuditMeta, Repositories, UnitOfWork, UserRecord } from './ports';
import { effectivePermissions, requireAdmin, requirePermission } from './authorization';
import { recordAudit } from './audit';

export function toUserDTO(u: UserRecord): UserDTO {
  return {
    id: u.id,
    name: u.name,
    username: u.username,
    email: u.email,
    role: u.role,
    permissions: effectivePermissions(u.role, u.permissions),
    blocked: u.blocked,
    blockedReason: u.blockedReason,
    mustChangePassword: u.mustChangePassword,
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    createdAt: u.createdAt.toISOString(),
    updatedAt: u.updatedAt.toISOString(),
  };
}

export async function assertUniqueLogin(
  repos: Repositories,
  username: string,
  email: string | null | undefined,
  exceptId?: string,
): Promise<void> {
  const byUsername = await repos.users.findByUsername(username);
  if (byUsername && byUsername.id !== exceptId) throw errors.conflict('Já existe um usuário com este nome de acesso.');
  if (email) {
    const byEmail = await repos.users.findByEmail(email);
    if (byEmail && byEmail.id !== exceptId) throw errors.conflict('Já existe um usuário com este e-mail.');
    const emailAsUsername = await repos.users.findByUsername(email);
    if (emailAsUsername && emailAsUsername.id !== exceptId) throw errors.conflict('Este e-mail coincide com o acesso de outro usuário.');
  }
}

export class UserService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly clock: Clock,
  ) {}

  private meta(ctx: ActorContext): AuditMeta {
    return { actorId: ctx.userId, deviceId: ctx.deviceId, at: this.clock.now() };
  }

  async list(ctx: ActorContext, input: ParsedInput<'users.list'>): Promise<UserDTO[]> {
    requirePermission(ctx, 'usuarios.visualizar');
    const users = await this.uow.read.users.list({ includeBlocked: input?.includeBlocked ?? true });
    return users.map(toUserDTO);
  }

  async get(ctx: ActorContext, id: string): Promise<UserDTO> {
    if (id !== ctx.userId) requirePermission(ctx, 'usuarios.visualizar');
    const user = await this.uow.read.users.findById(id);
    if (!user) throw errors.notFound('Usuário');
    return toUserDTO(user);
  }

  async create(ctx: ActorContext, input: ParsedInput<'users.create'>): Promise<UserDTO> {
    requirePermission(ctx, 'usuarios.gerenciar');
    if (input.role === 'admin') requireAdmin(ctx);
    const passwordHash = await hashPassword(input.password);
    const meta = this.meta(ctx);
    return this.uow.run(async (repos) => {
      await assertUniqueLogin(repos, input.username, input.email);
      const user = await repos.users.insert(
        {
          id: newId(),
          name: input.name,
          username: input.username,
          email: input.email ?? null,
          passwordHash,
          role: input.role,
          permissions: input.role === 'admin' ? [] : effectivePermissions('funcionario', input.permissions),
          mustChangePassword: true,
        },
        meta,
      );
      await recordAudit(repos, ctx, meta.at, {
        action: 'usuarios.criar',
        entity: 'users',
        entityId: user.id,
        summary: `Cadastrou o usuário ${user.name} (${user.username}).`,
        details: { role: user.role, permissions: user.permissions },
      });
      return toUserDTO(user);
    });
  }

  async update(ctx: ActorContext, input: ParsedInput<'users.update'>): Promise<UserDTO> {
    requirePermission(ctx, 'usuarios.gerenciar');
    const meta = this.meta(ctx);
    return this.uow.run(async (repos) => {
      const current = await repos.users.findById(input.id);
      if (!current) throw errors.notFound('Usuário');
      if (current.role === 'admin' || input.role === 'admin') requireAdmin(ctx);
      if (current.role === 'admin' && input.role !== 'admin') await this.assertNotLastAdmin(repos, current);
      await assertUniqueLogin(repos, input.username, input.email, input.id);
      const updated = await repos.users.update(
        input.id,
        { name: input.name, username: input.username, email: input.email ?? null, role: input.role },
        meta,
      );
      await recordAudit(repos, ctx, meta.at, {
        action: 'usuarios.editar',
        entity: 'users',
        entityId: input.id,
        summary: `Editou o usuário ${updated.name}.`,
        details: {
          before: { name: current.name, username: current.username, email: current.email, role: current.role },
          after: { name: updated.name, username: updated.username, email: updated.email, role: updated.role },
        },
      });
      return toUserDTO(updated);
    });
  }

  async setPermissions(ctx: ActorContext, id: string, permissions: Permission[]): Promise<UserDTO> {
    requirePermission(ctx, 'usuarios.gerenciar');
    const meta = this.meta(ctx);
    return this.uow.run(async (repos) => {
      const current = await repos.users.findById(id);
      if (!current) throw errors.notFound('Usuário');
      if (current.role === 'admin') throw errors.invalidState('O administrador já possui todas as permissões.');
      const next = effectivePermissions('funcionario', permissions);
      const updated = await repos.users.update(id, { permissions: next }, meta);
      const before = new Set(current.permissions);
      const after = new Set(next);
      await recordAudit(repos, ctx, meta.at, {
        action: 'usuarios.permissoes',
        entity: 'users',
        entityId: id,
        summary: `Alterou as permissões de ${updated.name}.`,
        details: {
          adicionadas: next.filter((p) => !before.has(p)),
          removidas: current.permissions.filter((p) => !after.has(p)),
        },
      });
      return toUserDTO(updated);
    });
  }

  async setBlocked(ctx: ActorContext, input: ParsedInput<'users.setBlocked'>): Promise<UserDTO> {
    requirePermission(ctx, 'usuarios.gerenciar');
    if (input.id === ctx.userId && input.blocked) throw errors.invalidState('Você não pode bloquear o seu próprio usuário.');
    const meta = this.meta(ctx);
    return this.uow.run(async (repos) => {
      const current = await repos.users.findById(input.id);
      if (!current) throw errors.notFound('Usuário');
      if (current.role === 'admin') {
        requireAdmin(ctx);
        if (input.blocked) await this.assertNotLastAdmin(repos, current);
      }
      const updated = await repos.users.update(
        input.id,
        {
          blocked: input.blocked,
          blockedReason: input.blocked ? (input.reason ?? null) : null,
          failedAttempts: 0,
          lockedUntil: null,
        },
        meta,
      );
      if (input.blocked) await repos.sessions.revokeAllForUser(input.id, meta.at);
      await recordAudit(repos, ctx, meta.at, {
        action: input.blocked ? 'usuarios.bloquear' : 'usuarios.desbloquear',
        entity: 'users',
        entityId: input.id,
        summary: `${input.blocked ? 'Bloqueou' : 'Desbloqueou'} o usuário ${updated.name}.`,
        details: { motivo: input.reason ?? null },
      });
      return toUserDTO(updated);
    });
  }

  async resetPassword(ctx: ActorContext, id: string, newPassword: string): Promise<UserDTO> {
    requirePermission(ctx, 'usuarios.gerenciar');
    const passwordHash = await hashPassword(newPassword);
    const meta = this.meta(ctx);
    return this.uow.run(async (repos) => {
      const current = await repos.users.findById(id);
      if (!current) throw errors.notFound('Usuário');
      if (current.role === 'admin' && current.id !== ctx.userId) requireAdmin(ctx);
      const updated = await repos.users.update(
        id,
        { passwordHash, mustChangePassword: id !== ctx.userId, failedAttempts: 0, lockedUntil: null },
        meta,
      );
      await repos.sessions.revokeAllForUser(id, meta.at);
      await recordAudit(repos, ctx, meta.at, {
        action: 'usuarios.redefinir_senha',
        entity: 'users',
        entityId: id,
        summary: `Redefiniu a senha de ${updated.name}.`,
      });
      return toUserDTO(updated);
    });
  }

  private async assertNotLastAdmin(repos: Repositories, user: UserRecord): Promise<void> {
    if (user.role !== 'admin' || user.blocked) return;
    if ((await repos.users.countActiveAdmins()) <= 1) {
      throw errors.invalidState('É necessário manter pelo menos um administrador ativo.');
    }
  }
}
