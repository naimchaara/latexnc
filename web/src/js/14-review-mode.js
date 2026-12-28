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

