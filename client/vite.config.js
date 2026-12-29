import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

// Paleta fija de la build (OMNIGUARD_PALETTE=red|blue, por defecto red). shared/theme.js lee la constante.
const PALETTE = process.env.OMNIGUARD_PALETTE === 'blue' ? 'blue' : 'red';

// Build azul: sustituye favicon/apple-touch/logos de public/ por los de desktop/build/icons-blue
const brandBluePlugin = {
  name: 'omniguard-brand-blue',
  apply: 'build',
  closeBundle() {
    if (PALETTE !== 'blue') return;
    const src = path.resolve(here, '../desktop/build/icons-blue');
    const dist = path.resolve(here, 'dist');
    for (const f of ['favicon.svg', 'favicon.ico', 'apple-touch-icon.png']) fs.copyFileSync(path.join(src, f), path.join(dist, f));
    fs.mkdirSync(path.join(dist, 'brand'), { recursive: true });
    for (const f of fs.readdirSync(path.join(src, 'svg'))) fs.copyFileSync(path.join(src, 'svg', f), path.join(dist, 'brand', f));
  },
};

export default defineConfig({
  plugins: [react(), brandBluePlugin],
  define: { __OMNIGUARD_FIXED_PALETTE__: JSON.stringify(PALETTE) },
  resolve: {
    // Código compartido con el escritorio (omnicontrol/shared)
    // '@app' = módulos propios de cada app (api.js, auth.jsx) que usan las páginas de shared/pages
    alias: { '@shared': path.resolve(here, '../shared'), '@app': path.resolve(here, 'src'), '@rajdhani': path.resolve(here, 'node_modules/@fontsource/rajdhani/files') },
    // Los módulos de shared/ deben resolver react y socket.io-client desde client/node_modules
    dedupe: ['react', 'react-dom', 'socket.io-client', '@xyflow/react', 'jssip'],
  },
  server: {
    port: 5173,
    fs: { allow: [path.resolve(here, '..')] },
    proxy: {
      // Como objeto: en forma de texto Vite cambia el Host y el servidor rechazaría el origen.
      '/api': { target: 'http://localhost:3000' },
      '/socket.io': { target: 'http://localhost:3000', ws: true },
      '/sip': { target: 'http://localhost:3000', ws: true },
    },
  },
});
