import { useState } from 'react';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Group,
  List,
  Modal,
  Radio,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { IconClipboardCheck } from '@tabler/icons-react';
import {
  ACCESSORIES,
  BATTERY_OPTIONS,
  GENERAL_CONDITIONS,
  INSPECTION_ITEMS,
  inspectionInputSchema,
  type GeneralCondition,
  type InspectionDTO,
} from '@enova/contracts';
import { call } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { notify } from '../../lib/notify';

const CONDITION_COLORS: Record<GeneralCondition, string> = {
  excelente: 'teal',
  bom: 'enova',
  regular: 'yellow',
  ruim: 'orange',
  danificado: 'red',
};
const conditionName = (c: GeneralCondition) => GENERAL_CONDITIONS[c].split(':')[0];

export type Marks = Record<string, { on: boolean; note: string }>;

/** Lista de itens marcáveis, cada um com observação própria quando marcado. */
export function ObservedChecklist({
  title,
  options,
  marks,
  onChange,
  exclusive = [],
}: {
  title: string;
  options: Record<string, string>;
  marks: Marks;
  onChange(m: Marks): void;
  /** Opções que se excluem (marcar uma desmarca as outras). */
  exclusive?: readonly string[];
}) {
  return (
    <div>
      <Text fw={600} size="sm" mb={6}>
        {title}
      </Text>
      <Stack gap={6}>
        {Object.entries(options).map(([key, label]) => {
          const m = marks[key] ?? { on: false, note: '' };
          return (
            <Group key={key} gap="xs" wrap="nowrap" align="center" mih={32}>
              <Checkbox
                label={label}
                checked={m.on}
                onChange={(e) => {
                  const on = e.currentTarget.checked;
                  const next = { ...marks, [key]: { ...m, on } };
                  if (on && exclusive.includes(key))
                    for (const k of exclusive) if (k !== key && next[k]) next[k] = { ...next[k]!, on: false };
                  onChange(next);
                }}
                w={230}
              />
              {m.on && (
                <TextInput
                  size="xs"
                  placeholder={key === 'outros' ? 'Descreva (obrigatório)' : 'Observação (opcional)'}
                  aria-label={`Observação: ${label}`}
                  value={m.note}
                  onChange={(e) => onChange({ ...marks, [key]: { ...m, note: e.currentTarget.value } })}
                  style={{ flex: 1 }}
                  maxLength={500}
                />
              )}
            </Group>
          );
        })}
      </Stack>
    </div>
  );
}

export const toList = (marks: Marks) =>
  Object.entries(marks)
    .filter(([, m]) => m.on)
    .map(([key, m]) => ({ key, note: m.note.trim() || null }));

export function InspectionPanel({
  equipmentId,
  inspections,
  editable,
}: {
  equipmentId: string;
  inspections: InspectionDTO[];
  editable: boolean;
}) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [condition, setCondition] = useState<GeneralCondition | null>(null);
  const [items, setItems] = useState<Marks>({});
  const [accessories, setAccessories] = useState<Marks>({});
  const [notes, setNotes] = useState('');

  const start = () => {
    setCondition(null);
    setItems({});
    setAccessories({});
    setNotes('');
    setOpen(true);
  };

  const save = useMutation({
    mutationFn: async () => {
      const parsed = inspectionInputSchema.safeParse({
        equipmentId,
        generalCondition: condition,
        items: toList(items),
        accessories: toList(accessories),
        notes,
      });
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'Confira a avaliação.');
      return call('inspections.create', parsed.data);
    },
    onSuccess: () => {
      setOpen(false);
      void qc.invalidateQueries({ queryKey: ['equipment'] });
      notify.ok('Avaliação visual registrada.');
    },
    onError: (e) => (e instanceof Error && !('payload' in e) ? notify.warn(e.message) : notify.error(e)),
  });

  return (
    <Card>
      <Group justify="space-between" mb="md">
        <Text fw={600}>Avaliação visual e estado físico</Text>
        {editable && (
          <Button size="xs" leftSection={<IconClipboardCheck size={14} />} onClick={start}>
            Nova avaliação
          </Button>
        )}
      </Group>
      {!inspections.length ? (
        <Text size="sm" c="dimmed">
          Nenhuma avaliação registrada.
        </Text>
      ) : (
        <Stack gap="md">
          {inspections.map((i, idx) => (
            <Card key={i.id} withBorder shadow="none" padding="md" bg={idx === 0 ? undefined : 'gray.0'}>
              <Group justify="space-between" mb="xs">
                <Group gap="xs">
                  <Badge color={CONDITION_COLORS[i.generalCondition]} variant="light">
                    {conditionName(i.generalCondition)}
                  </Badge>
                  {idx === 0 && <Badge variant="outline">Mais recente</Badge>}
                </Group>
                <Text size="xs" c="dimmed">
                  {formatDateTime(i.inspectedAt)}
                  {i.inspectedByName ? ` · ${i.inspectedByName}` : ''}
                </Text>
              </Group>
              <SimpleGrid cols={{ base: 1, md: 2 }}>
                <div>
                  <Text size="xs" c="dimmed">
                    Observado
                  </Text>
                  {i.items.length ? (
                    <List size="sm">
                      {i.items.map((it) => (
                        <List.Item key={it.key}>
                          {INSPECTION_ITEMS[it.key]}
                          {it.note ? `: ${it.note}` : ''}
                        </List.Item>
                      ))}
                    </List>
                  ) : (
                    <Text size="sm">Nenhuma avaria observada.</Text>
                  )}
                </div>
                <div>
                  <Text size="xs" c="dimmed">
                    Acessórios recebidos
                  </Text>
                  {i.accessories.length ? (
                    <List size="sm">
                      {i.accessories.map((a) => (
                        <List.Item key={a.key}>
                          {ACCESSORIES[a.key]}
                          {a.note ? `: ${a.note}` : ''}
                        </List.Item>
                      ))}
                    </List>
                  ) : (
                    <Text size="sm">Nenhum.</Text>
                  )}
                </div>
              </SimpleGrid>
              {i.notes && (
                <Text size="sm" mt="xs">
                  <strong>Observações:</strong> {i.notes}
                </Text>
              )}
            </Card>
          ))}
        </Stack>
      )}

      <Modal opened={open} onClose={() => setOpen(false)} title="Avaliação visual e estado físico do equipamento" size="xl" centered>
        <Stack>
          <Text size="sm" c="dimmed">
            Registre somente o que foi efetivamente observado. Não presuma defeitos ou danos.
          </Text>
          <Radio.Group label="Estado geral" withAsterisk value={condition} onChange={(v) => setCondition(v as GeneralCondition)}>
            <SimpleGrid cols={{ base: 1, md: 2 }} mt="xs" spacing={6}>
              {Object.entries(GENERAL_CONDITIONS).map(([k, label]) => (
                <Radio key={k} value={k} label={label} />
              ))}
            </SimpleGrid>
          </Radio.Group>
          <Title order={6} mt="xs">
            Checklist
          </Title>
          <ObservedChecklist title="Avarias e estado físico observados" options={INSPECTION_ITEMS} marks={items} onChange={setItems} />
          <ObservedChecklist
            title="Acessórios recebidos"
            options={ACCESSORIES}
            marks={accessories}
            onChange={setAccessories}
            exclusive={BATTERY_OPTIONS}
          />
          <Textarea
            label="Observações gerais"
            autosize
            minRows={2}
            value={notes}
            onChange={(e) => setNotes(e.currentTarget.value)}
            maxLength={4000}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button onClick={() => save.mutate()} loading={save.isPending}>
              Registrar avaliação
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Card>
  );
}
