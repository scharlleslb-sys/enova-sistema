import { Alert, Badge, Card, Group, Loader, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { IconAlertTriangle, IconChevronRight, IconCircleCheck, IconDatabase, IconInfoCircle, IconShieldCheck, IconUser } from '@tabler/icons-react';
import { useNavigate } from 'react-router-dom';
import type { DashboardAlertDTO } from '@enova/contracts';
import { call } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useSession } from '../lib/session';
import { PageHeader } from '../components/PageHeader';

const ALERT_STYLE: Record<DashboardAlertDTO['level'], { color: string; icon: typeof IconInfoCircle }> = {
  critical: { color: 'red', icon: IconAlertTriangle },
  warning: { color: 'orange', icon: IconAlertTriangle },
  info: { color: 'blue', icon: IconInfoCircle },
};

/*
 * Painel inicial. Mostra só informações reais.
 * Cartões de OS, financeiro e operação entram quando os respectivos módulos forem entregues
 * (o backend informa isso em summary.sections).
 */
export function HomePage() {
  const { session, status, can } = useSession();
  const navigate = useNavigate();
  const summary = useQuery({ queryKey: ['dashboard'], queryFn: () => call('dashboard.summary'), refetchInterval: 60_000 });
  const backups = useQuery({ queryKey: ['backups'], queryFn: () => call('backup.list'), enabled: can('backup.executar') });
  const last = backups.data?.[0];
  const companyName = status?.branding.companyName;

  return (
    <>
      <PageHeader
        title={`Olá, ${session?.user.name.split(' ')[0]}`}
        description={companyName ? `${companyName} · situação atual do sistema.` : 'Situação atual do sistema.'}
      />

      <Card mb="lg">
        <Group gap="xs" mb="sm">
          <IconAlertTriangle size={20} />
          <Title order={5}>Alertas</Title>
        </Group>
        {summary.isLoading ? (
          <Loader size="sm" />
        ) : summary.isError ? (
          <Text size="sm" c="red">
            Não foi possível carregar os alertas.
          </Text>
        ) : summary.data!.alerts.length === 0 ? (
          <Group gap="xs">
            <IconCircleCheck size={18} color="var(--mantine-color-enova-7)" />
            <Text size="sm">Nenhum alerta no momento.</Text>
          </Group>
        ) : (
          <Stack gap="xs">
            {summary.data!.alerts.map((a, i) => {
              const st = ALERT_STYLE[a.level];
              return (
                <Alert
                  key={i}
                  color={st.color}
                  icon={<st.icon size={18} />}
                  title={a.title}
                  className={a.to ? 'enova-alert-link' : undefined}
                  onClick={a.to ? () => navigate(a.to!) : undefined}
                  role={a.to ? 'link' : undefined}
                  aria-label={a.title}
                >
                  <Group justify="space-between" wrap="nowrap">
                    <Text size="sm">{a.message}</Text>
                    {a.to && <IconChevronRight size={16} />}
                  </Group>
                </Alert>
              );
            })}
          </Stack>
        )}
      </Card>

      <SimpleGrid cols={{ base: 1, md: 3 }}>
        <Card>
          <Group gap="xs" mb="xs">
            <IconUser size={20} />
            <Title order={5}>Seu acesso</Title>
          </Group>
          <Stack gap={4}>
            <Text size="sm">Usuário: {session?.user.username}</Text>
            <Text size="sm">Perfil: {session?.user.role === 'admin' ? 'Administrador' : 'Funcionário'}</Text>
            <Text size="sm" c="dimmed">
              Último acesso anterior: {formatDateTime(session?.user.lastLoginAt)}
            </Text>
          </Stack>
        </Card>
        <Card>
          <Group gap="xs" mb="xs">
            <IconDatabase size={20} />
            <Title order={5}>Dados</Title>
          </Group>
          <Stack gap={4}>
            <Text size="sm" style={{ wordBreak: 'break-all' }}>
              Pasta: {status?.dataDir}
            </Text>
            <Text size="sm">Versão do programa: {status?.appVersion}</Text>
            <Text size="sm" c="dimmed">
              Versão do banco: {status?.schemaVersion}
            </Text>
          </Stack>
        </Card>
        {can('backup.executar') && (
          <Card>
            <Group gap="xs" mb="xs">
              <IconShieldCheck size={20} />
              <Title order={5}>Último backup</Title>
            </Group>
            {last ? (
              <Stack gap={4}>
                <Text size="sm">{formatDateTime(last.createdAt)}</Text>
                <Badge color={last.verified ? 'enova' : 'red'} variant="light">
                  {last.verified ? 'Verificado' : 'Com problema'}
                </Badge>
              </Stack>
            ) : (
              <Text size="sm" c="dimmed">
                Nenhum backup feito ainda.
              </Text>
            )}
          </Card>
        )}
      </SimpleGrid>
    </>
  );
}
