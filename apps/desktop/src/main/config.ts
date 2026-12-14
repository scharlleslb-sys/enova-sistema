import { app } from 'electron';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Subpastas da pasta de dados do ENOVA. */
export const DATA_FOLDERS = [
  'Database',
  'Backups',
  'Clientes',
  'Equipamentos',
  'OrdensServico',
  'Fotografias',
  'Laudos',
  'Garantias',
  'Relatorios',
  'Documentos',
  'Empresa',
  'Logs',
];

interface LocalConfig {
  dataDir: string;
}

/** Arquivo pequeno em %APPDATA%\ENOVA que guarda só o caminho da pasta de dados. */
const configPath = () => join(app.getPath('userData'), 'config.json');

export function defaultDataDir(): string {
  return join(app.getPath('documents'), 'ENOVA');
}

export function readConfig(): LocalConfig {
  // Usado pelos testes automáticos para isolar os dados.
  if (process.env.ENOVA_DATA_DIR) return { dataDir: process.env.ENOVA_DATA_DIR };
  try {
    const parsed = JSON.parse(readFileSync(configPath(), 'utf8')) as Partial<LocalConfig>;
    if (parsed.dataDir) return { dataDir: parsed.dataDir };
  } catch {
    /* primeira execução */
  }
  return { dataDir: defaultDataDir() };
}

export function writeConfig(config: LocalConfig): void {
  mkdirSync(app.getPath('userData'), { recursive: true });
  writeFileSync(configPath(), JSON.stringify(config, null, 2), 'utf8');
}

export function ensureDataFolders(dataDir: string): void {
  for (const folder of DATA_FOLDERS) mkdirSync(join(dataDir, folder), { recursive: true });
}

export function databasePath(dataDir: string): string {
  return join(dataDir, 'Database', 'enova.db');
}

export function migrationsFolder(): string {
  // Empacotado: resources/migrations. Desenvolvimento: packages/data/migrations.
  const packaged = join(process.resourcesPath, 'migrations');
  if (app.isPackaged && existsSync(packaged)) return packaged;
  return join(app.getAppPath(), '..', '..', 'packages', 'data', 'migrations');
}
