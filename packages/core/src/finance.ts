import {
  addDays,
  BILL_PAID_VIA,
  CASH_OUT_CATEGORIES,
  cashCategoryForBill,
  categoryLabel,
  formatDay,
  formatMoney,
  localDay,
  localDayStart,
  type BillDTO,
  type FinanceGroupDTO,
  type FinanceOverviewDTO,
  type LedgerEntryDTO,
  type ParsedInput,
  type PurchaseDTO,
} from '@enova/contracts';
import { escapeHtml } from '@enova/documents';
import type { ActorContext } from './context';
import { errors } from './errors';
import { newId, type Clock } from './ids';
import type { AuditMeta, BillRecord, OrderRecord, PaymentMethodRecord, PurchaseRecord, Repositories, UnitOfWork } from './ports';
import { requirePermission } from './authorization';
import { recordAudit } from './audit';
import type { DocumentService } from './documents';
import { cashForecast, postManualCash } from './cash';
import { toItemDTO } from './catalog';
import { toQuoteDTO } from './payments';
import { moveStock } from './stock';

/*
 * Financeiro (Etapa 8): contas a pagar e a receber, compras e visão do período.
 * Nenhum valor é contado duas vezes (ver contracts/finance.ts).
 */

const meta = (ctx: ActorContext, at: Date): AuditMeta => ({ actorId: ctx.userId, deviceId: ctx.deviceId, at });
const brDateTime = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });

export function toBillDTO(b: BillRecord, today: string): BillDTO {
  return {
    id: b.id,
    number: b.number,
    kind: b.kind,
    description: b.description,
    category: b.category,
    categoryLabel: categoryLabel(b.category),
    supplierId: b.supplierId,
    supplierName: b.supplierName,
    customerId: b.customerId,
    customerName: b.customerName,
    purchaseId: b.purchaseId,
    purchaseNumber: b.purchaseNumber,
    amountCents: b.amountCents,
    dueDate: b.dueDate,
    status: b.status,
    overdue: b.status === 'aberto' && b.dueDate < today,
    paidAt: b.paidAt?.toISOString() ?? null,
    paidVia: b.paidVia,
    paidMethodName: b.paidMethodName,
    paidByName: b.paidByName,
    cancelledAt: b.cancelledAt?.toISOString() ?? null,
    cancelledByName: b.cancelledByName,
    cancelReason: b.cancelReason,
    notes: b.notes,
    createdAt: b.createdAt.toISOString(),
    version: b.version,
  };
}

const billLabel = (b: { kind: BillRecord['kind']; number: number }) =>
  `Conta ${b.kind === 'pagar' ? 'a pagar' : 'a receber'} nº ${b.number}`;

/** Quita a conta pelo caixa (lançamento no caixa aberto) ou fora dele (conta bancária). */
async function payBill(
  repos: Repositories,
  ctx: ActorContext,
  at: Date,
  b: BillRecord,
  p: { via: 'caixa' | 'conta'; methodId: string; paidOn?: string },
) {
  if (b.status !== 'aberto') throw errors.invalidState(`${billLabel(b)} não está em aberto.`);
  const method = await repos.paymentMethods.findById(p.methodId);
  if (!method || !method.active) throw errors.invalidState('Forma de pagamento inativa ou inexistente.');
  let paidAt = at;
  let cashMovementId: string | null = null;
  if (p.via === 'caixa') {
    const { saved } = await postManualCash(repos, ctx, at, {
      kind: b.kind === 'pagar' ? 'saida' : 'entrada_manual',
      category: b.kind === 'pagar' ? cashCategoryForBill(b.category) : null,
      amountCents: b.amountCents,
      method,
      description: `${billLabel(b)}: ${b.description}`,
      requestId: null,
      billId: b.id,
    });
    cashMovementId = saved.id;
  } else if (p.paidOn) {
    const today = localDay(at);
    if (p.paidOn > today) throw errors.validation('A data do pagamento não pode ser no futuro.');
    // Dia informado: meio-dia no horário de Brasília (hoje: o instante atual).
    paidAt = p.paidOn === today ? at : new Date(localDayStart(p.paidOn).getTime() + 12 * 3_600_000);
  }
  const saved = await repos.bills.markPaid(
    b.id,
    b.version,
    { paidAt, via: p.via, methodId: method.id, methodKind: method.kind, methodName: method.name, byName: ctx.userName, cashMovementId },
    meta(ctx, at),
  );
  if (!saved) throw errors.conflict('Esta conta foi alterada por outra pessoa. Abra de novo.');
  await recordAudit(repos, ctx, at, {
    action: 'financeiro.quitar',
    entity: 'finance_bills',
    entityId: b.id,
    summary: `${billLabel(b)} ${b.kind === 'pagar' ? 'paga' : 'recebida'}: ${formatMoney(b.amountCents)} em ${method.name.toLowerCase()} (${BILL_PAID_VIA[p.via].toLowerCase()}).`,
  });
  return saved;
}

