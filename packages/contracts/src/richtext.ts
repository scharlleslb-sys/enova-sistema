/*
 * Texto formatado (laudo técnico): HTML simples gerado pelo editor da tela.
 * Só um conjunto pequeno de marcações é aceito; todo o resto é descartado antes de gravar e de gerar PDF.
 */

const ALLOWED = new Set(['p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'ul', 'ol', 'li', 'span']);
const FONT_SIZES = new Set(['12px', '14px', '16px', '18px', '20px', '24px']);
export const RICH_FONT_SIZES = [...FONT_SIZES];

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
    let attr = '';
    if (tag === 'span') {
      const size = /font-size:\s*(\d{1,2}px)/i.exec(attrs ?? '')?.[1];
      if (size && FONT_SIZES.has(size)) attr = ` style="font-size: ${size}"`;
    }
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

/** HTML pronto para documento: texto formatado limpo ou texto simples com quebras de linha. */
export function richTextToHtml(s: string | null | undefined): string {
  if (!s) return '';
  if (isRichText(s)) return sanitizeRichText(s);
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\n/g, '<br/>');
}
