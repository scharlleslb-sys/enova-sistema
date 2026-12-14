import { useState } from 'react';
import { Alert, Button, PasswordInput, Stack, Text, TextInput, Title } from '@mantine/core';
import { useForm } from '@mantine/form';
import { call } from '../lib/api';
import { notify } from '../lib/notify';
import { useSession } from '../lib/session';
import { AuthLayout } from '../components/AuthLayout';

export function SetupScreen() {
  const { status, refresh } = useSession();
  const [saving, setSaving] = useState(false);
  const form = useForm({
    initialValues: { name: '', username: '', email: '', password: '', confirm: '' },
    validate: {
      name: (v) => (v.trim().length < 2 ? 'Informe o nome.' : null),
      username: (v) => (/^[a-z0-9._-]{3,40}$/.test(v.trim().toLowerCase()) ? null : 'Use 3 a 40 letras sem acento, números, ponto ou hífen.'),
      password: (v) => (v.length >= 8 && /[A-Za-z]/.test(v) && /\d/.test(v) ? null : 'Mínimo de 8 caracteres, com letras e números.'),
      confirm: (v, all) => (v === all.password ? null : 'As senhas não conferem.'),
    },
  });

  const submit = form.onSubmit(async (v) => {
    setSaving(true);
    try {
      await call('system.setupAdmin', { name: v.name, username: v.username, email: v.email || null, password: v.password });
      notify.ok('Administrador cadastrado. Bem-vindo ao ENOVA!');
      await refresh();
    } catch (e) {
      notify.error(e);
    } finally {
      setSaving(false);
    }
  });

  return (
    <AuthLayout width={480}>
      <form onSubmit={submit}>
        <Stack>
          <div>
            <Title order={3}>Configuração inicial</Title>
            <Text size="sm" c="dimmed">
              Cadastre o administrador do sistema. Ele terá acesso total e poderá criar os demais usuários.
            </Text>
          </div>
          <Alert variant="light" color="gray">
            Os dados serão guardados em: <b>{status?.dataDir}</b>
          </Alert>
          <TextInput label="Nome completo" required {...form.getInputProps('name')} />
          <TextInput label="Usuário de acesso" description="Ex.: scharlles" required {...form.getInputProps('username')} />
          <TextInput label="E-mail" description="Opcional. Também poderá ser usado para entrar." {...form.getInputProps('email')} />
          <PasswordInput label="Senha" required {...form.getInputProps('password')} />
          <PasswordInput label="Confirmar senha" required {...form.getInputProps('confirm')} />
          <Button type="submit" loading={saving} size="md">
            Cadastrar administrador
          </Button>
        </Stack>
      </form>
    </AuthLayout>
  );
}
