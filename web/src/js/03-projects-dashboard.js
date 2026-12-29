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

