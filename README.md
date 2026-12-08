# PharmaHTA AI — 台灣醫藥市場評估與簡報生成 Agent

輸入藥品名稱或有效成分（並可選擇上傳台灣健保署／CDE HTA 報告 PDF），自動整合多方公開醫藥資料源，一鍵生成 **9 頁專業醫藥商業簡報**，支援線上 16:9 互動預覽與 **原生可編輯 PowerPoint (`.pptx`)** 下載。

## 核心功能

1. **多階段 AI Agent 研究管線**
   - **健保署 / CDE HTA 報告解析**：支援拖放上傳多份 HTA 報告 PDF 直接送入 Gemini 多模態全文解析（提取 BIA 財務衝擊、目標病患數、比較品與 ICER），並搭配 **Google Search Grounding** 即時檢索 `cde.org.tw`、`nhi.gov.tw`、TFDA 仿單與臨床指引。
   - **即時公開生物醫學 API**：瀏覽器端直接串接 **ClinicalTrials.gov API v2** 與 **PubMed NCBI E-utilities**，抓取真實臨床試驗與關鍵文獻。
2. **完整 9 頁決策簡報內容**
   - Slide 1：封面與核心摘要（KPI 卡片＋高階洞察）
   - Slide 2：台灣市場概況與健保署／CDE HTA 評估重點（含 NICE / CDA-AMC / PBAC 國際對照）
   - Slide 3：台灣病患漏斗與目標族群推估（Patient Funnel 量化圖表與假設）
   - Slide 4：現行臨床治療路徑與定位（Treatment Algorithm：確診檢測 → 1L → 2L → 早期／後線）
   - Slide 5：競爭格局與台灣健保給付對照矩陣（Competitor Landscape）
   - Slide 6：臨床試驗管線與關鍵文獻證據（ClinicalTrials.gov & PubMed）
   - Slide 7：台灣預估市場規模與 5 年財務預測（Bottom-Up 推估＋健保 vs. 自費堆疊圖＋CDE HTA BIA 對照）
   - Slide 8：給付障礙、關鍵風險與台灣市場准入策略建議
   - Slide 9：資料來源、HTA 報告與參考文獻附錄
3. **原生 PowerPoint (`.pptx`) 匯出**
   - 使用 **PptxGenJS** 在瀏覽器端直接產出 16:9 寬螢幕簡報，包含**原生可編輯圖表**（Patient Funnel 橫條圖、5 年市場規模堆疊柱狀圖）、**原生表格**與**每頁講者備忘稿**。

## 快速開始（免安裝環境）

1. 直接用瀏覽器（Chrome / Edge）開啟 [`index.html`](index.html)。
2. 點擊「**載入範例簡報**」即可免 API Key 立刻預覽 **Osimertinib (Tagrisso)** 台灣健保 HTA 完整簡報並測試下載 `.pptx`。
3. 若要分析任意藥品：
   - 至 [Google AI Studio](https://aistudio.google.com/apikey) 取得 Gemini API Key 並貼入左側設定欄（僅儲存在本機瀏覽器 `localStorage`）。
   - 輸入藥品或成分名稱（選填適應症，並可拖放上傳健保署／CDE HTA PDF），點擊「**啟動 Agent 生成簡報**」。

## 專案結構

```text
pharma-hta-slide-agent/
├── index.html             # 主頁面與介面架構
├── css/
│   └── styles.css         # 醫藥分析介面與 16:9 簡報樣式
└── js/
    ├── demo-data.js       # 規範化 JSON Schema 與 Osimertinib 範例資料
    ├── research-tools.js  # ClinicalTrials.gov API v2 / PubMed / PDF 編碼工具
    ├── agent-engine.js    # 多階段 Gemini Agent（Grounding + PDF + JSON 合成）
    ├── slide-renderer.js  # 9 頁 16:9 互動簡報與 SVG 圖表渲染器
    ├── pptx-exporter.js   # PptxGenJS 原生 .pptx 匯出引擎
    └── app.js             # UI 狀態管理與互動控制
```
