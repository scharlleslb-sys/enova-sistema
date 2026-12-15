import {
  addDays,
  categoryLabel,
  EQUIPMENT_TYPES,
  EXPENSE_CATEGORIES,
  formatDay,
  formatMoney,
  INCOME_CATEGORIES,
  localDay,
  localDayStart,
  OS_STATUSES,
  PAYMENT_KINDS,
  REPORTS,
  TECH_REPORT_STATUSES,
  WARRANTY_STATUSES,
  type LedgerEntryDTO,
  type ReportCell,
  type ReportColumn,
  type ReportFilter,
  type ReportKind,
  type ReportOptionsDTO,
  type ReportResultDTO,
  type WarrantyStatus,
} from '@enova/contracts';
import { escapeHtml } from '@enova/documents';
import type { ActorContext } from './context';
import { newId, type Clock } from './ids';
import type { FileStorage, ReportRange, ReportRow, Repositories, UnitOfWork } from './ports';
import { requirePermission } from './authorization';
import { recordAudit } from './audit';
import type { DocumentService } from './documents';
import { concludedOrdersCost, financeOverview, ledgerBetween } from './finance';
import { toItemDTO } from './catalog';
import { toQuoteDTO } from './payments';
import { warrantyStatus } from './aftersales';

/*
 * Etapa 10: relatórios gerenciais. Uma única tabela (colunas + linhas + totais) serve à tela, ao PDF e à planilha.
 */

const brDateTime = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });
const OS_LABEL: Record<string, string> = Object.fromEntries(OS_STATUSES.map((s) => [s.key, s.label]));
const LEDGER_TYPE = { receita: 'Receita', despesa: 'Despesa', retirada: 'Retirada' } as const;
const PAYMENT_STATUS: Record<string, string> = { valido: 'Válido', estornado: 'Estornado' };

const n = (v: ReportCell | undefined) => Number(v ?? 0);
const s = (v: ReportCell | undefined) => (v == null ? '' : String(v));
const eq = (r: ReportRow) =>
  [EQUIPMENT_TYPES[s(r.eqType) as keyof typeof EQUIPMENT_TYPES] ?? s(r.eqType), s(r.brand), s(r.model)].filter(Boolean).join(' ');

/** Texto de uma célula para o PDF e para a planilha. */
export function formatCell(col: ReportColumn, v: ReportCell | undefined, csv = false): string {
  if (v == null || v === '') return '';
  switch (col.type) {
    case 'money':
      return csv ? (Number(v) / 100).toFixed(2).replace('.', ',') : formatMoney(Number(v));
    case 'int':
      return String(v);
    case 'datetime':
      return brDateTime.format(new Date(String(v)));
    case 'day':
      return formatDay(String(v));
    default:
      return String(v);
  }
}

