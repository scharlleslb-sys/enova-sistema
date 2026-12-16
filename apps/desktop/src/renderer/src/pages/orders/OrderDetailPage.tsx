import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Checkbox,
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  List,
  Loader,
  Modal,
  Radio,
  Select,
  SimpleGrid,
  Spoiler,
  Stack,
  Tabs,
  Text,
  Textarea,
  TextInput,
  Timeline,
  Title,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  IconArrowLeft,
  IconBuildingWarehouse,
  IconRefresh,
  IconClipboardCheck,
  IconFileTypePdf,
  IconHistory,
  IconCash,
  IconPaperclip,
  IconPhoto,
  IconReceipt,
  IconTool,
} from '@tabler/icons-react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  FINANCIAL_STATUS_COLORS,
  STOCK_CONSUME_EVENTS,
  FINANCIAL_STATUSES,
  fillTemplate,
  richTextToWhatsApp,
  type SystemTextsDTO,
  formatMoney,
  ACCESSORIES,
  CUSTOMER_KINDS,
  EQUIPMENT_CONFIG_FIELDS,
  EQUIPMENT_CONFIG_LABELS,
  EQUIPMENT_TYPES,
  GENERAL_CONDITIONS,
  INSPECTION_ITEMS,
  OS_STATUS_BY_KEY,
  formatDocument,
  formatPhone,
  type OsDetailDTO,
  type OsStatusKey,
} from '@enova/contracts';
import { WhatsAppButton, type WhatsAppTemplate } from '../../components/WhatsAppButton';
import { call } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { notify } from '../../lib/notify';
import { useSession } from '../../lib/session';
import { useSystemTexts } from '../../lib/texts';
import { OsStatusBadge } from '../../components/OsStatusBadge';
import { PhotosPanel } from '../equipment/PhotosPanel';
import { ItemsPanel } from './ItemsPanel';
import { QuotePanel } from './QuotePanel';
import { PaymentsPanel } from './PaymentsPanel';
import { RichTextField, toEditorHtml } from '../../components/RichTextField';
import { MoneyInput } from '../../components/MoneyInput';
import { AttachmentsPanel } from './AttachmentsPanel';
import { NfsePanel } from './NfsePanel';

function Field({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text size="sm">{value || '—'}</Text>
    </div>
  );
}

