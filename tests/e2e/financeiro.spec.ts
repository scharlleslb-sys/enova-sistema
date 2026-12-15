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
  base = mkdtempSync(join(tmpdir(), 'enova-e2e-financeiro-'));
});
test.afterAll(() => rmSync(base, { recursive: true, force: true }));

const ontem = () => {
  const d = new Date(Date.now() - 3 * 3_600_000 - 86_400_000);
  return d.toISOString().slice(0, 10);
};

test('financeiro: taxa do cartão, compra a prazo, conta vencida no painel, pagamento fora do caixa e resumo do período', async () => {
  const { app, page } = await launch();
  await stubDialogs(app, []);

  await page.getByLabel('Nome completo').fill('Scharlles Teste');
  await page.getByLabel('Usuário de acesso').fill('admin');
  await page.getByLabel(/^Senha/).fill('1234');
  await page.getByLabel('Confirmar senha').fill('1234');
  await page.getByRole('button', { name: 'Cadastrar administrador' }).click();
  await expect(page.getByRole('heading', { name: 'Olá, Scharlles' })).toBeVisible();

  // Taxa e prazo do cartão de crédito
  await page.getByLabel('Configurações').first().click();
  await page.getByRole('tab', { name: 'Formas de pagamento' }).click();
  await page.getByRole('button', { name: 'Taxa e prazo: Cartão de crédito' }).click();
  let dlg = page.getByRole('dialog', { name: 'Taxa e prazo: Cartão de crédito' });
  await dlg.getByLabel('Taxa da operadora (%)').fill('2,99');
  await dlg.getByLabel('Dias úteis até cair na conta').fill('30');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText('Taxa de "Cartão de crédito" atualizada.')).toBeVisible();
  await expect(page.getByRole('row', { name: /Cartão de crédito .*2,99% .*30 dia\(s\) útil\(eis\) depois/ })).toBeVisible();

  // Textos padrão: editar a mensagem de orçamento e voltar ao original
  await page.getByRole('tab', { name: 'Textos padrão' }).click();
  await expect(page.getByText('Formas de pagamento do orçamento', { exact: true }).first()).toBeVisible();
  const waOrc = page.getByRole('textbox', { name: 'Orçamento', exact: true });
  await waOrc.fill('Olá, {cliente}! Total da OS {os}: {total}.');
  await waOrc.locator('xpath=ancestor::div[contains(@class,"mantine-Card-root")]').getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText('Texto salvo.')).toBeVisible();
  await expect(page.getByText('Personalizado')).toBeVisible();
  await page.screenshot({ path: 'test-results/62-textos-padrao.png', fullPage: true });
  await page.getByRole('button', { name: 'Voltar ao texto original' }).click();
  await expect(page.getByText('Texto original restaurado.')).toBeVisible();
  await expect(page.getByText('Personalizado')).toHaveCount(0);

  // Fornecedor e produto
  await page.getByLabel('Estoque').first().click();
  await page.getByRole('tab', { name: 'Fornecedores' }).click();
  await page.getByRole('button', { name: 'Novo fornecedor' }).click();
  dlg = page.getByRole('dialog', { name: 'Novo fornecedor' });
  await dlg.getByLabel(/^Nome/).fill('Distribuidora Alfa');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText('Fornecedor "Distribuidora Alfa" salvo.')).toBeVisible();
  await page.getByLabel('Produtos').first().click();
  await page.getByRole('button', { name: 'Novo produto' }).click();
  dlg = page.getByRole('dialog', { name: 'Novo produto' });
  await dlg.getByLabel(/^Nome/).fill('SSD 480GB');
  await dlg.getByLabel('Custo').fill('200');
  await dlg.getByLabel(/^Preço de venda/).fill('350');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText(/Produto .*salvo|Produto cadastrado/).first()).toBeVisible();

  // Compra a prazo: entra no estoque e gera a conta a pagar
  await page.getByLabel('Financeiro').first().click();
  await page.getByRole('tab', { name: 'Compras' }).click();
  await page.getByRole('button', { name: 'Nova compra' }).click();
  dlg = page.getByRole('dialog', { name: 'Nova compra' });
  await dlg.getByLabel('Fornecedor').click();
  await page.getByRole('option', { name: 'Distribuidora Alfa' }).click();
  await dlg.getByLabel('Nota fiscal').fill('5566');
  await dlg.getByLabel('Produto 1').click();
  await page.getByRole('option', { name: 'SSD 480GB' }).click();
  await dlg.getByLabel('Quantidade 1').fill('3');
  await dlg.getByLabel('Custo unitário 1').fill('180');
  await expect(dlg.getByText('Total: R$ 540,00')).toBeVisible();
  await dlg.getByRole('button', { name: 'Registrar compra' }).click();
  await expect(page.getByText('Compra nº 1 registrada. As peças entraram no estoque.')).toBeVisible();
  await expect(page.getByRole('row', { name: /^Compra nº 1/ })).toContainText('Distribuidora Alfa');
  await expect(page.getByRole('row', { name: /^Compra nº 1/ })).toContainText('R$ 540,00');

  // Conta de luz vencida ontem
  await page.getByRole('tab', { name: 'Contas a pagar e a receber' }).click();
  await expect(page.getByRole('table', { name: 'Contas' })).toContainText('Compra nº 1 · NF 5566');
  await page.getByRole('button', { name: 'Nova conta' }).click();
  dlg = page.getByRole('dialog', { name: 'Nova conta' });
  await dlg.getByLabel(/^Descrição/).fill('Conta de luz');
  await dlg.getByLabel(/^Categoria/).click();
  await page.getByRole('option', { name: 'Energia elétrica' }).click();
  await dlg.getByLabel(/^Valor/).fill('120');
  await dlg.getByLabel(/^Vencimento/).fill(ontem());
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText('Conta nº 2 cadastrada.')).toBeVisible();
  await expect(page.getByRole('row', { name: /Conta de luz/ })).toContainText('Vencida');
  if (process.env.ENOVA_SHOTS) await page.screenshot({ path: join(process.env.ENOVA_SHOTS, 'financeiro-contas.png') });

  // Painel mostra o alerta e os indicadores
  await page.getByLabel('Início').first().click();
  await expect(page.getByLabel('A pagar', { exact: true })).toContainText('R$ 660,00');

  // Pagar a luz fora do caixa (PIX da conta)
  await page.getByLabel('Financeiro').first().click();
  await page.getByRole('tab', { name: 'Contas a pagar e a receber' }).click();
  await page.getByRole('button', { name: 'Quitar: conta 2' }).click();
  dlg = page.getByRole('dialog', { name: 'Pagar conta nº 2' });
  await dlg.getByText('Fora do caixa (conta bancária)').click();
  await dlg.getByLabel(/^Forma de pagamento/).click();
  await page.getByRole('option', { name: 'PIX' }).click();
  await dlg.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByText('Conta nº 2 paga.')).toBeVisible();
  await expect(page.getByRole('row', { name: /Conta de luz/ })).toHaveCount(0);

  // Resumo do período e lançamentos
  await page.getByRole('tab', { name: 'Resumo do período' }).click();
  await expect(page.getByLabel('Despesas', { exact: true })).toContainText('R$ 120,00');
  await expect(page.getByLabel('Contas a pagar', { exact: true })).toContainText('R$ 540,00');
  await expect(page.getByRole('table', { name: 'Despesas por categoria' })).toContainText('Energia elétrica');
  if (process.env.ENOVA_SHOTS) await page.screenshot({ path: join(process.env.ENOVA_SHOTS, 'financeiro-resumo.png'), fullPage: true });
  await page.getByRole('button', { name: 'Relatório em PDF' }).click();
  // Sem os Dados da Empresa o sistema orienta antes de emitir o PDF (o PDF é testado nos testes de regra).
  await expect(page.getByText('Cadastre os Dados da Empresa em Configurações antes de emitir documentos.')).toBeVisible();
  await page.getByRole('tab', { name: 'Lançamentos' }).click();
  await expect(page.getByRole('table', { name: 'Lançamentos do período' })).toContainText('Conta a pagar nº 2');

  // Estoque recebeu a compra com custo médio
  await page.getByLabel('Estoque').first().click();
  await expect(page.getByRole('row', { name: /SSD 480GB/ })).toContainText('R$ 180,00');
  await app.close();
});
