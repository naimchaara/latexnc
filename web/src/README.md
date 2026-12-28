# `web/src/` — Sources modulaires de l’application web

Ce dossier contient les **sources éditables** de l’interface web LaTeXNC, découpées par domaine :

- `styles/` — CSS séparé en 7 modules (`01-base-theme.css` → `07-mobile.css`).
- `html/` — Structure HTML séparée en 6 vues (`01-head.html` → `06-modals-footer.html`).
- `js/` — Logique applicative séparée en 19 modules (`01-core-state.js` → `19-i18n-boot.js`).

## Reconstruire après modification

```bash
npm run build
```

Le script zéro-dépendance [`web/scripts/build-web.mjs`](../scripts/build-web.mjs) assemble ces modules de manière déterministe en `web/index.html` et `web/app.js`, puis [`worker/scripts/sync-assets.mjs`](../../worker/scripts/sync-assets.mjs) les copie dans `worker/public/`.

Pour vérifier la synchronisation sans réécrire de fichiers :

```bash
npm run check
```
