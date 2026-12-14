import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, rename, rm, stat, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import Database from 'better-sqlite3';
import type { BackupInspectDTO, BackupManifest } from '@enova/contracts';
import { integrityCheck, tableCounts } from '@enova/data';
import { readStreamToBuffer, sha256File, walkZip, writeZip, type ZipInput } from './zip';

/** Pastas da pasta de dados que entram no backup (além do banco). */
export const BACKUP_FOLDERS = [
  'Fotografias',
  'Documentos',
  'Clientes',
  'Equipamentos',
  'OrdensServico',
  'Laudos',
  'Garantias',
  'Relatorios',
  'Empresa',
];
const DB_ENTRY = 'database/enova.db';
const MANIFEST_ENTRY = 'manifest.json';

export interface CreateBackupOptions {
  sqlite: Database.Database;
  dataDir: string;
  destinationDir: string;
  kind: 'manual' | 'automatico' | 'pre_migracao' | 'pre_restauracao';
  appVersion: string;
  schemaVersion: string;
  deviceId: string;
  createdBy: string | null;
  note?: string | null;
  now?: Date;
}

export interface CreatedBackup {
  filePath: string;
  sizeBytes: number;
  manifest: BackupManifest;
  inspect: BackupInspectDTO;
}

async function listFiles(root: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(dir: string) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = join(dir, e.name);
      if (e.isDirectory()) await walk(full);
      else if (e.isFile()) out.push(full);
    }
  }
  await walk(root);
  return out;
}

const toZipPath = (p: string) => p.split(sep).join('/');
const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

