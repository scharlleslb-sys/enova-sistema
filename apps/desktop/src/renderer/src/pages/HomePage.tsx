import { Alert, Badge, Button, Card, Group, Loader, SimpleGrid, Stack, Text, Title, UnstyledButton } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import {
  IconAlertTriangle,
  IconChevronRight,
  IconCircleCheck,
  IconClipboardList,
  IconCashRegister,
  IconReportMoney,
  IconPlus,
  IconDatabase,
  IconInfoCircle,
  IconShieldCheck,
  IconUser,
} from '@tabler/icons-react';
import { useNavigate } from 'react-router-dom';
import { formatMoney, OS_STATUSES, type DashboardAlertDTO, type DashboardSummaryDTO } from '@enova/contracts';
import { call } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useSession } from '../lib/session';
import { PageHeader } from '../components/PageHeader';

const ALERT_STYLE: Record<DashboardAlertDTO['level'], { color: string; icon: typeof IconInfoCircle }> = {
  critical: { color: 'red', icon: IconAlertTriangle },
  warning: { color: 'orange', icon: IconAlertTriangle },
  info: { color: 'blue', icon: IconInfoCircle },
};

function formatHours(h: number | null): string {
  if (h === null) return '—';
  if (h < 24) return `${Math.round(h)} h`;
  const d = h / 24;
  return `${d.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} dia(s)`;
}

/** Cartões coloridos por status (cores oficiais) e indicadores operacionais das OS. */
function OrdersOverview({ os }: { os: NonNullable<DashboardSummaryDTO['os']> }) {
  const navigate = useNavigate();
  const indicators = [
    { label: 'OS recebidas hoje', value: String(os.enteredToday) },
    { label: 'Concluídas no mês', value: String(os.concludedMonth) },
    { label: 'Entregues no mês', value: String(os.deliveredMonth) },
    { label: 'Tempo médio até concluir (mês)', value: formatHours(os.avgConclusionHours) },
  ];
  return (
    <Card mb="lg">
      <Group gap="xs" mb="sm">
        <IconClipboardList size={20} />
        <Title order={5}>Ordens de serviço por status</Title>
      </Group>
      <SimpleGrid cols={{ base: 2, sm: 3, lg: 4, xl: 6 }} spacing="sm" mb="md">
        {OS_STATUSES.map((s) => (
          <UnstyledButton
            key={s.key}
            onClick={() => navigate(`/os?status=${s.key}`)}
            aria-label={`${s.label}: ${os.byStatus[s.key]}`}
            style={{ borderRadius: 8, borderLeft: `6px solid ${s.color}`, background: 'var(--mantine-color-gray-0)', padding: '10px 12px' }}
          >
            <Text size="xs" c="dimmed" lineClamp={1}>
              {s.label}
            </Text>
            <Text fw={700} fz={24} c={s.color}>
              {os.byStatus[s.key]}
            </Text>
          </UnstyledButton>
        ))}
      </SimpleGrid>
      <SimpleGrid cols={{ base: 2, md: 4 }} spacing="sm">
        {indicators.map((i) => (
          <Card key={i.label} withBorder padding="sm">
            <Text size="xs" c="dimmed">
              {i.label}
            </Text>
            <Text fw={700} fz={20}>
              {i.value}
            </Text>
          </Card>
        ))}
      </SimpleGrid>
    </Card>
  );
}

