import { addDays, cashSummary, formatMoney, localDay, WARRANTY_ALERT_DAYS, OS_STATUS_KEYS, type DashboardAlertDTO, type DashboardSummaryDTO } from '@enova/contracts';
import type { ActorContext } from './context';
import type { Clock } from './ids';
import type { UnitOfWork } from './ports';
import { can } from './authorization';
import { cashForecast } from './cash';
import { financeOverview } from './finance';

export interface DashboardSources {
  /** Data do último backup verificado, se houver. */
  lastVerifiedBackupAt(): Promise<Date | null>;
}

/**
 * Painel inicial. Mostra somente indicadores com dados reais.
 * Os grupos de OS, financeiro, garantias e estoque são ligados quando os módulos existirem.
 */
export const DASHBOARD_SECTIONS = [
  { key: 'os_status', available: true },
  { key: 'financeiro', available: true },
  { key: 'operacional', available: true },
  { key: 'alertas', available: true },
] as const;

/** Dias sem mudança de status para considerar a OS parada. */
export const STALE_DAYS = 7;

/**
 * Início do dia e do mês no horário de Brasília (UTC−3; o Brasil não usa horário de verão desde 2019).
 * Devolve os instantes em UTC.
 */
export function localBounds(now: Date) {
  const OFFSET = 3 * 3_600_000;
  const local = new Date(now.getTime() - OFFSET);
  const dayStart = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) + OFFSET);
  const monthStart = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) + OFFSET);
  return { dayStart, monthStart };
}

