/**
 * Cloudflare KV revocation storage, in-isolate mirrors, sliding-window rate limiter,
 * per-user tags payload sanitizer, and AI model list cache.
 */

import {
  SESSION_TTL_SEC,
  KV_CACHE_TTL_SEC,
  auditLog,
} from './config.js';

// Per-isolate sliding window rate limiter (see SECURITY.md for distributed scaling options)
const rateBuckets = new Map();
export function checkRateLimit(key, maxReqs, windowMs) {
  const now = Date.now();
  let arr = rateBuckets.get(key);
  if (!arr) { arr = []; rateBuckets.set(key, arr); }
  while (arr.length && now - arr[0] > windowMs) arr.shift();
  if (arr.length >= maxReqs) return false;
  arr.push(now);
  if (rateBuckets.size > 2000) {
    for (const [k, v] of rateBuckets.entries()) {
      if (!v.length || now - v[v.length - 1] > windowMs) rateBuckets.delete(k);
    }
  }
  return true;
}

// Distributed revocation via mandatory KV binding REVOKED_SESSIONS + 30s negative read cache (quota protection)
export const revokedSessions = new Map();     // write-through local mirror: sid -> expiresAtMs
export const revokedUserBefore = new Map();   // write-through local mirror: userIdStr -> revokedAtMs
export const kvNegCache = new Map();          // "rev:<sid>" | "urev:<uid>" -> expiresAtMs
export const userTagsMirror = new Map();      // write-through local mirror: userIdStr -> { data, expiresAt }
export const aiModelsCache = new Map();       // sha256(agentUrls|userId|token) -> { models, expiresAt }

export async function aiModelsCacheKey(agentUrls, userId, token) {
  const raw = `${agentUrls.join(',')}|${String(userId)}|${String(token || '')}`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function sanitizeUserTagsPayload(raw) {
  const tags = [];
  const seenIds = new Set();
  if (raw && Array.isArray(raw.tags)) {
    for (const t of raw.tags) {
      if (tags.length >= 60) break;
      if (!t || typeof t !== 'object') continue;
      const id = String(t.id || '').trim();
      const name = String(t.name || '').trim().slice(0, 32);
      const colRaw = String(t.color || '').trim();
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || !name || seenIds.has(id)) continue;
      const color = /^#[0-9a-fA-F]{6}$/.test(colRaw) ? colRaw : '#3B82F6';
      seenIds.add(id);
      tags.push({ id, name, color });
    }
  }
  const map = {};
  if (raw && raw.map && typeof raw.map === 'object' && !Array.isArray(raw.map)) {
    let repoCount = 0;
    for (const [fullName, arr] of Object.entries(raw.map)) {
      if (repoCount >= 300) break;
      if (!/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(fullName)) continue;
      if (!Array.isArray(arr)) continue;
      const cleanIds = [];
      const seenRepoIds = new Set();
      for (const tid of arr) {
        if (cleanIds.length >= 20) break;
        const s = String(tid || '').trim();
        if (seenIds.has(s) && !seenRepoIds.has(s)) {
          seenRepoIds.add(s);
          cleanIds.push(s);
        }
      }
      if (cleanIds.length) {
        map[fullName] = cleanIds;
        repoCount++;
      }
    }
  }
  const updatedAt = Number.isFinite(Number(raw && raw.updatedAt)) && Number(raw.updatedAt) > 0
    ? Math.floor(Number(raw.updatedAt))
    : 0;
  return { tags, map, updatedAt };
}

export function hasRevocationKv(env) {
  return Boolean(
    env &&
    env.REVOKED_SESSIONS &&
    typeof env.REVOKED_SESSIONS.get === 'function' &&
    typeof env.REVOKED_SESSIONS.put === 'function',
  );
}

function setKvNeg(key, nowMs) {
  kvNegCache.set(key, nowMs + KV_CACHE_TTL_SEC * 1000);
  if (kvNegCache.size > 5000) kvNegCache.delete(kvNegCache.keys().next().value);
}

