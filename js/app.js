/**
 * PharmaHTA AI — Main UI Controller
 */
(function () {
  const STORAGE_KEY_API = 'pharma_hta_gemini_api_key';
  const STORAGE_KEY_MODEL = 'pharma_hta_gemini_model';

  const state = {
    pdfFiles: [],
    currentDeck: null,
    slides: [],
    currentIndex: 0,
    isRunning: false
  };

  // DOM refs
  const $ = (id) => document.getElementById(id);
  const els = {
    form: $('agentForm'),
    drugInput: $('drugInput'),
    indicationInput: $('indicationInput'),
    dropZone: $('dropZone'),
    pdfInput: $('pdfInput'),
    fileList: $('fileList'),
    srcHta: $('srcHta'),
    srcGuidelines: $('srcGuidelines'),
    srcTrials: $('srcTrials'),
    srcPubmed: $('srcPubmed'),
    apiKeyInput: $('apiKeyInput'),
    btnToggleKey: $('btnToggleKey'),
    modelSelect: $('modelSelect'),
    btnGenerate: $('btnGenerate'),
    btnLoadDemo: $('btnLoadDemo'),
    btnWelcomeDemo: $('btnWelcomeDemo'),
    btnExportJson: $('btnExportJson'),
    btnDownloadPptx: $('btnDownloadPptx'),

    welcomeView: $('welcomeView'),
    progressView: $('progressView'),
    progressTitle: $('progressTitle'),
    stepList: $('stepList'),
    agentLog: $('agentLog'),

    deckView: $('deckView'),
    deckBadge: $('deckBadge'),
    deckTitleMeta: $('deckTitleMeta'),
    slideCanvas: $('slideCanvas'),
    slideCounter: $('slideCounter'),
    btnPrevSlide: $('btnPrevSlide'),
    btnNextSlide: $('btnNextSlide'),
    btnToggleNotes: $('btnToggleNotes'),
    notesPanel: $('notesPanel'),
    speakerNotesText: $('speakerNotesText'),
    sourceCount: $('sourceCount'),
    sourcesList: $('sourcesList'),
    thumbStrip: $('thumbStrip'),
    toast: $('toast')
  };

  let toastTimer = null;
  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 3200);
  }

  function showView(viewName) {
    els.welcomeView.classList.toggle('hidden', viewName !== 'welcome');
    els.progressView.classList.toggle('hidden', viewName !== 'progress');
    els.deckView.classList.toggle('hidden', viewName !== 'deck');
  }

  // ---------- Local Storage for API Key & Model ----------
  function initSettings() {
    const savedKey = localStorage.getItem(STORAGE_KEY_API);
    if (savedKey) els.apiKeyInput.value = savedKey;
    const savedModel = localStorage.getItem(STORAGE_KEY_MODEL);
    const validModels = Array.from(els.modelSelect.options).map((o) => o.value);
    if (savedModel && validModels.includes(savedModel)) {
      els.modelSelect.value = savedModel;
    } else {
      els.modelSelect.value = 'gemini-2.5-flash';
      localStorage.setItem(STORAGE_KEY_MODEL, 'gemini-2.5-flash');
    }

    els.apiKeyInput.addEventListener('change', () => {
      localStorage.setItem(STORAGE_KEY_API, els.apiKeyInput.value.trim());
    });
    els.modelSelect.addEventListener('change', () => {
      localStorage.setItem(STORAGE_KEY_MODEL, els.modelSelect.value);
    });
    els.btnToggleKey.addEventListener('click', () => {
      els.apiKeyInput.type = els.apiKeyInput.type === 'password' ? 'text' : 'password';
    });
  }

  // ---------- Quick Drug Chips ----------
  function initChips() {
    document.querySelectorAll('.chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        els.drugInput.value = btn.dataset.drug || '';
        els.indicationInput.value = btn.dataset.indication || '';
      });
    });
  }

  // ---------- PDF Drag & Drop ----------
  function renderFileList() {
    els.fileList.innerHTML = '';
    state.pdfFiles.forEach((file, idx) => {
      const li = document.createElement('li');
      li.className = 'file-item';
      li.innerHTML = `
        <span class="file-item-name" title="${file.name}">📄 ${file.name}</span>
        <span class="file-item-meta">${(file.size / 1024 / 1024).toFixed(2)} MB</span>
        <button type="button" class="file-remove" data-idx="${idx}" title="移除">✕</button>`;
      li.querySelector('.file-remove').addEventListener('click', () => {
        state.pdfFiles.splice(idx, 1);
        renderFileList();
      });
      els.fileList.appendChild(li);
    });
  }

  function addPdfFiles(fileList) {
    const incoming = Array.from(fileList || []).filter(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
    );
    if (incoming.length === 0) {
      showToast('請上傳 PDF 格式之 HTA 報告檔案');
      return;
    }
    state.pdfFiles.push(...incoming);
    renderFileList();
  }

  function initDropZone() {
    els.dropZone.addEventListener('click', () => els.pdfInput.click());
    els.dropZone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        els.pdfInput.click();
      }
    });
    els.pdfInput.addEventListener('change', (e) => {
      addPdfFiles(e.target.files);
      els.pdfInput.value = '';
    });
    els.dropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      els.dropZone.classList.add('dragover');
    });
    els.dropZone.addEventListener('dragleave', () => els.dropZone.classList.remove('dragover'));
    els.dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      els.dropZone.classList.remove('dragover');
      addPdfFiles(e.dataTransfer.files);
    });
  }

  // ---------- Progress Helpers ----------
  function resetProgress(drugName) {
    els.progressTitle.textContent = `正在為「${drugName}」進行台灣 HTA 與市場評估...`;
    els.agentLog.innerHTML = '';
    els.stepList.querySelectorAll('.agent-step').forEach((li) => {
      li.classList.remove('active', 'done', 'error');
      li.querySelector('.step-status').textContent = '等待中';
    });
  }

  function updateStep(stepKey, status) {
    const li = els.stepList.querySelector(`[data-step="${stepKey}"]`);
    if (!li) return;
    li.classList.remove('active', 'done', 'error');
    li.classList.add(status);
    const labelMap = { active: '執行中…', done: '已完成 ✓', error: '發生錯誤' };
    li.querySelector('.step-status').textContent = labelMap[status] || status;
  }

  function appendLog(msg, level = 'info') {
    const now = new Date().toTimeString().slice(0, 8);
    const div = document.createElement('div');
    const cls = level === 'ok' ? 'log-line-ok' : level === 'warn' ? 'log-line-warn' : level === 'err' ? 'log-line-err' : '';
    div.innerHTML = `<span class="log-line-time">[${now}]</span><span class="${cls}">${msg}</span>`;
    els.agentLog.appendChild(div);
    els.agentLog.scrollTop = els.agentLog.scrollHeight;
  }

  // ---------- Deck Rendering & Navigation ----------
  function loadDeck(deckData) {
    state.currentDeck = deckData;
    state.slides = window.SlideRenderer.getSlides(deckData);
    state.currentIndex = 0;

    const isDemo = Boolean(deckData.meta?.isDemo);
    els.deckBadge.textContent = isDemo ? 'DEMO 範例簡報' : 'LIVE AGENT 生成';
    els.deckBadge.classList.toggle('demo', isDemo);
    els.deckTitleMeta.textContent = `${deckData.meta?.drugName || ''} — ${deckData.meta?.indication || ''}`;

    els.btnExportJson.disabled = false;
    els.btnDownloadPptx.disabled = false;

    // Render sources list
    const srcs = deckData.sources || [];
    els.sourceCount.textContent = String(srcs.length);
    els.sourcesList.innerHTML = srcs
      .map((s) =>
        s.url
          ? `<li><strong>[${s.type}]</strong> <a href="${s.url}" target="_blank" rel="noopener">${s.title}</a></li>`
          : `<li><strong>[${s.type}]</strong> ${s.title}</li>`
      )
      .join('');

    // Render thumbnail strip
    els.thumbStrip.innerHTML = '';
    state.slides.forEach((sl, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'thumb-btn';
      btn.innerHTML = `<div class="thumb-num">SLIDE 0${idx + 1}</div><div class="thumb-title">${sl.shortTitle}</div>`;
      btn.addEventListener('click', () => goToSlide(idx));
      els.thumbStrip.appendChild(btn);
    });

    showView('deck');
    goToSlide(0);
  }

  function goToSlide(idx) {
    if (!state.slides.length) return;
    state.currentIndex = Math.max(0, Math.min(state.slides.length - 1, idx));
    const slide = state.slides[state.currentIndex];
    els.slideCanvas.innerHTML = slide.render();
    els.slideCounter.textContent = `${state.currentIndex + 1} / ${state.slides.length}`;
    els.speakerNotesText.textContent = slide.notes || '（本頁無額外講者備忘稿）';

    els.btnPrevSlide.disabled = state.currentIndex === 0;
    els.btnNextSlide.disabled = state.currentIndex === state.slides.length - 1;

    els.thumbStrip.querySelectorAll('.thumb-btn').forEach((btn, i) => {
      btn.classList.toggle('active', i === state.currentIndex);
    });
  }

  // ---------- Form Submit (Run Live Agent) ----------
  async function handleGenerate(e) {
    e.preventDefault();
    if (state.isRunning) return;

    const drugName = els.drugInput.value.trim();
    const indication = els.indicationInput.value.trim();
    const apiKey = els.apiKeyInput.value.trim();
    const model = els.modelSelect.value;

    if (!drugName) {
      showToast('請先輸入目標藥品或成分名稱');
      return;
    }
    if (!apiKey) {
      showToast('請輸入 Gemini API Key，或先點擊「載入範例簡報」預覽');
      els.apiKeyInput.focus();
      return;
    }

    localStorage.setItem(STORAGE_KEY_API, apiKey);
    localStorage.setItem(STORAGE_KEY_MODEL, model);

    state.isRunning = true;
    els.btnGenerate.disabled = true;
    showView('progress');
    resetProgress(drugName);

    try {
      const deckData = await window.AgentEngine.run({
        drugName,
        indication,
        pdfFiles: state.pdfFiles,
        sourcesConfig: {
          hta: els.srcHta.checked,
          guidelines: els.srcGuidelines.checked,
          trials: els.srcTrials.checked,
          pubmed: els.srcPubmed.checked
        },
        apiKey,
        model,
        onStep: updateStep,
        onLog: appendLog
      });

      setTimeout(() => {
        loadDeck(deckData);
        showToast('✅ 9 頁市場評估簡報已生成！可直接預覽或下載 .pptx');
      }, 450);
    } catch (err) {
      appendLog(`錯誤：${err.message}`, 'err');
      showToast(`生成失敗：${err.message}`);
    } finally {
      state.isRunning = false;
      els.btnGenerate.disabled = false;
    }
  }

  // ---------- Export Actions ----------
  async function handleDownloadPptx() {
    if (!state.currentDeck) return;
    try {
      els.btnDownloadPptx.disabled = true;
      showToast('正在產生原生 PowerPoint (.pptx) 檔案...');
      await window.PptxExporter.exportDeck(state.currentDeck);
      showToast('✅ PowerPoint (.pptx) 已下載完成！');
    } catch (err) {
      showToast(`匯出失敗：${err.message}`);
    } finally {
      els.btnDownloadPptx.disabled = false;
    }
  }

  function handleExportJson() {
    if (!state.currentDeck) return;
    const blob = new Blob([JSON.stringify(state.currentDeck, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(state.currentDeck.meta?.genericName || 'pharma_hta_deck').replace(/\s+/g, '_')}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('已匯出結構化 JSON 資料');
  }

  // ---------- Init ----------
  function init() {
    initSettings();
    initChips();
    initDropZone();

    els.form.addEventListener('submit', handleGenerate);
    els.btnLoadDemo.addEventListener('click', () => {
      loadDeck(window.DEMO_DECK_DATA);
      showToast('已載入 Osimertinib (Tagrisso) 台灣健保 HTA 範例簡報');
    });
    els.btnWelcomeDemo.addEventListener('click', () => {
      loadDeck(window.DEMO_DECK_DATA);
      showToast('已載入 Osimertinib (Tagrisso) 台灣健保 HTA 範例簡報');
    });

    els.btnPrevSlide.addEventListener('click', () => goToSlide(state.currentIndex - 1));
    els.btnNextSlide.addEventListener('click', () => goToSlide(state.currentIndex + 1));
    els.btnToggleNotes.addEventListener('click', () => els.notesPanel.classList.toggle('hidden'));
    els.btnDownloadPptx.addEventListener('click', handleDownloadPptx);
    els.btnExportJson.addEventListener('click', handleExportJson);

    // Keyboard slide navigation
    document.addEventListener('keydown', (e) => {
      if (els.deckView.classList.contains('hidden')) return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      if (e.key === 'ArrowRight') goToSlide(state.currentIndex + 1);
      if (e.key === 'ArrowLeft') goToSlide(state.currentIndex - 1);
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
