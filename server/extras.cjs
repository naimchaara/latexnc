'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { safeResolveInProject, toPosixRel } = require('./projects.cjs');

const DEFAULT_SETTINGS = {
  lang: 'fr',
  overallTheme: 'system', // system | dark | light
  editorTheme: 'default', // default | monokai | solarized | nord | dracula | light
  fontSize: 13,
  lineHeight: 'normal', // compact | normal | wide
  wordWrap: false,
  autocomplete: true,
  autoClose: true,
  codeCheck: true,
  spellCheck: false,
  autoCompile: true,
  draftMode: false,
  haltOnError: false,
  sidebarWidth: 220,
  splitRatio: 0.5,
};

function computeLineDiff(oldText, newText) {
  const a = String(oldText || '').replace(/\r\n/g, '\n').split('\n');
  const b = String(newText || '').replace(/\r\n/g, '\n').split('\n');
  const maxLen = 600;
  const aLim = a.slice(0, maxLen);
  const bLim = b.slice(0, maxLen);

  // Simple Myers/LCS DP on bounded lines
  const m = aLim.length;
  const n = bLim.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (aLim[i] === bLim[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
    }
  }

  const ops = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (aLim[i] === bLim[j]) {
      ops.push({ type: 'eq', oldLine: i + 1, newLine: j + 1, text: aLim[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: 'del', oldLine: i + 1, text: aLim[i] });
      i++;
    } else {
      ops.push({ type: 'add', newLine: j + 1, text: bLim[j] });
      j++;
    }
  }
  while (i < m) { ops.push({ type: 'del', oldLine: i + 1, text: aLim[i] }); i++; }
  while (j < n) { ops.push({ type: 'add', newLine: j + 1, text: bLim[j] }); j++; }
  return ops;
}

class SettingsStore {
  constructor(dataDir) {
    this.file = path.join(path.resolve(dataDir), 'settings.json');
  }

  get() {
    try {
      if (fs.existsSync(this.file)) {
        return { ...DEFAULT_SETTINGS, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) };
      }
    } catch (_) {}
    return { ...DEFAULT_SETTINGS };
  }

  save(patch) {
    const merged = { ...this.get(), ...(patch || {}) };
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(merged, null, 2), 'utf8');
    return merged;
  }
}

class HistoryStore {
  constructor(dataDir) {
    this.baseDir = path.join(path.resolve(dataDir), 'history');
    fs.mkdirSync(this.baseDir, { recursive: true });
  }

  _projDir(projectId) {
    const d = path.join(this.baseDir, String(projectId).replace(/[^a-zA-Z0-9_-]/g, '_'));
    fs.mkdirSync(d, { recursive: true });
    return d;
  }

  _indexFile(projectId) {
    return path.join(this._projDir(projectId), 'index.json');
  }

  _loadIndex(projectId) {
    const f = this._indexFile(projectId);
    try {
      if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
    } catch (_) {}
    return [];
  }

  _saveIndex(projectId, list) {
    fs.writeFileSync(this._indexFile(projectId), JSON.stringify(list, null, 2), 'utf8');
  }

