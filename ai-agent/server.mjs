// LaTeXNC Isolated Multi-Tenant Copilot Agent Server (Microsoft Copilot SDK 2.0)
// Strict security invariants:
//  - Runs in its own container (separated from pdflatex/biber compiler)
//  - Fail-closed Bearer AI_AGENT_API_KEY auth (timingSafeEqual, >= 16 chars)
//  - CopilotClient initialized with mode: "empty" + useLoggedInUser: false (zero OS/shell/disk tools)
//  - Per-request user OAuth token (gho_/ghu_) passed ONLY to that user's isolated session, never logged or persisted
//  - All built-in tool permission requests explicitly denied; sessions disconnected immediately in finally{}
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as CopilotSdk from '@microsoft/copilot-sdk';

const { CopilotClient, RuntimeConnection } = CopilotSdk;

const PORT = parseInt(process.env.PORT || '8788', 10);
const API_KEY = String(process.env.AI_AGENT_API_KEY || '').trim();
const MAX_BODY_BYTES = 8 * 1024 * 1024; // 8 MB max JSON prompt + project context + image attachments
const MAX_CONCURRENT = 8;
const MAX_PER_USER = 2;
const MAX_IMG_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_IMG_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMG_MIMES = new Map([
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
  ['image/webp', '.webp'],
  ['image/gif', '.gif'],
]);
const MODEL_CACHE_TTL_MS = 900_000; // 15 min per-user model cache (reduces subprocess spawns)
const REQUEST_TIMEOUT_MS = 110_000;

let activeSessions = 0;
const activeByUser = new Map(); // userId -> count
const modelListCache = new Map(); // hmac(userId + tokenFp) -> { models, expiresAt }
const modelListInFlight = new Map(); // cacheKey -> Promise<models>
let preferredOptionVariantLabel = '';

function acquireUserSlot(userId) {
  const cur = activeByUser.get(userId) || 0;
  if (activeSessions >= MAX_CONCURRENT || cur >= MAX_PER_USER) return false;
  activeSessions++;
  activeByUser.set(userId, cur + 1);
  return true;
}

function releaseUserSlot(userId) {
  activeSessions = Math.max(0, activeSessions - 1);
  const next = (activeByUser.get(userId) || 1) - 1;
  if (next <= 0) activeByUser.delete(userId);
  else activeByUser.set(userId, next);
}

