import { db } from './db.js';

const app = document.getElementById('app');

// ================= 小工具 =================
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v != null && v !== '')).toString();
const link = (name, params = {}) => `#/${name}${Object.keys(params).length ? '?' + qs(params) : ''}`;
const go = (name, params) => (location.hash = link(name, params));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const bookIdOf = (sourceId, bookUrl) => `${sourceId}|${bookUrl}`;

async function api(name, params = {}) {
  const res = await fetch(`/api/${name}?${qs(params)}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status });
  return data;
}

let toastTimer;
function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 2200);
}

const loadingHtml = (text = '載入中…') => `<div class="state"><div class="spinner"></div><p>${esc(text)}</p></div>`;
const errorHtml = (e, retry = true) =>
  `<div class="state error"><p>😵 ${esc(e.message || e)}</p>${retry ? '<button class="btn" data-retry>重試</button>' : ''}</div>`;

// ================= 閱讀設定 =================
const THEMES = [
  { id: 'light', name: '白', bg: '#ffffff', fg: '#222222' },
  { id: 'sepia', name: '紙', bg: '#f4ecd8', fg: '#5b4636' },
  { id: 'green', name: '綠', bg: '#cfe5cf', fg: '#24361f' },
  { id: 'dark', name: '夜', bg: '#121212', fg: '#b5b5b5' },
];
const settings = { fontSize: 20, lineHeight: 1.9, theme: 'sepia', font: 'serif', ...JSON.parse(localStorage.getItem('reader.settings') || '{}') };

function applySettings() {
  const r = document.documentElement;
  r.dataset.theme = settings.theme;
  r.dataset.font = settings.font;
  r.style.setProperty('--read-size', settings.fontSize + 'px');
  r.style.setProperty('--read-lh', settings.lineHeight);
  const t = THEMES.find((x) => x.id === settings.theme);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', t?.bg ?? '#f4ecd8');
}
function saveSettings() {
  localStorage.setItem('reader.settings', JSON.stringify(settings));
  applySettings();
}
applySettings();

// ================= 章節讀取（先找離線快取，沒有才上網抓） =================
async function loadChapter(book, i) {
  const ch = book.chapters[i];
  const hit = await db.getChapter(book.id, ch.url);
  if (hit) return hit;
  let data;
  try {
    data = await api('chapter', { source: book.sourceId, url: ch.url });
  } catch (e) {
    if (e.status !== 409) throw e;
    // 書源的切章規則改版 → 目錄過期：重抓目錄、清掉舊章節快取，再讀同一個位置
    await refreshToc(book);
    toast('書籍目錄已自動更新');
    return loadChapter(book, Math.min(i, book.chapters.length - 1));
  }
  const record = { title: ch.title, paragraphs: data.paragraphs };
  await db.putChapter(book.id, ch.url, record);
  return record;
}

/** 重抓目錄並保留閱讀位置（依章節網址對應，對不到就維持同一個序號） */
async function refreshToc(book, { clearCache = true } = {}) {
  const toc = await api('toc', { source: book.sourceId, url: book.bookUrl, fresh: 1 });
  const cur = book.progress?.index ?? 0;
  const curUrl = book.chapters[cur]?.url;
  const idx = toc.chapters.findIndex((c) => c.url === curUrl);
  book.chapters = toc.chapters;
  book.progress = {
    index: idx >= 0 ? idx : Math.min(cur, toc.chapters.length - 1),
    ratio: idx >= 0 ? (book.progress?.ratio ?? 0) : 0,
  };
  if (clearCache && idx < 0) await db.clearChapters(book.id);
  await db.putBook(book);
  return toc;
}

// ================= 路由 =================
let cleanup = null;
let renderSeq = 0;
let categoriesCache; // 找書頁的分類籤（只抓一次）

async function render() {
  cleanup?.();
  cleanup = null;
  const seq = ++renderSeq;
  const alive = () => seq === renderSeq;
  const [name, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const params = Object.fromEntries(new URLSearchParams(query));
  const view = { '': shelfView, search: searchView, preview: previewView, book: bookView, read: readView, import: importView }[name] ?? shelfView;
  document.body.dataset.view = name || 'shelf';
  window.scrollTo(0, 0);
  try {
    cleanup = (await view(params, alive)) ?? null;
  } catch (e) {
    if (!alive()) return;
    app.innerHTML = `<header class="topbar"><a class="btn icon" href="#/">‹</a><h1>發生錯誤</h1></header><main class="page">${errorHtml(e)}</main>`;
    app.querySelector('[data-retry]').onclick = render;
  }
}
window.addEventListener('hashchange', render);
// 第一次 render() 放在檔案最後：所有 view 與常數都宣告完才執行，避免 TDZ 錯誤

// ================= 書架 =================
async function shelfView() {
  const books = await db.listBooks();
  app.innerHTML = `
    <header class="topbar"><h1>📚 我的書架</h1><a class="btn primary" href="#/search">🔍 找書</a></header>
    <main class="page">
      ${
        books.length
          ? `<ul class="cards">${books.map(bookCard).join('')}</ul>`
          : `<div class="state"><p>書架還是空的</p><a class="btn primary" href="#/search">去搜尋第一本書</a></div>`
      }
    </main>`;

  // 刪除：按兩次確認（不用瀏覽器 confirm 對話框）
  app.querySelectorAll('[data-del]').forEach((btn) => {
    btn.onclick = async () => {
      if (!btn.classList.contains('armed')) {
        btn.classList.add('armed');
        btn.textContent = '再按一次刪除';
        setTimeout(() => {
          btn.classList.remove('armed');
          btn.textContent = '刪除';
        }, 3000);
        return;
      }
      await db.deleteBook(btn.dataset.del);
      toast('已從書架移除');
      render();
    };
  });
}

function bookCard(b) {
  const total = b.chapters.length;
  const idx = Math.min(b.progress?.index ?? 0, total - 1);
  const pct = total ? Math.round(((idx + 1) / total) * 100) : 0;
  return `
    <li class="card">
      <a class="card-main" href="${link('read', { id: b.id })}">
        <div class="card-title">${esc(b.title)}</div>
        <div class="meta">${esc(b.author || '佚名')} · <span class="tag">${esc(b.sourceName)}</span></div>
        <div class="meta">讀到：${esc(b.chapters[idx]?.title ?? '')}（${idx + 1}/${total}）</div>
        <div class="progress"><span style="width:${pct}%"></span></div>
      </a>
      <div class="card-actions">
        <a class="btn small" href="${link('book', { id: b.id })}">目錄</a>
        <button class="btn small danger" data-del="${esc(b.id)}">刪除</button>
      </div>
    </li>`;
}

// ================= 找書：分類瀏覽 + 搜尋 =================
const BOOK_ICON =
  '<svg class="book-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5.5C5.5 4.3 8.6 4.4 12 6.5c3.4-2.1 6.5-2.2 9-1v13c-2.5-1.2-5.6-1.1-9 1-3.4-2.1-6.5-2.2-9-1z M12 6.5v13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>';

const bookRow = (r) => `
  <li><a class="book-row" href="${link('preview', { source: r.sourceId, url: r.bookUrl })}">
    ${BOOK_ICON}
    <div class="row-main">
      <div class="row-title">${esc(r.title)}</div>
      ${r.author ? `<div class="meta">${esc(r.author)}</div>` : ''}
    </div>
    ${r.lang ? `<span class="lang">${r.lang === 'zh' ? '中' : 'EN'}</span>` : ''}
    ${r.badge ? `<span class="badge">${esc(r.badge)}</span>` : ''}
  </a></li>`;

async function searchView(params, alive) {
  const q = (params.q ?? '').trim();
  app.innerHTML = `
    <header class="topbar">
      <a class="btn icon" href="#/" aria-label="回書架">‹</a>
      <form class="search-form" id="sf">
        <input name="q" type="search" placeholder="書名、作者或書號" value="${esc(q)}" enterkeyhint="search" autocomplete="off" />
        <button class="btn primary">搜尋</button>
      </form>
    </header>
    <nav class="chips" id="chips"></nav>
    <main class="page" id="results"></main>`;
  const input = app.querySelector('input');
  const results = app.querySelector('#results');
  app.querySelector('#sf').onsubmit = (e) => {
    e.preventDefault();
    const v = input.value.trim();
    if (!v) return input.focus();
    input.blur();
    if (v === q) render();
    else go('search', { q: v });
  };

  // ---- 分類籤 ----
  categoriesCache ??= await api('categories');
  if (!alive()) return;
  const cats = categoriesCache;
  const cat = q ? null : cats.find((c) => c.id === params.cat) ?? cats.find((c) => c.id === localStorage.getItem('reader.cat')) ?? cats[0];
  app.querySelector('#chips').innerHTML = cats
    .map((c) => `<a class="chip ${c === cat ? 'on' : ''}" href="${link('search', { cat: c.id })}">${esc(c.name)}</a>`)
    .join('');
  app.querySelector('.chip.on')?.scrollIntoView({ inline: 'center', block: 'nearest' });

  // ---- 搜尋結果 ----
  if (q) {
    results.innerHTML = loadingHtml(`搜尋「${q}」中…`);
    const { results: list, errors } = await api('search', { q });
    if (!alive()) return;
    results.innerHTML = `
      ${errors.map((e) => `<p class="warn">書源「${esc(e.sourceName)}」搜尋失敗：${esc(e.message)}</p>`).join('')}
      ${
        list.length
          ? `<p class="muted">找到 ${list.length} 筆${list.length >= 60 ? '（只列前 60 筆，可再縮小關鍵字）' : ''}</p><ul class="book-list">${list.map(bookRow).join('')}</ul>`
          : `<div class="state"><p>沒有找到「${esc(q)}」</p><p class="muted">古騰堡只收公有領域作品（多半是百年前的經典），英文書可試著用英文書名或作者搜尋</p></div>`
      }`;
    return;
  }

  // ---- 分類列表（分頁載入） ----
  if (!cat) {
    results.innerHTML = `<div class="state"><p>目前書源沒有提供分類</p></div>`;
    return;
  }
  localStorage.setItem('reader.cat', cat.id);
  results.innerHTML = `<p class="muted" id="count"></p><ul class="book-list" id="list"></ul><div id="more"></div>`;
  const listEl = results.querySelector('#list');
  const moreEl = results.querySelector('#more');
  let page = 0;

  async function loadMore() {
    moreEl.innerHTML = loadingHtml();
    try {
      const data = await api('browse', { source: cat.sourceId, category: cat.id, page: ++page });
      if (!alive()) return;
      results.querySelector('#count').textContent = `${cat.name} · 共 ${data.total} 本 · 來源：${cat.sourceName}`;
      listEl.insertAdjacentHTML('beforeend', data.items.map(bookRow).join(''));
      moreEl.innerHTML = data.hasMore ? '<button class="btn block" id="moreBtn">載入更多</button>' : '<p class="muted center">— 已經到底了 —</p>';
      moreEl.querySelector('#moreBtn')?.addEventListener('click', loadMore);
    } catch (e) {
      page--;
      moreEl.innerHTML = errorHtml(e);
      moreEl.querySelector('[data-retry]').onclick = loadMore;
    }
  }
  await loadMore();
}

/** 把一本書（已抓好的目錄）放上書架；time 決定書架排序（越新越前面） */
async function addToShelf(source, url, toc, time = Date.now()) {
  await db.putBook({
    id: bookIdOf(source, url),
    sourceId: source,
    sourceName: toc.sourceName,
    bookUrl: url,
    title: toc.title,
    author: toc.author,
    intro: toc.intro,
    chapters: toc.chapters,
    progress: { index: 0, ratio: 0 },
    addedAt: time,
    readAt: time,
  });
}

// ================= 匯入書單：#/import?ids=55,501（古騰堡書號，依順序排上書架） =================
async function importView({ ids = '', source = 'gutenberg' }, alive) {
  const list = ids.split(',').map((s) => s.trim()).filter((s) => /^\d+$/.test(s));
  app.innerHTML = `
    <header class="topbar"><a class="btn icon" href="#/" aria-label="回書架">‹</a><h1>匯入書單</h1></header>
    <main class="page">
      <p class="muted" id="status">準備匯入 ${list.length} 本…</p>
      <ul class="book-list" id="list">${list.map((n) => `<li><div class="book-row" data-n="${n}">${BOOK_ICON}<div class="row-main"><div class="row-title">#${n}</div><div class="meta">等待中</div></div></div></li>`).join('')}</ul>
      <div id="done"></div>
    </main>`;
  const base = Date.now();
  let ok = 0;
  let skip = 0;
  for (const [k, n] of list.entries()) {
    if (!alive()) return;
    const row = app.querySelector(`[data-n="${n}"]`);
    const meta = row.querySelector('.meta');
    const url = `https://www.gutenberg.org/ebooks/${n}`;
    try {
      if (await db.getBook(bookIdOf(source, url))) {
        skip++;
        meta.textContent = '已在書架，略過';
      } else {
        meta.textContent = '下載中…';
        const toc = await api('toc', { source, url });
        // 書單第一本排在書架最上面：時間依序往前推
        await addToShelf(source, url, toc, base - k);
        ok++;
        meta.textContent = `已加入 · ${toc.chapters.length} 章`;
      }
      row.querySelector('.row-title').textContent = (await db.getBook(bookIdOf(source, url))).title;
    } catch (e) {
      meta.textContent = `失敗：${e.message}`;
    }
    app.querySelector('#status').textContent = `進度 ${k + 1}/${list.length}`;
  }
  app.querySelector('#status').textContent = `完成：新加入 ${ok} 本${skip ? `，${skip} 本原本就在書架` : ''}`;
  app.querySelector('#done').innerHTML = `<a class="btn primary block" href="#/">回書架</a>`;
}

