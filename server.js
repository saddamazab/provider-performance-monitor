import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { makeReplay, providers } from './replay.js';
import { report, windows } from './metrics.js';

export function dashboardServer(attempts = makeReplay()) {
  const cache = new Map();
  const files = new Map([
    ['/', ['index.html', 'text/html']],
    ['/dashboard.js', ['dashboard.js', 'text/javascript']],
    ['/style.css', ['style.css', 'text/css']],
  ]);
  return createServer((req, res) => {
    const send = (status, data, type = 'application/json') => {
      res.writeHead(status, {
        'Content-Type': type + '; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy':
          "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
        'Cache-Control': 'no-store',
      });
      res.end(data);
    };
    const error = (status, message) => send(status, JSON.stringify({ error: message }));
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return error(405, 'GET required');
    }
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      return error(400, 'Invalid URL');
    }
    const { pathname, searchParams: q } = url;
    if (files.has(pathname)) {
      const [file, type] = files.get(pathname);
      return send(200, readFileSync(new URL(file, import.meta.url)), type);
    }
    if (pathname !== '/api/metrics') return error(404, 'Not found');
    if (
      [...q.keys()].some((name) => !['provider', 'hours'].includes(name) || q.getAll(name).length !== 1)
    )
      return error(400, 'Unexpected or repeated parameter');
    const range = q.get('hours') ?? '6';
    const filter = q.get('provider') ?? 'all';
    if (
      !Array.from(windows.keys(), String).includes(range) ||
      (filter !== 'all' && !providers.includes(filter))
    )
      return error(400, 'Choose 3, 6 or 24 hours and an available provider');
    // Six scopes × three ranges. The replay is immutable for the life of this process.
    const key = range + '/' + filter;
    if (!cache.has(key)) cache.set(key, JSON.stringify(report(attempts, Number(range), filter)));
    return send(200, cache.get(key));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = dashboardServer();
  server.listen(Number(process.env.PORT ?? 4190), process.env.HOST || '127.0.0.1', () => {
    console.log('Open http://127.0.0.1:' + server.address().port);
  });
}
