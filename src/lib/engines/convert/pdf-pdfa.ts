import {
  EncryptedPDFError,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRef,
  PDFString,
} from 'pdf-lib';
import { throwIfAborted, type EngineResult, type ProgressCallback } from '../types';
import {
  DEFAULT_PDF_TO_PDFA_OPTIONS,
  type PdfALevel,
  type PdfToPdfAOptions,
} from './options';
import { openPdfDocument } from './pdfjs-loader';

const MAX_CANVAS_DIM = 8192;
const FORBIDDEN_MULTIMEDIA_SUBTYPES = new Set([
  'RichMedia',
  'Movie',
  'Sound',
  'Screen',
  '3D',
]);

function buildSrgbIccV2Profile(): Uint8Array {
  const buf = new ArrayBuffer(512);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  const writeAscii = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      bytes[off + i] = str.charCodeAt(i);
    }
  };
  const writeS15Fixed16 = (off: number, val: number) => {
    view.setInt32(off, Math.round(val * 65536), false);
  };

  // 128-byte ICC v2.1 header
  view.setUint32(4, 0, false); // Preferred CMM
  view.setUint32(8, 0x02100000, false); // Version 2.1.0
  writeAscii(12, 'mntr'); // Display device profile
  writeAscii(16, 'RGB '); // Color space
  writeAscii(20, 'XYZ '); // PCS
  view.setUint16(24, 2024, false);
  view.setUint16(26, 1, false);
  view.setUint16(28, 1, false);
  writeAscii(36, 'acsp'); // Profile file signature
  writeAscii(40, 'APPL'); // Primary platform
  writeAscii(48, 'IEC '); // Device manufacturer
  writeAscii(52, 'sRGB'); // Device model
  // D50 PCS illuminant
  writeS15Fixed16(68, 0.9642);
  writeS15Fixed16(72, 1.0);
  writeS15Fixed16(76, 0.8249);
  writeAscii(80, 'IEC '); // Profile creator

  const tags: Array<{ sig: string; offset: number; size: number }> = [];
  const tagCount = 10;
  let cursor = 128 + 4 + tagCount * 12;

  const addTagData = (sig: string, writer: (off: number) => number) => {
    const start = cursor;
    const size = writer(start);
    const padded = (size + 3) & ~3;
    cursor = start + padded;
    const entry = { sig, offset: start, size };
    tags.push(entry);
    return entry;
  };

  const descText = 'sRGB IEC61966-2-1\0';
  addTagData('desc', (off) => {
    writeAscii(off, 'desc');
    view.setUint32(off + 4, 0, false);
    view.setUint32(off + 8, descText.length, false);
    writeAscii(off + 12, descText);
    const tail = off + 12 + descText.length;
    view.setUint32(tail, 0, false);
    view.setUint32(tail + 4, 0, false);
    view.setUint16(tail + 8, 0, false);
    bytes[tail + 10] = 0;
    return 12 + descText.length + 79;
  });

  const cprtText = 'Public Domain\0';
  addTagData('cprt', (off) => {
    writeAscii(off, 'text');
    view.setUint32(off + 4, 0, false);
    writeAscii(off + 8, cprtText);
    return 8 + cprtText.length;
  });

  const addXyzTag = (sig: string, x: number, y: number, z: number) => {
    addTagData(sig, (off) => {
      writeAscii(off, 'XYZ ');
      view.setUint32(off + 4, 0, false);
      writeS15Fixed16(off + 8, x);
      writeS15Fixed16(off + 12, y);
      writeS15Fixed16(off + 16, z);
      return 20;
    });
  };

  addXyzTag('wtpt', 0.95045, 1.0, 1.08905);
  addXyzTag('bkpt', 0, 0, 0);
  addXyzTag('rXYZ', 0.43607, 0.22250, 0.01393);
  addXyzTag('gXYZ', 0.38515, 0.71687, 0.09710);
  addXyzTag('bXYZ', 0.14307, 0.06061, 0.71417);

  const trc = addTagData('rTRC', (off) => {
    writeAscii(off, 'curv');
    view.setUint32(off + 4, 0, false);
    view.setUint32(off + 8, 1, false);
    view.setUint16(off + 12, 0x0233, false); // gamma 2.2
    return 14;
  });
  tags.push({ sig: 'gTRC', offset: trc.offset, size: trc.size });
  tags.push({ sig: 'bTRC', offset: trc.offset, size: trc.size });

  view.setUint32(128, tags.length, false);
  for (let i = 0; i < tags.length; i++) {
    const tOff = 132 + i * 12;
    writeAscii(tOff, tags[i].sig);
    view.setUint32(tOff + 4, tags[i].offset, false);
    view.setUint32(tOff + 8, tags[i].size, false);
  }

  view.setUint32(0, cursor, false);
  return bytes.slice(0, cursor);
}