// ================= 搜尋結果 → 書籍預覽 =================
async function previewView({ source, url }, alive) {
  app.innerHTML = `<header class="topbar"><button class="btn icon" onclick="history.back()" aria-label="返回">‹</button><h1>書籍資訊</h1></header><main class="page">${loadingHtml('第一次開啟要下載全文並切章，較大的書可能要一兩分鐘…')}</main>`;
  const toc = await api('toc', { source, url });
  if (!alive()) return;
  const id = bookIdOf(source, url);
  const existing = await db.getBook(id);
  const n = toc.chapters.length;
  const sample = n > 12 ? [...toc.chapters.slice(0, 8), null, ...toc.chapters.slice(-3)] : toc.chapters;

  app.querySelector('main').innerHTML = `
    <section class="book-head">
      <h2>${esc(toc.title)}</h2>
      <div class="meta">${esc(toc.author || '佚名')} · <span class="tag">${esc(toc.sourceName)}</span> · 共 ${n} 章</div>
      ${toc.intro ? `<p class="intro">${esc(toc.intro)}</p>` : ''}
      <div class="url"><a href="${esc(url)}" target="_blank" rel="noopener">${esc(url)}</a></div>
      <div class="actions">
        ${
          existing
            ? `<a class="btn primary block" href="${link('read', { id })}">已在書架 · 繼續閱讀</a>`
            : `<button class="btn primary block" id="addRead">加入書架並開始閱讀</button><button class="btn block" id="addOnly">只加入書架</button>`
        }
      </div>
    </section>
    <h3 class="section-title">目錄預覽</h3>
    <ol class="toc">${sample.map((c) => (c ? `<li>${esc(c.title)}</li>` : '<li class="muted">⋯</li>')).join('')}</ol>`;

  const add = async (thenRead) => {
    if (!n) return toast('這本書沒有抓到章節');
    await addToShelf(source, url, toc);
    if (thenRead) go('read', { id });
    else {
      toast('已加入書架');
      render();
    }
  };
  app.querySelector('#addRead')?.addEventListener('click', () => add(true));
  app.querySelector('#addOnly')?.addEventListener('click', () => add(false));
}