export function OrderDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const session = useSession();
  const texts = useSystemTexts();
  const detail = useQuery({
    queryKey: ['order', id],
    queryFn: () => call('orders.get', { id }),
  });
  const [target, setTarget] = useState<OsStatusKey | null>(null);
  const [reopening, setReopening] = useState(false);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['order', id] });
    void qc.invalidateQueries({ queryKey: ['orders'] });
    void qc.invalidateQueries({ queryKey: ['dashboard'] });
    void qc.invalidateQueries({ queryKey: ['cash'] });
    void qc.invalidateQueries({ queryKey: ['stock'] });
    void qc.invalidateQueries({ queryKey: ['products'] });
  };

  const print = useMutation({
    mutationFn: () => call('orders.print', { id }),
    onSuccess: () => {
      refresh();
      notify.ok('PDF da OS gerado e guardado na pasta OrdensServico.');
    },
    onError: notify.error,
  });

  const term = useMutation({
    mutationFn: () => call('orders.deliveryTerm', { id }),
    onSuccess: () => {
      refresh();
      notify.ok('Termo de entrega gerado e guardado na pasta OrdensServico.');
    },
    onError: notify.error,
  });

  if (detail.isLoading) return <Loader />;
  if (detail.isError || !detail.data) return <Alert color="red">Ordem de serviço não encontrada.</Alert>;
  const d = detail.data;
  const o = d.order;
  const final = o.status === 'entregue' || o.status === 'recusada' || o.status === 'cancelada';

  return (
    <>
      <Anchor size="sm" onClick={() => navigate('/os')} mb="xs" display="inline-flex" style={{ alignItems: 'center', gap: 4 }}>
        <IconArrowLeft size={14} /> Ordens de Serviço
      </Anchor>
      <Group justify="space-between" align="flex-start" mb="lg">
        <Stack gap={4}>
          <Group gap="sm">
            <Title order={2}>OS nº {o.number}</Title>
            <OsStatusBadge status={o.status} size="lg" />
            {d.financial.status !== 'sem_valor' && (
              <Badge size="lg" variant="light" color={FINANCIAL_STATUS_COLORS[d.financial.status]}>
                {FINANCIAL_STATUSES[d.financial.status]}
                {d.financial.balanceCents ? ` · falta ${formatMoney(d.financial.balanceCents)}` : ''}
              </Badge>
            )}
          </Group>
          <Text size="sm" c="dimmed">
            Entrada em {formatDateTime(o.enteredAt)}
            {o.openedByName ? ` por ${o.openedByName}` : ''}
            {o.concludedAt ? ` · concluída em ${formatDateTime(o.concludedAt)}` : ''}
            {o.deliveredAt ? ` · entregue em ${formatDateTime(o.deliveredAt)} a ${o.deliveredTo}` : ''}
          </Text>
        </Stack>
        <Group gap="xs">
          <WhatsAppButton
            phone={d.customer.whatsapp ?? d.customer.phone}
            customerName={d.customer.name}
            templates={osWhatsAppTemplates(d, session.status?.branding.companyName ?? null, texts)}
            initialTemplate={
              o.status === 'aguardando_aprovacao'
                ? 'orcamento'
                : ['servico_concluido', 'cliente_avisado', 'pronta_para_retirada'].includes(o.status)
                  ? 'retirada'
                  : 'abertura'
            }
          />
          {final && session.can('os.reabrir') && (
            <Button variant="light" color="orange" leftSection={<IconRefresh size={16} />} onClick={() => setReopening(true)}>
              Reabrir OS
            </Button>
          )}
          {o.status === 'entregue' && (
            <Button variant="default" leftSection={<IconFileTypePdf size={16} />} onClick={() => term.mutate()} loading={term.isPending}>
              Termo de entrega
            </Button>
          )}
          <Button variant="default" leftSection={<IconFileTypePdf size={16} />} onClick={() => print.mutate()} loading={print.isPending}>
            Imprimir OS
          </Button>
        </Group>
      </Group>

      {(o.status === 'cancelada' || o.status === 'recusada') && (
        <Alert color="red" mb="md" title={`${o.status === 'recusada' ? 'Recusada' : 'Cancelada'} em ${formatDateTime(o.cancelledAt)}`}>
          {o.cancelReason}
        </Alert>
      )}

      {d.nextStatuses.length > 0 && (
        <Card mb="lg" padding="md">
          <Group gap="xs">
            <Text size="sm" fw={600} mr="xs">
              Mudar status para:
            </Text>
            {d.nextStatuses.map((s) => (
              <Button
                key={s}
                size="xs"
                color={OS_STATUS_BY_KEY[s].color}
                variant={s === 'cancelada' || s === 'recusada' ? 'outline' : 'filled'}
                onClick={() => setTarget(s)}
              >
                {OS_STATUS_BY_KEY[s].label}
              </Button>
            ))}
          </Group>
        </Card>
      )}

      <SimpleGrid cols={{ base: 1, md: 2 }} mb="lg">
        <Card>
          <Group justify="space-between" mb="xs">
            <Text fw={600}>Cliente</Text>
            <Anchor size="sm" onClick={() => navigate(`/clientes/${d.customer.id}`)}>
              Abrir ficha
            </Anchor>
          </Group>
          <SimpleGrid cols={2}>
            <Field label="Nome" value={d.customer.name} />
            <Field label={CUSTOMER_KINDS[d.customer.kind]} value={formatDocument(d.customer.document)} />
            <Field label="Telefone" value={formatPhone(d.customer.phone)} />
            <Field label="WhatsApp" value={formatPhone(d.customer.whatsapp)} />
          </SimpleGrid>
        </Card>
        <Card>
          <Group justify="space-between" mb="xs">
            <Text fw={600}>Equipamento</Text>
            <Anchor size="sm" onClick={() => navigate(`/equipamentos/${d.equipment.id}`)}>
              Abrir ficha
            </Anchor>
          </Group>
          <SimpleGrid cols={2}>
            <Field label={EQUIPMENT_TYPES[d.equipment.type]} value={[d.equipment.brand, d.equipment.model].filter(Boolean).join(' ')} />
            <Field label="Nº de série / TAG" value={[d.equipment.serialNumber, d.equipment.tag].filter(Boolean).join(' / ')} />
            {EQUIPMENT_CONFIG_FIELDS[d.equipment.type]
              .filter((f) => d.equipment[f])
              .map((f) => (
                <Field key={f} label={EQUIPMENT_CONFIG_LABELS[f]} value={d.equipment[f]} />
              ))}
            {d.equipment.password && <Field label="Senha do equipamento" value={d.equipment.password} />}
          </SimpleGrid>
        </Card>
      </SimpleGrid>

      <Tabs defaultValue="atendimento" keepMounted={false}>
        <Tabs.List mb="md">
          <Tabs.Tab value="atendimento" leftSection={<IconTool size={16} />}>
            Defeito e laudo
          </Tabs.Tab>
          <Tabs.Tab value="itens" leftSection={<IconReceipt size={16} />}>
            Orçamento ({d.items.length})
          </Tabs.Tab>
          <Tabs.Tab value="pagamentos" leftSection={<IconCash size={16} />}>
            Pagamentos ({d.payments.length})
          </Tabs.Tab>
          <Tabs.Tab value="avaliacao" leftSection={<IconClipboardCheck size={16} />}>
            Avaliação de entrada
          </Tabs.Tab>
          <Tabs.Tab value="fotos" leftSection={<IconPhoto size={16} />}>
            Fotos ({d.photos.length})
          </Tabs.Tab>
          <Tabs.Tab value="anexos" leftSection={<IconPaperclip size={16} />}>
            Anexos ({d.attachments.length})
          </Tabs.Tab>
          <Tabs.Tab value="historico" leftSection={<IconHistory size={16} />}>
            Histórico ({d.events.length})
          </Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="atendimento">
          <TextsCard detail={d} final={final} onSaved={refresh} />
          <InternalNotesCard detail={d} onSaved={refresh} />
        </Tabs.Panel>
        <Tabs.Panel value="itens">
          {d.stock.hasProducts && <StockStatus detail={d} onChange={refresh} />}
          <ItemsPanel
            orderId={o.id}
            items={d.items}
            totals={d.totals}
            editable={!final && session.can('os.editar')}
            onChange={refresh}
            summary={<QuotePanel detail={d} editable={!final && session.can('os.editar')} onChange={refresh} />}
          />
        </Tabs.Panel>
        <Tabs.Panel value="pagamentos">
          <PaymentsPanel detail={d} onChange={refresh} />
          <NfsePanel detail={d} onChange={refresh} />
        </Tabs.Panel>
        <Tabs.Panel value="avaliacao">
          <InspectionCard detail={d} />
        </Tabs.Panel>
        <Tabs.Panel value="fotos">
          <PhotosPanel
            equipmentId={d.equipment.id}
            orderId={o.id}
            photos={d.photos}
            editable={!final && session.can('os.editar')}
            canAdd={session.can('os.editar')}
          />
        </Tabs.Panel>
        <Tabs.Panel value="anexos">
          <AttachmentsPanel orderId={o.id} attachments={d.attachments} editable={session.can('os.editar')} />
        </Tabs.Panel>
        <Tabs.Panel value="historico">
          <EventsCard detail={d} />
        </Tabs.Panel>
      </Tabs>

      {target === 'entregue' ? (
        <DeliveryModal detail={d} onClose={() => setTarget(null)} onDone={refresh} />
      ) : (
        <StatusModal detail={d} target={target} onClose={() => setTarget(null)} onDone={refresh} />
      )}
      {reopening && <ReopenModal detail={d} onClose={() => setReopening(false)} onDone={refresh} />}
    </>
  );
}

