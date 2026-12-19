Try LaTeXNC directly in your browser:

https://latexnc-authf4e.naim-chaara.workers.dev/

# LaTeXNC — Collaborative Web LaTeX Editor

An Overleaf-style collaborative LaTeX editor hosted on **Cloudflare Workers Static Assets** and backed by private **GitHub** repositories, with end-to-end encrypted real-time collaboration and defense-in-depth security.

## Key Features

- **3-Pane LaTeX Workspace**: Resizable file tree & document outline, syntax-highlighted LaTeX/BibTeX editor with lossless code folding, and interactive PDF.js preview.
- **Interactive PDF Preview**: Smooth 60fps zoom, selectable/copyable text layer, `Ctrl+F` in-PDF search, clickable page navigator, fullscreen mode, and bidirectional SyncTeX jump (double-click any word in the PDF to jump to its `.tex` line).
- **Real-Time E2E Encrypted Collaboration**: Live cursors and document sync over MQTT using AES-GCM encryption with Worker-signed ECDSA P-256 identity certificates.
- **2-Step Private Project Sharing**: Invite collaborators directly to selected private GitHub projects; invitees accept or decline selectively in one click.
- **Productivity Tools**:
  - Smart `\cite{}` / `\parencite{}` / `\ref{}` and LaTeX `\` command autocompletion.
  - Direct clipboard image paste (`Ctrl+V` → `Pictures/`) and Excel/Sheets table-to-`booktabs` converter.
  - 100% client-side **Word (`.docx`) ↔ LaTeX** import and export.
  - Quick **DOI → BibTeX** citation import on `.bib` files via authenticated Worker proxy (`/api/doi`).
  - Express pre-submission checker (missing citations, undefined `\ref`, missing images) and inline gutter compile error markers.
  - Split **Recompile** options (*Auto compile* and *Skip images / draft mode*), project-wide search (`Ctrl+Shift+F`), and FR / EN interface.

## Security Architecture (V5)

- **Same-origin `HttpOnly` + `Secure` + `SameSite=Strict` (`__Host-`) OAuth sessions** — zero tokens stored in `localStorage`.
- **Strict CSP** (`script-src 'self'`, zero inline scripts/handlers, zero `eval`, `frame-ancestors 'none'`).
- **Allowlisted GitHub API proxy** (`/api/gh/*`) with path normalization, `/repositories/*` bypass block, workflow/deployment file protection, and force-push protection.
- **Distributed KV session revocation** (`REVOKED_SESSIONS`), numeric GitHub ID admin lock & bans (fail-closed), CSRF origin + token validation, and SSRF-safe DOI proxy.
- **Automated security test suite**: run `node tests/security.test.mjs` (**43 tests**).

See [SECURITY.md](SECURITY.md), [ARCHITECTURE_SECURITY.md](ARCHITECTURE_SECURITY.md), and [DEPLOY.md](DEPLOY.md) for full details.

## Quick Self-Hosting

```bash
cd worker
npm install
cp wrangler.example.toml wrangler.toml
# 1. Create KV namespace: npx wrangler kv namespace create REVOKED_SESSIONS
# 2. Paste KV ID & public vars into worker/wrangler.toml
# 3. Set secrets:
#    npx wrangler secret put SESSION_SECRET
#    npx wrangler secret put GITHUB_CLIENT_ID
#    npx wrangler secret put GITHUB_CLIENT_SECRET
#    npx wrangler secret put ADMIN_GITHUB_ID
npx wrangler deploy
```

## License

[MIT](LICENSE)
