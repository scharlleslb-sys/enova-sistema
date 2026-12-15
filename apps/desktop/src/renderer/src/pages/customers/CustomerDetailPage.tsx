import { Alert, Anchor, Badge, Button, Card, Group, Loader, SimpleGrid, Stack, Table, Tabs, Text } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { modals } from '@mantine/modals';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconArrowLeft, IconClipboardList, IconDeviceLaptop, IconEdit, IconHistory, IconPlus, IconTrash } from '@tabler/icons-react';
import { useNavigate, useParams } from 'react-router-dom';
import { CUSTOMER_KINDS, EQUIPMENT_TYPES, formatCep, formatDocument, formatPhone } from '@enova/contracts';
import { call } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { notify } from '../../lib/notify';
import { useSession } from '../../lib/session';
import { PageHeader } from '../../components/PageHeader';
import { HistoryList } from '../../components/HistoryList';
import { RelatedOrders } from '../../components/RelatedOrders';
import { CustomerFormModal } from './CustomerForm';
import { WhatsAppButton } from '../../components/WhatsAppButton';
import { EquipmentFormModal } from '../equipment/EquipmentForm';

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

export function CustomerDetailPage() {
  const { id = '' } = useParams();
  const { can } = useSession();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [editOpen, edit] = useDisclosure(false);
  const [eqOpen, eqForm] = useDisclosure(false);
  const detail = useQuery({ queryKey: ['customer', id], queryFn: () => call('customers.get', { id }) });
  const history = useQuery({ queryKey: ['customer', id, 'history'], queryFn: () => call('customers.history', { id }) });

  const remove = useMutation({
    mutationFn: () => call('customers.remove', { id }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['customers'] });
      notify.ok('Cliente excluído.');
      navigate('/clientes');
    },
    onError: notify.error,
  });

  if (detail.isLoading) return <Loader />;
  if (detail.isError || !detail.data) return <Alert color="red">Cliente não encontrado.</Alert>;
  const { customer: c, equipment } = detail.data;
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['customer', id] });
    void qc.invalidateQueries({ queryKey: ['customers'] });
  };
  const address = [
    [c.street, c.number].filter(Boolean).join(', '),
    c.complement,
    c.district,
    [c.city, c.state].filter(Boolean).join('/'),
    c.cep ? `CEP ${formatCep(c.cep)}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <>
      <Anchor size="sm" onClick={() => navigate('/clientes')} mb="xs" display="inline-flex" style={{ alignItems: 'center', gap: 4 }}>
        <IconArrowLeft size={14} /> Clientes
      </Anchor>
      <PageHeader
        title={c.name}
        description={`${CUSTOMER_KINDS[c.kind]} · cadastrado em ${formatDateTime(c.createdAt)}`}
        actions={
          <Group gap="xs">
            <WhatsAppButton phone={c.whatsapp ?? c.phone} customerName={c.name} />
            {can('os.cadastrar') && (
              <Button leftSection={<IconClipboardList size={16} />} onClick={() => navigate(`/os/nova?cliente=${c.id}`)}>
                Nova OS
              </Button>
            )}
            {can('clientes.editar') && (
              <Button variant="default" leftSection={<IconEdit size={16} />} onClick={edit.open}>
                Editar
              </Button>
            )}
            {can('clientes.excluir') && (
              <Button
                variant="subtle"
                color="red"
                leftSection={<IconTrash size={16} />}
                onClick={() =>
                  modals.openConfirmModal({
                    title: 'Excluir cliente',
                    children: <Text size="sm">O cadastro de {c.name} será excluído. O histórico continua guardado.</Text>,
                    labels: { confirm: 'Excluir', cancel: 'Cancelar' },
                    confirmProps: { color: 'red' },
                    onConfirm: () => remove.mutate(),
                  })
                }
              >
                Excluir
              </Button>
            )}
          </Group>
        }
      />

      <Card mb="lg">
        <SimpleGrid cols={{ base: 2, md: 4 }}>
          <Field label={c.kind === 'pj' ? 'CNPJ' : 'CPF'} value={formatDocument(c.document)} />
          <Field label="Telefone" value={formatPhone(c.phone)} />
          <Field label="WhatsApp" value={formatPhone(c.whatsapp)} />
          <Field label="E-mail" value={c.email} />
        </SimpleGrid>
        <Stack gap="sm" mt="md">
          <Field label="Endereço" value={address} />
          {c.notes && <Field label="Observações" value={c.notes} />}
        </Stack>
      </Card>

      <Tabs defaultValue="equipamentos" keepMounted={false}>
        <Tabs.List mb="md">
          <Tabs.Tab value="equipamentos" leftSection={<IconDeviceLaptop size={16} />}>
            Equipamentos ({c.equipmentCount})
          </Tabs.Tab>
          {can('os.visualizar') && (
            <Tabs.Tab value="os" leftSection={<IconClipboardList size={16} />}>
              Ordens de serviço
            </Tabs.Tab>
          )}
          <Tabs.Tab value="historico" leftSection={<IconHistory size={16} />}>
            Histórico
          </Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="equipamentos">
          <Card>
            <Group justify="space-between" mb="sm">
              <Text fw={600}>Equipamentos do cliente</Text>
              {can('equipamentos.cadastrar') && (
                <Button size="xs" leftSection={<IconPlus size={14} />} onClick={eqForm.open}>
                  Novo equipamento
                </Button>
              )}
            </Group>
            {!can('equipamentos.visualizar') ? (
              <Text size="sm" c="dimmed">
                Você não tem permissão para ver equipamentos.
              </Text>
            ) : !equipment.length ? (
              <Text size="sm" c="dimmed">
                Nenhum equipamento cadastrado para este cliente.
              </Text>
            ) : (
              <Table highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Tipo</Table.Th>
                    <Table.Th>Marca e modelo</Table.Th>
                    <Table.Th>Nº de série / TAG</Table.Th>
                    <Table.Th>Fotos</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {equipment.map((e) => (
                    <Table.Tr key={e.id} style={{ cursor: 'pointer' }} onClick={() => navigate(`/equipamentos/${e.id}`)}>
                      <Table.Td>{EQUIPMENT_TYPES[e.type]}</Table.Td>
                      <Table.Td fw={500}>{[e.brand, e.model].filter(Boolean).join(' ') || '—'}</Table.Td>
                      <Table.Td>{[e.serialNumber, e.tag].filter(Boolean).join(' / ') || '—'}</Table.Td>
                      <Table.Td>
                        <Badge variant="light" color={e.photoCount ? 'enova' : 'gray'}>
                          {e.photoCount}
                        </Badge>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
          </Card>
        </Tabs.Panel>
        {can('os.visualizar') && (
          <Tabs.Panel value="os">
            <RelatedOrders customerId={c.id} />
          </Tabs.Panel>
        )}
        <Tabs.Panel value="historico">
          <Card>
            <HistoryList items={history.data} loading={history.isLoading} />
          </Card>
        </Tabs.Panel>
      </Tabs>

      <CustomerFormModal
        opened={editOpen}
        onClose={edit.close}
        customer={c}
        onSaved={() => {
          edit.close();
          refresh();
        }}
      />
      <EquipmentFormModal
        opened={eqOpen}
        onClose={eqForm.close}
        customer={{ id: c.id, name: c.name }}
        onSaved={(e) => {
          eqForm.close();
          refresh();
          navigate(`/equipamentos/${e.id}`);
        }}
      />
    </>
  );
}
