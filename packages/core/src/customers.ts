import {
  ACCESSORIES,
  EQUIPMENT_TYPES,
  formatCep,
  formatDocument,
  formatPhone,
  GENERAL_CONDITIONS,
  INSPECTION_ITEMS,
  normalizeSearch,
  PHOTO_CATEGORIES,
  type CustomerDetailDTO,
  type CustomerDTO,
  type CustomerDuplicateDTO,
  type CustomerInput,
  type EquipmentDetailDTO,
  type EquipmentDTO,
  type EquipmentInput,
  type HistoryEntryDTO,
  type InspectionDTO,
  type ParsedInput,
  type PhotoDTO,
} from '@enova/contracts';
import { escapeHtml } from '@enova/documents';
import type { ActorContext } from './context';
import { AppError, errors } from './errors';
import { newId, type Clock } from './ids';
import type {
  AuditMeta,
  CustomerRecord,
  EquipmentRecord,
  FileStorage,
  InspectionRecord,
  PhotoRecord,
  Repositories,
  UnitOfWork,
} from './ports';
import { can, requirePermission } from './authorization';
import { recordAudit } from './audit';
import type { DocumentService } from './documents';

const meta = (ctx: ActorContext, at: Date): AuditMeta => ({ actorId: ctx.userId, deviceId: ctx.deviceId, at });

const CUSTOMER_FIELDS: Record<keyof CustomerInput, string> = {
  kind: 'tipo',
  name: 'nome',
  document: 'CPF/CNPJ',
  phone: 'telefone',
  whatsapp: 'WhatsApp',
  email: 'e-mail',
  cep: 'CEP',
  street: 'rua',
  number: 'número',
  complement: 'complemento',
  district: 'bairro',
  city: 'cidade',
  state: 'UF',
  notes: 'observações',
};

const EQUIPMENT_FIELDS: Record<keyof EquipmentInput, string> = {
  customerId: 'cliente',
  type: 'tipo',
  brand: 'marca',
  model: 'modelo',
  serialNumber: 'número de série',
  tag: 'TAG',
  cpu: 'processador',
  ram: 'memória RAM',
  gpu: 'placa de vídeo',
  storage: 'armazenamento',
  os: 'sistema operacional',
  password: 'senha do equipamento',
  notes: 'observações',
};

function changedFields<T extends object>(before: T, after: T, labels: Record<keyof T, string>) {
  const changes: Record<string, { de: unknown; para: unknown }> = {};
  for (const k of Object.keys(labels) as (keyof T)[]) {
    const a = (before[k] ?? null) as unknown;
    const b = (after[k] ?? null) as unknown;
    if (JSON.stringify(a) !== JSON.stringify(b)) changes[labels[k]] = { de: a, para: b };
  }
  return changes;
}

function pickCustomer(r: CustomerRecord): CustomerInput {
  const { id: _i, createdAt: _c, updatedAt: _u, version: _v, ...rest } = r;
  return rest;
}

function pickEquipment(r: EquipmentRecord): EquipmentInput {
  const { id: _i, createdAt: _c, updatedAt: _u, version: _v, customerName: _n, photoCount: _p, ...rest } = r;
  return rest;
}

export { toInspectionDTO };

export function toCustomerDTO(r: CustomerRecord, equipmentCount: number): CustomerDTO {
  return {
    ...pickCustomer(r),
    id: r.id,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    version: r.version,
    equipmentCount,
  };
}

export function toEquipmentDTO(r: EquipmentRecord): EquipmentDTO {
  return {
    ...pickEquipment(r),
    id: r.id,
    customerName: r.customerName,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    version: r.version,
    photoCount: r.photoCount,
  };
}

export function equipmentLabel(e: Pick<EquipmentInput, 'type' | 'brand' | 'model'>): string {
  return [EQUIPMENT_TYPES[e.type], e.brand, e.model].filter(Boolean).join(' ');
}

