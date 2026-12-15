import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import yauzl from 'yauzl';
import { formatMoney, type ShImportResultDTO, type ShPreviewDTO } from '@enova/contracts';
import { AppError, errors, newId, recordAudit, type ActorContext } from '@enova/core';
import {
  importShOficina,
  previewShOficina,
  readShOficina,
  registerShFile,
  wipeBusinessData,
  type ShFile,
  type ShSnapshot,
} from '@enova/data';
import type { Runtime } from './runtime';
import { log } from './log';

/** Último backup lido (a prévia e a importação usam o mesmo, sem ler o arquivo duas vezes). */
let cache: { path: string; mtimeMs: number; snapshot: ShSnapshot } | null = null;

function readZip(path: string): Promise<{ mdb: Buffer | null; files: ShFile[] }> {
  return new Promise((resolve, reject) => {
    // decodeStrings: false: o SHOficina grava o caminho absoluto (C:/...), que o yauzl recusaria.
    yauzl.open(path, { lazyEntries: true, decodeStrings: false }, (err, zip) => {
      if (err || !zip) return reject(err ?? new Error('Não foi possível abrir o arquivo compactado.'));
      let mdb: Buffer | null = null;
      const files: ShFile[] = [];
      zip.on('error', reject);
      zip.on('end', () => resolve({ mdb, files }));
      zip.on('entry', (entry: yauzl.Entry) => {
        const name = (entry.fileName as unknown as Buffer).toString('utf8').replace(/\\/g, '/');
        const isMdb = /(^|\/)dados\.mdb$/i.test(name);
        const isFile = /(^|\/)fotos\/[^/]+$/i.test(name);
        if (/\/$/.test(name) || (!isMdb && !isFile)) return zip.readEntry();
        zip.openReadStream(entry, (e, stream) => {
          if (e || !stream) return reject(e ?? new Error('Falha ao ler o arquivo compactado.'));
          const chunks: Buffer[] = [];
          stream.on('data', (c: Buffer) => chunks.push(c));
          stream.on('error', reject);
          stream.on('end', () => {
            const data = Buffer.concat(chunks);
            if (isMdb) mdb = data;
            else files.push({ name: basename(name), data });
            zip.readEntry();
          });
        });
      });
      zip.readEntry();
    });
  });
}

/** Lê o backup do SHOficina (.zip com Dados.MDB e Fotos, ou o próprio Dados.MDB). O arquivo original não é alterado. */
export async function loadShBackup(path: string): Promise<ShSnapshot> {
  let info;
  try {
    info = await stat(path);
  } catch {
    throw errors.validation('Arquivo não encontrado.');
  }
  if (cache && cache.path === path && cache.mtimeMs === info.mtimeMs) return cache.snapshot;
  const ext = extname(path).toLowerCase();
  let snapshot: ShSnapshot;
  try {
    if (ext === '.zip') {
      const { mdb, files } = await readZip(path);
      if (!mdb) throw errors.validation('O arquivo compactado não tem o banco do SHOficina (Dados.MDB).');
      snapshot = readShOficina(mdb, files);
    } else if (ext === '.mdb') {
      snapshot = readShOficina(await readFile(path));
    } else throw errors.validation('Escolha o backup do SHOficina (.zip) ou o arquivo Dados.MDB.');
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw errors.validation(e instanceof Error ? e.message : 'Não foi possível ler o backup do SHOficina.');
  }
  cache = { path, mtimeMs: info.mtimeMs, snapshot };
  return snapshot;
}

