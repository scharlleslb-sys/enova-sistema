import { useCallback, useState } from 'react';
import { ActionIcon, AppShell, Avatar, Group, Menu, Modal, NavLink, ScrollArea, Stack, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { useDisclosure, useLocalStorage } from '@mantine/hooks';
import {
  IconChevronDown,
  IconClipboardList,
  IconCashRegister,
  IconChartBar,
  IconReportMoney,
  IconCertificate,
  IconShieldCheck,
  IconBuildingWarehouse,
  IconPackage,
  IconTool,
  IconDeviceLaptop,
  IconAddressBook,
  IconHome,
  IconKey,
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconLogout,
  IconSettings,
  IconUsers,
  type Icon,
} from '@tabler/icons-react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import type { Permission } from '@enova/contracts';
import { call } from './lib/api';
import { useSession } from './lib/session';
import { useIdleLock } from './lib/useIdleLock';
import { GRAPHITE } from './theme';
import { Brand } from './components/Brand';
import { UpdateBanner } from './components/Updates';
import { ChangePasswordForm } from './screens/ChangePasswordScreen';
import { HomePage } from './pages/HomePage';
import { UsersPage } from './pages/UsersPage';
import { SettingsPage } from './pages/SettingsPage';
import { CustomersPage } from './pages/customers/CustomersPage';
import { CustomerDetailPage } from './pages/customers/CustomerDetailPage';
import { EquipmentPage } from './pages/equipment/EquipmentPage';
import { EquipmentDetailPage } from './pages/equipment/EquipmentDetailPage';
import { OrdersPage } from './pages/orders/OrdersPage';
import { ServicesPage } from './pages/catalog/ServicesPage';
import { ProductsPage } from './pages/catalog/ProductsPage';
import { NewOrderPage } from './pages/orders/NewOrderPage';
import { OrderDetailPage } from './pages/orders/OrderDetailPage';
import { CashPage, CashSessionPage } from './pages/cash/CashPage';
import { StockPage } from './pages/stock/StockPage';
import { FinancePage } from './pages/finance/FinancePage';
import { TechReportPage, TechReportsPage } from './pages/aftersales/TechReportsPage';
import { WarrantiesPage } from './pages/aftersales/WarrantiesPage';
import { ReportsPage } from './pages/reports/ReportsPage';

interface MenuItem {
  to: string;
  label: string;
  icon: Icon;
  /** Pelo menos uma destas permissões mostra o item. */
  anyOf?: Permission[];
}

/*
 * Somente módulos já implementados aparecem no menu.
 * Os demais (Clientes, OS, Caixa...) entram conforme cada etapa for entregue.
 */
const MENU: MenuItem[] = [
  { to: '/', label: 'Início', icon: IconHome },
  { to: '/clientes', label: 'Clientes', icon: IconAddressBook, anyOf: ['clientes.visualizar'] },
  { to: '/equipamentos', label: 'Equipamentos', icon: IconDeviceLaptop, anyOf: ['equipamentos.visualizar'] },
  { to: '/os', label: 'Ordens de Serviço', icon: IconClipboardList, anyOf: ['os.visualizar'] },
  { to: '/servicos', label: 'Serviços', icon: IconTool, anyOf: ['servicos.visualizar'] },
  { to: '/produtos', label: 'Produtos', icon: IconPackage, anyOf: ['produtos.visualizar'] },
  { to: '/estoque', label: 'Estoque', icon: IconBuildingWarehouse, anyOf: ['estoque.visualizar'] },
  { to: '/laudos', label: 'Laudos', icon: IconCertificate, anyOf: ['laudos.visualizar'] },
  { to: '/garantias', label: 'Garantias', icon: IconShieldCheck, anyOf: ['garantias.visualizar'] },
  { to: '/financeiro', label: 'Financeiro', icon: IconReportMoney, anyOf: ['financeiro.visualizar'] },
  { to: '/caixa', label: 'Caixa', icon: IconCashRegister, anyOf: ['caixa.visualizar'] },
  { to: '/relatorios', label: 'Relatórios', icon: IconChartBar, anyOf: ['relatorios.operacionais', 'relatorios.financeiros'] },
  { to: '/usuarios', label: 'Usuários', icon: IconUsers, anyOf: ['usuarios.visualizar'] },
  {
    to: '/configuracoes',
    label: 'Configurações',
    icon: IconSettings,
    anyOf: ['configuracoes.visualizar', 'backup.executar', 'backup.restaurar', 'auditoria.visualizar'],
  },
];

export function Shell() {
  const { session, refresh, can } = useSession();
  const [collapsed, setCollapsed] = useLocalStorage({ key: 'enova-menu-recolhido', defaultValue: false });
  const [pwdOpen, pwd] = useDisclosure(false);
  const location = useLocation();
  const navigate = useNavigate();
  const [loggingOut, setLoggingOut] = useState(false);

  const onLocked = useCallback(() => void refresh(), [refresh]);
  useIdleLock(session?.idleLockMinutes ?? 0, onLocked);

  const items = MENU.filter((m) => !m.anyOf || m.anyOf.some(can));
  const width = collapsed ? 76 : 248;

  const logout = async () => {
    setLoggingOut(true);
    await call('auth.logout').catch(() => undefined);
    await refresh();
  };

  return (
    <AppShell navbar={{ width, breakpoint: 0 }} header={{ height: 60 }} padding="lg">
      <AppShell.Navbar p="sm" style={{ background: GRAPHITE, borderRight: 'none' }}>
        <AppShell.Section mb="md" px={collapsed ? 0 : 'xs'} pt={4}>
          <Group justify={collapsed ? 'center' : 'space-between'} wrap="nowrap">
            {!collapsed && <Brand dark compact />}
            <Tooltip label={collapsed ? 'Expandir menu' : 'Recolher menu'} position="right">
              <ActionIcon variant="subtle" color="gray.4" onClick={() => setCollapsed(!collapsed)} aria-label="Recolher ou expandir menu">
                {collapsed ? <IconLayoutSidebarLeftExpand size={20} /> : <IconLayoutSidebarLeftCollapse size={20} />}
              </ActionIcon>
            </Tooltip>
          </Group>
        </AppShell.Section>
        <AppShell.Section grow component={ScrollArea}>
          <Stack gap={4}>
            {items.map((m) => {
              const active = m.to === '/' ? location.pathname === '/' : location.pathname.startsWith(m.to);
              const link = (
                <NavLink
                  key={m.to}
                  className="enova-nav-link"
                  active={active}
                  label={collapsed ? undefined : m.label}
                  leftSection={<m.icon size={20} stroke={1.6} />}
                  onClick={() => navigate(m.to)}
                  aria-label={m.label}
                  variant="subtle"
                  color="enova"
                />
              );
              return collapsed ? (
                <Tooltip key={m.to} label={m.label} position="right">
                  <div>{link}</div>
                </Tooltip>
              ) : (
                link
              );
            })}
          </Stack>
        </AppShell.Section>
      </AppShell.Navbar>

      <AppShell.Header px="lg">
        <Group h="100%" justify="flex-end">
          <Menu position="bottom-end" width={220}>
            <Menu.Target>
              <UnstyledButton>
                <Group gap="xs">
                  <Avatar color="enova" radius="xl" size={34}>
                    {session?.user.name.slice(0, 1).toUpperCase()}
                  </Avatar>
                  <div>
                    <Text size="sm" fw={600} lh={1.2}>
                      {session?.user.name}
                    </Text>
                    <Text size="xs" c="dimmed" lh={1.2}>
                      {session?.user.role === 'admin' ? 'Administrador' : 'Funcionário'}
                    </Text>
                  </div>
                  <IconChevronDown size={16} />
                </Group>
              </UnstyledButton>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item leftSection={<IconKey size={16} />} onClick={pwd.open}>
                Alterar minha senha
              </Menu.Item>
              <Menu.Divider />
              <Menu.Item color="red" leftSection={<IconLogout size={16} />} onClick={logout} disabled={loggingOut}>
                Sair
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
        </Group>
      </AppShell.Header>

      <AppShell.Main>
        <UpdateBanner />
        <Routes>
          <Route path="/" element={<HomePage />} />
          {can('clientes.visualizar') && <Route path="/clientes" element={<CustomersPage />} />}
          {can('clientes.visualizar') && <Route path="/clientes/:id" element={<CustomerDetailPage />} />}
          {can('equipamentos.visualizar') && <Route path="/equipamentos" element={<EquipmentPage />} />}
          {can('equipamentos.visualizar') && <Route path="/equipamentos/:id" element={<EquipmentDetailPage />} />}
          {can('os.visualizar') && <Route path="/os" element={<OrdersPage />} />}
          {can('os.cadastrar') && <Route path="/os/nova" element={<NewOrderPage />} />}
          {can('os.visualizar') && <Route path="/os/:id" element={<OrderDetailPage />} />}
          {can('servicos.visualizar') && <Route path="/servicos" element={<ServicesPage />} />}
          {can('produtos.visualizar') && <Route path="/produtos" element={<ProductsPage />} />}
          {can('estoque.visualizar') && <Route path="/estoque" element={<StockPage />} />}
          {can('financeiro.visualizar') && <Route path="/financeiro" element={<FinancePage />} />}
          {can('laudos.visualizar') && <Route path="/laudos" element={<TechReportsPage />} />}
          {can('laudos.visualizar') && <Route path="/laudos/:id" element={<TechReportPage />} />}
          {can('garantias.visualizar') && <Route path="/garantias" element={<WarrantiesPage />} />}
          {can('caixa.visualizar') && <Route path="/caixa" element={<CashPage />} />}
          {(can('relatorios.operacionais') || can('relatorios.financeiros')) && <Route path="/relatorios" element={<ReportsPage />} />}
          {can('caixa.visualizar') && <Route path="/caixa/:id" element={<CashSessionPage />} />}
          {can('usuarios.visualizar') && <Route path="/usuarios" element={<UsersPage />} />}
          <Route path="/configuracoes/*" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AppShell.Main>

      <Modal opened={pwdOpen} onClose={pwd.close} title="Alterar minha senha" centered>
        <ChangePasswordForm onDone={pwd.close} />
      </Modal>
    </AppShell>
  );
}
