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
  base = mkdtempSync(join(tmpdir(), 'enova-e2e-estoque-'));
});
test.afterAll(() => rmSync(base, { recursive: true, force: true }));

test('estoque: fornecedor, produto, entrada, saída, ajuste, baixa da peça na OS, cancelamento e reabertura', async () => {
  const { app, page } = await launch();
  await stubDialogs(app, []);

  await page.getByLabel('Nome completo').fill('Scharlles Teste');
  await page.getByLabel('Usuário de acesso').fill('admin');
  await page.getByLabel(/^Senha/).fill('1234');
  await page.getByLabel('Confirmar senha').fill('1234');
  await page.getByRole('button', { name: 'Cadastrar administrador' }).click();
  await expect(page.getByRole('heading', { name: 'Olá, Scharlles' })).toBeVisible();

  // Fornecedor
  await page.getByLabel('Estoque').first().click();
  await page.getByRole('tab', { name: 'Fornecedores' }).click();
  await page.getByRole('button', { name: 'Novo fornecedor' }).click();
  let dlg = page.getByRole('dialog', { name: 'Novo fornecedor' });
  await dlg.getByLabel(/^Nome/).fill('Distribuidora Alfa');
  await dlg.getByLabel('CPF ou CNPJ').fill('11.222.333/0001-81');
  await dlg.getByLabel('Telefone').fill('11 3333-4444');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText('Fornecedor "Distribuidora Alfa" salvo.')).toBeVisible();
  await expect(page.getByRole('cell', { name: '11.222.333/0001-81' })).toBeVisible();

  // Produto com estoque inicial e fornecedor
  await page.getByLabel('Produtos').first().click();
  await page.getByRole('button', { name: 'Novo produto' }).click();
  dlg = page.getByRole('dialog', { name: 'Novo produto' });
  await dlg.getByLabel(/^Nome/).fill('Memória 8GB');
  await dlg.getByLabel('Custo').fill('100');
  await dlg.getByLabel(/^Preço de venda/).fill('180');
  await dlg.getByLabel('Estoque inicial').fill('5');
  await dlg.getByLabel('Estoque mínimo').fill('2');
  await dlg.getByLabel('Fornecedor').click();
  await page.getByRole('option', { name: 'Distribuidora Alfa' }).click();
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText(/Produto .*salvo|Produto cadastrado/).first()).toBeVisible();

  // Entrada com custo, saída e ajuste
  await page.getByLabel('Estoque').first().click();
  const table = page.getByRole('table', { name: 'Estoque por produto' });
  await expect(table.getByRole('row', { name: /Memória 8GB 5/ })).toBeVisible();
  await page.getByRole('button', { name: 'Entrada: Memória 8GB' }).click();
  dlg = page.getByRole('dialog', { name: 'Entrada no estoque' });
  await dlg.getByLabel(/^Quantidade/).fill('5');
  await dlg.getByLabel('Custo unitário').fill('120');
  await dlg.getByRole('button', { name: 'Registrar' }).click();
  await expect(page.getByText('Entrada registrada. Estoque de "Memória 8GB": 10.')).toBeVisible();
  await expect(table.getByRole('cell', { name: 'R$ 110,00' })).toBeVisible(); // custo médio

  await page.getByRole('button', { name: 'Saída: Memória 8GB' }).click();
  dlg = page.getByRole('dialog', { name: 'Saída do estoque' });
  await dlg.getByLabel(/^Quantidade/).fill('1');
  await dlg.getByLabel(/^Motivo/).click();
  await page.getByRole('option', { name: 'Venda no balcão' }).click();
  await dlg.getByRole('button', { name: 'Registrar' }).click();
  await expect(page.getByText('Saída registrada. Estoque de "Memória 8GB": 9.')).toBeVisible();

  await page.getByRole('button', { name: 'Ajuste: Memória 8GB' }).click();
  dlg = page.getByRole('dialog', { name: 'Ajuste de inventário' });
  await dlg.getByLabel(/^Quantidade contada/).fill('8');
  await dlg.getByLabel(/^Motivo do ajuste/).fill('Contagem do mês');
  await dlg.getByRole('button', { name: 'Registrar' }).click();
  await expect(page.getByText('Ajuste de inventário registrada. Estoque de "Memória 8GB": 8.')).toBeVisible();
  await page.screenshot({ path: 'test-results/81-estoque.png' });

  await page.getByRole('button', { name: 'Histórico: Memória 8GB' }).click();
  dlg = page.getByRole('dialog', { name: 'Histórico: Memória 8GB' });
  await expect(dlg.getByRole('row')).toHaveCount(5); // cabeçalho + 4 movimentações
  await expect(dlg.getByText('Distribuidora Alfa · custo R$ 120,00')).toBeVisible();
  await dlg.getByRole('button').first().click();

  // OS com a peça
  await page.getByLabel('Início').first().click();
  await expect(page.getByText('Nenhum caixa aberto.')).toBeVisible();
  await page.getByRole('button', { name: 'Nova OS' }).click();
  await page.getByRole('button', { name: 'Novo cliente' }).click();
  dlg = page.getByRole('dialog', { name: 'Novo cliente' });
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

  await page.getByRole('tab', { name: /^Orçamento/ }).click();
  await page.getByRole('button', { name: 'Adicionar produto' }).click();
  dlg = page.getByRole('dialog', { name: 'Adicionar produto' });
  await dlg.getByLabel(/^Produto/).click();
  await page.getByRole('option', { name: /Memória 8GB/ }).click();
  await dlg.getByLabel(/^Quantidade/).fill('2');
  await dlg.getByRole('button', { name: 'Adicionar' }).click();
  await expect(page.getByText('Produto incluído na OS.')).toBeVisible();
  await expect(page.getByText(/As peças ainda estão no estoque. Elas saem quando o serviço é concluído./)).toBeVisible();
  await page.getByRole('button', { name: 'Dar baixa agora' }).click();
  await expect(page.getByText('2 peça(s) baixada(s) do estoque.')).toBeVisible();
  await expect(page.getByText(/Peças baixadas do estoque em/)).toBeVisible();

  // Cancelar a OS devolve as peças; reabrir mantém o histórico
  await page.getByRole('button', { name: 'Cancelada' }).click();
  dlg = page.getByRole('dialog', { name: 'Cancelar a OS nº 1' });
  await dlg.getByLabel(/^Justificativa do cancelamento/).fill('Cliente desistiu do conserto.');
  await dlg.getByRole('button', { name: 'Cancelar OS' }).click();
  await expect(page.getByText('Cliente desistiu do conserto.').first()).toBeVisible();
  await page.getByRole('button', { name: 'Reabrir OS' }).click();
  dlg = page.getByRole('dialog', { name: 'Reabrir OS nº 1' });
  await dlg.getByLabel(/^Motivo da reabertura/).fill('Cliente voltou e aprovou o serviço.');
  await dlg.getByRole('button', { name: 'Reabrir OS' }).click();
  await expect(page.getByText('OS nº 1 reaberta.')).toBeVisible();
  await page.getByRole('tab', { name: /Histórico/ }).click();
  await expect(page.getByText('OS reaberta: Cancelada → Em avaliação. Motivo: Cliente voltou e aprovou o serviço.')).toBeVisible();
  await expect(page.getByText(/^Estoque: devolução de 2 × Memória 8GB/)).toBeVisible();

  await page.getByLabel('Estoque').first().click();
  await expect(table.getByRole('row', { name: /Memória 8GB 8 2/ })).toBeVisible(); // 8 no estoque, 2 reservadas na OS reaberta
  await page.getByRole('tab', { name: 'Movimentações' }).click();
  await expect(page.getByRole('table', { name: 'Movimentações de estoque' }).getByText('Devolução de OS')).toBeVisible();

  await app.close();
});
