import {
  STOCK_MOVEMENT_KINDS,
  type ParsedInput,
  type StockConsumeEvent,
  type StockMovementDTO,
  type StockOverviewDTO,
  type SupplierDTO,
} from '@enova/contracts';
import type { ActorContext } from './context';
import { errors } from './errors';
import { newId, type Clock } from './ids';
import type { AuditMeta, OrderRecord, Repositories, SettingsRepository, StockMovementRecord, SupplierRecord, UnitOfWork } from './ports';
import { can, requirePermission } from './authorization';
import { recordAudit } from './audit';

/*
 * Etapa 8: estoque e fornecedores.
 * - O estoque do produto só muda por movimentação (tabela imutável).
 * - Peça lançada na OS não baixa o estoque. A baixa acontece quando a OS chega ao evento configurado
 *   (orçamento aprovado, serviço concluído ou entrega) ou quando o técnico confirma "dar baixa agora".
 * - Depois da baixa, mudar a quantidade, remover a peça ou cancelar a OS gera a devolução/saída da diferença.
 * - Orçamento recusado não baixa estoque.
 */

const meta = (ctx: ActorContext, at: Date): AuditMeta => ({ actorId: ctx.userId, deviceId: ctx.deviceId, at });

export const STOCK_CONSUME_KEY = 'stock.consumeOn';

export async function readConsumeOn(settings: SettingsRepository): Promise<StockConsumeEvent> {
  return (await settings.get<StockConsumeEvent>(STOCK_CONSUME_KEY)) ?? 'servico_concluido';
}

const AFTER_CONCLUSION = ['servico_concluido', 'cliente_avisado', 'pronta_para_retirada', 'entregue'];

/** A OS já chegou ao evento que dá baixa nas peças? */
export function reachedConsumeEvent(o: OrderRecord, event: StockConsumeEvent): boolean {
  if (o.status === 'cancelada' || o.status === 'recusada' || o.quoteStatus === 'recusado') return false;
  if (event === 'orcamento_aprovado') return o.quoteStatus === 'aprovado' || AFTER_CONCLUSION.includes(o.status);
  if (event === 'servico_concluido') return AFTER_CONCLUSION.includes(o.status);
  return o.status === 'entregue';
}

export function toStockMovementDTO(m: StockMovementRecord): StockMovementDTO {
  return {
    id: m.id,
    productId: m.productId,
    productName: m.productName,
    kind: m.kind,
    quantity: m.quantity,
    balanceAfter: m.balanceAfter,
    unitCostCents: m.unitCostCents,
    reason: m.reason,
    supplierId: m.supplierId,
    supplierName: m.supplierName,
    orderId: m.orderId,
    orderNumber: m.orderNumber,
    purchaseId: m.purchaseId,
    occurredAt: m.occurredAt.toISOString(),
    userName: m.userName,
  };
}

const toSupplierDTO = (s: SupplierRecord): SupplierDTO => ({ ...s, createdAt: s.createdAt.toISOString() });

/** Grava uma movimentação e atualiza o estoque do produto (dentro da transação do chamador). */
export async function moveStock(
  repos: Repositories,
  ctx: ActorContext,
  at: Date,
  m: {
    productId: string;
    kind: StockMovementRecord['kind'];
    quantity: number;
    unitCostCents?: number | null;
    reason?: string | null;
    requestId?: string | null;
    supplierId?: string | null;
    orderId?: string | null;
    orderItemId?: string | null;
    purchaseId?: string | null;
    /** Recalcula o custo médio (entradas com custo informado). */
    averageCost?: boolean;
  },
) {
  const p = await repos.products.findById(m.productId);
  if (!p) throw errors.notFound('Produto');
  let newCost: number | null | undefined;
  if (m.averageCost && m.quantity > 0 && m.unitCostCents != null) {
    const base = Math.max(p.stockQty, 0);
    newCost =
      p.costCents == null || base === 0
        ? m.unitCostCents
        : Math.round((base * p.costCents + m.quantity * m.unitCostCents) / (base + m.quantity));
  }
  const balance = await repos.products.applyStock(p.id, m.quantity, newCost, meta(ctx, at));
  return repos.stockMovements.insert(
    {
      id: newId(),
      productId: p.id,
      productName: p.name,
      kind: m.kind,
      quantity: m.quantity,
      balanceAfter: balance,
      // Peça usada/devolvida na OS guarda o custo médio do momento: é o custo da peça no resultado do financeiro.
      unitCostCents: m.unitCostCents ?? (m.kind === 'uso_os' || m.kind === 'devolucao_os' ? p.costCents : null),
      reason: m.reason ?? null,
      requestId: m.requestId ?? null,
      supplierId: m.supplierId ?? null,
      orderId: m.orderId ?? null,
      orderItemId: m.orderItemId ?? null,
      purchaseId: m.purchaseId ?? null,
      occurredAt: at,
      userName: ctx.userName,
    },
    meta(ctx, at),
  );
}

