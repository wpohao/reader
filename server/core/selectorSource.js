// 規則式書源引擎：一般小說站只要填 CSS selector 規則就能接上。
//
// 取值語法（spec）：'CSS選擇器@屬性'
//   'h3 a'        → 第一個符合元素的文字
//   'h3 a@href'   → 第一個符合元素的 href（自動轉絕對網址）
//   '@href'       → 目前元素本身的 href
//   '@text'       → 目前元素本身的文字
//
// 規則範例見 server/sources/_template.js

import * as cheerio from 'cheerio';
import { fetchText, absUrl } from './http.js';
import { htmlToParagraphs, cleanText } from './extract.js';

export function parseSpec(spec) {
  if (!spec) return null;
  const i = spec.lastIndexOf('@');
  if (i >= 0 && /^[\w-]+$/.test(spec.slice(i + 1))) {
    return { sel: spec.slice(0, i).trim(), attr: spec.slice(i + 1) };
  }
  return { sel: spec.trim(), attr: 'text' };
}

export function pick($, $ctx, spec, pageUrl) {
  const p = parseSpec(spec);
  if (!p) return '';
  const $el = p.sel ? $ctx.find(p.sel).first() : $ctx.first();
  if (!$el.length) return '';
  if (p.attr === 'text') return cleanText($el.text());
  if (p.attr === 'html') return $el.html() ?? '';
  const v = ($el.attr(p.attr) ?? '').trim();
  return p.attr === 'href' || p.attr === 'src' ? absUrl(v, pageUrl) : v;
}

const fill = (tpl, key) => tpl?.replaceAll('{key}', encodeURIComponent(key));

export function createSelectorSource(rule) {
  const reqOpts = { charset: rule.charset, headers: rule.headers };

  return {
    id: rule.id,
    name: rule.name,
    hosts: rule.hosts ?? [new URL(rule.baseUrl).hostname],

    async search(key) {
      const s = rule.search;
      const body = fill(s.body, key);
      const { text, url } = await fetchText(fill(s.url, key), {
        ...reqOpts,
        method: s.method ?? (body ? 'POST' : 'GET'),
        body,
        headers: { ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}), ...rule.headers },
      });
      const $ = cheerio.load(text);
      const out = [];
      $(s.list).each((_, el) => {
        const $el = $(el);
        const title = pick($, $el, s.title, url);
        const bookUrl = pick($, $el, s.link, url);
        if (!title || !bookUrl) return;
        out.push({
          title,
          author: stripLabel(pick($, $el, s.author, url)),
          intro: pick($, $el, s.intro, url),
          bookUrl,
        });
      });
      return out;
    },

    async toc(bookUrl) {
      const t = rule.toc;
      let pageUrl = t.urlFrom ? t.urlFrom(bookUrl) : bookUrl;
      const visited = new Set();
      const seen = new Set();
      const chapters = [];
      let info = { title: '', author: '', intro: '' };

      for (let page = 0; pageUrl && page < (t.maxPages ?? 50); page++) {
        visited.add(pageUrl);
        const { text, url } = await fetchText(pageUrl, reqOpts);
        const $ = cheerio.load(text);
        const root = $.root();
        if (page === 0) {
          info = {
            title: pick($, root, t.title, url),
            author: stripLabel(pick($, root, t.author, url)),
            intro: pick($, root, t.intro, url),
          };
        }
        $(t.list).each((_, el) => {
          const $el = $(el);
          const href = pick($, $el, t.link ?? '@href', url);
          if (!href || seen.has(href)) return;
          seen.add(href);
          chapters.push({ title: pick($, $el, t.chapterTitle ?? '@text', url) || `第 ${chapters.length + 1} 章`, url: href });
        });
        const next = t.nextPage ? pick($, root, t.nextPage, url) : '';
        pageUrl = next && !visited.has(next) ? next : null;
      }
      if (t.reverse) chapters.reverse();
      return { ...info, chapters };
    },

    async chapter(chapterUrl) {
      const c = rule.chapter;
      let pageUrl = chapterUrl;
      const visited = new Set();
      const paragraphs = [];
      let title = '';

      for (let page = 0; pageUrl && page < (c.maxPages ?? 10); page++) {
        visited.add(pageUrl);
        const { text, url } = await fetchText(pageUrl, reqOpts);
        const $ = cheerio.load(text);
        if (page === 0) title = pick($, $.root(), c.title, url);
        const $content = $(c.content).first();
        if (!$content.length) throw new Error(`找不到正文（規則 content="${c.content}" 可能失效）`);
        $content.find(['script', 'style', ...(c.remove ?? [])].join(',')).remove();

        let ps = htmlToParagraphs($, $content);
        for (const re of c.removeText ?? []) ps = ps.map((p) => p.replace(new RegExp(re, 'g'), '').trim());
        paragraphs.push(...ps.filter(Boolean));

        let next = c.nextPage ? pick($, $.root(), c.nextPage.selector, url) : '';
        if (next && c.nextPage.match && !new RegExp(c.nextPage.match).test(next)) next = '';
        pageUrl = next && !visited.has(next) ? next : null;
      }
      return { title, paragraphs };
    },
  };
}

// 「作者：某某」→「某某」
function stripLabel(s) {
  return s.replace(/^(作\s*者|作者名)\s*[:：]\s*/, '').trim();
}
