/**
 * Authentication routes:
 *  - GET  /auth/config   -> Public non-secret client configuration
 *  - POST /auth/exchange -> GitHub OAuth code exchange into HttpOnly AES-GCM session cookie
 *  - POST /auth/pat      -> Manual PAT sealed into HttpOnly AES-GCM session cookie
 *  - GET  /auth/me       -> Restore & slide 24h session cookie
 *  - POST /auth/logout   -> Revoke sid in KV & clear all session/CSRF/AI cookies
 */

import {
  SESSION_COOKIE,
  CSRF_COOKIE,
  AI_KEYS_COOKIE,
  parseAllowedOrigins,
  getPublicConfig,
  getAdminIdList,
  isUserAllowedByAllowlist,
  isOriginAllowed,
  jsonResp,
  kvMissingResp,
  auditLog,
} from '../config.js';
import {
  checkRateLimit,
  hasRevocationKv,
  revokeSessionId,
} from '../kv.js';
import {
  parseCookies,
  hasValidSessionSecret,
  unsealSession,
  issueSessionCookies,
} from '../crypto.js';
import {
  githubFetch,
  checkIsSiteAdmin,
  getAuthContext,
  authGuardResp,
  checkBanStatusServerSide,
  banRejectionResp,
} from '../github.js';

