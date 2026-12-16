import {
  ACCESSORIES,
  computeTotals,
  financialSummary,
  formatDay,
  localDay,
  WARRANTY_ITEM_KINDS,
  richTextToHtml,
  richTextToPlain,
  formatMoney,
  formatPercent,
  PRODUCT_USAGES,
  EQUIPMENT_CONFIG_FIELDS,
  EQUIPMENT_CONFIG_LABELS,
  formatDocument,
  formatPhone,
  GENERAL_CONDITIONS,
  INSPECTION_ITEMS,
  OPEN_STATUSES,
  OS_STATUS_BY_KEY,
  OS_STATUS_KEYS,
  OS_TRANSITIONS,
  type AttachmentDTO,
  type OsCountsDTO,
  type OsDetailDTO,
  type OsDTO,
  type OsEventDTO,
  type OsEventKind,
  type OsListItemDTO,
  type OsStatusKey,
  type ParsedInput,
  type PhotoDTO,
  addDays,
  localDayStart,
} from '@enova/contracts';
import { escapeHtml } from '@enova/documents';
import type { ActorContext } from './context';
import { AppError, errors } from './errors';
import { newId, type Clock } from './ids';
import type { AttachmentRecord, AuditMeta, FileStorage, OrderPatch, OrderRecord, OrderRow, Repositories, UnitOfWork } from './ports';
import { can, requirePermission } from './authorization';
import { recordAudit } from './audit';
import { equipmentLabel, toCustomerDTO, toEquipmentDTO, toInspectionDTO, type EquipmentService } from './customers';
import { firstNameForFile, type DocumentService } from './documents';
import { readText } from './texts';
import { STALE_DAYS } from './dashboard';
import { toItemDTO } from './catalog';
import { toPaymentDTO, toQuoteDTO } from './payments';
import { readConsumeOn, syncOrderStock } from './stock';
import { warrantiesOnDelivery } from './aftersales';

const DAY = 86_400_000;

async function forOrderFinance(repos: Repositories, o: OrderRecord, items: import('@enova/contracts').OsItemDTO[]) {
  const quote = toQuoteDTO(o, items);
  const payments = (await repos.payments.listByOrder(o.id)).map(toPaymentDTO);
  return {
    quote,
    payments,
    financial: financialSummary(quote.finalCents, payments),
  };
}
const meta = (ctx: ActorContext, at: Date): AuditMeta => ({
  actorId: ctx.userId,
  deviceId: ctx.deviceId,
  at,
});
const statusLabel = (s: OsStatusKey) => OS_STATUS_BY_KEY[s].label;
const FINAL: OsStatusKey[] = ['entregue', 'recusada', 'cancelada'];

/** Data e hora no horário de Brasília para textos e documentos. */
const brDateTime = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'America/Sao_Paulo',
});

function rowLabel(r: OrderRow) {
  return equipmentLabel({
    type: r.equipmentType,
    brand: r.equipmentBrand,
    model: r.equipmentModel,
  });
}

export function toAttachmentDTO(a: AttachmentRecord): AttachmentDTO {
  return {
    id: a.id,
    fileName: a.fileName,
    mimeType: a.mimeType,
    sizeBytes: a.sizeBytes,
    description: a.description,
    createdAt: a.createdAt.toISOString(),
    createdByName: a.createdByName,
  };
}

/** Troca {marcadores} em HTML já sanitizado; valor vazio vira linha para preencher à mão. */
function fillHtmlTemplate(html: string, vars: Record<string, string | null | undefined>): string {
  return html.replace(/\{([a-z_]+)\}/g, (m, k: string) => {
    if (!(k in vars)) return m;
    const v = vars[k];
    return v ? `<strong>${escapeHtml(v)}</strong>` : '______________________________';
  });
}

