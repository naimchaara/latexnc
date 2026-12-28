  // --- Directory, Ban Check & Registration (GitHub Issues on Hub Repo) ---
  state.directory = [];
  state.bannedLogins = new Set();
  state.isSiteAdmin = false;
  state.siteAdminIds = new Set();

  async function loadDirectoryAndBans() {
    state.directory = [];
    state.bannedLogins = new Set();
    if (!state.org || !state.hubRepo) return;
    try {
      // Full pagination (up to 20 pages = 2000 issues) so bans beyond #100 are never missed
      const allIssues = await ghPaginate(`${hubApi()}/issues?state=open`).catch(() => []);
      const issues = allIssues.filter((x) => x && !x.pull_request);
      const byLogin = new Map();
      const knownAdminIds = state.siteAdminIds && state.siteAdminIds.size ? state.siteAdminIds : null;
      for (const iss of issues) {
        const labels = (iss.labels || []).map((l) => String(l.name || '').toLowerCase());
        const authorId = iss.user && iss.user.id ? String(iss.user.id) : '';
        // Sync dynamically with ADMIN_GITHUB_ID returned by Worker (/auth/me, /auth/exchange, /auth/pat)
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
            avatar: meta.avatar_url || (iss.user && iss.user.avatar_url) || `https://github.com/${encodeURIComponent(login)}.png?size=64`,
            issueNumber: iss.number,
            banned: isBanned || Boolean(prev && prev.banned),
            banIssueNumber: prev && prev.banIssueNumber,
          });
          if (isBanned) state.bannedLogins.add(key);
        } else if (banIdM && isBanned) {
          let meta = {};
          try { meta = JSON.parse(iss.body || '{}'); } catch (_) {}
          const gid = String(meta.githubId || banIdM[1] || '');
          const login = String(meta.loginAtBan || banIdM[2] || `#${gid}`);
          const key = login.toLowerCase();
          state.bannedLogins.add(key);
          const prev = byLogin.get(key);
          byLogin.set(key, {
            login,
            githubId: gid,
            name: (prev && prev.name) || '',
            avatar: (prev && prev.avatar) || (banIdM[2] ? `https://github.com/${encodeURIComponent(banIdM[2])}.png?size=64` : ''),
            issueNumber: prev && prev.issueNumber,
            banned: true,
            banIssueNumber: iss.number,
          });
        } else if (banM && isBanned) {
          const login = banM[1];
          const key = login.toLowerCase();
          state.bannedLogins.add(key);
          const prev = byLogin.get(key);
          byLogin.set(key, {
            login,
            name: (prev && prev.name) || '',
            avatar: (prev && prev.avatar) || `https://github.com/${encodeURIComponent(login)}.png?size=64`,
            issueNumber: prev && prev.issueNumber,
            banned: true,
            banIssueNumber: iss.number,
          });
        }
      }
      state.directory = Array.from(byLogin.values()).sort((a, b) => a.login.localeCompare(b.login));
    } catch (_) {}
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
      await loadDirectoryAndBans();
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
    if (state.user.avatar_url) { $('user-avatar').src = state.user.avatar_url; $('user-avatar').style.display = 'inline-block'; if ($('user-avatar-fallback')) $('user-avatar-fallback').style.display = 'none'; }
    $('user-role-pill').className = 'pill ' + (state.isSiteAdmin ? 'pill-owner' : 'pill-write');
    $('user-role-pill').textContent = state.isSiteAdmin ? 'Admin' : 'Membre';
    $('tab-btn-requests').style.display = 'inline-flex';
    if ($('tab-btn-admin')) $('tab-btn-admin').style.display = state.isSiteAdmin ? 'inline-flex' : 'none';
    if ($('dash-go-admin')) $('dash-go-admin').style.display = state.isSiteAdmin ? 'flex' : 'none';
    $('btn-new-shared-proj').style.display = 'inline-flex';
    ensureSelfRegistered().catch(() => {});
    setTimeout(() => { if (typeof window.lncPrewarmAi === 'function') window.lncPrewarmAi(); }, 350);
    loadRepos().then(() => {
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
    await loadDirectoryAndBans();
    await finishLoginUi();
  }

  async function loginWithToken(token) {
    const clean = String(token || '').trim();
    if (!clean) throw new Error('Collez votre clé d’accès GitHub (commence par ghp_...).');
    if (!state.org) throw new Error('Indiquez le nom du hub GitHub.');
    hideBannedBanner();

    // Seal manual PAT inside the Worker's same-origin HttpOnly AES-256-GCM cookie (zero localStorage!)
    const res = await fetch('/auth/pat', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: clean }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.ok || !d.user) {
      if (d && d.error === 'USER_BANNED') showBannedBanner();
      throw new Error((d && (d.message || d.error)) || `HTTP ${res.status}`);
    }
    await loginWithWorkerSession(d.user, d.isSiteAdmin, d.csrfToken, d.adminIds);
  }

  $('btn-do-login').onclick = async () => {
    const b = $('btn-do-login'); b.disabled = true; b.textContent = 'Connexion...';
    try { await loginWithToken($('login-token').value); toast(`✓ Connecté : @${state.user.login}`); }
    catch (e) { localStorage.removeItem('latexnc_token'); state.token = ''; toast(`Erreur : ${e.message}`, 4500); }
    finally { b.disabled = false; b.textContent = 'Se connecter →'; }
  };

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
    $('login-token').value = '';
    toast('Déconnecté');
  };

  // --- Tabs ---
  function switchTab(name) {
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
    document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${name}`));
    if ($('app-view')) $('app-view').classList.toggle('in-editor', name === 'editor');
    if (name === 'requests' || name === 'admin') {
      document.querySelectorAll('.dash-nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.dashView === name));
    }
    if (name === 'projects') loadRepos();
    if (name === 'requests') { loadDirectoryAndBans().then(() => { renderDirectoryGrid(); loadRequests(); }); }
    if (name === 'admin' && state.isSiteAdmin) { loadDirectoryAndBans().then(renderAdminUsers); }
  }
  document.querySelectorAll('.tab').forEach((b) => b.onclick = () => switchTab(b.dataset.tab));
  if ($('btn-ed-home')) $('btn-ed-home').onclick = () => switchTab('projects');
  if ($('btn-ed-home-collapsed')) $('btn-ed-home-collapsed').onclick = () => switchTab('projects');