export async function handleAuthRoutes(request, url, env, ip) {
  // 0) GET /auth/config -> public non-secret app config (clientId, org, hubRepo)
  if (url.pathname === '/auth/config' && request.method === 'GET') {
    return jsonResp({ ok: true, ...getPublicConfig(env) }, 200, request, env);
  }

  // 1) POST /auth/exchange -> OAuth code exchange (24h sliding HttpOnly SameSite=Strict cookie, fail-closed if secrets or KV missing)
  if (url.pathname === '/auth/exchange' && request.method === 'POST') {
    if (!isOriginAllowed(request, env)) return jsonResp({ error: 'ORIGIN_NOT_ALLOWED' }, 403, request, env);
    if (!hasValidSessionSecret(env) || !env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
      return jsonResp({ error: 'SERVER_MISCONFIGURED', message: 'Secrets OAuth/SESSION_SECRET manquants.' }, 500, request, env);
    }
    if (!hasRevocationKv(env)) return kvMissingResp(request, env);
    if (!checkRateLimit(`auth:${ip}`, 20, 60_000)) return jsonResp({ error: 'RATE_LIMITED' }, 429, request, env);

    const body = await request.json().catch(() => ({}));
    const code = String(body.code || '').trim();
    if (!code) return jsonResp({ error: 'MISSING_CODE' }, 400, request, env);

    const exchangePayload = {
      client_id: env.GITHUB_CLIENT_ID,
      client_secret: env.GITHUB_CLIENT_SECRET,
      code,
    };
    if (typeof body.redirect_uri === 'string') {
      const allowed = parseAllowedOrigins(env);
      if (allowed.some((o) => body.redirect_uri === `${o}/` || body.redirect_uri === o)) {
        exchangePayload.redirect_uri = body.redirect_uri;
      }
    }

    const ghRes = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(exchangePayload),
    });
    const tokJson = await ghRes.json().catch(() => ({}));
    if (!tokJson.access_token) {
      return jsonResp({ error: tokJson.error || 'OAUTH_EXCHANGE_FAILED', error_description: tokJson.error_description }, 400, request, env);
    }

    const uRes = await githubFetch('/user', tokJson.access_token);
    if (!uRes.ok || !uRes.json || !uRes.json.login) return jsonResp({ error: 'GITHUB_USER_FETCH_FAILED' }, 401, request, env);
    if (!isUserAllowedByAllowlist(uRes.json, env)) return jsonResp({ error: 'USER_NOT_ALLOWED' }, 403, request, env);

    const isSiteAdmin = checkIsSiteAdmin(uRes.json, env);
    const banSt = await checkBanStatusServerSide(uRes.json, isSiteAdmin, tokJson.access_token, env);
    if (banSt !== 'allowed') {
      auditLog({ event: 'login_blocked', reason: banSt, userId: uRes.json.id, login: uRes.json.login, ip });
      return banRejectionResp(banSt, request, env);
    }

    const { csrfToken, setCookies } = await issueSessionCookies(tokJson.access_token, uRes.json, env);
    auditLog({ event: 'login_ok', login: uRes.json.login, userId: uRes.json.id, isSiteAdmin, ip, mode: 'oauth' });
    return jsonResp({
      ok: true,
      user: { id: uRes.json.id, login: uRes.json.login, avatar_url: uRes.json.avatar_url, name: uRes.json.name },
      isSiteAdmin,
      adminIds: getAdminIdList(env),
      csrfToken,
    }, 200, request, env, {}, setCookies);
  }

  // 1b) POST /auth/pat -> seal manual PAT into 24h HttpOnly cookie
  if (url.pathname === '/auth/pat' && request.method === 'POST') {
    if (!isOriginAllowed(request, env)) return jsonResp({ error: 'ORIGIN_NOT_ALLOWED' }, 403, request, env);
    if (!hasValidSessionSecret(env)) return jsonResp({ error: 'SERVER_MISCONFIGURED', message: 'SESSION_SECRET manquant.' }, 500, request, env);
    if (!hasRevocationKv(env)) return kvMissingResp(request, env);
    if (!checkRateLimit(`auth:${ip}`, 20, 60_000)) return jsonResp({ error: 'RATE_LIMITED' }, 429, request, env);

    const body = await request.json().catch(() => ({}));
    const token = String(body.token || '').trim();
    if (!token) return jsonResp({ error: 'MISSING_TOKEN' }, 400, request, env);

    const uRes = await githubFetch('/user', token);
    if (!uRes.ok || !uRes.json || !uRes.json.login) return jsonResp({ error: 'INVALID_TOKEN', message: 'Clé GitHub invalide.' }, 401, request, env);
    if (!isUserAllowedByAllowlist(uRes.json, env)) return jsonResp({ error: 'USER_NOT_ALLOWED' }, 403, request, env);

    const isSiteAdmin = checkIsSiteAdmin(uRes.json, env);
    const banSt = await checkBanStatusServerSide(uRes.json, isSiteAdmin, token, env);
    if (banSt !== 'allowed') {
      auditLog({ event: 'pat_login_blocked', reason: banSt, userId: uRes.json.id, login: uRes.json.login, ip });
      return banRejectionResp(banSt, request, env);
    }

    const { csrfToken, setCookies } = await issueSessionCookies(token, uRes.json, env);
    auditLog({ event: 'login_ok', login: uRes.json.login, userId: uRes.json.id, isSiteAdmin, ip, mode: 'pat' });
    return jsonResp({
      ok: true,
      user: { id: uRes.json.id, login: uRes.json.login, avatar_url: uRes.json.avatar_url, name: uRes.json.name },
      isSiteAdmin,
      adminIds: getAdminIdList(env),
      csrfToken,
    }, 200, request, env, {}, setCookies);
  }

  // 1c) GET /auth/me -> restore & slide 24h HttpOnly cookie session (+ public config)
  if (url.pathname === '/auth/me' && request.method === 'GET') {
    if (!hasRevocationKv(env)) return kvMissingResp(request, env);
    const config = getPublicConfig(env);
    const auth = await getAuthContext(request, env);
    if (auth && auth.serviceUnavailable) return authGuardResp(auth, request, env);
    if (!auth) return jsonResp({ authenticated: false, config }, 200, request, env);
    const banSt = await checkBanStatusServerSide(auth.user, auth.isSiteAdmin, auth.token, env);
    if (banSt !== 'allowed') return banRejectionResp(banSt, request, env);

    let setCookies = [];
    let csrfToken = auth.csrfCookie || '';
    if (auth.fromCookie && hasValidSessionSecret(env)) {
      // Slide 24h TTL while keeping the SAME revocable sid AND original iat
      const refreshed = await issueSessionCookies(auth.token, auth.user, env, auth.sid, auth.sessIat);
      csrfToken = refreshed.csrfToken;
      setCookies = refreshed.setCookies;
    }
    return jsonResp({
      authenticated: true,
      user: { id: auth.user.id, login: auth.user.login, avatar_url: auth.user.avatar_url, name: auth.user.name },
      isSiteAdmin: auth.isSiteAdmin,
      adminIds: getAdminIdList(env),
      csrfToken,
      config,
    }, 200, request, env, {}, setCookies);
  }

  // 2) POST /auth/logout -> revoke sid in mandatory KV + clear HttpOnly SameSite=Strict cookies
  if (url.pathname === '/auth/logout' && request.method === 'POST') {
    if (!isOriginAllowed(request, env)) return jsonResp({ error: 'ORIGIN_NOT_ALLOWED' }, 403, request, env);
    if (!hasRevocationKv(env)) return kvMissingResp(request, env);
    const cookies = parseCookies(request);
    if (cookies[SESSION_COOKIE]) {
      const unsealed = await unsealSession(cookies[SESSION_COOKIE], env);
      if (unsealed.ok && unsealed.data && unsealed.data.sid) {
        try {
          await revokeSessionId(unsealed.data.sid, unsealed.data.exp, env);
          auditLog({ event: 'session_revoked', sid: unsealed.data.sid.slice(0, 8), userId: unsealed.data.id, login: unsealed.data.login, ip });
        } catch (err) {
          auditLog({ event: 'session_revoke_kv_error', message: String(err && err.message || err) });
          return jsonResp({ error: 'REVOCATION_STORE_UNAVAILABLE' }, 503, request, env);
        }
      }
    }
    const setCookies = [
      `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`,
      `${CSRF_COOKIE}=; Secure; SameSite=Strict; Path=/; Max-Age=0`,
      `${AI_KEYS_COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`,
    ];
    return jsonResp({ ok: true }, 200, request, env, {}, setCookies);
  }

  return null;
}
