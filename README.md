# 小說閱讀器（Reader）

手機版網頁（PWA）閱讀器，書源是**古騰堡計畫 Project Gutenberg**（公有領域電子書，中文約 440 本、英文 6 萬多本）。

**分類瀏覽或搜尋 → 選一本 → 自動下載全文並切章 → 在閱讀器裡看**，章節會存在手機瀏覽器內，可離線閱讀。

## 快速開始

```bash
cd Reader
npm install
npm start          # 開發時可用 npm run dev（改後端程式會自動重啟）
```

啟動後終端機會印出網址：

- 電腦：`http://localhost:8787`
- 手機：`http://<電腦區網IP>:8787`（手機和電腦要連同一個 Wi-Fi；第一次啟動時 Windows 防火牆若跳出詢問，要允許「私人網路」）
- 換埠號：`PORT=8790 npm start`

手機瀏覽器開啟後，可用「加到主畫面」當成 App 使用。

> `npm start` 已帶 `--use-system-ca`，讓 Node 信任 Windows 憑證存放區（本機 Avast 會攔截 HTTPS，沒加這個參數會連不上外部網站）。

## 功能

| 頁面 | 功能 |
|---|---|
| 書架 | 列出收藏的書、閱讀進度、繼續閱讀、刪除（按兩次確認） |
| 找書 | 分類籤：**中文小說／英文文學／哲學思想／歷史傳記／詩詞戲曲**，每類先列精選經典，可「載入更多」；也可用書名、作者（中英文皆可）或古騰堡書號搜尋 |
| 書籍資訊 | 書名、作者、章數、目錄預覽，加入書架（第一次開啟某本書要下載全文，大本書可能要幾十秒） |
| 目錄 | 全部章節、已下載標記（●）、更新目錄、一鍵下載全部（離線） |
| 閱讀 | 點正文叫出工具列；上一章、下一章；字級、行距、背景（白／紙／綠／夜）、明體或黑體；自動記住讀到哪一章、捲到哪裡；自動預抓下一章；英文自動改成靠左對齊加斷字；電腦可用 ← → 鍵換章 |

## 架構

```
手機瀏覽器（PWA）                   本機 Node 伺服器                          古騰堡
┌──────────────────┐ /api/categories ┌──────────────────────────────┐
│ public/app.js    │ /api/browse     │ server/index.js               │
│ IndexedDB：      │ /api/search ──▶ │  └ sources/gutenberg/         │
│  書架、已下載章節 │ /api/toc        │     ├ data/catalog.json 書目  │  只在第一次開某本書時
└──────────────────┘ /api/chapter    │     ├ .cache/gutenberg/ 全文 │ ─────────────▶ www.gutenberg.org
                     ◀────────────── │     └ core/splitText.js 切章 │   （維護中就改用 PGLAF 鏡像）
                                     └──────────────────────────────┘
```

- **書目放在專案裡**（`data/catalog.json`，約 6MB，由官方 `pg_catalog.csv` 產生）：分類和搜尋都在本機完成，速度很快，古騰堡維護時也能瀏覽。
- **全文按需下載**：第一次打開某本書才下載 `.txt`，存到 `.cache/gutenberg/`，之後不再重抓。
- **自動切章**（`server/core/splitText.js`）：古騰堡一本書只有一個純文字檔，由程式辨識章名切開。支援的格式：
  - 中文：`第X回／章／節`、`學而第一`、`第X卷` 前綴
  - 英文：`CHAPTER / Chapter / LETTER`、`BOOK / PART / VOLUME` 前綴、`THE FIRST BOOK`、`I. A SCANDAL IN BOHEMIA`（短篇集）、單獨一行的羅馬數字、`EPILOGUE`
  - 自動略過書前目錄、刪除 `[Illustration]` 插圖說明，並修正原檔「章名和內文黏在同一行」的排版錯誤
  - 找不到章名時按字數切段；單章超過 4 萬字會拆成「（1/3）」等數頁，避免手機一次載入太多
- **切章版本號**：章節網址帶著切章規則版本（例如 `#v3.5`）。之後若修改切章規則，就把 `sources/gutenberg/index.js` 的 `SPLIT_VERSION` 加 1，書架上的舊書在閱讀時會自動重抓目錄，不會出現章名和內容對不上的情況。

**為什麼一定要有後端？** 瀏覽器的 CORS 限制不允許網頁直接抓其他網站的內容，所以由伺服器代為下載。伺服器只允許抓書源自己的網域，不能拿來當任意網址代理。

