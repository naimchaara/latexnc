/**
 * GitHub API client, authentication context resolution, fail-safe ban cache,
 * strict /api/gh/* path normalization & whitelist, protected repo path invariants,
 * repository ownership verification, and JSON-parsed hub moderation guard.
 */

import {
  GITHUB_API,
  SESSION_COOKIE,
  CSRF_COOKIE,
  BAN_CACHE_TTL_MS,
  BAN_ERROR_COOLDOWN_MS,
  BAN_CACHE_MAX_STALE_MS,
  MAX_BAN_PAGES,
  getAdminIdList,
  isUserAllowedByAllowlist,
  jsonResp,
  auditLog,
} from './config.js';
import { parseCookies, unsealSession } from './crypto.js';

// Fail-safe ban list cache (v5 Phase 2: numeric GitHub User IDs + preserved legacy logins without auto-linking)
export const banCache = {
  ids: new Set(),
  legacyLogins: new Set(),
  ambiguousLegacy: [],
  fetchedAt: 0,
  lastAttemptAt: 0,
};

// Bounded 25s permission cache for /api/rt/verify to prevent GitHub API quota exhaustion
export const rtPermCache = new Map(); // "owner/repo:login" -> { permission, expiresAt }

export const SEG = '[A-Za-z0-9_.-]+';

export async function githubFetch(path, token, { method = 'GET', body } = {}) {
  const target = /^https:\/\/api\.github\.com\//i.test(path) ? path : `${GITHUB_API}${path}`;
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'LaTeXNC-Security-Gateway/4.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(target, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (_) {}
  return { status: res.status, ok: res.ok, json, text, headers: res.headers };
}

export async function githubPaginate(path, token, maxPages = 15) {
  const out = [];
  const sep = path.includes('?') ? '&' : '?';
  let next = `${path}${sep}per_page=100`;
  for (let i = 0; i < maxPages && next; i++) {
    const r = await githubFetch(next, token);
    if (!r.ok || !Array.isArray(r.json)) return { ok: false, status: r.status, items: out };
    out.push(...r.json);
    const link = (r.headers && r.headers.get && r.headers.get('link')) || '';
    const m = link.match(/<([^>]+)>;\s*rel="next"/i);
    next = m ? m[1] : null;
  }
  return { ok: true, status: 200, items: out };
}

// Strict numeric GitHub User ID check ONLY (fail-closed if ADMIN_GITHUB_ID missing or non-numeric)
export function checkIsSiteAdmin(user, env) {
  if (!user || !user.id) return false;
  const adminIds = getAdminIdList(env);
  if (!adminIds.length) return false;
  return adminIds.includes(String(user.id));
}

export async function getAuthContext(request, env) {
  const cookies = parseCookies(request);
  let token = '';
  let fromCookie = false;
  let sid = '';
  let sessIat = 0;
  let sessExp = 0;
  if (cookies[SESSION_COOKIE]) {
    const unsealed = await unsealSession(cookies[SESSION_COOKIE], env);
    if (!unsealed.ok && unsealed.status === 503) {
      return { serviceUnavailable: true, status: 503, error: unsealed.error, message: unsealed.message };
    }
    if (unsealed.ok && unsealed.data && unsealed.data.token) {
      token = unsealed.data.token;
      fromCookie = true;
      sid = unsealed.data.sid || '';
      sessIat = unsealed.data.iat || 0;
      sessExp = unsealed.data.exp || 0;
    }
  }
  if (!token) {
    const auth = request.headers.get('Authorization') || '';
    const m = auth.match(/^Bearer\s+(.+)$/i);
    if (m) token = m[1].trim();
  }
  if (!token) return null;

  const uRes = await githubFetch('/user', token);
  if (!uRes.ok || !uRes.json || !uRes.json.login) return null;
  if (!isUserAllowedByAllowlist(uRes.json, env)) return null;
  const isSiteAdmin = checkIsSiteAdmin(uRes.json, env);
  return { token, user: uRes.json, isSiteAdmin, fromCookie, sid, sessIat, sessExp, csrfCookie: cookies[CSRF_COOKIE] || '' };
}

