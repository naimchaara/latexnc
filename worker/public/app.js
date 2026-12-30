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

  // --- Directory, Ban Check & Registration (GitHub Issues on Hub Repo) ---
  state.directory = [];
  state.bannedLogins = new Set();
  state.isSiteAdmin = false;
  state.siteAdminIds = new Set();

  let dirLastLoadedAt = 0;
  let dirInFlight = null;
  async function loadDirectoryAndBans({ force = false } = {}) {
    if (!state.org || !state.hubRepo) return;
    if (!force && state.directory.length > 0 && Date.now() - dirLastLoadedAt < 45_000) return;
    if (dirInFlight) return dirInFlight;
    dirInFlight = (async () => {
      try {
        // Full pagination (up to 20 pages = 2000 issues) so bans beyond #100 are never missed
        const allIssues = await ghPaginate(`${hubApi()}/issues?state=open`).catch(() => []);
        const issues = allIssues.filter((x) => x && !x.pull_request);
        const byLogin = new Map();
        const nextBanned = new Set();
        const knownAdminIds = state.siteAdminIds && state.siteAdminIds.size ? state.siteAdminIds : null;
        for (const iss of issues) {
          const labels = (iss.labels || []).map((l) => String(l.name || '').toLowerCase());
          const authorId = iss.user && iss.user.id ? String(iss.user.id) : '';
          // Sync dynamically with ADMIN_GITHUB_ID returned by Worker (/auth/me, /auth/exchange)
          const isAuthorVerifiedAdmin = knownAdminIds ? knownAdminIds.has(authorId) : false;
          const isBanned = labels.includes('banned') && isAuthorVerifiedAdmin;
          const profM = String(iss.title || '').match(/^\[PROFILE\]\s*@([a-zA-Z0-9-]+)$/i);
          const banIdM = String(iss.title || '').match(/^\[BAN\]\s*#(\d+)(?:\s*\(@([a-zA-Z0-9-]+)\))?/i);
          const banM = String(iss.title || '').match(/^\[BAN\]\s*@([a-zA-Z0-9-]+)$/i);
          if (profM) {
            const login = profM[1];
            const authorL = iss.user ? iss.user.login.toLowerCase() : '';
            if (authorL !== login.toLowerCase() && !isBanned) continue;
            let meta = {};
            try { meta = JSON.parse(iss.body || '{}'); } catch (_) {}
            const key = login.toLowerCase();
            const prev = byLogin.get(key);
            byLogin.set(key, {
              login,
              githubId: (iss.user && iss.user.id) || (prev && prev.githubId) || null,
              name: meta.name || (prev && prev.name) || '',
              avatar: safeAvatarUrl((iss.user && iss.user.avatar_url) || meta.avatar_url, login),
              issueNumber: iss.number,
              banned: isBanned || Boolean(prev && prev.banned),
              banIssueNumber: prev && prev.banIssueNumber,
            });
            if (isBanned) nextBanned.add(key);
          } else if (banIdM && isBanned) {
            let meta = {};
            try { meta = JSON.parse(iss.body || '{}'); } catch (_) {}
            const gid = String(meta.githubId || banIdM[1] || '');
            const login = String(meta.loginAtBan || banIdM[2] || `#${gid}`);
            const key = login.toLowerCase();
            nextBanned.add(key);
            const prev = byLogin.get(key);
            byLogin.set(key, {
              login,
              githubId: gid,
              name: (prev && prev.name) || '',
              avatar: safeAvatarUrl(prev && prev.avatar, banIdM[2] || ''),
              issueNumber: prev && prev.issueNumber,
              banned: true,
              banIssueNumber: iss.number,
            });
          } else if (banM && isBanned) {
            const login = banM[1];
            const key = login.toLowerCase();
            nextBanned.add(key);
            const prev = byLogin.get(key);
            byLogin.set(key, {
              login,
              name: (prev && prev.name) || '',
              avatar: safeAvatarUrl(prev && prev.avatar, login),
              issueNumber: prev && prev.issueNumber,
              banned: true,
              banIssueNumber: iss.number,
            });
          }
        }
        state.bannedLogins = nextBanned;
        state.directory = Array.from(byLogin.values()).sort((a, b) => a.login.localeCompare(b.login));
        dirLastLoadedAt = Date.now();
      } catch (_) {}
    })().finally(() => { dirInFlight = null; });
    return dirInFlight;
  }

  async function ensureSelfRegistered() {
    if (!state.user || !state.org || !state.hubRepo) return;
    const myL = state.user.login.toLowerCase();
    if (state.directory.some((d) => d.login.toLowerCase() === myL && d.issueNumber)) return;
    try {
      const payload = JSON.stringify({
        login: state.user.login,
        name: state.user.name || '',
        avatar_url: state.user.avatar_url || '',
        joinedAt: new Date().toISOString(),
      });
      await gh(`${hubApi()}/issues`, {
        method: 'POST',
        body: { title: `[PROFILE] @${state.user.login}`, body: payload },
      });
      await loadDirectoryAndBans({ force: true });
    } catch (_) {}
  }

  // --- Authentication (HttpOnly Worker Session preferred; PAT fallback) ---
  function showBannedBanner() {
    const box = $('banned-box');
    if (!box) return;
    const isEn = typeof uiLang !== 'undefined' && uiLang === 'en';
    const titleEl = $('banned-title');
    const msgEl = $('banned-msg');
    if (titleEl) {
      titleEl.innerHTML = `<svg class="ui-ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>${isEn ? 'Access suspended' : 'Accès suspendu'}`;
    }
    if (msgEl) {
      msgEl.textContent = isEn
        ? 'Your GitHub account has been banned from LaTeXNC by the administrator.'
        : 'Votre compte GitHub a été banni de LaTeXNC par l’administrateur.';
    }
    box.hidden = false;
    box.style.display = 'flex';
  }

  function hideBannedBanner() {
    const box = $('banned-box');
    if (!box) return;
    box.hidden = true;
    box.style.display = 'none';
    if ($('banned-title')) $('banned-title').textContent = '';
    if ($('banned-msg')) $('banned-msg').textContent = '';
  }

  async function finishLoginUi() {
    if (!state.isSiteAdmin && state.bannedLogins.has(state.user.login.toLowerCase())) {
      localStorage.removeItem('latexnc_token');
      state.token = '';
      state.useWorkerSession = false;
      state.csrfToken = '';
      state.user = null;
      showBannedBanner();
      throw new Error('Votre compte GitHub a été banni de LaTeXNC par l’administrateur.');
    }
    $('landing-view').style.display = 'none';
    $('app-view').style.display = 'flex';
    $('user-login').textContent = `@${state.user.login}`;
    if ($('acct-menu-login')) $('acct-menu-login').textContent = `@${state.user.login}`;
    const safeUserAvatar = safeAvatarUrl(state.user.avatar_url, state.user.login);
    if (safeUserAvatar) { $('user-avatar').src = safeUserAvatar; $('user-avatar').style.display = 'inline-block'; if ($('user-avatar-fallback')) $('user-avatar-fallback').style.display = 'none'; }
    $('user-role-pill').className = 'pill ' + (state.isSiteAdmin ? 'pill-owner' : 'pill-write');
    $('user-role-pill').textContent = state.isSiteAdmin ? 'Admin' : 'Membre';
    $('tab-btn-requests').style.display = 'inline-flex';
    if ($('tab-btn-admin')) $('tab-btn-admin').style.display = state.isSiteAdmin ? 'inline-flex' : 'none';
    if ($('dash-go-admin')) $('dash-go-admin').style.display = state.isSiteAdmin ? 'flex' : 'none';
    $('btn-new-shared-proj').style.display = 'inline-flex';
    ensureSelfRegistered().catch(() => {});
    setTimeout(() => { if (typeof window.lncPrewarmAi === 'function') window.lncPrewarmAi(); }, 350);
    loadRepos({ force: true }).then(() => {
      loadRequests().catch(() => {});
      try {
        const reopenFull = sessionStorage.getItem('latexnc_post_oauth_repo') || '';
        const reopenAi = sessionStorage.getItem('latexnc_post_oauth_ai') === '1';
        if (reopenFull) {
          sessionStorage.removeItem('latexnc_post_oauth_repo');
          sessionStorage.removeItem('latexnc_post_oauth_ai');
          const found = (state.repos || []).find((r) => r.fullName === reopenFull);
          if (found) {
            openProject(found).then(() => {
              if (reopenAi && typeof window.lncOpenAiFresh === 'function') window.lncOpenAiFresh();
            }).catch(() => {});
          }
        }
      } catch (_) {}
    });
  }

  async function loginWithWorkerSession(userObj, isSiteAdmin, csrfToken, adminIds = []) {
    if (!state.org) throw new Error('Indiquez le nom du hub GitHub.');
    hideBannedBanner();
    localStorage.removeItem('latexnc_token');
    state.token = '';
    state.useWorkerSession = true;
    state.csrfToken = csrfToken || '';
    state.user = userObj;
    state.isSiteAdmin = Boolean(isSiteAdmin);
    state.siteAdminIds = new Set(Array.isArray(adminIds) ? adminIds.map(String) : []);
    state.role = state.isSiteAdmin ? 'owner' : 'member';
    await loadDirectoryAndBans({ force: true });
    await finishLoginUi();
  }

  $('btn-logout').onclick = () => {
    rtBroadcast({ type: 'leave' });
    disconnectRealtime();
    const outHdrs = state.csrfToken ? { 'X-LaTeXNC-CSRF': state.csrfToken } : {};
    fetch('/auth/logout', { method: 'POST', credentials: 'same-origin', headers: outHdrs }).catch(() => {});
    localStorage.removeItem('latexnc_token');
    if (typeof window.lncOnAiLogout === 'function') window.lncOnAiLogout();
    state.token = ''; state.useWorkerSession = false; state.csrfToken = ''; state.user = null; state.activeRepo = null;
    clearTimeout(state.pdfPollTimer);
    $('app-view').style.display = 'none';
    $('landing-view').style.display = 'flex';
    toast('Déconnecté');
  };

  // --- Tabs ---
  function switchTab(name, { skipReload = false } = {}) {
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
    document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${name}`));
    if ($('app-view')) $('app-view').classList.toggle('in-editor', name === 'editor');
    if (name === 'requests' || name === 'admin') {
      document.querySelectorAll('.dash-nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.dashView === name));
    }
    if (name === 'projects' && !skipReload) loadRepos({ force: false });
    if (name === 'requests') { loadDirectoryAndBans({ force: false }).then(() => { renderDirectoryGrid(); loadRequests(); }); }
    if (name === 'admin' && state.isSiteAdmin) { loadDirectoryAndBans({ force: false }).then(renderAdminUsers); }
  }
  document.querySelectorAll('.tab').forEach((b) => b.onclick = () => switchTab(b.dataset.tab));
  if ($('btn-ed-home')) $('btn-ed-home').onclick = () => switchTab('projects');
  if ($('btn-ed-home-collapsed')) $('btn-ed-home-collapsed').onclick = () => switchTab('projects');

  // --- Projects (Private / Owned Shared / Shared With Me — Instant render + throttled background collab sync) ---
  let lastReposLoadedAt = 0;
  let loadReposInFlight = null;
  const REPOS_TTL_MS = 30_000;
  const REPO_META_TTL_MS = 5 * 60_000;

  async function loadRepos({ force = false } = {}) {
    const box = $('projects-list');
    if (!force && state.repos && state.repos.length && Date.now() - lastReposLoadedAt < REPOS_TTL_MS) {
      renderProjectsList();
      return;
    }
    if (loadReposInFlight) return loadReposInFlight;
    if (!state.repos || !state.repos.length) {
      box.innerHTML = '<div style="color:var(--text-3);">Chargement de vos projets...</div>';
    }
    loadReposInFlight = (async () => {
      try {
        // Fetch repos, pending invitations, admin orgs & cloud-synced personal project tags in parallel
        let all = [], invs = [], adminOrgs = [];
        if (state.useWorkerSession) {
          const [pr] = await Promise.all([
            workerApi('/api/projects'),
            syncTagsFromCloud(),
          ]);
          all = (pr.json && pr.json.repos) || [];
          invs = (pr.json && pr.json.invitations) || [];
          adminOrgs = (pr.json && pr.json.adminOrgs) || [];
        } else {
          [all, invs] = await Promise.all([
            ghPaginate('/user/repos?affiliation=owner,collaborator,organization_member'),
            ghPaginate('/user/repository_invitations').catch(() => []),
          ]);
        }
        state.adminOrgs = Array.isArray(adminOrgs) ? adminOrgs : [];

        // Show incoming LaTeXNC invitations explicitly so the invited user can Accept / Decline in 1 click!
        const incomingLatexncInvs = (invs || []).filter((inv) => {
          if (!inv || !inv.repository) return false;
          const desc = String(inv.repository.description || '');
          const topics = Array.isArray(inv.repository.topics) ? inv.repository.topics : [];
          const own = inv.repository.owner && inv.repository.owner.login;
          return /^Projet LaTeXNC\s*:/i.test(desc)
            || topics.includes('latexnc')
            || (own && own.toLowerCase() === state.org.toLowerCase());
        });
        state.pendingInvitations = incomingLatexncInvs;
        renderPendingInvitations();

        let cachedCounts = {};
        let cachedAuthors = {};
        let metaSyncMap = {};
        try { cachedCounts = JSON.parse(localStorage.getItem('latexnc_collab_counts') || '{}'); } catch (_) {}
        try { cachedAuthors = JSON.parse(localStorage.getItem('latexnc_last_authors') || '{}'); } catch (_) {}
        try { metaSyncMap = JSON.parse(localStorage.getItem('latexnc_repo_meta_sync') || '{}'); } catch (_) {}

        const orgL = state.org.toLowerCase();
        const hubL = state.hubRepo.toLowerCase();
        const myL = state.user ? state.user.login.toLowerCase() : '';
        const adminOrgSet = new Set((state.adminOrgs || []).map((o) => String(o.login || '').toLowerCase()));

        state.repos = all
          .filter((r) => {
            if (!r || !r.owner || r.archived) return false;
            const oL = r.owner.login.toLowerCase();
            if (oL === orgL && r.name.toLowerCase() === hubL) return false;
            return Array.isArray(r.topics) && r.topics.includes('latexnc');
          })
          .map((r) => {
            const desc = r.description || '';
            const m = desc.match(/^Projet LaTeXNC\s*:\s*(.+)$/i);
            const oL = r.owner.login.toLowerCase();
            const isOwner = oL === myL || adminOrgSet.has(oL) || (state.isSiteAdmin && oL === orgL);
            const fullName = `${r.owner.login}/${r.name}`;
            const topics = Array.isArray(r.topics) ? [...r.topics] : ['latexnc'];
            return {
              owner: r.owner.login,
              ownerType: (r.owner && r.owner.type) || (adminOrgSet.has(oL) ? 'Organization' : 'User'),
              repo: r.name,
              fullName,
              displayName: m ? m[1].trim() : r.name,
              isOwner,
              isAdmin: Boolean(r.permissions && r.permissions.admin) || isOwner,
              canWrite: Boolean(r.permissions && r.permissions.push) || isOwner,
              topics,
              isTrashed: topics.includes('latexnc-trash'),
              isArchived: topics.includes('latexnc-archive') && !topics.includes('latexnc-trash'),
              updatedAt: r.pushed_at || r.updated_at || '',
              collabCount: typeof cachedCounts[fullName] === 'number' ? cachedCounts[fullName] : 0,
              lastAuthor: cachedAuthors[fullName] || '',
            };
          })
          .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));

        lastReposLoadedAt = Date.now();
        state.selectedRepos = new Set();
        // Render IMMEDIATELY without waiting for per-repo collaborator/commit queries!
        renderProjectsList();

        // Refresh collaborator counts & last modifier author ONLY for repos whose timestamp changed or cache expired (> 5 min),
        // with bounded concurrency (3) so navigating sections never floods the Worker rate limiter!
        const nowMs = Date.now();
        const staleRepos = state.repos.filter((r) => {
          if (r.isTrashed) return false;
          const prev = metaSyncMap[r.fullName];
          if (!prev || !prev.ts) return true;
          if (prev.updatedAt !== r.updatedAt) return true;
          return force ? (nowMs - prev.ts > 60_000) : (nowMs - prev.ts > REPO_META_TTL_MS);
        });
        if (staleRepos.length) {
          let cursor = 0;
          let anyChanged = false;
          const runWorker = async () => {
            while (cursor < staleRepos.length) {
              const r = staleRepos[cursor++];
              try {
                const jobs = [gh(`${repoApi(r)}/commits?per_page=1`, { okStatuses: [403, 404, 409] })];
                if (r.isOwner) {
                  jobs.push(gh(`${repoApi(r)}/collaborators?affiliation=direct&per_page=30`, { okStatuses: [403, 404] }));
                  jobs.push(gh(`${repoApi(r)}/invitations?per_page=30`, { okStatuses: [403, 404] }));
                }
                const [cmRes, cRes, iRes] = await Promise.all(jobs);
                if (Array.isArray(cmRes && cmRes.json) && cmRes.json[0]) {
                  const cm = cmRes.json[0];
                  const auth = (cm.author && cm.author.login) || (cm.commit && cm.commit.author && cm.commit.author.name) || '';
                  if (auth && auth !== r.lastAuthor) { r.lastAuthor = auth; cachedAuthors[r.fullName] = auth; anyChanged = true; }
                  const dt = cm.commit && cm.commit.author && cm.commit.author.date;
                  if (dt && dt !== r.updatedAt) { r.updatedAt = dt; anyChanged = true; }
                }
                if (r.isOwner) {
                  const oL = r.owner.toLowerCase();
                  const cList = (Array.isArray(cRes && cRes.json) ? cRes.json : []).filter((c) => c.login && c.login.toLowerCase() !== myL && c.login.toLowerCase() !== oL);
                  const iList = (Array.isArray(iRes && iRes.json) ? iRes.json : []).filter((i) => i.invitee);
                  const nextCnt = cList.length + iList.length;
                  if (nextCnt !== r.collabCount) {
                    r.collabCount = nextCnt;
                    cachedCounts[r.fullName] = nextCnt;
                    anyChanged = true;
                    if (state.activeRepo && state.activeRepo.fullName === r.fullName) {
                      state.activeRepo.collabCount = nextCnt;
                      if (typeof updateSidebarWorkspaceLabel === 'function') updateSidebarWorkspaceLabel();
                    }
                  }
                }
                metaSyncMap[r.fullName] = { ts: Date.now(), updatedAt: r.updatedAt };
              } catch (_) {}
            }
          };
          Promise.all(Array.from({ length: Math.min(3, staleRepos.length) }, runWorker)).then(() => {
            try { localStorage.setItem('latexnc_collab_counts', JSON.stringify(cachedCounts)); } catch (_) {}
            try { localStorage.setItem('latexnc_last_authors', JSON.stringify(cachedAuthors)); } catch (_) {}
            try { localStorage.setItem('latexnc_repo_meta_sync', JSON.stringify(metaSyncMap)); } catch (_) {}
            if (anyChanged) renderProjectsList();
          }).catch(() => {});
        }
      } catch (e) {
        if (!state.repos || !state.repos.length) {
          box.innerHTML = `<div style="color:var(--danger);">Erreur : ${esc(e.message)}</div>`;
        } else {
          toast(`Actualisation temporairement indisponible : ${e.message}`, 3500);
        }
      }
    })().finally(() => { loadReposInFlight = null; });
    return loadReposInFlight;
  }

  let projSortDir = -1; // -1 = newest first (↓), 1 = oldest first (↑)
  function formatRelativeTime(iso) {
    if (!iso) return '—';
    const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    const isEn = document.documentElement.lang === 'en';
    if (diffSec < 60) return isEn ? 'just now' : 'à l’instant';
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return isEn ? `${mins} min ago` : `il y a ${mins} min`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return isEn ? `${hrs} hour${hrs > 1 ? 's' : ''} ago` : `il y a ${hrs} h`;
    const days = Math.floor(hrs / 24);
    if (days === 1) return isEn ? 'a day ago' : 'hier';
    if (days < 30) return isEn ? `${days} days ago` : `il y a ${days} jours`;
    const months = Math.floor(days / 30);
    if (months === 1) return isEn ? 'a month ago' : 'il y a 1 mois';
    if (months < 12) return isEn ? `${months} months ago` : `il y a ${months} mois`;
    const yrs = Math.floor(months / 12);
    return isEn ? `${yrs === 1 ? 'a year' : `${yrs} years`} ago` : `il y a ${yrs} an${yrs > 1 ? 's' : ''}`;
  }

  async function downloadProjectPdf(r) {
    if (!r) return;
    const label = r.displayName || r.repo;
    const triggerPdfSave = (bytes) => {
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      const a = document.createElement('a'); a.href = url; a.download = `${slugifyRepoName(label)}.pdf`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast(`✓ ${slugifyRepoName(label)}.pdf téléchargé`);
    };
    toast(`Recherche du PDF de « ${label} »…`, 3000);
    try {
      // 1) Instant download if a compiled PDF already exists on GitHub (pdf-preview branch)
      const res = await gh(`${repoApi(r)}/contents/preview.pdf?ref=pdf-preview`, { okStatuses: [404] });
      if (res.status !== 404 && res.json && res.json.sha) {
        const b = await gh(`${repoApi(r)}/git/blobs/${res.json.sha}`);
        triggerPdfSave(b64ToBytes(b.json.content || ''));
        return;
      }

      // 2) Not compiled yet -> compile automatically on demand and download the resulting PDF
      toast(`Compilation de « ${label} »…`, 6000);
      const refRes = await ghWithRetry(`${repoApi(r)}/git/ref/heads/main`);
      const cRes = await ghWithRetry(`${repoApi(r)}/git/commits/${refRes.json.object.sha}`);
      const tRes = await ghWithRetry(`${repoApi(r)}/git/trees/${cRes.json.tree.sha}?recursive=1`);
      const blobs = (tRes.json.tree || []).filter((x) =>
        x.type === 'blob'
        && !x.path.startsWith('.github/')
        && !x.path.endsWith('/.gitkeep')
        && x.path !== 'README.md'
        && x.path !== '.latexnc-rt-key.json');
      if (!blobs.length) { toast('Projet vide.', 3000); return; }

      const limited = blobs.slice(0, 350);
      const entries = await fetchBlobsParallel(r, limited, (d, tot) => {
        if (tot > 15) toast(`Compilation de « ${label} » (${d}/${tot})…`, 2500);
      });
      const textExtRe = /\.(tex|bib|cls|sty|bst|cfg|def|txt|csv|dat|tikz|pgf|md|json|yml|yaml|ltx|dtx|ins)$/i;
      const dec = new TextDecoder('utf-8');
      const decoded = entries.map((e) => ({
        path: e.path,
        bytes: e.bytes,
        isText: textExtRe.test(e.path),
        text: textExtRe.test(e.path) ? dec.decode(e.bytes) : '',
      }));
      const mainEntry = decoded.find((e) => e.path === 'main.tex')
        || decoded.find((e) => e.path === 'presentation.tex')
        || decoded.find((e) => e.path.endsWith('.tex') && /\\documentclass\b/.test(e.text))
        || decoded.find((e) => e.path.endsWith('.tex'));
      if (!mainEntry) { toast('Aucun fichier .tex trouvé dans ce projet.', 4000); return; }

      let totalBytes = 0;
      const resources = [];
      for (const e of decoded) {
        totalBytes += e.bytes.length;
        if (totalBytes > 45 * 1024 * 1024) break;
        if (e.isText) {
          resources.push({ path: e.path, content: e.text, ...(e.path === mainEntry.path ? { main: true } : {}) });
        } else {
          let b64 = '';
          const chunk = 0x8000;
          for (let i = 0; i < e.bytes.length; i += chunk) {
            b64 += String.fromCharCode.apply(null, e.bytes.subarray(i, i + chunk));
          }
          resources.push({ path: e.path, file: btoa(b64) });
        }
      }

      const compMode = state.compilerMode || 'auto';
      if (compMode === 'github') {
        toast('Mode GitHub Actions actif : ouvrez le projet pour compiler via votre dépôt privé.', 4800);
        return;
      }
      const jsonPayload = JSON.stringify({ compiler: 'pdflatex', resources });
      const endpoints = [];
      if (compMode === 'auto' && totalBytes <= 25 * 1024 * 1024 && resources.length <= 180 && Date.now() >= (state.ytotechCooldownUntil || 0)) {
        endpoints.push({
          id: 'ytotech',
          url: 'https://latex.ytotech.com/builds/sync',
          timeoutMs: 45000,
          init: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: jsonPayload },
        });
      }
      if (state.useWorkerSession) {
        endpoints.push({
          id: 'private',
          url: '/api/compile',
          timeoutMs: 135000,
          init: {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
              'Content-Type': 'application/json',
              ...(state.csrfToken ? { 'X-LaTeXNC-CSRF': state.csrfToken } : {}),
            },
            body: jsonPayload,
          },
        });
      }

      let latexError = false;
      for (const ep of endpoints) {
        try {
          const ac = new AbortController();
          const tm = setTimeout(() => ac.abort(), ep.timeoutMs);
          let resp;
          try { resp = await fetch(ep.url, { ...ep.init, signal: ac.signal }); } finally { clearTimeout(tm); }
          const ct = (resp.headers.get('content-type') || '').toLowerCase();
          if (resp.ok && ct.includes('pdf')) {
            const bytes = new Uint8Array(await resp.arrayBuffer());
            if (bytes.length > 500 && bytes[0] === 0x25 && bytes[1] === 0x50) {
              triggerPdfSave(bytes);
              return;
            }
          } else {
            if (ep.id === 'ytotech' && (resp.status === 429 || resp.status === 403)) {
              state.ytotechCooldownUntil = Date.now() + 10 * 60 * 1000;
            }
            if (resp.status !== 502 && resp.status !== 503 && ct.includes('json')) {
              const ej = await resp.json().catch(() => null);
              const logs = ej && (ej.logs || ej.error || '');
              if (logs && /! |Emergency stop|LaTeX Error|Undefined control sequence/i.test(String(logs))) {
                latexError = true;
                break;
              }
            }
          }
        } catch (_) {}
      }

      if (latexError) {
        toast('Erreur de compilation LaTeX — ouvrez le projet pour voir les erreurs.', 5000);
      } else {
        toast('Aucun compilateur disponible pour le moment (vérifiez Render ou réessayez dans quelques secondes).', 5500);
      }
    } catch (e) { toast(`Erreur PDF : ${e.message}`, 4000); }
  }

  // --- Overleaf-Style Personal Project Tags (cloud-synced across PC / tablet / mobile per GitHub account) ---
  const TAG_PALETTE = [
    '#3B82F6', '#2563EB', '#0EA5E9', '#06B6D4', '#14B8A6', '#10B981',
    '#22C55E', '#84CC16', '#EAB308', '#F59E0B', '#F97316', '#EF4444',
    '#E11D48', '#EC4899', '#D946EF', '#A855F7', '#6366F1', '#64748B',
  ];
  const TAG_ICO_FILLED = (col) => `<svg class="dash-tag-ico" viewBox="0 0 24 24" fill="${safeHexColor(col) || TAG_PALETTE[0]}" stroke="none" aria-hidden="true"><path d="M3 6.5A2.5 2.5 0 0 1 5.5 4h9.086a2.5 2.5 0 0 1 1.768.732l4.914 4.914a2.5 2.5 0 0 1 0 3.536l-4.914 4.914a2.5 2.5 0 0 1-1.768.732H5.5A2.5 2.5 0 0 1 3 16.5v-10z"/></svg>`;
  const getTagStoreKey = () => `latexnc_proj_tags_v1:${(state.user && state.user.login ? state.user.login : 'anon').toLowerCase()}`;
  function normalizeTagStoreObj(raw) {
    if (!raw || !Array.isArray(raw.tags) || !raw.map || typeof raw.map !== 'object') {
      return { tags: [], map: {}, updatedAt: 0, syncedOnce: false };
    }
    const tags = raw.tags
      .filter((t) => t && typeof t.id === 'string' && typeof t.name === 'string' && t.name.trim())
      .slice(0, 60)
      .map((t) => ({ id: t.id.slice(0, 64), name: t.name.trim().slice(0, 32), color: safeHexColor(t.color) || TAG_PALETTE[0] }));
    const validIds = new Set(tags.map((t) => t.id));
    const map = {};
    for (const [k, arr] of Object.entries(raw.map)) {
      if (!Array.isArray(arr)) continue;
      const kept = arr.filter((id) => validIds.has(id));
      if (kept.length) map[k] = Array.from(new Set(kept));
    }
    return {
      tags,
      map,
      updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : 0,
      syncedOnce: Boolean(raw.syncedOnce),
    };
  }
  function loadTagStore() {
    try {
      const raw = JSON.parse(localStorage.getItem(getTagStoreKey()) || 'null');
      return normalizeTagStoreObj(raw);
    } catch (_) {}
    return { tags: [], map: {}, updatedAt: 0, syncedOnce: false };
  }
  let tagSyncTimer = null;
  let tagPendingSync = null;
  async function pushTagsToCloudNow(storeObj) {
    if (!state.useWorkerSession || !state.user) return;
    tagPendingSync = null;
    try {
      const res = await workerApi('/api/user/tags', {
        method: 'PUT',
        body: { tags: storeObj.tags, map: storeObj.map },
      });
      if (res && res.json && res.json.ok) {
        const synced = { tags: res.json.tags, map: res.json.map, updatedAt: res.json.updatedAt || Date.now(), syncedOnce: true };
        try { localStorage.setItem(getTagStoreKey(), JSON.stringify(synced)); } catch (_) {}
      }
    } catch (_) {}
  }
  function saveTagStore(store, { skipCloud = false } = {}) {
    const clean = normalizeTagStoreObj(store);
    if (!skipCloud) clean.updatedAt = Date.now();
    try { localStorage.setItem(getTagStoreKey(), JSON.stringify(clean)); } catch (_) {}
    if (!skipCloud && state.useWorkerSession && state.user) {
      tagPendingSync = clean;
      clearTimeout(tagSyncTimer);
      tagSyncTimer = setTimeout(() => {
        if (tagPendingSync) pushTagsToCloudNow(tagPendingSync);
      }, 300);
    }
  }
  function mergeTagStores(cloud, local) {
    const tags = cloud.tags.map((t) => ({ ...t }));
    const idByName = new Map(tags.map((t) => [t.name.toLowerCase(), t.id]));
    const idRemap = new Map();
    let changed = false;
    for (const lt of local.tags) {
      const existingById = tags.find((t) => t.id === lt.id);
      if (existingById) { idRemap.set(lt.id, existingById.id); continue; }
      const existingIdByName = idByName.get(lt.name.toLowerCase());
      if (existingIdByName) { idRemap.set(lt.id, existingIdByName); continue; }
      if (tags.length < 60) {
        tags.push({ ...lt });
        idByName.set(lt.name.toLowerCase(), lt.id);
        idRemap.set(lt.id, lt.id);
        changed = true;
      }
    }
    const map = {};
    for (const [repo, ids] of Object.entries(cloud.map)) map[repo] = [...ids];
    for (const [repo, ids] of Object.entries(local.map)) {
      const set = new Set(map[repo] || []);
      const before = set.size;
      for (const lid of ids) {
        const mapped = idRemap.get(lid);
        if (mapped) set.add(mapped);
      }
      if (set.size > before) changed = true;
      if (set.size) map[repo] = Array.from(set);
    }
    return { store: { tags, map, updatedAt: Math.max(cloud.updatedAt || 0, local.updatedAt || 0, Date.now()), syncedOnce: true }, changed };
  }
  async function syncTagsFromCloud() {
    if (!state.useWorkerSession || !state.user) return;
    try {
      const res = await workerApi('/api/user/tags');
      if (!res || !res.json || !res.json.ok) return;
      const cloud = normalizeTagStoreObj({ tags: res.json.tags, map: res.json.map, updatedAt: res.json.updatedAt, syncedOnce: true });
      const local = loadTagStore();
      if (!cloud.updatedAt && !cloud.tags.length) {
        // Cloud is empty -> migrate any existing local tags from this device (tablet/PC) up to cloud
        if (local.tags.length) {
          local.syncedOnce = true;
          saveTagStore(local, { skipCloud: true });
          await pushTagsToCloudNow(local);
        } else {
          saveTagStore({ tags: [], map: {}, updatedAt: 0, syncedOnce: true }, { skipCloud: true });
        }
        return;
      }
      if (!local.syncedOnce && local.tags.length) {
        // First time this device meets existing cloud tags -> union-merge so nothing created on tablet or PC is lost
        const { store: merged, changed } = mergeTagStores(cloud, local);
        saveTagStore(merged, { skipCloud: true });
        if (changed) await pushTagsToCloudNow(merged);
      } else if (cloud.updatedAt >= (local.updatedAt || 0)) {
        saveTagStore(cloud, { skipCloud: true });
      } else if (local.updatedAt > cloud.updatedAt) {
        await pushTagsToCloudNow(local);
      }
      renderDashTags();
    } catch (_) {}
  }
  window.addEventListener('pagehide', () => {
    if (tagPendingSync) {
      clearTimeout(tagSyncTimer);
      pushTagsToCloudNow(tagPendingSync);
    }
  });
  function getProjectTagIds(fullName) {
    const store = loadTagStore();
    const validIds = new Set(store.tags.map((t) => t.id));
    const arr = Array.isArray(store.map[fullName]) ? store.map[fullName] : [];
    return arr.filter((id) => validIds.has(id));
  }
  function getProjectTags(fullName) {
    const store = loadTagStore();
    const byId = new Map(store.tags.map((t) => [t.id, t]));
    return getProjectTagIds(fullName).map((id) => byId.get(id)).filter(Boolean);
  }
  function createProjectTag(name, color = TAG_PALETTE[0]) {
    const clean = String(name || '').trim().slice(0, 32);
    if (!clean) return null;
    const store = loadTagStore();
    const existing = store.tags.find((t) => t.name.toLowerCase() === clean.toLowerCase());
    if (existing) return existing;
    const tag = { id: `tg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`, name: clean, color: safeHexColor(color) || TAG_PALETTE[0] };
    store.tags.push(tag);
    saveTagStore(store);
    return tag;
  }
  function updateProjectTag(tagId, name, color) {
    const clean = String(name || '').trim().slice(0, 32);
    if (!clean) return false;
    const store = loadTagStore();
    const t = store.tags.find((x) => x.id === tagId);
    if (!t) return false;
    t.name = clean;
    if (color) t.color = safeHexColor(color) || t.color;
    saveTagStore(store);
    return true;
  }
  function deleteProjectTag(tagId) {
    const store = loadTagStore();
    store.tags = store.tags.filter((t) => t.id !== tagId);
    for (const k of Object.keys(store.map)) {
      store.map[k] = (store.map[k] || []).filter((id) => id !== tagId);
      if (!store.map[k].length) delete store.map[k];
    }
    saveTagStore(store);
    if (projFilterMode === `tag:${tagId}`) activateDashFilter('all');
    else renderProjectsList();
  }
  function setTagOnProjects(reposList, tagId, enable) {
    const store = loadTagStore();
    for (const r of reposList) {
      if (!r || !r.fullName) continue;
      const cur = new Set(Array.isArray(store.map[r.fullName]) ? store.map[r.fullName] : []);
      if (enable) cur.add(tagId);
      else cur.delete(tagId);
      if (cur.size) store.map[r.fullName] = Array.from(cur);
      else delete store.map[r.fullName];
    }
    saveTagStore(store);
    renderProjectsList();
  }

  function closeTagPickerPopover() {
    const pop = $('proj-tag-pop');
    if (pop) {
      pop.classList.remove('open');
      if (pop._anchorEl) {
        pop._anchorEl.setAttribute('aria-expanded', 'false');
        pop._anchorEl = null;
      }
      pop._anchorKey = '';
    }
  }
  function openTagPickerPopover(anchorEl, targetRepos) {
    const pop = $('proj-tag-pop');
    if (!pop || !targetRepos || !targetRepos.length) return;
    const anchorKey = anchorEl && anchorEl.id === 'btn-proj-bulk-tag'
      ? 'bulk-tag'
      : (targetRepos.length === 1 ? `proj-tag:${targetRepos[0].fullName}` : '');
    if (anchorEl && pop.classList.contains('open') && (pop._anchorEl === anchorEl || (anchorKey && pop._anchorKey === anchorKey))) {
      closeTagPickerPopover();
      return;
    }
    if (typeof closeTreeCtxMenu === 'function') closeTreeCtxMenu();
    if ($('account-menu')) {
      $('account-menu').classList.remove('open');
      if ($('btn-account-menu')) $('btn-account-menu').setAttribute('aria-expanded', 'false');
    }
    if (pop._anchorEl && pop._anchorEl !== anchorEl) pop._anchorEl.setAttribute('aria-expanded', 'false');
    pop._anchorEl = anchorEl || null;
    pop._anchorKey = anchorKey;
    if (anchorEl) anchorEl.setAttribute('aria-expanded', 'true');
    const isEn = typeof window.getUiLang === 'function' && window.getUiLang() === 'en';
    const renderPop = () => {
      const store = loadTagStore();
      pop.innerHTML = '';
      const head = document.createElement('div');
      head.className = 'tag-pop-head';
      head.textContent = targetRepos.length === 1
        ? (isEn ? 'Project tags' : 'Étiquettes du projet')
        : (isEn ? `Tags (${targetRepos.length} projects)` : `Étiquettes (${targetRepos.length} projets)`);
      pop.appendChild(head);

      const listEl = document.createElement('div');
      listEl.className = 'tag-pop-list';
      if (!store.tags.length) {
        const empty = document.createElement('div');
        empty.style.cssText = 'padding:6px;font-size:11.5px;color:var(--text-3);';
        empty.textContent = isEn ? 'No tags yet.' : 'Aucune étiquette.';
        listEl.appendChild(empty);
      } else {
        for (const tag of store.tags) {
          const allHave = targetRepos.every((r) => getProjectTagIds(r.fullName).includes(tag.id));
          const someHave = targetRepos.some((r) => getProjectTagIds(r.fullName).includes(tag.id));
          const row = document.createElement('label');
          row.className = 'tag-pop-opt';
          const chk = document.createElement('input');
          chk.type = 'checkbox';
          chk.checked = allHave;
          chk.indeterminate = !allHave && someHave;
          chk.onchange = () => {
            setTagOnProjects(targetRepos, tag.id, chk.checked);
            renderPop();
          };
          const icoWrap = document.createElement('span');
          icoWrap.style.cssText = 'display:inline-flex;align-items:center;';
          icoWrap.innerHTML = TAG_ICO_FILLED(tag.color);
          const nm = document.createElement('span');
          nm.className = 'notranslate';
          nm.setAttribute('translate', 'no');
          nm.style.cssText = 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
          nm.textContent = tag.name;
          row.append(chk, icoWrap, nm);
          listEl.appendChild(row);
        }
      }
      pop.appendChild(listEl);
    };

    renderPop();
    pop.classList.add('open');
    const r = anchorEl.getBoundingClientRect();
    const pw = pop.offsetWidth || 230;
    const ph = pop.offsetHeight || 200;
    const left = Math.max(8, Math.min(window.innerWidth - pw - 8, r.right - pw));
    const top = (r.bottom + 6 + ph > window.innerHeight) ? Math.max(8, r.top - ph - 6) : (r.bottom + 6);
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }
  document.addEventListener('click', (e) => {
    const pop = $('proj-tag-pop');
    if (pop && pop.classList.contains('open') && !pop.contains(e.target) && !e.target.closest('[data-pact="tag"]') && !e.target.closest('#btn-proj-bulk-tag')) {
      closeTagPickerPopover();
    }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeTagPickerPopover(); });

  // Create / Edit Tag Modal
  let editingTagId = '';
  let selectedTagColor = TAG_PALETTE[0];
  function openTagModal(tagObj = null) {
    const m = $('tag-modal');
    if (!m) return;
    const isEn = typeof window.getUiLang === 'function' && window.getUiLang() === 'en';
    editingTagId = tagObj ? tagObj.id : '';
    selectedTagColor = (tagObj && tagObj.color) || TAG_PALETTE[0];
    if ($('tag-modal-title')) $('tag-modal-title').textContent = tagObj ? (isEn ? 'Edit tag' : 'Modifier l’étiquette') : (isEn ? 'New tag' : 'Nouvelle étiquette');
    if ($('tag-modal-name-lbl')) $('tag-modal-name-lbl').textContent = isEn ? 'Tag name' : 'Nom de l’étiquette';
    if ($('tag-modal-color-lbl')) $('tag-modal-color-lbl').textContent = isEn ? 'Color' : 'Couleur';
    if ($('btn-tag-m-cancel')) $('btn-tag-m-cancel').textContent = isEn ? 'Cancel' : 'Annuler';
    if ($('btn-tag-m-save')) $('btn-tag-m-save').textContent = isEn ? 'Save' : 'Enregistrer';
    const inp = $('tag-modal-name');
    if (inp) {
      inp.value = tagObj ? tagObj.name : '';
      inp.placeholder = isEn ? 'e.g. ULB, Thesis, Courses…' : 'Ex: ULB, Mémoire, Cours…';
    }
    const swBox = $('tag-modal-swatches');
    if (swBox) {
      swBox.innerHTML = '';
      const isPreset = TAG_PALETTE.some((h) => h.toLowerCase() === selectedTagColor.toLowerCase());
      for (const hex of TAG_PALETTE) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'tag-swatch' + (hex.toLowerCase() === selectedTagColor.toLowerCase() ? ' active' : '');
        b.style.background = hex;
        b.title = hex;
        b.onclick = () => {
          selectedTagColor = hex;
          swBox.querySelectorAll('.tag-swatch').forEach((x) => x.classList.toggle('active', x === b));
        };
        swBox.appendChild(b);
      }
      // Custom hex color picker swatch
      const customLbl = document.createElement('label');
      customLbl.className = 'tag-swatch tag-swatch-custom' + (!isPreset ? ' active' : '');
      customLbl.title = isEn ? 'Custom color' : 'Couleur personnalisée';
      const dot = document.createElement('span');
      dot.className = 'tag-swatch-custom-dot';
      dot.style.background = selectedTagColor;
      const colInp = document.createElement('input');
      colInp.type = 'color';
      colInp.value = safeHexColor(selectedTagColor) || TAG_PALETTE[0];
      colInp.setAttribute('aria-label', isEn ? 'Custom color' : 'Couleur personnalisée');
      colInp.oninput = () => {
        const v = safeHexColor(colInp.value);
        if (!v) return;
        selectedTagColor = v;
        dot.style.background = v;
        swBox.querySelectorAll('.tag-swatch').forEach((x) => x.classList.toggle('active', x === customLbl));
      };
      customLbl.append(dot, colInp);
      swBox.appendChild(customLbl);
    }
    m.classList.add('open');
    if (inp) setTimeout(() => { inp.focus(); inp.select(); }, 30);
  }
  function closeTagModal() { if ($('tag-modal')) $('tag-modal').classList.remove('open'); editingTagId = ''; }
  if ($('btn-dash-new-tag')) $('btn-dash-new-tag').onclick = (e) => { e.stopPropagation(); openTagModal(null); };
  if ($('btn-tag-m-close')) $('btn-tag-m-close').onclick = closeTagModal;
  if ($('btn-tag-m-cancel')) $('btn-tag-m-cancel').onclick = closeTagModal;
  if ($('tag-modal')) $('tag-modal').addEventListener('click', (e) => { if (e.target === $('tag-modal')) closeTagModal(); });
  if ($('btn-tag-m-save')) {
    $('btn-tag-m-save').onclick = () => {
      const nm = ($('tag-modal-name') ? $('tag-modal-name').value : '').trim();
      if (!nm) return;
      if (editingTagId) {
        updateProjectTag(editingTagId, nm, selectedTagColor);
        if (projFilterMode === `tag:${editingTagId}`) activateDashFilter(projFilterMode);
        else renderProjectsList();
      } else {
        createProjectTag(nm, selectedTagColor);
        renderDashTags();
      }
      closeTagModal();
    };
  }
  if ($('tag-modal-name')) {
    $('tag-modal-name').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); if ($('btn-tag-m-save')) $('btn-tag-m-save').click(); }
    });
  }

  function renderDashTags() {
    const box = $('dash-tags-list');
    if (!box) return;
    const isEn = typeof window.getUiLang === 'function' && window.getUiLang() === 'en';
    const store = loadTagStore();
    const activeNonArchived = (state.repos || []).filter((r) => !r.isTrashed && !r.isArchived);
    box.innerHTML = '';

    for (const tag of store.tags) {
      const cnt = activeNonArchived.filter((r) => getProjectTagIds(r.fullName).includes(tag.id)).length;
      const row = document.createElement('div');
      row.className = 'dash-tag-row has-more' + (projFilterMode === `tag:${tag.id}` ? ' active' : '');
      row.setAttribute('role', 'button');
      row.tabIndex = 0;
      row.innerHTML = `
        ${TAG_ICO_FILLED(tag.color)}
        <span class="dash-tag-name notranslate" translate="no">${esc(tag.name)}</span>
        <span class="dash-tag-cnt">${cnt}</span>
        <button class="dash-tag-more" type="button" title="${isEn ? 'Tag options' : 'Options de l’étiquette'}">⋮</button>
      `;
      row.onclick = () => activateDashFilter(`tag:${tag.id}`);
      row.onkeydown = (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); activateDashFilter(`tag:${tag.id}`); } };
      const moreBtn = row.querySelector('.dash-tag-more');
      if (moreBtn) {
        moreBtn.onclick = (ev) => {
          ev.stopPropagation();
          const menu = $('tree-ctx-menu');
          const anchorKey = `tag-more:${tag.id}`;
          if (menu.classList.contains('open') && (menu._anchorEl === moreBtn || menu._anchorKey === anchorKey)) {
            closeTreeCtxMenu();
            return;
          }
          closeTreeCtxMenu();
          closeTagPickerPopover();
          if ($('account-menu')) {
            $('account-menu').classList.remove('open');
            if ($('btn-account-menu')) $('btn-account-menu').setAttribute('aria-expanded', 'false');
          }
          const rect = moreBtn.getBoundingClientRect();
          menu.innerHTML = '';
          const actions = [
            { label: isEn ? 'Edit tag' : 'Modifier', ico: '<svg class="ui-ico" viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>', fn: () => openTagModal(tag) },
            { label: isEn ? 'Delete tag' : 'Supprimer', ico: '<svg class="ui-ico" viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>', danger: true, fn: () => deleteProjectTag(tag.id) },
          ];
          for (const it of actions) {
            const b = document.createElement('button');
            b.className = 'ctx-item' + (it.danger ? ' danger' : '');
            b.innerHTML = `${it.ico}<span>${esc(it.label)}</span>`;
            b.onclick = () => { closeTreeCtxMenu(); it.fn(); };
            menu.appendChild(b);
          }
          menu._anchorEl = moreBtn;
          menu._anchorKey = anchorKey;
          moreBtn.setAttribute('aria-expanded', 'true');
          menu.classList.add('open');
          const mw = menu.offsetWidth || 160, mh = menu.offsetHeight || 80;
          menu.style.left = `${Math.max(6, Math.min(window.innerWidth - mw - 8, rect.right + 4))}px`;
          menu.style.top = `${Math.max(6, Math.min(window.innerHeight - mh - 8, rect.top))}px`;
        };
      }
      box.appendChild(row);
    }

    const uncatCnt = activeNonArchived.filter((r) => getProjectTagIds(r.fullName).length === 0).length;
    const uncat = document.createElement('div');
    uncat.className = 'dash-tag-row' + (projFilterMode === 'uncategorized' ? ' active' : '');
    uncat.style.paddingLeft = '22px';
    uncat.setAttribute('role', 'button');
    uncat.tabIndex = 0;
    uncat.innerHTML = `
      <span class="dash-tag-name">${isEn ? 'Uncategorized' : 'Non classés'}</span>
      <span class="dash-tag-cnt">${uncatCnt}</span>
    `;
    uncat.onclick = () => activateDashFilter('uncategorized');
    uncat.onkeydown = (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); activateDashFilter('uncategorized'); } };
    box.appendChild(uncat);
  }

  function showProjRowMenu(x, y, r, anchorEl = null) {
    const menu = $('tree-ctx-menu');
    const anchorKey = r ? `proj-more:${r.fullName}` : '';
    if (anchorEl && menu.classList.contains('open') && (menu._anchorEl === anchorEl || (anchorKey && menu._anchorKey === anchorKey))) {
      closeTreeCtxMenu();
      return;
    }
    closeTreeCtxMenu();
    closeTagPickerPopover();
    if ($('account-menu')) {
      $('account-menu').classList.remove('open');
      if ($('btn-account-menu')) $('btn-account-menu').setAttribute('aria-expanded', 'false');
    }
    const isEn = typeof window.getUiLang === 'function' && window.getUiLang() === 'en';
    const items = [];
    if (r.isTrashed) {
      if (!r.isOwner) return;
      items.push(
        { label: isEn ? 'Restore' : 'Restaurer', ico: '<svg class="ui-ico" viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>', fn: () => restoreProjectsFromTrash([r]) },
        { sep: true },
        { label: isEn ? 'Delete permanently' : 'Supprimer définitivement', ico: '<svg class="ui-ico" viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>', danger: true, fn: () => openDeleteProjectsModal([r]) },
      );
    } else {
      if (r.isOwner) {
        items.push(
          { label: isEn ? 'Collaborators' : 'Collaborateurs', ico: '<svg class="ui-ico" viewBox="0 0 24 24"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>', fn: () => openProjectCollabsModal(r) },
          { label: isEn ? 'Rename' : 'Renommer', ico: '<svg class="ui-ico" viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>', fn: () => renameWebProject(r) },
          { sep: true },
          r.isArchived
            ? { label: isEn ? 'Unarchive' : 'Désarchiver', ico: '<svg class="ui-ico" viewBox="0 0 24 24"><polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><polyline points="15 15 12 12 9 15"/><line x1="12" y1="12" x2="12" y2="18"/></svg>', fn: () => unarchiveProjects([r]) }
            : { label: isEn ? 'Archive' : 'Archiver', ico: '<svg class="ui-ico" viewBox="0 0 24 24"><polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/></svg>', fn: () => archiveProjects([r]) },
          { label: isEn ? 'Trash' : 'Corbeille', ico: '<svg class="ui-ico" viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>', danger: true, fn: () => moveProjectsToTrash([r]) },
        );
      }
    }
    if (!items.length) return;
    menu.innerHTML = '';
    for (const it of items) {
      if (it.sep) { const s = document.createElement('div'); s.className = 'ctx-sep'; menu.appendChild(s); continue; }
      const b = document.createElement('button');
      b.className = 'ctx-item' + (it.danger ? ' danger' : '');
      b.innerHTML = `${it.ico || ''}<span>${esc(it.label)}</span>`;
      b.onclick = () => { closeTreeCtxMenu(); it.fn(); };
      menu.appendChild(b);
    }
    menu._anchorEl = anchorEl || null;
    menu._anchorKey = anchorKey;
    if (anchorEl) anchorEl.setAttribute('aria-expanded', 'true');
    menu.classList.add('open');
    const mw = menu.offsetWidth || 210, mh = menu.offsetHeight || 160;
    menu.style.left = `${Math.max(6, Math.min(window.innerWidth - mw - 8, x - mw))}px`;
    menu.style.top = `${Math.max(6, Math.min(window.innerHeight - mh - 8, y))}px`;
  }

  function updateProjBulkBar(filtered) {
    $('proj-bulk-bar').style.display = 'none';
    const isTrash = projFilterMode === 'trash';
    const isArchive = projFilterMode === 'archive';
    const isEn = typeof window.getUiLang === 'function' && window.getUiLang() === 'en';
    const selectedList = (filtered || []).filter((r) => state.selectedRepos && state.selectedRepos.has(r.fullName));
    const ownedSelected = selectedList.filter((r) => r.isOwner);
    const totalCnt = selectedList.length;
    const ownedCnt = ownedSelected.length;

    if ($('proj-zip-count')) $('proj-zip-count').textContent = String(totalCnt);
    if ($('proj-zip-lbl')) $('proj-zip-lbl').textContent = isEn ? 'Download (.zip)' : 'Télécharger (.zip)';
    if ($('btn-proj-bulk-zip')) $('btn-proj-bulk-zip').style.display = (!isTrash && totalCnt > 0) ? 'inline-flex' : 'none';

    if ($('proj-tag-lbl')) $('proj-tag-lbl').textContent = isEn ? 'Tags' : 'Étiquettes';
    if ($('btn-proj-bulk-tag')) $('btn-proj-bulk-tag').style.display = (!isTrash && totalCnt > 0) ? 'inline-flex' : 'none';

    if ($('proj-archive-count')) $('proj-archive-count').textContent = String(ownedCnt);
    if ($('proj-archive-lbl')) {
      $('proj-archive-lbl').textContent = isArchive
        ? (isEn ? 'Unarchive' : 'Désarchiver')
        : (isEn ? 'Archive' : 'Archiver');
    }
    if ($('btn-proj-bulk-archive')) $('btn-proj-bulk-archive').style.display = (!isTrash && ownedCnt > 0) ? 'inline-flex' : 'none';

    $('proj-sel-count').textContent = String(ownedCnt);
    if ($('proj-restore-count')) $('proj-restore-count').textContent = String(ownedCnt);
    if ($('proj-del-lbl')) {
      $('proj-del-lbl').textContent = isTrash
        ? (isEn ? 'Delete permanently' : 'Supprimer définitivement')
        : (isEn ? 'Trash' : 'Corbeille');
    }
    if ($('proj-restore-lbl')) $('proj-restore-lbl').textContent = isEn ? 'Restore' : 'Restaurer';
    $('btn-proj-bulk-del').style.display = ownedCnt > 0 ? 'inline-flex' : 'none';
    if ($('btn-proj-bulk-restore')) $('btn-proj-bulk-restore').style.display = (isTrash && ownedCnt > 0) ? 'inline-flex' : 'none';

    const dock = $('proj-sel-dock');
    const summary = $('proj-dock-summary');
    const hasAnyAction = (isTrash ? ownedCnt > 0 : totalCnt > 0);
    if (summary) {
      summary.textContent = isEn
        ? `${totalCnt} selected`
        : `${totalCnt} sélectionné${totalCnt > 1 ? 's' : ''}`;
    }
    if (dock) dock.classList.toggle('open', hasAnyAction);
    const clearBtn = $('btn-proj-sel-clear');
    if (clearBtn && !clearBtn._wired) {
      clearBtn._wired = true;
      clearBtn.onclick = () => {
        if (state.selectedRepos) state.selectedRepos.clear();
        renderProjectsList();
      };
    }

    const thChk = $('proj-th-check-all');
    if (thChk) {
      const selectable = isTrash ? filtered.filter((r) => r.isOwner) : filtered;
      thChk.checked = selectable.length > 0 && selectable.every((r) => state.selectedRepos && state.selectedRepos.has(r.fullName));
      thChk.indeterminate = !thChk.checked && selectable.some((r) => state.selectedRepos && state.selectedRepos.has(r.fullName));
    }
  }

  function buildProjectRow(r, filtered) {
    const row = document.createElement('div');
    const checked = Boolean(state.selectedRepos && state.selectedRepos.has(r.fullName));
    row.className = 'proj-tr' + (checked ? ' is-selected' : '');
    const label = r.displayName || r.repo;
    const myL = state.user ? state.user.login.toLowerCase() : '';
    const isEn = document.documentElement.lang === 'en';
    const youWord = isEn ? 'You' : 'Vous';
    const byWord = isEn ? 'by' : 'par';
    const ownerTxt = r.isOwner ? youWord : `@${r.owner}`;
    const lastWho = r.lastAuthor
      ? (r.lastAuthor.toLowerCase() === myL ? youWord : `@${r.lastAuthor}`)
      : ownerTxt;
    const relTime = formatRelativeTime(r.updatedAt);
    const exactDt = r.updatedAt ? new Date(r.updatedAt).toLocaleString() : '';

    const privLbl = isEn ? 'Private' : 'Privé';
    const sharedLbl = isEn ? 'Shared' : 'Partagé';
    const trashLbl = isEn ? 'Trash' : 'Corbeille';
    const archLbl = isEn ? 'Archived' : 'Archivé';
    const unarchLbl = isEn ? 'Unarchive' : 'Désarchiver';
    const restoreLbl = isEn ? 'Restore' : 'Restaurer';
    const permDelLbl = isEn ? 'Delete permanently' : 'Supprimer définitivement';
    const sharedRoleLbl = r.canWrite
      ? (isEn ? 'Shared · Edit' : 'Partagé · Édition')
      : (isEn ? 'Shared · Read' : 'Partagé · Lecture');

    const projTags = r.isTrashed ? [] : getProjectTags(r.fullName);
    const tagPillsHtml = projTags.map((t) =>
      `<span class="proj-tag-pill" data-tag-jump="${esc(t.id)}" title="${esc(t.name)}"><span class="proj-tag-dot" style="background:${safeHexColor(t.color) || TAG_PALETTE[0]};"></span><span class="proj-tag-txt notranslate" translate="no">${esc(t.name)}</span><button type="button" class="proj-tag-x" data-tag-rm="${esc(t.id)}" title="${isEn ? 'Remove tag' : 'Retirer'}">×</button></span>`,
    ).join('');

    const icoPriv = '<svg class="proj-badge-ico" viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="7.5" width="10" height="6.5" rx="1.7"/><path d="M5 7.5V5.4a3 3 0 0 1 6 0v2.1"/></svg>';
    const icoShared = '<svg class="proj-badge-ico" viewBox="0 0 16 16" aria-hidden="true"><circle cx="6.2" cy="5.5" r="2.2"/><path d="M2.2 13c.4-2.1 2-3.3 4-3.3s3.6 1.2 4 3.3"/><path d="M10.7 4.1a2 2 0 0 1 0 3.4"/><path d="M12.1 9.9c1.3.4 2.1 1.4 2.4 3.1"/></svg>';

    const badgeHtml = r.isTrashed
      ? `<span class="proj-badge proj-badge-trash">${trashLbl}</span>`
      : `
        ${r.isArchived ? `<span class="proj-badge proj-badge-priv">${archLbl}</span>` : ''}
        ${r.isOwner && r.collabCount === 0 ? `<span class="proj-badge proj-badge-priv">${icoPriv}<span>${privLbl}</span></span>` : ''}
        ${r.isOwner && r.collabCount > 0 ? `<span class="proj-badge proj-badge-shared">${icoShared}<span>${sharedLbl}</span></span>` : ''}
        ${!r.isOwner ? `<span class="proj-badge ${r.canWrite ? 'proj-badge-shared' : 'proj-badge-read'}">${icoShared}<span>${sharedRoleLbl}</span></span>` : ''}
        ${tagPillsHtml}
      `;

    const actsHtml = r.isTrashed
      ? `
        <button class="btn" data-pact="restore" title="${restoreLbl}" style="height:26px;padding:0 9px;font-size:12px;">
          <svg class="ui-ico" style="width:13px;height:13px;" viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>
          <span>${restoreLbl}</span>
        </button>
        <button class="proj-ico-btn" data-pact="perm-del" title="${permDelLbl}" style="color:var(--danger);">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>
        </button>
      `
      : `
        ${r.isArchived && r.isOwner ? `<button class="btn" data-pact="unarchive" title="${unarchLbl}" style="height:24px;padding:0 8px;font-size:11.5px;">${unarchLbl}</button>` : ''}
        <button class="proj-ico-btn" data-pact="tag" title="${isEn ? 'Tags' : 'Étiquettes'}">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>
        </button>
        <button class="proj-ico-btn" data-pact="zip" title="${isEn ? 'Download .zip' : 'Télécharger le fichier .zip'}">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 17v2a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-2"/></svg>
        </button>
        <button class="proj-ico-btn" data-pact="pdf" title="${isEn ? 'Download PDF' : 'Télécharger le PDF'}">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="9" y1="15" x2="15" y2="15"/></svg>
        </button>
        ${r.isOwner ? `<button class="proj-ico-btn fmore" data-pact="more" title="${isEn ? 'More options' : 'Plus d’options'}">⋮</button>` : ''}
      `;

    const canSelect = r.isTrashed ? r.isOwner : true;
    row.innerHTML = `
      <div>${canSelect ? `<input type="checkbox" class="proj-chk" ${checked ? 'checked' : ''} title="${isEn ? 'Select' : 'Sélectionner'}" />` : ''}</div>
      <div class="proj-title-link" title="${esc(label)}">
        <span class="notranslate" translate="no" style="overflow:hidden;text-overflow:ellipsis;">${esc(label)}</span>
        ${badgeHtml}
      </div>
      <div class="proj-owner-cell notranslate" translate="no">${esc(ownerTxt)}</div>
      <div class="proj-mod-cell" title="${esc(exactDt)}">${esc(relTime)} ${byWord} <span class="notranslate" translate="no">${esc(lastWho)}</span></div>
      <div class="proj-acts">${actsHtml}</div>
    `;
    const chk = row.querySelector('.proj-chk');
    if (chk) {
      chk.onclick = (e) => e.stopPropagation();
      chk.onchange = () => {
        if (!state.selectedRepos) state.selectedRepos = new Set();
        if (chk.checked) state.selectedRepos.add(r.fullName);
        else state.selectedRepos.delete(r.fullName);
        row.classList.toggle('is-selected', chk.checked);
        updateProjBulkBar(filtered);
      };
    }
    row.querySelectorAll('[data-tag-jump]').forEach((pill) => {
      pill.onclick = (e) => {
        e.stopPropagation();
        activateDashFilter(`tag:${pill.dataset.tagJump}`);
      };
    });
    row.querySelectorAll('[data-tag-rm]').forEach((xBtn) => {
      xBtn.onclick = (e) => {
        e.stopPropagation();
        setTagOnProjects([r], xBtn.dataset.tagRm, false);
      };
    });
    if (r.isTrashed) {
      row.querySelector('.proj-title-link').onclick = () => toast('Restaurez ce projet pour l’ouvrir.', 3200);
      const rBtn = row.querySelector('[data-pact="restore"]');
      if (rBtn) rBtn.onclick = (e) => { e.stopPropagation(); restoreProjectsFromTrash([r]); };
      const dBtn = row.querySelector('[data-pact="perm-del"]');
      if (dBtn) dBtn.onclick = (e) => { e.stopPropagation(); openDeleteProjectsModal([r]); };
    } else {
      row.querySelector('.proj-title-link').onclick = () => openProject(r);
      const uBtn = row.querySelector('[data-pact="unarchive"]');
      if (uBtn) uBtn.onclick = (e) => { e.stopPropagation(); unarchiveProjects([r]); };
      const tBtn = row.querySelector('[data-pact="tag"]');
      if (tBtn) tBtn.onclick = (e) => { e.stopPropagation(); openTagPickerPopover(e.currentTarget, [r]); };
      const zBtn = row.querySelector('[data-pact="zip"]');
      if (zBtn) zBtn.onclick = (e) => { e.stopPropagation(); downloadProjectZip(r); };
      const pBtn = row.querySelector('[data-pact="pdf"]');
      if (pBtn) pBtn.onclick = (e) => { e.stopPropagation(); downloadProjectPdf(r); };
      const mBtn = row.querySelector('[data-pact="more"]');
      if (mBtn) mBtn.onclick = (e) => {
        e.stopPropagation();
        const rect = e.currentTarget.getBoundingClientRect();
        showProjRowMenu(rect.right, rect.bottom + 4, r, e.currentTarget);
      };
    }
    return row;
  }

  let projFilterMode = 'all'; // 'all' | 'yours' | 'shared_with_you' | 'archive' | 'trash' | 'uncategorized' | 'tag:<id>'

  function updateTrashBadge() {
    const trashedCount = (state.repos || []).filter((r) => r.isTrashed && r.isOwner).length;
    const archivedCount = (state.repos || []).filter((r) => r.isArchived && !r.isTrashed).length;
    const badge = $('dash-trash-badge');
    if (badge) {
      badge.style.display = trashedCount ? 'inline-flex' : 'none';
      badge.textContent = String(trashedCount);
    }
    const archBadge = $('dash-archive-badge');
    if (archBadge) {
      archBadge.style.display = archivedCount ? 'inline-flex' : 'none';
      archBadge.textContent = String(archivedCount);
    }
    const emptyBtn = $('btn-empty-trash');
    if (emptyBtn) {
      emptyBtn.style.display = (projFilterMode === 'trash' && trashedCount > 0) ? 'inline-flex' : 'none';
    }
    const newBtn = $('btn-new-shared-proj');
    if (newBtn) {
      newBtn.style.display = (projFilterMode === 'trash' || projFilterMode === 'archive') ? 'none' : 'inline-flex';
    }
    const invCard = $('pending-invitations-card');
    if (invCard) {
      if (projFilterMode === 'trash' || projFilterMode === 'archive') invCard.style.display = 'none';
      else if ((state.pendingInvitations || []).length) invCard.style.display = 'flex';
    }
    return trashedCount;
  }

  function getFilteredDashboardRepos() {
    const q = ($('proj-search') ? $('proj-search').value : '').trim().toLowerCase();
    const isTrash = projFilterMode === 'trash';
    const isArchive = projFilterMode === 'archive';
    const isTag = projFilterMode.startsWith('tag:');
    const wantTagId = isTag ? projFilterMode.slice(4) : '';
    return (state.repos || [])
      .filter((r) => !q || (r.displayName || r.repo).toLowerCase().includes(q) || r.repo.toLowerCase().includes(q) || r.owner.toLowerCase().includes(q))
      .filter((r) => {
        if (isTrash) return r.isTrashed && r.isOwner;
        if (r.isTrashed) return false;
        if (isArchive) return r.isArchived; // Visible to BOTH owner and collaborators!
        if (r.isArchived) return false;
        if (projFilterMode === 'yours') return r.isOwner;
        if (projFilterMode === 'shared_with_you') return !r.isOwner;
        if (projFilterMode === 'uncategorized') return getProjectTagIds(r.fullName).length === 0;
        if (isTag) return getProjectTagIds(r.fullName).includes(wantTagId);
        return true;
      })
      .sort((a, b) => projSortDir * String(a.updatedAt || '').localeCompare(String(b.updatedAt || '')));
  }

  function renderProjectsList() {
    const box = $('projects-list');
    const isTrash = projFilterMode === 'trash';
    const isArchive = projFilterMode === 'archive';
    const isEn = typeof window.getUiLang === 'function' && window.getUiLang() === 'en';
    updateTrashBadge();
    renderDashTags();

    box.innerHTML = '';

    const activeRepos = (state.repos || []).filter((r) => !r.isTrashed && !r.isArchived);
    if (!isTrash && !isArchive && !activeRepos.length && !(state.repos || []).some((r) => r.isArchived)) {
      updateProjBulkBar([]);
      box.innerHTML = '<div class="card" style="color:var(--text-2);">Aucun projet pour l’instant. Cliquez sur <strong>+ Nouveau projet</strong> pour créer votre premier projet LaTeX privé (ou importez un <code>.zip</code> Overleaf).</div>';
      return;
    }

    const filtered = getFilteredDashboardRepos();

    if (!filtered.length) {
      updateProjBulkBar([]);
      const empty = document.createElement('div');
      empty.className = 'card';
      empty.style.color = 'var(--text-3)';
      empty.textContent = isTrash
        ? (isEn ? 'Trash is empty.' : 'La corbeille est vide.')
        : (isArchive ? (isEn ? 'No archived projects.' : 'Aucun projet archivé.') : (isEn ? 'No projects in this category.' : 'Aucun projet dans cette catégorie.'));
      box.appendChild(empty);
      return;
    }

    const table = document.createElement('div');
    table.className = 'proj-table';
    const th = document.createElement('div');
    th.className = 'proj-th';
    th.innerHTML = `
      <div><input type="checkbox" id="proj-th-check-all" title="${isEn ? 'Select all' : 'Tout sélectionner'}" /></div>
      <div>${isEn ? 'Title' : 'Titre'}</div>
      <div class="proj-th-owner">${isEn ? 'Owner' : 'Propriétaire'}</div>
      <div class="proj-th-mod proj-th-sort" id="btn-proj-sort-mod">${isEn ? 'Last modified' : 'Dernière modification'} <span>${projSortDir === -1 ? '↓' : '↑'}</span></div>
      <div></div>
    `;
    table.appendChild(th);

    for (const r of filtered) table.appendChild(buildProjectRow(r, filtered));

    box.appendChild(table);

    const thChk = $('proj-th-check-all');
    if (thChk) {
      thChk.onchange = () => {
        if (!state.selectedRepos) state.selectedRepos = new Set();
        const selectable = isTrash ? filtered.filter((r) => r.isOwner) : filtered;
        if (thChk.checked) selectable.forEach((r) => state.selectedRepos.add(r.fullName));
        else selectable.forEach((r) => state.selectedRepos.delete(r.fullName));
        renderProjectsList();
      };
    }
    const sBtn = $('btn-proj-sort-mod');
    if (sBtn) sBtn.onclick = () => { projSortDir = -projSortDir; renderProjectsList(); };
    updateProjBulkBar(filtered);
  }

  if ($('proj-search')) $('proj-search').oninput = renderProjectsList;
  if ($('proj-check-all')) {
    $('proj-check-all').onchange = () => {
      const isTrash = projFilterMode === 'trash';
      const filtered = getFilteredDashboardRepos();
      const selectable = isTrash ? filtered.filter((r) => r.isOwner) : filtered;
      if (!state.selectedRepos) state.selectedRepos = new Set();
      if ($('proj-check-all').checked) selectable.forEach((r) => state.selectedRepos.add(r.fullName));
      else selectable.forEach((r) => state.selectedRepos.delete(r.fullName));
      renderProjectsList();
    };
  }
  if ($('btn-proj-bulk-zip')) {
    $('btn-proj-bulk-zip').onclick = () => {
      const list = getFilteredDashboardRepos().filter((r) => state.selectedRepos && state.selectedRepos.has(r.fullName));
      if (list.length) downloadSelectedProjectsZip(list);
    };
  }
  if ($('btn-proj-bulk-tag')) {
    $('btn-proj-bulk-tag').onclick = (e) => {
      e.stopPropagation();
      const list = getFilteredDashboardRepos().filter((r) => state.selectedRepos && state.selectedRepos.has(r.fullName));
      if (list.length) openTagPickerPopover(e.currentTarget, list);
    };
  }
  if ($('btn-proj-bulk-archive')) {
    $('btn-proj-bulk-archive').onclick = () => {
      const list = getFilteredDashboardRepos().filter((r) => r.isOwner && state.selectedRepos && state.selectedRepos.has(r.fullName));
      if (!list.length) return;
      if (projFilterMode === 'archive') unarchiveProjects(list);
      else archiveProjects(list);
    };
  }
  if ($('btn-proj-bulk-del')) {
    $('btn-proj-bulk-del').onclick = () => {
      const isTrash = projFilterMode === 'trash';
      const list = getFilteredDashboardRepos().filter((r) => r.isOwner && state.selectedRepos && state.selectedRepos.has(r.fullName));
      if (!list.length) return;
      if (isTrash) openDeleteProjectsModal(list);
      else moveProjectsToTrash(list);
    };
  }
  if ($('btn-proj-bulk-restore')) {
    $('btn-proj-bulk-restore').onclick = () => {
      const list = (state.repos || []).filter((r) => r.isOwner && r.isTrashed && state.selectedRepos && state.selectedRepos.has(r.fullName));
      if (list.length) restoreProjectsFromTrash(list);
    };
  }
  if ($('btn-empty-trash')) {
    $('btn-empty-trash').onclick = () => {
      const list = (state.repos || []).filter((r) => r.isOwner && r.isTrashed);
      if (list.length) openDeleteProjectsModal(list, { isEmptyTrash: true });
    };
  }

  function slugifyRepoName(raw) {
    return String(raw || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'projet-latex';
  }

  async function renameWebProject(r) {
    if (!r || !r.isOwner) { toast('Seul le propriétaire peut renommer ce projet.', 3500); return; }
    const curName = r.displayName || r.repo;
    const nextRaw = prompt(`Nouveau nom pour « ${curName} » :`, curName);
    if (!nextRaw || !nextRaw.trim() || nextRaw.trim() === curName) return;
    const newDisplay = nextRaw.trim();
    const newSlug = slugifyRepoName(newDisplay);
    try {
      toast('Renommage du projet...');
      let actualRepo = r.repo;
      const patchProject = (body) => (
        state.useWorkerSession
          ? workerApi(`/api/projects/${encodeURIComponent(r.owner)}/${encodeURIComponent(r.repo)}`, { method: 'PATCH', body })
          : gh(repoApi(r), { method: 'PATCH', body })
      );
      if (newSlug && newSlug !== r.repo) {
        try {
          const res = await patchProject({ name: newSlug, description: `Projet LaTeXNC : ${newDisplay}` });
          if (res.json && res.json.name) actualRepo = res.json.name;
        } catch (_) {
          await patchProject({ description: `Projet LaTeXNC : ${newDisplay}` });
        }
      } else {
        await patchProject({ description: `Projet LaTeXNC : ${newDisplay}` });
      }
      if (state.activeRepo && state.activeRepo.repo === r.repo) {
        state.activeRepo.repo = actualRepo;
        state.activeRepo.displayName = newDisplay;
        $('ed-proj-name').textContent = newDisplay;
      }
      await loadRepos({ force: true });
      toast(`✓ Projet renommé en « ${newDisplay} »`);
    } catch (e) { toast(`Erreur renommage : ${e.message}`, 4500); }
  }

  // Owner-only Archive / Unarchive (visible to BOTH owner and collaborators in the Archive tab!)
  async function archiveProjects(list) {
    const ownedOnly = (list || []).filter((r) => r && r.isOwner && !r.isArchived && !r.isTrashed);
    if (!ownedOnly.length) { toast('Seul le propriétaire peut archiver ce projet.', 3500); return; }
    let moved = 0;
    for (const r of ownedOnly) {
      try {
        const nextTopics = Array.from(new Set([...(r.topics || ['latexnc']).filter((t) => t !== 'latexnc-trash'), 'latexnc', 'latexnc-archive']));
        await ghWithRetry(`${repoApi(r)}/topics`, { method: 'PUT', body: { names: nextTopics } });
        r.topics = nextTopics;
        r.isArchived = true;
        if (state.selectedRepos) state.selectedRepos.delete(r.fullName);
        moved++;
      } catch (e) {
        toast(`Erreur archivage ${r.displayName || r.repo} : ${e.message}`, 4500);
      }
    }
    if (moved) {
      renderProjectsList();
      toast(moved === 1 ? '✓ Projet archivé' : `✓ ${moved} projets archivés`);
    }
  }

  async function unarchiveProjects(list) {
    const ownedOnly = (list || []).filter((r) => r && r.isOwner && r.isArchived);
    if (!ownedOnly.length) { toast('Seul le propriétaire peut désarchiver ce projet.', 3500); return; }
    let restored = 0;
    for (const r of ownedOnly) {
      try {
        const nextTopics = Array.from(new Set([...(r.topics || []).filter((t) => t !== 'latexnc-archive'), 'latexnc']));
        await ghWithRetry(`${repoApi(r)}/topics`, { method: 'PUT', body: { names: nextTopics } });
        r.topics = nextTopics;
        r.isArchived = false;
        if (state.selectedRepos) state.selectedRepos.delete(r.fullName);
        restored++;
      } catch (e) {
        toast(`Erreur désarchivage ${r.displayName || r.repo} : ${e.message}`, 4500);
      }
    }
    if (restored) {
      renderProjectsList();
      toast(restored === 1 ? '✓ Projet désarchivé' : `✓ ${restored} projets désarchivés`);
    }
  }

  // Soft-delete: move project(s) into Trash via repo topic (owner-only, NO GitHub delete_repo authorization needed!)
  async function moveProjectsToTrash(list) {
    const ownedOnly = (list || []).filter((r) => r && r.isOwner && !r.isTrashed);
    if (!ownedOnly.length) { toast('Seul le propriétaire peut supprimer ce projet.', 3500); return; }
    let moved = 0;
    for (const r of ownedOnly) {
      try {
        const nextTopics = Array.from(new Set([...(r.topics || ['latexnc']).filter((t) => t !== 'latexnc-archive'), 'latexnc', 'latexnc-trash']));
        await ghWithRetry(`${repoApi(r)}/topics`, { method: 'PUT', body: { names: nextTopics } });
        r.topics = nextTopics;
        r.isArchived = false;
        r.isTrashed = true;
        if (state.selectedRepos) state.selectedRepos.delete(r.fullName);
        if (state.activeRepo && state.activeRepo.fullName === r.fullName) {
          disconnectRealtime();
          state.activeRepo = null;
          $('tab-btn-editor').style.display = 'none';
        }
        moved++;
      } catch (e) {
        toast(`Erreur corbeille ${r.displayName || r.repo} : ${e.message}`, 4500);
      }
    }
    if (moved) {
      renderProjectsList();
      toast(moved === 1 ? '✓ Projet déplacé dans la corbeille' : `✓ ${moved} projets déplacés dans la corbeille`);
    }
  }

  async function restoreProjectsFromTrash(list) {
    const trashedOnly = (list || []).filter((r) => r && r.isOwner && r.isTrashed);
    if (!trashedOnly.length) return;
    let restored = 0;
    for (const r of trashedOnly) {
      try {
        const nextTopics = Array.from(new Set([...(r.topics || []).filter((t) => t !== 'latexnc-trash'), 'latexnc']));
        await ghWithRetry(`${repoApi(r)}/topics`, { method: 'PUT', body: { names: nextTopics } });
        r.topics = nextTopics;
        r.isTrashed = false;
        if (state.selectedRepos) state.selectedRepos.delete(r.fullName);
        restored++;
      } catch (e) {
        toast(`Erreur restauration ${r.displayName || r.repo} : ${e.message}`, 4500);
      }
    }
    if (restored) {
      renderProjectsList();
      toast(restored === 1 ? '✓ Projet restauré' : `✓ ${restored} projets restaurés`);
    }
  }

  let pendingDelRepos = [];
  function openDeleteProjectsModal(list, { isEmptyTrash = false } = {}) {
    const ownedOnly = (list || []).filter((r) => r && r.isOwner);
    if (!ownedOnly.length) { toast('Seul le propriétaire peut supprimer ce projet.', 3500); return; }
    pendingDelRepos = ownedOnly;
    const isEn = typeof window.getUiLang === 'function' && window.getUiLang() === 'en';
    if ($('del-proj-title')) {
      $('del-proj-title').textContent = isEmptyTrash
        ? (isEn ? 'Empty trash' : 'Vider la corbeille')
        : (isEn ? 'Delete permanently' : 'Supprimer définitivement');
    }
    $('del-proj-body').innerHTML = `
      <div style="margin-bottom:8px;">${isEmptyTrash
        ? (isEn ? `Permanently delete all <strong>${ownedOnly.length} project(s)</strong> in the trash from GitHub?` : `Voulez-vous vider la corbeille et supprimer définitivement ${ownedOnly.length > 1 ? `ces <strong>${ownedOnly.length} projets</strong>` : 'ce projet'} sur GitHub ?`)
        : (isEn ? `Permanently delete ${ownedOnly.length > 1 ? `these <strong>${ownedOnly.length} projects</strong>` : 'this project'} from GitHub?` : `Voulez-vous supprimer définitivement ${ownedOnly.length > 1 ? `ces <strong>${ownedOnly.length} projets</strong>` : 'ce projet'} sur GitHub ?`)
      }</div>
      <div style="background:var(--bg-2);border:1px solid var(--border-1);border-radius:var(--rad-md);padding:8px 10px;max-height:180px;overflow-y:auto;">
        ${ownedOnly.map((r) => `<div style="padding:3px 0;font-weight:600;font-size:13px;">${esc(r.displayName || r.repo)} <span style="font-weight:400;font-size:11px;color:var(--text-3);">(${esc(r.repo)})</span></div>`).join('')}
      </div>
      <div style="margin-top:8px;color:var(--danger);font-size:12px;">${isEn ? 'This action is irreversible: all files and GitHub history will be permanently deleted (GitHub authorization required).' : 'Action irréversible : tous les fichiers et l’historique GitHub seront définitivement supprimés (autorisation GitHub requise).'}</div>
    `;
    $('btn-dp-confirm').style.display = 'inline-flex';
    $('del-proj-modal').classList.add('open');
  }
  $('btn-dp-close').onclick = $('btn-dp-cancel').onclick = () => { $('del-proj-modal').classList.remove('open'); pendingDelRepos = []; };
  $('btn-dp-confirm').onclick = async () => {
    const list = [...pendingDelRepos];
    $('del-proj-modal').classList.remove('open');
    pendingDelRepos = [];
    if (!list.length) return;
    let deleted = 0;
    const permFailed = [];
    for (const r of list) {
      try {
        // Server-side ownership-enforced repository deletion ONLY (NO direct GitHub DELETE fallback!)
        const callerL = state.user ? state.user.login.toLowerCase() : '';
        const ownerL = String(r.owner || '').toLowerCase();
        if (!callerL || ownerL !== callerL) {
          throw new Error('Seul le propriétaire légitime du dépôt peut supprimer ce projet.');
        }
        const delHeaders = { Accept: 'application/json' };
        if (state.csrfToken) delHeaders['X-LaTeXNC-CSRF'] = state.csrfToken;
        if (!state.useWorkerSession && state.token) delHeaders.Authorization = `Bearer ${state.token}`;
        const wRes = await fetch(`/api/projects/${encodeURIComponent(r.owner)}/${encodeURIComponent(r.repo)}`, {
          method: 'DELETE',
          credentials: 'same-origin',
          headers: delHeaders,
        });
        if (!wRes.ok) {
          const wj = await wRes.json().catch(() => ({}));
          throw new Error(wj.message || wj.error || `HTTP ${wRes.status}`);
        }
        deleted++;
        if (state.activeRepo && state.activeRepo.fullName === r.fullName) {
          disconnectRealtime();
          state.activeRepo = null;
          $('tab-btn-editor').style.display = 'none';
        }
      } catch (e) {
        const msg = String(e.message || '');
        if (/403|404|admin|scope|Must have admin|Resource not accessible/i.test(msg)) {
          permFailed.push({ r, msg });
        } else {
          toast(`Erreur suppression ${r.displayName || r.repo} : ${msg}`, 5000);
        }
      }
    }
    if (deleted) {
      const delSet = new Set(list.filter((r) => !permFailed.some((p) => p.r.fullName === r.fullName)).map((r) => r.fullName));
      state.repos = (state.repos || []).filter((r) => !delSet.has(r.fullName));
      if (state.selectedRepos) delSet.forEach((k) => state.selectedRepos.delete(k));
      renderProjectsList();
      toast(`✓ ${deleted} projet(s) supprimé(s)`);
    }
    if (permFailed.length) {
      const elevState = rtRandomHex(16);
      if (oauthClientId) {
        try {
          sessionStorage.setItem('latexnc_oauth_state', elevState);
          sessionStorage.setItem('latexnc_post_oauth_view', 'trash');
        } catch (_) {}
      }
      const oauthUrl = oauthClientId
        ? `https://github.com/login/oauth/authorize?client_id=${encodeURIComponent(oauthClientId)}&redirect_uri=${encodeURIComponent(location.origin + '/')}&scope=repo%20delete_repo%20read:org%20read:user%20workflow&state=${encodeURIComponent(elevState)}`
        : '';
      $('del-proj-body').innerHTML = `
        <div style="font-size:13px;line-height:1.5;">
          GitHub a refusé la suppression définitive (<code>${esc(permFailed[0].msg)}</code>).<br/>
          Deux solutions :
          <ol style="margin:8px 0 10px 18px;padding:0;">
            <li><strong>Suppression définitive GitHub</strong> : cliquez ci-dessous pour accorder la permission <code>delete_repo</code> à votre session GitHub (et vérifiez dans les paramètres de l’organisation que la suppression de dépôts est autorisée).</li>
            <li><strong>Retirer immédiatement de LaTeXNC</strong> : archive le dépôt et le retire de la liste pour tout le monde sans reconnexion.</li>
          </ol>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;">
          ${oauthUrl ? `<a class="btn btn-ol" href="${esc(oauthUrl)}"><svg class="ui-ico" viewBox="0 0 24 24"><path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/></svg> <span>Autoriser la suppression sur GitHub</span></a>` : ''}
          <button class="btn btn-danger" id="btn-dp-archive"><svg class="ui-ico" viewBox="0 0 24 24"><polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/></svg> <span>Retirer &amp; archiver maintenant</span></button>
        </div>
      `;
      $('btn-dp-confirm').style.display = 'none';
      $('del-proj-modal').classList.add('open');
      $('btn-dp-archive').onclick = async () => {
        $('del-proj-modal').classList.remove('open');
        let hidden = 0;
        for (const item of permFailed) {
          try {
            await gh(`${repoApi(item.r)}/topics`, { method: 'PUT', body: { names: [] } });
            if (state.useWorkerSession) {
              await workerApi(`/api/projects/${encodeURIComponent(item.r.owner)}/${encodeURIComponent(item.r.repo)}`, { method: 'PATCH', body: { archived: true } });
            } else {
              await gh(repoApi(item.r), { method: 'PATCH', body: { archived: true } });
            }
            if (state.activeRepo && state.activeRepo.fullName === item.r.fullName) {
              disconnectRealtime(); state.activeRepo = null; $('tab-btn-editor').style.display = 'none';
            }
            hidden++;
          } catch (err) { toast(`Erreur archivage : ${err.message}`, 4500); }
        }
        if (hidden) {
          const hidSet = new Set(permFailed.map((p) => p.r.fullName));
          state.repos = (state.repos || []).filter((r) => !hidSet.has(r.fullName));
          renderProjectsList();
          toast(`✓ ${hidden} projet(s) retiré(s) de LaTeXNC`);
        }
      };
    }
  };
  $('btn-refresh-projects').onclick = () => loadRepos({ force: true });

  // --- Create New Private Project (Owner) ---
  // Hardened GitHub Actions workflow: SHA-pinned actions, minimal permissions, zero shell injection
  function compileWorkflowYml() {
    return `name: Compile LaTeX PDF
on:
  push:
    branches: [ main ]
  workflow_dispatch:

permissions:
  contents: read

jobs:
  build:
    runs-on: ubuntu-latest
    permissions:
      contents: write
    steps:
      - uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683 # v4.2.2
        with:
          persist-credentials: true
      - name: Detect main tex safely
        id: detect
        run: |
          set -euo pipefail
          MAIN=""
          for f in main.tex rapport.tex presentation.tex paper.tex report.tex document.tex; do
            if [ -f "$f" ]; then MAIN="$f"; break; fi
          done
          if [ -z "$MAIN" ]; then
            MAIN=$(grep -rl --include="*.tex" "\\\\documentclass" . | head -n 1 | sed 's|^\\./||')
          fi
          MAIN="\${MAIN:-main.tex}"
          if [[ ! "$MAIN" =~ ^[A-Za-z0-9._/-]+$ ]] || [[ "$MAIN" == *".."* ]]; then
            echo "Invalid main tex filename" >&2
            exit 1
          fi
          echo "file=$MAIN" >> "$GITHUB_OUTPUT"
      - name: Compile PDF
        uses: xu-cheng/latex-action@e08c6f33b70f42d41e188504699e1a05a1b64234 # v3.2.0
        with:
          root_file: \${{ steps.detect.outputs.file }}
          latexmk_use_xelatex: false
          args: -pdf -latexoption="-file-line-error -interaction=nonstopmode -synctex=1"
          continue_on_error: true
      - name: Publish preview PDF to pdf-preview branch
        env:
          MAIN_TEX: \${{ steps.detect.outputs.file }}
        run: |
          set -euo pipefail
          STEM=$(basename -- "$MAIN_TEX" .tex)
          DIR=$(dirname -- "$MAIN_TEX")
          PDF="$DIR/$STEM.pdf"
          SYNCTEX="$DIR/$STEM.synctex.gz"
          LOG="$DIR/$STEM.log"
          if [ ! -f "$PDF" ]; then PDF=$(find . -maxdepth 2 -name "*.pdf" | head -n 1); fi
          if [ ! -f "$SYNCTEX" ]; then SYNCTEX=$(find . -maxdepth 2 -name "*.synctex.gz" | head -n 1); fi
          if [ ! -f "$LOG" ]; then LOG=$(find . -maxdepth 2 -name "*.log" | head -n 1); fi
          if [ -n "$PDF" ] && [ -f "$PDF" ] || [ -n "$LOG" ] && [ -f "$LOG" ]; then
            mkdir -p /tmp/pdfout
            if [ -n "$PDF" ] && [ -f "$PDF" ]; then cp "$PDF" /tmp/pdfout/preview.pdf; fi
            if [ -n "$SYNCTEX" ] && [ -f "$SYNCTEX" ]; then cp "$SYNCTEX" /tmp/pdfout/preview.synctex.gz; fi
            if [ -n "$LOG" ] && [ -f "$LOG" ]; then tail -c 120000 "$LOG" > /tmp/pdfout/preview.log; fi
            git config user.name "LaTeXNC Bot"
            git config user.email "bot@latexnc.local"
            git checkout --orphan pdf-preview
            git rm -rf . || true
            if [ -f /tmp/pdfout/preview.pdf ]; then cp /tmp/pdfout/preview.pdf preview.pdf; git add preview.pdf; fi
            if [ -f /tmp/pdfout/preview.synctex.gz ]; then cp /tmp/pdfout/preview.synctex.gz preview.synctex.gz; git add preview.synctex.gz; fi
            if [ -f /tmp/pdfout/preview.log ]; then cp /tmp/pdfout/preview.log preview.log; git add preview.log; fi
            git commit -m "Update PDF preview & log" || true
            git push -f origin pdf-preview
          fi
`;
  }

  // Pure-JS ZIP Builder (Store method + CRC32) for instant client-side project .zip export
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32Bytes(u8) {
    let c = 0xffffffff;
    for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function buildWebZip(entries) {
    const enc = new TextEncoder();
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    for (const e of entries) {
      const nameB = enc.encode(e.path);
      const dataB = e.bytes instanceof Uint8Array ? e.bytes : enc.encode(String(e.bytes || ''));
      const crc = crc32Bytes(dataB);
      const lh = new Uint8Array(30 + nameB.length);
      const ldv = new DataView(lh.buffer);
      ldv.setUint32(0, 0x04034b50, true);
      ldv.setUint16(4, 20, true);
      ldv.setUint16(6, 0x0800, true); // UTF-8 filename flag
      ldv.setUint16(8, 0, true);      // Store
      ldv.setUint32(14, crc, true);
      ldv.setUint32(18, dataB.length, true);
      ldv.setUint32(22, dataB.length, true);
      ldv.setUint16(26, nameB.length, true);
      lh.set(nameB, 30);
      localParts.push(lh, dataB);

      const ch = new Uint8Array(46 + nameB.length);
      const cdv = new DataView(ch.buffer);
      cdv.setUint32(0, 0x02014b50, true);
      cdv.setUint16(4, 20, true);
      cdv.setUint16(6, 20, true);
      cdv.setUint16(8, 0x0800, true);
      cdv.setUint16(10, 0, true);
      cdv.setUint32(16, crc, true);
      cdv.setUint32(20, dataB.length, true);
      cdv.setUint32(24, dataB.length, true);
      cdv.setUint16(28, nameB.length, true);
      cdv.setUint32(42, offset, true);
      ch.set(nameB, 46);
      centralParts.push(ch);
      offset += lh.length + dataB.length;
    }
    const cdSize = centralParts.reduce((s, p) => s + p.length, 0);
    const eocd = new Uint8Array(22);
    const edv = new DataView(eocd.buffer);
    edv.setUint32(0, 0x06054b50, true);
    edv.setUint16(8, entries.length, true);
    edv.setUint16(10, entries.length, true);
    edv.setUint32(12, cdSize, true);
    edv.setUint32(16, offset, true);
    return new Blob([...localParts, ...centralParts, eocd], { type: 'application/zip' });
  }

  async function fetchBlobsParallel(repoObj, blobs, onProgress = null) {
    const entries = new Array(blobs.length);
    let done = 0;
    let cursor = 0;
    const workers = Array.from({ length: Math.min(4, blobs.length) }, async () => {
      while (cursor < blobs.length) {
        const idx = cursor++;
        const b = blobs[idx];
        let bytes = binBlobCache.get(b.sha);
        if (!bytes) {
          const br = await ghWithRetry(`${repoApi(repoObj)}/git/blobs/${b.sha}`);
          bytes = b64ToBytes(br.json.content || '');
          if (binBlobCache.size > 450) binBlobCache.delete(binBlobCache.keys().next().value);
          binBlobCache.set(b.sha, bytes);
        }
        entries[idx] = { path: b.zipPath || b.path, bytes };
        done++;
        if (typeof onProgress === 'function' && (done === blobs.length || done % 10 === 0)) {
          onProgress(done, blobs.length);
        }
      }
    });
    await Promise.all(workers);
    return entries.filter(Boolean);
  }

  async function downloadSelectedProjectsZip(list) {
    const projects = (list || []).filter(Boolean);
    if (!projects.length) return;
    if (projects.length === 1) return downloadProjectZip(projects[0]);
    toast(`Préparation de l’archive (${projects.length} projets)…`, 5000);
    try {
      const combined = [];
      const usedFolders = new Set();
      for (let i = 0; i < projects.length; i++) {
        const r = projects[i];
        const base = slugifyRepoName(r.displayName || r.repo);
        let folder = base;
        let suffix = 2;
        while (usedFolders.has(folder)) { folder = `${base}-${suffix++}`; }
        usedFolders.add(folder);
        toast(`Préparation de l’archive (${i + 1}/${projects.length})…`, 3500);
        try {
          const refRes = await ghWithRetry(`${repoApi(r)}/git/ref/heads/main`);
          const cRes = await ghWithRetry(`${repoApi(r)}/git/commits/${refRes.json.object.sha}`);
          const tRes = await ghWithRetry(`${repoApi(r)}/git/trees/${cRes.json.tree.sha}?recursive=1`);
          const blobs = (tRes.json.tree || []).filter((x) => x.type === 'blob' && !x.path.startsWith('.github/') && !x.path.endsWith('/.gitkeep') && x.path !== 'README.md' && x.path !== '.latexnc-rt-key.json');
          if (!blobs.length) continue;
          const entries = await fetchBlobsParallel(r, blobs);
          for (const e of entries) {
            combined.push({ path: `${folder}/${e.path}`, bytes: e.bytes });
          }
        } catch (_) {}
      }
      if (!combined.length) { toast('Aucun fichier à télécharger.', 3500); return; }
      const zipBlob = buildWebZip(combined);
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'latexnc-projects.zip';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 6000);
      toast(`✓ « latexnc-projects.zip » téléchargé (${projects.length} projets)`);
    } catch (e) { toast(`Erreur export .zip : ${e.message}`, 4500); }
  }

  async function downloadProjectZip(r) {
    if (!r) return;
    const label = r.displayName || r.repo;
    toast(`Préparation de « ${label}.zip »…`, 4000);
    try {
      const refRes = await ghWithRetry(`${repoApi(r)}/git/ref/heads/main`);
      const cRes = await ghWithRetry(`${repoApi(r)}/git/commits/${refRes.json.object.sha}`);
      const tRes = await ghWithRetry(`${repoApi(r)}/git/trees/${cRes.json.tree.sha}?recursive=1`);
      const blobs = (tRes.json.tree || []).filter((x) => x.type === 'blob' && !x.path.startsWith('.github/') && !x.path.endsWith('/.gitkeep') && x.path !== 'README.md' && x.path !== '.latexnc-rt-key.json');
      if (!blobs.length) { toast('Projet vide.', 3000); return; }
      const entries = await fetchBlobsParallel(r, blobs, (d, tot) => {
        if (tot > 15) toast(`Préparation de « ${label}.zip » (${d}/${tot})…`, 2500);
      });
      const zipBlob = buildWebZip(entries);
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${slugifyRepoName(label)}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 6000);
      toast(`✓ « ${slugifyRepoName(label)}.zip » téléchargé (${entries.length} fichier(s))`);
    } catch (e) { toast(`Erreur export .zip : ${e.message}`, 4500); }
  }

  async function downloadFolderZip(folderPath) {
    if (!state.activeRepo || !folderPath) return;
    const cleanDir = String(folderPath).replace(/^\/+|\/+$/g, '');
    const prefix = `${cleanDir}/`;
    const folderName = cleanDir.split('/').pop() || 'dossier';
    const blobs = (state.files || [])
      .filter((f) => f.path.startsWith(prefix) && !f.path.endsWith('/.gitkeep'))
      .map((f) => ({ ...f, zipPath: f.path.slice(prefix.length) }));
    if (!blobs.length) { toast('Dossier vide.', 3000); return; }
    toast(`Préparation de « ${folderName}.zip »…`, 4000);
    try {
      const entries = await fetchBlobsParallel(state.activeRepo, blobs, (d, tot) => {
        if (tot > 15) toast(`Préparation de « ${folderName}.zip » (${d}/${tot})…`, 2500);
      });
      const zipBlob = buildWebZip(entries);
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${slugifyRepoName(folderName)}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 6000);
      toast(`✓ « ${slugifyRepoName(folderName)}.zip » téléchargé (${entries.length} fichier(s))`);
    } catch (e) { toast(`Erreur téléchargement : ${e.message}`, 4500); }
  }
  if ($('btn-dl-proj-zip')) $('btn-dl-proj-zip').onclick = () => { if (state.activeRepo) downloadProjectZip(state.activeRepo); };

  // Pure-JS ZIP Extractor (supports Store=0 and Deflate=8 via browser DecompressionStream)
  // Hardened ZIP extractor: ZIP bomb limits, streaming byte cap, path traversal & .github/ workflow protection
  const ZIP_LIMITS = {
    maxFiles: 300,
    maxFileBytes: 25 * 1024 * 1024,
    maxTotalBytes: 100 * 1024 * 1024,
    maxRatio: 100,
  };
  function sanitizeArchivePath(raw) {
    const clean = String(raw || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!clean || clean.endsWith('/')) return '';
    if (clean.includes('\0') || /[\x00-\x1f\x7f]/.test(clean)) return '';
    if (/^[A-Za-z]:/.test(clean)) return '';
    const segs = clean.split('/').filter(Boolean);
    if (!segs.length || segs.some((s) => s === '.' || s === '..')) return '';
    const joined = segs.join('/');
    if (/^(__MACOSX|\.git|\.github)\//i.test(joined) || joined === '.latexnc-rt-key.json' || /(^|\/)(wrangler\.(toml|jsonc?)|_headers|_redirects|deploy\.sh|\.gitlab-ci\.yml)$/i.test(joined)) return '';
    return joined;
  }
  async function readStreamWithLimit(stream, maxBytes) {
    const reader = stream.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch (_) {}
        throw new Error(`Archive .zip refusée : fichier trop volumineux (> ${Math.round(maxBytes / (1024 * 1024))} Mo, protection ZIP bomb).`);
      }
      chunks.push(value);
    }
    const out = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.byteLength; }
    return out;
  }
  async function extractWebZip(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    if (bytes.length > ZIP_LIMITS.maxTotalBytes) throw new Error('Archive .zip trop volumineuse (> 100 Mo).');
    const dv = new DataView(arrayBuffer);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Archive .zip invalide');
    let cdOffset = dv.getUint32(eocd + 16, true);
    const totalEntries = dv.getUint16(eocd + 10, true);
    if (totalEntries > ZIP_LIMITS.maxFiles) {
      throw new Error(`Archive .zip refusée : trop de fichiers (${totalEntries} > ${ZIP_LIMITS.maxFiles}).`);
    }
    const dec = new TextDecoder('utf-8');
    const rawFiles = [];
    let totalDecompressed = 0;

    for (let n = 0; n < totalEntries && cdOffset < eocd; n++) {
      if (dv.getUint32(cdOffset, true) !== 0x02014b50) break;
      const method = dv.getUint16(cdOffset + 10, true);
      const compSize = dv.getUint32(cdOffset + 20, true);
      const uncompSize = dv.getUint32(cdOffset + 24, true);
      const nameLen = dv.getUint16(cdOffset + 28, true);
      const extraLen = dv.getUint16(cdOffset + 30, true);
      const cmtLen = dv.getUint16(cdOffset + 32, true);
      const localHdr = dv.getUint32(cdOffset + 42, true);
      const rawName = dec.decode(bytes.slice(cdOffset + 46, cdOffset + 46 + nameLen));
      cdOffset += 46 + nameLen + extraLen + cmtLen;

      const safePath = sanitizeArchivePath(rawName);
      if (!safePath) continue;
      if (uncompSize > ZIP_LIMITS.maxFileBytes) {
        throw new Error(`Fichier « ${safePath} » trop volumineux (> 25 Mo).`);
      }
      if (compSize > 0 && uncompSize / compSize > ZIP_LIMITS.maxRatio && uncompSize > 1024 * 1024) {
        throw new Error(`Archive .zip suspecte refusée (ratio de compression anormal sur « ${safePath} »).`);
      }
      if (localHdr + 30 > bytes.length || dv.getUint32(localHdr, true) !== 0x04034b50) continue;
      const lNameLen = dv.getUint16(localHdr + 26, true);
      const lExtraLen = dv.getUint16(localHdr + 28, true);
      const dataStart = localHdr + 30 + lNameLen + lExtraLen;
      if (dataStart + compSize > bytes.length) continue;
      const compBytes = bytes.slice(dataStart, dataStart + compSize);

      let outBytes = null;
      const remainingBudget = Math.min(ZIP_LIMITS.maxFileBytes, ZIP_LIMITS.maxTotalBytes - totalDecompressed);
      if (remainingBudget <= 0) throw new Error('Archive .zip refusée : taille totale décompressée > 100 Mo.');
      if (method === 0) {
        if (compBytes.length > remainingBudget) throw new Error('Archive .zip refusée : limite de taille dépassée.');
        outBytes = compBytes;
      } else if (method === 8 && typeof DecompressionStream !== 'undefined') {
        const ds = new DecompressionStream('deflate-raw');
        outBytes = await readStreamWithLimit(new Blob([compBytes]).stream().pipeThrough(ds), remainingBudget);
      }
      if (outBytes) {
        if (compSize > 0 && outBytes.length / compSize > ZIP_LIMITS.maxRatio && outBytes.length > 1024 * 1024) {
          throw new Error('Archive .zip refusée : compression anormale (ZIP bomb).');
        }
        totalDecompressed += outBytes.length;
        rawFiles.push({ path: safePath, bytes: outBytes });
      }
    }

    if (rawFiles.length > 1) {
      const firstSegs = rawFiles.map((f) => f.path.split('/')[0]);
      const allHaveSub = rawFiles.every((f) => f.path.includes('/'));
      if (allHaveSub && firstSegs.every((s) => s === firstSegs[0])) {
        const prefixLen = firstSegs[0].length + 1;
        rawFiles.forEach((f) => { f.path = sanitizeArchivePath(f.path.slice(prefixLen)); });
      }
    }
    return rawFiles.filter((f) => f.path);
  }

  function bytesToBase64(u8) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < u8.length; i += chunk) {
      bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function getTemplateContent(kind, title) {
    const author = (state.user && (state.user.name || state.user.login)) || 'Auteur';
    if (kind === 'ulb_bib') {
      return [
        '@article{Matos2004,',
        '  author  = {Matos, R. S. and Laursen, T. A. and Vargas, J. V. C. and Bejan, A.},',
        '  title   = {Three-dimensional Optimization of Staggered Finned Circular and Elliptic Tubes in Forced Convection},',
        '  journal = {International Journal of Thermal Sciences},',
        '  year    = {2004},',
        '  volume  = {43},',
        '  number  = {5},',
        '  pages   = {477--487},',
        '  doi     = {10.1016/j.ijthermalsci.2003.10.003}',
        '}',
        '',
      ].join('\n');
    }
    if (kind === 'ulb') {
      return [
        '\\documentclass[12pt,a4paper]{ULBreport}',
        '\\usepackage[utf8]{inputenc}',
        '\\graphicspath{ {./Pictures/} }',
        '\\sceau{Pictures/sceauULB.jpg}',
        '',
        '\\usepackage{multirow}',
        '\\usepackage{verbatim}',
        '\\usepackage{array}',
        '\\usepackage{booktabs}',
        '\\usepackage{longtable}',
        '\\usepackage{subcaption}',
        '\\usepackage{siunitx}',
        '\\usepackage{float}',
        '\\usepackage{tcolorbox}',
        '',
        '\\definecolor{myblue}{RGB}{216,230,250}',
        '\\definecolor{mygreen}{RGB}{213,232,212}',
        '',
        '\\newcommand{\\dd}[1]{\\mathrm{d}#1}',
        '\\newcommand{\\avec}[0]{\\hspace{0.2cm}\\text{avec :}\\hspace{0.2cm}}',
        '\\newcommand{\\ou}[0]{\\hspace{0.2cm}\\text{d\'o\\`u : }\\hspace{0.2cm}}',
        '\\newcommand{\\et}[0]{\\hspace{0.2cm}\\text{et}\\hspace{0.2cm}}',
        '\\newcommand{\\mtxt}[1]{\\hspace{0.2cm}\\text{#1}}',
        '',
        '\\newcommand{\\insererImage}[4][width=0.7\\textwidth]{%',
        '    \\begin{figure}[H]',
        '        \\centering',
        '        \\includegraphics[#1]{#2}',
        '        \\caption{#3}',
        '        \\label{#4}',
        '    \\end{figure}%',
        '}',
        '',
        '\\begin{document}',
        '',
        '\\titleULB{',
        `    title={${title}},`,
        '    studies={IRCI - BA2},',
        '    course={CODE-H-XXX},',
        `    author={\\textit{Auteurs :} \\\\ ${author}},`,
        '    date={\\textbf{Année Académique :} \\\\ 2025 - 2026},',
        '    teacher={\\textit{Superviseur :} \\\\ Nom Prénom},',
        '    logo={Pictures/logo-polytech.jpg},',
        '    manyAuthor',
        '}',
        '',
        '\\section{Introduction}',
        'Exemple de citation bibliographique~\\cite{Matos2004}.',
        '',
        '\\bibliographystyle{plain}',
        '\\bibliography{references}',
        '',
        '\\end{document}',
        '',
      ].join('\n');
    }
    return [
      '\\documentclass[10pt]{beamer}',
      '',
      '\\usepackage[utf8]{inputenc}',
      '\\usepackage[T1]{fontenc}',
      '\\usepackage[french]{babel}',
      '\\usepackage{mathptmx}',
      '\\usepackage{amsmath,amssymb}',
      '\\usepackage{graphicx}',
      '\\usepackage{booktabs}',
      '\\usepackage{array}',
      '\\usepackage{xcolor}',
      '',
      '% Thème scientifique classique ULB (Warsaw + serif)',
      '\\usetheme{Warsaw}',
      '\\usefonttheme{serif}',
      '\\setbeamertemplate{navigation symbols}{}',
      '',
      '% Pied de page propre Warsaw + numérotation',
      '\\defbeamertemplate*{footline}{warsaw numbered}',
      '{%',
      '  \\leavevmode%',
      '  \\hbox{%',
      '  \\begin{beamercolorbox}[wd=.42\\paperwidth,ht=2.25ex,dp=1ex,right]{author in head/foot}%',
      '    \\usebeamerfont{author in head/foot}\\insertshortauthor\\hspace*{2ex}',
      '  \\end{beamercolorbox}%',
      '  \\begin{beamercolorbox}[wd=.48\\paperwidth,ht=2.25ex,dp=1ex,left]{title in head/foot}%',
      '    \\usebeamerfont{title in head/foot}\\hspace*{2ex}\\insertshorttitle',
      '  \\end{beamercolorbox}%',
      '  \\begin{beamercolorbox}[wd=.10\\paperwidth,ht=2.25ex,dp=1ex,right]{title in head/foot}%',
      '    \\usebeamerfont{title in head/foot}\\insertframenumber/\\inserttotalframenumber\\hspace*{1.5ex}',
      '  \\end{beamercolorbox}}%',
      '  \\vskip0pt%',
      '}',
      '\\setbeamertemplate{footline}[warsaw numbered]',
      '',
      '\\definecolor{ulbblue}{RGB}{30,50,150}',
      '\\definecolor{okgreen}{RGB}{20,115,40}',
      '\\definecolor{warnred}{RGB}{185,30,30}',
      '',
      `\\title[CODE-H-XXX --- Projet]{${title}\\\\Sous-titre \\'eventuel}`,
      `\\author[${author}]{${author}}`,
      '\\institute[ULB --- Polytech]{CODE-H-XXX --- Intitul\\\'e du cours\\\\\\\'Ecole Polytechnique de Bruxelles --- ULB}',
      '\\date{\\today}',
      '',
      '\\begin{document}',
      '',
      '\\begin{frame}',
      '  \\titlepage',
      '\\end{frame}',
      '',
      '\\section{Mod\\`ele \\& m\\\'ethode}',
      '\\begin{frame}{Probl\\\'ematique et mod\\`ele}',
      '  \\begin{columns}[c]',
      '    \\begin{column}{0.48\\textwidth}',
      '      \\begin{block}{Hypoth\\`eses principales}',
      '        \\begin{itemize}\\small',
      '          \\item Premier point cl\\\'e du mod\\`ele',
      '          \\item Conditions aux limites / contraintes',
      '          \\item Param\\`etres de simulation',
      '        \\end{itemize}',
      '      \\end{block}',
      '    \\end{column}',
      '    \\begin{column}{0.48\\textwidth}',
      '      \\begin{block}{Formulation math\\\'ematique}',
      '        \\setlength{\\abovedisplayskip}{3pt}\\setlength{\\belowdisplayskip}{5pt}',
      '        \\[',
      '          -\\Delta u = f(x,y) \\quad \\text{sur } \\Omega',
      '        \\]',
      '        {\\footnotesize Ajoutez ici vos \\\'equations ou figures (\\texttt{figures/...}).}',
      '      \\end{block}',
      '    \\end{column}',
      '  \\end{columns}',
      '\\end{frame}',
      '',
      '\\section{R\\\'esultats}',
      '\\begin{frame}{R\\\'esultats principaux}',
      '  \\begin{center}',
      '    \\begin{tabular}{@{}lcc@{}}',
      '      \\toprule',
      '      \\textbf{M\\\'ethode} & \\textbf{Pr\\\'ecision} & \\textbf{Temps CPU} \\\\',
      '      \\midrule',
      '      Approche A & $98{,}2\\,\\%$ & $2{,}0\\text{ s}$ \\\\',
      '      Approche B & $99{,}4\\,\\%$ & $1{,}4\\text{ s}$ \\\\',
      '      \\bottomrule',
      '    \\end{tabular}',
      '  \\end{center}',
      '\\end{frame}',
      '',
      '\\end{document}',
      '',
    ].join('\n');
  }

  let npMode = 'import';
  let npImportedFiles = []; // [{ path, b64 }]
  function updateNpImportSummary() {
    const bar = $('np-import-summary');
    if (!npImportedFiles.length) { bar.style.display = 'none'; return; }
    bar.style.display = 'flex';
    const texCnt = npImportedFiles.filter((f) => f.path.toLowerCase().endsWith('.tex')).length;
    $('np-import-info').textContent = `✓ ${npImportedFiles.length} fichier(s) prêts (${texCnt} .tex)`;
  }

  function escapeLatexText(str) {
    return String(str || '')
      .replace(/\\/g, '\\textbackslash{}')
      .replace(/([&%$#_{}])/g, '\\$1')
      .replace(/~/g, '\\textasciitilde{}')
      .replace(/\^/g, '\\textasciicircum{}')
      .replace(/\u00A0/g, '~')
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/\u2013/g, '--')
      .replace(/\u2014/g, '---')
      .replace(/\u2026/g, '\\ldots{}');
  }

  function ommlNodeToLatex(node) {
    if (!node) return '';
    if (node.nodeType === 3) return node.nodeValue || '';
    const ln = node.localName || '';
    const kids = Array.from(node.childNodes || []);
    const childByName = (name) => kids.find((k) => k.localName === name);
    const joinKids = (arr = kids) => arr.map(ommlNodeToLatex).join('');
    if (ln === 't') return node.textContent || '';
    if (ln === 'f') {
      return `\\frac{${ommlNodeToLatex(childByName('num'))}}{${ommlNodeToLatex(childByName('den'))}}`;
    }
    if (ln === 'sSup') {
      return `{${ommlNodeToLatex(childByName('e'))}}^{${ommlNodeToLatex(childByName('sup'))}}`;
    }
    if (ln === 'sSub') {
      return `{${ommlNodeToLatex(childByName('e'))}}_{${ommlNodeToLatex(childByName('sub'))}}`;
    }
    if (ln === 'sSubSup') {
      return `{${ommlNodeToLatex(childByName('e'))}}_{${ommlNodeToLatex(childByName('sub'))}}^{${ommlNodeToLatex(childByName('sup'))}}`;
    }
    if (ln === 'rad') {
      const deg = ommlNodeToLatex(childByName('deg')).trim();
      const inner = ommlNodeToLatex(childByName('e'));
      return deg ? `\\sqrt[${deg}]{${inner}}` : `\\sqrt{${inner}}`;
    }
    if (ln === 'd') {
      const dPr = childByName('dPr');
      const beg = (dPr && Array.from(dPr.childNodes).find((k) => k.localName === 'begChr')?.getAttribute('m:val')) || '(';
      const end = (dPr && Array.from(dPr.childNodes).find((k) => k.localName === 'endChr')?.getAttribute('m:val')) || ')';
      const inner = kids.filter((k) => k.localName === 'e').map(ommlNodeToLatex).join(', ');
      return `\\left${beg}${inner}\\right${end}`;
    }
    if (ln === 'nary') {
      const pr = childByName('naryPr');
      const ch = (pr && Array.from(pr.childNodes).find((k) => k.localName === 'chr')?.getAttribute('m:val')) || '∫';
      const symMap = { '∑': '\\sum', '∏': '\\prod', '∫': '\\int', '∬': '\\iint', '∮': '\\oint' };
      const sym = symMap[ch] || '\\int';
      const sub = ommlNodeToLatex(childByName('sub')).trim();
      const sup = ommlNodeToLatex(childByName('sup')).trim();
      const e = ommlNodeToLatex(childByName('e'));
      return `${sym}${sub ? `_{${sub}}` : ''}${sup ? `^{${sup}}` : ''} ${e}`;
    }
    if (ln === 'rPr' || ln === 'ctrlPr' || ln === 'fPr' || ln === 'radPr' || ln === 'dPr' || ln === 'naryPr') return '';
    return joinKids();
  }

  async function convertDocxToLatexProject(arrayBuffer, fileName) {
    const entries = await extractWebZip(arrayBuffer);
    const byPath = new Map(entries.map((e) => [e.path.toLowerCase(), e]));
    const docEntry = byPath.get('word/document.xml');
    if (!docEntry) throw new Error('Fichier .docx invalide (word/document.xml introuvable).');

    const dec = new TextDecoder('utf-8');
    const parser = new DOMParser();
    const docXml = parser.parseFromString(dec.decode(docEntry.bytes), 'application/xml');
    if (docXml.querySelector('parsererror')) throw new Error('Impossible de lire le XML du fichier Word.');

    // Parse relationships (images + hyperlinks)
    const rels = new Map();
    const relsEntry = byPath.get('word/_rels/document.xml.rels');
    if (relsEntry) {
      const rXml = parser.parseFromString(dec.decode(relsEntry.bytes), 'application/xml');
      for (const el of Array.from(rXml.getElementsByTagName('*'))) {
        if (el.localName === 'Relationship') {
          const id = el.getAttribute('Id');
          const target = el.getAttribute('Target') || '';
          const type = el.getAttribute('Type') || '';
          if (id) rels.set(id, { target, type });
        }
      }
    }

    // Parse numbering.xml to distinguish bullet vs numbered lists
    const abstractFmt = new Map();
    const numToAbstract = new Map();
    const numEntry = byPath.get('word/numbering.xml');
    if (numEntry) {
      const nXml = parser.parseFromString(dec.decode(numEntry.bytes), 'application/xml');
      for (const el of Array.from(nXml.getElementsByTagName('*'))) {
        if (el.localName === 'abstractNum') {
          const aid = el.getAttribute('w:abstractNumId') || el.getAttribute('abstractNumId');
          const fmtEl = Array.from(el.getElementsByTagName('*')).find((x) => x.localName === 'numFmt');
          const fmt = fmtEl ? (fmtEl.getAttribute('w:val') || fmtEl.getAttribute('val') || '') : '';
          if (aid) abstractFmt.set(aid, fmt);
        } else if (el.localName === 'num') {
          const nid = el.getAttribute('w:numId') || el.getAttribute('numId');
          const refEl = Array.from(el.getElementsByTagName('*')).find((x) => x.localName === 'abstractNumId');
          const aid = refEl ? (refEl.getAttribute('w:val') || refEl.getAttribute('val') || '') : '';
          if (nid && aid) numToAbstract.set(nid, aid);
        }
      }
    }

    // Collect embedded images from word/media/*
    const outFiles = [];
    const mediaMap = new Map(); // relTarget -> Pictures/filename
    for (const e of entries) {
      if (/^word\/media\/.+\.(png|jpe?g|gif|webp|pdf)$/i.test(e.path)) {
        const base = e.path.split('/').pop().replace(/[^a-zA-Z0-9._-]/g, '_');
        const dst = `Pictures/${base}`;
        mediaMap.set(e.path.toLowerCase().replace(/^word\//, ''), dst);
        outFiles.push({ path: dst, b64: bytesToBase64(e.bytes) });
      }
    }

    const getAttr = (el, name) => el.getAttribute(`w:${name}`) || el.getAttribute(name) || '';
    const hasProp = (pr, local) => {
      if (!pr) return false;
      const node = Array.from(pr.childNodes).find((c) => c.localName === local);
      if (!node) return false;
      const val = getAttr(node, 'val');
      return val !== '0' && val !== 'false' && val !== 'none';
    };

    const renderRun = (rNode) => {
      const kids = Array.from(rNode.childNodes || []);
      const rPr = kids.find((k) => k.localName === 'rPr');
      const parts = [];
      for (const k of kids) {
        const ln = k.localName;
        if (ln === 't') parts.push(escapeLatexText(k.textContent || ''));
        else if (ln === 'tab') parts.push('\\quad ');
        else if (ln === 'br') parts.push('\\\\\n');
        else if (ln === 'drawing' || ln === 'pict') {
          const blip = Array.from(k.getElementsByTagName('*')).find((x) => x.localName === 'blip' || x.localName === 'imagedata');
          const rid = blip ? (blip.getAttribute('r:embed') || blip.getAttribute('r:id') || blip.getAttribute('embed') || '') : '';
          const rel = rid ? rels.get(rid) : null;
          if (rel && rel.target) {
            const picPath = mediaMap.get(rel.target.toLowerCase().replace(/^\.\//, ''));
            if (picPath) {
              parts.push(`\n\\begin{figure}[H]\n  \\centering\n  \\includegraphics[width=0.78\\textwidth]{${picPath}}\n\\end{figure}\n`);
            }
          }
        }
      }
      let txt = parts.join('');
      if (!txt || txt.includes('\\begin{figure}')) return txt;
      if (!txt.trim()) return txt;
      const lead = txt.match(/^\s*/)[0];
      const trail = txt.match(/\s*$/)[0];
      let core = txt.trim();
      const vaNode = rPr && Array.from(rPr.childNodes).find((c) => c.localName === 'vertAlign');
      const va = vaNode ? getAttr(vaNode, 'val') : '';
      if (va === 'superscript') core = `\\textsuperscript{${core}}`;
      else if (va === 'subscript') core = `\\textsubscript{${core}}`;
      if (hasProp(rPr, 'u')) core = `\\underline{${core}}`;
      if (hasProp(rPr, 'i')) core = `\\textit{${core}}`;
      if (hasProp(rPr, 'b')) core = `\\textbf{${core}}`;
      return lead + core + trail;
    };

    const renderInlineChildren = (parent) => {
      const parts = [];
      for (const k of Array.from(parent.childNodes || [])) {
        const ln = k.localName;
        if (ln === 'r') parts.push(renderRun(k));
        else if (ln === 'hyperlink') {
          const rid = k.getAttribute('r:id') || k.getAttribute('id') || '';
          const rel = rid ? rels.get(rid) : null;
          const inner = renderInlineChildren(k).trim();
          if (rel && /^https?:\/\//i.test(rel.target) && inner) {
            parts.push(`\\href{${rel.target.replace(/([%#])/g, '\\$1')}}{${inner}}`);
          } else {
            parts.push(inner);
          }
        } else if (ln === 'oMathPara') {
          const mTxt = ommlNodeToLatex(k).trim();
          if (mTxt) parts.push(`\n\\[\n  ${mTxt}\n\\]\n`);
        } else if (ln === 'oMath') {
          const mTxt = ommlNodeToLatex(k).trim();
          if (mTxt) parts.push(`$${mTxt}$`);
        } else if (ln === 'ins' || ln === 'smartTag' || ln === 'sdt') {
          parts.push(renderInlineChildren(k));
        }
      }
      return parts.join('');
    };

    const body = Array.from(docXml.getElementsByTagName('*')).find((x) => x.localName === 'body');
    if (!body) throw new Error('Corps du document Word introuvable.');

    const docBlocks = [];
    let detectedTitle = '';
    let activeListEnv = null;
    const closeList = () => {
      if (activeListEnv) {
        docBlocks.push(`\\end{${activeListEnv}}`);
        activeListEnv = null;
      }
    };

    for (const child of Array.from(body.childNodes || [])) {
      const ln = child.localName;
      if (ln === 'p') {
        const pPr = Array.from(child.childNodes).find((c) => c.localName === 'pPr');
        const pStyleEl = pPr && Array.from(pPr.childNodes).find((c) => c.localName === 'pStyle');
        const styleVal = (pStyleEl ? getAttr(pStyleEl, 'val') : '').toLowerCase();
        const numPr = pPr && Array.from(pPr.childNodes).find((c) => c.localName === 'numPr');
        const content = renderInlineChildren(child).trim();
        if (!content) continue;

        if (styleVal === 'title' || styleVal === 'titre') {
          closeList();
          if (!detectedTitle) detectedTitle = content;
          else docBlocks.push(`\\section*{${content}}`);
          continue;
        }
        const hMatch = styleVal.match(/^(?:heading|titre)\s*([1-4])$/);
        if (hMatch) {
          closeList();
          const lvl = Number(hMatch[1]);
          const cmd = lvl === 1 ? 'section' : lvl === 2 ? 'subsection' : lvl === 3 ? 'subsubsection' : 'paragraph';
          docBlocks.push(`\\${cmd}{${content}}`);
          continue;
        }
        if (numPr) {
          const numIdEl = Array.from(numPr.childNodes).find((c) => c.localName === 'numId');
          const nid = numIdEl ? getAttr(numIdEl, 'val') : '';
          const aid = numToAbstract.get(nid);
          const fmt = (aid ? abstractFmt.get(aid) : '') || '';
          const env = /decimal|letter|roman/i.test(fmt) ? 'enumerate' : 'itemize';
          if (activeListEnv && activeListEnv !== env) closeList();
          if (!activeListEnv) {
            activeListEnv = env;
            docBlocks.push(`\\begin{${env}}`);
          }
          docBlocks.push(`  \\item ${content}`);
          continue;
        }
        closeList();
        docBlocks.push(content);
      } else if (ln === 'tbl') {
        closeList();
        const trs = Array.from(child.childNodes).filter((c) => c.localName === 'tr');
        if (!trs.length) continue;
        const rows = trs.map((tr) =>
          Array.from(tr.childNodes)
            .filter((c) => c.localName === 'tc')
            .map((tc) =>
              Array.from(tc.childNodes)
                .filter((p) => p.localName === 'p')
                .map((p) => renderInlineChildren(p).trim())
                .filter(Boolean)
                .join(' ')
            )
        );
        const cols = Math.max(1, ...rows.map((r) => r.length));
        const align = 'l' + 'c'.repeat(Math.max(0, cols - 1));
        const fmtRow = (r) => Array.from({ length: cols }, (_, i) => r[i] || '').join(' & ') + ' \\\\';
        const tblLines = [
          '\\begin{table}[H]',
          '  \\centering',
          `  \\begin{tabular}{${align}}`,
          '    \\toprule',
          `    ${fmtRow(rows[0])}`,
          ...(rows.length > 1 ? ['    \\midrule', ...rows.slice(1).map((r) => `    ${fmtRow(r)}`)] : []),
          '    \\bottomrule',
          '  \\end{tabular}',
          '\\end{table}',
        ];
        docBlocks.push(tblLines.join('\n'));
      }
    }
    closeList();

    const baseTitle = detectedTitle || escapeLatexText(fileName.replace(/\.docx$/i, ''));
    const author = escapeLatexText((state.user && (state.user.name || state.user.login)) || '');
    const tex = [
      '\\documentclass[11pt,a4paper]{article}',
      '\\usepackage[utf8]{inputenc}',
      '\\usepackage[T1]{fontenc}',
      '\\usepackage[french]{babel}',
      '\\usepackage[margin=2.5cm]{geometry}',
      '\\usepackage{amsmath,amssymb}',
      '\\usepackage{graphicx}',
      '\\usepackage{booktabs}',
      '\\usepackage{float}',
      '\\usepackage[hidelinks]{hyperref}',
      '',
      `\\title{${baseTitle}}`,
      ...(author ? [`\\author{${author}}`] : []),
      '\\date{\\today}',
      '',
      '\\begin{document}',
      '\\maketitle',
      '',
      docBlocks.join('\n\n'),
      '',
      '\\end{document}',
      '',
    ].join('\n');

    outFiles.unshift({ path: 'main.tex', b64: utf8ToB64(tex) });
    return outFiles;
  }

  async function ingestNewProjectFiles(fileOrEntries, isDataTransferItems = false) {
    const collected = [];
    const handleSingleFile = async (file, relPath) => {
      const low = file.name.toLowerCase();
      if (low.endsWith('.doc')) {
        toast('Format .doc ancien non supporté : enregistrez-le en .docx dans Word puis glissez-le ici.', 5500);
        return;
      }
      if (low.endsWith('.docx')) {
        toast(`Conversion de « ${file.name} » en LaTeX…`);
        const ab = await file.arrayBuffer();
        const converted = await convertDocxToLatexProject(ab, file.name);
        converted.forEach((f) => collected.push(f));
        if (!$('np-name').value.trim()) $('np-name').value = file.name.replace(/\.docx$/i, '');
        toast(`✓ Word converti en LaTeX (${converted.length} fichier(s))`);
        return;
      }
      if (low.endsWith('.zip')) {
        const ab = await file.arrayBuffer();
        const zf = await extractWebZip(ab);
        zf.forEach((z) => collected.push({ path: z.path, b64: bytesToBase64(z.bytes) }));
        if (!$('np-name').value.trim()) $('np-name').value = file.name.replace(/\.zip$/i, '');
        return;
      }
      const safeRel = sanitizeUploadRelPath(relPath);
      if (!safeRel) return;
      const ab = await file.arrayBuffer();
      collected.push({ path: safeRel, b64: bytesToBase64(new Uint8Array(ab)) });
      if (!$('np-name').value.trim()) $('np-name').value = safeRel.split('/')[0].replace(/\.[^.]+$/, '');
    };

    if (isDataTransferItems) {
      const items = await collectDroppedFiles(fileOrEntries, '');
      for (const it of items) {
        await handleSingleFile(it.file, it.destPath);
      }
    } else {
      const list = Array.from(fileOrEntries || []);
      for (const file of list) {
        await handleSingleFile(file, file.webkitRelativePath || file.name);
      }
    }
    npImportedFiles = npImportedFiles.concat(collected);
    updateNpImportSummary();
  }

  document.querySelectorAll('#np-tabs [data-nptab]').forEach((b) => {
    b.onclick = () => {
      npMode = b.dataset.nptab;
      document.querySelectorAll('#np-tabs [data-nptab]').forEach((x) => x.classList.toggle('active', x === b));
      $('np-panel-import').style.display = npMode === 'import' ? 'flex' : 'none';
      $('np-panel-paste').style.display = npMode === 'paste' ? 'flex' : 'none';
      $('np-panel-template').style.display = npMode === 'template' ? 'flex' : 'none';
    };
  });
  $('np-dropzone').onclick = () => $('np-file-input').click();
  $('np-file-input').onchange = async (e) => {
    try { await ingestNewProjectFiles(e.target.files, false); } catch (err) { toast(`Erreur lecture : ${err.message}`, 4500); }
    e.target.value = '';
  };
  $('np-dropzone').ondragover = (e) => { e.preventDefault(); $('np-dropzone').style.borderColor = 'var(--ol-green)'; };
  $('np-dropzone').ondragleave = () => { $('np-dropzone').style.borderColor = 'var(--border-2)'; };
  $('np-dropzone').ondrop = async (e) => {
    e.preventDefault(); $('np-dropzone').style.borderColor = 'var(--border-2)';
    try {
      if (e.dataTransfer.items && e.dataTransfer.items.length) await ingestNewProjectFiles(e.dataTransfer.items, true);
      else if (e.dataTransfer.files) await ingestNewProjectFiles(e.dataTransfer.files, false);
    } catch (err) { toast(`Erreur import : ${err.message}`, 4500); }
  };
  $('btn-np-clear-import').onclick = () => { npImportedFiles = []; updateNpImportSummary(); };

  function buildGroupedInvitationsInto(container, invs) {
    const isEn = typeof uiLang !== 'undefined' && uiLang === 'en';
    container.innerHTML = '';
    if (!invs.length) return;
    const byInviter = new Map();
    for (const inv of invs) {
      const repo = inv.repository || {};
      const inviter = (inv.inviter && inv.inviter.login) || (repo.owner && repo.owner.login) || 'GitHub';
      const avatar = (inv.inviter && inv.inviter.avatar_url) || '';
      const key = inviter.toLowerCase();
      if (!byInviter.has(key)) byInviter.set(key, { inviter, avatar, items: [] });
      byInviter.get(key).items.push(inv);
    }

    for (const grp of byInviter.values()) {
      const box = document.createElement('div');
      box.className = 'card';
      box.style.background = 'var(--bg-1)';
      box.style.padding = '10px 12px';

      const rowsHtml = grp.items.map((inv) => {
        const repo = inv.repository || {};
        const desc = String(repo.description || '');
        const m = desc.match(/^Projet LaTeXNC\s*:\s*(.+)$/i);
        const dispName = m ? m[1].trim() : (repo.name || 'Projet');
        return `
          <label class="row-item" style="padding:7px 10px;cursor:pointer;">
            <span style="display:inline-flex;align-items:center;gap:8px;min-width:0;">
              <input type="checkbox" class="inv-accept-chk" data-inv-id="${inv.id}" checked />
              <strong class="notranslate" translate="no" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(dispName)}</strong>
            </span>
          </label>
        `;
      }).join('');

      const safeGrpAvatar = safeAvatarUrl(grp.avatar, grp.inviter);
      box.innerHTML = `
        <div style="display:flex;align-items:center;gap:10px;justify-content:space-between;flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:8px;">
            ${safeGrpAvatar ? `<img class="avatar" src="${esc(safeGrpAvatar)}" alt="" />` : ''}
            <div>
              <strong class="notranslate" translate="no">@${esc(grp.inviter)}</strong>
              <div style="font-size:11.5px;color:var(--text-2);">${isEn ? `invited you to ${grp.items.length} project(s) — uncheck any you wish to decline` : `vous invite sur ${grp.items.length} projet(s) — décochez ceux que vous ne voulez pas rejoindre`}</div>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <button type="button" class="btn btn-danger" data-grp-act="decline-all" style="height:28px;padding:0 10px;">✕ ${isEn ? 'Decline all' : 'Tout refuser'}</button>
            <button type="button" class="btn btn-ol" data-grp-act="apply" style="height:28px;padding:0 12px;">✓ ${isEn ? 'Confirm selection' : 'Valider mon choix'}</button>
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;margin-top:4px;">${rowsHtml}</div>
      `;

      const btnApply = box.querySelector('[data-grp-act="apply"]');
      const btnDeclineAll = box.querySelector('[data-grp-act="decline-all"]');

      const runInvAction = async (acceptIds, declineIds) => {
        btnApply.disabled = true; btnDeclineAll.disabled = true;
        let acc = 0, dec = 0;
        for (const id of acceptIds) {
          try {
            if (state.useWorkerSession) await workerApi(`/api/projects/invitations/${id}`, { method: 'PATCH' });
            else await gh(`/user/repository_invitations/${id}`, { method: 'PATCH', okStatuses: [204, 404] });
            acc++;
          } catch (e) { toast(`Erreur acceptation : ${e.message}`, 4000); }
        }
        for (const id of declineIds) {
          try {
            if (state.useWorkerSession) await workerApi(`/api/projects/invitations/${id}`, { method: 'DELETE' });
            else await gh(`/user/repository_invitations/${id}`, { method: 'DELETE', okStatuses: [204, 404] });
            dec++;
          } catch (e) { toast(`Erreur refus : ${e.message}`, 4000); }
        }
        if (acc && dec) toast(isEn ? `✓ ${acc} accepted, ${dec} declined` : `✓ ${acc} acceptée(s), ${dec} refusée(s)`);
        else if (acc) toast(isEn ? `✓ ${acc} invitation(s) accepted` : `✓ ${acc} invitation(s) acceptée(s)`);
        else if (dec) toast(isEn ? `${dec} invitation(s) declined` : `${dec} invitation(s) refusée(s)`);
        await loadRepos({ force: true });
      };

      btnApply.onclick = () => {
        const chks = Array.from(box.querySelectorAll('.inv-accept-chk'));
        const acceptIds = chks.filter((c) => c.checked).map((c) => c.dataset.invId);
        const declineIds = chks.filter((c) => !c.checked).map((c) => c.dataset.invId);
        runInvAction(acceptIds, declineIds);
      };
      btnDeclineAll.onclick = () => {
        const allIds = Array.from(box.querySelectorAll('.inv-accept-chk')).map((c) => c.dataset.invId);
        runInvAction([], allIds);
      };
      container.appendChild(box);
    }
  }

  function renderPendingInvitations() {
    const invs = state.pendingInvitations || [];
    const isEn = typeof uiLang !== 'undefined' && uiLang === 'en';
    const badge = $('req-badge');
    if (badge) {
      badge.style.display = invs.length ? 'inline-flex' : 'none';
      badge.textContent = String(invs.length);
    }
    const dashBadge = $('dash-req-badge');
    if (dashBadge) {
      dashBadge.style.display = invs.length ? 'inline-flex' : 'none';
      dashBadge.textContent = String(invs.length);
    }

    const card = $('pending-invitations-card');
    const listEl = $('pending-invitations-list');
    const titleEl = $('pending-inv-title');
    if (card && listEl) {
      if (!invs.length) {
        card.style.display = 'none';
        listEl.innerHTML = '';
      } else {
        if (titleEl) {
          titleEl.textContent = isEn
            ? `Pending collaboration invitations (${invs.length})`
            : `Invitations de collaboration en attente (${invs.length})`;
        }
        buildGroupedInvitationsInto(listEl, invs);
        card.style.display = 'flex';
      }
    }

    const reqList = $('requests-list');
    if (reqList) {
      if (!invs.length) {
        reqList.innerHTML = `<div class="card" style="color:var(--text-2);">${isEn ? 'No pending collaboration invitations.' : 'Aucune invitation de collaboration en attente.'}</div>`;
      } else {
        buildGroupedInvitationsInto(reqList, invs);
      }
    }
  }

  $('btn-new-shared-proj').onclick = () => {
    npImportedFiles = [];
    updateNpImportSummary();
    $('np-name').value = '';
    $('np-paste-code').value = '';
    $('new-proj-modal').classList.add('open');
    setTimeout(() => $('np-name').focus(), 50);
  };
  $('btn-np-close').onclick = $('btn-np-cancel').onclick = () => $('new-proj-modal').classList.remove('open');

  $('btn-np-create').onclick = async () => {
    const rawName = $('np-name').value.trim() || 'Nouveau projet';
    const slug = slugifyRepoName(rawName);
    let filesToPush = [];
    if (npMode === 'import') {
      if (!npImportedFiles.length) {
        filesToPush.push({ path: 'presentation.tex', b64: utf8ToB64(getTemplateContent('beamer_warsaw', rawName)) });
      } else {
        filesToPush = [...npImportedFiles];
      }
    } else if (npMode === 'paste') {
      const code = $('np-paste-code').value.trim() || getTemplateContent('beamer_warsaw', rawName);
      filesToPush.push({ path: 'main.tex', b64: utf8ToB64(code) });
    } else {
      const tpl = $('np-template-sel').value || 'ulb';
      if (tpl === 'ulb') {
        filesToPush.push({ path: 'main.tex', b64: utf8ToB64(getTemplateContent('ulb', rawName)) });
        filesToPush.push({ path: 'references.bib', b64: utf8ToB64(getTemplateContent('ulb_bib', rawName)) });
        const ulbAssets = [
          { src: './templates/ulb/ULBreport.cls', dst: 'ULBreport.cls' },
          { src: './templates/ulb/Pictures/logo-polytech.jpg', dst: 'Pictures/logo-polytech.jpg' },
          { src: './templates/ulb/Pictures/sceauULB.jpg', dst: 'Pictures/sceauULB.jpg' },
        ];
        for (const a of ulbAssets) {
          try {
            const resp = await fetch(a.src);
            if (resp.ok) {
              const ab = await resp.arrayBuffer();
              filesToPush.push({ path: a.dst, b64: bytesToBase64(new Uint8Array(ab)) });
            }
          } catch (_) {}
        }
      } else {
        filesToPush.push({ path: 'presentation.tex', b64: utf8ToB64(getTemplateContent('beamer_warsaw', rawName)) });
      }
    }
    if (!filesToPush.some((f) => f.path === '.github/workflows/compile.yml')) {
      filesToPush.push({ path: '.github/workflows/compile.yml', b64: utf8ToB64(compileWorkflowYml()) });
    }

    const btn = $('btn-np-create');
    btn.disabled = true; btn.textContent = 'Création…';
    try {
      toast(`Création de « ${rawName} » (${filesToPush.length} fichier(s))…`);
      const repoRes = state.useWorkerSession
        ? await workerApi('/api/projects', {
            method: 'POST',
            body: { name: slug, private: true, auto_init: true, description: `Projet LaTeXNC : ${rawName}` },
          })
        : await gh('/user/repos', {
            method: 'POST',
            body: { name: slug, private: true, auto_init: true, description: `Projet LaTeXNC : ${rawName}` },
          });
      const createdSlug = (repoRes.json && repoRes.json.name) || slug;
      const createdOwner = (repoRes.json && repoRes.json.owner && repoRes.json.owner.login) || state.user.login;
      const createdRef = { owner: createdOwner, repo: createdSlug };
      await gh(`${repoApi(createdRef)}/topics`, {
        method: 'PUT',
        body: { names: ['latexnc'] },
      });

      // Atomic Git Data API commit for all files & folders (inline text + throttled/retry binary blobs + fresh HEAD)
      await commitFilesAtomically(createdRef, filesToPush, {
        commitMsg: `Création du projet ${rawName} via LaTeXNC Web`,
        keepExistingTree: false,
        onProgress: (m) => { btn.textContent = m; toast(m, 3000); },
      });

      $('new-proj-modal').classList.remove('open');
      const createdObj = {
        owner: createdOwner,
        ownerType: (repoRes.json && repoRes.json.owner && repoRes.json.owner.type) || 'User',
        repo: createdSlug,
        fullName: `${createdOwner}/${createdSlug}`,
        displayName: rawName,
        isOwner: true,
        isAdmin: true,
        canWrite: true,
        isTrashed: false,
        topics: ['latexnc'],
        updatedAt: new Date().toISOString(),
        collabCount: 0,
      };
      state.repos = [createdObj, ...(state.repos || []).filter((x) => x.fullName !== createdObj.fullName)];
      renderProjectsList();
      toast(`✓ Projet « ${rawName} » créé !`);
      await openProject(createdObj);
    } catch (e) {
      toast(`Erreur création : ${e.message}`, 5000);
    } finally {
      btn.disabled = false; btn.textContent = '✓ Créer et ouvrir';
    }
  };

  // Instant stale-while-revalidate file tree cache (per repo) so sidebar appears in 0ms on reopen
  const TREE_CACHE_PREFIX = 'lnc_tree_cache_v1:';
  function readTreeCache(repoObj) {
    try {
      const key = TREE_CACHE_PREFIX + (repoObj.fullName || `${repoObj.owner}/${repoObj.repo}`);
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.files)) return null;
      return parsed;
    } catch (_) { return null; }
  }
  function writeTreeCache(repoObj, files, shas) {
    try {
      const key = TREE_CACHE_PREFIX + (repoObj.fullName || `${repoObj.owner}/${repoObj.repo}`);
      localStorage.setItem(key, JSON.stringify({ files, shas, ts: Date.now() }));
    } catch (_) {}
  }

  // --- Open Shared Project in 3-Pane Studio ---
  async function openProject(repoObj) {
    state.activeRepo = { ...repoObj, headSha: '', shas: {} };
    state.fileCache.clear();
    state.activeFile = null;
    if (typeof window.lncOnReviewProjectOpen === 'function') window.lncOnReviewProjectOpen(repoObj);
    if (typeof window.lncOnAiProjectOpen === 'function') window.lncOnAiProjectOpen(repoObj);
    state.openTabs = [];
    state.dirty = false;
    renderOpenTabs();
    state.selectedFolder = '';
    state.selectedPaths = new Set();
    state.focusedTreePath = '';
    loadTreeCollapseState();
    state.synctexData = null;
    state.pdfBytes = null;
    if (typeof cancelActivePdfRenders === 'function') cancelActivePdfRenders();
    if (state.pdfDoc) { try { state.pdfDoc.destroy(); } catch (_) {} }
    state.pdfDoc = null;
    state.pdfCards = [];
    $('pdf-pages-wrap').classList.remove('zooming');
    $('pdf-pages-wrap').innerHTML = '';
    $('pdf-pages-wrap').style.display = 'none';
    $('pdf-frame-wrap').style.display = 'none';
    $('pdf-placeholder').style.display = 'flex';
    $('ed-proj-name').textContent = repoObj.displayName || repoObj.repo;
    updateSidebarWorkspaceLabel();
    applyReadOnlyState();

    // Hydrate sidebar instantly from localStorage cache (0 ms) or show lightweight loading state
    const cachedTree = readTreeCache(repoObj);
    if (cachedTree && cachedTree.files.length) {
      state.files = cachedTree.files;
      state.activeRepo.shas = cachedTree.shas || {};
      renderFilesList();
    } else {
      state.files = [];
      const treeEl = $('side-files');
      if (treeEl) treeEl.innerHTML = `<div style="padding:10px 12px;font-size:12px;color:var(--text-3);">${T('Chargement des fichiers…', 'Loading files…')}</div>`;
    }

    switchTab('editor');
    connectRealtimeForRepo(repoObj);
    await Promise.all([
      refreshProjectFiles(true),
      loadCompiledPdf(),
    ]);
  }

  function applyReadOnlyState() {
    const ro = !(state.activeRepo && state.activeRepo.canWrite);
    $('ro-banner').style.display = ro ? 'flex' : 'none';
    $('code-editor').readOnly = ro;
    if ($('ed-fmt-tools')) $('ed-fmt-tools').style.display = ro ? 'none' : 'inline-flex';
    if ($('btn-undo')) $('btn-undo').style.display = ro ? 'none' : 'inline-flex';
    if ($('btn-redo')) $('btn-redo').style.display = ro ? 'none' : 'inline-flex';
    if ($('btn-tree-plus')) $('btn-tree-plus').style.display = ro ? 'none' : 'inline-flex';
  }

  async function refreshProjectFiles(openMain = false) {
    if (!state.activeRepo) return;
    const targetRepo = state.activeRepo;
    try {
      // Single round-trip via branch name (3x faster than ref -> commit -> tree)
      let tRes;
      try {
        tRes = await gh(`${repoApi(targetRepo)}/git/trees/main?recursive=1`);
      } catch (_) {
        const refRes = await gh(`${repoApi(targetRepo)}/git/ref/heads/main`);
        const headSha = refRes.json.object.sha;
        const cRes = await gh(`${repoApi(targetRepo)}/git/commits/${headSha}`);
        tRes = await gh(`${repoApi(targetRepo)}/git/trees/${cRes.json.tree.sha}?recursive=1`);
        targetRepo.headSha = headSha;
      }
      if (state.activeRepo !== targetRepo) return;
      targetRepo.shas = {};
      state.files = [];
      for (const item of (tRes.json.tree || [])) {
        if (item.type !== 'blob') continue;
        targetRepo.shas[item.path] = item.sha;
        if (item.path.startsWith('.github/') || item.path === 'README.md' || item.path === '.latexnc-rt-key.json') continue;
        state.files.push({
          path: item.path,
          sha: item.sha,
          isImage: IMAGE_RE.test(item.path),
          isText: TEXT_RE.test(item.path) || !item.path.includes('.'),
        });
      }
      state.files.sort((a, b) => a.path.localeCompare(b.path));
      writeTreeCache(targetRepo, state.files, targetRepo.shas);
      const existingPaths = new Set(state.files.map((f) => f.path));
      state.openTabs = state.openTabs.filter((p) => existingPaths.has(p));
      if (state.activeFile && !existingPaths.has(state.activeFile)) state.activeFile = null;
      renderFilesList();
      renderOpenTabs();
      if (typeof window.lncOnAiFileSwitch === 'function') window.lncOnAiFileSwitch();
      if (openMain || !state.activeFile) {
        const pref = state.files.find((f) => f.path === 'main.tex') || state.files.find((f) => f.path.endsWith('.tex')) || state.files[0];
        if (pref) await openFile(pref.path);
      }
    } catch (e) { toast(`Erreur chargement : ${e.message}`, 4500); }
  }

  // --- Overleaf-Style LaTeX & BibTeX Syntax Highlighter + Line Gutter ---
  // Full Overleaf-grade BibTeX & LaTeX single-pass character lexer (light & dark themes, zero regex corruption!)
  function highlightBibLine(line) {
    const raw = String(line || '');
    let out = '';
    let i = 0;
    const n = raw.length;
    // Comment line starting with %
    const firstNonWs = raw.search(/\S/);
    if (firstNonWs >= 0 && raw[firstNonWs] === '%') {
      return `${esc(raw.slice(0, firstNonWs))}<span class="tok-comment">${esc(raw.slice(firstNonWs))}</span>`;
    }
    // Entry header: @article{Key2024,
    const headM = raw.match(/^(\s*)(@[a-zA-Z]+)(\s*)(\{|\()([^,\s})]*)(,?)/);
    if (headM) {
      const [, ws1, kind, ws2, openB, key, comma] = headM;
      out += esc(ws1)
        + `<span class="tok-env">${esc(kind)}</span>`
        + esc(ws2)
        + `<span class="tok-brace">${esc(openB)}</span>`
        + (key ? `<span class="tok-label">${esc(key)}</span>` : '')
        + (comma ? `<span class="tok-brace">${esc(comma)}</span>` : '');
      i = headM[0].length;
    } else {
      // Field assignment: author = ...
      const fldM = raw.match(/^(\s*)([a-zA-Z0-9_-]+)(\s*)(=)/);
      if (fldM) {
        const [, ws1, fld, ws2, eq] = fldM;
        out += esc(ws1) + `<span class="tok-opt">${esc(fld)}</span>` + esc(ws2) + `<span class="tok-special">${esc(eq)}</span>`;
        i = fldM[0].length;
      }
    }
    while (i < n) {
      const ch = raw[i];
      if (ch === '{' || ch === '}' || ch === '(' || ch === ')' || ch === ',') {
        out += `<span class="tok-brace">${esc(ch)}</span>`;
        i++;
      } else if (ch === '"') {
        let j = i + 1;
        while (j < n && (raw[j] !== '"' || raw[j - 1] === '\\')) j++;
        if (j < n) j++;
        out += `<span class="tok-str">${esc(raw.slice(i, j))}</span>`;
        i = j;
      } else if (ch === '#') {
        out += '<span class="tok-special">#</span>';
        i++;
      } else if (ch === '\\') {
        const cm = raw.slice(i).match(/^\\([a-zA-Z@]+\*?|[^a-zA-Z\s])/);
        if (cm) {
          out += `<span class="tok-cmd">${esc(cm[0])}</span>`;
          i += cm[0].length;
        } else {
          out += '\\';
          i++;
        }
      } else if (/\d/.test(ch) && (i === 0 || !/[a-zA-Z_]/.test(raw[i - 1]))) {
        const nm = raw.slice(i).match(/^\d+(?:\.\d+)?(?![a-zA-Z_])/);
        if (nm) {
          out += `<span class="tok-num">${esc(nm[0])}</span>`;
          i += nm[0].length;
        } else {
          out += esc(ch);
          i++;
        }
      } else {
        let j = i + 1;
        while (j < n && !/[{}(),"#\\\d]/.test(raw[j])) j++;
        out += esc(raw.slice(i, j));
        i = j;
      }
    }
    return out;
  }

  const TEX_MATH_ENVS = new Set([
    'equation', 'align', 'alignat', 'flalign', 'gather', 'multline', 'eqnarray',
    'math', 'displaymath', 'cases', 'dcases', 'rcases', 'split',
    'matrix', 'pmatrix', 'bmatrix', 'Bmatrix', 'vmatrix', 'Vmatrix', 'smallmatrix',
  ]);
  const TEX_VERB_ENVS = new Set(['verbatim', 'verbatim*', 'lstlisting', 'minted', 'Verbatim', 'comment']);
  const TEX_TAB_ENVS = new Set(['tabular', 'tabular*', 'tabularx', 'tabulary', 'longtable', 'array']);
  const TEX_HEADING_CMDS = new Set([
    'part', 'chapter', 'section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph',
    'frametitle', 'framesubtitle', 'title', 'subtitle', 'caption',
  ]);
  const TEX_PKG_CMDS = new Set([
    'documentclass', 'usepackage', 'RequirePackage', 'LoadClass', 'ProvidesClass', 'ProvidesPackage',
    'input', 'include', 'includegraphics', 'bibliography', 'bibliographystyle', 'addbibresource',
    'graphicspath', 'usetikzlibrary', 'usepgfplotslibrary', 'usetheme', 'usecolortheme', 'usefonttheme',
  ]);
  const TEX_LABEL_CMDS = new Set([
    'label', 'ref', 'eqref', 'pageref', 'autoref', 'cref', 'Cref', 'nameref', 'vref', 'hyperref',
    'cite', 'citep', 'citet', 'citealp', 'citealt', 'citeauthor', 'citeyear',
    'parencite', 'textcite', 'autocite', 'footcite', 'fullcite', 'nocite', 'cites', 'parencites',
  ]);
  const TEX_URL_CMDS = new Set(['url', 'href', 'nolinkurl']);
  const TEX_BOLD_CMDS = new Set(['textbf']);
  const TEX_ITALIC_CMDS = new Set(['textit', 'emph']);
  const TEX_MONO_CMDS = new Set(['texttt']);

  function findMatchingClose(str, openIdx, openCh, closeCh) {
    let depth = 0;
    for (let k = openIdx; k < str.length; k++) {
      const c = str[k];
      if (c === '\\') { k++; continue; }
      if (c === openCh) depth++;
      else if (c === closeCh) {
        depth--;
        if (depth === 0) return k;
      }
    }
    return -1;
  }

  function highlightOptBracketContent(inner) {
    let out = '';
    let i = 0;
    const n = inner.length;
    while (i < n) {
      const ch = inner[i];
      if (ch === ',') {
        out += '<span class="tok-brace">,</span>';
        i++;
      } else if (ch === '=') {
        out += '<span class="tok-special">=</span>';
        i++;
      } else if (ch === '{' || ch === '}' || ch === '[' || ch === ']') {
        out += `<span class="tok-brace">${esc(ch)}</span>`;
        i++;
      } else if (ch === '\\') {
        const cm = inner.slice(i).match(/^\\[a-zA-Z@]+\*?/);
        if (cm) {
          out += `<span class="tok-cmd">${esc(cm[0])}</span>`;
          i += cm[0].length;
        } else {
          out += `<span class="tok-escape">${esc(inner.slice(i, i + 2))}</span>`;
          i += 2;
        }
      } else if (/[0-9.-]/.test(ch)) {
        const nm = inner.slice(i).match(/^-?(?:\d+(?:\.\d+)?|\.\d+)(?:pt|pc|in|bp|cm|mm|dd|cc|sp|em|ex|mu|%)?(?![a-zA-Z_])/);
        if (nm && (i === 0 || !/[a-zA-Z_]/.test(inner[i - 1]))) {
          out += `<span class="tok-num">${esc(nm[0])}</span>`;
          i += nm[0].length;
        } else {
          out += `<span class="tok-opt">${esc(ch)}</span>`;
          i++;
        }
      } else if (/\s/.test(ch)) {
        let j = i + 1;
        while (j < n && /\s/.test(inner[j])) j++;
        out += inner.slice(i, j);
        i = j;
      } else {
        let j = i + 1;
        while (j < n && !/[=,{}[\]\\]/.test(inner[j]) && !/\s/.test(inner[j])) j++;
        out += `<span class="tok-opt">${esc(inner.slice(i, j))}</span>`;
        i = j;
      }
    }
    return out;
  }

  function highlightTabularSpec(spec) {
    let out = '';
    for (let i = 0; i < spec.length; i++) {
      const c = spec[i];
      if (c === '|' || c === '@' || c === '!' || c === '*') out += `<span class="tok-tab-sep">${esc(c)}</span>`;
      else if (c === '{' || c === '}') out += `<span class="tok-brace">${esc(c)}</span>`;
      else if (/[lcrpbmX]/.test(c)) out += `<span class="tok-tab-col">${esc(c)}</span>`;
      else out += esc(c);
    }
    return out;
  }

  function highlightDelimitedList(inner, cls) {
    const parts = inner.split(',');
    return parts.map((p) => `<span class="${cls}">${esc(p)}</span>`).join('<span class="tok-brace">,</span>');
  }

  function tokenizeLatexLine(line, prevSt) {
    const st = {
      mathMode: prevSt ? prevSt.mathMode : null,
      verbEnv: prevSt ? prevSt.verbEnv : null,
    };
    const raw = String(line || '');
    const n = raw.length;
    if (!n) {
      // Reset unclosed single-$ on blank line so one typo never bleeds through the whole file
      if (st.mathMode === '$') st.mathMode = null;
      return { html: '', state: st };
    }

    let out = '';
    let i = 0;

    // Verbatim / comment multi-line environment
    if (st.verbEnv) {
      const endNeedle = `\\end{${st.verbEnv}}`;
      const endIdx = raw.indexOf(endNeedle);
      const cls = st.verbEnv === 'comment' ? 'tok-comment' : 'tok-verb';
      if (endIdx < 0) {
        return { html: `<span class="${cls}">${esc(raw)}</span>`, state: st };
      }
      if (endIdx > 0) out += `<span class="${cls}">${esc(raw.slice(0, endIdx))}</span>`;
      out += `<span class="tok-env">\\end</span><span class="tok-brace">{</span><span class="tok-env-name">${esc(st.verbEnv)}</span><span class="tok-brace">}</span>`;
      st.verbEnv = null;
      i = endIdx + endNeedle.length;
    }

    let pendingArgClass = null;
    let pendingTabularSpec = false;
    let mathParenDepth = 0;

    while (i < n) {
      const ch = raw[i];
      const inMath = st.mathMode !== null;

      // 1) Comment (% unescaped)
      if (ch === '%') {
        const cmt = raw.slice(i);
        const cls = /^%!(?:TEX|BIB)/i.test(cmt) ? 'tok-magic' : 'tok-comment';
        out += `<span class="${cls}">${esc(cmt)}</span>`;
        break;
      }

      // 2) Math delimiters: $$ and $
      if (ch === '$') {
        mathParenDepth = 0;
        if (raw[i + 1] === '$') {
          out += '<span class="tok-math-delim">$$</span>';
          st.mathMode = st.mathMode === '$$' ? null : '$$';
          i += 2;
        } else {
          out += '<span class="tok-math-delim">$</span>';
          st.mathMode = st.mathMode === '$' ? null : '$';
          i += 1;
        }
        pendingArgClass = null;
        continue;
      }

      // 3) Backslash commands, escapes, math delimiters \[ \] \( \)
      if (ch === '\\') {
        const nxt = raw[i + 1];
        if (nxt === undefined) {
          out += '\\';
          i++;
          continue;
        }
        if (nxt === '[') {
          mathParenDepth = 0;
          out += '<span class="tok-math-delim tok-math-blk-delim">\\[</span>';
          st.mathMode = '\\[';
          i += 2;
          pendingArgClass = null;
          continue;
        }
        if (nxt === ']') {
          mathParenDepth = 0;
          out += '<span class="tok-math-delim tok-math-blk-delim">\\]</span>';
          if (st.mathMode === '\\[') st.mathMode = null;
          i += 2;
          pendingArgClass = null;
          continue;
        }
        if (nxt === '(') {
          mathParenDepth = 0;
          out += '<span class="tok-math-delim tok-math-blk-delim">\\(</span>';
          st.mathMode = '\\(';
          i += 2;
          pendingArgClass = null;
          continue;
        }
        if (nxt === ')') {
          mathParenDepth = 0;
          out += '<span class="tok-math-delim tok-math-blk-delim">\\)</span>';
          if (st.mathMode === '\\(') st.mathMode = null;
          i += 2;
          pendingArgClass = null;
          continue;
        }
        if (nxt === '\\') {
          const star = raw[i + 2] === '*' ? '*' : '';
          out += `<span class="tok-special">\\\\${star}</span>`;
          i += 2 + star.length;
          pendingArgClass = null;
          continue;
        }
        if (!/[a-zA-Z@]/.test(nxt)) {
          // Single-char escaped symbol (\% \$ \& \_ \{ \} \, \; \! \: etc.)
          const cls = inMath && /[{}\|,;:! ]/.test(nxt) ? 'tok-math-cmd' : 'tok-escape';
          out += `<span class="${cls}">${esc(raw.slice(i, i + 2))}</span>`;
          i += 2;
          continue;
        }

        const cm = raw.slice(i).match(/^\\([a-zA-Z@]+)(\*?)/);
        const cmd = cm[0];
        const base = cm[1];
        i += cmd.length;

        // \verb|...|
        if (base === 'verb' && i < n && !/[a-zA-Z\s]/.test(raw[i])) {
          const delim = raw[i];
          const closePos = raw.indexOf(delim, i + 1);
          out += `<span class="tok-cmd">${esc(cmd)}</span>`;
          if (closePos > i) {
            out += `<span class="tok-verb">${esc(raw.slice(i, closePos + 1))}</span>`;
            i = closePos + 1;
          }
          pendingArgClass = null;
          continue;
        }

        // \begin{env} / \end{env}
        if (base === 'begin' || base === 'end') {
          pendingArgClass = null;
          pendingTabularSpec = false;
          out += `<span class="tok-env">${esc(cmd)}</span>`;
          const envM = raw.slice(i).match(/^(\s*)\{([^}]*)\}/);
          if (envM) {
            const envName = envM[2];
            const envBase = envName.replace(/\*$/, '');
            out += esc(envM[1]) + `<span class="tok-brace">{</span><span class="tok-env-name">${esc(envName)}</span><span class="tok-brace">}</span>`;
            i += envM[0].length;
            if (base === 'begin') {
              if (TEX_MATH_ENVS.has(envBase)) st.mathMode = envName;
              else if (TEX_VERB_ENVS.has(envName)) {
                st.verbEnv = envName;
                if (i < n) {
                  const rest = raw.slice(i);
                  const cls = envName === 'comment' ? 'tok-comment' : 'tok-verb';
                  out += `<span class="${cls}">${esc(rest)}</span>`;
                  i = n;
                }
              } else if (TEX_TAB_ENVS.has(envName)) {
                pendingTabularSpec = true;
              }
            } else {
              if (st.mathMode === envName) st.mathMode = null;
              else if (st.mathMode && st.mathMode.replace(/\*$/, '') === envBase) st.mathMode = null;
            }
          }
          continue;
        }

        if (inMath) {
          // Text commands inside math (\text{opt}, \textrm{...}, \mbox{...}): command in blue, content in normal text
          if (/^(?:text|textrm|textbf|textit|textsf|texttt|mbox|hbox|intertext|shortintertext)$/.test(base) && raw[i] === '{') {
            const closeIdx = findMatchingClose(raw, i, '{', '}');
            if (closeIdx > i) {
              const inner = raw.slice(i + 1, closeIdx);
              const sub = tokenizeLatexLine(inner, { mathMode: null, verbEnv: null });
              out += `<span class="tok-cmd">${esc(cmd)}</span><span class="tok-brace">{</span>${sub.html}<span class="tok-brace">}</span>`;
              i = closeIdx + 1;
              pendingArgClass = null;
              continue;
            }
          }
          // \left\{, \right\}, \left(, \right), \left|, etc.
          if ((base === 'left' || base === 'right' || base === 'big' || base === 'Big' || base === 'bigg' || base === 'Bigg') && i < n) {
            if (raw[i] === '\\' && raw[i + 1] && /[{}\|]/.test(raw[i + 1])) {
              out += `<span class="tok-math-cmd">${esc(cmd + raw.slice(i, i + 2))}</span>`;
              i += 2;
              continue;
            }
            if (/[()[\]|.]/.test(raw[i])) {
              if (raw[i] === '(' || raw[i] === '[') mathParenDepth++;
              else if ((raw[i] === ')' || raw[i] === ']') && mathParenDepth > 0) mathParenDepth--;
              out += `<span class="tok-math-cmd">${esc(cmd)}</span><span class="tok-math-paren">${esc(raw[i])}</span>`;
              i += 1;
              continue;
            }
          }
          out += `<span class="${mathParenDepth > 0 ? 'tok-math-paren' : 'tok-math-cmd'}">${esc(cmd)}</span>`;
          if (TEX_LABEL_CMDS.has(base)) pendingArgClass = 'tok-label';
          else pendingArgClass = null;
          continue;
        }

        out += `<span class="tok-cmd">${esc(cmd)}</span>`;
        if (TEX_HEADING_CMDS.has(base)) pendingArgClass = 'tok-heading';
        else if (TEX_PKG_CMDS.has(base)) pendingArgClass = 'tok-pkg';
        else if (TEX_LABEL_CMDS.has(base)) pendingArgClass = 'tok-label';
        else if (TEX_URL_CMDS.has(base)) pendingArgClass = 'tok-url';
        else if (TEX_BOLD_CMDS.has(base)) pendingArgClass = 'tok-bold';
        else if (TEX_ITALIC_CMDS.has(base)) pendingArgClass = 'tok-italic';
        else if (TEX_MONO_CMDS.has(base)) pendingArgClass = 'tok-verb';
        else pendingArgClass = null;
        continue;
      }

      // 4) Optional brackets [...] outside math mode
      if (!inMath && ch === '[') {
        const closeIdx = findMatchingClose(raw, i, '[', ']');
        if (closeIdx > i) {
          out += '<span class="tok-brace">[</span><span class="tok-opt-wrap">'
            + highlightOptBracketContent(raw.slice(i + 1, closeIdx))
            + '</span><span class="tok-brace">]</span>';
          i = closeIdx + 1;
          continue;
        }
        out += '<span class="tok-brace">[</span>';
        i++;
        continue;
      }
      if (!inMath && ch === ']') {
        out += '<span class="tok-brace">]</span>';
        i++;
        continue;
      }

      // 5) Curly braces { } (with semantic argument highlighting)
      if (ch === '{') {
        if (inMath) {
          out += `<span class="${mathParenDepth > 0 ? 'tok-math-paren' : 'tok-math-brace'}">{</span>`;
          i++;
          continue;
        }
        if (pendingTabularSpec) {
          pendingTabularSpec = false;
          const closeIdx = findMatchingClose(raw, i, '{', '}');
          if (closeIdx > i) {
            out += '<span class="tok-brace">{</span>'
              + highlightTabularSpec(raw.slice(i + 1, closeIdx))
              + '<span class="tok-brace">}</span>';
            i = closeIdx + 1;
            continue;
          }
        }
        if (pendingArgClass) {
          const argCls = pendingArgClass;
          pendingArgClass = null;
          const closeIdx = findMatchingClose(raw, i, '{', '}');
          if (closeIdx > i) {
            const inner = raw.slice(i + 1, closeIdx);
            if (argCls === 'tok-pkg' || argCls === 'tok-label') {
              out += '<span class="tok-brace">{</span>' + highlightDelimitedList(inner, argCls) + '<span class="tok-brace">}</span>';
            } else if (argCls === 'tok-url' || argCls === 'tok-verb') {
              out += `<span class="tok-brace">{</span><span class="${argCls}">${esc(inner)}</span><span class="tok-brace">}</span>`;
            } else {
              // Heading / bold / italic: recursively tokenize inner LaTeX so nested math/commands stay colored!
              const sub = tokenizeLatexLine(inner, st);
              out += `<span class="tok-brace">{</span><span class="${argCls}">${sub.html}</span><span class="tok-brace">}</span>`;
            }
            i = closeIdx + 1;
            continue;
          }
        }
        out += '<span class="tok-brace">{</span>';
        i++;
        continue;
      }
      if (ch === '}') {
        out += `<span class="${inMath ? (mathParenDepth > 0 ? 'tok-math-paren' : 'tok-math-brace') : 'tok-brace'}">}</span>`;
        i++;
        continue;
      }

      // 6) Inside Math Mode tokens
      if (inMath) {
        if (ch === '(' || ch === '[') {
          mathParenDepth++;
          out += `<span class="tok-math-paren">${esc(ch)}</span>`;
          i++;
        } else if (ch === ')' || ch === ']') {
          out += `<span class="tok-math-paren">${esc(ch)}</span>`;
          if (mathParenDepth > 0) mathParenDepth--;
          i++;
        } else if (/[=+\-*/<>!&^_|]/.test(ch)) {
          out += `<span class="${mathParenDepth > 0 ? 'tok-math-paren' : 'tok-math-op'}">${esc(ch)}</span>`;
          i++;
        } else if (/\d/.test(ch) && (i === 0 || !/[a-zA-Z_]/.test(raw[i - 1]))) {
          const nm = raw.slice(i).match(/^\d+(?:\.\d+)?(?![a-zA-Z_])/);
          if (nm) {
            out += `<span class="${mathParenDepth > 0 ? 'tok-math-paren' : 'tok-math-num'}">${esc(nm[0])}</span>`;
            i += nm[0].length;
          } else {
            out += `<span class="${mathParenDepth > 0 ? 'tok-math-paren' : 'tok-math'}">${esc(ch)}</span>`;
            i++;
          }
        } else {
          let j = i + 1;
          while (j < n && !/[\\%${}()[\]=+\-*/<>!&^_|\d]/.test(raw[j])) j++;
          out += `<span class="${mathParenDepth > 0 ? 'tok-math-paren' : 'tok-math'}">${esc(raw.slice(i, j))}</span>`;
          i = j;
        }
        continue;
      }

      // 7) Outside Math Mode tokens
      if (ch === '#' && raw[i + 1] && /[1-9]/.test(raw[i + 1])) {
        out += `<span class="tok-param">${esc(raw.slice(i, i + 2))}</span>`;
        i += 2;
        continue;
      }
      if (ch === '&' || ch === '~' || ch === '^' || ch === '_') {
        out += `<span class="tok-special">${esc(ch)}</span>`;
        i++;
        continue;
      }
      if (/\d/.test(ch) && (i === 0 || !/[a-zA-Z_\\]/.test(raw[i - 1]))) {
        const nm = raw.slice(i).match(/^\d+(?:\.\d+)?(?:pt|pc|in|bp|cm|mm|dd|cc|sp|em|ex|mu)?(?![a-zA-Z_])/);
        if (nm) {
          out += `<span class="tok-num">${esc(nm[0])}</span>`;
          i += nm[0].length;
          continue;
        }
      }
      if (/\s/.test(ch)) {
        let j = i + 1;
        while (j < n && /\s/.test(raw[j])) j++;
        out += raw.slice(i, j);
        i = j;
        continue;
      }
      pendingArgClass = null;
      pendingTabularSpec = false;
      let j = i + 1;
      while (j < n && !/[\\%${}[\]&~^_#\d\s]/.test(raw[j])) j++;
      out += esc(raw.slice(i, j));
      i = j;
    }

    return { html: out, state: st };
  }

  let hlLineStates = []; // cached end-of-line lexer state per line for 120fps single-line patching

  function highlightLatex(src, jumpLine = null, activeLine = null, isBib = false) {
    const lines = String(src || '').replace(/\r\n/g, '\n').split('\n');
    const out = new Array(lines.length);
    const nextStates = new Array(lines.length);
    let st = { mathMode: null, verbEnv: null };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      let html = '';
      if (isBib) {
        html = highlightBibLine(line);
        nextStates[i] = null;
      } else {
        const res = tokenizeLatexLine(line, st);
        html = res.html;
        st = res.state;
        nextStates[i] = st;
      }
      let lineCls = 'hl-line';
      if (jumpLine && i + 1 === jumpLine) lineCls += ' code-line-flash';
      else if (activeLine && i + 1 === activeLine) lineCls += ' code-line-active';
      const revMeta = typeof window.lncGetLineReviewMeta === 'function' ? window.lncGetLineReviewMeta(i + 1) : null;
      let revStyle = '';
      if (revMeta && revMeta.count > 0) {
        lineCls += ' has-review';
        revStyle = ` style="--rev-c:${revMeta.color}"`;
      }
      out[i] = `<div class="${lineCls}"${revStyle}>${html || ' '}</div>`;
    }
    hlLineStates = nextStates;
    return out.join('');
  }

  // Fast zero-allocation line & column lookup from textarea offset
  function getLineColFromOffset(val, pos) {
    let ln = 1;
    let lineStart = 0;
    let idx = val.indexOf('\n');
    while (idx !== -1 && idx < pos) {
      ln++;
      lineStart = idx + 1;
      idx = val.indexOf('\n', lineStart);
    }
    return { ln, col: pos - lineStart, lineStart };
  }

  let caretComposing = false;
  let caretRange = null;
  let caretLastPosKey = '';
  let caretGlideAnim = null;

  function hideCustomCaret() {
    const c = $('code-caret');
    if (c) c.classList.remove('visible');
    caretLastPosKey = '';
  }

  function updateCustomCaret(restartBlink = false, glideShiftY = 0) {
    const ed = $('code-editor');
    const hl = $('code-highlight');
    const stage = $('code-stage');
    const shell = $('code-shell');
    const caret = $('code-caret');
    if (!ed || !hl || !stage || !caret) return;
    if (shell) shell.classList.add('has-custom-caret');

    if (caretComposing || document.activeElement !== ed || ed.selectionStart !== ed.selectionEnd) {
      caret.classList.remove('visible');
      caretLastPosKey = '';
      return;
    }

    const val = ed.value || '';
    const pos = Math.max(0, Math.min(val.length, ed.selectionStart || 0));
    const { ln, col } = getLineColFromOffset(val, pos);
    const hlRow = hl.children[ln - 1];
    if (!hlRow) {
      caret.classList.remove('visible');
      return;
    }

    const stageRect = stage.getBoundingClientRect();
    const rowRect = hlRow.getBoundingClientRect();
    if (!stageRect.width || !rowRect.height) return;

    const dpr = window.devicePixelRatio || 1;
    const snapPx = (v) => Math.round(v * dpr) / dpr;
    const lineH = parseFloat(getComputedStyle(ed).lineHeight) || (codeFontSize * 1.52);
    const isWrapped = rowRect.height > lineH + 2;
    // Strictly constant height & physical-pixel-locked width (zero shimmer/variation across lines or DPI scaling!)
    const caretH = snapPx(lineH);
    const caretW = Math.max(2, Math.round(2.2 * dpr)) / dpr;
    let x = rowRect.left - stageRect.left;
    let y = rowRect.top - stageRect.top;

    if (col > 0) {
      // Collect text nodes inside this single .hl-line (typically 1-12 nodes -> <0.03ms)
      const nodes = [];
      const walk = (n) => {
        for (let ch = n.firstChild; ch; ch = ch.nextSibling) {
          if (ch.nodeType === 3) {
            if (ch.nodeValue && ch.nodeValue.length) nodes.push(ch);
          } else if (ch.nodeType === 1) {
            walk(ch);
          }
        }
      };
      walk(hlRow);

      let totalLen = 0;
      for (let i = 0; i < nodes.length; i++) totalLen += nodes[i].nodeValue.length;

      if (nodes.length && totalLen > 0) {
        if (!caretRange) caretRange = document.createRange();
        let rect = null;
        if (col < totalLen) {
          let seen = 0;
          for (let i = 0; i < nodes.length; i++) {
            const nd = nodes[i];
            const nl = nd.nodeValue.length;
            if (col < seen + nl) {
              const off = col - seen;
              const code = nd.nodeValue.charCodeAt(off);
              const step = (code >= 0xD800 && code <= 0xDBFF && off + 1 < nl) ? 2 : 1;
              try {
                caretRange.setStart(nd, off);
                caretRange.setEnd(nd, off + step);
                const rects = caretRange.getClientRects();
                if (rects && rects.length) rect = rects[0];
              } catch (_) {}
              break;
            }
            seen += nl;
          }
          if (rect && rect.height > 0) {
            x = rect.left - stageRect.left;
            if (isWrapped) {
              const wrapIdx = Math.max(0, Math.floor(((rect.top + rect.bottom) * 0.5 - rowRect.top) / lineH));
              y = (rowRect.top - stageRect.top) + wrapIdx * lineH;
            }
          }
        } else {
          // End of logical line: measure right edge of the last character on this line
          const lastNd = nodes[nodes.length - 1];
          const nl = lastNd.nodeValue.length;
          const lastCode = lastNd.nodeValue.charCodeAt(nl - 1);
          const step = (lastCode >= 0xDC00 && lastCode <= 0xDFFF && nl >= 2) ? 2 : 1;
          try {
            caretRange.setStart(lastNd, nl - step);
            caretRange.setEnd(lastNd, nl);
            const rects = caretRange.getClientRects();
            if (rects && rects.length) rect = rects[rects.length - 1];
          } catch (_) {}
          if (rect && rect.height > 0) {
            x = rect.right - stageRect.left;
            if (isWrapped) {
              const wrapIdx = Math.max(0, Math.floor(((rect.top + rect.bottom) * 0.5 - rowRect.top) / lineH));
              y = (rowRect.top - stageRect.top) + wrapIdx * lineH;
            }
          }
        }
      }
    }

    const clampedX = Math.max(2, Math.min(stageRect.width - caretW - 2, x));
    const finalX = snapPx(clampedX);
    const finalY = snapPx(y);
    const posKey = `${ln}:${col}:${finalX}:${finalY}`;
    const moved = posKey !== caretLastPosKey;
    caretLastPosKey = posKey;

    if ((moved || glideShiftY) && caretGlideAnim) { try { caretGlideAnim.cancel(); } catch (_) {} caretGlideAnim = null; }
    caret.style.width = `${caretW}px`;
    caret.style.height = `${caretH}px`;
    caret.style.transform = `translate3d(${finalX}px, ${finalY}px, 0)`;
    const wasVisible = caret.classList.contains('visible');
    caret.classList.add('visible');

    // Start oscillating immediately from phase 0 whenever caret appears or moves (zero freeze delay!)
    if (restartBlink && (moved || !wasVisible)) {
      caret.classList.toggle('blink-alt');
    }
    // Glide caret subtly in sync when lines shift on Enter
    if (glideShiftY && typeof caret.animate === 'function') {
      caretGlideAnim = caret.animate(
        [
          { transform: `translate3d(${finalX}px, ${snapPx(finalY + glideShiftY)}px, 0)` },
          { transform: `translate3d(${finalX}px, ${finalY}px, 0)` },
        ],
        { duration: 45, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' },
      );
      caretGlideAnim.onfinish = () => { caretGlideAnim = null; };
    }
  }

  function updateWebActiveLine(keepSolid = false, skipCaret = false, allowRender = true) {
    const ed = $('code-editor');
    if (!ed) return;
    const val = ed.value || '';
    const pos = Math.max(0, Math.min(val.length, ed.selectionStart || 0));
    const { ln } = getLineColFromOffset(val, pos);
    if (ln !== state.activeLineNum) {
      const prev = state.activeLineNum;
      state.activeLineNum = ln;
      const hl = $('code-highlight');
      const gut = $('code-gutter');
      // O(1) class toggle instead of rebuilding entire syntax DOM on every cursor move!
      if (hl && gut && hl.children.length >= ln && gut.children.length >= ln) {
        if (prev && hl.children[prev - 1]) hl.children[prev - 1].classList.remove('code-line-active');
        if (prev && gut.children[prev - 1]) gut.children[prev - 1].classList.remove('cur-line');
        if (hl.children[ln - 1] && !hl.children[ln - 1].classList.contains('code-line-flash')) {
          hl.children[ln - 1].classList.add('code-line-active');
        }
        if (gut.children[ln - 1]) gut.children[ln - 1].classList.add('cur-line');
      } else if (allowRender) {
        renderWebEditor();
      }
    }
    if (!skipCaret) updateCustomCaret(keepSolid);
  }

  let isCodeZooming = false;
  let isSplitterDragging = false;
  let wrapSyncRaf = 0;
  function syncGutterWrapHeights() {
    if (isCodeZooming || isSplitterDragging || wrapSyncRaf) return;
    wrapSyncRaf = requestAnimationFrame(() => {
      wrapSyncRaf = 0;
      if (isCodeZooming || isSplitterDragging) return;
      const ed = $('code-editor');
      const hl = $('code-highlight');
      const gut = $('code-gutter');
      if (!ed || !hl || !gut || ed.clientWidth <= 0) return;
      if ($('code-shell') && $('code-shell').classList.contains('no-wrap')) {
        const gutKids = gut.children;
        for (let i = 0; i < gutKids.length; i++) if (gutKids[i].style.height) gutKids[i].style.height = '';
        if (typeof window.lncPositionInlineReviewCards === 'function') window.lncPositionInlineReviewCards();
        return;
      }
      const hlKids = hl.children;
      const gutKids = gut.children;
      const count = Math.min(hlKids.length, gutKids.length);
      if (!count) return;
      // Fast estimate of max chars per single visual line so short lines skip layout measurement!
      const innerW = Math.max(120, ed.clientWidth - 20);
      const charW = codeFontSize * 0.605;
      const safeChars = Math.max(16, Math.floor(innerW / charW) - 2);
      const lineH = codeFontSize * 1.52;
      const lines = (ed.value || '').split('\n');
      const updates = [];
      for (let i = 0; i < count; i++) {
        const len = (lines[i] || '').length;
        if (len <= safeChars) {
          if (gutKids[i].style.height) updates.push([i, '']);
        } else {
          const h = hlKids[i].offsetHeight;
          if (h > lineH + 2) updates.push([i, `${h}px`]);
          else if (gutKids[i].style.height) updates.push([i, '']);
        }
      }
      for (let k = 0; k < updates.length; k++) {
        gutKids[updates[k][0]].style.height = updates[k][1];
      }
      if (typeof window.lncPositionInlineReviewCards === 'function') window.lncPositionInlineReviewCards();
      updateCustomCaret(false);
    });
  }
  if (typeof ResizeObserver !== 'undefined' && $('code-stage')) {
    new ResizeObserver(() => { if (!isCodeZooming && !isSplitterDragging) syncGutterWrapHeights(); }).observe($('code-stage'));
  }

  let outlineDebounceTimer = null;
  function scheduleWebOutline() {
    clearTimeout(outlineDebounceTimer);
    outlineDebounceTimer = setTimeout(() => { renderWebOutline(); }, 220);
  }

  let prevRenderedLines = 0;
  let prevRenderedFile = '';
  let preInputScrollTop = null;

  function animateCodeLineShift(hl, gut, deltaLines, activeLn) {
    if (!hl || !gut || !deltaLines || Math.abs(deltaLines) > 3) return 0;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 0;
    const ed = $('code-editor');
    const shell = $('code-shell');
    if (!ed || !shell) return 0;
    const lineH = parseFloat(getComputedStyle(ed).lineHeight) || (codeFontSize * 1.52);
    // Ultra-subtle, fast micro-glide (~20% of line height, max 4px, 45ms) strictly on rows BELOW the split
    const dist = Math.min(4, Math.max(2.5, Math.round(lineH * 0.20 * 2) / 2));
    const shiftY = deltaLines > 0 ? -dist : dist;
    const startIdx = deltaLines > 0 ? Math.max(0, activeLn - 1) : Math.max(0, activeLn);
    const total = hl.children.length;
    if (startIdx >= total) return 0;

    // Only animate rows currently inside the visible viewport (+2 buffer) for locked 120fps on huge docs
    const scrollTop = shell.scrollTop || 0;
    const viewBottom = scrollTop + (shell.clientHeight || 800) + lineH * 2;
    const keyframes = [
      { transform: `translate3d(0, ${shiftY}px, 0)` },
      { transform: 'translate3d(0, 0, 0)' },
    ];
    const animOpts = { duration: 45, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' };
    let animated = 0;
    for (let i = startIdx; i < total && animated < 55; i++) {
      const hlRow = hl.children[i];
      if (!hlRow) break;
      const top = hlRow.offsetTop;
      if (top > viewBottom) break;
      if (top + hlRow.offsetHeight < scrollTop - lineH * 2) continue;
      if (typeof hlRow.animate === 'function') hlRow.animate(keyframes, animOpts);
      const gutRow = gut.children[i];
      if (gutRow && typeof gutRow.animate === 'function') gutRow.animate(keyframes, animOpts);
      animated++;
    }
    return deltaLines > 0 ? shiftY : 0;
  }

  function renderWebEditor(fastSingleLine = false) {
    const ed = $('code-editor');
    const src = ed.value || '';
    const isBib = Boolean(state.activeFile && state.activeFile.toLowerCase().endsWith('.bib'));
    const hl = $('code-highlight');
    const gut = $('code-gutter');
    const srcLines = src.split('\n');
    const n = srcLines.length;
    const curFileKey = state.activeFile || '';
    const lineDelta = (fastSingleLine && prevRenderedFile === curFileKey && prevRenderedLines > 0) ? (n - prevRenderedLines) : 0;

    // 120fps fast path: patch ONLY the single edited line when line count & end-of-line lexer state didn't change!
    if (fastSingleLine && hl && gut && hl.children.length === n && gut.children.length === n && hlLineStates.length === n) {
      const ln = state.activeLineNum || 1;
      const lineTxt = srcLines[ln - 1] || '';
      const hlRow = hl.children[ln - 1];
      const gutRow = gut.children[ln - 1];
      if (hlRow && gutRow) {
        let canPatch = false;
        let html = '';
        if (isBib) {
          html = highlightBibLine(lineTxt);
          canPatch = true;
        } else {
          const prevSt = ln > 1 ? hlLineStates[ln - 2] : { mathMode: null, verbEnv: null };
          const oldEndSt = hlLineStates[ln - 1] || { mathMode: null, verbEnv: null };
          const res = tokenizeLatexLine(lineTxt, prevSt);
          if (res.state.mathMode === oldEndSt.mathMode && res.state.verbEnv === oldEndSt.verbEnv) {
            html = res.html;
            hlLineStates[ln - 1] = res.state;
            canPatch = true;
          }
        }
        if (canPatch) {
          hlRow.innerHTML = html || ' ';
          const lineH = codeFontSize * 1.55;
          const h = hlRow.offsetHeight;
          const prevGutH = gutRow.style.height;
          const nextGutH = h > lineH + 2 ? `${h}px` : '';
          gutRow.style.height = nextGutH;
          if (prevGutH !== nextGutH && typeof window.lncPositionInlineReviewCards === 'function') {
            window.lncPositionInlineReviewCards();
          }
          prevRenderedLines = n;
          prevRenderedFile = curFileKey;
          scheduleWebOutline();
          scheduleWordPageCount();
          updateCustomCaret(true);
          return;
        }
      }
    }

    const shellForLock = $('code-shell');
    const lockedScrollTop = (fastSingleLine && preInputScrollTop !== null)
      ? preInputScrollTop
      : (shellForLock ? shellForLock.scrollTop : 0);
    hl.innerHTML = highlightLatex(src, state.jumpHighlightLine, state.activeLineNum, isBib);
    const errMap = state.compileErrors instanceof Map ? state.compileErrors : null;
    const curFile = state.activeFile || '';
    const g = [];
    let dispNum = 1;
    const foldTotal = (id, fallbackCnt = 0, depth = 0) => {
      const ent = state.foldedBlocks instanceof Map ? state.foldedBlocks.get(id) : null;
      if (!ent || depth > 12) return fallbackCnt;
      let t = ent.lineCount || fallbackCnt || 0;
      for (const mm of String(ent.hidden || '').matchAll(/% ▸\[FOLD:(f\d+):(\d+)L\]/g)) {
        t += foldTotal(mm[1], parseInt(mm[2], 10) || 0, depth + 1);
      }
      return t;
    };
    const isReviewMode = Boolean($('studio-shell') && $('studio-shell').classList.contains('in-review'));
    const trueLineMap = new Array(n + 1);
    for (let i = 1; i <= n; i++) {
      const lineTxt = srcLines[i - 1] || '';
      const foldM = lineTxt.match(/% ▸\[FOLD:(f\d+):(\d+)L\]\s*$/);
      const isFolded = Boolean(foldM);
      const myNum = dispNum;
      trueLineMap[i] = myNum;
      dispNum += 1 + (foldM ? foldTotal(foldM[1], parseInt(foldM[2], 10) || 0) : 0);
      const isFoldable = !isFolded && isFoldableLatexLine(lineTxt);
      let cls = 'gl';
      if (state.jumpHighlightLine === i) cls += ' active-jump';
      else if (state.activeLineNum === i) cls += ' cur-line';
      if (isFolded) cls += ' is-folded';
      const errMsg = errMap ? errMap.get(`${curFile}:${myNum}`) || errMap.get(`${curFile}:${i}`) || errMap.get(`*:${myNum}`) || errMap.get(`*:${i}`) : '';
      if (errMsg) cls += ' has-err';
      const revMeta = typeof window.lncGetLineReviewMeta === 'function' ? window.lncGetLineReviewMeta(i) : null;
      const hasRev = Boolean(revMeta && revMeta.count > 0);
      if (hasRev) cls += ' has-rev';
      const revBtn = hasRev
        ? `<button type="button" class="rev-gut-dot" data-rev-line="${i}" style="--rev-c:${revMeta.color}" title="${esc(revMeta.title)}">${revMeta.count}</button>`
        : (isReviewMode ? `<button type="button" class="rev-gut-add" data-rev-add-line="${i}" title="+">+</button>` : '');
      const foldBtn = isFolded
        ? `<button type="button" class="fold-btn" data-fold-line="${i}" title="Déplier">▸</button>`
        : (isFoldable ? `<button type="button" class="fold-btn" data-fold-line="${i}" title="Replier">▾</button>` : '');
      g.push(errMsg
        ? `<div class="${cls}" data-line="${i}" data-true-line="${myNum}" data-err-line="${i}" title="${esc(errMsg)}">${revBtn}${foldBtn}${myNum}</div>`
        : `<div class="${cls}" data-line="${i}" data-true-line="${myNum}">${revBtn}${foldBtn}${myNum}</div>`);
    }
    state.trueLineMap = trueLineMap;
    const maxTrueLine = Math.max(1, dispNum - 1);
    const digits = String(Math.max(3, String(maxTrueLine).length));
    if ($('code-shell')) $('code-shell').style.setProperty('--gutter-digits', digits);
    gut.style.setProperty('--gutter-digits', digits);
    gut.innerHTML = g.join('');
    // Lock scroll position so inserting a newline NEVER pushes the top block upward (only the bottom block descends!)
    if (ed && ed.scrollTop) ed.scrollTop = 0;
    if (shellForLock) shellForLock.scrollTop = lockedScrollTop;
    syncGutterWrapHeights();
    syncWebScroll(true);
    prevRenderedLines = n;
    prevRenderedFile = curFileKey;
    const caretGlideY = lineDelta ? animateCodeLineShift(hl, gut, lineDelta, state.activeLineNum || 1) : 0;
    if (fastSingleLine) scheduleWebOutline();
    else renderWebOutline();
    scheduleWordPageCount();
    updateCustomCaret(fastSingleLine, caretGlideY);
  }

  // Native Single-Scroller (#code-shell) — ZERO JS runs on scroll! Gutter, syntax highlight, textarea & remote cursors scroll together on GPU at 120fps!
  const _edEl = $('code-editor');
  const _shellEl = $('code-shell');
  function syncWebScroll() {
    // No-op: #code-shell is the single native GPU scroll container for gutter + highlight + textarea!
  }
  function ensureCaretVisible(bottomPad = 28) {
    const ed = _edEl || $('code-editor');
    const shell = _shellEl || $('code-shell');
    const hl = $('code-highlight');
    if (ed) {
      if (ed.scrollTop) ed.scrollTop = 0;
      if (ed.scrollLeft) ed.scrollLeft = 0;
    }
    const ln = state.activeLineNum || 1;
    if (!shell || !hl || !hl.children[ln - 1]) return;
    const row = hl.children[ln - 1];
    const top = row.offsetTop;
    const bot = top + row.offsetHeight;
    const topPad = 24;
    if (top < shell.scrollTop + topPad) shell.scrollTop = Math.max(0, top - topPad);
    else if (bot > shell.scrollTop + shell.clientHeight - bottomPad) shell.scrollTop = Math.max(0, bot - shell.clientHeight + bottomPad);
    if (ed && shell.scrollWidth > shell.clientWidth) {
      const pos = ed.selectionStart || 0;
      const lineStart = ed.value.lastIndexOf('\n', pos - 1) + 1;
      const colPx = 10 + (pos - lineStart) * (codeFontSize * 0.605);
      const gutW = $('code-gutter') ? $('code-gutter').offsetWidth : 44;
      const visW = Math.max(80, shell.clientWidth - gutW);
      if (colPx < shell.scrollLeft + 24) shell.scrollLeft = Math.max(0, Math.round(colPx - 24));
      else if (colPx > shell.scrollLeft + visW - 24) shell.scrollLeft = Math.max(0, Math.round(colPx - visW + 24));
    }
  }
  function lineIndexFromClientY(clientY) {
    const hl = $('code-highlight');
    if (!hl || !hl.children.length) return -1;
    const rect = hl.getBoundingClientRect();
    const relY = clientY - rect.top;
    if (relY < 0 || relY > rect.height) return -1;
    const kids = hl.children;
    let lo = 0, hi = kids.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const top = kids[mid].offsetTop;
      const bot = top + kids[mid].offsetHeight;
      if (relY < top) hi = mid - 1;
      else if (relY >= bot) lo = mid + 1;
      else return mid;
    }
    return Math.max(0, Math.min(kids.length - 1, hi));
  }

  // Unified Editor Theme Switcher (Code AND Visual ALWAYS share the exact same light/dark mode!)
  let bootDone = false;
  setTimeout(() => { bootDone = true; }, 0);
  let wordWrapOn = (() => { try { return localStorage.getItem('latexnc_web_word_wrap') !== '0'; } catch (_) { return true; } })();
  function applyWordWrap(on) {
    wordWrapOn = Boolean(on);
    const shell = $('code-shell');
    if (shell) shell.classList.toggle('no-wrap', !wordWrapOn);
    const btn = $('btn-wordwrap-toggle');
    if (btn) btn.classList.toggle('on', wordWrapOn);
    try { localStorage.setItem('latexnc_web_word_wrap', wordWrapOn ? '1' : '0'); } catch (_) {}
    if (!bootDone) return;
    syncGutterWrapHeights();
    syncWebScroll(true);
  }
  function applyEditorTheme(themeName) {
    const t = themeName === 'dark' ? 'dark' : 'light';
    const shell = $('code-shell');
    if (shell) {
      shell.className = `code-shell ed-theme-${t}${wordWrapOn ? '' : ' no-wrap'}`;
    }
    const vis = $('visual-editor');
    if (vis) {
      vis.classList.remove('ed-theme-light', 'ed-theme-dark');
      vis.classList.add(`ed-theme-${t}`);
    }
    const split = $('ed-body-split');
    if (split) {
      split.classList.remove('ed-theme-light', 'ed-theme-dark');
      split.classList.add(`ed-theme-${t}`);
    }
    if ($('ed-theme-sel')) $('ed-theme-sel').value = t;
    try { localStorage.setItem('latexnc_web_ed_theme', t); } catch (_) {}
  }
  applyEditorTheme((() => { try { return localStorage.getItem('latexnc_web_ed_theme') || 'light'; } catch (_) { return 'light'; } })());
  applyWordWrap(wordWrapOn);
  if ($('ed-theme-sel')) $('ed-theme-sel').onchange = (e) => applyEditorTheme(e.target.value);
  if ($('btn-wordwrap-toggle')) $('btn-wordwrap-toggle').onclick = () => applyWordWrap(!wordWrapOn);

  // --- Independent Smooth 60fps Zoom for ALL 3 Panes (Sidebar, Code Editor, PDF Preview) ---
  let sideZoom = (() => { try { return parseFloat(localStorage.getItem('latexnc_web_side_zoom') || '1') || 1; } catch (_) { return 1; } })();
  let codeFontSize = (() => { try { return parseFloat(localStorage.getItem('latexnc_web_code_px') || '12') || 12; } catch (_) { return 12; } })();
  state.pdfZoom = (() => { try { return parseFloat(localStorage.getItem('latexnc_web_pdf_zoom') || '1') || 1; } catch (_) { return 1; } })();

  // Unified wheel zoom factor (smooth, x1.2 speed for BOTH Code and PDF)
  function calcWheelZoomFactor(e) {
    if (!e || !e.deltaY) return 1;
    const raw = Math.abs(e.deltaY);
    // Trackpad pinch emits small deltaY (2-15); mouse wheel emits ~100
    const pct = raw <= 20
      ? Math.min(0.066, Math.max(0.017, raw * 0.0054))
      : Math.min(0.09, Math.max(0.048, raw * 0.00072));
    return e.deltaY < 0 ? (1 + pct) : (1 / (1 + pct));
  }

  function applySideZoom(z) {
    sideZoom = Math.max(0.75, Math.min(1.5, +z.toFixed(3)));
    $('side-files').style.zoom = String(sideZoom);
    if ($('side-outline')) $('side-outline').style.zoom = String(sideZoom);
    $('side-zoom-lbl').textContent = `${Math.round(sideZoom * 100)}%`;
    try { localStorage.setItem('latexnc_web_side_zoom', String(sideZoom)); } catch (_) {}
  }

  // Continuous Zero-Saccade Optical GPU Code Zoom (120fps smooth rAF scale during gesture -> crisp --ed-size settle!)
  let codeZoomRaf = 0;
  let codeZoomTargetPx = codeFontSize;
  let codeZoomVisualPx = codeFontSize;
  let codeZoomBasePx = codeFontSize;
  let codeZoomSaveTimer = null;
  let lastAppliedCodePx = 0;
  let codeZoomUseGpu = false;
  let codeZoomStartScrollTop = 0;
  let codeZoomAnchorY = 0;
  let codeZoomOriginY = 0;
  let codeZoomAnchorLineIdx = -1;
  let codeZoomAnchorLineTop = 0;
  let codeZoomAnchorLineFrac = 0;

  function commitCodeZoom(px, fromBoot = false) {
    codeFontSize = Math.max(8.5, Math.min(26, +px.toFixed(2)));
    codeZoomTargetPx = codeFontSize;
    codeZoomVisualPx = codeFontSize;
    codeZoomBasePx = codeFontSize;
    lastAppliedCodePx = codeFontSize;
    $('code-zoom-lbl').textContent = `${Math.round((codeFontSize / 12) * 100)}%`;
    const shell = _shellEl || $('code-shell');
    if (shell) shell.style.setProperty('--ed-size', `${codeFontSize}px`);
    if (fromBoot) return;
    try { localStorage.setItem('latexnc_web_code_px', String(codeFontSize)); } catch (_) {}
    syncGutterWrapHeights();
    if (bootDone) renderRemoteCursors();
  }

  function settleCodeZoom() {
    clearTimeout(codeZoomSaveTimer);
    codeZoomSaveTimer = null;
    if (codeZoomRaf) { cancelAnimationFrame(codeZoomRaf); codeZoomRaf = 0; }
    if (!isCodeZooming) return;
    const shell = _shellEl || $('code-shell');
    const inner = $('code-scroll-inner');
    const hl = $('code-highlight');
    const finalPx = Math.max(8.5, Math.min(26, +(Math.round(codeZoomTargetPx * 4) / 4).toFixed(2)));
    const ratio = codeZoomBasePx > 0 ? (finalPx / codeZoomBasePx) : 1;
    const curScrollTop = shell ? shell.scrollTop : codeZoomStartScrollTop;
    let visAnchorY = null;
    if (codeZoomUseGpu && codeZoomAnchorLineIdx >= 0) {
      visAnchorY = codeZoomOriginY + (codeZoomAnchorLineTop - codeZoomOriginY) * ratio - curScrollTop;
    }
    codeFontSize = finalPx;
    codeZoomVisualPx = finalPx;
    codeZoomBasePx = finalPx;
    lastAppliedCodePx = finalPx;
    $('code-zoom-lbl').textContent = `${Math.round((codeFontSize / 12) * 100)}%`;
    if (inner) {
      inner.style.transform = '';
      inner.style.transformOrigin = '';
    }
    if (shell) {
      shell.style.setProperty('--ed-size', `${finalPx}px`);
      if (Math.abs(ratio - 1) > 0.0005) {
        if (codeZoomStartScrollTop <= 2 && ratio <= 1) {
          shell.scrollTop = 0;
        } else if (visAnchorY !== null && hl && hl.children[codeZoomAnchorLineIdx]) {
          const row = hl.children[codeZoomAnchorLineIdx];
          const newDocY = row.offsetTop + codeZoomAnchorLineFrac * row.offsetHeight;
          shell.scrollTop = Math.max(0, Math.round(newDocY - visAnchorY));
        } else {
          shell.scrollTop = Math.max(0, Math.round(codeZoomOriginY * ratio + (codeZoomStartScrollTop - codeZoomOriginY)));
        }
      }
      shell.classList.remove('zooming');
    }
    isCodeZooming = false;
    codeZoomUseGpu = false;
    codeZoomAnchorLineIdx = -1;
    try { localStorage.setItem('latexnc_web_code_px', String(codeFontSize)); } catch (_) {}
    syncGutterWrapHeights();
    if (bootDone) renderRemoteCursors();
  }

  function stepCodeZoom() {
    const diff = codeZoomTargetPx - codeZoomVisualPx;
    if (Math.abs(diff) < 0.015) {
      codeZoomVisualPx = codeZoomTargetPx;
      codeZoomRaf = 0;
    } else {
      codeZoomVisualPx += diff * 0.36;
      codeZoomRaf = requestAnimationFrame(stepCodeZoom);
    }
    $('code-zoom-lbl').textContent = `${Math.round((codeZoomVisualPx / 12) * 100)}%`;
    const shell = _shellEl || $('code-shell');
    const inner = $('code-scroll-inner');
    if (codeZoomUseGpu && inner && codeZoomBasePx > 0) {
      const ratio = codeZoomVisualPx / codeZoomBasePx;
      let originY = codeZoomStartScrollTop + codeZoomAnchorY;
      if (ratio < 0.999) {
        const maxOrigin = codeZoomStartScrollTop / Math.max(0.001, 1 - ratio);
        originY = Math.min(originY, maxOrigin);
      }
      codeZoomOriginY = Math.max(0, originY);
      inner.style.transformOrigin = `0px ${codeZoomOriginY.toFixed(1)}px`;
      inner.style.transform = Math.abs(ratio - 1) < 0.0005 ? '' : `scale(${ratio.toFixed(5)})`;
    } else if (shell) {
      const nextPx = +codeZoomVisualPx.toFixed(2);
      if (nextPx !== lastAppliedCodePx) {
        const anchorLine = lastAppliedCodePx > 0 ? (shell.scrollTop / (lastAppliedCodePx * 1.52)) : 0;
        lastAppliedCodePx = nextPx;
        shell.style.setProperty('--ed-size', `${nextPx}px`);
        shell.scrollTop = Math.max(0, Math.round(anchorLine * nextPx * 1.52));
      }
    }
  }

  function applyCodeZoom(px, clientY = null) {
    const shell = _shellEl || $('code-shell');
    const inner = $('code-scroll-inner');
    const hl = $('code-highlight');
    codeZoomTargetPx = Math.max(8.5, Math.min(26, px));
    if (shell) {
      if (clientY !== null) {
        const r = shell.getBoundingClientRect();
        codeZoomAnchorY = Math.max(0, Math.min(shell.clientHeight, clientY - r.top));
      } else if (!isCodeZooming) {
        codeZoomAnchorY = (shell.clientHeight || 400) * 0.35;
      }
    }
    if (!isCodeZooming) {
      isCodeZooming = true;
      if (wrapSyncRaf) { cancelAnimationFrame(wrapSyncRaf); wrapSyncRaf = 0; }
      codeZoomBasePx = codeFontSize || 12;
      codeZoomVisualPx = codeZoomBasePx;
      codeZoomStartScrollTop = shell ? shell.scrollTop : 0;
      codeZoomOriginY = codeZoomStartScrollTop + codeZoomAnchorY;
      codeZoomUseGpu = Boolean(inner && inner.offsetHeight > 0 && inner.offsetHeight <= 14000);
      codeZoomAnchorLineIdx = -1;
      if (codeZoomUseGpu && shell && hl && hl.children.length) {
        const r = shell.getBoundingClientRect();
        const idx = lineIndexFromClientY(r.top + codeZoomAnchorY);
        if (idx >= 0 && hl.children[idx]) {
          const row = hl.children[idx];
          const docY = codeZoomStartScrollTop + codeZoomAnchorY;
          codeZoomAnchorLineIdx = idx;
          codeZoomAnchorLineTop = docY;
          codeZoomAnchorLineFrac = Math.max(0, Math.min(1, (docY - row.offsetTop) / Math.max(1, row.offsetHeight)));
        }
      }
      if (shell) shell.classList.add('zooming');
    }
    if (!codeZoomRaf) codeZoomRaf = requestAnimationFrame(stepCodeZoom);
    clearTimeout(codeZoomSaveTimer);
    codeZoomSaveTimer = setTimeout(settleCodeZoom, 155);
  }

  let pdfZoomRaf = 0;
  let pdfIsZooming = false;
  let pdfZoomTarget = state.pdfZoom;
  let pdfZoomBase = state.pdfZoom;
  let pdfZoomVisual = state.pdfZoom;
  let pdfZoomUseGpu = false;
  let pdfZoomStartTop = 0;
  let pdfZoomStartLeft = 0;
  let pdfZoomViewW = 600;
  let pdfZoomViewH = 600;
  let pdfZoomAnchorIdx = 0;
  let pdfZoomRelX = 0.5;
  let pdfZoomRelY = 0.5;
  let pdfZoomOriginX = 0;
  let pdfZoomOriginY = 0;
  let pdfZoomCrispTimer = null;
  let pdfZoomSaveTimer = null;
  let pdfScrollRenderTimer = null;
  let pdfTextIdleHandle = 0;
  let pdfCrispSeq = 0;
  let activePdfRenderTask = null;
  let activePdfRenderIdx = -1;
  let pdfRenderRunning = false;
  let pdfRenderRescan = false;
  let pdfZoomAnchorX = null;
  let pdfZoomAnchorY = null;
  let pdfSettleAnim = null;

  function cancelPdfSettleAnim() {
    const wrap = $('pdf-pages-wrap');
    if (wrap) wrap.classList.remove('settling');
    if (pdfSettleAnim) {
      try { pdfSettleAnim.cancel(); } catch (_) {}
      pdfSettleAnim = null;
    }
  }

  function cancelActivePdfRenders() {
    ++pdfCrispSeq;
    pdfRenderRescan = false;
    if (pdfTextIdleHandle) {
      if (typeof cancelIdleCallback === 'function') cancelIdleCallback(pdfTextIdleHandle);
      else clearTimeout(pdfTextIdleHandle);
      pdfTextIdleHandle = 0;
    }
    if (activePdfRenderTask) {
      try { activePdfRenderTask.cancel(); } catch (_) {}
      activePdfRenderTask = null;
    }
    activePdfRenderIdx = -1;
  }

  function recomputePdfPrefixSums() {
    const cards = state.pdfCards || [];
    let acc = 0;
    for (let i = 0; i < cards.length; i++) {
      cards[i]._sumFitHBefore = acc;
      acc += (cards[i]._fitH || 842);
    }
  }

  function getPdfCardTop(card, z) {
    return 18 + (card._sumFitHBefore || 0) * z + ((card._pageNum || 1) - 1) * 16;
  }

  function getPdfCardHeight(card, z) {
    return (card._fitH || 842) * z;
  }

  // O(log N) pure-arithmetic visible page range lookup (ZERO DOM reads, ZERO reflows!)
  function getVisiblePdfRange(z = state.pdfZoom) {
    const wrap = $('pdf-pages-wrap');
    const cards = state.pdfCards || [];
    if (!wrap || !cards.length) return { first: 0, last: -1, center: 0 };
    const zoom = z || 1;
    const viewTop = wrap.scrollTop;
    const viewH = wrap.clientHeight || 600;
    const viewBot = viewTop + viewH;
    const viewMid = viewTop + viewH * 0.4;

    let lo = 0, hi = cards.length - 1, first = cards.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const c = cards[mid];
      const bot = getPdfCardTop(c, zoom) + getPdfCardHeight(c, zoom);
      if (bot >= viewTop) { first = mid; hi = mid - 1; }
      else lo = mid + 1;
    }
    let last = first;
    while (last + 1 < cards.length && getPdfCardTop(cards[last + 1], zoom) <= viewBot) last++;

    let center = first;
    let bestDist = Infinity;
    for (let i = first; i <= last; i++) {
      const c = cards[i];
      const d = Math.abs(getPdfCardTop(c, zoom) + getPdfCardHeight(c, zoom) * 0.5 - viewMid);
      if (d < bestDist) { bestDist = d; center = i; }
    }
    return { first, last, center };
  }

  async function ensurePdfCardTextLayer(card, page, vp) {
    if (!card || card._textBuilt || !card._textLayer) return;
    const p = card._pageNum;
    const pdfjsLib = window.pdfjsLib;
    try {
      const tc = await page.getTextContent();
      if (!card.isConnected) return;
      const pageH = card._baseH || 842;
      const tItems = [];
      for (const it of (tc.items || [])) {
        if (!it.str || !it.str.trim()) continue;
        const rawTx = it.transform || [1, 0, 0, 1, 0, 0];
        const x = rawTx[4];
        const y = pageH - rawTx[5];
        const h = Math.max(8, Math.hypot(rawTx[2], rawTx[3]) || it.height || 10);
        const w = Math.max(4, it.width || (it.str.length * h * 0.5));
        tItems.push({ str: it.str, x, y, w, h });
      }
      state.pdfPageTexts.set(p, tItems);
      scheduleWordPageCount();

      card.style.setProperty('--total-scale-factor', String(card._curScale || vp.scale || 1));
      if (pdfjsLib && typeof pdfjsLib.TextLayer === 'function') {
        card._textLayer.innerHTML = '';
        const tl = new pdfjsLib.TextLayer({
          textContentSource: tc,
          container: card._textLayer,
          viewport: vp,
        });
        await tl.render();
        if (!card.isConnected) return;
        card._textLayerInst = tl;
        card._textScale = vp.scale;
      }
      card._textBuilt = true;
    } catch (_) {}
  }

  // Two-Phase Virtualized PDF Renderer:
  // Phase 1: Canvases only (visible pages center-out, then buffer) — offscreen swap = zero flash, never cancels a still-visible page mid-scroll!
  // Phase 2: Idle text-layer pass (requestIdleCallback) — zero DOM stutter spikes while scrolling!
  function scheduleIdlePdfTextLayers(seq) {
    if (pdfTextIdleHandle) {
      if (typeof cancelIdleCallback === 'function') cancelIdleCallback(pdfTextIdleHandle);
      else clearTimeout(pdfTextIdleHandle);
      pdfTextIdleHandle = 0;
    }
    const run = async () => {
      pdfTextIdleHandle = 0;
      const pdf = state.pdfDoc;
      const wrap = $('pdf-pages-wrap');
      const cards = state.pdfCards || [];
      if (!pdf || !wrap || wrap.style.display === 'none' || !cards.length) return;
      if (seq !== pdfCrispSeq || pdfIsZooming || wrap.classList.contains('zooming')) return;
      const { first, last, center } = getVisiblePdfRange(state.pdfZoom);
      const lo = cards.length <= 20 ? 0 : Math.max(0, first - 2);
      const hi = cards.length <= 20 ? (cards.length - 1) : Math.min(cards.length - 1, last + 4);
      const order = [];
      for (let i = lo; i <= hi; i++) order.push(i);
      order.sort((a, b) => Math.abs(a - center) - Math.abs(b - center));
      for (const idx of order) {
        if (seq !== pdfCrispSeq || pdfIsZooming || wrap.classList.contains('zooming')) return;
        const card = cards[idx];
        if (!card || !card._pageNum) continue;
        const curScale = (card._fitBase || 1) * state.pdfZoom;
        const needsUpdate = card._textBuilt && card._textLayerInst
          && typeof card._textLayerInst.update === 'function'
          && Math.abs((card._textScale || 0) - curScale) / Math.max(0.01, curScale) > 0.02;
        if (card._textBuilt && !needsUpdate) continue;
        try {
          const page = await pdf.getPage(card._pageNum);
          if (seq !== pdfCrispSeq || pdfIsZooming || wrap.classList.contains('zooming')) return;
          card._curScale = curScale;
          const vp = page.getViewport({ scale: curScale });
          if (needsUpdate) {
            card.style.setProperty('--total-scale-factor', String(curScale));
            card._textLayerInst.update({ viewport: vp });
            card._textScale = curScale;
          } else {
            await ensurePdfCardTextLayer(card, page, vp);
          }
        } catch (_) {}
        if (seq !== pdfCrispSeq || pdfIsZooming) return;
        await new Promise((r) => setTimeout(r, 8));
      }
    };
    if (typeof requestIdleCallback === 'function') {
      pdfTextIdleHandle = requestIdleCallback(() => { run(); }, { timeout: 220 });
    } else {
      pdfTextIdleHandle = setTimeout(run, 32);
    }
  }

  async function renderVisiblePdfPages(forceCrisp = false) {
    const pdf = state.pdfDoc;
    const wrap = $('pdf-pages-wrap');
    const cards = state.pdfCards || [];
    if (!pdf || !wrap || wrap.style.display === 'none' || !cards.length) return;
    if (pdfIsZooming || wrap.classList.contains('zooming')) return;

    const getRange = () => {
      const r = getVisiblePdfRange(state.pdfZoom);
      const buf = cards.length <= 12 ? cards.length : (cards.length <= 35 ? 4 : 3);
      return {
        first: r.first,
        last: r.last,
        center: r.center,
        lo: Math.max(0, r.first - buf),
        hi: Math.min(cards.length - 1, r.last + buf),
      };
    };

    if (pdfRenderRunning && !forceCrisp) {
      const { lo, hi } = getRange();
      if (activePdfRenderIdx >= lo && activePdfRenderIdx <= hi) {
        // Keep current visible page render alive; rescan immediately when it finishes!
        pdfRenderRescan = true;
        return;
      }
    }

    cancelActivePdfRenders();
    const seq = pdfCrispSeq;
    pdfRenderRunning = true;

    try {
      const rawDpr = Math.min(2, window.devicePixelRatio || 1);
      const MAX_CANVAS_PIXELS = 10_000_000;

      do {
        pdfRenderRescan = false;
        const { first, last, center, lo, hi } = getRange();

        // Keep VRAM bounded on large PDFs without evicting pages near the viewport
        if (cards.length > 20) {
          const keepDist = 14;
          for (let i = 0; i < cards.length; i++) {
            if (Math.abs(i - center) > keepDist) {
              const c = cards[i]._canvas;
              if (c && c.width > 0) {
                c.width = 0;
                c.height = 0;
                cards[i]._renderedScale = 0;
                cards[i].classList.remove('rendered');
              }
            }
          }
        }

        // Render visible pages FIRST (center-out), then prefetch buffer pages
        const visOrder = [];
        const bufOrder = [];
        for (let i = lo; i <= hi; i++) {
          if (i >= first && i <= last) visOrder.push(i);
          else bufOrder.push(i);
        }
        visOrder.sort((a, b) => Math.abs(a - center) - Math.abs(b - center));
        bufOrder.sort((a, b) => Math.abs(a - center) - Math.abs(b - center));
        const order = visOrder.concat(bufOrder);

        for (const idx of order) {
          if (seq !== pdfCrispSeq || pdfIsZooming || wrap.classList.contains('zooming')) return;
          const card = cards[idx];
          if (!card || !card._pageNum || !card._canvas) continue;
          const targetScale = (card._fitBase || 1) * state.pdfZoom;
          const c = card._canvas;
          const scaleClose = c.width > 0 && card._renderedScale > 0
            && Math.abs(card._renderedScale - targetScale) / targetScale < 0.02;
          if (card._textBuilt) {
            card.style.setProperty('--total-scale-factor', String(targetScale));
          }
          if (scaleClose) continue;

          try {
            activePdfRenderIdx = idx;
            const page = await pdf.getPage(card._pageNum);
            if (seq !== pdfCrispSeq || pdfIsZooming || wrap.classList.contains('zooming')) return;

            if (!card._sizeVerified) {
              const actualBase = page.getViewport({ scale: 1 });
              card._sizeVerified = true;
              if (Math.abs(actualBase.width - card._baseW) > 1 || Math.abs(actualBase.height - card._baseH) > 1) {
                card._baseW = actualBase.width;
                card._baseH = actualBase.height;
                card._fitBase = (card._containerW || 600) / actualBase.width;
                card._fitW = actualBase.width * card._fitBase;
                card._fitH = actualBase.height * card._fitBase;
                card.style.setProperty('--pw', `${card._fitW.toFixed(2)}px`);
                card.style.setProperty('--ph', `${card._fitH.toFixed(2)}px`);
                recomputePdfPrefixSums();
              }
            }

            const curScale = (card._fitBase || 1) * state.pdfZoom;
            card._curScale = curScale;
            const vp = page.getViewport({ scale: curScale });
            const effDpr = Math.max(0.75, Math.min(rawDpr, Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, vp.width * vp.height))));
            const off = document.createElement('canvas');
            off.width = Math.max(1, Math.round(vp.width * effDpr));
            off.height = Math.max(1, Math.round(vp.height * effDpr));
            const octx = off.getContext('2d', { alpha: false });
            octx.fillStyle = '#ffffff';
            octx.fillRect(0, 0, off.width, off.height);
            octx.scale(effDpr, effDpr);
            const task = page.render({ canvasContext: octx, viewport: vp });
            activePdfRenderTask = task;
            await task.promise;
            if (activePdfRenderTask === task) activePdfRenderTask = null;
            activePdfRenderIdx = -1;
            if (seq !== pdfCrispSeq || pdfIsZooming || wrap.classList.contains('zooming')) return;
            c.width = off.width;
            c.height = off.height;
            c.getContext('2d', { alpha: false }).drawImage(off, 0, 0);
            card._renderedScale = curScale;
            card.classList.add('rendered');
          } catch (_) {
            activePdfRenderTask = null;
            activePdfRenderIdx = -1;
          }
          await new Promise((r) => requestAnimationFrame(r));
          if (pdfRenderRescan) break;
        }
      } while (pdfRenderRescan && seq === pdfCrispSeq && !pdfIsZooming);

      if (seq === pdfCrispSeq && !pdfIsZooming) {
        scheduleIdlePdfTextLayers(seq);
      }
    } finally {
      if (seq === pdfCrispSeq) {
        pdfRenderRunning = false;
        activePdfRenderIdx = -1;
      }
    }
  }

  function scheduleVisiblePdfRender(immediate = false) {
    clearTimeout(pdfScrollRenderTimer);
    pdfScrollRenderTimer = setTimeout(() => renderVisiblePdfPages(false), immediate ? 35 : 110);
  }

  function settlePdfZoom() {
    clearTimeout(pdfZoomCrispTimer);
    pdfZoomCrispTimer = null;
    if (pdfZoomRaf) { cancelAnimationFrame(pdfZoomRaf); pdfZoomRaf = 0; }
    const wrap = $('pdf-pages-wrap');
    const inner = $('pdf-pages-inner');
    const cards = state.pdfCards || [];
    const finalZ = Math.max(0.5, Math.min(2.6, +pdfZoomTarget.toFixed(4)));
    state.pdfZoom = finalZ;
    pdfZoomBase = finalZ;
    pdfZoomVisual = finalZ;
    $('pdf-zoom-lbl').textContent = `${Math.round(finalZ * 100)}%`;
    try { localStorage.setItem('latexnc_web_pdf_zoom', String(finalZ)); } catch (_) {}

    if (wrap && wrap.style.display !== 'none' && cards.length) {
      cancelPdfSettleAnim();
      const anchor = cards[pdfZoomAnchorIdx] || cards[0];
      const beforeRect = (anchor && pdfIsZooming) ? anchor.getBoundingClientRect() : null;
      if (inner) {
        inner.style.transform = '';
        inner.style.transformOrigin = '';
      }
      wrap.style.setProperty('--pdf-z', String(finalZ));
      if (anchor && pdfIsZooming) {
        const ax = pdfZoomAnchorX !== null ? pdfZoomAnchorX : pdfZoomViewW * 0.5;
        const ay = pdfZoomAnchorY !== null ? pdfZoomAnchorY : pdfZoomViewH * 0.5;
        const nextCardTop = getPdfCardTop(anchor, finalZ);
        const nextCardH = getPdfCardHeight(anchor, finalZ);
        const nextCardW = (anchor._fitW || 595) * finalZ;
        const nextCardLeft = Math.max(16, (pdfZoomViewW - nextCardW) * 0.5);
        wrap.scrollTop = Math.max(0, Math.round(nextCardTop + pdfZoomRelY * nextCardH - ay));
        wrap.scrollLeft = Math.max(0, Math.round(nextCardLeft + pdfZoomRelX * nextCardW - ax));
      }
      for (let i = 0; i < cards.length; i++) {
        const card = cards[i];
        const curScale = (card._fitBase || 1) * finalZ;
        card._curScale = curScale;
        if (card._textBuilt) card.style.setProperty('--total-scale-factor', String(curScale));
      }
      wrap.classList.add('settling');
      wrap.classList.remove('zooming');
      let startedGlide = false;
      if (beforeRect && anchor && inner && typeof inner.animate === 'function') {
        const afterRect = anchor.getBoundingClientRect();
        const dx = beforeRect.left - afterRect.left;
        const dy = beforeRect.top - afterRect.top;
        const dist = Math.hypot(dx, dy);
        if (dist > 1.5 && Math.abs(dx) < 600 && Math.abs(dy) < 400) {
          try {
            // Keep GPU compositor layer promoted & defer heavy PDF.js canvas/text work until glide finishes (zero frame drops!)
            const dur = Math.round(Math.min(320, Math.max(200, 180 + dist * 0.45)));
            const anim = inner.animate(
              [
                { transform: `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0)` },
                { transform: 'translate3d(0, 0, 0)' },
              ],
              { duration: dur, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', composite: 'replace' },
            );
            pdfSettleAnim = anim;
            startedGlide = true;
            anim.onfinish = () => {
              if (pdfSettleAnim === anim) pdfSettleAnim = null;
              wrap.classList.remove('settling');
              if (!pdfIsZooming) renderVisiblePdfPages(true);
            };
            anim.oncancel = () => {
              if (pdfSettleAnim === anim) pdfSettleAnim = null;
              wrap.classList.remove('settling');
            };
          } catch (_) {
            wrap.classList.remove('settling');
          }
        }
      }
      pdfIsZooming = false;
      pdfZoomUseGpu = false;
      pdfZoomAnchorX = null;
      pdfZoomAnchorY = null;
      if (typeof updateCurrentPdfPageIndicator === 'function') updateCurrentPdfPageIndicator();
      if (!startedGlide) {
        wrap.classList.remove('settling');
        renderVisiblePdfPages(true);
      }
      return;
    }
    pdfIsZooming = false;
    pdfZoomUseGpu = false;
    pdfZoomAnchorX = null;
    pdfZoomAnchorY = null;
    if (typeof updateCurrentPdfPageIndicator === 'function') updateCurrentPdfPageIndicator();
    renderVisiblePdfPages(true);
  }

  function commitPdfZoom(z) {
    const next = Math.max(0.5, Math.min(2.6, +z.toFixed(4)));
    pdfZoomVisual = next;
    $('pdf-zoom-lbl').textContent = `${Math.round(next * 100)}%`;
    const wrap = $('pdf-pages-wrap');
    const inner = $('pdf-pages-inner');
    if (wrap && wrap.style.display !== 'none') {
      const cards = state.pdfCards || [];
      if (cards.length) {
        if (pdfZoomUseGpu && inner && pdfZoomBase > 0) {
          const ratio = next / pdfZoomBase;
          let ox = pdfZoomOriginX;
          let oy = pdfZoomOriginY;
          if (ratio < 0.999) {
            const inv = Math.max(0.001, 1 - ratio);
            oy = Math.min(oy, pdfZoomStartTop / inv);
            const innerW = inner.offsetWidth || pdfZoomViewW;
            if (pdfZoomStartLeft <= 2) {
              // Keep horizontally centered PDF pages centered while zooming out (zero leftward drift!)
              ox = innerW * 0.5;
            } else if (innerW * ratio <= pdfZoomViewW) {
              ox = pdfZoomStartLeft + pdfZoomViewW * 0.5;
            }
          }
          inner.style.transformOrigin = `${Math.max(0, ox).toFixed(1)}px ${Math.max(0, oy).toFixed(1)}px`;
          inner.style.transform = Math.abs(ratio - 1) < 0.0005 ? '' : `scale(${ratio.toFixed(5)})`;
        } else {
          state.pdfZoom = next;
          const anchor = cards[pdfZoomAnchorIdx] || cards[0];
          const ax = pdfZoomAnchorX !== null ? pdfZoomAnchorX : pdfZoomViewW * 0.5;
          const ay = pdfZoomAnchorY !== null ? pdfZoomAnchorY : pdfZoomViewH * 0.5;
          wrap.style.setProperty('--pdf-z', String(next));
          const nextCardTop = getPdfCardTop(anchor, next);
          const nextCardH = getPdfCardHeight(anchor, next);
          const nextCardW = (anchor._fitW || 595) * next;
          const nextCardLeft = Math.max(16, (pdfZoomViewW - nextCardW) * 0.5);
          wrap.scrollTop = Math.max(0, Math.round(nextCardTop + pdfZoomRelY * nextCardH - ay));
          wrap.scrollLeft = Math.max(0, Math.round(nextCardLeft + pdfZoomRelX * nextCardW - ax));
        }
      } else if (state.pdfBytes) {
        state.pdfZoom = next;
        renderPdfWithPdfJs(state.pdfBytes);
      }
    } else if ($('pdf-frame-wrap').style.display === 'block') {
      state.pdfZoom = next;
      const fr = $('pdf-frame');
      fr.style.transform = state.pdfZoom === 1 ? '' : `scale(${state.pdfZoom})`;
      fr.style.width = state.pdfZoom === 1 ? '100%' : `${(100 / state.pdfZoom).toFixed(2)}%`;
      fr.style.height = state.pdfZoom === 1 ? '100%' : `${(100 / state.pdfZoom).toFixed(2)}%`;
    }
  }

  function stepPdfZoom() {
    const diff = pdfZoomTarget - pdfZoomVisual;
    if (Math.abs(diff) < 0.002) {
      pdfZoomRaf = 0;
      commitPdfZoom(pdfZoomTarget);
      return;
    }
    commitPdfZoom(pdfZoomVisual + diff * 0.40);
    pdfZoomRaf = requestAnimationFrame(stepPdfZoom);
  }

  function applyPdfZoom(z, clientX = null, clientY = null, directTouch = false) {
    const wrap = $('pdf-pages-wrap');
    const inner = $('pdf-pages-inner');
    const cards = state.pdfCards || [];
    pdfZoomTarget = Math.max(0.5, Math.min(2.6, z));
    if (wrap && wrap.style.display !== 'none' && cards.length) {
      if (clientX !== null && clientY !== null) {
        const r = wrap.getBoundingClientRect();
        pdfZoomAnchorX = Math.max(0, Math.min(wrap.clientWidth, clientX - r.left));
        pdfZoomAnchorY = Math.max(0, Math.min(wrap.clientHeight, clientY - r.top));
      } else if (!pdfIsZooming) {
        pdfZoomAnchorX = (wrap.clientWidth || 600) * 0.5;
        pdfZoomAnchorY = (wrap.clientHeight || 600) * 0.45;
      }
      if (!pdfIsZooming) {
        cancelPdfSettleAnim();
        pdfIsZooming = true;
        cancelActivePdfRenders();
        pdfZoomBase = state.pdfZoom || 1;
        pdfZoomVisual = pdfZoomBase;
        pdfZoomStartTop = wrap.scrollTop;
        pdfZoomStartLeft = wrap.scrollLeft;
        pdfZoomViewW = wrap.clientWidth || 600;
        pdfZoomViewH = wrap.clientHeight || 600;
        const ax = pdfZoomAnchorX !== null ? pdfZoomAnchorX : pdfZoomViewW * 0.5;
        const ay = pdfZoomAnchorY !== null ? pdfZoomAnchorY : pdfZoomViewH * 0.5;
        const { center } = getVisiblePdfRange(pdfZoomBase);
        pdfZoomAnchorIdx = center;
        const anchor = cards[center] || cards[0];
        const prevCardTop = getPdfCardTop(anchor, pdfZoomBase);
        const prevCardH = Math.max(1, getPdfCardHeight(anchor, pdfZoomBase));
        const prevCardW = Math.max(1, (anchor._fitW || 595) * pdfZoomBase);
        const prevCardLeft = Math.max(16, (pdfZoomViewW - prevCardW) * 0.5);
        pdfZoomRelY = (pdfZoomStartTop + ay - prevCardTop) / prevCardH;
        pdfZoomRelX = (pdfZoomStartLeft + ax - prevCardLeft) / prevCardW;
        pdfZoomOriginX = pdfZoomStartLeft + ax;
        pdfZoomOriginY = pdfZoomStartTop + ay;
        pdfZoomUseGpu = Boolean(inner && inner.offsetHeight > 0 && inner.offsetHeight <= 14000);
        wrap.classList.add('zooming');
      }
      if (directTouch) {
        if (pdfZoomRaf) { cancelAnimationFrame(pdfZoomRaf); pdfZoomRaf = 0; }
        commitPdfZoom(pdfZoomTarget);
      } else if (!pdfZoomRaf) {
        pdfZoomRaf = requestAnimationFrame(stepPdfZoom);
      }
      clearTimeout(pdfZoomCrispTimer);
      pdfZoomCrispTimer = setTimeout(settlePdfZoom, directTouch ? 180 : 140);
      return;
    }
    if (!pdfZoomRaf) pdfZoomRaf = requestAnimationFrame(stepPdfZoom);
  }
  applySideZoom(sideZoom);
  commitCodeZoom(codeFontSize, true);
  $('pdf-zoom-lbl').textContent = `${Math.round(state.pdfZoom * 100)}%`;

  $('btn-side-zout').onclick = () => applySideZoom(sideZoom / 1.096);
  $('btn-side-zin').onclick = () => applySideZoom(sideZoom * 1.096);
  $('btn-code-zout').onclick = () => applyCodeZoom(codeZoomTargetPx / 1.096);
  $('btn-code-zin').onclick = () => applyCodeZoom(codeZoomTargetPx * 1.096);
  $('ed-sidebar').addEventListener('wheel', (e) => {
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); applySideZoom(sideZoom * calcWheelZoomFactor(e)); }
  }, { passive: false });
  $('code-shell').addEventListener('wheel', (e) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      applyCodeZoom(codeZoomTargetPx * calcWheelZoomFactor(e), e.clientY);
    } else if (isCodeZooming) {
      settleCodeZoom();
    }
  }, { passive: false });
  $('code-shell').addEventListener('mousedown', () => { if (isCodeZooming) settleCodeZoom(); }, { passive: true });
  $('ed-pdf-col').addEventListener('wheel', (e) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      applyPdfZoom(pdfZoomTarget * calcWheelZoomFactor(e), e.clientX, e.clientY);
    } else if (pdfIsZooming) {
      settlePdfZoom();
    }
  }, { passive: false });

  // Mobile / Tablet 2-finger Touch Pinch-to-Zoom ONLY on PDF Preview (never on Code Editor, never traps outer browser viewport!)
  (() => {
    const preventOuterGesture = (e) => { e.preventDefault(); };
    document.addEventListener('gesturestart', preventOuterGesture, { passive: false });
    document.addEventListener('gesturechange', preventOuterGesture, { passive: false });
    document.addEventListener('gestureend', preventOuterGesture, { passive: false });
    // Prevent 2-finger browser pinch-zoom anywhere outside PDF so toolbars/buttons can NEVER get zoomed off-screen
    document.addEventListener('touchmove', (e) => {
      if (e.touches && e.touches.length >= 2) e.preventDefault();
    }, { passive: false });

    const pdfCol = $('ed-pdf-col');
    if (pdfCol) {
      let startDist = 0;
      let startVal = 1;
      let pinching = false;
      pdfCol.addEventListener('touchstart', (e) => {
        if (e.touches && e.touches.length === 2) {
          e.preventDefault();
          const t0 = e.touches[0], t1 = e.touches[1];
          startDist = Math.max(10, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
          startVal = pdfIsZooming ? (pdfZoomVisual || state.pdfZoom || 1) : (state.pdfZoom || 1);
          pinching = true;
        }
      }, { passive: false });
      pdfCol.addEventListener('touchmove', (e) => {
        if (!pinching || !e.touches || e.touches.length !== 2) return;
        e.preventDefault();
        const t0 = e.touches[0], t1 = e.touches[1];
        const dist = Math.max(10, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
        const midX = (t0.clientX + t1.clientX) * 0.5;
        const midY = (t0.clientY + t1.clientY) * 0.5;
        applyPdfZoom(startVal * (dist / startDist), midX, midY, true);
      }, { passive: false });
      const endPinch = (e) => {
        if (pinching && (!e.touches || e.touches.length < 2)) {
          pinching = false;
        }
      };
      pdfCol.addEventListener('touchend', endPinch, { passive: true });
      pdfCol.addEventListener('touchcancel', endPinch, { passive: true });
    }

    // 1-tap reset to 100% zoom when tapping/clicking the % label
    if ($('pdf-zoom-lbl')) {
      $('pdf-zoom-lbl').style.cursor = 'pointer';
      $('pdf-zoom-lbl').title = '100%';
      $('pdf-zoom-lbl').onclick = () => { applyPdfZoom(1); };
    }
    if ($('code-zoom-lbl')) {
      $('code-zoom-lbl').style.cursor = 'pointer';
      $('code-zoom-lbl').title = '100%';
      $('code-zoom-lbl').onclick = () => { applyCodeZoom(12); };
    }
  })();

  // Mobile / Tablet Editor Bottom Navigation Bar (Files / Code / PDF)
  (() => {
    const studio = $('studio-shell');
    const bar = $('mob-ed-bar');
    if (!studio || !bar) return;
    const setMobPane = (pane) => {
      const p = pane === 'files' || pane === 'pdf' || pane === 'ai' ? pane : 'code';
      studio.dataset.mobPane = p;
      bar.querySelectorAll('.mob-ed-tab').forEach((b) => b.classList.toggle('active', b.dataset.mobTab === p));
      if (p === 'ai') {
        studio.classList.add('ai-open');
        if ($('btn-ai-toggle')) $('btn-ai-toggle').classList.add('active');
        if (typeof window.lncEnsureAiReady === 'function') window.lncEnsureAiReady();
      }
      if (p === 'pdf' && state.pdfCards && state.pdfCards.length) {
        requestAnimationFrame(() => renderVisiblePdfPages(false));
      }
    };
    window.lncSetMobPane = setMobPane;
    setMobPane('code');
    bar.querySelectorAll('.mob-ed-tab').forEach((btn) => {
      btn.onclick = () => setMobPane(btn.dataset.mobTab);
    });
    if ($('side-files')) {
      $('side-files').addEventListener('click', (e) => {
        if (window.innerWidth <= 768 && e.target && e.target.closest('.file-row:not(.is-dir)')) {
          setMobPane('code');
        }
      });
    }
  })();

  // --- Horizontal Resizable Splitters + Overleaf Green Collapse Handles ---
  function initWebSplitters() {
    const studio = $('studio-shell');
    const side = $('ed-sidebar');
    const revSide = $('review-left-pane');
    const codeCol = $('ed-code-col');
    const pdfCol = $('ed-pdf-col');
    const sp1 = $('split-side-ed');
    const sp2 = $('split-ed-pdf');
    const foldSide = $('btn-fold-side');
    const foldPdf = $('btn-fold-pdf');

    const getActiveLeft = () => (studio && studio.classList.contains('in-review') && revSide ? revSide : side);

    const chevL = '<svg viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6.5 1.8 3.2 5 6.5 8.2"/></svg>';
    const chevR = '<svg viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3.5 1.8 6.8 5 3.5 8.2"/></svg>';
    let lastSideFold = null;
    let lastPdfFold = null;
    const updateFoldArrows = (force = false) => {
      const activeLeft = getActiveLeft();
      const sFold = Boolean(activeLeft && activeLeft.classList.contains('collapsed'));
      const pFold = pdfCol.classList.contains('collapsed');
      if (force || sFold !== lastSideFold) {
        lastSideFold = sFold;
        foldSide.innerHTML = sFold ? chevR : chevL;
      }
      if (force || pFold !== lastPdfFold) {
        lastPdfFold = pFold;
        foldPdf.innerHTML = pFold ? chevL : chevR;
      }
    };
    window.lncSyncLeftSplitter = () => updateFoldArrows(true);

    try {
      const sw = parseInt(localStorage.getItem('latexnc_web_side_w') || '', 10);
      if (sw >= 150 && sw <= 520) {
        side.style.width = `${sw}px`;
        if (revSide) revSide.style.width = `${Math.max(250, sw)}px`;
      }
      const ep = parseFloat(localStorage.getItem('latexnc_web_ed_pct') || '');
      if (ep >= 15 && ep <= 85) {
        codeCol.style.flex = `${ep} 1 0%`;
        pdfCol.style.flex = `${100 - ep} 1 0%`;
      }
    } catch (_) {}

    foldSide.onpointerdown = (e) => e.stopPropagation();
    foldSide.onclick = (e) => {
      e.stopPropagation();
      const activeLeft = getActiveLeft();
      if (activeLeft) activeLeft.classList.toggle('collapsed');
      updateFoldArrows();
    };
    foldPdf.onpointerdown = (e) => e.stopPropagation();
    foldPdf.onclick = (e) => {
      e.stopPropagation();
      if (codeCol.classList.contains('collapsed')) {
        codeCol.classList.remove('collapsed');
        pdfCol.classList.remove('collapsed');
      } else {
        pdfCol.classList.toggle('collapsed');
      }
      if (pdfCol.classList.contains('collapsed')) codeCol.style.flex = '1 1 100%';
      else {
        const ep = parseFloat(localStorage.getItem('latexnc_web_ed_pct') || '50') || 50;
        codeCol.style.flex = `${ep} 1 0%`;
        pdfCol.style.flex = `${100 - ep} 1 0%`;
      }
      updateFoldArrows();
    };
    updateFoldArrows();

    const startDrag = (splitter, onStart, onFrame, onEnd) => (ev) => {
      if (ev.target.closest('.splitter-toggle')) return;
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      ev.preventDefault();
      const ctx = onStart ? onStart(ev) : {};
      isSplitterDragging = true;
      document.body.classList.add('resizing');
      splitter.classList.add('dragging');
      const pid = ev.pointerId;
      try { if (splitter.setPointerCapture) splitter.setPointerCapture(pid); } catch (_) {}
      let latestX = ev.clientX;
      let rafId = 0;
      let dirty = false;
      const flush = () => {
        rafId = 0;
        if (!dirty) return;
        dirty = false;
        onFrame(latestX, ctx);
      };
      const move = (e) => {
        if (e.pointerId !== undefined && pid !== undefined && e.pointerId !== pid) return;
        latestX = e.clientX;
        dirty = true;
        if (!rafId) rafId = requestAnimationFrame(flush);
      };
      const up = (e) => {
        if (e && e.pointerId !== undefined && pid !== undefined && e.pointerId !== pid) return;
        if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
        if (dirty) { dirty = false; onFrame(latestX, ctx); }
        if (onEnd) onEnd(ctx);
        isSplitterDragging = false;
        document.body.classList.remove('resizing');
        splitter.classList.remove('dragging');
        try { if (splitter.releasePointerCapture) splitter.releasePointerCapture(pid); } catch (_) {}
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        syncGutterWrapHeights();
      };
      window.addEventListener('pointermove', move, { passive: true });
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    };

    sp1.addEventListener('pointerdown', startDrag(
      sp1,
      () => ({
        studioLeft: studio.getBoundingClientRect().left,
        activeLeft: getActiveLeft(),
        savedW: 0,
      }),
      (cx, ctx) => {
        const rawW = Math.round(cx - ctx.studioLeft);
        if (rawW < 65) {
          if (ctx.activeLeft) ctx.activeLeft.classList.add('collapsed');
        } else {
          if (ctx.activeLeft) ctx.activeLeft.classList.remove('collapsed');
          const w = Math.max(180, Math.min(520, rawW));
          if (w !== ctx.savedW) {
            ctx.savedW = w;
            side.style.width = `${w}px`;
            if (revSide) revSide.style.width = `${w}px`;
          }
        }
        updateFoldArrows();
      },
      (ctx) => {
        if (ctx.savedW >= 180) {
          try { localStorage.setItem('latexnc_web_side_w', String(ctx.savedW)); } catch (_) {}
        }
      },
    ));

    sp2.addEventListener('pointerdown', startDrag(
      sp2,
      () => {
        const studioRect = studio.getBoundingClientRect();
        const activeLeft = getActiveLeft();
        const sideW = (!activeLeft || activeLeft.classList.contains('collapsed') ? 0 : activeLeft.getBoundingClientRect().width) + sp1.getBoundingClientRect().width;
        const aiColEl = $('ed-ai-col');
        const spAiEl = $('split-pdf-ai');
        const aiW = (studio && studio.classList.contains('ai-open') && aiColEl)
          ? (aiColEl.getBoundingClientRect().width + (spAiEl ? spAiEl.getBoundingClientRect().width : 0))
          : 0;
        const sp2W = sp2.getBoundingClientRect().width;
        return {
          originLeft: studioRect.left + sideW,
          avail: Math.max(260, studioRect.width - sideW - aiW - sp2W),
          savedPct: '',
        };
      },
      (cx, ctx) => {
        const rel = cx - ctx.originLeft;
        if (rel > ctx.avail - 65) {
          pdfCol.classList.add('collapsed');
          codeCol.classList.remove('collapsed');
          codeCol.style.flex = '1 1 100%';
        } else if (rel < 65) {
          codeCol.classList.add('collapsed');
          pdfCol.classList.remove('collapsed');
          pdfCol.style.flex = '1 1 100%';
        } else {
          codeCol.classList.remove('collapsed');
          pdfCol.classList.remove('collapsed');
          const pct = Math.max(15, Math.min(85, (rel / ctx.avail) * 100));
          const pctStr = pct.toFixed(2);
          if (pctStr !== ctx.savedPct) {
            ctx.savedPct = pctStr;
            codeCol.style.flex = `${pctStr} 1 0%`;
            pdfCol.style.flex = `${(100 - pct).toFixed(2)} 1 0%`;
          }
        }
        updateFoldArrows();
      },
      (ctx) => {
        if (ctx.savedPct) {
          try { localStorage.setItem('latexnc_web_ed_pct', ctx.savedPct); } catch (_) {}
        }
      },
    ));
  }
  initWebSplitters();

  // --- E2E-Encrypted Real-Time Collaboration (Live Typing + Collaborator Cursors via WSS + BroadcastChannel) ---
  const PEER_COLORS = ['#098842', '#1d5fb8', '#7a1e48', '#b45309', '#6b21a8', '#0f766e', '#c62828'];
  const rt = {
    clientId: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    ws: null,
    bc: null,
    key: null,
    topic: '',
    pingTimer: null,
    reconnTimer: null,
    sendTimer: null,
    peers: new Map(), // clientId -> { login, color, file, line, col, lastSeen }
    applyingRemote: false,
    myColor: PEER_COLORS[Math.floor(Math.random() * PEER_COLORS.length)],
  };

  function encodeMqttStr(str) {
    const b = new TextEncoder().encode(str);
    const out = new Uint8Array(2 + b.length);
    out[0] = (b.length >> 8) & 0xff; out[1] = b.length & 0xff;
    out.set(b, 2);
    return out;
  }
  function encodeVarLen(len) {
    const out = [];
    let x = len;
    do { let d = x % 128; x = Math.floor(x / 128); if (x > 0) d |= 128; out.push(d); } while (x > 0);
    return new Uint8Array(out);
  }
  function concatBytes(...arrs) {
    const total = arrs.reduce((s, a) => s + a.length, 0);
    const out = new Uint8Array(total);
    let off = 0;
    for (const a of arrs) { out.set(a, off); off += a.length; }
    return out;
  }
  function mqttConnectPkt(clientId) {
    const vh = concatBytes(encodeMqttStr('MQTT'), new Uint8Array([4, 2, 0, 45]));
    const pl = encodeMqttStr(clientId);
    const rem = concatBytes(vh, pl);
    return concatBytes(new Uint8Array([0x10]), encodeVarLen(rem.length), rem);
  }
  function mqttSubscribePkt(pktId, topic) {
    const rem = concatBytes(new Uint8Array([(pktId >> 8) & 0xff, pktId & 0xff]), encodeMqttStr(topic), new Uint8Array([0]));
    return concatBytes(new Uint8Array([0x82]), encodeVarLen(rem.length), rem);
  }
  function mqttPublishPkt(topic, payloadBytes) {
    const rem = concatBytes(encodeMqttStr(topic), payloadBytes);
    return concatBytes(new Uint8Array([0x30]), encodeVarLen(rem.length), rem);
  }

  // Hardened AES-256-GCM with AAD binding + Replay Protection + Participant Verification
  function rtRandomHex(n = 12) {
    const b = crypto.getRandomValues(new Uint8Array(n));
    return Array.from(b).map((x) => x.toString(16).padStart(2, '0')).join('');
  }
  async function rtEncrypt(obj) {
    if (!rt.key) return null;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const aad = new TextEncoder().encode(rt.aad || rt.topic || '');
    const pt = new TextEncoder().encode(JSON.stringify(obj));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, rt.key, pt));
    return concatBytes(iv, ct);
  }
  async function rtDecrypt(buf) {
    if (!rt.key || buf.length < 28) return null;
    try {
      const iv = buf.slice(0, 12);
      const ct = buf.slice(12);
      const aad = new TextEncoder().encode(rt.aad || rt.topic || '');
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad }, rt.key, ct);
      return JSON.parse(new TextDecoder().decode(pt));
    } catch (_) { return null; }
  }

  function disconnectRealtime() {
    clearInterval(rt.pingTimer); clearTimeout(rt.reconnTimer); clearInterval(rt.certRenewTimer);
    if (rt.ws) { try { rt.ws.close(); } catch (_) {} rt.ws = null; }
    if (rt.bc) { try { rt.bc.close(); } catch (_) {} rt.bc = null; }
    rt.peers.clear();
    if (rt.seenNonces) rt.seenNonces.clear();
    if (rt.lastSeqByClient) rt.lastSeqByClient.clear();
    if (rt.clientIdOwner) rt.clientIdOwner.clear();
    renderLivePeers();
    renderRemoteCursors();
  }

  function renderLivePeers() {
    const box = $('live-peers');
    if (!box) return;
    const now = Date.now();
    for (const [id, p] of Array.from(rt.peers.entries())) {
      if (now - p.lastSeen > 35000) rt.peers.delete(id);
    }
    const online = Array.from(rt.peers.values());
    box.textContent = '';
    if (!online.length) {
      if (rt.ws && rt.ws.readyState === 1) {
        const wrap = document.createElement('span');
        wrap.style.cssText = 'font-size:11px;color:var(--text-3);display:inline-flex;align-items:center;gap:4px;';
        const dot = document.createElement('span');
        dot.className = 'peer-dot';
        wrap.appendChild(dot);
        wrap.appendChild(document.createTextNode('En direct'));
        box.appendChild(wrap);
      }
      return;
    }
    const dot = document.createElement('span');
    dot.className = 'peer-dot';
    dot.title = 'Synchronisation en direct chiffrée active';
    box.appendChild(dot);
    for (const p of online.slice(0, 5)) {
      const chip = document.createElement('span');
      chip.className = 'peer-chip';
      chip.style.background = safeHexColor(p.color);
      chip.title = `@${p.login} sur ${p.file || 'projet'}`;
      chip.textContent = `@${p.login}`;
      box.appendChild(chip);
    }
  }

  function measureMonoCharWidth() {
    const probe = document.createElement('span');
    probe.style.cssText = `position:fixed;visibility:hidden;font-family:var(--font-mono);font-size:${codeFontSize}px;white-space:pre;`;
    probe.textContent = 'MMMMMMMMMM';
    document.body.appendChild(probe);
    const w = probe.getBoundingClientRect().width / 10;
    probe.remove();
    return w || codeFontSize * 0.6;
  }

  function renderRemoteCursors() {
    const layer = $('remote-cursors-layer');
    if (!layer) return;
    layer.innerHTML = '';
    if (!state.activeFile) return;
    const ed = $('code-editor');
    const lineH = parseFloat(getComputedStyle(ed).lineHeight) || (codeFontSize * 1.5);
    const charW = measureMonoCharWidth();
    const hl = $('code-highlight');
    const now = Date.now();
    for (const [id, p] of rt.peers.entries()) {
      if (now - p.lastSeen > 25000 || p.file !== state.activeFile) continue;
      const lineIdx = Math.max(0, (Number(p.line) || 1) - 1);
      const hlKid = hl && hl.children[lineIdx];
      const top = hlKid ? hlKid.offsetTop : (8 + lineIdx * lineH);
      const left = 10 + Math.max(0, p.col) * charW;
      const caret = document.createElement('div');
      caret.className = 'remote-caret';
      caret.style.left = `${left}px`;
      caret.style.top = `${top}px`;
      caret.style.height = `${lineH}px`;
      const safeCol = safeHexColor(p.color);
      caret.style.background = safeCol;
      const tag = document.createElement('div');
      tag.className = 'remote-tag';
      tag.style.background = safeCol;
      tag.textContent = `@${p.login}`;
      caret.appendChild(tag);
      layer.appendChild(caret);
    }
  }

  function applyRemoteTextSmart(newText) {
    const ed = $('code-editor');
    const oldText = ed.value;
    if (oldText === newText) return;
    const selStart = ed.selectionStart;
    const selEnd = ed.selectionEnd;
    let pref = 0;
    const minLen = Math.min(oldText.length, newText.length);
    while (pref < minLen && oldText[pref] === newText[pref]) pref++;
    let oldEnd = oldText.length, newEnd = newText.length;
    while (oldEnd > pref && newEnd > pref && oldText[oldEnd - 1] === newText[newEnd - 1]) { oldEnd--; newEnd--; }
    const delta = newEnd - oldEnd;
    const adj = (pos) => (pos <= pref ? pos : pos >= oldEnd ? Math.max(pref, pos + delta) : pref);
    rt.applyingRemote = true;
    const shell = _shellEl || $('code-shell');
    const st = shell ? shell.scrollTop : 0, sl = shell ? shell.scrollLeft : 0;
    ed.value = newText;
    if (document.activeElement === ed) ed.setSelectionRange(adj(selStart), adj(selEnd));
    renderWebEditor();
    if (shell) { shell.scrollTop = st; shell.scrollLeft = sl; }
    rt.applyingRemote = false;
  }

  // Persistent anti-replay store across reconnects/reloads (sessionStorage, capped to 400 nonces)
  function loadRtReplayState(topic) {
    const key = `lnc_rt_replay_${topic}`;
    try {
      const raw = JSON.parse(sessionStorage.getItem(key) || 'null');
      if (raw && Array.isArray(raw.nonces) && Array.isArray(raw.seqs)) {
        return { nonces: new Set(raw.nonces.slice(-400)), seqs: new Map(raw.seqs) };
      }
    } catch (_) {}
    return { nonces: new Set(), seqs: new Map() };
  }
  function saveRtReplayState(topic, nonces, seqs) {
    if (!topic) return;
    try {
      sessionStorage.setItem(`lnc_rt_replay_${topic}`, JSON.stringify({
        nonces: Array.from(nonces).slice(-400),
        seqs: Array.from(seqs.entries()).slice(-100),
      }));
    } catch (_) {}
  }

  const RT_CERT_POS_CACHE_MS = 45_000; // 45s positive cache cap (30-60s)
  const RT_CERT_NEG_CACHE_MS = 45_000; // 45s negative cache to prevent /api/rt/verify flooding
  const RT_CERT_NEG_MAX = 200;

  async function verifyPeerCertViaWorker(certStr, certSig) {
    if (!certStr || !certSig) return null;
    if (!rt.verifiedCerts) rt.verifiedCerts = new Map();
    if (!rt.negCerts) rt.negCerts = new Map();
    const now = Date.now();
    const negExp = rt.negCerts.get(certSig);
    if (negExp && now < negExp) return null;
    if (negExp) rt.negCerts.delete(certSig);

    const cached = rt.verifiedCerts.get(certSig);
    if (cached) {
      if (cached.valid && now < cached.cacheUntil && now < cached.cert.exp) return cached;
      rt.verifiedCerts.delete(certSig);
    }
    const cacheNegative = () => {
      rt.negCerts.set(certSig, Date.now() + RT_CERT_NEG_CACHE_MS);
      if (rt.negCerts.size > RT_CERT_NEG_MAX) rt.negCerts.delete(rt.negCerts.keys().next().value);
    };
    try {
      const hdrs = { 'Content-Type': 'application/json' };
      if (state.csrfToken) hdrs['X-LaTeXNC-CSRF'] = state.csrfToken;
      const r = await fetch('/api/rt/verify', {
        method: 'POST',
        credentials: 'same-origin',
        headers: hdrs,
        body: JSON.stringify({ certStr, certSig }),
      });
      const d = await r.json().catch(() => null);
      if (!r.ok || !d || !d.valid || !d.cert || !d.cert.pubJwk) {
        cacheNegative();
        return null;
      }
      const pubKey = await crypto.subtle.importKey('jwk', d.cert.pubJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
      const entry = { valid: true, cert: d.cert, pubKey, cacheUntil: Math.min(d.cert.exp, Date.now() + RT_CERT_POS_CACHE_MS) };
      rt.verifiedCerts.set(certSig, entry);
      if (rt.verifiedCerts.size > 100) rt.verifiedCerts.delete(rt.verifiedCerts.keys().next().value);
      return entry;
    } catch (_) {
      cacheNegative();
      return null;
    }
  }

  async function handleRealtimeMessage(envelope) {
    if (!envelope || typeof envelope !== 'object') return;
    const { payloadStr, sig, certStr, certSig } = envelope;
    if (typeof payloadStr !== 'string' || typeof sig !== 'string' || typeof certStr !== 'string' || typeof certSig !== 'string') return;

    // 1) Verify Worker-signed identity & role certificate (45s pos/neg cache, live ban & permission check)
    const verified = await verifyPeerCertViaWorker(certStr, certSig);
    if (!verified || !verified.cert || !verified.pubKey) return;
    if (rt.repoKey && verified.cert.repo !== rt.repoKey) return;
    if (Date.now() > verified.cert.exp) return;

    // 2) Verify ECDSA P-256 signature over payloadStr using the certified peer public key
    try {
      const sigBytes = b64ToBytes(sig);
      const okSig = await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        verified.pubKey,
        sigBytes,
        new TextEncoder().encode(payloadStr),
      );
      if (!okSig) return;
    } catch (_) { return; }

    let msg = null;
    try { msg = JSON.parse(payloadStr); } catch (_) { return; }
    if (!msg || typeof msg !== 'object' || typeof msg.clientId !== 'string' || !msg.clientId || msg.clientId === rt.clientId) return;

    // 3) Strict clientId <-> certified identity binding (prevents malicious peer from hijacking clientId or poisoning seq!)
    const peerLogin = String(verified.cert.login || '').trim();
    const certIdentity = String(verified.cert.userId || peerLogin.toLowerCase());
    if (!peerLogin || !certIdentity) return;
    if (!rt.clientIdOwner) rt.clientIdOwner = new Map();
    const boundOwner = rt.clientIdOwner.get(msg.clientId);
    if (boundOwner && boundOwner !== certIdentity) return;

    // 4) Mandatory persistent anti-replay checks (timestamp ±60s, mandatory nonce >= 16 chars, mandatory monotonic seq bound to certIdentity:clientId)
    const now = Date.now();
    if (typeof msg.ts !== 'number' || Math.abs(now - msg.ts) > 60000) return;
    if (typeof msg.nonce !== 'string' || msg.nonce.length < 16) return;
    if (typeof msg.seq !== 'number' || !Number.isInteger(msg.seq) || msg.seq <= 0) return;
    if (!rt.seenNonces) rt.seenNonces = new Set();
    if (!rt.lastSeqByClient) rt.lastSeqByClient = new Map();
    if (rt.seenNonces.has(msg.nonce)) return;
    const seqKey = `${certIdentity}:${msg.clientId}`;
    const prevSeq = rt.lastSeqByClient.get(seqKey) || 0;
    if (msg.seq <= prevSeq) return;
    if (!boundOwner) rt.clientIdOwner.set(msg.clientId, certIdentity);
    rt.seenNonces.add(msg.nonce);
    if (rt.seenNonces.size > 400) rt.seenNonces.delete(rt.seenNonces.values().next().value);
    rt.lastSeqByClient.set(seqKey, msg.seq);
    saveRtReplayState(rt.topic, rt.seenNonces, rt.lastSeqByClient);

    // 5) Authoritative identity & role come EXCLUSIVELY from the Worker-signed certificate
    const isAuthorizedWriter = verified.cert.role === 'write';
    if (msg.type === 'leave') {
      rt.peers.delete(msg.clientId);
      renderLivePeers(); renderRemoteCursors();
      return;
    }
    rt.peers.set(msg.clientId, {
      login: peerLogin,
      color: safeHexColor(msg.color),
      file: String(msg.file || ''),
      line: Number(msg.line) || 1,
      col: Number(msg.col) || 0,
      lastSeen: now,
    });
    renderLivePeers();
    if (msg.type === 'patch' && isAuthorizedWriter && msg.file === state.activeFile && typeof msg.text === 'string') {
      applyRemoteTextSmart(msg.text);
      if (state.fileCache.has(msg.file)) {
        const c = state.fileCache.get(msg.file);
        state.fileCache.set(msg.file, { ...c, text: msg.text });
      }
    } else if (msg.type === 'tree_changed' && isAuthorizedWriter) {
      refreshProjectFiles(false);
    } else if (msg.type === 'review_sync' && isAuthorizedWriter) {
      if (typeof window.lncOnReviewRemote === 'function') window.lncOnReviewRemote(msg, peerLogin);
    }
    renderRemoteCursors();
  }

  async function rtBroadcast(payload) {
    if (!rt.topic || !state.user || !rt.signPrivKey || !rt.certStr || !rt.certSig) return;
    rt.seq = (rt.seq || 0) + 1;
    const full = {
      ...payload,
      clientId: rt.clientId,
      color: safeHexColor(rt.myColor),
      seq: rt.seq,
      nonce: rtRandomHex(12),
      ts: Date.now(),
    };
    const payloadStr = JSON.stringify(full);
    const sigBuf = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, rt.signPrivKey, new TextEncoder().encode(payloadStr));
    const envelope = { payloadStr, sig: bytesToBase64(new Uint8Array(sigBuf)), certStr: rt.certStr, certSig: rt.certSig };
    if (rt.bc) { try { rt.bc.postMessage(envelope); } catch (_) {} }
    if (rt.ws && rt.ws.readyState === 1 && rt.key) {
      const enc = await rtEncrypt(envelope);
      if (enc) { try { rt.ws.send(mqttPublishPkt(rt.topic, enc)); } catch (_) {} }
    }
  }

  function getWebCursorLineCol() {
    const ed = $('code-editor');
    const pre = ed.value.slice(0, ed.selectionStart || 0).split('\n');
    return { line: pre.length, col: pre[pre.length - 1].length };
  }

  function scheduleRealtimeBroadcast(includeText) {
    if (rt.applyingRemote || !state.activeFile) return;
    clearTimeout(rt.sendTimer);
    rt.sendTimer = setTimeout(() => {
      const { line, col } = getWebCursorLineCol();
      rtBroadcast(includeText
        ? { type: 'patch', file: state.activeFile, text: getEditorFullText(), line, col }
        : { type: 'cursor', file: state.activeFile, line, col });
    }, includeText ? 65 : 90);
  }

  async function loadOrCreateRepoRealtimeKey(owner, repoName, canWrite) {
    const keyPath = `${repoApi({ owner, repo: repoName })}/contents/.latexnc-rt-key.json`;
    const res = await gh(keyPath, { okStatuses: [404] });
    if (res.status === 200 && res.json && res.json.content) {
      const parsed = JSON.parse(b64ToUtf8(res.json.content));
      if (parsed && parsed.room && parsed.keyB64) {
        return { room: parsed.room, keyBytes: b64ToBytes(parsed.keyB64), ver: parsed.ver || 1, sha: res.json.sha };
      }
    }
    if (!canWrite) return null;
    // Generate cryptographically random 256-bit AES key + unpredictable 128-bit MQTT room ID
    const keyBytes = crypto.getRandomValues(new Uint8Array(32));
    const room = rtRandomHex(16);
    const payload = { v: 2, ver: 1, room, keyB64: bytesToBase64(keyBytes), createdAt: new Date().toISOString() };
    const putRes = await gh(keyPath, {
      method: 'PUT',
      okStatuses: [409, 422],
      body: { message: 'Init encrypted realtime session key', content: utf8ToB64(JSON.stringify(payload)) },
    });
    if (putRes && (putRes.status === 409 || putRes.status === 422)) {
      const retry = await gh(keyPath, { okStatuses: [404] });
      if (retry && retry.status === 200 && retry.json && retry.json.content) {
        const p2 = JSON.parse(b64ToUtf8(retry.json.content));
        if (p2 && p2.room && p2.keyB64) {
          return { room: p2.room, keyBytes: b64ToBytes(p2.keyB64), ver: p2.ver || 1, sha: retry.json.sha };
        }
      }
      return null;
    }
    if (putRes && putRes.status >= 200 && putRes.status < 300) {
      return { room, keyBytes, ver: 1 };
    }
    return null;
  }

  async function connectRealtimeForRepo(repoObj) {
    disconnectRealtime();
    const owner = (repoObj && repoObj.owner) || state.org;
    const repoName = (repoObj && repoObj.repo) || repoObj;
    if (!owner || !repoName || !window.crypto || !crypto.subtle) return;
    try {
      rt.seq = 0;
      rt.repoKey = `${owner.toLowerCase()}/${repoName.toLowerCase()}`;
      rt.verifiedCerts = new Map();
      rt.negCerts = new Map();
      rt.clientIdOwner = new Map();
      rt.signPrivKey = null;
      rt.certStr = '';
      rt.certSig = '';

      // Generate NON-EXTRACTABLE ephemeral ECDSA P-256 keypair (extractable: false) & short-lived (7 min) Worker cert
      {
        const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
        const pubJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
        const fetchCert = async () => {
          const hdrs = { 'Content-Type': 'application/json' };
          if (state.csrfToken) hdrs['X-LaTeXNC-CSRF'] = state.csrfToken;
          const tRes = await fetch('/api/rt/ticket', {
            method: 'POST',
            credentials: 'same-origin',
            headers: hdrs,
            body: JSON.stringify({ owner, repo: repoName, pubJwk }),
          });
          const tData = await tRes.json().catch(() => null);
          if (!tRes.ok || !tData || !tData.ok || !tData.certStr || !tData.certSig) return false;
          rt.certStr = tData.certStr;
          rt.certSig = tData.certSig;
          return true;
        };
        if (!(await fetchCert())) return;
        rt.signPrivKey = kp.privateKey;
        // Transparently renew short-lived 7-minute cert every 5 minutes so active sessions never drop
        clearInterval(rt.certRenewTimer);
        rt.certRenewTimer = setInterval(() => {
          if (state.activeRepo && state.activeRepo.repo === repoName) fetchCert().catch(() => {});
        }, 5 * 60 * 1000);
      }

      const keyRec = await loadOrCreateRepoRealtimeKey(owner, repoName, Boolean(repoObj && repoObj.canWrite));
      if (!keyRec) return;
      rt.topic = `latexnc/rt2/${keyRec.room}`;
      const persisted = loadRtReplayState(rt.topic);
      rt.seenNonces = persisted.nonces;
      rt.lastSeqByClient = persisted.seqs;
      rt.aad = `${owner.toLowerCase()}/${repoName.toLowerCase()}:${rt.topic}:v${keyRec.ver}`;
      rt.key = await crypto.subtle.importKey('raw', keyRec.keyBytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);

      if (typeof BroadcastChannel !== 'undefined') {
        rt.bc = new BroadcastChannel(rt.topic);
        rt.bc.onmessage = (ev) => handleRealtimeMessage(ev.data);
      }

      const openWs = () => {
        if (!state.activeRepo || state.activeRepo.repo !== repoName) return;
        try {
          const ws = new WebSocket('wss://broker.emqx.io:8084/mqtt', 'mqtt');
          ws.binaryType = 'arraybuffer';
          rt.ws = ws;
          ws.onopen = () => {
            ws.send(mqttConnectPkt(`lnc_${rt.clientId}`));
          };
          ws.onmessage = async (ev) => {
            const bytes = new Uint8Array(ev.data);
            if (!bytes.length) return;
            const pktType = bytes[0] >> 4;
            if (pktType === 2) { // CONNACK -> subscribe & announce presence
              ws.send(mqttSubscribePkt(1, rt.topic));
              renderLivePeers();
              const { line, col } = getWebCursorLineCol();
              rtBroadcast({ type: 'presence', file: state.activeFile || '', line, col });
              clearInterval(rt.pingTimer);
              rt.pingTimer = setInterval(() => {
                if (ws.readyState === 1) {
                  ws.send(new Uint8Array([0xc0, 0x00]));
                  const lc = getWebCursorLineCol();
                  rtBroadcast({ type: 'presence', file: state.activeFile || '', line: lc.line, col: lc.col });
                }
                renderLivePeers();
              }, 18000);
            } else if (pktType === 3) { // PUBLISH
              let idx = 1, mult = 1, remLen = 0, b = 0;
              do { b = bytes[idx++]; remLen += (b & 127) * mult; mult *= 128; } while ((b & 128) && idx < bytes.length);
              const tLen = (bytes[idx] << 8) | bytes[idx + 1];
              const payloadStart = idx + 2 + tLen + ((bytes[0] & 0x06) ? 2 : 0);
              const payload = bytes.slice(payloadStart, idx + remLen);
              const msg = await rtDecrypt(payload);
              if (msg) handleRealtimeMessage(msg);
            }
          };
          ws.onclose = () => {
            clearInterval(rt.pingTimer);
            renderLivePeers();
            if (state.activeRepo && state.activeRepo.repo === repoName) {
              rt.reconnTimer = setTimeout(openWs, 3500);
            }
          };
        } catch (_) {}
      };
      openWs();
    } catch (_) {}
  }
  window.addEventListener('beforeunload', () => { rtBroadcast({ type: 'leave' }); });

  const natCmp = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  function saveTreeCollapseState() {
    if (!state.activeRepo) return;
    try { localStorage.setItem(`latexnc_web_tree_${state.activeRepo.repo}`, JSON.stringify(Array.from(state.collapsedFolders))); } catch (_) {}
  }
  function loadTreeCollapseState() {
    state.collapsedFolders = new Set();
    if (!state.activeRepo) return;
    try {
      const raw = localStorage.getItem(`latexnc_web_tree_${state.activeRepo.repo}`);
      if (raw) JSON.parse(raw).forEach((p) => state.collapsedFolders.add(p));
    } catch (_) {}
  }

  function expandParentsOf(filePath) {
    const parts = String(filePath || '').split('/');
    let cur = '';
    for (let i = 0; i < parts.length - 1; i++) {
      cur = cur ? `${cur}/${parts[i]}` : parts[i];
      state.collapsedFolders.delete(cur);
    }
    saveTreeCollapseState();
  }

  function validateTreeName(name, siblings = [], exclude = '') {
    if (!name || !name.trim()) return 'Le nom ne peut pas être vide.';
    if (name !== name.trim()) return 'Le nom ne peut pas commencer ni finir par un espace.';
    if (name.length > 150) return 'Le nom est trop long (max 150 caractères).';
    if (name === '.' || name === '..' || /[/\\\x00-\x1F\x7F]/.test(name)) return 'Le nom contient des caractères non autorisés.';
    const low = name.toLowerCase();
    const ex = String(exclude || '').toLowerCase();
    if (siblings.some((s) => s.toLowerCase() !== ex && s.toLowerCase() === low)) {
      return 'Un fichier ou dossier avec ce nom existe déjà dans ce dossier.';
    }
    return '';
  }

  function jumpWebToLine(lineNum, hintWord = '') {
    if (!lineNum || lineNum < 1) return;
    const ed = $('code-editor');
    const lines = ed.value.replace(/\r\n/g, '\n').split('\n');
    const idx = Math.max(0, Math.min(lines.length - 1, lineNum - 1));
    let offset = 0;
    for (let i = 0; i < idx; i++) offset += lines[i].length + 1;
    let selEnd = offset;
    if (hintWord && hintWord.length >= 2) {
      const posInLine = lines[idx].toLowerCase().indexOf(hintWord.toLowerCase());
      if (posInLine >= 0) {
        offset += posInLine;
        selEnd = offset + hintWord.length;
      }
    }
    try { ed.focus({ preventScroll: true }); } catch (_) { ed.focus(); }
    ed.setSelectionRange(offset, selEnd);
    state.activeLineNum = idx + 1;
    state.jumpHighlightLine = idx + 1;
    renderWebEditor();
    const shell = _shellEl || $('code-shell');
    const hlKid = $('code-highlight') && $('code-highlight').children[idx];
    if (shell) {
      const linePx = parseFloat(getComputedStyle(ed).lineHeight) || (codeFontSize * 1.52);
      const targetY = hlKid ? hlKid.offsetTop : idx * linePx;
      shell.scrollTop = Math.max(0, targetY - shell.clientHeight * 0.42);
    }
    clearTimeout(state.jumpClearTimer);
    state.jumpClearTimer = setTimeout(() => {
      state.jumpHighlightLine = null;
      renderWebEditor();
    }, 1550);
  }

  // --- Atomic GitHub Git Data API Tree Commit (for recursive folder delete, rename, move) ---
  async function commitTreeTransform(transformFn, message) {
    const repo = state.activeRepo.repo;
    const refRes = await gh(`${repoApi(state.activeRepo)}/git/ref/heads/main`);
    const headSha = refRes.json.object.sha;
    const commitRes = await gh(`${repoApi(state.activeRepo)}/git/commits/${headSha}`);
    const baseTreeSha = commitRes.json.tree.sha;
    const treeRes = await gh(`${repoApi(state.activeRepo)}/git/trees/${baseTreeSha}?recursive=1`);
    const entries = (treeRes.json.tree || []).filter((x) => x.type === 'blob');
    const nextTree = transformFn(entries);
    const newTreeRes = await gh(`${repoApi(state.activeRepo)}/git/trees`, {
      method: 'POST',
      body: { tree: nextTree.map((e) => ({ path: e.path, mode: e.mode || '100644', type: 'blob', sha: e.sha })) },
    });
    const newCommitRes = await gh(`${repoApi(state.activeRepo)}/git/commits`, {
      method: 'POST',
      body: { message, tree: newTreeRes.json.sha, parents: [headSha] },
    });
    await gh(`${repoApi(state.activeRepo)}/git/refs/heads/main`, {
      method: 'PATCH',
      body: { sha: newCommitRes.json.sha, force: false },
    });
    rtBroadcast({ type: 'tree_changed' });
  }

  let pendingDelItems = [];
  function openDeleteConfirmModal(items) {
    if (!state.activeRepo || !state.activeRepo.canWrite || !items.length) return;
    pendingDelItems = items;
    const hasDir = items.some((x) => x.isDir);
    const dirIco = '<svg class="ui-ico" style="vertical-align:-2px;margin-right:4px;" viewBox="0 0 24 24"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
    const fileIco = '<svg class="ui-ico" style="vertical-align:-2px;margin-right:4px;" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>';
    const listHtml = items.map((x) => `<div style="padding:3px 0;font-family:var(--font-mono);font-size:12px;">${x.isDir ? dirIco : fileIco}${esc(x.path)}${x.isDir ? '/' : ''}</div>`).join('');
    $('del-modal-body').innerHTML = `
      <div style="margin-bottom:8px;">Voulez-vous supprimer définitivement ${items.length > 1 ? `ces <strong>${items.length} éléments</strong>` : 'cet élément'} ?</div>
      <div style="background:var(--bg-2);border:1px solid var(--border-1);border-radius:var(--rad-md);padding:8px 10px;max-height:180px;overflow-y:auto;">${listHtml}</div>
      ${hasDir ? '<div style="margin-top:8px;color:var(--warn);font-size:12px;">Tout le contenu des dossiers sélectionnés sera également supprimé (visible dans l’Historique).</div>' : ''}
    `;
    $('del-modal').classList.add('open');
  }
  $('btn-del-close').onclick = $('btn-del-cancel').onclick = () => { $('del-modal').classList.remove('open'); pendingDelItems = []; };
  $('btn-del-confirm').onclick = async () => {
    const items = [...pendingDelItems];
    $('del-modal').classList.remove('open');
    pendingDelItems = [];
    if (!items.length || !state.activeRepo) return;
    try {
      toast('Suppression en cours...');
      await commitTreeTransform((blobs) => blobs.filter((b) => !items.some((it) => it.isDir ? (b.path === it.path || b.path.startsWith(`${it.path}/`)) : b.path === it.path)), `Suppression de ${items.map((x) => x.path).join(', ')}`);
      for (const it of items) {
        if (state.activeFile && (it.isDir ? state.activeFile.startsWith(`${it.path}/`) : state.activeFile === it.path)) {
          state.activeFile = null;
        }
        state.selectedPaths.delete(it.path);
      }
      await refreshProjectFiles(true);
      toast(`✓ ${items.length} élément(s) supprimé(s)`);
    } catch (e) { toast(`Erreur suppression : ${e.message}`, 4500); }
  };

  async function renameTreeItem(item) {
    if (!state.activeRepo || !state.activeRepo.canWrite) return;
    const oldBase = item.path.split('/').pop();
    const parent = item.path.includes('/') ? item.path.slice(0, item.path.lastIndexOf('/')) : '';
    const raw = prompt(`Renommer « ${oldBase} » en :`, oldBase);
    if (raw === null || raw === oldBase) return;
    const sibs = state.visibleTreeItems.filter((x) => (x.path.includes('/') ? x.path.slice(0, x.path.lastIndexOf('/')) : '') === parent).map((x) => x.name);
    const err = validateTreeName(raw, sibs, oldBase);
    if (err) { toast(err, 4000); return; }
    const nextPath = parent ? `${parent}/${raw}` : raw;
    try {
      toast('Renommage...');
      await commitTreeTransform((blobs) => blobs.map((b) => {
        if (item.isDir && b.path.startsWith(`${item.path}/`)) return { ...b, path: `${nextPath}${b.path.slice(item.path.length)}` };
        if (!item.isDir && b.path === item.path) return { ...b, path: nextPath };
        return b;
      }), `Renommage ${item.path} -> ${nextPath}`);
      if (state.activeFile === item.path) state.activeFile = nextPath;
      else if (item.isDir && state.activeFile && state.activeFile.startsWith(`${item.path}/`)) {
        state.activeFile = `${nextPath}${state.activeFile.slice(item.path.length)}`;
      }
      await refreshProjectFiles(false);
      if (state.activeFile) await openFile(state.activeFile);
      toast(`✓ Renommé en « ${raw} »`);
    } catch (e) { toast(`Erreur renommage : ${e.message}`, 4500); }
  }

  async function moveTreeItems(items, targetFolder) {
    if (!state.activeRepo || !state.activeRepo.canWrite || !items.length) return;
    const dst = String(targetFolder || '').replace(/^\/+|\/+$/g, '');
    const moves = [];
    for (const it of items) {
      const parent = it.path.includes('/') ? it.path.slice(0, it.path.lastIndexOf('/')) : '';
      if (parent.toLowerCase() === dst.toLowerCase()) continue;
      if (it.isDir && (dst.toLowerCase() === it.path.toLowerCase() || dst.toLowerCase().startsWith(`${it.path.toLowerCase()}/`))) {
        toast('Impossible de déplacer un dossier dans lui-même.', 3500);
        return;
      }
      const base = it.path.split('/').pop();
      const nextPath = dst ? `${dst}/${base}` : base;
      const collision = state.files.some((f) => f.path.toLowerCase() === nextPath.toLowerCase() || f.path.toLowerCase().startsWith(`${nextPath.toLowerCase()}/`));
      if (collision) {
        toast(`Un élément « ${base} » existe déjà dans ${dst || 'la racine'}.`, 4000);
        return;
      }
      moves.push({ ...it, nextPath });
    }
    if (!moves.length) return;
    try {
      toast('Déplacement en cours...');
      await commitTreeTransform((blobs) => blobs.map((b) => {
        for (const mv of moves) {
          if (mv.isDir && b.path.startsWith(`${mv.path}/`)) return { ...b, path: `${mv.nextPath}${b.path.slice(mv.path.length)}` };
          if (!mv.isDir && b.path === mv.path) return { ...b, path: mv.nextPath };
        }
        return b;
      }), `Déplacement vers ${dst || '/'}`);
      for (const mv of moves) {
        if (state.activeFile === mv.path) state.activeFile = mv.nextPath;
        else if (mv.isDir && state.activeFile && state.activeFile.startsWith(`${mv.path}/`)) {
          state.activeFile = `${mv.nextPath}${state.activeFile.slice(mv.path.length)}`;
        }
        state.openTabs = state.openTabs.map((tp) => {
          if (tp === mv.path) return mv.nextPath;
          if (mv.isDir && tp.startsWith(`${mv.path}/`)) return `${mv.nextPath}${tp.slice(mv.path.length)}`;
          return tp;
        });
      }
      if (dst) state.collapsedFolders.delete(dst);
      await refreshProjectFiles(false);
      renderOpenTabs();
      toast(`✓ ${moves.length} élément(s) déplacé(s)`);
    } catch (e) { toast(`Erreur déplacement : ${e.message}`, 4500); }
  }

  async function downloadSingleRepoFile(f) {
    try {
      const blob = await gh(`${repoApi(state.activeRepo)}/git/blobs/${f.sha}`);
      const bin = atob(String(blob.json.content || '').replace(/\s+/g, ''));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([bytes]));
      const a = document.createElement('a'); a.href = url; a.download = f.path.split('/').pop(); a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) { toast(`Erreur téléchargement : ${e.message}`, 4000); }
  }

  // --- Overleaf Context Menu (⋮ three-dots button + Right-Click) ---
  function closeTreeCtxMenu() {
    const menu = $('tree-ctx-menu');
    if (!menu) return;
    menu.classList.remove('open');
    if (menu._anchorEl) {
      menu._anchorEl.setAttribute('aria-expanded', 'false');
      menu._anchorEl = null;
    }
    menu._anchorKey = '';
  }
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#tree-ctx-menu') && !e.target.closest('.fmore') && !e.target.closest('.dash-tag-more')) {
      closeTreeCtxMenu();
    }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeTreeCtxMenu(); });

  function showTreeCtxMenu(x, y, targetItem, anchorEl = null) {
    const menu = $('tree-ctx-menu');
    const anchorKey = anchorEl && targetItem ? `tree-more:${targetItem.path}` : '';
    if (anchorEl && menu.classList.contains('open') && (menu._anchorEl === anchorEl || (anchorKey && menu._anchorKey === anchorKey))) {
      closeTreeCtxMenu();
      return;
    }
    if (typeof closeAllStudioPopovers === 'function') closeAllStudioPopovers(menu);
    closeTreeCtxMenu();
    const canWrite = Boolean(state.activeRepo && state.activeRepo.canWrite);
    const items = [];
    const ICO_FILE_PLUS = '<svg class="ui-ico" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><line x1="9" y1="15" x2="15" y2="15"/></svg>';
    const ICO_DIR_PLUS = '<svg class="ui-ico" viewBox="0 0 24 24"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/><line x1="12" y1="11" x2="12" y2="17"/><line x1="9" y1="14" x2="15" y2="14"/></svg>';
    const ICO_UPLOAD = '<svg class="ui-ico" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>';
    const ICO_EDIT = '<svg class="ui-ico" viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>';
    const ICO_DL = '<svg class="ui-ico" viewBox="0 0 24 24"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 17v2a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-2"/></svg>';
    const ICO_TRASH = '<svg class="ui-ico" viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>';

    const multiItems = state.selectedPaths.size > 1 && targetItem && state.selectedPaths.has(targetItem.path)
      ? state.visibleTreeItems.filter((v) => state.selectedPaths.has(v.path))
      : null;

    if (multiItems && multiItems.length > 1) {
      if (canWrite) {
        items.push({ label: `Supprimer (${multiItems.length})`, ico: ICO_TRASH, danger: true, fn: () => openDeleteConfirmModal(multiItems) });
      }
    } else if (!targetItem) {
      if (canWrite) {
        items.push({ label: 'Nouveau fichier', ico: ICO_FILE_PLUS, fn: () => createNewFileInFolder('') });
        items.push({ label: 'Nouveau dossier', ico: ICO_DIR_PLUS, fn: () => createNewFolderIn('') });
        items.push({ label: 'Importer', ico: ICO_UPLOAD, fn: () => openUploadModal('') });
      }
    } else if (targetItem.isDir) {
      if (canWrite) {
        items.push({ label: 'Nouveau fichier', ico: ICO_FILE_PLUS, fn: () => createNewFileInFolder(targetItem.path) });
        items.push({ label: 'Nouveau dossier', ico: ICO_DIR_PLUS, fn: () => createNewFolderIn(targetItem.path) });
        items.push({ label: 'Importer', ico: ICO_UPLOAD, fn: () => openUploadModal(targetItem.path) });
        items.push({ sep: true });
        items.push({ label: 'Renommer', ico: ICO_EDIT, fn: () => renameTreeItem(targetItem) });
      }
      items.push({ label: 'Télécharger', ico: ICO_DL, fn: () => downloadFolderZip(targetItem.path) });
      if (canWrite) {
        items.push({ sep: true });
        items.push({ label: 'Supprimer', ico: ICO_TRASH, danger: true, fn: () => openDeleteConfirmModal([targetItem]) });
      }
    } else {
      if (canWrite) {
        items.push({ label: 'Renommer', ico: ICO_EDIT, fn: () => renameTreeItem(targetItem) });
      }
      items.push({ label: 'Télécharger', ico: ICO_DL, fn: () => downloadSingleRepoFile(targetItem) });
      if (canWrite) {
        items.push({ sep: true });
        items.push({ label: 'Supprimer', ico: ICO_TRASH, danger: true, fn: () => openDeleteConfirmModal([targetItem]) });
      }
    }
    if (!items.length) return;
    menu.innerHTML = '';
    for (const it of items) {
      if (it.sep) {
        const s = document.createElement('div'); s.className = 'ctx-sep'; menu.appendChild(s); continue;
      }
      const b = document.createElement('button');
      b.className = 'ctx-item' + (it.danger ? ' danger' : '');
      b.innerHTML = `${it.ico || ''}<span>${esc(it.label)}</span>`;
      b.onclick = () => { closeTreeCtxMenu(); it.fn(); };
      menu.appendChild(b);
    }
    menu._anchorEl = anchorEl || null;
    menu._anchorKey = anchorKey;
    if (anchorEl) anchorEl.setAttribute('aria-expanded', 'true');
    menu.classList.add('open');
    const mw = menu.offsetWidth || 180, mh = menu.offsetHeight || 160;
    menu.style.left = `${Math.max(6, Math.min(window.innerWidth - mw - 8, x))}px`;
    menu.style.top = `${Math.max(6, Math.min(window.innerHeight - mh - 8, y))}px`;
  }

  function updateTreeSelBar() {
    const canWrite = Boolean(state.activeRepo && state.activeRepo.canWrite);
    const bar = $('tree-sel-bar');
    if (canWrite && state.selectedPaths.size > 1) {
      $('tree-sel-count').textContent = `${state.selectedPaths.size} sélectionné(s)`;
      bar.classList.add('show');
    } else {
      bar.classList.remove('show');
    }
  }
  $('btn-tree-del-sel').onclick = () => {
    const items = state.visibleTreeItems.filter((v) => state.selectedPaths.has(v.path));
    openDeleteConfirmModal(items);
  };

  function updateSidebarWorkspaceLabel() {
    const lbl = $('side-ws-label');
    const ico = $('side-ws-ico');
    const badge = $('side-workspace-type');
    const invBtn = $('btn-side-invite');
    const repo = state.activeRepo;
    const isShared = Boolean(repo && (!repo.isOwner || (repo.collabCount || 0) > 0));
    const key = isShared ? 'wsShared' : 'wsPersonal';
    const txt = typeof window.uiT === 'function' ? window.uiT(key) : (isShared ? 'Espace de travail partagé' : 'Espace de travail personnel');
    if (lbl) {
      lbl.dataset.i18n = key;
      lbl.textContent = txt;
    }
    if (badge) badge.title = txt;
    if (ico) {
      ico.innerHTML = isShared
        ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>'
        : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>';
    }
    if (invBtn) {
      invBtn.style.display = (repo && repo.isOwner) ? 'inline-flex' : 'none';
    }
    if (typeof syncCompileOptUi === 'function') syncCompileOptUi();
  }

  // --- Minimalist Nested Expandable File Tree (Natural Sort, Search, DnD, Multi-Select, ⋮ Menu, Keyboard) ---
  let treeSearchQuery = '';
  function renderFilesList() {
    const box = $('side-files');
    const canWrite = Boolean(state.activeRepo && state.activeRepo.canWrite);
    box.innerHTML = '';
    state.visibleTreeItems = [];
    const mainFile = (state.files.find((f) => f.path === 'main.tex') || state.files.find((f) => f.path.endsWith('.tex')) || {}).path || '';
    const q = (treeSearchQuery || '').trim().toLowerCase();
    const visibleFiles = q ? state.files.filter((f) => f.path.toLowerCase().includes(q)) : state.files;

    if (q && !visibleFiles.length) {
      box.innerHTML = `<div style="padding:10px 10px;font-size:12.5px;color:var(--text-3);">${esc(window.uiT ? window.uiT('noSearchMatch') : 'Aucun fichier correspondant')}</div>`;
      updateTreeSelBar();
      return;
    }

    const root = { dirs: new Map(), files: [] };
    for (const f of visibleFiles) {
      const parts = f.path.split('/').filter(Boolean);
      let node = root;
      let curPath = '';
      for (let i = 0; i < parts.length - 1; i++) {
        curPath = curPath ? `${curPath}/${parts[i]}` : parts[i];
        if (!node.dirs.has(parts[i])) {
          node.dirs.set(parts[i], { name: parts[i], path: curPath, isDir: true, dirs: new Map(), files: [] });
        }
        node = node.dirs.get(parts[i]);
      }
      const base = parts[parts.length - 1];
      if (base !== '.gitkeep') {
        node.files.push({ ...f, name: base, isDir: false });
      }
    }

    let springTimer = null;
    const attachDnd = (row, item) => {
      if (!canWrite) return;
      row.draggable = true;
      row.ondragstart = (ev) => {
        const dragList = state.selectedPaths.has(item.path) && state.selectedPaths.size > 1
          ? state.visibleTreeItems.filter((v) => state.selectedPaths.has(v.path))
          : [item];
        state.dragPaths = dragList;
        ev.dataTransfer.effectAllowed = 'move';
        ev.dataTransfer.setData('text/plain', dragList.map((d) => d.path).join('\n'));
      };
      row.ondragend = () => {
        clearTimeout(springTimer); springTimer = null;
        clearAllDragStates();
      };
      if (item.isDir) {
        row.ondragover = (ev) => {
          ev.preventDefault();
          row.classList.add('drop-target');
          if (state.collapsedFolders.has(item.path) && !springTimer) {
            springTimer = setTimeout(() => {
              state.collapsedFolders.delete(item.path);
              saveTreeCollapseState();
              renderFilesList();
            }, 700);
          }
        };
        row.ondragleave = () => { row.classList.remove('drop-target'); clearTimeout(springTimer); springTimer = null; };
        row.ondrop = async (ev) => {
          ev.preventDefault(); ev.stopPropagation();
          clearTimeout(springTimer); springTimer = null;
          const dragged = [...state.dragPaths];
          const dtItems = ev.dataTransfer && ev.dataTransfer.items;
          const hasFiles = Boolean(ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files.length);
          clearAllDragStates();
          if (hasFiles && dtItems) {
            await uploadDroppedItems(dtItems, item.path);
          } else if (dragged.length) {
            await moveTreeItems(dragged, item.path);
          }
        };
      }
    };

    const CHEV_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 6 15 12 9 18"/></svg>';
    const FOLDER_SVG = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';

    const renderNode = (node, depth) => {
      const cmpTree = (a, b) => {
        const s = state.treeSort || { by: 'name', dir: 1 };
        if (s.by === 'type') {
          const ea = (a.name.includes('.') ? a.name.split('.').pop() : '').toLowerCase();
          const eb = (b.name.includes('.') ? b.name.split('.').pop() : '').toLowerCase();
          const c = natCmp.compare(ea, eb);
          if (c) return c * s.dir;
        }
        return natCmp.compare(a.name, b.name) * s.dir;
      };
      const sortedDirs = Array.from(node.dirs.values()).sort(cmpTree);
      for (const d of sortedDirs) {
        const collapsed = q ? false : state.collapsedFolders.has(d.path);
        const flatItem = { path: d.path, name: d.name, isDir: true, depth };
        state.visibleTreeItems.push(flatItem);
        const row = document.createElement('div');
        row.className = 'tree-row'
          + (state.selectedPaths.has(d.path) ? ' multi-sel' : '')
          + (state.focusedTreePath === d.path ? ' kb-focus' : '');
        row.setAttribute('role', 'treeitem');
        row.setAttribute('aria-expanded', String(!collapsed));
        row.setAttribute('aria-selected', String(state.selectedPaths.has(d.path)));
        row.setAttribute('aria-level', String(depth + 1));
        row.style.paddingLeft = `${10 + depth * 14}px`;
        row.innerHTML = `
          <span class="mono-ico">${FOLDER_SVG}</span>
          <span class="fname" title="${esc(d.path)}">${esc(d.name)}</span>
          <span class="folder-chev ${collapsed ? '' : 'open'}">${CHEV_SVG}</span>
          <button class="fmore" title="Options">⋮</button>
        `;
        row.onclick = (e) => {
          const moreBtn = e.target.closest('.fmore');
          if (moreBtn) {
            e.stopPropagation();
            const r = moreBtn.getBoundingClientRect();
            showTreeCtxMenu(r.right, r.bottom + 2, flatItem, moreBtn);
            return;
          }
          handleTreeRowClick(e, flatItem);
          if (!e.ctrlKey && !e.metaKey && !e.shiftKey) {
            if (collapsed) state.collapsedFolders.delete(d.path);
            else state.collapsedFolders.add(d.path);
            saveTreeCollapseState();
            state.selectedFolder = d.path;
            renderFilesList();
          }
        };
        row.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); showTreeCtxMenu(e.clientX, e.clientY, flatItem); };
        attachDnd(row, flatItem);
        box.appendChild(row);
        if (!collapsed) renderNode(d, depth + 1);
      }

      const sortedFiles = [...node.files].sort(cmpTree);
      for (const f of sortedFiles) {
        const flatItem = { ...f, isDir: false, depth };
        state.visibleTreeItems.push(flatItem);
        const row = document.createElement('div');
        row.className = 'tree-row'
          + (f.path === state.activeFile ? ' active' : '')
          + (state.selectedPaths.has(f.path) && f.path !== state.activeFile ? ' multi-sel' : '')
          + (state.focusedTreePath === f.path ? ' kb-focus' : '');
        row.setAttribute('role', 'treeitem');
        row.setAttribute('aria-selected', String(f.path === state.activeFile || state.selectedPaths.has(f.path)));
        row.setAttribute('aria-level', String(depth + 1));
        row.style.paddingLeft = `${12 + depth * 14}px`;
        row.innerHTML = `
          <span class="fname" title="${esc(f.path)}">${esc(f.name)}</span>
          <button class="fmore" title="Options">⋮</button>
        `;
        row.onclick = (e) => {
          const moreBtn = e.target.closest('.fmore');
          if (moreBtn) {
            e.stopPropagation();
            const r = moreBtn.getBoundingClientRect();
            showTreeCtxMenu(r.right, r.bottom + 2, flatItem, moreBtn);
            return;
          }
          handleTreeRowClick(e, flatItem);
          if (!e.ctrlKey && !e.metaKey && !e.shiftKey) {
            state.selectedFolder = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '';
            openFile(f.path);
          }
        };
        row.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); showTreeCtxMenu(e.clientX, e.clientY, flatItem); };
        attachDnd(row, flatItem);
        box.appendChild(row);
      }
    };

    renderNode(root, 0);
    updateTreeSelBar();
  }

  function handleTreeRowClick(e, item) {
    state.focusedTreePath = item.path;
    if (e.shiftKey && state.lastSelectedPath) {
      const idxA = state.visibleTreeItems.findIndex((x) => x.path === state.lastSelectedPath);
      const idxB = state.visibleTreeItems.findIndex((x) => x.path === item.path);
      if (idxA >= 0 && idxB >= 0) {
        const [lo, hi] = idxA < idxB ? [idxA, idxB] : [idxB, idxA];
        for (let i = lo; i <= hi; i++) state.selectedPaths.add(state.visibleTreeItems[i].path);
        renderFilesList();
        return;
      }
    }
    if (e.ctrlKey || e.metaKey) {
      if (state.selectedPaths.has(item.path)) state.selectedPaths.delete(item.path);
      else state.selectedPaths.add(item.path);
      state.lastSelectedPath = item.path;
      renderFilesList();
      return;
    }
    state.selectedPaths = new Set([item.path]);
    state.lastSelectedPath = item.path;
  }

  // Empty-area click, right-click, root drop & keyboard navigation on #side-files
  $('side-files').onclick = (e) => {
    if (e.target === $('side-files')) {
      state.selectedPaths.clear();
      state.selectedFolder = '';
      renderFilesList();
    }
  };
  $('side-files').oncontextmenu = (e) => {
    if (e.target === $('side-files')) {
      e.preventDefault();
      showTreeCtxMenu(e.clientX, e.clientY, null);
    }
  };
  $('side-files').onkeydown = (e) => {
    if (!state.visibleTreeItems.length) return;
    const idx = Math.max(0, state.visibleTreeItems.findIndex((x) => x.path === state.focusedTreePath));
    const cur = state.visibleTreeItems[idx];
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const nxt = state.visibleTreeItems[Math.min(state.visibleTreeItems.length - 1, idx + 1)];
      if (nxt) { state.focusedTreePath = nxt.path; renderFilesList(); }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prv = state.visibleTreeItems[Math.max(0, idx - 1)];
      if (prv) { state.focusedTreePath = prv.path; renderFilesList(); }
    } else if (e.key === 'Home') {
      e.preventDefault();
      state.focusedTreePath = state.visibleTreeItems[0].path; renderFilesList();
    } else if (e.key === 'End') {
      e.preventDefault();
      state.focusedTreePath = state.visibleTreeItems[state.visibleTreeItems.length - 1].path; renderFilesList();
    } else if (e.key === 'ArrowRight' && cur && cur.isDir) {
      e.preventDefault();
      if (state.collapsedFolders.has(cur.path)) { state.collapsedFolders.delete(cur.path); saveTreeCollapseState(); renderFilesList(); }
    } else if (e.key === 'ArrowLeft' && cur) {
      e.preventDefault();
      if (cur.isDir && !state.collapsedFolders.has(cur.path)) { state.collapsedFolders.add(cur.path); saveTreeCollapseState(); renderFilesList(); }
      else if (cur.path.includes('/')) { state.focusedTreePath = cur.path.slice(0, cur.path.lastIndexOf('/')); renderFilesList(); }
    } else if (e.key === 'Enter' && cur) {
      e.preventDefault();
      if (cur.isDir) { state.collapsedFolders.has(cur.path) ? state.collapsedFolders.delete(cur.path) : state.collapsedFolders.add(cur.path); saveTreeCollapseState(); renderFilesList(); }
      else openFile(cur.path);
    } else if (e.key === 'F2' && cur) {
      e.preventDefault();
      renameTreeItem(cur);
    } else if (e.key === 'Delete' && cur) {
      e.preventDefault();
      const sel = state.selectedPaths.size > 1 ? state.visibleTreeItems.filter((v) => state.selectedPaths.has(v.path)) : [cur];
      openDeleteConfirmModal(sel);
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const ch = e.key.toLowerCase();
      const hit = state.visibleTreeItems.slice(idx + 1).concat(state.visibleTreeItems.slice(0, idx + 1)).find((x) => x.name.toLowerCase().startsWith(ch));
      if (hit) { state.focusedTreePath = hit.path; renderFilesList(); }
    }
  };

  // External Desktop File/Folder Drag & Drop onto Sidebar (webkitGetAsEntry preserves folders!)
  async function collectDroppedFiles(items, baseFolder) {
    const out = [];
    const readEntry = (entry, prefix) => new Promise((resolve) => {
      if (entry.isFile) {
        entry.file((file) => { out.push({ file, destPath: prefix ? `${prefix}/${file.name}` : file.name }); resolve(); }, () => resolve());
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
        const readBatch = () => {
          reader.readEntries(async (entries) => {
            if (!entries.length) { resolve(); return; }
            for (const sub of entries) await readEntry(sub, nextPrefix);
            readBatch();
          }, () => resolve());
        };
        readBatch();
      } else resolve();
    });
    for (const it of Array.from(items || [])) {
      const entry = it.webkitGetAsEntry ? it.webkitGetAsEntry() : null;
      if (entry) await readEntry(entry, baseFolder || '');
      else {
        const f = it.getAsFile && it.getAsFile();
        if (f) out.push({ file: f, destPath: baseFolder ? `${baseFolder}/${f.name}` : f.name });
      }
    }
    return out;
  }

  async function uploadDroppedItems(dataTransferItems, targetFolder = '') {
    if (!state.activeRepo || !state.activeRepo.canWrite) return;
    const files = await collectDroppedFiles(dataTransferItems, targetFolder);
    if (!files.length) return;
    const prefix = targetFolder ? `${targetFolder}/` : '';
    const staged = [];
    for (const { file, destPath } of files) {
      if (file.name.toLowerCase().endsWith('.zip')) {
        try {
          toast(`Extraction de ${file.name}…`);
          const ab = await file.arrayBuffer();
          const zFiles = await extractWebZip(ab);
          for (const zf of zFiles) {
            const p = `${prefix}${zf.path}`;
            staged.push({ path: p, bytes: zf.bytes });
            expandParentsOf(p);
          }
        } catch (e) { toast(`Erreur .zip ${file.name} : ${e.message}`, 4500); }
        continue;
      }
      const cleanPath = sanitizeUploadRelPath(destPath);
      if (!cleanPath) continue;
      const ab = await file.arrayBuffer();
      staged.push({ path: cleanPath, bytes: new Uint8Array(ab) });
      expandParentsOf(cleanPath);
    }
    if (!staged.length) return;
    try {
      toast(`Import de ${staged.length} fichier(s)...`, 3500);
      await commitFilesAtomically(state.activeRepo, staged, {
        commitMsg: staged.length === 1 ? `Import de ${staged[0].path}` : `Import groupé de ${staged.length} fichier(s) via LaTeXNC Web`,
        keepExistingTree: true,
        onProgress: (m) => toast(m, 3000),
      });
      await refreshProjectFiles(false);
      rtBroadcast({ type: 'tree_changed' });
      toast(`✓ ${staged.length} fichier(s) importé(s)`);
    } catch (e) {
      toast(`Erreur import : ${e.message}`, 5000);
    }
  }

  const edSide = $('ed-sidebar');
  function clearAllDragStates() {
    if (edSide) edSide.classList.remove('ext-drag');
    document.querySelectorAll('.tree-row.drop-target').forEach((el) => el.classList.remove('drop-target'));
    state.dragPaths = [];
  }
  edSide.addEventListener('dragover', (e) => {
    if (!state.activeRepo || !state.activeRepo.canWrite) return;
    e.preventDefault();
    if (!state.dragPaths.length && e.dataTransfer && e.dataTransfer.types && Array.from(e.dataTransfer.types).includes('Files')) {
      edSide.classList.add('ext-drag');
    }
  });
  edSide.addEventListener('dragleave', (e) => {
    if (!e.relatedTarget || !edSide.contains(e.relatedTarget)) edSide.classList.remove('ext-drag');
  });
  edSide.addEventListener('drop', async (e) => {
    e.preventDefault();
    const dragged = [...state.dragPaths];
    const dtItems = e.dataTransfer && e.dataTransfer.items;
    const hasFiles = Boolean(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length);
    clearAllDragStates();
    if (!state.activeRepo || !state.activeRepo.canWrite) return;
    if (hasFiles && dtItems) {
      await uploadDroppedItems(dtItems, state.selectedFolder || '');
    } else if (dragged.length) {
      await moveTreeItems(dragged, '');
    }
  });
  window.addEventListener('drop', clearAllDragStates);
  window.addEventListener('dragend', clearAllDragStates);
  document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) clearAllDragStates(); });

  async function createNewFolderIn(folderPrefix = '') {
    if (!state.activeRepo || !state.activeRepo.canWrite) return;
    const prefix = folderPrefix !== undefined ? folderPrefix : (state.selectedFolder || '');
    const def = prefix ? `${prefix}/images` : 'images';
    const raw = prompt('Nom du nouveau dossier (ex: images, figures, chapitres) :', def);
    if (!raw || !raw.trim()) return;
    const clean = raw.trim().replace(/^\/+|\/+$/g, '').replace(/\/+/g, '/');
    const segs = clean.split('/');
    for (const seg of segs) {
      const err = validateTreeName(seg, []);
      if (err) { toast(err, 4000); return; }
    }
    const keepPath = `${clean}/.gitkeep`;
    if (state.files.some((f) => f.path === keepPath || f.path.startsWith(`${clean}/`))) {
      state.collapsedFolders.delete(clean); saveTreeCollapseState(); state.selectedFolder = clean; renderFilesList();
      toast(`Le dossier « ${clean}/ » existe déjà.`, 3500);
      return;
    }
    try {
      const apiPath = `${repoApi(state.activeRepo)}/contents/${keepPath.split('/').map(encodeURIComponent).join('/')}`;
      const existing = await gh(apiPath, { okStatuses: [404] });
      if (existing.status === 200 && existing.json && existing.json.sha) {
        state.selectedFolder = clean;
        expandParentsOf(keepPath);
        await refreshProjectFiles(false);
        toast(`Le dossier « ${clean}/ » existe déjà.`, 3500);
        return;
      }
      await gh(apiPath, {
        method: 'PUT',
        body: { message: `Création du dossier ${clean}/`, content: utf8ToB64('') },
      });
      state.selectedFolder = clean;
      expandParentsOf(keepPath);
      await refreshProjectFiles(false);
      rtBroadcast({ type: 'tree_changed' });
      toast(`✓ Dossier « ${clean}/ » créé`);
    } catch (e) { toast(`Erreur création dossier : ${e.message}`, 4500); }
  }

  const TAB_FILE_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;opacity:.75;" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>';
  const TAB_IMG_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;opacity:.75;" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>';

  function updateDirtyUi(isDirty) {
    state.dirty = Boolean(isDirty);
    const strip = $('ed-tabs-strip');
    if (!strip) return;
    const activeDot = strip.querySelector('.ed-file-tab.active .tab-dirty');
    if (activeDot) activeDot.style.display = state.dirty ? 'inline' : 'none';
  }

  function renderOpenTabs() {
    const strip = $('ed-tabs-strip');
    if (!strip) return;
    strip.innerHTML = '';
    const baseCounts = new Map();
    for (const p of state.openTabs) {
      const base = p.split('/').pop() || p;
      baseCounts.set(base, (baseCounts.get(base) || 0) + 1);
    }
    const closeTitle = (typeof uiLang !== 'undefined' && uiLang === 'en') ? 'Close tab' : 'Fermer l’onglet';
    let activeEl = null;
    for (const tabPath of state.openTabs) {
      const isActive = tabPath === state.activeFile;
      const base = tabPath.split('/').pop() || tabPath;
      const label = (baseCounts.get(base) || 0) > 1 ? tabPath : base;
      const isImg = IMAGE_RE.test(tabPath);
      const tab = document.createElement('div');
      tab.className = 'ed-file-tab' + (isActive ? ' active' : '');
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(isActive));
      tab.title = tabPath;

      const icoWrap = document.createElement('span');
      icoWrap.style.display = 'inline-flex';
      icoWrap.innerHTML = isImg ? TAB_IMG_SVG : TAB_FILE_SVG;

      const nameEl = document.createElement('span');
      nameEl.className = 'tab-name';
      nameEl.textContent = label;

      const dirtyEl = document.createElement('span');
      dirtyEl.className = 'tab-dirty';
      dirtyEl.textContent = '●';
      dirtyEl.style.display = (isActive && state.dirty) ? 'inline' : 'none';

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'tab-close';
      closeBtn.title = closeTitle;
      closeBtn.setAttribute('aria-label', `${closeTitle} ${base}`);
      closeBtn.textContent = '×';
      closeBtn.onclick = (e) => {
        e.stopPropagation();
        closeEditorTab(tabPath);
      };

      tab.onclick = () => {
        if (tabPath !== state.activeFile) openFile(tabPath);
      };
      tab.onauxclick = (e) => {
        if (e.button === 1) {
          e.preventDefault();
          closeEditorTab(tabPath);
        }
      };

      tab.appendChild(icoWrap);
      tab.appendChild(nameEl);
      tab.appendChild(dirtyEl);
      tab.appendChild(closeBtn);
      strip.appendChild(tab);
      if (isActive) activeEl = tab;
    }
    if (activeEl) {
      try { activeEl.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (_) {}
    }
  }

  if ($('ed-tabs-strip')) {
    $('ed-tabs-strip').addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        $('ed-tabs-strip').scrollLeft += e.deltaY;
      }
    }, { passive: true });
  }

  async function closeEditorTab(filePath) {
    const idx = state.openTabs.indexOf(filePath);
    if (idx === -1) return;
    if (state.activeFile === filePath && state.dirty) {
      clearTimeout(autoSaveTimer);
      await saveCurrentFile(true);
    }
    state.openTabs.splice(idx, 1);
    if (state.activeFile === filePath) {
      const nextPath = state.openTabs[Math.min(idx, state.openTabs.length - 1)] || null;
      if (nextPath) {
        await openFile(nextPath);
      } else {
        state.activeFile = null;
        state.dirty = false;
        $('img-view').style.display = 'none';
        if ($('ed-body-split')) $('ed-body-split').style.display = 'flex';
        if (isCodeZooming) settleCodeZoom();
        $('code-shell').style.display = 'block';
        $('code-editor').value = '';
        undoStack.length = 0; redoStack.length = 0;
        updateUndoRedoBtns();
        $('save-status').textContent = '';
        renderWebEditor();
        renderFilesList();
        renderOpenTabs();
      }
    } else {
      renderOpenTabs();
    }
  }

  async function openFile(filePath) {
    if (!state.activeRepo) return;
    const f = state.files.find((x) => x.path === filePath);
    if (!f) return;
    if (state.dirty && state.activeFile && state.activeFile !== filePath) {
      clearTimeout(autoSaveTimer);
      await saveCurrentFile(true);
    }
    expandParentsOf(filePath);
    if (!state.openTabs.includes(filePath)) state.openTabs.push(filePath);
    state.activeFile = filePath;
    state.activeLineNum = 1;
    state.dirty = false;
    renderFilesList();
    renderOpenTabs();

    const isPdfAsset = /\.pdf$/i.test(filePath);
    try {
      let cached = state.fileCache.get(filePath);
      if (!cached || cached.sha !== f.sha || (isPdfAsset && !cached.pdfBytes)) {
        const blob = await gh(`${repoApi(state.activeRepo)}/git/blobs/${f.sha}`);
        const rawB64 = String(blob.json.content || '').replace(/\s+/g, '');
        if (isPdfAsset) {
          cached = { sha: f.sha, pdfBytes: b64ToBytes(rawB64) };
        } else if (f.isImage) {
          const ext = filePath.split('.').pop().toLowerCase().replace('jpg', 'jpeg');
          const mime = ext === 'svg' ? 'image/svg+xml' : `image/${ext}`;
          cached = { sha: f.sha, dataUrl: `data:${mime};base64,${rawB64}` };
        } else {
          cached = { sha: f.sha, text: b64ToUtf8(rawB64) };
        }
        state.fileCache.set(filePath, cached);
      }

      if (f.isImage || isPdfAsset) {
        if ($('btn-bib-doi')) $('btn-bib-doi').classList.remove('show');
        if ($('ed-body-split')) $('ed-body-split').style.display = 'none';
        $('code-shell').style.display = 'none';
        if ($('visual-editor')) $('visual-editor').classList.remove('open');
        $('img-view').style.display = 'flex';
        const pdfBox = $('asset-pdf-view');
        if (isPdfAsset && cached.pdfBytes) {
          $('img-preview').style.display = 'none';
          if (pdfBox) {
            pdfBox.style.display = 'flex';
            pdfBox.innerHTML = `<div style="font-size:12px;color:var(--text-3);padding:16px;">${window.getUiLang && window.getUiLang() === 'en' ? 'Loading PDF preview…' : 'Chargement de l’aperçu PDF…'}</div>`;
            (async () => {
              try {
                const pdfjsLib = window.pdfjsLib || await import('/vendor/pdfjs-6.2.108/build/pdf.mjs');
                window.pdfjsLib = pdfjsLib;
                pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs-6.2.108/build/pdf.worker.mjs';
                const doc = await pdfjsLib.getDocument({
                  data: cached.pdfBytes.slice(0),
                  enableScripting: false,
                  cMapUrl: '/vendor/pdfjs-6.2.108/cmaps/',
                  cMapPacked: true,
                  standardFontDataUrl: '/vendor/pdfjs-6.2.108/standard_fonts/',
                  wasmUrl: '/vendor/pdfjs-6.2.108/wasm/',
                }).promise;
                if (state.activeFile !== filePath) return;
                pdfBox.innerHTML = '';
                const dpr = Math.min(window.devicePixelRatio || 1, 2);
                const maxPages = Math.min(doc.numPages, 30);
                for (let p = 1; p <= maxPages; p++) {
                  const page = await doc.getPage(p);
                  if (state.activeFile !== filePath) return;
                  const vp = page.getViewport({ scale: 1.35 });
                  const cv = document.createElement('canvas');
                  cv.width = Math.round(vp.width * dpr);
                  cv.height = Math.round(vp.height * dpr);
                  cv.style.width = `${Math.round(vp.width)}px`;
                  const ctx = cv.getContext('2d');
                  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
                  await page.render({ canvasContext: ctx, viewport: vp }).promise;
                  pdfBox.appendChild(cv);
                }
              } catch (err) {
                if (state.activeFile === filePath && pdfBox) {
                  pdfBox.innerHTML = `<div style="font-size:12px;color:var(--danger);padding:16px;">${esc(err && err.message ? err.message : 'PDF preview error')}</div>`;
                }
              }
            })();
          }
        } else {
          if (pdfBox) { pdfBox.style.display = 'none'; pdfBox.innerHTML = ''; }
          $('img-preview').style.display = 'block';
          $('img-preview').src = cached.dataUrl;
        }
        $('img-meta').textContent = filePath;
        $('btn-img-dl').onclick = () => downloadSingleRepoFile(f);
      } else {
        $('img-view').style.display = 'none';
        if ($('asset-pdf-view')) { $('asset-pdf-view').style.display = 'none'; $('asset-pdf-view').innerHTML = ''; }
        if ($('ed-body-split')) $('ed-body-split').style.display = 'flex';
        if (isCodeZooming) settleCodeZoom();
        $('code-shell').style.display = 'block';
        $('code-shell').scrollTop = 0;
        $('code-shell').scrollLeft = 0;
        state.foldedBlocks = new Map();
        $('code-editor').value = cached.text || '';
        undoStack.length = 0; redoStack.length = 0;
        undoStack.push({ text: $('code-editor').value, pos: 0 });
        updateUndoRedoBtns();
        $('save-status').textContent = '✓ Enregistré';
        if ($('btn-bib-doi')) {
          const showDoi = Boolean(filePath.toLowerCase().endsWith('.bib') && state.activeRepo && state.activeRepo.canWrite);
          $('btn-bib-doi').classList.toggle('show', showDoi);
        }
        renderWebEditor();
        if (typeof window.lncOnReviewFileSwitch === 'function') window.lncOnReviewFileSwitch();
        if (typeof window.lncOnVisualFileSwitch === 'function') window.lncOnVisualFileSwitch(filePath);
        if (typeof window.lncOnAiFileSwitch === 'function') window.lncOnAiFileSwitch(filePath);
        scheduleRealtimeBroadcast(false);
        prefetchBibFilesForAutocomplete();
      }
    } catch (e) { toast(`Erreur lecture : ${e.message}`, 4000); }
  }

  // --- One-Click Undo / Redo Stack (↶ / ↷) + Auto-Save to GitHub ---
  const undoStack = [];
  const redoStack = [];
  let autoSaveTimer = null;
  let isSaving = false;

  function updateUndoRedoBtns() {
    if ($('btn-undo')) $('btn-undo').disabled = undoStack.length <= 1;
    if ($('btn-redo')) $('btn-redo').disabled = redoStack.length === 0;
  }
  function recordUndoSnapshot() {
    const ed = $('code-editor');
    const top = undoStack[undoStack.length - 1];
    if (!top || top.text !== ed.value) {
      undoStack.push({ text: ed.value, pos: ed.selectionStart || 0 });
      if (undoStack.length > 120) undoStack.shift();
      redoStack.length = 0;
      updateUndoRedoBtns();
    }
  }
  function applyHistoryEntry(entry) {
    const ed = $('code-editor');
    const shell = _shellEl || $('code-shell');
    const prevScrollTop = shell ? shell.scrollTop : 0;
    const prevScrollLeft = shell ? shell.scrollLeft : 0;
    const prevText = ed.value;
    const nextText = entry.text;
    // Keep cursor at exact edit spot (or previous cursor position), never jumping to line 1!
    let targetPos = typeof entry.pos === 'number' && entry.pos > 0 ? entry.pos : ed.selectionStart || 0;
    if (prevText !== nextText) {
      let diffPos = 0;
      const minLen = Math.min(prevText.length, nextText.length);
      while (diffPos < minLen && prevText[diffPos] === nextText[diffPos]) diffPos++;
      targetPos = diffPos;
    }
    targetPos = Math.max(0, Math.min(nextText.length, targetPos));
    ed.value = nextText;
    try { ed.focus({ preventScroll: true }); } catch (_) { ed.focus(); }
    ed.setSelectionRange(targetPos, targetPos);
    updateWebActiveLine();
    renderWebEditor();
    if (shell) { shell.scrollTop = prevScrollTop; shell.scrollLeft = prevScrollLeft; }
    requestAnimationFrame(() => {
      if (shell) { shell.scrollTop = prevScrollTop; shell.scrollLeft = prevScrollLeft; }
    });
    if (typeof window.lncRefreshVisualIfOpen === 'function') window.lncRefreshVisualIfOpen(true);
    state.dirty = true;
    updateDirtyUi(true);
    $('save-status').textContent = 'Modification…';
    scheduleRealtimeBroadcast(true);
    scheduleAutoSave();
    updateUndoRedoBtns();
  }
  function doUndo() {
    if (!state.activeRepo || !state.activeRepo.canWrite || undoStack.length <= 1) return;
    const cur = undoStack.pop();
    redoStack.push(cur);
    applyHistoryEntry(undoStack[undoStack.length - 1]);
  }
  function doRedo() {
    if (!state.activeRepo || !state.activeRepo.canWrite || !redoStack.length) return;
    const next = redoStack.pop();
    undoStack.push(next);
    applyHistoryEntry(next);
  }
  $('btn-undo').onclick = doUndo;
  $('btn-redo').onclick = doRedo;

  // --- Overleaf Ergonomic LaTeX Formatting Toolbar (Web) ---
  function webWrapSel(before, after, placeholder = '') {
    if (!state.activeRepo || !state.activeRepo.canWrite) return;
    const ed = $('code-editor');
    const shell = _shellEl || $('code-shell');
    const st = shell ? shell.scrollTop : 0, sl = shell ? shell.scrollLeft : 0;
    const s = ed.selectionStart, end = ed.selectionEnd;
    const sel = ed.value.slice(s, end) || placeholder;
    ed.value = ed.value.slice(0, s) + before + sel + after + ed.value.slice(end);
    try { ed.focus({ preventScroll: true }); } catch (_) { ed.focus(); }
    ed.setSelectionRange(s + before.length, s + before.length + sel.length);
    ed.dispatchEvent(new Event('input', { bubbles: true }));
    if (shell) { shell.scrollTop = st; shell.scrollLeft = sl; }
  }
  function webInsertSnippet(snippet, cursorBack = 0) {
    if (!state.activeRepo || !state.activeRepo.canWrite) return;
    const ed = $('code-editor');
    const shell = _shellEl || $('code-shell');
    const st = shell ? shell.scrollTop : 0, sl = shell ? shell.scrollLeft : 0;
    const s = ed.selectionStart, end = ed.selectionEnd;
    ed.value = ed.value.slice(0, s) + snippet + ed.value.slice(end);
    const pos = Math.max(s, s + snippet.length - cursorBack);
    try { ed.focus({ preventScroll: true }); } catch (_) { ed.focus(); }
    ed.setSelectionRange(pos, pos);
    ed.dispatchEvent(new Event('input', { bubbles: true }));
    if (shell) { shell.scrollTop = st; shell.scrollLeft = sl; }
  }
  function webToggleComment() {
    if (!state.activeRepo || !state.activeRepo.canWrite) return;
    const ed = $('code-editor');
    const shell = _shellEl || $('code-shell');
    const st = shell ? shell.scrollTop : 0, sl = shell ? shell.scrollLeft : 0;
    const val = ed.value, s = ed.selectionStart, end = ed.selectionEnd;
    const ls = val.lastIndexOf('\n', s - 1) + 1;
    const leIdx = val.indexOf('\n', end);
    const le = leIdx === -1 ? val.length : leIdx;
    const lines = val.slice(ls, le).split('\n');
    const allC = lines.every((l) => /^\s*%/.test(l));
    const rep = lines.map((l) => (allC ? l.replace(/^(\s*)%\s?/, '$1') : `% ${l}`)).join('\n');
    ed.value = val.slice(0, ls) + rep + val.slice(le);
    try { ed.focus({ preventScroll: true }); } catch (_) { ed.focus(); }
    ed.setSelectionRange(ls, ls + rep.length);
    ed.dispatchEvent(new Event('input', { bubbles: true }));
    if (shell) { shell.scrollTop = st; shell.scrollLeft = sl; }
  }

  if ($('web-style-sel')) $('web-style-sel').onchange = (e) => {
    const cmd = e.target.value; e.target.value = '';
    if (!cmd) return;
    if (typeof window.lncHandleVisualFormat === 'function' && window.lncHandleVisualFormat('heading', cmd)) return;
    webWrapSel(`\\${cmd}{`, '}', 'Titre');
  };
  if ($('wfmt-bold')) {
    $('wfmt-bold').onmousedown = (e) => { if ($('visual-editor') && $('visual-editor').classList.contains('open')) e.preventDefault(); };
    $('wfmt-bold').onclick = () => {
      if (typeof window.lncHandleVisualFormat === 'function' && window.lncHandleVisualFormat('bold')) return;
      webWrapSel('\\textbf{', '}', 'texte');
    };
  }
  if ($('wfmt-italic')) {
    $('wfmt-italic').onmousedown = (e) => { if ($('visual-editor') && $('visual-editor').classList.contains('open')) e.preventDefault(); };
    $('wfmt-italic').onclick = () => {
      if (typeof window.lncHandleVisualFormat === 'function' && window.lncHandleVisualFormat('italic')) return;
      webWrapSel('\\emph{', '}', 'texte');
    };
  }
  if ($('wfmt-link')) $('wfmt-link').onclick = () => {
    if (typeof window.lncHandleVisualFormat === 'function' && window.lncHandleVisualFormat('insert', '\\href{https://}{lien}')) return;
    webWrapSel('\\href{https://}{', '}', 'lien');
  };
  if ($('wfmt-ref')) $('wfmt-ref').onclick = () => {
    if (typeof window.lncHandleVisualFormat === 'function' && window.lncHandleVisualFormat('insert', '\\ref{label}')) return;
    webInsertSnippet('\\ref{}', 1);
  };
  if ($('wfmt-cite')) $('wfmt-cite').onclick = () => {
    if (typeof window.lncHandleVisualFormat === 'function' && window.lncHandleVisualFormat('insert', '\\cite{cle}')) return;
    webInsertSnippet('\\cite{}', 1);
  };
  if ($('wfmt-fig')) $('wfmt-fig').onclick = () => {
    const sn = '\n\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=0.75\\textwidth]{image.png}\n  \\caption{Légende}\n  \\label{fig:exemple}\n\\end{figure}\n';
    if (typeof window.lncHandleVisualFormat === 'function' && window.lncHandleVisualFormat('block', sn)) return;
    webInsertSnippet(sn, 0);
  };
  if ($('wfmt-tbl')) $('wfmt-tbl').onclick = () => {
    const sn = '\n\\begin{table}[htbp]\n  \\centering\n  \\begin{tabular}{lcc}\n    \\toprule\n    Colonne 1 & Colonne 2 & Colonne 3 \\\\\n    \\midrule\n    A & B & C \\\\\n    \\bottomrule\n  \\end{tabular}\n  \\caption{Tableau}\n\\end{table}\n';
    if (typeof window.lncHandleVisualFormat === 'function' && window.lncHandleVisualFormat('block', sn)) return;
    webInsertSnippet(sn, 0);
  };
  if ($('wfmt-math-in')) $('wfmt-math-in').onclick = () => {
    if (typeof window.lncHandleVisualFormat === 'function' && window.lncHandleVisualFormat('insert', '$x$')) return;
    webWrapSel('$', '$', 'x');
  };
  if ($('wfmt-math-blk')) $('wfmt-math-blk').onclick = () => {
    const sn = '\n\\[\n  E = mc^2\n\\]\n';
    if (typeof window.lncHandleVisualFormat === 'function' && window.lncHandleVisualFormat('block', sn)) return;
    webInsertSnippet('\n\\[\n  \n\\]\n', 5);
  };
  if ($('wfmt-ul')) $('wfmt-ul').onclick = () => {
    const sn = '\n\\begin{itemize}\n  \\item Premier élément\n\\end{itemize}\n';
    if (typeof window.lncHandleVisualFormat === 'function' && window.lncHandleVisualFormat('block', sn)) return;
    webInsertSnippet('\n\\begin{itemize}\n  \\item \n\\end{itemize}\n', 15);
  };
  if ($('wfmt-ol')) $('wfmt-ol').onclick = () => {
    const sn = '\n\\begin{enumerate}\n  \\item Premier élément\n\\end{enumerate}\n';
    if (typeof window.lncHandleVisualFormat === 'function' && window.lncHandleVisualFormat('block', sn)) return;
    webInsertSnippet('\n\\begin{enumerate}\n  \\item \n\\end{enumerate}\n', 17);
  };
  if ($('wfmt-cmt')) $('wfmt-cmt').onclick = webToggleComment;

  const WEB_SYMS = [
    ['α','\\alpha'],['β','\\beta'],['γ','\\gamma'],['δ','\\delta'],['ε','\\varepsilon'],['λ','\\lambda'],
    ['μ','\\mu'],['π','\\pi'],['σ','\\sigma'],['ω','\\omega'],['Δ','\\Delta'],['Ω','\\Omega'],
    ['∑','\\sum'],['∫','\\int'],['∞','\\infty'],['±','\\pm'],['≤','\\le'],['≥','\\ge'],
    ['≠','\\neq'],['≈','\\approx'],['→','\\to'],['⇒','\\Rightarrow'],['∀','\\forall'],['∈','\\in'],
  ];
  if ($('web-sym-grid')) {
    $('web-sym-grid').innerHTML = '';
    for (const [glyph, tex] of WEB_SYMS) {
      const b = document.createElement('button');
      b.textContent = glyph; b.title = tex;
      b.onclick = () => {
        $('web-sym-pop').classList.remove('open');
        if (typeof window.lncHandleVisualFormat === 'function' && window.lncHandleVisualFormat('insert', `$${tex}$`)) return;
        webInsertSnippet(tex + ' ');
      };
      $('web-sym-grid').appendChild(b);
    }
  }
  // Portal all fixed Studio toolbar popovers directly onto <body> so no pane stacking context can clip them,
  // and guarantee mutual exclusion whenever any popover/menu is opened.
  const STUDIO_POPOVER_IDS = ['ed-settings-pop', 'mode-menu', 'ed-more-menu', 'compile-opts-menu', 'web-sym-pop', 'ai-hist-pop', 'ai-mode-pop', 'ai-model-pop'];
  for (const id of ['ed-settings-pop', 'mode-menu', 'ed-more-menu', 'compile-opts-menu', 'web-sym-pop']) {
    const el = $(id);
    if (el && el.parentElement !== document.body) document.body.appendChild(el);
  }
  function closeAllStudioPopovers(exceptEl = null) {
    for (const id of STUDIO_POPOVER_IDS) {
      const el = $(id);
      if (el && el !== exceptEl) el.classList.remove('open');
    }
    if (exceptEl !== $('tree-ctx-menu') && typeof closeTreeCtxMenu === 'function') closeTreeCtxMenu();
    if (exceptEl !== $('tree-plus-menu') && typeof closePlusMenu === 'function') closePlusMenu();
    if (exceptEl !== $('proj-switcher-menu') && typeof closeProjSwitcher === 'function') closeProjSwitcher();
    if (exceptEl !== $('tree-sort-menu') && $('tree-sort-menu')) $('tree-sort-menu').classList.remove('open');
    if (exceptEl !== $('ed-settings-pop') && $('btn-ed-settings')) $('btn-ed-settings').classList.remove('active');
    if (exceptEl !== $('mode-menu') && $('btn-suggest-mode')) $('btn-suggest-mode').setAttribute('aria-expanded', 'false');
    if (exceptEl !== $('ai-mode-pop') && $('btn-ai-mode-pick')) $('btn-ai-mode-pick').setAttribute('aria-expanded', 'false');
    if (exceptEl !== $('ai-model-pop') && $('btn-ai-model-pick')) $('btn-ai-model-pick').setAttribute('aria-expanded', 'false');
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAllStudioPopovers(); });

  if ($('wfmt-sym')) $('wfmt-sym').onclick = (e) => {
    e.stopPropagation();
    const pop = $('web-sym-pop');
    const wasOpen = pop.classList.contains('open');
    closeAllStudioPopovers();
    if (wasOpen) return;
    const r = e.currentTarget.getBoundingClientRect();
    pop.classList.add('open');
    pop.style.left = `${Math.max(8, Math.min(window.innerWidth - 270, r.left))}px`;
    pop.style.top = `${r.bottom + 4}px`;
  };
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#web-sym-pop') && !e.target.closest('#wfmt-sym')) { const p = $('web-sym-pop'); if (p) p.classList.remove('open'); }
    if (!e.target.closest('#ed-settings-pop') && !e.target.closest('#btn-ed-settings') && !e.target.closest('#btn-ed-settings-mini')) { const s = $('ed-settings-pop'); if (s) s.classList.remove('open'); const b = $('btn-ed-settings'); if (b) b.classList.remove('active'); }
  });
  if ($('btn-ed-settings')) $('btn-ed-settings').onclick = (e) => {
    e.stopPropagation();
    const pop = $('ed-settings-pop');
    const wasOpen = pop.classList.contains('open');
    closeAllStudioPopovers();
    if (wasOpen) return;
    const r = e.currentTarget.getBoundingClientRect();
    pop.classList.add('open');
    e.currentTarget.classList.add('active');
    pop.style.left = `${Math.max(8, Math.min(window.innerWidth - 278, r.right - 268))}px`;
    pop.style.top = `${r.bottom + 6}px`;
  };

  function scheduleAutoSave() {
    if (!state.activeRepo || !state.activeRepo.canWrite) return;
    clearTimeout(autoSaveTimer);
    autoSaveTimer = setTimeout(() => { saveAndPushFile(true); }, 2500);
  }

  $('code-editor').addEventListener('beforeinput', () => {
    const sh = $('code-shell');
    preInputScrollTop = sh ? sh.scrollTop : null;
  });
  $('code-editor').oninput = () => {
    updateWebActiveLine(true, true, false);
    renderWebEditor(true);
    preInputScrollTop = null;
    ensureCaretVisible(8);
    updateEditorAutocomplete();
    if (!state.activeRepo || !state.activeRepo.canWrite) return;
    recordUndoSnapshot();
    if (!state.dirty) {
      state.dirty = true;
      updateDirtyUi(true);
      $('save-status').textContent = 'Modification…';
    }
    scheduleRealtimeBroadcast(true);
    scheduleAutoSave();
    scheduleAutoCompile();
  };
  // Zero-delay active-line band & custom caret tracking (instant on mouse press, arrow repeat, selection & focus!)
  const _codeEdEl = $('code-editor');
  if ($('code-shell')) $('code-shell').classList.add('has-custom-caret');
  document.addEventListener('selectionchange', () => {
    if (document.activeElement === _codeEdEl) updateWebActiveLine(true);
  });
  _codeEdEl.addEventListener('pointerdown', () => {
    queueMicrotask(() => updateWebActiveLine(true));
    requestAnimationFrame(() => updateWebActiveLine(true));
  }, { passive: true });
  _codeEdEl.addEventListener('focus', () => {
    updateWebActiveLine(true);
    requestAnimationFrame(() => updateCustomCaret(true));
  });
  _codeEdEl.addEventListener('blur', hideCustomCaret);
  _codeEdEl.addEventListener('compositionstart', () => {
    caretComposing = true;
    if ($('code-shell')) $('code-shell').classList.add('ime-composing');
    hideCustomCaret();
  });
  _codeEdEl.addEventListener('compositionend', () => {
    caretComposing = false;
    if ($('code-shell')) $('code-shell').classList.remove('ime-composing');
    updateWebActiveLine(true);
  });
  _codeEdEl.addEventListener('click', () => { updateWebActiveLine(true); updateEditorAutocomplete(); scheduleRealtimeBroadcast(false); });
  _codeEdEl.addEventListener('keyup', (e) => {
    if (!['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(e.key)) updateEditorAutocomplete();
    updateWebActiveLine(true);
    if (['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'PageDown', 'PageUp', 'Home', 'End'].includes(e.key)) ensureCaretVisible();
    else if (e.key === 'Enter') ensureCaretVisible(8);
    scheduleRealtimeBroadcast(false);
  });
  let navCaretRaf = 0;
  _codeEdEl.addEventListener('keydown', (e) => {
    if (!e.ctrlKey && !e.metaKey && !e.altKey && ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'PageDown', 'PageUp', 'Home', 'End'].includes(e.key)) {
      queueMicrotask(() => updateWebActiveLine(true));
      if (!navCaretRaf) {
        navCaretRaf = requestAnimationFrame(() => {
          navCaretRaf = 0;
          updateWebActiveLine(true);
          ensureCaretVisible();
        });
      }
    }
  });
  if ($('code-shell')) {
    $('code-shell').addEventListener('scroll', () => {
      const ac = $('ed-ac-pop');
      if (ac && ac.classList.contains('open')) hideEditorAutocomplete();
    }, { passive: true });
  }

  $('code-editor').addEventListener('keydown', (e) => {
    if (handleAutocompleteKeydown(e)) return;
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
      e.preventDefault(); openProjectSearchModal(); return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (state.activeRepo && state.activeRepo.canWrite) saveAndPushFile(false);
    } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
      e.preventDefault(); doUndo();
    } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
      e.preventDefault(); doRedo();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
      e.preventDefault(); webWrapSel('\\textbf{', '}', 'texte');
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'i') {
      e.preventDefault(); webWrapSel('\\emph{', '}', 'texte');
    } else if ((e.ctrlKey || e.metaKey) && e.key === '/') {
      e.preventDefault(); webToggleComment();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const ed = $('code-editor');
      const v = ed.value;
      const s = ed.selectionStart, end = ed.selectionEnd;
      if (e.shiftKey || (s !== end && v.slice(s, end).includes('\n'))) {
        const lineStart = v.lastIndexOf('\n', s - 1) + 1;
        const block = v.slice(lineStart, end);
        const lines = block.split('\n');
        let firstDelta = 0;
        const transformed = lines.map((ln, idx) => {
          if (e.shiftKey) {
            const m = ln.match(/^( {1,2}|\t)/);
            if (!m) return ln;
            if (idx === 0) firstDelta = -m[1].length;
            return ln.slice(m[1].length);
          }
          if (idx === 0) firstDelta = 2;
          return '  ' + ln;
        }).join('\n');
        ed.setRangeText(transformed, lineStart, end, 'select');
        const newStart = Math.max(lineStart, s + firstDelta);
        const newEnd = lineStart + transformed.length;
        ed.setSelectionRange(newStart, newEnd);
        ed.dispatchEvent(new Event('input', { bubbles: true }));
      } else {
        ed.value = v.slice(0, s) + '  ' + v.slice(end);
        ed.setSelectionRange(s + 2, s + 2);
        ed.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
  });

  async function saveAndPushFile(silent = true) {
    if (isSaving || !state.activeRepo || !state.activeRepo.canWrite || !state.activeFile || !state.dirty) return;
    const f = state.files.find((x) => x.path === state.activeFile);
    if (!f || f.isImage) return;
    isSaving = true;
    $('save-status').textContent = 'Sauvegarde…';
    try {
      const content = getEditorFullText();
      const apiPath = `${repoApi(state.activeRepo)}/contents/${state.activeFile.split('/').map(encodeURIComponent).join('/')}`;
      let res = await gh(apiPath, {
        method: 'PUT',
        okStatuses: [409],
        body: {
          message: `Modification de ${state.activeFile} via LaTeXNC Web`,
          content: utf8ToB64(content),
          sha: f.sha,
        },
      });
      if (res.status === 409) {
        const latest = await gh(apiPath);
        if (latest.json && latest.json.sha) {
          f.sha = latest.json.sha;
          res = await gh(apiPath, {
            method: 'PUT',
            body: {
              message: `Modification de ${state.activeFile} via LaTeXNC Web`,
              content: utf8ToB64(content),
              sha: f.sha,
            },
          });
        }
      }
      const newSha = res.json && res.json.content && res.json.content.sha;
      if (newSha) {
        f.sha = newSha;
        state.fileCache.set(state.activeFile, { sha: newSha, text: content });
      }
      updateDirtyUi(false);
      $('save-status').textContent = '✓ Enregistré';
      if (!silent) toast('✓ Enregistré sur GitHub', 2000);
    } catch (e) {
      $('save-status').textContent = 'Non enregistré';
      if (!silent) toast(`Erreur enregistrement : ${e.message}`, 4500);
    } finally {
      isSaving = false;
    }
  }

  async function createNewFileInFolder(folderPrefix = '') {
    if (!state.activeRepo || !state.activeRepo.canWrite) return;
    const def = folderPrefix ? `${folderPrefix}/nouveau.tex` : (state.selectedFolder ? `${state.selectedFolder}/nouveau.tex` : 'nouveau.tex');
    const p = prompt('Chemin du nouveau fichier (ex: chapitres/intro.tex) :', def);
    if (!p || !p.trim()) return;
    const clean = p.trim().replace(/^\/+/, '').replace(/\/+/g, '/');
    try {
      const apiPath = `${repoApi(state.activeRepo)}/contents/${clean.split('/').map(encodeURIComponent).join('/')}`;
      const existing = await gh(apiPath, { okStatuses: [404] });
      if (existing.status === 200 && existing.json && existing.json.sha) {
        expandParentsOf(clean);
        await refreshProjectFiles(false);
        await openFile(clean);
        toast(`Le fichier « ${clean} » existe déjà.`, 3500);
        return;
      }
      await gh(apiPath, {
        method: 'PUT',
        body: { message: `Ajout de ${clean}`, content: utf8ToB64(clean.endsWith('.tex') ? '% Nouveau fichier LaTeX\n' : '') },
      });
      expandParentsOf(clean);
      await refreshProjectFiles(false);
      rtBroadcast({ type: 'tree_changed' });
      await openFile(clean);
      toast(`✓ ${clean} créé`);
    } catch (e) { toast(`Erreur : ${e.message}`, 4500); }
  }

  function triggerFilePicker(inputEl, targetFolder = '') {
    if (!inputEl || !state.activeRepo || !state.activeRepo.canWrite) return;
    state.uploadTargetFolder = targetFolder || '';
    closePlusMenu();
    inputEl.value = '';
    try {
      if (typeof inputEl.showPicker === 'function') inputEl.showPicker();
      else inputEl.click();
    } catch (_) {
      inputEl.click();
    }
  }

  let uploadModalFolder = '';
  function closeUploadModal() {
    if ($('upload-modal')) $('upload-modal').classList.remove('open');
  }
  function openUploadModal(targetFolder = '') {
    if (!state.activeRepo || !state.activeRepo.canWrite) return;
    closePlusMenu();
    uploadModalFolder = targetFolder || '';
    const destPill = $('upload-modal-dest');
    if (destPill) {
      if (uploadModalFolder) {
        destPill.textContent = `${uploadModalFolder}/`;
        destPill.style.display = 'inline-flex';
      } else {
        destPill.style.display = 'none';
      }
    }
    if ($('upload-modal')) $('upload-modal').classList.add('open');
  }
  if ($('btn-upm-close')) $('btn-upm-close').onclick = closeUploadModal;
  if ($('upload-modal')) {
    $('upload-modal').addEventListener('click', (e) => { if (e.target === $('upload-modal')) closeUploadModal(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('upload-modal').classList.contains('open')) closeUploadModal(); });
  }
  if ($('btn-upm-files')) {
    $('btn-upm-files').onclick = () => {
      const dst = uploadModalFolder;
      closeUploadModal();
      triggerFilePicker($('hidden-upload'), dst);
    };
  }
  if ($('btn-upm-folder')) {
    $('btn-upm-folder').onclick = () => {
      const dst = uploadModalFolder;
      closeUploadModal();
      triggerFilePicker($('hidden-upload-folder'), dst);
    };
  }
  if ($('upload-modal-dropzone')) {
    const dz = $('upload-modal-dropzone');
    dz.ondragover = (e) => { e.preventDefault(); dz.style.borderColor = 'var(--accent)'; dz.style.background = 'var(--ol-green-soft)'; };
    dz.ondragleave = () => { dz.style.borderColor = 'var(--border-2)'; dz.style.background = 'var(--bg-2)'; };
    dz.ondrop = async (e) => {
      e.preventDefault(); e.stopPropagation();
      dz.style.borderColor = 'var(--border-2)'; dz.style.background = 'var(--bg-2)';
      const dst = uploadModalFolder;
      closeUploadModal();
      if (e.dataTransfer && e.dataTransfer.items && e.dataTransfer.items.length) {
        await uploadDroppedItems(e.dataTransfer.items, dst);
      } else if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
        state.uploadTargetFolder = dst;
        await uploadSelectedFiles(Array.from(e.dataTransfer.files), false);
      }
    };
  }

  $('btn-add-file').onclick = () => {
    closePlusMenu();
    createNewFileInFolder(state.selectedFolder || '');
  };

  $('btn-add-folder').onclick = () => {
    closePlusMenu();
    createNewFolderIn(state.selectedFolder || '');
  };

  $('btn-upload-files').onclick = () => openUploadModal(state.selectedFolder || '');

  function sanitizeUploadRelPath(raw) {
    const clean = String(raw || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+/g, '/');
    if (!clean) return '';
    const parts = clean.split('/').filter(Boolean);
    if (!parts.length || parts.some((seg) => seg === '.' || seg === '..' || seg.includes('\0'))) return '';
    const joined = parts.join('/');
    if (/(^|\/)(\.git|\.github|__MACOSX)(\/|$)/i.test(joined)) return '';
    if (/(^|\/)(\.DS_Store|Thumbs\.db)$/i.test(joined)) return '';
    if (joined.toLowerCase() === '.latexnc-rt-key.json') return '';
    if (/(^|\/)(wrangler\.(toml|jsonc?)|_headers|_redirects|deploy\.sh|\.gitlab-ci\.yml)$/i.test(joined)) return '';
    return joined;
  }

  async function uploadSelectedFiles(list, useRelativePath = false) {
    if (!list.length || !state.activeRepo || !state.activeRepo.canWrite) return;
    const prefix = state.uploadTargetFolder ? `${state.uploadTargetFolder}/` : '';
    state.uploadTargetFolder = '';
    const staged = [];
    for (const file of list) {
      if (!useRelativePath && file.name.toLowerCase().endsWith('.zip')) {
        try {
          toast(`Extraction de ${file.name}…`);
          const ab = await file.arrayBuffer();
          const zFiles = await extractWebZip(ab);
          for (const zf of zFiles) {
            const destPath = `${prefix}${zf.path}`;
            staged.push({ path: destPath, bytes: zf.bytes });
            expandParentsOf(destPath);
          }
        } catch (e) { toast(`Erreur .zip ${file.name} : ${e.message}`, 4500); }
        continue;
      }
      const rel = sanitizeUploadRelPath(useRelativePath ? (file.webkitRelativePath || file.name) : file.name);
      if (!rel) continue;
      const ab = await file.arrayBuffer();
      const destPath = `${prefix}${rel}`;
      staged.push({ path: destPath, bytes: new Uint8Array(ab) });
      expandParentsOf(destPath);
    }
    if (!staged.length) return;
    try {
      toast(`Import de ${staged.length} fichier(s)...`, 3500);
      await commitFilesAtomically(state.activeRepo, staged, {
        commitMsg: staged.length === 1 ? `Import de ${staged[0].path}` : `Import groupé de ${staged.length} fichier(s) via LaTeXNC Web`,
        keepExistingTree: true,
        onProgress: (m) => toast(m, 3000),
      });
      await refreshProjectFiles(false);
      rtBroadcast({ type: 'tree_changed' });
      toast(`✓ ${staged.length} fichier(s) importé(s)${prefix ? ` dans ${prefix}` : ''}`);
    } catch (e) {
      toast(`Erreur import : ${e.message}`, 5000);
    }
  }

  $('hidden-upload').onchange = async (ev) => {
    const list = Array.from(ev.target.files || []);
    ev.target.value = '';
    await uploadSelectedFiles(list, false);
  };
  if ($('hidden-upload-folder')) {
    $('hidden-upload-folder').onchange = async (ev) => {
      const list = Array.from(ev.target.files || []);
      ev.target.value = '';
      await uploadSelectedFiles(list, true);
    };
  }

  // --- Pure-JS SyncTeX Parser (for GitHub Actions preview.synctex.gz) ---
  function parseWebSynctex(text) {
    const inputs = new Map();
    const pages = new Map(); // page -> [{ tag, line, x, y, w, h }]
    let unit = 1, mag = 1000, curPage = 0;
    const lines = String(text || '').split(/\r?\n/);
    for (const ln of lines) {
      if (ln.startsWith('Input:')) {
        const idx = ln.indexOf(':', 6);
        if (idx > 6) {
          const tag = parseInt(ln.slice(6, idx), 10);
          let file = ln.slice(idx + 1).trim().replace(/\\/g, '/').replace(/^\/github\/workspace\//i, '').replace(/^\.\//, '');
          inputs.set(tag, file);
        }
      } else if (ln.startsWith('Unit:')) unit = parseFloat(ln.slice(5)) || 1;
      else if (ln.startsWith('Magnification:')) mag = parseFloat(ln.slice(14)) || 1000;
      else if (ln.startsWith('{')) {
        curPage = parseInt(ln.slice(1), 10) || 0;
        if (curPage && !pages.has(curPage)) pages.set(curPage, []);
      } else if (curPage && /^[vhxkgr$\[]/.test(ln)) {
        const m = ln.match(/^[vhxkgr$\[](\d+),(\d+):(-?\d+),(-?\d+)(?::(-?\d+),(-?\d+))?/);
        if (m) {
          const scale = (unit * (mag / 1000)) / 65536;
          pages.get(curPage).push({
            tag: parseInt(m[1], 10),
            line: parseInt(m[2], 10),
            x: parseInt(m[3], 10) * scale,
            y: parseInt(m[4], 10) * scale,
            w: m[5] ? parseInt(m[5], 10) * scale : 0,
            h: m[6] ? parseInt(m[6], 10) * scale : 12,
          });
        }
      }
    }
    return { inputs, pages };
  }

  function lookupWebSynctex(page, xPt, yPt) {
    if (!state.synctexData) return { ok: false, code: 'NO_SYNCTEX_DATA' };
    const recs = state.synctexData.pages.get(page) || [];
    if (!recs.length) return { ok: false, code: 'NO_MATCH' };
    let best = null, bestDist = Infinity;
    for (const r of recs) {
      const dx = r.w > 0 && xPt >= r.x && xPt <= r.x + r.w ? 0 : Math.min(Math.abs(xPt - r.x), Math.abs(xPt - (r.x + r.w)));
      const dy = Math.abs(yPt - r.y);
      const dist = dx + dy * 2.2;
      if (dist < bestDist) { bestDist = dist; best = r; }
    }
    if (!best || bestDist > 60) return { ok: false, code: 'NO_MATCH' };
    const raw = state.synctexData.inputs.get(best.tag) || '';
    const match = state.files.find((f) => f.path === raw || raw.endsWith('/' + f.path));
    if (!match) {
      if (/\.(bbl|aux|toc|cls|sty)$/i.test(raw)) return { ok: false, code: 'GENERATED_FILE', raw };
      return { ok: false, code: 'NO_MATCH' };
    }
    return { ok: true, file: match.path, line: best.line };
  }

  async function loadWebSynctex() {
    state.synctexData = null;
    if (!state.activeRepo || typeof DecompressionStream === 'undefined') return;
    try {
      const res = await gh(`${repoApi(state.activeRepo)}/contents/preview.synctex.gz?ref=pdf-preview`, { okStatuses: [404] });
      if (res.status !== 200 || !res.json || !res.json.sha) return;
      const blobRes = await gh(`${repoApi(state.activeRepo)}/git/blobs/${res.json.sha}`);
      const bin = atob(String(blobRes.json.content || '').replace(/\s+/g, ''));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const ds = new DecompressionStream('gzip');
      const text = await new Response(new Blob([bytes]).stream().pipeThrough(ds)).text();
      state.synctexData = parseWebSynctex(text);
    } catch (_) {}
  }

  // --- Smart PDF.js Text Extraction + Word-to-Line Reverse Search ---
  function extractWordAtPdfPoint(pageNum, xPt, yPt) {
    const items = (state.pdfPageTexts && state.pdfPageTexts.get(pageNum)) || [];
    if (!items.length) return { word: '', phrase: '' };
    let best = null, bestDist = Infinity;
    for (const it of items) {
      const dx = xPt < it.x ? (it.x - xPt) : (xPt > it.x + it.w ? xPt - (it.x + it.w) : 0);
      const dy = yPt < it.y - it.h ? ((it.y - it.h) - yPt) : (yPt > it.y ? yPt - it.y : 0);
      const d = Math.hypot(dx, dy * 1.4);
      if (d < bestDist) { bestDist = d; best = it; }
    }
    if (!best || bestDist > 26) return { word: '', phrase: '' };
    const sameLine = items
      .filter((it) => Math.abs(it.y - best.y) <= 6)
      .sort((a, b) => a.x - b.x)
      .map((it) => it.str)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    let word = best.str.trim();
    if (word.includes(' ') && best.w > 0) {
      const ratio = Math.max(0, Math.min(1, (xPt - best.x) / best.w));
      const idx = Math.floor(ratio * word.length);
      let s = idx, e = idx;
      while (s > 0 && !/\s/.test(word[s - 1])) s--;
      while (e < word.length && !/\s/.test(word[e])) e++;
      word = word.slice(s, e).trim();
    }
    word = word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    return { word, phrase: sameLine };
  }

  function normLatexForMatch(s) {
    return String(s || '')
      .replace(/\\['`^"~]([a-zA-Z])/g, '$1')
      .replace(/\\[a-zA-Z]+\*?(\[[^\]]*\])?\{([^}]*)\}/g, ' $2 ')
      .replace(/\\[a-zA-Z]+\*?/g, ' ')
      .replace(/[{}$\\~]/g, ' ')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ')
      .toLowerCase()
      .trim();
  }

  async function findLatexSourceLineByText(word, phrase, pageNum, totalPages) {
    const wNorm = normLatexForMatch(word);
    const pWords = normLatexForMatch(phrase).split(' ').filter((w) => w.length >= 3);
    if (!wNorm && !pWords.length) return null;

    const candidates = [];
    if (state.activeFile && /\.tex$/i.test(state.activeFile)) {
      const activeSrc = typeof getEditorFullText === 'function' ? getEditorFullText() : ($('code-editor').value || '');
      candidates.push({ path: state.activeFile, content: activeSrc });
    }
    const otherTex = (state.files || []).filter((f) => /\.tex$/i.test(f.path) && f.path !== state.activeFile).slice(0, 12);
    for (const f of otherTex) {
      const cached = (state.fileCache && state.fileCache.get(f.path) && state.fileCache.get(f.path).text) ?? f._cachedText;
      if (cached != null) candidates.push({ path: f.path, content: cached });
    }

    const targetRatio = totalPages > 0 ? (pageNum - 0.5) / totalPages : 0.5;
    let best = null;
    for (const c of candidates) {
      const lines = c.content.split('\n');
      const totalL = Math.max(1, lines.length);
      for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        const codeOnly = raw.replace(/(^|[^\\])%.*/, '$1');
        if (!codeOnly.trim()) continue;
        const lnNorm = normLatexForMatch(codeOnly);
        if (!lnNorm) continue;
        let score = 0;
        if (wNorm && wNorm.length >= 2) {
          if (raw.toLowerCase().includes(word.toLowerCase())) score += 8;
          else if (lnNorm.includes(wNorm)) score += 6;
        }
        let phraseHits = 0;
        for (const pw of pWords) {
          if (lnNorm.includes(pw)) phraseHits++;
        }
        score += phraseHits * 3;
        if (score <= 0) continue;
        const lineRatio = i / totalL;
        score -= Math.abs(lineRatio - targetRatio) * 2.5;
        if (!best || score > best.score) best = { file: c.path, line: i + 1, score };
      }
    }
    return best;
  }

  async function handleWebPdfReverseJump(pageNum, xPt, yPt, domWord = '', domPhrase = '') {
    if (window.getSelection) window.getSelection().removeAllRanges();
    // Ensure page text cache is populated even if user clicked before idle text pass ran
    const card = (state.pdfCards || [])[pageNum - 1];
    if (card && !card._textBuilt && state.pdfDoc && typeof ensurePdfCardTextLayer === 'function') {
      try {
        const page = await state.pdfDoc.getPage(pageNum);
        const curScale = (card._fitBase || 1) * state.pdfZoom;
        await ensurePdfCardTextLayer(card, page, page.getViewport({ scale: curScale }));
      } catch (_) {}
    }
    const extracted = extractWordAtPdfPoint(pageNum, xPt, yPt);
    const cleanDomWord = String(domWord || '').trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    const word = cleanDomWord.length >= 2 ? cleanDomWord : extracted.word;
    const phrase = extracted.phrase || String(domPhrase || '').trim();
    if (state.synctexData) {
      const hit = lookupWebSynctex(pageNum, xPt, yPt);
      if (hit.ok) {
        if (hit.file !== state.activeFile) await openFile(hit.file);
        jumpWebToLine(hit.line, word);
        return;
      }
      if (hit.code === 'GENERATED_FILE') return;
    }
    const textHit = await findLatexSourceLineByText(word, phrase, pageNum, state.pdfNumPages || 1);
    if (textHit) {
      if (textHit.file !== state.activeFile) await openFile(textHit.file);
      jumpWebToLine(textHit.line, word);
    }
  }

  // Continuous cross-page PDF text selection + smooth 4-direction edge auto-scroll while dragging (Windows/macOS/Linux)
  if ($('pdf-pages-wrap')) {
    const wrap = $('pdf-pages-wrap');
    let pdfSelecting = false;
    let selClientX = 0;
    let selClientY = 0;
    let selScrollRaf = 0;

    const caretTextNodeInPdf = (x, y) => {
      let node = null, offset = 0;
      if (document.caretPositionFromPoint) {
        const pos = document.caretPositionFromPoint(x, y);
        if (pos) { node = pos.offsetNode; offset = pos.offset; }
      } else if (document.caretRangeFromPoint) {
        const rng = document.caretRangeFromPoint(x, y);
        if (rng) { node = rng.startContainer; offset = rng.startOffset; }
      }
      // ONLY accept an actual Text node inside a .pdf-text-layer span (never a container div, so selection never jumps across the whole page!)
      if (!node || node.nodeType !== 3) return null;
      const el = node.parentElement;
      if (!el || el.tagName !== 'SPAN' || !el.closest || !el.closest('#pdf-pages-wrap .pdf-text-layer')) return null;
      return { node, offset };
    };

    const stepPdfSelectionAutoScroll = () => {
      if (!pdfSelecting) { selScrollRaf = 0; return; }
      const sel = window.getSelection && window.getSelection();
      if (sel && !sel.isCollapsed) {
        const r = wrap.getBoundingClientRect();
        const edge = 38;
        let vx = 0, vy = 0;
        if (selClientX < r.left + edge) {
          const t = Math.min(1.8, (r.left + edge - selClientX) / edge);
          vx = -Math.round(2 + t * t * 9);
        } else if (selClientX > r.right - edge) {
          const t = Math.min(1.8, (selClientX - (r.right - edge)) / edge);
          vx = Math.round(2 + t * t * 9);
        }
        if (selClientY < r.top + edge) {
          const t = Math.min(1.8, (r.top + edge - selClientY) / edge);
          vy = -Math.round(2 + t * t * 10);
        } else if (selClientY > r.bottom - edge) {
          const t = Math.min(1.8, (selClientY - (r.bottom - edge)) / edge);
          vy = Math.round(2 + t * t * 10);
        }
        if (vx !== 0 || vy !== 0) {
          const prevL = wrap.scrollLeft, prevT = wrap.scrollTop;
          if (vx !== 0) wrap.scrollLeft = Math.max(0, Math.min(wrap.scrollWidth - wrap.clientWidth, prevL + vx));
          if (vy !== 0) wrap.scrollTop = Math.max(0, Math.min(wrap.scrollHeight - wrap.clientHeight, prevT + vy));
          if (wrap.scrollLeft !== prevL || wrap.scrollTop !== prevT) {
            if (sel.rangeCount > 0 && typeof sel.extend === 'function') {
              const px = Math.max(r.left + 12, Math.min(r.right - 12, selClientX));
              const py = Math.max(r.top + 12, Math.min(r.bottom - 12, selClientY));
              const hit = caretTextNodeInPdf(px, py);
              if (hit) {
                try { sel.extend(hit.node, hit.offset); } catch (_) {}
              }
            }
            if (vy !== 0) scheduleVisiblePdfRender(true);
          }
        }
      }
      selScrollRaf = requestAnimationFrame(stepPdfSelectionAutoScroll);
    };

    let lastValidNode = null;
    let lastValidOffset = 0;
    let restoringSel = false;

    const isPdfTextNode = (node) => {
      if (!node || node.nodeType !== 3 || !node.isConnected) return false;
      const el = node.parentElement;
      return Boolean(el && el.tagName === 'SPAN' && !el.classList.contains('markedContent') && el.closest && el.closest('#pdf-pages-wrap .pdf-text-layer'));
    };

    document.addEventListener('selectionchange', () => {
      if (!pdfSelecting || restoringSel) return;
      const sel = window.getSelection && window.getSelection();
      if (!sel || !sel.anchorNode) return;
      if (!isPdfTextNode(sel.anchorNode)) return;
      if (isPdfTextNode(sel.focusNode)) {
        lastValidNode = sel.focusNode;
        lastValidOffset = sel.focusOffset;
      } else if (lastValidNode && lastValidNode.isConnected && typeof sel.extend === 'function') {
        // Prevent Windows/macOS browsers from snapping selection to container offset 0 (top of page) or end (bottom of page)
        restoringSel = true;
        try {
          sel.extend(lastValidNode, Math.min(lastValidOffset, lastValidNode.length));
        } catch (_) {}
        restoringSel = false;
      }
    });

    wrap.addEventListener('mousedown', (ev) => {
      if (ev.button !== 0) return;
      lastValidNode = null;
      lastValidOffset = 0;
      const isTextSpan = ev.target && ev.target.tagName === 'SPAN' && !ev.target.classList.contains('markedContent') && ev.target.closest && ev.target.closest('.pdf-text-layer');
      if (!isTextSpan) {
        const sel = window.getSelection && window.getSelection();
        if (sel && !sel.isCollapsed) sel.removeAllRanges();
        return;
      }
      pdfSelecting = true;
      selClientX = ev.clientX;
      selClientY = ev.clientY;
      if (!selScrollRaf) selScrollRaf = requestAnimationFrame(stepPdfSelectionAutoScroll);
      scheduleIdlePdfTextLayers(pdfCrispSeq);
    });
    window.addEventListener('mousemove', (ev) => {
      if (!pdfSelecting) return;
      if (!(ev.buttons & 1)) {
        pdfSelecting = false;
        lastValidNode = null;
        return;
      }
      selClientX = ev.clientX;
      selClientY = ev.clientY;
    }, { passive: true });
    const stopPdfSel = () => {
      pdfSelecting = false;
      lastValidNode = null;
      if (selScrollRaf) { cancelAnimationFrame(selScrollRaf); selScrollRaf = 0; }
    };
    window.addEventListener('mouseup', stopPdfSel, { passive: true });
    window.addEventListener('blur', stopPdfSel, { passive: true });
  }

  async function renderPdfWithPdfJs(bytes) {
    const pdfjsLib = window.pdfjsLib || await import('/vendor/pdfjs-6.2.108/build/pdf.mjs').catch(() => null);
    if (!pdfjsLib) return false;
    window.pdfjsLib = pdfjsLib;
    try {
      cancelActivePdfRenders();
      if (state.pdfDoc) { try { state.pdfDoc.destroy(); } catch (_) {} }
      pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs-6.2.108/build/pdf.worker.mjs';
      const pdf = await pdfjsLib.getDocument({
        data: bytes.slice(0),
        enableScripting: false,
        cMapUrl: '/vendor/pdfjs-6.2.108/cmaps/',
        cMapPacked: true,
        standardFontDataUrl: '/vendor/pdfjs-6.2.108/standard_fonts/',
        wasmUrl: '/vendor/pdfjs-6.2.108/wasm/',
      }).promise;
      state.pdfDoc = pdf;
      state.pdfNumPages = pdf.numPages;
      updateWordPageCount();
      if ($('pdf-page-nav') && $('pdf-page-total') && $('pdf-page-inp')) {
        $('pdf-page-total').textContent = String(pdf.numPages);
        $('pdf-page-inp').value = '1';
        $('pdf-page-nav').classList.toggle('show', pdf.numPages > 0);
      }
      state.pdfPageTexts = new Map();
      const wrap = $('pdf-pages-wrap');
      const hadPrevPages = (state.pdfCards || []).length > 0 && wrap.style.display !== 'none';
      const prevScrollTop = hadPrevPages ? wrap.scrollTop : 0;
      const prevScrollLeft = hadPrevPages ? wrap.scrollLeft : 0;

      pdfIsZooming = false;
      pdfZoomBase = state.pdfZoom;
      pdfZoomVisual = state.pdfZoom;
      wrap.classList.remove('zooming');
      wrap.innerHTML = '';
      wrap.style.display = 'block';
      $('pdf-frame-wrap').style.display = 'none';
      $('pdf-placeholder').style.display = 'none';
      $('pdf-zoom-lbl').textContent = `${Math.round(state.pdfZoom * 100)}%`;

      const inner = document.createElement('div');
      inner.className = 'pdf-pages-inner';
      inner.id = 'pdf-pages-inner';

      const containerW = Math.max(300, wrap.clientWidth - 40);
      const firstPage = await pdf.getPage(1);
      const defBaseVp = firstPage.getViewport({ scale: 1 });
      const defFitBase = containerW / defBaseVp.width;
      const defFitW = defBaseVp.width * defFitBase;
      const defFitH = defBaseVp.height * defFitBase;
      const defFitScale = defFitBase * state.pdfZoom;

      wrap.style.setProperty('--pdf-z', String(state.pdfZoom));

      const frag = document.createDocumentFragment();
      const cards = [];
      for (let p = 1; p <= pdf.numPages; p++) {
        const card = document.createElement('div');
        card.className = 'pdf-page-card';
        card.style.setProperty('--pw', `${defFitW.toFixed(2)}px`);
        card.style.setProperty('--ph', `${defFitH.toFixed(2)}px`);
        card._pageNum = p;
        card._baseW = defBaseVp.width;
        card._baseH = defBaseVp.height;
        card._containerW = containerW;
        card._fitBase = defFitBase;
        card._fitW = defFitW;
        card._fitH = defFitH;
        card._curScale = defFitScale;
        card._renderedScale = 0;
        card._sizeVerified = p === 1;
        card._textBuilt = false;

        const canvas = document.createElement('canvas');
        canvas.width = 0;
        canvas.height = 0;
        card._canvas = canvas;

        card.style.setProperty('--total-scale-factor', String(defFitScale));
        const textLayerDiv = document.createElement('div');
        textLayerDiv.className = 'pdf-text-layer notranslate';
        textLayerDiv.setAttribute('translate', 'no');
        card._textLayer = textLayerDiv;

        const badge = document.createElement('div');
        badge.className = 'pdf-page-badge';
        badge.textContent = `${p} / ${pdf.numPages}`;

        card.appendChild(canvas);
        card.appendChild(textLayerDiv);
        card.appendChild(badge);

        const triggerJump = (clientX, clientY, targetEl = null) => {
          const rect = canvas.getBoundingClientRect();
          const baseW = card._baseW || defBaseVp.width || 595;
          const baseH = card._baseH || defBaseVp.height || 842;
          const xPt = Math.max(0, Math.min(baseW, ((clientX - rect.left) / Math.max(1, rect.width)) * baseW));
          const yPt = Math.max(0, Math.min(baseH, ((clientY - rect.top) / Math.max(1, rect.height)) * baseH));
          let domWord = '';
          let domPhrase = '';
          try {
            const selTxt = window.getSelection ? String(window.getSelection().toString() || '').trim() : '';
            if (selTxt && selTxt.length <= 48 && !/\n/.test(selTxt)) domWord = selTxt.split(/\s+/)[0] || '';
          } catch (_) {}
          if (targetEl && targetEl.tagName === 'SPAN' && !targetEl.classList.contains('markedContent')) {
            const spTxt = String(targetEl.textContent || '').trim();
            if (spTxt) {
              domPhrase = spTxt;
              if (!domWord) domWord = spTxt.split(/\s+/)[0] || '';
            }
          }
          handleWebPdfReverseJump(p, xPt, yPt, domWord, domPhrase);
        };
        card.ondblclick = (ev) => triggerJump(ev.clientX, ev.clientY, ev.target);
        // Also support Cmd+Click (macOS) / Ctrl+Click (Windows/Linux) for instant PDF -> Code jump
        card.addEventListener('click', (ev) => {
          if (ev.metaKey || ev.ctrlKey) {
            ev.preventDefault();
            triggerJump(ev.clientX, ev.clientY, ev.target);
          }
        });
        let lastTap = 0;
        card.ontouchend = (ev) => {
          const now = Date.now();
          if (now - lastTap < 320 && ev.changedTouches && ev.changedTouches[0]) {
            ev.preventDefault();
            triggerJump(ev.changedTouches[0].clientX, ev.changedTouches[0].clientY, ev.target);
          }
          lastTap = now;
        };

        cards.push(card);
        frag.appendChild(card);
      }

      inner.appendChild(frag);
      wrap.appendChild(inner);

      state.pdfCards = cards;
      recomputePdfPrefixSums();
      pdfZoomTarget = state.pdfZoom;

      if (hadPrevPages) {
        wrap.scrollTop = Math.min(prevScrollTop, Math.max(0, wrap.scrollHeight - wrap.clientHeight));
        wrap.scrollLeft = Math.min(prevScrollLeft, Math.max(0, wrap.scrollWidth - wrap.clientWidth));
      }
      if (typeof updateCurrentPdfPageIndicator === 'function') updateCurrentPdfPageIndicator();

      // Render visible pages IMMEDIATELY (fast first paint even on 200-page PDFs!)
      renderVisiblePdfPages(false);
      return true;
    } catch (_) {
      return false;
    }
  }

  $('btn-pdf-zin').onclick = () => applyPdfZoom(pdfZoomTarget * 1.096);
  $('btn-pdf-zout').onclick = () => applyPdfZoom(pdfZoomTarget / 1.096);

  // --- PDF Preview (GitHub Actions private PDF + Quick TeXLive.net Recompile) ---
  async function loadCompiledPdf(silent = false) {
    if (!state.activeRepo) return false;
    $('pdf-status').textContent = 'Recherche du PDF...';
    try {
      const res = await gh(`${repoApi(state.activeRepo)}/contents/preview.pdf?ref=pdf-preview`, { okStatuses: [404] });
      if (res.status === 404 || !res.json || !res.json.sha) {
        $('pdf-status').textContent = 'Cliquez sur Recompiler';
        return false;
      }
      const blobRes = await gh(`${repoApi(state.activeRepo)}/git/blobs/${res.json.sha}`);
      const bin = atob(String(blobRes.json.content || '').replace(/\s+/g, ''));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      state.pdfBytes = bytes;
      if (state.pdfBlobUrl) URL.revokeObjectURL(state.pdfBlobUrl);
      state.pdfBlobUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      $('btn-dl-pdf').style.display = 'inline-flex';
      const usedPdfJs = await renderPdfWithPdfJs(bytes);
      if ($('pdf-error-view')) $('pdf-error-view').style.display = 'none';
      if (!usedPdfJs) {
        $('pdf-pages-wrap').style.display = 'none';
        $('pdf-placeholder').style.display = 'none';
        $('pdf-frame-wrap').style.display = 'block';
        $('pdf-frame').src = `${state.pdfBlobUrl}#navpanes=0&toolbar=0`;
        applyPdfZoom(state.pdfZoom);
      }
      await loadWebSynctex();
      $('pdf-status').textContent = state.synctexData ? '✓ PDF + SyncTeX' : '✓ PDF à jour';
      if (state.pendingAutoDownloadPdf && state.pdfBlobUrl) {
        state.pendingAutoDownloadPdf = false;
        $('btn-dl-pdf').click();
      }
      if (typeof window.lncWarmupPrivateCompiler === 'function') window.lncWarmupPrivateCompiler();
      return true;
    } catch (e) {
      if (!silent) $('pdf-status').textContent = 'PDF indisponible';
      if (typeof window.lncWarmupPrivateCompiler === 'function') window.lncWarmupPrivateCompiler();
      return false;
    }
  }

  async function ensureCompileWorkflow() {
    if (!state.activeRepo || !state.activeRepo.canWrite) return;
    const apiPath = `${repoApi(state.activeRepo)}/contents/.github/workflows/compile.yml`;
    const check = await gh(apiPath, { okStatuses: [404] });
    if (check.status === 404) {
      await gh(apiPath, {
        method: 'PUT',
        body: { message: 'Activation compilation TeX Live complète (LaTeXNC)', content: utf8ToB64(compileWorkflowYml()) },
      });
    } else if (check.status === 200 && check.json && check.json.sha) {
      const existingTxt = b64ToUtf8(check.json.content || '');
      if (!/workflow_dispatch\s*:/i.test(existingTxt)) {
        await gh(apiPath, {
          method: 'PUT',
          okStatuses: [403, 422],
          body: {
            message: 'Mise à jour workflow compile.yml (workflow_dispatch)',
            content: utf8ToB64(compileWorkflowYml()),
            sha: check.json.sha,
          },
        });
      }
    }
  }

  function extractIncludedGraphics(texSrc) {
    const uncommented = String(texSrc || '').replace(/(^|[^\\])%.*$/gm, '$1');
    const out = [];
    const re = /\\includegraphics(?:\[[^\]]*\])?\{([^}]+)\}/g;
    let m;
    while ((m = re.exec(uncommented)) !== null) {
      const p = m[1].trim().replace(/^\.\//, '');
      // Ignore macro parameters (#1, #2) and macro variables (\mylogo)
      if (p && !p.includes('#') && !p.includes('\\')) out.push(p);
    }
    return Array.from(new Set(out));
  }

  function hasProjectFileForGraphic(refPath) {
    const low = String(refPath || '').toLowerCase();
    const exts = ['', '.pdf', '.png', '.jpg', '.jpeg', '.eps', '.svg'];
    return state.files.some((f) => {
      const fl = f.path.toLowerCase();
      return exts.some((ext) => fl === low + ext || fl.endsWith('/' + low + ext));
    });
  }

  async function waitAndLoadGitHubPdf(triggerTimeMs, silentUpgrade = false, prevRunId = 0) {
    clearTimeout(state.pdfPollTimer);
    let tries = 0;
    const poll = async () => {
      tries++;
      try {
        const runs = await gh(`${repoApi(state.activeRepo)}/actions/runs?per_page=5`, { okStatuses: [403, 404] });
        if (runs.status === 403 || runs.status === 404) {
          if (!silentUpgrade) {
            $('pdf-status').textContent = 'GitHub Actions inaccessible';
            toast('GitHub Actions est désactivé ou non autorisé sur ce dépôt (vérifiez les réglages Actions du dépôt).', 6000);
          }
          return;
        }
        const list = (runs.json && runs.json.workflow_runs) || [];
        // Prefer strict run-ID comparison (immune to PC/GitHub clock skew), with generous 90s fallback
        const recent = list.find((r) => (prevRunId && r.id > prevRunId)
          || (!prevRunId && new Date(r.created_at).getTime() >= triggerTimeMs - 90_000));
        if (recent) {
          if (!silentUpgrade) {
            if (recent.status === 'queued') $('pdf-status').textContent = `GitHub Actions en file (${tries * 4}s)…`;
            else if (recent.status === 'in_progress') $('pdf-status').textContent = `Compilation GitHub Actions (${tries * 4}s)…`;
          }
          if (recent.status === 'completed') {
            if (recent.conclusion === 'success') {
              let ok = await loadCompiledPdf(true);
              if (!ok) {
                await new Promise((r) => setTimeout(r, 2000));
                ok = await loadCompiledPdf(true);
              }
              if (ok) {
                if (!silentUpgrade) toast('✓ PDF compilé via GitHub Actions !', 3000);
                return;
              }
              if (!silentUpgrade) {
                $('pdf-status').textContent = 'Erreur GitHub Actions';
                await loadCompileErrorLog();
              }
              return;
            } else if (!silentUpgrade) {
              $('pdf-status').textContent = `Échec GitHub Actions (${recent.conclusion || 'failure'})`;
              await loadCompileErrorLog();
              if (recent.html_url) {
                toast(`Échec du job GitHub Actions (${recent.conclusion || 'erreur'}) — vérifiez l’onglet Actions du dépôt.`, 6000);
              }
              return;
            } else {
              return;
            }
          }
        } else if (!silentUpgrade) {
          $('pdf-status').textContent = `GitHub Actions en attente (${tries * 4}s)…`;
        }
      } catch (_) {
        if (!silentUpgrade) $('pdf-status').textContent = `GitHub Actions (${tries * 4}s)…`;
      }
      // Allow up to 5 minutes (75 * 4s) for cold GitHub Actions TeX Live runners
      if (tries < 75) {
        state.pdfPollTimer = setTimeout(poll, 4000);
      } else if (!silentUpgrade) {
        const ok = await loadCompiledPdf(true);
        if (!ok) $('pdf-status').textContent = 'Délai GitHub Actions dépassé';
      }
    };
    state.pdfPollTimer = setTimeout(poll, silentUpgrade ? 8000 : 4000);
  }

  function pollCompiledPdf() {
    waitAndLoadGitHubPdf(Date.now());
  }

  $('btn-dl-pdf').onclick = () => {
    if (!state.pdfBlobUrl || !state.activeRepo) return;
    const a = document.createElement('a'); a.href = state.pdfBlobUrl; a.download = `${state.activeRepo.repo}.pdf`; a.click();
  };

  // Ultra-Fast Binary Recompile (~2-4s via texlive.net multipart binary upload + flat-path rewriting)
  // Automatically caches binary blobs by SHA so subsequent recompiles take ~2-3s even with ULBreport.cls & figures!
  const binBlobCache = new Map(); // sha -> Uint8Array
  function b64ToBytes(b64) {
    const bin = atob(String(b64 || '').replace(/\s+/g, ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function mimeForPath(p) {
    const low = String(p || '').toLowerCase();
    if (low.endsWith('.jpg') || low.endsWith('.jpeg')) return 'image/jpeg';
    if (low.endsWith('.png')) return 'image/png';
    if (low.endsWith('.pdf')) return 'application/pdf';
    if (low.endsWith('.gif')) return 'image/gif';
    if (low.endsWith('.svg')) return 'image/svg+xml';
    return 'application/octet-stream';
  }
  function toFlatSafeName(p) {
    return String(p || '').replace(/^\.\//, '').replace(/\//g, '__').replace(/[^a-zA-Z0-9._-]/g, '_');
  }
  function rewriteForFlatTeX(src, entries) {
    let out = String(src || '');
    // Sort longest paths first so subfolder paths are rewritten before basenames
    const sorted = [...entries].sort((a, b) => b.orig.length - a.orig.length);
    for (const e of sorted) {
      if (e.orig === e.flat) continue;
      const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      out = out.replace(new RegExp(`(?:\\./)?${escRe(e.orig)}`, 'g'), e.flat);
      if (e.origNoExt && e.origNoExt !== e.orig && e.origNoExt.includes('/')) {
        out = out.replace(new RegExp(`(?:\\./)?${escRe(e.origNoExt)}(?=\\s*[},\\]])`, 'g'), e.flatNoExt);
      }
      // Handle \graphicspath{{./Pictures/}} referencing bare filename inside {...}
      if (e.base && e.base !== e.flat) {
        out = out.replace(new RegExp(`(\\{|,)\\s*${escRe(e.base)}\\s*(?=\\}|,)`, 'g'), `$1${e.flat}`);
        if (e.baseNoExt && e.baseNoExt !== e.base) {
          out = out.replace(new RegExp(`(\\{|,)\\s*${escRe(e.baseNoExt)}\\s*(?=\\}|,)`, 'g'), `$1${e.flatNoExt}`);
        }
      }
    }
    return out;
  }

  // --- LaTeX Error Page (replaces PDF preview with clickable Line X error cards) ---
  function hidePdfErrorView() {
    if ($('pdf-error-view')) $('pdf-error-view').style.display = 'none';
    if (state.compileErrors && state.compileErrors.size) {
      state.compileErrors.clear();
      renderWebEditor();
    }
  }

  function showPdfErrorView(errors, rawLog = '', { allowForce = false } = {}) {
    const view = $('pdf-error-view');
    if (!view) return;
    $('pdf-pages-wrap').style.display = 'none';
    $('pdf-frame-wrap').style.display = 'none';
    $('pdf-placeholder').style.display = 'none';
    view.style.display = 'flex';
    const edLines = ($('code-editor') ? $('code-editor').value : '').replace(/\r\n/g, '\n').split('\n');
    const list = (errors && errors.length)
      ? errors
      : [{ file: state.activeFile || 'main.tex', line: 1, message: 'Erreur de compilation LaTeX (consultez le log ci-dessous).' }];
    state.compileErrors = new Map();
    for (const err of list) {
      const ln = err.line && err.line > 0 ? err.line : 0;
      if (!ln) continue;
      const key = err.file ? `${err.file}:${ln}` : `*:${ln}`;
      const prev = state.compileErrors.get(key);
      state.compileErrors.set(key, prev ? `${prev}\n${err.message}` : err.message);
    }
    state.lastCompileLog = rawLog || '';
    if (typeof window.lncOnAiCompileLog === 'function') window.lncOnAiCompileLog(state.lastCompileLog);
    renderWebEditor();

    view.innerHTML = `
      <div class="err-banner">
        <div>
          <strong style="font-size:14.5px;display:inline-flex;align-items:center;gap:6px;"><svg class="ui-ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg><span>Échec de la compilation LaTeX (${list.length} erreur${list.length > 1 ? 's' : ''})</span></strong>
          <div style="font-size:12px;opacity:0.9;">Cliquez sur une erreur ci-dessous pour sauter directement à la ligne concernée dans le code.</div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="btn" id="btn-err-ai-fix" style="display:inline-flex;align-items:center;gap:5px;"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/></svg><span>Corriger avec l’IA</span></button>
          ${allowForce ? '<button class="btn" id="btn-err-force">Forcer la compilation</button>' : ''}
          <button class="btn btn-ol" id="btn-err-retry">↻ Recompiler</button>
        </div>
      </div>
      <div id="err-cards-list" style="display:flex;flex-direction:column;gap:8px;"></div>
      ${rawLog ? `<details style="margin-top:6px;"><summary style="cursor:pointer;font-size:12px;color:var(--text-2);font-weight:600;">Voir le log TeX brut</summary><pre class="err-snip notranslate" translate="no" style="max-height:260px;overflow:auto;margin-top:6px;">${esc(rawLog.slice(-12000))}</pre></details>` : ''}
    `;

    const cardsBox = view.querySelector('#err-cards-list');
    for (const err of list) {
      const card = document.createElement('div');
      card.className = 'err-card';
      const ln = err.line && err.line > 0 ? err.line : null;
      const snip = err.snippet || (ln && (!err.file || err.file === state.activeFile) ? (edLines[ln - 1] || '').trim() : '');
      card.innerHTML = `
        <div class="err-loc">
          <span>${ln ? `Ligne ${ln}` : 'Erreur'}</span>
          ${err.file ? `<span class="notranslate" translate="no" style="color:var(--text-3);font-weight:500;">· ${esc(err.file)}</span>` : ''}
        </div>
        <div class="err-msg">${esc(err.message)}</div>
        ${snip ? `<div class="err-snip notranslate" translate="no">${esc(snip)}</div>` : ''}
      `;
      card.onclick = async () => {
        if (err.file && err.file !== state.activeFile && state.files.some((f) => f.path === err.file)) {
          await openFile(err.file);
        }
        if (ln) jumpWebToLine(ln);
      };
      cardsBox.appendChild(card);
    }

    const aiFixBtn = view.querySelector('#btn-err-ai-fix');
    if (aiFixBtn) {
      aiFixBtn.onclick = () => {
        if (typeof window.lncAskAiToFixCompileError === 'function') window.lncAskAiToFixCompileError();
      };
    }
    const rBtn = view.querySelector('#btn-err-retry');
    if (rBtn) rBtn.onclick = () => runWebRecompile(false);
    const fBtn = view.querySelector('#btn-err-force');
    if (fBtn) fBtn.onclick = () => runWebRecompile(true);
  }

  function parseLatexLogErrors(logText, defaultFile = 'main.tex') {
    const lines = String(logText || '').replace(/\r\n/g, '\n').split('\n');
    const out = [];
    const seen = new Set();
    const pushErr = (file, line, message, snippet = '') => {
      const cleanFile = String(file || defaultFile).replace(/^\.\//, '').replace(/^\/github\/workspace\//i, '');
      const key = `${cleanFile}:${line}:${message.slice(0, 60)}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ file: cleanFile, line: line || 0, message: message.trim(), snippet: snippet.trim() });
    };
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i];
      // 1. -file-line-error format: ./main.tex:42: Undefined control sequence.
      const fle = ln.match(/^\.?\/?([^\s:]+\.(?:tex|cls|sty|bib)):(\d+):\s*(.+)$/);
      if (fle) {
        let msg = fle[3];
        let snip = '';
        for (let k = 1; k <= 3 && i + k < lines.length; k++) {
          const nxt = lines[i + k];
          if (/^l\.\d+\s+/.test(nxt)) { snip = nxt.replace(/^l\.\d+\s+/, ''); break; }
          if (nxt.trim() && !nxt.startsWith('(') && !nxt.startsWith('!')) msg += ' ' + nxt.trim();
        }
        pushErr(fle[1], parseInt(fle[2], 10), msg, snip);
        continue;
      }
      // 2. Classic TeX error: ! Undefined control sequence. followed by l.42 \foo
      if (ln.startsWith('! ')) {
        const msg = ln.slice(2).trim();
        let lineNum = 0, snip = '';
        for (let k = 1; k <= 6 && i + k < lines.length; k++) {
          const lm = lines[i + k].match(/^l\.(\d+)\s*(.*)$/);
          if (lm) { lineNum = parseInt(lm[1], 10); snip = lm[2] || ''; break; }
        }
        pushErr(defaultFile, lineNum, msg, snip);
      }
    }
    return out.slice(0, 25);
  }

  async function loadCompileErrorLog() {
    if (!state.activeRepo) return;
    try {
      const res = await gh(`${repoApi(state.activeRepo)}/contents/preview.log?ref=pdf-preview`, { okStatuses: [404] });
      if (res.status === 200 && res.json && res.json.sha) {
        const b = await gh(`${repoApi(state.activeRepo)}/git/blobs/${res.json.sha}`);
        const logText = b64ToUtf8(b.json.content || '');
        const errs = parseLatexLogErrors(logText, state.activeFile || 'main.tex');
        showPdfErrorView(errs, logText, { allowForce: false });
        return;
      }
    } catch (_) {}
    showPdfErrorView([{ file: state.activeFile || 'main.tex', line: 1, message: 'Erreur lors de la compilation TeX Live. Vérifiez la syntaxe LaTeX et vos fichiers.' }], '', { allowForce: false });
  }

  function checkLatexPreflight(src, filePath, isMain) {
    const lines = String(src || '').replace(/\r\n/g, '\n').split('\n');
    const errs = [];
    const envStack = [];
    const braceStack = [];
    let inVerbatim = false;
    let hasBeginDoc = false, hasEndDoc = false;

    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      const lineNum = i + 1;
      let line = raw;
      if (!inVerbatim) {
        for (let j = 0; j < raw.length; j++) {
          if (raw[j] === '%' && (j === 0 || raw[j - 1] !== '\\')) { line = raw.slice(0, j); break; }
        }
      }
      if (/\\begin\{(?:verbatim|lstlisting|minted)\*?\}/.test(line)) { inVerbatim = true; continue; }
      if (inVerbatim) {
        if (/\\end\{(?:verbatim|lstlisting|minted)\*?\}/.test(line)) inVerbatim = false;
        continue;
      }
      // Strip \verb|...|
      line = line.replace(/\\verb\*?([^a-zA-Z\s]).*?\1/g, '');
      if (line.includes('\\begin{document}')) hasBeginDoc = true;
      if (line.includes('\\end{document}')) hasEndDoc = true;

      for (let j = 0; j < line.length; j++) {
        if (line[j] === '\\') { j++; continue; }
        if (line[j] === '{') braceStack.push(lineNum);
        else if (line[j] === '}') {
          if (!braceStack.length) {
            errs.push({ file: filePath, line: lineNum, message: 'Accolade fermante « } » en trop (aucun « { » correspondant).', snippet: raw.trim() });
          } else {
            braceStack.pop();
          }
        }
      }

      const envRe = /\\(begin|end)\{([^}]+)\}/g;
      let m;
      while ((m = envRe.exec(line)) !== null) {
        if (m[1] === 'begin') envStack.push({ env: m[2], line: lineNum, raw: raw.trim() });
        else {
          if (!envStack.length) {
            errs.push({ file: filePath, line: lineNum, message: `\\end{${m[2]}} sans \\begin{${m[2]}} correspondant.`, snippet: raw.trim() });
          } else {
            const top = envStack.pop();
            if (top.env !== m[2]) {
              errs.push({ file: filePath, line: lineNum, message: `\\end{${m[2]}} ne correspond pas à \\begin{${top.env}} ouvert à la ligne ${top.line}.`, snippet: raw.trim() });
            }
          }
        }
      }
    }

    if (braceStack.length) {
      const ln = braceStack[braceStack.length - 1];
      errs.push({ file: filePath, line: ln, message: `${braceStack.length} accolade(s) ouvrante(s) « { » non fermée(s) (dernière ouverte ligne ${ln}).`, snippet: (lines[ln - 1] || '').trim() });
    }
    for (const unclosed of envStack.slice(0, 3)) {
      errs.push({ file: filePath, line: unclosed.line, message: `Environnement \\begin{${unclosed.env}} ouvert ligne ${unclosed.line} mais jamais fermé par \\end{${unclosed.env}}.`, snippet: unclosed.raw });
    }
    if (isMain && !hasBeginDoc && lines.some((l) => l.includes('\\documentclass'))) {
      errs.push({ file: filePath, line: 1, message: 'Il manque \\begin{document} dans le fichier principal.' });
    }
    if (isMain && hasBeginDoc && !hasEndDoc) {
      errs.push({ file: filePath, line: lines.length, message: 'Il manque \\end{document} à la fin du fichier principal.' });
    }
    return errs.slice(0, 15);
  }

  async function runWebRecompile(forceBypassPreflight = false) {
    if (!state.activeRepo) return;
    const allProjectFiles = state.files.filter((f) => !f.path.endsWith('/.gitkeep') && !f.path.startsWith('.github/') && f.path !== '.latexnc-rt-key.json');
    const texFiles = allProjectFiles.filter((f) => f.isText);
    if (!texFiles.length) return;

    const mainFile = state.files.find((f) => f.path === 'main.tex')
      || state.files.find((f) => f.path === 'presentation.tex')
      || state.files.find((f) => f.path.endsWith('.tex'));
    if (!mainFile) return;

    const activeText = state.activeFile && !state.files.find((x) => x.path === state.activeFile && x.isImage)
      ? getEditorFullText()
      : '';

    // Instant client-side syntax pre-flight check -> opens clickable Error Page immediately with exact Line X!
    if (!forceBypassPreflight && state.activeFile && state.activeFile.toLowerCase().endsWith('.tex')) {
      const preErrs = checkLatexPreflight(activeText, state.activeFile, state.activeFile === mainFile.path);
      if (preErrs.length) {
        $('pdf-status').textContent = `${preErrs.length} erreur(s) LaTeX`;
        showPdfErrorView(preErrs, '', { allowForce: true });
        return;
      }
    }

    hidePdfErrorView();
    const btn = $('btn-quick-preview');
    const btnDrop = $('btn-compile-menu');
    const lbl = $('compile-btn-lbl');
    btn.disabled = true;
    if (btnDrop) btnDrop.disabled = true;
    if (lbl) lbl.textContent = 'Compilation...'; else btn.textContent = 'Compilation...';
    const t0 = performance.now();
    $('pdf-status').textContent = 'Compilation...';

    try {
      const gfxRefs = extractIncludedGraphics(activeText);
      const missingGfx = gfxRefs.filter((p) => !hasProjectFileForGraphic(p));
      if (missingGfx.length) {
        toast(`Figure(s) manquante(s) : ${missingGfx.slice(0, 3).join(', ')}${missingGfx.length > 3 ? '…' : ''} (mode brouillon utilisé)`, 6000);
      }

      // Build flat-name mapping (supports up to 80 files / 35 MB for instant ~2-4s compile; larger projects route to GitHub Actions TeX Live with NO Overleaf timeout!)
      const flatEntries = [];
      const MAX_INSTANT_FILES = 350;
      const MAX_INSTANT_BYTES = 45 * 1024 * 1024;
      const filesToSend = [mainFile, ...allProjectFiles.filter((f) => f !== mainFile)].slice(0, MAX_INSTANT_FILES);
      const tooManyFiles = allProjectFiles.length > MAX_INSTANT_FILES;
      for (const f of filesToSend) {
        const flat = f.path === mainFile.path ? 'document.tex' : toFlatSafeName(f.path);
        const orig = f.path;
        const base = orig.split('/').pop();
        const stripExt = (s) => s.replace(/\.[^./]+$/, '');
        flatEntries.push({
          file: f,
          orig,
          flat,
          base,
          origNoExt: stripExt(orig),
          flatNoExt: stripExt(flat),
          baseNoExt: stripExt(base),
        });
      }

      const canUseDataTransfer = typeof DataTransfer !== 'undefined' && typeof File !== 'undefined';
      const form = $('latexcgi-form');
      form.innerHTML = '';
      const addTextField = (name, val) => {
        const el = document.createElement(name === 'filecontents[]' ? 'textarea' : 'input');
        el.name = name; el.value = val;
        form.appendChild(el);
      };
      const addBinaryField = (flatName, bytes) => {
        const inp = document.createElement('input');
        inp.type = 'file';
        inp.name = 'filecontents[]';
        const dt = new DataTransfer();
        dt.items.add(new File([bytes], flatName, { type: mimeForPath(flatName) }));
        inp.files = dt.files;
        form.appendChild(inp);
      };

      addTextField('engine', 'pdflatex');
      addTextField('return', 'pdf');

      let totalBytes = 0;
      let tooLargeForInstant = tooManyFiles;
      const buildFormForTexlive = !tooManyFiles && allProjectFiles.length <= 35;

      if (!tooLargeForInstant) {
        // Prefetch missing blobs in parallel (concurrency 4 + rate-limit retry) so 100-300 file projects load fast
        const missingToFetch = flatEntries.filter(({ file: f }) => {
          if (f.isText) {
            if (f.path === state.activeFile && !f.isImage) return false;
            const c = state.fileCache.get(f.path);
            return !c || c.sha !== f.sha;
          }
          return !state.compileDraftMode && !binBlobCache.get(f.sha);
        });
        if (missingToFetch.length > 0) {
          let fetchedCnt = 0;
          let nextIdx = 0;
          const worker = async () => {
            while (nextIdx < missingToFetch.length) {
              const idx = nextIdx++;
              const f = missingToFetch[idx].file;
              const b = await ghWithRetry(`${repoApi(state.activeRepo)}/git/blobs/${f.sha}`);
              if (f.isText) {
                state.fileCache.set(f.path, { sha: f.sha, text: b64ToUtf8(b.json.content || '') });
              } else {
                const bytes = b64ToBytes(b.json.content || '');
                if (binBlobCache.size > 450) binBlobCache.delete(binBlobCache.keys().next().value);
                binBlobCache.set(f.sha, bytes);
              }
              fetchedCnt++;
              if (missingToFetch.length > 12 && (fetchedCnt === missingToFetch.length || fetchedCnt % 8 === 0)) {
                $('pdf-status').textContent = `Chargement des fichiers ${fetchedCnt}/${missingToFetch.length}…`;
              }
            }
          };
          await Promise.all(Array.from({ length: Math.min(4, missingToFetch.length) }, worker));
        }

        for (const entry of flatEntries) {
          const f = entry.file;
          if (f.isText) {
            let text = '';
            if (f.path === state.activeFile && !f.isImage) text = getEditorFullText();
            else {
              const c = state.fileCache.get(f.path);
              text = (c && c.text) || '';
            }
            totalBytes += text.length;
            if (buildFormForTexlive) {
              let flatTxt = rewriteForFlatTeX(text, flatEntries);
              if (f.path === mainFile.path && (missingGfx.length || state.compileDraftMode)) {
                flatTxt = `\\PassOptionsToPackage{draft}{graphicx}\n${flatTxt}`;
              }
              addTextField('filename[]', entry.flat);
              addTextField('filecontents[]', flatTxt);
            }
          } else if (!state.compileDraftMode) {
            const bytes = binBlobCache.get(f.sha);
            if (!bytes) continue;
            totalBytes += bytes.length;
            if (totalBytes > MAX_INSTANT_BYTES) { tooLargeForInstant = true; break; }
            if (buildFormForTexlive && canUseDataTransfer) {
              addTextField('filename[]', entry.flat);
              addBinaryField(entry.flat, bytes);
            }
          }
        }
      }

      // Helper: compile via full GitHub Actions TeX Live and display via PDF.js (works on Mobile + Massive projects!)
      const compileViaGitHubActions = async (statusMsg) => {
        const ghT0 = Date.now();
        $('pdf-status').textContent = statusMsg || 'Compilation TeX Live…';
        let prevRunId = 0;
        try {
          const prevRuns = await gh(`${repoApi(state.activeRepo)}/actions/runs?per_page=1`, { okStatuses: [403, 404] });
          const first = prevRuns && prevRuns.json && Array.isArray(prevRuns.json.workflow_runs) && prevRuns.json.workflow_runs[0];
          if (first && first.id) prevRunId = Number(first.id) || 0;
        } catch (_) {}
        await ensureCompileWorkflow().catch(() => {});
        let triggeredBySave = false;
        if (state.dirty) { await saveAndPushFile(true); triggeredBySave = true; }
        if (!triggeredBySave) {
          const defBranch = state.activeRepo.default_branch || 'main';
          let disp = await gh(`${repoApi(state.activeRepo)}/actions/workflows/compile.yml/dispatches`, {
            method: 'POST', okStatuses: [204, 403, 404, 422], body: { ref: defBranch },
          });
          if (disp.status === 404 || disp.status === 422) {
            await ensureCompileWorkflow().catch(() => {});
            await new Promise((r) => setTimeout(r, 1500));
            disp = await gh(`${repoApi(state.activeRepo)}/actions/workflows/compile.yml/dispatches`, {
              method: 'POST', okStatuses: [204, 403, 404, 422], body: { ref: defBranch },
            });
          }
          if (disp.status !== 204) {
            $('pdf-status').textContent = 'Compilateur indisponible';
            const reason = disp.status === 403
              ? 'GitHub Actions refusé (vérifiez que Actions est activé sur le dépôt et reconnectez-vous si besoin).'
              : 'Impossible de déclencher GitHub Actions (vérifiez le workflow compile.yml sur votre dépôt).';
            toast(reason, 6000);
            return;
          }
        }
        setTimeout(() => waitAndLoadGitHubPdf(ghT0, false, prevRunId), 2500);
      };

      const compMode = state.compilerMode || 'auto'; // 'auto' | 'private' | 'render' | 'github'

      // Strict GitHub Actions only mode (never sends files to any external server)
      if (compMode === 'github') {
        if (!state.activeRepo.canWrite) {
          $('pdf-status').textContent = 'Lecture seule';
          toast('GitHub Actions nécessite un accès en écriture au projet.', 4500);
          return;
        }
        await compileViaGitHubActions('Compilation GitHub Actions (privé)…');
        return;
      }

      // Truly massive projects (> 45 MB or > 350 files) -> full GitHub Actions TeX Live (14 GB RAM)
      if (tooLargeForInstant && compMode !== 'render' && state.activeRepo.canWrite) {
        await compileViaGitHubActions('Gros projet : compilation TeX Live complète…');
        return;
      }

      // Compiler order in 'auto' mode:
      //   1) External fast compilers FIRST: YtoTech -> TeXLive.net
      //   2) Dedicated private Render server (/api/compile, pre-warmed silently in background)
      //   3) GitHub Actions (last resort)
      // In 'render' mode: strictly /api/compile ONLY (zero external servers!).
      const hasPngAssets = !state.compileDraftMode && allProjectFiles.some((f) => /\.png$/i.test(f.path));
      let fetchedPdfOk = false;
      let jsonPayload = '';
      if (totalBytes <= MAX_INSTANT_BYTES && allProjectFiles.length <= MAX_INSTANT_FILES) {
        const ytoResources = [];
        for (const entry of flatEntries) {
          const f = entry.file;
          if (f.isText) {
            let rawTxt = '';
            if (f.path === state.activeFile && !f.isImage) rawTxt = getEditorFullText();
            else {
              const c = state.fileCache.get(f.path);
              rawTxt = (c && c.text) || '';
            }
            if (f.path === mainFile.path && (missingGfx.length || state.compileDraftMode)) {
              rawTxt = `\\PassOptionsToPackage{draft}{graphicx}\n${rawTxt}`;
            }
            ytoResources.push({
              path: f.path,
              content: rawTxt,
              ...(f.path === mainFile.path ? { main: true } : {}),
            });
          } else if (!state.compileDraftMode) {
            const bytes = binBlobCache.get(f.sha);
            if (bytes) {
              let b64 = '';
              const chunk = 0x8000;
              for (let i = 0; i < bytes.length; i += chunk) {
                b64 += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
              }
              ytoResources.push({ path: f.path, file: btoa(b64) });
            }
          }
        }
        jsonPayload = JSON.stringify({ compiler: 'pdflatex', resources: ytoResources });
      }

      const runJsonCompileEndpoint = async (ep) => {
        $('pdf-status').textContent = ep.label || 'Compilation en cours…';
        try {
          const ac = new AbortController();
          const timer = setTimeout(() => ac.abort(), ep.timeoutMs);
          let yResp;
          try {
            yResp = await fetch(ep.url, { ...ep.init, signal: ac.signal });
          } finally {
            clearTimeout(timer);
          }
          const yCt = (yResp.headers.get('content-type') || '').toLowerCase();
          if (yResp.ok && yCt.includes('pdf')) {
            const buf = await yResp.arrayBuffer();
            const bytes = new Uint8Array(buf);
            if (bytes.length > 500 && bytes[0] === 0x25 && bytes[1] === 0x50) { // %PDF
              state.pdfBytes = bytes;
              if (state.pdfBlobUrl) URL.revokeObjectURL(state.pdfBlobUrl);
              state.pdfBlobUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
              $('btn-dl-pdf').style.display = 'inline-flex';
              const usedPdfJs = await renderPdfWithPdfJs(bytes);
              if (usedPdfJs) {
                fetchedPdfOk = true;
                state.lastCompileLog = '';
                if (typeof window.lncOnAiCompileLog === 'function') window.lncOnAiCompileLog('');
                const secs = ((performance.now() - t0) / 1000).toFixed(1);
                $('pdf-status').textContent = (missingGfx.length || state.compileDraftMode)
                  ? `Aperçu brouillon (${secs}s)`
                  : `✓ Compilé en ${secs}s`;
                return 'ok';
              }
            }
          } else {
            if (ep.id === 'ytotech' && (yResp.status === 429 || yResp.status === 403)) {
              state.ytotechCooldownUntil = Date.now() + 10 * 60 * 1000;
            }
            if (yResp.status !== 502 && yResp.status !== 503 && yCt.includes('json')) {
              const errJson = await yResp.json().catch(() => null);
              const logs = errJson && (errJson.logs || errJson.error || '');
              console.warn(`[LaTeXNC compile] ${ep.url} -> HTTP ${yResp.status}`, logs ? String(logs).slice(0, 300) : '');
              if (logs && /! |Emergency stop|LaTeX Error|Undefined control sequence/i.test(String(logs))) {
                const errs = parseLatexLogErrors(String(logs), mainFile.path);
                $('pdf-status').textContent = `${errs.length} erreur(s) LaTeX`;
                showPdfErrorView(errs, String(logs), { allowForce: false });
                return 'latex_error';
              }
            } else {
              console.warn(`[LaTeXNC compile] ${ep.url} -> HTTP ${yResp.status}`);
            }
          }
        } catch (_) {}
        return 'miss';
      };

      // 1) External fast compiler #1: YtoTech (auto mode only)
      if (compMode === 'auto' && jsonPayload && totalBytes <= 25 * 1024 * 1024 && allProjectFiles.length <= 180 && Date.now() >= (state.ytotechCooldownUntil || 0)) {
        const st = await runJsonCompileEndpoint({
          id: 'ytotech',
          label: 'Compilation rapide (YtoTech)…',
          url: 'https://latex.ytotech.com/builds/sync',
          timeoutMs: 45000,
          init: {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: jsonPayload,
          },
        });
        if (st === 'latex_error') return;
      }

      // 2) External fast compiler #2: TeXLive.net via Worker /compile (auto mode only, BEFORE Render!)
      if (!fetchedPdfOk && compMode === 'auto' && state.useWorkerSession && buildFormForTexlive && totalBytes <= 8 * 1024 * 1024 && !hasPngAssets) {
        $('pdf-status').textContent = 'Compilation rapide (TeXLive.net)…';
        try {
          const fd = new FormData(form);
          const cResp = await fetch('/compile', {
            method: 'POST',
            credentials: 'same-origin',
            headers: state.csrfToken ? { 'X-LaTeXNC-CSRF': state.csrfToken } : {},
            body: fd,
          });
          const buf = await cResp.arrayBuffer();
          const bytes = new Uint8Array(buf);
          if (cResp.ok && bytes.length > 500 && bytes[0] === 0x25 && bytes[1] === 0x50) { // %PDF
            state.pdfBytes = bytes;
            if (state.pdfBlobUrl) URL.revokeObjectURL(state.pdfBlobUrl);
            state.pdfBlobUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
            $('btn-dl-pdf').style.display = 'inline-flex';
            const usedPdfJs = await renderPdfWithPdfJs(bytes);
            if (usedPdfJs) {
              fetchedPdfOk = true;
              const secs = ((performance.now() - t0) / 1000).toFixed(1);
              $('pdf-status').textContent = (missingGfx.length || state.compileDraftMode)
                ? `Aperçu brouillon (${secs}s)`
                : `✓ Compilé en ${secs}s`;
            }
          } else {
            const logTxt = new TextDecoder('utf-8').decode(bytes);
            if (logTxt && /! |Fatal error|Emergency stop|LaTeX Error/i.test(logTxt)) {
              const errs = parseLatexLogErrors(logTxt, mainFile.path);
              $('pdf-status').textContent = `${errs.length} erreur(s) LaTeX`;
              showPdfErrorView(errs, logTxt, { allowForce: false });
              return;
            }
          }
        } catch (_) {}
      }

      // 3) Dedicated private compiler on our server (/api/compile) — auto fallback OR strict private mode
      if (!fetchedPdfOk && jsonPayload && state.useWorkerSession) {
        const st = await runJsonCompileEndpoint({
          id: 'private',
          label: 'Compilation sur notre serveur…',
          url: '/api/compile',
          timeoutMs: 135000,
          init: {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
              'Content-Type': 'application/json',
              ...(state.csrfToken ? { 'X-LaTeXNC-CSRF': state.csrfToken } : {}),
            },
            body: jsonPayload,
          },
        });
        if (st === 'latex_error') return;
      }

      if (fetchedPdfOk) {
        if (state.dirty) {
          saveAndPushFile(true).then(() => {
            if (state.activeRepo && state.activeRepo.canWrite) {
              ensureCompileWorkflow().catch(() => {});
              waitAndLoadGitHubPdf(Date.now(), true);
            }
          }).catch(() => {});
        }
        return;
      }

      // Strict Render-only mode: never fall back to external servers or GitHub Actions
      if (compMode === 'render') {
        $('pdf-status').textContent = 'Compilateur indisponible';
        toast('Serveur privé Render indisponible pour le moment (aucun envoi vers un serveur externe).', 5500);
        return;
      }

      // 3) Last resort fallback: GitHub Actions TeX Live (14 GB RAM, full TeX Live + PNGs)
      if (state.activeRepo.canWrite) {
        await compileViaGitHubActions('Compilation TeX Live complète (PDF.js)…');
        return;
      }

      // Strict private mode: never fall back to external texlive.net iframe
      if (compMode !== 'auto') {
        $('pdf-status').textContent = 'Compilateur indisponible';
        toast('Serveur privé indisponible (aucun envoi vers un serveur externe).', 5500);
        return;
      }

      // Read-only / non-worker fallback: iframe
      const fr = $('pdf-frame');
      fr.onload = () => {
        const secs = ((performance.now() - t0) / 1000).toFixed(1);
        $('pdf-status').textContent = missingGfx.length
          ? `Aperçu brouillon (${secs}s)`
          : `✓ Compilé en ${secs}s`;
      };

      $('pdf-pages-wrap').style.display = 'none';
      $('pdf-placeholder').style.display = 'none';
      $('pdf-frame-wrap').style.display = 'block';
      applyPdfZoom(state.pdfZoom);
      form.submit();
      if (state.dirty) {
        saveAndPushFile(true).then(() => {
          if (state.activeRepo && state.activeRepo.canWrite) {
            ensureCompileWorkflow().catch(() => {});
            waitAndLoadGitHubPdf(Date.now(), true);
          }
        }).catch(() => {});
      }
    } catch (e) {
      $('pdf-status').textContent = 'Erreur compilation';
      showPdfErrorView([{ file: state.activeFile || 'main.tex', line: 1, message: e.message || 'Erreur inconnue' }], '', { allowForce: false });
    } finally {
      setTimeout(() => {
        btn.disabled = false;
        if (btnDrop) btnDrop.disabled = false;
        if (lbl) lbl.textContent = 'Recompiler'; else btn.textContent = 'Recompiler';
      }, 900);
    }
  }

  $('btn-quick-preview').onclick = () => runWebRecompile(false);

  // --- Project Switcher, Invite Button & Inline File Search ---
  function closeProjSwitcher() {
    if ($('proj-switcher-menu')) $('proj-switcher-menu').classList.remove('open');
    if ($('btn-proj-switcher')) $('btn-proj-switcher').setAttribute('aria-expanded', 'false');
  }
  if ($('btn-proj-switcher')) {
    $('btn-proj-switcher').onclick = (e) => {
      e.stopPropagation();
      const menu = $('proj-switcher-menu');
      const open = !menu.classList.contains('open');
      if (typeof closeAllStudioPopovers === 'function') closeAllStudioPopovers(menu);
      closePlusMenu();
      if ($('tree-sort-menu')) $('tree-sort-menu').classList.remove('open');
      if (open) {
        menu.innerHTML = '';
        const list = (state.repos || []).filter((r) => !r.isTrashed);
        for (const r of list) {
          const b = document.createElement('button');
          const isCur = state.activeRepo && state.activeRepo.fullName === r.fullName;
          b.className = 'proj-sw-item' + (isCur ? ' active' : '');
          b.innerHTML = `<span class="sw-name notranslate" translate="no">${esc(r.displayName || r.repo)}</span>${isCur ? '<span>✓</span>' : ''}`;
          b.onclick = (ev) => {
            ev.stopPropagation();
            closeProjSwitcher();
            if (!isCur) openProject(r);
          };
          menu.appendChild(b);
        }
      }
      menu.classList.toggle('open', open);
      $('btn-proj-switcher').setAttribute('aria-expanded', String(open));
    };
  }
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#proj-switcher-menu') && !e.target.closest('#btn-proj-switcher')) closeProjSwitcher();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeProjSwitcher(); });

  if ($('btn-side-invite')) {
    $('btn-side-invite').onclick = () => {
      if (state.activeRepo && state.activeRepo.isOwner) openProjectCollabsModal(state.activeRepo);
    };
  }
  if ($('side-workspace-type')) {
    $('side-workspace-type').setAttribute('role', 'button');
    $('side-workspace-type').tabIndex = 0;
    const openWsCollabs = () => { if (state.activeRepo && state.activeRepo.isOwner) openProjectCollabsModal(state.activeRepo); };
    $('side-workspace-type').onclick = openWsCollabs;
    $('side-workspace-type').onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openWsCollabs(); } };
  }

  if ($('btn-tree-search') && $('tree-search-wrap') && $('tree-search-inp')) {
    $('btn-tree-search').onclick = () => {
      const wrap = $('tree-search-wrap');
      const open = !wrap.classList.contains('open');
      wrap.classList.toggle('open', open);
      $('btn-tree-search').classList.toggle('active', open);
      if (open) {
        $('tree-search-inp').focus();
      } else {
        treeSearchQuery = '';
        $('tree-search-inp').value = '';
        renderFilesList();
      }
    };
    $('tree-search-inp').oninput = (e) => {
      treeSearchQuery = e.target.value || '';
      renderFilesList();
    };
    $('tree-search-inp').onkeydown = (e) => {
      if (e.key === 'Escape') {
        treeSearchQuery = '';
        $('tree-search-inp').value = '';
        $('tree-search-wrap').classList.remove('open');
        $('btn-tree-search').classList.remove('active');
        renderFilesList();
      }
    };
  }

  // --- Overleaf Header Controls (+ Menu, Collapse All, Close Sidebar) & File Outline ---
  function closePlusMenu() {
    if ($('tree-plus-menu')) $('tree-plus-menu').classList.remove('open');
    if ($('btn-tree-plus')) { $('btn-tree-plus').classList.remove('open'); $('btn-tree-plus').setAttribute('aria-expanded', 'false'); }
  }
  if ($('btn-tree-plus')) {
    $('btn-tree-plus').onclick = (e) => {
      e.stopPropagation();
      const menu = $('tree-plus-menu');
      const open = !menu.classList.contains('open');
      if (typeof closeAllStudioPopovers === 'function') closeAllStudioPopovers(menu);
      menu.classList.toggle('open', open);
      $('btn-tree-plus').classList.toggle('open', open);
      $('btn-tree-plus').setAttribute('aria-expanded', String(open));
    };
  }
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#tree-plus-menu') && !e.target.closest('#btn-tree-plus')) closePlusMenu();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePlusMenu(); });

  // --- Sort menu (Name / File type, click again to reverse) ---
  state.treeSort = (() => { try { return JSON.parse(localStorage.getItem('latexnc_tree_sort') || '') || { by: 'name', dir: 1 }; } catch (_) { return { by: 'name', dir: 1 }; } })();
  function paintSort() {
    const s = state.treeSort;
    const arrow = (d) => d === 1 ? '↓' : '↑';
    $('sort-name-arrow').textContent = s.by === 'name' ? arrow(s.dir) : '';
    $('sort-type-arrow').textContent = s.by === 'type' ? arrow(s.dir) : '';
    $('sort-name').style.fontWeight = s.by === 'name' ? '700' : '500';
    $('sort-type').style.fontWeight = s.by === 'type' ? '700' : '500';
  }
  function setSort(by) {
    const s = state.treeSort;
    state.treeSort = s.by === by ? { by, dir: -s.dir } : { by, dir: 1 };
    try { localStorage.setItem('latexnc_tree_sort', JSON.stringify(state.treeSort)); } catch (_) {}
    paintSort(); renderFilesList();
  }
  paintSort();
  $('btn-tree-sort').onclick = (e) => {
    e.stopPropagation();
    const menu = $('tree-sort-menu');
    const open = !menu.classList.contains('open');
    if (typeof closeAllStudioPopovers === 'function') closeAllStudioPopovers(menu);
    menu.classList.toggle('open', open);
  };
  $('sort-name').onclick = (e) => { e.stopPropagation(); setSort('name'); };
  $('sort-type').onclick = (e) => { e.stopPropagation(); setSort('type'); };
  document.addEventListener('click', (e) => { if (!e.target.closest('#tree-sort-menu') && !e.target.closest('#btn-tree-sort')) $('tree-sort-menu').classList.remove('open'); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('tree-sort-menu').classList.remove('open'); });

  if ($('btn-toggle-tree-sec')) {
    $('btn-toggle-tree-sec').onclick = () => {
      $('btn-toggle-tree-sec').classList.toggle('collapsed');
      $('side-files').classList.toggle('collapsed');
    };
  }
  const toggleOutlineCollapsed = () => {
    const outEl = $('outline-pane');
    const filesEl = $('side-files');
    const hdrBtn = $('btn-toggle-outline-sec');
    if (!outEl) return;
    const nowCollapsed = outEl.classList.toggle('collapsed');
    if (hdrBtn) hdrBtn.classList.toggle('collapsed', nowCollapsed);
    if (nowCollapsed) {
      if (filesEl) filesEl.style.flex = '1 1 0px';
      outEl.style.flex = '0 0 auto';
    } else {
      if (filesEl) filesEl.style.flex = '';
      outEl.style.flex = '';
    }
  };
  if ($('btn-toggle-outline-sec')) $('btn-toggle-outline-sec').onclick = toggleOutlineCollapsed;

  // Vertical splitter between File tree and File outline
  if ($('outline-vsplit')) {
    const vsp = $('outline-vsplit');
    vsp.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      const filesEl = $('side-files');
      const outEl = $('outline-pane');
      const hdrBtn = $('btn-toggle-outline-sec');
      const startY = ev.clientY;
      const wasCollapsed = outEl.classList.contains('collapsed');
      const startFilesH = filesEl.getBoundingClientRect().height;
      const startOutH = outEl.getBoundingClientRect().height;
      const availH = Math.max(120, startFilesH + startOutH);
      document.body.classList.add('resizing-v');
      vsp.classList.add('dragging');
      const onMove = (e) => {
        const dy = e.clientY - startY;
        if (wasCollapsed && dy >= -4) return;
        if (outEl.classList.contains('collapsed')) {
          outEl.classList.remove('collapsed');
          if (hdrBtn) hdrBtn.classList.remove('collapsed');
        }
        const nextFilesH = Math.max(48, Math.min(availH - 44, startFilesH + dy));
        const nextOutH = Math.max(44, availH - nextFilesH);
        filesEl.style.flex = `${nextFilesH.toFixed(1)} 1 0px`;
        outEl.style.flex = `${nextOutH.toFixed(1)} 1 0px`;
      };
      const onUp = () => {
        document.body.classList.remove('resizing-v');
        vsp.classList.remove('dragging');
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  }

  const collapsedOutlineSecs = new Set();
  function renderWebOutline() {
    const box = $('side-outline');
    if (!box) return;
    const src = ($('code-editor') && $('code-editor').value) || '';
    if (!state.activeFile || !state.activeFile.toLowerCase().endsWith('.tex')) {
      box.innerHTML = `<div style="padding:6px 8px;font-size:12px;color:var(--text-3);">${uiT('noOutline')}</div>`;
      return;
    }
    const lines = src.replace(/\r\n/g, '\n').split('\n');
    const LEVEL_MAP = { part: 0, chapter: 1, section: 2, subsection: 3, subsubsection: 4, paragraph: 5, frame: 6 };
    const roots = [];
    const stack = []; // [{ level, node }]
    const cleanT = (s) => String(s || '').replace(/\\[a-zA-Z]+\{([^}]*)\}/g, '$1').trim();
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i];
      if (/^\s*%/.test(ln)) continue;
      const headM = ln.match(/\\(part|chapter|section|subsection|subsubsection|paragraph)\*?(?:\[[^\]]*\])?\{([^}]+)\}/);
      const frmM = !headM && ln.match(/\\begin\{frame\}(?:\[[^\]]*\])?(?:\{([^}]+)\})/);
      const ftM = !headM && !frmM && ln.match(/\\frametitle(?:\[[^\]]*\])?\{([^}]+)\}/);
      let level = -1;
      let title = '';
      if (headM) {
        level = LEVEL_MAP[headM[1]];
        title = cleanT(headM[2]);
      } else if (frmM) {
        level = LEVEL_MAP.frame;
        title = cleanT(frmM[1]);
      } else if (ftM) {
        level = LEVEL_MAP.frame;
        title = cleanT(ftM[1]);
      }
      if (level < 0 || !title) continue;
      const node = { title, line: i + 1, level, children: [] };
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
      if (stack.length) stack[stack.length - 1].node.children.push(node);
      else roots.push(node);
      stack.push({ level, node });
    }
    if (!roots.length) {
      box.innerHTML = `<div style="padding:6px 8px;font-size:12px;color:var(--text-3);">${uiT('noOutline')}</div>`;
      return;
    }
    const curLine = state.activeLineNum || 1;
    let activeItemLine = -1;
    const findActive = (nodes) => {
      for (const n of nodes) {
        if (n.line <= curLine) activeItemLine = n.line;
        if (n.children && n.children.length) findActive(n.children);
      }
    };
    findActive(roots);
    const chevDown = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>';
    box.innerHTML = '';
    const renderNodes = (nodes, container, depth) => {
      for (const n of nodes) {
        const hasKids = n.children && n.children.length > 0;
        const key = `${state.activeFile}:${n.line}:${n.title}`;
        const isCol = collapsedOutlineSecs.has(key);
        const row = document.createElement('div');
        row.className = (depth === 0 ? 'ol-out-sec' : 'ol-out-child')
          + (isCol ? ' collapsed' : '')
          + (activeItemLine === n.line ? ' active' : '');
        row.title = `${n.title} (L${n.line})`;
        row.innerHTML = `<span class="otxt">${esc(n.title)}</span>${hasKids ? `<span class="chev">${chevDown}</span>` : ''}`;
        row.onclick = (e) => {
          if (hasKids && e.target.closest('.chev')) {
            isCol ? collapsedOutlineSecs.delete(key) : collapsedOutlineSecs.add(key);
            renderWebOutline();
          } else {
            jumpWebToLine(n.line);
          }
        };
        container.appendChild(row);
        if (hasKids) {
          const wrap = document.createElement('div');
          wrap.className = 'ol-out-children' + (isCol ? ' collapsed' : '');
          renderNodes(n.children, wrap, depth + 1);
          container.appendChild(wrap);
        }
      }
    };
    renderNodes(roots, box, 0);
  }

  // --- History Button (next to Undo/Redo) & Overleaf-style Team History Modal ---
  function openHistoryModal() {
    if (!state.activeRepo) return;
    $('history-modal').classList.add('open');
    if ($('btn-history-toggle')) $('btn-history-toggle').classList.add('active');
    loadHistory();
  }
  function closeHistoryModal() {
    $('history-modal').classList.remove('open');
    if ($('btn-history-toggle')) $('btn-history-toggle').classList.remove('active');
  }
  if ($('btn-history-toggle')) {
    $('btn-history-toggle').onclick = () => {
      if ($('history-modal').classList.contains('open')) closeHistoryModal();
      else openHistoryModal();
    };
  }
  if ($('btn-hist-done')) $('btn-hist-done').onclick = closeHistoryModal;
  if ($('btn-hist-refresh')) $('btn-hist-refresh').onclick = loadHistory;
  if ($('history-modal')) $('history-modal').onclick = (e) => { if (e.target === $('history-modal')) closeHistoryModal(); };

  async function loadHistory() {
    if (!state.activeRepo) return;
    const box = $('side-history');
    box.innerHTML = '<div style="color:var(--text-3);padding:6px;">Chargement de l’historique...</div>';
    try {
      const res = await gh(`${repoApi(state.activeRepo)}/commits?sha=main&per_page=40`);
      state.commits = Array.isArray(res.json) ? res.json : [];
      const canWrite = Boolean(state.activeRepo.canWrite);
      box.innerHTML = '';
      for (const c of state.commits) {
        const card = document.createElement('div');
        card.className = 'ver-card';
        const author = (c.author && c.author.login) || (c.commit && c.commit.author && c.commit.author.name) || 'équipe';
        const avatar = safeAvatarUrl(c.author && c.author.avatar_url, (c.author && c.author.login) || '');
        const dt = c.commit && c.commit.author && c.commit.author.date ? new Date(c.commit.author.date).toLocaleString() : '';
        card.innerHTML = `
          <div style="display:flex;align-items:center;gap:6px;">
            ${avatar ? `<img class="avatar" style="width:18px;height:18px;" src="${esc(avatar)}" alt="" />` : ''}
            <strong style="font-size:11.5px;">@${esc(author)}</strong>
          </div>
          <div style="font-size:11px;color:var(--text-3);">${esc(dt)}</div>
          <div style="font-size:11.5px;color:var(--text-2);">${esc((c.commit && c.commit.message) || '')}</div>
          <div style="display:flex;gap:5px;margin-top:2px;">
            <button class="btn" data-h="diff" style="padding:2px 7px;font-size:11px;">Comparer</button>
            ${canWrite ? '<button class="btn btn-ol" data-h="restore" style="padding:2px 7px;font-size:11px;">↺ Restaurer</button>' : ''}
          </div>
        `;
        card.querySelector('[data-h="diff"]').onclick = () => openCommitDiff(c);
        const rb = card.querySelector('[data-h="restore"]');
        if (rb) rb.onclick = () => restoreCommit(c);
        box.appendChild(card);
      }
    } catch (e) { box.innerHTML = `<div style="color:var(--danger);padding:6px;">Erreur : ${esc(e.message)}</div>`; }
  }

  function simpleLineDiff(oldTxt, newTxt) {
    const a = String(oldTxt || '').replace(/\r\n/g, '\n').split('\n').slice(0, 500);
    const b = String(newTxt || '').replace(/\r\n/g, '\n').split('\n').slice(0, 500);
    const m = a.length, n = b.length;
    const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    const ops = [];
    let i = 0, j = 0;
    while (i < m && j < n) {
      if (a[i] === b[j]) { ops.push({ t: 'eq', s: a[i] }); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push({ t: 'del', s: a[i] }); i++; }
      else { ops.push({ t: 'add', s: b[j] }); j++; }
    }
    while (i < m) { ops.push({ t: 'del', s: a[i++] }); }
    while (j < n) { ops.push({ t: 'add', s: b[j++] }); }
    return ops;
  }

  async function openCommitDiff(c, targetFile) {
    state.selectedCommit = c;
    const repo = state.activeRepo.repo;
    const texList = state.files.filter((f) => f.isText).map((f) => f.path);
    const chosen = targetFile && texList.includes(targetFile) ? targetFile : (state.activeFile && texList.includes(state.activeFile) ? state.activeFile : texList[0]);
    const sel = $('diff-file-sel');
    sel.innerHTML = texList.map((f) => `<option value="${esc(f)}" ${f === chosen ? 'selected' : ''}>${esc(f)}</option>`).join('');
    $('diff-title').textContent = `Version ${c.sha.slice(0, 7)} vs Actuel`;
    $('btn-diff-restore').style.display = state.activeRepo.canWrite ? 'inline-flex' : 'none';
    $('diff-body').innerHTML = '<div style="color:var(--text-3);">Chargement du diff...</div>';
    $('diff-modal').classList.add('open');

    try {
      const oldRes = await gh(`${repoApi(state.activeRepo)}/contents/${chosen.split('/').map(encodeURIComponent).join('/')}?ref=${c.sha}`, { okStatuses: [404] });
      const oldTxt = oldRes.status === 200 && oldRes.json && oldRes.json.content ? b64ToUtf8(oldRes.json.content) : '';
      let curTxt = '';
      if (chosen === state.activeFile) curTxt = $('code-editor').value;
      else {
        const fObj = state.files.find((x) => x.path === chosen);
        if (fObj) {
          const b = await gh(`${repoApi(state.activeRepo)}/git/blobs/${fObj.sha}`);
          curTxt = b64ToUtf8(b.json.content || '');
        }
      }
      const ops = simpleLineDiff(oldTxt, curTxt);
      $('diff-body').innerHTML = '';
      for (const op of ops) {
        const div = document.createElement('div');
        div.className = 'diff-line' + (op.t === 'add' ? ' diff-add' : op.t === 'del' ? ' diff-del' : '');
        div.textContent = (op.t === 'add' ? '+ ' : op.t === 'del' ? '- ' : '  ') + op.s;
        $('diff-body').appendChild(div);
      }
    } catch (e) { $('diff-body').innerHTML = `<div style="color:var(--danger);">Erreur : ${esc(e.message)}</div>`; }
  }

  $('diff-file-sel').onchange = (e) => { if (state.selectedCommit) openCommitDiff(state.selectedCommit, e.target.value); };
  $('btn-diff-close').onclick = $('btn-diff-cancel').onclick = () => $('diff-modal').classList.remove('open');
  $('btn-diff-restore').onclick = () => { if (state.selectedCommit) restoreCommit(state.selectedCommit); };

  async function restoreCommit(c) {
    if (!state.activeRepo || !state.activeRepo.canWrite) return;
    if (!confirm('Restaurer cette version antérieure ? Un nouveau commit de restauration sera créé (aucun historique perdu).')) return;
    try {
      const repo = state.activeRepo.repo;
      const target = await gh(`${repoApi(state.activeRepo)}/git/commits/${c.sha}`);
      const ref = await gh(`${repoApi(state.activeRepo)}/git/ref/heads/main`);
      const dt = c.commit && c.commit.author && c.commit.author.date ? new Date(c.commit.author.date).toLocaleString('fr-FR') : c.sha.slice(0, 7);
      const nc = await gh(`${repoApi(state.activeRepo)}/git/commits`, {
        method: 'POST',
        body: {
          message: `Restauration de la version du ${dt} par ${state.user.login}`,
          tree: target.json.tree.sha,
          parents: [ref.json.object.sha],
        },
      });
      await gh(`${repoApi(state.activeRepo)}/git/refs/heads/main`, {
        method: 'PATCH',
        body: { sha: nc.json.sha, force: false },
      });
      $('diff-modal').classList.remove('open');
      state.fileCache.clear();
      await refreshProjectFiles(false);
      if (state.activeFile) await openFile(state.activeFile);
      await loadHistory();
      toast('✓ Version restaurée ! Compilation PDF lancée...');
      pollCompiledPdf();
    } catch (e) { toast(`Erreur restauration : ${e.message}`, 4500); }
  }

  // --- Per-Project Collaborators Modal (ONLY actual collaborators for remove/edit + Directory for add) ---
  let cpActiveRepo = null;
  let cpCurrentLogins = new Set();

  function renderCpDirGrid() {
    const grid = $('cp-dir-grid');
    if (!grid) return;
    const q = ($('cp-dir-search') ? $('cp-dir-search').value : '').trim().toLowerCase().replace(/^@/, '');
    const myL = state.user ? state.user.login.toLowerCase() : '';
    const ownL = cpActiveRepo ? cpActiveRepo.owner.toLowerCase() : '';
    const candidates = (state.directory || []).filter((u) => {
      const uL = u.login.toLowerCase();
      if (u.banned || uL === myL || uL === ownL || cpCurrentLogins.has(uL)) return false;
      return !q || uL.includes(q) || (u.name || '').toLowerCase().includes(q);
    });
    grid.innerHTML = '';
    if (!candidates.length) {
      grid.innerHTML = '<div style="font-size:12px;color:var(--text-3);padding:6px;">Aucun autre profil LaTeXNC trouvé — vous pouvez saisir directement un login GitHub ci-dessous.</div>';
      return;
    }
    const selVal = ($('cp-add-login').value || '').trim().replace(/^@/, '').toLowerCase();
    for (const u of candidates) {
      const card = document.createElement('div');
      card.className = 'profile-card' + (selVal === u.login.toLowerCase() ? ' selected' : '');
      const uAvatar = safeAvatarUrl(u.avatar, u.login);
      card.innerHTML = `
        ${uAvatar ? `<img class="avatar" src="${esc(uAvatar)}" alt="" />` : ''}
        <div class="pinfo">
          <div class="plogin notranslate" translate="no">@${esc(u.login)}</div>
          ${u.name ? `<div class="pname notranslate" translate="no">${esc(u.name)}</div>` : ''}
        </div>
      `;
      card.onclick = () => {
        $('cp-add-login').value = u.login;
        renderCpDirGrid();
      };
      grid.appendChild(card);
    }
  }

  async function loadProjectCollabsList() {
    const box = $('cp-current-list');
    if (!cpActiveRepo || !box) return;
    box.innerHTML = '<div style="color:var(--text-3);font-size:12px;">Chargement des collaborateurs…</div>';
    try {
      const myL = state.user ? state.user.login.toLowerCase() : '';
      const ownL = cpActiveRepo.owner.toLowerCase();
      const [collabs, invs] = await Promise.all([
        ghPaginate(`${repoApi(cpActiveRepo)}/collaborators?affiliation=direct`).catch(() => []),
        ghPaginate(`${repoApi(cpActiveRepo)}/invitations`).catch(() => []),
      ]);
      const all = [
        ...collabs
          .filter((c) => c.login && c.login.toLowerCase() !== myL && c.login.toLowerCase() !== ownL)
          .map((c) => ({ login: c.login, avatar: c.avatar_url, perm: c.permissions && c.permissions.push ? 'push' : 'pull', pending: false, invId: null })),
        ...invs
          .filter((i) => i.invitee)
          .map((i) => ({ login: i.invitee.login, avatar: i.invitee.avatar_url, perm: i.permissions === 'write' || i.permissions === 'admin' ? 'push' : 'pull', pending: true, invId: i.id })),
      ];
      cpCurrentLogins = new Set(all.map((a) => a.login.toLowerCase()));
      cpActiveRepo.collabCount = all.length;
      if (state.activeRepo && state.activeRepo.fullName === cpActiveRepo.fullName) {
        state.activeRepo.collabCount = all.length;
        updateSidebarWorkspaceLabel();
      }
      renderProjectsList();
      renderCpDirGrid();

      box.innerHTML = '';
      if (!all.length) {
        box.innerHTML = '<div style="font-size:12px;color:var(--text-3);padding:6px 8px;background:var(--bg-2);border-radius:var(--rad-md);">Aucun collaborateur sur ce projet (projet strictement privé).</div>';
        return;
      }
      for (const a of all) {
        const row = document.createElement('div');
        row.className = 'row-item';
        row.style.padding = '7px 10px';
        const aAvatar = safeAvatarUrl(a.avatar, a.login);
        row.innerHTML = `
          <div style="display:flex;align-items:center;gap:8px;">
            ${aAvatar ? `<img class="avatar" src="${esc(aAvatar)}" alt="" />` : ''}
            <strong class="notranslate" translate="no">@${esc(a.login)}</strong>
            ${a.pending ? '<span class="pill pill-read">En attente</span>' : '<span class="pill pill-write">Actif</span>'}
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <button class="btn btn-danger" style="height:28px;padding:0 8px;">✕ Retirer</button>
          </div>
        `;
        row.querySelector('.btn-danger').onclick = async () => {
          if (!confirm(`Retirer @${a.login} de « ${cpActiveRepo.displayName || cpActiveRepo.repo} » ?`)) return;
          try {
            if (a.invId) await gh(`${repoApi(cpActiveRepo)}/invitations/${a.invId}`, { method: 'DELETE' });
            else await gh(`${repoApi(cpActiveRepo)}/collaborators/${encodeURIComponent(a.login)}`, { method: 'DELETE' });
            toast(`✓ @${a.login} retiré du projet`);
            await loadProjectCollabsList();
          } catch (err) { toast(`Erreur : ${err.message}`, 4500); }
        };
        box.appendChild(row);
      }
    } catch (e) { box.innerHTML = `<div style="color:var(--danger);font-size:12px;">Erreur : ${esc(e.message)}</div>`; }
  }

  async function openProjectCollabsModal(r) {
    if (!r || !r.isOwner) { toast('Seul le propriétaire peut gérer les collaborateurs de ce projet.', 3500); return; }
    cpActiveRepo = r;
    $('cp-proj-name').textContent = r.displayName || r.repo;
    $('cp-add-login').value = '';
    $('cp-dir-search').value = '';
    $('collab-proj-modal').classList.add('open');
    await Promise.all([loadDirectoryAndBans(), loadProjectCollabsList()]);
    renderCpDirGrid();
  }
  $('btn-cp-close').onclick = $('btn-cp-done').onclick = () => { $('collab-proj-modal').classList.remove('open'); cpActiveRepo = null; };
  if ($('cp-dir-search')) $('cp-dir-search').oninput = renderCpDirGrid;
  if ($('cp-add-login')) $('cp-add-login').oninput = renderCpDirGrid;
  $('btn-cp-add').onclick = async () => {
    if (!cpActiveRepo) return;
    const login = $('cp-add-login').value.trim().replace(/^@/, '');
    if (!login) { toast('Sélectionnez un profil ou saisissez un login GitHub.'); return; }
    if (state.bannedLogins.has(login.toLowerCase())) { toast(`@${login} est banni de LaTeXNC.`, 4000); return; }
    try {
      await gh(`${repoApi(cpActiveRepo)}/collaborators/${encodeURIComponent(login)}`, { method: 'PUT', body: { permission: 'push' } });
      $('cp-add-login').value = '';
      toast(`✓ Invitation envoyée à @${login}`);
      await loadProjectCollabsList();
    } catch (e) { toast(`Erreur : ${e.message}`, 4500); }
  };

  // --- Community Directory (Step 1: Invite Members Directly to Selected Projects) ---
  const selectedDirUsers = new Set();
  const selectedInviteProjects = new Set(); // fullName

  function updateInviteSendBtn() {
    const manual = ($('dir-manual-login') ? $('dir-manual-login').value : '').trim().replace(/^@/, '');
    const userCount = selectedDirUsers.size + (manual && !selectedDirUsers.has(manual) ? 1 : 0);
    const projCount = selectedInviteProjects.size;
    if ($('dir-sel-cnt')) $('dir-sel-cnt').textContent = `${userCount} × ${projCount}`;
    if ($('btn-send-collab-req')) $('btn-send-collab-req').disabled = (userCount === 0 || projCount === 0);
  }

  function renderInviteProjectsList() {
    const box = $('dir-invite-projects');
    if (!box) return;
    const isEn = typeof uiLang !== 'undefined' && uiLang === 'en';
    const myOwned = (state.repos || []).filter((r) => r.isOwner);
    box.innerHTML = '';
    if (!myOwned.length) {
      box.innerHTML = `<div style="font-size:12px;color:var(--text-3);padding:6px;">${isEn ? 'Create a project in "My projects" first to invite collaborators.' : 'Créez d’abord un projet dans « Mes projets » pour inviter des collaborateurs.'}</div>`;
      updateInviteSendBtn();
      return;
    }
    for (const r of myOwned) {
      const checked = selectedInviteProjects.has(r.fullName);
      const row = document.createElement('label');
      row.className = 'row-item';
      row.style.padding = '7px 10px';
      row.style.cursor = 'pointer';
      row.innerHTML = `
        <span style="display:flex;align-items:center;gap:8px;min-width:0;">
          <input type="checkbox" class="inv-proj-chk" ${checked ? 'checked' : ''} />
          <strong class="notranslate" translate="no" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(r.displayName || r.repo)}</strong>
        </span>
      `;
      const chk = row.querySelector('.inv-proj-chk');
      chk.onchange = () => {
        if (chk.checked) selectedInviteProjects.add(r.fullName);
        else selectedInviteProjects.delete(r.fullName);
        updateInviteSendBtn();
      };
      box.appendChild(row);
    }
    updateInviteSendBtn();
  }

  function renderDirectoryGrid() {
    const grid = $('dir-profiles-grid');
    if (!grid) return;
    const q = ($('dir-search') ? $('dir-search').value : '').trim().toLowerCase().replace(/^@/, '');
    const myL = state.user ? state.user.login.toLowerCase() : '';
    const list = (state.directory || []).filter((u) => {
      if (u.banned || u.login.toLowerCase() === myL) return false;
      return !q || u.login.toLowerCase().includes(q) || (u.name || '').toLowerCase().includes(q);
    });
    grid.innerHTML = '';
    if (!list.length) {
      grid.innerHTML = '<div style="font-size:12px;color:var(--text-3);padding:8px;">Aucun autre profil inscrit trouvé.</div>';
    } else {
      for (const u of list) {
        const isSel = selectedDirUsers.has(u.login);
        const card = document.createElement('div');
        card.className = 'profile-card' + (isSel ? ' selected' : '');
        const uAvatar = safeAvatarUrl(u.avatar, u.login);
        card.innerHTML = `
          ${uAvatar ? `<img class="avatar" src="${esc(uAvatar)}" alt="" />` : ''}
          <div class="pinfo">
            <div class="plogin notranslate" translate="no">@${esc(u.login)}</div>
            ${u.name ? `<div class="pname notranslate" translate="no">${esc(u.name)}</div>` : ''}
          </div>
          <span style="font-size:13px;color:var(--ol-green);">${isSel ? '✓' : ''}</span>
        `;
        card.onclick = () => {
          if (selectedDirUsers.has(u.login)) selectedDirUsers.delete(u.login);
          else selectedDirUsers.add(u.login);
          renderDirectoryGrid();
        };
        grid.appendChild(card);
      }
    }
    renderInviteProjectsList();
  }
  if ($('dir-search')) $('dir-search').oninput = renderDirectoryGrid;
  if ($('dir-manual-login')) $('dir-manual-login').oninput = updateInviteSendBtn;
  if ($('btn-send-collab-req')) {
    $('btn-send-collab-req').onclick = async () => {
      if (!state.user) return;
      const targets = new Set(selectedDirUsers);
      const manual = ($('dir-manual-login') ? $('dir-manual-login').value : '').trim().replace(/^@/, '');
      if (manual) targets.add(manual);
      if (!targets.size || !selectedInviteProjects.size) return;

      const btn = $('btn-send-collab-req');
      btn.disabled = true;
      let sent = 0;
      for (const target of targets) {
        if (state.bannedLogins.has(target.toLowerCase())) {
          toast(`@${target} est banni de LaTeXNC.`, 3500);
          continue;
        }
        for (const fullName of selectedInviteProjects) {
          const rObj = (state.repos || []).find((x) => x.fullName === fullName && x.isOwner);
          if (!rObj) continue;
          try {
            await gh(`${repoApi(rObj)}/collaborators/${encodeURIComponent(target)}`, {
              method: 'PUT',
              body: { permission: 'push' },
            });
            sent++;
          } catch (e) {
            toast(`Erreur invitation @${target} sur ${rObj.displayName || rObj.repo} : ${e.message}`, 4500);
          }
        }
      }
      selectedDirUsers.clear();
      selectedInviteProjects.clear();
      if ($('dir-manual-login')) $('dir-manual-login').value = '';
      renderDirectoryGrid();
      if (sent) {
        toast(`✓ ${sent} invitation(s) envoyée(s) ! L’invité peut maintenant les accepter dans LaTeXNC.`, 4500);
        loadRepos({ force: true });
      }
    };
  }

  // --- Incoming Collaboration Invitations (Step 2: Accept / Uncheck to Decline) ---
  async function loadRequests() {
    if (!state.user) return;
    renderPendingInvitations();
    renderDirectoryGrid();
  }
  $('btn-refresh-reqs').onclick = () => Promise.all([loadRepos({ force: true }), loadDirectoryAndBans({ force: true })]).then(() => { renderDirectoryGrid(); renderPendingInvitations(); });

  // --- Site Admin Moderation (Numeric-ID Ban / Unban via Worker Admin Routes — Display Only in UI) ---
  async function banGithubUser(login) {
    if (!state.isSiteAdmin) return;
    const clean = String(login || '').trim().replace(/^@/, '');
    if (!clean) return;
    if (clean.toLowerCase() === state.user.login.toLowerCase()) { toast('Vous ne pouvez pas vous bannir vous-même.'); return; }
    try {
      const res = await workerApi('/api/admin/ban', {
        method: 'POST',
        body: { login: clean, reason: 'Banni par l’administrateur LaTeXNC.' },
      });
      const b = (res.json && res.json.banned) || { login: clean };
      toast(`@${b.login}${b.id ? ` (#${b.id})` : ''} banni et sessions révoquées`);
      await loadDirectoryAndBans({ force: true });
      renderAdminUsers();
    } catch (e) { toast(`Erreur bannissement : ${e.message}`, 4500); }
  }

  async function unbanGithubUser(u) {
    if (!state.isSiteAdmin || !u) return;
    try {
      await workerApi('/api/admin/unban', {
        method: 'POST',
        body: {
          githubId: u.githubId || undefined,
          issueNumber: u.banIssueNumber || u.issueNumber || undefined,
          login: u.login,
        },
      });
      toast(`✓ @${u.login} débanni`);
      await loadDirectoryAndBans({ force: true });
      renderAdminUsers();
    } catch (e) { toast(`Erreur débannissement : ${e.message}`, 4500); }
  }

  function renderAdminUsers() {
    const box = $('admin-users-list');
    if (!box || !state.isSiteAdmin) return;
    const q = ($('admin-search') ? $('admin-search').value : '').trim().toLowerCase().replace(/^@/, '');
    const list = (state.directory || []).filter((u) => !q || u.login.toLowerCase().includes(q) || (u.name || '').toLowerCase().includes(q));
    box.innerHTML = '';
    if (!list.length) {
      box.innerHTML = '<div class="card" style="color:var(--text-3);">Aucun utilisateur inscrit trouvé.</div>';
      return;
    }
    const myL = state.user ? state.user.login.toLowerCase() : '';
    for (const u of list) {
      const isMe = u.login.toLowerCase() === myL;
      const row = document.createElement('div');
      row.className = 'row-item';
      const uAvatar = safeAvatarUrl(u.avatar, u.login);
      row.innerHTML = `
        <div style="display:flex;align-items:center;gap:10px;">
          ${uAvatar ? `<img class="avatar" src="${esc(uAvatar)}" alt="" />` : ''}
          <div>
            <strong class="notranslate" translate="no">@${esc(u.login)}</strong>
            ${u.name ? `<span style="font-size:12px;color:var(--text-3);margin-left:6px;">${esc(u.name)}</span>` : ''}
          </div>
          ${isMe ? '<span class="pill pill-owner">Admin (vous)</span>' : (u.banned ? '<span class="pill" style="background:var(--danger-bg);color:var(--danger);border-color:var(--danger-border);">Banni</span>' : '<span class="pill pill-write">Actif</span>')}
        </div>
        <div>
          ${isMe ? '' : (u.banned ? '<button class="btn" data-act="unban">✓ Débannir</button>' : '<button class="btn btn-danger" data-act="ban">Bannir</button>')}
        </div>
      `;
      const bBan = row.querySelector('[data-act="ban"]');
      if (bBan) bBan.onclick = () => { if (confirm(`Bannir @${u.login} de LaTeXNC ?`)) banGithubUser(u.login); };
      const bUn = row.querySelector('[data-act="unban"]');
      if (bUn) bUn.onclick = () => unbanGithubUser(u);
      box.appendChild(row);
    }
  }
  if ($('admin-search')) $('admin-search').oninput = renderAdminUsers;
  if ($('btn-admin-refresh')) $('btn-admin-refresh').onclick = () => loadDirectoryAndBans({ force: true }).then(renderAdminUsers);
  if ($('btn-admin-ban-manual')) {
    $('btn-admin-ban-manual').onclick = async () => {
      const v = ($('admin-ban-manual').value || '').trim().replace(/^@/, '');
      if (!v) return;
      if (!confirm(`Bannir @${v} de LaTeXNC ?`)) return;
      await banGithubUser(v);
      $('admin-ban-manual').value = '';
    };
  }

  // Global theme switcher: light by default with blue touch, deep-black dark mode with blue touch, Overleaf-style bottom-left button
  const SUN_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';
  const MOON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
  function applyWebTheme(t) {
    if (t === 'light' || t === 'dark') {
      document.documentElement.dataset.theme = t;
      try { localStorage.setItem('latexnc_web_theme', t); } catch (_) {}
    } else {
      const prefersDark = Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
      document.documentElement.dataset.theme = prefersDark ? 'dark' : 'light';
    }
    const isDark = document.documentElement.dataset.theme === 'dark';
    const isEn = typeof window.getUiLang === 'function' && window.getUiLang() === 'en';
    if ($('dash-theme-ico')) $('dash-theme-ico').innerHTML = isDark ? SUN_SVG : MOON_SVG;
    if ($('btn-theme-toggle')) {
      const lbl = isDark ? (isEn ? 'Switch to light mode' : 'Passer en mode clair') : (isEn ? 'Switch to dark mode' : 'Passer en mode sombre');
      $('btn-theme-toggle').title = lbl;
      $('btn-theme-toggle').setAttribute('aria-label', lbl);
    }
  }
  function toggleWebTheme() {
    applyWebTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  }
  applyWebTheme((() => { try { return localStorage.getItem('latexnc_web_theme') || 'light'; } catch (_) { return 'light'; } })());
  if ($('btn-theme-toggle')) $('btn-theme-toggle').onclick = toggleWebTheme;

  // Overleaf-style Dashboard sidebar navigation (filters + Archive + Trash + Tags + Invitations + Moderation)
  function activateDashFilter(filter) {
    projFilterMode = filter || 'all';
    state.selectedRepos = new Set();
    closeTagPickerPopover();
    const titleEl = $('proj-view-title') || document.querySelector('#panel-projects h2');
    const subEl = $('proj-view-sub');
    const isEn = typeof window.getUiLang === 'function' && window.getUiLang() === 'en';
    const isTag = projFilterMode.startsWith('tag:');
    const activeTag = isTag ? loadTagStore().tags.find((t) => t.id === projFilterMode.slice(4)) : null;
    if (titleEl) {
      if (projFilterMode === 'yours') titleEl.textContent = isEn ? 'Your projects' : 'Vos projets';
      else if (projFilterMode === 'shared_with_you') titleEl.textContent = isEn ? 'Shared with you' : 'Partagés avec vous';
      else if (projFilterMode === 'archive') titleEl.textContent = isEn ? 'Archive' : 'Archives';
      else if (projFilterMode === 'trash') titleEl.textContent = isEn ? 'Trash' : 'Corbeille';
      else if (projFilterMode === 'uncategorized') titleEl.textContent = isEn ? 'Uncategorized' : 'Non classés';
      else if (activeTag) titleEl.textContent = activeTag.name;
      else titleEl.textContent = isEn ? 'All projects' : 'Tous les projets';
    }
    if (subEl) {
      if (projFilterMode === 'trash') {
        subEl.textContent = isEn ? 'Deleted projects stay here until you restore them or empty the trash.' : 'Les projets supprimés restent ici jusqu’à ce que vous les restauriez ou vidiez la corbeille.';
      } else if (projFilterMode === 'archive') {
        subEl.textContent = isEn ? 'Archived projects remain accessible here for both owners and collaborators.' : 'Les projets archivés restent accessibles ici pour les propriétaires comme pour les collaborateurs.';
      } else if (projFilterMode === 'uncategorized') {
        subEl.textContent = isEn ? 'Active projects without any tag assigned.' : 'Projets actifs sans étiquette attribuée.';
      } else if (activeTag) {
        subEl.textContent = isEn ? `Projects tagged "${activeTag.name}".` : `Projets classés dans l’étiquette « ${activeTag.name} ».`;
      } else {
        subEl.textContent = isEn ? 'Your personal private projects, shared projects and collaborations.' : 'Vos projets privés personnels, vos projets partagés et vos collaborations.';
      }
    }
    document.querySelectorAll('.dash-nav-btn[data-dash-view]').forEach((b) => {
      b.classList.toggle('active', b.dataset.dashView === 'projects' && (b.dataset.dashFilter || 'all') === projFilterMode);
    });
    switchTab('projects', { skipReload: Boolean(state.repos && state.repos.length) });
    renderProjectsList();
  }
  document.querySelectorAll('.dash-nav-btn[data-dash-view]').forEach((btn) => {
    btn.onclick = () => {
      const view = btn.dataset.dashView || 'projects';
      if (view === 'admin' && !state.isSiteAdmin) return;
      if (view === 'projects') {
        activateDashFilter(btn.dataset.dashFilter || 'all');
      } else {
        document.querySelectorAll('.dash-nav-btn[data-dash-view]').forEach((b) => b.classList.remove('active'));
        document.querySelectorAll('.dash-tag-row').forEach((x) => x.classList.remove('active'));
        btn.classList.add('active');
        switchTab(view);
      }
    };
  });

  // Account popup menu (click on the name → Log out)
  (() => {
    const btn = $('btn-account-menu');
    const menu = $('account-menu');
    if (!btn || !menu) return;
    const close = () => { menu.classList.remove('open'); btn.setAttribute('aria-expanded', 'false'); };
    btn.onclick = (e) => {
      e.stopPropagation();
      if (menu.classList.contains('open')) { close(); return; }
      if (typeof closeTreeCtxMenu === 'function') closeTreeCtxMenu();
      if (typeof closeTagPickerPopover === 'function') closeTagPickerPopover();
      const r = btn.getBoundingClientRect();
      menu.classList.add('open');
      const mw = menu.offsetWidth || 210;
      menu.style.left = Math.max(8, Math.min(window.innerWidth - mw - 8, r.left)) + 'px';
      menu.style.bottom = Math.round(window.innerHeight - r.top + 6) + 'px';
      btn.setAttribute('aria-expanded', 'true');
    };
    document.addEventListener('click', (e) => { if (!e.target.closest('#account-menu') && !e.target.closest('#btn-account-menu')) close(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
    menu.addEventListener('click', close);
  })();

  // Simplified Per-Line Review Mode (Replaces Left Sidebar with Per-Line Comments & Replacement Proposals + Accept/Reject + Live E2EE Sync)
  (() => {
    const studio = $('studio-shell');
    const modeBtn = $('btn-suggest-mode');
    const menu = $('mode-menu');
    const badge = $('suggest-count-badge');
    const pane = $('review-left-pane');
    const closeBtn = $('btn-review-close');
    const compBox = $('rev-composer-box');
    const compLineBtn = $('rev-comp-line');
    const compHint = $('rev-comp-hint');
    const compComment = $('rev-comp-comment');
    const compRepLbl = $('rev-comp-rep-lbl');
    const compReplace = $('rev-comp-replace');
    const compResetBtn = $('btn-rev-reset-line');
    const compAddBtn = $('btn-rev-add');
    const batchBar = $('rev-batch-bar');
    const batchOkBtn = $('btn-rev-accept-all');
    const batchNoBtn = $('btn-rev-reject-all');
    const cardsBox = $('rev-cards-box');
    const inlineLayer = $('code-review-inline-layer');
    const ed = $('code-editor');
    if (!studio || !modeBtn || !menu || !pane || !cardsBox || !ed) return;

    function autoSizeRevTextarea(ta, maxH = 136) {
      if (!ta) return;
      ta.style.height = 'auto';
      const sh = ta.scrollHeight || 32;
      if (sh > maxH) {
        ta.style.height = `${maxH}px`;
        ta.style.overflowY = 'auto';
      } else {
        ta.style.height = `${Math.max(32, sh)}px`;
        ta.style.overflowY = 'hidden';
      }
    }
    const trueLineOf = (visLn) => (Array.isArray(state.trueLineMap) && state.trueLineMap[visLn] ? state.trueLineMap[visLn] : visLn);

    const PEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>';
    const REV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 11l2 2 5-5"/></svg>';
    const AUTHOR_PALETTE = ['#3B82F6', '#10B981', '#F59E0B', '#EC4899', '#8B5CF6', '#06B6D4', '#EF4444', '#84CC16'];

    const isEn = () => typeof window.getUiLang === 'function' && window.getUiLang() === 'en';
    const T = (fr, en) => (isEn() ? en : fr);
    const uid = () => `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const fmtTime = (ts) => {
      const d = new Date(ts || Date.now());
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    };
    const authorColor = (name) => {
      const s = String(name || 'user');
      let h = 0;
      for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
      return AUTHOR_PALETTE[Math.abs(h) % AUTHOR_PALETTE.length];
    };
    const myLogin = () => (state.user && state.user.login ? `@${state.user.login}` : (($('user-login') && $('user-login').textContent) || T('Vous', 'You')));

    let reviewOpen = false;
    let composerLine = 1;
    let composerOrigLine = '';
    let composerDirty = false;
    let revStore = { items: [] };
    const minimizedInlineIds = new Set();

    const repoKey = () => (state.activeRepo ? `latexnc_review_v2:${state.activeRepo.fullName || state.activeRepo.repo}` : '');
    function saveStore() {
      const k = repoKey();
      if (!k) return;
      try { localStorage.setItem(k, JSON.stringify(revStore)); } catch (_) {}
    }
    function loadStore() {
      revStore = { items: [] };
      minimizedInlineIds.clear();
      const k = repoKey();
      if (!k) return;
      try {
        const parsed = JSON.parse(localStorage.getItem(k) || 'null');
        if (parsed && Array.isArray(parsed.items)) {
          revStore.items = parsed.items.filter((x) => x && (!x.status || x.status === 'pending')).slice(0, 200);
        }
      } catch (_) {}
    }
    function broadcastReview(payload) {
      rtBroadcast({ type: 'review_sync', ...payload });
    }

    function jumpToLine(file, lineNum) {
      const go = () => {
        const ln = Math.max(1, Number(lineNum) || 1);
        const lines = (ed.value || '').split('\n');
        let pos = 0;
        for (let i = 0; i < Math.min(ln - 1, lines.length); i++) pos += lines[i].length + 1;
        state.jumpHighlightLine = ln;
        state.activeLineNum = ln;
        try { ed.focus({ preventScroll: true }); } catch (_) { ed.focus(); }
        ed.setSelectionRange(pos, pos);
        renderWebEditor();
        const shell = _shellEl || $('code-shell');
        const hlKid = $('code-highlight') && $('code-highlight').children[ln - 1];
        if (shell && hlKid) shell.scrollTop = Math.max(0, hlKid.offsetTop - shell.clientHeight * 0.35);
        setTimeout(() => { if (state.jumpHighlightLine === ln) { state.jumpHighlightLine = null; renderWebEditor(); } }, 1500);
      };
      if (file && file !== state.activeFile) {
        openFile(file).then(go).catch(() => {});
      } else {
        go();
      }
    }

    function loadComposerForLine(lineNum, force = false) {
      const lines = (ed.value || '').replace(/\r\n/g, '\n').split('\n');
      const ln = Math.max(1, Math.min(Math.max(1, lines.length), Number(lineNum) || 1));
      if (!force && composerDirty && ln !== composerLine) return;
      composerLine = ln;
      composerOrigLine = lines[ln - 1] ?? '';
      composerDirty = false;
      if (compLineBtn) compLineBtn.textContent = `${T('Ligne', 'Line')} ${trueLineOf(ln)}`;
      if (compReplace) {
        compReplace.value = composerOrigLine;
        compReplace.classList.remove('modified');
        autoSizeRevTextarea(compReplace);
      }
      if (compComment) autoSizeRevTextarea(compComment);
      if (compHint) {
        compHint.textContent = state.activeFile || 'main.tex';
      }
    }

    function setReviewOpen(open) {
      reviewOpen = Boolean(open);
      if (reviewOpen && typeof window.lncSetCodeViewMode === 'function') {
        window.lncSetCodeViewMode();
      }
      studio.classList.toggle('in-review', reviewOpen);
      if (reviewOpen) {
        pane.classList.remove('collapsed');
        const sideW = $('ed-sidebar') && $('ed-sidebar').style.width;
        if (sideW && !pane.style.width) pane.style.width = sideW;
        loadComposerForLine(state.activeLineNum || 1, true);
        requestAnimationFrame(() => { autoSizeRevTextarea(compComment); autoSizeRevTextarea(compReplace); });
      }
      if (typeof window.lncSyncLeftSplitter === 'function') window.lncSyncLeftSplitter();
      renderWebEditor();
      renderReviewUi();
      syncGutterWrapHeights();
    }

    // Gutter & highlight metadata provider (fast per-line lookup)
    window.lncGetLineReviewMeta = (lineNum) => {
      const curFile = state.activeFile || '';
      let count = 0;
      let color = '#3B82F6';
      let firstPreview = '';
      for (const it of revStore.items) {
        if (it.status === 'pending' && it.file === curFile && it.line === lineNum) {
          count++;
          if (count === 1) {
            color = safeHexColor(it.color) || '#3B82F6';
            firstPreview = it.comment || (it.hasReplacement ? `→ ${it.newLine}` : '');
          }
        }
      }
      if (!count) return null;
      const title = `${count} ${T('remarque(s)', 'review(s)')} — ${firstPreview.slice(0, 70)}`;
      return { count, color, title };
    };

    window.lncComposeReviewLine = (lineNum, focusInput = true) => {
      if (!reviewOpen) setReviewOpen(true);
      loadComposerForLine(lineNum, true);
      if (focusInput && compComment) {
        compComment.focus();
      }
    };

    window.lncFocusReviewLine = (lineNum) => {
      if (!reviewOpen) {
        if (inlineLayer) {
          const cards = inlineLayer.querySelectorAll(`[data-inline-rev-line="${lineNum}"]`);
          if (cards.length) {
            cards.forEach((c) => {
              minimizedInlineIds.delete(c.dataset.inlineRevId || '');
              c.classList.remove('minimized');
              c.classList.add('focused');
              setTimeout(() => c.classList.remove('focused'), 1600);
            });
            positionInlineReviewCards();
            const first = cards[0];
            const shell = _shellEl || $('code-shell');
            if (shell && first) {
              const t = parseFloat(first.style.top) || 0;
              shell.scrollTop = Math.max(0, t - shell.clientHeight * 0.35);
            }
          }
        }
        return;
      }
      loadComposerForLine(lineNum, false);
      renderReviewUi();
      const card = cardsBox.querySelector(`[data-rev-card-line="${lineNum}"]`);
      if (card) {
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        card.classList.add('focused');
        setTimeout(() => card.classList.remove('focused'), 1600);
      }
    };

    function applyLineReplacement(item) {
      if (!item || !item.hasReplacement) return true;
      const lines = (ed.value || '').replace(/\r\n/g, '\n').split('\n');
      let targetIdx = Math.max(0, Math.min(lines.length - 1, (item.line || 1) - 1));
      if (lines[targetIdx] !== item.oldLine) {
        // Smart drift search within ±15 lines so accepting multiple comments stays exact
        let found = -1;
        for (let d = 1; d <= 15; d++) {
          if (targetIdx - d >= 0 && lines[targetIdx - d] === item.oldLine) { found = targetIdx - d; break; }
          if (targetIdx + d < lines.length && lines[targetIdx + d] === item.oldLine) { found = targetIdx + d; break; }
        }
        if (found >= 0) targetIdx = found;
      }
      const replacementLines = String(item.newLine || '').replace(/\r\n/g, '\n').split('\n');
      const delta = replacementLines.length - 1;
      lines.splice(targetIdx, 1, ...replacementLines);
      if (delta !== 0) {
        for (const other of revStore.items) {
          if (other !== item && other.status === 'pending' && other.file === item.file && other.line > targetIdx + 1) {
            other.line += delta;
          }
        }
      }
      ed.value = lines.join('\n');
      ed.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }

    function decideItem(item, decision, fromRemote = false) {
      if (!item || (item.status && item.status !== 'pending')) return;
      const finish = () => {
        if (decision === 'accepted' && !fromRemote && item.hasReplacement) {
          applyLineReplacement(item);
        }
        minimizedInlineIds.delete(item.id);
        revStore.items = revStore.items.filter((x) => x.id !== item.id);
        saveStore();
        if (!fromRemote) broadcastReview({ action: 'item_decide', id: item.id, status: decision });
        loadComposerForLine(composerLine, true);
        renderWebEditor();
        renderReviewUi();
      };
      if (decision === 'accepted' && !fromRemote && item.hasReplacement && item.file && item.file !== state.activeFile) {
        openFile(item.file).then(finish).catch(() => {});
      } else {
        finish();
      }
    }

    function positionInlineReviewCards() {
      if (!inlineLayer || !inlineLayer.children.length || reviewOpen) return;
      const hl = $('code-highlight');
      if (!hl || !hl.children.length) return;
      const cards = Array.from(inlineLayer.children);
      const metas = cards.map((card) => {
        const ln = Math.max(1, parseInt(card.dataset.inlineRevLine || '1', 10) || 1);
        const row = hl.children[Math.min(ln - 1, hl.children.length - 1)];
        const baseTop = row ? row.offsetTop : 8;
        const h = card.offsetHeight || 54;
        return { card, baseTop, h };
      });
      let prevBottom = 2;
      for (const m of metas) {
        const top = Math.max(m.baseTop, prevBottom + 6);
        m.card.style.top = `${Math.round(top)}px`;
        prevBottom = top + m.h;
      }
    }
    window.lncPositionInlineReviewCards = positionInlineReviewCards;

    function renderInlineReviewCards() {
      if (!inlineLayer) return;
      const curFile = state.activeFile || '';
      const curItems = reviewOpen
        ? []
        : revStore.items
          .filter((x) => (!x.status || x.status === 'pending') && x.file === curFile)
          .slice()
          .sort((a, b) => (a.line || 0) - (b.line || 0) || (a.ts || 0) - (b.ts || 0));
      inlineLayer.innerHTML = '';
      if (!curItems.length) return;
      const writable = !state.activeRepo || state.activeRepo.canWrite;
      const stop = (e) => { e.stopPropagation(); };
      for (const it of curItems) {
        const card = document.createElement('div');
        const isMin = minimizedInlineIds.has(it.id);
        card.className = 'code-rev-card' + (isMin ? ' minimized' : '');
        card.dataset.inlineRevLine = String(it.line || 1);
        card.dataset.inlineRevId = it.id;
        card.style.setProperty('--rev-c', safeHexColor(it.color) || '#3B82F6');
        card.style.top = '0px';
        card.addEventListener('mousedown', stop);
        card.addEventListener('click', stop);

        const head = document.createElement('div');
        head.className = 'code-rev-head';
        const meta = document.createElement('div');
        meta.className = 'code-rev-meta';
        const lnTag = document.createElement('span');
        lnTag.className = 'code-rev-ln';
        lnTag.textContent = `L${trueLineOf(it.line || 1)}`;
        const dot = document.createElement('span');
        dot.className = 'rev-dot';
        const auth = document.createElement('span');
        auth.className = 'rev-author';
        auth.textContent = it.author || '';
        meta.append(lnTag, dot, auth);

        const minBtn = document.createElement('button');
        minBtn.type = 'button';
        minBtn.className = 'code-rev-min';
        minBtn.textContent = isMin ? '▸' : '−';
        minBtn.title = isMin ? T('Afficher', 'Expand') : T('Réduire', 'Minimize');
        minBtn.onclick = (e) => {
          e.stopPropagation();
          if (minimizedInlineIds.has(it.id)) {
            minimizedInlineIds.delete(it.id);
            card.classList.remove('minimized');
            minBtn.textContent = '−';
            minBtn.title = T('Réduire', 'Minimize');
          } else {
            minimizedInlineIds.add(it.id);
            card.classList.add('minimized');
            minBtn.textContent = '▸';
            minBtn.title = T('Afficher', 'Expand');
          }
          positionInlineReviewCards();
        };
        head.append(meta, minBtn);
        card.appendChild(head);

        const bodyWrap = document.createElement('div');
        bodyWrap.className = 'code-rev-body';
        if (it.comment) {
          const body = document.createElement('div');
          body.className = 'rev-cmt-body';
          body.textContent = it.comment;
          bodyWrap.appendChild(body);
        }
        if (it.hasReplacement) {
          const diff = document.createElement('div');
          diff.className = 'rev-diff notranslate';
          diff.setAttribute('translate', 'no');
          const delRow = document.createElement('div');
          delRow.className = 'rev-diff-row rev-diff-del';
          delRow.textContent = `- ${it.oldLine || ''}`;
          const addRow = document.createElement('div');
          addRow.className = 'rev-diff-row rev-diff-add';
          addRow.textContent = `+ ${it.newLine || ''}`;
          diff.append(delRow, addRow);
          bodyWrap.appendChild(diff);
        }
        if (writable) {
          const acts = document.createElement('div');
          acts.className = 'rev-card-acts';
          const ok = document.createElement('button');
          ok.type = 'button'; ok.className = 'rev-btn-sm ok';
          ok.textContent = T('✓ Accepter', '✓ Accept');
          ok.onclick = (e) => {
            e.stopPropagation();
            decideItem(it, 'accepted', false);
            toast(it.hasReplacement ? T(`✓ Ligne ${trueLineOf(it.line)} remplacée`, `✓ Line ${trueLineOf(it.line)} replaced`) : T('✓ Commentaire accepté', '✓ Comment accepted'));
          };
          const no = document.createElement('button');
          no.type = 'button'; no.className = 'rev-btn-sm no';
          no.textContent = T('✕ Refuser', '✕ Reject');
          no.onclick = (e) => {
            e.stopPropagation();
            decideItem(it, 'rejected', false);
            toast(T('Suggestion refusée', 'Suggestion rejected'));
          };
          acts.append(ok, no);
          bodyWrap.appendChild(acts);
        }
        card.appendChild(bodyWrap);
        inlineLayer.appendChild(card);
      }
      requestAnimationFrame(positionInlineReviewCards);
    }

    function renderReviewUi() {
      modeBtn.classList.toggle('reviewing', reviewOpen);
      const ico = $('mode-ico');
      if (ico) ico.innerHTML = reviewOpen ? REV : PEN;
      modeBtn.title = reviewOpen ? T('Mode révision actif', 'Reviewing mode active') : T('Mode édition', 'Editing mode');
      menu.querySelectorAll('.mode-opt').forEach((o) => o.classList.toggle('active', (o.dataset.mode === 'review') === reviewOpen));

      const curFile = state.activeFile || '';
      const allPending = revStore.items.filter((x) => !x.status || x.status === 'pending');
      const curPending = allPending.filter((x) => x.file === curFile);

      if (badge) { badge.style.display = allPending.length ? 'inline-block' : 'none'; badge.textContent = String(allPending.length); }

      if (compLineBtn) compLineBtn.textContent = `${T('Ligne', 'Line')} ${trueLineOf(composerLine)}`;
      if (compComment) compComment.placeholder = T('Commentaire...', 'Comment...');
      if (compRepLbl) compRepLbl.textContent = T('Nouvelle ligne proposée :', 'Proposed replacement line:');
      if (compReplace) compReplace.placeholder = T('Modifier la ligne ici pour proposer un remplacement...', 'Edit line here to propose a replacement...');
      if (compAddBtn) compAddBtn.textContent = T('+ Ajouter', '+ Add');

      const showBatch = curPending.length > 0;
      if (batchBar) batchBar.classList.toggle('open', showBatch);
      if (showBatch) {
        if (batchOkBtn) batchOkBtn.textContent = T('✓ Tout accepter', '✓ Accept all');
        if (batchNoBtn) batchNoBtn.textContent = T('✕ Tout refuser', '✕ Reject all');
      }

      cardsBox.innerHTML = '';
      const list = allPending
        .slice()
        .sort((a, b) => {
          const aCur = a.file === curFile ? 0 : 1;
          const bCur = b.file === curFile ? 0 : 1;
          if (aCur !== bCur) return aCur - bCur;
          return (a.line || 0) - (b.line || 0) || (a.ts || 0) - (b.ts || 0);
        });

      if (!list.length) {
        const empty = document.createElement('div');
        empty.style.cssText = 'font-size:11.5px;color:var(--text-3);padding:14px 6px;text-align:center;line-height:1.5;';
        empty.textContent = T('Cliquez sur une ligne (ou sur + dans la marge) pour écrire un commentaire ou proposer une nouvelle ligne.', 'Click any line (or + in the gutter) to add a comment or propose a replacement line.');
        cardsBox.appendChild(empty);
        renderInlineReviewCards();
        return;
      }

      for (const it of list) {
        const card = document.createElement('div');
        card.className = 'rev-card';
        card.dataset.revCardLine = String(it.line || 1);
        card.style.setProperty('--rev-c', safeHexColor(it.color) || '#3B82F6');

        const top = document.createElement('div');
        top.className = 'rev-card-top';
        const lnBtn = document.createElement('button');
        lnBtn.type = 'button';
        lnBtn.className = 'rev-line-btn';
        lnBtn.textContent = `${T('Ligne', 'Line')} ${it.file === curFile ? trueLineOf(it.line || 1) : (it.line || 1)}`;
        lnBtn.title = `${it.file || 'main.tex'} — ${T('Aller à la ligne', 'Jump to line')} ${it.line || 1}`;
        lnBtn.onclick = () => { jumpToLine(it.file, it.line); loadComposerForLine(it.line, false); };

        const who = document.createElement('div');
        who.className = 'rev-card-who';
        const dot = document.createElement('span'); dot.className = 'rev-dot';
        const auth = document.createElement('span'); auth.className = 'rev-author'; auth.textContent = it.author || '';
        const tm = document.createElement('span'); tm.className = 'rev-time'; tm.textContent = fmtTime(it.ts);
        who.append(dot, auth, tm);
        top.append(lnBtn, who);
        card.appendChild(top);

        if (it.file && it.file !== curFile) {
          const fl = document.createElement('div');
          fl.style.cssText = 'font-family:var(--font-mono);font-size:10.5px;color:var(--text-3);';
          fl.textContent = it.file;
          card.appendChild(fl);
        }

        if (it.comment) {
          const body = document.createElement('div');
          body.className = 'rev-cmt-body';
          body.textContent = it.comment;
          card.appendChild(body);
        }

        if (it.hasReplacement) {
          const diff = document.createElement('div');
          diff.className = 'rev-diff notranslate';
          diff.setAttribute('translate', 'no');
          const delRow = document.createElement('div');
          delRow.className = 'rev-diff-row rev-diff-del';
          delRow.textContent = `- ${it.oldLine || ''}`;
          const addRow = document.createElement('div');
          addRow.className = 'rev-diff-row rev-diff-add';
          addRow.textContent = `+ ${it.newLine || ''}`;
          diff.append(delRow, addRow);
          card.appendChild(diff);
        }

        const acts = document.createElement('div');
        acts.className = 'rev-card-acts';
        const ok = document.createElement('button');
        ok.type = 'button'; ok.className = 'rev-btn-sm ok';
        ok.textContent = T('✓ Accepter', '✓ Accept');
        ok.onclick = () => {
          decideItem(it, 'accepted', false);
          toast(it.hasReplacement ? T(`✓ Ligne ${it.line} remplacée`, `✓ Line ${it.line} replaced`) : T('✓ Commentaire accepté', '✓ Comment accepted'));
        };
        const no = document.createElement('button');
        no.type = 'button'; no.className = 'rev-btn-sm no';
        no.textContent = T('✕ Refuser', '✕ Reject');
        no.onclick = () => {
          decideItem(it, 'rejected', false);
          toast(T('Suggestion refusée', 'Suggestion rejected'));
        };
        acts.append(ok, no);
        card.appendChild(acts);
        cardsBox.appendChild(card);
      }
      renderInlineReviewCards();
    }

    function submitComposer() {
      const comment = (compComment ? compComment.value : '').trim();
      const proposed = (compReplace ? compReplace.value : '').replace(/\r\n/g, '\n');
      const hasReplacement = proposed !== composerOrigLine;
      if (!comment && !hasReplacement) {
        toast(T('Écrivez un commentaire ou modifiez la ligne proposée.', 'Write a comment or edit the proposed replacement line.'), 3000);
        if (compComment) compComment.focus();
        return;
      }
      const me = myLogin();
      const item = {
        id: uid(),
        file: state.activeFile || 'main.tex',
        line: composerLine,
        oldLine: composerOrigLine,
        newLine: hasReplacement ? proposed : '',
        hasReplacement,
        comment,
        author: me,
        color: authorColor(me),
        ts: Date.now(),
        status: 'pending',
      };
      revStore.items.push(item);
      if (revStore.items.length > 200) revStore.items.shift();
      saveStore();
      broadcastReview({ action: 'item_upsert', item });
      if (compComment) compComment.value = '';
      composerDirty = false;
      loadComposerForLine(composerLine, true);
      renderWebEditor();
      renderReviewUi();
      toast(T(`✓ Ajouté sur la ligne ${item.line}`, `✓ Added on line ${item.line}`), 2200);
    }

    // Wire mode dropdown & controls
    const closeMenu = () => { menu.classList.remove('open'); modeBtn.setAttribute('aria-expanded', 'false'); };
    modeBtn.onclick = (e) => {
      e.stopPropagation();
      const wasOpen = menu.classList.contains('open');
      closeAllStudioPopovers();
      if (wasOpen) return;
      const r = modeBtn.getBoundingClientRect();
      menu.classList.add('open');
      const mw = menu.offsetWidth || 270;
      menu.style.top = Math.round(r.bottom + 6) + 'px';
      menu.style.left = Math.max(8, Math.min(window.innerWidth - mw - 8, r.right - mw)) + 'px';
      modeBtn.setAttribute('aria-expanded', 'true');
    };
    menu.querySelectorAll('.mode-opt').forEach((o) => {
      o.onclick = () => {
        const wantReview = o.dataset.mode === 'review';
        closeMenu();
        setReviewOpen(wantReview);
      };
    });
    if (closeBtn) closeBtn.onclick = () => setReviewOpen(false);
    if (compLineBtn) compLineBtn.onclick = () => jumpToLine(state.activeFile, composerLine);
    if (compResetBtn) compResetBtn.onclick = () => {
      if (compReplace) {
        compReplace.value = composerOrigLine;
        compReplace.classList.remove('modified');
        autoSizeRevTextarea(compReplace);
      }
      composerDirty = Boolean(compComment && compComment.value.trim());
    };
    if (compComment) {
      compComment.oninput = () => {
        autoSizeRevTextarea(compComment);
        composerDirty = Boolean(compComment.value.trim() || (compReplace && compReplace.value !== composerOrigLine));
      };
      compComment.onkeydown = (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); submitComposer(); } };
    }
    if (compReplace) {
      compReplace.oninput = () => {
        autoSizeRevTextarea(compReplace);
        const mod = compReplace.value !== composerOrigLine;
        compReplace.classList.toggle('modified', mod);
        composerDirty = Boolean(mod || (compComment && compComment.value.trim()));
      };
      compReplace.onkeydown = (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); submitComposer(); } };
    }
    if (typeof ResizeObserver !== 'undefined' && compBox) {
      new ResizeObserver(() => {
        if (reviewOpen) { autoSizeRevTextarea(compComment); autoSizeRevTextarea(compReplace); }
      }).observe(compBox);
    }
    if (compAddBtn) compAddBtn.onclick = submitComposer;
    const runBatch = (decision) => {
      const curFile = state.activeFile || '';
      const targets = revStore.items
        .filter((x) => x.status === 'pending' && x.file === curFile)
        .sort((a, b) => (b.line || 0) - (a.line || 0));
      if (!targets.length) return;
      for (const it of targets) decideItem(it, decision, false);
      toast(decision === 'accepted'
        ? T(`✓ ${targets.length} remarque(s) acceptée(s)`, `✓ ${targets.length} review(s) accepted`)
        : T(`${targets.length} remarque(s) refusée(s)`, `${targets.length} review(s) rejected`));
    };
    if (batchOkBtn) batchOkBtn.onclick = () => runBatch('accepted');
    if (batchNoBtn) batchNoBtn.onclick = () => runBatch('rejected');

    // Sync composer line automatically when clicking/moving cursor inside the code editor
    const syncCursorToComposer = () => {
      if (!reviewOpen) return;
      const pos = ed.selectionStart || 0;
      const ln = (ed.value || '').slice(0, pos).split('\n').length;
      loadComposerForLine(ln, false);
    };
    ed.addEventListener('click', syncCursorToComposer);
    ed.addEventListener('keyup', (e) => {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'PageUp' || e.key === 'PageDown') syncCursorToComposer();
    });

    document.addEventListener('click', (e) => { if (!e.target.closest('#mode-menu') && !e.target.closest('#btn-suggest-mode')) closeMenu(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });

    // Lifecycle & Realtime E2EE hooks
    window.lncOnReviewProjectOpen = () => {
      loadStore();
      setReviewOpen(false);
      setTimeout(() => broadcastReview({ action: 'request_snapshot' }), 900);
    };
    window.lncOnReviewFileSwitch = () => {
      loadComposerForLine(1, true);
      renderReviewUi();
    };
    window.lncOnReviewRemote = (msg, peerLogin) => {
      if (!msg || typeof msg !== 'object') return;
      const MAX_REV_ITEMS = 200;
      const sanitizeRemoteRevItem = (raw, forcedAuthor) => {
        if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id.trim()) return null;
        const authName = forcedAuthor || (typeof raw.author === 'string' && raw.author.trim() ? raw.author.trim().slice(0, 64) : `@${peerLogin}`);
        return {
          id: raw.id.trim().slice(0, 80),
          file: String(raw.file || 'main.tex').slice(0, 200),
          line: Math.max(1, Math.min(200000, Number(raw.line) || 1)),
          oldLine: String(raw.oldLine || '').slice(0, 4000),
          newLine: String(raw.newLine || '').slice(0, 4000),
          hasReplacement: Boolean(raw.hasReplacement),
          comment: String(raw.comment || '').slice(0, 4000),
          author: authName,
          color: forcedAuthor ? authorColor(forcedAuthor) : (safeHexColor(raw.color) || authorColor(authName)),
          ts: Number.isFinite(Number(raw.ts)) ? Number(raw.ts) : Date.now(),
          status: 'pending',
        };
      };
      if (msg.action === 'item_upsert' && msg.item && msg.item.id) {
        const it = sanitizeRemoteRevItem(msg.item, `@${peerLogin}`);
        if (!it) return;
        const idx = revStore.items.findIndex((x) => x.id === it.id);
        if (idx >= 0) revStore.items[idx] = it;
        else if (revStore.items.length < MAX_REV_ITEMS) revStore.items.push(it);
        saveStore(); renderWebEditor(); renderReviewUi();
      } else if (msg.action === 'item_decide' && msg.id) {
        minimizedInlineIds.delete(msg.id);
        revStore.items = revStore.items.filter((x) => x.id !== msg.id);
        saveStore(); renderWebEditor(); renderReviewUi();
      } else if (msg.action === 'item_delete' && msg.id) {
        minimizedInlineIds.delete(msg.id);
        revStore.items = revStore.items.filter((x) => x.id !== msg.id);
        saveStore(); renderWebEditor(); renderReviewUi();
      } else if (msg.action === 'request_snapshot') {
        if (revStore.items.length) broadcastReview({ action: 'snapshot', items: revStore.items.slice(0, MAX_REV_ITEMS) });
      } else if (msg.action === 'snapshot' && Array.isArray(msg.items)) {
        for (const rawIt of msg.items.slice(0, MAX_REV_ITEMS)) {
          if (revStore.items.length >= MAX_REV_ITEMS) break;
          if (!rawIt || (rawIt.status && rawIt.status !== 'pending')) continue;
          const it = sanitizeRemoteRevItem(rawIt, '');
          if (it && !revStore.items.some((x) => x.id === it.id)) revStore.items.push(it);
        }
        saveStore(); renderWebEditor(); renderReviewUi();
      }
    };
    window.refreshSuggestUi = renderReviewUi;
    renderReviewUi();
  })();

  // --- Overleaf Math Preview (Self-Hosted MathJax 3 SVG, Hover + Cursor, Custom Macros) ---
  (() => {
    const MATH_ENVS = new Set(['equation','equation*','align','align*','alignat','alignat*','flalign','flalign*','gather','gather*','multline','multline*','eqnarray','eqnarray*','split','math','displaymath']);
    const VERB_ENVS = new Set(['verbatim','verbatim*','lstlisting','minted','comment','Verbatim']);
    const getMathI18n = () => (document.documentElement.lang === 'en'
      ? { label: 'Math preview', on: 'enabled', off: 'disabled', tooLong: 'Math too long to preview', err: 'Math syntax error', loading: 'Rendering equation…' }
      : { label: 'Aperçu math', on: 'activé', off: 'désactivé', tooLong: 'Formule trop longue pour l’aperçu', err: 'Erreur de syntaxe LaTeX', loading: 'Rendu de l’équation…' });
    const I18N = new Proxy({}, { get: (_, k) => getMathI18n()[k] });

    const tip = $('math-preview-tip');
    const togBtn = $('btn-math-preview-toggle');
    const ed = $('code-editor');
    let enabled = (() => { try { return localStorage.getItem('latexnc_math_preview') !== '0'; } catch (_) { return true; } })();
    let mjPromise = null;
    let renderSeq = 0;
    let hoverTimer = null;
    let hideTimer = null;
    let pointerInTip = false;
    let activeKey = '';
    const svgCache = new Map();
    let cachedMacros = { hash: '0', macros: {}, preambleSig: '' };

    function syncToggleUi() {
      if (!togBtn) return;
      togBtn.classList.toggle('on', enabled);
      togBtn.title = `${I18N.label} : ${enabled ? I18N.on : I18N.off}`;
    }
    syncToggleUi();
    if (togBtn) {
      togBtn.onclick = () => {
        enabled = !enabled;
        try { localStorage.setItem('latexnc_math_preview', enabled ? '1' : '0'); } catch (_) {}
        syncToggleUi();
        if (!enabled) hideMathTip();
      };
    }

    function isEsc(s, i) { let b = 0; for (let k = i - 1; k >= 0 && s[k] === '\\'; k--) b++; return (b % 2) === 1; }
    function readGrp(s, i) {
      if (s[i] !== '{') return null;
      let d = 0;
      for (let k = i; k < s.length; k++) {
        if (s[k] === '\\') { k++; continue; }
        if (s[k] === '{') d++;
        else if (s[k] === '}') { d--; if (d === 0) return { content: s.slice(i + 1, k), end: k + 1 }; }
      }
      return null;
    }

    function scanMathRanges(src) {
      const ranges = [];
      const len = src.length;
      let i = 0;
      while (i < len) {
        const c = src[i];
        if (c === '%' && !isEsc(src, i)) { const nl = src.indexOf('\n', i); i = nl < 0 ? len : nl + 1; continue; }
        if (c === '\\') {
          if (i + 1 < len && (src[i + 1] === '$' || src[i + 1] === '%' || src[i + 1] === '\\')) { i += 2; continue; }
          if (src.startsWith('\\verb', i) && i + 5 < len && !/[a-zA-Z]/.test(src[i + 5])) {
            let p = i + 5; if (src[p] === '*') p++;
            if (p < len && src[p] !== '\n') { const e = src.indexOf(src[p], p + 1); i = e < 0 ? len : e + 1; continue; }
          }
          if (src[i + 1] === '(' || src[i + 1] === '[') {
            const disp = src[i + 1] === '[';
            const closeCh = disp ? ']' : ')';
            let p = i + 2, end = -1;
            while (p < len) {
              if (src[p] === '%' && !isEsc(src, p)) { const nl = src.indexOf('\n', p); p = nl < 0 ? len : nl + 1; continue; }
              if (src[p] === '\\' && src[p + 1] === closeCh && !isEsc(src, p)) { end = p + 2; break; }
              p++;
            }
            if (end !== -1) { ranges.push({ from: i, to: end, display: disp, envName: null, content: src.slice(i + 2, end - 2) }); i = end; continue; }
            i += 2; continue;
          }
          if (src.startsWith('\\begin{', i)) {
            const g = readGrp(src, i + 6);
            if (g) {
              const env = g.content.trim();
              if (VERB_ENVS.has(env)) { const ei = src.indexOf(`\\end{${env}}`, g.end); i = ei < 0 ? len : ei + env.length + 6; continue; }
              if (MATH_ENVS.has(env)) {
                let p = g.end, d = 1, end = -1;
                while (p < len) {
                  if (src[p] === '%' && !isEsc(src, p)) { const nl = src.indexOf('\n', p); p = nl < 0 ? len : nl + 1; continue; }
                  if (src.startsWith('\\begin{', p) && !isEsc(src, p)) { const ig = readGrp(src, p + 6); if (ig && ig.content.trim() === env) { d++; p = ig.end; continue; } }
                  if (src.startsWith('\\end{', p) && !isEsc(src, p)) { const ig = readGrp(src, p + 4); if (ig && ig.content.trim() === env) { d--; p = ig.end; if (d === 0) { end = p; break; } continue; } }
                  p++;
                }
                if (end !== -1) { ranges.push({ from: i, to: end, display: env !== 'math', envName: env, content: src.slice(i, end) }); i = end; continue; }
                i = g.end; continue;
              }
            }
          }
          i++; continue;
        }
        if (c === '$' && !isEsc(src, i)) {
          if (src[i + 1] === '$') {
            let p = i + 2, end = -1;
            while (p < len) {
              if (src[p] === '%' && !isEsc(src, p)) { const nl = src.indexOf('\n', p); p = nl < 0 ? len : nl + 1; continue; }
              if (src[p] === '$' && src[p + 1] === '$' && !isEsc(src, p)) { end = p + 2; break; }
              p++;
            }
            if (end > i + 4) { ranges.push({ from: i, to: end, display: true, envName: null, content: src.slice(i + 2, end - 2) }); i = end; continue; }
            i += 2; continue;
          } else {
            let p = i + 1, end = -1;
            while (p < len) {
              if (src[p] === '%' && !isEsc(src, p)) { const nl = src.indexOf('\n', p); p = nl < 0 ? len : nl + 1; continue; }
              if (src[p] === '\n' && src[p + 1] === '\n') break;
              if (src[p] === '$' && !isEsc(src, p)) { if (src[p + 1] === '$') break; end = p + 1; break; }
              p++;
            }
            if (end > i + 2) { ranges.push({ from: i, to: end, display: false, envName: null, content: src.slice(i + 1, end - 1) }); i = end; continue; }
          }
        }
        i++;
      }
      return ranges;
    }

    function extractMacrosCached() {
      const parts = [ed.value || ''];
      for (const [p, c] of state.fileCache.entries()) {
        if (p !== state.activeFile && /\.(?:tex|sty|cls)$/i.test(p) && c && c.text) parts.push(c.text.slice(0, 12000));
      }
      const sig = parts.map((s) => s.slice(0, 4000)).join('\0');
      if (sig === cachedMacros.preambleSig) return cachedMacros;
      const clean = parts.join('\n').replace(/\r\n/g, '\n').split('\n').map((l) => {
        for (let j = 0; j < l.length; j++) if (l[j] === '%' && !isEsc(l, j)) return l.slice(0, j);
        return l;
      }).join('\n');
      const macros = {};
      const cmdRe = /\\(?:new|renew|provide)command\*?\s*(?:\{\\([a-zA-Z@]+)\}|\\([a-zA-Z@]+))\s*(?:\[(\d+)\])?(?:\[([^\]]*)\])?\s*\{/g;
      let m;
      while ((m = cmdRe.exec(clean)) !== null) {
        const nm = m[1] || m[2], argc = m[3] ? parseInt(m[3], 10) : 0, opt = m[4];
        const b = readGrp(clean, m.index + m[0].length - 1);
        if (nm && b) macros[nm] = opt !== undefined ? [b.content, argc, opt] : argc > 0 ? [b.content, argc] : b.content;
      }
      const opRe = /\\DeclareMathOperator(\*?)\s*(?:\{\\([a-zA-Z@]+)\}|\\([a-zA-Z@]+))\s*\{/g;
      while ((m = opRe.exec(clean)) !== null) {
        const nm = m[2] || m[3], b = readGrp(clean, m.index + m[0].length - 1);
        if (nm && b) macros[nm] = m[1] === '*' ? `\\operatorname*{${b.content}}` : `\\operatorname{${b.content}}`;
      }
      const defRe = /\\def\\([a-zA-Z@]+)((?:#\d)*)\s*\{/g;
      while ((m = defRe.exec(clean)) !== null) {
        const argc = (m[2].match(/#\d/g) || []).length, b = readGrp(clean, m.index + m[0].length - 1);
        if (b) macros[m[1]] = argc > 0 ? [b.content, argc] : b.content;
      }
      const s = JSON.stringify(macros);
      let h = 2166136261;
      for (let k = 0; k < s.length; k++) { h ^= s.charCodeAt(k); h = Math.imul(h, 16777619); }
      cachedMacros = { hash: (h >>> 0).toString(36), macros, preambleSig: sig };
      return cachedMacros;
    }

    function loadSelfHostedMathJax() {
      if (window.MathJax && window.MathJax.tex2svgPromise) return Promise.resolve(window.MathJax);
      if (mjPromise) return mjPromise;
      window.MathJax = {
        tex: {
          packages: ['base','ams','boldsymbol','cancel','color','newcommand','physics','braket','mathtools','noundefined','noerrors'],
          formatError: (_jax, err) => { throw err; },
        },
        options: { enableMenu: false },
        svg: { fontCache: 'none' },
        startup: { typeset: false },
      };
      mjPromise = new Promise((resolve, reject) => {
        const sc = document.createElement('script');
        sc.src = './vendor/tex-svg-full.js';
        sc.async = true;
        sc.onload = () => {
          const ready = window.MathJax && window.MathJax.startup && window.MathJax.startup.promise;
          if (ready) ready.then(() => resolve(window.MathJax)).catch(reject);
          else resolve(window.MathJax);
        };
        sc.onerror = () => { mjPromise = null; reject(new Error('MathJax bundle indisponible')); };
        document.head.appendChild(sc);
      });
      return mjPromise;
    }

    // Shared MathJax SVG renderer for Visual Editor (dependency-filtered macros + safe fallback without macros!)
    const NON_MATH_MACRO_RE = /\\(?:includegraphics|vspace|hspace|setlength|definecolor|pagestyle|usetheme|setbeamertemplate|title|author|date|section|chapter|subsection|usepackage|documentclass|input|include|bibliography|href|url|caption|label|begin\{(?:figure|table|frame|tikzpicture|document|center|minipage)\})/;
    function buildSafeMacroPrefix(tex, macros) {
      if (!macros || !tex) return '';
      const needed = new Set();
      const scanRefs = (str) => {
        const matches = str.match(/\\([a-zA-Z]+)/g) || [];
        const newly = [];
        for (const m of matches) {
          const name = m.slice(1);
          if (Object.prototype.hasOwnProperty.call(macros, name) && !needed.has(name)) {
            const val = macros[name];
            const body = typeof val === 'string' ? val : (Array.isArray(val) ? String(val[0] || '') : '');
            if (!body || NON_MATH_MACRO_RE.test(body) || name.includes('@')) continue;
            needed.add(name);
            newly.push(body);
          }
        }
        return newly;
      };
      let frontier = scanRefs(tex);
      for (let hop = 0; hop < 3 && frontier.length; hop++) {
        const next = [];
        for (const b of frontier) next.push(...scanRefs(b));
        frontier = next;
      }
      let out = '';
      for (const k of needed) {
        const v = macros[k];
        if (typeof v === 'string') out += `\\providecommand{\\${k}}{${v}}`;
        else if (Array.isArray(v)) {
          if (v.length === 3) out += `\\providecommand{\\${k}}[${v[1]}][${v[2]}]{${v[0]}}`;
          else out += `\\providecommand{\\${k}}[${v[1]}]{${v[0]}}`;
        }
      }
      return out;
    }

    // Strict allowlist SVG sanitizer for MathJax output (blocks <script>, <foreignObject>, <animate>, <set>, <style>, <a>, <image>, on*, external href, CSS url())
    const ALLOWED_MATH_SVG_TAGS = new Set([
      'svg', 'g', 'path', 'rect', 'line', 'circle', 'ellipse', 'polygon', 'polyline',
      'defs', 'use', 'text', 'tspan', 'clippath', 'mask', 'symbol', 'title', 'desc',
    ]);
    function sanitizeMathSvg(svgEl) {
      if (!svgEl || !svgEl.cloneNode) return '';
      const clone = svgEl.cloneNode(true);
      if (String(clone.tagName || '').toLowerCase() !== 'svg') return '';
      const allNodes = Array.from(clone.querySelectorAll('*'));
      for (const el of allNodes) {
        const tag = String(el.tagName || '').toLowerCase();
        if (!ALLOWED_MATH_SVG_TAGS.has(tag)) {
          el.remove();
        }
      }
      const walk = [clone, ...clone.querySelectorAll('*')];
      for (const el of walk) {
        const tag = String(el.tagName || '').toLowerCase();
        for (const attr of Array.from(el.attributes || [])) {
          const name = attr.name.toLowerCase();
          const val = String(attr.value || '').trim();
          if (name.startsWith('on') || name === 'src' || name === 'srcdoc' || name === 'formaction' || name === 'action') {
            el.removeAttribute(attr.name);
          } else if (name === 'href' || name === 'xlink:href') {
            if (tag !== 'use' || !/^#[A-Za-z0-9_.:-]+$/.test(val)) {
              el.removeAttribute(attr.name);
            }
          } else if (name === 'style') {
            if (/url\s*\(|expression\s*\(|@import|javascript:|data:/i.test(val)) {
              el.removeAttribute(attr.name);
            }
          }
        }
      }
      return clone.outerHTML;
    }

    function normalizeMathTexForCache(rawTex) {
      let tex = String(rawTex || '').replace(/\r\n/g, '\n').split('\n').map((l) => {
        for (let j = 0; j < l.length; j++) if (l[j] === '%' && !isEsc(l, j)) return l.slice(0, j);
        return l;
      }).join('\n')
        .replace(/\\label\s*\{[^{}]*\}/g, '')
        .replace(/\\(?:nonumber|notag)\b/g, '')
        .trim();
      if (/^\\begin\{(equation|displaymath|math)\*?\}/.test(tex)) {
        tex = tex.replace(/^\\begin\{(?:equation|displaymath|math)\*?\}/, '').replace(/\\end\{(?:equation|displaymath|math)\*?\}\s*$/, '').trim();
      }
      return tex;
    }

    window.lncGetCachedMathSvg = (rawTex, display = false) => {
      const tex = normalizeMathTexForCache(rawTex);
      if (!tex) return '';
      const { hash } = extractMacrosCached();
      const cacheKey = `vis|${tex}|${hash}|${display ? 1 : 0}`;
      return svgCache.get(cacheKey) || '';
    };

    window.lncRenderMathSvg = async (rawTex, display = false) => {
      const tex = normalizeMathTexForCache(rawTex);
      if (!tex) return '';
      const { macros, hash } = extractMacrosCached();
      const cacheKey = `vis|${tex}|${hash}|${display ? 1 : 0}`;
      if (svgCache.has(cacheKey)) return svgCache.get(cacheKey);
      const MJ = await loadSelfHostedMathJax();
      const macroPrefix = buildSafeMacroPrefix(tex, macros);
      const tryRender = async (input) => {
        const node = await MJ.tex2svgPromise(input, { display: Boolean(display) });
        const hasErr = Boolean(node.querySelector && node.querySelector('[data-mml-node="merror"]'));
        const svgEl = node.querySelector && node.querySelector('svg');
        return { hasErr, svgHtml: svgEl ? sanitizeMathSvg(svgEl) : '' };
      };
      let res = null;
      if (macroPrefix) {
        try {
          res = await tryRender(`${macroPrefix}${tex}`);
          if (res.hasErr) res = null;
        } catch (_) { res = null; }
      }
      if (!res) {
        try { res = await tryRender(tex); } catch (_) { res = { hasErr: true, svgHtml: '' }; }
      }
      const html = (!res.hasErr && res.svgHtml)
        ? res.svgHtml
        : `<span class="math-err">${esc(tex)}</span>`;
      if (svgCache.size > 320) svgCache.delete(svgCache.keys().next().value);
      svgCache.set(cacheKey, html);
      return html;
    };

    function hideMathTip() {
      clearTimeout(hoverTimer); clearTimeout(hideTimer);
      tip.classList.remove('open');
      activeKey = '';
    }

    function positionMathTip(lineIndex, colIndex) {
      const stageRect = $('code-stage').getBoundingClientRect();
      const lineH = parseFloat(getComputedStyle(ed).lineHeight) || (codeFontSize * 1.52);
      const charW = measureMonoCharWidth();
      const hlKid = $('code-highlight') && $('code-highlight').children[lineIndex];
      const anchorX = stageRect.left + 10 + Math.max(0, colIndex) * charW;
      const lineTop = stageRect.top + (hlKid ? hlKid.offsetTop : 8 + lineIndex * lineH);
      const lineBot = lineTop + lineH;
      tip.style.visibility = 'hidden';
      tip.classList.add('open');
      const tw = tip.offsetWidth || 260, th = tip.offsetHeight || 60;
      let top = lineBot + 8;
      if (top + th > window.innerHeight - 12 && lineTop - th - 8 > 8) top = lineTop - th - 8;
      top = Math.max(8, Math.min(window.innerHeight - th - 8, top));
      const left = Math.max(12, Math.min(window.innerWidth - tw - 12, anchorX));
      tip.style.left = `${Math.round(left)}px`;
      tip.style.top = `${Math.round(top)}px`;
      tip.style.visibility = 'visible';
    }

    async function showMathForRange(range) {
      if (!enabled || !state.activeFile || !state.activeFile.toLowerCase().endsWith('.tex')) { hideMathTip(); return; }
      if (!range) { hideMathTip(); return; }
      const src = ed.value;
      const pre = src.slice(0, range.to).split('\n');
      const endLineIdx = pre.length - 1;
      const startCol = src.slice(0, range.from).split('\n').pop().length;

      if (range.content.length > 5000) {
        tip.innerHTML = `<span class="math-err">${esc(I18N.tooLong)}</span>`;
        positionMathTip(endLineIdx, startCol);
        return;
      }
      let tex = range.content.replace(/\r\n/g, '\n').split('\n').map((l) => {
        for (let j = 0; j < l.length; j++) if (l[j] === '%' && !isEsc(l, j)) return l.slice(0, j);
        return l;
      }).join('\n').replace(/\\label\s*\{[^{}]*\}/g, '');
      if (range.envName === 'math') tex = tex.replace(/^\\begin\{math\}/, '').replace(/\\end\{math\}$/, '');
      if (range.envName === 'displaymath') tex = tex.replace(/^\\begin\{displaymath\}/, '').replace(/\\end\{displaymath\}$/, '');
      tex = tex.trim();
      if (!tex) { hideMathTip(); return; }

      const { macros, hash } = extractMacrosCached();
      const themeKey = $('code-shell').className;
      const cacheKey = `${tex}|${hash}|${range.display ? 1 : 0}|${themeKey}`;
      if (activeKey === cacheKey && tip.classList.contains('open')) {
        positionMathTip(endLineIdx, startCol);
        return;
      }
      activeKey = cacheKey;
      tip.setAttribute('aria-label', tex);

      if (svgCache.has(cacheKey)) {
        tip.innerHTML = svgCache.get(cacheKey);
        positionMathTip(endLineIdx, startCol);
        return;
      }

      const seq = ++renderSeq;
      if (!tip.classList.contains('open')) {
        tip.innerHTML = `<span class="math-loading">${esc(I18N.loading)}</span>`;
        positionMathTip(endLineIdx, startCol);
      }

      try {
        const MJ = await loadSelfHostedMathJax();
        if (seq !== renderSeq) return;
        // Inject custom macros preamble safely via \def-compatible MathJax macros or inline prefix
        let macroPrefix = '';
        for (const [k, v] of Object.entries(macros)) {
          if (typeof v === 'string') macroPrefix += `\\providecommand{\\${k}}{${v}}`;
          else if (Array.isArray(v)) {
            if (v.length === 3) macroPrefix += `\\providecommand{\\${k}}[${v[1]}][${v[2]}]{${v[0]}}`;
            else macroPrefix += `\\providecommand{\\${k}}[${v[1]}]{${v[0]}}`;
          }
        }
        const fullTex = macroPrefix ? `${macroPrefix}${tex}` : tex;
        const node = await MJ.tex2svgPromise(fullTex, { display: range.display });
        if (seq !== renderSeq) return;
        const hasErr = node.querySelector && node.querySelector('[data-mml-node="merror"]');
        const svgEl = node.querySelector && node.querySelector('svg');
        const html = hasErr
          ? `<span class="math-err">${esc(I18N.err)}: ${esc(hasErr.textContent || '')}</span>`
          : (svgEl ? sanitizeMathSvg(svgEl) : `<span class="math-err">${esc(tex)}</span>`);
        if (svgCache.size > 150) svgCache.delete(svgCache.keys().next().value);
        svgCache.set(cacheKey, html);
        tip.innerHTML = html;
        positionMathTip(endLineIdx, startCol);
      } catch (err) {
        if (seq !== renderSeq) return;
        tip.innerHTML = `<span class="math-err">${esc(I18N.err)} : ${esc(err && err.message ? err.message : '')}</span>`;
        positionMathTip(endLineIdx, startCol);
      }
    }

    function offsetFromMouse(ev) {
      const rect = ed.getBoundingClientRect();
      const charW = measureMonoCharWidth();
      const lineIdx = lineIndexFromClientY(ev.clientY);
      const colIdx = Math.floor((ev.clientX - rect.left - 10) / charW);
      const lines = ed.value.split('\n');
      if (lineIdx < 0 || lineIdx >= lines.length || colIdx < 0) return -1;
      let off = 0;
      for (let i = 0; i < lineIdx; i++) off += lines[i].length + 1;
      return off + Math.min(lines[lineIdx].length, colIdx);
    }

    // Hover-only math preview: hide immediately on click, typing, or keyboard navigation so editing stays unobstructed
    ed.addEventListener('input', hideMathTip);
    ed.addEventListener('mousedown', hideMathTip);
    ed.addEventListener('click', hideMathTip);
    ed.addEventListener('keydown', hideMathTip);
    ed.addEventListener('blur', () => { hideTimer = setTimeout(() => { if (!pointerInTip) hideMathTip(); }, 180); });
    if ($('code-shell')) $('code-shell').addEventListener('scroll', () => { if (tip.classList.contains('open')) hideMathTip(); }, { passive: true });
    ed.addEventListener('contextmenu', hideMathTip);
    ed.addEventListener('mousemove', (ev) => {
      if (!enabled || ev.buttons || isCodeZooming) { hideMathTip(); return; }
      clearTimeout(hoverTimer);
      clearTimeout(hideTimer);
      hoverTimer = setTimeout(() => {
        const off = offsetFromMouse(ev);
        if (off < 0) return;
        const hit = scanMathRanges(ed.value).find((r) => off >= r.from && off <= r.to);
        if (hit) showMathForRange(hit);
        else if (!pointerInTip && document.activeElement !== ed) hideMathTip();
      }, 300);
    }, { passive: true });
    ed.addEventListener('mouseleave', () => {
      clearTimeout(hoverTimer);
      hideTimer = setTimeout(() => { if (!pointerInTip && document.activeElement !== ed) hideMathTip(); }, 220);
    });
    tip.addEventListener('mouseenter', () => { pointerInTip = true; clearTimeout(hideTimer); });
    tip.addEventListener('mouseleave', () => {
      pointerInTip = false;
      hideTimer = setTimeout(() => { if (document.activeElement !== ed) hideMathTip(); }, 220);
    });
    window.addEventListener('resize', hideMathTip);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideMathTip(); });
  })();

  // --- Overleaf-style WYSIWYG Visual Editor (Recursive containers, Images + PDF figures, Full MathJax SVG, Title/ToC/Beamer/Theorems) ---
  (() => {
    const visShell = $('visual-editor');
    const visDoc = $('visual-doc');
    const codeShell = $('code-shell');
    const btnCode = $('btn-mode-code');
    const btnVis = $('btn-mode-visual');
    const ed = $('code-editor');
    const pop = $('vis-inline-pop');
    const popTitle = $('vis-pop-title');
    const popPrev = $('vis-pop-prev');
    const popInp = $('vis-pop-input');
    const popOk = $('btn-vis-pop-ok');
    const popCancel = $('btn-vis-pop-cancel');
    const popClose = $('btn-vis-pop-close');
    if (!visShell || !visDoc || !codeShell || !btnCode || !btnVis || !ed) return;

    let viewMode = 'code'; // 'code' | 'visual'
    let curBlocks = [];
    let allFlatBlocks = [];
    let activeBlockRef = null;
    let visualDirtyLock = false;
    let popCommitFn = null;
    let popIsMath = false;
    let popPrevTimer = null;
    let docMeta = { title: '', author: '', date: '', graphicsPaths: [] };

    const isEn = () => typeof window.getUiLang === 'function' && window.getUiLang() === 'en';
    const T = (fr, en) => (isEn() ? en : fr);
    const isTexFile = (p) => /\.(tex|ltx)$/i.test(String(p || ''));
    const canWrite = () => Boolean(state.activeRepo && state.activeRepo.canWrite);

    function closeInlinePop() {
      if (pop) pop.classList.remove('open');
      popCommitFn = null;
    }
    if (popCancel) popCancel.onclick = closeInlinePop;
    if (popClose) popClose.onclick = closeInlinePop;
    document.addEventListener('click', (e) => {
      if (pop && pop.classList.contains('open') && !e.target.closest('#vis-inline-pop') && !e.target.closest('.vis-inline-math') && !e.target.closest('.vis-inline-disp-math') && !e.target.closest('.vis-chip') && !e.target.closest('.vis-inline-img')) {
        closeInlinePop();
      }
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeInlinePop(); });

    async function renderPopMathPreview() {
      if (!popIsMath || !popPrev || !popInp) return;
      const val = popInp.value.trim();
      if (!val) { popPrev.innerHTML = ''; return; }
      try {
        if (typeof window.lncRenderMathSvg === 'function') {
          popPrev.innerHTML = await window.lncRenderMathSvg(val, false);
        }
      } catch (_) { popPrev.textContent = val; }
    }
    if (popInp) {
      popInp.oninput = () => {
        if (!popIsMath) return;
        clearTimeout(popPrevTimer);
        popPrevTimer = setTimeout(renderPopMathPreview, 120);
      };
      popInp.onkeydown = (e) => {
        if (e.key === 'Enter') { e.preventDefault(); if (popCommitFn) popCommitFn(popInp.value); closeInlinePop(); }
        else if (e.key === 'Escape') { e.preventDefault(); closeInlinePop(); }
      };
    }
    if (popOk) popOk.onclick = () => { if (popCommitFn && popInp) popCommitFn(popInp.value); closeInlinePop(); };

    function openInlinePop(anchorEl, { title, value, isMath = false, onApply }) {
      if (!pop || !popInp) return;
      popIsMath = isMath;
      popCommitFn = onApply;
      if (popTitle) popTitle.textContent = title || 'LaTeX';
      popInp.value = value || '';
      if (popPrev) {
        popPrev.style.display = isMath ? 'flex' : 'none';
        popPrev.innerHTML = '';
      }
      const r = anchorEl.getBoundingClientRect();
      pop.classList.add('open');
      const pw = pop.offsetWidth || 320;
      const ph = pop.offsetHeight || 130;
      const left = Math.max(10, Math.min(window.innerWidth - pw - 10, r.left));
      const top = r.bottom + ph + 10 < window.innerHeight ? r.bottom + 6 : Math.max(10, r.top - ph - 6);
      pop.style.left = `${Math.round(left)}px`;
      pop.style.top = `${Math.round(top)}px`;
      if (isMath) renderPopMathPreview();
      setTimeout(() => { popInp.focus(); popInp.select(); }, 20);
    }

    function readBraceArg(str, openIdx) {
      if (str[openIdx] !== '{') return null;
      let depth = 0;
      for (let k = openIdx; k < str.length; k++) {
        if (str[k] === '\\') { k++; continue; }
        if (str[k] === '{') depth++;
        else if (str[k] === '}') {
          depth--;
          if (depth === 0) return { content: str.slice(openIdx + 1, k), end: k + 1 };
        }
      }
      return null;
    }

    function readBracketArg(str, openIdx) {
      if (str[openIdx] !== '[') return null;
      let depth = 0;
      for (let k = openIdx; k < str.length; k++) {
        if (str[k] === '\\') { k++; continue; }
        if (str[k] === '[') depth++;
        else if (str[k] === ']') {
          depth--;
          if (depth === 0) return { content: str.slice(openIdx + 1, k), end: k + 1 };
        }
      }
      return null;
    }

    function extractPreambleMeta(fullTex) {
      const meta = { title: '', author: '', date: '', graphicsPaths: [] };
      const clean = String(fullTex || '').replace(/(^|[^\\])%[^\n]*/g, '$1');
      const readCmd = (name) => {
        const re = new RegExp(`\\\\${name}\\s*(?:\\[[^\\]]*\\])?\\s*\\{`);
        const m = re.exec(clean);
        if (!m) return '';
        const grp = readBraceArg(clean, m.index + m[0].length - 1);
        return grp ? grp.content.replace(/\\\\/g, ' · ').replace(/\s+/g, ' ').trim() : '';
      };
      meta.title = readCmd('title');
      meta.author = readCmd('author');
      meta.date = readCmd('date');
      const gpRe = /\\graphicspath\s*\{/g;
      let gm;
      while ((gm = gpRe.exec(clean)) !== null) {
        const outer = readBraceArg(clean, gm.index + gm[0].length - 1);
        if (outer) {
          let p = 0;
          while (p < outer.content.length) {
            if (outer.content[p] === '{') {
              const sub = readBraceArg(outer.content, p);
              if (sub) {
                const dir = sub.content.trim().replace(/^\.\//, '').replace(/\/+$/, '');
                if (dir) meta.graphicsPaths.push(dir);
                p = sub.end;
                continue;
              }
            }
            p++;
          }
        }
      }
      return meta;
    }

    // Environments that must stay raw (TikZ diagrams, algorithms, raw verbatim-like blocks)
    const RAW_ONLY_ENVS = new Set([
      'tikzpicture', 'pgfpicture', 'pspicture', 'circuitikz', 'forest', 'chemfig',
      'algorithm', 'algorithmic', 'filecontents', 'filecontents*', 'comment',
      'lrbox', 'picture', 'axis', 'semilogyaxis', 'semilogxaxis', 'loglogaxis', 'thebibliography',
    ]);
    // Alignment / layout wrappers rendered without a titled callout header
    const ALIGN_ENVS = new Set([
      'center', 'flushleft', 'flushright', 'minipage', 'column', 'subfigure', 'titlepage', 'adjustbox',
    ]);
    const CODE_ENVS = new Set(['verbatim', 'verbatim*', 'lstlisting', 'minted', 'Verbatim', 'alltt']);
    const ENV_ACCENTS = {
      alertblock: '#EF4444', warnbox: '#EF4444', attention: '#EF4444', important: '#EF4444',
      exampleblock: '#10B981', example: '#10B981', tipbox: '#10B981', astuce: '#10B981',
      block: '#3B82F6', tcolorbox: '#3B82F6', eqbox: '#3B82F6', eqsteps: '#3B82F6', mathbox: '#3B82F6',
      theorem: '#3B82F6', thmbox: '#3B82F6', lemma: '#6366F1', proposition: '#3B82F6', corollary: '#8B5CF6',
      definition: '#0EA5E9', defbox: '#0EA5E9', infobox: '#0EA5E9',
      remark: '#F59E0B', remarque: '#F59E0B', rembox: '#F59E0B', note: '#F59E0B',
      questionoral: '#8B5CF6', oralbox: '#8B5CF6',
      proof: '#64748B', abstract: '#098842', quote: '#64748B', quotation: '#64748B',
    };

    // Lossless recursive line-range parser: every block (including nested inside frames/theorems/columns) tracks exact [startLine, endLine]
    function parseLinesRange(lines, startIdx, endIdx, depth = 0) {
      const blocks = [];
      let i = startIdx;
      const MATH_ENV_RE = /^\\begin\{(equation|align|alignat|flalign|gather|multline|eqnarray|displaymath|split|cases)\*?\}/;
      const HEAD_RE = /^(\s*)\\(part|chapter|section|subsection|subsubsection|paragraph|frametitle|framesubtitle|title)(\*?)(\[[^\]]*\])?\{/;
      const SINGLE_IMG_RE = /^\\(?:includegraphics\*?|insererImage|includesvg|includeinkscape|overpic|sceau|logo)\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/;

      const findEnvEnd = (fromIdx, envName) => {
        const escEnv = envName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const openRe = new RegExp(`\\\\begin\\{${escEnv}\\}`);
        const closeRe = new RegExp(`\\\\end\\{${escEnv}\\}`);
        let nest = 0;
        for (let k = fromIdx; k <= endIdx; k++) {
          const line = lines[k];
          const noCmt = line.replace(/(^|[^\\])%.*$/, '$1');
          const opens = (noCmt.match(new RegExp(openRe.source, 'g')) || []).length;
          const closes = (noCmt.match(new RegExp(closeRe.source, 'g')) || []).length;
          nest += opens - closes;
          if (nest <= 0) return k;
        }
        return endIdx;
      };

      while (i <= endIdx) {
        const rawLine = lines[i];
        const tr = rawLine.trim();
        if (!tr) { i++; continue; }

        if (tr.startsWith('%')) {
          const start = i;
          while (i + 1 <= endIdx && lines[i + 1].trim().startsWith('%')) i++;
          const b = { kind: 'comment', startLine: start, endLine: i, raw: lines.slice(start, i + 1).join('\n') };
          blocks.push(b); allFlatBlocks.push(b);
          i++; continue;
        }

        if (/^\\end\{document\}/.test(tr)) {
          i++; continue;
        }

        if (/^\\maketitle\b/.test(tr)) {
          const b = { kind: 'maketitle', startLine: i, endLine: i, raw: rawLine };
          blocks.push(b); allFlatBlocks.push(b);
          i++; continue;
        }
        if (/^\\(?:tableofcontents|listoffigures|listoftables)\b/.test(tr)) {
          const cmd = tr.match(/^\\([a-zA-Z]+)/)[1];
          const b = { kind: 'toc', cmd, startLine: i, endLine: i, raw: rawLine };
          blocks.push(b); allFlatBlocks.push(b);
          i++; continue;
        }
        if (/^\\(?:newpage|clearpage|cleardoublepage|pagebreak|hrule)\b/.test(tr)) {
          const b = { kind: 'pagebreak', startLine: i, endLine: i, raw: rawLine };
          blocks.push(b); allFlatBlocks.push(b);
          i++; continue;
        }
        const incFileM = tr.match(/^\\(input|include)\{([^}]+)\}/);
        if (incFileM) {
          const b = { kind: 'include_file', cmd: incFileM[1], target: incFileM[2].trim(), startLine: i, endLine: i, raw: rawLine };
          blocks.push(b); allFlatBlocks.push(b);
          i++; continue;
        }

        const simg = tr.match(SINGLE_IMG_RE);
        if (simg) {
          const b = { kind: 'standalone_img', path: simg[1].trim(), startLine: i, endLine: i, raw: rawLine };
          blocks.push(b); allFlatBlocks.push(b);
          i++; continue;
        }

        if (tr.startsWith('\\[') || tr.startsWith('$$')) {
          const isBr = tr.startsWith('\\[');
          const start = i;
          let end = i;
          const singleLineClose = isBr ? (tr.indexOf('\\]', 2) >= 0) : (tr.indexOf('$$', 2) >= 0);
          if (!singleLineClose) {
            for (let k = i + 1; k <= endIdx; k++) {
              if (isBr ? lines[k].includes('\\]') : lines[k].includes('$$')) { end = k; break; }
              end = k;
            }
          }
          const raw = lines.slice(start, end + 1).join('\n');
          const inner = isBr
            ? raw.replace(/^\s*\\\[/, '').replace(/\\\]\s*$/, '').trim()
            : raw.replace(/^\s*\$\$/, '').replace(/\$\$\s*$/, '').trim();
          const b = { kind: 'math_block', env: isBr ? '\\[...\\]' : '$$...$$', startLine: start, endLine: end, raw, math: inner };
          blocks.push(b); allFlatBlocks.push(b);
          i = end + 1; continue;
        }

        const mm = tr.match(MATH_ENV_RE);
        if (mm) {
          const fullEnv = tr.match(/^\\begin\{([^}]+)\}/)[1];
          const start = i;
          const end = findEnvEnd(i, fullEnv);
          const raw = lines.slice(start, end + 1).join('\n');
          const escE = fullEnv.replace('*', '\\*');
          const inner = raw.replace(new RegExp(`^\\s*\\\\begin\\{${escE}\\}`), '')
            .replace(new RegExp(`\\\\end\\{${escE}\\}\\s*$`), '').trim();
          const wrapEnv = /^(align|gather|multline|eqnarray|flalign|alignat|split|cases)/.test(fullEnv);
          const b = { kind: 'math_block', env: fullEnv, startLine: start, endLine: end, raw, math: wrapEnv ? `\\begin{${fullEnv}}\n${inner}\n\\end{${fullEnv}}` : inner };
          blocks.push(b); allFlatBlocks.push(b);
          i = end + 1; continue;
        }

        const lm = tr.match(/^\\begin\{(itemize|enumerate|description)\}/);
        if (lm) {
          const env = lm[1];
          const start = i;
          const end = findEnvEnd(i, env);
          const raw = lines.slice(start, end + 1).join('\n');
          const b = { kind: 'list', env, startLine: start, endLine: end, raw };
          blocks.push(b); allFlatBlocks.push(b);
          i = end + 1; continue;
        }

        const fm = tr.match(/^\\begin\{(figure\*?|wrapfigure)\}/);
        if (fm) {
          const env = fm[1];
          const start = i;
          const end = findEnvEnd(i, env);
          const raw = lines.slice(start, end + 1).join('\n');
          const b = { kind: 'figure', env, startLine: start, endLine: end, raw };
          blocks.push(b); allFlatBlocks.push(b);
          i = end + 1; continue;
        }

        const tm = tr.match(/^\\begin\{(table\*?|tabular\*?|tabularx|longtable)\}/);
        if (tm) {
          const env = tm[1];
          const start = i;
          const end = findEnvEnd(i, env);
          const raw = lines.slice(start, end + 1).join('\n');
          const b = { kind: 'table', env, startLine: start, endLine: end, raw };
          blocks.push(b); allFlatBlocks.push(b);
          i = end + 1; continue;
        }

        const om = tr.match(/^\\begin\{([^}]+)\}/);
        if (om) {
          const env = om[1];
          const start = i;
          const end = findEnvEnd(i, env);
          const raw = lines.slice(start, end + 1).join('\n');
          if (CODE_ENVS.has(env)) {
            const b = { kind: 'code_block', env, startLine: start, endLine: end, raw };
            blocks.push(b); allFlatBlocks.push(b);
            i = end + 1; continue;
          }
          if (!RAW_ONLY_ENVS.has(env) && depth < 6) {
            // Parse optional [opt] and {title} directly from raw (supports multi-line titles)
            let headerTitle = '';
            const beginPos = raw.indexOf(om[0]);
            let pos = beginPos >= 0 ? beginPos + om[0].length : om[0].length;
            const skipSpaces = () => { while (pos < raw.length && (raw[pos] === ' ' || raw[pos] === '\t')) pos++; };
            skipSpaces();
            if (raw[pos] === '[') {
              const opt = readBracketArg(raw, pos);
              if (opt) {
                if (!ALIGN_ENVS.has(env) && !/^(?:fragile|plain|t|b|c|shrink|allowframebreaks|htbp|[0-9.]+\s*\\)/.test(opt.content.trim())) {
                  headerTitle = opt.content.trim();
                }
                pos = opt.end;
              }
            }
            skipSpaces();
            if (raw[pos] === '{') {
              const arg = readBraceArg(raw, pos);
              if (arg) {
                if (!ALIGN_ENVS.has(env) && !/^[0-9.]+\s*\\(?:textwidth|linewidth|columnwidth|paperwidth|cm|mm|pt)/.test(arg.content.trim())) {
                  headerTitle = arg.content.trim();
                }
                pos = arg.end;
              }
            }
            const openEnd = pos;
            const closeStart = raw.lastIndexOf(`\\end{${env}}`);
            const innerStr = closeStart >= openEnd ? raw.slice(openEnd, closeStart) : '';
            const firstNl = innerStr.indexOf('\n');
            const hasTextOnOpenLine = firstNl < 0 ? innerStr.trim().length > 0 : innerStr.slice(0, firstNl).trim().length > 0;
            const lastNlBeforeClose = closeStart > openEnd ? raw.lastIndexOf('\n', closeStart - 1) : -1;
            const hasTextOnCloseLine = closeStart > openEnd && (lastNlBeforeClose < openEnd
              ? innerStr.trim().length > 0
              : raw.slice(lastNlBeforeClose + 1, closeStart).trim().length > 0);
            const b = {
              kind: 'container',
              env,
              title: headerTitle,
              startLine: start,
              endLine: end,
              raw,
              children: [],
            };
            allFlatBlocks.push(b);
            if (!hasTextOnOpenLine && !hasTextOnCloseLine && closeStart > openEnd) {
              const openLineSpan = raw.slice(0, openEnd).split('\n').length;
              const bodyStartLine = start + openLineSpan;
              if (bodyStartLine <= end - 1) {
                b.children = parseLinesRange(lines, bodyStartLine, end - 1, depth + 1);
              }
            } else {
              b.inlineBody = innerStr;
              b.openPrefix = raw.slice(0, openEnd);
              b.closeSuffix = closeStart >= openEnd ? raw.slice(closeStart) : '';
            }
            blocks.push(b);
            i = end + 1; continue;
          }
          const b = { kind: 'raw', startLine: start, endLine: end, raw, label: env };
          blocks.push(b); allFlatBlocks.push(b);
          i = end + 1; continue;
        }

        const hm = rawLine.match(HEAD_RE);
        if (hm) {
          const openBrace = hm[0].length - 1;
          const grp = readBraceArg(rawLine, openBrace);
          if (grp && rawLine.slice(grp.end).trim() === '') {
            const b = {
              kind: 'heading', startLine: i, endLine: i, raw: rawLine,
              indent: hm[1] || '', cmd: hm[2], star: hm[3] || '', opt: hm[4] || '', text: grp.content,
            };
            blocks.push(b); allFlatBlocks.push(b);
            i++; continue;
          }
        }

        if (/^\\(?:centering|noindent|raggedright|raggedleft|smallskip|medskip|bigskip|pause|tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge)$/.test(tr)) {
          i++; continue;
        }
        if (/^\\(?:vspace|hspace|setlength|renewcommand|newcommand|bibliography|bibliographystyle|printbibliography|hline|toprule|midrule|bottomrule|label|column|onslide|only|uncover|setbeamertemplate|usebackgroundtemplate)\b/.test(tr)) {
          const b = { kind: 'raw', startLine: i, endLine: i, raw: rawLine };
          blocks.push(b); allFlatBlocks.push(b);
          i++; continue;
        }

        const start = i;
        while (i + 1 <= endIdx) {
          const nt = lines[i + 1].trim();
          if (!nt || nt.startsWith('%') || nt.startsWith('\\[') || nt.startsWith('$$')
            || /^\\(?:begin|end)\{/.test(nt) || HEAD_RE.test(lines[i + 1]) || SINGLE_IMG_RE.test(nt)
            || /^\\(?:maketitle|tableofcontents|listoffigures|listoftables|newpage|clearpage|pagebreak|vspace|setlength|bibliography|input|include)\b/.test(nt)) {
            break;
          }
          i++;
        }
        const b = { kind: 'paragraph', startLine: start, endLine: i, raw: lines.slice(start, i + 1).join('\n') };
        blocks.push(b); allFlatBlocks.push(b);
        i++;
      }
      return blocks;
    }

    function parseLatexToVisualBlocks(tex) {
      allFlatBlocks = [];
      const lines = String(tex || '').replace(/\r\n/g, '\n').split('\n');
      docMeta = extractPreambleMeta(tex);
      // Merge \graphicspath from main.tex when viewing an included sub-file
      if (state.fileCache && state.activeFile && state.activeFile !== 'main.tex') {
        const mainCached = state.fileCache.get('main.tex');
        if (mainCached && mainCached.text) {
          const mainMeta = extractPreambleMeta(mainCached.text);
          if (mainMeta.graphicsPaths && mainMeta.graphicsPaths.length) {
            docMeta.graphicsPaths = Array.from(new Set([...(docMeta.graphicsPaths || []), ...mainMeta.graphicsPaths]));
          }
        }
      }
      const blocks = [];
      let startAt = 0;
      const docBeginIdx = lines.findIndex((l) => /\\begin\{document\}/.test(l));
      if (docBeginIdx >= 0) {
        const pre = { kind: 'preamble', startLine: 0, endLine: docBeginIdx, raw: lines.slice(0, docBeginIdx + 1).join('\n') };
        blocks.push(pre); allFlatBlocks.push(pre);
        startAt = docBeginIdx + 1;
      }
      const bodyBlocks = parseLinesRange(lines, startAt, lines.length - 1, 0);
      return blocks.concat(bodyBlocks);
    }

    function commitVisualBlock(block, newRaw) {
      if (!block || !canWrite()) return;
      const cleanRaw = String(newRaw || '').replace(/\r\n/g, '\n');
      if (cleanRaw === block.raw) return;
      const lines = ed.value.replace(/\r\n/g, '\n').split('\n');
      const oldStart = block.startLine;
      const oldEnd = block.endLine;
      const oldCount = oldEnd - oldStart + 1;
      const newLines = cleanRaw.split('\n');
      const delta = newLines.length - oldCount;
      lines.splice(oldStart, oldCount, ...newLines);
      block.raw = cleanRaw;
      block.endLine = oldStart + newLines.length - 1;
      if (delta !== 0) {
        for (const b of allFlatBlocks) {
          if (b === block) continue;
          if (b.startLine > oldEnd) {
            b.startLine += delta;
            b.endLine += delta;
          } else if (b.startLine <= oldStart && b.endLine >= oldEnd) {
            b.endLine += delta;
          }
        }
      }
      visualDirtyLock = true;
      ed.value = lines.join('\n');
      ed.dispatchEvent(new Event('input', { bubbles: true }));
      visualDirtyLock = false;
    }

    // Universal Image + PDF figure resolver (supports PNG, JPG, JPEG, WEBP, GIF, SVG, BMP, AVIF, ICO & PDF via PDF.js, \graphicspath, relative dir & extensionless paths)
    const IMG_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp|avif|ico)$/i;
    const PDF_EXT_RE = /\.pdf$/i;
    const IMG_MIME_MAP = {
      png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
      webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif', ico: 'image/x-icon',
    };
    const COMMON_MEDIA_DIRS = ['Pictures', 'pictures', 'figures', 'Figures', 'images', 'Images', 'img', 'assets'];
    const mediaInFlight = new Map();
    const MEDIA_MAX_CONCURRENCY = 4;
    let mediaActiveCount = 0;
    const mediaQueue = [];
    let pdfThumbChain = Promise.resolve();

    function enqueueMediaJob(fn) {
      return new Promise((resolve, reject) => {
        const run = () => {
          mediaActiveCount++;
          Promise.resolve()
            .then(fn)
            .then(resolve, reject)
            .finally(() => {
              mediaActiveCount = Math.max(0, mediaActiveCount - 1);
              if (mediaQueue.length) {
                const next = mediaQueue.shift();
                next();
              }
            });
        };
        if (mediaActiveCount < MEDIA_MAX_CONCURRENCY) run();
        else mediaQueue.push(run);
      });
    }

    function enqueuePdfThumb(fn) {
      const next = pdfThumbChain.then(fn, fn);
      pdfThumbChain = next.then(() => {}, () => {});
      return next;
    }

    async function resolveProjectMedia(imgPath) {
      if (!imgPath || !state.files || !state.activeRepo) return null;
      let clean = String(imgPath).trim();
      const detok = clean.match(/^\\detokenize\{([\s\S]+)\}$/);
      if (detok) clean = detok[1].trim();
      clean = clean.replace(/^["']|["']$/g, '').replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '');
      if (!clean) return null;
      const curDir = state.activeFile && state.activeFile.includes('/') ? state.activeFile.slice(0, state.activeFile.lastIndexOf('/')) : '';
      const candidates = [clean];
      if (curDir) candidates.push(`${curDir}/${clean}`);
      for (const gp of (docMeta.graphicsPaths || [])) candidates.push(`${gp}/${clean}`);
      if (!clean.includes('/')) {
        for (const d of COMMON_MEDIA_DIRS) candidates.push(`${d}/${clean}`);
      }
      const candLower = Array.from(new Set(candidates.map((c) => c.toLowerCase())));
      const baseLower = clean.split('/').pop().toLowerCase();
      const hasExplicitExt = IMG_EXT_RE.test(baseLower) || PDF_EXT_RE.test(baseLower);
      const baseNoExt = hasExplicitExt ? baseLower.replace(/\.[^.]+$/, '') : baseLower;

      const mediaFiles = state.files.filter((f) => f.isImage || IMG_EXT_RE.test(f.path) || PDF_EXT_RE.test(f.path));
      let hit = null;
      // 1) Exact path match FIRST (so explicit .png never matches .pdf or vice versa)
      for (const cl of candLower) {
        hit = mediaFiles.find((f) => f.path.toLowerCase() === cl);
        if (hit) break;
      }
      // 2) Extensionless match against candidates (prefer PNG/JPG/WEBP/SVG/GIF then PDF)
      if (!hit && !hasExplicitExt) {
        const extOrder = ['.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif', '.bmp', '.avif', '.pdf'];
        for (const cl of candLower) {
          for (const ex of extOrder) {
            hit = mediaFiles.find((f) => f.path.toLowerCase() === cl + ex);
            if (hit) break;
          }
          if (hit) break;
        }
      }
      // 3) Suffix / basename fallback
      if (!hit) {
        hit = mediaFiles.find((f) => {
          const fl = f.path.toLowerCase();
          const fb = fl.split('/').pop();
          return fl.endsWith(`/${clean.toLowerCase()}`) || fb === baseLower;
        });
      }
      if (!hit && !hasExplicitExt) {
        hit = mediaFiles.find((f) => f.path.toLowerCase().split('/').pop().replace(/\.[^.]+$/, '') === baseNoExt);
      }
      if (!hit) return null;

      const isPdf = PDF_EXT_RE.test(hit.path);
      const cached = state.fileCache.get(hit.path);
      const cacheFresh = Boolean(cached && (!hit.sha || cached.sha === hit.sha));
      if (isPdf && cacheFresh && cached.pdfThumbUrl) return { url: cached.pdfThumbUrl, path: hit.path, isPdf: true };
      if (!isPdf && cacheFresh && cached.dataUrl) return { url: cached.dataUrl, path: hit.path, isPdf: false };

      const repoKey = state.activeRepo.full_name || `${state.activeRepo.owner?.login || ''}/${state.activeRepo.name || ''}`;
      const inflightKey = `${repoKey}:${hit.path}:${hit.sha || ''}`;
      if (mediaInFlight.has(inflightKey)) return mediaInFlight.get(inflightKey);

      const fetchBase64 = async () => {
        if (hit.sha) {
          try {
            const blob = await ghWithRetry(`${repoApi(state.activeRepo)}/git/blobs/${hit.sha}`);
            const b64 = String((blob && blob.json && blob.json.content) || '').replace(/\s+/g, '');
            if (b64) return b64;
          } catch (_) {}
        }
        try {
          const encPath = hit.path.split('/').map(encodeURIComponent).join('/');
          const res = await ghWithRetry(`${repoApi(state.activeRepo)}/contents/${encPath}`);
          return String((res && res.json && res.json.content) || '').replace(/\s+/g, '');
        } catch (_) {
          return '';
        }
      };

      const jobPromise = enqueueMediaJob(async () => {
        try {
          if (isPdf) {
            let bytes = cacheFresh && cached.pdfBytes && cached.pdfBytes.byteLength ? cached.pdfBytes.slice() : null;
            if (!bytes) {
              const rawB64 = await fetchBase64();
              if (!rawB64) return null;
              bytes = b64ToBytes(rawB64);
            }
            return await enqueuePdfThumb(async () => {
              const pdfjsLib = window.pdfjsLib || await import('/vendor/pdfjs-6.2.108/build/pdf.mjs').catch(() => null);
              if (!pdfjsLib) return null;
              window.pdfjsLib = pdfjsLib;
              pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs-6.2.108/build/pdf.worker.mjs';
              const doc = await pdfjsLib.getDocument({ data: bytes.slice(0), enableScripting: false, cMapUrl: '/vendor/pdfjs-6.2.108/cmaps/', cMapPacked: true, standardFontDataUrl: '/vendor/pdfjs-6.2.108/standard_fonts/', wasmUrl: '/vendor/pdfjs-6.2.108/wasm/' }).promise;
              try {
                const page = await doc.getPage(1);
                const vp0 = page.getViewport({ scale: 1 });
                const scale = Math.min(2.2, Math.max(1.2, 640 / Math.max(1, vp0.width)));
                const vp = page.getViewport({ scale });
                const canvas = document.createElement('canvas');
                canvas.width = Math.max(1, Math.round(vp.width));
                canvas.height = Math.max(1, Math.round(vp.height));
                const ctx = canvas.getContext('2d');
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                await page.render({ canvasContext: ctx, viewport: vp }).promise;
                const thumbUrl = canvas.toDataURL('image/png');
                const prev = state.fileCache.get(hit.path) || {};
                state.fileCache.set(hit.path, { ...prev, sha: hit.sha, pdfThumbUrl: thumbUrl });
                return { url: thumbUrl, path: hit.path, isPdf: true };
              } finally {
                try { await doc.destroy(); } catch (_) {}
              }
            });
          }
          const rawB64 = await fetchBase64();
          if (!rawB64) return null;
          const ext = hit.path.split('.').pop().toLowerCase();
          const mime = IMG_MIME_MAP[ext] || 'image/png';
          const dataUrl = `data:${mime};base64,${rawB64}`;
          const prev = state.fileCache.get(hit.path) || {};
          state.fileCache.set(hit.path, { ...prev, sha: hit.sha, dataUrl });
          return { url: dataUrl, path: hit.path, isPdf: false };
        } catch (_) { return null; }
      }).finally(() => {
        mediaInFlight.delete(inflightKey);
      });

      mediaInFlight.set(inflightKey, jobPromise);
      return jobPromise;
    }

    function createMediaPlaceholder(imgPath, rawCmd, onEdit) {
      const box = document.createElement('div');
      box.className = 'vis-fig-item';
      const ph = document.createElement('div');
      ph.className = 'vis-fig-missing notranslate';
      ph.setAttribute('translate', 'no');
      ph.innerHTML = `<svg class="ui-ico" style="vertical-align:-2px;margin-right:4px;" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg><span>${esc(imgPath)}</span>`;
      box.appendChild(ph);
      if (onEdit && canWrite()) {
        box.title = T('Cliquer pour modifier le chemin de l’image', 'Click to edit image path');
        box.style.cursor = 'pointer';
        box.onclick = (ev) => { ev.stopPropagation(); onEdit(box); };
      }
      resolveProjectMedia(imgPath).then((res) => {
        if (res && res.url && box.isConnected) {
          box.innerHTML = '';
          const img = document.createElement('img');
          img.src = res.url;
          img.alt = imgPath;
          img.title = res.path;
          box.appendChild(img);
        }
      });
      return box;
    }

    function populateInlineRichDom(el, texStr, onChipChanged) {
      el.innerHTML = '';
      const str = String(texStr || '');
      let i = 0;
      const n = str.length;
      const appendText = (t) => { if (t) el.appendChild(document.createTextNode(t)); };
      const mathJobs = [];

      const addMathChip = (rawM, inner, openDelim, closeDelim, isDisplay = false) => {
        const chip = document.createElement('span');
        chip.className = (isDisplay ? 'vis-inline-disp-math' : 'vis-inline-math') + ' notranslate';
        chip.setAttribute('translate', 'no');
        chip.contentEditable = 'false';
        chip.dataset.rawTex = rawM;
        chip.title = rawM;
        chip.textContent = inner;
        chip.onclick = (ev) => {
          ev.stopPropagation();
          if (!canWrite()) return;
          const curInner = (chip.dataset.rawTex || '').slice(openDelim.length, chip.dataset.rawTex.length - closeDelim.length);
          openInlinePop(chip, {
            title: isDisplay ? T('Équation centrée', 'Display equation') : T('Équation en ligne', 'Inline equation'),
            value: curInner,
            isMath: true,
            onApply: async (nextVal) => {
              const clean = nextVal.trim();
              chip.dataset.rawTex = `${openDelim}${clean}${closeDelim}`;
              chip.title = chip.dataset.rawTex;
              if (typeof window.lncRenderMathSvg === 'function') {
                try { chip.innerHTML = await window.lncRenderMathSvg(clean, isDisplay); } catch (_) { chip.textContent = clean; }
              } else chip.textContent = clean;
              if (typeof onChipChanged === 'function') onChipChanged();
            },
          });
        };
        el.appendChild(chip);
        mathJobs.push({ chip, tex: inner, display: isDisplay });
      };

      while (i < n) {
        // Inline display math $$...$$ inside paragraph
        if (str[i] === '$' && str[i + 1] === '$' && (i === 0 || str[i - 1] !== '\\')) {
          let j = i + 2;
          while (j + 1 < n && !(str[j] === '$' && str[j + 1] === '$' && str[j - 1] !== '\\')) j++;
          if (j + 1 < n) {
            addMathChip(str.slice(i, j + 2), str.slice(i + 2, j).trim(), '$$', '$$', true);
            i = j + 2; continue;
          }
        }
        // Inline $...$
        if (str[i] === '$' && str[i + 1] !== '$' && (i === 0 || str[i - 1] !== '\\')) {
          let j = i + 1;
          while (j < n && !(str[j] === '$' && str[j - 1] !== '\\')) j++;
          if (j < n) {
            addMathChip(str.slice(i, j + 1), str.slice(i + 1, j), '$', '$', false);
            i = j + 1; continue;
          }
        }
        // Inline \[...\] inside paragraph
        if (str[i] === '\\' && str[i + 1] === '[') {
          const close = str.indexOf('\\]', i + 2);
          if (close > i) {
            addMathChip(str.slice(i, close + 2), str.slice(i + 2, close).trim(), '\\[', '\\]', true);
            i = close + 2; continue;
          }
        }
        // Inline \(...\)
        if (str[i] === '\\' && str[i + 1] === '(') {
          const close = str.indexOf('\\)', i + 2);
          if (close > i) {
            addMathChip(str.slice(i, close + 2), str.slice(i + 2, close), '\\(', '\\)', false);
            i = close + 2; continue;
          }
        }
        if (str[i] === '\\') {
          // Inline \includegraphics / \insererImage / \includesvg / \sceau / \logo
          const incM = str.slice(i).match(/^\\(?:includegraphics\*?|insererImage|includesvg|includeinkscape|overpic|sceau|logo)\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/);
          if (incM) {
            const imgPath = incM[1].trim();
            const rawCmd = incM[0];
            const span = document.createElement('span');
            span.className = 'vis-chip notranslate';
            span.setAttribute('translate', 'no');
            span.contentEditable = 'false';
            span.dataset.rawTex = rawCmd;
            span.innerHTML = `<svg class="ui-ico" style="vertical-align:-2px;margin-right:4px;" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg><span>${esc(imgPath)}</span>`;
            span.onclick = (ev) => {
              ev.stopPropagation();
              if (!canWrite()) return;
              openInlinePop(span, {
                title: '\\includegraphics',
                value: span.dataset.rawTex,
                onApply: (v) => { span.dataset.rawTex = v; if (onChipChanged) onChipChanged(); },
              });
            };
            el.appendChild(span);
            resolveProjectMedia(imgPath).then((res) => {
              if (res && res.url && span.isConnected) {
                span.className = 'notranslate';
                span.style.cssText = 'display:inline-block;vertical-align:middle;';
                span.innerHTML = '';
                const im = document.createElement('img');
                im.className = 'vis-inline-img';
                im.src = res.url;
                im.alt = imgPath;
                span.appendChild(im);
              }
            });
            i += rawCmd.length; continue;
          }

          // Line break \\ or \\[len]
          if (str[i + 1] === '\\') {
            const brM = str.slice(i).match(/^\\\\\*?(?:\[[^\]]*\])?/);
            const rawBr = brM ? brM[0] : '\\\\';
            const sp = document.createElement('span');
            sp.contentEditable = 'false';
            sp.dataset.rawTex = rawBr;
            sp.appendChild(document.createElement('br'));
            el.appendChild(sp);
            i += rawBr.length; continue;
          }
          // Escaped punctuation: \%, \&, \_, \#, \$
          if (/[%&_#$]/.test(str[i + 1] || '')) {
            const sp = document.createElement('span');
            sp.contentEditable = 'false';
            sp.dataset.rawTex = str.slice(i, i + 2);
            sp.textContent = str[i + 1];
            el.appendChild(sp);
            i += 2; continue;
          }

          const cm = str.slice(i).match(/^\\([a-zA-Z@]+\*?)/);
          if (cm) {
            const cmd = cm[1];
            const afterCmd = i + cm[0].length;
            // Zero-arg layout & font-size switches (hidden visually, preserved verbatim in rawTex)
            if (/^(?:noindent|centering|raggedright|raggedleft|tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge)$/.test(cmd)) {
              const trailSpace = str[afterCmd] === ' ' ? ' ' : '';
              const sp = document.createElement('span');
              sp.contentEditable = 'false';
              sp.dataset.rawTex = cm[0] + trailSpace;
              el.appendChild(sp);
              i = afterCmd + trailSpace.length; continue;
            }
            // Paragraph break \par
            if (cmd === 'par') {
              const sp = document.createElement('span');
              sp.contentEditable = 'false';
              sp.dataset.rawTex = cm[0];
              sp.appendChild(document.createElement('br'));
              el.appendChild(sp);
              i = afterCmd; continue;
            }
            // French guillemets \og{} / \fg{}
            if (cmd === 'og' || cmd === 'fg') {
              const hasEmptyBraces = str.slice(afterCmd, afterCmd + 2) === '{}';
              const rawTok = cm[0] + (hasEmptyBraces ? '{}' : '');
              const sp = document.createElement('span');
              sp.contentEditable = 'false';
              sp.dataset.rawTex = rawTok;
              sp.textContent = cmd === 'og' ? '«\u00A0' : '\u00A0»';
              el.appendChild(sp);
              i = afterCmd + (hasEmptyBraces ? 2 : 0); continue;
            }
            if ((cmd === 'textbf' || cmd === 'textit' || cmd === 'emph' || cmd === 'underline' || cmd === 'texttt' || cmd === 'textsc' || cmd === 'textsuperscript' || cmd === 'textsubscript') && str[afterCmd] === '{') {
              const grp = readBraceArg(str, afterCmd);
              if (grp) {
                const tag = cmd === 'textbf' ? 'strong'
                  : (cmd === 'underline' ? 'u'
                    : (cmd === 'texttt' ? 'code'
                      : (cmd === 'textsuperscript' ? 'sup'
                        : (cmd === 'textsubscript' ? 'sub'
                          : (cmd === 'textsc' ? 'span' : 'em')))));
                const node = document.createElement(tag);
                if (cmd === 'textsc') { node.style.fontVariant = 'small-caps'; node.dataset.visCmd = 'textsc'; }
                populateInlineRichDom(node, grp.content, onChipChanged);
                el.appendChild(node);
                i = grp.end; continue;
              }
            }
            if (cmd === 'textcolor' && str[afterCmd] === '{') {
              const colG = readBraceArg(str, afterCmd);
              const txtG = colG && str[colG.end] === '{' ? readBraceArg(str, colG.end) : null;
              if (colG && txtG) {
                const sp = document.createElement('span');
                sp.dataset.visColor = colG.content;
                const safeC = /^[a-zA-Z]+$|^#[0-9a-fA-F]{3,6}$/.test(colG.content.trim()) ? colG.content.trim() : '';
                if (safeC) sp.style.color = safeC;
                populateInlineRichDom(sp, txtG.content, onChipChanged);
                el.appendChild(sp);
                i = txtG.end; continue;
              }
            }
            if (cmd === 'footnote' && str[afterCmd] === '{') {
              const grp = readBraceArg(str, afterCmd);
              if (grp) {
                const chip = document.createElement('span');
                chip.className = 'vis-chip vis-chip-fn';
                chip.contentEditable = 'false';
                chip.dataset.rawTex = str.slice(i, grp.end);
                chip.title = grp.content;
                chip.textContent = T('note', 'fn');
                chip.onclick = (ev) => {
                  ev.stopPropagation();
                  if (!canWrite()) return;
                  openInlinePop(chip, {
                    title: T('Note de bas de page (\\footnote)', 'Footnote (\\footnote)'),
                    value: grp.content,
                    onApply: (v) => { chip.dataset.rawTex = `\\footnote{${v}}`; chip.title = v; if (onChipChanged) onChipChanged(); },
                  });
                };
                el.appendChild(chip);
                i = grp.end; continue;
              }
            }
            if (cmd === 'href' && str[afterCmd] === '{') {
              const u = readBraceArg(str, afterCmd);
              const t = u && str[u.end] === '{' ? readBraceArg(str, u.end) : null;
              if (u && t) {
                const chip = document.createElement('span');
                chip.className = 'vis-chip vis-chip-link';
                chip.contentEditable = 'false';
                chip.dataset.rawTex = str.slice(i, t.end);
                chip.textContent = t.content || u.content;
                chip.title = u.content;
                chip.onclick = (ev) => {
                  ev.stopPropagation();
                  if (!canWrite()) return;
                  openInlinePop(chip, {
                    title: T('Lien LaTeX (\\href)', 'LaTeX Link (\\href)'),
                    value: chip.dataset.rawTex,
                    onApply: (v) => { chip.dataset.rawTex = v; chip.textContent = v.replace(/^\\href\{[^}]*\}\{([^}]*)\}$/, '$1') || v; if (onChipChanged) onChipChanged(); },
                  });
                };
                el.appendChild(chip);
                i = t.end; continue;
              }
            }
            if (/^(?:cite[a-z]*|ref|eqref|autoref|cref|Cref|pageref|label|url|slideref)$/.test(cmd)) {
              let optStr = '';
              let pCur = afterCmd;
              if (str[pCur] === '[') {
                const og = readBracketArg(str, pCur);
                if (og) { optStr = `[${og.content}]`; pCur = og.end; }
              }
              if (str[pCur] === '{') {
                const grp = readBraceArg(str, pCur);
                if (grp) {
                  const chip = document.createElement('span');
                  chip.className = 'vis-chip' + (cmd === 'label' ? ' vis-chip-label' : (cmd === 'url' ? ' vis-chip-link' : ''));
                  chip.contentEditable = 'false';
                  chip.dataset.rawTex = str.slice(i, grp.end);
                  chip.title = chip.dataset.rawTex;
                  chip.textContent = cmd.startsWith('cite') ? `[${grp.content}]`
                    : (cmd === 'label' ? `# ${grp.content}`
                      : (cmd === 'url' || cmd === 'slideref' ? grp.content.replace(/--/g, '–') : `§ ${grp.content}`));
                  chip.onclick = (ev) => {
                    ev.stopPropagation();
                    if (!canWrite()) return;
                    openInlinePop(chip, {
                      title: `\\${cmd}${optStr}{...}`,
                      value: grp.content,
                      onApply: (v) => {
                        const clean = v.trim();
                        chip.dataset.rawTex = `\\${cmd}${optStr}{${clean}}`;
                        chip.title = chip.dataset.rawTex;
                        chip.textContent = cmd.startsWith('cite') ? `[${clean}]`
                          : (cmd === 'label' ? `# ${clean}`
                            : (cmd === 'url' || cmd === 'slideref' ? clean.replace(/--/g, '–') : `§ ${clean}`));
                        if (onChipChanged) onChipChanged();
                      },
                    });
                  };
                  el.appendChild(chip);
                  i = grp.end; continue;
                }
              }
            }
          }
        }
        // Typographic dashes --- (em-dash) and -- (en-dash), and non-breaking space ~
        if (str[i] === '-' && str[i + 1] === '-') {
          const isEm = str[i + 2] === '-';
          const rawD = isEm ? '---' : '--';
          const sp = document.createElement('span');
          sp.contentEditable = 'false';
          sp.dataset.rawTex = rawD;
          sp.textContent = isEm ? '—' : '–';
          el.appendChild(sp);
          i += rawD.length; continue;
        }
        if (str[i] === '~') {
          const sp = document.createElement('span');
          sp.contentEditable = 'false';
          sp.dataset.rawTex = '~';
          sp.textContent = '\u00A0';
          el.appendChild(sp);
          i++; continue;
        }
        let j = i + 1;
        while (j < n && str[j] !== '$' && str[j] !== '\\' && str[j] !== '~' && !(str[j] === '-' && str[j + 1] === '-')) j++;
        appendText(str.slice(i, j));
        i = j;
      }

      if (mathJobs.length && typeof window.lncRenderMathSvg === 'function') {
        Promise.all(mathJobs.map(async ({ chip, tex, display }) => {
          try {
            const svg = await window.lncRenderMathSvg(tex, Boolean(display));
            if (chip.isConnected && svg) chip.innerHTML = svg;
          } catch (_) {}
        }));
      }
    }

    function domToInlineTex(node) {
      let out = '';
      for (const ch of node.childNodes) {
        if (ch.nodeType === 3) {
          out += ch.nodeValue || '';
        } else if (ch.nodeType === 1) {
          if (ch.dataset && typeof ch.dataset.rawTex === 'string') {
            out += ch.dataset.rawTex;
          } else if (ch.dataset && ch.dataset.visCmd === 'textsc') {
            const inner = domToInlineTex(ch);
            out += inner ? `\\textsc{${inner}}` : '';
          } else if (ch.dataset && ch.dataset.visColor) {
            const inner = domToInlineTex(ch);
            out += inner ? `\\textcolor{${ch.dataset.visColor}}{${inner}}` : '';
          } else if (ch.tagName === 'BR') {
            out += '\n';
          } else if (ch.tagName === 'STRONG' || ch.tagName === 'B') {
            const inner = domToInlineTex(ch);
            out += inner ? `\\textbf{${inner}}` : '';
          } else if (ch.tagName === 'EM' || ch.tagName === 'I') {
            const inner = domToInlineTex(ch);
            out += inner ? `\\emph{${inner}}` : '';
          } else if (ch.tagName === 'U') {
            const inner = domToInlineTex(ch);
            out += inner ? `\\underline{${inner}}` : '';
          } else if (ch.tagName === 'CODE') {
            const inner = domToInlineTex(ch);
            out += inner ? `\\texttt{${inner}}` : '';
          } else if (ch.tagName === 'SUP') {
            const inner = domToInlineTex(ch);
            out += inner ? `\\textsuperscript{${inner}}` : '';
          } else if (ch.tagName === 'SUB') {
            const inner = domToInlineTex(ch);
            out += inner ? `\\textsubscript{${inner}}` : '';
          } else if (ch.tagName === 'DIV' || ch.tagName === 'P') {
            const inner = domToInlineTex(ch);
            out += (out && !out.endsWith('\n') ? '\n' : '') + inner;
          } else {
            out += domToInlineTex(ch);
          }
        }
      }
      return out;
    }

    function renderVisualBlockList(blocks, containerEl, editable) {
      for (const blk of blocks) {
        if (blk.kind === 'preamble') {
          const box = document.createElement('div');
          box.className = 'vis-preamble-box';
          const cnt = blk.endLine - blk.startLine + 1;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'vis-preamble-btn';
          btn.innerHTML = `<span>${T('Préambule', 'Preamble')} <span style="opacity:0.65;font-weight:400;">(${cnt} ${T('lignes', 'lines')})</span></span><span>▾</span>`;
          const ta = document.createElement('textarea');
          ta.className = 'vis-preamble-ed notranslate';
          ta.setAttribute('translate', 'no');
          ta.spellcheck = false;
          ta.readOnly = !editable;
          ta.value = blk.raw;
          ta.oninput = () => commitVisualBlock(blk, ta.value);
          btn.onclick = () => box.classList.toggle('expanded');
          box.append(btn, ta);
          containerEl.appendChild(box);
          continue;
        }

        if (blk.kind === 'pagebreak') {
          const div = document.createElement('div');
          div.className = 'vis-pagebreak';
          div.textContent = T('Saut de page', 'Page break');
          containerEl.appendChild(div);
          continue;
        }

        const wrap = document.createElement('div');
        wrap.className = 'vis-block';
        wrap.dataset.startLine = String(blk.startLine);
        wrap.addEventListener('focusin', () => { activeBlockRef = blk; });

        if (blk.kind === 'maketitle') {
          const card = document.createElement('div');
          card.className = 'vis-title-card';
          const mainT = document.createElement('div');
          mainT.className = 'vis-title-main';
          populateInlineRichDom(mainT, docMeta.title || T('Titre du document', 'Document Title'), null);
          card.appendChild(mainT);
          if (docMeta.author) {
            const au = document.createElement('div');
            au.className = 'vis-title-author';
            populateInlineRichDom(au, docMeta.author, null);
            card.appendChild(au);
          }
          if (docMeta.date) {
            const dt = document.createElement('div');
            dt.className = 'vis-title-date';
            dt.textContent = docMeta.date === '\\today' ? new Date().toLocaleDateString(isEn() ? 'en-US' : 'fr-FR', { dateStyle: 'long' }) : docMeta.date;
            card.appendChild(dt);
          }
          wrap.appendChild(card);
          containerEl.appendChild(wrap);
          continue;
        }

        if (blk.kind === 'toc') {
          const card = document.createElement('div');
          card.className = 'vis-toc-card';
          const title = document.createElement('div');
          title.className = 'vis-toc-title';
          title.textContent = blk.cmd === 'listoffigures' ? T('Table des figures', 'List of Figures')
            : (blk.cmd === 'listoftables' ? T('Liste des tableaux', 'List of Tables') : T('Table des matières', 'Table of Contents'));
          card.appendChild(title);
          const heads = allFlatBlocks.filter((x) => x.kind === 'heading' && /^(?:part|chapter|section|subsection|subsubsection)$/.test(x.cmd));
          if (!heads.length) {
            const none = document.createElement('div');
            none.style.cssText = 'color:var(--vis-muted);font-size:12px;';
            none.textContent = T('Les sections du document apparaîtront ici.', 'Document sections will appear here.');
            card.appendChild(none);
          } else {
            for (const hd of heads) {
              const b = document.createElement('button');
              b.type = 'button';
              b.className = 'vis-toc-item';
              const indent = hd.cmd === 'subsection' ? 14 : (hd.cmd === 'subsubsection' ? 28 : 0);
              b.style.paddingLeft = `${6 + indent}px`;
              b.textContent = hd.text.replace(/\\[a-zA-Z]+\{([^}]*)\}/g, '$1');
              b.onclick = () => {
                const targetEl = visDoc.querySelector(`[data-start-line="${hd.startLine}"]`);
                if (targetEl) targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
              };
              card.appendChild(b);
            }
          }
          wrap.appendChild(card);
          containerEl.appendChild(wrap);
          continue;
        }

        if (blk.kind === 'include_file') {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'vis-chip notranslate';
          chip.setAttribute('translate', 'no');
          chip.innerHTML = `<svg class="ui-ico" style="vertical-align:-2px;margin-right:4px;" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg><span>\\${esc(blk.cmd)}{${esc(blk.target)}}</span>`;
          chip.title = T('Cliquer pour ouvrir ce fichier', 'Click to open this file');
          chip.onclick = () => {
            const want = blk.target.endsWith('.tex') ? blk.target : `${blk.target}.tex`;
            const hit = (state.files || []).find((f) => f.path.toLowerCase() === want.toLowerCase() || f.path.toLowerCase().endsWith(`/${want.toLowerCase()}`));
            if (hit) openFile(hit.path);
            else toast(`${T('Fichier introuvable :', 'File not found:')} ${want}`, 3000);
          };
          wrap.appendChild(chip);
          containerEl.appendChild(wrap);
          continue;
        }

        if (blk.kind === 'standalone_img') {
          const card = document.createElement('div');
          card.className = 'vis-fig-card';
          const grid = document.createElement('div');
          grid.className = 'vis-fig-grid';
          grid.appendChild(createMediaPlaceholder(blk.path, blk.raw, (anchor) => {
            openInlinePop(anchor, {
              title: T('Image LaTeX', 'LaTeX Image'),
              value: blk.raw.trim(),
              onApply: (v) => { commitVisualBlock(blk, v); renderVisualEditor(); },
            });
          }));
          card.appendChild(grid);
          wrap.appendChild(card);
          containerEl.appendChild(wrap);
          continue;
        }

        if (blk.kind === 'container') {
          const fillContainerBody = (bodyEl) => {
            if (typeof blk.inlineBody === 'string') {
              const p = document.createElement('div');
              p.className = 'vis-para';
              p.contentEditable = editable ? 'true' : 'false';
              const sync = () => {
                commitVisualBlock(blk, `${blk.openPrefix || ''}${domToInlineTex(p)}${blk.closeSuffix || ''}`);
              };
              populateInlineRichDom(p, blk.inlineBody, sync);
              p.oninput = sync;
              bodyEl.appendChild(p);
            } else {
              renderVisualBlockList(blk.children, bodyEl, editable);
            }
          };
          if (blk.env === 'frame') {
            const card = document.createElement('div');
            card.className = 'vis-frame-card';
            const head = document.createElement('div');
            head.className = 'vis-frame-head';
            const pill = document.createElement('span');
            pill.className = 'vis-tag-pill notranslate';
            pill.setAttribute('translate', 'no');
            pill.style.marginBottom = '0';
            pill.textContent = 'Slide';
            const ft = document.createElement('div');
            ft.className = 'vis-frame-title';
            // If title is inside a child \frametitle, keep head compact
            const ftChild = blk.children.find((c) => c.kind === 'heading' && c.cmd === 'frametitle');
            if (blk.title) populateInlineRichDom(ft, blk.title, null);
            else if (ftChild) populateInlineRichDom(ft, ftChild.text, null);
            else ft.textContent = T('Diapositive', 'Slide');
            head.append(pill, ft);
            const body = document.createElement('div');
            body.className = 'vis-frame-body';
            const kids = ftChild && !blk.title ? blk.children.filter((c) => c !== ftChild) : blk.children;
            if (typeof blk.inlineBody === 'string') fillContainerBody(body);
            else renderVisualBlockList(kids, body, editable);
            card.append(head, body);
            wrap.appendChild(card);
            containerEl.appendChild(wrap);
            continue;
          }
          if (blk.env === 'columns' || blk.env === 'multicols') {
            const row = document.createElement('div');
            row.className = 'vis-columns-row';
            const hasColChildren = blk.children.some((c) => c.kind === 'container' && (c.env === 'column' || c.env === 'minipage'));
            const hasColCmd = !hasColChildren && blk.children.some((c) => c.kind === 'raw' && /^\\column\b/.test(c.raw.trim()));
            if (hasColChildren) {
              for (const ch of blk.children) {
                const colBox = document.createElement('div');
                colBox.className = 'vis-col-item';
                renderVisualBlockList(ch.kind === 'container' && (ch.env === 'column' || ch.env === 'minipage') ? ch.children : [ch], colBox, editable);
                row.appendChild(colBox);
              }
            } else if (hasColCmd) {
              let bucket = [];
              const flushBucket = () => {
                if (!bucket.length) return;
                const colBox = document.createElement('div');
                colBox.className = 'vis-col-item';
                renderVisualBlockList(bucket, colBox, editable);
                row.appendChild(colBox);
                bucket = [];
              };
              for (const ch of blk.children) {
                if (ch.kind === 'raw' && /^\\column\b/.test(ch.raw.trim())) { flushBucket(); continue; }
                bucket.push(ch);
              }
              flushBucket();
            } else {
              const colBox = document.createElement('div');
              colBox.className = 'vis-col-item';
              fillContainerBody(colBox);
              row.appendChild(colBox);
            }
            wrap.appendChild(row);
            containerEl.appendChild(wrap);
            continue;
          }
          if (ALIGN_ENVS.has(blk.env)) {
            const innerWrap = document.createElement('div');
            innerWrap.className = blk.env === 'center' ? 'vis-env-center' : '';
            const body = document.createElement('div');
            body.className = 'vis-env-body';
            if (blk.env === 'flushright') body.style.textAlign = 'right';
            fillContainerBody(body);
            innerWrap.appendChild(body);
            wrap.appendChild(innerWrap);
            containerEl.appendChild(wrap);
            continue;
          }
          // Callout / Theorem / Proof / Abstract / Block / Quote / Custom tcolorbox card
          const card = document.createElement('div');
          card.className = 'vis-env-card';
          card.style.setProperty('--env-accent', ENV_ACCENTS[blk.env] || 'var(--accent)');
          const head = document.createElement('div');
          head.className = 'vis-env-head';
          const niceName = blk.env.charAt(0).toUpperCase() + blk.env.slice(1);
          if (blk.title) {
            head.style.display = 'block';
            const prefix = document.createElement('span');
            prefix.textContent = `${niceName} — `;
            const titleSpan = document.createElement('span');
            populateInlineRichDom(titleSpan, blk.title, null);
            head.append(prefix, titleSpan);
          } else {
            head.textContent = niceName;
          }
          const body = document.createElement('div');
          body.className = 'vis-env-body';
          fillContainerBody(body);
          card.append(head, body);
          wrap.appendChild(card);
          containerEl.appendChild(wrap);
          continue;
        }

        if (blk.kind === 'code_block') {
          const card = document.createElement('div');
          card.className = 'vis-code-card';
          const head = document.createElement('div');
          head.className = 'vis-code-head notranslate';
          head.setAttribute('translate', 'no');
          head.textContent = blk.env;
          const pre = document.createElement('pre');
          pre.className = 'vis-code-pre notranslate';
          pre.setAttribute('translate', 'no');
          pre.contentEditable = editable ? 'true' : 'false';
          const escE = blk.env.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const openM = blk.raw.match(new RegExp(`^\\s*\\\\begin\\{${escE}\\}(?:\\[[^\\]]*\\])?(?:\\{[^}]*\\})?\\n?`));
          const closeRe = new RegExp(`\\n?\\s*\\\\end\\{${escE}\\}\\s*$`);
          const openPrefix = openM ? openM[0] : `\\begin{${blk.env}}\n`;
          const innerCode = blk.raw.slice(openPrefix.length).replace(closeRe, '');
          pre.textContent = innerCode;
          pre.oninput = () => commitVisualBlock(blk, `${openPrefix}${pre.textContent || ''}\n\\end{${blk.env}}`);
          card.append(head, pre);
          wrap.appendChild(card);
          containerEl.appendChild(wrap);
          continue;
        }

        if (blk.kind === 'heading') {
          const pill = document.createElement('span');
          pill.className = 'vis-tag-pill notranslate';
          pill.setAttribute('translate', 'no');
          pill.textContent = `\\${blk.cmd}${blk.star}`;
          const h = document.createElement('div');
          h.className = `vis-heading vis-h-${blk.cmd}`;
          h.contentEditable = editable ? 'true' : 'false';
          const syncHeading = () => {
            const nextTxt = domToInlineTex(h).replace(/\n+/g, ' ');
            commitVisualBlock(blk, `${blk.indent}\\${blk.cmd}${blk.star}${blk.opt}{${nextTxt}}`);
          };
          populateInlineRichDom(h, blk.text, syncHeading);
          h.oninput = syncHeading;
          h.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); h.blur(); } };
          wrap.append(pill, h);
          containerEl.appendChild(wrap);
          continue;
        }

        if (blk.kind === 'math_block') {
          const card = document.createElement('div');
          card.className = 'vis-math-block';
          const topRow = document.createElement('div');
          topRow.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;';
          topRow.innerHTML = `<span class="vis-tag-pill notranslate" translate="no">${esc(blk.env)}</span><span style="font-family:var(--font-ui);font-size:11px;color:var(--vis-muted);">${T('Cliquer pour modifier', 'Click to edit')}</span>`;
          const prev = document.createElement('div');
          prev.className = 'vis-math-render notranslate';
          prev.setAttribute('translate', 'no');
          prev.textContent = blk.math;
          const editBox = document.createElement('div');
          editBox.className = 'vis-math-edit-box';
          const ta = document.createElement('textarea');
          ta.className = 'notranslate';
          ta.setAttribute('translate', 'no');
          ta.spellcheck = false;
          ta.readOnly = !editable;
          ta.value = blk.raw;
          let liveT = null;
          const renderEq = async (source) => {
            if (typeof window.lncRenderMathSvg !== 'function') return;
            let body = source.trim();
            if (body.startsWith('\\[')) body = body.replace(/^\\\[/, '').replace(/\\\]$/, '').trim();
            else if (body.startsWith('$$')) body = body.replace(/^\$\$/, '').replace(/\$\$$/, '').trim();
            try {
              const svg = await window.lncRenderMathSvg(body, true);
              if (prev.isConnected && svg) prev.innerHTML = svg;
            } catch (_) {}
          };
          ta.oninput = () => {
            commitVisualBlock(blk, ta.value);
            clearTimeout(liveT);
            liveT = setTimeout(() => renderEq(ta.value), 160);
          };
          ta.onclick = (ev) => ev.stopPropagation();
          editBox.appendChild(ta);
          card.onclick = () => {
            card.classList.toggle('editing');
            if (card.classList.contains('editing') && editable) ta.focus();
          };
          card.append(topRow, prev, editBox);
          wrap.appendChild(card);
          containerEl.appendChild(wrap);
          renderEq(blk.raw);
          continue;
        }

        if (blk.kind === 'list') {
          const listEl = document.createElement(blk.env === 'enumerate' ? 'ol' : 'ul');
          listEl.className = 'vis-list';
          const inner = blk.raw.replace(/^[\s\S]*?\\begin\{(?:itemize|enumerate|description)\}(?:\[[^\]]*\])?/, '').replace(/\\end\{(?:itemize|enumerate|description)\}[\s\S]*$/, '');
          const itemParts = inner.split(/\\item\b/).slice(1).map((s) => s.trim());
          const itemsData = itemParts.length ? itemParts : [''];
          const syncList = () => {
            const lis = Array.from(listEl.querySelectorAll('li'));
            const body = lis.map((li) => `  \\item ${domToInlineTex(li).trim()}`).join('\n');
            commitVisualBlock(blk, `\\begin{${blk.env}}\n${body}\n\\end{${blk.env}}`);
          };
          const addLi = (txt) => {
            const li = document.createElement('li');
            li.contentEditable = editable ? 'true' : 'false';
            populateInlineRichDom(li, txt, syncList);
            li.oninput = syncList;
            listEl.appendChild(li);
            return li;
          };
          itemsData.forEach(addLi);
          wrap.appendChild(listEl);
          if (editable) {
            const addBtn = document.createElement('button');
            addBtn.type = 'button';
            addBtn.className = 'vis-add-item-btn';
            addBtn.textContent = `+ ${T('Ajouter un élément', 'Add item')}`;
            addBtn.onclick = () => { const li = addLi(''); syncList(); li.focus(); };
            wrap.appendChild(addBtn);
          }
          containerEl.appendChild(wrap);
          continue;
        }

        if (blk.kind === 'figure') {
          const card = document.createElement('div');
          card.className = 'vis-fig-card';
          const noCmtRaw = blk.raw.replace(/(^|[^\\])%[^\n]*/g, '$1');
          const incRe = /\\(?:includegraphics\*?|insererImage|includesvg|includeinkscape|overpic|sceau|logo)\s*(?:\[[\s\S]*?\])?\s*\{([^}]+)\}/g;
          const incMatches = [];
          const seenPaths = new Set();
          const pushImg = (full, rawP) => {
            const p = String(rawP || '').trim();
            if (!p) return;
            const key = p.replace(/^["']|["']$/g, '').replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '').toLowerCase();
            if (seenPaths.has(key)) return;
            seenPaths.add(key);
            incMatches.push({ full, path: p });
          };
          let im;
          while ((im = incRe.exec(noCmtRaw)) !== null) pushImg(im[0], im[1]);
          // Fallback for custom figure macros (e.g. \safeimg{...}, \myfig{...}, \IfFileExists{figures/x.png}{...})
          if (!incMatches.length) {
            const mediaBaseSet = new Set(
              (state.files || [])
                .filter((f) => f.isImage || IMG_EXT_RE.test(f.path) || PDF_EXT_RE.test(f.path))
                .flatMap((f) => {
                  const fl = f.path.toLowerCase();
                  const fb = fl.split('/').pop();
                  return [fl, fb, fl.replace(/\.[^.]+$/, ''), fb.replace(/\.[^.]+$/, '')];
                })
            );
            const anyArgRe = /\\([a-zA-Z@]+\*?)\s*(?:\[[\s\S]*?\])?\s*\{([^{}\n]{2,180})\}/g;
            let am;
            while ((am = anyArgRe.exec(noCmtRaw)) !== null) {
              const cmd = am[1].toLowerCase();
              if (cmd === 'begin' || cmd === 'end' || cmd === 'caption' || cmd === 'label' || cmd === 'ref' || cmd === 'eqref' || cmd === 'cite' || cmd === 'centering') continue;
              const val = am[2].trim();
              const norm = val.replace(/^["']|["']$/g, '').replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '').toLowerCase();
              const base = norm.split('/').pop();
              if (IMG_EXT_RE.test(norm) || PDF_EXT_RE.test(norm) || mediaBaseSet.has(norm) || mediaBaseSet.has(base)) {
                pushImg(am[0], val);
              }
            }
          }
          // Extract outer caption (last \caption in figure if subfigures also have captions)
          const capMatches = [...blk.raw.matchAll(/\\caption(?:\[[^\]]*\])?\{/g)];
          const lastCapM = capMatches.length ? capMatches[capMatches.length - 1] : null;
          const capGrp = lastCapM ? readBraceArg(blk.raw, lastCapM.index + lastCapM[0].length - 1) : null;
          const lblM = blk.raw.match(/\\label\{([^}]*)\}/);

          const grid = document.createElement('div');
          grid.className = 'vis-fig-grid';
          if (incMatches.length) {
            for (const item of incMatches) {
              grid.appendChild(createMediaPlaceholder(item.path, item.full, (anchor) => {
                openInlinePop(anchor, {
                  title: '\\includegraphics',
                  value: item.full,
                  onApply: (v) => {
                    commitVisualBlock(blk, blk.raw.replace(item.full, v));
                    renderVisualEditor();
                  },
                });
              }));
            }
          } else {
            const ph = document.createElement('div');
            ph.className = 'vis-fig-missing';
            ph.textContent = T('Figure (aucune image \\includegraphics)', 'Figure (no \\includegraphics)');
            grid.appendChild(ph);
          }
          card.appendChild(grid);

          const capEl = document.createElement('div');
          capEl.className = 'vis-fig-caption';
          capEl.contentEditable = editable ? 'true' : 'false';
          const syncCap = () => {
            const nextCap = domToInlineTex(capEl).replace(/\n+/g, ' ');
            const escFigEnv = blk.env.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const updated = lastCapM && capGrp
              ? blk.raw.slice(0, lastCapM.index + lastCapM[0].length) + nextCap + blk.raw.slice(capGrp.end - 1)
              : blk.raw.replace(new RegExp(`\\\\end\\{${escFigEnv}\\}`), `  \\caption{${nextCap}}\n\\end{${blk.env}}`);
            commitVisualBlock(blk, updated);
          };
          populateInlineRichDom(capEl, capGrp ? capGrp.content : T('Légende de la figure', 'Figure caption'), syncCap);
          capEl.oninput = syncCap;
          card.appendChild(capEl);
          if (lblM) {
            const chip = document.createElement('span');
            chip.className = 'vis-chip vis-chip-label notranslate';
            chip.setAttribute('translate', 'no');
            chip.textContent = `# ${lblM[1]}`;
            card.appendChild(chip);
          }
          wrap.appendChild(card);
          containerEl.appendChild(wrap);
          continue;
        }

        if (blk.kind === 'table') {
          const tabM = blk.raw.match(/(\\begin\{(?:tabular\*?|tabularx|longtable)\}[\s\S]*?\{[^}]*\})([\s\S]*?)(\\end\{(?:tabular\*?|tabularx|longtable)\})/);
          if (tabM) {
            const box = document.createElement('div');
            box.className = 'vis-table-wrap';
            const bodyLines = tabM[2].split('\n').map((l) => l.trim()).filter(Boolean);
            const dataRows = bodyLines.filter((l) => !/^\\(?:hline|toprule|midrule|bottomrule|cline\b|cmidrule\b|endhead|endfirsthead|endfoot|endlastfoot)/.test(l));
            const tbl = document.createElement('table');
            tbl.className = 'vis-table';
            const parsedRows = dataRows.map((l) => l.replace(/\\\\.*$/, '').split('&').map((c) => c.trim()));
            const syncTable = () => {
              const trs = Array.from(tbl.querySelectorAll('tr'));
              const rebuilt = trs.map((tr) => '    ' + Array.from(tr.querySelectorAll('td')).map((td) => domToInlineTex(td).trim()).join(' & ') + ' \\\\').join('\n');
              const nextBlock = `${tabM[1]}\n    \\hline\n${rebuilt}\n    \\hline\n  ${tabM[3]}`;
              const nextRaw = blk.raw.replace(tabM[0], nextBlock);
              tabM[0] = nextBlock;
              commitVisualBlock(blk, nextRaw);
            };
            const addRow = (cells) => {
              const tr = document.createElement('tr');
              for (const cell of cells) {
                const td = document.createElement('td');
                td.contentEditable = editable ? 'true' : 'false';
                populateInlineRichDom(td, cell, syncTable);
                td.oninput = syncTable;
                tr.appendChild(td);
              }
              tbl.appendChild(tr);
            };
            for (const rCells of parsedRows) addRow(rCells);
            box.appendChild(tbl);
            if (editable) {
              const acts = document.createElement('div');
              acts.className = 'vis-table-acts';
              const btnR = document.createElement('button');
              btnR.type = 'button'; btnR.className = 'vis-add-item-btn';
              btnR.textContent = `+ ${T('Ligne', 'Row')}`;
              btnR.onclick = () => {
                const cols = (tbl.rows[0] ? tbl.rows[0].cells.length : 3);
                addRow(Array(cols).fill(''));
                syncTable();
              };
              const btnC = document.createElement('button');
              btnC.type = 'button'; btnC.className = 'vis-add-item-btn';
              btnC.textContent = `+ ${T('Colonne', 'Column')}`;
              btnC.onclick = () => {
                Array.from(tbl.rows).forEach((tr) => {
                  const td = document.createElement('td');
                  td.contentEditable = 'true';
                  td.oninput = syncTable;
                  tr.appendChild(td);
                });
                syncTable();
              };
              acts.append(btnR, btnC);
              box.appendChild(acts);
            }
            const capM = blk.raw.match(/\\caption(?:\[[^\]]*\])?\{/);
            const capGrp = capM ? readBraceArg(blk.raw, capM.index + capM[0].length - 1) : null;
            if (capM && capGrp) {
              const capEl = document.createElement('div');
              capEl.className = 'vis-fig-caption';
              capEl.style.marginTop = '6px';
              capEl.contentEditable = editable ? 'true' : 'false';
              const syncCap = () => {
                const nextCap = domToInlineTex(capEl).replace(/\n+/g, ' ');
                const updated = blk.raw.slice(0, capM.index + capM[0].length) + nextCap + blk.raw.slice(capGrp.end - 1);
                commitVisualBlock(blk, updated);
              };
              populateInlineRichDom(capEl, capGrp.content, syncCap);
              capEl.oninput = syncCap;
              box.appendChild(capEl);
            }
            wrap.appendChild(box);
            containerEl.appendChild(wrap);
            continue;
          }
        }

        if (blk.kind === 'comment') {
          const c = document.createElement('div');
          c.className = 'vis-comment';
          c.contentEditable = editable ? 'true' : 'false';
          c.textContent = blk.raw;
          c.oninput = () => commitVisualBlock(blk, c.textContent || '');
          wrap.appendChild(c);
          containerEl.appendChild(wrap);
          continue;
        }

        if (blk.kind === 'raw') {
          const box = document.createElement('div');
          box.className = 'vis-raw-box notranslate';
          box.setAttribute('translate', 'no');
          box.contentEditable = editable ? 'true' : 'false';
          box.textContent = blk.raw;
          box.oninput = () => commitVisualBlock(blk, box.textContent || '');
          wrap.appendChild(box);
          containerEl.appendChild(wrap);
          continue;
        }

        const p = document.createElement('div');
        p.className = 'vis-para';
        p.contentEditable = editable ? 'true' : 'false';
        const syncPara = () => commitVisualBlock(blk, domToInlineTex(p));
        populateInlineRichDom(p, blk.raw, syncPara);
        p.oninput = syncPara;
        wrap.appendChild(p);
        containerEl.appendChild(wrap);
      }
    }

    function renderVisualEditor() {
      if (viewMode !== 'visual') return;
      const editable = canWrite();
      curBlocks = parseLatexToVisualBlocks(ed.value || '');
      visDoc.innerHTML = '';

      if (!curBlocks.length) {
        const empty = document.createElement('div');
        empty.className = 'vis-block';
        const p = document.createElement('div');
        p.className = 'vis-para';
        p.contentEditable = editable ? 'true' : 'false';
        p.oninput = () => {
          visualDirtyLock = true;
          ed.value = domToInlineTex(p);
          ed.dispatchEvent(new Event('input', { bubbles: true }));
          visualDirtyLock = false;
        };
        empty.appendChild(p);
        visDoc.appendChild(empty);
        return;
      }
      renderVisualBlockList(curBlocks, visDoc, editable);
    }

    const segWrap = $('ed-mode-seg');
    const segThumb = $('ed-seg-thumb');
    function syncSegThumb(animate) {
      if (!segWrap || !segThumb) return;
      const activeBtn = viewMode === 'visual' ? btnVis : btnCode;
      if (!activeBtn || !activeBtn.offsetWidth) return;
      if (!animate) segThumb.classList.add('no-anim');
      segWrap.classList.add('has-thumb');
      segThumb.style.width = `${activeBtn.offsetWidth}px`;
      segThumb.style.transform = `translate3d(${activeBtn.offsetLeft}px, 0, 0)`;
      if (!animate) {
        void segThumb.offsetWidth;
        segThumb.classList.remove('no-anim');
      }
    }
    if (segWrap && typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => syncSegThumb(false)).observe(segWrap);
    }
    requestAnimationFrame(() => syncSegThumb(false));

    function setEditorViewMode(nextMode) {
      if (nextMode === 'visual') {
        if (!isTexFile(state.activeFile)) {
          toast(T('Le mode Visuel est disponible pour les fichiers .tex.', 'Visual mode is available for .tex files.'), 3200);
          return;
        }
        viewMode = 'visual';
        btnCode.classList.remove('active'); btnCode.setAttribute('aria-selected', 'false');
        btnVis.classList.add('active'); btnVis.setAttribute('aria-selected', 'true');
        syncSegThumb(true);
        codeShell.style.display = 'none';
        visShell.classList.add('open');
        requestAnimationFrame(() => renderVisualEditor());
      } else {
        viewMode = 'code';
        btnVis.classList.remove('active'); btnVis.setAttribute('aria-selected', 'false');
        btnCode.classList.add('active'); btnCode.setAttribute('aria-selected', 'true');
        syncSegThumb(true);
        closeInlinePop();
        visShell.classList.remove('open');
        if ($('img-view') && $('img-view').style.display !== 'flex') {
          codeShell.style.display = 'block';
          requestAnimationFrame(() => renderWebEditor());
        }
      }
    }

    btnCode.onclick = () => setEditorViewMode('code');
    btnVis.onclick = () => setEditorViewMode('visual');
    window.lncSetCodeViewMode = () => { if (viewMode === 'visual') setEditorViewMode('code'); };

    window.lncHandleVisualFormat = (action, val) => {
      if (viewMode !== 'visual' || !canWrite()) return false;
      if (action === 'bold' || action === 'italic') {
        const active = document.activeElement;
        if (active && visDoc.contains(active) && active.isContentEditable) {
          try { document.execCommand(action); } catch (_) {}
          active.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        }
        return true;
      }
      const snippet = action === 'heading' ? `\n\\${val}{${T('Nouveau titre', 'New heading')}}\n` : String(val || '');
      if (!snippet) return true;
      const lines = ed.value.replace(/\r\n/g, '\n').split('\n');
      let insertAt = lines.length;
      if (activeBlockRef && typeof activeBlockRef.endLine === 'number') {
        insertAt = activeBlockRef.endLine + 1;
      } else {
        const endIdx = lines.findIndex((l) => /\\end\{document\}/.test(l));
        if (endIdx >= 0) insertAt = endIdx;
      }
      lines.splice(insertAt, 0, ...snippet.trim().split('\n'), '');
      ed.value = lines.join('\n');
      ed.dispatchEvent(new Event('input', { bubbles: true }));
      renderVisualEditor();
      return true;
    };

    window.lncOnVisualFileSwitch = (filePath) => {
      if (viewMode === 'visual') {
        if (isTexFile(filePath)) {
          codeShell.style.display = 'none';
          visShell.classList.add('open');
          renderVisualEditor();
        } else {
          setEditorViewMode('code');
        }
      }
    };

    window.lncRefreshVisualIfOpen = (force = false) => {
      if (viewMode !== 'visual' || visualDirtyLock) return;
      if (force || !visDoc.contains(document.activeElement)) renderVisualEditor();
    };
  })();

  // --- 7 Minimalist Productivity Features (Word/Page Count, Gutter Errors, \cite/\ref Autocomplete, Image & Table Paste, Project Search, DOI Import) ---
  let wordCountTimer = null;
  function countLatexWords(text) {
    if (!text) return 0;
    const bodyMatch = text.match(/\\begin\{document\}([\s\S]*?)(?:\\end\{document\}|$)/);
    let s = bodyMatch ? bodyMatch[1] : text;
    s = s.replace(/(^|[^\\])%[^\n]*/g, '$1 ');
    s = s.replace(/\\(?:usepackage|documentclass|bibliographystyle|bibliography|label|ref|eqref|cite[a-z]*|graphicspath|includegraphics|hspace|vspace|definecolor|newcommand|renewcommand|setlength|input|include)(?:\[[^\]]*\])?\{[^}]*\}/g, ' ');
    s = s.replace(/\\[a-zA-Z@]+\*?/g, ' ');
    s = s.replace(/[{}[\]$\\^_~&]+/g, ' ');
    const words = s.trim().match(/[A-Za-zÀ-ÖØ-öø-ÿ0-9]+(?:['’-][A-Za-zÀ-ÖØ-öø-ÿ0-9]+)*/g);
    return words ? words.length : 0;
  }
  function countPdfWords() {
    if (!(state.pdfPageTexts instanceof Map) || !state.pdfPageTexts.size) return null;
    let total = 0;
    for (const items of state.pdfPageTexts.values()) {
      if (!Array.isArray(items) || !items.length) continue;
      const joined = items.map((it) => it.str || '').join(' ');
      const m = joined.match(/[A-Za-zÀ-ÖØ-öø-ÿ0-9]+(?:['’-][A-Za-zÀ-ÖØ-öø-ÿ0-9]+)*/g);
      if (m) total += m.length;
    }
    return total;
  }
  function updateWordPageCount() {
    const el = $('ed-word-page-count');
    if (!el) return;
    const isEn = typeof uiLang !== 'undefined' && uiLang === 'en';
    const ed = $('code-editor');
    const isTex = Boolean(state.activeFile && /\.(tex|md|txt)$/i.test(state.activeFile));
    const parts = [];
    const pdfWc = countPdfWords();
    if (pdfWc !== null) {
      const fmt = pdfWc.toLocaleString(isEn ? 'en-US' : 'fr-FR');
      parts.push(isEn ? `${fmt} words` : `${fmt} mots`);
      el.title = isEn ? 'Word and page count from the compiled PDF' : 'Nombre de mots et de pages du PDF compilé';
    } else if (ed && isTex) {
      const wc = countLatexWords(ed.value || '');
      const fmt = wc.toLocaleString(isEn ? 'en-US' : 'fr-FR');
      parts.push(isEn ? `${fmt} words` : `${fmt} mots`);
      el.title = isEn ? 'Estimated word count from LaTeX source' : 'Nombre de mots estimé depuis le code LaTeX';
    }
    if (state.pdfNumPages > 0) {
      parts.push(`${state.pdfNumPages} p.`);
    }
    el.textContent = parts.join(' · ');
    el.style.display = parts.length ? 'inline' : 'none';
  }
  function scheduleWordPageCount() {
    clearTimeout(wordCountTimer);
    wordCountTimer = setTimeout(updateWordPageCount, 350);
  }

  // --- Lossless Code Folding (\section, \subsection, \begin{frame|table|figure|equation|align}) ---
  state.foldedBlocks = new Map();
  let foldSeq = 1;
  const FOLD_ENV_RE = /^\s*\\begin\{(frame|table|figure|align\*?|equation\*?|itemize|enumerate|tabular)\}/;
  const FOLD_SEC_RE = /^\s*\\(section|subsection|subsubsection)\*?\{/;
  function isFoldableLatexLine(line) {
    return FOLD_SEC_RE.test(line) || FOLD_ENV_RE.test(line);
  }
  function unfoldText(txt) {
    if (!txt || !(state.foldedBlocks instanceof Map) || !state.foldedBlocks.size) return txt;
    let out = txt;
    for (let guard = 0; guard < 12; guard++) {
      let changed = false;
      out = out.replace(/  % ▸\[FOLD:(f\d+):\d+L\]/g, (full, id) => {
        const entry = state.foldedBlocks.get(id);
        if (!entry) return full;
        changed = true;
        return '\n' + entry.hidden;
      });
      if (!changed) break;
    }
    return out;
  }
  function getEditorFullText() {
    const ed = $('code-editor');
    return unfoldText(ed ? (ed.value || '') : '');
  }
  function findFoldEndLine(lines, startIdx) {
    const first = lines[startIdx] || '';
    const envM = first.match(FOLD_ENV_RE);
    if (envM) {
      const env = envM[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const openRe = new RegExp(`\\\\begin\\{${env}\\}`);
      const closeRe = new RegExp(`\\\\end\\{${env}\\}`);
      let depth = 0;
      for (let i = startIdx; i < lines.length; i++) {
        if (openRe.test(lines[i])) depth++;
        if (closeRe.test(lines[i])) {
          depth--;
          if (depth <= 0) return i;
        }
      }
      return -1;
    }
    const secM = first.match(FOLD_SEC_RE);
    if (secM) {
      const rank = secM[1] === 'section' ? 1 : secM[1] === 'subsection' ? 2 : 3;
      for (let i = startIdx + 1; i < lines.length; i++) {
        if (/^\s*\\end\{document\}/.test(lines[i])) return i - 1;
        const nextSec = lines[i].match(FOLD_SEC_RE);
        if (nextSec) {
          const nextRank = nextSec[1] === 'section' ? 1 : nextSec[1] === 'subsection' ? 2 : 3;
          if (nextRank <= rank) return i - 1;
        }
      }
      return lines.length - 1;
    }
    return -1;
  }
  function toggleFoldAtLine(lineNum) {
    const ed = $('code-editor');
    if (!ed) return;
    const lines = (ed.value || '').split('\n');
    const idx = lineNum - 1;
    if (idx < 0 || idx >= lines.length) return;
    const line = lines[idx];
    const m = line.match(/  % ▸\[FOLD:(f\d+):\d+L\]\s*$/);
    const shell = _shellEl || $('code-shell');
    const prevScroll = shell ? shell.scrollTop : 0;
    if (m) {
      // Unfold
      const entry = state.foldedBlocks.get(m[1]);
      if (!entry) return;
      const cleanHeader = line.replace(/  % ▸\[FOLD:f\d+:\d+L\]\s*$/, '');
      const restored = entry.hidden.split('\n');
      lines.splice(idx, 1, cleanHeader, ...restored);
      state.foldedBlocks.delete(m[1]);
    } else {
      // Fold
      const endIdx = findFoldEndLine(lines, idx);
      if (endIdx <= idx) return;
      const hiddenLines = lines.slice(idx + 1, endIdx + 1);
      const id = `f${foldSeq++}`;
      state.foldedBlocks.set(id, { hidden: hiddenLines.join('\n'), lineCount: hiddenLines.length });
      lines.splice(idx, endIdx - idx + 1, `${line}  % ▸[FOLD:${id}:${hiddenLines.length}L]`);
    }
    ed.value = lines.join('\n');
    renderWebEditor();
    if (shell) shell.scrollTop = prevScroll;
  }

  if ($('code-gutter')) {
    $('code-gutter').addEventListener('click', (ev) => {
      const revDot = ev.target && ev.target.closest ? ev.target.closest('.rev-gut-dot') : null;
      if (revDot) {
        ev.stopPropagation();
        const ln = parseInt(revDot.dataset.revLine || '0', 10);
        if (ln > 0 && typeof window.lncFocusReviewLine === 'function') window.lncFocusReviewLine(ln);
        return;
      }
      const revAdd = ev.target && ev.target.closest ? ev.target.closest('.rev-gut-add') : null;
      if (revAdd) {
        ev.stopPropagation();
        const ln = parseInt(revAdd.dataset.revAddLine || '0', 10);
        if (ln > 0 && typeof window.lncComposeReviewLine === 'function') window.lncComposeReviewLine(ln, true);
        return;
      }
      const fBtn = ev.target && ev.target.closest ? ev.target.closest('.fold-btn') : null;
      if (fBtn) {
        ev.stopPropagation();
        const ln = parseInt(fBtn.dataset.foldLine || '0', 10);
        if (ln > 0) toggleFoldAtLine(ln);
        return;
      }
      const studio = $('studio-shell');
      if (studio && studio.classList.contains('in-review')) {
        const gl = ev.target && ev.target.closest ? ev.target.closest('.gl') : null;
        if (gl) {
          const ln = parseInt(gl.dataset.line || '0', 10);
          if (ln > 0 && typeof window.lncComposeReviewLine === 'function') {
            window.lncComposeReviewLine(ln, true);
            return;
          }
        }
      }
      const row = ev.target && ev.target.closest ? ev.target.closest('.gl.has-err') : null;
      if (!row) return;
      const ln = parseInt(row.dataset.errLine || '0', 10);
      if (ln > 0) jumpWebToLine(ln);
      const msg = row.getAttribute('title');
      if (msg) toast(`Ligne ${ln} : ${msg.split('\n')[0]}`, 4500);
    });
  }

  // --- Smart \cite{...} / \parencite{...} & \ref{...} Autocomplete ---
  let acState = null; // { mode, startIdx, endIdx, items, activeIdx }
  let bibPrefetchPromise = null;
  async function prefetchBibFilesForAutocomplete() {
    if (!state.activeRepo || !state.files) return;
    const bibs = state.files.filter((f) => !f.isImage && /\.bib$/i.test(f.path));
    const texs = state.files.filter((f) => !f.isImage && /\.tex$/i.test(f.path)).slice(0, 12);
    const targets = [...bibs, ...texs];
    let loadedAny = false;
    await Promise.all(targets.map(async (f) => {
      if (state.fileCache.has(f.path)) return;
      try {
        const blob = await gh(`${repoApi(state.activeRepo)}/git/blobs/${f.sha}`);
        const rawB64 = String(blob.json.content || '').replace(/\s+/g, '');
        state.fileCache.set(f.path, { sha: f.sha, text: b64ToUtf8(rawB64) });
        loadedAny = true;
      } catch (_) {}
    }));
    if (loadedAny) updateEditorAutocomplete();
  }
  function collectBibEntries() {
    const out = [];
    const seen = new Set();
    const parseBib = (raw) => {
      if (!raw) return;
      const txt = String(raw).replace(/\r\n/g, '\n');
      const re = /@[a-zA-Z]+\s*\{\s*([^,\s{}]+)\s*,([\s\S]*?)(?=\n\s*@|$)/g;
      let m;
      while ((m = re.exec(txt))) {
        const key = m[1].trim();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        const body = m[2] || '';
        const authM = body.match(/author\s*=\s*[{"]([^}"]+)/i);
        const yearM = body.match(/year\s*=\s*[{"]?(\d{4})/i);
        const titleM = body.match(/title\s*=\s*[{"]([^}"]+)/i);
        const author = authM ? authM[1].split(/\s+and\s+/i)[0].split(',')[0].replace(/[{}]/g, '').trim() : '';
        const year = yearM ? yearM[1] : '';
        const title = titleM ? titleM[1].replace(/[{}]/g, '').trim() : '';
        const meta = [author, year, title].filter(Boolean).join(' · ');
        out.push({ key, meta });
      }
    };
    if (state.activeFile && state.activeFile.toLowerCase().endsWith('.bib')) {
      parseBib($('code-editor') ? $('code-editor').value : '');
    }
    for (const [p, entry] of state.fileCache.entries()) {
      if (p.toLowerCase().endsWith('.bib') && entry && entry.text) parseBib(entry.text);
    }
    return out;
  }
  function collectLatexLabels() {
    const out = [];
    const seen = new Set();
    const parseTex = (txt, filePath) => {
      if (!txt) return;
      const re = /\\label\{([^}\n]+)\}/g;
      let m;
      while ((m = re.exec(txt))) {
        const key = m[1].trim();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push({ key, meta: filePath.split('/').pop() || filePath });
      }
    };
    if (state.activeFile && state.activeFile.toLowerCase().endsWith('.tex')) {
      parseTex($('code-editor') ? $('code-editor').value : '', state.activeFile);
    }
    for (const [p, entry] of state.fileCache.entries()) {
      if (p.toLowerCase().endsWith('.tex') && entry && entry.text) parseTex(entry.text, p);
    }
    return out;
  }
  function hideEditorAutocomplete() {
    acState = null;
    const pop = $('ed-ac-pop');
    if (pop) { pop.classList.remove('open'); pop.innerHTML = ''; }
  }
  const LATEX_CMD_SNIPPETS = [
    { key: '\\section{}', insert: '\\section{$0}', meta: 'Section' },
    { key: '\\subsection{}', insert: '\\subsection{$0}', meta: 'Sous-section' },
    { key: '\\subsubsection{}', insert: '\\subsubsection{$0}', meta: 'Sous-sous-section' },
    { key: '\\textbf{}', insert: '\\textbf{$0}', meta: 'Gras' },
    { key: '\\textit{}', insert: '\\textit{$0}', meta: 'Italique' },
    { key: '\\emph{}', insert: '\\emph{$0}', meta: 'Emphase' },
    { key: '\\underline{}', insert: '\\underline{$0}', meta: 'Souligné' },
    { key: '\\cite{}', insert: '\\cite{$0}', meta: 'Citation BibTeX' },
    { key: '\\parencite{}', insert: '\\parencite{$0}', meta: 'Citation parenthèses' },
    { key: '\\textcite{}', insert: '\\textcite{$0}', meta: 'Citation dans le texte' },
    { key: '\\ref{}', insert: '\\ref{$0}', meta: 'Référence croisée' },
    { key: '\\eqref{}', insert: '\\eqref{$0}', meta: 'Référence équation' },
    { key: '\\label{}', insert: '\\label{$0}', meta: 'Étiquette' },
    { key: '\\caption{}', insert: '\\caption{$0}', meta: 'Légende' },
    { key: '\\includegraphics', insert: '\\includegraphics[width=0.7\\textwidth]{$0}', meta: 'Image' },
    { key: '\\insererImage', insert: '\\insererImage{$0}{Légende}{fig:}', meta: 'Image (ULB)' },
    { key: '\\frac{}{}', insert: '\\frac{$0}{}', meta: 'Fraction' },
    { key: '\\sqrt{}', insert: '\\sqrt{$0}', meta: 'Racine carrée' },
    { key: '\\sum_{}^{}', insert: '\\sum_{$0}^{}', meta: 'Somme' },
    { key: '\\int_{}^{}', insert: '\\int_{$0}^{}', meta: 'Intégrale' },
    { key: '\\partial', insert: '\\partial', meta: 'Dérivée partielle ∂' },
    { key: '\\nabla', insert: '\\nabla', meta: 'Gradient ∇' },
    { key: '\\alpha', insert: '\\alpha', meta: 'α' },
    { key: '\\beta', insert: '\\beta', meta: 'β' },
    { key: '\\gamma', insert: '\\gamma', meta: 'γ' },
    { key: '\\delta', insert: '\\delta', meta: 'δ' },
    { key: '\\Delta', insert: '\\Delta', meta: 'Δ' },
    { key: '\\epsilon', insert: '\\epsilon', meta: 'ε' },
    { key: '\\theta', insert: '\\theta', meta: 'θ' },
    { key: '\\lambda', insert: '\\lambda', meta: 'λ' },
    { key: '\\mu', insert: '\\mu', meta: 'μ' },
    { key: '\\pi', insert: '\\pi', meta: 'π' },
    { key: '\\rho', insert: '\\rho', meta: 'ρ' },
    { key: '\\sigma', insert: '\\sigma', meta: 'σ' },
    { key: '\\omega', insert: '\\omega', meta: 'ω' },
    { key: '\\Omega', insert: '\\Omega', meta: 'Ω' },
    { key: '\\infty', insert: '\\infty', meta: '∞' },
    { key: '\\approx', insert: '\\approx', meta: '≈' },
    { key: '\\neq', insert: '\\neq', meta: '≠' },
    { key: '\\leq', insert: '\\leq', meta: '≤' },
    { key: '\\geq', insert: '\\geq', meta: '≥' },
    { key: '\\times', insert: '\\times', meta: '×' },
    { key: '\\cdot', insert: '\\cdot', meta: '·' },
    { key: '\\to', insert: '\\to', meta: '→' },
    { key: '\\Rightarrow', insert: '\\Rightarrow', meta: '⇒' },
    { key: '\\begin{figure}', insert: '\\begin{figure}[H]\n  \\centering\n  \\includegraphics[width=0.7\\textwidth]{$0}\n  \\caption{Légende}\n  \\label{fig:}\n\\end{figure}', meta: 'Bloc figure' },
    { key: '\\begin{table}', insert: '\\begin{table}[H]\n  \\centering\n  \\begin{tabular}{lc}\n    \\toprule\n    $0 & \\\\\n    \\midrule\n    & \\\\\n    \\bottomrule\n  \\end{tabular}\n  \\caption{Tableau}\n  \\label{tab:}\n\\end{table}', meta: 'Bloc tableau' },
    { key: '\\begin{equation}', insert: '\\begin{equation}\n  $0\n  \\label{eq:}\n\\end{equation}', meta: 'Équation numérotée' },
    { key: '\\begin{align}', insert: '\\begin{align}\n  $0\n\\end{align}', meta: 'Équations alignées' },
    { key: '\\begin{itemize}', insert: '\\begin{itemize}\n  \\item $0\n\\end{itemize}', meta: 'Liste à puces' },
    { key: '\\begin{enumerate}', insert: '\\begin{enumerate}\n  \\item $0\n\\end{enumerate}', meta: 'Liste numérotée' },
    { key: '\\begin{frame}', insert: '\\begin{frame}{$0}\n  \n\\end{frame}', meta: 'Slide Beamer' },
    { key: '\\begin{bmatrix}', insert: '\\begin{bmatrix}\n  $0 & \\\\\n  & \n\\end{bmatrix}', meta: 'Matrice' },
    { key: '\\begin{cases}', insert: '\\begin{cases}\n  $0 & \\\\\n  & \n\\end{cases}', meta: 'Système / cas' },
    { key: '\\item', insert: '\\item $0', meta: 'Élément de liste' },
    { key: '\\href{}{}', insert: '\\href{$0}{}', meta: 'Lien hypertexte' },
    { key: '\\footnote{}', insert: '\\footnote{$0}', meta: 'Note de bas de page' },
    { key: '\\usepackage{}', insert: '\\usepackage{$0}', meta: 'Paquet LaTeX' },
    { key: '\\SI{}{}', insert: '\\SI{$0}{}', meta: 'Valeur + unité (siunitx)' },
  ];

  function applyAutocompleteItem(idx) {
    if (!acState || !acState.items[idx]) return;
    const ed = $('code-editor');
    const item = acState.items[idx];
    if (acState.mode === 'cmd') {
      const tpl = item.insert || item.key;
      const caretOff = tpl.indexOf('$0');
      const clean = tpl.replace('$0', '');
      ed.focus();
      ed.setRangeText(clean, acState.startIdx, acState.endIdx, 'end');
      const pos = acState.startIdx + (caretOff >= 0 ? caretOff : clean.length);
      ed.setSelectionRange(pos, pos);
      hideEditorAutocomplete();
      ed.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    const after = ed.value.slice(acState.endIdx);
    const hasClose = after.startsWith('}');
    const needClose = !hasClose && !after.startsWith(',');
    const insert = item.key + (needClose ? '}' : '');
    ed.focus();
    ed.setRangeText(insert, acState.startIdx, acState.endIdx, 'end');
    const pos = acState.startIdx + insert.length + (hasClose ? 1 : 0);
    ed.setSelectionRange(pos, pos);
    hideEditorAutocomplete();
    ed.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function renderAutocompletePopup() {
    const pop = $('ed-ac-pop');
    if (!pop || !acState || !acState.items.length) { hideEditorAutocomplete(); return; }
    pop.innerHTML = '';
    acState.items.forEach((it, idx) => {
      const row = document.createElement('div');
      row.className = 'ed-ac-item' + (idx === acState.activeIdx ? ' active' : '');
      row.innerHTML = `<span class="ed-ac-key notranslate" translate="no">${esc(it.key)}</span>${it.meta ? `<span class="ed-ac-meta">${esc(it.meta)}</span>` : ''}`;
      row.onmousedown = (e) => { e.preventDefault(); applyAutocompleteItem(idx); };
      pop.appendChild(row);
    });
    const ed = $('code-editor');
    const pos = ed.selectionStart || 0;
    const before = ed.value.slice(0, pos);
    const lines = before.split('\n');
    const lineIdx = lines.length - 1;
    const col = lines[lineIdx].length;
    const lineH = codeFontSize * 1.52;
    const split = $('ed-body-split');
    const stage = $('code-stage');
    const hlKid = $('code-highlight') && $('code-highlight').children[lineIdx];
    const splitR = split ? split.getBoundingClientRect() : { top: 0, left: 0, height: 400, width: 500 };
    const stageR = stage ? stage.getBoundingClientRect() : splitR;
    const topBase = (stageR.top - splitR.top) + (hlKid ? hlKid.offsetTop + hlKid.offsetHeight : 8 + (lineIdx + 1) * lineH);
    const leftBase = (stageR.left - splitR.left) + 10 + col * (codeFontSize * 0.6);
    const topPx = Math.max(8, Math.min(splitR.height - 220, topBase));
    const leftPx = Math.max(8, Math.min(splitR.width - 260, leftBase));
    pop.style.top = `${Math.round(topPx)}px`;
    pop.style.left = `${Math.round(leftPx)}px`;
    pop.classList.add('open');
  }
  function updateEditorAutocomplete() {
    const ed = $('code-editor');
    if (!ed || ed.readOnly || ed.selectionStart !== ed.selectionEnd) { hideEditorAutocomplete(); return; }
    const pos = ed.selectionStart || 0;
    const ctx = ed.value.slice(Math.max(0, pos - 120), pos);
    const m = ctx.match(/\\([a-zA-Z]*cite[a-zA-Z]*\*?|(?:eq|page|auto|c|C|v|name)?ref\*?)(?:\[[^\]]*\])*\{([^}\n]*)$/);
    if (m) {
      const cmd = m[1].toLowerCase();
      const inside = m[2];
      const lastComma = inside.lastIndexOf(',');
      const query = (lastComma >= 0 ? inside.slice(lastComma + 1) : inside).trim().toLowerCase();
      const startIdx = pos - (lastComma >= 0 ? inside.length - lastComma - 1 : inside.length);
      const isCite = cmd.includes('cite');
      const source = isCite ? collectBibEntries() : collectLatexLabels();
      if (!source.length) {
        if (isCite && !bibPrefetchPromise) {
          bibPrefetchPromise = prefetchBibFilesForAutocomplete().finally(() => { bibPrefetchPromise = null; });
        }
        hideEditorAutocomplete();
        return;
      }
      const filtered = source
        .filter((it) => !query || it.key.toLowerCase().includes(query) || (it.meta || '').toLowerCase().includes(query))
        .slice(0, 15);
      if (!filtered.length) { hideEditorAutocomplete(); return; }
      acState = { mode: cmd, startIdx, endIdx: pos, items: filtered, activeIdx: 0 };
      renderAutocompletePopup();
      return;
    }
    // General LaTeX \command autocomplete (e.g. \frac, \begin, \alpha, \section)
    const cmdM = ctx.match(/(\\[a-zA-Z]{1,24})$/);
    if (cmdM && (!state.activeFile || /\.tex$/i.test(state.activeFile))) {
      const rawCmd = cmdM[1].toLowerCase();
      const filtered = LATEX_CMD_SNIPPETS
        .filter((it) => it.key.toLowerCase().startsWith(rawCmd) || it.key.toLowerCase().includes(rawCmd.slice(1)))
        .slice(0, 10);
      if (!filtered.length) { hideEditorAutocomplete(); return; }
      acState = { mode: 'cmd', startIdx: pos - cmdM[1].length, endIdx: pos, items: filtered, activeIdx: 0 };
      renderAutocompletePopup();
      return;
    }
    hideEditorAutocomplete();
  }
  function handleAutocompleteKeydown(e) {
    if (!acState || !acState.items.length) return false;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      acState.activeIdx = (acState.activeIdx + 1) % acState.items.length;
      renderAutocompletePopup();
      return true;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      acState.activeIdx = (acState.activeIdx - 1 + acState.items.length) % acState.items.length;
      renderAutocompletePopup();
      return true;
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      applyAutocompleteItem(acState.activeIdx);
      return true;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      hideEditorAutocomplete();
      return true;
    }
    return false;
  }

  // --- Direct Image Paste (Ctrl+V) + Excel/Sheets Table Paste Converter ---
  let pendingTablePaste = null;
  let pendingTableTimer = null;
  function hidePasteTableBar() {
    pendingTablePaste = null;
    clearTimeout(pendingTableTimer);
    if ($('paste-table-bar')) $('paste-table-bar').classList.remove('open');
  }
  function escapeLatexCell(s) {
    return String(s || '').trim()
      .replace(/\\/g, '\\textbackslash{}')
      .replace(/([&%$#_{}])/g, '\\$1')
      .replace(/~/g, '\\textasciitilde{}')
      .replace(/\^/g, '\\textasciicircum{}');
  }
  function tsvToLatexTable(raw) {
    const rows = raw.replace(/\r\n/g, '\n').trim().split('\n').map((r) => r.split('\t'));
    const cols = Math.max(...rows.map((r) => r.length));
    const align = 'l' + 'c'.repeat(Math.max(0, cols - 1));
    const fmtRow = (r) => Array.from({ length: cols }, (_, i) => escapeLatexCell(r[i] || '')).join(' & ') + ' \\\\';
    const head = fmtRow(rows[0]);
    const body = rows.slice(1).map(fmtRow).join('\n    ');
    return [
      '\\begin{table}[H]',
      '  \\centering',
      `  \\begin{tabular}{${align}}`,
      '    \\toprule',
      `    ${head}`,
      '    \\midrule',
      `    ${body}`,
      '    \\bottomrule',
      '  \\end{tabular}',
      '  \\caption{Tableau}',
      '  \\label{tab:tableau}',
      '\\end{table}',
    ].join('\n');
  }
  if ($('btn-paste-table-dismiss')) $('btn-paste-table-dismiss').onclick = hidePasteTableBar;
  if ($('btn-paste-table-conv')) {
    $('btn-paste-table-conv').onclick = () => {
      if (!pendingTablePaste) return;
      const ed = $('code-editor');
      const { start, end, text } = pendingTablePaste;
      if (ed.value.slice(start, end) === text) {
        const latex = tsvToLatexTable(text);
        ed.focus();
        ed.setRangeText(latex, start, end, 'end');
        ed.dispatchEvent(new Event('input', { bubbles: true }));
        toast('✓ Tableau converti en LaTeX (booktabs)');
      }
      hidePasteTableBar();
    };
  }
  $('code-editor').addEventListener('paste', async (e) => {
    const ed = $('code-editor');
    if (!ed || ed.readOnly || !state.activeRepo || !state.activeRepo.canWrite) return;
    const cd = e.clipboardData;
    if (!cd) return;
    // 1) Image clipboard paste -> auto upload to Pictures/ + insert \includegraphics / \insererImage
    const imgItem = Array.from(cd.items || []).find((it) => it.kind === 'file' && /^image\/(png|jpeg|jpg|webp|gif)$/i.test(it.type));
    if (imgItem) {
      e.preventDefault();
      const file = imgItem.getAsFile();
      if (!file) return;
      const ext = (file.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
      const now = new Date();
      const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
      const fname = `capture_${stamp}.${ext}`;
      const destPath = `Pictures/${fname}`;
      toast(`Envoi de ${destPath}…`);
      try {
        const b64 = await new Promise((resolve, reject) => {
          const fr = new FileReader();
          fr.onload = () => resolve(String(fr.result || '').split(',')[1] || '');
          fr.onerror = () => reject(new Error('Lecture image échouée'));
          fr.readAsDataURL(file);
        });
        const putRes = await gh(`${repoApi(state.activeRepo)}/contents/${encodePath(destPath)}`, {
          method: 'PUT',
          body: { message: `Add ${destPath} via paste`, content: b64 },
        });
        const newSha = putRes.json && putRes.json.content && putRes.json.content.sha;
        state.files.push({ path: destPath, sha: newSha || '', size: file.size, isImage: true });
        state.fileCache.set(destPath, { sha: newSha || '', dataUrl: `data:${file.type};base64,${b64}` });
        renderFileTree();
        const isUlb = /\\insererImage|\\documentclass[^}]*\{ULBreport\}/.test(ed.value || '');
        const label = `fig:capture_${stamp}`;
        const snippet = isUlb
          ? `\\insererImage{${fname}}{Légende}{${label}}\n`
          : `\\begin{figure}[H]\n  \\centering\n  \\includegraphics[width=0.7\\textwidth]{${destPath}}\n  \\caption{Légende}\n  \\label{${label}}\n\\end{figure}\n`;
        const s = ed.selectionStart || 0;
        const endPos = ed.selectionEnd || s;
        ed.focus();
        ed.setRangeText(snippet, s, endPos, 'end');
        ed.dispatchEvent(new Event('input', { bubbles: true }));
        toast(`✓ Image enregistrée dans ${destPath}`);
      } catch (err) {
        toast(`Erreur image : ${err.message}`, 4500);
      }
      return;
    }
    // 2) Excel / Google Sheets TSV paste -> offer 1-click LaTeX table conversion
    const plain = cd.getData('text/plain') || '';
    const lines = plain.replace(/\r\n/g, '\n').trim().split('\n');
    const tabLines = lines.filter((l) => l.includes('\t'));
    if (lines.length >= 2 && tabLines.length >= 2) {
      const start = ed.selectionStart || 0;
      const cols = Math.max(...lines.map((l) => l.split('\t').length));
      setTimeout(() => {
        const end = start + plain.length;
        if (ed.value.slice(start, end) === plain) {
          pendingTablePaste = { start, end, text: plain };
          const isEn = typeof uiLang !== 'undefined' && uiLang === 'en';
          if ($('paste-table-msg')) {
            $('paste-table-msg').textContent = isEn
              ? `Table detected (${lines.length}×${cols})`
              : `Tableau détecté (${lines.length}×${cols})`;
          }
          if ($('paste-table-bar')) $('paste-table-bar').classList.add('open');
          clearTimeout(pendingTableTimer);
          pendingTableTimer = setTimeout(hidePasteTableBar, 10000);
        }
      }, 20);
    }
  });

  // --- Project-Wide Search (Ctrl+Shift+F) ---
  let projSearchRunning = false;
  async function runProjectSearch() {
    const q = ($('psearch-input') ? $('psearch-input').value : '').trim();
    const box = $('psearch-results');
    const cnt = $('psearch-count');
    if (!box) return;
    const isEn = typeof uiLang !== 'undefined' && uiLang === 'en';
    if (!q || q.length < 2) {
      box.innerHTML = `<div style="font-size:12px;color:var(--text-3);padding:8px;">${isEn ? 'Type at least 2 characters to search across all project files.' : 'Saisissez au moins 2 caractères pour rechercher dans tout le projet.'}</div>`;
      if (cnt) cnt.textContent = '';
      return;
    }
    if (projSearchRunning) return;
    projSearchRunning = true;
    try {
      const textFiles = (state.files || []).filter((f) => !f.isImage && /\.(tex|bib|cls|sty|md|txt)$/i.test(f.path));
      await Promise.all(textFiles.map(async (f) => {
        if (state.fileCache.has(f.path)) return;
        try {
          const blob = await gh(`${repoApi(state.activeRepo)}/git/blobs/${f.sha}`);
          const rawB64 = String(blob.json.content || '').replace(/\s+/g, '');
          state.fileCache.set(f.path, { sha: f.sha, text: b64ToUtf8(rawB64) });
        } catch (_) {}
      }));
      const qLow = q.toLowerCase();
      let totalHits = 0;
      box.innerHTML = '';
      for (const f of textFiles) {
        const text = (f.path === state.activeFile && $('code-editor'))
          ? ($('code-editor').value || '')
          : ((state.fileCache.get(f.path) || {}).text || '');
        if (!text) continue;
        const lines = text.split('\n');
        const hits = [];
        for (let i = 0; i < lines.length; i++) {
          const idx = lines[i].toLowerCase().indexOf(qLow);
          if (idx >= 0) {
            hits.push({ line: i + 1, raw: lines[i], idx });
            totalHits++;
            if (totalHits >= 120) break;
          }
        }
        if (!hits.length) continue;
        const fh = document.createElement('div');
        fh.className = 'psearch-file notranslate';
        fh.setAttribute('translate', 'no');
        fh.textContent = `${f.path} (${hits.length})`;
        box.appendChild(fh);
        for (const h of hits) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'psearch-hit';
          const snippetStart = Math.max(0, h.idx - 28);
          const pre = h.raw.slice(snippetStart, h.idx);
          const match = h.raw.slice(h.idx, h.idx + q.length);
          const post = h.raw.slice(h.idx + q.length, h.idx + q.length + 60);
          btn.innerHTML = `<span class="psearch-ln">${h.line}</span><span class="psearch-txt notranslate" translate="no">${snippetStart > 0 ? '…' : ''}${esc(pre)}<mark>${esc(match)}</mark>${esc(post)}</span>`;
          btn.onclick = async () => {
            $('proj-search-modal').classList.remove('open');
            if (f.path !== state.activeFile) await openFile(f.path);
            jumpWebToLine(h.line, q);
          };
          box.appendChild(btn);
        }
        if (totalHits >= 120) break;
      }
      if (!totalHits) {
        box.innerHTML = `<div style="font-size:12px;color:var(--text-3);padding:8px;">${isEn ? 'No matches found.' : 'Aucun résultat trouvé.'}</div>`;
      }
      if (cnt) cnt.textContent = isEn ? `${totalHits} match(es)` : `${totalHits} résultat(s)`;
    } finally {
      projSearchRunning = false;
    }
  }
  function openProjectSearchModal() {
    if (!state.activeRepo) return;
    $('proj-search-modal').classList.add('open');
    const inp = $('psearch-input');
    if (inp) { inp.focus(); inp.select(); runProjectSearch(); }
  }
  if ($('btn-proj-search')) $('btn-proj-search').onclick = openProjectSearchModal;
  if ($('btn-psearch-close')) $('btn-psearch-close').onclick = () => $('proj-search-modal').classList.remove('open');
  let psearchTimer = null;
  if ($('psearch-input')) {
    $('psearch-input').oninput = () => { clearTimeout(psearchTimer); psearchTimer = setTimeout(runProjectSearch, 180); };
    $('psearch-input').onkeydown = (e) => { if (e.key === 'Escape') $('proj-search-modal').classList.remove('open'); };
  }
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
      const inEditor = $('panel-editor') && $('panel-editor').classList.contains('active');
      if (inEditor && state.activeRepo) {
        e.preventDefault();
        openProjectSearchModal();
      }
    }
  });

  // --- Quick DOI -> BibTeX Import (+ DOI on .bib files) ---
  function openDoiModal() {
    if (!state.activeRepo || !state.activeRepo.canWrite) return;
    $('doi-input').value = '';
    $('doi-modal').classList.add('open');
    setTimeout(() => $('doi-input').focus(), 40);
  }
  if ($('btn-bib-doi')) $('btn-bib-doi').onclick = openDoiModal;
  if ($('btn-doi-close')) $('btn-doi-close').onclick = () => $('doi-modal').classList.remove('open');
  if ($('btn-doi-cancel')) $('btn-doi-cancel').onclick = () => $('doi-modal').classList.remove('open');
  if ($('doi-input')) {
    $('doi-input').onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); $('btn-doi-fetch').click(); }
      else if (e.key === 'Escape') $('doi-modal').classList.remove('open');
    };
  }
  if ($('btn-doi-fetch')) {
    $('btn-doi-fetch').onclick = async () => {
      const raw = ($('doi-input').value || '').trim();
      if (!raw) { toast('Saisissez un DOI.'); return; }
      const btn = $('btn-doi-fetch');
      btn.disabled = true;
      try {
        const res = await workerApi(`/api/doi?doi=${encodeURIComponent(raw)}`);
        const rawBib = (res.json && res.json.bibtex) || '';
        if (!rawBib) throw new Error('BibTeX introuvable pour ce DOI.');
        const formatBibClient = (src) => {
          const s = String(src || '').trim();
          if (s.includes('\n')) return s;
          const hdr = s.match(/^(@[a-zA-Z]+)\s*\{\s*([^,\s{}]+)\s*,([\s\S]*)\}\s*$/);
          if (!hdr) return s;
          const body = hdr[3];
          const fields = [];
          let i = 0;
          const n = body.length;
          while (i < n) {
            while (i < n && /[\s,]/.test(body[i])) i++;
            if (i >= n) break;
            const kStart = i;
            while (i < n && /[A-Za-z0-9_-]/.test(body[i])) i++;
            const key = body.slice(kStart, i).trim().toLowerCase();
            while (i < n && /\s/.test(body[i])) i++;
            if (!key || body[i] !== '=') break;
            i++;
            while (i < n && /\s/.test(body[i])) i++;
            let val = '';
            if (body[i] === '{') {
              let d = 0; const vS = i;
              while (i < n) {
                if (body[i] === '{' && body[i - 1] !== '\\') d++;
                else if (body[i] === '}' && body[i - 1] !== '\\') { d--; if (d === 0) { i++; break; } }
                i++;
              }
              val = body.slice(vS, i).replace(/\s+/g, ' ').trim();
            } else if (body[i] === '"') {
              const vS = i; i++;
              while (i < n && !(body[i] === '"' && body[i - 1] !== '\\')) i++;
              if (i < n) i++;
              val = '{' + body.slice(vS + 1, i - 1).replace(/\s+/g, ' ').trim() + '}';
            } else {
              const vS = i;
              while (i < n && body[i] !== ',' && body[i] !== '}') i++;
              val = `{${body.slice(vS, i).trim()}}`;
            }
            if (key === 'pages') val = val.replace(/[\u2013\u2014]/g, '--');
            if (val && val !== '{}') fields.push(`  ${key} = ${val}`);
          }
          return fields.length ? `${hdr[1]}{${hdr[2]},\n${fields.join(',\n')}\n}` : s;
        };
        const bib = formatBibClient(rawBib);
        const ed = $('code-editor');
        const cur = ed.value || '';
        const sep = cur.trim().length ? (cur.endsWith('\n\n') ? '' : (cur.endsWith('\n') ? '\n' : '\n\n')) : '';
        const nextVal = cur + sep + bib + '\n';
        ed.value = nextVal;
        ed.setSelectionRange(nextVal.length, nextVal.length);
        ed.dispatchEvent(new Event('input', { bubbles: true }));
        const shell = _shellEl || $('code-shell');
        if (shell) shell.scrollTop = shell.scrollHeight;
        $('doi-modal').classList.remove('open');
        toast('✓ Citation BibTeX ajoutée !');
      } catch (e) {
        toast(`Erreur DOI : ${e.message}`, 4500);
      } finally {
        btn.disabled = false;
      }
    };
  }

  // --- Ctrl+F PDF Preview Search (PDF only, supports virtualized large PDFs!) ---
  let pdfFindHits = [];
  let pdfFindIdx = -1;
  let pdfFindSeq = 0;
  function clearPdfFindHighlights() {
    ++pdfFindSeq;
    for (const sp of pdfFindHits) {
      sp.classList.remove('pdf-find-hit', 'pdf-find-cur');
    }
    pdfFindHits = [];
    pdfFindIdx = -1;
    if ($('pdf-find-cnt')) $('pdf-find-cnt').textContent = '';
  }
  function focusPdfFindHit(idx) {
    if (!pdfFindHits.length) return;
    if (pdfFindIdx >= 0 && pdfFindHits[pdfFindIdx]) pdfFindHits[pdfFindIdx].classList.remove('pdf-find-cur');
    pdfFindIdx = ((idx % pdfFindHits.length) + pdfFindHits.length) % pdfFindHits.length;
    const target = pdfFindHits[pdfFindIdx];
    target.classList.add('pdf-find-cur');
    if ($('pdf-find-cnt')) $('pdf-find-cnt').textContent = `${pdfFindIdx + 1} / ${pdfFindHits.length}`;
    target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    scheduleVisiblePdfRender(false);
  }
  async function runPdfFind() {
    clearPdfFindHighlights();
    const seq = pdfFindSeq;
    const q = ($('pdf-find-input') ? $('pdf-find-input').value : '').trim().toLowerCase();
    if (!q) return;
    const wrap = $('pdf-pages-wrap');
    if (!wrap) return;

    const collectAndHighlight = () => {
      const prevCur = pdfFindIdx >= 0 ? pdfFindHits[pdfFindIdx] : null;
      for (const sp of pdfFindHits) sp.classList.remove('pdf-find-hit', 'pdf-find-cur');
      pdfFindHits = [];
      const spans = wrap.querySelectorAll('.pdf-text-layer span');
      for (const sp of spans) {
        if ((sp.textContent || '').toLowerCase().includes(q)) {
          sp.classList.add('pdf-find-hit');
          pdfFindHits.push(sp);
        }
      }
      if (!pdfFindHits.length) {
        pdfFindIdx = -1;
        if ($('pdf-find-cnt')) $('pdf-find-cnt').textContent = '0 / 0';
        return;
      }
      const keptIdx = prevCur ? pdfFindHits.indexOf(prevCur) : -1;
      if (keptIdx >= 0) {
        pdfFindIdx = keptIdx;
        pdfFindHits[pdfFindIdx].classList.add('pdf-find-cur');
        if ($('pdf-find-cnt')) $('pdf-find-cnt').textContent = `${pdfFindIdx + 1} / ${pdfFindHits.length}`;
      } else {
        focusPdfFindHit(0);
      }
    };

    collectAndHighlight();

    // On virtualized large PDFs, also scan unvisited pages via PDF.js worker and build text layers ONLY for matching pages
    const pdf = state.pdfDoc;
    const cards = state.pdfCards || [];
    if (pdf && cards.some((c) => !c._textBuilt)) {
      let builtAny = false;
      for (const card of cards) {
        if (seq !== pdfFindSeq) return;
        if (card._textBuilt) continue;
        try {
          const page = await pdf.getPage(card._pageNum);
          if (seq !== pdfFindSeq) return;
          const tc = await page.getTextContent();
          const joined = (tc.items || []).map((it) => it.str || '').join(' ').toLowerCase();
          if (joined.includes(q)) {
            const curScale = (card._fitBase || 1) * state.pdfZoom;
            const vp = page.getViewport({ scale: curScale });
            await ensurePdfCardTextLayer(card, page, vp);
            builtAny = true;
          }
        } catch (_) {}
      }
      if (builtAny && seq === pdfFindSeq) collectAndHighlight();
    }
  }
  function openPdfFindBar() {
    const bar = $('pdf-search-bar');
    if (!bar) return;
    bar.classList.add('open');
    if ($('btn-pdf-find')) $('btn-pdf-find').classList.add('active');
    const inp = $('pdf-find-input');
    if (inp) { inp.focus(); inp.select(); runPdfFind(); }
  }
  function closePdfFindBar() {
    if ($('pdf-search-bar')) $('pdf-search-bar').classList.remove('open');
    if ($('btn-pdf-find')) $('btn-pdf-find').classList.remove('active');
    clearPdfFindHighlights();
  }
  if ($('btn-pdf-find')) {
    $('btn-pdf-find').onclick = () => {
      const bar = $('pdf-search-bar');
      if (bar && bar.classList.contains('open')) closePdfFindBar();
      else openPdfFindBar();
    };
  }
  if ($('btn-pdf-find-close')) $('btn-pdf-find-close').onclick = closePdfFindBar;
  if ($('btn-pdf-find-prev')) $('btn-pdf-find-prev').onclick = () => focusPdfFindHit(pdfFindIdx - 1);
  if ($('btn-pdf-find-next')) $('btn-pdf-find-next').onclick = () => focusPdfFindHit(pdfFindIdx + 1);
  if ($('pdf-find-input')) {
    $('pdf-find-input').oninput = runPdfFind;
    $('pdf-find-input').onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); focusPdfFindHit(e.shiftKey ? pdfFindIdx - 1 : pdfFindIdx + 1); }
      else if (e.key === 'Escape') { e.preventDefault(); closePdfFindBar(); }
    };
  }
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'f') {
      const inEditor = $('panel-editor') && $('panel-editor').classList.contains('active');
      if (inEditor && state.activeRepo) {
        e.preventDefault();
        openPdfFindBar();
      }
    }
  });

  // --- Export Current LaTeX Document to Word (.docx) 100% Client-Side ---
  function xmlEsc(s) {
    return String(s || '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  }
  function latexInlineToOoxmlRuns(raw) {
    let s = String(raw || '')
      .replace(/\\(?:label|index)\{[^}]*\}/g, '')
      .replace(/\\(?:cite[a-z]*|parencite|textcite|footcite|autocite)(?:\[[^\]]*\])*\{([^}]*)\}/g, '[$1]')
      .replace(/\\(?:ref|eqref|pageref)\{([^}]*)\}/g, '[$1]')
      .replace(/\\href\{[^}]*\}\{([^}]*)\}/g, '$1')
      .replace(/~/g, ' ')
      .replace(/\\([&%$#_{}])/g, '$1');
    const runs = [];
    const re = /\\(textbf|textit|emph|underline)\{([^{}]*)\}|\$([^$]+)\$/g;
    let last = 0, m;
    const pushRun = (txt, props = '') => {
      const clean = txt.replace(/\\[a-zA-Z]+\*?(?:\[[^\]]*\])?/g, '').replace(/[{}]/g, '');
      if (!clean) return;
      runs.push(`<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${xmlEsc(clean)}</w:t></w:r>`);
    };
    while ((m = re.exec(s))) {
      if (m.index > last) pushRun(s.slice(last, m.index));
      if (m[1] === 'textbf') pushRun(m[2], '<w:b/>');
      else if (m[1] === 'textit' || m[1] === 'emph') pushRun(m[2], '<w:i/>');
      else if (m[1] === 'underline') pushRun(m[2], '<w:u w:val="single"/>');
      else if (m[3] != null) pushRun(m[3], '<w:i/>');
      last = m.index + m[0].length;
    }
    if (last < s.length) pushRun(s.slice(last));
    return runs.join('') || '<w:r><w:t></w:t></w:r>';
  }
  function buildDocxFromLatex(texSrc, fallbackTitle) {
    const clean = String(texSrc || '').replace(/\r\n/g, '\n').replace(/(^|[^\\])%[^\n]*/g, '$1');
    const titleM = clean.match(/\\title\{([^}]*)\}/) || clean.match(/title\s*=\s*\{([^}]*)\}/);
    const docTitle = titleM ? titleM[1].trim() : fallbackTitle;
    const bodyM = clean.match(/\\begin\{document\}([\s\S]*?)(?:\\end\{document\}|$)/);
    let body = (bodyM ? bodyM[1] : clean)
      .replace(/\\maketitle\b/g, '')
      .replace(/\\titleULB\{[\s\S]*?\}\s*/g, '')
      .replace(/\\tableofcontents\b/g, '')
      .replace(/\\bibliographystyle\{[^}]*\}/g, '')
      .replace(/\\bibliography\{[^}]*\}/g, '');

    const paragraphs = [];
    const addPara = (innerXml, style = '') => {
      paragraphs.push(`<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}${innerXml}</w:p>`);
    };
    if (docTitle) addPara(latexInlineToOoxmlRuns(docTitle), 'Title');

    // Replace tabular blocks with placeholders first
    const tables = [];
    body = body.replace(/\\begin\{tabular\}\{[^}]*\}([\s\S]*?)\\end\{tabular\}/g, (_, inner) => {
      const idx = tables.length;
      const rows = inner
        .replace(/\\(?:toprule|midrule|bottomrule|hline)\b/g, '')
        .split(/\\\\/)
        .map((r) => r.trim())
        .filter(Boolean)
        .map((r) => r.split('&').map((c) => c.trim()));
      tables.push(rows);
      return `\n\n@@DOCX_TABLE_${idx}@@\n\n`;
    });
    body = body.replace(/\\begin\{(?:table|figure|center|equation\*?|align\*?|frame)\}(?:\[[^\]]*\])?(?:\{([^}]*)\})?/g, (_, ft) => (ft ? `\n\n\\subsection{${ft}}\n\n` : '\n\n'));
    body = body.replace(/\\end\{(?:table|figure|center|equation\*?|align\*?|frame)\}/g, '\n\n');

    const lines = body.split('\n');
    let paraBuf = [];
    let listMode = null;
    const flushPara = () => {
      if (!paraBuf.length) return;
      const txt = paraBuf.join(' ').trim();
      paraBuf = [];
      if (!txt) return;
      addPara(latexInlineToOoxmlRuns(txt));
    };
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) { flushPara(); continue; }
      const tblM = line.match(/^@@DOCX_TABLE_(\d+)@@$/);
      if (tblM) {
        flushPara();
        const rows = tables[Number(tblM[1])] || [];
        if (rows.length) {
          const tblXml = rows.map((cells) =>
            `<w:tr>${cells.map((c) => `<w:tc><w:p>${latexInlineToOoxmlRuns(c)}</w:p></w:tc>`).join('')}</w:tr>`
          ).join('');
          paragraphs.push(`<w:tbl><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:color="CCCCCC"/><w:bottom w:val="single" w:sz="4" w:color="CCCCCC"/><w:insideH w:val="single" w:sz="4" w:color="E5E7EB"/></w:tblBorders></w:tblPr>${tblXml}</w:tbl>`);
        }
        continue;
      }
      const secM = line.match(/^\\(section|subsection|subsubsection)\*?\{(.*)\}$/);
      if (secM) {
        flushPara();
        const st = secM[1] === 'section' ? 'Heading1' : secM[1] === 'subsection' ? 'Heading2' : 'Heading3';
        addPara(latexInlineToOoxmlRuns(secM[2]), st);
        continue;
      }
      if (/^\\begin\{itemize\}/.test(line)) { flushPara(); listMode = 'bullet'; continue; }
      if (/^\\begin\{enumerate\}/.test(line)) { flushPara(); listMode = 'num'; continue; }
      if (/^\\end\{(?:itemize|enumerate)\}/.test(line)) { flushPara(); listMode = null; continue; }
      const itemM = line.match(/^\\item\s*(.*)$/);
      if (itemM) {
        flushPara();
        const prefix = listMode === 'num' ? '• ' : '• ';
        addPara(`<w:r><w:t xml:space="preserve">${prefix}</w:t></w:r>${latexInlineToOoxmlRuns(itemM[1])}`);
        continue;
      }
      if (/^\\(?:centering|includegraphics|caption|insererImage|vspace|hspace|newpage|clearpage)\b/.test(line)) continue;
      paraBuf.push(line);
    }
    flushPara();

    const enc = new TextEncoder();
    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;
    const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;
    const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;
    const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:rPr><w:b/><w:sz w:val="40"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:rPr><w:b/><w:sz w:val="30"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:rPr><w:b/><w:sz w:val="26"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:rPr><w:b/><w:sz w:val="22"/></w:rPr></w:style>
</w:styles>`;
    const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>${paragraphs.join('')}<w:sectPr/></w:body>
</w:document>`;

    const zipBlob = buildWebZip([
      { path: '[Content_Types].xml', bytes: enc.encode(contentTypes) },
      { path: '_rels/.rels', bytes: enc.encode(rootRels) },
      { path: 'word/_rels/document.xml.rels', bytes: enc.encode(docRels) },
      { path: 'word/styles.xml', bytes: enc.encode(stylesXml) },
      { path: 'word/document.xml', bytes: enc.encode(docXml) },
    ]);
    return new Blob([zipBlob], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  }
  if ($('btn-dl-docx')) {
    $('btn-dl-docx').onclick = () => {
      if (!state.activeRepo) return;
      const tex = getEditorFullText();
      if (!tex.trim()) { toast('Document vide.'); return; }
      const label = (state.activeRepo.displayName || state.activeRepo.repo || 'document');
      const blob = buildDocxFromLatex(tex, label);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${slugifyRepoName(label)}.docx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast(`✓ « ${slugifyRepoName(label)}.docx » téléchargé`);
    };
  }

  // --- Express Preflight Checker (Missing citations, undefined \ref, missing images) ---
  async function runPreflightCheck() {
    if (!state.activeRepo) return;
    const body = $('preflight-body');
    if (!body) return;
    const isEn = typeof uiLang !== 'undefined' && uiLang === 'en';
    body.innerHTML = `<div style="font-size:12.5px;color:var(--text-2);">${isEn ? 'Scanning project files…' : 'Analyse des fichiers du projet…'}</div>`;
    $('preflight-modal').classList.add('open');

    const textFiles = (state.files || []).filter((f) => !f.isImage && /\.(tex|bib)$/i.test(f.path));
    await Promise.all(textFiles.map(async (f) => {
      if (state.fileCache.has(f.path)) return;
      try {
        const blob = await gh(`${repoApi(state.activeRepo)}/git/blobs/${f.sha}`);
        const rawB64 = String(blob.json.content || '').replace(/\s+/g, '');
        state.fileCache.set(f.path, { sha: f.sha, text: b64ToUtf8(rawB64) });
      } catch (_) {}
    }));

    const bibKeys = new Set(collectBibEntries().map((b) => b.key));
    const labels = new Set(collectLatexLabels().map((l) => l.key));
    const fileSet = new Set((state.files || []).map((f) => f.path.toLowerCase()));
    const hasAsset = (rawName) => {
      const n = String(rawName || '').trim().replace(/^\.\//, '').toLowerCase();
      if (!n) return true;
      const exts = /\.[a-z0-9]{2,4}$/i.test(n) ? [''] : ['', '.png', '.jpg', '.jpeg', '.pdf', '.eps', '.svg'];
      for (const ext of exts) {
        if (fileSet.has(n + ext) || fileSet.has(`pictures/${n}${ext}`) || fileSet.has(`figures/${n}${ext}`) || fileSet.has(`images/${n}${ext}`)) return true;
      }
      return false;
    };

    const issues = [];
    for (const f of textFiles) {
      if (!/\.tex$/i.test(f.path)) continue;
      const txt = (f.path === state.activeFile) ? getEditorFullText() : ((state.fileCache.get(f.path) || {}).text || '');
      const lines = txt.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].replace(/(^|[^\\])%.*$/, '$1');
        // 1) Missing citations
        for (const cm of line.matchAll(/\\(?:[a-zA-Z]*cite[a-zA-Z]*\*?)(?:\[[^\]]*\])*\{([^}]+)\}/g)) {
          for (const k of cm[1].split(',').map((x) => x.trim()).filter(Boolean)) {
            if (!bibKeys.has(k)) {
              issues.push({ kind: 'cite', file: f.path, line: i + 1, detail: isEn ? `Missing citation key: ${k}` : `Clé de citation introuvable dans .bib : ${k}`, query: k });
            }
          }
        }
        // 2) Undefined \ref / \eqref / \pageref
        for (const rm of line.matchAll(/\\(?:eq|page|auto|c|C)?ref\*?\{([^}]+)\}/g)) {
          const k = rm[1].trim();
          if (k && !labels.has(k)) {
            issues.push({ kind: 'ref', file: f.path, line: i + 1, detail: isEn ? `Undefined reference (no \\label): ${k}` : `Référence sans \\label correspondant : ${k}`, query: k });
          }
        }
        // 3) Missing images
        for (const im of line.matchAll(/\\(?:includegraphics(?:\[[^\]]*\])?|insererImage(?:\[[^\]]*\])?)\{([^}]+)\}/g)) {
          const img = im[1].trim();
          if (img && !img.includes('#') && !hasAsset(img)) {
            issues.push({ kind: 'img', file: f.path, line: i + 1, detail: isEn ? `Missing image file: ${img}` : `Image introuvable dans le projet : ${img}`, query: img });
          }
        }
      }
    }

    body.innerHTML = '';
    if (!issues.length) {
      body.innerHTML = `<div style="padding:14px;border-radius:var(--rad-md);background:var(--ol-green-soft);color:var(--ol-green-text);font-size:13px;font-weight:600;">✓ ${isEn ? 'Everything looks good! All citations, references and images are valid.' : 'Tout est prêt pour le rendu ! Toutes les citations, références et images sont valides.'}</div>`;
      return;
    }
    const hdr = document.createElement('div');
    hdr.style.cssText = 'font-size:12.5px;color:var(--warn);font-weight:600;';
    hdr.textContent = isEn ? `${issues.length} issue(s) found — click an item to jump to the line:` : `${issues.length} problème(s) détecté(s) — cliquez sur un élément pour sauter à la ligne :`;
    body.appendChild(hdr);
    for (const it of issues) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'psearch-hit';
      btn.innerHTML = `<span class="psearch-ln">L.${it.line}</span><span class="psearch-txt">${esc(it.detail)} <span style="color:var(--text-3);">(${esc(it.file)})</span></span>`;
      btn.onclick = async () => {
        $('preflight-modal').classList.remove('open');
        if (it.file !== state.activeFile) await openFile(it.file);
        jumpWebToLine(it.line, it.query);
      };
      body.appendChild(btn);
    }
  }
  if ($('btn-preflight-check')) $('btn-preflight-check').onclick = runPreflightCheck;
  if ($('btn-preflight-close')) $('btn-preflight-close').onclick = () => $('preflight-modal').classList.remove('open');
  if ($('btn-preflight-done')) $('btn-preflight-done').onclick = () => $('preflight-modal').classList.remove('open');

  // --- Editor Overflow Menu (⋯), Split Recompile Options (Auto / Draft), Collapsible Fmt Bar, PDF Page Nav, Fullscreen & Image Hover Preview ---
  state.autoCompile = (() => { try { return localStorage.getItem('latexnc_auto_compile') === '1'; } catch (_) { return false; } })();
  state.compileDraftMode = (() => { try { return localStorage.getItem('latexnc_draft_compile') === '1'; } catch (_) { return false; } })();
  function isActiveRepoShared() {
    const repo = state.activeRepo;
    return Boolean(repo && (!repo.isOwner || (repo.collabCount || 0) > 0));
  }
  let autoCompileTimer = null;
  function scheduleAutoCompile() {
    clearTimeout(autoCompileTimer);
    if (!state.autoCompile || !state.activeRepo || isActiveRepoShared()) return;
    autoCompileTimer = setTimeout(() => {
      const btn = $('btn-quick-preview');
      if (state.autoCompile && state.activeRepo && !isActiveRepoShared() && btn && !btn.disabled) btn.click();
    }, 3000);
  }
  function syncCompileOptUi() {
    const shared = isActiveRepoShared();
    const effAuto = Boolean(state.autoCompile && !shared);
    if (shared) clearTimeout(autoCompileTimer);
    const isEn = typeof window.getUiLang === 'function' && window.getUiLang() === 'en';
    const sharedHint = isEn ? 'Disabled on shared projects' : 'Désactivée sur les projets partagés';
    if ($('chk-auto-compile')) $('chk-auto-compile').textContent = effAuto ? '✓' : '';
    if ($('opt-auto-compile')) {
      $('opt-auto-compile').style.opacity = shared ? '0.48' : '';
      $('opt-auto-compile').style.cursor = shared ? 'not-allowed' : '';
      $('opt-auto-compile').title = shared ? sharedHint : '';
    }
    if ($('chk-draft-compile')) $('chk-draft-compile').textContent = state.compileDraftMode ? '✓' : '';
    if ($('btn-autocompile-toggle')) {
      $('btn-autocompile-toggle').classList.toggle('on', effAuto);
      $('btn-autocompile-toggle').style.opacity = shared ? '0.48' : '';
      $('btn-autocompile-toggle').style.cursor = shared ? 'not-allowed' : '';
      $('btn-autocompile-toggle').title = shared ? sharedHint : '';
    }
  }
  syncCompileOptUi();

  function openAnchoredMenu(btn, menu) {
    if (!btn || !menu) return;
    const wasOpen = menu.classList.contains('open');
    closeAllStudioPopovers();
    if (wasOpen) return;
    const r = btn.getBoundingClientRect();
    menu.classList.add('open');
    const mw = menu.offsetWidth || 225;
    const left = Math.max(8, Math.min(window.innerWidth - mw - 8, r.right - mw));
    menu.style.top = `${Math.round(r.bottom + 4)}px`;
    menu.style.left = `${Math.round(left)}px`;
  }
  if ($('btn-ed-more') && $('ed-more-menu')) {
    $('btn-ed-more').onclick = (e) => { e.stopPropagation(); openAnchoredMenu($('btn-ed-more'), $('ed-more-menu')); };
    $('ed-more-menu').addEventListener('click', () => $('ed-more-menu').classList.remove('open'));
  }
  if ($('btn-ed-dl-pdf')) {
    $('btn-ed-dl-pdf').onclick = async () => {
      if ($('btn-dl-pdf') && $('btn-dl-pdf').style.display !== 'none' && state.pdfBlobUrl) {
        $('btn-dl-pdf').click();
        return;
      }
      toast('Compilation du PDF en cours…', 4000);
      state.pendingAutoDownloadPdf = true;
      await runWebRecompile(false);
      if (state.pendingAutoDownloadPdf && state.pdfBlobUrl && $('btn-dl-pdf')) {
        state.pendingAutoDownloadPdf = false;
        $('btn-dl-pdf').click();
      }
    };
  }
  if ($('btn-compile-menu') && $('compile-opts-menu')) {
    $('btn-compile-menu').onclick = (e) => { e.stopPropagation(); openAnchoredMenu($('btn-compile-menu'), $('compile-opts-menu')); };
  }
  const toggleAutoCompile = () => {
    const isEn = typeof window.getUiLang === 'function' && window.getUiLang() === 'en';
    if (isActiveRepoShared()) {
      syncCompileOptUi();
      toast(isEn ? 'Auto-compile is disabled on shared projects' : 'Recompilation auto désactivée sur les projets partagés', 3200);
      return;
    }
    state.autoCompile = !state.autoCompile;
    try { localStorage.setItem('latexnc_auto_compile', state.autoCompile ? '1' : '0'); } catch (_) {}
    syncCompileOptUi();
    toast(state.autoCompile
      ? (isEn ? '✓ Auto-compile enabled (3s)' : '✓ Recompilation auto activée (3 s)')
      : (isEn ? 'Auto-compile disabled' : 'Recompilation auto désactivée'));
  };
  const toggleDraftCompile = () => {
    state.compileDraftMode = !state.compileDraftMode;
    try { localStorage.setItem('latexnc_draft_compile', state.compileDraftMode ? '1' : '0'); } catch (_) {}
    syncCompileOptUi();
    toast(state.compileDraftMode ? '✓ Mode rapide activé (sans images)' : 'Mode normal activé (avec images)');
  };
  if ($('opt-auto-compile')) $('opt-auto-compile').onclick = () => { toggleAutoCompile(); $('compile-opts-menu').classList.remove('open'); };
  if ($('opt-draft-compile')) $('opt-draft-compile').onclick = () => { toggleDraftCompile(); $('compile-opts-menu').classList.remove('open'); };
  if ($('btn-autocompile-toggle')) $('btn-autocompile-toggle').onclick = toggleAutoCompile;

  // Compiler & Privacy Settings Modal (Automatique / Serveur privé confidentiel Render / GitHub Actions)
  const VALID_COMPILER_MODES = new Set(['auto', 'render', 'github']);
  state.compilerMode = (() => {
    try {
      const saved = String(localStorage.getItem('latexnc_compiler_mode') || 'auto').trim();
      if (saved === 'private') return 'render';
      return VALID_COMPILER_MODES.has(saved) ? saved : 'auto';
    } catch (_) { return 'auto'; }
  })();
  function syncCompilerModeUi() {
    const mode = VALID_COMPILER_MODES.has(state.compilerMode) ? state.compilerMode : 'auto';
    const isEn = typeof window.getUiLang === 'function' && window.getUiLang() === 'en';
    const shortLbl = {
      auto: 'Auto',
      render: isEn ? 'Private' : 'Privé',
      github: 'GitHub',
    }[mode];
    if ($('lbl-compiler-opt')) $('lbl-compiler-opt').textContent = shortLbl;
    const list = $('compiler-mode-list');
    if (list) {
      list.querySelectorAll('[data-compiler-mode]').forEach((btn) => {
        const active = btn.getAttribute('data-compiler-mode') === mode;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-checked', String(active));
      });
    }
  }
  function warmupPrivateCompiler() {
    if (!state.useWorkerSession) return;
    const now = Date.now();
    if (now - (state.lastCompilerWarmupAt || 0) < 8 * 60_000) return;
    state.lastCompilerWarmupAt = now;
    fetch('/api/compile/warmup', { method: 'GET', credentials: 'same-origin' }).catch(() => {});
  }
  window.lncWarmupPrivateCompiler = warmupPrivateCompiler;
  function setCompilerMode(mode) {
    if (!VALID_COMPILER_MODES.has(mode)) return;
    state.compilerMode = mode;
    try { localStorage.setItem('latexnc_compiler_mode', mode); } catch (_) {}
    syncCompilerModeUi();
    if (mode === 'render') warmupPrivateCompiler();
  }
  function openSettingsModal() {
    syncCompilerModeUi();
    if ($('settings-modal')) $('settings-modal').classList.add('open');
  }
  function closeSettingsModal() {
    if ($('settings-modal')) $('settings-modal').classList.remove('open');
  }
  syncCompilerModeUi();
  if ($('opt-compiler-settings')) {
    $('opt-compiler-settings').onclick = () => {
      if ($('compile-opts-menu')) $('compile-opts-menu').classList.remove('open');
      openSettingsModal();
    };
  }
  if ($('btn-settings-done')) $('btn-settings-done').onclick = closeSettingsModal;
  if ($('settings-modal')) {
    $('settings-modal').addEventListener('click', (e) => {
      if (e.target === $('settings-modal')) closeSettingsModal();
    });
  }
  if ($('compiler-mode-list')) {
    $('compiler-mode-list').querySelectorAll('[data-compiler-mode]').forEach((btn) => {
      btn.onclick = () => {
        const mode = btn.getAttribute('data-compiler-mode');
        setCompilerMode(mode);
      };
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && $('settings-modal') && $('settings-modal').classList.contains('open')) {
      closeSettingsModal();
    }
  });
  window.addEventListener('lnc-lang-changed', syncCompilerModeUi);
  document.addEventListener('click', (e) => {
    if ($('ed-more-menu') && !e.target.closest('#ed-more-menu') && !e.target.closest('#btn-ed-more')) $('ed-more-menu').classList.remove('open');
    if ($('compile-opts-menu') && !e.target.closest('#compile-opts-menu') && !e.target.closest('#btn-compile-menu')) $('compile-opts-menu').classList.remove('open');
  });

  // Collapsible Formatting Bar
  let hideFmtBar = (() => { try { return localStorage.getItem('latexnc_hide_fmtbar') === '1'; } catch (_) { return false; } })();
  function applyFmtBarVisibility() {
    if ($('ed-fmt-bar')) $('ed-fmt-bar').classList.toggle('hidden-bar', hideFmtBar);
    if ($('ed-code-col')) $('ed-code-col').classList.toggle('fmt-hidden', hideFmtBar);
    if ($('btn-fmtbar-toggle')) $('btn-fmtbar-toggle').classList.toggle('on', !hideFmtBar);
  }
  applyFmtBarVisibility();
  if ($('btn-fmtbar-toggle')) {
    $('btn-fmtbar-toggle').onclick = () => {
      hideFmtBar = !hideFmtBar;
      try { localStorage.setItem('latexnc_hide_fmtbar', hideFmtBar ? '1' : '0'); } catch (_) {}
      applyFmtBarVisibility();
    };
  }
  if ($('btn-ed-settings-mini')) {
    $('btn-ed-settings-mini').onclick = (e) => {
      e.stopPropagation();
      const pop = $('ed-settings-pop');
      if (!pop) return;
      const wasOpen = pop.classList.contains('open');
      closeAllStudioPopovers();
      if (wasOpen) return;
      const r = $('btn-ed-settings-mini').getBoundingClientRect();
      pop.classList.add('open');
      pop.style.top = `${Math.round(r.bottom + 6)}px`;
      pop.style.left = `${Math.max(8, Math.min(window.innerWidth - 278, Math.round(r.right - 268)))}px`;
    };
  }

  // Clickable PDF Page Indicator + Live Scroll Sync (O(log N) pure arithmetic + lazy virtualized page renderer)
  let pdfPageScrollRaf = 0;
  function updateCurrentPdfPageIndicator() {
    const wrap = $('pdf-pages-wrap');
    const inp = $('pdf-page-inp');
    const cards = state.pdfCards || [];
    if (!wrap || !inp || document.activeElement === inp || !cards.length) return;
    const { center } = getVisiblePdfRange(state.pdfZoom);
    const card = cards[center];
    if (card && card._pageNum) inp.value = String(card._pageNum);
  }
  if ($('pdf-pages-wrap')) {
    $('pdf-pages-wrap').addEventListener('scroll', () => {
      const wrap = $('pdf-pages-wrap');
      if (!wrap || wrap.classList.contains('zooming')) return;
      if (!pdfPageScrollRaf) {
        pdfPageScrollRaf = requestAnimationFrame(() => {
          pdfPageScrollRaf = 0;
          updateCurrentPdfPageIndicator();
          const cards = state.pdfCards || [];
          if (cards.length) {
            const { first, last } = getVisiblePdfRange(state.pdfZoom);
            let needsImmediate = false;
            for (let i = first; i <= last; i++) {
              if (cards[i] && cards[i]._canvas && cards[i]._canvas.width === 0) {
                needsImmediate = true;
                break;
              }
            }
            scheduleVisiblePdfRender(needsImmediate);
          }
        });
      }
    }, { passive: true });
  }
  function jumpToPdfPage(num) {
    const wrap = $('pdf-pages-wrap');
    if (!wrap) return;
    const total = state.pdfNumPages || 0;
    if (!total) return;
    const p = Math.max(1, Math.min(total, parseInt(String(num || '1'), 10) || 1));
    if ($('pdf-page-inp')) $('pdf-page-inp').value = String(p);
    const card = (state.pdfCards || [])[p - 1];
    if (card) {
      wrap.scrollTo({ top: Math.max(0, Math.round(getPdfCardTop(card, state.pdfZoom) - 18)), behavior: 'smooth' });
      scheduleVisiblePdfRender(true);
    }
  }
  if ($('pdf-page-inp')) {
    $('pdf-page-inp').onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); jumpToPdfPage($('pdf-page-inp').value); $('pdf-page-inp').blur(); }
      else if (e.key === 'Escape') { $('pdf-page-inp').blur(); updateCurrentPdfPageIndicator(); }
    };
    $('pdf-page-inp').onblur = () => jumpToPdfPage($('pdf-page-inp').value);
  }

  // PDF Fullscreen & Presentation Mode (Cross-browser: Chrome, Firefox, macOS Safari)
  (() => {
    const col = $('ed-pdf-col');
    const fsBtn = $('btn-pdf-fullscreen');
    const presBtn = $('btn-pdf-present');
    const stage = $('pdf-pres-stage');
    const canvas = $('pdf-pres-canvas');
    const dock = $('pdf-pres-dock');
    const notch = $('pdf-pres-notch');
    const hud = $('pdf-pres-hud');
    const counterEl = $('pdf-pres-counter');
    const laserBtn = $('btn-pres-laser');
    const blackBtn = $('btn-pres-black');
    const exitBtn = $('btn-pres-exit');
    const laserDot = $('pdf-pres-laser');
    if (!col) return;

    let presenting = false;
    let presEnteredFs = false;
    let presPage = 1;
    let presRenderTask = null;
    let presRenderSeq = 0;
    let cursorTimer = null;
    let wheelLock = 0;
    let touchStartX = 0;
    let touchStartY = 0;

    function isPdfFullscreen() {
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
      return fsEl === col || col.classList.contains('pdf-fullscreen');
    }

    function syncFsClass() {
      const active = isPdfFullscreen();
      col.classList.toggle('is-fs', active);
      if (!active && presenting) exitPresentation(true, false);
      else if (active && presenting) requestAnimationFrame(() => renderPresentationSlide(presPage));
    }

    function wakeCursor() {
      if (!stage) return;
      stage.classList.remove('cursor-idle');
      if (cursorTimer) clearTimeout(cursorTimer);
      cursorTimer = setTimeout(() => {
        if (presenting && stage) stage.classList.add('cursor-idle');
      }, 2400);
    }

    function updatePresControls() {
      const total = state.pdfNumPages || 0;
      if (counterEl) counterEl.textContent = `${presPage} / ${total}`;
    }

    async function renderPresentationSlide(num) {
      if (!presenting || !state.pdfDoc || !canvas || !stage) return;
      const total = state.pdfNumPages || state.pdfDoc.numPages || 0;
      if (!total) return;
      presPage = Math.max(1, Math.min(total, num));
      updatePresControls();
      const seq = ++presRenderSeq;
      if (presRenderTask && typeof presRenderTask.cancel === 'function') {
        try { presRenderTask.cancel(); } catch (_) {}
      }
      try {
        const page = await state.pdfDoc.getPage(presPage);
        if (!presenting || seq !== presRenderSeq) return;
        const baseVp = page.getViewport({ scale: 1 });
        const stageW = Math.max(320, stage.clientWidth || window.innerWidth);
        const stageH = Math.max(240, stage.clientHeight || window.innerHeight);
        const cssScale = Math.min(stageW / baseVp.width, stageH / baseVp.height);
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        const vp = page.getViewport({ scale: cssScale * dpr });
        const off = document.createElement('canvas');
        off.width = Math.max(1, Math.round(vp.width));
        off.height = Math.max(1, Math.round(vp.height));
        const offCtx = off.getContext('2d', { alpha: false });
        offCtx.fillStyle = '#ffffff';
        offCtx.fillRect(0, 0, off.width, off.height);
        const task = page.render({ canvasContext: offCtx, viewport: vp });
        presRenderTask = task;
        await task.promise;
        if (!presenting || seq !== presRenderSeq) return;
        canvas.width = off.width;
        canvas.height = off.height;
        canvas.style.width = `${Math.round(baseVp.width * cssScale)}px`;
        canvas.style.height = `${Math.round(baseVp.height * cssScale)}px`;
        const ctx = canvas.getContext('2d', { alpha: false });
        ctx.drawImage(off, 0, 0);
      } catch (err) {
        if (err && err.name === 'RenderingCancelledException') return;
      }
    }

    async function startPresentation() {
      if (!state.pdfDoc || !state.pdfNumPages) {
        toast('Compilez d’abord le PDF pour lancer le mode présentation.');
        return;
      }
      const cur = parseInt(($('pdf-page-inp') && $('pdf-page-inp').value) || '1', 10) || 1;
      const wasFs = isPdfFullscreen();
      presEnteredFs = !wasFs;
      if (!wasFs) {
        let enteredNative = false;
        if (col.requestFullscreen) {
          try { await col.requestFullscreen(); enteredNative = true; } catch (_) {}
        } else if (col.webkitRequestFullscreen) {
          try { col.webkitRequestFullscreen(); enteredNative = true; } catch (_) {}
        }
        if (!enteredNative) col.classList.add('pdf-fullscreen');
        syncFsClass();
      }
      presenting = true;
      col.classList.add('pdf-presenting');
      if (stage) {
        stage.classList.remove('blank-black', 'laser-on', 'laser-vis', 'cursor-idle', 'dock-hover');
      }
      if (dock) dock.classList.remove('dock-open');
      if (laserBtn) laserBtn.classList.remove('active');
      if (blackBtn) blackBtn.classList.remove('active');
      wakeCursor();
      requestAnimationFrame(() => renderPresentationSlide(cur));
    }

    async function exitPresentation(syncPage = true, closeFs = true) {
      if (!presenting) return;
      presenting = false;
      const shouldCloseFs = closeFs && presEnteredFs;
      presEnteredFs = false;
      if (cursorTimer) { clearTimeout(cursorTimer); cursorTimer = null; }
      if (presRenderTask && typeof presRenderTask.cancel === 'function') {
        try { presRenderTask.cancel(); } catch (_) {}
      }
      col.classList.remove('pdf-presenting');
      if (stage) stage.classList.remove('blank-black', 'laser-on', 'laser-vis', 'cursor-idle', 'dock-hover');
      if (dock) dock.classList.remove('dock-open');
      if (laserBtn) laserBtn.classList.remove('active');
      if (blackBtn) blackBtn.classList.remove('active');
      if (shouldCloseFs) {
        const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
        if (fsEl === col) {
          try {
            if (document.exitFullscreen) await document.exitFullscreen();
            else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
          } catch (_) {}
        }
        col.classList.remove('pdf-fullscreen');
        syncFsClass();
      }
      if (syncPage && presPage >= 1) jumpToPdfPage(presPage);
    }

    function toggleLaser() {
      if (!stage || !laserBtn) return;
      const on = stage.classList.toggle('laser-on');
      laserBtn.classList.toggle('active', on);
      if (!on) stage.classList.remove('laser-vis');
    }

    function toggleBlankBlack() {
      if (!stage || !blackBtn) return;
      const on = stage.classList.toggle('blank-black');
      blackBtn.classList.toggle('active', on);
    }

    if (fsBtn) {
      fsBtn.onclick = async () => {
        const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
        if (fsEl === col) {
          exitPresentation(true);
          try {
            if (document.exitFullscreen) await document.exitFullscreen();
            else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
          } catch (_) {}
          col.classList.remove('pdf-fullscreen');
          syncFsClass();
          return;
        }
        if (col.classList.contains('pdf-fullscreen')) {
          exitPresentation(true);
          col.classList.remove('pdf-fullscreen');
          syncFsClass();
          return;
        }
        if (col.requestFullscreen) {
          try { await col.requestFullscreen(); syncFsClass(); return; } catch (_) {}
        } else if (col.webkitRequestFullscreen) {
          try { col.webkitRequestFullscreen(); syncFsClass(); return; } catch (_) {}
        }
        col.classList.add('pdf-fullscreen');
        syncFsClass();
      };
    }

    document.addEventListener('fullscreenchange', syncFsClass);
    document.addEventListener('webkitfullscreenchange', syncFsClass);

    if (presBtn) presBtn.onclick = () => startPresentation();
    if (laserBtn) laserBtn.onclick = (e) => { e.stopPropagation(); toggleLaser(); };
    if (blackBtn) blackBtn.onclick = (e) => { e.stopPropagation(); toggleBlankBlack(); };
    if (exitBtn) exitBtn.onclick = (e) => { e.stopPropagation(); exitPresentation(true, true); };

    if (dock) {
      dock.addEventListener('mouseenter', () => {
        if (stage) stage.classList.add('dock-hover');
      });
      dock.addEventListener('mouseleave', () => {
        if (stage) stage.classList.remove('dock-hover');
      });
    }
    if (notch && dock) {
      notch.addEventListener('click', (e) => {
        e.stopPropagation();
        dock.classList.toggle('dock-open');
      });
    }

    if (stage) {
      stage.addEventListener('mousemove', (e) => {
        if (!presenting) return;
        wakeCursor();
        if (stage.classList.contains('laser-on') && laserDot) {
          laserDot.style.left = `${e.clientX}px`;
          laserDot.style.top = `${e.clientY}px`;
          stage.classList.add('laser-vis');
        }
      });
      stage.addEventListener('mouseleave', () => {
        if (stage) stage.classList.remove('laser-vis', 'dock-hover');
      });
      // PowerPoint-style: left-click anywhere advances to next slide, right-click goes back
      stage.addEventListener('click', (e) => {
        if (!presenting) return;
        if (dock && dock.contains(e.target)) return;
        if (dock && dock.classList.contains('dock-open')) {
          dock.classList.remove('dock-open');
          return;
        }
        if (stage.classList.contains('blank-black')) {
          toggleBlankBlack();
          return;
        }
        renderPresentationSlide(presPage + 1);
      });
      stage.addEventListener('contextmenu', (e) => {
        if (!presenting) return;
        e.preventDefault();
        if (dock && dock.contains(e.target)) return;
        if (stage.classList.contains('blank-black')) {
          toggleBlankBlack();
          return;
        }
        renderPresentationSlide(presPage - 1);
      });
      stage.addEventListener('wheel', (e) => {
        if (!presenting) return;
        e.preventDefault();
        const now = Date.now();
        if (now - wheelLock < 220) return;
        if (Math.abs(e.deltaY) < 12 && Math.abs(e.deltaX) < 12) return;
        wheelLock = now;
        const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        renderPresentationSlide(delta > 0 ? presPage + 1 : presPage - 1);
      }, { passive: false });
      stage.addEventListener('touchstart', (e) => {
        if (!presenting || !e.touches || !e.touches[0]) return;
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
      }, { passive: true });
      stage.addEventListener('touchend', (e) => {
        if (!presenting || !e.changedTouches || !e.changedTouches[0]) return;
        if (dock && dock.contains(e.target)) return;
        const dx = e.changedTouches[0].clientX - touchStartX;
        const dy = e.changedTouches[0].clientY - touchStartY;
        if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          renderPresentationSlide(dx < 0 ? presPage + 1 : presPage - 1);
        }
      }, { passive: true });
    }

    let resizeTimer = null;
    window.addEventListener('resize', () => {
      if (!presenting) return;
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => renderPresentationSlide(presPage), 90);
    });

    document.addEventListener('keydown', (e) => {
      if (presenting) {
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          if (stage && stage.classList.contains('blank-black')) toggleBlankBlack();
          else renderPresentationSlide(presPage + 1);
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === 'Backspace') {
          e.preventDefault();
          if (stage && stage.classList.contains('blank-black')) toggleBlankBlack();
          else renderPresentationSlide(presPage - 1);
        } else if (e.key === 'Home') {
          e.preventDefault();
          renderPresentationSlide(1);
        } else if (e.key === 'End') {
          e.preventDefault();
          renderPresentationSlide(state.pdfNumPages || 1);
        } else if (e.key === 'l' || e.key === 'L') {
          e.preventDefault();
          toggleLaser();
        } else if (e.key === 'b' || e.key === 'B' || e.key === '.') {
          e.preventDefault();
          toggleBlankBlack();
        } else if (e.key === 'p' || e.key === 'P') {
          e.preventDefault();
          exitPresentation(true);
        } else if (e.key === 'Escape') {
          exitPresentation(true);
        }
        return;
      }
      if (e.key === 'Escape' && col.classList.contains('pdf-fullscreen')) {
        col.classList.remove('pdf-fullscreen');
        syncFsClass();
      }
    });
  })();

  // --- Overleaf-style editing assists: auto-close pairs, \begin{x} -> \end{x}, skip-over, pair delete ---
  (() => {
    const ed = $('code-editor');
    const btn = $('btn-autoclose-toggle');
    let on = true;
    try { on = localStorage.getItem('latexnc_autoclose') !== '0'; } catch (_) {}
    const paint = () => { btn.classList.toggle('on', on); btn.title = on ? 'Fermeture auto des paires : activée' : 'Fermeture auto des paires : désactivée'; };
    paint();
    btn.onclick = () => { on = !on; try { localStorage.setItem('latexnc_autoclose', on ? '1' : '0'); } catch (_) {} paint(); };
    const pairs = { '{': '}', '[': ']', '(': ')', '$': '$' };
    const edit = (s, e, text, caret) => {
      const sh = $('code-shell');
      preInputScrollTop = sh ? sh.scrollTop : null;
      ed.focus({ preventScroll: true });
      ed.setRangeText(text, s, e, 'end');
      ed.setSelectionRange(caret, caret);
      ed.dispatchEvent(new Event('input', { bubbles: true }));
    };
    ed.addEventListener('keydown', (ev) => {
      if (!on || ed.readOnly || ev.ctrlKey || ev.metaKey || ev.altKey || ev.isComposing) return;
      const v = ed.value, s = ed.selectionStart, e = ed.selectionEnd;
      const k = ev.key;
      if (pairs[k]) {
        if (k === '$' && v[s - 1] === '\\') return;
        if (s === e && v[s] === pairs[k] && (k === '$' || false)) { ev.preventDefault(); ed.setSelectionRange(s + 1, s + 1); return; }
        ev.preventDefault();
        const sel = v.slice(s, e);
        if (k === '$' && s === e && v[s - 1] === '$' && v[s] === '$') { edit(s, e, '$', s + 1); return; }
        ed.focus();
        ed.setRangeText(k + sel + pairs[k], s, e, 'end');
        ed.setSelectionRange(s + 1, s + 1 + sel.length);
        ed.dispatchEvent(new Event('input', { bubbles: true }));
      } else if ((k === '}' || k === ']' || k === ')') && s === e && v[s] === k) {
        ev.preventDefault(); ed.setSelectionRange(s + 1, s + 1);
      } else if (k === 'Backspace' && s === e && s > 0 && pairs[v[s - 1]] === v[s] && v[s - 1] !== '$') {
        ev.preventDefault();
        ed.setSelectionRange(s - 1, s + 1);
        edit(s - 1, s + 1, '', s - 1);
      } else if (k === 'Enter' && s === e) {
        const lineStart = v.lastIndexOf('\n', s - 1) + 1;
        const before = v.slice(lineStart, s);
        const m = before.match(/^(\s*)\\begin\{([^}]+)\}$/);
        if (m && !new RegExp('\\\\end\\{' + m[2].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\}').test(v.slice(s))) {
          ev.preventDefault();
          const ind = m[1];
          const ins = `\n${ind}  \n${ind}\\end{${m[2]}}`;
          edit(s, e, ins, s + 1 + ind.length + 2);
        } else if (v[s - 1] === '{' && v[s] === '}') {
          ev.preventDefault();
          const ind = (before.match(/^\s*/) || [''])[0];
          edit(s, e, `\n${ind}  \n${ind}`, s + 1 + ind.length + 2);
        }
      }
    });
    // typing "\begin{env}" closing brace → auto \end
  })();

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
      copilot: '<svg viewBox="0 0 24 24" fill="none" stroke="url(#lnc-copilot-grad)" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round"><path d="M4 13v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2"/><rect x="3" y="11" width="8" height="7" rx="3"/><rect x="13" y="11" width="8" height="7" rx="3"/><line x1="11" y1="14" x2="13" y2="14"/><line x1="6.8" y1="14.5" x2="6.8" y2="15.5"/><line x1="17.2" y1="14.5" x2="17.2" y2="15.5"/></svg>',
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

  // --- UI language (FR / EN native) ---
  const I18N = {
    fr: { fileTree: 'Fichiers', fileOutline: 'Plan', newFile: 'Nouveau fichier', newFolder: 'Nouveau dossier', upload: 'Importer', uploadFiles: 'Importer des fichiers…', uploadFolder: 'Importer un dossier…', delete: 'Supprimer', logout: 'Déconnexion', modeEditing: 'Édition', modeEditingDesc: 'Modifier le contenu directement', modeReviewing: 'Révision', modeReviewingDesc: 'Commenter chaque ligne et proposer un remplacement', reviewPanel: 'Révision', trackChanges: 'Suivi des modifications', trackForYou: 'Pour moi', trackForAll: 'Pour tous', dashAll: 'Tous les projets', dashMine: 'Vos projets', dashShared: 'Partagés avec vous', dashArchive: 'Archives', dashTags: 'Étiquettes', dashInvites: 'Invitations', dashTrash: 'Corbeille', dashModeration: 'Modération', visualMode: 'Visuel', zoomPanel: 'Zoom panneau', wsPersonal: 'Espace de travail personnel', wsShared: 'Espace de travail partagé', noSearchMatch: 'Aucun fichier correspondant', historyTitle: 'Historique des versions', refresh: '↻ Actualiser', close: 'Fermer', restoreVer: '↺ Restaurer cette version', dropUpload: 'Déposez vos fichiers ou dossiers pour importer', noOutline: 'Aucune section' },
    en: { fileTree: 'Files', fileOutline: 'Outline', newFile: 'New file', newFolder: 'New folder', upload: 'Upload', uploadFiles: 'Upload files…', uploadFolder: 'Upload folder…', delete: 'Delete', logout: 'Log out', modeEditing: 'Editing', modeEditingDesc: 'Edit content directly', modeReviewing: 'Reviewing', modeReviewingDesc: 'Comment on any line and suggest a replacement', reviewPanel: 'Review', trackChanges: 'Track Changes', trackForYou: 'For you', trackForAll: 'For everyone', dashAll: 'All projects', dashMine: 'Your projects', dashShared: 'Shared with you', dashArchive: 'Archive', dashTags: 'Project tags', dashInvites: 'Invitations', dashTrash: 'Trash', dashModeration: 'Moderation', visualMode: 'Visual', zoomPanel: 'Panel zoom', wsPersonal: 'Personal workspace', wsShared: 'Shared workspace', noSearchMatch: 'No matching files', historyTitle: 'Version history', refresh: '↻ Refresh', close: 'Close', restoreVer: '↺ Restore this version', dropUpload: 'Drop files or folders to upload', noOutline: 'No sections' },
  };
  let uiLang = 'fr';
  try { uiLang = localStorage.getItem('latexnc_ui_lang') || 'fr'; } catch (_) {}
  window.uiT = (key) => (I18N[uiLang === 'en' ? 'en' : 'fr'][key]) || key;
  function applyUiLang() {
    const d = I18N[uiLang === 'en' ? 'en' : 'fr'];
    document.documentElement.lang = uiLang === 'en' ? 'en' : 'fr';
    document.querySelectorAll('[data-i18n]').forEach((n) => { if (d[n.dataset.i18n]) n.textContent = d[n.dataset.i18n]; });
    if (typeof updateSidebarWorkspaceLabel === 'function') updateSidebarWorkspaceLabel();
    if (typeof renderWebOutline === 'function') renderWebOutline();
    if (typeof renderProjectsList === 'function' && state.repos && state.repos.length) renderProjectsList();
    else if (typeof renderDashTags === 'function') renderDashTags();
    if (window.lncSetEn) window.lncSetEn(uiLang === 'en');
    if (typeof window.lncRefreshAiLang === 'function') window.lncRefreshAiLang();
  }
  if (uiLang !== 'en') uiLang = 'fr';
  const langSel = $('lang-select');
  langSel.value = uiLang;
  langSel.onchange = () => {
    uiLang = langSel.value === 'en' ? 'en' : 'fr';
    try { localStorage.setItem('latexnc_ui_lang', uiLang); } catch (_) {}
    applyUiLang();
    if (typeof applyWebTheme === 'function') applyWebTheme(document.documentElement.dataset.theme);
    if (typeof window.refreshSuggestUi === 'function') window.refreshSuggestUi();
    if (typeof window.lncRefreshVisualIfOpen === 'function') window.lncRefreshVisualIfOpen(true);
    if (typeof window.lncRefreshAiLang === 'function') window.lncRefreshAiLang();
    if (typeof activateDashFilter === 'function' && $('panel-projects') && $('panel-projects').classList.contains('active')) {
      activateDashFilter(typeof projFilterMode === 'string' ? projFilterMode : 'all');
    }
  };
  applyUiLang();
  if (typeof applyWebTheme === 'function') applyWebTheme(document.documentElement.dataset.theme);
  if (typeof window.refreshSuggestUi === 'function') window.refreshSuggestUi();

  // Boot (Same-origin Workers Static Assets + /auth/me & /auth/exchange — GitHub OAuth only, zero manual PAT UI)
  try {
    const cachedCfg = JSON.parse(sessionStorage.getItem('latexnc_pub_cfg_v1') || 'null');
    if (cachedCfg && typeof cachedCfg === 'object') {
      if (cachedCfg.org) state.org = cachedCfg.org;
      if (cachedCfg.hubRepo) state.hubRepo = cachedCfg.hubRepo;
      if (cachedCfg.clientId && !oauthClientId) oauthClientId = cachedCfg.clientId;
    }
  } catch (_) {}
  updateLandingLinks();
  const redirectUri = `${location.origin}/`;

  function showOAuthError(msg) {
    if ($('oauth-loading-box')) $('oauth-loading-box').style.display = 'none';
    if (oauthClientId) {
      setupOAuthButton(oauthClientId);
      return;
    }
    if ($('oauth-oneclick-box')) $('oauth-oneclick-box').style.display = 'none';
    if ($('oauth-error-msg')) {
      const isEn = window.getUiLang() === 'en';
      $('oauth-error-msg').textContent = msg || (isEn
        ? 'Unable to reach the GitHub OAuth service right now. Please try again in a moment.'
        : 'Impossible de joindre le service GitHub OAuth pour le moment. Réessayez dans un instant.');
    }
    if ($('oauth-error-box')) $('oauth-error-box').style.display = 'flex';
  }

  function applyPublicConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    if (cfg.org) state.org = cfg.org;
    if (cfg.hubRepo) state.hubRepo = cfg.hubRepo;
    if (cfg.clientId) oauthClientId = cfg.clientId;
    try {
      sessionStorage.setItem('latexnc_pub_cfg_v1', JSON.stringify({
        org: state.org,
        hubRepo: state.hubRepo,
        clientId: oauthClientId,
      }));
    } catch (_) {}
    updateLandingLinks();
    if ($('oauth-loading-box')) $('oauth-loading-box').style.display = 'none';
    if (oauthClientId) {
      setupOAuthButton(oauthClientId);
    } else {
      showOAuthError();
    }
  }

  function setupOAuthButton(clientId) {
    if (!clientId) return;
    const startOAuthWithState = (scopes) => {
      const st = rtRandomHex(16);
      try { sessionStorage.setItem('latexnc_oauth_state', st); } catch (_) {}
      return `https://github.com/login/oauth/authorize?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&scope=${encodeURIComponent(scopes)}&state=${encodeURIComponent(st)}`;
    };
    window.lncStartGithubOAuth = (scopes = 'repo read:org read:user workflow') => {
      location.href = startOAuthWithState(scopes);
    };
    $('btn-oauth-login').href = '#';
    $('btn-oauth-login').onclick = (ev) => {
      ev.preventDefault();
      window.lncStartGithubOAuth('repo read:org read:user workflow');
    };
    if ($('oauth-loading-box')) $('oauth-loading-box').style.display = 'none';
    if ($('oauth-error-box')) $('oauth-error-box').style.display = 'none';
    $('oauth-oneclick-box').style.display = 'flex';
  }

  async function restoreSameOriginSession() {
    if (!oauthClientId && $('oauth-loading-box')) $('oauth-loading-box').style.display = 'block';
    if ($('oauth-error-box')) $('oauth-error-box').style.display = 'none';
    try {
      const r = await fetch('/auth/me', { credentials: 'same-origin' });
      const d = await r.json().catch(() => null);
      if (d && d.config) {
        applyPublicConfig(d.config);
      } else {
        // Fallback to lightweight /auth/config so OAuth 1-click sign-in stays available even if /auth/me had a transient error
        const cr = await fetch('/auth/config', { credentials: 'same-origin' }).catch(() => null);
        const cd = cr ? await cr.json().catch(() => null) : null;
        if (cd && cd.clientId) applyPublicConfig(cd);
        else showOAuthError((d && d.message) || '');
      }
      if (d && d.authenticated && d.user) return loginWithWorkerSession(d.user, d.isSiteAdmin, d.csrfToken, d.adminIds);
    } catch (_) {
      showOAuthError();
    }
  }
  if ($('btn-oauth-retry')) $('btn-oauth-retry').onclick = () => restoreSameOriginSession();

  if (oauthClientId) setupOAuthButton(oauthClientId);

  let handlingOAuthCode = false;
  const bootParams = new URLSearchParams(location.search);
  const bootCode = bootParams.get('code');
  const returnedState = bootParams.get('state') || '';
  if (bootCode) {
    handlingOAuthCode = true;
    history.replaceState({}, '', redirectUri);
    let expectedState = '';
    try {
      expectedState = sessionStorage.getItem('latexnc_oauth_state') || '';
      sessionStorage.removeItem('latexnc_oauth_state');
    } catch (_) {}
    if (!returnedState || !expectedState || returnedState !== expectedState) {
      toast('Connexion OAuth refusée : paramètre state invalide ou expiré (protection anti-CSRF). Veuillez réessayer.', 5500);
      restoreSameOriginSession();
    } else {
      toast('Connexion GitHub sécurisée en cours...');
      fetch('/auth/exchange', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: bootCode, redirect_uri: redirectUri }),
      })
        .then((r) => r.json())
        .then((d) => {
          if (d && d.ok && d.user) {
            return loginWithWorkerSession(d.user, d.isSiteAdmin, d.csrfToken, d.adminIds).then(() => {
              try {
                if (sessionStorage.getItem('latexnc_post_oauth_view') === 'trash') {
                  sessionStorage.removeItem('latexnc_post_oauth_view');
                  activateDashFilter('trash');
                }
              } catch (_) {}
            });
          }
          throw new Error((d && (d.message || d.error_description || d.error)) || 'Échec connexion OAuth');
        })
        .catch((e) => {
          toast(`Erreur connexion : ${e.message}`, 5000);
          restoreSameOriginSession();
        });
    }
  }
  if (!handlingOAuthCode) {
    restoreSameOriginSession();
  }
})();


(() => {
  const EN = {
    'Mes projets':'My projects','📁 Mes projets':'📁 My projects','📝 Éditeur':'📝 Editor','Éditeur':'Editor','🔔 Demandes':'🔔 Requests','🔐 Gérer les accès':'🔐 Manage access','Déconnexion':'Log out','Se déconnecter':'Log out',
    'Projets autorisés':'Authorized projects','Seuls les projets privés auxquels vous avez accès apparaissent ici.':'Only private projects you can access appear here.',
    '+ Nouveau projet privé':'+ New private project','↻ Actualiser':'↻ Refresh','Actualiser':'Refresh','Lecture seule':'Read only','Demandes d’accès en attente':'Pending access requests',
    'Projets privés de l’organisation auxquels vous êtes autorisé(e) à accéder.':'Private organization projects you are allowed to access.','Projet :':'Project:','+ Ajouter':'+ Add',
    '↻ Recompiler':'↻ Recompile','Recompiler':'Recompile','Compilation...':'Compiling...','Aperçu PDF prêt':'PDF preview ready','✓ Enregistré':'✓ Saved','Modification…':'Editing…','Sauvegarde…':'Saving…','⚠ Non enregistré':'⚠ Not saved',
    'Fermer':'Close','Annuler':'Cancel','Supprimer':'Delete','🗑 Supprimer':'🗑 Delete','Confirmer la suppression':'Confirm deletion','Comparer':'Compare','↺ Restaurer':'↺ Restore','↺ Restaurer cette version':'↺ Restore this version','Comparaison':'Comparison',
    'Zoom panneau':'Panel zoom','Projets':'Projects','Menu':'Menu','Historique':'History','Fichiers':'Files','Arborescence':'File tree','Plan du fichier':'File outline','Aucune section':'No sections',
    'Nouveau fichier':'New file','Nouveau dossier':'New folder','Importer':'Upload','Historique des versions':'Version history','Menu du projet':'Project menu','Télécharger':'Download','Actions':'Actions',
    'Paramètres de compilation':'Compile settings','Paramètres de l\'éditeur':'Editor settings','Compilateur':'Compiler','Document principal':'Main document','Thème global':'Global theme','Thème éditeur':'Editor theme','Taille police':'Font size','Interligne':'Line spacing',
    'Aperçu math':'Math preview','Langue':'Language','Retour à la ligne (Word wrap)':'Word wrap','Auto-complétion':'Autocomplete','Fermeture auto des accolades':'Auto-close brackets','Vérification syntaxique (lint)':'Syntax check (lint)','Correcteur orthographique':'Spell checker',
    'Sombre':'Dark','Clair':'Light','Large':'Wide','Éditeur seul':'Editor only','PDF seul':'PDF only','Éditeur + PDF':'Editor + PDF','Visuel':'Visual','Paragraphe':'Paragraph','Chapitre':'Chapter',
    'Suivant':'Next','Remplacer':'Replace','Tout':'All','Enregistrer':'Save','Logs & Sorties':'Logs & outputs','Problèmes':'Problems','Log brut':'Raw log','Prêt':'Ready','Aucun aperçu PDF':'No PDF preview','Recompiler maintenant':'Recompile now',
    'Mes Projets LaTeXNC':'My LaTeXNC projects','+ Nouveau projet':'+ New project','← Retour à l\'éditeur':'← Back to editor','Tous les projets':'All projects','Nom du projet':'Project name','Modifié':'Modified','Recherche projet':'Project search','Révision':'Review','Nommées':'Named','Équipe (GitHub)':'Team (GitHub)','Largeur':'Width','Hauteur':'Height','Locaux':'Local','Partagés':'Shared',
    '✉️ Demander l’accès (connexion GitHub)':'✉️ Request access (GitHub sign-in)','🔑 Se connecter avec GitHub':'🔑 Sign in with GitHub','Se connecter →':'Sign in →','Appliquer':'Apply','Configuration de l’organisation':'Organization setup','☀ Thème':'☀ Theme',
    'Statistiques & Nombre de mots':'Statistics & word count','Chargement de l’historique...':'Loading history...','Chargement du diff...':'Loading diff...','Aucune différence sur ce fichier.':'No differences in this file.',
    'Annuler (Ctrl+Z)':'Undo (Ctrl+Z)','Rétablir (Ctrl+Y)':'Redo (Ctrl+Y)','Changer de thème (Clair / Sombre)':'Change theme (Light / Dark)','Télécharger le PDF':'Download PDF','Recompiler le PDF':'Recompile PDF','Rechercher...':'Search...','Remplacer par...':'Replace with...','Rechercher un projet...':'Search for a project...',
    'Nouveau fichier, dossier ou importer':'New file, folder or upload','Trier par':'Sort by','Nom':'Name','Type de fichier':'File type','Trier':'Sort','Fermer le panneau latéral':'Close side panel','Tout replier / déplier':'Collapse / expand all','Options':'Options','Renommer':'Rename','Télécharger (.zip)':'Download (.zip)',
    '📄 Nouveau fichier':'📄 New file','📁 Nouveau dossier':'📁 New folder','✎ Renommer':'✎ Rename','⬇ Télécharger':'⬇ Download','↗ Déplacer vers…':'↗ Move to…','✎ Renommer le dossier':'✎ Rename folder','🗑 Supprimer le dossier':'🗑 Delete folder',
    '📄 Nouveau fichier dans ce dossier':'📄 New file in this folder','📁 Nouveau dossier dans ce dossier':'📁 New folder in this folder','⬆ Importer dans ce dossier':'⬆ Upload into this folder','⬆ Importer des fichiers':'⬆ Upload files',
    'Tout sélectionner':'Select all','Tout sélectionner (mes projets)':'Select all (my projects)','✎ Renommer':'✎ Rename','Ouvrir →':'Open →','Nouveau projet privé LaTeXNC':'New private LaTeXNC project','📂 Importer (.zip / dossier / fichiers)':'📂 Import (.zip / folder / files)','📝 Coller du code':'📝 Paste code','📄 Nouveau modèle':'📄 New template','Modèle de départ':'Starter template','✓ Créer et ouvrir':'✓ Create & open','Supprimer le(s) projet(s)':'Delete project(s)','🗑 Supprimer définitivement':'🗑 Delete permanently','✕ Vider':'✕ Clear','Aucun projet ne correspond à la recherche.':'No matching projects.',
    '🤝 Communauté & Demandes':'🤝 Community & Requests','🛡 Modération':'🛡 Moderation','🔒 Projets privés (personnels)':'🔒 Private projects (personal)','👥 Mes projets partagés (Propriétaire)':'👥 My shared projects (Owner)','🤝 Projets partagés avec moi':'🤝 Shared with me','👥 Collaborateurs':'👥 Collaborators','+ Inviter':'+ Invite','✕ Retirer':'✕ Remove','🚫 Bannir':'🚫 Ban','✓ Débannir':'✓ Unban','Demandes de collaboration reçues':'Incoming collaboration requests','Rechercher un profil GitHub...':'Search a GitHub profile...','🛡 Modération LaTeXNC (Administrateur)':'🛡 LaTeXNC Moderation (Administrator)','Collaborateurs actuels de ce projet (modifier les droits ou retirer)':'Current collaborators on this project (change role or remove)','Ajouter un collaborateur':'Add a collaborator','🔒 Privé':'🔒 Private','Membre':'Member','Admin':'Admin',
    'Tous':'All','Vos projets':'Your projects','Partagés avec vous':'Shared with you','Privé':'Private','Partagé · Édition':'Shared · Edit','Partagé · Lecture':'Shared · Read-only',
    'Communauté & Demandes':'Community & Requests','Modération':'Moderation','Modération LaTeXNC (Administrateur)':'LaTeXNC Moderation (Administrator)','Collaborateurs':'Collaborators',
    'Titre':'Title','Propriétaire':'Owner','Dernière modification':'Last modified','Dernière modification ↓':'Last modified ↓','Dernière modification ↑':'Last modified ↑',
    'Paramètres de l’éditeur':'Editor settings','Couleurs du code':'Code colors','Zoom du code':'Code zoom','Fermeture auto des paires':'Auto-close pairs','Aperçu math au survol':'Math preview on hover',
    'Retour à Mes projets (Accueil)':'Back to My projects (Home)','Retour à Mes projets':'Back to My projects',
    'Paramètres de l\'éditeur (Couleurs du code, Zoom, Aperçu math)':'Editor settings (Code colors, Zoom, Math preview)',
    'Thème de l\'éditeur de code (indépendant du thème global)':'Code editor theme (independent of global theme)',
    'Zoom indépendant du code (ou Ctrl + Molette)':'Independent code zoom (or Ctrl + Wheel)',
    'Zoom indépendant de la visualisation PDF (ou Ctrl + Molette)':'Independent PDF zoom (or Ctrl + Wheel)',
    'Réduire la police du code':'Decrease code font size','Agrandir la police du code':'Increase code font size',
    'Dézoomer le PDF':'Zoom out PDF','Zoomer le PDF':'Zoom in PDF','Dézoomer la colonne fichiers':'Zoom out file tree','Zoomer la colonne fichiers':'Zoom in file tree',
    'Collaborateurs connectés en direct':'Live collaborators','Télécharger le fichier .zip':'Download .zip file','Télécharger les sources du projet (.zip)':'Download project sources (.zip)',
    'Télécharger le projet (.zip)':'Download project (.zip)','Plus d’options':'More options','Sélectionner':'Select','☀ Clair':'☀ Light','🌙 Sombre':'🌙 Dark',
    'Gras (Ctrl+B)':'Bold (Ctrl+B)','Italique (Ctrl+I)':'Italic (Ctrl+I)','Math en ligne ($...$)':'Inline math ($...$)','Équation en bloc (\\[...\\])':'Display equation (\\[...\\])',
    'Palette de symboles LaTeX':'LaTeX symbol palette','Insérer un lien (\\href)':'Insert link (\\href)','Référence croisée (\\ref)':'Cross-reference (\\ref)','Citation (\\cite)':'Citation (\\cite)',
    'Insérer une figure':'Insert figure','Insérer un tableau':'Insert table','Liste à puces (itemize)':'Bulleted list (itemize)','Liste numérotée (enumerate)':'Numbered list (enumerate)',
    'Commenter / décommenter (Ctrl+/)':'Comment / uncomment (Ctrl+/)','Insérer une section / titre (TT)':'Insert section / heading (TT)',
    'Replier / déplier les fichiers':'Collapse / expand files','Replier / déplier le plan':'Collapse / expand outline','Glisser verticalement pour redimensionner Fichiers / Plan':'Drag vertically to resize Files / Outline',
    'Vos projets privés personnels, vos projets partagés dont vous êtes propriétaire, et les projets partagés avec vous.':'Your personal private projects, shared projects you own, and projects shared with you.',
    'Aucun projet dans cette catégorie.':'No projects in this category.',
    'Les membres souhaitant collaborer sur vos projets apparaissent ici. Cochez les projets et droits à accorder.':'Members requesting to collaborate on your projects appear here. Select projects and permissions to grant.',
    'Membres inscrits sur LaTeXNC — Demander à collaborer':'Registered LaTeXNC members — Request collaboration',
    'Cliquez sur un ou plusieurs profils GitHub inscrits sur LaTeXNC pour leur envoyer une demande de collaboration.':'Click one or more registered GitHub profiles on LaTeXNC to send a collaboration request.',
    'Message optionnel (ex: Projet MATH-H-301, groupe 4)':'Optional message (e.g. Project MATH-H-301, group 4)','Envoyer une demande':'Send request',
    'Gérez les utilisateurs inscrits et bannissez/débannissez des comptes GitHub en cas d’abus. Vous seul disposez de ces droits.':'Manage registered users and ban/unban GitHub accounts in case of abuse. Only you have these permissions.',
    'Filtrer les utilisateurs...':'Filter users...','Bannir un @login GitHub...':'Ban a GitHub @login...','Bannir':'Ban','Débannir':'Unban',
    'Rechercher un profil ou saisir un @login...':'Search a profile or enter a @login...','Login GitHub sélectionné ou saisi (ex: prenom-nom)':'Selected or typed GitHub login (e.g. first-last)','Lecture & Écriture':'Read & Write',
    'Connectez-vous avec votre compte GitHub':'Sign in with your GitHub account','Se connecter avec GitHub':'Sign in with GitHub','LaTeXNC Web — Éditeur LaTeX collaboratif':'LaTeXNC Web — Collaborative LaTeX Editor',
    'Connexion officielle GitHub OAuth en 1 clic — vos projets privés restent 100 % privés et votre abonnement GitHub Copilot est directement compatible.':'Official 1-click GitHub OAuth sign-in — your private projects remain 100% private and your GitHub Copilot subscription works out of the box.',
    'Chargement…':'Loading…',
    'Votre clé est scellée côté serveur dans un cookie HttpOnly chiffré (aucun stockage dans localStorage) et vos invitations sont acceptées automatiquement.':'Your token is sealed server-side in an encrypted HttpOnly cookie (never stored in localStorage) and your invitations are accepted automatically.',
    'Accès suspendu':'Access suspended','Votre compte GitHub a été banni de LaTeXNC par l’administrateur.':'Your GitHub account has been banned from LaTeXNC by the administrator.',
    'Importer (.zip / dossier / fichiers)':'Import (.zip / folder / files)','Coller du code':'Paste code','Nouveau modèle':'New template','Rapport ULB':'ULB Report',
    'Déposez vos fichiers ou dossiers pour importer':'Drop files or folders to upload','Configuration du hub LaTeXNC':'LaTeXNC hub configuration','Organisation / propriétaire du hub':'Hub organization / owner',
    'Plan':'Outline','Inviter':'Invite','Espace de travail personnel':'Personal workspace','Espace de travail partagé':'Shared workspace',
    'Rechercher un fichier...':'Search files...','Rechercher dans les fichiers':'Search files','Changer de projet':'Switch project',
    'Collaborateurs actuels de ce projet':'Current project collaborators',
    'Communauté & Invitations':'Community & Invitations','Invitations reçues':'Incoming invitations',
    'Décochez les projets que vous ne souhaitez pas rejoindre, puis validez votre choix en 1 clic.':'Uncheck any projects you do not wish to join, then confirm your choice in 1 click.',
    'Inviter des membres sur vos projets':'Invite members to your projects',
    '1. Sélectionnez un ou plusieurs membres · 2. Cochez les projets à partager · 3. Envoyez l’invitation.':'1. Select one or more members · 2. Check projects to share · 3. Send invitation.',
    'Vos projets à partager':'Your projects to share','Ou saisir un @login GitHub directement...':'Or type a GitHub @login directly...',
    'Invitations de collaboration en attente':'Pending collaboration invitations',
    'Réduire la colonne':'Collapse sidebar','Ajouter dans ce dossier':'Add to this folder','Aucun fichier correspondant':'No matching files',
    '· Espace privé personnel & collaboration en équipe':'· Personal private workspace & team collaboration',
    'Accédez immédiatement à votre':'Get immediate access to your','espace privé personnel':'personal private workspace',
    '(stocké en privé sur votre propre GitHub), créez ou importez vos projets LaTeX (':'(stored privately on your own GitHub), create or import your LaTeX projects (',
    ', dossiers, modèles) et collaborez en direct avec d’autres membres LaTeXNC.':', folders, templates) and collaborate live with other LaTeXNC members.',
    '1. Obtenir ma clé d’accès GitHub':'1. Get my GitHub access token','en bas de la page GitHub)':'at the bottom of the GitHub page)',
    '2. Collez votre clé d\'accès GitHub (ghp_...)':'2. Paste your GitHub access token (ghp_...)',
    'Traduit l’interface uniquement — votre code LaTeX, vos formules et vos noms de fichiers restent intacts.':'Translates the interface only — your LaTeX code, formulas and file names remain untouched.',
    'Supprimer (':'Delete (','Inviter (':'Invite (','Collaborateurs —':'Collaborators —',
    'En attente':'Pending','Actif':'Active','🚫 Banni':'🚫 Banned','Admin (vous)':'Admin (you)','En direct':'Live',
    'Importer des fichiers…':'Upload files…','Importer un dossier…':'Upload a folder…',
    '⬆ Importer des fichiers…':'⬆ Upload files…','⬆ Importer des fichiers dans ce dossier…':'⬆ Upload files into this folder…',
    '📂 Importer un dossier…':'📂 Upload a folder…','📂 Importer un dossier dans ce dossier…':'📂 Upload a folder into this folder…',
    '0 sélectionné(s)':'0 selected',
    '— vous pouvez consulter les fichiers, voir l’historique et le PDF, mais pas modifier.':'— you can view files, history and the PDF, but cannot edit.',
    'pour afficher le PDF. Vos modifications sont enregistrées automatiquement et synchronisées en direct avec l’équipe.':'to display the PDF. Your changes are saved automatically and synced live with the team.',
    'Glissez une archive':'Drop an','Overleaf, un dossier ou des fichiers ici':'Overleaf archive, a folder or files here',
    'ou cliquez pour sélectionner (':'or click to select (',
    'Ex: Rapport_Analyse_Numerique':'e.g. Numerical_Analysis_Report',
    'Glisser horizontalement pour redimensionner Fichiers / Code':'Drag horizontally to resize Files / Code',
    'Cliquez pour masquer/afficher le panneau Fichiers':'Click to hide/show the Files panel',
    'Glisser horizontalement pour redimensionner Code / Aperçu PDF':'Drag horizontally to resize Code / PDF Preview',
    'Cliquez pour masquer/afficher l’aperçu PDF':'Click to hide/show PDF preview',
    'Recompiler le PDF (compilation rapide HTTPS via latex.ytotech.com / texlive.net sans stockage permanent)':'Recompile PDF (fast HTTPS compilation via latex.ytotech.com / texlive.net without permanent storage)',
    'Aucun collaborateur sur ce projet (projet strictement privé).':'No collaborators on this project (strictly private project).',
    'Aucun autre profil LaTeXNC trouvé — vous pouvez saisir directement un login GitHub ci-dessous.':'No other LaTeXNC profile found — you can type a GitHub login directly below.',
    'Aucun autre profil inscrit trouvé.':'No other registered profile found.',
    'Aucun utilisateur inscrit trouvé.':'No registered users found.',
    'Aucun projet pour l’instant. Cliquez sur':'No projects yet. Click',
    'pour créer votre premier projet LaTeX privé (ou importez un':'to create your first private LaTeX project (or import an',
    'Overleaf).':'Overleaf archive).',
    'Chargement de vos projets...':'Loading your projects...','Chargement des collaborateurs…':'Loading collaborators…',
    'Cliquez sur Recompiler':'Click Recompile','Connexion...':'Signing in...','Création…':'Creating…',
    'Synchronisation en direct chiffrée active':'Encrypted live sync active',
    '⚠ Erreur compilation':'⚠ Compile error','⚠ Erreur compilation TeX Live':'⚠ TeX Live compile error',
    'Déconnecté':'Signed out','Déplacement en cours...':'Moving...','Projet vide.':'Empty project.','Renommage du projet...':'Renaming project...',
    'Connexion GitHub sécurisée en cours...':'Secure GitHub sign-in in progress...',
    'Connexion OAuth refusée : paramètre state invalide ou expiré (protection anti-CSRF). Veuillez réessayer.':'OAuth sign-in rejected: invalid or expired state parameter (CSRF protection). Please try again.',
    'Impossible de déplacer un dossier dans lui-même.':'Cannot move a folder into itself.',
    'Seul le propriétaire peut gérer les collaborateurs de ce projet.':'Only the owner can manage collaborators on this project.',
    'Seul le propriétaire peut renommer ce projet.':'Only the owner can rename this project.',
    'Seul le propriétaire peut supprimer ce projet.':'Only the owner can delete this project.',
    'Sélectionnez un profil ou saisissez un login GitHub.':'Select a profile or enter a GitHub login.',
    'Vous ne pouvez pas vous bannir vous-même.':'You cannot ban yourself.',
    '✓ Enregistré sur GitHub':'✓ Saved to GitHub',
    '✓ PDF compilé avec toutes les figures !':'✓ PDF compiled with all figures!',
    '✓ Version restaurée ! Compilation PDF lancée...':'✓ Version restored! PDF compilation started...',
    'Aucun PDF compilé sur GitHub pour ce projet — ouvrez-le et cliquez sur Recompiler.':'No compiled PDF on GitHub for this project — open it and click Recompile.',
    'Rechercher dans tout le projet':'Search across project','Rechercher dans tout le projet (Ctrl+Shift+F)':'Search across project (Ctrl+Shift+F)',
    'Rechercher dans tous les fichiers (.tex, .bib)...':'Search across all files (.tex, .bib)...',
    'Importer une citation par DOI':'Import citation by DOI','Importer une citation BibTeX depuis un DOI':'Import BibTeX citation from a DOI',
    'Collez un DOI ou un lien doi.org (ex: 10.1016/j.ijthermalsci.2003.10.003)':'Paste a DOI or doi.org link (e.g. 10.1016/j.ijthermalsci.2003.10.003)',
    '+ Ajouter à la bibliographie':'+ Add to bibliography',
    'Convertir en tableau LaTeX':'Convert to LaTeX table',
    'Nombre de mots et de pages':'Word and page count',
    '✓ Tableau converti en LaTeX (booktabs)':'✓ Table converted to LaTeX (booktabs)',
    '✓ Citation BibTeX ajoutée !':'✓ BibTeX citation added!',
    'Saisissez un DOI.':'Enter a DOI.',
    ', un fichier Word (':', a Word file (',
    '), un dossier ou des fichiers ici':'), a folder or files here',
    'Format .doc ancien non supporté : enregistrez-le en .docx dans Word puis glissez-le ici.':'Legacy .doc format is not supported: save as .docx in Word and drop it here.',
    'Vérificateur avant rendu':'Pre-submission checker','Vérificateur express avant rendu (citations, références, images)':'Express preflight check (citations, references, images)',
    'Exporter le document en Word (.docx)':'Export document to Word (.docx)','Exporter en Word (.docx)':'Export to Word (.docx)',
    'Rechercher dans l’aperçu PDF (Ctrl+F)':'Search in PDF preview (Ctrl+F)','Rechercher dans le PDF...':'Search in PDF...',
    'Occurrence précédente':'Previous match','Occurrence suivante':'Next match','Document vide.':'Empty document.',
    'Replier':'Fold','Déplier':'Unfold',
    'Exporter & Vérificateur':'Export & Checker','Télécharger le PDF (.pdf)':'Download PDF (.pdf)',
    'Options de compilation':'Compile options','Recompilation auto':'Auto compile','Recompilation auto (3 s)':'Auto compile (3 s)',
    'Sans images (rapide)':'Skip images (draft mode)',
    'Barre de mise en forme':'Formatting toolbar','Afficher ou masquer la barre de mise en forme':'Show or hide formatting toolbar',
    'Recompiler automatiquement après 3 s de pause':'Automatically recompile after a 3 s pause',
    'Aller à une page du PDF':'Jump to a PDF page','Numéro de page':'Page number','Plein écran PDF':'PDF fullscreen',
    'Compilez d’abord le projet pour télécharger le PDF.':'Compile the project first to download the PDF.',
    '✓ Recompilation auto activée (3 s)':'✓ Auto compile enabled (3 s)','Recompilation auto désactivée':'Auto compile disabled',
    '✓ Mode rapide activé (sans images)':'✓ Draft mode enabled (skip images)','Mode normal activé (avec images)':'Normal mode enabled (with images)',
    'Tous les projets':'All projects','Vos projets':'Your projects','Partagés avec vous':'Shared with you','Invitations':'Invitations','Modération':'Moderation',
    'Vos projets privés personnels, vos projets partagés et vos collaborations.':'Your personal private projects, shared projects and collaborations.',
    'Rechercher dans tous les projets...':'Search in all projects...',
    'Changer de thème':'Switch theme','Passer en mode clair':'Switch to light mode','Passer en mode sombre':'Switch to dark mode',
    'Révision':'Review','Ouvrir le panneau Révision (Suivi des modifications & Commentaires)':'Open Review panel (Track Changes & Comments)',
    'Suivi des modifications':'Track Changes','Pour moi':'For you','Pour tous':'For everyone',
    'Mode d\'édition':'Editing mode','Mode édition':'Editing mode','Mode suggestion actif':'Reviewing mode on',
    'Édition':'Editing','Modifier le contenu directement':'Edit content directly',
    'Suggestion':'Reviewing','Les modifications deviennent des suggestions':'Edits become suggestions',
    '+ Commentaire':'+ Add Comment','+ Commenter':'+ Add Comment',
    'Ajouter un commentaire sur la sélection':'Add comment on selection',
    'Ajouter un commentaire sur la ligne ou sélection':'Add comment on line or selection',
    'Écrire un commentaire...':'Write a comment...','Publier':'Post',
    '✓ Tout accepter':'✓ Accept all','✕ Tout rejeter':'✕ Reject all','✕ Tout refuser':'✕ Reject all',
    'Suggestions':'Suggestions','Couleurs du code':'Code colors','Thème Code / Visuel':'Code / Visual theme','Clair':'Light','Sombre':'Dark',
    'Paramètres de l\'éditeur':'Editor settings','Paramètres de l’éditeur':'Editor settings',
    'Paramètres de l\'éditeur (Couleurs du code, Zoom, Aperçu math)':'Editor settings (Code/Visual theme, Zoom, Math preview)',
    'Thème de l\'éditeur de code (indépendant du thème global)':'Code editor theme (independent from site theme)',
    'Thème de l\'éditeur (Code et Visuel)':'Editor theme (Code and Visual)',
    'Citation (\\cite)':'Citation (\\cite)','Référence croisée (\\ref)':'Cross-reference (\\ref)',
    'Insérer un lien (\\href)':'Insert link (\\href)','Équation en bloc (\\[...\\])':'Display equation (\\[...\\])',
    'Commentaire...':'Comment...',
    'Commentaire sur cette ligne (optionnel)...':'Comment...',
    'Modifier la ligne ici pour proposer un remplacement...':'Edit line here to propose a replacement...',
    'Nouvelle ligne proposée :':'Proposed replacement line:',
    'Code LaTeX (main.tex)':'LaTeX Code (main.tex)',
    'Cliquez sur une erreur ci-dessous pour sauter directement à la ligne concernée dans le code.':'Click an error below to jump directly to the relevant line in the code.',
    'Retirer immédiatement de LaTeXNC':'Remove immediately from LaTeXNC',
    'Suppression définitive GitHub':'Permanent GitHub deletion',
    ': archive le dépôt et le retire de la liste pour tout le monde sans reconnexion.':': archives the repository and removes it from the list for everyone without re-authenticating.',
    '⚠ Tout le contenu des dossiers sélectionnés sera également supprimé (visible dans l’Historique).':'⚠ All contents of the selected folders will also be deleted (still recoverable in History).',
    'En attente':'Pending','Traités':'Resolved','Commenter chaque ligne et proposer un remplacement':'Comment on any line and suggest a replacement',
    'Retour à la ligne auto':'Auto word wrap','Activer ou désactiver le retour à la ligne automatique':'Toggle automatic word wrap',
    'Recompilation auto désactivée sur les projets partagés':'Auto-compile is disabled on shared projects',
    'Désactivée sur les projets partagés':'Disabled on shared projects',
    'Aucun compilateur disponible pour le moment (vérifiez Render ou réessayez dans quelques secondes).':'No compiler available right now (check Render or try again in a few seconds).',
    '⚠ Compilateur indisponible':'⚠ Compiler unavailable',
    'Télécharger les sources (.zip)':'Download source (.zip)',
    'Rechercher dans le PDF':'Search in PDF',
    'Aperçu math (Math preview)':'Math preview',
    'Cliquez sur':'Click','(cliquez sur':'(click',
    'Souligné':'Underline','Citation parenthèses':'Parenthetical citation','Citation':'Citation',
    'Référence croisée':'Cross-reference','Référence équation':'Equation reference',
    'Étiquette':'Label','Légende':'Caption','Racine carrée':'Square root','Intégrale':'Integral',
    'Dérivée partielle ∂':'Partial derivative ∂','Équation numérotée':'Numbered equation',
    'Équations alignées':'Aligned equations','Liste à puces':'Bulleted list','Liste numérotée':'Numbered list',
    'Système / cas':'Cases / system','Élément de liste':'List item','Valeur + unité (siunitx)':'Value + unit (siunitx)',
    'Bloc figure':'Figure block','Bloc tableau':'Table block','Paquet LaTeX':'LaTeX package',
    'Gras':'Bold','Italique':'Italic','Somme':'Sum','Saut de page':'Page break',
    'Dossier de destination (vide = racine) :':'Destination folder (empty = root):',
    'Nom du nouveau dossier (ex: images, figures, chapitres) :':'New folder name (e.g. images, figures, chapters):',
    'Chemin du nouveau fichier (ex: chapitres/intro.tex) :':'New file path (e.g. chapters/intro.tex):',
    'Restaurer cette version antérieure ? Un nouveau commit de restauration sera créé (aucun historique perdu).':'Restore this earlier version? A new restore commit will be created (no history lost).',
    'Compilation en cours...':'Compiling...','Enregistrement...':'Saving...','Modifications non enregistrées':'Unsaved changes',
    'Compilation rapide (YtoTech)…':'Fast compile (YtoTech)…','Compilation serveur privé (Render)…':'Private server compile (Render)…',
    'Corbeille':'Trash','Vider la corbeille':'Empty trash','Mettre à la corbeille':'Trash','Restaurer':'Restore','Supprimer définitivement':'Delete permanently',
    'Archives':'Archive','Archiver':'Archive','Désarchiver':'Unarchive','Archivé':'Archived','Étiquettes':'Tags','Nouvelle étiquette':'New tag','Nouvelle étiquette…':'New tag…','Modifier l’étiquette':'Edit tag','Options de l’étiquette':'Tag options','Aucune étiquette. Créez-en une ci-dessous.':'No tags yet. Create one below.','Nom de l’étiquette':'Tag name','Couleur':'Color','Non classés':'Uncategorized','Ex: ULB, Mémoire, Cours…':'e.g. ULB, Thesis, Courses…',
    'Les projets archivés restent accessibles ici pour les propriétaires comme pour les collaborateurs.':'Archived projects remain accessible here for both owners and collaborators.','Projets actifs sans étiquette attribuée.':'Active projects with no tag assigned.',
    'Télécharger les projets sélectionnés (.zip)':'Download selected projects (.zip)','Gérer les étiquettes des projets sélectionnés':'Manage tags for selected projects',
    'Seul le propriétaire peut archiver ce projet.':'Only the owner can archive this project.','Seul le propriétaire peut désarchiver ce projet.':'Only the owner can unarchive this project.',
    '✓ Projet archivé':'✓ Project archived','✓ Projet désarchivé':'✓ Project unarchived','Aucun fichier à télécharger.':'No files to download.','Aucun projet archivé.':'No archived projects.',
    'La corbeille est vide.':'Trash is empty.','Restaurez ce projet pour l’ouvrir.':'Restore this project to open it.',
    'Les projets supprimés restent ici jusqu’à ce que vous les restauriez ou vidiez la corbeille.':'Deleted projects stay here until you restore them or empty the trash.',
    '✓ Projet déplacé dans la corbeille':'✓ Project moved to trash','✓ Projet restauré':'✓ Project restored',
    'Glissez vos fichiers, dossiers ou .zip ici':'Drag files, folders or .zip archives here',
    'ou choisissez depuis votre appareil':'or choose from your device',
    'Fichiers / .zip':'Files / .zip','Dossier':'Folder','Dossier vide.':'Empty folder.','Finalisation du commit…':'Finalizing commit…',
    'Ajouter un commentaire / Révision':'Add comment / Review','Éditeur visuel':'Visual Editor','Équation LaTeX':'LaTeX Equation','Appliquer':'Apply','Mode d\'affichage':'Editor view mode',
    'IA':'AI','Assistant IA Copilot (Ctrl+Shift+A)':'AI Copilot Assistant (Ctrl+Shift+A)','Assistant IA LaTeXNC':'LaTeXNC AI Assistant','Fournisseurs IA & clés API personnelles':'AI providers & personal API keys','Choisir le fournisseur et le modèle IA':'Select AI provider and model','Historique des discussions':'Chat history','Nouvelle discussion':'New chat','Fermer l’assistant IA':'Close AI assistant','Glisser horizontalement pour redimensionner Aperçu PDF / Assistant IA':'Drag horizontally to resize PDF Preview / AI Assistant',
    'Demandez à l’IA de rédiger, corriger ou modifier votre LaTeX…':'Ask AI to write, fix, or edit your LaTeX…','Demandez à l’IA ou déposez un fichier…':'Ask AI or drop a file…','Posez n’importe quelle question':'Ask anything','Joindre un fichier ou une image':'Attach a file or image','Mode IA (Agent / Ask)':'AI mode (Agent / Ask)','Modèle…':'Model…','Envoyer':'Send','Arrêter':'Stop','Mode d’application IA':'AI apply mode',
    'Corriger avec l’IA':'Fix with AI','Fournisseurs IA & clés personnelles':'AI Providers & Personal Keys','Accepter':'Accept','Refuser':'Reject','Garder':'Keep','Supprimer la clé':'Remove key','Reconnecter via GitHub OAuth →':'Reconnect via GitHub OAuth →',
    'Demander confirmation avant d’appliquer une modification':'Ask before applying edits','Appliquer automatiquement les modifications (annulable en 1 clic)':'Auto-apply edits (1-click undo)','Appliquer automatiquement éditions & créations (annulable en 1 clic)':'Auto-apply edits & creations (1-click undo)',
    'Enregistrer':'Save','↻ Actualiser les modèles':'↻ Refresh models','Non configuré':'Not configured','Vérification…':'Checking…','(AI Studio — niveau gratuit)':'(AI Studio — free tier)',
    'Navigation mobile':'Mobile navigation','Propositions de révision':'Review proposals','Fermeture auto des paires ({}, [], (), $$, \\begin)':'Auto-close pairs ({}, [], (), $$, \\begin)',
    '✓ PDF à jour':'✓ PDF up to date','Formule trop longue pour l’aperçu':'Formula too long to preview','Rendu de l’équation…':'Rendering equation…',
    'Nombre de mots et de pages du PDF compilé':'Word and page count of compiled PDF','Nombre de mots estimé depuis le code LaTeX':'Estimated word count from LaTeX source',
    'Saisissez au moins 2 caractères pour rechercher dans tout le projet.':'Type at least 2 characters to search across the project.','Aucun résultat trouvé.':'No results found.',
    'Non enregistré':'Not saved','Erreur compilation':'Compile error','Erreur compilation TeX Live':'TeX Live compile error','Compilateur indisponible':'Compiler unavailable',
    'Banni':'Banned','Autoriser la suppression sur GitHub':'Authorize deletion on GitHub','Retirer & archiver maintenant':'Remove & archive now',
    'Tout le contenu des dossiers sélectionnés sera également supprimé (visible dans l’Historique).':'All contents of the selected folders will also be deleted (still recoverable in History).',
    'Compilation du PDF en cours…':'Compiling PDF…','Aucun fichier .tex trouvé dans ce projet.':'No .tex file found in this project.',
    'Erreur de compilation LaTeX — ouvrez le projet pour voir les erreurs.':'LaTeX compile error — open the project to see the errors.',
    'Tout est prêt pour le rendu ! Toutes les citations, références et images sont valides.':'All set to submit! All citations, references, and images are valid.',
    'Mode présentation':'Presentation mode','Mode présentation (diaporama)':'Presentation mode (slideshow)','Présentation':'Present',
    'Contrôles de présentation':'Presentation controls','Diapositive précédente':'Previous slide','Diapositive précédente (←)':'Previous slide (←)',
    'Diapositive suivante':'Next slide','Diapositive suivante (→ / Espace)':'Next slide (→ / Space)',
    'Pointeur laser':'Laser pointer','Pointeur laser (L)':'Laser pointer (L)',
    'Écran noir':'Black screen','Écran noir (B)':'Black screen (B)',
    'Quitter la présentation':'Exit presentation','Quitter la présentation (Échap)':'Exit presentation (Esc)',
    'Compilez d’abord le PDF pour lancer le mode présentation.':'Compile the PDF first to start presentation mode.',
    'Paramètres':'Settings','Serveur de compilation LaTeX':'LaTeX compilation server',
    'Choisissez où vos fichiers sont envoyés lors de la compilation PDF. Pour des documents confidentiels, utilisez un mode privé afin de ne jamais passer par un serveur externe.':'Choose where your files are sent when compiling PDFs. For sensitive documents, use a private mode so your files are never sent to a third-party server.',
    'Automatique (par défaut)':'Automatic (default)',
    'Rapide : utilise d’abord les compilateurs externes, puis notre serveur privé et GitHub Actions.':'Fast: uses external compilers first, then our private server and GitHub Actions.',
    'Serveur privé confidentiel':'Private confidential server',
    'Un compilateur LaTeX tournant sur notre serveur, sans envoyer vos fichiers à un serveur tiers externe.':'A LaTeX compiler running on our server, without sending your files to any third-party server.',
    'GitHub Actions (dépôt privé)':'GitHub Actions (private repo)',
    'Compile directement sur votre dépôt privé GitHub via le workflow compile.yml, sans passer par un autre serveur.':'Compiles directly on your private GitHub repository via compile.yml without using any other server.',
    'Compilation sur notre serveur…':'Compiling on our server…',
    'Compilation GitHub Actions (privé)…':'GitHub Actions compile (private)…',
    'Éditeur LaTeX collaboratif':'Collaborative LaTeX Editor',
    'Serveur privé Render indisponible pour le moment (aucun envoi vers un serveur externe).':'Private Render server unavailable right now (no files sent to external servers).',
    'Serveur privé indisponible (aucun envoi vers un serveur externe).':'Private server unavailable (no files sent to external servers).',
    'GitHub Actions nécessite un accès en écriture au projet.':'GitHub Actions requires write access to the project.',
    'Mode GitHub Actions actif : ouvrez le projet pour compiler via votre dépôt privé.':'GitHub Actions mode active: open the project to compile via your private repo.',
    'Délai GitHub Actions dépassé':'GitHub Actions timed out',
    'GitHub Actions refusé (vérifiez que Actions est activé sur le dépôt et reconnectez-vous si besoin).':'GitHub Actions denied (check that Actions is enabled on the repo and sign in again if needed).',
    'Impossible de déclencher GitHub Actions (vérifiez le workflow compile.yml sur votre dépôt).':'Could not trigger GitHub Actions (check the compile.yml workflow in your repository).',
    'Compilation rapide (TeXLive.net)…':'Fast compile (TeXLive.net)…',
    'GitHub Actions inaccessible':'GitHub Actions unavailable',
    'Erreur GitHub Actions':'GitHub Actions error',
    '✓ PDF compilé via GitHub Actions !':'✓ PDF compiled via GitHub Actions!',
    'GitHub Actions est désactivé ou non autorisé sur ce dépôt (vérifiez les réglages Actions du dépôt).':'GitHub Actions is disabled or unauthorized on this repo (check repo Actions settings).',
    'Connexion officielle GitHub OAuth — vos projets restent 100 % privés et compatibles avec GitHub Copilot.':'Official GitHub OAuth sign-in — your projects stay 100% private and work with GitHub Copilot.',
    'Dépôts privés GitHub':'Private GitHub repos','TeX Live & SyncTeX':'TeX Live & SyncTeX','Copilot IA intégré':'Built-in Copilot AI'
  };
  const PAT = [
    [/^(\d+) sélectionné\(s\)$/, '$1 selected'], [/^✓ (.+) créé$/, '✓ $1 created'], [/^✓ (\d+) élément\(s\) supprimé\(s\)$/, '✓ $1 item(s) deleted'],
    [/^✓ (\d+) élément\(s\) déplacé\(s\)$/, '✓ $1 item(s) moved'], [/^Version (\w+) vs Actuel$/, 'Version $1 vs Current'], [/^Erreur : (.+)$/, 'Error: $1'], [/^✓ Dossier « (.+) » créé$/, '✓ Folder "$1" created'],
    [/^Supprimer \((\d+)\)$/, 'Delete ($1)'], [/^Envoyer une demande \((\d+)\)$/, 'Send request ($1)'], [/^Inviter \((.+)\)$/, 'Invite ($1)'],
    [/^✓ (\d+) invitation\(s\) envoyée\(s\) ! L’invité peut maintenant les accepter dans LaTeXNC\.$/, '✓ $1 invitation(s) sent! The invitee can now accept them in LaTeXNC.'],
    [/^✓ Invitation envoyée à @(.+)$/, '✓ Invitation sent to @$1'],
    [/^✓ @(.+) retiré du projet$/, '✓ @$1 removed from project'],
    [/^✓ @(.+) débanni$/, '✓ @$1 unbanned'],
    [/^@(.+) banni et sessions révoquées$/, '@$1 banned and sessions revoked'],
    [/^@(.+) est banni de LaTeXNC\.$/, '@$1 is banned from LaTeXNC.'],
    [/^✓ Connecté : @(.+)$/, '✓ Signed in: @$1'],
    [/^✓ Projet « (.+) » créé !$/, '✓ Project "$1" created!'],
    [/^✓ Projet renommé en « (.+) »$/, '✓ Project renamed to "$1"'],
    [/^✓ Renommé en « (.+) »$/, '✓ Renamed to "$1"'],
    [/^✓ (\d+) projet\(s\) supprimé\(s\)$/, '✓ $1 project(s) deleted'],
    [/^✓ (\d+) projet\(s\) retiré\(s\) de LaTeXNC$/, '✓ $1 project(s) removed from LaTeXNC'],
    [/^✓ (.+) supprimé$/, '✓ $1 deleted'],
    [/^✓ (\d+) fichier\(s\) importé\(s\)(.*)$/, '✓ $1 file(s) uploaded$2'],
    [/^✓ (.+)\.pdf téléchargé$/, '✓ $1.pdf downloaded'],
    [/^✓ « (.+)\.zip » téléchargé \((\d+) fichier\(s\)\)$/, '✓ "$1.zip" downloaded ($2 file(s))'],
    [/^Création de « (.+) » \((\d+) fichier\(s\)\)…$/, 'Creating "$1" ($2 file(s))…'],
    [/^Import de (\d+) fichier\(s\)\.\.\.$/, 'Uploading $1 file(s)...'],
    [/^Recherche du PDF de « (.+) »…$/, 'Looking for PDF of "$1"…'],
    [/^Compilation de « (.+) »…$/, 'Compiling "$1"…'],
    [/^Compilation de « (.+) » \((\d+)\/(\d+)\)…$/, 'Compiling "$1" ($2/$3)…'],
    [/^Préparation de « (.+)\.zip »…$/, 'Preparing "$1.zip"…'],
    [/^Extraction de (.+)…$/, 'Extracting $1…'],
    [/^Le dossier « (.+) » existe déjà\.$/, 'Folder "$1" already exists.'],
    [/^Le fichier « (.+) » existe déjà\.$/, 'File "$1" already exists.'],
    [/^Un élément « (.+) » existe déjà dans (.+)\.$/, 'An item "$1" already exists in $2.'],
    [/^Organisation définie : (.+)$/, 'Organization set: $1'],
    [/^Figure\(s\) manquante\(s\) : (.+) \(mode brouillon utilisé\)$/, 'Missing figure(s): $1 (draft mode used)'],
    [/^Envoi de (.+)…$/, 'Uploading $1…'],
    [/^✓ Image enregistrée dans (.+)$/, '✓ Image saved to $1'],
    [/^Conversion de « (.+) » en LaTeX…$/, 'Converting "$1" to LaTeX…'],
    [/^✓ Word converti en LaTeX \((\d+) fichier\(s\)\)$/, '✓ Word converted to LaTeX ($1 file(s))'],
    [/^✓ « (.+)\.docx » téléchargé$/, '✓ "$1.docx" downloaded'],
    [/^Ligne (\d+) : (.+)$/, 'Line $1: $2'],
    [/^Ligne (\d+)$/, 'Line $1'],
    [/^En attente \((\d+)\)$/, 'Pending ($1)'],
    [/^Traités \((\d+)\)$/, 'Resolved ($1)'],
    [/^Actifs \((\d+)\)$/, 'Active ($1)'],
    [/^Résolus \((\d+)\)$/, 'Resolved ($1)'],
    [/^Retour aux fichiers$/, 'Back to files'],
    [/^Quitter le mode Révision$/, 'Exit Review mode'],
    [/^Aller à cette ligne$/, 'Jump to this line'],
    [/^Réinitialiser avec la ligne actuelle$/, 'Reset to current line'],
    [/^Cliquez une ligne du code$/, 'Click any code line'],
    [/^(\d+) sélectionné\(s\)$/, '$1 selected'],
    [/^Supprimer \((\d+)\)$/, 'Delete ($1)'],
    [/^Tableau détecté \((\d+)×(\d+)\)$/, 'Table detected ($1×$2)'],
    [/^✓ (\d+) élément\(s\) supprimé\(s\)$/, '✓ $1 item(s) deleted'],
    [/^✓ (\d+) élément\(s\) déplacé\(s\)$/, '✓ $1 item(s) moved'],
    [/^Bannir @(.+) de LaTeXNC \?$/, 'Ban @$1 from LaTeXNC?'],
    [/^Nouveau nom pour « (.+) » :$/, 'New name for "$1":'],
    [/^Fichier « (.+) » trop volumineux \(> 25 Mo\)\.$/, 'File "$1" is too large (> 25 MB).'],
    [/^Archive \.zip refusée : trop de fichiers \((.+)\)\.$/, 'ZIP archive rejected: too many files ($1).'],
    [/^Archive \.zip refusée : fichier trop volumineux \((.+)\)\.$/, 'ZIP archive rejected: file too large ($1).'],
    [/^Archive \.zip suspecte refusée \((.+)\)\.$/, 'Suspicious ZIP archive rejected ($1).'],
    [/^(\d+) accolade\(s\) ouvrante\(s\) « \{ » non fermée\(s\) \(dernière ouverte ligne (\d+)\)\.$/, '$1 unclosed opening brace(s) "{" (last opened at line $2).'],
    [/^Environnement \\begin\{(.+)\} ouvert ligne (\d+) mais jamais fermé par \\end\{(.+)\}\.$/, 'Environment \\begin{$1} opened at line $2 is never closed by \\end{$3}.'],
    [/^\\end\{(.+)\} ne correspond pas à \\begin\{(.+)\} ouvert à la ligne (\d+)\.$/, '\\end{$1} does not match \\begin{$2} opened at line $3.'],
    [/^Erreur : (.+)$/, 'Error: $1'],
    [/^✓ (\d+) fichier\(s\) prêts \((\d+) \.tex\)$/, '✓ $1 file(s) ready ($2 .tex)'],
    [/^🗑 Supprimer la sélection \((\d+)\)$/, '🗑 Delete selection ($1)'],
    [/^(\d+) erreur\(s\) LaTeX$/, '$1 LaTeX error(s)'],
    [/^Échec de la compilation LaTeX \((\d+) erreurs?\)$/, 'LaTeX compilation failed ($1 error(s))'],
    [/^TeX Live en file \((\d+)s\)…$/, 'TeX Live queued ($1s)…'],
    [/^Compilation TeX Live \+ figures \((\d+)s\)…$/, 'Compiling TeX Live + figures ($1s)…'],
    [/^Compilation TeX Live \((\d+)s\)…$/, 'Compiling TeX Live ($1s)…'],
    [/^✓ Compilé en ([\d.]+)s$/, '✓ Compiled in $1s'],
    [/^Aperçu brouillon \(([\d.]+)s\)$/, 'Draft preview ($1s)'],
    [/^(\d+) mots · (\d+) p\.$/, '$1 words · $2 p.'],
    [/^(\d+) mots$/, '$1 words'],
    [/^Renommer « (.+) » en :$/, 'Rename "$1" to:'],
    [/^Supprimer définitivement « (.+) » \?$/, 'Permanently delete "$1"?'],
    [/^Envoi des médias (\d+)\/(\d+)…$/, 'Uploading assets $1/$2…'],
    [/^Limite GitHub — reprise auto dans (\d+) s(.*)$/, 'GitHub rate limit — auto-retrying in $1s$2'],
    [/^Chargement des fichiers (\d+)\/(\d+)…$/, 'Loading files $1/$2…'],
    [/^✓ (\d+) projets déplacés dans la corbeille$/, '✓ $1 projects moved to trash'],
    [/^✓ (\d+) projets restaurés$/, '✓ $1 projects restored'],
    [/^✓ (\d+) projets archivés$/, '✓ $1 projects archived'],
    [/^✓ (\d+) projets désarchivés$/, '✓ $1 projects unarchived'],
    [/^Préparation de l’archive \((\d+) projets\)…$/, 'Preparing archive ($1 projects)…'],
    [/^Préparation de l’archive \((\d+)\/(\d+)\)…$/, 'Preparing archive ($1/$2)…'],
    [/^✓ « latexnc-projects\.zip » téléchargé \((\d+) projets\)$/, '✓ "latexnc-projects.zip" downloaded ($1 projects)'],
    [/^Préparation de « (.+)\.zip » \((\d+)\/(\d+)\)…$/, 'Preparing "$1.zip" ($2/$3)…'],
    [/^Erreur ([^:]+) : (.+)$/, 'Error ($1): $2'],
  ];
  const ATTRS = ['title', 'placeholder', 'aria-label'];
  const saved = new Map();
  let on = false, obs = null, busy = false;
  const skipText = (el) => !el || el.closest('[translate="no"],.notranslate,textarea,pre,script,style,code,.code-highlight,.code-gutter');
  const skipAttr = (el) => !el || el.closest('pre,script,style,code,.code-highlight,.code-gutter');
  const tr = (s) => {
    const k = s.trim(); if (!k) return null;
    let r = EN[k];
    if (!r) for (const [re, rep] of PAT) if (re.test(k)) { r = k.replace(re, rep); break; }
    if (!r || r === k) return null;
    const out = s.replace(k, r);
    return out === s ? null : out;
  };
  function doText(n) {
    if (skipText(n.parentElement)) return;
    const o = tr(n.nodeValue);
    if (o && o !== n.nodeValue) {
      if (!saved.has(n)) saved.set(n, n.nodeValue);
      n.nodeValue = o;
    }
  }
  function doEl(el) {
    if (skipAttr(el)) return;
    for (const a of ATTRS) {
      const v = el.getAttribute && el.getAttribute(a); if (!v) continue;
      const r = tr(v);
      if (r && r !== v) {
        const m = saved.get(el) || {};
        if (!(a in m)) m[a] = v;
        saved.set(el, m);
        el.setAttribute(a, r);
      }
    }
  }
  function walk(root) {
    busy = true;
    try {
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      let n = w.currentNode;
      while (n) { if (n.nodeType === 3) doText(n); else if (n.nodeType === 1) doEl(n); n = w.nextNode(); }
    } finally { if (obs) obs.takeRecords(); busy = false; }
  }
  function revert() {
    busy = true;
    for (const [k, v] of saved) {
      if (k.nodeType === 3) k.nodeValue = v;
      else for (const a in v) k.setAttribute(a, v[a]);
    }
    saved.clear(); if (obs) obs.takeRecords(); busy = false;
  }
  window.lncSetEn = (flag) => {
    if (flag === on) { if (on) walk(document.body); return; }
    on = !!flag;
    if (on) {
      walk(document.body);
      obs = new MutationObserver((muts) => {
        if (busy) return;
        busy = true;
        try {
          for (const m of muts) {
            if (m.type === 'characterData') doText(m.target);
            else if (m.type === 'attributes') doEl(m.target);
            else m.addedNodes.forEach((x) => { if (x.nodeType === 3) doText(x); else if (x.nodeType === 1) walk(x); });
          }
        } finally { obs.takeRecords(); busy = false; }
      });
      obs.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    } else { if (obs) obs.disconnect(); obs = null; revert(); }
  };
  try { if (localStorage.getItem('latexnc_ui_lang') === 'en') window.lncSetEn(true); } catch (_) {}
})();
