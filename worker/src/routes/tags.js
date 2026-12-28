/**
 * Cross-device personal Project Tags sync (GET / PUT /api/user/tags -> KV key tags:<numericUserId>).
 */

import { jsonResp, kvMissingResp, auditLog } from '../config.js';
import {
  checkRateLimit,
  hasRevocationKv,
  userTagsMirror,
  sanitizeUserTagsPayload,
} from '../kv.js';
import { verifyCsrf } from '../crypto.js';
import {
  getAuthContext,
  authGuardResp,
  checkBanStatusServerSide,
  banRejectionResp,
} from '../github.js';

export async function handleTagsRoutes(request, url, env) {
  if (url.pathname !== '/api/user/tags' || (request.method !== 'GET' && request.method !== 'PUT')) {
    return null;
  }

  if (!hasRevocationKv(env)) return kvMissingResp(request, env);
  const auth = await getAuthContext(request, env);
  if (!auth || auth.serviceUnavailable) return authGuardResp(auth, request, env);
  if (request.method === 'PUT') {
    const csrf = verifyCsrf(request, auth, env);
    if (!csrf.ok) return jsonResp({ error: csrf.reason }, 403, request, env);
  }
  const banSt = await checkBanStatusServerSide(auth.user, auth.isSiteAdmin, auth.token, env);
  if (banSt !== 'allowed') return banRejectionResp(banSt, request, env);

  const uid = String(auth.user.id || '').trim();
  if (!/^\d+$/.test(uid)) return jsonResp({ error: 'INVALID_USER_ID' }, 400, request, env);
  const kvKey = `tags:${uid}`;

  if (request.method === 'GET') {
    if (!checkRateLimit(`tags-get:${uid}`, 60, 60_000)) {
      return jsonResp({ error: 'RATE_LIMITED' }, 429, request, env);
    }
    const mirror = userTagsMirror.get(uid);
    if (mirror && Date.now() < mirror.expiresAt) {
      return jsonResp({ ok: true, ...mirror.data }, 200, request, env);
    }
    try {
      const raw = await env.REVOKED_SESSIONS.get(kvKey);
      const parsed = raw ? sanitizeUserTagsPayload(JSON.parse(raw)) : { tags: [], map: {}, updatedAt: 0 };
      userTagsMirror.set(uid, { data: parsed, expiresAt: Date.now() + 30_000 });
      if (userTagsMirror.size > 500) userTagsMirror.delete(userTagsMirror.keys().next().value);
      return jsonResp({ ok: true, ...parsed }, 200, request, env);
    } catch (_) {
      return jsonResp({ ok: true, tags: [], map: {}, updatedAt: 0 }, 200, request, env);
    }
  }

  if (!checkRateLimit(`tags-put:${uid}`, 30, 60_000)) {
    return jsonResp({ error: 'RATE_LIMITED' }, 429, request, env);
  }
  const rawBody = await request.text();
  if (rawBody.length > 32 * 1024) {
    return jsonResp({ error: 'PAYLOAD_TOO_LARGE' }, 413, request, env);
  }
  let parsedBody = null;
  try { parsedBody = JSON.parse(rawBody || '{}'); } catch (_) {
    return jsonResp({ error: 'INVALID_JSON' }, 400, request, env);
  }
  const clean = sanitizeUserTagsPayload(parsedBody);
  clean.updatedAt = Date.now();
  try {
    await env.REVOKED_SESSIONS.put(kvKey, JSON.stringify(clean));
    userTagsMirror.set(uid, { data: clean, expiresAt: Date.now() + 60_000 });
    if (userTagsMirror.size > 500) userTagsMirror.delete(userTagsMirror.keys().next().value);
    return jsonResp({ ok: true, ...clean }, 200, request, env);
  } catch (err) {
    auditLog({ event: 'user_tags_kv_write_failed', userId: uid, message: String(err && err.message || err) });
    return jsonResp({ error: 'TAGS_STORAGE_UNAVAILABLE' }, 503, request, env);
  }
}