export function authGuardResp(auth, request, env) {
  if (auth && auth.serviceUnavailable) {
    return jsonResp({ error: auth.error || 'REVOCATION_STORE_UNAVAILABLE', message: auth.message || 'Service indisponible.' }, 503, request, env);
  }
  return jsonResp({ error: 'UNAUTHENTICATED' }, 401, request, env);
}

export function parseBanIssue(iss) {
  if (!iss || iss.pull_request) return { kind: 'ignore' };
  // 1) Structured v2 JSON body containing numeric GitHub User ID
  if (typeof iss.body === 'string' && iss.body.trim().startsWith('{')) {
    try {
      const meta = JSON.parse(iss.body);
      if (meta && meta.v === 2 && meta.type === 'ban' && /^\d+$/.test(String(meta.githubId || ''))) {
        return { kind: 'id', id: String(meta.githubId), login: String(meta.loginAtBan || '') };
      }
    } catch (_) {}
  }
  // 2) Structured title tag: [BAN] #<numericId>
  const idTitleM = String(iss.title || '').match(/\[BAN\]\s*#(\d+)/i);
  if (idTitleM) {
    return { kind: 'id', id: idTitleM[1], login: '' };
  }
  // 3) Legacy login-only issue: preserve enforcement WITHOUT auto-linking to a numeric ID
  const loginM = String(iss.title || '').match(/@([a-zA-Z0-9-]+)/);
  if (loginM) {
    return { kind: 'legacy_login', login: loginM[1].toLowerCase(), issueNumber: iss.number, title: String(iss.title || '') };
  }
  return { kind: 'malformed' };
}

// Ban system v5 (Phase 2):
//  - Primary enforcement by numeric GitHub User ID (immune to account rename!)
//  - Preserves legacy login-only issues without ever auto-binding them to current accounts
//  - Full pagination (up to MAX_BAN_PAGES = 20), author verified against ADMIN_GITHUB_ID
//  - Separate fetchedAt vs lastAttemptAt (15s error cooldown) + maxStaleMs (5 min) -> fail-closed 503
export async function checkBanStatusServerSide(userOrObj, isSiteAdmin, token, env) {
  if (isSiteAdmin) return 'allowed';
  const userId = userOrObj && typeof userOrObj === 'object' && userOrObj.id !== undefined && userOrObj.id !== null
    ? String(userOrObj.id)
    : '';
  const login = userOrObj && typeof userOrObj === 'object'
    ? String(userOrObj.login || '').toLowerCase()
    : String(userOrObj || '').toLowerCase();

  const org = (env && env.HUB_ORG) || 'naim-latexnc';
  const hubRepo = (env && env.HUB_REPO) || 'latexnc-hub';
  const adminIds = getAdminIdList(env);
  const now = Date.now();
  const isFresh = banCache.fetchedAt > 0 && (now - banCache.fetchedAt <= BAN_CACHE_TTL_MS);
  const inCooldown = banCache.lastAttemptAt > 0 && (now - banCache.lastAttemptAt < BAN_ERROR_COOLDOWN_MS);

  if (!isFresh && !inCooldown) {
    banCache.lastAttemptAt = now;
    try {
      const pg = await githubPaginate(
        `/repos/${encodeURIComponent(org)}/${encodeURIComponent(hubRepo)}/issues?state=open&labels=banned`,
        token,
        MAX_BAN_PAGES,
      );
      if (pg.ok) {
        const nextIds = new Set();
        const nextLegacy = new Set();
        const nextAmbiguous = [];
        for (const iss of pg.items) {
          if (!iss || iss.pull_request) continue;
          // ONLY trust ban issues authored by ADMIN_GITHUB_ID!
          const authorId = String((iss.user && iss.user.id) || '');
          if (!adminIds.length || !adminIds.includes(authorId)) continue;
          const parsed = parseBanIssue(iss);
          if (parsed.kind === 'id') {
            nextIds.add(parsed.id);
          } else if (parsed.kind === 'legacy_login') {
            nextLegacy.add(parsed.login);
            nextAmbiguous.push({ issueNumber: parsed.issueNumber, login: parsed.login, title: parsed.title });
          }
        }
        banCache.ids = nextIds;
        banCache.legacyLogins = nextLegacy;
        banCache.ambiguousLegacy = nextAmbiguous;
        banCache.fetchedAt = now;
      } else {
        auditLog({ event: 'ban_cache_refresh_failed', status: pg.status });
      }
    } catch (err) {
      auditLog({ event: 'ban_cache_refresh_error', message: String(err && err.message || err) });
    }
  }
  // Fail-closed on cold start OR when cache exceeds strict maxStaleMs (prolonged outage)
  if (banCache.fetchedAt === 0 || (now - banCache.fetchedAt > BAN_CACHE_MAX_STALE_MS)) {
    return 'unavailable';
  }
  if (userId && banCache.ids.has(userId)) return 'banned';
  if (login && banCache.legacyLogins.has(login)) return 'banned';
  return 'allowed';
}

export function banRejectionResp(status, request, env) {
  if (status === 'unavailable') {
    return jsonResp({ error: 'BAN_CHECK_UNAVAILABLE', message: 'Vérification de sécurité temporairement indisponible. Réessayez dans un instant.' }, 503, request, env);
  }
  return jsonResp({ error: 'USER_BANNED', message: 'Votre compte a été suspendu.' }, 403, request, env);
}

// Strict path normalization BEFORE routing (rejects encoded traversal, double-encoding, /repositories/*, trailing slash)
export function normalizeAndValidateGhPath(rawGhPath) {
  const s = String(rawGhPath || '');
  const qIdx = s.indexOf('?');
  const rawPathname = qIdx >= 0 ? s.slice(0, qIdx) : s;
  const search = qIdx >= 0 ? s.slice(qIdx) : '';

  if (!rawPathname.startsWith('/')) return { ok: false, status: 400, error: 'INVALID_PATH' };
  // Reject encoded slash (%2F), dot (%2E), hyphen (%2D), null (%00), double-encoding (%25), backslash, control chars
  if (/%(?:2f|2e|2d|00|25)/i.test(rawPathname) || /[\\\x00-\x1f\x7f]/.test(rawPathname)) {
    return { ok: false, status: 400, error: 'ENCODED_OR_INVALID_PATH' };
  }
  // Reject trailing slash and empty segments (//)
  if (rawPathname.length > 1 && (rawPathname.endsWith('/') || rawPathname.includes('//'))) {
    return { ok: false, status: 400, error: 'INVALID_PATH_FORMAT' };
  }

  let decoded;
  try { decoded = decodeURIComponent(rawPathname); } catch (_) {
    return { ok: false, status: 400, error: 'MALFORMED_ENCODING' };
  }
  const segs = decoded.slice(1).split('/');
  if (segs.some((seg) => !seg || seg === '.' || seg === '..' || seg.includes('/') || seg.includes('\\'))) {
    return { ok: false, status: 400, error: 'PATH_TRAVERSAL_BLOCKED' };
  }
  // Explicitly block /repositories/* (numeric repo ID bypass)
  if (segs[0].toLowerCase() === 'repositories') {
    return { ok: false, status: 403, error: 'REPOSITORIES_BYPASS_BLOCKED' };
  }
  return { ok: true, pathname: rawPathname, decoded, segs, search };
}

// Strict WHITELIST of allowed (method, path) routes on /api/gh/* (DEFAULT DENY 403!)
const WHITELIST_RULES = [
  // Repository read metadata
  { methods: ['GET'], re: new RegExp(`^/repos/${SEG}/${SEG}$`) },
  // Contents (files & folders inside repo)
  { methods: ['GET', 'PUT', 'DELETE'], re: new RegExp(`^/repos/${SEG}/${SEG}/contents/.+$`) },
  // Commits & Git data (history, restore, atomic tree push)
  { methods: ['GET'], re: new RegExp(`^/repos/${SEG}/${SEG}/commits$`) },
  { methods: ['GET'], re: new RegExp(`^/repos/${SEG}/${SEG}/commits/[0-9a-fA-F]{7,40}$`) },
  { methods: ['POST'], re: new RegExp(`^/repos/${SEG}/${SEG}/git/blobs$`) },
  { methods: ['GET'], re: new RegExp(`^/repos/${SEG}/${SEG}/git/blobs/[0-9a-fA-F]{40}$`) },
  { methods: ['POST'], re: new RegExp(`^/repos/${SEG}/${SEG}/git/trees$`) },
  { methods: ['GET'], re: new RegExp(`^/repos/${SEG}/${SEG}/git/trees/(?:[0-9a-fA-F]{40}|main|master)$`) },
  { methods: ['POST'], re: new RegExp(`^/repos/${SEG}/${SEG}/git/commits$`) },
  { methods: ['GET'], re: new RegExp(`^/repos/${SEG}/${SEG}/git/commits/[0-9a-fA-F]{40}$`) },
  { methods: ['GET'], re: new RegExp(`^/repos/${SEG}/${SEG}/git/ref/heads/${SEG}$`) },
  { methods: ['PATCH'], re: new RegExp(`^/repos/${SEG}/${SEG}/git/refs/heads/${SEG}$`) },
  // GitHub Actions compile runs & dispatch
  { methods: ['GET'], re: new RegExp(`^/repos/${SEG}/${SEG}/actions/runs$`) },
  { methods: ['POST'], re: new RegExp(`^/repos/${SEG}/${SEG}/actions/workflows/${SEG}/dispatches$`) },
  // Collaborators, invitations & topics
  { methods: ['GET'], re: new RegExp(`^/repos/${SEG}/${SEG}/collaborators$`) },
  { methods: ['PUT', 'DELETE'], re: new RegExp(`^/repos/${SEG}/${SEG}/collaborators/${SEG}$`) },
  { methods: ['GET'], re: new RegExp(`^/repos/${SEG}/${SEG}/invitations$`) },
  { methods: ['PATCH', 'DELETE'], re: new RegExp(`^/repos/${SEG}/${SEG}/invitations/\\d+$`) },
  { methods: ['PUT'], re: new RegExp(`^/repos/${SEG}/${SEG}/topics$`) },
];

export function isGhRouteWhitelisted(method, decodedPath, env) {
  const m = String(method || '').toUpperCase();
  for (const rule of WHITELIST_RULES) {
    if (rule.methods.includes(m) && rule.re.test(decodedPath)) return true;
  }
  // Hub-only issues, comments & labels
  const org = ((env && env.HUB_ORG) || 'naim-latexnc').toLowerCase();
  const hubRepo = ((env && env.HUB_REPO) || 'latexnc-hub').toLowerCase();
  const pLower = decodedPath.toLowerCase();
  const hubPrefix = `/repos/${org}/${hubRepo}`;
  if (pLower === `${hubPrefix}/issues` && ['GET', 'POST'].includes(m)) return true;
  if (new RegExp(`^${hubPrefix}/issues/\\d+$`).test(pLower) && ['GET', 'PATCH'].includes(m)) return true;
  if (new RegExp(`^${hubPrefix}/issues/\\d+/comments$`).test(pLower) && ['GET', 'POST'].includes(m)) return true;
  if (new RegExp(`^${hubPrefix}/issues/\\d+/labels$`).test(pLower) && m === 'POST') return true;
  if (new RegExp(`^${hubPrefix}/issues/\\d+/labels/${SEG}$`).test(pLower) && m === 'DELETE') return true;
  if (pLower === `${hubPrefix}/labels` && m === 'POST') return true;
  return false;
}

// Phase 3: Protected repository paths (only the verified repo owner may create/modify/delete these)
export function isProtectedRepoPath(rawPath) {
  let s = String(rawPath || '').replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
  try { s = decodeURIComponent(s); } catch (_) {}
  s = s.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
  const p = s.toLowerCase();
  if (!p) return false;
  if (p === '.github' || p.startsWith('.github/')) return true;
  if (p === '.latexnc-rt-key.json') return true;
  if (/(^|\/)(wrangler\.(toml|jsonc?)|_headers|_redirects|deploy\.sh|\.gitlab-ci\.yml|dockerfile)$/i.test(p)) return true;
  if (/^worker\/(src\/.+|wrangler\.(toml|jsonc?)|public\/(?:_headers|_redirects)|scripts\/.+|package\.json)$/i.test(p)) return true;
  if (/^web\/scripts\/.+$/i.test(p)) return true;
  if (/^(?:compiler|ai-agent)\/(?:server\.mjs|dockerfile|package\.json)$/i.test(p)) return true;
  if (p === 'package.json') return true;
  return false;
}

export function isRealtimeKeyPath(rawPath) {
  let s = String(rawPath || '').replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
  try { s = decodeURIComponent(s); } catch (_) {}
  return s.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/+/, '').replace(/^\.\//, '').toLowerCase() === '.latexnc-rt-key.json';
}

export function collectProtectedMapFromTree(treeArr) {
  const map = new Map();
  for (const item of treeArr) {
    if (!item || typeof item.path !== 'string') continue;
    if (item.type && item.type !== 'blob') continue;
    const p = item.path.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
    if (isProtectedRepoPath(p)) {
      map.set(p.toLowerCase(), {
        path: p,
        sha: String(item.sha || ''),
        mode: String(item.mode || '100644'),
      });
    }
  }
  return map;
}

// Verify that candidate tree entries preserve all existing protected paths identically and never add new strict-protected paths
export function verifyProtectedMapTransition(currentProtMap, nextProtMap, { allowRtKeyCreate = false } = {}) {
  for (const [k, cur] of currentProtMap.entries()) {
    const nxt = nextProtMap.get(k);
    if (
      !nxt
      || !nxt.sha
      || nxt.sha !== cur.sha
      || nxt.hasContentOverride
      || (nxt.path && cur.path && nxt.path !== cur.path)
      || (nxt.mode && nxt.mode !== cur.mode)
    ) {
      return false;
    }
  }
  for (const [k, nxt] of nextProtMap.entries()) {
    if (currentProtMap.has(k)) continue;
    if (isRealtimeKeyPath(nxt.path) && allowRtKeyCreate && nxt.sha !== null && (nxt.sha || nxt.hasContentOverride)) {
      continue;
    }
    return false;
  }
  return true;
}

export async function fetchHeadTreeState(owner, repo, branch, token) {
  const b = encodeURIComponent(branch || 'main');
  const tRes = await githubFetch(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${b}?recursive=1`, token);
  if (tRes.status === 404 || tRes.status === 409) {
    return { ok: true, empty: true, treeSha: '', protMap: new Map() };
  }
  if (!tRes.ok || !tRes.json || !Array.isArray(tRes.json.tree) || tRes.json.truncated) {
    return { ok: false, status: tRes.status || 503 };
  }
  return {
    ok: true,
    empty: false,
    treeSha: String(tRes.json.sha || ''),
    protMap: collectProtectedMapFromTree(tRes.json.tree),
  };
}

export function isHubRepoTarget(ownerLogin, repoName, env) {
  const hubOrg = ((env && env.HUB_ORG) || 'naim-latexnc').toLowerCase();
  const hubRepo = ((env && env.HUB_REPO) || 'latexnc-hub').toLowerCase();
  return String(ownerLogin || '').toLowerCase() === hubOrg && String(repoName || '').toLowerCase() === hubRepo;
}

export async function isActiveOrgAdmin(orgLogin, auth) {
  if (!orgLogin || !auth || !auth.user || !auth.user.login) return false;
  const res = await githubFetch(
    `/orgs/${encodeURIComponent(orgLogin)}/memberships/${encodeURIComponent(auth.user.login)}`,
    auth.token,
  );
  return Boolean(res.ok && res.json && res.json.role === 'admin' && res.json.state === 'active');
}

export async function verifyRepoOwner(reqOwner, reqRepo, auth) {
  const repoRes = await githubFetch(`/repos/${encodeURIComponent(reqOwner)}/${encodeURIComponent(reqRepo)}`, auth.token);
  if (!repoRes.ok || !repoRes.json || !repoRes.json.owner) {
    return { ok: false, canWrite: false, status: repoRes.status === 404 ? 404 : 403 };
  }
  const actualOwner = String(repoRes.json.owner.login || '').toLowerCase();
  const caller = String((auth.user && auth.user.login) || '').toLowerCase();
  let isOwner = Boolean(actualOwner && caller && actualOwner === caller);
  if (!isOwner && repoRes.json.owner.type === 'Organization') {
    isOwner = await isActiveOrgAdmin(actualOwner, auth);
  }
  const canWrite = isOwner || Boolean(repoRes.json.permissions && (repoRes.json.permissions.push || repoRes.json.permissions.admin));
  return { ok: isOwner, canWrite, status: 403, repo: repoRes.json };
}

// JSON-parsed moderation guard (zero regex bypass via Unicode escapes like "ban\u006eed")
export function checkHubModerationGuard(decodedPath, method, bodyText, isSiteAdmin, env) {
  const m = String(method || '').toUpperCase();
  if (['GET', 'HEAD'].includes(m)) return { ok: true };
  const org = ((env && env.HUB_ORG) || 'naim-latexnc').toLowerCase();
  const hubRepo = ((env && env.HUB_REPO) || 'latexnc-hub').toLowerCase();
  const pLower = decodedPath.toLowerCase();
  const hubPrefix = `/repos/${org}/${hubRepo}`;
  if (!pLower.startsWith(`${hubPrefix}/`)) return { ok: true };

  // Any label mutation on the hub repo is strictly admin-only
  if (pLower.includes('/labels')) {
    return isSiteAdmin ? { ok: true } : { ok: false, status: 403, error: 'FORBIDDEN_NOT_ADMIN' };
  }

  // Parse JSON strictly for all hub issue/comment mutations
  let parsed = {};
  if (bodyText !== undefined && bodyText !== '') {
    try { parsed = JSON.parse(bodyText); } catch (_) {
      return { ok: false, status: 400, error: 'INVALID_JSON' };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, status: 400, error: 'INVALID_JSON' };
    }
  }

  // Inspect DECODED JSON fields for any ban/moderation intent (catches "ban\u006eed", "[BAN]", etc.)
  const labelsArr = Array.isArray(parsed.labels) ? parsed.labels : [];
  const hasBannedLabel = labelsArr.some((l) => String(typeof l === 'string' ? l : (l && l.name) || '').trim().toLowerCase() === 'banned');
  const titleStr = String(parsed.title || '');
  const isBanTitle = /^\s*\[ban\]/i.test(titleStr);
  const isIssuePatch = m === 'PATCH' && new RegExp(`^${hubPrefix}/issues/\\d+$`).test(pLower);

  if (hasBannedLabel || isBanTitle) {
    return isSiteAdmin ? { ok: true } : { ok: false, status: 403, error: 'FORBIDDEN_NOT_ADMIN' };
  }
  // Strictly reserve ALL hub issue PATCH mutations (closing/editing/relabeling) to ADMIN_GITHUB_ID
  // (prevents non-admins from closing/tampering with ban issues; collab requests resolve via comments)
  if (isIssuePatch && !isSiteAdmin) {
    return { ok: false, status: 403, error: 'FORBIDDEN_NOT_ADMIN' };
  }
  return { ok: true };
}
