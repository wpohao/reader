// 書源：古騰堡計畫 Project Gutenberg（公有領域電子書）
//
// - 書目：data/catalog.json（由官方 pg_catalog.csv 產生，見 scripts/build-catalog.mjs），搜尋與分類瀏覽都在本機完成。
// - 全文：閱讀時才下載該本 .txt（官方站 → PGLAF 鏡像），存進 .cache/gutenberg/，之後不再重抓。
// - 章節：整本書只有一個檔，用 core/splitText.js 自動切章。章節網址是虛擬的：<書頁網址>#<章序>。

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchText } from '../../core/http.js';
import { HttpError } from '../../core/errors.js';
import { stripGutenberg, toParagraphs, splitChapters } from '../../core/splitText.js';
import { CATEGORIES } from './categories.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CATALOG_FILE = path.join(ROOT, 'data', 'catalog.json');
const CACHE_DIR = path.join(ROOT, '.cache', 'gutenberg');
const PAGE_SIZE = 30;
// 切章規則版本：改了 core/splitText.js 的切法就 +1。章節網址帶著版本（#v2.5），
// 舊版目錄來要章節時回 409，前端會自動重抓目錄，避免章節內容和章名對不上。
const SPLIT_VERSION = 4;

// 官方站維護時常回 503，所以會再試 PGLAF（古騰堡基金會）的鏡像
const MIRRORS = ['https://www.gutenberg.org', 'https://gutenberg.pglaf.org'];
const bookUrlOf = (id) => `https://www.gutenberg.org/ebooks/${id}`;
const FEATURED = new Set(CATEGORIES.flatMap((c) => c.featured));

function idFromUrl(url) {
  const m = /\/ebooks\/(\d+)/.exec(url);
  if (!m) throw new HttpError(400, '不是古騰堡的書籍網址');
  return Number(m[1]);
}

// ---------- 書目 ----------
let catalogPromise;
function loadCatalog() {
  return (catalogPromise ??= readFile(CATALOG_FILE, 'utf8').then((txt) => {
    const { books } = JSON.parse(txt);
    const byId = new Map(books.map((b) => [b.id, b]));
    const byCat = Object.fromEntries(
      CATEGORIES.map((c) => {
        const featured = c.featured.map((id) => byId.get(id)).filter(Boolean);
        const fset = new Set(featured);
        const rest = books
          .filter((b) => b.c?.includes(c.id) && !fset.has(b))
          .sort((x, y) => x.t.localeCompare(y.t, x.l === 'zh' ? 'zh-Hant' : 'en'));
        return [c.id, [...featured, ...rest]];
      }),
    );
    return { books, byId, byCat };
  }));
}

const toItem = (b) => ({
  title: b.t,
  author: b.a,
  intro: '',
  lang: b.l,
  badge: '公版書',
  bookUrl: bookUrlOf(b.id),
});

// ---------- 全文下載與切章 ----------
const parsed = new Map(); // id → chapters（最多留 8 本在記憶體）
const inflight = new Map();

async function downloadText(id) {
  const file = path.join(CACHE_DIR, `${id}.txt`);
  try {
    return await readFile(file, 'utf8');
  } catch {}
  const errors = [];
  for (const base of MIRRORS) {
    try {
      const { text } = await fetchText(`${base}/cache/epub/${id}/pg${id}.txt`, { charset: 'utf-8', timeout: 180000 });
      if (!/PROJECT GUTENBERG/i.test(text.slice(0, 5000))) throw new Error('下載內容不是電子書');
      await mkdir(CACHE_DIR, { recursive: true });
      await writeFile(file, text);
      return text;
    } catch (e) {
      errors.push(`${new URL(base).hostname}：${e.message}`);
    }
  }
  throw new Error(`下載失敗（${errors.join('；')}）`);
}

async function getChapters(id) {
  if (parsed.has(id)) return parsed.get(id);
  if (!inflight.has(id)) {
    inflight.set(
      id,
      downloadText(id)
        .then((text) => {
          const chapters = splitChapters(toParagraphs(stripGutenberg(text)));
          parsed.set(id, chapters);
          if (parsed.size > 8) parsed.delete(parsed.keys().next().value);
          return chapters;
        })
        .finally(() => inflight.delete(id)),
    );
  }
  return inflight.get(id);
}

export default {
  id: 'gutenberg',
  name: '古騰堡計畫',
  hosts: ['gutenberg.org'],
  categories: CATEGORIES.map(({ id, name }) => ({ id, name })),

  async browse(categoryId, page = 1) {
    const { byCat } = await loadCatalog();
    const list = byCat[categoryId];
    if (!list) throw new HttpError(400, `未知的分類：${categoryId}`);
    const start = (page - 1) * PAGE_SIZE;
    return { total: list.length, page, hasMore: start + PAGE_SIZE < list.length, items: list.slice(start, start + PAGE_SIZE).map(toItem) };
  },

  async search(key) {
    const { books, byId } = await loadCatalog();
    if (/^\d+$/.test(key) && byId.has(Number(key))) return [toItem(byId.get(Number(key)))];
    // 排序：精選經典優先 → 書名完全相符 → 書名開頭相符 → 書名包含 → 作者相符；同分時書號小的（多為早期收錄的名著）在前
    const k = key.toLowerCase();
    const score = (b) => {
      const t = b.t.toLowerCase();
      const m = t === k ? 0 : t.startsWith(k) ? 1 : t.includes(k) ? 2 : b.a.toLowerCase().includes(k) ? 3 : -1;
      return m < 0 ? -1 : (FEATURED.has(b.id) ? 0 : 10) + m;
    };
    return books
      .map((b) => [score(b), b])
      .filter(([s]) => s >= 0)
      .sort((x, y) => x[0] - y[0] || x[1].id - y[1].id)
      .slice(0, 60)
      .map(([, b]) => toItem(b));
  },

  async toc(bookUrl) {
    const id = idFromUrl(bookUrl);
    const { byId } = await loadCatalog();
    const meta = byId.get(id);
    const chapters = await getChapters(id);
    return {
      title: meta?.t ?? `Gutenberg #${id}`,
      author: meta?.a ?? '',
      intro: '',
      chapters: chapters.map((c, i) => ({ title: c.title, url: `${bookUrlOf(id)}#v${SPLIT_VERSION}.${i}` })),
    };
  },

  async chapter(url) {
    const id = idFromUrl(url);
    const m = /^#v(\d+)\.(\d+)$/.exec(new URL(url).hash);
    if (!m || Number(m[1]) !== SPLIT_VERSION) throw new HttpError(409, '切章規則已更新，需要重新整理目錄');
    const chapters = await getChapters(id);
    const ch = chapters[Number(m[2])];
    if (!ch) throw new HttpError(409, '找不到這一章，需要重新整理目錄');
    return { title: ch.title, paragraphs: ch.paragraphs };
  },
};