/** Caixa atual: dinheiro esperado na gaveta e o que entrou por outras formas. */
function CashOverview({ cash }: { cash: NonNullable<DashboardSummaryDTO['cash']> }) {
  const navigate = useNavigate();
  const open = cash.openNumber != null;
  const items = open
    ? [
        { label: 'Saldo atual do caixa', value: formatMoney(cash.balanceCents) },
        { label: 'Em dinheiro (gaveta)', value: formatMoney(cash.expectedCashCents) },
        { label: 'Em PIX, cartões e outros', value: formatMoney(cash.nonCashNetCents) },
        { label: 'Saídas do caixa', value: `− ${formatMoney(cash.outCents)}` },
        { label: `Previsão de entrada (${cash.forecastCount} OS aprovadas)`, value: formatMoney(cash.forecastCents) },
      ]
    : [];
  return (
    <Card mb="lg">
      <Group justify="space-between" mb="sm">
        <Group gap="xs">
          <IconCashRegister size={20} />
          <Title order={5}>Caixa</Title>
          <Badge color={open ? 'green' : 'gray'}>{open ? `Nº ${cash.openNumber} aberto` : 'Fechado'}</Badge>
        </Group>
        <Button variant="subtle" size="xs" rightSection={<IconChevronRight size={14} />} onClick={() => navigate('/caixa')}>
          Ver caixa
        </Button>
      </Group>
      {open ? (
        <SimpleGrid cols={{ base: 2, md: 5 }} spacing="sm">
          {items.map((i) => (
            <Card key={i.label} withBorder padding="sm">
              <Text size="xs" c="dimmed">
                {i.label}
              </Text>
              <Text fw={700} fz={20}>
                {i.value}
              </Text>
            </Card>
          ))}
        </SimpleGrid>
      ) : (
        <Text size="sm" c="dimmed">
          Nenhum caixa aberto.
          {cash.pendingCount ? ` ${cash.pendingCount} pagamento(s) (${formatMoney(cash.pendingTotalCents)}) aguardam a abertura.` : ''}
          {cash.forecastCents ? ` Previsão de entrada: ${formatMoney(cash.forecastCents)} (${cash.forecastCount} OS aprovadas).` : ''}
        </Text>
      )}
    </Card>
  );
}

function FinanceOverview({ f }: { f: NonNullable<DashboardSummaryDTO['finance']> }) {
  const navigate = useNavigate();
  const items = [
    { label: 'Recebido hoje', value: formatMoney(f.receivedTodayCents) },
    {
      label: 'Recebido no mês',
      value: formatMoney(f.receivedMonthCents),
      hint: `Líquido das taxas: ${formatMoney(f.receivedNetMonthCents)}`,
    },
    {
      label: 'Faturamento do mês',
      value: formatMoney(f.billingMonthCents),
      hint: `${f.ordersMonth} OS · serviços ${formatMoney(f.servicesMonthCents)} · produtos ${formatMoney(f.productsMonthCents)}`,
    },
    {
      label: 'Líquido do mês',
      value: formatMoney(f.resultMonthCents),
      hint: `Custo das peças: ${formatMoney(f.partsCostMonthCents)} · despesas: ${formatMoney(f.expensesMonthCents)}`,
      color: f.resultMonthCents < 0 ? 'red.7' : undefined,
    },
    { label: 'A receber', value: formatMoney(f.receivableCents), hint: `Cartões a cair: ${formatMoney(f.toSettleNetCents)}` },
    {
      label: 'A pagar',
      value: formatMoney(f.payableCents),
      hint: f.overduePayableCount ? `${f.overduePayableCount} vencida(s)` : undefined,
      color: f.overduePayableCount ? 'red.7' : undefined,
    },
  ];
  return (
    <Card mb="lg">
      <Group justify="space-between" mb="sm">
        <Group gap="xs">
          <IconReportMoney size={20} />
          <Title order={5}>Financeiro</Title>
        </Group>
        <Button variant="subtle" size="xs" rightSection={<IconChevronRight size={14} />} onClick={() => navigate('/financeiro')}>
          Ver financeiro
        </Button>
      </Group>
      <SimpleGrid cols={{ base: 2, md: 6 }} spacing="sm">
        {items.map((i) => (
          <Card key={i.label} withBorder padding="sm" aria-label={i.label}>
            <Text size="xs" c="dimmed">
              {i.label}
            </Text>
            <Text fw={700} fz={20} c={i.color}>
              {i.value}
            </Text>
            {i.hint && (
              <Text size="xs" c="dimmed">
                {i.hint}
              </Text>
            )}
          </Card>
        ))}
      </SimpleGrid>
    </Card>
  );
}

/*
 * Painel inicial. Mostra só informações reais.
 * Cartões de financeiro entram quando o módulo for entregue (o backend informa isso em summary.sections).
 */
