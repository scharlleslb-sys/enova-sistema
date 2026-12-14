import { Card, Center, Stack } from '@mantine/core';
import type { ReactNode } from 'react';
import { Brand } from './Brand';

export function AuthLayout({ children, width = 420 }: { children: ReactNode; width?: number }) {
  return (
    <Center className="enova-auth-bg" p="md">
      <Stack gap="lg" w={width}>
        <Center>
          <Brand dark />
        </Center>
        <Card shadow="md" padding="xl">
          {children}
        </Card>
      </Stack>
    </Center>
  );
}
