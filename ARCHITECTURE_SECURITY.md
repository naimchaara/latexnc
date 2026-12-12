# Architecture de Sécurité & Déploiement du Worker — LaTeXNC Hub

## 1. Flux de données et frontières de confiance

```
Navigateur (GitHub Pages : https://naim-latexnc.github.io/latexnc-hub/)
  ├──► Cloudflare Worker (latexnc-authf4e.naim-chaara.workers.dev)
  │      ├── POST /auth/exchange   -> Échange OAuth GitHub + Cookie HttpOnly/Secure/SameSite=None (AES-256-GCM)
  │      ├── POST /auth/logout     -> Révocation cookie session
  │      ├── DELETE /api/projects/:owner/:repo
  │      │     1. Vérifie session / identité réelle via GitHub GET /user
  │      │     2. Vérifie Origin + CSRF double-submit (X-LaTeXNC-CSRF)
  │      │     3. Vérifie ban list côté serveur (cache 60s)
  │      │     4. Vérifie propriété réelle repo.owner.login === caller.login
  │      │     5. Journalise en JSON structuré (auditLog) et exécute DELETE
  │      ├── /api/gh/*             -> Proxy GitHub API (bloque DELETE /repos/:owner/:repo + applique bans)
  │      └── POST /compile         -> Proxy CORS rapide vers texlive.net (mobile + PC)
  │
  ├──► GitHub REST API (dépôts privés personnels & partagés)
  ├──► Broker MQTT WSS (broker.emqx.io:8084) — payloads AES-256-GCM + AAD + anti-rejeu
  └──► Compilateur rapide HTTPS (latex.ytotech.com / texlive.net) -> rendu PDF.js <canvas>
```

## 2. Déploiement du Cloudflare Worker durci

Les fichiers sources prêts à déployer se trouvent dans `worker/` :
- `worker/src/index.js`
- `worker/wrangler.toml`

### Étapes de déploiement manuel (une seule fois)

```bash
cd worker
npx wrangler login
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
# Générer un secret aléatoire d'au moins 32 octets (ex: openssl rand -hex 32)
npx wrangler secret put SESSION_SECRET
npx wrangler deploy
```

> **Important :** Ne jamais committer `GITHUB_CLIENT_SECRET` ni `SESSION_SECRET` dans Git.

## 3. Exécution de la suite de tests de sécurité

```bash
node tests/security.test.mjs
```

Vérifie automatiquement :
- Propriété & suppression serveur (propriétaire autorisé, collaborateur refusé 403, tiers refusé 403, non-authentifié 401, origine falsifiée 403, banni 403, contournement `/api/gh/` bloqué 403, édition de fichier collaborateur autorisée 200).
- Chiffrement AES-256-GCM + AAD + rejet de clé invalide / AAD altéré.
- Neutralisation XSS (`safeHexColor`).
- Validation ZIP (path traversal, lecteurs Windows, `.github/workflows/`, `.latexnc-rt-key.json`).
- Verrouillage SHA GitHub Actions, CSP, `no-referrer` et non-régression de toute l'interface.

## 4. Architecture v3 & Risques résiduels documentés honnêtement

1. **Sessions HttpOnly exclusives (OAuth & PAT)** : les deux parcours (`/auth/exchange` et `/auth/pat`) scellent le token GitHub dans le cookie chiffré `__Host-lnc_sess; HttpOnly; Secure; SameSite=None` et échouent en mode fail-closed (`500`) si `SESSION_SECRET` (< 32 car.) est absent. Aucun token n'est écrit dans `localStorage`.
2. **Authentification cryptographique temps réel (ECDSA P-256 + certificat Worker)** : chaque participant génère une paire ECDSA P-256 éphémère et obtient un certificat signé par le Worker (`POST /api/rt/ticket`) liant son identité GitHub, son rôle réel (`read` / `write`) et sa clé publique. Les destinataires vérifient le certificat (`POST /api/rt/verify`) et la signature ECDSA de chaque message : un lecteur seul ne peut ni forger un certificat d'éditeur ni signer sous le certificat d'un éditeur. L'état anti-rejeu (`seenNonces`, `lastSeqByClient`) est persisté dans `sessionStorage` par salon.
3. **Vérification de bannissement en 3 états (fail-closed à froid)** : en démarrage à froid (cache vide) si GitHub est injoignable, les non-administrateurs reçoivent `503 BAN_CHECK_UNAVAILABLE` (fail-closed). L'administrateur numérique (`ADMIN_GITHUB_ID`) reste exempté.
4. **Propriété actuelle vs créateur initial** : `DELETE /api/projects/:owner/:repo` vérifie que l'appelant est le **propriétaire GitHub actuel** du dépôt (`repo.owner.login === authUser.login`), ce qui correspond au titulaire légitime du dépôt (y compris après transfert officiel sur GitHub).
5. **Risques résiduels** :
   - **Migration GitHub App** : une GitHub App permettrait des permissions par dépôt plutôt que le scope OAuth `repo` global (étape ultérieure optionnelle).
   - **Compilation externe (`latex.ytotech.com` / `texlive.net`)** : pour une confidentialité absolue sur des documents sensibles, privilégier GitHub Actions ou un serveur TeX Live auto-hébergé.
   - **Révocation temps réel** : lorsqu'un collaborateur est retiré, `.latexnc-rt-key.json` doit être régénéré pour qu'il ne puisse plus déchiffrer les futurs messages MQTT.
   - **Stockage des bannissements** : stocké dans les issues du dépôt hub ; une migration vers Cloudflare KV éliminerait toute dépendance au rate-limit GitHub.
