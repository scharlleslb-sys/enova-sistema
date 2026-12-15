import { useEffect } from 'react';
import { Alert, Button, Card, Group, Progress, Stack, Text, Title } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconDownload, IconRefresh } from '@tabler/icons-react';
import type { UpdateStatusDTO } from '@enova/contracts';
import { call } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { notify } from '../lib/notify';
import { useSession } from '../lib/session';

const KEY = ['updates', 'status'];

function useUpdates() {
  const qc = useQueryClient();
  const status = useQuery({
    queryKey: KEY,
    queryFn: () => call('updates.status', {}),
    // Durante o download, acompanha o progresso.
    refetchInterval: (q) => ((q.state.data as UpdateStatusDTO | undefined)?.state === 'downloading' ? 1000 : false),
  });
  const set = (s: UpdateStatusDTO) => qc.setQueryData(KEY, s);
  const check = useMutation({ mutationFn: () => call('updates.check', {}), onSuccess: set, onError: notify.error });
  const download = useMutation({ mutationFn: () => call('updates.download', {}), onSuccess: set, onError: notify.error });
  const install = useMutation({
    mutationFn: () => call('updates.install', {}),
    onSuccess: () => notify.ok('Backup feito. O ENOVA vai fechar, instalar a nova versão e abrir de novo.'),
    onError: notify.error,
  });
  return { status: status.data, check, download, install };
}

function Actions({ s, u, canInstall }: { s: UpdateStatusDTO; u: ReturnType<typeof useUpdates>; canInstall: boolean }) {
  if (s.state === 'available')
    return canInstall ? (
      <Button size="xs" leftSection={<IconDownload size={14} />} loading={u.download.isPending} onClick={() => u.download.mutate()}>
        Atualizar agora
      </Button>
    ) : (
      <Text size="sm">Peça ao administrador para atualizar.</Text>
    );
  if (s.state === 'downloaded')
    return canInstall ? (
      <Button
        size="xs"
        color="green"
        leftSection={<IconRefresh size={14} />}
        loading={u.install.isPending}
        onClick={() => u.install.mutate()}
      >
        Reiniciar e instalar
      </Button>
    ) : null;
  return null;
}

/** Faixa no topo quando há versão nova. Verifica ao abrir e a cada 6 horas. */
export function UpdateBanner() {
  const { can } = useSession();
  const u = useUpdates();
  const { mutate } = u.check;
  useEffect(() => {
    mutate();
    const t = setInterval(() => mutate(), 6 * 3600_000);
    return () => clearInterval(t);
  }, [mutate]);
  const s = u.status;
  if (!s || !['available', 'downloading', 'downloaded'].includes(s.state)) return null;
  return (
    <Alert
      color="enova"
      mb="md"
      title={s.state === 'downloaded' ? 'Atualização pronta para instalar' : `Nova versão ${s.availableVersion} do ENOVA`}
    >
      <Group justify="space-between" wrap="nowrap">
        <Text size="sm">
          {s.state === 'available' &&
            `Você está na versão ${s.currentVersion}. A atualização não mexe nos seus dados e faz um backup antes de instalar.`}
          {s.state === 'downloading' && `Baixando a versão ${s.availableVersion}... ${s.percent ?? 0}%`}
          {s.state === 'downloaded' && 'O ENOVA vai fazer um backup, fechar, instalar a nova versão e abrir de novo.'}
        </Text>
        <Actions s={s} u={u} canInstall={can('configuracoes.editar')} />
      </Group>
      {s.state === 'downloading' && <Progress value={s.percent ?? 0} mt="xs" animated />}
    </Alert>
  );
}

/** Cartão em Configurações › Atualizações. */
export function UpdatesCard() {
  const { can } = useSession();
  const u = useUpdates();
  const s = u.status;
  if (!s) return null;
  const text: Record<UpdateStatusDTO['state'], string> = {
    disabled: 'A atualização automática só funciona no programa instalado.',
    idle: 'Ainda não procurou atualizações.',
    checking: 'Procurando atualizações...',
    up_to_date: 'Você está na versão mais recente.',
    available: `Versão ${s.availableVersion} disponível.`,
    downloading: `Baixando a versão ${s.availableVersion}... ${s.percent ?? 0}%`,
    downloaded: `Versão ${s.availableVersion} baixada e pronta para instalar.`,
    error: s.error ?? 'Não foi possível verificar agora.',
  };
  return (
    <Card withBorder maw={640}>
      <Stack gap="xs">
        <Title order={4}>Atualizações do programa</Title>
        <Text size="sm">
          Versão instalada: <strong>{s.currentVersion || '—'}</strong>
        </Text>
        <Text size="sm" c={s.state === 'error' ? 'red.7' : undefined}>
          {text[s.state]}
          {s.checkedAt ? ` (verificado em ${formatDateTime(s.checkedAt)})` : ''}
        </Text>
        {s.state === 'downloading' && <Progress value={s.percent ?? 0} animated />}
        <Text size="xs" c="dimmed">
          A atualização troca só o programa (C:\ENOVA\Programa). Os dados (C:\ENOVA\Dados) não são tocados, e um backup é feito antes de
          instalar.
        </Text>
        <Group>
          <Button
            variant="default"
            size="xs"
            leftSection={<IconRefresh size={14} />}
            disabled={s.state === 'disabled' || s.state === 'downloading'}
            loading={u.check.isPending || s.state === 'checking'}
            onClick={() => u.check.mutate()}
          >
            Procurar atualizações
          </Button>
          <Actions s={s} u={u} canInstall={can('configuracoes.editar')} />
        </Group>
      </Stack>
    </Card>
  );
}
