// LaTeXNC Fast Private Compiler Server (hardened, no-shell-escape, Bearer-protected)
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
const COMPILE_TIMEOUT_MS = 45_000;
const MAX_QUEUE_LEN = 12;

// Serial queue so a 512 MB free container never OOM-crashes on concurrent compiles
let activeCompiles = 0;
const compileWaiters = [];
function acquireCompileSlot() {
  if (activeCompiles < 1) {
    activeCompiles++;
    return Promise.resolve(true);
  }
  if (compileWaiters.length >= MAX_QUEUE_LEN) return Promise.resolve(false);
  return new Promise((resolve) => compileWaiters.push(() => { activeCompiles++; resolve(true); }));
}
function releaseCompileSlot() {
  activeCompiles = Math.max(0, activeCompiles - 1);
  const next = compileWaiters.shift();
  if (next) next();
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
      '-pdflatex=pdflatex -no-shell-escape -interaction=nonstopmode -file-line-error %O %S',
      mainRelPath,
    ];
    execFile('latexmk', args, {
      cwd,
      timeout: COMPILE_TIMEOUT_MS,
      maxBuffer: 4 * 1024 * 1024,
      env: {
        PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
        HOME: cwd,
        TEXMFVAR: path.join(cwd, '.texmf-var'),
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
    return sendJson(res, 200, { ok: true, service: 'latexnc-compiler', authConfigured: API_KEY.length >= 16 });
  }

  if (req.method === 'POST' && url.pathname === '/builds/sync') {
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

    const gotSlot = await acquireCompileSlot();
    if (!gotSlot) {
      return sendJson(res, 503, { error: 'COMPILER_BUSY' });
    }
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lnc-'));
    try {
      let mainRel = '';
      for (const r of resources) {
        const rel = sanitizeRelPath(r && r.path);
        if (!rel) continue;
        const abs = path.resolve(workDir, rel);
        if (!abs.startsWith(workDir + path.sep)) continue;
        await fs.mkdir(path.dirname(abs), { recursive: true });
        if (typeof r.content === 'string') {
          await fs.writeFile(abs, r.content, 'utf8');
        } else if (typeof r.file === 'string') {
          await fs.writeFile(abs, Buffer.from(r.file, 'base64'));
        }
        if (r.main) mainRel = rel;
      }
      if (!mainRel || !/^[A-Za-z0-9_][A-Za-z0-9._/-]*\.tex$/i.test(mainRel)) {
        const firstTex = resources.map((r) => sanitizeRelPath(r && r.path)).find((p) => /^[A-Za-z0-9_][A-Za-z0-9._/-]*\.tex$/i.test(p));
        mainRel = firstTex || 'main.tex';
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

      if (pdfBuf && pdfBuf.length > 500 && pdfBuf[0] === 0x25 && pdfBuf[1] === 0x50) {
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
      return sendJson(res, 422, { error: 'COMPILE_FAILED', logs: logTxt || 'No output PDF generated.' });
    } finally {
      releaseCompileSlot();
      await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  return sendJson(res, 404, { error: 'NOT_FOUND' });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[latexnc-compiler] Listening on :${PORT}`);
});