async function createBill(
  repos: Repositories,
  ctx: ActorContext,
  at: Date,
  d: {
    kind: BillRecord['kind'];
    description: string;
    category: string;
    supplierId: string | null;
    customerId: string | null;
    amountCents: number;
    dueDate: string;
    notes: string | null;
    purchaseId: string | null;
    requestId: string | null;
  },
) {
  if (d.supplierId && !(await repos.suppliers.findById(d.supplierId))) throw errors.notFound('Fornecedor');
  if (d.customerId && !(await repos.customers.findById(d.customerId))) throw errors.notFound('Cliente');
  const saved = await repos.bills.insert(
    {
      id: newId(),
      number: await repos.bills.nextNumber(),
      kind: d.kind,
      description: d.description,
      category: d.category,
      supplierId: d.supplierId,
      customerId: d.customerId,
      amountCents: d.amountCents,
      dueDate: d.dueDate,
      notes: d.notes,
      purchaseId: d.purchaseId,
      requestId: d.requestId,
    },
    meta(ctx, at),
  );
  await recordAudit(repos, ctx, at, {
    action: 'financeiro.conta_criar',
    entity: 'finance_bills',
    entityId: saved.id,
    summary: `${billLabel(saved)}: ${saved.description}, ${formatMoney(saved.amountCents)}, vence em ${formatDay(saved.dueDate)}.`,
  });
  return saved;
}

/**
 * Lançamentos efetivos do período: recebimentos de OS, entradas e saídas avulsas do caixa (inclusive contas quitadas
 * pelo caixa) e contas quitadas fora do caixa. Sangria e suprimento não entram (só mudam o dinheiro de lugar).
 */
/** Quando o recebimento entra no financeiro: na data em que cai na conta, se for depois do dia do pagamento. */
export function receivedAt(p: { paidAt: Date; availableOn: string | null }): Date {
  return p.availableOn && p.availableOn > localDay(p.paidAt) ? localDayStart(p.availableOn) : p.paidAt;
}

