/**
 * Live Research Connectors (100% browser-native, CORS-compatible)
 * - ClinicalTrials.gov API v2
 * - PubMed NCBI E-utilities (esearch + esummary)
 * - Local HTA PDF -> Base64 reader for Gemini Multimodal API
 */
window.ResearchTools = (function () {
  const MAX_PDF_BYTES = 18 * 1024 * 1024; // Keep safely under Gemini 20MB inlineData cap

  /**
   * Extract clean English drug token for biomedical APIs if user typed "Osimertinib (Tagrisso)"
   */
  function normalizeQueryTerm(raw) {
    if (!raw) return '';
    // Keep primary term before parentheses if present
    const cleaned = raw.replace(/[（(][^）)]*[）)]/g, '').trim();
    return cleaned || raw.trim();
  }

  /**
   * Fetch Phase 2/3/4 clinical trials from ClinicalTrials.gov API v2
   */
  async function fetchClinicalTrials(drugName, indication = '', log = () => {}, fdaIndicationHint = '') {
    const term = normalizeQueryTerm(drugName);
    const isPureEnglishCond = indication && /[a-zA-Z]/.test(indication) && !/[\u4e00-\u9fff]/.test(indication);
    const hintText = `${isPureEnglishCond ? indication : ''} ${fdaIndicationHint || ''}`.toLowerCase();
    const wantsOphthalmic = /ophthalm|dry eye|uveitis|glaucoma|conjunctiv|keratitis/.test(hintText);

    async function queryOnce(useCond, phaseFilter) {
      const params = new URLSearchParams({
        'query.intr': term,
        pageSize: '12',
        format: 'json'
      });
      if (useCond && isPureEnglishCond) {
        params.set('query.cond', normalizeQueryTerm(indication));
      }
      if (phaseFilter) {
        params.set('filter.advanced', 'AREA[Phase](PHASE2 OR PHASE3)');
        params.set('sort', 'EnrollmentCount:desc');
      }
      const url = `https://clinicaltrials.gov/api/v2/studies?${params.toString()}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      return data.studies || [];
    }

    log(`查詢 ClinicalTrials.gov API v2: ${term}...`);

    try {
      let rawStudies = await queryOnce(isPureEnglishCond, true);
      if (rawStudies.length === 0 && isPureEnglishCond) rawStudies = await queryOnce(false, true);
      if (rawStudies.length === 0) rawStudies = await queryOnce(false, false);
      const mapped = rawStudies.map((s) => {
        const p = s.protocolSection || {};
        const idMod = p.identificationModule || {};
        const statusMod = p.statusModule || {};
        const designMod = p.designModule || {};
        const sponsorMod = p.sponsorCollaboratorsModule || {};
        const condMod = p.conditionsModule || {};

        const phases = (designMod.phases || []).join(', ') || 'N/A';
        const whyStopped = (statusMod.whyStopped || '').replace(/\s+/g, ' ').trim();
        const nctId = idMod.nctId || '';
        return {
          nctId,
          title: idMod.briefTitle || idMod.officialTitle || 'Untitled Study',
          phase: phases.replace(/PHASE/g, 'Phase '),
          status: whyStopped ? `${statusMod.overallStatus || 'Unknown'} (${whyStopped.slice(0, 80)})` : (statusMod.overallStatus || 'Unknown'),
          sponsor: sponsorMod.leadSponsor?.name || 'Unknown',
          enrollment: designMod.enrollmentInfo?.count ? String(designMod.enrollmentInfo.count) : 'N/A',
          conditions: (condMod.conditions || []).slice(0, 3).join('; '),
          url: nctId ? `https://clinicaltrials.gov/study/${nctId}` : ''
        };
      });

      // Relevance scoring: drop unrelated ophthalmic/tiny terminated studies for systemic drugs
      const tokens = (hintText.match(/[a-z]{5,}/g) || []).filter((t) => !/^(adult|patients|treatment|disease|therapy|indicated|chronic|active|combination|with|after|prior|lines|systemic)$/.test(t));
      const scored = mapped.map((t) => {
        const hay = `${t.title} ${t.conditions}`.toLowerCase();
        let score = 0;
        tokens.forEach((tok) => { if (hay.includes(tok.slice(0, 6))) score += 2; });
        if (!wantsOphthalmic && /ophthalm|dry eye|keratoconjunctivitis|uveitis|eye drop/.test(hay)) score -= 6;
        const n = Number(t.enrollment) || 0;
        if (/TERMINATED|WITHDRAWN/i.test(t.status) && n < 25) score -= 4;
        if (/PHASE ?3/i.test(t.phase)) score += 1;
        return { t, score, n };
      });
      scored.sort((a, b) => b.score - a.score || b.n - a.n);
      const studies = scored.slice(0, 6).map((x) => x.t);

      log(`ClinicalTrials.gov 回傳 ${studies.length} 筆 Phase 2/3 相關臨床試驗（已依適應症相關度與收案數排序）`, 'ok');
      return studies;
    } catch (err) {
      log(`ClinicalTrials.gov 查詢略過（${err.message}），將改由 Gemini Search 補強`, 'warn');
      return [];
    }
  }

  /**
   * Fetch official US FDA label (openFDA) for deterministic grounding.
   * v18: the approval holder comes from the drugsfda endpoint (sponsor_name); the label endpoint is the text source.
   * Full (untruncated) section texts are kept for evidence verification; excerpts are for prompts.
   */
  async function fetchOpenFdaLabel(drugName, log = () => {}) {
    const term = normalizeQueryTerm(drugName);
    if (!term || /[\u4e00-\u9fff]/.test(term)) return null;
    log(`查詢 openFDA 官方仿單: ${term}...`);
    const q = encodeURIComponent(`"${term}"`);
    const termLc = term.toLowerCase();
    const flat = (arr) => (Array.isArray(arr) ? arr.join(' ') : String(arr || '')).replace(/\s+/g, ' ').trim();
    const getJson = async (url) => {
      try {
        const res = await fetch(url);
        if (!res.ok) return null;
        return await res.json();
      } catch (_) {
        return null;
      }
    };

    try {
      // 1) drugsfda: authoritative application holder
      let recs = [];
      for (const field of ['products.active_ingredients.name', 'products.brand_name']) {
        const d = await getJson(`https://api.fda.gov/drug/drugsfda.json?search=${field}:${q}&limit=10`);
        if (d && Array.isArray(d.results) && d.results.length) {
          recs = d.results;
          break;
        }
      }
      const scoreRec = (r) => {
        let s = 0;
        const p = (r.products || [])[0] || {};
        if (/^(NDA|BLA)/i.test(r.application_number || '')) s += 4;
        if ((p.active_ingredients || []).length === 1) s += 3;
        if ((p.active_ingredients || []).some((a) => String(a.name || '').toLowerCase().includes(termLc))) s += 3;
        if (/prescription/i.test(p.marketing_status || '')) s += 1;
        return s;
      };
      const rec = recs.slice().sort((a, b) => scoreRec(b) - scoreRec(a))[0] || null;
      const sponsorName = rec ? rec.sponsor_name || '' : '';
      const applicationNumber = rec ? rec.application_number || '' : '';
      const recBrand = rec && rec.products && rec.products[0] ? rec.products[0].brand_name || '' : '';

      // 2) label text
      let labels = [];
      if (applicationNumber) {
        const d = await getJson(`https://api.fda.gov/drug/label.json?search=openfda.application_number:%22${encodeURIComponent(applicationNumber)}%22&limit=5`);
        if (d && Array.isArray(d.results)) labels = d.results;
      }
      if (labels.length === 0) {
        for (const field of ['generic_name', 'brand_name']) {
          const d = await getJson(`https://api.fda.gov/drug/label.json?search=openfda.${field}:${q}&limit=10`);
          if (d && Array.isArray(d.results) && d.results.length) {
            labels = d.results;
            break;
          }
        }
      }
      if (labels.length === 0) {
        log(`openFDA 查無「${term}」美國仿單（可能尚未在美國上市），原廠與劑量將標註查無資料`, 'warn');
        return null;
      }
      const scoreLabel = (r) => {
        const o = r.openfda || {};
        let s = 0;
        if ((o.generic_name || []).length === 1) s += 3;
        if (r.clinical_studies) s += 3;
        if ((o.application_number || []).some((n) => /^(NDA|BLA)/i.test(n))) s += 2;
        if ((o.generic_name || []).some((g) => String(g).toLowerCase().includes(termLc))) s += 2;
        if (r.boxed_warning) s += 1;
        return s;
      };
      const r = labels.slice().sort((a, b) => scoreLabel(b) - scoreLabel(a))[0];
      const o = r.openfda || {};

      const mfr0 = (o.manufacturer_name || [])[0] || '';
      const sponsorTok = (sponsorName.split(/[\s,.]+/)[0] || '').toUpperCase();
      const manufacturer = sponsorName
        ? mfr0 && sponsorTok.length >= 3 && mfr0.toUpperCase().includes(sponsorTok)
          ? mfr0
          : sponsorName
        : mfr0;

      const full = {
        fullIndications: flat(r.indications_and_usage),
        fullDosage: flat(r.dosage_and_administration),
        fullBoxedWarning: flat(r.boxed_warning),
        fullContraindications: flat(r.contraindications),
        fullAdverseReactions: flat(r.adverse_reactions),
        fullClinicalStudies: flat(r.clinical_studies)
      };
      const brandName = (o.brand_name || [])[0] || recBrand || '';
      const genericName = (o.generic_name || [])[0] || term;
      const fullText = [
        `Application holder (sponsor_name): ${sponsorName}`,
        `Labeler (manufacturer_name): ${mfr0}`,
        `Brand: ${brandName}`,
        `Generic: ${genericName}`,
        `Application number: ${applicationNumber || (o.application_number || [])[0] || ''}`,
        `Route: ${(o.route || []).join(', ')}`,
        `INDICATIONS AND USAGE: ${full.fullIndications}`,
        `DOSAGE AND ADMINISTRATION: ${full.fullDosage}`,
        `BOXED WARNING: ${full.fullBoxedWarning}`,
        `CONTRAINDICATIONS: ${full.fullContraindications}`,
        `ADVERSE REACTIONS: ${full.fullAdverseReactions}`,
        `CLINICAL STUDIES: ${full.fullClinicalStudies}`
      ].join('\n');

      const label = {
        brandName,
        genericName,
        manufacturer,
        sponsorName,
        applicationNumber: applicationNumber || (o.application_number || [])[0] || '',
        route: (o.route || []).join(', '),
        indications: full.fullIndications.slice(0, 750),
        dosage: full.fullDosage.slice(0, 950),
        boxedWarning: full.fullBoxedWarning.slice(0, 450),
        contraindications: full.fullContraindications.slice(0, 400),
        adverseReactions: full.fullAdverseReactions.slice(0, 850),
        clinicalStudies: full.fullClinicalStudies.slice(0, 1200),
        ...full,
        fullText,
        url: `https://dailymed.nlm.nih.gov/dailymed/search.cfm?query=${encodeURIComponent(term)}`
      };
      log(`openFDA 官方仿單命中：${label.brandName}（核准持有人：${label.manufacturer}，${label.applicationNumber}）`, 'ok');
      return label;
    } catch (err) {
      log(`openFDA 查詢略過（${err.message}）`, 'warn');
      return null;
    }
  }

  /**
   * Fetch full PubMed abstracts (efetch) so efficacy numbers can be verified against the paper itself
   */
  async function fetchPubMedAbstracts(pmids, log = () => {}) {
    if (!Array.isArray(pmids) || pmids.length === 0) return {};
    try {
      const url = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&retmode=xml&rettype=abstract&id=${pmids.join(',')}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const xml = await res.text();
      const doc = new DOMParser().parseFromString(xml, 'text/xml');
      const out = {};
      doc.querySelectorAll('PubmedArticle').forEach((a) => {
        const pmid = a.querySelector('MedlineCitation > PMID');
        const parts = Array.from(a.querySelectorAll('Abstract AbstractText')).map((n) => {
          const lab = n.getAttribute('Label');
          return `${lab ? lab + ': ' : ''}${n.textContent}`;
        });
        if (pmid) out[pmid.textContent.trim()] = parts.join(' ').replace(/\s+/g, ' ').trim();
      });
      log(`PubMed 摘要全文取得 ${Object.keys(out).length} 篇（供數字逐項驗證）`, 'ok');
      return out;
    } catch (err) {
      log(`PubMed 摘要取得略過（${err.message}）`, 'warn');
      return {};
    }
  }

  /**
   * Fetch key publications from PubMed NCBI E-utilities
   */
  async function fetchPubMedArticles(drugName, indication = '', log = () => {}, fdaIndicationHint = '') {
    const term = normalizeQueryTerm(drugName);
    const isPureEnglishCond = indication && /[a-zA-Z]/.test(indication) && !/[\u4e00-\u9fff]/.test(indication);
    const noise = 'NOT (news[pt] OR comment[pt] OR editorial[pt] OR letter[pt])';
    const condClause = isPureEnglishCond ? ` AND (${normalizeQueryTerm(indication)}[Title/Abstract])` : '';
    const queries = [
      `(${term}[Title/Abstract]) AND (clinical trial, phase iii[pt] OR clinical trial, phase ii[pt] OR randomized controlled trial[pt])${condClause} ${noise}`,
      `(${term}[Title/Abstract]) AND (clinical trial[pt] OR practice guideline[pt] OR review[pt]) ${noise}`,
      `(${term}[Title/Abstract]) ${noise}`
    ];

    const buildSearchUrl = (q) => `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json&retmax=6&sort=relevance&term=${encodeURIComponent(q)}`;
    log(`查詢 PubMed NCBI 文獻: ${term}...`);

    try {
      let ids = [];
      for (const q of queries) {
        const sRes = await fetch(buildSearchUrl(q));
        if (!sRes.ok) throw new Error(`HTTP ${sRes.status}`);
        const sData = await sRes.json();
        ids = sData.esearchresult?.idlist || [];
        if (ids.length > 0) break;
      }
      if (ids.length === 0) {
        log('PubMed 未直接匹配關鍵文獻，將由 Gemini Search 補強', 'warn');
        return [];
      }

      const sumUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&retmode=json&id=${ids.join(',')}`;
      const sumRes = await fetch(sumUrl);
      if (!sumRes.ok) throw new Error(`HTTP ${sumRes.status}`);
      const sumData = await sumRes.json();
      const result = sumData.result || {};

      const articles = ids
        .map((pmid) => {
          const item = result[pmid];
          if (!item) return null;
          const yearMatch = (item.pubdate || '').match(/\d{4}/);
          return {
            pmid,
            pages: item.pages || '',
            title: item.title || 'Untitled',
            journal: item.source || item.fulljournalname || '',
            year: yearMatch ? yearMatch[0] : (item.pubdate || ''),
            url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`
          };
        })
        .filter(Boolean);

      // Drop one-page news/commentary pieces (PubMed may mis-tag them as Phase II) when enough full papers exist
      const fullPapers = articles.filter((a) => !a.pages || /[-–]/.test(a.pages));
      const finalArticles = fullPapers.length >= 3 ? fullPapers : articles;
      log(`PubMed 回傳 ${finalArticles.length} 篇關鍵文獻（已排除新聞／評論／社論與單頁短訊）`, 'ok');
      return finalArticles;
    } catch (err) {
      log(`PubMed 查詢略過（${err.message}），將改由 Gemini Search 補強`, 'warn');
      return [];
    }
  }

  /**
   * Read an uploaded PDF File into Base64 for Gemini inlineData
   */
  function readPdfAsBase64(file) {
    return new Promise((resolve, reject) => {
      if (file.size > MAX_PDF_BYTES) {
        reject(new Error(`檔案 "${file.name}" 超過 18 MB 上限，請壓縮或拆分後再上傳。`));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        const commaIdx = result.indexOf(',');
        resolve({
          name: file.name,
          size: file.size,
          mimeType: 'application/pdf',
          base64: commaIdx >= 0 ? result.slice(commaIdx + 1) : result
        });
      };
      reader.onerror = () => reject(new Error(`無法讀取檔案 "${file.name}"`));
      reader.readAsDataURL(file);
    });
  }

  /**
   * Extract plain text from an uploaded HTA PDF using PDF.js (for text-based free LLMs like Groq/OpenRouter)
   */
  async function extractPdfText(file, maxChars = 24000) {
    if (typeof window.pdfjsLib === 'undefined') {
      return { name: file.name, text: '', warning: 'PDF.js 尚未載入' };
    }
    window.pdfjsLib.GlobalWorkerOptions.workerSrc =
      'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';

    const arrayBuffer = await file.arrayBuffer();
    const pdf = await window.pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    const maxPages = Math.min(pdf.numPages, 35);
    let fullText = '';

    for (let p = 1; p <= maxPages; p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      const pageText = content.items.map((it) => it.str).join(' ');
      fullText += `\n--- Page ${p} ---\n${pageText}`;
      if (fullText.length >= maxChars) {
        fullText = fullText.slice(0, maxChars) + '\n...(已截取前段核心內容以符合免費模型上下文上限)';
        break;
      }
    }
    return { name: file.name, pages: pdf.numPages, text: fullText.trim() };
  }

  return {
    fetchClinicalTrials,
    fetchOpenFdaLabel,
    fetchPubMedAbstracts,
    fetchPubMedArticles,
    readPdfAsBase64,
    extractPdfText
  };
})();