import {
  addDays,
  CLAIM_VERDICTS,
  DEFAULT_WARRANTY_TERMS,
  EQUIPMENT_CONFIG_FIELDS,
  EQUIPMENT_CONFIG_LABELS,
  formatDay,
  formatDocument,
  formatPhone,
  localDay,
  richTextToPlain,
  TECH_REPORT_FIELDS,
  WARRANTY_ALERT_DAYS,
  WARRANTY_ITEM_KINDS,
  type ParsedInput,
  type PhotoDTO,
  type TechReportDTO,
  type TechReportField,
  type TechReportInput,
  type WarrantyClaimDTO,
  type WarrantyDTO,
  type WarrantyDetailDTO,
  type WarrantyStatus,
} from '@enova/contracts';
import { escapeHtml } from '@enova/documents';
import type { ActorContext } from './context';
import { errors } from './errors';
import { newId, type Clock } from './ids';
import type {
  AuditMeta,
  CustomerRecord,
  EquipmentRecord,
  FileStorage,
  Repositories,
  TechReportRecord,
  UnitOfWork,
  WarrantyClaimRecord,
  WarrantyRecord,
} from './ports';
import { requirePermission } from './authorization';
import { recordAudit } from './audit';
import { firstNameForFile, type DocumentService } from './documents';
import { equipmentLabel, type EquipmentService } from './customers';

/*
 * Etapa 9: laudos técnicos (avulsos ou a partir da OS) e garantias (geradas na entrega da OS ou à mão).
 */

const meta = (ctx: ActorContext, at: Date): AuditMeta => ({ actorId: ctx.userId, deviceId: ctx.deviceId, at });
const brDateTime = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });
export const WARRANTY_TERMS_KEY = 'warranty.terms';

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

export function warrantyStatus(w: Pick<WarrantyRecord, 'state' | 'endDate'>, today: string): WarrantyStatus {
  if (w.state === 'encerrada') return 'encerrada';
  if (w.state === 'em_analise') return 'em_analise';
  return w.endDate >= today ? 'vigente' : 'vencida';
}

async function readTerms(repos: Repositories) {
  return (await repos.settings.get<string>(WARRANTY_TERMS_KEY)) ?? DEFAULT_WARRANTY_TERMS;
}

/**
 * Chamado quando a OS é entregue (na mesma transação): cria uma garantia por item com prazo, sem repetir.
 * Prazo do item (copiado do cadastro do serviço/produto) ou, se vazio, o prazo padrão dos Dados da Empresa.
 */
export async function warrantiesOnDelivery(repos: Repositories, ctx: ActorContext, at: Date, orderId: string) {
  const o = await repos.orders.findById(orderId);
  if (!o) return 0;
  const items = await repos.orderItems.listByOrder(o.id);
  if (!items.length) return 0;
  const company = await repos.company.getCurrent();
  const fallback = company?.defaultWarrantyDays ?? null;
  const existing = new Set(await repos.warranties.existingItemIds(items.map((i) => i.id)));
  const terms = await readTerms(repos);
  const start = localDay(at);
  let created = 0;
  for (const i of items) {
    const days = i.warrantyDays ?? fallback;
    if (!days || days <= 0 || existing.has(i.id)) continue;
    const w = await repos.warranties.insert(
      {
        id: newId(),
        number: await repos.warranties.nextNumber(),
        customerId: o.customerId,
        equipmentId: o.equipmentId,
        orderId: o.id,
        orderItemId: i.id,
        itemKind: i.kind,
        description: [i.name, i.quantity > 1 ? `(${i.quantity})` : null, i.detail].filter(Boolean).join(' · '),
        startDate: start,
        days,
        endDate: addDays(start, days),
        terms,
        notes: null,
        requestId: null,
      },
      meta(ctx, at),
    );
    created++;
    await recordAudit(repos, ctx, at, {
      action: 'garantias.gerar',
      entity: 'warranties',
      entityId: w.id,
      summary: `Garantia nº ${w.number} gerada na entrega da OS nº ${o.number}: ${w.description}, ${days} dias (até ${formatDay(w.endDate)}).`,
    });
  }
  return created;
}

