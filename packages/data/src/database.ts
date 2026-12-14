import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import * as schema from './schema';

export type Db = BetterSQLite3Database<typeof schema>;

export interface OpenedDatabase {
  sqlite: Database.Database;
  db: Db;
  close(): void;
}

/** Abre o banco com as configurações de segurança e desempenho do ENOVA. */
export function openDatabase(filePath: string): OpenedDatabase {
  const sqlite = new Database(filePath);
  if (filePath !== ':memory:') sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('synchronous = NORMAL');
  sqlite.pragma('busy_timeout = 5000');
  const db = drizzle(sqlite, { schema });
  return { sqlite, db, close: () => sqlite.close() };
}

interface Journal {
  entries: { idx: number; tag: string; when: number }[];
}

export function readJournal(migrationsFolder: string): Journal {
  return JSON.parse(readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8')) as Journal;
}

/** Versão do esquema que este programa espera (última migration empacotada). */
export function expectedSchemaVersion(migrationsFolder: string): string {
  const entries = readJournal(migrationsFolder).entries;
  return entries.at(-1)?.tag ?? '0000';
}

/** Quantas migrations já foram aplicadas no banco. */
export function appliedMigrationCount(sqlite: Database.Database): number {
  const exists = sqlite
    .prepare("select 1 from sqlite_master where type='table' and name='__drizzle_migrations'")
    .get();
  if (!exists) return 0;
  return (sqlite.prepare('select count(*) as n from __drizzle_migrations').get() as { n: number }).n;
}

export function pendingMigrations(sqlite: Database.Database, migrationsFolder: string): number {
  return Math.max(0, readJournal(migrationsFolder).entries.length - appliedMigrationCount(sqlite));
}

/** Aplica as migrations pendentes. O backup prévio é responsabilidade de quem chama. */
export function runMigrations(opened: OpenedDatabase, migrationsFolder: string): void {
  if (!existsSync(join(migrationsFolder, 'meta', '_journal.json'))) {
    throw new Error(`Pasta de migrations não encontrada: ${migrationsFolder}`);
  }
  migrate(opened.db, { migrationsFolder });
}

/** Lê ou cria o identificador deste computador. */
export function ensureDeviceId(sqlite: Database.Database, generate: () => string): string {
  const row = sqlite.prepare("select value from app_meta where key = 'device_id'").get() as { value: string } | undefined;
  if (row) return row.value;
  const id = generate();
  sqlite.prepare("insert into app_meta (key, value) values ('device_id', ?)").run(id);
  return id;
}

export function tableCounts(sqlite: Database.Database): Record<string, number> {
  const tables = sqlite
    .prepare("select name from sqlite_master where type='table' and name not like 'sqlite_%' and name not like '__drizzle%' order by name")
    .all() as { name: string }[];
  const counts: Record<string, number> = {};
  for (const { name } of tables) {
    counts[name] = (sqlite.prepare(`select count(*) as n from "${name.replace(/"/g, '""')}"`).get() as { n: number }).n;
  }
  return counts;
}

export function integrityCheck(sqlite: Database.Database): string[] {
  const rows = sqlite.pragma('integrity_check') as { integrity_check: string }[];
  const problems = rows.map((r) => r.integrity_check).filter((r) => r !== 'ok');
  const fk = sqlite.pragma('foreign_key_check') as unknown[];
  if (fk.length > 0) problems.push(`${fk.length} vínculo(s) entre tabelas inválido(s).`);
  return problems;
}
