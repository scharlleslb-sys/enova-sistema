import { app } from 'electron';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { networkInterfaces, tmpdir } from 'node:os';
import { basename, extname, join, normalize, sep } from 'node:path';
import { MOBILE_DEFAULT_PORT, type MobileAccessDTO, type Result } from '@enova/contracts';
import { errors } from '@enova/core';
import { dispatch, fileSink, resolveSession, toError, type TokenStore } from './ipc';
import type { Runtime } from './runtime';
import { log } from './log';

/**
 * Acesso pelo celular, só na rede da loja.
 * O ENOVA do computador atende o navegador do celular: a mesma tela, as mesmas regras e o mesmo login.
 * Nada vai para a internet. Só aceita endereços de rede local (192.168.x.x, 10.x.x.x, 172.16–31.x.x).
 */

const KEY_ENABLED = 'mobile.enabled';
const KEY_PORT = 'mobile.port';

/** Operações que o celular nunca pode chamar (mexem no computador, não nos dados da loja). */
const DENIED = [/^backup\./, /^importer\./, /^updates\./, /^mobile\./, /^system\.setupAdmin$/];

/** Prefixo dos arquivos enviados pelo celular (fotos e anexos). Só esses caminhos entram nas operações. */
const UPLOAD_PREFIX = 'celular:';
const MAX_UPLOAD = 50 * 1024 * 1024;
const FILE_TTL_MS = 15 * 60 * 1000;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.pdf': 'application/pdf',
  '.csv': 'text/csv; charset=utf-8',
};

let server: Server | null = null;
let current: { port: number; error: string | null } = { port: MOBILE_DEFAULT_PORT, error: null };
let getRuntime: () => Runtime = () => {
  throw new Error('runtime');
};

const uploadDir = () => join(tmpdir(), 'ENOVA-celular');
/** Arquivos gerados para o celular baixar: id aleatório → caminho no computador. */
const downloads = new Map<string, { path: string; expires: number }>();

/** Endereço de rede local (IPv4 privado ou o próprio computador). */
export function isLocalAddress(addr: string | undefined): boolean {
  if (!addr) return false;
  const a = addr.replace(/^::ffff:/, '');
  if (a === '::1' || a === '127.0.0.1') return true;
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(a);
  if (!m) return false;
  const [x, y] = [Number(m[1]), Number(m[2])];
  return x === 10 || x === 127 || (x === 192 && y === 168) || (x === 172 && y >= 16 && y <= 31);
}

function localUrls(port: number): string[] {
  const out: string[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const i of list ?? []) {
      if (i.family === 'IPv4' && !i.internal && isLocalAddress(i.address)) out.push(`http://${i.address}:${port}`);
    }
  }
  return out;
}

async function readSettings(rt: Runtime) {
  const enabled = (await rt.uow.read.settings.get<boolean>(KEY_ENABLED)) ?? false;
  const port = (await rt.uow.read.settings.get<number>(KEY_PORT)) ?? MOBILE_DEFAULT_PORT;
  return { enabled, port };
}

export async function mobileStatus(rt: Runtime): Promise<MobileAccessDTO> {
  const { enabled, port } = await readSettings(rt);
  const running = !!server?.listening;
  return { enabled, port, urls: running ? localUrls(current.port) : [], running, error: enabled ? current.error : null };
}

export async function saveMobileSettings(rt: Runtime, actor: { actorId: string; deviceId: string }, enabled: boolean, port: number) {
  const at = new Date();
  await rt.uow.run(async (repos) => {
    await repos.settings.set(KEY_ENABLED, enabled, { ...actor, at });
    await repos.settings.set(KEY_PORT, port, { ...actor, at });
  });
  await applyMobileSettings(rt);
  return mobileStatus(rt);
}

/** Liga ou desliga o atendimento conforme as Configurações. */
export async function applyMobileSettings(rt: Runtime): Promise<void> {
  const { enabled, port } = await readSettings(rt);
  if (server && (!enabled || current.port !== port)) await stop();
  if (!enabled || server) return;
  current = { port, error: null };
  await new Promise<void>((resolve) => {
    const s = createServer((req, res) => void handle(req, res));
    s.on('error', (e: NodeJS.ErrnoException) => {
      current.error =
        e.code === 'EADDRINUSE'
          ? `A porta ${port} já está sendo usada por outro programa. Escolha outra porta.`
          : `Não foi possível ligar o acesso pelo celular: ${e.message}`;
      log.error('Acesso pelo celular', e);
      server = null;
      resolve();
    });
    s.listen(port, '0.0.0.0', () => {
      server = s;
      log.info(`Acesso pelo celular ligado na porta ${port}: ${localUrls(port).join(', ') || 'sem rede local'}`);
      resolve();
    });
  });
}

async function stop(): Promise<void> {
  const s = server;
  server = null;
  if (!s) return;
  // Fecha também as conexões abertas pelo celular; senão o ENOVA demora a sair (e o instalador fica esperando).
  const closed = new Promise<void>((r) => s.close(() => r()));
  s.closeAllConnections();
  await Promise.race([closed, new Promise<void>((r) => setTimeout(r, 2000))]);
}

export async function startMobileServer(rtGetter: () => Runtime): Promise<void> {
  getRuntime = rtGetter;
  await rm(uploadDir(), { recursive: true, force: true }).catch(() => undefined);
  try {
    await applyMobileSettings(rtGetter());
  } catch (e) {
    log.error('Acesso pelo celular', e);
  }
}

export async function stopMobileServer(): Promise<void> {
  await stop();
}

