import { useEffect, useState } from 'react';
import { ActionIcon, AppShell, Burger, Group, NavLink, Stack, Text } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { IconAddressBook, IconClipboardList, IconDeviceLaptop, IconLogout, IconPlus } from '@tabler/icons-react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { call } from '../lib/api';
import { useSession } from '../lib/session';
import { GRAPHITE } from '../theme';
import { Brand } from '../components/Brand';
import { OrdersPage } from '../pages/orders/OrdersPage';
import { NewOrderPage } from '../pages/orders/NewOrderPage';
import { OrderDetailPage } from '../pages/orders/OrderDetailPage';
import { CustomersPage } from '../pages/customers/CustomersPage';
import { CustomerDetailPage } from '../pages/customers/CustomerDetailPage';
import { EquipmentPage } from '../pages/equipment/EquipmentPage';
import { EquipmentDetailPage } from '../pages/equipment/EquipmentDetailPage';

/**
 * Última tela aberta no celular. O atalho da tela inicial sempre abre o começo do ENOVA;
 * com isso ele volta para a tela em que o técnico estava (OS, cliente...).
 */
const LAST_SCREEN_KEY = 'enova-celular-ultima-tela';
const LAST_SCREEN_MAX_AGE_MS = 12 * 60 * 60 * 1000;

function rememberScreen(path: string) {
  try {
    localStorage.setItem(LAST_SCREEN_KEY, JSON.stringify({ path, at: Date.now() }));
  } catch {
    /* sem armazenamento */
  }
}
function lastScreen(): string {
  try {
    const v = JSON.parse(localStorage.getItem(LAST_SCREEN_KEY) ?? 'null') as { path?: string; at?: number } | null;
    if (v?.path?.startsWith('/') && v.path !== '/' && Date.now() - (v.at ?? 0) < LAST_SCREEN_MAX_AGE_MS) return v.path;
  } catch {
    /* ignora */
  }
  return '/os';
}

/** Tela do celular: menu recolhido e só o que se usa no balcão e na bancada. */
export function MobileShell() {
  const { session, refresh, can } = useSession();
  const [opened, { toggle, close }] = useDisclosure(false);
  const navigate = useNavigate();
  const location = useLocation();
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (location.pathname !== '/') rememberScreen(location.pathname + location.search);
  }, [location.pathname, location.search]);

  const items = [
    { to: '/os', label: 'Ordens de Serviço', icon: IconClipboardList, show: can('os.visualizar') },
    { to: '/os/nova', label: 'Nova OS', icon: IconPlus, show: can('os.cadastrar') },
    { to: '/clientes', label: 'Clientes', icon: IconAddressBook, show: can('clientes.visualizar') },
    { to: '/equipamentos', label: 'Equipamentos', icon: IconDeviceLaptop, show: can('equipamentos.visualizar') },
  ].filter((i) => i.show);

  const go = (to: string) => {
    navigate(to);
    close();
  };
  const logout = async () => {
    setLeaving(true);
    await call('auth.logout').catch(() => undefined);
    await refresh();
  };

  return (
    <AppShell header={{ height: 56 }} navbar={{ width: 260, breakpoint: 10_000, collapsed: { mobile: !opened } }} padding="sm">
      <AppShell.Header px="sm" style={{ background: GRAPHITE, borderBottom: 'none' }}>
        <Group h="100%" justify="space-between" wrap="nowrap">
          <Group gap="xs" wrap="nowrap">
            <Burger opened={opened} onClick={toggle} color="white" size="sm" aria-label="Menu" />
            <Brand dark compact />
          </Group>
          {can('os.cadastrar') && location.pathname !== '/os/nova' && (
            <ActionIcon size="lg" variant="filled" color="enova" onClick={() => go('/os/nova')} aria-label="Nova OS">
              <IconPlus size={20} />
            </ActionIcon>
          )}
        </Group>
      </AppShell.Header>
      <AppShell.Navbar p="sm" style={{ background: GRAPHITE }}>
        <Stack gap={4}>
          <Text c="gray.4" size="sm" px="xs" mb="xs">
            {session?.user.name}
          </Text>
          {items.map((m) => (
            <NavLink
              key={m.to}
              className="enova-nav-link"
              active={location.pathname === m.to}
              label={m.label}
              leftSection={<m.icon size={20} stroke={1.6} />}
              onClick={() => go(m.to)}
              variant="subtle"
              color="enova"
            />
          ))}
          <NavLink
            className="enova-nav-link"
            label="Sair"
            leftSection={<IconLogout size={20} stroke={1.6} />}
            onClick={logout}
            disabled={leaving}
            variant="subtle"
          />
        </Stack>
      </AppShell.Navbar>
      <AppShell.Main>
        <Routes>
          <Route path="/" element={<Navigate to={lastScreen()} replace />} />
          {can('os.visualizar') && <Route path="/os" element={<OrdersPage />} />}
          {can('os.cadastrar') && <Route path="/os/nova" element={<NewOrderPage />} />}
          {can('os.visualizar') && <Route path="/os/:id" element={<OrderDetailPage />} />}
          {can('clientes.visualizar') && <Route path="/clientes" element={<CustomersPage />} />}
          {can('clientes.visualizar') && <Route path="/clientes/:id" element={<CustomerDetailPage />} />}
          {can('equipamentos.visualizar') && <Route path="/equipamentos" element={<EquipmentPage />} />}
          {can('equipamentos.visualizar') && <Route path="/equipamentos/:id" element={<EquipmentDetailPage />} />}
          <Route path="*" element={<Navigate to="/os" replace />} />
        </Routes>
      </AppShell.Main>
    </AppShell>
  );
}
