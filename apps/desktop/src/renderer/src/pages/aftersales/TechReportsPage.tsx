import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Group,
  Image,
  Loader,
  Modal,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconCertificate, IconFileTypePdf, IconPlus, IconSearch, IconX } from '@tabler/icons-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  TECH_REPORT_FIELDS,
  TECH_REPORT_STATUSES,
  TECH_REPORT_STATUS_COLORS,
  techReportInputSchema,
  type TechReportDTO,
  type TechReportField,
  fillTemplate,
} from '@enova/contracts';
import { call } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { notify } from '../../lib/notify';
import { useSession } from '../../lib/session';
import { useSystemTexts } from '../../lib/texts';
import { useDebounced } from '../../lib/useDebounced';
import { PageHeader } from '../../components/PageHeader';
import { WhatsAppButton } from '../../components/WhatsAppButton';
import { CustomerPicker } from '../equipment/EquipmentForm';

/** Lista de laudos de um cliente, equipamento ou OS (usada nas telas de detalhe). */
export function ReportsTable({ filter }: { filter: { customerId?: string; equipmentId?: string; orderId?: string } }) {
  const navigate = useNavigate();
  const list = useQuery({
    queryKey: ['techReports', 'related', filter],
    queryFn: () => call('techReports.list', { ...filter, limit: 200 }),
  });
  if (list.isLoading) return <Loader size="sm" />;
  if (!list.data?.items.length)
    return (
      <Text size="sm" c="dimmed">
        Nenhum laudo técnico.
      </Text>
    );
  return (
    <Table highlightOnHover verticalSpacing="xs" aria-label="Laudos técnicos">
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Nº</Table.Th>
          <Table.Th>Situação</Table.Th>
          <Table.Th>Cliente / equipamento</Table.Th>
          <Table.Th>OS</Table.Th>
          <Table.Th>Técnico</Table.Th>
          <Table.Th>Emissão</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {list.data.items.map((r) => (
          <Table.Tr
            key={r.id}
            style={{ cursor: 'pointer' }}
            onClick={() => navigate(`/laudos/${r.id}`)}
            aria-label={`Laudo nº ${r.number}`}
          >
            <Table.Td fw={700}>{r.number}</Table.Td>
            <Table.Td>
              <Badge variant="light" color={TECH_REPORT_STATUS_COLORS[r.status]}>
                {TECH_REPORT_STATUSES[r.status]}
              </Badge>
            </Table.Td>
            <Table.Td>
              {r.customerName}
              <Text size="xs" c="dimmed">
                {r.equipmentLabel}
              </Text>
            </Table.Td>
            <Table.Td>{r.orderNumber ?? '—'}</Table.Td>
            <Table.Td>{r.technicianName}</Table.Td>
            <Table.Td>{r.issuedAt ? formatDateTime(r.issuedAt) : '—'}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

/** Laudos técnicos: lista com busca e criação de laudo avulso. */
export function TechReportsPage() {
  const { can } = useSession();
  const navigate = useNavigate();
  const [status, setStatus] = useState<'todos' | 'rascunho' | 'emitido' | 'cancelado'>('todos');
  const [query, setQuery] = useState('');
  const q = useDebounced(query, 250);
  const [creating, setCreating] = useState(false);
  const list = useQuery({
    queryKey: ['techReports', status, q],
    queryFn: () => call('techReports.list', { status, query: q, limit: 300 }),
  });
  return (
    <>
      <PageHeader
        title="Laudos técnicos"
        description="Laudos a partir de uma OS (botão na OS) ou avulsos. Depois de emitido, o laudo não muda: cancela-se e emite-se outro."
        actions={
          can('laudos.cadastrar') ? (
            <Button leftSection={<IconPlus size={16} />} onClick={() => setCreating(true)}>
              Novo laudo
            </Button>
          ) : undefined
        }
      />
      <Group mb="md">
        <SegmentedControl
          value={status}
          onChange={(v) => setStatus(v as typeof status)}
          data={[
            { value: 'todos', label: 'Todos' },
            { value: 'rascunho', label: 'Rascunhos' },
            { value: 'emitido', label: 'Emitidos' },
            { value: 'cancelado', label: 'Cancelados' },
          ]}
        />
        <TextInput
          placeholder="Buscar nº, cliente, defeito, técnico"
          leftSection={<IconSearch size={16} />}
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          w={320}
        />
      </Group>
      <Card withBorder p={0}>
        <Table highlightOnHover verticalSpacing="xs" aria-label="Laudos técnicos">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Nº</Table.Th>
              <Table.Th>Situação</Table.Th>
              <Table.Th>Cliente / equipamento</Table.Th>
              <Table.Th>OS</Table.Th>
              <Table.Th>Técnico</Table.Th>
              <Table.Th>Emissão</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {(list.data?.items ?? []).map((r) => (
              <Table.Tr
                key={r.id}
                style={{ cursor: 'pointer' }}
                onClick={() => navigate(`/laudos/${r.id}`)}
                aria-label={`Laudo nº ${r.number}`}
              >
                <Table.Td fw={700}>{r.number}</Table.Td>
                <Table.Td>
                  <Badge variant="light" color={TECH_REPORT_STATUS_COLORS[r.status]}>
                    {TECH_REPORT_STATUSES[r.status]}
                  </Badge>
                </Table.Td>
                <Table.Td>
                  {r.customerName}
                  <Text size="xs" c="dimmed">
                    {r.equipmentLabel}
                  </Text>
                </Table.Td>
                <Table.Td>{r.orderNumber ?? '—'}</Table.Td>
                <Table.Td>{r.technicianName}</Table.Td>
                <Table.Td>{r.issuedAt ? formatDateTime(r.issuedAt) : '—'}</Table.Td>
              </Table.Tr>
            ))}
            {list.data && !list.data.items.length && (
              <Table.Tr>
                <Table.Td colSpan={6}>
                  <Text c="dimmed" ta="center" py="md">
                    Nenhum laudo.
                  </Text>
                </Table.Td>
              </Table.Tr>
            )}
          </Table.Tbody>
        </Table>
      </Card>
      {creating && <NewReportModal onClose={() => setCreating(false)} />}
    </>
  );
}

function NewReportModal({ onClose }: { onClose(): void }) {
  const navigate = useNavigate();
  const { session } = useSession();
  const requestId = useMemo(() => crypto.randomUUID(), []);
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [equipmentId, setEquipmentId] = useState<string | null>(null);
  const equipment = useQuery({
    queryKey: ['equipment', 'byCustomer', customerId],
    queryFn: () => call('equipment.list', { customerId: customerId!, limit: 200 }),
    enabled: !!customerId,
  });
  const create = useMutation({
    mutationFn: () =>
      call('techReports.create', {
        requestId,
        data: techReportInputSchema.parse({ customerId, equipmentId, technicianName: session?.user.name ?? 'Técnico' }),
      }),
    onSuccess: (r) => {
      notify.ok(`Laudo nº ${r.number} criado. Preencha e emita.`);
      navigate(`/laudos/${r.id}`);
    },
    onError: notify.error,
  });
  return (
    <Modal opened onClose={onClose} title="Novo laudo técnico" centered>
      <Stack>
        <Text size="sm" c="dimmed">
          Para um laudo de uma OS, abra a OS e use o botão "Criar laudo técnico": os dados vêm preenchidos.
        </Text>
        <CustomerPicker
          label="Cliente"
          value={customerId}
          onChange={(v) => {
            setCustomerId(v);
            setEquipmentId(null);
          }}
        />
        <Select
          label="Equipamento"
          withAsterisk
          disabled={!customerId}
          data={(equipment.data?.items ?? []).map((e) => ({
            value: e.id,
            label: [e.brand, e.model, e.serialNumber].filter(Boolean).join(' · ') || e.type,
          }))}
          value={equipmentId}
          onChange={setEquipmentId}
          nothingFoundMessage="Este cliente não tem equipamentos cadastrados."
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Voltar
          </Button>
          <Button disabled={!customerId || !equipmentId} loading={create.isPending} onClick={() => create.mutate()}>
            Criar laudo
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

type Draft = Record<TechReportField, string> & { technicianName: string; photoIds: string[] };
const toDraft = (r: TechReportDTO): Draft => ({
  ...(Object.fromEntries((Object.keys(TECH_REPORT_FIELDS) as TechReportField[]).map((k) => [k, r[k] ?? ''])) as Record<
    TechReportField,
    string
  >),
  technicianName: r.technicianName,
  photoIds: r.photoIds,
});

/** Edição e emissão de um laudo. */
export function TechReportPage() {
  const { id } = useParams();
  const { can, status } = useSession();
  const texts = useSystemTexts();
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ['techReports', 'one', id], queryFn: () => call('techReports.get', { id: id! }) });
  const r = data.data;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [cancelling, setCancelling] = useState(false);
  useEffect(() => {
    if (r) setDraft(toDraft(r));
  }, [r?.id, r?.version]);
  const photos = useQuery({
    queryKey: ['techReports', 'photos', r?.equipmentId, r?.orderId],
    queryFn: () => call('techReports.photos', { equipmentId: r!.equipmentId, orderId: r!.orderId }),
    enabled: !!r,
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['techReports'] });
  const editable = r?.status === 'rascunho' && can('laudos.editar');
  const save = useMutation({
    mutationFn: () => call('techReports.update', { id: r!.id, version: r!.version, data: techReportInputSchema.parse({ ...r, ...draft }) }),
    onSuccess: () => {
      notify.ok('Laudo salvo.');
      refresh();
    },
    onError: notify.error,
  });
  const issue = useMutation({
    mutationFn: async () => {
      const saved = await call('techReports.update', {
        id: r!.id,
        version: r!.version,
        data: techReportInputSchema.parse({ ...r, ...draft }),
      });
      return call('techReports.issue', { id: saved.id, version: saved.version });
    },
    onSuccess: (x) => {
      notify.ok(`Laudo nº ${x.number} emitido.`);
      refresh();
    },
    onError: (e) => {
      refresh();
      notify.error(e);
    },
  });
  const pdf = useMutation({ mutationFn: () => call('techReports.pdf', { id: r!.id }), onError: notify.error });
  const customer = useQuery({
    queryKey: ['customer', r?.customerId],
    queryFn: () => call('customers.get', { id: r!.customerId }),
    enabled: !!r?.customerId && r.status === 'emitido',
  });
  if (!r || !draft) return <Loader />;
  const set = (k: keyof Draft, v: string | string[]) => setDraft({ ...draft, [k]: v });
  return (
    <>
      <PageHeader
        title={`Laudo técnico nº ${r.number}`}
        description={`${r.customerName} · ${r.equipmentLabel}`}
        actions={
          <Group>
            <Badge size="lg" variant="light" color={TECH_REPORT_STATUS_COLORS[r.status]}>
              {TECH_REPORT_STATUSES[r.status]}
            </Badge>
            {r.status === 'emitido' && customer.data && (
              <WhatsAppButton
                phone={customer.data.customer.whatsapp ?? customer.data.customer.phone}
                customerName={r.customerName}
                templates={[
                  {
                    key: 'laudo',
                    label: 'Laudo técnico (PDF)',
                    attachLabel: 'o PDF do laudo',
                    attach: () => call('techReports.pdf', { id: r.id, reveal: true }),
                    text: r.orderNumber
                      ? fillTemplate(texts.waLaudo, {
                          cliente: r.customerName.split(' ')[0],
                          empresa: status?.branding.companyName ?? 'nossa assistência',
                          os: String(r.orderNumber),
                          equipamento: r.equipmentLabel,
                        })
                      : `Olá, ${r.customerName.split(' ')[0]}!${status?.branding.companyName ? ` Aqui é da ${status.branding.companyName}.` : ''}\n\n` +
                        `Segue o laudo técnico nº ${r.number} (${r.equipmentLabel}), em PDF.\n\n` +
                        `Qualquer dúvida, estamos à disposição.`,
                  },
                ]}
              />
            )}
            {r.status !== 'rascunho' && (
              <Button variant="default" leftSection={<IconFileTypePdf size={16} />} loading={pdf.isPending} onClick={() => pdf.mutate()}>
                Laudo em PDF
              </Button>
            )}
            {r.status !== 'cancelado' && can('laudos.editar') && (
              <Button variant="light" color="red" leftSection={<IconX size={16} />} onClick={() => setCancelling(true)}>
                Cancelar laudo
              </Button>
            )}
          </Group>
        }
      />
      <Text size="sm" c="dimmed" mb="md">
        {r.orderNumber && r.orderId ? (
          <>
            Referente à <Link to={`/os/${r.orderId}`}>OS nº {r.orderNumber}</Link> ·{' '}
          </>
        ) : null}
        Criado em {formatDateTime(r.createdAt)}
        {r.createdByName ? ` por ${r.createdByName}` : ''}
        {r.issuedAt ? ` · Emitido em ${formatDateTime(r.issuedAt)} por ${r.issuedByName ?? ''}` : ''}
      </Text>
      {r.status === 'cancelado' && (
        <Alert color="red" mb="md" title="Laudo cancelado">
          {formatDateTime(r.cancelledAt)} por {r.cancelledByName}: {r.cancelReason}
        </Alert>
      )}
      <Card withBorder>
        <Stack>
          {(Object.keys(TECH_REPORT_FIELDS) as TechReportField[]).map((k) => (
            <Textarea
              key={k}
              label={TECH_REPORT_FIELDS[k]}
              withAsterisk={k === 'diagnosis' || k === 'opinion'}
              autosize
              minRows={k === 'configuration' || k === 'reportedDefect' ? 2 : 3}
              value={draft[k]}
              onChange={(e) => set(k, e.currentTarget.value)}
              readOnly={!editable}
            />
          ))}
          <TextInput
            label="Técnico responsável"
            withAsterisk
            value={draft.technicianName}
            onChange={(e) => set('technicianName', e.currentTarget.value)}
            readOnly={!editable}
          />
          <div>
            <Text fw={500} size="sm" mb={4}>
              Fotografias no laudo ({draft.photoIds.length})
            </Text>
            {!photos.data?.length ? (
              <Text size="sm" c="dimmed">
                Nenhuma foto do equipamento ou da OS. As fotos são adicionadas na tela do equipamento ou da OS.
              </Text>
            ) : (
              <SimpleGrid cols={{ base: 3, md: 6 }}>
                {photos.data.map((p) => {
                  const on = draft.photoIds.includes(p.id);
                  return (
                    <Card key={p.id} withBorder padding={4} style={{ opacity: on ? 1 : 0.55 }}>
                      {p.thumbDataUrl && <Image src={p.thumbDataUrl} h={80} fit="contain" alt="" />}
                      <Checkbox
                        mt={4}
                        size="xs"
                        label={p.description ?? 'Foto'}
                        checked={on}
                        disabled={!editable}
                        onChange={(e) =>
                          set('photoIds', e.currentTarget.checked ? [...draft.photoIds, p.id] : draft.photoIds.filter((x) => x !== p.id))
                        }
                      />
                    </Card>
                  );
                })}
              </SimpleGrid>
            )}
          </div>
          {editable && (
            <Group justify="flex-end">
              <Button variant="default" loading={save.isPending} onClick={() => save.mutate()}>
                Salvar rascunho
              </Button>
              {can('laudos.cadastrar') && (
                <Button leftSection={<IconCertificate size={16} />} loading={issue.isPending} onClick={() => issue.mutate()}>
                  Emitir laudo
                </Button>
              )}
            </Group>
          )}
        </Stack>
      </Card>
      {cancelling && <CancelReportModal report={r} onClose={() => setCancelling(false)} onDone={refresh} />}
    </>
  );
}

function CancelReportModal({ report, onClose, onDone }: { report: TechReportDTO; onClose(): void; onDone(): void }) {
  const [reason, setReason] = useState('');
  const cancel = useMutation({
    mutationFn: () => call('techReports.cancel', { id: report.id, version: report.version, reason }),
    onSuccess: () => {
      notify.ok(`Laudo nº ${report.number} cancelado.`);
      onDone();
      onClose();
    },
    onError: notify.error,
  });
  return (
    <Modal opened onClose={onClose} title={`Cancelar laudo nº ${report.number}`} centered>
      <Stack>
        <Text size="sm">O laudo não é apagado: fica cancelado com o motivo, e você pode criar outro.</Text>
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
          <Button color="red" disabled={reason.trim().length < 5} loading={cancel.isPending} onClick={() => cancel.mutate()}>
            Cancelar laudo
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
