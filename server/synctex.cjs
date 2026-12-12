'use strict';

const fs = require('fs');
const path = require('path');
const { toPosixRel } = require('./projects.cjs');

const GENERATED_EXTS = new Set([
  '.bbl', '.aux', '.toc', '.lof', '.lot', '.out', '.nav', '.snm',
  '.vrb', '.fls', '.fdb_latexmk', '.blg', '.bcf', '.xml',
  '.idx', '.ilg', '.ind', '.glo', '.gls', '.acn', '.acr', '.log',
]);

const EXTERNAL_STYLE_EXTS = new Set(['.cls', '.sty', '.def', '.fd', '.cfg', '.clo', '.ldf']);

/**
 * Parse stdout from `synctex edit -o "page:x:y:pdf" -d <buildDir>`.
 * Returns the first valid record `{ input, line, column }` or null.
 * Column is normalized to 0 when -1 or missing.
 */
function parseSynctexEditOutput(stdout) {
  const text = String(stdout || '').replace(/\r\n/g, '\n');
  const blocks = [];
  const blockRe = /SyncTeX result begin([\s\S]*?)SyncTeX result end/g;
  let m;
  while ((m = blockRe.exec(text)) !== null) {
    blocks.push(m[1]);
  }
  const sections = blocks.length ? blocks : [text];

  for (const sec of sections) {
    const lines = sec.split('\n');
    let cur = null;
    for (const raw of lines) {
      const ln = raw.trim();
      if (ln.startsWith('Input:')) {
        if (cur && cur.input && cur.line > 0) return cur;
        cur = { input: ln.slice(6).trim(), line: 0, column: 0 };
      } else if (cur && ln.startsWith('Line:')) {
        const n = parseInt(ln.slice(5).trim(), 10);
        if (Number.isFinite(n) && n > 0) cur.line = n;
      } else if (cur && ln.startsWith('Column:')) {
        const c = parseInt(ln.slice(7).trim(), 10);
        cur.column = Number.isFinite(c) && c > 0 ? c : 0;
      }
    }
    if (cur && cur.input && cur.line > 0) return cur;
  }
  return null;
}

/**
 * Parse stdout from `synctex view -i "line:col:file" -o pdf -d <buildDir>`.
 * Returns `{ page, x, y, width, height }` in PDF points (origin top-left) or null.
 */
function parseSynctexViewOutput(stdout) {
  const text = String(stdout || '').replace(/\r\n/g, '\n');
  const blockMatch = text.match(/SyncTeX result begin([\s\S]*?)SyncTeX result end/);
  const sec = blockMatch ? blockMatch[1] : text;
  const pageMatch = sec.match(/^Page:(\d+)/m);
  if (!pageMatch) return null;
  const page = parseInt(pageMatch[1], 10);
  if (!Number.isFinite(page) || page < 1) return null;

  const num = (re, fallback) => {
    const hit = sec.match(re);
    const val = hit ? parseFloat(hit[1]) : NaN;
    return Number.isFinite(val) ? val : fallback;
  };
  const h = num(/^h:([0-9.+-]+)/m, num(/^x:([0-9.+-]+)/m, 72));
  const v = num(/^v:([0-9.+-]+)/m, num(/^y:([0-9.+-]+)/m, 72));
  const w = Math.max(24, num(/^W:([0-9.+-]+)/m, 260));
  const height = Math.max(12, num(/^H:([0-9.+-]+)/m, 16));
  return { page, x: h, y: v, width: w, height };
}

/**
 * Normalize a raw `Input:` path returned by SyncTeX relative to `projectRoot`.
 * Enforces strict path-traversal protection and classifies generated/external files.
 */
