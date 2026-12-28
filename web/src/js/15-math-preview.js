  // --- Overleaf Math Preview (Self-Hosted MathJax 3 SVG, Hover + Cursor, Custom Macros) ---
  (() => {
    const MATH_ENVS = new Set(['equation','equation*','align','align*','alignat','alignat*','flalign','flalign*','gather','gather*','multline','multline*','eqnarray','eqnarray*','split','math','displaymath']);
    const VERB_ENVS = new Set(['verbatim','verbatim*','lstlisting','minted','comment','Verbatim']);
    const getMathI18n = () => (document.documentElement.lang === 'en'
      ? { label: 'Math preview', on: 'enabled', off: 'disabled', tooLong: 'Math too long to preview', err: 'Math syntax error', loading: 'Rendering equation…' }
      : { label: 'Aperçu math', on: 'activé', off: 'désactivé', tooLong: 'Formule trop longue pour l’aperçu', err: 'Erreur de syntaxe LaTeX', loading: 'Rendu de l’équation…' });
    const I18N = new Proxy({}, { get: (_, k) => getMathI18n()[k] });

    const tip = $('math-preview-tip');
    const togBtn = $('btn-math-preview-toggle');
    const ed = $('code-editor');
    let enabled = (() => { try { return localStorage.getItem('latexnc_math_preview') !== '0'; } catch (_) { return true; } })();
    let mjPromise = null;
    let renderSeq = 0;
    let hoverTimer = null;
    let hideTimer = null;
    let pointerInTip = false;
    let activeKey = '';
    const svgCache = new Map();
    let cachedMacros = { hash: '0', macros: {}, preambleSig: '' };

    function syncToggleUi() {
      if (!togBtn) return;
      togBtn.classList.toggle('on', enabled);
      togBtn.title = `${I18N.label} : ${enabled ? I18N.on : I18N.off}`;
    }
    syncToggleUi();
    if (togBtn) {
      togBtn.onclick = () => {
        enabled = !enabled;
        try { localStorage.setItem('latexnc_math_preview', enabled ? '1' : '0'); } catch (_) {}
        syncToggleUi();
        if (!enabled) hideMathTip();
      };
    }

    function isEsc(s, i) { let b = 0; for (let k = i - 1; k >= 0 && s[k] === '\\'; k--) b++; return (b % 2) === 1; }
    function readGrp(s, i) {
      if (s[i] !== '{') return null;
      let d = 0;
      for (let k = i; k < s.length; k++) {
        if (s[k] === '\\') { k++; continue; }
        if (s[k] === '{') d++;
        else if (s[k] === '}') { d--; if (d === 0) return { content: s.slice(i + 1, k), end: k + 1 }; }
      }
      return null;
    }

    function scanMathRanges(src) {
      const ranges = [];
      const len = src.length;
      let i = 0;
      while (i < len) {
        const c = src[i];
        if (c === '%' && !isEsc(src, i)) { const nl = src.indexOf('\n', i); i = nl < 0 ? len : nl + 1; continue; }
        if (c === '\\') {
          if (i + 1 < len && (src[i + 1] === '$' || src[i + 1] === '%' || src[i + 1] === '\\')) { i += 2; continue; }
          if (src.startsWith('\\verb', i) && i + 5 < len && !/[a-zA-Z]/.test(src[i + 5])) {
            let p = i + 5; if (src[p] === '*') p++;
            if (p < len && src[p] !== '\n') { const e = src.indexOf(src[p], p + 1); i = e < 0 ? len : e + 1; continue; }
          }
          if (src[i + 1] === '(' || src[i + 1] === '[') {
            const disp = src[i + 1] === '[';
            const closeCh = disp ? ']' : ')';
            let p = i + 2, end = -1;
            while (p < len) {
              if (src[p] === '%' && !isEsc(src, p)) { const nl = src.indexOf('\n', p); p = nl < 0 ? len : nl + 1; continue; }
              if (src[p] === '\\' && src[p + 1] === closeCh && !isEsc(src, p)) { end = p + 2; break; }
              p++;
            }
            if (end !== -1) { ranges.push({ from: i, to: end, display: disp, envName: null, content: src.slice(i + 2, end - 2) }); i = end; continue; }
            i += 2; continue;
          }
          if (src.startsWith('\\begin{', i)) {
            const g = readGrp(src, i + 6);
            if (g) {
              const env = g.content.trim();
              if (VERB_ENVS.has(env)) { const ei = src.indexOf(`\\end{${env}}`, g.end); i = ei < 0 ? len : ei + env.length + 6; continue; }
              if (MATH_ENVS.has(env)) {
                let p = g.end, d = 1, end = -1;
                while (p < len) {
                  if (src[p] === '%' && !isEsc(src, p)) { const nl = src.indexOf('\n', p); p = nl < 0 ? len : nl + 1; continue; }
                  if (src.startsWith('\\begin{', p) && !isEsc(src, p)) { const ig = readGrp(src, p + 6); if (ig && ig.content.trim() === env) { d++; p = ig.end; continue; } }
                  if (src.startsWith('\\end{', p) && !isEsc(src, p)) { const ig = readGrp(src, p + 4); if (ig && ig.content.trim() === env) { d--; p = ig.end; if (d === 0) { end = p; break; } continue; } }
                  p++;
                }
                if (end !== -1) { ranges.push({ from: i, to: end, display: env !== 'math', envName: env, content: src.slice(i, end) }); i = end; continue; }
                i = g.end; continue;
              }
            }
          }
          i++; continue;
        }
        if (c === '$' && !isEsc(src, i)) {
          if (src[i + 1] === '$') {
            let p = i + 2, end = -1;
            while (p < len) {
              if (src[p] === '%' && !isEsc(src, p)) { const nl = src.indexOf('\n', p); p = nl < 0 ? len : nl + 1; continue; }
              if (src[p] === '$' && src[p + 1] === '$' && !isEsc(src, p)) { end = p + 2; break; }
              p++;
            }
            if (end > i + 4) { ranges.push({ from: i, to: end, display: true, envName: null, content: src.slice(i + 2, end - 2) }); i = end; continue; }
            i += 2; continue;
          } else {
            let p = i + 1, end = -1;
            while (p < len) {
              if (src[p] === '%' && !isEsc(src, p)) { const nl = src.indexOf('\n', p); p = nl < 0 ? len : nl + 1; continue; }
              if (src[p] === '\n' && src[p + 1] === '\n') break;
              if (src[p] === '$' && !isEsc(src, p)) { if (src[p + 1] === '$') break; end = p + 1; break; }
              p++;
            }
            if (end > i + 2) { ranges.push({ from: i, to: end, display: false, envName: null, content: src.slice(i + 1, end - 1) }); i = end; continue; }
          }
        }
        i++;
      }
      return ranges;
    }

    function extractMacrosCached() {
      const parts = [ed.value || ''];
      for (const [p, c] of state.fileCache.entries()) {
        if (p !== state.activeFile && /\.(?:tex|sty|cls)$/i.test(p) && c && c.text) parts.push(c.text.slice(0, 12000));
      }
      const sig = parts.map((s) => s.slice(0, 4000)).join('\0');
      if (sig === cachedMacros.preambleSig) return cachedMacros;
      const clean = parts.join('\n').replace(/\r\n/g, '\n').split('\n').map((l) => {
        for (let j = 0; j < l.length; j++) if (l[j] === '%' && !isEsc(l, j)) return l.slice(0, j);
        return l;
      }).join('\n');
      const macros = {};
      const cmdRe = /\\(?:new|renew|provide)command\*?\s*(?:\{\\([a-zA-Z@]+)\}|\\([a-zA-Z@]+))\s*(?:\[(\d+)\])?(?:\[([^\]]*)\])?\s*\{/g;
      let m;
      while ((m = cmdRe.exec(clean)) !== null) {
        const nm = m[1] || m[2], argc = m[3] ? parseInt(m[3], 10) : 0, opt = m[4];
        const b = readGrp(clean, m.index + m[0].length - 1);
        if (nm && b) macros[nm] = opt !== undefined ? [b.content, argc, opt] : argc > 0 ? [b.content, argc] : b.content;
      }
      const opRe = /\\DeclareMathOperator(\*?)\s*(?:\{\\([a-zA-Z@]+)\}|\\([a-zA-Z@]+))\s*\{/g;
      while ((m = opRe.exec(clean)) !== null) {
        const nm = m[2] || m[3], b = readGrp(clean, m.index + m[0].length - 1);
        if (nm && b) macros[nm] = m[1] === '*' ? `\\operatorname*{${b.content}}` : `\\operatorname{${b.content}}`;
      }
      const defRe = /\\def\\([a-zA-Z@]+)((?:#\d)*)\s*\{/g;
      while ((m = defRe.exec(clean)) !== null) {
        const argc = (m[2].match(/#\d/g) || []).length, b = readGrp(clean, m.index + m[0].length - 1);
        if (b) macros[m[1]] = argc > 0 ? [b.content, argc] : b.content;
      }
      const s = JSON.stringify(macros);
      let h = 2166136261;
      for (let k = 0; k < s.length; k++) { h ^= s.charCodeAt(k); h = Math.imul(h, 16777619); }
      cachedMacros = { hash: (h >>> 0).toString(36), macros, preambleSig: sig };
      return cachedMacros;
    }

    function loadSelfHostedMathJax() {
      if (window.MathJax && window.MathJax.tex2svgPromise) return Promise.resolve(window.MathJax);
      if (mjPromise) return mjPromise;
      window.MathJax = {
        tex: {
          packages: ['base','ams','boldsymbol','cancel','color','newcommand','physics','braket','mathtools','noundefined','noerrors'],
          formatError: (_jax, err) => { throw err; },
        },
        options: { enableMenu: false },
        svg: { fontCache: 'none' },
        startup: { typeset: false },
      };
      mjPromise = new Promise((resolve, reject) => {
        const sc = document.createElement('script');
        sc.src = './vendor/tex-svg-full.js';
        sc.async = true;
        sc.onload = () => {
          const ready = window.MathJax && window.MathJax.startup && window.MathJax.startup.promise;
          if (ready) ready.then(() => resolve(window.MathJax)).catch(reject);
          else resolve(window.MathJax);
        };
        sc.onerror = () => { mjPromise = null; reject(new Error('MathJax bundle indisponible')); };
        document.head.appendChild(sc);
      });
      return mjPromise;
    }

    // Shared MathJax SVG renderer for Visual Editor (dependency-filtered macros + safe fallback without macros!)
    const NON_MATH_MACRO_RE = /\\(?:includegraphics|vspace|hspace|setlength|definecolor|pagestyle|usetheme|setbeamertemplate|title|author|date|section|chapter|subsection|usepackage|documentclass|input|include|bibliography|href|url|caption|label|begin\{(?:figure|table|frame|tikzpicture|document|center|minipage)\})/;
    function buildSafeMacroPrefix(tex, macros) {
      if (!macros || !tex) return '';
      const needed = new Set();
      const scanRefs = (str) => {
        const matches = str.match(/\\([a-zA-Z]+)/g) || [];
        const newly = [];
        for (const m of matches) {
          const name = m.slice(1);
          if (Object.prototype.hasOwnProperty.call(macros, name) && !needed.has(name)) {
            const val = macros[name];
            const body = typeof val === 'string' ? val : (Array.isArray(val) ? String(val[0] || '') : '');
            if (!body || NON_MATH_MACRO_RE.test(body) || name.includes('@')) continue;
            needed.add(name);
            newly.push(body);
          }
        }
        return newly;
      };
      let frontier = scanRefs(tex);
      for (let hop = 0; hop < 3 && frontier.length; hop++) {
        const next = [];
        for (const b of frontier) next.push(...scanRefs(b));
        frontier = next;
      }
      let out = '';
      for (const k of needed) {
        const v = macros[k];
        if (typeof v === 'string') out += `\\providecommand{\\${k}}{${v}}`;
        else if (Array.isArray(v)) {
          if (v.length === 3) out += `\\providecommand{\\${k}}[${v[1]}][${v[2]}]{${v[0]}}`;
          else out += `\\providecommand{\\${k}}[${v[1]}]{${v[0]}}`;
        }
      }
      return out;
    }

    // Strict allowlist SVG sanitizer for MathJax output (blocks <script>, <foreignObject>, <animate>, <set>, <style>, <a>, <image>, on*, external href, CSS url())
    const ALLOWED_MATH_SVG_TAGS = new Set([
      'svg', 'g', 'path', 'rect', 'line', 'circle', 'ellipse', 'polygon', 'polyline',
      'defs', 'use', 'text', 'tspan', 'clippath', 'mask', 'symbol', 'title', 'desc',
    ]);
    function sanitizeMathSvg(svgEl) {
      if (!svgEl || !svgEl.cloneNode) return '';
      const clone = svgEl.cloneNode(true);
      if (String(clone.tagName || '').toLowerCase() !== 'svg') return '';
      const allNodes = Array.from(clone.querySelectorAll('*'));
      for (const el of allNodes) {
        const tag = String(el.tagName || '').toLowerCase();
        if (!ALLOWED_MATH_SVG_TAGS.has(tag)) {
          el.remove();
        }
      }
      const walk = [clone, ...clone.querySelectorAll('*')];
      for (const el of walk) {
        const tag = String(el.tagName || '').toLowerCase();
        for (const attr of Array.from(el.attributes || [])) {
          const name = attr.name.toLowerCase();
          const val = String(attr.value || '').trim();
          if (name.startsWith('on') || name === 'src' || name === 'srcdoc' || name === 'formaction' || name === 'action') {
            el.removeAttribute(attr.name);
          } else if (name === 'href' || name === 'xlink:href') {
            if (tag !== 'use' || !/^#[A-Za-z0-9_.:-]+$/.test(val)) {
              el.removeAttribute(attr.name);
            }
          } else if (name === 'style') {
            if (/url\s*\(|expression\s*\(|@import|javascript:|data:/i.test(val)) {
              el.removeAttribute(attr.name);
            }
          }
        }
      }
      return clone.outerHTML;
    }

    function normalizeMathTexForCache(rawTex) {
      let tex = String(rawTex || '').replace(/\r\n/g, '\n').split('\n').map((l) => {
        for (let j = 0; j < l.length; j++) if (l[j] === '%' && !isEsc(l, j)) return l.slice(0, j);
        return l;
      }).join('\n')
        .replace(/\\label\s*\{[^{}]*\}/g, '')
        .replace(/\\(?:nonumber|notag)\b/g, '')
        .trim();
      if (/^\\begin\{(equation|displaymath|math)\*?\}/.test(tex)) {
        tex = tex.replace(/^\\begin\{(?:equation|displaymath|math)\*?\}/, '').replace(/\\end\{(?:equation|displaymath|math)\*?\}\s*$/, '').trim();
      }
      return tex;
    }

    window.lncGetCachedMathSvg = (rawTex, display = false) => {
      const tex = normalizeMathTexForCache(rawTex);
      if (!tex) return '';
      const { hash } = extractMacrosCached();
      const cacheKey = `vis|${tex}|${hash}|${display ? 1 : 0}`;
      return svgCache.get(cacheKey) || '';
    };

    window.lncRenderMathSvg = async (rawTex, display = false) => {
      const tex = normalizeMathTexForCache(rawTex);
      if (!tex) return '';
      const { macros, hash } = extractMacrosCached();
      const cacheKey = `vis|${tex}|${hash}|${display ? 1 : 0}`;
      if (svgCache.has(cacheKey)) return svgCache.get(cacheKey);
      const MJ = await loadSelfHostedMathJax();
      const macroPrefix = buildSafeMacroPrefix(tex, macros);
      const tryRender = async (input) => {
        const node = await MJ.tex2svgPromise(input, { display: Boolean(display) });
        const hasErr = Boolean(node.querySelector && node.querySelector('[data-mml-node="merror"]'));
        const svgEl = node.querySelector && node.querySelector('svg');
        return { hasErr, svgHtml: svgEl ? sanitizeMathSvg(svgEl) : '' };
      };
      let res = null;
      if (macroPrefix) {
        try {
          res = await tryRender(`${macroPrefix}${tex}`);
          if (res.hasErr) res = null;
        } catch (_) { res = null; }
      }
      if (!res) {
        try { res = await tryRender(tex); } catch (_) { res = { hasErr: true, svgHtml: '' }; }
      }
      const html = (!res.hasErr && res.svgHtml)
        ? res.svgHtml
        : `<span class="math-err">${esc(tex)}</span>`;
      if (svgCache.size > 320) svgCache.delete(svgCache.keys().next().value);
      svgCache.set(cacheKey, html);
      return html;
    };

    function hideMathTip() {
      clearTimeout(hoverTimer); clearTimeout(hideTimer);
      tip.classList.remove('open');
      activeKey = '';
    }

    function positionMathTip(lineIndex, colIndex) {
      const stageRect = $('code-stage').getBoundingClientRect();
      const lineH = parseFloat(getComputedStyle(ed).lineHeight) || (codeFontSize * 1.52);
      const charW = measureMonoCharWidth();
      const hlKid = $('code-highlight') && $('code-highlight').children[lineIndex];
      const anchorX = stageRect.left + 10 + Math.max(0, colIndex) * charW;
      const lineTop = stageRect.top + (hlKid ? hlKid.offsetTop : 8 + lineIndex * lineH);
      const lineBot = lineTop + lineH;
      tip.style.visibility = 'hidden';
      tip.classList.add('open');
      const tw = tip.offsetWidth || 260, th = tip.offsetHeight || 60;
      let top = lineBot + 8;
      if (top + th > window.innerHeight - 12 && lineTop - th - 8 > 8) top = lineTop - th - 8;
      top = Math.max(8, Math.min(window.innerHeight - th - 8, top));
      const left = Math.max(12, Math.min(window.innerWidth - tw - 12, anchorX));
      tip.style.left = `${Math.round(left)}px`;
      tip.style.top = `${Math.round(top)}px`;
      tip.style.visibility = 'visible';
    }

    async function showMathForRange(range) {
      if (!enabled || !state.activeFile || !state.activeFile.toLowerCase().endsWith('.tex')) { hideMathTip(); return; }
      if (!range) { hideMathTip(); return; }
      const src = ed.value;
      const pre = src.slice(0, range.to).split('\n');
      const endLineIdx = pre.length - 1;
      const startCol = src.slice(0, range.from).split('\n').pop().length;

      if (range.content.length > 5000) {
        tip.innerHTML = `<span class="math-err">${esc(I18N.tooLong)}</span>`;
        positionMathTip(endLineIdx, startCol);
        return;
      }
      let tex = range.content.replace(/\r\n/g, '\n').split('\n').map((l) => {
        for (let j = 0; j < l.length; j++) if (l[j] === '%' && !isEsc(l, j)) return l.slice(0, j);
        return l;
      }).join('\n').replace(/\\label\s*\{[^{}]*\}/g, '');
      if (range.envName === 'math') tex = tex.replace(/^\\begin\{math\}/, '').replace(/\\end\{math\}$/, '');
      if (range.envName === 'displaymath') tex = tex.replace(/^\\begin\{displaymath\}/, '').replace(/\\end\{displaymath\}$/, '');
      tex = tex.trim();
      if (!tex) { hideMathTip(); return; }

      const { macros, hash } = extractMacrosCached();
      const themeKey = $('code-shell').className;
      const cacheKey = `${tex}|${hash}|${range.display ? 1 : 0}|${themeKey}`;
      if (activeKey === cacheKey && tip.classList.contains('open')) {
        positionMathTip(endLineIdx, startCol);
        return;
      }
      activeKey = cacheKey;
      tip.setAttribute('aria-label', tex);

      if (svgCache.has(cacheKey)) {
        tip.innerHTML = svgCache.get(cacheKey);
        positionMathTip(endLineIdx, startCol);
        return;
      }

      const seq = ++renderSeq;
      if (!tip.classList.contains('open')) {
        tip.innerHTML = `<span class="math-loading">${esc(I18N.loading)}</span>`;
        positionMathTip(endLineIdx, startCol);
      }

      try {
        const MJ = await loadSelfHostedMathJax();
        if (seq !== renderSeq) return;
        // Inject custom macros preamble safely via \def-compatible MathJax macros or inline prefix
        let macroPrefix = '';
        for (const [k, v] of Object.entries(macros)) {
          if (typeof v === 'string') macroPrefix += `\\providecommand{\\${k}}{${v}}`;
          else if (Array.isArray(v)) {
            if (v.length === 3) macroPrefix += `\\providecommand{\\${k}}[${v[1]}][${v[2]}]{${v[0]}}`;
            else macroPrefix += `\\providecommand{\\${k}}[${v[1]}]{${v[0]}}`;
          }
        }
        const fullTex = macroPrefix ? `${macroPrefix}${tex}` : tex;
        const node = await MJ.tex2svgPromise(fullTex, { display: range.display });
        if (seq !== renderSeq) return;
        const hasErr = node.querySelector && node.querySelector('[data-mml-node="merror"]');
        const svgEl = node.querySelector && node.querySelector('svg');
        const html = hasErr
          ? `<span class="math-err">${esc(I18N.err)}: ${esc(hasErr.textContent || '')}</span>`
          : (svgEl ? sanitizeMathSvg(svgEl) : `<span class="math-err">${esc(tex)}</span>`);
        if (svgCache.size > 150) svgCache.delete(svgCache.keys().next().value);
        svgCache.set(cacheKey, html);
        tip.innerHTML = html;
        positionMathTip(endLineIdx, startCol);
      } catch (err) {
        if (seq !== renderSeq) return;
        tip.innerHTML = `<span class="math-err">${esc(I18N.err)} : ${esc(err && err.message ? err.message : '')}</span>`;
        positionMathTip(endLineIdx, startCol);
      }
    }

    function offsetFromMouse(ev) {
      const rect = ed.getBoundingClientRect();
      const charW = measureMonoCharWidth();
      const lineIdx = lineIndexFromClientY(ev.clientY);
      const colIdx = Math.floor((ev.clientX - rect.left - 10) / charW);
      const lines = ed.value.split('\n');
      if (lineIdx < 0 || lineIdx >= lines.length || colIdx < 0) return -1;
      let off = 0;
      for (let i = 0; i < lineIdx; i++) off += lines[i].length + 1;
      return off + Math.min(lines[lineIdx].length, colIdx);
    }

    // Hover-only math preview: hide immediately on click, typing, or keyboard navigation so editing stays unobstructed
    ed.addEventListener('input', hideMathTip);
    ed.addEventListener('mousedown', hideMathTip);
    ed.addEventListener('click', hideMathTip);
    ed.addEventListener('keydown', hideMathTip);
    ed.addEventListener('blur', () => { hideTimer = setTimeout(() => { if (!pointerInTip) hideMathTip(); }, 180); });
    if ($('code-shell')) $('code-shell').addEventListener('scroll', () => { if (tip.classList.contains('open')) hideMathTip(); }, { passive: true });
    ed.addEventListener('contextmenu', hideMathTip);
    ed.addEventListener('mousemove', (ev) => {
      if (!enabled || ev.buttons || isCodeZooming) { hideMathTip(); return; }
      clearTimeout(hoverTimer);
      clearTimeout(hideTimer);
      hoverTimer = setTimeout(() => {
        const off = offsetFromMouse(ev);
        if (off < 0) return;
        const hit = scanMathRanges(ed.value).find((r) => off >= r.from && off <= r.to);
        if (hit) showMathForRange(hit);
        else if (!pointerInTip && document.activeElement !== ed) hideMathTip();
      }, 300);
    }, { passive: true });
    ed.addEventListener('mouseleave', () => {
      clearTimeout(hoverTimer);
      hideTimer = setTimeout(() => { if (!pointerInTip && document.activeElement !== ed) hideMathTip(); }, 220);
    });
    tip.addEventListener('mouseenter', () => { pointerInTip = true; clearTimeout(hideTimer); });
    tip.addEventListener('mouseleave', () => {
      pointerInTip = false;
      hideTimer = setTimeout(() => { if (document.activeElement !== ed) hideMathTip(); }, 220);
    });
    window.addEventListener('resize', hideMathTip);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideMathTip(); });
  })();

