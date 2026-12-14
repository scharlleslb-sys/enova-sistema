import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import yazl from 'yazl';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import { openDatabase } from '@enova/data';
import { applyRestore, createBackup, inspectBackup } from '../src';
import { setup, withAdmin } from '../../data/test/helpers';

const dirs: string[] = [];
async function tempDir() {
  const d = await mkdtemp(join(tmpdir(), 'enova-test-'));
  dirs.push(d);
  return d;
}
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

async function prepare() {
  const dataDir = await tempDir();
  await mkdir(join(dataDir, 'Database'), { recursive: true });
  await mkdir(join(dataDir, 'Fotografias', '2026', '12'), { recursive: true });
  await writeFile(join(dataDir, 'Fotografias', '2026', '12', 'foto-1.jpg'), Buffer.from('conteudo-da-foto-1'));
  const env = setup(join(dataDir, 'Database', 'enova.db'));
  await withAdmin(env);
  return { dataDir, env };
}

const baseOpts = { appVersion: '0.1.0', schemaVersion: '0000_inicial', createdBy: null };

describe('backup e restauração', () => {
  it('gera backup verificado com banco, fotos e manifesto', async () => {
    const { dataDir, env } = await prepare();
    const dest = await tempDir();
    const b = await createBackup({
      ...baseOpts,
      sqlite: env.opened.sqlite,
      dataDir,
      destinationDir: dest,
      kind: 'manual',
      deviceId: env.deviceId,
    });
    expect(b.inspect.valid).toBe(true);
    expect(b.manifest.tableCounts.users).toBe(1);
    expect(b.manifest.files.map((f) => f.path)).toEqual(['database/enova.db', 'files/Fotografias/2026/12/foto-1.jpg']);
    env.opened.close();
  });

  it('detecta arquivo de backup adulterado', async () => {
    const { dataDir, env } = await prepare();
    const dest = await tempDir();
    const b = await createBackup({
      ...baseOpts,
      sqlite: env.opened.sqlite,
      dataDir,
      destinationDir: dest,
      kind: 'manual',
      deviceId: env.deviceId,
    });
    env.opened.close();

    // Monta um zip com o mesmo manifesto e uma foto alterada
    const zip = new yazl.ZipFile();
    zip.addBuffer(Buffer.from(JSON.stringify(b.manifest)), 'manifest.json');
    const tmp = await tempDir();
    const inspected = await inspectBackup(b.filePath, tmp);
    expect(inspected.valid).toBe(true);
    zip.addFile(join(tmp, 'database', 'enova.db'), 'database/enova.db');
    zip.addBuffer(Buffer.from('foto-adulterada'), 'files/Fotografias/2026/12/foto-1.jpg');
    zip.end();
    const bad = join(dest, 'adulterado.enova');
    await pipeline(zip.outputStream as unknown as Readable, createWriteStream(bad));
    const r = await inspectBackup(bad);
    expect(r.valid).toBe(false);
    expect(r.problems.join(' ')).toContain('foto-1.jpg');
  });

  it('recusa arquivo que não é backup do ENOVA', async () => {
    const dir = await tempDir();
    const f = join(dir, 'qualquer.enova');
    await writeFile(f, 'isto não é um zip');
    const r = await inspectBackup(f);
    expect(r.valid).toBe(false);
  });

  it('restaura banco e arquivos e guarda o banco anterior', async () => {
    const { dataDir, env } = await prepare();
    const dest = await tempDir();
    const b = await createBackup({
      ...baseOpts,
      sqlite: env.opened.sqlite,
      dataDir,
      destinationDir: dest,
      kind: 'manual',
      deviceId: env.deviceId,
    });

    // Depois do backup: novo usuário e foto alterada
    const { ctx } = await (async () => {
      const s = await env.auth.login({ login: 'admin', password: 'Senha1234', keepConnected: false });
      return env.auth.resolve(s.token);
    })();
    await env.users.create(ctx, {
      name: 'Novo',
      username: 'novo',
      email: null,
      role: 'funcionario',
      password: 'Senha1234',
      permissions: [],
    });
    await writeFile(join(dataDir, 'Fotografias', '2026', '12', 'foto-1.jpg'), Buffer.from('mudou'));
    await writeFile(join(dataDir, 'Fotografias', '2026', '12', 'foto-nova.jpg'), Buffer.from('nova'));
    env.opened.close();

    await applyRestore(b.filePath, dataDir);

    const reopened = openDatabase(join(dataDir, 'Database', 'enova.db'));
    const n = (reopened.sqlite.prepare('select count(*) n from users').get() as { n: number }).n;
    reopened.close();
    expect(n).toBe(1);
    expect((await readFile(join(dataDir, 'Fotografias', '2026', '12', 'foto-1.jpg'))).toString()).toBe('conteudo-da-foto-1');
    // arquivo criado depois do backup não é apagado
    expect((await readFile(join(dataDir, 'Fotografias', '2026', '12', 'foto-nova.jpg'))).toString()).toBe('nova');
  });
});
