# Politique de sécurité — LaTeXNC Hub

## 1. Signalement d'une vulnérabilité

Si vous découvrez une faille de sécurité dans LaTeXNC Hub :
- **Ne publiez pas d'issue publique** contenant un exploit ou un token.
- Contactez directement le mainteneur via un rapport privé de sécurité GitHub (*Security Advisories*) sur `naim-latexnc/latexnc-hub`.
- Décrivez les étapes de reproduction, le fichier concerné et l'impact estimé.

---

## 1b. Architecture Same-Origin (V5 Phase 1)

- L'application web (`worker/public/`) et les routes API/Auth (`/api/*`, `/auth/*`, `/compile`) sont servis depuis la **même origine** (`https://latexnc-authf4e.naim-chaara.workers.dev`) via Cloudflare Workers Static Assets (`run_worker_first = ["/api/*", "/auth/*", "/compile"]`).
- Le cookie de session utilise `__Host-lnc_sess` avec `HttpOnly; Secure; SameSite=Strict; Path=/` (sans attribut `Domain`), éliminant tout cookie tiers et les blocages ITP/ETP sur Safari, Firefox Strict, Brave, Incognito et mobile.
- Les en-têtes HTTP de sécurité (`Content-Security-Policy` incluant `frame-ancestors 'none'`, `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`) sont appliqués à la fois sur les assets statiques via `worker/public/_headers` et sur toutes les réponses Worker.
- `https://naim-latexnc.github.io/latexnc-hub/` ne sert plus l'application mais une page de redirection légère (`web/redirect.html`) : une modification du dépôt public `latexnc-hub` ne peut plus altérer l'application exécutée par les utilisateurs.
- Voir `DEPLOY.md` pour la procédure complète de déploiement et la checklist de tests réels navigateur.

---

## 1c. Durcissement Worker & Données (V5 Phase 2)

### PDF.js auto-hébergé (`pdfjs-dist@6.2.108`)
- **CVE examinées** :
  - `CVE-2026-16633` / `GHSA-hq66-cqwq-w95j` (exécution JS arbitraire via PDF malveillant si `enableScripting: true`, affecte `5.6.83` à `6.2.107`) : **corrigée en `6.2.108`**.
  - `CVE-2024-4367` (ancienne 3.x) : **corrigée depuis `4.2.67`**.
- Bibliothèque (`build/pdf.mjs`), worker (`build/pdf.worker.mjs`), décodeurs `wasm/`, `cmaps/` et `standard_fonts/` servis en same-origin depuis le chemin versionné `/vendor/pdfjs-6.2.108/` (`Cache-Control: public, max-age=31536000, immutable`). `https://cdn.jsdelivr.net` est totalement retiré de `script-src` et `worker-src` (`'wasm-unsafe-eval'` ajouté à `script-src` pour les décodeurs WASM, sans autoriser `eval()` JS).
- `getDocument()` est configuré avec **`enableScripting: false`** (et sans `isEvalSupported`, supprimée en 6.x).

