// 用本機假網站驗證規則引擎：搜尋、目錄（含分頁、去重）、章節（GBK、分頁、清廣告）。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createSelectorSource, parseSpec } from '../server/core/selectorSource.js';

const GBK_第一章 = Buffer.from([0xb5, 0xda, 0xd2, 0xbb, 0xd5, 0xc2]);

const pages = {
  '/search?q=%E6%B8%AC%E8%A9%A6': `<html><meta charset="utf-8"><body>
    <div class="item"><a class="name" href="/b/1/">測試之書</a><span class="author">作者：小明</span></div>
    <div class="item"><a class="name" href="/b/2/">另一本</a><span class="author">小華</span></div>
    <div class="item"><span>沒有連結的雜訊</span></div></body></html>`,
  '/b/1/': `<html><meta charset="utf-8"><body>
    <div id="info"><h1>測試之書</h1><p class="author">作者：小明</p></div>
    <dl id="list"><dd><a href="/b/1/1.html">第一章</a></dd><dd><a href="1.html">第一章（重複）</a></dd><dd><a href="/b/1/2.html">第二章</a></dd></dl>
    <a class="next" href="/b/1/index_2.html">下一頁</a></body></html>`,
  '/b/1/index_2.html': `<html><meta charset="utf-8"><body>
    <dl id="list"><dd><a href="/b/1/3.html">第三章</a></dd></dl>
    <a class="next" href="/b/1/">回第一頁（不可無限循環）</a></body></html>`,
  '/b/1/1.html': Buffer.concat([
    Buffer.from('<html><head><meta charset="gbk"></head><body><h1>'),
    GBK_第一章,
    Buffer.from(
      '</h1><div id="content">&nbsp;&nbsp;&nbsp;&nbsp;Line A<br><br>&nbsp;&nbsp;Line B<script>ad()</script><p class="ad">AD</p>Visit example.com now<br></div>' +
        '<a id="next" href="/b/1/1_2.html">next page</a></body></html>',
    ),
  ]),
  '/b/1/1_2.html': `<html><meta charset="utf-8"><body><div id="content">Line C</div>
    <a id="next" href="/b/1/2.html">next chapter</a></body></html>`,
};

let server;
let base;

before(async () => {
  server = http.createServer((req, res) => {
    const body = pages[req.url];
    if (!body) return res.writeHead(404).end('nf');
    res.writeHead(200, { 'Content-Type': 'text/html' }); // 故意不帶 charset，測 <meta> 偵測
    res.end(body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const makeSource = () =>
  createSelectorSource({
    id: 'fake',
    name: '假網站',
    baseUrl: base,
    search: { url: `${base}/search?q={key}`, list: '.item', title: 'a.name', link: 'a.name@href', author: '.author' },
    toc: { title: '#info h1', author: '#info .author', list: '#list dd a', nextPage: 'a.next@href' },
    chapter: {
      title: 'h1',
      content: '#content',
      remove: ['.ad'],
      removeText: ['Visit example\\.com now'],
      nextPage: { selector: '#next@href', match: '_\\d+\\.html$' },
    },
  });

test('parseSpec', () => {
  assert.deepEqual(parseSpec('h3 a@href'), { sel: 'h3 a', attr: 'href' });
  assert.deepEqual(parseSpec('h3 a'), { sel: 'h3 a', attr: 'text' });
  assert.deepEqual(parseSpec('@href'), { sel: '', attr: 'href' });
  assert.equal(parseSpec(undefined), null);
});

test('search：解析列表、去掉「作者：」、略過無連結項目', async () => {
  const r = await makeSource().search('測試');
  assert.equal(r.length, 2);
  assert.deepEqual(r[0], { title: '測試之書', author: '小明', intro: '', bookUrl: `${base}/b/1/` });
});

test('toc：跨分頁、相對網址、重複連結去重、不會循環', async () => {
  const t = await makeSource().toc(`${base}/b/1/`);
  assert.equal(t.title, '測試之書');
  assert.equal(t.author, '小明');
  assert.deepEqual(
    t.chapters.map((c) => [c.title, c.url]),
    [
      ['第一章', `${base}/b/1/1.html`],
      ['第二章', `${base}/b/1/2.html`],
      ['第三章', `${base}/b/1/3.html`],
    ],
  );
});

test('chapter：GBK 解碼、章內分頁、清廣告、不跨到下一章', async () => {
  const c = await makeSource().chapter(`${base}/b/1/1.html`);
  assert.equal(c.title, '第一章');
  assert.deepEqual(c.paragraphs, ['Line A', 'Line B', 'Line C']);
});
