import { formatCep, formatDocument, formatPhone, type CompanySnapshot } from '@enova/contracts';

/*
 * Modelo base dos documentos PDF do ENOVA (A4).
 * Todo documento usa a cópia congelada da empresa (CompanySnapshot), nunca os dados atuais.
 */

export interface DocumentContent {
  /** Ex.: "Ordem de Serviço", "Orçamento". */
  title: string;
  /** Ex.: "Nº 1234". */
  subtitle?: string | null;
  /** Corpo já em HTML seguro (montado pelo módulo que emite). */
  bodyHtml: string;
  issuedAt: string;
  /** Nome do técnico responsável, quando houver assinatura do técnico. */
  technicianName?: string | null;
  customerName?: string | null;
  /** Documento interno (ex.: relatório do caixa): sem linha de assinatura do cliente. */
  internal?: boolean;
}

export interface DocumentImages {
  logo?: string | null;
  assinatura?: string | null;
  carimbo?: string | null;
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const nl2br = (v: string | null | undefined) => escapeHtml(v).replace(/\n/g, '<br/>');

function addressLine(p: CompanySnapshot['profile']): string {
  const street = [p.street, p.number].filter(Boolean).join(', ');
  const parts = [street, p.complement, p.district, [p.city, p.state].filter(Boolean).join('/'), p.cep ? `CEP ${formatCep(p.cep)}` : null];
  return parts.filter(Boolean).map(escapeHtml).join(' · ');
}

function contactsLine(p: CompanySnapshot['profile']): string {
  const parts = [
    p.phone ? `Tel. ${formatPhone(p.phone)}` : null,
    p.whatsapp ? `WhatsApp ${formatPhone(p.whatsapp)}` : null,
    p.email,
    p.website,
  ];
  return parts.filter(Boolean).map(escapeHtml).join(' · ');
}

function companyBlock(s: CompanySnapshot): string {
  const p = s.profile;
  const prefs = p.documentPreferences;
  const ids = [
    p.document ? (p.document.length === 14 ? 'CNPJ ' : 'CPF ') + formatDocument(p.document) : null,
    p.stateRegistration ? `IE ${p.stateRegistration}` : null,
    p.municipalRegistration ? `IM ${p.municipalRegistration}` : null,
  ]
    .filter(Boolean)
    .map(escapeHtml)
    .join(' · ');
  return `
    <div class="company-name">${escapeHtml(p.tradeName ?? p.legalName)}</div>
    ${p.tradeName && p.tradeName !== p.legalName ? `<div class="muted">${escapeHtml(p.legalName)}</div>` : ''}
    ${ids ? `<div class="muted">${ids}</div>` : ''}
    ${addressLine(p) ? `<div class="muted">${addressLine(p)}</div>` : ''}
    ${prefs.showContacts && contactsLine(p) ? `<div class="muted">${contactsLine(p)}</div>` : ''}`;
}

export function renderDocumentHtml(snapshot: CompanySnapshot, images: DocumentImages, content: DocumentContent): string {
  const p = snapshot.profile;
  const prefs = p.documentPreferences;
  const accent = p.brandColor ?? '#1a963d';
  const showLogo = prefs.logoInHeader && images.logo;
  const dataInHeader = prefs.companyDataPosition === 'cabecalho';
  const issued = new Date(content.issuedAt).toLocaleString('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'America/Sao_Paulo',
  });

  const signatures: string[] = [];
  if (prefs.technicianSignature) {
    signatures.push(`<div class="sig">
      ${prefs.useSignatureImage && images.assinatura ? `<img class="sig-img" src="${images.assinatura}"/>` : '<div class="sig-space"></div>'}
      <div class="sig-line">${escapeHtml(content.technicianName ?? 'Técnico responsável')}</div></div>`);
  }
  if (prefs.customerSignature && !content.internal) {
    signatures.push(
      `<div class="sig"><div class="sig-space"></div><div class="sig-line">${escapeHtml(content.customerName ?? 'Cliente')}</div></div>`,
    );
  }

  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"/>
<title>${escapeHtml(content.title)}</title>
<style>
  @page { size: A4; margin: 14mm 14mm 16mm 14mm; }
  * { box-sizing: border-box; }
  body { font-family: 'Segoe UI', Arial, sans-serif; font-size: 10.5pt; color: #1f2328; margin: 0; }
  header { display: flex; align-items: center; gap: 16px; padding-bottom: 10px; border-bottom: 2.5px solid ${accent}; }
  header .logo { max-height: 22mm; max-width: 60mm; object-fit: contain; }
  header .company { flex: 1; }
  .company-name { font-size: 13pt; font-weight: 700; }
  .muted { color: #5b6470; font-size: 8.8pt; line-height: 1.45; }
  .doc-title { margin: 14px 0 2px; display: flex; justify-content: space-between; align-items: baseline; }
  .doc-title h1 { font-size: 15pt; margin: 0; color: ${accent}; }
  .doc-title .sub { font-size: 11pt; font-weight: 600; }
  .issued { color: #5b6470; font-size: 8.8pt; margin-bottom: 12px; }
  .body { line-height: 1.5; }
  .body table { width: 100%; border-collapse: collapse; margin: 6px 0; }
  .body th, .body td { border: 1px solid #d6dae0; padding: 5px 7px; text-align: left; vertical-align: top; }
  .body th { background: #f1f3f5; font-size: 9pt; }
  .notes { margin-top: 14px; padding: 8px 10px; background: #f6f8fa; border-left: 3px solid ${accent}; font-size: 9.2pt; }
  .sigs { display: flex; gap: 40px; margin-top: 36px; page-break-inside: avoid; }
  .sig { flex: 1; text-align: center; }
  .sig-space { height: 18mm; }
  .sig-img { height: 18mm; max-width: 60mm; object-fit: contain; }
  .sig-line { border-top: 1px solid #1f2328; padding-top: 4px; font-size: 9pt; }
  .stamp { max-height: 28mm; max-width: 50mm; object-fit: contain; margin-top: 10px; }
  footer { margin-top: 22px; padding-top: 8px; border-top: 1px solid #d6dae0; }
  .message { font-size: 9pt; color: #3b434c; margin-top: 4px; }
</style></head><body>
<header>
  ${showLogo ? `<img class="logo" src="${images.logo}" alt="Logo"/>` : ''}
  <div class="company">${dataInHeader ? companyBlock(snapshot) : `<div class="company-name">${escapeHtml(p.tradeName ?? p.legalName)}</div>`}</div>
</header>
<div class="doc-title"><h1>${escapeHtml(content.title)}</h1>${content.subtitle ? `<div class="sub">${escapeHtml(content.subtitle)}</div>` : ''}</div>
<div class="issued">Emitido em ${escapeHtml(issued)}</div>
<div class="body">${content.bodyHtml}</div>
${prefs.defaultObservations ? `<div class="notes">${nl2br(prefs.defaultObservations)}</div>` : ''}
${signatures.length ? `<div class="sigs">${signatures.join('')}</div>` : ''}
${prefs.useStampImage && images.carimbo ? `<img class="stamp" src="${images.carimbo}" alt="Carimbo"/>` : ''}
<footer>
  ${dataInHeader ? '' : companyBlock(snapshot)}
  ${p.documentMessage ? `<div class="message">${nl2br(p.documentMessage)}</div>` : ''}
</footer>
</body></html>`;
}
