/**
 * Strictly whitelisted GitHub REST proxy (/api/gh/*) with:
 *  - Path normalization & /repositories/* bypass block
 *  - JSON-parsed hub moderation guard
 *  - Owner-only protection for repository topics & protected files (.github/**, deployment files, .latexnc-rt-key.json)
 *  - Cryptographic git/trees omission/rollback protection & force-push lock
 *  - Upstream Content-Type sanitization & sandboxed CSP header
 */

import {
  GITHUB_API,
  getSecurityHeaders,
  jsonResp,
  kvMissingResp,
  auditLog,
  sanitizeProxyContentType,
} from '../config.js';
import { hasRevocationKv } from '../kv.js';
import { verifyCsrf } from '../crypto.js';
import {
  SEG,
  githubFetch,
  getAuthContext,
  authGuardResp,
  checkBanStatusServerSide,
  banRejectionResp,
  normalizeAndValidateGhPath,
  isGhRouteWhitelisted,
  isProtectedRepoPath,
  isRealtimeKeyPath,
  collectProtectedMapFromTree,
  verifyProtectedMapTransition,
  fetchHeadTreeState,
  isHubRepoTarget,
  verifyRepoOwner,
  checkHubModerationGuard,
} from '../github.js';

export async function handleGithubProxyRoutes(request, url, env, ip) {
  if (!url.pathname.startsWith('/api/gh/')) return null;

  if (!hasRevocationKv(env)) return kvMissingResp(request, env);
  const auth = await getAuthContext(request, env);
  if (!auth || auth.serviceUnavailable) return authGuardResp(auth, request, env);
  if (!['GET', 'HEAD'].includes(request.method)) {
    const csrf = verifyCsrf(request, auth, env);
    if (!csrf.ok) return jsonResp({ error: csrf.reason }, 403, request, env);
  }
  const banSt = await checkBanStatusServerSide(auth.user, auth.isSiteAdmin, auth.token, env);
  if (banSt !== 'allowed') return banRejectionResp(banSt, request, env);

  const rawGhPath = url.pathname.slice('/api/gh'.length) + (url.search || '');
  const norm = normalizeAndValidateGhPath(rawGhPath);
  if (!norm.ok) {
    auditLog({ event: 'gh_proxy_invalid_path', caller: auth.user.login, rawGhPath, error: norm.error, ip });
    return jsonResp({ error: norm.error }, norm.status, request, env);
  }

  // Explicit legacy error code for direct repo DELETE bypass attempts
  if (request.method === 'DELETE' && new RegExp(`^/repos/${SEG}/${SEG}$`).test(norm.decoded)) {
    auditLog({ event: 'direct_delete_bypass_blocked', caller: auth.user.login, path: norm.decoded, ip });
    return jsonResp({ error: 'USE_PROJECT_DELETE_ENDPOINT', message: 'La suppression de dépôt doit passer par DELETE /api/projects/:owner/:repo.' }, 403, request, env);
  }

  // Strict whitelist check (default deny 403 -> blocks /user/*, POST .../transfer, PATCH /repos/o/r, etc.)
  if (!isGhRouteWhitelisted(request.method, norm.decoded, env)) {
    auditLog({ event: 'gh_proxy_route_denied', caller: auth.user.login, method: request.method, path: norm.decoded, ip });
    return jsonResp({ error: 'ROUTE_NOT_ALLOWED' }, 403, request, env);
  }

  // Defense-in-depth: block non-admin mutations on hub repo contents/git/topics/collaborators/workflows
  if (!['GET', 'HEAD'].includes(request.method) && !auth.isSiteAdmin) {
    const repoMutM = norm.decoded.match(new RegExp(`^/repos/(${SEG})/(${SEG})/(contents|git|topics|collaborators|invitations|actions)(?:/|$)`));
    if (repoMutM && isHubRepoTarget(repoMutM[1], repoMutM[2], env)) {
      auditLog({ event: 'hub_repo_mutation_denied', caller: auth.user.login, userId: auth.user.id, path: norm.decoded, ip });
      return jsonResp({ error: 'FORBIDDEN_HUB_REPO' }, 403, request, env);
    }
  }

  const reqBody = ['GET', 'HEAD'].includes(request.method) ? undefined : await request.text();
  if (reqBody && reqBody.length > 25 * 1024 * 1024) {
    return jsonResp({ error: 'PAYLOAD_TOO_LARGE' }, 413, request, env);
  }
  const modCheck = checkHubModerationGuard(norm.decoded, request.method, reqBody, auth.isSiteAdmin, env);
  if (!modCheck.ok) {
    auditLog({ event: 'moderation_denied', caller: auth.user.login, userId: auth.user.id, path: norm.decoded, error: modCheck.error, ip });
    return jsonResp({ error: modCheck.error, message: 'Opération de modération réservée à l’administrateur.' }, modCheck.status, request, env);
  }

  // Owner-only protection for repository topics (Trash / Archive / LaTeXNC visibility) + payload validation
  const topicsM = request.method === 'PUT'
    ? norm.decoded.match(new RegExp(`^/repos/(${SEG})/(${SEG})/topics$`))
    : null;
  if (topicsM) {
    const [, tOwner, tRepo] = topicsM;
    const own = await verifyRepoOwner(tOwner, tRepo, auth);
    if (!own.ok) {
      auditLog({ event: 'topics_denied', caller: auth.user.login, userId: auth.user.id, repo: `${tOwner}/${tRepo}`, ip });
      return jsonResp({ error: own.error || 'FORBIDDEN_NOT_OWNER', message: 'Seul le propriétaire peut archiver ou déplacer ce projet.' }, own.status || 403, request, env);
    }
    let topicsBody = null;
    try { topicsBody = JSON.parse(reqBody || ''); } catch (_) {
      return jsonResp({ error: 'INVALID_JSON' }, 400, request, env);
    }
    if (
      !topicsBody
      || !Array.isArray(topicsBody.names)
      || topicsBody.names.length > 20
      || topicsBody.names.some((n) => typeof n !== 'string' || !/^[a-z0-9][a-z0-9-]{0,49}$/.test(n))
    ) {
      return jsonResp({ error: 'INVALID_TOPICS' }, 400, request, env);
    }
  }

  // Phase 3.2: Owner-only protection for .github/**, deployment files (contents & git/trees), and force-push
  const contentsM = ['PUT', 'DELETE'].includes(request.method)
    ? norm.decoded.match(new RegExp(`^/repos/(${SEG})/(${SEG})/contents/(.+)$`))
    : null;
  if (contentsM) {
    const [, cOwner, cRepo, filePath] = contentsM;
    if (isProtectedRepoPath(filePath)) {
      const own = await verifyRepoOwner(cOwner, cRepo, auth);
      if (!own.ok) {
        let allowRtKeyCreate = false;
        if (isRealtimeKeyPath(filePath) && request.method === 'PUT' && own.canWrite) {
          let parsedBody = null;
          try { parsedBody = JSON.parse(reqBody || ''); } catch (_) {
            return jsonResp({ error: 'INVALID_JSON' }, 400, request, env);
          }
          if (!parsedBody || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
            return jsonResp({ error: 'INVALID_JSON' }, 400, request, env);
          }
          // Creation-only: PUT without "sha" in body (GitHub rejects overwrites without sha with 422)
          if (!Object.prototype.hasOwnProperty.call(parsedBody, 'sha')) {
            allowRtKeyCreate = true;
          }
        }
        if (!allowRtKeyCreate) {
          auditLog({ event: 'protected_path_denied', caller: auth.user.login, userId: auth.user.id, repo: `${cOwner}/${cRepo}`, filePath, ip });
          return jsonResp({ error: 'FORBIDDEN_PROTECTED_PATH', message: 'Seul le propriétaire du projet peut modifier .github/ ou les fichiers de déploiement.' }, 403, request, env);
        }
      }
    }
  }

  const gitTreesM = request.method === 'POST'
    ? norm.decoded.match(new RegExp(`^/repos/(${SEG})/(${SEG})/git/trees$`))
    : null;
  if (gitTreesM) {
    const [, tOwner, tRepo] = gitTreesM;
    let treeBody = null;
    try { treeBody = JSON.parse(reqBody || ''); } catch (_) {
      return jsonResp({ error: 'INVALID_JSON' }, 400, request, env);
    }
    if (!treeBody || !Array.isArray(treeBody.tree)) {
      return jsonResp({ error: 'INVALID_TREE_PAYLOAD' }, 400, request, env);
    }
    let touchesStrictProtected = false;
    let hasNonBlobOrSpecialMode = false;
    const rtKeyEntries = [];
    const seenTreePaths = new Set();
    const incomingProtMap = new Map();
    for (const entry of treeBody.tree) {
      if (!entry || typeof entry.path !== 'string' || !entry.path.trim()) {
        return jsonResp({ error: 'INVALID_TREE_PATH' }, 400, request, env);
      }
      const ep = entry.path;
      if (
        ep.startsWith('/')
        || ep.endsWith('/')
        || ep.includes('\\')
        || /[\x00-\x1f\x7f]/.test(ep)
        || ep.split('/').some((seg) => !seg || seg === '.' || seg === '..')
      ) {
        return jsonResp({ error: 'INVALID_TREE_PATH' }, 400, request, env);
      }
      const normKey = ep.replace(/^\/+/, '').replace(/^\.\//, '').toLowerCase();
      if (seenTreePaths.has(normKey)) {
        // Block duplicate or case-colliding entries (prevents masking malicious protected path with a second valid entry)
        auditLog({ event: 'git_tree_duplicate_path_denied', caller: auth.user.login, userId: auth.user.id, repo: `${tOwner}/${tRepo}`, path: ep, ip });
        return jsonResp({ error: isProtectedRepoPath(ep) ? 'FORBIDDEN_PROTECTED_PATH' : 'DUPLICATE_TREE_PATH' }, isProtectedRepoPath(ep) ? 403 : 400, request, env);
      }
      seenTreePaths.add(normKey);
      const eType = entry.type ? String(entry.type) : 'blob';
      const eMode = entry.mode ? String(entry.mode) : '100644';
      if (eType !== 'blob' || !['100644', '100755'].includes(eMode)) {
        hasNonBlobOrSpecialMode = true;
      }
      if (isProtectedRepoPath(ep)) {
        incomingProtMap.set(normKey, {
          path: ep,
          sha: entry.sha === null ? null : String(entry.sha || ''),
          mode: eMode,
          hasContentOverride: typeof entry.content === 'string',
        });
        if (isRealtimeKeyPath(ep)) rtKeyEntries.push(entry);
        else touchesStrictProtected = true;
      }
    }
    const own = await verifyRepoOwner(tOwner, tRepo, auth);
    if (!own.ok) {
      // Non-owners cannot inject subtrees (040000), symlinks (120000), or submodules (160000)
      if (hasNonBlobOrSpecialMode) {
        auditLog({ event: 'git_tree_special_mode_denied', caller: auth.user.login, userId: auth.user.id, repo: `${tOwner}/${tRepo}`, ip });
        return jsonResp({ error: 'FORBIDDEN_PROTECTED_PATH', message: 'Les entrées de type arbre, lien symbolique ou sous-module sont réservées au propriétaire.' }, 403, request, env);
      }
      const defaultBranch = (own.repo && own.repo.default_branch) || 'main';
      const headState = await fetchHeadTreeState(tOwner, tRepo, defaultBranch, auth.token);
      if (!headState.ok) {
        return jsonResp({ error: 'PROTECTED_TREE_CHECK_UNAVAILABLE' }, 503, request, env);
      }
      if (!treeBody.base_tree) {
        // Full tree replacement (no base_tree): MUST preserve EVERY existing protected blob verbatim by exact SHA
        // and must NOT introduce any new strict-protected path (only .latexnc-rt-key.json creation when absent & canWrite)
        const okTransition = verifyProtectedMapTransition(headState.protMap, incomingProtMap, {
          allowRtKeyCreate: Boolean(own.canWrite && !headState.protMap.has('.latexnc-rt-key.json')),
        });
        if (!okTransition) {
          auditLog({ event: 'git_tree_protected_denied', caller: auth.user.login, userId: auth.user.id, repo: `${tOwner}/${tRepo}`, ip });
          return jsonResp({ error: 'FORBIDDEN_PROTECTED_PATH', message: 'Seul le propriétaire du projet peut ajouter, modifier ou supprimer .github/, .latexnc-rt-key.json ou les fichiers de déploiement via git/trees.' }, 403, request, env);
        }
        // Extra guard for .latexnc-rt-key.json creation when HEAD tree was empty or race occurred
        if (rtKeyEntries.length > 0 && !headState.protMap.has('.latexnc-rt-key.json')) {
          const existsRes = await githubFetch(
            `/repos/${encodeURIComponent(tOwner)}/${encodeURIComponent(tRepo)}/contents/.latexnc-rt-key.json`,
            auth.token,
          );
          if (existsRes.status !== 404) {
            auditLog({ event: 'git_tree_protected_denied', caller: auth.user.login, userId: auth.user.id, repo: `${tOwner}/${tRepo}`, ip });
            return jsonResp({ error: 'FORBIDDEN_PROTECTED_PATH', message: 'Seul le propriétaire du projet peut modifier ou supprimer .latexnc-rt-key.json via git/trees.' }, 403, request, env);
          }
        }
      } else {
        // Incremental tree (base_tree provided): base_tree MUST match current HEAD tree SHA (blocks rollback of .github/**)
        if (!headState.empty && headState.treeSha && String(treeBody.base_tree) !== headState.treeSha) {
          auditLog({ event: 'git_tree_base_mismatch_denied', caller: auth.user.login, userId: auth.user.id, repo: `${tOwner}/${tRepo}`, ip });
          return jsonResp({ error: 'FORBIDDEN_PROTECTED_PATH', message: 'base_tree doit correspondre à l’arbre courant du dépôt.' }, 403, request, env);
        }
        if (touchesStrictProtected) {
          auditLog({ event: 'git_tree_protected_denied', caller: auth.user.login, userId: auth.user.id, repo: `${tOwner}/${tRepo}`, ip });
          return jsonResp({ error: 'FORBIDDEN_PROTECTED_PATH', message: 'Seul le propriétaire du projet peut modifier .github/ ou les fichiers de déploiement via git/trees.' }, 403, request, env);
        }
        if (rtKeyEntries.length > 0) {
          const allCreates = rtKeyEntries.every((e) => (
            e.sha !== null
            && ((typeof e.sha === 'string' && e.sha.trim().length > 0) || typeof e.content === 'string')
          ));
          let allowed = false;
          if (own.canWrite && allCreates && !headState.protMap.has('.latexnc-rt-key.json')) {
            const existsRes = await githubFetch(
              `/repos/${encodeURIComponent(tOwner)}/${encodeURIComponent(tRepo)}/contents/.latexnc-rt-key.json`,
              auth.token,
            );
            if (existsRes.status === 404) allowed = true;
          }
          if (!allowed) {
            auditLog({ event: 'git_tree_protected_denied', caller: auth.user.login, userId: auth.user.id, repo: `${tOwner}/${tRepo}`, ip });
            return jsonResp({ error: 'FORBIDDEN_PROTECTED_PATH', message: 'Seul le propriétaire du projet peut modifier ou supprimer .latexnc-rt-key.json via git/trees.' }, 403, request, env);
          }
        }
      }
    }
  }

  const gitRefPatchM = request.method === 'PATCH'
    ? norm.decoded.match(new RegExp(`^/repos/(${SEG})/(${SEG})/git/refs/heads/(${SEG})$`))
    : null;
  if (gitRefPatchM) {
    const [, rOwner, rRepo, rBranch] = gitRefPatchM;
    let refBody = null;
    try { refBody = JSON.parse(reqBody || ''); } catch (_) {
      return jsonResp({ error: 'INVALID_JSON' }, 400, request, env);
    }
    if (!refBody || typeof refBody.sha !== 'string' || !/^[0-9a-fA-F]{40}$/.test(refBody.sha)) {
      return jsonResp({ error: 'INVALID_COMMIT_SHA' }, 400, request, env);
    }
    const own = await verifyRepoOwner(rOwner, rRepo, auth);
    if (!own.ok) {
      if (refBody.force) {
        auditLog({ event: 'force_push_denied', caller: auth.user.login, userId: auth.user.id, repo: `${rOwner}/${rRepo}`, path: norm.decoded, ip });
        return jsonResp({ error: 'FORBIDDEN_FORCE_PUSH', message: 'Le force-push sur une branche est réservé au propriétaire du dépôt.' }, 403, request, env);
      }
      // Cryptographic branch-update invariant: target commit's tree MUST preserve every protected file from current branch HEAD
      // (closes rollback via POST /git/commits pointing to an older tree SHA without .github/** or .latexnc-rt-key.json)
      const curState = await fetchHeadTreeState(rOwner, rRepo, rBranch, auth.token);
      if (!curState.ok) {
        return jsonResp({ error: 'PROTECTED_TREE_CHECK_UNAVAILABLE' }, 503, request, env);
      }
      const newCommitRes = await githubFetch(`/repos/${encodeURIComponent(rOwner)}/${encodeURIComponent(rRepo)}/git/commits/${encodeURIComponent(refBody.sha)}`, auth.token);
      const newTreeSha = newCommitRes.ok && newCommitRes.json && newCommitRes.json.tree && newCommitRes.json.tree.sha;
      if (!newTreeSha || !/^[0-9a-fA-F]{40}$/.test(String(newTreeSha))) {
        return jsonResp({ error: 'PROTECTED_TREE_CHECK_UNAVAILABLE' }, 503, request, env);
      }
      const nextTreeRes = await githubFetch(`/repos/${encodeURIComponent(rOwner)}/${encodeURIComponent(rRepo)}/git/trees/${encodeURIComponent(newTreeSha)}?recursive=1`, auth.token);
      if (!nextTreeRes.ok || !nextTreeRes.json || !Array.isArray(nextTreeRes.json.tree) || nextTreeRes.json.truncated) {
        return jsonResp({ error: 'PROTECTED_TREE_CHECK_UNAVAILABLE' }, 503, request, env);
      }
      const nextProtMap = collectProtectedMapFromTree(nextTreeRes.json.tree);
      const hasSpecialProtectedItem = nextTreeRes.json.tree.some((item) => (
        item
        && typeof item.path === 'string'
        && isProtectedRepoPath(item.path)
        && ((item.type && item.type !== 'blob') || (item.mode && !['100644', '100755'].includes(String(item.mode))))
      ));
      const okBranchTransition = !hasSpecialProtectedItem && verifyProtectedMapTransition(curState.protMap, nextProtMap, {
        allowRtKeyCreate: Boolean(own.canWrite && !curState.protMap.has('.latexnc-rt-key.json')),
      });
      if (!okBranchTransition) {
        auditLog({ event: 'git_ref_protected_denied', caller: auth.user.login, userId: auth.user.id, repo: `${rOwner}/${rRepo}`, branch: rBranch, ip });
        return jsonResp({ error: 'FORBIDDEN_PROTECTED_PATH', message: 'Ce commit modifie ou supprime un fichier protégé (.github/, .latexnc-rt-key.json ou déploiement).' }, 403, request, env);
      }
    }
  }

  // Workflow dispatch guard: non-owners may ONLY trigger compile.yml (with no arbitrary inputs)
  const wfDispatchM = request.method === 'POST'
    ? norm.decoded.match(new RegExp(`^/repos/(${SEG})/(${SEG})/actions/workflows/(${SEG})/dispatches$`))
    : null;
  if (wfDispatchM) {
    const [, wfOwner, wfRepo, wfId] = wfDispatchM;
    const own = await verifyRepoOwner(wfOwner, wfRepo, auth);
    if (!own.ok) {
      let wfBody = null;
      try { wfBody = JSON.parse(reqBody || '{}'); } catch (_) {
        return jsonResp({ error: 'INVALID_JSON' }, 400, request, env);
      }
      const hasInputs = Boolean(wfBody && wfBody.inputs && typeof wfBody.inputs === 'object' && Object.keys(wfBody.inputs).length > 0);
      if (String(wfId).toLowerCase() !== 'compile.yml' || hasInputs) {
        auditLog({ event: 'workflow_dispatch_denied', caller: auth.user.login, userId: auth.user.id, repo: `${wfOwner}/${wfRepo}`, workflow: wfId, ip });
        return jsonResp({ error: 'FORBIDDEN_WORKFLOW_DISPATCH', message: 'Seul le workflow compile.yml peut être déclenché par un collaborateur.' }, 403, request, env);
      }
    }
  }

  const ghRes = await fetch(`${GITHUB_API}${norm.pathname}${norm.search}`, {
    method: request.method,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${auth.token}`,
      'User-Agent': 'LaTeXNC-Security-Gateway/4.0',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(reqBody ? { 'Content-Type': 'application/json' } : {}),
    },
    body: reqBody,
  });
  const isNullBodyStatus = ghRes.status === 204 || ghRes.status === 205 || ghRes.status === 304;
  const outBody = isNullBodyStatus ? null : await ghRes.arrayBuffer();
  const respHeaders = new Headers(getSecurityHeaders(request, env));
  if (!isNullBodyStatus) {
    respHeaders.set('Content-Type', sanitizeProxyContentType(ghRes.headers.get('Content-Type'), ['application/json'], 'application/json; charset=utf-8'));
  }
  respHeaders.set('Cache-Control', 'no-store');
  respHeaders.set('Content-Security-Policy', "default-src 'none'; sandbox");
  if (ghRes.headers.get('Link')) respHeaders.set('Link', ghRes.headers.get('Link'));
  if (ghRes.headers.get('Retry-After')) respHeaders.set('Retry-After', ghRes.headers.get('Retry-After'));
  if (ghRes.headers.get('X-RateLimit-Reset')) respHeaders.set('X-RateLimit-Reset', ghRes.headers.get('X-RateLimit-Reset'));
  return new Response(outBody, { status: ghRes.status, headers: respHeaders });
}