export class ReportsService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly clock: Clock,
    private readonly files: FileStorage,
    private readonly documents: DocumentService,
  ) {}

  private check(ctx: ActorContext, kind: ReportKind) {
    requirePermission(ctx, REPORTS[kind].group === 'financeiro' ? 'relatorios.financeiros' : 'relatorios.operacionais');
  }

  async options(ctx: ActorContext): Promise<ReportOptionsDTO> {
    requirePermission(ctx, 'relatorios.operacionais');
    const q = this.uow.read.reports;
    const opts = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }));
    const list = (xs: string[]) => xs.map((x) => ({ value: x, label: x }));
    const income = { os: categoryLabel('os'), ...INCOME_CATEGORIES, entrada_avulsa: categoryLabel('entrada_avulsa') };
    const expense = { ...EXPENSE_CATEGORIES, compra_os: categoryLabel('compra_os'), outro: categoryLabel('outro') };
    const products = list(await q.productCategories());
    return {
      users: await q.users(),
      categories: {
        financeiro: opts({ ...income, ...expense, retirada: categoryLabel('retirada') }),
        despesas: opts(expense),
        servicos: list(await q.serviceCategories()),
        produtos: products,
        estoque: products,
      },
    };
  }

  async run(ctx: ActorContext, f: ReportFilter): Promise<ReportResultDTO> {
    this.check(ctx, f.kind);
    const repos = this.uow.read;
    const def = REPORTS[f.kind];
    const range: ReportRange = {
      from: localDayStart(f.from).toISOString(),
      to: localDayStart(addDays(f.to, 1)).toISOString(),
      fromDay: f.from,
      toDay: f.to,
      customerId: f.customerId,
      userId: f.userId,
      status: f.status,
      methodKind: f.methodKind,
      category: f.category,
      dateBy: f.dateBy,
    };
    const built = await this.build(repos, f, range);
    const summary = built.summary;
    const rows: ReportRow[] = built.rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v ?? null])));
    const columns = [...def.columns] as ReportColumn[];
    const totalCols = columns.filter((c) => c.total);
    const totals =
      totalCols.length && rows.length ? Object.fromEntries(totalCols.map((c) => [c.key, rows.reduce((t, r) => t + n(r[c.key]), 0)])) : null;
    return { kind: f.kind, title: def.title, subtitle: await this.subtitle(repos, f), columns, rows, totals, summary };
  }

  private async subtitle(repos: Repositories, f: ReportFilter) {
    const parts = [`Período: ${formatDay(f.from)} a ${formatDay(f.to)}`];
    if (f.customerId) parts.push(`Cliente: ${(await repos.customers.findById(f.customerId))?.name ?? '?'}`);
    if (f.userId) parts.push(`Funcionário: ${(await repos.reports.users()).find((u) => u.id === f.userId)?.name ?? '?'}`);
    if (f.status) {
      const label =
        f.kind === 'os'
          ? OS_LABEL[f.status]
          : f.kind === 'garantias'
            ? WARRANTY_STATUSES[f.status as WarrantyStatus]
            : TECH_REPORT_STATUSES[f.status as keyof typeof TECH_REPORT_STATUSES];
      parts.push(`Situação: ${label ?? f.status}`);
    }
    if (f.methodKind) parts.push(`Forma: ${PAYMENT_KINDS[f.methodKind as keyof typeof PAYMENT_KINDS] ?? f.methodKind}`);
    if (f.category) parts.push(`Categoria: ${categoryLabel(f.category)}`);
    if (f.kind === 'os') parts.push(f.dateBy === 'saida' ? 'Pela data de saída' : 'Pela data de entrada');
    return parts.join(' · ');
  }

  private async ledger(repos: Repositories, f: ReportFilter, r: ReportRange): Promise<LedgerEntryDTO[]> {
    return (await ledgerBetween(repos, new Date(r.from), new Date(r.to))).filter(
      (e) => (!f.methodKind || e.methodKind === f.methodKind) && (!f.category || e.category === f.category),
    );
  }

  private async build(
    repos: Repositories,
    f: ReportFilter,
    r: ReportRange,
  ): Promise<{ rows: Record<string, ReportCell | undefined>[]; summary: ReportResultDTO['summary'] }> {
    const q = repos.reports;
    switch (f.kind) {
      case 'entradas': {
        const start = new Date(r.from);
        const end = new Date(r.to);
        const ledger = await ledgerBetween(repos, start, end);
        const rows: Record<string, ReportCell | undefined>[] = [];
        for (const e of ledger) {
          if (e.type === 'receita') {
            rows.push({
              at: e.at,
              type: 'Entrada',
              description: [e.originLabel, e.description].filter(Boolean).join(' · '),
              category: e.categoryLabel,
              method: e.methodName,
              income: e.amountCents,
            });
            if (e.feeCents)
              rows.push({
                at: e.at,
                type: 'Saída',
                description: `Taxa do cartão · ${e.originLabel}`,
                category: 'Taxas de cartão',
                method: e.methodName,
                outgo: e.feeCents,
              });
          } else if (e.type === 'despesa' && e.category !== 'compra')
            rows.push({
              at: e.at,
              type: 'Saída',
              description: [e.originLabel, e.description].filter(Boolean).join(' · '),
              category: e.categoryLabel,
              method: e.methodName,
              outgo: e.amountCents,
            });
        }
        for (const c of await concludedOrdersCost(repos, start, end))
          if (c.partsCostCents)
            rows.push({
              at: c.order.concludedAt!.toISOString(),
              type: 'Saída',
              description: `Custo das peças usadas · OS nº ${c.order.number}`,
              category: 'Custo das peças',
              method: '',
              outgo: c.partsCostCents,
            });
        rows.sort((x, y) => s(x.at).localeCompare(s(y.at)));
        const o = await financeOverview(repos, f.from, f.to, this.clock.now());
        const out = o.feesCents + o.partsCostCents + o.expensesCents;
        const summary = [
          { label: 'Total bruto (tudo que entrou)', value: formatMoney(o.receivedCents) },
          { label: 'Total de saídas', value: formatMoney(out) },
          { label: 'Total líquido (fechamento)', value: formatMoney(o.resultCents) },
          { label: 'Taxas de cartão', value: formatMoney(o.feesCents) },
          { label: 'Custo das peças usadas nas OS finalizadas', value: formatMoney(o.partsCostCents) },
          { label: 'Despesas', value: formatMoney(o.expensesCents) },
        ];
        if (o.purchasesPaidCents)
          summary.push({ label: 'Compras de peças pagas (viram estoque, fora do líquido)', value: formatMoney(o.purchasesPaidCents) });
        if (o.withdrawalsCents) summary.push({ label: 'Retiradas do dono (fora do líquido)', value: formatMoney(o.withdrawalsCents) });
        return { rows, summary };
      }
      case 'financeiro': {
        const rows = (await this.ledger(repos, f, r)).map((e) => ({
          at: e.at,
          type: LEDGER_TYPE[e.type],
          origin: e.originLabel,
          description: e.description,
          category: e.categoryLabel,
          method: e.methodName,
          income: e.type === 'receita' ? e.amountCents : null,
          outgo: e.type === 'receita' ? null : e.amountCents,
        }));
        const inc = rows.reduce((t, x) => t + n(x.income), 0);
        const out = rows.reduce((t, x) => t + n(x.outgo), 0);
        return {
          rows,
          summary: [
            { label: 'Entradas', value: formatMoney(inc) },
            { label: 'Saídas', value: formatMoney(out) },
            { label: 'Saldo', value: formatMoney(inc - out) },
          ],
        };
      }
      case 'despesas': {
        const rows = (await this.ledger(repos, f, r))
          .filter((e) => e.type === 'despesa')
          .map((e) => ({
            at: e.at,
            origin: e.originLabel,
            description: e.description,
            category: e.categoryLabel,
            method: e.methodName,
            amount: e.amountCents,
          }));
        const purchases = rows.filter((x) => x.category === categoryLabel('compra')).reduce((t, x) => t + x.amount, 0);
        const total = rows.reduce((t, x) => t + x.amount, 0);
        return {
          rows,
          summary: [
            { label: 'Despesas (sem compras de peças)', value: formatMoney(total - purchases) },
            { label: 'Compras de peças (viram estoque)', value: formatMoney(purchases) },
          ],
        };
      }
      case 'pagamentos': {
        const rows = (await q.payments(r)).map((p) => ({
          at: p.paidAt,
          receipt: p.receipt,
          order: p.orderNumber,
          customer: p.customer,
          method: p.method,
          amount: p.status === 'valido' ? n(p.amount) : 0,
          fee: p.status === 'valido' ? n(p.fee) : 0,
          user: p.userName,
          status: p.status === 'valido' ? PAYMENT_STATUS.valido! : `${PAYMENT_STATUS.estornado} (${formatMoney(n(p.amount))})`,
        }));
        return { rows, summary: [] };
      }
      case 'caixa': {
        const rows = (await q.cashSessions(r)).map((c) => ({
          number: c.number,
          openedAt: c.openedAt,
          closedAt: c.closedAt,
          user: c.userName,
          opening: c.opening,
          in: c.cin,
          out: c.cout,
          expected: c.expected,
          counted: c.counted,
          difference: c.difference,
        }));
        return { rows, summary: [] };
      }
      case 'os': {
        const rows: Record<string, ReportCell | undefined>[] = [];
        for (const o of await q.orders(r)) {
          const rec = await repos.orders.findById(s(o.id));
          const total = rec ? toQuoteDTO(rec, (await repos.orderItems.listByOrder(rec.id)).map(toItemDTO)).finalCents : 0;
          const cancelled = o.status === 'cancelada' || o.status === 'recusada';
          rows.push({
            number: o.number,
            enteredAt: o.enteredAt,
            leftAt: o.leftAt,
            customer: o.customer,
            equipment: eq(o),
            status: OS_LABEL[s(o.status)] ?? s(o.status),
            user: o.userName,
            total: cancelled ? 0 : total,
            paid: n(o.paid),
            balance: cancelled ? 0 : Math.max(total - n(o.paid), 0),
          });
        }
        return { rows, summary: [{ label: 'Quantidade de OS', value: String(rows.length) }] };
      }
      case 'clientes':
        return {
          rows: (await q.customers(r)).map((c) => ({
            name: c.name,
            document: c.document,
            phone: c.phone,
            city: [s(c.city), s(c.state)].filter(Boolean).join('/'),
            createdAt: c.createdAt,
            orders: n(c.orders),
            paid: n(c.paid),
          })),
          summary: [],
        };
      case 'equipamentos':
        return {
          rows: (await q.equipment(r)).map((e) => ({
            type: EQUIPMENT_TYPES[s(e.type) as keyof typeof EQUIPMENT_TYPES] ?? s(e.type),
            model: [s(e.brand), s(e.model)].filter(Boolean).join(' '),
            serial: [s(e.serial), s(e.tag)].filter(Boolean).join(' / '),
            customer: e.customer,
            orders: n(e.orders),
            lastAt: e.lastAt,
          })),
          summary: [],
        };
      case 'servicos':
        return {
          rows: (await q.items(r, 'servico')).map((i) => ({
            name: i.name,
            category: i.category,
            quantity: n(i.quantity),
            orders: n(i.orders),
            total: n(i.total),
          })),
          summary: [],
        };
      case 'produtos': {
        const rows = (await q.items(r, 'produto')).map((i) => ({
          name: i.name,
          category: i.category,
          quantity: n(i.quantity),
          total: n(i.total),
          cost: n(i.cost),
          profit: n(i.total) - n(i.cost),
        }));
        return { rows, summary: [] };
      }
      case 'estoque': {
        const rows = (await q.stock(r)).map((p) => ({
          name: p.name,
          category: p.category,
          in: n(p.qin),
          out: n(p.qout),
          stock: n(p.stock),
          min: n(p.min),
          cost: n(p.cost),
          value: Math.max(n(p.stock), 0) * n(p.cost),
          situation: n(p.stock) <= 0 ? 'Sem estoque' : n(p.stock) < n(p.min) ? 'Abaixo do mínimo' : 'Normal',
        }));
        return {
          rows,
          summary: [
            { label: 'Produtos abaixo do mínimo ou sem estoque', value: String(rows.filter((x) => x.situation !== 'Normal').length) },
          ],
        };
      }
      case 'garantias': {
        const today = localDay(this.clock.now());
        const rows = (await q.warranties(r))
          .map((w) => ({ w, st: warrantyStatus({ state: s(w.state) as 'ativa', endDate: s(w.end) }, today) }))
          .filter(({ st }) => !f.status || st === f.status)
          .map(({ w, st }) => ({
            number: w.number,
            customer: w.customer,
            description: w.description,
            start: w.start,
            end: w.end,
            status: WARRANTY_STATUSES[st],
            claims: n(w.claims),
            order: w.orderNumber,
          }));
        return { rows, summary: [] };
      }
      case 'laudos':
        return {
          rows: (await q.techReports(r)).map((t) => ({
            number: t.number,
            createdAt: t.createdAt,
            customer: t.customer,
            equipment: eq(t),
            order: t.orderNumber,
            technician: t.technician,
            status: TECH_REPORT_STATUSES[s(t.status) as keyof typeof TECH_REPORT_STATUSES] ?? s(t.status),
          })),
          summary: [],
        };
      case 'produtividade':
        return {
          rows: (await q.productivity(r))
            .map((u) => ({
              user: u.name,
              opened: n(u.opened),
              concluded: n(u.concluded),
              delivered: n(u.delivered),
              reports: n(u.reports),
              payments: n(u.payments),
              received: n(u.received),
            }))
            .filter((u) => f.userId || u.opened + u.concluded + u.delivered + u.reports + u.payments > 0),
          summary: [],
        };
    }
  }

  async pdf(ctx: ActorContext, f: ReportFilter) {
    const rep = await this.run(ctx, f);
    const cols = rep.columns;
    const right = (c: ReportColumn) => (c.type === 'money' || c.type === 'int' ? ' class="n"' : '');
    const bodyHtml = `<style>
        table.items{border-collapse:collapse;width:100%;font-size:${cols.length > 7 ? '9px' : '10.5px'}}
        table.items th,table.items td{border-bottom:1px solid #e5e5e5;padding:3px 4px;text-align:left;vertical-align:top}
        table.items th{color:#555;font-weight:600;background:#f6f6f6}
        table.items .n{text-align:right;white-space:nowrap}
        table.items tfoot td{font-weight:700;border-top:1px solid #999}
        .sum{display:flex;flex-wrap:wrap;gap:8px 24px;margin:6px 0 10px}
        .sum div{border:1px solid #ddd;border-radius:6px;padding:6px 10px}
        .sum span{display:block;color:#555;font-size:10px}
        .sum strong{font-size:13px}
        .note{color:#555;font-size:11px}
      </style>
      <p>${escapeHtml(rep.subtitle)}</p>
      ${rep.summary.length ? `<div class="sum">${rep.summary.map((x) => `<div><span>${escapeHtml(x.label)}</span><strong>${escapeHtml(x.value)}</strong></div>`).join('')}</div>` : ''}
      ${
        rep.rows.length
          ? `<table class="items"><thead><tr>${cols.map((c) => `<th${right(c)}>${escapeHtml(c.label)}</th>`).join('')}</tr></thead><tbody>${rep.rows
              .map((row) => `<tr>${cols.map((c) => `<td${right(c)}>${escapeHtml(formatCell(c, row[c.key]))}</td>`).join('')}</tr>`)
              .join('')}</tbody>${
              rep.totals
                ? `<tfoot><tr>${cols
                    .map(
                      (c, i) =>
                        `<td${right(c)}>${i === 0 ? `Totais (${rep.rows.length})` : c.total ? escapeHtml(formatCell(c, rep.totals![c.key] ?? 0)) : ''}</td>`,
                    )
                    .join('')}</tr></tfoot>`
                : ''
            }</table>`
          : '<p class="note">Nenhum registro encontrado com esses filtros.</p>'
      }`;
    return this.documents.issue(ctx, {
      docType: `relatorio-${f.kind}`,
      folder: 'Relatorios',
      title: rep.title,
      subtitle: `${formatDay(f.from)} a ${formatDay(f.to)}`,
      bodyHtml,
      technicianName: ctx.userName,
      internal: true,
      entity: 'report',
      entityId: `${f.kind}_${f.from}_${f.to}`,
    });
  }

  /** Planilha CSV (separador ";" e vírgula decimal, abre direto no Excel em português). */
  async csv(ctx: ActorContext, f: ReportFilter) {
    const rep = await this.run(ctx, f);
    const esc = (v: string) => (/[";\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const lines = [rep.columns.map((c) => esc(c.label)).join(';')];
    for (const row of rep.rows) lines.push(rep.columns.map((c) => esc(formatCell(c, row[c.key], true))).join(';'));
    if (rep.totals)
      lines.push(rep.columns.map((c, i) => (i === 0 ? 'Totais' : c.total ? formatCell(c, rep.totals![c.key] ?? 0, true) : '')).join(';'));
    const at = this.clock.now();
    const relativePath = `Relatorios/${at.getUTCFullYear()}/relatorio-${f.kind}-${f.from}_${f.to}-${newId().slice(-8)}.csv`;
    await this.files.writeFile(relativePath, new TextEncoder().encode('﻿' + lines.join('\r\n') + '\r\n'));
    await this.uow.run((repos) =>
      recordAudit(repos, ctx, at, {
        action: 'relatorio.exportar',
        entity: 'report',
        entityId: f.kind,
        summary: `Exportou a planilha "${rep.title}" (${formatDay(f.from)} a ${formatDay(f.to)}).`,
      }),
    );
    return { relativePath };
  }
}