  recordSnapshot(projectId, projectRoot, filesList, { reason = 'save', label = '' } = {}) {
    const snapshotFiles = {};
    const hash = crypto.createHash('sha256');
    for (const f of filesList) {
      if (f.isDir || !f.isText || f.size > 300000) continue;
      try {
        const txt = fs.readFileSync(safeResolveInProject(projectRoot, f.path), 'utf8');
        snapshotFiles[f.path] = txt;
        hash.update(`${f.path}\0${txt}\0`);
      } catch (_) {}
    }
    const digest = hash.digest('hex');
    const index = this._loadIndex(projectId);
    if (index.length > 0 && index[0].digest === digest && !label) {
      return index[0];
    }

    const id = `v_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const snapPath = path.join(this._projDir(projectId), `${id}.json`);
    fs.writeFileSync(snapPath, JSON.stringify({ id, files: snapshotFiles }), 'utf8');

    const entry = {
      id,
      timestamp: Date.now(),
      reason,
      label: label || '',
      digest,
      fileCount: Object.keys(snapshotFiles).length,
      files: Object.keys(snapshotFiles),
    };
    index.unshift(entry);
    // Keep up to 60 unlabelled + all labelled snapshots
    while (index.length > 80) {
      const dropIdx = index.findIndex((x, idx) => idx >= 40 && !x.label);
      if (dropIdx === -1) break;
      const [removed] = index.splice(dropIdx, 1);
      try { fs.unlinkSync(path.join(this._projDir(projectId), `${removed.id}.json`)); } catch (_) {}
    }
    this._saveIndex(projectId, index);
    return entry;
  }

  list(projectId) {
    return this._loadIndex(projectId);
  }

  labelVersion(projectId, versionId, label) {
    const index = this._loadIndex(projectId);
    const item = index.find((v) => v.id === versionId);
    if (!item) throw new Error('Version introuvable.');
    item.label = String(label || '').trim();
    this._saveIndex(projectId, index);
    return item;
  }

  _readSnapshotFiles(projectId, versionId) {
    const p = path.join(this._projDir(projectId), `${versionId}.json`);
    if (!fs.existsSync(p)) throw new Error('Contenu de version introuvable.');
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
    return parsed.files || {};
  }

  diffAgainstCurrent(projectId, versionId, projectRoot, targetFile) {
    const snapFiles = this._readSnapshotFiles(projectId, versionId);
    const files = Object.keys(snapFiles);
    const chosen = targetFile && snapFiles[targetFile] !== undefined ? targetFile : files[0];
    if (!chosen) return { file: null, ops: [], files };

    let currentText = '';
    try {
      const full = safeResolveInProject(projectRoot, chosen);
      if (fs.existsSync(full)) currentText = fs.readFileSync(full, 'utf8');
    } catch (_) {}

    return {
      file: chosen,
      files,
      ops: computeLineDiff(snapFiles[chosen], currentText),
    };
  }

  restoreVersion(projectId, versionId, projectRoot, filesList = []) {
    const snapFiles = this._readSnapshotFiles(projectId, versionId);
    if (Array.isArray(filesList) && filesList.length > 0) {
      const dateStr = new Date().toLocaleString('fr-FR');
      this.recordSnapshot(projectId, projectRoot, filesList, {
        reason: 'pre-restore',
        label: `Avant restauration ${dateStr}`,
      });
    }
    let restored = 0;
    for (const [rel, content] of Object.entries(snapFiles)) {
      const full = safeResolveInProject(projectRoot, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content, 'utf8');
      restored++;
    }
    let removed = 0;
    for (const f of filesList || []) {
      if (!f || f.isDir || !f.isText || (f.size && f.size > 300000)) continue;
      if (snapFiles[f.path] === undefined) {
        try {
          const full = safeResolveInProject(projectRoot, f.path);
          if (fs.existsSync(full)) {
            fs.rmSync(full, { force: true });
            removed++;
          }
        } catch (_) {}
      }
    }
    return { restored, removed, files: Object.keys(snapFiles) };
  }
}

class CommentStore {
  constructor(dataDir) {
    this.baseDir = path.join(path.resolve(dataDir), 'comments');
    fs.mkdirSync(this.baseDir, { recursive: true });
  }

  _file(projectId) {
    return path.join(this.baseDir, `${String(projectId).replace(/[^a-zA-Z0-9_-]/g, '_')}.json`);
  }

  list(projectId) {
    const f = this._file(projectId);
    try {
      if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
    } catch (_) {}
    return [];
  }

  _save(projectId, items) {
    fs.writeFileSync(this._file(projectId), JSON.stringify(items, null, 2), 'utf8');
  }

  add(projectId, { file, line, quote = '', text, author = 'Vous' }) {
    const items = this.list(projectId);
    const item = {
      id: `cmt_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      file: toPosixRel(file || 'main.tex'),
      line: Number(line) || 1,
      quote: String(quote || '').slice(0, 120),
      text: String(text || '').trim(),
      author,
      createdAt: Date.now(),
      resolved: false,
      replies: [],
    };
    items.unshift(item);
    this._save(projectId, items);
    return items;
  }

  reply(projectId, commentId, text, author = 'Vous') {
    const items = this.list(projectId);
    const target = items.find((c) => c.id === commentId);
    if (!target) throw new Error('Commentaire introuvable.');
    target.replies.push({
      id: `rep_${Date.now()}`,
      text: String(text || '').trim(),
      author,
      createdAt: Date.now(),
    });
    this._save(projectId, items);
    return items;
  }

  toggleResolve(projectId, commentId) {
    const items = this.list(projectId);
    const target = items.find((c) => c.id === commentId);
    if (!target) throw new Error('Commentaire introuvable.');
    target.resolved = !target.resolved;
    this._save(projectId, items);
    return items;
  }

  remove(projectId, commentId) {
    const items = this.list(projectId).filter((c) => c.id !== commentId);
    this._save(projectId, items);
    return items;
  }
}

