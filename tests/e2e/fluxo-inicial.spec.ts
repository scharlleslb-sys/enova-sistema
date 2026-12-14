import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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

test.beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'enova-e2e-'));
});
test.afterAll(() => rmSync(base, { recursive: true, force: true }));

test('configuração inicial, usuários, permissões e backup', async () => {
  let { app, page } = await launch();

  // 1. Configuração inicial
  await expect(page.getByRole('heading', { name: 'Configuração inicial' })).toBeVisible();
  await page.getByLabel('Nome completo').fill('Scharlles Teste');
  await page.getByLabel('Usuário de acesso').fill('admin');
  await page.getByLabel(/^Senha/).fill('Senha1234');
  await page.getByLabel('Confirmar senha').fill('Senha1234');
  await page.getByRole('button', { name: 'Cadastrar administrador' }).click();
  await expect(page.getByRole('heading', { name: 'Olá, Scharlles' })).toBeVisible();
  await page.screenshot({ path: 'test-results/01-inicio.png' });

  // 2. Cadastra funcionária com permissão só de clientes
  await page.getByRole('link', { name: 'Usuários' }).or(page.getByLabel('Usuários')).first().click();
  await page.getByRole('button', { name: 'Novo usuário' }).click();
  const modal = page.getByRole('dialog');
  await modal.getByLabel('Nome completo').fill('Maria Técnica');
  await modal.getByLabel('Usuário de acesso').fill('maria');
  await modal.getByLabel('Senha provisória').fill('Inicial123');
  await page.screenshot({ path: 'test-results/02-novo-usuario.png' });
  await modal.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByRole('cell', { name: 'Maria Técnica', exact: true })).toBeVisible();
  await page.screenshot({ path: 'test-results/03-usuarios.png' });

  // 3. Backup manual
  await page.getByLabel('Configurações').first().click();
  await page.getByRole('tab', { name: 'Backup' }).click();
  await page.getByRole('button', { name: 'Fazer backup' }).click();
  await expect(page.getByText('Backup gerado e verificado')).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Manual', exact: true })).toBeVisible();
  await page.screenshot({ path: 'test-results/04-backup.png' });
  expect(readdirSync(join(base, 'dados', 'Backups')).some((f) => f.endsWith('.enova'))).toBe(true);

  // 4. Histórico de atividades
  await page.getByRole('tab', { name: 'Histórico de atividades' }).click();
  await expect(page.getByText('Cadastrou o usuário Maria Técnica (maria).')).toBeVisible();

  // 5. Sai e entra como Maria: troca de senha obrigatória e menu restrito
  await page.getByRole('button', { name: /Scharlles Teste/ }).click();
  await page.getByRole('menuitem', { name: 'Sair' }).click();
  await page.getByLabel('Usuário ou e-mail').fill('maria');
  await page.getByLabel('Senha').fill('Inicial123');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Defina sua senha' })).toBeVisible();
  await page.getByLabel('Senha atual').fill('Inicial123');
  await page.getByLabel(/^Nova senha/).fill('Maria2026x');
  await page.getByLabel('Confirmar nova senha').fill('Maria2026x');
  await page.getByRole('button', { name: 'Alterar senha' }).click();
  await expect(page.getByRole('heading', { name: 'Olá, Maria' })).toBeVisible();
  await expect(page.getByLabel('Usuários')).toHaveCount(0);

  // 6. Os dados continuam após fechar e reabrir o programa
  await app.close();
  ({ app, page } = await launch());
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await page.getByLabel('Usuário ou e-mail').fill('admin');
  await page.getByLabel('Senha').fill('errada');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByText('Usuário ou senha inválidos.')).toBeVisible();
  await page.getByLabel('Senha').fill('Senha1234');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Olá, Scharlles' })).toBeVisible();
  await app.close();
});
