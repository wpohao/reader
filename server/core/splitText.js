// 把一整本純文字書（古騰堡 .txt）切成章節。
//
// 流程：去掉古騰堡版權頁頭尾 → 依空行分段（並接回被硬換行切斷的句子）
//      → 用標題規則找章節 → 找不到就按字數平均切。

const CJK = /[　-〿㐀-鿿豈-﫿＀-￯]/;

/** 去掉 *** START OF ... *** 之前與 *** END OF ... *** 之後的古騰堡說明 */
export function stripGutenberg(text) {
  let t = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const start = t.search(/^\*{3}\s*START OF (THE|THIS) PROJECT GUTENBERG.*$/im);
  if (start >= 0) t = t.slice(t.indexOf('\n', start) + 1);
  const end = t.search(/^\*{3}\s*END OF (THE|THIS) PROJECT GUTENBERG/im);
  if (end >= 0) t = t.slice(0, end);
  // _斜體_ 標記拿掉（「_THE FIRST CHAPTER_」才認得出是章名，閱讀時也比較乾淨）
  t = t.replace(/_([^_]{1,500}?)_/g, '$1');
  return removeIllustrations(t);
}

/**
 * 去掉插圖說明「[Illustration]」「[Illustration: 圖說…]」「[Picture: …]」（可能跨多行、內含巢狀中括號）。
 * 有些書把章名包在插圖裡（「[Illustration: ·PRIDE AND PREJUDICE· … Chapter I.]」），那行章名要留下。
 */
export function removeIllustrations(text) {
  let out = '';
  let pos = 0;
  const re = /\[(Illustration|Picture)/gi;
  let m;
  while ((m = re.exec(text))) {
    let depth = 0;
    let i = m.index;
    for (; i < text.length; i++) {
      if (text[i] === '[') depth++;
      else if (text[i] === ']' && --depth === 0) break;
    }
    const block = text.slice(m.index, i + 1);
    const keep = block
      .split('\n')
      .map((l) => l.replace(/^\[(Illustration|Picture):?/i, '').replace(/[\]\s]+$/, '').trim())
      .filter((l) => HEADINGS.some((h) => isHeading(l, h)));
    out += text.slice(pos, m.index) + keep.map((l) => `\n\n${l}\n\n`).join('');
    pos = i + 1;
    re.lastIndex = pos;
  }
  return out + text.slice(pos);
}

/**
 * 分段。古騰堡的檔案有兩種寫法，都要支援：
 *  - 段落之間空一行（多數英文書）
 *  - 不空行，新段落開頭縮排兩個全形空白（例如紅樓夢），章名也直接夾在內文中
 * 同一段被硬換行切斷的句子會接回去（中文直接接，英文補空格）；「-----」分隔線丟掉。
 */
export function toParagraphs(text) {
  const out = [];
  let cur = '';
  let headingOpen = false; // 英文章名太長被折成兩行時，第二行要接回章名
  const flush = () => {
    if (cur) out.push(cur);
    cur = '';
    headingOpen = false;
  };
  for (const raw of text.split('\n')) {
    const t = raw.trim();
    // 空行、分隔線「-----」「* * * * *」都當段落分界
    if (!t || /^[-=_~─—*]{5,}$/.test(t) || /^(\*\s*){3,}$/.test(t)) {
      flush();
      continue;
    }
    if (headingOpen && !/^\s{2,}/.test(raw) && !HEADINGS.some((re) => isHeading(t, re))) {
      cur += ' ' + t;
      flush();
      continue;
    }
    if (headingOpen) flush();
    // 原檔排版錯誤：章名和第一句內文黏在同一行（「第一零四回　醉金剛…　話說賈雨村剛欲過渡，」）→ 拆開
    const glued = GLUED_HEADING.exec(t);
    if (glued && PUNCT.test(glued[2])) {
      const segs = glued[2].split(/[\s　]+/);
      let k = 0;
      while (k < segs.length && !PUNCT.test(segs[k]) && segs[k].length <= 20) k++;
      flush();
      out.push([glued[1], ...segs.slice(0, k)].join(' '));
      cur = segs.slice(k).join('');
      continue;
    }
    const indented = /^(　|\s{2,})/.test(raw);
    const heading = HEADINGS.some((re) => isHeading(t, re));
    if (indented || heading) flush();
    cur = cur ? cur + (CJK.test(cur.at(-1)) && CJK.test(t[0]) ? '' : ' ') + t : t;
    if (heading) {
      // 英文章名若沒以句點等結尾、下一行緊接著（沒空行）就可能是折行；中文章名不接，避免吃掉內文
      if (!CJK.test(t) && t.length >= 40 && !/[.!?:)\]]$/.test(t)) headingOpen = true;
      else flush();
    }
  }
  flush();
  return out.map((p) => p.replace(/^[\s　]+/, ''));
}

