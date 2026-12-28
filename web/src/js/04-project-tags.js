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

    const badgeHtml = r.isTrashed
      ? `<span class="pill" style="font-size:10px;padding:1px 7px;display:inline-flex;align-items:center;gap:4px;background:var(--danger-bg);color:var(--danger);border-color:var(--danger-border);">${trashLbl}</span>`
      : `
        ${r.isArchived ? `<span class="pill pill-priv" style="font-size:10px;padding:1px 7px;display:inline-flex;align-items:center;gap:4px;">${archLbl}</span>` : ''}
        ${r.isOwner && r.collabCount === 0 ? `<span class="pill pill-priv" style="font-size:10px;padding:1px 7px;display:inline-flex;align-items:center;gap:4px;"><svg class="ui-ico" style="width:11px;height:11px;" viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>${privLbl}</span>` : ''}
        ${r.isOwner && r.collabCount > 0 ? `<span class="pill pill-write" style="font-size:10px;padding:1px 7px;display:inline-flex;align-items:center;gap:4px;"><svg class="ui-ico" style="width:11px;height:11px;" viewBox="0 0 24 24"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>${sharedLbl}</span>` : ''}
        ${!r.isOwner ? `<span class="pill ${r.canWrite ? 'pill-write' : 'pill-read'}" style="font-size:10px;padding:1px 7px;display:inline-flex;align-items:center;gap:4px;"><svg class="ui-ico" style="width:11px;height:11px;" viewBox="0 0 24 24"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>${sharedRoleLbl}</span>` : ''}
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
      await loadRepos();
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
        : 'https://github.com/settings/tokens/new?scopes=repo,delete_repo,read:org,read:user,workflow&description=LaTeXNC+Web';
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
          <a class="btn btn-ol" href="${esc(oauthUrl)}" ${oauthClientId ? '' : 'target="_blank" rel="noopener"'}><svg class="ui-ico" viewBox="0 0 24 24"><path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/></svg> <span>Autoriser la suppression sur GitHub</span></a>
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
  $('btn-refresh-projects').onclick = loadRepos;

