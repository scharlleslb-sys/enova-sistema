import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makePng } from './helpers';

const appDir = join(import.meta.dirname, '..', '..', 'apps', 'desktop');
let base: string;

async function launch(): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    args: [appDir, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])],
    env: {
      ...process.env,
      ENOVA_DATA_DIR: join(base, 'dados'),
      ENOVA_USER_DATA: join(base, 'perfil'),
      ELECTRON_RENDERER_URL: '',
    },
  });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return { app, page };
}

const tb = (scope: Page | ReturnType<Page['getByRole']>, name: string) => scope.getByRole('textbox', { name, exact: true });

async function stubDialogs(app: ElectronApplication, files: string[]) {
  await app.evaluate(({ dialog, shell }, paths) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: paths,
    })) as typeof dialog.showOpenDialog;
    const g = globalThis as Record<string, unknown>;
    g.__opened ??= [];
    shell.openPath = (async (f: string) => {
      (g.__opened as string[]).push(f);
      return '';
    }) as typeof shell.openPath;
  }, files);
}

test.beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'enova-e2e-pagamentos-'));
});
test.afterAll(() => rmSync(base, { recursive: true, force: true }));

test('orçamento com desconto e aprovação, pagamentos parciais, crédito, estorno e comprovante', async () => {
  const { app, page } = await launch();
  await stubDialogs(app, []);

  await page.getByLabel('Nome completo').fill('Scharlles Teste');
  await page.getByLabel('Usuário de acesso').fill('admin');
  await page.getByLabel(/^Senha/).fill('1234');
  await page.getByLabel('Confirmar senha').fill('1234');
  await page.getByRole('button', { name: 'Cadastrar administrador' }).click();
  await expect(page.getByRole('heading', { name: 'Olá, Scharlles' })).toBeVisible();
  await page.getByLabel('Configurações').first().click();
  await page.getByLabel('Razão social').fill('Enova Informática LTDA');
  await page.getByRole('button', { name: 'Salvar dados da empresa' }).click();
  await expect(page.getByText('Dados da empresa salvos.')).toBeVisible();

  // Formas de pagamento: padrão + uma cadastrada
  await page.getByRole('tab', { name: 'Formas de pagamento' }).click();
  await expect(page.getByRole('cell', { name: 'PIX padrão' })).toBeVisible();
  await page.getByLabel('Nova forma de pagamento').fill('Crediário da loja');
  await page.getByRole('button', { name: 'Adicionar' }).click();
  await expect(page.getByText('Forma de pagamento cadastrada.')).toBeVisible();

  // OS
  await page.getByLabel('Início').first().click();
  await page.getByRole('button', { name: 'Nova OS' }).click();
  await page.getByRole('button', { name: 'Novo cliente' }).click();
  let dlg = page.getByRole('dialog', { name: 'Novo cliente' });
  await dlg.getByLabel(/^Nome completo/).fill('Carlos Lima');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await page.getByRole('button', { name: 'Novo equipamento' }).click();
  dlg = page.getByRole('dialog', { name: 'Novo equipamento' });
  await dlg.getByLabel(/^Tipo/).click();
  await page.getByRole('option', { name: 'PC Gamer' }).click();
  await dlg.getByRole('textbox', { name: 'Marca', exact: true }).fill('Montado');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByLabel(/^Defeito relatado pelo cliente/).fill('Desliga sozinho.');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByLabel('Bom: pequenas marcas de uso').check();
  await page.getByLabel('Bateria interna').check();
  await page.getByLabel('Sem bateria').check();
  await expect(page.getByLabel('Bateria interna')).not.toBeChecked();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByRole('button', { name: 'Abrir OS' }).click();
  await expect(page.getByRole('heading', { name: 'OS nº 1' })).toBeVisible();

  // Orçamento: serviço cadastrado ali mesmo, desconto geral de 10%, aprovação
  await page.getByRole('tab', { name: /^Orçamento/ }).click();
  await page.getByRole('button', { name: 'Adicionar serviço' }).click();
  dlg = page.getByRole('dialog', { name: 'Adicionar serviço' });
  await dlg.getByRole('button', { name: 'Novo serviço' }).click();
  const nested = page.getByRole('dialog', { name: 'Novo serviço' });
  await nested.getByLabel(/^Nome do serviço/).fill('Reparo de placa');
  await nested.getByLabel(/^Preço padrão/).fill('300');
  await nested.getByRole('button', { name: 'Salvar' }).click();
  await expect(dlg.getByLabel(/^Valor unitário/)).toHaveValue('R$ 300,00');
  await dlg.getByRole('button', { name: 'Adicionar' }).click();
  await expect(page.getByLabel('Total da OS')).toHaveText('R$ 300,00');

  await page.getByRole('button', { name: 'Descontos' }).click();
  dlg = page.getByRole('dialog', { name: 'Descontos do orçamento' });
  await dlg.getByRole('radiogroup', { name: 'Tipo: Desconto geral' }).getByText('%').click();
  await dlg.getByRole('textbox', { name: 'Desconto geral', exact: true }).fill('10');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByLabel('Total da OS')).toHaveText('R$ 270,00');
  await expect(page.getByText('Desconto geral (10%)')).toBeVisible();

  await page.getByRole('button', { name: 'Registrar aprovação' }).click();
  dlg = page.getByRole('dialog', { name: 'Registrar aprovação do orçamento' });
  await dlg.getByLabel('Como').click();
  await page.getByRole('option', { name: 'WhatsApp' }).click();
  await dlg.getByRole('button', { name: 'Registrar aprovação' }).click();
  await expect(page.getByText('Aprovação do orçamento registrada.')).toBeVisible();
  await expect(page.getByText(/Aprovado por Carlos Lima \(WhatsApp\)/)).toBeVisible();
  await page.screenshot({ path: 'test-results/61-orcamento.png' });

  // Pagamentos
  await page.getByRole('tab', { name: /^Pagamentos/ }).click();
  await page.getByRole('button', { name: 'Registrar pagamento' }).click();
  dlg = page.getByRole('dialog', { name: 'Registrar pagamento' });
  await expect(dlg.getByLabel(/^Valor/)).toHaveValue('R$ 270,00');
  await dlg.getByLabel(/^Valor/).fill('100');
  await dlg.getByLabel(/^Forma de pagamento/).click();
  await page.getByRole('option', { name: 'Dinheiro' }).click();
  await dlg.getByLabel('Observação').fill('sinal');
  await dlg.getByRole('button', { name: 'Registrar', exact: true }).click();
  // Ao registrar, pergunta se gera o recibo daquele valor.
  dlg = page.getByRole('dialog', { name: 'Gerar recibo?' });
  await expect(dlg.getByText(/Pagamento de R\$ 100,00 \(Dinheiro\) registrado com o nº 1/)).toBeVisible();
  await dlg.getByRole('button', { name: 'Gerar recibo' }).click();
  await expect(page.getByText('Comprovante gerado.')).toBeVisible();
  await expect(dlg).toBeHidden();
  await expect(page.getByText('Parcial · falta R$ 170,00')).toBeVisible();

  await page.getByRole('button', { name: 'Registrar pagamento' }).click();
  dlg = page.getByRole('dialog', { name: 'Registrar pagamento' });
  await dlg.getByLabel(/^Valor/).fill('200');
  await dlg.getByLabel(/^Forma de pagamento/).click();
  await page.getByRole('option', { name: 'PIX' }).click();
  await dlg.getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect(dlg.getByText(/passa do saldo de R\$ 170,00 em R\$ 30,00/)).toBeVisible();
  await dlg.getByRole('button', { name: 'Confirmar com crédito' }).click();
  await page.getByRole('dialog', { name: 'Gerar recibo?' }).getByRole('button', { name: 'Agora não' }).click();
  await expect(page.getByText('O cliente pagou R$ 30,00 a mais que o total')).toBeVisible();
  await expect(page.getByText('Pago', { exact: true }).first()).toBeVisible();
  await page.screenshot({ path: 'test-results/62-pagamentos.png' });

  // Estorno com justificativa
  await page.getByRole('button', { name: 'Estornar pagamento nº 2' }).click();
  dlg = page.getByRole('dialog', { name: 'Estornar pagamento nº 2' });
  await expect(dlg.getByRole('button', { name: 'Estornar' })).toBeDisabled();
  await dlg.getByLabel(/^Justificativa do estorno/).fill('PIX caiu em conta errada');
  await dlg.getByRole('button', { name: 'Estornar' }).click();
  await expect(page.getByText('Pagamento estornado.')).toBeVisible();
  await expect(page.getByText('Parcial · falta R$ 170,00')).toBeVisible();

  // Comprovante
  await page.getByRole('button', { name: 'Comprovante nº 2' }).click();
  await expect(page.getByText('Comprovante gerado.').first()).toBeVisible();
  const opened = await app.evaluate(() => (globalThis as Record<string, unknown>).__opened as string[]);
  const pdf = opened.find((f) => f.includes('Comprovantes'))!;
  expect(existsSync(pdf)).toBe(true);
  copyFileSync(pdf, 'test-results/63-comprovante.pdf');

  // NFS-e: dados para copiar e registro da nota emitida no Emissor Nacional
  await page.getByRole('button', { name: 'Emitir NFS-e' }).click();
  const nf = page.getByRole('dialog', { name: /NFS-e da OS/ });
  await expect(nf.getByText('Carlos Lima')).toBeVisible();
  await expect(nf.getByRole('link', { name: 'Abrir Emissor Nacional' })).toHaveAttribute('href', 'https://www.nfse.gov.br/EmissorNacional');
  await expect(nf.getByText('270,00', { exact: true })).toHaveCount(2);
  await page.screenshot({ path: 'test-results/64-nfse.png' });
  await nf.getByLabel('Número da NFS-e').fill('4567');
  await nf.getByRole('button', { name: 'Registrar nota' }).click();
  await expect(page.getByText(/NFS-e nº 4567 registrada/)).toBeVisible();
  await expect(page.getByText(/^Nº 4567 · /)).toBeVisible();

  // Histórico
  await page.getByRole('tab', { name: /Histórico/ }).click();
  await expect(page.getByText(/^Registrou a NFS-e nº 4567/)).toBeVisible();
  await expect(page.getByText(/^Recebeu R\$ 100,00 em dinheiro \(comprovante nº 1\)/)).toBeVisible();
  await expect(page.getByText(/^Estornou R\$ 200,00 em pix .*Justificativa: PIX caiu em conta errada/)).toBeVisible();
  await expect(page.getByText(/^Orçamento aprovado por Carlos Lima \(whatsapp\), total R\$ 270,00/)).toBeVisible();

  await app.close();
});
