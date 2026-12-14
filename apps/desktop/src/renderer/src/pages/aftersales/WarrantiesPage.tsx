import { useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Group,
  Loader,
  Modal,
  NumberInput,
  Select,
  Stack,
  Table,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconFileTypePdf, IconPencil, IconPlus, IconSearch, IconSettings } from '@tabler/icons-react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  CLAIM_VERDICTS,
  WARRANTY_ITEM_KINDS,
  WARRANTY_STATUSES,
  WARRANTY_STATUS_COLORS,
  addDays,
  formatDay,
  localDay,
  type WarrantyDTO,
  type WarrantyDetailDTO,
  type WarrantyItemKind,
} from '@enova/contracts';
import { call } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { notify } from '../../lib/notify';
import { useSession } from '../../lib/session';
import { useDebounced } from '../../lib/useDebounced';
import { PageHeader } from '../../components/PageHeader';
import { CustomerPicker } from '../equipment/EquipmentForm';

type StatusFilter = 'todas' | 'vigente' | 'vencendo' | 'vencida' | 'em_analise' | 'encerrada';

function useRefresh() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['warranties'] });
    void qc.invalidateQueries({ queryKey: ['dashboard'] });
  };
}

function daysText(w: WarrantyDTO) {
  if (w.status === 'encerrada' || w.status === 'em_analise') return null;
  if (w.daysLeft < 0) return `vencida há ${-w.daysLeft} dia(s)`;
  if (w.daysLeft === 0) return 'vence hoje';
  return `faltam ${w.daysLeft} dia(s)`;
}

