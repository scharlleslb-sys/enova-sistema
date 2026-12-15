import {
  APPROVAL_CHANNELS,
  computeQuote,
  computeTotals,
  financialSummary,
  FINANCIAL_STATUSES,
  formatDocument,
  formatMoney,
  formatPercent,
  addBusinessDays,
  addDays,
  localDay,
  OS_STATUS_BY_KEY,
  PRODUCT_USAGES,
  type OsItemDTO,
  type ParsedInput,
  type PaymentDTO,
  type PaymentMethodDTO,
  type QuoteDiscounts,
  type QuoteDTO,
  richTextToHtml,
  richTextToPlain,
} from '@enova/contracts';
import { escapeHtml } from '@enova/documents';
import type { ActorContext } from './context';
import { AppError, errors } from './errors';
import { newId, type Clock } from './ids';
import { readText } from './texts';
import type { AuditMeta, OrderRecord, PaymentMethodRecord, PaymentRecord, Repositories, UnitOfWork } from './ports';
import { requirePermission } from './authorization';
import { recordAudit } from './audit';
import { toItemDTO } from './catalog';
import { equipmentLabel } from './customers';
import { firstNameForFile, type DocumentService } from './documents';
import { assertCashAllowsPayment, cashOnPayment, cashOnReversal } from './cash';
import { syncOrderStock } from './stock';

/*
 * Etapa 6: orçamento (descontos por grupo e geral, aprovação) e pagamentos da OS.
 * Aprovar orçamento não é pagamento. Pagamento nunca é alterado nem apagado; o estorno exige justificativa.
 */

const meta = (ctx: ActorContext, at: Date): AuditMeta => ({
  actorId: ctx.userId,
  deviceId: ctx.deviceId,
  at,
});
const brDateTime = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'America/Sao_Paulo',
});

export function discountsOf(o: OrderRecord): QuoteDiscounts {
  return {
    services: {
      type: o.servicesDiscountType ?? 'valor',
      value: o.servicesDiscountValue ?? 0,
    },
    products: {
      type: o.productsDiscountType ?? 'valor',
      value: o.productsDiscountValue ?? 0,
    },
    general: {
      type: o.generalDiscountType ?? 'valor',
      value: o.generalDiscountValue ?? 0,
    },
  };
}

export function toQuoteDTO(o: OrderRecord, items: Pick<OsItemDTO, 'kind' | 'grossCents' | 'discountCents' | 'totalCents'>[]): QuoteDTO {
  const discounts = discountsOf(o);
  const computed = computeQuote(computeTotals(items), discounts);
  // OS Recusada: o cliente paga só a taxa de avaliação (orçamento não executado).
  if (o.status === 'recusada') computed.finalCents = o.evaluationFeeCents ?? 0;
  return {
    ...computed,
    discounts,
    status: o.quoteStatus ?? 'em_elaboracao',
    decidedAt: o.quoteDecidedAt?.toISOString() ?? null,
    decidedByUser: o.quoteDecidedByName ?? null,
    customerName: o.quoteCustomerName ?? null,
    channel: o.quoteChannel ?? null,
    note: o.quoteNote ?? null,
    paymentTerms: o.paymentTerms ?? null,
    decidedTotalCents: o.quoteDecidedTotalCents ?? null,
  };
}

export function toPaymentDTO(p: PaymentRecord): PaymentDTO {
  return {
    id: p.id,
    orderId: p.orderId,
    receiptNumber: p.receiptNumber,
    amountCents: p.amountCents,
    excessCents: p.excessCents,
    paidAt: p.paidAt.toISOString(),
    methodId: p.methodId,
    methodName: p.methodName,
    methodKind: p.methodKind,
    notes: p.notes,
    receivedByName: p.receivedByName,
    status: p.status,
    reversedAt: p.reversedAt?.toISOString() ?? null,
    reversedByName: p.reversedByName,
    reverseReason: p.reverseReason,
    cashSessionId: p.cashSessionId,
    feeCents: p.feeCents,
    availableOn: p.availableOn,
  };
}

const toMethodDTO = (m: PaymentMethodRecord): PaymentMethodDTO => ({ ...m });

const describeDiscount = (d: { type: 'valor' | 'percentual'; value: number }) =>
  d.value ? (d.type === 'percentual' ? formatPercent(d.value) : formatMoney(d.value)) : 'sem desconto';

