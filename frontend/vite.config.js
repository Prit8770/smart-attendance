import http from 'node:http'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    port: 3050,
    host: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:5000',
        changeOrigin: true,
        secure: false,
        timeout: 60000,
        proxyTimeout: 60000,
        // Avoid stale pooled keep-alive sockets causing ECONNRESET against Windows Express dev server
        agent: new http.Agent({ keepAlive: false }),
        configure: (proxy, _options) => {
          proxy.on('error', (err, _req, res) => {
            console.warn('[vite proxy error]:', err.code || '', err.message);
            if (res && !res.headersSent && typeof res.writeHead === 'function') {
              try {
                const isRefused = err.code === 'ECONNREFUSED';
                res.writeHead(isRefused ? 503 : 502, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({
                  error: isRefused
                    ? 'Backend server is not reachable on port 5000. Please start the backend server.'
                    : 'Proxy connection issue. Retrying...',
                  code: err.code || 'PROXY_ERROR'
                }));
              } catch {
                // ignore broken client response stream
              }
            }
          });
        }
      }
    }
  }
})
