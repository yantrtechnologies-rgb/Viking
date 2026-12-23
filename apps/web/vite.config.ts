import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    // `vite --mode demo`: use the local demo server (apps/api/scripts/local.ts) instead of AWS.
    ...(mode === 'demo'
      ? { proxy: Object.fromEntries(['/v1', '/dev', '/evidence', '/health', '/public'].map((p) => [p, 'http://localhost:8787'])) }
      : {}),
  },
  build: { sourcemap: true, target: 'es2022' },
}));
