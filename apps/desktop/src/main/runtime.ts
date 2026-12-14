import { app } from 'electron';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { AuditService, AuthService, SettingsService, UserService, newId, systemClock } from '@enova/core';
import {
  appliedMigrationCount,
  ensureDeviceId,
  expectedSchemaVersion,
  openDatabase,
  pendingMigrations,
  recordBackup,
  runMigrations,
  SqliteUnitOfWork,
  type OpenedDatabase,
} from '@enova/data';
import { createBackup } from '@enova/backup';
import { databasePath, ensureDataFolders, migrationsFolder } from './config';
import { log } from './log';

export interface Runtime {
  dataDir: string;
  opened: OpenedDatabase;
  uow: SqliteUnitOfWork;
  deviceId: string;
  schemaVersion: string;
  appVersion: string;
  auth: AuthService;
  users: UserService;
  settings: SettingsService;
  audit: AuditService;
  close(): void;
}

/**
 * Abre a pasta de dados e o banco. Antes de aplicar uma atualização do banco
 * (migration) em uma base existente, faz um backup automático.
 */
export async function startRuntime(dataDir: string): Promise<Runtime> {
  ensureDataFolders(dataDir);
  const file = databasePath(dataDir);
  const isNew = !existsSync(file);
  const opened = openDatabase(file);
  const migrations = migrationsFolder();
  const appVersion = app.getVersion();

  const pending = pendingMigrations(opened.sqlite, migrations);
  if (pending > 0 && !isNew && appliedMigrationCount(opened.sqlite) > 0) {
    log.info(`Aplicando ${pending} atualização(ões) do banco; fazendo backup antes.`);
    const deviceId = ensureDeviceId(opened.sqlite, newId);
    const b = await createBackup({
      sqlite: opened.sqlite,
      dataDir,
      destinationDir: join(dataDir, 'Backups'),
      kind: 'pre_migracao',
      appVersion,
      schemaVersion: 'anterior',
      deviceId,
      createdBy: null,
      note: `Backup automático antes de atualizar o banco (${pending} alteração(ões)).`,
    });
    runMigrations(opened, migrations);
    recordBackup(opened.db, {
      id: newId(),
      filePath: b.filePath,
      createdAt: new Date(),
      createdBy: null,
      kind: 'pre_migracao',
      sizeBytes: b.sizeBytes,
      verified: b.inspect.valid,
      note: b.manifest.note,
      manifest: b.manifest,
    });
  } else {
    runMigrations(opened, migrations);
  }

  const deviceId = ensureDeviceId(opened.sqlite, newId);
  const uow = new SqliteUnitOfWork(opened);
  const clock = systemClock;
  return {
    dataDir,
    opened,
    uow,
    deviceId,
    schemaVersion: expectedSchemaVersion(migrations),
    appVersion,
    auth: new AuthService(uow, clock, deviceId),
    users: new UserService(uow, clock),
    settings: new SettingsService(uow, clock),
    audit: new AuditService(uow),
    close: () => opened.close(),
  };
}
