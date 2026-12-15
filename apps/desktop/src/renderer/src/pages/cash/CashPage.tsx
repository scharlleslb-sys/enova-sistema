import { useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  Modal,
  Pagination,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Tabs,
  Text,
  Textarea,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  IconArrowDownRight,
  IconArrowUpRight,
  IconCashBanknote,
  IconFileTypePdf,
  IconLock,
  IconLockOpen,
  IconMinus,
  IconPlus,
  IconX,
} from '@tabler/icons-react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  CASH_MOVEMENT_KINDS,
  CASH_NO_SESSION_RULES,
  CASH_OUT_CATEGORIES,
  formatMoney,
  OPEN_STATUSES,
  schemas,
  type CashForecastDTO,
  type CashMovementDTO,
  type CashNoSessionRule,
  type CashSessionDetailDTO,
  type ManualCashKind,
} from '@enova/contracts';
import { call } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { notify } from '../../lib/notify';
import { useSession } from '../../lib/session';
import { PageHeader } from '../../components/PageHeader';
import { MoneyInput } from '../../components/MoneyInput';

const MOVE_TITLES: Record<ManualCashKind, string> = {
  entrada_manual: 'Entrada avulsa',
  saida: 'Saída do caixa',
  sangria: 'Sangria',
  suprimento: 'Suprimento',
};

function useRefreshCash() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['cash'] });
    void qc.invalidateQueries({ queryKey: ['dashboard'] });
  };
}

function useReport() {
  return useMutation({
    mutationFn: (id: string) => call('cash.report', { id }),
    onSuccess: () => notify.ok('Relatório do caixa gerado e guardado na pasta Caixa.'),
    onError: notify.error,
  });
}

/** Caixa atual (abrir, lançar, fechar) e histórico de caixas. */
export function CashPage() {
  const { can } = useSession();
  const refresh = useRefreshCash();
  const current = useQuery({ queryKey: ['cash', 'current'], queryFn: () => call('cash.current') });
  const openId = current.data?.session?.id;
  const detail = useQuery({
    queryKey: ['cash', 'detail', openId],
    queryFn: () => call('cash.get', { id: openId! }),
    enabled: !!openId,
  });
  const [moving, setMoving] = useState<ManualCashKind | null>(null);
  const [closing, setClosing] = useState(false);
  const report = useReport();
  const d = detail.data;
  const isOpen = !!current.data?.session;

  return (
    <>
      <PageHeader
        title="Caixa"
        description="Pagamentos das OS entram sozinhos. Dinheiro da gaveta fica separado de PIX e cartões."
        actions={
          isOpen &&
          d && (
            <Group gap="xs">
              {can('caixa.lancar') && (
                <>
                  <Button variant="light" color="green" leftSection={<IconPlus size={16} />} onClick={() => setMoving('entrada_manual')}>
                    Entrada
                  </Button>
                  <Button variant="light" color="red" leftSection={<IconMinus size={16} />} onClick={() => setMoving('saida')}>
                    Saída
                  </Button>
                  <Button variant="default" leftSection={<IconArrowUpRight size={16} />} onClick={() => setMoving('sangria')}>
                    Sangria
                  </Button>
                  <Button variant="default" leftSection={<IconArrowDownRight size={16} />} onClick={() => setMoving('suprimento')}>
                    Suprimento
                  </Button>
                </>
              )}
              <Button
                variant="default"
                leftSection={<IconFileTypePdf size={16} />}
                loading={report.isPending}
                onClick={() => report.mutate(d.session.id)}
              >
                Relatório PDF
              </Button>
              {can('caixa.abrir_fechar') && (
                <Button leftSection={<IconLock size={16} />} onClick={() => setClosing(true)}>
                  Fechar caixa
                </Button>
              )}
            </Group>
          )
        }
      />
      <Tabs defaultValue="atual" keepMounted={false}>
        <Tabs.List mb="md">
          <Tabs.Tab value="atual">Caixa atual</Tabs.Tab>
          <Tabs.Tab value="historico">Histórico de caixas</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="atual">
          {current.isLoading || (isOpen && !d) ? (
            <Loader />
          ) : (
            <Stack>
              {isOpen && d ? (
                <SessionView detail={d} onChange={refresh} forecast={current.data!.forecast} />
              ) : (
                <>
                  <OpenCard pending={current.data!.pending} rule={current.data!.rule} onOpened={refresh} />
                  <ForecastCard forecast={current.data!.forecast} />
                </>
              )}
            </Stack>
          )}
        </Tabs.Panel>
        <Tabs.Panel value="historico">
          <HistoryTable />
        </Tabs.Panel>
      </Tabs>
      {moving && d && <MovementModal kind={moving} detail={d} onClose={() => setMoving(null)} onSaved={refresh} />}
      {closing && d && <CloseModal detail={d} onClose={() => setClosing(false)} onSaved={refresh} />}
    </>
  );
}

