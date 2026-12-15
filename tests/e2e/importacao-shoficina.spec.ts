import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/*
 * Usa o backup real do SHOficina, que não vai para o repositório (dados de clientes):
 * SH_BACKUP=/caminho/SHBackup.zip npx playwright test tests/e2e/importacao-shoficina.spec.ts
 */
const backup = process.env.SH_BACKUP ?? '';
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

test.skip(!backup || !existsSync(backup), 'Sem o backup real do SHOficina (SH_BACKUP).');
test.beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'enova-e2e-sh-'));
});
test.afterAll(() => rmSync(base, { recursive: true, force: true }));

test('importa o backup do SHOficina apagando os dados de teste', async () => {
  test.setTimeout(240_000);
  const { app, page } = await launch();
  await app.evaluate(({ dialog, shell }, p) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [p] })) as typeof dialog.showOpenDialog;
    const g = globalThis as Record<string, unknown>;
    g.__opened = [];
    shell.openPath = (async (f: string) => {
      (g.__opened as string[]).push(f);
      return '';
    }) as typeof shell.openPath;
  }, backup);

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

  // Um cliente de teste, para cair na regra de apagar os dados de teste
  await page.getByLabel('Clientes').first().click();
  await page.getByRole('button', { name: 'Novo cliente' }).click();
  const dlg = page.getByRole('dialog', { name: 'Novo cliente' });
  await dlg.getByLabel(/^Nome completo/).fill('Cliente de Teste');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(dlg).toBeHidden();

  await page.getByLabel('Configurações').first().click();
  await page.getByRole('tab', { name: 'Importar do SHOficina' }).click();
  await page.getByRole('button', { name: 'Escolher arquivo' }).click();
  await expect(page.getByText('Prévia: o que vai entrar')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('O ENOVA já tem dados')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Importar agora' })).toBeDisabled();
  await page.screenshot({ path: 'test-results/sh-01-previa.png', fullPage: true });
  await page.getByLabel('Apagar os dados de teste antes de importar').check();
  await page.getByLabel('Digite APAGAR para confirmar').fill('APAGAR');
  await page.getByRole('button', { name: 'Importar agora' }).click();
  await expect(page.getByText('Importação concluída')).toBeVisible({ timeout: 180_000 });
  await page.screenshot({ path: 'test-results/sh-02-concluida.png', fullPage: true });
  await page.getByRole('button', { name: 'Abrir relatório da migração (PDF)' }).click();
  await expect.poll(() => app.evaluate(() => ((globalThis as Record<string, unknown>).__opened as string[]).length)).toBe(1);

  // Clientes de teste saíram; OS importadas aparecem com os números do SHOficina
  await page.getByLabel('Clientes').first().click();
  await page.getByPlaceholder('Pesquisar cliente').fill('Cliente de Teste');
  await expect(page.getByText('Nenhum cliente encontrado')).toBeVisible();
  await page.getByLabel('Ordens de Serviço').first().click();
  await page.getByPlaceholder('Pesquisar OS').fill('572');
  await page.getByRole('row').filter({ hasText: '572' }).first().click();
  await expect(page.getByText(/OS nº 572/).first()).toBeVisible();
  await page.screenshot({ path: 'test-results/sh-03-os-572.png', fullPage: true });
  await page.getByLabel('Caixa').first().click();
  await expect(page.getByText(/Previsão de entrada/).first()).toBeVisible();
  await page.screenshot({ path: 'test-results/sh-04-caixa.png', fullPage: true });
  await app.close();
});
