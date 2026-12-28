// LaTeXNC Fast Private Compiler Server (direct pdflatex, zero Perl/latexmk overhead, warm per-user cache, serial OOM-safe queue)
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';

const PORT = parseInt(process.env.PORT || '7860', 10);
const API_KEY = String(process.env.COMPILER_API_KEY || '').trim();
const MAX_BODY_BYTES = 64 * 1024 * 1024; // 64 MB JSON max (supports large multi-figure projects)
const MAX_FILES = 400;
const COMPILE_TIMEOUT_MS = 120_000;
const MAX_QUEUE_LEN = 12;
const MAX_CACHE_ENTRIES = 8;
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 min
const SHARED_TEXMFVAR = path.join(os.tmpdir(), 'lnc-texmf-var');
const CACHE_ROOT = path.join(os.tmpdir(), 'lnc-cache');

await fs.mkdir(SHARED_TEXMFVAR, { recursive: true }).catch(() => {});
await fs.mkdir(CACHE_ROOT, { recursive: true }).catch(() => {});

// Serial queue so a 512 MB free container never OOM-crashes on concurrent compiles
let activeCompiles = 0;
const compileWaiters = [];
function acquireCompileSlot(res) {
  if (activeCompiles < 1) {
    activeCompiles++;
    return Promise.resolve(true);
  }
  if (compileWaiters.length >= MAX_QUEUE_LEN) return Promise.resolve(false);
  return new Promise((resolve) => {
    const entry = {
      aborted: false,
      grant: () => {
        activeCompiles++;
        resolve(true);
      },
    };
    const onClose = () => {
      if (!entry.aborted && res && !res.writableFinished) {
        entry.aborted = true;
        const idx = compileWaiters.indexOf(entry);
        if (idx >= 0) compileWaiters.splice(idx, 1);
        resolve(false);
      }
    };
    if (res) res.once('close', onClose);
    entry.cleanup = () => { if (res) res.off('close', onClose); };
    compileWaiters.push(entry);
  });
}
function releaseCompileSlot() {
  activeCompiles = Math.max(0, activeCompiles - 1);
  while (compileWaiters.length > 0) {
    const next = compileWaiters.shift();
    if (next.cleanup) next.cleanup();
    if (!next.aborted) {
      next.grant();
      return;
    }
  }
}

// Per-user LRU build cache: keeps .aux/.nav/.toc/.bbl and unchanged images across compiles
const projectCache = new Map(); // cacheId -> { dir, lastUsed, fileHashes: Map<relPath, sha256> }

async function evictCacheIfNeeded() {
  const now = Date.now();
  for (const [k, v] of projectCache.entries()) {
    if (now - v.lastUsed > CACHE_TTL_MS) {
      projectCache.delete(k);
      await fs.rm(v.dir, { recursive: true, force: true }).catch(() => {});
    }
  }
  while (projectCache.size > MAX_CACHE_ENTRIES) {
    let oldestKey = null;
    let oldestTime = Infinity;
    for (const [k, v] of projectCache.entries()) {
      if (v.lastUsed < oldestTime) { oldestTime = v.lastUsed; oldestKey = k; }
    }
    if (!oldestKey) break;
    const evicted = projectCache.get(oldestKey);
    projectCache.delete(oldestKey);
    if (evicted) await fs.rm(evicted.dir, { recursive: true, force: true }).catch(() => {});
  }
}

function timingSafeStrEq(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ba.length !== bb.length || ba.length === 0) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function sanitizeRelPath(raw) {
  const clean = String(raw || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+/g, '/');
  if (!clean || clean.length > 200) return '';
  const segs = clean.split('/');
  if (segs.some((s) => !s || s === '.' || s === '..' || s.startsWith('-') || s.includes('\0') || /[\r\n]/.test(s))) return '';
  return segs.join('/');
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) throw new Error('PAYLOAD_TOO_LARGE');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const DISALLOWED_UPLOAD_EXT_RE = /\.(?:bcf|aux|bbl|blg|log|fls|fdb_latexmk|synctex(?:\.gz)?|toc|out|nav|snm|idx|ilg|ind|lof|lot|ini|cnf)$/i;
const DISALLOWED_UPLOAD_BASENAME_RE = /^(?:\.?biber\.conf|texmf\.cnf|texmfcnf\.lua|(?:pdf|xe|lua)(?:la)?tex\.ini|\.latexmkrc|latexmkrc)$/i;

