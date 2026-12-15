import {
  computeItem,
  formatMoney,
  ITEM_KINDS,
  OS_STATUS_BY_KEY,
  PRODUCT_USAGES,
  type ItemKind,
  type OsItemDTO,
  type OsItemValues,
  type ParsedInput,
  type ProductDTO,
  type ProductInput,
  type ServiceDTO,
  type ServiceInput,
} from '@enova/contracts';
import type { ActorContext } from './context';
import { errors } from './errors';
import { newId, type Clock } from './ids';
import type { AuditMeta, FileStorage, OrderItemRecord, ProductRecord, Repositories, ServiceRecord, UnitOfWork } from './ports';
import { requirePermission } from './authorization';
import { recordAudit } from './audit';
import { markQuoteChanged } from './payments';
import { moveStock, syncOrderStock } from './stock';

/*
 * Etapa 5: cadastro de serviços e produtos e lançamento deles na OS.
 * O preço cobrado na OS é do item; mudar o cadastro nunca altera OS já lançadas.
 */

const meta = (ctx: ActorContext, at: Date): AuditMeta => ({
  actorId: ctx.userId,
  deviceId: ctx.deviceId,
  at,
});
const FINAL = ['entregue', 'recusada', 'cancelada'];

/** Lista o que mudou entre duas versões de um cadastro (para auditoria). */
function diff<T extends object>(before: T, after: T, keys: (keyof T)[]) {
  const changes: Record<string, { de: unknown; para: unknown }> = {};
  for (const k of keys)
    if ((before[k] ?? null) !== (after[k] ?? null)) changes[String(k)] = { de: before[k] ?? null, para: after[k] ?? null };
  return changes;
}

export function toServiceDTO(r: ServiceRecord, usageCount: number): ServiceDTO {
  const { createdAt, updatedAt, ...rest } = r;
  return {
    ...rest,
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
    usageCount,
  };
}

export function toProductDTO(r: ProductRecord, usageCount: number): ProductDTO {
  const { createdAt, updatedAt, photoPath, photoThumbPath: _t, photoMime: _m, ...rest } = r;
  return {
    ...rest,
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
    hasPhoto: !!photoPath,
    usageCount,
    lowStock: r.minStock > 0 && r.stockQty <= r.minStock,
  };
}

export function toItemDTO(r: OrderItemRecord): OsItemDTO {
  const { createdAt, createdBy: _c, ...rest } = r;
  return { ...rest, createdAt: createdAt.toISOString() };
}

const SERVICE_KEYS: (keyof ServiceInput)[] = [
  'name',
  'category',
  'description',
  'priceCents',
  'estimatedMinutes',
  'warrantyDays',
  'notes',
  'active',
];
const PRODUCT_KEYS: (keyof ProductInput)[] = [
  'name',
  'category',
  'brand',
  'model',
  'specs',
  'internalCode',
  'barcode',
  'costCents',
  'priceCents',
  'stockQty',
  'minStock',
  'supplier',
  'warrantyDays',
  'active',
];

