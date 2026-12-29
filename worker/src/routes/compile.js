/**
 * LaTeX compilation proxies & DOI -> BibTeX lookup routes:
 *  - POST /compile      -> Authenticated proxy to texlive.net
 *  - POST /api/compile  -> Authenticated proxy to dedicated isolated private TeX Live compiler
 *  - GET  /api/doi      -> Authenticated same-origin doi.org BibTeX lookup (with SSRF redirect guard)
 */

import {
  getSecurityHeaders,
  jsonResp,
  kvMissingResp,
  isSafePublicHttpsUrl,
  sanitizeProxyContentType,
  fetchWithTimeout,
} from '../config.js';
import { checkRateLimit, hasRevocationKv } from '../kv.js';
import { verifyCsrf } from '../crypto.js';
import {
  getAuthContext,
  authGuardResp,
  checkBanStatusServerSide,
  banRejectionResp,
} from '../github.js';

export async function handleCompileRoutes(request, url, env) {
  // 5) POST /compile -> Authenticated + CSRF-protected same-origin proxy to texlive.net
  if (url.pathname === '/compile' && request.method === 'POST') {
    if (!hasRevocationKv(env)) return kvMissingResp(request, env);
    const auth = await getAuthContext(request, env);
    if (!auth || auth.serviceUnavailable) return authGuardResp(auth, request, env);
    const csrf = verifyCsrf(request, auth, env);
    if (!csrf.ok) return jsonResp({ error: csrf.reason }, 403, request, env);
    const banSt = await checkBanStatusServerSide(auth.user, auth.isSiteAdmin, auth.token, env);
    if (banSt !== 'allowed') return banRejectionResp(banSt, request, env);
    if (!checkRateLimit(`compile:${auth.user.id}`, 30, 60_000)) {
      return jsonResp({ error: 'RATE_LIMITED' }, 429, request, env);
    }
    const clHdr = Number(request.headers.get('Content-Length') || '0');
    if (Number.isFinite(clHdr) && clHdr > 30 * 1024 * 1024) {
      return jsonResp({ error: 'PAYLOAD_TOO_LARGE' }, 413, request, env);
    }
    const rawCompileBody = await request.arrayBuffer();
    if (rawCompileBody.byteLength > 30 * 1024 * 1024) {
      return jsonResp({ error: 'PAYLOAD_TOO_LARGE' }, 413, request, env);
    }
    const inCt = String(request.headers.get('Content-Type') || 'multipart/form-data');
    if (!/^multipart\/form-data\b/i.test(inCt) && !/^application\/x-www-form-urlencoded\b/i.test(inCt)) {
      return jsonResp({ error: 'UNSUPPORTED_CONTENT_TYPE' }, 415, request, env);
    }
    let up;
    try {
      up = await fetchWithTimeout('https://texlive.net/cgi-bin/latexcgi', {
        method: 'POST',
        headers: { 'Content-Type': inCt },
        body: rawCompileBody,
      }, 90_000);
    } catch (_) {
      return jsonResp({ error: 'COMPILE_UPSTREAM_TIMEOUT' }, 504, request, env);
    }
    const hdrs = new Headers(getSecurityHeaders(request, env));
    hdrs.set('Content-Type', sanitizeProxyContentType(up.headers.get('Content-Type'), ['application/pdf', 'text/plain', 'application/json'], 'text/plain; charset=utf-8'));
    hdrs.set('Cache-Control', 'no-store');
    hdrs.set('Content-Security-Policy', "default-src 'none'; sandbox");
    return new Response(up.body, { status: up.status, headers: hdrs });
  }

  // 5a-0) GET /api/compile/warmup -> Authenticated silent wake-up ping for Render private compiler
  if (url.pathname === '/api/compile/warmup' && request.method === 'GET') {
    if (!hasRevocationKv(env)) return kvMissingResp(request, env);
    const auth = await getAuthContext(request, env);
    if (!auth || auth.serviceUnavailable) return authGuardResp(auth, request, env);
    const banSt = await checkBanStatusServerSide(auth.user, auth.isSiteAdmin, auth.token, env);
    if (banSt !== 'allowed') return banRejectionResp(banSt, request, env);
    if (!checkRateLimit(`compile-warm:${auth.user.id}`, 10, 60_000)) {
      return jsonResp({ ok: false, error: 'RATE_LIMITED' }, 429, request, env);
    }
    const urls = String((env && env.COMPILER_URL) || '')
      .split(',')
      .map((u) => u.trim().replace(/\/+$/, ''))
      .filter((u) => isSafePublicHttpsUrl(u));
    if (!urls.length) return jsonResp({ ok: false, configured: false }, 200, request, env);
    let awake = false;
    try {
      const r = await fetchWithTimeout(`${urls[0]}/health`, { method: 'GET' }, 8_000);
      awake = Boolean(r && r.ok);
    } catch (_) {}
    return jsonResp({ ok: true, awake }, 200, request, env);
  }

  // 5a) POST /api/compile -> Authenticated + CSRF-protected proxy to dedicated fast private TeX Live compiler
  if (url.pathname === '/api/compile' && request.method === 'POST') {
    if (!hasRevocationKv(env)) return kvMissingResp(request, env);
    const auth = await getAuthContext(request, env);
    if (!auth || auth.serviceUnavailable) return authGuardResp(auth, request, env);
    const csrf = verifyCsrf(request, auth, env);
    if (!csrf.ok) return jsonResp({ error: csrf.reason }, 403, request, env);
    const banSt = await checkBanStatusServerSide(auth.user, auth.isSiteAdmin, auth.token, env);
    if (banSt !== 'allowed') return banRejectionResp(banSt, request, env);
    if (!checkRateLimit(`compile:${auth.user.id}`, 30, 60_000)) {
      return jsonResp({ error: 'RATE_LIMITED' }, 429, request, env);
    }
    const urls = String((env && env.COMPILER_URL) || '')
      .split(',')
      .map((u) => u.trim().replace(/\/+$/, ''))
      .filter((u) => isSafePublicHttpsUrl(u));
    const apiKey = String((env && env.COMPILER_API_KEY) || '').trim();
    if (!urls.length || apiKey.length < 16) {
      return jsonResp({ error: 'PRIVATE_COMPILER_NOT_CONFIGURED' }, 503, request, env);
    }
    const clHdr = Number(request.headers.get('Content-Length') || '0');
    if (Number.isFinite(clHdr) && clHdr > 50 * 1024 * 1024) {
      return jsonResp({ error: 'PAYLOAD_TOO_LARGE' }, 413, request, env);
    }
    const rawBody = await request.arrayBuffer();
    if (rawBody.byteLength > 50 * 1024 * 1024) {
      return jsonResp({ error: 'PAYLOAD_TOO_LARGE' }, 413, request, env);
    }
    for (const base of urls) {
      try {
        const up = await fetchWithTimeout(`${base}/builds/sync`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
            'X-LaTeXNC-User-Id': String(auth.user.id),
          },
          body: rawBody,
        }, 125_000);
        if (up.status >= 500 && urls.length > 1) continue; // Failover to next compiler server
        const hdrs = new Headers(getSecurityHeaders(request, env));
        hdrs.set('Content-Type', sanitizeProxyContentType(up.headers.get('Content-Type'), ['application/pdf', 'application/json'], 'text/plain; charset=utf-8'));
        hdrs.set('Cache-Control', 'no-store');
        hdrs.set('Content-Security-Policy', "default-src 'none'; sandbox");
        return new Response(up.body, { status: up.status, headers: hdrs });
      } catch (_) {
        // Try next configured compiler server
      }
    }
    return jsonResp({ error: 'PRIVATE_COMPILER_UNREACHABLE' }, 502, request, env);
  }

  // 5b) GET /api/doi?doi=... -> Authenticated same-origin BibTeX lookup via doi.org (no CSP relaxation needed)
  if (url.pathname === '/api/doi' && request.method === 'GET') {
    if (!hasRevocationKv(env)) return kvMissingResp(request, env);
    const auth = await getAuthContext(request, env);
    if (!auth || auth.serviceUnavailable) return authGuardResp(auth, request, env);
    const banSt = await checkBanStatusServerSide(auth.user, auth.isSiteAdmin, auth.token, env);
    if (banSt !== 'allowed') return banRejectionResp(banSt, request, env);
    if (!checkRateLimit(`doi:${auth.user.id}`, 30, 60_000)) {
      return jsonResp({ error: 'RATE_LIMITED' }, 429, request, env);
    }
    const raw = String(url.searchParams.get('doi') || '').trim()
      .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
      .replace(/^doi:\s*/i, '')
      .trim();
    if (!raw || raw.length > 160 || raw.includes('..') || !/^10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+$/.test(raw)) {
      return jsonResp({ error: 'INVALID_DOI' }, 400, request, env);
    }
    try {
      let curUrl = 'https://doi.org/' + raw.split('/').map(encodeURIComponent).join('/');
      let res = null;
      for (let hop = 0; hop < 5; hop++) {
        if (!isSafePublicHttpsUrl(curUrl)) {
          return jsonResp({ error: 'UNSAFE_DOI_REDIRECT' }, 403, request, env);
        }
        const ac = typeof AbortController === 'function' ? new AbortController() : null;
        const timer = ac ? setTimeout(() => ac.abort(), 8000) : null;
        try {
          res = await fetch(curUrl, {
            method: 'GET',
            headers: {
              Accept: 'application/x-bibtex; charset=utf-8',
              'User-Agent': 'LaTeXNC-Hub/5.0',
            },
            redirect: 'manual',
            ...(ac ? { signal: ac.signal } : {}),
          });
        } finally {
          if (timer) clearTimeout(timer);
        }
        if (res.status >= 300 && res.status < 400) {
          const loc = res.headers && res.headers.get && res.headers.get('location');
          if (!loc) break;
          let nextUrl = '';
          try { nextUrl = new URL(loc, curUrl).toString(); } catch (_) {
            return jsonResp({ error: 'UNSAFE_DOI_REDIRECT' }, 403, request, env);
          }
          if (!isSafePublicHttpsUrl(nextUrl)) {
            return jsonResp({ error: 'UNSAFE_DOI_REDIRECT' }, 403, request, env);
          }
          curUrl = nextUrl;
          continue;
        }
        break;
      }
      if (!res || !res.ok) {
        return jsonResp({ error: 'DOI_NOT_FOUND', status: res ? res.status : 502 }, (res && res.status === 404) ? 404 : 502, request, env);
      }
      const rawText = (await res.text()).slice(0, 16384).trim();
      if (!rawText || !rawText.startsWith('@')) {
        return jsonResp({ error: 'DOI_INVALID_BIBTEX' }, 502, request, env);
      }
      // Pretty-format single-line doi.org BibTeX into clean multi-line BibTeX so bibtex/biber always parses it reliably
      const formatBibtex = (src) => {
        const s = String(src || '').trim();
        const hdr = s.match(/^(@[a-zA-Z]+)\s*\{\s*([^,\s{}]+)\s*,([\s\S]*)\}\s*$/);
        if (!hdr) return s;
        const body = hdr[3];
        const fields = [];
        let i = 0;
        const n = body.length;
        while (i < n) {
          while (i < n && /[\s,]/.test(body[i])) i++;
          if (i >= n) break;
          const kStart = i;
          while (i < n && /[A-Za-z0-9_-]/.test(body[i])) i++;
          const key = body.slice(kStart, i).trim().toLowerCase();
          while (i < n && /\s/.test(body[i])) i++;
          if (!key || body[i] !== '=') break;
          i++; // skip '='
          while (i < n && /\s/.test(body[i])) i++;
          let val = '';
          if (body[i] === '{') {
            let depth = 0;
            const vStart = i;
            while (i < n) {
              if (body[i] === '{' && body[i - 1] !== '\\') depth++;
              else if (body[i] === '}' && body[i - 1] !== '\\') { depth--; if (depth === 0) { i++; break; } }
              i++;
            }
            val = body.slice(vStart, i).replace(/\s+/g, ' ').trim();
          } else if (body[i] === '"') {
            const vStart = i;
            i++;
            while (i < n && !(body[i] === '"' && body[i - 1] !== '\\')) i++;
            if (i < n) i++;
            val = '{' + body.slice(vStart + 1, i - 1).replace(/\s+/g, ' ').trim() + '}';
          } else {
            const vStart = i;
            while (i < n && body[i] !== ',' && body[i] !== '}') i++;
            const bare = body.slice(vStart, i).trim();
            val = `{${bare}}`;
          }
          if (key === 'pages') val = val.replace(/[\u2013\u2014]/g, '--');
          if (val && val !== '{}') fields.push(`  ${key} = ${val}`);
        }
        if (!fields.length) return s;
        return `${hdr[1]}{${hdr[2]},\n${fields.join(',\n')}\n}`;
      };
      const text = formatBibtex(rawText);
      return jsonResp({ ok: true, doi: raw, bibtex: text }, 200, request, env);
    } catch (_) {
      return jsonResp({ error: 'DOI_FETCH_FAILED' }, 502, request, env);
    }
  }

  return null;
}
