import { renderDocumentHtml, type DocumentContent, type DocumentImages } from '@enova/documents';
import type { CompanySnapshot } from '@enova/contracts';
import type { ActorContext } from './context';
import { newId, type Clock } from './ids';
import type { FileStorage, PdfRenderer, UnitOfWork } from './ports';
import { requirePermission } from './authorization';
import { recordAudit } from './audit';
import type { CompanyService } from './company';

export interface IssueRequest extends Omit<DocumentContent, 'issuedAt'> {
  /** Tipo do documento (ex.: 'os', 'orcamento', 'laudo'). */
  docType: string;
  /** Pasta da pasta de dados onde o PDF fica (ex.: 'OrdensServico'). */
  folder: string;
  entity?: string | null;
  entityId?: string | null;
  /** Nome do arquivo sem ".pdf" (ex.: "Laudo-OS-585-Marieli"). Sem ele, usa tipo + id. Se já existir, ganha "-2", "-3"... */
  fileName?: string;
}

/** Primeiro nome sem acentos e só com letras/números, em "Maiúscula" (ex.: "MARIELI DA SILVA" → "Marieli"). */
export function firstNameForFile(name: string | null | undefined): string {
  const first = (name ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .split(/\s+/)[0]!
    .replace(/[^A-Za-z0-9]/g, '');
  return first ? first[0]!.toUpperCase() + first.slice(1).toLowerCase() : 'Cliente';
}

const safeFileName = (s: string) =>
  s
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 120);

export interface IssuedDocument {
  id: string;
  relativePath: string;
  sha256: string;
  snapshot: CompanySnapshot;
}

export class DocumentService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly clock: Clock,
    private readonly files: FileStorage,
    private readonly pdf: PdfRenderer,
    private readonly company: CompanyService,
  ) {}

  private async images(snapshot: CompanySnapshot): Promise<DocumentImages> {
    const out: DocumentImages = {};
    for (const [kind, a] of Object.entries(snapshot.assets)) {
      if (a) out[kind as keyof DocumentImages] = await this.files.readDataUrl(a.relativePath, a.mimeType);
    }
    return out;
  }

  /** Renderiza o HTML de um documento a partir de uma cópia congelada da empresa. */
  async renderHtml(snapshot: CompanySnapshot, content: DocumentContent): Promise<string> {
    return renderDocumentHtml(snapshot, await this.images(snapshot), content);
  }

  /**
   * Emite um documento: congela os dados da empresa, gera o PDF, grava o arquivo
   * e registra a emissão. Mudanças futuras na empresa não alteram este documento.
   * A permissão específica do documento é conferida pelo módulo que chama.
   */
  async issue(ctx: ActorContext, req: IssueRequest): Promise<IssuedDocument> {
    const id = newId();
    const at = this.clock.now();
    const snapshot = await this.company.snapshot();
    const html = await this.renderHtml(snapshot, { ...req, issuedAt: at.toISOString() });
    const bytes = await this.pdf.render(html);
    const dir = `${req.folder}/${at.getUTCFullYear()}`;
    let relativePath = `${dir}/${req.docType}-${id}.pdf`;
    const base = req.fileName ? safeFileName(req.fileName) : '';
    if (base) {
      relativePath = `${dir}/${base}.pdf`;
      for (let n = 2; (await this.files.exists(relativePath)) && n < 1000; n++) relativePath = `${dir}/${base}-${n}.pdf`;
    }
    const { sha256 } = await this.files.writeFile(relativePath, bytes);
    await this.uow.run(async (repos) => {
      await repos.documents.insert({
        id,
        docType: req.docType,
        title: req.subtitle ? `${req.title} ${req.subtitle}` : req.title,
        entity: req.entity ?? null,
        entityId: req.entityId ?? null,
        issuedAt: at,
        issuedBy: ctx.userId,
        companySnapshot: snapshot,
        relativePath,
        sha256,
        deviceId: ctx.deviceId,
      });
      await recordAudit(repos, ctx, at, {
        action: 'documento.emitir',
        entity: 'document_issues',
        entityId: id,
        summary: `Emitiu ${req.title}${req.subtitle ? ' ' + req.subtitle : ''}.`,
      });
    });
    return { id, relativePath, sha256, snapshot };
  }

  /** PDF de pré-visualização do modelo (não é registrado como documento emitido). */
  async preview(ctx: ActorContext): Promise<Uint8Array> {
    requirePermission(ctx, 'configuracoes.visualizar');
    const snapshot = await this.company.snapshot();
    const html = await this.renderHtml(snapshot, {
      title: 'Pré-visualização do modelo',
      subtitle: null,
      issuedAt: this.clock.now().toISOString(),
      technicianName: ctx.userName,
      customerName: 'Assinatura do cliente',
      bodyHtml:
        '<p>Este arquivo mostra como o cabeçalho, o rodapé, as observações e as assinaturas aparecerão nos documentos do ENOVA ' +
        '(ordem de serviço, orçamento, comprovantes, laudos, termos de garantia e relatórios).</p>' +
        '<p>O conteúdo de cada documento é preenchido pelo módulo correspondente.</p>',
    });
    return this.pdf.render(html);
  }
}
