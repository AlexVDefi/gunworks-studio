import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';
import { devFs } from './vite-devfs';

const originOf = (u?: string) => { if (!u) return null; try { return new URL(u).origin; } catch { return null; } };

function buildCsp(env: Record<string, string>): string {
  const connect = new Set(["'self'"]);
  const assets = originOf(env.VITE_HOSTED_ASSETS_URL);
  if (assets) connect.add(assets);
  const mediaExtra = assets ? ` ${assets}` : '';
  return [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${mediaExtra}`,
    `media-src 'self' blob:${mediaExtra}`,
    "font-src 'self'",
    `connect-src ${[...connect].join(' ')}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
    "frame-src 'none'",
  ].join('; ');
}
function cspPlugin(csp: string): Plugin {
  return {
    name: 'inject-csp',
    apply: 'build',
    transformIndexHtml: (html) => html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`),
  };
}

export default defineConfig(({ mode, command }) => {
  const env = { ...loadEnv(mode, process.cwd(), 'VITE_'), ...process.env } as Record<string, string>;

  const devFiles = loadEnv(mode, process.cwd(), '');
  const devRoot = (k: string): string | undefined => process.env[k] || devFiles[k] || undefined;
  const devRoots: Record<string, string> = {
    ...(devRoot('GW_DEV_GAME') ? { game: devRoot('GW_DEV_GAME')! } : {}),
    ...(devRoot('GW_DEV_MODS') ? { mods: devRoot('GW_DEV_MODS')! } : {}),
  };
  const desktop = mode === 'desktop';
  return {
    base: '/',
    plugins: [
      react(),
      ...(desktop ? [] : [cspPlugin(buildCsp(env))]),
      devFs(devRoots),
    ],
    resolve: {
      alias: { '@core': fileURLToPath(new URL('./core', import.meta.url)) },
    },
    server: { strictPort: true, port: 5173 },
    define: command === 'build' ? { 'process.env.FENGARICONF': 'undefined' } : {},
    optimizeDeps: { esbuildOptions: { define: { 'process.env.FENGARICONF': 'undefined' } } },
    assetsInclude: ['**/*.wasm'],
    build: { target: 'es2022', outDir: desktop ? 'dist-desktop' : 'dist' },
  };
});
