/**
 * PharmaHTA AI — Main UI Controller
 */
(function () {
  const STORAGE_KEY_PROVIDER = 'pharma_hta_provider';
  const STORAGE_KEY_LOCAL_URL = 'pharma_hta_local_url';
  const STORAGE_KEY_API_PREFIX = 'pharma_hta_api_key_';
  const STORAGE_KEY_MODEL_PREFIX = 'pharma_hta_model_';

  const PROVIDER_CONFIG = {
    groq: {
      label: 'Groq API Key（免費・免綁卡）',
      link: 'https://console.groq.com/keys',
      placeholder: 'gsk_...',
      models: [
        { value: 'llama-3.3-70b-versatile', label: 'llama-3.3-70b-versatile（推薦）' },
        { value: 'meta-llama/llama-4-scout-17b-16e-instruct', label: 'llama-4-scout-17b-16e-instruct' },
        { value: 'qwen/qwen3-32b', label: 'qwen3-32b（中文佳）' }
      ]
    },
    openrouter: {
      label: 'OpenRouter API Key（免費・免綁卡）',
      link: 'https://openrouter.ai/keys',
      placeholder: 'sk-or-v1-...',
      models: [
        { value: 'openrouter/free', label: 'openrouter/free（自動路由可用免費模型）' }
      ]
    },
    local: {
      label: '本機模型（無需 API Key）',
      link: 'https://ollama.com/',
      placeholder: '',
      models: [
        { value: 'qwen2.5:7b', label: 'qwen2.5:7b（請按「偵測可用模型」讀取本機清單）' },
        { value: 'llama3.1:8b', label: 'llama3.1:8b' }
      ]
    },
    gemini: {
      label: 'Google Gemini API Key',
      link: 'https://aistudio.google.com/apikey',
      placeholder: 'AIza...',
      models: [
        { value: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
        { value: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite' },
        { value: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' }
      ]
    }
  };

  const state = {
    pdfFiles: [],
    nhiCsvFiles: [],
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
    csvDropZone: $('csvDropZone'),
    csvInput: $('csvInput'),
    csvFileList: $('csvFileList'),
    srcHta: $('srcHta'),
    srcGuidelines: $('srcGuidelines'),
    srcTrials: $('srcTrials'),
    srcPubmed: $('srcPubmed'),
    providerSelect: $('providerSelect'),
    localUrlGroup: $('localUrlGroup'),
    localUrlInput: $('localUrlInput'),
    apiKeyGroup: $('apiKeyGroup'),
    apiKeyLabel: $('apiKeyLabel'),
    apiKeyLink: $('apiKeyLink'),
    apiKeyInput: $('apiKeyInput'),
    btnToggleKey: $('btnToggleKey'),
    btnRefreshModels: $('btnRefreshModels'),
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

  function populateModelOptions(models, provider) {
    if (!models || models.length === 0) return;
    els.modelSelect.innerHTML = models
      .map((m) => `<option value="${m.value}">${m.label}</option>`)
      .join('');
    const savedModel = localStorage.getItem(STORAGE_KEY_MODEL_PREFIX + provider);
    if (savedModel && models.some((m) => m.value === savedModel)) {
      els.modelSelect.value = savedModel;
    } else {
      els.modelSelect.value = models[0].value;
    }
  }

  async function refreshModels(silent = false) {
    const provider = els.providerSelect.value;
    const apiKey = els.apiKeyInput.value.trim();
    const localBaseUrl = els.localUrlInput.value.trim();
    if ((provider === 'groq' || provider === 'gemini') && !apiKey) {
      if (!silent) showToast('請先貼上 API Key 再偵測可用模型');
      return;
    }
    try {
      els.btnRefreshModels.textContent = '偵測中...';
      const list = await window.AgentEngine.listAvailableModels({ provider, apiKey, localBaseUrl });
      if (list.length > 0) {
        populateModelOptions(list, provider);
        if (!silent) showToast(`✅ 已偵測到 ${list.length} 個可用模型`);
      } else if (!silent) {
        showToast('未偵測到可用模型，請確認金鑰或本機服務已啟動');
      }
    } catch (err) {
      if (!silent) showToast(`偵測失敗：${err.message}`);
    } finally {
      els.btnRefreshModels.textContent = '🔄 偵測可用模型';
    }
  }

  // ---------- Local Storage for Provider, API Key & Model ----------
  function applyProviderUI(provider) {
    const cfg = PROVIDER_CONFIG[provider] || PROVIDER_CONFIG.groq;
    const isLocal = provider === 'local';
    els.localUrlGroup.classList.toggle('hidden', !isLocal);
    els.apiKeyGroup.classList.toggle('hidden', isLocal);

    els.apiKeyLabel.textContent = cfg.label;
    els.apiKeyLink.href = cfg.link;
    els.apiKeyInput.placeholder = cfg.placeholder;
    els.apiKeyInput.value =
      localStorage.getItem(STORAGE_KEY_API_PREFIX + provider) ||
      (provider === 'gemini' ? localStorage.getItem('pharma_hta_gemini_api_key') || '' : '');

    populateModelOptions(cfg.models, provider);
    // Auto-detect live models silently if key is present or provider is openrouter/local
    if (provider === 'openrouter' || provider === 'local' || els.apiKeyInput.value.trim()) {
      refreshModels(true);
    }
  }

  function initSettings() {
    const savedLocalUrl = localStorage.getItem(STORAGE_KEY_LOCAL_URL);
    if (savedLocalUrl) els.localUrlInput.value = savedLocalUrl;

    const savedProvider = localStorage.getItem(STORAGE_KEY_PROVIDER);
    if (savedProvider && PROVIDER_CONFIG[savedProvider]) {
      els.providerSelect.value = savedProvider;
    }
    applyProviderUI(els.providerSelect.value);

    els.providerSelect.addEventListener('change', () => {
      const p = els.providerSelect.value;
      localStorage.setItem(STORAGE_KEY_PROVIDER, p);
      applyProviderUI(p);
    });
    els.localUrlInput.addEventListener('change', () => {
      localStorage.setItem(STORAGE_KEY_LOCAL_URL, els.localUrlInput.value.trim());
      refreshModels(true);
    });
    els.apiKeyInput.addEventListener('change', () => {
      localStorage.setItem(STORAGE_KEY_API_PREFIX + els.providerSelect.value, els.apiKeyInput.value.trim());
      refreshModels(true);
    });
    els.btnRefreshModels.addEventListener('click', () => refreshModels(false));
    els.modelSelect.addEventListener('change', () => {
      localStorage.setItem(STORAGE_KEY_MODEL_PREFIX + els.providerSelect.value, els.modelSelect.value);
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

  // ---------- NHIA Open Data CSV Drag & Drop ----------
  function renderCsvFileList() {
    els.csvFileList.innerHTML = '';
    state.nhiCsvFiles.forEach((file, idx) => {
      const li = document.createElement('li');
      li.className = 'file-item';
      li.innerHTML = `
        <span class="file-item-name" title="${file.name}">📊 ${file.name}</span>
        <span class="file-item-meta">${(file.size / 1024 / 1024).toFixed(2)} MB</span>
        <button type="button" class="file-remove" data-idx="${idx}" title="移除">✕</button>`;
      li.querySelector('.file-remove').addEventListener('click', () => {
        state.nhiCsvFiles.splice(idx, 1);
        renderCsvFileList();
      });
      els.csvFileList.appendChild(li);
    });
  }

  function addCsvFiles(fileList) {
    const incoming = Array.from(fileList || []).filter(
      (f) => f.name.toLowerCase().endsWith('.csv') || f.type === 'text/csv'
    );
    if (incoming.length === 0) {
      showToast('請上傳健保署開放資料 CSV 檔案（用藥品項檔或藥品申報量檔）');
      return;
    }
    state.nhiCsvFiles.push(...incoming);
    renderCsvFileList();
  }

  function initCsvDropZone() {
    els.csvDropZone.addEventListener('click', () => els.csvInput.click());
    els.csvDropZone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        els.csvInput.click();
      }
    });
    els.csvInput.addEventListener('change', (e) => {
      addCsvFiles(e.target.files);
      els.csvInput.value = '';
    });
    els.csvDropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      els.csvDropZone.classList.add('dragover');
    });
    els.csvDropZone.addEventListener('dragleave', () => els.csvDropZone.classList.remove('dragover'));
    els.csvDropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      els.csvDropZone.classList.remove('dragover');
      addCsvFiles(e.dataTransfer.files);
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
    const provider = els.providerSelect.value;
    const localBaseUrl = els.localUrlInput.value.trim();
    const apiKey = els.apiKeyInput.value.trim();
    const model = els.modelSelect.value;

    if (!drugName) {
      showToast('請先輸入目標藥品或成分名稱');
      return;
    }
    if (provider !== 'local' && !apiKey) {
      showToast('請輸入免費 API Key（Groq / OpenRouter 免綁卡），或切換至「本機模型」');
      els.apiKeyInput.focus();
      return;
    }

    localStorage.setItem(STORAGE_KEY_PROVIDER, provider);
    if (provider === 'local') {
      localStorage.setItem(STORAGE_KEY_LOCAL_URL, localBaseUrl);
    } else {
      localStorage.setItem(STORAGE_KEY_API_PREFIX + provider, apiKey);
    }
    localStorage.setItem(STORAGE_KEY_MODEL_PREFIX + provider, model);

    state.isRunning = true;
    els.btnGenerate.disabled = true;
    showView('progress');
    resetProgress(drugName);

    try {
      const deckData = await window.AgentEngine.run({
        drugName,
        indication,
        pdfFiles: state.pdfFiles,
        nhiCsvFiles: state.nhiCsvFiles,
        sourcesConfig: {
          hta: els.srcHta.checked,
          guidelines: els.srcGuidelines.checked,
          trials: els.srcTrials.checked,
          pubmed: els.srcPubmed.checked
        },
        provider,
        localBaseUrl,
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
    initCsvDropZone();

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