// ================= 目錄（書架上的書） =================
async function bookView({ id }) {
  const book = await db.getBook(id);
  if (!book) throw new Error('書架上找不到這本書');
  const cached = await db.cachedUrls(id);
  const cur = book.progress?.index ?? 0;
  const total = book.chapters.length;

  app.innerHTML = `
    <header class="topbar"><a class="btn icon" href="#/" aria-label="回書架">‹</a><h1>${esc(book.title)}</h1></header>
    <main class="page">
      <div class="toolbar">
        <button class="btn small" id="refresh">更新目錄</button>
        <button class="btn small" id="download">下載全部（離線）</button>
        <span class="muted" id="status">已下載 ${cached.size}/${total}</span>
      </div>
      <ol class="toc links">${book.chapters
        .map(
          (c, i) =>
            `<li data-i="${i}" class="${i === cur ? 'current' : ''} ${cached.has(c.url) ? 'cached' : ''}"><a href="${link('read', { id, i })}">${esc(c.title)}</a></li>`,
        )
        .join('')}</ol>
    </main>`;
  app.querySelector('li.current')?.scrollIntoView({ block: 'center' });

  const status = app.querySelector('#status');
  let stop = false;
  let running = false;

  app.querySelector('#download').onclick = async (e) => {
    const btn = e.currentTarget;
    if (running) {
      stop = true;
      return;
    }
    running = true;
    stop = false;
    btn.textContent = '停止下載';
    let fail = 0;
    for (let i = 0; i < total && !stop; i++) {
      const c = book.chapters[i];
      if (cached.has(c.url)) continue;
      try {
        await loadChapter(book, i);
        cached.add(c.url);
        app.querySelector(`li[data-i="${i}"]`)?.classList.add('cached');
      } catch {
        fail++;
      }
      status.textContent = `下載中 ${cached.size}/${total}${fail ? `（失敗 ${fail}）` : ''}`;
      await sleep(300); // 放慢速度，避免對網站造成負擔
    }
    running = false;
    btn.textContent = '下載全部（離線）';
    status.textContent = `已下載 ${cached.size}/${total}${fail ? `（失敗 ${fail}，可再按一次重試）` : ''}`;
  };

  app.querySelector('#refresh').onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = '更新中…';
    try {
      const before = total;
      const toc = await refreshToc(book);
      toast(`目錄已更新：共 ${toc.chapters.length} 章（${toc.chapters.length - before >= 0 ? '+' : ''}${toc.chapters.length - before}）`);
      render();
    } catch (err) {
      toast('更新失敗：' + err.message);
      btn.disabled = false;
      btn.textContent = '更新目錄';
    }
  };

  return () => (stop = true);
}

