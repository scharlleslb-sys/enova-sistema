import { Checkbox, Group, Stack, Table, Text } from '@mantine/core';
import { PERMISSION_CATALOG, type Permission } from '@enova/contracts';

export function PermissionMatrix({ value, onChange }: { value: Permission[]; onChange: (v: Permission[]) => void }) {
  const set = new Set(value);
  const toggle = (p: Permission, on: boolean) => {
    const next = new Set(set);
    if (on) next.add(p);
    else next.delete(p);
    onChange([...next].sort());
  };
  return (
    <Table striped withTableBorder verticalSpacing="xs">
      <Table.Tbody>
        {Object.entries(PERMISSION_CATALOG).map(([mod, def]) => {
          const perms = Object.keys(def.ops).map((op) => `${mod}.${op}` as Permission);
          const all = perms.every((p) => set.has(p));
          const some = perms.some((p) => set.has(p));
          return (
            <Table.Tr key={mod}>
              <Table.Td w={190}>
                <Checkbox
                  label={
                    <Text fw={600} size="sm">
                      {def.label}
                    </Text>
                  }
                  checked={all}
                  indeterminate={some && !all}
                  onChange={(e) => {
                    const on = e.currentTarget.checked;
                    const next = new Set(set);
                    perms.forEach((p) => (on ? next.add(p) : next.delete(p)));
                    onChange([...next].sort());
                  }}
                />
              </Table.Td>
              <Table.Td>
                <Group gap="md">
                  {Object.entries(def.ops).map(([op, label]) => {
                    const p = `${mod}.${op}` as Permission;
                    return (
                      <Checkbox key={p} size="sm" label={label} checked={set.has(p)} onChange={(e) => toggle(p, e.currentTarget.checked)} />
                    );
                  })}
                </Group>
              </Table.Td>
            </Table.Tr>
          );
        })}
      </Table.Tbody>
    </Table>
  );
}

export function PermissionHint() {
  return (
    <Stack gap={2}>
      <Text size="xs" c="dimmed">
        As permissões são conferidas pelo sistema em cada operação, não apenas escondendo botões.
      </Text>
    </Stack>
  );
}
