import { useEffect, useState } from 'react';
import { Alert, Button, Card, Group, Image, List, NumberInput, Stack, Switch, Text, Title } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconDeviceMobile } from '@tabler/icons-react';
import QRCode from 'qrcode';
import { MOBILE_DEFAULT_PORT } from '@enova/contracts';
import { call } from '../../lib/api';
import { notify } from '../../lib/notify';
import { useSession } from '../../lib/session';

/** Liga o acesso pelo celular no Wi-Fi da loja e mostra o endereço (com QR code) para abrir no celular. */
export function MobileTab() {
  const { session } = useSession();
  const admin = session?.user.role === 'admin';
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ['mobile'], queryFn: () => call('mobile.status'), refetchInterval: 15_000 });
  const [port, setPort] = useState<number | string>(MOBILE_DEFAULT_PORT);
  const [qr, setQr] = useState<string | null>(null);
  useEffect(() => {
    if (status.data) setPort(status.data.port);
  }, [status.data?.port]); // eslint-disable-line react-hooks/exhaustive-deps
  const url = status.data?.urls[0] ?? null;
  useEffect(() => {
    if (!url) return setQr(null);
    void QRCode.toDataURL(url, { margin: 1, width: 220 }).then(setQr);
  }, [url]);

  const save = useMutation({
    mutationFn: (enabled: boolean) => call('mobile.configure', { enabled, port: Number(port) || MOBILE_DEFAULT_PORT }),
    onSuccess: (s) => {
      qc.setQueryData(['mobile'], s);
      if (s.error) notify.warn(s.error);
      else notify.ok(s.enabled ? 'Acesso pelo celular ligado.' : 'Acesso pelo celular desligado.');
    },
    onError: notify.error,
  });
  const s = status.data;
  return (
    <Stack maw={760}>
      <Card withBorder>
        <Group gap="xs" mb="xs">
          <IconDeviceMobile size={22} />
          <Title order={4}>ENOVA no celular</Title>
        </Group>
        <Text size="sm" mb="md">
          O celular abre as OS pelo Wi-Fi da loja: consultar, abrir OS nova e tirar fotos, com o mesmo usuário e senha do ENOVA. Funciona só
          dentro da rede da loja e com o ENOVA aberto neste computador. Nada vai para a internet.
        </Text>
        <Group align="flex-end">
          <Switch
            label="Ligar o acesso pelo celular"
            checked={!!s?.enabled}
            disabled={!admin || save.isPending || !s}
            onChange={(e) => save.mutate(e.currentTarget.checked)}
          />
          <NumberInput label="Porta" value={port} onChange={setPort} min={1024} max={65535} w={120} disabled={!admin} />
          {s?.enabled && Number(port) !== s.port && (
            <Button variant="default" onClick={() => save.mutate(true)} loading={save.isPending}>
              Trocar porta
            </Button>
          )}
        </Group>
        {!admin && (
          <Text size="xs" c="dimmed" mt="xs">
            Só o administrador liga ou desliga.
          </Text>
        )}
      </Card>
      {s?.error && <Alert color="red">{s.error}</Alert>}
      {s?.running && (
        <Card withBorder>
          {s.urls.length ? (
            <Group align="flex-start" wrap="nowrap">
              {qr && <Image src={qr} w={180} h={180} alt="QR code do endereço do ENOVA" />}
              <Stack gap="xs">
                <Text fw={600}>No celular, conectado ao Wi-Fi da loja:</Text>
                <List size="sm" type="ordered" spacing={4}>
                  <List.Item>Aponte a câmera para o QR code ou digite no Chrome:</List.Item>
                </List>
                {s.urls.map((u) => (
                  <Text key={u} ff="monospace" fw={700} size="lg">
                    {u}
                  </Text>
                ))}
                <List size="sm" type="ordered" spacing={4} start={2}>
                  <List.Item>Entre com o seu usuário e senha do ENOVA.</List.Item>
                  <List.Item>No menu do Chrome (⋮), toque em "Adicionar à tela inicial" para ter o ícone do ENOVA.</List.Item>
                </List>
                <Text size="xs" c="dimmed">
                  Se o Windows perguntar se o ENOVA pode usar a rede, marque "Redes privadas" e permita.
                </Text>
              </Stack>
            </Group>
          ) : (
            <Alert color="orange">Este computador não está conectado a uma rede local. Conecte-o ao Wi-Fi ou ao cabo da loja.</Alert>
          )}
        </Card>
      )}
    </Stack>
  );
}
