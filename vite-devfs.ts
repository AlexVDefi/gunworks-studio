import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Plugin } from 'vite';

export interface DevRoots { [key: string]: string }

const jsonOf = (body: unknown) => JSON.stringify(body);

function safeJoin(root: string, rel: string): string | null {
  const full = path.resolve(root, rel.replace(/^[/\\]+/, ''));
  const base = path.resolve(root);
  if (full !== base && !full.startsWith(base + path.sep)) return null;
  return full;
}

export function devFs(roots: DevRoots): Plugin {
  return {
    name: 'gunworks-devfs',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__devfs', (req, res, next) => {
        void (async () => {
          const url = new URL(req.url ?? '/', 'http://localhost');
          const op = url.pathname.replace(/^\//, '');
          const key = url.searchParams.get('root') ?? '';
          const rel = url.searchParams.get('path') ?? '';

          if (op === 'roots') {
            res.setHeader('content-type', 'application/json');
            res.end(jsonOf(Object.keys(roots).map((k) => ({ key: k, name: path.basename(roots[k]) }))));
            return;
          }

          const root = roots[key];
          if (!root) { res.statusCode = 404; res.end('unknown root'); return; }
          const full = safeJoin(root, rel);
          if (!full) { res.statusCode = 403; res.end('outside root'); return; }

          try {
            if (op === 'stat') {
              const st = await stat(full);
              res.setHeader('content-type', 'application/json');
              res.end(jsonOf({ dir: st.isDirectory(), size: st.size, mtimeMs: st.mtimeMs }));
              return;
            }
            if (op === 'dir') {
              const entries = await readdir(full, { withFileTypes: true });
              res.setHeader('content-type', 'application/json');
              res.end(jsonOf(entries.map((e) => ({ name: e.name, dir: e.isDirectory() }))));
              return;
            }
            if (op === 'file') {
              const st = await stat(full);
              if (st.isDirectory()) { res.statusCode = 400; res.end('is a directory'); return; }
              const start = Math.max(0, Number(url.searchParams.get('start') ?? 0) || 0);
              const end = Math.min(st.size, Number(url.searchParams.get('end') ?? st.size) || st.size);
              res.setHeader('content-type', 'application/octet-stream');
              res.setHeader('content-length', String(Math.max(0, end - start)));
              if (end <= start) { res.end(); return; }
              createReadStream(full, { start, end: end - 1 }).pipe(res);
              return;
            }
          } catch {
            res.statusCode = 404;
            res.end('not found');
            return;
          }
          next();
        })();
      });

      if (!Object.keys(roots).length) return;
      const named = Object.entries(roots).map(([k, v]) => `  ${k} -> ${v}`).join('\n');
      server.config.logger.info(`\n  devfs (read-only, dev only) serving:\n${named}\n`);
    },
  };
}