function isDisallowedUploadPath(relPath) {
  const base = path.basename(String(relPath || '')).toLowerCase();
  return DISALLOWED_UPLOAD_EXT_RE.test(relPath) || DISALLOWED_UPLOAD_BASENAME_RE.test(base);
}

function isSafeLocalRelRef(rawRef, cwd) {
  const s = String(rawRef || '').trim();
  if (!s || s.length > 260) return false;
  if (s.startsWith('/') || s.startsWith('\\') || s.startsWith('~') || /^[A-Za-z]:/.test(s)) return false;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(s) || /\0|[\r\n]/.test(s)) return false;
  const segs = s.replace(/\\/g, '/').split('/');
  if (segs.some((seg) => seg === '..' || seg.startsWith('-'))) return false;
  const resolved = path.resolve(cwd, s);
  return resolved === cwd || resolved.startsWith(cwd + path.sep);
}

function validateBcfDatasources(bcfTxt, cwd) {
  const src = String(bcfTxt || '');
  // Block XML XXE / DOCTYPE / ENTITY injection and dangerous biber directory/glob control options
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(src)) return false;
  if (/<bcf:key\b[^>]*>\s*(?:input_directory|output_directory|glob)\s*<\/bcf:key>/i.test(src)) return false;
  const re = /<bcf:datasource\b([^>]*)>([\s\S]*?)<\/bcf:datasource>/gi;
  let m;
  while ((m = re.exec(src)) !== null) {
    const attrs = m[1] || '';
    const val = m[2].trim();
    if (/\bremote\s*=/i.test(attrs)) return false;
    const typeM = attrs.match(/\btype\s*=\s*["']([^"']*)["']/i);
    if (typeM && typeM[1].trim().toLowerCase() !== 'file') return false;
    // Reject XML character/entity references (&...;) inside datasource path so encoded traversal cannot slip past path check
    if (/&(?:#\d+|#x[0-9a-f]+|[a-zA-Z][a-zA-Z0-9._-]*);/i.test(val)) return false;
    if (!isSafeLocalRelRef(val, cwd)) return false;
  }
  return true;
}

function sanitizeCompilerLogs(rawLogs, workDir) {
  let out = String(rawLogs || '');
  if (workDir) out = out.split(workDir).join('.');
  out = out.split(CACHE_ROOT).join('<cache>').split(SHARED_TEXMFVAR).join('<texmf>');
  return out;
}

function validateAuxBibRefs(auxTxt, cwd) {
  const re = /\\bib(?:data|style)\{([^}]*)\}/g;
  let m;
  while ((m = re.exec(String(auxTxt || ''))) !== null) {
    for (const part of m[1].split(',')) {
      const p = part.trim();
      if (!p) continue;
      if (!isSafeLocalRelRef(p, cwd)) return false;
    }
  }
  return true;
}

function execSafe(bin, args, cwd, timeoutMs = COMPILE_TIMEOUT_MS) {
  return new Promise((resolve) => {
    execFile(bin, args, {
      cwd,
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
      env: {
        PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
        HOME: cwd,
        TEXMFVAR: SHARED_TEXMFVAR,
        TEXINPUTS: '.:',
        BIBINPUTS: '.',
        BSTINPUTS: '.',
        openout_any: 'p',
        openin_any: 'p',
      },
    }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        code: err ? (err.code ?? 1) : 0,
        logs: `${stdout || ''}\n${stderr || ''}`.trim(),
      });
    });
  });
}

