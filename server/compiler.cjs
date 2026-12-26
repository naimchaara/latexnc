'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { safeResolveInProject, toPosixRel } = require('./projects.cjs');
const {
  parseSynctexEditOutput,
  parseSynctexViewOutput,
  normalizeSynctexPath,
  findFirstBibFile,
  mapLineThroughDiff,
  SynctexCacheAndLimiter,
} = require('./synctex.cjs');

const BUILD_DIR_NAME = '.latexnc-build';
const RENDER_DPI = 160;
const IS_WIN = process.platform === 'win32';

function findMiktexBinDir() {
  if (!IS_WIN) return null;
  const candidates = [];
  if (process.env.LOCALAPPDATA) {
    candidates.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'MiKTeX', 'miktex', 'bin', 'x64'));
  }
  candidates.push('C:\\Program Files\\MiKTeX\\miktex\\bin\\x64');
  candidates.push('C:\\Program Files (x86)\\MiKTeX\\miktex\\bin\\x64');
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'pdflatex.exe'))) return dir;
  }
  return null;
}

function findExtraLinuxBinDirs() {
  if (IS_WIN) return [];
  const home = os.homedir();
  const dirs = [
    path.join(home, '.local', 'bin'),
    path.join(home, '.cargo', 'bin'),
    '/usr/local/bin',
    '/usr/bin',
    '/Library/TeX/texbin',
  ];
  try {
    const tlBase = '/usr/local/texlive';
    if (fs.existsSync(tlBase)) {
      for (const yr of fs.readdirSync(tlBase).sort().reverse()) {
        const binParent = path.join(tlBase, yr, 'bin');
        if (fs.existsSync(binParent)) {
          for (const arch of fs.readdirSync(binParent)) {
            dirs.unshift(path.join(binParent, arch));
          }
        }
      }
    }
  } catch (_) {}
  return dirs.filter((d) => fs.existsSync(d));
}

const MIKTEX_BIN = findMiktexBinDir();
const EXTRA_LINUX_BINS = findExtraLinuxBinDirs();

function resolveTool(name) {
  const exeName = IS_WIN ? `${name}.exe` : name;
  if (MIKTEX_BIN) {
    const p = path.join(MIKTEX_BIN, exeName);
    if (fs.existsSync(p)) return p;
  }
  for (const dir of EXTRA_LINUX_BINS) {
    const p = path.join(dir, exeName);
    if (fs.existsSync(p)) return p;
  }
  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    const p = path.join(dir, exeName);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function detectEnvironment() {
  return {
    platform: process.platform,
    pdflatex: Boolean(resolveTool('pdflatex')),
    xelatex: Boolean(resolveTool('xelatex')),
    lualatex: Boolean(resolveTool('lualatex')),
    latexmk: Boolean(resolveTool('latexmk')),
    tectonic: Boolean(resolveTool('tectonic')),
    bibtex: Boolean(resolveTool('bibtex')),
    biber: Boolean(resolveTool('biber')),
    synctex: Boolean(resolveTool('synctex')),
    pdftoppm: Boolean(resolveTool('pdftoppm')),
    gs: Boolean(resolveTool('gs') || resolveTool('mgs')),
  };
}

function buildToolEnv(projectRoot) {
  const env = { ...process.env };
  const extraPaths = [];
  if (MIKTEX_BIN) extraPaths.push(MIKTEX_BIN);
  for (const d of EXTRA_LINUX_BINS) extraPaths.push(d);
  if (extraPaths.length) {
    env.PATH = `${extraPaths.join(path.delimiter)}${path.delimiter}${env.PATH || ''}`;
  }
  env.BIBINPUTS = `${projectRoot}${path.delimiter}${env.BIBINPUTS || ''}`;
  env.BSTINPUTS = `${projectRoot}${path.delimiter}${env.BSTINPUTS || ''}`;
  env.TEXINPUTS = `${projectRoot}${path.delimiter}${env.TEXINPUTS || ''}`;
  env.openout_any = 'p';
  env.openin_any = 'p';
  return env;
}

function readPngDimensions(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(24);
    fs.readSync(fd, buf, 0, 24, 0);
    fs.closeSync(fd);
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
  } catch (_) {}
  return { width: 1200, height: 1600 };
}

