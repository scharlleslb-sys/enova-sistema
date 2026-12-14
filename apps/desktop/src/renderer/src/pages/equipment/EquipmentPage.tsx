import { useState } from 'react';
import { Badge, Button, Card, Group, Loader, Pagination, Select, Table, Text, TextInput } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { useQuery } from '@tanstack/react-query';
import { IconPlus, IconSearch } from '@tabler/icons-react';
import { useNavigate } from 'react-router-dom';
import { EQUIPMENT_TYPES, type EquipmentType } from '@enova/contracts';
import { call } from '../../lib/api';
import { useSession } from '../../lib/session';
import { useDebounced } from '../../lib/useDebounced';
import { PageHeader } from '../../components/PageHeader';
import { EquipmentFormModal } from './EquipmentForm';

const PAGE = 30;

export function EquipmentPage() {
  const { can } = useSession();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [type, setType] = useState<EquipmentType | null>(null);
  const [page, setPage] = useState(1);
  const [formOpen, form] = useDisclosure(false);
  const q = useDebounced(query, 250);
  const list = useQuery({
    queryKey: ['equipment', q, type, page],
    queryFn: () => call('equipment.list', { query: q, type: type ?? undefined, limit: PAGE, offset: (page - 1) * PAGE }),
    placeholderData: (prev) => prev,
  });

  return (
    <>
      <PageHeader
        title="Equipamentos"
        description="Equipamentos dos clientes. Pesquise por marca, modelo, número de série, TAG ou nome do cliente."
        actions={
          can('equipamentos.cadastrar') && (
            <Button leftSection={<IconPlus size={16} />} onClick={form.open}>
              Novo equipamento
            </Button>
          )
        }
      />
      <Card>
        <Group mb="md" align="flex-end">
          <TextInput
            placeholder="Pesquisar equipamento"
            aria-label="Pesquisar equipamento"
            leftSection={<IconSearch size={16} />}
            value={query}
            onChange={(e) => {
              setQuery(e.currentTarget.value);
              setPage(1);
            }}
            style={{ flex: 1 }}
            autoFocus
          />
          <Select
            placeholder="Todos os tipos"
            aria-label="Filtrar por tipo"
            clearable
            data={Object.entries(EQUIPMENT_TYPES).map(([value, label]) => ({ value, label }))}
            value={type}
            onChange={(v) => {
              setType(v as EquipmentType | null);
              setPage(1);
            }}
            w={220}
          />
        </Group>
        {list.isLoading ? (
          <Loader size="sm" />
        ) : !list.data?.items.length ? (
          <Text c="dimmed" size="sm">
            {q || type ? 'Nenhum equipamento encontrado.' : 'Nenhum equipamento cadastrado ainda.'}
          </Text>
        ) : (
          <>
            <Table highlightOnHover verticalSpacing="sm">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Tipo</Table.Th>
                  <Table.Th>Marca e modelo</Table.Th>
                  <Table.Th>Nº de série / TAG</Table.Th>
                  <Table.Th>Cliente</Table.Th>
                  <Table.Th>Fotos</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {list.data.items.map((e) => (
                  <Table.Tr key={e.id} style={{ cursor: 'pointer' }} onClick={() => navigate(`/equipamentos/${e.id}`)}>
                    <Table.Td>{EQUIPMENT_TYPES[e.type]}</Table.Td>
                    <Table.Td fw={500}>{[e.brand, e.model].filter(Boolean).join(' ') || '—'}</Table.Td>
                    <Table.Td>{[e.serialNumber, e.tag].filter(Boolean).join(' / ') || '—'}</Table.Td>
                    <Table.Td>{e.customerName}</Table.Td>
                    <Table.Td>
                      <Badge variant="light" color={e.photoCount ? 'enova' : 'gray'}>
                        {e.photoCount}
                      </Badge>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
            <Group justify="space-between" mt="md">
              <Text size="sm" c="dimmed">
                {list.data.total} equipamento(s)
              </Text>
              {list.data.total > PAGE && <Pagination total={Math.ceil(list.data.total / PAGE)} value={page} onChange={setPage} size="sm" />}
            </Group>
          </>
        )}
      </Card>
      <EquipmentFormModal
        opened={formOpen}
        onClose={form.close}
        onSaved={(e) => {
          form.close();
          navigate(`/equipamentos/${e.id}`);
        }}
      />
    </>
  );
}