function toInspectionDTO(r: InspectionRecord): InspectionDTO {
  return {
    id: r.id,
    equipmentId: r.equipmentId,
    serviceOrderId: r.serviceOrderId,
    generalCondition: r.generalCondition,
    items: r.items,
    accessories: r.accessories,
    notes: r.notes,
    inspectedAt: r.inspectedAt.toISOString(),
    inspectedBy: r.inspectedBy,
    inspectedByName: r.inspectedByName,
  };
}

// ======================================================================
// Clientes
// ======================================================================

export class CustomerService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly clock: Clock,
  ) {}

  async list(ctx: ActorContext, q: ParsedInput<'customers.list'>) {
    requirePermission(ctx, 'clientes.visualizar');
    const r = await this.uow.read.customers.search({ query: q?.query, limit: q?.limit ?? 50, offset: q?.offset ?? 0 });
    return { total: r.total, items: r.items.map((c) => toCustomerDTO(c, c.equipmentCount)) };
  }

  async get(ctx: ActorContext, id: string): Promise<CustomerDetailDTO> {
    requirePermission(ctx, 'clientes.visualizar');
    const c = await this.uow.read.customers.findById(id);
    if (!c) throw errors.notFound('Cliente');
    const eq = can(ctx, 'equipamentos.visualizar')
      ? await this.uow.read.equipment.search({ customerId: id, limit: 200, offset: 0 })
      : { items: [], total: 0 };
    const count = await this.uow.read.customers.countEquipment(id);
    return { customer: toCustomerDTO(c, count), equipment: eq.items.map(toEquipmentDTO) };
  }

  /** Clientes parecidos: mesmo documento, telefone/WhatsApp, e-mail ou nome. */
  async findDuplicates(
    ctx: ActorContext,
    q: ParsedInput<'customers.findDuplicates'>,
    repos: Repositories = this.uow.read,
  ): Promise<CustomerDuplicateDTO[]> {
    if (!can(ctx, 'clientes.cadastrar') && !can(ctx, 'clientes.editar')) throw errors.forbidden();
    const phones = [...new Set([q.phone, q.whatsapp].filter((p): p is string => !!p && p.length >= 10))];
    const nameSearch = normalizeSearch(q.name);
    const found = await repos.customers.findSimilar({
      excludeId: q.excludeId,
      nameSearch: nameSearch.length >= 3 ? nameSearch : undefined,
      document: q.document,
      phones,
      email: q.email || null,
    });
    return found.map((c) => {
      const reasons: CustomerDuplicateDTO['reasons'] = [];
      if (q.document && c.document === q.document) reasons.push('documento');
      if (phones.some((p) => p === c.phone || p === c.whatsapp)) reasons.push('telefone');
      if (q.email && c.email === q.email.toLowerCase()) reasons.push('email');
      if (nameSearch && normalizeSearch(c.name) === nameSearch) reasons.push('nome');
      return { id: c.id, name: c.name, document: c.document, phone: c.phone, whatsapp: c.whatsapp, reasons };
    });
  }

  /**
   * Mesmo CPF/CNPJ é bloqueado sempre. Telefone, e-mail ou nome iguais exigem confirmação
   * (podem ser parentes ou a mesma empresa com outro contato).
   */
  private async checkDuplicates(ctx: ActorContext, repos: Repositories, data: CustomerInput, confirm: boolean, excludeId?: string) {
    const dups = await this.findDuplicates(ctx, { ...data, excludeId }, repos);
    const sameDoc = dups.find((d) => d.reasons.includes('documento'));
    if (sameDoc) throw errors.conflict(`Já existe um cliente com este ${data.kind === 'pj' ? 'CNPJ' : 'CPF'}: ${sameDoc.name}.`);
    if (dups.length && !confirm) {
      throw new AppError('CONFLICT', 'Encontramos clientes parecidos. Confira antes de salvar.', {
        kind: 'possible_duplicates',
        duplicates: dups,
      });
    }
  }

  async create(ctx: ActorContext, input: ParsedInput<'customers.create'>): Promise<CustomerDTO> {
    requirePermission(ctx, 'clientes.cadastrar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      await this.checkDuplicates(ctx, repos, input.data, input.confirmDuplicates);
      const id = newId();
      const saved = await repos.customers.insert(id, input.data, meta(ctx, at));
      await recordAudit(repos, ctx, at, {
        action: 'cliente.cadastrar',
        entity: 'customers',
        entityId: id,
        summary: `Cadastrou o cliente ${saved.name}.`,
      });
      return toCustomerDTO(saved, 0);
    });
  }

  async update(ctx: ActorContext, input: ParsedInput<'customers.update'>): Promise<CustomerDTO> {
    requirePermission(ctx, 'clientes.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const before = await repos.customers.findById(input.id);
      if (!before) throw errors.notFound('Cliente');
      await this.checkDuplicates(ctx, repos, input.data, input.confirmDuplicates, input.id);
      const saved = await repos.customers.update(input.id, input.version, input.data, meta(ctx, at));
      if (!saved)
        throw errors.conflict(
          'Este cliente foi alterado por outra pessoa enquanto você editava. Abra o cadastro de novo e refaça a alteração.',
        );
      const changes = changedFields(pickCustomer(before), input.data, CUSTOMER_FIELDS);
      await recordAudit(repos, ctx, at, {
        action: 'cliente.editar',
        entity: 'customers',
        entityId: input.id,
        summary: Object.keys(changes).length
          ? `Alterou ${Object.keys(changes).join(', ')} do cliente ${saved.name}.`
          : `Salvou o cliente ${saved.name} sem mudanças.`,
        details: changes,
      });
      return toCustomerDTO(saved, await repos.customers.countEquipment(input.id));
    });
  }

  async remove(ctx: ActorContext, id: string) {
    requirePermission(ctx, 'clientes.excluir');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const c = await repos.customers.findById(id);
      if (!c) throw errors.notFound('Cliente');
      const n = await repos.customers.countEquipment(id);
      if (n > 0) throw errors.invalidState(`Este cliente tem ${n} equipamento(s) cadastrado(s). Exclua os equipamentos antes.`);
      await repos.customers.softDelete(id, meta(ctx, at));
      await recordAudit(repos, ctx, at, {
        action: 'cliente.excluir',
        entity: 'customers',
        entityId: id,
        summary: `Excluiu o cliente ${c.name}.`,
      });
      return { ok: true as const };
    });
  }

  /** Histórico do cliente e dos seus equipamentos. */
  async history(ctx: ActorContext, id: string): Promise<HistoryEntryDTO[]> {
    requirePermission(ctx, 'clientes.visualizar');
    const ids = await this.uow.read.equipment.idsByCustomer(id);
    const refs = [{ entity: 'customers', entityId: id }, ...ids.map((e) => ({ entity: 'equipment', entityId: e }))];
    const items = await this.uow.read.audit.listForEntities(refs, 300);
    return items.map((e) => ({ id: e.id, at: e.at.toISOString(), userName: e.userName, summary: e.summary }));
  }
}

