/**
 * Multi-Stage Pharma Market Access Agent Engine (Gemini API + Live Biomedical APIs)
 * Stage 1: ClinicalTrials.gov v2 + PubMed NCBI + Uploaded HTA PDF encoding
 * Stage 2: Gemini Grounded Research (NHIA / CDE HTA, TFDA, Guidelines, Intl HTA) + Multimodal PDF Reading
 * Stage 3: Gemini Structured Commercial Synthesis -> Canonical 9-Slide Deck JSON
 */
window.AgentEngine = (function () {
  const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
  const GROQ_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
  const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function callOpenAICompatible({ endpoint, apiKey, model, systemInstruction, userPrompt, jsonMode = false, extraHeaders = {}, onLog = () => {} }) {
    const body = {
      model,
      temperature: jsonMode ? 0.2 : 0.35,
      messages: [
        ...(systemInstruction ? [{ role: 'system', content: systemInstruction }] : []),
        { role: 'user', content: userPrompt }
      ]
    };
    if (jsonMode) {
      body.response_format = { type: 'json_object' };
    }

    const headers = { 'Content-Type': 'application/json', ...extraHeaders };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body)
      });

      if (res.ok) {
        const data = await res.json();
        const text = data?.choices?.[0]?.message?.content?.trim() || '';
        if (!text) throw new Error('模型未回傳有效內容，請稍後重試。');
        return { text, groundedSources: [] };
      }

      let errMsg = `API 錯誤 (HTTP ${res.status})`;
      try {
        const errJson = await res.json();
        if (errJson?.error?.message) errMsg = `API 錯誤：${errJson.error.message}`;
      } catch (_) {}

      const isRateLimit = res.status === 429 || /rate limit|try again in/i.test(errMsg);
      if (isRateLimit && attempt < maxAttempts) {
        const match = errMsg.match(/try again in\s+([\d.]+)\s*s/i);
        const waitSec = match ? Math.min(45, Math.ceil(parseFloat(match[1])) + 3) : 12;
        onLog(`觸發免費方案每分鐘 Token 限速，自動等待 ${waitSec} 秒後重試（第 ${attempt}/${maxAttempts - 1} 次）...`, 'warn');
        await sleep(waitSec * 1000);
        continue;
      }

      const err = new Error(errMsg);
      err.status = res.status;
      throw err;
    }
  }

  async function callGemini({ apiKey, model, parts, systemInstruction, useSearch = false, jsonMode = false }) {
    const url = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const body = {
      contents: [{ role: 'user', parts }],
      generationConfig: {
        temperature: jsonMode ? 0.2 : 0.35,
        maxOutputTokens: 8192
      }
    };

    if (systemInstruction) {
      body.systemInstruction = { parts: [{ text: systemInstruction }] };
    }
    if (useSearch) {
      body.tools = [{ google_search: {} }];
    }
    if (jsonMode) {
      body.generationConfig.responseMimeType = 'application/json';
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });

    if (!res.ok) {
      let errMsg = `Gemini API 錯誤 (HTTP ${res.status})`;
      try {
        const errJson = await res.json();
        if (errJson?.error?.message) errMsg = `Gemini API 錯誤：${errJson.error.message}`;
      } catch (_) {}
      const err = new Error(errMsg);
      err.status = res.status;
      throw err;
    }

    const data = await res.json();
    const candidate = data?.candidates?.[0];
    if (!candidate) {
      throw new Error('Gemini 未回傳有效內容，請確認 API Key 權限或稍後重試。');
    }

    const text = (candidate.content?.parts || [])
      .map((p) => p.text || '')
      .join('\n')
      .trim();

    // Extract Google Search Grounding citations if available
    const groundingChunks = candidate.groundingMetadata?.groundingChunks || [];
    const groundedSources = groundingChunks
      .map((c) => c.web)
      .filter((w) => w && w.uri)
      .map((w) => ({
        type: /cde\.org\.tw|nhi\.gov\.tw/i.test(w.uri) ? 'NHIA / CDE HTA' : 'Web Grounding',
        title: w.title || w.uri,
        url: w.uri
      }));

    return { text, groundedSources };
  }

  const FALLBACK_MODELS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-3.8-flash'];

  async function callGeminiWithFallback({ apiKey, model, parts, systemInstruction, useSearch = false, jsonMode = false, onLog = () => {} }) {
    const candidates = [model, ...FALLBACK_MODELS.filter((m) => m !== model)];
    let lastError = null;

    for (let i = 0; i < candidates.length; i++) {
      const m = candidates[i];
      // First attempt with requested useSearch; if 429/400 on grounding, retry same model without grounding
      const searchModes = useSearch ? [true, false] : [false];
      for (const trySearch of searchModes) {
        try {
          return await callGemini({ apiKey, model: m, parts, systemInstruction, useSearch: trySearch, jsonMode });
        } catch (err) {
          lastError = err;
          const isQuotaOrUnavailable = err.status === 429 || err.status === 404 || /quota|rate|no longer available/i.test(err.message);
          if (!isQuotaOrUnavailable) throw err;

          if (trySearch) {
            onLog(`${m} 啟用 Google Search Grounding 額度受限，改以標準模式重試...`, 'warn');
          } else if (i < candidates.length - 1) {
            onLog(`${m} 配額或可用性受限，自動切換備用模型 ${candidates[i + 1]} 重試...`, 'warn');
          }
        }
      }
    }

    throw new Error(
      `${lastError?.message || 'Gemini API 配額已達上限'}（提示：若您使用的是免費方案 API Key 且所有模型均回傳 429，請至 https://ai.dev/rate-limit 確認專案額度或綁定計費帳戶）`
    );
  }

  function safeParseJson(rawText) {
    let cleaned = (rawText || '').trim();
    if (cleaned.startsWith('```')) {
      cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    }
    try {
      return JSON.parse(cleaned);
    } catch (e) {
      // Fallback: extract outermost JSON object
      const first = cleaned.indexOf('{');
      const last = cleaned.lastIndexOf('}');
      if (first >= 0 && last > first) {
        return JSON.parse(cleaned.slice(first, last + 1));
      }
      throw new Error(`無法解析模型輸出之 JSON：${e.message}`);
    }
  }

  function dedupeSources(list) {
    const seen = new Set();
    const out = [];
    for (const item of list) {
      if (!item || !item.title) continue;
      const key = (item.url || item.title).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    return out;
  }

  /**
   * Dynamically fetch available models from Groq / OpenRouter / Local (Ollama/LM Studio) / Gemini
   */
  async function listAvailableModels({ provider, apiKey, localBaseUrl }) {
    if (provider === 'groq') {
      if (!apiKey) return [];
      const res = await fetch('https://api.groq.com/openai/v1/models', {
        headers: { Authorization: `Bearer ${apiKey}` }
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      return (data.data || [])
        .map((m) => m.id)
        .filter((id) => !/whisper|tts|guard|safeguard|prompt-guard|orpheus/i.test(id))
        .sort((a, b) => {
          const score = (x) => (/70b|llama-4|qwen|deepseek|gpt-oss/i.test(x) ? 0 : 1);
          return score(a) - score(b) || a.localeCompare(b);
        })
        .map((id) => ({ value: id, label: `${id}（Groq 即時可用）` }));
    }

    if (provider === 'openrouter') {
      const res = await fetch('https://openrouter.ai/api/v1/models');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const freeModels = (data.data || [])
        .filter((m) => String(m.id).endsWith(':free') || (m.pricing && Number(m.pricing.prompt) === 0 && Number(m.pricing.completion) === 0))
        .slice(0, 25)
        .map((m) => ({ value: m.id, label: `${m.name || m.id} (Free)` }));
      return [{ value: 'openrouter/free', label: 'openrouter/free（自動路由可用免費模型）' }, ...freeModels];
    }

    if (provider === 'local') {
      const base = (localBaseUrl || 'http://localhost:11434/v1').replace(/\/+$/, '');
      const res = await fetch(`${base}/models`);
      if (!res.ok) throw new Error(`無法連線至 ${base}/models (HTTP ${res.status})`);
      const data = await res.json();
      const list = (data.data || data.models || []).map((m) => {
        const id = m.id || m.name;
        return { value: id, label: `${id}（本機模型）` };
      });
      return list;
    }

    if (provider === 'gemini') {
      if (!apiKey) return [];
      const res = await fetch(`${GEMINI_API_BASE}?key=${encodeURIComponent(apiKey)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      return (data.models || [])
        .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent') && /gemini/i.test(m.name))
        .map((m) => {
          const id = m.name.replace(/^models\//, '');
          return { value: id, label: `${m.displayName || id} (${id})` };
        });
    }

    return [];
  }

  /**
   * Main Agent Execution Pipeline
   */
  async function run({
    drugName,
    indication,
    analogDrug = '',
    pdfFiles = [],
    nhiCsvFiles = [],
    sourcesConfig = { hta: true, guidelines: true, trials: true, pubmed: true },
    provider = 'groq',
    localBaseUrl = 'http://localhost:11434/v1',
    apiKey,
    model = 'llama-3.3-70b-versatile',
    onStep = () => {},
    onLog = () => {}
  }) {
    if (provider !== 'local' && !apiKey) {
      throw new Error('請先在左側輸入 API Key（Groq / OpenRouter 皆可免費申請且免綁卡），或切換至「本機模型 (Ollama)」。');
    }

    // ---------- STAGE 1: ClinicalTrials + PubMed + PDF + NHIA CSV Parsing ----------
    onStep('apis', 'active');
    onLog(`開始分析目標藥品：${drugName}${indication ? `（適應症：${indication}）` : ''}${analogDrug ? `（指定類似品：${analogDrug}）` : ''}`);

    const [trials, publications, processedPdfs, rawNhiBenchmark, twGovData] = await Promise.all([
      sourcesConfig.trials
        ? window.ResearchTools.fetchClinicalTrials(drugName, indication, onLog)
        : Promise.resolve([]),
      sourcesConfig.pubmed
        ? window.ResearchTools.fetchPubMedArticles(drugName, indication, onLog)
        : Promise.resolve([]),
      Promise.all(
        pdfFiles.map(async (f) => {
          onLog(`讀取上傳 HTA PDF：${f.name} (${(f.size / 1024 / 1024).toFixed(2)} MB)...`);
          if (provider === 'gemini') {
            return window.ResearchTools.readPdfAsBase64(f);
          }
          return window.ResearchTools.extractPdfText(f);
        })
      ),
      nhiCsvFiles.length > 0 && window.NhiDataAnalyzer
        ? window.NhiDataAnalyzer.analyzeFiles(nhiCsvFiles, drugName, onLog)
        : Promise.resolve(null),
      nhiCsvFiles.length > 0 && window.TwGovDataAnalyzer
        ? window.TwGovDataAnalyzer.analyzeFiles(nhiCsvFiles, drugName, indication, onLog)
        : Promise.resolve(null)
    ]);

    let nhiBenchmark = rawNhiBenchmark;
    if (!nhiBenchmark && analogDrug && nhiCsvFiles.length > 0 && window.NhiDataAnalyzer) {
      onLog(`目標藥品於健保 CSV 無紀錄（可能尚未在台上市），改以標竿類似品「${analogDrug}」擷取健保實測基準...`, 'warn');
      nhiBenchmark = await window.NhiDataAnalyzer.analyzeFiles(nhiCsvFiles, analogDrug, onLog);
      if (nhiBenchmark) {
        nhiBenchmark.dataSource = `台灣已上市類似品（${analogDrug}）健保 CSV 實測基準`;
        nhiBenchmark.triangulationNote = `【以類似品 ${analogDrug} 推論】${nhiBenchmark.triangulationNote}`;
      }
    }

    if (processedPdfs.length > 0) {
      onLog(`已完成 ${processedPdfs.length} 份 HTA PDF 解析`, 'ok');
    }
    if (nhiBenchmark) {
      onLog(`健保開放資料 Top-Down 比對完成：${nhiBenchmark.triangulationNote}`, 'ok');
    }
    if (twGovData) {
      if (twGovData.tfdaLicenses) onLog(twGovData.tfdaLicenses.summary, 'ok');
      if (twGovData.govEpi) onLog(twGovData.govEpi.summary, 'ok');
      if (twGovData.patentLinkage) onLog(twGovData.patentLinkage.summary, 'ok');
    }
    onStep('apis', 'done');

    // ---------- STAGE 2: Taiwan NHIA / CDE HTA & Guidelines Research ----------
    onStep('hta', 'active');
    const useSearch = provider === 'gemini' && Boolean(sourcesConfig.hta || sourcesConfig.guidelines);
    onLog(
      provider === 'gemini'
        ? `呼叫 Gemini (${model}${useSearch ? ' + Google Search Grounding' : ''}) 進行健保署／CDE HTA 與法規調研...`
        : `呼叫 ${provider.toUpperCase()} (${model}) 進行台灣健保 HTA、仿單與臨床指引深度調研...`
    );

    const researchSystemPrompt = `你是一位資深的台灣醫藥市場准入（Market Access）與醫療科技評估（HTA）分析師。
你的任務是針對指定藥品進行深度調研，特別以「台灣衛生福利部中央健康保險署（NHIA）」與「財團法人醫藥品查驗中心（CDE）醫療科技評估（HTA）報告」為核心出發點。
請務必優先檢索與提取：
1. CDE HTA 報告與健保署 PBRS 共擬會議決議：相對療效（比較品 Comparator）、經濟評估（ICER）、財務衝擊分析（BIA 第 1–5 年目標人數與淨藥費）、藥品給付協議（MEA）或給付限制條件。
2. 台灣 TFDA 核准適應症與現行健保給付規定及約略健保支付價（若無公開淨價請註明參考價或估算基礎）。
3. 國際 HTA 機構（英國 NICE、加拿大 CDA-AMC、澳洲 PBAC）的給付決策摘要。
4. 台灣流行病學數據（國健署癌症登記、NHIRD 盛行率／發生率、生物標記陽性率）以建構嚴謹的 Patient Funnel。
5. NCCN 與台灣臨床醫學會治療指引（1L / 2L / 3L+ 治療路徑）以及主要競品比較（療效數據、安全性、健保狀態）。
6. 【台灣未上市成分 — 類似品（Analog）推論原則】：請先明確判斷目標成分在台灣是否已取得 TFDA 藥證並上市。若該成分在台灣**尚未上市**（研發中、或僅國外上市台灣尚未引進）：
   - 請務必挑選在台灣**已上市、治療領域相同且作用機轉（MOA）最接近**的標竿類似品（若使用者有指定類似品，優先採用之）；
   - 清楚論述選擇該類似品推論台灣市場價值的理由：① 適應症與病患族群重疊度、② 作用機轉與臨床定位相似性、③ 該類似品在台灣健保 HTA 核價／給付條件與市場規模基準、④ 目標新藥相對類似品的差異化調整邏輯（例如療效／安全性／給藥便利性帶來的價格溢價或市佔滲透差異）。
若有附上 PDF 文件，請以 PDF 內的實際數字（特別是 BIA 與目標族群推估）為最高優先依據。`;

    const extractedPdfBlock =
      provider !== 'gemini' && processedPdfs.length > 0
        ? `\n\n=== 使用者上傳之 HTA 報告 PDF 擷取全文 ===\n${processedPdfs
            .map((p) => `【檔案：${p.name}】\n${p.text || '（無法擷取文字）'}`)
            .join('\n\n')}`
        : '';

    const researchPromptText = `請針對以下藥品進行完整台灣市場與 HTA 調研：
- 目標藥品／成分：${drugName}
- 指定適應症：${indication || '（未指定，請自動識別其台灣最核心或最新申請健保之主要適應症）'}
- 使用者指定之台灣已上市類似品 / 標竿藥（Analog）：${analogDrug || '（未指定；若目標成分台灣未上市，請自動選定最合適之台灣已上市類似品並詳述推論理由）'}
- 上傳的 HTA PDF 份數：${processedPdfs.length} 份 ${processedPdfs.length > 0 ? `(${processedPdfs.map((p) => p.name).join(', ')})` : ''}

請提供詳盡的繁體中文研究彙整報告（包含所有具體數字、年份、臨床試驗名稱如 PFS/OS/ORR/HR、健保藥價或年藥費推估、BIA 5 年數據、病患漏斗各層轉換率、治療路徑、競品清單與優劣勢）。${extractedPdfBlock}`;

    let stage2Res;
    if (provider === 'gemini') {
      const stage2Parts = [];
      for (const pdf of processedPdfs) {
        stage2Parts.push({
          inlineData: {
            mimeType: pdf.mimeType,
            data: pdf.base64
          }
        });
      }
      stage2Parts.push({ text: researchPromptText });
      stage2Res = await callGeminiWithFallback({
        apiKey,
        model,
        parts: stage2Parts,
        systemInstruction: researchSystemPrompt,
        useSearch,
        jsonMode: false,
        onLog
      });
    } else {
      const endpoint =
        provider === 'groq'
          ? GROQ_ENDPOINT
          : provider === 'openrouter'
          ? OPENROUTER_ENDPOINT
          : `${(localBaseUrl || 'http://localhost:11434/v1').replace(/\/+$/, '')}/chat/completions`;
      const extraHeaders =
        provider === 'openrouter'
          ? { 'HTTP-Referer': window.location.origin || 'https://kuochili-ops.github.io', 'X-Title': 'PharmaHTA AI' }
          : {};
      stage2Res = await callOpenAICompatible({
        endpoint,
        apiKey: provider === 'local' ? '' : apiKey,
        model,
        systemInstruction: researchSystemPrompt,
        userPrompt: researchPromptText,
        jsonMode: false,
        extraHeaders,
        onLog
      });
    }

    onLog(
      `HTA 與法規調研完成（取得 ${stage2Res.groundedSources.length} 個 Grounding 來源連結）`,
      'ok'
    );
    onStep('hta', 'done');

    // ---------- STAGE 3: Structured 9-Slide JSON Synthesis (Split 3A + 3B to prevent output truncation) ----------
    onStep('synthesis', 'active');
    onLog(`建構第 1–5 頁（核心摘要、HTA 評估、病患漏斗、治療路徑、競品矩陣）...`);

    const schemaPartA = `{
  "meta": {
    "drugName": "string (中英文藥名)",
    "genericName": "string",
    "brandName": "string",
    "company": "string (原廠藥商)",
    "indication": "string (主要評估適應症，繁體中文)",
    "moa": "string (作用機轉)",
    "taiwanLaunchStatus": "string ('台灣已上市' 或 '台灣未上市（採類似品推論）')",
    "generatedAt": "${new Date().toISOString().slice(0, 10)}",
    "isDemo": false
  },
  "analogBenchmark": {
    "isUnlaunchedInTaiwan": false, // 若該成分台灣尚未上市（或使用者指定了標竿類似品），設為 true
    "analogDrug": "string (若 isUnlaunchedInTaiwan 為 true，填台灣已上市標竿類似品中英文名；否則填 '')",
    "analogTaiwanStatus": "string (該類似品在台灣的 TFDA 核准與健保 HTA 給付／藥價概況)",
    "selectionRationale": "string (若 isUnlaunchedInTaiwan 為 true，必填 2-3 句清楚說明選擇此類似品推論台灣市場價值的理由：涵蓋治療領域重疊、MOA 相似性、健保 HTA 核價基準，以及目標新藥相對類似品的差異化調整係數)"
  },
  "executiveSummary": {
    "kpis": [
      { "label": "string (<=12字)", "value": "string (關鍵數字)", "note": "string (簡短說明)" }
    ], // 必須剛好 4 個 KPI 卡片
    "takeaways": ["string (3-4 點高階決策洞察，每點 35-65 字)"],
    "notes": "string (講者備忘稿)"
  },
  "marketAndHta": {
    "diseaseBurden": ["string (3-4 點台灣流行病學與未滿足醫療需求)"],
    "htaFindings": ["string (4 點 CDE HTA / 健保署評估重點：相對療效、經濟評估、BIA、給付現況)"],
    "intlHta": [
      { "agency": "string (英國 NICE / 加拿大 CDA-AMC / 澳洲 PBAC / 台灣 NHIA)", "decision": "string", "scope": "string" }
    ], // 4 筆
    "notes": "string"
  },
  "patientFunnel": {
    "unit": "人 / 年",
    "stages": [
      { "stage": "string (如 1. 台灣年度新發/盛行總人數)", "count": 10000, "pctOfPrev": "100%", "pctOfTop": 100, "assumption": "string" }
    ], // 5 到 6 層，count 為遞減正整數，pctOfTop 為 0-100 數字
    "keyAssumptions": ["string (3 點漏斗模型核心假設)"],
    "govEpiAnchor": "string (國健署癌症登記年報 / 衛福部 ICD-10 就醫人數或重大傷病領證統計基準)",
    "notes": "string"
  },
  "treatmentAlgorithm": {
    "guidelineRef": "string (參考指引與健保給付規定)",
    "columns": [
      {
        "line": "string (Diagnostic / 1L / 2L / 3L+)",
        "title": "string",
        "highlight": true,
        "regimens": [
          { "name": "string", "detail": "string", "isTarget": false }
        ],
        "note": "string"
      }
    ], // 必須剛好 4 欄
    "notes": "string"
  },
  "competitorLandscape": {
    "competitors": [
      {
        "drug": "string",
        "company": "string",
        "moa": "string",
        "efficacy": "string",
        "safety": "string",
        "nhiStatus": "string",
        "differentiation": "string",
        "isTarget": true
      }
    ], // 4 筆（第 1 筆為目標藥品 isTarget:true，其餘 3 筆主要競品）
    "strategicInsight": "string (必填，2 句競爭態勢總結)",
    "tfdaLicenseSummary": "string (TFDA 西藥許可證盤點：核准適應症、原廠與同成分學名藥／生物相似藥持證狀況)",
    "notes": "string"
  }
}`;

    const schemaPartB = `{
  "clinicalPipeline": {
    "trials": [
      { "nctId": "string", "title": "string", "phase": "string", "status": "string", "sponsor": "string", "enrollment": "string" }
    ], // 4 到 5 筆（優先使用提供的 ClinicalTrials.gov 真實資料）
    "publications": [
      { "pmid": "string", "title": "string", "journal": "string", "year": "string" }
    ], // 3 到 4 筆（優先使用提供的 PubMed 真實資料）
    "lcmSummary": "string (必填，生命週期管理與競品管線威脅總結)",
    "notes": "string"
  },
  "marketSizing": {
    "currency": "NT$ 億元 (TWD 100M)",
    "formula": "string (Bottom-Up 推估公式，注意單位：1 億元 = 10,000 萬元；例如 1,000 人 × 年藥費 35 萬元 = 3.5 億元)",
    "assumptions": ["string (3 點藥價、治療期間 DoT、市佔率與成長假設)"],
    "forecast": [
      { "year": "Year 1 (2026)", "patients": 1000, "nhiRevenue": 3.5, "selfPayRevenue": 0.8, "totalRevenue": 4.3 }
    ], // 必須剛好 5 年 (Year 1 ~ Year 5)，金額單位為「新台幣億元」純數字，且 totalRevenue = nhiRevenue + selfPayRevenue
    "biaComparison": "string (必填，對照 CDE HTA 財務衝擊分析 BIA 與健保歷年申報量×給付價之合理性驗證)",
    "nhiClaimsBenchmark": {
      "dataSource": "string (若無上傳 CSV 請填 'AI 依健保公開給付價與申報趨勢推估')",
      "priceHistory": [
        { "code": "string", "spec": "string", "startPrice": 5000, "latestPrice": 4000, "changePct": "-20.0%", "period": "string" }
      ],
      "yearlyClaims": [
        { "year": "2023", "volume": 100000, "avgPrice": 4200, "grossRevenueTwd100M": 4.2 }
      ], // 近 3-4 年健保表面申報金額對照
      "triangulationNote": "string (Top-Down 健保申報值 vs. Bottom-Up 預估 vs. MEA 折讓差異說明)"
    },
    "notes": "string"
  },
  "strategyAndRisks": {
    "barriers": [
      { "title": "string", "detail": "string" }
    ], // 必須剛好 3 筆
    "recommendations": [
      { "pillar": "string (如 Market Access / Diagnostics / Medical & Commercial)", "action": "string" }
    ], // 必須剛好 3 筆
    "patentLinkageLoe": "string (TFDA 西藥專利連結 LOE 到期年份與學名藥／生物相似藥 P4 挑戰評估)",
    "notes": "string"
  },
  "sources": [
    { "type": "string", "title": "string", "url": "string" }
  ]
}`;

    const compactResearch =
      provider === 'groq' && stage2Res.text.length > 2600
        ? stage2Res.text.slice(0, 2600) + '\n...(已精簡以符合 Groq 免費 TPM 額度)'
        : stage2Res.text;

    const compactTrials =
      trials.length > 0
        ? trials.slice(0, 5).map((t) => `${t.nctId} | ${t.phase} | ${t.status} | N=${t.enrollment} | ${t.sponsor} | ${t.title}`).join('\n')
        : '（無直接回傳，請依調研報告補充代表性關鍵試驗）';

    const compactPubs =
      publications.length > 0
        ? publications.slice(0, 4).map((p) => `PMID:${p.pmid} | ${p.journal} (${p.year}) | ${p.title}`).join('\n')
        : '（無直接回傳，請依調研報告補充關鍵樞紐文獻）';

    const stage3System = '你是一位頂尖醫藥商業策略顧問與資料結構化專家。你只輸出嚴格合法的 JSON 物件，所有欄位都必須完整填寫不可留空，數值與單位（1 億元 = 10,000 萬元）務必正確。';

    async function runJsonCall(promptText) {
      if (provider === 'gemini') {
        return callGeminiWithFallback({
          apiKey,
          model,
          parts: [{ text: promptText }],
          systemInstruction: stage3System,
          useSearch: false,
          jsonMode: true,
          onLog
        });
      }
      const endpoint =
        provider === 'groq'
          ? GROQ_ENDPOINT
          : provider === 'openrouter'
          ? OPENROUTER_ENDPOINT
          : `${(localBaseUrl || 'http://localhost:11434/v1').replace(/\/+$/, '')}/chat/completions`;
      const extraHeaders =
        provider === 'openrouter'
          ? { 'HTTP-Referer': window.location.origin || 'https://kuochili-ops.github.io', 'X-Title': 'PharmaHTA AI' }
          : {};
      return callOpenAICompatible({
        endpoint,
        apiKey: provider === 'local' ? '' : apiKey,
        model,
        systemInstruction: stage3System,
        userPrompt: promptText,
        jsonMode: provider === 'groq',
        extraHeaders,
        onLog
      });
    }

    const twGovBlockA = twGovData
      ? `\n=== 台灣政府開放資料 CSV 實測（最高優先依據）===\n${[
          twGovData.govEpi ? `- ${twGovData.govEpi.summary}` : '',
          twGovData.tfdaLicenses ? `- ${twGovData.tfdaLicenses.summary}` : ''
        ]
          .filter(Boolean)
          .join('\n')}\n`
      : '';

    const promptA = `請根據以下台灣 HTA 與市場調研資料，嚴格輸出「第 1–5 頁」之完整合法 JSON（繁體中文，保留醫學英文縮寫如 PFS, OS, HR, EASI, MEA, BIA, ICER）：
${twGovBlockA}
=== 調研報告 ===
${compactResearch}

=== JSON Schema (Part A，所有欄位必填) ===
${schemaPartA}`;

    const resA = await runJsonCall(promptA);
    const partA = safeParseJson(resA.text);

    onLog(`第 1–5 頁完成！接著建構第 6–9 頁（臨床管線、5 年市場規模預測、准入策略）...`, 'ok');

    const funnelStages = partA?.patientFunnel?.stages || [];
    const targetPatientsHint =
      funnelStages.length > 0
        ? `參考已建立之病患漏斗最終目標人數：${funnelStages[funnelStages.length - 1].stage} = ${funnelStages[funnelStages.length - 1].count} 人`
        : '';

    const nhiCsvBlock = nhiBenchmark
      ? `\n=== 健保署開放資料 CSV 實測（Top-Down 最高優先依據，請務必以此校準市場規模！）===\n${JSON.stringify(
          {
            priceHistory: nhiBenchmark.priceHistory,
            yearlyClaims: nhiBenchmark.yearlyClaims,
            triangulationNote: nhiBenchmark.triangulationNote
          },
          null,
          2
        )}\n`
      : '';

    const patentBlockB = twGovData?.patentLinkage
      ? `\n=== TFDA 西藥專利連結實測 ===\n${twGovData.patentLinkage.summary}\n`
      : '';

    const analogHintB =
      partA?.analogBenchmark?.isUnlaunchedInTaiwan && partA?.analogBenchmark?.analogDrug
        ? `【台灣未上市新藥 — Analog 市場推論基準】標竿類似品：${partA.analogBenchmark.analogDrug}（${partA.analogBenchmark.analogTaiwanStatus || ''}）。選定與調整理由：${partA.analogBenchmark.selectionRationale || ''}。請以該類似品的台灣健保藥價／滲透率為錨點，結合目標新藥差異化係數推估 5 年台灣市場規模，並在 biaComparison 與 assumptions 中明確說明！`
        : '';

    const promptB = `請為藥品「${partA?.meta?.drugName || drugName}」（適應症：${partA?.meta?.indication || indication || '主要適應症'}）嚴格輸出「第 6–9 頁」之完整合法 JSON。
務必確認數學單位正確：1 新台幣億元 = 100,000,000 元 = 10,000 萬元（例：1,000 人 × 年藥費 35 萬元 = 3.5 億元）。
${targetPatientsHint}
${analogHintB}
${nhiCsvBlock}${patentBlockB}
=== 調研摘要 ===
${compactResearch.slice(0, 1600)}

=== 即時 ClinicalTrials.gov 查詢結果 ===
${compactTrials}

=== 即時 PubMed 文獻查詢結果 ===
${compactPubs}

=== JSON Schema (Part B，所有欄位必填，forecast 必須剛好 5 年、barriers 3 筆、recommendations 3 筆) ===
${schemaPartB}`;

    const resB = await runJsonCall(promptB);
    const partB = safeParseJson(resB.text);

    const deckData = { ...partA, ...partB };

    // Guarantee ClinicalTrials & PubMed tables are populated from live APIs if model omitted them
    if (!deckData.clinicalPipeline) deckData.clinicalPipeline = {};
    if (!Array.isArray(deckData.clinicalPipeline.trials) || deckData.clinicalPipeline.trials.length === 0) {
      deckData.clinicalPipeline.trials = trials.slice(0, 5);
    }
    if (!Array.isArray(deckData.clinicalPipeline.publications) || deckData.clinicalPipeline.publications.length === 0) {
      deckData.clinicalPipeline.publications = publications.slice(0, 4);
    }

    // If user uploaded actual NHIA Open Data CSVs, always preserve deterministic exact numbers on Slide 7
    if (nhiBenchmark) {
      if (!deckData.marketSizing) deckData.marketSizing = {};
      deckData.marketSizing.nhiClaimsBenchmark = {
        ...nhiBenchmark,
        triangulationNote:
          deckData.marketSizing.nhiClaimsBenchmark?.triangulationNote || nhiBenchmark.triangulationNote
      };
    }

    // Preserve deterministic Taiwan Gov Open Data facts if CSVs were uploaded
    if (twGovData?.govEpi) {
      if (!deckData.patientFunnel) deckData.patientFunnel = {};
      deckData.patientFunnel.govEpiAnchor = twGovData.govEpi.summary;
    }
    if (twGovData?.tfdaLicenses) {
      if (!deckData.competitorLandscape) deckData.competitorLandscape = {};
      deckData.competitorLandscape.tfdaLicenseSummary = twGovData.tfdaLicenses.summary;
    }
    if (twGovData?.patentLinkage) {
      if (!deckData.strategyAndRisks) deckData.strategyAndRisks = {};
      deckData.strategyAndRisks.patentLinkageLoe = twGovData.patentLinkage.summary;
    }

    // Merge verified live sources (uploaded PDFs + NHIA/Gov CSVs + grounded URLs + ClinicalTrials + PubMed)
    const combinedSources = [
      ...(twGovData?.filesUsed || []),
      ...(nhiBenchmark
        ? (nhiBenchmark.filesUsed || []).map((desc) => ({
            type: 'NHIA Open Data CSV',
            title: `健保署開放資料實測：${desc}`,
            url: 'https://info.nhi.gov.tw/IODE0000/IODE0100S01.aspx'
          }))
        : []),
      ...processedPdfs.map((p) => ({
        type: 'Uploaded HTA PDF',
        title: `使用者上傳 HTA 報告：${p.name}`,
        url: ''
      })),
      ...(Array.isArray(deckData.sources) ? deckData.sources : []),
      ...stage2Res.groundedSources.slice(0, 8),
      ...trials.slice(0, 3).map((t) => ({
        type: 'ClinicalTrials.gov',
        title: `${t.nctId}: ${t.title}`,
        url: t.url
      })),
      ...publications.slice(0, 3).map((p) => ({
        type: 'PubMed',
        title: `${p.title} (${p.journal} ${p.year}, PMID: ${p.pmid})`,
        url: p.url
      }))
    ];
    deckData.sources = dedupeSources(combinedSources).slice(0, 18);
    if (deckData.meta) {
      deckData.meta.isDemo = false;
      deckData.meta.generatedAt = new Date().toISOString().slice(0, 10);
    }

    onLog('9 頁簡報結構與量化模型建構完成！', 'ok');
    onStep('synthesis', 'done');

    onStep('render', 'active');
    onLog('正在渲染互動簡報並初始化 PowerPoint (.pptx) 匯出器...', 'ok');
    onStep('render', 'done');

    return deckData;
  }

  const SLIDE_SECTION_KEYS = [
    'executiveSummary',
    'marketAndHta',
    'patientFunnel',
    'treatmentAlgorithm',
    'competitorLandscape',
    'clinicalPipeline',
    'marketSizing',
    'strategyAndRisks',
    'sources'
  ];

  async function callProviderLlm({ provider, localBaseUrl, apiKey, model, systemInstruction, userPrompt, jsonMode = false, onLog = () => {} }) {
    if (provider !== 'local' && !apiKey) {
      throw new Error('請先在左側設定 API Key（或切換至本機 Ollama 模型）再使用 AI 對話與修訂功能。');
    }
    if (provider === 'gemini') {
      return callGeminiWithFallback({
        apiKey,
        model,
        parts: [{ text: userPrompt }],
        systemInstruction,
        useSearch: false,
        jsonMode,
        onLog
      });
    }
    const endpoint =
      provider === 'groq'
        ? GROQ_ENDPOINT
        : provider === 'openrouter'
        ? OPENROUTER_ENDPOINT
        : `${(localBaseUrl || 'http://localhost:11434/v1').replace(/\/+$/, '')}/chat/completions`;
    const extraHeaders =
      provider === 'openrouter'
        ? { 'HTTP-Referer': window.location.origin || 'https://kuochili-ops.github.io', 'X-Title': 'PharmaHTA AI' }
        : {};
    return callOpenAICompatible({
      endpoint,
      apiKey: provider === 'local' ? '' : apiKey,
      model,
      systemInstruction,
      userPrompt,
      jsonMode: jsonMode && provider === 'groq',
      extraHeaders,
      onLog
    });
  }

  /**
   * Build compact deck context focused on the active slide to stay well within free TPM limits
   */
  function buildCompactDeckContext(deck, currentSlideIndex) {
    const activeKey = SLIDE_SECTION_KEYS[currentSlideIndex] || 'executiveSummary';
    const meta = deck.meta || {};
    const activeSection = deck[activeKey] || {};
    const otherOverview = SLIDE_SECTION_KEYS.filter((k) => k !== activeKey && k !== 'sources')
      .map((k) => `${k}: ${JSON.stringify(deck[k] || {}).slice(0, 320)}`)
      .join('\n');

    return `藥品基本資訊：${JSON.stringify(meta)}
目前使用者正在檢視：Slide ${currentSlideIndex + 1} (${activeKey})
目前頁面完整資料：
${JSON.stringify(activeSection, null, 2)}

其餘頁面精簡摘要：
${otherOverview}`;
  }

  /**
   * Interactive Q&A / Discussion Copilot while previewing slides
   */
  async function chatAboutDeck({
    deck,
    currentSlideIndex = 0,
    chatHistory = [],
    userMessage,
    provider = 'groq',
    localBaseUrl = 'http://localhost:11434/v1',
    apiKey,
    model = 'llama-3.3-70b-versatile'
  }) {
    const systemInstruction = `你是 PharmaHTA AI 的台灣醫藥市場評估與健保 HTA 簡報協作顧問。
使用者正在預覽一份 9 頁簡報，並針對內容發問、討論假設或提出修正方向。
請使用專業、精簡的繁體中文回答：
1. 直接根據簡報中的數據回答問題，指出假設基礎或潛在盲點。
2. 若使用者提出修改意見或新數據，先幫他確認計算邏輯與影響哪些頁面，並在結尾提醒他「確認沒問題後，點擊『✨ 依據上述對話修正簡報』即可自動更新簡報與 .pptx」。`;

    const recentTurns = chatHistory
      .slice(-6)
      .map((m) => `${m.role === 'user' ? '使用者' : 'AI 顧問'}：${m.content}`)
      .join('\n');

    const userPrompt = `${buildCompactDeckContext(deck, currentSlideIndex)}

=== 先前對話紀錄 ===
${recentTurns || '（首次提問）'}

=== 使用者最新訊息 ===
${userMessage}`;

    const res = await callProviderLlm({
      provider,
      localBaseUrl,
      apiKey,
      model,
      systemInstruction,
      userPrompt,
      jsonMode: false
    });
    return { reply: res.text };
  }

  /**
   * Surgical Deck Revision based on in-app conversation history
   * Returns a partial patch merged safely onto a deep copy of the deck
   */
  async function reviseDeck({
    deck,
    currentSlideIndex = 0,
    chatHistory = [],
    provider = 'groq',
    localBaseUrl = 'http://localhost:11434/v1',
    apiKey,
    model = 'llama-3.3-70b-versatile'
  }) {
    const transcript = chatHistory
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .slice(-10)
      .map((m) => `${m.role === 'user' ? '使用者' : 'AI 顧問'}：${m.content}`)
      .join('\n\n');

    if (!transcript.trim()) {
      throw new Error('請先在對話框中與 AI 討論想要修正的內容，再點擊修正簡報。');
    }

    const systemInstruction = `你是 PharmaHTA AI 的簡報修訂引擎。
請根據使用者與 AI 顧問的完整對話內容，精準更新簡報 JSON 中需要修改的章節。
規則：
1. 嚴格只輸出合法 JSON 物件，格式如下：
{
  "changeSummary": "繁體中文說明本次修改了哪幾頁與哪些關鍵數字／內容（2-3 句）",
  "updatedSlideIndex": 0, // 本次最主要更新的頁碼（0 到 8，0=第1頁）
  "patch": {
    // 僅放入有變動的頂層欄位！沒變動的頁面切勿放入。
    // 可用頂層欄位：meta, executiveSummary, marketAndHta, patientFunnel, treatmentAlgorithm, competitorLandscape, clinicalPipeline, marketSizing, strategyAndRisks
    // 每個放入 patch 的頂層欄位都必須保持原本完整的子欄位結構（不可缺漏必要陣列或欄位）！
  }
}
2. 單位務必正確：1 新台幣億元 = 10,000 萬元；若修改病患漏斗或藥價，請同步更新 marketSizing 保持前後一致。`;

    const userPrompt = `=== 目前簡報資料（節錄重點與當前頁 Slide ${currentSlideIndex + 1}）===
${buildCompactDeckContext(deck, currentSlideIndex)}

=== 使用者與 AI 的討論紀錄（請依此修訂簡報）===
${transcript}

請嚴格輸出 JSON 修訂結果（含 changeSummary、updatedSlideIndex 與 patch）：`;

    const res = await callProviderLlm({
      provider,
      localBaseUrl,
      apiKey,
      model,
      systemInstruction,
      userPrompt,
      jsonMode: true
    });

    const parsed = safeParseJson(res.text);
    const patch = parsed.patch && typeof parsed.patch === 'object' ? parsed.patch : {};
    const allowedKeys = new Set(['meta', 'analogBenchmark', ...SLIDE_SECTION_KEYS]);

    const revisedDeck = JSON.parse(JSON.stringify(deck));
    const appliedKeys = [];

    for (const [k, v] of Object.entries(patch)) {
      if (!allowedKeys.has(k) || !v || typeof v !== 'object') continue;
      if (Array.isArray(v)) {
        revisedDeck[k] = v;
      } else {
        revisedDeck[k] = { ...(revisedDeck[k] || {}), ...v };
      }
      appliedKeys.push(k);
    }

    if (appliedKeys.length === 0) {
      throw new Error('AI 未產生可套用的簡報修訂欄位，請在對話框中更具體描述想修改哪一頁與內容。');
    }

    const updatedSlideIndex =
      typeof parsed.updatedSlideIndex === 'number' && parsed.updatedSlideIndex >= 0 && parsed.updatedSlideIndex <= 8
        ? parsed.updatedSlideIndex
        : Math.max(0, SLIDE_SECTION_KEYS.indexOf(appliedKeys[0]));

    return {
      revisedDeck,
      appliedKeys,
      updatedSlideIndex,
      changeSummary: parsed.changeSummary || `已更新章節：${appliedKeys.join(', ')}`
    };
  }

  return { run, listAvailableModels, chatAboutDeck, reviseDeck };
})();
