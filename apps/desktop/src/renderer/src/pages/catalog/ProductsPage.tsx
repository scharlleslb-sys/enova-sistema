import { useEffect, useState } from 'react';
import {
  Alert,
  Autocomplete,
  Badge,
  Button,
  Card,
  Group,
  Image,
  Loader,
  Modal,
  NumberInput,
  Pagination,
  SegmentedControl,
  Select,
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
import { IconPhoto, IconPhotoX, IconPlus, IconSearch, IconTrash } from '@tabler/icons-react';
import { useSearchParams } from 'react-router-dom';
import { formatMoney, productInputSchema, type ProductDTO, type ProductInput } from '@enova/contracts';
import { call, desktop } from '../../lib/api';
import { notify } from '../../lib/notify';
import { useSession } from '../../lib/session';
import { useDebounced } from '../../lib/useDebounced';
import { PageHeader } from '../../components/PageHeader';
import { MoneyInput } from '../../components/MoneyInput';

const PAGE = 30;
type Status = 'ativos' | 'inativos' | 'todos';
interface PickedImage {
  path: string;
  dataUrl: string;
}

export function ProductsPage() {
  const { can } = useSession();
  const [params, setParams] = useSearchParams();
  const lowOnly = params.get('baixo') === '1';
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<Status>('ativos');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<ProductDTO | 'new' | null>(null);
  const q = useDebounced(query, 250);
  const list = useQuery({
    queryKey: ['products', q, status, lowOnly, page],
    queryFn: () =>
      call('products.list', {
        query: q,
        status,
        lowStockOnly: lowOnly || undefined,
        limit: PAGE,
        offset: (page - 1) * PAGE,
      }),
    placeholderData: (prev) => prev,
  });

  return (
    <>
      <PageHeader
        title="Produtos"
        description="Produtos, peças e componentes. Pesquise por nome, marca, modelo, código interno ou código de barras."
        actions={
          can('produtos.cadastrar') && (
            <Button leftSection={<IconPlus size={16} />} onClick={() => setEditing('new')}>
              Novo produto
            </Button>
          )
        }
      />
      <Card>
        <Group mb="md" align="flex-end">
          <TextInput
            style={{ flex: 1 }}
            placeholder="Pesquisar produto"
            aria-label="Pesquisar produto"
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
          <Button
            variant={lowOnly ? 'filled' : 'default'}
            color="orange"
            onClick={() => {
              const p = new URLSearchParams(params);
              if (lowOnly) p.delete('baixo');
              else p.set('baixo', '1');
              setParams(p, { replace: true });
              setPage(1);
            }}
          >
            Estoque baixo
          </Button>
        </Group>
        {lowOnly && (
          <Alert color="orange" mb="md" withCloseButton onClose={() => (params.delete('baixo'), setParams(params, { replace: true }))}>
            Mostrando só produtos com estoque no mínimo ou abaixo.
          </Alert>
        )}
        {list.isLoading ? (
          <Loader size="sm" />
        ) : !list.data?.items.length ? (
          <Text c="dimmed" size="sm">
            {q || status !== 'ativos' || lowOnly ? 'Nenhum produto encontrado.' : 'Nenhum produto cadastrado ainda.'}
          </Text>
        ) : (
          <>
            <Table highlightOnHover verticalSpacing="sm">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Produto</Table.Th>
                  <Table.Th>Categoria</Table.Th>
                  <Table.Th>Código</Table.Th>
                  <Table.Th ta="right">Preço de venda</Table.Th>
                  <Table.Th ta="right">Estoque</Table.Th>
                  <Table.Th>Situação</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {list.data.items.map((p) => (
                  <Table.Tr key={p.id} style={{ cursor: 'pointer' }} onClick={() => setEditing(p)}>
                    <Table.Td>
                      <Text size="sm" fw={500}>
                        {p.name}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {[p.brand, p.model].filter(Boolean).join(' ') || ' '}
                      </Text>
                    </Table.Td>
                    <Table.Td>{p.category ?? '—'}</Table.Td>
                    <Table.Td>{p.internalCode ?? p.barcode ?? '—'}</Table.Td>
                    <Table.Td ta="right">{formatMoney(p.priceCents)}</Table.Td>
                    <Table.Td ta="right">
                      <Text size="sm" c={p.lowStock ? 'orange.8' : undefined} fw={p.lowStock ? 700 : undefined}>
                        {p.stockQty}
                        {p.minStock ? ` / mín. ${p.minStock}` : ''}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Group gap={4}>
                        <Badge variant="light" color={p.active ? 'enova' : 'gray'}>
                          {p.active ? 'Ativo' : 'Inativo'}
                        </Badge>
                        {p.lowStock && (
                          <Badge variant="light" color="orange">
                            Estoque baixo
                          </Badge>
                        )}
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
            <Group justify="space-between" mt="md">
              <Text size="sm" c="dimmed">
                {list.data.total} produto(s)
              </Text>
              {list.data.total > PAGE && <Pagination total={Math.ceil(list.data.total / PAGE)} value={page} onChange={setPage} size="sm" />}
            </Group>
          </>
        )}
      </Card>
      {editing && <ProductFormModal product={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

const emptyProduct: ProductInput = {
  name: '',
  category: null,
  brand: null,
  model: null,
  specs: null,
  internalCode: null,
  barcode: null,
  costCents: null,
  priceCents: 0,
  stockQty: 0,
  minStock: 0,
  supplier: null,
  supplierId: null,
  warrantyDays: null,
  active: true,
};

export function ProductFormModal({
  product: initial,
  onClose,
  onSaved,
}: {
  product: ProductDTO | null;
  onClose(): void;
  onSaved?(p: ProductDTO): void;
}) {
  const { can } = useSession();
  const qc = useQueryClient();
  const [product, setProduct] = useState(initial);
  const editable = product ? can('produtos.editar') : can('produtos.cadastrar');
  const [v, setV] = useState<ProductInput>(initial ?? emptyProduct);
  const suppliers = useQuery({ queryKey: ['suppliers'], queryFn: () => call('suppliers.list', {}) });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [newPhoto, setNewPhoto] = useState<PickedImage | null>(null);
  const categories = useQuery({
    queryKey: ['products', 'categories'],
    queryFn: () => call('products.categories'),
  });
  const photo = useQuery({
    queryKey: ['products', 'photo', product?.id, product?.version],
    queryFn: () => call('products.photo', { id: product!.id }),
    enabled: !!product?.hasPhoto,
  });
  const set = <K extends keyof ProductInput>(k: K, val: ProductInput[K]) => setV((x) => ({ ...x, [k]: val }));
  const txt = (k: keyof ProductInput) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    set(k, (e.currentTarget.value || null) as never);
  useEffect(() => setErrors({}), [v]);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['products'] });
    void qc.invalidateQueries({ queryKey: ['stock'] });
  };
  const save = useMutation({
    mutationFn: async () => {
      const parsed = productInputSchema.safeParse(v);
      if (!parsed.success) {
        setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
        throw new Error(parsed.error.issues[0]?.message);
      }
      return product
        ? call('products.update', {
            id: product.id,
            version: product.version,
            data: parsed.data,
          })
        : call('products.create', {
            data: parsed.data,
            photoPath: newPhoto?.path ?? null,
          });
    },
    onSuccess: (saved) => {
      onSaved?.(saved);
      refresh();
      notify.ok(product ? 'Produto atualizado.' : 'Produto cadastrado.');
      onClose();
    },
    onError: notify.error,
  });
  const choose = async () => {
    try {
      const img = await desktop<PickedImage | null>('chooseImage', 'Escolher foto do produto');
      if (!img) return;
      if (!product) return setNewPhoto(img);
      const saved = await call('products.setPhoto', {
        id: product.id,
        filePath: img.path,
      });
      setProduct(saved);
      refresh();
      notify.ok('Foto do produto salva.');
    } catch (e) {
      notify.error(e);
    }
  };
  const removePhoto = useMutation({
    mutationFn: () => call('products.removePhoto', { id: product!.id }),
    onSuccess: (saved) => {
      setProduct(saved);
      refresh();
    },
    onError: notify.error,
  });
  const remove = useMutation({
    mutationFn: () => call('products.remove', { id: product!.id }),
    onSuccess: () => {
      refresh();
      notify.ok('Produto excluído.');
      onClose();
    },
    onError: notify.error,
  });
  const shownPhoto = newPhoto?.dataUrl ?? (product?.hasPhoto ? photo.data?.dataUrl : null);

  return (
    <Modal opened onClose={onClose} title={product ? product.name : 'Novo produto'} size="xl" centered>
      <Stack>
        <Group align="flex-start" wrap="nowrap">
          <Stack gap="xs" w={150} align="center">
            {shownPhoto ? (
              <Image src={shownPhoto} w={150} h={150} fit="contain" radius="sm" bg="gray.0" alt="Foto do produto" />
            ) : (
              <Stack w={150} h={150} align="center" justify="center" bg="gray.0" style={{ borderRadius: 6 }}>
                <IconPhoto size={36} color="var(--mantine-color-gray-5)" />
                <Text size="xs" c="dimmed">
                  Sem foto
                </Text>
              </Stack>
            )}
            {editable && (
              <Group gap={4}>
                <Button size="xs" variant="light" onClick={choose}>
                  {shownPhoto ? 'Trocar foto' : 'Inserir foto'}
                </Button>
                {product?.hasPhoto && (
                  <Button size="xs" variant="subtle" color="red" onClick={() => removePhoto.mutate()} aria-label="Remover foto" px={6}>
                    <IconPhotoX size={14} />
                  </Button>
                )}
              </Group>
            )}
          </Stack>
          <Stack style={{ flex: 1 }} gap="sm">
            <TextInput
              label="Nome"
              withAsterisk
              value={v.name}
              onChange={(e) => set('name', e.currentTarget.value)}
              error={errors.name}
              readOnly={!editable}
              data-autofocus
              maxLength={160}
            />
            <SimpleGrid cols={3}>
              <Autocomplete
                label="Categoria"
                data={categories.data ?? []}
                value={v.category ?? ''}
                onChange={(x) => set('category', x || null)}
                readOnly={!editable}
                maxLength={80}
              />
              <TextInput label="Marca" value={v.brand ?? ''} onChange={txt('brand')} readOnly={!editable} maxLength={80} />
              <TextInput label="Modelo" value={v.model ?? ''} onChange={txt('model')} readOnly={!editable} maxLength={80} />
              <TextInput
                label="Código interno"
                value={v.internalCode ?? ''}
                onChange={txt('internalCode')}
                readOnly={!editable}
                maxLength={40}
              />
              <TextInput label="Código de barras" value={v.barcode ?? ''} onChange={txt('barcode')} readOnly={!editable} maxLength={40} />
              <Select
                label="Fornecedor"
                placeholder={v.supplier ?? 'Escolha um fornecedor'}
                data={(suppliers.data ?? []).map((x) => ({ value: x.id, label: x.name }))}
                value={v.supplierId}
                onChange={(x) => set('supplierId', x)}
                searchable
                clearable
                readOnly={!editable}
                nothingFoundMessage="Cadastre fornecedores em Estoque › Fornecedores"
              />
            </SimpleGrid>
          </Stack>
        </Group>
        <Textarea
          label="Especificações"
          autosize
          minRows={2}
          value={v.specs ?? ''}
          onChange={txt('specs')}
          readOnly={!editable}
          maxLength={2000}
        />
        <SimpleGrid cols={5}>
          <MoneyInput label="Custo" value={v.costCents} onChange={(c) => set('costCents', c)} readOnly={!editable} />
          <MoneyInput
            label="Preço de venda"
            withAsterisk
            value={v.priceCents}
            onChange={(c) => set('priceCents', c ?? 0)}
            error={errors.priceCents}
            readOnly={!editable}
          />
          {product ? (
            <NumberInput
              label="Estoque atual"
              description="Para mudar, use Estoque › Movimentar"
              value={product.stockQty}
              readOnly
              variant="filled"
            />
          ) : (
            <NumberInput
              label="Estoque inicial"
              min={0}
              allowDecimal={false}
              allowNegative={false}
              value={v.stockQty}
              onChange={(x) => set('stockQty', Number(x) || 0)}
              error={errors.stockQty}
              readOnly={!editable}
            />
          )}
          <NumberInput
            label="Estoque mínimo"
            min={0}
            allowDecimal={false}
            allowNegative={false}
            value={v.minStock}
            onChange={(x) => set('minStock', Number(x) || 0)}
            readOnly={!editable}
          />
          <NumberInput
            label="Garantia (dias)"
            min={0}
            max={3650}
            allowDecimal={false}
            value={v.warrantyDays ?? ''}
            onChange={(x) => set('warrantyDays', x === '' ? null : Number(x))}
            readOnly={!editable}
          />
        </SimpleGrid>
        {v.costCents != null && v.priceCents > 0 && (
          <Text size="xs" c="dimmed">
            Margem: {formatMoney(v.priceCents - v.costCents)} (
            {(((v.priceCents - v.costCents) / v.priceCents) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% do preço)
          </Text>
        )}
        <Switch
          label="Ativo (aparece para lançar nas OS)"
          checked={v.active}
          onChange={(e) => set('active', e.currentTarget.checked)}
          disabled={!editable}
        />
        {product && (
          <Text size="xs" c="dimmed">
            Usado em {product.usageCount} item(ns) de OS. Mudanças aqui não alteram OS já lançadas. Alterações de estoque ficam registradas
            na auditoria.
          </Text>
        )}
        <Group justify="space-between">
          {product && can('produtos.excluir') && product.usageCount === 0 ? (
            <Button
              variant="subtle"
              color="red"
              leftSection={<IconTrash size={16} />}
              onClick={() =>
                modals.openConfirmModal({
                  title: 'Excluir produto',
                  children: <Text size="sm">Excluir o produto "{product.name}"? Ele nunca foi usado em OS.</Text>,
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
