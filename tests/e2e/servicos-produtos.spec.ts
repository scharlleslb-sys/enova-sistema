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
  base = mkdtempSync(join(tmpdir(), 'enova-e2e-catalogo-'));
});
test.afterAll(() => rmSync(base, { recursive: true, force: true }));

test('cadastro de serviços e produtos e lançamento na OS com descontos e total', async () => {
  const { app, page } = await launch();
  const foto = join(base, 'ssd.png');
  makePng(foto, 600, 600, [60, 60, 60]);
  await stubDialogs(app, [foto]);
  await app.evaluate(({ dialog }, f) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [f],
    })) as typeof dialog.showOpenDialog;
  }, foto);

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

  // 1. Serviço
  await page.getByLabel('Serviços').first().click();
  await expect(page.getByText('Nenhum serviço cadastrado ainda.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Novo serviço' }).click();
  let dlg = page.getByRole('dialog', { name: 'Novo serviço' });
  await dlg.getByLabel(/^Nome do serviço/).fill('Instalação de SSD');
  await dlg.getByLabel('Categoria', { exact: true }).fill('Hardware');
  await dlg.getByLabel(/^Preço padrão/).fill('80');
  await dlg.getByLabel('Tempo estimado (minutos)').fill('90');
  await dlg.getByLabel('Prazo de garantia (dias)').fill('90');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText('Serviço cadastrado.')).toBeVisible();
  await expect(page.getByRole('cell', { name: 'R$ 80,00' })).toBeVisible();
  await expect(page.getByRole('cell', { name: '1 h 30 min' })).toBeVisible();

  // 2. Produto com foto e estoque mínimo
  await page.getByLabel('Produtos').first().click();
  await page.getByRole('button', { name: 'Novo produto' }).click();
  dlg = page.getByRole('dialog', { name: 'Novo produto' });
  await dlg.getByLabel(/^Nome/).fill('SSD 480GB');
  await dlg.getByRole('textbox', { name: 'Marca' }).fill('Kingston');
  await dlg.getByRole('textbox', { name: 'Modelo' }).fill('A400');
  await dlg.getByRole('textbox', { name: 'Código interno' }).fill('SSD480');
  await dlg.getByLabel('Custo').fill('150');
  await dlg.getByLabel(/^Preço de venda/).fill('250');
  await dlg.getByLabel('Estoque inicial').fill('1');
  await dlg.getByLabel('Estoque mínimo').fill('2');
  await dlg.getByRole('button', { name: 'Inserir foto' }).click();
  await expect(dlg.getByAltText('Foto do produto')).toBeVisible();
  await expect(dlg.getByText(/Margem: R\$ 100,00/)).toBeVisible();
  await page.screenshot({ path: 'test-results/51-produto.png' });
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText('Produto cadastrado.')).toBeVisible();
  await expect(page.getByRole('cell').getByText('Estoque baixo')).toBeVisible();
  await page.getByRole('textbox', { name: 'Pesquisar produto' }).fill('ssd480');
  await expect(page.getByRole('cell', { name: /SSD 480GB/ })).toBeVisible();

  // botão "Estoque baixo" filtra a lista
  await page.getByRole('button', { name: 'Estoque baixo' }).click();
  await expect(page.getByText('Mostrando só produtos com estoque no mínimo ou abaixo.')).toBeVisible();

  // 3. OS com itens
  await page.getByLabel('Início').first().click();
  await page.getByRole('button', { name: 'Nova OS' }).click();
  await page.getByRole('button', { name: 'Novo cliente' }).click();
  dlg = page.getByRole('dialog', { name: 'Novo cliente' });
  await dlg.getByLabel(/^Nome completo/).fill('Ana Souza');
  await dlg.getByRole('textbox', { name: 'WhatsApp', exact: true }).fill('18997001122');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await page.getByRole('button', { name: 'Novo equipamento' }).click();
  dlg = page.getByRole('dialog', { name: 'Novo equipamento' });
  await dlg.getByLabel(/^Tipo/).click();
  await page.getByRole('option', { name: 'Notebook', exact: true }).click();
  await dlg.getByRole('textbox', { name: 'Marca', exact: true }).fill('Dell');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByLabel(/^Defeito relatado pelo cliente/).fill('Muito lento.');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByLabel('Bom: pequenas marcas de uso').check();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByRole('button', { name: 'Abrir OS' }).click();
  await expect(page.getByRole('heading', { name: 'OS nº 1' })).toBeVisible();

  await page.getByRole('tab', { name: /^Orçamento/ }).click();
  await page.getByRole('button', { name: 'Adicionar serviço' }).click();
  dlg = page.getByRole('dialog', { name: 'Adicionar serviço' });
  await dlg.getByLabel(/^Serviço/).click();
  await page.getByRole('option', { name: /Instalação de SSD/ }).click();
  await expect(dlg.getByLabel(/^Valor unitário/)).toHaveValue('R$ 80,00');
  await dlg.getByLabel(/^Valor unitário/).fill('70');
  await expect(dlg.getByLabel('Total do item')).toHaveText('R$ 70,00');
  await dlg.getByRole('button', { name: 'Adicionar' }).click();
  await expect(page.getByText('Serviço incluído na OS.')).toBeVisible();

  await page.getByRole('button', { name: 'Adicionar produto' }).click();
  dlg = page.getByRole('dialog', { name: 'Adicionar produto' });
  await dlg.getByLabel(/^Produto/).click();
  await page.getByRole('option', { name: /SSD 480GB/ }).click();
  await dlg.getByText('%', { exact: true }).click();
  await dlg.getByLabel('Desconto', { exact: true }).fill('10');
  await dlg.getByLabel('Tipo de uso').click();
  await page.getByRole('option', { name: 'Substituição' }).click();
  await dlg.getByLabel('Número de série').fill('SN-777');
  await expect(dlg.getByLabel('Total do item')).toHaveText('R$ 225,00');
  await dlg.getByRole('button', { name: 'Adicionar' }).click();
  await expect(page.getByText('Produto incluído na OS.')).toBeVisible();
  await expect(page.getByLabel('Total da OS')).toHaveText('R$ 295,00');
  await expect(page.getByText('cadastro R$ 80,00')).toBeVisible();
  await page.screenshot({ path: 'test-results/52-os-itens.png' });

  // alterar quantidade do serviço
  await page.getByRole('button', { name: 'Alterar Instalação de SSD' }).click();
  dlg = page.getByRole('dialog', { name: 'Alterar Instalação de SSD' });
  await dlg.getByLabel(/^Quantidade/).fill('2');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByLabel('Total da OS')).toHaveText('R$ 365,00');

  // remover o produto
  await page.getByRole('button', { name: 'Remover SSD 480GB' }).click();
  await page.getByRole('dialog', { name: 'Remover da OS' }).getByRole('button', { name: 'Remover' }).click();
  await expect(page.getByLabel('Total da OS')).toHaveText('R$ 140,00');

  // cadastrar um serviço novo ali mesmo e já lançar
  await page.getByRole('button', { name: 'Adicionar serviço' }).click();
  dlg = page.getByRole('dialog', { name: 'Adicionar serviço' });
  await dlg.getByRole('button', { name: 'Novo serviço' }).click();
  const nested = page.getByRole('dialog', { name: 'Novo serviço' });
  await nested.getByLabel(/^Nome do serviço/).fill('Limpeza interna');
  await nested.getByLabel(/^Preço padrão/).fill('60');
  await nested.getByRole('button', { name: 'Salvar' }).click();
  await expect(nested).toHaveCount(0);
  await expect(dlg.getByLabel(/^Valor unitário/)).toHaveValue('R$ 60,00');
  await expect(dlg.getByLabel(/^Serviço/)).toHaveValue(/Limpeza interna/);
  await dlg.getByRole('button', { name: 'Adicionar' }).click();
  await expect(page.getByLabel('Total da OS')).toHaveText('R$ 200,00');

  // WhatsApp da OS: mensagem de orçamento pronta com os itens e o total
  await page.getByRole('button', { name: 'WhatsApp' }).click();
  const wa = page.getByRole('dialog', { name: 'WhatsApp para Ana Souza' });
  await wa.getByLabel('Mensagem').click();
  await page.getByRole('option', { name: 'Orçamento', exact: true }).click();
  await expect(wa.getByLabel('Texto')).toHaveValue(/O orçamento da OS nº 1 .*\n[\s\S]*Total: R\$\s200,00/);
  await page.screenshot({ path: 'test-results/55-whatsapp-orcamento.png' });
  await wa.getByLabel('Mensagem').click();
  await page.getByRole('option', { name: 'Orçamento (PDF)' }).click();
  await expect(wa.getByLabel('Texto')).toHaveValue(/Segue em PDF o orçamento da OS nº 1/);
  await expect(wa.getByText(/o PDF do orçamento/)).toBeVisible();
  await wa.getByLabel('Mensagem').click();
  await page.getByRole('option', { name: 'Perguntar sobre a aprovação do orçamento' }).click();
  await expect(wa.getByLabel('Texto')).toHaveValue(/se você conseguiu ver o orçamento da OS nº 1 .*no valor de R\$\s200,00/);
  await wa.getByRole('button', { name: 'Voltar' }).click();

  // produto avulso: fora do cadastro e do estoque, com os mesmos campos
  await page.getByRole('button', { name: 'Produto avulso' }).click();
  dlg = page.getByRole('dialog', { name: 'Adicionar produto avulso' });
  await dlg.getByLabel(/^Produto/).fill('Fonte 65W');
  await dlg.getByLabel('Marca / modelo').fill('Genérica');
  await dlg.getByLabel('Garantia (dias)').fill('90');
  await dlg.getByLabel('Custo unitário').fill('30');
  await dlg.getByLabel(/^Valor unitário/).fill('50');
  await dlg.getByLabel('Número de série').fill('FT-1');
  await dlg.getByRole('button', { name: 'Adicionar' }).click();
  await expect(page.getByText('Produto avulso incluído na OS.')).toBeVisible();
  await expect(page.getByLabel('Total da OS')).toHaveText('R$ 250,00');
  await expect(page.getByText('Avulso', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Alterar Fonte 65W' }).click();
  dlg = page.getByRole('dialog', { name: 'Alterar Fonte 65W' });
  await expect(dlg.getByLabel('Custo unitário')).toHaveValue('R$ 30,00');
  await dlg.getByRole('button', { name: 'Cancelar' }).click();
  await page.screenshot({ path: 'test-results/56-produto-avulso.png' });

  // observações internas: só para técnicos
  await page.getByRole('tab', { name: /Defeito e laudo/ }).click();
  // editor do laudo: cor da letra, realce e alinhamento
  const laudo = page.getByRole('textbox', { name: 'Laudo técnico' });
  await laudo.click();
  await page.keyboard.type('Tela trincada');
  await page.keyboard.press('Control+A');
  await page.getByRole('button', { name: 'Realce (marca-texto)' }).click();
  await page.getByRole('button', { name: 'Realce #d3f9d8' }).click();
  await page.getByRole('button', { name: 'Centralizar' }).click();
  await expect(laudo.locator('mark')).toHaveText('Tela trincada');
  await expect(laudo.locator('p')).toHaveAttribute('style', /text-align: center/);
  await page.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(page.getByText('OS atualizada.')).toBeVisible();
  await expect(laudo.locator('mark')).toHaveAttribute('style', /background-color: (#d3f9d8|rgb\(211, 249, 216\))/);

  await page.getByLabel('Observações internas (só técnicos)').fill('Conferir dobradiça antes de entregar');
  await page.getByRole('button', { name: 'Salvar observações internas' }).click();
  await expect(page.getByText('Observações internas salvas.')).toBeVisible();
  await page.screenshot({ path: 'test-results/57-observacoes-internas.png' });
  await page
    .getByRole('tab', { name: /Itens|Orçamento/ })
    .first()
    .click();

  // histórico registra tudo
  await page.getByRole('tab', { name: /Histórico/ }).click();
  await expect(page.getByText(/^Incluiu serviço: 1 × Instalação de SSD a R\$ 70,00/)).toBeVisible();
  await expect(page.getByText(/^Removeu produto: 1 × SSD 480GB/)).toBeVisible();

  // cadastro do serviço não mudou
  await page.getByLabel('Serviços').first().click();
  await expect(page.getByRole('cell', { name: 'R$ 80,00' })).toBeVisible();

  // PDF
  await page.getByLabel('Ordens de Serviço').first().click();
  await page.getByRole('cell', { name: 'Ana Souza' }).click();
  await page.getByRole('button', { name: 'Imprimir OS' }).click();
  await expect(page.getByText('PDF da OS gerado e guardado na pasta OrdensServico.')).toBeVisible();
  const opened = await app.evaluate(() => (globalThis as Record<string, unknown>).__opened as string[]);
  const pdf = opened.find((f) => f.endsWith('.pdf'))!;
  expect(existsSync(pdf)).toBe(true);
  copyFileSync(pdf, 'test-results/53-os-itens.pdf');

  await app.close();
});
