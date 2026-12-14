import { Stack, Text } from '@mantine/core';
import { useSession } from '../lib/session';
import defaultLogo from '../assets/logo-horizontal.png';

/**
 * Marca exibida no menu e nas telas de acesso.
 * Usa a logo cadastrada em Configurações > Dados da Empresa; sem cadastro, usa a logo oficial
 * da Enova que acompanha o programa (docs/marca). Nunca é recriada nem distorcida.
 */
export function Brand({ dark = false, compact = false }: { dark?: boolean; compact?: boolean }) {
  const { status } = useSession();
  const logo = status?.branding.logoDataUrl ?? defaultLogo;

  return (
    <Stack gap={6} align={compact ? 'flex-start' : 'center'}>
      <span className="enova-logo-chip">
        <img
          src={logo}
          alt={status?.branding.companyName ?? 'Enova Informática'}
          style={{ maxHeight: compact ? 34 : 72, maxWidth: compact ? 150 : 300 }}
        />
      </span>
      {!compact && (
        <Text size="sm" c={dark ? 'gray.4' : 'dimmed'}>
          Sistema de Gestão de Assistência Técnica
        </Text>
      )}
    </Stack>
  );
}
