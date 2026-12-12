'use strict';

const VERBATIM_ENVS = new Set(['verbatim', 'verbatim*', 'lstlisting', 'minted', 'comment', 'Verbatim']);

const MATH_ENVS = new Set([
  'equation', 'equation*',
  'align', 'align*',
  'alignat', 'alignat*',
  'flalign', 'flalign*',
  'gather', 'gather*',
  'multline', 'multline*',
  'eqnarray', 'eqnarray*',
  'split', 'math', 'displaymath',
]);

const INLINE_ENVS = new Set(['math']);
const MAX_MATH_PREVIEW_CHARS = 5000;

function isEscaped(src, idx) {
  let bs = 0;
  for (let i = idx - 1; i >= 0 && src[i] === '\\'; i--) bs++;
  return (bs % 2) === 1;
}

function readBalancedGroup(src, startIdx, openCh = '{', closeCh = '}') {
  if (src[startIdx] !== openCh) return null;
  let depth = 0;
  for (let i = startIdx; i < src.length; i++) {
    const ch = src[i];
    if (ch === '\\') { i++; continue; }
    if (ch === openCh) depth++;
    else if (ch === closeCh) {
      depth--;
      if (depth === 0) return { content: src.slice(startIdx + 1, i), end: i + 1 };
    }
  }
  return null;
}

/**
 * Lexical state-machine scanner for LaTeX math ranges.
 * Skips comments, \verb|...|, verbatim/lstlisting/minted blocks, and escaped \$.
 * Returns outermost balanced math ranges sorted by `from`.
 */
