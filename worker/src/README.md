# `worker/src/` — Passerelle Cloudflare Worker modulaire

Modules ES natifs (exécutés directement par Cloudflare Workers et par Node.js pour les tests) :

- `index.js` — Point d’entrée, rate-limit global, dispatch vers `routes/`, fallback Static Assets et ré-exports publics.
- `config.js` — Constantes, modèles IA curatés, en-têtes de sécurité, CORS strict, garde SSRF (`isSafePublicHttpsUrl`), logs structurés.
- `kv.js` — Révocation distribuée (`REVOKED_SESSIONS`), cache négatif, rate limiting, tags utilisateur et cache des modèles Copilot.
- `crypto.js` — Cookies HttpOnly AES-256-GCM (session + clés BYOK), CSRF double-submit, certificats temps réel HMAC-SHA256.
- `github.js` — Client REST GitHub, résolution de session, cache de bans fail-closed, normalisation/whitelist `/api/gh/*`, chemins protégés et garde de modération.
- `routes/` :
  - `auth.js` — `/auth/config`, `/auth/exchange`, `/auth/pat`, `/auth/me`, `/auth/logout`
  - `admin.js` — `/api/admin/bans`, `/api/admin/ban`, `/api/admin/unban`, `/api/admin/revoke-user`
  - `tags.js` — `GET` / `PUT /api/user/tags`
  - `projects.js` — `/api/projects`, `/api/projects/orgs`, `/api/projects/invitations/:id`, `/api/projects/:owner/:repo`
  - `github-proxy.js` — `/api/gh/*`
  - `compile.js` — `/compile`, `/api/compile`, `/api/doi`
  - `realtime.js` — `/api/rt/ticket`, `/api/rt/verify`
  - `ai.js` — `/api/ai/status`, `/api/ai/keys`, `/api/ai/models`, `/api/ai/chat`
