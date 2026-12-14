import { contextBridge, ipcRenderer } from 'electron';

/**
 * Ponte única entre a tela e o processo principal.
 * A tela não tem acesso ao Node nem ao banco: só pode chamar operações do contrato.
 */
contextBridge.exposeInMainWorld('enova', {
  call: (name: string, input?: unknown) => ipcRenderer.invoke('enova:call', name, input),
  desktop: (name: string, arg?: unknown) => ipcRenderer.invoke('enova:desktop', name, arg),
});
