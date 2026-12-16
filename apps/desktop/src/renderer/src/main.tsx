import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';
import './styles.css';
import { StrictMode, useMemo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { ModalsProvider } from '@mantine/modals';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { buildTheme } from './theme';
import { SessionProvider, useSession } from './lib/session';
import { App } from './App';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: 10_000 } },
});

/** Aplica a cor da marca cadastrada em Dados da Empresa a todo o sistema. */
function BrandedUi({ children }: { children: ReactNode }) {
  const { status } = useSession();
  const brandColor = status?.branding.brandColor ?? null;
  const theme = useMemo(() => buildTheme(brandColor), [brandColor]);
  return (
    <MantineProvider theme={theme} defaultColorScheme="light">
      <ModalsProvider labels={{ confirm: 'Confirmar', cancel: 'Cancelar' }}>
        <Notifications position={window.enovaMobile ? 'top-center' : 'top-right'} />
        {children}
      </ModalsProvider>
    </MantineProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <BrandedUi>
          <App />
        </BrandedUi>
      </SessionProvider>
    </QueryClientProvider>
  </StrictMode>,
);
