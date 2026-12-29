import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

// Solo el renderer se compila con Vite; main/preload son CommonJS planos (main/*.cjs).
export default defineConfig({
  root: path.resolve(here, 'src'),
  base: './',
  plugins: [react()],
  // Paleta fija de la build (OMNIGUARD_PALETTE=red|blue, por defecto red). shared/theme.js lee la constante.
  define: { __OMNIGUARD_FIXED_PALETTE__: JSON.stringify(process.env.OMNIGUARD_PALETTE === 'blue' ? 'blue' : 'red') },
  resolve: {
    // '@app' = módulos propios de cada app (api.js, auth.jsx) que usan las páginas de shared/pages
    alias: { '@shared': path.resolve(here, '../shared'), '@app': path.resolve(here, 'src'), '@rajdhani': path.resolve(here, 'node_modules/@fontsource/rajdhani/files') },
    // shared/ debe resolver react y socket.io-client desde desktop/node_modules
    dedupe: ['react', 'react-dom', 'socket.io-client', '@xyflow/react', 'jssip'],
  },
  server: { fs: { allow: [path.resolve(here, '..')] } },
  build: {
    outDir: path.resolve(here, 'dist-renderer'),
    emptyOutDir: true,
    target: 'chrome140',
  },
});
