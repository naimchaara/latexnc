'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { safeResolveInProject, toPosixRel } = require('./projects.cjs');

const ROLE_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_BLOB_BYTES = 25 * 1024 * 1024;

function parseNextLink(linkHeader) {
  if (!linkHeader) return null;
  const parts = String(linkHeader).split(',');
  for (const part of parts) {
    const m = part.match(/<([^>]+)>\s*;\s*rel="next"/i);
    if (m) return m[1];
  }
  return null;
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function gitBlobSha(buf) {
  const header = Buffer.from(`blob ${buf.length}\0`, 'utf8');
  return crypto.createHash('sha1').update(header).update(buf).digest('hex');
}

function slugifyRepoName(name) {
  const s = String(name || 'projet-latex')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
  return s || 'projet-latex';
}

function buildCompileWorkflowYml() {
  return `name: Compile LaTeX PDF
on:
  push:
    branches: [ main ]
  workflow_dispatch:

permissions:
  contents: read

jobs:
  build:
    runs-on: ubuntu-latest
    permissions:
      contents: write
    steps:
      - uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683 # v4.2.2
        with:
          persist-credentials: true
      - name: Detect main tex safely
        id: detect
        run: |
          set -euo pipefail
          MAIN=""
          for f in main.tex rapport.tex presentation.tex paper.tex report.tex document.tex; do
            if [ -f "$f" ]; then MAIN="$f"; break; fi
          done
          if [ -z "$MAIN" ]; then
            MAIN=$(grep -rl --include="*.tex" "\\\\documentclass" . | head -n 1 | sed 's|^\\./||')
          fi
          MAIN="\${MAIN:-main.tex}"
          if [[ ! "$MAIN" =~ ^[A-Za-z0-9._/-]+$ ]] || [[ "$MAIN" == *".."* ]]; then
            echo "Invalid main tex filename" >&2
            exit 1
          fi
          echo "file=$MAIN" >> "$GITHUB_OUTPUT"
      - name: Compile PDF
        uses: xu-cheng/latex-action@e08c6f33b70f42d41e188504699e1a05a1b64234 # v3.2.0
        with:
          root_file: \${{ steps.detect.outputs.file }}
          latexmk_use_xelatex: false
          args: -pdf -latexoption="-file-line-error -interaction=nonstopmode -synctex=1"
          continue_on_error: true
      - name: Publish preview PDF to pdf-preview branch
        env:
          MAIN_TEX: \${{ steps.detect.outputs.file }}
        run: |
          set -euo pipefail
          STEM=$(basename -- "$MAIN_TEX" .tex)
          DIR=$(dirname -- "$MAIN_TEX")
          PDF="$DIR/$STEM.pdf"
          SYNCTEX="$DIR/$STEM.synctex.gz"
          if [ ! -f "$PDF" ]; then PDF=$(find . -maxdepth 2 -name "*.pdf" | head -n 1); fi
          if [ ! -f "$SYNCTEX" ]; then SYNCTEX=$(find . -maxdepth 2 -name "*.synctex.gz" | head -n 1); fi
          if [ -n "$PDF" ] && [ -f "$PDF" ]; then
            mkdir -p /tmp/pdfout
            cp "$PDF" /tmp/pdfout/preview.pdf
            if [ -n "$SYNCTEX" ] && [ -f "$SYNCTEX" ]; then cp "$SYNCTEX" /tmp/pdfout/preview.synctex.gz; fi
            git config user.name "LaTeXNC Bot"
            git config user.email "bot@latexnc.local"
            git checkout --orphan pdf-preview
            git rm -rf . || true
            cp /tmp/pdfout/preview.pdf preview.pdf
            git add preview.pdf
            if [ -f /tmp/pdfout/preview.synctex.gz ]; then
              cp /tmp/pdfout/preview.synctex.gz preview.synctex.gz
              git add preview.synctex.gz
            fi
            git commit -m "Update PDF preview"
            git push -f origin pdf-preview
          fi
`;
}

function buildHubIndexHtml(org, hubRepo, clientId = '', oauthProxyUrl = '') {
  // V5 Phase 1: GitHub Pages (naim-latexnc.github.io/latexnc-hub/) serves ONLY a lightweight
  // continuity redirect to the same-origin Cloudflare Worker app (no application code on GitHub Pages).
  const targetOrigin = String(oauthProxyUrl || 'https://latexnc-authf4e.naim-chaara.workers.dev')
    .replace(/['"\\]/g, '')
    .replace(/\/+$/, '');
  const targetUrl = `${targetOrigin}/`;
  const redirectPath = path.join(__dirname, '..', 'web', 'redirect.html');
  if (fs.existsSync(redirectPath)) {
    return fs
      .readFileSync(redirectPath, 'utf8')
      .replace(/https:\/\/latexnc-authf4e\.naim-chaara\.workers\.dev\//g, targetUrl);
  }
  const safeUrl = escapeHtml(targetUrl);
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"><meta http-equiv="refresh" content="0; url=${safeUrl}"><title>LaTeXNC — Redirection</title></head><body><a href="${safeUrl}">Accéder à LaTeXNC</a></body></html>`;
}

function buildIssueTemplateYml() {
  return `name: Demande d'accès
description: Demandez l'accès aux projets LaTeXNC de cet espace privé.
title: "Demande d'accès"
labels:
  - demande-acces
body:
  - type: markdown
    attributes:
      value: |
        Votre identifiant GitHub sera automatiquement transmis au propriétaire.
        ⚠️ Ce formulaire est public : n'y indiquez aucune information confidentielle.
  - type: textarea
    id: message
    attributes:
      label: Qui êtes-vous / pourquoi demandez-vous l'accès ? (optionnel)
      description: Exemple — Prénom Nom, binôme ou groupe du cours.
      placeholder: Bonjour, je souhaite collaborer sur notre projet LaTeX.
    validations:
      required: false
`;
}

function buildIssueConfigYml() {
  return `blank_issues_enabled: false\n`;
}

class CollabManager {
  constructor(dataDir, pluginRoot) {
    this.dataDir = path.resolve(dataDir);
    this.pluginRoot = path.resolve(pluginRoot);
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.configFile = path.join(this.dataDir, 'collab_config.json');
    this.defaultsFile = path.join(this.pluginRoot, 'collab_defaults.json');
    this.authFile = path.join(this.dataDir, 'collab_auth.json');
    this._pendingDevice = null; // { deviceCode, interval, expiresAt }
    this._roleCache = null; // { login, org, role, fetchedAt }
  }

  _readJson(filePath) {
    try {
      if (fs.existsSync(filePath)) {
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
      }
    } catch (_) {}
    return null;
  }

  _writeJson(filePath, obj) {
    const tmp = `${filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
  }

  getConfig() {
    const saved = this._readJson(this.configFile);
    const defaults = this._readJson(this.defaultsFile) || {};
    const clientId = String((saved && saved.clientId) || defaults.clientId || '').trim();
    const org = String((saved && saved.org) || defaults.org || '').trim();
    const hubRepo = String((saved && saved.hubRepo) || defaults.hubRepo || 'latexnc-hub').trim() || 'latexnc-hub';
    const oauthProxyUrl = String((saved && saved.oauthProxyUrl) || defaults.oauthProxyUrl || '').trim();
    return { clientId, org, hubRepo, oauthProxyUrl };
  }

  saveConfig({ clientId, org, hubRepo, oauthProxyUrl }) {
    const cleanOrg = String(org || '').trim();
    const cleanId = String(clientId || '').trim();
    const cleanHub = String(hubRepo || 'latexnc-hub').trim() || 'latexnc-hub';
    const cleanProxy = String(oauthProxyUrl || '').trim();
    if (!cleanOrg) throw new Error('Le nom de l’organisation GitHub est requis.');
    if (!cleanId) throw new Error('Le Client ID de l’OAuth App est requis.');
    this._writeJson(this.configFile, { clientId: cleanId, org: cleanOrg, hubRepo: cleanHub, oauthProxyUrl: cleanProxy });
    this._roleCache = null;
    return this.getStatus();
  }

  _getAuth() {
    const auth = this._readJson(this.authFile);
    if (!auth || !auth.token) return null;
    return auth;
  }

  _requireAuth() {
    const auth = this._getAuth();
    if (!auth) throw new Error('Non connecté à GitHub. Cliquez sur « Se connecter avec GitHub ».');
    const cfg = this.getConfig();
    if (!cfg.org) throw new Error('Organisation GitHub non configurée.');
    return { ...auth, ...cfg };
  }

  logout() {
    this._pendingDevice = null;
    this._roleCache = null;
    try {
      if (fs.existsSync(this.authFile)) fs.unlinkSync(this.authFile);
    } catch (_) {}
    return this.getStatus();
  }

  getStatus() {
    const cfg = this.getConfig();
    const auth = this._getAuth();
    const configured = Boolean(cfg.clientId && cfg.org);
    const pagesUrl = cfg.org ? `https://${cfg.org.toLowerCase()}.github.io/${cfg.hubRepo}/` : '';
    const workerUrl = cfg.oauthProxyUrl ? `${cfg.oauthProxyUrl.replace(/\/+$/, '')}/` : '';
    const siteUrl = workerUrl || pagesUrl;
    let role = 'collaborator';
    if (
      auth &&
      cfg.org &&
      this._roleCache &&
      this._roleCache.login === auth.login &&
      this._roleCache.org.toLowerCase() === cfg.org.toLowerCase() &&
      Date.now() - this._roleCache.fetchedAt < ROLE_CACHE_TTL_MS
    ) {
      role = this._roleCache.role;
    }
    return {
      configured,
      clientId: cfg.clientId,
      org: cfg.org,
      hubRepo: cfg.hubRepo,
      oauthProxyUrl: cfg.oauthProxyUrl,
      siteUrl,
      pagesUrl,
      requestUrl: cfg.org ? `https://github.com/${cfg.org}/${cfg.hubRepo}/issues/new?template=demande-acces.yml` : '',
      loggedIn: Boolean(auth),
      login: auth ? auth.login : '',
      avatarUrl: auth ? auth.avatarUrl || '' : '',
      role: auth ? role : 'collaborator',
    };
  }

  async refreshRole(force = false) {
    const auth = this._getAuth();
    const cfg = this.getConfig();
    if (!auth || !cfg.org) return 'collaborator';
    if (
      !force &&
      this._roleCache &&
      this._roleCache.login === auth.login &&
      this._roleCache.org.toLowerCase() === cfg.org.toLowerCase() &&
      Date.now() - this._roleCache.fetchedAt < ROLE_CACHE_TTL_MS
    ) {
      return this._roleCache.role;
    }
    let role = 'collaborator';
    try {
      const res = await this.ghRequest({
        method: 'GET',
        path: `/orgs/${encodeURIComponent(cfg.org)}/memberships/${encodeURIComponent(auth.login)}`,
        token: auth.token,
        okStatuses: [403, 404],
      });
      if (res.status === 200 && res.json && res.json.role === 'admin') {
        role = 'owner';
      }
    } catch (_) {
      role = 'collaborator';
    }
    this._roleCache = { login: auth.login, org: cfg.org, role, fetchedAt: Date.now() };
    return role;
  }

  ghRequest({
    method = 'GET',
    path: reqPath,
    token = '',
    body = undefined,
    host = 'api.github.com',
    rawBody = undefined,
    contentType = 'application/json',
    accept = 'application/vnd.github+json',
    okStatuses = [],
  }) {
    return new Promise((resolve, reject) => {
      let fullPath = reqPath;
      let targetHost = host;
      if (/^https?:\/\//i.test(reqPath)) {
        const u = new URL(reqPath);
        targetHost = u.hostname;
        fullPath = u.pathname + u.search;
      }

      let payload = null;
      if (rawBody !== undefined) {
        payload = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), 'utf8');
      } else if (body !== undefined) {
        payload = Buffer.from(JSON.stringify(body), 'utf8');
      }

      const headers = {
        'User-Agent': 'LaTeXNC',
        Accept: accept,
      };
      if (targetHost === 'api.github.com' || targetHost === 'uploads.github.com') {
        headers['X-GitHub-Api-Version'] = '2022-11-28';
      }
      if (token) headers.Authorization = `Bearer ${token}`;
      if (payload !== null) {
        headers['Content-Type'] = contentType;
        headers['Content-Length'] = payload.length;
      }

      const req = https.request(
        { hostname: targetHost, path: fullPath, method, headers, timeout: 30000 },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            let json = null;
            try {
              json = text ? JSON.parse(text) : null;
            } catch (_) {}

            const okSet = new Set(okStatuses || []);
            if (res.statusCode >= 400 && !okSet.has(res.statusCode)) {
              const apiMsg = (json && (json.message || json.error_description || json.error)) || text || `HTTP ${res.statusCode}`;
              const err = new Error(`GitHub (${res.statusCode}) : ${apiMsg}`);
              err.statusCode = res.statusCode;
              err.json = json;
              reject(err);
              return;
            }
            resolve({ status: res.statusCode, json, text, headers: res.headers });
          });
        }
      );
      req.on('timeout', () => {
        req.destroy(new Error('Délai dépassé lors de la communication avec GitHub.'));
      });
      req.on('error', (err) => reject(new Error(`Erreur réseau GitHub : ${err.message}`)));
      if (payload !== null) req.write(payload);
      req.end();
    });
  }

  async ghPaginate(reqPath, token) {
    const items = [];
    const sep = reqPath.includes('?') ? '&' : '?';
    let nextUrl = reqPath.includes('per_page=') ? reqPath : `${reqPath}${sep}per_page=100`;
    let guard = 0;
    while (nextUrl && guard < 25) {
      guard++;
      const res = await this.ghRequest({ method: 'GET', path: nextUrl, token });
      if (Array.isArray(res.json)) items.push(...res.json);
      nextUrl = parseNextLink(res.headers && res.headers.link);
    }
    return items;
  }

  // --- Device Flow Authentication ---
  async startLogin() {
    const cfg = this.getConfig();
    if (!cfg.clientId || !cfg.org) {
      throw new Error('Configurez d’abord l’organisation GitHub et le Client ID.');
    }
    const form = new URLSearchParams({
      client_id: cfg.clientId,
      scope: 'repo read:org workflow',
    }).toString();

    const res = await this.ghRequest({
      method: 'POST',
      host: 'github.com',
      path: '/login/device/code',
      rawBody: form,
      contentType: 'application/x-www-form-urlencoded',
      accept: 'application/json',
      okStatuses: [400, 401, 403, 404],
    });

    const j = res.json || {};
    if (res.status >= 400 || j.error) {
      const code = j.error || '';
      if (code === 'device_flow_disabled' || code === 'incorrect_client_credentials' || code === 'not_found') {
        throw new Error('Activez « Enable Device Flow » dans votre OAuth App GitHub et vérifiez le Client ID.');
      }
      throw new Error(j.error_description || j.error || 'Impossible de démarrer la connexion GitHub.');
    }

    const interval = Number(j.interval || 5);
    const expiresIn = Number(j.expires_in || 900);
    this._pendingDevice = {
      deviceCode: j.device_code,
      interval,
      expiresAt: Date.now() + expiresIn * 1000,
    };

    return {
      userCode: j.user_code,
      verificationUri: j.verification_uri || 'https://github.com/login/device',
      interval,
      expiresIn,
    };
  }

  async pollLogin() {
    const cfg = this.getConfig();
    if (!this._pendingDevice || !this._pendingDevice.deviceCode) {
      return { status: 'expired', message: 'Session de connexion expirée. Relancez la connexion.' };
    }
    if (Date.now() > this._pendingDevice.expiresAt) {
      this._pendingDevice = null;
      return { status: 'expired', message: 'Le code a expiré. Relancez la connexion.' };
    }

    const form = new URLSearchParams({
      client_id: cfg.clientId,
      device_code: this._pendingDevice.deviceCode,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    }).toString();

    const res = await this.ghRequest({
      method: 'POST',
      host: 'github.com',
      path: '/login/oauth/access_token',
      rawBody: form,
      contentType: 'application/x-www-form-urlencoded',
      accept: 'application/json',
      okStatuses: [400, 401, 403],
    });

    const j = res.json || {};
    if (j.error) {
      if (j.error === 'authorization_pending') {
        return { status: 'pending', interval: this._pendingDevice.interval };
      }
      if (j.error === 'slow_down') {
        this._pendingDevice.interval = Number(j.interval || this._pendingDevice.interval + 5);
        return { status: 'pending', interval: this._pendingDevice.interval };
      }
      if (j.error === 'expired_token') {
        this._pendingDevice = null;
        return { status: 'expired', message: 'Le code a expiré. Relancez la connexion.' };
      }
      if (j.error === 'access_denied') {
        this._pendingDevice = null;
        return { status: 'denied', message: 'Connexion refusée sur GitHub.' };
      }
      if (j.error === 'device_flow_disabled' || j.error === 'incorrect_client_credentials') {
        this._pendingDevice = null;
        throw new Error('Activez « Enable Device Flow » dans votre OAuth App GitHub et vérifiez le Client ID.');
      }
      throw new Error(j.error_description || j.error);
    }

    if (!j.access_token) {
      return { status: 'pending', interval: this._pendingDevice.interval };
    }

    const token = j.access_token;
    this._pendingDevice = null;

    const userRes = await this.ghRequest({ method: 'GET', path: '/user', token });
    const user = userRes.json || {};
    this._writeJson(this.authFile, {
      token,
      login: user.login || '',
      avatarUrl: user.avatar_url || '',
    });

    await this.acceptPendingInvitations().catch(() => 0);
    await this.refreshRole(true);
    return { status: 'ok', ...this.getStatus() };
  }

  async acceptPendingInvitations() {
    const { token, org } = this._requireAuth();
    const invs = await this.ghPaginate('/user/repository_invitations', token);
    let accepted = 0;
    for (const inv of invs) {
      const ownerLogin = inv.repository && inv.repository.owner && inv.repository.owner.login;
      if (ownerLogin && ownerLogin.toLowerCase() === org.toLowerCase()) {
        try {
          await this.ghRequest({
            method: 'PATCH',
            path: `/user/repository_invitations/${inv.id}`,
            token,
            okStatuses: [204, 404],
          });
          accepted++;
        } catch (_) {}
      }
    }
    return accepted;
  }

  async listSharedRepos() {
    const { token, org, hubRepo } = this._requireAuth();
    await this.acceptPendingInvitations().catch(() => 0);
    const repos = await this.ghPaginate('/user/repos?affiliation=owner,collaborator,organization_member', token);
    const orgLower = org.toLowerCase();
    const hubLower = hubRepo.toLowerCase();
    return repos
      .filter((r) => {
        if (!r || !r.owner || !r.owner.login || r.archived) return false;
        if (r.owner.login.toLowerCase() === orgLower && String(r.name || '').toLowerCase() === hubLower) return false;
        const topics = Array.isArray(r.topics) ? r.topics : [];
        return topics.includes('latexnc');
      })
      .map((r) => {
        const desc = r.description || '';
        const m = desc.match(/^Projet LaTeXNC\s*:\s*(.+)$/i);
        return {
          owner: r.owner.login,
          repo: r.name,
          displayName: m ? m[1].trim() : r.name,
          fullName: r.full_name,
          private: Boolean(r.private),
          canWrite: Boolean(r.permissions && r.permissions.push),
          isAdmin: Boolean(r.permissions && r.permissions.admin),
          updatedAt: r.pushed_at || r.updated_at || '',
          description: desc,
        };
      })
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }

  // --- Hub Website (GitHub Pages + Issue Template + Release ZIP) ---
  async _putRepoFile(org, repo, token, relPath, contentText, commitMessage) {
    const apiPath = `/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/contents/${relPath.split('/').map(encodeURIComponent).join('/')}`;
    const existing = await this.ghRequest({ method: 'GET', path: apiPath, token, okStatuses: [404] });
    const payload = {
      message: commitMessage,
      content: Buffer.isBuffer(contentText) ? contentText.toString('base64') : Buffer.from(contentText, 'utf8').toString('base64'),
    };
    if (existing.status === 200 && existing.json && existing.json.sha) {
      payload.sha = existing.json.sha;
    }
    await this.ghRequest({ method: 'PUT', path: apiPath, token, body: payload });
  }

  _copyPluginTreeForZip(srcDir, dstDir) {
    const EXCLUDE = new Set(['data', '.latexnc-build', 'node_modules', '.git']);
    fs.mkdirSync(dstDir, { recursive: true });
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
      if (EXCLUDE.has(entry.name)) continue;
      if (entry.name === 'collab_defaults.json') continue;
      const s = path.join(srcDir, entry.name);
      const d = path.join(dstDir, entry.name);
      if (entry.isDirectory()) {
        this._copyPluginTreeForZip(s, d);
      } else {
        fs.copyFileSync(s, d);
      }
    }
  }

  buildPluginZip() {
    const cfg = this.getConfig();
    if (!cfg.clientId || !cfg.org) {
      throw new Error('Configurez d’abord l’organisation et le Client ID.');
    }
    const stamp = `${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
    const stageDir = path.join(os.tmpdir(), `latexnc_pkg_${stamp}`);
    const destZip = path.join(os.tmpdir(), `latexnc_plugin_${stamp}.zip`);
    this._copyPluginTreeForZip(this.pluginRoot, stageDir);
    fs.writeFileSync(
      path.join(stageDir, 'collab_defaults.json'),
      JSON.stringify({ clientId: cfg.clientId, org: cfg.org, hubRepo: cfg.hubRepo }, null, 2),
      'utf8'
    );

    return new Promise((resolve, reject) => {
      const cleanStage = () => {
        try { fs.rmSync(stageDir, { recursive: true, force: true }); } catch (_) {}
      };
      if (process.platform === 'win32') {
        const ps = "$ProgressPreference='SilentlyContinue'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory($env:LNC_PS_SRC, $env:LNC_PS_DEST)";
        const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
          windowsHide: true,
          env: { ...process.env, LNC_PS_SRC: stageDir, LNC_PS_DEST: destZip },
        });
        let errOut = '';
        child.stderr.on('data', (d) => { errOut += d.toString('utf8'); });
        child.on('close', (code) => {
          cleanStage();
          if (code === 0 && fs.existsSync(destZip)) resolve(destZip);
          else reject(new Error(errOut.trim() || 'Impossible de créer l’archive du plugin.'));
        });
      } else {
        const child = spawn('zip', ['-qr', destZip, '.'], { cwd: stageDir });
        let errOut = '';
        child.stderr.on('data', (d) => { errOut += d.toString('utf8'); });
        child.on('close', (code) => {
          cleanStage();
          if (code === 0 && fs.existsSync(destZip)) resolve(destZip);
          else reject(new Error(errOut.trim() || 'Impossible de créer l’archive du plugin.'));
        });
      }
    });
  }

  async setupHub(pluginZipPath) {
    const { token, org, hubRepo, clientId, oauthProxyUrl } = this._requireAuth();
    const createRes = await this.ghRequest({
      method: 'POST',
      path: `/orgs/${encodeURIComponent(org)}/repos`,
      token,
      body: {
        name: hubRepo,
        private: false,
        has_issues: true,
        auto_init: true,
        description: 'Espace de collaboration LaTeXNC',
      },
      okStatuses: [422],
    });
    if (createRes.status === 201) {
      await new Promise((r) => setTimeout(r, 1500));
    }

    await this._putRepoFile(org, hubRepo, token, 'index.html', buildHubIndexHtml(org, hubRepo, clientId, oauthProxyUrl), 'Mise à jour du portail LaTeXNC');
    await this._putRepoFile(org, hubRepo, token, '.github/ISSUE_TEMPLATE/demande-acces.yml', buildIssueTemplateYml(), 'Ajout formulaire demande d’accès');
    await this._putRepoFile(org, hubRepo, token, '.github/ISSUE_TEMPLATE/config.yml', buildIssueConfigYml(), 'Configuration des issues');

    // Publish self-hosted MathJax 3 SVG bundle once onto GitHub Pages (zero external CDN for Math Preview)
    try {
      const mjCandidates = [
        path.join(this.pluginRoot, 'ui', 'vendor', 'tex-svg-full.js'),
        path.join(os.homedir(), '.gemini', 'antigravity', 'scratch', 'latexnc-plugin', 'ui', 'vendor', 'tex-svg-full.js'),
      ];
      const mjPath = mjCandidates.find((p) => fs.existsSync(p));
      if (mjPath) {
        const checkMj = await this.ghRequest({
          method: 'GET',
          path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(hubRepo)}/contents/vendor/tex-svg-full.js`,
          token,
          okStatuses: [404],
        });
        if (checkMj.status === 404) {
          await this._putRepoFile(org, hubRepo, token, 'vendor/tex-svg-full.js', fs.readFileSync(mjPath, 'utf8'), 'Ajout MathJax 3 auto-hébergé (Math Preview)');
        }
      }
    } catch (_) {}

    // Publish ULB report template assets (ULBreport.cls + Pictures) once onto GitHub Pages for Web template creation
    try {
      const ulbAssets = [
        'templates/ulb/ULBreport.cls',
        'templates/ulb/Pictures/logo-polytech.jpg',
        'templates/ulb/Pictures/sceauULB.jpg',
      ];
      for (const rel of ulbAssets) {
        const candidates = [
          path.join(this.pluginRoot, ...rel.split('/')),
          path.join(os.homedir(), '.gemini', 'antigravity', 'scratch', 'latexnc-plugin', ...rel.split('/')),
        ];
        const found = candidates.find((p) => fs.existsSync(p));
        if (!found) continue;
        const apiCheck = `/repos/${encodeURIComponent(org)}/${encodeURIComponent(hubRepo)}/contents/${rel.split('/').map(encodeURIComponent).join('/')}`;
        const chk = await this.ghRequest({ method: 'GET', path: apiCheck, token, okStatuses: [404] });
        if (chk.status === 404) {
          await this._putRepoFile(org, hubRepo, token, rel, fs.readFileSync(found), `Ajout asset modèle ULB : ${rel}`);
        }
      }
    } catch (_) {}

    await this.ghRequest({
      method: 'POST',
      path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(hubRepo)}/labels`,
      token,
      body: { name: 'demande-acces', color: '138a36', description: 'Demande d’accès à un projet LaTeXNC' },
      okStatuses: [422],
    });

    await this.ghRequest({
      method: 'POST',
      path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(hubRepo)}/pages`,
      token,
      body: { build_type: 'legacy', source: { branch: 'main', path: '/' } },
      okStatuses: [409, 422],
    });

    if (pluginZipPath && fs.existsSync(pluginZipPath)) {
      const zipBuf = fs.readFileSync(pluginZipPath);
      const relRes = await this.ghRequest({
        method: 'POST',
        path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(hubRepo)}/releases`,
        token,
        body: {
          tag_name: `latexnc-${Date.now()}`,
          name: 'LaTeXNC',
          body: 'Archive du plugin LaTeXNC préconfigurée pour cet espace de collaboration.',
          make_latest: 'true',
        },
      });
      const releaseId = relRes.json && relRes.json.id;
      if (releaseId) {
        await this.ghRequest({
          method: 'POST',
          host: 'uploads.github.com',
          path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(hubRepo)}/releases/${releaseId}/assets?name=latexnc-plugin.zip`,
          token,
          rawBody: zipBuf,
          contentType: 'application/zip',
        });
      }
    }

    return {
      siteUrl: `https://${org.toLowerCase()}.github.io/${hubRepo}/`,
      requestUrl: `https://github.com/${org}/${hubRepo}/issues/new?template=demande-acces.yml`,
      downloadUrl: `https://github.com/${org}/${hubRepo}/releases/latest/download/latexnc-plugin.zip`,
    };
  }

  async deployWorker() {
    this._requireAuth();
    const candidates = [
      path.join(os.homedir(), '.gemini', 'antigravity', 'scratch', 'latexnc-plugin', 'worker'),
      path.join(this.pluginRoot, 'worker'),
    ];
    const workerDir = candidates.find((d) => fs.existsSync(path.join(d, 'wrangler.toml')) && fs.existsSync(path.join(d, 'scripts', 'sync-assets.mjs')))
      || candidates.find((d) => fs.existsSync(path.join(d, 'wrangler.toml')));
    if (!workerDir) {
      throw new Error('Dossier worker/ (wrangler.toml) introuvable. Vérifiez votre installation LaTeXNC.');
    }

    const tomlPath = path.join(workerDir, 'wrangler.toml');
    const tomlText = fs.readFileSync(tomlPath, 'utf8');
    const activeLines = tomlText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'))
      .join('\n');
    const hasKvBlock = /\[\[kv_namespaces\]\]/i.test(activeLines)
      && /binding\s*=\s*"REVOKED_SESSIONS"/i.test(activeLines)
      && /id\s*=\s*"[a-f0-9]{16,64}"/i.test(activeLines)
      && !/PASTE_|REPLACE_/i.test(activeLines);
    if (!hasKvBlock) {
      throw new Error(
        'Le namespace KV REVOKED_SESSIONS n’est pas encore configuré dans worker/wrangler.toml. '
        + 'Créez-le d’abord avec « npx.cmd wrangler kv namespace create REVOKED_SESSIONS » et collez son ID.'
      );
    }

    const stripAnsi = (s) => String(s || '').replace(/\x1B\[[0-9;]*[A-Za-z]/g, '');
    const PINNED_WRANGLER = 'wrangler@4.173.1';

    const findStandaloneNode = () => {
      const binName = process.platform === 'win32' ? 'node.exe' : 'node';
      const dirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
      if (process.platform === 'win32') {
        if (process.env.LOCALAPPDATA) dirs.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'nodejs'));
        if (process.env.ProgramFiles) dirs.push(path.join(process.env.ProgramFiles, 'nodejs'));
      }
      for (const d of dirs) {
        try {
          const candidate = path.join(d, binName);
          if (fs.existsSync(candidate)) return candidate;
        } catch (_) {}
      }
      return process.execPath;
    };

    return new Promise((resolve, reject) => {
      let cmd;
      let args;
      const cleanEnv = { ...process.env };
      delete cleanEnv.ELECTRON_RUN_AS_NODE;
      const spawnOpts = {
        cwd: workerDir,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: cleanEnv,
      };
      const nodeBin = findStandaloneNode();
      const localWranglerCli = path.join(workerDir, 'node_modules', 'wrangler', 'wrangler-dist', 'cli.js');
      if (fs.existsSync(localWranglerCli)) {
        cmd = nodeBin;
        args = ['--no-warnings', localWranglerCli, 'deploy'];
      } else if (process.platform === 'win32') {
        const siblingNpx = path.join(path.dirname(nodeBin), 'npx.cmd');
        const npxBin = fs.existsSync(siblingNpx) ? siblingNpx : 'npx.cmd';
        cmd = process.env.ComSpec || 'cmd.exe';
        args = ['/d', '/s', '/c', `"${npxBin}" -y ${PINNED_WRANGLER} deploy`];
        spawnOpts.windowsVerbatimArguments = true;
      } else {
        cmd = 'npx';
        args = ['-y', PINNED_WRANGLER, 'deploy'];
      }

      const child = spawn(cmd, args, spawnOpts);

      let combined = '';
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        try { child.kill(); } catch (_) {}
      }, 300000);

      child.stdout.on('data', (d) => { combined += d.toString('utf8'); });
      child.stderr.on('data', (d) => { combined += d.toString('utf8'); });
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(new Error(`Impossible de lancer Wrangler : ${err.message}`));
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        const cleanOut = stripAnsi(combined).trim();
        if (timedOut) {
          reject(new Error('Déploiement Cloudflare interrompu (délai dépassé : 300 s). Relancez pour reprendre les fichiers manquants.'));
          return;
        }
        if (code !== 0) {
          const authHint = /not authenticated|You must be logged in|CLOUDFLARE_API_TOKEN|Authentication error/i.test(cleanOut)
            ? ' Connectez-vous d’abord dans PowerShell avec « npx.cmd wrangler login ».'
            : '';
          const tail = cleanOut ? `\n${cleanOut.slice(-600)}` : '';
          reject(new Error(`Échec du déploiement Cloudflare (code ${code}).${authHint}${tail}`));
          return;
        }
        const repoRoot = path.resolve(workerDir, '..');
        const tryGitPush = () => new Promise((resPush) => {
          if (!fs.existsSync(path.join(repoRoot, '.git'))) {
            resPush({ gitPushed: false, gitNote: 'no-git-repo' });
            return;
          }
          const gp = spawn('git', ['push', 'origin', 'main'], {
            cwd: repoRoot,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
            env: cleanEnv,
          });
          let gpOut = '';
          const gpTimer = setTimeout(() => { try { gp.kill(); } catch (_) {} }, 45000);
          gp.stdout.on('data', (d) => { gpOut += d.toString('utf8'); });
          gp.stderr.on('data', (d) => { gpOut += d.toString('utf8'); });
          gp.on('error', (e) => { clearTimeout(gpTimer); resPush({ gitPushed: false, gitNote: e.message }); });
          gp.on('close', (gpCode) => {
            clearTimeout(gpTimer);
            resPush({ gitPushed: gpCode === 0, gitNote: stripAnsi(gpOut).trim().slice(-400) });
          });
        });

        tryGitPush().then(({ gitPushed, gitNote }) => {
          resolve({
            deployed: true,
            gitPushed,
            gitNote,
            siteUrl: this.getStatus().siteUrl,
            output: cleanOut.slice(-1500),
          });
        });
      });
    });
  }

  // --- Git Data API Sync & Versioning ---
  async fetchTree(repo, refOrSha = 'main', ownerOverride = '') {
    const { token, org } = this._requireAuth();
    const owner = ownerOverride || org;
    let commitSha = refOrSha;
    if (!/^[0-9a-f]{40}$/i.test(commitSha)) {
      const refRes = await this.ghRequest({
        method: 'GET',
        path: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodeURIComponent(commitSha)}`,
        token,
      });
      commitSha = refRes.json.object.sha;
    }
    const commitRes = await this.ghRequest({
      method: 'GET',
      path: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/commits/${commitSha}`,
      token,
    });
    const treeSha = commitRes.json.tree.sha;
    const treeRes = await this.ghRequest({
      method: 'GET',
      path: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${treeSha}?recursive=1`,
      token,
    });
    const shas = {};
    for (const item of (treeRes.json && treeRes.json.tree) || []) {
      if (item.type === 'blob') shas[toPosixRel(item.path)] = item.sha;
    }
    return { commitSha, treeSha, shas };
  }

  async downloadBlob(repo, sha, ownerOverride = '') {
    const { token, org } = this._requireAuth();
    const owner = ownerOverride || org;
    const res = await this.ghRequest({
      method: 'GET',
      path: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs/${sha}`,
      token,
    });
    return Buffer.from(String((res.json && res.json.content) || '').replace(/\s+/g, ''), 'base64');
  }

  async commitFiles(repo, { parentSha, changes, message }) {
    const { token, org } = this._requireAuth();
    const parentCommit = await this.ghRequest({
      method: 'GET',
      path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/git/commits/${parentSha}`,
      token,
    });
    const baseTree = parentCommit.json.tree.sha;

    const treeEntries = [];
    for (const ch of changes) {
      const cleanPath = toPosixRel(ch.path);
      if (ch.buffer === null) {
        treeEntries.push({ path: cleanPath, mode: '100644', type: 'blob', sha: null });
      } else {
        const blobRes = await this.ghRequest({
          method: 'POST',
          path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/git/blobs`,
          token,
          body: { content: ch.buffer.toString('base64'), encoding: 'base64' },
        });
        treeEntries.push({ path: cleanPath, mode: '100644', type: 'blob', sha: blobRes.json.sha });
      }
    }

    const newTreeRes = await this.ghRequest({
      method: 'POST',
      path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/git/trees`,
      token,
      body: { base_tree: baseTree, tree: treeEntries },
    });

    const newCommitRes = await this.ghRequest({
      method: 'POST',
      path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/git/commits`,
      token,
      body: { message: message || 'Modifications via LaTeXNC', tree: newTreeRes.json.sha, parents: [parentSha] },
    });

    const newSha = newCommitRes.json.sha;
    await this.ghRequest({
      method: 'PATCH',
      path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/git/refs/heads/main`,
      token,
      body: { sha: newSha, force: false },
    });

    return newSha;
  }

  async shareProject(localDir, projectName, filesList) {
    const { token, org } = this._requireAuth();
    const baseSlug = slugifyRepoName(projectName);
    let repoName = baseSlug;
    let created = false;
    for (let idx = 1; idx <= 20; idx++) {
      const candidate = idx === 1 ? baseSlug : `${baseSlug}-${idx}`;
      const res = await this.ghRequest({
        method: 'POST',
        path: `/orgs/${encodeURIComponent(org)}/repos`,
        token,
        body: { name: candidate, private: true, auto_init: true, description: `Projet LaTeXNC : ${projectName}` },
        okStatuses: [422],
      });
      if (res.status === 201) {
        repoName = candidate;
        created = true;
        break;
      }
    }
    if (!created) throw new Error('Impossible de trouver un nom de dépôt disponible dans l’organisation.');

    await this.ghRequest({
      method: 'PUT',
      path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(repoName)}/topics`,
      token,
      body: { names: ['latexnc'] },
    });

    // Wait briefly for auto_init main branch if needed
    let treeInfo = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        treeInfo = await this.fetchTree(repoName, 'main');
        break;
      } catch (err) {
        if (attempt === 4) throw err;
        await new Promise((r) => setTimeout(r, 900));
      }
    }

    const changes = [];
    const skippedLarge = [];
    for (const f of filesList) {
      if (f.isDir) continue;
      const full = safeResolveInProject(localDir, f.path);
      if (!fs.existsSync(full)) continue;
      const buf = fs.readFileSync(full);
      if (buf.length > MAX_BLOB_BYTES) {
        skippedLarge.push(f.path);
        continue;
      }
      changes.push({ path: f.path, buffer: buf });
    }

    let headSha = treeInfo.commitSha;
    if (changes.length > 0) {
      headSha = await this.commitFiles(repoName, {
        parentSha: treeInfo.commitSha,
        changes,
        message: 'Partage initial via LaTeXNC',
      });
    }
    // Add automatic GitHub Actions PDF compiler for zero-install web preview (non-fatal if token lacks workflow scope)
    try {
      await this._putRepoFile(org, repoName, token, '.github/workflows/compile.yml', buildCompileWorkflowYml(), 'Activation compilation PDF automatique (LaTeXNC Web)');
      const updatedRef = await this.fetchTree(repoName, 'main');
      headSha = updatedRef.commitSha;
    } catch (_) {}
    const finalTree = await this.fetchTree(repoName, headSha);
    return { repo: repoName, headSha: finalTree.commitSha, shas: finalTree.shas, skippedLarge };
  }

  async renameRepo(oldRepo, newProjectName) {
    const { token, org } = this._requireAuth();
    const cleanName = String(newProjectName || '').trim();
    if (!oldRepo || !cleanName) throw new Error('Nom de projet ou dépôt invalide.');
    const baseSlug = slugifyRepoName(cleanName);
    const description = `Projet LaTeXNC : ${cleanName}`;

    if (baseSlug.toLowerCase() === String(oldRepo).toLowerCase()) {
      const res = await this.ghRequest({
        method: 'PATCH',
        path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(oldRepo)}`,
        token,
        body: { description },
      });
      return { repo: (res.json && res.json.name) || oldRepo, description };
    }

    for (let idx = 1; idx <= 20; idx++) {
      const candidate = idx === 1 ? baseSlug : `${baseSlug}-${idx}`;
      const res = await this.ghRequest({
        method: 'PATCH',
        path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(oldRepo)}`,
        token,
        body: { name: candidate, description },
        okStatuses: [422],
      });
      if (res.status === 200) {
        return { repo: (res.json && res.json.name) || candidate, description };
      }
    }
    throw new Error('Impossible de renommer le dépôt GitHub (nom déjà utilisé).');
  }

  async cloneInto(repo, localDir, ownerOverride = '') {
    fs.mkdirSync(localDir, { recursive: true });
    // Clear existing source files while preserving .latexnc-build
    for (const entry of fs.readdirSync(localDir, { withFileTypes: true })) {
      if (entry.name === '.latexnc-build') continue;
      fs.rmSync(path.join(localDir, entry.name), { recursive: true, force: true });
    }
    const { commitSha, shas } = await this.fetchTree(repo, 'main', ownerOverride);
    for (const [rel, sha] of Object.entries(shas)) {
      const full = safeResolveInProject(localDir, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      const buf = await this.downloadBlob(repo, sha, ownerOverride);
      fs.writeFileSync(full, buf);
    }
    return { headSha: commitSha, shas };
  }

  async _getLastCommitInfo(repo) {
    const { token, org } = this._requireAuth();
    try {
      const res = await this.ghRequest({
        method: 'GET',
        path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/commits?sha=main&per_page=1`,
        token,
      });
      const c = Array.isArray(res.json) && res.json[0];
      if (!c) return null;
      return {
        sha: c.sha,
        author: (c.author && c.author.login) || (c.commit && c.commit.author && c.commit.author.name) || '',
        date: (c.commit && c.commit.author && c.commit.author.date) || '',
        message: (c.commit && c.commit.message) || '',
      };
    } catch (_) {
      return null;
    }
  }

  async sync(project, { message, listFilesFn, _retried = false } = {}) {
    const { token, org } = this._requireAuth();
    if (!project || !project.remote || !project.remote.repo) {
      throw new Error('Ce projet n’est pas un projet partagé.');
    }
    const repo = project.remote.repo;
    const baseShas = { ...(project.remote.shas || {}) };
    const canWrite = Boolean(project.remote.canWrite && !project.readOnly);

    const refRes = await this.ghRequest({
      method: 'GET',
      path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/git/ref/heads/main`,
      token,
    });
    const remoteHead = refRes.json.object.sha;

    // Collect local files
    const localList = listFilesFn(project.path, 500, project.mainFile);
    const localMap = {}; // path -> { buffer, sha }
    for (const f of localList) {
      if (f.isDir) continue;
      const full = safeResolveInProject(project.path, f.path);
      if (!fs.existsSync(full)) continue;
      const buf = fs.readFileSync(full);
      if (buf.length > MAX_BLOB_BYTES) continue;
      localMap[f.path] = { buffer: buf, sha: gitBlobSha(buf) };
    }

    const localChanged = new Set();
    for (const [p, info] of Object.entries(localMap)) {
      if (baseShas[p] !== info.sha) localChanged.add(p);
    }
    for (const p of Object.keys(baseShas)) {
      if (!localMap[p]) localChanged.add(p);
    }

    let pulled = 0;
    let pushed = 0;
    const conflicts = [];
    let remoteShas = { ...baseShas };

    if (remoteHead !== project.remote.headSha) {
      const fetched = await this.fetchTree(repo, remoteHead);
      remoteShas = fetched.shas;
      const allRemotePaths = new Set([...Object.keys(baseShas), ...Object.keys(remoteShas)]);
      for (const p of allRemotePaths) {
        const bSha = baseShas[p] || null;
        const rSha = remoteShas[p] || null;
        if (bSha === rSha) continue; // unchanged remotely

        const loc = localMap[p] || null;
        const locSha = loc ? loc.sha : null;
        if (!canWrite) {
          // Read-only: always apply remote version cleanly
          const full = safeResolveInProject(project.path, p);
          if (rSha === null) {
            if (fs.existsSync(full)) fs.rmSync(full, { force: true });
          } else {
            fs.mkdirSync(path.dirname(full), { recursive: true });
            fs.writeFileSync(full, await this.downloadBlob(repo, rSha));
          }
          pulled++;
          continue;
        }

        if (!localChanged.has(p) || locSha === rSha) {
          if (locSha !== rSha) {
            const full = safeResolveInProject(project.path, p);
            if (rSha === null) {
              if (fs.existsSync(full)) fs.rmSync(full, { force: true });
              delete localMap[p];
            } else {
              const buf = await this.downloadBlob(repo, rSha);
              fs.mkdirSync(path.dirname(full), { recursive: true });
              fs.writeFileSync(full, buf);
              localMap[p] = { buffer: buf, sha: rSha };
            }
            pulled++;
          }
          localChanged.delete(p);
        } else {
          conflicts.push({ path: p });
        }
      }
    }

    // In read-only mode, also overwrite any local discrepancy back to remote state
    if (!canWrite) {
      for (const p of Object.keys(remoteShas)) {
        if (!localMap[p] || localMap[p].sha !== remoteShas[p]) {
          const full = safeResolveInProject(project.path, p);
          fs.mkdirSync(path.dirname(full), { recursive: true });
          fs.writeFileSync(full, await this.downloadBlob(repo, remoteShas[p]));
          pulled++;
        }
      }
      for (const p of Object.keys(localMap)) {
        if (!remoteShas[p]) {
          const full = safeResolveInProject(project.path, p);
          if (fs.existsSync(full)) fs.rmSync(full, { force: true });
          pulled++;
        }
      }
      project.remote.headSha = remoteHead;
      project.remote.shas = remoteShas;
      const lastCommit = await this._getLastCommitInfo(repo);
      return { status: 'ok', pulled, pushed: 0, headSha: remoteHead, lastCommit };
    }

    if (conflicts.length > 0) {
      return { status: 'conflict', conflicts, pulled, headSha: project.remote.headSha };
    }

    let finalHead = remoteHead;
    let finalShas = remoteShas;

    if (localChanged.size > 0) {
      const changes = [];
      for (const p of localChanged) {
        if (localMap[p]) {
          changes.push({ path: p, buffer: localMap[p].buffer });
        } else if (remoteShas[p]) {
          changes.push({ path: p, buffer: null });
        }
      }
      if (changes.length > 0) {
        try {
          finalHead = await this.commitFiles(repo, {
            parentSha: remoteHead,
            changes,
            message: message || 'Modifications via LaTeXNC',
          });
          pushed = changes.length;
          const updated = await this.fetchTree(repo, finalHead);
          finalHead = updated.commitSha;
          finalShas = updated.shas;
        } catch (err) {
          if ((err.statusCode === 422 || err.statusCode === 409) && !_retried) {
            return this.sync(project, { message, listFilesFn, _retried: true });
          }
          throw err;
        }
      }
    }

    project.remote.headSha = finalHead;
    project.remote.shas = finalShas;
    const lastCommit = await this._getLastCommitInfo(repo);
    return { status: 'ok', pulled, pushed, headSha: finalHead, lastCommit };
  }

  async resolveConflict(project, relPath, choice) {
    this._requireAuth();
    if (!project || !project.remote || !project.remote.repo) {
      throw new Error('Ce projet n’est pas un projet partagé.');
    }
    const cleanRel = toPosixRel(relPath);
    const repo = project.remote.repo;
    const fetched = await this.fetchTree(repo, 'main');
    const remoteSha = fetched.shas[cleanRel] || null;
    project.remote.shas = project.remote.shas || {};

    if (choice === 'mine') {
      if (remoteSha) project.remote.shas[cleanRel] = remoteSha;
      else delete project.remote.shas[cleanRel];
      return { resolved: cleanRel, choice: 'mine' };
    }

    const full = safeResolveInProject(project.path, cleanRel);
    if (remoteSha) {
      const buf = await this.downloadBlob(repo, remoteSha);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, buf);
      project.remote.shas[cleanRel] = remoteSha;
    } else {
      if (fs.existsSync(full)) fs.rmSync(full, { force: true });
      delete project.remote.shas[cleanRel];
    }
    return { resolved: cleanRel, choice: 'theirs' };
  }

  // --- Team History ---
  async listCommits(repo) {
    const { token, org } = this._requireAuth();
    const res = await this.ghRequest({
      method: 'GET',
      path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/commits?sha=main&per_page=50`,
      token,
    });
    return (Array.isArray(res.json) ? res.json : []).map((c) => ({
      sha: c.sha,
      message: (c.commit && c.commit.message) || '',
      author: (c.author && c.author.login) || (c.commit && c.commit.author && c.commit.author.name) || 'inconnu',
      avatarUrl: (c.author && c.author.avatar_url) || '',
      date: (c.commit && c.commit.author && c.commit.author.date) || '',
    }));
  }

  async fileAtCommit(repo, sha, relPath) {
    const { token, org } = this._requireAuth();
    const clean = toPosixRel(relPath);
    const apiPath = `/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/contents/${clean.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(sha)}`;
    const res = await this.ghRequest({ method: 'GET', path: apiPath, token, okStatuses: [404] });
    if (res.status === 404 || !res.json || !res.json.content) return '';
    return Buffer.from(String(res.json.content).replace(/\s+/g, ''), 'base64').toString('utf8');
  }

  async restoreCommit(repo, sha, login) {
    const { token, org, login: authLogin } = this._requireAuth();
    const targetCommit = await this.ghRequest({
      method: 'GET',
      path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/git/commits/${sha}`,
      token,
    });
    const targetTreeSha = targetCommit.json.tree.sha;
    const commitDate = (targetCommit.json.committer && targetCommit.json.committer.date) || '';
    const dateLabel = commitDate ? new Date(commitDate).toLocaleString('fr-FR') : sha.slice(0, 7);

    const refRes = await this.ghRequest({
      method: 'GET',
      path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/git/ref/heads/main`,
      token,
    });
    const headSha = refRes.json.object.sha;

    const who = login || authLogin || 'équipe';
    const newCommit = await this.ghRequest({
      method: 'POST',
      path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/git/commits`,
      token,
      body: {
        message: `Restauration de la version du ${dateLabel} par ${who}`,
        tree: targetTreeSha,
        parents: [headSha],
      },
    });

    await this.ghRequest({
      method: 'PATCH',
      path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/git/refs/heads/main`,
      token,
      body: { sha: newCommit.json.sha, force: false },
    });

    return { restoredSha: sha, newHeadSha: newCommit.json.sha };
  }

  // --- Access Requests & Collaborators (Owner) ---
  async listRequests() {
    const { token, org, hubRepo } = this._requireAuth();
    const res = await this.ghRequest({
      method: 'GET',
      path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(hubRepo)}/issues?state=open&labels=demande-acces&per_page=100`,
      token,
      okStatuses: [404],
    });
    if (res.status === 404 || !Array.isArray(res.json)) return [];
    return res.json
      .filter((it) => !it.pull_request && it.user)
      .map((it) => {
        const rawBody = String(it.body || '');
        const cleaned = rawBody
          .replace(/### Qui êtes-vous \/ pourquoi demandez-vous l'accès \? \(optionnel\)/gi, '')
          .replace(/_No response_/gi, '')
          .trim();
        return {
          number: it.number,
          login: it.user.login,
          avatarUrl: it.user.avatar_url || '',
          message: cleaned,
          createdAt: it.created_at,
          url: it.html_url,
        };
      });
  }

  async grant(login, grants = [], issueNumber = null) {
    const { token, org, hubRepo } = this._requireAuth();
    for (const g of grants) {
      if (!g || !g.repo) continue;
      const perm = g.permission === 'push' ? 'push' : 'pull';
      await this.ghRequest({
        method: 'PUT',
        path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(g.repo)}/collaborators/${encodeURIComponent(login)}`,
        token,
        body: { permission: perm },
      });
    }
    if (issueNumber) {
      await this.ghRequest({
        method: 'POST',
        path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(hubRepo)}/issues/${issueNumber}/comments`,
        token,
        body: {
          body: `✅ Accès accordé ! Ouvrez directement le site sans installation : https://${org.toLowerCase()}.github.io/${hubRepo}/ et connectez-vous avec GitHub (votre invitation sera acceptée automatiquement).`,
        },
      });
      await this.ghRequest({
        method: 'PATCH',
        path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(hubRepo)}/issues/${issueNumber}`,
        token,
        body: { state: 'closed', state_reason: 'completed' },
      });
    }
    return { granted: grants.length, login };
  }

  async deny(issueNumber) {
    const { token, org, hubRepo } = this._requireAuth();
    await this.ghRequest({
      method: 'POST',
      path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(hubRepo)}/issues/${issueNumber}/comments`,
      token,
      body: { body: 'Demande non retenue.' },
    });
    await this.ghRequest({
      method: 'PATCH',
      path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(hubRepo)}/issues/${issueNumber}`,
      token,
      body: { state: 'closed', state_reason: 'not_planned' },
    });
    return { denied: true, issueNumber };
  }

  async listAccess(repo) {
    const { token, org } = this._requireAuth();
    const collabs = await this.ghPaginate(
      `/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/collaborators?affiliation=outside`,
      token
    );
    const invs = await this.ghPaginate(
      `/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/invitations`,
      token
    );
    const results = [];
    for (const c of collabs) {
      results.push({
        login: c.login,
        avatarUrl: c.avatar_url || '',
        permission: c.permissions && c.permissions.push ? 'push' : 'pull',
        pending: false,
        invitationId: null,
      });
    }
    for (const inv of invs) {
      if (!inv.invitee) continue;
      results.push({
        login: inv.invitee.login,
        avatarUrl: inv.invitee.avatar_url || '',
        permission: inv.permissions === 'write' || inv.permissions === 'admin' ? 'push' : 'pull',
        pending: true,
        invitationId: inv.id,
      });
    }
    return results;
  }

  async setPermission(repo, login, permission, invitationId = null) {
    const { token, org } = this._requireAuth();
    const perm = permission === 'push' ? 'push' : 'pull';
    if (invitationId) {
      await this.ghRequest({
        method: 'PATCH',
        path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/invitations/${invitationId}`,
        token,
        body: { permissions: perm === 'push' ? 'write' : 'read' },
      });
    } else {
      await this.ghRequest({
        method: 'PUT',
        path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/collaborators/${encodeURIComponent(login)}`,
        token,
        body: { permission: perm },
      });
    }
    return { updated: true, login, permission: perm };
  }

  async revoke(repo, login, invitationId = null) {
    const { token, org } = this._requireAuth();
    if (invitationId) {
      await this.ghRequest({
        method: 'DELETE',
        path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/invitations/${invitationId}`,
        token,
      });
    } else {
      await this.ghRequest({
        method: 'DELETE',
        path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/collaborators/${encodeURIComponent(login)}`,
        token,
      });
    }
    return { revoked: true, login };
  }

  async addDirect(repo, login, permission) {
    const { token, org } = this._requireAuth();
    const cleanLogin = String(login || '').trim().replace(/^@/, '');
    if (!cleanLogin) throw new Error('Login GitHub requis.');
    const perm = permission === 'push' ? 'push' : 'pull';
    await this.ghRequest({
      method: 'PUT',
      path: `/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}/collaborators/${encodeURIComponent(cleanLogin)}`,
      token,
      body: { permission: perm },
    });
    return { added: true, login: cleanLogin, permission: perm };
  }
}

module.exports = {
  CollabManager,
  gitBlobSha,
};