/** Gera um arquivo .enova com banco, arquivos e manifesto, e confere o resultado. */
export async function createBackup(opts: CreateBackupOptions): Promise<CreatedBackup> {
  const now = opts.now ?? new Date();
  const work = await mkdtemp(join(tmpdir(), 'enova-backup-'));
  try {
    const dbCopy = join(work, 'enova.db');
    await opts.sqlite.backup(dbCopy);

    const copy = new Database(dbCopy, { readonly: true });
    let counts: Record<string, number>;
    try {
      const problems = integrityCheck(copy);
      if (problems.length) throw new Error(`O banco apresentou problemas de integridade: ${problems.join('; ')}`);
      counts = tableCounts(copy);
    } finally {
      copy.close();
    }

    const entries: ZipInput[] = [{ name: DB_ENTRY, path: dbCopy }];
    const files: BackupManifest['files'] = [{ path: DB_ENTRY, size: (await stat(dbCopy)).size, sha256: await sha256File(dbCopy) }];
    for (const folder of BACKUP_FOLDERS) {
      for (const full of await listFiles(join(opts.dataDir, folder))) {
        const name = `files/${toZipPath(relative(opts.dataDir, full))}`;
        entries.push({ name, path: full });
        files.push({ path: name, size: (await stat(full)).size, sha256: await sha256File(full) });
      }
    }

    const manifest: BackupManifest = {
      format: 'enova-backup',
      formatVersion: 1,
      createdAt: now.toISOString(),
      createdBy: opts.createdBy,
      appVersion: opts.appVersion,
      schemaVersion: opts.schemaVersion,
      deviceId: opts.deviceId,
      note: opts.note ?? null,
      tableCounts: counts,
      files,
    };
    entries.unshift({ name: MANIFEST_ENTRY, content: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') });

    await mkdir(opts.destinationDir, { recursive: true });
    const finalPath = join(opts.destinationDir, `ENOVA-backup-${stamp(now)}-${opts.kind}.enova`);
    const partial = `${finalPath}.parcial`;
    await writeZip(partial, entries);
    await rename(partial, finalPath);

    const inspect = await inspectBackup(finalPath);
    if (!inspect.valid) throw new Error(`O backup gerado não passou na verificação: ${inspect.problems.join('; ')}`);
    return { filePath: finalPath, sizeBytes: (await stat(finalPath)).size, manifest, inspect };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

function hashingCopy(target: string) {
  const hash = createHash('sha256');
  let size = 0;
  const tap = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      hash.update(chunk);
      size += chunk.length;
      cb(null, chunk);
    },
  });
  return { tap, out: createWriteStream(target), result: () => ({ sha256: hash.digest('hex'), size }) };
}

/**
 * Confere um backup: manifesto, hash de cada arquivo e integridade do banco.
 * Se `extractTo` for informado, também extrai o conteúdo para essa pasta.
 */
export async function inspectBackup(filePath: string, extractTo?: string): Promise<BackupInspectDTO> {
  const problems: string[] = [];
  let manifest: BackupManifest | null = null;
  const seen = new Map<string, { sha256: string; size: number }>();
  const work = extractTo ?? (await mkdtemp(join(tmpdir(), 'enova-inspect-')));
  try {
    await walkZip(filePath, async (name, stream) => {
      if (name === MANIFEST_ENTRY) {
        try {
          manifest = JSON.parse((await readStreamToBuffer(stream)).toString('utf8')) as BackupManifest;
        } catch {
          problems.push('Manifesto ilegível.');
        }
        return;
      }
      const isDb = name === DB_ENTRY;
      if (!isDb && !extractTo) {
        const hash = createHash('sha256');
        let size = 0;
        for await (const chunk of stream) {
          hash.update(chunk as Buffer);
          size += (chunk as Buffer).length;
        }
        seen.set(name, { sha256: hash.digest('hex'), size });
        return;
      }
      const target = join(work, ...name.split('/'));
      await mkdir(dirname(target), { recursive: true });
      const c = hashingCopy(target);
      await pipeline(stream, c.tap, c.out);
      seen.set(name, c.result());
    });
  } catch (e) {
    problems.push(`Arquivo de backup inválido ou corrompido: ${(e as Error).message}`);
  }

  const m = manifest as BackupManifest | null;
  if (!m) {
    if (!problems.length) problems.push('Este arquivo não é um backup do ENOVA (manifesto ausente).');
  } else if (m.format !== 'enova-backup') {
    problems.push('Este arquivo não é um backup do ENOVA.');
  } else {
    for (const f of m.files) {
      const got = seen.get(f.path);
      if (!got) problems.push(`Arquivo ausente no backup: ${f.path}`);
      else if (got.sha256 !== f.sha256 || got.size !== f.size) problems.push(`Arquivo alterado ou corrompido: ${f.path}`);
    }
    for (const name of seen.keys()) {
      if (!m.files.some((f) => f.path === name)) problems.push(`Arquivo não previsto no manifesto: ${name}`);
    }
    if (seen.has(DB_ENTRY)) {
      const db = new Database(join(work, 'database', 'enova.db'), { readonly: true });
      try {
        problems.push(...integrityCheck(db));
        const counts = tableCounts(db);
        for (const [table, n] of Object.entries(m.tableCounts)) {
          if (counts[table] !== n) problems.push(`Quantidade de registros diferente em ${table}.`);
        }
      } catch (e) {
        problems.push(`Banco de dados do backup não pôde ser aberto: ${(e as Error).message}`);
      } finally {
        db.close();
      }
    }
  }
  if (!extractTo) await rm(work, { recursive: true, force: true });
  return { filePath, valid: problems.length === 0, problems, manifest: m };
}

/**
 * Restaura um backup na pasta de dados. O banco deve estar FECHADO.
 * Arquivos atuais que não existem no backup são mantidos (nada é apagado).
 * O banco atual é guardado como Database/enova.db.antes-da-restauracao-<data>.
 */
export async function applyRestore(filePath: string, dataDir: string, now = new Date()): Promise<BackupManifest> {
  const staging = join(dataDir, `.restauracao-${randomUUID()}`);
  await mkdir(staging, { recursive: true });
  try {
    const result = await inspectBackup(filePath, staging);
    if (!result.valid || !result.manifest) throw new Error(`Backup inválido: ${result.problems.join('; ')}`);

    const dbDir = join(dataDir, 'Database');
    await mkdir(dbDir, { recursive: true });
    const current = join(dbDir, 'enova.db');
    const previous = join(dbDir, `enova.db.antes-da-restauracao-${stamp(now)}`);
    let moved = false;
    try {
      await rename(current, previous);
      moved = true;
    } catch {
      /* não havia banco */
    }
    try {
      for (const suffix of ['-wal', '-shm']) await unlink(current + suffix).catch(() => undefined);
      await copyFile(join(staging, 'database', 'enova.db'), current);
    } catch (e) {
      // Falhou ao colocar o banco do backup: devolve o banco anterior.
      if (moved) await rename(previous, current).catch(() => undefined);
      throw e;
    }

    for (const f of result.manifest.files) {
      if (!f.path.startsWith('files/')) continue;
      const rel = f.path.slice('files/'.length).split('/');
      const target = join(dataDir, ...rel);
      await mkdir(dirname(target), { recursive: true });
      await copyFile(join(staging, ...f.path.split('/')), target);
    }
    return result.manifest;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
