# PharmaHTA AI — 開發交接文件（Antigravity 跨電腦接續指南）

> **文件用途**：本文件整理自本機 Antigravity 完整開發紀錄（2026-12-08 ~ 2026-12-09，共 13 次 commit），供另一台電腦的 Antigravity 快速接手專案脈絡、架構設計、踩坑經驗與可複用開發技能。
> **最新 Commit**：`efb92d5`（防快取版本 `?v=10`）

---

## 1. 專案基本資訊

- **專案名稱**：PharmaHTA AI — 台灣醫藥市場評估與簡報生成 Agent
- **GitHub Repository（Public）**：`https://github.com/kuochili-ops/pharma-hta-slide-agent`
- **GitHub Pages 線上版**：`https://kuochili-ops.github.io/pharma-hta-slide-agent/`
- **核心目標**：輸入藥品名稱或有效成分（並可選填上傳台灣健保署／CDE HTA 報告 PDF 及健保／衛福部開放資料 CSV），自動產出一份 **9 頁專業醫藥商業評估簡報**（含 Market Analysis、Patient Funnel、Treatment Algorithm、Competitor Landscape、5 年 Market Sizing 與健保實際申報驗證），支援跨裝置 16:9 預覽、AI 對話協作修訂與原生可編輯 **PowerPoint (`.pptx`)** 下載。

---

## 2. 技術架構與檔案總覽

採用**零後端依賴、純前端模組化架構**（使用 classic `<script defer>` 載入順序，同時相容本機雙擊 `file://` 與 GitHub Pages `https://`）：

| 檔案 | 職責 |
| :--- | :--- |
| `index.html` | 主介面結構、左側輸入面板、進度監控、16:9 簡報預覽器、AI 協作對話框（目前載入版本號 `?v=10`，共 62 個 DOM ID） |
| `css/styles.css` | Executive Pharma Analytics 風格樣式、16:9 固定 `960×540` 投影片畫布與手機響應式排版 |
| `js/app.js` | 主控狀態管理、PDF/CSV 拖放上傳、`localStorage` 金鑰記憶、URL `#key=` 自動匯入與抹除、`ResizeObserver` 16:9 等比例縮放、觸控滑動翻頁、AI 對話修訂與快照復原 |
| `js/agent-engine.js` | 多階段 AI Agent 引擎（支援 Groq / OpenRouter / 本機 Ollama / Gemini）、429 自動倒數重試、Stage 3A/3B 分段防截斷、未上市新藥 Analog 標竿推論、`chatAboutDeck` 與 `reviseDeck`（局部 Patch 修補） |
| `js/research-tools.js` | 瀏覽器端即時串接 ClinicalTrials.gov API v2、PubMed NCBI E-utilities、Gemini PDF Base64 編碼與 PDF.js 文字擷取 |
| `js/nhi-data-analyzer.js` | 台灣健保署開放資料 CSV 解析器（自動辨識 Big5 / UTF-8 編碼、民國年轉換、健保用藥品項藥價 × 歷年申報量 Top-Down 市場值計算） |
| `js/tw-gov-data-analyzer.js` | 台灣政府開放資料解析器（TFDA 藥證、國健署癌症登記／衛福部就醫統計流行病學、TFDA 專利連結 LOE） |
| `js/slide-renderer.js` | 9 頁 16:9 互動簡報渲染器（含病患漏斗視覺化、4 欄治療路徑、競品矩陣、5 年市場規模 SVG 堆疊柱狀圖、Analog 標竿說明框） |
| `js/pptx-exporter.js` | 透過 PptxGenJS 匯出原生可編輯 16:9 PowerPoint (`.pptx`)，含原生圖表、原生表格與每頁講者備忘稿 |
| `js/demo-data.js` | 內建完整範例資料（Osimertinib / Tagrisso — 台灣 EGFR+ NSCLC，含健保申報量對照範例），免 API Key 即可預覽與測試匯出 |
| `README.md` | 專案說明文件 |

---

## 3. 已完成的核心功能與演進里程碑

