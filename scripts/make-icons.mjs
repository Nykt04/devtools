import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const svgPath = path.resolve('src/app/icon.svg');
const outDir = path.resolve('public/icons');

await fs.mkdir(outDir, { recursive: true });
const svgBuffer = await fs.readFile(svgPath);

for (const size of [192, 512]) {
  await sharp(svgBuffer)
    .resize(size, size)
    .png()
    .toFile(path.join(outDir, `icon-${size}.png`));
}

// Maskable icon places the artwork inside the 80% safe zone on a full-bleed background
await sharp(svgBuffer)
  .resize(384, 384)
  .extend({
    top: 64,
    bottom: 64,
    left: 64,
    right: 64,
    background: { r: 0, g: 0, b: 0, alpha: 1 },
  })
  .png()
  .toFile(path.join(outDir, 'icon-maskable-512.png'));

console.log(
  'Generated public/icons/icon-192.png, icon-512.png, and icon-maskable-512.png',
);