### 已驗證的書（切章結果）

| 書 | 結果 |
|---|---|
| 紅樓夢 | 120 回（含回目） |
| 論語／道德經 | 20 篇／81 章 |
| Pride and Prejudice | 卷首＋61 章 |
| War and Peace | 365 章，章名含「BOOK ONE: 1805」等前綴，尾聲標示 EPILOGUE |
| Moby Dick／Frankenstein | 135 章／4 封信＋24 章 |
| The Adventures of Sherlock Holmes | 12 篇（長篇再分頁） |
| Meditations／The Republic／The Odyssey | 12 卷／10 卷（長導讀分頁）／24 卷 |

### 專案結構

```
Reader/
├─ data/catalog.json          古騰堡精簡書目（中文＋英文的純文字書，含分類標籤）
├─ scripts/build-catalog.mjs  從官方書目產生 catalog.json
├─ server/
│  ├─ index.js                HTTP 伺服器、/api 路由、靜態檔
│  ├─ core/
│  │  ├─ http.js              抓網頁（逾時、UA、自動判斷 UTF-8／GBK）
│  │  ├─ splitText.js         純文字書 → 章節
│  │  ├─ extract.js           HTML 正文 → 段落（網頁型書源用）
│  │  └─ selectorSource.js    規則式書源引擎（網頁型書源用）
│  └─ sources/
│     ├─ index.js             書源註冊表
│     ├─ gutenberg/
│     │  ├─ index.js          古騰堡書源（瀏覽、搜尋、下載、切章）
│     │  └─ categories.js     分類定義與精選書單
│     └─ _template.js         一般網站的規則範本（之後要加其他合法書源時用）
├─ public/                    前端 PWA（index.html／app.js／db.js／style.css／sw.js）
├─ test/                      切章與規則引擎測試
└─ .cache/                    已下載的全文（不進版控，可隨時刪除）
```

### API

| 端點 | 參數 | 回傳 |
|---|---|---|
| `GET /api/categories` | — | `[{ id, name, sourceId, sourceName }]` |
| `GET /api/browse` | `source`、`category`、`page` | `{ total, page, hasMore, items: [{ title, author, lang, badge, bookUrl, … }] }` |
| `GET /api/search` | `q`（書名、作者或書號） | `{ results: [...], errors }` |
| `GET /api/toc` | `source`、`url`、`fresh`（略過快取） | `{ title, author, chapters: [{ title, url }] }` |
| `GET /api/chapter` | `source`、`url` | `{ title, paragraphs: [...] }`；切章版本不符時回 409 |

## 調整分類／精選書單

編輯 `server/sources/gutenberg/categories.js`：

- `match`：依古騰堡官方的書架分類（例如 `Category: Novels`、`Philosophy & Ethics`、`History - …`）和主題判斷一本書屬於哪一類。
- `featured`：排在最前面的精選書號（到 `https://www.gutenberg.org/ebooks/<書號>` 可以查書號）。古騰堡沒有提供熱門度資料，所以精選是人工挑的；精選以外的書依書名排序。
- 修改後執行 `npm run build:catalog` 重新產生書目（會自動下載最新的官方書目，約 20MB；鏡像站較慢時可能要幾分鐘）。腳本會檢查精選書號是否存在。

## 測試

```bash
npm test
```

- `test/splitText.test.js`：切章（去版權頁、目錄略過、BOOK 前綴、回目合併、短章保留、插圖說明、按字數切段）
- `test/selectorSource.test.js`：規則引擎（本機假網站，含 GBK、分頁）

## 路線圖

- [x] 本機版：分類瀏覽、搜尋、目錄、閱讀、離線下載、進度
- [x] 書源：古騰堡計畫（已移除維基文庫）
- [ ] TXT／EPUB 匯入
- [ ] 搜尋結果附正版平台連結（番茄、起點…）
- [ ] 部署到 Cloudflare：
  - 前端 `public/` 放到 Cloudflare Pages。
  - 書目改放在 KV 或 R2；全文快取從 `.cache/` 改成 Cache API 或 R2。
  - `server/index.js` 的 http 路由改寫成 Worker 的 `fetch` handler；`core/` 只用標準 `fetch`、`TextDecoder` 和 `cheerio`，可以直接沿用。
  - 部署到公網後要加存取控管（例如 Cloudflare Access）。
- [ ] 多台裝置同步書架與進度