function equipmentConfigText(e: EquipmentRecord) {
  return (
    EQUIPMENT_CONFIG_FIELDS[e.type]
      .map((f) => (e[f] ? `${EQUIPMENT_CONFIG_LABELS[f]}: ${e[f]}` : null))
      .filter(Boolean)
      .join('\n') || null
  );
}

const multiline = (v: string | null) => escapeHtml(v ?? '').replace(/\n/g, '<br/>');

function peopleHtml(c: CustomerRecord, e: EquipmentRecord | null) {
  const row = (k: string, v: string | null | undefined) => (v ? `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>` : '');
  const address = [[c.street, c.number].filter(Boolean).join(', '), c.district, [c.city, c.state].filter(Boolean).join('/')]
    .filter(Boolean)
    .join(' · ');
  return `<div class="cols">
    <div class="box"><h3>Cliente</h3><table class="kv">${row('Nome', c.name)}${row(c.kind === 'pj' ? 'CNPJ' : 'CPF', c.document ? formatDocument(c.document) : null)}${row(
      'Telefone',
      [c.phone, c.whatsapp]
        .filter(Boolean)
        .map((p) => formatPhone(p!))
        .join(' / ') || null,
    )}${row('Endereço', address || null)}</table></div>
    ${e ? `<div class="box"><h3>Equipamento</h3><table class="kv">${row('Equipamento', equipmentLabel(e))}${row('Nº de série', e.serialNumber)}${row('TAG', e.tag)}</table></div>` : '<div></div>'}
  </div>`;
}

const docCss = `
  table.kv{border-collapse:collapse;width:100%}
  table.kv th{text-align:left;width:120px;color:#555;font-weight:600;padding:2px 6px;vertical-align:top}
  table.kv td{padding:2px 6px}
  .cols{display:grid;grid-template-columns:1fr 1fr;gap:14px}
  .box{border:1px solid #ddd;border-radius:6px;padding:8px 10px;margin-top:8px;break-inside:avoid;page-break-inside:avoid}
  h3{margin:4px 0 4px;font-size:13px}
  p{margin:0 0 4px}
  .photos{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:6px}
  .photo{margin:0;border:1px solid #ddd;border-radius:6px;padding:6px;break-inside:avoid;page-break-inside:avoid}
  .photo img{width:100%;height:210px;object-fit:contain;background:#f6f6f6;display:block}
  .photo figcaption{font-size:10px;margin-top:4px;color:#555}
  .muted{color:#666;font-size:11px}
  table.items{border-collapse:collapse;width:100%;font-size:10.5px}
  table.items th,table.items td{border-bottom:1px solid #e5e5e5;padding:3px 5px;text-align:left;vertical-align:top}
  table.items th{color:#555;font-weight:600;background:#f6f6f6}`;

