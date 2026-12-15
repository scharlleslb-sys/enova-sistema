import { useState } from 'react';
import { ActionIcon, Button, Card, Group, Modal, Stack, Table, Text, Textarea, Tooltip } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { IconExternalLink, IconFileText, IconPaperclip, IconTrash } from '@tabler/icons-react';
import type { AttachmentDTO } from '@enova/contracts';
import { call, desktop } from '../../lib/api';
import { formatBytes, formatDateTime } from '../../lib/format';
import { notify } from '../../lib/notify';

type Picked = { path: string; name: string; sizeBytes: number };

/** Anexos da OS: PDF, Word, Excel e texto (as fotos ficam na aba Fotos). */
export function AttachmentsPanel({ orderId, attachments, editable }: { orderId: string; attachments: AttachmentDTO[]; editable: boolean }) {
  const qc = useQueryClient();
  const [picked, setPicked] = useState<Picked[] | null>(null);
  const [description, setDescription] = useState('');
  const [removing, setRemoving] = useState<AttachmentDTO | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: ['order'] });

  const choose = async () => {
    try {
      const r = await desktop<Picked[]>('chooseDocuments');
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
      call('orders.addAttachments', { id: orderId, filePaths: picked!.map((p) => p.path), description: description || null }),
    onSuccess: (r) => {
      notify.ok(`${r.length} arquivo(s) anexado(s) à OS.`);
      setPicked(null);
      refresh();
    },
    onError: notify.error,
  });
  const open = useMutation({ mutationFn: (id: string) => call('orders.openAttachment', { id }), onError: notify.error });
  const remove = useMutation({
    mutationFn: (id: string) => call('orders.removeAttachment', { id }),
    onSuccess: () => {
      notify.ok('Anexo removido.');
      setRemoving(null);
      refresh();
    },
    onError: notify.error,
  });

  return (
    <Card withBorder>
      <Group justify="space-between" mb="sm">
        <Text size="sm" c="dimmed">
          Documentos da OS: notas, orçamentos de fornecedor, laudos de terceiros etc. (PDF, Word, Excel, ODT ou TXT, até 50 MB cada).
        </Text>
        {editable && (
          <Button leftSection={<IconPaperclip size={16} />} onClick={choose}>
            Anexar PDF ou documento
          </Button>
        )}
      </Group>
      {attachments.length === 0 ? (
        <Text c="dimmed" size="sm">
          Nenhum documento anexado.
        </Text>
      ) : (
        <Table verticalSpacing="xs" aria-label="Anexos da OS">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Arquivo</Table.Th>
              <Table.Th>Tamanho</Table.Th>
              <Table.Th>Anexado em</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {attachments.map((a) => (
              <Table.Tr key={a.id}>
                <Table.Td>
                  <Group gap={6} wrap="nowrap">
                    <IconFileText size={18} />
                    <div>
                      <Text size="sm" fw={500}>
                        {a.fileName}
                      </Text>
                      {a.description && (
                        <Text size="xs" c="dimmed">
                          {a.description}
                        </Text>
                      )}
                    </div>
                  </Group>
                </Table.Td>
                <Table.Td>{formatBytes(a.sizeBytes)}</Table.Td>
                <Table.Td>
                  {formatDateTime(a.createdAt)}
                  {a.createdByName ? ` · ${a.createdByName}` : ''}
                </Table.Td>
                <Table.Td>
                  <Group gap={4} justify="flex-end" wrap="nowrap">
                    <Tooltip label="Abrir">
                      <ActionIcon variant="subtle" aria-label={`Abrir ${a.fileName}`} onClick={() => open.mutate(a.id)}>
                        <IconExternalLink size={16} />
                      </ActionIcon>
                    </Tooltip>
                    {editable && (
                      <Tooltip label="Remover">
                        <ActionIcon variant="subtle" color="red" aria-label={`Remover ${a.fileName}`} onClick={() => setRemoving(a)}>
                          <IconTrash size={16} />
                        </ActionIcon>
                      </Tooltip>
                    )}
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}

      <Modal opened={!!picked} onClose={() => setPicked(null)} title="Anexar documentos" centered>
        {picked && (
          <Stack>
            {picked.map((p) => (
              <Text key={p.path} size="sm">
                {p.name} · {formatBytes(p.sizeBytes)}
              </Text>
            ))}
            <Textarea
              label="Descrição (opcional)"
              autosize
              minRows={2}
              value={description}
              onChange={(e) => setDescription(e.currentTarget.value)}
              maxLength={500}
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setPicked(null)}>
                Cancelar
              </Button>
              <Button loading={add.isPending} onClick={() => add.mutate()}>
                Anexar {picked.length} arquivo(s)
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
      <Modal opened={!!removing} onClose={() => setRemoving(null)} title="Remover anexo" centered>
        <Stack>
          <Text size="sm">
            Remover <strong>{removing?.fileName}</strong> da OS? A remoção fica registrada no histórico.
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setRemoving(null)}>
              Voltar
            </Button>
            <Button color="red" loading={remove.isPending} onClick={() => removing && remove.mutate(removing.id)}>
              Remover
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Card>
  );
}