export async function ledgerBetween(repos: Repositories, from: Date, to: Date): Promise<LedgerEntryDTO[]> {
  const out: LedgerEntryDTO[] = [];
  // Recebimento conta no dia em que o dinheiro cai na conta (cartão: próximo dia útil), não no dia da venda.
  for (const p of await repos.payments.listPaidOrSettlingBetween(from, to, localDay(from))) {
    if (p.status !== 'valido') continue;
    const at = receivedAt(p);
    if (at < from || at >= to) continue;
    const o = await repos.orders.findById(p.orderId);
    out.push({
      at: at.toISOString(),
      type: 'receita',
      origin: 'os',
      originLabel: `OS nº ${o?.number ?? '?'}`,
      description: `Recebimento${o ? ` · ${o.customerName}` : ''} · comprovante nº ${p.receiptNumber}`,
      category: 'os',
      categoryLabel: categoryLabel('os'),
      methodName: p.methodName,
      methodKind: p.methodKind,
      amountCents: p.amountCents,
      feeCents: p.feeCents,
      link: `/os/${p.orderId}`,
    });
  }
  const movs = (await repos.cashMovements.listBetween(from, to)).filter(
    (m) => m.status === 'valido' && (m.kind === 'entrada_manual' || m.kind === 'saida'),
  );
  const linked = new Map((await repos.bills.findByIds(movs.flatMap((m) => (m.billId ? [m.billId] : [])))).map((b) => [b.id, b]));
  const sessions = new Map<string, number>();
  for (const m of movs) {
    if (!sessions.has(m.sessionId)) sessions.set(m.sessionId, (await repos.cashSessions.findById(m.sessionId))?.number ?? 0);
    const bill = m.billId ? linked.get(m.billId) : undefined;
    // Compra feita para uma OS específica não vira estoque: é custo daquela OS e entra no líquido.
    const category = bill
      ? bill.category
      : m.kind === 'entrada_manual'
        ? 'entrada_avulsa'
        : m.orderId && m.category === 'compra'
          ? 'compra_os'
          : (m.category ?? 'outro');
    const type = m.kind === 'entrada_manual' ? 'receita' : category === 'retirada' ? 'retirada' : 'despesa';
    out.push({
      at: m.occurredAt.toISOString(),
      type,
      origin: bill ? 'conta' : 'caixa',
      originLabel: bill
        ? `${billLabel(bill)} (caixa nº ${sessions.get(m.sessionId)})`
        : `Caixa nº ${sessions.get(m.sessionId)}${m.orderNumber != null ? ` · OS nº ${m.orderNumber}` : ''}`,
      description: bill
        ? [bill.description, bill.supplierName ?? bill.customerName].filter(Boolean).join(' · ')
        : (m.description ?? (m.kind === 'saida' && m.category ? CASH_OUT_CATEGORIES[m.category] : 'Entrada avulsa')),
      category,
      categoryLabel: categoryLabel(category),
      methodName: m.methodName,
      methodKind: m.methodKind,
      amountCents: m.amountCents,
      feeCents: 0,
      link: bill ? '/financeiro?aba=contas' : '/caixa',
    });
  }
  for (const b of await repos.bills.listPaidOutsideCashBetween(from, to)) {
    out.push({
      at: b.paidAt!.toISOString(),
      type: b.kind === 'pagar' ? 'despesa' : 'receita',
      origin: 'conta',
      originLabel: billLabel(b),
      description: [b.description, b.supplierName ?? b.customerName].filter(Boolean).join(' · '),
      category: b.category,
      categoryLabel: categoryLabel(b.category),
      methodName: b.paidMethodName ?? '',
      methodKind: b.paidMethodKind ?? 'outro',
      amountCents: b.amountCents,
      feeCents: 0,
      link: '/financeiro?aba=contas',
    });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

function group(entries: LedgerEntryDTO[], key: (e: LedgerEntryDTO) => [string, string]): FinanceGroupDTO[] {
  const map = new Map<string, FinanceGroupDTO>();
  for (const e of entries) {
    const [k, label] = key(e);
    const g = map.get(k) ?? { key: k, label, amountCents: 0, feeCents: 0, netCents: 0, count: 0 };
    g.amountCents += e.amountCents;
    g.feeCents += e.feeCents;
    g.netCents += e.amountCents - e.feeCents;
    g.count += 1;
    map.set(k, g);
  }
  return [...map.values()].sort((a, b) => b.amountCents - a.amountCents);
}

const sum = (xs: { amountCents: number }[]) => xs.reduce((a, x) => a + x.amountCents, 0);

/**
 * OS concluídas no período (com valor): total, produtos e custo das peças usadas.
 * Custo das peças: o que saiu do estoque para a OS; se ainda não saiu (regra de baixa na entrega), o custo atual do produto.
 */
export async function concludedOrdersCost(repos: Repositories, start: Date, end: Date) {
  const out: { order: OrderRecord; finalCents: number; productsCents: number; partsCostCents: number }[] = [];
  for (const o of await repos.orders.listConcludedBetween(start, end)) {
    const items = await repos.orderItems.listByOrder(o.id);
    const q = toQuoteDTO(o, items.map(toItemDTO));
    if (q.finalCents <= 0) continue;
    let partsCostCents = 0;
    const used = await repos.stockMovements.partsCostByOrder(o.id);
    if (used.movements) partsCostCents = used.costCents;
    for (const i of items) {
      if (i.kind !== 'produto') continue;
      // Produto avulso: custo digitado na OS (nunca passa pelo estoque).
      if (!i.catalogId) partsCostCents += i.quantity * (i.unitCostCents ?? 0);
      else if (!used.movements)
        partsCostCents += i.quantity * (i.unitCostCents ?? (await repos.products.findById(i.catalogId))?.costCents ?? 0);
    }
    // Desconto geral fica com os serviços para que serviços + produtos = total.
    if (o.status === 'recusada') {
      // Só a taxa de avaliação: sem peças e sem produtos.
      out.push({ order: o, finalCents: q.finalCents, productsCents: 0, partsCostCents: 0 });
      continue;
    }
    out.push({ order: o, finalCents: q.finalCents, productsCents: q.productsTotalCents - q.productsGroupDiscountCents, partsCostCents });
  }
  return out;
}

export async function financeOverview(repos: Repositories, from: string, to: string, now: Date): Promise<FinanceOverviewDTO> {
  const start = localDayStart(from);
  const end = localDayStart(addDays(to, 1));
  const today = localDay(now);
  const ledger = await ledgerBetween(repos, start, end);
  const income = ledger.filter((e) => e.type === 'receita');
  // Compras de peças/mercadorias viram estoque: entram no resultado pelo custo da peça usada na OS, não pelo pagamento.
  const expenses = ledger.filter((e) => e.type === 'despesa' && e.category !== 'compra');
  const purchases = ledger.filter((e) => e.type === 'despesa' && e.category === 'compra');
  const withdrawals = ledger.filter((e) => e.type === 'retirada');

  const billing = { totalCents: 0, servicesCents: 0, productsCents: 0, orders: 0, partsCostCents: 0, grossProfitCents: 0 };
  for (const c of await concludedOrdersCost(repos, start, end)) {
    billing.partsCostCents += c.partsCostCents;
    billing.orders += 1;
    billing.totalCents += c.finalCents;
    billing.productsCents += c.productsCents;
  }
  billing.servicesCents = billing.totalCents - billing.productsCents;
  billing.grossProfitCents = billing.totalCents - billing.partsCostCents;

  const forecast = await cashForecast(repos);
  const open = await repos.bills.list({ status: 'aberto', today, limit: 100_000, offset: 0 });
  const payable = open.items.filter((b) => b.kind === 'pagar');
  const receivable = open.items.filter((b) => b.kind === 'receber');
  const overdueP = payable.filter((b) => b.dueDate < today);
  const overdueR = receivable.filter((b) => b.dueDate < today);

  const settleMap = new Map<string, FinanceOverviewDTO['toSettle']['items'][number]>();
  for (const p of await repos.payments.listAvailableAfter(today)) {
    const d = p.availableOn!;
    const it = settleMap.get(d) ?? { day: d, grossCents: 0, feeCents: 0, netCents: 0, count: 0 };
    it.grossCents += p.amountCents;
    it.feeCents += p.feeCents;
    it.netCents += p.amountCents - p.feeCents;
    it.count += 1;
    settleMap.set(d, it);
  }
  const settle = [...settleMap.values()].sort((a, b) => a.day.localeCompare(b.day));

  const receivedCents = sum(income);
  const feesCents = income.reduce((a, e) => a + e.feeCents, 0);
  const expensesCents = sum(expenses);
  return {
    from,
    to,
    billing,
    receivedCents,
    feesCents,
    receivedNetCents: receivedCents - feesCents,
    partsCostCents: billing.partsCostCents,
    expensesCents,
    purchasesPaidCents: sum(purchases),
    withdrawalsCents: sum(withdrawals),
    resultCents: receivedCents - feesCents - billing.partsCostCents - expensesCents,
    pending: {
      ordersCents: forecast.totalCents,
      ordersCount: forecast.items.length,
      receivableCents: sum(receivable),
      receivableCount: receivable.length,
      payableCents: sum(payable),
      payableCount: payable.length,
      overduePayableCents: sum(overdueP),
      overduePayableCount: overdueP.length,
      overdueReceivableCents: sum(overdueR),
      overdueReceivableCount: overdueR.length,
    },
    toSettle: { totalNetCents: settle.reduce((a, s) => a + s.netCents, 0), items: settle },
    byMethod: group(income, (e) => [e.methodName, e.methodName]),
    incomeByCategory: group(income, (e) => [e.category, e.categoryLabel]),
    expensesByCategory: group(expenses, (e) => [e.category, e.categoryLabel]),
  };
}

export class FinanceService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly clock: Clock,
    private readonly documents: DocumentService,
  ) {}

  private today() {
    return localDay(this.clock.now());
  }

  async overview(ctx: ActorContext, input: ParsedInput<'finance.overview'>) {
    requirePermission(ctx, 'financeiro.visualizar');
    return financeOverview(this.uow.read, input.from, input.to, this.clock.now());
  }

  async ledger(ctx: ActorContext, input: ParsedInput<'finance.ledger'>) {
    requirePermission(ctx, 'financeiro.visualizar');
    if (input.from > input.to) throw errors.validation('A data inicial deve ser antes da final.');
    const all = (await ledgerBetween(this.uow.read, localDayStart(input.from), localDayStart(addDays(input.to, 1)))).filter(
      (e) => !input.type || e.type === input.type,
    );
    return { items: all.slice(input.offset, input.offset + input.limit), total: all.length };
  }

  // ---------- Contas ----------

  async listBills(ctx: ActorContext, input: ParsedInput<'bills.list'>) {
    requirePermission(ctx, 'financeiro.visualizar');
    const today = this.today();
    const r = await this.uow.read.bills.list({ ...input, today });
    return { items: r.items.map((b) => toBillDTO(b, today)), total: r.total, totalCents: r.totalCents };
  }

  async createBill(ctx: ActorContext, input: ParsedInput<'bills.create'>): Promise<BillDTO> {
    requirePermission(ctx, 'financeiro.lancar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const same = await repos.bills.findByRequestId(input.requestId);
      if (same) return toBillDTO(same, localDay(at));
      let b = await createBill(repos, ctx, at, {
        kind: input.kind,
        description: input.description,
        category: input.category,
        supplierId: input.supplierId ?? null,
        customerId: input.customerId ?? null,
        amountCents: input.amountCents,
        dueDate: input.dueDate,
        notes: input.notes,
        purchaseId: null,
        requestId: input.requestId,
      });
      if (input.pay) b = await payBill(repos, ctx, at, b, input.pay);
      return toBillDTO(b, localDay(at));
    });
  }

  async updateBill(ctx: ActorContext, input: ParsedInput<'bills.update'>): Promise<BillDTO> {
    requirePermission(ctx, 'financeiro.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const b = await repos.bills.findById(input.id);
      if (!b) throw errors.notFound('Conta');
      if (b.status !== 'aberto') throw errors.invalidState('Só contas em aberto podem ser editadas.');
      if (b.purchaseId && (input.data.amountCents !== b.amountCents || input.data.kind !== b.kind))
        throw errors.invalidState('O valor da conta de uma compra segue a compra. Cancele a compra e lance de novo se precisar.');
      const d = input.data;
      const saved = await repos.bills.update(
        b.id,
        input.version,
        {
          kind: d.kind,
          description: d.description,
          category: d.category,
          supplierId: d.supplierId ?? null,
          customerId: d.customerId ?? null,
          amountCents: d.amountCents,
          dueDate: d.dueDate,
          notes: d.notes,
        },
        meta(ctx, at),
      );
      if (!saved) throw errors.conflict('Esta conta foi alterada por outra pessoa. Abra de novo.');
      const changes: string[] = [];
      if (b.amountCents !== saved.amountCents) changes.push(`valor ${formatMoney(b.amountCents)} → ${formatMoney(saved.amountCents)}`);
      if (b.dueDate !== saved.dueDate) changes.push(`vencimento ${formatDay(b.dueDate)} → ${formatDay(saved.dueDate)}`);
      if (b.description !== saved.description) changes.push('descrição');
      if (b.category !== saved.category) changes.push('categoria');
      await recordAudit(repos, ctx, at, {
        action: 'financeiro.conta_editar',
        entity: 'finance_bills',
        entityId: b.id,
        summary: `${billLabel(b)} editada${changes.length ? `: ${changes.join(', ')}` : ''}.`,
      });
      return toBillDTO(saved, localDay(at));
    });
  }

  async payBill(ctx: ActorContext, input: ParsedInput<'bills.pay'>): Promise<BillDTO> {
    requirePermission(ctx, 'financeiro.lancar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const b = await repos.bills.findById(input.id);
      if (!b) throw errors.notFound('Conta');
      if (b.version !== input.version) throw errors.conflict('Esta conta foi alterada por outra pessoa. Abra de novo.');
      return toBillDTO(await payBill(repos, ctx, at, b, input), localDay(at));
    });
  }

  async cancelBill(ctx: ActorContext, input: ParsedInput<'bills.cancel'>): Promise<BillDTO> {
    requirePermission(ctx, 'financeiro.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const b = await repos.bills.findById(input.id);
      if (!b) throw errors.notFound('Conta');
      if (b.status === 'cancelado') throw errors.invalidState('Esta conta já foi cancelada.');
      if (b.purchaseId) {
        const p = await repos.purchases.findById(b.purchaseId);
        if (p && p.status === 'registrada')
          throw errors.invalidState(`Esta conta é da compra nº ${p.number}. Para desfazer, cancele a compra.`);
      }
      if (b.status === 'pago' && b.paidVia === 'caixa')
        throw errors.invalidState(
          'Esta conta foi quitada pelo caixa. Para desfazer, cancele o lançamento no caixa (a conta volta a ficar em aberto).',
        );
      const saved = await repos.bills.cancel(b.id, input.version, input.reason, ctx.userName, meta(ctx, at));
      if (!saved) throw errors.conflict('Esta conta foi alterada por outra pessoa. Abra de novo.');
      await recordAudit(repos, ctx, at, {
        action: 'financeiro.conta_cancelar',
        entity: 'finance_bills',
        entityId: b.id,
        summary: `${billLabel(b)} cancelada (${formatMoney(b.amountCents)}${b.status === 'pago' ? ', estava paga fora do caixa' : ''}).`,
        details: { motivo: input.reason },
      });
      return toBillDTO(saved, localDay(at));
    });
  }

  // ---------- Compras ----------

  private async purchaseDTO(repos: Repositories, p: PurchaseRecord): Promise<PurchaseDTO> {
    const bill = p.billId ? await repos.bills.findById(p.billId) : null;
    return {
      id: p.id,
      number: p.number,
      supplierId: p.supplierId,
      supplierName: p.supplierName,
      invoiceNumber: p.invoiceNumber,
      purchasedOn: p.purchasedOn,
      totalCents: p.totalCents,
      status: p.status,
      notes: p.notes,
      userName: p.userName,
      bill: bill ? toBillDTO(bill, this.today()) : null,
      items: await repos.purchases.listItems(p.id),
      cancelledAt: p.cancelledAt?.toISOString() ?? null,
      cancelledByName: p.cancelledByName,
      cancelReason: p.cancelReason,
      createdAt: p.createdAt.toISOString(),
      version: p.version,
    };
  }

  async listPurchases(ctx: ActorContext, input: ParsedInput<'purchases.list'>) {
    requirePermission(ctx, 'financeiro.visualizar');
    const r = await this.uow.read.purchases.list(input);
    return { items: await Promise.all(r.items.map((p) => this.purchaseDTO(this.uow.read, p))), total: r.total };
  }

  async getPurchase(ctx: ActorContext, id: string) {
    requirePermission(ctx, 'financeiro.visualizar');
    const p = await this.uow.read.purchases.findById(id);
    if (!p) throw errors.notFound('Compra');
    return this.purchaseDTO(this.uow.read, p);
  }

  async createPurchase(ctx: ActorContext, input: ParsedInput<'purchases.create'>): Promise<PurchaseDTO> {
    requirePermission(ctx, 'financeiro.lancar');
    requirePermission(ctx, 'estoque.movimentar');
    const at = this.clock.now();
    if (input.purchasedOn > localDay(at)) throw errors.validation('A data da compra não pode ser no futuro.');
    return this.uow.run(async (repos) => {
      const same = await repos.purchases.findByRequestId(input.requestId);
      if (same) return this.purchaseDTO(repos, same);
      const supplier = input.supplierId ? await repos.suppliers.findById(input.supplierId) : null;
      if (input.supplierId && !supplier) throw errors.notFound('Fornecedor');
      const items = [];
      for (const i of input.items) {
        const prod = await repos.products.findById(i.productId);
        if (!prod) throw errors.notFound('Produto');
        items.push({
          id: newId(),
          productId: prod.id,
          productName: prod.name,
          quantity: i.quantity,
          unitCostCents: i.unitCostCents,
          totalCents: i.quantity * i.unitCostCents,
        });
      }
      const totalCents = items.reduce((a, i) => a + i.totalCents, 0);
      if (totalCents <= 0) throw errors.validation('O total da compra precisa ser maior que zero.');
      const p = await repos.purchases.insert(
        {
          id: newId(),
          number: await repos.purchases.nextNumber(),
          supplierId: supplier?.id ?? null,
          supplierName: supplier?.name ?? null,
          invoiceNumber: input.invoiceNumber,
          purchasedOn: input.purchasedOn,
          totalCents,
          billId: null,
          notes: input.notes,
          userName: ctx.userName,
          requestId: input.requestId,
        },
        items,
        meta(ctx, at),
      );
      for (const i of items)
        await moveStock(repos, ctx, at, {
          productId: i.productId,
          kind: 'compra',
          quantity: i.quantity,
          unitCostCents: i.unitCostCents,
          supplierId: supplier?.id ?? null,
          purchaseId: p.id,
          reason: `Compra nº ${p.number}${input.invoiceNumber ? ` · NF ${input.invoiceNumber}` : ''}`,
          averageCost: true,
        });
      let bill = await createBill(repos, ctx, at, {
        kind: 'pagar',
        description: `Compra nº ${p.number}${input.invoiceNumber ? ` · NF ${input.invoiceNumber}` : ''}`,
        category: 'compra',
        supplierId: supplier?.id ?? null,
        customerId: null,
        amountCents: totalCents,
        dueDate: input.payment.mode === 'prazo' ? input.payment.dueDate : input.purchasedOn,
        notes: null,
        purchaseId: p.id,
        requestId: null,
      });
      await repos.purchases.setBill(p.id, bill.id, meta(ctx, at));
      if (input.payment.mode === 'pago')
        bill = await payBill(repos, ctx, at, bill, {
          via: input.payment.via,
          methodId: input.payment.methodId,
          paidOn: input.payment.via === 'conta' ? input.purchasedOn : undefined,
        });
      await recordAudit(repos, ctx, at, {
        action: 'financeiro.compra',
        entity: 'purchases',
        entityId: p.id,
        summary: `Compra nº ${p.number}${supplier ? ` de ${supplier.name}` : ''}: ${items.length} produto(s), ${formatMoney(totalCents)}. ${
          bill.status === 'pago' ? 'Paga na hora.' : `A pagar até ${formatDay(bill.dueDate)}.`
        }`,
      });
      return this.purchaseDTO(repos, (await repos.purchases.findById(p.id))!);
    });
  }

  async cancelPurchase(ctx: ActorContext, input: ParsedInput<'purchases.cancel'>): Promise<PurchaseDTO> {
    requirePermission(ctx, 'financeiro.editar');
    requirePermission(ctx, 'estoque.movimentar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const p = await repos.purchases.findById(input.id);
      if (!p) throw errors.notFound('Compra');
      if (p.status === 'cancelada') throw errors.invalidState('Esta compra já foi cancelada.');
      const bill = p.billId ? await repos.bills.findById(p.billId) : null;
      if (bill?.status === 'pago')
        throw errors.invalidState(
          bill.paidVia === 'caixa'
            ? `A conta nº ${bill.number} desta compra já foi paga pelo caixa. Cancele antes o lançamento no caixa.`
            : `A conta nº ${bill.number} desta compra já foi paga. Cancele antes o pagamento da conta (Financeiro › Contas).`,
        );
      const saved = await repos.purchases.cancel(p.id, input.version, input.reason, ctx.userName, meta(ctx, at));
      if (!saved) throw errors.conflict('Esta compra foi alterada por outra pessoa. Abra de novo.');
      for (const i of await repos.purchases.listItems(p.id))
        await moveStock(repos, ctx, at, {
          productId: i.productId,
          kind: 'compra_cancelada',
          quantity: -i.quantity,
          unitCostCents: i.unitCostCents,
          supplierId: p.supplierId,
          purchaseId: p.id,
          reason: `Cancelamento da compra nº ${p.number}: ${input.reason}`,
        });
      if (bill && bill.status === 'aberto')
        await repos.bills.cancel(bill.id, bill.version, `Compra nº ${p.number} cancelada: ${input.reason}`, ctx.userName, meta(ctx, at));
      await recordAudit(repos, ctx, at, {
        action: 'financeiro.compra_cancelar',
        entity: 'purchases',
        entityId: p.id,
        summary: `Compra nº ${p.number} cancelada (${formatMoney(p.totalCents)}). As peças saíram do estoque.`,
        details: { motivo: input.reason },
      });
      return this.purchaseDTO(repos, saved);
    });
  }

  // ---------- Relatório em PDF ----------

  async reportPdf(ctx: ActorContext, input: ParsedInput<'finance.reportPdf'>) {
    requirePermission(ctx, 'financeiro.visualizar');
    const repos = this.uow.read;
    const o = await financeOverview(repos, input.from, input.to, this.clock.now());
    const ledger = await ledgerBetween(repos, localDayStart(input.from), localDayStart(addDays(input.to, 1)));
    const money = (v: number) => escapeHtml(formatMoney(v));
    const row = (label: string, v: string, cls = '') =>
      `<tr${cls ? ` class="${cls}"` : ''}><th>${escapeHtml(label)}</th><td>${v}</td></tr>`;
    const groupTable = (title: string, gs: FinanceGroupDTO[], fees: boolean) =>
      `<div class="box"><h3>${escapeHtml(title)}</h3>${
        gs.length
          ? `<table class="items"><thead><tr><th></th><th class="n">Qtd.</th><th class="n">Valor</th>${fees ? '<th class="n">Taxas</th><th class="n">Líquido</th>' : ''}</tr></thead><tbody>${gs
              .map(
                (g) =>
                  `<tr><td>${escapeHtml(g.label)}</td><td class="n">${g.count}</td><td class="n">${money(g.amountCents)}</td>${
                    fees ? `<td class="n">${money(g.feeCents)}</td><td class="n">${money(g.netCents)}</td>` : ''
                  }</tr>`,
              )
              .join('')}</tbody></table>`
          : '<p class="note">Nada no período.</p>'
      }</div>`;
    const typeLabel = { receita: 'Receita', despesa: 'Despesa', retirada: 'Retirada' } as const;
    const bodyHtml = `<style>
        table.kv{border-collapse:collapse}
        table.kv th{text-align:left;color:#555;font-weight:600;padding:2px 10px 2px 0;vertical-align:top}
        table.kv td{padding:2px 6px;text-align:right;white-space:nowrap}
        table.kv tr.strong th,table.kv tr.strong td{font-weight:700;color:#111;border-top:1px solid #ccc}
        table.items{border-collapse:collapse;width:100%;font-size:10.5px}
        table.items th,table.items td{border-bottom:1px solid #e5e5e5;padding:3px 5px;text-align:left;vertical-align:top}
        table.items th{color:#555;font-weight:600;background:#f6f6f6}
        table.items .n{text-align:right;white-space:nowrap}
        table.items .sub{color:#666;font-size:9.5px}
        .cols{display:grid;grid-template-columns:1fr 1fr;gap:14px}
        .box{border:1px solid #ddd;border-radius:6px;padding:8px 10px;margin-top:8px}
        h3{margin:4px 0 6px;font-size:13px}
        .note{color:#555;font-size:11px}
      </style>
      <p>Período: <strong>${formatDay(o.from)}</strong> a <strong>${formatDay(o.to)}</strong></p>
      <div class="cols">
        <div class="box"><h3>Resultado do período</h3><table class="kv">
          ${row('Recebido', money(o.receivedCents))}
          ${row('Taxas de cartão', `− ${money(o.feesCents)}`)}
          ${row('Custo das peças usadas nas OS finalizadas', `− ${money(o.partsCostCents)}`)}
          ${row('Despesas', `− ${money(o.expensesCents)}`)}
          ${row('Resultado (líquido)', money(o.resultCents), 'strong')}
          ${row('Compras de peças pagas (viram estoque, fora do resultado)', money(o.purchasesPaidCents))}
          ${row('Retiradas do dono (fora do resultado)', money(o.withdrawalsCents))}
        </table></div>
        <div class="box"><h3>Faturamento × recebimento</h3><table class="kv">
          ${row(`Faturamento (${o.billing.orders} OS concluídas)`, money(o.billing.totalCents))}
          ${row('Serviços', money(o.billing.servicesCents))}
          ${row('Produtos', money(o.billing.productsCents))}
          ${row('Custo das peças usadas', `− ${money(o.billing.partsCostCents)}`)}
          ${row('Lucro bruto das OS', money(o.billing.grossProfitCents))}
          ${row('Recebido no período', money(o.receivedCents), 'strong')}
          ${row(`A receber das OS (${o.pending.ordersCount})`, money(o.pending.ordersCents))}
          ${row(`Contas a receber (${o.pending.receivableCount})`, money(o.pending.receivableCents))}
          ${row(`Contas a pagar (${o.pending.payableCount})`, money(o.pending.payableCents))}
          ${row('Cartões a cair na conta (líquido)', money(o.toSettle.totalNetCents))}
        </table>
        <p class="note">Pendências e cartões a cair: posição de hoje.</p></div>
      </div>
      ${groupTable('Recebido por forma de pagamento', o.byMethod, true)}
      <div class="cols">
        ${groupTable('Receitas por categoria', o.incomeByCategory, false)}
        ${groupTable('Despesas por categoria (sem compras de peças)', o.expensesByCategory, false)}
      </div>
      <div class="box"><h3>Lançamentos (${ledger.length})</h3>${
        ledger.length
          ? `<table class="items"><thead><tr><th>Data</th><th>Tipo</th><th>Lançamento</th><th>Categoria</th><th>Forma</th><th class="n">Valor</th></tr></thead><tbody>${ledger
              .map(
                (e) =>
                  `<tr><td>${escapeHtml(brDateTime.format(new Date(e.at)))}</td><td>${typeLabel[e.type]}</td><td>${escapeHtml(e.originLabel)}<div class="sub">${escapeHtml(
                    e.description,
                  )}</div></td><td>${escapeHtml(e.categoryLabel)}</td><td>${escapeHtml(e.methodName)}</td><td class="n">${e.type === 'receita' ? '' : '− '}${money(
                    e.amountCents,
                  )}</td></tr>`,
              )
              .join('')}</tbody></table>`
          : '<p class="note">Nenhum lançamento no período.</p>'
      }</div>`;
    return this.documents.issue(ctx, {
      docType: 'financeiro',
      folder: 'Financeiro',
      title: 'Relatório financeiro',
      subtitle: `${formatDay(o.from)} a ${formatDay(o.to)}`,
      bodyHtml,
      technicianName: ctx.userName,
      internal: true,
      entity: 'finance',
      entityId: `${o.from}_${o.to}`,
    });
  }
}
