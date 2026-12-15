import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makePng } from './helpers';

const appDir = join(import.meta.dirname, '..', '..', 'apps', 'desktop');
let base: string;

async function launch(): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    args: [appDir, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])],
    env: { ...process.env, ENOVA_DATA_DIR: join(base, 'dados'), ENOVA_USER_DATA: join(base, 'perfil'), ELECTRON_RENDERER_URL: '' },
  });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return { app, page };
}

const tb = (scope: Page | ReturnType<Page['getByRole']>, name: string) => scope.getByRole('textbox', { name, exact: true });

/** Simula a janela de arquivos do Windows (devolve `files`) e a abertura de PDF. */
async function stubDialogs(app: ElectronApplication, files: string[]) {
  await app.evaluate(({ dialog, shell }, paths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: paths })) as typeof dialog.showOpenDialog;
    const g = globalThis as Record<string, unknown>;
    g.__opened ??= [];
    shell.openPath = (async (f: string) => {
      (g.__opened as string[]).push(f);
      return '';
    }) as typeof shell.openPath;
  }, files);
}

test.beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'enova-e2e-clientes-'));
});
test.afterAll(() => rmSync(base, { recursive: true, force: true }));

test('clientes, duplicidade, equipamentos por tipo, fotos, avaliação visual, relatório e histórico', async () => {
  const { app, page } = await launch();
  const foto1 = join(base, 'tela.png');
  const foto2 = join(base, 'tampa.png');
  makePng(foto1, 800, 600, [40, 40, 200]);
  makePng(foto2, 600, 800, [200, 40, 40]);

  // Senha curta só com números (regra da Enova)
  await page.getByLabel('Nome completo').fill('Scharlles Teste');
  await page.getByLabel('Usuário de acesso').fill('admin');
  await page.getByLabel(/^Senha/).fill('1234');
  await page.getByLabel('Confirmar senha').fill('1234');
  await page.getByRole('button', { name: 'Cadastrar administrador' }).click();
  await expect(page.getByRole('heading', { name: 'Olá, Scharlles' })).toBeVisible();

  // Dados da empresa (necessários para o relatório em PDF)
  await page.getByLabel('Configurações').first().click();
  await page.getByLabel('Razão social').fill('Enova Informática LTDA');
  await page.getByRole('button', { name: 'Salvar dados da empresa' }).click();
  await expect(page.getByText('Dados da empresa salvos.')).toBeVisible();

  // 1. Novo cliente
  await page.getByLabel('Clientes').first().click();
  await expect(page.getByText('Nenhum cliente cadastrado ainda.')).toBeVisible();
  await page.getByRole('button', { name: 'Novo cliente' }).click();
  let dlg = page.getByRole('dialog', { name: 'Novo cliente' });
  await tb(dlg, 'CPF').fill('52998224725');
  await expect(tb(dlg, 'CPF')).toHaveValue('529.982.247-25');
  await dlg.getByLabel(/^Nome completo/).fill('João da Silva');
  await tb(dlg, 'WhatsApp').fill('11987654321');
  await tb(dlg, 'Cidade').fill('São Paulo');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByRole('heading', { name: 'João da Silva' })).toBeVisible();
  await expect(page.getByText('529.982.247-25')).toBeVisible();

  // WhatsApp no cadastro: abre o WhatsApp com a mensagem escrita (nada é enviado sozinho)
  await app.evaluate(({ shell }) => {
    const g = globalThis as Record<string, unknown>;
    g.__external = [];
    shell.openExternal = (async (u: string) => {
      (g.__external as string[]).push(u);
    }) as typeof shell.openExternal;
  });
  await page.getByRole('button', { name: 'WhatsApp' }).click();
  const wa = page.getByRole('dialog', { name: 'WhatsApp para João da Silva' });
  await wa.getByLabel('Texto').fill('Olá, João! Seu orçamento está pronto.');
  await wa.getByRole('button', { name: 'Abrir no WhatsApp' }).click();
  await expect
    .poll(() => app.evaluate(() => (globalThis as Record<string, unknown>).__external as string[]))
    .toEqual([`https://wa.me/5511987654321?text=${encodeURIComponent('Olá, João! Seu orçamento está pronto.')}`]);

  // 2. Possível duplicidade: mesmo WhatsApp pede confirmação
  await page.getByLabel('Clientes').first().click();
  await page.getByRole('button', { name: 'Novo cliente' }).click();
  dlg = page.getByRole('dialog', { name: 'Novo cliente' });
  await dlg.getByLabel(/^Nome completo/).fill('Maria da Silva');
  await tb(dlg, 'WhatsApp').fill('11987654321');
  await expect(dlg.getByText('Possível cliente já cadastrado')).toBeVisible();
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(dlg.getByText('Encontramos clientes parecidos')).toBeVisible();
  await page.screenshot({ path: 'test-results/20-duplicidade.png' });
  await dlg.getByRole('button', { name: 'Salvar mesmo assim' }).click();
  await expect(page.getByRole('heading', { name: 'Maria da Silva' })).toBeVisible();

  // 3. Pesquisa sem acento e por telefone
  await page.getByLabel('Clientes').first().click();
  await page.getByLabel('Pesquisar cliente').fill('joao');
  await expect(page.getByRole('cell', { name: 'João da Silva' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Maria da Silva' })).toHaveCount(0);
  await page.getByLabel('Pesquisar cliente').fill('98765-4321');
  await expect(page.getByRole('cell', { name: 'Maria da Silva' })).toBeVisible();
  await page.screenshot({ path: 'test-results/21-clientes.png' });
  await page.getByRole('cell', { name: 'João da Silva' }).click();

  // 4. Equipamento: os campos mudam conforme o tipo
  await page.getByRole('button', { name: 'Novo equipamento' }).click();
  dlg = page.getByRole('dialog', { name: 'Novo equipamento' });
  await dlg.getByLabel(/^Tipo/).click();
  await page.getByRole('option', { name: 'Console' }).click();
  await expect(tb(dlg, 'Processador')).toHaveCount(0);
  await expect(tb(dlg, 'Armazenamento')).toBeVisible();
  await dlg.getByLabel(/^Tipo/).click();
  await page.getByRole('option', { name: 'Notebook Gamer' }).click();
  await expect(tb(dlg, 'Placa de vídeo')).toBeVisible();
  await tb(dlg, 'Marca').fill('Acer');
  await tb(dlg, 'Modelo').fill('Nitro 5');
  await tb(dlg, 'Número de série').fill('NX-123');
  await tb(dlg, 'Processador').fill('Intel Core i5');
  await tb(dlg, 'Placa de vídeo').fill('RTX 3050');
  await tb(dlg, 'Senha do equipamento').fill('1234abc');
  await page.screenshot({ path: 'test-results/22-equipamento-form.png' });
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByRole('heading', { name: 'Acer Nitro 5' })).toBeVisible();
  await expect(page.getByText('RTX 3050')).toBeVisible();
  await expect(page.getByText('1234abc')).toBeVisible();

  // 5. Fotos: escolher duas, categoria e descrição
  await stubDialogs(app, [foto1, foto2]);
  await page.getByRole('button', { name: 'Adicionar fotos' }).click();
  dlg = page.getByRole('dialog', { name: 'Adicionar fotos' });
  await expect(dlg.getByText('800 × 600')).toBeVisible();
  await dlg.getByLabel('Categoria', { exact: true }).click();
  await page.getByRole('option', { name: 'Tela', exact: true }).click();
  await dlg.getByLabel('Descrição (opcional)').fill('Tela com mancha');
  await dlg.getByRole('button', { name: 'Salvar 2 foto(s)' }).click();
  await expect(page.getByText('2 foto(s) adicionada(s).')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Fotos (2)' })).toBeVisible();
  const photoFiles = readdirSync(join(base, 'dados', 'Fotografias', 'Equipamentos'), { recursive: true }).map(String);
  expect(photoFiles.filter((f) => f.endsWith('_mini.jpg'))).toHaveLength(2);
  await page.screenshot({ path: 'test-results/23-fotos.png' });

  // Ampliar e mudar a descrição de uma foto
  await page.getByRole('button', { name: 'Ampliar foto Tela com mancha' }).first().click();
  dlg = page.getByRole('dialog', { name: 'Tela' });
  await expect(dlg.getByText(/800 × 600 px|600 × 800 px/)).toBeVisible();
  await dlg.getByLabel('Descrição').fill('Tela com mancha no canto');
  await dlg.getByRole('button', { name: 'Salvar alterações' }).click();
  await expect(page.getByText('Foto atualizada.')).toBeVisible();
  await page.keyboard.press('Escape');

  // Relatório fotográfico em PDF
  await page.getByRole('button', { name: 'Relatório fotográfico' }).click();
  await expect(page.getByText('Relatório fotográfico gerado')).toBeVisible({ timeout: 20_000 });
  const opened = await app.evaluate(() => (globalThis as Record<string, unknown>).__opened as string[]);
  expect(opened).toHaveLength(1);
  expect(readFileSync(opened[0]!).subarray(0, 5).toString()).toBe('%PDF-');
  expect(opened[0]).toContain(join('dados', 'Relatorios'));

  // 6. Avaliação visual
  await page.getByRole('tab', { name: /Avaliação visual/ }).click();
  await page.getByRole('button', { name: 'Nova avaliação' }).click();
  dlg = page.getByRole('dialog', { name: 'Avaliação visual e estado físico do equipamento' });
  await dlg.getByRole('button', { name: 'Registrar avaliação' }).click();
  await expect(page.getByText('Escolha o estado geral.')).toBeVisible();
  await dlg.getByLabel('Regular: desgaste visível').check();
  await dlg.getByLabel('Riscos').check();
  await dlg.getByLabel('Observação: Riscos').fill('na tampa');
  await dlg.getByLabel('Carregador').check();
  await page.screenshot({ path: 'test-results/24-avaliacao.png' });
  await dlg.getByRole('button', { name: 'Registrar avaliação' }).click();
  await expect(page.getByText('Avaliação visual registrada.')).toBeVisible();
  await expect(page.getByText('Riscos: na tampa')).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: /^Carregador$/ })).toBeVisible();

  // 7. Histórico do equipamento e do cliente
  await page.getByRole('tab', { name: 'Histórico' }).click();
  await expect(
    page.getByText('Registrou avaliação visual de Notebook Gamer Acer Nitro 5: estado regular; observado: riscos.'),
  ).toBeVisible();
  await expect(page.getByText('Adicionou 2 foto(s) (Tela) em Notebook Gamer Acer Nitro 5.')).toBeVisible();
  await page.getByRole('link', { name: 'João da Silva' }).or(page.getByText('João da Silva').first()).first().click();
  await expect(page.getByRole('tab', { name: 'Equipamentos (1)' })).toBeVisible();
  await page.getByRole('tab', { name: 'Histórico' }).click();
  await expect(page.getByText('Cadastrou o equipamento Notebook Gamer Acer Nitro 5 para João da Silva.')).toBeVisible();
  await page.screenshot({ path: 'test-results/25-cliente-historico.png' });

  // 8. Lista de equipamentos com filtro
  await page.getByLabel('Equipamentos').first().click();
  await page.getByLabel('Pesquisar equipamento').fill('nx-123');
  await expect(page.getByRole('cell', { name: 'Acer Nitro 5' })).toBeVisible();
  await app.close();
});
