import { app, safeStorage } from 'electron';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Guarda o token da sessão em memória. Com "Manter conectado", também grava
 * o token criptografado pelo Windows (DPAPI) para reabrir já conectado.
 */
export class SessionStore {
  private token: string | null = null;
  private readonly file = join(app.getPath('userData'), 'sessao.bin');

  get(): string | null {
    return this.token;
  }

  set(token: string, persist: boolean): void {
    this.token = token;
    if (persist && safeStorage.isEncryptionAvailable()) {
      writeFileSync(this.file, safeStorage.encryptString(token));
    } else {
      this.clearPersisted();
    }
  }

  clear(): void {
    this.token = null;
    this.clearPersisted();
  }

  restore(): void {
    try {
      if (!safeStorage.isEncryptionAvailable()) return;
      this.token = safeStorage.decryptString(readFileSync(this.file));
    } catch {
      this.token = null;
    }
  }

  private clearPersisted(): void {
    rmSync(this.file, { force: true });
  }
}
