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

  async function callOpenAICompatible({ endpoint, apiKey, model, systemInstruction, userPrompt, jsonMode = false, maxTokens = 4096, extraHeaders = {}, provider = '', onLog = () => {} }) {
    const effectiveMaxTokens = (provider === 'local' || provider === 'openrouter') ? Math.max(maxTokens, 8192) : maxTokens;
    const body = {
      model,
      temperature: jsonMode ? 0.2 : 0.35,
      max_tokens: effectiveMaxTokens,
      messages: [
        ...(systemInstruction ? [{ role: 'system', content: systemInstruction }] : []),
        { role: 'user', content: userPrompt }
      ]
    };
    if (jsonMode) {
      body.response_format = { type: 'json_object' };
    }
    // Thinking models (e.g. Ollama qwen3.8) can burn all tokens on hidden reasoning and return empty content
    if (provider === 'local') {
      body.reasoning_effort = 'none';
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
        const msg = data?.choices?.[0]?.message || {};
        const text = (msg.content || '').trim();
        if (text) return { text, groundedSources: [] };

        if (attempt < maxAttempts) {
          onLog(`模型回傳空正文（常見於免費路由超時或思考段耗盡 Token），自動重試（第 ${attempt}/${maxAttempts - 1} 次）...`, 'warn');
          await sleep(3000);
          continue;
        }
        const salvage = (msg.reasoning || msg.reasoning_content || '').trim();
        if (!jsonMode && salvage.length > 80) return { text: salvage, groundedSources: [] };
        throw new Error('模型未回傳有效內容（免費路由超時或思考段耗盡 Token），請重試或切換本機 Ollama qwen3.8:27b。');
      }

      let errMsg = `API 錯誤 (HTTP ${res.status})`;
      try {
        const errJson = await res.json();
        if (errJson?.error?.message) errMsg = `API 錯誤：${errJson.error.message}`;
      } catch (_) {}

      const isRateLimit = res.status === 429 || /rate limit|try again in/i.test(errMsg);
      if (res.status === 400 && body.reasoning_effort && attempt < maxAttempts) {
        delete body.reasoning_effort;
        onLog('此伺服器不支援 reasoning_effort，改以標準參數重試...', 'warn');
        continue;
      }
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
          const gres = await callGemini({ apiKey, model: m, parts, systemInstruction, useSearch: trySearch, jsonMode });
          return { ...gres, searchUsed: trySearch };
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
    // Strip <think>...</think> blocks emitted by reasoning models (e.g. Qwen3 / DeepSeek)
    cleaned = cleaned.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    if (cleaned.startsWith('```')) {
      cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    }
    try {
      return JSON.parse(cleaned);
    } catch (e) {
      // Fallback: extract outermost JSON object and strip trailing commas if present
      const first = cleaned.indexOf('{');
      const last = cleaned.lastIndexOf('}');
      if (first >= 0 && last > first) {
        const slice = cleaned.slice(first, last + 1).replace(/,\s*([}\]])/g, '$1');
        return JSON.parse(slice);
      }
      throw new Error(`無法解析模型輸出之 JSON：${e.message}`);
    }
  }

  function toStringArray(val) {
    if (!val) return [];
    if (typeof val === 'string') {
      return val
        .split(/\r?\n+/)
        .map((s) => s.replace(/^[\s•\-*\d.、]+/, '').trim())
        .filter(Boolean);
    }
    if (!Array.isArray(val)) return [];
    return val
      .map((item) => {
        if (typeof item === 'string') return item.trim();
        if (item && typeof item === 'object') {
          const title = item.title || item.heading || item.label || item.pillar || '';
          const body = item.detail || item.text || item.content || item.description || item.action || item.summary || '';
          if (title && body) return `${title}：${body}`;
          return String(title || body || Object.values(item).filter((x) => typeof x === 'string').join(' — ')).trim();
        }
        return '';
      })
      .filter(Boolean);
  }

  function normalizeDeckData(raw) {
    const d = raw && typeof raw === 'object' ? { ...raw } : {};

    // Map common alias / snake_case keys emitted by diverse LLMs
    const pick = (keys) => {
      for (const k of keys) {
        if (d[k] !== undefined && d[k] !== null) return d[k];
      }
      return undefined;
    };

    d.meta = pick(['meta', 'metadata', 'drugMeta']) || {};
    d.analogBenchmark = pick(['analogBenchmark', 'analog_benchmark', 'analog']) || d.analogBenchmark || {};

    const es = pick(['executiveSummary', 'executive_summary', 'slide1']) || {};
    d.executiveSummary = {
      kpis: Array.isArray(es.kpis) ? es.kpis : (Array.isArray(es.kpiCards) ? es.kpiCards : []),
      takeaways: toStringArray(es.takeaways || es.executiveTakeaways || es.keyTakeaways || es.insights || es.summary),
      notes: es.notes || ''
    };

    const mh = pick(['marketAndHta', 'market_and_hta', 'marketOverview', 'htaOverview', 'slide2']) || {};
    d.marketAndHta = {
      diseaseBurden: toStringArray(mh.diseaseBurden || mh.disease_burden || mh.unmetNeed || mh.epidemiology),
      htaFindings: toStringArray(mh.htaFindings || mh.hta_findings || mh.cdeHta || mh.nhiaFindings),
      intlHta: Array.isArray(mh.intlHta) ? mh.intlHta : (Array.isArray(mh.intl_hta) ? mh.intl_hta : (Array.isArray(mh.internationalHta) ? mh.internationalHta : [])),
      notes: mh.notes || ''
    };

    const pf = pick(['patientFunnel', 'patient_funnel', 'funnel', 'slide3']) || {};
    const rawStages = Array.isArray(pf.stages) ? pf.stages : (Array.isArray(pf.steps) ? pf.steps : (Array.isArray(pf.layers) ? pf.layers : []));
    const topCount = Number(rawStages[0]?.count) || 1;
    d.patientFunnel = {
      unit: pf.unit || '人 / 年',
      stages: rawStages.map((st, idx) => {
        const cnt = Number(String(st.count ?? st.patients ?? st.value ?? 0).replace(/[^\d.]/g, '')) || 0;
        const pctTop = typeof st.pctOfTop === 'number' ? st.pctOfTop : Math.round((cnt / topCount) * 100);
        return {
          stage: st.stage || st.name || st.label || `層級 ${idx + 1}`,
          count: Math.round(cnt),
          pctOfPrev: st.pctOfPrev || st.conversion || (idx === 0 ? '100%' : `${Math.max(1, Math.round((cnt / (Number(rawStages[idx - 1]?.count) || cnt || 1)) * 100))}%`),
          pctOfTop: Math.max(0, Math.min(100, pctTop)),
          assumption: st.assumption || st.note || st.rationale || ''
        };
      }),
      keyAssumptions: toStringArray(pf.keyAssumptions || pf.key_assumptions || pf.assumptions),
      govEpiAnchor: pf.govEpiAnchor || pf.gov_epi_anchor || '',
      notes: pf.notes || ''
    };

    const ta = pick(['treatmentAlgorithm', 'treatment_algorithm', 'treatmentPathway', 'slide4']) || {};
    const rawCols = Array.isArray(ta.columns) ? ta.columns : (Array.isArray(ta.lines) ? ta.lines : (Array.isArray(ta.steps) ? ta.steps : []));
    d.treatmentAlgorithm = {
      guidelineRef: ta.guidelineRef || ta.guideline_ref || ta.guidelines || '',
      columns: rawCols.map((col, idx) => ({
        line: col.line || col.step || col.stage || `Line ${idx + 1}`,
        title: col.title || col.name || '',
        highlight: Boolean(col.highlight),
        regimens: (Array.isArray(col.regimens) ? col.regimens : (Array.isArray(col.options) ? col.options : [])).map((reg) =>
          typeof reg === 'string'
            ? { name: reg, detail: '', isTarget: false }
            : { name: reg.name || reg.drug || '', detail: reg.detail || reg.description || '', isTarget: Boolean(reg.isTarget) }
        ),
        note: col.note || ''
      })),
      notes: ta.notes || ''
    };

    const cl = pick(['competitorLandscape', 'competitor_landscape', 'competitorsMatrix', 'slide5']) || {};
    const rawComps = Array.isArray(cl.competitors) ? cl.competitors : (Array.isArray(cl.items) ? cl.items : (Array.isArray(d.competitors) ? d.competitors : []));
    d.competitorLandscape = {
      competitors: rawComps.map((c) => ({
        drug: c.drug || c.name || '',
        company: c.company || c.manufacturer || '',
        moa: c.moa || c.mechanism || '',
        efficacy: c.efficacy || '',
        safety: c.safety || '',
        nhiStatus: c.nhiStatus || c.nhi_status || c.reimbursement || '',
        differentiation: c.differentiation || c.positioning || '',
        isTarget: Boolean(c.isTarget)
      })),
      strategicInsight: cl.strategicInsight || cl.strategic_insight || cl.insight || cl.summary || '',
      tfdaLicenseSummary: cl.tfdaLicenseSummary || cl.tfda_license_summary || '',
      notes: cl.notes || ''
    };

    const cp = pick(['clinicalPipeline', 'clinical_pipeline', 'slide6']) || {};
    d.clinicalPipeline = {
      trials: Array.isArray(cp.trials) ? cp.trials : [],
      publications: Array.isArray(cp.publications) ? cp.publications : [],
      lcmSummary: cp.lcmSummary || cp.lcm_summary || cp.summary || '',
      notes: cp.notes || ''
    };

    const ms = pick(['marketSizing', 'market_sizing', 'slide7']) || {};
    d.marketSizing = {
      currency: ms.currency || 'NT$ 億元 (TWD 100M)',
      formula: ms.formula || '',
      assumptions: toStringArray(ms.assumptions),
      forecast: Array.isArray(ms.forecast)
        ? ms.forecast.map((f) => {
            const nhi = Number(f.nhiRevenue ?? f.nhi_revenue ?? 0) || 0;
            const selfPay = Number(f.selfPayRevenue ?? f.self_pay_revenue ?? 0) || 0;
            const tot = Number(f.totalRevenue ?? f.total_revenue ?? nhi + selfPay) || (nhi + selfPay);
            return {
              year: String(f.year || ''),
              patients: Math.round(Number(f.patients) || 0),
              nhiRevenue: Number(nhi.toFixed(2)),
              selfPayRevenue: Number(selfPay.toFixed(2)),
              totalRevenue: Number(tot.toFixed(2))
            };
          })
        : [],
      biaComparison: ms.biaComparison || ms.bia_comparison || '',
      nhiClaimsBenchmark: ms.nhiClaimsBenchmark || ms.nhi_claims_benchmark || null,
      notes: ms.notes || ''
    };

    const sr = pick(['strategyAndRisks', 'strategy_and_risks', 'barriersAndStrategy', 'risksAndStrategy', 'slide8']) || {};
    const normBarrier = (b) =>
      typeof b === 'string'
        ? { title: b.split(/[：:]/)[0].slice(0, 24), detail: b }
        : { title: b.title || b.risk || b.barrier || b.name || '', detail: b.detail || b.description || b.impact || '' };
    const normRec = (r) =>
      typeof r === 'string'
        ? { pillar: r.split(/[：:]/)[0].slice(0, 24), action: r }
        : { pillar: r.pillar || r.category || r.title || '', action: r.action || r.detail || r.recommendation || r.description || '' };
    d.strategyAndRisks = {
      barriers: (Array.isArray(sr.barriers) ? sr.barriers : (Array.isArray(sr.risks) ? sr.risks : [])).map(normBarrier).filter((x) => x.title || x.detail),
      recommendations: (Array.isArray(sr.recommendations) ? sr.recommendations : (Array.isArray(sr.strategies) ? sr.strategies : (Array.isArray(sr.actions) ? sr.actions : []))).map(normRec).filter((x) => x.pillar || x.action),
      patentLinkageLoe: sr.patentLinkageLoe || sr.patent_linkage_loe || '',
      notes: sr.notes || ''
    };

    d.sources = Array.isArray(d.sources) ? d.sources : [];
    return d;
  }

  function findMissingSections(deck) {
    const missing = [];
    if (!deck.executiveSummary?.kpis?.length || (deck.executiveSummary?.takeaways?.length || 0) < 2) {
      missing.push('executiveSummary');
    }
    if ((deck.marketAndHta?.diseaseBurden?.length || 0) < 2 || (deck.marketAndHta?.htaFindings?.length || 0) < 2 || (deck.marketAndHta?.intlHta?.length || 0) < 2) {
      missing.push('marketAndHta');
    }
    if ((deck.patientFunnel?.stages?.length || 0) < 3) {
      missing.push('patientFunnel');
    }
    if ((deck.treatmentAlgorithm?.columns?.length || 0) < 3) {
      missing.push('treatmentAlgorithm');
    }
    if ((deck.competitorLandscape?.competitors?.length || 0) < 2 || !deck.competitorLandscape?.strategicInsight) {
      missing.push('competitorLandscape');
    }
    if (!deck.clinicalPipeline?.lcmSummary) {
      missing.push('clinicalPipeline');
    }
    if ((deck.marketSizing?.forecast?.length || 0) < 3) {
      missing.push('marketSizing');
    }
    if ((deck.strategyAndRisks?.barriers?.length || 0) < 2 || (deck.strategyAndRisks?.recommendations?.length || 0) < 2) {
      missing.push('strategyAndRisks');
    }
    return missing;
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
      let list = [];
      try {
        const res = await fetch(`${base}/models`);
        if (res.ok) {
          const data = await res.json();
          list = (data.data || data.models || []).map((m) => {
            const id = m.id || m.name;
            return { value: id, label: `${id}（本機模型）` };
          });
        }
      } catch (_) {}
      if (list.length === 0) {
        // Fallback to native Ollama tags endpoint
        const nativeBase = base.replace(/\/v1$/i, '');
        const res2 = await fetch(`${nativeBase}/api/tags`);
        if (!res2.ok) throw new Error(`無法連線至 ${nativeBase}/api/tags (HTTP ${res2.status})`);
        const data2 = await res2.json();
        list = (data2.models || []).map((m) => {
          const id = m.name || m.model;
          return { value: id, label: `${id}（本機模型）` };
        });
      }
      list.sort((a, b) => (/qwen/i.test(a.value) ? 0 : 1) - (/qwen/i.test(b.value) ? 0 : 1) || a.value.localeCompare(b.value));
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

  // ---------------------------------------------------------------------------------------------
  // v18 anti-hallucination pipeline
  //   Stage 1  fetch evidence (openFDA / ClinicalTrials / PubMed abstracts / uploaded PDF + Taiwan CSV)
  //   Stage 2  (Gemini only) collect grounding links; model free text is NEVER treated as evidence
  //   Stage 3  model fills a source-tagged schema; DeckValidator verifies, computes and composes the final deck
  // ---------------------------------------------------------------------------------------------
  const STAGE3_SYSTEM = `你是嚴謹的醫藥市場准入分析師。你的首要原則是「沒有來源就不寫」。
1. 你只能使用「證據清單」中的內容。證據清單以外的任何數字、日期、試驗名稱、公司名稱、健保或 HTA 決議，一律不得出現。
2. 每一個數字、日期、試驗名稱、劑量、公司名稱，都必須附上 sourceId（證據清單中的編號）與 quote（從該證據逐字複製、含該數字的原文片段）。自由文字句子若含數字，必須在句末標註 [sourceId]，且該數字必須出現在該證據原文的同一段落（約 300 字內）。
   2b. 提到台灣健保／給付／收載／支付、藥證／許可證／TFDA／核准／上市／代理／罕藥、專利／LOE／學名藥、ICER／BIA／CDE／共擬、或 NICE／CADTH／CDA-AMC／PBAC／G-BA 的句子，必須引用對應證據（NHI-CSV、TW-TFDA、TW-PATENT、PDF-n）；沒有對應證據就不要寫這類句子（台灣現況由程式欄位呈現，不必重述）。
   2c. 「優於／劣於／相較於」這類比較句，只有在所引用的同一份證據同時提到兩個藥名時才可寫；公司名稱、藥名不得憑空寫出。
3. 找不到來源時，該欄位填 null，文字欄位填「查無資料」。留空與寫「查無資料」都是正確答案；編造數字是嚴重錯誤。
4. 不得自行做算術。需要計算的地方，只提供輸入值（比率、年藥費、滲透率），計算由程式完成。
5. 不得推論台灣健保給付狀態、共擬會議決議、CDE 評估結論、ICER、BIA、TFDA 許可證或專利連結資訊，這些欄位由程式填寫。
6. 不得把其他藥品的試驗或數據套用到目標藥品。若證據中的試驗不是以目標藥品為試驗藥，不得引用。
7. 假設（isAssumption:true）只允許用於：漏斗母數（無官方統計時）、漏斗各層比率、年藥費、每年滲透率、健保占比。療效、原廠、商品名、劑量、安全性、日期、各國 HTA 結論一律不得標為假設。
8. 只輸出合法 JSON，使用指定鍵名，不要輸出任何說明文字。`;

  const STAGE3_REPAIR_NOTE = '\n\n【格式修復】上一輪輸出無法解析為合法 JSON。請只修正格式；沒有證據支持的欄位填 null 或「查無資料」，不得為了填滿欄位而產生任何新數字或新名稱。';

  const SECTION_SCHEMAS = {
    meta: `"meta": {
    "genericName": "字串：英文學名",
    "brandName": { "value": "字串或 null", "sourceId": "證據編號或 null", "quote": "原文片段或 null" },
    "company": { "value": "原廠名稱或 null（僅可取自證據）", "sourceId": "證據編號或 null", "quote": "原文片段或 null" },
    "indication": { "value": "主要適應症（繁體中文摘要）或 null", "sourceId": "證據編號或 null", "quote": "原文片段或 null" },
    "moa": { "value": "作用機轉或 null", "sourceId": "證據編號或 null", "quote": "原文片段或 null" },
    "dosage": { "value": "核准規格與用法用量或 null（嚴格取自仿單）", "sourceId": "證據編號或 null", "quote": "原文片段或 null" }
  }`,
    analogBenchmark: `"analogBenchmark": { "selectionRationale": "字串：若使用者指定類似品才填，不得含未佐證之台灣健保數字；否則空字串" }`,
    executiveSummary: `"executiveSummary": {
    "takeaways": ["字串陣列（最多 3 點）：含數字的句子須在句末標 [sourceId]；無來源則不寫數字"],
    "notes": "講者備忘稿（字串，不含未佐證數字）"
  }`,
    marketAndHta: `"marketAndHta": {
    "diseaseBurden": ["字串陣列（最多 3 點）：疾病負擔與未滿足需求；含數字須標 [sourceId]，沒有台灣官方統計就不要寫數字"],
    "pdfHtaFindings": ["字串陣列：僅在證據含 PDF-* 時，摘錄 HTA 報告重點並標 [PDF-x]；否則 []"],
    "intlHtaFromEvidence": [
      { "agency": "僅限證據內已出現官方文件之機構（NICE / CDA-AMC / PBAC / G-BA）", "decision": { "value": "決議摘要", "sourceId": "證據編號", "quote": "原文片段" }, "scope": "給付條件摘要（附 [sourceId]）" }
    ],
    "notes": "講者備忘稿"
  }`,
    patientFunnel: `"patientFunnel": {
    "baseInput": {
      "mode": "count 或 rate_per_100k",
      "label": "第 1 層母數名稱",
      "value": "數值或 null（只填原始數值，不得自行乘出結果）。嚴禁使用健保申報量（NHI-CSV 醫令量／顆數／支數）作為病人數母數；沒有流行病學或國健署統計時請填 null；模型亦不得自行將申報量換算為病人數（已收載藥品由程式另行計算等效治療人數並列顯示）",
      "isAssumption": "布林值（無官方來源時必為 true）",
      "isSubpopulation": "布林值（若比率只適用特定年齡或族群，例如 10–79 歲，填 true）",
      "populationBase": { "count": "人口基礎數值或 null", "year": "年份或 null" },
      "sourceId": "證據編號或 null",
      "quote": "原文片段或 null"
    },
    "steps": [
      { "stage": "層級名稱（最多 4 層）", "ratePct": "數值 0–100（由程式連乘）", "isAssumption": "布林值", "sourceId": "證據編號或 null", "quote": "原文片段或 null", "assumption": "依據說明" }
    ],
    "keyAssumptions": ["字串陣列（最多 3 點）"],
    "notes": "講者備忘稿"
  }`,
    treatmentAlgorithm: `"treatmentAlgorithm": {
    "guidelineRef": "指引名稱（附 [sourceId]；無證據時寫「查無資料」）",
    "columns": [
      { "line": "Diagnostic / 1L / 2L / 3L+（最多 4 欄）", "title": "欄位標題", "highlight": "布林值", "regimens": [ { "name": "方案名稱（劑量須與仿單一致）", "detail": "定位說明（含數字須標 [sourceId]）", "isTarget": "布林值" } ], "note": "備註" }
    ],
    "notes": "講者備忘稿"
  }`,
    competitorLandscape: `"competitorLandscape": {
    "competitors": [
      { "drug": "藥名（第 1 筆為目標藥，之後最多 3 個台灣臨床主要競品，請用英文學名）", "isTarget": "布林值", "moa": "作用機轉", "differentiation": "差異定位" }
    ],
    "strategicInsight": "競爭態勢總結（不含未佐證數字）",
    "notes": "講者備忘稿"
  }`,
    competitorRows: `"competitors": [
    {
      "drug": "藥名（與提供之競品名稱一致）",
      "moa": "作用機轉（附 [sourceId]）",
      "efficacy": [ { "metric": "指標名", "value": "數值字串", "comparator": "對照組數值或 null（若非 null，quote 必須是同一段原文，且逐字同時包含 value 與 comparator）", "trial": "試驗縮寫或 null", "sourceId": "該競品自己的證據編號", "quote": "原文片段" } ],
      "safety": { "value": "主要不良反應與加框警語摘要或 null", "sourceId": "證據編號或 null", "quote": "原文片段或 null" },
      "differentiation": "與目標藥的差異（不得引用目標藥證據）"
    }
  ]`,
    clinicalPipeline: `"clinicalPipeline": {
    "selectedNctIds": ["字串陣列：只能從證據清單 CT-* 中挑選最相關之 NCT 編號（最多 5 筆）"],
    "selectedPmids": ["字串陣列：只能從證據清單 PM-* 中挑選最相關之 PMID（最多 4 筆）"],
    "lcmSummary": "生命週期管理與安全性訊號摘要（涵蓋停試原因時須標 [CT-NCT編號]）",
    "notes": "講者備忘稿"
  }`,
    marketSizing: `"marketSizing": {
    "annualCostInput": { "valueNtd10k": "每人每年藥費（萬元）或 null", "isAssumption": "布林值", "sourceId": "證據編號或 null", "quote": "原文片段或 null", "basis": "依據說明" },
    "yearlyInputs": [ { "year": "年份標籤（最多 5 年；無法推估請回傳 []）", "penetrationPct": "目標族群滲透率 0–100", "nhiSharePct": "健保占比 0–100（程式會依健保 CSV 實查結果限縮）" } ],
    "assumptions": ["字串陣列（最多 2 點）"],
    "notes": "講者備忘稿"
  }`,
    strategyAndRisks: `"strategyAndRisks": {
    "barriers": [ { "title": "障礙標題（最多 3 筆）", "detail": "說明（不得編造健保門檻或專利日期）" } ],
    "recommendations": [ { "pillar": "策略支柱（最多 3 筆）", "action": "建議行動" } ],
    "notes": "講者備忘稿"
  }`
  };
  const buildSchema = (keys) => `{\n  ${keys.map((k) => SECTION_SCHEMAS[k]).join(',\n  ')}\n}`;

  function pickEnglishName(raw) {
    const s = String(raw || '').replace(/[（(][^）)]*[）)]/g, ' ').trim();
    const m = s.match(/[A-Za-z][A-Za-z -]{3,}/);
    return m ? m[0].trim().split(/\s+/).slice(0, 2).join(' ') : '';
  }

  /**
   * Shared guardrail entry point: used after chat revisions (the run() path composes through DeckValidator.compose).
   */
  function applyGuardrails(deck, evidence, ctx, opts = {}) {
    const rep1 = window.DeckValidator.sweepFinal(deck, evidence, ctx);
    let rep2 = null;
    if (opts.patchedInputs) rep2 = window.DeckValidator.recompute(deck, opts.patchedInputs, evidence, ctx);
    const prev = deck.validationReport || { items: [], stats: { checked: 0, kept: 0, replaced: 0, removed: 0, assumptions: 0 }, totalItems: 0 };
    [rep1, rep2].filter(Boolean).forEach((r) => {
      prev.items = prev.items.concat(r.items).slice(-60);
      Object.keys(r.stats).forEach((k) => (prev.stats[k] = (prev.stats[k] || 0) + r.stats[k]));
      prev.totalItems += r.items.length;
    });
    deck.validationReport = prev;
    return deck;
  }

  /**
   * Main Agent Execution Pipeline (v18)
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

    // ---------- STAGE 1: evidence ----------
    onStep('apis', 'active');
    onLog(`開始分析目標藥品：${drugName}${indication ? `（適應症：${indication}）` : ''}${analogDrug ? `（指定類似品：${analogDrug}）` : ''}`);

    const openFdaLabel = await window.ResearchTools.fetchOpenFdaLabel(drugName, onLog);
    const [trials, publications, processedPdfs, nhiTargetRaw, twGovData] = await Promise.all([
      sourcesConfig.trials ? window.ResearchTools.fetchClinicalTrials(drugName, indication, onLog, openFdaLabel?.indications || '') : Promise.resolve([]),
      sourcesConfig.pubmed ? window.ResearchTools.fetchPubMedArticles(drugName, indication, onLog, openFdaLabel?.indications || '') : Promise.resolve([]),
      Promise.all(
        pdfFiles.map(async (f) => {
          onLog(`讀取上傳 HTA PDF：${f.name} (${(f.size / 1024 / 1024).toFixed(2)} MB)...`);
          return window.ResearchTools.extractPdfText(f, 60000);
        })
      ),
      nhiCsvFiles.length > 0 && window.NhiDataAnalyzer ? window.NhiDataAnalyzer.analyzeFiles(nhiCsvFiles, drugName, onLog) : Promise.resolve(null),
      nhiCsvFiles.length > 0 && window.TwGovDataAnalyzer ? window.TwGovDataAnalyzer.analyzeFiles(nhiCsvFiles, drugName, indication, onLog) : Promise.resolve(null)
    ]);
    const abstracts = await window.ResearchTools.fetchPubMedAbstracts(publications.map((p) => p.pmid), onLog);

    let nhiAnalog = null;
    if (!(nhiTargetRaw && nhiTargetRaw.matchedCount > 0) && analogDrug && nhiCsvFiles.length > 0 && window.NhiDataAnalyzer) {
      onLog(`目標藥品於健保 CSV 無紀錄，改以使用者指定的類似品「${analogDrug}」擷取健保實測基準（僅供對照，不視為目標藥已收載）...`, 'warn');
      nhiAnalog = await window.NhiDataAnalyzer.analyzeFiles(nhiCsvFiles, analogDrug, onLog);
      if (nhiAnalog && nhiAnalog.matchedCount > 0) {
        nhiAnalog.dataSource = `使用者指定類似品（${analogDrug}）健保 CSV 實測基準`;
        nhiAnalog.triangulationNote = `【類似品 ${analogDrug} 對照，非目標藥】${nhiAnalog.triangulationNote}`;
      }
    }
    const nhiTarget = nhiTargetRaw;
    processedPdfs.forEach((p) => {
      if (!p.text) onLog(`HTA PDF「${p.name}」無法擷取文字，將不會成為證據`, 'warn');
    });
    if (processedPdfs.length > 0) onLog(`已完成 ${processedPdfs.length} 份 HTA PDF 解析`, 'ok');
    if (nhiTarget) onLog(`健保開放資料比對完成：${nhiTarget.triangulationNote}`, 'ok');
    if (twGovData) {
      if (twGovData.tfdaLicenses) onLog(twGovData.tfdaLicenses.summary, 'ok');
      if (twGovData.govEpi) onLog(twGovData.govEpi.summary, 'ok');
      if (twGovData.patentLinkage) onLog(twGovData.patentLinkage.summary, 'ok');
    }

    const ctx = {
      drugName,
      indication,
      analogDrug,
      provider,
      openFdaLabel,
      competitorLabels: {},
      competitorNames: {},
      competitorNhi: {},
      trials,
      publications,
      processedPdfs,
      twGovData,
      nhiTarget,
      nhiAnalog,
      userMessages: [],
      nhiCsvUploaded: Boolean(nhiTarget && nhiTarget.checked),
      hasNhiCsvMatch: Boolean(nhiTarget && nhiTarget.matchedCount > 0),
      tfdaCsvUploaded: Boolean(twGovData && twGovData.uploaded && twGovData.uploaded.tfda),
      hasTfdaCsvMatch: Boolean(twGovData && twGovData.tfdaLicenses),
      patentCsvUploaded: Boolean(twGovData && twGovData.uploaded && twGovData.uploaded.patent),
      hasPatentCsvMatch: Boolean(twGovData && twGovData.patentLinkage),
      hasUploadedPdf: processedPdfs.some((p) => p.text),
      actuallyGrounded: false
    };
    let evidence = window.EvidenceStore.buildEvidence({ openFdaLabel, trials, publications, abstracts, processedPdfs, nhiTarget, twGovData });
    onLog(`證據清單建立完成：共 ${evidence.length} 筆（${evidence.map((e) => e.id).slice(0, 8).join('、')}${evidence.length > 8 ? '…' : ''}）`, 'ok');
    onStep('apis', 'done');

    // ---------- STAGE 2: grounding links only (never a source of numbers) ----------
    onStep('hta', 'active');
    let groundedSources = [];
    const wantsSearch = provider === 'gemini' && Boolean(sourcesConfig.hta || sourcesConfig.guidelines);
    if (wantsSearch) {
      onLog(`呼叫 Gemini (${model} + Google Search Grounding) 蒐集健保署／CDE／國外 HTA 官方網頁連結（僅作延伸閱讀，不作為數字來源）...`);
      try {
        const g = await callGeminiWithFallback({
          apiKey,
          model,
          parts: [{ text: `請列出與藥品「${drugName}」在台灣（健保署、CDE、TFDA）與國外（NICE、CDA-AMC、PBAC、G-BA）醫療科技評估有關的官方網頁。只需列出來源，不需提供任何數字。` }],
          systemInstruction: '你是搜尋助理。只回答簡短來源清單，不得提供任何數字或結論。',
          useSearch: true,
          jsonMode: false,
          onLog
        });
        groundedSources = g.groundedSources || [];
        ctx.actuallyGrounded = Boolean(g.searchUsed && groundedSources.length > 0);
        if (!ctx.actuallyGrounded) onLog('⚠️ Google Search Grounding 未能啟用或回傳 0 筆來源，已改採未聯網的嚴格驗證模式。', 'warn');
      } catch (err) {
        onLog(`聯網來源蒐集略過（${err.message}）`, 'warn');
      }
    } else {
      onLog('此供應商沒有聯網檢索能力：本簡報僅依上傳檔案與 openFDA／ClinicalTrials.gov／PubMed 結果製作，無法核實之內容將標註「未查核」。', 'warn');
    }
    onLog(`HTA 與法規證據整理完成（官方資料 ${evidence.length} 筆；聯網連結 ${groundedSources.length} 筆）`, 'ok');
    onStep('hta', 'done');

    // ---------- STAGE 3: structured synthesis ----------
    onStep('synthesis', 'active');
    onLog('建構第 1–3 頁（核心摘要、HTA 評估、病患漏斗）...');

    async function runJsonCall(promptText) {
      if (provider === 'gemini') {
        return callGeminiWithFallback({ apiKey, model, parts: [{ text: promptText }], systemInstruction: STAGE3_SYSTEM, useSearch: false, jsonMode: true, onLog });
      }
      const endpoint =
        provider === 'groq' ? GROQ_ENDPOINT : provider === 'openrouter' ? OPENROUTER_ENDPOINT : `${(localBaseUrl || 'http://localhost:11434/v1').replace(/\/+$/, '')}/chat/completions`;
      const extraHeaders = provider === 'openrouter' ? { 'HTTP-Referer': window.location.origin || 'https://kuochili-ops.github.io', 'X-Title': 'PharmaHTA AI' } : {};
      return callOpenAICompatible({
        endpoint,
        apiKey: provider === 'local' ? '' : apiKey,
        model,
        systemInstruction: STAGE3_SYSTEM,
        userPrompt: promptText,
        jsonMode: provider === 'groq' || provider === 'local',
        maxTokens: 4096,
        provider,
        extraHeaders,
        onLog
      });
    }
    async function jsonStep(label, promptText) {
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const res = await runJsonCall(attempt === 1 ? promptText : promptText + STAGE3_REPAIR_NOTE);
          return safeParseJson(res.text);
        } catch (err) {
          onLog(`${label} 輸出無法使用（第 ${attempt} 次）：${err.message}`, 'warn');
        }
      }
      return {};
    }

    const evTarget = window.EvidenceStore.formatForPrompt(evidence, { scopes: ['target'] });
    const taiwanNote = `台灣官方資料狀態（由程式判定，模型不得改寫）：健保 CSV ${ctx.nhiCsvUploaded ? (ctx.hasNhiCsvMatch ? '有收載' : '實查 0 筆') : '未匯入'}；TFDA CSV ${ctx.tfdaCsvUploaded ? (ctx.hasTfdaCsvMatch ? '有許可證' : '實查 0 筆') : '未匯入'}；HTA PDF ${ctx.hasUploadedPdf ? '已上傳' : '未上傳'}。`;
    const head = `藥品：${drugName}\n指定適應症：${indication || '（未指定，請依 FDA 仿單適應症）'}\n使用者指定類似品：${analogDrug || '（無）'}\n${taiwanNote}\n\n=== 證據清單（只能引用此處內容）===\n${evTarget}\n`;

    const part3A = await jsonStep(
      '第 1–3 頁',
      `${head}\n請依證據清單輸出「第 1–3 頁」所需 JSON（繁體中文）。數值欄位一律附 sourceId 與 quote；沒有來源填 null。\n${buildSchema(['meta', 'analogBenchmark', 'executiveSummary', 'marketAndHta', 'patientFunnel'])}`
    );
    onLog('第 1–3 頁完成！接著建構第 4–5 頁（治療路徑與競品）...', 'ok');

    const part3B = await jsonStep(
      '第 4–5 頁',
      `${head}\n請輸出「第 4–5 頁」JSON。競品只需列藥名（英文學名）、機轉與差異定位，競品的療效、原廠與安全性將由各競品自己的 FDA 仿單另行核實。\n${buildSchema(['treatmentAlgorithm', 'competitorLandscape'])}`
    );

    // competitor evidence pass: each competitor gets its own label + NHI check
    const rows = (part3B.competitorLandscape && Array.isArray(part3B.competitorLandscape.competitors) ? part3B.competitorLandscape.competitors : []).slice(0, 4);
    const compRaw = rows.slice(1, 4);
    const compNames = {};
    compRaw.forEach((r, i) => {
      compNames[`comp-${i + 1}`] = pickEnglishName(r && r.drug) || String((r && r.drug) || '').slice(0, 40);
    });
    ctx.competitorNames = compNames;
    onLog(`第 4–5 頁完成！為 ${compRaw.length} 個競品另外查核各自的 FDA 仿單與健保 CSV...`, 'ok');
    await Promise.all(
      Object.keys(compNames).map(async (key) => {
        const nm = compNames[key];
        if (!nm || /[\u4e00-\u9fff]/.test(nm)) {
          ctx.competitorLabels[key] = null;
          return;
        }
        ctx.competitorLabels[key] = await window.ResearchTools.fetchOpenFdaLabel(nm, onLog);
        if (nhiCsvFiles.length > 0 && window.NhiDataAnalyzer) ctx.competitorNhi[key] = await window.NhiDataAnalyzer.analyzeFiles(nhiCsvFiles, nm, onLog);
      })
    );
    const labelsPresent = {};
    Object.keys(ctx.competitorLabels).forEach((k) => {
      if (ctx.competitorLabels[k]) labelsPresent[k] = ctx.competitorLabels[k];
    });
    evidence = window.EvidenceStore.buildEvidence({
      openFdaLabel,
      competitorLabels: labelsPresent,
      competitorNhi: ctx.competitorNhi,
      competitorNames: compNames,
      trials,
      publications,
      abstracts,
      processedPdfs,
      nhiTarget,
      twGovData
    });

    // fill competitor rows only from each competitor's own evidence
    const filledRows = [rows[0] || { drug: drugName, isTarget: true }];
    const compPromptRows = [];
    for (const key of Object.keys(compNames)) {
      const evBlock = window.EvidenceStore.formatForPrompt(evidence, { scopes: [key] });
      compPromptRows.push(`### 競品 ${compNames[key]}（範圍代號 ${key}）的專屬證據\n${evBlock}`);
    }
    let compFilled = {};
    if (compPromptRows.length > 0) {
      compFilled = await jsonStep(
        '競品核實',
        `請只根據每個競品「自己的」專屬證據（上面標示的範圍代號），填寫該競品的機轉、療效、安全性與差異。不得使用目標藥或其他競品的證據；沒有證據就填 null／查無資料。\n目標藥：${drugName}\n\n${compPromptRows.join('\n\n')}\n\n輸出格式：\n{\n  ${SECTION_SCHEMAS.competitorRows}\n}`
      );
    }
    const compOut = Array.isArray(compFilled.competitors) ? compFilled.competitors : [];
    Object.keys(compNames).forEach((key, i) => {
      const base = compRaw[i] || {};
      const filled = compOut.find((c) => c && String(c.drug || '').toLowerCase().includes(String(compNames[key] || '').toLowerCase().slice(0, 6))) || compOut[i] || {};
      filledRows.push(Object.assign({}, base, filled, { drug: compNames[key] || base.drug, isTarget: false }));
    });
    const part3BMerged = Object.assign({}, part3B, { competitorLandscape: Object.assign({}, part3B.competitorLandscape || {}, { competitors: filledRows }) });
    // the target row also carries efficacy / safety from the target's own label
    onLog('競品核實完成！接著建構第 6–9 頁（臨床管線、市場規模、風險與策略）...', 'ok');

    const trialIds = trials.map((t) => `${t.nctId}（${t.phase}｜${t.status}｜N=${t.enrollment}）`).join('\n') || '（無）';
    const pubIds = publications.map((p) => `PMID ${p.pmid}｜${p.journal} ${p.year}｜${p.title}`).join('\n') || '（無）';
    const part3C = await jsonStep(
      '第 6–9 頁',
      `${head}\n可選擇的臨床試驗（只能從這裡挑）：\n${trialIds}\n可選擇的文獻（只能從這裡挑）：\n${pubIds}\n\n請輸出「第 6–9 頁」JSON。市場規模只提供年藥費與每年滲透率假設，人數與金額由程式計算；若無法合理推估，yearlyInputs 請回傳 []。\n${buildSchema(['clinicalPipeline', 'marketSizing', 'strategyAndRisks'])}`
    );

    // the target row's efficacy/safety: ask once from target evidence
    const targetRowRes = await jsonStep(
      '目標藥療效與安全性',
      `${head}\n請只根據目標藥的證據，填寫目標藥的療效、安全性。\n輸出格式：\n{\n  "targetRow": { "efficacy": [ { "metric": "指標名", "value": "數值字串", "comparator": "對照組數值或 null（若非 null，quote 必須是同一段原文，且逐字同時包含 value 與 comparator）", "trial": "試驗縮寫或 null", "sourceId": "證據編號", "quote": "原文片段" } ], "safety": { "value": "主要不良反應與加框警語摘要或 null", "sourceId": "證據編號或 null", "quote": "原文片段或 null" } }\n}`
    );
    if (filledRows[0] && targetRowRes && targetRowRes.targetRow) Object.assign(filledRows[0], targetRowRes.targetRow, { isTarget: true, drug: drugName });

    const raw = Object.assign({}, part3A, part3BMerged, part3C);
    const deck = window.DeckValidator.compose(raw, evidence, ctx);

    // sources appendix
    const combinedSources = [
      ...(openFdaLabel ? [{ type: 'openFDA / DailyMed', title: `FDA 官方仿單：${openFdaLabel.brandName || openFdaLabel.genericName}（${openFdaLabel.manufacturer}）`, url: openFdaLabel.url }] : []),
      ...Object.keys(labelsPresent).map((k) => ({ type: 'openFDA / DailyMed（競品）', title: `${labelsPresent[k].brandName || labelsPresent[k].genericName}（${labelsPresent[k].manufacturer}）`, url: labelsPresent[k].url })),
      ...(twGovData?.filesUsed || []),
      ...(nhiTarget && nhiTarget.matchedCount > 0 ? (nhiTarget.filesUsed || []).map((desc) => ({ type: 'NHIA Open Data CSV', title: `健保署開放資料實測：${desc}`, url: 'https://info.nhi.gov.tw/IODE0000/IODE0100S01.aspx' })) : []),
      ...processedPdfs.map((p) => ({ type: 'Uploaded HTA PDF', title: `使用者上傳 HTA 報告：${p.name}`, url: '' })),
      ...deck.clinicalPipeline.trials.slice(0, 3).map((t) => ({ type: 'ClinicalTrials.gov', title: `${t.nctId}: ${t.title}`, url: t.url })),
      ...deck.clinicalPipeline.publications.slice(0, 3).map((p) => ({ type: 'PubMed', title: `${p.title} (${p.journal} ${p.year}, PMID: ${p.pmid})`, url: p.url })),
      ...groundedSources.slice(0, 6).map((s) => ({ type: 'Google Search（延伸閱讀，非數字來源）', title: s.title, url: s.url }))
    ];
    deck.sources = dedupeSources(combinedSources).slice(0, 18);
    deck.evidenceIndex = evidence.map((e) => ({ id: e.id, type: e.type, title: e.title, url: e.url }));
    deck.meta.generatedAt = new Date().toISOString().slice(0, 10);

    const st = deck.validationReport.stats;
    onLog(`驗證完成：檢查 ${st.checked} 項，通過 ${st.kept}，替換為「查無資料」${st.replaced}，刪除無來源句子 ${st.removed}。`, 'ok');
    onLog('9 頁簡報結構與量化模型建構完成！', 'ok');
    onStep('synthesis', 'done');
    onStep('render', 'active');
    onLog('正在渲染互動簡報並初始化 PowerPoint (.pptx) 匯出器...', 'ok');
    onStep('render', 'done');
    return deck;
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
      jsonMode: jsonMode && (provider === 'groq' || provider === 'local'),
      provider,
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
   * Surgical Deck Revision (v18)
   * - Only the user's own messages can become evidence (USER-n); AI-advisor replies never count.
   * - Numeric changes go through `inputs` and are recomputed by code (funnel, forecast, Slide 1 KPIs).
   * - Free-text patches are re-validated by the same guardrails as the original run.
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
    const userMsgs = chatHistory.filter((m) => m.role === 'user').map((m) => String(m.content));
    const transcript = chatHistory
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .slice(-10)
      .map((m, i) => `${m.role === 'user' ? '使用者' : 'AI 顧問（僅供參考，不是證據）'}：${m.content}`)
      .join('\n\n');

    if (!transcript.trim() || userMsgs.length === 0) {
      throw new Error('請先在對話框中與 AI 討論想要修正的內容，再點擊修正簡報。');
    }

    const audit = deck._audit || { inputs: { patientFunnel: {}, marketSizing: {} }, flags: {}, evidence: [], twEpi: null };
    const baseEvidence = (audit.evidence || []).filter((e) => !/^USER-/.test(e.id));
    const userEvidence = userMsgs.map((m, i) => ({ id: `USER-${i + 1}`, type: '使用者提供', drugScope: 'all', title: `使用者對話提供：${m.slice(0, 40)}`, url: '', text: m }));
    const evidence = baseEvidence.concat(userEvidence);
    const ctx = Object.assign({ hasNhiCsvMatch: false, hasTfdaCsvMatch: false, hasPatentCsvMatch: false, hasUploadedPdf: false }, audit.flags || {}, {
      userMessages: userMsgs,
      twGovData: audit.twEpi ? { govEpi: audit.twEpi } : null
    });

    const systemInstruction = `你是 PharmaHTA AI 的簡報修訂引擎。
請只依據「使用者本人」在對話中提供的內容更新簡報；「AI 顧問」說過的數字不是證據，不可採用。
嚴格只輸出合法 JSON：
{
  "changeSummary": "繁體中文說明修改了哪幾頁與哪些內容（2-3 句）",
  "updatedSlideIndex": 0,
  "patch": {
    "executiveSummary": { "takeaways": [], "notes": "" },
    "marketAndHta": { "diseaseBurden": [], "notes": "" },
    "treatmentAlgorithm": { "notes": "" },
    "competitorLandscape": { "strategicInsight": "" },
    "clinicalPipeline": { "lcmSummary": "" },
    "strategyAndRisks": { "barriers": [{ "title": "", "detail": "" }], "recommendations": [{ "pillar": "", "action": "" }], "notes": "" },
    "inputs": {
      "patientFunnel": { "baseInput": {}, "steps": [] },
      "marketSizing": { "annualCostInput": { "valueNtd10k": 0, "isAssumption": false }, "yearlyInputs": [ { "year": "", "penetrationPct": 0, "nhiSharePct": 0 } ] }
    }
  }
}
規則：
1. patch 只放有變動的欄位；沒有變動的鍵請完全省略。
2. 數值（人數、金額、藥價、比率）只能改在 patch.inputs，由程式重新計算；不要直接寫人數或億元金額。
3. 使用者給的數字請照原樣採用，並在含數字的句子末尾標註 [USER-n]（n 為該數字出現在第幾則使用者訊息）。
4. 不得新增使用者沒有提供、且證據中沒有的數字、試驗名稱、健保或 HTA 結論。`;

    const userPrompt = `=== 目前簡報（節錄，目前檢視 Slide ${currentSlideIndex + 1}）===
${buildCompactDeckContext(deck, currentSlideIndex)}

=== 目前的計算輸入（程式據此重算；要改數字請改這裡）===
${JSON.stringify(audit.inputs || {}).slice(0, 2500)}

=== 對話紀錄（共 ${userMsgs.length} 則使用者訊息，依序為 USER-1…USER-${userMsgs.length}）===
${transcript}

請輸出 JSON 修訂結果：`;

    const res = await callProviderLlm({ provider, localBaseUrl, apiKey, model, systemInstruction, userPrompt, jsonMode: true });
    const parsed = safeParseJson(res.text);
    const patch = parsed.patch && typeof parsed.patch === 'object' ? parsed.patch : {};

    const allow = {
      executiveSummary: ['takeaways', 'notes'],
      marketAndHta: ['diseaseBurden', 'notes'],
      treatmentAlgorithm: ['notes'],
      competitorLandscape: ['strategicInsight'],
      clinicalPipeline: ['lcmSummary'],
      strategyAndRisks: ['barriers', 'recommendations', 'notes']
    };
    const revisedDeck = JSON.parse(JSON.stringify(deck));
    const appliedKeys = [];
    Object.keys(allow).forEach((sec) => {
      const p = patch[sec];
      if (!p || typeof p !== 'object' || !revisedDeck[sec]) return;
      let hit = false;
      allow[sec].forEach((f) => {
        if (p[f] !== undefined && p[f] !== null) {
          revisedDeck[sec][f] = p[f];
          hit = true;
        }
      });
      if (hit) appliedKeys.push(sec);
    });

    let patchedInputs = null;
    if (patch.inputs && typeof patch.inputs === 'object') {
      const cur = (revisedDeck._audit && revisedDeck._audit.inputs) || { patientFunnel: {}, marketSizing: {} };
      patchedInputs = {
        patientFunnel: Object.assign({}, cur.patientFunnel || {}, patch.inputs.patientFunnel || {}),
        marketSizing: Object.assign({}, cur.marketSizing || {}, patch.inputs.marketSizing || {})
      };
      if (patch.inputs.patientFunnel) appliedKeys.push('patientFunnel');
      if (patch.inputs.marketSizing) appliedKeys.push('marketSizing');
    }

    if (appliedKeys.length === 0) {
      throw new Error('AI 未產生可套用的簡報修訂欄位，請在對話框中更具體描述想修改哪一頁與內容。');
    }

    if (!revisedDeck._audit) revisedDeck._audit = { inputs: { patientFunnel: {}, marketSizing: {} }, flags: {}, evidence: [] };
    revisedDeck._audit.evidence = evidence;
    applyGuardrails(revisedDeck, evidence, ctx, { patchedInputs });

    const updatedSlideIndex =
      typeof parsed.updatedSlideIndex === 'number' && parsed.updatedSlideIndex >= 0 && parsed.updatedSlideIndex <= 8
        ? parsed.updatedSlideIndex
        : Math.max(0, SLIDE_SECTION_KEYS.indexOf(appliedKeys[0]));

    return {
      revisedDeck,
      appliedKeys,
      updatedSlideIndex,
      changeSummary: `${parsed.changeSummary || `已更新章節：${appliedKeys.join(', ')}`}（修訂內容已重新通過來源驗證；數字由程式重算）`
    };
  }

  return { run, listAvailableModels, chatAboutDeck, reviseDeck, applyGuardrails };
})();