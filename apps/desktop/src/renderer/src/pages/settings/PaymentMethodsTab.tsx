import { useState } from 'react';
import { Badge, Button, Card, Group, Switch, Table, Text, TextInput } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconPlus } from '@tabler/icons-react';
import { PAYMENT_KINDS } from '@enova/contracts';
import { call } from '../../lib/api';
import { notify } from '../../lib/notify';
import { useSession } from '../../lib/session';

/** Formas de pagamento: as padrão do sistema e as cadastradas pela Enova. */
export function PaymentMethodsTab() {
  const { can } = useSession();
  const qc = useQueryClient();
  const editable = can('configuracoes.editar');
  const [name, setName] = useState('');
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
      <Table verticalSpacing="xs" maw={640}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Forma</Table.Th>
            <Table.Th>Tipo no caixa</Table.Th>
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
    </Card>
  );
}