const NUM = '[一二三四五六七八九十百千零〇两兩廿卅0-9０-９]+';
const ROMAN = '[IVXLCDM]+';
// 英文標題字只接受「全大寫」或「首字大寫」（BOOK / Book），避免內文的「part one to another.」被當成標題
const words = (s) =>
  s
    .split('|')
    .flatMap((w) => [w, w[0] + w.slice(1).toLowerCase()])
    .join('|');
const EN_WORD = words(
  'ONE|TWO|THREE|FOUR|FIVE|SIX|SEVEN|EIGHT|NINE|TEN|ELEVEN|TWELVE|THIRTEEN|FOURTEEN|FIFTEEN|SIXTEEN|SEVENTEEN|EIGHTEEN|NINETEEN|TWENTY|THIRTY|FORTY|FIFTY|' +
    'FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH|SEVENTH|EIGHTH|NINTH|TENTH|ELEVENTH|TWELFTH|THIRTEENTH|FOURTEENTH|FIFTEENTH|SIXTEENTH|' +
    'SEVENTEENTH|EIGHTEENTH|NINETEENTH|TWENTIETH|THIRTIETH|FORTIETH|FIFTIETH|LAST',
);
// 可組合：「TWENTY-FIRST」「Thirty Two」
const EN_NUM = `(?:${EN_WORD})(?:[- ](?:${EN_WORD}))?`;

// 「大段落」（卷、部、BOOK、PART、尾聲）：只當章名前綴
const MAJOR = [
  new RegExp(`^(第${NUM}[卷部集冊册]|卷${NUM})(\\s|　|$|[：:])`),
  new RegExp(`^(${words('BOOK|PART|VOLUME')})\\s+(${ROMAN}|\\d+|${EN_NUM})\\b`),
  new RegExp(`^((${EN_NUM})\\s+)?(${words('EPILOGUE')})\\b`), // 戰爭與和平「FIRST EPILOGUE」
];
// 章節標題：依序嘗試，第一個能切出足夠章數的規則勝出
const MINOR = [
  new RegExp(`^第${NUM}[回章節节篇折則则]`),
  new RegExp(`^.{1,10}第${NUM}$`), // 論語「學而第一」這類
  new RegExp(`^(${words('CHAPTER|LETTER|LESSON|STAVE|ACT|CANTO|SCENE')})\\s+(${ROMAN}|\\d+|${EN_NUM})\\b`), // LESSON：McGuffey 課本
  new RegExp(`^(${words('THE')})\\s+(${EN_NUM})\\s+(${words('BOOK|PART|CHAPTER')})\\.?$`), // 沉思錄「THE FIRST BOOK」、杜立德醫生「THE FIRST CHAPTER」
  new RegExp(`^(${ROMAN})\\.\\s+[A-Z][A-Z0-9 ,'’:;!?&-]+$`), // 「I. A SCANDAL IN BOHEMIA」短篇集的篇名（全大寫）
  new RegExp(`^(${ROMAN})\\.?$`), // 單獨一行的羅馬數字
  /^\d{1,3}\.?$/,
];
// 以下兩條較寬鬆：只用來「認章」，不參與分段（避免把一般段落中的行拆開）；這類章名前後一定有空行
// 「編號＋篇名」（黑神駒「01 My Early Home」）：排在卷名規則之前，否則黑神駒會只切成 Part I/II/III
const NUMBERED_TITLE = /^\d{1,3}\s+[A-Z][\w’'"“”,;:!?&-]*(\s+[\w’'"“”,;:!?&-]+)*$/;
// 最後手段：全大寫的篇名（伊索寓言「THE WOLF AND THE KID」），至少兩個字；排在卷名規則之後（奧德賽的全大寫摘要行不能當章）
const LOOSE = [/^(?=.*[A-Z]{2})[A-Z][A-Z0-9’',;:!?&-]*(\s+[A-Z0-9’',;:!?&-]+)+$/];

