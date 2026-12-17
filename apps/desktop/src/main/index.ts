import { app, BrowserWindow, dialog, Menu, shell } from 'electron';
import { setupContextMenu } from './context-menu';
import { join } from 'node:path';
import { readConfig, writeConfig } from './config';
import { registerIpc, setDevServerUrl } from './ipc';
import { log, setLogDir } from './log';
import { startRuntime, type Runtime } from './runtime';
import { SessionStore } from './session-store';
import { startMobileServer, stopMobileServer } from './mobile-server';

let mainWindow: BrowserWindow | null = null;
let runtime: Runtime | null = null;

// Testes automáticos usam um perfil separado.
if (process.env.ENOVA_USER_DATA) app.setPath('userData', process.env.ENOVA_USER_DATA);

if (!app.requestSingleInstanceLock()) {
  // Só uma instância do ENOVA por computador, para proteger o banco.
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  void main();
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    title: 'ENOVA — Sistema de Gestão de Assistência Técnica',
    backgroundColor: '#F4F6F8',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });
  setupContextMenu(win);
  win.once('ready-to-show', () => {
    win.maximize();
    win.show();
  });
  // Links externos abrem no navegador; a janela do sistema nunca navega para fora.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://') && !(process.env.ELECTRON_RENDERER_URL && url.startsWith(process.env.ELECTRON_RENDERER_URL)))
      e.preventDefault();
  });

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    setDevServerUrl(process.env.ELECTRON_RENDERER_URL);
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'));
  }
  return win;
}

async function main(): Promise<void> {
  await app.whenReady();
  Menu.setApplicationMenu(null);
  app.setAppUserModelId('br.com.enovainformatica.sistema');

  const config = readConfig();
  setLogDir(join(config.dataDir, 'Logs'));
  log.info(`ENOVA ${app.getVersion()} iniciando. Pasta de dados: ${config.dataDir}`);

  try {
    runtime = await startRuntime(config.dataDir);
    writeConfig(config);
  } catch (e) {
    log.error('Falha ao abrir o banco de dados', e);
    dialog.showErrorBox(
      'ENOVA',
      `Não foi possível abrir os dados do sistema em:\n${config.dataDir}\n\n${(e as Error).message}\n\nNenhum dado foi apagado. Verifique se a pasta existe e se há outro programa usando o banco.`,
    );
    app.exit(1);
    return;
  }

  const store = new SessionStore();
  store.restore();
  registerIpc(
    () => runtime!,
    store,
    () => mainWindow,
  );
  mainWindow = createWindow();
  void startMobileServer(() => runtime!);

  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => {
    void stopMobileServer();
    // Garantia: se algo segurar o processo, sai mesmo assim (o instalador espera o ENOVA fechar).
    setTimeout(() => app.exit(0), 8000).unref();
    try {
      runtime?.close();
    } catch {
      /* já fechado */
    }
  });
}

process.on('uncaughtException', (e) => log.error('Exceção não tratada', e));
process.on('unhandledRejection', (e) => log.error('Promessa rejeitada sem tratamento', e));
