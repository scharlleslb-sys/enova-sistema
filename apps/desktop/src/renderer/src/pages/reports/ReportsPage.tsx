import { useMemo, useState } from 'react';
import { Alert, Button, Card, Group, Loader, SegmentedControl, Select, SimpleGrid, Table, Text, TextInput } from '@mantine/core';
import { useMutation, useQuery } from '@tanstack/react-query';
import { IconFileSpreadsheet, IconFileTypePdf } from '@tabler/icons-react';
import {
  addDays,
  formatDay,
  formatMoney,
  localDay,
  OS_STATUSES,
  PAYMENT_KINDS,
  REPORT_KINDS,
  REPORTS,
  TECH_REPORT_STATUSES,
  WARRANTY_STATUSES,
  type ReportCell,
  type ReportColumn,
  type ReportFilter,
  type ReportKind,
} from '@enova/contracts';
import { call } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { notify } from '../../lib/notify';
import { useSession } from '../../lib/session';
import { PageHeader } from '../../components/PageHeader';
import { CustomerPicker } from '../equipment/EquipmentForm';

const today = () => localDay(new Date());
const monthStart = (d: string) => `${d.slice(0, 7)}-01`;
const monthEnd = (d: string) => addDays(`${addDays(monthStart(d), 32).slice(0, 7)}-01`, -1);
const opts = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }));

function cell(col: ReportColumn, v: ReportCell | undefined) {
  if (v == null || v === '') return '';
  if (col.type === 'money') return formatMoney(Number(v));
  if (col.type === 'datetime') return formatDateTime(String(v));
  if (col.type === 'day') return formatDay(String(v));
  return String(v);
}

const numeric = (c: ReportColumn) => c.type === 'money' || c.type === 'int';

