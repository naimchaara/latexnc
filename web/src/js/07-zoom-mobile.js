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