export class CatalogService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly clock: Clock,
    private readonly files: FileStorage,
  ) {}

  // ---------------- Serviços ----------------

  async listServices(ctx: ActorContext, q: ParsedInput<'services.list'>) {
    requirePermission(ctx, 'servicos.visualizar');
    const repos = this.uow.read;
    const r = await repos.services.search({
      query: q?.query,
      category: q?.category,
      status: q?.status ?? 'ativos',
      limit: q?.limit ?? 50,
      offset: q?.offset ?? 0,
    });
    const usage = await repos.orderItems.usageCounts(
      'servico',
      r.items.map((i) => i.id),
    );
    return {
      total: r.total,
      items: r.items.map((i) => toServiceDTO(i, usage[i.id] ?? 0)),
    };
  }

  private async mustGetService(repos: Repositories, id: string) {
    const r = await repos.services.findById(id);
    if (!r) throw errors.notFound('Serviço');
    return r;
  }

  async getService(ctx: ActorContext, id: string) {
    requirePermission(ctx, 'servicos.visualizar');
    const r = await this.mustGetService(this.uow.read, id);
    const usage = await this.uow.read.orderItems.usageCounts('servico', [id]);
    return toServiceDTO(r, usage[id] ?? 0);
  }

  async serviceCategories(ctx: ActorContext) {
    requirePermission(ctx, 'servicos.visualizar');
    return this.uow.read.services.categories();
  }

  async createService(ctx: ActorContext, data: ServiceInput) {
    requirePermission(ctx, 'servicos.cadastrar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const saved = await repos.services.insert({ id: newId(), ...data }, meta(ctx, at));
      await recordAudit(repos, ctx, at, {
        action: 'servicos.cadastrar',
        entity: 'services',
        entityId: saved.id,
        summary: `Cadastrou o serviço "${saved.name}".`,
      });
      return toServiceDTO(saved, 0);
    });
  }

  async updateService(ctx: ActorContext, input: ParsedInput<'services.update'>) {
    requirePermission(ctx, 'servicos.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const before = await this.mustGetService(repos, input.id);
      const saved = await repos.services.update(input.id, input.version, input.data, meta(ctx, at));
      if (!saved)
        throw errors.conflict('Este serviço foi alterado por outra pessoa enquanto você editava. Abra de novo e refaça a alteração.');
      const changes = diff(before, saved, SERVICE_KEYS);
      if (Object.keys(changes).length)
        await recordAudit(repos, ctx, at, {
          action: 'servicos.editar',
          entity: 'services',
          entityId: saved.id,
          summary:
            before.active !== saved.active
              ? `${saved.active ? 'Reativou' : 'Inativou'} o serviço "${saved.name}".`
              : `Alterou o serviço "${saved.name}".`,
          details: changes,
        });
      const usage = await repos.orderItems.usageCounts('servico', [saved.id]);
      return toServiceDTO(saved, usage[saved.id] ?? 0);
    });
  }

  /** Só exclui serviço nunca usado em OS; os usados devem ser inativados (continuam no histórico). */
  async removeService(ctx: ActorContext, id: string) {
    requirePermission(ctx, 'servicos.excluir');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const r = await this.mustGetService(repos, id);
      const usage = await repos.orderItems.usageCounts('servico', [id]);
      if (usage[id]) throw errors.invalidState(`O serviço "${r.name}" já foi usado em ${usage[id]} OS. Inative-o em vez de excluir.`);
      await repos.services.softDelete(id, meta(ctx, at));
      await recordAudit(repos, ctx, at, {
        action: 'servicos.excluir',
        entity: 'services',
        entityId: id,
        summary: `Excluiu o serviço "${r.name}".`,
      });
      return { ok: true as const };
    });
  }

  // ---------------- Produtos ----------------

  async listProducts(ctx: ActorContext, q: ParsedInput<'products.list'>) {
    requirePermission(ctx, 'produtos.visualizar');
    const repos = this.uow.read;
    const r = await repos.products.search({
      query: q?.query,
      category: q?.category,
      status: q?.status ?? 'ativos',
      lowStockOnly: q?.lowStockOnly,
      limit: q?.limit ?? 50,
      offset: q?.offset ?? 0,
    });
    const usage = await repos.orderItems.usageCounts(
      'produto',
      r.items.map((i) => i.id),
    );
    return {
      total: r.total,
      items: r.items.map((i) => toProductDTO(i, usage[i.id] ?? 0)),
    };
  }

  private async mustGetProduct(repos: Repositories, id: string) {
    const r = await repos.products.findById(id);
    if (!r) throw errors.notFound('Produto');
    return r;
  }

  private async productDTO(repos: Repositories, r: ProductRecord) {
    const usage = await repos.orderItems.usageCounts('produto', [r.id]);
    return toProductDTO(r, usage[r.id] ?? 0);
  }

  async getProduct(ctx: ActorContext, id: string) {
    requirePermission(ctx, 'produtos.visualizar');
    return this.productDTO(this.uow.read, await this.mustGetProduct(this.uow.read, id));
  }

  async productCategories(ctx: ActorContext) {
    requirePermission(ctx, 'produtos.visualizar');
    return this.uow.read.products.categories();
  }

  private async checkCodes(repos: Repositories, data: ProductInput, excludeId?: string) {
    if (data.internalCode) {
      const other = await repos.products.findByCode('internalCode', data.internalCode, excludeId);
      if (other) throw errors.conflict(`O código interno ${data.internalCode} já é do produto "${other.name}".`);
    }
    if (data.barcode) {
      const other = await repos.products.findByCode('barcode', data.barcode, excludeId);
      if (other) throw errors.conflict(`O código de barras ${data.barcode} já é do produto "${other.name}".`);
    }
  }

  private async importPhoto(productId: string, filePath: string) {
    const f = await this.files.importPhoto(filePath, `Fotografias/Produtos/${productId}`, newId());
    return {
      photoPath: f.relativePath,
      photoThumbPath: f.thumbPath,
      photoMime: f.mimeType,
    };
  }

  async createProduct(ctx: ActorContext, input: ParsedInput<'products.create'>) {
    requirePermission(ctx, 'produtos.cadastrar');
    const id = newId();
    await this.checkCodes(this.uow.read, input.data);
    const photo = input.photoPath
      ? await this.importPhoto(id, input.photoPath)
      : { photoPath: null, photoThumbPath: null, photoMime: null };
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      await this.checkCodes(repos, input.data);
      let saved = await repos.products.insert({ id, ...input.data, stockQty: 0, ...photo }, meta(ctx, at));
      // Estoque inicial entra como movimentação, para o histórico do produto começar certo.
      if (input.data.stockQty) {
        await moveStock(repos, ctx, at, {
          productId: id,
          kind: 'inicial',
          quantity: input.data.stockQty,
          unitCostCents: input.data.costCents,
          reason: 'Estoque informado no cadastro.',
        });
        saved = (await repos.products.findById(id))!;
      }
      await recordAudit(repos, ctx, at, {
        action: 'produtos.cadastrar',
        entity: 'products',
        entityId: id,
        summary: `Cadastrou o produto "${saved.name}" (estoque inicial ${saved.stockQty}).`,
      });
      return toProductDTO(saved, 0);
    });
  }

  async updateProduct(ctx: ActorContext, input: ParsedInput<'products.update'>) {
    requirePermission(ctx, 'produtos.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const before = await this.mustGetProduct(repos, input.id);
      await this.checkCodes(repos, input.data, input.id);
      // O estoque só muda por movimentação (Estoque › Movimentar); o valor do formulário é ignorado.
      const saved = await repos.products.update(input.id, input.version, { ...input.data, stockQty: before.stockQty }, meta(ctx, at));
      if (!saved)
        throw errors.conflict('Este produto foi alterado por outra pessoa enquanto você editava. Abra de novo e refaça a alteração.');
      const changes = diff(before, saved, PRODUCT_KEYS);
      if (Object.keys(changes).length)
        await recordAudit(repos, ctx, at, {
          action: 'produtos.editar',
          entity: 'products',
          entityId: saved.id,
          summary:
            before.active !== saved.active
              ? `${saved.active ? 'Reativou' : 'Inativou'} o produto "${saved.name}".`
              : `Alterou o produto "${saved.name}".`,
          details: changes,
        });
      return this.productDTO(repos, saved);
    });
  }

  async removeProduct(ctx: ActorContext, id: string) {
    requirePermission(ctx, 'produtos.excluir');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const r = await this.mustGetProduct(repos, id);
      const usage = await repos.orderItems.usageCounts('produto', [id]);
      if (usage[id]) throw errors.invalidState(`O produto "${r.name}" já foi usado em ${usage[id]} OS. Inative-o em vez de excluir.`);
      await repos.products.softDelete(id, meta(ctx, at));
      await recordAudit(repos, ctx, at, {
        action: 'produtos.excluir',
        entity: 'products',
        entityId: id,
        summary: `Excluiu o produto "${r.name}".`,
      });
      return { ok: true as const };
    });
  }

  /** Troca a foto do produto. O arquivo anterior fica na pasta (não é apagado). */
  async setProductPhoto(ctx: ActorContext, input: ParsedInput<'products.setPhoto'>) {
    requirePermission(ctx, 'produtos.editar');
    const cur = await this.mustGetProduct(this.uow.read, input.id);
    const photo = await this.importPhoto(cur.id, input.filePath);
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const r = await this.mustGetProduct(repos, input.id);
      const saved = await repos.products.update(r.id, r.version, photo, meta(ctx, at));
      if (!saved) throw errors.conflict('Este produto foi alterado por outra pessoa. Tente de novo.');
      await recordAudit(repos, ctx, at, {
        action: 'produtos.editar',
        entity: 'products',
        entityId: r.id,
        summary: `${r.photoPath ? 'Trocou' : 'Inseriu'} a foto do produto "${r.name}".`,
      });
      return this.productDTO(repos, saved);
    });
  }

  async removeProductPhoto(ctx: ActorContext, id: string) {
    requirePermission(ctx, 'produtos.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const r = await this.mustGetProduct(repos, id);
      const saved = await repos.products.update(r.id, r.version, { photoPath: null, photoThumbPath: null, photoMime: null }, meta(ctx, at));
      if (!saved) throw errors.conflict('Este produto foi alterado por outra pessoa. Tente de novo.');
      await recordAudit(repos, ctx, at, {
        action: 'produtos.editar',
        entity: 'products',
        entityId: id,
        summary: `Removeu a foto do produto "${r.name}".`,
      });
      return this.productDTO(repos, saved);
    });
  }

  async productPhoto(ctx: ActorContext, id: string) {
    requirePermission(ctx, 'produtos.visualizar');
    const r = await this.mustGetProduct(this.uow.read, id);
    if (!r.photoPath || !r.photoMime) throw errors.invalidState('Este produto não tem foto.');
    const dataUrl = await this.files.readDataUrl(r.photoPath, r.photoMime);
    if (!dataUrl) throw errors.invalidState('O arquivo da foto não foi encontrado na pasta de dados.');
    return { dataUrl };
  }

  // ---------------- Itens da OS ----------------

  private async event(
    repos: Repositories,
    ctx: ActorContext,
    at: Date,
    orderId: string,
    summary: string,
    before: string | null = null,
    after: string | null = null,
  ) {
    await repos.orders.insertEvent({
      id: newId(),
      orderId,
      at,
      userId: ctx.userId,
      userName: ctx.userName,
      kind: 'item',
      fromStatus: null,
      toStatus: null,
      summary,
      before,
      after,
      deviceId: ctx.deviceId,
    });
  }

  private async openOrder(repos: Repositories, orderId: string) {
    const o = await repos.orders.findById(orderId);
    if (!o) throw errors.notFound('Ordem de serviço');
    if (FINAL.includes(o.status))
      throw errors.invalidState(
        `A OS nº ${o.number} está ${OS_STATUS_BY_KEY[o.status].label.toLowerCase()} e não pode mais receber alterações de serviços ou produtos.`,
      );
    return o;
  }

  private static describe(
    kind: ItemKind,
    v: OsItemValues & { name: string; catalogId?: string | null; unitCostCents?: number | null; warrantyDays?: number | null },
  ) {
    const c = computeItem(v.quantity, v.unitPriceCents, v.discountType, v.discountValue);
    const parts = [`${v.quantity} × ${v.name} a ${formatMoney(v.unitPriceCents)}`];
    if (c.discountCents) parts.push(`desconto ${formatMoney(c.discountCents)}`);
    parts.push(`total ${formatMoney(c.totalCents)}`);
    if (kind === 'produto' && v.usage) parts.push(PRODUCT_USAGES[v.usage].toLowerCase());
    if (v.serialNumber) parts.push(`série ${v.serialNumber}`);
    if (v.notes) parts.push(v.notes);
    if (kind === 'produto' && v.catalogId === null) {
      if (v.unitCostCents != null) parts.push(`custo ${formatMoney(v.unitCostCents)}`);
      if (v.warrantyDays != null) parts.push(`garantia ${v.warrantyDays} dia(s)`);
    }
    return parts.join('; ');
  }

  async addItem(ctx: ActorContext, input: ParsedInput<'orders.addItem'>) {
    requirePermission(ctx, 'os.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const o = await this.openOrder(repos, input.orderId);
      const v = {
        ...input.values,
        ...(input.kind === 'servico' ? { usage: null, serialNumber: null } : {}),
      };
      let snap: Pick<OrderItemRecord, 'name' | 'category' | 'detail' | 'warrantyDays' | 'catalogPriceCents' | 'unitCostCents'>;
      if (input.loose) {
        snap = { ...input.loose, catalogPriceCents: v.unitPriceCents };
      } else if (input.kind === 'servico') {
        const s = await repos.services.findById(input.catalogId!);
        if (!s) throw errors.notFound('Serviço');
        if (!s.active) throw errors.invalidState(`O serviço "${s.name}" está inativo.`);
        snap = {
          name: s.name,
          category: s.category,
          detail: s.description,
          warrantyDays: s.warrantyDays,
          catalogPriceCents: s.priceCents,
        };
      } else {
        const p = await repos.products.findById(input.catalogId!);
        if (!p) throw errors.notFound('Produto');
        if (!p.active) throw errors.invalidState(`O produto "${p.name}" está inativo.`);
        snap = {
          name: p.name,
          category: p.category,
          detail: [p.brand, p.model].filter(Boolean).join(' ') || null,
          warrantyDays: p.warrantyDays,
          catalogPriceCents: p.priceCents,
        };
      }
      const c = computeItem(v.quantity, v.unitPriceCents, v.discountType, v.discountValue);
      const saved = await repos.orderItems.insert(
        {
          id: newId(),
          orderId: o.id,
          kind: input.kind,
          catalogId: input.loose ? null : input.catalogId!,
          ...snap,
          ...v,
          ...c,
        },
        meta(ctx, at),
      );
      const text = CatalogService.describe(input.kind, { ...v, ...snap, catalogId: input.loose ? null : input.catalogId! });
      const what = input.loose ? 'produto avulso' : ITEM_KINDS[input.kind].toLowerCase();
      await this.event(repos, ctx, at, o.id, `Incluiu ${what}: ${text}.`);
      await recordAudit(repos, ctx, at, {
        action: 'os.item_incluir',
        entity: 'service_orders',
        entityId: o.id,
        summary: `OS nº ${o.number}: incluiu ${text}.`,
      });
      await markQuoteChanged(repos, ctx, at, o.id);
      await syncOrderStock(repos, ctx, at, o.id);
      return toItemDTO(saved);
    });
  }

  async updateItem(ctx: ActorContext, input: ParsedInput<'orders.updateItem'>) {
    requirePermission(ctx, 'os.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const before = await repos.orderItems.findById(input.id);
      if (!before) throw errors.notFound('Item da OS');
      const o = await this.openOrder(repos, before.orderId);
      const v = {
        ...input.values,
        ...(before.kind === 'servico' ? { usage: null, serialNumber: null } : {}),
      };
      if (input.loose && (before.kind !== 'produto' || before.catalogId))
        throw errors.invalidState('Só o produto avulso permite mudar nome, garantia e custo na OS.');
      const c = computeItem(v.quantity, v.unitPriceCents, v.discountType, v.discountValue);
      const saved = await repos.orderItems.update(input.id, input.version, { ...v, ...c, ...(input.loose ?? {}) }, meta(ctx, at));
      if (!saved) throw errors.conflict('Este item foi alterado por outra pessoa. Abra a OS de novo e refaça a alteração.');
      const b = CatalogService.describe(before.kind, before);
      const a = CatalogService.describe(saved.kind, saved);
      if (a !== b) {
        await this.event(repos, ctx, at, o.id, `Alterou ${ITEM_KINDS[before.kind].toLowerCase()} "${before.name}".`, b, a);
        await recordAudit(repos, ctx, at, {
          action: 'os.item_alterar',
          entity: 'service_orders',
          entityId: o.id,
          summary: `OS nº ${o.number}: alterou "${before.name}".`,
          details: { antes: b, depois: a },
        });
        await markQuoteChanged(repos, ctx, at, o.id);
        await syncOrderStock(repos, ctx, at, o.id);
      }
      return toItemDTO(saved);
    });
  }

  async removeItem(ctx: ActorContext, id: string) {
    requirePermission(ctx, 'os.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const it = await repos.orderItems.findById(id);
      if (!it) throw errors.notFound('Item da OS');
      const o = await this.openOrder(repos, it.orderId);
      await repos.orderItems.softDelete(id, meta(ctx, at));
      const text = CatalogService.describe(it.kind, it);
      await this.event(repos, ctx, at, o.id, `Removeu ${ITEM_KINDS[it.kind].toLowerCase()}: ${text}.`, text, null);
      await recordAudit(repos, ctx, at, {
        action: 'os.item_remover',
        entity: 'service_orders',
        entityId: o.id,
        summary: `OS nº ${o.number}: removeu ${text}.`,
      });
      await markQuoteChanged(repos, ctx, at, o.id);
      await syncOrderStock(repos, ctx, at, o.id);
      return { ok: true as const };
    });
  }
}