const SRGB_ICC_PROFILE: Uint8Array = buildSrgbIccV2Profile();

function fileStem(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(0, idx) : name;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildPdfAXmpPacket(level: PdfALevel, title: string, nowIso: string): Uint8Array {
  const part = level === '1b' ? '1' : level === '2b' ? '2' : '3';
  const safeTitle = escapeXml(title);
  const safeDate = escapeXml(nowIso);
  const xml =
    `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>\n` +
    `<x:xmpmeta xmlns:x="adobe:ns:meta/">\n` +
    `  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n` +
    `    <rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/">\n` +
    `      <pdfaid:part>${part}</pdfaid:part>\n` +
    `      <pdfaid:conformance>B</pdfaid:conformance>\n` +
    `    </rdf:Description>\n` +
    `    <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">\n` +
    `      <dc:title>\n` +
    `        <rdf:Alt>\n` +
    `          <rdf:li xml:lang="x-default">${safeTitle}</rdf:li>\n` +
    `        </rdf:Alt>\n` +
    `      </dc:title>\n` +
    `    </rdf:Description>\n` +
    `    <rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/">\n` +
    `      <xmp:CreatorTool>DevTools</xmp:CreatorTool>\n` +
    `      <xmp:CreateDate>${safeDate}</xmp:CreateDate>\n` +
    `      <xmp:ModifyDate>${safeDate}</xmp:ModifyDate>\n` +
    `    </rdf:Description>\n` +
    `    <rdf:Description rdf:about="" xmlns:pdf="http://ns.adobe.com/pdf/1.3/">\n` +
    `      <pdf:Producer>DevTools PDF/A Engine</pdf:Producer>\n` +
    `    </rdf:Description>\n` +
    `  </rdf:RDF>\n` +
    `</x:xmpmeta>\n` +
    `<?xpacket end="w"?>`;
  return new TextEncoder().encode(xml);
}

function generateRandomHexId(): string {
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
}

function lookupDict(pdfDoc: PDFDocument, obj: unknown): PDFDict | undefined {
  if (!obj) return undefined;
  const resolved = pdfDoc.context.lookup(obj as Parameters<typeof pdfDoc.context.lookup>[0]);
  return resolved instanceof PDFDict ? resolved : undefined;
}

function lookupArray(pdfDoc: PDFDocument, obj: unknown): PDFArray | undefined {
  if (!obj) return undefined;
  const resolved = pdfDoc.context.lookup(obj as Parameters<typeof pdfDoc.context.lookup>[0]);
  return resolved instanceof PDFArray ? resolved : undefined;
}

function isJavaScriptAction(pdfDoc: PDFDocument, actionObj: unknown): boolean {
  const dict = lookupDict(pdfDoc, actionObj);
  if (!dict) return false;
  const actionType = dict.get(PDFName.of('S'));
  if (actionType instanceof PDFName && actionType === PDFName.of('JavaScript')) {
    return true;
  }
  if (dict.has(PDFName.of('JS'))) {
    return true;
  }
  return false;
}

function stripForbiddenPdfAFeatures(pdfDoc: PDFDocument, level: PdfALevel): void {
  const { catalog, context } = pdfDoc;

  catalog.delete(PDFName.of('JS'));
  catalog.delete(PDFName.of('JavaScript'));
  catalog.delete(PDFName.of('AA'));

  const openAction = catalog.get(PDFName.of('OpenAction'));
  if (openAction && isJavaScriptAction(pdfDoc, openAction)) {
    catalog.delete(PDFName.of('OpenAction'));
  }

  const namesDict = lookupDict(pdfDoc, catalog.get(PDFName.of('Names')));
  if (namesDict) {
    namesDict.delete(PDFName.of('JavaScript'));
    if (level !== '3b') {
      namesDict.delete(PDFName.of('EmbeddedFiles'));
    }
  }

  if (level !== '3b') {
    catalog.delete(PDFName.of('AF'));
  }

  for (const page of pdfDoc.getPages()) {
    page.node.delete(PDFName.of('AA'));
    page.node.delete(PDFName.of('JS'));
    page.node.delete(PDFName.of('JavaScript'));
    if (level !== '3b') {
      page.node.delete(PDFName.of('AF'));
    }

    const annotsArr = lookupArray(pdfDoc, page.node.get(PDFName.of('Annots')));
    if (!annotsArr) continue;

    const keptAnnots: PDFRef[] = [];
    const keptObjects: unknown[] = [];

    for (let i = 0; i < annotsArr.size(); i++) {
      const item = annotsArr.get(i);
      const annotDict = lookupDict(pdfDoc, item);
      if (!annotDict) continue;

      const subtype = annotDict.get(PDFName.of('Subtype'));
      if (subtype instanceof PDFName && FORBIDDEN_MULTIMEDIA_SUBTYPES.has(subtype.decodeText())) {
        continue;
      }

      annotDict.delete(PDFName.of('AA'));
      annotDict.delete(PDFName.of('JS'));
      annotDict.delete(PDFName.of('JavaScript'));
      if (level !== '3b') {
        annotDict.delete(PDFName.of('AF'));
      }
      const action = annotDict.get(PDFName.of('A'));
      if (action && isJavaScriptAction(pdfDoc, action)) {
        annotDict.delete(PDFName.of('A'));
      }

      if (item instanceof PDFRef) {
        keptAnnots.push(item);
      } else {
        keptObjects.push(item);
      }
    }

    if (keptAnnots.length === 0 && keptObjects.length === 0) {
      page.node.delete(PDFName.of('Annots'));
    } else {
      const nextAnnots = PDFArray.withContext(context);
      for (const ref of keptAnnots) nextAnnots.push(ref);
      for (const obj of keptObjects) {
        if (obj instanceof PDFDict) nextAnnots.push(context.register(obj));
      }
      page.node.set(PDFName.of('Annots'), nextAnnots);
    }
  }
}

function applyPdfAMetadataAndIntent(pdfDoc: PDFDocument, level: PdfALevel, title: string): void {
  const { catalog, context } = pdfDoc;
  const now = new Date();

  pdfDoc.setTitle(title);
  pdfDoc.setCreator('DevTools');
  pdfDoc.setProducer('DevTools PDF/A Engine');
  pdfDoc.setCreationDate(now);
  pdfDoc.setModificationDate(now);

  // sRGB ICC v2 OutputIntent
  const iccStream = context.flateStream(SRGB_ICC_PROFILE, {
    N: 3,
    Alternate: 'DeviceRGB',
  });
  const iccRef = context.register(iccStream);

  const outputIntentDict = context.obj({
    Type: 'OutputIntent',
    S: 'GTS_PDFA1',
    OutputConditionIdentifier: PDFString.of('sRGB IEC61966-2-1'),
    Info: PDFString.of('sRGB IEC61966-2-1'),
    RegistryName: PDFString.of('http://www.color.org'),
    DestOutputProfile: iccRef,
  });
  const outputIntents = PDFArray.withContext(context);
  outputIntents.push(context.register(outputIntentDict));
  catalog.set(PDFName.of('OutputIntents'), outputIntents);

  // Uncompressed XMP Metadata stream
  const xmpBytes = buildPdfAXmpPacket(level, title, now.toISOString());
  const metadataStream = context.stream(xmpBytes, {
    Type: 'Metadata',
    Subtype: 'XML',
  });
  const metadataRef = context.register(metadataStream);
  catalog.set(PDFName.of('Metadata'), metadataRef);

  // Ensure trailer /ID is present
  const existingId = context.trailerInfo.ID;
  const hasValidId =
    existingId instanceof PDFArray &&
    existingId.size() >= 2;
  if (!hasValidId) {
    const idHex = generateRandomHexId();
    const idArray = PDFArray.withContext(context);
    idArray.push(PDFHexString.of(idHex));
    idArray.push(PDFHexString.of(idHex));
    context.trailerInfo.ID = idArray;
  }
}

function canvasToImageBytes(
  canvas: HTMLCanvasElement,
): Promise<{ bytes: Uint8Array; kind: 'jpg' | 'png' }> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          blob.arrayBuffer().then(
            (buf) => resolve({ bytes: new Uint8Array(buf), kind: 'jpg' }),
            reject,
          );
          return;
        }
        canvas.toBlob(
          (pngBlob) => {
            if (!pngBlob) {
              reject(new Error('Failed to encode flattened PDF page image.'));
              return;
            }
            pngBlob.arrayBuffer().then(
              (buf) => resolve({ bytes: new Uint8Array(buf), kind: 'png' }),
              reject,
            );
          },
          'image/png',
        );
      },
      'image/jpeg',
      0.92,
    );
  });
}

