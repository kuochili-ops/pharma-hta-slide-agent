/**
 * 16:9 Interactive Slide Deck Renderer
 * Renders all 9 executive slides cleanly with SVG charts & consulting layout
 */
window.SlideRenderer = (function () {
  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtNum(n) {
    const num = Number(n);
    if (Number.isNaN(num)) return String(n ?? '');
    return num.toLocaleString('en-US');
  }

  function offlineBanner(meta) {
    return !meta.isDemo && meta.noGroundingBanner
      ? `<div style="font-size:10px;color:#92400e;background:#fffbeb;border:1px solid #fde68a;border-radius:5px;padding:4px 8px;margin-bottom:6px;line-height:1.4;">⚠ 本簡報未聯網檢索，僅依上傳檔案與 openFDA／ClinicalTrials.gov／PubMed 結果製作；「未查核」「查無資料」「模型假設」皆為刻意標示，不代表為零或為真。</div>`
      : '';
  }

  function buildAuditBlock(deck) {
    const rep = deck.validationReport;
    const ev = deck.evidenceIndex || [];
    if (!rep && ev.length === 0) return '';
    const st = (rep && rep.stats) || {};
    const ids = ev.map((e) => esc(e.id)).join('、');
    const items = ((rep && rep.items) || []).slice(0, 4).map((i) => `${esc(i.path)}（${esc(i.reason)}）`).join('；');
    return `<div style="font-size:9.5px;color:#334155;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:5px;padding:5px 8px;margin-bottom:5px;line-height:1.45;">
      <strong>證據編號：</strong>${ids || '（無）'}<br/>
      <strong>驗證攔截摘要：</strong>檢查 ${st.checked || 0} 項，通過 ${st.kept || 0}，替換為「查無資料」${st.replaced || 0}，刪除無來源句子 ${st.removed || 0}${items ? `<br/>例：${items}` : ''}
    </div>`;
  }

  function buildHeader(kicker, title, tag) {
    return `
      <div class="sl-header">
        <div>
          <div class="sl-kicker">${esc(kicker)}</div>
          <h2 class="sl-title">${esc(title)}</h2>
        </div>
        <div class="sl-header-tag">${esc(tag)}</div>
      </div>`;
  }

  function buildFooter(meta, slideNum, total) {
    return `
      <div class="sl-footer">
        <span>PharmaHTA AI • ${esc(meta.drugName)} • Taiwan Market Access Assessment</span>
        <span>${slideNum} / ${total}</span>
      </div>`;
  }

  /**
   * Build crisp SVG stacked bar chart for 5-Year Market Sizing (NHI vs Self-Pay)
   */
  function buildMarketChartSvg(forecast) {
    const items = Array.isArray(forecast) ? forecast : [];
    if (items.length === 0) return '<div style="font-size:12px;color:#64748b;">資料不足，無法推估（缺少可驗證的漏斗、年藥費或滲透率）</div>';

    const maxRev = Math.max(...items.map((d) => Number(d.totalRevenue) || 0), 1);
    const niceMax = Math.ceil((maxRev * 1.18) / 5) * 5 || 10;

    const W = 540;
    const H = 225;
    const padL = 42;
    const padR = 16;
    const padT = 26;
    const padB = 42;
    const chartW = W - padL - padR;
    const chartH = H - padT - padB;
    const slotW = chartW / items.length;
    const barW = Math.min(54, slotW * 0.54);

    let gridLines = '';
    for (let i = 0; i <= 4; i++) {
      const val = (niceMax / 4) * i;
      const y = padT + chartH - (chartH * i) / 4;
      gridLines += `
        <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#e2e8f0" stroke-dasharray="3,3" />
        <text x="${padL - 6}" y="${y + 3}" text-anchor="end" font-size="9.5" fill="#64748b">${val.toFixed(0)}</text>`;
    }

    let bars = '';
    items.forEach((d, idx) => {
      const nhi = Number(d.nhiRevenue) || 0;
      const selfPay = Number(d.selfPayRevenue) || 0;
      const total = Number(d.totalRevenue) || nhi + selfPay;

      const cx = padL + slotW * idx + slotW / 2;
      const x = cx - barW / 2;
      const nhiH = (nhi / niceMax) * chartH;
      const selfH = (selfPay / niceMax) * chartH;
      const yNhi = padT + chartH - nhiH;
      const ySelf = yNhi - selfH;

      bars += `
        <rect x="${x}" y="${yNhi}" width="${barW}" height="${Math.max(0, nhiH)}" fill="#0d9488" rx="2" />
        <rect x="${x}" y="${ySelf}" width="${barW}" height="${Math.max(0, selfH)}" fill="#38bdf8" rx="2" />
        <text x="${cx}" y="${ySelf - 6}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#0f172a">${total.toFixed(1)}</text>
        <text x="${cx}" y="${padT + chartH + 14}" text-anchor="middle" font-size="10" font-weight="600" fill="#334155">${esc(d.year)}</text>
        <text x="${cx}" y="${padT + chartH + 28}" text-anchor="middle" font-size="9" fill="#64748b">${fmtNum(d.patients)} 人</text>`;
    });

    return `
      <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:100%;max-height:245px;">
        ${gridLines}
        <line x1="${padL}" y1="${padT + chartH}" x2="${W - padR}" y2="${padT + chartH}" stroke="#94a3b8" />
        ${bars}
        <!-- Legend -->
        <rect x="${W - 195}" y="4" width="10" height="10" fill="#0d9488" rx="2" />
        <text x="${W - 181}" y="13" font-size="9.5" fill="#334155">健保市場 (億元)</text>
        <rect x="${W - 96}" y="4" width="10" height="10" fill="#38bdf8" rx="2" />
        <text x="${W - 82}" y="13" font-size="9.5" fill="#334155">自費市場 (億元)</text>
      </svg>`;
  }

  /**
   * Build the ordered array of 9 slide descriptors
   */
  function getSlides(deck) {
    const meta = deck.meta || {};
    const total = 9;

    return [
      // 1. Cover & Executive Summary
      {
        id: 'cover',
        shortTitle: '核心摘要',
        notes: deck.executiveSummary?.notes || '',
        render: () => {
          const kpis = (deck.executiveSummary?.kpis || []).slice(0, 4);
          const takeaways = (deck.executiveSummary?.takeaways || []).slice(0, 4);
          const ab = deck.analogBenchmark;
          const isAnalog = Boolean(ab?.isUnlaunchedInTaiwan && ab?.analogDrug);
          return `
            <div class="sl-cover">
              <div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px;">
                  <div class="sl-cover-tag" style="margin-bottom:0;">TAIWAN MARKET ACCESS &amp; HTA BRIEF • ${esc(meta.generatedAt || '')}</div>
                  ${
                    isAnalog
                      ? `<div class="sl-cover-tag" style="margin-bottom:0;background:rgba(251,191,36,0.2);color:#fde68a;border-color:rgba(251,191,36,0.45);">PRE-LAUNCH 台灣未上市 • 標竿類似品：${esc(ab.analogDrug)}</div>`
                      : ''
                  }
                </div>
                <h1>${esc(meta.drugName || '目標藥品市場評估')}</h1>
                ${offlineBanner(meta)}
                <p class="sl-cover-sub">
                  <strong>適應症：</strong>${esc(meta.indication || '')}<br/>
                  <strong>作用機轉：</strong>${esc(meta.moa || '')} ｜ <strong>原廠：</strong>${esc(meta.company || '')}
                </p>
              </div>

              <div class="sl-kpi-row">
                ${kpis
                  .map(
                    (k) => `
                  <div class="sl-kpi-card">
                    <div class="sl-kpi-label">${esc(k.label)}</div>
                    <div class="sl-kpi-val">${esc(k.value)}</div>
                    <div class="sl-kpi-note">${esc(k.note)}</div>
                  </div>`
                  )
                  .join('')}
              </div>

              <div class="sl-cover-takeaways">
                <h4>Executive Takeaways 核心決策洞察</h4>
                <ul>
                  ${takeaways.map((t) => `<li>${esc(t)}</li>`).join('')}
                </ul>
              </div>
            </div>`;
        }
      },

      // 2. Taiwan Market & HTA Overview
      {
        id: 'hta',
        shortTitle: '市場與 HTA 評估',
        notes: deck.marketAndHta?.notes || '',
        render: () => {
          const m = deck.marketAndHta || {};
          const ab = deck.analogBenchmark;
          const isAnalog = Boolean(ab?.isUnlaunchedInTaiwan && ab?.analogDrug);
          return `
            ${buildHeader('01 / MARKET & HTA OVERVIEW', isAnalog ? '台灣市場概況與標竿類似品 (Analog) HTA 推論依據' : '台灣市場概況與健保署／CDE HTA 評估重點', meta.drugName)}
            <div class="sl-body" style="${isAnalog ? 'gap:8px;' : ''}">
              ${offlineBanner(meta)}
              ${
                isAnalog
                  ? `<div class="sl-card" style="background:#fffbeb;border-color:#fde68a;padding:8px 12px;">
                      <div style="font-size:10.5px;color:#92400e;line-height:1.45;">
                        <strong style="color:#b45309;">🔬 台灣未上市成分 — 類似品市場價值推論（Analog：${esc(ab.analogDrug)}｜${esc(ab.analogTaiwanStatus || '台灣已上市')}）：</strong>
                        ${esc(ab.selectionRationale || '')}
                      </div>
                    </div>`
                  : ''
              }
              <div class="sl-grid-2">
                <div class="sl-card">
                  <h3><span class="sl-pill blue">流行病學</span> 台灣疾病負擔與未滿足需求</h3>
                  <ul>
                    ${(m.diseaseBurden || []).map((b) => `<li>${esc(b)}</li>`).join('')}
                  </ul>
                </div>
                <div class="sl-card">
                  <h3><span class="sl-pill">CDE / NHIA</span> 醫療科技評估 (HTA) 關鍵發現</h3>
                  <ul>
                    ${(m.htaFindings || []).map((h) => `<li>${esc(h)}</li>`).join('')}
                  </ul>
                </div>
              </div>
              <div>
                <table class="sl-table">
                  <thead>
                    <tr>
                      <th style="width:18%;">HTA 評估機構</th>
                      <th style="width:26%;">給付決策</th>
                      <th>給付範圍與關鍵條件 (MEA / 限制)</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${(m.intlHta || [])
                      .map(
                        (r) => `
                      <tr class="${/台灣|NHIA|CDE/i.test(r.agency) ? 'is-target' : ''}">
                        <td><strong>${esc(r.agency)}</strong></td>
                        <td>${esc(r.decision)}</td>
                        <td>${esc(r.scope)}</td>
                      </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>
            </div>
            ${buildFooter(meta, 2, total)}`;
        }
      },

      // 3. Patient Funnel
      {
        id: 'funnel',
        shortTitle: '病患漏斗推估',
        notes: deck.patientFunnel?.notes || '',
        render: () => {
          const pf = deck.patientFunnel || {};
          const stages = pf.stages || [];
          const colors = ['#0f172a', '#1e3a8a', '#1d4ed8', '#0284c7', '#0d9488', '#059669'];
          return `
            ${buildHeader('02 / PATIENT FUNNEL', '台灣病患漏斗與目標族群推估 (Patient Funnel)', pf.unit || '人 / 年')}
            <div class="sl-body">
              <div class="sl-grid-65-35">
                <div class="sl-card">
                  <h3><span class="sl-pill">量化漏斗</span> 各層級病患數與轉換率</h3>
                  ${stages.length === 0 ? '<div style="font-size:12px;color:#64748b;padding:10px 0;">資料不足，無法推估：缺少可驗證的母數（可匯入國健署癌登／就醫人數 CSV）。</div>' : ''}
                  <div class="funnel-rows">
                    ${stages
                      .map((s, i) => {
                        const pct = Math.max(8, Math.min(100, Number(s.pctOfTop) || 10));
                        const color = colors[i % colors.length];
                        return `
                          <div class="funnel-row">
                            <div class="funnel-label">${esc(s.stage)}</div>
                            <div class="funnel-bar-track">
                              <div class="funnel-bar-fill" style="width:${pct}%;background:${color};">
                                ${esc(s.pctOfPrev)}
                              </div>
                            </div>
                            <div class="funnel-val">${fmtNum(s.count)} 人</div>
                          </div>`;
                      })
                      .join('')}
                  </div>
                </div>
                <div class="sl-card">
                  <h3><span class="sl-pill blue">推估依據</span> 漏斗關鍵假設與校準</h3>
                  <ul>
                    ${stages.map((s) => `<li><strong>${esc(s.stage.replace(/^\d+\.\s*/, ''))}：</strong>${esc(s.assumption)}</li>`).join('')}
                  </ul>
                  ${
                    pf.govEpiAnchor
                      ? `<div style="margin-top:6px;padding:6px 8px;background:#eff6ff;border:1px solid #bfdbfe;border-radius:5px;font-size:10px;color:#1e40af;line-height:1.4;">
                          <strong>🏛 官方統計母數：</strong>${esc(pf.govEpiAnchor)}
                        </div>`
                      : ''
                  }
                  ${
                    pf.nhiEquivalentPatients
                      ? `<div style="margin-top:6px;padding:6px 8px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:5px;font-size:10px;color:#166534;line-height:1.4;">
                          <strong>📊 等效治療人數（${esc(pf.nhiEquivalentPatients.label)}）：</strong>約 ${fmtNum(pf.nhiEquivalentPatients.equivalentPatients)} 人／年<br/>${esc(pf.nhiEquivalentPatients.formula)}
                        </div>`
                      : ''
                  }
                  ${
                    (pf.keyAssumptions || []).length
                      ? `<div style="margin-top:auto;padding-top:8px;border-top:1px dashed #cbd5e1;font-size:10.5px;color:#475569;">
                          ${pf.keyAssumptions.map((a) => `• ${esc(a)}`).join('<br/>')}
                        </div>`
                      : ''
                  }
                </div>
              </div>
            </div>
            ${buildFooter(meta, 3, total)}`;
        }
      },

      // 4. Treatment Algorithm
      {
        id: 'algorithm',
        shortTitle: '臨床治療路徑',
        notes: deck.treatmentAlgorithm?.notes || '',
        render: () => {
          const ta = deck.treatmentAlgorithm || {};
          const cols = (ta.columns || []).slice(0, 4);
          return `
            ${buildHeader('03 / TREATMENT ALGORITHM', '現行臨床治療路徑與目標藥品定位', ta.guidelineRef || '')}
            <div class="sl-body">
              <div class="algo-flow">
                ${cols
                  .map(
                    (c) => `
                  <div class="algo-col ${c.highlight ? 'highlight' : ''}">
                    <span class="algo-step-badge">${esc(c.line)}</span>
                    <h4>${esc(c.title)}</h4>
                    ${(c.regimens || [])
                      .map(
                        (r) => `
                      <div class="algo-regimen ${r.isTarget ? 'target-drug' : ''}">
                        <div>${esc(r.name)}</div>
                        <div style="font-size:10px;font-weight:400;color:#475569;margin-top:2px;">${esc(r.detail)}</div>
                      </div>`
                      )
                      .join('')}
                    ${c.note ? `<div class="algo-note">${esc(c.note)}</div>` : ''}
                  </div>`
                  )
                  .join('')}
              </div>
            </div>
            ${buildFooter(meta, 4, total)}`;
        }
      },

      // 5. Competitor Landscape
      {
        id: 'competitors',
        shortTitle: '競爭格局矩陣',
        notes: deck.competitorLandscape?.notes || '',
        render: () => {
          const cl = deck.competitorLandscape || {};
          return `
            ${buildHeader('04 / COMPETITOR LANDSCAPE', '競爭格局與台灣健保給付對照矩陣', meta.drugName)}
            <div class="sl-body">
              <div style="flex:1;overflow:hidden;">
                <table class="sl-table">
                  <thead>
                    <tr>
                      <th style="width:15%;">藥品 / 原廠</th>
                      <th style="width:12%;">作用機轉</th>
                      <th style="width:21%;">核心臨床療效</th>
                      <th style="width:17%;">安全性重點</th>
                      <th style="width:17%;">台灣健保現況</th>
                      <th style="width:18%;">差異化定位</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${(cl.competitors || [])
                      .map(
                        (c) => `
                      <tr class="${c.isTarget ? 'is-target' : ''}">
                        <td><strong>${esc(c.drug)}</strong><br/><span style="font-size:10px;color:#64748b;">${esc(c.company)}</span></td>
                        <td>${esc(c.moa)}</td>
                        <td>${esc(c.efficacy)}</td>
                        <td>${esc(c.safety)}</td>
                        <td>${esc(c.nhiStatus)}</td>
                        <td>${esc(c.differentiation)}</td>
                      </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>
              <div class="sl-card" style="background:#f0fdfa;border-color:#99f6e4;padding:8px 14px;gap:4px;">
                <div style="font-size:11px;color:#0f172a;line-height:1.45;">
                  <strong style="color:#0f766e;">競爭態勢洞察：</strong>${esc(cl.strategicInsight || '')}
                </div>
                ${
                  cl.tfdaLicenseSummary
                    ? `<div style="font-size:10.2px;color:#1e40af;line-height:1.4;">
                        <strong>🏛 TFDA 藥證盤點：</strong>${esc(cl.tfdaLicenseSummary)}
                      </div>`
                    : ''
                }
              </div>
            </div>
            ${buildFooter(meta, 5, total)}`;
        }
      },

      // 6. Clinical Pipeline & Evidence
      {
        id: 'pipeline',
        shortTitle: '臨床試驗與文獻',
        notes: deck.clinicalPipeline?.notes || '',
        render: () => {
          const cp = deck.clinicalPipeline || {};
          return `
            ${buildHeader('05 / CLINICAL PIPELINE & EVIDENCE', '關鍵臨床試驗管線與樞紐文獻證據', 'ClinicalTrials.gov & PubMed')}
            <div class="sl-body">
              <div class="sl-grid-65-35">
                <div class="sl-card">
                  <h3><span class="sl-pill blue">ClinicalTrials.gov</span> 關鍵臨床試驗與生命週期擴展</h3>
                  <table class="sl-table" style="font-size:10.5px;">
                    <thead>
                      <tr>
                        <th style="width:18%;">NCT ID</th>
                        <th>試驗名稱</th>
                        <th style="width:14%;">期別</th>
                        <th style="width:18%;">狀態 / 收案</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${(cp.trials || [])
                        .slice(0, 5)
                        .map(
                          (t) => `
                        <tr>
                          <td><strong>${esc(t.nctId)}</strong></td>
                          <td>${esc(t.title)}</td>
                          <td>${esc(t.phase)}</td>
                          <td>${esc(t.status)}<br/><span style="color:#64748b;">N=${esc(t.enrollment)}</span></td>
                        </tr>`
                        )
                        .join('')}
                    </tbody>
                  </table>
                </div>
                <div class="sl-card">
                  <h3><span class="sl-pill">PubMed</span> 樞紐文獻證據</h3>
                  <ul style="font-size:10.5px;">
                    ${(cp.publications || [])
                      .slice(0, 4)
                      .map(
                        (p) => `
                      <li>
                        <strong>${esc(p.journal)} (${esc(p.year)})</strong> — ${esc(p.title)}
                        <span style="color:#64748b;">[PMID: ${esc(p.pmid)}]</span>
                      </li>`
                      )
                      .join('')}
                  </ul>
                  <div style="margin-top:auto;padding:8px 10px;background:#fff;border:1px solid #cbd5e1;border-radius:6px;font-size:10.5px;color:#334155;">
                    <strong style="color:#0f172a;">LCM 佈局摘要：</strong>${esc(cp.lcmSummary || '')}
                  </div>
                </div>
              </div>
            </div>
            ${buildFooter(meta, 6, total)}`;
        }
      },

      // 7. Market Sizing & 5-Year Forecast + NHIA Claims & Price Triangulation
      {
        id: 'sizing',
        shortTitle: '市場規模與健保驗證',
        notes: deck.marketSizing?.notes || '',
        render: () => {
          const ms = deck.marketSizing || {};
          const ab = deck.analogBenchmark;
          const isAnalog = Boolean(ab?.isUnlaunchedInTaiwan && ab?.analogDrug);
          const bench = ms.nhiClaimsBenchmark || null;
          const claims = bench?.yearlyClaims || [];
          const prices = bench?.priceHistory || [];
          const priceSummary = prices.length
            ? prices
                .slice(0, 2)
                .map((p) => `${esc(p.spec || p.code)}: NT$${fmtNum(p.startPrice)}→${fmtNum(p.latestPrice)} (${esc(p.changePct)})`)
                .join(' ｜ ')
            : '';

          return `
            ${buildHeader('06 / MARKET SIZING & NHIA TRIANGULATION', '台灣市場規模預測與健保實際申報／歷年藥價比對', ms.currency || 'NT$ 億元')}
            <div class="sl-body">
              <div class="sl-grid-65-35">
                <div class="sl-card">
                  <h3><span class="sl-pill">5 年 Bottom-Up 預測</span> 健保給付 vs. 自費市場 (${esc(ms.currency || 'NT$ 億元')})</h3>
                  <div style="flex:1;display:flex;align-items:center;justify-content:center;min-height:175px;">
                    ${buildMarketChartSvg(ms.forecast)}
                  </div>
                  <div style="font-size:10px;color:#0f766e;background:#f0fdfa;padding:6px 9px;border-radius:6px;border:1px solid #99f6e4;line-height:1.4;">
                    <strong>${isAnalog ? `類似品 (${esc(ab.analogDrug)}) 推論驗證：` : '三方驗證 (Top-Down 申報 / Bottom-Up / HTA BIA)：'}</strong>${esc(bench?.triangulationNote || ms.biaComparison || '')}
                  </div>
                </div>
                <div class="sl-card" style="gap:7px;">
                  <h3><span class="sl-pill blue">Top-Down 健保實測</span> 歷年申報量 × 給付藥價</h3>
                  ${
                    claims.length > 0
                      ? `<table class="sl-table" style="font-size:9.8px;">
                          <thead>
                            <tr>
                              <th>年度</th>
                              <th>醫令申報量</th>
                              <th>加權健保價</th>
                              <th>表面總額(億)</th>
                            </tr>
                          </thead>
                          <tbody>
                            ${claims
                              .slice(-4)
                              .map(
                                (c) => `
                              <tr>
                                <td><strong>${esc(c.year)}</strong></td>
                                <td>${fmtNum(c.volume)}</td>
                                <td>$${fmtNum(c.avgPrice)}</td>
                                <td><strong>${esc(c.grossRevenueTwd100M)}</strong></td>
                              </tr>`
                              )
                              .join('')}
                          </tbody>
                        </table>`
                      : `<div style="font-size:10px;color:#64748b;background:#fff;padding:6px 8px;border-radius:5px;border:1px dashed #cbd5e1;">未匯入健保署 CSV（可於左側匯入「用藥品項＋申報量」CSV 自動計算實測值）</div>`
                  }
                  ${
                    priceSummary
                      ? `<div style="font-size:9.5px;color:#b45309;background:#fffbeb;padding:5px 7px;border-radius:5px;border:1px solid #fde68a;">
                          <strong>歷年藥價調整：</strong>${priceSummary}
                        </div>`
                      : ''
                  }
                  <div style="font-size:9.8px;background:#fff;border:1px solid #e2e8f0;padding:6px 8px;border-radius:6px;color:#0f172a;font-weight:600;">
                    ${esc(ms.formula || '')}
                  </div>
                  <ul style="font-size:9.6px;line-height:1.4;">
                    ${(ms.assumptions || []).slice(0, 3).map((a) => `<li>${esc(a)}</li>`).join('')}
                  </ul>
                </div>
              </div>
            </div>
            ${buildFooter(meta, 7, total)}`;
        }
      },

      // 8. Risks & Strategic Recommendations
      {
        id: 'strategy',
        shortTitle: '風險與准入策略',
        notes: deck.strategyAndRisks?.notes || '',
        render: () => {
          const sr = deck.strategyAndRisks || {};
          return `
            ${buildHeader('07 / BARRIERS & MARKET ACCESS STRATEGY', '給付障礙、關鍵風險與台灣市場准入策略建議', meta.drugName)}
            <div class="sl-body">
              <div class="sl-grid-2">
                <div class="sl-card" style="background:#fff1f2;border-color:#fecdd3;">
                  <h3><span class="sl-pill rose">關鍵風險</span> 台灣健保准入與商業挑戰</h3>
                  <div style="display:flex;flex-direction:column;gap:10px;margin-top:4px;">
                    ${(sr.barriers || [])
                      .map(
                        (b) => `
                      <div style="background:#fff;border:1px solid #fecdd3;border-radius:6px;padding:10px 12px;">
                        <div style="font-size:12px;font-weight:700;color:#be123c;margin-bottom:3px;">▲ ${esc(b.title)}</div>
                        <div style="font-size:11px;color:#334155;line-height:1.45;">${esc(b.detail)}</div>
                      </div>`
                      )
                      .join('')}
                  </div>
                </div>
                <div class="sl-card" style="background:#f0fdfa;border-color:#99f6e4;">
                  <h3><span class="sl-pill">行動方案</span> 市場准入與商業落地建議</h3>
                  <div style="display:flex;flex-direction:column;gap:10px;margin-top:4px;">
                    ${(sr.recommendations || [])
                      .map(
                        (r) => `
                      <div style="background:#fff;border:1px solid #99f6e4;border-radius:6px;padding:10px 12px;">
                        <div style="font-size:12px;font-weight:700;color:#0f766e;margin-bottom:3px;">✓ ${esc(r.pillar)}</div>
                        <div style="font-size:11px;color:#334155;line-height:1.45;">${esc(r.action)}</div>
                      </div>`
                      )
                      .join('')}
                  </div>
                </div>
              </div>
              ${
                sr.patentLinkageLoe
                  ? `<div class="sl-card" style="background:#fffbeb;border-color:#fde68a;padding:7px 14px;">
                      <div style="font-size:10.8px;color:#92400e;line-height:1.4;">
                        <strong>⚖️ TFDA 西藥專利連結（LOE 預警）：</strong>${esc(sr.patentLinkageLoe)}
                      </div>
                    </div>`
                  : ''
              }
            </div>
            ${buildFooter(meta, 8, total)}`;
        }
      },

      // 9. Sources & Appendix
      {
        id: 'sources',
        shortTitle: '資料來源附錄',
        notes: '本頁彙整所有引用之健保署／CDE HTA 報告、TFDA 仿單、ClinicalTrials.gov 臨床試驗、PubMed 文獻與 Google Search Grounding 來源連結。',
        render: () => {
          const srcs = deck.sources || [];
          return `
            ${buildHeader('08 / REFERENCES & EVIDENCE APPENDIX', '資料來源、HTA 報告與參考文獻', `${srcs.length} 項來源`)}
            <div class="sl-body">
              <div class="sl-card" style="flex:1;overflow:hidden;">
                <table class="sl-table" style="font-size:10.5px;">
                  <thead>
                    <tr>
                      <th style="width:18%;">來源類型</th>
                      <th style="width:52%;">文件／文獻標題</th>
                      <th style="width:30%;">參考連結</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${srcs
                      .slice(0, deck.evidenceIndex ? 6 : 10)
                      .map(
                        (s) => `
                      <tr>
                        <td><span class="sl-pill blue">${esc(s.type || 'Reference')}</span></td>
                        <td>${esc(s.title)}</td>
                        <td style="word-break:break-all;">${
                          s.url
                            ? `<a href="${esc(s.url)}" target="_blank" rel="noopener" style="color:#2563eb;">${esc(s.url.slice(0, 48))}${s.url.length > 48 ? '…' : ''}</a>`
                            : '本地上傳文件'
                        }</td>
                      </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>
              <div style="font-size:10px;color:#64748b;">
                ${buildAuditBlock(deck)}免責聲明：本簡報由 AI Agent 依官方資料（openFDA、ClinicalTrials.gov、PubMed）與使用者上傳檔案製作；標示「模型假設」者為推估，「未查核」「查無資料」表示沒有可驗證來源。正式商業或健保核價決策前請以最新主管機關公告與內部財務模型複核。
              </div>
            </div>
            ${buildFooter(meta, 9, total)}`;
        }
      }
    ];
  }

  return { getSlides };
})();
