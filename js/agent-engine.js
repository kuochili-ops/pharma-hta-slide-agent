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
    pdfFiles = [],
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

    // ---------- STAGE 1: ClinicalTrials + PubMed + PDF Parsing ----------
    onStep('apis', 'active');
    onLog(`開始分析目標藥品：${drugName}${indication ? `（適應症：${indication}）` : ''}`);

    const [trials, publications, processedPdfs] = await Promise.all([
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
      )
    ]);

    if (processedPdfs.length > 0) {
      onLog(`已完成 ${processedPdfs.length} 份 HTA PDF 解析`, 'ok');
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

    // ---------- STAGE 3: Structured 9-Slide JSON Synthesis ----------
    onStep('synthesis', 'active');
    onLog(`建構量化病患漏斗、治療路徑與 5 年市場規模模型，輸出 9 頁簡報結構...`);

    const schemaGuide = `{
  "meta": {
    "drugName": "string (中英文藥名，例如 Osimertinib (Tagrisso / 泰格莎))",
    "genericName": "string",
    "brandName": "string",
    "company": "string (原廠藥商)",
    "indication": "string (主要評估適應症，繁體中文)",
    "moa": "string (作用機轉，簡明專業)",
    "generatedAt": "${new Date().toISOString().slice(0, 10)}",
    "isDemo": false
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
      { "agency": "string (如 英國 NICE / 加拿大 CDA-AMC / 澳洲 PBAC / 台灣 NHIA)", "decision": "string", "scope": "string" }
    ], // 4 筆
    "notes": "string"
  },
  "patientFunnel": {
    "unit": "人 / 年",
    "stages": [
      { "stage": "string (如 1. 台灣年度新發/盛行總人數)", "count": 10000, "pctOfPrev": "100%", "pctOfTop": 100, "assumption": "string (簡短推估依據)" }
    ], // 必須 5 到 6 層，count 為遞減正整數，pctOfTop 為 0-100 數字
    "keyAssumptions": ["string (3 點漏斗模型核心假設與來源)"],
    "notes": "string"
  },
  "treatmentAlgorithm": {
    "guidelineRef": "string (參考指引與健保給付規定)",
    "columns": [
      {
        "line": "string (如 Diagnostic / 1L / 2L / 3L+ 或 Early Stage)",
        "title": "string (中文標題)",
        "highlight": true, // 若目標藥品主要定位於此階段則為 true
        "regimens": [
          { "name": "string (方案名稱)", "detail": "string (療效/給付定位)", "isTarget": false }
        ],
        "note": "string (底部精簡評註)"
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
        "efficacy": "string (關鍵臨床數據)",
        "safety": "string (主要副作用/耐受性)",
        "nhiStatus": "string (台灣健保給付現況)",
        "differentiation": "string (核心差異化)",
        "isTarget": true // 第一筆為目標藥品設 true，其餘競品設 false
      }
    ], // 4 到 5 筆（含目標藥品本身 + 3-4 個主要競品）
    "strategicInsight": "string (2 句競爭態勢總結)",
    "notes": "string"
  },
  "clinicalPipeline": {
    "trials": [
      { "nctId": "string", "title": "string", "phase": "string", "status": "string", "sponsor": "string", "enrollment": "string" }
    ], // 4 到 5 筆（優先使用提供的 ClinicalTrials.gov 真實資料）
    "publications": [
      { "pmid": "string", "title": "string", "journal": "string", "year": "string" }
    ], // 3 到 4 筆（優先使用提供的 PubMed 真實資料）
    "lcmSummary": "string (生命週期管理與競品管線威脅總結)",
    "notes": "string"
  },
  "marketSizing": {
    "currency": "NT$ 億元 (TWD 100M)",
    "formula": "string (Bottom-Up 推估公式)",
    "assumptions": ["string (3 點藥價、DoT、市佔率與成長假設)"],
    "forecast": [
      { "year": "Year 1 (2026)", "patients": 1000, "nhiRevenue": 10.5, "selfPayRevenue": 2.1, "totalRevenue": 12.6 }
    ], // 必須剛好 5 年 (Year 1 ~ Year 5)，金額單位為「新台幣億元」，數值為數字且 totalRevenue = nhiRevenue + selfPayRevenue
    "biaComparison": "string (對照 CDE HTA 財務衝擊分析 BIA 的合理性驗證)",
    "notes": "string"
  },
  "strategyAndRisks": {
    "barriers": [
      { "title": "string", "detail": "string" }
    ], // 3 筆
    "recommendations": [
      { "pillar": "string (如 Market Access / Diagnostics / Medical & Commercial)", "action": "string" }
    ], // 3 筆
    "notes": "string"
  },
  "sources": [
    { "type": "string", "title": "string", "url": "string" }
  ]
}`;

    const compactResearch =
      provider === 'groq' && stage2Res.text.length > 2600
        ? stage2Res.text.slice(0, 2600) + '\n...(已精簡以符合 Groq 免費 8,000 TPM 額度)'
        : stage2Res.text;

    const compactTrials =
      trials.length > 0
        ? trials.slice(0, 6).map((t) => `${t.nctId} | ${t.phase} | ${t.status} | N=${t.enrollment} | ${t.sponsor} | ${t.title}`).join('\n')
        : '（無直接回傳，請依調研報告補充代表性關鍵試驗）';

    const compactPubs =
      publications.length > 0
        ? publications.slice(0, 5).map((p) => `PMID:${p.pmid} | ${p.journal} (${p.year}) | ${p.title}`).join('\n')
        : '（無直接回傳，請依調研報告補充關鍵樞紐文獻）';

    const compactGrounded =
      stage2Res.groundedSources.length > 0
        ? stage2Res.groundedSources.slice(0, 8).map((s) => `[${s.type}] ${s.title} (${s.url})`).join('\n')
        : '（無）';

    const synthesisPrompt = `請根據以下調研資料、即時資料庫查詢結果，嚴格輸出符合指定 JSON Schema 的台灣醫藥市場評估簡報資料。
要求：
1. 全部使用專業繁體中文（保留英文藥名、臨床試驗縮寫與醫學術語如 mPFS, mOS, HR, ORR, MEA, BIA, ICER, 1L/2L）。
2. Patient Funnel 與 Market Sizing 數字必須前後邏輯一致，且若為模型估算請在假設中清楚標註「推估」。
3. 嚴格輸出合法 JSON，不要附加任何額外解釋文字。

=== 階段二：HTA 與台灣市場調研報告 ===
${compactResearch}

=== 即時 ClinicalTrials.gov 查詢結果 ===
${compactTrials}

=== 即時 PubMed 文獻查詢結果 ===
${compactPubs}

=== Grounding 來源連結 ===
${compactGrounded}

=== 必須嚴格遵循之 JSON Schema ===
${schemaGuide}`;

    let stage3Res;
    const stage3System = '你是一位頂尖醫藥商業策略顧問與資料結構化專家。你只輸出嚴格合法的 JSON 物件，且確保所有數值型態正確、陣列長度符合規範。';
    if (provider === 'gemini') {
      stage3Res = await callGeminiWithFallback({
        apiKey,
        model,
        parts: [{ text: synthesisPrompt }],
        systemInstruction: stage3System,
        useSearch: false,
        jsonMode: true,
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
      stage3Res = await callOpenAICompatible({
        endpoint,
        apiKey: provider === 'local' ? '' : apiKey,
        model,
        systemInstruction: stage3System,
        userPrompt: synthesisPrompt,
        jsonMode: provider === 'groq',
        extraHeaders,
        onLog
      });
    }

    const deckData = safeParseJson(stage3Res.text);

    // Merge verified live sources (uploaded PDFs + grounded URLs + ClinicalTrials + PubMed)
    const combinedSources = [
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

  return { run, listAvailableModels };
})();
