/**
 * Cryptography, HttpOnly AES-256-GCM cookies (sessions & user-bound BYOK AI keys),
 * CSRF double-submit verification, and HMAC-SHA256 realtime certificates.
 */

import {
  SESSION_COOKIE,
  CSRF_COOKIE,
  AI_KEYS_COOKIE,
  AI_KEYS_TTL_SEC,
  AI_BYOK_PROVIDERS,
  SESSION_TTL_SEC,
  MAX_SESSION_AGE_MS,
  isOriginAllowed,
} from './config.js';
import { checkSessionRevocation } from './kv.js';

export function parseCookies(request) {
  const raw = request.headers.get('Cookie') || '';
  const out = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      try { out[k] = decodeURIComponent(v); } catch (_) { out[k] = v; }
    }
  }
  return out;
}

export function timingSafeStrEq(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  if (!sa || sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  return diff === 0;
}

export function b64uEncode(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64uDecode(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function randomHex(nBytes = 16) {
  const b = crypto.getRandomValues(new Uint8Array(nBytes));
  return Array.from(b).map((x) => x.toString(16).padStart(2, '0')).join('');
}

export function hasValidSessionSecret(env) {
  return Boolean(env && typeof env.SESSION_SECRET === 'string' && env.SESSION_SECRET.length >= 32);
}

async function getSessionKey(env) {
  if (!hasValidSessionSecret(env)) throw new Error('SERVER_MISCONFIGURED: SESSION_SECRET must be >= 32 chars');
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(env.SESSION_SECRET));
  return crypto.subtle.importKey('raw', hash, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function sealSession(payload, env) {
  const key = await getSessionKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const pt = new TextEncoder().encode(JSON.stringify(payload));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, pt));
  const combined = new Uint8Array(iv.length + ct.length);
  combined.set(iv, 0);
  combined.set(ct, iv.length);
  return b64uEncode(combined);
}

export async function unsealSession(cookieVal, env) {
  if (!cookieVal || !hasValidSessionSecret(env)) return { ok: false, status: 401, error: 'UNAUTHENTICATED' };
  try {
    const key = await getSessionKey(env);
    const bytes = b64uDecode(cookieVal);
    if (bytes.length < 28) return { ok: false, status: 401, error: 'UNAUTHENTICATED' };
    const iv = bytes.slice(0, 12);
    const ct = bytes.slice(12);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
    const data = JSON.parse(new TextDecoder().decode(pt));
    if (!data || !data.token || !data.exp || Date.now() > data.exp) {
      return { ok: false, status: 401, error: 'SESSION_EXPIRED' };
    }
    if (data.iat && (Date.now() - Number(data.iat) > MAX_SESSION_AGE_MS)) {
      return { ok: false, status: 401, error: 'SESSION_EXPIRED' };
    }
    const rev = await checkSessionRevocation(data.sid || '', data.id, data.iat || 0, env);
    if (!rev.ok) return rev;
    return { ok: true, data };
  } catch (_) {
    return { ok: false, status: 401, error: 'INVALID_SESSION' };
  }
}

export async function issueSessionCookies(token, user, env, existingSid = '', existingIat = 0) {
  const sid = existingSid || randomHex(16);
  const iat = existingIat || Date.now();
  const exp = Date.now() + SESSION_TTL_SEC * 1000;
  const sealed = await sealSession({ sid, iat, token, login: user.login, id: user.id, exp }, env);
  const csrfToken = randomHex(16);
  const setCookies = [
    `${SESSION_COOKIE}=${encodeURIComponent(sealed)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL_SEC}`,
    `${CSRF_COOKIE}=${encodeURIComponent(csrfToken)}; Secure; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL_SEC}`,
  ];
  return { sid, iat, exp, csrfToken, setCookies };
}

async function getAiKeysCryptoKey(env) {
  if (!hasValidSessionSecret(env)) throw new Error('SERVER_MISCONFIGURED');
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`ai-keys-v1:${env.SESSION_SECRET}`));
  return crypto.subtle.importKey('raw', hash, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function sealAiKeysCookie(userId, keysObj, env) {
  const key = await getAiKeysCryptoKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const pt = new TextEncoder().encode(JSON.stringify({ uid: String(userId), keys: keysObj || {}, iat: Date.now() }));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, pt));
  const combined = new Uint8Array(iv.length + ct.length);
  combined.set(iv, 0);
  combined.set(ct, iv.length);
  return `${AI_KEYS_COOKIE}=${encodeURIComponent(b64uEncode(combined))}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${AI_KEYS_TTL_SEC}`;
}

export async function unsealAiKeysCookie(request, expectedUserId, env) {
  const cookies = parseCookies(request);
  const raw = cookies[AI_KEYS_COOKIE];
  if (!raw || !hasValidSessionSecret(env)) return {};
  try {
    const key = await getAiKeysCryptoKey(env);
    const bytes = b64uDecode(raw);
    if (bytes.length < 28) return {};
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, key, bytes.slice(12));
    const parsed = JSON.parse(new TextDecoder().decode(pt));
    // Strict binding to authenticated numeric GitHub user ID + server-side TTL enforcement
    if (!parsed || String(parsed.uid) !== String(expectedUserId) || !parsed.keys || typeof parsed.keys !== 'object') {
      return {};
    }
    const iatMs = Number(parsed.iat || 0);
    if (!Number.isFinite(iatMs) || iatMs <= 0 || Date.now() - iatMs > AI_KEYS_TTL_SEC * 1000) {
      return {};
    }
    const clean = {};
    for (const p of AI_BYOK_PROVIDERS) {
      if (typeof parsed.keys[p] === 'string' && parsed.keys[p].trim()) clean[p] = parsed.keys[p].trim();
    }
    return clean;
  } catch (_) {
    return {};
  }
}

// HMAC-SHA256 signing for realtime participant role certificates
async function getRtCertHmacKey(env) {
  if (!hasValidSessionSecret(env)) throw new Error('SERVER_MISCONFIGURED');
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`rt-cert-v1:${env.SESSION_SECRET}`));
  return crypto.subtle.importKey('raw', hash, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function signRtCert(certJsonStr, env) {
  const key = await getRtCertHmacKey(env);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(certJsonStr)));
  return b64uEncode(sig);
}

export async function verifyRtCert(certJsonStr, sigB64u, env) {
  if (!certJsonStr || !sigB64u || !hasValidSessionSecret(env)) return false;
  try {
    const key = await getRtCertHmacKey(env);
    const sigBytes = b64uDecode(sigB64u);
    return await crypto.subtle.verify('HMAC', key, sigBytes, new TextEncoder().encode(certJsonStr));
  } catch (_) {
    return false;
  }
}

export function verifyCsrf(request, auth, env) {
  if (!isOriginAllowed(request, env)) return { ok: false, reason: 'ORIGIN_NOT_ALLOWED' };
  if (auth && auth.fromCookie) {
    const hdr = request.headers.get('X-LaTeXNC-CSRF') || '';
    if (!hdr || !auth.csrfCookie || !timingSafeStrEq(hdr, auth.csrfCookie)) {
      return { ok: false, reason: 'CSRF_TOKEN_MISMATCH' };
    }
  }
  return { ok: true };
}
