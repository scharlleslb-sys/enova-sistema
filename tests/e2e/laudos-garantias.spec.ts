import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
  base = mkdtempSync(join(tmpdir(), 'enova-e2e-laudos-'));
});
test.afterAll(() => rmSync(base, { recursive: true, force: true }));

test('laudos e garantias: laudo pela OS, emissão trava o laudo, garantia avulsa com solicitação e parecer', async () => {
  const { app, page } = await launch();
  await stubDialogs(app, []);

  await page.getByLabel('Nome completo').fill('Scharlles Teste');
  await page.getByLabel('Usuário de acesso').fill('admin');
  await page.getByLabel(/^Senha/).fill('1234');
  await page.getByLabel('Confirmar senha').fill('1234');
  await page.getByRole('button', { name: 'Cadastrar administrador' }).click();
  await expect(page.getByRole('heading', { name: 'Olá, Scharlles' })).toBeVisible();

  // OS
  await page.getByRole('button', { name: 'Nova OS' }).click();
  await page.getByRole('button', { name: 'Novo cliente' }).click();
  let dlg = page.getByRole('dialog', { name: 'Novo cliente' });
  await dlg.getByLabel(/^Nome completo/).fill('Paula Reis');
  await dlg.getByRole('textbox', { name: 'WhatsApp', exact: true }).fill('18996001234');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await page.getByRole('button', { name: 'Novo equipamento' }).click();
  dlg = page.getByRole('dialog', { name: 'Novo equipamento' });
  await dlg.getByLabel(/^Tipo/).click();
  await page.getByRole('option', { name: 'Notebook', exact: true }).click();
  await dlg.getByRole('textbox', { name: 'Marca', exact: true }).fill('Lenovo');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByLabel(/^Defeito relatado pelo cliente/).fill('Não liga.');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByLabel('Bom: pequenas marcas de uso').check();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByRole('button', { name: 'Abrir OS' }).click();
  await expect(page.getByRole('heading', { name: 'OS nº 1' })).toBeVisible();

  // Anexo em PDF na OS
  const pdfPath = join(base, 'Nota fiscal.pdf');
  writeFileSync(pdfPath, '%PDF-1.4\n%teste\n');
  await stubDialogs(app, [pdfPath]);
  await page.getByRole('tab', { name: /^Anexos/ }).click();
  await page.getByRole('button', { name: 'Anexar PDF ou documento' }).click();
  await page.getByRole('dialog', { name: 'Anexar documentos' }).getByRole('button', { name: 'Anexar 1 arquivo(s)' }).click();
  await expect(page.getByText('1 arquivo(s) anexado(s) à OS.')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Anexos (1)' })).toBeVisible();
  await page.getByRole('button', { name: 'Abrir Nota fiscal.pdf' }).click();
  await expect
    .poll(async () => (await app.evaluate(() => (globalThis as Record<string, unknown>).__opened as string[])).at(-1))
    .toMatch(/OS-1.*\.pdf$/);

  // Entrega: parecer técnico, valores e termo de entrega
  for (const st of ['Em avaliação', 'Serviço em andamento', 'Serviço concluído', 'Pronta para retirada']) {
    await page.getByRole('button', { name: st, exact: true }).click();
    await page.getByRole('dialog', { name: 'Mudar status da OS nº 1' }).getByRole('button', { name: 'Confirmar' }).click();
    await expect(page.getByText(`OS nº 1: ${st}.`)).toBeVisible();
  }
  await page.getByRole('button', { name: 'Entregue', exact: true }).click();
  dlg = page.getByRole('dialog', { name: 'Entregar a OS nº 1' });
  await expect(dlg.getByText('Todos os valores foram acertados.')).toBeVisible();
  await dlg.getByLabel(/^Parecer técnico de entrega/).fill('Equipamento testado e funcionando.');
  await page.screenshot({ path: 'test-results/90-entrega.png' });
  await dlg.getByRole('button', { name: 'Entregar e gerar termo' }).click();
  // Sem os Dados da Empresa a OS é entregue, mas o termo avisa o que falta
  await expect(page.getByText(/^OS nº 1 entregue, mas o termo de entrega não foi gerado: Cadastre os Dados da Empresa/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Termo de entrega' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Laudos e garantias' })).toHaveCount(0);

  // Laudo técnico avulso pelo menu
  await page.getByLabel('Laudos').first().click();
  await page.getByRole('button', { name: 'Novo laudo' }).click();
  dlg = page.getByRole('dialog', { name: 'Novo laudo técnico' });
  await dlg.getByLabel(/^Cliente/).fill('Paula');
  await page.getByRole('option', { name: /Paula Reis/ }).click();
  await dlg.getByLabel('Equipamento').click();
  await page.getByRole('option', { name: /Lenovo/ }).click();
  await dlg.getByRole('button', { name: 'Criar laudo' }).click();
  await expect(page.getByRole('heading', { name: 'Laudo técnico nº 1' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Diagnóstico' }).fill('Curto no circuito de carga.');
  await page.getByRole('textbox', { name: 'Parecer técnico' }).fill('Reparo viável com troca do CI de carga.');
  await page.getByRole('button', { name: 'Salvar rascunho' }).click();
  await expect(page.getByText('Laudo salvo.')).toBeVisible();
  await page.getByRole('button', { name: 'Emitir laudo' }).click();
  await expect(page.getByText('Laudo nº 1 emitido.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Emitir laudo' })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/91-laudo-emitido.png' });
  await page.getByRole('button', { name: 'Laudo em PDF' }).click();
  await expect(page.getByText('Cadastre os Dados da Empresa em Configurações antes de emitir documentos.')).toBeVisible();

  // Laudo pelo WhatsApp: sem o PDF (empresa não cadastrada), o WhatsApp não abre e o erro aparece
  await app.evaluate(({ shell }) => {
    const g = globalThis as Record<string, unknown>;
    g.__external = [];
    shell.openExternal = (async (u: string) => {
      (g.__external as string[]).push(u);
    }) as typeof shell.openExternal;
  });
  await page.getByRole('button', { name: 'WhatsApp' }).click();
  const wa = page.getByRole('dialog', { name: 'WhatsApp para Paula Reis' });
  await expect(wa.getByText(/gera o PDF do laudo e mostra o arquivo selecionado na pasta/)).toBeVisible();
  await expect(wa.getByLabel('Texto')).toHaveValue(/Segue o laudo técnico nº 1/);
  await wa.getByRole('button', { name: 'Abrir no WhatsApp' }).click();
  await expect(page.getByText('Cadastre os Dados da Empresa em Configurações antes de emitir documentos.').last()).toBeVisible();
  expect(await app.evaluate(() => (globalThis as Record<string, unknown>).__external as string[])).toEqual([]);
  await wa.getByRole('button', { name: 'Voltar' }).click();

  await page.getByLabel('Laudos').first().click();
  await expect(page.getByRole('table', { name: 'Laudos técnicos' }).getByText('Paula Reis')).toBeVisible();

  // Garantia avulsa
  await page.getByLabel('Garantias').first().click();
  await page.getByRole('button', { name: 'Nova garantia' }).click();
  dlg = page.getByRole('dialog', { name: 'Nova garantia' });
  await dlg.getByLabel(/^Cliente/).fill('Paula');
  await page.getByRole('option', { name: /Paula Reis/ }).click();
  await dlg.getByLabel(/^Serviço ou produto coberto/).fill('Troca do CI de carga');
  await dlg.getByLabel('Prazo (dias)').fill('90');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText(/^Garantia nº 1 salva. Vence em/)).toBeVisible();

  await page
    .getByRole('row', { name: /Garantia nº 1|Troca do CI de carga/ })
    .first()
    .click();
  dlg = page.getByRole('dialog', { name: 'Garantia nº 1' });
  await dlg.getByLabel(/^Nova solicitação/).fill('Voltou a não carregar.');
  await dlg.getByRole('button', { name: 'Registrar solicitação' }).click();
  await expect(page.getByText('Solicitação registrada. Garantia em análise.')).toBeVisible();
  await dlg.getByLabel('Parecer').click();
  await page.getByRole('option', { name: /^Procedente/ }).click();
  await dlg.getByLabel('O que foi feito / motivo').fill('CI trocado novamente sem custo.');
  await dlg.getByRole('button', { name: 'Concluir com parecer' }).click();
  await expect(page.getByText('Parecer registrado.')).toBeVisible();
  await page.screenshot({ path: 'test-results/92-garantia.png' });

  // Relatórios (Etapa 10)
  await page.keyboard.press('Escape');
  await page.getByLabel('Relatórios').first().click();
  await expect(page.getByRole('heading', { name: 'Relatórios' })).toBeVisible();
  await expect(page.getByText('Nenhum registro encontrado com esses filtros.')).toBeVisible(); // nada recebido ainda
  await page.getByLabel('Relatório', { exact: true }).first().click();
  await page.getByRole('option', { name: 'Ordens de serviço' }).click();
  const tabela = page.getByRole('table', { name: 'Ordens de serviço' });
  await expect(tabela.getByRole('cell', { name: 'Paula Reis' })).toBeVisible();
  await expect(tabela.getByText('Totais (1)')).toBeVisible();
  await page.getByRole('button', { name: 'Planilha (Excel)' }).click();
  await expect(page.getByText('Planilha gerada e guardada na pasta Relatorios. Ela abre no Excel.')).toBeVisible();
  const opened = await app.evaluate(() => (globalThis as Record<string, unknown>).__opened as string[]);
  expect(opened.at(-1)).toMatch(/relatorio-os-.*\.csv$/);
  await page.getByLabel('Relatório', { exact: true }).first().click();
  await page.getByRole('option', { name: 'Laudos técnicos' }).click();
  await expect(page.getByRole('table', { name: 'Laudos técnicos' }).getByRole('cell', { name: 'Emitido' })).toBeVisible();
  await page.screenshot({ path: 'test-results/93-relatorios.png' });

  await app.close();
});
