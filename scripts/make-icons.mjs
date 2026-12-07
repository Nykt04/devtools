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

console.log('Generated public/icons/icon-192.png and public/icons/icon-512.png');
