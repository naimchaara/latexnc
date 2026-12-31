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
  $('btn-del-cancel').onclick = () => { $('del-modal').classList.remove('open'); pendingDelItems = []; };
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
    const raw = await lncPrompt({
      title: item.isDir ? T('Renommer le dossier', 'Rename folder') : T('Renommer le fichier', 'Rename file'),
      message: T(`Nouveau nom pour « ${oldBase} »`, `New name for “${oldBase}”`),
      defaultValue: oldBase,
      okText: T('Renommer', 'Rename'),
    });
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
    const raw = await lncPrompt({
      title: T('Nouveau dossier', 'New folder'),
      message: T('Nom du nouveau dossier (ex : images, figures, chapitres)', 'New folder name (e.g. images, figures, chapters)'),
      defaultValue: def,
      okText: T('Créer', 'Create'),
    });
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

