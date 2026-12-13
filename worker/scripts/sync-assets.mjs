/**
 * Single-source asset sync: copies web/index.html, web/app.js, and ui/tokens.css
 * into worker/public/ automatically before every `wrangler deploy` / `wrangler dev`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const workerDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(workerDir, '..');
const publicDir = path.join(workerDir, 'public');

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
  [path.join(repoRoot, 'assets', 'latexnc-logo-dark.png'), path.join(publicDir, 'favicon.png')],
];

for (const [src, dst] of copies) {
  if (!fs.existsSync(src)) {
    throw new Error(`Missing source asset: ${src}`);
  }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

console.log(`[sync-assets] Synced ${copies.length} files into worker/public/`);
