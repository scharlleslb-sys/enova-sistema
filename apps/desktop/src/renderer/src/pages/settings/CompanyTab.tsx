import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  ColorInput,
  Group,
  Image,
  Loader,
  Modal,
  NumberInput,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { modals } from '@mantine/modals';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconDeviceFloppy, IconEye, IconPhotoUp, IconSearch, IconTrash } from '@tabler/icons-react';
import {
  companyInputSchema,
  formatCep,
  formatCnpj,
  formatCpf,
  formatDocument,
  formatPhone,
  onlyDigits,
  UFS,
  type AssetKind,
  type CompanyAssetDTO,
  type CompanyDTO,
  type DocumentPreferences,
} from '@enova/contracts';
import { call, desktop } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { notify } from '../../lib/notify';
import { useSession } from '../../lib/session';
import { DEFAULT_BRAND_COLOR } from '../../theme';

interface FormValues {
  legalName: string;
  tradeName: string;
  document: string;
  stateRegistration: string;
  municipalRegistration: string;
  phone: string;
  whatsapp: string;
  email: string;
  website: string;
  cep: string;
  street: string;
  number: string;
  complement: string;
  district: string;
  city: string;
  state: string | null;
  country: string;
  businessHours: string;
  serviceDays: string;
  defaultWarrantyDays: number | string;
  commercialNotes: string;
  documentMessage: string;
  additionalInfo: string;
  brandColor: string;
  documentPreferences: Omit<DocumentPreferences, 'defaultObservations'> & { defaultObservations: string };
}

const s = (v: string | null | undefined) => v ?? '';

function toForm(c: CompanyDTO): FormValues {
  return {
    legalName: c.legalName,
    tradeName: s(c.tradeName),
    document: formatDocument(c.document),
    stateRegistration: s(c.stateRegistration),
    municipalRegistration: s(c.municipalRegistration),
    phone: formatPhone(c.phone),
    whatsapp: formatPhone(c.whatsapp),
    email: s(c.email),
    website: s(c.website),
    cep: formatCep(c.cep),
    street: s(c.street),
    number: s(c.number),
    complement: s(c.complement),
    district: s(c.district),
    city: s(c.city),
    state: c.state,
    country: c.country || 'Brasil',
    businessHours: s(c.businessHours),
    serviceDays: s(c.serviceDays),
    defaultWarrantyDays: c.defaultWarrantyDays ?? '',
    commercialNotes: s(c.commercialNotes),
    documentMessage: s(c.documentMessage),
    additionalInfo: s(c.additionalInfo),
    brandColor: s(c.brandColor),
    documentPreferences: { ...c.documentPreferences, defaultObservations: s(c.documentPreferences.defaultObservations) },
  };
}

/** Máscara enquanto digita: até 11 dígitos é CPF, acima disso CNPJ. */
function maskDocument(v: string): string {
  const d = onlyDigits(v).slice(0, 14);
  return d.length <= 11 ? formatCpf(d) : formatCnpj(d);
}

const EMPTY: FormValues = toForm({
  id: null,
  updatedAt: null,
  assets: {},
  legalName: '',
  tradeName: null,
  document: null,
  stateRegistration: null,
  municipalRegistration: null,
  phone: null,
  whatsapp: null,
  email: null,
  website: null,
  cep: null,
  street: null,
  number: null,
  complement: null,
  district: null,
  city: null,
  state: null,
  country: 'Brasil',
  businessHours: null,
  serviceDays: null,
  defaultWarrantyDays: null,
  commercialNotes: null,
  documentMessage: null,
  additionalInfo: null,
  brandColor: null,
  documentPreferences: {
    logoInHeader: true,
    companyDataPosition: 'cabecalho',
    showContacts: true,
    defaultObservations: null,
    technicianSignature: true,
    customerSignature: true,
    useSignatureImage: false,
    useStampImage: false,
  },
});