function findMathRanges(source) {
  const src = String(source || '');
  const len = src.length;
  const ranges = [];
  let i = 0;

  while (i < len) {
    const ch = src[i];

    // 1. Line comment (% ... \n)
    if (ch === '%' && !isEscaped(src, i)) {
      const nl = src.indexOf('\n', i);
      i = nl === -1 ? len : nl + 1;
      continue;
    }

    // 2. Backslash constructs: \verb, \begin{...}, \(, \[
    if (ch === '\\') {
      // Escaped \$ or \\ or \%
      if (i + 1 < len && (src[i + 1] === '$' || src[i + 1] === '%' || src[i + 1] === '\\')) {
        i += 2;
        continue;
      }

      // \verb|...| or \verb*|...|
      if (src.startsWith('\\verb', i) && (i + 5 < len) && !/[a-zA-Z]/.test(src[i + 5])) {
        let p = i + 5;
        if (src[p] === '*') p++;
        if (p < len && src[p] !== '\n') {
          const delim = src[p];
          const end = src.indexOf(delim, p + 1);
          i = end === -1 ? len : end + 1;
          continue;
        }
      }

      // Inline \( ... \)
      if (src[i + 1] === '(') {
        const start = i;
        let p = i + 2;
        let foundEnd = -1;
        while (p < len) {
          if (src[p] === '%' && !isEscaped(src, p)) {
            const nl = src.indexOf('\n', p);
            p = nl === -1 ? len : nl + 1;
            continue;
          }
          if (src[p] === '\\' && src[p + 1] === ')' && !isEscaped(src, p)) {
            foundEnd = p + 2;
            break;
          }
          p++;
        }
        if (foundEnd !== -1) {
          ranges.push({
            from: start,
            to: foundEnd,
            display: false,
            envName: null,
            raw: src.slice(start, foundEnd),
            content: src.slice(start + 2, foundEnd - 2),
          });
          i = foundEnd;
          continue;
        }
        i += 2;
        continue;
      }

      // Display \[ ... \]
      if (src[i + 1] === '[') {
        const start = i;
        let p = i + 2;
        let foundEnd = -1;
        while (p < len) {
          if (src[p] === '%' && !isEscaped(src, p)) {
            const nl = src.indexOf('\n', p);
            p = nl === -1 ? len : nl + 1;
            continue;
          }
          if (src[p] === '\\' && src[p + 1] === ']' && !isEscaped(src, p)) {
            foundEnd = p + 2;
            break;
          }
          p++;
        }
        if (foundEnd !== -1) {
          ranges.push({
            from: start,
            to: foundEnd,
            display: true,
            envName: null,
            raw: src.slice(start, foundEnd),
            content: src.slice(start + 2, foundEnd - 2),
          });
          i = foundEnd;
          continue;
        }
        i += 2;
        continue;
      }

      // \begin{env}
      if (src.startsWith('\\begin{', i)) {
        const grp = readBalancedGroup(src, i + 6, '{', '}');
        if (grp) {
          const envName = grp.content.trim();
          if (VERBATIM_ENVS.has(envName)) {
            const endTag = `\\end{${envName}}`;
            const endIdx = src.indexOf(endTag, grp.end);
            i = endIdx === -1 ? len : endIdx + endTag.length;
            continue;
          }
          if (MATH_ENVS.has(envName)) {
            const start = i;
            let p = grp.end;
            let depth = 1;
            let foundEnd = -1;
            while (p < len) {
              if (src[p] === '%' && !isEscaped(src, p)) {
                const nl = src.indexOf('\n', p);
                p = nl === -1 ? len : nl + 1;
                continue;
              }
              if (src.startsWith('\\begin{', p) && !isEscaped(src, p)) {
                const inner = readBalancedGroup(src, p + 6, '{', '}');
                if (inner && inner.content.trim() === envName) { depth++; p = inner.end; continue; }
              }
              if (src.startsWith('\\end{', p) && !isEscaped(src, p)) {
                const inner = readBalancedGroup(src, p + 4, '{', '}');
                if (inner && inner.content.trim() === envName) {
                  depth--;
                  p = inner.end;
                  if (depth === 0) { foundEnd = p; break; }
                  continue;
                }
              }
              p++;
            }
            if (foundEnd !== -1) {
              const raw = src.slice(start, foundEnd);
              ranges.push({
                from: start,
                to: foundEnd,
                display: !INLINE_ENVS.has(envName),
                envName,
                raw,
                content: raw,
              });
              i = foundEnd;
              continue;
            }
            i = grp.end;
            continue;
          }
        }
      }
      i++;
      continue;
    }

    // 3. Dollar math: $$...$$ or $...$
    if (ch === '$' && !isEscaped(src, i)) {
      if (src[i + 1] === '$') {
        const start = i;
        let p = i + 2;
        let foundEnd = -1;
        while (p < len) {
          if (src[p] === '%' && !isEscaped(src, p)) {
            const nl = src.indexOf('\n', p);
            p = nl === -1 ? len : nl + 1;
            continue;
          }
          if (src[p] === '$' && src[p + 1] === '$' && !isEscaped(src, p)) {
            foundEnd = p + 2;
            break;
          }
          p++;
        }
        if (foundEnd !== -1 && foundEnd > start + 4) {
          ranges.push({
            from: start,
            to: foundEnd,
            display: true,
            envName: null,
            raw: src.slice(start, foundEnd),
            content: src.slice(start + 2, foundEnd - 2),
          });
          i = foundEnd;
          continue;
        }
        i += 2;
        continue;
      } else {
        const start = i;
        let p = i + 1;
        let foundEnd = -1;
        let blankLines = 0;
        while (p < len) {
          if (src[p] === '%' && !isEscaped(src, p)) {
            const nl = src.indexOf('\n', p);
            p = nl === -1 ? len : nl + 1;
            continue;
          }
          if (src[p] === '\n' && src[p + 1] === '\n') {
            blankLines++;
            if (blankLines >= 1) break; // Unclosed inline $ across paragraph break
          }
          if (src[p] === '$' && !isEscaped(src, p)) {
            if (src[p + 1] === '$') break; // Mismatched $...$$
            foundEnd = p + 1;
            break;
          }
          p++;
        }
        if (foundEnd !== -1 && foundEnd > start + 2) {
          ranges.push({
            from: start,
            to: foundEnd,
            display: false,
            envName: null,
            raw: src.slice(start, foundEnd),
            content: src.slice(start + 1, foundEnd - 1),
          });
          i = foundEnd;
          continue;
        }
        i++;
        continue;
      }
    }

    i++;
  }

  return ranges;
}

function findMathAtOffset(source, offset) {
  const ranges = findMathRanges(source);
  for (const r of ranges) {
    if (offset >= r.from && offset <= r.to) return r;
  }
  return null;
}

/**
 * Strip LaTeX % comments (preserving \%) and \label{...} before MathJax rendering.
 * Keeps \tag, \text, \operatorname, &, \\ intact.
 */
