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
        { value: 'qwen3.8:27b', label: 'qwen3.8:27b（本機推薦・繁中推理佳）' },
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
    isRunning: false,
    chatHistory: [],
    deckHistory: [],
    isChatBusy: false
  };

  // DOM refs
  const $ = (id) => document.getElementById(id);
  const els = {
    sidebar: $('sidebar'),
    btnToggleSidebar: $('btnToggleSidebar'),
    form: $('agentForm'),
    drugInput: $('drugInput'),
    indicationInput: $('indicationInput'),
    analogInput: $('analogInput'),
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
    btnCopyKeyLink: $('btnCopyKeyLink'),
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
    slideViewport: $('slideViewport'),
    slideCanvas: $('slideCanvas'),
    slideCounter: $('slideCounter'),
    btnPrevSlide: $('btnPrevSlide'),
    btnNextSlide: $('btnNextSlide'),
    btnToggleNotes: $('btnToggleNotes'),
    btnToggleChat: $('btnToggleChat'),
    notesPanel: $('notesPanel'),
    speakerNotesText: $('speakerNotesText'),
    sourceCount: $('sourceCount'),
    sourcesList: $('sourcesList'),
    thumbStrip: $('thumbStrip'),
    chatPanel: $('chatPanel'),
    chatContextHint: $('chatContextHint'),
    btnUndoRevision: $('btnUndoRevision'),
    btnCloseChat: $('btnCloseChat'),
    chatMessages: $('chatMessages'),
    btnApplyChatRevision: $('btnApplyChatRevision'),
    chatForm: $('chatForm'),
    chatInput: $('chatInput'),
    btnSendChat: $('btnSendChat'),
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
      if (!silent) {
        if (provider === 'local') {
          showToast(`偵測失敗：無法連線本機 Ollama，請確認已設定 OLLAMA_ORIGINS=* 並重啟 Ollama（${err.message}）`);
        } else {
          showToast(`偵測失敗：${err.message}`);
        }
      }
    } finally {
      els.btnRefreshModels.textContent = '🔄 偵測可用模型';
    }
  }

  // ---------- Local Storage for Provider, API Key & Model ----------
  function applyProviderUI(provider) {
    const cfg = PROVIDER_CONFIG[provider] || PROVIDER_CONFIG.groq;
    const isLocal = provider === 'local';
    const nn = document.getElementById('noGroundNotice');
    if (nn) nn.style.display = provider === 'gemini' ? 'none' : '';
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

  function importKeyFromUrlHash() {
    const rawHash = (window.location.hash || '').replace(/^#/, '');
    if (!rawHash || !rawHash.includes('key=')) return false;

    const params = new URLSearchParams(rawHash);
    const key = (params.get('key') || '').trim();
    if (!key) return false;

    let provider = (params.get('provider') || '').trim().toLowerCase();
    if (!PROVIDER_CONFIG[provider]) {
      if (key.startsWith('gsk_')) provider = 'groq';
      else if (key.startsWith('sk-or-')) provider = 'openrouter';
      else if (key.startsWith('AIza')) provider = 'gemini';
      else provider = 'groq';
    }

    localStorage.setItem(STORAGE_KEY_PROVIDER, provider);
    localStorage.setItem(STORAGE_KEY_API_PREFIX + provider, key);

    const modelParam = (params.get('model') || '').trim();
    if (modelParam) {
      localStorage.setItem(STORAGE_KEY_MODEL_PREFIX + provider, modelParam);
    }

    // Immediately scrub sensitive hash from URL bar & browser history
    try {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    } catch (_) {}

    showToast(`🔑 已自動匯入 ${provider.toUpperCase()} API Key 並清除網址列！`);
    return true;
  }

  function handleCopyKeyLink() {
    const provider = els.providerSelect.value;
    const apiKey = els.apiKeyInput.value.trim();
    if (provider === 'local' || !apiKey) {
      showToast('請先輸入雲端 API Key 再複製快速連結');
      return;
    }
    const baseUrl = window.location.href.split('#')[0];
    const shareUrl = `${baseUrl}#provider=${encodeURIComponent(provider)}&key=${encodeURIComponent(apiKey)}`;
    navigator.clipboard
      .writeText(shareUrl)
      .then(() => showToast('🔗 已複製快速登入連結（請僅私下傳給自己或存成私人書籤）'))
      .catch(() => showToast('複製失敗，請手動複製網址'));
  }

  function initSettings() {
    importKeyFromUrlHash();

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
    els.btnCopyKeyLink.addEventListener('click', handleCopyKeyLink);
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

  // ---------- Proportional 16:9 Slide Scaling (Zero Mobile Layout Overflow) ----------
  function fitSlideCanvas() {
    if (!els.slideViewport || !els.slideCanvas) return;
    const w = els.slideViewport.clientWidth;
    if (!w || w <= 0) return;
    const scale = w / 960;
    els.slideCanvas.style.transform = `scale(${scale})`;
    els.slideViewport.style.height = `${Math.round(540 * scale)}px`;
  }

  function initSlideScalingAndSwipe() {
    if (typeof ResizeObserver !== 'undefined' && els.slideViewport) {
      const ro = new ResizeObserver(() => fitSlideCanvas());
      ro.observe(els.slideViewport);
    }
    window.addEventListener('resize', fitSlideCanvas);

    // Touch swipe left/right on slide viewport for mobile navigation
    let touchStartX = 0;
    let touchStartY = 0;
    els.slideViewport.addEventListener(
      'touchstart',
      (e) => {
        if (!e.touches.length) return;
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
      },
      { passive: true }
    );
    els.slideViewport.addEventListener(
      'touchend',
      (e) => {
        if (!e.changedTouches.length) return;
        const dx = e.changedTouches[0].clientX - touchStartX;
        const dy = e.changedTouches[0].clientY - touchStartY;
        if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          if (dx < 0) goToSlide(state.currentIndex + 1);
          else goToSlide(state.currentIndex - 1);
        }
      },
      { passive: true }
    );
  }

  // ---------- Deck Rendering & Navigation ----------
  function loadDeck(deckData, options = {}) {
    const { preserveChat = false, targetSlideIndex = 0 } = options;
    state.currentDeck = deckData;
    state.slides = window.SlideRenderer.getSlides(deckData);
    state.currentIndex = Math.max(0, Math.min(state.slides.length - 1, targetSlideIndex));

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

    if (!preserveChat) {
      state.chatHistory = [];
      state.deckHistory = [];
      els.btnUndoRevision.classList.add('hidden');
      renderChatMessages();
    }

    // On mobile, auto-collapse sidebar when deck loads so user sees the slide right away
    if (window.innerWidth <= 1024) {
      els.sidebar.classList.add('mobile-collapsed');
    }

    showView('deck');
    goToSlide(state.currentIndex);
    requestAnimationFrame(fitSlideCanvas);
  }

  function goToSlide(idx) {
    if (!state.slides.length) return;
    state.currentIndex = Math.max(0, Math.min(state.slides.length - 1, idx));
    const slide = state.slides[state.currentIndex];
    els.slideCanvas.innerHTML = slide.render();
    els.slideCounter.textContent = `${state.currentIndex + 1} / ${state.slides.length}`;
    els.speakerNotesText.textContent = slide.notes || '（本頁無額外講者備忘稿）';
    if (els.chatContextHint) {
      els.chatContextHint.textContent = `目前檢視：Slide ${state.currentIndex + 1}（${slide.shortTitle}）• 可提問或討論修改`;
    }

    els.btnPrevSlide.disabled = state.currentIndex === 0;
    els.btnNextSlide.disabled = state.currentIndex === state.slides.length - 1;

    els.thumbStrip.querySelectorAll('.thumb-btn').forEach((btn, i) => {
      btn.classList.toggle('active', i === state.currentIndex);
    });
    fitSlideCanvas();
  }

  // ---------- AI Copilot Chat & Deck Revision ----------
  function renderChatMessages() {
    els.chatMessages.innerHTML = '';
    if (state.chatHistory.length === 0) {
      const welcome = document.createElement('div');
      welcome.className = 'chat-msg assistant';
      welcome.innerHTML = `<div class="chat-msg-meta">PharmaHTA AI 顧問</div>你可以一邊預覽投影片，一邊在這裡向我提問或討論（例如調整病患漏斗比例、新增競品、重算降價後的市場規模）。\n\n討論完畢後，點擊下方「✨ 依據上述對話修正簡報」，我就會直接更新投影片與 .pptx 檔案！`;
      els.chatMessages.appendChild(welcome);
    } else {
      state.chatHistory.forEach((m) => {
        const div = document.createElement('div');
        div.className = `chat-msg ${m.role}`;
        const label = m.role === 'user' ? '你' : m.role === 'system-update' ? '✅ 簡報已更新' : 'PharmaHTA AI 顧問';
        const meta = document.createElement('div');
        meta.className = 'chat-msg-meta';
        meta.textContent = label;
        const body = document.createElement('div');
        body.textContent = m.content;
        div.appendChild(meta);
        div.appendChild(body);
        els.chatMessages.appendChild(div);
      });
    }
    els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
    const hasUserTurns = state.chatHistory.some((m) => m.role === 'user');
    els.btnApplyChatRevision.disabled = !hasUserTurns || state.isChatBusy || !state.currentDeck;
  }

  function setChatBusy(busy, label = '') {
    state.isChatBusy = busy;
    els.btnSendChat.disabled = busy;
    els.chatInput.disabled = busy;
    els.btnApplyChatRevision.disabled = busy || !state.chatHistory.some((m) => m.role === 'user');
    if (label) els.btnApplyChatRevision.textContent = label;
    else els.btnApplyChatRevision.textContent = '✨ 依據上述對話修正簡報';
  }

  async function handleSendChat(e) {
    if (e) e.preventDefault();
    if (state.isChatBusy || !state.currentDeck) return;
    const text = els.chatInput.value.trim();
    if (!text) return;

    const provider = els.providerSelect.value;
    const apiKey = els.apiKeyInput.value.trim();
    const localBaseUrl = els.localUrlInput.value.trim();
    const model = els.modelSelect.value;

    if (provider !== 'local' && !apiKey) {
      showToast('請先在左側設定 API Key（或切換至本機 Ollama 模型）再開始 AI 對話');
      els.sidebar.classList.remove('mobile-collapsed');
      els.apiKeyInput.focus();
      return;
    }

    state.chatHistory.push({ role: 'user', content: text });
    els.chatInput.value = '';
    renderChatMessages();

    setChatBusy(true);
    const thinking = document.createElement('div');
    thinking.className = 'chat-msg assistant';
    thinking.textContent = '思考中...';
    els.chatMessages.appendChild(thinking);
    els.chatMessages.scrollTop = els.chatMessages.scrollHeight;

    try {
      const { reply } = await window.AgentEngine.chatAboutDeck({
        deck: state.currentDeck,
        currentSlideIndex: state.currentIndex,
        chatHistory: state.chatHistory.slice(0, -1),
        userMessage: text,
        provider,
        localBaseUrl,
        apiKey,
        model
      });
      state.chatHistory.push({ role: 'assistant', content: reply });
    } catch (err) {
      state.chatHistory.push({ role: 'assistant', content: `⚠️ 對話發生錯誤：${err.message}` });
    } finally {
      setChatBusy(false);
      renderChatMessages();
    }
  }

  async function handleApplyChatRevision() {
    if (state.isChatBusy || !state.currentDeck) return;
    const provider = els.providerSelect.value;
    const apiKey = els.apiKeyInput.value.trim();
    const localBaseUrl = els.localUrlInput.value.trim();
    const model = els.modelSelect.value;

    if (provider !== 'local' && !apiKey) {
      showToast('請先在左側設定 API Key（或切換至本機 Ollama 模型）');
      return;
    }

    setChatBusy(true, '⏳ AI 正在依據對話修訂簡報...');
    try {
      const result = await window.AgentEngine.reviseDeck({
        deck: state.currentDeck,
        currentSlideIndex: state.currentIndex,
        chatHistory: state.chatHistory,
        provider,
        localBaseUrl,
        apiKey,
        model
      });

      // Push snapshot for Undo
      state.deckHistory.push(JSON.parse(JSON.stringify(state.currentDeck)));
      els.btnUndoRevision.classList.remove('hidden');

      state.chatHistory.push({
        role: 'system-update',
        content: `${result.changeSummary}\n（已同步更新簡報預覽與 .pptx 匯出內容，隨時可點右上角「↩ 復原」）`
      });

      loadDeck(result.revisedDeck, {
        preserveChat: true,
        targetSlideIndex: result.updatedSlideIndex
      });
      renderChatMessages();
      showToast(`✅ 簡報已依對話修正完成（已切換至 Slide ${result.updatedSlideIndex + 1}）`);
    } catch (err) {
      state.chatHistory.push({ role: 'assistant', content: `⚠️ 修正簡報失敗：${err.message}` });
      renderChatMessages();
      showToast(`修正失敗：${err.message}`);
    } finally {
      setChatBusy(false);
    }
  }

  function handleUndoRevision() {
    if (state.deckHistory.length === 0) return;
    const prevDeck = state.deckHistory.pop();
    if (state.deckHistory.length === 0) {
      els.btnUndoRevision.classList.add('hidden');
    }
    state.chatHistory.push({ role: 'system-update', content: '已復原至修改前的簡報版本。' });
    loadDeck(prevDeck, { preserveChat: true, targetSlideIndex: state.currentIndex });
    renderChatMessages();
    showToast('↩ 已復原上一次簡報修改');
  }

  // ---------- Form Submit (Run Live Agent) ----------
  async function handleGenerate(e) {
    e.preventDefault();
    if (state.isRunning) return;

    const drugName = els.drugInput.value.trim();
    const indication = els.indicationInput.value.trim();
    const analogDrug = els.analogInput.value.trim();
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
        analogDrug,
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
    const blob = new Blob([JSON.stringify(state.currentDeck, (k, v) => (k === '_audit' ? undefined : v), 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(state.currentDeck.meta?.genericName || 'pharma_hta_deck').replace(/\s+/g, '_')}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('已匯出結構化 JSON 資料');
  }

  // ---------- Candidate Prefill from URL Query / Hash ----------
  function importCandidateFromUrl() {
    try {
      const searchParams = new URLSearchParams(window.location.search || '');
      let drug = searchParams.get('drug') || '';
      let indication = searchParams.get('indication') || '';
      let analog = searchParams.get('analog') || '';

      if (!drug && window.location.hash && window.location.hash.length > 1) {
        const hashParams = new URLSearchParams(window.location.hash.slice(1));
        drug = hashParams.get('drug') || '';
        indication = hashParams.get('indication') || '';
        analog = hashParams.get('analog') || '';
      }

      if (drug) {
        els.drugInput.value = drug.trim();
        if (indication) els.indicationInput.value = indication.trim();
        if (analog) els.analogInput.value = analog.trim();
        els.sidebar.classList.remove('mobile-collapsed');
        showToast(`✅ 已從選品導覽帶入「${drug.trim()}」，可直接啟動 PharmaHTA AI 評估！`);
      }
    } catch (_) {
      // Ignore malformed URL parameters
    }
  }

  // ---------- Init ----------
  function init() {
    initSettings();
    initChips();
    importCandidateFromUrl();
    initDropZone();
    initCsvDropZone();
    initSlideScalingAndSwipe();

    els.btnToggleSidebar.addEventListener('click', () => {
      els.sidebar.classList.toggle('mobile-collapsed');
      requestAnimationFrame(fitSlideCanvas);
    });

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
    els.btnToggleChat.addEventListener('click', () => {
      els.chatPanel.classList.toggle('hidden');
      requestAnimationFrame(fitSlideCanvas);
    });
    els.btnCloseChat.addEventListener('click', () => {
      els.chatPanel.classList.add('hidden');
      requestAnimationFrame(fitSlideCanvas);
    });
    els.chatForm.addEventListener('submit', handleSendChat);
    els.chatInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSendChat();
      }
    });
    document.querySelectorAll('.chat-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        els.chatInput.value = chip.dataset.prompt || '';
        els.chatInput.focus();
      });
    });
    els.btnApplyChatRevision.addEventListener('click', handleApplyChatRevision);
    els.btnUndoRevision.addEventListener('click', handleUndoRevision);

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
