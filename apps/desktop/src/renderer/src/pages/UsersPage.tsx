import { passwordRule } from '@enova/contracts';
import { useState } from 'react';
import {
  ActionIcon,
  Badge,
  Button,
  Card,
  Group,
  Menu,
  Modal,
  PasswordInput,
  SegmentedControl,
  Stack,
  Table,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { useForm } from '@mantine/form';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconDots, IconKey, IconLock, IconLockOpen, IconPencil, IconPlus, IconShieldLock } from '@tabler/icons-react';
import { DEFAULT_EMPLOYEE_PERMISSIONS, type Permission, type Role, type UserDTO } from '@enova/contracts';
import { call } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { notify } from '../lib/notify';
import { useSession } from '../lib/session';
import { PageHeader } from '../components/PageHeader';
import { PermissionHint, PermissionMatrix } from '../components/PermissionMatrix';

export function UsersPage() {
  const { can, session } = useSession();
  const qc = useQueryClient();
  const users = useQuery({ queryKey: ['users'], queryFn: () => call('users.list', { includeBlocked: true }) });
  const manage = can('usuarios.gerenciar');
  const isAdmin = session?.user.role === 'admin';

  const [editing, setEditing] = useState<UserDTO | 'new' | null>(null);
  const [permsOf, setPermsOf] = useState<UserDTO | null>(null);
  const [resetOf, setResetOf] = useState<UserDTO | null>(null);
  const [blockOf, setBlockOf] = useState<UserDTO | null>(null);

  const invalidate = () => Promise.all([qc.invalidateQueries({ queryKey: ['users'] }), qc.invalidateQueries({ queryKey: ['dashboard'] })]);

  const unblock = useMutation({
    mutationFn: (u: UserDTO) => call('users.setBlocked', { id: u.id, blocked: false }),
    onSuccess: (u) => {
      notify.ok(`${u.name} foi desbloqueado.`);
      void invalidate();
    },
    onError: notify.error,
  });

  return (
    <>
      <PageHeader
        title="Usuários"
        description="Contas de acesso, perfis e permissões."
        actions={
          manage && (
            <Button leftSection={<IconPlus size={18} />} onClick={() => setEditing('new')}>
              Novo usuário
            </Button>
          )
        }
      />
      <Card p={0}>
        <Table highlightOnHover verticalSpacing="sm" horizontalSpacing="md">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Nome</Table.Th>
              <Table.Th>Usuário</Table.Th>
              <Table.Th>E-mail</Table.Th>
              <Table.Th>Perfil</Table.Th>
              <Table.Th>Situação</Table.Th>
              <Table.Th>Último acesso</Table.Th>
              {manage && <Table.Th w={60} />}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {users.data?.map((u) => (
              <Table.Tr key={u.id}>
                <Table.Td fw={500}>{u.name}</Table.Td>
                <Table.Td>{u.username}</Table.Td>
                <Table.Td>{u.email ?? '—'}</Table.Td>
                <Table.Td>
                  <Badge variant="light" color={u.role === 'admin' ? 'dark' : 'gray'}>
                    {u.role === 'admin' ? 'Administrador' : 'Funcionário'}
                  </Badge>
                </Table.Td>
                <Table.Td>
                  {u.blocked ? (
                    <Badge color="red" variant="light">
                      Bloqueado
                    </Badge>
                  ) : u.mustChangePassword ? (
                    <Badge color="orange" variant="light">
                      Senha provisória
                    </Badge>
                  ) : (
                    <Badge color="enova" variant="light">
                      Ativo
                    </Badge>
                  )}
                </Table.Td>
                <Table.Td>{formatDateTime(u.lastLoginAt)}</Table.Td>
                {manage && (
                  <Table.Td>
                    {(u.role !== 'admin' || isAdmin) && (
                      <Menu position="bottom-end" withinPortal>
                        <Menu.Target>
                          <ActionIcon variant="subtle" color="gray" aria-label={`Ações de ${u.name}`}>
                            <IconDots size={18} />
                          </ActionIcon>
                        </Menu.Target>
                        <Menu.Dropdown>
                          <Menu.Item leftSection={<IconPencil size={16} />} onClick={() => setEditing(u)}>
                            Editar
                          </Menu.Item>
                          {u.role !== 'admin' && (
                            <Menu.Item leftSection={<IconShieldLock size={16} />} onClick={() => setPermsOf(u)}>
                              Permissões
                            </Menu.Item>
                          )}
                          <Menu.Item leftSection={<IconKey size={16} />} onClick={() => setResetOf(u)}>
                            Redefinir senha
                          </Menu.Item>
                          {u.id !== session?.user.id &&
                            (u.blocked ? (
                              <Menu.Item leftSection={<IconLockOpen size={16} />} onClick={() => unblock.mutate(u)}>
                                Desbloquear
                              </Menu.Item>
                            ) : (
                              <Menu.Item color="red" leftSection={<IconLock size={16} />} onClick={() => setBlockOf(u)}>
                                Bloquear
                              </Menu.Item>
                            ))}
                        </Menu.Dropdown>
                      </Menu>
                    )}
                  </Table.Td>
                )}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Card>

      {editing && (
        <UserFormModal
          user={editing === 'new' ? null : editing}
          canCreateAdmin={isAdmin}
          onClose={() => setEditing(null)}
          onSaved={invalidate}
        />
      )}
      {permsOf && <PermissionsModal user={permsOf} onClose={() => setPermsOf(null)} onSaved={invalidate} />}
      {resetOf && <ResetPasswordModal user={resetOf} onClose={() => setResetOf(null)} onSaved={invalidate} />}
      {blockOf && <BlockModal user={blockOf} onClose={() => setBlockOf(null)} onSaved={invalidate} />}
    </>
  );
}

function UserFormModal({
  user,
  canCreateAdmin,
  onClose,
  onSaved,
}: {
  user: UserDTO | null;
  canCreateAdmin: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [permissions, setPermissions] = useState<Permission[]>(DEFAULT_EMPLOYEE_PERMISSIONS);
  const form = useForm({
    initialValues: {
      name: user?.name ?? '',
      username: user?.username ?? '',
      email: user?.email ?? '',
      role: (user?.role ?? 'funcionario') as Role,
      password: '',
    },
    validate: {
      name: (v) => (v.trim().length < 2 ? 'Informe o nome.' : null),
      username: (v) =>
        /^[a-z0-9._-]{3,40}$/.test(v.trim().toLowerCase()) ? null : 'Use 3 a 40 letras sem acento, números, ponto ou hífen.',
      password: (v) => (user ? null : passwordRule(v)),
    },
  });

  const submit = form.onSubmit(async (v) => {
    setSaving(true);
    try {
      if (user) {
        await call('users.update', { id: user.id, name: v.name, username: v.username, email: v.email || null, role: v.role });
        notify.ok('Usuário atualizado.');
      } else {
        await call('users.create', {
          name: v.name,
          username: v.username,
          email: v.email || null,
          role: v.role,
          password: v.password,
          permissions,
        });
        notify.ok('Usuário cadastrado. Ele deverá trocar a senha no primeiro acesso.');
      }
      onSaved();
      onClose();
    } catch (e) {
      notify.error(e);
    } finally {
      setSaving(false);
    }
  });

  return (
    <Modal opened onClose={onClose} title={user ? `Editar ${user.name}` : 'Novo usuário'} size={user ? 'md' : 'xl'} centered>
      <form onSubmit={submit}>
        <Stack>
          <TextInput label="Nome completo" required {...form.getInputProps('name')} />
          <Group grow>
            <TextInput label="Usuário de acesso" required {...form.getInputProps('username')} />
            <TextInput label="E-mail" {...form.getInputProps('email')} />
          </Group>
          {canCreateAdmin && (
            <Stack gap={4}>
              <Text size="sm" fw={500}>
                Perfil
              </Text>
              <SegmentedControl
                data={[
                  { value: 'funcionario', label: 'Funcionário' },
                  { value: 'admin', label: 'Administrador' },
                ]}
                {...form.getInputProps('role')}
              />
            </Stack>
          )}
          {!user && (
            <PasswordInput
              label="Senha provisória"
              description="O usuário deverá trocá-la no primeiro acesso."
              required
              {...form.getInputProps('password')}
            />
          )}
          {!user && form.values.role === 'funcionario' && (
            <Stack gap="xs">
              <Text size="sm" fw={500}>
                Permissões
              </Text>
              <PermissionHint />
              <PermissionMatrix value={permissions} onChange={setPermissions} />
            </Stack>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" loading={saving}>
              Salvar
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

function PermissionsModal({ user, onClose, onSaved }: { user: UserDTO; onClose: () => void; onSaved: () => void }) {
  const [value, setValue] = useState<Permission[]>(user.permissions);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      await call('users.setPermissions', { id: user.id, permissions: value });
      notify.ok('Permissões atualizadas.');
      onSaved();
      onClose();
    } catch (e) {
      notify.error(e);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal opened onClose={onClose} title={`Permissões de ${user.name}`} size="xl" centered>
      <Stack>
        <PermissionHint />
        <PermissionMatrix value={value} onChange={setValue} />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={save} loading={saving}>
            Salvar permissões
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function ResetPasswordModal({ user, onClose, onSaved }: { user: UserDTO; onClose: () => void; onSaved: () => void }) {
  const [saving, setSaving] = useState(false);
  const form = useForm({ initialValues: { newPassword: '' }, validate: { newPassword: passwordRule } });
  const submit = form.onSubmit(async (v) => {
    setSaving(true);
    try {
      await call('users.resetPassword', { id: user.id, newPassword: v.newPassword });
      notify.ok(`Senha de ${user.name} redefinida. Ele deverá trocá-la no próximo acesso.`);
      onSaved();
      onClose();
    } catch (e) {
      notify.error(e);
    } finally {
      setSaving(false);
    }
  });
  return (
    <Modal opened onClose={onClose} title={`Redefinir senha de ${user.name}`} centered>
      <form onSubmit={submit}>
        <Stack>
          <Text size="sm" c="dimmed">
            Informe uma senha provisória e entregue ao usuário. As sessões abertas dele serão encerradas.
          </Text>
          <PasswordInput label="Senha provisória" required {...form.getInputProps('newPassword')} />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" loading={saving}>
              Redefinir
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

function BlockModal({ user, onClose, onSaved }: { user: UserDTO; onClose: () => void; onSaved: () => void }) {
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const confirm = async () => {
    setSaving(true);
    try {
      await call('users.setBlocked', { id: user.id, blocked: true, reason: reason || undefined });
      notify.ok(`${user.name} foi bloqueado.`);
      onSaved();
      onClose();
    } catch (e) {
      notify.error(e);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal opened onClose={onClose} title={`Bloquear ${user.name}`} centered>
      <Stack>
        <Text size="sm">O usuário não conseguirá mais entrar, e as sessões abertas serão encerradas. O histórico dele é mantido.</Text>
        <Textarea label="Motivo (opcional)" value={reason} onChange={(e) => setReason(e.currentTarget.value)} maxLength={300} />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Cancelar
          </Button>
          <Button color="red" onClick={confirm} loading={saving}>
            Bloquear
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
