import {
  OPEN_STATUSES,
  CASH_MOVEMENT_KINDS,
  CASH_OUT_CATEGORIES,
  cashSummary,
  formatMoney,
  PAYMENT_KINDS,
  type CashCurrentDTO,
  type CashForecastDTO,
  financialSummary,
  type CashMovementDTO,
  type CashNoSessionRule,
  type CashSessionDetailDTO,
  type CashSessionDTO,
  type CashSummaryDTO,
  type ParsedInput,
} from '@enova/contracts';
import { escapeHtml } from '@enova/documents';
import type { ActorContext } from './context';
import { errors } from './errors';
import { newId, type Clock } from './ids';
import type {
  AuditMeta,
  CashMovementRecord,
  CashSessionRecord,
  PaymentMethodRecord,
  PaymentRecord,
  Repositories,
  SettingsRepository,
  UnitOfWork,
} from './ports';
import { can, requireAdmin, requirePermission } from './authorization';
import { recordAudit } from './audit';
import type { DocumentService } from './documents';
import { toItemDTO } from './catalog';
import { toPaymentDTO, toQuoteDTO } from './payments';

/*
 * Etapa 7: caixa.
 * - Pagamento de OS entra sozinho no caixa aberto (uma única vez por pagamento, garantido por índice único).
 * - Sem caixa aberto, a regra configurável decide: o pagamento fica pendente e entra na próxima abertura,
 *   ou o registro é bloqueado até alguém abrir o caixa.
 * - Estorno de pagamento que já entrou em algum caixa sai do caixa aberto (ou do próximo, se não houver).
 * - Dinheiro da gaveta é separado de PIX, cartões etc.
 */

const meta = (ctx: ActorContext, at: Date): AuditMeta => ({ actorId: ctx.userId, deviceId: ctx.deviceId, at });
const brDateTime = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });

export const CASH_RULE_KEY = 'cash.noSessionRule';

export async function readCashRule(settings: SettingsRepository): Promise<CashNoSessionRule> {
  return (await settings.get<CashNoSessionRule>(CASH_RULE_KEY)) ?? 'pendente';
}

export function toCashSessionDTO(s: CashSessionRecord): CashSessionDTO {
  return {
    id: s.id,
    number: s.number,
    status: s.status,
    openedAt: s.openedAt.toISOString(),
    openedByName: s.openedByName,
    openingCashCents: s.openingCashCents,
    openingNote: s.openingNote,
    closedAt: s.closedAt?.toISOString() ?? null,
    closedByName: s.closedByName,
    expectedCashCents: s.expectedCashCents,
    countedCashCents: s.countedCashCents,
    differenceCents: s.differenceCents,
    closingNote: s.closingNote,
    reopenCount: s.reopenCount,
    lastReopenedAt: s.lastReopenedAt?.toISOString() ?? null,
    lastReopenedByName: s.lastReopenedByName,
    lastReopenReason: s.lastReopenReason,
    version: s.version,
  };
}

export function toCashMovementDTO(m: CashMovementRecord): CashMovementDTO {
  return {
    id: m.id,
    sessionId: m.sessionId,
    kind: m.kind,
    direction: m.direction,
    category: m.category,
    amountCents: m.amountCents,
    methodKind: m.methodKind,
    methodName: m.methodName,
    paymentId: m.paymentId,
    receiptNumber: m.receiptNumber,
    orderId: m.orderId,
    orderNumber: m.orderNumber,
    customerName: m.customerName,
    description: m.description,
    occurredAt: m.occurredAt.toISOString(),
    userName: m.userName,
    carriedOver: m.carriedOver,
    status: m.status,
    cancelledAt: m.cancelledAt?.toISOString() ?? null,
    cancelledByName: m.cancelledByName,
    cancelReason: m.cancelReason,
  };
}

async function orderInfo(repos: Repositories, orderId: string) {
  const o = await repos.orders.findById(orderId);
  const c = o ? await repos.customers.findById(o.customerId) : null;
  return { number: o?.number ?? null, customerName: c?.name ?? null };
}