export class AftersalesService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly clock: Clock,
    private readonly files: FileStorage,
    private readonly equipment: EquipmentService,
    private readonly documents: DocumentService,
  ) {}

  private today() {
    return localDay(this.clock.now());
  }

  // ---------------- Laudos ----------------

  private async reportDTO(repos: Repositories, r: TechReportRecord): Promise<TechReportDTO> {
    const e = await repos.equipment.findById(r.equipmentId);
    return {
      id: r.id,
      number: r.number,
      status: r.status,
      customerId: r.customerId,
      customerName: r.customerName,
      equipmentId: r.equipmentId,
      equipmentLabel: e ? equipmentLabel(e) : '',
      orderId: r.orderId,
      orderNumber: r.orderNumber,
      configuration: r.configuration,
      reportedDefect: r.reportedDefect,
      diagnosis: r.diagnosis,
      testsPerformed: r.testsPerformed,
      results: r.results,
      defectiveComponents: r.defectiveComponents,
      recommendations: r.recommendations,
      opinion: r.opinion,
      photoIds: r.photoIds,
      technicianName: r.technicianName,
      issuedAt: r.issuedAt?.toISOString() ?? null,
      issuedByName: r.issuedByName,
      cancelledAt: r.cancelledAt?.toISOString() ?? null,
      cancelledByName: r.cancelledByName,
      cancelReason: r.cancelReason,
      createdAt: r.createdAt.toISOString(),
      createdByName: r.createdByName,
      updatedAt: r.updatedAt.toISOString(),
      version: r.version,
    };
  }

  private async checkReport(repos: Repositories, d: TechReportInput) {
    const c = await repos.customers.findById(d.customerId);
    if (!c) throw errors.notFound('Cliente');
    const e = await repos.equipment.findById(d.equipmentId);
    if (!e) throw errors.notFound('Equipamento');
    if (e.customerId !== c.id) throw errors.validation('O equipamento escolhido não é deste cliente.');
    if (d.orderId) {
      const o = await repos.orders.findById(d.orderId);
      if (!o) throw errors.notFound('OS');
      if (o.equipmentId !== e.id) throw errors.validation('A OS escolhida não é deste equipamento.');
    }
    for (const pid of d.photoIds) {
      const p = await repos.photos.findById(pid);
      if (!p || (p.equipmentId !== e.id && (!d.orderId || p.serviceOrderId !== d.orderId)))
        throw errors.validation('Uma das fotos escolhidas não é deste equipamento ou desta OS.');
    }
  }

  async listReports(ctx: ActorContext, input: ParsedInput<'techReports.list'>) {
    requirePermission(ctx, 'laudos.visualizar');
    const r = await this.uow.read.techReports.list(input);
    return { items: await Promise.all(r.items.map((x) => this.reportDTO(this.uow.read, x))), total: r.total };
  }

  async getReport(ctx: ActorContext, id: string) {
    requirePermission(ctx, 'laudos.visualizar');
    const r = await this.uow.read.techReports.findById(id);
    if (!r) throw errors.notFound('Laudo');
    return this.reportDTO(this.uow.read, r);
  }

  private async insertReport(
    repos: Repositories,
    ctx: ActorContext,
    at: Date,
    data: TechReportInput,
    requestId: string | null,
    origin: string,
  ) {
    await this.checkReport(repos, data);
    const r = await repos.techReports.insert(
      { ...data, id: newId(), number: await repos.techReports.nextNumber(), createdByName: ctx.userName, requestId },
      meta(ctx, at),
    );
    await recordAudit(repos, ctx, at, {
      action: 'laudos.criar',
      entity: 'technical_reports',
      entityId: r.id,
      summary: `Laudo nº ${r.number} criado (rascunho)${origin} para ${r.customerName}.`,
    });
    if (r.orderId)
      await repos.orders.insertEvent({
        id: newId(),
        orderId: r.orderId,
        at,
        userId: ctx.userId,
        userName: ctx.userName,
        kind: 'documento',
        fromStatus: null,
        toStatus: null,
        summary: `Criou o laudo técnico nº ${r.number} (rascunho).`,
        before: null,
        after: null,
        deviceId: ctx.deviceId,
      });
    return r;
  }

  async createReport(ctx: ActorContext, input: ParsedInput<'techReports.create'>) {
    requirePermission(ctx, 'laudos.cadastrar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const same = await repos.techReports.findByRequestId(input.requestId);
      if (same) return this.reportDTO(repos, same);
      return this.reportDTO(repos, await this.insertReport(repos, ctx, at, input.data, input.requestId, ''));
    });
  }

  /** Rascunho preenchido com a OS: cliente, equipamento, configuração, defeito, diagnóstico, peças, fotos da OS. */
  async reportFromOrder(ctx: ActorContext, orderId: string) {
    requirePermission(ctx, 'laudos.cadastrar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const o = await repos.orders.findById(orderId);
      if (!o) throw errors.notFound('OS');
      const e = await repos.equipment.findById(o.equipmentId);
      if (!e) throw errors.notFound('Equipamento');
      const items = await repos.orderItems.listByOrder(o.id);
      const services = items.filter((i) => i.kind === 'servico').map((i) => `- ${i.name}${i.detail ? ` (${i.detail})` : ''}`);
      const parts = items.filter((i) => i.kind === 'produto').map((i) => `- ${i.name}${i.quantity > 1 ? ` × ${i.quantity}` : ''}`);
      const photos = await repos.photos.listByOrder(o.id);
      const data: TechReportInput = {
        customerId: o.customerId,
        equipmentId: o.equipmentId,
        orderId: o.id,
        configuration: equipmentConfigText(e),
        reportedDefect: o.reportedDefect,
        diagnosis: o.diagnosis ? richTextToPlain(o.diagnosis).trim() || null : null,
        testsPerformed: null,
        results: services.length ? `Serviços realizados:\n${services.join('\n')}` : null,
        defectiveComponents: parts.length ? `Peças substituídas:\n${parts.join('\n')}` : null,
        recommendations: null,
        opinion: null,
        photoIds: photos.slice(0, 24).map((p) => p.id),
        technicianName: ctx.userName ?? 'Técnico',
      };
      return this.reportDTO(repos, await this.insertReport(repos, ctx, at, data, null, ` a partir da OS nº ${o.number}`));
    });
  }

  async updateReport(ctx: ActorContext, input: ParsedInput<'techReports.update'>) {
    requirePermission(ctx, 'laudos.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const r = await repos.techReports.findById(input.id);
      if (!r) throw errors.notFound('Laudo');
      if (r.status !== 'rascunho') throw errors.invalidState('Laudo emitido ou cancelado não pode ser alterado. Cancele e crie outro.');
      await this.checkReport(repos, input.data);
      const saved = await repos.techReports.update(r.id, input.version, input.data, meta(ctx, at));
      if (!saved) throw errors.conflict('Este laudo foi alterado por outra pessoa. Abra de novo.');
      const changed = (Object.keys(TECH_REPORT_FIELDS) as TechReportField[]).filter((k) => (r[k] ?? null) !== (saved[k] ?? null));
      await recordAudit(repos, ctx, at, {
        action: 'laudos.editar',
        entity: 'technical_reports',
        entityId: r.id,
        summary: `Laudo nº ${r.number} editado${changed.length ? `: ${changed.map((k) => TECH_REPORT_FIELDS[k].toLowerCase()).join(', ')}` : ''}.`,
      });
      return this.reportDTO(repos, saved);
    });
  }

  async issueReport(ctx: ActorContext, input: ParsedInput<'techReports.issue'>) {
    requirePermission(ctx, 'laudos.cadastrar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const r = await repos.techReports.findById(input.id);
      if (!r) throw errors.notFound('Laudo');
      if (r.status !== 'rascunho')
        throw errors.invalidState(`O laudo nº ${r.number} já foi ${r.status === 'emitido' ? 'emitido' : 'cancelado'}.`);
      if (!r.diagnosis || !r.opinion) throw errors.validation('Preencha pelo menos o diagnóstico e o parecer técnico antes de emitir.');
      const saved = await repos.techReports.issue(r.id, input.version, ctx.userName, meta(ctx, at));
      if (!saved) throw errors.conflict('Este laudo foi alterado por outra pessoa. Abra de novo.');
      await recordAudit(repos, ctx, at, {
        action: 'laudos.emitir',
        entity: 'technical_reports',
        entityId: r.id,
        summary: `Laudo nº ${r.number} emitido (${r.customerName}). A partir de agora não pode ser alterado.`,
      });
      if (r.orderId)
        await repos.orders.insertEvent({
          id: newId(),
          orderId: r.orderId,
          at,
          userId: ctx.userId,
          userName: ctx.userName,
          kind: 'documento',
          fromStatus: null,
          toStatus: null,
          summary: `Emitiu o laudo técnico nº ${r.number}.`,
          before: null,
          after: null,
          deviceId: ctx.deviceId,
        });
      return this.reportDTO(repos, saved);
    });
  }

  async cancelReport(ctx: ActorContext, input: ParsedInput<'techReports.cancel'>) {
    requirePermission(ctx, 'laudos.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const r = await repos.techReports.findById(input.id);
      if (!r) throw errors.notFound('Laudo');
      if (r.status === 'cancelado') throw errors.invalidState('Este laudo já foi cancelado.');
      const saved = await repos.techReports.cancel(r.id, input.version, input.reason, ctx.userName, meta(ctx, at));
      if (!saved) throw errors.conflict('Este laudo foi alterado por outra pessoa. Abra de novo.');
      await recordAudit(repos, ctx, at, {
        action: 'laudos.cancelar',
        entity: 'technical_reports',
        entityId: r.id,
        summary: `Laudo nº ${r.number} cancelado.`,
        details: { motivo: input.reason },
      });
      return this.reportDTO(repos, saved);
    });
  }

  async reportPhotos(ctx: ActorContext, input: ParsedInput<'techReports.photos'>): Promise<PhotoDTO[]> {
    requirePermission(ctx, 'laudos.visualizar');
    const repos = this.uow.read;
    const map = new Map((await repos.photos.listByEquipment(input.equipmentId)).map((p) => [p.id, p]));
    if (input.orderId) for (const p of await repos.photos.listByOrder(input.orderId)) map.set(p.id, p);
    return Promise.all([...map.values()].map((p) => this.equipment.photoDTO(p)));
  }

  async reportPdf(ctx: ActorContext, id: string) {
    requirePermission(ctx, 'laudos.visualizar');
    const repos = this.uow.read;
    const r = await repos.techReports.findById(id);
    if (!r) throw errors.notFound('Laudo');
    if (r.status === 'rascunho') throw errors.invalidState('Emita o laudo antes de gerar o PDF.');
    const c = (await repos.customers.findById(r.customerId))!;
    const e = await repos.equipment.findById(r.equipmentId);
    const sections = (Object.keys(TECH_REPORT_FIELDS) as TechReportField[])
      .filter((k) => r[k])
      .map((k) => `<div class="box"><h3>${escapeHtml(TECH_REPORT_FIELDS[k])}</h3><p>${multiline(r[k])}</p></div>`)
      .join('');
    const figures: string[] = [];
    for (const pid of r.photoIds) {
      const p = await repos.photos.findById(pid);
      if (!p) continue;
      const src = await this.files.readDataUrl(p.relativePath, p.mimeType);
      if (src)
        figures.push(
          `<figure class="photo"><img src="${src}" alt=""/>${p.description ? `<figcaption>${escapeHtml(p.description)}</figcaption>` : ''}</figure>`,
        );
    }
    const bodyHtml = `<style>${docCss}</style>
      <p>Laudo nº <strong>${r.number}</strong> · Emitido em ${escapeHtml(brDateTime.format(r.issuedAt!))}${r.orderNumber ? ` · Referente à OS nº ${r.orderNumber}` : ''}</p>
      ${r.status === 'cancelado' ? `<p style="color:#b00;font-weight:700">LAUDO CANCELADO em ${escapeHtml(brDateTime.format(r.cancelledAt!))}: ${escapeHtml(r.cancelReason ?? '')}</p>` : ''}
      ${peopleHtml(c, e)}
      ${sections}
      ${figures.length ? `<div class="box"><h3>Fotografias (${figures.length})</h3><div class="photos">${figures.join('')}</div></div>` : ''}
      <p class="muted" style="margin-top:10px">Técnico responsável: <strong>${escapeHtml(r.technicianName)}</strong></p>`;
    return this.documents.issue(ctx, {
      docType: 'laudo-tecnico',
      folder: 'Laudos',
      fileName: r.orderNumber ? `Laudo-OS-${r.orderNumber}-${firstNameForFile(c.name)}` : `Laudo-${r.number}-${firstNameForFile(c.name)}`,
      title: 'Laudo técnico',
      subtitle: `Nº ${r.number}`,
      bodyHtml,
      technicianName: r.technicianName,
      customerName: c.name,
      entity: 'technical_reports',
      entityId: r.id,
    });
  }

  // ---------------- Garantias ----------------

  private async warrantyDTO(repos: Repositories, w: WarrantyRecord, today = this.today()): Promise<WarrantyDTO> {
    const e = w.equipmentId ? await repos.equipment.findById(w.equipmentId) : null;
    return {
      id: w.id,
      number: w.number,
      customerId: w.customerId,
      customerName: w.customerName,
      equipmentId: w.equipmentId,
      equipmentLabel: e ? equipmentLabel(e) : null,
      orderId: w.orderId,
      orderNumber: w.orderNumber,
      orderItemId: w.orderItemId,
      itemKind: w.itemKind,
      description: w.description,
      startDate: w.startDate,
      days: w.days,
      endDate: w.endDate,
      terms: w.terms,
      notes: w.notes,
      status: warrantyStatus(w, today),
      daysLeft: daysBetween(today, w.endDate),
      openClaims: w.openClaims,
      closedAt: w.closedAt?.toISOString() ?? null,
      closedByName: w.closedByName,
      closeReason: w.closeReason,
      createdAt: w.createdAt.toISOString(),
      version: w.version,
    };
  }

  private claimDTO(c: WarrantyClaimRecord): WarrantyClaimDTO {
    return {
      id: c.id,
      warrantyId: c.warrantyId,
      openedAt: c.openedAt.toISOString(),
      openedByName: c.openedByName,
      complaint: c.complaint,
      analysis: c.analysis,
      verdict: c.verdict,
      resolution: c.resolution,
      status: c.status,
      concludedAt: c.concludedAt?.toISOString() ?? null,
      concludedByName: c.concludedByName,
    };
  }

  private async detail(repos: Repositories, id: string): Promise<WarrantyDetailDTO> {
    const w = await repos.warranties.findById(id);
    if (!w) throw errors.notFound('Garantia');
    return { ...(await this.warrantyDTO(repos, w)), claims: (await repos.warranties.listClaims(w.id)).map((c) => this.claimDTO(c)) };
  }

  async listWarranties(ctx: ActorContext, input: ParsedInput<'warranties.list'>) {
    requirePermission(ctx, 'garantias.visualizar');
    const today = this.today();
    const r = await this.uow.read.warranties.list({ ...input, today, alertUntil: addDays(today, WARRANTY_ALERT_DAYS) });
    return { items: await Promise.all(r.items.map((w) => this.warrantyDTO(this.uow.read, w, today))), total: r.total };
  }

  async getWarranty(ctx: ActorContext, id: string) {
    requirePermission(ctx, 'garantias.visualizar');
    return this.detail(this.uow.read, id);
  }

  async createWarranty(ctx: ActorContext, input: ParsedInput<'warranties.create'>) {
    requirePermission(ctx, 'garantias.cadastrar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const same = await repos.warranties.findByRequestId(input.requestId);
      if (same) return this.warrantyDTO(repos, same);
      if (!(await repos.customers.findById(input.customerId))) throw errors.notFound('Cliente');
      if (input.equipmentId) {
        const e = await repos.equipment.findById(input.equipmentId);
        if (!e || e.customerId !== input.customerId) throw errors.validation('O equipamento escolhido não é deste cliente.');
      }
      if (input.orderId) {
        const o = await repos.orders.findById(input.orderId);
        if (!o || o.customerId !== input.customerId) throw errors.validation('A OS escolhida não é deste cliente.');
      }
      const w = await repos.warranties.insert(
        {
          id: newId(),
          number: await repos.warranties.nextNumber(),
          customerId: input.customerId,
          equipmentId: input.equipmentId,
          orderId: input.orderId,
          orderItemId: null,
          itemKind: input.itemKind,
          description: input.description,
          startDate: input.startDate,
          days: input.days,
          endDate: addDays(input.startDate, input.days),
          terms: input.terms ?? (await readTerms(repos)),
          notes: input.notes,
          requestId: input.requestId,
        },
        meta(ctx, at),
      );
      await recordAudit(repos, ctx, at, {
        action: 'garantias.criar',
        entity: 'warranties',
        entityId: w.id,
        summary: `Garantia nº ${w.number} cadastrada: ${w.description}, ${w.days} dias (até ${formatDay(w.endDate)}).`,
      });
      return this.warrantyDTO(repos, w);
    });
  }

  async updateWarranty(ctx: ActorContext, input: ParsedInput<'warranties.update'>) {
    requirePermission(ctx, 'garantias.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const w = await repos.warranties.findById(input.id);
      if (!w) throw errors.notFound('Garantia');
      if (w.state === 'encerrada') throw errors.invalidState('Garantia encerrada não pode ser alterada.');
      const d = input.data;
      const saved = await repos.warranties.update(w.id, input.version, { ...d, endDate: addDays(d.startDate, d.days) }, meta(ctx, at));
      if (!saved) throw errors.conflict('Esta garantia foi alterada por outra pessoa. Abra de novo.');
      const changes: string[] = [];
      if (w.days !== saved.days) changes.push(`prazo ${w.days} → ${saved.days} dias`);
      if (w.startDate !== saved.startDate) changes.push(`início ${formatDay(w.startDate)} → ${formatDay(saved.startDate)}`);
      if (w.description !== saved.description) changes.push('descrição');
      if (w.terms !== saved.terms) changes.push('termos');
      await recordAudit(repos, ctx, at, {
        action: 'garantias.editar',
        entity: 'warranties',
        entityId: w.id,
        summary: `Garantia nº ${w.number} editada${changes.length ? `: ${changes.join(', ')}` : ''}. Vence em ${formatDay(saved.endDate)}.`,
      });
      return this.warrantyDTO(repos, saved);
    });
  }

  async closeWarranty(ctx: ActorContext, input: ParsedInput<'warranties.close'>) {
    requirePermission(ctx, 'garantias.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const w = await repos.warranties.findById(input.id);
      if (!w) throw errors.notFound('Garantia');
      if (w.version !== input.version) throw errors.conflict('Esta garantia foi alterada por outra pessoa. Abra de novo.');
      if (w.state === 'encerrada') throw errors.invalidState('Esta garantia já foi encerrada.');
      if (w.openClaims) throw errors.invalidState('Conclua a solicitação de garantia aberta antes de encerrar.');
      const saved = await repos.warranties.setState(w.id, 'encerrada', { reason: input.reason, byName: ctx.userName }, meta(ctx, at));
      await recordAudit(repos, ctx, at, {
        action: 'garantias.encerrar',
        entity: 'warranties',
        entityId: w.id,
        summary: `Garantia nº ${w.number} encerrada.`,
        details: { motivo: input.reason },
      });
      return this.warrantyDTO(repos, saved);
    });
  }

  async openClaim(ctx: ActorContext, input: ParsedInput<'warranties.openClaim'>) {
    requirePermission(ctx, 'garantias.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const w = await repos.warranties.findById(input.warrantyId);
      if (!w) throw errors.notFound('Garantia');
      if (w.state === 'encerrada') throw errors.invalidState('Esta garantia está encerrada.');
      if (w.openClaims) throw errors.invalidState('Já existe uma solicitação aberta para esta garantia.');
      const expired = w.endDate < localDay(at);
      await repos.warranties.insertClaim(
        { id: newId(), warrantyId: w.id, openedAt: at, openedByName: ctx.userName, complaint: input.complaint },
        meta(ctx, at),
      );
      await repos.warranties.setState(w.id, 'em_analise', null, meta(ctx, at));
      await recordAudit(repos, ctx, at, {
        action: 'garantias.solicitacao',
        entity: 'warranties',
        entityId: w.id,
        summary: `Solicitação na garantia nº ${w.number}${expired ? ` (vencida em ${formatDay(w.endDate)})` : ''}: ${input.complaint}`,
      });
      return this.detail(repos, w.id);
    });
  }

  async updateClaim(ctx: ActorContext, input: ParsedInput<'warranties.updateClaim'>) {
    requirePermission(ctx, 'garantias.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const c = await repos.warranties.findClaim(input.id);
      if (!c) throw errors.notFound('Solicitação');
      if (c.status !== 'aberta') throw errors.invalidState('Esta solicitação já foi concluída.');
      await repos.warranties.updateClaim(c.id, { analysis: input.analysis }, meta(ctx, at));
      return this.detail(repos, c.warrantyId);
    });
  }

  async concludeClaim(ctx: ActorContext, input: ParsedInput<'warranties.concludeClaim'>) {
    requirePermission(ctx, 'garantias.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const c = await repos.warranties.findClaim(input.id);
      if (!c) throw errors.notFound('Solicitação');
      if (c.status !== 'aberta') throw errors.invalidState('Esta solicitação já foi concluída.');
      const w = (await repos.warranties.findById(c.warrantyId))!;
      await repos.warranties.updateClaim(
        c.id,
        {
          analysis: input.analysis,
          verdict: input.verdict,
          resolution: input.resolution,
          status: 'concluida',
          concludedAt: at,
          concludedByName: ctx.userName,
        },
        meta(ctx, at),
      );
      await repos.warranties.setState(
        w.id,
        input.closeWarranty ? 'encerrada' : 'ativa',
        input.closeWarranty ? { reason: `Solicitação concluída: ${input.resolution}`, byName: ctx.userName } : null,
        meta(ctx, at),
      );
      await recordAudit(repos, ctx, at, {
        action: 'garantias.parecer',
        entity: 'warranties',
        entityId: w.id,
        summary: `Garantia nº ${w.number}: parecer ${CLAIM_VERDICTS[input.verdict].toLowerCase()}. ${input.resolution}${input.closeWarranty ? ' Garantia encerrada.' : ''}`,
      });
      return this.detail(repos, w.id);
    });
  }

  async terms(ctx: ActorContext) {
    requirePermission(ctx, 'garantias.visualizar');
    return { terms: await readTerms(this.uow.read) };
  }

  async setTerms(ctx: ActorContext, terms: string) {
    requirePermission(ctx, 'configuracoes.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      await repos.settings.set(WARRANTY_TERMS_KEY, terms, meta(ctx, at));
      await recordAudit(repos, ctx, at, {
        action: 'garantias.termos',
        entity: 'settings',
        entityId: WARRANTY_TERMS_KEY,
        summary: 'Alterou os termos padrão da garantia. Vale para as próximas garantias.',
      });
      return { terms };
    });
  }

  async warrantyPdf(ctx: ActorContext, id: string) {
    requirePermission(ctx, 'garantias.visualizar');
    const repos = this.uow.read;
    const w = await this.detail(repos, id);
    const c = (await repos.customers.findById(w.customerId))!;
    const e = w.equipmentId ? await repos.equipment.findById(w.equipmentId) : null;
    const claims = w.claims.length
      ? `<div class="box"><h3>Solicitações de garantia</h3><table class="items"><thead><tr><th>Aberta em</th><th>Problema relatado</th><th>Análise e parecer</th></tr></thead><tbody>${w.claims
          .map(
            (x) =>
              `<tr><td>${escapeHtml(brDateTime.format(new Date(x.openedAt)))}</td><td>${multiline(x.complaint)}</td><td>${x.analysis ? `${multiline(x.analysis)}<br/>` : ''}${
                x.verdict ? `<strong>${escapeHtml(CLAIM_VERDICTS[x.verdict])}</strong>: ${multiline(x.resolution)}` : '<em>Em análise</em>'
              }</td></tr>`,
          )
          .join('')}</tbody></table></div>`
      : '';
    const statusLabel = { vigente: 'Vigente', vencida: 'Vencida', em_analise: 'Em análise', encerrada: 'Encerrada' }[w.status];
    const bodyHtml = `<style>${docCss}</style>
      <p>Garantia nº <strong>${w.number}</strong>${w.orderNumber ? ` · OS de origem nº ${w.orderNumber}` : ''} · Situação: <strong>${statusLabel}</strong></p>
      ${peopleHtml(c, e)}
      <div class="box"><h3>Cobertura</h3><table class="kv">
        <tr><th>${escapeHtml(WARRANTY_ITEM_KINDS[w.itemKind])}</th><td>${escapeHtml(w.description)}</td></tr>
        <tr><th>Início</th><td>${formatDay(w.startDate)}</td></tr>
        <tr><th>Prazo</th><td>${w.days} dias</td></tr>
        <tr><th>Vencimento</th><td><strong>${formatDay(w.endDate)}</strong></td></tr>
      </table></div>
      ${w.terms ? `<div class="box"><h3>Termos da garantia</h3><p>${multiline(w.terms)}</p></div>` : ''}
      ${w.notes ? `<div class="box"><h3>Observações</h3><p>${multiline(w.notes)}</p></div>` : ''}
      ${claims}
      ${w.status === 'encerrada' ? `<p class="muted">Encerrada em ${escapeHtml(brDateTime.format(new Date(w.closedAt!)))}: ${escapeHtml(w.closeReason ?? '')}</p>` : ''}`;
    return this.documents.issue(ctx, {
      docType: 'garantia',
      folder: 'Garantias',
      fileName: w.orderNumber
        ? `Garantia-${w.number}-OS-${w.orderNumber}-${firstNameForFile(c.name)}`
        : `Garantia-${w.number}-${firstNameForFile(c.name)}`,
      title: 'Comprovante de garantia',
      subtitle: `Nº ${w.number}`,
      bodyHtml,
      technicianName: ctx.userName,
      customerName: c.name,
      entity: 'warranties',
      entityId: w.id,
    });
  }
}
