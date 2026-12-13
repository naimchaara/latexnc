# Guide de déploiement — LaTeXNC V5 (Phase 1 : Migration Same-Origin)

Ce guide contient toutes les étapes manuelles à exécuter par le mainteneur pour déployer la **Phase 1 (Same-Origin sur Cloudflare Workers Static Assets)**. L'agent ne déploie rien en production et ne génère aucun secret.

---

## 1. Documentation officielle Cloudflare vérifiée (étape 1.1)

Configuration vérifiée directement sur la documentation officielle Cloudflare :
- **Workers Static Assets (configuration `[assets]`)** : `https://developers.cloudflare.com/workers/static-assets/`
- **Routage `run_worker_first` (tableaux de motifs)** : `https://developers.cloudflare.com/workers/static-assets/routing/worker-script/` — requiert **Wrangler `>= 4.20.0`** (jusqu'à 100 motifs avec `*` et `!`).
- **En-têtes statiques (`public/_headers`)** : `https://developers.cloudflare.com/workers/static-assets/headers/` — les règles `_headers` s'appliquent aux fichiers statiques servis directement par Cloudflare (les routes `/api/*`, `/auth/*`, `/compile` invoquant le Worker appliquent leurs en-têtes de sécurité directement dans `worker/src/index.js`).
- **Limites du plan gratuit (Workers Free)** :
  - Requêtes et bande passante des fichiers statiques : **gratuites et illimitées** (0 invocation Worker lorsque le fichier statique est servi directement).
  - Jusqu'à **20 000 fichiers**, **25 MiB max par fichier**.
  - Invocations Worker (`/api/*`, `/auth/*`, `/compile`) : **100 000 requêtes/jour**, **10 ms CPU/invocation**.

---

## 2. Prérequis, secrets Cloudflare & KV obligatoire (Phase 2)

1. Vérifier la version de Wrangler (doit être **`>= 4.20.0`**) :
   ```bash
   npx wrangler --version
   ```
   Si inférieure à `4.20.0` :
   ```bash
   npm install -D wrangler@latest
   ```

2. **Créer et attacher le namespace KV `REVOKED_SESSIONS` (OBLIGATOIRE en Phase 2)** :
   Sans ce binding, toutes les routes authentifiées répondent volontairement **`503 SERVER_MISCONFIGURED`** (aucun repli silencieux par isolat).
   ```bash
   cd worker
   npx wrangler kv namespace create REVOKED_SESSIONS
   ```
   Décommenter ensuite dans `worker/wrangler.toml` et coller l'ID retourné :
   ```toml
   [[kv_namespaces]]
   binding = "REVOKED_SESSIONS"
   id = "<COLLER_L_ID_RETOURNE_PAR_WRANGLER>"
   ```

3. **Distinction stricte Variables (`[vars]`) vs Secrets (`wrangler secret put`)** :
   - **Variables publiques (`worker/wrangler.toml` `[vars]`)** : `ALLOWED_ORIGINS`, `HUB_ORG`, `HUB_REPO`, et optionnellement `ALLOWED_GITHUB_IDS` (liste d'IDs numériques GitHub séparés par des virgules pour restreindre l'accès à un groupe privé ; si absente, connexion GitHub ouverte).
   - **Secrets obligatoires (JAMAIS dans Git, `wrangler.toml`, archives ou logs)** :
     ```bash
     cd worker
     npx wrangler secret put SESSION_SECRET        # >= 32 caractères aléatoires (ex: openssl rand -hex 32)
     npx wrangler secret put GITHUB_CLIENT_ID      # Client ID de l'OAuth App GitHub
     npx wrangler secret put GITHUB_CLIENT_SECRET  # Client Secret de l'OAuth App GitHub
     npx wrangler secret put ADMIN_GITHUB_ID       # ID numérique GitHub (ex: https://api.github.com/users/<login>)
     ```
   Vérifier la présence des 4 secrets :
   ```bash
   npx wrangler secret list
   ```

4. **PDF.js auto-hébergé (`pdfjs-dist@6.2.108`, chemin versionné)** :
   - Fichiers présents dans `worker/public/vendor/pdfjs-6.2.108/` (`build/pdf.mjs`, `build/pdf.worker.mjs`, `wasm/`, `cmaps/`, `standard_fonts/`, `LICENSE`), servis avec `Cache-Control: public, max-age=31536000, immutable` grâce au chemin versionné.
   - Empreintes SHA-384 réelles calculées sur disque (`openssl dgst -sha384 -binary <fichier> | openssl base64 -A`) :
     - `build/pdf.mjs` (`853 537` octets) : `sha384-ZBNQD/ZuHE95jQ9E1MY43iSjj5XjXC1IbhFeSvpE1lRdZhfz2NpO96QHyZ44LQL2`
     - `build/pdf.worker.mjs` (`2 222 991` octets) : `sha384-V9kqOvnyXqXtJnsx/KWwiP7o5dsk2/AokGBg/aL+7ikVK7I6qk08aRlyIky5kaQT`
   - Pour pousser tes commits locaux sur ton dépôt GitHub (`main`) depuis ton PC :
     ```bash
     git push origin main
     ```

---

## 3. Mettre à jour l'OAuth App GitHub (OBLIGATOIRE avant test de connexion)

Dans **GitHub → Settings → Developer settings → OAuth Apps → votre app LaTeXNC** :
- **Homepage URL** :
  ```
  https://latexnc-authf4e.naim-chaara.workers.dev/
  ```
- **Authorization callback URL** :
  ```
  https://latexnc-authf4e.naim-chaara.workers.dev/
  ```
Enregistrez (`Update application`).

---

## 4. Déployer le Worker + Static Assets (sync automatique)

`worker/wrangler.toml` déclare `[build] command = "node scripts/sync-assets.mjs"` : avant chaque déploiement, `web/index.html`, `web/app.js` et `ui/tokens.css` (source unique de vérité) sont automatiquement recopiés dans `worker/public/` sans duplication manuelle.

```bash
cd worker
npx wrangler deploy
```

### (Optionnel) Mettre à jour `pdfjs-dist` vers la dernière `6.x` (ex. `6.5.438`) et vérifier l'intégrité SHA-512 du tarball npm
```powershell
$npm = Join-Path (Split-Path (Get-Command node).Source) 'npm.cmd'
& $npm view pdfjs-dist version
& $npm view pdfjs-dist@6.5.438 dist.integrity
# Vérifier le tarball téléchargé :
& $npm pack pdfjs-dist@6.5.438
# Comparer avec : openssl dgst -sha512 -binary pdfjs-dist-6.5.438.tgz | openssl base64 -A
```
Lors d'une montée de version, placez les fichiers dans un nouveau dossier versionné `worker/public/vendor/pdfjs-<version>/` et mettez à jour le chemin dans `web/app.js`, `worker/public/_headers` et `tests/security.test.mjs` afin d'invalider automatiquement le cache `immutable` (1 an) côté navigateur.

---

## 4b. Limites du Worker (mode PAT) & protections à configurer côté GitHub

**Limite honnête** : un collaborateur qui détient un PAT GitHub direct ou des identifiants Git locaux peut pousser directement sur `github.com` sans passer par le Worker. Le Worker protège strictement tous les flux passant par LaTeXNC (`.github/**`, fichiers de déploiement via `contents` et `git/trees`, `force: true` sur `git/refs/heads/*`, suppression de dépôt).

**À configurer directement sur GitHub** :
1. **2FA obligatoire** sur ton compte propriétaire GitHub.
2. **Zéro collaborateur en écriture** sur le dépôt public `naim-latexnc/latexnc-hub` (uniquement le propriétaire).
3. **Fichier `.github/CODEOWNERS`** dans les projets sensibles (`/.github/ @<ton-login>`).
4. **Protection de branche / Rulesets** :
   - Sur le dépôt **public** `naim-latexnc/latexnc-hub` : disponible gratuitement (bloquer les force-push et exiger une PR).
   - Sur les dépôts **privés** : **non disponible sur GitHub Free** (nécessite GitHub Pro, Team ou Enterprise). Sans plan payant, n'accorde les droits d'écriture sur un dépôt privé qu'aux collaborateurs de confiance.

---

## 5. Mettre à jour la page de redirection GitHub Pages (`naim-latexnc.github.io/latexnc-hub/`)

Publier le fichier léger `web/redirect.html` en tant que `index.html` dans le dépôt `naim-latexnc/latexnc-hub` (soit via le bouton de publication du plugin Antigravity qui utilise désormais `server/collab.cjs` → `web/redirect.html`, soit manuellement via Git).

**Ce que cela change sur la sécurité :**
- Le dépôt public `naim-latexnc/latexnc-hub` ne contient plus le code de l'application web, uniquement une redirection légère (< 1,2 Ko).
- Écrire dans le dépôt `latexnc-hub` (ou compromettre GitHub Pages) ne permet **plus** de modifier l'application LaTeXNC servie aux utilisateurs.

---

## 6. Optionnel : renommer le Worker plus tard

Le nom du Worker est volontairement conservé (`latexnc-authf4e`) pour préserver vos secrets et votre URL existante.
Si vous souhaitez un nom plus propre (ex. `latexnc`) ultérieurement :
1. Changez `name = "latexnc"` dans `worker/wrangler.toml` et `ALLOWED_ORIGINS = "https://latexnc.<sous-domaine>.workers.dev"`.
2. Recréez les 4 secrets (`wrangler secret put ...`) sur le nouveau Worker (les secrets ne se transfèrent pas automatiquement).
3. Mettez à jour **Authorization callback URL** sur GitHub et l'URL cible dans `web/redirect.html`.

---

## 7. Plan de retour arrière (Rollback)

En cas d'anomalie après déploiement :
1. Revenir à la version précédente du Worker en une commande :
   ```bash
   cd worker
   npx wrangler deployments list
   npx wrangler rollback
   ```
2. Si nécessaire, remettre `Authorization callback URL` sur `https://naim-latexnc.github.io/latexnc-hub/` dans GitHub OAuth Apps et restaurer l'ancien `index.html` sur `naim-latexnc/latexnc-hub`.

---

## 8. Checklist de vérification manuelle (Tests réels navigateur)

À exécuter après déploiement sur `https://latexnc-authf4e.naim-chaara.workers.dev/` :

- [ ] **Chrome (normal)** : connexion GitHub 1 clic → rechargement `F5` → session conservée (`GET /auth/me` renvoie `authenticated: true`), aucun `UNAUTHENTICATED`.
- [ ] **Chrome (Navigation privée / Incognito)** : connexion → `F5` → session conservée.
- [ ] **Firefox (Protection renforcée contre le pistage : Stricte)** : connexion → `F5` → session conservée.
- [ ] **Safari (macOS / iPhone iOS)** : connexion → `F5` → session conservée (plus de blocage ITP car le cookie `__Host-lnc_sess` est désormais *first-party* same-origin).
- [ ] **Brave (Boucliers activés)** : connexion → `F5` → session conservée.
- [ ] **Vérification des en-têtes HTTP (`DevTools → Network → /`)** : présence de `Content-Security-Policy` (avec `frame-ancestors 'none'`), `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Cache-Control: public, max-age=0, must-revalidate`.
- [ ] **Vérification du cookie (`DevTools → Application → Cookies`)** : `__Host-lnc_sess` présent avec `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/`, sans attribut `Domain`.
- [ ] **Vérification de la redirection** : ouvrir `https://naim-latexnc.github.io/latexnc-hub/` → redirige immédiatement vers `https://latexnc-authf4e.naim-chaara.workers.dev/`.
- [ ] **Déconnexion** : cliquer sur `Déconnexion` → `F5` → retour à l'écran de connexion (cookie effacé et `sid` révoqué).
