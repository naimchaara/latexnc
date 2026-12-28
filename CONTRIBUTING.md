# Contribuer à LaTeXNC / Contributing to LaTeXNC

Merci de vouloir contribuer à **LaTeXNC** ! Ce dépôt est organisé en modules indépendants et sans bundler lourd afin qu’il soit rapide à lire, modifier, tester et déployer avec uniquement **Node.js ≥ 20**.

---

## 1. Architecture du dépôt

```text
latexnc/
├── web/                              # Interface web (éditeur LaTeX, PDF.js, Visual, Review, IA)
│   ├── src/
│   │   ├── styles/                   # Feuilles CSS séparées par domaine (01 → 07)
│   │   ├── html/                     # Sections HTML séparées par vue (01 → 06)
│   │   └── js/                       # Modules JS séparés par fonctionnalité (01 → 19)
│   ├── scripts/build-web.mjs         # Assemble web/src/ → web/index.html & web/app.js (0 dépendance)
│   ├── index.html                    # Généré par `npm run build` (ne pas éditer à la main)
│   └── app.js                        # Généré par `npm run build` (ne pas éditer à la main)
│
├── worker/                           # Passerelle Cloudflare Worker (auth, proxy GitHub, compile, IA)
│   ├── src/
│   │   ├── index.js                  # Point d’entrée & routeur léger
│   │   ├── config.js                 # Constantes, en-têtes sécurité, garde SSRF
│   │   ├── kv.js                     # Révocation KV, rate limiting, tags & cache modèles IA
│   │   ├── crypto.js                 # Cookies HttpOnly AES-256-GCM, CSRF, certificats HMAC temps réel
│   │   ├── github.js                 # Client GitHub, cache de bans, whitelist & chemins protégés
│   │   └── routes/                   # 1 fichier par groupe d’endpoints
│   │       ├── auth.js               # /auth/*
│   │       ├── admin.js              # /api/admin/*
│   │       ├── tags.js               # /api/user/tags
│   │       ├── projects.js           # /api/projects/*
│   │       ├── github-proxy.js       # /api/gh/*
│   │       ├── compile.js            # /compile, /api/compile, /api/doi
│   │       ├── realtime.js           # /api/rt/ticket, /api/rt/verify
│   │       └── ai.js                 # /api/ai/* (Copilot SDK 2.0 + BYOK)
│   ├── scripts/sync-assets.mjs       # Reconstruit web/ et synchronise worker/public/
│   ├── public/                       # Assets statiques servis par Cloudflare Workers Assets
│   └── wrangler.example.toml         # Modèle de configuration Cloudflare (sans secret)
│
├── compiler/                         # Microservice isolé de compilation TeX Live (Docker / Render)
│   ├── server.mjs
│   └── Dockerfile
│
├── ai-agent/                         # Microservice isolé Microsoft Copilot SDK 2.0 (Docker / Render)
│   ├── server.mjs
│   └── Dockerfile
│
├── server/                           # Serveur MCP & backend local de l’extension LaTeXNC Studio
│   ├── mcp_server.cjs                # Serveur MCP
│   ├── compiler.cjs                  # Compilation locale MiKTeX / TeX Live
│   ├── collab.cjs                    # Collaboration GitHub locale
│   ├── projects.cjs                  # Gestion des projets locaux
│   ├── filetree.cjs                  # Arborescence de fichiers
│   ├── synctex.cjs                   # SyncTeX
│   ├── math_preview.cjs              # Aperçu d’équations local
│   └── extras.cjs                    # Utilitaires
│
├── ui/                               # Design tokens partagés (`tokens.css`) & Studio local (`app.html`)
├── templates/                        # Modèles LaTeX (ex. ULBreport)
├── assets/                           # Logos & favicons
└── tests/
    └── security.test.mjs             # Suite automatisée de sécurité & non-régression (55 tests)
```

---

## 2. Où modifier une fonctionnalité ?

### Frontend (`web/src/`)
Édite toujours les fichiers dans `web/src/` (jamais `web/index.html`, `web/app.js` ou `worker/public/` directement) :

