import { join } from 'node:path';
import { AuditService, AuthService, SettingsService, UserService, newId, type Clock } from '@enova/core';
import { ensureDeviceId, openDatabase, runMigrations, SqliteUnitOfWork } from '../src';

export const MIGRATIONS = join(import.meta.dirname, '..', 'migrations');

export class FakeClock implements Clock {
  constructor(public current = new Date('2026-12-14T12:00:00.000Z')) {}
  now() {
    return new Date(this.current);
  }
  advance(ms: number) {
    this.current = new Date(this.current.getTime() + ms);
  }
}

export function setup(file = ':memory:') {
  const opened = openDatabase(file);
  runMigrations(opened, MIGRATIONS);
  const deviceId = ensureDeviceId(opened.sqlite, newId);
  const uow = new SqliteUnitOfWork(opened);
  const clock = new FakeClock();
  return {
    opened,
    uow,
    clock,
    deviceId,
    auth: new AuthService(uow, clock, deviceId),
    users: new UserService(uow, clock),
    settings: new SettingsService(uow, clock),
    audit: new AuditService(uow),
  };
}

export type Env = ReturnType<typeof setup>;

export async function withAdmin(env: Env) {
  const issued = await env.auth.setupAdmin({ name: 'Administrador', username: 'admin', email: 'admin@enova.com.br', password: 'Senha1234' });
  const { ctx } = await env.auth.resolve(issued.token);
  return { token: issued.token, ctx };
}
