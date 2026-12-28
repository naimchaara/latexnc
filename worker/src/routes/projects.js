/**
 * Ownership-enforced project management routes:
 *  - GET    /api/projects
 *  - GET    /api/projects/orgs
 *  - POST   /api/projects
 *  - PATCH/DELETE /api/projects/invitations/:id
 *  - PATCH/DELETE /api/projects/:owner/:repo
 */

import { jsonResp, kvMissingResp, auditLog } from '../config.js';
import { checkRateLimit, hasRevocationKv } from '../kv.js';
import { verifyCsrf } from '../crypto.js';
import {
  githubFetch,
  githubPaginate,
  getAuthContext,
  authGuardResp,
  checkBanStatusServerSide,
  banRejectionResp,
  isHubRepoTarget,
  isActiveOrgAdmin,
} from '../github.js';

export async function handleProjectsRoutes(request, url, env, ip) {
  // 3a) GET /api/projects -> list user's repos & pending invitations (replaces /api/gh/user/*)
  if (url.pathname === '/api/projects' && request.method === 'GET') {
    if (!hasRevocationKv(env)) return kvMissingResp(request, env);
    const auth = await getAuthContext(request, env);
    if (!auth || auth.serviceUnavailable) return authGuardResp(auth, request, env);
    const banSt = await checkBanStatusServerSide(auth.user, auth.isSiteAdmin, auth.token, env);
    if (banSt !== 'allowed') return banRejectionResp(banSt, request, env);

    const [reposPg, invPg, orgPg] = await Promise.all([
      githubPaginate('/user/repos?affiliation=owner,collaborator,organization_member', auth.token, 10),
      githubPaginate('/user/repository_invitations', auth.token, 5),
      githubPaginate('/user/memberships/orgs?state=active', auth.token, 5),
    ]);
    if (!reposPg.ok) return jsonResp({ error: 'GITHUB_FETCH_FAILED', status: reposPg.status }, reposPg.status || 502, request, env);
    const adminOrgs = orgPg.ok
      ? orgPg.items
          .filter((m) => m && m.role === 'admin' && m.state === 'active' && m.organization && m.organization.login)
          .map((m) => ({ login: m.organization.login, avatar_url: m.organization.avatar_url || '' }))
      : [];
    return jsonResp({ ok: true, repos: reposPg.items, invitations: invPg.ok ? invPg.items : [], adminOrgs }, 200, request, env);
  }

  // 3a-bis) GET /api/projects/orgs -> list active GitHub organizations where caller is admin
  if (url.pathname === '/api/projects/orgs' && request.method === 'GET') {
    if (!hasRevocationKv(env)) return kvMissingResp(request, env);
    const auth = await getAuthContext(request, env);
    if (!auth || auth.serviceUnavailable) return authGuardResp(auth, request, env);
    const banSt = await checkBanStatusServerSide(auth.user, auth.isSiteAdmin, auth.token, env);
    if (banSt !== 'allowed') return banRejectionResp(banSt, request, env);
    const orgPg = await githubPaginate('/user/memberships/orgs?state=active', auth.token, 5);
    const adminOrgs = orgPg.ok
      ? orgPg.items
          .filter((m) => m && m.role === 'admin' && m.state === 'active' && m.organization && m.organization.login)
          .map((m) => ({ login: m.organization.login, avatar_url: m.organization.avatar_url || '' }))
      : [];
    return jsonResp({ ok: true, adminOrgs }, 200, request, env);
  }

  // 3b) POST /api/projects -> create a new private repo (personal OR admin-verified org)
  if (url.pathname === '/api/projects' && request.method === 'POST') {
    if (!hasRevocationKv(env)) return kvMissingResp(request, env);
    const auth = await getAuthContext(request, env);
    if (!auth || auth.serviceUnavailable) return authGuardResp(auth, request, env);
    const csrf = verifyCsrf(request, auth, env);
    if (!csrf.ok) return jsonResp({ error: csrf.reason }, 403, request, env);
    const banSt = await checkBanStatusServerSide(auth.user, auth.isSiteAdmin, auth.token, env);
    if (banSt !== 'allowed') return banRejectionResp(banSt, request, env);

    const body = await request.json().catch(() => null);
    if (!body || typeof body.name !== 'string' || !/^[A-Za-z0-9_.-]{1,100}$/.test(body.name)) {
      return jsonResp({ error: 'INVALID_REPO_NAME' }, 400, request, env);
    }
    const targetOrg = typeof body.org === 'string' ? body.org.trim() : '';
    let ghCreatePath = '/user/repos';
    if (targetOrg && targetOrg.toLowerCase() !== auth.user.login.toLowerCase()) {
      if (!/^[A-Za-z0-9-]{1,39}$/.test(targetOrg)) {
        return jsonResp({ error: 'INVALID_ORG_NAME' }, 400, request, env);
      }
      if (isHubRepoTarget(targetOrg, body.name, env)) {
        return jsonResp({ error: 'FORBIDDEN_HUB_REPO' }, 403, request, env);
      }
      const isOrgAdm = await isActiveOrgAdmin(targetOrg, auth);
      if (!isOrgAdm) {
        return jsonResp({ error: 'FORBIDDEN_NOT_ORG_ADMIN', message: 'Vous devez être propriétaire/admin de cette organisation GitHub.' }, 403, request, env);
      }
      ghCreatePath = `/orgs/${encodeURIComponent(targetOrg)}/repos`;
    }
    const createRes = await githubFetch(ghCreatePath, auth.token, {
      method: 'POST',
      body: {
        name: body.name,
        description: String(body.description || '').slice(0, 200),
        private: true, // Always private!
        auto_init: Boolean(body.auto_init !== false),
      },
    });
    return jsonResp(createRes.json || { error: 'CREATE_FAILED' }, createRes.status, request, env);
  }

  // 3c) PATCH / DELETE /api/projects/invitations/:id -> accept or decline a repository invitation
  const invMatch = url.pathname.match(/^\/api\/projects\/invitations\/(\d+)$/);
  if (invMatch && (request.method === 'PATCH' || request.method === 'DELETE')) {
    if (!hasRevocationKv(env)) return kvMissingResp(request, env);
    const auth = await getAuthContext(request, env);
    if (!auth || auth.serviceUnavailable) return authGuardResp(auth, request, env);
    const csrf = verifyCsrf(request, auth, env);
    if (!csrf.ok) return jsonResp({ error: csrf.reason }, 403, request, env);
    const banSt = await checkBanStatusServerSide(auth.user, auth.isSiteAdmin, auth.token, env);
    if (banSt !== 'allowed') return banRejectionResp(banSt, request, env);

    const r = await githubFetch(`/user/repository_invitations/${invMatch[1]}`, auth.token, { method: request.method });
    return jsonResp({ ok: r.ok }, r.ok ? 200 : r.status, request, env);
  }

  // 3d) PATCH /api/projects/:owner/:repo -> owner-verified rename / description / archive ONLY (explicitly strips private, visibility, default_branch, allow_*)
  const projMatch = url.pathname.match(/^\/api\/projects\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  if (projMatch && request.method === 'PATCH') {
    if (!hasRevocationKv(env)) return kvMissingResp(request, env);
    const [, reqOwner, reqRepo] = projMatch;
    const auth = await getAuthContext(request, env);
    if (!auth || auth.serviceUnavailable) return authGuardResp(auth, request, env);
    const csrf = verifyCsrf(request, auth, env);
    if (!csrf.ok) return jsonResp({ error: csrf.reason }, 403, request, env);
    const banSt = await checkBanStatusServerSide(auth.user, auth.isSiteAdmin, auth.token, env);
    if (banSt !== 'allowed') return banRejectionResp(banSt, request, env);
    if (isHubRepoTarget(reqOwner, reqRepo, env)) {
      return jsonResp({ error: 'FORBIDDEN_HUB_REPO' }, 403, request, env);
    }

    const repoRes = await githubFetch(`/repos/${encodeURIComponent(reqOwner)}/${encodeURIComponent(reqRepo)}`, auth.token);
    if (!repoRes.ok || !repoRes.json) return jsonResp({ error: 'REPO_NOT_FOUND' }, 404, request, env);
    const actualOwner = String((repoRes.json.owner && repoRes.json.owner.login) || '').toLowerCase();
    const isPersonalOwner = actualOwner === auth.user.login.toLowerCase();
    const isOrgOwner = !isPersonalOwner && repoRes.json.owner && repoRes.json.owner.type === 'Organization'
      && await isActiveOrgAdmin(actualOwner, auth);
    if (!isPersonalOwner && !isOrgOwner) {
      return jsonResp({ error: 'FORBIDDEN_NOT_OWNER' }, 403, request, env);
    }
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return jsonResp({ error: 'INVALID_JSON' }, 400, request, env);
    // Strictly reconstruct whitelisted fields ONLY (ignores private, visibility, default_branch, allow_*, etc.)
    const allowedPatch = {};
    if (typeof body.description === 'string') allowedPatch.description = body.description.slice(0, 200);
    if (typeof body.name === 'string' && /^[A-Za-z0-9_.-]{1,100}$/.test(body.name)) allowedPatch.name = body.name;
    if (body.archived === true) allowedPatch.archived = true;
    if (!Object.keys(allowedPatch).length) {
      return jsonResp({ error: 'NO_ALLOWED_FIELDS' }, 400, request, env);
    }
    const pRes = await githubFetch(`/repos/${encodeURIComponent(actualOwner)}/${encodeURIComponent(repoRes.json.name)}`, auth.token, {
      method: 'PATCH',
      body: allowedPatch,
    });
    return jsonResp(pRes.json || { ok: pRes.ok }, pRes.status, request, env);
  }

  // 3e) DELETE /api/projects/:owner/:repo -> SERVER-SIDE OWNERSHIP-ENFORCED REPO DELETION
  if (projMatch && request.method === 'DELETE') {
    if (!hasRevocationKv(env)) return kvMissingResp(request, env);
    const [, reqOwner, reqRepo] = projMatch;
    if (!checkRateLimit(`del:${ip}`, 10, 60_000)) {
      return jsonResp({ error: 'RATE_LIMITED' }, 429, request, env);
    }
    const auth = await getAuthContext(request, env);
    if (!auth || auth.serviceUnavailable) {
      auditLog({ event: 'repo_delete_denied', reason: (auth && auth.error) || 'UNAUTHENTICATED', reqOwner, reqRepo, ip });
      return authGuardResp(auth, request, env);
    }
    const csrf = verifyCsrf(request, auth, env);
    if (!csrf.ok) {
      auditLog({ event: 'repo_delete_denied', reason: csrf.reason, login: auth.user.login, reqOwner, reqRepo, ip });
      return jsonResp({ error: csrf.reason }, 403, request, env);
    }
    const banSt = await checkBanStatusServerSide(auth.user, auth.isSiteAdmin, auth.token, env);
    if (banSt !== 'allowed') {
      auditLog({ event: 'repo_delete_denied', reason: banSt, login: auth.user.login, reqOwner, reqRepo, ip });
      return banRejectionResp(banSt, request, env);
    }

    if (isHubRepoTarget(reqOwner, reqRepo, env)) {
      auditLog({ event: 'repo_delete_denied', reason: 'FORBIDDEN_HUB_REPO', caller: auth.user.login, reqOwner, reqRepo, ip });
      return jsonResp({ error: 'FORBIDDEN_HUB_REPO' }, 403, request, env);
    }

    const repoRes = await githubFetch(`/repos/${encodeURIComponent(reqOwner)}/${encodeURIComponent(reqRepo)}`, auth.token);
    if (!repoRes.ok || !repoRes.json) {
      auditLog({ event: 'repo_delete_denied', reason: 'REPO_NOT_FOUND', login: auth.user.login, reqOwner, reqRepo, ip });
      return jsonResp({ error: 'REPO_NOT_FOUND' }, 404, request, env);
    }

    const actualOwner = String((repoRes.json.owner && repoRes.json.owner.login) || '').toLowerCase();
    const callerLogin = String(auth.user.login || '').toLowerCase();
    const isPersonalOwner = actualOwner === callerLogin;
    const isOrgOwner = !isPersonalOwner && repoRes.json.owner && repoRes.json.owner.type === 'Organization'
      && await isActiveOrgAdmin(actualOwner, auth);
    if (!isPersonalOwner && !isOrgOwner) {
      auditLog({ event: 'repo_delete_denied', reason: 'FORBIDDEN_NOT_OWNER', caller: callerLogin, actualOwner, repo: repoRes.json.full_name, ip });
      return jsonResp({ error: 'FORBIDDEN_NOT_OWNER', message: 'Seul le propriétaire légitime du dépôt peut supprimer définitivement ce projet.' }, 403, request, env);
    }

    const delRes = await githubFetch(`/repos/${encodeURIComponent(actualOwner)}/${encodeURIComponent(repoRes.json.name)}`, auth.token, { method: 'DELETE' });
    auditLog({ event: delRes.ok ? 'repo_delete_ok' : 'repo_delete_gh_error', caller: callerLogin, repo: repoRes.json.full_name, status: delRes.status, ip });
    if (!delRes.ok) {
      return jsonResp({ error: 'GITHUB_DELETE_FAILED', status: delRes.status, message: (delRes.json && delRes.json.message) || 'Delete failed' }, delRes.status, request, env);
    }
    return jsonResp({ ok: true, deleted: repoRes.json.full_name }, 200, request, env);
  }

  return null;
}