/**
 * Acerta o estoque das peças de uma OS. Chamado depois de toda mudança que pode afetar a baixa
 * (status, orçamento, peças). `force` = "dar baixa agora".
 * Devolve quantas unidades foram movimentadas (saídas + devoluções).
 */
export async function syncOrderStock(repos: Repositories, ctx: ActorContext, at: Date, orderId: string, force = false): Promise<number> {
  const o = await repos.orders.findById(orderId);
  if (!o) return 0;
  const event = await readConsumeOn(repos.settings);
  const blocked = o.status === 'cancelada' || o.status === 'recusada' || o.quoteStatus === 'recusado';
  let consumedAt = o.stockConsumedAt ?? null;
  if (!consumedAt && !blocked && (force || reachedConsumeEvent(o, event))) consumedAt = at;
  const consume = !!consumedAt && !blocked;

  // Produto avulso (sem cadastro) não mexe no estoque.
  const items = (await repos.orderItems.listByOrder(o.id)).filter((i) => i.kind === 'produto' && i.catalogId);
  const done = await repos.stockMovements.consumedByOrder(o.id);
  const doneByItem = new Map(done.map((d) => [d.orderItemId, d]));
  const targets = new Map<string, { productId: string; qty: number }>();
  for (const i of items) targets.set(i.id, { productId: i.catalogId!, qty: consume ? i.quantity : 0 });
  for (const d of done) if (!targets.has(d.orderItemId)) targets.set(d.orderItemId, { productId: d.productId, qty: 0 });

  let moved = 0;
  const lines: string[] = [];
  for (const [itemId, t] of targets) {
    const already = doneByItem.get(itemId)?.qty ?? 0;
    const delta = t.qty - already;
    if (!delta) continue;
    const m = await moveStock(repos, ctx, at, {
      productId: t.productId,
      kind: delta > 0 ? 'uso_os' : 'devolucao_os',
      quantity: -delta,
      orderId: o.id,
      orderItemId: itemId,
      reason: `OS nº ${o.number}`,
    });
    moved += Math.abs(delta);
    lines.push(`${delta > 0 ? 'saída' : 'devolução'} de ${Math.abs(delta)} × ${m.productName} (estoque agora ${m.balanceAfter})`);
  }
  if (consumedAt && !o.stockConsumedAt) await repos.orders.setStockConsumedAt(o.id, consumedAt, meta(ctx, at));
  // OS cancelada ou orçamento recusado: tudo voltou ao estoque; se for reaberta, a baixa recomeça pela regra.
  if (blocked && o.stockConsumedAt) await repos.orders.setStockConsumedAt(o.id, null, meta(ctx, at));
  if (lines.length)
    await repos.orders.insertEvent({
      id: newId(),
      orderId: o.id,
      at,
      userId: ctx.userId,
      userName: ctx.userName,
      kind: 'estoque',
      fromStatus: null,
      toStatus: null,
      summary: `Estoque: ${lines.join('; ')}.`,
      before: null,
      after: null,
      deviceId: ctx.deviceId,
    });
  return moved;
}