1. **9 頁專業醫藥商業簡報＋原生 `.pptx` 匯出**（`8977bf7`）
   - Slide 1 封面與 KPI、Slide 2 台灣市場與 HTA 評估（含 NICE / CDA-AMC / PBAC 國際對照）、Slide 3 病患漏斗、Slide 4 治療路徑、Slide 5 競品矩陣、Slide 6 臨床試驗與文獻、Slide 7 5 年市場規模與三方驗證、Slide 8 給付障礙與准入策略、Slide 9 來源附錄。
2. **免費多供應商 AI 引擎＋即時模型偵測**（`c6a17d6`, `0f9fffe`）
   - 支援 **Groq（免綁卡免費，推薦 `llama-3.3-70b-versatile`）**、**OpenRouter**、**本機模型（Ollama / LM Studio）** 與 **Gemini API**。
   - 支援瀏覽器端 PDF.js 文字擷取，讓純文字免費模型也能解析上傳的 HTA 報告 PDF。
   - 支援一鍵 `🔄 偵測可用模型`（即時查詢 `/models` 端點避免模型下線報錯）。
3. **Groq 免費額度（TPM）最佳化與防 JSON 截斷**（`fbb1268`, `4c77172`, `bb4987f`）
   - 解決免費模型一次吐 9 頁 JSON 導致第 6–8 頁留白的問題：將 Stage 3 拆分為 **3A（Slide 1–5）＋ 3B（Slide 6–9）**。
   - 實作 **429 / Rate Limit 自動解析秒數並倒數重試**。
   - 階段一抓到的真實 ClinicalTrials / PubMed 數據會強制回填保底，並在 3B 明確校準 `1 億元 = 10,000 萬元` 單位與病患漏斗銜接。
4. **健保署實際申報量 × 歷年給付藥價 Top-Down 三方驗證**（`eae5dd4`）
   - 支援拖放健保署開放資料 CSV（「健保用藥品項查詢項目檔」與「歷年健保藥品申報量」），純前端算出歷年藥價調降幅與年度健保表面申報總額，在 Slide 7 與 `.pptx` 並列比對 **Top-Down 實測 vs. Bottom-Up 預測 vs. CDE HTA BIA**。
5. **台灣政府公開資料整合**（`160bbd0`）
   - 整合 TFDA 藥證、國健署／衛福部流行病學（癌症登記、重大傷病、門住診就醫人數）與 TFDA 專利連結（LOE 到期風險）。
6. **手機版 16:9 零跑版縮放 ＋ AI 簡報協作對話框**（`78e02a4`）
   - 投影片鎖定 `960×540` 並以 `ResizeObserver` 自動套用 `transform: scale(...)`，手機載入後自動收合側欄並支援觸控左右滑動翻頁。
   - 右側（手機下方）提供 **AI 簡報協作對話框**：可邊看簡報邊提問，點「✨ 依據上述對話修正簡報」會以**局部 Patch** 更新變動頁面並自動留存快照支援「↩ 復原」。
7. **安全的裝置間快速帶入金鑰連結**（`181b6f8`）
   - 支援 `#provider=groq&key=...` URL Hash 一次性自動匯入 `localStorage`（自動依 `gsk_` / `sk-or-` / `AIza` 辨識供應商），並立刻以 `history.replaceState` 清除網址列，不寫入程式碼也不送往伺服器。
   - 提供「🔗 複製快速帶入金鑰連結」按鈕供自己跨裝置或書籤使用。
8. **台灣未上市新藥 — 標竿類似品（Analog）市場推論**（`efb92d5`）
   - 左側新增選填「台灣已上市類似品 / 標竿藥（Analog）」；若留空且輸入台灣未上市成分，Agent 會自動判定未上市並挑選同領域、MOA 最接近的台灣已上市藥品作為標竿。
   - 若上傳健保 CSV 但新藥查無健保代碼，會自動改抓標竿類似品的健保申報與藥價數據作為底座。
   - 在 Slide 1（金色 Pre-Launch 標籤）、Slide 2（黃底 Analog 選定理由框）與 Slide 7（以類似品為錨點的 5 年預測）同步呈現於網頁與 `.pptx`。

---

## 4. 開發踩坑紀錄與必須遵守的開發守則

