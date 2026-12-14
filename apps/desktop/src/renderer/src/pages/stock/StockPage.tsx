import { useMemo, useState } from 'react';
import {
  ActionIcon,
  Badge,
  Button,
  Card,
  Group,
  Modal,
  NumberInput,
  Pagination,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Tabs,
  Text,
  Textarea,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconAdjustments, IconArrowDown, IconArrowUp, IconHistory, IconPencil, IconPlus, IconSearch } from '@tabler/icons-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  STOCK_CONSUME_EVENTS,
  STOCK_MOVEMENT_KINDS,
  STOCK_OUT_REASONS,
  formatDocument,
  formatMoney,
  formatPhone,
  schemas,
  supplierInputSchema,
  type StockConsumeEvent,
  type StockMovementKind,
  type StockProductDTO,
  type SupplierDTO,
  type SupplierInput,
} from '@enova/contracts';
import { call } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { notify } from '../../lib/notify';
import { useSession } from '../../lib/session';
import { useDebounced } from '../../lib/useDebounced';
import { PageHeader } from '../../components/PageHeader';
import { MoneyInput } from '../../components/MoneyInput';

type MoveKind = 'entrada' | 'saida' | 'ajuste';
const MOVE_TITLES: Record<MoveKind, string> = { entrada: 'Entrada no estoque', saida: 'Saída do estoque', ajuste: 'Ajuste de inventário' };

function useRefreshStock() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['stock'] });
    void qc.invalidateQueries({ queryKey: ['products'] });
    void qc.invalidateQueries({ queryKey: ['dashboard'] });
  };
}

/** Estoque: saldo por produto, movimentações e fornecedores. */
export function StockPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('aba') ?? 'produtos';
  return (
    <>
      <PageHeader title="Estoque" description="O estoque só muda por movimentação. Peças da OS saem do estoque no momento configurado." />
      <Tabs
        value={tab}
        onChange={(v) => {
          const p = new URLSearchParams(params);
          p.set('aba', v ?? 'produtos');
          setParams(p, { replace: true });
        }}
        keepMounted={false}
      >
        <Tabs.List mb="md">
          <Tabs.Tab value="produtos">Produtos</Tabs.Tab>
          <Tabs.Tab value="movimentacoes">Movimentações</Tabs.Tab>
          <Tabs.Tab value="fornecedores">Fornecedores</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="produtos">
          <ProductsTab />
        </Tabs.Panel>
        <Tabs.Panel value="movimentacoes">
          <MovementsTab />
        </Tabs.Panel>
        <Tabs.Panel value="fornecedores">
          <SuppliersTab />
        </Tabs.Panel>
      </Tabs>
    </>
  );
}

const PAGE = 50;

