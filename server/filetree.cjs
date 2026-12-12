'use strict';

const MAX_NAME_LEN = 150;
const MAX_TREE_DEPTH = 20;

const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function naturalCompare(a, b) {
  return naturalCollator.compare(String(a || ''), String(b || ''));
}

function sortTreeNodes(nodes) {
  return [...nodes].sort((a, b) => {
    if (Boolean(a.isDir) !== Boolean(b.isDir)) return a.isDir ? -1 : 1;
    return naturalCompare(a.name, b.name);
  });
}

function validateEntityName(rawName, siblingNames = [], { excludeName = '' } = {}) {
  if (typeof rawName !== 'string' || rawName.length === 0 || rawName.trim().length === 0) {
    return { ok: false, code: 'EMPTY', message: 'File name cannot be empty.', messageFr: 'Le nom ne peut pas être vide.' };
  }
  if (rawName !== rawName.trim()) {
    return { ok: false, code: 'INVALID_CHARS', message: 'File name contains invalid characters.', messageFr: 'Le nom ne peut pas commencer ni finir par un espace.' };
  }
  if (rawName.length > MAX_NAME_LEN) {
    return { ok: false, code: 'TOO_LONG', message: 'File name is too long.', messageFr: 'Le nom est trop long (max 150 caractères).' };
  }
  if (rawName === '.' || rawName === '..' || /[/\\\x00-\x1F\x7F]/.test(rawName)) {
    return { ok: false, code: 'INVALID_CHARS', message: 'File name contains invalid characters.', messageFr: 'Le nom contient des caractères non autorisés.' };
  }
  const lower = rawName.toLowerCase();
  const excl = String(excludeName || '').toLowerCase();
  for (const sib of siblingNames) {
    const s = String(sib || '').toLowerCase();
    if (s && s !== excl && s === lower) {
      return {
        ok: false,
        code: 'DUPLICATE',
        message: 'A file or folder with this name already exists in this folder.',
        messageFr: 'Un fichier ou dossier avec ce nom existe déjà dans ce dossier.',
      };
    }
  }
  return { ok: true, name: rawName };
}

function normalizePosix(p) {
  return String(p || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\/+/g, '/');
}

function parentFolderOf(relPath) {
  const norm = normalizePosix(relPath);
  const idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.slice(0, idx) : '';
}

function canMoveNode(sourcePath, targetFolderPath, { isDir = false, maxDepth = MAX_TREE_DEPTH } = {}) {
  const src = normalizePosix(sourcePath);
  const dst = normalizePosix(targetFolderPath);
  if (!src || src.includes('..') || dst.includes('..')) {
    return { ok: false, code: 'INVALID_PATH' };
  }
  const srcParent = parentFolderOf(src);
  if (srcParent.toLowerCase() === dst.toLowerCase()) {
    return { ok: false, code: 'NO_OP' };
  }
  if (isDir) {
    const srcLower = src.toLowerCase();
    const dstLower = dst.toLowerCase();
    if (dstLower === srcLower || dstLower.startsWith(`${srcLower}/`)) {
      return { ok: false, code: 'CYCLE', message: 'Cannot move a folder into itself or its subfolder.' };
    }
  }
  const dstDepth = dst ? dst.split('/').length : 0;
  if (dstDepth + 1 > maxDepth) {
    return { ok: false, code: 'MAX_DEPTH', message: `Maximum folder nesting depth (${maxDepth}) exceeded.` };
  }
  const baseName = src.split('/').pop();
  const destPath = dst ? `${dst}/${baseName}` : baseName;
  return { ok: true, destPath };
}

function buildNestedTree(flatItems = [], mainFile = '') {
  const mainNorm = normalizePosix(mainFile).toLowerCase();
  const root = { name: '', path: '', isDir: true, children: [], _dirMap: new Map() };

  const ensureDir = (dirPath) => {
    const norm = normalizePosix(dirPath);
    if (!norm) return root;
    const parts = norm.split('/');
    let cur = root;
    let acc = '';
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      const key = part.toLowerCase();
      if (!cur._dirMap.has(key)) {
        const node = { name: part, path: acc, isDir: true, children: [], _dirMap: new Map() };
        cur._dirMap.set(key, node);
        cur.children.push(node);
      }
      cur = cur._dirMap.get(key);
    }
    return cur;
  };

  for (const item of flatItems) {
    const p = normalizePosix(item.path);
    if (!p) continue;
    const base = p.split('/').pop();
    if (base === '.gitkeep') {
      const parent = parentFolderOf(p);
      if (parent) ensureDir(parent);
      continue;
    }
    if (item.isDir) {
      ensureDir(p);
    } else {
      const parent = ensureDir(parentFolderOf(p));
      const ext = (item.ext || (base.includes('.') ? '.' + base.split('.').pop() : '')).toLowerCase();
      parent.children.push({
        ...item,
        name: base,
        path: p,
        isDir: false,
        ext,
        isMain: p.toLowerCase() === mainNorm,
      });
    }
  }

  const finalize = (node) => {
    delete node._dirMap;
    node.children = sortTreeNodes(node.children);
    for (const c of node.children) {
      if (c.isDir) finalize(c);
    }
    return node;
  };

  return finalize(root);
}

function flattenSortedTree(treeRoot, out = []) {
  for (const c of treeRoot.children || []) {
    out.push(c);
    if (c.isDir) flattenSortedTree(c, out);
  }
  return out;
}

module.exports = {
  MAX_NAME_LEN,
  MAX_TREE_DEPTH,
  naturalCompare,
  sortTreeNodes,
  validateEntityName,
  parentFolderOf,
  canMoveNode,
  buildNestedTree,
  flattenSortedTree,
};
