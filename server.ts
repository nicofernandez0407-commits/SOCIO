import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { createApiRouter } from './backend/src/api/routes.ts';
import { attachLiveWebSocketServer } from './backend/src/live/liveBridge.ts';
import { SocioDatabase } from './backend/src/memory/database.ts';

const DISABLED_HMR_CLIENT_STUB = `const sheetsMap = new Map();
export function updateStyle(id, content) {
  if (typeof document === 'undefined') return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
  }
  sheetsMap.delete(id);
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return \`\${pathname}?\${queryToInject}\${search ? '&' + search.slice(1) : ''}\${hash || ''}\`;
}
export class ErrorOverlay {}
`;

async function startServer() {
  const PORT = Number(process.env.PORT) || 3000;
  const app = express();
  const httpServer = http.createServer(app);

  app.use(express.json({ limit: '12mb' }));

  const db = new SocioDatabase();
  const syncStatus = await db.initCloudSync();
  if (syncStatus.mode === 'supabase') {
    console.log('SOCIO persistence: Supabase PostgreSQL activo e hidratado.');
  } else if (syncStatus.warning) {
    console.warn(`SOCIO persistence: modo SQLite local (aviso Supabase: ${syncStatus.warning})`);
  } else {
    console.log('SOCIO persistence: modo SQLite local (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY no configuradas).');
  }
  app.use('/api', createApiRouter(db));

  attachLiveWebSocketServer(httpServer, db);

  if (process.env.NODE_ENV !== 'production') {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: !hmrDisabled,
        ws: hmrDisabled ? false : { server: httpServer },
        ...(hmrDisabled ? { watch: null } : {}),
      },
      appType: 'spa',
    });
    if (hmrDisabled) {
      app.get('/@vite/client', (_req, res) => {
        res.type('application/javascript; charset=utf-8').send(DISABLED_HMR_CLIENT_STUB);
      });
    }
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`SOCIO server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal error starting SOCIO server:', err);
  process.exit(1);
});