// ================= 閱讀 =================
async function readView({ id, i }) {
  const book = await db.getBook(id);
  if (!book) throw new Error('書架上找不到這本書');
  const total = book.chapters.length;
  const saved = book.progress ?? { index: 0, ratio: 0 };
  let index = i != null ? Math.max(0, Math.min(Number(i) || 0, total - 1)) : Math.min(saved.index, total - 1);
  const firstRatio = index === saved.index ? saved.ratio : 0;

  document.body.classList.add('reading');
  app.innerHTML = `
    <div class="reader">
      <div class="rbar top">
        <a class="btn icon" href="#/" aria-label="回書架">‹</a>
        <div class="rtitle"><div class="rbook">${esc(book.title)}</div><div class="rchap" id="rchap"></div></div>
        <a class="btn small" href="${link('book', { id })}">目錄</a>
      </div>
      <article class="content" id="content"></article>
      <div class="rbar bottom">
        <button class="btn" data-go="-1">上一章</button>
        <span class="muted" id="rpos"></span>
        <button class="btn" id="aa">Aa</button>
        <button class="btn" data-go="1">下一章</button>
      </div>
      <div class="panel" id="panel" hidden>
        <div class="row"><span>字級</span><button class="btn" data-fs="-1">A−</button><b id="fsv"></b><button class="btn" data-fs="1">A＋</button></div>
        <div class="row"><span>行距</span><button class="btn" data-lh="-0.1">−</button><b id="lhv"></b><button class="btn" data-lh="0.1">＋</button></div>
        <div class="row"><span>背景</span>${THEMES.map(
          (t) => `<button class="swatch" data-set-theme="${t.id}" style="background:${t.bg};color:${t.fg}">${t.name}</button>`,
        ).join('')}</div>
        <div class="row"><span>字體</span><button class="btn" data-font="serif">明體</button><button class="btn" data-font="sans">黑體</button></div>
      </div>
    </div>`;

  const reader = app.querySelector('.reader');
  const content = app.querySelector('#content');
  const panel = app.querySelector('#panel');

  const refreshPanel = () => {
    panel.querySelector('#fsv').textContent = settings.fontSize;
    panel.querySelector('#lhv').textContent = settings.lineHeight.toFixed(1);
    panel.querySelectorAll('[data-set-theme]').forEach((b) => b.classList.toggle('on', b.dataset.setTheme === settings.theme));
    panel.querySelectorAll('[data-font]').forEach((b) => b.classList.toggle('on', b.dataset.font === settings.font));
  };
  refreshPanel();

  // ---- 進度儲存（捲動停止 0.4 秒後寫入） ----
  let saveTimer;
  const saveNow = () => {
    clearTimeout(saveTimer);
    const h = document.documentElement.scrollHeight - innerHeight;
    book.progress = { index, ratio: h > 0 ? Math.min(1, scrollY / h) : 0 };
    book.readAt = Date.now();
    return db.putBook(book);
  };
  const saveProgress = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 400);
  };

  async function show(n, ratio = 0) {
    const total = book.chapters.length; // 目錄可能在讀取時被自動更新，所以每次重算
    if (n < 0 || n >= total) return toast(n < 0 ? '已經是第一章' : '已經是最後一章');
    index = n;
    reader.classList.remove('bars');
    panel.hidden = true;
    app.querySelector('#rchap').textContent = book.chapters[n].title;
    app.querySelector('#rpos').textContent = `${n + 1}/${total}`;
    history.replaceState(null, '', link('read', { id, i: n }));
    content.innerHTML = loadingHtml();
    window.scrollTo(0, 0);
    try {
      const ch = await loadChapter(book, n);
      if (index !== n) return;
      const len = book.chapters.length;
      app.querySelector('#rchap').textContent = book.chapters[n].title;
      app.querySelector('#rpos').textContent = `${n + 1}/${len}`;
      // 英文用靠左對齊＋自動斷字，避免窄螢幕左右對齊造成字距過大
      const latin = !/[㐀-鿿]/.test(ch.paragraphs.slice(0, 8).join(''));
      content.lang = latin ? 'en' : 'zh-Hant';
      content.classList.toggle('latin', latin);
      content.innerHTML = `
        <h2>${esc(book.chapters[n].title)}</h2>
        ${ch.paragraphs.map((p) => `<p>${esc(p)}</p>`).join('')}
        <div class="chapter-end">
          ${n > 0 ? '<button class="btn" data-go="-1">上一章</button>' : ''}
          ${n < len - 1 ? '<button class="btn primary" data-go="1">下一章</button>' : '<p class="muted">— 全書完 —</p>'}
        </div>`;
      if (ratio) requestAnimationFrame(() => window.scrollTo(0, ratio * (document.documentElement.scrollHeight - innerHeight)));
      saveProgress();
      if (n + 1 < len) loadChapter(book, n + 1).catch(() => {}); // 預先抓下一章
    } catch (e) {
      if (index !== n) return;
      content.innerHTML = errorHtml(e);
      content.querySelector('[data-retry]').onclick = () => show(n);
    }
  }

  // ---- 事件 ----
  reader.addEventListener('click', (e) => {
    const t = e.target.closest('[data-go],[data-fs],[data-lh],[data-set-theme],[data-font],#aa');
    // <html> 本身也有 data-font / data-theme，必須限定在閱讀器內的按鈕
    if (t && reader.contains(t)) {
      if (t.dataset.go) show(index + Number(t.dataset.go));
      else if (t.id === 'aa') panel.hidden = !panel.hidden;
      else {
        if (t.dataset.fs) settings.fontSize = Math.max(12, Math.min(36, settings.fontSize + Number(t.dataset.fs)));
        if (t.dataset.lh) settings.lineHeight = Math.max(1.2, Math.min(3, +(settings.lineHeight + Number(t.dataset.lh)).toFixed(1)));
        if (t.dataset.setTheme) settings.theme = t.dataset.setTheme;
        if (t.dataset.font) settings.font = t.dataset.font;
        saveSettings();
        refreshPanel();
      }
      return;
    }
    // 點正文區 → 顯示 / 隱藏上下工具列
    if (e.target.closest('.content') && !e.target.closest('a,button')) {
      reader.classList.toggle('bars');
      panel.hidden = true;
    }
  });
  const onKey = (e) => {
    if (e.key === 'ArrowLeft') show(index - 1);
    if (e.key === 'ArrowRight') show(index + 1);
  };
  window.addEventListener('scroll', saveProgress, { passive: true });
  window.addEventListener('keydown', onKey);

  show(index, firstRatio); // 不 await：讓 cleanup 立刻註冊，載入中離開也能正確收尾

  return () => {
    saveNow(); // 離開閱讀頁前先存好位置
    document.body.classList.remove('reading');
    window.removeEventListener('scroll', saveProgress);
    window.removeEventListener('keydown', onKey);
  };
}

// ================= 啟動 =================
render();