export class DashboardService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly clock: Clock,
    private readonly sources: DashboardSources,
  ) {}

  async summary(ctx: ActorContext): Promise<DashboardSummaryDTO> {
    const now = this.clock.now();
    const alerts: DashboardAlertDTO[] = [];

    if (can(ctx, 'configuracoes.visualizar')) {
      const company = await this.uow.read.company.getCurrent();
      if (!company) {
        alerts.push({
          level: 'warning',
          title: 'Dados da Empresa não cadastrados',
          message: 'Cadastre os dados e a logo da Enova. Eles aparecem em todos os documentos.',
          to: '/configuracoes/empresa',
        });
      } else if (!(await this.uow.read.company.activeAssets()).some((a) => a.kind === 'logo')) {
        alerts.push({
          level: 'info',
          title: 'Logo não cadastrada',
          message: 'Insira a logo original para usar nos documentos e na tela.',
          to: '/configuracoes/empresa',
        });
      }
    }

    if (can(ctx, 'backup.executar')) {
      const last = await this.sources.lastVerifiedBackupAt();
      if (!last) {
        alerts.push({
          level: 'critical',
          title: 'Nenhum backup feito',
          message: 'Faça o primeiro backup e guarde uma cópia fora do computador.',
          to: '/configuracoes/backup',
        });
      } else {
        const days = Math.floor((now.getTime() - last.getTime()) / 86_400_000);
        if (days >= 3) {
          alerts.push({
            level: 'warning',
            title: `Último backup há ${days} dias`,
            message: 'Faça um backup novo para não arriscar perder dados.',
            to: '/configuracoes/backup',
          });
        }
      }
    }

    if (can(ctx, 'usuarios.visualizar')) {
      const pending = (await this.uow.read.users.list({ includeBlocked: false })).filter(
        (u) => u.mustChangePassword && u.id !== ctx.userId,
      );
      if (pending.length) {
        alerts.push({
          level: 'info',
          title: `${pending.length} usuário(s) ainda com senha provisória`,
          message: pending.map((u) => u.name).join(', '),
          to: '/usuarios',
        });
      }
    }

    let os: DashboardSummaryDTO['os'] = null;
    if (can(ctx, 'os.visualizar')) {
      const counts = await this.uow.read.orders.countByStatus();
      const byStatus = Object.fromEntries(OS_STATUS_KEYS.map((k) => [k, counts[k] ?? 0])) as Record<
        (typeof OS_STATUS_KEYS)[number],
        number
      >;
      const { dayStart, monthStart } = localBounds(now);
      const st = await this.uow.read.orders.stats({ dayStart, monthStart, staleBefore: new Date(now.getTime() - STALE_DAYS * 86_400_000) });
      os = {
        byStatus,
        enteredToday: st.enteredToday,
        concludedMonth: st.concludedMonth,
        deliveredMonth: st.deliveredMonth,
        avgConclusionHours: st.avgConclusionHours,
      };
      if (st.staleOpen)
        alerts.push({
          level: 'warning',
          title: `${st.staleOpen} OS parada(s) há ${STALE_DAYS} dias ou mais`,
          message: 'Sem mudança de status há vários dias. Confira o andamento.',
          to: '/os?parada=1',
        });
      if (byStatus.aguardando_aprovacao)
        alerts.push({
          level: 'info',
          title: `${byStatus.aguardando_aprovacao} orçamento(s) aguardando aprovação`,
          message: 'Entre em contato com os clientes para aprovar ou recusar.',
          to: '/os?status=aguardando_aprovacao',
        });
      const ready = byStatus.pronta_para_retirada + byStatus.cliente_avisado;
      if (ready)
        alerts.push({
          level: 'info',
          title: `${ready} equipamento(s) pronto(s) aguardando retirada`,
          message: 'Clientes avisados ou equipamentos prontos para retirar.',
          to: '/os?status=cliente_avisado,pronta_para_retirada',
        });
    }

    if (can(ctx, 'produtos.visualizar')) {
      const low = await this.uow.read.products.countLowStock();
      if (low)
        alerts.push({
          level: 'warning',
          title: `${low} produto(s) no estoque mínimo ou abaixo`,
          message: 'Confira e providencie a reposição.',
          to: '/produtos?baixo=1',
        });
      const negative = await this.uow.read.products.countNegativeStock();
      if (negative)
        alerts.push({
          level: 'critical',
          title: `${negative} produto(s) com estoque negativo`,
          message: 'Saíram mais peças do que havia. Confira o estoque e registre a entrada ou o ajuste.',
          to: '/estoque?filtro=negativo',
        });
    }

    let cash: DashboardSummaryDTO['cash'] = null;
    if (can(ctx, 'caixa.visualizar')) {
      const open = await this.uow.read.cashSessions.findOpen();
      const pending = await this.uow.read.payments.listWithoutCash();
      const forecast = await cashForecast(this.uow.read);
      const sum = open ? cashSummary(open.openingCashCents, await this.uow.read.cashMovements.listBySession(open.id)) : null;
      cash = {
        openNumber: open?.number ?? null,
        openedAt: open?.openedAt.toISOString() ?? null,
        openedByName: open?.openedByName ?? null,
        balanceCents: sum?.balanceCents ?? 0,
        forecastCents: forecast.totalCents,
        forecastCount: forecast.items.length,
        expectedCashCents: sum?.expectedCashCents ?? 0,
        inCents: sum?.inCents ?? 0,
        outCents: sum?.outCents ?? 0,
        nonCashNetCents: sum?.nonCashNetCents ?? 0,
        pendingCount: pending.length,
        pendingTotalCents: pending.reduce((a, p) => a + p.amountCents, 0),
      };
      if (pending.length)
        alerts.push({
          level: 'warning',
          title: `${pending.length} pagamento(s) recebido(s) com o caixa fechado`,
          message: `${formatMoney(cash.pendingTotalCents)} entram no caixa quando ele for aberto.`,
          to: '/caixa',
        });
      if (open && open.openedAt.getTime() < localBounds(now).dayStart.getTime())
        alerts.push({
          level: 'warning',
          title: `Caixa nº ${open.number} aberto desde ${new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeZone: 'America/Sao_Paulo' }).format(open.openedAt)}`,
          message: 'Confira o dinheiro e feche o caixa do dia anterior.',
          to: '/caixa',
        });
    }

    if (can(ctx, 'garantias.visualizar')) {
      const day = localDay(now);
      const expiring = await this.uow.read.warranties.countExpiring(day, addDays(day, WARRANTY_ALERT_DAYS));
      if (expiring)
        alerts.push({
          level: 'info',
          title: `${expiring} garantia(s) vencendo nos próximos ${WARRANTY_ALERT_DAYS} dias`,
          message: 'Confira se há algo pendente com esses clientes.',
          to: '/garantias?situacao=vencendo',
        });
      const claims = await this.uow.read.warranties.countOpenClaims();
      if (claims)
        alerts.push({
          level: 'warning',
          title: `${claims} solicitação(ões) de garantia em análise`,
          message: 'Registre a análise e o parecer técnico.',
          to: '/garantias?situacao=em_analise',
        });
    }

    let finance: DashboardSummaryDTO['finance'] = null;
    if (can(ctx, 'financeiro.visualizar')) {
      const day = localDay(now);
      const month = await financeOverview(this.uow.read, `${day.slice(0, 7)}-01`, day, now);
      const today = await financeOverview(this.uow.read, day, day, now);
      const p = month.pending;
      finance = {
        receivedTodayCents: today.receivedCents,
        receivedMonthCents: month.receivedCents,
        receivedNetMonthCents: month.receivedNetCents,
        expensesMonthCents: month.expensesCents,
        partsCostMonthCents: month.partsCostCents,
        resultMonthCents: month.resultCents,
        billingMonthCents: month.billing.totalCents,
        servicesMonthCents: month.billing.servicesCents,
        productsMonthCents: month.billing.productsCents,
        ordersMonth: month.billing.orders,
        receivableCents: p.ordersCents + p.receivableCents,
        payableCents: p.payableCents,
        overduePayableCount: p.overduePayableCount,
        toSettleNetCents: month.toSettle.totalNetCents,
      };
      if (p.overduePayableCount)
        alerts.push({
          level: 'critical',
          title: `${p.overduePayableCount} conta(s) a pagar vencida(s)`,
          message: `${formatMoney(p.overduePayableCents)} em atraso. Confira e registre o pagamento.`,
          to: '/financeiro?aba=contas',
        });
      if (p.overdueReceivableCount)
        alerts.push({
          level: 'warning',
          title: `${p.overdueReceivableCount} conta(s) a receber vencida(s)`,
          message: `${formatMoney(p.overdueReceivableCents)} ainda não recebidos. Cobre os clientes.`,
          to: '/financeiro?aba=contas',
        });
    }

    return { generatedAt: now.toISOString(), alerts, sections: DASHBOARD_SECTIONS.map((s) => ({ ...s })), os, cash, finance };
  }
}
