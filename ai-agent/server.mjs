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
import { CopilotClient } from '@microsoft/copilot-sdk';

const PORT = parseInt(process.env.PORT || '8788', 10);
const API_KEY = String(process.env.AI_AGENT_API_KEY || '').trim();
const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB max JSON prompt + project context
const MAX_CONCURRENT = 8;
const MODEL_CACHE_TTL_MS = 120_000;
const REQUEST_TIMEOUT_MS = 110_000;

let activeSessions = 0;
const modelListCache = new Map(); // hmac(userId) -> { models, expiresAt }

function timingSafeStrEq(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ba.length !== bb.length || ba.length === 0) return false;
  return crypto.timingSafeEqual(ba, bb);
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

async function withIsolatedCopilotClient(userToken, fn) {
  // SDK 2.0 empty mode strictly requires an explicit baseDirectory (or sessionFs).
  // We allocate an isolated ephemeral temp dir per request and wipe it in finally{}.
  const baseDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'lnc-cp-'));
  const optionVariants = [
    { mode: 'empty', baseDirectory, github: { token: userToken, useLoggedInUser: false }, gitHubToken: userToken, githubToken: userToken, useLoggedInUser: false },
    { mode: 'empty', baseDirectory, github: { token: userToken, useLoggedInUser: false } },
    { mode: 'empty', baseDirectory, gitHubToken: userToken, useLoggedInUser: false },
    { mode: 'empty', baseDirectory, githubToken: userToken, useLoggedInUser: false },
  ];
  let lastErr = null;
  try {
    for (let i = 0; i < optionVariants.length; i++) {
      const opts = optionVariants[i];
      let client = null;
      try {
        client = new CopilotClient(opts);
        if (typeof client.start === 'function') await client.start();
        return await fn(client);
      } catch (err) {
        lastErr = err;
        const msg = String(err && err.message || err);
        // Only retry alternate option shapes if the error looks like an option/auth-shape mismatch
        const retryable = i < optionVariants.length - 1 && /option|schema|unknown|invalid|token|auth|unauthenticated|credential|not logged/i.test(msg);
        if (!retryable) throw err;
      } finally {
        if (client && typeof client.stop === 'function') {
          try { await client.stop(); } catch (_) {}
        }
      }
    }
    throw lastErr || new Error('COPILOT_CLIENT_INIT_FAILED');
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
      sdk: '@microsoft/copilot-sdk',
      authConfigured: API_KEY.length >= 16,
      activeSessions,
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

    const cacheKey = crypto.createHmac('sha256', API_KEY).update(`models:${auth.userId}`).digest('hex').slice(0, 24);
    const hit = modelListCache.get(cacheKey);
    if (hit && Date.now() < hit.expiresAt) {
      return sendJson(res, 200, { ok: true, models: hit.models, cached: true });
    }

    if (activeSessions >= MAX_CONCURRENT) {
      return sendJson(res, 503, { error: 'AI_AGENT_BUSY' });
    }
    activeSessions++;
    try {
      const models = await withIsolatedCopilotClient(auth.userToken, async (client) => {
        let raw;
        try {
          raw = await client.listModels();
        } catch (err) {
          const m = String(err && err.message || '');
          if (/auth|token|logged|credential/i.test(m)) {
            raw = await client.listModels({ github: { token: auth.userToken } });
          } else {
            throw err;
          }
        }
        return normalizeModelList(raw);
      });
      if (modelListCache.size > 500) modelListCache.delete(modelListCache.keys().next().value);
      modelListCache.set(cacheKey, { models, expiresAt: Date.now() + MODEL_CACHE_TTL_MS });
      return sendJson(res, 200, { ok: true, models });
    } catch (err) {
      const msg = String(err && err.message || 'COPILOT_MODELS_FAILED').slice(0, 320);
      console.error(`[ai-agent] /ai/models failed (uid=${auth.userId}, tokPrefix=${tokPrefix}):`, msg);
      const isNoSub = /no active.*subscription|not enabled.*copilot|entitlement|copilot.*plan|403|forbidden/i.test(msg);
      const isAuthErr = /401|unauthorized|bad credentials|not authenticated/i.test(msg);
      return sendJson(res, isNoSub || isAuthErr ? 403 : 502, {
        error: isNoSub ? 'COPILOT_UNAVAILABLE_FOR_USER' : (isAuthErr ? 'COPILOT_AUTH_FAILED' : 'COPILOT_MODELS_FAILED'),
        message: msg,
      });
    } finally {
      activeSessions = Math.max(0, activeSessions - 1);
    }
  }

  // 2) POST /ai/chat -> SSE streaming turn on the calling user's Copilot subscription (mode: "empty", zero OS tools)
  if (req.method === 'POST' && url.pathname === '/ai/chat') {
    const auth = verifyServiceAuth(req);
    if (!auth.ok) return sendJson(res, auth.status, { error: auth.error });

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
    if (!prompt) return sendJson(res, 400, { error: 'MISSING_PROMPT' });

    if (activeSessions >= MAX_CONCURRENT) {
      return sendJson(res, 503, { error: 'AI_AGENT_BUSY' });
    }
    activeSessions++;

    let closed = false;
    req.on('close', () => { closed = true; });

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
    }, REQUEST_TIMEOUT_MS);

    try {
      await withIsolatedCopilotClient(auth.userToken, async (client) => {
        const denyPerm = async () => ({ kind: 'denied-by-rules' });
        const baseSession = {
          streaming: true,
          availableTools: [],
          onPermissionRequest: denyPerm,
        };
        if (requestedModel && requestedModel !== 'auto' && /^[A-Za-z0-9._:/-]{1,80}$/.test(requestedModel)) {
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
          session = await client.createSession(sessionOptsV2);
        } catch (err) {
          const m = String(err && err.message || '');
          if (/option|schema|unknown|invalid/i.test(m)) {
            session = await client.createSession({ ...baseSession, github: { token: auth.userToken } });
          } else {
            throw err;
          }
        }
        let streamedAny = false;
        try {
          if (typeof session.on === 'function') {
            session.on('assistant.message_delta', (ev) => {
              const delta = ev && ev.data && (ev.data.deltaContent ?? ev.data.delta ?? '');
              if (delta) {
                streamedAny = true;
                emit({ delta: String(delta) });
              }
            });
          }
          const finalRes = await session.sendAndWait({ prompt });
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
          try { if (typeof session.disconnect === 'function') await session.disconnect(); } catch (_) {}
        }
      });
    } catch (err) {
      const msg = String(err && err.message || 'COPILOT_CHAT_FAILED').slice(0, 320);
      console.error(`[ai-agent] /ai/chat failed (uid=${auth.userId}, tokPrefix=${auth.userToken.slice(0, 4)}):`, msg);
      emit({ error: 'COPILOT_CHAT_FAILED', message: msg });
    } finally {
      clearTimeout(timer);
      activeSessions = Math.max(0, activeSessions - 1);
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