| Besoin | Fichier(s) dans `web/src/` |
|---|---|
| État global, helpers DOM & client API | `js/01-core-state.js` |
| Connexion GitHub OAuth / PAT & annuaire | `js/02-auth-directory.js` |
| Tableau de bord des projets, filtres, archives, corbeille | `js/03-projects-dashboard.js`, `styles/04-dashboard.css`, `html/03-dashboard.html` |
| Étiquettes personnelles synchronisées (Tags) | `js/04-project-tags.js` |
| Création de projet, modèles, import/export `.zip` | `js/05-project-create-zip.js` |
| Éditeur de code, coloration LaTeX/BibTeX, gouttière, curseur | `js/06-editor-highlight.js`, `styles/02-studio-editor.css`, `html/04-studio-editor.html` |
| Zoom GPU (Sidebar/Code/PDF) & mode mobile/tablette | `js/07-zoom-mobile.js`, `styles/07-mobile.css` |
| Séparateurs redimensionnables & panneaux rétractables | `js/08-layout-splitters.js` |
| Collaboration temps réel chiffrée (E2EE) | `js/09-realtime-collab.js` |
| Arborescence de fichiers & commits Git atomiques | `js/10-file-tree-git.js` |
| Undo/Redo, sauvegarde auto, barre de mise en forme | `js/11-editor-toolbar.js` |
| Aperçu PDF.js, SyncTeX, compilation & page d’erreurs | `js/12-pdf-synctex.js`, `styles/03-pdf-modals.css` |
| Plan (Outline), historique, collaborateurs, modération | `js/13-studio-modals.js`, `html/05-community-admin.html`, `html/06-modals-footer.html` |
| Mode Révision (commentaires & suggestions par ligne) | `js/14-review-mode.js`, `styles/05-visual-review.css` |
| Aperçu mathématique MathJax 3 (survol + SVG) | `js/15-math-preview.js` |
| Mode Visuel WYSIWYG | `js/16-visual-editor.js`, `styles/05-visual-review.css` |
| Pliage de code, autocomplétion, DOI, recherche, export Word, Preflight | `js/17-productivity.js` |
| Assistant IA intégré (Copilot SDK 2.0 + BYOK, figures PDF, MathJax) | `js/18-ai-copilot.js`, `styles/06-ai-copilot.css` |
| Traductions FR/EN & thème clair/sombre | `js/19-i18n-boot.js`, `styles/01-base-theme.css` |

### Worker Cloudflare (`worker/src/`)
Chaque domaine dispose de son propre module ES natif dans `worker/src/` et `worker/src/routes/` (aucune étape de compilation nécessaire).

---

## 3. Flux de développement

```bash
# 1. Après toute modification dans web/src/, reconstruire web/ et synchroniser worker/public/
npm run build

# 2. Vérifier que tout est synchronisé et lancer les 55 tests de sécurité & non-régression
npm test

# 3. Tester en local avec Cloudflare Wrangler
npm run dev
```

---

## 4. Règles indispensables pour toute Pull Request

1. **Sécurité & CSP stricte** :
   - Aucun `<script>` inline ni attribut `on*=` dans le HTML (`script-src 'self' 'wasm-unsafe-eval'`).
   - Aucun secret, token, clé API ou identifiant KV dans Git (ne jamais commiter `worker/wrangler.toml` modifié avec des IDs privés).
   - Ne jamais affaiblir les garde-fous de chemins protégés (`.github/`, `wrangler.toml`, `_headers`, `.latexnc-rt-key.json`), la vérification CSRF, ni l’isolation des conteneurs `compiler/` et `ai-agent/`.
2. **Synchronisation propre** : exécute `npm run build` puis `npm test` (tous les tests doivent passer avec `0 failed`).
3. **Traduction FR / EN** : tout nouveau texte visible dans l’interface doit exister en français **et** en anglais via `T('…', '…')`.
4. **UI sobre** : privilégie des icônes SVG monochromes propres (pas d’émojis colorés dans l’interface).
