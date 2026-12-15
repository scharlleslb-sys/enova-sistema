import { useEffect, useState } from 'react';
import { Alert, Button, Group, Modal, Select, Stack, Text, Textarea } from '@mantine/core';
import { IconBrandWhatsapp, IconPaperclip } from '@tabler/icons-react';
import { notify } from '../lib/notify';
import { formatPhone } from '@enova/contracts';

/** Número no formato do WhatsApp (55 + DDD + número). Devolve null se não der para usar. */
export function whatsappNumber(phone: string | null | undefined): string | null {
  const d = (phone ?? '').replace(/\D/g, '');
  if (d.length === 10 || d.length === 11) return `55${d}`;
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) return d;
  return null;
}

export interface WhatsAppTemplate {
  key: string;
  label: string;
  text: string;
  /** Gera um PDF e mostra o arquivo selecionado na pasta, para arrastar para a conversa. */
  attach?: () => Promise<unknown>;
  /** Ex.: "o PDF do laudo". */
  attachLabel?: string;
}

/**
 * Botão "WhatsApp": abre uma janela com a mensagem pronta para revisar e, ao confirmar,
 * abre o WhatsApp (aplicativo ou WhatsApp Web) com a conversa do cliente e o texto já escrito.
 * Nada é enviado sozinho: quem aperta "enviar" no WhatsApp é você.
 */
export function WhatsAppButton({
  phone,
  customerName,
  templates = [],
  initialTemplate,
  size,
}: {
  phone: string | null | undefined;
  customerName: string;
  templates?: WhatsAppTemplate[];
  initialTemplate?: string;
  size?: 'xs' | 'sm';
}) {
  const number = whatsappNumber(phone);
  const [opened, setOpened] = useState(false);
  const all = [...templates, { key: 'livre', label: 'Mensagem livre', text: `Olá, ${customerName.split(' ')[0]}! ` }];
  const [tpl, setTpl] = useState(initialTemplate ?? all[0]!.key);
  const [text, setText] = useState('');
  useEffect(() => {
    if (opened) setText(all.find((t) => t.key === tpl)?.text ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened, tpl]);

  const current = all.find((t) => t.key === tpl);
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setBusy(true);
    try {
      if (current?.attach) await current.attach();
      window.open(`https://wa.me/${number}?text=${encodeURIComponent(text.trim())}`, '_blank');
      setOpened(false);
    } catch (e) {
      notify.error(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        variant="light"
        color="green"
        size={size}
        leftSection={<IconBrandWhatsapp size={16} />}
        onClick={() => {
          setTpl(initialTemplate ?? all[0]!.key);
          setOpened(true);
        }}
        disabled={!number}
        title={number ? undefined : 'Cadastre o WhatsApp ou o telefone do cliente'}
      >
        WhatsApp
      </Button>
      <Modal opened={opened} onClose={() => setOpened(false)} title={`WhatsApp para ${customerName}`} centered size="lg">
        <Stack>
          <Text size="sm" c="dimmed">
            Número: {number ? formatPhone(number.slice(2)) : '—'}. O WhatsApp abre com a mensagem escrita; confira e aperte enviar.
          </Text>
          {all.length > 1 && (
            <Select
              label="Mensagem"
              data={all.map((t) => ({ value: t.key, label: t.label }))}
              value={tpl}
              onChange={(v) => v && setTpl(v)}
              allowDeselect={false}
            />
          )}
          {current?.attach && (
            <Alert color="green" variant="light" icon={<IconPaperclip size={16} />}>
              Ao abrir, o sistema gera {current.attachLabel ?? 'o PDF'} e mostra o arquivo selecionado na pasta. Arraste o arquivo para a
              conversa do WhatsApp (ou use o clipe de anexar) antes de enviar.
            </Alert>
          )}
          <Textarea
            label="Texto"
            autosize
            minRows={5}
            maxRows={14}
            value={text}
            onChange={(e) => setText(e.currentTarget.value)}
            data-autofocus
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setOpened(false)}>
              Voltar
            </Button>
            <Button
              color="green"
              leftSection={<IconBrandWhatsapp size={16} />}
              onClick={() => void open()}
              loading={busy}
              disabled={!text.trim()}
            >
              Abrir no WhatsApp
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
