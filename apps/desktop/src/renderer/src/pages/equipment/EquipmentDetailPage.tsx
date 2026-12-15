import { Alert, Anchor, Button, Card, Group, Loader, SimpleGrid, Tabs, Text } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { modals } from '@mantine/modals';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconArrowLeft, IconClipboardCheck, IconClipboardList, IconEdit, IconHistory, IconPhoto, IconTrash } from '@tabler/icons-react';
import { useNavigate, useParams } from 'react-router-dom';
import { EQUIPMENT_CONFIG_FIELDS, EQUIPMENT_CONFIG_LABELS, EQUIPMENT_TYPES } from '@enova/contracts';
import { call } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { notify } from '../../lib/notify';
import { useSession } from '../../lib/session';
import { PageHeader } from '../../components/PageHeader';
import { HistoryList } from '../../components/HistoryList';
import { RelatedOrders } from '../../components/RelatedOrders';
import { ReportsTable } from '../aftersales/TechReportsPage';
import { WarrantiesTable } from '../aftersales/WarrantiesPage';
import { EquipmentFormModal } from './EquipmentForm';
import { PhotosPanel } from './PhotosPanel';
import { InspectionPanel } from './InspectionPanel';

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

export function EquipmentDetailPage() {
  const { id = '' } = useParams();
  const { can } = useSession();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [editOpen, edit] = useDisclosure(false);
  const detail = useQuery({ queryKey: ['equipment', 'detail', id], queryFn: () => call('equipment.get', { id }) });
  const history = useQuery({ queryKey: ['equipment', 'history', id], queryFn: () => call('equipment.history', { id }) });

  const remove = useMutation({
    mutationFn: () => call('equipment.remove', { id }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['equipment'] });
      void qc.invalidateQueries({ queryKey: ['customer'] });
      notify.ok('Equipamento excluído.');
      navigate(`/clientes/${detail.data?.equipment.customerId ?? ''}`);
    },
    onError: notify.error,
  });

  if (detail.isLoading) return <Loader />;
  if (detail.isError || !detail.data) return <Alert color="red">Equipamento não encontrado.</Alert>;
  const { equipment: e, photos, inspections } = detail.data;
  const editable = can('equipamentos.editar');
  const title = [e.brand, e.model].filter(Boolean).join(' ') || EQUIPMENT_TYPES[e.type];

  return (
    <>
      <Anchor
        size="sm"
        onClick={() => navigate(`/clientes/${e.customerId}`)}
        mb="xs"
        display="inline-flex"
        style={{ alignItems: 'center', gap: 4 }}
      >
        <IconArrowLeft size={14} /> {e.customerName}
      </Anchor>
      <PageHeader
        title={title}
        description={`${EQUIPMENT_TYPES[e.type]} · cadastrado em ${formatDateTime(e.createdAt)}`}
        actions={
          <Group gap="xs">
            {can('os.cadastrar') && (
              <Button
                leftSection={<IconClipboardList size={16} />}
                onClick={() => navigate(`/os/nova?cliente=${e.customerId}&equipamento=${e.id}`)}
              >
                Nova OS
              </Button>
            )}
            {editable && (
              <Button variant="default" leftSection={<IconEdit size={16} />} onClick={edit.open}>
                Editar
              </Button>
            )}
            {can('equipamentos.excluir') && (
              <Button
                variant="subtle"
                color="red"
                leftSection={<IconTrash size={16} />}
                onClick={() =>
                  modals.openConfirmModal({
                    title: 'Excluir equipamento',
                    children: (
                      <Text size="sm">O equipamento e as fotos saem do cadastro. Os arquivos e o histórico continuam guardados.</Text>
                    ),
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
          <Field label="Cliente" value={e.customerName} />
          <Field label="Tipo" value={EQUIPMENT_TYPES[e.type]} />
          <Field label="Número de série" value={e.serialNumber} />
          <Field label="TAG ou identificação" value={e.tag} />
          {EQUIPMENT_CONFIG_FIELDS[e.type].map((f) => (
            <Field key={f} label={EQUIPMENT_CONFIG_LABELS[f]} value={e[f]} />
          ))}
          {e.password && <Field label="Senha do equipamento" value={e.password} />}
        </SimpleGrid>
        {e.notes && (
          <Text size="sm" mt="md">
            <strong>Observações:</strong> {e.notes}
          </Text>
        )}
      </Card>

      <Tabs defaultValue="fotos" keepMounted={false}>
        <Tabs.List mb="md">
          <Tabs.Tab value="fotos" leftSection={<IconPhoto size={16} />}>
            Fotos ({photos.length})
          </Tabs.Tab>
          <Tabs.Tab value="avaliacao" leftSection={<IconClipboardCheck size={16} />}>
            Avaliação visual ({inspections.length})
          </Tabs.Tab>
          {can('os.visualizar') && (
            <Tabs.Tab value="os" leftSection={<IconClipboardList size={16} />}>
              Ordens de serviço
            </Tabs.Tab>
          )}
          {can('laudos.visualizar') && <Tabs.Tab value="laudos">Laudos</Tabs.Tab>}
          {can('garantias.visualizar') && <Tabs.Tab value="garantias">Garantias</Tabs.Tab>}
          <Tabs.Tab value="historico" leftSection={<IconHistory size={16} />}>
            Histórico
          </Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="fotos">
          <PhotosPanel equipmentId={e.id} photos={photos} editable={editable} />
        </Tabs.Panel>
        <Tabs.Panel value="avaliacao">
          <InspectionPanel equipmentId={e.id} inspections={inspections} editable={editable} />
        </Tabs.Panel>
        {can('os.visualizar') && (
          <Tabs.Panel value="os">
            <RelatedOrders customerId={e.customerId} equipmentId={e.id} />
          </Tabs.Panel>
        )}
        <Tabs.Panel value="laudos">
          <Card withBorder>
            <ReportsTable filter={{ equipmentId: e.id }} />
          </Card>
        </Tabs.Panel>
        <Tabs.Panel value="garantias">
          <Card withBorder p={0}>
            <WarrantiesTable filter={{ equipmentId: e.id }} />
          </Card>
        </Tabs.Panel>
        <Tabs.Panel value="historico">
          <Card>
            <HistoryList items={history.data} loading={history.isLoading} />
          </Card>
        </Tabs.Panel>
      </Tabs>

      <EquipmentFormModal opened={editOpen} onClose={edit.close} equipment={e} onSaved={() => edit.close()} />
    </>
  );
}
