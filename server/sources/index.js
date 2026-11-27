// 書源註冊表：新增書源 → import 後加進 sources 陣列。
import { HttpError } from '../core/errors.js';
import gutenberg from './gutenberg/index.js';

export const sources = [gutenberg];

export function getSource(id) {
  const s = sources.find((x) => x.id === id);
  if (!s) throw new HttpError(400, `未知的書源：${id}`);
  return s;
}

/** 防止把伺服器當成任意網址代理：只允許抓書源自己的網域 */
export function assertAllowedUrl(source, url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new HttpError(400, '網址格式錯誤');
  }
  const ok = /^https?:$/.test(u.protocol) && source.hosts.some((h) => u.hostname === h || u.hostname.endsWith('.' + h));
  if (!ok) throw new HttpError(400, `網址不屬於書源「${source.name}」`);
}
