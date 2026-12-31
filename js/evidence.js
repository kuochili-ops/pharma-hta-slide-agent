/**
 * Evidence Store (v18)
 * Every number / name / date in a deck must trace back to one entry in this list.
 * entry = { id, type, drugScope, title, url, text }
 *   drugScope: 'target' | 'all' | 'comp-1'..'comp-n'
 */
window.EvidenceStore = (function () {
  function clip(s, n) {
    s = String(s == null ? '' : s);
    return n && s.length > n ? s.slice(0, n) + ' …' : s;
  }

  function labelEntry(id, scope, label, title) {
    return {
      id,
      type: 'FDA label (openFDA)',
      drugScope: scope,
      title: title || `FDA 官方仿單：${label.brandName || label.genericName}（${label.manufacturer}）`,
      url: label.url,
      text: label.fullText || '',
      promptText: [
        `Application holder (sponsor): ${label.manufacturer} | Brand: ${label.brandName} | Generic: ${label.genericName} | ${label.applicationNumber} | Route: ${label.route}`,
        `INDICATIONS AND USAGE: ${String(label.fullIndications || '').slice(0, 700)}`,
        `DOSAGE AND ADMINISTRATION: ${String(label.fullDosage || '').slice(0, 1100)}`,
        label.fullBoxedWarning ? `BOXED WARNING: ${String(label.fullBoxedWarning).slice(0, 700)}` : '',
        `CLINICAL STUDIES: ${String(label.fullClinicalStudies || '').slice(0, 2600)}`,
        `ADVERSE REACTIONS: ${String(label.fullAdverseReactions || '').slice(0, 1000)}`
      ]
        .filter(Boolean)
        .join('\n')
    };
  }

  function nhiText(bench) {
    if (!bench) return '';
    if (!bench.matchedCount) return '健保署 CSV 實查 0 筆（台灣健保尚未收載此成分）';
    return [
      bench.triangulationNote || '',
      ...(bench.priceHistory || []).map((p) => `${p.code} ${p.spec} 支付價 ${p.startPrice} → ${p.latestPrice}（${p.changePct}）${p.period}`),
      ...(bench.yearlyClaims || []).map((c) => `${c.year} 年 申報量 ${c.volume} 加權價 ${c.avgPrice} 表面額 ${c.grossRevenueTwd100M} 億`)
    ].join('\n');
  }

  function buildEvidence({
    openFdaLabel = null,
    competitorLabels = {},
    competitorNhi = {},
    competitorNames = {},
    trials = [],
    publications = [],
    abstracts = {},
    processedPdfs = [],
    nhiTarget = null,
    twGovData = null,
    userMessages = []
  } = {}) {
    const ev = [];
    if (openFdaLabel) ev.push(labelEntry('FDA-1', 'target', openFdaLabel));

    // competitors FDA-2..n in the order of competitorLabels keys
    let n = 2;
    Object.keys(competitorLabels).forEach((key) => {
      const lab = competitorLabels[key];
      if (!lab) return;
      const id = `FDA-${n++}`;
      ev.push(labelEntry(id, key, lab, `FDA 官方仿單（競品 ${competitorNames[key] || key}）：${lab.brandName || lab.genericName}（${lab.manufacturer}）`));
      lab._evidenceId = id;
    });

    trials.forEach((t) =>
      ev.push({
        id: `CT-${t.nctId}`,
        type: 'ClinicalTrials.gov',
        drugScope: 'target',
        title: `${t.nctId}: ${t.title}`,
        url: t.url,
        text: `${t.nctId} ${t.title} | conditions: ${t.conditions} | ${t.phase} | status: ${t.status} | N=${t.enrollment} | sponsor: ${t.sponsor}`
      })
    );
    publications.forEach((p) =>
      ev.push({
        id: `PM-${p.pmid}`,
        type: 'PubMed',
        drugScope: 'target',
        title: `${p.title} (${p.journal} ${p.year}, PMID: ${p.pmid})`,
        url: p.url,
        text: `PMID ${p.pmid} ${p.title} ${p.journal} ${p.year} ${abstracts[p.pmid] || ''}`
      })
    );
    processedPdfs.forEach((p, i) =>
      ev.push({ id: `PDF-${i + 1}`, type: 'Uploaded PDF', drugScope: 'all', title: `使用者上傳 HTA 報告：${p.name}`, url: '', text: p.text || '' })
    );

    if (nhiTarget && nhiTarget.matchedCount > 0) {
      ev.push({ id: 'NHI-CSV', type: 'NHIA CSV', drugScope: 'target', title: '健保署開放資料 CSV 實測', url: 'https://info.nhi.gov.tw/IODE0000/IODE0100S01.aspx', text: nhiText(nhiTarget) });
    }
    Object.keys(competitorNhi).forEach((key, i) => {
      const b = competitorNhi[key];
      if (b && b.matchedCount > 0) {
        ev.push({ id: `NHI-CSV-${i + 2}`, type: 'NHIA CSV', drugScope: key, title: `健保署 CSV（競品 ${competitorNames[key] || key}）`, url: 'https://info.nhi.gov.tw/IODE0000/IODE0100S01.aspx', text: nhiText(b) });
      }
    });

    if (twGovData) {
      if (twGovData.tfdaLicenses) ev.push({ id: 'TW-TFDA', type: 'TFDA CSV', drugScope: 'target', title: 'TFDA 許可證 CSV 實測', url: 'https://data.fda.gov.tw/', text: twGovData.tfdaLicenses.summary });
      if (twGovData.patentLinkage) ev.push({ id: 'TW-PATENT', type: 'TFDA Patent Linkage CSV', drugScope: 'target', title: 'TFDA 專利連結 CSV 實測', url: 'https://plis.fda.gov.tw/', text: twGovData.patentLinkage.summary });
      if (twGovData.govEpi) ev.push({ id: 'TW-EPI', type: 'Gov epidemiology CSV', drugScope: 'target', title: '官方流行病學 CSV 實測', url: 'https://data.gov.tw/', text: twGovData.govEpi.summary });
    }

    userMessages.forEach((m, i) =>
      ev.push({ id: `USER-${i + 1}`, type: '使用者提供', drugScope: 'all', title: `使用者對話提供：${clip(m, 40)}`, url: '', text: String(m) })
    );
    return ev;
  }

  function indexById(evidence) {
    const o = {};
    evidence.forEach((e) => {
      o[e.id] = e;
    });
    return o;
  }

  /**
   * Prompt block. scopes: which drugScope values to include.
   * Long label texts are cut per section so dosing / efficacy / boxed warning numbers survive.
   */
  function formatForPrompt(evidence, { scopes = null, maxChars = 5200 } = {}) {
    const items = evidence.filter((e) => !scopes || scopes.includes(e.drugScope) || e.drugScope === 'all');
    if (items.length === 0) return '（證據清單為空：未取得任何官方資料，所有數字欄位請填 null／查無資料）';
    return items
      .map((e) => {
        const budget = /FDA label/.test(e.type) ? maxChars : /PubMed|Uploaded PDF/.test(e.type) ? 2600 : 900;
        return `[${e.id}] （${e.type}｜範圍：${e.drugScope}）\n${clip(e.promptText || e.text, budget)}`;
      })
      .join('\n\n');
  }

  return { buildEvidence, indexById, formatForPrompt, nhiText };
})();