function ProductsTab() {
  const { can } = useSession();
  const refresh = useRefreshStock();
  const [params] = useSearchParams();
  const [filter, setFilter] = useState<'todos' | 'baixo' | 'negativo'>((params.get('filtro') as 'baixo' | 'negativo') ?? 'todos');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(query, 250);
  const [moving, setMoving] = useState<{ product: StockProductDTO; kind: MoveKind } | null>(null);
  const [history, setHistory] = useState<StockProductDTO | null>(null);
  const data = useQuery({
    queryKey: ['stock', 'overview', q, filter, page],
    queryFn: () => call('stock.overview', { query: q, filter, limit: PAGE, offset: (page - 1) * PAGE }),
    placeholderData: (p) => p,
  });
  const setRule = useMutation({
    mutationFn: (event: StockConsumeEvent) => call('stock.setConsumeOn', { event }),
    onSuccess: () => {
      notify.ok('Regra atualizada.');
      refresh();
    },
    onError: notify.error,
  });
  const d = data.data;
  const stat = (label: string, value: string, color?: string) => (
    <Card withBorder padding="sm">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text fw={700} fz="xl" c={color}>
        {value}
      </Text>
    </Card>
  );
  return (
    <Stack>
      {d && (
        <SimpleGrid cols={{ base: 1, md: 3 }}>
          {stat('Valor do estoque (pelo custo)', formatMoney(d.stockValueCents))}
          {stat('No mínimo ou abaixo', String(d.lowCount), d.lowCount ? 'orange.8' : undefined)}
          {stat('Com estoque negativo', String(d.negativeCount), d.negativeCount ? 'red.7' : undefined)}
        </SimpleGrid>
      )}
      <Card>
        <Group mb="md" align="flex-end">
          <TextInput
            placeholder="Pesquisar produto"
            aria-label="Pesquisar produto no estoque"
            leftSection={<IconSearch size={16} />}
            value={query}
            onChange={(e) => {
              setQuery(e.currentTarget.value);
              setPage(1);
            }}
            style={{ flex: 1 }}
          />
          <SegmentedControl
            value={filter}
            onChange={(v) => {
              setFilter(v as typeof filter);
              setPage(1);
            }}
            data={[
              { value: 'todos', label: 'Todos' },
              { value: 'baixo', label: 'Estoque baixo' },
              { value: 'negativo', label: 'Negativo' },
            ]}
          />
        </Group>
        <Table highlightOnHover verticalSpacing="xs" aria-label="Estoque por produto">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Produto</Table.Th>
              <Table.Th ta="right">Estoque</Table.Th>
              <Table.Th ta="right">Reservado em OS</Table.Th>
              <Table.Th ta="right">Mínimo</Table.Th>
              <Table.Th ta="right">Custo médio</Table.Th>
              <Table.Th>Fornecedor</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {(d?.items ?? []).map((p) => (
              <Table.Tr key={p.id}>
                <Table.Td>
                  <Text size="sm" fw={500}>
                    {p.name}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {[p.internalCode, p.category, p.active ? null : 'inativo'].filter(Boolean).join(' · ')}
                  </Text>
                </Table.Td>
                <Table.Td ta="right">
                  <Text fw={700} c={p.stockQty < 0 ? 'red.7' : p.lowStock ? 'orange.8' : undefined}>
                    {p.stockQty}
                  </Text>
                </Table.Td>
                <Table.Td ta="right">{p.reservedQty || '—'}</Table.Td>
                <Table.Td ta="right">{p.minStock || '—'}</Table.Td>
                <Table.Td ta="right">{p.costCents == null ? '—' : formatMoney(p.costCents)}</Table.Td>
                <Table.Td>{p.supplierName ?? '—'}</Table.Td>
                <Table.Td>
                  <Group gap={4} justify="flex-end" wrap="nowrap">
                    {can('estoque.movimentar') && (
                      <>
                        <Tooltip label="Entrada">
                          <ActionIcon
                            variant="subtle"
                            color="green"
                            aria-label={`Entrada: ${p.name}`}
                            onClick={() => setMoving({ product: p, kind: 'entrada' })}
                          >
                            <IconArrowDown size={16} />
                          </ActionIcon>
                        </Tooltip>
                        <Tooltip label="Saída">
                          <ActionIcon
                            variant="subtle"
                            color="red"
                            aria-label={`Saída: ${p.name}`}
                            onClick={() => setMoving({ product: p, kind: 'saida' })}
                          >
                            <IconArrowUp size={16} />
                          </ActionIcon>
                        </Tooltip>
                      </>
                    )}
                    {can('estoque.ajustar') && (
                      <Tooltip label="Ajuste de inventário">
                        <ActionIcon
                          variant="subtle"
                          aria-label={`Ajuste: ${p.name}`}
                          onClick={() => setMoving({ product: p, kind: 'ajuste' })}
                        >
                          <IconAdjustments size={16} />
                        </ActionIcon>
                      </Tooltip>
                    )}
                    <Tooltip label="Histórico">
                      <ActionIcon variant="subtle" color="gray" aria-label={`Histórico: ${p.name}`} onClick={() => setHistory(p)}>
                        <IconHistory size={16} />
                      </ActionIcon>
                    </Tooltip>
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
        {d && d.items.length === 0 && (
          <Text size="sm" c="dimmed" mt="sm">
            Nenhum produto encontrado.
          </Text>
        )}
        {(d?.total ?? 0) > PAGE && (
          <Group justify="center" mt="md">
            <Pagination total={Math.ceil(d!.total / PAGE)} value={page} onChange={setPage} />
          </Group>
        )}
      </Card>
      {d && can('configuracoes.editar') && (
        <Card>
          <Select
            label="Quando as peças lançadas na OS saem do estoque"
            description="Lançar a peça no orçamento não baixa o estoque. Na OS também dá para usar o botão “Dar baixa agora”."
            data={Object.entries(STOCK_CONSUME_EVENTS).map(([value, label]) => ({ value, label }))}
            value={d.consumeOn}
            onChange={(v) => v && setRule.mutate(v as StockConsumeEvent)}
            allowDeselect={false}
            maw={520}
          />
        </Card>
      )}
      {moving && <MoveModal product={moving.product} kind={moving.kind} onClose={() => setMoving(null)} onSaved={refresh} />}
      {history && (
        <Modal opened onClose={() => setHistory(null)} title={`Histórico: ${history.name}`} size="xl" centered>
          <MovementsTable productId={history.id} />
        </Modal>
      )}
    </Stack>
  );
}

function MoveModal({ product, kind, onClose, onSaved }: { product: StockProductDTO; kind: MoveKind; onClose(): void; onSaved(): void }) {
  const requestId = useMemo(() => crypto.randomUUID(), []);
  const suppliers = useQuery({ queryKey: ['suppliers'], queryFn: () => call('suppliers.list', {}), enabled: kind === 'entrada' });
  const [qty, setQty] = useState<number | ''>(kind === 'ajuste' ? product.stockQty : '');
  const [cost, setCost] = useState<number | null>(product.costCents);
  const [supplierId, setSupplierId] = useState<string | null>(product.supplierId);
  const [reasonKey, setReasonKey] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () => {
      const text =
        kind === 'saida' && reasonKey
          ? [STOCK_OUT_REASONS[reasonKey as keyof typeof STOCK_OUT_REASONS], reason].filter(Boolean).join(': ')
          : reason;
      const input = schemas['stock.move'].safeParse({
        requestId,
        productId: product.id,
        kind,
        quantity: qty === '' ? 0 : qty,
        unitCostCents: kind === 'entrada' ? cost : null,
        supplierId: kind === 'entrada' ? supplierId : null,
        reason: text || null,
      });
      if (!input.success) throw new Error(input.error.issues[0]?.message);
      return call('stock.move', input.data);
    },
    onSuccess: (m) => {
      notify.ok(`${STOCK_MOVEMENT_KINDS[m.kind]} registrada. Estoque de "${m.productName}": ${m.balanceAfter}.`);
      onSaved();
      onClose();
    },
    onError: notify.error,
  });
  return (
    <Modal opened onClose={onClose} title={MOVE_TITLES[kind]} centered>
      <Stack>
        <Text size="sm">
          <b>{product.name}</b> · estoque atual: <b>{product.stockQty}</b>
        </Text>
        <NumberInput
          label={kind === 'ajuste' ? 'Quantidade contada no inventário' : 'Quantidade'}
          withAsterisk
          min={0}
          allowDecimal={false}
          allowNegative={false}
          value={qty}
          onChange={(v) => setQty(v === '' ? '' : Number(v))}
          data-autofocus
        />
        {kind === 'entrada' && (
          <>
            <MoneyInput label="Custo unitário" description="Atualiza o custo médio do produto." value={cost} onChange={setCost} />
            <Select
              label="Fornecedor"
              data={(suppliers.data ?? []).map((s) => ({ value: s.id, label: s.name }))}
              value={supplierId}
              onChange={setSupplierId}
              searchable
              clearable
            />
          </>
        )}
        {kind === 'saida' && (
          <Select
            label="Motivo"
            withAsterisk
            data={Object.entries(STOCK_OUT_REASONS).map(([value, label]) => ({ value, label }))}
            value={reasonKey}
            onChange={setReasonKey}
          />
        )}
        <TextInput
          label={kind === 'saida' ? 'Detalhe' : kind === 'ajuste' ? 'Motivo do ajuste' : 'Observação'}
          withAsterisk={kind === 'ajuste'}
          value={reason}
          onChange={(e) => setReason(e.currentTarget.value)}
          maxLength={250}
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending}>
            Registrar
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function MovementsTab() {
  const [kind, setKind] = useState<string | null>(null);
  return (
    <Card>
      <Select
        label="Tipo"
        placeholder="Todos os tipos"
        data={Object.entries(STOCK_MOVEMENT_KINDS).map(([value, label]) => ({ value, label }))}
        value={kind}
        onChange={setKind}
        clearable
        maw={300}
        mb="md"
      />
      <MovementsTable kind={(kind as StockMovementKind) ?? undefined} showProduct />
    </Card>
  );
}

function MovementsTable({ productId, kind, showProduct }: { productId?: string; kind?: StockMovementKind; showProduct?: boolean }) {
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const per = 50;
  const list = useQuery({
    queryKey: ['stock', 'movements', productId, kind, page],
    queryFn: () => call('stock.movements', { productId, kind, limit: per, offset: (page - 1) * per }),
    placeholderData: (p) => p,
  });
  const items = list.data?.items ?? [];
  if (!items.length)
    return (
      <Text size="sm" c="dimmed">
        Nenhuma movimentação.
      </Text>
    );
  return (
    <>
      <Table verticalSpacing="xs" aria-label="Movimentações de estoque">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Data</Table.Th>
            {showProduct && <Table.Th>Produto</Table.Th>}
            <Table.Th>Tipo</Table.Th>
            <Table.Th ta="right">Qtd.</Table.Th>
            <Table.Th ta="right">Estoque depois</Table.Th>
            <Table.Th>Detalhe</Table.Th>
            <Table.Th>Usuário</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {items.map((m) => (
            <Table.Tr key={m.id}>
              <Table.Td>{formatDateTime(m.occurredAt)}</Table.Td>
              {showProduct && <Table.Td>{m.productName}</Table.Td>}
              <Table.Td>{STOCK_MOVEMENT_KINDS[m.kind]}</Table.Td>
              <Table.Td ta="right" fw={600} c={m.quantity < 0 ? 'red.7' : 'green.8'}>
                {m.quantity > 0 ? `+${m.quantity}` : m.quantity}
              </Table.Td>
              <Table.Td ta="right">{m.balanceAfter}</Table.Td>
              <Table.Td>
                <Text size="sm">
                  {m.orderNumber != null && (
                    <Text span c="enova" style={{ cursor: 'pointer' }} onClick={() => navigate(`/os/${m.orderId}`)}>
                      OS nº {m.orderNumber}{' '}
                    </Text>
                  )}
                  {[
                    m.supplierName,
                    m.unitCostCents != null ? `custo ${formatMoney(m.unitCostCents)}` : null,
                    m.orderNumber == null ? m.reason : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </Table.Td>
              <Table.Td>{m.userName}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      {(list.data?.total ?? 0) > per && (
        <Group justify="center" mt="md">
          <Pagination total={Math.ceil(list.data!.total / per)} value={page} onChange={setPage} />
        </Group>
      )}
    </>
  );
}

function SuppliersTab() {
  const { can } = useSession();
  const qc = useQueryClient();
  const [query, setQuery] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [editing, setEditing] = useState<SupplierDTO | 'novo' | null>(null);
  const q = useDebounced(query, 200);
  const list = useQuery({
    queryKey: ['suppliers', q, showInactive],
    queryFn: () => call('suppliers.list', { query: q, includeInactive: showInactive }),
  });
  const editable = can('estoque.movimentar') || can('produtos.cadastrar') || can('financeiro.lancar');
  return (
    <Card>
      <Group mb="md" align="flex-end">
        <TextInput
          placeholder="Pesquisar fornecedor"
          aria-label="Pesquisar fornecedor"
          leftSection={<IconSearch size={16} />}
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          style={{ flex: 1 }}
        />
        <Switch label="Mostrar inativos" checked={showInactive} onChange={(e) => setShowInactive(e.currentTarget.checked)} />
        {editable && (
          <Button leftSection={<IconPlus size={16} />} onClick={() => setEditing('novo')}>
            Novo fornecedor
          </Button>
        )}
      </Group>
      {(list.data ?? []).length === 0 ? (
        <Text size="sm" c="dimmed">
          Nenhum fornecedor cadastrado.
        </Text>
      ) : (
        <Table highlightOnHover verticalSpacing="xs" aria-label="Fornecedores">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Nome</Table.Th>
              <Table.Th>CPF/CNPJ</Table.Th>
              <Table.Th>Contato</Table.Th>
              <Table.Th>Telefone</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {(list.data ?? []).map((s) => (
              <Table.Tr key={s.id}>
                <Table.Td>
                  {s.name}{' '}
                  {!s.active && (
                    <Badge size="xs" color="gray">
                      inativo
                    </Badge>
                  )}
                </Table.Td>
                <Table.Td>{s.document ? formatDocument(s.document) : '—'}</Table.Td>
                <Table.Td>{[s.contactName, s.email].filter(Boolean).join(' · ') || '—'}</Table.Td>
                <Table.Td>
                  {[s.phone, s.whatsapp]
                    .filter(Boolean)
                    .map((p) => formatPhone(p!))
                    .join(' / ') || '—'}
                </Table.Td>
                <Table.Td w={40}>
                  {editable && (
                    <ActionIcon variant="subtle" aria-label={`Editar ${s.name}`} onClick={() => setEditing(s)}>
                      <IconPencil size={16} />
                    </ActionIcon>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {editing && (
        <SupplierModal
          supplier={editing === 'novo' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => void qc.invalidateQueries({ queryKey: ['suppliers'] })}
        />
      )}
    </Card>
  );
}

const emptySupplier: SupplierInput = {
  name: '',
  document: null,
  contactName: null,
  phone: null,
  whatsapp: null,
  email: null,
  notes: null,
  active: true,
};

function SupplierModal({ supplier, onClose, onSaved }: { supplier: SupplierDTO | null; onClose(): void; onSaved(): void }) {
  const [v, setV] = useState<SupplierInput>(supplier ?? emptySupplier);
  const txt = (k: keyof SupplierInput) => (e: { currentTarget: { value: string } }) => setV({ ...v, [k]: e.currentTarget.value || null });
  const save = useMutation({
    mutationFn: () => {
      const data = supplierInputSchema.safeParse({ ...v, name: v.name ?? '' });
      if (!data.success) throw new Error(data.error.issues[0]?.message);
      return supplier
        ? call('suppliers.update', { id: supplier.id, version: supplier.version, data: data.data })
        : call('suppliers.create', data.data);
    },
    onSuccess: (s) => {
      notify.ok(`Fornecedor "${s.name}" salvo.`);
      onSaved();
      onClose();
    },
    onError: notify.error,
  });
  return (
    <Modal opened onClose={onClose} title={supplier ? 'Editar fornecedor' : 'Novo fornecedor'} centered size="lg">
      <Stack>
        <TextInput
          label="Nome"
          withAsterisk
          value={v.name}
          onChange={(e) => setV({ ...v, name: e.currentTarget.value })}
          maxLength={160}
          data-autofocus
        />
        <SimpleGrid cols={2}>
          <TextInput label="CPF ou CNPJ" value={v.document ?? ''} onChange={txt('document')} maxLength={20} />
          <TextInput label="Pessoa de contato" value={v.contactName ?? ''} onChange={txt('contactName')} maxLength={120} />
          <TextInput label="Telefone" value={v.phone ?? ''} onChange={txt('phone')} maxLength={20} />
          <TextInput label="WhatsApp" value={v.whatsapp ?? ''} onChange={txt('whatsapp')} maxLength={20} />
        </SimpleGrid>
        <TextInput label="E-mail" value={v.email ?? ''} onChange={txt('email')} maxLength={160} />
        <Textarea label="Observações" value={v.notes ?? ''} onChange={txt('notes')} maxLength={2000} autosize minRows={2} />
        {supplier && <Switch label="Ativo" checked={v.active} onChange={(e) => setV({ ...v, active: e.currentTarget.checked })} />}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending}>
            Salvar
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