export class OrderService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly clock: Clock,
    private readonly equipment: EquipmentService,
    private readonly documents: DocumentService,
    private readonly files: FileStorage,
  ) {}

  private listItem(r: OrderRow, now: Date): OsListItemDTO {
    return {
      id: r.id,
      number: r.number,
      status: r.status,
      enteredAt: r.enteredAt.toISOString(),
      leftAt: (r.deliveredAt ?? r.cancelledAt)?.toISOString() ?? null,
      updatedAt: r.updatedAt.toISOString(),
      customerId: r.customerId,
      customerName: r.customerName,
      customerPhone: r.customerPhone,
      equipmentId: r.equipmentId,
      equipmentLabel: rowLabel(r),
      reportedDefect: r.reportedDefect,
      daysSinceChange: Math.floor((now.getTime() - r.statusChangedAt.getTime()) / DAY),
    };
  }

  private dto(r: OrderRow, now: Date): OsDTO {
    return {
      ...this.listItem(r, now),
      version: r.version,
      diagnosis: r.diagnosis,
      notes: r.notes,
      internalNotes: r.internalNotes ?? null,
      nfseNumber: r.nfseNumber ?? null,
      nfseIssuedOn: r.nfseIssuedOn ?? null,
      concludedAt: r.concludedAt?.toISOString() ?? null,
      deliveredAt: r.deliveredAt?.toISOString() ?? null,
      deliveredTo: r.deliveredTo,
      deliveryOpinion: r.deliveryOpinion,
      evaluationFeeCents: r.evaluationFeeCents ?? null,
      cancelledAt: r.cancelledAt?.toISOString() ?? null,
      cancelReason: r.cancelReason,
      openedByName: r.openedByName,
      statusChangedAt: r.statusChangedAt.toISOString(),
    };
  }

  private async mustGet(repos: Repositories, id: string) {
    const r = await repos.orders.findById(id);
    if (!r) throw errors.notFound('Ordem de serviço');
    return r;
  }

  private async event(
    repos: Repositories,
    ctx: ActorContext,
    at: Date,
    orderId: string,
    kind: OsEventKind,
    summary: string,
    extra: {
      from?: OsStatusKey | null;
      to?: OsStatusKey | null;
      before?: string | null;
      after?: string | null;
    } = {},
  ) {
    await repos.orders.insertEvent({
      id: newId(),
      orderId,
      at,
      userId: ctx.userId,
      userName: ctx.userName,
      kind,
      fromStatus: extra.from ?? null,
      toStatus: extra.to ?? null,
      summary,
      before: extra.before ?? null,
      after: extra.after ?? null,
      deviceId: ctx.deviceId,
    });
  }

  /** Para onde esta OS pode ir, considerando as permissões do usuário. */
  nextStatuses(ctx: ActorContext, status: OsStatusKey): OsStatusKey[] {
    return OS_TRANSITIONS[status].filter((s) => (s === 'cancelada' ? can(ctx, 'os.cancelar') : can(ctx, 'os.alterar_status')));
  }

  // ---------------- Consultas ----------------

  async list(ctx: ActorContext, q: ParsedInput<'orders.list'>) {
    requirePermission(ctx, 'os.visualizar');
    const r = await this.uow.read.orders.search({
      query: q?.query,
      statuses: q?.statuses,
      customerId: q?.customerId,
      equipmentId: q?.equipmentId,
      staleBefore: q?.staleOnly ? new Date(this.clock.now().getTime() - STALE_DAYS * DAY) : undefined,
      periodFrom: q?.periodFrom ? localDayStart(q.periodFrom) : undefined,
      periodBefore: q?.periodTo ? localDayStart(addDays(q.periodTo, 1)) : undefined,
      periodBy: q?.periodBy ?? 'entrada',
      limit: q?.limit ?? 50,
      offset: q?.offset ?? 0,
    });
    const now = this.clock.now();
    return { total: r.total, items: r.items.map((i) => this.listItem(i, now)) };
  }

  async openForEquipment(ctx: ActorContext, equipmentId: string) {
    requirePermission(ctx, 'os.visualizar');
    const r = await this.uow.read.orders.search({
      equipmentId,
      statuses: OPEN_STATUSES,
      limit: 20,
      offset: 0,
    });
    const now = this.clock.now();
    return r.items.map((i) => this.listItem(i, now));
  }

  async counts(ctx: ActorContext): Promise<OsCountsDTO> {
    requirePermission(ctx, 'os.visualizar');
    const c = await this.uow.read.orders.countByStatus();
    return {
      byStatus: Object.fromEntries(OS_STATUS_KEYS.map((k) => [k, c[k] ?? 0])) as OsCountsDTO['byStatus'],
    };
  }

  async get(ctx: ActorContext, id: string): Promise<OsDetailDTO> {
    requirePermission(ctx, 'os.visualizar');
    const repos = this.uow.read;
    const r = await this.mustGet(repos, id);
    const customer = await repos.customers.findById(r.customerId);
    const eq = await repos.equipment.findById(r.equipmentId);
    if (!customer || !eq) throw errors.invalidState('Cliente ou equipamento desta OS não encontrado.');
    const inspection = await repos.inspections.findByOrder(id);
    const photos: PhotoDTO[] = await Promise.all((await repos.photos.listByOrder(id)).map((p) => this.equipment.photoDTO(p)));
    const attachments = (await repos.attachments.listByOrder(id)).map(toAttachmentDTO);
    const events: OsEventDTO[] = (await repos.orders.listEvents(id)).map((e) => ({
      id: e.id,
      at: e.at.toISOString(),
      kind: e.kind,
      userName: e.userName,
      fromStatus: e.fromStatus,
      toStatus: e.toStatus,
      summary: e.summary,
      before: e.before,
      after: e.after,
    }));
    const items = (await repos.orderItems.listByOrder(id)).map(toItemDTO);
    return {
      order: this.dto(r, this.clock.now()),
      customer: toCustomerDTO(customer, await repos.customers.countEquipment(customer.id)),
      equipment: toEquipmentDTO(eq),
      inspection: inspection ? toInspectionDTO(inspection) : null,
      photos,
      attachments,
      events,
      nextStatuses: this.nextStatuses(ctx, r.status),
      items,
      totals: computeTotals(items),
      ...(await forOrderFinance(repos, r, items)),
      stock: {
        consumedAt: r.stockConsumedAt?.toISOString() ?? null,
        consumeOn: await readConsumeOn(repos.settings),
        hasProducts: items.some((i) => i.kind === 'produto'),
      },
    };
  }

  // ---------------- Abertura ----------------

  /**
   * Abre a OS: número sequencial, avaliação visual e acessórios da entrada e histórico,
   * tudo na mesma transação. As fotos da entrada são enviadas logo depois (orders.addPhotos).
   */
  async open(ctx: ActorContext, input: ParsedInput<'orders.open'>): Promise<OsDTO> {
    requirePermission(ctx, 'os.cadastrar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const customer = await repos.customers.findById(input.customerId);
      if (!customer) throw errors.notFound('Cliente');
      const eq = await repos.equipment.findById(input.equipmentId);
      if (!eq) throw errors.notFound('Equipamento');
      if (eq.customerId !== customer.id) throw errors.validation('Este equipamento não pertence ao cliente escolhido.');

      const open = await repos.orders.search({
        equipmentId: eq.id,
        statuses: OPEN_STATUSES,
        limit: 5,
        offset: 0,
      });
      if (open.total && !input.confirmOpenOrder) {
        throw new AppError('CONFLICT', `Este equipamento já tem OS em aberto (nº ${open.items.map((o) => o.number).join(', ')}).`, {
          kind: 'open_order',
          orders: open.items.map((o) => ({
            id: o.id,
            number: o.number,
            status: o.status,
          })),
        });
      }

      const id = newId();
      const number = await repos.orders.nextNumber();
      await repos.orders.insert(
        {
          id,
          number,
          customerId: customer.id,
          equipmentId: eq.id,
          status: 'aguardando_avaliacao',
          enteredAt: at,
          statusChangedAt: at,
          reportedDefect: input.reportedDefect,
          diagnosis: null,
          notes: input.notes,
          concludedAt: null,
          deliveredAt: null,
          deliveredTo: null,
          deliveryOpinion: null,
          cancelledAt: null,
          cancelReason: null,
        },
        meta(ctx, at),
      );
      await repos.inspections.insert(
        {
          ...input.inspection,
          id: newId(),
          equipmentId: eq.id,
          serviceOrderId: id,
          inspectedAt: at,
          inspectedBy: ctx.userId,
        },
        meta(ctx, at),
      );
      await this.event(repos, ctx, at, id, 'abertura', `OS nº ${number} aberta. Status: ${statusLabel('aguardando_avaliacao')}.`, {
        to: 'aguardando_avaliacao',
      });
      const observed = input.inspection.items.map((i) => INSPECTION_ITEMS[i.key].toLowerCase());
      await this.event(
        repos,
        ctx,
        at,
        id,
        'avaliacao',
        `Avaliação visual na entrada: ${GENERAL_CONDITIONS[input.inspection.generalCondition].split(':')[0]!.toLowerCase()}` +
          (observed.length ? `; observado: ${observed.join(', ')}` : '; sem avarias observadas') +
          (input.inspection.accessories.length
            ? `; acessórios: ${input.inspection.accessories.map((a) => ACCESSORIES[a.key].toLowerCase()).join(', ')}`
            : '') +
          '.',
      );
      await recordAudit(repos, ctx, at, {
        action: 'os.abrir',
        entity: 'equipment',
        entityId: eq.id,
        summary: `Abriu a OS nº ${number} para ${equipmentLabel(eq)} de ${customer.name}.`,
      });
      return this.dto((await repos.orders.findById(id))!, at);
    });
  }

  async addPhotos(ctx: ActorContext, input: ParsedInput<'orders.addPhotos'>): Promise<PhotoDTO[]> {
    requirePermission(ctx, 'os.editar');
    // Fotos podem entrar mesmo depois da entrega (ex.: registro do equipamento na saída).
    const r = await this.mustGet(this.uow.read, input.id);
    const photos = await this.equipment.storePhotos(
      ctx,
      {
        equipmentId: r.equipmentId,
        filePaths: input.filePaths,
        category: input.category,
        description: input.description,
      },
      { id: r.id, number: r.number },
    );
    await this.uow.run((repos) => this.event(repos, ctx, this.clock.now(), r.id, 'fotos', `Adicionou ${photos.length} foto(s).`));
    return photos;
  }

  // ---------------- Anexos (PDF, Word, Excel, texto) ----------------

  async addAttachments(ctx: ActorContext, input: ParsedInput<'orders.addAttachments'>): Promise<AttachmentDTO[]> {
    requirePermission(ctx, 'os.editar');
    const r = await this.mustGet(this.uow.read, input.id);
    const at = this.clock.now();
    const stored: ({ id: string } & Awaited<ReturnType<FileStorage['importFile']>>)[] = [];
    for (const path of input.filePaths) {
      const id = newId();
      stored.push({ id, ...(await this.files.importFile(path, `OrdensServico/Anexos/${at.getUTCFullYear()}/OS-${r.number}`, id)) });
    }
    return this.uow.run(async (repos) => {
      const saved = [];
      for (const f of stored)
        saved.push(
          await repos.attachments.insert(
            {
              id: f.id,
              serviceOrderId: r.id,
              fileName: f.fileName,
              relativePath: f.relativePath,
              mimeType: f.mimeType,
              sizeBytes: f.sizeBytes,
              sha256: f.sha256,
              description: input.description,
              createdByName: ctx.userName,
            },
            meta(ctx, at),
          ),
        );
      await this.event(
        repos,
        ctx,
        at,
        r.id,
        'anexo',
        `Anexou ${saved.map((a) => a.fileName).join(', ')}.${input.description ? ` ${input.description}` : ''}`,
      );
      return saved.map(toAttachmentDTO);
    });
  }

  async removeAttachment(ctx: ActorContext, id: string) {
    requirePermission(ctx, 'os.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const a = await repos.attachments.findById(id);
      if (!a) throw errors.notFound('Anexo');
      await repos.attachments.softDelete(id, meta(ctx, at));
      await this.event(repos, ctx, at, a.serviceOrderId, 'anexo', `Removeu o anexo ${a.fileName}.`);
      return { ok: true as const };
    });
  }

  /** Caminho do anexo dentro da pasta de dados (o aplicativo abre com o programa padrão do Windows). */
  async attachmentPath(ctx: ActorContext, id: string) {
    requirePermission(ctx, 'os.visualizar');
    const a = await this.uow.read.attachments.findById(id);
    if (!a) throw errors.notFound('Anexo');
    return a.relativePath;
  }

  // ---------------- Alterações ----------------

  async updateTexts(ctx: ActorContext, input: ParsedInput<'orders.updateTexts'>): Promise<OsDTO> {
    requirePermission(ctx, 'os.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const before = await this.mustGet(repos, input.id);
      if (FINAL.includes(before.status))
        throw errors.invalidState(`A OS nº ${before.number} está ${statusLabel(before.status).toLowerCase()} e não pode ser alterada.`);
      const patch: OrderPatch = {
        reportedDefect: input.reportedDefect,
        diagnosis: input.diagnosis,
        notes: input.notes,
      };
      const saved = await repos.orders.update(input.id, input.version, patch, meta(ctx, at));
      if (!saved) throw errors.conflict('Esta OS foi alterada por outra pessoa enquanto você editava. Abra de novo e refaça a alteração.');
      if (before.reportedDefect !== input.reportedDefect)
        await this.event(repos, ctx, at, input.id, 'defeito', 'Alterou o defeito relatado.', {
          before: before.reportedDefect,
          after: input.reportedDefect,
        });
      if ((before.diagnosis ?? null) !== input.diagnosis)
        await this.event(
          repos,
          ctx,
          at,
          input.id,
          'diagnostico',
          before.diagnosis ? 'Alterou o laudo técnico.' : 'Registrou o laudo técnico.',
          {
            before: richTextToPlain(before.diagnosis) || null,
            after: richTextToPlain(input.diagnosis) || null,
          },
        );
      if ((before.notes ?? null) !== input.notes)
        await this.event(repos, ctx, at, input.id, 'observacao', 'Alterou as observações.', { before: before.notes, after: input.notes });
      return this.dto((await repos.orders.findById(input.id))!, at);
    });
  }

  /** Observações internas dos técnicos: podem ser escritas em qualquer status e nunca saem para o cliente. */
  /** Registra a NFS-e emitida fora do sistema (Emissor Nacional, sem certificado). */
  async setNfse(ctx: ActorContext, input: ParsedInput<'orders.setNfse'>): Promise<OsDTO> {
    requirePermission(ctx, 'os.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const before = await this.mustGet(repos, input.id);
      const number = input.number;
      const issuedOn = number ? input.issuedOn : null;
      if (number && !issuedOn) throw errors.validation('Informe a data de emissão da nota.');
      if ((before.nfseNumber ?? null) === number && (before.nfseIssuedOn ?? null) === issuedOn)
        return this.dto((await repos.orders.findById(input.id))!, at);
      const saved = await repos.orders.update(input.id, input.version, { nfseNumber: number, nfseIssuedOn: issuedOn }, meta(ctx, at));
      if (!saved) throw errors.conflict('Esta OS foi alterada por outra pessoa enquanto você editava. Abra de novo e refaça a alteração.');
      const day = (d: string) => d.split('-').reverse().join('/');
      await this.event(
        repos,
        ctx,
        at,
        input.id,
        'nfse',
        number ? `Registrou a NFS-e nº ${number}, emitida em ${day(issuedOn!)}.` : `Removeu o registro da NFS-e nº ${before.nfseNumber}.`,
        { before: before.nfseNumber ?? null, after: number },
      );
      return this.dto((await repos.orders.findById(input.id))!, at);
    });
  }

  async updateInternalNotes(ctx: ActorContext, input: ParsedInput<'orders.updateInternalNotes'>): Promise<OsDTO> {
    requirePermission(ctx, 'os.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const before = await this.mustGet(repos, input.id);
      if ((before.internalNotes ?? null) === input.internalNotes) return this.dto((await repos.orders.findById(input.id))!, at);
      const saved = await repos.orders.update(input.id, input.version, { internalNotes: input.internalNotes }, meta(ctx, at));
      if (!saved) throw errors.conflict('Esta OS foi alterada por outra pessoa enquanto você editava. Abra de novo e refaça a alteração.');
      await this.event(repos, ctx, at, input.id, 'observacao', 'Alterou as observações internas.', {
        before: before.internalNotes ?? null,
        after: input.internalNotes,
      });
      return this.dto((await repos.orders.findById(input.id))!, at);
    });
  }

  async changeStatus(ctx: ActorContext, input: ParsedInput<'orders.changeStatus'>): Promise<OsDTO> {
    requirePermission(ctx, input.to === 'cancelada' ? 'os.cancelar' : 'os.alterar_status');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const r = await this.mustGet(repos, input.id);
      if (!OS_TRANSITIONS[r.status].includes(input.to)) {
        throw errors.invalidState(`Não é possível passar de "${statusLabel(r.status)}" para "${statusLabel(input.to)}".`);
      }
      const patch: OrderPatch = { status: input.to, statusChangedAt: at };
      if (input.to === 'servico_concluido' && !r.concludedAt) patch.concludedAt = at;
      let pendingCents = 0;
      if (input.to === 'entregue') {
        patch.deliveredAt = at;
        patch.deliveredTo = input.deliveredTo ?? r.customerName;
        patch.deliveryOpinion = input.deliveryOpinion ?? null;
        const quote = toQuoteDTO(r, (await repos.orderItems.listByOrder(r.id)).map(toItemDTO));
        pendingCents = financialSummary(quote.finalCents, (await repos.payments.listByOrder(r.id)).map(toPaymentDTO)).balanceCents;
        if (pendingCents > 0 && !input.acceptPending)
          throw errors.invalidState(
            `Ainda faltam ${formatMoney(pendingCents)} a receber nesta OS. Registre o pagamento ou confirme a entrega com valor pendente.`,
          );
      }
      if (input.to === 'cancelada' || input.to === 'recusada') {
        patch.cancelledAt = at;
        patch.cancelReason = input.to === 'recusada' ? (input.note ?? 'Orçamento recusado pelo cliente.') : input.note;
      }
      if (input.to === 'recusada') {
        patch.evaluationFeeCents = input.evaluationFeeCents ?? 0;
        patch.deliveredTo = input.deliveredTo ?? r.customerName;
        patch.deliveryOpinion = input.deliveryOpinion ?? null;
      }
      const saved = await repos.orders.update(r.id, input.version, patch, meta(ctx, at));
      if (!saved) throw errors.conflict('Esta OS foi alterada por outra pessoa. Abra de novo e tente outra vez.');

      const kind: OsEventKind =
        input.to === 'entregue' ? 'entrega' : input.to === 'cancelada' || input.to === 'recusada' ? 'cancelamento' : 'status';
      const summary =
        input.to === 'entregue'
          ? `Equipamento entregue a ${patch.deliveredTo}.${pendingCents > 0 ? ` Entregue com ${formatMoney(pendingCents)} a receber.` : ' Valores acertados.'}`
          : input.to === 'cancelada'
            ? `OS cancelada. Justificativa: ${input.note}`
            : input.to === 'recusada'
              ? `Orçamento recusado: equipamento devolvido sem reparo. Taxa de avaliação: ${formatMoney(input.evaluationFeeCents ?? 0)}.${input.note ? ` ${input.note}` : ''}`
              : `Status: ${statusLabel(r.status)} → ${statusLabel(input.to)}.`;
      await this.event(
        repos,
        ctx,
        at,
        r.id,
        kind,
        input.note && input.to !== 'cancelada' && input.to !== 'recusada' ? `${summary} ${input.note}` : summary,
        {
          from: r.status,
          to: input.to,
        },
      );
      await recordAudit(repos, ctx, at, {
        action: input.to === 'cancelada' ? 'os.cancelar' : 'os.status',
        entity: 'equipment',
        entityId: r.equipmentId,
        summary: `OS nº ${r.number}: ${statusLabel(r.status)} → ${statusLabel(input.to)}.`,
      });
      await syncOrderStock(repos, ctx, at, r.id);
      if (input.to === 'entregue') await warrantiesOnDelivery(repos, ctx, at, r.id);
      return this.dto((await repos.orders.findById(r.id))!, at);
    });
  }

  /** Reabre OS entregue ou cancelada. Guarda o motivo no histórico e na auditoria; nada é apagado. */
  async reopen(ctx: ActorContext, input: ParsedInput<'orders.reopen'>): Promise<OsDTO> {
    requirePermission(ctx, 'os.reabrir');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const r = await this.mustGet(repos, input.id);
      if (r.status !== 'entregue' && r.status !== 'cancelada' && r.status !== 'recusada')
        throw errors.invalidState(
          `A OS nº ${r.number} está em "${statusLabel(r.status)}". Só OS entregue, recusada ou cancelada precisa ser reaberta.`,
        );
      const patch: OrderPatch = { status: input.to, statusChangedAt: at };
      if (r.status === 'entregue') {
        patch.deliveredAt = null;
        patch.deliveredTo = null;
      } else {
        patch.cancelledAt = null;
        patch.cancelReason = null;
      }
      const concludedStates = ['servico_concluido', 'cliente_avisado', 'pronta_para_retirada'];
      if (!concludedStates.includes(input.to)) patch.concludedAt = null;
      const saved = await repos.orders.update(r.id, input.version, patch, meta(ctx, at));
      if (!saved) throw errors.conflict('Esta OS foi alterada por outra pessoa. Abra de novo e tente outra vez.');
      const summary = `OS reaberta: ${statusLabel(r.status)} → ${statusLabel(input.to)}. Motivo: ${input.reason}`;
      await this.event(repos, ctx, at, r.id, 'status', summary, { from: r.status, to: input.to });
      await recordAudit(repos, ctx, at, {
        action: 'os.reabrir',
        entity: 'equipment',
        entityId: r.equipmentId,
        summary: `OS nº ${r.number} reaberta (${statusLabel(r.status)} → ${statusLabel(input.to)}).`,
        details: {
          motivo: input.reason,
          antes:
            r.status === 'entregue'
              ? { entregueEm: r.deliveredAt, retiradoPor: r.deliveredTo }
              : { canceladaEm: r.cancelledAt, justificativa: r.cancelReason },
        },
      });
      await syncOrderStock(repos, ctx, at, r.id);
      return this.dto((await repos.orders.findById(r.id))!, at);
    });
  }

  // ---------------- Documento ----------------

  /** Termo de entrega do equipamento: laudo, serviços e produtos, parecer de entrega, garantias e acerto de valores. */
  async deliveryTerm(ctx: ActorContext, id: string) {
    requirePermission(ctx, 'os.visualizar');
    const d = await this.get(ctx, id);
    const o = d.order;
    const returned = o.status === 'recusada' && !!o.cancelledAt;
    const handedAt = o.status === 'entregue' ? o.deliveredAt : returned ? o.cancelledAt : null;
    if (!handedAt) throw errors.invalidState('O termo de entrega só é gerado depois que a OS é entregue ou recusada (devolvida).');
    const parts = this.docParts(d);
    const q = d.quote;
    const f = d.financial;
    const money = (c: number) => escapeHtml(formatMoney(c));
    const today = localDay(this.clock.now());
    const warranties = (
      await this.uow.read.warranties.list({ status: 'todas', today, alertUntil: today, orderId: o.id, limit: 200, offset: 0 })
    ).items.sort((a, b) => a.number - b.number);
    const itemRows = (kind: 'servico' | 'produto') =>
      d.items
        .filter((i) => i.kind === kind)
        .map(
          (i) =>
            `<tr><td>${escapeHtml(i.name)}${i.serialNumber ? `<div class="sub">Série ${escapeHtml(i.serialNumber)}</div>` : ''}</td><td class="n">${i.quantity}</td><td class="n">${money(i.totalCents)}</td></tr>`,
        )
        .join('');
    const itemsTable = (kind: 'servico' | 'produto', title: string) => {
      const rows = itemRows(kind);
      return rows
        ? `<h3>${title}</h3><table class="items"><thead><tr><th>Descrição</th><th class="n">Qtd.</th><th class="n">Total</th></tr></thead><tbody>${rows}</tbody></table>`
        : '';
    };
    const discounts = q.totalCents - q.finalCents;
    const valid = d.payments.filter((p) => p.status === 'valido');
    const paymentsHtml = valid.length
      ? `<table class="items"><thead><tr><th>Data</th><th>Forma</th><th class="n">Valor</th></tr></thead><tbody>${valid
          .map(
            (p) =>
              `<tr><td>${escapeHtml(brDateTime.format(new Date(p.paidAt)))}</td><td>${escapeHtml(p.methodName)}</td><td class="n">${money(p.amountCents)}</td></tr>`,
          )
          .join('')}</tbody></table>`
      : '<p>Nenhum pagamento registrado.</p>';
    const settled = f.balanceCents === 0;
    const bodyHtml = `<style>
        table.items{border-collapse:collapse;width:100%;font-size:11px}
        table.items th,table.items td{border-bottom:1px solid #e5e5e5;padding:4px 6px;text-align:left;vertical-align:top}
        table.items th{color:#555;font-weight:600;background:#f6f6f6}
        table.items .n{text-align:right;white-space:nowrap}
        table.items .sub{color:#666;font-size:10px}
        table.totals{margin:8px 0 0 auto;border-collapse:collapse;font-size:12px}
        table.totals th{text-align:right;font-weight:400;color:#555;padding:2px 10px}
        table.totals td{text-align:right;padding:2px 6px;white-space:nowrap}
        table.totals tr.grand th,table.totals tr.grand td{font-weight:700;color:#111;border-top:1px solid #ccc}
        .decl{border:1px solid #999;border-radius:6px;padding:8px 10px;margin-top:10px;font-size:12px}
        ${parts.css}
      </style>
      <p>${returned ? 'Devolvido sem reparo em' : 'Entregue em'} <strong>${escapeHtml(brDateTime.format(new Date(handedAt)))}</strong> a <strong>${escapeHtml(o.deliveredTo ?? d.customer.name)}</strong> · Entrada em ${escapeHtml(
        brDateTime.format(new Date(o.enteredAt)),
      )}</p>
      ${parts.peopleHtml}
      ${parts.defectHtml}
      ${o.diagnosis ? `<div class="box"><h3>Laudo técnico</h3><div class="rich">${richTextToHtml(o.diagnosis)}</div></div>` : ''}
      ${!returned && d.items.length ? `<div class="box">${itemsTable('servico', 'Serviços executados')}${itemsTable('produto', 'Produtos e peças')}</div>` : ''}
      ${o.deliveryOpinion ? `<div class="box"><h3>Parecer técnico de entrega</h3><p>${escapeHtml(o.deliveryOpinion).replace(/\n/g, '<br/>')}</p></div>` : ''}
      ${
        warranties.length
          ? `<div class="box"><h3>Garantias</h3><table class="items"><thead><tr><th>Nº</th><th>Coberto</th><th>Tipo</th><th class="n">Prazo</th><th class="n">Vence em</th></tr></thead><tbody>${warranties
              .map(
                (w) =>
                  `<tr><td>${w.number}</td><td>${escapeHtml(w.description)}</td><td>${escapeHtml(WARRANTY_ITEM_KINDS[w.itemKind])}</td><td class="n">${w.days} dias</td><td class="n">${escapeHtml(formatDay(w.endDate))}</td></tr>`,
              )
              .join('')}</tbody></table><p class="sub">${escapeHtml(warranties[0]!.terms).replace(/\n/g, '<br/>')}</p></div>`
          : ''
      }
      <div class="box"><h3>Valores</h3>${paymentsHtml}
        <table class="totals">
          ${
            returned
              ? `<tr><th>Orçamento recusado · taxa de avaliação</th><td>${money(o.evaluationFeeCents ?? 0)}</td></tr>`
              : `<tr><th>Total dos serviços e produtos</th><td>${money(q.totalCents)}</td></tr>
          ${discounts ? `<tr><th>Descontos</th><td>− ${money(discounts)}</td></tr>` : ''}
          <tr><th>Valor final</th><td>${money(q.finalCents)}</td></tr>`
          }
          <tr><th>Pago</th><td>${money(f.paidCents)}</td></tr>
          <tr class="grand"><th>${settled ? 'Saldo' : 'Falta receber'}</th><td>${money(f.balanceCents)}</td></tr>
        </table>
      </div>
      <div class="decl">${
        returned
          ? 'Declaro que recebi de volta o equipamento descrito acima, sem reparo, nas condições informadas no parecer técnico de entrega'
          : 'Declaro que recebi o equipamento descrito acima, com os serviços e produtos relacionados, nas condições informadas no parecer técnico de entrega'
      }${
        settled
          ? ', e que <strong>todos os valores foram acertados</strong>.'
          : `. Fica pendente o pagamento de <strong>${money(f.balanceCents)}</strong>.`
      }</div>`;
    const issued = await this.documents.issue(ctx, {
      docType: 'termo-entrega',
      folder: 'OrdensServico',
      fileName: `${returned ? 'Termo-Devolucao-OS' : 'Termo-Entrega-OS'}-${o.number}-${firstNameForFile(d.customer.name)}`,
      title: returned ? 'Termo de devolução do equipamento (orçamento recusado)' : 'Termo de entrega do equipamento',
      subtitle: `OS nº ${o.number}`,
      bodyHtml,
      technicianName: ctx.userName,
      customerName: o.deliveredTo ?? d.customer.name,
      entity: 'service_orders',
      entityId: o.id,
    });
    await this.uow.run((repos) =>
      this.event(
        repos,
        ctx,
        this.clock.now(),
        o.id,
        'documento',
        `Emitiu o termo de ${returned ? 'devolução' : 'entrega'} da OS nº ${o.number}.`,
      ),
    );
    return issued;
  }

  /** Via da OS (entrada do equipamento) em PDF, com cópia congelada dos dados da empresa. */
  /** Trechos comuns aos PDFs da OS e do laudo: cliente, equipamento e avaliação visual. */
  private docParts(d: OsDetailDTO) {
    const c = d.customer;
    const e = d.equipment;
    const row = (k: string, v: string | null | undefined) => (v ? `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>` : '');
    const address = [[c.street, c.number].filter(Boolean).join(', '), c.district, [c.city, c.state].filter(Boolean).join('/')]
      .filter(Boolean)
      .join(' · ');
    const config = EQUIPMENT_CONFIG_FIELDS[e.type].map((f) => row(EQUIPMENT_CONFIG_LABELS[f], e[f])).join('');
    const ins = d.inspection;
    const inspectionHtml = ins
      ? `<h3>Avaliação visual e estado físico do equipamento</h3>
         <p><strong>Estado geral:</strong> ${escapeHtml(GENERAL_CONDITIONS[ins.generalCondition])}</p>
         <p><strong>Observado na entrada:</strong> ${
           ins.items.length
             ? ins.items.map((i) => escapeHtml(INSPECTION_ITEMS[i.key] + (i.note ? ` (${i.note})` : ''))).join('; ')
             : 'nenhuma avaria observada'
         }.</p>
         <p><strong>Acessórios recebidos:</strong> ${
           ins.accessories.length
             ? ins.accessories.map((a) => escapeHtml(ACCESSORIES[a.key] + (a.note ? ` (${a.note})` : ''))).join('; ')
             : 'nenhum'
         }.</p>
         ${ins.notes ? `<p><strong>Observações da avaliação:</strong> ${escapeHtml(ins.notes)}</p>` : ''}`
      : '';
    const css = `
        table.kv{border-collapse:collapse;width:100%}
        table.kv th{text-align:left;width:130px;color:#555;font-weight:600;padding:2px 6px;vertical-align:top}
        table.kv td{padding:2px 6px}
        .cols{display:grid;grid-template-columns:1fr 1fr;gap:14px}
        .box{border:1px solid #ddd;border-radius:6px;padding:8px 10px;margin-top:8px}
        h3{margin:12px 0 4px;font-size:13px}
        .rich p{margin:0 0 4px}
        .rich ul,.rich ol{margin:2px 0 4px 18px;padding:0}`;
    const peopleHtml = `<div class="cols">
        <div class="box"><h3>Cliente</h3><table class="kv">${row('Nome', c.name)}${row(c.kind === 'pj' ? 'CNPJ' : 'CPF', c.document ? formatDocument(c.document) : null)}${row(
          'Telefone',
          [c.phone, c.whatsapp]
            .filter(Boolean)
            .map((p) => formatPhone(p))
            .join(' / ') || null,
        )}${row('E-mail', c.email)}${row('Endereço', address || null)}</table></div>
        <div class="box"><h3>Equipamento</h3><table class="kv">${row('Equipamento', equipmentLabel(e))}${row('Nº de série', e.serialNumber)}${row('TAG', e.tag)}${config}</table></div>
      </div>`;
    const defectHtml = `<div class="box"><h3>Defeito relatado pelo cliente</h3><p>${escapeHtml(d.order.reportedDefect).replace(/\n/g, '<br/>')}</p></div>`;
    return { css, peopleHtml, defectHtml, inspectionHtml: inspectionHtml ? `<div class="box">${inspectionHtml}</div>` : '' };
  }

  /** Via da OS (entrada do equipamento) em PDF, com cópia congelada dos dados da empresa. */
  async print(ctx: ActorContext, id: string) {
    requirePermission(ctx, 'os.visualizar');
    const d = await this.get(ctx, id);
    const o = d.order;
    const c = d.customer;
    const status = OS_STATUS_BY_KEY[o.status];
    const parts = this.docParts(d);
    const t = d.totals;
    const money = (c: number) => escapeHtml(formatMoney(c));
    const itemTable = (kind: 'servico' | 'produto', title: string) => {
      const list = d.items.filter((i) => i.kind === kind);
      if (!list.length) return '';
      const rows = list
        .map((i) => {
          const extra = [i.detail, i.usage ? PRODUCT_USAGES[i.usage] : null, i.serialNumber ? `Série ${i.serialNumber}` : null, i.notes]
            .filter(Boolean)
            .join(' · ');
          const disc = i.discountCents
            ? `${money(i.discountCents)}${i.discountType === 'percentual' ? ` (${escapeHtml(formatPercent(i.discountValue))})` : ''}`
            : '—';
          return `<tr><td>${escapeHtml(i.name)}${extra ? `<div class="sub">${escapeHtml(extra)}</div>` : ''}</td><td class="n">${i.quantity}</td><td class="n">${money(i.unitPriceCents)}</td><td class="n">${disc}</td><td class="n">${money(i.totalCents)}</td></tr>`;
        })
        .join('');
      return `<h3>${title}</h3><table class="items"><thead><tr><th>Descrição</th><th class="n">Qtd.</th><th class="n">Unitário</th><th class="n">Desconto</th><th class="n">Total</th></tr></thead><tbody>${rows}</tbody></table>`;
    };
    const itemsHtml = d.items.length
      ? `<div class="box">${itemTable('servico', 'Serviços')}${itemTable('produto', 'Produtos e peças')}
         <table class="totals">
           ${t.servicesGrossCents ? `<tr><th>Subtotal de serviços</th><td>${money(t.servicesGrossCents)}</td></tr>` : ''}
           ${t.servicesDiscountCents ? `<tr><th>Desconto nos serviços</th><td>− ${money(t.servicesDiscountCents)}</td></tr>` : ''}
           ${t.productsGrossCents ? `<tr><th>Subtotal de produtos</th><td>${money(t.productsGrossCents)}</td></tr>` : ''}
           ${t.productsDiscountCents ? `<tr><th>Desconto nos produtos</th><td>− ${money(t.productsDiscountCents)}</td></tr>` : ''}
           <tr class="grand"><th>Total</th><td>${money(t.totalCents)}</td></tr>
         </table></div>`
      : '';
    const bodyHtml = `<style>
        table.items{border-collapse:collapse;width:100%;font-size:11px}
        table.items th,table.items td{border-bottom:1px solid #e5e5e5;padding:4px 6px;text-align:left;vertical-align:top}
        table.items th{color:#555;font-weight:600;background:#f6f6f6}
        table.items .n{text-align:right;white-space:nowrap}
        table.items .sub{color:#666;font-size:10px}
        table.totals{margin:8px 0 0 auto;border-collapse:collapse;font-size:12px}
        table.totals th{text-align:right;font-weight:400;color:#555;padding:2px 10px}
        table.totals td{text-align:right;padding:2px 6px;white-space:nowrap}
        table.totals tr.grand th,table.totals tr.grand td{font-weight:700;font-size:14px;color:#111;border-top:1px solid #ccc;padding-top:4px}
        .status{display:inline-block;padding:2px 8px;border-radius:10px;color:#fff;font-size:11px;background:${status.color}}
        ${parts.css}
      </style>
      <p>Entrada: <strong>${escapeHtml(brDateTime.format(new Date(o.enteredAt)))}</strong> · Status: <span class="status">${escapeHtml(status.label)}</span>${
        o.openedByName ? ` · Atendente: ${escapeHtml(o.openedByName)}` : ''
      }</p>
      ${parts.peopleHtml}
      ${parts.defectHtml}
      <div class="box"><h3>Taxa de avaliação</h3><div class="rich">${richTextToHtml(await readText(this.uow.read.settings, 'taxaAvaliacao'))}</div></div>
      ${parts.inspectionHtml}
      <div class="box rich">${fillHtmlTemplate(richTextToHtml(await readText(this.uow.read.settings, 'condicoesAbertura')), {
        cliente: d.customer.name,
        cpf: d.customer.document ? formatDocument(d.customer.document) : null,
      })}</div>
      ${o.diagnosis ? `<div class="box"><h3>Laudo técnico</h3><div class="rich">${richTextToHtml(o.diagnosis)}</div></div>` : ''}
      ${itemsHtml}
      ${d.photos.length ? `<p>${d.photos.length} fotografia(s) registrada(s) na entrada.</p>` : ''}
      ${o.notes ? `<p><strong>Observações:</strong> ${escapeHtml(o.notes)}</p>` : ''}`;

    const issued = await this.documents.issue(ctx, {
      docType: 'os',
      folder: 'OrdensServico',
      fileName: `OS-${o.number}-${firstNameForFile(c.name)}`,
      title: 'Ordem de Serviço',
      subtitle: `Nº ${o.number}`,
      bodyHtml,
      technicianName: ctx.userName,
      customerName: c.name,
      entity: 'service_orders',
      entityId: o.id,
    });
    await this.uow.run((repos) => this.event(repos, ctx, this.clock.now(), o.id, 'documento', `Emitiu o PDF da OS nº ${o.number}.`));
    return issued;
  }

  /** Laudo técnico em PDF: identificação, defeito, avaliação visual e laudo formatado (sem serviços, peças nem valores). */
  async printReport(ctx: ActorContext, id: string) {
    requirePermission(ctx, 'os.visualizar');
    const d = await this.get(ctx, id);
    const o = d.order;
    if (!o.diagnosis || !richTextToPlain(o.diagnosis).trim())
      throw errors.invalidState('Escreva e salve o laudo técnico antes de gerar o PDF.');
    const parts = this.docParts(d);
    const bodyHtml = `<style>${parts.css}</style>
      <p>OS nº <strong>${o.number}</strong> · Entrada: ${escapeHtml(brDateTime.format(new Date(o.enteredAt)))}</p>
      ${parts.peopleHtml}
      ${parts.defectHtml}
      ${parts.inspectionHtml}
      <div class="box"><h3>Laudo técnico</h3><div class="rich">${richTextToHtml(o.diagnosis)}</div></div>`;
    const issued = await this.documents.issue(ctx, {
      docType: 'laudo',
      folder: 'Laudos',
      fileName: `Laudo-OS-${o.number}-${firstNameForFile(d.customer.name)}`,
      title: 'Laudo técnico',
      subtitle: `OS nº ${o.number}`,
      bodyHtml,
      technicianName: ctx.userName,
      customerName: d.customer.name,
      entity: 'service_orders',
      entityId: o.id,
    });
    await this.uow.run((repos) =>
      this.event(repos, ctx, this.clock.now(), o.id, 'documento', `Emitiu o PDF do laudo técnico da OS nº ${o.number}.`),
    );
    return issued;
  }
}
