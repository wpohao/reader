// 新增一般小說站的範本（複製本檔改名，填規則，再到 sources/index.js 註冊）。
// 規則都是 CSS selector；'選擇器@屬性' 取屬性，省略 @ 取文字。
// 調規則的方法：瀏覽器打開該站 → F12 → 對書名/目錄/正文按右鍵「檢查」看結構。

import { createSelectorSource } from '../core/selectorSource.js';

export default createSelectorSource({
  id: 'example', // 英數代號，不可重複
  name: '範例小說站', // 顯示名稱
  baseUrl: 'https://www.example.com',
  // charset: 'gbk',       // 網站不是 UTF-8 且自動判斷失敗時才填
  // hosts: ['example.com', 'm.example.com'], // 書頁/章節在其他網域時才填

  search: {
    url: 'https://www.example.com/search?q={key}', // {key} 會被換成關鍵字
    // body: 'searchkey={key}',                     // POST 搜尋時填（自動用 POST）
    list: '.result-list .item', // 每一筆搜尋結果
    title: '.book-name', // 書名
    link: '.book-name a@href', // 書頁（或目錄頁）連結
    author: '.author', // 可省略
    intro: '.intro', // 可省略
  },

  toc: {
    // urlFrom: (bookUrl) => bookUrl.replace('/book/', '/catalog/'), // 目錄頁跟書頁不同時
    title: '#info h1',
    author: '#info .author',
    intro: '#intro',
    list: '#list dd a', // 每一個章節連結元素
    // link: 'a@href',       // list 不是 <a> 時，指定連結在哪
    // nextPage: '.page a.next@href', // 目錄有分頁時
    // reverse: true,        // 網站目錄是倒序時
  },

  chapter: {
    title: 'h1',
    content: '#content', // 正文容器
    remove: ['.ads', 'p.note'], // 正文裡要刪的元素
    removeText: ['本章未完.*$', '請記住本站.*'], // 正文裡要刪的文字（正規表示式）
    // 一章拆成多頁時：只在下一頁網址符合 match 才繼續抓
    // nextPage: { selector: '#next_url@href', match: '_\\d+\\.html$' },
  },
});