export function CompanyTab() {
  const { can, refresh } = useSession();
  const editable = can('configuracoes.editar');
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['company'], queryFn: () => call('company.get') });
  const form = useForm<FormValues>({ initialValues: EMPTY });
  const [cepLoading, setCepLoading] = useState(false);

  useEffect(() => {
    if (q.data) {
      const v = toForm(q.data);
      form.setInitialValues(v);
      form.setValues(v);
      form.resetDirty(v);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data]);

  const afterChange = async (data: CompanyDTO) => {
    qc.setQueryData(['company'], data);
    void qc.invalidateQueries({ queryKey: ['dashboard'] });
    await refresh(); // atualiza logo e cor da marca na tela
  };

  const save = useMutation({
    mutationFn: async (values: FormValues) => {
      const raw = {
        ...values,
        defaultWarrantyDays: values.defaultWarrantyDays === '' ? null : Number(values.defaultWarrantyDays),
      };
      const parsed = companyInputSchema.safeParse(raw);
      if (!parsed.success) {
        const errs: Record<string, string> = {};
        for (const issue of parsed.error.issues) errs[issue.path.join('.')] ??= issue.message;
        form.setErrors(errs);
        throw new Error('validation');
      }
      return call('company.update', parsed.data);
    },
    onSuccess: async (data) => {
      await afterChange(data);
      notify.ok('Dados da empresa salvos.');
    },
    onError: (e) => {
      if (e instanceof Error && e.message === 'validation') {
        notify.warn('Confira os campos destacados.');
      } else notify.error(e);
    },
  });

  const lookupCep = async () => {
    const cep = onlyDigits(form.values.cep);
    if (cep.length !== 8) {
      form.setFieldError('cep', 'Informe os 8 dígitos do CEP.');
      return;
    }
    setCepLoading(true);
    try {
      const r = await call('cep.lookup', { cep });
      form.setValues({
        street: r.street ?? form.values.street,
        district: r.district ?? form.values.district,
        city: r.city ?? form.values.city,
        state: r.state ?? form.values.state,
        complement: form.values.complement || s(r.complement),
      });
      notify.ok('Endereço preenchido pelo CEP. Confira e informe o número.');
    } catch (e) {
      notify.error(e);
    } finally {
      setCepLoading(false);
    }
  };

  const preview = useMutation({
    mutationFn: () => call('documents.preview'),
    onError: notify.error,
  });

  if (q.isLoading) return <Loader />;
  if (q.isError) return <Alert color="red">Não foi possível carregar os dados da empresa.</Alert>;

  const assets = q.data?.assets ?? {};
  const dirty = form.isDirty();

  return (
    <form onSubmit={form.onSubmit((v) => save.mutate(v))}>
      <fieldset disabled={!editable || save.isPending} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <Stack gap="lg">
          {!editable && (
            <Alert color="gray">Você pode consultar estes dados, mas só quem tem a permissão “Editar configurações” pode alterá-los.</Alert>
          )}
          {!q.data?.id && editable && (
            <Alert color="orange" title="Cadastro ainda não feito">
              Preencha os dados da empresa. Eles serão usados automaticamente nos documentos emitidos pelo sistema.
            </Alert>
          )}

          <Card>
            <Title order={4} mb="md">
              Dados cadastrais
            </Title>
            <SimpleGrid cols={{ base: 1, md: 2 }}>
              <TextInput label="Razão social" withAsterisk {...form.getInputProps('legalName')} />
              <TextInput label="Nome fantasia" {...form.getInputProps('tradeName')} />
              <TextInput
                label="CPF ou CNPJ"
                {...form.getInputProps('document')}
                onChange={(e) => form.setFieldValue('document', maskDocument(e.currentTarget.value))}
              />
              <SimpleGrid cols={2}>
                <TextInput label="Inscrição estadual" {...form.getInputProps('stateRegistration')} />
                <TextInput label="Inscrição municipal" {...form.getInputProps('municipalRegistration')} />
              </SimpleGrid>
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
              <TextInput label="Site" {...form.getInputProps('website')} />
            </SimpleGrid>
          </Card>

          <Card>
            <Title order={4} mb="md">
              Endereço
            </Title>
            <SimpleGrid cols={{ base: 1, md: 3 }}>
              <Group align="flex-end" gap="xs" wrap="nowrap">
                <TextInput
                  label="CEP"
                  style={{ flex: 1 }}
                  {...form.getInputProps('cep')}
                  onChange={(e) => form.setFieldValue('cep', formatCep(e.currentTarget.value))}
                />
                <Button variant="light" leftSection={<IconSearch size={16} />} onClick={lookupCep} loading={cepLoading}>
                  Buscar CEP
                </Button>
              </Group>
              <TextInput label="Rua" {...form.getInputProps('street')} />
              <SimpleGrid cols={2}>
                <TextInput label="Número" {...form.getInputProps('number')} />
                <TextInput label="Complemento" {...form.getInputProps('complement')} />
              </SimpleGrid>
              <TextInput label="Bairro" {...form.getInputProps('district')} />
              <TextInput label="Cidade" {...form.getInputProps('city')} />
              <SimpleGrid cols={2}>
                <Select label="UF" data={[...UFS]} searchable clearable {...form.getInputProps('state')} />
                <TextInput label="País" {...form.getInputProps('country')} />
              </SimpleGrid>
            </SimpleGrid>
            <Text size="xs" c="dimmed" mt="xs">
              A busca de CEP usa a internet (ViaCEP). Sem conexão, preencha o endereço manualmente.
            </Text>
          </Card>

          <Card>
            <Title order={4} mb="md">
              Informações comerciais
            </Title>
            <SimpleGrid cols={{ base: 1, md: 3 }}>
              <TextInput label="Horário de funcionamento" placeholder="Ex.: 8h às 18h" {...form.getInputProps('businessHours')} />
              <TextInput label="Dias de atendimento" placeholder="Ex.: segunda a sábado" {...form.getInputProps('serviceDays')} />
              <NumberInput
                label="Garantia padrão (dias)"
                min={0}
                max={3650}
                allowDecimal={false}
                allowNegative={false}
                {...form.getInputProps('defaultWarrantyDays')}
              />
            </SimpleGrid>
            <SimpleGrid cols={{ base: 1, md: 3 }} mt="md">
              <Textarea label="Observações comerciais" autosize minRows={3} {...form.getInputProps('commercialNotes')} />
              <Textarea label="Mensagem padrão dos documentos" autosize minRows={3} {...form.getInputProps('documentMessage')} />
              <Textarea label="Informações adicionais" autosize minRows={3} {...form.getInputProps('additionalInfo')} />
            </SimpleGrid>
          </Card>

          <Card>
            <Title order={4} mb={4}>
              Logo, assinatura e carimbo
            </Title>
            <Text size="sm" c="dimmed" mb="md">
              Use os arquivos originais (PNG ou JPG). As imagens são reduzidas só quando muito grandes e sempre mantêm a proporção.
            </Text>
            <SimpleGrid cols={{ base: 1, md: 3 }}>
              <AssetCard kind="logo" label="Logo" asset={assets.logo} editable={editable} onChanged={afterChange} />
              <AssetCard kind="assinatura" label="Assinatura" asset={assets.assinatura} editable={editable} onChanged={afterChange} />
              <AssetCard kind="carimbo" label="Carimbo" asset={assets.carimbo} editable={editable} onChanged={afterChange} />
            </SimpleGrid>
          </Card>

          <Card>
            <Title order={4} mb="md">
              Documentos e aparência
            </Title>
            <SimpleGrid cols={{ base: 1, md: 2 }} spacing="xl">
              <Stack gap="sm">
                <Switch
                  label="Mostrar a logo no cabeçalho"
                  {...form.getInputProps('documentPreferences.logoInHeader', { type: 'checkbox' })}
                />
                <div>
                  <Text size="sm" fw={500} mb={4}>
                    Dados da empresa no documento
                  </Text>
                  <SegmentedControl
                    data={[
                      { value: 'cabecalho', label: 'No cabeçalho' },
                      { value: 'rodape', label: 'No rodapé' },
                    ]}
                    {...form.getInputProps('documentPreferences.companyDataPosition')}
                  />
                </div>
                <Switch
                  label="Mostrar telefone, WhatsApp e e-mail"
                  {...form.getInputProps('documentPreferences.showContacts', { type: 'checkbox' })}
                />
                <Switch
                  label="Campo de assinatura do técnico"
                  {...form.getInputProps('documentPreferences.technicianSignature', { type: 'checkbox' })}
                />
                <Switch
                  label="Campo de assinatura do cliente"
                  {...form.getInputProps('documentPreferences.customerSignature', { type: 'checkbox' })}
                />
                <Switch
                  label="Usar a imagem da assinatura"
                  description={assets.assinatura ? undefined : 'Cadastre a assinatura acima para usar.'}
                  disabled={!assets.assinatura}
                  {...form.getInputProps('documentPreferences.useSignatureImage', { type: 'checkbox' })}
                />
                <Switch
                  label="Usar a imagem do carimbo"
                  description={assets.carimbo ? undefined : 'Cadastre o carimbo acima para usar.'}
                  disabled={!assets.carimbo}
                  {...form.getInputProps('documentPreferences.useStampImage', { type: 'checkbox' })}
                />
              </Stack>
              <Stack gap="sm">
                <Textarea
                  label="Observações padrão dos documentos"
                  autosize
                  minRows={4}
                  {...form.getInputProps('documentPreferences.defaultObservations')}
                />
                <ColorInput
                  label="Cor da marca"
                  description="Código do verde original da Enova (#RRGGBB). Em branco, usa o verde padrão. Vale para a tela e para os documentos."
                  placeholder={DEFAULT_BRAND_COLOR}
                  format="hex"
                  swatches={[DEFAULT_BRAND_COLOR]}
                  {...form.getInputProps('brandColor')}
                />
              </Stack>
            </SimpleGrid>
          </Card>
        </Stack>
      </fieldset>

      <Group justify="space-between" className="enova-save-bar" mt="lg">
        <Group gap="xs">
          <Button
            variant="default"
            leftSection={<IconEye size={16} />}
            onClick={() => preview.mutate()}
            loading={preview.isPending}
            disabled={dirty || !q.data?.id}
          >
            Pré-visualizar modelo
          </Button>
          <Text size="xs" c="dimmed">
            {!q.data?.id
              ? 'Salve os dados para pré-visualizar.'
              : dirty
                ? 'Salve as alterações para pré-visualizar.'
                : `Última alteração: ${formatDateTime(q.data.updatedAt)}`}
          </Text>
        </Group>
        {editable && (
          <Button type="submit" leftSection={<IconDeviceFloppy size={16} />} loading={save.isPending} disabled={!dirty}>
            Salvar dados da empresa
          </Button>
        )}
      </Group>
    </form>
  );
}

