import { useMemo, useState, type ReactNode } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Modal,
  NumberInput,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Tabs,
  Text,
  Textarea,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconCash, IconFileTypePdf, IconPencil, IconPlus, IconSearch, IconTrash, IconX } from '@tabler/icons-react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  BILL_PAID_VIA,
  BILL_STATUSES,
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  addDays,
  formatDay,
  formatMoney,
  localDay,
  schemas,
  type BillDTO,
  type BillKind,
  type FinanceGroupDTO,
  type PurchaseDTO,
} from '@enova/contracts';
import { call } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { notify } from '../../lib/notify';
import { useSession } from '../../lib/session';
import { useDebounced } from '../../lib/useDebounced';
import { PageHeader } from '../../components/PageHeader';
import { MoneyInput } from '../../components/MoneyInput';

function useRefreshFinance() {
  const qc = useQueryClient();
  return () => {
    for (const k of ['finance', 'bills', 'purchases', 'cash', 'stock', 'products', 'dashboard'])
      void qc.invalidateQueries({ queryKey: [k] });
  };
}

const today = () => localDay(new Date());
const monthStart = (d: string) => `${d.slice(0, 7)}-01`;
const monthEnd = (d: string) => addDays(`${addDays(`${d.slice(0, 7)}-28`, 4).slice(0, 7)}-01`, -1);

/** Financeiro: resultado do período, lançamentos, contas a pagar/receber e compras. */
export function FinancePage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('aba') ?? 'resumo';
  const [period, setPeriod] = useState({ from: monthStart(today()), to: today() });
  return (
    <>
      <PageHeader title="Financeiro" description="Recebimentos das OS, entradas e saídas do caixa e contas, sem lançar nada duas vezes." />
      <Tabs
        value={tab}
        onChange={(v) => {
          const p = new URLSearchParams(params);
          p.set('aba', v ?? 'resumo');
          setParams(p, { replace: true });
        }}
        keepMounted={false}
      >
        <Tabs.List mb="md">
          <Tabs.Tab value="resumo">Resumo do período</Tabs.Tab>
          <Tabs.Tab value="lancamentos">Lançamentos</Tabs.Tab>
          <Tabs.Tab value="contas">Contas a pagar e a receber</Tabs.Tab>
          <Tabs.Tab value="compras">Compras</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="resumo">
          <PeriodPicker value={period} onChange={setPeriod} />
          <SummaryTab period={period} />
        </Tabs.Panel>
        <Tabs.Panel value="lancamentos">
          <PeriodPicker value={period} onChange={setPeriod} />
          <LedgerTab period={period} />
        </Tabs.Panel>
        <Tabs.Panel value="contas">
          <BillsTab />
        </Tabs.Panel>
        <Tabs.Panel value="compras">
          <PurchasesTab />
        </Tabs.Panel>
      </Tabs>
    </>
  );
}

type Period = { from: string; to: string };

function PeriodPicker({ value, onChange }: { value: Period; onChange(p: Period): void }) {
  const t = today();
  const last = addDays(monthStart(t), -1);
  return (
    <Group mb="md" align="flex-end">
      <TextInput
        type="date"
        label="De"
        value={value.from}
        max={value.to}
        onChange={(e) => e.currentTarget.value && onChange({ ...value, from: e.currentTarget.value })}
      />
      <TextInput
        type="date"
        label="Até"
        value={value.to}
        min={value.from}
        onChange={(e) => e.currentTarget.value && onChange({ ...value, to: e.currentTarget.value })}
      />
      <Button variant="default" onClick={() => onChange({ from: t, to: t })}>
        Hoje
      </Button>
      <Button variant="default" onClick={() => onChange({ from: monthStart(t), to: t })}>
        Este mês
      </Button>
      <Button variant="default" onClick={() => onChange({ from: monthStart(last), to: monthEnd(last) })}>
        Mês passado
      </Button>
    </Group>
  );
}

