import { useEffect, useState } from 'react';
import {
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
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { useMutation } from '@tanstack/react-query';
import { IconCheck, IconFileTypePdf, IconPercentage, IconX } from '@tabler/icons-react';
import {
  APPROVAL_CHANNELS,
  formatMoney,
  formatPercent,
  QUOTE_STATUS_COLORS,
  QUOTE_STATUSES,
  schemas,
  type ApprovalChannel,
  type DiscountType,
  type OsDetailDTO,
  type QuoteDiscount,
} from '@enova/contracts';
import { call } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { notify } from '../../lib/notify';
import { useSession } from '../../lib/session';
import { useSystemTexts } from '../../lib/texts';
import { RichTextField, toEditorHtml } from '../../components/RichTextField';

/** Formas/condições de pagamento do orçamento: saem no PDF e na mensagem de WhatsApp do orçamento. */
function PaymentTermsField({ detail, editable, onSaved }: { detail: OsDetailDTO; editable: boolean; onSaved(): void }) {
  const texts = useSystemTexts();
  const saved = toEditorHtml(detail.quote.paymentTerms ?? texts.formasPagamento);
  const [html, setHtml] = useState(saved);
  useEffect(() => setHtml(saved), [saved, detail.order.version]);
  const save = useMutation({
    mutationFn: () =>
      call('quotes.setPaymentTerms', { orderId: detail.order.id, version: detail.order.version, paymentTerms: html || null }),
    onSuccess: () => (onSaved(), notify.ok('Formas de pagamento salvas.')),
    onError: notify.error,
  });
  return (
    <Stack gap={6} mt="md" pt="sm" style={{ borderTop: '1px solid var(--mantine-color-gray-3)' }}>
      <RichTextField
        label="Formas de pagamento"
        description={
          detail.quote.paymentTerms
            ? 'Texto próprio desta OS. Sai no PDF e no WhatsApp do orçamento. Apagar tudo e salvar volta ao texto padrão.'
            : 'Texto padrão (muda em Configurações › Textos padrão). Pode ajustar só para esta OS. Sai no PDF e no WhatsApp do orçamento.'
        }
        value={html}
        onChange={setHtml}
        readOnly={!editable}
        resetKey={`${detail.order.version}-${saved}`}
      />
      {editable && (
        <Group justify="flex-end">
          <Button size="xs" onClick={() => save.mutate()} disabled={html === saved} loading={save.isPending}>
            Salvar formas de pagamento
          </Button>
        </Group>
      )}
    </Stack>
  );
}

/** Composição do orçamento (descontos por grupo e geral) e decisão do cliente. */
export function QuotePanel({ detail, editable, onChange }: { detail: OsDetailDTO; editable: boolean; onChange(): void }) {
  const { can } = useSession();
  const q = detail.quote;
  const [discounts, setDiscounts] = useState(false);
  const [decision, setDecision] = useState<'aprovado' | 'recusado' | null>(null);
  const print = useMutation({
    mutationFn: () => call('quotes.print', { orderId: detail.order.id }),
    onSuccess: () => (onChange(), notify.ok('PDF do orçamento gerado.')),
    onError: notify.error,
  });

  const line = (label: string, value: number, negative = false, hint?: string) =>
    value ? (
      <Group justify="space-between">
        <Text size="sm" c="dimmed">
          {label}
          {hint ? ` (${hint})` : ''}
        </Text>
        <Text size="sm">{negative ? `− ${formatMoney(value)}` : formatMoney(value)}</Text>
      </Group>
    ) : null;
  const pct = (d: QuoteDiscount) => (d.type === 'percentual' && d.value ? formatPercent(d.value) : undefined);

  return (
    <Card>
      <Group justify="space-between" align="flex-start" wrap="nowrap">
        <Stack gap={6} style={{ flex: 1 }}>
          <Group gap="xs">
            <Text fw={600}>Orçamento</Text>
            <Badge color={QUOTE_STATUS_COLORS[q.status]} variant="light">
              {QUOTE_STATUSES[q.status]}
            </Badge>
          </Group>
          {(q.status === 'aprovado' || q.status === 'recusado') && (
            <Text size="sm">
              {q.status === 'aprovado' ? 'Aprovado' : 'Recusado'} por <strong>{q.customerName}</strong> ({APPROVAL_CHANNELS[q.channel!]}) em{' '}
              {formatDateTime(q.decidedAt)}
              {q.decidedByUser ? `, registrado por ${q.decidedByUser}` : ''}. Valor: {formatMoney(q.decidedTotalCents)}.
              {q.note ? ` ${q.note}` : ''}
            </Text>
          )}
          {q.status === 'alterado' && (
            <Alert color="orange" p="xs">
              Os valores mudaram depois da última decisão ({QUOTE_STATUSES.aprovado.toLowerCase()} ou recusado em{' '}
              {formatDateTime(q.decidedAt)}, {formatMoney(q.decidedTotalCents)}
              ). Registre de novo a decisão do cliente.
            </Alert>
          )}
          <Group gap="xs" mt={4}>
            {editable && (
              <Button size="xs" variant="default" leftSection={<IconPercentage size={14} />} onClick={() => setDiscounts(true)}>
                Descontos
              </Button>
            )}
            {editable && can('os.aprovar_orcamento') && (
              <>
                {q.status !== 'aprovado' && (
                  <Button
                    size="xs"
                    color="green"
                    leftSection={<IconCheck size={14} />}
                    onClick={() => setDecision('aprovado')}
                    disabled={!detail.items.length}
                  >
                    Registrar aprovação
                  </Button>
                )}
                {q.status !== 'recusado' && (
                  <Button
                    size="xs"
                    color="red"
                    variant="light"
                    leftSection={<IconX size={14} />}
                    onClick={() => setDecision('recusado')}
                    disabled={!detail.items.length}
                  >
                    Registrar recusa
                  </Button>
                )}
              </>
            )}
            <Button
              size="xs"
              variant="default"
              leftSection={<IconFileTypePdf size={14} />}
              onClick={() => print.mutate()}
              loading={print.isPending}
              disabled={!detail.items.length}
            >
              PDF do orçamento
            </Button>
          </Group>
        </Stack>
        <Stack gap={4} w={340}>
          {line('Subtotal de serviços', q.servicesGrossCents)}
          {line('Desconto nos serviços', q.servicesDiscountTotalCents, true, pct(q.discounts.services))}
          {line('Subtotal de produtos', q.productsGrossCents)}
          {line('Desconto nos produtos', q.productsDiscountTotalCents, true, pct(q.discounts.products))}
          {line('Desconto geral', q.generalDiscountCents, true, pct(q.discounts.general))}
          <Group justify="space-between" pt={4} style={{ borderTop: '1px solid var(--mantine-color-gray-3)' }}>
            <Text fw={700}>Total final</Text>
            <Text fw={700} fz="lg" aria-label="Total da OS">
              {formatMoney(q.finalCents)}
            </Text>
          </Group>
        </Stack>
      </Group>
      <PaymentTermsField detail={detail} editable={can('os.editar')} onSaved={onChange} />
      {discounts && <DiscountsModal detail={detail} onClose={() => setDiscounts(false)} onSaved={onChange} />}
      {decision && <DecisionModal detail={detail} decision={decision} onClose={() => setDecision(null)} onSaved={onChange} />}
    </Card>
  );
}

function DiscountField({ label, value, onChange }: { label: string; value: QuoteDiscount; onChange(v: QuoteDiscount): void }) {
  return (
    <Stack gap={4}>
      <Group justify="space-between">
        <Text size="sm" fw={500}>
          {label}
        </Text>
        <SegmentedControl
          size="xs"
          value={value.type}
          onChange={(t) => onChange({ type: t as DiscountType, value: 0 })}
          data={[
            { value: 'valor', label: 'R$' },
            { value: 'percentual', label: '%' },
          ]}
          aria-label={`Tipo: ${label}`}
        />
      </Group>
      <NumberInput
        aria-label={label}
        prefix={value.type === 'valor' ? 'R$ ' : undefined}
        suffix={value.type === 'percentual' ? ' %' : undefined}
        decimalSeparator=","
        thousandSeparator="."
        decimalScale={2}
        hideControls
        allowNegative={false}
        max={value.type === 'percentual' ? 100 : undefined}
        value={value.value / 100}
        onChange={(x) => onChange({ ...value, value: Math.round(Number(x || 0) * 100) })}
      />
    </Stack>
  );
}

function DiscountsModal({ detail, onClose, onSaved }: { detail: OsDetailDTO; onClose(): void; onSaved(): void }) {
  const [d, setD] = useState(detail.quote.discounts);
  const save = useMutation({
    mutationFn: () => {
      const input = schemas['quotes.setDiscounts'].safeParse({
        orderId: detail.order.id,
        version: detail.order.version,
        ...d,
      });
      if (!input.success) throw new Error(input.error.issues[0]?.message);
      return call('quotes.setDiscounts', input.data);
    },
    onSuccess: () => {
      onSaved();
      notify.ok('Descontos do orçamento salvos.');
      onClose();
    },
    onError: notify.error,
  });
  return (
    <Modal opened onClose={onClose} title="Descontos do orçamento" centered>
      <Stack>
        <Text size="sm" c="dimmed">
          Além dos descontos de cada item. O desconto geral vale sobre o total depois dos descontos de serviços e produtos.
        </Text>
        <DiscountField label="Desconto nos serviços" value={d.services} onChange={(v) => setD({ ...d, services: v })} />
        <DiscountField label="Desconto nos produtos" value={d.products} onChange={(v) => setD({ ...d, products: v })} />
        <DiscountField label="Desconto geral" value={d.general} onChange={(v) => setD({ ...d, general: v })} />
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

function DecisionModal({
  detail,
  decision,
  onClose,
  onSaved,
}: {
  detail: OsDetailDTO;
  decision: 'aprovado' | 'recusado';
  onClose(): void;
  onSaved(): void;
}) {
  const [customerName, setCustomerName] = useState(detail.customer.name);
  const [channel, setChannel] = useState<ApprovalChannel>('presencial');
  const [note, setNote] = useState('');
  const approve = decision === 'aprovado';
  const save = useMutation({
    mutationFn: () => {
      const input = schemas['quotes.decide'].safeParse({
        orderId: detail.order.id,
        version: detail.order.version,
        decision,
        customerName,
        channel,
        note: note || null,
      });
      if (!input.success) throw new Error(input.error.issues[0]?.message);
      return call('quotes.decide', input.data);
    },
    onSuccess: () => {
      onSaved();
      notify.ok(approve ? 'Aprovação do orçamento registrada.' : 'Recusa do orçamento registrada.');
      onClose();
    },
    onError: notify.error,
  });
  return (
    <Modal opened onClose={onClose} title={approve ? 'Registrar aprovação do orçamento' : 'Registrar recusa do orçamento'} centered>
      <Stack>
        <Text size="sm">
          Valor do orçamento: <strong>{formatMoney(detail.quote.finalCents)}</strong>
        </Text>
        {approve && detail.order.status === 'aguardando_aprovacao' && (
          <Text size="xs" c="dimmed">
            A OS passa para "Serviço em andamento".
          </Text>
        )}
        <SimpleGrid cols={2}>
          <TextInput
            label={approve ? 'Quem aprovou' : 'Quem recusou'}
            withAsterisk
            value={customerName}
            onChange={(e) => setCustomerName(e.currentTarget.value)}
            maxLength={160}
          />
          <Select
            label="Como"
            withAsterisk
            allowDeselect={false}
            data={Object.entries(APPROVAL_CHANNELS).map(([value, label]) => ({
              value,
              label,
            }))}
            value={channel}
            onChange={(v) => v && setChannel(v as ApprovalChannel)}
          />
        </SimpleGrid>
        <Textarea
          label={approve ? 'Observação (opcional)' : 'Motivo da recusa'}
          withAsterisk={!approve}
          autosize
          minRows={2}
          value={note}
          onChange={(e) => setNote(e.currentTarget.value)}
          maxLength={1000}
        />
        <Text size="xs" c="dimmed">
          Aprovar o orçamento não registra pagamento.
        </Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Voltar
          </Button>
          <Button color={approve ? 'green' : 'red'} onClick={() => save.mutate()} loading={save.isPending}>
            {approve ? 'Registrar aprovação' : 'Registrar recusa'}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
