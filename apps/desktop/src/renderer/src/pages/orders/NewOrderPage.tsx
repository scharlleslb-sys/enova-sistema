import { useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  Radio,
  Select,
  SimpleGrid,
  Stack,
  Stepper,
  Text,
  Textarea,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconPhotoPlus, IconPlus, IconTrash } from '@tabler/icons-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ACCESSORIES,
  BATTERY_OPTIONS,
  EQUIPMENT_TYPES,
  GENERAL_CONDITIONS,
  INSPECTION_ITEMS,
  PHOTO_CATEGORIES,
  formatPhone,
  schemas,
  type GeneralCondition,
  type PhotoCategory,
} from '@enova/contracts';
import { ApiError, call, desktop } from '../../lib/api';
import { notify } from '../../lib/notify';
import { useSession } from '../../lib/session';
import { PageHeader } from '../../components/PageHeader';
import { OsStatusBadge } from '../../components/OsStatusBadge';
import { CustomerFormModal } from '../customers/CustomerForm';
import { CustomerPicker, EquipmentFormModal } from '../equipment/EquipmentForm';
import { ObservedChecklist, toList, type Marks } from '../equipment/InspectionPanel';

interface Picked {
  path: string;
  dataUrl: string;
  width: number;
  height: number;
}
interface PhotoBatch {
  key: number;
  photos: Picked[];
  category: PhotoCategory;
  description: string;
}

/**
 * Rascunho da OS em abertura. No celular o navegador recarrega a página quando o técnico sai
 * do app (ou abre a câmera); o rascunho volta tudo como estava.
 */
const DRAFT_KEY = 'enova-rascunho-nova-os';
interface Draft {
  step: number;
  customerId: string | null;
  equipmentId: string | null;
  defect: string;
  notes: string;
  condition: GeneralCondition | null;
  items: Marks;
  accessories: Marks;
  inspectionNotes: string;
  batches: PhotoBatch[];
}
function readDraft(): Draft | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    return raw ? (JSON.parse(raw) as Draft) : null;
  } catch {
    return null;
  }
}
function writeDraft(d: Draft) {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(d));
  } catch {
    // Sem espaço: guarda sem as miniaturas das fotos.
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...d, batches: [] }));
    } catch {
      /* sem armazenamento disponível */
    }
  }
}
const clearDraft = () => {
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {
    /* nada */
  }
};

const STEPS = ['Cliente', 'Equipamento', 'Defeito relatado', 'Avaliação e acessórios', 'Fotos', 'Confirmar'];

