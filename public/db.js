// IndexedDB：書架（books）與已下載章節（chapters），資料存在手機瀏覽器內，可離線閱讀。

const DB_NAME = 'novel-reader';
const VERSION = 1;
let dbPromise;

function open() {
  return (dbPromise ??= new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, VERSION);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('books', { keyPath: 'id' });
      d.createObjectStore('chapters', { keyPath: 'key' }).createIndex('bookId', 'bookId');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  }));
}

const wrap = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

async function store(name, mode = 'readonly') {
  return (await open()).transaction(name, mode).objectStore(name);
}

const chapterKey = (bookId, url) => `${bookId}|${url}`;

export const db = {
  async listBooks() {
    const all = await wrap((await store('books')).getAll());
    return all.sort((a, b) => (b.readAt || b.addedAt) - (a.readAt || a.addedAt));
  },
  async getBook(id) {
    return wrap((await store('books')).get(id));
  },
  async putBook(book) {
    return wrap((await store('books', 'readwrite')).put(book));
  },
  async deleteBook(id) {
    const tx = (await open()).transaction(['books', 'chapters'], 'readwrite');
    tx.objectStore('books').delete(id);
    const chapters = tx.objectStore('chapters');
    chapters.index('bookId').openKeyCursor(IDBKeyRange.only(id)).onsuccess = (e) => {
      const cur = e.target.result;
      if (!cur) return;
      chapters.delete(cur.primaryKey);
      cur.continue();
    };
    return new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  },
  /** 只清掉某本書的已下載章節（目錄重整時用） */
  async clearChapters(bookId) {
    const tx = (await open()).transaction('chapters', 'readwrite');
    const chapters = tx.objectStore('chapters');
    chapters.index('bookId').openKeyCursor(IDBKeyRange.only(bookId)).onsuccess = (e) => {
      const cur = e.target.result;
      if (!cur) return;
      chapters.delete(cur.primaryKey);
      cur.continue();
    };
    return new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  },
  async getChapter(bookId, url) {
    return wrap((await store('chapters')).get(chapterKey(bookId, url)));
  },
  async putChapter(bookId, url, data) {
    return wrap((await store('chapters', 'readwrite')).put({ key: chapterKey(bookId, url), bookId, url, ...data, savedAt: Date.now() }));
  },
  /** 已下載章節的網址集合 */
  async cachedUrls(bookId) {
    const keys = await wrap((await store('chapters')).index('bookId').getAllKeys(IDBKeyRange.only(bookId)));
    const n = bookId.length + 1;
    return new Set(keys.map((k) => k.slice(n)));
  },
};
