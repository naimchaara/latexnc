  // --- Prism-Style Integrated AI Co-Author (Microsoft Copilot SDK 2.0 + Encrypted Personal BYOK) ---
  (() => {
    const studio = $('studio-shell');
    const aiCol = $('ed-ai-col');
    const splitAi = $('split-pdf-ai');
    const btnToggle = $('btn-ai-toggle');
    const btnClose = $('btn-ai-close');
    const btnClear = $('btn-ai-clear');
    const btnKeys = $('btn-ai-keys');
    const btnHistory = $('btn-ai-history');
    const histPop = $('ai-hist-pop');
    const msgBox = $('ai-messages');
    const inpWrap = $('ai-input-wrap');
    const attRow = $('ai-att-row');
    const fileInp = $('ai-file-input');
    const btnAttach = $('btn-ai-attach');
    const btnModePick = $('btn-ai-mode-pick');
    const modeIcoEl = $('ai-mode-ico');
    const modeLblEl = $('ai-mode-lbl');
    const modePop = $('ai-mode-pop');
    const btnModelPick = $('btn-ai-model-pick');
    const modelIcoEl = $('ai-model-ico');
    const modelLblEl = $('ai-model-lbl');
    const modelPop = $('ai-model-pop');
    const execModeSeg = $('ai-exec-mode-seg');
    const btnModeReq = $('btn-ai-mode-req');
    const btnModeTurbo = $('btn-ai-mode-turbo');
    const inp = $('ai-input');
    const btnSend = $('btn-ai-send');
    const rfBar = $('ai-review-float');
    const rfMsg = $('ai-rf-msg');
    const rfAccept = $('btn-ai-rf-accept');
    const rfReject = $('btn-ai-rf-reject');
    const ed = $('code-editor');
    const keysModal = $('ai-keys-modal');
    if (!studio || !aiCol || !btnToggle || !msgBox || !inp || !btnSend) return;

    // Clean monochrome stroke SVG icons (zero colored emojis)
    const AI_SVG = {
      folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>',
      folderPlus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/><line x1="12" y1="11" x2="12" y2="17"/><line x1="9" y1="14" x2="15" y2="14"/></svg>',
      file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>',
      image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>',
      trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>',
      rename: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
      key: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/></svg>',
      wrench: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>',
      pen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
      sigma: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6H7l6 6-6 6h11"/></svg>',
      check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
      shield: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
      diff: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><line x1="9" y1="15" x2="15" y2="15"/></svg>',
      lock: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;margin-right:4px;"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>',
      agent: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="7 8 3 12 7 16"/><polyline points="17 8 21 12 17 16"/><line x1="14" y1="4" x2="10" y2="20"/></svg>',
      turbo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
      ask: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
      sendArrow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>',
      stopSquare: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="4.5" y="4.5" width="15" height="15" rx="2.6"/></svg>',
      chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>',
      spark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21V13.2"/><path d="M12 15.2C10.2 13.6 8.2 12 6.8 9.2"/><path d="M8.6 11.8C6.6 11.4 5 10.6 3.8 9.4"/><path d="M12 14.4C13.8 12.8 15.8 11.4 17.2 8.6"/><path d="M15.4 11.2C17.4 10.8 19 10 20.2 8.8"/><path d="M12 13.2C11.9 10.2 12.1 7.6 12 4.8"/><path d="M12 9.4C10.4 8 9.6 6.4 9.2 4.8"/><path d="M12 8.6C13.6 7.2 14.4 5.8 14.8 4.2"/><circle cx="12" cy="4.2" r="1.2" fill="currentColor" stroke="none"/><circle cx="6.6" cy="8.6" r="1" fill="currentColor" stroke="none"/><circle cx="17.4" cy="8" r="1" fill="currentColor" stroke="none"/></svg>',
    };

    // Respective official AI vendor logos (OpenAI black/white, Gemini 4-color gradient, Claude terracotta, etc.)
    const AI_VENDOR_SVG = {
      anthropic: '<svg viewBox="-4 -4 118 118" fill="#D97757"><path d="m21.564 73.123l21.62-12.132l.361-1.057l-.361-.584h-1.058l-3.617-.223l-12.354-.334l-10.712-.445l-10.379-.556l-2.615-.557L0 54.007l.25-1.613l2.199-1.475l3.144.278l6.956.473l10.434.724l7.568.445l11.214 1.168h1.78l.25-.723l-.611-.445l-.473-.445l-10.796-7.318l-11.687-7.735l-6.12-4.452l-3.312-2.254l-1.67-2.115l-.723-4.619l3.005-3.31l4.035.277l1.03.279l4.09 3.144l8.736 6.761l11.408 8.403l1.67 1.391l.668-.473l.083-.333l-.751-1.253l-6.205-11.213l-6.622-11.408l-2.95-4.73l-.779-2.838c-.278-1.169-.473-2.143-.473-3.34L28.771.613L30.663 0l4.563.612l1.92 1.67l2.838 6.483l4.591 10.211l7.123 13.885l2.087 4.118l1.113 3.812l.417 1.168h.724v-.667l.584-7.819l1.085-9.6l1.058-12.354l.361-3.478l1.725-4.173l3.423-2.254l2.67 1.28l2.2 3.144l-.307 2.031l-1.308 8.487l-2.56 13.3l-1.67 8.904h.975l1.113-1.113l4.507-5.983l7.569-9.46l3.339-3.756l3.895-4.146l2.504-1.976h4.73l3.478 5.176l-1.558 5.342l-4.869 6.177l-4.035 5.231l-5.787 7.79l-3.617 6.234l.334.5l.862-.083l13.078-2.782l7.067-1.28l8.431-1.447l3.812 1.78l.417 1.81l-1.502 3.7l-9.015 2.226l-10.574 2.114l-15.748 3.729l-.195.139l.222.278l7.096.668l3.033.167h7.429l13.829 1.03l3.617 2.392l2.17 2.922l-.362 2.226l-5.565 2.838l-7.512-1.78l-17.53-4.174l-6.01-1.503h-.835v.5l5.009 4.898l9.182 8.292L97.776 88.12l.584 2.644l-1.475 2.087l-1.558-.223l-10.1-7.596l-3.896-3.423l-8.82-7.429h-.584v.78l2.03 2.977l10.741 16.138l.556 4.953l-.779 1.613l-2.782.974l-3.06-.556l-6.29-8.82l-6.482-9.934l-5.231-8.904l-.64.362l-3.089 33.25l-1.447 1.698l-3.339 1.28l-2.782-2.115l-1.475-3.423l1.475-6.76l1.78-8.821l1.448-7.012l1.307-8.71l.78-2.893l-.056-.195l-.64.084l-6.567 9.015l-9.989 13.495l-7.902 8.459l-1.892.75l-3.283-1.697l.306-3.032l1.836-2.7l10.935-13.912l6.595-8.625l4.257-4.98l-.028-.724h-.25L18.92 85.06l-5.175.668l-2.226-2.087l.279-3.423l1.057-1.113l8.737-6.01z"/></svg>',
      openai: '<svg viewBox="0 0 24 24" fill="var(--text-1)"><path d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z"/></svg>',
      gemini: '<svg viewBox="0 0 24 24"><use href="#lnc-gem-shape" fill="#3186FF"/><use href="#lnc-gem-shape" fill="url(#lnc-gem-red)"/><use href="#lnc-gem-shape" fill="url(#lnc-gem-yel)"/><use href="#lnc-gem-shape" fill="url(#lnc-gem-grn)"/><use href="#lnc-gem-shape" fill="url(#lnc-gem-blu)"/></svg>',
      xai: '<svg viewBox="0 0 24 24" fill="none" stroke="var(--text-1)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4l16 16"/><path d="M20 4L9.5 14.5"/><path d="M4 20l4.5-4.5"/></svg>',
      meta: '<svg viewBox="0 0 24 24" fill="none" stroke="#0668E1" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M3 13c0-3.2 2-6 4.4-6 2.1 0 3.6 2 4.6 4.2 1-2.2 2.5-4.2 4.6-4.2C19 7 21 9.8 21 13c0 2.5-1.5 4.2-3.5 4.2-1.9 0-3.4-1.5-5.5-5.2-2.1 3.7-3.6 5.2-5.5 5.2C4.5 17.2 3 15.5 3 13z"/></svg>',
      mistral: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="4" height="4" rx="0.5" fill="#FFD800"/><rect x="17" y="4" width="4" height="4" rx="0.5" fill="#FFD800"/><rect x="3" y="10" width="8" height="4" rx="0.5" fill="#FF8205"/><rect x="13" y="10" width="8" height="4" rx="0.5" fill="#FF8205"/><rect x="3" y="16" width="4" height="4" rx="0.5" fill="#FA520F"/><rect x="10" y="16" width="4" height="4" rx="0.5" fill="#FA520F"/><rect x="17" y="16" width="4" height="4" rx="0.5" fill="#FA520F"/></svg>',
      deepseek: '<svg viewBox="0 0 24 24" fill="none" stroke="#4D6BFE" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 14c2-4.5 6.5-7 11.5-6.5 3 .3 5.5 2.4 6.5 5.5-2.2 3.2-5.8 5-10 5-3.4 0-6.2-1.4-8-4z"/><circle cx="15" cy="11.5" r="1.2" fill="#4D6BFE"/></svg>',
      copilot: '<svg viewBox="0 0 24 24" fill="none" stroke="url(#lnc-copilot-grad)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21V13.2"/><path d="M12 15.2C10.2 13.6 8.2 12 6.8 9.2"/><path d="M8.6 11.8C6.6 11.4 5 10.6 3.8 9.4"/><path d="M12 14.4C13.8 12.8 15.8 11.4 17.2 8.6"/><path d="M15.4 11.2C17.4 10.8 19 10 20.2 8.8"/><path d="M12 13.2C11.9 10.2 12.1 7.6 12 4.8"/><path d="M12 9.4C10.4 8 9.6 6.4 9.2 4.8"/><path d="M12 8.6C13.6 7.2 14.4 5.8 14.8 4.2"/><circle cx="12" cy="4.2" r="1.25" fill="url(#lnc-copilot-grad)" stroke="none"/><circle cx="6.6" cy="8.6" r="1.05" fill="url(#lnc-copilot-grad)" stroke="none"/><circle cx="17.4" cy="8" r="1.05" fill="url(#lnc-copilot-grad)" stroke="none"/></svg>',
      generic: '<svg viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21V13.2"/><path d="M12 15.2C10.2 13.6 8.2 12 6.8 9.2"/><path d="M8.6 11.8C6.6 11.4 5 10.6 3.8 9.4"/><path d="M12 14.4C13.8 12.8 15.8 11.4 17.2 8.6"/><path d="M15.4 11.2C17.4 10.8 19 10 20.2 8.8"/><path d="M12 13.2C11.9 10.2 12.1 7.6 12 4.8"/><path d="M12 9.4C10.4 8 9.6 6.4 9.2 4.8"/><path d="M12 8.6C13.6 7.2 14.4 5.8 14.8 4.2"/><circle cx="12" cy="4.2" r="1.2" fill="var(--accent)" stroke="none"/><circle cx="6.6" cy="8.6" r="1" fill="var(--accent)" stroke="none"/><circle cx="17.4" cy="8" r="1" fill="var(--accent)" stroke="none"/></svg>',
    };

    function getModelVendorKey(provider, modelId = '') {
      const m = String(modelId || '').toLowerCase();
      if (/claude|anthropic/.test(m)) return 'anthropic';
      if (/gpt|openai|codex|\bo[134](?:[-.]|\b)/.test(m)) return 'openai';
      if (/gemini|gemma|google/.test(m)) return 'gemini';
      if (/grok|xai/.test(m)) return 'xai';
      if (/llama|meta/.test(m)) return 'meta';
      if (/mistral|codestral|pixtral|ministral/.test(m)) return 'mistral';
      if (/deepseek/.test(m)) return 'deepseek';
      if (provider === 'anthropic') return 'anthropic';
      if (provider === 'openai') return 'openai';
      if (provider === 'gemini') return 'gemini';
      if (provider === 'copilot' || provider === 'github_models') return 'copilot';
      return 'generic';
    }
    const getVendorSvg = (provider, modelId = '') => AI_VENDOR_SVG[getModelVendorKey(provider, modelId)] || AI_VENDOR_SVG.generic;

    const isEn = () => window.getUiLang() === 'en';
    const T = (fr, en) => (isEn() ? en : fr);
    const canWrite = () => Boolean(state.activeRepo && state.activeRepo.canWrite);

    // Hard client-side guard matching Worker protected paths (defense-in-depth against prompt injection)
    const isProtectedAiPath = (rawPath) => {
      let s = String(rawPath || '').replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/+/, '').replace(/\/+$/, '').replace(/^\.\//, '');
      try { s = decodeURIComponent(s); } catch (_) {}
      s = s.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/+/, '').replace(/\/+$/, '').replace(/^\.\//, '');
      const p = s.toLowerCase();
      if (!p || p.length > 200 || /[\x00-\x1f\x7f]/.test(p) || p.split('/').some((seg) => !seg || seg === '.' || seg === '..')) return true;
      if (p === '.github' || p.startsWith('.github/') || p === '.latexnc-rt-key.json') return true;
      if (/(^|\/)(wrangler\.(toml|jsonc?)|_headers|_redirects|deploy\.sh|\.gitlab-ci\.yml|dockerfile)$/i.test(p)) return true;
      if (/^worker\/(src\/.+|wrangler\.(toml|jsonc?)|public\/(?:_headers|_redirects)|scripts\/.+|package\.json)$/i.test(p)) return true;
      if (/^web\/scripts\/.+$/i.test(p)) return true;
      if (/^(?:compiler|ai-agent)\/(?:server\.mjs|dockerfile|package\.json)$/i.test(p)) return true;
      if (p === 'package.json') return true;
      return false;
    };

    const AI_THREADS_PREFIX = 'lnc_ai_threads_v1:';
    const AI_MODELS_CACHE_PREFIX = 'lnc_ai_models_v2:';
    const AI_MODELS_CACHE_TTL_MS = 30 * 60_000;
    const ai = {
      open: false,
      loadedModels: false,
      loadingModels: false,
      modelsInFlight: null,
      streaming: false,
      abortCtrl: null,
      providers: null,
      copilotConfigured: false,
      copilotError: '',
      copilotErrorDetail: '',
      selectedModelValue: (() => { try { return localStorage.getItem('latexnc_ai_model') || ''; } catch (_) { return ''; } })(),
      selectedModelName: '',
      agentMode: (() => { try { return localStorage.getItem('latexnc_ai_agent_mode') === 'ask' ? 'ask' : 'agent'; } catch (_) { return 'agent'; } })(),
      execMode: (() => { try { return localStorage.getItem('latexnc_ai_exec_mode') === 'turbo' ? 'turbo' : 'request'; } catch (_) { return 'request'; } })(),
      attachments: [], // [{ id, name, kind: 'image'|'text', mimeType, dataBase64?, content?, previewUrl? }]
      threadId: '',
      messages: [], // [{ role, content, modelLabel, provider?, modelId?, attachments?: [{ name, kind }] }]
      pendingProposal: null, // { mode: 'request'|'turbo', segs, backups: Map<path, string> }
      cursorLine: 0,
      selStartLine: 0,
      selEndLine: 0,
      currentLineText: '',
      lastSelectionText: '',
      lastSelectionLines: 0,
      lastCompileLog: '',
    };

    // Position a fixed composer popover cleanly above its trigger button without overflowing viewport
    function positionComposerPopover(pop, trigger) {
      if (!pop || !trigger) return;
      const rect = trigger.getBoundingClientRect();
      const popW = Math.min(276, window.innerWidth - 16);
      pop.style.width = `${popW}px`;
      let left = rect.left;
      if (left + popW > window.innerWidth - 8) left = window.innerWidth - popW - 8;
      if (left < 8) left = 8;
      pop.style.left = `${Math.round(left)}px`;
      pop.style.bottom = `${Math.max(8, Math.round(window.innerHeight - rect.top + 6))}px`;
      pop.style.top = 'auto';
    }
    function closeComposerPopovers() {
      if (modePop) modePop.classList.remove('open');
      if (modelPop) modelPop.classList.remove('open');
      if (btnModePick) btnModePick.setAttribute('aria-expanded', 'false');
      if (btnModelPick) btnModelPick.setAttribute('aria-expanded', 'false');
    }

    // Per-project saved conversations in localStorage (zero tokens/secrets/base64 stored)
    const getThreadsKey = () => (state.activeRepo ? AI_THREADS_PREFIX + (state.activeRepo.fullName || state.activeRepo.repo) : '');
    function loadProjectThreads() {
      const k = getThreadsKey();
      if (!k) return [];
      try {
        const arr = JSON.parse(localStorage.getItem(k) || '[]');
        return Array.isArray(arr) ? arr : [];
      } catch (_) { return []; }
    }
    function saveProjectThreads(list) {
      const k = getThreadsKey();
      if (!k) return;
      try { localStorage.setItem(k, JSON.stringify(list.slice(0, 15))); } catch (_) {}
    }
    function persistCurrentThread() {
      if (!ai.messages.length || !getThreadsKey()) return;
      if (!ai.threadId) ai.threadId = `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const firstUser = ai.messages.find((m) => m.role === 'user');
      const title = firstUser ? firstUser.content.replace(/\s+/g, ' ').trim().slice(0, 56) : T('Discussion', 'Conversation');
      const list = loadProjectThreads().filter((t) => t.id !== ai.threadId);
      list.unshift({
        id: ai.threadId,
        title,
        updatedAt: Date.now(),
        messages: ai.messages.slice(-30).map((m) => ({
          role: m.role,
          content: m.content,
          modelLabel: m.modelLabel || '',
          provider: m.provider || '',
          modelId: m.modelId || '',
          resolvedModelId: m.resolvedModelId || '',
          resolvedModelName: m.resolvedModelName || '',
          thought: typeof m.thought === 'string' && m.thought ? m.thought.slice(0, 12000) : undefined,
          thoughtMs: Number.isFinite(m.thoughtMs) && m.thoughtMs > 0 ? m.thoughtMs : undefined,
          steps: Array.isArray(m.steps) && m.steps.length ? m.steps.slice(0, 18).map((s) => ({ kind: s.kind || 'status', text: String(s.text || '').slice(0, 220) })) : undefined,
          attachments: Array.isArray(m.attachments) ? m.attachments.map((a) => ({ name: a.name, kind: a.kind })) : undefined,
        })),
      });
      saveProjectThreads(list);
    }

    function renderHistoryPopover() {
      if (!histPop) return;
      histPop.innerHTML = '';
      const hd = document.createElement('div');
      hd.className = 'ai-hist-head';
      hd.textContent = T('Historique des discussions', 'Chat history');
      histPop.appendChild(hd);
      const list = loadProjectThreads();
      if (!list.length) {
        const empty = document.createElement('div');
        empty.style.cssText = 'padding:8px 6px;font-size:11.5px;color:var(--text-3);';
        empty.textContent = T('Aucun historique pour ce projet.', 'No chat history for this project.');
        histPop.appendChild(empty);
        return;
      }
      for (const th of list) {
        const row = document.createElement('div');
        row.className = 'ai-hist-item' + (th.id === ai.threadId ? ' active' : '');
        const meta = document.createElement('div');
        meta.className = 'ai-hist-meta';
        const tEl = document.createElement('div');
        tEl.className = 'ai-hist-title';
        tEl.textContent = th.title || T('Discussion', 'Conversation');
        const timeEl = document.createElement('div');
        timeEl.className = 'ai-hist-time';
        try {
          timeEl.textContent = new Date(th.updatedAt || Date.now()).toLocaleString(isEn() ? 'en-US' : 'fr-FR', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
        } catch (_) {}
        meta.append(tEl, timeEl);
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'ai-hist-del';
        del.title = T('Supprimer cette discussion', 'Delete conversation');
        del.textContent = '×';
        del.onclick = (ev) => {
          ev.stopPropagation();
          const next = loadProjectThreads().filter((x) => x.id !== th.id);
          saveProjectThreads(next);
          if (ai.threadId === th.id) { ai.threadId = ''; ai.messages = []; renderMessages(); }
          renderHistoryPopover();
        };
        row.onclick = () => {
          if (ai.streaming && ai.abortCtrl) ai.abortCtrl.abort();
          ai.threadId = th.id;
          ai.messages = Array.isArray(th.messages) ? th.messages.map((m) => ({ ...m })) : [];
          histPop.classList.remove('open');
          hideReviewFloat();
          renderMessages();
        };
        row.append(meta, del);
        histPop.appendChild(row);
      }
    }

    if (btnHistory && histPop) {
      btnHistory.onclick = (e) => {
        e.stopPropagation();
        const wasOpen = histPop.classList.contains('open');
        closeAllStudioPopovers();
        if (wasOpen) return;
        renderHistoryPopover();
        histPop.classList.add('open');
      };
      document.addEventListener('click', (e) => {
        if (!histPop.contains(e.target) && !btnHistory.contains(e.target)) histPop.classList.remove('open');
      });
    }

    // --- Mode Picker (Agent / Ask) + Always-visible Request / Turbo toggle for Agent mode ---
    function paintExecMode() {
      if (execModeSeg) execModeSeg.style.display = ai.agentMode === 'agent' ? 'inline-flex' : 'none';
      if (btnModeReq) btnModeReq.classList.toggle('active', ai.execMode === 'request');
      if (btnModeTurbo) btnModeTurbo.classList.toggle('active', ai.execMode === 'turbo');
    }
    if (btnModeReq) {
      btnModeReq.onclick = () => {
        ai.execMode = 'request';
        try { localStorage.setItem('latexnc_ai_exec_mode', 'request'); } catch (_) {}
        paintExecMode();
        paintModePicker();
      };
    }
    if (btnModeTurbo) {
      btnModeTurbo.onclick = () => {
        ai.execMode = 'turbo';
        try { localStorage.setItem('latexnc_ai_exec_mode', 'turbo'); } catch (_) {}
        paintExecMode();
        paintModePicker();
      };
    }

    function paintModePicker() {
      if (!btnModePick || !modeIcoEl || !modeLblEl) return;
      const isAsk = ai.agentMode === 'ask';
      btnModePick.classList.toggle('turbo', !isAsk && ai.execMode === 'turbo');
      if (isAsk) {
        modeIcoEl.innerHTML = AI_SVG.ask;
        modeLblEl.textContent = 'Ask';
      } else {
        modeIcoEl.innerHTML = AI_SVG.agent;
        modeLblEl.textContent = 'Agent';
      }
      paintExecMode();
    }

    function renderModePopover() {
      if (!modePop) return;
      modePop.innerHTML = '';
      const modeOpts = [
        {
          ico: AI_SVG.agent,
          title: 'Agent',
          desc: T('Modifie, crée et supprime fichiers/dossiers', 'Edits, creates & deletes files/folders'),
          active: ai.agentMode === 'agent',
          onSelect: () => {
            ai.agentMode = 'agent';
            try { localStorage.setItem('latexnc_ai_agent_mode', 'agent'); } catch (_) {}
          },
        },
        {
          ico: AI_SVG.ask,
          title: 'Ask',
          desc: T('Questions et explications sans modifier vos fichiers', 'Questions & explanations without modifying files'),
          active: ai.agentMode === 'ask',
          onSelect: () => {
            ai.agentMode = 'ask';
            try { localStorage.setItem('latexnc_ai_agent_mode', 'ask'); } catch (_) {}
          },
        },
      ];
      for (const o of modeOpts) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ai-pop-opt' + (o.active ? ' active' : '');
        b.setAttribute('role', 'menuitemradio');
        b.setAttribute('aria-checked', String(o.active));
        b.innerHTML = `${o.ico}<span class="ai-pop-opt-meta"><span class="ai-pop-opt-title">${esc(o.title)}</span><span class="ai-pop-opt-desc">${esc(o.desc)}</span></span>${o.active ? '<span class="ai-pop-chk">✓</span>' : ''}`;
        b.onclick = () => {
          o.onSelect();
          paintModePicker();
          closeComposerPopovers();
        };
        modePop.appendChild(b);
      }
      const sep = document.createElement('div');
      sep.className = 'ai-pop-sep';
      const hd = document.createElement('div');
      hd.className = 'ai-pop-group';
      hd.textContent = T('Application (mode Agent)', 'Apply behavior (Agent)');
      modePop.append(sep, hd);
      const execOpts = [
        {
          ico: AI_SVG.shield,
          title: 'Request',
          desc: T('Demande confirmation avant chaque modification', 'Ask confirmation before applying changes'),
          active: ai.agentMode === 'agent' && ai.execMode === 'request',
          onSelect: () => {
            ai.agentMode = 'agent';
            ai.execMode = 'request';
            try {
              localStorage.setItem('latexnc_ai_agent_mode', 'agent');
              localStorage.setItem('latexnc_ai_exec_mode', 'request');
            } catch (_) {}
          },
        },
        {
          ico: AI_SVG.turbo,
          title: 'Turbo',
          desc: T('Applique auto. éditions & créations (suppressions confirmées)', 'Auto-applies edits & creations (deletions confirmed)'),
          active: ai.agentMode === 'agent' && ai.execMode === 'turbo',
          onSelect: () => {
            ai.agentMode = 'agent';
            ai.execMode = 'turbo';
            try {
              localStorage.setItem('latexnc_ai_agent_mode', 'agent');
              localStorage.setItem('latexnc_ai_exec_mode', 'turbo');
            } catch (_) {}
          },
        },
      ];
      for (const o of execOpts) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ai-pop-opt' + (o.active ? ' active' : '');
        b.setAttribute('role', 'menuitemradio');
        b.setAttribute('aria-checked', String(o.active));
        b.innerHTML = `${o.ico}<span class="ai-pop-opt-meta"><span class="ai-pop-opt-title">${esc(o.title)}</span><span class="ai-pop-opt-desc">${esc(o.desc)}</span></span>${o.active ? '<span class="ai-pop-chk">✓</span>' : ''}`;
        b.onclick = () => {
          o.onSelect();
          paintModePicker();
          closeComposerPopovers();
        };
        modePop.appendChild(b);
      }
    }

    if (btnModePick && modePop) {
      btnModePick.onclick = (e) => {
        e.stopPropagation();
        const wasOpen = modePop.classList.contains('open');
        closeAllStudioPopovers();
        if (wasOpen) return;
        renderModePopover();
        positionComposerPopover(modePop, btnModePick);
        modePop.classList.add('open');
        btnModePick.setAttribute('aria-expanded', 'true');
      };
    }

    // --- File Attachments (+ button, Drag & Drop, Image Paste, Client-Side PDF Text Extraction) ---
    function renderAttachmentsRow() {
      if (!attRow) return;
      attRow.innerHTML = '';
      if (!ai.attachments.length) {
        attRow.classList.remove('show');
        return;
      }
      for (const att of ai.attachments) {
        const chip = document.createElement('span');
        chip.className = 'ai-att-chip notranslate';
        chip.setAttribute('translate', 'no');
        chip.title = att.name;
        if (att.kind === 'image' && att.previewUrl) {
          const img = document.createElement('img');
          img.className = 'ai-att-thumb';
          img.src = att.previewUrl;
          img.alt = att.name;
          chip.appendChild(img);
        } else {
          const ic = document.createElement('span');
          ic.style.cssText = 'display:inline-flex;align-items:center;';
          ic.innerHTML = att.kind === 'image' ? AI_SVG.image : AI_SVG.file;
          chip.appendChild(ic);
        }
        const nm = document.createElement('span');
        nm.className = 'ai-att-name';
        nm.textContent = att.name;
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'ai-att-rm';
        rm.textContent = '×';
        rm.title = T('Retirer la pièce jointe', 'Remove attachment');
        rm.onclick = () => {
          ai.attachments = ai.attachments.filter((x) => x.id !== att.id);
          renderAttachmentsRow();
        };
        chip.append(nm, rm);
        attRow.appendChild(chip);
      }
      attRow.classList.add('show');
    }

    function readBlobAsDataUrl(blob) {
      return new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result || ''));
        fr.onerror = () => reject(fr.error || new Error('Read failed'));
        fr.readAsDataURL(blob);
      });
    }

    async function encodeImageAttachment(file) {
      const origMime = (file.type || 'image/png').toLowerCase();
      const allowed = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
      const dataUrl = await readBlobAsDataUrl(file);
      if (origMime === 'image/gif' && file.size <= 1_200_000) {
        const b64 = dataUrl.split(',')[1] || '';
        return { mimeType: 'image/gif', dataBase64: b64, previewUrl: dataUrl };
      }
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Invalid image'));
        el.src = dataUrl;
      });
      const maxDim = 1600;
      let w = img.naturalWidth || img.width || 1;
      let h = img.naturalHeight || img.height || 1;
      if (w > maxDim || h > maxDim) {
        const ratio = Math.min(maxDim / w, maxDim / h);
        w = Math.max(1, Math.round(w * ratio));
        h = Math.max(1, Math.round(h * ratio));
      }
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx2d = canvas.getContext('2d');
      ctx2d.drawImage(img, 0, 0, w, h);
      let outMime = (allowed.has(origMime) && origMime !== 'image/gif' && file.size <= 800_000) ? origMime : 'image/jpeg';
      let outUrl = canvas.toDataURL(outMime, outMime === 'image/jpeg' ? 0.86 : undefined);
      if (outUrl.length > 1_600_000) {
        outMime = 'image/jpeg';
        outUrl = canvas.toDataURL('image/jpeg', 0.72);
      }
      const b64 = outUrl.split(',')[1] || '';
      return { mimeType: outMime, dataBase64: b64, previewUrl: outUrl };
    }

    async function extractPdfAttachment(file) {
      const pdfjsLib = window.pdfjsLib || await import('/vendor/pdfjs-6.2.108/build/pdf.mjs').catch(() => null);
      if (!pdfjsLib) throw new Error(T('Lecteur PDF indisponible', 'PDF reader unavailable'));
      window.pdfjsLib = pdfjsLib;
      pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs-6.2.108/build/pdf.worker.mjs';
      const ab = await file.arrayBuffer();
      const doc = await pdfjsLib.getDocument({
        data: new Uint8Array(ab),
        enableScripting: false,
        cMapUrl: '/vendor/pdfjs-6.2.108/cmaps/',
        cMapPacked: true,
        standardFontDataUrl: '/vendor/pdfjs-6.2.108/standard_fonts/',
        wasmUrl: '/vendor/pdfjs-6.2.108/wasm/',
      }).promise;
      const maxPages = Math.min(doc.numPages || 0, 25);
      const chunks = [];
      let totalChars = 0;
      for (let p = 1; p <= maxPages && totalChars < 45000; p++) {
        const page = await doc.getPage(p);
        const tc = await page.getTextContent();
        const pageTxt = (tc.items || []).map((it) => (it && typeof it.str === 'string' ? it.str : '')).join(' ').replace(/\s+/g, ' ').trim();
        if (pageTxt) {
          const block = `[Page ${p}/${doc.numPages}] ${pageTxt}`;
          chunks.push(block);
          totalChars += block.length;
        }
      }
      const joined = chunks.join('\n\n').slice(0, 45000);
      if (joined.trim()) {
        return { kind: 'text', mimeType: 'application/pdf', content: joined };
      }
      // Scanned PDF fallback: render page 1 as JPEG so vision-capable models can read it
      if (doc.numPages >= 1) {
        const page1 = await doc.getPage(1);
        const vp = page1.getViewport({ scale: 1.5 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.min(1600, Math.round(vp.width));
        canvas.height = Math.min(2000, Math.round(vp.height));
        const ctx2d = canvas.getContext('2d');
        ctx2d.fillStyle = '#ffffff';
        ctx2d.fillRect(0, 0, canvas.width, canvas.height);
        await page1.render({ canvasContext: ctx2d, viewport: vp }).promise;
        const outUrl = canvas.toDataURL('image/jpeg', 0.85);
        return { kind: 'image', mimeType: 'image/jpeg', dataBase64: outUrl.split(',')[1] || '', previewUrl: outUrl };
      }
      throw new Error(T('PDF vide', 'Empty PDF'));
    }

    async function addAiFiles(fileList) {
      const incoming = Array.from(fileList || []);
      if (!incoming.length) return;
      for (const file of incoming) {
        if (ai.attachments.length >= 5) {
          toast(T('Maximum 5 fichiers joints par message.', 'Maximum 5 attached files per message.'), 3200);
          break;
        }
        const name = String(file.name || 'file').slice(0, 120);
        const lower = name.toLowerCase();
        const mime = (file.type || '').toLowerCase();
        if (file.size > 12 * 1024 * 1024) {
          toast(`${name}: ${T('fichier trop volumineux (> 12 Mo).', 'file too large (> 12 MB).')}`, 3500);
          continue;
        }
        try {
          if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(lower)) {
            const imgData = await encodeImageAttachment(file);
            ai.attachments.push({
              id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              name,
              kind: 'image',
              mimeType: imgData.mimeType,
              dataBase64: imgData.dataBase64,
              previewUrl: imgData.previewUrl,
            });
          } else if (mime === 'application/pdf' || lower.endsWith('.pdf')) {
            const pdfData = await extractPdfAttachment(file);
            ai.attachments.push({
              id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              name,
              ...pdfData,
            });
          } else {
            const txt = await file.text();
            if (txt.includes('\0')) {
              toast(`${name}: ${T('format binaire non pris en charge (utilisez image, PDF ou texte).', 'unsupported binary format (use image, PDF, or text).')}`, 3500);
              continue;
            }
            ai.attachments.push({
              id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              name,
              kind: 'text',
              mimeType: mime || 'text/plain',
              content: txt.slice(0, 60000),
            });
          }
          renderAttachmentsRow();
        } catch (err) {
          toast(`${T('Impossible de joindre', 'Failed to attach')} ${name}: ${err && err.message ? err.message : ''}`, 3500);
        }
      }
    }

    if (btnAttach && fileInp) {
      btnAttach.onclick = () => fileInp.click();
      fileInp.onchange = () => {
        if (fileInp.files && fileInp.files.length) addAiFiles(fileInp.files);
        fileInp.value = '';
      };
    }
    const wireAiDrop = (target) => {
      if (!target) return;
      target.addEventListener('dragover', (e) => {
        if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
        e.preventDefault();
        e.stopPropagation();
        if (inpWrap) inpWrap.classList.add('drag-over');
      });
      target.addEventListener('dragleave', (e) => {
        if (!target.contains(e.relatedTarget) && inpWrap) inpWrap.classList.remove('drag-over');
      });
      target.addEventListener('drop', (e) => {
        if (!e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
        e.preventDefault();
        e.stopPropagation();
        if (inpWrap) inpWrap.classList.remove('drag-over');
        addAiFiles(e.dataTransfer.files);
      });
    };
    wireAiDrop(aiCol);
    inp.addEventListener('paste', (e) => {
      const items = e.clipboardData && e.clipboardData.files;
      if (items && items.length) {
        e.preventDefault();
        addAiFiles(items);
      }
    });

    // --- Agent File & Folder Operations (latexnc-fs) ---
    function normalizeAiFsPath(p) {
      return String(p || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\/+/g, '/');
    }
    function isSegProtected(seg) {
      if (!seg) return true;
      if (seg.kind === 'edit') return isProtectedAiPath(seg.file);
      if (seg.kind === 'fs') {
        if (seg.action === 'rename') return isProtectedAiPath(seg.from) || isProtectedAiPath(seg.to);
        return isProtectedAiPath(seg.path);
      }
      return false;
    }
    function isSegDestructive(seg) {
      return seg && seg.kind === 'fs' && (seg.action === 'delete_file' || seg.action === 'delete_folder');
    }

    async function applyAiFsAction(seg) {
      if (!canWrite() || !state.activeRepo) {
        toast(T('Projet en lecture seule.', 'Project is read-only.'), 3000);
        return false;
      }
      if (isSegProtected(seg)) {
        toast(T('Action bloquée : chemin protégé par la politique de sécurité.', 'Action blocked: protected path under security policy.'), 4500);
        return false;
      }
      try {
        if (seg.action === 'create_folder') {
          const clean = normalizeAiFsPath(seg.path);
          for (const part of clean.split('/')) {
            const err = validateTreeName(part, []);
            if (err) { toast(err, 4000); return false; }
          }
          const keepPath = `${clean}/.gitkeep`;
          if ((state.files || []).some((f) => f.path === keepPath || f.path.startsWith(`${clean}/`))) {
            state.collapsedFolders.delete(clean); saveTreeCollapseState(); renderFilesList();
            toast(`✓ ${T('Dossier déjà présent :', 'Folder already exists:')} ${clean}/`, 2500);
            return true;
          }
          const apiPath = `${repoApi(state.activeRepo)}/contents/${encodePath(keepPath)}`;
          const existing = await gh(apiPath, { okStatuses: [404] });
          if (existing.status !== 200) {
            await gh(apiPath, {
              method: 'PUT',
              body: { message: `Création du dossier ${clean}/ (Agent IA LaTeXNC)`, content: utf8ToB64('') },
            });
          }
          state.selectedFolder = clean;
          expandParentsOf(keepPath);
          await refreshProjectFiles(false);
          rtBroadcast({ type: 'tree_changed' });
          toast(`✓ ${T('Dossier créé :', 'Folder created:')} ${clean}/`, 2800);
          return true;
        }
        if (seg.action === 'delete_file') {
          const clean = normalizeAiFsPath(seg.path);
          await commitTreeTransform((blobs) => blobs.filter((b) => b.path !== clean), `Suppression de ${clean} (Agent IA LaTeXNC)`);
          if (state.activeFile === clean) state.activeFile = null;
          state.fileCache.delete(clean);
          await refreshProjectFiles(true);
          toast(`✓ ${T('Fichier supprimé :', 'File deleted:')} ${clean}`, 2800);
          return true;
        }
        if (seg.action === 'delete_folder') {
          const clean = normalizeAiFsPath(seg.path);
          const affected = (state.files || []).filter((f) => f.path === clean || f.path.startsWith(`${clean}/`));
          if (affected.some((f) => isProtectedAiPath(f.path))) {
            toast(T('Action bloquée : ce dossier contient un fichier protégé par la politique de sécurité.', 'Action blocked: folder contains a protected file under security policy.'), 4500);
            return false;
          }
          await commitTreeTransform((blobs) => {
            if (blobs.some((b) => (b.path === clean || b.path.startsWith(`${clean}/`)) && isProtectedAiPath(b.path))) {
              throw new Error('Protected path cannot be deleted');
            }
            return blobs.filter((b) => b.path !== clean && !b.path.startsWith(`${clean}/`));
          }, `Suppression du dossier ${clean}/ (Agent IA LaTeXNC)`);
          if (state.activeFile && (state.activeFile === clean || state.activeFile.startsWith(`${clean}/`))) state.activeFile = null;
          await refreshProjectFiles(true);
          toast(`✓ ${T('Dossier supprimé :', 'Folder deleted:')} ${clean}/`, 2800);
          return true;
        }
        if (seg.action === 'rename') {
          const from = normalizeAiFsPath(seg.from);
          const to = normalizeAiFsPath(seg.to);
          for (const part of to.split('/')) {
            const err = validateTreeName(part, []);
            if (err) { toast(err, 4000); return false; }
          }
          const isDir = (state.files || []).some((f) => f.path.startsWith(`${from}/`)) && !(state.files || []).some((f) => f.path === from);
          const affected = (state.files || []).filter((f) => (isDir ? f.path.startsWith(`${from}/`) : f.path === from));
          if (affected.some((f) => {
            const mapped = isDir ? `${to}${f.path.slice(from.length)}` : to;
            return isProtectedAiPath(f.path) || isProtectedAiPath(mapped);
          })) {
            toast(T('Action bloquée : le renommage touche un chemin protégé.', 'Action blocked: rename touches a protected path.'), 4500);
            return false;
          }
          if ((state.files || []).some((f) => f.path === to || f.path.startsWith(`${to}/`))) {
            toast(T('Action bloquée : la destination existe déjà.', 'Action blocked: destination already exists.'), 4000);
            return false;
          }
          await commitTreeTransform((blobs) => blobs.map((b) => {
            if (isDir && b.path.startsWith(`${from}/`)) {
              const mapped = `${to}${b.path.slice(from.length)}`;
              if (isProtectedAiPath(b.path) || isProtectedAiPath(mapped)) throw new Error('Protected path cannot be renamed');
              return { ...b, path: mapped };
            }
            if (!isDir && b.path === from) {
              if (isProtectedAiPath(b.path) || isProtectedAiPath(to)) throw new Error('Protected path cannot be renamed');
              return { ...b, path: to };
            }
            return b;
          }), `Renommage ${from} -> ${to} (Agent IA LaTeXNC)`);
          if (state.activeFile === from) state.activeFile = to;
          else if (isDir && state.activeFile && state.activeFile.startsWith(`${from}/`)) {
            state.activeFile = `${to}${state.activeFile.slice(from.length)}`;
          }
          await refreshProjectFiles(false);
          toast(`✓ ${T('Renommé :', 'Renamed:')} ${from} → ${to}`, 2800);
          return true;
        }
      } catch (e) {
        toast(`${T('Erreur :', 'Error:')} ${e && e.message ? e.message : String(e)}`, 4500);
      }
      return false;
    }

    async function applyAiActionSegment(seg, backupsMap = null) {
      if (seg.kind === 'fs') return applyAiFsAction(seg);
      return applyAiEditProposal(seg, backupsMap);
    }

    // VS Code-style floating Accept / Reject (Request) or Keep / Undo (Turbo) popup bar over the editor
    function hideReviewFloat() {
      ai.pendingProposal = null;
      if (rfBar) rfBar.classList.remove('open');
    }
    function showReviewFloat(mode, segs, backups = null) {
      if (!rfBar || !rfMsg || !rfAccept || !rfReject || !segs.length) return;
      ai.pendingProposal = { mode, segs, backups: backups || new Map() };
      const targets = Array.from(new Set(segs.map((s) => (s.kind === 'fs' ? (s.to || s.path || s.from || '') : s.file)).filter(Boolean)));
      const targetTxt = targets.length === 1 ? targets[0].split('/').pop() : `${targets.length} ${T('éléments', 'items')}`;
      const hasDelete = segs.some(isSegDestructive);
      if (mode === 'turbo') {
        rfMsg.textContent = T(
          `Turbo : ${segs.length} action(s) appliquée(s) (${targetTxt})`,
          `Turbo: ${segs.length} action(s) applied (${targetTxt})`,
        );
        rfReject.textContent = T('Annuler', 'Undo');
        rfAccept.textContent = T('Garder', 'Keep');
      } else {
        rfMsg.textContent = hasDelete
          ? T(`Confirmer ${segs.length} action(s) dont suppression (${targetTxt})`, `Confirm ${segs.length} action(s) incl. delete (${targetTxt})`)
          : T(`Agent propose ${segs.length} action(s) (${targetTxt})`, `Agent proposes ${segs.length} action(s) (${targetTxt})`);
        rfReject.textContent = T('Refuser', 'Reject');
        rfAccept.textContent = T('Accepter', 'Accept');
      }
      rfBar.classList.add('open');
    }
    if (rfAccept) {
      rfAccept.onclick = async () => {
        const prop = ai.pendingProposal;
        if (!prop) return;
        if (prop.mode === 'turbo') {
          hideReviewFloat();
          toast(T('Modifications conservées', 'Changes kept'), 2000);
          return;
        }
        rfAccept.disabled = true;
        const backups = new Map();
        let applied = 0;
        let onlyFs = true;
        for (const seg of prop.segs) {
          if (isSegProtected(seg)) continue;
          if (seg.kind === 'edit') onlyFs = false;
          const ok = await applyAiActionSegment(seg, backups);
          if (ok) applied++;
        }
        rfAccept.disabled = false;
        if (applied > 0 && !onlyFs && backups.size > 0) {
          showReviewFloat('turbo', prop.segs.filter((s) => s.kind === 'edit'), backups);
        } else {
          hideReviewFloat();
        }
      };
    }
    if (rfReject) {
      rfReject.onclick = async () => {
        const prop = ai.pendingProposal;
        if (!prop) return;
        if (prop.mode === 'turbo' && prop.backups && prop.backups.size) {
          for (const [fPath, prevContent] of prop.backups.entries()) {
            if (state.activeFile === fPath && ed) {
              ed.value = prevContent;
              ed.dispatchEvent(new Event('input', { bubbles: true }));
              if (typeof window.lncRefreshVisualIfOpen === 'function') window.lncRefreshVisualIfOpen(true);
            } else {
              const c = state.fileCache.get(fPath);
              if (c) state.fileCache.set(fPath, { ...c, text: prevContent });
            }
          }
          toast(T('Modifications annulées', 'Changes reverted'), 2400);
        } else {
          toast(T('Actions refusées', 'Actions rejected'), 2000);
        }
        hideReviewFloat();
      };
    }

    // Resizable AI splitter (rAF-coalesced + cached bounds for locked 120fps drag)
    if (splitAi) {
      let dragging = false;
      let startX = 0;
      let startW = 370;
      let maxAiW = 620;
      let latestX = 0;
      let rafId = 0;
      const applyAiW = () => {
        rafId = 0;
        if (!dragging) return;
        const nextW = Math.max(280, Math.min(maxAiW, Math.round(startW + (startX - latestX))));
        aiCol.style.width = `${nextW}px`;
      };
      splitAi.addEventListener('pointerdown', (e) => {
        if (!studio.classList.contains('ai-open')) return;
        e.preventDefault();
        dragging = true;
        isSplitterDragging = true;
        startX = e.clientX;
        latestX = e.clientX;
        startW = aiCol.getBoundingClientRect().width || 370;
        const studioRect = studio.getBoundingClientRect();
        const sideEl = studio.classList.contains('in-review') ? $('review-left-pane') : $('ed-sidebar');
        const sideW = (!sideEl || sideEl.classList.contains('collapsed')) ? 0 : sideEl.getBoundingClientRect().width;
        maxAiW = Math.min(620, Math.max(280, studioRect.width - sideW - 340));
        document.body.classList.add('resizing');
        splitAi.classList.add('dragging');
        try { splitAi.setPointerCapture(e.pointerId); } catch (_) {}
      });
      splitAi.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        latestX = e.clientX;
        if (!rafId) rafId = requestAnimationFrame(applyAiW);
      }, { passive: true });
      const stopDrag = (e) => {
        if (!dragging) return;
        if (rafId) { cancelAnimationFrame(rafId); rafId = 0; applyAiW(); }
        dragging = false;
        isSplitterDragging = false;
        document.body.classList.remove('resizing');
        splitAi.classList.remove('dragging');
        try { splitAi.releasePointerCapture(e.pointerId); } catch (_) {}
        syncGutterWrapHeights();
      };
      splitAi.addEventListener('pointerup', stopDrag);
      splitAi.addEventListener('pointercancel', stopDrag);
    }

    function updateAiLocalizedCopy() {
      const en = isEn();
      if (aiCol) aiCol.setAttribute('aria-label', en ? 'LaTeXNC AI Assistant' : 'Assistant IA LaTeXNC');
      if (btnHistory) btnHistory.title = en ? 'Chat history' : 'Historique des discussions';
      if (btnKeys) btnKeys.title = en ? 'AI providers & personal API keys' : 'Fournisseurs IA & clés API personnelles';
      if (btnClear) btnClear.title = en ? 'New chat' : 'Nouvelle discussion';
      if (btnClose) btnClose.title = en ? 'Close AI assistant' : 'Fermer l’assistant IA';
      if (btnAttach) {
        const lbl = en ? 'Attach a file or image' : 'Joindre un fichier ou une image';
        btnAttach.title = lbl;
        btnAttach.setAttribute('aria-label', lbl);
      }
      if (btnModePick) btnModePick.title = en ? 'AI mode (Agent / Ask)' : 'Mode IA (Agent / Ask)';
      if (btnModelPick) btnModelPick.title = en ? 'Select AI provider and model' : 'Choisir le fournisseur et le modèle IA';
      if (execModeSeg) execModeSeg.setAttribute('aria-label', en ? 'AI apply mode' : 'Mode d’application IA');
      if (btnModeReq) btnModeReq.title = en ? 'Ask before applying edits' : 'Demander confirmation avant d’appliquer une modification';
      if (btnModeTurbo) btnModeTurbo.title = en ? 'Auto-apply edits & creations (1-click undo)' : 'Appliquer automatiquement éditions & créations (annulable en 1 clic)';
      if (inp) inp.placeholder = en ? 'Ask anything' : 'Posez n’importe quelle question';
      if ($('ai-keys-modal-title')) $('ai-keys-modal-title').textContent = en ? 'AI Providers & Personal Keys' : 'Fournisseurs IA & clés personnelles';
      if ($('ai-copilot-desc')) {
        $('ai-copilot-desc').innerHTML = en
          ? 'Uses your already-connected GitHub account directly via <strong>Microsoft Copilot SDK 2.0</strong> (Copilot Free, GitHub Student/Education, Pro or Pro+) — no key needed.'
          : 'Utilise directement votre compte GitHub déjà connecté via <strong>Microsoft Copilot SDK 2.0</strong> (Copilot Free, GitHub Student/Education, Pro ou Pro+) — aucune clé à saisir.';
      }
      if ($('ai-byok-info')) {
        $('ai-byok-info').innerHTML = en
          ? `${AI_SVG.lock}<strong>Personal API keys (optional, zero extra server)</strong>: each key entered below is encrypted server-side (AES-256-GCM) in an <code>HttpOnly</code> cookie bound to your GitHub account — never stored in <code>localStorage</code> or shared. Consumer plans (Claude Code, ChatGPT Plus, Gemini Pro) do not offer official third-party OAuth, but you can use your <strong>GitHub Copilot subscription</strong> above or a personal API key below.`
          : `${AI_SVG.lock}<strong>Clés API personnelles (optionnel, zéro serveur supplémentaire)</strong> : chaque clé saisie ci-dessous est chiffrée côté serveur (AES-256-GCM) dans un cookie <code>HttpOnly</code> lié à votre compte GitHub — jamais enregistrée dans <code>localStorage</code> ni partagée. Les forfaits grand public (Claude Code, ChatGPT Plus, Gemini Pro) ne proposent pas d’OAuth tiers officiel, mais vous pouvez utiliser votre <strong>abonnement GitHub Copilot</strong> ci-dessus ou une clé API personnelle ci-dessous.`;
      }
      if ($('ai-lbl-gemini-sub')) $('ai-lbl-gemini-sub').textContent = '(Gemini 4 Carbon / Neon / Hydrogen — AI Studio)';
      if ($('ai-lbl-ghm-sub')) {
        $('ai-lbl-ghm-sub').innerHTML = en
          ? '(fine-grained PAT <code>models:read</code>)'
          : '(PAT fine-grained <code>models:read</code>)';
      }
      for (const p of ['gemini', 'openai', 'anthropic', 'github_models']) {
        const sb = $(`btn-aik-save-${p}`);
        if (sb) sb.textContent = en ? 'Save' : 'Enregistrer';
        const cb = $(`btn-aik-clear-${p}`);
        if (cb) cb.title = en ? 'Remove key' : 'Supprimer la clé';
      }
      if ($('btn-aik-done')) $('btn-aik-done').textContent = en ? 'Close' : 'Fermer';
      if ($('btn-ai-oauth-reauth')) $('btn-ai-oauth-reauth').textContent = en ? 'Reconnect via GitHub OAuth →' : 'Reconnecter via GitHub OAuth →';
      paintModePicker();
      paintModelTrigger();
      updateSendButton();
      updateKeysModalBadges();
      renderAttachmentsRow();
      renderMessages();
      if (ai.pendingProposal && rfBar && rfBar.classList.contains('open')) {
        showReviewFloat(ai.pendingProposal.mode, ai.pendingProposal.segs, ai.pendingProposal.backups);
      }
      if (histPop && histPop.classList.contains('open')) renderHistoryPopover();
      if (modePop && modePop.classList.contains('open')) renderModePopover();
      if (modelPop && modelPop.classList.contains('open')) renderModelPopover();
    }
    window.lncRefreshAiLang = updateAiLocalizedCopy;

    function updateKeysModalBadges() {
      const setBadge = (id, ok, text) => {
        const el = $(id);
        if (!el) return;
        el.textContent = text;
        el.className = 'pill ' + (ok ? 'pill-write' : 'pill-priv');
      };
      const cp = ai.providers && ai.providers.copilot;
      const errDetailEl = $('ai-copilot-err-detail');
      const reauthRow = $('ai-copilot-reauth-row');
      if (cp && cp.available) {
        setBadge('ai-st-copilot', true, T('✓ Connecté via GitHub', '✓ Connected via GitHub'));
        if (errDetailEl) { errDetailEl.style.display = 'none'; errDetailEl.textContent = ''; }
        if (reauthRow) reauthRow.style.display = 'none';
      } else if (ai.copilotConfigured) {
        let lbl = T('Erreur de connexion', 'Connection error');
        if (ai.copilotError === 'COPILOT_UNAVAILABLE_FOR_USER') lbl = T('Copilot inactif sur ce compte', 'Copilot inactive on account');
        else if (ai.copilotError === 'CLASSIC_PAT_UNSUPPORTED') lbl = T('Reconnectez-vous via OAuth GitHub', 'Sign in via GitHub OAuth');
        else if (ai.copilotError === 'COPILOT_AUTH_FAILED') lbl = T('Erreur d’authentification', 'Authentication error');
        else if (ai.copilotError === 'AI_AGENT_UNREACHABLE') lbl = T('Serveur Render en réveil / injoignable', 'Render server waking / unreachable');
        else if (ai.copilotError === 'HTTP_401' || ai.copilotError === 'UNAUTHORIZED') lbl = T('Clé AI_AGENT_API_KEY invalide', 'AI_AGENT_API_KEY mismatch');
        setBadge('ai-st-copilot', false, lbl);
        if (errDetailEl) {
          const detail = ai.copilotErrorDetail || ai.copilotError || '';
          if (detail) {
            errDetailEl.textContent = `${ai.copilotError ? `[${ai.copilotError}] ` : ''}${ai.copilotErrorDetail || ''}`.trim();
            errDetailEl.style.display = 'block';
          } else {
            errDetailEl.style.display = 'none';
          }
        }
        if (reauthRow) {
          const canOAuth = Boolean(oauthClientId && (ai.copilotError === 'CLASSIC_PAT_UNSUPPORTED' || ai.copilotError === 'COPILOT_AUTH_FAILED'));
          reauthRow.style.display = canOAuth ? 'flex' : 'none';
        }
      } else {
        setBadge('ai-st-copilot', false, T('Serveur ai-agent non configuré', 'ai-agent server not configured'));
        if (errDetailEl) errDetailEl.style.display = 'none';
        if (reauthRow) reauthRow.style.display = 'none';
      }
      for (const p of ['gemini', 'openai', 'anthropic', 'github_models']) {
        const avail = Boolean(ai.providers && ai.providers[p] && ai.providers[p].available);
        setBadge(`ai-st-${p}`, avail, avail ? T('✓ Clé active', '✓ Key active') : T('Non configuré', 'Not configured'));
      }
    }

    const MODEL_PROVIDER_GROUPS = [
      { key: 'copilot', label: 'GitHub Copilot' },
      { key: 'gemini', label: 'Google Gemini' },
      { key: 'openai', label: 'OpenAI' },
      { key: 'anthropic', label: 'Anthropic Claude' },
      { key: 'github_models', label: 'GitHub Models' },
    ];

    function getAllAvailableModels() {
      const items = [];
      for (const g of MODEL_PROVIDER_GROUPS) {
        const info = ai.providers && ai.providers[g.key];
        if (!info || !info.available || !Array.isArray(info.models) || !info.models.length) continue;
        for (const m of info.models) {
          items.push({
            groupKey: g.key,
            groupLabel: g.label,
            provider: g.key,
            id: m.id,
            name: m.name || m.id,
            value: `${g.key}::${m.id}`,
          });
        }
      }
      return items;
    }

    function paintModelTrigger() {
      if (!btnModelPick || !modelIcoEl || !modelLblEl) return;
      const list = getAllAvailableModels();
      if (!list.length) {
        btnModelPick.style.display = 'inline-flex';
        if (ai.loadingModels) {
          modelIcoEl.innerHTML = AI_VENDOR_SVG.copilot;
          modelLblEl.textContent = T('Connexion…', 'Connecting…');
        } else {
          modelIcoEl.innerHTML = AI_SVG.key;
          modelLblEl.textContent = T('Modèle…', 'Model…');
        }
        return;
      }
      const cur = list.find((x) => x.value === ai.selectedModelValue) || list[0];
      ai.selectedModelValue = cur.value;
      ai.selectedModelName = cur.name;
      btnModelPick.style.display = 'inline-flex';
      modelIcoEl.innerHTML = getVendorSvg(cur.provider, cur.id);
      modelLblEl.textContent = cur.name;
    }

    function renderModelPopover() {
      if (!modelPop) return;
      modelPop.innerHTML = '';
      const list = getAllAvailableModels();
      if (!list.length) {
        const empty = document.createElement('div');
        empty.className = 'ai-pop-empty';
        empty.textContent = T('Aucun modèle connecté.', 'No connected models.');
        modelPop.appendChild(empty);
      } else {
        for (const g of MODEL_PROVIDER_GROUPS) {
          const gItems = list.filter((x) => x.groupKey === g.key);
          if (!gItems.length) continue;
          const hd = document.createElement('div');
          hd.className = 'ai-pop-group';
          hd.textContent = g.label;
          modelPop.appendChild(hd);
          for (const m of gItems) {
            const active = m.value === ai.selectedModelValue;
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'ai-pop-opt notranslate' + (active ? ' active' : '');
            b.setAttribute('translate', 'no');
            b.setAttribute('role', 'menuitemradio');
            b.setAttribute('aria-checked', String(active));
            b.innerHTML = `${getVendorSvg(m.provider, m.id)}<span class="ai-pop-opt-meta"><span class="ai-pop-opt-title">${esc(m.name)}</span></span>${active ? '<span class="ai-pop-chk">✓</span>' : ''}`;
            b.onclick = () => {
              ai.selectedModelValue = m.value;
              ai.selectedModelName = m.name;
              try { localStorage.setItem('latexnc_ai_model', m.value); } catch (_) {}
              paintModelTrigger();
              closeComposerPopovers();
            };
            modelPop.appendChild(b);
          }
        }
      }
      const sep = document.createElement('div');
      sep.className = 'ai-pop-sep';
      const cfg = document.createElement('button');
      cfg.type = 'button';
      cfg.className = 'ai-pop-opt';
      cfg.innerHTML = `${AI_SVG.key}<span class="ai-pop-opt-meta"><span class="ai-pop-opt-title">${esc(T('Gérer les fournisseurs & clés…', 'Manage providers & keys…'))}</span></span>`;
      cfg.onclick = () => { closeComposerPopovers(); openKeysModal(); };
      modelPop.append(sep, cfg);
    }

    if (btnModelPick && modelPop) {
      btnModelPick.onclick = (e) => {
        e.stopPropagation();
        const list = getAllAvailableModels();
        if (!list.length) {
          if (ai.loadingModels) return;
          closeAllStudioPopovers(); openKeysModal(); return;
        }
        const wasOpen = modelPop.classList.contains('open');
        closeAllStudioPopovers();
        if (wasOpen) return;
        renderModelPopover();
        positionComposerPopover(modelPop, btnModelPick);
        modelPop.classList.add('open');
        btnModelPick.setAttribute('aria-expanded', 'true');
      };
    }
    document.addEventListener('click', (e) => {
      if (modePop && modePop.classList.contains('open') && !modePop.contains(e.target) && (!btnModePick || !btnModePick.contains(e.target))) {
        modePop.classList.remove('open');
        if (btnModePick) btnModePick.setAttribute('aria-expanded', 'false');
      }
      if (modelPop && modelPop.classList.contains('open') && !modelPop.contains(e.target) && (!btnModelPick || !btnModelPick.contains(e.target))) {
        modelPop.classList.remove('open');
        if (btnModelPick) btnModelPick.setAttribute('aria-expanded', 'false');
      }
    });
    window.addEventListener('resize', closeComposerPopovers);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeComposerPopovers(); });

    function populateModelDropdown() {
      const savedChoice = (() => { try { return localStorage.getItem('latexnc_ai_model') || ai.selectedModelValue || ''; } catch (_) { return ai.selectedModelValue || ''; } })();
      const list = getAllAvailableModels();
      if (!list.length) {
        ai.selectedModelValue = '';
        ai.selectedModelName = '';
      } else {
        const hit = list.find((x) => x.value === savedChoice) || list[0];
        ai.selectedModelValue = hit.value;
        ai.selectedModelName = hit.name;
      }
      paintModelTrigger();
      updateKeysModalBadges();
    }

    function aiModelsCacheKey() {
      return state.user && state.user.id ? `${AI_MODELS_CACHE_PREFIX}${state.user.id}` : '';
    }
    function hydrateAiModelsFromCache() {
      if (ai.providers) return false;
      const key = aiModelsCacheKey();
      if (!key) return false;
      try {
        const raw = sessionStorage.getItem(key);
        if (!raw) return false;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || !parsed.providers || Date.now() >= Number(parsed.expiresAt || 0)) {
          sessionStorage.removeItem(key);
          return false;
        }
        ai.copilotConfigured = Boolean(parsed.copilotConfigured);
        ai.providers = parsed.providers;
        populateModelDropdown();
        return getAllAvailableModels().length > 0;
      } catch (_) {
        return false;
      }
    }
    function saveAiModelsCache(copilotConfigured, providers) {
      const key = aiModelsCacheKey();
      if (!key || !providers) return;
      try {
        sessionStorage.setItem(key, JSON.stringify({
          copilotConfigured: Boolean(copilotConfigured),
          providers,
          expiresAt: Date.now() + AI_MODELS_CACHE_TTL_MS,
        }));
      } catch (_) {}
    }
    function clearAiModelsCache() {
      const key = aiModelsCacheKey();
      if (!key) return;
      try { sessionStorage.removeItem(key); } catch (_) {}
    }

    async function loadAiModels(force = false) {
      if (ai.loadedModels && !force) return;
      if (!state.useWorkerSession) return;
      if (!force) hydrateAiModelsFromCache();
      if (!force && ai.modelsInFlight) return ai.modelsInFlight;
      ai.loadingModels = true;
      if (ai.open) {
        paintModelTrigger();
        if (!ai.messages.length) renderMessages();
      }
      const reqPromise = (async () => {
        try {
          const r = await workerApi(force ? '/api/ai/models?refresh=1' : '/api/ai/models');
          if (r && r.json && r.json.ok) {
            const errCode = String(r.json.copilotError || '');
            const isTransient = Boolean(r.json.copilotConfigured) && (errCode === 'AI_AGENT_UNREACHABLE' || /^HTTP_5\d\d$/.test(errCode));
            ai.loadedModels = !isTransient;
            ai.copilotConfigured = Boolean(r.json.copilotConfigured);
            ai.copilotError = errCode;
            ai.copilotErrorDetail = String(r.json.copilotErrorDetail || '');
            if (!isTransient || !ai.providers) {
              ai.providers = r.json.providers || {};
            }
            if (!isTransient) {
              if (getAllAvailableModels().length) saveAiModelsCache(ai.copilotConfigured, ai.providers);
              else clearAiModelsCache();
            }
            populateModelDropdown();
            if (ai.open) renderMessages();
          }
        } catch (_) {
          if (!ai.providers) ai.providers = {};
          populateModelDropdown();
        } finally {
          ai.loadingModels = false;
          if (ai.modelsInFlight === reqPromise) ai.modelsInFlight = null;
          if (ai.open) {
            paintModelTrigger();
            if (!ai.messages.length) renderMessages();
          }
        }
      })();
      ai.modelsInFlight = reqPromise;
      return reqPromise;
    }
    window.lncEnsureAiReady = () => loadAiModels(false);
    window.lncPrewarmAi = () => {
      if (!state.useWorkerSession) return;
      hydrateAiModelsFromCache();
      loadAiModels(false);
    };
    window.lncOnAiLogout = () => {
      clearAiModelsCache();
      ai.loadedModels = false;
      ai.loadingModels = false;
      ai.modelsInFlight = null;
      ai.providers = null;
      ai.copilotConfigured = false;
      ai.copilotError = '';
      ai.copilotErrorDetail = '';
      ai.selectedModelValue = '';
      ai.selectedModelName = '';
      if (ai.open) setAiOpen(false);
    };

    function getSelectedProviderModel() {
      const raw = String(ai.selectedModelValue || '');
      if (!raw || !raw.includes('::')) return null;
      const idx = raw.indexOf('::');
      return { provider: raw.slice(0, idx), model: raw.slice(idx + 2), name: ai.selectedModelName || raw.slice(idx + 2) };
    }

    function openKeysModal() {
      if (!keysModal) return;
      loadAiModels(true);
      updateAiLocalizedCopy();
      keysModal.classList.add('open');
    }
    function closeKeysModal() { if (keysModal) keysModal.classList.remove('open'); }
    if (btnKeys) btnKeys.onclick = openKeysModal;
    if ($('btn-aik-done')) $('btn-aik-done').onclick = closeKeysModal;
    if (keysModal) keysModal.addEventListener('click', (e) => { if (e.target === keysModal) closeKeysModal(); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && keysModal && keysModal.classList.contains('open')) closeKeysModal();
    });
    if ($('btn-ai-oauth-reauth')) {
      $('btn-ai-oauth-reauth').onclick = () => {
        if (typeof window.lncStartGithubOAuth !== 'function') return;
        try {
          if (state.activeRepo && state.activeRepo.fullName) {
            sessionStorage.setItem('latexnc_post_oauth_repo', state.activeRepo.fullName);
            sessionStorage.setItem('latexnc_post_oauth_ai', '1');
          }
        } catch (_) {}
        window.lncStartGithubOAuth('repo read:org read:user workflow');
      };
    }

    for (const provider of ['gemini', 'openai', 'anthropic', 'github_models']) {
      const saveBtn = $(`btn-aik-save-${provider}`);
      const clrBtn = $(`btn-aik-clear-${provider}`);
      const keyInp = $(`ai-key-${provider}`);
      if (saveBtn && keyInp) {
        saveBtn.onclick = async () => {
          const val = keyInp.value.trim();
          if (!val) { toast(T('Collez d’abord votre clé API.', 'Paste your API key first.'), 2500); return; }
          saveBtn.disabled = true;
          try {
            await workerApi('/api/ai/keys', { method: 'POST', body: { provider, apiKey: val } });
            keyInp.value = '';
            await loadAiModels(true);
            toast(T('✓ Clé chiffrée enregistrée dans votre session sécurisée', '✓ Encrypted key saved to your secure session'), 3200);
          } catch (e) {
            toast(`${T('Erreur :', 'Error:')} ${e.message}`, 4000);
          } finally { saveBtn.disabled = false; }
        };
      }
      if (clrBtn) {
        clrBtn.onclick = async () => {
          try {
            await workerApi('/api/ai/keys', { method: 'POST', body: { provider, apiKey: '' } });
            if (keyInp) keyInp.value = '';
            await loadAiModels(true);
            toast(T('Clé supprimée', 'Key removed'), 2200);
          } catch (e) {
            toast(`${T('Erreur :', 'Error:')} ${e.message}`, 3500);
          }
        };
      }
    }

    function getRealLineFromDisp(dispLine) {
      return (Array.isArray(state.trueLineMap) && state.trueLineMap[dispLine]) ? state.trueLineMap[dispLine] : dispLine;
    }

    // Track current editor cursor line & selection silently in the background so the AI always sees active context
    const trackSelection = () => {
      if (!ed) return;
      const val = ed.value || '';
      const s = ed.selectionStart || 0;
      const e = ed.selectionEnd || 0;
      const startDisp = (val.slice(0, s).match(/\n/g) || []).length + 1;
      ai.cursorLine = getRealLineFromDisp(startDisp);
      const lineStartIdx = val.lastIndexOf('\n', Math.max(0, s - 1)) + 1;
      const lineEndIdx = val.indexOf('\n', s);
      ai.currentLineText = val.slice(lineStartIdx, lineEndIdx === -1 ? val.length : lineEndIdx);
      if (e > s) {
        const sel = val.slice(s, e);
        const endPos = e > s && val[e - 1] === '\n' ? e - 1 : e;
        const endDisp = (val.slice(0, endPos).match(/\n/g) || []).length + 1;
        ai.lastSelectionText = sel;
        ai.lastSelectionLines = sel.split('\n').length;
        ai.selStartLine = getRealLineFromDisp(startDisp);
        ai.selEndLine = Math.max(ai.selStartLine, getRealLineFromDisp(endDisp));
      } else {
        ai.lastSelectionText = '';
        ai.lastSelectionLines = 0;
        ai.selStartLine = 0;
        ai.selEndLine = 0;
      }
    };
    if (ed) {
      ed.addEventListener('select', trackSelection);
      ed.addEventListener('mouseup', trackSelection);
      ed.addEventListener('keyup', trackSelection);
      ed.addEventListener('click', trackSelection);
      ed.addEventListener('input', trackSelection);
      ed.addEventListener('focus', trackSelection);
      document.addEventListener('selectionchange', () => {
        if (document.activeElement === ed) trackSelection();
      });
    }

    function setAiOpen(flag) {
      ai.open = Boolean(flag);
      studio.classList.toggle('ai-open', ai.open);
      btnToggle.classList.toggle('active', ai.open);
      closeComposerPopovers();
      if (ai.open) {
        loadAiModels(false);
        trackSelection();
        paintModePicker();
        paintModelTrigger();
        renderMessages();
        if (window.innerWidth <= 768 && typeof window.lncSetMobPane === 'function') window.lncSetMobPane('ai');
        setTimeout(() => { try { inp.focus(); } catch (_) {} }, 60);
      } else if (window.innerWidth <= 768 && studio.dataset.mobPane === 'ai' && typeof window.lncSetMobPane === 'function') {
        window.lncSetMobPane('code');
      }
    }

    btnToggle.onclick = () => setAiOpen(!ai.open);
    if (btnClose) btnClose.onclick = () => setAiOpen(false);
    if (btnClear) {
      btnClear.onclick = () => {
        if (ai.streaming && ai.abortCtrl) ai.abortCtrl.abort();
        persistCurrentThread();
        ai.threadId = '';
        ai.messages = [];
        ai.attachments = [];
        renderAttachmentsRow();
        hideReviewFloat();
        renderMessages();
      };
    }

    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'a') {
        const inEditor = $('panel-editor') && $('panel-editor').classList.contains('active');
        if (!inEditor) return;
        e.preventDefault();
        setAiOpen(!ai.open);
      }
    });

    // Parse ```latexnc-edit ...```, ```latexnc-fs ...```, and regular fenced code blocks safely
    function parseAiMarkdownSegments(rawText) {
      const txt = String(rawText || '').replace(/\r\n/g, '\n');
      const segs = [];
      const fenceRe = /```([^\n]*)\n([\s\S]*?)```/g;
      let lastIdx = 0;
      let m;
      while ((m = fenceRe.exec(txt)) !== null) {
        if (m.index > lastIdx) {
          segs.push({ kind: 'text', text: txt.slice(lastIdx, m.index) });
        }
        const header = (m[1] || '').trim();
        const body = m[2] || '';
        const editM = header.match(/^latexnc-edit\b([\s\S]*)$/i);
        const fsM = header.match(/^latexnc-fs\b/i);
        if (editM) {
          const attrs = editM[1] || '';
          const fileM = attrs.match(/file="([^"]+)"/) || attrs.match(/file=([^\s]+)/);
          const modeM = attrs.match(/mode="([^"]+)"/) || attrs.match(/mode=([^\s]+)/);
          const targetFile = (fileM ? fileM[1] : (state.activeFile || 'main.tex')).trim();
          const mode = (modeM ? modeM[1] : '').toLowerCase();
          const srRe = /<<<<<<<\s*SEARCH\n([\s\S]*?)\n=======\n([\s\S]*?)\n>>>>>>>\s*REPLACE/g;
          const hunks = [];
          let sm;
          while ((sm = srRe.exec(body)) !== null) {
            hunks.push({ search: sm[1], replace: sm[2] });
          }
          if (hunks.length) {
            segs.push({ kind: 'edit', file: targetFile, mode: 'patch', hunks });
          } else {
            segs.push({ kind: 'edit', file: targetFile, mode: mode === 'replace' ? 'replace' : 'replace', fullContent: body.replace(/\n$/, '') });
          }
        } else if (fsM) {
          let parsed = null;
          try { parsed = JSON.parse(body.trim()); } catch (_) { parsed = null; }
          const arr = Array.isArray(parsed) ? parsed : (parsed && typeof parsed === 'object' ? [parsed] : []);
          let pushed = false;
          for (const item of arr) {
            if (!item || typeof item !== 'object') continue;
            const action = String(item.action || '').trim().toLowerCase();
            if (!['create_folder', 'delete_file', 'delete_folder', 'rename'].includes(action)) continue;
            if (action === 'rename') {
              const from = normalizeAiFsPath(item.from);
              const to = normalizeAiFsPath(item.to);
              if (from && to) { segs.push({ kind: 'fs', action, from, to }); pushed = true; }
            } else {
              const p = normalizeAiFsPath(item.path);
              if (p) { segs.push({ kind: 'fs', action, path: p }); pushed = true; }
            }
          }
          if (!pushed) segs.push({ kind: 'code', lang: 'json', code: body.replace(/\n$/, '') });
        } else {
          segs.push({ kind: 'code', lang: header.split(/\s+/)[0] || 'latex', code: body.replace(/\n$/, '') });
        }
        lastIdx = m.index + m[0].length;
      }
      if (lastIdx < txt.length) {
        segs.push({ kind: 'text', text: txt.slice(lastIdx) });
      }
      return segs;
    }

    function applyHunksToText(src, hunks) {
      let cur = String(src || '').replace(/\r\n/g, '\n');
      let appliedCount = 0;
      let firstHitLine = 1;
      for (const h of hunks) {
        const idx = cur.indexOf(h.search);
        if (idx >= 0) {
          if (appliedCount === 0) firstHitLine = cur.slice(0, idx).split('\n').length;
          cur = cur.slice(0, idx) + h.replace + cur.slice(idx + h.search.length);
          appliedCount++;
          continue;
        }
        // Whitespace-trimmed line sequence fallback for minor indentation drift
        const srcLines = cur.split('\n');
        const wantLines = h.search.split('\n').map((l) => l.trim());
        let foundAt = -1;
        for (let i = 0; i <= srcLines.length - wantLines.length; i++) {
          let ok = true;
          for (let j = 0; j < wantLines.length; j++) {
            if (srcLines[i + j].trim() !== wantLines[j]) { ok = false; break; }
          }
          if (ok) { foundAt = i; break; }
        }
        if (foundAt >= 0) {
          if (appliedCount === 0) firstHitLine = foundAt + 1;
          srcLines.splice(foundAt, wantLines.length, ...h.replace.split('\n'));
          cur = srcLines.join('\n');
          appliedCount++;
        }
      }
      return { ok: appliedCount === hunks.length && appliedCount > 0, text: cur, firstHitLine };
    }

    async function applyAiEditProposal(seg, backupsMap = null) {
      if (!canWrite()) {
        toast(T('Projet en lecture seule.', 'Project is read-only.'), 3000);
        return false;
      }
      const targetPath = String(seg.file || '').trim().replace(/^\/+/, '');
      if (isProtectedAiPath(targetPath)) {
        toast(T('Modification bloquée : chemin protégé par la politique de sécurité.', 'Edit blocked: protected path under security policy.'), 4500);
        return false;
      }
      // If editing another existing file in the project, open it cleanly first
      const exists = (state.files || []).find((f) => f.path === targetPath);
      if (exists && state.activeFile !== targetPath) {
        await openFile(targetPath);
      } else if (!exists) {
        if (seg.mode !== 'replace' || typeof seg.fullContent !== 'string') {
          toast(`${T('Fichier introuvable dans le projet :', 'File not found in project:')} ${targetPath}`, 4000);
          return false;
        }
        // Create new file (including nested folders) via GitHub Contents API (protected paths already blocked above!)
        const res = await gh(`${repoApi(state.activeRepo)}/contents/${encodePath(targetPath)}`, {
          method: 'PUT',
          body: { message: `Création de ${targetPath} (Assistant IA LaTeXNC)`, content: utf8ToB64(seg.fullContent) },
        });
        const newSha = (res.json && res.json.content && res.json.content.sha) || '';
        state.files.push({ path: targetPath, sha: newSha, isImage: false, isText: true });
        state.files.sort((a, b) => a.path.localeCompare(b.path));
        state.activeRepo.shas[targetPath] = newSha;
        state.fileCache.set(targetPath, { sha: newSha, text: seg.fullContent });
        expandParentsOf(targetPath);
        renderFilesList();
        rtBroadcast({ type: 'tree_changed' });
        await openFile(targetPath);
        toast(`✓ ${targetPath} ${T('créé et ouvert', 'created & opened')}`, 3000);
        return true;
      }

      // Unfold any folded regions before applying surgical edits so nothing is lost
      const fullCurrent = getEditorFullText();
      if (backupsMap && !backupsMap.has(targetPath)) backupsMap.set(targetPath, fullCurrent);
      if (typeof state.foldedBlocks !== 'undefined' && state.foldedBlocks && state.foldedBlocks.size) {
        ed.value = fullCurrent;
        state.foldedBlocks.clear();
      }
      let nextText = fullCurrent;
      let jumpLine = 1;
      if (seg.mode === 'patch' && Array.isArray(seg.hunks)) {
        const applied = applyHunksToText(fullCurrent, seg.hunks);
        if (!applied.ok) {
          toast(T('Le bloc SEARCH ne correspond plus au fichier actuel (déjà modifié ?).', 'SEARCH block no longer matches current file.'), 4500);
          return false;
        }
        nextText = applied.text;
        jumpLine = applied.firstHitLine;
      } else {
        nextText = String(seg.fullContent || '');
      }

      ed.value = nextText;
      ed.dispatchEvent(new Event('input', { bubbles: true }));
      if (typeof window.lncRefreshVisualIfOpen === 'function') window.lncRefreshVisualIfOpen(true);
      if (jumpLine > 1) jumpWebToLine(jumpLine);
      toast(`✓ ${T('Modification appliquée dans', 'Change applied to')} ${targetPath}`, 2800);
      return true;
    }

    // Guard: never typeset document-level LaTeX source commands as math (only mathematical equations!)
    const AI_NON_MATH_LATEX_RE = /\\(?:documentclass|usepackage|usetheme|setbeamertemplate|defbeamertemplate|includegraphics|section|subsection|subsubsection|chapter|title|author|institute|date|maketitle|tableofcontents|bibliography|bibliographystyle|input|include|definecolor|newcommand|renewcommand|setlength|hspace|vspace|begin\{(?:document|frame|figure|table|center|minipage|itemize|enumerate|tabular|tikzpicture|beamercolorbox)\})/;

    function createAiMathNode(tex, display) {
      const el = document.createElement(display ? 'div' : 'span');
      el.className = (display ? 'ai-math-block' : 'ai-math-inline') + ' notranslate';
      el.setAttribute('translate', 'no');
      el.title = tex;
      const cached = typeof window.lncGetCachedMathSvg === 'function' ? window.lncGetCachedMathSvg(tex, display) : '';
      if (cached) {
        el.innerHTML = cached;
      } else {
        const fb = document.createElement('span');
        fb.className = 'ai-math-pending';
        fb.textContent = tex;
        el.appendChild(fb);
        if (typeof window.lncRenderMathSvg === 'function') {
          window.lncRenderMathSvg(tex, display).then((svgHtml) => {
            if (!el.isConnected || !svgHtml) return;
            if (svgHtml.includes('class="math-err"')) return;
            el.innerHTML = svgHtml;
          }).catch(() => {});
        }
      }
      return el;
    }

    function looksLikeValidInlineDollarMath(inner) {
      const t = String(inner || '');
      if (!t || t.length > 260 || t.includes('\n')) return false;
      if (/^\s|\s$/.test(t)) return false; // currency/prose guard: no leading or trailing space inside $...$
      if (AI_NON_MATH_LATEX_RE.test(t)) return false;
      // Reject obvious currency fragments like "$50 et $100" where inner starts with digits + words and no math symbols
      if (/^\d[\d.,]*\s+[a-zA-ZÀ-ÿ]/.test(t) && !/[\\^_=<>±×÷∈∀∃∑∫∂]/.test(t)) return false;
      return true;
    }

    // Safe DOM-only inline markdown + LaTeX math renderer — ZERO raw HTML injection!
    // Priority: 1) `inline code` (never math-rendered!)  2) \(...\) / \[...\] / $$...$$ / $...$ (equations only)  3) **bold**
    function appendSafeInlineText(parent, text) {
      const re = /(`[^`\n]+`|\\\[[\s\S]+?\\\]|\$\$[\s\S]+?\$\$|\\\([\s\S]+?\\\)|(?<!\\)\$(?!\$)([^$\n]+?)(?<!\\)\$|\*\*[^*\n]+\*\*)/g;
      let last = 0;
      let m;
      while ((m = re.exec(text)) !== null) {
        if (m.index > last) parent.appendChild(document.createTextNode(text.slice(last, m.index)));
        const tok = m[0];
        if (tok.startsWith('`')) {
          const code = document.createElement('code');
          code.className = 'notranslate';
          code.setAttribute('translate', 'no');
          code.style.cssText = 'padding:1px 4px;border-radius:4px;background:var(--bg-2);border:1px solid var(--border-1);font-family:var(--font-mono);font-size:11.5px;';
          code.textContent = tok.slice(1, -1);
          parent.appendChild(code);
        } else if (tok.startsWith('\\[') && tok.endsWith('\\]')) {
          const inner = tok.slice(2, -2).trim();
          if (inner && !AI_NON_MATH_LATEX_RE.test(inner)) parent.appendChild(createAiMathNode(inner, true));
          else parent.appendChild(document.createTextNode(tok));
        } else if (tok.startsWith('$$') && tok.endsWith('$$')) {
          const inner = tok.slice(2, -2).trim();
          if (inner && !AI_NON_MATH_LATEX_RE.test(inner)) parent.appendChild(createAiMathNode(inner, true));
          else parent.appendChild(document.createTextNode(tok));
        } else if (tok.startsWith('\\(') && tok.endsWith('\\)')) {
          const inner = tok.slice(2, -2).trim();
          if (inner && !AI_NON_MATH_LATEX_RE.test(inner)) parent.appendChild(createAiMathNode(inner, false));
          else parent.appendChild(document.createTextNode(tok));
        } else if (tok.startsWith('$') && tok.endsWith('$')) {
          const inner = tok.slice(1, -1);
          if (looksLikeValidInlineDollarMath(inner)) parent.appendChild(createAiMathNode(inner.trim(), false));
          else parent.appendChild(document.createTextNode(tok));
        } else if (tok.startsWith('**') && tok.endsWith('**')) {
          const st = document.createElement('strong');
          appendSafeInlineText(st, tok.slice(2, -2));
          parent.appendChild(st);
        } else {
          parent.appendChild(document.createTextNode(tok));
        }
        last = m.index + tok.length;
      }
      if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
    }

    function formatResolvedModelName(rawModelId) {
      const id = String(rawModelId || '').trim();
      if (!id || id.toLowerCase() === 'auto') return '';
      const low = id.toLowerCase();
      const all = getAllAvailableModels();
      const exact = all.find((m) => m.id.toLowerCase() === low || m.id.toLowerCase().endsWith('/' + low));
      if (exact && exact.name && exact.id.toLowerCase() !== 'auto') return exact.name;
      // Strip provider prefix (e.g. openai/) and date snapshot suffix (-20250929 or -2025-04-14)
      let s = id.replace(/^[a-z0-9_-]+\//i, '').replace(/-(?:20\d{6}|20\d{2}-\d{2}-\d{2})$/, '');
      s = s.replace(/^gpt-/i, 'GPT-');
      s = s.replace(/^claude-/i, 'Claude ');
      s = s.replace(/^gemini-/i, 'Gemini ');
      s = s.replace(/^deepseek-/i, 'DeepSeek ');
      s = s.replace(/^grok-/i, 'Grok ');
      // Format Claude version hyphens cleanly (e.g. Claude opus-5-6 -> Claude Opus 5.6, fable-5-2 -> Fable 5.2)
      if (/^Claude /i.test(s)) {
        s = s.replace(/\b(sonnet|opus|haiku|fable)\b/gi, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase())
          .replace(/-(\d+)-(\d+)\b/g, ' $1.$2')
          .replace(/-/g, ' ');
      } else {
        s = s.replace(/\b(pro|flash|mini|nano|turbo|preview|thinking|max|ultra|lite|carbon|neon|hydrogen|helium|astra|sol|luna|codex)\b/gi, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase());
        if (/^GPT-/i.test(s)) s = s.replace(/^(GPT-\d+(?:\.\d+)?)-([A-Za-z])/i, '$1 $2');
        if (/^(Gemini|DeepSeek|Grok) /i.test(s)) s = s.replace(/-/g, ' ');
      }
      return s.replace(/\s+/g, ' ').trim();
    }

    function extractInlineThinkBlocks(rawText) {
      const s = String(rawText || '');
      let inlineThought = '';
      let cleanContent = '';
      let inOpenThink = false;
      let idx = 0;
      while (idx < s.length) {
        const openIdx = s.indexOf('<think>', idx);
        if (openIdx === -1) {
          cleanContent += s.slice(idx);
          break;
        }
        cleanContent += s.slice(idx, openIdx);
        const closeIdx = s.indexOf('</think>', openIdx + 7);
        if (closeIdx === -1) {
          inlineThought += (inlineThought ? '\n' : '') + s.slice(openIdx + 7);
          inOpenThink = true;
          break;
        }
        inlineThought += (inlineThought ? '\n' : '') + s.slice(openIdx + 7, closeIdx);
        idx = closeIdx + 8;
      }
      return { inlineThought: inlineThought.trim(), cleanContent, inOpenThink };
    }

    function formatThoughtDuration(ms) {
      const n = Number(ms || 0);
      if (!Number.isFinite(n) || n <= 0) return '';
      const secs = n / 1000;
      if (secs < 1) return isEn() ? '< 1s' : '< 1 s';
      const rounded = secs < 10 ? secs.toFixed(1) : String(Math.round(secs));
      return isEn() ? `${rounded}s` : `${rounded.replace('.', ',')} s`;
    }

    function appendThoughtStep(msg, kind, text) {
      if (!msg || !text) return;
      const clean = String(text).trim().slice(0, 220);
      if (!clean) return;
      if (!Array.isArray(msg.steps)) msg.steps = [];
      const last = msg.steps[msg.steps.length - 1];
      if (last && last.text === clean) return;
      if (msg.steps.length < 18) msg.steps.push({ kind: kind || 'status', text: clean });
    }

    function renderAssistantRole(roleEl, m) {
      if (!roleEl || !m) return;
      roleEl.innerHTML = '';
      const isAutoRequested = String(m.modelId || '').toLowerCase() === 'auto';
      const effectiveId = m.resolvedModelId || m.modelId || '';
      const ico = document.createElement('span');
      ico.className = 'ai-role-ico';
      ico.innerHTML = getVendorSvg(m.provider || '', effectiveId || m.modelLabel || '');
      const lbl = document.createElement('span');
      lbl.className = 'notranslate';
      lbl.setAttribute('translate', 'no');
      if (isAutoRequested && m.resolvedModelName) {
        lbl.textContent = m.resolvedModelName;
      } else {
        lbl.textContent = m.resolvedModelName || m.modelLabel || T('Copilot IA', 'Copilot AI');
      }
      roleEl.append(ico, lbl);
      if (isAutoRequested && m.resolvedModelName) {
        const pill = document.createElement('span');
        pill.className = 'ai-model-auto-pill notranslate';
        pill.setAttribute('translate', 'no');
        pill.textContent = 'Auto';
        pill.title = T(`Sélectionné automatiquement par GitHub Copilot (${m.resolvedModelId || m.resolvedModelName})`, `Automatically selected by GitHub Copilot (${m.resolvedModelId || m.resolvedModelName})`);
        roleEl.appendChild(pill);
      }
    }

    function buildThoughtAccordion(msg, combinedThought, isActivelyThinking) {
      const steps = Array.isArray(msg.steps) ? msg.steps : [];
      const hasContent = Boolean(combinedThought || steps.length || isActivelyThinking);
      if (!hasContent) return null;

      const wrap = document.createElement('div');
      wrap.className = 'ai-thought-wrap';
      const autoOpen = isActivelyThinking && Boolean(combinedThought || steps.length);
      const isOpen = typeof msg.thoughtOpen === 'boolean' ? msg.thoughtOpen : autoOpen;
      if (isOpen) wrap.classList.add('open');

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ai-thought-btn' + (isActivelyThinking ? ' live' : '');
      btn.setAttribute('aria-expanded', String(isOpen));

      const chev = document.createElement('span');
      chev.className = 'ai-thought-chev';
      chev.innerHTML = AI_SVG.chevron;
      btn.appendChild(chev);

      if (isActivelyThinking) {
        const dot = document.createElement('span');
        dot.className = 'ai-thought-dot';
        btn.appendChild(dot);
      }

      const lbl = document.createElement('span');
      lbl.className = 'ai-thought-lbl';
      const elapsedMs = isActivelyThinking && msg.startedAt
        ? Math.max(0, Date.now() - msg.startedAt)
        : (msg.thoughtMs || 0);
      const durStr = formatThoughtDuration(elapsedMs);
      if (isActivelyThinking) {
        const baseLbl = (msg.liveStatus && msg.liveStatus !== 'thinking')
          ? msg.liveStatus
          : T('Réflexion en cours…', 'Thinking…');
        lbl.textContent = durStr ? `${baseLbl} · ${durStr}` : baseLbl;
      } else {
        lbl.textContent = durStr
          ? T(`A réfléchi pendant ${durStr}`, `Thought for ${durStr}`)
          : T('Réflexion', 'Thought process');
      }
      btn.appendChild(lbl);
      btn.onclick = () => {
        const next = !wrap.classList.contains('open');
        msg.thoughtOpen = next;
        wrap.classList.toggle('open', next);
        btn.setAttribute('aria-expanded', String(next));
      };
      wrap.appendChild(btn);

      if (steps.length || combinedThought) {
        const body = document.createElement('div');
        body.className = 'ai-thought-body';
        if (steps.length) {
          const stepsEl = document.createElement('div');
          stepsEl.className = 'ai-thought-steps';
          const stepIconMap = {
            file: AI_SVG.file,
            model: AI_SVG.spark,
            edit: AI_SVG.diff,
            fs: AI_SVG.folder,
            check: AI_SVG.check,
            status: AI_SVG.spark,
          };
          steps.forEach((st, i) => {
            const row = document.createElement('div');
            row.className = 'ai-thought-step' + (isActivelyThinking && i === steps.length - 1 ? ' active' : '');
            const ico = document.createElement('span');
            ico.className = 'ai-thought-step-ico';
            ico.innerHTML = stepIconMap[st.kind] || AI_SVG.spark;
            const txt = document.createElement('span');
            txt.textContent = st.text;
            row.append(ico, txt);
            stepsEl.appendChild(row);
          });
          body.appendChild(stepsEl);
        }
        if (combinedThought) {
          const th = document.createElement('div');
          th.className = 'ai-thought-text';
          th.textContent = combinedThought;
          body.appendChild(th);
          if (isActivelyThinking && isOpen) {
            queueMicrotask(() => { th.scrollTop = th.scrollHeight; });
          }
        }
        wrap.appendChild(body);
      }
      return wrap;
    }

    function renderAssistantBubble(bubble, msgOrText, isStreamingNow = false) {
      bubble.innerHTML = '';
      const msg = (msgOrText && typeof msgOrText === 'object')
        ? msgOrText
        : { content: String(msgOrText || '') };
      const { inlineThought, cleanContent, inOpenThink } = extractInlineThinkBlocks(msg.content || '');
      const combinedThought = [String(msg.thought || '').trim(), inlineThought].filter(Boolean).join('\n\n');
      const isActivelyThinking = Boolean(isStreamingNow && (!cleanContent.trim() || inOpenThink));

      const thoughtNode = buildThoughtAccordion(msg, combinedThought, isActivelyThinking);
      if (thoughtNode) bubble.appendChild(thoughtNode);

      if (!cleanContent.trim()) return;
      const segs = parseAiMarkdownSegments(cleanContent);
      for (const seg of segs) {
        if (seg.kind === 'text') {
          const trimmed = seg.text.trim();
          if (!trimmed) continue;
          // Render clean markdown headings & paragraphs directly in the column (DOM-only, zero raw HTML)
          const blocks = trimmed.split(/\n{2,}/);
          for (const blk of blocks) {
            const b = blk.trim();
            if (!b) continue;
            const hm = b.match(/^#{1,4}\s+(.+)$/);
            if (hm && !b.includes('\n')) {
              const h = document.createElement('div');
              h.className = 'ai-md-h';
              appendSafeInlineText(h, hm[1].trim());
              bubble.appendChild(h);
            } else {
              const p = document.createElement('div');
              p.className = 'ai-md-p';
              appendSafeInlineText(p, b);
              bubble.appendChild(p);
            }
          }
        } else if (seg.kind === 'code') {
          const box = document.createElement('div');
          box.className = 'ai-md-code notranslate';
          box.setAttribute('translate', 'no');
          const head = document.createElement('div');
          head.className = 'ai-md-code-head';
          const langLbl = document.createElement('span');
          langLbl.textContent = seg.lang || 'latex';
          const acts = document.createElement('div');
          acts.style.cssText = 'display:flex;gap:4px;';
          const copyBtn = document.createElement('button');
          copyBtn.type = 'button';
          copyBtn.className = 'rev-btn-sm';
          copyBtn.textContent = T('Copier', 'Copy');
          copyBtn.onclick = () => {
            navigator.clipboard.writeText(seg.code).then(() => toast(T('✓ Copié', '✓ Copied'), 1800)).catch(() => {});
          };
          const insBtn = document.createElement('button');
          insBtn.type = 'button';
          insBtn.className = 'rev-btn-sm ok';
          insBtn.textContent = T('Insérer', 'Insert');
          insBtn.disabled = !canWrite();
          insBtn.onclick = () => {
            if (!canWrite() || !ed) return;
            const s = ed.selectionStart || 0;
            const e = ed.selectionEnd || 0;
            ed.focus();
            ed.setRangeText(seg.code, s, e, 'end');
            ed.dispatchEvent(new Event('input', { bubbles: true }));
            toast(T('✓ Inséré au curseur', '✓ Inserted at cursor'), 2000);
          };
          acts.append(copyBtn, insBtn);
          head.append(langLbl, acts);
          const pre = document.createElement('pre');
          pre.textContent = seg.code;
          box.append(head, pre);
          bubble.appendChild(box);
        } else if (seg.kind === 'fs') {
          const card = document.createElement('div');
          card.className = 'ai-edit-card notranslate';
          card.setAttribute('translate', 'no');
          const head = document.createElement('div');
          head.className = 'ai-edit-head';
          const fsMeta = {
            create_folder: { ico: AI_SVG.folderPlus, title: T('Créer un dossier', 'Create folder'), badge: T('Dossier', 'Folder'), danger: false },
            delete_file: { ico: AI_SVG.trash, title: T('Supprimer un fichier', 'Delete file'), badge: T('Suppression', 'Delete'), danger: true },
            delete_folder: { ico: AI_SVG.trash, title: T('Supprimer un dossier', 'Delete folder'), badge: T('Suppression', 'Delete'), danger: true },
            rename: { ico: AI_SVG.rename, title: T('Renommer / déplacer', 'Rename / move'), badge: T('Renommage', 'Rename'), danger: false },
          }[seg.action] || { ico: AI_SVG.folder, title: seg.action, badge: 'Agent', danger: false };
          const titleLbl = document.createElement('span');
          titleLbl.style.cssText = 'display:inline-flex;align-items:center;gap:5px;';
          titleLbl.innerHTML = `<span style="display:inline-flex;width:13px;height:13px;">${fsMeta.ico}</span><span>${esc(fsMeta.title)}</span>`;
          const badge = document.createElement('span');
          badge.className = 'pill ' + (fsMeta.danger ? 'pill-ro' : 'pill-priv');
          badge.style.fontSize = '10px';
          badge.textContent = fsMeta.badge;
          head.append(titleLbl, badge);
          card.appendChild(head);

          const body = document.createElement('div');
          body.className = 'ai-fs-body' + (fsMeta.danger ? ' danger' : '');
          body.textContent = seg.action === 'rename'
            ? `${seg.from}  →  ${seg.to}`
            : (seg.action.includes('folder') ? `${seg.path}/` : seg.path);
          card.appendChild(body);

          if (isSegProtected(seg)) {
            const blk = document.createElement('div');
            blk.className = 'ai-edit-blocked';
            blk.style.cssText = 'display:flex;align-items:center;gap:6px;';
            blk.innerHTML = `${AI_SVG.shield}<span>${esc(T('Bloqué : chemin protégé (.github/, déploiement ou clé temps réel)', 'Blocked: protected path (.github/, deployment or realtime key)'))}</span>`;
            card.appendChild(blk);
          } else {
            const acts = document.createElement('div');
            acts.className = 'ai-edit-acts';
            const ignBtn = document.createElement('button');
            ignBtn.type = 'button';
            ignBtn.className = 'rev-btn-sm no';
            ignBtn.textContent = T('✕ Ignorer', '✕ Dismiss');
            const appBtn = document.createElement('button');
            appBtn.type = 'button';
            appBtn.className = 'rev-btn-sm ' + (fsMeta.danger ? 'no' : 'ok');
            appBtn.textContent = fsMeta.danger ? T('✓ Supprimer', '✓ Delete') : T('✓ Appliquer', '✓ Apply');
            appBtn.disabled = !canWrite() || isStreamingNow;
            if (!canWrite()) appBtn.title = T('Projet en lecture seule', 'Read-only project');
            ignBtn.onclick = () => {
              acts.innerHTML = `<span class="rev-status-tag rejected">${esc(T('Ignoré', 'Dismissed'))}</span>`;
            };
            appBtn.onclick = async () => {
              appBtn.disabled = true;
              const ok = await applyAiFsAction(seg);
              if (ok) acts.innerHTML = `<span class="rev-status-tag accepted">${esc(T('✓ Appliqué', '✓ Applied'))}</span>`;
              else appBtn.disabled = false;
            };
            acts.append(ignBtn, appBtn);
            card.appendChild(acts);
          }
          bubble.appendChild(card);
        } else if (seg.kind === 'edit') {
          const card = document.createElement('div');
          card.className = 'ai-edit-card notranslate';
          card.setAttribute('translate', 'no');
          const head = document.createElement('div');
          head.className = 'ai-edit-head';
          const fileLbl = document.createElement('span');
          fileLbl.style.cssText = 'display:inline-flex;align-items:center;gap:5px;';
          fileLbl.innerHTML = `${AI_SVG.diff}<span>${esc(seg.file)}</span>`;
          const badge = document.createElement('span');
          badge.className = 'pill pill-priv';
          badge.style.fontSize = '10px';
          badge.textContent = seg.mode === 'patch' ? 'Diff' : T('Fichier complet', 'Full file');
          head.append(fileLbl, badge);
          card.appendChild(head);

          const body = document.createElement('div');
          body.className = 'ai-edit-body';
          if (seg.mode === 'patch' && Array.isArray(seg.hunks)) {
            for (const h of seg.hunks) {
              for (const dl of h.search.split('\n').slice(0, 18)) {
                const r = document.createElement('div');
                r.className = 'rev-diff-row rev-diff-del';
                r.textContent = `- ${dl}`;
                body.appendChild(r);
              }
              for (const al of h.replace.split('\n').slice(0, 24)) {
                const r = document.createElement('div');
                r.className = 'rev-diff-row rev-diff-add';
                r.textContent = `+ ${al}`;
                body.appendChild(r);
              }
            }
          } else {
            for (const al of String(seg.fullContent || '').split('\n').slice(0, 28)) {
              const r = document.createElement('div');
              r.className = 'rev-diff-row rev-diff-add';
              r.textContent = `+ ${al}`;
              body.appendChild(r);
            }
          }
          card.appendChild(body);

          if (isProtectedAiPath(seg.file)) {
            const blk = document.createElement('div');
            blk.className = 'ai-edit-blocked';
            blk.style.cssText = 'display:flex;align-items:center;gap:6px;';
            blk.innerHTML = `${AI_SVG.shield}<span>${esc(T('Bloqué : chemin protégé (.github/, déploiement ou clé temps réel)', 'Blocked: protected path (.github/, deployment or realtime key)'))}</span>`;
            card.appendChild(blk);
          } else {
            const acts = document.createElement('div');
            acts.className = 'ai-edit-acts';
            const ignBtn = document.createElement('button');
            ignBtn.type = 'button';
            ignBtn.className = 'rev-btn-sm no';
            ignBtn.textContent = T('✕ Ignorer', '✕ Dismiss');
            const appBtn = document.createElement('button');
            appBtn.type = 'button';
            appBtn.className = 'rev-btn-sm ok';
            appBtn.textContent = T('✓ Appliquer', '✓ Apply');
            appBtn.disabled = !canWrite() || isStreamingNow;
            if (!canWrite()) appBtn.title = T('Projet en lecture seule', 'Read-only project');
            ignBtn.onclick = () => {
              acts.innerHTML = `<span class="rev-status-tag rejected">${esc(T('Ignoré', 'Dismissed'))}</span>`;
            };
            appBtn.onclick = async () => {
              appBtn.disabled = true;
              const ok = await applyAiEditProposal(seg);
              if (ok) {
                acts.innerHTML = `<span class="rev-status-tag accepted">${esc(T('✓ Appliqué', '✓ Applied'))}</span>`;
              } else {
                appBtn.disabled = false;
              }
            };
            acts.append(ignBtn, appBtn);
            card.appendChild(acts);
          }
          bubble.appendChild(card);
        }
      }
    }

    function renderMessages() {
      msgBox.innerHTML = '';
      if (!ai.messages.length) {
        const empty = document.createElement('div');
        empty.className = 'ai-empty';
        const title = document.createElement('div');
        title.className = 'ai-empty-title';
        title.textContent = T('Co-auteur LaTeX intégré', 'Integrated LaTeX Co-Author');
        const sub = document.createElement('div');
        sub.className = 'ai-empty-sub';
        const hasAnyProvider = Boolean(getSelectedProviderModel());
        const isConnecting = !hasAnyProvider && ai.loadingModels;
        sub.textContent = hasAnyProvider
          ? T('Posez une question, joignez une image ou un PDF, corrigez des erreurs ou laissez l’Agent modifier et organiser vos fichiers LaTeX.', 'Ask a question, attach an image or PDF, fix compile errors, or let Agent edit and organize your LaTeX files.')
          : isConnecting
            ? T('Connexion automatique à GitHub Copilot…', 'Connecting to GitHub Copilot…')
            : T('Connectez GitHub Copilot (via ai-agent) ou ajoutez une clé API personnelle (Gemini gratuit, OpenAI, Claude) pour démarrer.', 'Connect GitHub Copilot (via ai-agent) or add a personal API key (free Gemini, OpenAI, Claude) to get started.');
        empty.append(title, sub);
        if (!hasAnyProvider && !isConnecting) {
          const setupBtn = document.createElement('button');
          setupBtn.type = 'button';
          setupBtn.className = 'btn btn-ol';
          setupBtn.style.cssText = 'display:inline-flex;align-items:center;gap:6px;';
          setupBtn.innerHTML = `${AI_SVG.key}<span>${esc(T('Configurer un fournisseur IA', 'Configure an AI provider'))}</span>`;
          setupBtn.onclick = openKeysModal;
          empty.appendChild(setupBtn);
        }
        const grid = document.createElement('div');
        grid.className = 'ai-quick-grid';
        const quickPrompts = [
          {
            ico: AI_SVG.wrench,
            label: T('Corriger les erreurs LaTeX', 'Fix LaTeX errors'),
            prompt: T('Analyse mon fichier et le log d’erreur LaTeX, explique le problème et propose un bloc latexnc-edit minimal pour le corriger.', 'Analyze my file and LaTeX error log, explain the issue, and propose a minimal latexnc-edit block to fix it.'),
          },
          {
            ico: AI_SVG.pen,
            label: T('Améliorer la rédaction académique', 'Polish academic writing'),
            prompt: T('Améliore la clarté et le style scientifique de ma sélection (ou de la section active) sans changer le sens ni les notations mathématiques, via un bloc latexnc-edit.', 'Improve the clarity and scientific style of my selection (or active section) without altering mathematical notation, using a latexnc-edit block.'),
          },
          {
            ico: AI_SVG.sigma,
            label: T('Écrire une équation ou un tableau booktabs', 'Write an equation or booktabs table'),
            prompt: T('Aide-moi à rédiger un tableau booktabs propre ou un système d’équations alignées adapté à mon document.', 'Help me write a clean booktabs table or aligned equation system matching my document style.'),
          },
          {
            ico: AI_SVG.check,
            label: T('Vérifier la cohérence du document', 'Check document consistency'),
            prompt: T('Vérifie la cohérence des notations, références croisées et citations dans les fichiers du projet, et liste les améliorations prioritaires.', 'Check consistency of notations, cross-references, and citations across the project files, and list priority improvements.'),
          },
        ];
        for (const qp of quickPrompts) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'ai-quick-btn';
          b.innerHTML = `${qp.ico}<span>${esc(qp.label)}</span>`;
          b.onclick = () => sendPrompt(qp.prompt);
          grid.appendChild(b);
        }
        empty.appendChild(grid);
        msgBox.appendChild(empty);
        return;
      }

      ai.messages.forEach((m, idx) => {
        const wrap = document.createElement('div');
        wrap.className = `ai-msg ${m.role}`;
        const role = document.createElement('div');
        role.className = 'ai-msg-role';
        if (m.role === 'user') {
          role.textContent = state.user ? `@${state.user.login}` : T('Vous', 'You');
        } else {
          renderAssistantRole(role, m);
        }
        const bubble = document.createElement('div');
        bubble.className = 'ai-msg-bubble';
        const isLastStreaming = ai.streaming && idx === ai.messages.length - 1 && m.role === 'assistant';
        if (m.role === 'user') {
          if (Array.isArray(m.attachments) && m.attachments.length) {
            const attList = document.createElement('div');
            attList.className = 'ai-msg-atts notranslate';
            attList.setAttribute('translate', 'no');
            for (const a of m.attachments) {
              const p = document.createElement('span');
              p.className = 'ai-msg-att-pill';
              p.innerHTML = `${a.kind === 'image' ? AI_SVG.image : AI_SVG.file}<span>${esc(a.name)}</span>`;
              attList.appendChild(p);
            }
            bubble.appendChild(attList);
          }
          const txtNode = document.createElement('div');
          txtNode.textContent = m.content;
          bubble.appendChild(txtNode);
        } else {
          renderAssistantBubble(bubble, m, isLastStreaming);
        }
        wrap.append(role, bubble);
        msgBox.appendChild(wrap);
      });
      msgBox.scrollTop = msgBox.scrollHeight;
    }

    function normalizeSearchTokens(str) {
      return String(str || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length >= 2);
    }

    async function renderProjectPdfAssetForAi(pdfBytes, filePath) {
      const pdfjsLib = window.pdfjsLib || await import('/vendor/pdfjs-6.2.108/build/pdf.mjs').catch(() => null);
      if (!pdfjsLib) return { image: null, text: '' };
      window.pdfjsLib = pdfjsLib;
      pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs-6.2.108/build/pdf.worker.mjs';
      const doc = await pdfjsLib.getDocument({
        data: pdfBytes.slice(0),
        enableScripting: false,
        cMapUrl: '/vendor/pdfjs-6.2.108/cmaps/',
        cMapPacked: true,
        standardFontDataUrl: '/vendor/pdfjs-6.2.108/standard_fonts/',
        wasmUrl: '/vendor/pdfjs-6.2.108/wasm/',
      }).promise;
      let textOut = '';
      try {
        const maxTxtPages = Math.min(doc.numPages || 0, 5);
        const chunks = [];
        for (let p = 1; p <= maxTxtPages; p++) {
          const pg = await doc.getPage(p);
          const tc = await pg.getTextContent();
          const line = (tc.items || []).map((it) => (it && typeof it.str === 'string' ? it.str : '')).join(' ').replace(/\s+/g, ' ').trim();
          if (line) chunks.push(`[Page ${p}/${doc.numPages}] ${line}`);
        }
        textOut = chunks.join('\n').slice(0, 12000);
      } catch (_) {}
      let imgObj = null;
      if (doc.numPages >= 1) {
        try {
          const page1 = await doc.getPage(1);
          const baseVp = page1.getViewport({ scale: 1 });
          const maxDim = Math.max(baseVp.width || 600, baseVp.height || 600);
          const scale = Math.max(1.2, Math.min(2.6, 1350 / maxDim));
          const vp = page1.getViewport({ scale });
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.min(1600, Math.round(vp.width)));
          canvas.height = Math.max(1, Math.min(1800, Math.round(vp.height)));
          const ctx2d = canvas.getContext('2d');
          ctx2d.fillStyle = '#ffffff';
          ctx2d.fillRect(0, 0, canvas.width, canvas.height);
          await page1.render({ canvasContext: ctx2d, viewport: vp }).promise;
          let mimeType = 'image/png';
          let dataUrl = canvas.toDataURL('image/png');
          if (dataUrl.length > 680_000) {
            mimeType = 'image/jpeg';
            dataUrl = canvas.toDataURL('image/jpeg', 0.88);
          }
          const b64 = dataUrl.split(',')[1] || '';
          if (b64) {
            imgObj = {
              name: `${filePath} (page 1)`,
              projectPath: filePath,
              kind: 'image',
              mimeType,
              dataBase64: b64,
            };
          }
        } catch (_) {}
      }
      try { doc.destroy(); } catch (_) {}
      return { image: imgObj, text: textOut };
    }

    async function prepareProjectImageForAi(rawB64, filePath) {
      const ext = filePath.split('.').pop().toLowerCase().replace('jpg', 'jpeg');
      const rawMime = ext === 'png' ? 'image/png' : (ext === 'webp' ? 'image/webp' : (ext === 'gif' ? 'image/gif' : 'image/jpeg'));
      if (rawB64.length <= 650_000) {
        return { name: filePath, projectPath: filePath, kind: 'image', mimeType: rawMime, dataBase64: rawB64 };
      }
      try {
        const dataUrl = `data:${rawMime};base64,${rawB64}`;
        const img = await new Promise((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = reject;
          el.src = dataUrl;
        });
        const maxSide = 1450;
        const ratio = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round((img.width || 800) * ratio));
        canvas.height = Math.max(1, Math.round((img.height || 600) * ratio));
        const ctx2d = canvas.getContext('2d');
        ctx2d.fillStyle = '#ffffff';
        ctx2d.fillRect(0, 0, canvas.width, canvas.height);
        ctx2d.drawImage(img, 0, 0, canvas.width, canvas.height);
        const outUrl = canvas.toDataURL('image/jpeg', 0.86);
        return {
          name: filePath,
          projectPath: filePath,
          kind: 'image',
          mimeType: 'image/jpeg',
          dataBase64: outUrl.split(',')[1] || rawB64.slice(0, 0),
        };
      } catch (_) {
        return null;
      }
    }

    async function gatherProjectContext(promptText = '', existingAttCount = 0, onStep = null) {
      const allSafeFiles = (state.files || []).filter((f) => !isProtectedAiPath(f.path));
      // Include ALL folders + ALL file paths across the entire project
      const folderSet = new Set();
      for (const f of allSafeFiles) {
        const parts = f.path.split('/');
        let acc = '';
        for (let i = 0; i < parts.length - 1; i++) {
          acc = acc ? `${acc}/${parts[i]}` : parts[i];
          folderSet.add(`${acc}/`);
        }
      }
      const projectTree = [...Array.from(folderSet).sort(), ...allSafeFiles.map((f) => f.path)];
      const files = [];
      const projectAttachments = [];
      const activeObj = allSafeFiles.find((f) => f.path === state.activeFile);
      let activeTexContent = '';
      if (activeObj && activeObj.isText && !activeObj.isImage && ed) {
        activeTexContent = getEditorFullText().slice(0, 60000);
        files.push({ path: activeObj.path, content: activeTexContent });
      }

      const recentHistoryText = ai.messages
        .slice(0, -1)
        .slice(-4)
        .map((m) => String(m && m.content || '').slice(0, 600))
        .join('\n');
      const promptTokSet = new Set(normalizeSearchTokens(promptText));
      const historyTokSet = new Set(normalizeSearchTokens(recentHistoryText));
      const STOP_TOKS = new Set(['le', 'la', 'les', 'un', 'une', 'des', 'du', 'de', 'mon', 'ma', 'mes', 'ton', 'son', 'est', 'sont', 'il', 'elle', 'et', 'ou', 'en', 'sur', 'dans', 'pour', 'avec', 'par', 'the', 'my', 'is', 'are', 'in', 'of', 'to', 'and', 'or', 'pdf', 'png', 'jpg', 'jpeg', 'webp', 'tex', 'bib']);
      const scorePathAgainstText = (filePath, rawText, tokSet) => {
        const lowPrompt = String(rawText || '').toLowerCase();
        const lowPath = filePath.toLowerCase();
        const base = lowPath.split('/').pop() || lowPath;
        const stem = base.replace(/\.[^.]+$/, '');
        if (lowPrompt.includes(lowPath) || lowPrompt.includes(base)) return 150;
        const stemToks = normalizeSearchTokens(stem).filter((t) => !STOP_TOKS.has(t));
        if (!stemToks.length) return 0;
        let hits = 0;
        for (const t of stemToks) {
          if (tokSet.has(t)) hits++;
        }
        if (hits === 0) return 0;
        return hits === stemToks.length ? 110 + hits * 10 : hits * 35;
      };
      const scorePathAgainstPrompt = (filePath) => {
        const curScore = scorePathAgainstText(filePath, promptText, promptTokSet);
        if (curScore > 0) return curScore;
        const histScore = scorePathAgainstText(filePath, recentHistoryText, historyTokSet);
        return histScore > 0 ? Math.round(histScore * 0.7) : 0;
      };

      // Automatically attach ALL text files across ALL folders (including .svg XML, .tex, .bib, .cls, .sty, .csv, .py, etc.)
      const rankFile = (p) => {
        const pm = scorePathAgainstPrompt(p);
        if (pm >= 100) return -1;
        if (/^main\.tex$/i.test(p)) return 0;
        if (/\.tex$/i.test(p)) return 1;
        if (/\.bib$/i.test(p)) return 2;
        if (/\.(cls|sty)$/i.test(p)) return 3;
        if (/\.(tikz|pgf|svg|md|txt|csv|dat|json|py|m)$/i.test(p)) return 4;
        return 5;
      };
      const isReadableTextFile = (f) => (f.isText && !f.isImage) || /\.svg$/i.test(f.path);
      const otherTextFiles = allSafeFiles
        .filter((f) => isReadableTextFile(f) && f.path !== state.activeFile)
        .sort((a, b) => rankFile(a.path) - rankFile(b.path) || a.path.localeCompare(b.path))
        .slice(0, 50);

      const missing = otherTextFiles.filter((f) => {
        const c = state.fileCache.get(f.path);
        return !c || c.sha !== f.sha || typeof c.text !== 'string';
      });
      if (missing.length && state.activeRepo) {
        let nextIdx = 0;
        const worker = async () => {
          while (nextIdx < missing.length) {
            const f = missing[nextIdx++];
            try {
              const b = await ghWithRetry(`${repoApi(state.activeRepo)}/git/blobs/${f.sha}`);
              const txt = b64ToUtf8(String(b.json.content || '').replace(/\s+/g, ''));
              state.fileCache.set(f.path, { sha: f.sha, text: txt });
            } catch (_) {}
          }
        };
        await Promise.all(Array.from({ length: Math.min(6, missing.length) }, worker));
      }

      let budget = 250_000;
      for (const f of otherTextFiles) {
        if (budget <= 0) break;
        const cached = state.fileCache.get(f.path);
        if (!cached || typeof cached.text !== 'string') continue;
        const chunk = cached.text.slice(0, Math.min(40_000, budget));
        if (!chunk) continue;
        budget -= chunk.length;
        files.push({ path: f.path, content: chunk });
      }

      // Automatically inspect project PDF figures & images (PNG/JPG/WEBP/GIF) so the AI sees ALL visual assets in the project!
      const maxAutoVisuals = Math.max(0, Math.min(4, 6 - existingAttCount));
      const visualFiles = allSafeFiles.filter((f) => /\.(pdf|png|jpe?g|webp|gif)$/i.test(f.path));
      if (maxAutoVisuals > 0 && visualFiles.length && state.activeRepo) {
        const normPrompt = `${promptText || ''}\n${recentHistoryText}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        const hasVisualIntent = /\b(figur\w*|imag\w*|schema\w*|graph\w*|courb\w*|diagram\w*|plot\w*|chart\w*|pdf\b|visuel\w*|photo\w*|capture\w*|dessin\w*|coheren\w*|voir|regarde\w*|inspect\w*|verifi\w*|compar\w*|slide\w*|diapo\w*|tout le projet|tous les fichiers|all files)\b/.test(normPrompt);
        const texCorpus = `${activeTexContent}\n${files.map((x) => x.content).join('\n')}`;
        const scoredVisuals = visualFiles.map((f) => {
          let score = scorePathAgainstPrompt(f.path);
          if (f.path === state.activeFile) score += 200;
          const base = f.path.split('/').pop() || f.path;
          const stem = base.replace(/\.[^.]+$/, '');
          if (texCorpus && (texCorpus.includes(f.path) || texCorpus.includes(base) || texCorpus.includes(stem))) {
            score += hasVisualIntent ? 15 : 0;
          }
          return { f, score };
        });
        scoredVisuals.sort((a, b) => b.score - a.score || a.f.path.localeCompare(b.f.path));
        const directMatches = scoredVisuals.filter((x) => x.score >= 30).slice(0, maxAutoVisuals);
        const chosenVisuals = directMatches.length
          ? directMatches
          : (hasVisualIntent ? scoredVisuals.slice(0, maxAutoVisuals) : []);

        for (const { f } of chosenVisuals) {
          const isPdf = /\.pdf$/i.test(f.path);
          try {
            let cached = state.fileCache.get(f.path);
            let rawB64 = '';
            let pdfBytes = cached && cached.sha === f.sha && cached.pdfBytes ? cached.pdfBytes : null;
            if (isPdf && !pdfBytes) {
              const b = await ghWithRetry(`${repoApi(state.activeRepo)}/git/blobs/${f.sha}`);
              rawB64 = String(b.json.content || '').replace(/\s+/g, '');
              pdfBytes = b64ToBytes(rawB64);
              state.fileCache.set(f.path, { sha: f.sha, pdfBytes });
            } else if (!isPdf) {
              if (cached && cached.sha === f.sha && typeof cached.dataUrl === 'string' && cached.dataUrl.includes(',')) {
                rawB64 = cached.dataUrl.split(',')[1] || '';
              } else {
                const b = await ghWithRetry(`${repoApi(state.activeRepo)}/git/blobs/${f.sha}`);
                rawB64 = String(b.json.content || '').replace(/\s+/g, '');
                const ext = f.path.split('.').pop().toLowerCase().replace('jpg', 'jpeg');
                state.fileCache.set(f.path, { sha: f.sha, dataUrl: `data:image/${ext};base64,${rawB64}` });
              }
            }
            if (isPdf && pdfBytes) {
              const cacheEntry = state.fileCache.get(f.path);
              let rendered = cacheEntry && cacheEntry.sha === f.sha && cacheEntry.aiPdfRender ? cacheEntry.aiPdfRender : null;
              if (!rendered) {
                if (typeof onStep === 'function') onStep('file', T(`Rendu de la figure PDF : ${f.path}`, `Rendering PDF figure: ${f.path}`));
                rendered = await renderProjectPdfAssetForAi(pdfBytes, f.path);
                if (cacheEntry && cacheEntry.sha === f.sha) cacheEntry.aiPdfRender = rendered;
              } else if (typeof onStep === 'function') {
                onStep('file', T(`Figure PDF chargée : ${f.path}`, `Loaded PDF figure: ${f.path}`));
              }
              if (rendered.image && rendered.image.dataBase64) projectAttachments.push(rendered.image);
              if (rendered.text && budget > 0) {
                const tChunk = rendered.text.slice(0, Math.min(10_000, budget));
                budget -= tChunk.length;
                files.push({ path: `${f.path} [PDF text]`, content: tChunk });
              }
            } else if (!isPdf && rawB64) {
              if (typeof onStep === 'function') onStep('file', T(`Chargement de l’image : ${f.path}`, `Loading project image: ${f.path}`));
              const imgAtt = await prepareProjectImageForAi(rawB64, f.path);
              if (imgAtt && imgAtt.dataBase64) projectAttachments.push(imgAtt);
            }
          } catch (_) {}
        }
      }

      return {
        context: {
          activeFile: state.activeFile || '',
          cursorLine: ai.cursorLine || 0,
          selectionStartLine: ai.selStartLine || 0,
          selectionEndLine: ai.selEndLine || 0,
          currentLineText: (ai.currentLineText || '').slice(0, 500),
          projectTree,
          selection: (ai.lastSelectionText || '').slice(0, 16000),
          compileLog: (ai.lastCompileLog || '').slice(-12000),
          files,
        },
        projectAttachments,
      };
    }

    function updateSendButton() {
      if (ai.streaming) {
        btnSend.innerHTML = AI_SVG.stopSquare;
        const lbl = T('Arrêter', 'Stop');
        btnSend.title = lbl;
        btnSend.setAttribute('aria-label', lbl);
        btnSend.classList.add('stop');
      } else {
        btnSend.innerHTML = AI_SVG.sendArrow;
        const lbl = T('Envoyer', 'Send');
        btnSend.title = lbl;
        btnSend.setAttribute('aria-label', lbl);
        btnSend.classList.remove('stop');
      }
    }

    async function sendPrompt(explicitPrompt = '') {
      if (ai.streaming) {
        if (ai.abortCtrl) ai.abortCtrl.abort();
        return;
      }
      const pendingAtts = ai.attachments.slice();
      let text = (explicitPrompt || inp.value || '').trim();
      if (!text && pendingAtts.length) {
        text = T('Analyse les fichiers joints.', 'Analyze the attached files.');
      }
      if (!text) return;
      const choice = getSelectedProviderModel();
      if (!choice) {
        openKeysModal();
        toast(T('Configurez d’abord un fournisseur IA.', 'Configure an AI provider first.'), 3000);
        return;
      }
      closeComposerPopovers();
      if (!explicitPrompt) {
        inp.value = '';
        inp.style.height = 'auto';
      }
      ai.attachments = [];
      renderAttachmentsRow();

      const attMeta = pendingAtts.map((a) => ({ name: a.name, kind: a.kind }));
      const attPayload = pendingAtts.map((a) => (
        a.kind === 'image'
          ? { name: a.name, kind: 'image', mimeType: a.mimeType, dataBase64: a.dataBase64 }
          : { name: a.name, kind: 'text', mimeType: a.mimeType, content: a.content }
      ));

      ai.messages.push({ role: 'user', content: text, attachments: attMeta.length ? attMeta : undefined });
      const assistantMsg = {
        role: 'assistant',
        content: '',
        modelLabel: choice.name || choice.model,
        provider: choice.provider,
        modelId: choice.model,
        resolvedModelId: '',
        resolvedModelName: '',
        thought: '',
        steps: [],
        liveStatus: T('Lecture des fichiers du projet…', 'Reading project files…'),
        startedAt: Date.now(),
        thoughtEndedAt: 0,
        thoughtMs: 0,
        thoughtOpen: null,
      };
      appendThoughtStep(assistantMsg, 'file', T('Lecture des fichiers du projet…', 'Reading project files…'));
      ai.messages.push(assistantMsg);
      ai.streaming = true;
      ai.abortCtrl = new AbortController();
      updateSendButton();
      renderMessages();

      const liveWrap = msgBox.lastElementChild;
      const liveRoleEl = liveWrap && liveWrap.querySelector('.ai-msg-role');
      const liveBubble = liveWrap && liveWrap.querySelector('.ai-msg-bubble');
      const runMode = ai.agentMode === 'ask' ? 'ask' : 'agent';
      let paintScheduled = false;
      const schedulePaint = () => {
        if (paintScheduled) return;
        paintScheduled = true;
        requestAnimationFrame(() => {
          paintScheduled = false;
          if (liveBubble && liveBubble.isConnected) {
            renderAssistantBubble(liveBubble, assistantMsg, true);
            msgBox.scrollTop = msgBox.scrollHeight;
          }
        });
      };
      const thinkTicker = setInterval(() => {
        if (!ai.streaming || assistantMsg.thoughtEndedAt) { clearInterval(thinkTicker); return; }
        const lblEl = liveBubble && liveBubble.querySelector('.ai-thought-btn.live .ai-thought-lbl');
        if (!lblEl) return;
        const durStr = formatThoughtDuration(Date.now() - assistantMsg.startedAt);
        const baseLbl = (assistantMsg.liveStatus && assistantMsg.liveStatus !== 'thinking')
          ? assistantMsg.liveStatus
          : T('Réflexion en cours…', 'Thinking…');
        lblEl.textContent = durStr ? `${baseLbl} · ${durStr}` : baseLbl;
      }, 200);
      const seenEditFiles = new Set();

      try {
        const { context, projectAttachments } = await gatherProjectContext(text, attPayload.length, (kind, stepTxt) => {
          appendThoughtStep(assistantMsg, kind, stepTxt);
          assistantMsg.liveStatus = stepTxt;
          schedulePaint();
        });
        const mergedAttachments = [...attPayload, ...projectAttachments].slice(0, 6);
        const fileCount = Array.isArray(context.files) ? context.files.length : 0;
        const activeName = context.activeFile || '';
        const figNote = projectAttachments.length
          ? T(` · ${projectAttachments.length} figure(s)`, ` · ${projectAttachments.length} figure(s)`)
          : '';
        const ctxSummary = activeName
          ? (fileCount > 1
            ? T(`Contexte lu : ${activeName} (+${fileCount - 1} fichiers${figNote})`, `Read context: ${activeName} (+${fileCount - 1} files${figNote})`)
            : T(`Contexte lu : ${activeName}${figNote}`, `Read context: ${activeName}${figNote}`))
          : T(`Contexte lu : ${fileCount} fichier(s)${figNote}`, `Read context: ${fileCount} file(s)${figNote}`);
        if (assistantMsg.steps.length) assistantMsg.steps[0] = { kind: 'file', text: ctxSummary };
        if (context.compileLog) {
          appendThoughtStep(assistantMsg, 'status', T('Log de compilation LaTeX analysé', 'LaTeX compile log attached'));
        }
        if (attMeta.length) {
          appendThoughtStep(assistantMsg, 'file', T(`Pièces jointes : ${attMeta.map((a) => a.name).join(', ')}`, `Attachments: ${attMeta.map((a) => a.name).join(', ')}`));
        }
        assistantMsg.liveStatus = T('Réflexion en cours…', 'Thinking…');
        schedulePaint();

        const historyPayload = ai.messages
          .slice(0, -1)
          .slice(-12)
          .map((m) => ({ role: m.role, content: extractInlineThinkBlocks(m.content).cleanContent || m.content }));
        const resp = await fetch('/api/ai/chat', {
          method: 'POST',
          credentials: 'same-origin',
          signal: ai.abortCtrl.signal,
          headers: {
            'Content-Type': 'application/json',
            ...(state.csrfToken ? { 'X-LaTeXNC-CSRF': state.csrfToken } : {}),
          },
          body: JSON.stringify({
            provider: choice.provider,
            model: choice.model,
            lang: isEn() ? 'en' : 'fr',
            mode: runMode,
            messages: historyPayload,
            context,
            attachments: mergedAttachments,
          }),
        });

        const ct = (resp.headers.get('content-type') || '').toLowerCase();
        if (!resp.ok || !ct.includes('text/event-stream') || !resp.body) {
          const errJson = await resp.json().catch(() => null);
          const msg = (errJson && (errJson.message || errJson.error)) || `HTTP ${resp.status}`;
          throw new Error(msg);
        }

        const reader = resp.body.getReader();
        const dec = new TextDecoder();
        let buf = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const lines = buf.split('\n');
          buf = lines.pop() || '';
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith('data:')) continue;
            const rawData = line.slice(5).trim();
            if (!rawData || rawData === '[DONE]') continue;
            let ev = null;
            try { ev = JSON.parse(rawData); } catch (_) { continue; }
            if (ev.error) throw new Error(ev.message || ev.error);
            if (typeof ev.model === 'string' && ev.model.trim()) {
              const resolvedId = ev.model.trim().slice(0, 80);
              if (resolvedId.toLowerCase() !== 'auto' && resolvedId !== assistantMsg.resolvedModelId) {
                assistantMsg.resolvedModelId = resolvedId;
                assistantMsg.resolvedModelName = formatResolvedModelName(resolvedId) || resolvedId;
                if (String(assistantMsg.modelId || '').toLowerCase() === 'auto') {
                  appendThoughtStep(
                    assistantMsg,
                    'model',
                    T(`Modèle choisi par Copilot Auto : ${assistantMsg.resolvedModelName}`, `Model selected by Copilot Auto: ${assistantMsg.resolvedModelName}`),
                  );
                }
                if (liveRoleEl && liveRoleEl.isConnected) renderAssistantRole(liveRoleEl, assistantMsg);
                schedulePaint();
              }
            }
            if (typeof ev.status === 'string' && ev.status.trim()) {
              const st = ev.status.trim().slice(0, 220);
              if (st.toLowerCase() === 'thinking') {
                assistantMsg.liveStatus = T('Réflexion en cours…', 'Thinking…');
              } else {
                assistantMsg.liveStatus = st;
                appendThoughtStep(assistantMsg, 'status', st);
              }
              schedulePaint();
            }
            if (typeof ev.thought === 'string' && ev.thought) {
              assistantMsg.thought += ev.thought;
              schedulePaint();
            }
            if (typeof ev.delta === 'string' && ev.delta) {
              assistantMsg.content += ev.delta;
              const { cleanContent, inOpenThink } = extractInlineThinkBlocks(assistantMsg.content);
              if (!assistantMsg.thoughtEndedAt && !inOpenThink && cleanContent.trim()) {
                assistantMsg.thoughtEndedAt = Date.now();
                assistantMsg.thoughtMs = Math.max(100, assistantMsg.thoughtEndedAt - assistantMsg.startedAt);
                clearInterval(thinkTicker);
              }
              // Live detect workspace edits/fs blocks while streaming so the activity log stays informative
              for (const m of cleanContent.matchAll(/```latexnc-edit\s+file="([^"]+)"/g)) {
                const fp = m[1];
                if (fp && !seenEditFiles.has(`edit:${fp}`)) {
                  seenEditFiles.add(`edit:${fp}`);
                  appendThoughtStep(assistantMsg, 'edit', T(`Modification préparée : ${fp}`, `Prepared edit: ${fp}`));
                }
              }
              if (cleanContent.includes('```latexnc-fs') && !seenEditFiles.has('fs:ops')) {
                seenEditFiles.add('fs:ops');
                appendThoughtStep(assistantMsg, 'fs', T('Opérations sur les fichiers préparées', 'Prepared workspace file actions'));
              }
              schedulePaint();
            }
          }
        }
      } catch (err) {
        if (err && err.name === 'AbortError') {
          if (!assistantMsg.content) assistantMsg.content = T('_Génération interrompue._', '_Generation stopped._');
        } else {
          assistantMsg.content += (assistantMsg.content ? '\n\n' : '') + `${T('Erreur IA :', 'AI error:')} ${err && err.message ? err.message : String(err)}`;
        }
      } finally {
        clearInterval(thinkTicker);
        if (!assistantMsg.thoughtMs && assistantMsg.startedAt) {
          assistantMsg.thoughtMs = Math.max(100, Date.now() - assistantMsg.startedAt);
        }
        ai.streaming = false;
        ai.abortCtrl = null;
        updateSendButton();
        persistCurrentThread();
        renderMessages();
        // Agent Mode workspace actions: Ask = read-only; Agent · Request = confirm bar; Agent · Turbo = auto-apply non-destructive (confirm deletions!)
        if (runMode === 'agent' && canWrite()) {
          const cleanFinal = extractInlineThinkBlocks(assistantMsg.content).cleanContent;
          const actionSegs = parseAiMarkdownSegments(cleanFinal)
            .filter((s) => (s.kind === 'edit' || s.kind === 'fs') && !isSegProtected(s));
          if (actionSegs.length) {
            const hasDestructive = actionSegs.some(isSegDestructive);
            if (ai.execMode === 'turbo' && !hasDestructive) {
              const backups = new Map();
              let applied = 0;
              for (const seg of actionSegs) {
                const ok = await applyAiActionSegment(seg, backups);
                if (ok) applied++;
              }
              if (applied > 0 && backups.size > 0) {
                showReviewFloat('turbo', actionSegs.filter((s) => s.kind === 'edit'), backups);
              }
            } else {
              showReviewFloat('request', actionSegs);
            }
          }
        }
      }
    }

    btnSend.onclick = () => sendPrompt();
    inp.addEventListener('input', () => {
      inp.style.height = 'auto';
      inp.style.height = `${Math.min(140, inp.scrollHeight)}px`;
    });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        sendPrompt();
      }
    });

    window.lncOnAiProjectOpen = () => {
      ai.threadId = '';
      ai.messages = [];
      ai.attachments = [];
      ai.lastCompileLog = '';
      ai.cursorLine = 0;
      ai.selStartLine = 0;
      ai.selEndLine = 0;
      ai.currentLineText = '';
      ai.lastSelectionText = '';
      ai.lastSelectionLines = 0;
      renderAttachmentsRow();
      hideReviewFloat();
      const saved = loadProjectThreads();
      if (saved.length) {
        ai.threadId = saved[0].id;
        ai.messages = Array.isArray(saved[0].messages) ? saved[0].messages.map((m) => ({ ...m })) : [];
      }
      if (state.useWorkerSession) {
        hydrateAiModelsFromCache();
        if (!ai.loadedModels) loadAiModels(false);
      }
      if (ai.open) renderMessages();
    };
    window.lncOnAiFileSwitch = () => {
      ai.lastSelectionText = '';
      ai.lastSelectionLines = 0;
      ai.selStartLine = 0;
      ai.selEndLine = 0;
      ai.cursorLine = 1;
      ai.currentLineText = '';
      trackSelection();
    };
    window.lncOnAiCompileLog = (logTxt) => {
      ai.lastCompileLog = String(logTxt || '');
    };
    window.lncOpenAiFresh = () => {
      setAiOpen(true);
      loadAiModels(true);
    };
    window.lncAskAiToFixCompileError = () => {
      setAiOpen(true);
      setTimeout(() => {
        if (getSelectedProviderModel()) {
          sendPrompt(T(
            'Le document ne compile pas. Analyse le log d’erreur LaTeX ci-joint, explique brièvement la cause exacte et propose un bloc latexnc-edit prêt à appliquer.',
            'The document failed to compile. Analyze the attached LaTeX error log, briefly explain the root cause, and provide a ready-to-apply latexnc-edit block.',
          ));
        }
      }, 220);
    };
    updateAiLocalizedCopy();
  })();

