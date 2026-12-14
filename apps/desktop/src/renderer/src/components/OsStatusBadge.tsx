import { Badge, type BadgeProps } from '@mantine/core';
import { OS_STATUS_BY_KEY, type OsStatusKey } from '@enova/contracts';

/** Status da OS sempre com o nome junto da cor oficial (configuração única em @enova/contracts). */
export function OsStatusBadge({ status, ...props }: { status: OsStatusKey } & BadgeProps) {
  const s = OS_STATUS_BY_KEY[status];
  return (
    <Badge color={s.color} variant="filled" radius="sm" style={{ textTransform: 'none' }} {...props}>
      {s.label}
    </Badge>
  );
}
