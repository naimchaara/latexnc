/**
 * Zero-dependency deterministic frontend assembler for LaTeXNC.
 *
 * Combines the modular source files in `web/src/` into the production single-file
 * CSP-compliant outputs `web/index.html` and `web/app.js`.
 *
 * Usage:
 *   node web/scripts/build-web.mjs          # Assemble web/index.html & web/app.js
 *   node web/scripts/build-web.mjs --check  # Verify outputs match web/src/ (CI / PR check)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(__dirname, '..');
const srcDir = path.join(webDir, 'src');

export const STYLE_MODULES = [
  'styles/01-base-theme.css',
  'styles/02-studio-editor.css',
  'styles/03-pdf-modals.css',
  'styles/04-dashboard.css',
  'styles/05-visual-review.css',
  'styles/06-ai-copilot.css',
  'styles/07-mobile.css',
];

export const HTML_HEAD_MODULE = 'html/01-head.html';

export const HTML_BODY_MODULES = [
  'html/02-landing.html',
  'html/03-dashboard.html',
  'html/04-studio-editor.html',
  'html/05-community-admin.html',
  'html/06-modals-footer.html',
];

export const JS_MODULES = [
  'js/01-core-state.js',
  'js/02-auth-directory.js',
  'js/03-projects-dashboard.js',
  'js/04-project-tags.js',
  'js/05-project-create-zip.js',
  'js/06-editor-highlight.js',
  'js/07-zoom-mobile.js',
  'js/08-layout-splitters.js',
  'js/09-realtime-collab.js',
  'js/10-file-tree-git.js',
  'js/11-editor-toolbar.js',
  'js/12-pdf-synctex.js',
  'js/13-studio-modals.js',
  'js/14-review-mode.js',
  'js/15-math-preview.js',
  'js/16-visual-editor.js',
  'js/17-productivity.js',
  'js/18-ai-copilot.js',
  'js/19-i18n-boot.js',
];

function readSrc(relPath) {
  const full = path.join(srcDir, relPath);
  if (!fs.existsSync(full)) {
    throw new Error(`[build-web] Missing source module: web/src/${relPath}`);
  }
  return fs.readFileSync(full, 'utf8');
}

function sha256(str) {
  return crypto.createHash('sha256').update(str, 'utf8').digest('hex').slice(0, 12);
}

export function buildWeb({ checkOnly = false } = {}) {
  const htmlParts = [
    readSrc(HTML_HEAD_MODULE),
    ...STYLE_MODULES.map(readSrc),
    ...HTML_BODY_MODULES.map(readSrc),
  ];
  const assembledHtml = htmlParts.join('');
  const assembledJs = JS_MODULES.map(readSrc).join('');

  const outHtmlPath = path.join(webDir, 'index.html');
  const outJsPath = path.join(webDir, 'app.js');

  if (checkOnly) {
    const curHtml = fs.existsSync(outHtmlPath) ? fs.readFileSync(outHtmlPath, 'utf8') : '';
    const curJs = fs.existsSync(outJsPath) ? fs.readFileSync(outJsPath, 'utf8') : '';
    const mismatches = [];
    if (curHtml !== assembledHtml) mismatches.push('web/index.html');
    if (curJs !== assembledJs) mismatches.push('web/app.js');
    if (mismatches.length) {
      throw new Error(`[build-web] Out of sync with web/src/: ${mismatches.join(', ')}. Run: npm run build`);
    }
    console.log(`[build-web] OK (index.html ${sha256(assembledHtml)}, app.js ${sha256(assembledJs)})`);
    return { htmlHash: sha256(assembledHtml), jsHash: sha256(assembledJs) };
  }

  fs.writeFileSync(outHtmlPath, assembledHtml, 'utf8');
  fs.writeFileSync(outJsPath, assembledJs, 'utf8');
  console.log(
    `[build-web] Built web/index.html (${STYLE_MODULES.length} CSS + ${1 + HTML_BODY_MODULES.length} HTML -> ${sha256(assembledHtml)}) & web/app.js (${JS_MODULES.length} JS -> ${sha256(assembledJs)})`,
  );
  return { htmlHash: sha256(assembledHtml), jsHash: sha256(assembledJs) };
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  buildWeb({ checkOnly: process.argv.includes('--check') });
}
