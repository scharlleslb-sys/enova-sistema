import { useEffect, useState } from 'react';
import {
  Alert,
  Anchor,
  Button,
  Group,
  List,
  Modal,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { IconSearch } from '@tabler/icons-react';
import {
  customerInputSchema,
  formatCep,
  formatCnpj,
  formatCpf,
  formatDocument,
  formatPhone,
  onlyDigits,
  UFS,
  type CustomerDTO,
  type CustomerDuplicateDTO,
  type CustomerKind,
} from '@enova/contracts';
import { ApiError, call } from '../../lib/api';
import { notify } from '../../lib/notify';
import { useCep } from '../../lib/useCep';
import { useDebounced } from '../../lib/useDebounced';

interface Values {
  kind: CustomerKind;
  name: string;
  document: string;
  phone: string;
  whatsapp: string;
  email: string;
  cep: string;
  street: string;
  number: string;
  complement: string;
  district: string;
  city: string;
  state: string | null;
  notes: string;
}

const s = (v: string | null | undefined) => v ?? '';

function toValues(c?: CustomerDTO | null): Values {
  return {
    kind: c?.kind ?? 'pf',
    name: s(c?.name),
    document: formatDocument(c?.document),
    phone: formatPhone(c?.phone),
    whatsapp: formatPhone(c?.whatsapp),
    email: s(c?.email),
    cep: formatCep(c?.cep),
    street: s(c?.street),
    number: s(c?.number),
    complement: s(c?.complement),
    district: s(c?.district),
    city: s(c?.city),
    state: c?.state ?? null,
    notes: s(c?.notes),
  };
}

const REASONS: Record<CustomerDuplicateDTO['reasons'][number], string> = {
  documento: 'mesmo CPF/CNPJ',
  telefone: 'mesmo telefone',
  email: 'mesmo e-mail',
  nome: 'mesmo nome',
};

function DuplicateList({ items }: { items: CustomerDuplicateDTO[] }) {
  return (
    <List size="sm" spacing={2}>
      {items.map((d) => (
        <List.Item key={d.id}>
          <Anchor href={`#/clientes/${d.id}`} target="_self" size="sm">
            {d.name}
          </Anchor>{' '}
          <Text span size="xs" c="dimmed">
            ({d.reasons.map((r) => REASONS[r]).join(', ')}
            {d.phone ? ` · ${formatPhone(d.phone)}` : ''})
          </Text>
        </List.Item>
      ))}
    </List>
  );
}

/** Formulário de cliente (novo ou edição), em janela. */
export function CustomerFormModal({
  opened,
  onClose,
  customer,
  onSaved,
}: {
  opened: boolean;
  onClose(): void;
  customer?: CustomerDTO | null;
  onSaved(c: CustomerDTO): void;
}) {
  const qc = useQueryClient();
  const form = useForm<Values>({ initialValues: toValues(customer) });
  const [confirmDups, setConfirmDups] = useState<CustomerDuplicateDTO[] | null>(null);
  const [similar, setSimilar] = useState<CustomerDuplicateDTO[]>([]);
  const cep = useCep();

  useEffect(() => {
    if (opened) {
      form.setValues(toValues(customer));
      form.resetDirty(toValues(customer));
      form.clearErrors();
      setConfirmDups(null);
      setSimilar([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened, customer?.id]);

  // Verificação de possíveis duplicidades enquanto digita
  const key = useDebounced(
    JSON.stringify([
      form.values.name,
      onlyDigits(form.values.document),
      onlyDigits(form.values.phone),
      onlyDigits(form.values.whatsapp),
      form.values.email,
    ]),
    500,
  );
  useEffect(() => {
    if (!opened) return;
    const [name, document, phone, whatsapp, email] = JSON.parse(key) as string[];
    if ((name?.length ?? 0) < 3 && !document && !phone && !whatsapp && !email) return setSimilar([]);
    call('customers.findDuplicates', { excludeId: customer?.id, name, document, phone, whatsapp, email: email || null })
      .then(setSimilar)
      .catch(() => setSimilar([]));
  }, [key, opened, customer?.id]);

  const save = useMutation({
    mutationFn: async ({ values, confirm }: { values: Values; confirm: boolean }) => {
      const parsed = customerInputSchema.safeParse(values);
      if (!parsed.success) {
        const errs: Record<string, string> = {};
        for (const i of parsed.error.issues) errs[i.path.join('.')] ??= i.message;
        form.setErrors(errs);
        throw new Error('validation');
      }
      return customer
        ? call('customers.update', { id: customer.id, version: customer.version, data: parsed.data, confirmDuplicates: confirm })
        : call('customers.create', { data: parsed.data, confirmDuplicates: confirm });
    },
    onSuccess: (c) => {
      void qc.invalidateQueries({ queryKey: ['customers'] });
      void qc.invalidateQueries({ queryKey: ['customer', c.id] });
      notify.ok(customer ? 'Cadastro do cliente atualizado.' : 'Cliente cadastrado.');
      onSaved(c);
    },
    onError: (e) => {
      if (e instanceof Error && e.message === 'validation') return notify.warn('Confira os campos destacados.');
      const details =
        e instanceof ApiError ? (e.payload.details as { kind?: string; duplicates?: CustomerDuplicateDTO[] } | undefined) : undefined;
      if (details?.kind === 'possible_duplicates' && details.duplicates) return setConfirmDups(details.duplicates);
      notify.error(e);
    },
  });

  const submit = (confirm: boolean) => save.mutate({ values: form.values, confirm });
  const kind = form.values.kind;
  const fillCep = async () => {
    const r = await cep.lookup(form.values.cep);
    if (r)
      form.setValues({
        street: r.street ?? form.values.street,
        district: r.district ?? form.values.district,
        city: r.city ?? form.values.city,
        state: r.state ?? form.values.state,
        complement: form.values.complement || s(r.complement),
      });
  };

  return (
    <Modal opened={opened} onClose={onClose} title={customer ? `Editar cliente: ${customer.name}` : 'Novo cliente'} size="xl" centered>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit(false);
        }}
      >
        <Stack gap="sm">
          <SegmentedControl
            data={[
              { value: 'pf', label: 'Pessoa física' },
              { value: 'pj', label: 'Pessoa jurídica' },
            ]}
            value={kind}
            onChange={(v) => form.setValues({ kind: v as CustomerKind, document: '' })}
            w="fit-content"
          />
          <SimpleGrid cols={2}>
            <TextInput
              label={kind === 'pj' ? 'Razão social' : 'Nome completo'}
              withAsterisk
              data-autofocus
              {...form.getInputProps('name')}
            />
            <TextInput
              label={kind === 'pj' ? 'CNPJ' : 'CPF'}
              {...form.getInputProps('document')}
              onChange={(e) =>
                form.setFieldValue('document', kind === 'pj' ? formatCnpj(e.currentTarget.value) : formatCpf(e.currentTarget.value))
              }
            />
            <TextInput
              label="Telefone"
              {...form.getInputProps('phone')}
              onChange={(e) => form.setFieldValue('phone', formatPhone(e.currentTarget.value))}
            />
            <TextInput
              label="WhatsApp"
              {...form.getInputProps('whatsapp')}
              onChange={(e) => form.setFieldValue('whatsapp', formatPhone(e.currentTarget.value))}
            />
            <TextInput label="E-mail" {...form.getInputProps('email')} />
            <Group align="flex-end" gap="xs" wrap="nowrap">
              <TextInput
                label="CEP"
                style={{ flex: 1 }}
                {...form.getInputProps('cep')}
                onChange={(e) => form.setFieldValue('cep', formatCep(e.currentTarget.value))}
              />
              <Button variant="light" leftSection={<IconSearch size={16} />} onClick={fillCep} loading={cep.loading}>
                Buscar CEP
              </Button>
            </Group>
          </SimpleGrid>
          <SimpleGrid cols={{ base: 2, md: 4 }}>
            <TextInput label="Rua" style={{ gridColumn: 'span 2' }} {...form.getInputProps('street')} />
            <TextInput label="Número" {...form.getInputProps('number')} />
            <TextInput label="Complemento" {...form.getInputProps('complement')} />
            <TextInput label="Bairro" {...form.getInputProps('district')} />
            <TextInput label="Cidade" {...form.getInputProps('city')} />
            <Select label="UF" data={[...UFS]} searchable clearable {...form.getInputProps('state')} />
          </SimpleGrid>
          <Textarea label="Observações" autosize minRows={2} {...form.getInputProps('notes')} />

          {similar.length > 0 && !confirmDups && (
            <Alert color="orange" title="Possível cliente já cadastrado">
              <DuplicateList items={similar} />
            </Alert>
          )}
          {confirmDups && (
            <Alert color="orange" title="Encontramos clientes parecidos">
              <Stack gap="xs">
                <DuplicateList items={confirmDups} />
                <Text size="sm">Se for mesmo outra pessoa (ex.: parente com o mesmo telefone), confirme para salvar.</Text>
                <Group>
                  <Button color="orange" onClick={() => submit(true)} loading={save.isPending}>
                    Salvar mesmo assim
                  </Button>
                  <Button variant="default" onClick={() => setConfirmDups(null)}>
                    Voltar e corrigir
                  </Button>
                </Group>
              </Stack>
            </Alert>
          )}

          {!confirmDups && (
            <Group justify="flex-end">
              <Button variant="default" onClick={onClose}>
                Cancelar
              </Button>
              <Button type="submit" loading={save.isPending}>
                Salvar
              </Button>
            </Group>
          )}
        </Stack>
      </form>
    </Modal>
  );
}