async function flattenPdfToPdfADoc(
  buffer: ArrayBuffer,
  signal?: AbortSignal,
  onProgress?: ProgressCallback,
): Promise<PDFDocument> {
  if (typeof document === 'undefined') {
    throw new Error('PDF/A flatten mode requires a browser environment.');
  }

  const { doc } = await openPdfDocument(buffer);
  const totalPages = doc.numPages;
  if (totalPages === 0) {
    await doc.destroy().catch(() => undefined);
    throw new Error('This PDF has no pages to convert.');
  }

  const outDoc = await PDFDocument.create();
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    await doc.destroy().catch(() => undefined);
    throw new Error('Could not initialize 2D canvas context.');
  }

  try {
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      throwIfAborted(signal);
      const page = await doc.getPage(pageNum);
      try {
        const origViewport = page.getViewport({ scale: 1 });
        const origW = Math.max(1, origViewport.width);
        const origH = Math.max(1, origViewport.height);
        const maxDim = Math.max(origW, origH);
        const scale = Math.min(2.0, MAX_CANVAS_DIM / maxDim);
        const viewport = page.getViewport({ scale });

        canvas.width = Math.max(1, Math.min(MAX_CANVAS_DIM, Math.floor(viewport.width)));
        canvas.height = Math.max(1, Math.min(MAX_CANVAS_DIM, Math.floor(viewport.height)));

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({ canvas, canvasContext: ctx, viewport }).promise;
        throwIfAborted(signal);

        const { bytes, kind } = await canvasToImageBytes(canvas);
        throwIfAborted(signal);

        const embedded =
          kind === 'jpg' ? await outDoc.embedJpg(bytes) : await outDoc.embedPng(bytes);
        const outPage = outDoc.addPage([origW, origH]);
        outPage.drawImage(embedded, {
          x: 0,
          y: 0,
          width: origW,
          height: origH,
        });
      } finally {
        page.cleanup();
      }
      onProgress?.(0.1 + (pageNum / totalPages) * 0.75, 'process');
    }
  } finally {
    await doc.destroy().catch(() => undefined);
  }

  return outDoc;
}

