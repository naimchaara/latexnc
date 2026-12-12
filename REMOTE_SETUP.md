# Utiliser LaTeXNC dans vos projets Remote Antigravity

Dans Antigravity, les **projets Remote** tournent dans un **devbox Linux cloud** (`/home/antigravity/...`) qui n'accède pas aux plugins installés uniquement sur votre PC Windows (`C:\Users\...\plugins\`).

LaTeXNC est entièrement **multiplateforme (Linux + Windows)** et **sans aucune dépendance npm**. Voici les deux façons de l'activer dans vos projets Remote :

---

## Méthode 1 — Automatique dans un dépôt Git (recommandé pour un projet précis)
Copiez ce dossier `latexnc/` dans votre dépôt sous :
```text
<racine-du-repo>/.agents/plugins/latexnc/
```
Puis, dans le script d'initialisation du projet remote (`/env-setup`), ajoutez :
```bash
bash .agents/plugins/latexnc/scripts/setup-remote.sh
```
Dès l'ouverture du projet remote :
- Antigravity découvre automatiquement `.agents/plugins/latexnc/` dans le devbox.
- LaTeXNC ouvre automatiquement la racine du projet remote (avec tous vos `.tex`, `.bib` et `figures/`).
- L'agent remote voit directement `open_latex_studio` et `compile_latex_project`.

---

## Méthode 2 — Global pour TOUS vos projets Remote (1 dépôt GitHub + 2 lignes dans `/env-setup`)
1. Poussez ce dossier `latexnc-plugin` une seule fois dans un dépôt GitHub personnel (ex. `https://github.com/<votre-user>/latexnc`).
2. Dans le `/env-setup` de n'importe quel projet Remote Antigravity, ajoutez :
```bash
git clone --depth 1 https://github.com/<votre-user>/latexnc.git ~/.gemini/config/plugins/latexnc
bash ~/.gemini/config/plugins/latexnc/scripts/setup-remote.sh
```
Chaque nouveau devbox remote installera automatiquement **LaTeXNC + TeX Live + pdftoppm** !
