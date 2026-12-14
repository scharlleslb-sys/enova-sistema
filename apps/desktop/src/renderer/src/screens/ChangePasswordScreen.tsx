import { useState } from 'react';
import { Button, PasswordInput, Stack, Text, Title } from '@mantine/core';
import { useForm } from '@mantine/form';
import { call } from '../lib/api';
import { notify } from '../lib/notify';
import { useSession } from '../lib/session';
import { AuthLayout } from '../components/AuthLayout';

export function ChangePasswordForm({ onDone }: { onDone: () => void }) {
  const [saving, setSaving] = useState(false);
  const form = useForm({
    initialValues: { currentPassword: '', newPassword: '', confirm: '' },
    validate: {
      newPassword: (v) => (v.length >= 8 && /[A-Za-z]/.test(v) && /\d/.test(v) ? null : 'Mínimo de 8 caracteres, com letras e números.'),
      confirm: (v, all) => (v === all.newPassword ? null : 'As senhas não conferem.'),
    },
  });
  const submit = form.onSubmit(async (v) => {
    setSaving(true);
    try {
      await call('auth.changePassword', { currentPassword: v.currentPassword, newPassword: v.newPassword });
      notify.ok('Senha alterada.');
      form.reset();
      onDone();
    } catch (e) {
      notify.error(e);
    } finally {
      setSaving(false);
    }
  });
  return (
    <form onSubmit={submit}>
      <Stack>
        <PasswordInput label="Senha atual" required {...form.getInputProps('currentPassword')} />
        <PasswordInput label="Nova senha" required {...form.getInputProps('newPassword')} />
        <PasswordInput label="Confirmar nova senha" required {...form.getInputProps('confirm')} />
        <Button type="submit" loading={saving}>
          Alterar senha
        </Button>
      </Stack>
    </form>
  );
}

export function ChangePasswordScreen({ forced }: { forced?: boolean }) {
  const { refresh, session } = useSession();
  return (
    <AuthLayout>
      <Stack>
        <Title order={3}>Defina sua senha</Title>
        {forced && (
          <Text size="sm" c="dimmed">
            Olá, {session?.user.name}. Por segurança, troque a senha provisória antes de usar o sistema.
          </Text>
        )}
        <ChangePasswordForm onDone={() => void refresh()} />
        <Button
          variant="subtle"
          color="gray"
          onClick={async () => {
            await call('auth.logout');
            await refresh();
          }}
        >
          Sair
        </Button>
      </Stack>
    </AuthLayout>
  );
}
