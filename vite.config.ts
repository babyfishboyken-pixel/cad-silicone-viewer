import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import pkg from './package.json' with { type: 'json' };

const appVersion = `v${pkg.version || '1.1.0'}`;
const parts = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Taipei',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
}).formatToParts(new Date());
const getPart = (t: string) => parts.find((p) => p.type === t)?.value || '00';
const buildTime = `${getPart('month')}${getPart('day')}-${getPart('hour')}${getPart('minute')}`;
const fullVersionLabel = `${appVersion} · ${buildTime}`;

export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __BUILD_TIME__: JSON.stringify(buildTime),
    __APP_FULL_VERSION__: JSON.stringify(fullVersionLabel),
  },
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'emit-version-json',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'version.json',
          source: JSON.stringify(
            {
              version: appVersion,
              buildTime,
              fullVersion: fullVersionLabel,
            },
            null,
            2
          ),
        });
      },
    },
  ],
  build: {
    target: 'es2020',
    rollupOptions: {
      output: {
        manualChunks: {
          xlsx: ['xlsx'],
          mathjs: ['mathjs'],
        },
      },
    },
  },
});