/** Previsão de entrada: quanto falta receber das OS com orçamento aprovado. */
function ForecastCard({ forecast }: { forecast: CashForecastDTO }) {
  const navigate = useNavigate();
  return (
    <Card aria-label="Previsão de entrada">
      <Group justify="space-between" align="flex-start" mb={forecast.items.length ? 'sm' : 0}>
        <Stack gap={2}>
          <Text size="sm" c="dimmed">
            Previsão de entrada
          </Text>
          <Text fw={800} fz={26} c="blue.8">
            {formatMoney(forecast.totalCents)}
          </Text>
          <Text size="xs" c="dimmed">
            Saldo a receber das OS com orçamento aprovado. OS já paga em parte entra só pelo que falta. Não faz parte do saldo do caixa.
          </Text>
        </Stack>
        <Badge variant="light" color="blue">
          {forecast.items.length} OS
        </Badge>
      </Group>
      {forecast.items.length > 0 && (
        <Table highlightOnHover verticalSpacing={4} aria-label="OS na previsão de entrada">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>OS</Table.Th>
              <Table.Th>Cliente</Table.Th>
              <Table.Th ta="right">Total</Table.Th>
              <Table.Th ta="right">Já recebido</Table.Th>
              <Table.Th ta="right">Falta receber</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {forecast.items.map((i) => (
              <Table.Tr key={i.orderId} style={{ cursor: 'pointer' }} onClick={() => navigate(`/os/${i.orderId}`)}>
                <Table.Td>Nº {i.orderNumber}</Table.Td>
                <Table.Td>{i.customerName}</Table.Td>
                <Table.Td ta="right">{formatMoney(i.totalCents)}</Table.Td>
                <Table.Td ta="right">{formatMoney(i.paidCents)}</Table.Td>
                <Table.Td ta="right" fw={600}>
                  {formatMoney(i.balanceCents)}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Card>
  );
}

function OpenCard({
  pending,
  rule,
  onOpened,
}: {
  pending: { count: number; totalCents: number };
  rule: CashNoSessionRule;
  onOpened(): void;
}) {
  const { can } = useSession();
  const [amount, setAmount] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const open = useMutation({
    mutationFn: () => call('cash.open', schemas['cash.open'].parse({ openingCashCents: amount ?? 0, note: note || null })),
    onSuccess: (s) => {
      notify.ok(`Caixa nº ${s.number} aberto.`);
      onOpened();
    },
    onError: notify.error,
  });
  const setRule = useMutation({
    mutationFn: (r: CashNoSessionRule) => call('cash.setRule', { rule: r }),
    onSuccess: () => {
      notify.ok('Regra atualizada.');
      onOpened();
    },
    onError: notify.error,
  });
  return (
    <Stack>
      <Card>
        <Group gap="xs" mb="sm">
          <IconLock size={20} />
          <Text fw={700}>Caixa fechado</Text>
        </Group>
        {pending.count > 0 && (
          <Alert color="yellow" mb="md" title={`${pending.count} pagamento(s) recebido(s) com o caixa fechado`}>
            Total de {formatMoney(pending.totalCents)}. Eles entram automaticamente neste caixa quando ele for aberto, com a data original.
          </Alert>
        )}
        {can('caixa.abrir_fechar') ? (
          <Group align="flex-end">
            <MoneyInput
              label="Dinheiro na gaveta (valor inicial)"
              description="Conte o troco que está na gaveta agora."
              value={amount}
              onChange={setAmount}
              w={260}
            />
            <TextInput
              label="Observação"
              value={note}
              onChange={(e) => setNote(e.currentTarget.value)}
              maxLength={500}
              style={{ flex: 1, maxWidth: 360 }}
            />
            <Button leftSection={<IconLockOpen size={16} />} onClick={() => open.mutate()} loading={open.isPending}>
              Abrir caixa
            </Button>
          </Group>
        ) : (
          <Text size="sm" c="dimmed">
            Peça para quem tem permissão abrir o caixa.
          </Text>
        )}
      </Card>
      {can('configuracoes.editar') && (
        <Card>
          <Select
            label="Pagamento de OS com o caixa fechado"
            description="O que acontece quando alguém registra um pagamento e não há caixa aberto."
            data={Object.entries(CASH_NO_SESSION_RULES).map(([value, label]) => ({ value, label }))}
            value={rule}
            onChange={(v) => v && setRule.mutate(v as CashNoSessionRule)}
            allowDeselect={false}
            maw={560}
          />
        </Card>
      )}
    </Stack>
  );
}

/** Resumo e movimentações de um caixa (aberto ou fechado). */
function SessionView({ detail, onChange, forecast }: { detail: CashSessionDetailDTO; onChange(): void; forecast?: CashForecastDTO }) {
  const { can } = useSession();
  const s = detail.session;
  const sum = detail.summary;
  const [cancelling, setCancelling] = useState<CashMovementDTO | null>(null);
  const closed = s.status === 'fechado';
  const editable = !closed && can('caixa.lancar');
  const kinds = sum.byKind.filter((k) => k.inCents || k.outCents);

  const box = (label: string, value: string, hint?: string, color?: string) => (
    <Card withBorder padding="sm">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text fw={700} fz="xl" c={color}>
        {value}
      </Text>
      {hint && (
        <Text size="xs" c="dimmed">
          {hint}
        </Text>
      )}
    </Card>
  );

  return (
    <Stack>
      <Card padding="sm">
        <Group gap="xs">
          <Badge color={closed ? 'gray' : 'green'}>{closed ? 'Fechado' : 'Aberto'}</Badge>
          <Text size="sm">
            Caixa nº <b>{s.number}</b> aberto em {formatDateTime(s.openedAt)}
            {s.openedByName ? ` por ${s.openedByName}` : ''} com {formatMoney(s.openingCashCents)} em dinheiro.
            {closed && ` Fechado em ${formatDateTime(s.closedAt)}${s.closedByName ? ` por ${s.closedByName}` : ''}.`}
          </Text>
        </Group>
        {s.openingNote && (
          <Text size="xs" c="dimmed" mt={4}>
            Observação da abertura: {s.openingNote}
          </Text>
        )}
        {s.reopenCount > 0 && (
          <Text size="xs" c="orange.8" mt={4}>
            Reaberto {s.reopenCount} vez(es). Última por {s.lastReopenedByName} em {formatDateTime(s.lastReopenedAt)}: {s.lastReopenReason}
          </Text>
        )}
      </Card>
      <Card withBorder padding="md" aria-label="Saldo atual do caixa">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="lg">
          <Stack gap={2}>
            <Text size="sm" c="dimmed">
              {closed ? 'Saldo do caixa no fechamento' : 'Saldo atual do caixa'}
            </Text>
            <Text fw={800} fz={32} c="enova">
              {formatMoney(sum.balanceCents)}
            </Text>
            <Text size="sm" c="dimmed">
              Inicial {formatMoney(sum.openingCashCents)} + entradas {formatMoney(sum.inCents)} − saídas {formatMoney(sum.outCents)}
            </Text>
          </Stack>
          <SimpleGrid cols={2} spacing="lg">
            <Stack gap={2}>
              <Text size="sm" c="dimmed">
                Em dinheiro (gaveta)
              </Text>
              <Text fw={700} fz="xl">
                {formatMoney(sum.expectedCashCents)}
              </Text>
              <Text size="xs" c="dimmed">
                É o que deve ser contado no fechamento
              </Text>
            </Stack>
            <Stack gap={2}>
              <Text size="sm" c="dimmed">
                Em PIX, cartões e outros
              </Text>
              <Text fw={700} fz="xl">
                {formatMoney(sum.nonCashNetCents)}
              </Text>
              <Text size="xs" c="dimmed">
                Vai para a conta, não fica na gaveta
              </Text>
            </Stack>
          </SimpleGrid>
        </Group>
      </Card>
      <SimpleGrid cols={{ base: 1, md: 2 }}>
        {box(
          'Entradas',
          formatMoney(sum.inCents),
          `OS ${formatMoney(sum.receivedFromOrdersCents)} · avulsas ${formatMoney(sum.manualInCents)} · suprimentos ${formatMoney(sum.suprimentoCents)}`,
        )}
        {box(
          'Saídas (já descontadas do saldo)',
          `− ${formatMoney(sum.outCents)}`,
          `Despesas e retiradas ${formatMoney(sum.expensesCents)} · sangrias ${formatMoney(sum.sangriaCents)} · estornos ${formatMoney(sum.reversalsCents)}`,
          sum.outCents ? 'red.7' : undefined,
        )}
      </SimpleGrid>
      {closed && (
        <Card withBorder padding="sm">
          <Group gap="xl">
            <Text size="sm">
              Esperado: <b>{formatMoney(s.expectedCashCents ?? 0)}</b>
            </Text>
            <Text size="sm">
              Contado: <b>{formatMoney(s.countedCashCents ?? 0)}</b>
            </Text>
            <Text size="sm" c={(s.differenceCents ?? 0) === 0 ? undefined : 'red.7'}>
              Diferença:{' '}
              <b>
                {(s.differenceCents ?? 0) > 0 ? '+' : ''}
                {formatMoney(s.differenceCents ?? 0)}
              </b>
            </Text>
            {s.closingNote && <Text size="sm">Justificativa: {s.closingNote}</Text>}
          </Group>
        </Card>
      )}
      {forecast && <ForecastCard forecast={forecast} />}
      {kinds.length > 0 && (
        <Card>
          <Text fw={600} mb="xs">
            Por forma de pagamento
          </Text>
          <Table maw={640} aria-label="Totais por forma de pagamento">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Forma</Table.Th>
                <Table.Th ta="right">Entradas</Table.Th>
                <Table.Th ta="right">Saídas</Table.Th>
                <Table.Th ta="right">Líquido (sem o valor inicial)</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {kinds.map((k) => (
                <Table.Tr key={k.kind}>
                  <Table.Td>{k.label}</Table.Td>
                  <Table.Td ta="right">{formatMoney(k.inCents)}</Table.Td>
                  <Table.Td ta="right">{formatMoney(k.outCents)}</Table.Td>
                  <Table.Td ta="right" fw={600}>
                    {formatMoney(k.netCents)}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          <Text size="xs" c="dimmed" mt="xs">
            Cartões aparecem pelo valor bruto. O que cai na conta depende das taxas e prazos da operadora.
          </Text>
        </Card>
      )}
      <Card>
        <Text fw={600} mb="xs">
          Movimentações ({detail.movements.length})
        </Text>
        {detail.movements.length === 0 ? (
          <Text size="sm" c="dimmed">
            Nenhuma movimentação ainda. Os pagamentos registrados nas OS aparecem aqui sozinhos.
          </Text>
        ) : (
          <Table verticalSpacing="xs" aria-label="Movimentações do caixa">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Data</Table.Th>
                <Table.Th>Lançamento</Table.Th>
                <Table.Th>Forma</Table.Th>
                <Table.Th>Usuário</Table.Th>
                <Table.Th ta="right">Valor</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {detail.movements.map((m) => (
                <MovementRow
                  key={m.id}
                  m={m}
                  onCancel={
                    editable && m.status === 'valido' && m.kind !== 'entrada_os' && m.kind !== 'estorno_os'
                      ? () => setCancelling(m)
                      : undefined
                  }
                />
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Card>
      {cancelling && <CancelModal movement={cancelling} onClose={() => setCancelling(null)} onSaved={onChange} />}
    </Stack>
  );
}

function MovementRow({ m, onCancel }: { m: CashMovementDTO; onCancel?: () => void }) {
  const navigate = useNavigate();
  const cancelled = m.status === 'cancelado';
  const label = m.kind === 'saida' && m.category ? `Saída: ${CASH_OUT_CATEGORIES[m.category]}` : CASH_MOVEMENT_KINDS[m.kind];
  const strike = cancelled ? { textDecoration: 'line-through', color: 'var(--mantine-color-dimmed)' } : undefined;
  return (
    <Table.Tr>
      <Table.Td style={strike}>{formatDateTime(m.occurredAt)}</Table.Td>
      <Table.Td>
        <Text size="sm" style={strike}>
          {label}
          {m.orderNumber != null && (
            <>
              {' · '}
              <Text span size="sm" c="enova" style={{ cursor: 'pointer' }} onClick={() => navigate(`/os/${m.orderId}`)}>
                OS nº {m.orderNumber}
              </Text>
              {m.customerName ? ` · ${m.customerName}` : ''}
            </>
          )}
        </Text>
        {(m.description || m.carriedOver) && (
          <Text size="xs" c="dimmed">
            {[m.description, m.carriedOver ? 'recebido com o caixa fechado' : null].filter(Boolean).join(' · ')}
          </Text>
        )}
        {cancelled && (
          <Text size="xs" c="red.7">
            Cancelado por {m.cancelledByName}: {m.cancelReason}
          </Text>
        )}
      </Table.Td>
      <Table.Td style={strike}>{m.methodName}</Table.Td>
      <Table.Td style={strike}>{m.userName}</Table.Td>
      <Table.Td ta="right" fw={600} c={cancelled ? 'dimmed' : m.direction === 'saida' ? 'red.7' : 'green.8'} style={strike}>
        {m.direction === 'saida' ? '− ' : ''}
        {formatMoney(m.amountCents)}
      </Table.Td>
      <Table.Td w={40}>
        {onCancel && (
          <Tooltip label="Cancelar lançamento">
            <ActionIcon variant="subtle" color="red" aria-label={`Cancelar ${label} de ${formatMoney(m.amountCents)}`} onClick={onCancel}>
              <IconX size={16} />
            </ActionIcon>
          </Tooltip>
        )}
      </Table.Td>
    </Table.Tr>
  );
}

function MovementModal({
  kind,
  detail,
  onClose,
  onSaved,
}: {
  kind: ManualCashKind;
  detail: CashSessionDetailDTO;
  onClose(): void;
  onSaved(): void;
}) {
  const requestId = useMemo(() => crypto.randomUUID(), []);
  const needsMethod = kind === 'entrada_manual' || kind === 'saida';
  const methods = useQuery({ queryKey: ['paymentMethods'], queryFn: () => call('paymentMethods.list'), enabled: needsMethod });
  const [amount, setAmount] = useState<number | null>(null);
  const [methodId, setMethodId] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [description, setDescription] = useState('');
  const [orderId, setOrderId] = useState<string>('');
  const openOrders = useQuery({
    queryKey: ['orders', 'open-for-cash'],
    queryFn: () => call('orders.list', { statuses: [...OPEN_STATUSES], limit: 200, offset: 0 }),
    enabled: kind === 'saida',
  });
  // Dinheiro como forma inicial.
  const cashId = methods.data?.find((m) => m.kind === 'dinheiro')?.id ?? null;
  const method = methodId ?? cashId;
  const save = useMutation({
    mutationFn: () => {
      const input = schemas['cash.addMovement'].safeParse({
        requestId,
        kind,
        amountCents: amount ?? 0,
        methodId: needsMethod ? method : null,
        category: kind === 'saida' ? category : null,
        description: description || null,
        orderId: kind === 'saida' && orderId ? orderId : null,
      });
      if (!input.success) throw new Error(input.error.issues[0]?.message);
      return call('cash.addMovement', input.data);
    },
    onSuccess: (m) => {
      notify.ok(`Lançado: ${MOVE_TITLES[kind].toLowerCase()} de ${formatMoney(m.amountCents)}.`);
      onSaved();
      onClose();
    },
    onError: notify.error,
  });
  const hint: Record<ManualCashKind, string> = {
    entrada_manual: 'Recebimento fora das OS (ex.: venda de balcão).',
    saida: 'Despesa, compra, pagamento de fornecedor ou retirada.',
    sangria: 'Retirada de dinheiro da gaveta (ex.: levar ao banco).',
    suprimento: 'Dinheiro colocado na gaveta (ex.: troco).',
  };
  return (
    <Modal opened onClose={onClose} title={MOVE_TITLES[kind]} centered>
      <Stack>
        <Text size="sm" c="dimmed">
          {hint[kind]}
          {(kind === 'sangria' || kind === 'saida') && ` Dinheiro na gaveta agora: ${formatMoney(detail.summary.expectedCashCents)}.`}
        </Text>
        <MoneyInput label="Valor" withAsterisk value={amount} onChange={setAmount} data-autofocus />
        {kind === 'saida' && (
          <Select
            label="Tipo da saída"
            withAsterisk
            data={Object.entries(CASH_OUT_CATEGORIES).map(([value, label]) => ({ value, label }))}
            value={category}
            onChange={setCategory}
          />
        )}
        {needsMethod && (
          <Select
            label="Forma de pagamento"
            withAsterisk
            data={(methods.data ?? []).map((m) => ({ value: m.id, label: m.name }))}
            value={method}
            onChange={setMethodId}
            allowDeselect={false}
          />
        )}
        {kind === 'saida' && (
          <Select
            label="Referente a qual OS"
            description="Escolha uma OS em aberto, se esta saída for para ela (ex.: compra de peça), ou deixe Nenhuma."
            searchable
            allowDeselect={false}
            nothingFoundMessage="Nenhuma OS em aberto encontrada"
            data={[
              { value: '', label: 'Nenhuma' },
              ...(openOrders.data?.items ?? []).map((o) => ({
                value: o.id,
                label: `OS nº ${o.number} · ${o.customerName} · ${o.equipmentLabel}`,
              })),
            ]}
            value={orderId}
            onChange={(v) => setOrderId(v ?? '')}
          />
        )}
        <TextInput
          label="Descrição"
          withAsterisk={needsMethod}
          value={description}
          onChange={(e) => setDescription(e.currentTarget.value)}
          maxLength={300}
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending}>
            Lançar
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function CancelModal({ movement, onClose, onSaved }: { movement: CashMovementDTO; onClose(): void; onSaved(): void }) {
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () => call('cash.cancelMovement', { id: movement.id, reason }),
    onSuccess: () => {
      notify.ok('Lançamento cancelado.');
      onSaved();
      onClose();
    },
    onError: notify.error,
  });
  return (
    <Modal opened onClose={onClose} title="Cancelar lançamento" centered>
      <Stack>
        <Text size="sm">
          {CASH_MOVEMENT_KINDS[movement.kind]} de <b>{formatMoney(movement.amountCents)}</b>. O lançamento continua no histórico, marcado
          como cancelado.
        </Text>
        <Textarea
          label="Motivo do cancelamento"
          withAsterisk
          value={reason}
          onChange={(e) => setReason(e.currentTarget.value)}
          maxLength={500}
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Voltar
          </Button>
          <Button color="red" onClick={() => save.mutate()} loading={save.isPending} disabled={reason.trim().length < 5}>
            Cancelar lançamento
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function CloseModal({ detail, onClose, onSaved }: { detail: CashSessionDetailDTO; onClose(): void; onSaved(): void }) {
  const s = detail.session;
  const sum = detail.summary;
  const report = useReport();
  const [counted, setCounted] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const diff = counted == null ? null : counted - sum.expectedCashCents;
  const save = useMutation({
    mutationFn: () => call('cash.close', { id: s.id, version: s.version, countedCashCents: counted ?? 0, note: note || null }),
    onSuccess: (closed) => {
      notify.ok(`Caixa nº ${closed.number} fechado.`);
      onSaved();
      onClose();
      report.mutate(closed.id);
    },
    onError: notify.error,
  });
  return (
    <Modal opened onClose={onClose} title={`Fechar caixa nº ${s.number}`} centered size="lg">
      <Stack>
        <SimpleGrid cols={2} spacing="xs">
          <Text size="sm">Saldo inicial</Text>
          <Text size="sm" ta="right">
            {formatMoney(s.openingCashCents)}
          </Text>
          <Text size="sm">Entradas (todas as formas)</Text>
          <Text size="sm" ta="right">
            {formatMoney(sum.inCents)}
          </Text>
          <Text size="sm">Saídas (todas as formas)</Text>
          <Text size="sm" ta="right">
            − {formatMoney(sum.outCents)}
          </Text>
          {sum.byKind
            .filter((k) => k.inCents || k.outCents)
            .map((k) => (
              <SimpleGrid key={k.kind} cols={2} spacing="xs" style={{ gridColumn: '1 / -1' }}>
                <Text size="xs" c="dimmed" pl="md">
                  {k.label}
                </Text>
                <Text size="xs" c="dimmed" ta="right">
                  {formatMoney(k.netCents)}
                </Text>
              </SimpleGrid>
            ))}
          <Text size="sm" fw={700}>
            Dinheiro esperado na gaveta
          </Text>
          <Text size="sm" fw={700} ta="right" aria-label="Dinheiro esperado">
            {formatMoney(sum.expectedCashCents)}
          </Text>
        </SimpleGrid>
        <MoneyInput label="Dinheiro contado na gaveta" withAsterisk value={counted} onChange={setCounted} data-autofocus />
        {diff != null && diff !== 0 && (
          <Alert color="orange" icon={<IconCashBanknote size={18} />}>
            {diff > 0 ? 'Sobrando' : 'Faltando'} {formatMoney(Math.abs(diff))}. Escreva a justificativa.
          </Alert>
        )}
        <Textarea
          label="Justificativa"
          withAsterisk={diff != null && diff !== 0}
          value={note}
          onChange={(e) => setNote(e.currentTarget.value)}
          maxLength={1000}
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={counted == null || (diff !== 0 && !note.trim())}>
            Fechar caixa
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

const PAGE = 20;

function HistoryTable() {
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const list = useQuery({
    queryKey: ['cash', 'list', page],
    queryFn: () => call('cash.list', { limit: PAGE, offset: (page - 1) * PAGE }),
    placeholderData: (p) => p,
  });
  const items = list.data?.items ?? [];
  return (
    <Card>
      {items.length === 0 ? (
        <Text size="sm" c="dimmed">
          Nenhum caixa aberto até agora.
        </Text>
      ) : (
        <Table highlightOnHover verticalSpacing="xs" aria-label="Histórico de caixas">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Nº</Table.Th>
              <Table.Th>Abertura</Table.Th>
              <Table.Th>Fechamento</Table.Th>
              <Table.Th ta="right">Entradas</Table.Th>
              <Table.Th ta="right">Saídas</Table.Th>
              <Table.Th ta="right">Diferença</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {items.map((s) => (
              <Table.Tr key={s.id} style={{ cursor: 'pointer' }} onClick={() => navigate(`/caixa/${s.id}`)}>
                <Table.Td>{s.number}</Table.Td>
                <Table.Td>
                  {formatDateTime(s.openedAt)}
                  <Text size="xs" c="dimmed">
                    {s.openedByName}
                  </Text>
                </Table.Td>
                <Table.Td>
                  {s.status === 'aberto' ? (
                    <Badge color="green">Aberto</Badge>
                  ) : (
                    <>
                      {formatDateTime(s.closedAt)}
                      <Text size="xs" c="dimmed">
                        {s.closedByName}
                      </Text>
                    </>
                  )}
                </Table.Td>
                <Table.Td ta="right">{formatMoney(s.inCents)}</Table.Td>
                <Table.Td ta="right">{formatMoney(s.outCents)}</Table.Td>
                <Table.Td ta="right" c={s.differenceCents ? 'red.7' : undefined}>
                  {s.differenceCents == null ? '—' : formatMoney(s.differenceCents)}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {(list.data?.total ?? 0) > PAGE && (
        <Group justify="center" mt="md">
          <Pagination total={Math.ceil(list.data!.total / PAGE)} value={page} onChange={setPage} />
        </Group>
      )}
    </Card>
  );
}

/** Um caixa do histórico: resumo, movimentações, PDF e reabertura (somente administrador). */
export function CashSessionPage() {
  const { id = '' } = useParams();
  const { session, can } = useSession();
  const navigate = useNavigate();
  const refresh = useRefreshCash();
  const report = useReport();
  const [reopening, setReopening] = useState(false);
  const detail = useQuery({ queryKey: ['cash', 'detail', id], queryFn: () => call('cash.get', { id }) });
  const d = detail.data;
  if (!d) return <Loader />;
  const isAdmin = session?.user.role === 'admin';
  return (
    <>
      <PageHeader
        title={`Caixa nº ${d.session.number}`}
        actions={
          <Group gap="xs">
            <Button variant="default" onClick={() => navigate('/caixa')}>
              Voltar
            </Button>
            <Button
              variant="default"
              leftSection={<IconFileTypePdf size={16} />}
              loading={report.isPending}
              onClick={() => report.mutate(id)}
            >
              Relatório PDF
            </Button>
            {d.session.status === 'fechado' && isAdmin && can('caixa.reabrir') && (
              <Button color="orange" leftSection={<IconLockOpen size={16} />} onClick={() => setReopening(true)}>
                Reabrir caixa
              </Button>
            )}
          </Group>
        }
      />
      <SessionView detail={d} onChange={refresh} />
      {reopening && (
        <ReopenModal
          detail={d}
          onClose={() => setReopening(false)}
          onSaved={() => {
            refresh();
            navigate('/caixa');
          }}
        />
      )}
    </>
  );
}

function ReopenModal({ detail, onClose, onSaved }: { detail: CashSessionDetailDTO; onClose(): void; onSaved(): void }) {
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () => call('cash.reopen', { id: detail.session.id, version: detail.session.version, reason }),
    onSuccess: (s) => {
      notify.ok(`Caixa nº ${s.number} reaberto.`);
      onSaved();
    },
    onError: notify.error,
  });
  return (
    <Modal opened onClose={onClose} title={`Reabrir caixa nº ${detail.session.number}`} centered>
      <Stack>
        <Text size="sm">
          O fechamento atual (contado {formatMoney(detail.session.countedCashCents ?? 0)}) fica guardado na auditoria. Depois de corrigir,
          feche o caixa de novo.
        </Text>
        <Textarea
          label="Motivo da reabertura"
          withAsterisk
          value={reason}
          onChange={(e) => setReason(e.currentTarget.value)}
          maxLength={500}
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Voltar
          </Button>
          <Button color="orange" onClick={() => save.mutate()} loading={save.isPending} disabled={reason.trim().length < 5}>
            Reabrir caixa
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
