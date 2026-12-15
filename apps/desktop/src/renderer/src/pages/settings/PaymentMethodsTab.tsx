import { useState } from 'react';
import { ActionIcon, Badge, Button, Card, Group, Modal, NumberInput, Stack, Switch, Table, Text, TextInput, Tooltip } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconPercentage, IconPlus } from '@tabler/icons-react';
import { PAYMENT_KINDS, formatPercent, type PaymentMethodDTO } from '@enova/contracts';
import { call } from '../../lib/api';
import { notify } from '../../lib/notify';
import { useSession } from '../../lib/session';

/** Formas de pagamento: as padrão do sistema e as cadastradas pela Enova. */
export function PaymentMethodsTab() {
  const { can } = useSession();
  const qc = useQueryClient();
  const editable = can('configuracoes.editar');
  const [name, setName] = useState('');
  const [fees, setFees] = useState<PaymentMethodDTO | null>(null);
  const list = useQuery({
    queryKey: ['paymentMethods', 'all'],
    queryFn: () => call('paymentMethods.list', { includeInactive: true }),
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['paymentMethods'] });
  const create = useMutation({
    mutationFn: () => call('paymentMethods.create', { name: name.trim() }),
    onSuccess: () => {
      setName('');
      refresh();
      notify.ok('Forma de pagamento cadastrada.');
    },
    onError: notify.error,
  });
  const toggle = useMutation({
    mutationFn: (v: { id: string; version: number; active: boolean }) => call('paymentMethods.setActive', v),
    onSuccess: refresh,
    onError: notify.error,
  });

  return (
    <Card>
      <Text size="sm" c="dimmed" mb="md">
        Formas aceitas nos pagamentos das OS. As formas desativadas não aparecem para novos pagamentos, mas continuam nos pagamentos
        antigos.
      </Text>
      {editable && (
        <Group mb="md" align="flex-end">
          <TextInput
            label="Nova forma de pagamento"
            placeholder="Ex.: Crediário da loja"
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
            maxLength={60}
            style={{ flex: 1, maxWidth: 360 }}
          />
          <Button
            leftSection={<IconPlus size={16} />}
            onClick={() => create.mutate()}
            disabled={name.trim().length < 2}
            loading={create.isPending}
          >
            Adicionar
          </Button>
        </Group>
      )}
      <Table verticalSpacing="xs" maw={860}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Forma</Table.Th>
            <Table.Th>Tipo no caixa</Table.Th>
            <Table.Th>Taxa</Table.Th>
            <Table.Th>Cai na conta</Table.Th>
            <Table.Th>Ativa</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {(list.data ?? []).map((m) => (
            <Table.Tr key={m.id}>
              <Table.Td>
                {m.name}{' '}
                {m.builtIn && (
                  <Badge size="xs" variant="light" color="gray">
                    padrão
                  </Badge>
                )}
              </Table.Td>
              <Table.Td>{PAYMENT_KINDS[m.kind]}</Table.Td>
              <Table.Td>
                <Group gap={4} wrap="nowrap">
                  {m.feeBp ? formatPercent(m.feeBp) : '—'}
                  {editable && (
                    <Tooltip label="Taxa e prazo">
                      <ActionIcon variant="subtle" size="sm" aria-label={`Taxa e prazo: ${m.name}`} onClick={() => setFees(m)}>
                        <IconPercentage size={14} />
                      </ActionIcon>
                    </Tooltip>
                  )}
                </Group>
              </Table.Td>
              <Table.Td>{m.settleDays ? `${m.settleDays} dia(s) útil(eis) depois` : 'No mesmo dia'}</Table.Td>
              <Table.Td>
                <Switch
                  checked={m.active}
                  disabled={!editable}
                  aria-label={`Ativa: ${m.name}`}
                  onChange={(e) =>
                    toggle.mutate({
                      id: m.id,
                      version: m.version,
                      active: e.currentTarget.checked,
                    })
                  }
                />
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      {fees && <FeesModal method={fees} onClose={() => setFees(null)} onSaved={refresh} />}
    </Card>
  );
}

/** Taxa da maquininha e prazo de repasse. Vale para os próximos recebimentos; os antigos guardam a taxa da época. */
function FeesModal({ method, onClose, onSaved }: { method: PaymentMethodDTO; onClose(): void; onSaved(): void }) {
  const [fee, setFee] = useState<number | ''>(method.feeBp / 100);
  const [days, setDays] = useState<number | ''>(method.settleDays);
  const save = useMutation({
    mutationFn: () =>
      call('paymentMethods.setFees', {
        id: method.id,
        version: method.version,
        feeBp: Math.round((Number(fee) || 0) * 100),
        settleDays: Number(days) || 0,
      }),
    onSuccess: () => {
      notify.ok(`Taxa de "${method.name}" atualizada.`);
      onSaved();
      onClose();
    },
    onError: notify.error,
  });
  return (
    <Modal opened onClose={onClose} title={`Taxa e prazo: ${method.name}`} centered>
      <Stack>
        <NumberInput
          label="Taxa da operadora (%)"
          description="Ex.: 2,99. Deixe 0 se não houver taxa."
          decimalSeparator=","
          decimalScale={2}
          min={0}
          max={100}
          value={fee}
          onChange={(v) => setFee(v === '' ? '' : Number(v))}
          data-autofocus
        />
        <NumberInput
          label="Dias úteis até cair na conta"
          description="0 = no mesmo dia; 1 = próximo dia útil. Sábados, domingos e feriados nacionais não contam."
          min={0}
          max={365}
          allowDecimal={false}
          value={days}
          onChange={(v) => setDays(v === '' ? '' : Number(v))}
        />
        <Text size="xs" c="dimmed">
          Vale para os próximos recebimentos. Os já registrados mantêm a taxa e o prazo da época.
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