/** Abertura guiada da OS (entrada do equipamento). */
export function NewOrderPage() {
  const { can } = useSession();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  // Vindo da ficha do cliente/equipamento começa do zero; senão retoma o rascunho, se houver.
  const [draft] = useState(() => (params.get('cliente') ? null : readDraft()));
  const [restored, setRestored] = useState(!!draft);
  const [step, setStep] = useState(draft?.step ?? 0);
  const [customerId, setCustomerId] = useState<string | null>(draft ? draft.customerId : params.get('cliente'));
  const [customerName, setCustomerName] = useState<string | undefined>();
  const [equipmentId, setEquipmentId] = useState<string | null>(draft ? draft.equipmentId : params.get('equipamento'));
  const [defect, setDefect] = useState(draft?.defect ?? '');
  const [notes, setNotes] = useState(draft?.notes ?? '');
  const [condition, setCondition] = useState<GeneralCondition | null>(draft?.condition ?? null);
  const [items, setItems] = useState<Marks>(draft?.items ?? {});
  const [accessories, setAccessories] = useState<Marks>(draft?.accessories ?? {});
  const [inspectionNotes, setInspectionNotes] = useState(draft?.inspectionNotes ?? '');
  const [batches, setBatches] = useState<PhotoBatch[]>(draft?.batches ?? []);
  const [saving, setSaving] = useState(false);
  const [custOpen, custForm] = useDisclosure(false);
  const [eqOpen, eqForm] = useDisclosure(false);

  const customer = useQuery({
    queryKey: ['customer', customerId],
    queryFn: () => call('customers.get', { id: customerId! }),
    enabled: !!customerId,
  });
  const openOrders = useQuery({
    queryKey: ['orders', 'open-for', equipmentId],
    queryFn: () => call('orders.openForEquipment', { equipmentId: equipmentId! }),
    enabled: !!equipmentId,
  });

  useEffect(() => {
    if (customer.data) setCustomerName(customer.data.customer.name);
  }, [customer.data]);
  useEffect(() => {
    const empty = !customerId && !equipmentId && !defect && !notes && !condition && !inspectionNotes && !batches.length && step === 0;
    if (empty) clearDraft();
    else writeDraft({ step, customerId, equipmentId, defect, notes, condition, items, accessories, inspectionNotes, batches });
  }, [step, customerId, equipmentId, defect, notes, condition, items, accessories, inspectionNotes, batches]);

  const startOver = () => {
    clearDraft();
    setRestored(false);
    setStep(0);
    setCustomerId(null);
    setCustomerName(undefined);
    setEquipmentId(null);
    setDefect('');
    setNotes('');
    setCondition(null);
    setItems({});
    setAccessories({});
    setInspectionNotes('');
    setBatches([]);
  };

  // Se vier com cliente e equipamento escolhidos (da ficha), começa no defeito.
  useEffect(() => {
    if (draft) return;
    if (params.get('cliente') && params.get('equipamento')) setStep(2);
    else if (params.get('cliente')) setStep(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const equipment = customer.data?.equipment.find((e) => e.id === equipmentId) ?? null;

  const inspection = { generalCondition: condition, items: toList(items), accessories: toList(accessories), notes: inspectionNotes };

  const validate = (s: number): string | null => {
    if (s === 0 && !customerId) return 'Escolha ou cadastre o cliente.';
    if (s === 1 && !equipmentId) return 'Escolha ou cadastre o equipamento.';
    if (s === 2 && defect.trim().length < 3) return 'Descreva o defeito relatado pelo cliente.';
    if (s === 3) {
      const r = schemas['orders.open'].shape.inspection.safeParse(inspection);
      if (!r.success) return r.error.issues[0]?.message ?? 'Confira a avaliação.';
    }
    return null;
  };
  const next = () => {
    const err = validate(step);
    if (err) return notify.warn(err);
    setStep((s) => Math.min(s + 1, STEPS.length - 1));
  };

  const choosePhotos = async () => {
    try {
      const r = await desktop<Picked[]>('choosePhotos');
      if (r.length) setBatches((b) => [...b, { key: Date.now(), photos: r, category: 'completo', description: '' }]);
    } catch (e) {
      notify.error(e);
    }
  };

  const submit = async (confirmOpenOrder: boolean) => {
    for (let s = 0; s < 4; s++) {
      const err = validate(s);
      if (err) {
        setStep(s);
        return notify.warn(err);
      }
    }
    setSaving(true);
    try {
      const os = await call('orders.open', {
        customerId: customerId!,
        equipmentId: equipmentId!,
        reportedDefect: defect,
        notes,
        inspection: inspection as never,
        confirmOpenOrder,
      });
      let photoError = false;
      for (const b of batches) {
        try {
          await call('orders.addPhotos', {
            id: os.id,
            filePaths: b.photos.map((p) => p.path),
            category: b.category,
            description: b.description || null,
          });
        } catch (e) {
          photoError = true;
          notify.error(e);
        }
      }
      void qc.invalidateQueries({ queryKey: ['orders'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
      void qc.invalidateQueries({ queryKey: ['customer'] });
      void qc.invalidateQueries({ queryKey: ['equipment'] });
      clearDraft();
      notify.ok(`OS nº ${os.number} aberta.${photoError ? ' Algumas fotos não foram salvas; adicione de novo na OS.' : ''}`);
      navigate(`/os/${os.id}`);
    } catch (e) {
      const details = e instanceof ApiError ? (e.payload.details as { kind?: string } | undefined) : undefined;
      if (details?.kind === 'open_order') notify.warn(`${(e as ApiError).message} Confirme abaixo para abrir mesmo assim.`);
      else notify.error(e);
    } finally {
      setSaving(false);
    }
  };

  if (!can('os.cadastrar')) return <Alert color="orange">Você não tem permissão para abrir OS.</Alert>;

  return (
    <>
      <PageHeader title="Nova Ordem de Serviço" description="Entrada do equipamento, passo a passo." />
      {restored && (
        <Alert color="green" mb="md" withCloseButton onClose={() => setRestored(false)} title="OS em andamento recuperada">
          <Group justify="space-between" gap="xs">
            <Text size="sm">Continuamos de onde você parou.</Text>
            <Button size="xs" variant="default" onClick={startOver}>
              Começar do zero
            </Button>
          </Group>
        </Alert>
      )}
      <Card>
        <Stepper active={step} onStepClick={(s) => s < step && setStep(s)} size="sm" mb="lg" allowNextStepsSelect={false}>
          {STEPS.map((label) => (
            <Stepper.Step key={label} label={label} />
          ))}
        </Stepper>

        {step >= 1 && step < STEPS.length - 1 && !!openOrders.data?.length && (
          <Alert color="orange" title="Este equipamento já tem OS em aberto" mb="md">
            <Group gap="xs">
              {openOrders.data.map((o) => (
                <Group key={o.id} gap={4}>
                  <Text size="sm" fw={600}>
                    Nº {o.number}
                  </Text>
                  <OsStatusBadge status={o.status} size="sm" />
                </Group>
              ))}
            </Group>
            <Text size="sm" mt={4}>
              Confira se não é a mesma entrada. Se for uma nova entrada, pode continuar.
            </Text>
          </Alert>
        )}

        {step === 0 && (
          <Stack>
            <Group align="flex-end">
              <div style={{ flex: 1 }}>
                <CustomerPicker
                  label="Cliente"
                  value={customerId}
                  initialLabel={customerName}
                  onChange={(v) => {
                    setCustomerId(v);
                    setEquipmentId(null);
                  }}
                />
              </div>
              {can('clientes.cadastrar') && (
                <Button variant="light" leftSection={<IconPlus size={16} />} onClick={custForm.open}>
                  Novo cliente
                </Button>
              )}
            </Group>
            {customer.data && (
              <Text size="sm" c="dimmed">
                {[
                  customer.data.customer.whatsapp || customer.data.customer.phone
                    ? formatPhone(customer.data.customer.whatsapp ?? customer.data.customer.phone)
                    : null,
                  customer.data.customer.city,
                ]
                  .filter(Boolean)
                  .join(' · ')}{' '}
                · {customer.data.customer.equipmentCount} equipamento(s) cadastrado(s)
              </Text>
            )}
          </Stack>
        )}

        {step === 1 && (
          <Stack>
            <Group justify="space-between">
              <Text fw={600}>Equipamentos de {customerName}</Text>
              {can('equipamentos.cadastrar') && (
                <Button variant="light" size="xs" leftSection={<IconPlus size={14} />} onClick={eqForm.open}>
                  Novo equipamento
                </Button>
              )}
            </Group>
            {customer.isLoading ? (
              <Loader size="sm" />
            ) : !customer.data?.equipment.length ? (
              <Text size="sm" c="dimmed">
                Este cliente ainda não tem equipamentos. Cadastre o equipamento que está entrando.
              </Text>
            ) : (
              <SimpleGrid cols={{ base: 1, md: 3 }}>
                {customer.data.equipment.map((e) => (
                  <UnstyledButton key={e.id} onClick={() => setEquipmentId(e.id)} aria-pressed={equipmentId === e.id}>
                    <Card
                      withBorder
                      shadow="none"
                      padding="sm"
                      style={{
                        borderColor: equipmentId === e.id ? 'var(--mantine-color-enova-7)' : undefined,
                        borderWidth: equipmentId === e.id ? 2 : 1,
                      }}
                    >
                      <Text fw={600} size="sm">
                        {[e.brand, e.model].filter(Boolean).join(' ') || EQUIPMENT_TYPES[e.type]}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {EQUIPMENT_TYPES[e.type]}
                        {e.serialNumber ? ` · Série ${e.serialNumber}` : ''}
                      </Text>
                    </Card>
                  </UnstyledButton>
                ))}
              </SimpleGrid>
            )}
          </Stack>
        )}

        {step === 2 && (
          <Stack>
            <Textarea
              label="Defeito relatado pelo cliente"
              description="Escreva exatamente o que o cliente informou. O diagnóstico técnico é registrado depois, na OS."
              withAsterisk
              autosize
              minRows={4}
              value={defect}
              onChange={(e) => setDefect(e.currentTarget.value)}
              maxLength={4000}
              data-autofocus
            />
            <Textarea
              label="Observações da entrada (opcional)"
              autosize
              minRows={2}
              value={notes}
              onChange={(e) => setNotes(e.currentTarget.value)}
              maxLength={4000}
            />
          </Stack>
        )}

        {step === 3 && (
          <Stack>
            <Text size="sm" c="dimmed">
              Avaliação visual e estado físico do equipamento. Registre somente o que foi efetivamente observado. Não presuma defeitos ou
              danos.
            </Text>
            <Radio.Group label="Estado geral" withAsterisk value={condition} onChange={(v) => setCondition(v as GeneralCondition)}>
              <SimpleGrid cols={{ base: 1, md: 3 }} mt="xs" spacing={6}>
                {Object.entries(GENERAL_CONDITIONS).map(([k, label]) => (
                  <Radio key={k} value={k} label={label} />
                ))}
              </SimpleGrid>
            </Radio.Group>
            <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="xl">
              <ObservedChecklist title="Avarias e estado físico observados" options={INSPECTION_ITEMS} marks={items} onChange={setItems} />
              <ObservedChecklist
                title="Acessórios recebidos"
                options={ACCESSORIES}
                marks={accessories}
                onChange={setAccessories}
                exclusive={BATTERY_OPTIONS}
              />
            </SimpleGrid>
            <Textarea
              label="Observações da avaliação"
              autosize
              minRows={2}
              value={inspectionNotes}
              onChange={(e) => setInspectionNotes(e.currentTarget.value)}
              maxLength={4000}
            />
          </Stack>
        )}

        {step === 4 && (
          <Stack>
            <Group justify="space-between">
              <Text size="sm" c="dimmed">
                Fotografe o equipamento na entrada (opcional, mas recomendado). Escolha as fotos por categoria.
              </Text>
              <Button variant="light" leftSection={<IconPhotoPlus size={16} />} onClick={choosePhotos}>
                Escolher fotos
              </Button>
            </Group>
            {!batches.length && (
              <Text size="sm" c="dimmed">
                Nenhuma foto escolhida.
              </Text>
            )}
            {batches.map((b) => (
              <Card key={b.key} withBorder shadow="none" padding="sm">
                <Group align="flex-end" mb="xs">
                  <Select
                    label="Categoria"
                    data={Object.entries(PHOTO_CATEGORIES).map(([value, label]) => ({ value, label }))}
                    value={b.category}
                    allowDeselect={false}
                    onChange={(v) => setBatches((all) => all.map((x) => (x.key === b.key ? { ...x, category: v as PhotoCategory } : x)))}
                    w={220}
                  />
                  <TextInput
                    label="Descrição"
                    style={{ flex: 1 }}
                    value={b.description}
                    onChange={(e) => {
                      const v = e.currentTarget.value;
                      setBatches((all) => all.map((x) => (x.key === b.key ? { ...x, description: v } : x)));
                    }}
                    maxLength={500}
                  />
                  <Button
                    variant="subtle"
                    color="red"
                    leftSection={<IconTrash size={14} />}
                    onClick={() => setBatches((all) => all.filter((x) => x.key !== b.key))}
                  >
                    Remover
                  </Button>
                </Group>
                <SimpleGrid cols={{ base: 4, md: 8 }} spacing={6}>
                  {b.photos.map((p) => (
                    <div key={p.path} className="enova-image-frame" style={{ height: 70 }}>
                      <img src={p.dataUrl} alt="" />
                    </div>
                  ))}
                </SimpleGrid>
              </Card>
            ))}
          </Stack>
        )}

        {step === 5 && (
          <Stack gap="sm">
            <SimpleGrid cols={{ base: 1, md: 2 }}>
              <div>
                <Text size="xs" c="dimmed">
                  Cliente
                </Text>
                <Text fw={600}>{customerName}</Text>
              </div>
              <div>
                <Text size="xs" c="dimmed">
                  Equipamento
                </Text>
                <Text fw={600}>
                  {equipment ? [EQUIPMENT_TYPES[equipment.type], equipment.brand, equipment.model].filter(Boolean).join(' ') : '—'}
                </Text>
              </div>
            </SimpleGrid>
            <div>
              <Text size="xs" c="dimmed">
                Defeito relatado
              </Text>
              <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                {defect}
              </Text>
            </div>
            <div>
              <Text size="xs" c="dimmed">
                Avaliação visual
              </Text>
              <Text size="sm">
                {condition ? GENERAL_CONDITIONS[condition] : '—'}.{' '}
                {inspection.items.length
                  ? `Observado: ${inspection.items.map((i) => INSPECTION_ITEMS[i.key as keyof typeof INSPECTION_ITEMS]).join(', ')}.`
                  : 'Sem avarias observadas.'}{' '}
                {inspection.accessories.length
                  ? `Acessórios: ${inspection.accessories.map((a) => ACCESSORIES[a.key as keyof typeof ACCESSORIES]).join(', ')}.`
                  : 'Sem acessórios.'}
              </Text>
            </div>
            <Group gap="xs">
              <Text size="xs" c="dimmed">
                Fotos:
              </Text>
              <Badge variant="light">{batches.reduce((n, b) => n + b.photos.length, 0)}</Badge>
            </Group>
            {!!openOrders.data?.length && (
              <Alert color="orange">
                Este equipamento já tem OS em aberto (nº {openOrders.data.map((o) => o.number).join(', ')}). Ao confirmar, uma nova OS será
                aberta mesmo assim.
              </Alert>
            )}
          </Stack>
        )}

        <Group justify="space-between" mt="xl">
          <Button variant="default" onClick={() => (step === 0 ? navigate(-1) : setStep(step - 1))}>
            {step === 0 ? 'Cancelar' : 'Voltar'}
          </Button>
          {step < STEPS.length - 1 ? (
            <Button onClick={next}>Continuar</Button>
          ) : (
            <Button onClick={() => submit(!!openOrders.data?.length)} loading={saving}>
              Abrir OS
            </Button>
          )}
        </Group>
      </Card>

      <CustomerFormModal
        opened={custOpen}
        onClose={custForm.close}
        onSaved={(c) => {
          custForm.close();
          setCustomerId(c.id);
          setCustomerName(c.name);
          setEquipmentId(null);
          setStep(1);
        }}
      />
      {customerId && (
        <EquipmentFormModal
          opened={eqOpen}
          onClose={eqForm.close}
          customer={{ id: customerId, name: customerName ?? '' }}
          onSaved={(e) => {
            eqForm.close();
            void qc.invalidateQueries({ queryKey: ['customer', customerId] });
            setEquipmentId(e.id);
          }}
        />
      )}
    </>
  );
}