function searchProjectFiles(projectRoot, filesList, query, { regex = false, caseSensitive = false, wholeWord = false } = {}) {
  const q = String(query || '');
  if (!q) return { totalMatches: 0, groups: [] };

  let pattern;
  try {
    const src = regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const bounded = wholeWord ? `\\b(?:${src})\\b` : src;
    pattern = new RegExp(bounded, caseSensitive ? 'g' : 'gi');
  } catch (err) {
    throw new Error(`Expression régulière invalide : ${err.message}`);
  }

  let totalMatches = 0;
  const groups = [];
  for (const f of filesList) {
    if (f.isDir || !f.isText || f.size > 400000) continue;
    let text = '';
    try { text = fs.readFileSync(safeResolveInProject(projectRoot, f.path), 'utf8'); } catch (_) { continue; }
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    const matches = [];
    for (let i = 0; i < lines.length; i++) {
      pattern.lastIndex = 0;
      if (pattern.test(lines[i])) {
        matches.push({ line: i + 1, text: lines[i].trim().slice(0, 180) });
        totalMatches++;
        if (totalMatches >= 300) break;
      }
    }
    if (matches.length) groups.push({ file: f.path, matches });
    if (totalMatches >= 300) break;
  }
  return { totalMatches, groups };
}

function buildAutocompleteIndex(projectRoot, filesList) {
  const labels = new Set();
  const citations = new Set();
  const images = [];
  const texFiles = [];

  for (const f of filesList) {
    if (f.isDir) continue;
    if (f.isImage || f.ext === '.pdf') images.push(f.path);
    if (f.ext === '.tex') {
      texFiles.push(f.path);
      try {
        const txt = fs.readFileSync(safeResolveInProject(projectRoot, f.path), 'utf8');
        let m;
        const lblRe = /\\label\{([^}]+)\}/g;
        while ((m = lblRe.exec(txt)) !== null) labels.add(m[1].trim());
      } catch (_) {}
    } else if (f.ext === '.bib') {
      try {
        const txt = fs.readFileSync(safeResolveInProject(projectRoot, f.path), 'utf8');
        let m;
        const bibRe = /@[a-zA-Z]+\s*\{\s*([^,\s]+)\s*,/g;
        while ((m = bibRe.exec(txt)) !== null) citations.add(m[1].trim());
      } catch (_) {}
    }
  }

  return {
    labels: Array.from(labels).sort(),
    citations: Array.from(citations).sort(),
    images: images.sort(),
    texFiles: texFiles.sort(),
  };
}

module.exports = {
  DEFAULT_SETTINGS,
  computeLineDiff,
  SettingsStore,
  HistoryStore,
  CommentStore,
  searchProjectFiles,
  buildAutocompleteIndex,
};
