import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

let logDir: string | null = null;

export function setLogDir(dir: string): void {
  mkdirSync(dir, { recursive: true });
  logDir = dir;
}

function write(level: string, message: string, extra?: unknown): void {
  const line = `${new Date().toISOString()} [${level}] ${message}${extra ? ' ' + (extra instanceof Error ? extra.stack : JSON.stringify(extra)) : ''}\n`;
  if (level === 'ERRO') console.error(line.trim());
  else console.log(line.trim());
  if (!logDir) return;
  try {
    appendFileSync(join(logDir, `enova-${new Date().toISOString().slice(0, 7)}.log`), line, 'utf8');
  } catch {
    /* log nunca deve derrubar o programa */
  }
}

export const log = {
  info: (m: string, e?: unknown) => write('INFO', m, e),
  warn: (m: string, e?: unknown) => write('AVISO', m, e),
  error: (m: string, e?: unknown) => write('ERRO', m, e),
};
