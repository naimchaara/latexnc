  // --- Open Shared Project in 3-Pane Studio ---
  async function openProject(repoObj) {
    state.activeRepo = { ...repoObj, headSha: '', shas: {} };
    state.fileCache.clear();
    state.activeFile = null;
    if (typeof window.lncOnReviewProjectOpen === 'function') window.lncOnReviewProjectOpen(repoObj);
    if (typeof window.lncOnAiProjectOpen === 'function') window.lncOnAiProjectOpen(repoObj);
    state.openTabs = [];
    state.dirty = false;
    renderOpenTabs();
    state.selectedFolder = '';
    state.selectedPaths = new Set();
    state.focusedTreePath = '';
    loadTreeCollapseState();
    state.synctexData = null;
    state.pdfBytes = null;
    if (typeof cancelActivePdfRenders === 'function') cancelActivePdfRenders();
    if (state.pdfDoc) { try { state.pdfDoc.destroy(); } catch (_) {} }
    state.pdfDoc = null;
    state.pdfCards = [];
    $('pdf-pages-wrap').classList.remove('zooming');
    $('pdf-pages-wrap').innerHTML = '';
    $('pdf-pages-wrap').style.display = 'none';
    $('pdf-frame-wrap').style.display = 'none';
    $('pdf-placeholder').style.display = 'flex';
    $('ed-proj-name').textContent = repoObj.displayName || repoObj.repo;
    updateSidebarWorkspaceLabel();
    applyReadOnlyState();

    // Hydrate sidebar instantly from localStorage cache (0 ms) or show lightweight loading state
    const cachedTree = readTreeCache(repoObj);
    if (cachedTree && cachedTree.files.length) {
      state.files = cachedTree.files;
      state.activeRepo.shas = cachedTree.shas || {};
      renderFilesList();
    } else {
      state.files = [];
      const treeEl = $('side-files');
      if (treeEl) treeEl.innerHTML = `<div style="padding:10px 12px;font-size:12px;color:var(--text-3);">${T('Chargement des fichiers…', 'Loading files…')}</div>`;
    }

    switchTab('editor');
    connectRealtimeForRepo(repoObj);
    await Promise.all([
      refreshProjectFiles(true),
      loadCompiledPdf(),
    ]);
  }

  function applyReadOnlyState() {
    const ro = !(state.activeRepo && state.activeRepo.canWrite);
    $('ro-banner').style.display = ro ? 'flex' : 'none';
    $('code-editor').readOnly = ro;
    if ($('ed-fmt-tools')) $('ed-fmt-tools').style.display = ro ? 'none' : 'inline-flex';
    if ($('btn-undo')) $('btn-undo').style.display = ro ? 'none' : 'inline-flex';
    if ($('btn-redo')) $('btn-redo').style.display = ro ? 'none' : 'inline-flex';
    if ($('btn-tree-plus')) $('btn-tree-plus').style.display = ro ? 'none' : 'inline-flex';
  }

  async function refreshProjectFiles(openMain = false) {
    if (!state.activeRepo) return;
    const targetRepo = state.activeRepo;
    try {
      // Single round-trip via branch name (3x faster than ref -> commit -> tree)
      let tRes;
      try {
        tRes = await gh(`${repoApi(targetRepo)}/git/trees/main?recursive=1`);
      } catch (_) {
        const refRes = await gh(`${repoApi(targetRepo)}/git/ref/heads/main`);
        const headSha = refRes.json.object.sha;
        const cRes = await gh(`${repoApi(targetRepo)}/git/commits/${headSha}`);
        tRes = await gh(`${repoApi(targetRepo)}/git/trees/${cRes.json.tree.sha}?recursive=1`);
        targetRepo.headSha = headSha;
      }
      if (state.activeRepo !== targetRepo) return;
      targetRepo.shas = {};
      state.files = [];
      for (const item of (tRes.json.tree || [])) {
        if (item.type !== 'blob') continue;
        targetRepo.shas[item.path] = item.sha;
        if (item.path.startsWith('.github/') || item.path === 'README.md' || item.path === '.latexnc-rt-key.json') continue;
        state.files.push({
          path: item.path,
          sha: item.sha,
          isImage: IMAGE_RE.test(item.path),
          isText: TEXT_RE.test(item.path) || !item.path.includes('.'),
        });
      }
      state.files.sort((a, b) => a.path.localeCompare(b.path));
      writeTreeCache(targetRepo, state.files, targetRepo.shas);
      const existingPaths = new Set(state.files.map((f) => f.path));
      state.openTabs = state.openTabs.filter((p) => existingPaths.has(p));
      if (state.activeFile && !existingPaths.has(state.activeFile)) state.activeFile = null;
      renderFilesList();
      renderOpenTabs();
      if (typeof window.lncOnAiFileSwitch === 'function') window.lncOnAiFileSwitch();
      if (openMain || !state.activeFile) {
        const pref = state.files.find((f) => f.path === 'main.tex') || state.files.find((f) => f.path.endsWith('.tex')) || state.files[0];
        if (pref) await openFile(pref.path);
      }
    } catch (e) { toast(`Erreur chargement : ${e.message}`, 4500); }
  }

  // --- Overleaf-Style LaTeX & BibTeX Syntax Highlighter + Line Gutter ---
  // Full Overleaf-grade BibTeX & LaTeX single-pass character lexer (light & dark themes, zero regex corruption!)
  function highlightBibLine(line) {
    const raw = String(line || '');
    let out = '';
    let i = 0;
    const n = raw.length;
    // Comment line starting with %
    const firstNonWs = raw.search(/\S/);
    if (firstNonWs >= 0 && raw[firstNonWs] === '%') {
      return `${esc(raw.slice(0, firstNonWs))}<span class="tok-comment">${esc(raw.slice(firstNonWs))}</span>`;
    }
    // Entry header: @article{Key2024,
    const headM = raw.match(/^(\s*)(@[a-zA-Z]+)(\s*)(\{|\()([^,\s})]*)(,?)/);
    if (headM) {
      const [, ws1, kind, ws2, openB, key, comma] = headM;
      out += esc(ws1)
        + `<span class="tok-env">${esc(kind)}</span>`
        + esc(ws2)
        + `<span class="tok-brace">${esc(openB)}</span>`
        + (key ? `<span class="tok-label">${esc(key)}</span>` : '')
        + (comma ? `<span class="tok-brace">${esc(comma)}</span>` : '');
      i = headM[0].length;
    } else {
      // Field assignment: author = ...
      const fldM = raw.match(/^(\s*)([a-zA-Z0-9_-]+)(\s*)(=)/);
      if (fldM) {
        const [, ws1, fld, ws2, eq] = fldM;
        out += esc(ws1) + `<span class="tok-opt">${esc(fld)}</span>` + esc(ws2) + `<span class="tok-special">${esc(eq)}</span>`;
        i = fldM[0].length;
      }
    }
    while (i < n) {
      const ch = raw[i];
      if (ch === '{' || ch === '}' || ch === '(' || ch === ')' || ch === ',') {
        out += `<span class="tok-brace">${esc(ch)}</span>`;
        i++;
      } else if (ch === '"') {
        let j = i + 1;
        while (j < n && (raw[j] !== '"' || raw[j - 1] === '\\')) j++;
        if (j < n) j++;
        out += `<span class="tok-str">${esc(raw.slice(i, j))}</span>`;
        i = j;
      } else if (ch === '#') {
        out += '<span class="tok-special">#</span>';
        i++;
      } else if (ch === '\\') {
        const cm = raw.slice(i).match(/^\\([a-zA-Z@]+\*?|[^a-zA-Z\s])/);
        if (cm) {
          out += `<span class="tok-cmd">${esc(cm[0])}</span>`;
          i += cm[0].length;
        } else {
          out += '\\';
          i++;
        }
      } else if (/\d/.test(ch) && (i === 0 || !/[a-zA-Z_]/.test(raw[i - 1]))) {
        const nm = raw.slice(i).match(/^\d+(?:\.\d+)?(?![a-zA-Z_])/);
        if (nm) {
          out += `<span class="tok-num">${esc(nm[0])}</span>`;
          i += nm[0].length;
        } else {
          out += esc(ch);
          i++;
        }
      } else {
        let j = i + 1;
        while (j < n && !/[{}(),"#\\\d]/.test(raw[j])) j++;
        out += esc(raw.slice(i, j));
        i = j;
      }
    }
    return out;
  }

  const TEX_MATH_ENVS = new Set([
    'equation', 'align', 'alignat', 'flalign', 'gather', 'multline', 'eqnarray',
    'math', 'displaymath', 'cases', 'dcases', 'rcases', 'split',
    'matrix', 'pmatrix', 'bmatrix', 'Bmatrix', 'vmatrix', 'Vmatrix', 'smallmatrix',
  ]);
  const TEX_VERB_ENVS = new Set(['verbatim', 'verbatim*', 'lstlisting', 'minted', 'Verbatim', 'comment']);
  const TEX_TAB_ENVS = new Set(['tabular', 'tabular*', 'tabularx', 'tabulary', 'longtable', 'array']);
  const TEX_HEADING_CMDS = new Set([
    'part', 'chapter', 'section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph',
    'frametitle', 'framesubtitle', 'title', 'subtitle', 'caption',
  ]);
  const TEX_PKG_CMDS = new Set([
    'documentclass', 'usepackage', 'RequirePackage', 'LoadClass', 'ProvidesClass', 'ProvidesPackage',
    'input', 'include', 'includegraphics', 'bibliography', 'bibliographystyle', 'addbibresource',
    'graphicspath', 'usetikzlibrary', 'usepgfplotslibrary', 'usetheme', 'usecolortheme', 'usefonttheme',
  ]);
  const TEX_LABEL_CMDS = new Set([
    'label', 'ref', 'eqref', 'pageref', 'autoref', 'cref', 'Cref', 'nameref', 'vref', 'hyperref',
    'cite', 'citep', 'citet', 'citealp', 'citealt', 'citeauthor', 'citeyear',
    'parencite', 'textcite', 'autocite', 'footcite', 'fullcite', 'nocite', 'cites', 'parencites',
  ]);
  const TEX_URL_CMDS = new Set(['url', 'href', 'nolinkurl']);
  const TEX_BOLD_CMDS = new Set(['textbf']);
  const TEX_ITALIC_CMDS = new Set(['textit', 'emph']);
  const TEX_MONO_CMDS = new Set(['texttt']);

  function findMatchingClose(str, openIdx, openCh, closeCh) {
    let depth = 0;
    for (let k = openIdx; k < str.length; k++) {
      const c = str[k];
      if (c === '\\') { k++; continue; }
      if (c === openCh) depth++;
      else if (c === closeCh) {
        depth--;
        if (depth === 0) return k;
      }
    }
    return -1;
  }

  function highlightOptBracketContent(inner) {
    let out = '';
    let i = 0;
    const n = inner.length;
    while (i < n) {
      const ch = inner[i];
      if (ch === ',') {
        out += '<span class="tok-brace">,</span>';
        i++;
      } else if (ch === '=') {
        out += '<span class="tok-special">=</span>';
        i++;
      } else if (ch === '{' || ch === '}' || ch === '[' || ch === ']') {
        out += `<span class="tok-brace">${esc(ch)}</span>`;
        i++;
      } else if (ch === '\\') {
        const cm = inner.slice(i).match(/^\\[a-zA-Z@]+\*?/);
        if (cm) {
          out += `<span class="tok-cmd">${esc(cm[0])}</span>`;
          i += cm[0].length;
        } else {
          out += `<span class="tok-escape">${esc(inner.slice(i, i + 2))}</span>`;
          i += 2;
        }
      } else if (/[0-9.-]/.test(ch)) {
        const nm = inner.slice(i).match(/^-?(?:\d+(?:\.\d+)?|\.\d+)(?:pt|pc|in|bp|cm|mm|dd|cc|sp|em|ex|mu|%)?(?![a-zA-Z_])/);
        if (nm && (i === 0 || !/[a-zA-Z_]/.test(inner[i - 1]))) {
          out += `<span class="tok-num">${esc(nm[0])}</span>`;
          i += nm[0].length;
        } else {
          out += `<span class="tok-opt">${esc(ch)}</span>`;
          i++;
        }
      } else if (/\s/.test(ch)) {
        let j = i + 1;
        while (j < n && /\s/.test(inner[j])) j++;
        out += inner.slice(i, j);
        i = j;
      } else {
        let j = i + 1;
        while (j < n && !/[=,{}[\]\\]/.test(inner[j]) && !/\s/.test(inner[j])) j++;
        out += `<span class="tok-opt">${esc(inner.slice(i, j))}</span>`;
        i = j;
      }
    }
    return out;
  }

  function highlightTabularSpec(spec) {
    let out = '';
    for (let i = 0; i < spec.length; i++) {
      const c = spec[i];
      if (c === '|' || c === '@' || c === '!' || c === '*') out += `<span class="tok-tab-sep">${esc(c)}</span>`;
      else if (c === '{' || c === '}') out += `<span class="tok-brace">${esc(c)}</span>`;
      else if (/[lcrpbmX]/.test(c)) out += `<span class="tok-tab-col">${esc(c)}</span>`;
      else out += esc(c);
    }
    return out;
  }

  function highlightDelimitedList(inner, cls) {
    const parts = inner.split(',');
    return parts.map((p) => `<span class="${cls}">${esc(p)}</span>`).join('<span class="tok-brace">,</span>');
  }

  function tokenizeLatexLine(line, prevSt) {
    const st = {
      mathMode: prevSt ? prevSt.mathMode : null,
      verbEnv: prevSt ? prevSt.verbEnv : null,
    };
    const raw = String(line || '');
    const n = raw.length;
    if (!n) {
      // Reset unclosed single-$ on blank line so one typo never bleeds through the whole file
      if (st.mathMode === '$') st.mathMode = null;
      return { html: '', state: st };
    }

    let out = '';
    let i = 0;

    // Verbatim / comment multi-line environment
    if (st.verbEnv) {
      const endNeedle = `\\end{${st.verbEnv}}`;
      const endIdx = raw.indexOf(endNeedle);
      const cls = st.verbEnv === 'comment' ? 'tok-comment' : 'tok-verb';
      if (endIdx < 0) {
        return { html: `<span class="${cls}">${esc(raw)}</span>`, state: st };
      }
      if (endIdx > 0) out += `<span class="${cls}">${esc(raw.slice(0, endIdx))}</span>`;
      out += `<span class="tok-env">\\end</span><span class="tok-brace">{</span><span class="tok-env-name">${esc(st.verbEnv)}</span><span class="tok-brace">}</span>`;
      st.verbEnv = null;
      i = endIdx + endNeedle.length;
    }

    let pendingArgClass = null;
    let pendingTabularSpec = false;
    let mathParenDepth = 0;

    while (i < n) {
      const ch = raw[i];
      const inMath = st.mathMode !== null;

      // 1) Comment (% unescaped)
      if (ch === '%') {
        const cmt = raw.slice(i);
        const cls = /^%!(?:TEX|BIB)/i.test(cmt) ? 'tok-magic' : 'tok-comment';
        out += `<span class="${cls}">${esc(cmt)}</span>`;
        break;
      }

      // 2) Math delimiters: $$ and $
      if (ch === '$') {
        mathParenDepth = 0;
        if (raw[i + 1] === '$') {
          out += '<span class="tok-math-delim">$$</span>';
          st.mathMode = st.mathMode === '$$' ? null : '$$';
          i += 2;
        } else {
          out += '<span class="tok-math-delim">$</span>';
          st.mathMode = st.mathMode === '$' ? null : '$';
          i += 1;
        }
        pendingArgClass = null;
        continue;
      }

      // 3) Backslash commands, escapes, math delimiters \[ \] \( \)
      if (ch === '\\') {
        const nxt = raw[i + 1];
        if (nxt === undefined) {
          out += '\\';
          i++;
          continue;
        }
        if (nxt === '[') {
          mathParenDepth = 0;
          out += '<span class="tok-math-delim tok-math-blk-delim">\\[</span>';
          st.mathMode = '\\[';
          i += 2;
          pendingArgClass = null;
          continue;
        }
        if (nxt === ']') {
          mathParenDepth = 0;
          out += '<span class="tok-math-delim tok-math-blk-delim">\\]</span>';
          if (st.mathMode === '\\[') st.mathMode = null;
          i += 2;
          pendingArgClass = null;
          continue;
        }
        if (nxt === '(') {
          mathParenDepth = 0;
          out += '<span class="tok-math-delim tok-math-blk-delim">\\(</span>';
          st.mathMode = '\\(';
          i += 2;
          pendingArgClass = null;
          continue;
        }
        if (nxt === ')') {
          mathParenDepth = 0;
          out += '<span class="tok-math-delim tok-math-blk-delim">\\)</span>';
          if (st.mathMode === '\\(') st.mathMode = null;
          i += 2;
          pendingArgClass = null;
          continue;
        }
        if (nxt === '\\') {
          const star = raw[i + 2] === '*' ? '*' : '';
          out += `<span class="tok-special">\\\\${star}</span>`;
          i += 2 + star.length;
          pendingArgClass = null;
          continue;
        }
        if (!/[a-zA-Z@]/.test(nxt)) {
          // Single-char escaped symbol (\% \$ \& \_ \{ \} \, \; \! \: etc.)
          const cls = inMath && /[{}\|,;:! ]/.test(nxt) ? 'tok-math-cmd' : 'tok-escape';
          out += `<span class="${cls}">${esc(raw.slice(i, i + 2))}</span>`;
          i += 2;
          continue;
        }

        const cm = raw.slice(i).match(/^\\([a-zA-Z@]+)(\*?)/);
        const cmd = cm[0];
        const base = cm[1];
        i += cmd.length;

        // \verb|...|
        if (base === 'verb' && i < n && !/[a-zA-Z\s]/.test(raw[i])) {
          const delim = raw[i];
          const closePos = raw.indexOf(delim, i + 1);
          out += `<span class="tok-cmd">${esc(cmd)}</span>`;
          if (closePos > i) {
            out += `<span class="tok-verb">${esc(raw.slice(i, closePos + 1))}</span>`;
            i = closePos + 1;
          }
          pendingArgClass = null;
          continue;
        }

        // \begin{env} / \end{env}
        if (base === 'begin' || base === 'end') {
          pendingArgClass = null;
          pendingTabularSpec = false;
          out += `<span class="tok-env">${esc(cmd)}</span>`;
          const envM = raw.slice(i).match(/^(\s*)\{([^}]*)\}/);
          if (envM) {
            const envName = envM[2];
            const envBase = envName.replace(/\*$/, '');
            out += esc(envM[1]) + `<span class="tok-brace">{</span><span class="tok-env-name">${esc(envName)}</span><span class="tok-brace">}</span>`;
            i += envM[0].length;
            if (base === 'begin') {
              if (TEX_MATH_ENVS.has(envBase)) st.mathMode = envName;
              else if (TEX_VERB_ENVS.has(envName)) {
                st.verbEnv = envName;
                if (i < n) {
                  const rest = raw.slice(i);
                  const cls = envName === 'comment' ? 'tok-comment' : 'tok-verb';
                  out += `<span class="${cls}">${esc(rest)}</span>`;
                  i = n;
                }
              } else if (TEX_TAB_ENVS.has(envName)) {
                pendingTabularSpec = true;
              }
            } else {
              if (st.mathMode === envName) st.mathMode = null;
              else if (st.mathMode && st.mathMode.replace(/\*$/, '') === envBase) st.mathMode = null;
            }
          }
          continue;
        }

        if (inMath) {
          // Text commands inside math (\text{opt}, \textrm{...}, \mbox{...}): command in blue, content in normal text
          if (/^(?:text|textrm|textbf|textit|textsf|texttt|mbox|hbox|intertext|shortintertext)$/.test(base) && raw[i] === '{') {
            const closeIdx = findMatchingClose(raw, i, '{', '}');
            if (closeIdx > i) {
              const inner = raw.slice(i + 1, closeIdx);
              const sub = tokenizeLatexLine(inner, { mathMode: null, verbEnv: null });
              out += `<span class="tok-cmd">${esc(cmd)}</span><span class="tok-brace">{</span>${sub.html}<span class="tok-brace">}</span>`;
              i = closeIdx + 1;
              pendingArgClass = null;
              continue;
            }
          }
          // \left\{, \right\}, \left(, \right), \left|, etc.
          if ((base === 'left' || base === 'right' || base === 'big' || base === 'Big' || base === 'bigg' || base === 'Bigg') && i < n) {
            if (raw[i] === '\\' && raw[i + 1] && /[{}\|]/.test(raw[i + 1])) {
              out += `<span class="tok-math-cmd">${esc(cmd + raw.slice(i, i + 2))}</span>`;
              i += 2;
              continue;
            }
            if (/[()[\]|.]/.test(raw[i])) {
              if (raw[i] === '(' || raw[i] === '[') mathParenDepth++;
              else if ((raw[i] === ')' || raw[i] === ']') && mathParenDepth > 0) mathParenDepth--;
              out += `<span class="tok-math-cmd">${esc(cmd)}</span><span class="tok-math-paren">${esc(raw[i])}</span>`;
              i += 1;
              continue;
            }
          }
          out += `<span class="${mathParenDepth > 0 ? 'tok-math-paren' : 'tok-math-cmd'}">${esc(cmd)}</span>`;
          if (TEX_LABEL_CMDS.has(base)) pendingArgClass = 'tok-label';
          else pendingArgClass = null;
          continue;
        }

        out += `<span class="tok-cmd">${esc(cmd)}</span>`;
        if (TEX_HEADING_CMDS.has(base)) pendingArgClass = 'tok-heading';
        else if (TEX_PKG_CMDS.has(base)) pendingArgClass = 'tok-pkg';
        else if (TEX_LABEL_CMDS.has(base)) pendingArgClass = 'tok-label';
        else if (TEX_URL_CMDS.has(base)) pendingArgClass = 'tok-url';
        else if (TEX_BOLD_CMDS.has(base)) pendingArgClass = 'tok-bold';
        else if (TEX_ITALIC_CMDS.has(base)) pendingArgClass = 'tok-italic';
        else if (TEX_MONO_CMDS.has(base)) pendingArgClass = 'tok-verb';
        else pendingArgClass = null;
        continue;
      }

      // 4) Optional brackets [...] outside math mode
      if (!inMath && ch === '[') {
        const closeIdx = findMatchingClose(raw, i, '[', ']');
        if (closeIdx > i) {
          out += '<span class="tok-brace">[</span><span class="tok-opt-wrap">'
            + highlightOptBracketContent(raw.slice(i + 1, closeIdx))
            + '</span><span class="tok-brace">]</span>';
          i = closeIdx + 1;
          continue;
        }
        out += '<span class="tok-brace">[</span>';
        i++;
        continue;
      }
      if (!inMath && ch === ']') {
        out += '<span class="tok-brace">]</span>';
        i++;
        continue;
      }

      // 5) Curly braces { } (with semantic argument highlighting)
      if (ch === '{') {
        if (inMath) {
          out += `<span class="${mathParenDepth > 0 ? 'tok-math-paren' : 'tok-math-brace'}">{</span>`;
          i++;
          continue;
        }
        if (pendingTabularSpec) {
          pendingTabularSpec = false;
          const closeIdx = findMatchingClose(raw, i, '{', '}');
          if (closeIdx > i) {
            out += '<span class="tok-brace">{</span>'
              + highlightTabularSpec(raw.slice(i + 1, closeIdx))
              + '<span class="tok-brace">}</span>';
            i = closeIdx + 1;
            continue;
          }
        }
        if (pendingArgClass) {
          const argCls = pendingArgClass;
          pendingArgClass = null;
          const closeIdx = findMatchingClose(raw, i, '{', '}');
          if (closeIdx > i) {
            const inner = raw.slice(i + 1, closeIdx);
            if (argCls === 'tok-pkg' || argCls === 'tok-label') {
              out += '<span class="tok-brace">{</span>' + highlightDelimitedList(inner, argCls) + '<span class="tok-brace">}</span>';
            } else if (argCls === 'tok-url' || argCls === 'tok-verb') {
              out += `<span class="tok-brace">{</span><span class="${argCls}">${esc(inner)}</span><span class="tok-brace">}</span>`;
            } else {
              // Heading / bold / italic: recursively tokenize inner LaTeX so nested math/commands stay colored!
              const sub = tokenizeLatexLine(inner, st);
              out += `<span class="tok-brace">{</span><span class="${argCls}">${sub.html}</span><span class="tok-brace">}</span>`;
            }
            i = closeIdx + 1;
            continue;
          }
        }
        out += '<span class="tok-brace">{</span>';
        i++;
        continue;
      }
      if (ch === '}') {
        out += `<span class="${inMath ? (mathParenDepth > 0 ? 'tok-math-paren' : 'tok-math-brace') : 'tok-brace'}">}</span>`;
        i++;
        continue;
      }

      // 6) Inside Math Mode tokens
      if (inMath) {
        if (ch === '(' || ch === '[') {
          mathParenDepth++;
          out += `<span class="tok-math-paren">${esc(ch)}</span>`;
          i++;
        } else if (ch === ')' || ch === ']') {
          out += `<span class="tok-math-paren">${esc(ch)}</span>`;
          if (mathParenDepth > 0) mathParenDepth--;
          i++;
        } else if (/[=+\-*/<>!&^_|]/.test(ch)) {
          out += `<span class="${mathParenDepth > 0 ? 'tok-math-paren' : 'tok-math-op'}">${esc(ch)}</span>`;
          i++;
        } else if (/\d/.test(ch) && (i === 0 || !/[a-zA-Z_]/.test(raw[i - 1]))) {
          const nm = raw.slice(i).match(/^\d+(?:\.\d+)?(?![a-zA-Z_])/);
          if (nm) {
            out += `<span class="${mathParenDepth > 0 ? 'tok-math-paren' : 'tok-math-num'}">${esc(nm[0])}</span>`;
            i += nm[0].length;
          } else {
            out += `<span class="${mathParenDepth > 0 ? 'tok-math-paren' : 'tok-math'}">${esc(ch)}</span>`;
            i++;
          }
        } else {
          let j = i + 1;
          while (j < n && !/[\\%${}()[\]=+\-*/<>!&^_|\d]/.test(raw[j])) j++;
          out += `<span class="${mathParenDepth > 0 ? 'tok-math-paren' : 'tok-math'}">${esc(raw.slice(i, j))}</span>`;
          i = j;
        }
        continue;
      }

      // 7) Outside Math Mode tokens
      if (ch === '#' && raw[i + 1] && /[1-9]/.test(raw[i + 1])) {
        out += `<span class="tok-param">${esc(raw.slice(i, i + 2))}</span>`;
        i += 2;
        continue;
      }
      if (ch === '&' || ch === '~' || ch === '^' || ch === '_') {
        out += `<span class="tok-special">${esc(ch)}</span>`;
        i++;
        continue;
      }
      if (/\d/.test(ch) && (i === 0 || !/[a-zA-Z_\\]/.test(raw[i - 1]))) {
        const nm = raw.slice(i).match(/^\d+(?:\.\d+)?(?:pt|pc|in|bp|cm|mm|dd|cc|sp|em|ex|mu)?(?![a-zA-Z_])/);
        if (nm) {
          out += `<span class="tok-num">${esc(nm[0])}</span>`;
          i += nm[0].length;
          continue;
        }
      }
      if (/\s/.test(ch)) {
        let j = i + 1;
        while (j < n && /\s/.test(raw[j])) j++;
        out += raw.slice(i, j);
        i = j;
        continue;
      }
      pendingArgClass = null;
      pendingTabularSpec = false;
      let j = i + 1;
      while (j < n && !/[\\%${}[\]&~^_#\d\s]/.test(raw[j])) j++;
      out += esc(raw.slice(i, j));
      i = j;
    }

    return { html: out, state: st };
  }

  let hlLineStates = []; // cached end-of-line lexer state per line for 120fps single-line patching

  function highlightLatex(src, jumpLine = null, activeLine = null, isBib = false) {
    const lines = String(src || '').replace(/\r\n/g, '\n').split('\n');
    const out = new Array(lines.length);
    const nextStates = new Array(lines.length);
    let st = { mathMode: null, verbEnv: null };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      let html = '';
      if (isBib) {
        html = highlightBibLine(line);
        nextStates[i] = null;
      } else {
        const res = tokenizeLatexLine(line, st);
        html = res.html;
        st = res.state;
        nextStates[i] = st;
      }
      let lineCls = 'hl-line';
      if (jumpLine && i + 1 === jumpLine) lineCls += ' code-line-flash';
      else if (activeLine && i + 1 === activeLine) lineCls += ' code-line-active';
      const revMeta = typeof window.lncGetLineReviewMeta === 'function' ? window.lncGetLineReviewMeta(i + 1) : null;
      let revStyle = '';
      if (revMeta && revMeta.count > 0) {
        lineCls += ' has-review';
        revStyle = ` style="--rev-c:${revMeta.color}"`;
      }
      out[i] = `<div class="${lineCls}"${revStyle}>${html || ' '}</div>`;
    }
    hlLineStates = nextStates;
    return out.join('');
  }

  // Fast zero-allocation line & column lookup from textarea offset
  function getLineColFromOffset(val, pos) {
    let ln = 1;
    let lineStart = 0;
    let idx = val.indexOf('\n');
    while (idx !== -1 && idx < pos) {
      ln++;
      lineStart = idx + 1;
      idx = val.indexOf('\n', lineStart);
    }
    return { ln, col: pos - lineStart, lineStart };
  }

  let caretComposing = false;
  let caretRange = null;
  let caretLastPosKey = '';
  let caretGlideAnim = null;

  function hideCustomCaret() {
    const c = $('code-caret');
    if (c) c.classList.remove('visible');
    caretLastPosKey = '';
  }

  function updateCustomCaret(restartBlink = false, glideShiftY = 0) {
    const ed = $('code-editor');
    const hl = $('code-highlight');
    const stage = $('code-stage');
    const shell = $('code-shell');
    const caret = $('code-caret');
    if (!ed || !hl || !stage || !caret) return;
    if (shell) shell.classList.add('has-custom-caret');

    if (caretComposing || document.activeElement !== ed || ed.selectionStart !== ed.selectionEnd) {
      caret.classList.remove('visible');
      caretLastPosKey = '';
      return;
    }

    const val = ed.value || '';
    const pos = Math.max(0, Math.min(val.length, ed.selectionStart || 0));
    const { ln, col } = getLineColFromOffset(val, pos);
    const hlRow = hl.children[ln - 1];
    if (!hlRow) {
      caret.classList.remove('visible');
      return;
    }

    const stageRect = stage.getBoundingClientRect();
    const rowRect = hlRow.getBoundingClientRect();
    if (!stageRect.width || !rowRect.height) return;

    const dpr = window.devicePixelRatio || 1;
    const snapPx = (v) => Math.round(v * dpr) / dpr;
    const lineH = parseFloat(getComputedStyle(ed).lineHeight) || (codeFontSize * 1.52);
    const isWrapped = rowRect.height > lineH + 2;
    // Strictly constant height & physical-pixel-locked width (zero shimmer/variation across lines or DPI scaling!)
    const caretH = snapPx(lineH);
    const caretW = Math.max(2, Math.round(2.2 * dpr)) / dpr;
    let x = rowRect.left - stageRect.left;
    let y = rowRect.top - stageRect.top;

    if (col > 0) {
      // Collect text nodes inside this single .hl-line (typically 1-12 nodes -> <0.03ms)
      const nodes = [];
      const walk = (n) => {
        for (let ch = n.firstChild; ch; ch = ch.nextSibling) {
          if (ch.nodeType === 3) {
            if (ch.nodeValue && ch.nodeValue.length) nodes.push(ch);
          } else if (ch.nodeType === 1) {
            walk(ch);
          }
        }
      };
      walk(hlRow);

      let totalLen = 0;
      for (let i = 0; i < nodes.length; i++) totalLen += nodes[i].nodeValue.length;

      if (nodes.length && totalLen > 0) {
        if (!caretRange) caretRange = document.createRange();
        let rect = null;
        if (col < totalLen) {
          let seen = 0;
          for (let i = 0; i < nodes.length; i++) {
            const nd = nodes[i];
            const nl = nd.nodeValue.length;
            if (col < seen + nl) {
              const off = col - seen;
              const code = nd.nodeValue.charCodeAt(off);
              const step = (code >= 0xD800 && code <= 0xDBFF && off + 1 < nl) ? 2 : 1;
              try {
                caretRange.setStart(nd, off);
                caretRange.setEnd(nd, off + step);
                const rects = caretRange.getClientRects();
                if (rects && rects.length) rect = rects[0];
              } catch (_) {}
              break;
            }
            seen += nl;
          }
          if (rect && rect.height > 0) {
            x = rect.left - stageRect.left;
            if (isWrapped) {
              const wrapIdx = Math.max(0, Math.floor(((rect.top + rect.bottom) * 0.5 - rowRect.top) / lineH));
              y = (rowRect.top - stageRect.top) + wrapIdx * lineH;
            }
          }
        } else {
          // End of logical line: measure right edge of the last character on this line
          const lastNd = nodes[nodes.length - 1];
          const nl = lastNd.nodeValue.length;
          const lastCode = lastNd.nodeValue.charCodeAt(nl - 1);
          const step = (lastCode >= 0xDC00 && lastCode <= 0xDFFF && nl >= 2) ? 2 : 1;
          try {
            caretRange.setStart(lastNd, nl - step);
            caretRange.setEnd(lastNd, nl);
            const rects = caretRange.getClientRects();
            if (rects && rects.length) rect = rects[rects.length - 1];
          } catch (_) {}
          if (rect && rect.height > 0) {
            x = rect.right - stageRect.left;
            if (isWrapped) {
              const wrapIdx = Math.max(0, Math.floor(((rect.top + rect.bottom) * 0.5 - rowRect.top) / lineH));
              y = (rowRect.top - stageRect.top) + wrapIdx * lineH;
            }
          }
        }
      }
    }

    const clampedX = Math.max(2, Math.min(stageRect.width - caretW - 2, x));
    const finalX = snapPx(clampedX);
    const finalY = snapPx(y);
    const posKey = `${ln}:${col}:${finalX}:${finalY}`;
    const moved = posKey !== caretLastPosKey;
    caretLastPosKey = posKey;

    if ((moved || glideShiftY) && caretGlideAnim) { try { caretGlideAnim.cancel(); } catch (_) {} caretGlideAnim = null; }
    caret.style.width = `${caretW}px`;
    caret.style.height = `${caretH}px`;
    caret.style.transform = `translate3d(${finalX}px, ${finalY}px, 0)`;
    const wasVisible = caret.classList.contains('visible');
    caret.classList.add('visible');

    // Start oscillating immediately from phase 0 whenever caret appears or moves (zero freeze delay!)
    if (restartBlink && (moved || !wasVisible)) {
      caret.classList.toggle('blink-alt');
    }
    // Glide caret subtly in sync when lines shift on Enter
    if (glideShiftY && typeof caret.animate === 'function') {
      caretGlideAnim = caret.animate(
        [
          { transform: `translate3d(${finalX}px, ${snapPx(finalY + glideShiftY)}px, 0)` },
          { transform: `translate3d(${finalX}px, ${finalY}px, 0)` },
        ],
        { duration: 45, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' },
      );
      caretGlideAnim.onfinish = () => { caretGlideAnim = null; };
    }
  }

  function updateWebActiveLine(keepSolid = false, skipCaret = false, allowRender = true) {
    const ed = $('code-editor');
    if (!ed) return;
    const val = ed.value || '';
    const pos = Math.max(0, Math.min(val.length, ed.selectionStart || 0));
    const { ln } = getLineColFromOffset(val, pos);
    if (ln !== state.activeLineNum) {
      const prev = state.activeLineNum;
      state.activeLineNum = ln;
      const hl = $('code-highlight');
      const gut = $('code-gutter');
      // O(1) class toggle instead of rebuilding entire syntax DOM on every cursor move!
      if (hl && gut && hl.children.length >= ln && gut.children.length >= ln) {
        if (prev && hl.children[prev - 1]) hl.children[prev - 1].classList.remove('code-line-active');
        if (prev && gut.children[prev - 1]) gut.children[prev - 1].classList.remove('cur-line');
        if (hl.children[ln - 1] && !hl.children[ln - 1].classList.contains('code-line-flash')) {
          hl.children[ln - 1].classList.add('code-line-active');
        }
        if (gut.children[ln - 1]) gut.children[ln - 1].classList.add('cur-line');
      } else if (allowRender) {
        renderWebEditor();
      }
    }
    if (!skipCaret) updateCustomCaret(keepSolid);
  }

  let isCodeZooming = false;
  let isSplitterDragging = false;
  let wrapSyncRaf = 0;
  function syncGutterWrapHeights() {
    if (isCodeZooming || isSplitterDragging || wrapSyncRaf) return;
    wrapSyncRaf = requestAnimationFrame(() => {
      wrapSyncRaf = 0;
      if (isCodeZooming || isSplitterDragging) return;
      const ed = $('code-editor');
      const hl = $('code-highlight');
      const gut = $('code-gutter');
      if (!ed || !hl || !gut || ed.clientWidth <= 0) return;
      if ($('code-shell') && $('code-shell').classList.contains('no-wrap')) {
        const gutKids = gut.children;
        for (let i = 0; i < gutKids.length; i++) if (gutKids[i].style.height) gutKids[i].style.height = '';
        if (typeof window.lncPositionInlineReviewCards === 'function') window.lncPositionInlineReviewCards();
        return;
      }
      const hlKids = hl.children;
      const gutKids = gut.children;
      const count = Math.min(hlKids.length, gutKids.length);
      if (!count) return;
      // Fast estimate of max chars per single visual line so short lines skip layout measurement!
      const innerW = Math.max(120, ed.clientWidth - 20);
      const charW = codeFontSize * 0.605;
      const safeChars = Math.max(16, Math.floor(innerW / charW) - 2);
      const lineH = codeFontSize * 1.52;
      const lines = (ed.value || '').split('\n');
      const updates = [];
      for (let i = 0; i < count; i++) {
        const len = (lines[i] || '').length;
        if (len <= safeChars) {
          if (gutKids[i].style.height) updates.push([i, '']);
        } else {
          const h = hlKids[i].offsetHeight;
          if (h > lineH + 2) updates.push([i, `${h}px`]);
          else if (gutKids[i].style.height) updates.push([i, '']);
        }
      }
      for (let k = 0; k < updates.length; k++) {
        gutKids[updates[k][0]].style.height = updates[k][1];
      }
      if (typeof window.lncPositionInlineReviewCards === 'function') window.lncPositionInlineReviewCards();
      updateCustomCaret(false);
    });
  }
  if (typeof ResizeObserver !== 'undefined' && $('code-stage')) {
    new ResizeObserver(() => { if (!isCodeZooming && !isSplitterDragging) syncGutterWrapHeights(); }).observe($('code-stage'));
  }

  let outlineDebounceTimer = null;
  function scheduleWebOutline() {
    clearTimeout(outlineDebounceTimer);
    outlineDebounceTimer = setTimeout(() => { renderWebOutline(); }, 220);
  }

  let prevRenderedLines = 0;
  let prevRenderedFile = '';
  let preInputScrollTop = null;

  function animateCodeLineShift(hl, gut, deltaLines, activeLn) {
    if (!hl || !gut || !deltaLines || Math.abs(deltaLines) > 3) return 0;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 0;
    const ed = $('code-editor');
    const shell = $('code-shell');
    if (!ed || !shell) return 0;
    const lineH = parseFloat(getComputedStyle(ed).lineHeight) || (codeFontSize * 1.52);
    // Ultra-subtle, fast micro-glide (~20% of line height, max 4px, 45ms) strictly on rows BELOW the split
    const dist = Math.min(4, Math.max(2.5, Math.round(lineH * 0.20 * 2) / 2));
    const shiftY = deltaLines > 0 ? -dist : dist;
    const startIdx = deltaLines > 0 ? Math.max(0, activeLn - 1) : Math.max(0, activeLn);
    const total = hl.children.length;
    if (startIdx >= total) return 0;

    // Only animate rows currently inside the visible viewport (+2 buffer) for locked 120fps on huge docs
    const scrollTop = shell.scrollTop || 0;
    const viewBottom = scrollTop + (shell.clientHeight || 800) + lineH * 2;
    const keyframes = [
      { transform: `translate3d(0, ${shiftY}px, 0)` },
      { transform: 'translate3d(0, 0, 0)' },
    ];
    const animOpts = { duration: 45, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' };
    let animated = 0;
    for (let i = startIdx; i < total && animated < 55; i++) {
      const hlRow = hl.children[i];
      if (!hlRow) break;
      const top = hlRow.offsetTop;
      if (top > viewBottom) break;
      if (top + hlRow.offsetHeight < scrollTop - lineH * 2) continue;
      if (typeof hlRow.animate === 'function') hlRow.animate(keyframes, animOpts);
      const gutRow = gut.children[i];
      if (gutRow && typeof gutRow.animate === 'function') gutRow.animate(keyframes, animOpts);
      animated++;
    }
    return deltaLines > 0 ? shiftY : 0;
  }

  function renderWebEditor(fastSingleLine = false) {
    const ed = $('code-editor');
    const src = ed.value || '';
    const isBib = Boolean(state.activeFile && state.activeFile.toLowerCase().endsWith('.bib'));
    const hl = $('code-highlight');
    const gut = $('code-gutter');
    const srcLines = src.split('\n');
    const n = srcLines.length;
    const curFileKey = state.activeFile || '';
    const lineDelta = (fastSingleLine && prevRenderedFile === curFileKey && prevRenderedLines > 0) ? (n - prevRenderedLines) : 0;

    // 120fps fast path: patch ONLY the single edited line when line count & end-of-line lexer state didn't change!
    if (fastSingleLine && hl && gut && hl.children.length === n && gut.children.length === n && hlLineStates.length === n) {
      const ln = state.activeLineNum || 1;
      const lineTxt = srcLines[ln - 1] || '';
      const hlRow = hl.children[ln - 1];
      const gutRow = gut.children[ln - 1];
      if (hlRow && gutRow) {
        let canPatch = false;
        let html = '';
        if (isBib) {
          html = highlightBibLine(lineTxt);
          canPatch = true;
        } else {
          const prevSt = ln > 1 ? hlLineStates[ln - 2] : { mathMode: null, verbEnv: null };
          const oldEndSt = hlLineStates[ln - 1] || { mathMode: null, verbEnv: null };
          const res = tokenizeLatexLine(lineTxt, prevSt);
          if (res.state.mathMode === oldEndSt.mathMode && res.state.verbEnv === oldEndSt.verbEnv) {
            html = res.html;
            hlLineStates[ln - 1] = res.state;
            canPatch = true;
          }
        }
        if (canPatch) {
          hlRow.innerHTML = html || ' ';
          const lineH = codeFontSize * 1.55;
          const h = hlRow.offsetHeight;
          const prevGutH = gutRow.style.height;
          const nextGutH = h > lineH + 2 ? `${h}px` : '';
          gutRow.style.height = nextGutH;
          if (prevGutH !== nextGutH && typeof window.lncPositionInlineReviewCards === 'function') {
            window.lncPositionInlineReviewCards();
          }
          prevRenderedLines = n;
          prevRenderedFile = curFileKey;
          scheduleWebOutline();
          scheduleWordPageCount();
          updateCustomCaret(true);
          return;
        }
      }
    }

    const shellForLock = $('code-shell');
    const lockedScrollTop = (fastSingleLine && preInputScrollTop !== null)
      ? preInputScrollTop
      : (shellForLock ? shellForLock.scrollTop : 0);
    hl.innerHTML = highlightLatex(src, state.jumpHighlightLine, state.activeLineNum, isBib);
    const errMap = state.compileErrors instanceof Map ? state.compileErrors : null;
    const curFile = state.activeFile || '';
    const g = [];
    let dispNum = 1;
    const foldTotal = (id, fallbackCnt = 0, depth = 0) => {
      const ent = state.foldedBlocks instanceof Map ? state.foldedBlocks.get(id) : null;
      if (!ent || depth > 12) return fallbackCnt;
      let t = ent.lineCount || fallbackCnt || 0;
      for (const mm of String(ent.hidden || '').matchAll(/% ▸\[FOLD:(f\d+):(\d+)L\]/g)) {
        t += foldTotal(mm[1], parseInt(mm[2], 10) || 0, depth + 1);
      }
      return t;
    };
    const isReviewMode = Boolean($('studio-shell') && $('studio-shell').classList.contains('in-review'));
    const trueLineMap = new Array(n + 1);
    for (let i = 1; i <= n; i++) {
      const lineTxt = srcLines[i - 1] || '';
      const foldM = lineTxt.match(/% ▸\[FOLD:(f\d+):(\d+)L\]\s*$/);
      const isFolded = Boolean(foldM);
      const myNum = dispNum;
      trueLineMap[i] = myNum;
      dispNum += 1 + (foldM ? foldTotal(foldM[1], parseInt(foldM[2], 10) || 0) : 0);
      const isFoldable = !isFolded && isFoldableLatexLine(lineTxt);
      let cls = 'gl';
      if (state.jumpHighlightLine === i) cls += ' active-jump';
      else if (state.activeLineNum === i) cls += ' cur-line';
      if (isFolded) cls += ' is-folded';
      const errMsg = errMap ? errMap.get(`${curFile}:${myNum}`) || errMap.get(`${curFile}:${i}`) || errMap.get(`*:${myNum}`) || errMap.get(`*:${i}`) : '';
      if (errMsg) cls += ' has-err';
      const revMeta = typeof window.lncGetLineReviewMeta === 'function' ? window.lncGetLineReviewMeta(i) : null;
      const hasRev = Boolean(revMeta && revMeta.count > 0);
      if (hasRev) cls += ' has-rev';
      const revBtn = hasRev
        ? `<button type="button" class="rev-gut-dot" data-rev-line="${i}" style="--rev-c:${revMeta.color}" title="${esc(revMeta.title)}">${revMeta.count}</button>`
        : (isReviewMode ? `<button type="button" class="rev-gut-add" data-rev-add-line="${i}" title="+">+</button>` : '');
      const foldBtn = isFolded
        ? `<button type="button" class="fold-btn" data-fold-line="${i}" title="Déplier">▸</button>`
        : (isFoldable ? `<button type="button" class="fold-btn" data-fold-line="${i}" title="Replier">▾</button>` : '');
      g.push(errMsg
        ? `<div class="${cls}" data-line="${i}" data-true-line="${myNum}" data-err-line="${i}" title="${esc(errMsg)}">${revBtn}${foldBtn}${myNum}</div>`
        : `<div class="${cls}" data-line="${i}" data-true-line="${myNum}">${revBtn}${foldBtn}${myNum}</div>`);
    }
    state.trueLineMap = trueLineMap;
    const maxTrueLine = Math.max(1, dispNum - 1);
    const digits = String(Math.max(3, String(maxTrueLine).length));
    if ($('code-shell')) $('code-shell').style.setProperty('--gutter-digits', digits);
    gut.style.setProperty('--gutter-digits', digits);
    gut.innerHTML = g.join('');
    // Lock scroll position so inserting a newline NEVER pushes the top block upward (only the bottom block descends!)
    if (ed && ed.scrollTop) ed.scrollTop = 0;
    if (shellForLock) shellForLock.scrollTop = lockedScrollTop;
    syncGutterWrapHeights();
    syncWebScroll(true);
    prevRenderedLines = n;
    prevRenderedFile = curFileKey;
    const caretGlideY = lineDelta ? animateCodeLineShift(hl, gut, lineDelta, state.activeLineNum || 1) : 0;
    if (fastSingleLine) scheduleWebOutline();
    else renderWebOutline();
    scheduleWordPageCount();
    updateCustomCaret(fastSingleLine, caretGlideY);
  }

  // Native Single-Scroller (#code-shell) — ZERO JS runs on scroll! Gutter, syntax highlight, textarea & remote cursors scroll together on GPU at 120fps!
  const _edEl = $('code-editor');
  const _shellEl = $('code-shell');
  function syncWebScroll() {
    // No-op: #code-shell is the single native GPU scroll container for gutter + highlight + textarea!
  }
  function ensureCaretVisible(bottomPad = 28) {
    const ed = _edEl || $('code-editor');
    const shell = _shellEl || $('code-shell');
    const hl = $('code-highlight');
    if (ed) {
      if (ed.scrollTop) ed.scrollTop = 0;
      if (ed.scrollLeft) ed.scrollLeft = 0;
    }
    const ln = state.activeLineNum || 1;
    if (!shell || !hl || !hl.children[ln - 1]) return;
    const row = hl.children[ln - 1];
    const top = row.offsetTop;
    const bot = top + row.offsetHeight;
    const topPad = 24;
    if (top < shell.scrollTop + topPad) shell.scrollTop = Math.max(0, top - topPad);
    else if (bot > shell.scrollTop + shell.clientHeight - bottomPad) shell.scrollTop = Math.max(0, bot - shell.clientHeight + bottomPad);
    if (ed && shell.scrollWidth > shell.clientWidth) {
      const pos = ed.selectionStart || 0;
      const lineStart = ed.value.lastIndexOf('\n', pos - 1) + 1;
      const colPx = 10 + (pos - lineStart) * (codeFontSize * 0.605);
      const gutW = $('code-gutter') ? $('code-gutter').offsetWidth : 44;
      const visW = Math.max(80, shell.clientWidth - gutW);
      if (colPx < shell.scrollLeft + 24) shell.scrollLeft = Math.max(0, Math.round(colPx - 24));
      else if (colPx > shell.scrollLeft + visW - 24) shell.scrollLeft = Math.max(0, Math.round(colPx - visW + 24));
    }
  }
  function lineIndexFromClientY(clientY) {
    const hl = $('code-highlight');
    if (!hl || !hl.children.length) return -1;
    const rect = hl.getBoundingClientRect();
    const relY = clientY - rect.top;
    if (relY < 0 || relY > rect.height) return -1;
    const kids = hl.children;
    let lo = 0, hi = kids.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const top = kids[mid].offsetTop;
      const bot = top + kids[mid].offsetHeight;
      if (relY < top) hi = mid - 1;
      else if (relY >= bot) lo = mid + 1;
      else return mid;
    }
    return Math.max(0, Math.min(kids.length - 1, hi));
  }

  // Unified Editor Theme Switcher (Code AND Visual ALWAYS share the exact same light/dark mode!)
  let bootDone = false;
  setTimeout(() => { bootDone = true; }, 0);
  let wordWrapOn = (() => { try { return localStorage.getItem('latexnc_web_word_wrap') !== '0'; } catch (_) { return true; } })();
  function applyWordWrap(on) {
    wordWrapOn = Boolean(on);
    const shell = $('code-shell');
    if (shell) shell.classList.toggle('no-wrap', !wordWrapOn);
    const btn = $('btn-wordwrap-toggle');
    if (btn) btn.classList.toggle('on', wordWrapOn);
    try { localStorage.setItem('latexnc_web_word_wrap', wordWrapOn ? '1' : '0'); } catch (_) {}
    if (!bootDone) return;
    syncGutterWrapHeights();
    syncWebScroll(true);
  }
  function applyEditorTheme(themeName) {
    const t = themeName === 'dark' ? 'dark' : 'light';
    const shell = $('code-shell');
    if (shell) {
      shell.className = `code-shell ed-theme-${t}${wordWrapOn ? '' : ' no-wrap'}`;
    }
    const vis = $('visual-editor');
    if (vis) {
      vis.classList.remove('ed-theme-light', 'ed-theme-dark');
      vis.classList.add(`ed-theme-${t}`);
    }
    const split = $('ed-body-split');
    if (split) {
      split.classList.remove('ed-theme-light', 'ed-theme-dark');
      split.classList.add(`ed-theme-${t}`);
    }
    if ($('ed-theme-sel')) $('ed-theme-sel').value = t;
    try { localStorage.setItem('latexnc_web_ed_theme', t); } catch (_) {}
  }
  applyEditorTheme((() => { try { return localStorage.getItem('latexnc_web_ed_theme') || 'light'; } catch (_) { return 'light'; } })());
  applyWordWrap(wordWrapOn);
  if ($('ed-theme-sel')) $('ed-theme-sel').onchange = (e) => applyEditorTheme(e.target.value);
  if ($('btn-wordwrap-toggle')) $('btn-wordwrap-toggle').onclick = () => applyWordWrap(!wordWrapOn);

