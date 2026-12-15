import { useState } from 'react';
import { Alert, Button, Card, Checkbox, Group, List, Loader, SimpleGrid, Stack, Table, Text, TextInput, Title } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { IconAlertTriangle, IconCheck, IconFileImport, IconFileText, IconFolderOpen } from '@tabler/icons-react';
import { formatMoney, type ShImportResultDTO, type ShPreviewDTO } from '@enova/contracts';
import { call, desktop } from '../../lib/api';
import { notify } from '../../lib/notify';

/** Configurações › Importar do SHOficina (só administrador). */
export function ShImportTab() {
  const qc = useQueryClient();
  const [path, setPath] = useState<string | null>(null);
  const [preview, setPreview] = useState<ShPreviewDTO | null>(null);
  const [wipe, setWipe] = useState(false);
  const [confirm, setConfirm] = useState('');
  const [result, setResult] = useState<ShImportResultDTO | null>(null);

  const load = useMutation({
    mutationFn: async (p: string) => call('importer.preview', { path: p }),
    onSuccess: (p) => {
      setPreview(p);
      setResult(null);
    },
    onError: (e: Error) => notify.error(e.message),
  });
  const run = useMutation({
    mutationFn: () => call('importer.run', { path: path!, wipeTestData: wipe }),
    onSuccess: (r) => {
      setResult(r);
      setPreview(null);
      setConfirm('');
      void qc.invalidateQueries();
      notify.ok('Importação do SHOficina concluída.');
    },
    onError: (e: Error) => notify.error(e.message),
  });

  const choose = async () => {
    const r = await desktop<string | null>('chooseShBackup');
    if (!r) return;
    setPath(r);
    load.mutate(r);
  };

  const hasTestData =
    !!preview &&
    (preview.existing.orders - preview.existing.alreadyImported > 0 ||
      (preview.existing.customers > 0 && preview.existing.alreadyImported === 0));
  const canRun = !!preview && (!hasTestData || (wipe && confirm.trim().toUpperCase() === 'APAGAR'));

  return (
    <Stack maw={960}>
      <Card withBorder>
        <Stack gap="xs">
          <Title order={4}>Importar do SHOficina</Title>
          <Text size="sm" c="dimmed">
            Escolha o backup do SHOficina (o arquivo .zip com o Dados.MDB e a pasta Fotos, ou só o Dados.MDB). O arquivo original não é
            alterado. Primeiro aparece a prévia; nada é gravado até você confirmar. Antes de importar, o ENOVA faz um backup completo.
          </Text>
          <Group align="end">
            <TextInput label="Backup do SHOficina" value={path ?? ''} readOnly placeholder="Nenhum arquivo escolhido" style={{ flex: 1 }} />
            <Button leftSection={<IconFolderOpen size={16} />} onClick={choose} loading={load.isPending}>
              Escolher arquivo
            </Button>
          </Group>
          {load.isPending && (
            <Group gap="xs">
              <Loader size="xs" />
              <Text size="sm">Lendo o backup…</Text>
            </Group>
          )}
        </Stack>
      </Card>

      {preview && (
        <>
          <Card withBorder>
            <Title order={5} mb="xs">
              Prévia: o que vai entrar
            </Title>
            <Table striped withTableBorder>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Dado</Table.Th>
                  <Table.Th ta="right">No SHOficina</Table.Th>
                  <Table.Th ta="right">Vai entrar</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {preview.counts.map((c) => (
                  <Table.Tr key={c.label}>
                    <Table.Td>
                      {c.label}
                      {c.note && (
                        <Text span size="xs" c="dimmed">
                          {' '}
                          ({c.note})
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td ta="right">{c.source}</Table.Td>
                    <Table.Td ta="right">{c.willImport}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Card>

          <SimpleGrid cols={{ base: 1, md: 2 }}>
            <Card withBorder>
              <Title order={5} mb="xs">
                Valores
              </Title>
              <Table>
                <Table.Tbody>
                  {preview.money.map((m) => (
                    <Table.Tr key={m.label}>
                      <Table.Td>{m.label}</Table.Td>
                      <Table.Td ta="right" style={{ whiteSpace: 'nowrap' }}>
                        {formatMoney(m.cents)}
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
              <Text size="xs" c="dimmed" mt="xs">
                Os recebimentos antigos entram com a forma &quot;Não informada (SHOficina)&quot; e não entram no caixa, que começa zerado.
                OS encerradas ficam quitadas.
              </Text>
            </Card>
            <Card withBorder>
              <Title order={5} mb="xs">
                OS em aberto ({preview.openOrders.length})
              </Title>
              <Table>
                <Table.Tbody>
                  {preview.openOrders.map((o) => (
                    <Table.Tr key={o.number}>
                      <Table.Td>nº {o.number}</Table.Td>
                      <Table.Td>{o.status}</Table.Td>
                      <Table.Td>{o.customer}</Table.Td>
                      <Table.Td ta="right">{formatMoney(o.balanceCents)}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Card>
          </SimpleGrid>

          <Card withBorder>
            <Title order={5} mb="xs">
              Duplicidades e o que não vai entrar
            </Title>
            {preview.duplicates.length ? (
              <List size="sm" mb="sm">
                {preview.duplicates.map((d) => (
                  <List.Item key={d}>{d}</List.Item>
                ))}
              </List>
            ) : (
              <Text size="sm" mb="sm">
                Nenhuma duplicidade encontrada.
              </Text>
            )}
            <List size="sm">
              {preview.notImported.map((n) => (
                <List.Item key={n.label}>
                  <strong>
                    {n.label}
                    {n.quantity ? ` (${n.quantity})` : ''}:
                  </strong>{' '}
                  {n.reason}
                </List.Item>
              ))}
            </List>
          </Card>

          <Card withBorder>
            <Stack gap="sm">
              {preview.existing.alreadyImported > 0 && (
                <Alert color="blue">Este ENOVA já recebeu uma importação do SHOficina. Só o que ainda não entrou será importado.</Alert>
              )}
              {hasTestData && (
                <Alert color="orange" icon={<IconAlertTriangle size={18} />} title="O ENOVA já tem dados">
                  Há {preview.existing.customers} cliente(s) e {preview.existing.orders} OS no ENOVA. Para manter os números das OS do
                  SHOficina, os dados de teste precisam ser apagados: clientes, equipamentos, OS, pagamentos, caixa, estoque, financeiro e
                  cadastro de serviços e produtos. Usuários, dados da empresa e configurações ficam. O backup feito antes guarda tudo.
                  <Checkbox
                    mt="sm"
                    label="Apagar os dados de teste antes de importar"
                    checked={wipe}
                    onChange={(e) => setWipe(e.currentTarget.checked)}
                  />
                  {wipe && (
                    <TextInput
                      mt="xs"
                      label="Digite APAGAR para confirmar"
                      value={confirm}
                      onChange={(e) => setConfirm(e.currentTarget.value)}
                      maw={240}
                    />
                  )}
                </Alert>
              )}
              <Group>
                <Button leftSection={<IconFileImport size={16} />} disabled={!canRun} loading={run.isPending} onClick={() => run.mutate()}>
                  Importar agora
                </Button>
                {run.isPending && <Text size="sm">Importando… não feche o programa.</Text>}
              </Group>
            </Stack>
          </Card>
        </>
      )}

      {result && (
        <Card withBorder>
          <Stack gap="xs">
            <Group gap="xs">
              <IconCheck color="var(--mantine-color-green-7)" />
              <Title order={5}>Importação concluída</Title>
            </Group>
            <Text size="sm">
              {result.created.length ? result.created.map((c) => `${c.label}: ${c.quantity}`).join(' · ') : 'Nada novo para importar'}.
              Fotos e PDFs copiados: {result.filesCopied}. As próximas OS começam no nº {result.lastOrderNumber + 1}.
            </Text>
            {result.filesFailed.length > 0 && (
              <Alert color="orange" title="Arquivos que não foram copiados">
                {result.filesFailed.join('; ')}
              </Alert>
            )}
            <Text size="xs" c="dimmed">
              Backup feito antes: {result.backupPath}
            </Text>
            {result.reportPath && (
              <Group>
                <Button
                  variant="light"
                  leftSection={<IconFileText size={16} />}
                  onClick={() => call('importer.openReport', { path: result.reportPath! })}
                >
                  Abrir relatório da migração (PDF)
                </Button>
              </Group>
            )}
          </Stack>
        </Card>
      )}
    </Stack>
  );
}
