import { useState } from 'react';
import { Badge, Button, Card, Group, Image, Loader, Modal, Select, SimpleGrid, Stack, Text, Textarea, UnstyledButton } from '@mantine/core';
import { modals } from '@mantine/modals';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconFileTypePdf, IconPhotoPlus, IconRefresh, IconTrash } from '@tabler/icons-react';
import { PHOTO_CATEGORIES, type PhotoCategory, type PhotoDTO } from '@enova/contracts';
import { call, desktop } from '../../lib/api';
import { formatBytes, formatDateTime } from '../../lib/format';
import { notify } from '../../lib/notify';

interface Picked {
  path: string;
  dataUrl: string;
  width: number;
  height: number;
}

const CATEGORY_OPTIONS = Object.entries(PHOTO_CATEGORIES).map(([value, label]) => ({ value, label }));

/** Fotografias do equipamento: adicionar, ampliar, descrever, trocar categoria, substituir, excluir e relatório. */
export function PhotosPanel({
  equipmentId,
  orderId,
  photos,
  editable,
  canAdd = editable,
}: {
  equipmentId: string;
  /** Quando informado, as fotos novas ficam ligadas à OS. */
  orderId?: string;
  photos: PhotoDTO[];
  editable: boolean;
  /** Incluir fotos novas (liberado também em OS encerrada). Padrão: igual a editable. */
  canAdd?: boolean;
}) {
  const qc = useQueryClient();
  const [picked, setPicked] = useState<Picked[] | null>(null);
  const [category, setCategory] = useState<PhotoCategory>('completo');
  const [description, setDescription] = useState('');
  const [viewing, setViewing] = useState<PhotoDTO | null>(null);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['equipment'] });
    void qc.invalidateQueries({ queryKey: ['customer'] });
    void qc.invalidateQueries({ queryKey: ['order'] });
  };

  const choose = async () => {
    try {
      const r = await desktop<Picked[]>('choosePhotos');
      if (r.length) {
        setPicked(r);
        setDescription('');
      }
    } catch (e) {
      notify.error(e);
    }
  };

  const add = useMutation({
    mutationFn: () =>
      orderId
        ? call('orders.addPhotos', { id: orderId, filePaths: picked!.map((p) => p.path), category, description: description || null })
        : call('photos.add', { equipmentId, filePaths: picked!.map((p) => p.path), category, description: description || null }),
    onSuccess: (r) => {
      setPicked(null);
      refresh();
      notify.ok(`${r.length} foto(s) adicionada(s).`);
    },
    onError: notify.error,
  });

  const report = useMutation({
    mutationFn: () => call('photos.report', { equipmentId }),
    onSuccess: () => notify.ok('Relatório fotográfico gerado e guardado na pasta Relatorios.'),
    onError: notify.error,
  });

  const grouped = Object.keys(PHOTO_CATEGORIES)
    .map((k) => ({ key: k as PhotoCategory, items: photos.filter((p) => p.category === k) }))
    .filter((g) => g.items.length);

  return (
    <Card>
      <Group justify="space-between" mb="md">
        <Text fw={600}>Fotografias ({photos.length})</Text>
        <Group gap="xs">
          {!orderId && (
            <Button
              size="xs"
              variant="default"
              leftSection={<IconFileTypePdf size={14} />}
              onClick={() => report.mutate()}
              loading={report.isPending}
              disabled={!photos.length}
            >
              Relatório fotográfico
            </Button>
          )}
          {canAdd && (
            <Button size="xs" leftSection={<IconPhotoPlus size={14} />} onClick={choose}>
              Adicionar fotos
            </Button>
          )}
        </Group>
      </Group>

      {!photos.length ? (
        <Text size="sm" c="dimmed">
          Nenhuma foto. {canAdd ? 'Use “Adicionar fotos” para escolher arquivos do computador.' : ''}
        </Text>
      ) : (
        <Stack gap="lg">
          {grouped.map((g) => (
            <div key={g.key}>
              <Text size="sm" fw={600} mb={6}>
                {PHOTO_CATEGORIES[g.key]}{' '}
                <Badge variant="light" size="sm">
                  {g.items.length}
                </Badge>
              </Text>
              <SimpleGrid cols={{ base: 3, md: 5 }} spacing="sm">
                {g.items.map((p) => (
                  <UnstyledButton
                    key={p.id}
                    onClick={() => setViewing(p)}
                    aria-label={`Ampliar foto ${p.description ?? PHOTO_CATEGORIES[p.category]}`}
                  >
                    <div className="enova-image-frame" style={{ height: 120 }}>
                      {p.thumbDataUrl ? <img src={p.thumbDataUrl} alt={p.description ?? ''} /> : <Text size="xs">Arquivo ausente</Text>}
                    </div>
                    <Text size="xs" lineClamp={1} mt={2}>
                      {p.description || ' '}
                    </Text>
                  </UnstyledButton>
                ))}
              </SimpleGrid>
            </div>
          ))}
        </Stack>
      )}

      <Modal opened={!!picked} onClose={() => setPicked(null)} title="Adicionar fotos" size="xl" centered>
        {picked && (
          <Stack>
            <SimpleGrid cols={{ base: 3, md: 5 }} spacing="xs">
              {picked.map((p) => (
                <div key={p.path}>
                  <div className="enova-image-frame" style={{ height: 100 }}>
                    <img src={p.dataUrl} alt="" />
                  </div>
                  <Text size="xs" c="dimmed">
                    {p.width} × {p.height}
                  </Text>
                </div>
              ))}
            </SimpleGrid>
            <SimpleGrid cols={2}>
              <Select
                label="Categoria"
                data={CATEGORY_OPTIONS}
                value={category}
                onChange={(v) => v && setCategory(v as PhotoCategory)}
                allowDeselect={false}
              />
              <Textarea
                label="Descrição (opcional)"
                autosize
                minRows={1}
                value={description}
                onChange={(e) => setDescription(e.currentTarget.value)}
                maxLength={500}
              />
            </SimpleGrid>
            <Text size="xs" c="dimmed">
              Os arquivos são copiados para a pasta Fotografias do ENOVA sem alteração (só fotos acima de 2400 px são reduzidas).
            </Text>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setPicked(null)}>
                Cancelar
              </Button>
              <Button onClick={() => add.mutate()} loading={add.isPending}>
                Salvar {picked.length} foto(s)
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      <PhotoViewer photo={viewing} editable={editable} onClose={() => setViewing(null)} onChanged={(p) => (refresh(), setViewing(p))} />
    </Card>
  );
}

