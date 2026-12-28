# LaTeXNC

Un éditeur LaTeX collaboratif dans le navigateur. Vos projets sont enregistrés dans des dépôts privés sur votre propre GitHub.

**Essayer :** https://latexnc-authf4e.naim-chaara.workers.dev/

## Ce qu’on peut faire

- **Écrire** en mode code ou en mode visuel.
- **Voir le PDF** à côté du texte, avec la recherche et le zoom.
- **Travailler à plusieurs** : inviter des personnes et voir leurs modifications en direct.
- **Relire** : commenter une ligne, proposer un remplacement, l’accepter ou le refuser.
- **Gérer ses projets** : étiquettes, archives, corbeille, historique des versions.
- **Importer et exporter** : `.zip`, dossiers, Word, PDF.
- **Assistant IA** : GitHub Copilot ou votre propre clé API.


## L’installer chez soi

### Il vous faut

- un compte GitHub et un compte Cloudflare (l’offre gratuite suffit pour commencer) ;
- [Node.js](https://nodejs.org/) (version LTS récente) et Git.

### 1. Récupérer le projet

```bash
git clone https://github.com/naimchaara/latexnc.git
cd latexnc/worker
npm install
cp wrangler.example.toml wrangler.toml
npx wrangler login
```

### 2. Préparer GitHub

1. Créez une organisation et un dépôt « hub » avec les *Issues* activées. Il sert aux invitations et à la modération.
2. Dans **Settings → Developer settings → OAuth Apps**, créez une application.
3. Mettez l’adresse de votre site (`https://<nom>.<sous-domaine>.workers.dev/`) dans **Homepage URL** et **Authorization callback URL**.
4. Notez le *Client ID* et générez un *Client Secret*.

### 3. Configurer le Worker

Créez l’espace qui permet de révoquer les sessions :

```bash
npx wrangler kv namespace create REVOKED_SESSIONS
```

Dans `wrangler.toml`, collez l’identifiant obtenu dans le bloc `kv_namespaces`, puis renseignez `ALLOWED_ORIGINS` (l’adresse du site, sans `/` final), `HUB_ORG` et `HUB_REPO`.

Pour réserver le site à certaines personnes, ajoutez leurs identifiants numériques GitHub dans `ALLOWED_GITHUB_IDS`.

### 4. Ajouter les secrets

```bash
npx wrangler secret put SESSION_SECRET        # au moins 32 caractères aléatoires
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
npx wrangler secret put ADMIN_GITHUB_ID       # votre identifiant numérique GitHub
```

Votre identifiant numérique est le champ `id` de `https://api.github.com/users/<votre-pseudo>`. Ne mettez jamais ces secrets dans Git.

### 5. Mettre en ligne

```bash
npx wrangler deploy
```

La copie des fichiers de `web/` vers `worker/public/` se fait automatiquement.

### Options

- Compilateur privé : voir [`compiler/README.md`](compiler/README.md).
- Assistant Copilot : voir [`ai-agent/README.md`](ai-agent/README.md).

Lancer le build et les tests depuis la racine du projet :

```bash
npm run build
npm test
```

## Structure du projet

- `web/src/` — Interface web modulaire (`styles/`, `html/`, `js/`), assemblée par `web/scripts/build-web.mjs`.
- `worker/src/` — Passerelle Cloudflare Worker découpée en modules (`config`, `kv`, `crypto`, `github`, `routes/*`).
- `compiler/` — Serveur isolé de compilation TeX Live (Docker).
- `ai-agent/` — Serveur isolé Microsoft Copilot SDK 2.0 (Docker).
- `server/` — Serveur MCP & backend local (LaTeXNC Studio).
- `tests/` — Suite automatisée de sécurité et non-régression.

## En savoir plus

[Contribuer](CONTRIBUTING.md) · [Sécurité](SECURITY.md) · [Architecture](ARCHITECTURE_SECURITY.md) · [Déploiement détaillé](DEPLOY.md)

## Licence

[MIT](LICENSE) © 2026 Naïm Chaara