### Révocation distribuée (`REVOKED_SESSIONS` KV obligatoire) & fenêtre résiduelle honnête
- Le binding KV `REVOKED_SESSIONS` est **obligatoire** : en son absence, les routes authentifiées renvoient `503 SERVER_MISCONFIGURED` ; en cas d'erreur KV, le Worker échoue fermé (`503 REVOCATION_STORE_UNAVAILABLE`).
- Deux clés KV : `rev:<sid>` (déconnexion) et `urev:<githubId>` (marqueur d'horodatage par ID numérique invalidant toutes les sessions émises avant ce marqueur lors d'un bannissement ou d'une révocation).
- **Quotas KV Plan Gratuit** (vérifiés sur `developers.cloudflare.com/kv/platform/limits`) : `100 000` lectures/jour, `1 000` écritures/jour, `1` écriture/s par clé, `cacheTtl >= 30 s`. Les lectures utilisent `cacheTtl: 30` + un cache négatif local de 30 s ; les écritures n'ont lieu qu'au logout/ban/révocation.
- **Cohérence éventuelle & fenêtre résiduelle (pas de révocation « instantanée »)** :
  - Propagation KV (`cacheTtl: 30 s` + cohérence éventuelle mondiale Cloudflare) : jusqu'à **~60 s** pour les appels API/Auth.
  - Collaboration temps réel MQTT : jusqu'à **~60 s (KV) + 45 s (cache client `/api/rt/verify`)**, et au maximum la durée de vie du certificat (**7 min**) si aucun pair ne renouvelle sa vérification entre-temps.
- **Évaluation Durable Objects (Plan Gratuit)** : Cloudflare autorise les Durable Objects à stockage SQLite sur le plan gratuit (`100 000` req/jour, `13 000` GB-s/jour, `5 Go`), ce qui offrirait une cohérence forte sans fenêtre de propagation KV, mais au prix d'une latence aller-retour mono-région sur chaque requête authentifiée et d'une complexité de migration supérieure. KV + `cacheTtl: 30` + fenêtres documentées reste le meilleur compromis performance/simplicité en plan gratuit.

### Bannissements par ID numérique GitHub (`POST /api/admin/ban`)
- Résolution `login -> ID numérique` effectuée **côté Worker** (le client ne peut pas falsifier l'ID). Format d'issue structuré JSON (`v: 2`, `githubId`, `loginAtBan`, `bannedAt`, `bannedById`, `reason`).
- Immunisé contre le renommage de compte GitHub ; un autre compte reprenant un ancien login n'est pas faussement banni par une règle v2.
- **Migration** : les anciennes issues login-seul restent appliquées sans jamais être liées automatiquement à un ID numérique actuel, et sont signalées dans `GET /api/admin/bans` (`ambiguousLegacy`) pour revue manuelle.

---

## 1d. CSP stricte, Protection `.github/**` & Audit Dépendances (V5 Phase 3)

### Politique CSP HTTP (`worker/public/_headers`) — zéro `unsafe-inline` dans `script-src`, zéro script tiers, zéro `https:` global
- Tout le JavaScript client est extrait dans `web/app.js` (`<script src="/app.js" defer></script>`), avec **zéro `<script>` inline** et **zéro gestionnaire `on*=`** dans `web/index.html`.
- `pdfjs-dist@6.2.108` est chargé paresseusement via `import('/vendor/pdfjs-6.2.108/build/pdf.mjs')` uniquement à l'ouverture du premier PDF (0 octet téléchargé au démarrage).
- Justification de chaque origine autorisée :
  - `default-src 'self'` : refus par défaut de toute origine tierce.
  - `script-src 'self' 'wasm-unsafe-eval'` : **aucun domaine de script externe** ; `'wasm-unsafe-eval'` est requis uniquement pour les décodeurs WASM PDF.js (`openjpeg.wasm`, `jbig2.wasm`, `qcms_bg.wasm`) sans autoriser `eval()` JS.
  - `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com` : `'unsafe-inline'` conservé uniquement pour `style-src` (positionnement dynamique des séparateurs, zoom, curseurs distants et SVG MathJax — aucun risque d'exécution de script).
  - `img-src 'self' data: blob: https://avatars.githubusercontent.com https://github.com` : avatars GitHub + aperçus d'images locales (`data:`/`blob:`), zéro `https:` global.
  - `connect-src 'self' https://latex.ytotech.com https://texlive.net wss://broker.emqx.io:8084` : `api.github.com` retiré (tout passe en same-origin via `/api/gh/*` et `/api/projects*`).
  - `worker-src 'self' blob:`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self' https://texlive.net`, `frame-ancestors 'none'`.

### Durcissement Red-Team (V5.1)
- **Compilateur privé (`compiler/server.mjs`)** : ajout de `-no-parse-first-line` à `pdflatex`, rejet des artefacts compilés soumis par le client (`.bcf`, `.aux`, `.log`, etc.) et validation stricte de tous les `<bcf:datasource>` (`biber`) et `\bibdata`/`\bibstyle` (`bibtex`) pour bloquer toute lecture de fichiers locaux (`/proc/1/environ`, `/etc/passwd`) ou SSRF réseau.
- **Proxy DOI anti-SSRF (`GET /api/doi`)** : suivi manuel des redirections (max 5 sauts, timeout 8 s) avec blocage strict des schémas non-HTTPS, identifiants intégrés, `localhost`, `.local`/`.internal` et adresses IP littérales privées/loopback/métadonnées.
- **Assainissement SVG MathJax (`sanitizeMathSvg`)** : suppression systématique de `<script>`, `<foreignObject>`, `<iframe>`, de tout attribut `on*` et de tout `href`/`xlink:href` externe (ex. `\href{javascript:...}`) dans les aperçus mathématiques et le mode Visuel.
- **Durcissement Worker** : comparaison CSRF en temps constant (`timingSafeStrEq`), parsing de cookies tolérant aux séquences `%` malformées, vérification du bannissement de l'appelant sur `POST /api/rt/verify`, plafonds de taille de corps (`/api/compile` 50 Mo, `/api/gh/*` 25 Mo), blocage des mutations non-admin sur le dépôt hub, et masquage des messages d'erreur internes en `500`.

### Durcissement Red-Team (V5.3)
- **Intégrité Git Data (`worker/src/index.js`)** : `verifyProtectedMapTransition()` vérifie sur `POST /git/trees` (avec ou sans `base_tree`) et `PATCH /git/refs/heads/:branch` qu'aucun non-propriétaire ne puisse omettre, écraser, injecter via sous-arbre/symlink (`040000`/`120000`/`160000`) ou faire reculer `.github/**`, `.latexnc-rt-key.json` ou les fichiers de déploiement.
- **Anti-réflexion Same-Origin & SSRF (`worker/src/index.js`)** : allowlist stricte `Content-Type` + `Content-Security-Policy: default-src 'none'; sandbox` et `Cache-Control: no-store` sur `/compile`, `/api/compile` et `/api/gh/*` ; `isSafePublicHttpsUrl()` sur `COMPILER_URL` ; limites de taille et timeouts `AbortController` ; canonisation de `repo` depuis `full_name` dans `/api/rt/ticket` ; vérification serveur de `iat` sur `__Host-lnc_ai` et durée absolue de session (30 j).
- **Backends & MCP local** : `biber --noconf`, blocage de `biber.conf`/`texmf.cnf`/`.latexmkrc`/`pdflatex.ini`/`.bbl` et PDF cible dans `compiler/server.mjs` ; plafond par utilisateur (`MAX_PER_USER = 2`), annulation réelle des sessions à la fermeture/timeout et validation stricte des images dans `ai-agent/server.mjs` ; zéro interpolation PowerShell (`$env:LNC_PS_*`), suppression de `cmd.exe /c start`, et `-no-shell-escape`/`-no-parse-first-line` dans le serveur MCP local (`server/`).
- **Client Web (`web/app.js`)** : `enableScripting: false` sur 100 % des appels `pdfjsLib.getDocument`, `safeHexColor()` sur tous les tags, protection des descendants dans `applyAiFsAction()`, et plafonnement/assainissement des snapshots de révision temps réel.

### Durcissement Red-Team (V5.4)
- **Intégrité Git Data & Workflows (`worker/src/github.js`, `worker/src/routes/github-proxy.js`)** : couverture étendue de `isProtectedRepoPath()` (et de son miroir client `isProtectedAiPath()`) à tous les modules (`worker/src/**`, `web/scripts/**`, `compiler/`, `ai-agent/`, `package.json`, `Dockerfile`) avec normalisation des doubles slashs (`//`) ; blocage des collisions de casse et doublons de chemins dans `POST /git/trees` (`403 FORBIDDEN_PROTECTED_PATH` / `400 DUPLICATE_TREE_PATH`), vérification exacte de la casse dans `verifyProtectedMapTransition()`, et restriction de `POST /actions/workflows/*/dispatches` aux seuls workflows `compile.yml` sans `inputs` arbitraires pour les non-propriétaires.
- **Compilateur privé (`compiler/server.mjs`)** : blocage des déclarations XML `<!DOCTYPE`/`<!ENTITY>`, des entités de caractères dans `<bcf:datasource>`, des types non-`file`, des options `input_directory`/`output_directory`/`glob` dans `.bcf`, ajout de `.biber.conf`/`texmfcnf.lua`/`luatex.ini`/`xetex.ini` à la liste d'exclusion d'upload, et masquage des chemins temporaires serveur dans les logs retournés.
- **Passerelle IA & Agent Copilot (`worker/src/routes/ai.js`, `ai-agent/server.mjs`)** : neutralisation des balises de fermeture de contexte (`</project_file>`, `</selection>`, `</compile_log>`, etc.) et échappement strict des attributs contre l'évasion par injection de prompt indirecte ; validation des octets magiques PNG/JPEG/GIF/WebP avant transfert ou écriture disque ; en-tête `Content-Security-Policy: default-src 'none'; sandbox` sur tous les flux SSE `/api/ai/chat` ; masquage automatique des tokens et chemins temporaires dans les messages d'erreur ; gestion explicite de `res.on('error')`.
- **Client Web & MCP local (`web/src/`, `server/`)** : liste blanche stricte d'éléments SVG MathJax (`ALLOWED_MATH_SVG_TAGS`) + blocage `style="url(...)"` dans `sanitizeMathSvg()` ; validation stricte `safeAvatarUrl()` (`https://avatars.githubusercontent.com/...` uniquement) pour tous les avatars affichés (dont les issues `[PROFILE]`) ; suppression des dernières interpolations PowerShell dans `server/collab.cjs` (`$env:LNC_PS_*`) et lecture par blocs plafonnée à 150 Mo réels lors de l'extraction ZIP POSIX dans `server/mcp_server.cjs`.

### Protection `.github/**`, fichiers de déploiement & force-push (`worker/src/github.js`)
- Seul le **propriétaire vérifié du dépôt** (`repo.owner.login === auth.user.login`) peut écrire ou supprimer `.github/**`, `wrangler.toml/json/jsonc`, `_headers`, `_redirects`, `deploy.sh` via `PUT/DELETE contents`, via `POST git/trees` (inspection complète de `body.tree[].path`), ou via import ZIP (`sanitizeArchivePath`).
- **Exception création seule pour `.latexnc-rt-key.json`** : un collaborateur disposant d'un rôle en écriture (`push`/`admin`) peut **créer** `.latexnc-rt-key.json` à l'ouverture d'un projet encore dépourvu de clé (`PUT contents` sans champ `"sha"`, ou `POST git/trees` uniquement lorsque GitHub confirme `404` sur le fichier) ; la modification (avec `"sha"` ou écrasement) et la suppression (`DELETE` ou `sha: null`) restent strictement réservées au propriétaire, et les lecteurs (`read`) sont toujours bloqués (`403`).
- `PATCH /api/gh/repos/:owner/:repo/git/refs/heads/*` avec `force: true` est **refusé (`403 FORBIDDEN_FORCE_PUSH`)** pour tout non-propriétaire ; les pushes fast-forward normaux restent autorisés.
- **Justification `contents: write` dans `compile.yml`** : le workflow déclare `permissions: contents: read` au niveau global et `contents: write` uniquement sur le job `build` car la dernière étape publie `preview.pdf` et `preview.synctex.gz` sur la branche orpheline `pdf-preview` (`git push -f origin pdf-preview`). Toutes les actions sont épinglées par SHA 40 caractères et aucun déclencheur `pull_request_target` n'est utilisé.

### Audit des dépendances
- **Worker Cloudflare** : zéro dépendance npm runtime (Web Crypto API et Fetch natifs).
- **PDF.js** : `pdfjs-dist@6.2.108` auto-hébergé en same-origin (`enableScripting: false`), zéro dépendance `cdn.jsdelivr.net`.
- **MathJax 3** : bundle auto-hébergé en same-origin (`/vendor/tex-svg-full.js`) avec assainissement SVG DOM.
- **Scripts tiers** : **aucun** (Google Translate entièrement retiré).

---

## 2. Modèle de propriété & permissions GitHub

LaTeXNC distingue strictement **deux niveaux de droits** :

| Action | Propriétaire du dépôt | Collaborateur (Écriture) | Collaborateur (Lecture) |
|---|---|---|---|
| Consulter les fichiers & PDF | ✅ | ✅ | ✅ |
| Modifier / créer / supprimer un fichier ou dossier | ✅ | ✅ | ❌ |
| Compiler le PDF & SyncTeX | ✅ | ✅ | ✅ (aperçu) |
| Collaborer en temps réel | ✅ | ✅ | ✅ (lecture) |
| Inviter / retirer des collaborateurs | ✅ | ❌ | ❌ |
| **Supprimer définitivement le dépôt GitHub** | ✅ | ❌ **Refusé serveur (403)** | ❌ **Refusé serveur (403)** |

### Contrôle serveur de la suppression (`DELETE /api/projects/:owner/:repo`)
- Le Cloudflare Worker (`worker/src/index.js`) authentifie l'appelant directement auprès de `GET https://api.github.com/user`, vérifie la liste des comptes bannis côté serveur, récupère les métadonnées officielles du dépôt auprès de GitHub et **refuse systématiquement (`403 FORBIDDEN_NOT_OWNER`)** si `repo.owner.login !== authUser.login`.
- Tout contournement via `DELETE /api/gh/repos/:owner/:repo` est bloqué côté serveur (`403 USE_PROJECT_DELETE_ENDPOINT`).
- Chaque tentative de suppression (acceptée ou refusée) est enregistrée dans un journal d'audit JSON structuré.
- La connexion OAuth par défaut ne demande plus `delete_repo` (scopes par défaut : `repo read:org workflow`).

---

## 3. Garanties réelles du chiffrement temps réel

- **Clé aléatoire par projet** : un secret cryptographique de 256 bits (`crypto.getRandomValues(new Uint8Array(32))`) et un identifiant de salon MQTT imprévisible de 128 bits sont générés aléatoirement et stockés dans `.latexnc-rt-key.json` à l'intérieur du dépôt GitHub privé.
- **Chiffrement authentifié** : **AES-256-GCM** avec IV aléatoire unique de 96 bits par message et **AAD** (`owner/repo:topic:vN`) liant chaque paquet au projet.
- **Authentification cryptographique des expéditeurs & séparation lecture/écriture** : chaque participant génère une paire **ECDSA P-256** éphémère et reçoit du Worker un certificat signé (`POST /api/rt/ticket`) liant son `login`, son `role` réel (`read` / `write`), le dépôt et sa clé publique. Chaque message MQTT est signé en ECDSA P-256 et vérifié à réception (`POST /api/rt/verify` + `crypto.subtle.verify`) : un lecteur seul ne peut ni forger un certificat d'éditeur ni usurper la signature d'un éditeur.
- **Anti-rejeu persistant** : vérification obligatoire d'horodatage (`±60s`), `nonce` (≥ 16 car.) et `seq` monotone, persistés dans `sessionStorage` entre reconnexions.
- **Transparence honnête** :
  - Le chiffrement AES-256-GCM protège la **confidentialité et l'intégrité vis-à-vis du broker MQTT public (`broker.emqx.io`) et des tiers**.
  - La clé symétrique de salon étant stockée dans le dépôt GitHub privé, **GitHub** (en tant qu'hébergeur) y a techniquement accès : il ne s'agit pas de zero-knowledge vis-à-vis de GitHub.

---

## 4. Importation ZIP, XSS & GitHub Actions

- **Protection ZIP bombs & Path Traversal** : limites strictes (300 fichiers max, 25 Mo/fichier, 100 Mo total décompressé, ratio max 100:1 vérifié en streaming), rejet de `..`, octets nuls, lecteurs Windows (`C:\`), `.git/`, `.github/` (empêche l'injection de workflows malveillants) et `.latexnc-rt-key.json`.
- **XSS** : échappement complet (`& < > " '`), validation stricte des couleurs hexadécimales (`safeHexColor`), construction DOM sécurisée (`textContent`) pour les curseurs et badges collaborateurs, `Content-Security-Policy` et `Referrer-Policy: no-referrer`.
- **GitHub Actions** : actions verrouillées sur des **SHA de commit complets (40 caractères)**, permissions minimales (`contents: read` au niveau workflow, `contents: write` uniquement sur le job de build), validation stricte du nom de fichier principal (`^[A-Za-z0-9._/-]+$`) passé par `env:` (zéro injection shell).

---

## 5. Confidentialité & données enregistrées

- Les projets privés restent hébergés sur le compte GitHub privé de leur propriétaire.
- L'annuaire communautaire et les demandes de collaboration reposent sur des issues GitHub publiques du dépôt `latexnc-hub` : seuls le `@login` GitHub et le message volontaire de demande y apparaissent (aucun nom de projet privé ni contenu LaTeX).
---

## 6. Déploiement sécurisé & contraintes opérationnelles (V5)

### Secrets et variables Cloudflare requis
```bash
cd worker
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
npx wrangler secret put SESSION_SECRET      # >= 32 caractères aléatoires (fail-closed si absent)
npx wrangler secret put ADMIN_GITHUB_ID     # ID GitHub numérique unique (fail-closed si absent/invalide)
# Optionnel : compilateur privé Docker (voir compiler/README.md)
# npx wrangler secret put COMPILER_URL
# npx wrangler secret put COMPILER_API_KEY
# Optionnel : restreindre l'accès à une liste blanche d'IDs numériques
# npx wrangler secret put ALLOWED_GITHUB_IDS
```
Le namespace KV `REVOKED_SESSIONS` est **obligatoire** dans `worker/wrangler.toml` pour la révocation distribuée des sessions (`503 SERVER_MISCONFIGURED` s'il est absent).

### Rate limiting Cloudflare (isolats)
- Le limiteur en mémoire (`rateBuckets`) est local à chaque isolat Cloudflare Worker et ne protège pas contre une attaque distribuée multi-POP.
- Pour un passage à l'échelle, activer **Cloudflare Rate Limiting (WAF)** en amont du Worker ou utiliser des **Cloudflare Durable Objects**.

### Vérification du dépôt hub
- Vérifier manuellement les fichiers réels présents dans `.github/workflows/` sur le dépôt `naim-latexnc/latexnc-hub` afin de confirmer que toutes les actions y sont épinglées sur des SHA de commit (40 caractères) avec permissions minimales.
