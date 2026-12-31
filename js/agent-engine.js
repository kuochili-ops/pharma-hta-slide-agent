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

    const openFdaLabel = await window.ResearchTools.fetchOpenFdaLabel(drugName, onLog);

    const [trials, publications, processedPdfs, rawNhiBenchmark, twGovData] = await Promise.all([
      sourcesConfig.trials
        ? window.ResearchTools.fetchClinicalTrials(drugName, indication, onLog, openFdaLabel?.indications || '')
        : Promise.resolve([]),
      sourcesConfig.pubmed
        ? window.ResearchTools.fetchPubMedArticles(drugName, indication, onLog, openFdaLabel?.indications || '')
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

    // ===== v15: Verified Fact Sheet (deterministic grounding shared by every stage) =====
    const verifiedFactSheet = (() => {
      const L = [];
      if (openFdaLabel) {
        L.push(`【美國 FDA 官方仿單（openFDA，已查核，原廠、劑量、禁忌、樞紐試驗數據必須嚴格以此為準，不可自行替換原廠或修改劑量）】`);
        L.push(`- 原廠／持證商：${openFdaLabel.manufacturer || '（未載明）'}；美國商品名：${openFdaLabel.brandName || ''}；給藥途徑：${openFdaLabel.route || ''}`);
        if (openFdaLabel.indications) L.push(`- 官方適應症：${openFdaLabel.indications}`);
        if (openFdaLabel.dosage) L.push(`- 官方劑量與用法：${openFdaLabel.dosage}`);
        if (openFdaLabel.boxedWarning) L.push(`- 黑框警語：${openFdaLabel.boxedWarning}`);
        if (openFdaLabel.contraindications) L.push(`- 禁忌：${openFdaLabel.contraindications}`);
        if (openFdaLabel.clinicalStudies) L.push(`- 樞紐試驗數據（仿單 Clinical Studies，療效數字必須從此引用，不可自行編造）：${openFdaLabel.clinicalStudies}`);
        if (openFdaLabel.adverseReactions) L.push(`- 不良反應：${openFdaLabel.adverseReactions}`);
      } else {
        L.push('【openFDA 查無美國仿單】原廠、劑量、療效數字若無把握，請標註「待查核」，嚴禁捏造精確數字與虛構試驗名稱。');
      }
      L.push('【台灣官方資料邊界規則】');
      if (nhiCsvFiles.length > 0 && !nhiBenchmark) {
        L.push('- 已查核使用者上傳之健保 CSV：目標藥品健保收載紀錄 = 0 筆（台灣健保尚未收載）。嚴禁捏造健保給付決議、共擬會議同意給付、健保支付價與歷年申報量價表。');
      } else if (nhiCsvFiles.length === 0 && !useSearch) {
        L.push('- 目前無聯網且未上傳台灣健保／TFDA CSV：嚴禁捏造「健保已給付」、TFDA 核准年月、CDE 評估報告的 ICER/BIA 數字、第 7 頁歷年申報量價表；未查核之台灣 HTA、專利 LOE、國際 HTA 結論請明確標註「未查核／模型假設」。');
      }
      L.push('- 台灣健保並無公告固定 ICER 門檻，嚴禁自創「台灣官方 ICER 門檻」；未聯網查核時，NICE／CDA-AMC／PBAC 決策若不確定一律填「待聯網查核」，嚴禁猜測「建議納入」或「拒絕納入」。');
      L.push('- 所有算術（人數×年藥費）請確實驗算；第 1 頁 KPI 必須與第 7 頁預測金額一致。');
      return `\n=== 事實鎖定表（Verified Fact Sheet，違反即視為錯誤）===\n${L.join('\n')}\n`;
    })();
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

請提供詳盡的繁體中文研究彙整報告（包含所有具體數字、年份、臨床試驗名稱如 PFS/OS/ORR/HR、健保藥價或年藥費推估、BIA 5 年數據、病患漏斗各層轉換率、治療路徑、競品清單與優劣勢）。${extractedPdfBlock}${verifiedFactSheet}`;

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
        maxTokens: (provider === 'local' || provider === 'openrouter') ? 8192 : 4096,
        provider,
        extraHeaders,
        onLog
      });
    }

    onLog(
      `HTA 與法規調研完成（取得 ${stage2Res.groundedSources.length} 個 Grounding 來源連結）`,
      'ok'
    );
    onStep('hta', 'done');

    // ---------- STAGE 3: Structured 9-Slide JSON Synthesis (3A + 3B + 3C + Self-Healing Completeness Repair) ----------
    onStep('synthesis', 'active');
    onLog(`建構第 1–3 頁（核心摘要、HTA 評估、病患漏斗）...`);

    const todayStr = new Date().toISOString().slice(0, 10);
    const SECTION_SCHEMAS = {
      meta: `"meta": {
    "drugName": "中英文藥名",
    "genericName": "學名",
    "brandName": "原廠品名",
    "company": "原廠藥商",
    "indication": "主要評估適應症（繁體中文）",
    "moa": "作用機轉",
    "taiwanLaunchStatus": "台灣已上市 或 台灣未上市（採類似品推論）",
    "generatedAt": "${todayStr}",
    "isDemo": false
  }`,
      analogBenchmark: `"analogBenchmark": {
    "isUnlaunchedInTaiwan": false,
    "analogDrug": "若台灣未上市或使用者指定類似品填中英文名，否則填空字串",
    "analogTaiwanStatus": "該類似品在台 TFDA 核准與健保 HTA 給付概況",
    "selectionRationale": "若為未上市新藥必填 2-3 句選擇該類似品之理由與差異化調整係數"
  }`,
      executiveSummary: `"executiveSummary": {
    "kpis": [
      { "label": "指標名稱(<=12字)", "value": "關鍵數字", "note": "簡短說明" },
      { "label": "指標2", "value": "數字2", "note": "說明2" },
      { "label": "指標3", "value": "數字3", "note": "說明3" },
      { "label": "指標4", "value": "數字4", "note": "說明4" }
    ],
    "takeaways": [
      "高階決策洞察 1（35-65字，必填）",
      "高階決策洞察 2（35-65字，必填）",
      "高階決策洞察 3（35-65字，必填）"
    ],
    "notes": "講者備忘稿"
  }`,
      marketAndHta: `"marketAndHta": {
    "diseaseBurden": [
      "台灣流行病學與疾病負擔要點 1",
      "台灣臨床未滿足需求要點 2",
      "台灣治療現況痛點 3"
    ],
    "htaFindings": [
      "CDE HTA 相對療效與比較品重點",
      "經濟評估 ICER 與財務衝擊 BIA 重點",
      "健保署共擬會議決議與 MEA 條件",
      "現行健保給付規定或自費門檻"
    ],
    "intlHta": [
      { "agency": "台灣 NHIA / CDE", "decision": "給付決策", "scope": "給付範圍與 MEA 條件" },
      { "agency": "英國 NICE", "decision": "決策", "scope": "條件摘要" },
      { "agency": "加拿大 CDA-AMC", "decision": "決策", "scope": "條件摘要" },
      { "agency": "澳洲 PBAC", "decision": "決策", "scope": "條件摘要" }
    ],
    "notes": "講者備忘稿"
  }`,
      patientFunnel: `"patientFunnel": {
    "unit": "人 / 年",
    "stages": [
      { "stage": "1. 台灣年度新發或盛行母數", "count": 15000, "pctOfPrev": "100%", "pctOfTop": 100, "assumption": "依據說明" },
      { "stage": "2. 特定分期或次族群人數", "count": 6000, "pctOfPrev": "40%", "pctOfTop": 40, "assumption": "依據說明" },
      { "stage": "3. 生物標記陽性或符合條件人數", "count": 3600, "pctOfPrev": "60%", "pctOfTop": 24, "assumption": "依據說明" },
      { "stage": "4. 實際接受全身性治療人數", "count": 2520, "pctOfPrev": "70%", "pctOfTop": 17, "assumption": "依據說明" },
      { "stage": "5. 目標藥品潛在可治療人數", "count": 1000, "pctOfPrev": "40%", "pctOfTop": 7, "assumption": "依據說明" }
    ],
    "keyAssumptions": ["漏斗假設 1", "漏斗假設 2", "漏斗假設 3"],
    "govEpiAnchor": "國健署癌症登記年報或衛福部就醫人數母數依據",
    "notes": "講者備忘稿"
  }`,
      treatmentAlgorithm: `"treatmentAlgorithm": {
    "guidelineRef": "NCCN 與台灣臨床醫學會治療指引及健保給付規定",
    "columns": [
      {
        "line": "Diagnostic",
        "title": "確診與檢測",
        "highlight": false,
        "regimens": [{ "name": "檢測項目", "detail": "關鍵生物標記或分期", "isTarget": false }],
        "note": "檢測覆蓋率與健保現況"
      },
      {
        "line": "1L",
        "title": "第一線標準治療",
        "highlight": true,
        "regimens": [
          { "name": "目標藥品方案", "detail": "核心療效與定位", "isTarget": true },
          { "name": "主要競品方案", "detail": "對照療效", "isTarget": false }
        ],
        "note": "台灣健保給付與臨床首選地位"
      },
      {
        "line": "2L",
        "title": "第二線治療",
        "highlight": false,
        "regimens": [{ "name": "後線方案", "detail": "惡化後銜接治療", "isTarget": false }],
        "note": "健保轉線規範"
      },
      {
        "line": "3L+ / Adjuvant",
        "title": "早期輔助或後線",
        "highlight": false,
        "regimens": [{ "name": "延伸適應症或後線方案", "detail": "臨床擴展定位", "isTarget": false }],
        "note": "未來給付擴張方向"
      }
    ],
    "notes": "講者備忘稿"
  }`,
      competitorLandscape: `"competitorLandscape": {
    "competitors": [
      { "drug": "目標藥品（第1筆必填）", "company": "原廠", "moa": "機轉", "efficacy": "關鍵 PFS/OS/HR 數據", "safety": "主要不良反應", "nhiStatus": "台灣健保現況", "differentiation": "核心差異優勢", "isTarget": true },
      { "drug": "主要競品 1", "company": "原廠", "moa": "機轉", "efficacy": "療效數據", "safety": "安全性", "nhiStatus": "健保現況", "differentiation": "比較優劣", "isTarget": false },
      { "drug": "主要競品 2", "company": "原廠", "moa": "機轉", "efficacy": "療效數據", "safety": "安全性", "nhiStatus": "健保現況", "differentiation": "比較優劣", "isTarget": false },
      { "drug": "標準或傳統對照藥", "company": "原廠/學名藥", "moa": "機轉", "efficacy": "療效數據", "safety": "安全性", "nhiStatus": "健保現況", "differentiation": "比較定位", "isTarget": false }
    ],
    "strategicInsight": "2 句競爭態勢與差異化勝出關鍵總結（必填）",
    "tfdaLicenseSummary": "TFDA 西藥許可證盤點與同成分學名藥持證狀況",
    "notes": "講者備忘稿"
  }`,
      clinicalPipeline: `"clinicalPipeline": {
    "trials": [
      { "nctId": "NCT編號", "title": "試驗名稱", "phase": "Phase 3", "status": "狀態", "sponsor": "贊助商", "enrollment": "收案數" }
    ],
    "publications": [
      { "pmid": "PMID編號", "title": "論文標題", "journal": "期刊", "year": "年份" }
    ],
    "lcmSummary": "2-3 句生命週期管理（新適應症／早期輔助／劑型延伸）與競品管線威脅總結（必填）",
    "notes": "講者備忘稿"
  }`,
      marketSizing: `"marketSizing": {
    "currency": "NT$ 億元 (TWD 100M)",
    "formula": "Bottom-Up 公式（注意 1 億元 = 10,000 萬元；例：1,000 人 × 年藥費 35 萬元 = 3.5 億元）",
    "assumptions": ["藥價與折讓假設", "平均治療期間 DoT 假設", "5 年市佔與自費滲透假設"],
    "forecast": [
      { "year": "Year 1 (2026)", "patients": 1000, "nhiRevenue": 2.8, "selfPayRevenue": 0.7, "totalRevenue": 3.5 },
      { "year": "Year 2 (2027)", "patients": 1150, "nhiRevenue": 3.2, "selfPayRevenue": 0.8, "totalRevenue": 4.0 },
      { "year": "Year 3 (2028)", "patients": 1300, "nhiRevenue": 3.6, "selfPayRevenue": 0.9, "totalRevenue": 4.5 },
      { "year": "Year 4 (2029)", "patients": 1450, "nhiRevenue": 4.0, "selfPayRevenue": 1.0, "totalRevenue": 5.0 },
      { "year": "Year 5 (2030)", "patients": 1600, "nhiRevenue": 4.4, "selfPayRevenue": 1.1, "totalRevenue": 5.5 }
    ],
    "biaComparison": "對照 CDE HTA 財務衝擊分析 BIA 與健保申報金額之合理性驗證（必填）",
    "nhiClaimsBenchmark": {
      "dataSource": "AI 依健保公開給付價與申報趨勢推估",
      "priceHistory": [
        { "code": "健保代碼或規格", "spec": "規格", "startPrice": 5000, "latestPrice": 4200, "changePct": "-16.0%", "period": "2021-2025" }
      ],
      "yearlyClaims": [
        { "year": "2022", "volume": 80000, "avgPrice": 4500, "grossRevenueTwd100M": 3.6 },
        { "year": "2023", "volume": 90000, "avgPrice": 4300, "grossRevenueTwd100M": 3.87 },
        { "year": "2024", "volume": 100000, "avgPrice": 4200, "grossRevenueTwd100M": 4.2 }
      ],
      "triangulationNote": "Top-Down 健保申報值 vs. Bottom-Up 預估 vs. MEA 折讓差異說明"
    },
    "notes": "講者備忘稿"
  }`,
      strategyAndRisks: `"strategyAndRisks": {
    "barriers": [
      { "title": "給付與核價障礙 1", "detail": "具體健保財務衝擊、MEA 或事前審查挑戰說明" },
      { "title": "臨床與競品風險 2", "detail": "同類競品壓力、安全性監測或處方習慣挑戰" },
      { "title": "專利與市場風險 3", "detail": "藥價調整、LOE 或學名藥威脅" }
    ],
    "recommendations": [
      { "pillar": "Market Access（健保准入）", "action": "具體 MEA／價量協議、適應症擴充或次族群精準給付策略" },
      { "pillar": "Medical & Diagnostics（醫學與檢測）", "action": "臨床指引推廣、真實世界數據 RWE 與生物標記檢測覆蓋方案" },
      { "pillar": "Commercial & LCM（商業與生命週期）", "action": "專科醫院覆蓋、早期線別卡位與防禦學名藥策略" }
    ],
    "patentLinkageLoe": "TFDA 西藥專利連結 LOE 到期年份與學名藥／生物相似藥 P4 挑戰評估",
    "notes": "講者備忘稿"
  }`,
      sources: `"sources": [
    { "type": "NHIA / CDE HTA", "title": "來源標題", "url": "https://..." }
  ]`
    };

    const buildSchema = (keys) => `{\n  ${keys.map((k) => SECTION_SCHEMAS[k]).join(',\n  ')}\n}`;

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

    const stage3System = '你是一位頂尖醫藥商業策略顧問與資料結構化專家。你必須只輸出嚴格合法的單一 JSON 物件，完全遵守指定的英文鍵名（camelCase），所有陣列與文字欄位都必須完整填寫真實且有深度的繁體中文分析，嚴禁留空陣列或省略任何指定頂層欄位。數值與單位（1 億元 = 10,000 萬元）務必正確。';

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
        jsonMode: provider === 'groq' || provider === 'local',
        maxTokens: (provider === 'local' || provider === 'openrouter') ? 8192 : 4096,
        provider,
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

    // 3A: Slides 1-3 (meta, analogBenchmark, executiveSummary, marketAndHta, patientFunnel)
    const prompt3A = `請根據以下台灣 HTA 與市場調研資料，為「${drugName}」嚴格輸出「第 1–3 頁」之完整合法 JSON（繁體中文，保留醫學英文縮寫如 PFS, OS, HR, MEA, BIA, ICER）。
注意：executiveSummary.takeaways 必填 3-4 點、marketAndHta 的 diseaseBurden / htaFindings / intlHta 全部必填、patientFunnel.stages 必填 5 層遞減人數，嚴禁留空！
${twGovBlockA}${verifiedFactSheet}
=== 調研報告 ===
${compactResearch}

=== 必須輸出的 JSON 結構（請嚴格使用以下鍵名，不可省略任何區塊）===
${buildSchema(['meta', 'analogBenchmark', 'executiveSummary', 'marketAndHta', 'patientFunnel'])}`;

    const res3A = await runJsonCall(prompt3A);
    const part3A = safeParseJson(res3A.text);
    if (openFdaLabel?.manufacturer) {
      part3A.meta = part3A.meta || {};
      part3A.meta.company = openFdaLabel.manufacturer;
    }

    onLog(`第 1–3 頁完成！接著建構第 4–5 頁（臨床治療路徑、競品與健保對照矩陣）...`, 'ok');

    // 3B: Slides 4-5 (treatmentAlgorithm, competitorLandscape)
    const resolvedDrug = part3A?.meta?.drugName || drugName;
    const resolvedInd = part3A?.meta?.indication || indication || '主要適應症';
    const lockFunnelLast = (part3A?.patientFunnel?.stages || []).slice(-1)[0];
    const consistencyLock = `\n=== 跨頁一致性鎖定（第 1–3 頁已確定，第 4–9 頁不得自相矛盾）===\n- 藥品：${resolvedDrug}；原廠：${part3A?.meta?.company || '（未確認）'}；適應症：${resolvedInd}\n- 台灣上市／給付狀態（第 2 頁）：${part3A?.meta?.taiwanLaunchStatus || '（未確認）'}；${part3A?.marketAndHta?.intlHta?.[0]?.decision || ''}\n- 病患漏斗最終目標人數：${lockFunnelLast ? lockFunnelLast.count + ' 人' : '（未確認）'}；第 7 頁 Year 1 病患數與年藥費必須與第 1 頁 KPI 一致\n`;
    const prompt3B = `請為藥品「${resolvedDrug}」（適應症：${resolvedInd}）嚴格輸出「第 4–5 頁」之完整合法 JSON。
注意：treatmentAlgorithm.columns 必須剛好 4 欄（Diagnostic / 1L / 2L / 3L+），competitorLandscape.competitors 必須剛好 4 筆（第 1 筆為目標藥品 isTarget:true，其餘 3 筆為台灣臨床主要競品）且 strategicInsight 必填！
${twGovBlockA}${verifiedFactSheet}${consistencyLock}
=== 調研摘要 ===
${compactResearch.slice(0, 2000)}

=== 必須輸出的 JSON 結構（請嚴格使用以下鍵名，不可省略任何區塊）===
${buildSchema(['treatmentAlgorithm', 'competitorLandscape'])}`;

    const res3B = await runJsonCall(prompt3B);
    const part3B = safeParseJson(res3B.text);

    onLog(`第 4–5 頁完成！接著建構第 6–9 頁（臨床管線、5 年市場規模預測、給付障礙與准入策略）...`, 'ok');

    const normalizedPreC = normalizeDeckData({ ...part3A, ...part3B });
    const funnelStages = normalizedPreC.patientFunnel?.stages || [];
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
      normalizedPreC.analogBenchmark?.isUnlaunchedInTaiwan && normalizedPreC.analogBenchmark?.analogDrug
        ? `【台灣未上市新藥 — Analog 市場推論基準】標竿類似品：${normalizedPreC.analogBenchmark.analogDrug}（${normalizedPreC.analogBenchmark.analogTaiwanStatus || ''}）。選定與調整理由：${normalizedPreC.analogBenchmark.selectionRationale || ''}。請以該類似品的台灣健保藥價／滲透率為錨點，結合目標新藥差異化係數推估 5 年台灣市場規模，並在 biaComparison 與 assumptions 中明確說明！`
        : '';

    // 3C: Slides 6-9 (clinicalPipeline, marketSizing, strategyAndRisks, sources)
    const prompt3C = `請為藥品「${resolvedDrug}」（適應症：${resolvedInd}）嚴格輸出「第 6–9 頁」之完整合法 JSON。
務必確認數學單位正確：1 新台幣億元 = 100,000,000 元 = 10,000 萬元（例：1,000 人 × 年藥費 35 萬元 = 3.5 億元）。
注意：marketSizing.forecast 必須剛好 5 年、strategyAndRisks.barriers 必須剛好 3 筆、strategyAndRisks.recommendations 必須剛好 3 筆，嚴禁省略 strategyAndRisks！
${targetPatientsHint}
${analogHintB}
${nhiCsvBlock}${patentBlockB}${verifiedFactSheet}${consistencyLock}
=== 調研摘要 ===
${compactResearch.slice(0, 1600)}

=== 即時 ClinicalTrials.gov 查詢結果 ===
${compactTrials}

=== 即時 PubMed 文獻查詢結果 ===
${compactPubs}

=== 必須輸出的 JSON 結構（請嚴格使用以下鍵名，不可省略任何區塊）===
${buildSchema(['clinicalPipeline', 'marketSizing', 'strategyAndRisks', 'sources'])}`;

    const res3C = await runJsonCall(prompt3C);
    const part3C = safeParseJson(res3C.text);

    let deckData = normalizeDeckData({ ...part3A, ...part3B, ...part3C });

    // Self-Healing Completeness Verification: auto-repair any missing or blank slide sections
    const missingSections = findMissingSections(deckData);
    if (missingSections.length > 0) {
      const slideMap = {
        executiveSummary: '第1頁摘要洞察',
        marketAndHta: '第2頁市場與HTA',
        patientFunnel: '第3頁病患漏斗',
        treatmentAlgorithm: '第4頁治療路徑',
        competitorLandscape: '第5頁競品矩陣',
        clinicalPipeline: '第6頁臨床管線',
        marketSizing: '第7頁市場規模',
        strategyAndRisks: '第8頁風險與策略'
      };
      onLog(
        `偵測到部分頁面內容不齊全（${missingSections.map((k) => slideMap[k] || k).join('、')}），自動啟動補生成修復...`,
        'warn'
      );

      // Repair in small batches of 2 sections per call so free/small models never truncate
      for (let i = 0; i < missingSections.length; i += 2) {
        const batch = missingSections.slice(i, i + 2);
        try {
          const repairPrompt = `請為藥品「${resolvedDrug}」（適應症：${resolvedInd}）補齊以下缺漏的台灣市場與健保 HTA 簡報章節，嚴格輸出合法 JSON（所有陣列與欄位都必須填滿具體、專業的繁體中文內容，絕對不可留空）：

=== 調研參考 ===
${verifiedFactSheet}${compactResearch.slice(0, 1800)}

=== 必須補齊的 JSON 區塊 ===
${buildSchema(batch)}`;
          const repairRes = await runJsonCall(repairPrompt);
          const repairedRaw = safeParseJson(repairRes.text);
          const repairedNorm = normalizeDeckData(repairedRaw);

          for (const key of batch) {
            if (key === 'executiveSummary') {
              if (repairedNorm.executiveSummary.kpis.length > 0 && deckData.executiveSummary.kpis.length === 0) {
                deckData.executiveSummary.kpis = repairedNorm.executiveSummary.kpis;
              }
              if (repairedNorm.executiveSummary.takeaways.length > 0) {
                deckData.executiveSummary.takeaways = repairedNorm.executiveSummary.takeaways;
              }
              if (repairedNorm.executiveSummary.notes && !deckData.executiveSummary.notes) {
                deckData.executiveSummary.notes = repairedNorm.executiveSummary.notes;
              }
            } else if (repairedNorm[key]) {
              deckData[key] = repairedNorm[key];
            }
          }
          onLog(`✅ 已成功補齊：${batch.map((k) => slideMap[k] || k).join('、')}`, 'ok');
        } catch (repairErr) {
          onLog(`補齊 ${batch.join(', ')} 時發生錯誤：${repairErr.message}`, 'warn');
        }
      }
    }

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

    // ===== v15 Deterministic Guardrails (code overrides model hallucinations) =====
    if (!deckData.meta) deckData.meta = {};
    if (!nhiBenchmark) {
      if (!deckData.marketSizing) deckData.marketSizing = {};
      deckData.marketSizing.nhiClaimsBenchmark = null;
    }
    if (openFdaLabel?.manufacturer) {
      deckData.meta.company = openFdaLabel.manufacturer;
      const comps = deckData.competitorLandscape?.competitors || [];
      const tgt = comps.find((c) => c.isTarget) || comps[0];
      if (tgt) tgt.company = openFdaLabel.manufacturer;
    }
    (deckData.marketSizing?.forecast || []).forEach((f) => {
      f.totalRevenue = Number(((Number(f.nhiRevenue) || 0) + (Number(f.selfPayRevenue) || 0)).toFixed(2));
    });
    {
      const st = deckData.patientFunnel?.stages || [];
      const top = Number(st[0]?.count) || 0;
      st.forEach((s, i) => {
        const c = Number(s.count) || 0;
        const prev = i === 0 ? c : Number(st[i - 1].count) || 0;
        s.pctOfTop = top > 0 ? Math.max(0, Math.min(100, Math.round((c / top) * 100))) : 0;
        s.pctOfPrev = i === 0 ? '100%' : `${prev > 0 ? Math.round((c / prev) * 100) : 0}%`;
      });
    }
    // ===== v17: Slide 1 <-> Slide 7 revenue sync + intl HTA tagging =====
    {
      const fc = deckData.marketSizing?.forecast || [];
      const fc5YrSum = Number(fc.reduce((a, f) => a + (Number(f.totalRevenue) || 0), 0).toFixed(2));
      const fcY1 = Number(fc[0]?.totalRevenue || 0);
      (deckData.executiveSummary?.kpis || []).forEach((k) => {
        const lab = k.label || '';
        if (fc5YrSum > 0 && /5\s*年|五年|BIA/i.test(lab)) {
          k.value = `NT$ ${fc5YrSum} 億`;
          if (!/同步驗算/.test(k.note || '')) k.note = `${k.note || ''}（與第 7 頁 5 年預測同步驗算）`;
        } else if (fcY1 > 0 && /年藥費|首年|年市場/.test(lab)) {
          k.value = `NT$ ${fcY1} 億`;
          if (!/同步驗算/.test(k.note || '')) k.note = `${k.note || ''}（與第 7 頁首年預測同步驗算）`;
        }
      });
      (deckData.marketAndHta?.intlHta || []).forEach((row) => {
        const isTw = /台灣|NHIA|CDE/i.test(row.agency || '');
        if (isTw && nhiCsvFiles.length > 0 && !nhiBenchmark) {
          row.decision = '尚未納入健保給付（CSV 實查 0 筆）';
        } else if (!isTw && !useSearch && processedPdfs.length === 0 && !/待查核|待聯網/.test(row.decision || '')) {
          row.decision = `${row.decision || ''}（待聯網查核）`;
        }
      });
    }
    if (!useSearch) {
      const tagTfda = '【待查核・未匯入 TFDA CSV】';
      if (!twGovData?.tfdaLicenses) {
        if (!deckData.competitorLandscape) deckData.competitorLandscape = {};
        const cur = deckData.competitorLandscape.tfdaLicenseSummary || '';
        if (!/未匯入|待查核/.test(cur)) {
          deckData.competitorLandscape.tfdaLicenseSummary = `${tagTfda}模型未聯網，台灣藥證狀態請以 TFDA 資料庫實查為準。${cur}`;
        }
      }
      if (!twGovData?.patentLinkage) {
        if (!deckData.strategyAndRisks) deckData.strategyAndRisks = {};
        const cur = deckData.strategyAndRisks.patentLinkageLoe || '';
        if (!/未匯入|待查核/.test(cur)) {
          deckData.strategyAndRisks.patentLinkageLoe = `【待查核・未匯入專利連結 CSV】LOE 為模型推估，台灣專利連結登載需以 TFDA 實查為準。${cur}`;
        }
      }
      if (!deckData.marketAndHta) deckData.marketAndHta = {};
      const hn = deckData.marketAndHta.notes || '';
      if (!/未聯網查核/.test(hn)) {
        deckData.marketAndHta.notes = `【未聯網查核】國際 HTA、ICER、BIA 為模型推估，請以 CDE／NICE／CDA-AMC 原文複核。${hn}`;
      }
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
      ...(openFdaLabel
        ? [{ type: 'openFDA / DailyMed', title: `FDA 官方仿單：${openFdaLabel.brandName || openFdaLabel.genericName}（${openFdaLabel.manufacturer}）`, url: openFdaLabel.url }]
        : []),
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
