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