/** Lança a entrada de um pagamento de OS no caixa indicado. Não duplica se já existir. */
async function postEntry(
  repos: Repositories,
  ctx: ActorContext,
  at: Date,
  session: CashSessionRecord,
  p: PaymentRecord,
  carriedOver: boolean,
) {
  if (await repos.cashMovements.findByPayment(p.id, 'entrada_os')) return;
  const info = await orderInfo(repos, p.orderId);
  await repos.cashMovements.insert(
    {
      id: newId(),
      sessionId: session.id,
      requestId: null,
      kind: 'entrada_os',
      direction: 'entrada',
      category: null,
      amountCents: p.amountCents,
      methodId: p.methodId,
      methodKind: p.methodKind,
      methodName: p.methodName,
      paymentId: p.id,
      receiptNumber: p.receiptNumber,
      orderId: p.orderId,
      orderNumber: info.number,
      customerName: info.customerName,
      description: p.notes,
      occurredAt: p.paidAt,
      userName: p.receivedByName,
      carriedOver,
    },
    meta(ctx, at),
  );
  await repos.payments.attachToCash(p.id, session.id, meta(ctx, at));
}

/** Lança a saída do estorno de um pagamento que já tinha entrado em algum caixa. */
async function postReversal(repos: Repositories, ctx: ActorContext, at: Date, session: CashSessionRecord, p: PaymentRecord) {
  if (await repos.cashMovements.findByPayment(p.id, 'estorno_os')) return;
  const info = await orderInfo(repos, p.orderId);
  await repos.cashMovements.insert(
    {
      id: newId(),
      sessionId: session.id,
      requestId: null,
      kind: 'estorno_os',
      direction: 'saida',
      category: null,
      amountCents: p.amountCents,
      methodId: p.methodId,
      methodKind: p.methodKind,
      methodName: p.methodName,
      paymentId: p.id,
      receiptNumber: p.receiptNumber,
      orderId: p.orderId,
      orderNumber: info.number,
      customerName: info.customerName,
      description: p.reverseReason,
      occurredAt: p.reversedAt ?? at,
      userName: p.reversedByName,
      carriedOver: p.reversedAt ? p.reversedAt.getTime() < session.openedAt.getTime() : false,
    },
    meta(ctx, at),
  );
}

/**
 * Previsão de entrada: OS com orçamento aprovado (não canceladas) que ainda têm saldo a receber.
 * OS sem pagamento entra pelo total; com pagamento parcial, só pelo que resta.
 */
export async function cashForecast(repos: Repositories): Promise<CashForecastDTO> {
  const items: CashForecastDTO['items'] = [];
  for (const o of await repos.orders.listQuoteApproved()) {
    const quote = toQuoteDTO(o, (await repos.orderItems.listByOrder(o.id)).map(toItemDTO));
    const fin = financialSummary(quote.finalCents, (await repos.payments.listByOrder(o.id)).map(toPaymentDTO));
    if (fin.balanceCents > 0)
      items.push({
        orderId: o.id,
        orderNumber: o.number,
        customerName: o.customerName,
        totalCents: fin.totalCents,
        paidCents: fin.paidCents,
        balanceCents: fin.balanceCents,
      });
  }
  items.sort((a, b) => a.orderNumber - b.orderNumber);
  return { totalCents: items.reduce((a, i) => a + i.balanceCents, 0), items };
}

/**
 * Chamado pelo registro de pagamento (dentro da mesma transação).
 * Devolve o caixa em que entrou, ou null se ficou pendente. Lança erro se a regra for bloquear.
 */
export async function cashOnPayment(repos: Repositories, ctx: ActorContext, at: Date, p: PaymentRecord): Promise<CashSessionRecord | null> {
  const open = await repos.cashSessions.findOpen();
  if (!open) return null;
  await postEntry(repos, ctx, at, open, p, false);
  return open;
}

