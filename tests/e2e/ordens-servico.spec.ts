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
    env: { ...process.env, ENOVA_DATA_DIR: join(base, 'dados'), ENOVA_USER_DATA: join(base, 'perfil'), ELECTRON_RENDERER_URL: '' },
  });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return { app, page };
}

const tb = (scope: Page | ReturnType<Page['getByRole']>, name: string) => scope.getByRole('textbox', { name, exact: true });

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
  base = mkdtempSync(join(tmpdir(), 'enova-e2e-os-'));
});
test.afterAll(() => rmSync(base, { recursive: true, force: true }));

test('abertura guiada da OS, status, diagnóstico, impressão, cancelamento e painel', async () => {
  const { app, page } = await launch();
  const foto = join(base, 'entrada.png');
  makePng(foto, 800, 600, [30, 120, 90]);
  await stubDialogs(app, [foto]);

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

  // Painel inicial mostra os 11 status zerados e o atalho de nova OS
  await page.getByLabel('Início').first().click();
  await expect(page.getByRole('button', { name: 'Aguardando avaliação: 0' })).toBeVisible();
  await expect(page.getByText('OS recebidas hoje')).toBeVisible();
  await page.getByRole('button', { name: 'Nova OS' }).click();

  // 1. Cliente (cadastrado dentro do assistente)
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.getByText('Escolha ou cadastre o cliente.')).toBeVisible();
  await page.getByRole('button', { name: 'Novo cliente' }).click();
  let dlg = page.getByRole('dialog', { name: 'Novo cliente' });
  await dlg.getByLabel(/^Nome completo/).fill('Ana Souza');
  await tb(dlg, 'WhatsApp').fill('11912345678');
  await dlg.getByRole('button', { name: 'Salvar' }).click();

  // 2. Equipamento
  await expect(page.getByText('Equipamentos de Ana Souza')).toBeVisible();
  await page.getByRole('button', { name: 'Novo equipamento' }).click();
  dlg = page.getByRole('dialog', { name: 'Novo equipamento' });
  await dlg.getByLabel(/^Tipo/).click();
  await page.getByRole('option', { name: 'Notebook', exact: true }).click();
  await tb(dlg, 'Marca').fill('Dell');
  await tb(dlg, 'Modelo').fill('Inspiron 15');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByRole('button', { name: /Dell Inspiron 15/, pressed: true })).toBeVisible();
  await page.getByRole('button', { name: 'Continuar' }).click();

  // 3. Defeito relatado
  await page.getByLabel(/^Defeito relatado pelo cliente/).fill('Não liga, fica com a luz piscando.');
  await page.getByRole('button', { name: 'Continuar' }).click();

  // 4. Avaliação e acessórios
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.getByText('Escolha o estado geral.')).toBeVisible();
  await page.getByLabel('Bom: pequenas marcas de uso').check();
  await page.getByLabel('Carregador').check();
  await page.getByRole('button', { name: 'Continuar' }).click();

  // 5. Fotos
  await page.getByRole('button', { name: 'Escolher fotos' }).click();
  await page.getByRole('button', { name: 'Continuar' }).click();

  // 6. Confirmar
  await page.screenshot({ path: 'test-results/41-os-confirmar.png' });
  await page.getByRole('button', { name: 'Abrir OS' }).click();
  await expect(page.getByRole('heading', { name: 'OS nº 1' })).toBeVisible();
  await expect(page.getByText('Aguardando avaliação').first()).toBeVisible();
  await page.getByRole('tab', { name: /Fotos/ }).click();
  await expect(page.getByRole('tab', { name: 'Fotos (1)' })).toBeVisible();

  // Status: aguardando avaliação → em avaliação
  await page.getByRole('button', { name: 'Em avaliação' }).click();
  dlg = page.getByRole('dialog', { name: 'Mudar status da OS nº 1' });
  await dlg.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByText('OS nº 1: Em avaliação.')).toBeVisible();

  // Laudo técnico com formatação
  await page.getByRole('tab', { name: /Defeito e laudo/ }).click();
  const laudo = page.getByRole('textbox', { name: 'Laudo técnico' });
  await laudo.click();
  await page.keyboard.type('Curto na placa-mãe, ');
  await page.getByRole('button', { name: 'Negrito' }).click();
  await page.keyboard.type('linha de 19V');
  await page.getByRole('button', { name: 'Negrito' }).click();
  await page.keyboard.type('.');
  await expect(laudo.locator('strong')).toHaveText('linha de 19V');
  await page.screenshot({ path: 'test-results/45-laudo.png' });
  await page.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(page.getByText('OS atualizada.')).toBeVisible();
  await page.getByRole('button', { name: 'Laudo em PDF' }).click();
  await expect(page.getByText('Laudo em PDF gerado e aberto.')).toBeVisible();
  const laudoPdf = (await app.evaluate(() => (globalThis as Record<string, unknown>).__opened as string[])).find((f) =>
    f.includes('Laudos'),
  )!;
  expect(existsSync(laudoPdf)).toBe(true);
  copyFileSync(laudoPdf, 'test-results/46-laudo.pdf');

  // Histórico imutável
  await page.getByRole('tab', { name: /Histórico/ }).click();
  await expect(page.getByText('Status: Aguardando avaliação → Em avaliação.')).toBeVisible();
  await expect(page.getByText('OS nº 1 aberta. Status: Aguardando avaliação.')).toBeVisible();
  await page.screenshot({ path: 'test-results/42-os-historico.png' });

  // Impressão (PDF guardado e aberto)
  await page.getByRole('button', { name: 'Imprimir OS' }).click();
  await expect(page.getByText('PDF da OS gerado e guardado na pasta OrdensServico.')).toBeVisible();
  const opened = await app.evaluate(() => (globalThis as Record<string, unknown>).__opened as string[]);
  const pdf = opened.find((f) => f.includes('OrdensServico'));
  expect(pdf).toBeTruthy();
  expect(existsSync(pdf!)).toBe(true);
  copyFileSync(pdf!, 'test-results/44-os.pdf');

  // Segunda OS do mesmo equipamento, a partir da tela do equipamento: aviso de OS em aberto
  await page.getByText('Abrir ficha').nth(1).click();
  await expect(page.getByRole('heading', { name: 'Dell Inspiron 15' })).toBeVisible();
  await page.getByRole('tab', { name: 'Ordens de serviço' }).click();
  await expect(page.getByRole('cell', { name: '1', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Nova OS' }).first().click();
  // Vindo da ficha, cliente e equipamento já estão escolhidos: começa no defeito, com o aviso
  await expect(page.getByText('Este equipamento já tem OS em aberto')).toBeVisible();
  await page.getByLabel(/^Defeito relatado pelo cliente/).fill('Teclado falhando.');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByLabel('Regular: desgaste visível').check();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByRole('button', { name: 'Abrir OS' }).click();
  await expect(page.getByRole('heading', { name: 'OS nº 2' })).toBeVisible();

  // Cancelamento exige justificativa
  await page.getByRole('button', { name: 'Cancelada' }).click();
  dlg = page.getByRole('dialog', { name: 'Cancelar a OS nº 2' });
  await expect(dlg.getByRole('button', { name: 'Cancelar OS' })).toBeDisabled();
  await dlg.getByLabel(/^Justificativa do cancelamento/).fill('Entrada duplicada por engano.');
  await dlg.getByRole('button', { name: 'Cancelar OS' }).click();
  await expect(page.getByText('Entrada duplicada por engano.').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Imprimir OS' })).toBeVisible();

  // Painel: cartões por status levam à lista filtrada
  await page.getByLabel('Início').first().click();
  await expect(page.getByRole('button', { name: 'Em avaliação: 1' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancelada: 1' })).toBeVisible();
  await page.screenshot({ path: 'test-results/43-inicio-os.png' });
  await page.getByRole('button', { name: 'Em avaliação: 1' }).click();
  await expect(page.getByRole('heading', { name: 'Ordens de Serviço' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Ana Souza' })).toHaveCount(1);
  await expect(page.getByRole('cell', { name: '1', exact: true })).toBeVisible();

  // Busca pelo número
  await page.getByLabel('Ordens de Serviço').first().click();
  await page.getByRole('textbox').first().fill('2');
  await expect(page.getByRole('cell', { name: '2', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: '1', exact: true })).toHaveCount(0);

  await app.close();
});
