import type { Result } from '@enova/contracts';

/**
 * No celular não existe a ponte do Windows: as operações vão para o ENOVA do computador pela rede da loja.
 * A tela é a mesma do computador; só muda o caminho por onde as chamadas passam.
 */

const TOKEN_KEY = 'enova-celular-token';

declare global {
  interface Window {
    enovaMobile?: boolean;
  }
}

const fail = (message: string, code = 'VALIDATION'): Result<never> => ({ ok: false, error: { code, message } as never });

async function post(name: string, input: unknown): Promise<Result<unknown>> {
  const token = localStorage.getItem(TOKEN_KEY);
  let res: Response;
  try {
    res = await fetch('./api/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ name, input }),
    });
  } catch {
    return fail(
      'Sem conexão com o computador. Confira se o celular está no Wi-Fi da loja e se o ENOVA está aberto no computador.',
      'NETWORK',
    );
  }
  if (!res.ok) return fail(res.status === 403 ? 'Acesso permitido só pela rede da loja.' : 'O computador não respondeu.', 'NETWORK');
  const body = (await res.json()) as Result<unknown> & { token: string | null; files: string[] };
  if (body.token) localStorage.setItem(TOKEN_KEY, body.token);
  else localStorage.removeItem(TOKEN_KEY);
  for (const url of body.files ?? []) openDownload(url);
  return body.ok ? { ok: true, data: body.data } : { ok: false, error: body.error };
}

/** PDFs e anexos gerados no computador: o celular baixa e abre no leitor de PDF. */
function openDownload(url: string) {
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Abre a câmera ou a galeria do celular. */
function pickFiles(accept: string, multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.style.display = 'none';
    input.addEventListener('change', () => {
      resolve(Array.from(input.files ?? []));
      input.remove();
    });
    input.addEventListener('cancel', () => {
      resolve([]);
      input.remove();
    });
    document.body.appendChild(input);
    input.click();
  });
}

async function upload(blob: Blob, name: string): Promise<{ path: string; sizeBytes: number }> {
  const token = localStorage.getItem(TOKEN_KEY);
  const res = await fetch(`./api/upload?nome=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: blob,
  });
  const body = (await res.json()) as Result<{ path: string; sizeBytes: number }>;
  if (!body.ok) throw new Error(body.error.message);
  return body.data;
}

/** Reduz a foto da câmera (até 2400 px no lado maior) para enviar rápido pelo Wi-Fi. */
async function shrink(file: File): Promise<{ blob: Blob; dataUrl: string; width: number; height: number }> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, width, height);
  const blob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), 'image/jpeg', 0.85));
  const thumb = document.createElement('canvas');
  const ts = Math.min(1, 320 / Math.max(width, height));
  thumb.width = Math.round(width * ts);
  thumb.height = Math.round(height * ts);
  thumb.getContext('2d')!.drawImage(canvas, 0, 0, thumb.width, thumb.height);
  return { blob, dataUrl: thumb.toDataURL('image/jpeg', 0.8), width, height };
}

async function photo(file: File) {
  const s = await shrink(file);
  const up = await upload(s.blob, 'foto.jpg');
  return { path: up.path, dataUrl: s.dataUrl, width: s.width, height: s.height, sizeBytes: up.sizeBytes, name: file.name };
}

async function desktopOp(name: string): Promise<Result<unknown>> {
  try {
    switch (name) {
      case 'choosePhotos': {
        const files = await pickFiles('image/*', true);
        if (files.length > 30) return fail('Escolha no máximo 30 fotos por vez.');
        const out = [];
        for (const f of files) out.push(await photo(f));
        return { ok: true, data: out };
      }
      case 'chooseImage': {
        const [f] = await pickFiles('image/*', false);
        return { ok: true, data: f ? await photo(f) : null };
      }
      case 'chooseDocuments': {
        const files = await pickFiles('.pdf,.xml,.doc,.docx,.xls,.xlsx,.odt,.txt,image/*', true);
        const out = [];
        for (const f of files) out.push({ ...(await upload(f, f.name)), name: f.name });
        return { ok: true, data: out };
      }
      default:
        return fail('Esta função só funciona no computador.');
    }
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'Não foi possível enviar o arquivo.');
  }
}

/**
 * Pelo endereço da rede (http://192.168…) o Chrome não libera algumas funções que só existem em
 * páginas "seguras" (https). Sem elas a tela ficava em branco; aqui ficam versões equivalentes.
 */
function polyfillInsecureContext(): void {
  if (typeof crypto.randomUUID !== 'function') {
    Object.defineProperty(crypto, 'randomUUID', {
      configurable: true,
      value: () => {
        const b = crypto.getRandomValues(new Uint8Array(16));
        b[6] = (b[6]! & 0x0f) | 0x40;
        b[8] = (b[8]! & 0x3f) | 0x80;
        const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
        return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
      },
    });
  }
  if (!navigator.clipboard) {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          const t = document.createElement('textarea');
          t.value = text;
          t.setAttribute('readonly', '');
          t.style.position = 'fixed';
          t.style.opacity = '0';
          document.body.appendChild(t);
          t.select();
          const ok = document.execCommand('copy');
          t.remove();
          if (!ok) throw new Error('Não foi possível copiar.');
        },
      },
    });
  }
}

export function installMobileBridge(): void {
  polyfillInsecureContext();
  window.enovaMobile = true;
  (window as unknown as { enova: unknown }).enova = {
    call: (name: string, input?: unknown) => post(name, input),
    desktop: (name: string) => desktopOp(name),
  };
}
