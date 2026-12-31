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
    const p = await lncPrompt({
      title: T('Nouveau fichier', 'New file'),
      message: T('Chemin du nouveau fichier (ex : chapitres/intro.tex)', 'New file path (e.g. chapters/intro.tex)'),
      defaultValue: def,
      okText: T('Créer', 'Create'),
    });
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

