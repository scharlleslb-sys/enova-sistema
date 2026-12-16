import { useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  List,
  Modal,
  NumberInput,
  Pagination,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  IconRefresh,
  IconFileImport,
  IconAlertTriangle,
  IconBuildingStore,
  IconCreditCard,
  IconDatabaseExport,
  IconDeviceMobile,
  IconFolder,
  IconHistory,
  IconRestore,
  IconShieldLock,
  IconTextCaption,
} from '@tabler/icons-react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { CompanyTab } from './settings/CompanyTab';
import { PaymentMethodsTab } from './settings/PaymentMethodsTab';
import { ShImportTab } from './settings/ShImportTab';
import { TextsTab } from './settings/TextsTab';
import { MobileTab } from './settings/MobileTab';
import type { BackupInspectDTO, SecuritySettingsDTO } from '@enova/contracts';
import { call, desktop } from '../lib/api';
import { formatBytes, formatDateTime } from '../lib/format';
import { notify } from '../lib/notify';
import { useSession } from '../lib/session';
import { UpdatesCard } from '../components/Updates';
import { PageHeader } from '../components/PageHeader';

export function SettingsPage() {
  const { can, session } = useSession();
  const tabs = [
    can('configuracoes.visualizar') && { value: 'empresa', label: 'Dados da Empresa', icon: IconBuildingStore },
    can('configuracoes.visualizar') && { value: 'pagamentos', label: 'Formas de pagamento', icon: IconCreditCard },
    can('configuracoes.visualizar') && { value: 'textos', label: 'Textos padrão', icon: IconTextCaption },
    can('configuracoes.visualizar') && { value: 'celular', label: 'Celular', icon: IconDeviceMobile },
    can('configuracoes.visualizar') && { value: 'seguranca', label: 'Segurança', icon: IconShieldLock },
    (can('backup.executar') || can('backup.restaurar')) && { value: 'backup', label: 'Backup', icon: IconDatabaseExport },
    can('configuracoes.visualizar') && { value: 'dados', label: 'Pasta de dados', icon: IconFolder },
    can('auditoria.visualizar') && { value: 'historico', label: 'Histórico de atividades', icon: IconHistory },
    { value: 'atualizacoes', label: 'Atualizações', icon: IconRefresh },
    session?.user.role === 'admin' && { value: 'shoficina', label: 'Importar do SHOficina', icon: IconFileImport },
  ].filter(Boolean) as { value: string; label: string; icon: typeof IconFolder }[];
  const params = useParams();
  const navigate = useNavigate();
  const tab = params['*'] || null;

  if (!tabs.length) {
    return <Alert color="orange">Você não tem permissão para acessar as configurações.</Alert>;
  }
  // A aba fica no endereço (ex.: /configuracoes/backup) para os alertas do Início abrirem a tela certa.
  if (!tab || !tabs.some((t) => t.value === tab)) return <Navigate to={`/configuracoes/${tabs[0]!.value}`} replace />;
  const setTab = (v: string | null) => v && navigate(`/configuracoes/${v}`);

  return (
    <>
      <PageHeader title="Configurações" description="Dados da empresa, segurança, backup e dados do sistema." />
      <Tabs value={tab} onChange={setTab} keepMounted={false}>
        <Tabs.List mb="lg">
          {tabs.map((t) => (
            <Tabs.Tab key={t.value} value={t.value} leftSection={<t.icon size={16} />}>
              {t.label}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        <Tabs.Panel value="empresa">
          <CompanyTab />
        </Tabs.Panel>
        <Tabs.Panel value="pagamentos">
          <PaymentMethodsTab />
        </Tabs.Panel>
        <Tabs.Panel value="textos">
          <TextsTab />
        </Tabs.Panel>
        <Tabs.Panel value="celular">
          <MobileTab />
        </Tabs.Panel>
        <Tabs.Panel value="seguranca">
          <SecurityTab />
        </Tabs.Panel>
        <Tabs.Panel value="backup">
          <BackupTab />
        </Tabs.Panel>
        <Tabs.Panel value="dados">
          <DataFolderTab />
        </Tabs.Panel>
        <Tabs.Panel value="historico">
          <AuditTab />
        </Tabs.Panel>
        <Tabs.Panel value="shoficina">
          <ShImportTab />
        </Tabs.Panel>
        <Tabs.Panel value="atualizacoes">
          <UpdatesCard />
        </Tabs.Panel>
      </Tabs>
    </>
  );
}

function SecurityTab() {
  const { can, refresh } = useSession();
  const editable = can('configuracoes.editar');
  const q = useQuery({ queryKey: ['security'], queryFn: () => call('settings.getSecurity') });
  const form = useForm<SecuritySettingsDTO>({ initialValues: { maxLoginAttempts: 5, lockoutMinutes: 15, idleLockMinutes: 30 } });
  useEffect(() => {
    if (q.data) form.setValues(q.data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data]);
  const save = useMutation({
    mutationFn: (v: SecuritySettingsDTO) => call('settings.updateSecurity', v),
    onSuccess: async () => {
      notify.ok('Configurações de segurança salvas.');
      await refresh();
    },
    onError: notify.error,
  });

  return (
    <Card maw={640}>
      <form onSubmit={form.onSubmit((v) => save.mutate(v))}>
        <Stack>
          <Title order={4}>Acesso e sessão</Title>
          <NumberInput
            label="Tentativas de senha antes do bloqueio temporário"
            min={3}
            max={20}
            disabled={!editable}
            {...form.getInputProps('maxLoginAttempts')}
          />
          <NumberInput
            label="Tempo de bloqueio temporário (minutos)"
            min={1}
            max={1440}
            disabled={!editable}
            {...form.getInputProps('lockoutMinutes')}
          />
          <NumberInput
            label="Bloquear a tela após inatividade (minutos)"
            description="Use 0 para desativar. Ao bloquear, a senha é pedida novamente."
            min={0}
            max={480}
            disabled={!editable}
            {...form.getInputProps('idleLockMinutes')}
          />
          {editable && (
            <Group justify="flex-end">
              <Button type="submit" loading={save.isPending}>
                Salvar
              </Button>
            </Group>
          )}
        </Stack>
      </form>
    </Card>
  );
}

const KIND_LABEL = {
  manual: 'Manual',
  automatico: 'Automático',
  pre_migracao: 'Antes de atualização',
  pre_restauracao: 'Antes de restauração',
} as const;

function BackupTab() {
  const { can, status } = useSession();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['backups'], queryFn: () => call('backup.list'), enabled: can('backup.executar') });
  const [destination, setDestination] = useState<string | null>(null);
  const [toRestore, setToRestore] = useState<BackupInspectDTO | null>(null);

  const create = useMutation({
    mutationFn: () => call('backup.create', destination ? { destinationDir: destination } : {}),
    onSuccess: (b) => {
      notify.ok(`Backup gerado e verificado (${formatBytes(b.sizeBytes)}).`);
      void qc.invalidateQueries({ queryKey: ['backups'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: notify.error,
  });

  const inspect = useMutation({
    mutationFn: async () => {
      const file = await desktop<string | null>('chooseBackupFile');
      if (!file) return null;
      return call('backup.inspect', { filePath: file });
    },
    onSuccess: (r) => r && setToRestore(r),
    onError: notify.error,
  });

  return (
    <Stack maw={960}>
      {can('backup.executar') && (
        <Card>
          <Stack>
            <Title order={4}>Fazer backup agora</Title>
            <Text size="sm" c="dimmed">
              O backup reúne o banco de dados, as fotografias e os documentos em um único arquivo .enova, conferido logo após ser gerado.
              Guarde uma cópia fora deste computador (pen drive, HD externo ou pasta do Google Drive/OneDrive).
            </Text>
            <Group align="flex-end">
              <TextInput label="Destino" readOnly value={destination ?? `${status?.dataDir}\\Backups (padrão)`} style={{ flex: 1 }} />
              <Button
                variant="default"
                leftSection={<IconFolder size={16} />}
                onClick={async () =>
                  setDestination((await desktop<string | null>('chooseFolder', 'Escolher onde salvar o backup')) ?? destination)
                }
              >
                Escolher pasta
              </Button>
            </Group>
            <Group justify="flex-end">
              <Button leftSection={<IconDatabaseExport size={18} />} loading={create.isPending} onClick={() => create.mutate()}>
                Fazer backup
              </Button>
            </Group>
          </Stack>
        </Card>
      )}

      {can('backup.restaurar') && (
        <Card>
          <Stack>
            <Title order={4}>Restaurar backup</Title>
            <Text size="sm" c="dimmed">
              Antes de restaurar, o sistema confere o arquivo e faz um backup de segurança dos dados atuais. O programa será reiniciado.
            </Text>
            <Group justify="flex-end">
              <Button
                variant="default"
                color="orange"
                leftSection={<IconRestore size={18} />}
                loading={inspect.isPending}
                onClick={() => inspect.mutate()}
              >
                Escolher arquivo de backup…
              </Button>
            </Group>
          </Stack>
        </Card>
      )}

      {can('backup.executar') && (
        <Card p={0}>
          <Title order={4} p="lg" pb="sm">
            Histórico de backups
          </Title>
          <Table verticalSpacing="sm" horizontalSpacing="lg">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Data</Table.Th>
                <Table.Th>Tipo</Table.Th>
                <Table.Th>Tamanho</Table.Th>
                <Table.Th>Verificação</Table.Th>
                <Table.Th>Arquivo</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {list.data?.length === 0 && (
                <Table.Tr>
                  <Table.Td colSpan={5}>
                    <Text size="sm" c="dimmed">
                      Nenhum backup registrado.
                    </Text>
                  </Table.Td>
                </Table.Tr>
              )}
              {list.data?.map((b) => (
                <Table.Tr key={b.id}>
                  <Table.Td>{formatDateTime(b.createdAt)}</Table.Td>
                  <Table.Td>{KIND_LABEL[b.kind]}</Table.Td>
                  <Table.Td>{formatBytes(b.sizeBytes)}</Table.Td>
                  <Table.Td>
                    <Badge variant="light" color={b.verified ? 'enova' : 'red'}>
                      {b.verified ? 'OK' : 'Falhou'}
                    </Badge>
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs" c="dimmed" style={{ wordBreak: 'break-all' }}>
                      {b.filePath}
                    </Text>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Card>
      )}

      {toRestore && <RestoreModal info={toRestore} onClose={() => setToRestore(null)} />}
    </Stack>
  );
}

function RestoreModal({ info, onClose }: { info: BackupInspectDTO; onClose: () => void }) {
  const [typed, setTyped] = useState('');
  const restore = useMutation({
    mutationFn: () => call('backup.restore', { filePath: info.filePath, confirm: true }),
    onSuccess: () => notify.ok('Restauração iniciada. O ENOVA será reiniciado em instantes.'),
    onError: notify.error,
  });
  const m = info.manifest;
  return (
    <Modal opened onClose={onClose} title="Restaurar backup" size="lg" centered>
      <Stack>
        {!info.valid ? (
          <Alert color="red" icon={<IconAlertTriangle size={18} />} title="Este arquivo não pode ser restaurado">
            <List size="sm">
              {info.problems.map((p) => (
                <List.Item key={p}>{p}</List.Item>
              ))}
            </List>
          </Alert>
        ) : (
          <>
            <Alert color="enova" variant="light" title="Backup conferido">
              Arquivo íntegro, gerado em {formatDateTime(m?.createdAt)} pela versão {m?.appVersion}.
            </Alert>
            <Table withTableBorder>
              <Table.Tbody>
                <Table.Tr>
                  <Table.Td>Usuários</Table.Td>
                  <Table.Td>{m?.tableCounts.users ?? 0}</Table.Td>
                </Table.Tr>
                <Table.Tr>
                  <Table.Td>Arquivos (fotos e documentos)</Table.Td>
                  <Table.Td>{(m?.files.length ?? 1) - 1}</Table.Td>
                </Table.Tr>
                <Table.Tr>
                  <Table.Td>Registros de auditoria</Table.Td>
                  <Table.Td>{m?.tableCounts.audit_log ?? 0}</Table.Td>
                </Table.Tr>
              </Table.Tbody>
            </Table>
            <Alert color="orange" icon={<IconAlertTriangle size={18} />}>
              Os dados atuais serão substituídos pelos dados deste backup. Antes disso, um backup de segurança dos dados atuais será gerado
              automaticamente. Para confirmar, digite <b>RESTAURAR</b>.
            </Alert>
            <TextInput value={typed} onChange={(e) => setTyped(e.currentTarget.value)} placeholder="RESTAURAR" />
          </>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Cancelar
          </Button>
          {info.valid && (
            <Button
              color="orange"
              disabled={typed.trim().toUpperCase() !== 'RESTAURAR' || restore.isSuccess}
              loading={restore.isPending}
              onClick={() => restore.mutate()}
            >
              Restaurar e reiniciar
            </Button>
          )}
        </Group>
      </Stack>
    </Modal>
  );
}

function DataFolderTab() {
  const { status, can } = useSession();
  const [moving, setMoving] = useState(false);
  const move = async () => {
    const target = await desktop<string | null>('chooseFolder', 'Escolher a nova pasta de dados (vazia)');
    if (!target) return;
    setMoving(true);
    try {
      const r = await desktop<{ newDataDir: string }>('changeDataDir', target);
      notify.ok(`Copiando os dados para ${r.newDataDir}. O ENOVA será reiniciado.`);
    } catch (e) {
      notify.error(e);
      setMoving(false);
    }
  };
  return (
    <Card maw={760}>
      <Stack>
        <Title order={4}>Pasta de dados</Title>
        <Text size="sm">Banco de dados, fotografias, documentos, backups e registros ficam em:</Text>
        <Text fw={600} style={{ wordBreak: 'break-all' }}>
          {status?.dataDir}
        </Text>
        <Text size="sm" c="dimmed">
          Atualizar ou desinstalar o programa não apaga esta pasta. Identificação deste computador: {status?.deviceId}
        </Text>
        <Group>
          <Button variant="default" leftSection={<IconFolder size={16} />} onClick={() => void desktop('openPath')}>
            Abrir pasta
          </Button>
          {can('configuracoes.editar') && (
            <Button variant="default" color="orange" loading={moving} onClick={move}>
              Mover para outra pasta…
            </Button>
          )}
        </Group>
        {can('configuracoes.editar') && (
          <Text size="xs" c="dimmed">
            Ao mover, os dados são copiados para a nova pasta e o programa reinicia usando o novo local. A pasta antiga é mantida como cópia
            de segurança até você decidir apagá-la.
          </Text>
        )}
      </Stack>
    </Card>
  );
}

const PAGE = 50;
function AuditTab() {
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['audit', page],
    queryFn: () => call('audit.list', { limit: PAGE, offset: (page - 1) * PAGE }),
  });
  const pages = Math.max(1, Math.ceil((q.data?.total ?? 0) / PAGE));
  return (
    <Card p={0}>
      <Table verticalSpacing="xs" horizontalSpacing="lg" striped>
        <Table.Thead>
          <Table.Tr>
            <Table.Th w={150}>Data</Table.Th>
            <Table.Th w={180}>Usuário</Table.Th>
            <Table.Th>Atividade</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {q.data?.items.map((e) => (
            <Table.Tr key={e.id}>
              <Table.Td>{formatDateTime(e.at)}</Table.Td>
              <Table.Td>{e.userName ?? 'Sistema'}</Table.Td>
              <Table.Td>{e.summary}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      <Group justify="space-between" p="md">
        <Text size="sm" c="dimmed">
          {q.data?.total ?? 0} registro(s). O histórico não pode ser apagado.
        </Text>
        <Pagination total={pages} value={page} onChange={setPage} size="sm" />
      </Group>
    </Card>
  );
}