export class StockService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly clock: Clock,
  ) {}

  async overview(ctx: ActorContext, input: ParsedInput<'stock.overview'>): Promise<StockOverviewDTO> {
    requirePermission(ctx, 'estoque.visualizar');
    const repos = this.uow.read;
    const r = await repos.products.search({
      query: input.query,
      status: 'todos',
      lowStockOnly: input.filter === 'baixo',
      negativeOnly: input.filter === 'negativo',
      limit: input.limit,
      offset: input.offset,
    });
    const reserved = await repos.stockMovements.reservedByProduct(r.items.map((p) => p.id));
    const supplierIds = [...new Set(r.items.map((p) => p.supplierId).filter((x): x is string => !!x))];
    const supplierNames = new Map<string, string>();
    for (const sid of supplierIds) {
      const s = await repos.suppliers.findById(sid);
      if (s) supplierNames.set(sid, s.name);
    }
    return {
      items: r.items.map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category,
        internalCode: p.internalCode,
        stockQty: p.stockQty,
        minStock: p.minStock,
        costCents: p.costCents,
        priceCents: p.priceCents,
        active: p.active,
        lowStock: p.minStock > 0 && p.stockQty <= p.minStock,
        reservedQty: reserved[p.id] ?? 0,
        supplierId: p.supplierId,
        supplierName: (p.supplierId && supplierNames.get(p.supplierId)) || p.supplier,
      })),
      total: r.total,
      stockValueCents: await repos.products.stockValueCents(),
      lowCount: await repos.products.countLowStock(),
      negativeCount: await repos.products.countNegativeStock(),
      consumeOn: await readConsumeOn(repos.settings),
    };
  }

  async movements(ctx: ActorContext, input: ParsedInput<'stock.movements'>) {
    requirePermission(ctx, 'estoque.visualizar');
    const r = await this.uow.read.stockMovements.list({
      productId: input.productId,
      kind: input.kind,
      from: input.from ? new Date(input.from) : undefined,
      to: input.to ? new Date(input.to) : undefined,
      limit: input.limit,
      offset: input.offset,
    });
    return { items: r.items.map(toStockMovementDTO), total: r.total };
  }

  /** Entrada, saída ou ajuste de inventário feitos à mão. */
  async move(ctx: ActorContext, input: ParsedInput<'stock.move'>): Promise<StockMovementDTO> {
    requirePermission(ctx, input.kind === 'ajuste' ? 'estoque.ajustar' : 'estoque.movimentar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const same = await repos.stockMovements.findByRequestId(input.requestId);
      if (same) return toStockMovementDTO(same);
      const p = await repos.products.findById(input.productId);
      if (!p) throw errors.notFound('Produto');
      if (input.supplierId && !(await repos.suppliers.findById(input.supplierId))) throw errors.notFound('Fornecedor');
      let delta: number;
      if (input.kind === 'entrada') delta = input.quantity;
      else if (input.kind === 'saida') {
        if (input.quantity > p.stockQty)
          throw errors.invalidState(`Só há ${p.stockQty} unidade(s) de "${p.name}" no estoque. Não é possível tirar ${input.quantity}.`);
        delta = -input.quantity;
      } else {
        delta = input.quantity - p.stockQty;
        if (!delta) throw errors.invalidState(`O estoque de "${p.name}" já é ${p.stockQty}. Nada a ajustar.`);
      }
      const m = await moveStock(repos, ctx, at, {
        productId: p.id,
        kind: input.kind,
        quantity: delta,
        unitCostCents: input.kind === 'entrada' ? input.unitCostCents : null,
        averageCost: input.kind === 'entrada',
        supplierId: input.supplierId,
        reason: input.kind === 'ajuste' ? `Contado: ${input.quantity}. ${input.reason ?? ''}`.trim() : input.reason,
        requestId: input.requestId,
      });
      await recordAudit(repos, ctx, at, {
        action: `estoque.${input.kind}`,
        entity: 'products',
        entityId: p.id,
        summary: `${STOCK_MOVEMENT_KINDS[input.kind]} de estoque: "${p.name}" ${delta > 0 ? '+' : ''}${delta} (agora ${m.balanceAfter}).`,
        details: { motivo: input.reason },
      });
      return toStockMovementDTO(m);
    });
  }

  /** "Dar baixa agora": tira do estoque as peças da OS antes do evento configurado. */
  async releaseOrder(ctx: ActorContext, orderId: string) {
    requirePermission(ctx, 'os.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const o = await repos.orders.findById(orderId);
      if (!o) throw errors.notFound('OS');
      if (o.status === 'cancelada' || o.status === 'recusada') throw errors.invalidState('OS cancelada ou recusada não movimenta estoque.');
      if (o.quoteStatus === 'recusado') throw errors.invalidState('O orçamento foi recusado. Não há peças para baixar.');
      if (o.stockConsumedAt) throw errors.invalidState('As peças desta OS já saíram do estoque.');
      return { moved: await syncOrderStock(repos, ctx, at, orderId, true) };
    });
  }

  async setConsumeOn(ctx: ActorContext, event: StockConsumeEvent) {
    requirePermission(ctx, 'configuracoes.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const before = await readConsumeOn(repos.settings);
      await repos.settings.set(STOCK_CONSUME_KEY, event, meta(ctx, at));
      await recordAudit(repos, ctx, at, {
        action: 'configuracoes.estoque',
        entity: 'settings',
        entityId: STOCK_CONSUME_KEY,
        summary: 'Alterou quando as peças da OS saem do estoque.',
        details: { before, after: event },
      });
      return { event };
    });
  }

  // ---------- Fornecedores ----------

  async listSuppliers(ctx: ActorContext, input: ParsedInput<'suppliers.list'>): Promise<SupplierDTO[]> {
    if (!['estoque.visualizar', 'produtos.visualizar', 'financeiro.visualizar'].some((p) => can(ctx, p as never))) throw errors.forbidden();
    return (await this.uow.read.suppliers.list(input)).map(toSupplierDTO);
  }

  private requireSupplierEdit(ctx: ActorContext) {
    if (!can(ctx, 'estoque.movimentar') && !can(ctx, 'produtos.cadastrar') && !can(ctx, 'financeiro.lancar')) throw errors.forbidden();
  }

  async createSupplier(ctx: ActorContext, input: ParsedInput<'suppliers.create'>): Promise<SupplierDTO> {
    this.requireSupplierEdit(ctx);
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      if (input.document) {
        const other = await repos.suppliers.findByDocument(input.document);
        if (other) throw errors.conflict(`Este CPF/CNPJ já é do fornecedor "${other.name}".`);
      }
      const saved = await repos.suppliers.insert({ id: newId(), ...input }, meta(ctx, at));
      await recordAudit(repos, ctx, at, {
        action: 'fornecedores.cadastrar',
        entity: 'suppliers',
        entityId: saved.id,
        summary: `Cadastrou o fornecedor "${saved.name}".`,
      });
      return toSupplierDTO(saved);
    });
  }

  async updateSupplier(ctx: ActorContext, input: ParsedInput<'suppliers.update'>): Promise<SupplierDTO> {
    this.requireSupplierEdit(ctx);
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      if (input.data.document) {
        const other = await repos.suppliers.findByDocument(input.data.document, input.id);
        if (other) throw errors.conflict(`Este CPF/CNPJ já é do fornecedor "${other.name}".`);
      }
      const saved = await repos.suppliers.update(input.id, input.version, input.data, meta(ctx, at));
      if (!saved) throw errors.conflict('Este fornecedor foi alterado por outra pessoa. Abra de novo.');
      await recordAudit(repos, ctx, at, {
        action: 'fornecedores.editar',
        entity: 'suppliers',
        entityId: saved.id,
        summary: `Alterou o fornecedor "${saved.name}".`,
      });
      return toSupplierDTO(saved);
    });
  }
}