function normalizeSynctexPath(rawInput, projectRoot, buildDir = '') {
  if (!rawInput || typeof rawInput !== 'string' || rawInput.includes('\0')) {
    return { ok: false, errorCode: 'NO_MATCH', rawFile: String(rawInput || '') };
  }

  const rootResolved = path.resolve(projectRoot);
  const buildResolved = buildDir ? path.resolve(buildDir) : path.join(rootResolved, '.latexnc-build');
  const isWin = process.platform === 'win32';
  const normCmp = (p) => (isWin ? p.toLowerCase() : p);

  // Clean TeX / SyncTeX artifacts such as `/./`, `\.\`, leading `./`, or quotes
  let cleaned = rawInput.trim().replace(/^["']|["']$/g, '');
  cleaned = cleaned.replace(/\/\.\//g, '/').replace(/\\\.\\/g, '\\');

  // Detect obvious POSIX absolute paths on Windows (e.g. container paths like `/compile/chapters/a.tex` or `/etc/passwd`)
  let resolved;
  if (!isWin && path.isAbsolute(cleaned)) {
    resolved = path.resolve(cleaned);
  } else if (isWin && /^[a-zA-Z]:[\\/]/.test(cleaned)) {
    resolved = path.resolve(cleaned);
  } else if (isWin && cleaned.startsWith('/')) {
    // Container-style POSIX path on Windows: only accept if stripping container prefix matches inside projectRoot
    // Reject obvious traversal or system paths
    const posixNorm = path.posix.normalize(cleaned);
    if (posixNorm.startsWith('/etc/') || posixNorm.startsWith('/proc/') || posixNorm.includes('..')) {
      return { ok: false, errorCode: 'OUTSIDE_PROJECT', rawFile: rawInput };
    }
    const stripped = posixNorm.replace(/^\/(?:compile|workspace|work|project|app|tmp\/[^/]+)\//i, '');
    if (stripped !== posixNorm) {
      resolved = path.resolve(rootResolved, stripped);
    } else {
      return { ok: false, errorCode: 'OUTSIDE_PROJECT', rawFile: rawInput };
    }
  } else {
    // Relative path (resolve against projectRoot)
    const relTrimmed = cleaned.replace(/^(?:\.[\\/])+/, '');
    resolved = path.resolve(rootResolved, relTrimmed);
  }

  const ext = path.extname(resolved).toLowerCase();

  // Check if path points inside the build directory (generated auxiliary artifacts)
  const relFromBuild = path.relative(buildResolved, resolved);
  if (relFromBuild && !relFromBuild.startsWith('..') && !path.isAbsolute(relFromBuild)) {
    return {
      ok: false,
      errorCode: 'GENERATED_FILE',
      isBibGenerated: ext === '.bbl',
      rawFile: rawInput,
    };
  }

  // Check strict containment within projectRoot (prevents ../../etc/passwd and drive escapes)
  const relFromRoot = path.relative(rootResolved, resolved);
  const escapesRoot =
    !relFromRoot ||
    relFromRoot === '.' ||
    relFromRoot.startsWith('..') ||
    path.isAbsolute(relFromRoot) ||
    !normCmp(resolved).startsWith(normCmp(rootResolved) + path.sep);

  if (escapesRoot) {
    // TeX Live / MiKTeX system class or style files outside the project -> GENERATED_FILE
    if (EXTERNAL_STYLE_EXTS.has(ext) || /texmf|miktex|texlive/i.test(rawInput)) {
      return {
        ok: false,
        errorCode: 'GENERATED_FILE',
        isBibGenerated: false,
        rawFile: rawInput,
      };
    }
    return { ok: false, errorCode: 'OUTSIDE_PROJECT', rawFile: rawInput };
  }

  // Generated file inside project root (e.g. main.bbl, main.aux)
  if (GENERATED_EXTS.has(ext)) {
    return {
      ok: false,
      errorCode: 'GENERATED_FILE',
      isBibGenerated: ext === '.bbl',
      rawFile: rawInput,
    };
  }

  const posixRel = toPosixRel(relFromRoot);
  return { ok: true, file: posixRel, fullPath: resolved };
}

/**
 * Find the first .bib file in a project root (for helpful suggestion when clicking bibliography).
 */
function findFirstBibFile(projectRoot) {
  try {
    const entries = fs.readdirSync(projectRoot, { withFileTypes: true });
    for (const e of entries) {
      if (e.isFile() && e.name.toLowerCase().endsWith('.bib')) return e.name;
    }
  } catch (_) {}
  return null;
}

/**
 * Map a 1-based line number from a compiled snapshot to the current (edited) document
 * using an anchor search around `compiledLine`.
 */
function mapLineThroughDiff(compiledText, currentText, compiledLine) {
  if (compiledText === currentText) return { line: compiledLine, outOfDate: false };
  const oldLines = String(compiledText || '').replace(/\r\n/g, '\n').split('\n');
  const newLines = String(currentText || '').replace(/\r\n/g, '\n').split('\n');
  const target = (oldLines[compiledLine - 1] || '').trim();
  if (!target) {
    return { line: Math.max(1, Math.min(newLines.length, compiledLine)), outOfDate: true };
  }
  let bestLine = Math.max(1, Math.min(newLines.length, compiledLine));
  let bestDist = Infinity;
  for (let i = 0; i < newLines.length; i++) {
    if (newLines[i].trim() === target) {
      const dist = Math.abs(i + 1 - compiledLine);
      if (dist < bestDist) {
        bestDist = dist;
        bestLine = i + 1;
      }
    }
  }
  return { line: bestLine, outOfDate: true };
}

/**
 * Bounded SyncTeX query cache + sliding-window per-project rate limiter.
 */
class SynctexCacheAndLimiter {
  constructor({ maxCache = 300, maxPerWindow = 40, windowMs = 10000 } = {}) {
    this.maxCache = maxCache;
    this.maxPerWindow = maxPerWindow;
    this.windowMs = windowMs;
    this.cache = new Map();
    this.hitsByProject = new Map();
  }

  checkRateLimit(projectId) {
    const now = Date.now();
    const arr = (this.hitsByProject.get(projectId) || []).filter((t) => now - t < this.windowMs);
    if (arr.length >= this.maxPerWindow) {
      this.hitsByProject.set(projectId, arr);
      return false;
    }
    arr.push(now);
    this.hitsByProject.set(projectId, arr);
    return true;
  }

  get(key) {
    if (!this.cache.has(key)) return undefined;
    const val = this.cache.get(key);
    this.cache.delete(key);
    this.cache.set(key, val);
    return val;
  }

  set(key, val) {
    if (this.cache.has(key)) this.cache.delete(key);
    this.cache.set(key, val);
    while (this.cache.size > this.maxCache) {
      const oldest = this.cache.keys().next().value;
      this.cache.delete(oldest);
    }
  }

  clearForProject(projectId) {
    const prefix = `${projectId}:`;
    for (const k of Array.from(this.cache.keys())) {
      if (k.startsWith(prefix)) this.cache.delete(k);
    }
  }
}

module.exports = {
  parseSynctexEditOutput,
  parseSynctexViewOutput,
  normalizeSynctexPath,
  findFirstBibFile,
  mapLineThroughDiff,
  SynctexCacheAndLimiter,
};
