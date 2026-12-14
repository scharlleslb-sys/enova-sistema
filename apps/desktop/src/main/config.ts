import { app } from 'electron';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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

/**
 * Padrão pedido pela Enova: tudo no disco do Windows, em C:\ENOVA.
 *   C:\ENOVA\Programa  → o programa (o instalador apaga e recria a cada atualização)
 *   C:\ENOVA\Dados     → banco, fotos, backups, documentos (nunca apagado pelo instalador)
 */
export function defaultDataDir(): string {
  if (process.platform === 'win32') return join(`${process.env.SystemDrive || 'C:'}\\`, 'ENOVA', 'Dados');
  return join(app.getPath('documents'), 'ENOVA');
}

/** Local usado pelas versões até a Etapa 2. */
const legacyDataDir = () => join(app.getPath('documents'), 'ENOVA');

/**
 * Primeira execução desta versão: escolhe o padrão C:\ENOVA\Dados.
 * Se já existir banco no local antigo (Documentos\ENOVA), copia tudo para o novo local
 * (a cópia antiga fica intacta, como segurança). Se não conseguir criar a pasta no C:, usa Documentos.
 */
function firstRunDataDir(): string {
  const target = defaultDataDir();
  const legacy = legacyDataDir();
  if (target === legacy) return target;
  try {
    const legacyDb = join(legacy, 'Database', 'enova.db');
    if (existsSync(legacyDb) && !existsSync(join(target, 'Database', 'enova.db'))) {
      cpSync(legacy, target, { recursive: true, errorOnExist: false, force: false });
    }
    mkdirSync(target, { recursive: true });
    writeConfig({ dataDir: target });
    return target;
  } catch {
    return existsSync(legacy) ? legacy : target;
  }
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
  return { dataDir: firstRunDataDir() };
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