function timingSafeStrEq(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ba.length !== bb.length || ba.length === 0) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function hasValidImageMagic(buf, mime) {
  if (!buf || buf.length < 4) return false;
  if (mime === 'image/png') return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  if (mime === 'image/jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (mime === 'image/gif') return buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38;
  if (mime === 'image/webp') {
    return buf.length >= 12
      && buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46
      && buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50;
  }
  return false;
}

function sanitizeAgentErr(raw, maxLen = 320) {
  return String(raw || '')
    .replace(/\b(?:gh[a-z]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+|sk-(?:ant-)?[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,})\b/g, '[REDACTED]')
    .replace(/\/tmp\/lnc-cp-[A-Za-z0-9_.-]+/g, '<sandbox>')
    .slice(0, maxLen);
}

function sendJson(res, status, obj) {
  if (res.writableEnded || res.destroyed) return;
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

function verifyServiceAuth(req) {
  if (API_KEY.length < 16) return { ok: false, status: 503, error: 'AI_AGENT_NOT_CONFIGURED' };
  const authHdr = String(req.headers.authorization || '');
  const token = authHdr.startsWith('Bearer ') ? authHdr.slice(7).trim() : '';
  if (!timingSafeStrEq(token, API_KEY)) return { ok: false, status: 401, error: 'UNAUTHORIZED' };
  const userToken = String(req.headers['x-latexnc-user-token'] || '').trim();
  const userId = String(req.headers['x-latexnc-user-id'] || '').replace(/[^0-9A-Za-z_-]/g, '');
  if (!userToken || !userId) return { ok: false, status: 400, error: 'MISSING_USER_CONTEXT' };
  return { ok: true, userToken, userId };
}

function normalizeModelList(raw) {
  const arr = Array.isArray(raw) ? raw : (Array.isArray(raw && raw.models) ? raw.models : []);
  const out = [];
  const seen = new Set();
  for (const m of arr) {
    const id = String((m && (m.id || m.model || m.slug)) || (typeof m === 'string' ? m : '')).trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name = String((m && (m.name || m.displayName || m.label)) || id).trim();
    const vendor = String((m && (m.vendor || m.provider || '')) || '').trim();
    out.push({ id, name, vendor });
  }
  return out;
}

function buildIsolatedChildEnv(userToken, baseDirectory) {
  // Never leak AI_AGENT_API_KEY or other host secrets into the Copilot runtime process
  const safe = {};
  for (const k of ['PATH', 'NODE_ENV', 'LANG', 'LC_ALL', 'TZ', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY']) {
    if (process.env[k]) safe[k] = process.env[k];
  }
  return {
    ...safe,
    HOME: baseDirectory,
    TMPDIR: baseDirectory,
    SSL_CERT_FILE: process.env.SSL_CERT_FILE || '/etc/ssl/certs/ca-certificates.crt',
    SSL_CERT_DIR: process.env.SSL_CERT_DIR || '/etc/ssl/certs',
    COPILOT_HOME: baseDirectory,
    COPILOT_DISABLE_KEYTAR: '1',
    COPILOT_GITHUB_TOKEN: userToken,
    GH_TOKEN: userToken,
    GITHUB_TOKEN: userToken,
  };
}

const FALLBACK_COPILOT_MODELS = [
  { id: 'auto', name: 'Auto (GitHub Copilot)', vendor: 'GitHub' },
  { id: 'claude-opus-5.6', name: 'Claude Opus 5.6', vendor: 'Anthropic' },
  { id: 'claude-sonnet-5.6', name: 'Claude Sonnet 5.6', vendor: 'Anthropic' },
  { id: 'gpt-6.3-astra', name: 'GPT-6.3 Astra', vendor: 'OpenAI' },
  { id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', vendor: 'OpenAI' },
  { id: 'gpt-6-luna', name: 'GPT-6 Luna', vendor: 'OpenAI' },
  { id: 'gemini-4-neon', name: 'Gemini 4 Neon', vendor: 'Google' },
  { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', vendor: 'Google' },
];

async function withIsolatedCopilotClient(userToken, fn) {
  // SDK 2.0 empty mode requires an explicit baseDirectory; wipe it completely in finally{}.
  // Never pass `env` or `workingDirectory` directly on CopilotClientOptions (forbidden in SDK 2.0).
  const baseDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'lnc-cp-'));
  const childEnv = buildIsolatedChildEnv(userToken, baseDirectory);
  const hasSpawnedStdio = Boolean(RuntimeConnection && typeof RuntimeConnection.forSpawnedStdio === 'function');
  const optionVariants = [];
  if (hasSpawnedStdio) {
    optionVariants.push(
      { label: 'stdio+env', opts: { mode: 'empty', baseDirectory, runtime: RuntimeConnection.forSpawnedStdio({ env: childEnv, workingDirectory: baseDirectory }) } },
      { label: 'stdio+env+gh', opts: { mode: 'empty', baseDirectory, runtime: RuntimeConnection.forSpawnedStdio({ env: childEnv, workingDirectory: baseDirectory }), github: { token: userToken, useLoggedInUser: false } } },
    );
  }
  optionVariants.push(
    { label: 'inproc+gh', opts: { mode: 'empty', baseDirectory, github: { token: userToken, useLoggedInUser: false } } },
  );
  if (preferredOptionVariantLabel) {
    const prefIdx = optionVariants.findIndex((v) => v.label === preferredOptionVariantLabel);
    if (prefIdx > 0) {
      const [pref] = optionVariants.splice(prefIdx, 1);
      optionVariants.unshift(pref);
    }
  }
  const errors = [];
  try {
    for (let i = 0; i < optionVariants.length; i++) {
      const { label, opts } = optionVariants[i];
      let client = null;
      try {
        client = new CopilotClient(opts);
        if (typeof client.start === 'function') await client.start();
        const resVal = await fn(client, baseDirectory);
        preferredOptionVariantLabel = label;
        return resVal;
      } catch (err) {
        const msg = String(err && err.message || err).slice(0, 220);
        errors.push(`[${label}] ${msg}`);
        if (i === optionVariants.length - 1) {
          throw new Error(errors.join(' || '));
        }
      } finally {
        if (client && typeof client.stop === 'function') {
          try { await client.stop(); } catch (_) {}
        }
      }
    }
    throw new Error('COPILOT_CLIENT_INIT_FAILED');
  } finally {
    try { fs.rmSync(baseDirectory, { recursive: true, force: true }); } catch (_) {}
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://localhost:${PORT}`);

  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/health')) {
    return sendJson(res, 200, {
      ok: true,
      service: 'latexnc-ai-agent',
      authConfigured: API_KEY.length >= 16,
    });
  }

  // 1) POST /ai/models -> dynamically list models authorized for the calling user's GitHub Copilot plan
  if (req.method === 'POST' && url.pathname === '/ai/models') {
    const auth = verifyServiceAuth(req);
    if (!auth.ok) return sendJson(res, auth.status, { error: auth.error });

    const tokPrefix = auth.userToken.slice(0, 4);
    if (tokPrefix === 'ghp_') {
      return sendJson(res, 403, {
        error: 'CLASSIC_PAT_UNSUPPORTED',
        message: 'Classic GitHub PAT (ghp_) is not supported by Copilot SDK 2.0. Sign in with GitHub OAuth instead.',
      });
    }

    const tokFp = crypto.createHmac('sha256', API_KEY).update(auth.userToken).digest('hex').slice(0, 12);
    const cacheKey = crypto.createHmac('sha256', API_KEY).update(`models:${auth.userId}:${tokFp}`).digest('hex').slice(0, 24);
    const hit = modelListCache.get(cacheKey);
    if (hit && Date.now() < hit.expiresAt) {
      return sendJson(res, 200, { ok: true, models: hit.models, cached: true });
    }

    // Coalesce concurrent /ai/models probes for the exact same user+token into one SDK call
    const existingInFlight = modelListInFlight.get(cacheKey);
    if (existingInFlight) {
      try {
        const models = await existingInFlight;
        return sendJson(res, 200, { ok: true, models, cached: true });
      } catch (err) {
        const msg = sanitizeAgentErr(err && err.message || 'COPILOT_MODELS_FAILED', 400);
        const isNoSub = /no active.*subscription|not enabled.*copilot|entitlement|copilot.*plan|403|forbidden/i.test(msg);
        const isAuthErr = /401|unauthorized|bad credentials|not authenticated/i.test(msg);
        return sendJson(res, isNoSub || isAuthErr ? 403 : 502, {
          error: isNoSub ? 'COPILOT_UNAVAILABLE_FOR_USER' : (isAuthErr ? 'COPILOT_AUTH_FAILED' : 'COPILOT_MODELS_FAILED'),
          message: msg,
        });
      }
    }

    if (!acquireUserSlot(auth.userId)) {
      return sendJson(res, 503, { error: 'AI_AGENT_BUSY' });
    }
    const fetchPromise = (async () => {
      try {
        const models = await withIsolatedCopilotClient(auth.userToken, async (client, baseDirectory) => {
          try {
            const raw = await client.listModels();
            const norm = normalizeModelList(raw);
            if (norm.length) return norm;
          } catch (listErr) {
            const m = String(listErr && listErr.message || '');
            // In SDK 2.0 multi-tenant mode, auth may be scoped strictly to createSession({ github: { token } }).
            if (/not authenticated|unauthenticated|authenticate/i.test(m) && typeof client.createSession === 'function') {
              const denyPerm = async () => ({ kind: 'denied-by-rules' });
              let probe = null;
              try {
                probe = await client.createSession({
                  workingDirectory: baseDirectory,
                  github: { token: auth.userToken },
                  availableTools: [],
                  onPermissionRequest: denyPerm,
                });
                let sessionModels = [];
                if (probe && typeof probe.listModels === 'function') {
                  sessionModels = normalizeModelList(await probe.listModels().catch(() => []));
                }
                return sessionModels.length ? sessionModels : FALLBACK_COPILOT_MODELS;
              } catch (sessErr) {
                let stNote = '';
                if (typeof client.getAuthStatus === 'function') {
                  try {
                    const st = await client.getAuthStatus();
                    if (st) stNote = ` | auth=${JSON.stringify({ ok: st.isAuthenticated, type: st.authType, msg: st.statusMessage }).slice(0, 120)}`;
                  } catch (_) {}
                }
                throw new Error(`${m} | sess=${String(sessErr && sessErr.message || sessErr).slice(0, 140)}${stNote}`);
              } finally {
                if (probe && typeof probe.disconnect === 'function') {
                  try { await probe.disconnect(); } catch (_) {}
                }
              }
            }
            throw listErr;
          }
          return FALLBACK_COPILOT_MODELS;
        });
        if (modelListCache.size > 500) modelListCache.delete(modelListCache.keys().next().value);
        modelListCache.set(cacheKey, { models, expiresAt: Date.now() + MODEL_CACHE_TTL_MS });
        return models;
      } finally {
        modelListInFlight.delete(cacheKey);
        releaseUserSlot(auth.userId);
      }
    })();
    modelListInFlight.set(cacheKey, fetchPromise);
    try {
      const models = await fetchPromise;
      return sendJson(res, 200, { ok: true, models });
    } catch (err) {
      const msg = sanitizeAgentErr(err && err.message || 'COPILOT_MODELS_FAILED', 400);
      console.error(`[ai-agent] /ai/models failed (uid=${auth.userId}, tokPrefix=${tokPrefix}):`, msg);
      const isNoSub = /no active.*subscription|not enabled.*copilot|entitlement|copilot.*plan|403|forbidden/i.test(msg);
      const isAuthErr = /401|unauthorized|bad credentials|not authenticated/i.test(msg);
      return sendJson(res, isNoSub || isAuthErr ? 403 : 502, {
        error: isNoSub ? 'COPILOT_UNAVAILABLE_FOR_USER' : (isAuthErr ? 'COPILOT_AUTH_FAILED' : 'COPILOT_MODELS_FAILED'),
        message: msg,
      });
    }
  }

  // 2) POST /ai/chat -> SSE streaming turn on the calling user's Copilot subscription (mode: "empty", zero OS tools)
  if (req.method === 'POST' && url.pathname === '/ai/chat') {
    const auth = verifyServiceAuth(req);
    if (!auth.ok) return sendJson(res, auth.status, { error: auth.error });

    if (auth.userToken.slice(0, 4) === 'ghp_') {
      return sendJson(res, 403, {
        error: 'CLASSIC_PAT_UNSUPPORTED',
        message: 'Classic GitHub PAT (ghp_) is not supported by Copilot SDK 2.0. Sign in with GitHub OAuth instead.',
      });
    }

    let body;
    try {
      const raw = await readBody(req);
      body = JSON.parse(raw);
    } catch (e) {
      return sendJson(res, e.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { error: e.message || 'INVALID_JSON' });
    }

    const prompt = String((body && body.prompt) || '').trim();
    const systemPrompt = String((body && body.systemPrompt) || '').trim();
    const requestedModel = String((body && body.model) || '').trim();
    const rawAttachments = Array.isArray(body && body.attachments) ? body.attachments.slice(0, 6) : [];
    if (!prompt) return sendJson(res, 400, { error: 'MISSING_PROMPT' });

    if (!acquireUserSlot(auth.userId)) {
      return sendJson(res, 503, { error: 'AI_AGENT_BUSY' });
    }

    let closed = false;
    let activeSessionRef = null;
    let activeClientRef = null;
    let triggerAbort = () => {};
    const abortPromise = new Promise((_, reject) => {
      triggerAbort = (reason) => reject(new Error(reason || 'CLIENT_DISCONNECTED'));
    });
    const abortActiveRun = (reason) => {
      closed = true;
      triggerAbort(reason);
      if (activeSessionRef) {
        try { if (typeof activeSessionRef.abort === 'function') activeSessionRef.abort().catch?.(() => {}); } catch (_) {}
        try { if (typeof activeSessionRef.disconnect === 'function') activeSessionRef.disconnect().catch?.(() => {}); } catch (_) {}
      }
      if (activeClientRef && typeof activeClientRef.stop === 'function') {
        try { activeClientRef.stop().catch?.(() => {}); } catch (_) {}
      }
    };
    req.on('close', () => {
      if (!res.writableEnded) abortActiveRun('CLIENT_DISCONNECTED');
    });
    res.on('error', () => {
      abortActiveRun('RES_ERROR');
    });

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    const emit = (obj) => {
      if (closed || res.writableEnded || res.destroyed) return;
      res.write(`data: ${JSON.stringify(obj)}\n\n`);
    };

    const timer = setTimeout(() => {
      if (!closed && !res.writableEnded) {
        emit({ error: 'COPILOT_TIMEOUT', message: 'La réponse Copilot a dépassé le délai limite.' });
        res.end();
      }
      abortActiveRun('COPILOT_TIMEOUT');
    }, REQUEST_TIMEOUT_MS);

    try {
      await withIsolatedCopilotClient(auth.userToken, async (client, baseDirectory) => {
        activeClientRef = client;
        if (closed) throw new Error('CLIENT_DISCONNECTED');
        const denyPerm = async () => ({ kind: 'denied-by-rules' });
        const baseSession = {
          workingDirectory: baseDirectory,
          streaming: true,
          availableTools: [],
          onPermissionRequest: denyPerm,
        };
        if (requestedModel && requestedModel !== 'auto' && /^[A-Za-z0-9._:/-]{1,80}$/.test(requestedModel) && !requestedModel.includes('..')) {
          baseSession.model = requestedModel;
        }
        if (systemPrompt) {
          baseSession.systemMessage = { mode: 'replace', content: systemPrompt };
        }
        const sessionOptsV2 = {
          ...baseSession,
          github: { token: auth.userToken },
          events: { streaming: true },
          permissions: { onRequest: denyPerm },
        };

        let session;
        try {
          session = await Promise.race([client.createSession(sessionOptsV2), abortPromise]);
        } catch (err) {
          if (closed) throw err;
          const m = String(err && err.message || '');
          if (/option|schema|unknown|invalid/i.test(m)) {
            session = await Promise.race([client.createSession({ ...baseSession, github: { token: auth.userToken } }), abortPromise]);
          } else {
            throw err;
          }
        }
        activeSessionRef = session;
        let streamedAny = false;
        let streamedReasoning = false;
        let emittedModel = '';
        const emitResolvedModel = (rawM) => {
          const clean = String(rawM || '').trim().slice(0, 80);
          if (!clean || clean.toLowerCase() === 'auto' || clean === emittedModel) return;
          emittedModel = clean;
          emit({ model: clean });
        };
        try {
          if (requestedModel && requestedModel !== 'auto') {
            emitResolvedModel(requestedModel);
          }
          if (typeof session.on === 'function') {
            session.on('session.start', (ev) => {
              const d = ev && ev.data;
              if (d) emitResolvedModel(d.selectedModel || d.model);
            });
            session.on('session.model_change', (ev) => {
              const d = ev && ev.data;
              if (d) emitResolvedModel(d.newModel || d.selectedModel || d.model);
            });
            session.on('assistant.turn_start', (ev) => {
              const d = ev && ev.data;
              if (d && (d.model || d.selectedModel)) emitResolvedModel(d.model || d.selectedModel);
              emit({ status: 'thinking' });
            });
            session.on('assistant.intent', (ev) => {
              const d = ev && ev.data;
              const intent = String((d && (d.intent || d.text || d.message)) || '').trim().slice(0, 220);
              if (intent) emit({ status: intent });
            });
            session.on('assistant.reasoning_delta', (ev) => {
              const d = ev && ev.data;
              const chunk = d && (d.deltaContent ?? d.delta ?? d.text ?? '');
              if (chunk) {
                streamedReasoning = true;
                emit({ thought: String(chunk) });
              }
            });
            session.on('assistant.reasoning', (ev) => {
              if (streamedReasoning) return;
              const d = ev && ev.data;
              const txt = d && (d.content ?? d.text ?? '');
              if (txt) {
                streamedReasoning = true;
                emit({ thought: String(txt) });
              }
            });
            session.on('assistant.usage', (ev) => {
              const d = ev && ev.data;
              if (d && d.model) emitResolvedModel(d.model);
            });
            session.on('assistant.message', (ev) => {
              const d = ev && ev.data;
              if (d && d.model) emitResolvedModel(d.model);
            });
            session.on('assistant.message_delta', (ev) => {
              const d = ev && ev.data;
              if (d && d.model) emitResolvedModel(d.model);
              const delta = d && (d.deltaContent ?? d.delta ?? '');
              if (delta) {
                streamedAny = true;
                emit({ delta: String(delta) });
              }
            });
          }
          const sdkAttachments = [];
          if (rawAttachments.length) {
            const attDir = path.resolve(baseDirectory, 'att');
            fs.mkdirSync(attDir, { recursive: true });
            let totalImgBytes = 0;
            rawAttachments.forEach((a, idx) => {
              if (!a || typeof a.dataBase64 !== 'string') return;
              const mime = String(a.mimeType || '').trim().toLowerCase();
              const ext = ALLOWED_IMG_MIMES.get(mime);
              if (!ext) return;
              const b64 = a.dataBase64.replace(/\s+/g, '');
              if (!b64 || b64.length > 3 * 1024 * 1024 || !/^[A-Za-z0-9+/=]+$/.test(b64)) return;
              const buf = Buffer.from(b64, 'base64');
              if (!buf.length || buf.length > MAX_IMG_BYTES || totalImgBytes + buf.length > MAX_TOTAL_IMG_BYTES) return;
              if (!hasValidImageMagic(buf, mime)) return;
              totalImgBytes += buf.length;
              const safeBase = String(a.name || `img_${idx}`).replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '').slice(0, 50) || `img_${idx}`;
              const fname = safeBase.toLowerCase().endsWith(ext) ? `${idx}_${safeBase}` : `${idx}_${safeBase}${ext}`;
              const dest = path.resolve(attDir, fname);
              if (!dest.startsWith(attDir + path.sep)) return;
              try {
                fs.writeFileSync(dest, buf);
                sdkAttachments.push({ type: 'file', path: dest });
              } catch (_) {}
            });
          }
          let finalRes;
          if (sdkAttachments.length) {
            try {
              finalRes = await Promise.race([session.sendAndWait({ prompt, attachments: sdkAttachments }), abortPromise]);
            } catch (attErr) {
              if (closed) throw attErr;
              finalRes = await Promise.race([session.sendAndWait({ prompt }), abortPromise]);
            }
          } else {
            finalRes = await Promise.race([session.sendAndWait({ prompt }), abortPromise]);
          }
          emitResolvedModel(
            (finalRes && finalRes.data && (finalRes.data.model || finalRes.data.selectedModel))
            || (finalRes && (finalRes.model || finalRes.selectedModel))
            || (session && (session.model || session.selectedModel || (session.state && session.state.model))),
          );
          if (!emittedModel && typeof session.getModel === 'function') {
            try {
              const sm = await session.getModel();
              emitResolvedModel(typeof sm === 'string' ? sm : (sm && (sm.id || sm.model || sm.name)));
            } catch (_) {}
          }
          if (!emittedModel && typeof session.getMessages === 'function') {
            try {
              const hist = await session.getMessages();
              if (Array.isArray(hist)) {
                for (let i = hist.length - 1; i >= 0; i--) {
                  const d = hist[i] && hist[i].data;
                  const cand = d && (d.newModel || d.model || d.selectedModel);
                  if (cand && String(cand).toLowerCase() !== 'auto') {
                    emitResolvedModel(cand);
                    break;
                  }
                }
              }
            } catch (_) {}
          }
          if (!streamedReasoning) {
            const fallbackThought = String(
              (finalRes && finalRes.data && (finalRes.data.reasoningText || finalRes.data.reasoning))
              || (finalRes && (finalRes.reasoningText || finalRes.reasoning))
              || '',
            ).trim();
            if (fallbackThought) emit({ thought: fallbackThought });
          }
          if (!streamedAny) {
            const fallbackTxt = String(
              (finalRes && finalRes.data && (finalRes.data.content || finalRes.data.text))
              || (finalRes && (finalRes.content || finalRes.text))
              || '',
            );
            if (fallbackTxt) emit({ delta: fallbackTxt });
          }
          emit({ done: true });
        } finally {
          activeSessionRef = null;
          try { if (typeof session.disconnect === 'function') await session.disconnect(); } catch (_) {}
        }
      });
    } catch (err) {
      if (!closed) {
        const msg = sanitizeAgentErr(err && err.message || 'COPILOT_CHAT_FAILED', 320);
        console.error(`[ai-agent] /ai/chat failed (uid=${auth.userId}, tokPrefix=${auth.userToken.slice(0, 4)}):`, msg);
        emit({ error: 'COPILOT_CHAT_FAILED', message: msg });
      }
    } finally {
      clearTimeout(timer);
      activeSessionRef = null;
      activeClientRef = null;
      releaseUserSlot(auth.userId);
      if (!res.writableEnded && !res.destroyed) res.end();
    }
    return;
  }

  return sendJson(res, 404, { error: 'NOT_FOUND' });
});

server.headersTimeout = 15_000;
server.requestTimeout = 125_000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`[latexnc-ai-agent] Listening on :${PORT} (copilot-sdk-v2 empty-mode)`);
});
