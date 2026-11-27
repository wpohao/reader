// 抓網頁的共用工具：處理逾時、User-Agent、編碼（很多中文小說站還是 GBK）。
// 只用標準 fetch / TextDecoder，日後可直接搬到 Cloudflare Workers。

const DEFAULT_UA =
  'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';

export async function fetchText(url, { charset, method = 'GET', body, headers = {}, timeout = 15000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, {
      method,
      body,
      redirect: 'follow',
      signal: ctrl.signal,
      headers: { 'User-Agent': DEFAULT_UA, 'Accept-Language': 'zh-TW,zh;q=0.9', ...headers },
    });
    if (!res.ok) {
      const host = new URL(url).hostname;
      if (res.status === 429) throw new Error(`${host} 限制請求頻率（HTTP 429），請稍後再試`);
      if (res.status === 403) throw new Error(`${host} 拒絕存取（HTTP 403），可能有防爬蟲機制`);
      throw new Error(`${host} 回應 HTTP ${res.status}`);
    }
    const buf = await res.arrayBuffer();
    const enc = charset || detectCharset(res.headers.get('content-type'), buf) || 'utf-8';
    return { text: decode(buf, enc), url: res.url || url };
  } catch (e) {
    if (e.name === 'AbortError') throw new Error(`連線逾時：${url}`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchJson(url, opts) {
  const { text } = await fetchText(url, { ...opts, charset: 'utf-8' });
  return JSON.parse(text);
}

function detectCharset(contentType, buf) {
  const fromHeader = /charset=["']?([\w-]+)/i.exec(contentType || '');
  if (fromHeader) return fromHeader[1].toLowerCase();
  const head = new TextDecoder('latin1').decode(buf.slice(0, 4096));
  const fromMeta = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head);
  if (fromMeta) return fromMeta[1].toLowerCase();
  return null;
}

function decode(buf, enc) {
  try {
    return new TextDecoder(enc).decode(buf);
  } catch {
    return new TextDecoder('utf-8').decode(buf);
  }
}

export function absUrl(href, base) {
  if (!href || /^(javascript|mailto|tel):/i.test(href)) return '';
  try {
    return new URL(href, base).href;
  } catch {
    return '';
  }
}
