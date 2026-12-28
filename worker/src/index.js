/**
 * LaTeXNC Hub — Hardened Cloudflare Worker Security Gateway (Entry Point)
 *
 * Modular layout:
 *  - ./config.js                Constants, security headers, origin & SSRF helpers
 *  - ./kv.js                    KV session revocation, rate limiter, tags & AI model caches
 *  - ./crypto.js                AES-256-GCM HttpOnly cookies, CSRF & HMAC realtime certs
 *  - ./github.js                GitHub API client, ban cache, path whitelist & repo guards
 *  - ./routes/auth.js           /auth/* (OAuth, PAT, session restore, logout)
 *  - ./routes/admin.js          /api/admin/* (numeric-ID ban/unban, session revocation)
 *  - ./routes/tags.js           /api/user/tags (cross-device personal project tags sync)
 *  - ./routes/projects.js       /api/projects/* (ownership-enforced repo & invite routes)
 *  - ./routes/github-proxy.js   /api/gh/* (strictly whitelisted GitHub proxy)
 *  - ./routes/compile.js        /compile, /api/compile, /api/doi
 *  - ./routes/realtime.js       /api/rt/ticket, /api/rt/verify
 *  - ./routes/ai.js             /api/ai/* (Copilot SDK 2.0 + personal BYOK gateway)
 */

import {
  getSecurityHeaders,
  isOriginAllowed,
  jsonResp,
  auditLog,
} from './config.js';
import { checkRateLimit } from './kv.js';
import { handleAuthRoutes } from './routes/auth.js';
import { handleAdminRoutes } from './routes/admin.js';
import { handleTagsRoutes } from './routes/tags.js';
import { handleProjectsRoutes } from './routes/projects.js';
import { handleGithubProxyRoutes } from './routes/github-proxy.js';
import { handleCompileRoutes } from './routes/compile.js';
import { handleRealtimeRoutes } from './routes/realtime.js';
import { handleAiRoutes } from './routes/ai.js';

// Re-export public symbols for automated security tests & external tooling
export {
  SESSION_TTL_SEC,
  MAX_SESSION_AGE_MS,
  RT_CERT_TTL_MS,
  BAN_CACHE_TTL_MS,
  BAN_ERROR_COOLDOWN_MS,
  BAN_CACHE_MAX_STALE_MS,
  MAX_BAN_PAGES,
  RT_PERM_CACHE_TTL_MS,
  KV_CACHE_TTL_SEC,
  AI_MODELS_CACHE_TTL_MS,
  isSafePublicHttpsUrl,
} from './config.js';

export {
  hasRevocationKv,
  revokedSessions,
  revokedUserBefore,
  kvNegCache,
  userTagsMirror,
  aiModelsCache,
} from './kv.js';

export {
  banCache,
  rtPermCache,
  parseBanIssue,
  normalizeAndValidateGhPath,
  isGhRouteWhitelisted,
  isProtectedRepoPath,
  isRealtimeKeyPath,
  checkHubModerationGuard,
} from './github.js';

const ROUTE_HANDLERS = [
  handleAuthRoutes,
  handleAdminRoutes,
  handleTagsRoutes,
  handleProjectsRoutes,
  handleGithubProxyRoutes,
  handleCompileRoutes,
  handleRealtimeRoutes,
  handleAiRoutes,
];

export async function handleRequest(request, env) {
  const url = new URL(request.url);
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';

  if (request.method === 'OPTIONS') {
    if (!isOriginAllowed(request, env)) {
      return jsonResp({ error: 'ORIGIN_NOT_ALLOWED' }, 403, request, env);
    }
    return new Response(null, { status: 204, headers: getSecurityHeaders(request, env) });
  }

  const isBootRoute = request.method === 'GET' && (url.pathname === '/auth/me' || url.pathname === '/auth/config');
  if (isBootRoute) {
    if (!checkRateLimit(`boot:${ip}`, 90, 60_000)) {
      return jsonResp({ error: 'RATE_LIMITED', message: 'Trop de requêtes, réessayez dans un instant.' }, 429, request, env);
    }
  } else if (!checkRateLimit(`ip:${ip}`, 600, 60_000)) {
    return jsonResp({ error: 'RATE_LIMITED', message: 'Trop de requêtes, réessayez dans un instant.' }, 429, request, env);
  }

  for (const handler of ROUTE_HANDLERS) {
    const resp = await handler(request, url, env, ip);
    if (resp) return resp;
  }

  // Static Assets fallback (for non-API routes if ever routed to the Worker)
  if (
    env && env.ASSETS && typeof env.ASSETS.fetch === 'function' &&
    !url.pathname.startsWith('/api/') && !url.pathname.startsWith('/auth/') && url.pathname !== '/compile'
  ) {
    return env.ASSETS.fetch(request);
  }

  return jsonResp({ error: 'NOT_FOUND' }, 404, request, env);
}

export default {
  async fetch(request, env) {
    try {
      return await handleRequest(request, env);
    } catch (err) {
      auditLog({ event: 'unhandled_error', message: String(err && err.message || err) });
      return jsonResp({ error: 'INTERNAL_ERROR' }, 500, request, env);
    }
  },
};
