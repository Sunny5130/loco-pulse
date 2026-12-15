import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const BACKEND_HOST = process.env.VITE_BACKEND_HOST || '127.0.0.1';
const BACKEND_PORT = process.env.VITE_BACKEND_PORT || '5000';
const BACKEND_HTTP = `http://${BACKEND_HOST}:${BACKEND_PORT}`;
const BACKEND_WS = `ws://${BACKEND_HOST}:${BACKEND_PORT}`;

// The dashboard polls several endpoints every few seconds. Whenever the API
// server is restarting (nodemon) or not running yet, every one of those polls
// would otherwise print a full ECONNREFUSED stack trace and the browser would
// see a dropped socket. Collapse that into one short line and answer the
// browser with a proper 503 so the UI can show its "offline" state.
let lastOfflineLog = 0;

function attachOfflineHandler(proxy, label) {
  proxy.on('error', (err, _req, res) => {
    const down = err.code === 'ECONNREFUSED' || err.code === 'ECONNRESET' || err.code === 'EHOSTUNREACH';

    if (down) {
      const now = Date.now();
      if (now - lastOfflineLog > 5000) {
        lastOfflineLog = now;
        console.log(`[proxy] API server at ${BACKEND_HTTP} is not reachable — start it with: npm run dev:backend`);
      }
    } else {
      console.log(`[proxy] ${label} error: ${err.code || err.message}`);
    }

    if (res && typeof res.writeHead === 'function' && !res.headersSent) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          message: down
            ? 'API server is not running. Start it with "npm run dev:backend".'
            : `Proxy error: ${err.code || err.message}`,
          apiOffline: true,
        })
      );
    } else if (res && typeof res.end === 'function') {
      res.end();
    }
  });
}

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: BACKEND_HTTP,
        changeOrigin: true,
        configure: (proxy) => attachOfflineHandler(proxy, '/api'),
      },
      '/ws': {
        target: BACKEND_WS,
        ws: true,
        configure: (proxy) => attachOfflineHandler(proxy, '/ws'),
      },
    },
  },
});
