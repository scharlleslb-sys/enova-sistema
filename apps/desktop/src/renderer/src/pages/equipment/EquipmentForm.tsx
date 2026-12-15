import { useEffect, useMemo, useState } from 'react';
import { Button, Group, Modal, Select, SimpleGrid, Stack, Textarea, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  EQUIPMENT_CONFIG_FIELDS,
  EQUIPMENT_CONFIG_LABELS,
  EQUIPMENT_TYPES,
  equipmentInputSchema,
  formatDocument,
  type EquipmentDTO,
  type EquipmentType,
} from '@enova/contracts';
import { call } from '../../lib/api';
import { notify } from '../../lib/notify';
import { useDebounced } from '../../lib/useDebounced';

interface Values {
  customerId: string | null;
  type: EquipmentType | null;
  brand: string;
  model: string;
  serialNumber: string;
  tag: string;
  cpu: string;
  ram: string;
  gpu: string;
  storage: string;
  os: string;
  password: string;
  notes: string;
}

const s = (v: string | null | undefined) => v ?? '';

function toValues(e?: EquipmentDTO | null, customerId?: string | null): Values {
  return {
    customerId: e?.customerId ?? customerId ?? null,
    type: e?.type ?? null,
    brand: s(e?.brand),
    model: s(e?.model),
    serialNumber: s(e?.serialNumber),
    tag: s(e?.tag),
    cpu: s(e?.cpu),
    ram: s(e?.ram),
    gpu: s(e?.gpu),
    storage: s(e?.storage),
    os: s(e?.os),
    password: s(e?.password),
    notes: s(e?.notes),
  };
}

const PLACEHOLDERS: Record<keyof typeof EQUIPMENT_CONFIG_LABELS, string> = {
  cpu: 'Ex.: Intel Core i5-1135G7',
  ram: 'Ex.: 8 GB DDR4',
  gpu: 'Ex.: NVIDIA RTX 3060',
  storage: 'Ex.: SSD 256 GB',
  os: 'Ex.: Windows 11',
};

/** Escolha do cliente dono, com pesquisa. */
export function CustomerPicker({
  value,
  initialLabel,
  onChange,
  error,
  label = 'Cliente proprietário',
  required = true,
}: {
  value: string | null;
  initialLabel?: string;
  onChange(v: string | null): void;
  error?: React.ReactNode;
  label?: string;
  required?: boolean;
}) {
  const [search, setSearch] = useState('');
  const q = useDebounced(search, 250);
  const list = useQuery({
    queryKey: ['customers', 'picker', q],
    queryFn: () => call('customers.list', { query: q, limit: 20, offset: 0 }),
  });
  const data = useMemo(() => {
    const items = (list.data?.items ?? []).map((c) => ({
      value: c.id,
      label: c.document ? `${c.name} · ${formatDocument(c.document)}` : c.name,
    }));
    if (value && initialLabel && !items.some((i) => i.value === value)) items.unshift({ value, label: initialLabel });
    return items;
  }, [list.data, value, initialLabel]);
  return (
    <Select
      label={label}
      withAsterisk={required}
      clearable={!required}
      searchable
      placeholder="Pesquise pelo nome, CPF/CNPJ ou telefone"
      data={data}
      value={value}
      onChange={onChange}
      searchValue={search}
      onSearchChange={setSearch}
      filter={({ options }) => options}
      nothingFoundMessage={list.isFetching ? 'Pesquisando...' : 'Nenhum cliente encontrado'}
      error={error}
    />
  );
}

export function EquipmentFormModal({
  opened,
  onClose,
  equipment,
  customer,
  onSaved,
}: {
  opened: boolean;
  onClose(): void;
  equipment?: EquipmentDTO | null;
  /** Cliente já escolhido (ao cadastrar pela ficha do cliente). */
  customer?: { id: string; name: string } | null;
  onSaved(e: EquipmentDTO): void;
}) {
  const qc = useQueryClient();
  const form = useForm<Values>({ initialValues: toValues(equipment, customer?.id) });

  useEffect(() => {
    if (opened) {
      const v = toValues(equipment, customer?.id);
      form.setValues(v);
      form.resetDirty(v);
      form.clearErrors();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened, equipment?.id, customer?.id]);

  const save = useMutation({
    mutationFn: async (values: Values) => {
      const parsed = equipmentInputSchema.safeParse(values);
      if (!parsed.success) {
        const errs: Record<string, string> = {};
        for (const i of parsed.error.issues) errs[i.path.join('.') || 'model'] ??= i.message;
        if (!values.customerId) errs.customerId = 'Escolha o cliente.';
        if (!values.type) errs.type = 'Escolha o tipo.';
        form.setErrors(errs);
        throw new Error('validation');
      }
      return equipment
        ? call('equipment.update', { id: equipment.id, version: equipment.version, data: parsed.data })
        : call('equipment.create', parsed.data);
    },
    onSuccess: (e) => {
      void qc.invalidateQueries({ queryKey: ['equipment'] });
      void qc.invalidateQueries({ queryKey: ['customer'] });
      void qc.invalidateQueries({ queryKey: ['customers'] });
      notify.ok(equipment ? 'Equipamento atualizado.' : 'Equipamento cadastrado.');
      onSaved(e);
    },
    onError: (e) => (e instanceof Error && e.message === 'validation' ? notify.warn('Confira os campos destacados.') : notify.error(e)),
  });

  const fields = form.values.type ? EQUIPMENT_CONFIG_FIELDS[form.values.type] : [];

  return (
    <Modal opened={opened} onClose={onClose} title={equipment ? 'Editar equipamento' : 'Novo equipamento'} size="xl" centered>
      <form onSubmit={form.onSubmit((v) => save.mutate(v))}>
        <Stack gap="sm">
          <SimpleGrid cols={2}>
            <CustomerPicker
              value={form.values.customerId}
              initialLabel={equipment?.customerName ?? customer?.name}
              onChange={(v) => form.setFieldValue('customerId', v)}
              error={form.errors.customerId}
            />
            <Select
              label="Tipo"
              withAsterisk
              data={Object.entries(EQUIPMENT_TYPES).map(([value, label]) => ({ value, label }))}
              {...form.getInputProps('type')}
            />
            <TextInput label="Marca" placeholder="Ex.: Dell" {...form.getInputProps('brand')} />
            <TextInput label="Modelo" placeholder="Ex.: Inspiron 15 3520" {...form.getInputProps('model')} />
            <TextInput label="Número de série" {...form.getInputProps('serialNumber')} />
            <TextInput label="TAG ou identificação" {...form.getInputProps('tag')} />
          </SimpleGrid>
          {!!form.values.type && (
            <SimpleGrid cols={{ base: 2, md: 3 }}>
              {fields.map((f) => (
                <TextInput key={f} label={EQUIPMENT_CONFIG_LABELS[f]} placeholder={PLACEHOLDERS[f]} {...form.getInputProps(f)} />
              ))}
              <TextInput
                label="Senha do equipamento"
                placeholder="Senha ou PIN (não sai em documentos)"
                autoComplete="off"
                {...form.getInputProps('password')}
              />
            </SimpleGrid>
          )}
          <Textarea label="Observações" autosize minRows={2} {...form.getInputProps('notes')} />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" loading={save.isPending}>
              Salvar
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