function PhotoViewer({
  photo,
  editable,
  onClose,
  onChanged,
}: {
  photo: PhotoDTO | null;
  editable: boolean;
  onClose(): void;
  onChanged(p: PhotoDTO | null): void;
}) {
  const full = useQuery({
    queryKey: ['photo', photo?.id],
    queryFn: () => call('photos.image', { id: photo!.id }),
    enabled: !!photo,
    staleTime: Infinity,
  });
  const [category, setCategory] = useState<PhotoCategory | null>(null);
  const [description, setDescription] = useState<string | null>(null);
  const cat = category ?? photo?.category ?? 'completo';
  const desc = description ?? photo?.description ?? '';
  const reset = () => (setCategory(null), setDescription(null));
  const dirty = !!photo && (cat !== photo.category || desc !== (photo.description ?? ''));

  const update = useMutation({
    mutationFn: () => call('photos.update', { id: photo!.id, category: cat, description: desc || null }),
    onSuccess: (p) => (reset(), notify.ok('Foto atualizada.'), onChanged(p)),
    onError: notify.error,
  });
  const replace = useMutation({
    mutationFn: async () => {
      const img = await desktop<Picked | null>('chooseImage', 'Escolher a nova foto');
      if (!img) return null;
      return call('photos.replace', { id: photo!.id, filePath: img.path });
    },
    onSuccess: (p) => {
      if (!p) return;
      reset();
      notify.ok('Foto substituída. A anterior fica guardada no histórico.');
      onChanged(p);
    },
    onError: notify.error,
  });
  const remove = useMutation({
    mutationFn: () => call('photos.remove', { id: photo!.id }),
    onSuccess: () => (reset(), notify.ok('Foto excluída.'), onChanged(null)),
    onError: notify.error,
  });

  return (
    <Modal opened={!!photo} onClose={() => (reset(), onClose())} title={photo ? PHOTO_CATEGORIES[photo.category] : ''} size="80%" centered>
      {photo && (
        <Stack>
          <div className="enova-image-frame" style={{ height: '62vh' }}>
            {full.isLoading ? (
              <Loader />
            ) : full.data ? (
              <Image src={full.data.dataUrl} alt={photo.description ?? ''} fit="contain" h="100%" w="auto" />
            ) : (
              <Text>Arquivo não encontrado.</Text>
            )}
          </div>
          <Text size="xs" c="dimmed">
            {formatDateTime(photo.createdAt)}
            {photo.createdByName ? ` · ${photo.createdByName}` : ''} · {photo.width} × {photo.height} px · {formatBytes(photo.sizeBytes)}
          </Text>
          {editable ? (
            <>
              <SimpleGrid cols={2}>
                <Select
                  label="Categoria"
                  data={CATEGORY_OPTIONS}
                  value={cat}
                  onChange={(v) => v && setCategory(v as PhotoCategory)}
                  allowDeselect={false}
                />
                <Textarea
                  label="Descrição"
                  autosize
                  minRows={1}
                  value={desc}
                  onChange={(e) => setDescription(e.currentTarget.value)}
                  maxLength={500}
                />
              </SimpleGrid>
              <Group justify="space-between">
                <Group gap="xs">
                  <Button
                    variant="default"
                    leftSection={<IconRefresh size={16} />}
                    onClick={() => replace.mutate()}
                    loading={replace.isPending}
                  >
                    Substituir
                  </Button>
                  <Button
                    variant="subtle"
                    color="red"
                    leftSection={<IconTrash size={16} />}
                    loading={remove.isPending}
                    onClick={() =>
                      modals.openConfirmModal({
                        title: 'Excluir foto',
                        children: (
                          <Text size="sm">A foto sai do cadastro do equipamento. O arquivo continua guardado na pasta de dados.</Text>
                        ),
                        labels: { confirm: 'Excluir', cancel: 'Cancelar' },
                        confirmProps: { color: 'red' },
                        onConfirm: () => remove.mutate(),
                      })
                    }
                  >
                    Excluir
                  </Button>
                </Group>
                <Button onClick={() => update.mutate()} disabled={!dirty} loading={update.isPending}>
                  Salvar alterações
                </Button>
              </Group>
            </>
          ) : (
            photo.description && <Text size="sm">{photo.description}</Text>
          )}
        </Stack>
      )}
    </Modal>
  );
}
