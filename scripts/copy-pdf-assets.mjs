import fs from 'node:fs';
import path from 'node:path';

const srcDir = path.resolve('node_modules/pdfjs-dist/standard_fonts');
const destDir = path.resolve('public/pdfjs/standard_fonts');

if (!fs.existsSync(srcDir)) {
  console.warn(`[copy-pdf-assets] Source not found: ${srcDir}`);
  process.exit(0);
}

fs.mkdirSync(destDir, { recursive: true });
for (const entry of fs.readdirSync(srcDir)) {
  const srcFile = path.join(srcDir, entry);
  if (fs.statSync(srcFile).isFile()) {
    fs.copyFileSync(srcFile, path.join(destDir, entry));
  }
}
