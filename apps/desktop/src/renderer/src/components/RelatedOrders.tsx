import { Button, Card, Group, Loader, Table, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { IconPlus } from '@tabler/icons-react';
import { useNavigate } from 'react-router-dom';
import { call } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useSession } from '../lib/session';
import { OsStatusBadge } from './OsStatusBadge';

/** Lista as OS de um cliente ou de um equipamento, com atalho para abrir uma nova. */
export function RelatedOrders({ customerId, equipmentId }: { customerId: string; equipmentId?: string }) {
  const navigate = useNavigate();
  const { can } = useSession();
  const filter = equipmentId ? { equipmentId } : { customerId };
  const list = useQuery({
    queryKey: ['orders', 'related', filter],
    queryFn: () => call('orders.list', { ...filter, limit: 100, offset: 0 }),
  });
  const newUrl = `/os/nova?cliente=${customerId}${equipmentId ? `&equipamento=${equipmentId}` : ''}`;

  return (
    <Card withBorder>
      <Group justify="space-between" mb="sm">
        <Text fw={600}>Ordens de serviço</Text>
        {can('os.cadastrar') && (
          <Button size="xs" leftSection={<IconPlus size={14} />} onClick={() => navigate(newUrl)}>
            Nova OS
          </Button>
        )}
      </Group>
      {list.isLoading ? (
        <Loader size="sm" />
      ) : !list.data?.items.length ? (
        <Text size="sm" c="dimmed">
          Nenhuma ordem de serviço registrada.
        </Text>
      ) : (
        <Table highlightOnHover verticalSpacing="xs">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Nº</Table.Th>
              <Table.Th>Status</Table.Th>
              {!equipmentId && <Table.Th>Equipamento</Table.Th>}
              <Table.Th>Defeito relatado</Table.Th>
              <Table.Th>Entrada</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {list.data.items.map((o) => (
              <Table.Tr key={o.id} style={{ cursor: 'pointer' }} onClick={() => navigate(`/os/${o.id}`)}>
                <Table.Td fw={700}>{o.number}</Table.Td>
                <Table.Td>
                  <OsStatusBadge status={o.status} />
                </Table.Td>
                {!equipmentId && <Table.Td>{o.equipmentLabel}</Table.Td>}
                <Table.Td>
                  <Text size="sm" lineClamp={1} maw={360}>
                    {o.reportedDefect}
                  </Text>
                </Table.Td>
                <Table.Td>{formatDateTime(o.enteredAt)}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Card>
  );
}
