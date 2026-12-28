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

