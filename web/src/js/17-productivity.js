  // --- 7 Minimalist Productivity Features (Word/Page Count, Gutter Errors, \cite/\ref Autocomplete, Image & Table Paste, Project Search, DOI Import) ---
  let wordCountTimer = null;
  function countLatexWords(text) {
    if (!text) return 0;
    const bodyMatch = text.match(/\\begin\{document\}([\s\S]*?)(?:\\end\{document\}|$)/);
    let s = bodyMatch ? bodyMatch[1] : text;
    s = s.replace(/(^|[^\\])%[^\n]*/g, '$1 ');
    s = s.replace(/\\(?:usepackage|documentclass|bibliographystyle|bibliography|label|ref|eqref|cite[a-z]*|graphicspath|includegraphics|hspace|vspace|definecolor|newcommand|renewcommand|setlength|input|include)(?:\[[^\]]*\])?\{[^}]*\}/g, ' ');
    s = s.replace(/\\[a-zA-Z@]+\*?/g, ' ');
    s = s.replace(/[{}[\]$\\^_~&]+/g, ' ');
    const words = s.trim().match(/[A-Za-zÀ-ÖØ-öø-ÿ0-9]+(?:['’-][A-Za-zÀ-ÖØ-öø-ÿ0-9]+)*/g);
    return words ? words.length : 0;
  }
  function countPdfWords() {
    if (!(state.pdfPageTexts instanceof Map) || !state.pdfPageTexts.size) return null;
    let total = 0;
    for (const items of state.pdfPageTexts.values()) {
      if (!Array.isArray(items) || !items.length) continue;
      const joined = items.map((it) => it.str || '').join(' ');
      const m = joined.match(/[A-Za-zÀ-ÖØ-öø-ÿ0-9]+(?:['’-][A-Za-zÀ-ÖØ-öø-ÿ0-9]+)*/g);
      if (m) total += m.length;
    }
    return total;
  }
  function updateWordPageCount() {
    const el = $('ed-word-page-count');
    if (!el) return;
    const isEn = typeof uiLang !== 'undefined' && uiLang === 'en';
    const ed = $('code-editor');
    const isTex = Boolean(state.activeFile && /\.(tex|md|txt)$/i.test(state.activeFile));
    const parts = [];
    const pdfWc = countPdfWords();
    if (pdfWc !== null) {
      const fmt = pdfWc.toLocaleString(isEn ? 'en-US' : 'fr-FR');
      parts.push(isEn ? `${fmt} words` : `${fmt} mots`);
      el.title = isEn ? 'Word and page count from the compiled PDF' : 'Nombre de mots et de pages du PDF compilé';
    } else if (ed && isTex) {
      const wc = countLatexWords(ed.value || '');
      const fmt = wc.toLocaleString(isEn ? 'en-US' : 'fr-FR');
      parts.push(isEn ? `${fmt} words` : `${fmt} mots`);
      el.title = isEn ? 'Estimated word count from LaTeX source' : 'Nombre de mots estimé depuis le code LaTeX';
    }
    if (state.pdfNumPages > 0) {
      parts.push(`${state.pdfNumPages} p.`);
    }
    el.textContent = parts.join(' · ');
    el.style.display = parts.length ? 'inline' : 'none';
  }
  function scheduleWordPageCount() {
    clearTimeout(wordCountTimer);
    wordCountTimer = setTimeout(updateWordPageCount, 350);
  }

  // --- Lossless Code Folding (\section, \subsection, \begin{frame|table|figure|equation|align}) ---
  state.foldedBlocks = new Map();
  let foldSeq = 1;
  const FOLD_ENV_RE = /^\s*\\begin\{(frame|table|figure|align\*?|equation\*?|itemize|enumerate|tabular)\}/;
  const FOLD_SEC_RE = /^\s*\\(section|subsection|subsubsection)\*?\{/;
  function isFoldableLatexLine(line) {
    return FOLD_SEC_RE.test(line) || FOLD_ENV_RE.test(line);
  }
  function unfoldText(txt) {
    if (!txt || !(state.foldedBlocks instanceof Map) || !state.foldedBlocks.size) return txt;
    let out = txt;
    for (let guard = 0; guard < 12; guard++) {
      let changed = false;
      out = out.replace(/  % ▸\[FOLD:(f\d+):\d+L\]/g, (full, id) => {
        const entry = state.foldedBlocks.get(id);
        if (!entry) return full;
        changed = true;
        return '\n' + entry.hidden;
      });
      if (!changed) break;
    }
    return out;
  }
  function getEditorFullText() {
    const ed = $('code-editor');
    return unfoldText(ed ? (ed.value || '') : '');
  }
  function findFoldEndLine(lines, startIdx) {
    const first = lines[startIdx] || '';
    const envM = first.match(FOLD_ENV_RE);
    if (envM) {
      const env = envM[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const openRe = new RegExp(`\\\\begin\\{${env}\\}`);
      const closeRe = new RegExp(`\\\\end\\{${env}\\}`);
      let depth = 0;
      for (let i = startIdx; i < lines.length; i++) {
        if (openRe.test(lines[i])) depth++;
        if (closeRe.test(lines[i])) {
          depth--;
          if (depth <= 0) return i;
        }
      }
      return -1;
    }
    const secM = first.match(FOLD_SEC_RE);
    if (secM) {
      const rank = secM[1] === 'section' ? 1 : secM[1] === 'subsection' ? 2 : 3;
      for (let i = startIdx + 1; i < lines.length; i++) {
        if (/^\s*\\end\{document\}/.test(lines[i])) return i - 1;
        const nextSec = lines[i].match(FOLD_SEC_RE);
        if (nextSec) {
          const nextRank = nextSec[1] === 'section' ? 1 : nextSec[1] === 'subsection' ? 2 : 3;
          if (nextRank <= rank) return i - 1;
        }
      }
      return lines.length - 1;
    }
    return -1;
  }
  function toggleFoldAtLine(lineNum) {
    const ed = $('code-editor');
    if (!ed) return;
    const lines = (ed.value || '').split('\n');
    const idx = lineNum - 1;
    if (idx < 0 || idx >= lines.length) return;
    const line = lines[idx];
    const m = line.match(/  % ▸\[FOLD:(f\d+):\d+L\]\s*$/);
    const shell = _shellEl || $('code-shell');
    const prevScroll = shell ? shell.scrollTop : 0;
    if (m) {
      // Unfold
      const entry = state.foldedBlocks.get(m[1]);
      if (!entry) return;
      const cleanHeader = line.replace(/  % ▸\[FOLD:f\d+:\d+L\]\s*$/, '');
      const restored = entry.hidden.split('\n');
      lines.splice(idx, 1, cleanHeader, ...restored);
      state.foldedBlocks.delete(m[1]);
    } else {
      // Fold
      const endIdx = findFoldEndLine(lines, idx);
      if (endIdx <= idx) return;
      const hiddenLines = lines.slice(idx + 1, endIdx + 1);
      const id = `f${foldSeq++}`;
      state.foldedBlocks.set(id, { hidden: hiddenLines.join('\n'), lineCount: hiddenLines.length });
      lines.splice(idx, endIdx - idx + 1, `${line}  % ▸[FOLD:${id}:${hiddenLines.length}L]`);
    }
    ed.value = lines.join('\n');
    renderWebEditor();
    if (shell) shell.scrollTop = prevScroll;
  }

  if ($('code-gutter')) {
    $('code-gutter').addEventListener('click', (ev) => {
      const revDot = ev.target && ev.target.closest ? ev.target.closest('.rev-gut-dot') : null;
      if (revDot) {
        ev.stopPropagation();
        const ln = parseInt(revDot.dataset.revLine || '0', 10);
        if (ln > 0 && typeof window.lncFocusReviewLine === 'function') window.lncFocusReviewLine(ln);
        return;
      }
      const revAdd = ev.target && ev.target.closest ? ev.target.closest('.rev-gut-add') : null;
      if (revAdd) {
        ev.stopPropagation();
        const ln = parseInt(revAdd.dataset.revAddLine || '0', 10);
        if (ln > 0 && typeof window.lncComposeReviewLine === 'function') window.lncComposeReviewLine(ln, true);
        return;
      }
      const fBtn = ev.target && ev.target.closest ? ev.target.closest('.fold-btn') : null;
      if (fBtn) {
        ev.stopPropagation();
        const ln = parseInt(fBtn.dataset.foldLine || '0', 10);
        if (ln > 0) toggleFoldAtLine(ln);
        return;
      }
      const studio = $('studio-shell');
      if (studio && studio.classList.contains('in-review')) {
        const gl = ev.target && ev.target.closest ? ev.target.closest('.gl') : null;
        if (gl) {
          const ln = parseInt(gl.dataset.line || '0', 10);
          if (ln > 0 && typeof window.lncComposeReviewLine === 'function') {
            window.lncComposeReviewLine(ln, true);
            return;
          }
        }
      }
      const row = ev.target && ev.target.closest ? ev.target.closest('.gl.has-err') : null;
      if (!row) return;
      const ln = parseInt(row.dataset.errLine || '0', 10);
      if (ln > 0) jumpWebToLine(ln);
      const msg = row.getAttribute('title');
      if (msg) toast(`Ligne ${ln} : ${msg.split('\n')[0]}`, 4500);
    });
  }

  // --- Smart \cite{...} / \parencite{...} & \ref{...} Autocomplete ---
  let acState = null; // { mode, startIdx, endIdx, items, activeIdx }
  let bibPrefetchPromise = null;
  async function prefetchBibFilesForAutocomplete() {
    if (!state.activeRepo || !state.files) return;
    const bibs = state.files.filter((f) => !f.isImage && /\.bib$/i.test(f.path));
    const texs = state.files.filter((f) => !f.isImage && /\.tex$/i.test(f.path)).slice(0, 12);
    const targets = [...bibs, ...texs];
    let loadedAny = false;
    await Promise.all(targets.map(async (f) => {
      if (state.fileCache.has(f.path)) return;
      try {
        const blob = await gh(`${repoApi(state.activeRepo)}/git/blobs/${f.sha}`);
        const rawB64 = String(blob.json.content || '').replace(/\s+/g, '');
        state.fileCache.set(f.path, { sha: f.sha, text: b64ToUtf8(rawB64) });
        loadedAny = true;
      } catch (_) {}
    }));
    if (loadedAny) updateEditorAutocomplete();
  }
  function collectBibEntries() {
    const out = [];
    const seen = new Set();
    const parseBib = (raw) => {
      if (!raw) return;
      const txt = String(raw).replace(/\r\n/g, '\n');
      const re = /@[a-zA-Z]+\s*\{\s*([^,\s{}]+)\s*,([\s\S]*?)(?=\n\s*@|$)/g;
      let m;
      while ((m = re.exec(txt))) {
        const key = m[1].trim();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        const body = m[2] || '';
        const authM = body.match(/author\s*=\s*[{"]([^}"]+)/i);
        const yearM = body.match(/year\s*=\s*[{"]?(\d{4})/i);
        const titleM = body.match(/title\s*=\s*[{"]([^}"]+)/i);
        const author = authM ? authM[1].split(/\s+and\s+/i)[0].split(',')[0].replace(/[{}]/g, '').trim() : '';
        const year = yearM ? yearM[1] : '';
        const title = titleM ? titleM[1].replace(/[{}]/g, '').trim() : '';
        const meta = [author, year, title].filter(Boolean).join(' · ');
        out.push({ key, meta });
      }
    };
    if (state.activeFile && state.activeFile.toLowerCase().endsWith('.bib')) {
      parseBib($('code-editor') ? $('code-editor').value : '');
    }
    for (const [p, entry] of state.fileCache.entries()) {
      if (p.toLowerCase().endsWith('.bib') && entry && entry.text) parseBib(entry.text);
    }
    return out;
  }
  function collectLatexLabels() {
    const out = [];
    const seen = new Set();
    const parseTex = (txt, filePath) => {
      if (!txt) return;
      const re = /\\label\{([^}\n]+)\}/g;
      let m;
      while ((m = re.exec(txt))) {
        const key = m[1].trim();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push({ key, meta: filePath.split('/').pop() || filePath });
      }
    };
    if (state.activeFile && state.activeFile.toLowerCase().endsWith('.tex')) {
      parseTex($('code-editor') ? $('code-editor').value : '', state.activeFile);
    }
    for (const [p, entry] of state.fileCache.entries()) {
      if (p.toLowerCase().endsWith('.tex') && entry && entry.text) parseTex(entry.text, p);
    }
    return out;
  }
  function hideEditorAutocomplete() {
    acState = null;
    const pop = $('ed-ac-pop');
    if (pop) { pop.classList.remove('open'); pop.innerHTML = ''; }
  }
  const LATEX_CMD_SNIPPETS = [
    { key: '\\section{}', insert: '\\section{$0}', meta: 'Section' },
    { key: '\\subsection{}', insert: '\\subsection{$0}', meta: 'Sous-section' },
    { key: '\\subsubsection{}', insert: '\\subsubsection{$0}', meta: 'Sous-sous-section' },
    { key: '\\textbf{}', insert: '\\textbf{$0}', meta: 'Gras' },
    { key: '\\textit{}', insert: '\\textit{$0}', meta: 'Italique' },
    { key: '\\emph{}', insert: '\\emph{$0}', meta: 'Emphase' },
    { key: '\\underline{}', insert: '\\underline{$0}', meta: 'Souligné' },
    { key: '\\cite{}', insert: '\\cite{$0}', meta: 'Citation BibTeX' },
    { key: '\\parencite{}', insert: '\\parencite{$0}', meta: 'Citation parenthèses' },
    { key: '\\textcite{}', insert: '\\textcite{$0}', meta: 'Citation dans le texte' },
    { key: '\\ref{}', insert: '\\ref{$0}', meta: 'Référence croisée' },
    { key: '\\eqref{}', insert: '\\eqref{$0}', meta: 'Référence équation' },
    { key: '\\label{}', insert: '\\label{$0}', meta: 'Étiquette' },
    { key: '\\caption{}', insert: '\\caption{$0}', meta: 'Légende' },
    { key: '\\includegraphics', insert: '\\includegraphics[width=0.7\\textwidth]{$0}', meta: 'Image' },
    { key: '\\insererImage', insert: '\\insererImage{$0}{Légende}{fig:}', meta: 'Image (ULB)' },
    { key: '\\frac{}{}', insert: '\\frac{$0}{}', meta: 'Fraction' },
    { key: '\\sqrt{}', insert: '\\sqrt{$0}', meta: 'Racine carrée' },
    { key: '\\sum_{}^{}', insert: '\\sum_{$0}^{}', meta: 'Somme' },
    { key: '\\int_{}^{}', insert: '\\int_{$0}^{}', meta: 'Intégrale' },
    { key: '\\partial', insert: '\\partial', meta: 'Dérivée partielle ∂' },
    { key: '\\nabla', insert: '\\nabla', meta: 'Gradient ∇' },
    { key: '\\alpha', insert: '\\alpha', meta: 'α' },
    { key: '\\beta', insert: '\\beta', meta: 'β' },
    { key: '\\gamma', insert: '\\gamma', meta: 'γ' },
    { key: '\\delta', insert: '\\delta', meta: 'δ' },
    { key: '\\Delta', insert: '\\Delta', meta: 'Δ' },
    { key: '\\epsilon', insert: '\\epsilon', meta: 'ε' },
    { key: '\\theta', insert: '\\theta', meta: 'θ' },
    { key: '\\lambda', insert: '\\lambda', meta: 'λ' },
    { key: '\\mu', insert: '\\mu', meta: 'μ' },
    { key: '\\pi', insert: '\\pi', meta: 'π' },
    { key: '\\rho', insert: '\\rho', meta: 'ρ' },
    { key: '\\sigma', insert: '\\sigma', meta: 'σ' },
    { key: '\\omega', insert: '\\omega', meta: 'ω' },
    { key: '\\Omega', insert: '\\Omega', meta: 'Ω' },
    { key: '\\infty', insert: '\\infty', meta: '∞' },
    { key: '\\approx', insert: '\\approx', meta: '≈' },
    { key: '\\neq', insert: '\\neq', meta: '≠' },
    { key: '\\leq', insert: '\\leq', meta: '≤' },
    { key: '\\geq', insert: '\\geq', meta: '≥' },
    { key: '\\times', insert: '\\times', meta: '×' },
    { key: '\\cdot', insert: '\\cdot', meta: '·' },
    { key: '\\to', insert: '\\to', meta: '→' },
    { key: '\\Rightarrow', insert: '\\Rightarrow', meta: '⇒' },
    { key: '\\begin{figure}', insert: '\\begin{figure}[H]\n  \\centering\n  \\includegraphics[width=0.7\\textwidth]{$0}\n  \\caption{Légende}\n  \\label{fig:}\n\\end{figure}', meta: 'Bloc figure' },
    { key: '\\begin{table}', insert: '\\begin{table}[H]\n  \\centering\n  \\begin{tabular}{lc}\n    \\toprule\n    $0 & \\\\\n    \\midrule\n    & \\\\\n    \\bottomrule\n  \\end{tabular}\n  \\caption{Tableau}\n  \\label{tab:}\n\\end{table}', meta: 'Bloc tableau' },
    { key: '\\begin{equation}', insert: '\\begin{equation}\n  $0\n  \\label{eq:}\n\\end{equation}', meta: 'Équation numérotée' },
    { key: '\\begin{align}', insert: '\\begin{align}\n  $0\n\\end{align}', meta: 'Équations alignées' },
    { key: '\\begin{itemize}', insert: '\\begin{itemize}\n  \\item $0\n\\end{itemize}', meta: 'Liste à puces' },
    { key: '\\begin{enumerate}', insert: '\\begin{enumerate}\n  \\item $0\n\\end{enumerate}', meta: 'Liste numérotée' },
    { key: '\\begin{frame}', insert: '\\begin{frame}{$0}\n  \n\\end{frame}', meta: 'Slide Beamer' },
    { key: '\\begin{bmatrix}', insert: '\\begin{bmatrix}\n  $0 & \\\\\n  & \n\\end{bmatrix}', meta: 'Matrice' },
    { key: '\\begin{cases}', insert: '\\begin{cases}\n  $0 & \\\\\n  & \n\\end{cases}', meta: 'Système / cas' },
    { key: '\\item', insert: '\\item $0', meta: 'Élément de liste' },
    { key: '\\href{}{}', insert: '\\href{$0}{}', meta: 'Lien hypertexte' },
    { key: '\\footnote{}', insert: '\\footnote{$0}', meta: 'Note de bas de page' },
    { key: '\\usepackage{}', insert: '\\usepackage{$0}', meta: 'Paquet LaTeX' },
    { key: '\\SI{}{}', insert: '\\SI{$0}{}', meta: 'Valeur + unité (siunitx)' },
  ];

  function applyAutocompleteItem(idx) {
    if (!acState || !acState.items[idx]) return;
    const ed = $('code-editor');
    const item = acState.items[idx];
    if (acState.mode === 'cmd') {
      const tpl = item.insert || item.key;
      const caretOff = tpl.indexOf('$0');
      const clean = tpl.replace('$0', '');
      ed.focus();
      ed.setRangeText(clean, acState.startIdx, acState.endIdx, 'end');
      const pos = acState.startIdx + (caretOff >= 0 ? caretOff : clean.length);
      ed.setSelectionRange(pos, pos);
      hideEditorAutocomplete();
      ed.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    const after = ed.value.slice(acState.endIdx);
    const hasClose = after.startsWith('}');
    const needClose = !hasClose && !after.startsWith(',');
    const insert = item.key + (needClose ? '}' : '');
    ed.focus();
    ed.setRangeText(insert, acState.startIdx, acState.endIdx, 'end');
    const pos = acState.startIdx + insert.length + (hasClose ? 1 : 0);
    ed.setSelectionRange(pos, pos);
    hideEditorAutocomplete();
    ed.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function renderAutocompletePopup() {
    const pop = $('ed-ac-pop');
    if (!pop || !acState || !acState.items.length) { hideEditorAutocomplete(); return; }
    pop.innerHTML = '';
    acState.items.forEach((it, idx) => {
      const row = document.createElement('div');
      row.className = 'ed-ac-item' + (idx === acState.activeIdx ? ' active' : '');
      row.innerHTML = `<span class="ed-ac-key notranslate" translate="no">${esc(it.key)}</span>${it.meta ? `<span class="ed-ac-meta">${esc(it.meta)}</span>` : ''}`;
      row.onmousedown = (e) => { e.preventDefault(); applyAutocompleteItem(idx); };
      pop.appendChild(row);
    });
    const ed = $('code-editor');
    const pos = ed.selectionStart || 0;
    const before = ed.value.slice(0, pos);
    const lines = before.split('\n');
    const lineIdx = lines.length - 1;
    const col = lines[lineIdx].length;
    const lineH = codeFontSize * 1.52;
    const split = $('ed-body-split');
    const stage = $('code-stage');
    const hlKid = $('code-highlight') && $('code-highlight').children[lineIdx];
    const splitR = split ? split.getBoundingClientRect() : { top: 0, left: 0, height: 400, width: 500 };
    const stageR = stage ? stage.getBoundingClientRect() : splitR;
    const topBase = (stageR.top - splitR.top) + (hlKid ? hlKid.offsetTop + hlKid.offsetHeight : 8 + (lineIdx + 1) * lineH);
    const leftBase = (stageR.left - splitR.left) + 10 + col * (codeFontSize * 0.6);
    const topPx = Math.max(8, Math.min(splitR.height - 220, topBase));
    const leftPx = Math.max(8, Math.min(splitR.width - 260, leftBase));
    pop.style.top = `${Math.round(topPx)}px`;
    pop.style.left = `${Math.round(leftPx)}px`;
    pop.classList.add('open');
  }
  function updateEditorAutocomplete() {
    const ed = $('code-editor');
    if (!ed || ed.readOnly || ed.selectionStart !== ed.selectionEnd) { hideEditorAutocomplete(); return; }
    const pos = ed.selectionStart || 0;
    const ctx = ed.value.slice(Math.max(0, pos - 120), pos);
    const m = ctx.match(/\\([a-zA-Z]*cite[a-zA-Z]*\*?|(?:eq|page|auto|c|C|v|name)?ref\*?)(?:\[[^\]]*\])*\{([^}\n]*)$/);
    if (m) {
      const cmd = m[1].toLowerCase();
      const inside = m[2];
      const lastComma = inside.lastIndexOf(',');
      const query = (lastComma >= 0 ? inside.slice(lastComma + 1) : inside).trim().toLowerCase();
      const startIdx = pos - (lastComma >= 0 ? inside.length - lastComma - 1 : inside.length);
      const isCite = cmd.includes('cite');
      const source = isCite ? collectBibEntries() : collectLatexLabels();
      if (!source.length) {
        if (isCite && !bibPrefetchPromise) {
          bibPrefetchPromise = prefetchBibFilesForAutocomplete().finally(() => { bibPrefetchPromise = null; });
        }
        hideEditorAutocomplete();
        return;
      }
      const filtered = source
        .filter((it) => !query || it.key.toLowerCase().includes(query) || (it.meta || '').toLowerCase().includes(query))
        .slice(0, 15);
      if (!filtered.length) { hideEditorAutocomplete(); return; }
      acState = { mode: cmd, startIdx, endIdx: pos, items: filtered, activeIdx: 0 };
      renderAutocompletePopup();
      return;
    }
    // General LaTeX \command autocomplete (e.g. \frac, \begin, \alpha, \section)
    const cmdM = ctx.match(/(\\[a-zA-Z]{1,24})$/);
    if (cmdM && (!state.activeFile || /\.tex$/i.test(state.activeFile))) {
      const rawCmd = cmdM[1].toLowerCase();
      const filtered = LATEX_CMD_SNIPPETS
        .filter((it) => it.key.toLowerCase().startsWith(rawCmd) || it.key.toLowerCase().includes(rawCmd.slice(1)))
        .slice(0, 10);
      if (!filtered.length) { hideEditorAutocomplete(); return; }
      acState = { mode: 'cmd', startIdx: pos - cmdM[1].length, endIdx: pos, items: filtered, activeIdx: 0 };
      renderAutocompletePopup();
      return;
    }
    hideEditorAutocomplete();
  }
  function handleAutocompleteKeydown(e) {
    if (!acState || !acState.items.length) return false;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      acState.activeIdx = (acState.activeIdx + 1) % acState.items.length;
      renderAutocompletePopup();
      return true;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      acState.activeIdx = (acState.activeIdx - 1 + acState.items.length) % acState.items.length;
      renderAutocompletePopup();
      return true;
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      applyAutocompleteItem(acState.activeIdx);
      return true;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      hideEditorAutocomplete();
      return true;
    }
    return false;
  }

  // --- Direct Image Paste (Ctrl+V) + Excel/Sheets Table Paste Converter ---
  let pendingTablePaste = null;
  let pendingTableTimer = null;
  function hidePasteTableBar() {
    pendingTablePaste = null;
    clearTimeout(pendingTableTimer);
    if ($('paste-table-bar')) $('paste-table-bar').classList.remove('open');
  }
  function escapeLatexCell(s) {
    return String(s || '').trim()
      .replace(/\\/g, '\\textbackslash{}')
      .replace(/([&%$#_{}])/g, '\\$1')
      .replace(/~/g, '\\textasciitilde{}')
      .replace(/\^/g, '\\textasciicircum{}');
  }
  function tsvToLatexTable(raw) {
    const rows = raw.replace(/\r\n/g, '\n').trim().split('\n').map((r) => r.split('\t'));
    const cols = Math.max(...rows.map((r) => r.length));
    const align = 'l' + 'c'.repeat(Math.max(0, cols - 1));
    const fmtRow = (r) => Array.from({ length: cols }, (_, i) => escapeLatexCell(r[i] || '')).join(' & ') + ' \\\\';
    const head = fmtRow(rows[0]);
    const body = rows.slice(1).map(fmtRow).join('\n    ');
    return [
      '\\begin{table}[H]',
      '  \\centering',
      `  \\begin{tabular}{${align}}`,
      '    \\toprule',
      `    ${head}`,
      '    \\midrule',
      `    ${body}`,
      '    \\bottomrule',
      '  \\end{tabular}',
      '  \\caption{Tableau}',
      '  \\label{tab:tableau}',
      '\\end{table}',
    ].join('\n');
  }
  if ($('btn-paste-table-dismiss')) $('btn-paste-table-dismiss').onclick = hidePasteTableBar;
  if ($('btn-paste-table-conv')) {
    $('btn-paste-table-conv').onclick = () => {
      if (!pendingTablePaste) return;
      const ed = $('code-editor');
      const { start, end, text } = pendingTablePaste;
      if (ed.value.slice(start, end) === text) {
        const latex = tsvToLatexTable(text);
        ed.focus();
        ed.setRangeText(latex, start, end, 'end');
        ed.dispatchEvent(new Event('input', { bubbles: true }));
        toast('✓ Tableau converti en LaTeX (booktabs)');
      }
      hidePasteTableBar();
    };
  }
  $('code-editor').addEventListener('paste', async (e) => {
    const ed = $('code-editor');
    if (!ed || ed.readOnly || !state.activeRepo || !state.activeRepo.canWrite) return;
    const cd = e.clipboardData;
    if (!cd) return;
    // 1) Image clipboard paste -> auto upload to Pictures/ + insert \includegraphics / \insererImage
    const imgItem = Array.from(cd.items || []).find((it) => it.kind === 'file' && /^image\/(png|jpeg|jpg|webp|gif)$/i.test(it.type));
    if (imgItem) {
      e.preventDefault();
      const file = imgItem.getAsFile();
      if (!file) return;
      const ext = (file.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
      const now = new Date();
      const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
      const fname = `capture_${stamp}.${ext}`;
      const destPath = `Pictures/${fname}`;
      toast(`Envoi de ${destPath}…`);
      try {
        const b64 = await new Promise((resolve, reject) => {
          const fr = new FileReader();
          fr.onload = () => resolve(String(fr.result || '').split(',')[1] || '');
          fr.onerror = () => reject(new Error('Lecture image échouée'));
          fr.readAsDataURL(file);
        });
        const putRes = await gh(`${repoApi(state.activeRepo)}/contents/${encodePath(destPath)}`, {
          method: 'PUT',
          body: { message: `Add ${destPath} via paste`, content: b64 },
        });
        const newSha = putRes.json && putRes.json.content && putRes.json.content.sha;
        state.files.push({ path: destPath, sha: newSha || '', size: file.size, isImage: true });
        state.fileCache.set(destPath, { sha: newSha || '', dataUrl: `data:${file.type};base64,${b64}` });
        renderFileTree();
        const isUlb = /\\insererImage|\\documentclass[^}]*\{ULBreport\}/.test(ed.value || '');
        const label = `fig:capture_${stamp}`;
        const snippet = isUlb
          ? `\\insererImage{${fname}}{Légende}{${label}}\n`
          : `\\begin{figure}[H]\n  \\centering\n  \\includegraphics[width=0.7\\textwidth]{${destPath}}\n  \\caption{Légende}\n  \\label{${label}}\n\\end{figure}\n`;
        const s = ed.selectionStart || 0;
        const endPos = ed.selectionEnd || s;
        ed.focus();
        ed.setRangeText(snippet, s, endPos, 'end');
        ed.dispatchEvent(new Event('input', { bubbles: true }));
        toast(`✓ Image enregistrée dans ${destPath}`);
      } catch (err) {
        toast(`Erreur image : ${err.message}`, 4500);
      }
      return;
    }
    // 2) Excel / Google Sheets TSV paste -> offer 1-click LaTeX table conversion
    const plain = cd.getData('text/plain') || '';
    const lines = plain.replace(/\r\n/g, '\n').trim().split('\n');
    const tabLines = lines.filter((l) => l.includes('\t'));
    if (lines.length >= 2 && tabLines.length >= 2) {
      const start = ed.selectionStart || 0;
      const cols = Math.max(...lines.map((l) => l.split('\t').length));
      setTimeout(() => {
        const end = start + plain.length;
        if (ed.value.slice(start, end) === plain) {
          pendingTablePaste = { start, end, text: plain };
          const isEn = typeof uiLang !== 'undefined' && uiLang === 'en';
          if ($('paste-table-msg')) {
            $('paste-table-msg').textContent = isEn
              ? `Table detected (${lines.length}×${cols})`
              : `Tableau détecté (${lines.length}×${cols})`;
          }
          if ($('paste-table-bar')) $('paste-table-bar').classList.add('open');
          clearTimeout(pendingTableTimer);
          pendingTableTimer = setTimeout(hidePasteTableBar, 10000);
        }
      }, 20);
    }
  });

  // --- Project-Wide Search (Ctrl+Shift+F) ---
  let projSearchRunning = false;
  async function runProjectSearch() {
    const q = ($('psearch-input') ? $('psearch-input').value : '').trim();
    const box = $('psearch-results');
    const cnt = $('psearch-count');
    if (!box) return;
    const isEn = typeof uiLang !== 'undefined' && uiLang === 'en';
    if (!q || q.length < 2) {
      box.innerHTML = `<div style="font-size:12px;color:var(--text-3);padding:8px;">${isEn ? 'Type at least 2 characters to search across all project files.' : 'Saisissez au moins 2 caractères pour rechercher dans tout le projet.'}</div>`;
      if (cnt) cnt.textContent = '';
      return;
    }
    if (projSearchRunning) return;
    projSearchRunning = true;
    try {
      const textFiles = (state.files || []).filter((f) => !f.isImage && /\.(tex|bib|cls|sty|md|txt)$/i.test(f.path));
      await Promise.all(textFiles.map(async (f) => {
        if (state.fileCache.has(f.path)) return;
        try {
          const blob = await gh(`${repoApi(state.activeRepo)}/git/blobs/${f.sha}`);
          const rawB64 = String(blob.json.content || '').replace(/\s+/g, '');
          state.fileCache.set(f.path, { sha: f.sha, text: b64ToUtf8(rawB64) });
        } catch (_) {}
      }));
      const qLow = q.toLowerCase();
      let totalHits = 0;
      box.innerHTML = '';
      for (const f of textFiles) {
        const text = (f.path === state.activeFile && $('code-editor'))
          ? ($('code-editor').value || '')
          : ((state.fileCache.get(f.path) || {}).text || '');
        if (!text) continue;
        const lines = text.split('\n');
        const hits = [];
        for (let i = 0; i < lines.length; i++) {
          const idx = lines[i].toLowerCase().indexOf(qLow);
          if (idx >= 0) {
            hits.push({ line: i + 1, raw: lines[i], idx });
            totalHits++;
            if (totalHits >= 120) break;
          }
        }
        if (!hits.length) continue;
        const fh = document.createElement('div');
        fh.className = 'psearch-file notranslate';
        fh.setAttribute('translate', 'no');
        fh.textContent = `${f.path} (${hits.length})`;
        box.appendChild(fh);
        for (const h of hits) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'psearch-hit';
          const snippetStart = Math.max(0, h.idx - 28);
          const pre = h.raw.slice(snippetStart, h.idx);
          const match = h.raw.slice(h.idx, h.idx + q.length);
          const post = h.raw.slice(h.idx + q.length, h.idx + q.length + 60);
          btn.innerHTML = `<span class="psearch-ln">${h.line}</span><span class="psearch-txt notranslate" translate="no">${snippetStart > 0 ? '…' : ''}${esc(pre)}<mark>${esc(match)}</mark>${esc(post)}</span>`;
          btn.onclick = async () => {
            $('proj-search-modal').classList.remove('open');
            if (f.path !== state.activeFile) await openFile(f.path);
            jumpWebToLine(h.line, q);
          };
          box.appendChild(btn);
        }
        if (totalHits >= 120) break;
      }
      if (!totalHits) {
        box.innerHTML = `<div style="font-size:12px;color:var(--text-3);padding:8px;">${isEn ? 'No matches found.' : 'Aucun résultat trouvé.'}</div>`;
      }
      if (cnt) cnt.textContent = isEn ? `${totalHits} match(es)` : `${totalHits} résultat(s)`;
    } finally {
      projSearchRunning = false;
    }
  }
  function openProjectSearchModal() {
    if (!state.activeRepo) return;
    $('proj-search-modal').classList.add('open');
    const inp = $('psearch-input');
    if (inp) { inp.focus(); inp.select(); runProjectSearch(); }
  }
  if ($('btn-proj-search')) $('btn-proj-search').onclick = openProjectSearchModal;
  if ($('btn-psearch-close')) $('btn-psearch-close').onclick = () => $('proj-search-modal').classList.remove('open');
  let psearchTimer = null;
  if ($('psearch-input')) {
    $('psearch-input').oninput = () => { clearTimeout(psearchTimer); psearchTimer = setTimeout(runProjectSearch, 180); };
    $('psearch-input').onkeydown = (e) => { if (e.key === 'Escape') $('proj-search-modal').classList.remove('open'); };
  }
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
      const inEditor = $('panel-editor') && $('panel-editor').classList.contains('active');
      if (inEditor && state.activeRepo) {
        e.preventDefault();
        openProjectSearchModal();
      }
    }
  });

  // --- Quick DOI -> BibTeX Import (+ DOI on .bib files) ---
  function openDoiModal() {
    if (!state.activeRepo || !state.activeRepo.canWrite) return;
    $('doi-input').value = '';
    $('doi-modal').classList.add('open');
    setTimeout(() => $('doi-input').focus(), 40);
  }
  if ($('btn-bib-doi')) $('btn-bib-doi').onclick = openDoiModal;
  if ($('btn-doi-close')) $('btn-doi-close').onclick = () => $('doi-modal').classList.remove('open');
  if ($('btn-doi-cancel')) $('btn-doi-cancel').onclick = () => $('doi-modal').classList.remove('open');
  if ($('doi-input')) {
    $('doi-input').onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); $('btn-doi-fetch').click(); }
      else if (e.key === 'Escape') $('doi-modal').classList.remove('open');
    };
  }
  if ($('btn-doi-fetch')) {
    $('btn-doi-fetch').onclick = async () => {
      const raw = ($('doi-input').value || '').trim();
      if (!raw) { toast('Saisissez un DOI.'); return; }
      const btn = $('btn-doi-fetch');
      btn.disabled = true;
      try {
        const res = await workerApi(`/api/doi?doi=${encodeURIComponent(raw)}`);
        const rawBib = (res.json && res.json.bibtex) || '';
        if (!rawBib) throw new Error('BibTeX introuvable pour ce DOI.');
        const formatBibClient = (src) => {
          const s = String(src || '').trim();
          if (s.includes('\n')) return s;
          const hdr = s.match(/^(@[a-zA-Z]+)\s*\{\s*([^,\s{}]+)\s*,([\s\S]*)\}\s*$/);
          if (!hdr) return s;
          const body = hdr[3];
          const fields = [];
          let i = 0;
          const n = body.length;
          while (i < n) {
            while (i < n && /[\s,]/.test(body[i])) i++;
            if (i >= n) break;
            const kStart = i;
            while (i < n && /[A-Za-z0-9_-]/.test(body[i])) i++;
            const key = body.slice(kStart, i).trim().toLowerCase();
            while (i < n && /\s/.test(body[i])) i++;
            if (!key || body[i] !== '=') break;
            i++;
            while (i < n && /\s/.test(body[i])) i++;
            let val = '';
            if (body[i] === '{') {
              let d = 0; const vS = i;
              while (i < n) {
                if (body[i] === '{' && body[i - 1] !== '\\') d++;
                else if (body[i] === '}' && body[i - 1] !== '\\') { d--; if (d === 0) { i++; break; } }
                i++;
              }
              val = body.slice(vS, i).replace(/\s+/g, ' ').trim();
            } else if (body[i] === '"') {
              const vS = i; i++;
              while (i < n && !(body[i] === '"' && body[i - 1] !== '\\')) i++;
              if (i < n) i++;
              val = '{' + body.slice(vS + 1, i - 1).replace(/\s+/g, ' ').trim() + '}';
            } else {
              const vS = i;
              while (i < n && body[i] !== ',' && body[i] !== '}') i++;
              val = `{${body.slice(vS, i).trim()}}`;
            }
            if (key === 'pages') val = val.replace(/[\u2013\u2014]/g, '--');
            if (val && val !== '{}') fields.push(`  ${key} = ${val}`);
          }
          return fields.length ? `${hdr[1]}{${hdr[2]},\n${fields.join(',\n')}\n}` : s;
        };
        const bib = formatBibClient(rawBib);
        const ed = $('code-editor');
        const cur = ed.value || '';
        const sep = cur.trim().length ? (cur.endsWith('\n\n') ? '' : (cur.endsWith('\n') ? '\n' : '\n\n')) : '';
        const nextVal = cur + sep + bib + '\n';
        ed.value = nextVal;
        ed.setSelectionRange(nextVal.length, nextVal.length);
        ed.dispatchEvent(new Event('input', { bubbles: true }));
        const shell = _shellEl || $('code-shell');
        if (shell) shell.scrollTop = shell.scrollHeight;
        $('doi-modal').classList.remove('open');
        toast('✓ Citation BibTeX ajoutée !');
      } catch (e) {
        toast(`Erreur DOI : ${e.message}`, 4500);
      } finally {
        btn.disabled = false;
      }
    };
  }

  // --- Ctrl+F PDF Preview Search (PDF only, supports virtualized large PDFs!) ---
  let pdfFindHits = [];
  let pdfFindIdx = -1;
  let pdfFindSeq = 0;
  function clearPdfFindHighlights() {
    ++pdfFindSeq;
    for (const sp of pdfFindHits) {
      sp.classList.remove('pdf-find-hit', 'pdf-find-cur');
    }
    pdfFindHits = [];
    pdfFindIdx = -1;
    if ($('pdf-find-cnt')) $('pdf-find-cnt').textContent = '';
  }
  function focusPdfFindHit(idx) {
    if (!pdfFindHits.length) return;
    if (pdfFindIdx >= 0 && pdfFindHits[pdfFindIdx]) pdfFindHits[pdfFindIdx].classList.remove('pdf-find-cur');
    pdfFindIdx = ((idx % pdfFindHits.length) + pdfFindHits.length) % pdfFindHits.length;
    const target = pdfFindHits[pdfFindIdx];
    target.classList.add('pdf-find-cur');
    if ($('pdf-find-cnt')) $('pdf-find-cnt').textContent = `${pdfFindIdx + 1} / ${pdfFindHits.length}`;
    target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    scheduleVisiblePdfRender(false);
  }
  async function runPdfFind() {
    clearPdfFindHighlights();
    const seq = pdfFindSeq;
    const q = ($('pdf-find-input') ? $('pdf-find-input').value : '').trim().toLowerCase();
    if (!q) return;
    const wrap = $('pdf-pages-wrap');
    if (!wrap) return;

    const collectAndHighlight = () => {
      const prevCur = pdfFindIdx >= 0 ? pdfFindHits[pdfFindIdx] : null;
      for (const sp of pdfFindHits) sp.classList.remove('pdf-find-hit', 'pdf-find-cur');
      pdfFindHits = [];
      const spans = wrap.querySelectorAll('.pdf-text-layer span');
      for (const sp of spans) {
        if ((sp.textContent || '').toLowerCase().includes(q)) {
          sp.classList.add('pdf-find-hit');
          pdfFindHits.push(sp);
        }
      }
      if (!pdfFindHits.length) {
        pdfFindIdx = -1;
        if ($('pdf-find-cnt')) $('pdf-find-cnt').textContent = '0 / 0';
        return;
      }
      const keptIdx = prevCur ? pdfFindHits.indexOf(prevCur) : -1;
      if (keptIdx >= 0) {
        pdfFindIdx = keptIdx;
        pdfFindHits[pdfFindIdx].classList.add('pdf-find-cur');
        if ($('pdf-find-cnt')) $('pdf-find-cnt').textContent = `${pdfFindIdx + 1} / ${pdfFindHits.length}`;
      } else {
        focusPdfFindHit(0);
      }
    };

    collectAndHighlight();

    // On virtualized large PDFs, also scan unvisited pages via PDF.js worker and build text layers ONLY for matching pages
    const pdf = state.pdfDoc;
    const cards = state.pdfCards || [];
    if (pdf && cards.some((c) => !c._textBuilt)) {
      let builtAny = false;
      for (const card of cards) {
        if (seq !== pdfFindSeq) return;
        if (card._textBuilt) continue;
        try {
          const page = await pdf.getPage(card._pageNum);
          if (seq !== pdfFindSeq) return;
          const tc = await page.getTextContent();
          const joined = (tc.items || []).map((it) => it.str || '').join(' ').toLowerCase();
          if (joined.includes(q)) {
            const curScale = (card._fitBase || 1) * state.pdfZoom;
            const vp = page.getViewport({ scale: curScale });
            await ensurePdfCardTextLayer(card, page, vp);
            builtAny = true;
          }
        } catch (_) {}
      }
      if (builtAny && seq === pdfFindSeq) collectAndHighlight();
    }
  }
  function openPdfFindBar() {
    const bar = $('pdf-search-bar');
    if (!bar) return;
    bar.classList.add('open');
    if ($('btn-pdf-find')) $('btn-pdf-find').classList.add('active');
    const inp = $('pdf-find-input');
    if (inp) { inp.focus(); inp.select(); runPdfFind(); }
  }
  function closePdfFindBar() {
    if ($('pdf-search-bar')) $('pdf-search-bar').classList.remove('open');
    if ($('btn-pdf-find')) $('btn-pdf-find').classList.remove('active');
    clearPdfFindHighlights();
  }
  if ($('btn-pdf-find')) {
    $('btn-pdf-find').onclick = () => {
      const bar = $('pdf-search-bar');
      if (bar && bar.classList.contains('open')) closePdfFindBar();
      else openPdfFindBar();
    };
  }
  if ($('btn-pdf-find-close')) $('btn-pdf-find-close').onclick = closePdfFindBar;
  if ($('btn-pdf-find-prev')) $('btn-pdf-find-prev').onclick = () => focusPdfFindHit(pdfFindIdx - 1);
  if ($('btn-pdf-find-next')) $('btn-pdf-find-next').onclick = () => focusPdfFindHit(pdfFindIdx + 1);
  if ($('pdf-find-input')) {
    $('pdf-find-input').oninput = runPdfFind;
    $('pdf-find-input').onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); focusPdfFindHit(e.shiftKey ? pdfFindIdx - 1 : pdfFindIdx + 1); }
      else if (e.key === 'Escape') { e.preventDefault(); closePdfFindBar(); }
    };
  }
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'f') {
      const inEditor = $('panel-editor') && $('panel-editor').classList.contains('active');
      if (inEditor && state.activeRepo) {
        e.preventDefault();
        openPdfFindBar();
      }
    }
  });

  // --- Export Current LaTeX Document to Word (.docx) 100% Client-Side ---
  function xmlEsc(s) {
    return String(s || '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  }
  function latexInlineToOoxmlRuns(raw) {
    let s = String(raw || '')
      .replace(/\\(?:label|index)\{[^}]*\}/g, '')
      .replace(/\\(?:cite[a-z]*|parencite|textcite|footcite|autocite)(?:\[[^\]]*\])*\{([^}]*)\}/g, '[$1]')
      .replace(/\\(?:ref|eqref|pageref)\{([^}]*)\}/g, '[$1]')
      .replace(/\\href\{[^}]*\}\{([^}]*)\}/g, '$1')
      .replace(/~/g, ' ')
      .replace(/\\([&%$#_{}])/g, '$1');
    const runs = [];
    const re = /\\(textbf|textit|emph|underline)\{([^{}]*)\}|\$([^$]+)\$/g;
    let last = 0, m;
    const pushRun = (txt, props = '') => {
      const clean = txt.replace(/\\[a-zA-Z]+\*?(?:\[[^\]]*\])?/g, '').replace(/[{}]/g, '');
      if (!clean) return;
      runs.push(`<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${xmlEsc(clean)}</w:t></w:r>`);
    };
    while ((m = re.exec(s))) {
      if (m.index > last) pushRun(s.slice(last, m.index));
      if (m[1] === 'textbf') pushRun(m[2], '<w:b/>');
      else if (m[1] === 'textit' || m[1] === 'emph') pushRun(m[2], '<w:i/>');
      else if (m[1] === 'underline') pushRun(m[2], '<w:u w:val="single"/>');
      else if (m[3] != null) pushRun(m[3], '<w:i/>');
      last = m.index + m[0].length;
    }
    if (last < s.length) pushRun(s.slice(last));
    return runs.join('') || '<w:r><w:t></w:t></w:r>';
  }
  function buildDocxFromLatex(texSrc, fallbackTitle) {
    const clean = String(texSrc || '').replace(/\r\n/g, '\n').replace(/(^|[^\\])%[^\n]*/g, '$1');
    const titleM = clean.match(/\\title\{([^}]*)\}/) || clean.match(/title\s*=\s*\{([^}]*)\}/);
    const docTitle = titleM ? titleM[1].trim() : fallbackTitle;
    const bodyM = clean.match(/\\begin\{document\}([\s\S]*?)(?:\\end\{document\}|$)/);
    let body = (bodyM ? bodyM[1] : clean)
      .replace(/\\maketitle\b/g, '')
      .replace(/\\titleULB\{[\s\S]*?\}\s*/g, '')
      .replace(/\\tableofcontents\b/g, '')
      .replace(/\\bibliographystyle\{[^}]*\}/g, '')
      .replace(/\\bibliography\{[^}]*\}/g, '');

    const paragraphs = [];
    const addPara = (innerXml, style = '') => {
      paragraphs.push(`<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}${innerXml}</w:p>`);
    };
    if (docTitle) addPara(latexInlineToOoxmlRuns(docTitle), 'Title');

    // Replace tabular blocks with placeholders first
    const tables = [];
    body = body.replace(/\\begin\{tabular\}\{[^}]*\}([\s\S]*?)\\end\{tabular\}/g, (_, inner) => {
      const idx = tables.length;
      const rows = inner
        .replace(/\\(?:toprule|midrule|bottomrule|hline)\b/g, '')
        .split(/\\\\/)
        .map((r) => r.trim())
        .filter(Boolean)
        .map((r) => r.split('&').map((c) => c.trim()));
      tables.push(rows);
      return `\n\n@@DOCX_TABLE_${idx}@@\n\n`;
    });
    body = body.replace(/\\begin\{(?:table|figure|center|equation\*?|align\*?|frame)\}(?:\[[^\]]*\])?(?:\{([^}]*)\})?/g, (_, ft) => (ft ? `\n\n\\subsection{${ft}}\n\n` : '\n\n'));
    body = body.replace(/\\end\{(?:table|figure|center|equation\*?|align\*?|frame)\}/g, '\n\n');

    const lines = body.split('\n');
    let paraBuf = [];
    let listMode = null;
    const flushPara = () => {
      if (!paraBuf.length) return;
      const txt = paraBuf.join(' ').trim();
      paraBuf = [];
      if (!txt) return;
      addPara(latexInlineToOoxmlRuns(txt));
    };
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) { flushPara(); continue; }
      const tblM = line.match(/^@@DOCX_TABLE_(\d+)@@$/);
      if (tblM) {
        flushPara();
        const rows = tables[Number(tblM[1])] || [];
        if (rows.length) {
          const tblXml = rows.map((cells) =>
            `<w:tr>${cells.map((c) => `<w:tc><w:p>${latexInlineToOoxmlRuns(c)}</w:p></w:tc>`).join('')}</w:tr>`
          ).join('');
          paragraphs.push(`<w:tbl><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:color="CCCCCC"/><w:bottom w:val="single" w:sz="4" w:color="CCCCCC"/><w:insideH w:val="single" w:sz="4" w:color="E5E7EB"/></w:tblBorders></w:tblPr>${tblXml}</w:tbl>`);
        }
        continue;
      }
      const secM = line.match(/^\\(section|subsection|subsubsection)\*?\{(.*)\}$/);
      if (secM) {
        flushPara();
        const st = secM[1] === 'section' ? 'Heading1' : secM[1] === 'subsection' ? 'Heading2' : 'Heading3';
        addPara(latexInlineToOoxmlRuns(secM[2]), st);
        continue;
      }
      if (/^\\begin\{itemize\}/.test(line)) { flushPara(); listMode = 'bullet'; continue; }
      if (/^\\begin\{enumerate\}/.test(line)) { flushPara(); listMode = 'num'; continue; }
      if (/^\\end\{(?:itemize|enumerate)\}/.test(line)) { flushPara(); listMode = null; continue; }
      const itemM = line.match(/^\\item\s*(.*)$/);
      if (itemM) {
        flushPara();
        const prefix = listMode === 'num' ? '• ' : '• ';
        addPara(`<w:r><w:t xml:space="preserve">${prefix}</w:t></w:r>${latexInlineToOoxmlRuns(itemM[1])}`);
        continue;
      }
      if (/^\\(?:centering|includegraphics|caption|insererImage|vspace|hspace|newpage|clearpage)\b/.test(line)) continue;
      paraBuf.push(line);
    }
    flushPara();

    const enc = new TextEncoder();
    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;
    const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;
    const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;
    const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:rPr><w:b/><w:sz w:val="40"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:rPr><w:b/><w:sz w:val="30"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:rPr><w:b/><w:sz w:val="26"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:rPr><w:b/><w:sz w:val="22"/></w:rPr></w:style>
