import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { zipFiles, unzipFile } from '@/lib/engines/zip';
import { compressPdf, mergePdfs } from '@/lib/engines/pdf';

describe('zip engine', () => {
  it('round-trips multiple files and deduplicates colliding names', async () => {
    const f1 = new File(['first content'], 'notes.txt', { type: 'text/plain' });
    const f2 = new File(['second content'], 'notes.txt', { type: 'text/plain' });

    const zipped = await zipFiles([f1, f2]);
    expect(zipped.filename).toBe('archive.zip');
    expect(zipped.outputBytes).toBeGreaterThan(0);

    const archiveFile = new File([zipped.blob], zipped.filename, { type: 'application/zip' });
    const extracted = await unzipFile(archiveFile);
    const names = extracted.map((f) => f.name).sort();
    expect(names).toEqual(['notes (1).txt', 'notes.txt']);

    const texts = await Promise.all(extracted.map(async (f) => [f.name, await f.text()]));
    expect(Object.fromEntries(texts)).toEqual({
      'notes.txt': 'first content',
      'notes (1).txt': 'second content',
    });
  });

  it('round-trips mixed compressible (.txt) and precompressed (.jpg) entries', async () => {
    const txt = new File(['hello world '.repeat(20)], 'readme.txt', { type: 'text/plain' });
    const jpgBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const jpg = new File([jpgBytes], 'photo.jpg', { type: 'image/jpeg' });

    const zipped = await zipFiles([txt, jpg]);
    const archiveFile = new File([zipped.blob], zipped.filename, { type: 'application/zip' });
    const extracted = await unzipFile(archiveFile);

    expect(extracted.map((f) => f.name).sort()).toEqual(['photo.jpg', 'readme.txt']);
    const extractedJpg = extracted.find((f) => f.name === 'photo.jpg')!;
    expect(new Uint8Array(await extractedJpg.arrayBuffer())).toEqual(jpgBytes);
  });
});

describe('pdf engines', () => {
  it('merges 1-page and 2-page PDFs into a 3-page PDF', async () => {
    const doc1 = await PDFDocument.create();
    doc1.addPage();
    const bytes1 = await doc1.save();

    const doc2 = await PDFDocument.create();
    doc2.addPage();
    doc2.addPage();
    const bytes2 = await doc2.save();

    const file1 = new File([new Uint8Array(bytes1)], 'one.pdf', { type: 'application/pdf' });
    const file2 = new File([new Uint8Array(bytes2)], 'two.pdf', { type: 'application/pdf' });

    const result = await mergePdfs([file1, file2]);
    expect(result.filename).toBe('merged.pdf');

    const mergedDoc = await PDFDocument.load(await result.blob.arrayBuffer());
    expect(mergedDoc.getPageCount()).toBe(3);
  });

  it('compresses a PDF in lossless mode while preserving page count', async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    doc.addPage();
    const bytes = await doc.save({ useObjectStreams: false });
    const file = new File([new Uint8Array(bytes)], 'sample.pdf', { type: 'application/pdf' });

    const result = await compressPdf(file, { preset: 'lossless' });
    expect(result.filename).toBe('sample-compressed.pdf');
    expect(result.engineLabel).toBe('Lossless');

    const outDoc = await PDFDocument.load(await result.blob.arrayBuffer());
    expect(outDoc.getPageCount()).toBe(2);
  });
});
