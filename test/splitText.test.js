import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripGutenberg, toParagraphs, splitChapters } from '../server/core/splitText.js';

const wrap = (body) =>
  `The Project Gutenberg eBook of X\n\nLicense blah\n\n*** START OF THE PROJECT GUTENBERG EBOOK X ***\n${body}\n*** END OF THE PROJECT GUTENBERG EBOOK X ***\n\nMore license`;

test('stripGutenberg：去掉頭尾版權說明', () => {
  const t = stripGutenberg(wrap('Hello'));
  assert.equal(t.trim(), 'Hello');
});

test('toParagraphs：英文硬換行補空格、中文直接接', () => {
  assert.deepEqual(toParagraphs('It was a\ndark night.\n\n天下皆知\n美之為美'), ['It was a dark night.', '天下皆知美之為美']);
});

test('英文：略過書前目錄、BOOK 前綴、保留序言', () => {
  const body = [
    'Contents',
    'CHAPTER I',
    'CHAPTER II',
    'CHAPTER III',
    'A long preface '.repeat(30),
    'BOOK ONE',
    'CHAPTER I',
    'Once upon a time there was a very long story about something.',
    'CHAPTER II',
    'And then many more things happened to many people in the town.',
    'BOOK TWO',
    'CHAPTER I',
    'Finally everything ended, and everyone went home to sleep well.',
  ].join('\n\n');
  const ch = splitChapters(toParagraphs(stripGutenberg(wrap(body))));
  assert.deepEqual(
    ch.map((c) => c.title),
    ['卷首', 'BOOK ONE・CHAPTER I', 'BOOK ONE・CHAPTER II', 'BOOK TWO・CHAPTER I'],
  );
  assert.ok(!ch[0].paragraphs.includes('CHAPTER II'), '卷首不應包含目錄條目');
});

test('中文：第X回＋回目併入章名；很短的章也保留', () => {
  const body = ['第一回', '甄士隱夢幻識通靈', '列位看官，你道此書從何而來？', '第二回', '賈夫人仙逝揚州城', '詩云：一局輸贏料不真。', '第三回', '反者道之動。'].join('\n\n');
  const ch = splitChapters(toParagraphs(body));
  assert.deepEqual(
    ch.map((c) => c.title),
    ['第一回 甄士隱夢幻識通靈', '第二回 賈夫人仙逝揚州城', '第三回'],
  );
});

test('找不到章節標題時按字數切段', () => {
  const ps = Array.from({ length: 50 }, (_, i) => `段落${i} ` + '字'.repeat(500));
  const ch = splitChapters(ps);
  assert.ok(ch.length > 1);
  assert.equal(ch[0].title, '第 1 部分');
  assert.equal(ch.flatMap((c) => c.paragraphs).length, 50);
});

test('removeIllustrations：刪插圖說明、保留包在插圖裡的章名', async () => {
  const { removeIllustrations } = await import('../server/core/splitText.js');
  const t = removeIllustrations('A\n\n[Illustration: ·TITLE·\n\nChapter I.]\n\nB\n\n[Illustration:\n\n“Quote”\n\n[_Copyright 1894._]]\n\nCHAPTER II.\n\n[Illustration]\n\nC');
  assert.deepEqual(toParagraphs(t), ['A', 'Chapter I.', 'B', 'CHAPTER II.', 'C']);
});

test('英文入門書格式：LESSON、_THE FIRST CHAPTER_、編號篇名、全大寫篇名', () => {
  const body = (n) => `Some easy words for lesson ${n}. The cat sat on the mat.`;
  const split = (txt) => splitChapters(toParagraphs(stripGutenberg(txt))).map((c) => c.title);

  assert.deepEqual(split(['LESSON I.', body(1), 'LESSON II.', body(2), 'LESSON III.', body(3)].join('\n\n')), [
    'LESSON I.',
    'LESSON II.',
    'LESSON III.',
  ]);
  assert.deepEqual(
    split(['_THE FIRST CHAPTER_', 'PUDDLEBY', body(1), '_THE SECOND CHAPTER_', 'ANIMAL LANGUAGE', body(2), '_THE TWENTY-FIRST CHAPTER_', 'HOME', body(3)].join('\n\n')),
    ['THE FIRST CHAPTER PUDDLEBY', 'THE SECOND CHAPTER ANIMAL LANGUAGE', 'THE TWENTY-FIRST CHAPTER HOME'],
  );
  assert.deepEqual(split(['01 My Early Home', body(1), '02 The Hunt', body(2), '03 My Breaking In', body(3)].join('\n\n')), [
    '01 My Early Home',
    '02 The Hunt',
    '03 My Breaking In',
  ]);
  const fables = ['THE WOLF AND THE KID', 'THE FOX AND THE GRAPES', 'THE LION AND THE MOUSE', 'BELLING THE CAT', 'THE BUNDLE OF STICKS'];
  const long = 'A long fable text that goes on and on about animals and lessons. '.repeat(6);
  assert.deepEqual(split(fables.flatMap((f) => [f, long]).join('\n\n')), fables);
});
