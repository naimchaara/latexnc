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

