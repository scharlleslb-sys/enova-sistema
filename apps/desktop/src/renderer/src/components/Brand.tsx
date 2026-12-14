import { Group, Stack, Text, Title } from '@mantine/core';
import { useSession } from '../lib/session';

/**
 * Marca exibida no menu e nas telas de acesso.
 * Usa a logo original cadastrada em Configurações > Dados da Empresa; sem logo, mostra o nome em texto.
 * A logo nunca é recriada nem distorcida: só é reduzida mantendo a proporção.
 */
export function Brand({ dark = false, compact = false }: { dark?: boolean; compact?: boolean }) {
  const { status } = useSession();
  const logo = status?.branding.logoDataUrl;

  if (logo) {
    return (
      <Stack gap={6} align={compact ? 'flex-start' : 'center'}>
        <span className="enova-logo-chip">
          <img src={logo} alt={status?.branding.companyName ?? 'Logo'} style={{ maxHeight: compact ? 34 : 64, maxWidth: compact ? 150 : 260 }} />
        </span>
        {!compact && (
          <Text size="sm" c={dark ? 'gray.4' : 'dimmed'}>
            Sistema de Gestão de Assistência Técnica
          </Text>
        )}
      </Stack>
    );
  }

  return (
    <Stack gap={0} align={compact ? 'flex-start' : 'center'}>
      <Group gap={6}>
        <Title order={compact ? 3 : 1} c={dark ? 'white' : 'dark.8'} style={{ letterSpacing: 1 }}>
          ENOVA
        </Title>
      </Group>
      {!compact && (
        <Text size="sm" c={dark ? 'gray.4' : 'dimmed'}>
          Sistema de Gestão de Assistência Técnica
        </Text>
      )}
    </Stack>
  );
}