export async function pdfToPdfA(
  buffer: ArrayBuffer,
  fileName: string,
  options: PdfToPdfAOptions & { signal?: AbortSignal; onProgress?: ProgressCallback } = {},
): Promise<EngineResult> {
  const {
    level = DEFAULT_PDF_TO_PDFA_OPTIONS.level,
    mode = DEFAULT_PDF_TO_PDFA_OPTIONS.mode,
    signal,
    onProgress,
  } = options;

  throwIfAborted(signal);
  if (!buffer || buffer.byteLength === 0) {
    throw new Error('This file is empty (0 bytes) and has no content to convert.');
  }

  onProgress?.(0.05, 'process');

  const stem = fileStem(fileName);
  let pdfDoc: PDFDocument;

  if (mode === 'flatten') {
    pdfDoc = await flattenPdfToPdfADoc(buffer, signal, onProgress);
  } else {
    try {
      pdfDoc = await PDFDocument.load(buffer, {
        ignoreEncryption: false,
        updateMetadata: false,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err ?? '');
      if (err instanceof EncryptedPDFError || /encrypted|password/i.test(msg)) {
        throw new Error('This PDF is password-protected. Remove the password and try again.');
      }
      throw new Error('This PDF appears corrupted or is not a valid PDF document.');
    }

    if (pdfDoc.isEncrypted) {
      throw new Error('This PDF is password-protected. Remove the password and try again.');
    }
    if (pdfDoc.getPageCount() === 0) {
      throw new Error('This PDF has no pages to convert.');
    }
    onProgress?.(0.45, 'process');
  }

  throwIfAborted(signal);

  stripForbiddenPdfAFeatures(pdfDoc, level);
  applyPdfAMetadataAndIntent(pdfDoc, level, stem);
  onProgress?.(0.85, 'process');

  const saved = await pdfDoc.save({
    useObjectStreams: level !== '1b',
  });
  throwIfAborted(signal);

  const copy = new Uint8Array(saved.byteLength);
  copy.set(saved);
  const blob = new Blob([copy.buffer], { type: 'application/pdf' });
  onProgress?.(1, 'process');

  return {
    blob,
    filename: `${stem}-pdfa-${level}.pdf`,
    originalBytes: buffer.byteLength,
    outputBytes: blob.size,
    engineLabel: `PDF → PDF/A-${level.toUpperCase()} (${mode === 'flatten' ? 'Flattened' : 'Vector'})`,
  };
}
