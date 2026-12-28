  // --- Create New Private Project (Owner) ---
  // Hardened GitHub Actions workflow: SHA-pinned actions, minimal permissions, zero shell injection
  function compileWorkflowYml() {
    return `name: Compile LaTeX PDF
on:
  push:
    branches: [ main ]
  workflow_dispatch:

permissions:
  contents: read

jobs:
  build:
    runs-on: ubuntu-latest
    permissions:
      contents: write
    steps:
      - uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683 # v4.2.2
        with:
          persist-credentials: true
      - name: Detect main tex safely
        id: detect
        run: |
          set -euo pipefail
          MAIN=""
          for f in main.tex rapport.tex presentation.tex paper.tex report.tex document.tex; do
            if [ -f "$f" ]; then MAIN="$f"; break; fi
          done
          if [ -z "$MAIN" ]; then
            MAIN=$(grep -rl --include="*.tex" "\\\\documentclass" . | head -n 1 | sed 's|^\\./||')
          fi
          MAIN="\${MAIN:-main.tex}"
          if [[ ! "$MAIN" =~ ^[A-Za-z0-9._/-]+$ ]] || [[ "$MAIN" == *".."* ]]; then
            echo "Invalid main tex filename" >&2
            exit 1
          fi
          echo "file=$MAIN" >> "$GITHUB_OUTPUT"
      - name: Compile PDF
        uses: xu-cheng/latex-action@e08c6f33b70f42d41e188504699e1a05a1b64234 # v3.2.0
        with:
          root_file: \${{ steps.detect.outputs.file }}
          latexmk_use_xelatex: false
          args: -pdf -latexoption="-file-line-error -interaction=nonstopmode -synctex=1"
          continue_on_error: true
      - name: Publish preview PDF to pdf-preview branch
        env:
          MAIN_TEX: \${{ steps.detect.outputs.file }}
        run: |
          set -euo pipefail
          STEM=$(basename -- "$MAIN_TEX" .tex)
          DIR=$(dirname -- "$MAIN_TEX")
          PDF="$DIR/$STEM.pdf"
          SYNCTEX="$DIR/$STEM.synctex.gz"
          LOG="$DIR/$STEM.log"
          if [ ! -f "$PDF" ]; then PDF=$(find . -maxdepth 2 -name "*.pdf" | head -n 1); fi
          if [ ! -f "$SYNCTEX" ]; then SYNCTEX=$(find . -maxdepth 2 -name "*.synctex.gz" | head -n 1); fi
          if [ ! -f "$LOG" ]; then LOG=$(find . -maxdepth 2 -name "*.log" | head -n 1); fi
          if [ -n "$PDF" ] && [ -f "$PDF" ] || [ -n "$LOG" ] && [ -f "$LOG" ]; then
            mkdir -p /tmp/pdfout
            if [ -n "$PDF" ] && [ -f "$PDF" ]; then cp "$PDF" /tmp/pdfout/preview.pdf; fi
            if [ -n "$SYNCTEX" ] && [ -f "$SYNCTEX" ]; then cp "$SYNCTEX" /tmp/pdfout/preview.synctex.gz; fi
            if [ -n "$LOG" ] && [ -f "$LOG" ]; then tail -c 120000 "$LOG" > /tmp/pdfout/preview.log; fi
            git config user.name "LaTeXNC Bot"
            git config user.email "bot@latexnc.local"
            git checkout --orphan pdf-preview
            git rm -rf . || true
            if [ -f /tmp/pdfout/preview.pdf ]; then cp /tmp/pdfout/preview.pdf preview.pdf; git add preview.pdf; fi
            if [ -f /tmp/pdfout/preview.synctex.gz ]; then cp /tmp/pdfout/preview.synctex.gz preview.synctex.gz; git add preview.synctex.gz; fi
            if [ -f /tmp/pdfout/preview.log ]; then cp /tmp/pdfout/preview.log preview.log; git add preview.log; fi
            git commit -m "Update PDF preview & log" || true
            git push -f origin pdf-preview
          fi
`;
  }

  // Pure-JS ZIP Builder (Store method + CRC32) for instant client-side project .zip export
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32Bytes(u8) {
    let c = 0xffffffff;
    for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function buildWebZip(entries) {
    const enc = new TextEncoder();
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    for (const e of entries) {
      const nameB = enc.encode(e.path);
      const dataB = e.bytes instanceof Uint8Array ? e.bytes : enc.encode(String(e.bytes || ''));
      const crc = crc32Bytes(dataB);
      const lh = new Uint8Array(30 + nameB.length);
      const ldv = new DataView(lh.buffer);
      ldv.setUint32(0, 0x04034b50, true);
      ldv.setUint16(4, 20, true);
      ldv.setUint16(6, 0x0800, true); // UTF-8 filename flag
      ldv.setUint16(8, 0, true);      // Store
      ldv.setUint32(14, crc, true);
      ldv.setUint32(18, dataB.length, true);
      ldv.setUint32(22, dataB.length, true);
      ldv.setUint16(26, nameB.length, true);
      lh.set(nameB, 30);
      localParts.push(lh, dataB);

      const ch = new Uint8Array(46 + nameB.length);
      const cdv = new DataView(ch.buffer);
      cdv.setUint32(0, 0x02014b50, true);
      cdv.setUint16(4, 20, true);
      cdv.setUint16(6, 20, true);
      cdv.setUint16(8, 0x0800, true);
      cdv.setUint16(10, 0, true);
      cdv.setUint32(16, crc, true);
      cdv.setUint32(20, dataB.length, true);
      cdv.setUint32(24, dataB.length, true);
      cdv.setUint16(28, nameB.length, true);
      cdv.setUint32(42, offset, true);
      ch.set(nameB, 46);
      centralParts.push(ch);
      offset += lh.length + dataB.length;
    }
    const cdSize = centralParts.reduce((s, p) => s + p.length, 0);
    const eocd = new Uint8Array(22);
    const edv = new DataView(eocd.buffer);
    edv.setUint32(0, 0x06054b50, true);
    edv.setUint16(8, entries.length, true);
    edv.setUint16(10, entries.length, true);
    edv.setUint32(12, cdSize, true);
    edv.setUint32(16, offset, true);
    return new Blob([...localParts, ...centralParts, eocd], { type: 'application/zip' });
  }

  async function fetchBlobsParallel(repoObj, blobs, onProgress = null) {
    const entries = new Array(blobs.length);
    let done = 0;
    let cursor = 0;
    const workers = Array.from({ length: Math.min(4, blobs.length) }, async () => {
      while (cursor < blobs.length) {
        const idx = cursor++;
        const b = blobs[idx];
        let bytes = binBlobCache.get(b.sha);
        if (!bytes) {
          const br = await ghWithRetry(`${repoApi(repoObj)}/git/blobs/${b.sha}`);
          bytes = b64ToBytes(br.json.content || '');
          if (binBlobCache.size > 450) binBlobCache.delete(binBlobCache.keys().next().value);
          binBlobCache.set(b.sha, bytes);
        }
        entries[idx] = { path: b.zipPath || b.path, bytes };
        done++;
        if (typeof onProgress === 'function' && (done === blobs.length || done % 10 === 0)) {
          onProgress(done, blobs.length);
        }
      }
    });
    await Promise.all(workers);
    return entries.filter(Boolean);
  }

  async function downloadSelectedProjectsZip(list) {
    const projects = (list || []).filter(Boolean);
    if (!projects.length) return;
    if (projects.length === 1) return downloadProjectZip(projects[0]);
    toast(`Préparation de l’archive (${projects.length} projets)…`, 5000);
    try {
      const combined = [];
      const usedFolders = new Set();
      for (let i = 0; i < projects.length; i++) {
        const r = projects[i];
        const base = slugifyRepoName(r.displayName || r.repo);
        let folder = base;
        let suffix = 2;
        while (usedFolders.has(folder)) { folder = `${base}-${suffix++}`; }
        usedFolders.add(folder);
        toast(`Préparation de l’archive (${i + 1}/${projects.length})…`, 3500);
        try {
          const refRes = await ghWithRetry(`${repoApi(r)}/git/ref/heads/main`);
          const cRes = await ghWithRetry(`${repoApi(r)}/git/commits/${refRes.json.object.sha}`);
          const tRes = await ghWithRetry(`${repoApi(r)}/git/trees/${cRes.json.tree.sha}?recursive=1`);
          const blobs = (tRes.json.tree || []).filter((x) => x.type === 'blob' && !x.path.startsWith('.github/') && !x.path.endsWith('/.gitkeep') && x.path !== 'README.md' && x.path !== '.latexnc-rt-key.json');
          if (!blobs.length) continue;
          const entries = await fetchBlobsParallel(r, blobs);
          for (const e of entries) {
            combined.push({ path: `${folder}/${e.path}`, bytes: e.bytes });
          }
        } catch (_) {}
      }
      if (!combined.length) { toast('Aucun fichier à télécharger.', 3500); return; }
      const zipBlob = buildWebZip(combined);
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'latexnc-projects.zip';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 6000);
      toast(`✓ « latexnc-projects.zip » téléchargé (${projects.length} projets)`);
    } catch (e) { toast(`Erreur export .zip : ${e.message}`, 4500); }
  }

  async function downloadProjectZip(r) {
    if (!r) return;
    const label = r.displayName || r.repo;
    toast(`Préparation de « ${label}.zip »…`, 4000);
    try {
      const refRes = await ghWithRetry(`${repoApi(r)}/git/ref/heads/main`);
      const cRes = await ghWithRetry(`${repoApi(r)}/git/commits/${refRes.json.object.sha}`);
      const tRes = await ghWithRetry(`${repoApi(r)}/git/trees/${cRes.json.tree.sha}?recursive=1`);
      const blobs = (tRes.json.tree || []).filter((x) => x.type === 'blob' && !x.path.startsWith('.github/') && !x.path.endsWith('/.gitkeep') && x.path !== 'README.md' && x.path !== '.latexnc-rt-key.json');
      if (!blobs.length) { toast('Projet vide.', 3000); return; }
      const entries = await fetchBlobsParallel(r, blobs, (d, tot) => {
        if (tot > 15) toast(`Préparation de « ${label}.zip » (${d}/${tot})…`, 2500);
      });
      const zipBlob = buildWebZip(entries);
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${slugifyRepoName(label)}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 6000);
      toast(`✓ « ${slugifyRepoName(label)}.zip » téléchargé (${entries.length} fichier(s))`);
    } catch (e) { toast(`Erreur export .zip : ${e.message}`, 4500); }
  }

  async function downloadFolderZip(folderPath) {
    if (!state.activeRepo || !folderPath) return;
    const cleanDir = String(folderPath).replace(/^\/+|\/+$/g, '');
    const prefix = `${cleanDir}/`;
    const folderName = cleanDir.split('/').pop() || 'dossier';
    const blobs = (state.files || [])
      .filter((f) => f.path.startsWith(prefix) && !f.path.endsWith('/.gitkeep'))
      .map((f) => ({ ...f, zipPath: f.path.slice(prefix.length) }));
    if (!blobs.length) { toast('Dossier vide.', 3000); return; }
    toast(`Préparation de « ${folderName}.zip »…`, 4000);
    try {
      const entries = await fetchBlobsParallel(state.activeRepo, blobs, (d, tot) => {
        if (tot > 15) toast(`Préparation de « ${folderName}.zip » (${d}/${tot})…`, 2500);
      });
      const zipBlob = buildWebZip(entries);
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${slugifyRepoName(folderName)}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 6000);
      toast(`✓ « ${slugifyRepoName(folderName)}.zip » téléchargé (${entries.length} fichier(s))`);
    } catch (e) { toast(`Erreur téléchargement : ${e.message}`, 4500); }
  }
  if ($('btn-dl-proj-zip')) $('btn-dl-proj-zip').onclick = () => { if (state.activeRepo) downloadProjectZip(state.activeRepo); };

  // Pure-JS ZIP Extractor (supports Store=0 and Deflate=8 via browser DecompressionStream)
  // Hardened ZIP extractor: ZIP bomb limits, streaming byte cap, path traversal & .github/ workflow protection
  const ZIP_LIMITS = {
    maxFiles: 300,
    maxFileBytes: 25 * 1024 * 1024,
    maxTotalBytes: 100 * 1024 * 1024,
    maxRatio: 100,
  };
  function sanitizeArchivePath(raw) {
    const clean = String(raw || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!clean || clean.endsWith('/')) return '';
    if (clean.includes('\0') || /[\x00-\x1f\x7f]/.test(clean)) return '';
    if (/^[A-Za-z]:/.test(clean)) return '';
    const segs = clean.split('/').filter(Boolean);
    if (!segs.length || segs.some((s) => s === '.' || s === '..')) return '';
    const joined = segs.join('/');
    if (/^(__MACOSX|\.git|\.github)\//i.test(joined) || joined === '.latexnc-rt-key.json' || /(^|\/)(wrangler\.(toml|jsonc?)|_headers|_redirects|deploy\.sh|\.gitlab-ci\.yml)$/i.test(joined)) return '';
    return joined;
  }
  async function readStreamWithLimit(stream, maxBytes) {
    const reader = stream.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch (_) {}
        throw new Error(`Archive .zip refusée : fichier trop volumineux (> ${Math.round(maxBytes / (1024 * 1024))} Mo, protection ZIP bomb).`);
      }
      chunks.push(value);
    }
    const out = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.byteLength; }
    return out;
  }
  async function extractWebZip(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    if (bytes.length > ZIP_LIMITS.maxTotalBytes) throw new Error('Archive .zip trop volumineuse (> 100 Mo).');
    const dv = new DataView(arrayBuffer);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Archive .zip invalide');
    let cdOffset = dv.getUint32(eocd + 16, true);
    const totalEntries = dv.getUint16(eocd + 10, true);
    if (totalEntries > ZIP_LIMITS.maxFiles) {
      throw new Error(`Archive .zip refusée : trop de fichiers (${totalEntries} > ${ZIP_LIMITS.maxFiles}).`);
    }
    const dec = new TextDecoder('utf-8');
    const rawFiles = [];
    let totalDecompressed = 0;

    for (let n = 0; n < totalEntries && cdOffset < eocd; n++) {
      if (dv.getUint32(cdOffset, true) !== 0x02014b50) break;
      const method = dv.getUint16(cdOffset + 10, true);
      const compSize = dv.getUint32(cdOffset + 20, true);
      const uncompSize = dv.getUint32(cdOffset + 24, true);
      const nameLen = dv.getUint16(cdOffset + 28, true);
      const extraLen = dv.getUint16(cdOffset + 30, true);
      const cmtLen = dv.getUint16(cdOffset + 32, true);
      const localHdr = dv.getUint32(cdOffset + 42, true);
      const rawName = dec.decode(bytes.slice(cdOffset + 46, cdOffset + 46 + nameLen));
      cdOffset += 46 + nameLen + extraLen + cmtLen;

      const safePath = sanitizeArchivePath(rawName);
      if (!safePath) continue;
      if (uncompSize > ZIP_LIMITS.maxFileBytes) {
        throw new Error(`Fichier « ${safePath} » trop volumineux (> 25 Mo).`);
      }
      if (compSize > 0 && uncompSize / compSize > ZIP_LIMITS.maxRatio && uncompSize > 1024 * 1024) {
        throw new Error(`Archive .zip suspecte refusée (ratio de compression anormal sur « ${safePath} »).`);
      }
      if (localHdr + 30 > bytes.length || dv.getUint32(localHdr, true) !== 0x04034b50) continue;
      const lNameLen = dv.getUint16(localHdr + 26, true);
      const lExtraLen = dv.getUint16(localHdr + 28, true);
      const dataStart = localHdr + 30 + lNameLen + lExtraLen;
      if (dataStart + compSize > bytes.length) continue;
      const compBytes = bytes.slice(dataStart, dataStart + compSize);

      let outBytes = null;
      const remainingBudget = Math.min(ZIP_LIMITS.maxFileBytes, ZIP_LIMITS.maxTotalBytes - totalDecompressed);
      if (remainingBudget <= 0) throw new Error('Archive .zip refusée : taille totale décompressée > 100 Mo.');
      if (method === 0) {
        if (compBytes.length > remainingBudget) throw new Error('Archive .zip refusée : limite de taille dépassée.');
        outBytes = compBytes;
      } else if (method === 8 && typeof DecompressionStream !== 'undefined') {
        const ds = new DecompressionStream('deflate-raw');
        outBytes = await readStreamWithLimit(new Blob([compBytes]).stream().pipeThrough(ds), remainingBudget);
      }
      if (outBytes) {
        if (compSize > 0 && outBytes.length / compSize > ZIP_LIMITS.maxRatio && outBytes.length > 1024 * 1024) {
          throw new Error('Archive .zip refusée : compression anormale (ZIP bomb).');
        }
        totalDecompressed += outBytes.length;
        rawFiles.push({ path: safePath, bytes: outBytes });
      }
    }

    if (rawFiles.length > 1) {
      const firstSegs = rawFiles.map((f) => f.path.split('/')[0]);
      const allHaveSub = rawFiles.every((f) => f.path.includes('/'));
      if (allHaveSub && firstSegs.every((s) => s === firstSegs[0])) {
        const prefixLen = firstSegs[0].length + 1;
        rawFiles.forEach((f) => { f.path = sanitizeArchivePath(f.path.slice(prefixLen)); });
      }
    }
    return rawFiles.filter((f) => f.path);
  }

  function bytesToBase64(u8) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < u8.length; i += chunk) {
      bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function getTemplateContent(kind, title) {
    const author = (state.user && (state.user.name || state.user.login)) || 'Auteur';
    if (kind === 'ulb_bib') {
      return [
        '@article{Matos2004,',
        '  author  = {Matos, R. S. and Laursen, T. A. and Vargas, J. V. C. and Bejan, A.},',
        '  title   = {Three-dimensional Optimization of Staggered Finned Circular and Elliptic Tubes in Forced Convection},',
        '  journal = {International Journal of Thermal Sciences},',
        '  year    = {2004},',
        '  volume  = {43},',
        '  number  = {5},',
        '  pages   = {477--487},',
        '  doi     = {10.1016/j.ijthermalsci.2003.10.003}',
        '}',
        '',
      ].join('\n');
    }
    if (kind === 'ulb') {
      return [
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
        `    title={${title}},`,
        '    studies={IRCI - BA2},',
        '    course={CODE-H-XXX},',
        `    author={\\textit{Auteurs :} \\\\ ${author}},`,
        '    date={\\textbf{Année Académique :} \\\\ 2025 - 2026},',
        '    teacher={\\textit{Superviseur :} \\\\ Nom Prénom},',
        '    logo={Pictures/logo-polytech.jpg},',
        '    manyAuthor',
        '}',
        '',
        '\\section{Introduction}',
        'Exemple de citation bibliographique~\\cite{Matos2004}.',
        '',
        '\\bibliographystyle{plain}',
        '\\bibliography{references}',
        '',
        '\\end{document}',
        '',
      ].join('\n');
    }
    return [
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
      `\\title[CODE-H-XXX --- Projet]{${title}\\\\Sous-titre \\'eventuel}`,
      `\\author[${author}]{${author}}`,
      '\\institute[ULB --- Polytech]{CODE-H-XXX --- Intitul\\\'e du cours\\\\\\\'Ecole Polytechnique de Bruxelles --- ULB}',
      '\\date{\\today}',
      '',
      '\\begin{document}',
      '',
      '\\begin{frame}',
      '  \\titlepage',
      '\\end{frame}',
      '',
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
      '\\end{frame}',
      '',
      '\\end{document}',
      '',
    ].join('\n');
  }

  let npMode = 'import';
  let npImportedFiles = []; // [{ path, b64 }]
  function updateNpImportSummary() {
    const bar = $('np-import-summary');
    if (!npImportedFiles.length) { bar.style.display = 'none'; return; }
    bar.style.display = 'flex';
    const texCnt = npImportedFiles.filter((f) => f.path.toLowerCase().endsWith('.tex')).length;
    $('np-import-info').textContent = `✓ ${npImportedFiles.length} fichier(s) prêts (${texCnt} .tex)`;
  }

  function escapeLatexText(str) {
    return String(str || '')
      .replace(/\\/g, '\\textbackslash{}')
      .replace(/([&%$#_{}])/g, '\\$1')
      .replace(/~/g, '\\textasciitilde{}')
      .replace(/\^/g, '\\textasciicircum{}')
      .replace(/\u00A0/g, '~')
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/\u2013/g, '--')
      .replace(/\u2014/g, '---')
      .replace(/\u2026/g, '\\ldots{}');
  }

  function ommlNodeToLatex(node) {
    if (!node) return '';
    if (node.nodeType === 3) return node.nodeValue || '';
    const ln = node.localName || '';
    const kids = Array.from(node.childNodes || []);
    const childByName = (name) => kids.find((k) => k.localName === name);
    const joinKids = (arr = kids) => arr.map(ommlNodeToLatex).join('');
    if (ln === 't') return node.textContent || '';
    if (ln === 'f') {
      return `\\frac{${ommlNodeToLatex(childByName('num'))}}{${ommlNodeToLatex(childByName('den'))}}`;
    }
    if (ln === 'sSup') {
      return `{${ommlNodeToLatex(childByName('e'))}}^{${ommlNodeToLatex(childByName('sup'))}}`;
    }
    if (ln === 'sSub') {
      return `{${ommlNodeToLatex(childByName('e'))}}_{${ommlNodeToLatex(childByName('sub'))}}`;
    }
    if (ln === 'sSubSup') {
      return `{${ommlNodeToLatex(childByName('e'))}}_{${ommlNodeToLatex(childByName('sub'))}}^{${ommlNodeToLatex(childByName('sup'))}}`;
    }
    if (ln === 'rad') {
      const deg = ommlNodeToLatex(childByName('deg')).trim();
      const inner = ommlNodeToLatex(childByName('e'));
      return deg ? `\\sqrt[${deg}]{${inner}}` : `\\sqrt{${inner}}`;
    }
    if (ln === 'd') {
      const dPr = childByName('dPr');
      const beg = (dPr && Array.from(dPr.childNodes).find((k) => k.localName === 'begChr')?.getAttribute('m:val')) || '(';
      const end = (dPr && Array.from(dPr.childNodes).find((k) => k.localName === 'endChr')?.getAttribute('m:val')) || ')';
      const inner = kids.filter((k) => k.localName === 'e').map(ommlNodeToLatex).join(', ');
      return `\\left${beg}${inner}\\right${end}`;
    }
    if (ln === 'nary') {
      const pr = childByName('naryPr');
      const ch = (pr && Array.from(pr.childNodes).find((k) => k.localName === 'chr')?.getAttribute('m:val')) || '∫';
      const symMap = { '∑': '\\sum', '∏': '\\prod', '∫': '\\int', '∬': '\\iint', '∮': '\\oint' };
      const sym = symMap[ch] || '\\int';
      const sub = ommlNodeToLatex(childByName('sub')).trim();
      const sup = ommlNodeToLatex(childByName('sup')).trim();
      const e = ommlNodeToLatex(childByName('e'));
      return `${sym}${sub ? `_{${sub}}` : ''}${sup ? `^{${sup}}` : ''} ${e}`;
    }
    if (ln === 'rPr' || ln === 'ctrlPr' || ln === 'fPr' || ln === 'radPr' || ln === 'dPr' || ln === 'naryPr') return '';
    return joinKids();
  }

  async function convertDocxToLatexProject(arrayBuffer, fileName) {
    const entries = await extractWebZip(arrayBuffer);
    const byPath = new Map(entries.map((e) => [e.path.toLowerCase(), e]));
    const docEntry = byPath.get('word/document.xml');
    if (!docEntry) throw new Error('Fichier .docx invalide (word/document.xml introuvable).');

    const dec = new TextDecoder('utf-8');
    const parser = new DOMParser();
    const docXml = parser.parseFromString(dec.decode(docEntry.bytes), 'application/xml');
    if (docXml.querySelector('parsererror')) throw new Error('Impossible de lire le XML du fichier Word.');

    // Parse relationships (images + hyperlinks)
    const rels = new Map();
    const relsEntry = byPath.get('word/_rels/document.xml.rels');
    if (relsEntry) {
      const rXml = parser.parseFromString(dec.decode(relsEntry.bytes), 'application/xml');
      for (const el of Array.from(rXml.getElementsByTagName('*'))) {
        if (el.localName === 'Relationship') {
          const id = el.getAttribute('Id');
          const target = el.getAttribute('Target') || '';
          const type = el.getAttribute('Type') || '';
          if (id) rels.set(id, { target, type });
        }
      }
    }

    // Parse numbering.xml to distinguish bullet vs numbered lists
    const abstractFmt = new Map();
    const numToAbstract = new Map();
    const numEntry = byPath.get('word/numbering.xml');
    if (numEntry) {
      const nXml = parser.parseFromString(dec.decode(numEntry.bytes), 'application/xml');
      for (const el of Array.from(nXml.getElementsByTagName('*'))) {
        if (el.localName === 'abstractNum') {
          const aid = el.getAttribute('w:abstractNumId') || el.getAttribute('abstractNumId');
          const fmtEl = Array.from(el.getElementsByTagName('*')).find((x) => x.localName === 'numFmt');
          const fmt = fmtEl ? (fmtEl.getAttribute('w:val') || fmtEl.getAttribute('val') || '') : '';
          if (aid) abstractFmt.set(aid, fmt);
        } else if (el.localName === 'num') {
          const nid = el.getAttribute('w:numId') || el.getAttribute('numId');
          const refEl = Array.from(el.getElementsByTagName('*')).find((x) => x.localName === 'abstractNumId');
          const aid = refEl ? (refEl.getAttribute('w:val') || refEl.getAttribute('val') || '') : '';
          if (nid && aid) numToAbstract.set(nid, aid);
        }
      }
    }

    // Collect embedded images from word/media/*
    const outFiles = [];
    const mediaMap = new Map(); // relTarget -> Pictures/filename
    for (const e of entries) {
      if (/^word\/media\/.+\.(png|jpe?g|gif|webp|pdf)$/i.test(e.path)) {
        const base = e.path.split('/').pop().replace(/[^a-zA-Z0-9._-]/g, '_');
        const dst = `Pictures/${base}`;
        mediaMap.set(e.path.toLowerCase().replace(/^word\//, ''), dst);
        outFiles.push({ path: dst, b64: bytesToBase64(e.bytes) });
      }
    }

    const getAttr = (el, name) => el.getAttribute(`w:${name}`) || el.getAttribute(name) || '';
    const hasProp = (pr, local) => {
      if (!pr) return false;
      const node = Array.from(pr.childNodes).find((c) => c.localName === local);
      if (!node) return false;
      const val = getAttr(node, 'val');
      return val !== '0' && val !== 'false' && val !== 'none';
    };

    const renderRun = (rNode) => {
      const kids = Array.from(rNode.childNodes || []);
      const rPr = kids.find((k) => k.localName === 'rPr');
      const parts = [];
      for (const k of kids) {
        const ln = k.localName;
        if (ln === 't') parts.push(escapeLatexText(k.textContent || ''));
        else if (ln === 'tab') parts.push('\\quad ');
        else if (ln === 'br') parts.push('\\\\\n');
        else if (ln === 'drawing' || ln === 'pict') {
          const blip = Array.from(k.getElementsByTagName('*')).find((x) => x.localName === 'blip' || x.localName === 'imagedata');
          const rid = blip ? (blip.getAttribute('r:embed') || blip.getAttribute('r:id') || blip.getAttribute('embed') || '') : '';
          const rel = rid ? rels.get(rid) : null;
          if (rel && rel.target) {
            const picPath = mediaMap.get(rel.target.toLowerCase().replace(/^\.\//, ''));
            if (picPath) {
              parts.push(`\n\\begin{figure}[H]\n  \\centering\n  \\includegraphics[width=0.78\\textwidth]{${picPath}}\n\\end{figure}\n`);
            }
          }
        }
      }
      let txt = parts.join('');
      if (!txt || txt.includes('\\begin{figure}')) return txt;
      if (!txt.trim()) return txt;
      const lead = txt.match(/^\s*/)[0];
      const trail = txt.match(/\s*$/)[0];
      let core = txt.trim();
      const vaNode = rPr && Array.from(rPr.childNodes).find((c) => c.localName === 'vertAlign');
      const va = vaNode ? getAttr(vaNode, 'val') : '';
      if (va === 'superscript') core = `\\textsuperscript{${core}}`;
      else if (va === 'subscript') core = `\\textsubscript{${core}}`;
      if (hasProp(rPr, 'u')) core = `\\underline{${core}}`;
      if (hasProp(rPr, 'i')) core = `\\textit{${core}}`;
      if (hasProp(rPr, 'b')) core = `\\textbf{${core}}`;
      return lead + core + trail;
    };

    const renderInlineChildren = (parent) => {
      const parts = [];
      for (const k of Array.from(parent.childNodes || [])) {
        const ln = k.localName;
        if (ln === 'r') parts.push(renderRun(k));
        else if (ln === 'hyperlink') {
          const rid = k.getAttribute('r:id') || k.getAttribute('id') || '';
          const rel = rid ? rels.get(rid) : null;
          const inner = renderInlineChildren(k).trim();
          if (rel && /^https?:\/\//i.test(rel.target) && inner) {
            parts.push(`\\href{${rel.target.replace(/([%#])/g, '\\$1')}}{${inner}}`);
          } else {
            parts.push(inner);
          }
        } else if (ln === 'oMathPara') {
          const mTxt = ommlNodeToLatex(k).trim();
          if (mTxt) parts.push(`\n\\[\n  ${mTxt}\n\\]\n`);
        } else if (ln === 'oMath') {
          const mTxt = ommlNodeToLatex(k).trim();
          if (mTxt) parts.push(`$${mTxt}$`);
        } else if (ln === 'ins' || ln === 'smartTag' || ln === 'sdt') {
          parts.push(renderInlineChildren(k));
        }
      }
      return parts.join('');
    };

    const body = Array.from(docXml.getElementsByTagName('*')).find((x) => x.localName === 'body');
    if (!body) throw new Error('Corps du document Word introuvable.');

    const docBlocks = [];
    let detectedTitle = '';
    let activeListEnv = null;
    const closeList = () => {
      if (activeListEnv) {
        docBlocks.push(`\\end{${activeListEnv}}`);
        activeListEnv = null;
      }
    };

    for (const child of Array.from(body.childNodes || [])) {
      const ln = child.localName;
      if (ln === 'p') {
        const pPr = Array.from(child.childNodes).find((c) => c.localName === 'pPr');
        const pStyleEl = pPr && Array.from(pPr.childNodes).find((c) => c.localName === 'pStyle');
        const styleVal = (pStyleEl ? getAttr(pStyleEl, 'val') : '').toLowerCase();
        const numPr = pPr && Array.from(pPr.childNodes).find((c) => c.localName === 'numPr');
        const content = renderInlineChildren(child).trim();
        if (!content) continue;

        if (styleVal === 'title' || styleVal === 'titre') {
          closeList();
          if (!detectedTitle) detectedTitle = content;
          else docBlocks.push(`\\section*{${content}}`);
          continue;
        }
        const hMatch = styleVal.match(/^(?:heading|titre)\s*([1-4])$/);
        if (hMatch) {
          closeList();
          const lvl = Number(hMatch[1]);
          const cmd = lvl === 1 ? 'section' : lvl === 2 ? 'subsection' : lvl === 3 ? 'subsubsection' : 'paragraph';
          docBlocks.push(`\\${cmd}{${content}}`);
          continue;
        }
        if (numPr) {
          const numIdEl = Array.from(numPr.childNodes).find((c) => c.localName === 'numId');
          const nid = numIdEl ? getAttr(numIdEl, 'val') : '';
          const aid = numToAbstract.get(nid);
          const fmt = (aid ? abstractFmt.get(aid) : '') || '';
          const env = /decimal|letter|roman/i.test(fmt) ? 'enumerate' : 'itemize';
          if (activeListEnv && activeListEnv !== env) closeList();
          if (!activeListEnv) {
            activeListEnv = env;
            docBlocks.push(`\\begin{${env}}`);
          }
          docBlocks.push(`  \\item ${content}`);
          continue;
        }
        closeList();
        docBlocks.push(content);
      } else if (ln === 'tbl') {
        closeList();
        const trs = Array.from(child.childNodes).filter((c) => c.localName === 'tr');
        if (!trs.length) continue;
        const rows = trs.map((tr) =>
          Array.from(tr.childNodes)
            .filter((c) => c.localName === 'tc')
            .map((tc) =>
              Array.from(tc.childNodes)
                .filter((p) => p.localName === 'p')
                .map((p) => renderInlineChildren(p).trim())
                .filter(Boolean)
                .join(' ')
            )
        );
        const cols = Math.max(1, ...rows.map((r) => r.length));
        const align = 'l' + 'c'.repeat(Math.max(0, cols - 1));
        const fmtRow = (r) => Array.from({ length: cols }, (_, i) => r[i] || '').join(' & ') + ' \\\\';
        const tblLines = [
          '\\begin{table}[H]',
          '  \\centering',
          `  \\begin{tabular}{${align}}`,
          '    \\toprule',
          `    ${fmtRow(rows[0])}`,
          ...(rows.length > 1 ? ['    \\midrule', ...rows.slice(1).map((r) => `    ${fmtRow(r)}`)] : []),
          '    \\bottomrule',
          '  \\end{tabular}',
          '\\end{table}',
        ];
        docBlocks.push(tblLines.join('\n'));
      }
    }
    closeList();

    const baseTitle = detectedTitle || escapeLatexText(fileName.replace(/\.docx$/i, ''));
    const author = escapeLatexText((state.user && (state.user.name || state.user.login)) || '');
    const tex = [
      '\\documentclass[11pt,a4paper]{article}',
      '\\usepackage[utf8]{inputenc}',
      '\\usepackage[T1]{fontenc}',
      '\\usepackage[french]{babel}',
      '\\usepackage[margin=2.5cm]{geometry}',
      '\\usepackage{amsmath,amssymb}',
      '\\usepackage{graphicx}',
      '\\usepackage{booktabs}',
      '\\usepackage{float}',
      '\\usepackage[hidelinks]{hyperref}',
      '',
      `\\title{${baseTitle}}`,
      ...(author ? [`\\author{${author}}`] : []),
      '\\date{\\today}',
      '',
      '\\begin{document}',
      '\\maketitle',
      '',
      docBlocks.join('\n\n'),
      '',
      '\\end{document}',
      '',
    ].join('\n');

    outFiles.unshift({ path: 'main.tex', b64: utf8ToB64(tex) });
    return outFiles;
  }

  async function ingestNewProjectFiles(fileOrEntries, isDataTransferItems = false) {
    const collected = [];
    const handleSingleFile = async (file, relPath) => {
      const low = file.name.toLowerCase();
      if (low.endsWith('.doc')) {
        toast('Format .doc ancien non supporté : enregistrez-le en .docx dans Word puis glissez-le ici.', 5500);
        return;
      }
      if (low.endsWith('.docx')) {
        toast(`Conversion de « ${file.name} » en LaTeX…`);
        const ab = await file.arrayBuffer();
        const converted = await convertDocxToLatexProject(ab, file.name);
        converted.forEach((f) => collected.push(f));
        if (!$('np-name').value.trim()) $('np-name').value = file.name.replace(/\.docx$/i, '');
        toast(`✓ Word converti en LaTeX (${converted.length} fichier(s))`);
        return;
      }
      if (low.endsWith('.zip')) {
        const ab = await file.arrayBuffer();
        const zf = await extractWebZip(ab);
        zf.forEach((z) => collected.push({ path: z.path, b64: bytesToBase64(z.bytes) }));
        if (!$('np-name').value.trim()) $('np-name').value = file.name.replace(/\.zip$/i, '');
        return;
      }
      const safeRel = sanitizeUploadRelPath(relPath);
      if (!safeRel) return;
      const ab = await file.arrayBuffer();
      collected.push({ path: safeRel, b64: bytesToBase64(new Uint8Array(ab)) });
      if (!$('np-name').value.trim()) $('np-name').value = safeRel.split('/')[0].replace(/\.[^.]+$/, '');
    };

    if (isDataTransferItems) {
      const items = await collectDroppedFiles(fileOrEntries, '');
      for (const it of items) {
        await handleSingleFile(it.file, it.destPath);
      }
    } else {
      const list = Array.from(fileOrEntries || []);
      for (const file of list) {
        await handleSingleFile(file, file.webkitRelativePath || file.name);
      }
    }
    npImportedFiles = npImportedFiles.concat(collected);
    updateNpImportSummary();
  }

  document.querySelectorAll('#np-tabs [data-nptab]').forEach((b) => {
    b.onclick = () => {
      npMode = b.dataset.nptab;
      document.querySelectorAll('#np-tabs [data-nptab]').forEach((x) => x.classList.toggle('active', x === b));
      $('np-panel-import').style.display = npMode === 'import' ? 'flex' : 'none';
      $('np-panel-paste').style.display = npMode === 'paste' ? 'flex' : 'none';
      $('np-panel-template').style.display = npMode === 'template' ? 'flex' : 'none';
    };
  });
  $('np-dropzone').onclick = () => $('np-file-input').click();
  $('np-file-input').onchange = async (e) => {
    try { await ingestNewProjectFiles(e.target.files, false); } catch (err) { toast(`Erreur lecture : ${err.message}`, 4500); }
    e.target.value = '';
  };
  $('np-dropzone').ondragover = (e) => { e.preventDefault(); $('np-dropzone').style.borderColor = 'var(--ol-green)'; };
  $('np-dropzone').ondragleave = () => { $('np-dropzone').style.borderColor = 'var(--border-2)'; };
  $('np-dropzone').ondrop = async (e) => {
    e.preventDefault(); $('np-dropzone').style.borderColor = 'var(--border-2)';
    try {
      if (e.dataTransfer.items && e.dataTransfer.items.length) await ingestNewProjectFiles(e.dataTransfer.items, true);
      else if (e.dataTransfer.files) await ingestNewProjectFiles(e.dataTransfer.files, false);
    } catch (err) { toast(`Erreur import : ${err.message}`, 4500); }
  };
  $('btn-np-clear-import').onclick = () => { npImportedFiles = []; updateNpImportSummary(); };

  function buildGroupedInvitationsInto(container, invs) {
    const isEn = typeof uiLang !== 'undefined' && uiLang === 'en';
    container.innerHTML = '';
    if (!invs.length) return;
    const byInviter = new Map();
    for (const inv of invs) {
      const repo = inv.repository || {};
      const inviter = (inv.inviter && inv.inviter.login) || (repo.owner && repo.owner.login) || 'GitHub';
      const avatar = (inv.inviter && inv.inviter.avatar_url) || '';
      const key = inviter.toLowerCase();
      if (!byInviter.has(key)) byInviter.set(key, { inviter, avatar, items: [] });
      byInviter.get(key).items.push(inv);
    }

    for (const grp of byInviter.values()) {
      const box = document.createElement('div');
      box.className = 'card';
      box.style.background = 'var(--bg-1)';
      box.style.padding = '10px 12px';

      const rowsHtml = grp.items.map((inv) => {
        const repo = inv.repository || {};
        const desc = String(repo.description || '');
        const m = desc.match(/^Projet LaTeXNC\s*:\s*(.+)$/i);
        const dispName = m ? m[1].trim() : (repo.name || 'Projet');
        return `
          <label class="row-item" style="padding:7px 10px;cursor:pointer;">
            <span style="display:inline-flex;align-items:center;gap:8px;min-width:0;">
              <input type="checkbox" class="inv-accept-chk" data-inv-id="${inv.id}" checked />
              <strong class="notranslate" translate="no" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(dispName)}</strong>
            </span>
          </label>
        `;
      }).join('');

      const safeGrpAvatar = safeAvatarUrl(grp.avatar, grp.inviter);
      box.innerHTML = `
        <div style="display:flex;align-items:center;gap:10px;justify-content:space-between;flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:8px;">
            ${safeGrpAvatar ? `<img class="avatar" src="${esc(safeGrpAvatar)}" alt="" />` : ''}
            <div>
              <strong class="notranslate" translate="no">@${esc(grp.inviter)}</strong>
              <div style="font-size:11.5px;color:var(--text-2);">${isEn ? `invited you to ${grp.items.length} project(s) — uncheck any you wish to decline` : `vous invite sur ${grp.items.length} projet(s) — décochez ceux que vous ne voulez pas rejoindre`}</div>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <button type="button" class="btn btn-danger" data-grp-act="decline-all" style="height:28px;padding:0 10px;">✕ ${isEn ? 'Decline all' : 'Tout refuser'}</button>
            <button type="button" class="btn btn-ol" data-grp-act="apply" style="height:28px;padding:0 12px;">✓ ${isEn ? 'Confirm selection' : 'Valider mon choix'}</button>
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;margin-top:4px;">${rowsHtml}</div>
      `;

      const btnApply = box.querySelector('[data-grp-act="apply"]');
      const btnDeclineAll = box.querySelector('[data-grp-act="decline-all"]');

      const runInvAction = async (acceptIds, declineIds) => {
        btnApply.disabled = true; btnDeclineAll.disabled = true;
        let acc = 0, dec = 0;
        for (const id of acceptIds) {
          try {
            if (state.useWorkerSession) await workerApi(`/api/projects/invitations/${id}`, { method: 'PATCH' });
            else await gh(`/user/repository_invitations/${id}`, { method: 'PATCH', okStatuses: [204, 404] });
            acc++;
          } catch (e) { toast(`Erreur acceptation : ${e.message}`, 4000); }
        }
        for (const id of declineIds) {
          try {
            if (state.useWorkerSession) await workerApi(`/api/projects/invitations/${id}`, { method: 'DELETE' });
            else await gh(`/user/repository_invitations/${id}`, { method: 'DELETE', okStatuses: [204, 404] });
            dec++;
          } catch (e) { toast(`Erreur refus : ${e.message}`, 4000); }
        }
        if (acc && dec) toast(isEn ? `✓ ${acc} accepted, ${dec} declined` : `✓ ${acc} acceptée(s), ${dec} refusée(s)`);
        else if (acc) toast(isEn ? `✓ ${acc} invitation(s) accepted` : `✓ ${acc} invitation(s) acceptée(s)`);
        else if (dec) toast(isEn ? `${dec} invitation(s) declined` : `${dec} invitation(s) refusée(s)`);
        await loadRepos({ force: true });
      };

      btnApply.onclick = () => {
        const chks = Array.from(box.querySelectorAll('.inv-accept-chk'));
        const acceptIds = chks.filter((c) => c.checked).map((c) => c.dataset.invId);
        const declineIds = chks.filter((c) => !c.checked).map((c) => c.dataset.invId);
        runInvAction(acceptIds, declineIds);
      };
      btnDeclineAll.onclick = () => {
        const allIds = Array.from(box.querySelectorAll('.inv-accept-chk')).map((c) => c.dataset.invId);
        runInvAction([], allIds);
      };
      container.appendChild(box);
    }
  }

  function renderPendingInvitations() {
    const invs = state.pendingInvitations || [];
    const isEn = typeof uiLang !== 'undefined' && uiLang === 'en';
    const badge = $('req-badge');
    if (badge) {
      badge.style.display = invs.length ? 'inline-flex' : 'none';
      badge.textContent = String(invs.length);
    }
    const dashBadge = $('dash-req-badge');
    if (dashBadge) {
      dashBadge.style.display = invs.length ? 'inline-flex' : 'none';
      dashBadge.textContent = String(invs.length);
    }

    const card = $('pending-invitations-card');
    const listEl = $('pending-invitations-list');
    const titleEl = $('pending-inv-title');
    if (card && listEl) {
      if (!invs.length) {
        card.style.display = 'none';
        listEl.innerHTML = '';
      } else {
        if (titleEl) {
          titleEl.textContent = isEn
            ? `Pending collaboration invitations (${invs.length})`
            : `Invitations de collaboration en attente (${invs.length})`;
        }
        buildGroupedInvitationsInto(listEl, invs);
        card.style.display = 'flex';
      }
    }

    const reqList = $('requests-list');
    if (reqList) {
      if (!invs.length) {
        reqList.innerHTML = `<div class="card" style="color:var(--text-2);">${isEn ? 'No pending collaboration invitations.' : 'Aucune invitation de collaboration en attente.'}</div>`;
      } else {
        buildGroupedInvitationsInto(reqList, invs);
      }
    }
  }

  $('btn-new-shared-proj').onclick = () => {
    npImportedFiles = [];
    updateNpImportSummary();
    $('np-name').value = '';
    $('np-paste-code').value = '';
    $('new-proj-modal').classList.add('open');
    setTimeout(() => $('np-name').focus(), 50);
  };
  $('btn-np-close').onclick = $('btn-np-cancel').onclick = () => $('new-proj-modal').classList.remove('open');

  $('btn-np-create').onclick = async () => {
    const rawName = $('np-name').value.trim() || 'Nouveau projet';
    const slug = slugifyRepoName(rawName);
    let filesToPush = [];
    if (npMode === 'import') {
      if (!npImportedFiles.length) {
        filesToPush.push({ path: 'presentation.tex', b64: utf8ToB64(getTemplateContent('beamer_warsaw', rawName)) });
      } else {
        filesToPush = [...npImportedFiles];
      }
    } else if (npMode === 'paste') {
      const code = $('np-paste-code').value.trim() || getTemplateContent('beamer_warsaw', rawName);
      filesToPush.push({ path: 'main.tex', b64: utf8ToB64(code) });
    } else {
      const tpl = $('np-template-sel').value || 'ulb';
      if (tpl === 'ulb') {
        filesToPush.push({ path: 'main.tex', b64: utf8ToB64(getTemplateContent('ulb', rawName)) });
        filesToPush.push({ path: 'references.bib', b64: utf8ToB64(getTemplateContent('ulb_bib', rawName)) });
        const ulbAssets = [
          { src: './templates/ulb/ULBreport.cls', dst: 'ULBreport.cls' },
          { src: './templates/ulb/Pictures/logo-polytech.jpg', dst: 'Pictures/logo-polytech.jpg' },
          { src: './templates/ulb/Pictures/sceauULB.jpg', dst: 'Pictures/sceauULB.jpg' },
        ];
        for (const a of ulbAssets) {
          try {
            const resp = await fetch(a.src);
            if (resp.ok) {
              const ab = await resp.arrayBuffer();
              filesToPush.push({ path: a.dst, b64: bytesToBase64(new Uint8Array(ab)) });
            }
          } catch (_) {}
        }
      } else {
        filesToPush.push({ path: 'presentation.tex', b64: utf8ToB64(getTemplateContent('beamer_warsaw', rawName)) });
      }
    }
    if (!filesToPush.some((f) => f.path === '.github/workflows/compile.yml')) {
      filesToPush.push({ path: '.github/workflows/compile.yml', b64: utf8ToB64(compileWorkflowYml()) });
    }

    const btn = $('btn-np-create');
    btn.disabled = true; btn.textContent = 'Création…';
    try {
      toast(`Création de « ${rawName} » (${filesToPush.length} fichier(s))…`);
      const repoRes = state.useWorkerSession
        ? await workerApi('/api/projects', {
            method: 'POST',
            body: { name: slug, private: true, auto_init: true, description: `Projet LaTeXNC : ${rawName}` },
          })
        : await gh('/user/repos', {
            method: 'POST',
            body: { name: slug, private: true, auto_init: true, description: `Projet LaTeXNC : ${rawName}` },
          });
      const createdSlug = (repoRes.json && repoRes.json.name) || slug;
      const createdOwner = (repoRes.json && repoRes.json.owner && repoRes.json.owner.login) || state.user.login;
      const createdRef = { owner: createdOwner, repo: createdSlug };
      await gh(`${repoApi(createdRef)}/topics`, {
        method: 'PUT',
        body: { names: ['latexnc'] },
      });

      // Atomic Git Data API commit for all files & folders (inline text + throttled/retry binary blobs + fresh HEAD)
      await commitFilesAtomically(createdRef, filesToPush, {
        commitMsg: `Création du projet ${rawName} via LaTeXNC Web`,
        keepExistingTree: false,
        onProgress: (m) => { btn.textContent = m; toast(m, 3000); },
      });

      $('new-proj-modal').classList.remove('open');
      const createdObj = {
        owner: createdOwner,
        ownerType: (repoRes.json && repoRes.json.owner && repoRes.json.owner.type) || 'User',
        repo: createdSlug,
        fullName: `${createdOwner}/${createdSlug}`,
        displayName: rawName,
        isOwner: true,
        isAdmin: true,
        canWrite: true,
        isTrashed: false,
        topics: ['latexnc'],
        updatedAt: new Date().toISOString(),
        collabCount: 0,
      };
      state.repos = [createdObj, ...(state.repos || []).filter((x) => x.fullName !== createdObj.fullName)];
      renderProjectsList();
      toast(`✓ Projet « ${rawName} » créé !`);
      await openProject(createdObj);
    } catch (e) {
      toast(`Erreur création : ${e.message}`, 5000);
    } finally {
      btn.disabled = false; btn.textContent = '✓ Créer et ouvrir';
    }
  };

  // Instant stale-while-revalidate file tree cache (per repo) so sidebar appears in 0ms on reopen
  const TREE_CACHE_PREFIX = 'lnc_tree_cache_v1:';
  function readTreeCache(repoObj) {
    try {
      const key = TREE_CACHE_PREFIX + (repoObj.fullName || `${repoObj.owner}/${repoObj.repo}`);
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.files)) return null;
      return parsed;
    } catch (_) { return null; }
  }
  function writeTreeCache(repoObj, files, shas) {
    try {
      const key = TREE_CACHE_PREFIX + (repoObj.fullName || `${repoObj.owner}/${repoObj.repo}`);
      localStorage.setItem(key, JSON.stringify({ files, shas, ts: Date.now() }));
    } catch (_) {}
  }

