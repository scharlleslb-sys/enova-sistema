import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';

// Os pacotes do próprio ENOVA são incorporados no bundle; dependências nativas ficam externas.
const workspace = ['@enova/backup', '@enova/contracts', '@enova/core', '@enova/data', '@enova/documents'];

export default defineConfig({
  main: {
    build: { externalizeDeps: { exclude: workspace } },
  },
  preload: {
    build: { externalizeDeps: { exclude: workspace } },
  },
  renderer: {
    resolve: { alias: { '@renderer': resolve(import.meta.dirname, 'src/renderer/src') } },
    plugins: [react()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(import.meta.dirname, 'src/renderer/index.html'),
          // Tela do celular (servida pelo ENOVA na rede da loja).
          mobile: resolve(import.meta.dirname, 'src/renderer/mobile.html'),
        },
      },
    },
  },
});