/** Situação das peças da OS no estoque e o botão "Dar baixa agora". */
function StockStatus({ detail, onChange }: { detail: OsDetailDTO; onChange(): void }) {
  const session = useSession();
  const st = detail.stock;
  const o = detail.order;
  const release = useMutation({
    mutationFn: () => call('stock.releaseOrder', { orderId: o.id }),
    onSuccess: (r) => {
      notify.ok(`${r.moved} peça(s) baixada(s) do estoque.`);
      onChange();
    },
    onError: notify.error,
  });
  if (o.status === 'cancelada' || o.status === 'recusada' || detail.quote.status === 'recusado') return null;
  return (
    <Alert color={st.consumedAt ? 'green' : 'blue'} mb="md" icon={<IconBuildingWarehouse size={18} />}>
      <Group justify="space-between" gap="xs">
        <Text size="sm">
          {st.consumedAt
            ? `Peças baixadas do estoque em ${formatDateTime(st.consumedAt)}. Mudanças nas peças movimentam o estoque na hora.`
            : `As peças ainda estão no estoque. Elas saem ${STOCK_CONSUME_EVENTS[st.consumeOn].toLowerCase()}.`}
        </Text>
        {!st.consumedAt && session.can('os.editar') && (
          <Button size="xs" variant="light" onClick={() => release.mutate()} loading={release.isPending}>
            Dar baixa agora
          </Button>
        )}
      </Group>
    </Alert>
  );
}

