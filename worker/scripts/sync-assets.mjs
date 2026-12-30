/**
 * Single-source asset build & sync:
 *  1. Assembles `web/src/` -> `web/index.html` & `web/app.js` via `web/scripts/build-web.mjs`
 *  2. Copies `web/index.html`, `web/app.js`, `ui/tokens.css`, templates & icons into `worker/public/`
 * Runs automatically before every `wrangler deploy` / `wrangler dev`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWeb } from '../../web/scripts/build-web.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const workerDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(workerDir, '..');
const publicDir = path.join(workerDir, 'public');
const checkOnly = process.argv.includes('--check');

buildWeb({ checkOnly });

fs.mkdirSync(publicDir, { recursive: true });

const copies = [
  [path.join(repoRoot, 'web', 'index.html'), path.join(publicDir, 'index.html')],
  [path.join(repoRoot, 'web', 'app.js'), path.join(publicDir, 'app.js')],
  [path.join(repoRoot, 'ui', 'tokens.css'), path.join(publicDir, 'tokens.css')],
  [path.join(repoRoot, 'ui', 'vendor', 'tex-svg-full.js'), path.join(publicDir, 'vendor', 'tex-svg-full.js')],
  [path.join(repoRoot, 'templates', 'ulb', 'ULBreport.cls'), path.join(publicDir, 'templates', 'ulb', 'ULBreport.cls')],
  [path.join(repoRoot, 'templates', 'ulb', 'Pictures', 'logo-polytech.jpg'), path.join(publicDir, 'templates', 'ulb', 'Pictures', 'logo-polytech.jpg')],
  [path.join(repoRoot, 'templates', 'ulb', 'Pictures', 'sceauULB.jpg'), path.join(publicDir, 'templates', 'ulb', 'Pictures', 'sceauULB.jpg')],
  [path.join(repoRoot, 'assets', 'favicon.svg'), path.join(publicDir, 'favicon.svg')],
  [path.join(repoRoot, 'assets', 'favicon.ico'), path.join(publicDir, 'favicon.ico')],
  [path.join(repoRoot, 'assets', 'favicon-32.png'), path.join(publicDir, 'favicon-32.png')],
  [path.join(repoRoot, 'assets', 'latexnc-logo-dark.png'), path.join(publicDir, 'favicon.png')],
  [path.join(repoRoot, 'assets', 'brand-mark-light.png'), path.join(publicDir, 'brand-mark-light.png')],
  [path.join(repoRoot, 'assets', 'brand-mark-dark.png'), path.join(publicDir, 'brand-mark-dark.png')],
  [path.join(repoRoot, 'assets', 'atmos-dendrite-light.png'), path.join(publicDir, 'atmos-dendrite-light.png')],
  [path.join(repoRoot, 'assets', 'atmos-dendrite-dark.png'), path.join(publicDir, 'atmos-dendrite-dark.png')],
  [path.join(repoRoot, 'assets', 'latexnc-film.mp4'), path.join(publicDir, 'latexnc-film.mp4')],
];

if (checkOnly) {
  const stale = [];
  for (const [src, dst] of copies) {
    if (!fs.existsSync(src)) throw new Error(`Missing source asset: ${src}`);
    if (!fs.existsSync(dst) || !fs.readFileSync(src).equals(fs.readFileSync(dst))) {
      stale.push(path.relative(repoRoot, dst));
    }
  }
  if (stale.length) {
    throw new Error(`[sync-assets] Out of sync: ${stale.join(', ')}. Run: npm run build`);
  }
  console.log(`[sync-assets] OK (${copies.length} synced assets verified)`);
} else {
  for (const [src, dst] of copies) {
    if (!fs.existsSync(src)) {
      throw new Error(`Missing source asset: ${src}`);
    }
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
  console.log(`[sync-assets] Synced ${copies.length} files into worker/public/`);
}
