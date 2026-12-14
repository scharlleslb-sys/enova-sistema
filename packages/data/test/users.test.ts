import { describe, expect, it } from 'vitest';
import { AppError } from '@enova/core';
import { setup, withAdmin } from './helpers';

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return e instanceof AppError ? e.code : String(e);
  }
};

async function employee(env: ReturnType<typeof setup>, adminCtx: Parameters<typeof env.users.create>[0], perms: string[] = []) {
  const user = await env.users.create(adminCtx, {
    name: 'Maria Técnica',
    username: 'maria',
    email: 'maria@enova.com.br',
    role: 'funcionario',
    password: 'Inicial123',
    permissions: perms as never,
  });
  const s = await env.auth.login({ login: 'maria', password: 'Inicial123', keepConnected: false });
  const { ctx } = await env.auth.resolve(s.token);
  return { user, ctx, token: s.token };
}

describe('usuários e permissões', () => {
  it('administrador cadastra funcionário que deve trocar a senha no primeiro acesso', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    const { user } = await employee(env, ctx, ['clientes.visualizar']);
    expect(user.mustChangePassword).toBe(true);
    expect(user.permissions).toEqual(['clientes.visualizar']);
  });

  it('não permite usuário ou e-mail duplicado', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    await employee(env, ctx);
    expect(
      await code(
        env.users.create(ctx, {
          name: 'Outra',
          username: 'MARIA',
          email: null,
          role: 'funcionario',
          password: 'Senha1234',
          permissions: [],
        }),
      ),
    ).toBe('CONFLICT');
    expect(
      await code(
        env.users.create(ctx, {
          name: 'Outra',
          username: 'outra',
          email: 'maria@enova.com.br',
          role: 'funcionario',
          password: 'Senha1234',
          permissions: [],
        }),
      ),
    ).toBe('CONFLICT');
  });

  it('verifica as permissões no serviço, não só na tela', async () => {
    const env = setup();
    const { ctx: admin } = await withAdmin(env);
    const { ctx: maria } = await employee(env, admin, ['clientes.visualizar']);
    expect(await code(env.users.list(maria, { includeBlocked: true }))).toBe('FORBIDDEN');
    expect(await code(env.audit.list(maria, { limit: 10, offset: 0 }))).toBe('FORBIDDEN');
    expect(await code(env.settings.updateSecurity(maria, { maxLoginAttempts: 3, lockoutMinutes: 5, idleLockMinutes: 5 }))).toBe(
      'FORBIDDEN',
    );
    // Funcionário com permissão de gerenciar usuários não pode criar administrador
    const { ctx: gestor } = await (async () => {
      await env.users.create(admin, {
        name: 'Gestor',
        username: 'gestor',
        email: null,
        role: 'funcionario',
        password: 'Senha1234',
        permissions: ['usuarios.gerenciar'],
      });
      const s = await env.auth.login({ login: 'gestor', password: 'Senha1234', keepConnected: false });
      return env.auth.resolve(s.token);
    })();
    expect(
      await code(
        env.users.create(gestor, { name: 'X', username: 'xadm', email: null, role: 'admin', password: 'Senha1234', permissions: [] }),
      ),
    ).toBe('FORBIDDEN');
  });

  it('bloquear usuário encerra as sessões dele imediatamente', async () => {
    const env = setup();
    const { ctx: admin } = await withAdmin(env);
    const { user, token } = await employee(env, admin);
    await env.users.setBlocked(admin, { id: user.id, blocked: true, reason: 'Desligado' });
    expect(await code(env.auth.resolve(token))).toBe('UNAUTHENTICATED');
    expect(await code(env.auth.login({ login: 'maria', password: 'Inicial123', keepConnected: false }))).toBe('FORBIDDEN');
    await env.users.setBlocked(admin, { id: user.id, blocked: false });
    expect(await code(env.auth.login({ login: 'maria', password: 'Inicial123', keepConnected: false }))).toBe('OK');
  });

  it('mantém sempre um administrador ativo', async () => {
    const env = setup();
    const { ctx: admin } = await withAdmin(env);
    expect(await code(env.users.setBlocked(admin, { id: admin.userId, blocked: true }))).toBe('INVALID_STATE');
    expect(
      await code(env.users.update(admin, { id: admin.userId, name: 'Adm', username: 'admin', email: null, role: 'funcionario' })),
    ).toBe('INVALID_STATE');
  });

  it('redefinição de senha pelo administrador derruba sessões e exige troca', async () => {
    const env = setup();
    const { ctx: admin } = await withAdmin(env);
    const { user, token } = await employee(env, admin);
    const after = await env.users.resetPassword(admin, user.id, 'Temporaria9');
    expect(after.mustChangePassword).toBe(true);
    expect(await code(env.auth.resolve(token))).toBe('UNAUTHENTICATED');
    expect(await code(env.auth.login({ login: 'maria', password: 'Temporaria9', keepConnected: false }))).toBe('OK');
  });

  it('registra auditoria e change_log das alterações', async () => {
    const env = setup();
    const { ctx: admin } = await withAdmin(env);
    const { user } = await employee(env, admin);
    await env.users.setPermissions(admin, user.id, ['os.visualizar', 'os.cadastrar']);
    const audit = await env.audit.list(admin, { limit: 50, offset: 0 });
    expect(audit.items.map((i) => i.action)).toEqual(
      expect.arrayContaining(['sistema.configuracao_inicial', 'usuarios.criar', 'usuarios.permissoes', 'auth.login']),
    );
    const changes = env.opened.sqlite
      .prepare("select op, version, payload_json from change_log where entity = 'users' and entity_id = ? order by seq")
      .all(user.id) as { op: string; version: number; payload_json: string }[];
    expect(changes.map((c) => [c.op, c.version])).toEqual([
      ['insert', 1],
      ['update', 2],
    ]);
    for (const c of changes) expect(c.payload_json).not.toContain('argon2');
  });

  it('desfaz tudo se uma operação falhar no meio da transação', async () => {
    const env = setup();
    await withAdmin(env);
    const before = env.opened.sqlite.prepare('select count(*) n from audit_log').get() as { n: number };
    await expect(
      env.uow.run(async (repos) => {
        await repos.audit.insert({
          id: '00000000-0000-7000-8000-000000000001',
          at: new Date(),
          userId: null,
          userName: null,
          action: 'teste',
          entity: null,
          entityId: null,
          summary: 'x',
          details: null,
          deviceId: env.deviceId,
        });
        throw new Error('falha simulada');
      }),
    ).rejects.toThrow('falha simulada');
    const after = env.opened.sqlite.prepare('select count(*) n from audit_log').get() as { n: number };
    expect(after.n).toBe(before.n);
  });
});
