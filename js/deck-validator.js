/**
 * Deck Validator & Deterministic Composer (v18)
 *
 * Principle: numbers may only come from fetched evidence. Missing data is reported as "查無資料" / "未查核".
 * The model supplies raw, source-tagged inputs; this module verifies every number against the cited evidence,
 * computes all arithmetic in code, fills Taiwan reimbursement / TFDA / patent fields deterministically,
 * and produces the final (renderer-compatible) deck plus a validationReport.
 */
window.DeckValidator = (function () {
  const TW_POPULATION = { count: 23400000, year: 2025, source: '內政部戶政司 2025 年人口統計常數（約 2,340 萬人）' };
  const NO_DATA = '查無資料';
  const UNVERIFIED = '未查核';
  const TAG_ASSUMPTION = '模型假設';
  const TAG_USER = '使用者提供';

  const COMMON_ACRONYMS = new Set(
    ('FDA TFDA NHIA NHI CDE HTA BIA ICER MEA PAS RSA PBS NHS NICE PBAC CADTH CDA AMC EMA PMDA NDA BLA ANDA DMF API CSV PDF CTD NCCN KDIGO ESMO ASCO ' +
      'CLL SLL NSCLC SCLC SLE LN FL AML CML DLBCL PTCL MCL MM PFS OS ORR CR CRR PR HR OR CI GFR EGFR UPCR TKI CNI BTK BCL PI3K MMF CYC MPAA BAFF BID QD TID ' +
      'IV SC PO QALY LOE DOT RWE NGS FISH CNS MRI CT AE SAE TEAE GI ALT AST USA UK EU US JP TW NTD TWD USD EUR JPY WHO IWCLL IGHV LDCT SOC BINET RAI KPI ' +
      'PD PK BE BA RLD ATC ICD NT BMI DNA RNA HIV HBV HCV IL TNF VEGF HER2 PD-L1 SGLT2 DPP-4 GLP-1 ARB ACE ER PR LDL HDL MACE CKD ESRD COPD PAH OAB ADHD ' +
      'USPTO TIPO PTE P3 P4 NCE ATMP IND CMC GMP GDUFA AFR TLR TLF ISR DCB IDE CRL BSE CRO').split(/\s+/)
  );

  const OFFICIAL_HTA_URL = /nice\.org\.uk|cda-amc\.ca|pbs\.gov\.au|g-ba\.de/i;
  // benign English words (units / inflections) that need not appear verbatim in the quote
  const BENIGN_WORDS = new Set(('months month weeks week days day years year capsules capsule tablets tablet oral daily twice once versus with from over after prior lines line adult adults patients patient serious fatal events event rate rates median ' +
    'placebo treatment treated group groups response renal complete overall survival progression free disease risk warning boxed infections infection malignancies malignancy').split(/\s+/));

  const SOURCE_TAG_RE = /\[([A-Z][A-Z0-9]*(?:-[A-Za-z0-9]+)*)\]/g;

  const EXEMPT = [
    /\b[1-4]L\+?/gi,
    /phase\s*[1-4](?:\s*\/\s*[1-4])?/gi,
    /(?:stage|class|grade|type)\s*[ivx\d]+(?:\s*[–-]\s*[ivx\d]+)?/gi,
    /\b\d+[pq]\d*(?:\.\d+)?\b/gi,
    /(?:kdigo|nccn|esmo|asco|iwcll|nice)\s*v?\d{2,4}(?:[./]\d+)?/gi,
    /\bTA\d{3,4}\b/g,
    /505\(b\)\(2\)/g,
    /icd-?10/gi,
    /year\s*\d/gi,
    /第\s*[0-9一二三四五六七八九十]+\s*(?:頁|線|層|類|期|年|點)/g,
    /\b[A-Z]{2,}-?\d+[A-Z0-9-]*\b/g,
    /\b\d+(?:st|nd|rd|th)\b/gi,
    /^\s*\d{1,2}(?:[、)）]|\.(?!\d))\s*/g
  ];

  const DOMAIN_RULES = [
    {
      key: 'nhi',
      flag: 'hasNhiCsvMatch',
      label: '健保詞',
      re: /同意給付|已納入健保|健保已給付|健保已收載|健保支付價|給付規定\s*\d+\.\d+|歷年申報量|共擬.{0,8}給付|納入健保給付/
    },
    {
      key: 'tfda',
      flag: 'hasTfdaCsvMatch',
      label: 'TFDA 詞',
      re: /TFDA\s*(?:已|於[^，。；]{0,10})?核准|已獲\s*TFDA|TFDA\s*許可證|西藥許可證[^，。；]{0,10}核准|於\s*20\d{2}\s*年[^，。；]{0,6}月[^，。；]{0,4}核准上市/
    },
    {
      key: 'patent',
      flag: 'hasPatentCsvMatch',
      label: '專利連結詞',
      re: /專利連結[^，。；]{0,16}(?:20\d{2}|到期|登載)|LOE\s*(?:預計|為|於|約)?\s*20\d{2}|P4\s*挑戰/
    },
    {
      key: 'intlhta',
      flag: 'hasUploadedPdf',
      label: '國外 HTA 結論詞',
      official: true,
      re: /(?:NICE|CADTH|CDA-AMC|PBAC|G-BA)[^，。；]{0,18}(?:建議給付|不建議給付|建議納入|拒絕納入|核准給付|終止評估|未證實|額外效益)/i
    },
    {
      key: 'cde',
      flag: 'hasUploadedPdf',
      label: 'CDE／HTA 詞',
      re: /CDE\s*(?:HTA|評估|報告|推估|審查)|共擬會議|ICER\s*(?:約|為|推估|高於)?\s*(?:NT|\d)|接受門檻|願付閾值|BIA\s*(?:顯示|推估|衝擊)/
    }
  ];

  // ---------- helpers ----------
  function normText(s) {
    let t = String(s == null ? '' : s).toLowerCase().replace(/[\u3000\s]+/g, ' ');
    t = t.replace(/(\d),(\d{3})/g, '$1$2').replace(/(\d),(\d{3})/g, '$1$2');
    return t.trim();
  }

  function numInText(tok, hay) {
    const esc = String(tok).replace(/\./g, '\\.');
    return new RegExp('(?<![\\d.])' + esc + '(?!\\d|\\.\\d)').test(hay);
  }

  function materialNumbers(sentence) {
    let s = String(sentence || '');
    s = s.replace(SOURCE_TAG_RE, ' ');
    s = s.replace(/NCT\d{6,}/gi, ' ').replace(/PMID[:：]?\s*\d+/gi, ' ');
    EXEMPT.forEach((re) => {
      s = s.replace(re, ' ');
    });
    s = s.replace(/(\d),(\d{3})/g, '$1$2').replace(/(\d),(\d{3})/g, '$1$2');
    const out = [];
    const re = /\d+(?:\.\d+)?/g;
    let m;
    while ((m = re.exec(s))) {
      const tok = m[0];
      const next = s.slice(m.index + tok.length, m.index + tok.length + 3);
      const material = tok.includes('.') || tok.length >= 2 || /^\s*(%|％|億|萬|人|mg|個月|月|例|倍|週|天|年)/i.test(next);
      if (material) out.push(tok);
    }
    return out;
  }

  function splitSentences(text) {
    return String(text == null ? '' : text)
      .split(/(?<=[。；;！？!?])|\n+/)
      .map((x) => x.trim())
      .filter(Boolean);
  }

  function citedIds(sentence) {
    const ids = [];
    let m;
    const re = new RegExp(SOURCE_TAG_RE.source, 'g');
    while ((m = re.exec(sentence))) ids.push(m[1]);
    return ids;
  }

  function acronymsOf(s) {
    const t = String(s || '').replace(SOURCE_TAG_RE, ' ').replace(/NCT\d+/g, ' ');
    const up = (t.match(/\b[A-Z][A-Z0-9]{2,}(?:-[A-Z0-9]+)*\b/g) || []).filter((a) => !COMMON_ACRONYMS.has(a) && !/^[A-Z]{2,}-?\d/.test(a));
    // mixed-case biological tokens such as mTOR / nAChR (but eGFR etc. stay exempt through COMMON_ACRONYMS)
    const mixed = (t.match(/\b[a-z][A-Z]{2,}[A-Za-z0-9]*\b/g) || []).filter((a) => !COMMON_ACRONYMS.has(a.toUpperCase()));
    return up.concat(mixed);
  }

  function makeCtx(evidence) {
    const byId = {};
    evidence.forEach((e) => {
      byId[e.id] = Object.assign({ _norm: null }, e);
    });
    return byId;
  }

  function evNorm(e) {
    if (e._norm == null) e._norm = normText(e.text);
    return e._norm;
  }

  function scopeOk(e, scopes) {
    if (!scopes) return true;
    return e.drugScope === 'all' || scopes.includes(e.drugScope);
  }

  function scopeHay(byId, scopes) {
    return Object.values(byId)
      .filter((e) => scopeOk(e, scopes))
      .map(evNorm)
      .join(' \n ');
  }

  function Report() {
    const items = [];
    const stats = { checked: 0, kept: 0, replaced: 0, removed: 0, assumptions: 0 };
    return {
      items,
      stats,
      add(path, reason, detail) {
        items.push({ path, reason, detail: String(detail == null ? '' : detail).slice(0, 140) });
      }
    };
  }

  // ---------- sourced field {value, sourceId, quote} ----------
  function checkField(path, f, byId, scopes, rep) {
    rep.stats.checked++;
    if (f == null) return null;
    if (typeof f === 'string') f = { value: f };
    const val = f.value;
    if (val == null || String(val).trim() === '' || String(val).trim() === NO_DATA || String(val).trim() === 'null') return null;
    const e = byId[f.sourceId];
    if (!e || !scopeOk(e, scopes)) {
      rep.stats.replaced++;
      rep.add(path, e ? 'source_out_of_scope' : 'unknown_sourceId', `${f.sourceId} → ${val}`);
      return null;
    }
    const q = normText(f.quote);
    if (q.length < 4 || !evNorm(e).includes(q)) {
      rep.stats.replaced++;
      rep.add(path, 'quote_not_in_source', `${f.sourceId}: ${String(f.quote).slice(0, 60)}`);
      return null;
    }
    const nums = (String(val).replace(SOURCE_TAG_RE, ' ').match(/\d+(?:[.,]\d+)*/g) || []).map((x) => x.replace(/,/g, ''));
    const badNum = nums.filter((n) => !numInText(n, q));
    if (badNum.length) {
      rep.stats.replaced++;
      rep.add(path, 'number_not_in_quote', `${badNum.join(',')} ∉ quote`);
      return null;
    }
    const ascii = (String(val).match(/[A-Za-z][A-Za-z-]{3,}/g) || []).map((x) => x.toLowerCase());
    const badWord = ascii.filter((w) => !BENIGN_WORDS.has(w) && !evNorm(e).includes(w));
    if (badWord.length) {
      rep.stats.replaced++;
      rep.add(path, 'name_not_in_source', badWord.join(','));
      return null;
    }
    rep.stats.kept++;
    return { value: String(val), sourceId: f.sourceId, quote: f.quote, origin: String(f.sourceId).startsWith('USER-') ? TAG_USER : '官方實證' };
  }

  // ---------- free-text sweep ----------
  function sweepText(path, text, o) {
    const { byId, scopes, ctx, rep } = o;
    const hay = scopeHay(byId, scopes);
    const kept = [];
    const sentences = splitSentences(text);
    sentences.forEach((raw) => {
      rep.stats.checked++;
      let sent = raw;
      const ids = citedIds(sent);
      const validIds = ids.filter((id) => byId[id] && scopeOk(byId[id], scopes));
      const usesUser = validIds.some((id) => id.startsWith('USER-'));

      // unknown tags are removed from the visible text
      ids.forEach((id) => {
        if (!byId[id]) sent = sent.replace(`[${id}]`, '');
      });

      // 1) prohibited claims, four independent switches
      for (const rule of DOMAIN_RULES) {
        const officialCited = rule.official && validIds.some((id) => OFFICIAL_HTA_URL.test(byId[id].url || ''));
        if (rule.re.test(sent) && !ctx[rule.flag] && !usesUser && !officialCited) {
          rep.stats.removed++;
          rep.add(path, `prohibited_${rule.key}_claim`, `${rule.label}: ${sent.slice(0, 80)}`);
          return;
        }
      }
      // 2) NCT ids must exist in evidence
      const ncts = sent.match(/NCT\d{6,}/gi) || [];
      if (ncts.some((n) => !byId[`CT-${n.toUpperCase()}`])) {
        rep.stats.removed++;
        rep.add(path, 'unknown_trial_id', sent.slice(0, 80));
        return;
      }
      // 3) trial acronyms must appear in this drug's own evidence
      const bad = acronymsOf(sent).filter((a) => !hay.includes(a.toLowerCase()));
      if (bad.length) {
        rep.stats.removed++;
        rep.add(path, 'acronym_not_in_drug_evidence', `${bad.join(',')} :: ${sent.slice(0, 60)}`);
        return;
      }
      // 4) every material number must be inside the evidence it cites
      const nums = materialNumbers(sent);
      if (nums.length) {
        if (validIds.length === 0) {
          rep.stats.removed++;
          rep.add(path, 'number_without_valid_source_tag', sent.slice(0, 80));
          return;
        }
        const citedHay = validIds.map((id) => evNorm(byId[id])).join(' \n ');
        const missing = nums.filter((n) => !numInText(n, citedHay));
        if (missing.length) {
          rep.stats.removed++;
          rep.add(path, 'number_not_in_cited_source', `${missing.join(',')} :: ${sent.slice(0, 60)}`);
          return;
        }
      }
      rep.stats.kept++;
      kept.push(sent);
    });
    return kept.join('');
  }

  // names such as regimen labels / drug names: numbers must exist somewhere in the drug's own evidence
  function checkNameNumbers(path, name, o) {
    const nums = materialNumbers(name);
    if (!nums.length) return true;
    const hay = scopeHay(o.byId, o.scopes);
    const missing = nums.filter((n) => !numInText(n, hay));
    if (missing.length) {
      o.rep.stats.removed++;
      o.rep.add(path, 'name_number_not_in_evidence', `${missing.join(',')} :: ${name}`);
      return false;
    }
    return true;
  }

  function cleanList(path, arr, o, max) {
    const out = [];
    (Array.isArray(arr) ? arr : []).slice(0, max || 6).forEach((t, i) => {
      const c = sweepText(`${path}[${i}]`, typeof t === 'string' ? t : t && (t.detail || t.text || t.title || ''), o);
      if (c) out.push(c);
    });
    return out;
  }

  // ---------- deterministic Taiwan facts ----------
  function nhiStatusOf(bench, uploaded) {
    if (bench && bench.matchedCount > 0) {
      const p = (bench.priceHistory || [])[0];
      return `健保 CSV 已收載（匹配 ${bench.matchedCodeCount || bench.matchedCount} 個代碼${p ? `；${p.spec} 現行支付價 NT$ ${p.latestPrice}` : ''}）[NHI-CSV]`;
    }
    if (bench && bench.checked) return '健保 CSV 實查 0 筆（尚未收載）';
    return `${UNVERIFIED}（未匯入健保 CSV）`;
  }

  // ---------- funnel & forecast ----------
  function computeFunnel(pf, ctx, byId, rep) {
    const fail = { stages: [], finalExact: 0, anyAssumption: true, note: '' };
    if (!pf) return fail;
    let base = null;
    const epi = ctx.twGovData && ctx.twGovData.govEpi;
    if (epi && epi.totalPatients > 0) {
      base = { exact: epi.totalPatients, label: `${epi.diseaseLabel}（${epi.latestYear}）`, isAssumption: false, tag: '[TW-EPI]', note: epi.summary };
    } else if (pf.baseInput && pf.baseInput.value != null && Number.isFinite(Number(pf.baseInput.value))) {
      const bi = pf.baseInput;
      let isAssumption = !!bi.isAssumption;
      let tag = '';
      if (!isAssumption) {
        const ok = checkField('patientFunnel.baseInput', { value: String(bi.value), sourceId: bi.sourceId, quote: bi.quote }, byId, ['target'], rep);
        if (!ok) {
          isAssumption = true;
          rep.add('patientFunnel.baseInput', 'demoted_to_assumption', `${bi.label || ''} ${bi.value}`);
        } else tag = `[${bi.sourceId}]`;
      }
      const v = Number(bi.value);
      let exact = null;
      let note = '';
      if (bi.mode === 'rate_per_100k') {
        const pb = bi.populationBase;
        const pc = pb && Number(pb.count) > 0 ? Number(pb.count) : bi.isSubpopulation ? null : TW_POPULATION.count;
        if (pc == null) {
          rep.add('patientFunnel.baseInput', 'subpopulation_without_population_base', '年齡／族群限定的比率不得直接乘全國人口');
        } else {
          exact = (v / 100000) * pc;
          note = pb && pb.count ? `人口基礎 ${Number(pb.count).toLocaleString('en-US')}（${pb.year || '年份未載'}）` : `人口基礎 ${TW_POPULATION.count.toLocaleString('en-US')}（${TW_POPULATION.year}，${TW_POPULATION.source}）`;
        }
      } else {
        exact = v;
      }
      if (exact != null) base = { exact, label: bi.label || '台灣母數', isAssumption, tag, note };
    }
    if (!base) return fail;

    const stages = [{ stage: `1. ${base.label}`, exactCount: base.exact, isAssumption: base.isAssumption, assumption: `${base.note || ''}${base.isAssumption ? '（' + TAG_ASSUMPTION + '）' : base.tag}` }];
    let prev = base.exact;
    (Array.isArray(pf.steps) ? pf.steps : []).slice(0, 4).forEach((st, i) => {
      let rate = Number(st.ratePct);
      if (!Number.isFinite(rate)) return;
      rate = Math.max(0, Math.min(100, rate));
      let isA = true;
      let tag = '';
      if (st.sourceId && st.quote) {
        const ok = checkField(`patientFunnel.steps[${i}]`, { value: String(rate), sourceId: st.sourceId, quote: st.quote }, byId, ['target'], rep);
        if (ok) {
          isA = false;
          tag = `[${st.sourceId}]`;
        }
      }
      prev = prev * (rate / 100);
      stages.push({
        stage: `${i + 2}. ${st.stage || '次族群'}`,
        exactCount: prev,
        isAssumption: isA,
        ratePct: rate,
        assumption: `${st.assumption ? String(st.assumption).replace(SOURCE_TAG_RE, '') + '；' : ''}比率 ${rate}%${isA ? '（' + TAG_ASSUMPTION + '）' : tag}`
      });
    });
    const top = stages[0].exactCount || 1;
    stages.forEach((s, i) => {
      s.count = Math.round(s.exactCount);
      s.pctOfTop = Math.max(0, Math.min(100, Math.round((s.exactCount / top) * 100)));
      s.pctOfPrev = i === 0 ? '100%' : `${stages[i - 1].exactCount > 0 ? Math.round((s.exactCount / stages[i - 1].exactCount) * 100) : 0}%`;
    });
    return { stages, finalExact: stages[stages.length - 1].exactCount, anyAssumption: stages.some((s) => s.isAssumption), note: base.note };
  }

  function userNumberSet(ctx) {
    const set = new Set();
    (ctx.userMessages || []).forEach((m) => (String(m).replace(/(\d),(\d{3})/g, '$1$2').match(/\d+(?:\.\d+)?/g) || []).forEach((n) => set.add(n)));
    return set;
  }

  function computeForecast(ms, funnel, ctx, byId, rep) {
    const out = { forecast: [], fiveYrExact: 0, costTag: '', costNtd10k: null, costIsAssumption: true, assumptions: [] };
    if (!ms || !funnel.stages.length) return out;
    const ac = ms.annualCostInput || {};
    const cost = Number(ac.valueNtd10k);
    if (!Number.isFinite(cost) || cost <= 0) return out;
    const userNums = userNumberSet(ctx);
    let isA = true;
    let tag = '';
    if (userNums.has(String(cost)) || userNums.has(String(Math.round(cost)))) {
      isA = false;
      tag = `（${TAG_USER}）`;
    } else if (!ac.isAssumption && ac.sourceId && ac.quote) {
      const ok = checkField('marketSizing.annualCostInput', { value: String(cost), sourceId: ac.sourceId, quote: ac.quote }, byId, ['target'], rep);
      if (ok) {
        isA = false;
        tag = `[${ac.sourceId}]`;
      }
    }
    out.costNtd10k = cost;
    out.costIsAssumption = isA;
    out.costTag = isA ? `（${TAG_ASSUMPTION}）` : tag;

    const nhiAllowed = !!ctx.hasNhiCsvMatch;
    (Array.isArray(ms.yearlyInputs) ? ms.yearlyInputs : []).slice(0, 5).forEach((y, i) => {
      let exactPatients;
      if (y.penetrationPct != null && Number.isFinite(Number(y.penetrationPct))) {
        exactPatients = funnel.finalExact * (Math.max(0, Math.min(100, Number(y.penetrationPct))) / 100);
      } else if (y.patients != null && Number.isFinite(Number(y.patients))) {
        exactPatients = Number(y.patients);
        if (exactPatients > funnel.finalExact) {
          rep.stats.replaced++;
          rep.add(`marketSizing.yearlyInputs[${i}].patients`, 'patients_exceed_funnel', `${exactPatients} > 漏斗最終層 ${Math.round(funnel.finalExact)}，已限縮`);
          exactPatients = funnel.finalExact;
        }
      } else return;
      const share = nhiAllowed ? Math.max(0, Math.min(100, Number(y.nhiSharePct) || 0)) : 0;
      const total = (exactPatients * cost) / 10000;
      const nhi = total * (share / 100);
      out.forecast.push({
        year: y.year || `Year ${i + 1}`,
        patients: Math.round(exactPatients),
        nhiRevenue: Number(nhi.toFixed(2)),
        selfPayRevenue: Number((total - nhi).toFixed(2)),
        totalRevenue: Number(total.toFixed(2)),
        _exactTotal: total
      });
      out.fiveYrExact += total;
    });
    return out;
  }

  // ---------- main compose ----------
  /**
   * raw: model output in the v18 schema. ctx: see agent-engine run().
   * Returns the final renderer-compatible deck.
   */
  function compose(raw, evidence, ctx) {
    raw = raw || {};
    const byId = makeCtx(evidence);
    const rep = Report();
    const T = ['target'];
    const o = { byId, scopes: T, ctx, rep };
    const label = ctx.openFdaLabel;
    const meta = raw.meta || {};
    const tfdaStatus = ctx.hasTfdaCsvMatch
      ? `TFDA CSV 實查：有效許可證（${ctx.twGovData.tfdaLicenses.activeLicenseCount} 張）[TW-TFDA]`
      : ctx.tfdaCsvUploaded
      ? 'TFDA CSV 實查 0 筆（台灣尚無有效許可證）'
      : `${UNVERIFIED}（未匯入 TFDA 許可證 CSV）`;

    // ----- meta -----
    const company = label && label.manufacturer ? label.manufacturer : (checkField('meta.company', meta.company, byId, T, rep) || {}).value || NO_DATA;
    const brand = label && label.brandName ? label.brandName : (checkField('meta.brandName', meta.brandName, byId, T, rep) || {}).value || NO_DATA;
    const indicationF = checkField('meta.indication', meta.indication, byId, T, rep);
    const moaF = checkField('meta.moa', meta.moa, byId, T, rep);
    const dosageF = checkField('meta.dosage', meta.dosage, byId, T, rep);
    const deck = {};
    deck.meta = {
      drugName: ctx.drugName,
      genericName: (label && label.genericName) || String(meta.genericName || ctx.drugName),
      brandName: brand,
      company,
      indication: indicationF ? indicationF.value : label && label.indications ? `（FDA 仿單英文摘要）${label.indications.slice(0, 160)}…` : NO_DATA,
      moa: moaF ? moaF.value : NO_DATA,
      dosage: dosageF ? dosageF.value : NO_DATA,
      taiwanLaunchStatus: tfdaStatus,
      generatedAt: new Date().toISOString().slice(0, 10),
      isDemo: false,
      actuallyGrounded: !!ctx.actuallyGrounded,
      noGroundingBanner: !ctx.actuallyGrounded
    };
    const analog = ctx.analogDrug || '';
    deck.analogBenchmark = {
      isUnlaunchedInTaiwan: ctx.tfdaCsvUploaded && !ctx.hasTfdaCsvMatch ? true : false,
      analogDrug: analog,
      analogTaiwanStatus: analog ? `${UNVERIFIED}（Analog 由使用者指定）` : '',
      selectionRationale: analog ? sweepText('analogBenchmark.selectionRationale', (raw.analogBenchmark || {}).selectionRationale, o) : ''
    };

    // ----- Slide 3 funnel (before KPIs) -----
    const funnel = computeFunnel(raw.patientFunnel, ctx, byId, rep);
    if (funnel.anyAssumption) rep.stats.assumptions++;
    const pfRaw = raw.patientFunnel || {};
    deck.patientFunnel = {
      unit: '人 / 年',
      stages: funnel.stages.map((s) => ({ stage: s.stage, count: s.count, pctOfPrev: s.pctOfPrev, pctOfTop: s.pctOfTop, assumption: s.assumption, isAssumption: s.isAssumption })),
      keyAssumptions: cleanList('patientFunnel.keyAssumptions', pfRaw.keyAssumptions, o, 3),
      govEpiAnchor: ctx.twGovData && ctx.twGovData.govEpi ? ctx.twGovData.govEpi.summary : `${UNVERIFIED}：未匯入國健署／衛福部統計 CSV，母數與各層比率為「${TAG_ASSUMPTION}」。`,
      notes: sweepText('patientFunnel.notes', pfRaw.notes, o),
      populationConstant: `${TW_POPULATION.count.toLocaleString('en-US')} 人（${TW_POPULATION.year}；${TW_POPULATION.source}）`,
      _empty: funnel.stages.length === 0
    };

    // ----- Slide 7 forecast -----
    const msRaw = raw.marketSizing || {};
    const fc = computeForecast(msRaw, funnel, ctx, byId, rep);
    const nhiBench = ctx.nhiTarget && ctx.nhiTarget.matchedCount > 0 ? ctx.nhiTarget : ctx.nhiAnalog && ctx.nhiAnalog.matchedCount > 0 ? ctx.nhiAnalog : null;
    const asm = [];
    if (fc.costNtd10k != null) asm.push(`年藥費 NT$ ${fc.costNtd10k} 萬元／人${fc.costTag}`);
    (Array.isArray(msRaw.yearlyInputs) ? msRaw.yearlyInputs : []).slice(0, 1).forEach((y) => {
      if (y.penetrationPct != null) asm.push(`滲透率逐年假設（第 1 年 ${y.penetrationPct}%，${TAG_ASSUMPTION}）`);
    });
    asm.push(ctx.hasNhiCsvMatch ? '健保占比依模型輸入，且受健保 CSV 實查收載限制' : '台灣健保未收載或未查核：保守以健保占比 0%、全數自費計');
    cleanList('marketSizing.assumptions', msRaw.assumptions, o, 2).forEach((a) => asm.push(a));
    deck.marketSizing = {
      currency: 'NT$ 億元 (TWD 100M)',
      formula:
        fc.forecast.length > 0
          ? `最終漏斗 ${Math.round(funnel.finalExact).toLocaleString('en-US')} 人 × 逐年滲透率 × 年藥費 NT$ ${fc.costNtd10k} 萬元${fc.costTag} ÷ 10,000 ＝ NT$ 億元（程式計算，保留完整精度、僅顯示時四捨五入）`
          : '資料不足，無法推估（缺少漏斗母數、年藥費或每年滲透率）',
      assumptions: asm,
      forecast: fc.forecast.map((f) => {
        const c = Object.assign({}, f);
        delete c._exactTotal;
        return c;
      }),
      biaComparison: nhiBench ? nhiBench.triangulationNote : `${UNVERIFIED}：未匯入健保 CSV 或 CDE HTA 報告，無法與 BIA／申報額對照。`,
      nhiClaimsBenchmark: nhiBench,
      notes: sweepText('marketSizing.notes', msRaw.notes, o),
      costIsAssumption: fc.costIsAssumption,
      _empty: fc.forecast.length === 0
    };

    // ----- Slide 4 treatment -----
    const taRaw = raw.treatmentAlgorithm || {};
    deck.treatmentAlgorithm = {
      guidelineRef: sweepText('treatmentAlgorithm.guidelineRef', taRaw.guidelineRef, o) || `${UNVERIFIED}（未取得治療指引原文）`,
      columns: (Array.isArray(taRaw.columns) ? taRaw.columns : []).slice(0, 4).map((c, ci) => {
        const regimens = [];
        (Array.isArray(c.regimens) ? c.regimens : []).slice(0, 4).forEach((r, ri) => {
          const nm = String(r.name || '');
          if (!nm || !checkNameNumbers(`treatmentAlgorithm.columns[${ci}].regimens[${ri}].name`, nm, o)) return;
          regimens.push({ name: nm, detail: sweepText(`treatmentAlgorithm.columns[${ci}].regimens[${ri}].detail`, r.detail, o), isTarget: !!r.isTarget });
        });
        if (regimens.length === 0) regimens.push({ name: NO_DATA, detail: '', isTarget: false });
        return { line: c.line || `Line ${ci + 1}`, title: c.title || '', highlight: !!c.highlight, regimens, note: sweepText(`treatmentAlgorithm.columns[${ci}].note`, c.note, o) };
      }),
      notes: sweepText('treatmentAlgorithm.notes', taRaw.notes, o)
    };

    // ----- Slide 5 competitors -----
    const clRaw = raw.competitorLandscape || {};
    const rows = (Array.isArray(clRaw.competitors) ? clRaw.competitors : []).slice(0, 4);
    const compKeys = Object.keys(ctx.competitorNames || {});
    const competitors = rows.map((r, i) => {
      const scopes = i === 0 ? ['target'] : [compKeys[i - 1] || `comp-${i}`];
      const ro = { byId, scopes, ctx, rep };
      const lab = i === 0 ? label : (ctx.competitorLabels || {})[scopes[0]];
      const path = `competitorLandscape.competitors[${i}]`;
      const drugName = i === 0 ? ctx.drugName : (ctx.competitorNames || {})[scopes[0]] || String(r.drug || '');
      const cf = lab && lab.manufacturer ? lab.manufacturer : (checkField(`${path}.company`, r.company, byId, scopes, rep) || {}).value || NO_DATA;
      const eff = [];
      (Array.isArray(r.efficacy) ? r.efficacy : []).slice(0, 3).forEach((e, ei) => {
        const f = checkField(`${path}.efficacy[${ei}]`, { value: e.value, sourceId: e.sourceId, quote: e.quote }, byId, scopes, rep);
        if (!f) return;
        const hay = scopeHay(byId, scopes);
        const trial = String(e.trial || '').trim();
        if (trial && /[A-Z]{3,}/.test(trial) && !hay.includes(trial.toLowerCase())) {
          rep.stats.removed++;
          rep.add(`${path}.efficacy[${ei}]`, 'trial_not_in_drug_evidence', trial);
          return;
        }
        const comp = e.comparator ? String(e.comparator) : '';
        if (comp && materialNumbers(comp).some((n) => !numInText(n, normText(e.quote)))) {
          rep.stats.removed++;
          rep.add(`${path}.efficacy[${ei}]`, 'comparator_not_in_quote', comp);
          return;
        }
        eff.push(`${e.metric || ''} ${f.value}${comp ? ' vs ' + comp : ''}${trial ? `（${trial}）` : ''} [${f.sourceId}]`.trim());
      });
      const safetyF = checkField(`${path}.safety`, r.safety, byId, scopes, rep);
      let nhiStatus;
      if (i === 0) nhiStatus = nhiStatusOf(ctx.nhiTarget, ctx.nhiCsvUploaded);
      else nhiStatus = nhiStatusOf((ctx.competitorNhi || {})[scopes[0]], ctx.nhiCsvUploaded);
      return {
        drug: drugName || NO_DATA,
        company: cf,
        moa: sweepText(`${path}.moa`, r.moa, ro) || NO_DATA,
        efficacy: eff.length ? eff.join('；') : NO_DATA,
        safety: safetyF ? `${safetyF.value} [${safetyF.sourceId}]` : NO_DATA,
        nhiStatus,
        differentiation: sweepText(`${path}.differentiation`, r.differentiation, ro) || NO_DATA,
        isTarget: i === 0
      };
    });
    if (competitors.length === 0) {
      competitors.push({ drug: ctx.drugName, company, moa: NO_DATA, efficacy: NO_DATA, safety: NO_DATA, nhiStatus: nhiStatusOf(ctx.nhiTarget, ctx.nhiCsvUploaded), differentiation: NO_DATA, isTarget: true });
    }
    deck.competitorLandscape = {
      competitors,
      strategicInsight: sweepText('competitorLandscape.strategicInsight', clRaw.strategicInsight, o) || NO_DATA,
      tfdaLicenseSummary: ctx.hasTfdaCsvMatch ? ctx.twGovData.tfdaLicenses.summary : tfdaStatus,
      notes: sweepText('competitorLandscape.notes', clRaw.notes, o)
    };

    // ----- Slide 6 pipeline (whitelisted from APIs) -----
    const cpRaw = raw.clinicalPipeline || {};
    const wantN = new Set((Array.isArray(cpRaw.selectedNctIds) ? cpRaw.selectedNctIds : []).map((x) => String(x).toUpperCase()));
    const wantP = new Set((Array.isArray(cpRaw.selectedPmids) ? cpRaw.selectedPmids : []).map((x) => String(x).replace(/\D/g, '')).filter(Boolean));
    let trials = (ctx.trials || []).filter((t) => wantN.has(String(t.nctId).toUpperCase()));
    let pubs = (ctx.publications || []).filter((p) => wantP.has(String(p.pmid)));
    if (!trials.length) trials = (ctx.trials || []).slice(0, 3);
    if (!pubs.length) pubs = (ctx.publications || []).slice(0, 3);
    [...wantN].filter((n) => !(ctx.trials || []).some((t) => String(t.nctId).toUpperCase() === n)).forEach((n) => rep.add('clinicalPipeline.selectedNctIds', 'nct_not_in_whitelist', n));
    [...wantP].filter((n) => !(ctx.publications || []).some((p) => String(p.pmid) === n)).forEach((n) => rep.add('clinicalPipeline.selectedPmids', 'pmid_not_in_whitelist', n));
    deck.clinicalPipeline = {
      trials: trials.slice(0, 5),
      publications: pubs.slice(0, 4),
      lcmSummary: sweepText('clinicalPipeline.lcmSummary', cpRaw.lcmSummary, o) || NO_DATA,
      notes: sweepText('clinicalPipeline.notes', cpRaw.notes, o)
    };

    // ----- Slide 8 -----
    const srRaw = raw.strategyAndRisks || {};
    const barriers = (Array.isArray(srRaw.barriers) ? srRaw.barriers : []).slice(0, 3).map((b, i) => ({ title: String(b.title || '').replace(SOURCE_TAG_RE, ''), detail: sweepText(`strategyAndRisks.barriers[${i}].detail`, b.detail, o) || NO_DATA }));
    const recs = (Array.isArray(srRaw.recommendations) ? srRaw.recommendations : []).slice(0, 3).map((b, i) => ({ pillar: String(b.pillar || ''), action: sweepText(`strategyAndRisks.recommendations[${i}].action`, b.action, o) || NO_DATA }));
    deck.strategyAndRisks = {
      barriers: barriers.length ? barriers : [{ title: NO_DATA, detail: '' }],
      recommendations: recs.length ? recs : [{ pillar: NO_DATA, action: '' }],
      patentLinkageLoe: ctx.hasPatentCsvMatch ? ctx.twGovData.patentLinkage.summary : ctx.patentCsvUploaded ? 'TFDA 專利連結 CSV 實查 0 筆' : `${UNVERIFIED}（未匯入專利連結 CSV）`,
      notes: sweepText('strategyAndRisks.notes', srRaw.notes, o)
    };

    // ----- Slide 2 -----
    const mhRaw = raw.marketAndHta || {};
    const htaFindings = [];
    htaFindings.push(
      ctx.hasNhiCsvMatch
        ? `健保署 CSV 實查：已收載，${nhiStatusOf(ctx.nhiTarget, true)}`
        : ctx.nhiCsvUploaded
        ? '健保署 CSV 實查 0 筆：台灣健保尚未收載此成分，無共擬會議／支付價／申報量可引用。'
        : `${UNVERIFIED}：未匯入健保 CSV，台灣健保給付狀態、共擬會議決議、支付價與申報量均無從查核。`
    );
    if (ctx.hasUploadedPdf) cleanList('marketAndHta.pdfHtaFindings', mhRaw.pdfHtaFindings, o, 3).forEach((x) => htaFindings.push(x));
    else htaFindings.push(`${UNVERIFIED}：未上傳 CDE／健保署 HTA 報告 PDF，ICER、BIA 與相對療效評估未查核。`);
    const intl = [
      {
        agency: '台灣 NHIA / CDE',
        decision: ctx.hasNhiCsvMatch ? '健保 CSV 已收載' : ctx.nhiCsvUploaded ? '尚未納入健保給付（CSV 實查 0 筆）' : UNVERIFIED,
        scope: ctx.hasUploadedPdf ? '依上傳之 HTA 報告' : ctx.nhiCsvUploaded ? '以健保署用藥品項／申報量 CSV 實查為準' : '未匯入健保 CSV 與 HTA PDF'
      }
    ];
    const OFFICIAL = OFFICIAL_HTA_URL;
    (Array.isArray(mhRaw.intlHtaFromEvidence) ? mhRaw.intlHtaFromEvidence : []).slice(0, 4).forEach((r, i) => {
      const e = byId[r && r.decision && r.decision.sourceId];
      if (!e || !(OFFICIAL.test(e.url || '') || e.type === 'Uploaded PDF' || String(e.id).startsWith('USER-'))) {
        rep.add(`marketAndHta.intlHta[${i}]`, 'not_official_hta_evidence', `${r && r.agency}`);
        return;
      }
      const d = checkField(`marketAndHta.intlHta[${i}].decision`, r.decision, byId, ['all', 'target'], rep);
      if (d) intl.push({ agency: String(r.agency || ''), decision: `${d.value} [${d.sourceId}]`, scope: sweepText(`marketAndHta.intlHta[${i}].scope`, r.scope, o) || '' });
    });
    if (intl.length === 1) intl.push({ agency: '國外 HTA（NICE / CDA-AMC / PBAC / G-BA）', decision: UNVERIFIED, scope: '未取回國外 HTA 機構原文（無官方文件或上傳 PDF）' });
    deck.marketAndHta = {
      diseaseBurden: cleanList('marketAndHta.diseaseBurden', mhRaw.diseaseBurden, o, 3),
      htaFindings,
      intlHta: intl,
      notes: sweepText('marketAndHta.notes', mhRaw.notes, o)
    };
    if (deck.marketAndHta.diseaseBurden.length === 0) deck.marketAndHta.diseaseBurden = [`${NO_DATA}：未取得台灣流行病學官方統計（可匯入國健署癌登／就醫人數 CSV）`];

    // ----- Slide 1 (all deterministic) -----
    const firstEff = competitors[0] && competitors[0].efficacy && competitors[0].efficacy !== NO_DATA ? competitors[0].efficacy.split('；')[0] : NO_DATA;
    const kpis = [
      { label: '核心臨床療效', value: firstEff.length > 34 ? firstEff.slice(0, 33) + '…' : firstEff, note: firstEff === NO_DATA ? '未取得 FDA 仿單療效數據' : 'FDA 官方仿單數據' },
      funnel.stages.length
        ? { label: '年度目標病患', value: `${Math.round(funnel.finalExact).toLocaleString('en-US')} 人`, note: funnel.anyAssumption ? `漏斗含${TAG_ASSUMPTION}（第 3 頁）` : '依官方統計（第 3 頁）' }
        : { label: '年度目標病患', value: '資料不足', note: '缺少可驗證的母數' },
      fc.forecast.length
        ? { label: '5 年預估市場規模', value: `NT$ ${fc.fiveYrExact.toFixed(2)} 億`, note: `第 7 頁加總；年藥費${fc.costIsAssumption ? TAG_ASSUMPTION : (fc.costTag.replace(/[（）]/g, '') || '有來源')}` }
        : { label: '5 年預估市場規模', value: '資料不足', note: '缺少年藥費或滲透率，無法推估' },
      { label: '台灣健保／藥證', value: ctx.hasNhiCsvMatch ? '已收載' : ctx.nhiCsvUploaded ? '健保 CSV 0 筆' : UNVERIFIED, note: ctx.hasTfdaCsvMatch ? 'TFDA CSV 有有效許可證' : ctx.tfdaCsvUploaded ? 'TFDA CSV 0 筆' : '未匯入 TFDA／健保 CSV' }
    ];
    deck.executiveSummary = {
      kpis,
      takeaways: cleanList('executiveSummary.takeaways', (raw.executiveSummary || {}).takeaways, o, 3),
      notes: sweepText('executiveSummary.notes', (raw.executiveSummary || {}).notes, o)
    };
    if (deck.executiveSummary.takeaways.length === 0) deck.executiveSummary.takeaways = [`${NO_DATA}：可驗證之決策洞察不足，請補充上傳 HTA PDF／健保與 TFDA CSV，或啟用聯網模型後再評估。`];

    deck.sources = [];
    deck.validationReport = { items: rep.items.slice(0, 60), stats: rep.stats, totalItems: rep.items.length };
    deck._audit = {
      twEpi: (ctx.twGovData && ctx.twGovData.govEpi) || null,
      inputs: { patientFunnel: { baseInput: pfRaw.baseInput || null, steps: pfRaw.steps || [] }, marketSizing: { annualCostInput: msRaw.annualCostInput || null, yearlyInputs: msRaw.yearlyInputs || [] } },
      flags: { hasNhiCsvMatch: !!ctx.hasNhiCsvMatch, hasTfdaCsvMatch: !!ctx.hasTfdaCsvMatch, hasPatentCsvMatch: !!ctx.hasPatentCsvMatch, hasUploadedPdf: !!ctx.hasUploadedPdf, nhiCsvUploaded: !!ctx.nhiCsvUploaded },
      evidence: evidence.map((e) => ({ id: e.id, type: e.type, drugScope: e.drugScope, title: e.title, url: e.url, text: e.text.length > 60000 ? e.text.slice(0, 60000) : e.text })),
      funnelFinalExact: funnel.finalExact
    };
    return deck;
  }

  /**
   * Re-validate free-text sections of an existing final deck (used after chat revisions).
   * Numbers must come from evidence; user-provided numbers come in as USER-n evidence.
   */
  function sweepFinal(deck, evidence, ctx) {
    const byId = makeCtx(evidence);
    const rep = Report();
    const o = { byId, scopes: ['target'], ctx, rep };
    const fix = (path, v) => sweepText(path, v, o);
    const sweepArr = (path, arr) => (Array.isArray(arr) ? arr.map((t, i) => fix(`${path}[${i}]`, t)).filter(Boolean) : arr);

    if (deck.executiveSummary) {
      deck.executiveSummary.takeaways = sweepArr('executiveSummary.takeaways', deck.executiveSummary.takeaways);
      deck.executiveSummary.notes = fix('executiveSummary.notes', deck.executiveSummary.notes);
      if (!deck.executiveSummary.takeaways || deck.executiveSummary.takeaways.length === 0) deck.executiveSummary.takeaways = [`${NO_DATA}：修訂內容未通過來源驗證`];
    }
    if (deck.marketAndHta) {
      deck.marketAndHta.diseaseBurden = sweepArr('marketAndHta.diseaseBurden', deck.marketAndHta.diseaseBurden);
      deck.marketAndHta.notes = fix('marketAndHta.notes', deck.marketAndHta.notes);
    }
    if (deck.competitorLandscape) deck.competitorLandscape.strategicInsight = fix('competitorLandscape.strategicInsight', deck.competitorLandscape.strategicInsight) || NO_DATA;
    if (deck.clinicalPipeline) deck.clinicalPipeline.lcmSummary = fix('clinicalPipeline.lcmSummary', deck.clinicalPipeline.lcmSummary) || NO_DATA;
    if (deck.strategyAndRisks) {
      (deck.strategyAndRisks.barriers || []).forEach((b, i) => (b.detail = fix(`strategyAndRisks.barriers[${i}].detail`, b.detail) || NO_DATA));
      (deck.strategyAndRisks.recommendations || []).forEach((b, i) => (b.action = fix(`strategyAndRisks.recommendations[${i}].action`, b.action) || NO_DATA));
    }
    if (deck.treatmentAlgorithm) {
      deck.treatmentAlgorithm.notes = fix('treatmentAlgorithm.notes', deck.treatmentAlgorithm.notes);
      (deck.treatmentAlgorithm.columns || []).forEach((c, ci) => {
        c.note = fix(`treatmentAlgorithm.columns[${ci}].note`, c.note);
        (c.regimens || []).forEach((r, ri) => (r.detail = fix(`treatmentAlgorithm.columns[${ci}].regimens[${ri}].detail`, r.detail)));
      });
    }
    return rep;
  }

  /**
   * Recompute funnel + forecast from (possibly user-edited) inputs, then re-sync Slide 1 KPIs.
   */
  function recompute(deck, inputs, evidence, ctx) {
    const byId = makeCtx(evidence);
    const rep = Report();
    const funnel = computeFunnel(inputs.patientFunnel, ctx, byId, rep);
    const fc = computeForecast(inputs.marketSizing, funnel, ctx, byId, rep);
    if (funnel.stages.length) {
      deck.patientFunnel.stages = funnel.stages.map((s) => ({ stage: s.stage, count: s.count, pctOfPrev: s.pctOfPrev, pctOfTop: s.pctOfTop, assumption: s.assumption, isAssumption: s.isAssumption }));
      deck.patientFunnel._empty = false;
    }
    if (fc.forecast.length) {
      deck.marketSizing.forecast = fc.forecast.map((f) => {
        const c = Object.assign({}, f);
        delete c._exactTotal;
        return c;
      });
      deck.marketSizing.formula = `最終漏斗 ${Math.round(funnel.finalExact).toLocaleString('en-US')} 人 × 逐年滲透率 × 年藥費 NT$ ${fc.costNtd10k} 萬元${fc.costTag} ÷ 10,000 ＝ NT$ 億元（程式計算）`;
      deck.marketSizing.costIsAssumption = fc.costIsAssumption;
      deck.marketSizing._empty = false;
    }
    (deck.executiveSummary.kpis || []).forEach((k) => {
      if (k.label === '年度目標病患' && funnel.stages.length) {
        k.value = `${Math.round(funnel.finalExact).toLocaleString('en-US')} 人`;
        k.note = funnel.anyAssumption ? `漏斗含${TAG_ASSUMPTION}（第 3 頁）` : '依官方統計（第 3 頁）';
      }
      if (k.label === '5 年預估市場規模' && fc.forecast.length) {
        k.value = `NT$ ${fc.fiveYrExact.toFixed(2)} 億`;
        k.note = `第 7 頁加總；年藥費${fc.costIsAssumption ? TAG_ASSUMPTION : '有來源／使用者提供'}`;
      }
    });
    deck._audit.inputs = inputs;
    return rep;
  }

  return { compose, sweepFinal, recompute, sweepText: (t, o) => sweepText('text', t, o), materialNumbers, numInText, normText, checkField, computeFunnel, computeForecast, makeCtx, Report, TW_POPULATION, NO_DATA, UNVERIFIED, TAG_ASSUMPTION, TAG_USER };
})();
