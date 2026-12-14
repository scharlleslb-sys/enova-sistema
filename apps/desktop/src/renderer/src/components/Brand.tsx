import { Group, Stack, Text, Title } from '@mantine/core';

/**
 * Marca em texto. A logo original da Enova substituirá este bloco quando for cadastrada
 * em Configurações > Dados da Empresa (Etapa 2). Não criamos uma logo nova.
 */
export function Brand({ dark = false, compact = false }: { dark?: boolean; compact?: boolean }) {
  return (
    <Stack gap={0}>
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
