import { BrowserWindow, nativeImage, net } from 'electron';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, normalize, sep } from 'node:path';
import { ATTACHMENT_TYPES, MAX_ATTACHMENT_BYTES, type CepDTO } from '@enova/contracts';
import { errors, type CepLookup, type FileStorage, type PdfRenderer, type StoredImage } from '@enova/core';
import { newId } from '@enova/core';

const IMAGE_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_SIDE = 2400;
const MAX_PHOTO_BYTES = 25 * 1024 * 1024;
const THUMB_SIDE = 360;

/** Lê uma imagem e devolve uma pré-visualização sem salvar nada. */
export async function previewImage(
  path: string,
  maxSide?: number,
): Promise<{ path: string; dataUrl: string; width: number; height: number }> {
  const ext = extname(path).toLowerCase();
  if (!IMAGE_TYPES[ext]) throw errors.validation('Use uma imagem PNG ou JPG.');
  const info = await stat(path);
  if (info.size > (maxSide ? MAX_PHOTO_BYTES : MAX_IMAGE_BYTES))
    throw errors.validation(`A imagem passa de ${maxSide ? 25 : 10} MB. Use um arquivo menor.`);
  const img = nativeImage.createFromPath(path);
  if (img.isEmpty()) throw errors.validation('Não foi possível abrir esta imagem.');
  const { width, height } = img.getSize();
  // Para muitas fotos, a prévia é reduzida (só para exibir; o arquivo original não muda).
  const shown =
    maxSide && Math.max(width, height) > maxSide
      ? width >= height
        ? img.resize({ width: maxSide })
        : img.resize({ height: maxSide })
      : img;
  return { path, dataUrl: maxSide ? `data:image/jpeg;base64,${shown.toJPEG(75).toString('base64')}` : shown.toDataURL(), width, height };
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
      img =
        size.width >= size.height ? img.resize({ width: MAX_SIDE, quality: 'best' }) : img.resize({ height: MAX_SIDE, quality: 'best' });
    }
    const bytes = img.toPNG();
    const { width, height } = img.getSize();
    const relativePath = `${folder}/${baseName}.png`;
    const full = this.resolve(relativePath);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, bytes);
    return {
      relativePath,
      mimeType: 'image/png',
      width,
      height,
      sizeBytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  }

  /**
   * Fotografias: o arquivo original é copiado sem alteração (vale como registro do estado do equipamento).
   * Só é recomprimido em JPEG quando passa de 2400 px. Sempre gera uma miniatura JPEG para as listas.
   */
  async importPhoto(sourcePath: string, folder: string, baseName: string): Promise<StoredImage & { thumbPath: string }> {
    const ext = extname(sourcePath).toLowerCase();
    if (!IMAGE_TYPES[ext]) throw errors.validation('Use fotos em JPG ou PNG.');
    const info = await stat(sourcePath);
    if (info.size > MAX_PHOTO_BYTES) throw errors.validation('Uma das fotos passa de 25 MB. Use um arquivo menor.');
    const img = nativeImage.createFromPath(sourcePath);
    if (img.isEmpty()) throw errors.validation('Não foi possível abrir uma das fotos.');
    const size = img.getSize();
    let bytes: Buffer;
    let mimeType = IMAGE_TYPES[ext]!;
    let { width, height } = size;
    let fileExt = ext === '.jpeg' ? '.jpg' : ext;
    if (Math.max(width, height) > MAX_SIDE) {
      const resized =
        width >= height ? img.resize({ width: MAX_SIDE, quality: 'best' }) : img.resize({ height: MAX_SIDE, quality: 'best' });
      bytes = resized.toJPEG(88);
      ({ width, height } = resized.getSize());
      mimeType = 'image/jpeg';
      fileExt = '.jpg';
    } else {
      bytes = await readFile(sourcePath);
    }
    const thumb =
      width >= height ? img.resize({ width: THUMB_SIDE, quality: 'good' }) : img.resize({ height: THUMB_SIDE, quality: 'good' });
    const relativePath = `${folder}/${baseName}${fileExt}`;
    const thumbPath = `${folder}/${baseName}_mini.jpg`;
    const full = this.resolve(relativePath);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, bytes);
    await writeFile(this.resolve(thumbPath), thumb.toJPEG(80));
    return {
      relativePath,
      thumbPath,
      mimeType,
      width,
      height,
      sizeBytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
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

  async exists(relativePath: string): Promise<boolean> {
    try {
      await stat(this.resolve(relativePath));
      return true;
    } catch {
      return false;
    }
  }

  async importFile(sourcePath: string, folder: string, baseName: string) {
    const ext = extname(sourcePath).toLowerCase();
    const mimeType = ATTACHMENT_TYPES[ext];
    if (!mimeType) throw errors.validation('Anexe arquivos PDF, Word (DOC/DOCX), Excel (XLS/XLSX), ODT ou TXT.');
    const info = await stat(sourcePath);
    if (info.size > MAX_ATTACHMENT_BYTES)
      throw errors.validation(`O arquivo ${basename(sourcePath)} passa de 50 MB. Use um arquivo menor.`);
    const bytes = await readFile(sourcePath);
    const relativePath = `${folder}/${baseName}${ext}`;
    const full = this.resolve(relativePath);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, bytes);
    return {
      relativePath,
      fileName: basename(sourcePath),
      mimeType,
      sizeBytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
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
      throw errors.invalidState(
        'Não foi possível consultar o CEP agora (sem internet ou serviço indisponível). Preencha o endereço manualmente.',
      );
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