/** Se o orçamento já tinha sido aprovado/recusado, qualquer mudança de valores pede nova decisão. */
export async function markQuoteChanged(repos: Repositories, ctx: ActorContext, at: Date, orderId: string) {
  const o = await repos.orders.findById(orderId);
  if (!o || (o.quoteStatus !== 'aprovado' && o.quoteStatus !== 'recusado')) return;
  await repos.orders.update(o.id, o.version, { quoteStatus: 'alterado' }, meta(ctx, at));
  await repos.orders.insertEvent({
    id: newId(),
    orderId: o.id,
    at,
    userId: ctx.userId,
    userName: ctx.userName,
    kind: 'orcamento',
    fromStatus: null,
    toStatus: null,
    summary: `Orçamento alterado depois de ${o.quoteStatus === 'aprovado' ? 'aprovado' : 'recusado'}: precisa de nova decisão do cliente.`,
    before: null,
    after: null,
    deviceId: ctx.deviceId,
  });
}

export class PaymentService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly clock: Clock,
    private readonly documents: DocumentService,
  ) {}

  private async event(
    repos: Repositories,
    ctx: ActorContext,
    at: Date,
    orderId: string,
    kind: 'orcamento' | 'pagamento' | 'estorno' | 'status',
    summary: string,
    extra: Partial<{
      from: string;
      to: string;
      before: string;
      after: string;
    }> = {},
  ) {
    await repos.orders.insertEvent({
      id: newId(),
      orderId,
      at,
      userId: ctx.userId,
      userName: ctx.userName,
      kind,
      fromStatus: (extra.from ?? null) as never,
      toStatus: (extra.to ?? null) as never,
      summary,
      before: extra.before ?? null,
      after: extra.after ?? null,
      deviceId: ctx.deviceId,
    });
  }

  private async order(repos: Repositories, id: string) {
    const o = await repos.orders.findById(id);
    if (!o) throw errors.notFound('Ordem de serviço');
    return o;
  }

  private async quoteOf(repos: Repositories, o: OrderRecord) {
    const items = (await repos.orderItems.listByOrder(o.id)).map(toItemDTO);
    return toQuoteDTO(o, items);
  }

  // ---------------- Orçamento ----------------

  /** Formas de pagamento do orçamento: texto livre, não muda valores nem a decisão do cliente. */
  async setPaymentTerms(ctx: ActorContext, input: ParsedInput<'quotes.setPaymentTerms'>): Promise<QuoteDTO> {
    requirePermission(ctx, 'os.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const o = await this.order(repos, input.orderId);
      // Texto igual ao padrão não precisa ser gravado: a OS continua seguindo o padrão.
      const standard = await readText(repos.settings, 'formasPagamento');
      const value = input.paymentTerms === standard ? null : input.paymentTerms;
      if ((o.paymentTerms ?? null) === value) return this.quoteOf(repos, o);
      const saved = await repos.orders.update(o.id, input.version, { paymentTerms: value }, meta(ctx, at));
      if (!saved) throw errors.conflict('Esta OS foi alterada por outra pessoa. Abra de novo e refaça a alteração.');
      await this.event(repos, ctx, at, o.id, 'orcamento', 'Alterou as formas de pagamento do orçamento.', {
        before: richTextToPlain(o.paymentTerms ?? standard),
        after: richTextToPlain(value ?? standard),
      });
      return this.quoteOf(repos, saved);
    });
  }

  async setDiscounts(ctx: ActorContext, input: ParsedInput<'quotes.setDiscounts'>): Promise<QuoteDTO> {
    requirePermission(ctx, 'os.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const o = await this.order(repos, input.orderId);
      if (o.status === 'entregue' || o.status === 'recusada' || o.status === 'cancelada')
        throw errors.invalidState(`A OS nº ${o.number} está encerrada e não pode ter o orçamento alterado.`);
      const before = discountsOf(o);
      const current = await this.quoteOf(repos, o);
      // Desconto em reais não pode passar do valor a que se aplica.
      if (input.services.type === 'valor' && input.services.value > current.servicesTotalCents)
        throw errors.validation('O desconto nos serviços é maior que o total dos serviços.');
      if (input.products.type === 'valor' && input.products.value > current.productsTotalCents)
        throw errors.validation('O desconto nos produtos é maior que o total dos produtos.');
      const saved = await repos.orders.update(
        o.id,
        input.version,
        {
          servicesDiscountType: input.services.type,
          servicesDiscountValue: input.services.value,
          productsDiscountType: input.products.type,
          productsDiscountValue: input.products.value,
          generalDiscountType: input.general.type,
          generalDiscountValue: input.general.value,
        },
        meta(ctx, at),
      );
      if (!saved) throw errors.conflict('Esta OS foi alterada por outra pessoa. Abra de novo e refaça a alteração.');
      const quote = await this.quoteOf(repos, saved);
      if (input.general.type === 'valor' && quote.generalDiscountCents < input.general.value)
        throw errors.validation('O desconto geral é maior que o total da OS.');
      const desc = (d: QuoteDiscounts) =>
        `serviços: ${describeDiscount(d.services)}; produtos: ${describeDiscount(d.products)}; geral: ${describeDiscount(d.general)}`;
      if (desc(before) !== desc(quote.discounts)) {
        await this.event(
          repos,
          ctx,
          at,
          o.id,
          'orcamento',
          `Alterou os descontos do orçamento. Total final: ${formatMoney(quote.finalCents)}.`,
          { before: desc(before), after: desc(quote.discounts) },
        );
        await recordAudit(repos, ctx, at, {
          action: 'os.orcamento_descontos',
          entity: 'service_orders',
          entityId: o.id,
          summary: `OS nº ${o.number}: descontos do orçamento (${desc(quote.discounts)}).`,
        });
        await markQuoteChanged(repos, ctx, at, o.id);
      }
      return this.quoteOf(repos, (await repos.orders.findById(o.id))!);
    });
  }

  async decide(ctx: ActorContext, input: ParsedInput<'quotes.decide'>): Promise<QuoteDTO> {
    requirePermission(ctx, 'os.aprovar_orcamento');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const o = await this.order(repos, input.orderId);
      if (o.status === 'entregue' || o.status === 'recusada' || o.status === 'cancelada')
        throw errors.invalidState(`A OS nº ${o.number} está encerrada.`);
      const quote = await this.quoteOf(repos, o);
      if (input.decision === 'aprovado' && !(await repos.orderItems.listByOrder(o.id)).length)
        throw errors.invalidState('Lance os serviços e produtos antes de aprovar o orçamento.');
      let saved = await repos.orders.update(
        o.id,
        input.version,
        {
          quoteStatus: input.decision,
          quoteDecidedAt: at,
          quoteDecidedBy: ctx.userId,
          quoteDecidedByName: ctx.userName,
          quoteCustomerName: input.customerName,
          quoteChannel: input.channel,
          quoteNote: input.note,
          quoteDecidedTotalCents: quote.finalCents,
        },
        meta(ctx, at),
      );
      if (!saved) throw errors.conflict('Esta OS foi alterada por outra pessoa. Abra de novo e tente outra vez.');
      const verb = input.decision === 'aprovado' ? 'aprovado' : 'recusado';
      await this.event(
        repos,
        ctx,
        at,
        o.id,
        'orcamento',
        `Orçamento ${verb} por ${input.customerName} (${APPROVAL_CHANNELS[input.channel].toLowerCase()}), total ${formatMoney(quote.finalCents)}.${input.note ? ` ${input.note}` : ''}`,
      );
      await recordAudit(repos, ctx, at, {
        action: input.decision === 'aprovado' ? 'os.orcamento_aprovar' : 'os.orcamento_recusar',
        entity: 'service_orders',
        entityId: o.id,
        summary: `OS nº ${o.number}: orçamento ${verb} (${formatMoney(quote.finalCents)}).`,
      });
      // Aprovado enquanto aguardava aprovação: o serviço pode começar.
      if (input.decision === 'aprovado' && saved.status === 'aguardando_aprovacao') {
        const moved = await repos.orders.update(
          saved.id,
          saved.version,
          { status: 'servico_em_andamento', statusChangedAt: at },
          meta(ctx, at),
        );
        if (moved) {
          saved = moved;
          await this.event(
            repos,
            ctx,
            at,
            o.id,
            'status',
            `Status: ${OS_STATUS_BY_KEY.aguardando_aprovacao.label} → ${OS_STATUS_BY_KEY.servico_em_andamento.label} (orçamento aprovado).`,
            {
              from: 'aguardando_aprovacao',
              to: 'servico_em_andamento',
            },
          );
        }
      }
      await syncOrderStock(repos, ctx, at, o.id);
      return this.quoteOf(repos, saved);
    });
  }

  // ---------------- Formas de pagamento ----------------

  async listMethods(ctx: ActorContext, includeInactive = false) {
    if (!ctx.userId) throw errors.unauthenticated();
    return (await this.uow.read.paymentMethods.list(includeInactive)).map(toMethodDTO);
  }

  async createMethod(ctx: ActorContext, name: string) {
    requirePermission(ctx, 'configuracoes.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      if (await repos.paymentMethods.findByName(name)) throw errors.conflict(`Já existe a forma de pagamento "${name}".`);
      const saved = await repos.paymentMethods.insert({ id: newId(), name, kind: 'outro', active: true, builtIn: false }, meta(ctx, at));
      await recordAudit(repos, ctx, at, {
        action: 'pagamentos.forma_cadastrar',
        entity: 'payment_methods',
        entityId: saved.id,
        summary: `Cadastrou a forma de pagamento "${name}".`,
      });
      return toMethodDTO(saved);
    });
  }

  async setMethodActive(ctx: ActorContext, input: ParsedInput<'paymentMethods.setActive'>) {
    requirePermission(ctx, 'configuracoes.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const m = await repos.paymentMethods.findById(input.id);
      if (!m) throw errors.notFound('Forma de pagamento');
      const saved = await repos.paymentMethods.setActive(m.id, input.version, input.active, meta(ctx, at));
      if (!saved) throw errors.conflict('Esta forma de pagamento foi alterada por outra pessoa. Tente de novo.');
      await recordAudit(repos, ctx, at, {
        action: 'pagamentos.forma_editar',
        entity: 'payment_methods',
        entityId: m.id,
        summary: `${input.active ? 'Ativou' : 'Desativou'} a forma de pagamento "${m.name}".`,
      });
      return toMethodDTO(saved);
    });
  }

  async setMethodFees(ctx: ActorContext, input: ParsedInput<'paymentMethods.setFees'>) {
    requirePermission(ctx, 'configuracoes.editar');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const m = await repos.paymentMethods.findById(input.id);
      if (!m) throw errors.notFound('Forma de pagamento');
      const saved = await repos.paymentMethods.setFees(m.id, input.version, input.feeBp, input.settleDays, meta(ctx, at));
      if (!saved) throw errors.conflict('Esta forma de pagamento foi alterada por outra pessoa. Tente de novo.');
      await recordAudit(repos, ctx, at, {
        action: 'pagamentos.forma_taxa',
        entity: 'payment_methods',
        entityId: m.id,
        summary: `"${m.name}": taxa ${formatPercent(input.feeBp)} e ${input.settleDays} dia(s) útil(eis) para cair na conta (antes ${formatPercent(m.feeBp)} e ${m.settleDays} dia(s) útil(eis)). Vale para os próximos recebimentos.`,
      });
      return toMethodDTO(saved);
    });
  }

  // ---------------- Pagamentos ----------------

  async register(ctx: ActorContext, input: ParsedInput<'payments.register'>): Promise<PaymentDTO> {
    requirePermission(ctx, 'os.registrar_pagamento');
    const at = this.clock.now();
    const paidAt = input.paidAt ? new Date(input.paidAt) : at;
    if (paidAt.getTime() > at.getTime() + 5 * 60_000) throw errors.validation('A data do pagamento não pode ser no futuro.');
    return this.uow.run(async (repos) => {
      // Mesmo envio repetido (clique duplo, rede): devolve o pagamento já gravado.
      const same = await repos.payments.findByRequestId(input.requestId);
      if (same) {
        if (same.orderId !== input.orderId) throw errors.conflict('Identificador de pagamento já usado.');
        return toPaymentDTO(same);
      }
      const o = await this.order(repos, input.orderId);
      if (o.status === 'cancelada') throw errors.invalidState(`A OS nº ${o.number} está cancelada e não recebe pagamentos.`);
      await assertCashAllowsPayment(repos);
      const method = await repos.paymentMethods.findById(input.methodId);
      if (!method || !method.active) throw errors.invalidState('Forma de pagamento inativa ou inexistente.');
      const quote = await this.quoteOf(repos, o);
      const fin = financialSummary(quote.finalCents, (await repos.payments.listByOrder(o.id)).map(toPaymentDTO));
      const excessCents = Math.max(input.amountCents - fin.balanceCents, 0);
      if (excessCents > 0 && !input.confirmExcess) {
        throw new AppError(
          'CONFLICT',
          fin.balanceCents
            ? `O valor passa do saldo de ${formatMoney(fin.balanceCents)} em ${formatMoney(excessCents)}. Confirme para registrar a diferença como crédito/adiantamento do cliente.`
            : `Esta OS não tem saldo a receber. Confirme para registrar ${formatMoney(excessCents)} como crédito/adiantamento do cliente.`,
          { kind: 'excess', balanceCents: fin.balanceCents, excessCents },
        );
      }
      const saved = await repos.payments.insert(
        {
          id: newId(),
          orderId: o.id,
          customerId: o.customerId,
          receiptNumber: await repos.payments.nextReceiptNumber(),
          requestId: input.requestId,
          amountCents: input.amountCents,
          excessCents,
          paidAt,
          methodId: method.id,
          methodName: method.name,
          methodKind: method.kind,
          notes: input.notes,
          receivedByName: ctx.userName,
          // Taxa e prazo da forma de pagamento valem como estavam neste momento.
          feeCents: Math.round((input.amountCents * method.feeBp) / 10_000),
          // Prazo em dias úteis (cartão cai na conta no próximo dia útil, por exemplo).
          availableOn: addBusinessDays(localDay(paidAt), method.settleDays),
        },
        meta(ctx, at),
      );
      const text = `${formatMoney(saved.amountCents)} em ${method.name.toLowerCase()} (comprovante nº ${saved.receiptNumber})`;
      await this.event(
        repos,
        ctx,
        at,
        o.id,
        'pagamento',
        `Recebeu ${text}.${excessCents ? ` ${formatMoney(excessCents)} ficou como crédito do cliente.` : ''}${input.notes ? ` ${input.notes}` : ''}`,
      );
      await recordAudit(repos, ctx, at, {
        action: 'os.pagamento',
        entity: 'service_orders',
        entityId: o.id,
        summary: `OS nº ${o.number}: recebeu ${text}.`,
      });
      // Entra sozinho no caixa aberto; sem caixa aberto fica pendente para a próxima abertura.
      await cashOnPayment(repos, ctx, at, saved);
      return toPaymentDTO((await repos.payments.findById(saved.id))!);
    });
  }

  async reverse(ctx: ActorContext, input: ParsedInput<'payments.reverse'>): Promise<PaymentDTO> {
    requirePermission(ctx, 'os.estornar_pagamento');
    const at = this.clock.now();
    return this.uow.run(async (repos) => {
      const p = await repos.payments.findById(input.id);
      if (!p) throw errors.notFound('Pagamento');
      if (p.status === 'estornado') throw errors.invalidState('Este pagamento já foi estornado.');
      const o = await this.order(repos, p.orderId);
      const saved = await repos.payments.reverse(p.id, input.reason, ctx.userName, meta(ctx, at));
      if (!saved) throw errors.conflict('Este pagamento foi alterado por outra pessoa. Abra a OS de novo.');
      const text = `${formatMoney(p.amountCents)} em ${p.methodName.toLowerCase()} (comprovante nº ${p.receiptNumber})`;
      await this.event(repos, ctx, at, o.id, 'estorno', `Estornou ${text}. Justificativa: ${input.reason}`);
      await recordAudit(repos, ctx, at, {
        action: 'os.estorno',
        entity: 'service_orders',
        entityId: o.id,
        summary: `OS nº ${o.number}: estornou ${text}.`,
        details: { justificativa: input.reason },
      });
      await cashOnReversal(repos, ctx, at, saved);
      return toPaymentDTO(saved);
    });
  }

  // ---------------- Documentos ----------------

  private async header(o: OrderRecord) {
    const repos = this.uow.read;
    const c = await repos.customers.findById(o.customerId);
    const e = await repos.equipment.findById(o.equipmentId);
    if (!c || !e) throw errors.invalidState('Cliente ou equipamento desta OS não encontrado.');
    return { c, e };
  }

  private static readonly CSS = `<style>
    .rich p{margin:0 0 4px}
    .rich ul,.rich ol{margin:2px 0 4px 18px;padding:0}
    table.kv{border-collapse:collapse;width:100%}
    table.kv th{text-align:left;width:150px;color:#555;font-weight:600;padding:3px 6px;vertical-align:top}
    table.kv td{padding:3px 6px}
    .box{border:1px solid #ddd;border-radius:6px;padding:8px 10px;margin-top:8px}
    h3{margin:10px 0 4px;font-size:13px}
    table.items{border-collapse:collapse;width:100%;font-size:11px}
    table.items th,table.items td{border-bottom:1px solid #e5e5e5;padding:4px 6px;text-align:left;vertical-align:top}
    table.items th{color:#555;font-weight:600;background:#f6f6f6}
    table.items .n{text-align:right;white-space:nowrap}
    table.items .sub{color:#666;font-size:10px}
    table.totals{margin:8px 0 0 auto;border-collapse:collapse;font-size:12px}
    table.totals th{text-align:right;font-weight:400;color:#555;padding:2px 10px}
    table.totals td{text-align:right;padding:2px 6px;white-space:nowrap}
    table.totals tr.grand th,table.totals tr.grand td{font-weight:700;font-size:14px;color:#111;border-top:1px solid #ccc;padding-top:4px}
    .big{font-size:22px;font-weight:700;margin:6px 0}
    .stamp{display:inline-block;border:3px solid #DC2626;color:#DC2626;font-weight:700;font-size:20px;padding:4px 14px;transform:rotate(-4deg);margin:8px 0}
  </style>`;

  /** Orçamento em PDF, com a composição completa e a situação da aprovação. */
  async printQuote(ctx: ActorContext, orderId: string) {
    requirePermission(ctx, 'os.visualizar');
    const o = await this.order(this.uow.read, orderId);
    const { c, e } = await this.header(o);
    const items = (await this.uow.read.orderItems.listByOrder(o.id)).map(toItemDTO);
    if (!items.length) throw errors.invalidState('Lance os serviços e produtos antes de gerar o orçamento.');
    const q = toQuoteDTO(o, items);
    const money = (v: number) => escapeHtml(formatMoney(v));
    const table = (kind: 'servico' | 'produto', title: string) => {
      const list = items.filter((i) => i.kind === kind);
      if (!list.length) return '';
      return `<h3>${title}</h3><table class="items"><thead><tr><th>Descrição</th><th class="n">Qtd.</th><th class="n">Unitário</th><th class="n">Desconto</th><th class="n">Total</th></tr></thead><tbody>${list
        .map((i) => {
          const extra = [
            i.detail,
            i.usage ? PRODUCT_USAGES[i.usage] : null,
            i.warrantyDays ? `Garantia ${i.warrantyDays} dias` : null,
            i.notes,
          ]
            .filter(Boolean)
            .join(' · ');
          return `<tr><td>${escapeHtml(i.name)}${extra ? `<div class="sub">${escapeHtml(extra)}</div>` : ''}</td><td class="n">${i.quantity}</td><td class="n">${money(i.unitPriceCents)}</td><td class="n">${i.discountCents ? money(i.discountCents) : '—'}</td><td class="n">${money(i.totalCents)}</td></tr>`;
        })
        .join('')}</tbody></table>`;
    };
    const row = (label: string, v: number, neg = false) => (v ? `<tr><th>${label}</th><td>${neg ? '− ' : ''}${money(v)}</td></tr>` : '');
    const decision =
      q.status === 'aprovado' || q.status === 'recusado'
        ? `<div class="box"><strong>Orçamento ${q.status === 'aprovado' ? 'aprovado' : 'recusado'}</strong> por ${escapeHtml(q.customerName ?? '')} em ${escapeHtml(brDateTime.format(new Date(q.decidedAt!)))} (${escapeHtml(APPROVAL_CHANNELS[q.channel!])}).${q.note ? ` ${escapeHtml(q.note)}` : ''}</div>`
        : '';
    const bodyHtml = `${PaymentService.CSS}
      <table class="kv">
        <tr><th>OS</th><td>Nº ${o.number}</td></tr>
        <tr><th>Cliente</th><td>${escapeHtml(c.name)}${c.document ? ` · ${escapeHtml(formatDocument(c.document))}` : ''}</td></tr>
        <tr><th>Equipamento</th><td>${escapeHtml(equipmentLabel(e))}${e.serialNumber ? ` · Série ${escapeHtml(e.serialNumber)}` : ''}</td></tr>
        <tr><th>Defeito relatado</th><td>${escapeHtml(o.reportedDefect)}</td></tr>
      </table>
      <div class="box">${table('servico', 'Serviços')}${table('produto', 'Produtos e peças')}
        <table class="totals">
          ${row('Subtotal de serviços', q.servicesGrossCents)}
          ${row('Desconto nos serviços', q.servicesDiscountTotalCents, true)}
          ${row('Subtotal de produtos', q.productsGrossCents)}
          ${row('Desconto nos produtos', q.productsDiscountTotalCents, true)}
          ${row('Desconto geral', q.generalDiscountCents, true)}
          <tr class="grand"><th>Total final</th><td>${money(q.finalCents)}</td></tr>
        </table>
      </div>
      <div class="box rich">${richTextToHtml(q.paymentTerms ?? (await readText(this.uow.read.settings, 'formasPagamento')))}</div>
      ${decision}`;
    const issued = await this.documents.issue(ctx, {
      docType: 'orcamento',
      folder: 'Orcamentos',
      fileName: `Orcamento-OS-${o.number}-${firstNameForFile(c.name)}`,
      title: 'Orçamento',
      subtitle: `OS nº ${o.number}`,
      bodyHtml,
      technicianName: ctx.userName,
      customerName: c.name,
      entity: 'service_orders',
      entityId: o.id,
    });
    await this.uow.run((repos) =>
      this.event(repos, ctx, this.clock.now(), o.id, 'orcamento', `Emitiu o PDF do orçamento (${formatMoney(q.finalCents)}).`),
    );
    return issued;
  }

  /** Comprovante de pagamento em PDF. Pagamento estornado sai marcado como ESTORNADO. */
  async receipt(ctx: ActorContext, paymentId: string) {
    requirePermission(ctx, 'os.visualizar');
    const repos = this.uow.read;
    const p = await repos.payments.findById(paymentId);
    if (!p) throw errors.notFound('Pagamento');
    const o = await this.order(repos, p.orderId);
    const { c, e } = await this.header(o);
    const q = await this.quoteOf(repos, o);
    const all = (await repos.payments.listByOrder(o.id)).map(toPaymentDTO);
    const fin = financialSummary(q.finalCents, all);
    const money = (v: number) => escapeHtml(formatMoney(v));
    const bodyHtml = `${PaymentService.CSS}
      ${p.status === 'estornado' ? `<div class="stamp">ESTORNADO</div><p>Estornado em ${escapeHtml(brDateTime.format(p.reversedAt!))}${p.reversedByName ? ` por ${escapeHtml(p.reversedByName)}` : ''}. Justificativa: ${escapeHtml(p.reverseReason ?? '')}</p>` : ''}
      <p>Recebemos de <strong>${escapeHtml(c.name)}</strong>${c.document ? ` (${escapeHtml(formatDocument(c.document))})` : ''} o valor de:</p>
      <div class="big">${money(p.amountCents)}</div>
      <table class="kv">
        <tr><th>Forma de pagamento</th><td>${escapeHtml(p.methodName)}</td></tr>
        <tr><th>Data</th><td>${escapeHtml(brDateTime.format(p.paidAt))}</td></tr>
        <tr><th>Referente a</th><td>OS nº ${o.number} · ${escapeHtml(equipmentLabel(e))}</td></tr>
        ${p.notes ? `<tr><th>Observação</th><td>${escapeHtml(p.notes)}</td></tr>` : ''}
        ${p.receivedByName ? `<tr><th>Recebido por</th><td>${escapeHtml(p.receivedByName)}</td></tr>` : ''}
        ${p.excessCents ? `<tr><th>Crédito do cliente</th><td>${money(p.excessCents)} (valor acima do saldo da OS)</td></tr>` : ''}
      </table>
      <div class="box"><h3>Situação da OS na emissão deste comprovante</h3>
        <table class="kv">
          <tr><th>Total da OS</th><td>${money(fin.totalCents)}</td></tr>
          <tr><th>Total pago</th><td>${money(fin.paidCents)}</td></tr>
          <tr><th>Saldo restante</th><td>${money(fin.balanceCents)}</td></tr>
          <tr><th>Situação</th><td>${escapeHtml(FINANCIAL_STATUSES[fin.status])}</td></tr>
        </table>
      </div>`;
    const issued = await this.documents.issue(ctx, {
      docType: 'recibo',
      folder: 'Comprovantes',
      fileName: `Recibo-${p.receiptNumber}-OS-${o.number}-${firstNameForFile(c.name)}`,
      title: 'Comprovante de pagamento',
      subtitle: `Nº ${p.receiptNumber}`,
      bodyHtml,
      technicianName: p.receivedByName,
      customerName: c.name,
      entity: 'payments',
      entityId: p.id,
    });
    return issued;
  }
}
