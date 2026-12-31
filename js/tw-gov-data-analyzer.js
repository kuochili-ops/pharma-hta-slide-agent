/**
 * Taiwan Government Open Data Analyzer (100% client-side, Big5 & UTF-8 compatible)
 * Automatically detects and parses:
 *  1) TFDA 西藥許可證開放資料 CSV -> Approved licenses, originator vs generic/biosimilar count, indications
 *  2) 國健署癌症登記年報 / 衛福部 ICD-10 就醫人數 / 重大傷病領證統計 CSV -> Official Patient Funnel top-level anchor
 *  3) TFDA 西藥專利連結 (Patent Linkage) CSV -> Patent expiry date (LOE) & Paragraph IV (P4) generic challenges
 */
window.TwGovDataAnalyzer = (function () {
  async function decodeFileText(file) {
    const buf = await file.arrayBuffer();
    let text = new TextDecoder('utf-8', { fatal: false }).decode(buf);
    if ((text.match(/\uFFFD/g) || []).length > 3) {
      try {
        text = new TextDecoder('big5', { fatal: false }).decode(buf);
      } catch (_) {}
    }
    return text.replace(/^\uFEFF/, '');
  }

  function parseCsvLine(line) {
    const out = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"') {
          if (line[i + 1] === '"') {
            cur += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          cur += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  }

  function findCol(headers, patterns) {
    for (const pat of patterns) {
      const idx = headers.findIndex((h) => pat.test(h));
      if (idx >= 0) return idx;
    }
    return -1;
  }

  function parseNumber(val) {
    const cleaned = String(val || '').replace(/[,$\s]/g, '');
    const n = parseFloat(cleaned);
    return Number.isFinite(n) ? n : 0;
  }

  function normalizeDate(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    // Handle YYYY-MM-DD or YYYY/MM/DD
    const iso = s.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
    // Handle ROC YYY/MM/DD or YYYMMDD
    const rocSlash = s.match(/^(\d{2,3})[-/](\d{1,2})[-/](\d{1,2})/);
    if (rocSlash) {
      const y = parseInt(rocSlash[1], 10) + 1911;
      return `${y}-${rocSlash[2].padStart(2, '0')}-${rocSlash[3].padStart(2, '0')}`;
    }
    const digits = s.replace(/[^0-9]/g, '');
    if (digits.length === 7) {
      const y = parseInt(digits.slice(0, 3), 10) + 1911;
      return `${y}-${digits.slice(3, 5)}-${digits.slice(5, 7)}`;
    }
    if (digits.length === 8) {
      return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
    }
    return s;
  }

  function buildTokens(raw) {
    if (!raw) return [];
    return [
      ...new Set(
        raw
          .split(/[()（）/／,，;；、\s]+/)
          .map((s) => s.trim().toLowerCase())
          .filter((s) => (/^[\x00-\x7f]+$/.test(s) ? s.length >= 4 : s.length >= 2))
      )
    ];
  }

  // v18 strict matching: ASCII tokens must match on word boundaries; CJK uses substring
  function tokenHit(text, tokens) {
    const t = String(text || '').toLowerCase();
    return tokens.some((tok) =>
      /^[\x00-\x7f]+$/.test(tok)
        ? new RegExp('(?:^|[^a-z0-9])' + tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:[^a-z0-9]|$)').test(t)
        : t.includes(tok)
    );
  }

  function detectGovCsvType(headers) {
    const joined = headers.join('|');
    if (/專利[號字]|專利權屆滿|專利到期|屆滿日|P4|聲明類型/i.test(joined)) {
      return 'tfda_patent';
    }
    if (/許可證字號|主成分略述|適應症|發證日期|申請商/.test(joined)) {
      return 'tfda_license';
    }
    if (/癌症別|癌別|發生數|發生人數|就醫人數|重大傷病|領證人數|ICD|疾病分類|盛行人數/i.test(joined)) {
      return 'gov_epi';
    }
    return 'other';
  }

  async function analyzeFiles(files, drugName, indication = '', log = () => {}) {
    if (!files || files.length === 0) return null;

    const drugTokens = buildTokens(drugName);
    const indTokens = buildTokens(indication);
    if (drugTokens.length === 0 && indTokens.length === 0) return null;

    let tfdaLicenses = null;
    let govEpi = null;
    let patentLinkage = null;
    const filesUsed = [];

    const uploaded = { tfda: false, epi: false, patent: false };

    for (const f of files) {
      const text = await decodeFileText(f);
      const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
      if (lines.length < 2) continue;
      const headers = parseCsvLine(lines[0]);
      const type = detectGovCsvType(headers);
      if (type === 'tfda_license') uploaded.tfda = true;
      if (type === 'gov_epi') uploaded.epi = true;
      if (type === 'tfda_patent') uploaded.patent = true;

      // 1) TFDA 西藥許可證 CSV
      if (type === 'tfda_license') {
        const iNo = findCol(headers, [/許可證字號/, /字號/]);
        const iChi = findCol(headers, [/中文品名/]);
        const iEng = findCol(headers, [/英文品名/]);
        const iIng = findCol(headers, [/主成分略述/, /主成分/, /成分/]);
        const iInd = findCol(headers, [/適應症/]);
        const iHolder = findCol(headers, [/申請商名稱/, /申請商/, /藥商/]);
        const iIssue = findCol(headers, [/發證日期/, /核准日期/]);
        const iStatus = findCol(headers, [/註銷狀態/, /狀態/]);

        const matched = [];
        for (let r = 1; r < lines.length; r++) {
          const cols = parseCsvLine(lines[r]);
          const status = iStatus >= 0 ? cols[iStatus] : '';
          if (/已註銷|廢止/.test(status)) continue;

          const hay = [
            iEng >= 0 ? cols[iEng] : '',
            iChi >= 0 ? cols[iChi] : '',
            iIng >= 0 ? cols[iIng] : ''
          ]
            .join(' ')
            .toLowerCase();

          if (!tokenHit(hay, drugTokens)) continue;

          matched.push({
            licenseNo: iNo >= 0 ? cols[iNo] : '',
            name: (iEng >= 0 && cols[iEng]) || (iChi >= 0 && cols[iChi]) || '',
            holder: iHolder >= 0 ? cols[iHolder] : '',
            issueDate: iIssue >= 0 ? normalizeDate(cols[iIssue]) : '',
            indication: iInd >= 0 ? cols[iInd].slice(0, 120) : ''
          });
        }

        if (matched.length > 0) {
          const holders = [...new Set(matched.map((m) => m.holder).filter(Boolean))];
          const earliest = matched.map((m) => m.issueDate).filter(Boolean).sort()[0] || 'N/A';
          const genericCount = Math.max(0, holders.length - 1);
          tfdaLicenses = {
            sourceFile: f.name,
            activeLicenseCount: matched.length,
            holderCount: holders.length,
            genericOrBiosimilarHolders: genericCount,
            earliestApprovalDate: earliest,
            sampleHolders: holders.slice(0, 4),
            summary: `TFDA 有效許可證共 ${matched.length} 張（涵蓋 ${holders.length} 家藥商，首張發證日 ${earliest}；${
              genericCount > 0 ? `已有 ${genericCount} 家學名藥／競品廠持證` : '目前尚無同成分學名藥／生物相似藥持證'
            }）。`
          };
          filesUsed.push({ type: 'TFDA 許可證 CSV', title: `${f.name}（匹配 ${matched.length} 張有效藥證）`, url: 'https://data.fda.gov.tw/' });
          log(`TFDA 許可證 CSV「${f.name}」匹配 ${matched.length} 張有效許可證（${holders.length} 家藥商）`, 'ok');
        }
      }

      // 2) 國健署癌症登記 / 衛福部 ICD-10 就醫人數 / 重大傷病領證統計 CSV
      else if (type === 'gov_epi') {
        const iYear = findCol(headers, [/年[度別份]?/, /統計年/, /year/i]);
        const iDisease = findCol(headers, [/癌症別/, /癌別/, /疾病[名分]/, /重大傷病/, /ICD/i, /診斷/]);
        const iCount = findCol(headers, [/發生[數人]/, /就醫人數/, /領證人數/, /合計/, /總人數/, /人數/, /count/i]);
        const iStage = findCol(headers, [/期別/, /分期/, /stage/i]);

        const searchSet = indTokens.length > 0 ? indTokens : drugTokens;
        const rows = [];
        for (let r = 1; r < lines.length; r++) {
          const cols = parseCsvLine(lines[r]);
          const diseaseText = iDisease >= 0 ? cols[iDisease] : lines[r];
          const hay = diseaseText.toLowerCase();
          if (!searchSet.some((t) => hay.includes(t))) continue;

          const count = iCount >= 0 ? parseNumber(cols[iCount]) : 0;
          if (count <= 0) continue;

          rows.push({
            year: iYear >= 0 ? cols[iYear] : '',
            disease: diseaseText.slice(0, 40),
            stage: iStage >= 0 ? cols[iStage] : '',
            count: Math.round(count)
          });
        }

        if (rows.length > 0) {
          rows.sort((a, b) => String(b.year).localeCompare(String(a.year)) || b.count - a.count);
          const top = rows[0];
          govEpi = {
            sourceFile: f.name,
            latestYear: top.year || '最新年度',
            diseaseLabel: top.disease,
            totalPatients: top.count,
            sampleBreakdown: rows.slice(0, 4),
            summary: `官方統計實測（${f.name}）：${top.year || ''}「${top.disease}」年度人數為 ${top.count.toLocaleString('en-US')} 人，作為病患漏斗頂層基準。`
          };
          filesUsed.push({ type: '國健署／衛福部統計 CSV', title: `${f.name}（${top.disease}: ${top.count.toLocaleString('en-US')} 人）`, url: 'https://data.gov.tw/' });
          log(`官方流行病學 CSV「${f.name}」鎖定母數：${top.disease} = ${top.count.toLocaleString('en-US')} 人`, 'ok');
        }
      }

      // 3) TFDA 西藥專利連結 (Patent Linkage) CSV
      else if (type === 'tfda_patent') {
        const iDrug = findCol(headers, [/英文品名/, /中文品名/, /品名/, /主成分/, /成分/]);
        const iPatNo = findCol(headers, [/專利[號字]/, /patent/i]);
        const iExpiry = findCol(headers, [/屆滿日/, /到期日/, /有效迄日/, /expiry/i]);
        const iP4 = findCol(headers, [/P4/i, /聲明/, /挑戰/]);

        const patents = [];
        let hasP4Challenge = false;
        for (let r = 1; r < lines.length; r++) {
          const cols = parseCsvLine(lines[r]);
          const hay = (iDrug >= 0 ? cols[iDrug] : lines[r]).toLowerCase();
          if (!tokenHit(hay, drugTokens)) continue;

          const expiry = iExpiry >= 0 ? normalizeDate(cols[iExpiry]) : '';
          const p4Val = iP4 >= 0 ? cols[iP4] : '';
          if (/P4|第四類|挑戰/i.test(p4Val)) hasP4Challenge = true;

          patents.push({
            patentNo: iPatNo >= 0 ? cols[iPatNo] : '',
            expiryDate: expiry
          });
        }

        if (patents.length > 0) {
          const sortedDates = patents.map((p) => p.expiryDate).filter(Boolean).sort();
          const latestExpiry = sortedDates[sortedDates.length - 1] || 'N/A';
          const earliestExpiry = sortedDates[0] || 'N/A';
          patentLinkage = {
            sourceFile: f.name,
            patentCount: patents.length,
            earliestExpiry,
            latestExpiry,
            hasP4Challenge,
            summary: `TFDA 專利連結登載共 ${patents.length} 件專利（最晚屆滿日 ${latestExpiry}；${
              hasP4Challenge ? '已出現 P4 學名藥專利挑戰' : '目前尚無 P4 學名藥挑戰紀錄'
            }）。`
          };
          filesUsed.push({ type: 'TFDA 專利連結 CSV', title: `${f.name}（LOE 最晚屆滿：${latestExpiry}）`, url: 'https://plis.fda.gov.tw/' });
          log(`TFDA 專利連結 CSV「${f.name}」匹配 ${patents.length} 件專利，最晚屆滿日 ${latestExpiry}`, 'ok');
        }
      }
    }

    if (!tfdaLicenses && !govEpi && !patentLinkage && !uploaded.tfda && !uploaded.epi && !uploaded.patent) return null;

    return {
      tfdaLicenses,
      govEpi,
      patentLinkage,
      uploaded,
      filesUsed
    };
  }

  return { analyzeFiles };
})();
