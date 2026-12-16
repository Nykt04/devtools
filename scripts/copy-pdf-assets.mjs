import fs from 'node:fs';
import path from 'node:path';

const ASSET_DIRS = ['standard_fonts', 'cmaps', 'wasm', 'iccs'];
const pdfjsRoot = path.resolve('node_modules/pdfjs-dist');
const destRoot = path.resolve('public/pdfjs');

for (const dir of ASSET_DIRS) {
  const srcDir = path.join(pdfjsRoot, dir);
  const destDir = path.join(destRoot, dir);

  if (!fs.existsSync(srcDir)) {
    console.warn(`[copy-pdf-assets] Source not found: ${srcDir}`);
    continue;
  }

  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir)) {
    if (entry.startsWith('LICENSE')) continue;
    const srcFile = path.join(srcDir, entry);
    if (fs.statSync(srcFile).isFile()) {
      fs.copyFileSync(srcFile, path.join(destDir, entry));
    }
  }
}