export function HomePage() {
  const { session, status, can } = useSession();
  const navigate = useNavigate();
  const summary = useQuery({ queryKey: ['dashboard'], queryFn: () => call('dashboard.summary'), refetchInterval: 60_000 });
  const backups = useQuery({ queryKey: ['backups'], queryFn: () => call('backup.list'), enabled: can('backup.executar') });
  const last = backups.data?.[0];
  const companyName = status?.branding.companyName;

  return (
    <>
      <PageHeader
        title={`Olá, ${session?.user.name.split(' ')[0]}`}
        description={companyName ? `${companyName} · situação atual do sistema.` : 'Situação atual do sistema.'}
        actions={
          can('os.cadastrar') ? (
            <Button leftSection={<IconPlus size={16} />} onClick={() => navigate('/os/nova')}>
              Nova OS
            </Button>
          ) : undefined
        }
      />

      <Card mb="lg">
        <Group gap="xs" mb="sm">
          <IconAlertTriangle size={20} />
          <Title order={5}>Alertas</Title>
        </Group>
        {summary.isLoading ? (
          <Loader size="sm" />
        ) : summary.isError ? (
          <Text size="sm" c="red">
            Não foi possível carregar os alertas.
          </Text>
        ) : summary.data!.alerts.length === 0 ? (
          <Group gap="xs">
            <IconCircleCheck size={18} color="var(--mantine-color-enova-7)" />
            <Text size="sm">Nenhum alerta no momento.</Text>
          </Group>
        ) : (
          <Stack gap="xs">
            {summary.data!.alerts.map((a, i) => {
              const st = ALERT_STYLE[a.level];
              return (
                <Alert
                  key={i}
                  color={st.color}
                  icon={<st.icon size={18} />}
                  title={a.title}
                  className={a.to ? 'enova-alert-link' : undefined}
                  onClick={a.to ? () => navigate(a.to!) : undefined}
                  role={a.to ? 'link' : undefined}
                  aria-label={a.title}
                >
                  <Group justify="space-between" wrap="nowrap">
                    <Text size="sm">{a.message}</Text>
                    {a.to && <IconChevronRight size={16} />}
                  </Group>
                </Alert>
              );
            })}
          </Stack>
        )}
      </Card>

      {summary.data?.os && <OrdersOverview os={summary.data.os} />}
      {summary.data?.cash && <CashOverview cash={summary.data.cash} />}
      {summary.data?.finance && <FinanceOverview f={summary.data.finance} />}

      <SimpleGrid cols={{ base: 1, md: 3 }}>
        <Card>
          <Group gap="xs" mb="xs">
            <IconUser size={20} />
            <Title order={5}>Seu acesso</Title>
          </Group>
          <Stack gap={4}>
            <Text size="sm">Usuário: {session?.user.username}</Text>
            <Text size="sm">Perfil: {session?.user.role === 'admin' ? 'Administrador' : 'Funcionário'}</Text>
            <Text size="sm" c="dimmed">
              Último acesso anterior: {formatDateTime(session?.user.lastLoginAt)}
            </Text>
          </Stack>
        </Card>
        <Card>
          <Group gap="xs" mb="xs">
            <IconDatabase size={20} />
            <Title order={5}>Dados</Title>
          </Group>
          <Stack gap={4}>
            <Text size="sm" style={{ wordBreak: 'break-all' }}>
              Pasta: {status?.dataDir}
            </Text>
            <Text size="sm">Versão do programa: {status?.appVersion}</Text>
            <Text size="sm" c="dimmed">
              Versão do banco: {status?.schemaVersion}
            </Text>
          </Stack>
        </Card>
        {can('backup.executar') && (
          <Card>
            <Group gap="xs" mb="xs">
              <IconShieldCheck size={20} />
              <Title order={5}>Último backup</Title>
            </Group>
            {last ? (
              <Stack gap={4}>
                <Text size="sm">{formatDateTime(last.createdAt)}</Text>
                <Badge color={last.verified ? 'enova' : 'red'} variant="light">
                  {last.verified ? 'Verificado' : 'Com problema'}
                </Badge>
              </Stack>
            ) : (
              <Text size="sm" c="dimmed">
                Nenhum backup feito ainda.
              </Text>
            )}
          </Card>
        )}
      </SimpleGrid>
    </>
  );
}
