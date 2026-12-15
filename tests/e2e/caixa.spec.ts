import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
  base = mkdtempSync(join(tmpdir(), 'enova-e2e-caixa-'));
});
test.afterAll(() => rmSync(base, { recursive: true, force: true }));

test('caixa: pagamento com caixa fechado, abertura, lançamentos, fechamento com diferença, relatório e reabertura', async () => {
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

  // OS simples
  await page.getByLabel('Início').first().click();
  await expect(page.getByText('Nenhum caixa aberto.')).toBeVisible();
  await page.getByRole('button', { name: 'Nova OS' }).click();
  await page.getByRole('button', { name: 'Novo cliente' }).click();
  let dlg = page.getByRole('dialog', { name: 'Novo cliente' });
  await dlg.getByLabel(/^Nome completo/).fill('Paula Reis');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await page.getByRole('button', { name: 'Novo equipamento' }).click();
  dlg = page.getByRole('dialog', { name: 'Novo equipamento' });
  await dlg.getByLabel(/^Tipo/).click();
  await page.getByRole('option', { name: 'Notebook', exact: true }).click();
  await dlg.getByRole('textbox', { name: 'Marca', exact: true }).fill('Lenovo');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByLabel(/^Defeito relatado pelo cliente/).fill('Tela quebrada.');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByLabel('Bom: pequenas marcas de uso').check();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByRole('button', { name: 'Abrir OS' }).click();
  await expect(page.getByRole('heading', { name: 'OS nº 1' })).toBeVisible();
  const osUrl = page.url();

  // Pagamento com o caixa fechado: avisa e fica pendente
  await page.getByRole('tab', { name: /^Pagamentos/ }).click();
  await page.getByRole('button', { name: 'Registrar pagamento' }).click();
  dlg = page.getByRole('dialog', { name: 'Registrar pagamento' });
  await expect(dlg.getByText('O pagamento fica registrado normalmente e entra no caixa quando ele for aberto.')).toBeVisible();
  await dlg.getByLabel(/^Valor/).fill('80');
  await dlg.getByLabel(/^Forma de pagamento/).click();
  await page.getByRole('option', { name: 'Dinheiro' }).click();
  await dlg.getByRole('button', { name: 'Registrar', exact: true }).click();
  await dlg.getByRole('button', { name: 'Confirmar com crédito' }).click();
  await page.getByRole('dialog', { name: 'Gerar recibo?' }).getByRole('button', { name: 'Agora não' }).click();

  // Abertura do caixa: o pagamento pendente entra sozinho
  await page.getByLabel('Caixa').first().click();
  await expect(page.getByText('1 pagamento(s) recebido(s) com o caixa fechado')).toBeVisible();
  await page.getByLabel('Dinheiro na gaveta (valor inicial)').fill('50');
  await page.getByRole('button', { name: 'Abrir caixa' }).click();
  await expect(page.getByText('Caixa nº 1 aberto.')).toBeVisible();
  const movs = page.getByRole('table', { name: 'Movimentações do caixa' });
  await expect(movs.getByText('recebido com o caixa fechado')).toBeVisible();
  await expect(movs.getByText('OS nº 1')).toBeVisible();

  // Pagamento por PIX com o caixa aberto entra sozinho
  await page.goto(osUrl);
  await page.getByRole('tab', { name: /^Pagamentos/ }).click();
  await page.getByRole('button', { name: 'Registrar pagamento' }).click();
  dlg = page.getByRole('dialog', { name: 'Registrar pagamento' });
  await expect(dlg.getByText('Não há caixa aberto')).toBeHidden();
  await dlg.getByLabel(/^Valor/).fill('120');
  await dlg.getByLabel(/^Forma de pagamento/).click();
  await page.getByRole('option', { name: 'PIX' }).click();
  await dlg.getByRole('button', { name: 'Registrar', exact: true }).click();
  await dlg.getByRole('button', { name: 'Confirmar com crédito' }).click();
  await page.getByRole('dialog', { name: 'Gerar recibo?' }).getByRole('button', { name: 'Agora não' }).click();
  await page.getByLabel('Caixa').first().click();

  // Lançamentos manuais
  await page.getByRole('button', { name: 'Suprimento' }).click();
  dlg = page.getByRole('dialog', { name: 'Suprimento' });
  await dlg.getByLabel(/^Valor/).fill('20');
  await dlg.getByRole('button', { name: 'Lançar' }).click();
  await expect(page.getByText('Lançado: suprimento de R$ 20,00.')).toBeVisible();

  await page.getByRole('button', { name: 'Entrada', exact: true }).click();
  dlg = page.getByRole('dialog', { name: 'Entrada avulsa' });
  await dlg.getByLabel(/^Valor/).fill('35');
  await dlg.getByLabel(/^Descrição/).fill('Venda de mouse');
  await dlg.getByRole('button', { name: 'Lançar' }).click();
  await expect(page.getByText('Lançado: entrada avulsa de R$ 35,00.')).toBeVisible();

  await page.getByRole('button', { name: 'Saída', exact: true }).click();
  dlg = page.getByRole('dialog', { name: 'Saída do caixa' });
  await dlg.getByLabel(/^Valor/).fill('15');
  await dlg.getByLabel(/^Tipo da saída/).click();
  await page.getByRole('option', { name: 'Despesa' }).click();
  await dlg.getByLabel(/^Descrição/).fill('Lanche');
  await dlg.getByLabel('Referente a qual OS').first().click();
  await page.getByRole('option', { name: /^OS nº 1 · / }).click();
  await page.screenshot({ path: 'test-results/62-saida-os.png' });
  await dlg.getByRole('button', { name: 'Lançar' }).click();
  await expect(page.getByText('Lançado: saída do caixa de R$ 15,00.')).toBeVisible();

  await page.getByRole('button', { name: 'Sangria' }).click();
  dlg = page.getByRole('dialog', { name: 'Sangria' });
  await dlg.getByLabel(/^Valor/).fill('100');
  await dlg.getByLabel('Descrição').fill('Depósito no banco');
  await dlg.getByRole('button', { name: 'Lançar' }).click();
  await expect(page.getByText('Lançado: sangria de R$ 100,00.')).toBeVisible();

  // Cancelar a entrada avulsa (fica no histórico, riscada)
  await page.getByRole('button', { name: 'Cancelar Entrada avulsa de R$ 35,00' }).click();
  dlg = page.getByRole('dialog', { name: 'Cancelar lançamento' });
  await dlg.getByLabel(/^Motivo do cancelamento/).fill('Venda desfeita');
  await dlg.getByRole('button', { name: 'Cancelar lançamento' }).click();
  await expect(page.getByText('Lançamento cancelado.')).toBeVisible();
  await expect(movs.getByText(/Cancelado por Scharlles Teste: Venda desfeita/)).toBeVisible();

  // Dinheiro esperado = 50 + 80 + 20 − 15 − 100 = 35; PIX 120 fora da gaveta
  await expect(page.getByText('R$ 35,00').first()).toBeVisible();
  const saldo = page.getByLabel('Saldo atual do caixa');
  await expect(saldo.getByText('R$ 155,00')).toBeVisible();
  await expect(saldo.getByText('Inicial R$ 50,00 + entradas R$ 220,00 − saídas R$ 115,00')).toBeVisible();
  await page.getByRole('heading', { name: 'Caixa', exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/70-caixa-saldo.png' });
  await expect(
    page.getByLabel('Previsão de entrada').getByText('Saldo a receber das OS com orçamento aprovado', { exact: false }),
  ).toBeVisible();
  const kinds = page.getByRole('table', { name: 'Totais por forma de pagamento' });
  await expect(kinds.getByRole('row', { name: /PIX R\$ 120,00 R\$ 0,00 R\$ 120,00/ })).toBeVisible();
  await page.screenshot({ path: 'test-results/71-caixa-aberto.png' });

  // Fechamento com diferença exige justificativa e gera o relatório
  await page.getByRole('button', { name: 'Fechar caixa' }).click();
  dlg = page.getByRole('dialog', { name: 'Fechar caixa nº 1' });
  await expect(dlg.getByLabel('Dinheiro esperado')).toHaveText('R$ 35,00');
  await dlg.getByLabel(/^Dinheiro contado na gaveta/).fill('30');
  await expect(dlg.getByText('Faltando R$ 5,00. Escreva a justificativa.')).toBeVisible();
  await expect(dlg.getByRole('button', { name: 'Fechar caixa' })).toBeDisabled();
  await dlg.getByLabel(/^Justificativa/).fill('Troco errado');
  await page.screenshot({ path: 'test-results/72-caixa-fechamento.png' });
  await dlg.getByRole('button', { name: 'Fechar caixa' }).click();
  await expect(page.getByText('Caixa nº 1 fechado.')).toBeVisible();
  await expect(page.getByText('Relatório do caixa gerado e guardado na pasta Caixa.')).toBeVisible();
  const opened = await app.evaluate(() => (globalThis as Record<string, unknown>).__opened as string[]);
  const pdf = opened.find((f) => f.includes('Caixa'))!;
  expect(existsSync(pdf)).toBe(true);
  copyFileSync(pdf, 'test-results/73-relatorio-caixa.pdf');
  await expect(page.getByText('Caixa fechado', { exact: true })).toBeVisible();

  // Histórico e reabertura (administrador)
  await page.getByRole('tab', { name: 'Histórico de caixas' }).click();
  await page.getByRole('table', { name: 'Histórico de caixas' }).getByRole('cell', { name: '1', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Caixa nº 1' })).toBeVisible();
  await expect(page.getByText('Justificativa: Troco errado')).toBeVisible();
  await page.getByRole('button', { name: 'Reabrir caixa' }).click();
  dlg = page.getByRole('dialog', { name: 'Reabrir caixa nº 1' });
  await dlg.getByLabel(/^Motivo da reabertura/).fill('Achei os R$ 5,00');
  await dlg.getByRole('button', { name: 'Reabrir caixa' }).click();
  await expect(page.getByText('Caixa nº 1 reaberto.')).toBeVisible();
  await expect(page.getByText(/Reaberto 1 vez\(es\)/)).toBeVisible();

  // Painel inicial mostra o caixa
  await page.getByLabel('Início').first().click();
  await expect(page.getByText('Nº 1 aberto')).toBeVisible();

  await app.close();
});
