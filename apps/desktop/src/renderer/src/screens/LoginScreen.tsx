import { useState } from 'react';
import { Alert, Button, Checkbox, PasswordInput, Stack, Text, TextInput, Title } from '@mantine/core';
import { useForm } from '@mantine/form';
import { IconAlertCircle } from '@tabler/icons-react';
import { call, errorMessage } from '../lib/api';
import { useSession } from '../lib/session';
import { AuthLayout } from '../components/AuthLayout';

export function LoginScreen() {
  const { setSession } = useSession();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const form = useForm({ initialValues: { login: '', password: '', keepConnected: false } });

  const submit = form.onSubmit(async (v) => {
    setError(null);
    setLoading(true);
    try {
      const s = await call('auth.login', v);
      window.location.hash = '#/';
      setSession(s);
    } catch (e) {
      setError(errorMessage(e));
      form.setFieldValue('password', '');
    } finally {
      setLoading(false);
    }
  });

  return (
    <AuthLayout>
      <form onSubmit={submit}>
        <Stack>
          <Title order={3}>Entrar</Title>
          {error && (
            <Alert color="red" icon={<IconAlertCircle size={18} />}>
              {error}
            </Alert>
          )}
          <TextInput label="Usuário ou e-mail" autoFocus required {...form.getInputProps('login')} />
          <PasswordInput label="Senha" required {...form.getInputProps('password')} />
          <Checkbox label="Manter conectado neste computador" {...form.getInputProps('keepConnected', { type: 'checkbox' })} />
          <Button type="submit" loading={loading} size="md">
            Entrar
          </Button>
          <Text size="xs" c="dimmed">
            Esqueceu a senha? Peça ao administrador para redefini-la em Usuários.
          </Text>
        </Stack>
      </form>
    </AuthLayout>
  );
}
