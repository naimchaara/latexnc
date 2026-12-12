'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { naturalCompare, canMoveNode, MAX_TREE_DEPTH } = require('./filetree.cjs');

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  '.latexnc-build',
  '.texprism-build',
  '.vscode',
  '.idea',
  '__pycache__',
  '_minted',
]);

const TEXT_EXTENSIONS = new Set([
  '.tex', '.bib', '.bst', '.cls', '.sty', '.dtx', '.ins', '.ltx',
  '.md', '.txt', '.json', '.yaml', '.yml', '.csv', '.tsv', '.tikz', '.pgf',
  '.latexmkrc', '.gitignore',
]);

const IMAGE_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg',
]);

const IGNORED_BUILD_EXTS = new Set([
  '.aux', '.log', '.out', '.toc', '.fls', '.fdb_latexmk', '.synctex',
  '.bbl', '.blg', '.bcf', '.nav', '.snm', '.vrb', '.lof', '.lot',
  '.idx', '.ilg', '.ind', '.xdv',
]);

const TEMPLATES = {
  beamer_warsaw: {
    name: 'Beamer Warsaw',
    mainFile: 'presentation.tex',
    files: {
      'presentation.tex': [
        '\\documentclass[10pt]{beamer}',
        '',
        '\\usepackage[utf8]{inputenc}',
        '\\usepackage[T1]{fontenc}',
        '\\usepackage[french]{babel}',
        '\\usepackage{mathptmx}',
        '\\usepackage{amsmath,amssymb}',
        '\\usepackage{graphicx}',
        '\\usepackage{booktabs}',
        '\\usepackage{array}',
        '\\usepackage{xcolor}',
        '',
        '% Thème scientifique classique ULB (Warsaw + serif)',
        '\\usetheme{Warsaw}',
        '\\usefonttheme{serif}',
        '\\setbeamertemplate{navigation symbols}{}',
        '',
        '% Pied de page propre Warsaw + numérotation',
        '\\defbeamertemplate*{footline}{warsaw numbered}',
        '{%',
        '  \\leavevmode%',
        '  \\hbox{%',
        '  \\begin{beamercolorbox}[wd=.42\\paperwidth,ht=2.25ex,dp=1ex,right]{author in head/foot}%',
        '    \\usebeamerfont{author in head/foot}\\insertshortauthor\\hspace*{2ex}',
        '  \\end{beamercolorbox}%',
        '  \\begin{beamercolorbox}[wd=.48\\paperwidth,ht=2.25ex,dp=1ex,left]{title in head/foot}%',
        '    \\usebeamerfont{title in head/foot}\\hspace*{2ex}\\insertshorttitle',
        '  \\end{beamercolorbox}%',
        '  \\begin{beamercolorbox}[wd=.10\\paperwidth,ht=2.25ex,dp=1ex,right]{title in head/foot}%',
        '    \\usebeamerfont{title in head/foot}\\insertframenumber/\\inserttotalframenumber\\hspace*{1.5ex}',
        '  \\end{beamercolorbox}}%',
        '  \\vskip0pt%',
        '}',
        '\\setbeamertemplate{footline}[warsaw numbered]',
        '',
        '\\definecolor{ulbblue}{RGB}{30,50,150}',
        '\\definecolor{okgreen}{RGB}{20,115,40}',
        '\\definecolor{warnred}{RGB}{185,30,30}',
        '',
        '\\title[CODE-H-XXX --- Projet]{Titre de la pr\\\'esentation\\\\Sous-titre \\\'eventuel}',
        '\\author[Na\\\"im Chaara]{Na\\\"im Chaara}',
        '\\institute[ULB --- Polytech]{CODE-H-XXX --- Intitul\\\'e du cours\\\\\\\'Ecole Polytechnique de Bruxelles --- ULB}',
        '\\date{\\today}',
        '',
        '\\begin{document}',
        '',
        '% =========================================================================',
        '% SLIDE 1 : TITRE',
        '% =========================================================================',
        '\\begin{frame}',
        '  \\titlepage',
        '\\end{frame}',
        '',
        '% =========================================================================',
        '% SLIDE 2 : MODELE & METHODE',
        '% =========================================================================',
        '\\section{Mod\\`ele \\& m\\\'ethode}',
        '\\begin{frame}{Probl\\\'ematique et mod\\`ele}',
        '  \\begin{columns}[c]',
        '    \\begin{column}{0.48\\textwidth}',
        '      \\begin{block}{Hypoth\\`eses principales}',
        '        \\begin{itemize}\\small',
        '          \\item Premier point cl\\\'e du mod\\`ele',
        '          \\item Conditions aux limites / contraintes',
        '          \\item Param\\`etres de simulation',
        '        \\end{itemize}',
        '      \\end{block}',
        '    \\end{column}',
        '    \\begin{column}{0.48\\textwidth}',
        '      \\begin{block}{Formulation math\\\'ematique}',
        '        \\setlength{\\abovedisplayskip}{3pt}\\setlength{\\belowdisplayskip}{5pt}',
        '        \\[',
        '          -\\Delta u = f(x,y) \\quad \\text{sur } \\Omega',
        '        \\]',
        '        {\\footnotesize Ajoutez ici vos \\\'equations ou figures (\\texttt{figures/...}).}',
        '      \\end{block}',
        '    \\end{column}',
        '  \\end{columns}',
        '\\end{frame}',
        '',
        '% =========================================================================',
        '% SLIDE 3 : RESULTATS',
        '% =========================================================================',
        '\\section{R\\\'esultats}',
        '\\begin{frame}{R\\\'esultats principaux}',
        '  \\begin{center}',
        '    \\begin{tabular}{@{}lcc@{}}',
        '      \\toprule',
        '      \\textbf{M\\\'ethode} & \\textbf{Pr\\\'ecision} & \\textbf{Temps CPU} \\\\',
        '      \\midrule',
        '      Approche A & $98{,}2\\,\\%$ & $2{,}0\\text{ s}$ \\\\',
        '      Approche B & $99{,}4\\,\\%$ & $1{,}4\\text{ s}$ \\\\',
        '      \\bottomrule',
        '    \\end{tabular}',
        '  \\end{center}',
        '  \\vspace{6pt}',
        '  \\begin{itemize}\\footnotesize',
        '    \\item \\textbf{Observation 1} : synth\\`ese des performances mesur\\\'ees.',
        '    \\item \\textbf{Observation 2} : validation num\\\'erique et conclusion.',
        '  \\end{itemize}',
        '\\end{frame}',
        '',
        '% =========================================================================',
        '% ANNEXE : SOURCES',
        '% =========================================================================',
        '\\appendix',
        '\\newcounter{mainframes}',
        '\\setcounter{mainframes}{\\value{framenumber}}',
        '',
        '\\defbeamertemplate*{footline}{annexe}',
        '{%',
        '  \\leavevmode%',
        '  \\hbox{%',
        '  \\begin{beamercolorbox}[wd=.42\\paperwidth,ht=2.25ex,dp=1ex,right]{author in head/foot}%',
        '    \\usebeamerfont{author in head/foot}\\insertshortauthor\\hspace*{2ex}',
        '  \\end{beamercolorbox}%',
        '  \\begin{beamercolorbox}[wd=.48\\paperwidth,ht=2.25ex,dp=1ex,left]{title in head/foot}%',
        '    \\usebeamerfont{title in head/foot}\\hspace*{2ex}Annexe',
        '  \\end{beamercolorbox}%',
        '  \\begin{beamercolorbox}[wd=.10\\paperwidth,ht=2.25ex,dp=1ex,right]{title in head/foot}%',
        '    \\usebeamerfont{title in head/foot}A\\the\\numexpr\\value{framenumber}-\\value{mainframes}\\relax\\hspace*{1.5ex}',
        '  \\end{beamercolorbox}}%',
        '  \\vskip0pt%',
        '}',
        '\\setbeamertemplate{footline}[annexe]',
        '',
        '\\begin{frame}{Sources}',
        '  \\small',
        '  \\begin{itemize}',
        '    \\item \\textbf{Auteur}, \\emph{Titre du syllabus ou article}, ULB.',
        '    \\vspace{6pt}',
        '    \\item \\textbf{Auteur}, \\emph{\\\'Enonc\\\'e et notes de cours}, \\\'Ecole Polytechnique de Bruxelles.',
        '  \\end{itemize}',
        '\\end{frame}',
        '',
        '\\end{document}',
        '',
      ].join('\n'),
    },
  },
  ulb: {
    name: 'Rapport ULB',
    mainFile: 'main.tex',
    assetTemplateDir: 'ulb',
    files: {
      'main.tex': [
        '\\documentclass[12pt,a4paper]{ULBreport}',
        '\\usepackage[utf8]{inputenc}',
        '\\graphicspath{ {./Pictures/} }',
        '\\sceau{Pictures/sceauULB.jpg}',
        '',
        '\\usepackage{multirow}',
        '\\usepackage{verbatim}',
        '\\usepackage{array}',
        '\\usepackage{booktabs}',
        '\\usepackage{longtable}',
        '\\usepackage{subcaption}',
        '\\usepackage{siunitx}',
        '\\usepackage{float}',
        '\\usepackage{tcolorbox}',
        '',
        '\\definecolor{myblue}{RGB}{216,230,250}',
        '\\definecolor{mygreen}{RGB}{213,232,212}',
        '',
        '\\newcommand{\\dd}[1]{\\mathrm{d}#1}',
        '\\newcommand{\\avec}[0]{\\hspace{0.2cm}\\text{avec :}\\hspace{0.2cm}}',
        '\\newcommand{\\ou}[0]{\\hspace{0.2cm}\\text{d\'o\\`u : }\\hspace{0.2cm}}',
        '\\newcommand{\\et}[0]{\\hspace{0.2cm}\\text{et}\\hspace{0.2cm}}',
        '\\newcommand{\\mtxt}[1]{\\hspace{0.2cm}\\text{#1}}',
        '',
        '\\newcommand{\\insererImage}[4][width=0.7\\textwidth]{%',
        '    \\begin{figure}[H]',
        '        \\centering',
        '        \\includegraphics[#1]{#2}',
        '        \\caption{#3}',
        '        \\label{#4}',
        '    \\end{figure}%',
        '}',
        '',
        '\\begin{document}',
        '',
        '\\titleULB{',
        '    title={Titre du rapport},',
        '    studies={IRCI - BA2},',
        '    course={CODE-H-XXX},',
        '    author={\\textit{Auteurs :} \\\\ CHAARA Naïm},',
        '    date={\\textbf{Année Académique :} \\\\ 2025 - 2026},',
        '    teacher={\\textit{Superviseur :} \\\\ Nom Prénom},',
        '    logo={Pictures/logo-polytech.jpg},',
        '    manyAuthor',
        '}',
        '',
        '\\end{document}',
        '',
      ].join('\n'),
    },
  },
};

