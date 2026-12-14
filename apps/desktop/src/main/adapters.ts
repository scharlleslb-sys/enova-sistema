import { BrowserWindow, nativeImage, net } from 'electron';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize, sep } from 'node:path';
import type { CepDTO } from '@enova/contracts';
import { errors, type CepLookup, type FileStorage, type PdfRenderer, type StoredImage } from '@enova/core';
import { newId } from '@enova/core';

const IMAGE_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_SIDE = 2400;

/** Lê uma imagem e devolve uma pré-visualização sem salvar nada. */
export async function previewImage(path: string): Promise<{ path: string; dataUrl: string; width: number; height: number }> {
  const ext = extname(path).toLowerCase();
  if (!IMAGE_TYPES[ext]) throw errors.validation('Use uma imagem PNG ou JPG.');
  const info = await stat(path);
  if (info.size > MAX_IMAGE_BYTES) throw errors.validation('A imagem passa de 10 MB. Use um arquivo menor.');
  const img = nativeImage.createFromPath(path);
  if (img.isEmpty()) throw errors.validation('Não foi possível abrir esta imagem.');
  const { width, height } = img.getSize();
  return { path, dataUrl: img.toDataURL(), width, height };
}

/** Arquivos na pasta de dados do ENOVA. Nunca grava fora dela. */
export class DataFolderStorage implements FileStorage {
  constructor(private readonly dataDir: string) {}

  private resolve(relativePath: string): string {
    const full = normalize(join(this.dataDir, ...relativePath.split('/')));
    if (!full.startsWith(normalize(this.dataDir + sep))) throw errors.forbidden('Caminho fora da pasta de dados.');
    return full;
  }

  async importImage(sourcePath: string, folder: string, baseName: string): Promise<StoredImage> {
    await previewImage(sourcePath);
    let img = nativeImage.createFromPath(sourcePath);
    const size = img.getSize();
    // Reduz imagens muito grandes mantendo a proporção. Nunca distorce.
    if (Math.max(size.width, size.height) > MAX_SIDE) {
      img = size.width >= size.height ? img.resize({ width: MAX_SIDE, quality: 'best' }) : img.resize({ height: MAX_SIDE, quality: 'best' });
    }
    const bytes = img.toPNG();
    const { width, height } = img.getSize();
    const relativePath = `${folder}/${baseName}.png`;
    const full = this.resolve(relativePath);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, bytes);
    return { relativePath, mimeType: 'image/png', width, height, sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  }

  async readDataUrl(relativePath: string, mimeType: string): Promise<string | null> {
    try {
      const bytes = await readFile(this.resolve(relativePath));
      return `data:${mimeType};base64,${bytes.toString('base64')}`;
    } catch {
      return null;
    }
  }

  async writeFile(relativePath: string, content: Uint8Array): Promise<{ sha256: string }> {
    const full = this.resolve(relativePath);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, content);
    return { sha256: createHash('sha256').update(content).digest('hex') };
  }

  absolute(relativePath: string): string {
    return this.resolve(relativePath);
  }
}

/** Consulta de endereço pelo ViaCEP (só quando houver internet). */
export class ViaCepLookup implements CepLookup {
  async lookup(cep: string): Promise<CepDTO | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const res = await net.fetch(`https://viacep.com.br/ws/${cep}/json/`, { signal: controller.signal });
      if (!res.ok) throw new Error(String(res.status));
      const d = (await res.json()) as Record<string, string | boolean>;
      if (d.erro) return null;
      const s = (k: string) => (typeof d[k] === 'string' && d[k] ? (d[k] as string) : null);
      return { cep, street: s('logradouro'), complement: s('complemento'), district: s('bairro'), city: s('localidade'), state: s('uf') };
    } catch {
      throw errors.invalidState('Não foi possível consultar o CEP agora (sem internet ou serviço indisponível). Preencha o endereço manualmente.');
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Gera PDF a partir de HTML numa janela invisível e isolada. */
export class ElectronPdfRenderer implements PdfRenderer {
  async render(html: string): Promise<Uint8Array> {
    const file = join(tmpdir(), `enova-doc-${newId()}.html`);
    await writeFile(file, html, 'utf8');
    const win = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false },
    });
    try {
      await win.loadFile(file);
      const pdf = await win.webContents.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true });
      return new Uint8Array(pdf);
    } finally {
      win.destroy();
      await rm(file, { force: true });
    }
  }
}