const HEADINGS = [...MAJOR, ...MINOR]; // 分段用
const PUNCT = /[，。；！？．]/;
const GLUED_HEADING = new RegExp(`^(第${NUM}[回章節节])[\\s\\u3000]+(.+)$`);
const CHUNK = 6000; // 找不到章節時，每段約這麼多字
const SENTENCE_END = /[。！？；.!?;」”"']$/;

// 標題不會有中文句讀（避免「第四回中既將薛家母子……」這種內文被當成章名）
const isHeading = (p, re) => p.length <= 100 && !/[，。；！？．]/.test(p) && re.test(p);
// 標題的編號部分，例如「CHAPTER I. Down the Rabbit-Hole」→「CHAPTER I」，用來比對目錄條目與正文標題
const headingKey = (raw, re) =>
  (raw.match(re)?.[0] ?? raw)
    .replace(/\s+/g, ' ') // 目錄「01␣␣␣␣My Early Home」與正文「01 My Early Home」要視為同一條
    .replace(/[\s.:：、]+$/, '');
// 目錄條目：標題後沒有內文，或只有一小段不成句的字（副標）。道德經有的章只有十幾字，但一定有句號，不會被誤判
const isTocEntry = (body) => {
  const s = body.join('');
  return s.length < 40 && !body.some((p) => SENTENCE_END.test(p) || /[。！？]/.test(p));
};

const MAX_CHAPTER = 40000; // 單章超過這個字數就拆成數頁，避免手機一次渲染太多（例如理想國 55 萬字的導讀）
const PART_SIZE = 20000;

/** 回傳 [{ title, paragraphs }] */
export function splitChapters(paragraphs) {
  return findChapters(paragraphs).flatMap(splitLong);
}

function splitLong(ch) {
  const total = ch.paragraphs.reduce((n, p) => n + p.length, 0);
  if (total <= MAX_CHAPTER) return [ch];
  const n = Math.ceil(total / PART_SIZE);
  const target = total / n;
  const parts = [];
  let cur = [];
  let size = 0;
  for (const p of ch.paragraphs) {
    cur.push(p);
    size += p.length;
    if (size >= target && parts.length < n - 1) {
      parts.push(cur);
      cur = [];
      size = 0;
    }
  }
  if (cur.length) parts.push(cur);
  return parts.map((ps, i) => ({ title: `${ch.title}（${i + 1}/${parts.length}）`, paragraphs: ps }));
}

function findChapters(paragraphs) {
  for (const re of [...MINOR, NUMBERED_TITLE]) {
    const chapters = splitBy(paragraphs, re);
    if (chapters && chapters.length >= 3) return chapters;
  }
  // 只有卷/部，沒有章（奧德賽「BOOK I」）
  for (const re of MAJOR) {
    const chapters = splitBy(paragraphs, re, true);
    if (chapters && chapters.length >= 2) return chapters;
  }
  // 寬鬆規則較容易誤判，要求更嚴：至少 5 章，且沒有哪一章超過全書一半
  const total = paragraphs.reduce((n, p) => n + p.length, 0);
  for (const re of LOOSE) {
    const chapters = splitBy(paragraphs, re);
    if (!chapters || chapters.length < 5) continue;
    const biggest = Math.max(...chapters.map((c) => c.paragraphs.reduce((n, p) => n + p.length, 0)));
    if (biggest <= total / 2) return foldLeadingFrontMatter(chapters);
  }
  return chunk(paragraphs);
}

// 全大寫規則會把書前的版權頁、插畫家名字、目錄（每行結尾是頁碼）也當成「章」→ 開頭這類併回卷首
function foldLeadingFrontMatter(chapters) {
  const isFront = (c) => {
    if (c.title === '卷首') return true;
    const ps = c.paragraphs;
    const size = ps.reduce((n, p) => n + p.length, 0);
    const pageRefs = ps.filter((p) => /\s\d{1,4}$/.test(p)).length;
    return size < 300 || (ps.length >= 5 && pageRefs / ps.length >= 0.5);
  };
  let k = 0;
  while (k < chapters.length - 1 && isFront(chapters[k])) k++;
  if (k === 0) return chapters;
  const front = chapters.slice(0, k).flatMap((c) => (c.title === '卷首' ? c.paragraphs : [c.title, ...c.paragraphs]));
  return [{ title: '卷首', paragraphs: front }, ...chapters.slice(k)];
}

function splitBy(paragraphs, re, majorOnly = false) {
  const marks = [];
  let major = '';
  paragraphs.forEach((p, i) => {
    // 卷名都很短（「BOOK ONE: 1805」「SECOND EPILOGUE」）；白鯨記鯨類學那章有「BOOK III. (Duodecimo), CHAPTER II. …」這種內文，不能當卷名
    if (!majorOnly && p.length <= 40 && MAJOR.some((m) => isHeading(p, m))) {
      major = p;
      marks.push({ i, major: true, title: p });
    } else if (isHeading(p, re)) {
      marks.push({ i, raw: p, title: p, inMajor: majorOnly || p.startsWith(major) ? '' : major });
    }
  });
  const minors = marks.filter((m) => !m.major);
  if (!minors.length) return null;

  const majorIdx = new Set(marks.filter((m) => m.major).map((m) => m.i));
  const entries = minors.map((m, k) => {
    const end = k + 1 < minors.length ? minors[k + 1].i : paragraphs.length;
    const body = paragraphs.slice(m.i + 1, end).filter((_, j) => !majorIdx.has(m.i + 1 + j));
    // 章名只有編號（「第一回」「CHAPTER IV.」）時，緊接的短標語（「甄士隱夢幻識通靈」）併入章名
    let title = m.title;
    const bare = m.raw.replace(re, '').replace(/^[\s.:：、　]+/, '') === '';
    if (bare && body.length > 1 && body[0].length <= 40 && !SENTENCE_END.test(body[0]) && !isHeading(body[0], re)) {
      title += ' ' + body.shift();
    }
    return { title: title.replace(/[\s　]+/g, ' '), inMajor: m.inMajor, key: headingKey(m.raw, re), paragraphs: body, start: m.i };
  });

  // 書前目錄：一串幾乎沒內文的標題。目錄最後一條後面若接著序言，
  // 它的「內文」其實是序言 → 也不算一章（判斷方式：章名跟這串目錄的第一條不同）
  const chapters = [];
  let tocRun = [];
  for (const e of entries) {
    if (isTocEntry(e.paragraphs)) {
      tocRun.push(e);
      continue;
    }
    const isTocTail = tocRun.length >= 2 && e.key !== tocRun[0].key;
    tocRun = [];
    if (!isTocTail) chapters.push(e);
  }
  if (!chapters.length) return null;

  // 卷名前綴（「BOOK ONE: 1805・CHAPTER I」）：真的有兩卷以上含章節才加。
  // 避免書前目錄裡的「Epilogue」被當成卷名，掛到白鯨記每一章前面
  if (new Set(chapters.map((c) => c.inMajor)).size >= 2) {
    for (const c of chapters) if (c.inMajor) c.title = `${c.inMajor}・${c.title}`;
  }

  // 第一章之前的內容（序、前言），去掉書前目錄那些標題行
  const markIdx = new Set(marks.map((m) => m.i));
  const front = paragraphs.slice(0, chapters[0].start).filter((_, i) => !markIdx.has(i));
  if (front.join('').length >= 300) chapters.unshift({ title: '卷首', paragraphs: front });
  return chapters.map(({ title, paragraphs }) => ({ title, paragraphs }));
}

function chunk(paragraphs) {
  const out = [];
  let cur = [];
  let size = 0;
  for (const p of paragraphs) {
    cur.push(p);
    size += p.length;
    if (size >= CHUNK) {
      out.push(cur);
      cur = [];
      size = 0;
    }
  }
  if (cur.length) out.push(cur);
  return out.map((ps, i) => ({ title: `第 ${i + 1} 部分`, paragraphs: ps }));
}