function normalizePath(p) {
  return path.resolve(String(p || '').trim());
}

function toPosixRel(relPath) {
  return String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
}

function safeResolveInProject(projectRoot, relPath) {
  const root = path.resolve(projectRoot);
  const clean = toPosixRel(relPath);
  if (!clean) throw new Error('Chemin de fichier vide.');
  const target = path.resolve(root, clean);
  const rel = path.relative(root, target);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Accès refusé hors du projet : ${relPath}`);
  }
  return target;
}

class ProjectManager {
  constructor(dataDir) {
    this.dataDir = path.resolve(dataDir);
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.stateFile = path.join(this.dataDir, 'state.json');
    this.remoteCacheDir = path.join(this.dataDir, 'remote_cache');
    this.remoteSessionsDir = path.join(this.dataDir, 'remote_sessions');
    this.sharedDir = path.join(this.dataDir, 'shared');
    fs.mkdirSync(this.remoteCacheDir, { recursive: true });
    fs.mkdirSync(this.remoteSessionsDir, { recursive: true });
    fs.mkdirSync(this.sharedDir, { recursive: true });
    this.state = this._loadState();
    this._autoDetectWorkspaceProject();
  }

  _autoDetectWorkspaceProject() {
    if (this.state.projects.length > 0) return;
    // If installed inside a project as <repo>/.agents/plugins/latexnc/server/projects.cjs
    const pluginDir = path.resolve(__dirname, '..');
    const pluginsDir = path.dirname(pluginDir);
    const agentsDir = path.dirname(pluginsDir);
    const baseAgents = path.basename(agentsDir);
    if (
      path.basename(pluginsDir) === 'plugins' &&
      ['.agents', '.agent', '_agents', '_agent'].includes(baseAgents)
    ) {
      const repoRoot = path.dirname(agentsDir);
      if (fs.existsSync(repoRoot)) {
        try {
          this.registerLocalProject({ projectPath: repoRoot, name: path.basename(repoRoot) });
          return;
        } catch (_) {}
      }
    }
    // On Linux remote devboxes, check if /home/antigravity contains a LaTeX project folder
    if (process.platform !== 'win32') {
      const home = os.homedir();
      try {
        for (const entry of fs.readdirSync(home, { withFileTypes: true })) {
          if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
          const candidate = path.join(home, entry.name);
          const files = this.listFilesInDir(candidate, 50);
          if (files.some((f) => !f.isDir && f.ext === '.tex')) {
            this.registerLocalProject({ projectPath: candidate, name: entry.name });
            break;
          }
        }
      } catch (_) {}
    }
  }

  _loadState() {
    try {
      if (fs.existsSync(this.stateFile)) {
        const raw = fs.readFileSync(this.stateFile, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.projects)) {
          return parsed;
        }
      }
    } catch (_) {}
    return {
      activeProjectId: null,
      projects: [],
    };
  }

  _saveState() {
    const tmp = `${this.stateFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmp, this.stateFile);
  }

  listProjects() {
    return this.state.projects
      .map((p) => ({
        id: p.id,
        name: p.name,
        path: p.path,
        type: p.type === 'github' ? 'local' : (p.type || 'local'),
        engine: p.engine || 'pdflatex',
        mainFile: p.mainFile || 'main.tex',
        readOnly: Boolean(p.readOnly),
        lastOpenedAt: p.lastOpenedAt || 0,
        exists: fs.existsSync(p.path),
        sourcePath: p.remoteSession ? p.remoteSession.sourcePath : undefined,
        sourcePaths: p.remoteSession ? p.remoteSession.sourcePaths : undefined,
        shared: p.type === 'shared' && p.remote
          ? {
              org: p.remote.org,
              repo: p.remote.repo,
              canWrite: Boolean(p.remote.canWrite),
              headSha: p.remote.headSha || '',
            }
          : undefined,
      }))
      .sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0));
  }

  getProject(projectId) {
    if (!projectId) {
      if (this.state.activeProjectId) {
        const active = this.state.projects.find((p) => p.id === this.state.activeProjectId);
        if (active) return active;
      }
      return this.state.projects[0] || null;
    }
    return this.state.projects.find((p) => p.id === projectId) || null;
  }

  getActiveProjectId() {
    return this.state.activeProjectId || (this.state.projects[0] ? this.state.projects[0].id : null);
  }

  setActiveProject(projectId) {
    const proj = this.getProject(projectId);
    if (!proj) throw new Error(`Projet introuvable : ${projectId}`);
    proj.lastOpenedAt = Date.now();
    this.state.activeProjectId = proj.id;
    this._saveState();
    return proj;
  }

  detectMainFile(projectRoot) {
    const files = this.listFilesInDir(projectRoot);
    const texFiles = files.filter((f) => !f.isDir && f.path.toLowerCase().endsWith('.tex'));
    if (!texFiles.length) return 'main.tex';

    const preferredNames = new Set([
      'main.tex', 'rapport.tex', 'report.tex', 'presentation.tex',
      'slides.tex', 'paper.tex', 'thesis.tex', 'document.tex', 'index.tex',
    ]);

    const scored = texFiles.map((f) => {
      const depth = f.path.split('/').length - 1;
      const base = path.basename(f.path).toLowerCase();
      let hasDocClass = false;
      let hasBeginDoc = false;
      try {
        const content = fs.readFileSync(path.join(projectRoot, f.path), 'utf8');
        const uncommented = content.replace(/(^|[^\\])%.*$/gm, '$1');
        hasDocClass = /\\documentclass(?:\[[^\]]*\])?\{/.test(uncommented);
        hasBeginDoc = /\\begin\{document\}/.test(uncommented);
      } catch (_) {}
      let score = 0;
      if (hasDocClass) score += 100;
      if (hasBeginDoc) score += 50;
      if (depth === 0) score += 30;
      else score -= depth * 10;
      if (preferredNames.has(base)) score += 20;
      if (base === 'main.tex') score += 5;
      return { path: f.path, score };
    });

    scored.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
    return scored[0].path;
  }

  detectEngine(projectRoot, mainFile) {
    if (!mainFile) return 'pdflatex';
    try {
      const full = safeResolveInProject(projectRoot, mainFile);
      if (!fs.existsSync(full)) return 'pdflatex';
      const content = fs.readFileSync(full, 'utf8').replace(/(^|[^\\])%.*$/gm, '$1');
      if (/\\(?:usepackage|RequirePackage)(?:\[[^\]]*\])?\{[^}]*(?:fontspec|polyglossia|unicode-math)[^}]*\}/.test(content)) {
        return 'xelatex';
      }
      if (/\\(?:usepackage|RequirePackage)(?:\[[^\]]*\])?\{[^}]*luacode[^}]*\}/.test(content)) {
        return 'lualatex';
      }
    } catch (_) {}
    return 'pdflatex';
  }

  refreshRemoteBaselines(projectId) {
    const proj = this.getProject(projectId);
    if (!proj || proj.type !== 'remote') return;
    proj.remoteSession = proj.remoteSession || { sourcePath: '', sourcePaths: {}, baselineHashes: {} };
    const files = this.listFilesInDir(proj.path, 500, proj.mainFile).filter((f) => !f.isDir && f.isText);
    for (const f of files) {
      try {
        const content = fs.readFileSync(safeResolveInProject(proj.path, f.path), 'utf8');
        proj.remoteSession.baselineHashes[f.path] = crypto.createHash('sha256').update(content, 'utf8').digest('hex');
      } catch (_) {}
    }
    this._saveState();
  }

  registerLocalProject({ projectPath, name, mainFile, engine }) {
    const resolved = normalizePath(projectPath);
    if (!fs.existsSync(resolved)) {
      fs.mkdirSync(resolved, { recursive: true });
    }
    const stat = fs.statSync(resolved);
    if (!stat.isDirectory()) {
      throw new Error(`Le chemin n'est pas un dossier : ${resolved}`);
    }

    const existing = this.state.projects.find((p) => {
      const a = path.resolve(p.path);
      const b = resolved;
      return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
    });
    if (existing) {
      if (name) existing.name = name;
      if (mainFile) existing.mainFile = toPosixRel(mainFile);
      if (engine) existing.engine = engine;
      existing.lastOpenedAt = Date.now();
      this.state.activeProjectId = existing.id;
      this._saveState();
      return existing;
    }

    const detectedMain = mainFile ? toPosixRel(mainFile) : this.detectMainFile(resolved);
    const project = {
      id: `proj_${crypto.randomBytes(5).toString('hex')}`,
      name: name || path.basename(resolved) || 'Projet LaTeX',
      path: resolved,
      type: 'local',
      engine: engine || 'pdflatex',
      mainFile: detectedMain,
      lastOpenedAt: Date.now(),
    };
    this.state.projects.push(project);
    this.state.activeProjectId = project.id;
    this._saveState();
    return project;
  }

  /**
   * Create or update a Remote / Conversation LaTeX session directly from file contents.
   * Works seamlessly with remote Antigravity agents without needing a local Windows path.
   */
  upsertRemoteSession({ projectId, name, files, content, mainFile, sourcePath, sourcePaths, engine }) {
    const cleanMain = toPosixRel(mainFile || (sourcePath ? path.basename(sourcePath) : 'main.tex') || 'main.tex');
    const fileMap = {};
    if (files && typeof files === 'object') {
      for (const [k, v] of Object.entries(files)) {
        fileMap[toPosixRel(k)] = String(v ?? '');
      }
    }
    if (typeof content === 'string') {
      fileMap[cleanMain] = content;
    }
    const fileNames = Object.keys(fileMap);
    if (!fileNames.length) {
      throw new Error('Aucun contenu LaTeX fourni pour la session distante.');
    }

    // Match existing session by projectId, sourcePath, or name
    let existing = null;
    if (projectId) {
      existing = this.state.projects.find((p) => p.id === projectId && p.type === 'remote');
    }
    if (!existing && sourcePath) {
      existing = this.state.projects.find(
        (p) => p.type === 'remote' && p.remoteSession && p.remoteSession.sourcePath === sourcePath
      );
    }
    if (!existing && name) {
      existing = this.state.projects.find((p) => p.type === 'remote' && p.name === name);
    }

    let proj = existing;
    if (!proj) {
      const id = `rem_${crypto.randomBytes(5).toString('hex')}`;
      const sessionDir = path.join(this.remoteSessionsDir, id);
      fs.mkdirSync(sessionDir, { recursive: true });
      proj = {
        id,
        name: name || (sourcePath ? `${path.basename(sourcePath)} (Remote)` : 'Session Remote LaTeX'),
        path: sessionDir,
        type: 'remote',
        engine: engine || 'pdflatex',
        mainFile: cleanMain,
        lastOpenedAt: Date.now(),
        remoteSession: {
          sourcePath: sourcePath || '',
          sourcePaths: {},
          baselineHashes: {},
        },
      };
      this.state.projects.push(proj);
    } else {
      if (name) proj.name = name;
      if (mainFile) proj.mainFile = cleanMain;
      if (engine) proj.engine = engine;
      proj.lastOpenedAt = Date.now();
      proj.remoteSession = proj.remoteSession || { sourcePath: '', sourcePaths: {}, baselineHashes: {} };
      if (sourcePath) proj.remoteSession.sourcePath = sourcePath;
    }

    if (sourcePaths && typeof sourcePaths === 'object') {
      for (const [k, v] of Object.entries(sourcePaths)) {
        proj.remoteSession.sourcePaths[toPosixRel(k)] = String(v);
      }
    }
    if (sourcePath && !proj.remoteSession.sourcePaths[cleanMain]) {
      proj.remoteSession.sourcePaths[cleanMain] = sourcePath;
    }

    // Write files and store SHA-256 baselines so we can detect user modifications accurately
    for (const [rel, text] of Object.entries(fileMap)) {
      const full = safeResolveInProject(proj.path, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, text, 'utf8');
      proj.remoteSession.baselineHashes[rel] = crypto.createHash('sha256').update(text, 'utf8').digest('hex');
    }

    if (!fileMap[proj.mainFile]) {
      proj.mainFile = this.detectMainFile(proj.path);
    }

    this.state.activeProjectId = proj.id;
    this._saveState();
    return proj;
  }

  /**
   * Collect modified (or active) text files to send back to the conversation agent.
   */
  getFilesForAgentSync(projectId, activeFilePath) {
    const proj = this.getProject(projectId);
    if (!proj) throw new Error('Aucun projet actif.');
    const files = this.listFilesInDir(proj.path).filter((f) => !f.isDir && f.isText);
    const baselines = (proj.remoteSession && proj.remoteSession.baselineHashes) || {};
    const sourcePaths = (proj.remoteSession && proj.remoteSession.sourcePaths) || {};
    const defaultSourcePath = (proj.remoteSession && proj.remoteSession.sourcePath) || '';

    const modified = [];
    for (const f of files) {
      try {
        const content = fs.readFileSync(safeResolveInProject(proj.path, f.path), 'utf8');
        const hash = crypto.createHash('sha256').update(content, 'utf8').digest('hex');
        if (!baselines[f.path] || baselines[f.path] !== hash) {
          modified.push({
            path: f.path,
            sourcePath: sourcePaths[f.path] || (f.path === proj.mainFile ? defaultSourcePath : ''),
            content,
            changed: Boolean(baselines[f.path] && baselines[f.path] !== hash),
          });
        }
      } catch (_) {}
    }

    // If nothing changed vs baseline (or local project), include the active file or mainFile
    if (!modified.length) {
      const fallback = activeFilePath || proj.mainFile;
      if (fallback) {
        const read = this.readFile(proj.id, fallback);
        if (!read.isImage) {
          modified.push({
            path: read.path,
            sourcePath: sourcePaths[read.path] || (read.path === proj.mainFile ? defaultSourcePath : ''),
            content: read.content,
            changed: false,
          });
        }
      }
    }

    // Refresh baselines after preparing export so subsequent edits track cleanly
    if (proj.remoteSession) {
      for (const m of modified) {
        proj.remoteSession.baselineHashes[m.path] = crypto
          .createHash('sha256')
          .update(m.content, 'utf8')
          .digest('hex');
      }
      this._saveState();
    }

    return {
      projectName: proj.name,
      projectType: proj.type || 'local',
      projectPath: proj.path,
      sourcePath: defaultSourcePath,
      files: modified,
    };
  }

  createImportedProject({ name, files = [], engine = 'pdflatex', mode = 'local' }) {
    const label = String(name || 'Projet Importé').trim();
    const slug = label
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .toLowerCase()
      .replace(/^-+|-+$/g, '') || 'latex-import';
    const idSuffix = crypto.randomBytes(3).toString('hex');
    const targetDir = mode === 'remote'
      ? path.join(this.remoteSessionsDir, `imp_${idSuffix}`)
      : path.join(os.homedir(), '.gemini', 'antigravity', 'scratch', `${slug}-${idSuffix}`);
    fs.mkdirSync(targetDir, { recursive: true });

    for (const f of files) {
      if (!f || !f.path) continue;
      const cleanRel = toPosixRel(f.path);
      if (!cleanRel || cleanRel.includes('..')) continue;
      const full = safeResolveInProject(targetDir, cleanRel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      if (f.isBase64) {
        fs.writeFileSync(full, Buffer.from(String(f.content || ''), 'base64'));
      } else {
        fs.writeFileSync(full, String(f.content || ''), 'utf8');
      }
    }

    const detectedMain = this.detectMainFile(targetDir);
    if (mode === 'remote') {
      const proj = {
        id: `rem_${crypto.randomBytes(5).toString('hex')}`,
        name: label,
        path: targetDir,
        type: 'remote',
        engine: engine || 'pdflatex',
        mainFile: detectedMain,
        lastOpenedAt: Date.now(),
        remoteSession: { sourcePath: '', sourcePaths: {}, baselineHashes: {} },
      };
      this.state.projects.push(proj);
      this.state.activeProjectId = proj.id;
      this._saveState();
      return proj;
    }

    return this.registerLocalProject({
      projectPath: targetDir,
      name: label,
      mainFile: detectedMain,
      engine,
    });
  }

  _copyDirRecursive(srcDir, dstDir) {
    if (!fs.existsSync(srcDir)) return;
    fs.mkdirSync(dstDir, { recursive: true });
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
      const s = path.join(srcDir, entry.name);
      const d = path.join(dstDir, entry.name);
      if (entry.isDirectory()) this._copyDirRecursive(s, d);
      else if (!fs.existsSync(d)) fs.copyFileSync(s, d);
    }
  }

  createTemplateProject({ projectPath, name, template = 'beamer_warsaw', engine = 'pdflatex' }) {
    const tpl = TEMPLATES[template] || TEMPLATES.beamer_warsaw;
    const slug = (name || 'latex-project')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '-').toLowerCase().replace(/^-+|-+$/g, '') || 'latex-project';
    const targetDir = projectPath
      ? normalizePath(projectPath)
      : path.join(os.homedir(), '.gemini', 'antigravity', 'scratch', `${slug}-${crypto.randomBytes(2).toString('hex')}`);
    fs.mkdirSync(targetDir, { recursive: true });

    // Copy bundled template assets (e.g. ULBreport.cls + Pictures/logo-polytech.jpg + Pictures/sceauULB.jpg)
    if (tpl.assetTemplateDir) {
      const candidateDirs = [
        path.join(__dirname, '..', 'templates', tpl.assetTemplateDir),
        path.join(os.homedir(), '.gemini', 'antigravity', 'scratch', 'latexnc-plugin', 'templates', tpl.assetTemplateDir),
      ];
      for (const dir of candidateDirs) {
        if (fs.existsSync(dir)) this._copyDirRecursive(dir, targetDir);
      }
    }

    for (const [rel, content] of Object.entries(tpl.files)) {
      const full = safeResolveInProject(targetDir, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      if (!fs.existsSync(full)) fs.writeFileSync(full, content, 'utf8');
    }
    return this.registerLocalProject({
      projectPath: targetDir,
      name: name || path.basename(targetDir),
      mainFile: tpl.mainFile,
      engine,
    });
  }

  updateProjectSettings(projectId, { name, mainFile, engine, sourcePath }) {
    const proj = this.getProject(projectId);
    if (!proj) throw new Error(`Projet introuvable : ${projectId}`);
    if (name !== undefined && String(name).trim()) proj.name = String(name).trim();
    if (mainFile !== undefined && String(mainFile).trim()) proj.mainFile = toPosixRel(mainFile);
    if (engine !== undefined && ['pdflatex', 'xelatex', 'lualatex', 'latexmk', 'tectonic'].includes(engine)) {
      proj.engine = engine;
    }
    if (sourcePath !== undefined) {
      proj.remoteSession = proj.remoteSession || { sourcePath: '', sourcePaths: {}, baselineHashes: {} };
      proj.remoteSession.sourcePath = String(sourcePath).trim();
    }
    this._saveState();
    return proj;
  }

  removeProject(projectId, deleteFromDisk = false) {
    const idx = this.state.projects.findIndex((p) => p.id === projectId);
    if (idx === -1) return { removed: false };
    const [proj] = this.state.projects.splice(idx, 1);
    if (this.state.activeProjectId === projectId) {
      this.state.activeProjectId = this.state.projects[0] ? this.state.projects[0].id : null;
    }
    this._saveState();

    let deletedDisk = false;
    if (deleteFromDisk && proj && proj.path && fs.existsSync(proj.path)) {
      const resolved = path.resolve(proj.path);
      const home = path.resolve(os.homedir());
      // Safety guard: never delete drive root or home directory itself
      if (resolved !== home && resolved.length > 10 && path.dirname(resolved) !== resolved) {
        try {
          fs.rmSync(resolved, { recursive: true, force: true });
          deletedDisk = true;
        } catch (_) {}
      }
    }
    return { removed: true, deletedDisk, id: projectId };
  }

  copyProject(projectId, newName) {
    const src = this.getProject(projectId);
    if (!src) throw new Error('Projet source introuvable.');
    const label = String(newName || `${src.name} (Copie)`).trim();
    const slug = label
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .toLowerCase()
      .replace(/^-+|-+$/g, '') || 'latex-copy';
    const dstDir = path.join(os.homedir(), '.gemini', 'antigravity', 'scratch', `${slug}-${crypto.randomBytes(2).toString('hex')}`);
    fs.mkdirSync(dstDir, { recursive: true });

    const files = this.listFilesInDir(src.path, 500, src.mainFile);
    for (const f of files) {
      if (f.isDir) {
        fs.mkdirSync(safeResolveInProject(dstDir, f.path), { recursive: true });
      } else {
        const sFull = safeResolveInProject(src.path, f.path);
        const dFull = safeResolveInProject(dstDir, f.path);
        fs.mkdirSync(path.dirname(dFull), { recursive: true });
        fs.copyFileSync(sFull, dFull);
      }
    }
    return this.registerLocalProject({
      projectPath: dstDir,
      name: label,
      mainFile: src.mainFile,
      engine: src.engine,
    });
  }

  listFilesInDir(projectRoot, maxFiles = 500, mainFile = '') {
    const results = [];
    const root = path.resolve(projectRoot);
    if (!fs.existsSync(root)) return results;
    const mainPdfRel = mainFile
      ? toPosixRel(path.join(path.dirname(mainFile) === '.' ? '' : path.dirname(mainFile), `${path.basename(mainFile, path.extname(mainFile))}.pdf`))
      : '';

    const walk = (dir, prefix, depth = 0) => {
      if (results.length >= maxFiles || depth > MAX_TREE_DEPTH) return;
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch (_) {
        return;
      }
      entries.sort((a, b) => {
        if (a.isDirectory() && !b.isDirectory()) return -1;
        if (!a.isDirectory() && b.isDirectory()) return 1;
        return naturalCompare(a.name, b.name);
      });
      for (const entry of entries) {
        if (results.length >= maxFiles) return;
        if (entry.name.startsWith('.') && entry.name !== '.latexmkrc') continue;
        if (entry.isDirectory() && IGNORED_DIRS.has(entry.name)) continue;
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          results.push({ path: rel, name: entry.name, isDir: true });
          walk(full, rel, depth + 1);
        } else {
          const lower = entry.name.toLowerCase();
          const ext = path.extname(lower);
          // Hide LaTeX build artifacts and the compiled main output PDF (Overleaf-style)
          if (IGNORED_BUILD_EXTS.has(ext) || lower.endsWith('.synctex.gz') || lower.endsWith('.run.xml')) continue;
          if (ext === '.pdf' && (rel.toLowerCase() === mainPdfRel.toLowerCase() || !prefix)) {
            // Hide root compiled PDFs if a matching .tex exists in the same folder
            const matchingTex = path.join(dir, `${path.basename(entry.name, path.extname(entry.name))}.tex`);
            if (rel.toLowerCase() === mainPdfRel.toLowerCase() || fs.existsSync(matchingTex)) continue;
          }
          let size = 0;
          let mtimeMs = 0;
          try {
            const st = fs.statSync(full);
            size = st.size;
            mtimeMs = st.mtimeMs;
          } catch (_) {}
          results.push({
            path: rel,
            name: entry.name,
            isDir: false,
            ext,
            size,
            mtimeMs,
            isText: TEXT_EXTENSIONS.has(ext) || (size < 200000 && ext === ''),
            isImage: IMAGE_EXTENSIONS.has(ext),
          });
        }
      }
    };
    walk(root, '');
    return results;
  }

  readFile(projectId, relPath) {
    const proj = this.getProject(projectId);
    if (!proj) throw new Error('Aucun projet actif.');
    const full = safeResolveInProject(proj.path, relPath);
    if (!fs.existsSync(full)) throw new Error(`Fichier introuvable : ${relPath}`);
    const st = fs.statSync(full);
    const ext = path.extname(full).toLowerCase();
    if (IMAGE_EXTENSIONS.has(ext)) {
      const b64 = fs.readFileSync(full).toString('base64');
      const mime = ext === '.svg' ? 'image/svg+xml' : `image/${ext.slice(1).replace('jpg', 'jpeg')}`;
      return {
        path: toPosixRel(relPath),
        isImage: true,
        mime,
        dataUrl: `data:${mime};base64,${b64}`,
        size: st.size,
        mtimeMs: st.mtimeMs,
      };
    }
    const content = fs.readFileSync(full, 'utf8');
    return {
      path: toPosixRel(relPath),
      isImage: false,
      content,
      size: st.size,
      mtimeMs: st.mtimeMs,
    };
  }

  assertWritable(projectId) {
    const proj = this.getProject(projectId);
    if (!proj) throw new Error('Aucun projet actif.');
    if (proj.readOnly) {
      throw new Error('Projet en lecture seule : vous n’avez pas l’autorisation de modifier.');
    }
    return proj;
  }

  addSharedProject({ name, org, repo, canWrite, headSha, shas, localDir }) {
    const dir = localDir || path.join(this.sharedDir, `${org}_${repo}`);
    fs.mkdirSync(dir, { recursive: true });
    const detectedMain = this.detectMainFile(dir);
    const detectedEngine = this.detectEngine(dir, detectedMain);

    let proj = this.state.projects.find(
      (p) =>
        p.type === 'shared' &&
        p.remote &&
        String(p.remote.org || '').toLowerCase() === String(org || '').toLowerCase() &&
        String(p.remote.repo || '').toLowerCase() === String(repo || '').toLowerCase()
    );

    if (proj) {
      proj.name = name || proj.name || repo;
      proj.path = dir;
      proj.readOnly = !canWrite;
      proj.mainFile = fs.existsSync(path.join(dir, proj.mainFile || '')) ? proj.mainFile : detectedMain;
      proj.engine = proj.engine || detectedEngine;
      proj.lastOpenedAt = Date.now();
      proj.remote = {
        org,
        repo,
        branch: 'main',
        headSha: headSha || '',
        shas: shas || {},
        canWrite: Boolean(canWrite),
      };
    } else {
      proj = {
        id: `sh_${crypto.randomBytes(5).toString('hex')}`,
        name: name || repo,
        path: dir,
        type: 'shared',
        engine: detectedEngine,
        mainFile: detectedMain,
        readOnly: !canWrite,
        lastOpenedAt: Date.now(),
        remote: {
          org,
          repo,
          branch: 'main',
          headSha: headSha || '',
          shas: shas || {},
          canWrite: Boolean(canWrite),
        },
      };
      this.state.projects.push(proj);
    }

    this.state.activeProjectId = proj.id;
    this._saveState();
    return proj;
  }

  convertToShared(projectId, { org, repo, headSha, shas }) {
    const proj = this.getProject(projectId);
    if (!proj) throw new Error('Aucun projet actif.');
    proj.type = 'shared';
    proj.readOnly = false;
    proj.lastOpenedAt = Date.now();
    proj.remote = {
      org,
      repo,
      branch: 'main',
      headSha: headSha || '',
      shas: shas || {},
      canWrite: true,
    };
    this.state.activeProjectId = proj.id;
    this._saveState();
    return proj;
  }

  writeFile(projectId, relPath, content, isBase64 = false) {
    const proj = this.assertWritable(projectId);
    const full = safeResolveInProject(proj.path, relPath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    if (isBase64) {
      fs.writeFileSync(full, Buffer.from(content, 'base64'));
    } else {
      fs.writeFileSync(full, String(content ?? ''), 'utf8');
    }
    const st = fs.statSync(full);
    return { path: toPosixRel(relPath), size: st.size, mtimeMs: st.mtimeMs };
  }

  createFolder(projectId, relPath) {
    const proj = this.assertWritable(projectId);
    const full = safeResolveInProject(proj.path, relPath);
    fs.mkdirSync(full, { recursive: true });
    return { path: toPosixRel(relPath) };
  }

  renamePath(projectId, oldRel, newRel) {
    const proj = this.assertWritable(projectId);
    const src = safeResolveInProject(proj.path, oldRel);
    const dst = safeResolveInProject(proj.path, newRel);
    if (!fs.existsSync(src)) throw new Error(`Source introuvable : ${oldRel}`);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.renameSync(src, dst);
    if (toPosixRel(proj.mainFile) === toPosixRel(oldRel)) {
      proj.mainFile = toPosixRel(newRel);
      this._saveState();
    }
    return { oldPath: toPosixRel(oldRel), newPath: toPosixRel(newRel) };
  }

  deletePath(projectId, relPath) {
    const proj = this.assertWritable(projectId);
    const full = safeResolveInProject(proj.path, relPath);
    if (!fs.existsSync(full)) return { deleted: false };
    fs.rmSync(full, { recursive: true, force: true });
    return { deleted: true, path: toPosixRel(relPath) };
  }

  deletePaths(projectId, relPaths = []) {
    const proj = this.assertWritable(projectId);
    const deleted = [];
    for (const rp of Array.isArray(relPaths) ? relPaths : []) {
      const full = safeResolveInProject(proj.path, rp);
      if (fs.existsSync(full)) {
        fs.rmSync(full, { recursive: true, force: true });
        deleted.push(toPosixRel(rp));
      }
    }
    return { deleted };
  }

  movePaths(projectId, sources = [], targetFolder = '') {
    const proj = this.assertWritable(projectId);
    const moved = [];
    const targetClean = toPosixRel(targetFolder || '');
    if (targetClean) {
      const targetFull = safeResolveInProject(proj.path, targetClean);
      fs.mkdirSync(targetFull, { recursive: true });
    }
    for (const rawSrc of Array.isArray(sources) ? sources : []) {
      const srcRel = toPosixRel(rawSrc);
      const srcFull = safeResolveInProject(proj.path, srcRel);
      if (!fs.existsSync(srcFull)) continue;
      const isDir = fs.statSync(srcFull).isDirectory();
      const chk = canMoveNode(srcRel, targetClean, { isDir });
      if (!chk.ok) {
        if (chk.code === 'NO_OP') continue;
        throw new Error(chk.message || `Déplacement impossible : ${srcRel}`);
      }
      const dstFull = safeResolveInProject(proj.path, chk.destPath);
      if (fs.existsSync(dstFull)) {
        throw new Error(`Un fichier ou dossier « ${path.basename(chk.destPath)} » existe déjà dans la destination.`);
      }
      fs.mkdirSync(path.dirname(dstFull), { recursive: true });
      fs.renameSync(srcFull, dstFull);
      if (toPosixRel(proj.mainFile) === srcRel) {
        proj.mainFile = chk.destPath;
        this._saveState();
      } else if (isDir && toPosixRel(proj.mainFile).startsWith(`${srcRel}/`)) {
        proj.mainFile = `${chk.destPath}${toPosixRel(proj.mainFile).slice(srcRel.length)}`;
        this._saveState();
      }
      moved.push({ oldPath: srcRel, newPath: chk.destPath });
    }
    return { moved };
  }

  // --- Remote GitHub Repository Support ---
  _githubRequest(method, apiPath, token, bodyObj) {
    return new Promise((resolve, reject) => {
      const bodyStr = bodyObj ? JSON.stringify(bodyObj) : null;
      const headers = {
        'User-Agent': 'LaTeXNC-Antigravity/1.1',
        Accept: 'application/vnd.github+json',
      };
      if (token) headers.Authorization = `Bearer ${token}`;
      if (bodyStr) {
        headers['Content-Type'] = 'application/json';
        headers['Content-Length'] = Buffer.byteLength(bodyStr);
      }
      const req = https.request(
        { hostname: 'api.github.com', path: apiPath, method, headers },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            let json = null;
            try { json = text ? JSON.parse(text) : null; } catch (_) {}
            if (res.statusCode >= 200 && res.statusCode < 300) resolve(json);
            else reject(new Error(`GitHub API (${res.statusCode}): ${(json && json.message) || text || res.statusCode}`));
          });
        }
      );
      req.on('error', reject);
      if (bodyStr) req.write(bodyStr);
      req.end();
    });
  }

  async connectGithubProject({ repoUrl, branch = 'main', subpath = '', token = '', name }) {
    const cleaned = String(repoUrl || '').trim().replace(/\.git$/, '');
    const match = cleaned.match(/(?:github\.com\/|^)([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/);
    if (!match) {
      throw new Error('Format dépôt GitHub invalide. Utilisez owner/repo ou https://github.com/owner/repo');
    }
    const owner = match[1];
    const repo = match[2];
    const sub = toPosixRel(subpath);
    const id = `gh_${crypto.randomBytes(5).toString('hex')}`;
    const localDir = path.join(this.remoteCacheDir, `${owner}_${repo}_${id}`);
    fs.mkdirSync(localDir, { recursive: true });

    const proj = {
      id,
      name: name || `${owner}/${repo}${sub ? ` (${sub})` : ''}`,
      path: localDir,
      type: 'github',
      engine: 'pdflatex',
      mainFile: 'main.tex',
      lastOpenedAt: Date.now(),
      remote: { owner, repo, branch: branch || 'main', subpath: sub, token: token || '', shas: {} },
    };
    this.state.projects.push(proj);
    this.state.activeProjectId = proj.id;
    this._saveState();

    await this.pullGithubProject(proj.id);
    proj.mainFile = this.detectMainFile(proj.path);
    this._saveState();
    return proj;
  }

  async pullGithubProject(projectId) {
    const proj = this.getProject(projectId);
    if (!proj || proj.type !== 'github' || !proj.remote) {
      throw new Error('Ce projet n’est pas un dépôt GitHub distant.');
    }
    const { owner, repo, branch, subpath, token } = proj.remote;
    const treeData = await this._githubRequest(
      'GET',
      `/repos/${owner}/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
      token
    );
    const prefix = subpath ? `${subpath}/` : '';
    const blobs = (treeData.tree || []).filter((item) => {
      if (item.type !== 'blob') return false;
      if (prefix && !item.path.startsWith(prefix)) return false;
      if (item.size > 5 * 1024 * 1024) return false;
      return true;
    });

    const shas = {};
    let downloaded = 0;
    for (const item of blobs.slice(0, 150)) {
      const rel = prefix ? item.path.slice(prefix.length) : item.path;
      const blob = await this._githubRequest(
        'GET',
        `/repos/${owner}/${repo}/git/blobs/${item.sha}`,
        token
      );
      const buf = Buffer.from(blob.content || '', 'base64');
      const full = safeResolveInProject(proj.path, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, buf);
      shas[toPosixRel(rel)] = item.sha;
      downloaded++;
    }
    proj.remote.shas = shas;
    this._saveState();
    return { downloaded, branch, repo: `${owner}/${repo}` };
  }

  async pushGithubFile(projectId, relPath, commitMessage) {
    const proj = this.getProject(projectId);
    if (!proj || proj.type !== 'github' || !proj.remote) {
      throw new Error('Ce projet n’est pas un dépôt GitHub distant.');
    }
    const { owner, repo, branch, subpath, token } = proj.remote;
    if (!token) {
      throw new Error('Un Personal Access Token GitHub est requis pour pousser des modifications.');
    }
    const cleanRel = toPosixRel(relPath);
    const remotePath = subpath ? `${subpath}/${cleanRel}` : cleanRel;
    const full = safeResolveInProject(proj.path, cleanRel);
    const b64 = fs.readFileSync(full).toString('base64');

    let sha = proj.remote.shas && proj.remote.shas[cleanRel];
    if (!sha) {
      try {
        const meta = await this._githubRequest(
          'GET',
          `/repos/${owner}/${repo}/contents/${remotePath.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(branch)}`,
          token
        );
        if (meta && meta.sha) sha = meta.sha;
      } catch (_) {}
    }

    const payload = {
      message: commitMessage || `Update ${cleanRel} via LaTeXNC`,
      content: b64,
      branch,
    };
    if (sha) payload.sha = sha;

    const res = await this._githubRequest(
      'PUT',
      `/repos/${owner}/${repo}/contents/${remotePath.split('/').map(encodeURIComponent).join('/')}`,
      token,
      payload
    );
    if (res && res.content && res.content.sha) {
      proj.remote.shas = proj.remote.shas || {};
      proj.remote.shas[cleanRel] = res.content.sha;
      this._saveState();
    }
    return {
      pushed: true,
      path: cleanRel,
      commitSha: res && res.commit ? res.commit.sha : null,
    };
  }
}

module.exports = {
  ProjectManager,
  TEMPLATES,
  safeResolveInProject,
  toPosixRel,
};