interface PickedImage {
  path: string;
  dataUrl: string;
  width: number;
  height: number;
}

function AssetCard({
  kind,
  label,
  asset,
  editable,
  onChanged,
}: {
  kind: AssetKind;
  label: string;
  asset: CompanyAssetDTO | undefined;
  editable: boolean;
  onChanged(data: CompanyDTO): Promise<void>;
}) {
  const [picked, setPicked] = useState<PickedImage | null>(null);
  const lower = label.toLowerCase();

  const choose = async () => {
    try {
      const img = await desktop<PickedImage | null>('chooseImage', `Escolher ${lower}`);
      if (img) setPicked(img);
    } catch (e) {
      notify.error(e);
    }
  };

  const store = useMutation({
    mutationFn: (filePath: string) => call('company.setAsset', { kind, filePath }),
    onSuccess: async (data) => {
      setPicked(null);
      await onChanged(data);
      notify.ok(`Imagem (${lower}) salva.`);
    },
    onError: notify.error,
  });

  const remove = useMutation({
    mutationFn: () => call('company.removeAsset', { kind }),
    onSuccess: async (data) => {
      await onChanged(data);
      notify.ok(`Imagem (${lower}) removida.`);
    },
    onError: notify.error,
  });

  const confirmRemove = () =>
    modals.openConfirmModal({
      title: `Remover ${lower}`,
      children: (
        <Text size="sm">
          A imagem deixa de aparecer nos próximos documentos. Os documentos já emitidos continuam com a imagem que tinham. O arquivo fica
          guardado no histórico.
        </Text>
      ),
      labels: { confirm: 'Remover', cancel: 'Cancelar' },
      confirmProps: { color: 'red' },
      onConfirm: () => remove.mutate(),
    });

  return (
    <Stack gap="xs">
      <Text fw={600} size="sm">
        {label}
      </Text>
      <div className="enova-image-frame" style={{ height: 140 }} aria-label={`Imagem: ${lower}`}>
        {asset ? (
          <img src={asset.dataUrl} alt={label} />
        ) : (
          <Text size="sm" c="dimmed">
            Nenhuma imagem
          </Text>
        )}
      </div>
      {asset && (
        <Text size="xs" c="dimmed">
          {asset.width} × {asset.height} px · {formatDateTime(asset.updatedAt)}
        </Text>
      )}
      {editable && (
        <Group gap="xs">
          <Button
            size="xs"
            variant="light"
            leftSection={<IconPhotoUp size={14} />}
            onClick={choose}
            aria-label={`${asset ? 'Trocar' : 'Inserir'} ${lower}`}
          >
            {asset ? 'Trocar' : 'Inserir imagem'}
          </Button>
          {asset && (
            <Button
              size="xs"
              variant="subtle"
              color="red"
              leftSection={<IconTrash size={14} />}
              onClick={confirmRemove}
              aria-label={`Remover ${lower}`}
              loading={remove.isPending}
            >
              Remover
            </Button>
          )}
        </Group>
      )}

      <Modal opened={!!picked} onClose={() => setPicked(null)} title={`Pré-visualização: ${lower}`} centered size="lg">
        {picked && (
          <Stack>
            <div className="enova-image-frame" style={{ height: 300 }}>
              <Image src={picked.dataUrl} alt="Pré-visualização" fit="contain" h="100%" w="auto" />
            </div>
            <Text size="sm" c="dimmed">
              {picked.width} × {picked.height} px. A imagem será usada assim, sem cortes nem distorção.
              {Math.max(picked.width, picked.height) > 2400 && ' Por ser muito grande, será reduzida mantendo a proporção.'}
            </Text>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setPicked(null)}>
                Cancelar
              </Button>
              <Button onClick={() => store.mutate(picked.path)} loading={store.isPending}>
                Salvar imagem
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}
