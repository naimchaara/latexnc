// LaTeXNC Web Application (External bundle — zero inline script, strict CSP)
(() => {
  'use strict';

  // Same-origin configuration (Worker Static Assets serves the app & /auth/* + /api/* on one origin)
  const INJECTED_ORG = '__LATEXNC_ORG__';
  const INJECTED_HUB = '__LATEXNC_HUB__';
  const INJECTED_CLIENT_ID = '__LATEXNC_CLIENT_ID__';
  let oauthClientId = INJECTED_CLIENT_ID.startsWith('__LATEXNC_') ? '' : INJECTED_CLIENT_ID;
  const SAME_ORIGIN_API = true;

  function detectOrg() {
    if (INJECTED_ORG && !INJECTED_ORG.startsWith('__LATEXNC_')) return INJECTED_ORG;
    const saved = localStorage.getItem('latexnc_org');
    if (saved) return saved;
    const m = location.hostname.match(/^([a-z0-9-]+)\.github\.io$/i);
    return m ? m[1] : 'naim-latexnc';
  }

  function detectHubRepo() {
    if (INJECTED_HUB && !INJECTED_HUB.startsWith('__LATEXNC_')) return INJECTED_HUB;
    return 'latexnc-hub';
  }

  // Purge any legacy token from localStorage (all sessions now use HttpOnly Worker cookies)
  try { localStorage.removeItem('latexnc_token'); } catch (_) {}

  // Global UI language accessor available from line 1 (used across Dashboard, Editor, Visual Mode & Review Mode)
  try {
    const savedLang = localStorage.getItem('latexnc_ui_lang');
    document.documentElement.lang = savedLang === 'en' ? 'en' : 'fr';
  } catch (_) {}
  window.getUiLang = () => (document.documentElement.lang === 'en' ? 'en' : 'fr');
  const T = (fr, en) => (window.getUiLang() === 'en' ? en : fr);

  const state = {
    org: detectOrg(),
    hubRepo: detectHubRepo(),
    token: '',
    useWorkerSession: false,
    csrfToken: '',
    user: null,
    role: 'collaborator',
    repos: [],
    requests: [],
    activeRepo: null, // { repo, canWrite, headSha, shas }
    files: [], // [{ path, sha, isImage, isText }]
    fileCache: new Map(), // path -> { text, dataUrl, sha }
    activeFile: null,
    dirty: false,
    commits: [],
    selectedCommit: null,
    pdfBlobUrl: null,
    pdfBytes: null,
    pdfZoom: 1.0,
    pdfPollTimer: null,
    collapsedFolders: new Set(),
    selectedFolder: '',
    selectedPaths: new Set(),
    lastSelectedPath: '',
    focusedTreePath: '',
    visibleTreeItems: [],
    uploadTargetFolder: '',
    jumpHighlightLine: null,
    activeLineNum: 1,
    jumpClearTimer: null,
    synctexData: null,
    dragPaths: [],
    openTabs: [],
    adminOrgs: [],
    pendingInvitations: [],
  };

  const $ = (id) => document.getElementById(id);
  const IMAGE_RE = /\.(png|jpe?g|gif|webp|svg)$/i;
  const TEXT_RE = /\.(tex|bib|bst|cls|sty|dtx|ins|ltx|md|txt|json|yaml|yml|csv|tikz|pgf|latexmkrc)$/i;

  let toastTimer = null;
  function toast(msg, ms = 3200) {
    const t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms);
  }

  // Unified in-app modal replacing native browser prompt() / confirm()
  let activeDialogCleanup = null;
  function openLncDialog({ mode = 'prompt', title = '', message = '', defaultValue = '', placeholder = '', okText = '', cancelText = '', danger = false } = {}) {
    return new Promise((resolve) => {
      if (activeDialogCleanup) activeDialogCleanup(mode === 'confirm' ? false : null);
      const modal = $('lnc-dialog-modal');
      const titleEl = $('lnc-dialog-title');
      const msgEl = $('lnc-dialog-msg');
      const inputEl = $('lnc-dialog-input');
      const okBtn = $('lnc-dialog-ok');
      const cancelBtn = $('lnc-dialog-cancel');
      if (!modal || !titleEl || !msgEl || !inputEl || !okBtn || !cancelBtn) {
        resolve(mode === 'confirm' ? false : null);
        return;
      }
      const prevFocus = document.activeElement;
      const isPrompt = mode === 'prompt';
      titleEl.textContent = title || (isPrompt ? T('Saisir une valeur', 'Enter a value') : T('Confirmation', 'Confirmation'));
      msgEl.textContent = message || '';
      msgEl.style.display = message ? 'block' : 'none';
      inputEl.style.display = isPrompt ? 'block' : 'none';
      inputEl.value = isPrompt ? String(defaultValue || '') : '';
      inputEl.placeholder = placeholder || '';
      okBtn.textContent = okText || (isPrompt ? T('Valider', 'Save') : T('Confirmer', 'Confirm'));
      cancelBtn.textContent = cancelText || T('Annuler', 'Cancel');
      okBtn.className = danger ? 'btn btn-danger' : 'btn btn-ol';

      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        activeDialogCleanup = null;
        modal.classList.remove('open');
        okBtn.removeEventListener('click', onOk);
        cancelBtn.removeEventListener('click', onCancel);
        modal.removeEventListener('click', onBgClick);
        document.removeEventListener('keydown', onKey, true);
        if (prevFocus && typeof prevFocus.focus === 'function') {
          try { prevFocus.focus(); } catch (_) {}
        }
        resolve(val);
      };
      const onOk = () => finish(isPrompt ? inputEl.value : true);
      const onCancel = () => finish(isPrompt ? null : false);
      const onBgClick = (ev) => { if (ev.target === modal) onCancel(); };
      const onKey = (ev) => {
        if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); onCancel(); }
        else if (ev.key === 'Enter' && (!isPrompt || ev.target === inputEl || ev.target === okBtn)) {
          ev.preventDefault(); ev.stopPropagation(); onOk();
        }
      };

      activeDialogCleanup = finish;
      okBtn.addEventListener('click', onOk);
      cancelBtn.addEventListener('click', onCancel);
      modal.addEventListener('click', onBgClick);
      document.addEventListener('keydown', onKey, true);
      modal.classList.add('open');

      requestAnimationFrame(() => {
        if (isPrompt) {
          inputEl.focus();
          inputEl.select();
        } else {
          okBtn.focus();
        }
      });
    });
  }
  const lncPrompt = (opts) => openLncDialog({ ...opts, mode: 'prompt' });
  const lncConfirm = (opts) => openLncDialog({ ...opts, mode: 'confirm' });

  function esc(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function safeHexColor(c) {
    return /^#[0-9a-fA-F]{6}$/.test(String(c || '')) ? c : '#2B7DE9';
  }
  function safeAvatarUrl(rawUrl, fallbackLogin = '') {
    const s = String(rawUrl || '').trim();
    if (s) {
      try {
        const u = new URL(s);
        if (u.protocol === 'https:' && u.hostname === 'avatars.githubusercontent.com' && !u.username && !u.password) {
          return u.href;
        }
      } catch (_) {}
    }
    const cleanLogin = String(fallbackLogin || '').trim().replace(/^@/, '');
    if (/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38})$/.test(cleanLogin)) {
      return `https://github.com/${encodeURIComponent(cleanLogin)}.png?size=64`;
    }
    return '';
  }

  function b64ToUtf8(b64) {
    const bin = atob(String(b64 || '').replace(/\s+/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  }

  function utf8ToB64(str) {
    const bytes = new TextEncoder().encode(String(str || ''));
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  async function gh(path, { method = 'GET', body, okStatuses = [] } = {}) {
    const isAbsGh = /^https:\/\/api\.github\.com(\/.*)$/i.exec(path);
    const relPath = isAbsGh ? isAbsGh[1] : path;
    const useProxy = Boolean(state.useWorkerSession && SAME_ORIGIN_API && relPath.startsWith('/'));
    const url = useProxy
      ? `/api/gh${relPath}`
      : (/^https?:\/\//i.test(path) ? path : `https://api.github.com${path}`);
    const headers = {
      Accept: 'application/vnd.github+json',
    };
    if (!useProxy) {
      headers['X-GitHub-Api-Version'] = '2022-11-28';
      if (state.token) headers.Authorization = `Bearer ${state.token}`;
    } else if (state.csrfToken && !['GET', 'HEAD'].includes(method.toUpperCase())) {
      headers['X-LaTeXNC-CSRF'] = state.csrfToken;
    }
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(url, {
      method,
      headers,
      credentials: 'same-origin',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (_) {}
    if (res.status >= 400 && !okStatuses.includes(res.status)) {
      const detail = (json && Array.isArray(json.errors) && json.errors[0] && (json.errors[0].message || json.errors[0].code)) || '';
      const baseMsg = (json && (json.message || json.error)) || `GitHub HTTP ${res.status}`;
      throw new Error(detail ? `${baseMsg} (${detail})` : baseMsg);
    }
    return { status: res.status, json, headers: res.headers };
  }

  // Rate-limit & transient-error-aware GitHub wrapper (reads Retry-After / backoff on 403, 429, 5xx, or fresh-repo 404/409)
  async function ghWithRetry(path, opts = {}, onWait = null) {
    const baseOk = Array.isArray(opts.okStatuses) ? opts.okStatuses : [];
    const retryNotFound = Boolean(opts.retryNotFound);
    const backoffs = [12, 25, 45, 65];
    const transientBackoffs = [2, 4, 8, 12];
    let transientAttempt = 0;
    for (let attempt = 0; attempt <= backoffs.length; ) {
      const extraOk = [403, 429, 500, 502, 503, 504];
      if (retryNotFound) extraOk.push(404, 409);
      const r = await gh(path, { ...opts, okStatuses: [...baseOk, ...extraOk] });
      const detail = (r.json && Array.isArray(r.json.errors) && r.json.errors[0] && (r.json.errors[0].message || r.json.errors[0].code)) || '';
      const rawMsg = String((r.json && (r.json.message || r.json.error)) || '');
      const fullMsg = detail ? `${rawMsg} (${detail})` : rawMsg;
      const isRateLimit = r.status === 429 || (r.status === 403 && /rate limit|secondary|abuse|retry/i.test(rawMsg));
      const isTransient = r.status >= 500 || (retryNotFound && (r.status === 404 || r.status === 409));

      if (!isRateLimit && !isTransient) {
        if (r.status >= 400 && !baseOk.includes(r.status)) {
          throw new Error(fullMsg || `GitHub HTTP ${r.status}`);
        }
        return r;
      }
      if (isTransient && !isRateLimit) {
        if (transientAttempt >= transientBackoffs.length) {
          throw new Error(fullMsg || `GitHub HTTP ${r.status}`);
        }
        const waitSec = retryNotFound && (r.status === 404 || r.status === 409) ? 1.5 : transientBackoffs[transientAttempt];
        transientAttempt++;
        await new Promise((res) => setTimeout(res, waitSec * 1000));
        continue;
      }
      if (attempt >= backoffs.length) {
        throw new Error(fullMsg || `GitHub HTTP ${r.status}`);
      }
      const raHdr = Number(r.headers && r.headers.get && r.headers.get('retry-after'));
      const waitSec = Number.isFinite(raHdr) && raHdr > 0 ? Math.min(70, Math.max(5, Math.ceil(raHdr))) : backoffs[attempt];
      attempt++;
      if (typeof onWait === 'function') onWait(waitSec, attempt);
      await new Promise((res) => setTimeout(res, waitSec * 1000));
    }
  }

  const INLINE_TEXT_EXT_RE = /\.(tex|ltx|sty|cls|bib|bst|bbx|cbx|def|cfg|clo|fd|dtx|ins|yml|yaml|md|txt|json|csv|tsv|py|m|c|h|cpp|hpp|js|mjs|ts|css|html|xml|svg|sh|bat|gitignore|latexmkrc)$/i;
  const MAX_INLINE_TEXT_BYTES = 65_536; // 64 KB cap per inline git/tree entry (keeps Worker JSON.parse < 1ms)
  function tryExtractInlineUtf8(fileObj) {
    if (!fileObj || !fileObj.path) return null;
    if (typeof fileObj.text === 'string') {
      if (fileObj.text.length <= MAX_INLINE_TEXT_BYTES && !fileObj.text.includes('\0')) return fileObj.text;
      return null;
    }
    if (!INLINE_TEXT_EXT_RE.test(fileObj.path) && !/(^|\/)(Makefile|README|LICENSE|\.gitignore|\.latexmkrc)$/i.test(fileObj.path)) {
      return null;
    }
    try {
      const bytes = fileObj.bytes instanceof Uint8Array
        ? fileObj.bytes
        : (typeof fileObj.b64 === 'string' ? b64ToBytes(fileObj.b64) : null);
      if (!bytes || bytes.length > MAX_INLINE_TEXT_BYTES) return null;
      for (let i = 0; i < bytes.length; i++) if (bytes[i] === 0) return null;
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (_) {
      return null;
    }
  }

  function normalizeCommitPath(raw) {
    const clean = String(raw || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\/+/g, '/');
    if (!clean) return '';
    const segs = clean.split('/').filter(Boolean);
    if (!segs.length || segs.some((s) => s === '.' || s === '..' || s.includes('\0'))) return '';
    return segs.join('/');
  }
  const encodePath = (p) => String(p || '').split('/').map(encodeURIComponent).join('/');

  // Single atomic Git commit for 1..600+ files:
  // - Deduplicates paths & resolves file/folder collisions
  // - Small UTF-8 text files (<= 64 KB) sent inline in size-bounded POST /git/trees chunks (0 blob calls)
  // - Binary/large files uploaded via throttled POST /git/blobs (~820ms when > 35) + automatic Retry-After backoff
  // - Fetches fresh HEAD SHA AFTER blob uploads (prevents 422 fast-forward errors after long uploads)
  async function commitFilesAtomically(repoRef, filesList, { commitMsg, keepExistingTree = false, onProgress = null } = {}) {
    // 1) Normalize & deduplicate paths (last entry wins) + remove blob/tree prefix collisions
    const dedupMap = new Map();
    for (const f of (filesList || [])) {
      const normPath = normalizeCommitPath(f && f.path);
      if (!normPath) continue;
      dedupMap.set(normPath, { ...f, path: normPath });
    }
    const dirPrefixes = new Set();
    for (const p of dedupMap.keys()) {
      const parts = p.split('/');
      for (let i = 1; i < parts.length; i++) dirPrefixes.add(parts.slice(0, i).join('/'));
    }
    for (const dp of dirPrefixes) dedupMap.delete(dp);
    const cleanList = Array.from(dedupMap.values());
    if (!cleanList.length) return null;

    // 2) Partition into small inline UTF-8 entries vs binary/large blobs
    const inlineEntries = [];
    const binaryFiles = [];
    for (const f of cleanList) {
      const inlineText = tryExtractInlineUtf8(f);
      if (inlineText !== null) {
        inlineEntries.push({ path: f.path, mode: '100644', type: 'blob', content: inlineText });
      } else {
        const b64 = typeof f.b64 === 'string'
          ? f.b64
          : (f.bytes instanceof Uint8Array ? bytesToBase64(f.bytes) : utf8ToB64(String(f.text || '')));
        binaryFiles.push({ path: f.path, b64 });
      }
    }

    // 3) Upload binary/large blobs first (throttled when > 35 to stay under GitHub secondary limit)
    const binEntries = [];
    const needThrottle = binaryFiles.length > 35;
    const pacingMs = needThrottle ? 820 : (binaryFiles.length > 12 ? 90 : 0);
    let lastToastAt = 0;

    for (let i = 0; i < binaryFiles.length; i++) {
      const bf = binaryFiles[i];
      if (i > 0 && pacingMs > 0) await new Promise((r) => setTimeout(r, pacingMs));
      const now = Date.now();
      if (typeof onProgress === 'function' && (i === 0 || i === binaryFiles.length - 1 || now - lastToastAt > 900)) {
        lastToastAt = now;
        onProgress(`Envoi des médias ${i + 1}/${binaryFiles.length}…`);
      }
      const blobRes = await ghWithRetry(
        `${repoApi(repoRef)}/git/blobs`,
        { method: 'POST', body: { content: bf.b64, encoding: 'base64' } },
        (waitSec) => { if (typeof onProgress === 'function') onProgress(`Limite GitHub — reprise auto dans ${waitSec} s (${i + 1}/${binaryFiles.length})…`); },
      );
      binEntries.push({ path: bf.path, mode: '100644', type: 'blob', sha: blobRes.json.sha });
    }

    const allEntries = [...inlineEntries, ...binEntries];
    if (!allEntries.length) return null;

    // 4) Build size-bounded git/trees chunks (<= 80 entries AND <= 280 KB JSON payload per request)
    const chunks = [];
    let curChunk = [];
    let curBytes = 0;
    for (const entry of allEntries) {
      const estBytes = entry.path.length + (typeof entry.content === 'string' ? entry.content.length * 1.2 : 64) + 80;
      if (curChunk.length > 0 && (curChunk.length >= 80 || curBytes + estBytes > 280_000)) {
        chunks.push(curChunk);
        curChunk = [];
        curBytes = 0;
      }
      curChunk.push(entry);
      curBytes += estBytes;
    }
    if (curChunk.length) chunks.push(curChunk);

    // 5) Fetch FRESH HEAD SHA after blobs finish, build tree, commit & fast-forward main (auto-retry once on 422 race)
    for (let ffTry = 0; ffTry < 2; ffTry++) {
      if (typeof onProgress === 'function') onProgress('Finalisation du commit…');
      const refRes = await ghWithRetry(`${repoApi(repoRef)}/git/ref/heads/main`, { retryNotFound: true });
      const headSha = refRes.json.object.sha;
      let curTreeSha = null;
      if (keepExistingTree) {
        const headCommit = await ghWithRetry(`${repoApi(repoRef)}/git/commits/${headSha}`);
        curTreeSha = (headCommit.json && headCommit.json.tree && headCommit.json.tree.sha) || null;
      }
      for (const slice of chunks) {
        const treeBody = curTreeSha ? { base_tree: curTreeSha, tree: slice } : { tree: slice };
        const treeRes = await ghWithRetry(
          `${repoApi(repoRef)}/git/trees`,
          { method: 'POST', body: treeBody },
          (waitSec) => { if (typeof onProgress === 'function') onProgress(`Limite GitHub — reprise auto dans ${waitSec} s…`); },
        );
        curTreeSha = treeRes.json.sha;
      }
      const commitRes = await ghWithRetry(`${repoApi(repoRef)}/git/commits`, {
        method: 'POST',
        body: { message: commitMsg || 'Mise à jour via LaTeXNC Web', tree: curTreeSha, parents: [headSha] },
      });
      try {
        await ghWithRetry(`${repoApi(repoRef)}/git/refs/heads/main`, {
          method: 'PATCH',
          body: { sha: commitRes.json.sha, force: false },
        });
        return commitRes.json.sha;
      } catch (patchErr) {
        if (ffTry === 0 && /fast forward|422|Reference update failed/i.test(String(patchErr && patchErr.message))) {
          continue;
        }
        throw patchErr;
      }
    }
    return null;
  }

  async function workerApi(path, { method = 'GET', body } = {}) {
    const headers = { Accept: 'application/json' };
    if (state.csrfToken && !['GET', 'HEAD'].includes(method.toUpperCase())) {
      headers['X-LaTeXNC-CSRF'] = state.csrfToken;
    }
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (_) {}
    if (res.status >= 400) throw new Error((json && (json.message || json.error)) || `HTTP ${res.status}`);
    return { status: res.status, json };
  }

  async function ghPaginate(path) {
    const out = [];
    const sep = path.includes('?') ? '&' : '?';
    let next = `${path}${sep}per_page=100`;
    for (let i = 0; i < 20 && next; i++) {
      const r = await gh(next);
      if (Array.isArray(r.json)) out.push(...r.json);
      const link = r.headers.get('link') || '';
      const m = link.match(/<([^>]+)>;\s*rel="next"/i);
      next = m ? m[1] : null;
    }
    return out;
  }

  function updateLandingLinks() {
    $('land-org').textContent = state.org || '(non configurée)';
    $('org-manual-box').style.display = state.org ? 'none' : 'flex';
  }
  function repoApi(r) {
    const o = (r && r.owner) || (state.user && state.user.login) || state.org;
    const n = (r && r.repo) || r;
    return `/repos/${encodeURIComponent(o)}/${encodeURIComponent(n)}`;
  }
  function hubApi() {
    return `/repos/${encodeURIComponent(state.org)}/${encodeURIComponent(state.hubRepo)}`;
  }

  $('btn-set-org').onclick = () => {
    const v = $('manual-org').value.trim();
    if (!v) return;
    state.org = v;
    localStorage.setItem('latexnc_org', v);
    updateLandingLinks();
    toast(`Organisation définie : ${v}`);
  };