/** Antes de registrar: com a regra "bloquear", não aceita pagamento sem caixa aberto. */
export async function assertCashAllowsPayment(repos: Repositories) {
  if (await repos.cashSessions.findOpen()) return;
  if ((await readCashRule(repos.settings)) === 'bloquear')
    throw errors.invalidState('Não há caixa aberto. Abra o caixa antes de registrar o pagamento.');
}

/** Chamado pelo estorno de pagamento (dentro da mesma transação). */
export async function cashOnReversal(repos: Repositories, ctx: ActorContext, at: Date, p: PaymentRecord) {
  if (!p.cashSessionId) return; // nunca entrou no caixa: nada a tirar
  const open = await repos.cashSessions.findOpen();
  if (open) await postReversal(repos, ctx, at, open, p);
}

/**
 * Lança uma movimentação manual no caixa aberto (entrada avulsa, saída, sangria, suprimento).
 * Usado pela tela do caixa e pela quitação de contas pelo caixa (Etapa 8). Não deixa o dinheiro da gaveta ficar negativo.
 */
export async function postManualCash(
  repos: Repositories,
  ctx: ActorContext,
  at: Date,
  m: {
    kind: 'entrada_manual' | 'saida' | 'sangria' | 'suprimento';
    category: CashMovementRecord['category'];
    amountCents: number;
    method: PaymentMethodRecord | null;
    description: string | null;
    requestId: string | null;
    billId?: string | null;
    orderId?: string | null;
  },
) {
  const open = await repos.cashSessions.findOpen();
  if (!open) throw errors.invalidState('Não há caixa aberto. Abra o caixa para lançar movimentações.');
  let order: { id: string; number: number; customerName: string | null } | null = null;
  if (m.orderId) {
    const o = await repos.orders.findById(m.orderId);
    if (!o) throw errors.notFound('Ordem de serviço');
    if (!OPEN_STATUSES.includes(o.status))
      throw errors.invalidState(`A OS nº ${o.number} não está em aberto. Escolha uma OS em aberto ou "Nenhuma".`);
    order = { id: o.id, number: o.number, customerName: (await orderInfo(repos, o.id)).customerName };
  }
  const methodKind: CashMovementRecord['methodKind'] = m.method?.kind ?? 'dinheiro';
  const methodName = m.method?.name ?? PAYMENT_KINDS.dinheiro;
  const direction = m.kind === 'entrada_manual' || m.kind === 'suprimento' ? 'entrada' : 'saida';
  if (direction === 'saida' && methodKind === 'dinheiro') {
    const sum = cashSummary(open.openingCashCents, await repos.cashMovements.listBySession(open.id));
    if (m.amountCents > sum.expectedCashCents)
      throw errors.invalidState(
        `Só há ${formatMoney(sum.expectedCashCents)} em dinheiro no caixa. Não é possível tirar ${formatMoney(m.amountCents)}.`,
      );
  }
  const saved = await repos.cashMovements.insert(
    {
      id: newId(),
      sessionId: open.id,
      requestId: m.requestId,
      kind: m.kind,
      direction,
      category: m.category,
      amountCents: m.amountCents,
      methodId: m.method?.id ?? null,
      methodKind,
      methodName,
      paymentId: null,
      receiptNumber: null,
      orderId: order?.id ?? null,
      orderNumber: order?.number ?? null,
      customerName: order?.customerName ?? null,
      description: m.description,
      occurredAt: at,
      userName: ctx.userName,
      carriedOver: false,
      billId: m.billId ?? null,
    },
    meta(ctx, at),
  );
  return { open, saved };
}

