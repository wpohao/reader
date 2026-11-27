// 從古騰堡官方書目 pg_catalog.csv 產生精簡書目 data/catalog.json（中文＋英文的純文字書）。
//
// 用法：
//   node --use-system-ca scripts/build-catalog.mjs              # 自動下載最新書目（約 15MB，鏡像站可能要幾分鐘）
//   node --use-system-ca scripts/build-catalog.mjs <csv 路徑>   # 用已下載的 CSV
//
// 書目很少變動，偶爾更新一次即可（npm run build:catalog）。

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATEGORIES } from '../server/sources/gutenberg/categories.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'data', 'catalog.json');
const SOURCES = [
  'https://www.gutenberg.org/cache/epub/feeds/pg_catalog.csv',
  'https://gutenberg.pglaf.org/cache/epub/feeds/pg_catalog.csv',
];
const LANGS = new Set(['zh', 'en']);

/** RFC 4180 CSV 解析（支援引號內的逗號與換行） */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

// "Tolstoy, Leo, graf, 1828-1910; Maude, Louise, 1855-1939 [Translator]" → "Leo Tolstoy"
// 中文書維持「姓 名」順序："Cao, Xueqin" → "Cao Xueqin"
function mainAuthor(s, zh) {
  const first = s.split(';')[0].trim();
  if (!first || /\[(Translator|Editor|Illustrator)/.test(first)) return first.replace(/\s*\[.*$/, '');
  const parts = first
    .replace(/,?\s*(active|fl\.|approximately)\b.*$/i, '') // 「active 18th century-19th century」
    .replace(/,?\s*-?\d{1,4}\??(\s*BCE?)?-\d{0,4}\??(\s*BCE?)?\s*$/, '')
    .replace(/,?\s*\d{1,4}\??\s*(BCE?)?\s*$/, '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  if (parts.length >= 2 && !/[一-鿿]/.test(first)) {
    const name = zh ? `${parts[0]} ${parts[1]}` : `${parts[1]} ${parts[0]}`;
    return name.replace(/\s*\(.*?\)\s*/g, ' ').trim();
  }
  return parts.join(' ');
}

async function loadCsv(arg) {
  if (arg) return readFile(arg, 'utf8');
  for (const url of SOURCES) {
    try {
      console.log('下載', url);
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (e) {
      console.warn('  失敗：', e.message);
    }
  }
  throw new Error('所有來源都下載失敗');
}

const text = await loadCsv(process.argv[2]);
const [header, ...rows] = parseCsv(text);
const col = Object.fromEntries(header.map((h, i) => [h.trim(), i]));

const books = [];
for (const r of rows) {
  if (r.length < header.length || r[col.Type] !== 'Text') continue;
  const langs = r[col.Language].split(';').map((s) => s.trim());
  const lang = langs.find((l) => LANGS.has(l));
  if (!lang) continue;
  const title = r[col.Title].replace(/\s+/g, ' ').trim();
  // 標記 zh 但書名是英文的，多半是英譯本（例如 The Chinese Classics），歸為英文
  const l = langs.includes('zh') && /[一-鿿]/.test(title) ? 'zh' : langs.includes('en') ? 'en' : lang;
  const bk = {
    id: Number(r[col['Text#']]),
    t: title,
    a: mainAuthor(r[col.Authors], l === 'zh'),
    l,
    s: r[col.Subjects], // 主題（只在分類時用）
    b: r[col.Bookshelves], // 古騰堡書架（只在分類時用）
  };
  const c = CATEGORIES.filter((cat) => cat.match(bk)).map((cat) => cat.id);
  delete bk.s;
  delete bk.b;
  if (c.length) bk.c = c;
  books.push(bk);
}

// 精選書單的編號若對不到書目，提醒修正
const ids = new Set(books.map((b) => b.id));
for (const cat of CATEGORIES) {
  const missing = cat.featured.filter((id) => !ids.has(id));
  if (missing.length) console.warn(`⚠ 分類「${cat.name}」的精選編號不存在：${missing.join(', ')}`);
}

await mkdir(path.dirname(OUT), { recursive: true });
await writeFile(OUT, JSON.stringify({ builtAt: new Date().toISOString().slice(0, 10), books }));
const zh = books.filter((b) => b.l === 'zh').length;
console.log(`完成：${books.length} 本（中文 ${zh}、英文 ${books.length - zh}）→ ${path.relative(ROOT, OUT)}`);