// ---------- Requisições ----------

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': typeof body === 'string' || Buffer.isBuffer(body) ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(data);
}

async function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw errors.validation('Arquivo grande demais (máximo de 50 MB).');
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

const bearer = (req: IncomingMessage) => {
  const h = req.headers.authorization;
  return h?.startsWith('Bearer ') ? h.slice(7) : null;
};

/** Troca "celular:<id>" pelo arquivo enviado. Qualquer outro caminho do computador é recusado. */
function translatePaths(value: unknown, key = ''): unknown {
  if (Array.isArray(value)) return value.map((v) => translatePaths(v, key));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, translatePaths(v, k)]));
  }
  if (typeof value === 'string' && /^(filePaths?|path)$/.test(key)) {
    if (!value.startsWith(UPLOAD_PREFIX)) throw errors.forbidden('O celular só pode usar arquivos enviados por ele.');
    const id = value.slice(UPLOAD_PREFIX.length);
    if (!/^[a-f0-9]{32}(\.[a-z0-9]{1,5})?$/.test(id)) throw errors.forbidden('Arquivo inválido.');
    return join(uploadDir(), id);
  }
  return value;
}

function registerDownload(path: string): string {
  const now = Date.now();
  for (const [k, v] of downloads) if (v.expires < now) downloads.delete(k);
  const id = randomBytes(16).toString('hex');
  downloads.set(id, { path, expires: now + FILE_TTL_MS });
  return `/arquivo/${id}/${encodeURIComponent(basename(path))}`;
}

async function handleCall(req: IncomingMessage, res: ServerResponse) {
  const rt = getRuntime();
  let token = bearer(req);
  const store: TokenStore = {
    get: () => token,
    set: (t) => {
      token = t;
    },
    clear: () => {
      token = null;
    },
  };
  let result: Result<unknown>;
  const sink = { files: [] as string[] };
  try {
    const { name, input } = JSON.parse((await readBody(req, 2 * 1024 * 1024)).toString('utf8')) as { name: string; input: unknown };
    if (typeof name !== 'string' || DENIED.some((r) => r.test(name))) throw errors.forbidden('Esta função só funciona no computador.');
    const translated = translatePaths(input ?? undefined);
    result = await fileSink.run(sink, () => dispatch(rt, store, name, translated));
  } catch (e) {
    result = { ok: false, error: toError(e) };
  }
  send(res, 200, { ...result, token, files: sink.files.map(registerDownload) });
}

async function handleUpload(req: IncomingMessage, res: ServerResponse, url: URL) {
  const rt = getRuntime();
  try {
    await resolveSession(rt, bearer(req));
    const ext =
      extname(url.searchParams.get('nome') ?? '')
        .toLowerCase()
        .replace(/[^.a-z0-9]/g, '')
        .slice(0, 6) || '.jpg';
    const body = await readBody(req, MAX_UPLOAD);
    if (!body.length) throw errors.validation('Arquivo vazio.');
    await mkdir(uploadDir(), { recursive: true });
    const id = randomBytes(16).toString('hex') + ext;
    await writeFile(join(uploadDir(), id), body);
    send(res, 200, { ok: true, data: { path: UPLOAD_PREFIX + id, sizeBytes: body.length } });
  } catch (e) {
    send(res, 200, { ok: false, error: toError(e) });
  }
}

async function serveFile(res: ServerResponse, path: string, download?: string) {
  const info = await stat(path).catch(() => null);
  if (!info?.isFile()) return send(res, 404, 'Não encontrado.');
  const headers: Record<string, string> = {
    'Content-Type': MIME[extname(path).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': String(info.size),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': download ? 'no-store' : 'no-cache',
  };
  if (download) headers['Content-Disposition'] = `inline; filename*=UTF-8''${encodeURIComponent(download)}`;
  res.writeHead(200, headers);
  createReadStream(path).pipe(res);
}

/** Pasta da tela compilada (a mesma do aplicativo do Windows). */
const rendererDir = () => join(__dirname, '../renderer');

async function handle(req: IncomingMessage, res: ServerResponse) {
  try {
    if (!isLocalAddress(req.socket.remoteAddress)) return send(res, 403, 'Acesso permitido só pela rede da loja.');
    const url = new URL(req.url ?? '/', 'http://enova');
    if (req.method === 'POST' && url.pathname === '/api/call') return await handleCall(req, res);
    if (req.method === 'POST' && url.pathname === '/api/upload') return await handleUpload(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Método não permitido.');

    const dl = /^\/arquivo\/([a-f0-9]{32})\//.exec(url.pathname);
    if (dl) {
      const entry = downloads.get(dl[1]!);
      if (!entry || entry.expires < Date.now()) return send(res, 404, 'Este link expirou. Gere o documento de novo.');
      return await serveFile(res, entry.path, basename(entry.path));
    }

    if (url.pathname === '/' || url.pathname === '/index.html') {
      const html = await readFile(join(rendererDir(), 'mobile.html'), 'utf8');
      return send(res, 200, html.replace('%ENOVA_VERSION%', app.getVersion()), {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
      });
    }
    const root = rendererDir();
    const target = normalize(join(root, decodeURIComponent(url.pathname)));
    if (!target.startsWith(root + sep)) return send(res, 404, 'Não encontrado.');
    return await serveFile(res, target);
  } catch (e) {
    log.error('Acesso pelo celular', e);
    if (!res.headersSent) send(res, 500, 'Erro no computador. Veja o log do ENOVA.');
  }
}
