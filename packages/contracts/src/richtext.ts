/*
 * Texto formatado (laudo técnico): HTML simples gerado pelo editor da tela.
 * Só um conjunto pequeno de marcações é aceito; todo o resto é descartado antes de gravar e de gerar PDF.
 */

const ALLOWED = new Set(['p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'ul', 'ol', 'li', 'span', 'mark']);
const FONT_SIZES = new Set(['12px', '14px', '16px', '18px', '20px', '24px']);
export const RICH_FONT_SIZES = [...FONT_SIZES];
/** Cores da letra oferecidas no editor. */
export const RICH_TEXT_COLORS = [
  '#000000',
  '#495057',
  '#c92a2a',
  '#e8590c',
  '#f08c00',
  '#2b8a3e',
  '#006359',
  '#1971c2',
  '#5f3dc4',
  '#c2255c',
];
/** Cores de realce (marca-texto) oferecidas no editor. */
export const RICH_HIGHLIGHTS = ['#fff3bf', '#d3f9d8', '#d0ebff', '#ffe3e3', '#ffe8cc', '#e5dbff'];
const ALIGNS = new Set(['left', 'center', 'right', 'justify']);
const COLOR_RE = /^(#[0-9a-f]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\))$/i;
const styleProp = (attrs: string, prop: string) => {
  const style = /style\s*=\s*"([^"]*)"/i.exec(attrs)?.[1] ?? /style\s*=\s*'([^']*)'/i.exec(attrs)?.[1] ?? '';
  for (const decl of style.split(';')) {
    const i = decl.indexOf(':');
    if (i > 0 && decl.slice(0, i).trim().toLowerCase() === prop) return decl.slice(i + 1).trim();
  }
  return null;
};
const safeColor = (v: string | null) => (v && COLOR_RE.test(v) ? v : null);

/** Conteúdo gerado pelo editor começa com parágrafo ou lista. Textos antigos (simples) não. */
export const isRichText = (s: string | null | undefined): boolean => !!s && /^\s*<(p|ul|ol)[\s>]/i.test(s);

const escapeText = (s: string) => s.replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Mantém só as marcações permitidas (sem atributos, exceto tamanho de letra em <span>). */
export function sanitizeRichText(html: string): string {
  const out: string[] = [];
  const open: string[] = [];
  for (const part of html.split(/(<[^>]*>)/g)) {
    if (!part) continue;
    const m = /^<\s*(\/?)\s*([a-zA-Z0-9]+)([^>]*)>$/.exec(part);
    if (!m) {
      // texto: já vem com entidades do editor; só neutraliza sinais soltos
      out.push(escapeText(part.replace(/&(?!(?:[a-zA-Z]+|#\d+|#x[0-9a-fA-F]+);)/g, '&amp;')));
      continue;
    }
    const [, closing, rawTag, attrs] = m;
    const tag = rawTag!.toLowerCase();
    if (!ALLOWED.has(tag)) continue;
    if (tag === 'br') {
      out.push('<br>');
      continue;
    }
    if (closing) {
      const idx = open.lastIndexOf(tag);
      if (idx === -1) continue;
      while (open.length > idx) out.push(`</${open.pop()}>`);
      continue;
    }
    const a = attrs ?? '';
    const styles: string[] = [];
    if (tag === 'span') {
      const size = styleProp(a, 'font-size');
      if (size && FONT_SIZES.has(size)) styles.push(`font-size: ${size}`);
      const color = safeColor(styleProp(a, 'color'));
      if (color) styles.push(`color: ${color}`);
    }
    if (tag === 'mark') {
      const bg = safeColor(styleProp(a, 'background-color'));
      styles.push(`background-color: ${bg ?? '#fff3bf'}`, 'color: inherit');
    }
    if (tag === 'p' || tag === 'li') {
      const align = styleProp(a, 'text-align')?.toLowerCase();
      if (align && ALIGNS.has(align) && align !== 'left') styles.push(`text-align: ${align}`);
    }
    const attr = styles.length ? ` style="${styles.join('; ')}"` : '';
    open.push(tag);
    out.push(`<${tag}${attr}>`);
  }
  while (open.length) out.push(`</${open.pop()}>`);
  return out.join('');
}

/** Texto sem marcações (histórico, pesquisa, comparações). */
export function richTextToPlain(s: string | null | undefined): string {
  if (!s) return '';
  if (!isRichText(s)) return s;
  return s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|li)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** Texto para mensagem de WhatsApp: listas com "•", negrito com *asteriscos*, sem as outras marcações. */
export function richTextToWhatsApp(s: string | null | undefined): string {
  if (!s) return '';
  if (!isRichText(s)) return s;
  return sanitizeRichText(s)
    .replace(/<\/?(strong|b)>/gi, '*')
    .replace(/<\/?(em|i)>/gi, '_')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|li)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\*\s*\*/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** HTML pronto para documento: texto formatado limpo ou texto simples com quebras de linha. */
export function richTextToHtml(s: string | null | undefined): string {
  if (!s) return '';
  if (isRichText(s)) return sanitizeRichText(s);
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\n/g, '<br/>');
}
