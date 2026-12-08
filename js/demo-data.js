/**
 * Canonical Deck Data Schema + Pre-loaded Taiwan NHIA HTA Demo Case
 * Drug: Osimertinib (Tagrisso) — EGFR-mutated NSCLC (Taiwan)
 */
window.DEMO_DECK_DATA = {
  meta: {
    drugName: 'Osimertinib (Tagrisso / 泰格莎)',
    genericName: 'Osimertinib mesylate',
    brandName: 'Tagrisso',
    company: 'AstraZeneca',
    indication: 'EGFR 突變局部晚期或轉移性非小細胞肺癌 (NSCLC) 及早期術後輔助治療',
    moa: '第三代不可逆 EGFR-TKI（同時抑制 EGFR 敏感性突變 Ex19del/L858R 與 T790M 抗藥突變，具優異中樞神經系統穿透力）',
    generatedAt: '2026-12-08',
    isDemo: true
  },
  executiveSummary: {
    kpis: [
      { label: '台灣年度目標病患', value: '3,850 人', note: '1L 晚期 EGFR+ NSCLC 健保給付適用估算' },
      { label: '第 5 年預估市場規模', value: 'NT$ 48.2 億', note: '含 1L 擴增給付與術後輔助 (ADAURA)' },
      { label: '健保給付現況', value: '已納給付 (MEA)', note: '涵蓋 1L Ex19del/L858R、2L T790M 及術後輔助' },
      { label: '核心臨床優勢', value: 'mOS 38.6 月', note: 'FLAURA 顯著優於 1G TKI (HR 0.80)，腦轉移保護佳' }
    ],
    takeaways: [
      '台灣肺腺癌 EGFR 突變盛行率高達 50–55%（遠高於歐美 10–15%），使台灣成為第三代 EGFR-TKI 亞太關鍵高價值市場。',
      'CDE HTA 報告指出 Osimertinib 在 1L 及腦轉移控制具顯著相對療效，但因單價較高，健保署透過藥品給付協議（MEA / 價量協議）控管財務衝擊。',
      '2024–2026 年健保給付已逐步放寬至 1L 廣泛 EGFR 突變（不限腦轉移與 Ex19del）及術後輔助治療，成為未來 5 年市場規模成長主引擎。',
      '主要競爭威脅來自 Amivantamab + Lazertinib (MARIPOSA) 與 Osimertinib + 化療 (FLAURA2) 併用策略，以及未來專利到期後的學名藥壓力。'
    ],
    notes: '本頁總結 Osimertinib 在台灣市場的商業與市場准入定位。重點在於強調台灣高 EGFR 突變率帶來的龐大病患基數，以及健保給付放寬對 5 年營收曲線的直接拉動。'
  },
  marketAndHta: {
    diseaseBurden: [
      '依據衛福部國健署癌症登記報告，肺癌長年高居台灣癌症死因第一位，每年新診斷個案約 17,000 人。',
      '其中非小細胞肺癌 (NSCLC) 約佔 85%，肺腺癌佔比超過 70%，且不吸菸女性比例高。',
      '台灣肺腺癌病患約 50–55% 帶有 EGFR 突變（Exon 19 deletion 與 Exon 21 L858R 合計約佔 85–90%）。',
      '約 60–65% 病患確診時已為第 IIIB–IV 期局部晚期或轉移性階段，且約 25–30% 合併腦轉移風險。'
    ],
    htaFindings: [
      '【臨床相對療效】CDE HTA 採納 FLAURA 與 AURA3 隨機對照試驗：1L mPFS 18.9 vs. 10.2 個月 (HR 0.46)，CNS PFS 顯著優於 1G TKI。',
      '【經濟評估】原始申請藥價下 ICER 高於台灣常見願付閾值 (1–3x GDP/capita)，CDE 建議透過秘密折讓與財務分攤協議 (MEA) 降低實質藥費。',
      '【財務衝擊 BIA】CDE 推估 1L 擴大給付後第 1 至第 5 年淨藥費衝擊約 NT$ 12 億至 NT$ 35 億／年（扣除取代 1G/2G TKI 藥費後）。',
      '【給付演進】自早期僅限 2L T790M → 1L Ex19del 且無腦轉移限制 → 2024 年起進一步納入 1L L858R 與早期術後輔助治療。'
    ],
    intlHta: [
      { agency: '英國 NICE', decision: '推薦給付 (含商業折讓 PAS)', scope: '1L EGFR+ 晚期 NSCLC、2L T790M 及 Stage IB–IIIA 術後輔助' },
      { agency: '加拿大 CDA-AMC', decision: '有條件推薦 (需降價)', scope: '1L EGFR+ NSCLC 與 ADAURA 術後輔助，要求實質降價達成本效益' },
      { agency: '澳洲 PBAC', decision: '納入 PBS 給付 (RSA)', scope: '透過 Risk Sharing Arrangement 控管 1L 與輔助治療年度支出上限' },
      { agency: '台灣 NHIA / CDE', decision: '納入健保給付 (MEA)', scope: '透過價量與還款協議逐步放寬 1L 全適應症及術後輔助給付' }
    ],
    notes: '本頁整合台灣健保署 PBRS 共擬會議與 CDE HTA 報告核心結論，並與 NICE、CDA-AMC、PBAC 國際 HTA 決策並列對照，凸顯 MEA 是台灣高價標靶藥獲准擴大給付的關鍵機制。'
  },
  patientFunnel: {
    unit: '人 / 年',
    stages: [
      { stage: '1. 台灣年度新發肺癌病患', count: 17000, pctOfPrev: '100%', pctOfTop: 100, assumption: '國健署癌症登記年報推估' },
      { stage: '2. 非小細胞肺癌 (NSCLC)', count: 14450, pctOfPrev: '85%', pctOfTop: 85, assumption: 'NSCLC 佔整體肺癌約 85%' },
      { stage: '3. 晚期 / 轉移性 (Stage IIIB–IV)', count: 9390, pctOfPrev: '65%', pctOfTop: 55, assumption: '確診時晚期比例約 65%' },
      { stage: '4. 完成基因檢測且 EGFR 陽性', count: 4700, pctOfPrev: '50%', pctOfTop: 28, assumption: '檢測率 ~92% × 台灣 EGFR+ 盛行率 ~54%' },
      { stage: '5. 符合健保 1L 給付條件族群', count: 3850, pctOfPrev: '82%', pctOfTop: 23, assumption: '排除不適合 TKI、罕見突變或臨床試驗收案' },
      { stage: '6. 預估接受 Osimertinib 治療', count: 2770, pctOfPrev: '72%', pctOfTop: 16, assumption: '給付全面放寬後 1L 市佔率達 70–75%' }
    ],
    keyAssumptions: [
      '基數來源：衛生福利部國民健康署最新癌症登記年報與健保申報資料庫 (NHIRD) 推估。',
      'EGFR 檢測率：台灣醫學中心及區域醫院針對非鱗狀 NSCLC 之 EGFR 檢測覆蓋率已達 90% 以上（含健保給付 NGS 推動）。',
      '此外，早期 Stage IB–IIIA 術後輔助治療 (ADAURA) 每年另新增約 800–1,000 位潛在符合資格病患。'
    ],
    govEpiAnchor: '官方流行病學基準（國健署癌症登記年報）：台灣肺、支氣管及氣管惡性腫瘤年度新發約 17,000 人（Stage IIIB–IV 約 65%）。',
    notes: '病患漏斗採 Top-Down 流行病學架構並以 CDE HTA BIA 之目標病患推估進行校準。最終 1L 實際接受 Osimertinib 治療約 2,770 人／年，若加計 2L T790M 與術後輔助，整體年治療族群超過 3,600 人。'
  },
  treatmentAlgorithm: {
    guidelineRef: '參考 NCCN NSCLC Guidelines (v2025/2026)、台灣肺癌學會治療共識及健保署給付規定第 9 節',
    columns: [
      {
        line: 'Diagnostic / Staging',
        title: '確診與分子檢測',
        highlight: false,
        regimens: [
          { name: '病理確診 NSCLC + 分期評估', detail: '含腦部 MRI 排除 CNS 轉移', isTarget: false },
          { name: '必做基因檢測 (健保給付單基因 / NGS)', detail: 'EGFR (Ex19del, L858R, Ex20ins)、ALK、ROS1、MET、PD-L1', isTarget: false }
        ],
        note: '2024 年起健保納入次世代基因定序 (NGS) 給付，大幅縮短檢測等待時間。'
      },
      {
        line: '1L First-Line (EGFR+)',
        title: '一線標準治療',
        highlight: true,
        regimens: [
          { name: '★ Osimertinib 單藥（首選 SoC）', detail: 'NCCN Category 1 首選；台灣健保已給付 Ex19del / L858R', isTarget: true },
          { name: 'Osimertinib + 化療 (FLAURA2)', detail: '高腫瘤負荷或合併腦轉移之強化選擇（化療併行）', isTarget: true },
          { name: 'Amivantamab + Lazertinib (MARIPOSA)', detail: '新興雙標靶方案，目前以自費／專案為主', isTarget: false },
          { name: '1G/2G EGFR-TKI (Afatinib / Gefitinib / Erlotinib)', detail: '仍具健保給付，常用於特定考量或經濟替代', isTarget: false }
        ],
        note: 'Osimertinib 憑藉 mOS 優勢與低毒性，穩居 1L 霸主地位。'
      },
      {
        line: '2L Post-TKI Progression',
        title: '二線抗藥後治療',
        highlight: false,
        regimens: [
          { name: '若 1L 為 1G/2G TKI → 檢測 T790M', detail: 'T790M(+) 轉用 Osimertinib（健保給付）', isTarget: true },
          { name: '若 1L 為 Osimertinib → 再切片/液態切片', detail: '偵測 MET 擴增、C797S 或小細胞轉型', isTarget: false },
          { name: 'Amivantamab + 含鉑化療 (MARIPOSA-2)', detail: '無可標靶抗藥突變時之新一代標準選項', isTarget: false },
          { name: '含鉑雙藥化療 ± 抗血管新生 / IO', detail: '健保常規給付基礎方案', isTarget: false }
        ],
        note: 'Osimertinib 抗藥後之精準二線市場正成為新藥兵家必爭之地。'
      },
      {
        line: 'Early Stage (IB–IIIA)',
        title: '早期術後輔助治療',
        highlight: true,
        regimens: [
          { name: '手術切除 + 輔助化療 (視分期)', detail: 'Stage IB–IIIA EGFR+ 完全切除病患', isTarget: false },
          { name: '★ Osimertinib 輔助治療 3 年 (ADAURA)', detail: '5 年 OS 88% vs. 78% (HR 0.49)；健保已納入給付', isTarget: true }
        ],
        note: '早期肺癌篩檢 (LDCT) 普及將持續擴大早期術後輔助市場。'
      }
    ],
    notes: '治療路徑清楚呈現 Osimertinib 已從早期二線 (T790M) 成功上移至一線標準治療，並進一步延伸至早期術後輔助治療，形成完整的生命週期護城河。'
  },
  competitorLandscape: {
    competitors: [
      {
        drug: 'Osimertinib (Tagrisso)',
        company: 'AstraZeneca',
        moa: '3G EGFR-TKI',
        efficacy: '1L mPFS 18.9m / mOS 38.6m (FLAURA)；CNS 穿透率高',
        safety: 'Gr≥3 AE ~34%；腹瀉、皮疹較 2G 輕微；需留意 ILD / QTc',
        nhiStatus: '健保給付 (1L / 2L T790M / 術後輔助)，附 MEA',
        differentiation: '療效、CNS 保護與耐受性最佳平衡，臨床證據最完整',
        isTarget: true
      },
      {
        drug: 'Afatinib (Giotrif)',
        company: 'Boehringer Ingelheim',
        moa: '2G 不可逆 ErbB 抑制劑',
        efficacy: '1L mPFS ~11–13m；對罕見突變 (G719X/S768I/L861Q) 有效',
        safety: 'Gr≥3 腹瀉、甲溝炎與口腔炎比例較高，常需調降劑量',
        nhiStatus: '健保全面給付 1L，藥價較低',
        differentiation: '罕見 EGFR 突變利基市場與成本優勢',
        isTarget: false
      },
      {
        drug: 'Dacomitinib (Vizimpro)',
        company: 'Pfizer',
        moa: '2G 不可逆 EGFR-TKI',
        efficacy: '1L mPFS 14.7m / mOS 34.1m (ARCHER 1050，排除腦轉移)',
        safety: '皮疹、腹瀉與甲溝炎發生率高，約 66% 需減量',
        nhiStatus: '健保給付 1L',
        differentiation: '無腦轉移 L858R 亞群具 OS 優勢，但副作用限制使用',
        isTarget: false
      },
      {
        drug: 'Amivantamab + Lazertinib',
        company: 'Johnson & Johnson',
        moa: 'EGFR-MET 雙抗 + 3G TKI',
        efficacy: '1L mPFS 23.7m vs. Osimertinib 16.6m (MARIPOSA, HR 0.70)',
        safety: '輸注反應 (IRR)、VTE 血栓風險與皮膚毒性顯著較高',
        nhiStatus: '自費／申請中（高藥價組合，健保准入挑戰大）',
        differentiation: '頭對頭擊敗 Osimertinib PFS，但給藥便利性與毒性為門檻',
        isTarget: false
      },
      {
        drug: 'Erlotinib / Gefitinib',
        company: 'Roche / AZ / 學名藥',
        moa: '1G 可逆 EGFR-TKI',
        efficacy: '1L mPFS ~9–11m；CNS 控制力較弱',
        safety: '整體耐受性佳，肝功能異常與皮疹可控',
        nhiStatus: '健保全面給付，藥價最低（多款學名藥）',
        differentiation: '低價基礎選擇，或搭配抗血管新生 (Ramucirumab/Bevacizumab)',
        isTarget: false
      }
    ],
    strategicInsight: 'Osimertinib 在「單藥口服便利性 × 優異腦轉移控制 × 低毒性 × 健保給付完整度」上具備最強綜合壁壘；未來 2–3 年最需防禦的是 J&J 的 MARIPOSA 併用方案（特別是高風險亞群）以及皮下注射劑型 (SC) 問世後的便利性提升。',
    tfdaLicenseSummary: 'TFDA 許可證盤點：Osimertinib 目前有效藥證 2 張（40mg / 80mg，AstraZeneca 原廠獨佔，尚無同成分學名藥持證）；1G/2G 競品已有多款學名藥核准。',
    notes: '競品矩陣涵蓋 1G/2G 既有健保標靶藥與新一代雙標靶挑戰者，直接對照療效、安全性與台灣健保給付現況。'
  },
  clinicalPipeline: {
    trials: [
      { nctId: 'NCT04035486', title: 'FLAURA2: Osimertinib + Platinum-Pemetrexed vs Osimertinib in 1L EGFRm NSCLC', phase: 'Phase 3', status: 'Active, not recruiting', sponsor: 'AstraZeneca', enrollment: '557' },
      { nctId: 'NCT02511106', title: 'ADAURA: Osimertinib Adjuvant Therapy in Stage IB-IIIA EGFRm NSCLC', phase: 'Phase 3', status: 'Active, not recruiting', sponsor: 'AstraZeneca', enrollment: '682' },
      { nctId: 'NCT03521154', title: 'LAURA: Osimertinib After Chemoradiation in Unresectable Stage III EGFRm NSCLC', phase: 'Phase 3', status: 'Active, not recruiting', sponsor: 'AstraZeneca', enrollment: '216' },
      { nctId: 'NCT04487080', title: 'MARIPOSA: Amivantamab + Lazertinib vs Osimertinib in 1L EGFRm NSCLC', phase: 'Phase 3', status: 'Active, not recruiting', sponsor: 'Janssen', enrollment: '1074' },
      { nctId: 'NCT03944772', title: 'ORCHARD: Biomarker-Directed Platform Study Post-1L Osimertinib Progression', phase: 'Phase 2', status: 'Recruiting', sponsor: 'AstraZeneca', enrollment: '250' }
    ],
    publications: [
      { pmid: '31751012', title: 'Overall Survival with Osimertinib in Untreated, EGFR-Mutated Advanced NSCLC (FLAURA)', journal: 'N Engl J Med', year: '2020' },
      { pmid: '37272535', title: 'Overall Survival with Osimertinib in Resected EGFR-Mutated NSCLC (ADAURA)', journal: 'N Engl J Med', year: '2023' },
      { pmid: '37937763', title: 'Osimertinib with or without Chemotherapy in EGFR-Mutated Advanced NSCLC (FLAURA2)', journal: 'N Engl J Med', year: '2023' },
      { pmid: '38828946', title: 'Osimertinib after Chemoradiotherapy in Stage III EGFR-Mutated NSCLC (LAURA)', journal: 'N Engl J Med', year: '2024' }
    ],
    lcmSummary: 'AstraZeneca 透過「前移（ADAURA 早期、LAURA 不可切除三期）＋ 併用（FLAURA2 化療、SAVANNAH/SAFFRON 併 Savolitinib 克服 MET 抗藥）」完整佈局生命週期管理 (LCM)，持續拉高競爭門檻。',
    notes: '本頁呈現關鍵樞紐試驗與生命週期擴展佈局。實際執行 Live Agent 時，這些試驗與文獻將直接由 ClinicalTrials.gov API v2 與 PubMed 即時抓取。'
  },
  marketSizing: {
    currency: 'NT$ 億元 (TWD 100M)',
    formula: '年市場規模 = 目標符合族群 × 治療率 × 預估市佔率 × 年均藥費（考量 MEA 折讓與平均治療期間 DoT ~16–18 月）',
    assumptions: [
      '健保核定藥價參考：約 NT$ 4,000–4,500 / 錠（每日一錠，年藥費表面約 NT$ 145–165 萬；MEA 實質淨價約折讓 25–35%）',
      '年均有效治療月數：考量新發與跨年延續治療 (Prevalent + Incident cohort)，每位在治病患年均淨藥費以 NT$ 110–125 萬估算',
      '成長動能：Y1–Y3 受惠 1L 全面給付放寬與早期術後輔助 (ADAURA) 滲透；Y4–Y5 併入 LAURA 三期維持治療，但逐步面臨競品分食'
    ],
    forecast: [
      { year: 'Year 1 (2026)', patients: 2650, nhiRevenue: 31.2, selfPayRevenue: 3.8, totalRevenue: 35.0 },
      { year: 'Year 2 (2027)', patients: 3100, nhiRevenue: 36.8, selfPayRevenue: 3.4, totalRevenue: 40.2 },
      { year: 'Year 3 (2028)', patients: 3480, nhiRevenue: 41.5, selfPayRevenue: 3.0, totalRevenue: 44.5 },
      { year: 'Year 4 (2029)', patients: 3720, nhiRevenue: 44.1, selfPayRevenue: 2.8, totalRevenue: 46.9 },
      { year: 'Year 5 (2030)', patients: 3850, nhiRevenue: 45.6, selfPayRevenue: 2.6, totalRevenue: 48.2 }
    ],
    biaComparison: '對照 CDE HTA 財務衝擊分析 (BIA)：本模型預估 5 年累計健保總藥費約 NT$ 199 億（若扣除取代既有 1G/2G TKI 每年約 NT$ 6–8 億之節省，淨健保財務衝擊約 NT$ 160 億，與 HTA 推估區間高度一致）。',
    nhiClaimsBenchmark: {
      dataSource: '健保署公開藥價與申報量對照範例 (NHIA Benchmark)',
      priceHistory: [
        { code: 'BC26863100', spec: 'Tagrisso 80mg 膜衣錠', startPrice: 5476, latestPrice: 4180, changePct: '-23.7%', period: '2020-04 ~ 現行' },
        { code: 'BC26862100', spec: 'Tagrisso 40mg 膜衣錠', startPrice: 4928, latestPrice: 3820, changePct: '-22.5%', period: '2020-04 ~ 現行' }
      ],
      yearlyClaims: [
        { year: '2022', volume: 512000, avgPrice: 4820, grossRevenueTwd100M: 24.7 },
        { year: '2023', volume: 635000, avgPrice: 4510, grossRevenueTwd100M: 28.6 },
        { year: '2024', volume: 782000, avgPrice: 4290, grossRevenueTwd100M: 33.5 },
        { year: '2025', volume: 895000, avgPrice: 4180, grossRevenueTwd100M: 37.4 }
      ],
      triangulationNote: '健保表面申報總額 (Top-Down) 2025 年達 NT$ 37.4 億（歷年藥價累計調降 ~23.7%）；扣除 MEA 秘密還款折讓 20–30% 後，實質淨藥費與本模型 Year 1 健保推估 (NT$ 31.2 億) 高度吻合。'
    },
    notes: '本頁提供 Bottom-Up 市場規模推估，同時與健保歷年實際申報量 × 給付價格 (Top-Down) 及 CDE HTA BIA 進行三方交叉驗證。'
  },
  strategyAndRisks: {
    barriers: [
      { title: '健保總額預算與 MEA 還款壓力', detail: '因台灣 EGFR+ 病患量極大，藥費擴張易觸發健保年度藥價調整 (DET) 與 MEA 價量上限。' },
      { title: '新興併用方案之臨床與價格競爭', detail: 'MARIPOSA (Amivantamab + Lazertinib) 具備 PFS 領先數據，一旦切入高風險 1L 亞群將侵蝕市佔。' },
      { title: '精準檢測周轉時間 (TAT) 落差', detail: '部分區域醫院 NGS 檢測報告等待期長，可能導致急症病患先啟用傳統 1G/2G TKI 或化療。' }
    ],
    recommendations: [
      { pillar: 'Market Access / 健保策略', action: '針對 LAURA (Stage III 不可切除) 與 FLAURA2 併用提出差異化 MEA 分層折讓，以「總額可預測性」換取快速納入給付。' },
      { pillar: 'Diagnostics / 檢測生態', action: '結合健保 NGS 政策推動液態切片與快速 EGFR 檢測流程，確保確診後 7–10 天內即啟動最佳 1L 治療。' },
      { pillar: 'Medical & Commercial / 臨床定位', action: '強化台灣真實世界證據 (RWE) 與腦轉移／亞洲人亞群數據，凸顯單藥口服便利性與較低毒性管理成本，防禦雙標靶競爭。' }
    ],
    patentLinkageLoe: 'TFDA 西藥專利連結（LOE 預警）：核心化合物專利預計 2032 年前後屆滿（目前無 P4 學名藥挑戰），未來 5 年預測期內尚無同成分學名藥懸崖衝擊。',
    notes: '總結台灣市場准入核心風險與三大落地行動方案，協助管理層制定下一階段的健保談判與商業推廣策略。'
  },
  sources: [
    { type: 'NHIA / CDE HTA', title: '財團法人醫藥品查驗中心 (CDE) — Osimertinib (Tagrisso) 醫療科技評估報告與給付擴增評估', url: 'https://www.cde.org.tw/HTA/' },
    { type: 'NHIA', title: '衛福部中央健康保險署 — 全民健康保險藥物給付項目及支付標準（第 9 節抗癌瘤藥物）', url: 'https://www.nhi.gov.tw/' },
    { type: 'ClinicalTrials.gov', title: 'NCT04035486 (FLAURA2), NCT02511106 (ADAURA), NCT03521154 (LAURA), NCT04487080 (MARIPOSA)', url: 'https://clinicaltrials.gov/study/NCT04035486' },
    { type: 'PubMed', title: 'Ramalingam SS et al. Overall Survival with Osimertinib in Untreated, EGFR-Mutated Advanced NSCLC. NEJM 2020 (PMID: 31751012)', url: 'https://pubmed.ncbi.nlm.nih.gov/31751012/' },
    { type: 'PubMed', title: 'Tsuboi M et al. Overall Survival with Osimertinib in Resected EGFR-Mutated NSCLC (ADAURA). NEJM 2023 (PMID: 37272535)', url: 'https://pubmed.ncbi.nlm.nih.gov/37272535/' }
  ]
};