// Direct pdflatex compilation (no Perl/latexmk startup overhead on 0.1 vCPU!)
async function runFastPdflatex(cwd, mainRelPath, { hasBibFiles, bibChanged, isWarmCache }) {
  if (!/^[A-Za-z0-9_][A-Za-z0-9._/-]*\.tex$/i.test(String(mainRelPath || ''))) {
    return { ok: false, code: 1, logs: 'Invalid main .tex path.', passes: 0 };
  }
  const pdflatexArgs = [
    '-no-shell-escape',
    '-no-parse-first-line',
    '-synctex=0',
    '-interaction=nonstopmode',
    '-file-line-error',
    mainRelPath,
  ];
  const baseStem = path.basename(mainRelPath.replace(/\.tex$/i, ''));
  const safeStem = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(baseStem) ? baseStem : '';

  // Pass 1 (always)
  let res = await execSafe('pdflatex', pdflatexArgs, cwd);
  let passes = 1;

  // Run biber/bibtex ONLY when project has .bib files and all referenced datasources are strictly local to cwd
  let ranBib = false;
  if (hasBibFiles && safeStem) {
    const bblPath = path.resolve(cwd, `${safeStem}.bbl`);
    const bcfPath = path.resolve(cwd, `${safeStem}.bcf`);
    const auxPath = path.resolve(cwd, `${safeStem}.aux`);
    const hasBbl = await fs.access(bblPath).then(() => true).catch(() => false);
    if (!isWarmCache || bibChanged || !hasBbl) {
      const hasBcf = await fs.access(bcfPath).then(() => true).catch(() => false);
      if (hasBcf) {
        const bcfTxt = await fs.readFile(bcfPath, 'utf8').catch(() => '');
        if (validateBcfDatasources(bcfTxt, cwd)) {
          await execSafe('biber', ['--noconf', '--output-safechars', safeStem], cwd, 45_000);
          ranBib = true;
        }
      } else {
        const auxTxt = await fs.readFile(auxPath, 'utf8').catch(() => '');
        if (/\\bibdata\{/.test(auxTxt) && validateAuxBibRefs(auxTxt, cwd)) {
          await execSafe('bibtex', [safeStem], cwd, 35_000);
          ranBib = true;
        }
      }
    }
  }

  // Pass 2 ONLY if bib ran OR pdflatex explicitly asked to rerun for cross-references/TOC/outlines
  const logTxt = await fs.readFile(path.resolve(cwd, `${safeStem || 'main'}.log`), 'utf8').catch(() => res.logs || '');
  const needsRerun = ranBib || /Rerun to get (cross-references|outlines|citations|page numbers)/i.test(logTxt);
  if (needsRerun) {
    res = await execSafe('pdflatex', pdflatexArgs, cwd);
    passes++;
    if (ranBib) {
      const logTxt2 = await fs.readFile(path.resolve(cwd, `${safeStem || 'main'}.log`), 'utf8').catch(() => '');
      if (/Rerun to get (cross-references|outlines|citations)/i.test(logTxt2)) {
        res = await execSafe('pdflatex', pdflatexArgs, cwd);
        passes++;
      }
    }
  }

  return { ...res, passes };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://localhost:${PORT}`);

  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/health')) {
    return sendJson(res, 200, {
      ok: true,
      service: 'latexnc-compiler',
      authConfigured: API_KEY.length >= 16,
    });
  }

  if (req.method === 'POST' && url.pathname === '/builds/sync') {
    const tStart = Date.now();
    // Fail-closed if COMPILER_API_KEY is not configured
    if (API_KEY.length < 16) {
      return sendJson(res, 503, { error: 'COMPILER_NOT_CONFIGURED' });
    }
    const authHdr = String(req.headers.authorization || '');
    const token = authHdr.startsWith('Bearer ') ? authHdr.slice(7).trim() : '';
    if (!timingSafeStrEq(token, API_KEY)) {
      return sendJson(res, 401, { error: 'UNAUTHORIZED' });
    }

    let payload;
    try {
      const raw = await readBody(req);
      payload = JSON.parse(raw);
    } catch (e) {
      return sendJson(res, e.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { error: e.message || 'INVALID_JSON' });
    }

    const resources = Array.isArray(payload && payload.resources) ? payload.resources : [];
    if (!resources.length || resources.length > MAX_FILES) {
      return sendJson(res, 400, { error: 'INVALID_RESOURCES_COUNT' });
    }

    const gotSlot = await acquireCompileSlot(res);
    if (!gotSlot) {
      if (res.writableEnded || res.destroyed) return;
      return sendJson(res, 503, { error: 'COMPILER_BUSY' });
    }

    // Strict per-user cache isolation using Worker-verified X-LaTeXNC-User-Id header
    const userIdHdr = String(req.headers['x-latexnc-user-id'] || '').replace(/[^0-9A-Za-z_-]/g, '');
    let mainRel = '';
    const cleanResources = [];
    for (const r of resources) {
      const rel = sanitizeRelPath(r && r.path);
      if (!rel || isDisallowedUploadPath(rel)) continue;
      cleanResources.push({ rel, content: r.content, file: r.file, main: Boolean(r.main) });
      if (r.main) mainRel = rel;
    }
    if (!mainRel || !/^[A-Za-z0-9_][A-Za-z0-9._/-]*\.tex$/i.test(mainRel)) {
      const firstTex = cleanResources.map((r) => r.rel).find((p) => /^[A-Za-z0-9_][A-Za-z0-9._/-]*\.tex$/i.test(p));
      mainRel = firstTex || 'main.tex';
    }
    // Reject any client-uploaded PDF matching the target output stem (prevents cache/output poisoning)
    const targetStemLower = mainRel.replace(/\.tex$/i, '').toLowerCase();
    const targetBaseStemLower = path.basename(targetStemLower);
    const filteredResources = cleanResources.filter((r) => {
      const rl = r.rel.toLowerCase();
      return rl !== `${targetStemLower}.pdf` && rl !== `${targetBaseStemLower}.pdf`;
    });

    const useCache = userIdHdr.length > 0;
    let workDir = '';
    let cacheId = '';
    let cacheEntry = null;
    let cacheHit = false;

    try {
      if (useCache) {
        const keyMaterial = `${userIdHdr}|${mainRel}|${filteredResources.map((r) => r.rel).sort().join(',')}`;
        cacheId = crypto.createHmac('sha256', API_KEY).update(keyMaterial).digest('hex').slice(0, 24);
        cacheEntry = projectCache.get(cacheId);
        if (cacheEntry) {
          cacheHit = true;
          cacheEntry.lastUsed = Date.now();
          workDir = cacheEntry.dir;
          await fs.mkdir(workDir, { recursive: true });
        } else {
          await evictCacheIfNeeded();
          workDir = path.join(CACHE_ROOT, cacheId);
          await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
          await fs.mkdir(workDir, { recursive: true });
          cacheEntry = { dir: workDir, lastUsed: Date.now(), fileHashes: new Map() };
          projectCache.set(cacheId, cacheEntry);
        }
      } else {
        workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lnc-'));
      }

      const incomingPaths = new Set();
      let changedCount = 0;
      let bibChanged = false;
      let hasBibFiles = false;
      for (const r of filteredResources) {
        if (/\.bib$/i.test(r.rel)) hasBibFiles = true;
        const abs = path.resolve(workDir, r.rel);
        if (!abs.startsWith(workDir + path.sep)) continue;
        incomingPaths.add(r.rel);
        let buf = null;
        if (typeof r.content === 'string') {
          buf = Buffer.from(r.content, 'utf8');
        } else if (typeof r.file === 'string') {
          buf = Buffer.from(r.file, 'base64');
        }
        if (!buf) continue;
        if (cacheEntry) {
          const h = crypto.createHash('sha256').update(buf).digest('hex');
          if (cacheEntry.fileHashes.get(r.rel) === h) {
            continue;
          }
          changedCount++;
          if (/\.bib$/i.test(r.rel)) bibChanged = true;
          await fs.mkdir(path.dirname(abs), { recursive: true });
          await fs.writeFile(abs, buf);
          cacheEntry.fileHashes.set(r.rel, h);
        } else {
          changedCount++;
          if (/\.bib$/i.test(r.rel)) bibChanged = true;
          await fs.mkdir(path.dirname(abs), { recursive: true });
          await fs.writeFile(abs, buf);
        }
      }

      if (cacheEntry) {
        for (const prevRel of Array.from(cacheEntry.fileHashes.keys())) {
          if (!incomingPaths.has(prevRel)) {
            changedCount++;
            cacheEntry.fileHashes.delete(prevRel);
            const abs = path.resolve(workDir, prevRel);
            if (abs.startsWith(workDir + path.sep)) {
              await fs.rm(abs, { force: true }).catch(() => {});
            }
          }
        }
      }

      const stem = mainRel.replace(/\.tex$/i, '');
      const baseStem = path.basename(stem);
      const pdfCandidates = [path.resolve(workDir, `${stem}.pdf`), path.resolve(workDir, `${baseStem}.pdf`)];
      const logCandidates = [path.resolve(workDir, `${stem}.log`), path.resolve(workDir, `${baseStem}.log`)];

      // Fast path: 0 files changed & PDF already cached on disk -> return instantly!
      if (cacheHit && changedCount === 0) {
        for (const p of pdfCandidates) {
          try {
            const cachedPdf = await fs.readFile(p);
            if (cachedPdf && cachedPdf.length > 500 && cachedPdf[0] === 0x25 && cachedPdf[1] === 0x50) {
              console.log(`[compile] ok=true ms=${Date.now() - tStart} cache=instant passes=0 bytes=${cachedPdf.length} file=${mainRel}`);
              res.writeHead(200, {
                'Content-Type': 'application/pdf',
                'Content-Length': String(cachedPdf.length),
                'Cache-Control': 'no-store',
              });
              res.end(cachedPdf);
              return;
            }
          } catch (_) {}
        }
      }

      // Remove any stale target output PDF before running pdflatex so an attacker-uploaded PDF or stale build can never be served
      for (const p of pdfCandidates) {
        if (p.startsWith(workDir + path.sep)) {
          await fs.rm(p, { force: true }).catch(() => {});
        }
      }

      const result = await runFastPdflatex(workDir, mainRel, {
        hasBibFiles,
        bibChanged,
        isWarmCache: cacheHit,
      });

      let pdfBuf = null;
      for (const p of pdfCandidates) {
        try { pdfBuf = await fs.readFile(p); if (pdfBuf && pdfBuf.length > 500) break; } catch (_) {}
      }

      const elapsedMs = Date.now() - tStart;
      if (pdfBuf && pdfBuf.length > 500 && pdfBuf[0] === 0x25 && pdfBuf[1] === 0x50) {
        console.log(`[compile] ok=true ms=${elapsedMs} cache=${cacheHit ? 'hit' : 'miss'} passes=${result.passes} bytes=${pdfBuf.length} file=${mainRel}`);
        res.writeHead(200, {
          'Content-Type': 'application/pdf',
          'Content-Length': String(pdfBuf.length),
          'Cache-Control': 'no-store',
        });
        res.end(pdfBuf);
        return;
      }

      let logTxt = result.logs;
      for (const lp of logCandidates) {
        try {
          const fileLog = await fs.readFile(lp, 'utf8');
          if (fileLog) { logTxt = fileLog.slice(-40000); break; }
        } catch (_) {}
      }
      console.warn(`[compile] ok=false ms=${elapsedMs} code=${result.code} passes=${result.passes} file=${mainRel} err=${String(logTxt || '').slice(0, 180).replace(/\s+/g, ' ')}`);
      if (cacheEntry && cacheId) {
        projectCache.delete(cacheId);
        await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
      }
      return sendJson(res, 422, { error: 'COMPILE_FAILED', logs: sanitizeCompilerLogs(logTxt || 'No output PDF generated.', workDir) });
    } finally {
      releaseCompileSlot();
      if (!useCache && workDir) {
        await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  }

  return sendJson(res, 404, { error: 'NOT_FOUND' });
});

server.headersTimeout = 15_000;
server.requestTimeout = 140_000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`[latexnc-compiler] Listening on :${PORT} (direct-pdflatex)`);
});
