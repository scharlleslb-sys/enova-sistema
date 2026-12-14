import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';
import yazl from 'yazl';

export async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}

export interface ZipInput {
  /** Caminho dentro do zip (sempre com "/"). */
  name: string;
  /** Arquivo no disco, ou conteúdo em memória. */
  path?: string;
  content?: Buffer;
}

export async function writeZip(target: string, entries: ZipInput[]): Promise<void> {
  const zip = new yazl.ZipFile();
  for (const e of entries) {
    if (e.path) zip.addFile(e.path, e.name);
    else zip.addBuffer(e.content ?? Buffer.alloc(0), e.name);
  }
  zip.end();
  await pipeline(zip.outputStream as unknown as Readable, createWriteStream(target));
}

function openZip(path: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) =>
    yauzl.open(path, { lazyEntries: true, autoClose: false }, (err, zip) => (err || !zip ? reject(err) : resolve(zip))),
  );
}

function openEntry(zip: yauzl.ZipFile, entry: yauzl.Entry): Promise<Readable> {
  return new Promise((resolve, reject) =>
    zip.openReadStream(entry, (err, stream) => (err || !stream ? reject(err) : resolve(stream))),
  );
}

/**
 * Percorre as entradas do zip em ordem. O callback recebe o stream do conteúdo
 * e deve consumi-lo por completo.
 */
export async function walkZip(path: string, onEntry: (name: string, stream: Readable) => Promise<void>): Promise<void> {
  const zip = await openZip(path);
  try {
    await new Promise<void>((resolve, reject) => {
      zip.on('error', reject);
      zip.on('end', () => resolve());
      zip.on('entry', (entry: yauzl.Entry) => {
        if (/\/$/.test(entry.fileName)) {
          zip.readEntry();
          return;
        }
        if (entry.fileName.includes('..') || entry.fileName.startsWith('/') || /^[a-zA-Z]:/.test(entry.fileName)) {
          reject(new Error(`Caminho inválido no backup: ${entry.fileName}`));
          return;
        }
        openEntry(zip, entry)
          .then((stream) => onEntry(entry.fileName, stream))
          .then(() => zip.readEntry())
          .catch(reject);
      });
      zip.readEntry();
    });
  } finally {
    zip.close();
  }
}

export async function readStreamToBuffer(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}
