# LaTeXNC — Collaborative Web LaTeX Editor

Live app: **https://latexnc-authf4e.naim-chaara.workers.dev/**

An Overleaf-style collaborative LaTeX editor running on **Cloudflare Workers Static Assets** and backed by private **GitHub** repositories, with end-to-end encrypted real-time collaboration, a WYSIWYG Visual Editor, inline Review mode, and defense-in-depth security.

---

## Key Features

- **Code, Visual & Review Modes**:
  - **Code Mode**: Overleaf Classic Light & Prism Pure-Black Dark syntax highlighting (selectable independently of global UI theme), lossless code folding, smooth optical GPU zoom, hover MathJax SVG equation preview, and smart `\cite{}` / `\ref{}` / `\` autocompletion.
  - **Visual Mode**: Rich WYSIWYG rendering of sections, custom LaTeX environments (`tcolorbox`, theorems, Beamer slides, equations), MathJax SVG formulas, and inline PNG/JPG/SVG/PDF figures with lossless round-trip editing.
  - **Review Mode**: Line-by-line comments and replacement suggestions visible inline with one-click Accept / Reject.
  - **AI Co-Author & Agent (`IA` / `Ctrl+Shift+A`)**: Docked contextual AI chat with **Agent** (edit, create, rename, and delete files/folders with **Request** confirmation or **Turbo** auto-apply) and **Ask** (read-only) modes, multi-file project awareness, drag-and-drop / `+` attachments (images, PDFs, text/code), per-project chat history, live compile-error auto-fix, and streaming diff cards. Powered per user by **GitHub Copilot** (Claude, GPT, Gemini on each user's Copilot Free/Student/Pro plan via isolated **Microsoft Copilot SDK 2.0**) and/or optional personal encrypted BYOK API keys (Google Gemini, OpenAI, Anthropic, GitHub Models).
- **Interactive PDF Preview**:
  - Self-hosted **PDF.js 6.2.108** with continuous optical GPU zoom, cross-page text selection, `Ctrl+F` in-PDF search, page jump, fullscreen mode, auto-compile on PDF download, and bidirectional SyncTeX jump (double-click any word in the PDF to jump to its `.tex` line).
  - Multi-tier fast compilation pipeline: `latex.ytotech.com` → dedicated private TeX Live Docker compiler (`compiler/server.mjs`, direct `pdflatex` with warm per-user cache) → GitHub Actions TeX Live fallback for massive projects.
- **Project Management & Collaboration**:
  - Instant stale-while-revalidate file tree loading, single-request GitHub tree sync, atomic multi-file uploads (large `.zip` imports with automatic rate-limit retry), bulk multi-project `.zip` export, **Project Tags**, shared **Archive** (owner-controlled, visible to collaborators), **Trash** with restore/permanent delete, and version history with side-by-side diffs.
  - **2-Step Private Sharing**: Invite collaborators selectively to private personal or organization GitHub repositories.
  - **Real-Time E2E Encrypted Sync**: Live cursors and document edits over MQTT (`broker.emqx.io`) encrypted with AES-256-GCM and authenticated via Worker-signed ECDSA P-256 certificates.
  - **Productivity & Mobile**: Direct clipboard image paste (`Ctrl+V`), Excel/Sheets table-to-`booktabs` converter, client-side Word (`.docx`) ↔ LaTeX conversion, authenticated DOI → BibTeX lookup (`/api/doi`), FR / EN interface, and responsive mobile/tablet layout.

---

## Security Architecture

- **Same-Origin `HttpOnly` Sessions**: `__Host-lnc_sess` (`HttpOnly; Secure; SameSite=Strict; Path=/`) encrypted with AES-256-GCM; zero tokens stored in `localStorage`.
- **Zero Third-Party Scripts in CSP**: `script-src 'self' 'wasm-unsafe-eval'`, zero inline `<script>` or `on*=` handlers, self-hosted PDF.js 6.2.108 (`enableScripting: false`) and self-hosted MathJax 3 with DOM SVG sanitization (`<script>`, `<foreignObject>`, `on*`, external `href` stripped).
- **Allowlisted GitHub Proxy (`/api/gh/*`)**: Strict path normalization, `/repositories/*` bypass block, owner-only protection on `.github/**`, deployment files, and force-push, plus non-admin write blocks on the hub repository.
- **SSRF & Compiler Sandboxing**:
  - `/api/doi` enforces strict DOI syntax and validates every HTTPS redirect hop against private/loopback/metadata IP ranges.
  - `compiler/server.mjs` runs `pdflatex -no-shell-escape -no-parse-first-line` with `openin_any=p`/`openout_any=p`, rejects client-uploaded `.bcf`/`.aux` build artifacts, and strictly validates every `biber`/`bibtex` datasource path to prevent local file disclosure and SSRF.
- **Distributed Revocation & Moderation**: Mandatory Cloudflare KV (`REVOKED_SESSIONS`, fail-closed `503`), numeric GitHub ID admin lock & bans, constant-time CSRF verification, and per-user rate limits.
- **Automated Security Test Suite**: `node tests/security.test.mjs` (**50 automated tests**).

See [SECURITY.md](SECURITY.md), [ARCHITECTURE_SECURITY.md](ARCHITECTURE_SECURITY.md), and [DEPLOY.md](DEPLOY.md) for full details.

---

## Repository Structure

```text
web/                  Frontend source (index.html, app.js)
ui/                   Design tokens (tokens.css) and self-hosted MathJax bundle
worker/               Cloudflare Worker API/Auth gateway + synced static assets (worker/public/)
compiler/             Optional self-hosted fast TeX Live Docker server (Render / HF Spaces / VPS)
ai-agent/             Optional isolated Microsoft Copilot SDK 2.0 multi-tenant Docker server (Render / VPS)
server/               Local Antigravity MCP plugin server (optional desktop companion)
tests/                Automated security & non-regression test suite (security.test.mjs)
```

---

## Self-Hosting Quick Start

```bash
# 1. Sync web assets into worker/public/
node worker/scripts/sync-assets.mjs

# 2. Configure and deploy the Cloudflare Worker
cd worker
npm install
cp wrangler.example.toml wrangler.toml
npx wrangler kv namespace create REVOKED_SESSIONS
# Paste the KV namespace ID and public vars into worker/wrangler.toml

npx wrangler secret put SESSION_SECRET        # >= 32 random chars
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
npx wrangler secret put ADMIN_GITHUB_ID       # numeric GitHub user ID
# Optional private TeX Live compiler (see compiler/README.md):
# npx wrangler secret put COMPILER_URL
# npx wrangler secret put COMPILER_API_KEY
# Optional isolated Copilot SDK 2.0 server (see ai-agent/README.md):
# npx wrangler secret put AI_AGENT_URL
# npx wrangler secret put AI_AGENT_API_KEY

npx wrangler deploy
```

Run the security suite locally anytime:

```bash
node tests/security.test.mjs
```

---

## License

[MIT](LICENSE)
