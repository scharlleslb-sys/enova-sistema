import { useState } from 'react';
import { Badge, Button, Card, Group, Loader, Pagination, Table, Text, TextInput } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { useQuery } from '@tanstack/react-query';
import { IconPlus, IconSearch } from '@tabler/icons-react';
import { useNavigate } from 'react-router-dom';
import { formatDocument, formatPhone } from '@enova/contracts';
import { call } from '../../lib/api';
import { useSession } from '../../lib/session';
import { useDebounced } from '../../lib/useDebounced';
import { PageHeader } from '../../components/PageHeader';
import { CustomerFormModal } from './CustomerForm';

const PAGE = 30;

export function CustomersPage() {
  const { can } = useSession();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [formOpen, form] = useDisclosure(false);
  const q = useDebounced(query, 250);
  const list = useQuery({
    queryKey: ['customers', q, page],
    queryFn: () => call('customers.list', { query: q, limit: PAGE, offset: (page - 1) * PAGE }),
    placeholderData: (prev) => prev,
  });

  return (
    <>
      <PageHeader
        title="Clientes"
        description="Cadastro de clientes. Pesquise por nome, CPF/CNPJ, telefone ou e-mail."
        actions={
          can('clientes.cadastrar') && (
            <Button leftSection={<IconPlus size={16} />} onClick={form.open}>
              Novo cliente
            </Button>
          )
        }
      />
      <Card>
        <TextInput
          placeholder="Pesquisar cliente"
          aria-label="Pesquisar cliente"
          leftSection={<IconSearch size={16} />}
          value={query}
          onChange={(e) => {
            setQuery(e.currentTarget.value);
            setPage(1);
          }}
          mb="md"
          autoFocus
        />
        {list.isLoading ? (
          <Loader size="sm" />
        ) : !list.data?.items.length ? (
          <Text c="dimmed" size="sm">
            {q ? 'Nenhum cliente encontrado.' : 'Nenhum cliente cadastrado ainda.'}
          </Text>
        ) : (
          <>
            <Table highlightOnHover verticalSpacing="sm">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Nome</Table.Th>
                  <Table.Th>CPF/CNPJ</Table.Th>
                  <Table.Th>Telefone</Table.Th>
                  <Table.Th>Cidade</Table.Th>
                  <Table.Th>Equipamentos</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {list.data.items.map((c) => (
                  <Table.Tr key={c.id} style={{ cursor: 'pointer' }} onClick={() => navigate(`/clientes/${c.id}`)}>
                    <Table.Td fw={500}>{c.name}</Table.Td>
                    <Table.Td>{formatDocument(c.document) || '—'}</Table.Td>
                    <Table.Td>{formatPhone(c.whatsapp ?? c.phone) || '—'}</Table.Td>
                    <Table.Td>{[c.city, c.state].filter(Boolean).join('/') || '—'}</Table.Td>
                    <Table.Td>
                      <Badge variant="light" color={c.equipmentCount ? 'enova' : 'gray'}>
                        {c.equipmentCount}
                      </Badge>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
            <Group justify="space-between" mt="md">
              <Text size="sm" c="dimmed">
                {list.data.total} cliente(s)
              </Text>
              {list.data.total > PAGE && <Pagination total={Math.ceil(list.data.total / PAGE)} value={page} onChange={setPage} size="sm" />}
            </Group>
          </>
        )}
      </Card>
      <CustomerFormModal
        opened={formOpen}
        onClose={form.close}
        onSaved={(c) => {
          form.close();
          navigate(`/clientes/${c.id}`);
        }}
      />
    </>
  );
}
