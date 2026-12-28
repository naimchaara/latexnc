/**
 * Realtime collaboration certificate routes:
 *  - POST /api/rt/ticket -> Issue short-lived (7 min) HMAC-signed ECDSA P-256 identity & role certificate
 *  - POST /api/rt/verify -> Verify cert HMAC, expiry, LIVE numeric-ID ban status, and live GitHub repo permissions
 */

import {
  RT_CERT_TTL_MS,
  RT_PERM_CACHE_TTL_MS,
  getAdminIdList,
  jsonResp,
  kvMissingResp,
} from '../config.js';
import { hasRevocationKv } from '../kv.js';
import {
  hasValidSessionSecret,
  signRtCert,
  verifyRtCert,
  verifyCsrf,
} from '../crypto.js';
import {
  rtPermCache,
  githubFetch,
  getAuthContext,
  authGuardResp,
  checkBanStatusServerSide,
  banRejectionResp,
} from '../github.js';

export async function handleRealtimeRoutes(request, url, env) {
  // 6) POST /api/rt/ticket -> Issue short-lived (7 min) Worker-signed identity & role certificate
  if (url.pathname === '/api/rt/ticket' && request.method === 'POST') {
    if (!hasValidSessionSecret(env)) return jsonResp({ error: 'SERVER_MISCONFIGURED' }, 500, request, env);
    if (!hasRevocationKv(env)) return kvMissingResp(request, env);
    const auth = await getAuthContext(request, env);
    if (!auth || auth.serviceUnavailable) return authGuardResp(auth, request, env);
    const csrf = verifyCsrf(request, auth, env);
    if (!csrf.ok) return jsonResp({ error: csrf.reason }, 403, request, env);
    const banSt = await checkBanStatusServerSide(auth.user, auth.isSiteAdmin, auth.token, env);
    if (banSt !== 'allowed') return banRejectionResp(banSt, request, env);

    const body = await request.json().catch(() => ({}));
    const reqOwner = String(body.owner || '').trim();
    const reqRepo = String(body.repo || '').trim();
    const pubJwk = body.pubJwk;
    if (
      !/^[A-Za-z0-9_.-]{1,100}$/.test(reqOwner)
      || !/^[A-Za-z0-9_.-]{1,100}$/.test(reqRepo)
      || !pubJwk || pubJwk.kty !== 'EC' || pubJwk.crv !== 'P-256' || !pubJwk.x || !pubJwk.y
    ) {
      return jsonResp({ error: 'INVALID_RT_TICKET_REQUEST' }, 400, request, env);
    }
    const repoRes = await githubFetch(`/repos/${encodeURIComponent(reqOwner)}/${encodeURIComponent(reqRepo)}`, auth.token);
    if (!repoRes.ok || !repoRes.json) return jsonResp({ error: 'REPO_FORBIDDEN' }, 403, request, env);

    // Canonicalize owner/repo from GitHub response (blocks stale-owner bypass after repository transfer/rename)
    const canonicalFull = (typeof repoRes.json.full_name === 'string' && repoRes.json.full_name.includes('/'))
      ? repoRes.json.full_name.toLowerCase()
      : `${reqOwner.toLowerCase()}/${reqRepo.toLowerCase()}`;
    const perms = repoRes.json.permissions || {};
    const canWrite = Boolean(perms.push || perms.admin);
    const now = Date.now();
    const certObj = {
      login: auth.user.login,
      userId: auth.user.id,
      role: canWrite ? 'write' : 'read',
      repo: canonicalFull,
      pubJwk: { kty: 'EC', crv: 'P-256', x: String(pubJwk.x), y: String(pubJwk.y) },
      iat: now,
      exp: now + RT_CERT_TTL_MS, // Short 7-minute lifetime
    };
    const certStr = JSON.stringify(certObj);
    const certSig = await signRtCert(certStr, env);
    return jsonResp({ ok: true, certStr, certSig, role: certObj.role, exp: certObj.exp }, 200, request, env);
  }

  // 7) POST /api/rt/verify -> Verify cert HMAC, expiry, LIVE numeric-ID ban status, AND live repo permissions!
  if (url.pathname === '/api/rt/verify' && request.method === 'POST') {
    if (!hasValidSessionSecret(env)) return jsonResp({ error: 'SERVER_MISCONFIGURED' }, 500, request, env);
    if (!hasRevocationKv(env)) return kvMissingResp(request, env);
    const auth = await getAuthContext(request, env);
    if (!auth || auth.serviceUnavailable) return authGuardResp(auth, request, env);
    const csrf = verifyCsrf(request, auth, env);
    if (!csrf.ok) return jsonResp({ error: csrf.reason }, 403, request, env);
    const callerBan = await checkBanStatusServerSide(auth.user, auth.isSiteAdmin, auth.token, env);
    if (callerBan !== 'allowed') return banRejectionResp(callerBan, request, env);

    const body = await request.json().catch(() => ({}));
    const certStr = String(body.certStr || '');
    const certSig = String(body.certSig || '');
    const ok = await verifyRtCert(certStr, certSig, env);
    if (!ok) return jsonResp({ valid: false, reason: 'BAD_SIGNATURE' }, 200, request, env);
    let cert = null;
    try { cert = JSON.parse(certStr); } catch (_) { return jsonResp({ valid: false, reason: 'BAD_CERT' }, 200, request, env); }
    if (!cert || !cert.exp || Date.now() > cert.exp || !cert.login || !cert.repo) {
      return jsonResp({ valid: false, expired: true }, 200, request, env);
    }

    // Re-verify cert holder is NOT banned by numeric userId (and legacy login)
    const [rOwner, rName] = String(cert.repo).split('/');
    if (!rOwner || !rName) return jsonResp({ valid: false, reason: 'BAD_REPO' }, 200, request, env);
    const permCacheKey = `${rOwner.toLowerCase()}/${rName.toLowerCase()}:${cert.login.toLowerCase()}`;

    const isCertAdmin = getAdminIdList(env).includes(String(cert.userId || ''));
    const peerBan = await checkBanStatusServerSide({ id: cert.userId, login: cert.login }, isCertAdmin, auth.token, env);
    if (peerBan !== 'allowed') {
      rtPermCache.delete(permCacheKey);
      return jsonResp({ valid: false, reason: peerBan === 'banned' ? 'PEER_BANNED' : 'BAN_CHECK_UNAVAILABLE' }, 200, request, env);
    }

    // Re-verify cert holder STILL has the claimed role on the repository (25s bounded server cache)
    if (cert.login.toLowerCase() !== rOwner.toLowerCase()) {
      const nowMs = Date.now();
      let pLevel = '';
      const cachedPerm = rtPermCache.get(permCacheKey);
      if (cachedPerm && nowMs < cachedPerm.expiresAt) {
        pLevel = cachedPerm.permission;
      } else {
        const permRes = await githubFetch(
          `/repos/${encodeURIComponent(rOwner)}/${encodeURIComponent(rName)}/collaborators/${encodeURIComponent(cert.login)}/permission`,
          auth.token,
        );
        if (!permRes.ok || !permRes.json) {
          rtPermCache.delete(permCacheKey);
          return jsonResp({ valid: false, reason: 'PEER_REVOKED' }, 200, request, env);
        }
        pLevel = String(permRes.json.permission || '').toLowerCase();
        rtPermCache.set(permCacheKey, { permission: pLevel, expiresAt: nowMs + RT_PERM_CACHE_TTL_MS });
        if (rtPermCache.size > 500) rtPermCache.delete(rtPermCache.keys().next().value);
      }
      if (cert.role === 'write' && !['admin', 'write'].includes(pLevel)) {
        return jsonResp({ valid: false, reason: 'WRITE_REVOKED' }, 200, request, env);
      }
      if (!['admin', 'write', 'read'].includes(pLevel)) {
        return jsonResp({ valid: false, reason: 'ACCESS_REVOKED' }, 200, request, env);
      }
    }

    return jsonResp({ valid: true, cert }, 200, request, env);
  }

  return null;
}