</w:styles>`;
    const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>${paragraphs.join('')}<w:sectPr/></w:body>
</w:document>`;

    const zipBlob = buildWebZip([
      { path: '[Content_Types].xml', bytes: enc.encode(contentTypes) },
      { path: '_rels/.rels', bytes: enc.encode(rootRels) },
      { path: 'word/_rels/document.xml.rels', bytes: enc.encode(docRels) },
      { path: 'word/styles.xml', bytes: enc.encode(stylesXml) },
      { path: 'word/document.xml', bytes: enc.encode(docXml) },
    ]);
    return new Blob([zipBlob], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  }
  if ($('btn-dl-docx')) {
    $('btn-dl-docx').onclick = () => {
      if (!state.activeRepo) return;
      const tex = getEditorFullText();
      if (!tex.trim()) { toast('Document vide.'); return; }
      const label = (state.activeRepo.displayName || state.activeRepo.repo || 'document');
      const blob = buildDocxFromLatex(tex, label);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${slugifyRepoName(label)}.docx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast(`✓ « ${slugifyRepoName(label)}.docx » téléchargé`);
    };
  }

  // --- Express Preflight Checker (Missing citations, undefined \ref, missing images) ---
  async function runPreflightCheck() {
    if (!state.activeRepo) return;
    const body = $('preflight-body');
    if (!body) return;
    const isEn = typeof uiLang !== 'undefined' && uiLang === 'en';
    body.innerHTML = `<div style="font-size:12.5px;color:var(--text-2);">${isEn ? 'Scanning project files…' : 'Analyse des fichiers du projet…'}</div>`;
    $('preflight-modal').classList.add('open');

    const textFiles = (state.files || []).filter((f) => !f.isImage && /\.(tex|bib)$/i.test(f.path));
    await Promise.all(textFiles.map(async (f) => {
      if (state.fileCache.has(f.path)) return;
      try {
        const blob = await gh(`${repoApi(state.activeRepo)}/git/blobs/${f.sha}`);
        const rawB64 = String(blob.json.content || '').replace(/\s+/g, '');
        state.fileCache.set(f.path, { sha: f.sha, text: b64ToUtf8(rawB64) });
      } catch (_) {}
    }));

    const bibKeys = new Set(collectBibEntries().map((b) => b.key));
    const labels = new Set(collectLatexLabels().map((l) => l.key));
    const fileSet = new Set((state.files || []).map((f) => f.path.toLowerCase()));
    const hasAsset = (rawName) => {
      const n = String(rawName || '').trim().replace(/^\.\//, '').toLowerCase();
      if (!n) return true;
      const exts = /\.[a-z0-9]{2,4}$/i.test(n) ? [''] : ['', '.png', '.jpg', '.jpeg', '.pdf', '.eps', '.svg'];
      for (const ext of exts) {
        if (fileSet.has(n + ext) || fileSet.has(`pictures/${n}${ext}`) || fileSet.has(`figures/${n}${ext}`) || fileSet.has(`images/${n}${ext}`)) return true;
      }
      return false;
    };

    const issues = [];
    for (const f of textFiles) {
      if (!/\.tex$/i.test(f.path)) continue;
      const txt = (f.path === state.activeFile) ? getEditorFullText() : ((state.fileCache.get(f.path) || {}).text || '');
      const lines = txt.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].replace(/(^|[^\\])%.*$/, '$1');
        // 1) Missing citations
        for (const cm of line.matchAll(/\\(?:[a-zA-Z]*cite[a-zA-Z]*\*?)(?:\[[^\]]*\])*\{([^}]+)\}/g)) {
          for (const k of cm[1].split(',').map((x) => x.trim()).filter(Boolean)) {
            if (!bibKeys.has(k)) {
              issues.push({ kind: 'cite', file: f.path, line: i + 1, detail: isEn ? `Missing citation key: ${k}` : `Clé de citation introuvable dans .bib : ${k}`, query: k });
            }
          }
        }
        // 2) Undefined \ref / \eqref / \pageref
        for (const rm of line.matchAll(/\\(?:eq|page|auto|c|C)?ref\*?\{([^}]+)\}/g)) {
          const k = rm[1].trim();
          if (k && !labels.has(k)) {
            issues.push({ kind: 'ref', file: f.path, line: i + 1, detail: isEn ? `Undefined reference (no \\label): ${k}` : `Référence sans \\label correspondant : ${k}`, query: k });
          }
        }
        // 3) Missing images
        for (const im of line.matchAll(/\\(?:includegraphics(?:\[[^\]]*\])?|insererImage(?:\[[^\]]*\])?)\{([^}]+)\}/g)) {
          const img = im[1].trim();
          if (img && !img.includes('#') && !hasAsset(img)) {
            issues.push({ kind: 'img', file: f.path, line: i + 1, detail: isEn ? `Missing image file: ${img}` : `Image introuvable dans le projet : ${img}`, query: img });
          }
        }
      }
    }

    body.innerHTML = '';
    if (!issues.length) {
      body.innerHTML = `<div style="padding:14px;border-radius:var(--rad-md);background:var(--ol-green-soft);color:var(--ol-green-text);font-size:13px;font-weight:600;">✓ ${isEn ? 'Everything looks good! All citations, references and images are valid.' : 'Tout est prêt pour le rendu ! Toutes les citations, références et images sont valides.'}</div>`;
      return;
    }
    const hdr = document.createElement('div');
    hdr.style.cssText = 'font-size:12.5px;color:var(--warn);font-weight:600;';
    hdr.textContent = isEn ? `${issues.length} issue(s) found — click an item to jump to the line:` : `${issues.length} problème(s) détecté(s) — cliquez sur un élément pour sauter à la ligne :`;
    body.appendChild(hdr);
    for (const it of issues) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'psearch-hit';
      btn.innerHTML = `<span class="psearch-ln">L.${it.line}</span><span class="psearch-txt">${esc(it.detail)} <span style="color:var(--text-3);">(${esc(it.file)})</span></span>`;
      btn.onclick = async () => {
        $('preflight-modal').classList.remove('open');
        if (it.file !== state.activeFile) await openFile(it.file);
        jumpWebToLine(it.line, it.query);
      };
      body.appendChild(btn);
    }
  }
  if ($('btn-preflight-check')) $('btn-preflight-check').onclick = runPreflightCheck;
  if ($('btn-preflight-close')) $('btn-preflight-close').onclick = () => $('preflight-modal').classList.remove('open');
  if ($('btn-preflight-done')) $('btn-preflight-done').onclick = () => $('preflight-modal').classList.remove('open');

  // --- Editor Overflow Menu (⋯), Split Recompile Options (Auto / Draft), Collapsible Fmt Bar, PDF Page Nav, Fullscreen & Image Hover Preview ---
  state.autoCompile = (() => { try { return localStorage.getItem('latexnc_auto_compile') === '1'; } catch (_) { return false; } })();
  state.compileDraftMode = (() => { try { return localStorage.getItem('latexnc_draft_compile') === '1'; } catch (_) { return false; } })();
  function isActiveRepoShared() {
    const repo = state.activeRepo;
    return Boolean(repo && (!repo.isOwner || (repo.collabCount || 0) > 0));
  }
  let autoCompileTimer = null;
  function scheduleAutoCompile() {
    clearTimeout(autoCompileTimer);
    if (!state.autoCompile || !state.activeRepo || isActiveRepoShared()) return;
    autoCompileTimer = setTimeout(() => {
      const btn = $('btn-quick-preview');
      if (state.autoCompile && state.activeRepo && !isActiveRepoShared() && btn && !btn.disabled) btn.click();
    }, 3000);
  }
  function syncCompileOptUi() {
    const shared = isActiveRepoShared();
    const effAuto = Boolean(state.autoCompile && !shared);
    if (shared) clearTimeout(autoCompileTimer);
    const isEn = typeof window.getUiLang === 'function' && window.getUiLang() === 'en';
    const sharedHint = isEn ? 'Disabled on shared projects' : 'Désactivée sur les projets partagés';
    if ($('chk-auto-compile')) $('chk-auto-compile').textContent = effAuto ? '✓' : '';
    if ($('opt-auto-compile')) {
      $('opt-auto-compile').style.opacity = shared ? '0.48' : '';
      $('opt-auto-compile').style.cursor = shared ? 'not-allowed' : '';
      $('opt-auto-compile').title = shared ? sharedHint : '';
    }
    if ($('chk-draft-compile')) $('chk-draft-compile').textContent = state.compileDraftMode ? '✓' : '';
    if ($('btn-autocompile-toggle')) {
      $('btn-autocompile-toggle').classList.toggle('on', effAuto);
      $('btn-autocompile-toggle').style.opacity = shared ? '0.48' : '';
      $('btn-autocompile-toggle').style.cursor = shared ? 'not-allowed' : '';
      $('btn-autocompile-toggle').title = shared ? sharedHint : '';
    }
  }
  syncCompileOptUi();

  function openAnchoredMenu(btn, menu) {
    if (!btn || !menu) return;
    const wasOpen = menu.classList.contains('open');
    closeAllStudioPopovers();
    if (wasOpen) return;
    const r = btn.getBoundingClientRect();
    menu.classList.add('open');
    const mw = menu.offsetWidth || 225;
    const left = Math.max(8, Math.min(window.innerWidth - mw - 8, r.right - mw));
    menu.style.top = `${Math.round(r.bottom + 4)}px`;
    menu.style.left = `${Math.round(left)}px`;
  }
  if ($('btn-ed-more') && $('ed-more-menu')) {
    $('btn-ed-more').onclick = (e) => { e.stopPropagation(); openAnchoredMenu($('btn-ed-more'), $('ed-more-menu')); };
    $('ed-more-menu').addEventListener('click', () => $('ed-more-menu').classList.remove('open'));
  }
  if ($('btn-ed-dl-pdf')) {
    $('btn-ed-dl-pdf').onclick = async () => {
      if ($('btn-dl-pdf') && $('btn-dl-pdf').style.display !== 'none' && state.pdfBlobUrl) {
        $('btn-dl-pdf').click();
        return;
      }
      toast('Compilation du PDF en cours…', 4000);
      state.pendingAutoDownloadPdf = true;
      await runWebRecompile(false);
      if (state.pendingAutoDownloadPdf && state.pdfBlobUrl && $('btn-dl-pdf')) {
        state.pendingAutoDownloadPdf = false;
        $('btn-dl-pdf').click();
      }
    };
  }
  if ($('btn-compile-menu') && $('compile-opts-menu')) {
    $('btn-compile-menu').onclick = (e) => { e.stopPropagation(); openAnchoredMenu($('btn-compile-menu'), $('compile-opts-menu')); };
  }
  const toggleAutoCompile = () => {
    const isEn = typeof window.getUiLang === 'function' && window.getUiLang() === 'en';
    if (isActiveRepoShared()) {
      syncCompileOptUi();
      toast(isEn ? 'Auto-compile is disabled on shared projects' : 'Recompilation auto désactivée sur les projets partagés', 3200);
      return;
    }
    state.autoCompile = !state.autoCompile;
    try { localStorage.setItem('latexnc_auto_compile', state.autoCompile ? '1' : '0'); } catch (_) {}
    syncCompileOptUi();
    toast(state.autoCompile
      ? (isEn ? '✓ Auto-compile enabled (3s)' : '✓ Recompilation auto activée (3 s)')
      : (isEn ? 'Auto-compile disabled' : 'Recompilation auto désactivée'));
  };
  const toggleDraftCompile = () => {
    state.compileDraftMode = !state.compileDraftMode;
    try { localStorage.setItem('latexnc_draft_compile', state.compileDraftMode ? '1' : '0'); } catch (_) {}
    syncCompileOptUi();
    toast(state.compileDraftMode ? '✓ Mode rapide activé (sans images)' : 'Mode normal activé (avec images)');
  };
  if ($('opt-auto-compile')) $('opt-auto-compile').onclick = () => { toggleAutoCompile(); $('compile-opts-menu').classList.remove('open'); };
  if ($('opt-draft-compile')) $('opt-draft-compile').onclick = () => { toggleDraftCompile(); $('compile-opts-menu').classList.remove('open'); };
  if ($('btn-autocompile-toggle')) $('btn-autocompile-toggle').onclick = toggleAutoCompile;

  // Compiler & Privacy Settings Modal (Automatique / Serveur privé confidentiel Render / GitHub Actions)
  const VALID_COMPILER_MODES = new Set(['auto', 'render', 'github']);
  state.compilerMode = (() => {
    try {
      const saved = String(localStorage.getItem('latexnc_compiler_mode') || 'auto').trim();
      if (saved === 'private') return 'render';
      return VALID_COMPILER_MODES.has(saved) ? saved : 'auto';
    } catch (_) { return 'auto'; }
  })();
  function syncCompilerModeUi() {
    const mode = VALID_COMPILER_MODES.has(state.compilerMode) ? state.compilerMode : 'auto';
    const isEn = typeof window.getUiLang === 'function' && window.getUiLang() === 'en';
    const shortLbl = {
      auto: 'Auto',
      render: isEn ? 'Private' : 'Privé',
      github: 'GitHub',
    }[mode];
    if ($('lbl-compiler-opt')) $('lbl-compiler-opt').textContent = shortLbl;
    const list = $('compiler-mode-list');
    if (list) {
      list.querySelectorAll('[data-compiler-mode]').forEach((btn) => {
        const active = btn.getAttribute('data-compiler-mode') === mode;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-checked', String(active));
      });
    }
  }
  function warmupPrivateCompiler() {
    if (!state.useWorkerSession) return;
    const now = Date.now();
    if (now - (state.lastCompilerWarmupAt || 0) < 8 * 60_000) return;
    state.lastCompilerWarmupAt = now;
    fetch('/api/compile/warmup', { method: 'GET', credentials: 'same-origin' }).catch(() => {});
  }
  window.lncWarmupPrivateCompiler = warmupPrivateCompiler;
  function setCompilerMode(mode) {
    if (!VALID_COMPILER_MODES.has(mode)) return;
    state.compilerMode = mode;
    try { localStorage.setItem('latexnc_compiler_mode', mode); } catch (_) {}
    syncCompilerModeUi();
    if (mode === 'render') warmupPrivateCompiler();
  }
  function openSettingsModal() {
    syncCompilerModeUi();
    if ($('settings-modal')) $('settings-modal').classList.add('open');
  }
  function closeSettingsModal() {
    if ($('settings-modal')) $('settings-modal').classList.remove('open');
  }
  syncCompilerModeUi();
  if ($('opt-compiler-settings')) {
    $('opt-compiler-settings').onclick = () => {
      if ($('compile-opts-menu')) $('compile-opts-menu').classList.remove('open');
      openSettingsModal();
    };
  }
  if ($('btn-settings-done')) $('btn-settings-done').onclick = closeSettingsModal;
  if ($('settings-modal')) {
    $('settings-modal').addEventListener('click', (e) => {
      if (e.target === $('settings-modal')) closeSettingsModal();
    });
  }
  if ($('compiler-mode-list')) {
    $('compiler-mode-list').querySelectorAll('[data-compiler-mode]').forEach((btn) => {
      btn.onclick = () => {
        const mode = btn.getAttribute('data-compiler-mode');
        setCompilerMode(mode);
      };
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && $('settings-modal') && $('settings-modal').classList.contains('open')) {
      closeSettingsModal();
    }
  });
  window.addEventListener('lnc-lang-changed', syncCompilerModeUi);
  document.addEventListener('click', (e) => {
    if ($('ed-more-menu') && !e.target.closest('#ed-more-menu') && !e.target.closest('#btn-ed-more')) $('ed-more-menu').classList.remove('open');
    if ($('compile-opts-menu') && !e.target.closest('#compile-opts-menu') && !e.target.closest('#btn-compile-menu')) $('compile-opts-menu').classList.remove('open');
  });

  // Collapsible Formatting Bar
  let hideFmtBar = (() => { try { return localStorage.getItem('latexnc_hide_fmtbar') === '1'; } catch (_) { return false; } })();
  function applyFmtBarVisibility() {
    if ($('ed-fmt-bar')) $('ed-fmt-bar').classList.toggle('hidden-bar', hideFmtBar);
    if ($('ed-code-col')) $('ed-code-col').classList.toggle('fmt-hidden', hideFmtBar);
    if ($('btn-fmtbar-toggle')) $('btn-fmtbar-toggle').classList.toggle('on', !hideFmtBar);
  }
  applyFmtBarVisibility();
  if ($('btn-fmtbar-toggle')) {
    $('btn-fmtbar-toggle').onclick = () => {
      hideFmtBar = !hideFmtBar;
      try { localStorage.setItem('latexnc_hide_fmtbar', hideFmtBar ? '1' : '0'); } catch (_) {}
      applyFmtBarVisibility();
    };
  }
  if ($('btn-ed-settings-mini')) {
    $('btn-ed-settings-mini').onclick = (e) => {
      e.stopPropagation();
      const pop = $('ed-settings-pop');
      if (!pop) return;
      const wasOpen = pop.classList.contains('open');
      closeAllStudioPopovers();
      if (wasOpen) return;
      const r = $('btn-ed-settings-mini').getBoundingClientRect();
      pop.classList.add('open');
      pop.style.top = `${Math.round(r.bottom + 6)}px`;
      pop.style.left = `${Math.max(8, Math.min(window.innerWidth - 278, Math.round(r.right - 268)))}px`;
    };
  }

  // Clickable PDF Page Indicator + Live Scroll Sync (O(log N) pure arithmetic + lazy virtualized page renderer)
  let pdfPageScrollRaf = 0;
  function updateCurrentPdfPageIndicator() {
    const wrap = $('pdf-pages-wrap');
    const inp = $('pdf-page-inp');
    const cards = state.pdfCards || [];
    if (!wrap || !inp || document.activeElement === inp || !cards.length) return;
    const { center } = getVisiblePdfRange(state.pdfZoom);
    const card = cards[center];
    if (card && card._pageNum) inp.value = String(card._pageNum);
  }
  if ($('pdf-pages-wrap')) {
    $('pdf-pages-wrap').addEventListener('scroll', () => {
      const wrap = $('pdf-pages-wrap');
      if (!wrap || wrap.classList.contains('zooming')) return;
      if (!pdfPageScrollRaf) {
        pdfPageScrollRaf = requestAnimationFrame(() => {
          pdfPageScrollRaf = 0;
          updateCurrentPdfPageIndicator();
          const cards = state.pdfCards || [];
          if (cards.length) {
            const { first, last } = getVisiblePdfRange(state.pdfZoom);
            let needsImmediate = false;
            for (let i = first; i <= last; i++) {
              if (cards[i] && cards[i]._canvas && cards[i]._canvas.width === 0) {
                needsImmediate = true;
                break;
              }
            }
            scheduleVisiblePdfRender(needsImmediate);
          }
        });
      }
    }, { passive: true });
  }
  function jumpToPdfPage(num) {
    const wrap = $('pdf-pages-wrap');
    if (!wrap) return;
    const total = state.pdfNumPages || 0;
    if (!total) return;
    const p = Math.max(1, Math.min(total, parseInt(String(num || '1'), 10) || 1));
    if ($('pdf-page-inp')) $('pdf-page-inp').value = String(p);
    const card = (state.pdfCards || [])[p - 1];
    if (card) {
      wrap.scrollTo({ top: Math.max(0, Math.round(getPdfCardTop(card, state.pdfZoom) - 18)), behavior: 'smooth' });
      scheduleVisiblePdfRender(true);
    }
  }
  if ($('pdf-page-inp')) {
    $('pdf-page-inp').onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); jumpToPdfPage($('pdf-page-inp').value); $('pdf-page-inp').blur(); }
      else if (e.key === 'Escape') { $('pdf-page-inp').blur(); updateCurrentPdfPageIndicator(); }
    };
    $('pdf-page-inp').onblur = () => jumpToPdfPage($('pdf-page-inp').value);
  }

  // PDF Fullscreen & Presentation Mode (Cross-browser: Chrome, Firefox, macOS Safari)
  (() => {
    const col = $('ed-pdf-col');
    const fsBtn = $('btn-pdf-fullscreen');
    const presBtn = $('btn-pdf-present');
    const stage = $('pdf-pres-stage');
    const canvas = $('pdf-pres-canvas');
    const dock = $('pdf-pres-dock');
    const notch = $('pdf-pres-notch');
    const hud = $('pdf-pres-hud');
    const counterEl = $('pdf-pres-counter');
    const laserBtn = $('btn-pres-laser');
    const blackBtn = $('btn-pres-black');
    const exitBtn = $('btn-pres-exit');
    const laserDot = $('pdf-pres-laser');
    if (!col) return;

    let presenting = false;
    let presEnteredFs = false;
    let presPage = 1;
    let presRenderTask = null;
    let presRenderSeq = 0;
    let cursorTimer = null;
    let wheelLock = 0;
    let touchStartX = 0;
    let touchStartY = 0;

    function isPdfFullscreen() {
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
      return fsEl === col || col.classList.contains('pdf-fullscreen');
    }

    function syncFsClass() {
      const active = isPdfFullscreen();
      col.classList.toggle('is-fs', active);
      if (!active && presenting) exitPresentation(true, false);
      else if (active && presenting) requestAnimationFrame(() => renderPresentationSlide(presPage));
    }

    function wakeCursor() {
      if (!stage) return;
      stage.classList.remove('cursor-idle');
      if (cursorTimer) clearTimeout(cursorTimer);
      cursorTimer = setTimeout(() => {
        if (presenting && stage) stage.classList.add('cursor-idle');
      }, 2400);
    }

    function updatePresControls() {
      const total = state.pdfNumPages || 0;
      if (counterEl) counterEl.textContent = `${presPage} / ${total}`;
    }

    async function renderPresentationSlide(num) {
      if (!presenting || !state.pdfDoc || !canvas || !stage) return;
      const total = state.pdfNumPages || state.pdfDoc.numPages || 0;
      if (!total) return;
      presPage = Math.max(1, Math.min(total, num));
      updatePresControls();
      const seq = ++presRenderSeq;
      if (presRenderTask && typeof presRenderTask.cancel === 'function') {
        try { presRenderTask.cancel(); } catch (_) {}
      }
      try {
        const page = await state.pdfDoc.getPage(presPage);
        if (!presenting || seq !== presRenderSeq) return;
        const baseVp = page.getViewport({ scale: 1 });
        const stageW = Math.max(320, stage.clientWidth || window.innerWidth);
        const stageH = Math.max(240, stage.clientHeight || window.innerHeight);
        const cssScale = Math.min(stageW / baseVp.width, stageH / baseVp.height);
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        const vp = page.getViewport({ scale: cssScale * dpr });
        const off = document.createElement('canvas');
        off.width = Math.max(1, Math.round(vp.width));
        off.height = Math.max(1, Math.round(vp.height));
        const offCtx = off.getContext('2d', { alpha: false });
        offCtx.fillStyle = '#ffffff';
        offCtx.fillRect(0, 0, off.width, off.height);
        const task = page.render({ canvasContext: offCtx, viewport: vp });
        presRenderTask = task;
        await task.promise;
        if (!presenting || seq !== presRenderSeq) return;
        canvas.width = off.width;
        canvas.height = off.height;
        canvas.style.width = `${Math.round(baseVp.width * cssScale)}px`;
        canvas.style.height = `${Math.round(baseVp.height * cssScale)}px`;
        const ctx = canvas.getContext('2d', { alpha: false });
        ctx.drawImage(off, 0, 0);
      } catch (err) {
        if (err && err.name === 'RenderingCancelledException') return;
      }
    }

    async function startPresentation() {
      if (!state.pdfDoc || !state.pdfNumPages) {
        toast('Compilez d’abord le PDF pour lancer le mode présentation.');
        return;
      }
      const cur = parseInt(($('pdf-page-inp') && $('pdf-page-inp').value) || '1', 10) || 1;
      const wasFs = isPdfFullscreen();
      presEnteredFs = !wasFs;
      if (!wasFs) {
        let enteredNative = false;
        if (col.requestFullscreen) {
          try { await col.requestFullscreen(); enteredNative = true; } catch (_) {}
        } else if (col.webkitRequestFullscreen) {
          try { col.webkitRequestFullscreen(); enteredNative = true; } catch (_) {}
        }
        if (!enteredNative) col.classList.add('pdf-fullscreen');
        syncFsClass();
      }
      presenting = true;
      col.classList.add('pdf-presenting');
      if (stage) {
        stage.classList.remove('blank-black', 'laser-on', 'laser-vis', 'cursor-idle', 'dock-hover');
      }
      if (dock) dock.classList.remove('dock-open');
      if (laserBtn) laserBtn.classList.remove('active');
      if (blackBtn) blackBtn.classList.remove('active');
      wakeCursor();
      requestAnimationFrame(() => renderPresentationSlide(cur));
    }

    async function exitPresentation(syncPage = true, closeFs = true) {
      if (!presenting) return;
      presenting = false;
      const shouldCloseFs = closeFs && presEnteredFs;
      presEnteredFs = false;
      if (cursorTimer) { clearTimeout(cursorTimer); cursorTimer = null; }
      if (presRenderTask && typeof presRenderTask.cancel === 'function') {
        try { presRenderTask.cancel(); } catch (_) {}
      }
      col.classList.remove('pdf-presenting');
      if (stage) stage.classList.remove('blank-black', 'laser-on', 'laser-vis', 'cursor-idle', 'dock-hover');
      if (dock) dock.classList.remove('dock-open');
      if (laserBtn) laserBtn.classList.remove('active');
      if (blackBtn) blackBtn.classList.remove('active');
      if (shouldCloseFs) {
        const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
        if (fsEl === col) {
          try {
            if (document.exitFullscreen) await document.exitFullscreen();
            else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
          } catch (_) {}
        }
        col.classList.remove('pdf-fullscreen');
        syncFsClass();
      }
      if (syncPage && presPage >= 1) jumpToPdfPage(presPage);
    }

    function toggleLaser() {
      if (!stage || !laserBtn) return;
      const on = stage.classList.toggle('laser-on');
      laserBtn.classList.toggle('active', on);
      if (!on) stage.classList.remove('laser-vis');
    }

    function toggleBlankBlack() {
      if (!stage || !blackBtn) return;
      const on = stage.classList.toggle('blank-black');
      blackBtn.classList.toggle('active', on);
    }

    if (fsBtn) {
      fsBtn.onclick = async () => {
        const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
        if (fsEl === col) {
          exitPresentation(true);
          try {
            if (document.exitFullscreen) await document.exitFullscreen();
            else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
          } catch (_) {}
          col.classList.remove('pdf-fullscreen');
          syncFsClass();
          return;
        }
        if (col.classList.contains('pdf-fullscreen')) {
          exitPresentation(true);
          col.classList.remove('pdf-fullscreen');
          syncFsClass();
          return;
        }
        if (col.requestFullscreen) {
          try { await col.requestFullscreen(); syncFsClass(); return; } catch (_) {}
        } else if (col.webkitRequestFullscreen) {
          try { col.webkitRequestFullscreen(); syncFsClass(); return; } catch (_) {}
        }
        col.classList.add('pdf-fullscreen');
        syncFsClass();
      };
    }

    document.addEventListener('fullscreenchange', syncFsClass);
    document.addEventListener('webkitfullscreenchange', syncFsClass);

    if (presBtn) presBtn.onclick = () => startPresentation();
    if (laserBtn) laserBtn.onclick = (e) => { e.stopPropagation(); toggleLaser(); };
    if (blackBtn) blackBtn.onclick = (e) => { e.stopPropagation(); toggleBlankBlack(); };
    if (exitBtn) exitBtn.onclick = (e) => { e.stopPropagation(); exitPresentation(true, true); };

    if (dock) {
      dock.addEventListener('mouseenter', () => {
        if (stage) stage.classList.add('dock-hover');
      });
      dock.addEventListener('mouseleave', () => {
        if (stage) stage.classList.remove('dock-hover');
      });
    }
    if (notch && dock) {
      notch.addEventListener('click', (e) => {
        e.stopPropagation();
        dock.classList.toggle('dock-open');
      });
    }

    if (stage) {
      stage.addEventListener('mousemove', (e) => {
        if (!presenting) return;
        wakeCursor();
        if (stage.classList.contains('laser-on') && laserDot) {
          laserDot.style.left = `${e.clientX}px`;
          laserDot.style.top = `${e.clientY}px`;
          stage.classList.add('laser-vis');
        }
      });
      stage.addEventListener('mouseleave', () => {
        if (stage) stage.classList.remove('laser-vis', 'dock-hover');
      });
      // PowerPoint-style: left-click anywhere advances to next slide, right-click goes back
      stage.addEventListener('click', (e) => {
        if (!presenting) return;
        if (dock && dock.contains(e.target)) return;
        if (dock && dock.classList.contains('dock-open')) {
          dock.classList.remove('dock-open');
          return;
        }
        if (stage.classList.contains('blank-black')) {
          toggleBlankBlack();
          return;
        }
        renderPresentationSlide(presPage + 1);
      });
      stage.addEventListener('contextmenu', (e) => {
        if (!presenting) return;
        e.preventDefault();
        if (dock && dock.contains(e.target)) return;
        if (stage.classList.contains('blank-black')) {
          toggleBlankBlack();
          return;
        }
        renderPresentationSlide(presPage - 1);
      });
      stage.addEventListener('wheel', (e) => {
        if (!presenting) return;
        e.preventDefault();
        const now = Date.now();
        if (now - wheelLock < 220) return;
        if (Math.abs(e.deltaY) < 12 && Math.abs(e.deltaX) < 12) return;
        wheelLock = now;
        const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        renderPresentationSlide(delta > 0 ? presPage + 1 : presPage - 1);
      }, { passive: false });
      stage.addEventListener('touchstart', (e) => {
        if (!presenting || !e.touches || !e.touches[0]) return;
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
      }, { passive: true });
      stage.addEventListener('touchend', (e) => {
        if (!presenting || !e.changedTouches || !e.changedTouches[0]) return;
        if (dock && dock.contains(e.target)) return;
        const dx = e.changedTouches[0].clientX - touchStartX;
        const dy = e.changedTouches[0].clientY - touchStartY;
        if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          renderPresentationSlide(dx < 0 ? presPage + 1 : presPage - 1);
        }
      }, { passive: true });
    }

    let resizeTimer = null;
    window.addEventListener('resize', () => {
      if (!presenting) return;
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => renderPresentationSlide(presPage), 90);
    });

    document.addEventListener('keydown', (e) => {
      if (presenting) {
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          if (stage && stage.classList.contains('blank-black')) toggleBlankBlack();
          else renderPresentationSlide(presPage + 1);
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === 'Backspace') {
          e.preventDefault();
          if (stage && stage.classList.contains('blank-black')) toggleBlankBlack();
          else renderPresentationSlide(presPage - 1);
        } else if (e.key === 'Home') {
          e.preventDefault();
          renderPresentationSlide(1);
        } else if (e.key === 'End') {
          e.preventDefault();
          renderPresentationSlide(state.pdfNumPages || 1);
        } else if (e.key === 'l' || e.key === 'L') {
          e.preventDefault();
          toggleLaser();
        } else if (e.key === 'b' || e.key === 'B' || e.key === '.') {
          e.preventDefault();
          toggleBlankBlack();
        } else if (e.key === 'p' || e.key === 'P') {
          e.preventDefault();
          exitPresentation(true);
        } else if (e.key === 'Escape') {
          exitPresentation(true);
        }
        return;
      }
      if (e.key === 'Escape' && col.classList.contains('pdf-fullscreen')) {
        col.classList.remove('pdf-fullscreen');
        syncFsClass();
      }
    });
  })();

  // --- Overleaf-style editing assists: auto-close pairs, \begin{x} -> \end{x}, skip-over, pair delete ---
  (() => {
    const ed = $('code-editor');
    const btn = $('btn-autoclose-toggle');
    let on = true;
    try { on = localStorage.getItem('latexnc_autoclose') !== '0'; } catch (_) {}
    const paint = () => { btn.classList.toggle('on', on); btn.title = on ? 'Fermeture auto des paires : activée' : 'Fermeture auto des paires : désactivée'; };
    paint();
    btn.onclick = () => { on = !on; try { localStorage.setItem('latexnc_autoclose', on ? '1' : '0'); } catch (_) {} paint(); };
    const pairs = { '{': '}', '[': ']', '(': ')', '$': '$' };
    const edit = (s, e, text, caret) => {
      const sh = $('code-shell');
      preInputScrollTop = sh ? sh.scrollTop : null;
      ed.focus({ preventScroll: true });
      ed.setRangeText(text, s, e, 'end');
      ed.setSelectionRange(caret, caret);
      ed.dispatchEvent(new Event('input', { bubbles: true }));
    };
    ed.addEventListener('keydown', (ev) => {
      if (!on || ed.readOnly || ev.ctrlKey || ev.metaKey || ev.altKey || ev.isComposing) return;
      const v = ed.value, s = ed.selectionStart, e = ed.selectionEnd;
      const k = ev.key;
      if (pairs[k]) {
        if (k === '$' && v[s - 1] === '\\') return;
        if (s === e && v[s] === pairs[k] && (k === '$' || false)) { ev.preventDefault(); ed.setSelectionRange(s + 1, s + 1); return; }
        ev.preventDefault();
        const sel = v.slice(s, e);
        if (k === '$' && s === e && v[s - 1] === '$' && v[s] === '$') { edit(s, e, '$', s + 1); return; }
        ed.focus();
        ed.setRangeText(k + sel + pairs[k], s, e, 'end');
        ed.setSelectionRange(s + 1, s + 1 + sel.length);
        ed.dispatchEvent(new Event('input', { bubbles: true }));
      } else if ((k === '}' || k === ']' || k === ')') && s === e && v[s] === k) {
        ev.preventDefault(); ed.setSelectionRange(s + 1, s + 1);
      } else if (k === 'Backspace' && s === e && s > 0 && pairs[v[s - 1]] === v[s] && v[s - 1] !== '$') {
        ev.preventDefault();
        ed.setSelectionRange(s - 1, s + 1);
        edit(s - 1, s + 1, '', s - 1);
      } else if (k === 'Enter' && s === e) {
        const lineStart = v.lastIndexOf('\n', s - 1) + 1;
        const before = v.slice(lineStart, s);
        const m = before.match(/^(\s*)\\begin\{([^}]+)\}$/);
        if (m && !new RegExp('\\\\end\\{' + m[2].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\}').test(v.slice(s))) {
          ev.preventDefault();
          const ind = m[1];
          const ins = `\n${ind}  \n${ind}\\end{${m[2]}}`;
          edit(s, e, ins, s + 1 + ind.length + 2);
        } else if (v[s - 1] === '{' && v[s] === '}') {
          ev.preventDefault();
          const ind = (before.match(/^\s*/) || [''])[0];
          edit(s, e, `\n${ind}  \n${ind}`, s + 1 + ind.length + 2);
        }
      }
    });
    // typing "\begin{env}" closing brace → auto \end
  })();

