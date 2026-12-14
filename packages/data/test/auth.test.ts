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

describe('configuração inicial', () => {
  it('exige cadastro do administrador apenas uma vez', async () => {
    const env = setup();
    expect(await env.auth.needsSetup()).toBe(true);
    await withAdmin(env);
    expect(await env.auth.needsSetup()).toBe(false);
    expect(await code(env.auth.setupAdmin({ name: 'Outro', username: 'outro', email: null, password: 'Senha1234' }))).toBe('INVALID_STATE');
  });

  it('nunca guarda a senha em texto puro', async () => {
    const env = setup();
    await withAdmin(env);
    const row = env.opened.sqlite.prepare('select password_hash from users').get() as { password_hash: string };
    expect(row.password_hash).not.toContain('Senha1234');
    expect(row.password_hash.startsWith('$argon2id$')).toBe(true);
  });
});

describe('login', () => {
  it('aceita usuário ou e-mail, sem diferenciar maiúsculas', async () => {
    const env = setup();
    await withAdmin(env);
    const a = await env.auth.login({ login: 'ADMIN', password: 'Senha1234', keepConnected: false });
    const b = await env.auth.login({ login: 'admin@enova.com.br', password: 'Senha1234', keepConnected: true });
    expect(a.session.user.username).toBe('admin');
    expect(new Date(b.session.expiresAt).getTime()).toBeGreaterThan(new Date(a.session.expiresAt).getTime());
  });

  it('recusa senha errada e usuário inexistente com a mesma mensagem', async () => {
    const env = setup();
    await withAdmin(env);
    const e1 = await env.auth.login({ login: 'admin', password: 'errada', keepConnected: false }).catch((e) => e);
    const e2 = await env.auth.login({ login: 'ninguem', password: 'errada', keepConnected: false }).catch((e) => e);
    expect(e1.message).toBe(e2.message);
  });

  it('bloqueia temporariamente após tentativas excessivas e libera depois do prazo', async () => {
    const env = setup();
    await withAdmin(env);
    for (let i = 0; i < 5; i++) {
      expect(await code(env.auth.login({ login: 'admin', password: 'errada', keepConnected: false }))).toBe('VALIDATION');
    }
    // Mesmo com a senha certa, fica bloqueado
    expect(await code(env.auth.login({ login: 'admin', password: 'Senha1234', keepConnected: false }))).toBe('LOCKED');
    env.clock.advance(16 * 60 * 1000);
    expect(await code(env.auth.login({ login: 'admin', password: 'Senha1234', keepConnected: false }))).toBe('OK');
    const audit = env.opened.sqlite.prepare("select count(*) n from audit_log where action = 'auth.bloqueio_temporario'").get() as {
      n: number;
    };
    expect(audit.n).toBe(1);
  });

  it('expira a sessão e encerra no logout', async () => {
    const env = setup();
    const { token } = await withAdmin(env);
    await env.auth.logout(token);
    expect(await code(env.auth.resolve(token))).toBe('UNAUTHENTICATED');

    const s = await env.auth.login({ login: 'admin', password: 'Senha1234', keepConnected: false });
    env.clock.advance(13 * 60 * 60 * 1000);
    expect(await code(env.auth.resolve(s.token))).toBe('UNAUTHENTICATED');
  });

  it('bloqueia a tela por inatividade e exige a senha para continuar', async () => {
    const env = setup();
    const { token } = await withAdmin(env);
    env.clock.advance(31 * 60 * 1000);
    const r = await env.auth.resolve(token);
    expect(r.locked).toBe(true);
    expect(await code(env.auth.unlock(token, 'errada'))).toBe('VALIDATION');
    const unlocked = await env.auth.unlock(token, 'Senha1234');
    expect(unlocked.locked).toBe(false);
    expect((await env.auth.resolve(token)).locked).toBe(false);
  });

  it('troca de senha exige a senha atual', async () => {
    const env = setup();
    const { ctx } = await withAdmin(env);
    expect(await code(env.auth.changePassword(ctx, { currentPassword: 'x', newPassword: 'Nova12345' }))).toBe('VALIDATION');
    await env.auth.changePassword(ctx, { currentPassword: 'Senha1234', newPassword: 'Nova12345' });
    expect(await code(env.auth.login({ login: 'admin', password: 'Nova12345', keepConnected: false }))).toBe('OK');
  });
});

describe('regra de senha da Enova', () => {
  it('aceita 4 ou mais caracteres: só números, só letras ou ambos', async () => {
    const { passwordSchema } = await import('@enova/contracts');
    for (const ok of ['1234', 'abcd', 'a1b2', 'senhaLonga99']) expect(passwordSchema.safeParse(ok).success).toBe(true);
    for (const bad of ['', '123', 'abc']) expect(passwordSchema.safeParse(bad).success).toBe(false);
  });

  it('administrador pode usar senha só com números', async () => {
    const env = setup();
    await env.auth.setupAdmin({ name: 'Admin', username: 'admin', email: null, password: '1234' });
    expect((await env.auth.login({ login: 'admin', password: '1234', keepConnected: false })).token).toBeTruthy();
  });
});
