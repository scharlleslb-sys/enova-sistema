import { createHash, randomBytes } from 'node:crypto';
import type { ParsedInput, SessionDTO, SystemStatusDTO } from '@enova/contracts';
import type { ActorContext } from './context';
import { AppError, errors } from './errors';
import { newId, type Clock } from './ids';
import { getDummyHash, hashPassword, verifyPassword } from './passwords';
import type { Repositories, SessionRecord, UnitOfWork, UserRecord } from './ports';
import { effectivePermissions } from './authorization';
import { auditEntry, recordAudit } from './audit';
import { readSecurity } from './settings';
import { assertUniqueLogin, toUserDTO } from './users';

const HOUR = 60 * 60 * 1000;
export const SESSION_TTL_MS = 12 * HOUR;
export const KEEP_CONNECTED_TTL_MS = 30 * 24 * HOUR;

export interface IssuedSession {
  token: string;
  session: SessionDTO;
}

export interface ResolvedSession {
  ctx: ActorContext;
  session: SessionDTO;
  locked: boolean;
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const INVALID_LOGIN = 'Usuário ou senha inválidos.';

export class AuthService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly clock: Clock,
    private readonly deviceId: string,
  ) {}

  async needsSetup(): Promise<boolean> {
    return (await this.uow.read.users.count()) === 0;
  }

  async status(info: Omit<SystemStatusDTO, 'needsSetup' | 'deviceId'>): Promise<SystemStatusDTO> {
    return { ...info, needsSetup: await this.needsSetup(), deviceId: this.deviceId };
  }

  /** Cria o primeiro administrador. Só funciona enquanto não existir nenhum usuário. */
  async setupAdmin(input: ParsedInput<'system.setupAdmin'>): Promise<IssuedSession> {
    const passwordHash = await hashPassword(input.password);
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      if ((await repos.users.count()) > 0) throw errors.invalidState('O administrador já foi cadastrado.');
      await assertUniqueLogin(repos, input.username, input.email);
      const id = newId();
      const user = await repos.users.insert(
        {
          id,
          name: input.name,
          username: input.username,
          email: input.email ?? null,
          passwordHash,
          role: 'admin',
          permissions: [],
          mustChangePassword: false,
        },
        { actorId: id, deviceId: this.deviceId, at },
      );
      await repos.audit.insert(
        auditEntry({ userId: user.id, userName: user.name, deviceId: this.deviceId }, at, {
          action: 'sistema.configuracao_inicial',
          entity: 'users',
          entityId: user.id,
          summary: `Configuração inicial: administrador ${user.name} cadastrado.`,
        }),
      );
      return this.issue(repos, user, false, at);
    });
  }

  async login(input: ParsedInput<'auth.login'>): Promise<IssuedSession> {
    const at = this.clock.now();
    const login = input.login.trim().toLowerCase();
    const user = await this.uow.read.users.findByLogin(login);

    if (!user) {
      await verifyPassword(await getDummyHash(), input.password);
      await this.uow.run((repos) =>
        repos.audit.insert(
          auditEntry({ userId: null, userName: null, deviceId: this.deviceId }, at, {
            action: 'auth.falha',
            summary: `Tentativa de acesso com usuário inexistente (${login.slice(0, 60)}).`,
          }),
        ),
      );
      throw errors.validation(INVALID_LOGIN);
    }

    if (user.blocked) {
      await this.auditFor(user, at, 'auth.bloqueado', 'Tentativa de acesso de usuário bloqueado.');
      throw errors.forbidden('Este usuário está bloqueado. Procure o administrador.');
    }
    this.assertNotTemporarilyLocked(user, at);

    const ok = await verifyPassword(user.passwordHash, input.password);
    if (!ok) {
      await this.registerFailure(user, at);
      throw errors.validation(INVALID_LOGIN);
    }

    return this.uow.run(async (repos) => {
      const updated = await repos.users.update(
        user.id,
        { failedAttempts: 0, lockedUntil: null, lastLoginAt: at },
        { actorId: user.id, deviceId: this.deviceId, at },
        false,
      );
      await repos.audit.insert(
        auditEntry({ userId: user.id, userName: user.name, deviceId: this.deviceId }, at, {
          action: 'auth.login',
          entity: 'users',
          entityId: user.id,
          summary: `${user.name} entrou no sistema.`,
        }),
      );
      return this.issue(repos, updated, input.keepConnected, at);
    });
  }

  /** Valida o token de uma sessão e devolve o contexto do usuário. */
  async resolve(token: string | null | undefined, opts: { touch?: boolean } = {}): Promise<ResolvedSession> {
    const touch = opts.touch ?? true;
    if (!token) throw errors.unauthenticated('Faça login para continuar.');
    const at = this.clock.now();
    const session = await this.uow.read.sessions.findByTokenHash(hashToken(token));
    if (!session || session.revokedAt || session.expiresAt <= at) throw errors.unauthenticated();
    const user = await this.uow.read.users.findById(session.userId);
    if (!user || user.blocked) {
      await this.uow.run((repos) => repos.sessions.update(session.id, { revokedAt: at }));
      throw errors.unauthenticated('Seu acesso foi bloqueado. Procure o administrador.');
    }

    let locked = session.locked;
    if (!locked) {
      const security = await readSecurity(this.uow.read.settings);
      const idleMs = security.idleLockMinutes * 60 * 1000;
      if (idleMs > 0 && at.getTime() - session.lastActivityAt.getTime() > idleMs) locked = true;
      if (locked) await this.uow.run((repos) => repos.sessions.update(session.id, { locked: true }));
      else if (touch) await this.uow.run((repos) => repos.sessions.update(session.id, { lastActivityAt: at }));
    }
    return {
      ctx: this.contextFor(user, session.id),
      session: await this.sessionDTO(user, session.expiresAt, locked),
      locked,
    };
  }

  async me(token: string | null | undefined): Promise<SessionDTO | null> {
    try {
      return (await this.resolve(token, { touch: false })).session;
    } catch (e) {
      if (e instanceof AppError && e.code === 'UNAUTHENTICATED') return null;
      throw e;
    }
  }

  async lock(token: string): Promise<void> {
    const session = await this.uow.read.sessions.findByTokenHash(hashToken(token));
    if (!session) return;
    await this.uow.run((repos) => repos.sessions.update(session.id, { locked: true }));
  }

  /** Desbloqueia a tela após inatividade, pedindo novamente a senha. */
  async unlock(token: string, password: string): Promise<SessionDTO> {
    const at = this.clock.now();
    const session = await this.uow.read.sessions.findByTokenHash(hashToken(token));
    if (!session || session.revokedAt || session.expiresAt <= at) throw errors.unauthenticated();
    const user = await this.uow.read.users.findById(session.userId);
    if (!user || user.blocked) throw errors.unauthenticated('Seu acesso foi bloqueado. Procure o administrador.');
    this.assertNotTemporarilyLocked(user, at);
    if (!(await verifyPassword(user.passwordHash, password))) {
      const nowLocked = await this.registerFailure(user, at);
      if (nowLocked) await this.uow.run((repos) => repos.sessions.update(session.id, { revokedAt: at }));
      throw errors.validation('Senha incorreta.');
    }
    await this.uow.run(async (repos) => {
      await repos.users.update(user.id, { failedAttempts: 0 }, { actorId: user.id, deviceId: this.deviceId, at }, false);
      await repos.sessions.update(session.id, { locked: false, lastActivityAt: at });
    });
    return await this.sessionDTO(user, session.expiresAt, false);
  }

  async logout(token: string | null | undefined): Promise<void> {
    if (!token) return;
    const at = this.clock.now();
    const session = await this.uow.read.sessions.findByTokenHash(hashToken(token));
    if (!session || session.revokedAt) return;
    const user = await this.uow.read.users.findById(session.userId);
    await this.uow.run(async (repos) => {
      await repos.sessions.update(session.id, { revokedAt: at });
      await repos.audit.insert(
        auditEntry({ userId: session.userId, userName: user?.name ?? null, deviceId: this.deviceId }, at, {
          action: 'auth.logout',
          entity: 'users',
          entityId: session.userId,
          summary: `${user?.name ?? 'Usuário'} saiu do sistema.`,
        }),
      );
    });
  }

  async changePassword(ctx: ActorContext, input: ParsedInput<'auth.changePassword'>): Promise<void> {
    const at = this.clock.now();
    const user = await this.uow.read.users.findById(ctx.userId);
    if (!user) throw errors.unauthenticated();
    if (!(await verifyPassword(user.passwordHash, input.currentPassword))) {
      throw errors.validation('A senha atual está incorreta.');
    }
    if (input.currentPassword === input.newPassword) throw errors.validation('A nova senha deve ser diferente da atual.');
    const passwordHash = await hashPassword(input.newPassword);
    await this.uow.run(async (repos) => {
      await repos.users.update(user.id, { passwordHash, mustChangePassword: false }, { actorId: user.id, deviceId: this.deviceId, at });
      await recordAudit(repos, ctx, at, {
        action: 'auth.alterar_senha',
        entity: 'users',
        entityId: user.id,
        summary: `${user.name} alterou a própria senha.`,
      });
    });
  }

  // ---------- internos ----------

  private assertNotTemporarilyLocked(user: UserRecord, at: Date): void {
    if (user.lockedUntil && user.lockedUntil > at) {
      const minutes = Math.ceil((user.lockedUntil.getTime() - at.getTime()) / 60000);
      throw errors.locked(
        `Acesso bloqueado temporariamente por excesso de tentativas. Tente novamente em ${minutes} minuto(s).`,
        { lockedUntil: user.lockedUntil.toISOString() },
      );
    }
  }

  /** Registra tentativa errada. Retorna true se o usuário ficou bloqueado temporariamente. */
  private async registerFailure(user: UserRecord, at: Date): Promise<boolean> {
    return this.uow.run(async (repos) => {
      const security = await readSecurity(repos.settings);
      const fresh = (await repos.users.findById(user.id)) ?? user;
      const attempts = fresh.failedAttempts + 1;
      const lockNow = attempts >= security.maxLoginAttempts;
      await repos.users.update(
        user.id,
        lockNow
          ? { failedAttempts: 0, lockedUntil: new Date(at.getTime() + security.lockoutMinutes * 60000) }
          : { failedAttempts: attempts },
        { actorId: null, deviceId: this.deviceId, at },
        false,
      );
      await repos.audit.insert(
        auditEntry({ userId: user.id, userName: user.name, deviceId: this.deviceId }, at, {
          action: lockNow ? 'auth.bloqueio_temporario' : 'auth.falha',
          entity: 'users',
          entityId: user.id,
          summary: lockNow
            ? `Acesso de ${user.name} bloqueado por ${security.lockoutMinutes} minutos após ${attempts} tentativas erradas.`
            : `Senha incorreta para ${user.name} (tentativa ${attempts} de ${security.maxLoginAttempts}).`,
        }),
      );
      return lockNow;
    });
  }

  private async auditFor(user: UserRecord, at: Date, action: string, summary: string): Promise<void> {
    await this.uow.run((repos) =>
      repos.audit.insert(
        auditEntry({ userId: user.id, userName: user.name, deviceId: this.deviceId }, at, {
          action,
          entity: 'users',
          entityId: user.id,
          summary,
        }),
      ),
    );
  }

  private async issue(repos: Repositories, user: UserRecord, keepConnected: boolean, at: Date): Promise<IssuedSession> {
    const token = randomBytes(32).toString('base64url');
    const record: SessionRecord = {
      id: newId(),
      userId: user.id,
      tokenHash: hashToken(token),
      createdAt: at,
      expiresAt: new Date(at.getTime() + (keepConnected ? KEEP_CONNECTED_TTL_MS : SESSION_TTL_MS)),
      lastActivityAt: at,
      keepConnected,
      locked: false,
      revokedAt: null,
      deviceId: this.deviceId,
    };
    await repos.sessions.insert(record);
    return { token, session: await this.sessionDTO(user, record.expiresAt, false, repos) };
  }

  private contextFor(user: UserRecord, sessionId: string): ActorContext {
    return {
      userId: user.id,
      userName: user.name,
      role: user.role,
      permissions: new Set(effectivePermissions(user.role, user.permissions)),
      sessionId,
      deviceId: this.deviceId,
    };
  }

  private async sessionDTO(user: UserRecord, expiresAt: Date, locked: boolean, repos?: Repositories): Promise<SessionDTO> {
    const dto = toUserDTO(user);
    const security = await readSecurity((repos ?? this.uow.read).settings);
    return {
      user: dto,
      expiresAt: expiresAt.toISOString(),
      locked,
      permissions: dto.permissions,
      idleLockMinutes: security.idleLockMinutes,
    };
  }
}