export async function previewShImport(rt: Runtime, path: string): Promise<ShPreviewDTO> {
  return previewShOficina(rt.opened.db, await loadShBackup(path));
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function runShImport(
  rt: Runtime,
  ctx: ActorContext,
  path: string,
  wipeTestData: boolean,
  backup: () => Promise<{ filePath: string }>,
): Promise<ShImportResultDTO> {
  const snapshot = await loadShBackup(path);
  const before = previewShOficina(rt.opened.db, snapshot);
  const hasTestData =
    before.existing.orders - before.existing.alreadyImported > 0 ||
    (before.existing.customers > 0 && before.existing.alreadyImported === 0);
  if (hasTestData && !wipeTestData)
    throw errors.invalidState(
      'O ENOVA já tem clientes ou OS cadastrados. Para manter os números das OS do SHOficina, marque a opção de apagar os dados de teste.',
    );

  // Backup completo antes de mexer em qualquer coisa.
  const b = await backup();
  let wiped = false;
  if (wipeTestData && hasTestData) {
    const w = wipeBusinessData(rt.opened);
    wiped = true;
    log.info('Dados de teste apagados antes da importação do SHOficina', w.deleted);
  }

  const ictx = { userId: ctx.userId, userName: ctx.userName, deviceId: rt.deviceId, now: new Date() };
  const res = importShOficina(rt.opened, snapshot, ictx);

  // Fotos e PDFs: copiados para a pasta de dados e registrados um a um.
  const tmp = await mkdtemp(join(tmpdir(), 'enova-sh-'));
  let filesCopied = 0;
  const filesFailed: string[] = [];
  try {
    for (const task of res.fileTasks) {
      try {
        const isJpeg = task.file.data[0] === 0xff && task.file.data[1] === 0xd8;
        const isPng = task.file.data[0] === 0x89 && task.file.data[1] === 0x50;
        const ext = task.kind === 'pdf' ? '.pdf' : isJpeg ? '.jpg' : isPng ? '.png' : extname(task.file.name).toLowerCase();
        const tmpPath = join(tmp, `${newId()}${ext}`);
        await writeFile(tmpPath, task.file.data);
        if (task.kind === 'foto') {
          const stored = await rt.files.importPhoto(tmpPath, `Fotografias/Equipamentos/${task.equipmentId}`, newId());
          registerShFile(rt.opened.db, task, stored, ictx);
        } else {
          const year = new Date().getUTCFullYear();
          const stored = await rt.files.importFile(tmpPath, `OrdensServico/Anexos/${year}/OS-${task.orderNumber}`, newId());
          registerShFile(rt.opened.db, task, stored, ictx);
        }
        filesCopied += 1;
      } catch (e) {
        filesFailed.push(`${task.file.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  } finally {
    await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
  }

  await rt.uow.run((repos) =>
    recordAudit(repos, ctx, new Date(), {
      action: 'sistema.importar_shoficina',
      summary: `Importou dados do SHOficina (${res.created.map((c) => `${c.label}: ${c.quantity}`).join('; ') || 'nada novo'}).${wiped ? ' Dados de teste apagados antes.' : ''}`,
    }),
  );

  // Relatório da migração em PDF.
  let reportPath: string | null = null;
  try {
    const table = (head: string[], rows: string[][]) =>
      `<table class="items"><thead><tr>${head.map((h, i) => `<th${i > 0 && head.length === 2 ? ' class="n"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows
        .map((r) => `<tr>${r.map((c, i) => `<td${i > 0 && head.length === 2 ? ' class="n"' : ''}>${esc(c)}</td>`).join('')}</tr>`)
        .join('')}</tbody></table>`;
    const bodyHtml = `<style>
        table.items{border-collapse:collapse;width:100%;font-size:10.5px;margin-bottom:12px}
        table.items th,table.items td{border-bottom:1px solid #e5e5e5;padding:3px 4px;text-align:left;vertical-align:top}
        table.items th{color:#555;font-weight:600;background:#f6f6f6}
        table.items .n{text-align:right;white-space:nowrap}
        h3{font-size:13px;margin:12px 0 4px}
        p.note{color:#555;font-size:11px}
      </style>
      <p>Arquivo: ${esc(basename(path))}. Backup do ENOVA feito antes: ${esc(basename(b.filePath))}.${wiped ? ' Os dados de teste foram apagados antes da importação.' : ''}</p>
      <h3>O que entrou</h3>
      ${table(['Dado', 'Quantidade'], res.created.map((c) => [c.label, String(c.quantity)]).concat([['Fotos e PDFs copiados', String(filesCopied)]]))}
      <h3>Valores</h3>
      ${table(
        ['Item', 'Valor'],
        before.money.map((m) => [m.label, formatMoney(m.cents)]),
      )}
      <p class="note">Recebimentos antigos usam a forma "Não informada (SHOficina)" e não entram no caixa. OS encerradas ficam quitadas.</p>
      <h3>OS em aberto</h3>
      ${table(
        ['OS', 'Situação', 'Cliente', 'Saldo'],
        before.openOrders.map((o) => [String(o.number), o.status, o.customer, formatMoney(o.balanceCents)]),
      )}
      <h3>O que não entrou</h3>
      ${table(
        ['Registro', 'Motivo'],
        [
          ...res.skipped.map((s) => [`${s.label}${s.quantity > 1 ? ` (${s.quantity})` : ''}`, s.reason]),
          ...before.notImported
            .filter((n) => !n.label.startsWith('OS nº'))
            .map((n) => [`${n.label}${n.quantity ? ` (${n.quantity})` : ''}`, n.reason]),
          ...filesFailed.map((f) => ['Arquivo', f]),
        ],
      )}
      ${
        res.warnings.length || before.duplicates.length
          ? `<h3>Avisos</h3>${table(
              ['Aviso', ''],
              [...before.duplicates, ...res.warnings].map((w) => [w, '']),
            )}`
          : ''
      }`;
    const doc = await rt.documents.issue(ctx, {
      docType: 'migracao-shoficina',
      folder: 'Relatorios',
      title: 'Relatório da migração do SHOficina',
      subtitle: null,
      bodyHtml,
      technicianName: ctx.userName,
      internal: true,
    });
    reportPath = join(rt.dataDir, doc.relativePath);
  } catch (e) {
    log.warn('Falha ao gerar o relatório da migração', e);
  }

  return {
    created: res.created,
    skipped: res.skipped,
    warnings: [...before.duplicates, ...res.warnings],
    filesCopied,
    filesFailed,
    lastOrderNumber: res.lastOrderNumber,
    backupPath: b.filePath,
    reportPath,
    wiped,
  };
}
