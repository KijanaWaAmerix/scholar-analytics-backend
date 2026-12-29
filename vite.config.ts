import { fileURLToPath } from 'node:url';
import { fileRoutes } from 'filesystem-routing/vite';
import { defineConfig } from 'vitest/config';
import solid from '@solidjs/vite-plugin';
import tailwindcss from '@tailwindcss/vite';

// Solid 2 "start mode": the plugin itself provides streaming SSR, server functions
// ("use server") and the production Node server. No Express, Fastify or Koa.
export default defineConfig({
  plugins: [
    tailwindcss(),
    solid({
      start: {
        middleware: './src/middleware.ts',
        // Emits dist/server/node.js, the production server that `pnpm start` runs.
        nodeServer: true,
      },
      ssr: true,
      diagnostics: true,
      serverFunctions: { serverSetup: './src/server-config.ts' },
      extensions: ['.jsx', '.tsx'],
    }),
    fileRoutes({ httpMethods: true, types: true }),
  ],
  server: { port: 3000 },
  test: {
    globals: false,
    setupFiles: ['./vitest-setup.ts'],
    projects: [
      {
        extends: true,
        test: { name: 'client', environment: 'jsdom', include: ['src/**/*.test.tsx'] },
      },
      {
        extends: true,
        test: {
          name: 'server',
          environment: 'node',
          include: ['src/server/**/*.test.ts', 'src/worker/**/*.test.ts', 'src/db/**/*.test.ts'],
          alias: [
            {
              find: 'virtual:solid-env/server',
              replacement: fileURLToPath(new URL('./vitest-env-server-stub.ts', import.meta.url)),
            },
          ],
        },
      },
    ],
  },
  build: { target: 'esnext', assetsInlineLimit: 0 },
});
