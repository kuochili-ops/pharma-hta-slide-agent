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
  async function fetchClinicalTrials(drugName, indication = '', log = () => {}) {
    const term = normalizeQueryTerm(drugName);
    const isPureEnglishCond = indication && /[a-zA-Z]/.test(indication) && !/[\u4e00-\u9fff]/.test(indication);

    async function queryOnce(useCond) {
      const params = new URLSearchParams({
        'query.intr': term,
        pageSize: '8',
        format: 'json'
      });
      if (useCond && isPureEnglishCond) {
        params.set('query.cond', normalizeQueryTerm(indication));
      }
      const url = `https://clinicaltrials.gov/api/v2/studies?${params.toString()}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      return data.studies || [];
    }

    log(`查詢 ClinicalTrials.gov API v2: ${term}...`);

    try {
      let rawStudies = await queryOnce(isPureEnglishCond);
      if (rawStudies.length === 0 && isPureEnglishCond) {
        rawStudies = await queryOnce(false);
      }
      const studies = rawStudies.map((s) => {
        const p = s.protocolSection || {};
        const idMod = p.identificationModule || {};
        const statusMod = p.statusModule || {};
        const designMod = p.designModule || {};
        const sponsorMod = p.sponsorCollaboratorsModule || {};
        const condMod = p.conditionsModule || {};

        const phases = (designMod.phases || []).join(', ') || 'N/A';
        const nctId = idMod.nctId || '';
        return {
          nctId,
          title: idMod.briefTitle || idMod.officialTitle || 'Untitled Study',
          phase: phases.replace(/PHASE/g, 'Phase '),
          status: statusMod.overallStatus || 'Unknown',
          sponsor: sponsorMod.leadSponsor?.name || 'Unknown',
          enrollment: designMod.enrollmentInfo?.count ? String(designMod.enrollmentInfo.count) : 'N/A',
          conditions: (condMod.conditions || []).slice(0, 3).join('; '),
          url: nctId ? `https://clinicaltrials.gov/study/${nctId}` : ''
        };
      });

      log(`ClinicalTrials.gov 回傳 ${studies.length} 筆臨床試驗`, 'ok');
      return studies;
    } catch (err) {
      log(`ClinicalTrials.gov 查詢略過（${err.message}），將改由 Gemini Search 補強`, 'warn');
      return [];
    }
  }

  /**
   * Fetch key publications from PubMed NCBI E-utilities
   */
  async function fetchPubMedArticles(drugName, indication = '', log = () => {}) {
    const term = normalizeQueryTerm(drugName);
    const isPureEnglishCond = indication && /[a-zA-Z]/.test(indication) && !/[\u4e00-\u9fff]/.test(indication);
    const query = isPureEnglishCond
      ? `(${term}[Title/Abstract]) AND (${normalizeQueryTerm(indication)}[Title/Abstract])`
      : `(${term}[Title/Abstract]) AND (clinical trial[Publication Type] OR guideline[Publication Type] OR cost-effectiveness[Title/Abstract] OR Taiwan[Title/Abstract])`;

    const searchUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json&retmax=6&sort=relevance&term=${encodeURIComponent(query)}`;
    log(`查詢 PubMed NCBI 文獻: ${term}...`);

    try {
      const sRes = await fetch(searchUrl);
      if (!sRes.ok) throw new Error(`HTTP ${sRes.status}`);
      const sData = await sRes.json();
      const ids = sData.esearchresult?.idlist || [];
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
            title: item.title || 'Untitled',
            journal: item.source || item.fulljournalname || '',
            year: yearMatch ? yearMatch[0] : (item.pubdate || ''),
            url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`
          };
        })
        .filter(Boolean);

      log(`PubMed 回傳 ${articles.length} 篇關鍵文獻`, 'ok');
      return articles;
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
    fetchPubMedArticles,
    readPdfAsBase64,
    extractPdfText
  };
})();
