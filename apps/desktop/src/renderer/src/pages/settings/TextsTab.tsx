import { useEffect, useState } from 'react';
import { Badge, Button, Card, Code, Group, Stack, Text, Textarea, Title } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SYSTEM_TEXT_KEYS, SYSTEM_TEXTS, type SystemTextKey } from '@enova/contracts';
import { call } from '../../lib/api';
import { notify } from '../../lib/notify';
import { useSession } from '../../lib/session';
import { RichTextField, toEditorHtml } from '../../components/RichTextField';

/** Configurações › Textos padrão: textos fixos de documentos e mensagens, editados pelo próprio usuário. */
export function TextsTab() {
  const { can } = useSession();
  const editable = can('configuracoes.editar');
  const data = useQuery({ queryKey: ['texts'], queryFn: () => call('texts.get') });
  if (!data.data) return <Text c="dimmed">Carregando...</Text>;
  const groups = ['Documentos', 'Mensagens de WhatsApp'] as const;
  return (
    <Stack>
      <Text size="sm" c="dimmed">
        Estes textos saem nos PDFs e nas mensagens prontas de WhatsApp. Mudou aqui, vale para os próximos documentos e mensagens. Os PDFs já
        emitidos não mudam.
      </Text>
      {groups.map((g) => (
        <Stack key={g} gap="sm">
          <Title order={4}>{g}</Title>
          {SYSTEM_TEXT_KEYS.filter((k) => SYSTEM_TEXTS[k].group === g).map((k) => (
            <TextCard key={k} k={k} value={data.data.values[k]} custom={data.data.custom.includes(k)} editable={editable} />
          ))}
        </Stack>
      ))}
    </Stack>
  );
}

function TextCard({ k, value, custom, editable }: { k: SystemTextKey; value: string; custom: boolean; editable: boolean }) {
  const def = SYSTEM_TEXTS[k];
  const qc = useQueryClient();
  const initial = def.rich ? toEditorHtml(value) : value;
  const [text, setText] = useState(initial);
  const [resetKey, setResetKey] = useState(0);
  useEffect(() => setText(initial), [initial]);
  const save = useMutation({
    mutationFn: (v: string | null) => call('texts.set', { key: k, value: v }),
    onSuccess: (r, v) => {
      qc.setQueryData(['texts'], r);
      setResetKey((n) => n + 1);
      notify.ok(v === null ? 'Texto original restaurado.' : 'Texto salvo.');
    },
    onError: notify.error,
  });
  const placeholders = 'placeholders' in def ? def.placeholders : undefined;
  return (
    <Card withBorder>
      <Stack gap="xs">
        <Group justify="space-between">
          <Text fw={600}>{def.label}</Text>
          {custom ? (
            <Badge variant="light">Personalizado</Badge>
          ) : (
            <Badge variant="light" color="gray">
              Original
            </Badge>
          )}
        </Group>
        {def.rich ? (
          <RichTextField
            label={def.label}
            description={def.help}
            value={text}
            onChange={setText}
            readOnly={!editable}
            resetKey={`${resetKey}-${initial}`}
          />
        ) : (
          <Textarea
            aria-label={def.label}
            description={def.help}
            autosize
            minRows={3}
            maxLength={k === 'termoGarantia' ? 4000 : 20000}
            readOnly={!editable}
            value={text}
            onChange={(e) => setText(e.currentTarget.value)}
          />
        )}
        {placeholders && (
          <Text size="xs" c="dimmed">
            Marcadores que o sistema troca pelos dados:{' '}
            {placeholders.map((p) => (
              <Code key={p} mr={4}>
                {p}
              </Code>
            ))}
          </Text>
        )}
        {editable && (
          <Group justify="flex-end">
            {custom && (
              <Button variant="default" size="xs" onClick={() => save.mutate(null)} loading={save.isPending}>
                Voltar ao texto original
              </Button>
            )}
            <Button size="xs" onClick={() => save.mutate(text || null)} disabled={text === initial} loading={save.isPending}>
              Salvar
            </Button>
          </Group>
        )}
      </Stack>
    </Card>
  );
}
