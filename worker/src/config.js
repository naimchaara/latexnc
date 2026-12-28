/**
 * Core Worker configuration constants, security headers, response helpers,
 * SSRF URL guard, and structured audit logging.
 */

export const GITHUB_API = 'https://api.github.com';
export const SESSION_COOKIE = '__Host-lnc_sess';
export const CSRF_COOKIE = 'lnc_csrf';
export const AI_KEYS_COOKIE = '__Host-lnc_ai';
export const AI_KEYS_TTL_SEC = 60 * 60 * 24 * 30; // 30 days encrypted personal BYOK keys cookie
export const AI_BYOK_PROVIDERS = new Set(['gemini', 'openai', 'anthropic', 'github_models']);
export const AI_ALL_PROVIDERS = new Set(['copilot', 'gemini', 'openai', 'anthropic', 'github_models']);
export const AI_CURATED_MODELS = {
  gemini: [
    { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', vendor: 'Google' },
    { id: 'gemini-4-neon', name: 'Gemini 4 Neon', vendor: 'Google' },
    { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon', vendor: 'Google' },
    { id: 'gemini-helium', name: 'Gemini Helium', vendor: 'Google' },
    { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite', vendor: 'Google' },
  ],
  openai: [
    { id: 'gpt-6.3-astra', name: 'GPT-6.3 Astra', vendor: 'OpenAI' },
    { id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', vendor: 'OpenAI' },
    { id: 'gpt-6-luna', name: 'GPT-6 Luna', vendor: 'OpenAI' },
    { id: 'gpt-5.3-codex', name: 'GPT-5.3 Codex', vendor: 'OpenAI' },
  ],
  anthropic: [
    { id: 'claude-opus-5-6', name: 'Claude Opus 5.6', vendor: 'Anthropic' },
    { id: 'claude-sonnet-5-6', name: 'Claude Sonnet 5.6', vendor: 'Anthropic' },
    { id: 'claude-fable-5-2', name: 'Claude Fable 5.2', vendor: 'Anthropic' },
    { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', vendor: 'Anthropic' },
  ],
  github_models: [
    { id: 'openai/gpt-6.2-sol', name: 'GPT-6.2 Sol (GitHub Models)', vendor: 'GitHub' },
    { id: 'openai/gpt-6-luna', name: 'GPT-6 Luna (GitHub Models)', vendor: 'GitHub' },
    { id: 'openai/gpt-5.3-codex', name: 'GPT-5.3 Codex (GitHub Models)', vendor: 'GitHub' },
    { id: 'deepseek/DeepSeek-R1', name: 'DeepSeek R1 (GitHub Models)', vendor: 'GitHub' },
  ],
};

export const SESSION_TTL_SEC = 60 * 60 * 24; // 24 hours sliding TTL
export const MAX_SESSION_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30-day absolute session cap
export const RT_CERT_TTL_MS = 7 * 60 * 1000; // 7 minutes (5-10 min range)
export const BAN_CACHE_TTL_MS = 60_000; // 60s normal refresh
export const BAN_ERROR_COOLDOWN_MS = 15_000; // 15s cooldown on GitHub outage
export const BAN_CACHE_MAX_STALE_MS = 5 * 60_000; // 5 min strict max stale -> fail-closed 503
export const MAX_BAN_PAGES = 20; // Safety pagination cap (20 * 100 = 2000 bans)
export const RT_PERM_CACHE_TTL_MS = 25_000;
export const KV_CACHE_TTL_SEC = 30;
export const AI_MODELS_CACHE_TTL_MS = 10 * 60_000;

const DEFAULT_ALLOWED_ORIGIN = 'https://latexnc-authf4e.naim-chaara.workers.dev';

export function parseAllowedOrigins(env) {
  const raw = (env && env.ALLOWED_ORIGINS) || DEFAULT_ALLOWED_ORIGIN;
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

export function getPublicConfig(env) {
  return {
    clientId: (env && env.GITHUB_CLIENT_ID) || '',
    org: (env && env.HUB_ORG) || 'naim-latexnc',
    hubRepo: (env && env.HUB_REPO) || 'latexnc-hub',
  };
}

export function getAdminIdList(env) {
  return String((env && env.ADMIN_GITHUB_ID) || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^\d+$/.test(s));
}

export function isUserAllowedByAllowlist(user, env) {
  const raw = String((env && env.ALLOWED_GITHUB_IDS) || '').trim();
  if (!raw) return true; // Backwards-compatible when unset
  const allowed = raw.split(',').map((s) => s.trim()).filter((s) => /^\d+$/.test(s));
  if (!allowed.length) return true;
  const admins = getAdminIdList(env);
  const uid = String((user && user.id) || '');
  return allowed.includes(uid) || admins.includes(uid);
}

export function getSecurityHeaders(request, env) {
  const headers = {
    'Vary': 'Origin',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  };
  // Same-origin production traffic needs NO cross-origin CORS headers.
  // Only emit narrow CORS headers if an explicit dev origin (different from request URL origin) is allowlisted.
  const origin = request.headers.get('Origin') || '';
  if (origin) {
    let reqOrigin = '';
    try { reqOrigin = new URL(request.url).origin; } catch (_) {}
    const allowed = parseAllowedOrigins(env);
    if (origin !== reqOrigin && allowed.includes(origin)) {
      headers['Access-Control-Allow-Origin'] = origin;
      headers['Access-Control-Allow-Credentials'] = 'true';
      headers['Access-Control-Allow-Methods'] = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
      headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization, X-LaTeXNC-CSRF, Accept';
    }
  }
  return headers;
}

export function isOriginAllowed(request, env) {
  const origin = request.headers.get('Origin');
  if (!origin) return false;
  return parseAllowedOrigins(env).includes(origin);
}

export function jsonResp(data, status, request, env, extraHeaders = {}, setCookies = []) {
  const h = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...getSecurityHeaders(request, env),
    ...extraHeaders,
  });
  for (const c of setCookies) h.append('Set-Cookie', c);
  return new Response(JSON.stringify(data), { status, headers: h });
}

export function kvMissingResp(request, env) {
  return jsonResp({
    error: 'SERVER_MISCONFIGURED',
    message: 'Stockage KV REVOKED_SESSIONS requis non configuré. Créez le namespace KV et configurez [[kv_namespaces]] dans wrangler.toml.',
  }, 503, request, env);
}

export function auditLog(entry) {
  console.log(JSON.stringify({ ts: new Date().toISOString(), service: 'latexnc-gateway', ...entry }));
}

export function isSafePublicHttpsUrl(rawUrl) {
  let u;
  try { u = new URL(String(rawUrl || '')); } catch (_) { return false; }
  if (u.protocol !== 'https:') return false;
  if (u.username || u.password) return false;
  const host = (u.hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return false;
  }
  // Reject IPv4 literals in private/loopback/link-local/metadata/CGNAT ranges (or any raw IP literal)
  if (/^\d+(?:\.\d+){0,3}$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) return false;
  // Reject IPv6 literals (loopback ::1, ULA fc00::/7, link-local fe80::/10, mapped IPv4)
  if (host.includes(':')) return false;
  if (!host.includes('.')) return false;
  return true;
}

export function sanitizeProxyContentType(rawCt, allowedMimes, fallback = 'text/plain; charset=utf-8') {
  const mime = String(rawCt || '').split(';')[0].trim().toLowerCase();
  if (allowedMimes.includes(mime)) {
    return mime === 'application/pdf' ? 'application/pdf' : `${mime}; charset=utf-8`;
  }
  return fallback;
}

export async function fetchWithTimeout(url, options = {}, timeoutMs = 90_000) {
  const ac = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ac ? setTimeout(() => ac.abort(), timeoutMs) : null;
  try {
    return await fetch(url, { ...options, ...(ac ? { signal: ac.signal } : {}) });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function getAiAgentUrls(env) {
  return String((env && env.AI_AGENT_URL) || '')
    .split(',')
    .map((u) => u.trim().replace(/\/+$/, ''))
    .filter((u) => isSafePublicHttpsUrl(u));
}
