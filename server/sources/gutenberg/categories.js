// 藏書分類。build-catalog 用 match() 幫每本書貼分類標籤；伺服器把 featured（精選）排在最前面，其餘依書名排序。
// 古騰堡沒有提供熱門度資料，精選是人工挑的經典，編號已對照官方書目（2026-11）。
// 英文書有 4 萬多本，「哲學思想」「歷史傳記」只放英文精選，避免被冷門書淹沒。

const shelf = (b, re) => b.split(';').some((x) => re.test(x.trim()));

export const CATEGORIES = [
  {
    id: 'zh-novel',
    name: '中文小說',
    match: (bk) => bk.l === 'zh' && (shelf(bk.b, /Novels|Short Stories|Romance|Adventure|Science-Fiction|Crime|Humour/) || /fiction/i.test(bk.s)),
    // 紅樓夢、西遊記、三國志演義、水滸傳、儒林外史、封神演義、吶喊
    featured: [24264, 23962, 23950, 23863, 24032, 23910, 27166],
  },
  {
    id: 'en-lit',
    name: '英文文學',
    match: (bk) => bk.l === 'en' && shelf(bk.b, /Classics of Literature/),
    // 傲慢與偏見、白鯨記、科學怪人、愛麗絲夢遊仙境、福爾摩斯冒險史、戰爭與和平、簡愛、德古拉、雙城記、遠大前程、
    // 格雷的畫像、咆哮山莊、小婦人、湯姆歷險記、哈克歷險記、罪與罰、安娜．卡列尼娜、基度山恩仇記、悲慘世界、變形記、
    // 尤利西斯、金銀島、艾瑪、奧德賽、唐吉訶德、黑暗之心、時光機器、世界大戰、彼得潘、大亨小傳
    featured: [
      1342, 2701, 84, 11, 1661, 2600, 1260, 345, 98, 1400, 174, 768, 514, 74, 76, 2554, 1399, 1184, 135, 5200, 4300, 120, 158,
      1727, 996, 219, 35, 36, 16, 64317,
    ],
  },
  {
    id: 'philosophy',
    name: '哲學思想',
    match: (bk) => bk.l === 'zh' && !/fiction/i.test(bk.s) && shelf(bk.b, /Philosophy|Religion/),
    // 論語、道德經、孟子；理想國、沉思錄、查拉圖斯特拉如是說、善惡的彼岸、君王論、論語（英譯）、
    // 哲學問題、純粹理性批判、蘇格拉底的申辯、利維坦、湖濱散記
    featured: [23839, 7337, 24178, 1497, 2680, 1998, 4363, 1232, 3330, 5827, 4280, 1656, 3207, 205],
  },
  {
    id: 'history',
    name: '歷史傳記',
    match: (bk) => bk.l === 'zh' && !/fiction/i.test(bk.s) && (shelf(bk.b, /History|Biographies/) || /history/i.test(bk.s)),
    // 史記、漢書、三國志；戰爭與和平、歷史（希羅多德）、伯羅奔尼撒戰爭史、高盧戰記、希臘羅馬名人傳、
    // 羅馬帝國衰亡史、富蘭克林自傳、道格拉斯自述、孫子兵法（英譯）、懺悔錄
    featured: [24226, 23841, 25606, 2600, 2707, 7142, 10657, 674, 25717, 148, 23, 132, 3296],
  },
  {
    id: 'zh-poetry',
    name: '詩詞戲曲',
    match: (bk) => bk.l === 'zh' && (shelf(bk.b, /Poetry|Plays/) || /poetry|drama/i.test(bk.s)),
    featured: [],
  },
];