export class CashService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly clock: Clock,
    private readonly documents: DocumentService,
  ) {}

  private async detail(repos: Repositories, s: CashSessionRecord): Promise<CashSessionDetailDTO> {
    const movements = (await repos.cashMovements.listBySession(s.id)).map(toCashMovementDTO);
    return { session: toCashSessionDTO(s), movements, summary: cashSummary(s.openingCashCents, movements) };
  }

  private async session(repos: Repositories, id: string) {
    const s = await repos.cashSessions.findById(id);
    if (!s) throw errors.notFound('Caixa');
    return s;
  }

  async current(ctx: ActorContext): Promise<CashCurrentDTO> {
    requirePermission(ctx, 'caixa.visualizar');
    const repos = this.uow.read;
    const open = await repos.cashSessions.findOpen();
    const pending = await repos.payments.listWithoutCash();
    let summary: CashSummaryDTO | null = null;
    if (open) summary = (await this.detail(repos, open)).summary;
    return {
      forecast: await cashForecast(repos),
      session: open ? toCashSessionDTO(open) : null,
      summary,
      pending: { count: pending.length, totalCents: pending.reduce((a, p) => a + p.amountCents, 0) },
      rule: await readCashRule(repos.settings),
    };
  }

  async status(ctx: ActorContext) {
    if (!can(ctx, 'caixa.visualizar') && !can(ctx, 'os.registrar_pagamento')) throw errors.forbidden();
    const open = await this.uow.read.cashSessions.findOpen();
    return { openNumber: open?.number ?? null, rule: await readCashRule(this.uow.read.settings) };
  }

  async list(ctx: ActorContext, input: ParsedInput<'cash.list'>) {
    requirePermission(ctx, 'caixa.visualizar');
    const r = await this.uow.read.cashSessions.list(input.limit, input.offset);
    return { items: r.items.map((s) => ({ ...toCashSessionDTO(s), inCents: s.inCents, outCents: s.outCents })), total: r.total };
  }

  async get(ctx: ActorContext, id: string): Promise<CashSessionDetailDTO> {
    requirePermission(ctx, 'caixa.visualizar');
    return this.detail(this.uow.read, await this.session(this.uow.read, id));
  }

  async open(ctx: ActorContext, input: ParsedInput<'cash.open'>): Promise<CashSessionDTO> {
    requirePermission(ctx, 'caixa.abrir_fechar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const already = await repos.cashSessions.findOpen();
      if (already) throw errors.invalidState(`O caixa nº ${already.number} já está aberto. Feche-o antes de abrir outro.`);
      const s = await repos.cashSessions.insert(
        {
          id: newId(),
          number: await repos.cashSessions.nextNumber(),
          openedAt: at,
          openedBy: ctx.userId,
          openedByName: ctx.userName,
          openingCashCents: input.openingCashCents,
          openingNote: input.note,
        },
        meta(ctx, at),
      );
      // Pagamentos recebidos com o caixa fechado entram agora, com a data original.
      const pending = await repos.payments.listWithoutCash();
      for (const p of pending) await postEntry(repos, ctx, at, s, p, true);
      for (const pid of await repos.cashMovements.listPendingReversalIds()) {
        const p = await repos.payments.findById(pid);
        if (p) await postReversal(repos, ctx, at, s, p);
      }
      await recordAudit(repos, ctx, at, {
        action: 'caixa.abrir',
        entity: 'cash_sessions',
        entityId: s.id,
        summary: `Abriu o caixa nº ${s.number} com ${formatMoney(s.openingCashCents)} em dinheiro.${
          pending.length ? ` ${pending.length} pagamento(s) recebido(s) com o caixa fechado foram lançados.` : ''
        }`,
      });
      return toCashSessionDTO(s);
    });
  }

  async addMovement(ctx: ActorContext, input: ParsedInput<'cash.addMovement'>): Promise<CashMovementDTO> {
    requirePermission(ctx, 'caixa.lancar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const same = await repos.cashMovements.findByRequestId(input.requestId);
      if (same) return toCashMovementDTO(same);
      const method =
        input.kind === 'entrada_manual' || input.kind === 'saida' ? await repos.paymentMethods.findById(input.methodId!) : null;
      if ((input.kind === 'entrada_manual' || input.kind === 'saida') && (!method || !method.active))
        throw errors.invalidState('Forma de pagamento inativa ou inexistente.');
      const { open, saved } = await postManualCash(repos, ctx, at, {
        kind: input.kind,
        category: input.kind === 'saida' ? (input.category ?? 'outro') : null,
        amountCents: input.amountCents,
        method,
        description: input.description,
        requestId: input.requestId,
        orderId: input.kind === 'saida' ? input.orderId : null,
      });
      const methodName = saved.methodName;
      const label = input.kind === 'saida' ? CASH_OUT_CATEGORIES[saved.category!] : CASH_MOVEMENT_KINDS[input.kind];
      await recordAudit(repos, ctx, at, {
        action: `caixa.${input.kind}`,
        entity: 'cash_sessions',
        entityId: open.id,
        summary: `Caixa nº ${open.number}: ${label.toLowerCase()} de ${formatMoney(saved.amountCents)} (${methodName}).${
          input.description ? ` ${input.description}` : ''
        }`,
      });
      if (saved.orderId)
        await repos.orders.insertEvent({
          id: newId(),
          orderId: saved.orderId,
          at,
          userId: ctx.userId,
          userName: ctx.userName,
          kind: 'caixa',
          fromStatus: null,
          toStatus: null,
          summary: `Saída do caixa nº ${open.number} referente a esta OS: ${label.toLowerCase()} de ${formatMoney(saved.amountCents)} (${methodName}).${
            input.description ? ` ${input.description}` : ''
          }`,
          before: null,
          after: null,
          deviceId: ctx.deviceId,
        });
      return toCashMovementDTO(saved);
    });
  }

  async cancelMovement(ctx: ActorContext, input: ParsedInput<'cash.cancelMovement'>): Promise<CashMovementDTO> {
    requirePermission(ctx, 'caixa.lancar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const m = await repos.cashMovements.findById(input.id);
      if (!m) throw errors.notFound('Movimentação');
      if (m.kind === 'entrada_os' || m.kind === 'estorno_os')
        throw errors.invalidState('Movimentações de OS seguem o pagamento. Para desfazer, estorne o pagamento na OS.');
      if (m.status === 'cancelado') throw errors.invalidState('Esta movimentação já foi cancelada.');
      const s = await this.session(repos, m.sessionId);
      if (s.status !== 'aberto')
        throw errors.invalidState(`O caixa nº ${s.number} está fechado. Só é possível cancelar com o caixa aberto.`);
      if (m.direction === 'entrada' && m.methodKind === 'dinheiro') {
        const sum = (await this.detail(repos, s)).summary;
        if (m.amountCents > sum.expectedCashCents)
          throw errors.invalidState('Cancelar esta entrada deixaria o dinheiro do caixa negativo. Confira as saídas antes.');
      }
      const saved = await repos.cashMovements.cancel(m.id, input.reason, ctx.userName, meta(ctx, at));
      if (!saved) throw errors.conflict('Esta movimentação foi alterada por outra pessoa. Abra o caixa de novo.');
      // Lançamento que quitou uma conta: a conta volta a ficar em aberto.
      if (m.billId) await repos.bills.reopen(m.billId, meta(ctx, at));
      if (m.orderId && m.kind === 'saida')
        await repos.orders.insertEvent({
          id: newId(),
          orderId: m.orderId,
          at,
          userId: ctx.userId,
          userName: ctx.userName,
          kind: 'caixa',
          fromStatus: null,
          toStatus: null,
          summary: `Saída do caixa de ${formatMoney(m.amountCents)} cancelada. Motivo: ${input.reason}`,
          before: null,
          after: null,
          deviceId: ctx.deviceId,
        });
      await recordAudit(repos, ctx, at, {
        action: 'caixa.cancelar_movimentacao',
        entity: 'cash_sessions',
        entityId: s.id,
        summary: `Caixa nº ${s.number}: cancelou ${CASH_MOVEMENT_KINDS[m.kind].toLowerCase()} de ${formatMoney(m.amountCents)}.`,
        details: { motivo: input.reason },
      });
      return toCashMovementDTO(saved);
    });
  }

  async close(ctx: ActorContext, input: ParsedInput<'cash.close'>): Promise<CashSessionDTO> {
    requirePermission(ctx, 'caixa.abrir_fechar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const s = await this.session(repos, input.id);
      if (s.status !== 'aberto') throw errors.invalidState(`O caixa nº ${s.number} já está fechado.`);
      const { summary } = await this.detail(repos, s);
      const difference = input.countedCashCents - summary.expectedCashCents;
      if (difference !== 0 && !input.note)
        throw errors.validation(
          `O dinheiro contado está ${difference > 0 ? 'sobrando' : 'faltando'} ${formatMoney(Math.abs(difference))}. Escreva a justificativa.`,
        );
      const saved = await repos.cashSessions.update(
        s.id,
        input.version,
        {
          status: 'fechado',
          closedAt: at,
          closedByName: ctx.userName,
          expectedCashCents: summary.expectedCashCents,
          countedCashCents: input.countedCashCents,
          differenceCents: difference,
          closingNote: input.note,
        },
        meta(ctx, at),
      );
      if (!saved) throw errors.conflict('O caixa foi alterado por outra pessoa. Abra a tela de novo.');
      await recordAudit(repos, ctx, at, {
        action: 'caixa.fechar',
        entity: 'cash_sessions',
        entityId: s.id,
        summary: `Fechou o caixa nº ${s.number}: esperado ${formatMoney(summary.expectedCashCents)}, contado ${formatMoney(input.countedCashCents)}${
          difference ? `, diferença ${difference > 0 ? '+' : '−'}${formatMoney(Math.abs(difference))}` : ''
        }.`,
        details: { justificativa: input.note },
      });
      return toCashSessionDTO(saved);
    });
  }

  /** Reabrir caixa fechado: somente o administrador, com justificativa registrada na auditoria. */
  async reopen(ctx: ActorContext, input: ParsedInput<'cash.reopen'>): Promise<CashSessionDTO> {
    requireAdmin(ctx);
    requirePermission(ctx, 'caixa.reabrir');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const s = await this.session(repos, input.id);
      if (s.status !== 'fechado') throw errors.invalidState(`O caixa nº ${s.number} já está aberto.`);
      const other = await repos.cashSessions.findOpen();
      if (other) throw errors.invalidState(`O caixa nº ${other.number} está aberto. Feche-o antes de reabrir outro.`);
      const before = toCashSessionDTO(s);
      const saved = await repos.cashSessions.update(
        s.id,
        input.version,
        {
          status: 'aberto',
          closedAt: null,
          closedByName: null,
          expectedCashCents: null,
          countedCashCents: null,
          differenceCents: null,
          closingNote: null,
          reopenCount: s.reopenCount + 1,
          lastReopenedAt: at,
          lastReopenedByName: ctx.userName,
          lastReopenReason: input.reason,
        },
        meta(ctx, at),
      );
      if (!saved) throw errors.conflict('O caixa foi alterado por outra pessoa. Abra a tela de novo.');
      await recordAudit(repos, ctx, at, {
        action: 'caixa.reabrir',
        entity: 'cash_sessions',
        entityId: s.id,
        summary: `Reabriu o caixa nº ${s.number}.`,
        details: {
          motivo: input.reason,
          fechamentoAnterior: {
            fechadoEm: before.closedAt,
            fechadoPor: before.closedByName,
            esperado: before.expectedCashCents,
            contado: before.countedCashCents,
            diferenca: before.differenceCents,
            justificativa: before.closingNote,
          },
        },
      });
      return toCashSessionDTO(saved);
    });
  }

  async setRule(ctx: ActorContext, rule: CashNoSessionRule) {
    requirePermission(ctx, 'configuracoes.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const before = await readCashRule(repos.settings);
      await repos.settings.set(CASH_RULE_KEY, rule, meta(ctx, at));
      await recordAudit(repos, ctx, at, {
        action: 'configuracoes.caixa',
        entity: 'settings',
        entityId: CASH_RULE_KEY,
        summary: 'Alterou a regra de pagamento sem caixa aberto.',
        details: { before, after: rule },
      });
      return { rule };
    });
  }

  /** Relatório do caixa em PDF: resumo, totais por forma, dinheiro esperado x contado e todas as movimentações. */
  async report(ctx: ActorContext, id: string) {
    requirePermission(ctx, 'caixa.visualizar');
    const d = await this.get(ctx, id);
    const s = d.session;
    const sum = d.summary;
    const money = (v: number) => escapeHtml(formatMoney(v));
    const signed = (m: CashMovementDTO) => (m.direction === 'saida' ? `− ${money(m.amountCents)}` : money(m.amountCents));
    const row = (label: string, v: string, cls = '') => `<tr${cls ? ` class="${cls}"` : ''}><th>${label}</th><td>${v}</td></tr>`;
    const kinds = sum.byKind.filter((k) => k.inCents || k.outCents);
    const cash = sum.byKind.find((k) => k.kind === 'dinheiro')!;
    const movRows = d.movements
      .map((m) => {
        const what =
          m.kind === 'saida' && m.category
            ? `${CASH_MOVEMENT_KINDS.saida}: ${CASH_OUT_CATEGORIES[m.category]}`
            : CASH_MOVEMENT_KINDS[m.kind];
        const ref = m.orderNumber
          ? `OS nº ${m.orderNumber}${m.customerName ? ` · ${m.customerName}` : ''}${m.receiptNumber ? ` · comprovante nº ${m.receiptNumber}` : ''}`
          : '';
        const extra = [ref, m.description, m.carriedOver ? 'recebido com o caixa fechado' : null].filter(Boolean).join(' · ');
        const cancelled = m.status === 'cancelado';
        return `<tr${cancelled ? ' class="cancel"' : ''}><td>${escapeHtml(brDateTime.format(new Date(m.occurredAt)))}</td><td>${escapeHtml(what)}${
          extra ? `<div class="sub">${escapeHtml(extra)}</div>` : ''
        }${cancelled ? `<div class="sub">CANCELADO por ${escapeHtml(m.cancelledByName ?? '')}: ${escapeHtml(m.cancelReason ?? '')}</div>` : ''}</td><td>${escapeHtml(
          m.methodName,
        )}</td><td>${escapeHtml(m.userName ?? '')}</td><td class="n">${signed(m)}</td></tr>`;
      })
      .join('');
    const closed = s.status === 'fechado';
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
        table.items tr.cancel td{color:#999;text-decoration:line-through}
        table.items tr.cancel td .sub{text-decoration:none}
        .cols{display:grid;grid-template-columns:1fr 1fr;gap:14px}
        .box{border:1px solid #ddd;border-radius:6px;padding:8px 10px;margin-top:8px}
        h3{margin:4px 0 6px;font-size:13px}
        .note{color:#555;font-size:11px}
      </style>
      <p>Aberto em <strong>${escapeHtml(brDateTime.format(new Date(s.openedAt)))}</strong>${s.openedByName ? ` por ${escapeHtml(s.openedByName)}` : ''}${
        closed
          ? ` · Fechado em <strong>${escapeHtml(brDateTime.format(new Date(s.closedAt!)))}</strong>${s.closedByName ? ` por ${escapeHtml(s.closedByName)}` : ''}`
          : ' · <strong>Caixa aberto</strong> (relatório parcial)'
      }</p>
      ${s.reopenCount ? `<p class="note">Reaberto ${s.reopenCount} vez(es). Última: ${escapeHtml(brDateTime.format(new Date(s.lastReopenedAt!)))} por ${escapeHtml(s.lastReopenedByName ?? '')}. Motivo: ${escapeHtml(s.lastReopenReason ?? '')}</p>` : ''}
      <div class="cols">
        <div class="box"><h3>Dinheiro na gaveta</h3><table class="kv">
          ${row('Saldo inicial', money(s.openingCashCents))}
          ${row('Entradas em dinheiro', money(cash.inCents))}
          ${row('Saídas em dinheiro', `− ${money(cash.outCents)}`)}
          ${row('Dinheiro esperado', money(sum.expectedCashCents), 'strong')}
          ${closed ? row('Dinheiro contado', money(s.countedCashCents ?? 0)) : ''}
          ${closed ? row('Diferença', `${(s.differenceCents ?? 0) > 0 ? '+ ' : (s.differenceCents ?? 0) < 0 ? '− ' : ''}${money(Math.abs(s.differenceCents ?? 0))}`) : ''}
          ${closed ? row('Saldo final em dinheiro', money(s.countedCashCents ?? 0), 'strong') : ''}
        </table>
        ${closed && s.closingNote ? `<p class="note"><strong>Justificativa:</strong> ${escapeHtml(s.closingNote)}</p>` : ''}
        </div>
        <div class="box"><h3>Resumo do período</h3><table class="kv">
          ${row('Recebido das OS', money(sum.receivedFromOrdersCents))}
          ${row('Entradas avulsas', money(sum.manualInCents))}
          ${row('Suprimentos', money(sum.suprimentoCents))}
          ${row('Despesas, compras e retiradas', `− ${money(sum.expensesCents)}`)}
          ${row('Sangrias', `− ${money(sum.sangriaCents)}`)}
          ${row('Estornos de OS', `− ${money(sum.reversalsCents)}`)}
          ${row('Saldo inicial', money(sum.openingCashCents))}
          ${row('Total de entradas', money(sum.inCents))}
          ${row('Total de saídas', `− ${money(sum.outCents)}`)}
          ${row(closed ? 'Saldo do caixa no fechamento' : 'Saldo atual do caixa', money(sum.balanceCents), 'strong')}
          ${row('Em dinheiro (gaveta)', money(sum.expectedCashCents))}
          ${row('Em PIX, cartões e outros', money(sum.nonCashNetCents))}
        </table></div>
      </div>
      <div class="box"><h3>Por forma de pagamento</h3>
        ${
          kinds.length
            ? `<table class="items"><thead><tr><th>Forma</th><th class="n">Entradas</th><th class="n">Saídas</th><th class="n">Líquido</th></tr></thead><tbody>${kinds
                .map(
                  (k) =>
                    `<tr><td>${escapeHtml(k.label)}</td><td class="n">${money(k.inCents)}</td><td class="n">${money(k.outCents)}</td><td class="n">${money(k.netCents)}</td></tr>`,
                )
                .join('')}</tbody></table>`
            : '<p class="note">Sem movimentações.</p>'
        }
        <p class="note">PIX, cartões, transferência e boleto não entram no dinheiro da gaveta. Recebido fora da gaveta: <strong>${money(sum.nonCashNetCents)}</strong>.
        Cartões aparecem pelo valor bruto: o que cai na conta depende das taxas e prazos da operadora.</p>
      </div>
      <div class="box"><h3>Movimentações (${d.movements.length})</h3>
        ${
          d.movements.length
            ? `<table class="items"><thead><tr><th>Data</th><th>Lançamento</th><th>Forma</th><th>Usuário</th><th class="n">Valor</th></tr></thead><tbody>${movRows}</tbody></table>`
            : '<p class="note">Sem movimentações.</p>'
        }
      </div>`;
    const issued = await this.documents.issue(ctx, {
      docType: 'caixa',
      folder: 'Caixa',
      title: 'Relatório de caixa',
      subtitle: `Nº ${s.number}`,
      bodyHtml,
      technicianName: s.closedByName ?? s.openedByName ?? ctx.userName,
      internal: true,
      entity: 'cash_sessions',
      entityId: s.id,
    });
    return issued;
  }
}
