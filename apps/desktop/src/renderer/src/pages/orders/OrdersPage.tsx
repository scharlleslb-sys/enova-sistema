import { useState } from 'react';
import { Alert, Button, Card, Chip, Group, Loader, Pagination, SegmentedControl, Stack, Table, Text, TextInput } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { IconPlus, IconSearch } from '@tabler/icons-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { OS_STATUSES, addDays, formatPhone, localDay, type OsStatusKey } from '@enova/contracts';
import { call } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useSession } from '../../lib/session';
import { useDebounced } from '../../lib/useDebounced';
import { PageHeader } from '../../components/PageHeader';
import { OsStatusBadge } from '../../components/OsStatusBadge';

const PAGE = 30;
const FINAL: OsStatusKey[] = ['entregue', 'recusada', 'cancelada'];
const monthStart = (d: string) => `${d.slice(0, 7)}-01`;
const monthEnd = (d: string) => addDays(`${addDays(`${d.slice(0, 7)}-28`, 4).slice(0, 7)}-01`, -1);

/** Lista de OS. Os filtros ficam no endereço (/os?status=a,b&parada=1) para os cartões do Início abrirem já filtrado. */
export function OrdersPage() {
  const { can } = useSession();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const statuses = (params.get('status')?.split(',').filter(Boolean) ?? []) as OsStatusKey[];
  const staleOnly = params.get('parada') === '1';
  const from = params.get('de') ?? '';
  const to = params.get('ate') ?? '';
  // Sem escolha explícita: só status de saída marcados (Entregue, Recusada, Cancelada) → período pela data de saída.
  const onlyFinal = statuses.length > 0 && statuses.every((s) => FINAL.includes(s));
  const periodBy: 'entrada' | 'saida' =
    params.get('por') === 'saida' || params.get('por') === 'entrada'
      ? (params.get('por') as 'entrada' | 'saida')
      : onlyFinal
        ? 'saida'
        : 'entrada';
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(query, 250);

  const list = useQuery({
    queryKey: ['orders', q, statuses.join(','), staleOnly, from, to, periodBy, page],
    queryFn: () =>
      call('orders.list', {
        query: q,
        statuses: statuses.length ? statuses : undefined,
        staleOnly,
        periodFrom: from || undefined,
        periodTo: to || undefined,
        periodBy,
        limit: PAGE,
        offset: (page - 1) * PAGE,
      }),
    placeholderData: (prev) => prev,
  });

  const setStatuses = (next: string[]) => {
    const p = new URLSearchParams(params);
    if (next.length) p.set('status', next.join(','));
    else p.delete('status');
    setParams(p, { replace: true });
    setPage(1);
  };

  const setPeriod = (f: string, t: string) => {
    const p = new URLSearchParams(params);
    if (f) p.set('de', f);
    else p.delete('de');
    if (t) p.set('ate', t);
    else p.delete('ate');
    setParams(p, { replace: true });
    setPage(1);
  };
  const t0 = localDay(new Date());
  const lastMonth = addDays(monthStart(t0), -1);

  return (
    <>
      <PageHeader
        title="Ordens de Serviço"
        description="Pesquise pelo número da OS, cliente, telefone ou equipamento."
        actions={
          can('os.cadastrar') && (
            <Button leftSection={<IconPlus size={16} />} onClick={() => navigate('/os/nova')}>
              Nova OS
            </Button>
          )
        }
      />
      <Card>
        <TextInput
          placeholder="Pesquisar OS"
          aria-label="Pesquisar OS"
          leftSection={<IconSearch size={16} />}
          value={query}
          onChange={(e) => {
            setQuery(e.currentTarget.value);
            setPage(1);
          }}
          mb="sm"
          autoFocus
        />
        <Group mb="sm" align="flex-end" gap="xs">
          <SegmentedControl
            aria-label="Período pela data de"
            data={[
              { value: 'entrada', label: 'Entrada' },
              { value: 'saida', label: 'Saída' },
            ]}
            value={periodBy}
            onChange={(v) => {
              const p = new URLSearchParams(params);
              p.set('por', v);
              setParams(p, { replace: true });
              setPage(1);
            }}
          />
          <TextInput
            type="date"
            label={periodBy === 'saida' ? 'Saída de' : 'Entrada de'}
            aria-label="Período de"
            value={from}
            max={to || undefined}
            onChange={(e) => setPeriod(e.currentTarget.value, to)}
          />
          <TextInput
            type="date"
            label="Até"
            aria-label="Período até"
            value={to}
            min={from || undefined}
            onChange={(e) => setPeriod(from, e.currentTarget.value)}
          />
          <Button variant="default" onClick={() => setPeriod(monthStart(t0), monthEnd(t0))}>
            Este mês
          </Button>
          <Button variant="default" onClick={() => setPeriod(monthStart(lastMonth), lastMonth)}>
            Mês passado
          </Button>
          {(from || to) && (
            <Button variant="subtle" onClick={() => setPeriod('', '')}>
              Todas as datas
            </Button>
          )}
          {(from || to) && list.data && (
            <Text size="sm" c="dimmed" pb={8}>
              {list.data.total} OS no período
            </Text>
          )}
        </Group>
        <Chip.Group multiple value={statuses} onChange={setStatuses}>
          <Group gap={6} mb="md">
            {OS_STATUSES.map((s) => (
              <Chip key={s.key} value={s.key} size="xs" color={s.color} variant="outline" styles={{ label: { borderColor: s.color } }}>
                {s.label}
              </Chip>
            ))}
          </Group>
        </Chip.Group>
        {staleOnly && (
          <Alert color="orange" mb="md" withCloseButton onClose={() => (params.delete('parada'), setParams(params, { replace: true }))}>
            Mostrando só OS abertas sem mudança de status há 7 dias ou mais.
          </Alert>
        )}
        {list.isLoading ? (
          <Loader size="sm" />
        ) : !list.data?.items.length ? (
          <Text c="dimmed" size="sm">
            {q || statuses.length || staleOnly ? 'Nenhuma OS encontrada com estes filtros.' : 'Nenhuma OS aberta ainda.'}
          </Text>
        ) : (
          <>
            {window.enovaMobile ? (
              <Stack gap="xs">
                {list.data.items.map((o) => (
                  <Card key={o.id} withBorder padding="sm" style={{ cursor: 'pointer' }} onClick={() => navigate(`/os/${o.id}`)}>
                    <Group justify="space-between" wrap="nowrap" mb={4}>
                      <Text fw={700}>OS nº {o.number}</Text>
                      <OsStatusBadge status={o.status} size="sm" />
                    </Group>
                    <Text size="sm" fw={500}>
                      {o.customerName}
                    </Text>
                    <Text size="sm">{o.equipmentLabel}</Text>
                    <Text size="xs" c="dimmed" lineClamp={1}>
                      {o.reportedDefect}
                    </Text>
                    <Text size="xs" c="dimmed" mt={4}>
                      Entrada {formatDateTime(o.enteredAt)}
                      {o.leftAt ? ` · Saída ${formatDateTime(o.leftAt)}` : ''}
                    </Text>
                  </Card>
                ))}
              </Stack>
            ) : (
              <Table highlightOnHover verticalSpacing="sm">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Nº</Table.Th>
                    <Table.Th>Status</Table.Th>
                    <Table.Th>Cliente</Table.Th>
                    <Table.Th>Equipamento</Table.Th>
                    <Table.Th>Entrada</Table.Th>
                    <Table.Th>Saída</Table.Th>
                    <Table.Th>Sem mudança</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {list.data.items.map((o) => (
                    <Table.Tr key={o.id} style={{ cursor: 'pointer' }} onClick={() => navigate(`/os/${o.id}`)}>
                      <Table.Td fw={700}>{o.number}</Table.Td>
                      <Table.Td>
                        <OsStatusBadge status={o.status} />
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm" fw={500}>
                          {o.customerName}
                        </Text>
                        {o.customerPhone && (
                          <Text size="xs" c="dimmed">
                            {formatPhone(o.customerPhone)}
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm">{o.equipmentLabel}</Text>
                        <Text size="xs" c="dimmed" lineClamp={1} maw={320}>
                          {o.reportedDefect}
                        </Text>
                      </Table.Td>
                      <Table.Td>{formatDateTime(o.enteredAt)}</Table.Td>
                      <Table.Td>{o.leftAt ? formatDateTime(o.leftAt) : '—'}</Table.Td>
                      <Table.Td>
                        {FINAL.includes(o.status) ? (
                          '—'
                        ) : (
                          <Text size="sm" c={o.daysSinceChange >= 7 ? 'orange.8' : undefined} fw={o.daysSinceChange >= 7 ? 600 : undefined}>
                            {o.daysSinceChange === 0 ? 'hoje' : `${o.daysSinceChange} dia(s)`}
                          </Text>
                        )}
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
            <Group justify="space-between" mt="md">
              <Text size="sm" c="dimmed">
                {list.data.total} OS
              </Text>
              {list.data.total > PAGE && <Pagination total={Math.ceil(list.data.total / PAGE)} value={page} onChange={setPage} size="sm" />}
            </Group>
          </>
        )}
      </Card>
    </>
  );
}