const REOPEN_TARGETS = [
  'aguardando_avaliacao',
  'em_avaliacao',
  'aguardando_aprovacao',
  'servico_em_andamento',
  'aguardando_peca',
  'em_testes',
  'servico_concluido',
  'cliente_avisado',
  'pronta_para_retirada',
] as const;

function ReopenModal({ detail, onClose, onDone }: { detail: OsDetailDTO; onClose(): void; onDone(): void }) {
  const o = detail.order;
  const [to, setTo] = useState<(typeof REOPEN_TARGETS)[number]>(o.status === 'entregue' ? 'servico_em_andamento' : 'em_avaliacao');
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () => call('orders.reopen', { id: o.id, version: o.version, to, reason }),
    onSuccess: () => {
      notify.ok(`OS nº ${o.number} reaberta.`);
      onDone();
      onClose();
    },
    onError: notify.error,
  });
  return (
    <Modal opened onClose={onClose} title={`Reabrir OS nº ${o.number}`} centered>
      <Stack>
        <Text size="sm">
          A OS está {o.status === 'entregue' ? 'entregue' : o.status === 'recusada' ? 'recusada' : 'cancelada'}. O motivo fica no histórico
          da OS e na auditoria; nada é apagado.
        </Text>
        <Select
          label="Voltar para o status"
          data={REOPEN_TARGETS.map((k) => ({ value: k, label: OS_STATUS_BY_KEY[k].label }))}
          value={to}
          onChange={(v) => v && setTo(v as typeof to)}
          allowDeselect={false}
        />
        <Textarea
          label="Motivo da reabertura"
          withAsterisk
          value={reason}
          onChange={(e) => setReason(e.currentTarget.value)}
          maxLength={1000}
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Voltar
          </Button>
          <Button color="orange" onClick={() => save.mutate()} loading={save.isPending} disabled={reason.trim().length < 5}>
            Reabrir OS
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function TextsCard({ detail, final, onSaved }: { detail: OsDetailDTO; final: boolean; onSaved(): void }) {
  const session = useSession();
  const o = detail.order;
  const editable = !final && session.can('os.editar');
  const form = useForm({
    initialValues: {
      reportedDefect: o.reportedDefect,
      diagnosis: toEditorHtml(o.diagnosis),
      notes: o.notes ?? '',
    },
  });
  useEffect(() => {
    const v = {
      reportedDefect: o.reportedDefect,
      diagnosis: toEditorHtml(o.diagnosis),
      notes: o.notes ?? '',
    };
    form.setValues(v);
    form.resetDirty(v);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o.version]);
  const save = useMutation({
    mutationFn: () =>
      call('orders.updateTexts', {
        id: o.id,
        version: o.version,
        ...form.values,
        diagnosis: form.values.diagnosis || null,
        notes: form.values.notes || null,
      }),
    onSuccess: () => {
      notify.ok('OS atualizada.');
      onSaved();
    },
    onError: notify.error,
  });
  const report = useMutation({
    mutationFn: () => call('orders.printReport', { id: o.id }),
    onSuccess: () => {
      notify.ok('Laudo em PDF gerado e aberto.');
      onSaved();
    },
    onError: notify.error,
  });

  return (
    <Card>
      <Stack>
        <Textarea
          label="Defeito relatado pelo cliente"
          description="O que o cliente informou na entrada."
          autosize
          minRows={2}
          readOnly={!editable}
          {...form.getInputProps('reportedDefect')}
        />
        <RichTextField
          label="Laudo técnico"
          description="O que o técnico constatou. Use negrito, cores, realce e tamanho de letra se quiser. Cada alteração fica no histórico."
          value={form.values.diagnosis}
          onChange={(html) => form.setFieldValue('diagnosis', html)}
          readOnly={!editable}
          resetKey={o.version}
          placeholder={editable ? undefined : 'Sem laudo registrado.'}
        />
        <Textarea label="Observações" autosize minRows={2} readOnly={!editable} {...form.getInputProps('notes')} />
        <Group justify="flex-end">
          <Button
            variant="default"
            leftSection={<IconFileTypePdf size={16} />}
            onClick={() => report.mutate()}
            loading={report.isPending}
            disabled={!o.diagnosis || form.isDirty()}
            title={form.isDirty() ? 'Salve o laudo antes de gerar o PDF.' : !o.diagnosis ? 'Escreva e salve o laudo primeiro.' : undefined}
          >
            Laudo em PDF
          </Button>
          {editable && (
            <Button onClick={() => save.mutate()} disabled={!form.isDirty()} loading={save.isPending}>
              Salvar
            </Button>
          )}
        </Group>
      </Stack>
    </Card>
  );
}

/** Observações só para técnicos: nunca saem em PDF, relatório, termo ou mensagem de WhatsApp. */
function InternalNotesCard({ detail, onSaved }: { detail: OsDetailDTO; onSaved(): void }) {
  const session = useSession();
  const o = detail.order;
  const editable = session.can('os.editar');
  const [text, setText] = useState(o.internalNotes ?? '');
  useEffect(() => setText(o.internalNotes ?? ''), [o.version, o.internalNotes]);
  const dirty = text.trim() !== (o.internalNotes ?? '');
  const save = useMutation({
    mutationFn: () => call('orders.updateInternalNotes', { id: o.id, version: o.version, internalNotes: text || null }),
    onSuccess: () => {
      notify.ok('Observações internas salvas.');
      onSaved();
    },
    onError: notify.error,
  });
  return (
    <Card mt="md" withBorder style={{ borderColor: 'var(--mantine-color-yellow-5)' }} bg="yellow.0">
      <Stack gap="xs">
        <Textarea
          label="Observações internas (só técnicos)"
          description="Não aparecem para o cliente: ficam fora de PDFs, relatórios, termos e mensagens de WhatsApp."
          autosize
          minRows={2}
          maxLength={4000}
          readOnly={!editable}
          value={text}
          onChange={(e) => setText(e.currentTarget.value)}
        />
        {editable && (
          <Group justify="flex-end">
            <Button onClick={() => save.mutate()} disabled={!dirty} loading={save.isPending}>
              Salvar observações internas
            </Button>
          </Group>
        )}
      </Stack>
    </Card>
  );
}

function InspectionCard({ detail }: { detail: OsDetailDTO }) {
  const i = detail.inspection;
  if (!i)
    return (
      <Card>
        <Text size="sm" c="dimmed">
          Sem avaliação registrada.
        </Text>
      </Card>
    );
  return (
    <Card>
      <Text size="sm" mb="xs">
        <strong>Estado geral:</strong> {GENERAL_CONDITIONS[i.generalCondition]}
      </Text>
      <SimpleGrid cols={{ base: 1, md: 2 }}>
        <div>
          <Text size="xs" c="dimmed">
            Observado na entrada
          </Text>
          {i.items.length ? (
            <List size="sm">
              {i.items.map((it) => (
                <List.Item key={it.key}>
                  {INSPECTION_ITEMS[it.key]}
                  {it.note ? `: ${it.note}` : ''}
                </List.Item>
              ))}
            </List>
          ) : (
            <Text size="sm">Nenhuma avaria observada.</Text>
          )}
        </div>
        <div>
          <Text size="xs" c="dimmed">
            Acessórios recebidos
          </Text>
          {i.accessories.length ? (
            <List size="sm">
              {i.accessories.map((a) => (
                <List.Item key={a.key}>
                  {ACCESSORIES[a.key]}
                  {a.note ? `: ${a.note}` : ''}
                </List.Item>
              ))}
            </List>
          ) : (
            <Text size="sm">Nenhum.</Text>
          )}
        </div>
      </SimpleGrid>
      {i.notes && (
        <Text size="sm" mt="sm">
          <strong>Observações:</strong> {i.notes}
        </Text>
      )}
      <Text size="xs" c="dimmed" mt="sm">
        Registrada em {formatDateTime(i.inspectedAt)}
        {i.inspectedByName ? ` por ${i.inspectedByName}` : ''}.
      </Text>
    </Card>
  );
}

function EventsCard({ detail }: { detail: OsDetailDTO }) {
  return (
    <Card>
      <Timeline bulletSize={14} lineWidth={2}>
        {detail.events.map((e) => {
          const color = e.toStatus ? OS_STATUS_BY_KEY[e.toStatus].color : 'var(--mantine-color-gray-5)';
          return (
            <Timeline.Item
              key={e.id}
              bullet={
                <span
                  style={{
                    display: 'block',
                    width: 14,
                    height: 14,
                    borderRadius: 7,
                    background: color,
                  }}
                />
              }
              title={<Text size="sm">{e.summary}</Text>}
            >
              <Text size="xs" c="dimmed">
                {formatDateTime(e.at)}
                {e.userName ? ` · ${e.userName}` : ''}
              </Text>
              {(e.before || e.after) && (
                <Spoiler
                  maxHeight={0}
                  showLabel="Ver antes e depois"
                  hideLabel="Ocultar"
                  mt={2}
                  styles={{
                    control: { fontSize: 'var(--mantine-font-size-xs)' },
                  }}
                >
                  <SimpleGrid cols={2} mt={4}>
                    <div>
                      <Text size="xs" c="dimmed">
                        Antes
                      </Text>
                      <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                        {e.before || '—'}
                      </Text>
                    </div>
                    <div>
                      <Text size="xs" c="dimmed">
                        Depois
                      </Text>
                      <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                        {e.after || '—'}
                      </Text>
                    </div>
                  </SimpleGrid>
                </Spoiler>
              )}
            </Timeline.Item>
          );
        })}
      </Timeline>
    </Card>
  );
}

function StatusModal({
  detail,
  target,
  onClose,
  onDone,
}: {
  detail: OsDetailDTO;
  target: OsStatusKey | null;
  onClose(): void;
  onDone(): void;
}) {
  const [note, setNote] = useState('');
  const [deliveredTo, setDeliveredTo] = useState('');
  const [fee, setFee] = useState<number | null>(null);
  const [receiveNow, setReceiveNow] = useState(true);
  const [methodId, setMethodId] = useState<string | null>(null);
  const requestId = useMemo(() => crypto.randomUUID(), [target]);
  const refuse = target === 'recusada';
  const texts = useSystemTexts();
  const [opinion, setOpinion] = useState('');
  const methods = useQuery({ queryKey: ['paymentMethods'], queryFn: () => call('paymentMethods.list'), enabled: refuse });
  useEffect(() => {
    setNote('');
    setDeliveredTo(detail.customer.name);
    setFee(null);
    setReceiveNow(true);
    setMethodId(null);
    setOpinion(texts.parecerRecusado);
  }, [target, detail.customer.name, texts.parecerRecusado]);
  const change = useMutation({
    mutationFn: async () => {
      const feeCents = refuse ? (fee ?? 0) : null;
      if (refuse && feeCents! > 0 && receiveNow && !methodId) throw new Error('Escolha a forma de pagamento da taxa de avaliação.');
      const saved = await call('orders.changeStatus', {
        id: detail.order.id,
        version: detail.order.version,
        to: target!,
        note: note || null,
        deliveredTo: target === 'entregue' || refuse ? deliveredTo : null,
        deliveryOpinion: refuse ? opinion.trim() || null : null,
        evaluationFeeCents: feeCents,
      });
      if (refuse && feeCents! > 0 && receiveNow && methodId)
        await call('payments.register', { orderId: saved.id, requestId, amountCents: feeCents!, methodId, confirmExcess: false });
      let termError: string | null = null;
      if (refuse)
        await call('orders.deliveryTerm', { id: saved.id }).catch((e: unknown) => {
          termError = e instanceof Error ? e.message : String(e);
        });
      return { saved, termError };
    },
    onSuccess: ({ saved: o, termError }) => {
      if (termError) notify.warn(`OS nº ${o.number} recusada, mas o termo de devolução não foi gerado: ${termError}`);
      else if (o.status === 'recusada')
        notify.ok(`OS nº ${o.number} recusada. Termo de devolução gerado e guardado na pasta OrdensServico.`);
      else notify.ok(`OS nº ${o.number}: ${OS_STATUS_BY_KEY[o.status].label}.`);
      onClose();
      onDone();
    },
    onError: notify.error,
  });
  if (!target) return null;
  const cancel = target === 'cancelada';
  return (
    <Modal
      opened
      onClose={onClose}
      title={cancel ? `Cancelar a OS nº ${detail.order.number}` : `Mudar status da OS nº ${detail.order.number}`}
      centered
    >
      <Stack>
        <Group gap="xs">
          <OsStatusBadge status={detail.order.status} />
          <Text>→</Text>
          <OsStatusBadge status={target} />
        </Group>
        {(target === 'entregue' || refuse) && (
          <TextInput
            label="Quem retirou o equipamento"
            value={deliveredTo}
            onChange={(e) => setDeliveredTo(e.currentTarget.value)}
            maxLength={160}
          />
        )}
        {refuse && (
          <>
            <MoneyInput
              label="Taxa de avaliação cobrada"
              description="Deixe em branco se não cobrar. A taxa vira o valor da OS."
              value={fee}
              onChange={setFee}
            />
            {!!fee && fee > 0 && (
              <>
                <Checkbox label="Receber a taxa agora" checked={receiveNow} onChange={(e) => setReceiveNow(e.currentTarget.checked)} />
                {receiveNow && (
                  <Select
                    label="Forma de pagamento"
                    data={(methods.data ?? []).map((m) => ({ value: m.id, label: m.name }))}
                    value={methodId}
                    onChange={setMethodId}
                    withAsterisk
                  />
                )}
              </>
            )}
          </>
        )}
        {refuse && (
          <Textarea
            label="Parecer técnico de entrega"
            description="Sai no termo de devolução. Texto padrão de Configurações › Textos padrão."
            autosize
            minRows={2}
            value={opinion}
            onChange={(e) => setOpinion(e.currentTarget.value)}
            maxLength={6000}
          />
        )}
        <Textarea
          label={cancel ? 'Justificativa do cancelamento' : refuse ? 'Motivo da recusa (opcional)' : 'Observação (opcional)'}
          withAsterisk={cancel}
          autosize
          minRows={2}
          value={note}
          onChange={(e) => setNote(e.currentTarget.value)}
          maxLength={1000}
          data-autofocus
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Voltar
          </Button>
          <Button
            color={OS_STATUS_BY_KEY[target].color}
            onClick={() => change.mutate()}
            loading={change.isPending}
            disabled={cancel && note.trim().length < 5}
          >
            {cancel ? 'Cancelar OS' : 'Confirmar'}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** Entrega: parecer técnico, conferência de valores, garantias e termo de entrega em PDF. */
function DeliveryModal({ detail, onClose, onDone }: { detail: OsDetailDTO; onClose(): void; onDone(): void }) {
  const o = detail.order;
  const f = detail.financial;
  const requestId = useMemo(() => crypto.randomUUID(), []);
  const texts = useSystemTexts();
  const [deliveredTo, setDeliveredTo] = useState(detail.customer.name);
  const [opinion, setOpinion] = useState(detail.quote.status === 'recusado' ? texts.parecerRecusado : texts.parecerReparado);
  const [mode, setMode] = useState<'receber' | 'pendente'>('receber');
  const [amount, setAmount] = useState<number | null>(f.balanceCents || null);
  const [methodId, setMethodId] = useState<string | null>(null);
  const methods = useQuery({ queryKey: ['paymentMethods'], queryFn: () => call('paymentMethods.list'), enabled: f.balanceCents > 0 });
  const pending = f.balanceCents > 0;

  const deliver = useMutation({
    mutationFn: async () => {
      let remaining = f.balanceCents;
      if (pending && mode === 'receber') {
        if (!methodId) throw new Error('Escolha a forma de pagamento.');
        if (!amount || amount <= 0) throw new Error('Informe o valor recebido.');
        if (amount > f.balanceCents) throw new Error(`O valor passa do que falta receber (${formatMoney(f.balanceCents)}).`);
        await call('payments.register', { orderId: o.id, requestId, amountCents: amount, methodId, confirmExcess: false });
        remaining -= amount;
        if (remaining > 0)
          throw new Error(
            `Pagamento registrado. Ainda faltam ${formatMoney(remaining)}: receba o restante ou escolha entregar com valor pendente.`,
          );
      }
      const fresh = await call('orders.get', { id: o.id });
      const saved = await call('orders.changeStatus', {
        id: o.id,
        version: fresh.order.version,
        to: 'entregue',
        deliveredTo,
        deliveryOpinion: opinion.trim(),
        acceptPending: pending && mode === 'pendente',
      });
      try {
        await call('orders.deliveryTerm', { id: o.id });
        return { saved, termError: null as string | null };
      } catch (e) {
        return { saved, termError: e instanceof Error ? e.message : String(e) };
      }
    },
    onSuccess: ({ saved, termError }) => {
      if (termError) notify.warn(`OS nº ${saved.number} entregue, mas o termo de entrega não foi gerado: ${termError}`);
      else notify.ok(`OS nº ${saved.number} entregue. Termo de entrega gerado e guardado na pasta OrdensServico.`);
      onClose();
      onDone();
    },
    onError: (e) => {
      notify.error(e);
      onDone();
    },
  });

  return (
    <Modal opened onClose={onClose} title={`Entregar a OS nº ${o.number}`} centered size="lg">
      <Stack>
        <TextInput
          label="Quem retirou o equipamento"
          value={deliveredTo}
          onChange={(e) => setDeliveredTo(e.currentTarget.value)}
          maxLength={160}
        />
        <Textarea
          label="Parecer técnico de entrega"
          description="Texto padrão de Configurações › Textos padrão. Complete se precisar: testes feitos e recomendações ao cliente."
          withAsterisk
          autosize
          minRows={3}
          value={opinion}
          onChange={(e) => setOpinion(e.currentTarget.value)}
          maxLength={6000}
          data-autofocus
        />
        <Card withBorder padding="sm">
          <Text fw={600} size="sm" mb={4}>
            Valores
          </Text>
          <SimpleGrid cols={3}>
            <Text size="sm">
              Valor final
              <br />
              <strong>{formatMoney(f.totalCents)}</strong>
            </Text>
            <Text size="sm">
              Pago
              <br />
              <strong>{formatMoney(f.paidCents)}</strong>
            </Text>
            <Text size="sm" c={pending ? 'red.7' : 'green.8'}>
              {pending ? 'Falta receber' : 'Saldo'}
              <br />
              <strong>{formatMoney(f.balanceCents)}</strong>
            </Text>
          </SimpleGrid>
          {pending ? (
            <Stack gap="xs" mt="sm">
              <Radio.Group value={mode} onChange={(v) => setMode(v as 'receber' | 'pendente')}>
                <Stack gap={6}>
                  <Radio value="receber" label="Receber agora" />
                  <Radio value="pendente" label="Entregar com valor pendente (o cliente paga depois)" />
                </Stack>
              </Radio.Group>
              {mode === 'receber' && (
                <SimpleGrid cols={2}>
                  <MoneyInput label="Valor recebido" withAsterisk value={amount} onChange={setAmount} />
                  <Select
                    label="Forma de pagamento"
                    withAsterisk
                    data={(methods.data ?? []).map((m) => ({ value: m.id, label: m.name }))}
                    value={methodId}
                    onChange={setMethodId}
                    allowDeselect={false}
                  />
                </SimpleGrid>
              )}
            </Stack>
          ) : (
            <Text size="sm" c="green.8" mt="xs">
              Todos os valores foram acertados.
            </Text>
          )}
        </Card>
        <Text size="sm" c="dimmed">
          Cada serviço e produto ganha a sua garantia, com o prazo do cadastro (ou o prazo padrão da empresa). Elas ficam registradas em
          Garantias e aparecem no termo de entrega.
        </Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Voltar
          </Button>
          <Button
            color={OS_STATUS_BY_KEY.entregue.color}
            loading={deliver.isPending}
            disabled={opinion.trim().length < 5}
            onClick={() => deliver.mutate()}
          >
            Entregar e gerar termo
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** Mensagens prontas de WhatsApp com os dados da OS. */
function osWhatsAppTemplates(d: OsDetailDTO, company: string | null, texts: SystemTextsDTO): WhatsAppTemplate[] {
  const o = d.order;
  const balance = d.financial.balanceCents;
  const vars = {
    cliente: d.customer.name.split(' ')[0],
    empresa: company ?? 'nossa assistência',
    os: String(o.number),
    equipamento: o.equipmentLabel,
    data_entrada: formatDateTime(o.enteredAt),
    defeito: o.reportedDefect,
    taxa_avaliacao: richTextToWhatsApp(texts.taxaAvaliacao),
    itens:
      d.items.map((i) => `• ${i.name}${i.quantity > 1 ? ` (${i.quantity}x)` : ''}: ${formatMoney(i.totalCents)}`).join('\n') ||
      '(sem itens lançados)',
    total: formatMoney(d.quote.finalCents),
    formas_pagamento: richTextToWhatsApp(d.quote.paymentTerms ?? texts.formasPagamento),
    valor_a_pagar: balance > 0 ? `Valor a pagar na retirada: ${formatMoney(balance)}.` : '',
  };
  const laudo: WhatsAppTemplate[] = o.diagnosis
    ? [
        {
          key: 'laudo',
          label: 'Laudo técnico (PDF)',
          attachLabel: 'o PDF do laudo',
          attach: () => call('orders.printReport', { id: o.id, reveal: true }),
          text: fillTemplate(texts.waLaudo, vars),
        },
      ]
    : [];
  return [
    ...laudo,
    { key: 'abertura', label: 'Abertura da OS', text: fillTemplate(texts.waAbertura, vars) },
    { key: 'orcamento', label: 'Orçamento', text: fillTemplate(texts.waOrcamento, vars) },
    ...(d.items.length
      ? [
          {
            key: 'orcamento-pdf',
            label: 'Orçamento (PDF)',
            attachLabel: 'o PDF do orçamento',
            attach: () => call('quotes.print', { orderId: o.id, reveal: true }),
            text: fillTemplate(texts.waOrcamentoPdf, vars),
          },
          { key: 'aprovacao', label: 'Perguntar sobre a aprovação do orçamento', text: fillTemplate(texts.waAprovacao, vars) },
        ]
      : []),
    { key: 'retirada', label: 'Serviço concluído, pode retirar', text: fillTemplate(texts.waRetirada, vars) },
  ];
}