1. **安全紅線（Public Repo）**：
   - 本 Repo 為 **Public**，**絕對不可**將任何 API Key（如 `gsk_...`、`AIza...`）寫入程式碼或提交進 Git（Groq 與 GitHub Secret Scanning 會立刻偵測並撤銷金鑰）。
   - `.gitignore` 已排除 `.env`、`*.key`、`*.pptx`、`*.pdf`。
2. **GitHub Pages 防快取**：
   - 每次修改 `css/styles.css` 或 `js/*.js` 後，務必同步遞增 `index.html` 內的查詢參數版本號（目前為 `?v=10`，下次修改請升為 `?v=11`），避免使用者與手機瀏覽器卡在舊版快取。
3. **DOM ID 完整性檢查**：
   - 修改 `index.html` 或 `js/app.js` 後，建議執行正則檢查確保 `app.js` 中所有 `$('...')` 都能在 `index.html` 找到對應 `id="..."`（目前為 62 個 DOM ID，0 遺漏）。
4. **公司網路 / SSL Proxy 環境注意事項**：
   - 若在公司防火牆或 SSL Proxy 環境執行 `git push` 遇到 `SEC_E_UNTRUSTED_ROOT`，可使用 `git -c http.sslBackend=openssl push origin main`。
   - 若在另一台電腦啟用本機 **Ollama** 連線網頁版，需設定環境變數 `OLLAMA_ORIGINS=*`（避免瀏覽器 CORS 阻擋），並拉取輕量中文模型（如 `ollama pull qwen2.5:3b`）。
5. **自費市場數據定位**：
   - 台灣無公開官方自費藥品使用量資料庫，簡報中「自費市場」目前為模型推估值；實務上需靠 IQVIA 全市場總額減去健保實際申報總額，或搭配醫院自費價目表與給付缺口推估。

---

## 5. 目前專案狀態與後續待辦（TODO）

- **目前階段**：核心功能已完整上線至 GitHub Pages，使用者已準備邀請團隊同仁進行試用並收集回饋（涵蓋測試藥品、模型選擇、台灣實務數字準度、`.pptx` 排版與操作體驗）。
- **未來可優先擴充的方向**：
  - [ ] 依同仁試用回饋微調各頁版面、`.pptx` 排版或台灣實務計算邏輯。
  - [ ] 選填「自費／全市場校正參數」欄位（讓使用者輸入 IQVIA 全市場總額或醫院自費單價，自動精算 `全市場 − 健保實測申報 = 真實自費市場` 並標記實測／推估）。
  - [ ] 若未來需要公開分享給外部使用者且免填 API Key，可新增輕量 Vercel / Cloudflare Worker API Proxy 保管環境變數金鑰。

---

## 6. 另一台電腦的 Antigravity 接手步驟

1. **Clone 專案並開啟工作區**：
   ```bash
   git clone https://github.com/kuochili-ops/pharma-hta-slide-agent.git
   ```
   在另一台電腦的 Antigravity 開啟 `pharma-hta-slide-agent` 資料夾作為工作區。
2. **讓新電腦的 Antigravity 立即進入狀況（複製貼上以下指令）**：
   > 請先閱讀 `@HANDOFF.md` 了解這個專案的架構、已完成功能、踩坑守則與目前進度，準備好後跟我確認，我們要繼續開發／依試用回饋調整。
3. **（選用）把本專案累積的 6 大通用技能存進新電腦的 Antigravity 記憶**：
   在新電腦的對話框輸入：
   ```text
   /learn 請把 HANDOFF.md 中開發 PharmaHTA AI 學到的純前端 Web App 開發模式保存為通用規則與技能：包含免費多供應商 AI 引擎（Groq / OpenRouter / 本機 Ollama + 即時 /models 偵測 + 429 自動重試 + 長 JSON 分段防截斷）、網址 #key=... 一次性安全匯入並清除網址列、瀏覽器端 PDF.js 與 Big5/UTF-8 政府開放資料 CSV 解析、手機零跑版 16:9 縮放預覽與 PptxGenJS 匯出、AI 對話協作與局部修補/復原機制，以及 GitHub Pages（防快取版本號）部署流程。
   ```
