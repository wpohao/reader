// 本機伺服器：提供前端靜態檔 + /api（搜尋 / 目錄 / 章節）代理。
// 瀏覽器不能直接跨站抓別人網頁（CORS），所以由這裡代抓。

import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { HttpError } from './core/errors.js';
import { sources, getSource, assertAllowedUrl } from './sources/index.js';

const PUBLIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');
const PORT = Number(process.env.PORT) || 8787;
const HOST = process.env.HOST || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

// ---- 簡易快取：同一本書的目錄/章節 10 分鐘內不重抓 ----
const CACHE_TTL = 10 * 60 * 1000;
const cache = new Map();
async function cached(key, fresh, fn) {
  const hit = cache.get(key);
  if (!fresh && hit && hit.exp > Date.now()) return hit.val;
  const val = await fn();
  cache.set(key, { val, exp: Date.now() + CACHE_TTL });
  if (cache.size > 300) cache.delete(cache.keys().next().value);
  return val;
}

const api = {
  sources: async () => sources.map((s) => ({ id: s.id, name: s.name })),

  // 藏書分類（有提供 browse 的書源才有）
  categories: async () =>
    sources.flatMap((s) => (s.categories ?? []).map((c) => ({ ...c, sourceId: s.id, sourceName: s.name }))),

  browse: async (q) => {
    const s = getSource(q.get('source'));
    if (!s.browse) throw new HttpError(400, `書源「${s.name}」不支援分類瀏覽`);
    const page = Math.max(1, Number(q.get('page')) || 1);
    const data = await s.browse(q.get('category'), page);
    return { ...data, items: data.items.map((b) => ({ ...b, sourceId: s.id, sourceName: s.name })) };
  },

  search: async (q) => {
    const key = (q.get('q') || '').trim();
    if (!key) throw new HttpError(400, '請輸入關鍵字');
    const list = q.get('source') ? [getSource(q.get('source'))] : sources;
    const settled = await Promise.allSettled(list.map((s) => s.search(key)));
    const results = [];
    const errors = [];
    settled.forEach((r, i) => {
      const s = list[i];
      if (r.status === 'fulfilled') results.push(...r.value.map((b) => ({ ...b, sourceId: s.id, sourceName: s.name })));
      else errors.push({ sourceId: s.id, sourceName: s.name, message: r.reason?.message || String(r.reason) });
    });
    // 書名完全相符 → 開頭相符 → 包含 → 其他
    const rank = (t) => (t === key ? 0 : t.startsWith(key) ? 1 : t.includes(key) ? 2 : 3);
    results.sort((a, b) => rank(a.title) - rank(b.title));
    return { results, errors };
  },

  toc: async (q) => {
    const s = getSource(q.get('source'));
    const url = q.get('url');
    assertAllowedUrl(s, url);
    const toc = await cached(`toc|${s.id}|${url}`, q.has('fresh'), () => s.toc(url));
    return { ...toc, sourceId: s.id, sourceName: s.name, bookUrl: url };
  },

  chapter: async (q) => {
    const s = getSource(q.get('source'));
    const url = q.get('url');
    assertAllowedUrl(s, url);
    return cached(`ch|${s.id}|${url}`, false, () => s.chapter(url));
  },
};

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': type.startsWith('application/json') ? 'no-store' : 'no-cache' });
  res.end(body);
}

async function serveStatic(pathname, res) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const file = path.resolve(PUBLIC_DIR, rel);
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, 'Forbidden', 'text/plain');
  try {
    const data = await readFile(file);
    send(res, 200, data, MIME[path.extname(file)] ?? 'application/octet-stream');
  } catch {
    send(res, 404, 'Not Found', 'text/plain; charset=utf-8');
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const m = url.pathname.match(/^\/api\/(\w+)$/);
  if (!m) return serveStatic(url.pathname, res);

  const handler = api[m[1]];
  if (!handler) return send(res, 404, JSON.stringify({ error: '找不到此 API' }));
  const started = Date.now();
  try {
    const data = await handler(url.searchParams);
    send(res, 200, JSON.stringify(data));
    const sp = url.searchParams;
    console.log(`[api] ${m[1]} ${sp.get('q') ?? sp.get('url') ?? sp.get('category') ?? ''} ${Date.now() - started}ms`);
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 502;
    console.warn(`[api] ${m[1]} 失敗：${e.message}`);
    send(res, status, JSON.stringify({ error: e.message }));
  }
});

server.listen(PORT, HOST, () => {
  console.log(`\n📚 小說閱讀器已啟動`);
  console.log(`   本機：  http://localhost:${PORT}`);
  for (const nets of Object.values(os.networkInterfaces())) {
    for (const n of nets ?? []) {
      if (n.family === 'IPv4' && !n.internal) console.log(`   手機：  http://${n.address}:${PORT}  （同一個 Wi-Fi）`);
    }
  }
  console.log(`   書源：  ${sources.map((s) => s.name).join('、')}\n`);
});
