---
name: latexnc
description: >-
  Edit, generate, compile, and live-preview LaTeX documents in ANY local,
  Chat/remote, or private collaborative project directly inside Antigravity using
  LaTeXNC (MiKTeX + SyncTeX + live PDF preview + Overleaf-style history +
  GitHub Organization collaboration + one-click send-back to conversation).
  Activate whenever the user asks to write, edit, compile, debug, or preview
  LaTeX (.tex / .bib) files.
---

# LaTeXNC — Studio LaTeX dans Antigravity

LaTeXNC embeds an Overleaf-style LaTeX editor and live PDF preview directly in
Antigravity's side pane (`aux_pane`) and left sidebar (`global`), supporting
**both local and remote workspaces/conversations**.

## Workflow 1 — Remote Projects & Conversations (No Local Path Needed!)

When you are working in a **remote project / remote workspace** (or generating a
LaTeX document directly in a conversation whose files do not live on the user's
local Windows disk):

1. Pass the file contents **directly** to `open_latex_studio` using `files` (a
   map of relative filenames to UTF-8 text) plus `sourcePaths` (or `sourcePath`)
   so LaTeXNC remembers the exact remote file paths:

   ```json
   {
     "name": "Mon Article (Remote)",
     "mainFile": "main.tex",
     "files": {
       "main.tex": "\\documentclass{article}...",
       "references.bib": "@article{...}"
     },
     "sourcePath": "/path/in/remote/workspace/main.tex",
     "sourcePaths": {
       "main.tex": "/path/in/remote/workspace/main.tex",
       "references.bib": "/path/in/remote/workspace/references.bib"
     },
     "compile": true
   }
   ```

2. LaTeXNC automatically saves the files into a managed local session folder,
   compiles them with MiKTeX, renders crisp HiDPI PDF pages with SyncTeX, and
   opens/updates the side pane right next to the conversation.
3. The user can edit directly in LaTeXNC, recompile live, and click
   **↩ Renvoyer à l'agent** (Send back to agent) without ever exporting files or
   leaving the conversation.
4. **When you receive a message from LaTeXNC containing updated LaTeX files**:
   immediately apply those exact edits to the corresponding `sourcePath` /
   `sourcePaths` in the remote workspace (and confirm concisely).

## Workflow 2 — Local Projects (Windows Folders)

- Edit `.tex` / `.bib` files directly in the user's local project directory,
  then call `open_latex_studio` with:
  `{ "projectPath": "<local-dir>", "mainFile": "main.tex", "activeFile": "<edited.tex>", "compile": true }`.
- To scaffold a fresh project from a template (`beamer_warsaw` or `ulb`), call
  `create_latex_project` then `open_latex_studio`.

## Workflow 3 — Collaboration (Private GitHub Organization + Portal Site)

- Users collaborate via the **👥 Collaboration** hub inside the LaTeXNC UI:
  1. **Setup**: The owner creates a free GitHub Organization and an organization
     OAuth App with **Enable Device Flow**, enters the Org + Client ID in
     **Paramètres / Connexion**, signs in via GitHub Device Flow, and clicks
     **🌐 Créer / mettre à jour le site** to publish the public portal repo
     (`latexnc-hub` via GitHub Pages + issue template `demande-acces` +
     release asset `latexnc-plugin.zip` containing `collab_defaults.json`).
  2. **Access Requests & Roles**: Collaborators request access on the portal;
     the owner grants unlimited collaborators per-project **Lecture seule** (`pull`)
     or **Lecture & Écriture** (`push`) permissions (read-only locks are enforced
     in both UI and server). Private repos never appear on the portal site.
  3. **Sync & Team History**: Shared projects auto-sync via Git Data API (with
     conflict resolution) and support Overleaf-style version comparison and
     non-destructive rollback on both local snapshots and team commits.

## Workflow 4 — Fixing LaTeX Compilation Errors

- Call `compile_latex_project` to inspect structured `errors` (`file`, `line`,
  `message`), `warnings`, and `logTail`.
- Fix the source files, recompile until `ok: true`, and refresh the preview via
  `open_latex_studio`.
