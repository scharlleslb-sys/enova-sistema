import { useState } from 'react';
import { Alert, Button, Group, PasswordInput, Stack, Text, Title } from '@mantine/core';
import { IconLock } from '@tabler/icons-react';
import { call, errorMessage } from '../lib/api';
import { useSession } from '../lib/session';
import { AuthLayout } from '../components/AuthLayout';

export function LockScreen() {
  const { session, setSession, refresh } = useSession();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const unlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      setSession(await call('auth.unlock', { password }));
    } catch (err) {
      setError(errorMessage(err));
      setPassword('');
      await refresh();
    } finally {
      setLoading(false);
    }
  };

  const logout = async () => {
    await call('auth.logout');
    await refresh();
  };

  return (
    <AuthLayout>
      <form onSubmit={unlock}>
        <Stack>
          <Group gap="xs">
            <IconLock size={22} />
            <Title order={3}>Tela bloqueada</Title>
          </Group>
          <Text size="sm" c="dimmed">
            O sistema foi bloqueado por inatividade. {session?.user.name}, digite sua senha para continuar.
          </Text>
          {error && <Alert color="red">{error}</Alert>}
          <PasswordInput label="Senha" autoFocus value={password} onChange={(e) => setPassword(e.currentTarget.value)} required />
          <Button type="submit" loading={loading}>
            Desbloquear
          </Button>
          <Button variant="subtle" color="gray" onClick={logout}>
            Entrar com outro usuário
          </Button>
        </Stack>
      </form>
    </AuthLayout>
  );
}
