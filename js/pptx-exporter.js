/**
 * Native PowerPoint (.pptx) Exporter powered by PptxGenJS
 * Produces a 9-slide 16:9 widescreen executive deck with native charts, tables & speaker notes.
 */
window.PptxExporter = (function () {
  const C = {
    navy: '0F172A',
    navyLight: '1E293B',
    teal: '0D9488',
    tealDark: '0F766E',
    tealSoft: 'F0FDFA',
    tealBorder: '99F6E4',
    sky: '0EA5E9',
    blue: '2563EB',
    slate: '334155',
    muted: '64748B',
    bgCard: 'F8FAFC',
    border: 'CBD5E1',
    white: 'FFFFFF',
    rose: 'BE123C',
    roseSoft: 'FFF1F2',
    roseBorder: 'FECDD3'
  };

  const FONT = 'Microsoft JhengHei';

  function addChrome(slide, kicker, title, meta, slideNum) {
    // Top navy banner
    slide.addShape('rect', { x: 0, y: 0, w: 13.333, h: 0.92, fill: { color: C.navy } });
    // Teal accent strip
    slide.addShape('rect', { x: 0, y: 0.92, w: 13.333, h: 0.05, fill: { color: C.teal } });

    slide.addText(kicker, {
      x: 0.45, y: 0.1, w: 8.5, h: 0.24,
      fontFace: FONT, fontSize: 9, bold: true, color: '2DD4BF'
    });
    slide.addText(title, {
      x: 0.45, y: 0.34, w: 9.8, h: 0.45,
      fontFace: FONT, fontSize: 18, bold: true, color: C.white
    });
    slide.addText(meta.drugName || '', {
      x: 10.2, y: 0.36, w: 2.7, h: 0.36, align: 'right',
      fontFace: FONT, fontSize: 10, color: '94A3B8'
    });

    // Footer
    slide.addShape('line', { x: 0.45, y: 7.05, w: 12.43, h: 0, line: { color: 'E2E8F0', pt: 1 } });
    slide.addText(`PharmaHTA AI • ${meta.drugName || ''} • Taiwan Market Access Assessment${meta.noGroundingBanner && !meta.isDemo ? '（未聯網檢索：僅依上傳檔案與 openFDA／ClinicalTrials／PubMed）' : ''}`, {
      x: 0.45, y: 7.12, w: 10.5, h: 0.28,
      fontFace: FONT, fontSize: 8.5, color: C.muted
    });
    slide.addText(`${slideNum} / 9`, {
      x: 11.8, y: 7.12, w: 1.08, h: 0.28, align: 'right',
      fontFace: FONT, fontSize: 8.5, bold: true, color: C.muted
    });
  }

  function exportDeck(deck) {
    if (typeof window.PptxGenJS === 'undefined') {
      throw new Error('PptxGenJS 程式庫尚未載入完成，請確認網路連線後重試。');
    }

    const pptx = new window.PptxGenJS();
    pptx.layout = 'LAYOUT_WIDE'; // 13.333 x 7.5 in
    const meta = deck.meta || {};
    pptx.author = 'PharmaHTA AI Agent';
    pptx.title = `${meta.drugName || 'Drug'} - Taiwan Market Access & HTA Deck`;
    pptx.subject = meta.indication || '';

    // ==================== SLIDE 1: COVER & EXEC SUMMARY ====================
    {
      const s = pptx.addSlide();
      s.background = { color: C.navy };
      s.addShape('rect', { x: 0, y: 0, w: 0.16, h: 7.5, fill: { color: C.teal } });

      const ab = deck.analogBenchmark;
      const isAnalog = Boolean(ab?.isUnlaunchedInTaiwan && ab?.analogDrug);
      s.addText(
        `TAIWAN MARKET ACCESS & HTA BRIEF  •  ${meta.generatedAt || ''}${isAnalog ? `  •  台灣未上市（標竿類似品：${ab.analogDrug}）` : ''}`,
        {
          x: 0.65, y: 0.5, w: 12.0, h: 0.3,
          fontFace: FONT, fontSize: 10, bold: true, color: isAnalog ? 'FDE68A' : '5EEAD4'
        }
      );
      s.addText(meta.drugName || '目標藥品市場評估', {
        x: 0.65, y: 0.88, w: 12.0, h: 0.72,
        fontFace: FONT, fontSize: 30, bold: true, color: C.white
      });
      s.addText(`適應症：${meta.indication || ''}\n作用機轉：${meta.moa || ''}  ｜  原廠：${meta.company || ''}`, {
        x: 0.65, y: 1.65, w: 11.8, h: 0.85,
        fontFace: FONT, fontSize: 12, color: 'CBD5E1', lineSpacingMultiple: 1.3
      });

      // 4 KPI Cards
      const kpis = (deck.executiveSummary?.kpis || []).slice(0, 4);
      kpis.forEach((k, idx) => {
        const x = 0.65 + idx * 3.05;
        s.addShape('roundRect', {
          x, y: 2.75, w: 2.85, h: 1.45,
          fill: { color: C.navyLight },
          line: { color: '334155', pt: 1 }
        });
        s.addText(k.label || '', {
          x: x + 0.16, y: 2.88, w: 2.53, h: 0.28,
          fontFace: FONT, fontSize: 9.5, color: '94A3B8', bold: true
        });
        const valStr = String(k.value || '');
        const valFont = valStr.length > 15 ? 12.5 : valStr.length > 10 ? 15.5 : 20;
        s.addText(k.value || '', {
          x: x + 0.16, y: 3.16, w: 2.53, h: 0.48,
          fontFace: FONT, fontSize: valFont, bold: true, color: '5EEAD4', valign: 'middle'
        });
        s.addText(k.note || '', {
          x: x + 0.16, y: 3.68, w: 2.53, h: 0.46,
          fontFace: FONT, fontSize: 9, color: 'CBD5E1', valign: 'top'
        });
      });

      // Takeaways box
      s.addShape('roundRect', {
        x: 0.65, y: 4.5, w: 12.0, h: 2.45,
        fill: { color: '162235' },
        line: { color: C.teal, pt: 1.2 }
      });
      s.addText('EXECUTIVE TAKEAWAYS 核心決策洞察', {
        x: 0.88, y: 4.65, w: 11.5, h: 0.3,
        fontFace: FONT, fontSize: 10.5, bold: true, color: '5EEAD4'
      });
      const bullets = (deck.executiveSummary?.takeaways || [])
        .map((t) => (typeof t === 'string' ? t : (t?.detail || t?.text || t?.title || '')))
        .filter(Boolean)
        .map((t) => ({
          text: t,
          options: { bullet: true, fontSize: 11, color: 'E2E8F0', breakLine: true, paraSpaceAfter: 6 }
        }));
      if (bullets.length > 0) {
        s.addText(bullets, { x: 0.88, y: 5.0, w: 11.55, h: 1.85, fontFace: FONT, valign: 'top' });
      }

      if (deck.executiveSummary?.notes) s.addNotes(deck.executiveSummary.notes);
      if (!meta.isDemo && meta.noGroundingBanner) {
        s.addText('⚠ 本簡報未聯網檢索，僅依上傳檔案與 openFDA／ClinicalTrials.gov／PubMed 結果製作；「未查核」「查無資料」「模型假設」皆為刻意標示。', {
          x: 0.65, y: 7.06, w: 12.0, h: 0.3, fontFace: FONT, fontSize: 9, color: 'FDE68A'
        });
      }
    }

    // ==================== SLIDE 2: MARKET & HTA OVERVIEW ====================
    {
      const s = pptx.addSlide();
      const ab = deck.analogBenchmark;
      const isAnalog = Boolean(ab?.isUnlaunchedInTaiwan && ab?.analogDrug);
      addChrome(
        s,
        '01 / MARKET & HTA OVERVIEW',
        isAnalog ? '台灣市場概況與標竿類似品 (Analog) HTA 推論依據' : '台灣市場概況與健保署／CDE HTA 評估重點',
        meta,
        2
      );
      const m = deck.marketAndHta || {};

      let topY = 1.15;
      let cardH = 3.15;
      if (isAnalog) {
        s.addShape('roundRect', { x: 0.45, y: 1.1, w: 12.43, h: 0.86, fill: { color: 'FFFBEB' }, line: { color: 'FDE68A', pt: 1 } });
        s.addText(
          [
            { text: `台灣未上市成分 — 標竿類似品推論（Analog：${ab.analogDrug}｜${ab.analogTaiwanStatus || '台灣已上市'}）：`, options: { bold: true, color: 'B45309' } },
            { text: ab.selectionRationale || '', options: { color: '92400E' } }
          ],
          { x: 0.62, y: 1.15, w: 12.1, h: 0.76, fontFace: FONT, fontSize: 8.6, valign: 'middle' }
        );
        topY = 2.06;
        cardH = 2.35;
      } else if (!meta.isDemo && meta.noGroundingBanner) {
        s.addShape('roundRect', { x: 0.45, y: 1.06, w: 12.43, h: 0.34, fill: { color: 'FFFBEB' }, line: { color: 'FDE68A', pt: 1 } });
        s.addText('⚠ 本簡報未聯網檢索，僅依上傳檔案與 openFDA／ClinicalTrials.gov／PubMed 結果製作；「未查核」「查無資料」「模型假設」皆為刻意標示。', {
          x: 0.6, y: 1.08, w: 12.1, h: 0.3, fontFace: FONT, fontSize: 8.6, color: '92400E', valign: 'middle'
        });
        topY = 1.48;
        cardH = 2.88;
      }

      // Left Card: Disease Burden
      s.addShape('roundRect', { x: 0.45, y: topY, w: 6.05, h: cardH, fill: { color: C.bgCard }, line: { color: C.border, pt: 0.75 } });
      s.addText('台灣疾病負擔與未滿足需求', { x: 0.65, y: topY + 0.1, w: 5.65, h: 0.3, fontFace: FONT, fontSize: 11.5, bold: true, color: C.navy });
      s.addText(
        (m.diseaseBurden || []).map((b) => ({ text: b, options: { bullet: true, fontSize: isAnalog ? 9.0 : 10, color: C.slate, breakLine: true, paraSpaceAfter: 4 } })),
        { x: 0.65, y: topY + 0.44, w: 5.65, h: cardH - 0.52, fontFace: FONT, valign: 'top' }
      );

      // Right Card: CDE/NHIA HTA Findings
      s.addShape('roundRect', { x: 6.8, y: topY, w: 6.08, h: cardH, fill: { color: C.tealSoft }, line: { color: C.tealBorder, pt: 0.75 } });
      s.addText(isAnalog ? `標竿類似品 (${ab.analogDrug}) HTA 關鍵參考` : '健保署 / CDE 醫療科技評估 (HTA) 關鍵發現', { x: 7.0, y: topY + 0.1, w: 5.68, h: 0.3, fontFace: FONT, fontSize: 11.5, bold: true, color: C.tealDark });
      s.addText(
        (m.htaFindings || []).map((h) => ({ text: h, options: { bullet: true, fontSize: isAnalog ? 9.0 : 10, color: C.slate, breakLine: true, paraSpaceAfter: 4 } })),
        { x: 7.0, y: topY + 0.44, w: 5.68, h: cardH - 0.52, fontFace: FONT, valign: 'top' }
      );

      // Bottom Table: International HTA Comparison
      const rows = [
        [
          { text: 'HTA 評估機構', options: { bold: true, color: C.white, fill: { color: C.navy } } },
          { text: '給付決策', options: { bold: true, color: C.white, fill: { color: C.navy } } },
          { text: '給付範圍與關鍵條件 (MEA / 限制)', options: { bold: true, color: C.white, fill: { color: C.navy } } }
        ]
      ];
      (m.intlHta || []).slice(0, 4).forEach((r) => {
        const isTw = /台灣|NHIA|CDE/i.test(r.agency || '');
        const fill = isTw ? { color: C.tealSoft } : { color: C.white };
        rows.push([
          { text: r.agency || '', options: { bold: true, fill } },
          { text: r.decision || '', options: { bold: isTw, fill } },
          { text: r.scope || '', options: { fill } }
        ]);
      });

      s.addTable(rows, {
        x: 0.45, y: 4.5, w: 12.43,
        colW: [2.2, 3.0, 7.23],
        fontFace: FONT, fontSize: 9.5, color: C.slate,
        border: { pt: 0.5, color: 'E2E8F0' },
        margin: [5, 8, 5, 8]
      });

      if (m.notes) s.addNotes(m.notes);
    }

    // ==================== SLIDE 3: PATIENT FUNNEL ====================
    {
      const s = pptx.addSlide();
      addChrome(s, '02 / PATIENT FUNNEL', '台灣病患漏斗與目標族群推估 (Patient Funnel)', meta, 3);
      const pf = deck.patientFunnel || {};
      const stages = pf.stages || [];
      if (stages.length === 0) {
        s.addText('資料不足，無法推估：缺少可驗證的母數（可匯入國健署癌登／就醫人數 CSV）。', { x: 0.6, y: 2.0, w: 7.5, h: 0.6, fontFace: FONT, fontSize: 12, color: C.muted });
      }

      // Native Horizontal Bar Chart (reversed order so stage 1 is at the top)
      if (stages.length > 0) {
        const reversed = [...stages].reverse();
        const chartData = [
          {
            name: `病患人數 (${pf.unit || '人/年'})`,
            labels: reversed.map((st) => st.stage),
            values: reversed.map((st) => Number(st.count) || 0)
          }
        ];
        s.addChart(pptx.ChartType.bar, chartData, {
          x: 0.45, y: 1.2, w: 7.9, h: 5.55,
          barDir: 'bar',
          chartColors: [C.teal],
          showLegend: false,
          showValue: true,
          dataLabelPosition: 'outEnd',
          dataLabelColor: C.navy,
          dataLabelFontFace: FONT,
          dataLabelFontSize: 9.5,
          catAxisLabelFontFace: FONT,
          catAxisLabelFontSize: 9,
          valAxisLabelFontSize: 8.5,
          valGridLine: { color: 'E2E8F0', style: 'dash' }
        });
      }

      // Right Card: Assumptions & Breakdown
      s.addShape('roundRect', { x: 8.55, y: 1.2, w: 4.33, h: 5.55, fill: { color: C.bgCard }, line: { color: C.border, pt: 0.75 } });
      s.addText('各層級推估假設與校準依據', { x: 8.75, y: 1.35, w: 3.95, h: 0.32, fontFace: FONT, fontSize: 11.5, bold: true, color: C.navy });

      const assumptionBullets = [
        ...(pf.govEpiAnchor
          ? [{ text: `【官方統計母數】${pf.govEpiAnchor}`, options: { bullet: false, bold: true, fontSize: 8.8, color: C.blue, breakLine: true, paraSpaceAfter: 6 } }]
          : []),
        ...(pf.nhiEquivalentPatients
          ? [{ text: `【${pf.nhiEquivalentPatients.label}】等效治療人數約 ${Number(pf.nhiEquivalentPatients.equivalentPatients).toLocaleString('en-US')} 人／年（${pf.nhiEquivalentPatients.formula}）`, options: { bullet: false, bold: true, fontSize: 8.6, color: '166534', breakLine: true, paraSpaceAfter: 6 } }]
          : []),
        ...stages.map((st) => ({
          text: `${st.stage.replace(/^\d+\.\s*/, '')} (${st.pctOfPrev})：${st.assumption}`,
          options: { bullet: true, fontSize: 9.0, color: C.slate, breakLine: true, paraSpaceAfter: 4 }
        })),
        ...(pf.keyAssumptions || []).map((a) => ({
          text: a,
          options: { bullet: true, fontSize: 8.8, color: C.tealDark, breakLine: true, paraSpaceAfter: 4 }
        }))
      ];
      s.addText(assumptionBullets, { x: 8.75, y: 1.75, w: 3.95, h: 4.85, fontFace: FONT, valign: 'top' });

      if (pf.notes) s.addNotes(pf.notes);
    }

    // ==================== SLIDE 4: TREATMENT ALGORITHM ====================
    {
      const s = pptx.addSlide();
      addChrome(s, '03 / TREATMENT ALGORITHM', '現行臨床治療路徑與目標藥品定位', meta, 4);
      const ta = deck.treatmentAlgorithm || {};

      s.addText(`依據：${ta.guidelineRef || ''}`, {
        x: 0.45, y: 1.08, w: 12.4, h: 0.28,
        fontFace: FONT, fontSize: 9.5, italic: true, color: C.muted
      });

      const cols = (ta.columns || []).slice(0, 4);
      const colW = 2.94;
      const gap = 0.22;
      cols.forEach((col, idx) => {
        const x = 0.45 + idx * (colW + gap);
        s.addShape('roundRect', {
          x, y: 1.45, w: colW, h: 5.38,
          fill: { color: col.highlight ? C.tealSoft : C.bgCard },
          line: { color: col.highlight ? C.teal : C.border, pt: col.highlight ? 1.5 : 0.75 }
        });

        // Step badge
        s.addShape('roundRect', {
          x: x + 0.14, y: 1.58, w: 2.0, h: 0.28,
          fill: { color: col.highlight ? C.teal : C.slate }
        });
        s.addText(col.line || '', {
          x: x + 0.14, y: 1.58, w: 2.0, h: 0.28, align: 'center',
          fontFace: FONT, fontSize: 8.5, bold: true, color: C.white
        });

        s.addText(col.title || '', {
          x: x + 0.14, y: 1.94, w: colW - 0.28, h: 0.34,
          fontFace: FONT, fontSize: 12, bold: true, color: C.navy
        });

        // Regimen boxes
        let curY = 2.36;
        (col.regimens || []).slice(0, 4).forEach((reg) => {
          const boxH = 0.88;
          s.addShape('roundRect', {
            x: x + 0.14, y: curY, w: colW - 0.28, h: boxH,
            fill: { color: reg.isTarget ? 'CCFBF1' : C.white },
            line: { color: reg.isTarget ? C.teal : 'E2E8F0', pt: reg.isTarget ? 1.2 : 0.6 }
          });
          s.addText(
            [
              { text: `${reg.name || ''}\n`, options: { bold: true, fontSize: 9.2, color: C.navy } },
              { text: reg.detail || '', options: { fontSize: 8.2, color: C.slate } }
            ],
            { x: x + 0.2, y: curY + 0.05, w: colW - 0.4, h: boxH - 0.1, fontFace: FONT, valign: 'top' }
          );
          curY += boxH + 0.1;
        });

        if (col.note) {
          s.addText(col.note, {
            x: x + 0.14, y: 6.22, w: colW - 0.28, h: 0.55,
            fontFace: FONT, fontSize: 8.2, color: C.muted, valign: 'bottom'
          });
        }
      });

      if (ta.notes) s.addNotes(ta.notes);
    }

    // ==================== SLIDE 5: COMPETITOR LANDSCAPE ====================
    {
      const s = pptx.addSlide();
      addChrome(s, '04 / COMPETITOR LANDSCAPE', '競爭格局與台灣健保給付對照矩陣', meta, 5);
      const cl = deck.competitorLandscape || {};

      const rows = [
        [
          { text: '藥品 / 原廠', options: { bold: true, color: C.white, fill: { color: C.navy } } },
          { text: '作用機轉', options: { bold: true, color: C.white, fill: { color: C.navy } } },
          { text: '核心臨床療效', options: { bold: true, color: C.white, fill: { color: C.navy } } },
          { text: '安全性重點', options: { bold: true, color: C.white, fill: { color: C.navy } } },
          { text: '台灣健保現況', options: { bold: true, color: C.white, fill: { color: C.navy } } },
          { text: '差異化定位', options: { bold: true, color: C.white, fill: { color: C.navy } } }
        ]
      ];
      (cl.competitors || []).slice(0, 5).forEach((c) => {
        const fill = c.isTarget ? { color: C.tealSoft } : { color: C.white };
        rows.push([
          { text: `${c.drug || ''}\n(${c.company || ''})`, options: { bold: true, fill } },
          { text: c.moa || '', options: { fill } },
          { text: c.efficacy || '', options: { fill } },
          { text: c.safety || '', options: { fill } },
          { text: c.nhiStatus || '', options: { fill } },
          { text: c.differentiation || '', options: { fill } }
        ]);
      });

      s.addTable(rows, {
        x: 0.45, y: 1.18, w: 12.43,
        colW: [1.85, 1.45, 2.65, 2.05, 2.15, 2.28],
        fontFace: FONT, fontSize: 8.8, color: C.slate,
        border: { pt: 0.5, color: 'E2E8F0' },
        margin: [5, 6, 5, 6]
      });

      s.addShape('roundRect', {
        x: 0.45, y: 5.82, w: 12.43, h: 1.08,
        fill: { color: C.tealSoft },
        line: { color: C.tealBorder, pt: 1 }
      });
      const compFooterRuns = [
        { text: '競爭態勢洞察：', options: { bold: true, color: C.tealDark } },
        { text: cl.strategicInsight || '', options: { color: C.navy } }
      ];
      if (cl.tfdaLicenseSummary) {
        compFooterRuns.push(
          { text: '\nTFDA 藥證盤點：', options: { bold: true, color: C.blue } },
          { text: cl.tfdaLicenseSummary, options: { color: C.slate } }
        );
      }
      s.addText(compFooterRuns, { x: 0.65, y: 5.88, w: 12.03, h: 0.96, fontFace: FONT, fontSize: 9.2, valign: 'middle' });

      if (cl.notes) s.addNotes(cl.notes);
    }

    // ==================== SLIDE 6: CLINICAL PIPELINE & EVIDENCE ====================
    {
      const s = pptx.addSlide();
      addChrome(s, '05 / CLINICAL PIPELINE & EVIDENCE', '關鍵臨床試驗管線與樞紐文獻證據', meta, 6);
      const cp = deck.clinicalPipeline || {};

      // Left: Trials Table
      s.addText('ClinicalTrials.gov 關鍵臨床試驗', { x: 0.45, y: 1.15, w: 7.8, h: 0.3, fontFace: FONT, fontSize: 11.5, bold: true, color: C.navy });
      const tRows = [
        [
          { text: 'NCT ID', options: { bold: true, color: C.white, fill: { color: C.navy } } },
          { text: '試驗名稱', options: { bold: true, color: C.white, fill: { color: C.navy } } },
          { text: '期別', options: { bold: true, color: C.white, fill: { color: C.navy } } },
          { text: '狀態 / 收案', options: { bold: true, color: C.white, fill: { color: C.navy } } }
        ]
      ];
      (cp.trials || []).slice(0, 5).forEach((t) => {
        tRows.push([
          { text: t.nctId || '', options: { bold: true } },
          { text: t.title || '' },
          { text: t.phase || '' },
          { text: `${t.status || ''}\nN=${t.enrollment || 'N/A'}` }
        ]);
      });

      s.addTable(tRows, {
        x: 0.45, y: 1.5, w: 7.85,
        colW: [1.45, 3.85, 1.05, 1.5],
        fontFace: FONT, fontSize: 8.6, color: C.slate,
        border: { pt: 0.5, color: 'E2E8F0' },
        margin: [4, 5, 4, 5]
      });

      // Right: PubMed & LCM Summary
      s.addShape('roundRect', { x: 8.5, y: 1.18, w: 4.38, h: 5.65, fill: { color: C.bgCard }, line: { color: C.border, pt: 0.75 } });
      s.addText('PubMed 樞紐文獻證據', { x: 8.7, y: 1.32, w: 3.98, h: 0.3, fontFace: FONT, fontSize: 11.5, bold: true, color: C.navy });

      const pubBullets = (cp.publications || []).slice(0, 4).map((p) => ({
        text: `${p.journal || ''} (${p.year || ''}) — ${p.title || ''} [PMID: ${p.pmid || ''}]`,
        options: { bullet: true, fontSize: 8.8, color: C.slate, breakLine: true, paraSpaceAfter: 6 }
      }));
      s.addText(pubBullets, { x: 8.7, y: 1.68, w: 3.98, h: 3.4, fontFace: FONT, valign: 'top' });

      s.addShape('roundRect', { x: 8.68, y: 5.2, w: 4.02, h: 1.45, fill: { color: C.white }, line: { color: C.tealBorder, pt: 1 } });
      s.addText(
        [
          { text: '生命週期管理 (LCM) 摘要：\n', options: { bold: true, color: C.tealDark, fontSize: 9.5 } },
          { text: cp.lcmSummary || '', options: { color: C.slate, fontSize: 8.8 } }
        ],
        { x: 8.8, y: 5.28, w: 3.78, h: 1.3, fontFace: FONT, valign: 'top' }
      );

      if (cp.notes) s.addNotes(cp.notes);
    }

    // ==================== SLIDE 7: MARKET SIZING & NHIA CLAIMS TRIANGULATION ====================
    {
      const s = pptx.addSlide();
      addChrome(s, '06 / MARKET SIZING & NHIA TRIANGULATION', '台灣市場規模預測與健保實際申報／歷年藥價比對', meta, 7);
      const ms = deck.marketSizing || {};
      const fc = ms.forecast || [];
      const bench = ms.nhiClaimsBenchmark || null;
      const claims = bench?.yearlyClaims || [];
      const prices = bench?.priceHistory || [];
      if (fc.length === 0) {
        s.addText('資料不足，無法推估：缺少可驗證的漏斗、年藥費或滲透率。', { x: 0.6, y: 2.4, w: 7.2, h: 0.6, fontFace: FONT, fontSize: 12, color: C.muted });
      }

      if (fc.length > 0) {
        const chartData = [
          {
            name: '健保給付市場 (NT$ 億元)',
            labels: fc.map((d) => `${d.year}\n(${d.patients}人)`),
            values: fc.map((d) => Number(d.nhiRevenue) || 0)
          },
          {
            name: '自費市場 (NT$ 億元)',
            labels: fc.map((d) => `${d.year}\n(${d.patients}人)`),
            values: fc.map((d) => Number(d.selfPayRevenue) || 0)
          }
        ];

        s.addChart(pptx.ChartType.bar, chartData, {
          x: 0.45, y: 1.18, w: 7.55, h: 4.45,
          barDir: 'col',
          barGrouping: 'stacked',
          chartColors: [C.teal, C.sky],
          showLegend: true,
          legendPos: 't',
          legendFontFace: FONT,
          legendFontSize: 9,
          showValue: true,
          dataLabelFormatCode: '0.0',
          dataLabelColor: C.white,
          dataLabelFontSize: 8.5,
          catAxisLabelFontFace: FONT,
          catAxisLabelFontSize: 8.5,
          valAxisLabelFontSize: 8.5,
          valGridLine: { color: 'E2E8F0', style: 'dash' }
        });
      }

      // Bottom Triangulation / BIA Comparison Box
      s.addShape('roundRect', { x: 0.45, y: 5.75, w: 7.55, h: 1.12, fill: { color: C.tealSoft }, line: { color: C.tealBorder, pt: 1 } });
      s.addText(
        [
          { text: '三方交叉驗證 (Top-Down 申報 / Bottom-Up / CDE BIA)：', options: { bold: true, color: C.tealDark } },
          { text: bench?.triangulationNote || ms.biaComparison || '', options: { color: C.navy } }
        ],
        { x: 0.62, y: 5.82, w: 7.22, h: 0.98, fontFace: FONT, fontSize: 8.8, valign: 'middle' }
      );

      // Right Card: Top-Down NHIA Claims & Price Table + Bottom-Up Assumptions
      s.addShape('roundRect', { x: 8.2, y: 1.18, w: 4.68, h: 5.69, fill: { color: C.bgCard }, line: { color: C.border, pt: 0.75 } });
      s.addText('Top-Down 健保歷年申報量 × 給付藥價', { x: 8.38, y: 1.3, w: 4.32, h: 0.28, fontFace: FONT, fontSize: 10.5, bold: true, color: C.navy });

      let nextY = 1.64;
      if (claims.length > 0) {
        const cRows = [
          [
            { text: '年度', options: { bold: true, color: C.white, fill: { color: C.navy } } },
            { text: '醫令申報量', options: { bold: true, color: C.white, fill: { color: C.navy } } },
            { text: '加權價', options: { bold: true, color: C.white, fill: { color: C.navy } } },
            { text: '表面額(億)', options: { bold: true, color: C.white, fill: { color: C.navy } } }
          ]
        ];
        claims.slice(-4).forEach((c) => {
          cRows.push([
            { text: String(c.year || ''), options: { bold: true } },
            { text: Number(c.volume || 0).toLocaleString('en-US') },
            { text: `$${Number(c.avgPrice || 0).toLocaleString('en-US')}` },
            { text: String(c.grossRevenueTwd100M ?? ''), options: { bold: true, color: C.tealDark } }
          ]);
        });
        s.addTable(cRows, {
          x: 8.38, y: nextY, w: 4.32,
          colW: [0.75, 1.35, 1.07, 1.15],
          fontFace: FONT, fontSize: 8.2, color: C.slate,
          border: { pt: 0.5, color: 'E2E8F0' },
          margin: [3, 4, 3, 4]
        });
        nextY += 1.55;
      } else {
        s.addShape('roundRect', { x: 8.38, y: nextY, w: 4.32, h: 0.66, fill: { color: 'F1F5F9' }, line: { color: C.border, pt: 0.75 } });
        s.addText('未匯入健保署 CSV（防幻覺機制已鎖定不捏造歷年申報數據；可於左側 2B 區匯入 CSV 自動帶入實測值）', { x: 8.48, y: nextY + 0.03, w: 4.12, h: 0.6, fontFace: FONT, fontSize: 8, color: C.muted, valign: 'middle' });
        nextY += 0.76;
      }

      if (prices.length > 0) {
        const pLine = prices
          .slice(0, 2)
          .map((p) => `${p.spec || p.code}: $${p.startPrice}→$${p.latestPrice} (${p.changePct})`)
          .join('\n');
        s.addShape('roundRect', { x: 8.38, y: nextY, w: 4.32, h: 0.65, fill: { color: 'FFFBEB' }, line: { color: 'FDE68A', pt: 0.75 } });
        s.addText(`歷年藥價調整：\n${pLine}`, { x: 8.48, y: nextY + 0.04, w: 4.12, h: 0.58, fontFace: FONT, fontSize: 7.8, color: 'B45309', valign: 'middle' });
        nextY += 0.75;
      }

      s.addText('Bottom-Up 推估公式與核心假設', { x: 8.38, y: nextY, w: 4.32, h: 0.26, fontFace: FONT, fontSize: 10, bold: true, color: C.navy });
      nextY += 0.28;

      s.addShape('roundRect', { x: 8.38, y: nextY, w: 4.32, h: 0.62, fill: { color: C.white }, line: { color: C.border, pt: 0.6 } });
      s.addText(ms.formula || '', { x: 8.48, y: nextY + 0.04, w: 4.12, h: 0.54, fontFace: FONT, fontSize: 8.2, bold: true, color: C.navy, valign: 'middle' });
      nextY += 0.7;

      s.addText(
        (ms.assumptions || []).slice(0, 3).map((a) => ({ text: a, options: { bullet: true, fontSize: 8.4, color: C.slate, breakLine: true, paraSpaceAfter: 4 } })),
        { x: 8.38, y: nextY, w: 4.32, h: Math.max(1.2, 6.75 - nextY), fontFace: FONT, valign: 'top' }
      );

      if (ms.notes) s.addNotes(ms.notes);
    }

    // ==================== SLIDE 8: RISKS & STRATEGIC RECOMMENDATIONS ====================
    {
      const s = pptx.addSlide();
      addChrome(s, '07 / BARRIERS & MARKET ACCESS STRATEGY', '給付障礙、關鍵風險與台灣市場准入策略建議', meta, 8);
      const sr = deck.strategyAndRisks || {};

      // Left: Risks / Barriers
      const cardH = sr.patentLinkageLoe ? 4.95 : 5.6;
      const itemGap = sr.patentLinkageLoe ? 1.38 : 1.55;
      const itemH = sr.patentLinkageLoe ? 1.24 : 1.38;

      s.addShape('roundRect', { x: 0.45, y: 1.2, w: 6.05, h: cardH, fill: { color: C.roseSoft }, line: { color: C.roseBorder, pt: 1 } });
      s.addText('▲ 台灣健保准入與商業挑戰', { x: 0.68, y: 1.32, w: 5.6, h: 0.34, fontFace: FONT, fontSize: 12.5, bold: true, color: C.rose });

      (sr.barriers || []).slice(0, 3).forEach((b, idx) => {
        const y = 1.78 + idx * itemGap;
        s.addShape('roundRect', { x: 0.68, y, w: 5.58, h: itemH, fill: { color: C.white }, line: { color: C.roseBorder, pt: 0.75 } });
        s.addText(
          [
            { text: `${b.title || ''}\n`, options: { bold: true, fontSize: 10, color: C.rose } },
            { text: b.detail || '', options: { fontSize: 9.2, color: C.slate } }
          ],
          { x: 0.85, y: y + 0.08, w: 5.25, h: itemH - 0.14, fontFace: FONT, valign: 'top' }
        );
      });

      // Right: Actionable Recommendations
      s.addShape('roundRect', { x: 6.8, y: 1.2, w: 6.08, h: cardH, fill: { color: C.tealSoft }, line: { color: C.tealBorder, pt: 1 } });
      s.addText('✓ 市場准入與商業落地行動方案', { x: 7.03, y: 1.32, w: 5.6, h: 0.34, fontFace: FONT, fontSize: 12.5, bold: true, color: C.tealDark });

      (sr.recommendations || []).slice(0, 3).forEach((r, idx) => {
        const y = 1.78 + idx * itemGap;
        s.addShape('roundRect', { x: 7.03, y, w: 5.62, h: itemH, fill: { color: C.white }, line: { color: C.tealBorder, pt: 0.75 } });
        s.addText(
          [
            { text: `${r.pillar || ''}\n`, options: { bold: true, fontSize: 10, color: C.tealDark } },
            { text: r.action || '', options: { fontSize: 9.2, color: C.slate } }
          ],
          { x: 7.2, y: y + 0.08, w: 5.28, h: itemH - 0.14, fontFace: FONT, valign: 'top' }
        );
      });

      if (sr.patentLinkageLoe) {
        s.addShape('roundRect', { x: 0.45, y: 6.26, w: 12.43, h: 0.65, fill: { color: 'FFFBEB' }, line: { color: 'FDE68A', pt: 1 } });
        s.addText(
          [
            { text: 'TFDA 西藥專利連結（LOE 預警）：', options: { bold: true, color: 'B45309' } },
            { text: sr.patentLinkageLoe, options: { color: '92400E' } }
          ],
          { x: 0.65, y: 6.3, w: 12.03, h: 0.56, fontFace: FONT, fontSize: 9.2, valign: 'middle' }
        );
      }

      if (sr.notes) s.addNotes(sr.notes);
    }

    // ==================== SLIDE 9: SOURCES & APPENDIX ====================
    {
      const s = pptx.addSlide();
      addChrome(s, '08 / REFERENCES & EVIDENCE APPENDIX', '資料來源、HTA 報告與參考文獻', meta, 9);

      const sRows = [
        [
          { text: '來源類型', options: { bold: true, color: C.white, fill: { color: C.navy } } },
          { text: '文件／文獻標題', options: { bold: true, color: C.white, fill: { color: C.navy } } },
          { text: '參考連結', options: { bold: true, color: C.white, fill: { color: C.navy } } }
        ]
      ];
      (deck.sources || []).slice(0, deck.evidenceIndex ? 6 : 10).forEach((src) => {
        sRows.push([
          { text: src.type || 'Reference', options: { bold: true, color: C.blue } },
          { text: src.title || '' },
          { text: src.url ? src.url : '本地上傳文件', options: { color: C.muted, fontSize: 8 } }
        ]);
      });

      s.addTable(sRows, {
        x: 0.45, y: 1.2, w: 12.43,
        colW: [2.1, 6.53, 3.8],
        fontFace: FONT, fontSize: 8.6, color: C.slate,
        border: { pt: 0.5, color: 'E2E8F0' },
        margin: [4, 6, 4, 6]
      });

      {
        const rep = deck.validationReport;
        const ev = deck.evidenceIndex || [];
        if (rep || ev.length) {
          const st = (rep && rep.stats) || {};
          const ex = ((rep && rep.items) || []).slice(0, 3).map((i) => `${i.path}（${i.reason}）`).join('；');
          s.addText(
            `證據編號：${ev.map((e) => e.id).join('、') || '（無）'}\n驗證攔截摘要：檢查 ${st.checked || 0} 項，通過 ${st.kept || 0}，替換為「查無資料」${st.replaced || 0}，刪除無來源句子 ${st.removed || 0}${ex ? '\n例：' + ex : ''}`,
            { x: 0.45, y: 5.45, w: 12.43, h: 0.95, fontFace: FONT, fontSize: 8.4, color: C.slate, fill: { color: 'F1F5F9' }, valign: 'top' }
          );
        }
      }

      s.addText(
        '免責聲明：本簡報由 PharmaHTA AI Agent 依官方資料（openFDA、ClinicalTrials.gov、PubMed）與使用者上傳檔案製作；標示「模型假設」者為推估，「未查核」「查無資料」表示沒有可驗證來源。正式商業或健保核價決策前請以最新主管機關公告與內部財務模型複核。',
        { x: 0.45, y: 6.52, w: 12.43, h: 0.42, fontFace: FONT, fontSize: 8.2, color: C.muted }
      );
    }

    const safeFileName = (meta.genericName || meta.drugName || 'Pharma_HTA_Deck')
      .replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]+/g, '_')
      .slice(0, 40);
    return pptx.writeFile({ fileName: `${safeFileName}_Taiwan_HTA_Market_Deck.pptx` });
  }

  return { exportDeck };
})();