// ======================================================================
// Equipamentos, avaliação visual e fotografias
// ======================================================================

export class EquipmentService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly clock: Clock,
    private readonly files: FileStorage,
    private readonly documents: DocumentService,
  ) {}

  async photoDTO(p: PhotoRecord): Promise<PhotoDTO> {
    return {
      id: p.id,
      equipmentId: p.equipmentId,
      serviceOrderId: p.serviceOrderId,
      category: p.category,
      description: p.description,
      width: p.width,
      height: p.height,
      sizeBytes: p.sizeBytes,
      thumbDataUrl: await this.files.readDataUrl(p.thumbPath, 'image/jpeg'),
      createdAt: p.createdAt.toISOString(),
      createdBy: p.createdBy,
      createdByName: p.createdByName,
    };
  }

  private async mustGet(repos: Repositories, id: string) {
    const e = await repos.equipment.findById(id);
    if (!e) throw errors.notFound('Equipamento');
    return e;
  }

  async list(ctx: ActorContext, q: ParsedInput<'equipment.list'>) {
    requirePermission(ctx, 'equipamentos.visualizar');
    const r = await this.uow.read.equipment.search({
      query: q?.query,
      customerId: q?.customerId,
      type: q?.type,
      limit: q?.limit ?? 50,
      offset: q?.offset ?? 0,
    });
    return { total: r.total, items: r.items.map(toEquipmentDTO) };
  }

  async get(ctx: ActorContext, id: string): Promise<EquipmentDetailDTO> {
    requirePermission(ctx, 'equipamentos.visualizar');
    const e = await this.mustGet(this.uow.read, id);
    const photos = await Promise.all((await this.uow.read.photos.listByEquipment(id)).map((p) => this.photoDTO(p)));
    const inspections = (await this.uow.read.inspections.listByEquipment(id)).map(toInspectionDTO);
    return { equipment: toEquipmentDTO(e), photos, inspections };
  }

  async create(ctx: ActorContext, data: ParsedInput<'equipment.create'>): Promise<EquipmentDTO> {
    requirePermission(ctx, 'equipamentos.cadastrar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const owner = await repos.customers.findById(data.customerId);
      if (!owner) throw errors.notFound('Cliente');
      const id = newId();
      const saved = await repos.equipment.insert(id, data, meta(ctx, at));
      await recordAudit(repos, ctx, at, {
        action: 'equipamento.cadastrar',
        entity: 'equipment',
        entityId: id,
        summary: `Cadastrou o equipamento ${equipmentLabel(data)} para ${owner.name}.`,
      });
      return toEquipmentDTO(saved);
    });
  }

  async update(ctx: ActorContext, input: ParsedInput<'equipment.update'>): Promise<EquipmentDTO> {
    requirePermission(ctx, 'equipamentos.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const before = await this.mustGet(repos, input.id);
      const owner = await repos.customers.findById(input.data.customerId);
      if (!owner) throw errors.notFound('Cliente');
      const saved = await repos.equipment.update(input.id, input.version, input.data, meta(ctx, at));
      if (!saved)
        throw errors.conflict(
          'Este equipamento foi alterado por outra pessoa enquanto você editava. Abra o cadastro de novo e refaça a alteração.',
        );
      const changes = changedFields(pickEquipment(before), input.data, EQUIPMENT_FIELDS);
      const ownerChanged = before.customerId !== input.data.customerId;
      await recordAudit(repos, ctx, at, {
        action: 'equipamento.editar',
        entity: 'equipment',
        entityId: input.id,
        summary: ownerChanged
          ? `Transferiu o equipamento ${equipmentLabel(input.data)} de ${before.customerName} para ${owner.name}.`
          : Object.keys(changes).length
            ? `Alterou ${Object.keys(changes).join(', ')} do equipamento ${equipmentLabel(input.data)}.`
            : `Salvou o equipamento ${equipmentLabel(input.data)} sem mudanças.`,
        details: changes,
      });
      if (ownerChanged) {
        // Aparece também no histórico do dono anterior.
        await recordAudit(repos, ctx, at, {
          action: 'equipamento.transferir',
          entity: 'customers',
          entityId: before.customerId,
          summary: `Equipamento ${equipmentLabel(input.data)} transferido para ${owner.name}.`,
        });
      }
      return toEquipmentDTO(saved);
    });
  }

  async remove(ctx: ActorContext, id: string) {
    requirePermission(ctx, 'equipamentos.excluir');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const e = await this.mustGet(repos, id);
      const orders = await repos.orders.search({ equipmentId: id, limit: 1, offset: 0 });
      if (orders.total > 0) throw errors.invalidState(`Este equipamento tem ${orders.total} ordem(ns) de serviço e não pode ser excluído.`);
      const photos = await repos.photos.softDeleteByEquipment(id, meta(ctx, at));
      await repos.equipment.softDelete(id, meta(ctx, at));
      await recordAudit(repos, ctx, at, {
        action: 'equipamento.excluir',
        entity: 'equipment',
        entityId: id,
        summary: `Excluiu o equipamento ${equipmentLabel(e)} de ${e.customerName}${photos ? ` (e ${photos} foto(s))` : ''}.`,
      });
      return { ok: true as const };
    });
  }

  async history(ctx: ActorContext, id: string): Promise<HistoryEntryDTO[]> {
    requirePermission(ctx, 'equipamentos.visualizar');
    const items = await this.uow.read.audit.listForEntities([{ entity: 'equipment', entityId: id }], 300);
    return items.map((e) => ({ id: e.id, at: e.at.toISOString(), userName: e.userName, summary: e.summary }));
  }

  // ---------- Avaliação visual ----------

  /** Registra uma avaliação. Avaliações não são editadas: uma correção é uma nova avaliação. */
  async addInspection(ctx: ActorContext, input: ParsedInput<'inspections.create'>): Promise<InspectionDTO> {
    requirePermission(ctx, 'equipamentos.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const e = await this.mustGet(repos, input.equipmentId);
      const record: InspectionRecord = {
        ...input,
        id: newId(),
        serviceOrderId: null,
        inspectedAt: at,
        inspectedBy: ctx.userId,
        inspectedByName: ctx.userName,
      };
      await repos.inspections.insert(record, meta(ctx, at));
      const observed = input.items.map((i) => INSPECTION_ITEMS[i.key].toLowerCase());
      await recordAudit(repos, ctx, at, {
        action: 'equipamento.avaliacao',
        entity: 'equipment',
        entityId: e.id,
        summary: `Registrou avaliação visual de ${equipmentLabel(e)}: estado ${GENERAL_CONDITIONS[input.generalCondition].split(':')[0]!.toLowerCase()}${observed.length ? `; observado: ${observed.join(', ')}` : '; sem avarias observadas'}.`,
      });
      return toInspectionDTO(record);
    });
  }

  // ---------- Fotografias ----------

  async addPhotos(ctx: ActorContext, input: ParsedInput<'photos.add'>): Promise<PhotoDTO[]> {
    requirePermission(ctx, 'equipamentos.editar');
    return this.storePhotos(ctx, input, null);
  }

  /**
   * Copia e registra fotos. A permissão é conferida por quem chama
   * (cadastro do equipamento ou OS). `serviceOrderId` liga as fotos a uma OS.
   */
  async storePhotos(
    ctx: ActorContext,
    input: ParsedInput<'photos.add'>,
    serviceOrder: { id: string; number: number } | null,
  ): Promise<PhotoDTO[]> {
    const e = await this.mustGet(this.uow.read, input.equipmentId);
    // Copia os arquivos primeiro (fora da transação); depois registra tudo de uma vez.
    const stored: { id: string; file: Awaited<ReturnType<FileStorage['importPhoto']>> }[] = [];
    for (const path of input.filePaths) {
      const id = newId();
      stored.push({ id, file: await this.files.importPhoto(path, `Fotografias/Equipamentos/${e.id}`, id) });
    }
    const at = this.clock.now();
    const saved = await this.uow.run(async (repos) => {
      const out: PhotoRecord[] = [];
      for (const s of stored) {
        out.push(
          await repos.photos.insert(
            {
              id: s.id,
              equipmentId: e.id,
              serviceOrderId: serviceOrder?.id ?? null,
              category: input.category,
              description: input.description,
              replacesId: null,
              ...s.file,
            },
            meta(ctx, at),
          ),
        );
      }
      await recordAudit(repos, ctx, at, {
        action: 'foto.adicionar',
        entity: 'equipment',
        entityId: e.id,
        summary: `Adicionou ${stored.length} foto(s) (${PHOTO_CATEGORIES[input.category]}) em ${equipmentLabel(e)}${serviceOrder ? ` na OS nº ${serviceOrder.number}` : ''}.`,
      });
      return out;
    });
    return Promise.all(saved.map((p) => this.photoDTO(p)));
  }

  private async mustGetPhoto(repos: Repositories, id: string) {
    const p = await repos.photos.findById(id);
    if (!p) throw errors.notFound('Foto');
    return p;
  }

  async updatePhoto(ctx: ActorContext, input: ParsedInput<'photos.update'>): Promise<PhotoDTO> {
    requirePermission(ctx, 'equipamentos.editar');
    const at = this.clock.now();
    const saved = await this.uow.run(async (repos) => {
      const p = await this.mustGetPhoto(repos, input.id);
      const r = await repos.photos.update(input.id, { category: input.category, description: input.description }, meta(ctx, at));
      await recordAudit(repos, ctx, at, {
        action: 'foto.editar',
        entity: 'equipment',
        entityId: p.equipmentId,
        summary: `Alterou a descrição/categoria de uma foto (${PHOTO_CATEGORIES[input.category]}).`,
      });
      return r;
    });
    return this.photoDTO(saved);
  }

  /** Substitui o arquivo de uma foto. A anterior fica excluída logicamente, com o arquivo preservado. */
  async replacePhoto(ctx: ActorContext, input: ParsedInput<'photos.replace'>): Promise<PhotoDTO> {
    requirePermission(ctx, 'equipamentos.editar');
    const old = await this.mustGetPhoto(this.uow.read, input.id);
    const id = newId();
    const folder = old.equipmentId ? `Fotografias/Equipamentos/${old.equipmentId}` : `Fotografias/OS/${old.serviceOrderId}`;
    const file = await this.files.importPhoto(input.filePath, folder, id);
    const at = this.clock.now();
    const saved = await this.uow.run(async (repos) => {
      await this.mustGetPhoto(repos, input.id);
      await repos.photos.softDelete(old.id, meta(ctx, at));
      const r = await repos.photos.insert(
        {
          id,
          equipmentId: old.equipmentId,
          serviceOrderId: old.serviceOrderId,
          category: old.category,
          description: old.description,
          replacesId: old.id,
          ...file,
        },
        meta(ctx, at),
      );
      await recordAudit(repos, ctx, at, {
        action: 'foto.substituir',
        entity: 'equipment',
        entityId: old.equipmentId,
        summary: `Substituiu uma foto (${PHOTO_CATEGORIES[old.category]}).`,
      });
      return r;
    });
    return this.photoDTO(saved);
  }

  async removePhoto(ctx: ActorContext, id: string) {
    requirePermission(ctx, 'equipamentos.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const p = await this.mustGetPhoto(repos, id);
      await repos.photos.softDelete(id, meta(ctx, at));
      await recordAudit(repos, ctx, at, {
        action: 'foto.excluir',
        entity: 'equipment',
        entityId: p.equipmentId,
        summary: `Excluiu uma foto (${PHOTO_CATEGORIES[p.category]}).`,
      });
      return { ok: true as const };
    });
  }

  async photoImage(ctx: ActorContext, id: string) {
    requirePermission(ctx, 'equipamentos.visualizar');
    const p = await this.mustGetPhoto(this.uow.read, id);
    const dataUrl = await this.files.readDataUrl(p.relativePath, p.mimeType);
    if (!dataUrl) throw errors.invalidState('O arquivo desta foto não foi encontrado na pasta de dados.');
    return { dataUrl };
  }

  /** Relatório fotográfico em PDF (documento emitido, com cópia congelada da empresa). */
  async photoReport(ctx: ActorContext, equipmentId: string) {
    requirePermission(ctx, 'equipamentos.visualizar');
    const e = await this.mustGet(this.uow.read, equipmentId);
    const customer = await this.uow.read.customers.findById(e.customerId);
    const list = await this.uow.read.photos.listByEquipment(equipmentId);
    if (!list.length) throw errors.invalidState('Este equipamento não tem fotos para o relatório.');
    const inspection = (await this.uow.read.inspections.listByEquipment(equipmentId))[0];
    const dt = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });

    const info = [
      ['Cliente', customer?.name],
      ['CPF/CNPJ', customer?.document ? formatDocument(customer.document) : null],
      ['Telefone', customer?.phone ? formatPhone(customer.phone) : customer?.whatsapp ? formatPhone(customer.whatsapp) : null],
      [
        'Endereço',
        customer
          ? [customer.street, customer.number, customer.district, customer.city, customer.cep ? formatCep(customer.cep) : null]
              .filter(Boolean)
              .join(', ')
          : null,
      ],
      ['Equipamento', equipmentLabel(e)],
      ['Nº de série', e.serialNumber],
      ['TAG', e.tag],
    ]
      .filter(([, v]) => v)
      .map(([k, v]) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`)
      .join('');

    let inspectionHtml = '';
    if (inspection) {
      const items = inspection.items
        .map((i) => `<li>${escapeHtml(INSPECTION_ITEMS[i.key])}${i.note ? `: ${escapeHtml(i.note)}` : ''}</li>`)
        .join('');
      const acc = inspection.accessories
        .map((i) => `<li>${escapeHtml(ACCESSORIES[i.key])}${i.note ? `: ${escapeHtml(i.note)}` : ''}</li>`)
        .join('');
      inspectionHtml =
        `<h3>Avaliação visual e estado físico do equipamento</h3>` +
        `<p class="muted">Registrada em ${escapeHtml(dt.format(inspection.inspectedAt))}${inspection.inspectedByName ? ` por ${escapeHtml(inspection.inspectedByName)}` : ''}.</p>` +
        `<p><strong>Estado geral:</strong> ${escapeHtml(GENERAL_CONDITIONS[inspection.generalCondition])}</p>` +
        `<p><strong>Observado:</strong></p>${items ? `<ul>${items}</ul>` : '<p>Nenhuma avaria observada.</p>'}` +
        (acc ? `<p><strong>Acessórios recebidos:</strong></p><ul>${acc}</ul>` : '') +
        (inspection.notes ? `<p><strong>Observações:</strong> ${escapeHtml(inspection.notes)}</p>` : '');
    }

    const figures: string[] = [];
    for (const p of list) {
      const src = await this.files.readDataUrl(p.relativePath, p.mimeType);
      if (!src) continue;
      figures.push(
        `<figure class="photo"><img src="${src}" alt=""/><figcaption><strong>${escapeHtml(PHOTO_CATEGORIES[p.category])}</strong>` +
          `${p.description ? ` · ${escapeHtml(p.description)}` : ''}<br/><span class="muted">${escapeHtml(dt.format(p.createdAt))}` +
          `${p.createdByName ? ` · ${escapeHtml(p.createdByName)}` : ''}</span></figcaption></figure>`,
      );
    }

    const bodyHtml =
      `<style>
        table.info{border-collapse:collapse;width:100%;margin-bottom:10px}
        table.info th{text-align:left;width:120px;color:#555;font-weight:600;padding:3px 6px;vertical-align:top}
        table.info td{padding:3px 6px}
        .photos{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:8px}
        .photo{margin:0;border:1px solid #ddd;border-radius:6px;padding:6px;break-inside:avoid;page-break-inside:avoid}
        .photo img{width:100%;height:230px;object-fit:contain;background:#f6f6f6;display:block}
        .photo figcaption{font-size:10px;margin-top:4px}
        .muted{color:#666}
        h3{margin:12px 0 4px;font-size:13px}
      </style>` +
      `<table class="info">${info}</table>${inspectionHtml}<h3>Fotografias (${figures.length})</h3><div class="photos">${figures.join('')}</div>`;

    const issued = await this.documents.issue(ctx, {
      docType: 'relatorio-fotografico',
      folder: 'Relatorios',
      title: 'Relatório fotográfico',
      subtitle: equipmentLabel(e),
      bodyHtml,
      technicianName: ctx.userName,
      customerName: customer?.name ?? null,
      entity: 'equipment',
      entityId: e.id,
    });
    await this.uow.run((repos) =>
      recordAudit(repos, ctx, this.clock.now(), {
        action: 'foto.relatorio',
        entity: 'equipment',
        entityId: e.id,
        summary: `Gerou relatório fotográfico de ${equipmentLabel(e)}.`,
      }),
    );
    return issued;
  }
}
