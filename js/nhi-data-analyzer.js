/**
 * Taiwan NHIA Open Data Analyzer (100% client-side, Big5 & UTF-8 compatible)
 * Parses:
 *  1) 健保用藥品項查詢項目檔 (CSV) -> Historical NHI reimbursement prices & effective dates
 *  2) 健保藥品申報量 (歷年分檔 CSV) -> Annual claim volumes (male/female/total, incl. bundled)
 * Computes deterministic Top-Down NHI gross market value = sum(volume * effective_price)
 */
window.NhiDataAnalyzer = (function () {
  /**
   * Decode File bytes trying UTF-8 first, falling back to Big5 (common for Taiwan gov CSVs)
   */
  async function decodeFileText(file) {
    const buf = await file.arrayBuffer();
    let text = new TextDecoder('utf-8', { fatal: false }).decode(buf);
    // If replacement char appears frequently, switch to Big5
    const badChars = (text.match(/\uFFFD/g) || []).length;
    if (badChars > 3) {
      try {
        text = new TextDecoder('big5', { fatal: false }).decode(buf);
      } catch (_) {
        // Browser fallback
      }
    }
    return text.replace(/^\uFEFF/, '');
  }

  /**
   * Lightweight RFC-4180 CSV line parser
   */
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

  /**
   * Convert ROC date/year (e.g., 113, 1130101, 20240101) to Gregorian year
   */
  function parseYear(raw) {
    const s = String(raw || '').replace(/[^0-9]/g, '');
    if (!s) return null;
    if (s.length === 3) {
      const y = parseInt(s, 10) + 1911;
      return y >= 1995 && y <= 2035 ? y : null;
    }
    if (s.length === 4) {
      const y = parseInt(s, 10);
      return y >= 1995 && y <= 2035 ? y : null;
    }
    if (s.length === 7) {
      // ROC YYYMMDD
      const y = parseInt(s.slice(0, 3), 10) + 1911;
      return y >= 1995 && y <= 2035 ? y : null;
    }
    if (s.length >= 8) {
      const y = parseInt(s.slice(0, 4), 10);
      return y >= 1995 && y <= 2035 ? y : null;
    }
    return null;
  }

  function formatRocDate(raw) {
    const s = String(raw || '').replace(/[^0-9]/g, '');
    if (s.startsWith('999')) return '9999-12-31';
    if (s.length === 7) {
      const y = parseInt(s.slice(0, 3), 10) + 1911;
      return `${y}-${s.slice(3, 5)}-${s.slice(5, 7)}`;
    }
    if (s.length === 8) {
      return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
    }
    return String(raw || '');
  }

  function parseNumber(val) {
    const cleaned = String(val || '').replace(/[,$\s]/g, '');
    const n = parseFloat(cleaned);
    return Number.isFinite(n) ? n : 0;
  }

  /**
   * Extract search tokens from drugName e.g. "Osimertinib (Tagrisso / 泰格莎)" -> ["osimertinib", "tagrisso", "泰格莎"]
   */
  function buildSearchTokens(drugName) {
    if (!drugName) return [];
    const parts = drugName
      .split(/[()（）/／,，;；]+/)
      .map((s) => s.trim().toLowerCase())
      .filter((s) => (/^[\x00-\x7f]+$/.test(s) ? s.length >= 4 : s.length >= 2));
    return [...new Set(parts)];
  }

  /**
   * v18 strict matching: ASCII tokens must match on word boundaries (no substring false-positives); CJK uses substring
   */
  function tokenHit(text, tokens) {
    const t = String(text || '').toLowerCase();
    return tokens.some((tok) =>
      /^[\x00-\x7f]+$/.test(tok)
        ? new RegExp('(?:^|[^a-z0-9])' + tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:[^a-z0-9]|$)').test(t)
        : t.includes(tok)
    );
  }

  function findCol(headers, patterns) {
    for (const pat of patterns) {
      const idx = headers.findIndex((h) => pat.test(h));
      if (idx >= 0) return idx;
    }
    return -1;
  }

  /**
   * Detect CSV type from header row
   */
  function detectCsvType(headers) {
    const joined = headers.join('|');
    if (/支付價|健保價|健保支付價|有效起日|給付起日|參考價/.test(joined)) {
      return 'price';
    }
    if (/醫令量|申報量|費用年|包裹支付|申報數量/.test(joined)) {
      return 'claims';
    }
    return 'unknown';
  }

  /**
   * Analyze one or more uploaded NHIA CSV files for a target drug
   */
  async function analyzeFiles(files, drugName, log = () => {}) {
    if (!files || files.length === 0) return null;
    const tokens = buildSearchTokens(drugName);
    if (tokens.length === 0) return null;

    const priceRecords = []; // { code, name, ingredient, spec, price, startYear, endYear, startDate, endDate }
    const claimRecords = []; // { year, code, name, volume }
    const matchedCodes = new Set();
    const parsedFileSummaries = [];

    // First pass: decode and classify files (process price files first so we collect all NHI codes for the ingredient)
    const decodedFiles = [];
    for (const f of files) {
      const text = await decodeFileText(f);
      const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
      if (lines.length < 2) continue;
      const headers = parseCsvLine(lines[0]);
      const type = detectCsvType(headers);
      decodedFiles.push({ file: f, lines, headers, type });
    }

    // Sort: price files first, then claims files
    decodedFiles.sort((a, b) => (a.type === 'price' ? -1 : b.type === 'price' ? 1 : 0));

    for (const item of decodedFiles) {
      const { file, lines, headers, type } = item;

      if (type === 'price') {
        const iCode = findCol(headers, [/藥品代[碼號]/, /健保代[碼號]/, /^code$/i]);
        const iEng = findCol(headers, [/英文名/, /英文品名/, /drug.*name/i]);
        const iChi = findCol(headers, [/中文名/, /中文品名/]);
        const iIng = findCol(headers, [/成分/, /主成分/, /ingredient/i]);
        const iSpec = findCol(headers, [/規格/, /劑量/, /單複方/]);
        const iPrice = findCol(headers, [/支付價/, /健保價/, /參考價/, /price/i]);
        const iStart = findCol(headers, [/有效起日/, /給付起日/, /起始/, /start/i]);
        const iEnd = findCol(headers, [/有效迄日/, /給付迄日/, /結束/, /end/i]);

        let matchCount = 0;
        for (let r = 1; r < lines.length; r++) {
          const cols = parseCsvLine(lines[r]);
          const ingText = iIng >= 0 ? cols[iIng] : '';
          const nameText = [iCode >= 0 ? cols[iCode] : '', iEng >= 0 ? cols[iEng] : '', iChi >= 0 ? cols[iChi] : ''].join(' ');
          // v18: match the ingredient column first; fall back to name columns only when no ingredient column exists
          if (!(iIng >= 0 ? tokenHit(ingText, tokens) : tokenHit(nameText, tokens))) continue;

          const code = iCode >= 0 ? cols[iCode] : `ITEM_${r}`;
          const price = iPrice >= 0 ? parseNumber(cols[iPrice]) : 0;
          if (price <= 0) continue;

          matchedCodes.add(code);
          matchCount++;
          priceRecords.push({
            code,
            name: (iEng >= 0 && cols[iEng]) || (iChi >= 0 && cols[iChi]) || code,
            ingredient: iIng >= 0 ? cols[iIng] : '',
            spec: iSpec >= 0 ? cols[iSpec] : '',
            price,
            startYear: iStart >= 0 ? parseYear(cols[iStart]) : null,
            endYear: iEnd >= 0 ? parseYear(cols[iEnd]) : null,
            startDate: iStart >= 0 ? formatRocDate(cols[iStart]) : '',
            endDate: iEnd >= 0 ? formatRocDate(cols[iEnd]) : ''
          });
        }
        parsedFileSummaries.push(`${file.name}（藥價檔：匹配 ${matchCount} 筆）`);
        log(`健保用藥品項 CSV「${file.name}」匹配 ${matchCount} 筆給付價格紀錄`, matchCount > 0 ? 'ok' : 'warn');
      } else if (type === 'claims') {
        const iYear = findCol(headers, [/費用年/, /年度/, /申報起始/, /year/i]);
        const iCode = findCol(headers, [/藥品代[碼號]/, /健保代[碼號]/, /^code$/i]);
        const iName = findCol(headers, [/分組名稱/, /品名/, /藥品名稱/, /成分/, /name/i]);
        // Prefer bundled-inclusive total volume, else standard total volume
        const iVolBundled = findCol(headers, [/含包裹.*合計/, /包裹.*合計/]);
        const iVolTotal = findCol(headers, [/醫令量.*合計/, /合計/, /總申報量/, /申報量/, /volume/i]);
        const iVol = iVolBundled >= 0 ? iVolBundled : iVolTotal;

        let matchCount = 0;
        for (let r = 1; r < lines.length; r++) {
          const cols = parseCsvLine(lines[r]);
          const code = iCode >= 0 ? cols[iCode] : '';
          const name = iName >= 0 ? cols[iName] : '';
          const hay = `${code} ${name}`.toLowerCase();

          const matched = (code && matchedCodes.has(code)) || tokenHit(hay, tokens);
          if (!matched) continue;

          const year = (iYear >= 0 ? parseYear(cols[iYear]) : null) || parseYear(file.name) || new Date().getFullYear() - 1;
          const volume = iVol >= 0 ? parseNumber(cols[iVol]) : 0;
          if (volume <= 0) continue;

          if (code) matchedCodes.add(code);
          matchCount++;
          claimRecords.push({ year, code, name, volume });
        }
        parsedFileSummaries.push(`${file.name}（申報量檔：匹配 ${matchCount} 筆）`);
        log(`健保藥品申報量 CSV「${file.name}」匹配 ${matchCount} 筆申報量紀錄`, matchCount > 0 ? 'ok' : 'warn');
      } else {
        log(`CSV「${file.name}」無法辨識欄位結構，請確認為健保署「用藥品項檔」或「藥品申報量檔」`, 'warn');
      }
    }

    if (priceRecords.length === 0 && claimRecords.length === 0) {
      if (parsedFileSummaries.length > 0) {
        return {
          checked: true,
          matchedCount: 0,
          dataSource: '健保署開放資料 CSV 實查',
          filesUsed: parsedFileSummaries,
          matchedCodeCount: 0,
          priceHistory: [],
          yearlyClaims: [],
          triangulationNote: '健保署 CSV 實查 0 筆（台灣健保尚未收載此成分）'
        };
      }
      return null;
    }

    // Build per-code historical price trajectory
    const byCode = new Map();
    for (const p of priceRecords) {
      if (!byCode.has(p.code)) byCode.set(p.code, []);
      byCode.get(p.code).push(p);
    }

    const priceHistory = [];
    for (const [code, list] of byCode.entries()) {
      list.sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''));
      const first = list[0];
      const latest = list[list.length - 1];
      const changePct = first.price > 0 ? (((latest.price - first.price) / first.price) * 100).toFixed(1) : '0.0';
      priceHistory.push({
        code,
        spec: `${first.name}${first.spec ? ' ' + first.spec : ''}`.slice(0, 36),
        startPrice: first.price,
        latestPrice: latest.price,
        changePct: `${Number(changePct) > 0 ? '+' : ''}${changePct}%`,
        period: `${first.startDate || 'N/A'} ~ ${latest.endDate || '現行'}`
      });
    }

    // Helper: get effective price for a given (code, year)
    function getEffectivePrice(code, year) {
      const list = byCode.get(code);
      if (!list || list.length === 0) {
        // Fallback: average latest price across matched codes if code wasn't in price file
        if (priceHistory.length === 0) return 0;
        return priceHistory.reduce((s, x) => s + x.latestPrice, 0) / priceHistory.length;
      }
      // Find record active in target year
      const active = list.find(
        (p) => (!p.startYear || p.startYear <= year) && (!p.endYear || p.endYear >= year)
      );
      if (active) return active.price;
      // Otherwise nearest latest record
      return list[list.length - 1].price;
    }

    // Aggregate yearly Top-Down NHI gross market value
    const byYear = new Map();
    for (const c of claimRecords) {
      const effPrice = getEffectivePrice(c.code, c.year);
      const grossTwd = c.volume * effPrice;
      if (!byYear.has(c.year)) {
        byYear.set(c.year, { year: c.year, volume: 0, grossTwd: 0, codes: new Set() });
      }
      const agg = byYear.get(c.year);
      agg.volume += c.volume;
      agg.grossTwd += grossTwd;
      if (c.code) agg.codes.add(c.code);
    }

    const yearlyClaims = Array.from(byYear.values())
      .sort((a, b) => a.year - b.year)
      .map((y) => ({
        year: String(y.year),
        volume: Math.round(y.volume),
        avgPrice: y.volume > 0 ? Math.round(y.grossTwd / y.volume) : 0,
        grossRevenueTwd100M: Number((y.grossTwd / 1e8).toFixed(2)),
        codeCount: y.codes.size
      }));

    const latestClaim = yearlyClaims[yearlyClaims.length - 1];
    const triangulationNote = latestClaim
      ? `依據健保署開放資料實測計算：${latestClaim.year} 年合計申報醫令量 ${latestClaim.volume.toLocaleString('en-US')} 單位、加權健保支付價 NT$ ${latestClaim.avgPrice.toLocaleString('en-US')}，Top-Down 表面申報總額約 NT$ ${latestClaim.grossRevenueTwd100M} 億元（未扣除 MEA 秘密還款折讓）。`
      : `已從健保署用藥品項檔匹配 ${priceHistory.length} 個健保代碼與歷年支付價（上傳年度申報量 CSV 後即可自動算出 Top-Down 實際申報總額）。`;

    return {
      checked: true,
      matchedCount: priceRecords.length + claimRecords.length,
      dataSource: '健保署開放資料 CSV 實測 (NHIA Open Data)',
      filesUsed: parsedFileSummaries,
      matchedCodeCount: matchedCodes.size,
      priceHistory: priceHistory.slice(0, 6),
      yearlyClaims: yearlyClaims.slice(-5),
      triangulationNote
    };
  }

  return { analyzeFiles };
})();
