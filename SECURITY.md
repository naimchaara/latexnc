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

### Politique CSP HTTP (`worker/public/_headers`) — zéro `unsafe-inline` dans `script-src`, zéro `https:` global
- Tout le JavaScript client est extrait dans `web/app.js` (`<script src="/app.js" defer></script>`), avec **zéro `<script>` inline** et **zéro gestionnaire `on*=`** dans `web/index.html`.
- `pdfjs-dist@6.2.108` est chargé paresseusement via `import('/vendor/pdfjs-6.2.108/build/pdf.mjs')` uniquement à l'ouverture du premier PDF (0 octet téléchargé au démarrage).
- Justification de chaque origine autorisée :
  - `default-src 'self'` : refus par défaut de toute origine tierce.
  - `script-src 'self' 'wasm-unsafe-eval' https://translate.google.com https://translate.googleapis.com https://translate-pa.googleapis.com` : `'wasm-unsafe-eval'` requis pour les décodeurs WASM PDF.js (`openjpeg.wasm`, `jbig2.wasm`, `qcms_bg.wasm`) sans autoriser `eval()` JS ; Google Translate chargé uniquement à la demande si l'utilisateur choisit « Autres langues ».
  - `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://translate.googleapis.com https://www.gstatic.com` : `'unsafe-inline'` conservé uniquement pour `style-src` (positionnement dynamique des séparateurs, zoom, curseurs distants et SVG MathJax — aucun risque d'exécution de script).
  - `img-src 'self' data: blob: https://avatars.githubusercontent.com https://github.com https://translate.googleapis.com https://www.gstatic.com` : avatars GitHub + aperçus d'images locales (`data:`/`blob:`), zéro `https:` global.
  - `connect-src 'self' https://latex.ytotech.com https://texlive.net wss://broker.emqx.io:8084 https://translate.googleapis.com` : `api.github.com` retiré (tout passe en same-origin via `/api/gh/*` et `/api/projects*`).
  - `worker-src 'self' blob:`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self' https://texlive.net`, `frame-ancestors 'none'`.

### Protection `.github/**`, fichiers de déploiement & force-push (`worker/src/index.js`)
- Seul le **propriétaire vérifié du dépôt** (`repo.owner.login === auth.user.login`) peut écrire ou supprimer `.github/**`, `wrangler.toml/json/jsonc`, `_headers`, `_redirects`, `deploy.sh` via `PUT/DELETE contents`, via `POST git/trees` (inspection complète de `body.tree[].path`), ou via import ZIP (`sanitizeArchivePath`).
- **Exception création seule pour `.latexnc-rt-key.json`** : un collaborateur disposant d'un rôle en écriture (`push`/`admin`) peut **créer** `.latexnc-rt-key.json` à l'ouverture d'un projet encore dépourvu de clé (`PUT contents` sans champ `"sha"`, ou `POST git/trees` uniquement lorsque GitHub confirme `404` sur le fichier) ; la modification (avec `"sha"` ou écrasement) et la suppression (`DELETE` ou `sha: null`) restent strictement réservées au propriétaire, et les lecteurs (`read`) sont toujours bloqués (`403`).
- `PATCH /api/gh/repos/:owner/:repo/git/refs/heads/*` avec `force: true` est **refusé (`403 FORBIDDEN_FORCE_PUSH`)** pour tout non-propriétaire ; les pushes fast-forward normaux restent autorisés.
- **Justification `contents: write` dans `compile.yml`** : le workflow déclare `permissions: contents: read` au niveau global et `contents: write` uniquement sur le job `build` car la dernière étape publie `preview.pdf` et `preview.synctex.gz` sur la branche orpheline `pdf-preview` (`git push -f origin pdf-preview`). Toutes les actions sont épinglées par SHA 40 caractères et aucun déclencheur `pull_request_target` n'est utilisé.

### Audit des dépendances (3.3)
- **Worker Cloudflare** : zéro dépendance npm runtime (Web Crypto API et Fetch natifs).
- **PDF.js** : `pdfjs-dist@6.2.108` auto-hébergé (`npm audit` : 0 vulnérabilité), zéro dépendance `cdn.jsdelivr.net`.
- **Google Translate** : seul script tiers restant, chargé strictement à la demande (jamais au démarrage).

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

## 6. Déploiement sécurisé & contraintes opérationnelles (v4)

### Secrets et variables Cloudflare requis
```bash
cd worker
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
npx wrangler secret put SESSION_SECRET      # >= 32 caractères aléatoires (fail-closed si absent)
npx wrangler secret put ADMIN_GITHUB_ID     # ID GitHub numérique unique (fail-closed si absent/invalide)
# Optionnel : restreindre l'accès à une liste blanche d'IDs numériques
# npx wrangler secret put ALLOWED_GITHUB_IDS
```
Pour la révocation distribuée des sessions (`sid`) entre tous les isolats Cloudflare, liez un namespace KV `REVOKED_SESSIONS` dans `worker/wrangler.toml` (sans KV, la révocation reste active dans l'isolat courant avec un TTL glissant de 24 h).

### Cookies cross-site (`SameSite=None`) & recommandation de domaine commun
- Tant que le front est hébergé sur `*.github.io` et le Worker sur `*.workers.dev`, les cookies de session sont **cross-site** (`SameSite=None; Secure`), ce que **Safari (ITP)** et **Firefox (ETP strict)** peuvent bloquer.
- **Recommandation production** : héberger le front et le Worker sous un **domaine commun** (ex. `latexnc.mondomaine.tld` + `api.latexnc.mondomaine.tld` ou Cloudflare Pages + route Worker `/api/*`, `/auth/*`), permettant de passer en `SameSite=Lax`.

### Rate limiting Cloudflare (isolats)
- Le limiteur en mémoire (`rateBuckets`) est local à chaque isolat Cloudflare Worker et ne protège pas contre une attaque distribuée multi-POP.
- Pour un passage à l'échelle, activer **Cloudflare Rate Limiting (WAF)** en amont du Worker ou utiliser des **Cloudflare Durable Objects**.

### Subresource Integrity (SRI) pour PDF.js (`pdf.min.js` & `pdf.worker.min.js`)
Les deux scripts PDF.js chargés depuis jsDelivr sont épinglés sur la même version exacte **`pdfjs-dist@3.11.174`** (aucun chargement `cmaps` ou autre CDN externe) :
- `web/index.html` : `https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js` (`crossorigin="anonymous"`)
- `web/index.html` (`renderPdfWithPdfJs`) : `https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js`

Pour calculer les sommes SHA-384 SRI exactes avant mise en production :
```bash
curl -sSL https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js | openssl dgst -sha384 -binary | openssl base64 -A
curl -sSL https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js | openssl dgst -sha384 -binary | openssl base64 -A
```
Ajouter `integrity="sha384-<HASH>"` sur la balise `<script>` de `pdf.min.js` (et, pour une intégrité totale du worker sans dépendance CDN, héberger `pdf.worker.min.js` en local sur le même domaine).

### Vérification du dépôt hub
- Vérifier manuellement les fichiers réels présents dans `.github/workflows/` sur le dépôt `naim-latexnc/latexnc-hub` afin de confirmer que toutes les actions y sont épinglées sur des SHA de commit (40 caractères) avec permissions minimales.