function parseLatexLogs(logText, defaultFile = 'main.tex') {
  const errors = [];
  const warnings = [];
  const info = [];
  const seenErr = new Set();
  const seenWarn = new Set();
  const seenInfo = new Set();
  const lines = String(logText || '').replace(/\r\n/g, '\n').split('\n');

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    const fle = line.match(/^(?:\.\/|\.\\)?([^\s:()<>"]+\.(?:tex|sty|cls|bib|ltx)):(\d+):\s*(.+)$/);
    if (fle) {
      const file = toPosixRel(fle[1]);
      const lineNum = parseInt(fle[2], 10);
      let msg = fle[3].trim();
      if (i + 1 < lines.length && lines[i + 1].trim() && !lines[i + 1].startsWith('l.')) {
        const nextLine = lines[i + 1].trim();
        if (nextLine.length < 160 && !nextLine.startsWith('(')) msg = `${msg} ${nextLine}`;
      }
      const key = `${file}:${lineNum}:${msg}`;
      if (!seenErr.has(key)) {
        seenErr.add(key);
        errors.push({ file, line: lineNum, message: msg });
      }
      continue;
    }

    if (line.startsWith('! ') || line.startsWith('error:')) {
      const msg = line.replace(/^(! |error:\s*)/, '').trim();
      let lineNum = null;
      for (let j = i + 1; j < Math.min(i + 8, lines.length); j++) {
        const lm = lines[j].match(/^l\.(\d+)\b/);
        if (lm) { lineNum = parseInt(lm[1], 10); break; }
      }
      const key = `${defaultFile}:${lineNum || 0}:${msg}`;
      if (!seenErr.has(key)) {
        seenErr.add(key);
        errors.push({ file: toPosixRel(defaultFile), line: lineNum, message: msg });
      }
      continue;
    }

    const warnMatch = line.match(/^(LaTeX|Package\s+\S+|Class\s+\S+|BibTeX)\s+Warning:\s*(.+)$/);
    if (warnMatch) {
      let msg = `${warnMatch[1]}: ${warnMatch[2].trim()}`;
      if (i + 1 < lines.length && /^\s+/.test(lines[i + 1]) && lines[i + 1].trim()) {
        msg += ` ${lines[i + 1].trim()}`;
      }
      const lineMatch = msg.match(/on input line (\d+)/);
      const lineNum = lineMatch ? parseInt(lineMatch[1], 10) : null;
      const key = `${lineNum || 0}:${msg}`;
      if (!seenWarn.has(key)) {
        seenWarn.add(key);
        warnings.push({ file: toPosixRel(defaultFile), line: lineNum, message: msg });
      }
      continue;
    }

    const boxMatch = line.match(/^(Overfull|Underfull)\s+\\[hv]box.*at lines?\s+(\d+)/);
    if (boxMatch) {
      const lineNum = parseInt(boxMatch[2], 10);
      const key = `box:${lineNum}:${line.trim()}`;
      if (!seenInfo.has(key) && info.length < 60) {
        seenInfo.add(key);
        info.push({ file: toPosixRel(defaultFile), line: lineNum, message: line.trim() });
      }
    }
  }

  return { errors: errors.slice(0, 60), warnings: warnings.slice(0, 60), info: info.slice(0, 60) };
}

function computeWordCount(projectRoot, filesList) {
  let words = 0;
  let chars = 0;
  let headings = 0;
  let mathInline = 0;
  let mathDisplay = 0;
  let figures = 0;
  let tables = 0;
  let citations = 0;
  const perFile = [];

  for (const f of filesList) {
    if (f.isDir || f.ext !== '.tex') continue;
    let text = '';
    try { text = fs.readFileSync(safeResolveInProject(projectRoot, f.path), 'utf8'); } catch (_) { continue; }
    // Strip comments
    const noComments = text.replace(/(^|[^\\])%.*$/gm, '$1');
    // Extract document body if \begin{document} exists
    const docMatch = noComments.match(/\\begin\{document\}([\s\S]*?)\\end\{document\}/);
    const body = docMatch ? docMatch[1] : noComments;

    const hCount = (body.match(/\\(?:part|chapter|(?:sub)*section|paragraph|frametitle)\*?\s*(?:\[[^\]]*\])?\s*\{/g) || []).length;
    const figCount = (body.match(/\\begin\{figure\*?\}/g) || []).length;
    const tabCount = (body.match(/\\begin\{table\*?\}/g) || []).length;
    const citeCount = (body.match(/\\cite[a-z]*\*?(?:\[[^\]]*\])*\{[^}]+\}/g) || []).length;
    const dispMathCount =
      (body.match(/\\\[[\s\S]*?\\\]/g) || []).length +
      (body.match(/\$\$[\s\S]*?\$\$/g) || []).length +
      (body.match(/\\begin\{(?:equation|align|gather|multline|eqnarray)\*?\}/g) || []).length;

    let stripped = body
      .replace(/\\begin\{(?:equation|align|gather|multline|eqnarray)\*?\}[\s\S]*?\\end\{(?:equation|align|gather|multline|eqnarray)\*?\}/g, ' ')
      .replace(/\\\[[\s\S]*?\\\]/g, ' ')
      .replace(/\$\$[\s\S]*?\$\$/g, ' ');

    const inlMathCount = (stripped.match(/(?<!\\)\$[^$\n]+(?<!\\)\$/g) || []).length;
    stripped = stripped
      .replace(/(?<!\\)\$[^$\n]+(?<!\\)\$/g, ' ')
      .replace(/\\(?:begin|end)\{[^}]*\}/g, ' ')
      .replace(/\\(?:label|ref|eqref|pageref|cite[a-z]*|usepackage|documentclass|bibliographystyle|bibliography|includegraphics|input|include|vspace|hspace)\*?(?:\[[^\]]*\])*\{[^}]*\}/g, ' ')
      .replace(/\\[a-zA-Z@]+\*?(?:\[[^\]]*\])?/g, ' ')
      .replace(/[{}~\\]/g, ' ');

    const fileWords = (stripped.match(/[A-Za-zÀ-ÖØ-öø-ÿ0-9]+(?:['’-][A-Za-zÀ-ÖØ-öø-ÿ0-9]+)*/g) || []).length;
    const fileChars = stripped.replace(/\s+/g, '').length;

    words += fileWords;
    chars += fileChars;
    headings += hCount;
    mathInline += inlMathCount;
    mathDisplay += dispMathCount;
    figures += figCount;
    tables += tabCount;
    citations += citeCount;
    perFile.push({ file: f.path, words: fileWords, headings: hCount });
  }

  return { words, chars, headings, mathInline, mathDisplay, figures, tables, citations, perFile };
}

class LatexCompiler {
  constructor() {
    this.lastCompileByProject = new Map();
    this.runningProcs = new Map(); // projectId -> { child, aborted }
    this.synctexStore = new SynctexCacheAndLimiter();
    this.compiledSnapshots = new Map(); // projectId -> { buildId, timestamp, files: Map<rel, text> }
  }

  _captureTexSnapshot(projectRoot) {
    const snap = new Map();
    const walk = (dir, depth = 0) => {
      if (depth > 5) return;
      let entries = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
      for (const e of entries) {
        if (e.name === BUILD_DIR_NAME || e.name === '.git' || e.name === 'node_modules') continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full, depth + 1);
        else if (e.isFile() && /\.(?:tex|ltx)$/i.test(e.name)) {
          try {
            const st = fs.statSync(full);
            if (st.size <= 300 * 1024) {
              snap.set(toPosixRel(path.relative(projectRoot, full)), fs.readFileSync(full, 'utf8'));
            }
          } catch (_) {}
        }
      }
    };
    walk(projectRoot, 0);
    return snap;
  }

  hasSynctexFile(projectRoot, mainFile) {
    const buildDir = this.getBuildDir(projectRoot);
    const stem = this.getMainStem(mainFile);
    return (
      fs.existsSync(path.join(buildDir, `${stem}.synctex.gz`)) ||
      fs.existsSync(path.join(buildDir, `${stem}.synctex`))
    );
  }

  getBuildDir(projectRoot) {
    return path.join(path.resolve(projectRoot), BUILD_DIR_NAME);
  }

  getPagesDir(projectRoot) {
    return path.join(this.getBuildDir(projectRoot), 'pages');
  }

  getMainStem(mainFile) {
    return path.basename(mainFile, path.extname(mainFile));
  }

  getBuildPdfPath(projectRoot, mainFile) {
    return path.join(this.getBuildDir(projectRoot), `${this.getMainStem(mainFile)}.pdf`);
  }

  getRootPdfPath(projectRoot, mainFile) {
    return path.join(path.resolve(projectRoot), `${this.getMainStem(mainFile)}.pdf`);
  }

  getLastResult(projectId) {
    return this.lastCompileByProject.get(projectId) || null;
  }

  stopCompile(projectId) {
    const entry = this.runningProcs.get(projectId);
    if (!entry) return { stopped: false };
    entry.aborted = true;
    try {
      entry.child.kill('SIGTERM');
    } catch (_) {}
    this.runningProcs.delete(projectId);
    return { stopped: true };
  }

  clearCache(projectRoot) {
    const buildDir = this.getBuildDir(projectRoot);
    if (fs.existsSync(buildDir)) {
      fs.rmSync(buildDir, { recursive: true, force: true });
    }
    return { cleared: true };
  }

  listOutputFiles(projectRoot) {
    const buildDir = this.getBuildDir(projectRoot);
    if (!fs.existsSync(buildDir)) return [];
    const results = [];
    for (const entry of fs.readdirSync(buildDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const full = path.join(buildDir, entry.name);
      let size = 0;
      let mtimeMs = 0;
      try {
        const st = fs.statSync(full);
        size = st.size;
        mtimeMs = st.mtimeMs;
      } catch (_) {}
      results.push({ name: entry.name, size, mtimeMs, fullPath: full });
    }
    return results.sort((a, b) => a.name.localeCompare(b.name));
  }

  _runTrackedProcess(projectId, cmd, args, { cwd, env, timeoutMs = 120000 }) {
    return new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      let settled = false;

      const child = spawn(cmd, args, { cwd, env, windowsHide: true });
      const tracker = { child, aborted: false };
      if (projectId) this.runningProcs.set(projectId, tracker);

      const timer = setTimeout(() => {
        timedOut = true;
        try { child.kill('SIGTERM'); } catch (_) {}
      }, timeoutMs);

      child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
      child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
      child.on('error', (err) => {
        clearTimeout(timer);
        if (projectId && this.runningProcs.get(projectId) === tracker) this.runningProcs.delete(projectId);
        if (!settled) {
          settled = true;
          resolve({ code: -1, stdout, stderr: `${stderr}\n${err.message}`, timedOut, aborted: tracker.aborted });
        }
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (projectId && this.runningProcs.get(projectId) === tracker) this.runningProcs.delete(projectId);
        if (!settled) {
          settled = true;
          resolve({ code: code === null ? -1 : code, stdout, stderr, timedOut, aborted: tracker.aborted });
        }
      });
    });
  }

  getRenderedPagesMeta(projectRoot) {
    const pagesDir = this.getPagesDir(projectRoot);
    if (!fs.existsSync(pagesDir)) return [];
    const pngs = fs
      .readdirSync(pagesDir)
      .filter((f) => /^page-\d+\.png$/i.test(f))
      .sort((a, b) => parseInt(a.match(/\d+/)[0], 10) - parseInt(b.match(/\d+/)[0], 10));
    return pngs.map((file, idx) => {
      const { width, height } = readPngDimensions(path.join(pagesDir, file));
      return {
        page: idx + 1,
        file,
        widthPx: width,
        heightPx: height,
        widthPt: Number(((width * 72) / RENDER_DPI).toFixed(2)),
        heightPt: Number(((height * 72) / RENDER_DPI).toFixed(2)),
        dpi: RENDER_DPI,
      };
    });
  }

  readRenderedPageBase64(projectRoot, pageNum) {
    const pages = this.getRenderedPagesMeta(projectRoot);
    const meta = pages.find((p) => p.page === Number(pageNum));
    if (!meta) return null;
    const full = path.join(this.getPagesDir(projectRoot), meta.file);
    if (!fs.existsSync(full)) return null;
    return {
      ...meta,
      dataUrl: `data:image/png;base64,${fs.readFileSync(full).toString('base64')}`,
    };
  }

  async _renderPdfToPngs(projectId, buildPdf, pagesDir, projectRoot, env) {
    for (const f of fs.readdirSync(pagesDir)) {
      if (/^page-\d+\.png$/i.test(f)) {
        try { fs.unlinkSync(path.join(pagesDir, f)); } catch (_) {}
      }
    }

    const pdftoppmExe = resolveTool('pdftoppm');
    if (pdftoppmExe) {
      const r = await this._runTrackedProcess(
        projectId,
        pdftoppmExe,
        ['-png', '-r', String(RENDER_DPI), buildPdf, path.join(pagesDir, 'page')],
        { cwd: projectRoot, env, timeoutMs: 60000 }
      );
      if (r.code === 0) return { ok: true, tool: 'pdftoppm', log: r.stderr };
    }

    const gsExe = resolveTool('gs') || resolveTool('mgs');
    if (gsExe) {
      const r = await this._runTrackedProcess(
        projectId,
        gsExe,
        ['-q', '-dNOPAUSE', '-dBATCH', '-sDEVICE=png16m', `-r${RENDER_DPI}`, `-sOutputFile=${path.join(pagesDir, 'page-%03d.png')}`, buildPdf],
        { cwd: projectRoot, env, timeoutMs: 60000 }
      );
      if (r.code === 0) return { ok: true, tool: 'gs', log: r.stderr };
    }

    return {
      ok: false,
      tool: null,
      log: 'Aucun outil de rendu PDF->PNG détecté (installez poppler-utils ou ghostscript).',
    };
  }

  async compile(project, options = {}) {
    const startMs = Date.now();
    const projectRoot = path.resolve(project.path);
    const mainFile = toPosixRel(project.mainFile || 'main.tex');
    if (
      !mainFile
      || mainFile.startsWith('-')
      || /[{}\\\x00-\x1f\r\n]/.test(mainFile)
      || mainFile.split('/').some((seg) => !seg || seg === '..' || seg.startsWith('-'))
    ) {
      return {
        ok: false, hasPdf: false, engine: project.engine || 'pdflatex', mainFile,
        durationMs: Date.now() - startMs,
        errors: [{ file: mainFile, line: 1, message: 'Chemin de fichier principal invalide.' }],
        warnings: [], info: [], pageCount: 0, pages: [], pdfPath: null, logTail: 'Invalid mainFile', timestamp: Date.now(),
      };
    }
    let engine = project.engine || 'pdflatex';
    const draftMode = Boolean(options.draftMode);
    const haltOnError = Boolean(options.haltOnError);
    const fromScratch = Boolean(options.fromScratch);
    const fullMain = safeResolveInProject(projectRoot, mainFile);

    if (fromScratch) {
      this.clearCache(projectRoot);
    }

    if (!fs.existsSync(fullMain)) {
      const res = {
        ok: false,
        hasPdf: false,
        engine,
        mainFile,
        durationMs: Date.now() - startMs,
        errors: [{ file: mainFile, line: 1, message: `Fichier principal introuvable : ${mainFile}` }],
        warnings: [],
        info: [],
        pageCount: 0,
        pages: [],
        pdfPath: null,
        logTail: `Fichier introuvable : ${fullMain}`,
        timestamp: Date.now(),
      };
      this.lastCompileByProject.set(project.id, res);
      return res;
    }

    let compilerExe = resolveTool(engine);
    if (!compilerExe) {
      for (const fallback of ['pdflatex', 'tectonic', 'xelatex', 'lualatex', 'latexmk']) {
        const found = resolveTool(fallback);
        if (found) { engine = fallback; compilerExe = found; break; }
      }
    }

    if (!compilerExe) {
      const installHint = IS_WIN
        ? 'Installez MiKTeX ou TeX Live sur cette machine.'
        : 'Aucun compilateur LaTeX installé dans ce devbox Linux. Exécutez setup-remote.sh.';
      const res = {
        ok: false, hasPdf: false, engine, mainFile, durationMs: Date.now() - startMs,
        errors: [{ file: mainFile, line: 1, message: installHint }],
        warnings: [], info: [], pageCount: 0, pages: [], pdfPath: null, logTail: installHint, timestamp: Date.now(),
      };
      this.lastCompileByProject.set(project.id, res);
      return res;
    }

    const buildDir = this.getBuildDir(projectRoot);
    const pagesDir = this.getPagesDir(projectRoot);
    fs.mkdirSync(buildDir, { recursive: true });
    fs.mkdirSync(pagesDir, { recursive: true });

    const env = buildToolEnv(projectRoot);
    const stem = this.getMainStem(mainFile);
    const buildPdf = this.getBuildPdfPath(projectRoot, mainFile);
    let combinedOut = '';
    let exitCode = 0;
    let timedOut = false;
    let aborted = false;

    if (engine === 'tectonic') {
      const r = await this._runTrackedProcess(
        project.id,
        compilerExe,
        ['-X', 'compile', mainFile, '--synctex', '--outdir', BUILD_DIR_NAME, '--keep-logs'],
        { cwd: projectRoot, env, timeoutMs: 180000 }
      );
      combinedOut += `${r.stdout}\n${r.stderr}`;
      exitCode = r.code; timedOut = r.timedOut; aborted = r.aborted;
    } else if (engine === 'latexmk') {
      const lmArgs = ['-pdf', '-no-shell-escape', '-interaction=nonstopmode', '-file-line-error', '-synctex=1', `-outdir=${BUILD_DIR_NAME}`];
      if (haltOnError) lmArgs.push('-halt-on-error');
      lmArgs.push(mainFile);
      const r = await this._runTrackedProcess(project.id, compilerExe, lmArgs, { cwd: projectRoot, env, timeoutMs: 150000 });
      combinedOut += `${r.stdout}\n${r.stderr}`;
      exitCode = r.code; timedOut = r.timedOut; aborted = r.aborted;
    } else {
      const args = ['-no-shell-escape', '-no-parse-first-line', '-interaction=nonstopmode', '-file-line-error', '-synctex=1', `-output-directory=${BUILD_DIR_NAME}`];
      if (haltOnError) args.push('-halt-on-error');
      if (draftMode) {
        args.push(`\\PassOptionsToPackage{draft}{graphicx}\\input{${mainFile}}`);
      } else {
        args.push(mainFile);
      }

      const auxPathPre = path.join(buildDir, `${stem}.aux`);
      const auxExistedBefore = fs.existsSync(auxPathPre);

      const pass1 = await this._runTrackedProcess(project.id, compilerExe, args, { cwd: projectRoot, env, timeoutMs: 120000 });
      combinedOut += pass1.stdout + '\n' + pass1.stderr;
      exitCode = pass1.code; timedOut = pass1.timedOut; aborted = pass1.aborted;

      if (!draftMode && !timedOut && !aborted) {
        const auxPath = path.join(buildDir, `${stem}.aux`);
        const bcfPath = path.join(buildDir, `${stem}.bcf`);
        let ranBib = false;

        const biberExe = resolveTool('biber');
        const bibtexExe = resolveTool('bibtex');

        if (biberExe && fs.existsSync(bcfPath)) {
          const bRes = await this._runTrackedProcess(
            project.id,
            biberExe,
            ['--noconf', `--input-directory=${BUILD_DIR_NAME}`, `--output-directory=${BUILD_DIR_NAME}`, stem],
            { cwd: projectRoot, env, timeoutMs: 45000 }
          );
          combinedOut += `\n--- biber ---\n${bRes.stdout}\n${bRes.stderr}`;
          ranBib = true;
          aborted = bRes.aborted;
        } else if (bibtexExe && fs.existsSync(auxPath)) {
          try {
            const auxText = fs.readFileSync(auxPath, 'utf8');
            if (/\\bibdata\{/.test(auxText) && /\\citation\{/.test(auxText)) {
              const bibRes = await this._runTrackedProcess(project.id, bibtexExe, [path.join(BUILD_DIR_NAME, stem)], {
                cwd: projectRoot, env, timeoutMs: 45000,
              });
              combinedOut += `\n--- bibtex ---\n${bibRes.stdout}\n${bibRes.stderr}`;
              ranBib = true;
              aborted = bibRes.aborted;
            }
          } catch (_) {}
        }

        const logFilePath = path.join(buildDir, `${stem}.log`);
        let logContent = '';
        try { if (fs.existsSync(logFilePath)) logContent = fs.readFileSync(logFilePath, 'utf8'); } catch (_) {}

        let needsTikzPass = false;
        if (!auxExistedBefore && fs.existsSync(auxPath)) {
          try {
            const auxAfter = fs.readFileSync(auxPath, 'utf8');
            if (/\\pgfsyspdfmark|\\newlabel/.test(auxAfter)) needsTikzPass = true;
          } catch (_) {}
        }

        const needsRerun =
          ranBib ||
          needsTikzPass ||
          /Rerun to get (?:cross-references|outlines|[^.\n]+) right|Label\(s\) may have changed|There were undefined references|Citation .* undefined|Please \(re\)run/i.test(
            logContent + combinedOut
          );

        if (!aborted && needsRerun && fs.existsSync(buildPdf)) {
          const pass2 = await this._runTrackedProcess(project.id, compilerExe, args, { cwd: projectRoot, env, timeoutMs: 120000 });
          combinedOut += `\n--- pass 2 ---\n${pass2.stdout}\n${pass2.stderr}`;
          exitCode = pass2.code; timedOut = pass2.timedOut; aborted = pass2.aborted;

          if (ranBib && !timedOut && !aborted) {
            const pass3 = await this._runTrackedProcess(project.id, compilerExe, args, { cwd: projectRoot, env, timeoutMs: 120000 });
            combinedOut += `\n--- pass 3 ---\n${pass3.stdout}\n${pass3.stderr}`;
            exitCode = pass3.code; timedOut = pass3.timedOut; aborted = pass3.aborted;
          }
        }
      }
    }

    const logPath = path.join(buildDir, `${stem}.log`);
    let fullLog = combinedOut;
    try { if (fs.existsSync(logPath)) fullLog = fs.readFileSync(logPath, 'utf8'); } catch (_) {}

    const { errors, warnings, info } = parseLatexLogs(`${combinedOut}\n${fullLog}`, mainFile);
    if (aborted) {
      errors.unshift({ file: mainFile, line: null, message: 'Compilation arrêtée par l’utilisateur.' });
    } else if (timedOut) {
      errors.unshift({ file: mainFile, line: null, message: 'La compilation a dépassé le délai limite (timeout).' });
    }

    const pdfExists = fs.existsSync(buildPdf);
    let pages = [];
    if (pdfExists && !aborted) {
      const renderInfo = await this._renderPdfToPngs(project.id, buildPdf, pagesDir, projectRoot, env);
      if (!renderInfo.ok && renderInfo.log) {
        warnings.push({ file: mainFile, line: null, message: renderInfo.log });
      }
      pages = this.getRenderedPagesMeta(projectRoot);
    }

    const logTail = String(combinedOut || fullLog).replace(/\r\n/g, '\n').split('\n').slice(-150).join('\n');
    const buildId = `bld_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const hasSynctex = pdfExists && this.hasSynctexFile(projectRoot, mainFile);
    this.synctexStore.clearForProject(project.id);
    if (pdfExists) {
      this.compiledSnapshots.set(project.id, {
        buildId,
        timestamp: Date.now(),
        files: this._captureTexSnapshot(projectRoot),
      });
    }

    const result = {
      ok: pdfExists && exitCode === 0 && !timedOut && !aborted,
      hasPdf: pdfExists,
      hasSynctex,
      buildId,
      exitCode,
      engine,
      draftMode,
      mainFile,
      durationMs: Date.now() - startMs,
      errors,
      warnings,
      info,
      pageCount: pages.length,
      pages,
      outputFiles: this.listOutputFiles(projectRoot).map((f) => ({ name: f.name, size: f.size })),
      pdfPath: pdfExists ? buildPdf : null,
      logTail,
      timestamp: Date.now(),
    };
    this.lastCompileByProject.set(project.id, result);
    return result;
  }

  async synctexInverse(project, page, xPt, yPt, options = {}) {
    if (!this.synctexStore.checkRateLimit(project.id)) {
      return { found: false, errorCode: 'RATE_LIMITED', reason: 'Trop de requêtes SyncTeX. Patientez un instant.' };
    }
    const synctexExe = resolveTool('synctex');
    if (!synctexExe) {
      return { found: false, errorCode: 'NO_SYNCTEX_DATA', reason: 'Outil synctex non installé.' };
    }
    const pageNum = parseInt(page, 10);
    const x = Number(xPt);
    const y = Number(yPt);
    if (!Number.isFinite(pageNum) || pageNum < 1 || !Number.isFinite(x) || !Number.isFinite(y)) {
      return { found: false, errorCode: 'NO_MATCH', reason: 'Coordonnées PDF invalides.' };
    }

    const projectRoot = path.resolve(project.path);
    const mainFile = toPosixRel(project.mainFile || 'main.tex');
    if (
      !mainFile
      || mainFile.startsWith('-')
      || /[{}\\\x00-\x1f\r\n]/.test(mainFile)
      || mainFile.split('/').some((seg) => !seg || seg === '..' || seg.startsWith('-'))
    ) {
      return {
        ok: false, hasPdf: false, engine: project.engine || 'pdflatex', mainFile,
        durationMs: Date.now() - startMs,
        errors: [{ file: mainFile, line: 1, message: 'Chemin de fichier principal invalide.' }],
        warnings: [], info: [], pageCount: 0, pages: [], pdfPath: null, logTail: 'Invalid mainFile', timestamp: Date.now(),
      };
    }
    const buildDir = this.getBuildDir(projectRoot);
    const buildPdf = this.getBuildPdfPath(projectRoot, mainFile);
    if (!fs.existsSync(buildPdf) || !this.hasSynctexFile(projectRoot, mainFile)) {
      return { found: false, errorCode: 'NO_SYNCTEX_DATA', reason: 'Aucune donnée SyncTeX. Recompilez le projet et réessayez.' };
    }

    const last = this.lastCompileByProject.get(project.id);
    const activeBuildId = (last && last.buildId) || 'disk';
    if (options.buildId && last && last.buildId && options.buildId !== last.buildId) {
      return { found: false, errorCode: 'STALE_BUILD', reason: 'Le PDF affiché correspond à une compilation précédente.', latestBuildId: last.buildId };
    }

    const cacheKey = `${project.id}:${activeBuildId}:edit:${pageNum}:${Math.round(x)}:${Math.round(y)}`;
    let baseHit = this.synctexStore.get(cacheKey);
    if (!baseHit) {
      const r = await this._runTrackedProcess(
        null,
        synctexExe,
        ['edit', '-o', `${pageNum}:${x.toFixed(2)}:${y.toFixed(2)}:${buildPdf}`, '-d', buildDir],
        { cwd: projectRoot, env: buildToolEnv(projectRoot), timeoutMs: 5000 }
      );
      if (r.timedOut) {
        return { found: false, errorCode: 'TIMEOUT', reason: 'Délai SyncTeX dépassé.' };
      }
      const parsed = parseSynctexEditOutput(r.stdout);
      if (!parsed) {
        baseHit = { found: false, errorCode: 'NO_MATCH', reason: 'Aucune source correspondante trouvée.' };
      } else {
        const norm = normalizeSynctexPath(parsed.input, projectRoot, buildDir);
        if (!norm.ok) {
          const bibFile = norm.isBibGenerated ? findFirstBibFile(projectRoot) : null;
          baseHit = {
            found: false,
            errorCode: norm.errorCode === 'OUTSIDE_PROJECT' ? 'GENERATED_FILE' : norm.errorCode,
            isBibGenerated: Boolean(norm.isBibGenerated),
            bibFile,
            reason: norm.isBibGenerated
              ? 'Cette position provient de la bibliographie générée (.bbl).'
              : 'Cette position provient d’un fichier généré ou externe et ne peut pas être éditée ici.',
          };
        } else {
          baseHit = {
            found: true,
            buildId: activeBuildId,
            file: norm.file,
            fullPath: norm.fullPath,
            line: parsed.line,
            column: parsed.column,
          };
        }
      }
      this.synctexStore.set(cacheKey, baseHit);
    }

    if (!baseHit.found) return { ...baseHit };
    if (!fs.existsSync(baseHit.fullPath)) {
      return {
        found: false,
        errorCode: 'FILE_NOT_FOUND',
        file: baseHit.file,
        reason: `Le fichier « ${baseHit.file} » a été supprimé ou renommé depuis la dernière compilation.`,
      };
    }

    let finalLine = baseHit.line;
    let outOfDate = Boolean(options.dirty);
    const snap = this.compiledSnapshots.get(project.id);
    if (snap && snap.files && snap.files.has(baseHit.file)) {
      try {
        const currentText = typeof options.currentText === 'string' && options.currentFile === baseHit.file
          ? options.currentText
          : fs.readFileSync(baseHit.fullPath, 'utf8');
        const mapped = mapLineThroughDiff(snap.files.get(baseHit.file), currentText, baseHit.line);
        finalLine = mapped.line;
        if (mapped.outOfDate) outOfDate = true;
      } catch (_) {}
    }

    return {
      found: true,
      buildId: activeBuildId,
      file: baseHit.file,
      line: finalLine,
      column: baseHit.column,
      outOfDate,
    };
  }

  async synctexForward(project, relFile, line, column = 0, options = {}) {
    if (!this.synctexStore.checkRateLimit(project.id)) {
      return { found: false, errorCode: 'RATE_LIMITED', reason: 'Trop de requêtes SyncTeX.' };
    }
    const synctexExe = resolveTool('synctex');
    if (!synctexExe) {
      return { found: false, errorCode: 'NO_SYNCTEX_DATA', reason: 'Outil synctex non installé.' };
    }
    const projectRoot = path.resolve(project.path);
    const mainFile = toPosixRel(project.mainFile || 'main.tex');
    if (
      !mainFile
      || mainFile.startsWith('-')
      || /[{}\\\x00-\x1f\r\n]/.test(mainFile)
      || mainFile.split('/').some((seg) => !seg || seg === '..' || seg.startsWith('-'))
    ) {
      return {
        ok: false, hasPdf: false, engine: project.engine || 'pdflatex', mainFile,
        durationMs: Date.now() - startMs,
        errors: [{ file: mainFile, line: 1, message: 'Chemin de fichier principal invalide.' }],
        warnings: [], info: [], pageCount: 0, pages: [], pdfPath: null, logTail: 'Invalid mainFile', timestamp: Date.now(),
      };
    }
    const buildDir = this.getBuildDir(projectRoot);
    const buildPdf = this.getBuildPdfPath(projectRoot, mainFile);
    if (!fs.existsSync(buildPdf) || !this.hasSynctexFile(projectRoot, mainFile)) {
      return { found: false, errorCode: 'NO_SYNCTEX_DATA', reason: 'Aucune donnée SyncTeX. Recompilez le projet et réessayez.' };
    }

    const last = this.lastCompileByProject.get(project.id);
    const activeBuildId = (last && last.buildId) || 'disk';
    if (options.buildId && last && last.buildId && options.buildId !== last.buildId) {
      return { found: false, errorCode: 'STALE_BUILD', reason: 'Le PDF affiché correspond à une compilation précédente.' };
    }

    let fullTex;
    try {
      fullTex = safeResolveInProject(projectRoot, relFile);
    } catch (_) {
      return { found: false, errorCode: 'FILE_NOT_FOUND', reason: 'Chemin source invalide.' };
    }
    const lineNum = Math.max(1, parseInt(line, 10) || 1);
    const colNum = Math.max(0, parseInt(column, 10) || 0);
    const cacheKey = `${project.id}:${activeBuildId}:view:${toPosixRel(relFile)}:${lineNum}:${colNum}`;
    const cached = this.synctexStore.get(cacheKey);
    if (cached) return { ...cached };

    const r = await this._runTrackedProcess(
      null,
      synctexExe,
      ['view', '-i', `${lineNum}:${colNum}:${fullTex}`, '-o', buildPdf, '-d', buildDir],
      { cwd: projectRoot, env: buildToolEnv(projectRoot), timeoutMs: 5000 }
    );
    if (r.timedOut) {
      return { found: false, errorCode: 'TIMEOUT', reason: 'Délai SyncTeX dépassé.' };
    }
    const parsed = parseSynctexViewOutput(r.stdout);
    if (!parsed) {
      const miss = { found: false, errorCode: 'NO_MATCH', reason: 'Position introuvable dans le PDF.' };
      this.synctexStore.set(cacheKey, miss);
      return miss;
    }
    const hit = {
      found: true,
      buildId: activeBuildId,
      page: parsed.page,
      x: parsed.x,
      y: parsed.y,
      width: parsed.width,
      height: parsed.height,
      xPt: parsed.x,
      yPt: parsed.y,
      wPt: parsed.width,
      hPt: parsed.height,
    };
    this.synctexStore.set(cacheKey, hit);
    return hit;
  }
}

module.exports = {
  LatexCompiler,
  parseLatexLogs,
  computeWordCount,
  detectEnvironment,
  MIKTEX_BIN,
  BUILD_DIR_NAME,
  RENDER_DPI,
};
