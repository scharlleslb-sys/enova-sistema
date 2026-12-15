import { useMemo, useState } from 'react';
import {
  ActionIcon,
  Badge,
  Button,
  Card,
  Group,
  Modal,
  NumberInput,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Textarea,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { modals } from '@mantine/modals';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconEdit, IconPackage, IconPlus, IconTool, IconTrash } from '@tabler/icons-react';
import {
  computeItem,
  formatMoney,
  formatPercent,
  ITEM_KINDS,
  PRODUCT_USAGES,
  schemas,
  type DiscountType,
  type ItemKind,
  type OsItemDTO,
  type OsTotalsDTO,
  type ProductUsage,
} from '@enova/contracts';
import { call } from '../../lib/api';
import { notify } from '../../lib/notify';
import { useSession } from '../../lib/session';
import { ServiceFormModal } from '../catalog/ServicesPage';
import { ProductFormModal } from '../catalog/ProductsPage';

/** Serviços e produtos lançados na OS, com totais. */
export function ItemsPanel({
  orderId,
  items,
  totals,
  editable,
  onChange,
  summary,
}: {
  orderId: string;
  items: OsItemDTO[];
  totals: OsTotalsDTO;
  editable: boolean;
  onChange(): void;
  /** Substitui o quadro de totais (ex.: composição do orçamento). */
  summary?: React.ReactNode;
}) {
  const [editing, setEditing] = useState<{
    kind: ItemKind;
    item: OsItemDTO | null;
    loose?: boolean;
  } | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => call('orders.removeItem', { id }),
    onSuccess: () => {
      onChange();
      notify.ok('Item removido da OS.');
    },
    onError: notify.error,
  });

  const section = (kind: ItemKind, title: string, icon: React.ReactNode) => {
    const list = items.filter((i) => i.kind === kind);
    return (
      <Card>
        <Group justify="space-between" mb="sm">
          <Group gap="xs">
            {icon}
            <Text fw={600}>{title}</Text>
          </Group>
          {editable && (
            <Group gap="xs">
              {kind === 'produto' && (
                <Button
                  size="xs"
                  variant="light"
                  leftSection={<IconPlus size={14} />}
                  onClick={() => setEditing({ kind, item: null, loose: true })}
                  title="Produto que não está no cadastro e não mexe no estoque"
                >
                  Produto avulso
                </Button>
              )}
              <Button size="xs" leftSection={<IconPlus size={14} />} onClick={() => setEditing({ kind, item: null })}>
                Adicionar {kind === 'servico' ? 'serviço' : 'produto'}
              </Button>
            </Group>
          )}
        </Group>
        {!list.length ? (
          <Text size="sm" c="dimmed">
            Nenhum {kind === 'servico' ? 'serviço' : 'produto'} lançado.
          </Text>
        ) : (
          <Table verticalSpacing="xs" layout="fixed">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Descrição</Table.Th>
                <Table.Th ta="right" w={70}>
                  Qtd.
                </Table.Th>
                <Table.Th ta="right" w={140}>
                  Unitário
                </Table.Th>
                <Table.Th ta="right" w={120}>
                  Desconto
                </Table.Th>
                <Table.Th ta="right" w={130}>
                  Total
                </Table.Th>
                {editable && <Table.Th w={70} />}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {list.map((i) => (
                <Table.Tr key={i.id}>
                  <Table.Td>
                    <Group gap={6} wrap="nowrap">
                      <Text size="sm" fw={500}>
                        {i.name}
                      </Text>
                      {isLoose(i) && (
                        <Badge size="xs" variant="light" color="orange">
                          Avulso
                        </Badge>
                      )}
                    </Group>
                    <Text size="xs" c="dimmed">
                      {[i.detail, i.usage ? PRODUCT_USAGES[i.usage] : null, i.serialNumber ? `Série ${i.serialNumber}` : null, i.notes]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  </Table.Td>
                  <Table.Td ta="right">{i.quantity}</Table.Td>
                  <Table.Td ta="right">
                    {formatMoney(i.unitPriceCents)}
                    {!isLoose(i) && i.unitPriceCents !== i.catalogPriceCents && (
                      <Text size="xs" c="dimmed">
                        cadastro {formatMoney(i.catalogPriceCents)}
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td ta="right">
                    {i.discountCents ? formatMoney(i.discountCents) : '—'}
                    {i.discountType === 'percentual' && i.discountValue > 0 && (
                      <Text size="xs" c="dimmed">
                        {formatPercent(i.discountValue)}
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td ta="right" fw={600}>
                    {formatMoney(i.totalCents)}
                  </Table.Td>
                  {editable && (
                    <Table.Td>
                      <Group gap={2} wrap="nowrap">
                        <Tooltip label="Alterar">
                          <ActionIcon
                            variant="subtle"
                            onClick={() => setEditing({ kind, item: i, loose: isLoose(i) })}
                            aria-label={`Alterar ${i.name}`}
                          >
                            <IconEdit size={16} />
                          </ActionIcon>
                        </Tooltip>
                        <Tooltip label="Remover">
                          <ActionIcon
                            variant="subtle"
                            color="red"
                            aria-label={`Remover ${i.name}`}
                            onClick={() =>
                              modals.openConfirmModal({
                                title: 'Remover da OS',
                                children: <Text size="sm">Remover "{i.name}" desta OS? A remoção fica registrada no histórico.</Text>,
                                labels: {
                                  confirm: 'Remover',
                                  cancel: 'Voltar',
                                },
                                confirmProps: { color: 'red' },
                                onConfirm: () => remove.mutate(i.id),
                              })
                            }
                          >
                            <IconTrash size={16} />
                          </ActionIcon>
                        </Tooltip>
                      </Group>
                    </Table.Td>
                  )}
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Card>
    );
  };

  const line = (label: string, value: number, negative = false) =>
    value ? (
      <Group justify="space-between">
        <Text size="sm" c="dimmed">
          {label}
        </Text>
        <Text size="sm">{negative ? `− ${formatMoney(value)}` : formatMoney(value)}</Text>
      </Group>
    ) : null;

  return (
    <Stack>
      {section('servico', 'Serviços', <IconTool size={18} />)}
      {section('produto', 'Produtos e peças', <IconPackage size={18} />)}
      {summary ?? (
        <Card>
          <Stack gap={4} maw={360} ml="auto">
            {line('Subtotal de serviços', totals.servicesGrossCents)}
            {line('Desconto nos serviços', totals.servicesDiscountCents, true)}
            {line('Subtotal de produtos', totals.productsGrossCents)}
            {line('Desconto nos produtos', totals.productsDiscountCents, true)}
            <Group justify="space-between" pt={4} style={{ borderTop: '1px solid var(--mantine-color-gray-3)' }}>
              <Text fw={700}>Total</Text>
              <Text fw={700} fz="lg" aria-label="Total da OS">
                {formatMoney(totals.totalCents)}
              </Text>
            </Group>
          </Stack>
        </Card>
      )}
      {editing && (
        <ItemModal
          orderId={orderId}
          kind={editing.kind}
          item={editing.item}
          loose={!!editing.loose}
          onClose={() => setEditing(null)}
          onSaved={onChange}
        />
      )}
    </Stack>
  );
}

/** Produto avulso: digitado na OS, sem cadastro e sem estoque. */
const isLoose = (i: OsItemDTO) => i.kind === 'produto' && !i.catalogId;

const money = {
  prefix: 'R$ ',
  decimalSeparator: ',',
  thousandSeparator: '.',
  decimalScale: 2,
  fixedDecimalScale: true,
  hideControls: true,
  allowNegative: false,
} as const;

interface CatalogOption {
  value: string;
  label: string;
  priceCents: number;
  hint: string | null;
}

function ItemModal({
  orderId,
  kind,
  item,
  loose,
  onClose,
  onSaved,
}: {
  orderId: string;
  kind: ItemKind;
  item: OsItemDTO | null;
  loose: boolean;
  onClose(): void;
  onSaved(): void;
}) {
  const { can } = useSession();
  const qc = useQueryClient();
  const [catalogId, setCatalogId] = useState<string | null>(item?.catalogId ?? null);
  const [quantity, setQuantity] = useState(item?.quantity ?? 1);
  const [unit, setUnit] = useState<number | null>(item?.unitPriceCents ?? null);
  const [discountType, setDiscountType] = useState<DiscountType>(item?.discountType ?? 'valor');
  const [discountValue, setDiscountValue] = useState<number>(item?.discountValue ?? 0);
  const [notes, setNotes] = useState(item?.notes ?? '');
  const [usage, setUsage] = useState<ProductUsage | null>(item?.usage ?? null);
  const [serial, setSerial] = useState(item?.serialNumber ?? '');
  const [lName, setLName] = useState(item?.name ?? '');
  const [lDetail, setLDetail] = useState(item?.detail ?? '');
  const [lCategory, setLCategory] = useState(item?.category ?? '');
  const [lWarranty, setLWarranty] = useState<number | null>(item ? item.warrantyDays : null);
  const [lCost, setLCost] = useState<number | null>(item?.unitCostCents ?? null);
  const canSee = can(kind === 'servico' ? 'servicos.visualizar' : 'produtos.visualizar');
  const canCreate = can(kind === 'servico' ? 'servicos.cadastrar' : 'produtos.cadastrar');
  const [creating, setCreating] = useState(false);
  const picked = (id: string, priceCents: number) => {
    setCatalogId(id);
    setUnit(priceCents);
    void options.refetch();
  };

  const options = useQuery({
    queryKey: [kind === 'servico' ? 'services' : 'products', 'pick'],
    enabled: !item && !loose && canSee,
    queryFn: async (): Promise<CatalogOption[]> =>
      kind === 'servico'
        ? (
            await call('services.list', {
              status: 'ativos',
              limit: 500,
              offset: 0,
            })
          ).items.map((s) => ({
            value: s.id,
            label: s.name,
            priceCents: s.priceCents,
            hint: s.category,
          }))
        : (
            await call('products.list', {
              status: 'ativos',
              limit: 500,
              offset: 0,
            })
          ).items.map((p) => ({
            value: p.id,
            label: [p.name, [p.brand, p.model].filter(Boolean).join(' ')].filter(Boolean).join(' · '),
            priceCents: p.priceCents,
            hint: [p.internalCode ? `cód. ${p.internalCode}` : null, `estoque ${p.stockQty}`].filter(Boolean).join(' · '),
          })),
  });
  const data = useMemo(() => options.data ?? [], [options.data]);
  const calc = computeItem(quantity || 0, unit ?? 0, discountType, discountValue);

  const save = useMutation({
    mutationFn: async () => {
      const values = {
        quantity,
        unitPriceCents: unit ?? 0,
        discountType,
        discountValue,
        notes: notes || null,
        usage: kind === 'produto' ? usage : null,
        serialNumber: kind === 'produto' ? serial || null : null,
      };
      const looseData = loose
        ? { name: lName, detail: lDetail || null, category: lCategory || null, warrantyDays: lWarranty, unitCostCents: lCost }
        : undefined;
      if (item) {
        const input = schemas['orders.updateItem'].safeParse({
          id: item.id,
          version: item.version,
          values,
          loose: looseData,
        });
        if (!input.success) throw new Error(input.error.issues[0]?.message);
        return call('orders.updateItem', input.data);
      }
      if (!loose && !catalogId) throw new Error(`Escolha o ${kind === 'servico' ? 'serviço' : 'produto'}.`);
      const input = schemas['orders.addItem'].safeParse({
        orderId,
        kind,
        catalogId: loose ? null : catalogId,
        loose: looseData,
        values,
      });
      if (!input.success) throw new Error(input.error.issues[0]?.message);
      return call('orders.addItem', input.data);
    },
    onSuccess: () => {
      onSaved();
      void qc.invalidateQueries({
        queryKey: [kind === 'servico' ? 'services' : 'products'],
      });
      notify.ok(item ? 'Item alterado.' : loose ? 'Produto avulso incluído na OS.' : `${ITEM_KINDS[kind]} incluído na OS.`);
      onClose();
    },
    onError: notify.error,
  });

  const title = item
    ? `Alterar ${item.name}`
    : loose
      ? 'Adicionar produto avulso'
      : kind === 'servico'
        ? 'Adicionar serviço'
        : 'Adicionar produto';
  return (
    <Modal opened onClose={onClose} title={title} size="lg" centered>
      <Stack>
        {loose && (
          <>
            <Text size="xs" c="dimmed">
              Produto avulso não vem do cadastro e não mexe no estoque. O custo informado entra no custo das peças quando a OS é entregue.
            </Text>
            <SimpleGrid cols={2}>
              <TextInput
                label="Produto"
                withAsterisk
                maxLength={160}
                value={lName}
                onChange={(e) => setLName(e.currentTarget.value)}
                data-autofocus
              />
              <TextInput label="Marca / modelo" maxLength={160} value={lDetail} onChange={(e) => setLDetail(e.currentTarget.value)} />
            </SimpleGrid>
            <SimpleGrid cols={3}>
              <TextInput label="Categoria" maxLength={80} value={lCategory} onChange={(e) => setLCategory(e.currentTarget.value)} />
              <NumberInput
                label="Garantia (dias)"
                min={0}
                max={3650}
                allowDecimal={false}
                allowNegative={false}
                value={lWarranty ?? ''}
                onChange={(x) => setLWarranty(x === '' ? null : Number(x))}
              />
              <NumberInput
                label="Custo unitário"
                {...money}
                value={lCost == null ? '' : lCost / 100}
                onChange={(x) => setLCost(x === '' ? null : Math.round(Number(x) * 100))}
              />
            </SimpleGrid>
          </>
        )}
        {!item &&
          !loose &&
          (canSee ? (
            <Group align="flex-end" gap="xs" wrap="nowrap">
              <Select
                style={{ flex: 1 }}
                label={kind === 'servico' ? 'Serviço' : 'Produto'}
                withAsterisk
                searchable
                placeholder={kind === 'servico' ? 'Pesquise o serviço cadastrado' : 'Pesquise por nome, marca, código'}
                data={data.map((o) => ({
                  value: o.value,
                  label: o.hint ? `${o.label} (${o.hint})` : o.label,
                }))}
                value={catalogId}
                onChange={(id) => {
                  setCatalogId(id);
                  const o = data.find((x) => x.value === id);
                  if (o) setUnit(o.priceCents);
                }}
                nothingFoundMessage={
                  options.isLoading
                    ? 'Carregando...'
                    : `Nenhum ${kind === 'servico' ? 'serviço' : 'produto'} ativo encontrado. Cadastre em ${kind === 'servico' ? 'Serviços' : 'Produtos'}.`
                }
                data-autofocus
              />
              {canCreate && (
                <Button variant="light" leftSection={<IconPlus size={16} />} onClick={() => setCreating(true)}>
                  {kind === 'servico' ? 'Novo serviço' : 'Novo produto'}
                </Button>
              )}
            </Group>
          ) : (
            <Text size="sm" c="red">
              Você não tem permissão para ver o cadastro de {kind === 'servico' ? 'serviços' : 'produtos'}.
            </Text>
          ))}
        <SimpleGrid cols={3}>
          <NumberInput
            label="Quantidade"
            withAsterisk
            min={1}
            allowDecimal={false}
            allowNegative={false}
            value={quantity}
            onChange={(x) => setQuantity(Number(x) || 0)}
          />
          <NumberInput
            label="Valor unitário"
            withAsterisk
            prefix="R$ "
            decimalSeparator=","
            thousandSeparator="."
            decimalScale={2}
            fixedDecimalScale
            hideControls
            allowNegative={false}
            value={unit == null ? '' : unit / 100}
            onChange={(x) => setUnit(x === '' ? null : Math.round(Number(x) * 100))}
          />
          <Stack gap={4}>
            <Group justify="space-between" gap={4}>
              <Text size="sm" fw={500}>
                Desconto
              </Text>
              <SegmentedControl
                size="xs"
                value={discountType}
                onChange={(t) => {
                  setDiscountType(t as DiscountType);
                  setDiscountValue(0);
                }}
                data={[
                  { value: 'valor', label: 'R$' },
                  { value: 'percentual', label: '%' },
                ]}
                aria-label="Tipo de desconto"
              />
            </Group>
            <NumberInput
              aria-label="Desconto"
              prefix={discountType === 'valor' ? 'R$ ' : undefined}
              suffix={discountType === 'percentual' ? ' %' : undefined}
              decimalSeparator=","
              thousandSeparator="."
              decimalScale={2}
              hideControls
              allowNegative={false}
              max={discountType === 'percentual' ? 100 : undefined}
              value={discountValue / 100}
              onChange={(x) => setDiscountValue(Math.round(Number(x || 0) * 100))}
            />
          </Stack>
        </SimpleGrid>
        {kind === 'produto' && (
          <SimpleGrid cols={2}>
            <Select
              label="Tipo de uso"
              clearable
              data={Object.entries(PRODUCT_USAGES).map(([value, label]) => ({
                value,
                label,
              }))}
              value={usage}
              onChange={(x) => setUsage(x as ProductUsage | null)}
            />
            <TextInput label="Número de série" value={serial} onChange={(e) => setSerial(e.currentTarget.value)} maxLength={80} />
          </SimpleGrid>
        )}
        <Textarea
          label="Observações"
          autosize
          minRows={1}
          value={notes}
          onChange={(e) => setNotes(e.currentTarget.value)}
          maxLength={1000}
        />
        <Card withBorder padding="sm" bg="gray.0">
          <Group justify="space-between">
            <Text size="sm" c="dimmed">
              {quantity || 0} × {formatMoney(unit ?? 0)}
              {calc.discountCents ? ` − ${formatMoney(calc.discountCents)}` : ''}
            </Text>
            <Text fw={700} aria-label="Total do item">
              {formatMoney(calc.totalCents)}
            </Text>
          </Group>
        </Card>
        <Text size="xs" c="dimmed">
          Alterar o valor aqui vale só para esta OS; o preço do cadastro não muda.
        </Text>
        {creating &&
          (kind === 'servico' ? (
            <ServiceFormModal service={null} onClose={() => setCreating(false)} onSaved={(x) => picked(x.id, x.priceCents)} />
          ) : (
            <ProductFormModal product={null} onClose={() => setCreating(false)} onSaved={(x) => picked(x.id, x.priceCents)} />
          ))}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending}>
            {item ? 'Salvar' : 'Adicionar'}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
