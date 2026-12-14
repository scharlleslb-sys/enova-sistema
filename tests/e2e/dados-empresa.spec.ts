import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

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

/** Gera um PNG simples (retângulo verde 400×120) para simular a logo. */
function makePng(path: string, w = 400, h = 120) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 255]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, Buffer.from([26, 150, 61]))]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  writeFileSync(
    path,
    Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]),
  );
}

const tb = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });

test.beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'enova-e2e-empresa-'));
});
test.afterAll(() => rmSync(base, { recursive: true, force: true }));

test('dados da empresa, logo, cor da marca, modelo de documento e alertas do Início', async () => {
  let { app, page } = await launch();
  const logoPath = join(base, 'logo-enova.png');
  makePng(logoPath);

  // Janela de arquivo e abertura do PDF são do sistema operacional: simuladas aqui.
  await app.evaluate(({ dialog, shell }, p) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [p] })) as typeof dialog.showOpenDialog;
    (globalThis as Record<string, unknown>).__opened = [];
    shell.openPath = (async (f: string) => {
      ((globalThis as Record<string, unknown>).__opened as string[]).push(f);
      return '';
    }) as typeof shell.openPath;
  }, logoPath);

  await page.getByLabel('Nome completo').fill('Scharlles Teste');
  await page.getByLabel('Usuário de acesso').fill('admin');
  await page.getByLabel(/^Senha/).fill('Senha1234');
  await page.getByLabel('Confirmar senha').fill('Senha1234');
  await page.getByRole('button', { name: 'Cadastrar administrador' }).click();
  await expect(page.getByRole('heading', { name: 'Olá, Scharlles' })).toBeVisible();

  // Alertas reais no Início
  await expect(page.getByRole('link', { name: 'Dados da Empresa não cadastrados' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Nenhum backup feito' })).toBeVisible();
  await page.screenshot({ path: 'test-results/10-inicio-alertas.png' });

  // O alerta leva direto à aba Dados da Empresa
  await page.getByRole('link', { name: 'Dados da Empresa não cadastrados' }).click();
  await expect(page.getByRole('tab', { name: 'Dados da Empresa', selected: true })).toBeVisible();

  // Validação: CNPJ inválido é recusado
  await page.getByLabel('Razão social').fill('Enova Informática LTDA');
  await tb(page, 'CPF ou CNPJ').fill('11111111111111');
  await page.getByRole('button', { name: 'Salvar dados da empresa' }).click();
  await expect(page.getByText('CPF ou CNPJ inválido.')).toBeVisible();

  // Máscaras e dados válidos
  await tb(page, 'CPF ou CNPJ').fill('11222333000181');
  await expect(tb(page, 'CPF ou CNPJ')).toHaveValue('11.222.333/0001-81');
  await tb(page, 'Nome fantasia').fill('Enova Informática');
  await tb(page, 'Telefone').fill('11987654321');
  await expect(tb(page, 'Telefone')).toHaveValue('(11) 98765-4321');
  await tb(page, 'E-mail').fill('contato@enova.test');
  await tb(page, 'CEP').fill('01001000');
  await tb(page, 'Rua').fill('Praça da Sé');
  await tb(page, 'Número').fill('100');
  await tb(page, 'Cidade').fill('São Paulo');
  await tb(page, 'Garantia padrão (dias)').fill('90');
  await tb(page, 'Mensagem padrão dos documentos').fill('Obrigado pela preferência!');
  await tb(page, 'Cor da marca').fill('#0a7a3b');
  await page.getByRole('button', { name: 'Salvar dados da empresa' }).click();
  await expect(page.getByText('Dados da empresa salvos.')).toBeVisible();

  // A cor da marca passa a valer na tela
  const primary = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--mantine-color-enova-7').trim());
  expect(primary.toLowerCase()).toBe('#0a7a3b');

  // Logo: escolher, pré-visualizar, salvar
  await page.getByRole('button', { name: 'Inserir logo' }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg.getByText('400 × 120 px')).toBeVisible();
  await page.screenshot({ path: 'test-results/11-logo-previa.png' });
  await dlg.getByRole('button', { name: 'Salvar imagem' }).click();
  await expect(page.getByText('Imagem (logo) salva.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Trocar logo' })).toBeVisible();
  expect(existsSync(join(base, 'dados', 'Empresa'))).toBe(true);
  // A logo aparece no menu lateral
  await expect(page.locator('.enova-logo-chip img')).toBeVisible();
  await page.screenshot({ path: 'test-results/12-dados-empresa.png', fullPage: true });

  // Pré-visualização do modelo de documento gera um PDF de verdade
  await page.getByRole('button', { name: 'Pré-visualizar modelo' }).click();
  await expect
    .poll(async () => (await app.evaluate(() => (globalThis as Record<string, unknown>).__opened as string[])).length, { timeout: 20_000 })
    .toBe(1);
  const [pdf] = await app.evaluate(() => (globalThis as Record<string, unknown>).__opened as string[]);
  const bytes = readFileSync(pdf!);
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  expect(bytes.length).toBeGreaterThan(2000);
  writeFileSync('test-results/14-modelo.pdf', bytes);

  // No Início, o alerta da empresa some; o de backup continua
  await page.getByLabel('Início').first().click();
  await expect(page.getByRole('link', { name: 'Nenhum backup feito' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Dados da Empresa não cadastrados' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Logo não cadastrada' })).toHaveCount(0);
  await expect(page.getByText('Enova Informática · situação atual do sistema.')).toBeVisible();

  // Tudo continua depois de reabrir: logo na tela de login e dados salvos
  await app.close();
  ({ app, page } = await launch());
  await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible();
  await expect(page.locator('.enova-logo-chip img')).toBeVisible();
  await page.screenshot({ path: 'test-results/13-login-com-logo.png' });
  await page.getByLabel('Usuário ou e-mail').fill('admin');
  await page.getByLabel('Senha').fill('Senha1234');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.getByLabel('Configurações').first().click();
  await expect(page.getByLabel('Razão social')).toHaveValue('Enova Informática LTDA');
  await expect(tb(page, 'CPF ou CNPJ')).toHaveValue('11.222.333/0001-81');
  await app.close();
});