/** Tabela de garantias (página e telas de detalhe). Clique abre o detalhe. */
export function WarrantiesTable({
  filter,
  status = 'todas',
  query,
}: {
  filter?: { customerId?: string; equipmentId?: string; orderId?: string };
  status?: StatusFilter;
  query?: string;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const list = useQuery({
    queryKey: ['warranties', filter, status, query],
    queryFn: () => call('warranties.list', { ...filter, status, query, limit: 500 }),
  });
  if (list.isLoading) return <Loader size="sm" />;
  return (
    <>
      {!list.data?.items.length ? (
        <Text size="sm" c="dimmed" p="sm">
          Nenhuma garantia.
        </Text>
      ) : (
        <Table highlightOnHover verticalSpacing="xs" aria-label="Garantias">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Nº</Table.Th>
              <Table.Th>Situação</Table.Th>
              <Table.Th>Cobertura</Table.Th>
              <Table.Th>Cliente</Table.Th>
              <Table.Th>OS</Table.Th>
              <Table.Th>Início</Table.Th>
              <Table.Th>Vencimento</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {list.data.items.map((w) => (
              <Table.Tr key={w.id} style={{ cursor: 'pointer' }} onClick={() => setOpen(w.id)} aria-label={`Garantia nº ${w.number}`}>
                <Table.Td fw={700}>{w.number}</Table.Td>
                <Table.Td>
                  <Badge variant="light" color={WARRANTY_STATUS_COLORS[w.status]}>
                    {WARRANTY_STATUSES[w.status]}
                  </Badge>
                </Table.Td>
                <Table.Td>
                  {w.description}
                  <Text size="xs" c="dimmed">
                    {WARRANTY_ITEM_KINDS[w.itemKind]} · {w.days} dias
                  </Text>
                </Table.Td>
                <Table.Td>
                  {w.customerName}
                  {w.equipmentLabel && (
                    <Text size="xs" c="dimmed">
                      {w.equipmentLabel}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>{w.orderNumber ?? '—'}</Table.Td>
                <Table.Td>{formatDay(w.startDate)}</Table.Td>
                <Table.Td>
                  {formatDay(w.endDate)}
                  <Text size="xs" c={w.status === 'vigente' && w.daysLeft <= 7 ? 'orange.8' : 'dimmed'}>
                    {daysText(w)}
                  </Text>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {open && <WarrantyModal id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

/** Garantias: geradas na entrega da OS (itens com prazo) ou cadastradas à mão. */
export function WarrantiesPage() {
  const { can } = useSession();
  const [params] = useSearchParams();
  const [status, setStatus] = useState<StatusFilter>((params.get('situacao') as StatusFilter) ?? 'todas');
  const [query, setQuery] = useState('');
  const q = useDebounced(query, 250);
  const [creating, setCreating] = useState(false);
  const [terms, setTerms] = useState(false);
  return (
    <>
      <PageHeader
        title="Garantias"
        description="Criadas sozinhas quando a OS é entregue, para cada serviço ou produto com prazo de garantia."
        actions={
          <Group>
            {can('configuracoes.editar') && (
              <Button variant="default" leftSection={<IconSettings size={16} />} onClick={() => setTerms(true)}>
                Termos padrão
              </Button>
            )}
            {can('garantias.cadastrar') && (
              <Button leftSection={<IconPlus size={16} />} onClick={() => setCreating(true)}>
                Nova garantia
              </Button>
            )}
          </Group>
        }
      />
      <Group mb="md">
        <Select
          aria-label="Situação"
          w={200}
          value={status}
          onChange={(v) => setStatus((v as StatusFilter) ?? 'todas')}
          data={[
            { value: 'todas', label: 'Todas' },
            { value: 'vigente', label: 'Vigentes' },
            { value: 'vencendo', label: 'Vencendo em 7 dias' },
            { value: 'em_analise', label: 'Em análise' },
            { value: 'vencida', label: 'Vencidas' },
            { value: 'encerrada', label: 'Encerradas' },
          ]}
        />
        <TextInput
          placeholder="Buscar nº, cliente, serviço, OS"
          leftSection={<IconSearch size={16} />}
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          w={320}
        />
      </Group>
      <Card withBorder p={0}>
        <WarrantiesTable status={status} query={q} />
      </Card>
      {creating && <WarrantyFormModal onClose={() => setCreating(false)} />}
      {terms && <TermsModal onClose={() => setTerms(false)} />}
    </>
  );
}

function TermsModal({ onClose }: { onClose(): void }) {
  const data = useQuery({ queryKey: ['warranties', 'terms'], queryFn: () => call('warranties.terms') });
  const [text, setText] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => call('warranties.setTerms', { terms: text ?? data.data?.terms ?? '' }),
    onSuccess: () => {
      notify.ok('Termos da garantia salvos. Valem para as próximas garantias.');
      onClose();
    },
    onError: notify.error,
  });
  return (
    <Modal opened onClose={onClose} title="Termos padrão da garantia" centered size="lg">
      <Stack>
        <Textarea
          autosize
          minRows={6}
          value={text ?? data.data?.terms ?? ''}
          onChange={(e) => setText(e.currentTarget.value)}
          maxLength={4000}
        />
        <Text size="xs" c="dimmed">
          Saem no comprovante. Valem para as garantias criadas daqui em diante; as antigas guardam os termos da época.
        </Text>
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

function WarrantyFormModal({ warranty, onClose }: { warranty?: WarrantyDTO; onClose(): void }) {
  const refresh = useRefresh();
  const requestId = useMemo(() => crypto.randomUUID(), []);
  const [customerId, setCustomerId] = useState<string | null>(warranty?.customerId ?? null);
  const [equipmentId, setEquipmentId] = useState<string | null>(warranty?.equipmentId ?? null);
  const [itemKind, setItemKind] = useState<WarrantyItemKind>(warranty?.itemKind ?? 'servico');
  const [description, setDescription] = useState(warranty?.description ?? '');
  const [startDate, setStartDate] = useState(warranty?.startDate ?? localDay(new Date()));
  const [days, setDays] = useState<number | ''>(warranty?.days ?? 90);
  const [terms, setTerms] = useState(warranty?.terms ?? '');
  const [notes, setNotes] = useState(warranty?.notes ?? '');
  const equipment = useQuery({
    queryKey: ['equipment', 'byCustomer', customerId],
    queryFn: () => call('equipment.list', { customerId: customerId!, limit: 200 }),
    enabled: !!customerId && !warranty,
  });
  const save = useMutation({
    mutationFn: () => {
      const data = { itemKind, description, startDate, days: Number(days) || 0, terms: terms || null, notes };
      if (warranty) return call('warranties.update', { id: warranty.id, version: warranty.version, data });
      if (!customerId) throw new Error('Escolha o cliente.');
      return call('warranties.create', { ...data, requestId, customerId, equipmentId });
    },
    onSuccess: (w) => {
      notify.ok(`Garantia nº ${w.number} salva. Vence em ${formatDay(w.endDate)}.`);
      refresh();
      onClose();
    },
    onError: notify.error,
  });
  return (
    <Modal opened onClose={onClose} title={warranty ? `Editar garantia nº ${warranty.number}` : 'Nova garantia'} centered size="lg">
      <Stack>
        {!warranty && (
          <>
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
              disabled={!customerId}
              clearable
              data={(equipment.data?.items ?? []).map((e) => ({
                value: e.id,
                label: [e.brand, e.model, e.serialNumber].filter(Boolean).join(' · ') || e.type,
              }))}
              value={equipmentId}
              onChange={setEquipmentId}
            />
          </>
        )}
        <Group grow>
          <Select
            label="Tipo"
            data={Object.entries(WARRANTY_ITEM_KINDS).map(([value, label]) => ({ value, label }))}
            value={itemKind}
            onChange={(v) => setItemKind((v as WarrantyItemKind) ?? 'servico')}
          />
          <TextInput
            label="Serviço ou produto coberto"
            withAsterisk
            value={description}
            onChange={(e) => setDescription(e.currentTarget.value)}
            maxLength={300}
          />
        </Group>
        <Group grow>
          <TextInput type="date" label="Início" value={startDate} onChange={(e) => setStartDate(e.currentTarget.value)} />
          <NumberInput
            label="Prazo (dias)"
            min={1}
            max={3650}
            allowDecimal={false}
            value={days}
            onChange={(v) => setDays(v === '' ? '' : Number(v))}
          />
          <TextInput label="Vencimento" readOnly value={startDate && days ? formatDay(addDays(startDate, Number(days))) : ''} />
        </Group>
        <Textarea
          label="Termos"
          description={warranty ? undefined : 'Deixe em branco para usar os termos padrão.'}
          autosize
          minRows={3}
          value={terms}
          onChange={(e) => setTerms(e.currentTarget.value)}
          maxLength={4000}
        />
        <Textarea
          label="Observações"
          autosize
          minRows={2}
          value={notes}
          onChange={(e) => setNotes(e.currentTarget.value)}
          maxLength={2000}
        />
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

function WarrantyModal({ id, onClose }: { id: string; onClose(): void }) {
  const { can } = useSession();
  const refresh = useRefresh();
  const data = useQuery({ queryKey: ['warranties', 'one', id], queryFn: () => call('warranties.get', { id }) });
  const [editing, setEditing] = useState(false);
  const [complaint, setComplaint] = useState('');
  const [closing, setClosing] = useState(false);
  const [reason, setReason] = useState('');
  const pdf = useMutation({ mutationFn: () => call('warranties.pdf', { id }), onError: notify.error });
  const openClaim = useMutation({
    mutationFn: () => call('warranties.openClaim', { warrantyId: id, complaint }),
    onSuccess: () => {
      setComplaint('');
      notify.ok('Solicitação registrada. Garantia em análise.');
      refresh();
    },
    onError: notify.error,
  });
  const close = useMutation({
    mutationFn: (w: WarrantyDetailDTO) => call('warranties.close', { id, version: w.version, reason }),
    onSuccess: () => {
      notify.ok('Garantia encerrada.');
      setClosing(false);
      refresh();
    },
    onError: notify.error,
  });
  const w = data.data;
  const editable = !!w && w.status !== 'encerrada' && can('garantias.editar');
  return (
    <Modal opened onClose={onClose} title={w ? `Garantia nº ${w.number}` : 'Garantia'} centered size="xl">
      {!w ? (
        <Loader />
      ) : (
        <Stack>
          <Group justify="space-between">
            <Group>
              <Badge size="lg" variant="light" color={WARRANTY_STATUS_COLORS[w.status]}>
                {WARRANTY_STATUSES[w.status]}
              </Badge>
              <Text size="sm">{daysText(w)}</Text>
            </Group>
            <Group>
              <Button variant="default" leftSection={<IconFileTypePdf size={16} />} loading={pdf.isPending} onClick={() => pdf.mutate()}>
                Comprovante em PDF
              </Button>
              {editable && (
                <Button variant="default" leftSection={<IconPencil size={16} />} onClick={() => setEditing(true)}>
                  Editar
                </Button>
              )}
            </Group>
          </Group>
          <Card withBorder>
            <Text fw={600}>{w.description}</Text>
            <Text size="sm">
              {WARRANTY_ITEM_KINDS[w.itemKind]} · {w.customerName}
              {w.equipmentLabel ? ` · ${w.equipmentLabel}` : ''}
              {w.orderNumber && w.orderId ? (
                <>
                  {' · '}
                  <Link to={`/os/${w.orderId}`} onClick={onClose}>
                    OS nº {w.orderNumber}
                  </Link>
                </>
              ) : null}
            </Text>
            <Text size="sm">
              Início {formatDay(w.startDate)} · {w.days} dias · vence em <strong>{formatDay(w.endDate)}</strong>
            </Text>
            {w.terms && (
              <Text size="xs" c="dimmed" mt={6} style={{ whiteSpace: 'pre-wrap' }}>
                {w.terms}
              </Text>
            )}
            {w.notes && (
              <Text size="sm" mt={6}>
                <strong>Observações:</strong> {w.notes}
              </Text>
            )}
          </Card>
          {w.status === 'encerrada' && (
            <Alert color="gray">
              Encerrada em {formatDateTime(w.closedAt)} por {w.closedByName}: {w.closeReason}
            </Alert>
          )}
          <Title order={5}>Solicitações de garantia</Title>
          {w.claims.length === 0 && (
            <Text size="sm" c="dimmed">
              Nenhuma solicitação.
            </Text>
          )}
          {w.claims.map((c) => (
            <ClaimCard key={c.id} claim={c} editable={editable} onDone={refresh} />
          ))}
          {editable && w.openClaims === 0 && (
            <Card withBorder>
              <Textarea
                label="Nova solicitação: problema relatado pelo cliente"
                autosize
                minRows={2}
                value={complaint}
                onChange={(e) => setComplaint(e.currentTarget.value)}
                maxLength={3000}
              />
              {w.status === 'vencida' && (
                <Text size="xs" c="orange.8" mt={4}>
                  Esta garantia já venceu. A solicitação fica registrada, e a análise decide se é coberta.
                </Text>
              )}
              <Group justify="flex-end" mt="xs">
                <Button size="xs" disabled={complaint.trim().length < 5} loading={openClaim.isPending} onClick={() => openClaim.mutate()}>
                  Registrar solicitação
                </Button>
              </Group>
            </Card>
          )}
          {editable && w.openClaims === 0 && (
            <>
              {closing ? (
                <Group align="flex-end">
                  <TextInput
                    label="Motivo do encerramento"
                    value={reason}
                    onChange={(e) => setReason(e.currentTarget.value)}
                    style={{ flex: 1 }}
                    maxLength={500}
                  />
                  <Button variant="default" onClick={() => setClosing(false)}>
                    Voltar
                  </Button>
                  <Button color="red" disabled={reason.trim().length < 5} loading={close.isPending} onClick={() => close.mutate(w)}>
                    Encerrar
                  </Button>
                </Group>
              ) : (
                <Group justify="flex-end">
                  <Button variant="subtle" color="red" onClick={() => setClosing(true)}>
                    Encerrar garantia
                  </Button>
                </Group>
              )}
            </>
          )}
        </Stack>
      )}
      {editing && w && <WarrantyFormModal warranty={w} onClose={() => setEditing(false)} />}
    </Modal>
  );
}

function ClaimCard({ claim, editable, onDone }: { claim: WarrantyDetailDTO['claims'][number]; editable: boolean; onDone(): void }) {
  const [analysis, setAnalysis] = useState(claim.analysis ?? '');
  const [verdict, setVerdict] = useState<string | null>(null);
  const [resolution, setResolution] = useState('');
  const [closeWarranty, setCloseWarranty] = useState(false);
  const saveAnalysis = useMutation({
    mutationFn: () => call('warranties.updateClaim', { id: claim.id, analysis }),
    onSuccess: () => {
      notify.ok('Análise salva.');
      onDone();
    },
    onError: notify.error,
  });
  const conclude = useMutation({
    mutationFn: () =>
      call('warranties.concludeClaim', {
        id: claim.id,
        analysis,
        verdict: verdict as 'procedente' | 'improcedente',
        resolution,
        closeWarranty,
      }),
    onSuccess: () => {
      notify.ok('Parecer registrado.');
      onDone();
    },
    onError: notify.error,
  });
  const open = claim.status === 'aberta';
  return (
    <Card withBorder>
      <Text size="xs" c="dimmed">
        Aberta em {formatDateTime(claim.openedAt)}
        {claim.openedByName ? ` por ${claim.openedByName}` : ''}
        {claim.concludedAt ? ` · concluída em ${formatDateTime(claim.concludedAt)} por ${claim.concludedByName ?? ''}` : ''}
      </Text>
      <Text size="sm" mt={4} style={{ whiteSpace: 'pre-wrap' }}>
        <strong>Problema relatado:</strong> {claim.complaint}
      </Text>
      {!open ? (
        <>
          {claim.analysis && (
            <Text size="sm" mt={4} style={{ whiteSpace: 'pre-wrap' }}>
              <strong>Análise:</strong> {claim.analysis}
            </Text>
          )}
          <Text size="sm" mt={4}>
            <Badge variant="light" color={claim.verdict === 'procedente' ? 'green' : 'red'} mr={6}>
              {claim.verdict ? CLAIM_VERDICTS[claim.verdict] : ''}
            </Badge>
            {claim.resolution}
          </Text>
        </>
      ) : editable ? (
        <Stack gap="xs" mt="xs">
          <Textarea
            label="Análise técnica"
            autosize
            minRows={2}
            value={analysis}
            onChange={(e) => setAnalysis(e.currentTarget.value)}
            maxLength={6000}
          />
          <Group justify="flex-end">
            <Button size="xs" variant="default" loading={saveAnalysis.isPending} onClick={() => saveAnalysis.mutate()}>
              Salvar análise
            </Button>
          </Group>
          <Select
            label="Parecer"
            data={Object.entries(CLAIM_VERDICTS).map(([value, label]) => ({ value, label }))}
            value={verdict}
            onChange={setVerdict}
          />
          <Textarea
            label="O que foi feito / motivo"
            autosize
            minRows={2}
            value={resolution}
            onChange={(e) => setResolution(e.currentTarget.value)}
            maxLength={3000}
          />
          <Checkbox
            label="Encerrar a garantia junto (ex.: produto trocado)"
            checked={closeWarranty}
            onChange={(e) => setCloseWarranty(e.currentTarget.checked)}
          />
          <Group justify="flex-end">
            <Button
              size="xs"
              disabled={!verdict || resolution.trim().length < 5}
              loading={conclude.isPending}
              onClick={() => conclude.mutate()}
            >
              Concluir com parecer
            </Button>
          </Group>
        </Stack>
      ) : (
        <Text size="sm" c="orange.8" mt={4}>
          Em análise.
        </Text>
      )}
    </Card>
  );
}