export function ReportsPage() {
  const { can } = useSession();
  const allowed = REPORT_KINDS.filter((k) => can(REPORTS[k].group === 'financeiro' ? 'relatorios.financeiros' : 'relatorios.operacionais'));
  const t = today();
  const [kind, setKind] = useState<ReportKind | null>(allowed[0] ?? null);
  const [from, setFrom] = useState(monthStart(t));
  const [to, setTo] = useState(t);
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [methodKind, setMethodKind] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [groupBy, setGroupBy] = useState<'mes' | 'dia'>('mes');
  const [dateBy, setDateBy] = useState<'entrada' | 'saida'>('entrada');

  const options = useQuery({ queryKey: ['reports', 'options'], queryFn: () => call('reports.options', {}), enabled: allowed.length > 0 });
  const def = kind ? REPORTS[kind] : null;
  const has = (f: string) => (def?.filters as readonly string[] | undefined)?.includes(f) ?? false;

  const filter = useMemo<ReportFilter | null>(() => {
    if (!kind || !from || !to || from > to) return null;
    const d = REPORTS[kind].filters as readonly string[];
    return {
      kind,
      from,
      to,
      customerId: d.includes('customer') ? customerId : null,
      userId: d.includes('user') ? userId : null,
      status: d.includes('osStatus') || d.includes('warrantyStatus') || d.includes('reportStatus') ? status : null,
      methodKind: d.includes('method') ? methodKind : null,
      category: d.includes('category') ? category : null,
      groupBy: d.includes('groupBy') ? groupBy : null,
      dateBy: d.includes('dateBy') ? dateBy : null,
    };
  }, [kind, from, to, customerId, userId, status, methodKind, category, groupBy, dateBy]);

  const report = useQuery({ queryKey: ['reports', 'run', filter], queryFn: () => call('reports.run', filter!), enabled: !!filter });
  const pdf = useMutation({
    mutationFn: () => call('reports.pdf', filter!),
    onSuccess: () => notify.ok('Relatório em PDF gerado e guardado na pasta Relatorios.'),
    onError: (e) => notify.error(e),
  });
  const csv = useMutation({
    mutationFn: () => call('reports.csv', filter!),
    onSuccess: () => notify.ok('Planilha gerada e guardada na pasta Relatorios. Ela abre no Excel.'),
    onError: (e) => notify.error(e),
  });

  if (!allowed.length || !kind || !def) {
    return (
      <>
        <PageHeader title="Relatórios" />
        <Alert color="gray">Seu usuário não tem permissão para ver relatórios.</Alert>
      </>
    );
  }

  const statusData = has('osStatus')
    ? OS_STATUSES.map((s) => ({ value: s.key, label: s.label }))
    : has('warrantyStatus')
      ? opts(WARRANTY_STATUSES)
      : has('reportStatus')
        ? opts(TECH_REPORT_STATUSES)
        : null;
  const categories = options.data?.categories[kind] ?? [];
  const last = addDays(monthStart(t), -1);
  const rep = report.data;

  return (
    <>
      <PageHeader
        title="Relatórios"
        description="Escolha o relatório, o período e os filtros. Dá para gerar o PDF ou a planilha do que está na tela."
      />
      <Card withBorder mb="md">
        <Group align="flex-end" wrap="wrap">
          <Select
            label="Relatório"
            w={280}
            allowDeselect={false}
            data={[
              {
                group: 'Financeiros',
                items: allowed.filter((k) => REPORTS[k].group === 'financeiro').map((k) => ({ value: k, label: REPORTS[k].title })),
              },
              {
                group: 'Operacionais',
                items: allowed.filter((k) => REPORTS[k].group === 'operacional').map((k) => ({ value: k, label: REPORTS[k].title })),
              },
            ].filter((g) => g.items.length)}
            value={kind}
            onChange={(v) => {
              setKind(v as ReportKind);
              setStatus(null);
              setCategory(null);
            }}
          />
          <TextInput
            type="date"
            label="De"
            value={from}
            max={to}
            onChange={(e) => e.currentTarget.value && setFrom(e.currentTarget.value)}
          />
          <TextInput
            type="date"
            label="Até"
            value={to}
            min={from}
            onChange={(e) => e.currentTarget.value && setTo(e.currentTarget.value)}
          />
          <Button.Group>
            <Button variant="default" onClick={() => (setFrom(monthStart(t)), setTo(t))}>
              Este mês
            </Button>
            <Button variant="default" onClick={() => (setFrom(monthStart(last)), setTo(monthEnd(last)))}>
              Mês passado
            </Button>
            <Button variant="default" onClick={() => (setFrom(`${t.slice(0, 4)}-01-01`), setTo(t))}>
              Este ano
            </Button>
          </Button.Group>
        </Group>
        <Text size="sm" c="dimmed" mt="xs">
          {def.description}
        </Text>
        {(has('customer') || has('user') || statusData || has('method') || has('category') || has('groupBy') || has('dateBy')) && (
          <Group align="flex-end" wrap="wrap" mt="sm">
            {has('dateBy') && (
              <SegmentedControl
                aria-label="Período pela data de"
                data={[
                  { value: 'entrada', label: 'Pela entrada' },
                  { value: 'saida', label: 'Pela saída' },
                ]}
                value={dateBy}
                onChange={(v) => setDateBy(v as 'entrada' | 'saida')}
              />
            )}
            {has('groupBy') && (
              <SegmentedControl
                aria-label="Agrupar"
                data={[
                  { value: 'mes', label: 'Por mês' },
                  { value: 'dia', label: 'Por dia' },
                ]}
                value={groupBy}
                onChange={(v) => setGroupBy(v as 'mes' | 'dia')}
              />
            )}
            {has('customer') && (
              <div style={{ width: 300 }}>
                <CustomerPicker label="Cliente" required={false} value={customerId} onChange={setCustomerId} />
              </div>
            )}
            {has('user') && (
              <Select
                label="Funcionário"
                clearable
                placeholder="Todos"
                w={220}
                data={(options.data?.users ?? []).map((u) => ({ value: u.id, label: u.name }))}
                value={userId}
                onChange={setUserId}
              />
            )}
            {statusData && (
              <Select label="Situação" clearable placeholder="Todas" w={220} data={statusData} value={status} onChange={setStatus} />
            )}
            {has('method') && (
              <Select
                label="Forma de pagamento"
                clearable
                placeholder="Todas"
                w={220}
                data={opts(PAYMENT_KINDS)}
                value={methodKind}
                onChange={setMethodKind}
              />
            )}
            {has('category') && (
              <Select
                label="Categoria"
                clearable
                searchable
                placeholder="Todas"
                w={240}
                data={categories}
                value={category}
                onChange={setCategory}
              />
            )}
          </Group>
        )}
      </Card>

      <Group justify="space-between" mb="sm">
        <Text size="sm" c="dimmed">
          {rep?.subtitle}
        </Text>
        <Group gap="xs">
          <Button
            variant="default"
            leftSection={<IconFileTypePdf size={16} />}
            disabled={!rep}
            loading={pdf.isPending}
            onClick={() => pdf.mutate()}
          >
            Gerar PDF
          </Button>
          <Button
            variant="default"
            leftSection={<IconFileSpreadsheet size={16} />}
            disabled={!rep}
            loading={csv.isPending}
            onClick={() => csv.mutate()}
          >
            Planilha (Excel)
          </Button>
        </Group>
      </Group>

      {report.isLoading && <Loader />}
      {report.isError && <Alert color="red">{String((report.error as Error).message)}</Alert>}
      {rep && (
        <>
          {rep.summary.length > 0 && (
            <SimpleGrid cols={{ base: 1, sm: 3 }} mb="md">
              {rep.summary.map((x) => (
                <Card key={x.label} withBorder padding="sm">
                  <Text size="xs" c="dimmed">
                    {x.label}
                  </Text>
                  <Text fw={700} size="lg">
                    {x.value}
                  </Text>
                </Card>
              ))}
            </SimpleGrid>
          )}
          <Card withBorder padding={0}>
            {rep.rows.length === 0 ? (
              <Text c="dimmed" p="md">
                Nenhum registro encontrado com esses filtros.
              </Text>
            ) : (
              <Table.ScrollContainer minWidth={700}>
                <Table striped highlightOnHover verticalSpacing="xs" aria-label={rep.title}>
                  <Table.Thead>
                    <Table.Tr>
                      {rep.columns.map((c) => (
                        <Table.Th key={c.key} style={{ textAlign: numeric(c) ? 'right' : 'left', whiteSpace: 'nowrap' }}>
                          {c.label}
                        </Table.Th>
                      ))}
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {rep.rows.map((r, i) => (
                      <Table.Tr key={i}>
                        {rep.columns.map((c) => (
                          <Table.Td
                            key={c.key}
                            style={{ textAlign: numeric(c) ? 'right' : 'left', whiteSpace: numeric(c) ? 'nowrap' : undefined }}
                          >
                            {cell(c, r[c.key])}
                          </Table.Td>
                        ))}
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                  {rep.totals && (
                    <Table.Tfoot>
                      <Table.Tr style={{ fontWeight: 700 }}>
                        {rep.columns.map((c, i) => (
                          <Table.Td key={c.key} style={{ textAlign: numeric(c) ? 'right' : 'left', whiteSpace: 'nowrap' }}>
                            {i === 0 ? `Totais (${rep.rows.length})` : c.total ? cell(c, rep.totals![c.key] ?? 0) : ''}
                          </Table.Td>
                        ))}
                      </Table.Tr>
                    </Table.Tfoot>
                  )}
                </Table>
              </Table.ScrollContainer>
            )}
          </Card>
        </>
      )}
    </>
  );
}