function preprocessMathForMathJax(range) {
  if (!range || !range.content) return { ok: false, empty: true, tex: '' };
  if (range.content.length > MAX_MATH_PREVIEW_CHARS) {
    return { ok: false, tooLong: true, tex: '' };
  }
  const lines = String(range.content).replace(/\r\n/g, '\n').split('\n');
  const strippedLines = lines.map((line) => {
    for (let j = 0; j < line.length; j++) {
      if (line[j] === '%' && !isEscaped(line, j)) return line.slice(0, j);
    }
    return line;
  });
  let tex = strippedLines.join('\n');
  tex = tex.replace(/\\label\s*\{[^{}]*\}/g, '');
  // For `math` environment strip outer \begin{math}..\end{math}
  if (range.envName === 'math') {
    tex = tex.replace(/^\\begin\{math\}/, '').replace(/\\end\{math\}$/, '');
  } else if (range.envName === 'displaymath') {
    tex = tex.replace(/^\\begin\{displaymath\}/, '').replace(/\\end\{displaymath\}$/, '');
  }
  tex = tex.trim();
  if (!tex) return { ok: false, empty: true, tex: '' };
  return { ok: true, tex, display: Boolean(range.display), envName: range.envName || null };
}

/**
 * Extract user-defined LaTeX macros (\newcommand, \renewcommand, \providecommand,
 * \DeclareMathOperator, \def) for MathJax 3 `tex.macros`.
 */
function extractLatexMacros(sources) {
  const combined = Array.isArray(sources) ? sources.join('\n') : String(sources || '');
  // Strip comments first
  const clean = combined
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((ln) => {
      for (let j = 0; j < ln.length; j++) {
        if (ln[j] === '%' && !isEscaped(ln, j)) return ln.slice(0, j);
      }
      return ln;
    })
    .join('\n');

  const macros = {};

  // 1. \newcommand / \renewcommand / \providecommand
  const cmdRe = /\\(?:new|renew|provide)command\*?\s*(?:\{\\([a-zA-Z@]+)\}|\\([a-zA-Z@]+))\s*(?:\[(\d+)\])?(?:\[([^\]]*)\])?\s*\{/g;
  let m;
  while ((m = cmdRe.exec(clean)) !== null) {
    const name = m[1] || m[2];
    const argc = m[3] ? parseInt(m[3], 10) : 0;
    const optDefault = m[4];
    const braceStart = m.index + m[0].length - 1;
    const body = readBalancedGroup(clean, braceStart, '{', '}');
    if (name && body) {
      if (optDefault !== undefined) macros[name] = [body.content, argc, optDefault];
      else if (argc > 0) macros[name] = [body.content, argc];
      else macros[name] = body.content;
    }
  }

  // 2. \DeclareMathOperator(*)?{\name}{text}
  const opRe = /\\DeclareMathOperator(\*?)\s*(?:\{\\([a-zA-Z@]+)\}|\\([a-zA-Z@]+))\s*\{/g;
  while ((m = opRe.exec(clean)) !== null) {
    const star = m[1] === '*';
    const name = m[2] || m[3];
    const braceStart = m.index + m[0].length - 1;
    const body = readBalancedGroup(clean, braceStart, '{', '}');
    if (name && body) {
      macros[name] = star ? `\\operatorname*{${body.content}}` : `\\operatorname{${body.content}}`;
    }
  }

  // 3. \def\name#1#2{body}
  const defRe = /\\def\\([a-zA-Z@]+)((?:#\d)*)\s*\{/g;
  while ((m = defRe.exec(clean)) !== null) {
    const name = m[1];
    const params = m[2] || '';
    const argc = (params.match(/#\d/g) || []).length;
    const braceStart = m.index + m[0].length - 1;
    const body = readBalancedGroup(clean, braceStart, '{', '}');
    if (name && body) {
      macros[name] = argc > 0 ? [body.content, argc] : body.content;
    }
  }

  // Deterministic lightweight hash for cache invalidation
  const serialized = JSON.stringify(macros);
  let hash = 2166136261;
  for (let k = 0; k < serialized.length; k++) {
    hash ^= serialized.charCodeAt(k);
    hash = Math.imul(hash, 16777619);
  }
  return { macros, hash: (hash >>> 0).toString(36) };
}

module.exports = {
  MAX_MATH_PREVIEW_CHARS,
  findMathRanges,
  findMathAtOffset,
  preprocessMathForMathJax,
  extractLatexMacros,
};
