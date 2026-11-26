import { defineConfig } from 'vite';
export default defineConfig({
  root: 'src/renderer',
  base: './',
  define: { 'process.env.KOKO_EDITION': JSON.stringify(process.env.KOKO_EDITION ?? '') },
  build: { outDir: '../../.vite/renderer/main_window' }
});
