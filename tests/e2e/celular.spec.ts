import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makePng } from './helpers';

const appDir = join(import.meta.dirname, '..', '..', 'apps', 'desktop');
let base: string;
const PORT = 18455;

async function launch(): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    // "enova-celular" aponta para este computador, mas o navegador o trata como no celular
    // (http numa rede, página não segura), igual a http://192.168.x.x.
    args: [appDir, '--host-resolver-rules=MAP enova-celular 127.0.0.1', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])],
    env: { ...process.env, ENOVA_DATA_DIR: join(base, 'dados'), ENOVA_USER_DATA: join(base, 'perfil'), ELECTRON_RENDERER_URL: '' },
  });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return { app, page };
}

const tb = (scope: Page | ReturnType<Page['getByRole']>, name: string) => scope.getByRole('textbox', { name, exact: true });

test.beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'enova-e2e-celular-'));
});
test.afterAll(() => rmSync(base, { recursive: true, force: true }));

test('celular no Wi-Fi da loja: login, abrir OS com fotos, consultar e incluir foto em OS aberta', async () => {
  const { app, page } = await launch();
  const foto1 = join(base, 'camera1.png');
  const foto2 = join(base, 'camera2.png');
  makePng(foto1, 1200, 900, [200, 60, 40]);
  makePng(foto2, 900, 1200, [40, 60, 200]);

  await page.getByLabel('Nome completo').fill('Scharlles Teste');
  await page.getByLabel('Usuário de acesso').fill('admin');
  await page.getByLabel(/^Senha/).fill('1234');
  await page.getByLabel('Confirmar senha').fill('1234');
  await page.getByRole('button', { name: 'Cadastrar administrador' }).click();
  await expect(page.getByRole('heading', { name: 'Olá, Scharlles' })).toBeVisible();

  // Configurações › Celular: liga o acesso
  await page.getByLabel('Configurações').first().click();
  await page.getByRole('tab', { name: 'Celular' }).click();
  await page.getByRole('textbox', { name: 'Porta' }).fill(String(PORT));
  await page.getByLabel('Ligar o acesso pelo celular').check();
  await expect(page.getByText('Acesso pelo celular ligado.')).toBeVisible();
  await page.screenshot({ path: 'test-results/90-celular-config.png' });

  // Celular (Chrome no Android)
  // Uma janela separada, sem a ponte do Windows, com tamanho e navegador de celular.
  const opened = app.waitForEvent('window');
  await app.evaluate(({ BrowserWindow }, port) => {
    const w = new BrowserWindow({ width: 412, height: 915, show: true, webPreferences: { sandbox: true, contextIsolation: true } });
    w.webContents.setUserAgent(
      'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
    );
    void w.loadURL(`http://enova-celular:${port}/`);
  }, PORT);
  const m = await opened;
  await m.waitForLoadState('domcontentloaded');
  expect(await m.evaluate(() => window.isSecureContext)).toBe(false);
  await m.getByLabel('Usuário ou e-mail').fill('admin');
  await m.getByLabel('Senha').fill('1234');
  await m.getByRole('button', { name: 'Entrar' }).click();
  await expect(m.getByRole('heading', { name: 'Ordens de Serviço' })).toBeVisible();

  // Nova OS pelo celular
  await m.screenshot({ path: 'test-results/89-celular-inicio.png' });
  await m.getByRole('button', { name: 'Nova OS' }).first().click();
  await m.getByRole('button', { name: 'Novo cliente' }).click();
  let dlg = m.getByRole('dialog', { name: 'Novo cliente' });
  await dlg.getByLabel(/^Nome completo/).fill('Bruna Celular');
  await tb(dlg, 'WhatsApp').fill('11912345678');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await m.getByRole('button', { name: 'Novo equipamento' }).click();
  dlg = m.getByRole('dialog', { name: 'Novo equipamento' });
  await dlg.getByLabel(/^Tipo/).click();
  await m.getByRole('option', { name: 'Notebook', exact: true }).click();
  await tb(dlg, 'Marca').fill('Lenovo');
  await tb(dlg, 'Modelo').fill('IdeaPad 3');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(m.getByRole('button', { name: /Lenovo IdeaPad 3/, pressed: true })).toBeVisible();
  await m.getByRole('button', { name: 'Continuar' }).click();
  await m.getByLabel(/^Defeito relatado pelo cliente/).fill('Tela piscando.');
  await m.getByRole('button', { name: 'Continuar' }).click();
  await m.getByLabel('Bom: pequenas marcas de uso').check();
  await m.getByLabel('Carregador').check();
  await m.getByRole('button', { name: 'Continuar' }).click();
  const chooser = m.waitForEvent('filechooser');
  await m.getByRole('button', { name: 'Escolher fotos' }).click();
  await (await chooser).setFiles([foto1, foto2]);
  await expect(m.locator('img[src^="data:image/jpeg"]')).toHaveCount(2);
  await m.screenshot({ path: 'test-results/91-celular-fotos.png' });
  // O navegador do celular recarrega a página ao sair do app: a OS em andamento volta como estava.
  await m.reload();
  await expect(m.getByText('OS em andamento recuperada')).toBeVisible();
  await expect(m.locator('img[src^="data:image/jpeg"]')).toHaveCount(2);
  await m.getByRole('button', { name: 'Continuar' }).click();
  await expect(m.getByText('Tela piscando.')).toBeVisible();
  await m.getByRole('button', { name: 'Abrir OS' }).click();
  await expect(m.getByRole('heading', { name: 'OS nº 1' })).toBeVisible();
  await m.getByRole('tab', { name: /Fotos/ }).click();
  await expect(m.getByRole('tab', { name: 'Fotos (2)' })).toBeVisible();
  await m.screenshot({ path: 'test-results/92-celular-os.png' });

  // Foto a mais numa OS já aberta
  const chooser2 = m.waitForEvent('filechooser');
  await m.getByRole('button', { name: 'Adicionar fotos' }).click();
  await (await chooser2).setFiles([foto1]);
  dlg = m.getByRole('dialog', { name: 'Adicionar fotos' });
  await dlg.getByRole('button', { name: /^Salvar 1 foto/ }).click();
  await expect(m.getByRole('tab', { name: 'Fotos (3)' })).toBeVisible();

  // Lista de OS no celular
  await m.getByRole('button', { name: 'Menu' }).click();
  await m.locator('.enova-nav-link', { hasText: 'Ordens de Serviço' }).click();
  await expect(m.getByText('Bruna Celular').first()).toBeVisible();
  await m.waitForTimeout(500);
  await m.screenshot({ path: 'test-results/93-celular-lista.png' });
  // Abrir a OS pela lista e mudar o status pelo celular
  await m.getByText('OS nº 1').click();
  await expect(m.getByRole('heading', { name: 'OS nº 1' })).toBeVisible();
  // O atalho da tela inicial abre o começo do ENOVA: volta para a OS que estava aberta.
  await m.goto(m.url().split('#')[0]);
  await expect(m.getByRole('heading', { name: 'OS nº 1' })).toBeVisible();
  await m.getByRole('button', { name: 'Em avaliação' }).click();
  await m.getByRole('dialog', { name: 'Mudar status da OS nº 1' }).getByRole('button', { name: 'Confirmar' }).click();
  await expect(m.getByText('OS nº 1: Em avaliação.')).toBeVisible();

  // O computador vê a OS aberta pelo celular
  await page.getByLabel('Ordens de Serviço').first().click();
  await expect(page.getByText('Bruna Celular').first()).toBeVisible();

  // Funções do computador ficam bloqueadas para o celular
  const denied = await m.evaluate(async () => {
    const r = await fetch('./api/call', { method: 'POST', body: JSON.stringify({ name: 'backup.list', input: {} }) });
    return (await r.json()) as { ok: boolean };
  });
  expect(denied.ok).toBe(false);
  const badPath = await m.evaluate(async () => {
    const token = localStorage.getItem('enova-celular-token');
    const r = await fetch('./api/call', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        name: 'orders.addAttachments',
        input: { id: '00000000-0000-0000-0000-000000000000', filePaths: ['C:\\\\Windows\\\\win.ini'] },
      }),
    });
    return (await r.json()) as { ok: boolean; error?: { message: string } };
  });
  expect(badPath.ok).toBe(false);
  expect(badPath.error?.message).toMatch(/só pode usar arquivos enviados/);

  await app.close();
});