export async function revokeSessionId(sid, expMs, env) {
  if (!sid) return;
  if (!hasRevocationKv(env)) throw new Error('REVOCATION_KV_MISSING');
  const ttlSec = Math.max(60, Math.ceil(((expMs || (Date.now() + SESSION_TTL_SEC * 1000)) - Date.now()) / 1000));
  await env.REVOKED_SESSIONS.put(`rev:${sid}`, '1', { expirationTtl: ttlSec });
  kvNegCache.delete(`rev:${sid}`);
  revokedSessions.set(sid, Date.now() + ttlSec * 1000);
  if (revokedSessions.size > 5000) {
    const now = Date.now();
    for (const [k, exp] of revokedSessions.entries()) {
      if (exp <= now) revokedSessions.delete(k);
    }
  }
}

export async function revokeAllUserSessions(userId, env) {
  const uid = String(userId || '').trim();
  if (!/^\d+$/.test(uid)) throw new Error('INVALID_USER_ID');
  if (!hasRevocationKv(env)) throw new Error('REVOCATION_KV_MISSING');
  const now = Date.now();
  await env.REVOKED_SESSIONS.put(`urev:${uid}`, String(now), { expirationTtl: SESSION_TTL_SEC });
  kvNegCache.delete(`urev:${uid}`);
  revokedUserBefore.set(uid, now);
  if (revokedUserBefore.size > 5000) revokedUserBefore.delete(revokedUserBefore.keys().next().value);
  return now;
}

// Fail-closed revocation check: missing KV -> 503 SERVER_MISCONFIGURED; KV error -> 503 REVOCATION_STORE_UNAVAILABLE
export async function checkSessionRevocation(sid, userId, iatMs, env) {
  if (!hasRevocationKv(env)) {
    return { ok: false, status: 503, error: 'SERVER_MISCONFIGURED', message: 'Stockage KV REVOKED_SESSIONS requis non configuré.' };
  }
  const now = Date.now();
  const uid = userId !== undefined && userId !== null ? String(userId) : '';
  const issuedAt = Number(iatMs || 0);

  // 1) Local write-through fast rejection (same-isolate immediacy)
  if (sid) {
    const localExp = revokedSessions.get(sid);
    if (localExp && localExp > now) return { ok: false, status: 401, error: 'SESSION_REVOKED' };
    if (localExp) revokedSessions.delete(sid);
  }
  if (uid) {
    const localRevAt = revokedUserBefore.get(uid);
    if (localRevAt && issuedAt <= localRevAt) return { ok: false, status: 401, error: 'USER_SESSIONS_REVOKED' };
  }

  // 2) Distributed KV check with 30s edge cacheTtl + 30s in-isolate negative cache (stays far under Free Plan quotas)
  try {
    if (sid) {
      const sidKey = `rev:${sid}`;
      const negExp = kvNegCache.get(sidKey);
      if (!negExp || now >= negExp) {
        const v = await env.REVOKED_SESSIONS.get(sidKey, { cacheTtl: KV_CACHE_TTL_SEC });
        if (v) {
          revokedSessions.set(sid, now + SESSION_TTL_SEC * 1000);
          return { ok: false, status: 401, error: 'SESSION_REVOKED' };
        }
        setKvNeg(sidKey, now);
      }
    }
    if (uid) {
      const uKey = `urev:${uid}`;
      const negExp = kvNegCache.get(uKey);
      if (!negExp || now >= negExp) {
        const v = await env.REVOKED_SESSIONS.get(uKey, { cacheTtl: KV_CACHE_TTL_SEC });
        if (v) {
          const revAt = Number(v);
          if (Number.isFinite(revAt) && revAt > 0) {
            revokedUserBefore.set(uid, revAt);
            if (issuedAt <= revAt) return { ok: false, status: 401, error: 'USER_SESSIONS_REVOKED' };
          }
        }
        setKvNeg(uKey, now);
      }
    }
  } catch (err) {
    auditLog({ event: 'kv_revocation_check_failed', message: String(err && err.message || err) });
    return { ok: false, status: 503, error: 'REVOCATION_STORE_UNAVAILABLE', message: 'Service de révocation de session indisponible.' };
  }

  return { ok: true };
}
