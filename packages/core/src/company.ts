import type { AssetKind, BrandingDTO, CompanyDTO, CompanyInput, CompanySnapshot, DocumentPreferences } from '@enova/contracts';
import type { ActorContext } from './context';
import { errors } from './errors';
import { newId, type Clock } from './ids';
import type { AssetRecord, CompanyRecord, FileStorage, Repositories, UnitOfWork } from './ports';
import { requirePermission } from './authorization';
import { recordAudit } from './audit';

export const DEFAULT_DOCUMENT_PREFERENCES: DocumentPreferences = {
  logoInHeader: true,
  companyDataPosition: 'cabecalho',
  showContacts: true,
  defaultObservations: null,
  technicianSignature: true,
  customerSignature: true,
  useSignatureImage: false,
  useStampImage: false,
};

export const EMPTY_COMPANY: CompanyInput = {
  legalName: '',
  tradeName: null,
  document: null,
  stateRegistration: null,
  municipalRegistration: null,
  phone: null,
  whatsapp: null,
  email: null,
  website: null,
  cep: null,
  street: null,
  number: null,
  complement: null,
  district: null,
  city: null,
  state: null,
  country: 'Brasil',
  businessHours: null,
  serviceDays: null,
  defaultWarrantyDays: null,
  commercialNotes: null,
  documentMessage: null,
  additionalInfo: null,
  brandColor: null,
  documentPreferences: DEFAULT_DOCUMENT_PREFERENCES,
};

const ASSET_LABEL: Record<AssetKind, string> = { logo: 'a logo', assinatura: 'a assinatura', carimbo: 'o carimbo' };

function pickInput(r: CompanyRecord): CompanyInput {
  const { id: _id, updatedAt: _u, version: _v, ...input } = r;
  return input;
}

function diff(before: CompanyInput, after: CompanyInput): Record<string, { de: unknown; para: unknown }> {
  const out: Record<string, { de: unknown; para: unknown }> = {};
  for (const key of Object.keys(after) as (keyof CompanyInput)[]) {
    const a = JSON.stringify(before[key] ?? null);
    const b = JSON.stringify(after[key] ?? null);
    if (a !== b) out[key] = { de: before[key] ?? null, para: after[key] ?? null };
  }
  return out;
}

export class CompanyService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly clock: Clock,
    private readonly files: FileStorage,
  ) {}

  private async assetDTOs(assets: AssetRecord[]): Promise<CompanyDTO['assets']> {
    const out: CompanyDTO['assets'] = {};
    for (const a of assets) {
      const dataUrl = await this.files.readDataUrl(a.relativePath, a.mimeType);
      if (dataUrl)
        out[a.kind] = { id: a.id, kind: a.kind, dataUrl, width: a.width, height: a.height, updatedAt: a.updatedAt.toISOString() };
    }
    return out;
  }

  private async toDTO(repos: Repositories): Promise<CompanyDTO> {
    const current = await repos.company.getCurrent();
    const assets = await this.assetDTOs(await repos.company.activeAssets());
    if (!current) return { ...EMPTY_COMPANY, id: null, updatedAt: null, assets };
    return { ...pickInput(current), id: current.id, updatedAt: current.updatedAt.toISOString(), assets };
  }

  async get(ctx: ActorContext): Promise<CompanyDTO> {
    requirePermission(ctx, 'configuracoes.visualizar');
    return this.toDTO(this.uow.read);
  }

  /** Informações públicas usadas na tela de login e no menu. */
  async branding(): Promise<BrandingDTO> {
    const current = await this.uow.read.company.getCurrent();
    const logo = (await this.uow.read.company.activeAssets()).find((a) => a.kind === 'logo');
    return {
      companyName: current ? (current.tradeName ?? current.legalName) : null,
      logoDataUrl: logo ? await this.files.readDataUrl(logo.relativePath, logo.mimeType) : null,
      brandColor: current?.brandColor ?? null,
    };
  }

  async update(ctx: ActorContext, input: CompanyInput): Promise<CompanyDTO> {
    requirePermission(ctx, 'configuracoes.editar');
    const meta = { actorId: ctx.userId, deviceId: ctx.deviceId, at: this.clock.now() };
    return this.uow.run(async (repos) => {
      const current = await repos.company.getCurrent();
      const saved = current ? await repos.company.update(current.id, input, meta) : await repos.company.insert(newId(), input, meta);
      const changes = diff(current ? pickInput(current) : EMPTY_COMPANY, input);
      await recordAudit(repos, ctx, meta.at, {
        action: 'empresa.editar',
        entity: 'company_profile',
        entityId: saved.id,
        summary: current ? `Alterou os dados da empresa (${Object.keys(changes).length} campo(s)).` : 'Cadastrou os dados da empresa.',
        details: changes,
      });
      return this.toDTO(repos);
    });
  }

  async setAsset(ctx: ActorContext, kind: AssetKind, sourcePath: string): Promise<CompanyDTO> {
    requirePermission(ctx, 'configuracoes.editar');
    const id = newId();
    const stored = await this.files.importImage(sourcePath, 'Empresa', `${kind}-${id}`);
    const meta = { actorId: ctx.userId, deviceId: ctx.deviceId, at: this.clock.now() };
    return this.uow.run(async (repos) => {
      await repos.company.deactivateAssets(kind, meta);
      await repos.company.insertAsset({ id, kind, ...stored }, meta);
      await recordAudit(repos, ctx, meta.at, {
        action: `empresa.${kind}`,
        entity: 'company_assets',
        entityId: id,
        summary: `Atualizou ${ASSET_LABEL[kind]} da empresa (${stored.width}×${stored.height}).`,
      });
      return this.toDTO(repos);
    });
  }

  async removeAsset(ctx: ActorContext, kind: AssetKind): Promise<CompanyDTO> {
    requirePermission(ctx, 'configuracoes.editar');
    const meta = { actorId: ctx.userId, deviceId: ctx.deviceId, at: this.clock.now() };
    return this.uow.run(async (repos) => {
      await repos.company.deactivateAssets(kind, meta);
      await recordAudit(repos, ctx, meta.at, {
        action: `empresa.${kind}.remover`,
        entity: 'company_assets',
        summary: `Removeu ${ASSET_LABEL[kind]} da empresa. Documentos já emitidos não mudam.`,
      });
      return this.toDTO(repos);
    });
  }

  /** Cópia congelada usada por documentos. */
  async snapshot(repos: Repositories = this.uow.read): Promise<CompanySnapshot> {
    const current = await repos.company.getCurrent();
    if (!current || !current.legalName) {
      throw errors.invalidState('Cadastre os Dados da Empresa em Configurações antes de emitir documentos.');
    }
    const assets: CompanySnapshot['assets'] = {};
    for (const a of await repos.company.activeAssets()) {
      assets[a.kind] = {
        assetId: a.id,
        sha256: a.sha256,
        relativePath: a.relativePath,
        mimeType: a.mimeType,
        width: a.width,
        height: a.height,
      };
    }
    return { takenAt: this.clock.now().toISOString(), companyVersion: current.version, profile: pickInput(current), assets };
  }
}
