import { useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Modal,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Textarea,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { useMutation, useQuery } from '@tanstack/react-query';
import { IconArrowBackUp, IconCash, IconFileTypePdf, IconPlus } from '@tabler/icons-react';
import { FINANCIAL_STATUS_COLORS, FINANCIAL_STATUSES, formatMoney, schemas, type OsDetailDTO, type PaymentDTO } from '@enova/contracts';
import { ApiError, call } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { notify } from '../../lib/notify';
import { useSession } from '../../lib/session';
import { MoneyInput } from '../../components/MoneyInput';

/** Resumo financeiro e pagamentos da OS. */
export function PaymentsPanel({ detail, onChange }: { detail: OsDetailDTO; onChange(): void }) {
  const { can } = useSession();
  const f = detail.financial;
  const [registering, setRegistering] = useState(false);
  const [reversing, setReversing] = useState<PaymentDTO | null>(null);
  // Pagamento recém-registrado: pergunta se já gera o recibo daquele valor.
  const [askReceipt, setAskReceipt] = useState<PaymentDTO | null>(null);
  const receipt = useMutation({
    mutationFn: (id: string) => call('payments.receipt', { id }),
    onSuccess: () => {
      notify.ok('Comprovante gerado.');
      setAskReceipt(null);
    },
    onError: notify.error,
  });
  const canPay = can('os.registrar_pagamento') && detail.order.status !== 'cancelada' && detail.order.status !== 'recusada';

  const box = (label: string, value: string, color?: string) => (
    <Card withBorder padding="sm">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text fw={700} fz="lg" c={color}>
        {value}
      </Text>
    </Card>
  );

  return (
    <Stack>
      <SimpleGrid cols={{ base: 2, md: 4 }}>
        {box('Valor total', formatMoney(f.totalCents))}
        {box('Total pago', formatMoney(f.paidCents), 'green.8')}
        {box('Saldo restante', formatMoney(f.balanceCents), f.balanceCents ? 'red.7' : undefined)}
        <Card withBorder padding="sm">
          <Text size="xs" c="dimmed">
            Situação financeira
          </Text>
          <Badge mt={6} size="lg" color={FINANCIAL_STATUS_COLORS[f.status]} variant="light">
            {FINANCIAL_STATUSES[f.status]}
          </Badge>
        </Card>
      </SimpleGrid>
      {f.creditCents > 0 && (
        <Alert color="blue">O cliente pagou {formatMoney(f.creditCents)} a mais que o total: fica como crédito/adiantamento.</Alert>
      )}
      <Card>
        <Group justify="space-between" mb="sm">
          <Group gap="xs">
            <IconCash size={18} />
            <Text fw={600}>Pagamentos</Text>
          </Group>
          {canPay && (
            <Button size="xs" leftSection={<IconPlus size={14} />} onClick={() => setRegistering(true)}>
              Registrar pagamento
            </Button>
          )}
        </Group>
        {!detail.payments.length ? (
          <Text size="sm" c="dimmed">
            Nenhum pagamento registrado.
          </Text>
        ) : (
          <Table verticalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Nº</Table.Th>
                <Table.Th>Data</Table.Th>
                <Table.Th>Forma</Table.Th>
                <Table.Th ta="right">Valor</Table.Th>
                <Table.Th>Recebido por</Table.Th>
                <Table.Th>Situação</Table.Th>
                <Table.Th w={80} />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {detail.payments.map((p) => (
                <Table.Tr key={p.id} style={p.status === 'estornado' ? { opacity: 0.65 } : undefined}>
                  <Table.Td>{p.receiptNumber}</Table.Td>
                  <Table.Td>{formatDateTime(p.paidAt)}</Table.Td>
                  <Table.Td>
                    {p.methodName}
                    {p.notes && (
                      <Text size="xs" c="dimmed">
                        {p.notes}
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td ta="right" td={p.status === 'estornado' ? 'line-through' : undefined}>
                    {formatMoney(p.amountCents)}
                    {p.excessCents > 0 && (
                      <Text size="xs" c="blue">
                        crédito {formatMoney(p.excessCents)}
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>{p.receivedByName ?? '—'}</Table.Td>
                  <Table.Td>
                    {p.status === 'valido' ? (
                      <Badge color="green" variant="light">
                        Válido
                      </Badge>
                    ) : (
                      <Tooltip
                        label={`${formatDateTime(p.reversedAt)} · ${p.reversedByName ?? ''}: ${p.reverseReason ?? ''}`}
                        multiline
                        w={280}
                      >
                        <Badge color="grape" variant="light">
                          Estornado
                        </Badge>
                      </Tooltip>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Group gap={2} wrap="nowrap">
                      <Tooltip label="Comprovante em PDF">
                        <ActionIcon variant="subtle" aria-label={`Comprovante nº ${p.receiptNumber}`} onClick={() => receipt.mutate(p.id)}>
                          <IconFileTypePdf size={16} />
                        </ActionIcon>
                      </Tooltip>
                      {p.status === 'valido' && can('os.estornar_pagamento') && (
                        <Tooltip label="Estornar">
                          <ActionIcon
                            variant="subtle"
                            color="grape"
                            aria-label={`Estornar pagamento nº ${p.receiptNumber}`}
                            onClick={() => setReversing(p)}
                          >
                            <IconArrowBackUp size={16} />
                          </ActionIcon>
                        </Tooltip>
                      )}
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Card>
      {registering && (
        <RegisterModal
          detail={detail}
          onClose={() => setRegistering(false)}
          onSaved={(p) => {
            onChange();
            setAskReceipt(p);
          }}
        />
      )}
      <Modal opened={!!askReceipt} onClose={() => setAskReceipt(null)} title="Gerar recibo?" centered>
        {askReceipt && (
          <Stack>
            <Text size="sm">
              Pagamento de <b>{formatMoney(askReceipt.amountCents)}</b> ({askReceipt.methodName}) registrado com o nº{' '}
              {askReceipt.receiptNumber}. Deseja gerar o recibo deste valor agora?
            </Text>
            <Text size="xs" c="dimmed">
              Se preferir, o recibo pode ser gerado depois pela lista de pagamentos.
            </Text>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setAskReceipt(null)}>
                Agora não
              </Button>
              <Button leftSection={<IconFileTypePdf size={16} />} loading={receipt.isPending} onClick={() => receipt.mutate(askReceipt.id)}>
                Gerar recibo
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
      {reversing && <ReverseModal payment={reversing} onClose={() => setReversing(null)} onSaved={onChange} />}
    </Stack>
  );
}

function RegisterModal({ detail, onClose, onSaved }: { detail: OsDetailDTO; onClose(): void; onSaved(p: PaymentDTO): void }) {
  // Gerado ao abrir: se o mesmo envio chegar duas vezes, o pagamento não duplica.
  const requestId = useMemo(() => crypto.randomUUID(), []);
  const methods = useQuery({
    queryKey: ['paymentMethods'],
    queryFn: () => call('paymentMethods.list'),
  });
  const [amount, setAmount] = useState<number | null>(detail.financial.balanceCents || null);
  const [methodId, setMethodId] = useState<string | null>(null);
  // Data/hora local no formato do campo (AAAA-MM-DDTHH:MM).
  const localNow = () => {
    const d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 16);
  };
  const [paidAt, setPaidAt] = useState(localNow);
  const [notes, setNotes] = useState('');
  const [excess, setExcess] = useState<string | null>(null);
  const cash = useQuery({ queryKey: ['cash', 'status'], queryFn: () => call('cash.status') });

  const save = useMutation({
    mutationFn: (confirmExcess: boolean) => {
      const input = schemas['payments.register'].safeParse({
        orderId: detail.order.id,
        requestId,
        amountCents: amount ?? 0,
        methodId,
        paidAt: paidAt ? new Date(paidAt).toISOString() : undefined,
        notes: notes || null,
        confirmExcess,
      });
      if (!input.success) throw new Error(!methodId ? 'Escolha a forma de pagamento.' : input.error.issues[0]?.message);
      return call('payments.register', input.data);
    },
    onSuccess: (p) => {
      onClose();
      onSaved(p);
    },
    onError: (e) => {
      if (e instanceof ApiError && (e.payload.details as { kind?: string } | undefined)?.kind === 'excess') setExcess(e.message);
      else notify.error(e);
    },
  });

  return (
    <Modal opened onClose={onClose} title="Registrar pagamento" centered>
      <Stack>
        {cash.data && cash.data.openNumber == null && (
          <Alert color={cash.data.rule === 'bloquear' ? 'red' : 'yellow'} title="Não há caixa aberto">
            {cash.data.rule === 'bloquear'
              ? 'Abra o caixa antes de registrar o pagamento.'
              : 'O pagamento fica registrado normalmente e entra no caixa quando ele for aberto.'}
          </Alert>
        )}
        <Text size="sm">
          Saldo restante: <strong>{formatMoney(detail.financial.balanceCents)}</strong> de {formatMoney(detail.financial.totalCents)}
        </Text>
        <SimpleGrid cols={2}>
          <MoneyInput
            label="Valor"
            withAsterisk
            value={amount}
            onChange={(c) => {
              setAmount(c);
              setExcess(null);
            }}
            data-autofocus
          />
          <Select
            label="Forma de pagamento"
            withAsterisk
            data={(methods.data ?? []).map((m) => ({
              value: m.id,
              label: m.name,
            }))}
            value={methodId}
            onChange={setMethodId}
            allowDeselect={false}
          />
        </SimpleGrid>
        <TextInput
          type="datetime-local"
          label="Data e hora do pagamento"
          value={paidAt}
          onChange={(e) => setPaidAt(e.currentTarget.value)}
          max={localNow()}
        />
        <Textarea label="Observação" autosize minRows={1} value={notes} onChange={(e) => setNotes(e.currentTarget.value)} maxLength={500} />
        {excess && (
          <Alert color="orange" title="Valor acima do saldo">
            {excess}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Cancelar
          </Button>
          {excess ? (
            <Button color="orange" onClick={() => save.mutate(true)} loading={save.isPending}>
              Confirmar com crédito
            </Button>
          ) : (
            <Button onClick={() => save.mutate(false)} loading={save.isPending}>
              Registrar
            </Button>
          )}
        </Group>
      </Stack>
    </Modal>
  );
}

function ReverseModal({ payment, onClose, onSaved }: { payment: PaymentDTO; onClose(): void; onSaved(): void }) {
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () => call('payments.reverse', { id: payment.id, reason }),
    onSuccess: () => {
      onSaved();
      notify.ok('Pagamento estornado.');
      onClose();
    },
    onError: notify.error,
  });
  return (
    <Modal opened onClose={onClose} title={`Estornar pagamento nº ${payment.receiptNumber}`} centered>
      <Stack>
        <Text size="sm">
          {formatMoney(payment.amountCents)} em {payment.methodName.toLowerCase()}, recebido em {formatDateTime(payment.paidAt)}. O
          pagamento não é apagado: fica marcado como estornado, com a justificativa.
        </Text>
        <Textarea
          label="Justificativa do estorno"
          withAsterisk
          autosize
          minRows={2}
          value={reason}
          onChange={(e) => setReason(e.currentTarget.value)}
          maxLength={500}
          data-autofocus
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Voltar
          </Button>
          <Button color="grape" onClick={() => save.mutate()} loading={save.isPending} disabled={reason.trim().length < 5}>
            Estornar
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
