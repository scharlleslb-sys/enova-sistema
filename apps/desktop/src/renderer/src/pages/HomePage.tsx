import { Badge, Card, Group, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { IconDatabase, IconShieldCheck, IconUser } from '@tabler/icons-react';
import { call } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useSession } from '../lib/session';
import { PageHeader } from '../components/PageHeader';

export function HomePage() {
  const { session, status, can } = useSession();
  const backups = useQuery({ queryKey: ['backups'], queryFn: () => call('backup.list'), enabled: can('backup.executar') });
  const last = backups.data?.[0];
  const daysSince = last ? Math.floor((Date.now() - new Date(last.createdAt).getTime()) / 86_400_000) : null;

  return (
    <>
      <PageHeader title={`Olá, ${session?.user.name.split(' ')[0]}`} description="Situação atual do sistema." />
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
                <Group gap="xs">
                  <Badge color={last.verified ? 'enova' : 'red'} variant="light">
                    {last.verified ? 'Verificado' : 'Com problema'}
                  </Badge>
                  {daysSince !== null && daysSince >= 2 && (
                    <Badge color="orange" variant="light">
                      Há {daysSince} dias
                    </Badge>
                  )}
                </Group>
              </Stack>
            ) : (
              <Text size="sm" c="orange.8">
                Nenhum backup feito ainda. Faça o primeiro em Configurações &gt; Backup.
              </Text>
            )}
          </Card>
        )}
      </SimpleGrid>
    </>
  );
}
