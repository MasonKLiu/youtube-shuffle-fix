# YouTube 防重複與真亂數播放工具 (`youtube-shuffle-fix`)

**語言 / Language**：**繁體中文** | [English](README.en.md)

[![CI](https://github.com/MasonKLiu/youtube-shuffle-fix/actions/workflows/ci.yml/badge.svg)](https://github.com/MasonKLiu/youtube-shuffle-fix/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Chrome%20%2F%20Edge-Manifest%20V3-blue.svg)](extension/manifest.json)
[![Userscript](https://img.shields.io/badge/Tampermonkey-Userscript-orange.svg)](userscript/youtube-anti-repeat.user.js)

一套零依賴、開源的 **YouTube (`www.youtube.com`)** 與 **YouTube Music (`music.youtube.com`)** 防重複與真亂數播放工具，同時提供 **Chrome / Edge 瀏覽器擴充功能（Manifest V3）** 與 **Tampermonkey / Violentmonkey 單檔腳本（`.user.js`）**，用來**即時偵測**並**自動解決**自動播放與亂數播放反覆在同幾首歌鬼打牆的問題。

---

## 為什麼 YouTube 會一直重複播放同幾首歌？

1. **播放清單亂數視窗過小與種子重置**：YouTube 原生「隨機播放」往往只針對前端已載入的前 100 首進行偽隨機，且重新整理或切頁後就會重置順序，導致大型歌單永遠只在少數幾首歌打轉。
2. **自動播放推薦回饋迴圈（Feedback Loop）**：Autoplay / Up Next 演算法容易在 2～5 首高關聯度歌曲之間形成 `A → B → A` 或小範圍死循環。
3. **單曲循環（`<video loop>`）意外鎖定**：播放器偶爾會殘留 `loop` 屬性，導致同一首歌播完後不斷重來。

---

## 核心功能

### 1. 異常偵測引擎（Detection）
自動追蹤本機播放紀錄（僅存於瀏覽器本機儲存空間，不上傳任何資料），即時偵測 5 種異常並產出診斷事件：

| 異常類型 | 說明 |
| :--- | :--- |
| `immediate_repeat`（連續重播） | 同一首歌連續播放兩次（`A → A`） |
| `ping_pong_loop`（雙曲來回循環） | 兩首歌來回互跳（`A → B → A`） |
| `short_cycle_loop`（小範圍鬼打牆） | 最近 10 次播放中不重複曲數比例 ≤ 50%（例如只在 3～4 首內打轉） |
| `shuffle_stagnation`（亂數洗牌停滯） | 播放清單仍有大量未播曲目，但 YouTube 原生亂數重播剛聽過的歌 |
| `video_loop_flag`（單曲循環鎖定） | 偵測到 `<video>.loop === true` 處於開啟狀態 |

### 2. 自動解決機制（Resolution）
- **播放清單真亂數洗牌（Fisher-Yates Bag / Deck）**：
  - 使用無偏差 Fisher-Yates 洗牌演算法，**整輪播完前絕不重複**，並將進度存檔於本機（重新整理頁面也不會重置）。
  - 一輪全部播完後自動開啟新一輪洗牌，且確保新輪第一首不會與上一輪最後一首重複。
- **突破 100 首上限的大型清單自動載入**：
  - 偵測到播放清單總曲數 > 100 且尚未完整渲染時，自動捲動清單面板抓取全部曲目（安全上限預設 1,000 首，抓取完畢後自動還原原本捲動位置），再進行全清單真洗牌。
  - 自動識別並略過無限 YouTube Mix / Radio（如 `RD...`、`RDAMVM...`），避免無限捲動。
- **自動播放防重複導向（Autoplay Guard）**：
  - 在影片即將結束或 YouTube 自動切入冷卻期內（預設最近 20 首或 120 分鐘內）的歌曲時，自動從右側推薦清單過濾掉近期已播曲目，優先挑選未觀看過的新鮮歌曲接續播放。
- **尊重手動點歌 & 防暴走安全保護**：
  - 若使用者於 2.5 秒內手動點擊想重聽的歌曲，工具不會強制切走。
  - 內建防循環保護（15 秒內最多自動跳轉 3 次），避免極端頁面異常時發生無限跳頁。
- **毛玻璃高品質 UI & 繁中 / 英文即時切換**：
  - 採用 Liquid Glass 毛玻璃卡片與玻璃光澤按鈕設計，擴充功能彈出視窗與 Userscript 浮動面板皆內建 **`繁中 | EN`** 一鍵即時切換（同步套用於畫面左下角 Toast 通知）。
- **僅偵測模式 & 診斷報告匯出**：
  - 可切換為「僅偵測模式」純觀察記錄而不自動切歌，並可一鍵匯出 JSON 診斷報告（含重複率、最常重複歌曲排行、異常事件紀錄）。

---

## 安裝方式

### 方式一：Chrome / Edge / Brave 瀏覽器擴充功能（推薦）

不需安裝任何第三方套件，直接載入即可：

1. 前往 [GitHub Releases](https://github.com/MasonKLiu/youtube-shuffle-fix/releases/latest) 下載最新 `youtube-shuffle-fix-extension-*.zip` 並解壓縮（或使用 `git clone https://github.com/MasonKLiu/youtube-shuffle-fix.git`）。
2. 開啟瀏覽器擴充功能管理頁面：
   - **Chrome**：前往 `chrome://extensions/`
   - **Edge**：前往 `edge://extensions/`
   - **Brave**：前往 `brave://extensions/`
3. 開啟 **開發人員模式 (Developer mode)**。
4. 點擊 **載入未封裝項目 (Load unpacked)**，選擇本專案中的 `extension` 資料夾：
   ```text
   youtube-shuffle-fix/extension
   ```
5. 重新整理已開啟的 YouTube 或 YouTube Music 分頁，即可在瀏覽器右上角點擊擴充功能圖示開啟儀表板。

### 方式二：Tampermonkey / Violentmonkey 腳本版（支援 Firefox / Safari / Chrome / Edge）

共用同一套偵測、大型清單載入與真洗牌核心引擎：

1. 在瀏覽器安裝 **Tampermonkey** 或 **Violentmonkey**。
2. 開啟腳本管理器的「新增腳本」，將 [`userscript/youtube-anti-repeat.user.js`](userscript/youtube-anti-repeat.user.js) 的完整內容貼上並儲存（或直接從 GitHub Raw 連結安裝）。
3. 重新整理 YouTube / YouTube Music 分頁，點擊畫面右下角浮動按鈕 **`🔀`**（或油猴擴充選單指令）即可開啟控制面板。

---

## 使用方法與設定說明

### 日常使用
- **播放清單模式（`?list=...`）**：照常開啟播放清單即可。工具會自動收錄清單內所有歌曲（>100 首會自動背景捲動載入），並在每首歌快結束時自動接續下一首未播曲目；也可在面板中點 **「跳到下一首未播」**、**「重新真洗牌」** 或 **「完整載入大型清單並真洗牌」**。
- **一般自動播放模式（Autoplay）**：正常觀看影片即可。當 YouTube 試圖自動跳轉至近期剛聽過的歌曲時，工具會自動攔截並切換至新鮮推薦曲目，同時在左下角顯示短暫通知。
- **查看診斷統計**：開啟擴充功能彈出視窗（或 Userscript 浮動面板），即可查看**總播放次數、重複率、已偵測異常數、自動攔截修正數、最常重複歌曲排行**，並可點擊 **「匯出診斷報告」** 下載 JSON 檔案。

### 版本偵測與自動更新

- **瀏覽器擴充功能**：開啟彈出面板時每 6 小時自動向 GitHub Releases 檢查一次新版本，也可於「設定 → 檢查更新」手動觸發；若有新版將顯示更新提示橫幅並一鍵開啟下載頁面。
- **Tampermonkey 腳本版**：已內建 `@updateURL` 與 `@downloadURL` 指向 GitHub 最新 Release，油猴會自動檢查更新；面板內亦提供「檢查 GitHub 新版本」按鈕。
- **CLI 本機一鍵更新**（針對使用 `git clone` 的使用者）：
  ```bash
  # 僅檢查 GitHub 是否有新版本
  npm run update:check

  # 自動 git pull 並重新建置 Userscript
  npm run update
  ```

### 終端機診斷報告分析工具（CLI）

可將從擴充功能或 Userscript 匯出的單份或多份 `yt-anti-repeat-report-*.json`（或整個資料夾）交給 CLI 工具自動去重合併，在終端機整理出**鬼打牆歌曲排行、異常類型長條統計、來源分布與改善建議**：

```bash
# 分析單份報告（預設繁體中文輸出）
node scripts/analyze-report.mjs yt-anti-repeat-report-2026-12-08.json

# 合併分析多份報告或整個資料夾，顯示前 15 首並以英文輸出
node scripts/analyze-report.mjs ./reports --top 15 --lang en

# 輸出合併後的 JSON 摘要（方便二次處理）
node scripts/analyze-report.mjs report1.json report2.json --json
```

### 可調設定項目

| 設定項目 | 預設值 | 說明 |
| :--- | :---: | :--- |
| 總開關 | 開啟 | 啟用或暫停所有偵測與自動修正功能 |
| 僅偵測模式 | 關閉 | 開啟後只記錄異常與提醒，不主動切歌 |
| 播放清單真亂數洗牌 | 開啟 | 以 Fisher-Yates 洗牌接管清單下一首，整輪零重複 |
| 自動載入大型清單（>100 首） | 開啟 | 自動捲動抓取完整清單再洗牌（自動跳過無限 Mix） |
| 自動播放防重複導向 | 開啟 | 自動播放模式中過濾近期播過的歌曲，改播新鮮推薦 |
| 自動解除單曲循環 (`loop`) | 開啟 | 偵測到影片 `<video loop>` 開啟時自動關閉 |
| 顯示畫面左下角提示 | 開啟 | 攔截重複、載入清單或切歌時顯示短暫 Toast 通知 |
| 防重複冷卻首數 | `20` 首 | 最近 N 首內播放過的曲目視為重複 |
| 防重複冷卻時間 | `120` 分鐘 | 最近 N 分鐘內播放過的曲目視為重複（設為 `0` 表示僅依首數判斷） |

---

## 建置與開發測試方法

本專案採用純 JavaScript 撰寫，**零外部 npm 依賴**，僅需 **Node.js ≥ 18**（使用內建 `node:test` 測試框架）。

```bash
# 1. 取得原始碼
git clone https://github.com/MasonKLiu/youtube-shuffle-fix.git
cd youtube-shuffle-fix

# 2. 執行所有單元測試（偵測演算法、Fisher-Yates 真洗牌、300 首大型清單分批載入、Userscript 檢查）
npm test

# 3. 修改 extension/core/engine.js 或 extension/content.js 後，重新建置 Tampermonkey 單檔腳本
npm run build:userscript

# 4. 檢查所有擴充功能與 Userscript 檔案語法
npm run check
```

> 若未透過 `npm` 指令，也可直接執行：
> - `node scripts/build-userscript.mjs`
> - `node --test tests/engine.test.mjs`

---

## 專案結構

```text
youtube-shuffle-fix/
├── README.md                          # 繁體中文說明文件
├── README.en.md                       # 英文說明文件
├── LICENSE                            # MIT 開源授權條款
├── package.json                       # 建置與測試腳本設定（零依賴）
├── extension/                         # Chrome / Edge Manifest V3 擴充功能本體
│   ├── manifest.json                  # 擴充功能設定檔
│   ├── core/
│   │   └── engine.js                  # 核心偵測與真洗牌 / 防重複演算法（純 JS）
│   ├── content.js                     # YouTube & YouTube Music 頁面監控與自動修正
│   ├── background.js                  # 背景 Service Worker（圖示徽章計數）
│   ├── popup.html / .css / .js        # 儀表板 UI、設定與診斷報告匯出
│   └── icons/                         # 擴充功能圖示 (16 / 48 / 128 px)
├── userscript/
│   └── youtube-anti-repeat.user.js    # Tampermonkey / Violentmonkey 單檔腳本版
├── scripts/
│   ├── build-userscript.mjs           # 從擴充功能核心一鍵建置 .user.js 的腳本
│   ├── analyze-report.mjs             # 終端機 JSON 診斷報告分析 CLI 工具
│   └── check-update.mjs               # GitHub 版本檢查與一鍵更新 CLI 工具
└── tests/
    └── engine.test.mjs                # Node.js 內建單元測試
```

---

## 授權條款

本專案採用 [MIT License](LICENSE) 開源授權，歡迎自由使用、修改與貢獻。