function Stat({ label, value, hint, color, to }: { label: string; value: string; hint?: ReactNode; color?: string; to?: string }) {
  const body = (
    <Card withBorder padding="sm" aria-label={label} h="100%">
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
  return to ? (
    <Link to={to} style={{ textDecoration: 'none', color: 'inherit' }}>
      {body}
    </Link>
  ) : (
    body
  );
}

function GroupTable({ title, groups, fees }: { title: string; groups: FinanceGroupDTO[]; fees?: boolean }) {
  return (
    <Card withBorder>
      <Title order={5} mb="xs">
        {title}
      </Title>
      {groups.length ? (
        <Table verticalSpacing={4} aria-label={title}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th></Table.Th>
              <Table.Th ta="right">Qtd.</Table.Th>
              <Table.Th ta="right">Valor</Table.Th>
              {fees && <Table.Th ta="right">Taxas</Table.Th>}
              {fees && <Table.Th ta="right">Líquido</Table.Th>}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {groups.map((g) => (
              <Table.Tr key={g.key}>
                <Table.Td>{g.label}</Table.Td>
                <Table.Td ta="right">{g.count}</Table.Td>
                <Table.Td ta="right">{formatMoney(g.amountCents)}</Table.Td>
                {fees && <Table.Td ta="right">{formatMoney(g.feeCents)}</Table.Td>}
                {fees && <Table.Td ta="right">{formatMoney(g.netCents)}</Table.Td>}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      ) : (
        <Text size="sm" c="dimmed">
          Nada no período.
        </Text>
      )}
    </Card>
  );
}

function SummaryTab({ period }: { period: Period }) {
  const data = useQuery({ queryKey: ['finance', 'overview', period], queryFn: () => call('finance.overview', period) });
  const pdf = useMutation({ mutationFn: () => call('finance.reportPdf', period), onError: notify.error });
  const o = data.data;
  if (!o) return null;
  const p = o.pending;
  return (
    <Stack>
      <Group justify="space-between">
        <Text c="dimmed" size="sm">
          {formatDay(o.from)} a {formatDay(o.to)}
        </Text>
        <Button variant="default" leftSection={<IconFileTypePdf size={16} />} loading={pdf.isPending} onClick={() => pdf.mutate()}>
          Relatório em PDF
        </Button>
      </Group>
      <SimpleGrid cols={{ base: 2, md: 3, lg: 6 }}>
        <Stat
          label="Faturamento"
          value={formatMoney(o.billing.totalCents)}
          hint={`${o.billing.orders} OS finalizada(s) · serviços ${formatMoney(o.billing.servicesCents)} · produtos ${formatMoney(o.billing.productsCents)} · lucro bruto ${formatMoney(o.billing.grossProfitCents)}`}
        />
        <Stat label="Recebido" value={formatMoney(o.receivedCents)} color="green.8" hint="Valor bruto que entrou" />
        <Stat label="Taxas de cartão" value={formatMoney(o.feesCents)} />
        <Stat
          label="Custo das peças usadas"
          value={formatMoney(o.partsCostCents)}
          hint="Só das OS finalizadas no período, pelo custo do produto"
        />
        <Stat
          label="Despesas"
          value={formatMoney(o.expensesCents)}
          color="red.7"
          hint={
            [
              o.purchasesPaidCents ? `Compras de peças pagas (viram estoque): ${formatMoney(o.purchasesPaidCents)}` : null,
              o.withdrawalsCents ? `Retiradas (fora): ${formatMoney(o.withdrawalsCents)}` : null,
            ]
              .filter(Boolean)
              .join(' · ') || undefined
          }
        />
        <Stat
          label="Resultado (líquido)"
          value={formatMoney(o.resultCents)}
          color={o.resultCents < 0 ? 'red.7' : 'green.8'}
          hint="Recebido − taxas − custo das peças − despesas"
        />
      </SimpleGrid>
      <Text fw={600} mt="xs">
        Posição de hoje
      </Text>
      <SimpleGrid cols={{ base: 2, md: 4 }}>
        <Stat label="A receber das OS" value={formatMoney(p.ordersCents)} hint={`${p.ordersCount} OS aprovada(s) com saldo`} to="/caixa" />
        <Stat
          label="Contas a receber"
          value={formatMoney(p.receivableCents)}
          hint={
            p.overdueReceivableCount
              ? `${p.overdueReceivableCount} vencida(s): ${formatMoney(p.overdueReceivableCents)}`
              : `${p.receivableCount} em aberto`
          }
          color={p.overdueReceivableCount ? 'orange.8' : undefined}
          to="/financeiro?aba=contas"
        />
        <Stat
          label="Contas a pagar"
          value={formatMoney(p.payableCents)}
          hint={
            p.overduePayableCount
              ? `${p.overduePayableCount} vencida(s): ${formatMoney(p.overduePayableCents)}`
              : `${p.payableCount} em aberto`
          }
          color={p.overduePayableCount ? 'red.7' : undefined}
          to="/financeiro?aba=contas"
        />
        <Stat label="Cartões a cair na conta" value={formatMoney(o.toSettle.totalNetCents)} hint="Já descontadas as taxas" />
      </SimpleGrid>
      <GroupTable title="Recebido por forma de pagamento" groups={o.byMethod} fees />
      <SimpleGrid cols={{ base: 1, md: 2 }}>
        <GroupTable title="Receitas por categoria" groups={o.incomeByCategory} />
        <GroupTable title="Despesas por categoria" groups={o.expensesByCategory} />
      </SimpleGrid>
      {o.toSettle.items.length > 0 && (
        <Card withBorder>
          <Title order={5} mb="xs">
            Cartões a cair na conta
          </Title>
          <Table verticalSpacing={4} aria-label="Cartões a cair na conta">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Dia</Table.Th>
                <Table.Th ta="right">Recebimentos</Table.Th>
                <Table.Th ta="right">Bruto</Table.Th>
                <Table.Th ta="right">Taxas</Table.Th>
                <Table.Th ta="right">Cai na conta</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {o.toSettle.items.map((i) => (
                <Table.Tr key={i.day}>
                  <Table.Td>{formatDay(i.day)}</Table.Td>
                  <Table.Td ta="right">{i.count}</Table.Td>
                  <Table.Td ta="right">{formatMoney(i.grossCents)}</Table.Td>
                  <Table.Td ta="right">{formatMoney(i.feeCents)}</Table.Td>
                  <Table.Td ta="right">{formatMoney(i.netCents)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Card>
      )}
      <Text size="xs" c="dimmed">
        Faturamento é o valor das OS finalizadas no período, recebido ou não. Recebido é o dinheiro que entrou (pagamentos das OS, entradas
        avulsas do caixa e contas recebidas). O custo de cada peça entra no resultado quando ela é usada numa OS finalizada; por isso a
        compra de peças não é descontada de novo como despesa. Taxas e prazos dos cartões ficam em Configurações › Formas de pagamento.
      </Text>
    </Stack>
  );
}

const TYPE_LABEL = { receita: 'Receita', despesa: 'Despesa', retirada: 'Retirada' } as const;
const TYPE_COLOR = { receita: 'green', despesa: 'red', retirada: 'gray' } as const;

function LedgerTab({ period }: { period: Period }) {
  const [type, setType] = useState<'todos' | 'receita' | 'despesa' | 'retirada'>('todos');
  const data = useQuery({
    queryKey: ['finance', 'ledger', period, type],
    queryFn: () => call('finance.ledger', { ...period, type: type === 'todos' ? undefined : type, limit: 1000 }),
  });
  return (
    <Stack>
      <SegmentedControl
        w="fit-content"
        value={type}
        onChange={(v) => setType(v as typeof type)}
        data={[
          { value: 'todos', label: 'Todos' },
          { value: 'receita', label: 'Receitas' },
          { value: 'despesa', label: 'Despesas' },
          { value: 'retirada', label: 'Retiradas' },
        ]}
      />
      <Card withBorder p={0}>
        <Table highlightOnHover verticalSpacing="xs" aria-label="Lançamentos do período">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Data</Table.Th>
              <Table.Th>Tipo</Table.Th>
              <Table.Th>Origem</Table.Th>
              <Table.Th>Categoria</Table.Th>
              <Table.Th>Forma</Table.Th>
              <Table.Th ta="right">Valor</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {(data.data?.items ?? []).map((e, i) => (
              <Table.Tr key={i}>
                <Table.Td>{formatDateTime(e.at)}</Table.Td>
                <Table.Td>
                  <Badge variant="light" color={TYPE_COLOR[e.type]}>
                    {TYPE_LABEL[e.type]}
                  </Badge>
                </Table.Td>
                <Table.Td>
                  {e.link ? <Link to={e.link}>{e.originLabel}</Link> : e.originLabel}
                  <Text size="xs" c="dimmed">
                    {e.description}
                  </Text>
                </Table.Td>
                <Table.Td>{e.categoryLabel}</Table.Td>
                <Table.Td>{e.methodName}</Table.Td>
                <Table.Td ta="right" c={e.type === 'receita' ? 'green.8' : 'red.7'}>
                  {e.type === 'receita' ? '' : '− '}
                  {formatMoney(e.amountCents)}
                  {e.feeCents > 0 && (
                    <Text size="xs" c="dimmed">
                      taxa {formatMoney(e.feeCents)}
                    </Text>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
            {data.data && !data.data.items.length && (
              <Table.Tr>
                <Table.Td colSpan={6}>
                  <Text c="dimmed" ta="center" py="md">
                    Nenhum lançamento no período.
                  </Text>
                </Table.Td>
              </Table.Tr>
            )}
          </Table.Tbody>
        </Table>
      </Card>
    </Stack>
  );
}

// ---------------- Contas ----------------

const STATUS_COLOR = { aberto: 'blue', pago: 'green', cancelado: 'gray' } as const;

function useMethods() {
  return useQuery({ queryKey: ['paymentMethods'], queryFn: () => call('paymentMethods.list', {}) });
}
function useSuppliers() {
  return useQuery({ queryKey: ['suppliers'], queryFn: () => call('suppliers.list', {}) });
}

function BillsTab() {
  const { can } = useSession();
  const [kind, setKind] = useState<'todas' | BillKind>('todas');
  const [status, setStatus] = useState<'aberto' | 'vencido' | 'pago' | 'cancelado' | 'todos'>('aberto');
  const [query, setQuery] = useState('');
  const q = useDebounced(query, 250);
  const [editing, setEditing] = useState<BillDTO | 'new' | null>(null);
  const [paying, setPaying] = useState<BillDTO | null>(null);
  const [cancelling, setCancelling] = useState<BillDTO | null>(null);
  const data = useQuery({
    queryKey: ['bills', kind, status, q],
    queryFn: () => call('bills.list', { kind: kind === 'todas' ? undefined : kind, status, query: q, limit: 500 }),
  });
  return (
    <Stack>
      <Group justify="space-between" align="flex-end">
        <Group align="flex-end">
          <SegmentedControl
            value={kind}
            onChange={(v) => setKind(v as typeof kind)}
            data={[
              { value: 'todas', label: 'Todas' },
              { value: 'pagar', label: 'A pagar' },
              { value: 'receber', label: 'A receber' },
            ]}
          />
          <Select
            aria-label="Situação"
            w={160}
            value={status}
            onChange={(v) => setStatus((v as typeof status) ?? 'aberto')}
            data={[
              { value: 'aberto', label: 'Em aberto' },
              { value: 'vencido', label: 'Vencidas' },
              { value: 'pago', label: 'Pagas' },
              { value: 'cancelado', label: 'Canceladas' },
              { value: 'todos', label: 'Todas' },
            ]}
          />
          <TextInput
            placeholder="Buscar descrição, fornecedor, cliente"
            leftSection={<IconSearch size={16} />}
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
            w={300}
          />
        </Group>
        {can('financeiro.lancar') && (
          <Button leftSection={<IconPlus size={16} />} onClick={() => setEditing('new')}>
            Nova conta
          </Button>
        )}
      </Group>
      {data.data && (
        <Text size="sm" c="dimmed">
          {data.data.total} conta(s) · total {formatMoney(data.data.totalCents)}
        </Text>
      )}
      <Card withBorder p={0}>
        <Table highlightOnHover verticalSpacing="xs" aria-label="Contas">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Nº</Table.Th>
              <Table.Th>Vencimento</Table.Th>
              <Table.Th>Descrição</Table.Th>
              <Table.Th>Categoria</Table.Th>
              <Table.Th ta="right">Valor</Table.Th>
              <Table.Th>Situação</Table.Th>
              <Table.Th></Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {(data.data?.items ?? []).map((b) => (
              <Table.Tr key={b.id}>
                <Table.Td>{b.number}</Table.Td>
                <Table.Td c={b.overdue ? 'red.7' : undefined} fw={b.overdue ? 600 : undefined}>
                  {formatDay(b.dueDate)}
                </Table.Td>
                <Table.Td>
                  <Badge size="xs" variant="outline" color={b.kind === 'pagar' ? 'red' : 'green'} mr={6}>
                    {b.kind === 'pagar' ? 'Pagar' : 'Receber'}
                  </Badge>
                  {b.description}
                  <Text size="xs" c="dimmed">
                    {[b.supplierName ?? b.customerName, b.purchaseNumber ? `Compra nº ${b.purchaseNumber}` : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </Table.Td>
                <Table.Td>{b.categoryLabel}</Table.Td>
                <Table.Td ta="right">{formatMoney(b.amountCents)}</Table.Td>
                <Table.Td>
                  <Badge variant="light" color={b.overdue ? 'red' : STATUS_COLOR[b.status]}>
                    {b.overdue ? 'Vencida' : BILL_STATUSES[b.status]}
                  </Badge>
                  {b.status === 'pago' && (
                    <Text size="xs" c="dimmed">
                      {formatDateTime(b.paidAt)} · {b.paidMethodName} · {b.paidVia === 'caixa' ? 'caixa' : 'conta bancária'}
                    </Text>
                  )}
                  {b.status === 'cancelado' && (
                    <Text size="xs" c="dimmed">
                      {b.cancelReason}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>
                  <Group gap={4} justify="flex-end" wrap="nowrap">
                    {b.status === 'aberto' && can('financeiro.lancar') && (
                      <Button
                        size="xs"
                        leftSection={<IconCash size={14} />}
                        onClick={() => setPaying(b)}
                        aria-label={`Quitar: conta ${b.number}`}
                      >
                        {b.kind === 'pagar' ? 'Pagar' : 'Receber'}
                      </Button>
                    )}
                    {b.status === 'aberto' && can('financeiro.editar') && (
                      <Tooltip label="Editar">
                        <ActionIcon variant="subtle" onClick={() => setEditing(b)} aria-label={`Editar: conta ${b.number}`}>
                          <IconPencil size={16} />
                        </ActionIcon>
                      </Tooltip>
                    )}
                    {b.status !== 'cancelado' && can('financeiro.editar') && (
                      <Tooltip label="Cancelar">
                        <ActionIcon
                          variant="subtle"
                          color="red"
                          onClick={() => setCancelling(b)}
                          aria-label={`Cancelar: conta ${b.number}`}
                        >
                          <IconX size={16} />
                        </ActionIcon>
                      </Tooltip>
                    )}
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))}
            {data.data && !data.data.items.length && (
              <Table.Tr>
                <Table.Td colSpan={7}>
                  <Text c="dimmed" ta="center" py="md">
                    Nenhuma conta.
                  </Text>
                </Table.Td>
              </Table.Tr>
            )}
          </Table.Tbody>
        </Table>
      </Card>
      {editing && <BillModal bill={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {paying && <PayModal bill={paying} onClose={() => setPaying(null)} />}
      {cancelling && <CancelBillModal bill={cancelling} onClose={() => setCancelling(null)} />}
    </Stack>
  );
}

function PaymentFields({
  via,
  setVia,
  methodId,
  setMethodId,
  paidOn,
  setPaidOn,
}: {
  via: 'caixa' | 'conta';
  setVia(v: 'caixa' | 'conta'): void;
  methodId: string | null;
  setMethodId(v: string | null): void;
  paidOn?: string;
  setPaidOn?(v: string): void;
}) {
  const methods = useMethods();
  return (
    <>
      <SegmentedControl
        fullWidth
        value={via}
        onChange={(v) => setVia(v as 'caixa' | 'conta')}
        data={[
          { value: 'caixa', label: BILL_PAID_VIA.caixa },
          { value: 'conta', label: BILL_PAID_VIA.conta },
        ]}
      />
      <Text size="xs" c="dimmed">
        {via === 'caixa'
          ? 'Lança no caixa aberto. Para desfazer, cancele o lançamento no caixa.'
          : 'Pago ou recebido pelo banco (boleto, PIX da conta, transferência). Não mexe no caixa.'}
      </Text>
      <Select
        label="Forma de pagamento"
        data={(methods.data ?? []).map((m) => ({ value: m.id, label: m.name }))}
        value={methodId}
        onChange={setMethodId}
        withAsterisk
      />
      {via === 'conta' && setPaidOn && (
        <TextInput type="date" label="Data do pagamento" value={paidOn} max={today()} onChange={(e) => setPaidOn(e.currentTarget.value)} />
      )}
    </>
  );
}

function BillModal({ bill, onClose }: { bill: BillDTO | null; onClose(): void }) {
  const refresh = useRefreshFinance();
  const requestId = useMemo(() => crypto.randomUUID(), []);
  const suppliers = useSuppliers();
  const [kind, setKind] = useState<BillKind>(bill?.kind ?? 'pagar');
  const [description, setDescription] = useState(bill?.description ?? '');
  const [category, setCategory] = useState<string | null>(bill?.category ?? null);
  const [supplierId, setSupplierId] = useState<string | null>(bill?.supplierId ?? null);
  const [amount, setAmount] = useState<number | null>(bill?.amountCents ?? null);
  const [dueDate, setDueDate] = useState(bill?.dueDate ?? today());
  const [notes, setNotes] = useState(bill?.notes ?? '');
  const [paid, setPaid] = useState(false);
  const [via, setVia] = useState<'caixa' | 'conta'>('conta');
  const [methodId, setMethodId] = useState<string | null>(null);
  const cats = kind === 'pagar' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES;
  const fromPurchase = !!bill?.purchaseId;
  const save = useMutation({
    mutationFn: () => {
      const data = {
        kind,
        description,
        category: category ?? '',
        supplierId: kind === 'pagar' ? supplierId : null,
        customerId: bill?.customerId ?? null,
        amountCents: amount ?? 0,
        dueDate,
        notes,
      };
      if (bill) {
        const input = schemas['bills.update'].safeParse({ id: bill.id, version: bill.version, data });
        if (!input.success) throw new Error(input.error.issues[0]?.message ?? 'Confira os dados.');
        return call('bills.update', input.data);
      }
      const input = schemas['bills.create'].safeParse({ ...data, requestId, pay: paid ? { via, methodId } : null });
      if (!input.success) throw new Error(input.error.issues[0]?.message ?? 'Confira os dados.');
      return call('bills.create', input.data);
    },
    onSuccess: (b) => {
      notify.ok(`Conta nº ${b.number} ${bill ? 'atualizada' : 'cadastrada'}.`);
      refresh();
      onClose();
    },
    onError: notify.error,
  });
  return (
    <Modal opened onClose={onClose} title={bill ? `Editar conta nº ${bill.number}` : 'Nova conta'} centered size="lg">
      <Stack>
        {!bill && (
          <SegmentedControl
            value={kind}
            onChange={(v) => {
              setKind(v as BillKind);
              setCategory(null);
            }}
            data={[
              { value: 'pagar', label: 'Conta a pagar' },
              { value: 'receber', label: 'Conta a receber' },
            ]}
          />
        )}
        <TextInput
          label="Descrição"
          withAsterisk
          value={description}
          onChange={(e) => setDescription(e.currentTarget.value)}
          maxLength={200}
          data-autofocus
        />
        <Group grow>
          <Select
            label="Categoria"
            withAsterisk
            data={Object.entries(cats).map(([value, label]) => ({ value, label }))}
            value={category}
            onChange={setCategory}
            disabled={fromPurchase}
          />
          {kind === 'pagar' && (
            <Select
              label="Fornecedor"
              data={(suppliers.data ?? []).map((s) => ({ value: s.id, label: s.name }))}
              value={supplierId}
              onChange={setSupplierId}
              searchable
              clearable
            />
          )}
        </Group>
        <Group grow>
          <MoneyInput label="Valor" withAsterisk value={amount} onChange={setAmount} disabled={fromPurchase} />
          <TextInput type="date" label="Vencimento" withAsterisk value={dueDate} onChange={(e) => setDueDate(e.currentTarget.value)} />
        </Group>
        <Textarea
          label="Observações"
          value={notes}
          onChange={(e) => setNotes(e.currentTarget.value)}
          autosize
          minRows={2}
          maxLength={1000}
        />
        {!bill && (
          <>
            <SegmentedControl
              value={paid ? 'sim' : 'nao'}
              onChange={(v) => setPaid(v === 'sim')}
              data={[
                { value: 'nao', label: 'Ainda em aberto' },
                { value: 'sim', label: kind === 'pagar' ? 'Já está paga' : 'Já foi recebida' },
              ]}
            />
            {paid && <PaymentFields via={via} setVia={setVia} methodId={methodId} setMethodId={setMethodId} />}
          </>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Voltar
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending}>
            Salvar
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function PayModal({ bill, onClose }: { bill: BillDTO; onClose(): void }) {
  const refresh = useRefreshFinance();
  const [via, setVia] = useState<'caixa' | 'conta'>('caixa');
  const [methodId, setMethodId] = useState<string | null>(null);
  const [paidOn, setPaidOn] = useState(today());
  const pay = useMutation({
    mutationFn: () => {
      if (!methodId) throw new Error('Escolha a forma de pagamento.');
      return call('bills.pay', { id: bill.id, version: bill.version, via, methodId, paidOn: via === 'conta' ? paidOn : undefined });
    },
    onSuccess: (b) => {
      notify.ok(`Conta nº ${b.number} ${b.kind === 'pagar' ? 'paga' : 'recebida'}.`);
      refresh();
      onClose();
    },
    onError: notify.error,
  });
  const title = `${bill.kind === 'pagar' ? 'Pagar' : 'Receber'} conta nº ${bill.number}`;
  return (
    <Modal opened onClose={onClose} title={title} centered>
      <Stack>
        <Text>
          {bill.description}: <strong>{formatMoney(bill.amountCents)}</strong> (vence em {formatDay(bill.dueDate)})
        </Text>
        <PaymentFields via={via} setVia={setVia} methodId={methodId} setMethodId={setMethodId} paidOn={paidOn} setPaidOn={setPaidOn} />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Voltar
          </Button>
          <Button onClick={() => pay.mutate()} loading={pay.isPending}>
            Confirmar
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function CancelBillModal({ bill, onClose }: { bill: BillDTO; onClose(): void }) {
  const refresh = useRefreshFinance();
  const [reason, setReason] = useState('');
  const cancel = useMutation({
    mutationFn: () => call('bills.cancel', { id: bill.id, version: bill.version, reason }),
    onSuccess: () => {
      notify.ok(`Conta nº ${bill.number} cancelada.`);
      refresh();
      onClose();
    },
    onError: notify.error,
  });
  return (
    <Modal opened onClose={onClose} title={`Cancelar conta nº ${bill.number}`} centered>
      <Stack>
        <Text size="sm">
          {bill.description}: {formatMoney(bill.amountCents)}. A conta não é apagada: fica cancelada com o motivo.
        </Text>
        <Textarea
          label="Motivo"
          withAsterisk
          value={reason}
          onChange={(e) => setReason(e.currentTarget.value)}
          maxLength={500}
          data-autofocus
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Voltar
          </Button>
          <Button color="red" onClick={() => cancel.mutate()} loading={cancel.isPending} disabled={reason.trim().length < 5}>
            Cancelar conta
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

// ---------------- Compras ----------------

function PurchasesTab() {
  const { can } = useSession();
  const [query, setQuery] = useState('');
  const q = useDebounced(query, 250);
  const [creating, setCreating] = useState(false);
  const [viewing, setViewing] = useState<PurchaseDTO | null>(null);
  const data = useQuery({ queryKey: ['purchases', q], queryFn: () => call('purchases.list', { query: q, limit: 500 }) });
  return (
    <Stack>
      <Group justify="space-between">
        <TextInput
          placeholder="Buscar fornecedor, nota fiscal, número"
          leftSection={<IconSearch size={16} />}
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          w={320}
        />
        {can('financeiro.lancar') && can('estoque.movimentar') && (
          <Button leftSection={<IconPlus size={16} />} onClick={() => setCreating(true)}>
            Nova compra
          </Button>
        )}
      </Group>
      <Card withBorder p={0}>
        <Table highlightOnHover verticalSpacing="xs" aria-label="Compras">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Nº</Table.Th>
              <Table.Th>Data</Table.Th>
              <Table.Th>Fornecedor</Table.Th>
              <Table.Th>Nota fiscal</Table.Th>
              <Table.Th ta="right">Total</Table.Th>
              <Table.Th>Pagamento</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {(data.data?.items ?? []).map((p) => (
              <Table.Tr key={p.id} style={{ cursor: 'pointer' }} onClick={() => setViewing(p)} aria-label={`Compra nº ${p.number}`}>
                <Table.Td>{p.number}</Table.Td>
                <Table.Td>{formatDay(p.purchasedOn)}</Table.Td>
                <Table.Td>{p.supplierName ?? '—'}</Table.Td>
                <Table.Td>{p.invoiceNumber ?? '—'}</Table.Td>
                <Table.Td ta="right">{formatMoney(p.totalCents)}</Table.Td>
                <Table.Td>
                  {p.status === 'cancelada' ? (
                    <Badge color="gray" variant="light">
                      Cancelada
                    </Badge>
                  ) : p.bill?.status === 'pago' ? (
                    <Badge color="green" variant="light">
                      Paga
                    </Badge>
                  ) : (
                    <Badge color={p.bill?.overdue ? 'red' : 'blue'} variant="light">
                      {p.bill?.overdue ? 'Vencida' : `A pagar até ${p.bill ? formatDay(p.bill.dueDate) : ''}`}
                    </Badge>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
            {data.data && !data.data.items.length && (
              <Table.Tr>
                <Table.Td colSpan={6}>
                  <Text c="dimmed" ta="center" py="md">
                    Nenhuma compra registrada.
                  </Text>
                </Table.Td>
              </Table.Tr>
            )}
          </Table.Tbody>
        </Table>
      </Card>
      {creating && <PurchaseModal onClose={() => setCreating(false)} />}
      {viewing && <PurchaseView purchase={viewing} onClose={() => setViewing(null)} />}
    </Stack>
  );
}

type Line = { key: string; productId: string | null; quantity: number | ''; unitCostCents: number | null };

function PurchaseModal({ onClose }: { onClose(): void }) {
  const refresh = useRefreshFinance();
  const requestId = useMemo(() => crypto.randomUUID(), []);
  const suppliers = useSuppliers();
  const products = useQuery({
    queryKey: ['products', 'all-active'],
    queryFn: () => call('products.list', { status: 'ativos', limit: 500 }),
  });
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [invoice, setInvoice] = useState('');
  const [purchasedOn, setPurchasedOn] = useState(today());
  const [lines, setLines] = useState<Line[]>([{ key: crypto.randomUUID(), productId: null, quantity: 1, unitCostCents: null }]);
  const [mode, setMode] = useState<'prazo' | 'pago'>('prazo');
  const [dueDate, setDueDate] = useState(addDays(today(), 30));
  const [via, setVia] = useState<'caixa' | 'conta'>('conta');
  const [methodId, setMethodId] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const total = lines.reduce((a, l) => a + (Number(l.quantity) || 0) * (l.unitCostCents ?? 0), 0);
  const setLine = (key: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const productOptions = (products.data?.items ?? []).map((p) => ({ value: p.id, label: p.name }));
  const save = useMutation({
    mutationFn: () => {
      const input = schemas['purchases.create'].safeParse({
        requestId,
        supplierId,
        invoiceNumber: invoice,
        purchasedOn,
        notes,
        items: lines.map((l) => ({ productId: l.productId, quantity: Number(l.quantity) || 0, unitCostCents: l.unitCostCents ?? 0 })),
        payment: mode === 'prazo' ? { mode, dueDate } : { mode, via, methodId },
      });
      if (!input.success) {
        const i = input.error.issues[0]!;
        throw new Error(
          i.path.includes('productId')
            ? 'Escolha o produto em todas as linhas.'
            : i.path.includes('methodId')
              ? 'Escolha a forma de pagamento.'
              : i.message,
        );
      }
      return call('purchases.create', input.data);
    },
    onSuccess: (p) => {
      notify.ok(`Compra nº ${p.number} registrada. As peças entraram no estoque.`);
      refresh();
      onClose();
    },
    onError: notify.error,
  });
  return (
    <Modal opened onClose={onClose} title="Nova compra" centered size="xl">
      <Stack>
        <Group grow>
          <Select
            label="Fornecedor"
            data={(suppliers.data ?? []).map((s) => ({ value: s.id, label: s.name }))}
            value={supplierId}
            onChange={setSupplierId}
            searchable
            clearable
          />
          <TextInput label="Nota fiscal" value={invoice} onChange={(e) => setInvoice(e.currentTarget.value)} maxLength={60} />
          <TextInput
            type="date"
            label="Data da compra"
            value={purchasedOn}
            max={today()}
            onChange={(e) => setPurchasedOn(e.currentTarget.value)}
          />
        </Group>
        <Table verticalSpacing={4} aria-label="Itens da compra">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Produto</Table.Th>
              <Table.Th w={110}>Quantidade</Table.Th>
              <Table.Th w={150}>Custo unitário</Table.Th>
              <Table.Th w={120} ta="right">
                Total
              </Table.Th>
              <Table.Th w={40}></Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {lines.map((l, i) => (
              <Table.Tr key={l.key}>
                <Table.Td>
                  <Select
                    aria-label={`Produto ${i + 1}`}
                    data={productOptions}
                    value={l.productId}
                    onChange={(v) => {
                      const p = products.data?.items.find((x) => x.id === v);
                      setLine(l.key, { productId: v, unitCostCents: l.unitCostCents ?? p?.costCents ?? null });
                    }}
                    searchable
                    nothingFoundMessage="Nenhum produto. Cadastre em Produtos."
                  />
                </Table.Td>
                <Table.Td>
                  <NumberInput
                    aria-label={`Quantidade ${i + 1}`}
                    min={1}
                    allowDecimal={false}
                    allowNegative={false}
                    value={l.quantity}
                    onChange={(v) => setLine(l.key, { quantity: v === '' ? '' : Number(v) })}
                  />
                </Table.Td>
                <Table.Td>
                  <MoneyInput
                    aria-label={`Custo unitário ${i + 1}`}
                    value={l.unitCostCents}
                    onChange={(v) => setLine(l.key, { unitCostCents: v })}
                  />
                </Table.Td>
                <Table.Td ta="right">{formatMoney((Number(l.quantity) || 0) * (l.unitCostCents ?? 0))}</Table.Td>
                <Table.Td>
                  {lines.length > 1 && (
                    <ActionIcon
                      variant="subtle"
                      color="red"
                      aria-label={`Remover linha ${i + 1}`}
                      onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                    >
                      <IconTrash size={16} />
                    </ActionIcon>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
        <Group justify="space-between">
          <Button
            variant="subtle"
            leftSection={<IconPlus size={16} />}
            onClick={() => setLines((ls) => [...ls, { key: crypto.randomUUID(), productId: null, quantity: 1, unitCostCents: null }])}
          >
            Adicionar produto
          </Button>
          <Text fw={700}>Total: {formatMoney(total)}</Text>
        </Group>
        <SegmentedControl
          value={mode}
          onChange={(v) => setMode(v as 'prazo' | 'pago')}
          data={[
            { value: 'prazo', label: 'A prazo (gera conta a pagar)' },
            { value: 'pago', label: 'Paga na hora' },
          ]}
        />
        {mode === 'prazo' ? (
          <TextInput type="date" label="Vencimento" value={dueDate} onChange={(e) => setDueDate(e.currentTarget.value)} w={200} />
        ) : (
          <PaymentFields via={via} setVia={setVia} methodId={methodId} setMethodId={setMethodId} />
        )}
        <Textarea
          label="Observações"
          value={notes}
          onChange={(e) => setNotes(e.currentTarget.value)}
          autosize
          minRows={2}
          maxLength={1000}
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Voltar
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending}>
            Registrar compra
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function PurchaseView({ purchase, onClose }: { purchase: PurchaseDTO; onClose(): void }) {
  const { can } = useSession();
  const refresh = useRefreshFinance();
  const [reason, setReason] = useState('');
  const [asking, setAsking] = useState(false);
  const cancel = useMutation({
    mutationFn: () => call('purchases.cancel', { id: purchase.id, version: purchase.version, reason }),
    onSuccess: () => {
      notify.ok(`Compra nº ${purchase.number} cancelada. As peças saíram do estoque.`);
      refresh();
      onClose();
    },
    onError: notify.error,
  });
  const p = purchase;
  return (
    <Modal opened onClose={onClose} title={`Compra nº ${p.number}`} centered size="lg">
      <Stack>
        <Text size="sm">
          {formatDay(p.purchasedOn)} · {p.supplierName ?? 'Sem fornecedor'}
          {p.invoiceNumber ? ` · NF ${p.invoiceNumber}` : ''} · registrada por {p.userName ?? '—'}
        </Text>
        <Table verticalSpacing={4}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Produto</Table.Th>
              <Table.Th ta="right">Qtd.</Table.Th>
              <Table.Th ta="right">Custo</Table.Th>
              <Table.Th ta="right">Total</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {p.items.map((i) => (
              <Table.Tr key={i.id}>
                <Table.Td>{i.productName}</Table.Td>
                <Table.Td ta="right">{i.quantity}</Table.Td>
                <Table.Td ta="right">{formatMoney(i.unitCostCents)}</Table.Td>
                <Table.Td ta="right">{formatMoney(i.totalCents)}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
        <Text fw={700} ta="right">
          Total: {formatMoney(p.totalCents)}
        </Text>
        {p.bill && (
          <Text size="sm">
            Conta a pagar nº {p.bill.number}:{' '}
            {p.bill.status === 'pago'
              ? `paga em ${formatDateTime(p.bill.paidAt)} (${p.bill.paidMethodName})`
              : BILL_STATUSES[p.bill.status].toLowerCase()}
            {p.bill.status === 'aberto' ? `, vence em ${formatDay(p.bill.dueDate)}` : ''}.
          </Text>
        )}
        {p.status === 'cancelada' && (
          <Alert color="gray">
            Cancelada em {formatDateTime(p.cancelledAt)} por {p.cancelledByName}: {p.cancelReason}
          </Alert>
        )}
        {p.status === 'registrada' && can('financeiro.editar') && can('estoque.movimentar') && (
          <>
            {asking ? (
              <Stack gap="xs">
                <Textarea
                  label="Motivo do cancelamento"
                  withAsterisk
                  value={reason}
                  onChange={(e) => setReason(e.currentTarget.value)}
                  maxLength={500}
                />
                <Group justify="flex-end">
                  <Button variant="default" onClick={() => setAsking(false)}>
                    Voltar
                  </Button>
                  <Button color="red" disabled={reason.trim().length < 5} loading={cancel.isPending} onClick={() => cancel.mutate()}>
                    Confirmar cancelamento
                  </Button>
                </Group>
              </Stack>
            ) : (
              <Group justify="flex-end">
                <Button color="red" variant="light" onClick={() => setAsking(true)}>
                  Cancelar compra
                </Button>
              </Group>
            )}
          </>
        )}
      </Stack>
    </Modal>
  );
}
