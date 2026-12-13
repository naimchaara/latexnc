// LaTeXNC Fast Private Compiler Server (hardened, no-shell-escape, Bearer-protected, warm per-user cache, serial OOM-safe queue)
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';

const PORT = parseInt(process.env.PORT || '7860', 10);
const API_KEY = String(process.env.COMPILER_API_KEY || '').trim();
const MAX_BODY_BYTES = 24 * 1024 * 1024; // 24 MB JSON max
const MAX_FILES = 80;
const COMPILE_TIMEOUT_MS = 55_000;
const MAX_QUEUE_LEN = 12;
const MAX_CACHE_ENTRIES = 8;
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 min
const SHARED_TEXMFVAR = path.join(os.tmpdir(), 'lnc-texmf-var');
const CACHE_ROOT = path.join(os.tmpdir(), 'lnc-cache');

// Ensure persistent TeX font/format cache & project cache roots exist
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

// Per-user LRU build cache: keeps .aux/.nav/.toc/.bbl/.fdb_latexmk so edits run in 1 pdflatex pass instead of 3!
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

function runLatexmk(cwd, mainRelPath) {
  if (!/^[A-Za-z0-9_][A-Za-z0-9._/-]*\.tex$/i.test(String(mainRelPath || ''))) {
    return Promise.resolve({ ok: false, code: 1, logs: 'Invalid main .tex path.' });
  }
  return new Promise((resolve) => {
    const args = [
      '-pdf',
      '-interaction=nonstopmode',
      '-file-line-error',
      '-pdflatex=pdflatex -no-shell-escape -synctex=0 -interaction=nonstopmode -file-line-error %O %S',
      mainRelPath,
    ];
    execFile('latexmk', args, {
      cwd,
      timeout: COMPILE_TIMEOUT_MS,
      maxBuffer: 4 * 1024 * 1024,
      env: {
        PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
        HOME: cwd,
        TEXMFVAR: SHARED_TEXMFVAR,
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

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://localhost:${PORT}`);

  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/health')) {
    return sendJson(res, 200, {
      ok: true,
      service: 'latexnc-compiler',
      authConfigured: API_KEY.length >= 16,
      cachedProjects: projectCache.size,
      queueLen: compileWaiters.length,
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
      if (!rel) continue;
      cleanResources.push({ rel, content: r.content, file: r.file, main: Boolean(r.main) });
      if (r.main) mainRel = rel;
    }
    if (!mainRel || !/^[A-Za-z0-9_][A-Za-z0-9._/-]*\.tex$/i.test(mainRel)) {
      const firstTex = cleanResources.map((r) => r.rel).find((p) => /^[A-Za-z0-9_][A-Za-z0-9._/-]*\.tex$/i.test(p));
      mainRel = firstTex || 'main.tex';
    }

    const useCache = userIdHdr.length > 0;
    let workDir = '';
    let cacheId = '';
    let cacheEntry = null;
    let cacheHit = false;

    try {
      if (useCache) {
        const keyMaterial = `${userIdHdr}|${mainRel}|${cleanResources.map((r) => r.rel).sort().join(',')}`;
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
      for (const r of cleanResources) {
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
            continue; // Unchanged file (e.g. heavy PNG/PDF images) -> keep mtime so latexmk skips redundant passes!
          }
          await fs.mkdir(path.dirname(abs), { recursive: true });
          await fs.writeFile(abs, buf);
          cacheEntry.fileHashes.set(r.rel, h);
        } else {
          await fs.mkdir(path.dirname(abs), { recursive: true });
          await fs.writeFile(abs, buf);
        }
      }

      // Remove source files that were deleted from the project since last cached build
      if (cacheEntry) {
        for (const prevRel of Array.from(cacheEntry.fileHashes.keys())) {
          if (!incomingPaths.has(prevRel)) {
            cacheEntry.fileHashes.delete(prevRel);
            const abs = path.resolve(workDir, prevRel);
            if (abs.startsWith(workDir + path.sep)) {
              await fs.rm(abs, { force: true }).catch(() => {});
            }
          }
        }
      }

      const result = await runLatexmk(workDir, mainRel);
      const stem = mainRel.replace(/\.tex$/i, '');
      const baseStem = path.basename(stem);
      const pdfCandidates = [path.resolve(workDir, `${stem}.pdf`), path.resolve(workDir, `${baseStem}.pdf`)];
      const logCandidates = [path.resolve(workDir, `${stem}.log`), path.resolve(workDir, `${baseStem}.log`)];

      let pdfBuf = null;
      for (const p of pdfCandidates) {
        try { pdfBuf = await fs.readFile(p); if (pdfBuf && pdfBuf.length > 500) break; } catch (_) {}
      }

      const elapsedMs = Date.now() - tStart;
      if (pdfBuf && pdfBuf.length > 500 && pdfBuf[0] === 0x25 && pdfBuf[1] === 0x50) {
        console.log(`[compile] ok=true ms=${elapsedMs} cache=${cacheHit ? 'hit' : 'miss'} bytes=${pdfBuf.length} file=${mainRel}`);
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
      console.warn(`[compile] ok=false ms=${elapsedMs} code=${result.code} file=${mainRel} err=${String(logTxt || '').slice(0, 180).replace(/\s+/g, ' ')}`);
      // Evict potentially corrupt .aux/.toc cache on failed compile so next build starts clean
      if (cacheEntry && cacheId) {
        projectCache.delete(cacheId);
        await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
      }
      return sendJson(res, 422, { error: 'COMPILE_FAILED', logs: logTxt || 'No output PDF generated.' });
    } finally {
      releaseCompileSlot();
      if (!useCache && workDir) {
        await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  }

  return sendJson(res, 404, { error: 'NOT_FOUND' });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[latexnc-compiler] Listening on :${PORT}`);
});
