// 把 HTML 正文區塊轉成「段落陣列」，前端用 <p> 逐段顯示。

const BLOCK = 'p,div,h1,h2,h3,h4,h5,h6,li,tr,blockquote,section,article,dd,dt,pre';

/** 單行文字：所有空白（含全形空白、&nbsp;）壓成一個空格 */
export function cleanText(s) {
  return String(s ?? '').replace(/[\s　 ]+/g, ' ').trim();
}

/** 以 <br> 與區塊元素為界切段，去掉每段頭尾空白（縮排交給 CSS） */
export function htmlToParagraphs($, $root) {
  const $c = $root.clone();
  $c.find('br').replaceWith('\n');
  $c.find(BLOCK).each((_, el) => {
    $(el).before('\n');
    $(el).after('\n');
  });
  return $c
    .text()
    .split('\n')
    .map((line) => line.replace(/[ \t\r\f\v ]+/g, ' ').replace(/^[\s　]+|[\s　]+$/g, ''))
    .filter(Boolean);
}
