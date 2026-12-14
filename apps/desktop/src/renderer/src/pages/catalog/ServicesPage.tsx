import { useEffect, useState } from 'react';
import {
  Autocomplete,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  Modal,
  NumberInput,
  Pagination,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { modals } from '@mantine/modals';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconPlus, IconSearch, IconTrash } from '@tabler/icons-react';
import { formatMoney, serviceInputSchema, type ServiceDTO, type ServiceInput } from '@enova/contracts';
import { call } from '../../lib/api';
import { notify } from '../../lib/notify';
import { useSession } from '../../lib/session';
import { useDebounced } from '../../lib/useDebounced';
import { PageHeader } from '../../components/PageHeader';
import { MoneyInput } from '../../components/MoneyInput';

const PAGE = 30;
type Status = 'ativos' | 'inativos' | 'todos';

export function formatMinutes(m: number | null) {
  if (m == null) return '—';
  const h = Math.floor(m / 60);
  const r = m % 60;
  return h ? `${h} h${r ? ` ${r} min` : ''}` : `${r} min`;
}

export function ServicesPage() {
  const { can } = useSession();
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<Status>('ativos');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<ServiceDTO | 'new' | null>(null);
  const q = useDebounced(query, 250);
  const list = useQuery({
    queryKey: ['services', q, status, page],
    queryFn: () =>
      call('services.list', {
        query: q,
        status,
        limit: PAGE,
        offset: (page - 1) * PAGE,
      }),
    placeholderData: (prev) => prev,
  });

  return (
    <>
      <PageHeader
        title="Serviços"
        description="Serviços que a assistência executa, com preço padrão, tempo estimado e garantia. O preço pode ser ajustado em cada OS."
        actions={
          can('servicos.cadastrar') && (
            <Button leftSection={<IconPlus size={16} />} onClick={() => setEditing('new')}>
              Novo serviço
            </Button>
          )
        }
      />
      <Card>
        <Group mb="md" align="flex-end">
          <TextInput
            style={{ flex: 1 }}
            placeholder="Pesquisar serviço por nome, categoria ou descrição"
            aria-label="Pesquisar serviço"
            leftSection={<IconSearch size={16} />}
            value={query}
            onChange={(e) => {
              setQuery(e.currentTarget.value);
              setPage(1);
            }}
            autoFocus
          />
          <SegmentedControl
            value={status}
            onChange={(v) => {
              setStatus(v as Status);
              setPage(1);
            }}
            data={[
              { value: 'ativos', label: 'Ativos' },
              { value: 'inativos', label: 'Inativos' },
              { value: 'todos', label: 'Todos' },
            ]}
          />
        </Group>
        {list.isLoading ? (
          <Loader size="sm" />
        ) : !list.data?.items.length ? (
          <Text c="dimmed" size="sm">
            {q || status !== 'ativos'
              ? 'Nenhum serviço encontrado.'
              : 'Nenhum serviço cadastrado ainda. Cadastre os serviços que a Enova executa.'}
          </Text>
        ) : (
          <>
            <Table highlightOnHover verticalSpacing="sm">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Serviço</Table.Th>
                  <Table.Th>Categoria</Table.Th>
                  <Table.Th ta="right">Preço padrão</Table.Th>
                  <Table.Th>Tempo estimado</Table.Th>
                  <Table.Th>Garantia</Table.Th>
                  <Table.Th>Situação</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {list.data.items.map((s) => (
                  <Table.Tr key={s.id} style={{ cursor: 'pointer' }} onClick={() => setEditing(s)}>
                    <Table.Td>
                      <Text size="sm" fw={500}>
                        {s.name}
                      </Text>
                      {s.description && (
                        <Text size="xs" c="dimmed" lineClamp={1} maw={380}>
                          {s.description}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>{s.category ?? '—'}</Table.Td>
                    <Table.Td ta="right">{formatMoney(s.priceCents)}</Table.Td>
                    <Table.Td>{formatMinutes(s.estimatedMinutes)}</Table.Td>
                    <Table.Td>{s.warrantyDays ? `${s.warrantyDays} dias` : '—'}</Table.Td>
                    <Table.Td>
                      <Badge variant="light" color={s.active ? 'enova' : 'gray'}>
                        {s.active ? 'Ativo' : 'Inativo'}
                      </Badge>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
            <Group justify="space-between" mt="md">
              <Text size="sm" c="dimmed">
                {list.data.total} serviço(s)
              </Text>
              {list.data.total > PAGE && <Pagination total={Math.ceil(list.data.total / PAGE)} value={page} onChange={setPage} size="sm" />}
            </Group>
          </>
        )}
      </Card>
      {editing && <ServiceFormModal service={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

const emptyService: ServiceInput = {
  name: '',
  category: null,
  description: null,
  priceCents: 0,
  estimatedMinutes: null,
  warrantyDays: null,
  notes: null,
  active: true,
};

export function ServiceFormModal({
  service,
  onClose,
  onSaved,
}: {
  service: ServiceDTO | null;
  onClose(): void;
  onSaved?(s: ServiceDTO): void;
}) {
  const { can } = useSession();
  const qc = useQueryClient();
  const editable = service ? can('servicos.editar') : can('servicos.cadastrar');
  const [v, setV] = useState<ServiceInput>(service ?? emptyService);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const categories = useQuery({
    queryKey: ['services', 'categories'],
    queryFn: () => call('services.categories'),
  });
  const set = <K extends keyof ServiceInput>(k: K, val: ServiceInput[K]) => setV((x) => ({ ...x, [k]: val }));
  useEffect(() => setErrors({}), [v]);

  const done = (msg: string) => {
    void qc.invalidateQueries({ queryKey: ['services'] });
    notify.ok(msg);
    onClose();
  };
  const save = useMutation({
    mutationFn: async () => {
      const parsed = serviceInputSchema.safeParse(v);
      if (!parsed.success) {
        setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
        throw new Error(parsed.error.issues[0]?.message);
      }
      return service
        ? call('services.update', {
            id: service.id,
            version: service.version,
            data: parsed.data,
          })
        : call('services.create', parsed.data);
    },
    onSuccess: (saved) => {
      onSaved?.(saved);
      done(service ? 'Serviço atualizado.' : 'Serviço cadastrado.');
    },
    onError: notify.error,
  });
  const remove = useMutation({
    mutationFn: () => call('services.remove', { id: service!.id }),
    onSuccess: () => done('Serviço excluído.'),
    onError: notify.error,
  });

  return (
    <Modal opened onClose={onClose} title={service ? service.name : 'Novo serviço'} size="lg" centered>
      <Stack>
        <TextInput
          label="Nome do serviço"
          withAsterisk
          value={v.name}
          onChange={(e) => set('name', e.currentTarget.value)}
          error={errors.name}
          readOnly={!editable}
          data-autofocus
          maxLength={160}
        />
        <SimpleGrid cols={2}>
          <Autocomplete
            label="Categoria"
            data={categories.data ?? []}
            value={v.category ?? ''}
            onChange={(x) => set('category', x || null)}
            readOnly={!editable}
            maxLength={80}
          />
          <MoneyInput
            label="Preço padrão"
            withAsterisk
            value={v.priceCents}
            onChange={(c) => set('priceCents', c ?? 0)}
            error={errors.priceCents}
            readOnly={!editable}
          />
          <NumberInput
            label="Tempo estimado (minutos)"
            min={0}
            allowDecimal={false}
            value={v.estimatedMinutes ?? ''}
            onChange={(x) => set('estimatedMinutes', x === '' ? null : Number(x))}
            readOnly={!editable}
          />
          <NumberInput
            label="Prazo de garantia (dias)"
            min={0}
            max={3650}
            allowDecimal={false}
            value={v.warrantyDays ?? ''}
            onChange={(x) => set('warrantyDays', x === '' ? null : Number(x))}
            readOnly={!editable}
          />
        </SimpleGrid>
        <Textarea
          label="Descrição"
          autosize
          minRows={2}
          value={v.description ?? ''}
          onChange={(e) => set('description', e.currentTarget.value || null)}
          readOnly={!editable}
          maxLength={2000}
        />
        <Textarea
          label="Observações"
          autosize
          minRows={2}
          value={v.notes ?? ''}
          onChange={(e) => set('notes', e.currentTarget.value || null)}
          readOnly={!editable}
          maxLength={2000}
        />
        <Switch
          label="Ativo (aparece para lançar nas OS)"
          checked={v.active}
          onChange={(e) => set('active', e.currentTarget.checked)}
          disabled={!editable}
        />
        {service && (
          <Text size="xs" c="dimmed">
            Usado em {service.usageCount} item(ns) de OS. Mudanças aqui não alteram OS já lançadas.
          </Text>
        )}
        <Group justify="space-between">
          {service && can('servicos.excluir') && service.usageCount === 0 ? (
            <Button
              variant="subtle"
              color="red"
              leftSection={<IconTrash size={16} />}
              onClick={() =>
                modals.openConfirmModal({
                  title: 'Excluir serviço',
                  children: <Text size="sm">Excluir o serviço "{service.name}"? Ele nunca foi usado em OS.</Text>,
                  labels: { confirm: 'Excluir', cancel: 'Voltar' },
                  confirmProps: { color: 'red' },
                  onConfirm: () => remove.mutate(),
                })
              }
            >
              Excluir
            </Button>
          ) : (
            <span />
          )}
          <Group>
            <Button variant="default" onClick={onClose}>
              {editable ? 'Cancelar' : 'Fechar'}
            </Button>
            {editable && (
              <Button onClick={() => save.mutate()} loading={save.isPending}>
                Salvar
              </Button>
            )}
          </Group>
        </Group>
      </Stack>
    </Modal>
  );
}
