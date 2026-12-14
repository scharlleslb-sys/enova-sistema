import { Loader, Text, Timeline } from '@mantine/core';
import type { HistoryEntryDTO } from '@enova/contracts';
import { formatDateTime } from '../lib/format';

export function HistoryList({ items, loading }: { items: HistoryEntryDTO[] | undefined; loading: boolean }) {
  if (loading) return <Loader size="sm" />;
  if (!items?.length)
    return (
      <Text c="dimmed" size="sm">
        Nenhum registro ainda.
      </Text>
    );
  return (
    <Timeline bulletSize={12} lineWidth={2}>
      {items.map((h) => (
        <Timeline.Item key={h.id} title={<Text size="sm">{h.summary}</Text>}>
          <Text size="xs" c="dimmed">
            {formatDateTime(h.at)}
            {h.userName ? ` · ${h.userName}` : ''}
          </Text>
        </Timeline.Item>
      ))}
    </Timeline>
  );
}
