import { useEffect, useState } from 'react';
import { ActionIcon, Badge, Button, Card, CopyButton, Group, Modal, Stack, Table, Text, TextInput, Tooltip } from '@mantine/core';
import { useMutation } from '@tanstack/react-query';
import { IconCheck, IconCopy, IconExternalLink, IconFileInvoice } from '@tabler/icons-react';
import { formatCep, formatDay, formatDocument, formatMoney, formatPhone, type OsDetailDTO } from '@enova/contracts';
import { call } from '../../lib/api';
import { notify } from '../../lib/notify';
import { useSession } from '../../lib/session';

/** Endereço oficial do Emissor Nacional da NFS-e (login com gov.br ou usuário e senha). */
export const NFSE_EMISSOR_URL = 'https://www.nfse.gov.br/EmissorNacional';

/** Valor em reais sem "R$", do jeito que o Emissor Nacional aceita colar (ex.: 1250,00). */
function plainMoney(cents: number): string {
  return (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Valores líquidos da OS: o desconto geral fica todo nos serviços. */
export function nfseAmounts(d: OsDetailDTO) {
  const q = d.quote;
  const productsCents = Math.max(0, q.productsTotalCents - q.productsGroupDiscountCents);
  const servicesCents = Math.max(0, q.finalCents - productsCents);
  return { servicesCents, productsCents, totalCents: q.finalCents };
}

/** Dados da OS prontos para copiar e colar no Emissor Nacional. */
export function nfseFields(d: OsDetailDTO): { label: string; value: string }[] {
  const c = d.customer;
  const o = d.order;
  const services = d.items.filter((i) => i.kind === 'servico').map((i) => (i.quantity > 1 ? `${i.quantity}x ${i.name}` : i.name));
  const products = d.items.filter((i) => i.kind === 'produto').map((i) => (i.quantity > 1 ? `${i.quantity}x ${i.name}` : i.name));
  const description = [
    `Serviços de assistência técnica em ${o.equipmentLabel} (OS nº ${o.number})`,
    services.length ? `Serviços: ${services.join('; ')}.` : '',
    products.length ? `Peças/produtos: ${products.join('; ')}.` : '',
  ]
    .filter(Boolean)
    .join('\n');
  const address = [c.street, c.number, c.complement, c.district].filter(Boolean).join(', ');
  const rows = [
    { label: 'CPF/CNPJ do tomador', value: c.document ? formatDocument(c.document) : '' },
    { label: 'Nome do tomador', value: c.name },
    { label: 'E-mail', value: c.email ?? '' },
    { label: 'Telefone', value: formatPhone(c.phone ?? c.whatsapp) },
    { label: 'CEP', value: c.cep ? formatCep(c.cep) : '' },
    { label: 'Endereço', value: address },
    { label: 'Cidade / UF', value: [c.city, c.state].filter(Boolean).join(' / ') },
    { label: 'Descrição do serviço', value: description },
    { label: 'Valor dos serviços', value: plainMoney(nfseAmounts(d).servicesCents) },
    { label: 'Valor total da OS', value: plainMoney(d.quote.finalCents) },
  ];
  return rows;
}

export function NfsePanel({ detail, onChange }: { detail: OsDetailDTO; onChange(): void }) {
  const session = useSession();
  const o = detail.order;
  const [open, setOpen] = useState(false);
  return (
    <Card mt="md" withBorder>
      <Group justify="space-between">
        <Group gap="xs">
          <IconFileInvoice size={20} />
          <Text fw={600}>Nota fiscal de serviço (NFS-e)</Text>
          {o.nfseNumber ? (
            <Badge color="green" variant="light">
              Nº {o.nfseNumber} · {formatDay(o.nfseIssuedOn!)}
            </Badge>
          ) : (
            <Badge color="gray" variant="light">
              Não emitida
            </Badge>
          )}
        </Group>
        <Button leftSection={<IconFileInvoice size={16} />} variant={o.nfseNumber ? 'default' : 'filled'} onClick={() => setOpen(true)}>
          {o.nfseNumber ? 'Ver dados da nota' : 'Emitir NFS-e'}
        </Button>
      </Group>
      <Text size="xs" c="dimmed" mt={4}>
        A nota é emitida no Emissor Nacional, com o seu login gov.br. O sistema separa os dados para copiar e guarda o número da nota. O PDF
        e o XML podem ser guardados na aba Anexos.
      </Text>
      {open && <NfseModal detail={detail} editable={session.can('os.editar')} onClose={() => setOpen(false)} onSaved={onChange} />}
    </Card>
  );
}

function NfseModal({ detail, editable, onClose, onSaved }: { detail: OsDetailDTO; editable: boolean; onClose(): void; onSaved(): void }) {
  const o = detail.order;
  const [number, setNumber] = useState(o.nfseNumber ?? '');
  const [issuedOn, setIssuedOn] = useState(o.nfseIssuedOn ?? new Date().toLocaleDateString('sv-SE'));
  useEffect(() => {
    setNumber(o.nfseNumber ?? '');
  }, [o.nfseNumber]);
  const save = useMutation({
    mutationFn: (clear: boolean) =>
      call('orders.setNfse', {
        id: o.id,
        version: o.version,
        number: clear ? null : number.trim() || null,
        issuedOn: clear ? null : issuedOn || null,
      }),
    onSuccess: (saved) => {
      notify.ok(saved.nfseNumber ? `NFS-e nº ${saved.nfseNumber} registrada na OS nº ${saved.number}.` : 'Registro da NFS-e removido.');
      onSaved();
      onClose();
    },
    onError: notify.error,
  });
  const fields = nfseFields(detail);
  const amounts = nfseAmounts(detail);
  return (
    <Modal opened onClose={onClose} title={`NFS-e da OS nº ${o.number}`} size="xl" centered>
      <Stack>
        <Group justify="space-between">
          <Text size="sm">
            1. Abra o Emissor Nacional e entre com o gov.br. 2. Copie cada dado abaixo para a nota. 3. Registre aqui o número da nota
            emitida.
          </Text>
          <Button component="a" href={NFSE_EMISSOR_URL} target="_blank" rightSection={<IconExternalLink size={16} />}>
            Abrir Emissor Nacional
          </Button>
        </Group>
        <Table withTableBorder verticalSpacing={6}>
          <Table.Tbody>
            {fields.map((f) => (
              <Table.Tr key={f.label}>
                <Table.Td w={190}>
                  <Text size="sm" c="dimmed">
                    {f.label}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="sm" style={{ whiteSpace: 'pre-wrap' }} c={f.value ? undefined : 'dimmed'}>
                    {f.value || 'Não informado no cadastro'}
                  </Text>
                </Table.Td>
                <Table.Td w={44}>
                  {f.value && (
                    <CopyButton value={f.value} timeout={1500}>
                      {({ copied, copy }) => (
                        <Tooltip label={copied ? 'Copiado' : 'Copiar'} withArrow>
                          <ActionIcon variant="subtle" color={copied ? 'teal' : 'gray'} onClick={copy} aria-label={`Copiar ${f.label}`}>
                            {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
                          </ActionIcon>
                        </Tooltip>
                      )}
                    </CopyButton>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
        <Text size="xs" c="dimmed">
          Total da OS {formatMoney(amounts.totalCents)}, sendo {formatMoney(amounts.servicesCents)} em serviços e{' '}
          {formatMoney(amounts.productsCents)} em produtos, já com os descontos. Use o valor que vai na nota conforme a orientação do seu
          contador.
        </Text>
        {editable && (
          <Card withBorder padding="sm">
            <Text fw={600} size="sm" mb="xs">
              Nota emitida
            </Text>
            <Group align="flex-end">
              <TextInput label="Número da NFS-e" value={number} onChange={(e) => setNumber(e.currentTarget.value)} maxLength={60} w={220} />
              <TextInput
                label="Data de emissão"
                type="date"
                value={issuedOn}
                onChange={(e) => setIssuedOn(e.currentTarget.value)}
                w={180}
              />
              <Button onClick={() => save.mutate(false)} loading={save.isPending} disabled={!number.trim() || !issuedOn}>
                Registrar nota
              </Button>
              {o.nfseNumber && (
                <Button variant="subtle" color="red" onClick={() => save.mutate(true)} loading={save.isPending}>
                  Remover registro
                </Button>
              )}
            </Group>
          </Card>
        )}
      </Stack>
    </Modal>
  );
}
