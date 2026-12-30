  // --- Overleaf-style WYSIWYG Visual Editor (Recursive containers, Images + PDF figures, Full MathJax SVG, Title/ToC/Beamer/Theorems) ---
  (() => {
    const visShell = $('visual-editor');
    const visDoc = $('visual-doc');
    const codeShell = $('code-shell');
    const btnCode = $('btn-mode-code');
    const btnVis = $('btn-mode-visual');
    const ed = $('code-editor');
    const pop = $('vis-inline-pop');
    const popTitle = $('vis-pop-title');
    const popPrev = $('vis-pop-prev');
    const popInp = $('vis-pop-input');
    const popOk = $('btn-vis-pop-ok');
    const popCancel = $('btn-vis-pop-cancel');
    const popClose = $('btn-vis-pop-close');
    if (!visShell || !visDoc || !codeShell || !btnCode || !btnVis || !ed) return;

    let viewMode = 'code'; // 'code' | 'visual'
    let curBlocks = [];
    let allFlatBlocks = [];
    let activeBlockRef = null;
    let visualDirtyLock = false;
    let popCommitFn = null;
    let popIsMath = false;
    let popPrevTimer = null;
    let docMeta = { title: '', author: '', date: '', graphicsPaths: [] };

    const isEn = () => typeof window.getUiLang === 'function' && window.getUiLang() === 'en';
    const T = (fr, en) => (isEn() ? en : fr);
    const isTexFile = (p) => /\.(tex|ltx)$/i.test(String(p || ''));
    const canWrite = () => Boolean(state.activeRepo && state.activeRepo.canWrite);

    function closeInlinePop() {
      if (pop) pop.classList.remove('open');
      popCommitFn = null;
    }
    if (popCancel) popCancel.onclick = closeInlinePop;
    if (popClose) popClose.onclick = closeInlinePop;
    document.addEventListener('click', (e) => {
      if (pop && pop.classList.contains('open') && !e.target.closest('#vis-inline-pop') && !e.target.closest('.vis-inline-math') && !e.target.closest('.vis-inline-disp-math') && !e.target.closest('.vis-chip') && !e.target.closest('.vis-inline-img')) {
        closeInlinePop();
      }
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeInlinePop(); });

    async function renderPopMathPreview() {
      if (!popIsMath || !popPrev || !popInp) return;
      const val = popInp.value.trim();
      if (!val) { popPrev.innerHTML = ''; return; }
      try {
        if (typeof window.lncRenderMathSvg === 'function') {
          popPrev.innerHTML = await window.lncRenderMathSvg(val, false);
        }
      } catch (_) { popPrev.textContent = val; }
    }
    if (popInp) {
      popInp.oninput = () => {
        if (!popIsMath) return;
        clearTimeout(popPrevTimer);
        popPrevTimer = setTimeout(renderPopMathPreview, 120);
      };
      popInp.onkeydown = (e) => {
        if (e.key === 'Enter') { e.preventDefault(); if (popCommitFn) popCommitFn(popInp.value); closeInlinePop(); }
        else if (e.key === 'Escape') { e.preventDefault(); closeInlinePop(); }
      };
    }
    if (popOk) popOk.onclick = () => { if (popCommitFn && popInp) popCommitFn(popInp.value); closeInlinePop(); };

    function openInlinePop(anchorEl, { title, value, isMath = false, onApply }) {
      if (!pop || !popInp) return;
      popIsMath = isMath;
      popCommitFn = onApply;
      if (popTitle) popTitle.textContent = title || 'LaTeX';
      popInp.value = value || '';
      if (popPrev) {
        popPrev.style.display = isMath ? 'flex' : 'none';
        popPrev.innerHTML = '';
      }
      const r = anchorEl.getBoundingClientRect();
      pop.classList.add('open');
      const pw = pop.offsetWidth || 320;
      const ph = pop.offsetHeight || 130;
      const left = Math.max(10, Math.min(window.innerWidth - pw - 10, r.left));
      const top = r.bottom + ph + 10 < window.innerHeight ? r.bottom + 6 : Math.max(10, r.top - ph - 6);
      pop.style.left = `${Math.round(left)}px`;
      pop.style.top = `${Math.round(top)}px`;
      if (isMath) renderPopMathPreview();
      setTimeout(() => { popInp.focus(); popInp.select(); }, 20);
    }

    function readBraceArg(str, openIdx) {
      if (str[openIdx] !== '{') return null;
      let depth = 0;
      for (let k = openIdx; k < str.length; k++) {
        if (str[k] === '\\') { k++; continue; }
        if (str[k] === '{') depth++;
        else if (str[k] === '}') {
          depth--;
          if (depth === 0) return { content: str.slice(openIdx + 1, k), end: k + 1 };
        }
      }
      return null;
    }

    function readBracketArg(str, openIdx) {
      if (str[openIdx] !== '[') return null;
      let depth = 0;
      for (let k = openIdx; k < str.length; k++) {
        if (str[k] === '\\') { k++; continue; }
        if (str[k] === '[') depth++;
        else if (str[k] === ']') {
          depth--;
          if (depth === 0) return { content: str.slice(openIdx + 1, k), end: k + 1 };
        }
      }
      return null;
    }

    function extractPreambleMeta(fullTex) {
      const meta = { title: '', author: '', date: '', graphicsPaths: [] };
      const clean = String(fullTex || '').replace(/(^|[^\\])%[^\n]*/g, '$1');
      const readCmd = (name) => {
        const re = new RegExp(`\\\\${name}\\s*(?:\\[[^\\]]*\\])?\\s*\\{`);
        const m = re.exec(clean);
        if (!m) return '';
        const grp = readBraceArg(clean, m.index + m[0].length - 1);
        return grp ? grp.content.replace(/\\\\/g, ' · ').replace(/\s+/g, ' ').trim() : '';
      };
      meta.title = readCmd('title');
      meta.author = readCmd('author');
      meta.date = readCmd('date');
      const gpRe = /\\graphicspath\s*\{/g;
      let gm;
      while ((gm = gpRe.exec(clean)) !== null) {
        const outer = readBraceArg(clean, gm.index + gm[0].length - 1);
        if (outer) {
          let p = 0;
          while (p < outer.content.length) {
            if (outer.content[p] === '{') {
              const sub = readBraceArg(outer.content, p);
              if (sub) {
                const dir = sub.content.trim().replace(/^\.\//, '').replace(/\/+$/, '');
                if (dir) meta.graphicsPaths.push(dir);
                p = sub.end;
                continue;
              }
            }
            p++;
          }
        }
      }
      return meta;
    }

    // Environments that must stay raw (TikZ diagrams, algorithms, raw verbatim-like blocks)
    const RAW_ONLY_ENVS = new Set([
      'tikzpicture', 'pgfpicture', 'pspicture', 'circuitikz', 'forest', 'chemfig',
      'algorithm', 'algorithmic', 'filecontents', 'filecontents*', 'comment',
      'lrbox', 'picture', 'axis', 'semilogyaxis', 'semilogxaxis', 'loglogaxis', 'thebibliography',
    ]);
    // Alignment / layout wrappers rendered without a titled callout header
    const ALIGN_ENVS = new Set([
      'center', 'flushleft', 'flushright', 'minipage', 'column', 'subfigure', 'titlepage', 'adjustbox',
    ]);
    const CODE_ENVS = new Set(['verbatim', 'verbatim*', 'lstlisting', 'minted', 'Verbatim', 'alltt']);
    const ENV_ACCENTS = {
      alertblock: '#EF4444', warnbox: '#EF4444', attention: '#EF4444', important: '#EF4444',
      exampleblock: '#10B981', example: '#10B981', tipbox: '#10B981', astuce: '#10B981',
      block: '#3B82F6', tcolorbox: '#3B82F6', eqbox: '#3B82F6', eqsteps: '#3B82F6', mathbox: '#3B82F6',
      theorem: '#3B82F6', thmbox: '#3B82F6', lemma: '#6366F1', proposition: '#3B82F6', corollary: '#8B5CF6',
      definition: '#0EA5E9', defbox: '#0EA5E9', infobox: '#0EA5E9',
      remark: '#F59E0B', remarque: '#F59E0B', rembox: '#F59E0B', note: '#F59E0B',
      questionoral: '#8B5CF6', oralbox: '#8B5CF6',
      proof: '#64748B', abstract: '#098842', quote: '#64748B', quotation: '#64748B',
    };

    // Lossless recursive line-range parser: every block (including nested inside frames/theorems/columns) tracks exact [startLine, endLine]
    function parseLinesRange(lines, startIdx, endIdx, depth = 0) {
      const blocks = [];
      let i = startIdx;
      const MATH_ENV_RE = /^\\begin\{(equation|align|alignat|flalign|gather|multline|eqnarray|displaymath|split|cases)\*?\}/;
      const HEAD_RE = /^(\s*)\\(part|chapter|section|subsection|subsubsection|paragraph|frametitle|framesubtitle|title)(\*?)(\[[^\]]*\])?\{/;
      const SINGLE_IMG_RE = /^\\(?:includegraphics\*?|insererImage|includesvg|includeinkscape|overpic|sceau|logo)\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/;

      const findEnvEnd = (fromIdx, envName) => {
        const escEnv = envName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const openRe = new RegExp(`\\\\begin\\{${escEnv}\\}`);
        const closeRe = new RegExp(`\\\\end\\{${escEnv}\\}`);
        let nest = 0;
        for (let k = fromIdx; k <= endIdx; k++) {
          const line = lines[k];
          const noCmt = line.replace(/(^|[^\\])%.*$/, '$1');
          const opens = (noCmt.match(new RegExp(openRe.source, 'g')) || []).length;
          const closes = (noCmt.match(new RegExp(closeRe.source, 'g')) || []).length;
          nest += opens - closes;
          if (nest <= 0) return k;
        }
        return endIdx;
      };

      while (i <= endIdx) {
        const rawLine = lines[i];
        const tr = rawLine.trim();
        if (!tr) { i++; continue; }

        if (tr.startsWith('%')) {
          const start = i;
          while (i + 1 <= endIdx && lines[i + 1].trim().startsWith('%')) i++;
          const b = { kind: 'comment', startLine: start, endLine: i, raw: lines.slice(start, i + 1).join('\n') };
          blocks.push(b); allFlatBlocks.push(b);
          i++; continue;
        }

        if (/^\\end\{document\}/.test(tr)) {
          i++; continue;
        }

        if (/^\\maketitle\b/.test(tr)) {
          const b = { kind: 'maketitle', startLine: i, endLine: i, raw: rawLine };
          blocks.push(b); allFlatBlocks.push(b);
          i++; continue;
        }
        if (/^\\(?:tableofcontents|listoffigures|listoftables)\b/.test(tr)) {
          const cmd = tr.match(/^\\([a-zA-Z]+)/)[1];
          const b = { kind: 'toc', cmd, startLine: i, endLine: i, raw: rawLine };
          blocks.push(b); allFlatBlocks.push(b);
          i++; continue;
        }
        if (/^\\(?:newpage|clearpage|cleardoublepage|pagebreak|hrule)\b/.test(tr)) {
          const b = { kind: 'pagebreak', startLine: i, endLine: i, raw: rawLine };
          blocks.push(b); allFlatBlocks.push(b);
          i++; continue;
        }
        const incFileM = tr.match(/^\\(input|include)\{([^}]+)\}/);
        if (incFileM) {
          const b = { kind: 'include_file', cmd: incFileM[1], target: incFileM[2].trim(), startLine: i, endLine: i, raw: rawLine };
          blocks.push(b); allFlatBlocks.push(b);
          i++; continue;
        }

        const simg = tr.match(SINGLE_IMG_RE);
        if (simg) {
          const b = { kind: 'standalone_img', path: simg[1].trim(), startLine: i, endLine: i, raw: rawLine };
          blocks.push(b); allFlatBlocks.push(b);
          i++; continue;
        }

        if (tr.startsWith('\\[') || tr.startsWith('$$')) {
          const isBr = tr.startsWith('\\[');
          const start = i;
          let end = i;
          const singleLineClose = isBr ? (tr.indexOf('\\]', 2) >= 0) : (tr.indexOf('$$', 2) >= 0);
          if (!singleLineClose) {
            for (let k = i + 1; k <= endIdx; k++) {
              if (isBr ? lines[k].includes('\\]') : lines[k].includes('$$')) { end = k; break; }
              end = k;
            }
          }
          const raw = lines.slice(start, end + 1).join('\n');
          const inner = isBr
            ? raw.replace(/^\s*\\\[/, '').replace(/\\\]\s*$/, '').trim()
            : raw.replace(/^\s*\$\$/, '').replace(/\$\$\s*$/, '').trim();
          const b = { kind: 'math_block', env: isBr ? '\\[...\\]' : '$$...$$', startLine: start, endLine: end, raw, math: inner };
          blocks.push(b); allFlatBlocks.push(b);
          i = end + 1; continue;
        }

        const mm = tr.match(MATH_ENV_RE);
        if (mm) {
          const fullEnv = tr.match(/^\\begin\{([^}]+)\}/)[1];
          const start = i;
          const end = findEnvEnd(i, fullEnv);
          const raw = lines.slice(start, end + 1).join('\n');
          const escE = fullEnv.replace('*', '\\*');
          const inner = raw.replace(new RegExp(`^\\s*\\\\begin\\{${escE}\\}`), '')
            .replace(new RegExp(`\\\\end\\{${escE}\\}\\s*$`), '').trim();
          const wrapEnv = /^(align|gather|multline|eqnarray|flalign|alignat|split|cases)/.test(fullEnv);
          const b = { kind: 'math_block', env: fullEnv, startLine: start, endLine: end, raw, math: wrapEnv ? `\\begin{${fullEnv}}\n${inner}\n\\end{${fullEnv}}` : inner };
          blocks.push(b); allFlatBlocks.push(b);
          i = end + 1; continue;
        }

        const lm = tr.match(/^\\begin\{(itemize|enumerate|description)\}/);
        if (lm) {
          const env = lm[1];
          const start = i;
          const end = findEnvEnd(i, env);
          const raw = lines.slice(start, end + 1).join('\n');
          const b = { kind: 'list', env, startLine: start, endLine: end, raw };
          blocks.push(b); allFlatBlocks.push(b);
          i = end + 1; continue;
        }

        const fm = tr.match(/^\\begin\{(figure\*?|wrapfigure)\}/);
        if (fm) {
          const env = fm[1];
          const start = i;
          const end = findEnvEnd(i, env);
          const raw = lines.slice(start, end + 1).join('\n');
          const b = { kind: 'figure', env, startLine: start, endLine: end, raw };
          blocks.push(b); allFlatBlocks.push(b);
          i = end + 1; continue;
        }

        const tm = tr.match(/^\\begin\{(table\*?|tabular\*?|tabularx|longtable)\}/);
        if (tm) {
          const env = tm[1];
          const start = i;
          const end = findEnvEnd(i, env);
          const raw = lines.slice(start, end + 1).join('\n');
          const b = { kind: 'table', env, startLine: start, endLine: end, raw };
          blocks.push(b); allFlatBlocks.push(b);
          i = end + 1; continue;
        }

        const om = tr.match(/^\\begin\{([^}]+)\}/);
        if (om) {
          const env = om[1];
          const start = i;
          const end = findEnvEnd(i, env);
          const raw = lines.slice(start, end + 1).join('\n');
          if (CODE_ENVS.has(env)) {
            const b = { kind: 'code_block', env, startLine: start, endLine: end, raw };
            blocks.push(b); allFlatBlocks.push(b);
            i = end + 1; continue;
          }
          if (!RAW_ONLY_ENVS.has(env) && depth < 6) {
            // Parse optional [opt] and {title} directly from raw (supports multi-line titles)
            let headerTitle = '';
            const beginPos = raw.indexOf(om[0]);
            let pos = beginPos >= 0 ? beginPos + om[0].length : om[0].length;
            const skipSpaces = () => { while (pos < raw.length && (raw[pos] === ' ' || raw[pos] === '\t')) pos++; };
            skipSpaces();
            if (raw[pos] === '[') {
              const opt = readBracketArg(raw, pos);
              if (opt) {
                if (!ALIGN_ENVS.has(env) && !/^(?:fragile|plain|t|b|c|shrink|allowframebreaks|htbp|[0-9.]+\s*\\)/.test(opt.content.trim())) {
                  headerTitle = opt.content.trim();
                }
                pos = opt.end;
              }
            }
            skipSpaces();
            if (raw[pos] === '{') {
              const arg = readBraceArg(raw, pos);
              if (arg) {
                if (!ALIGN_ENVS.has(env) && !/^[0-9.]+\s*\\(?:textwidth|linewidth|columnwidth|paperwidth|cm|mm|pt)/.test(arg.content.trim())) {
                  headerTitle = arg.content.trim();
                }
                pos = arg.end;
              }
            }
            const openEnd = pos;
            const closeStart = raw.lastIndexOf(`\\end{${env}}`);
            const innerStr = closeStart >= openEnd ? raw.slice(openEnd, closeStart) : '';
            const firstNl = innerStr.indexOf('\n');
            const hasTextOnOpenLine = firstNl < 0 ? innerStr.trim().length > 0 : innerStr.slice(0, firstNl).trim().length > 0;
            const lastNlBeforeClose = closeStart > openEnd ? raw.lastIndexOf('\n', closeStart - 1) : -1;
            const hasTextOnCloseLine = closeStart > openEnd && (lastNlBeforeClose < openEnd
              ? innerStr.trim().length > 0
              : raw.slice(lastNlBeforeClose + 1, closeStart).trim().length > 0);
            const b = {
              kind: 'container',
              env,
              title: headerTitle,
              startLine: start,
              endLine: end,
              raw,
              children: [],
            };
            allFlatBlocks.push(b);
            if (!hasTextOnOpenLine && !hasTextOnCloseLine && closeStart > openEnd) {
              const openLineSpan = raw.slice(0, openEnd).split('\n').length;
              const bodyStartLine = start + openLineSpan;
              if (bodyStartLine <= end - 1) {
                b.children = parseLinesRange(lines, bodyStartLine, end - 1, depth + 1);
              }
            } else {
              b.inlineBody = innerStr;
              b.openPrefix = raw.slice(0, openEnd);
              b.closeSuffix = closeStart >= openEnd ? raw.slice(closeStart) : '';
            }
            blocks.push(b);
            i = end + 1; continue;
          }
          const b = { kind: 'raw', startLine: start, endLine: end, raw, label: env };
          blocks.push(b); allFlatBlocks.push(b);
          i = end + 1; continue;
        }

        const hm = rawLine.match(HEAD_RE);
        if (hm) {
          const openBrace = hm[0].length - 1;
          const grp = readBraceArg(rawLine, openBrace);
          if (grp && rawLine.slice(grp.end).trim() === '') {
            const b = {
              kind: 'heading', startLine: i, endLine: i, raw: rawLine,
              indent: hm[1] || '', cmd: hm[2], star: hm[3] || '', opt: hm[4] || '', text: grp.content,
            };
            blocks.push(b); allFlatBlocks.push(b);
            i++; continue;
          }
        }

        if (/^\\(?:centering|noindent|raggedright|raggedleft|smallskip|medskip|bigskip|pause|tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge)$/.test(tr)) {
          i++; continue;
        }
        if (/^\\(?:vspace|hspace|setlength|renewcommand|newcommand|bibliography|bibliographystyle|printbibliography|hline|toprule|midrule|bottomrule|label|column|onslide|only|uncover|setbeamertemplate|usebackgroundtemplate)\b/.test(tr)) {
          const b = { kind: 'raw', startLine: i, endLine: i, raw: rawLine };
          blocks.push(b); allFlatBlocks.push(b);
          i++; continue;
        }

        const start = i;
        while (i + 1 <= endIdx) {
          const nt = lines[i + 1].trim();
          if (!nt || nt.startsWith('%') || nt.startsWith('\\[') || nt.startsWith('$$')
            || /^\\(?:begin|end)\{/.test(nt) || HEAD_RE.test(lines[i + 1]) || SINGLE_IMG_RE.test(nt)
            || /^\\(?:maketitle|tableofcontents|listoffigures|listoftables|newpage|clearpage|pagebreak|vspace|setlength|bibliography|input|include)\b/.test(nt)) {
            break;
          }
          i++;
        }
        const b = { kind: 'paragraph', startLine: start, endLine: i, raw: lines.slice(start, i + 1).join('\n') };
        blocks.push(b); allFlatBlocks.push(b);
        i++;
      }
      return blocks;
    }

    function parseLatexToVisualBlocks(tex) {
      allFlatBlocks = [];
      const lines = String(tex || '').replace(/\r\n/g, '\n').split('\n');
      docMeta = extractPreambleMeta(tex);
      // Merge \graphicspath from main.tex when viewing an included sub-file
      if (state.fileCache && state.activeFile && state.activeFile !== 'main.tex') {
        const mainCached = state.fileCache.get('main.tex');
        if (mainCached && mainCached.text) {
          const mainMeta = extractPreambleMeta(mainCached.text);
          if (mainMeta.graphicsPaths && mainMeta.graphicsPaths.length) {
            docMeta.graphicsPaths = Array.from(new Set([...(docMeta.graphicsPaths || []), ...mainMeta.graphicsPaths]));
          }
        }
      }
      const blocks = [];
      let startAt = 0;
      const docBeginIdx = lines.findIndex((l) => /\\begin\{document\}/.test(l));
      if (docBeginIdx >= 0) {
        const pre = { kind: 'preamble', startLine: 0, endLine: docBeginIdx, raw: lines.slice(0, docBeginIdx + 1).join('\n') };
        blocks.push(pre); allFlatBlocks.push(pre);
        startAt = docBeginIdx + 1;
      }
      const bodyBlocks = parseLinesRange(lines, startAt, lines.length - 1, 0);
      return blocks.concat(bodyBlocks);
    }

    function commitVisualBlock(block, newRaw) {
      if (!block || !canWrite()) return;
      const cleanRaw = String(newRaw || '').replace(/\r\n/g, '\n');
      if (cleanRaw === block.raw) return;
      const lines = ed.value.replace(/\r\n/g, '\n').split('\n');
      const oldStart = block.startLine;
      const oldEnd = block.endLine;
      const oldCount = oldEnd - oldStart + 1;
      const newLines = cleanRaw.split('\n');
      const delta = newLines.length - oldCount;
      lines.splice(oldStart, oldCount, ...newLines);
      block.raw = cleanRaw;
      block.endLine = oldStart + newLines.length - 1;
      if (delta !== 0) {
        for (const b of allFlatBlocks) {
          if (b === block) continue;
          if (b.startLine > oldEnd) {
            b.startLine += delta;
            b.endLine += delta;
          } else if (b.startLine <= oldStart && b.endLine >= oldEnd) {
            b.endLine += delta;
          }
        }
      }
      visualDirtyLock = true;
      ed.value = lines.join('\n');
      ed.dispatchEvent(new Event('input', { bubbles: true }));
      visualDirtyLock = false;
    }

    // Universal Image + PDF figure resolver (supports PNG, JPG, JPEG, WEBP, GIF, SVG, BMP, AVIF, ICO & PDF via PDF.js, \graphicspath, relative dir & extensionless paths)
    const IMG_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp|avif|ico)$/i;
    const PDF_EXT_RE = /\.pdf$/i;
    const IMG_MIME_MAP = {
      png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
      webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif', ico: 'image/x-icon',
    };
    const COMMON_MEDIA_DIRS = ['Pictures', 'pictures', 'figures', 'Figures', 'images', 'Images', 'img', 'assets'];
    const mediaInFlight = new Map();
    const MEDIA_MAX_CONCURRENCY = 4;
    let mediaActiveCount = 0;
    const mediaQueue = [];
    let pdfThumbChain = Promise.resolve();

    function enqueueMediaJob(fn) {
      return new Promise((resolve, reject) => {
        const run = () => {
          mediaActiveCount++;
          Promise.resolve()
            .then(fn)
            .then(resolve, reject)
            .finally(() => {
              mediaActiveCount = Math.max(0, mediaActiveCount - 1);
              if (mediaQueue.length) {
                const next = mediaQueue.shift();
                next();
              }
            });
        };
        if (mediaActiveCount < MEDIA_MAX_CONCURRENCY) run();
        else mediaQueue.push(run);
      });
    }

    function enqueuePdfThumb(fn) {
      const next = pdfThumbChain.then(fn, fn);
      pdfThumbChain = next.then(() => {}, () => {});
      return next;
    }

    async function resolveProjectMedia(imgPath) {
      if (!imgPath || !state.files || !state.activeRepo) return null;
      let clean = String(imgPath).trim();
      const detok = clean.match(/^\\detokenize\{([\s\S]+)\}$/);
      if (detok) clean = detok[1].trim();
      clean = clean.replace(/^["']|["']$/g, '').replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '');
      if (!clean) return null;
      const curDir = state.activeFile && state.activeFile.includes('/') ? state.activeFile.slice(0, state.activeFile.lastIndexOf('/')) : '';
      const candidates = [clean];
      if (curDir) candidates.push(`${curDir}/${clean}`);
      for (const gp of (docMeta.graphicsPaths || [])) candidates.push(`${gp}/${clean}`);
      if (!clean.includes('/')) {
        for (const d of COMMON_MEDIA_DIRS) candidates.push(`${d}/${clean}`);
      }
      const candLower = Array.from(new Set(candidates.map((c) => c.toLowerCase())));
      const baseLower = clean.split('/').pop().toLowerCase();
      const hasExplicitExt = IMG_EXT_RE.test(baseLower) || PDF_EXT_RE.test(baseLower);
      const baseNoExt = hasExplicitExt ? baseLower.replace(/\.[^.]+$/, '') : baseLower;

      const mediaFiles = state.files.filter((f) => f.isImage || IMG_EXT_RE.test(f.path) || PDF_EXT_RE.test(f.path));
      let hit = null;
      // 1) Exact path match FIRST (so explicit .png never matches .pdf or vice versa)
      for (const cl of candLower) {
        hit = mediaFiles.find((f) => f.path.toLowerCase() === cl);
        if (hit) break;
      }
      // 2) Extensionless match against candidates (prefer PNG/JPG/WEBP/SVG/GIF then PDF)
      if (!hit && !hasExplicitExt) {
        const extOrder = ['.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif', '.bmp', '.avif', '.pdf'];
        for (const cl of candLower) {
          for (const ex of extOrder) {
            hit = mediaFiles.find((f) => f.path.toLowerCase() === cl + ex);
            if (hit) break;
          }
          if (hit) break;
        }
      }
      // 3) Suffix / basename fallback
      if (!hit) {
        hit = mediaFiles.find((f) => {
          const fl = f.path.toLowerCase();
          const fb = fl.split('/').pop();
          return fl.endsWith(`/${clean.toLowerCase()}`) || fb === baseLower;
        });
      }
      if (!hit && !hasExplicitExt) {
        hit = mediaFiles.find((f) => f.path.toLowerCase().split('/').pop().replace(/\.[^.]+$/, '') === baseNoExt);
      }
      if (!hit) return null;

      const isPdf = PDF_EXT_RE.test(hit.path);
      const cached = state.fileCache.get(hit.path);
      const cacheFresh = Boolean(cached && (!hit.sha || cached.sha === hit.sha));
      if (isPdf && cacheFresh && cached.pdfThumbUrl) return { url: cached.pdfThumbUrl, path: hit.path, isPdf: true };
      if (!isPdf && cacheFresh && cached.dataUrl) return { url: cached.dataUrl, path: hit.path, isPdf: false };

      const repoKey = state.activeRepo.full_name || `${state.activeRepo.owner?.login || ''}/${state.activeRepo.name || ''}`;
      const inflightKey = `${repoKey}:${hit.path}:${hit.sha || ''}`;
      if (mediaInFlight.has(inflightKey)) return mediaInFlight.get(inflightKey);

      const fetchBase64 = async () => {
        if (hit.sha) {
          try {
            const blob = await ghWithRetry(`${repoApi(state.activeRepo)}/git/blobs/${hit.sha}`);
            const b64 = String((blob && blob.json && blob.json.content) || '').replace(/\s+/g, '');
            if (b64) return b64;
          } catch (_) {}
        }
        try {
          const encPath = hit.path.split('/').map(encodeURIComponent).join('/');
          const res = await ghWithRetry(`${repoApi(state.activeRepo)}/contents/${encPath}`);
          return String((res && res.json && res.json.content) || '').replace(/\s+/g, '');
        } catch (_) {
          return '';
        }
      };

      const jobPromise = enqueueMediaJob(async () => {
        try {
          if (isPdf) {
            let bytes = cacheFresh && cached.pdfBytes && cached.pdfBytes.byteLength ? cached.pdfBytes.slice() : null;
            if (!bytes) {
              const rawB64 = await fetchBase64();
              if (!rawB64) return null;
              bytes = b64ToBytes(rawB64);
            }
            return await enqueuePdfThumb(async () => {
              const pdfjsLib = window.pdfjsLib || await import('/vendor/pdfjs-6.2.108/build/pdf.mjs').catch(() => null);
              if (!pdfjsLib) return null;
              window.pdfjsLib = pdfjsLib;
              pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs-6.2.108/build/pdf.worker.mjs';
              const doc = await pdfjsLib.getDocument({ data: bytes.slice(0), enableScripting: false, cMapUrl: '/vendor/pdfjs-6.2.108/cmaps/', cMapPacked: true, standardFontDataUrl: '/vendor/pdfjs-6.2.108/standard_fonts/', wasmUrl: '/vendor/pdfjs-6.2.108/wasm/' }).promise;
              try {
                const page = await doc.getPage(1);
                const vp0 = page.getViewport({ scale: 1 });
                const scale = Math.min(2.2, Math.max(1.2, 640 / Math.max(1, vp0.width)));
                const vp = page.getViewport({ scale });
                const canvas = document.createElement('canvas');
                canvas.width = Math.max(1, Math.round(vp.width));
                canvas.height = Math.max(1, Math.round(vp.height));
                const ctx = canvas.getContext('2d');
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                await page.render({ canvasContext: ctx, viewport: vp }).promise;
                const thumbUrl = canvas.toDataURL('image/png');
                const prev = state.fileCache.get(hit.path) || {};
                state.fileCache.set(hit.path, { ...prev, sha: hit.sha, pdfThumbUrl: thumbUrl });
                return { url: thumbUrl, path: hit.path, isPdf: true };
              } finally {
                try { await doc.destroy(); } catch (_) {}
              }
            });
          }
          const rawB64 = await fetchBase64();
          if (!rawB64) return null;
          const ext = hit.path.split('.').pop().toLowerCase();
          const mime = IMG_MIME_MAP[ext] || 'image/png';
          const dataUrl = `data:${mime};base64,${rawB64}`;
          const prev = state.fileCache.get(hit.path) || {};
          state.fileCache.set(hit.path, { ...prev, sha: hit.sha, dataUrl });
          return { url: dataUrl, path: hit.path, isPdf: false };
        } catch (_) { return null; }
      }).finally(() => {
        mediaInFlight.delete(inflightKey);
      });

      mediaInFlight.set(inflightKey, jobPromise);
      return jobPromise;
    }

    function createMediaPlaceholder(imgPath, rawCmd, onEdit) {
      const box = document.createElement('div');
      box.className = 'vis-fig-item';
      const ph = document.createElement('div');
      ph.className = 'vis-fig-missing notranslate';
      ph.setAttribute('translate', 'no');
      ph.innerHTML = `<svg class="ui-ico" style="vertical-align:-2px;margin-right:4px;" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg><span>${esc(imgPath)}</span>`;
      box.appendChild(ph);
      if (onEdit && canWrite()) {
        box.title = T('Cliquer pour modifier le chemin de l’image', 'Click to edit image path');
        box.style.cursor = 'pointer';
        box.onclick = (ev) => { ev.stopPropagation(); onEdit(box); };
      }
      resolveProjectMedia(imgPath).then((res) => {
        if (res && res.url && box.isConnected) {
          box.innerHTML = '';
          const img = document.createElement('img');
          img.src = res.url;
          img.alt = imgPath;
          img.title = res.path;
          box.appendChild(img);
        }
      });
      return box;
    }

    function populateInlineRichDom(el, texStr, onChipChanged) {
      el.innerHTML = '';
      const str = String(texStr || '');
      let i = 0;
      const n = str.length;
      const appendText = (t) => { if (t) el.appendChild(document.createTextNode(t)); };
      const mathJobs = [];

      const addMathChip = (rawM, inner, openDelim, closeDelim, isDisplay = false) => {
        const chip = document.createElement('span');
        chip.className = (isDisplay ? 'vis-inline-disp-math' : 'vis-inline-math') + ' notranslate';
        chip.setAttribute('translate', 'no');
        chip.contentEditable = 'false';
        chip.dataset.rawTex = rawM;
        chip.title = rawM;
        chip.textContent = inner;
        chip.onclick = (ev) => {
          ev.stopPropagation();
          if (!canWrite()) return;
          const curInner = (chip.dataset.rawTex || '').slice(openDelim.length, chip.dataset.rawTex.length - closeDelim.length);
          openInlinePop(chip, {
            title: isDisplay ? T('Équation centrée', 'Display equation') : T('Équation en ligne', 'Inline equation'),
            value: curInner,
            isMath: true,
            onApply: async (nextVal) => {
              const clean = nextVal.trim();
              chip.dataset.rawTex = `${openDelim}${clean}${closeDelim}`;
              chip.title = chip.dataset.rawTex;
              if (typeof window.lncRenderMathSvg === 'function') {
                try { chip.innerHTML = await window.lncRenderMathSvg(clean, isDisplay); } catch (_) { chip.textContent = clean; }
              } else chip.textContent = clean;
              if (typeof onChipChanged === 'function') onChipChanged();
            },
          });
        };
        el.appendChild(chip);
        mathJobs.push({ chip, tex: inner, display: isDisplay });
      };

      while (i < n) {
        // Inline display math $$...$$ inside paragraph
        if (str[i] === '$' && str[i + 1] === '$' && (i === 0 || str[i - 1] !== '\\')) {
          let j = i + 2;
          while (j + 1 < n && !(str[j] === '$' && str[j + 1] === '$' && str[j - 1] !== '\\')) j++;
          if (j + 1 < n) {
            addMathChip(str.slice(i, j + 2), str.slice(i + 2, j).trim(), '$$', '$$', true);
            i = j + 2; continue;
          }
        }
        // Inline $...$
        if (str[i] === '$' && str[i + 1] !== '$' && (i === 0 || str[i - 1] !== '\\')) {
          let j = i + 1;
          while (j < n && !(str[j] === '$' && str[j - 1] !== '\\')) j++;
          if (j < n) {
            addMathChip(str.slice(i, j + 1), str.slice(i + 1, j), '$', '$', false);
            i = j + 1; continue;
          }
        }
        // Inline \[...\] inside paragraph
        if (str[i] === '\\' && str[i + 1] === '[') {
          const close = str.indexOf('\\]', i + 2);
          if (close > i) {
            addMathChip(str.slice(i, close + 2), str.slice(i + 2, close).trim(), '\\[', '\\]', true);
            i = close + 2; continue;
          }
        }
        // Inline \(...\)
        if (str[i] === '\\' && str[i + 1] === '(') {
          const close = str.indexOf('\\)', i + 2);
          if (close > i) {
            addMathChip(str.slice(i, close + 2), str.slice(i + 2, close), '\\(', '\\)', false);
            i = close + 2; continue;
          }
        }
        if (str[i] === '\\') {
          // Inline \includegraphics / \insererImage / \includesvg / \sceau / \logo
          const incM = str.slice(i).match(/^\\(?:includegraphics\*?|insererImage|includesvg|includeinkscape|overpic|sceau|logo)\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/);
          if (incM) {
            const imgPath = incM[1].trim();
            const rawCmd = incM[0];
            const span = document.createElement('span');
            span.className = 'vis-chip notranslate';
            span.setAttribute('translate', 'no');
            span.contentEditable = 'false';
            span.dataset.rawTex = rawCmd;
            span.innerHTML = `<svg class="ui-ico" style="vertical-align:-2px;margin-right:4px;" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg><span>${esc(imgPath)}</span>`;
            span.onclick = (ev) => {
              ev.stopPropagation();
              if (!canWrite()) return;
              openInlinePop(span, {
                title: '\\includegraphics',
                value: span.dataset.rawTex,
                onApply: (v) => { span.dataset.rawTex = v; if (onChipChanged) onChipChanged(); },
              });
            };
            el.appendChild(span);
            resolveProjectMedia(imgPath).then((res) => {
              if (res && res.url && span.isConnected) {
                span.className = 'notranslate';
                span.style.cssText = 'display:inline-block;vertical-align:middle;';
                span.innerHTML = '';
                const im = document.createElement('img');
                im.className = 'vis-inline-img';
                im.src = res.url;
                im.alt = imgPath;
                span.appendChild(im);
              }
            });
            i += rawCmd.length; continue;
          }

          // Line break \\ or \\[len]
          if (str[i + 1] === '\\') {
            const brM = str.slice(i).match(/^\\\\\*?(?:\[[^\]]*\])?/);
            const rawBr = brM ? brM[0] : '\\\\';
            const sp = document.createElement('span');
            sp.contentEditable = 'false';
            sp.dataset.rawTex = rawBr;
            sp.appendChild(document.createElement('br'));
            el.appendChild(sp);
            i += rawBr.length; continue;
          }
          // Escaped punctuation: \%, \&, \_, \#, \$
          if (/[%&_#$]/.test(str[i + 1] || '')) {
            const sp = document.createElement('span');
            sp.contentEditable = 'false';
            sp.dataset.rawTex = str.slice(i, i + 2);
            sp.textContent = str[i + 1];
            el.appendChild(sp);
            i += 2; continue;
          }

          const cm = str.slice(i).match(/^\\([a-zA-Z@]+\*?)/);
          if (cm) {
            const cmd = cm[1];
            const afterCmd = i + cm[0].length;
            // Zero-arg layout & font-size switches (hidden visually, preserved verbatim in rawTex)
            if (/^(?:noindent|centering|raggedright|raggedleft|tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge)$/.test(cmd)) {
              const trailSpace = str[afterCmd] === ' ' ? ' ' : '';
              const sp = document.createElement('span');
              sp.contentEditable = 'false';
              sp.dataset.rawTex = cm[0] + trailSpace;
              el.appendChild(sp);
              i = afterCmd + trailSpace.length; continue;
            }
            // Paragraph break \par
            if (cmd === 'par') {
              const sp = document.createElement('span');
              sp.contentEditable = 'false';
              sp.dataset.rawTex = cm[0];
              sp.appendChild(document.createElement('br'));
              el.appendChild(sp);
              i = afterCmd; continue;
            }
            // French guillemets \og{} / \fg{}
            if (cmd === 'og' || cmd === 'fg') {
              const hasEmptyBraces = str.slice(afterCmd, afterCmd + 2) === '{}';
              const rawTok = cm[0] + (hasEmptyBraces ? '{}' : '');
              const sp = document.createElement('span');
              sp.contentEditable = 'false';
              sp.dataset.rawTex = rawTok;
              sp.textContent = cmd === 'og' ? '«\u00A0' : '\u00A0»';
              el.appendChild(sp);
              i = afterCmd + (hasEmptyBraces ? 2 : 0); continue;
            }
            if ((cmd === 'textbf' || cmd === 'textit' || cmd === 'emph' || cmd === 'underline' || cmd === 'texttt' || cmd === 'textsc' || cmd === 'textsuperscript' || cmd === 'textsubscript') && str[afterCmd] === '{') {
              const grp = readBraceArg(str, afterCmd);
              if (grp) {
                const tag = cmd === 'textbf' ? 'strong'
                  : (cmd === 'underline' ? 'u'
                    : (cmd === 'texttt' ? 'code'
                      : (cmd === 'textsuperscript' ? 'sup'
                        : (cmd === 'textsubscript' ? 'sub'
                          : (cmd === 'textsc' ? 'span' : 'em')))));
                const node = document.createElement(tag);
                if (cmd === 'textsc') { node.style.fontVariant = 'small-caps'; node.dataset.visCmd = 'textsc'; }
                populateInlineRichDom(node, grp.content, onChipChanged);
                el.appendChild(node);
                i = grp.end; continue;
              }
            }
            if (cmd === 'textcolor' && str[afterCmd] === '{') {
              const colG = readBraceArg(str, afterCmd);
              const txtG = colG && str[colG.end] === '{' ? readBraceArg(str, colG.end) : null;
              if (colG && txtG) {
                const sp = document.createElement('span');
                sp.dataset.visColor = colG.content;
                const safeC = /^[a-zA-Z]+$|^#[0-9a-fA-F]{3,6}$/.test(colG.content.trim()) ? colG.content.trim() : '';
                if (safeC) sp.style.color = safeC;
                populateInlineRichDom(sp, txtG.content, onChipChanged);
                el.appendChild(sp);
                i = txtG.end; continue;
              }
            }
            if (cmd === 'footnote' && str[afterCmd] === '{') {
              const grp = readBraceArg(str, afterCmd);
              if (grp) {
                const chip = document.createElement('span');
                chip.className = 'vis-chip vis-chip-fn';
                chip.contentEditable = 'false';
                chip.dataset.rawTex = str.slice(i, grp.end);
                chip.title = grp.content;
                chip.textContent = T('note', 'fn');
                chip.onclick = (ev) => {
                  ev.stopPropagation();
                  if (!canWrite()) return;
                  openInlinePop(chip, {
                    title: T('Note de bas de page (\\footnote)', 'Footnote (\\footnote)'),
                    value: grp.content,
                    onApply: (v) => { chip.dataset.rawTex = `\\footnote{${v}}`; chip.title = v; if (onChipChanged) onChipChanged(); },
                  });
                };
                el.appendChild(chip);
                i = grp.end; continue;
              }
            }
            if (cmd === 'href' && str[afterCmd] === '{') {
              const u = readBraceArg(str, afterCmd);
              const t = u && str[u.end] === '{' ? readBraceArg(str, u.end) : null;
              if (u && t) {
                const chip = document.createElement('span');
                chip.className = 'vis-chip vis-chip-link';
                chip.contentEditable = 'false';
                chip.dataset.rawTex = str.slice(i, t.end);
                chip.textContent = t.content || u.content;
                chip.title = u.content;
                chip.onclick = (ev) => {
                  ev.stopPropagation();
                  if (!canWrite()) return;
                  openInlinePop(chip, {
                    title: T('Lien LaTeX (\\href)', 'LaTeX Link (\\href)'),
                    value: chip.dataset.rawTex,
                    onApply: (v) => { chip.dataset.rawTex = v; chip.textContent = v.replace(/^\\href\{[^}]*\}\{([^}]*)\}$/, '$1') || v; if (onChipChanged) onChipChanged(); },
                  });
                };
                el.appendChild(chip);
                i = t.end; continue;
              }
            }
            if (/^(?:cite[a-z]*|ref|eqref|autoref|cref|Cref|pageref|label|url|slideref)$/.test(cmd)) {
              let optStr = '';
              let pCur = afterCmd;
              if (str[pCur] === '[') {
                const og = readBracketArg(str, pCur);
                if (og) { optStr = `[${og.content}]`; pCur = og.end; }
              }
              if (str[pCur] === '{') {
                const grp = readBraceArg(str, pCur);
                if (grp) {
                  const chip = document.createElement('span');
                  chip.className = 'vis-chip' + (cmd === 'label' ? ' vis-chip-label' : (cmd === 'url' ? ' vis-chip-link' : ''));
                  chip.contentEditable = 'false';
                  chip.dataset.rawTex = str.slice(i, grp.end);
                  chip.title = chip.dataset.rawTex;
                  chip.textContent = cmd.startsWith('cite') ? `[${grp.content}]`
                    : (cmd === 'label' ? `# ${grp.content}`
                      : (cmd === 'url' || cmd === 'slideref' ? grp.content.replace(/--/g, '–') : `§ ${grp.content}`));
                  chip.onclick = (ev) => {
                    ev.stopPropagation();
                    if (!canWrite()) return;
                    openInlinePop(chip, {
                      title: `\\${cmd}${optStr}{...}`,
                      value: grp.content,
                      onApply: (v) => {
                        const clean = v.trim();
                        chip.dataset.rawTex = `\\${cmd}${optStr}{${clean}}`;
                        chip.title = chip.dataset.rawTex;
                        chip.textContent = cmd.startsWith('cite') ? `[${clean}]`
                          : (cmd === 'label' ? `# ${clean}`
                            : (cmd === 'url' || cmd === 'slideref' ? clean.replace(/--/g, '–') : `§ ${clean}`));
                        if (onChipChanged) onChipChanged();
                      },
                    });
                  };
                  el.appendChild(chip);
                  i = grp.end; continue;
                }
              }
            }
          }
        }
        // Typographic dashes --- (em-dash) and -- (en-dash), and non-breaking space ~
        if (str[i] === '-' && str[i + 1] === '-') {
          const isEm = str[i + 2] === '-';
          const rawD = isEm ? '---' : '--';
          const sp = document.createElement('span');
          sp.contentEditable = 'false';
          sp.dataset.rawTex = rawD;
          sp.textContent = isEm ? '—' : '–';
          el.appendChild(sp);
          i += rawD.length; continue;
        }
        if (str[i] === '~') {
          const sp = document.createElement('span');
          sp.contentEditable = 'false';
          sp.dataset.rawTex = '~';
          sp.textContent = '\u00A0';
          el.appendChild(sp);
          i++; continue;
        }
        let j = i + 1;
        while (j < n && str[j] !== '$' && str[j] !== '\\' && str[j] !== '~' && !(str[j] === '-' && str[j + 1] === '-')) j++;
        appendText(str.slice(i, j));
        i = j;
      }

      if (mathJobs.length && typeof window.lncRenderMathSvg === 'function') {
        Promise.all(mathJobs.map(async ({ chip, tex, display }) => {
          try {
            const svg = await window.lncRenderMathSvg(tex, Boolean(display));
            if (chip.isConnected && svg) chip.innerHTML = svg;
          } catch (_) {}
        }));
      }
    }

    function domToInlineTex(node) {
      let out = '';
      for (const ch of node.childNodes) {
        if (ch.nodeType === 3) {
          out += ch.nodeValue || '';
        } else if (ch.nodeType === 1) {
          if (ch.dataset && typeof ch.dataset.rawTex === 'string') {
            out += ch.dataset.rawTex;
          } else if (ch.dataset && ch.dataset.visCmd === 'textsc') {
            const inner = domToInlineTex(ch);
            out += inner ? `\\textsc{${inner}}` : '';
          } else if (ch.dataset && ch.dataset.visColor) {
            const inner = domToInlineTex(ch);
            out += inner ? `\\textcolor{${ch.dataset.visColor}}{${inner}}` : '';
          } else if (ch.tagName === 'BR') {
            out += '\n';
          } else if (ch.tagName === 'STRONG' || ch.tagName === 'B') {
            const inner = domToInlineTex(ch);
            out += inner ? `\\textbf{${inner}}` : '';
          } else if (ch.tagName === 'EM' || ch.tagName === 'I') {
            const inner = domToInlineTex(ch);
            out += inner ? `\\emph{${inner}}` : '';
          } else if (ch.tagName === 'U') {
            const inner = domToInlineTex(ch);
            out += inner ? `\\underline{${inner}}` : '';
          } else if (ch.tagName === 'CODE') {
            const inner = domToInlineTex(ch);
            out += inner ? `\\texttt{${inner}}` : '';
          } else if (ch.tagName === 'SUP') {
            const inner = domToInlineTex(ch);
            out += inner ? `\\textsuperscript{${inner}}` : '';
          } else if (ch.tagName === 'SUB') {
            const inner = domToInlineTex(ch);
            out += inner ? `\\textsubscript{${inner}}` : '';
          } else if (ch.tagName === 'DIV' || ch.tagName === 'P') {
            const inner = domToInlineTex(ch);
            out += (out && !out.endsWith('\n') ? '\n' : '') + inner;
          } else {
            out += domToInlineTex(ch);
          }
        }
      }
      return out;
    }

    function renderVisualBlockList(blocks, containerEl, editable) {
      for (const blk of blocks) {
        if (blk.kind === 'preamble') {
          const box = document.createElement('div');
          box.className = 'vis-preamble-box';
          const cnt = blk.endLine - blk.startLine + 1;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'vis-preamble-btn';
          btn.innerHTML = `<span>${T('Préambule', 'Preamble')} <span style="opacity:0.65;font-weight:400;">(${cnt} ${T('lignes', 'lines')})</span></span><span>▾</span>`;
          const ta = document.createElement('textarea');
          ta.className = 'vis-preamble-ed notranslate';
          ta.setAttribute('translate', 'no');
          ta.spellcheck = false;
          ta.readOnly = !editable;
          ta.value = blk.raw;
          ta.oninput = () => commitVisualBlock(blk, ta.value);
          btn.onclick = () => box.classList.toggle('expanded');
          box.append(btn, ta);
          containerEl.appendChild(box);
          continue;
        }

        if (blk.kind === 'pagebreak') {
          const div = document.createElement('div');
          div.className = 'vis-pagebreak';
          div.textContent = T('Saut de page', 'Page break');
          containerEl.appendChild(div);
          continue;
        }

        const wrap = document.createElement('div');
        wrap.className = 'vis-block';
        wrap.dataset.startLine = String(blk.startLine);
        wrap.addEventListener('focusin', () => { activeBlockRef = blk; });

        if (blk.kind === 'maketitle') {
          const card = document.createElement('div');
          card.className = 'vis-title-card';
          const mainT = document.createElement('div');
          mainT.className = 'vis-title-main';
          populateInlineRichDom(mainT, docMeta.title || T('Titre du document', 'Document Title'), null);
          card.appendChild(mainT);
          if (docMeta.author) {
            const au = document.createElement('div');
            au.className = 'vis-title-author';
            populateInlineRichDom(au, docMeta.author, null);
            card.appendChild(au);
          }
          if (docMeta.date) {
            const dt = document.createElement('div');
            dt.className = 'vis-title-date';
            dt.textContent = docMeta.date === '\\today' ? new Date().toLocaleDateString(isEn() ? 'en-US' : 'fr-FR', { dateStyle: 'long' }) : docMeta.date;
            card.appendChild(dt);
          }
          wrap.appendChild(card);
          containerEl.appendChild(wrap);
          continue;
        }

        if (blk.kind === 'toc') {
          const card = document.createElement('div');
          card.className = 'vis-toc-card';
          const title = document.createElement('div');
          title.className = 'vis-toc-title';
          title.textContent = blk.cmd === 'listoffigures' ? T('Table des figures', 'List of Figures')
            : (blk.cmd === 'listoftables' ? T('Liste des tableaux', 'List of Tables') : T('Table des matières', 'Table of Contents'));
          card.appendChild(title);
          const heads = allFlatBlocks.filter((x) => x.kind === 'heading' && /^(?:part|chapter|section|subsection|subsubsection)$/.test(x.cmd));
          if (!heads.length) {
            const none = document.createElement('div');
            none.style.cssText = 'color:var(--vis-muted);font-size:12px;';
            none.textContent = T('Les sections du document apparaîtront ici.', 'Document sections will appear here.');
            card.appendChild(none);
          } else {
            for (const hd of heads) {
              const b = document.createElement('button');
              b.type = 'button';
              b.className = 'vis-toc-item';
              const indent = hd.cmd === 'subsection' ? 14 : (hd.cmd === 'subsubsection' ? 28 : 0);
              b.style.paddingLeft = `${6 + indent}px`;
              b.textContent = hd.text.replace(/\\[a-zA-Z]+\{([^}]*)\}/g, '$1');
              b.onclick = () => {
                const targetEl = visDoc.querySelector(`[data-start-line="${hd.startLine}"]`);
                if (targetEl) targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
              };
              card.appendChild(b);
            }
          }
          wrap.appendChild(card);
          containerEl.appendChild(wrap);
          continue;
        }

        if (blk.kind === 'include_file') {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'vis-chip notranslate';
          chip.setAttribute('translate', 'no');
          chip.innerHTML = `<svg class="ui-ico" style="vertical-align:-2px;margin-right:4px;" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg><span>\\${esc(blk.cmd)}{${esc(blk.target)}}</span>`;
          chip.title = T('Cliquer pour ouvrir ce fichier', 'Click to open this file');
          chip.onclick = () => {
            const want = blk.target.endsWith('.tex') ? blk.target : `${blk.target}.tex`;
            const hit = (state.files || []).find((f) => f.path.toLowerCase() === want.toLowerCase() || f.path.toLowerCase().endsWith(`/${want.toLowerCase()}`));
            if (hit) openFile(hit.path);
            else toast(`${T('Fichier introuvable :', 'File not found:')} ${want}`, 3000);
          };
          wrap.appendChild(chip);
          containerEl.appendChild(wrap);
          continue;
        }

        if (blk.kind === 'standalone_img') {
          const card = document.createElement('div');
          card.className = 'vis-fig-card';
          const grid = document.createElement('div');
          grid.className = 'vis-fig-grid';
          grid.appendChild(createMediaPlaceholder(blk.path, blk.raw, (anchor) => {
            openInlinePop(anchor, {
              title: T('Image LaTeX', 'LaTeX Image'),
              value: blk.raw.trim(),
              onApply: (v) => { commitVisualBlock(blk, v); renderVisualEditor(); },
            });
          }));
          card.appendChild(grid);
          wrap.appendChild(card);
          containerEl.appendChild(wrap);
          continue;
        }

        if (blk.kind === 'container') {
          const fillContainerBody = (bodyEl) => {
            if (typeof blk.inlineBody === 'string') {
              const p = document.createElement('div');
              p.className = 'vis-para';
              p.contentEditable = editable ? 'true' : 'false';
              const sync = () => {
                commitVisualBlock(blk, `${blk.openPrefix || ''}${domToInlineTex(p)}${blk.closeSuffix || ''}`);
              };
              populateInlineRichDom(p, blk.inlineBody, sync);
              p.oninput = sync;
              bodyEl.appendChild(p);
            } else {
              renderVisualBlockList(blk.children, bodyEl, editable);
            }
          };
          if (blk.env === 'frame') {
            const card = document.createElement('div');
            card.className = 'vis-frame-card';
            const head = document.createElement('div');
            head.className = 'vis-frame-head';
            const pill = document.createElement('span');
            pill.className = 'vis-tag-pill notranslate';
            pill.setAttribute('translate', 'no');
            pill.style.marginBottom = '0';
            pill.textContent = 'Slide';
            const ft = document.createElement('div');
            ft.className = 'vis-frame-title';
            // If title is inside a child \frametitle, keep head compact
            const ftChild = blk.children.find((c) => c.kind === 'heading' && c.cmd === 'frametitle');
            if (blk.title) populateInlineRichDom(ft, blk.title, null);
            else if (ftChild) populateInlineRichDom(ft, ftChild.text, null);
            else ft.textContent = T('Diapositive', 'Slide');
            head.append(pill, ft);
            const body = document.createElement('div');
            body.className = 'vis-frame-body';
            const kids = ftChild && !blk.title ? blk.children.filter((c) => c !== ftChild) : blk.children;
            if (typeof blk.inlineBody === 'string') fillContainerBody(body);
            else renderVisualBlockList(kids, body, editable);
            card.append(head, body);
            wrap.appendChild(card);
            containerEl.appendChild(wrap);
            continue;
          }
          if (blk.env === 'columns' || blk.env === 'multicols') {
            const row = document.createElement('div');
            row.className = 'vis-columns-row';
            const hasColChildren = blk.children.some((c) => c.kind === 'container' && (c.env === 'column' || c.env === 'minipage'));
            const hasColCmd = !hasColChildren && blk.children.some((c) => c.kind === 'raw' && /^\\column\b/.test(c.raw.trim()));
            if (hasColChildren) {
              for (const ch of blk.children) {
                const colBox = document.createElement('div');
                colBox.className = 'vis-col-item';
                renderVisualBlockList(ch.kind === 'container' && (ch.env === 'column' || ch.env === 'minipage') ? ch.children : [ch], colBox, editable);
                row.appendChild(colBox);
              }
            } else if (hasColCmd) {
              let bucket = [];
              const flushBucket = () => {
                if (!bucket.length) return;
                const colBox = document.createElement('div');
                colBox.className = 'vis-col-item';
                renderVisualBlockList(bucket, colBox, editable);
                row.appendChild(colBox);
                bucket = [];
              };
              for (const ch of blk.children) {
                if (ch.kind === 'raw' && /^\\column\b/.test(ch.raw.trim())) { flushBucket(); continue; }
                bucket.push(ch);
              }
              flushBucket();
            } else {
              const colBox = document.createElement('div');
              colBox.className = 'vis-col-item';
              fillContainerBody(colBox);
              row.appendChild(colBox);
            }
            wrap.appendChild(row);
            containerEl.appendChild(wrap);
            continue;
          }
          if (ALIGN_ENVS.has(blk.env)) {
            const innerWrap = document.createElement('div');
            innerWrap.className = blk.env === 'center' ? 'vis-env-center' : '';
            const body = document.createElement('div');
            body.className = 'vis-env-body';
            if (blk.env === 'flushright') body.style.textAlign = 'right';
            fillContainerBody(body);
            innerWrap.appendChild(body);
            wrap.appendChild(innerWrap);
            containerEl.appendChild(wrap);
            continue;
          }
          // Callout / Theorem / Proof / Abstract / Block / Quote / Custom tcolorbox card
          const card = document.createElement('div');
          card.className = 'vis-env-card';
          card.style.setProperty('--env-accent', ENV_ACCENTS[blk.env] || 'var(--accent)');
          const head = document.createElement('div');
          head.className = 'vis-env-head';
          const niceName = blk.env.charAt(0).toUpperCase() + blk.env.slice(1);
          if (blk.title) {
            head.style.display = 'block';
            const prefix = document.createElement('span');
            prefix.textContent = `${niceName} — `;
            const titleSpan = document.createElement('span');
            populateInlineRichDom(titleSpan, blk.title, null);
            head.append(prefix, titleSpan);
          } else {
            head.textContent = niceName;
          }
          const body = document.createElement('div');
          body.className = 'vis-env-body';
          fillContainerBody(body);
          card.append(head, body);
          wrap.appendChild(card);
          containerEl.appendChild(wrap);
          continue;
        }

        if (blk.kind === 'code_block') {
          const card = document.createElement('div');
          card.className = 'vis-code-card';
          const head = document.createElement('div');
          head.className = 'vis-code-head notranslate';
          head.setAttribute('translate', 'no');
          head.textContent = blk.env;
          const pre = document.createElement('pre');
          pre.className = 'vis-code-pre notranslate';
          pre.setAttribute('translate', 'no');
          pre.contentEditable = editable ? 'true' : 'false';
          const escE = blk.env.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const openM = blk.raw.match(new RegExp(`^\\s*\\\\begin\\{${escE}\\}(?:\\[[^\\]]*\\])?(?:\\{[^}]*\\})?\\n?`));
          const closeRe = new RegExp(`\\n?\\s*\\\\end\\{${escE}\\}\\s*$`);
          const openPrefix = openM ? openM[0] : `\\begin{${blk.env}}\n`;
          const innerCode = blk.raw.slice(openPrefix.length).replace(closeRe, '');
          pre.textContent = innerCode;
          pre.oninput = () => commitVisualBlock(blk, `${openPrefix}${pre.textContent || ''}\n\\end{${blk.env}}`);
          card.append(head, pre);
          wrap.appendChild(card);
          containerEl.appendChild(wrap);
          continue;
        }

        if (blk.kind === 'heading') {
          const pill = document.createElement('span');
          pill.className = 'vis-tag-pill notranslate';
          pill.setAttribute('translate', 'no');
          pill.textContent = `\\${blk.cmd}${blk.star}`;
          const h = document.createElement('div');
          h.className = `vis-heading vis-h-${blk.cmd}`;
          h.contentEditable = editable ? 'true' : 'false';
          const syncHeading = () => {
            const nextTxt = domToInlineTex(h).replace(/\n+/g, ' ');
            commitVisualBlock(blk, `${blk.indent}\\${blk.cmd}${blk.star}${blk.opt}{${nextTxt}}`);
          };
          populateInlineRichDom(h, blk.text, syncHeading);
          h.oninput = syncHeading;
          h.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); h.blur(); } };
          wrap.append(pill, h);
          containerEl.appendChild(wrap);
          continue;
        }

        if (blk.kind === 'math_block') {
          const card = document.createElement('div');
          card.className = 'vis-math-block';
          const topRow = document.createElement('div');
          topRow.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;';
          topRow.innerHTML = `<span class="vis-tag-pill notranslate" translate="no">${esc(blk.env)}</span><span style="font-family:var(--font-ui);font-size:11px;color:var(--vis-muted);">${T('Cliquer pour modifier', 'Click to edit')}</span>`;
          const prev = document.createElement('div');
          prev.className = 'vis-math-render notranslate';
          prev.setAttribute('translate', 'no');
          prev.textContent = blk.math;
          const editBox = document.createElement('div');
          editBox.className = 'vis-math-edit-box';
          const ta = document.createElement('textarea');
          ta.className = 'notranslate';
          ta.setAttribute('translate', 'no');
          ta.spellcheck = false;
          ta.readOnly = !editable;
          ta.value = blk.raw;
          let liveT = null;
          const renderEq = async (source) => {
            if (typeof window.lncRenderMathSvg !== 'function') return;
            let body = source.trim();
            if (body.startsWith('\\[')) body = body.replace(/^\\\[/, '').replace(/\\\]$/, '').trim();
            else if (body.startsWith('$$')) body = body.replace(/^\$\$/, '').replace(/\$\$$/, '').trim();
            try {
              const svg = await window.lncRenderMathSvg(body, true);
              if (prev.isConnected && svg) prev.innerHTML = svg;
            } catch (_) {}
          };
          ta.oninput = () => {
            commitVisualBlock(blk, ta.value);
            clearTimeout(liveT);
            liveT = setTimeout(() => renderEq(ta.value), 160);
          };
          ta.onclick = (ev) => ev.stopPropagation();
          editBox.appendChild(ta);
          card.onclick = () => {
            card.classList.toggle('editing');
            if (card.classList.contains('editing') && editable) ta.focus();
          };
          card.append(topRow, prev, editBox);
          wrap.appendChild(card);
          containerEl.appendChild(wrap);
          renderEq(blk.raw);
          continue;
        }

        if (blk.kind === 'list') {
          const listEl = document.createElement(blk.env === 'enumerate' ? 'ol' : 'ul');
          listEl.className = 'vis-list';
          const inner = blk.raw.replace(/^[\s\S]*?\\begin\{(?:itemize|enumerate|description)\}(?:\[[^\]]*\])?/, '').replace(/\\end\{(?:itemize|enumerate|description)\}[\s\S]*$/, '');
          const itemParts = inner.split(/\\item\b/).slice(1).map((s) => s.trim());
          const itemsData = itemParts.length ? itemParts : [''];
          const syncList = () => {
            const lis = Array.from(listEl.querySelectorAll('li'));
            const body = lis.map((li) => `  \\item ${domToInlineTex(li).trim()}`).join('\n');
            commitVisualBlock(blk, `\\begin{${blk.env}}\n${body}\n\\end{${blk.env}}`);
          };
          const addLi = (txt) => {
            const li = document.createElement('li');
            li.contentEditable = editable ? 'true' : 'false';
            populateInlineRichDom(li, txt, syncList);
            li.oninput = syncList;
            listEl.appendChild(li);
            return li;
          };
          itemsData.forEach(addLi);
          wrap.appendChild(listEl);
          if (editable) {
            const addBtn = document.createElement('button');
            addBtn.type = 'button';
            addBtn.className = 'vis-add-item-btn';
            addBtn.textContent = `+ ${T('Ajouter un élément', 'Add item')}`;
            addBtn.onclick = () => { const li = addLi(''); syncList(); li.focus(); };
            wrap.appendChild(addBtn);
          }
          containerEl.appendChild(wrap);
          continue;
        }

        if (blk.kind === 'figure') {
          const card = document.createElement('div');
          card.className = 'vis-fig-card';
          const noCmtRaw = blk.raw.replace(/(^|[^\\])%[^\n]*/g, '$1');
          const incRe = /\\(?:includegraphics\*?|insererImage|includesvg|includeinkscape|overpic|sceau|logo)\s*(?:\[[\s\S]*?\])?\s*\{([^}]+)\}/g;
          const incMatches = [];
          const seenPaths = new Set();
          const pushImg = (full, rawP) => {
            const p = String(rawP || '').trim();
            if (!p) return;
            const key = p.replace(/^["']|["']$/g, '').replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '').toLowerCase();
            if (seenPaths.has(key)) return;
            seenPaths.add(key);
            incMatches.push({ full, path: p });
          };
          let im;
          while ((im = incRe.exec(noCmtRaw)) !== null) pushImg(im[0], im[1]);
          // Fallback for custom figure macros (e.g. \safeimg{...}, \myfig{...}, \IfFileExists{figures/x.png}{...})
          if (!incMatches.length) {
            const mediaBaseSet = new Set(
              (state.files || [])
                .filter((f) => f.isImage || IMG_EXT_RE.test(f.path) || PDF_EXT_RE.test(f.path))
                .flatMap((f) => {
                  const fl = f.path.toLowerCase();
                  const fb = fl.split('/').pop();
                  return [fl, fb, fl.replace(/\.[^.]+$/, ''), fb.replace(/\.[^.]+$/, '')];
                })
            );
            const anyArgRe = /\\([a-zA-Z@]+\*?)\s*(?:\[[\s\S]*?\])?\s*\{([^{}\n]{2,180})\}/g;
            let am;
            while ((am = anyArgRe.exec(noCmtRaw)) !== null) {
              const cmd = am[1].toLowerCase();
              if (cmd === 'begin' || cmd === 'end' || cmd === 'caption' || cmd === 'label' || cmd === 'ref' || cmd === 'eqref' || cmd === 'cite' || cmd === 'centering') continue;
              const val = am[2].trim();
              const norm = val.replace(/^["']|["']$/g, '').replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '').toLowerCase();
              const base = norm.split('/').pop();
              if (IMG_EXT_RE.test(norm) || PDF_EXT_RE.test(norm) || mediaBaseSet.has(norm) || mediaBaseSet.has(base)) {
                pushImg(am[0], val);
              }
            }
          }
          // Extract outer caption (last \caption in figure if subfigures also have captions)
          const capMatches = [...blk.raw.matchAll(/\\caption(?:\[[^\]]*\])?\{/g)];
          const lastCapM = capMatches.length ? capMatches[capMatches.length - 1] : null;
          const capGrp = lastCapM ? readBraceArg(blk.raw, lastCapM.index + lastCapM[0].length - 1) : null;
          const lblM = blk.raw.match(/\\label\{([^}]*)\}/);

          const grid = document.createElement('div');
          grid.className = 'vis-fig-grid';
          if (incMatches.length) {
            for (const item of incMatches) {
              grid.appendChild(createMediaPlaceholder(item.path, item.full, (anchor) => {
                openInlinePop(anchor, {
                  title: '\\includegraphics',
                  value: item.full,
                  onApply: (v) => {
                    commitVisualBlock(blk, blk.raw.replace(item.full, v));
                    renderVisualEditor();
                  },
                });
              }));
            }
          } else {
            const ph = document.createElement('div');
            ph.className = 'vis-fig-missing';
            ph.textContent = T('Figure (aucune image \\includegraphics)', 'Figure (no \\includegraphics)');
            grid.appendChild(ph);
          }
          card.appendChild(grid);

          const capEl = document.createElement('div');
          capEl.className = 'vis-fig-caption';
          capEl.contentEditable = editable ? 'true' : 'false';
          const syncCap = () => {
            const nextCap = domToInlineTex(capEl).replace(/\n+/g, ' ');
            const escFigEnv = blk.env.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const updated = lastCapM && capGrp
              ? blk.raw.slice(0, lastCapM.index + lastCapM[0].length) + nextCap + blk.raw.slice(capGrp.end - 1)
              : blk.raw.replace(new RegExp(`\\\\end\\{${escFigEnv}\\}`), `  \\caption{${nextCap}}\n\\end{${blk.env}}`);
            commitVisualBlock(blk, updated);
          };
          populateInlineRichDom(capEl, capGrp ? capGrp.content : T('Légende de la figure', 'Figure caption'), syncCap);
          capEl.oninput = syncCap;
          card.appendChild(capEl);
          if (lblM) {
            const chip = document.createElement('span');
            chip.className = 'vis-chip vis-chip-label notranslate';
            chip.setAttribute('translate', 'no');
            chip.textContent = `# ${lblM[1]}`;
            card.appendChild(chip);
          }
          wrap.appendChild(card);
          containerEl.appendChild(wrap);
          continue;
        }

        if (blk.kind === 'table') {
          const tabM = blk.raw.match(/(\\begin\{(?:tabular\*?|tabularx|longtable)\}[\s\S]*?\{[^}]*\})([\s\S]*?)(\\end\{(?:tabular\*?|tabularx|longtable)\})/);
          if (tabM) {
            const box = document.createElement('div');
            box.className = 'vis-table-wrap';
            const bodyLines = tabM[2].split('\n').map((l) => l.trim()).filter(Boolean);
            const dataRows = bodyLines.filter((l) => !/^\\(?:hline|toprule|midrule|bottomrule|cline\b|cmidrule\b|endhead|endfirsthead|endfoot|endlastfoot)/.test(l));
            const tbl = document.createElement('table');
            tbl.className = 'vis-table';
            const parsedRows = dataRows.map((l) => l.replace(/\\\\.*$/, '').split('&').map((c) => c.trim()));
            const syncTable = () => {
              const trs = Array.from(tbl.querySelectorAll('tr'));
              const rebuilt = trs.map((tr) => '    ' + Array.from(tr.querySelectorAll('td')).map((td) => domToInlineTex(td).trim()).join(' & ') + ' \\\\').join('\n');
              const nextBlock = `${tabM[1]}\n    \\hline\n${rebuilt}\n    \\hline\n  ${tabM[3]}`;
              const nextRaw = blk.raw.replace(tabM[0], nextBlock);
              tabM[0] = nextBlock;
              commitVisualBlock(blk, nextRaw);
            };
            const addRow = (cells) => {
              const tr = document.createElement('tr');
              for (const cell of cells) {
                const td = document.createElement('td');
                td.contentEditable = editable ? 'true' : 'false';
                populateInlineRichDom(td, cell, syncTable);
                td.oninput = syncTable;
                tr.appendChild(td);
              }
              tbl.appendChild(tr);
            };
            for (const rCells of parsedRows) addRow(rCells);
            box.appendChild(tbl);
            if (editable) {
              const acts = document.createElement('div');
              acts.className = 'vis-table-acts';
              const btnR = document.createElement('button');
              btnR.type = 'button'; btnR.className = 'vis-add-item-btn';
              btnR.textContent = `+ ${T('Ligne', 'Row')}`;
              btnR.onclick = () => {
                const cols = (tbl.rows[0] ? tbl.rows[0].cells.length : 3);
                addRow(Array(cols).fill(''));
                syncTable();
              };
              const btnC = document.createElement('button');
              btnC.type = 'button'; btnC.className = 'vis-add-item-btn';
              btnC.textContent = `+ ${T('Colonne', 'Column')}`;
              btnC.onclick = () => {
                Array.from(tbl.rows).forEach((tr) => {
                  const td = document.createElement('td');
                  td.contentEditable = 'true';
                  td.oninput = syncTable;
                  tr.appendChild(td);
                });
                syncTable();
              };
              acts.append(btnR, btnC);
              box.appendChild(acts);
            }
            const capM = blk.raw.match(/\\caption(?:\[[^\]]*\])?\{/);
            const capGrp = capM ? readBraceArg(blk.raw, capM.index + capM[0].length - 1) : null;
            if (capM && capGrp) {
              const capEl = document.createElement('div');
              capEl.className = 'vis-fig-caption';
              capEl.style.marginTop = '6px';
              capEl.contentEditable = editable ? 'true' : 'false';
              const syncCap = () => {
                const nextCap = domToInlineTex(capEl).replace(/\n+/g, ' ');
                const updated = blk.raw.slice(0, capM.index + capM[0].length) + nextCap + blk.raw.slice(capGrp.end - 1);
                commitVisualBlock(blk, updated);
              };
              populateInlineRichDom(capEl, capGrp.content, syncCap);
              capEl.oninput = syncCap;
              box.appendChild(capEl);
            }
            wrap.appendChild(box);
            containerEl.appendChild(wrap);
            continue;
          }
        }

        if (blk.kind === 'comment') {
          const c = document.createElement('div');
          c.className = 'vis-comment';
          c.contentEditable = editable ? 'true' : 'false';
          c.textContent = blk.raw;
          c.oninput = () => commitVisualBlock(blk, c.textContent || '');
          wrap.appendChild(c);
          containerEl.appendChild(wrap);
          continue;
        }

        if (blk.kind === 'raw') {
          const box = document.createElement('div');
          box.className = 'vis-raw-box notranslate';
          box.setAttribute('translate', 'no');
          box.contentEditable = editable ? 'true' : 'false';
          box.textContent = blk.raw;
          box.oninput = () => commitVisualBlock(blk, box.textContent || '');
          wrap.appendChild(box);
          containerEl.appendChild(wrap);
          continue;
        }

        const p = document.createElement('div');
        p.className = 'vis-para';
        p.contentEditable = editable ? 'true' : 'false';
        const syncPara = () => commitVisualBlock(blk, domToInlineTex(p));
        populateInlineRichDom(p, blk.raw, syncPara);
        p.oninput = syncPara;
        wrap.appendChild(p);
        containerEl.appendChild(wrap);
      }
    }

    function renderVisualEditor() {
      if (viewMode !== 'visual') return;
      const editable = canWrite();
      curBlocks = parseLatexToVisualBlocks(ed.value || '');
      visDoc.innerHTML = '';

      if (!curBlocks.length) {
        const empty = document.createElement('div');
        empty.className = 'vis-block';
        const p = document.createElement('div');
        p.className = 'vis-para';
        p.contentEditable = editable ? 'true' : 'false';
        p.oninput = () => {
          visualDirtyLock = true;
          ed.value = domToInlineTex(p);
          ed.dispatchEvent(new Event('input', { bubbles: true }));
          visualDirtyLock = false;
        };
        empty.appendChild(p);
        visDoc.appendChild(empty);
        return;
      }
      renderVisualBlockList(curBlocks, visDoc, editable);
    }

    const segWrap = $('ed-mode-seg');
    const segThumb = $('ed-seg-thumb');
    function syncSegThumb(animate) {
      if (!segWrap || !segThumb) return;
      const activeBtn = viewMode === 'visual' ? btnVis : btnCode;
      if (!activeBtn || !activeBtn.offsetWidth) return;
      if (!animate) segThumb.classList.add('no-anim');
      segWrap.classList.add('has-thumb');
      segThumb.style.width = `${activeBtn.offsetWidth}px`;
      segThumb.style.transform = `translate3d(${activeBtn.offsetLeft}px, 0, 0)`;
      if (!animate) {
        void segThumb.offsetWidth;
        segThumb.classList.remove('no-anim');
      }
    }
    if (segWrap && typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => syncSegThumb(false)).observe(segWrap);
    }
    requestAnimationFrame(() => syncSegThumb(false));

    function setEditorViewMode(nextMode) {
      if (nextMode === 'visual') {
        if (!isTexFile(state.activeFile)) {
          toast(T('Le mode Visuel est disponible pour les fichiers .tex.', 'Visual mode is available for .tex files.'), 3200);
          return;
        }
        viewMode = 'visual';
        btnCode.classList.remove('active'); btnCode.setAttribute('aria-selected', 'false');
        btnVis.classList.add('active'); btnVis.setAttribute('aria-selected', 'true');
        syncSegThumb(true);
        codeShell.style.display = 'none';
        visShell.classList.add('open');
        requestAnimationFrame(() => renderVisualEditor());
      } else {
        viewMode = 'code';
        btnVis.classList.remove('active'); btnVis.setAttribute('aria-selected', 'false');
        btnCode.classList.add('active'); btnCode.setAttribute('aria-selected', 'true');
        syncSegThumb(true);
        closeInlinePop();
        visShell.classList.remove('open');
        if ($('img-view') && $('img-view').style.display !== 'flex') {
          codeShell.style.display = 'block';
          requestAnimationFrame(() => renderWebEditor());
        }
      }
    }

    btnCode.onclick = () => setEditorViewMode('code');
    btnVis.onclick = () => setEditorViewMode('visual');
    window.lncSetCodeViewMode = () => { if (viewMode === 'visual') setEditorViewMode('code'); };

    window.lncHandleVisualFormat = (action, val) => {
      if (viewMode !== 'visual' || !canWrite()) return false;
      if (action === 'bold' || action === 'italic') {
        const active = document.activeElement;
        if (active && visDoc.contains(active) && active.isContentEditable) {
          try { document.execCommand(action); } catch (_) {}
          active.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        }
        return true;
      }
      const snippet = action === 'heading' ? `\n\\${val}{${T('Nouveau titre', 'New heading')}}\n` : String(val || '');
      if (!snippet) return true;
      const lines = ed.value.replace(/\r\n/g, '\n').split('\n');
      let insertAt = lines.length;
      if (activeBlockRef && typeof activeBlockRef.endLine === 'number') {
        insertAt = activeBlockRef.endLine + 1;
      } else {
        const endIdx = lines.findIndex((l) => /\\end\{document\}/.test(l));
        if (endIdx >= 0) insertAt = endIdx;
      }
      lines.splice(insertAt, 0, ...snippet.trim().split('\n'), '');
      ed.value = lines.join('\n');
      ed.dispatchEvent(new Event('input', { bubbles: true }));
      renderVisualEditor();
      return true;
    };

    window.lncOnVisualFileSwitch = (filePath) => {
      if (viewMode === 'visual') {
        if (isTexFile(filePath)) {
          codeShell.style.display = 'none';
          visShell.classList.add('open');
          renderVisualEditor();
        } else {
          setEditorViewMode('code');
        }
      }
    };

    window.lncRefreshVisualIfOpen = (force = false) => {
      if (viewMode !== 'visual' || visualDirtyLock) return;
      if (force || !visDoc.contains(document.activeElement)) renderVisualEditor();
    };
  })();

