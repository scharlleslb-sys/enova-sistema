import { app } from 'electron';
import electronUpdater from 'electron-updater';
import type { UpdateStatusDTO } from '@enova/contracts';
import { log } from './log';
import { stopMobileServer } from './mobile-server';

/*
 * Atualização automática. Os instaladores ficam no repositório público scharlleslb-sys/enova-atualizacoes
 * (só os arquivos de instalação; o código continua privado). Nada é baixado sem o usuário pedir.
 * A pasta de dados (C:\ENOVA\Dados) fica fora da pasta do programa e não é tocada pela atualização.
 */
const { autoUpdater } = electronUpdater;

let status: UpdateStatusDTO = {
  state: 'idle',
  currentVersion: '',
  availableVersion: null,
  notes: null,
  percent: null,
  error: null,
  checkedAt: null,
};
let wired = false;

function set(patch: Partial<UpdateStatusDTO>) {
  status = { ...status, ...patch };
}

function wire() {
  if (wired) return;
  wired = true;
  status.currentVersion = app.getVersion();
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.logger = {
    info: (m: unknown) => log.info(`Atualização: ${String(m)}`),
    warn: (m: unknown) => log.warn(`Atualização: ${String(m)}`),
    error: (m: unknown) => log.error(`Atualização: ${String(m)}`),
    debug: () => undefined,
  };
  autoUpdater.on('checking-for-update', () => set({ state: 'checking', error: null }));
  autoUpdater.on('update-available', (i) =>
    set({
      state: 'available',
      availableVersion: i.version,
      notes: typeof i.releaseNotes === 'string' ? i.releaseNotes : null,
      checkedAt: new Date().toISOString(),
    }),
  );
  autoUpdater.on('update-not-available', () => set({ state: 'up_to_date', availableVersion: null, checkedAt: new Date().toISOString() }));
  autoUpdater.on('download-progress', (p) => set({ state: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (i) => set({ state: 'downloaded', availableVersion: i.version, percent: 100 }));
  autoUpdater.on('error', (e) => {
    log.warn('Atualização: erro', e);
    set({
      state: 'error',
      percent: null,
      error: /ENOTFOUND|ETIMEDOUT|ECONNRESET|net::|getaddrinfo/i.test(String(e?.message))
        ? 'Sem internet ou o servidor de atualizações não respondeu. Tente de novo mais tarde.'
        : 'Não foi possível verificar ou baixar a atualização agora.',
    });
  });
}

/** Em modo de desenvolvimento ou nos testes não há atualização. */
export function updatesEnabled() {
  return app.isPackaged && !process.env.ENOVA_DATA_DIR;
}

export function updateStatus(): UpdateStatusDTO {
  wire();
  return updatesEnabled() ? status : { ...status, state: 'disabled' };
}

export async function checkForUpdates(): Promise<UpdateStatusDTO> {
  wire();
  if (!updatesEnabled()) return updateStatus();
  if (status.state === 'downloading' || status.state === 'downloaded') return status;
  try {
    await autoUpdater.checkForUpdates();
  } catch {
    // o evento 'error' já registrou a mensagem
  }
  return status;
}

export async function downloadUpdate(): Promise<UpdateStatusDTO> {
  wire();
  if (status.state !== 'available' && status.state !== 'error') return status;
  set({ state: 'downloading', percent: 0, error: null });
  autoUpdater.downloadUpdate().catch(() => undefined);
  return status;
}

/** Fecha o ENOVA, instala a nova versão e abre de novo. */
export function installUpdate() {
  if (status.state !== 'downloaded') return false;
  // Desliga o acesso pelo celular antes, para o ENOVA fechar na hora e o instalador não ficar esperando.
  void stopMobileServer().finally(() => autoUpdater.quitAndInstall(false, true));
  return true;
}
