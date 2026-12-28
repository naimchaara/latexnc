/**
 * Site-admin moderation routes (strictly restricted to numeric ADMIN_GITHUB_ID):
 *  - GET  /api/admin/bans
 *  - POST /api/admin/ban
 *  - POST /api/admin/unban
 *  - POST /api/admin/revoke-user
 */

import {
  getAdminIdList,
  jsonResp,
  kvMissingResp,
  auditLog,
} from '../config.js';
import {
  hasRevocationKv,
  revokeAllUserSessions,
} from '../kv.js';
import { verifyCsrf } from '../crypto.js';
import {
  banCache,
  rtPermCache,
  githubFetch,
  getAuthContext,
  authGuardResp,
  checkBanStatusServerSide,
} from '../github.js';

export async function handleAdminRoutes(request, url, env, ip) {
  if (!url.pathname.startsWith('/api/admin/')) return null;

  if (!hasRevocationKv(env)) return kvMissingResp(request, env);
  if (!getAdminIdList(env).length) {
    return jsonResp({ error: 'SERVER_MISCONFIGURED', message: 'ADMIN_GITHUB_ID numérique non configuré.' }, 503, request, env);
  }
  const auth = await getAuthContext(request, env);
  if (!auth || auth.serviceUnavailable) return authGuardResp(auth, request, env);
  if (!['GET', 'HEAD'].includes(request.method)) {
    const csrf = verifyCsrf(request, auth, env);
    if (!csrf.ok) return jsonResp({ error: csrf.reason }, 403, request, env);
  }
  if (!auth.isSiteAdmin) {
    auditLog({ event: 'admin_route_denied', path: url.pathname, userId: auth.user.id, login: auth.user.login, ip });
    return jsonResp({ error: 'FORBIDDEN_NOT_ADMIN' }, 403, request, env);
  }

  const org = (env && env.HUB_ORG) || 'naim-latexnc';
  const hubRepo = (env && env.HUB_REPO) || 'latexnc-hub';
  const adminIds = getAdminIdList(env);

  // GET /api/admin/bans -> inspect numeric-ID bans & any ambiguous legacy login-only bans
  if (url.pathname === '/api/admin/bans' && request.method === 'GET') {
    await checkBanStatusServerSide({ id: '0', login: '' }, false, auth.token, env);
    return jsonResp({
      ok: true,
      bannedIds: Array.from(banCache.ids),
      legacyLogins: Array.from(banCache.legacyLogins),
      ambiguousLegacy: banCache.ambiguousLegacy,
    }, 200, request, env);
  }

  // POST /api/admin/ban -> server-side login -> numeric GitHub ID resolution + structured v2 ban issue + KV user revocation
  if (url.pathname === '/api/admin/ban' && request.method === 'POST') {
    const body = await request.json().catch(() => null);
    const rawLogin = String((body && body.login) || '').trim().replace(/^@/, '');
    const reason = String((body && body.reason) || 'Banni par l’administrateur LaTeXNC.').slice(0, 300);
    if (!/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38})$/.test(rawLogin)) {
      return jsonResp({ error: 'INVALID_LOGIN' }, 400, request, env);
    }
    // ALWAYS resolve login -> numeric GitHub ID server-side (ignore any client-supplied id/githubId!)
    const targetRes = await githubFetch(`/users/${encodeURIComponent(rawLogin)}`, auth.token);
    if (!targetRes.ok || !targetRes.json || !targetRes.json.id) {
      return jsonResp({ error: 'GITHUB_USER_NOT_FOUND', message: `Compte GitHub @${rawLogin} introuvable.` }, 404, request, env);
    }
    const targetId = String(targetRes.json.id);
    const targetLogin = String(targetRes.json.login || rawLogin);
    if (adminIds.includes(targetId)) {
      return jsonResp({ error: 'CANNOT_BAN_ADMIN', message: 'Impossible de bannir un administrateur.' }, 400, request, env);
    }

    // Ensure 'banned' label exists (ignore 422 already exists)
    await githubFetch(`/repos/${encodeURIComponent(org)}/${encodeURIComponent(hubRepo)}/labels`, auth.token, {
      method: 'POST',
      body: { name: 'banned', color: 'c62828', description: 'Utilisateur banni de LaTeXNC' },
    }).catch(() => {});

    const banRecord = {
      v: 2,
      type: 'ban',
      githubId: Number(targetId),
      loginAtBan: targetLogin,
      bannedAt: new Date().toISOString(),
      bannedById: auth.user.id,
      bannedByLogin: auth.user.login,
      reason,
    };
    const issRes = await githubFetch(`/repos/${encodeURIComponent(org)}/${encodeURIComponent(hubRepo)}/issues`, auth.token, {
      method: 'POST',
      body: {
        title: `[BAN] #${targetId} (@${targetLogin})`,
        body: JSON.stringify(banRecord, null, 2),
        labels: ['banned'],
      },
    });
    if (!issRes.ok) {
      return jsonResp({ error: 'BAN_ISSUE_CREATE_FAILED', status: issRes.status }, issRes.status || 502, request, env);
    }

    // Immediately revoke ALL active sessions of this numeric GitHub ID in KV + update local caches
    try {
      await revokeAllUserSessions(targetId, env);
    } catch (err) {
      auditLog({ event: 'ban_kv_revoke_failed', targetId, message: String(err && err.message || err) });
      return jsonResp({ error: 'REVOCATION_STORE_UNAVAILABLE' }, 503, request, env);
    }
    banCache.ids.add(targetId);
    banCache.fetchedAt = Date.now();
    for (const k of rtPermCache.keys()) {
      if (k.endsWith(`:${targetLogin.toLowerCase()}`)) rtPermCache.delete(k);
    }
    auditLog({ event: 'user_banned_by_id', targetId, targetLogin, byId: auth.user.id, issueNumber: issRes.json && issRes.json.number, ip });
    return jsonResp({
      ok: true,
      banned: { id: Number(targetId), login: targetLogin },
      issueNumber: issRes.json && issRes.json.number,
    }, 200, request, env);
  }

  // POST /api/admin/unban -> close admin-authored ban issue(s) for a numeric ID or legacy login
  if (url.pathname === '/api/admin/unban' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const gid = /^\d+$/.test(String(body.githubId || '')) ? String(body.githubId) : '';
    const issueNum = /^\d+$/.test(String(body.issueNumber || '')) ? String(body.issueNumber) : '';
    const loginL = String(body.login || '').trim().replace(/^@/, '').toLowerCase();

    if (issueNum) {
      await githubFetch(`/repos/${encodeURIComponent(org)}/${encodeURIComponent(hubRepo)}/issues/${issueNum}/labels/banned`, auth.token, { method: 'DELETE' }).catch(() => {});
      await githubFetch(`/repos/${encodeURIComponent(org)}/${encodeURIComponent(hubRepo)}/issues/${issueNum}`, auth.token, {
        method: 'PATCH',
        body: { state: 'closed', labels: [] },
      }).catch(() => {});
    }
    if (gid) banCache.ids.delete(gid);
    if (loginL) banCache.legacyLogins.delete(loginL);
    banCache.fetchedAt = 0;
    auditLog({ event: 'user_unbanned', githubId: gid, login: loginL, issueNumber: issueNum, byId: auth.user.id, ip });
    return jsonResp({ ok: true }, 200, request, env);
  }

  // POST /api/admin/revoke-user -> invalidate all sessions of a numeric GitHub User ID (e.g., on permission revocation)
  if (url.pathname === '/api/admin/revoke-user' && request.method === 'POST') {
    const body = await request.json().catch(() => null);
    const gid = String((body && body.githubId) || '').trim();
    if (!/^\d+$/.test(gid)) return jsonResp({ error: 'INVALID_USER_ID' }, 400, request, env);
    try {
      const revokedAt = await revokeAllUserSessions(gid, env);
      auditLog({ event: 'user_sessions_revoked', targetId: gid, byId: auth.user.id, ip });
      return jsonResp({ ok: true, githubId: Number(gid), revokedAt }, 200, request, env);
    } catch (err) {
      auditLog({ event: 'user_revoke_kv_failed', targetId: gid, message: String(err && err.message || err) });
      return jsonResp({ error: 'REVOCATION_STORE_UNAVAILABLE' }, 503, request, env);
    }
  }

  return jsonResp({ error: 'NOT_FOUND' }, 404, request, env);
}
