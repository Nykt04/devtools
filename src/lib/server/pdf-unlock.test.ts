import { createRequire } from 'node:module';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { POST } from '@/app/api/unlock-pdf/route';
import { inspectClientPdf } from '@/lib/engines/pdf-unlock-client';
import { MAX_UNLOCK_PDF_BYTES, buildUnlockedFilename, hasPdfMagicBytes } from '@/lib/pdf-unlock-shared';
import {
  PdfUnlockError,
  checkUnlockRateLimit,
  inspectPdfEncryption,
  isRequestHttpsAllowed,
  resetUnlockRateLimit,
  unlockPdfBytes,
} from '@/lib/server/pdf-unlock';

interface TestQpdf {
  callMain: (args: string[]) => number;
  FS: {
    init: (
      stdin: null,
      stdout: (ch: number | null) => void,
      stderr: (ch: number | null) => void,
    ) => void;
    writeFile: (p: string, data: Uint8Array) => void;
    readFile: (p: string) => Uint8Array;
    unlink: (p: string) => void;
  };
}

async function encryptPdfWithQpdf(
  plainBytes: Uint8Array,
  userPassword: string,
  ownerPassword: string,
  extraArgs: string[] = [],
): Promise<Uint8Array> {
  const req = createRequire(import.meta.url);
  const mod = req('@neslinesli93/qpdf-wasm') as
    | ((opts: Record<string, unknown>) => Promise<TestQpdf>)
    | { default: (opts: Record<string, unknown>) => Promise<TestQpdf> };
  const createQpdf = typeof mod === 'function' ? mod : mod.default;
  const wasmPath = req.resolve('@neslinesli93/qpdf-wasm/dist/qpdf.wasm');

  const qpdf = await createQpdf({
    locateFile: () => wasmPath,
    noInitialRun: true,
    noFSInit: true,
    preRun: [(m: TestQpdf) => m.FS.init(null, () => {}, () => {})],
  });

  const prevExit = process.exitCode;
  try {
    qpdf.FS.writeFile('/plain.pdf', plainBytes);
    const rc = qpdf.callMain([
      '--encrypt',
      userPassword,
      ownerPassword,
      '256',
      ...extraArgs,
      '--',
      '/plain.pdf',
      '/enc.pdf',
    ]);
    if (rc !== 0) {
      throw new Error(`qpdf --encrypt failed with code ${rc}`);
    }
    return new Uint8Array(qpdf.FS.readFile('/enc.pdf'));
  } finally {
    process.exitCode = prevExit;
    try {
      qpdf.FS.unlink('/plain.pdf');
    } catch {}
    try {
      qpdf.FS.unlink('/enc.pdf');
    } catch {}
  }
}

function makeUploadRequest(
  bytes: Uint8Array,
  filename: string,
  password?: string,
  headers: Record<string, string> = {},
): Request {
  const form = new FormData();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  form.append('file', new File([copy.buffer], filename, { type: 'application/pdf' }));
  if (password !== undefined) {
    form.append('password', password);
  }
  return new Request('https://devtools.test/api/unlock-pdf', {
    method: 'POST',
    body: form,
    headers,
  });
}

describe('PDF unlock service and API', () => {
  let plainPdf: Uint8Array;
  let userProtectedPdf: Uint8Array;
  let ownerOnlyPdf: Uint8Array;
  const corruptedPdf = new TextEncoder().encode('%PDF-1.7\nthis is corrupted pdf content');
  const nonPdfBytes = new TextEncoder().encode('not a pdf document at all');

  beforeAll(async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([300, 200]);
    page.drawText('Authorized PDF Content', { x: 24, y: 100, size: 14, font });
    plainPdf = new Uint8Array(await doc.save());

    userProtectedPdf = await encryptPdfWithQpdf(plainPdf, 'open-sesame', 'owner-secret');
    ownerOnlyPdf = await encryptPdfWithQpdf(plainPdf, '', 'owner-secret', [
      '--print=none',
      '--modify=none',
    ]);
  });

  beforeEach(() => {
    resetUnlockRateLimit();
  });

  it('unlocks a user-password protected PDF when given the correct password', async () => {
    expect(await inspectPdfEncryption(userProtectedPdf)).toBe('user-password');

    const result = await unlockPdfBytes(userProtectedPdf, 'open-sesame');
    expect(result.encryptionState).toBe('user-password');
    expect(hasPdfMagicBytes(result.bytes)).toBe(true);
    expect(await inspectPdfEncryption(result.bytes)).toBe('unencrypted');

    const loaded = await PDFDocument.load(result.bytes);
    expect(loaded.getPageCount()).toBe(1);
    expect(loaded.isEncrypted).toBe(false);
  });

  it('unlocks an owner-password-only PDF without requiring a password', async () => {
    expect(await inspectPdfEncryption(ownerOnlyPdf)).toBe('owner-only');

    const result = await unlockPdfBytes(ownerOnlyPdf, '');
    expect(result.encryptionState).toBe('owner-only');
    expect(await inspectPdfEncryption(result.bytes)).toBe('unencrypted');

    const loaded = await PDFDocument.load(result.bytes);
    expect(loaded.getPageCount()).toBe(1);
    expect(loaded.isEncrypted).toBe(false);
  });

  it('rejects a wrong password with INCORRECT_PASSWORD and never leaks it', async () => {
    const wrongPw = 'super-wrong-secret-999';
    let caught: unknown;
    try {
      await unlockPdfBytes(userProtectedPdf, wrongPw);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(PdfUnlockError);
    const err = caught as PdfUnlockError;
    expect(err.code).toBe('INCORRECT_PASSWORD');
    expect(err.status).toBe(401);
    expect(err.message).toBe('Incorrect password');
    expect(err.message).not.toContain(wrongPw);
  });

  it('detects and rejects an unencrypted PDF as NOT_ENCRYPTED', async () => {
    expect(await inspectPdfEncryption(plainPdf)).toBe('unencrypted');

    await expect(unlockPdfBytes(plainPdf, '')).rejects.toMatchObject({
      code: 'NOT_ENCRYPTED',
      status: 422,
    });
  });

  it('rejects a corrupted PDF with CORRUPTED_PDF', async () => {
    await expect(inspectPdfEncryption(corruptedPdf)).rejects.toMatchObject({
      code: 'CORRUPTED_PDF',
      status: 422,
    });

    await expect(unlockPdfBytes(corruptedPdf, 'any')).rejects.toMatchObject({
      code: 'CORRUPTED_PDF',
      status: 422,
    });
  });

  it('rejects files without %PDF- magic bytes regardless of extension', async () => {
    await expect(unlockPdfBytes(nonPdfBytes, 'any')).rejects.toMatchObject({
      code: 'INVALID_FILE_TYPE',
      status: 400,
    });
  });

  it('POST /api/unlock-pdf returns unlocked PDF stream on valid password', async () => {
    const req = makeUploadRequest(userProtectedPdf, 'invoice.pdf', 'open-sesame', {
      'x-forwarded-for': '198.51.100.1',
    });
    const res = await POST(req);

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toContain('invoice-unlocked.pdf');
    expect(res.headers.get('cache-control')).toContain('no-store');

    const body = new Uint8Array(await res.arrayBuffer());
    expect(hasPdfMagicBytes(body)).toBe(true);
    const loaded = await PDFDocument.load(body);
    expect(loaded.getPageCount()).toBe(1);
    expect(loaded.isEncrypted).toBe(false);
  });

  it('POST /api/unlock-pdf returns structured errors for wrong password, unencrypted, corrupted, and oversized files', async () => {
    const wrongRes = await POST(
      makeUploadRequest(userProtectedPdf, 'locked.pdf', 'bad-pw', {
        'x-forwarded-for': '198.51.100.2',
      }),
    );
    expect(wrongRes.status).toBe(401);
    expect(await wrongRes.json()).toEqual({
      code: 'INCORRECT_PASSWORD',
      error: 'Incorrect password',
    });

    const plainRes = await POST(
      makeUploadRequest(plainPdf, 'plain.pdf', '', {
        'x-forwarded-for': '198.51.100.2',
      }),
    );
    expect(plainRes.status).toBe(422);
    expect(await plainRes.json()).toMatchObject({ code: 'NOT_ENCRYPTED' });

    const corruptRes = await POST(
      makeUploadRequest(corruptedPdf, 'broken.pdf', 'pw', {
        'x-forwarded-for': '198.51.100.2',
      }),
    );
    expect(corruptRes.status).toBe(422);
    expect(await corruptRes.json()).toMatchObject({ code: 'CORRUPTED_PDF' });

    const fakePdfRes = await POST(
      makeUploadRequest(nonPdfBytes, 'fake.pdf', 'pw', {
        'x-forwarded-for': '198.51.100.2',
      }),
    );
    expect(fakePdfRes.status).toBe(400);
    expect(await fakePdfRes.json()).toMatchObject({ code: 'INVALID_FILE_TYPE' });

    const tooLargeReq = new Request('https://devtools.test/api/unlock-pdf', {
      method: 'POST',
      headers: {
        'x-forwarded-for': '198.51.100.3',
        'content-length': String(MAX_UNLOCK_PDF_BYTES + 2 * 1024 * 1024),
      },
      body: 'ignored',
    });
    const tooLargeRes = await POST(tooLargeReq);
    expect(tooLargeRes.status).toBe(413);
    expect(await tooLargeRes.json()).toMatchObject({ code: 'FILE_TOO_LARGE' });
  });

  it('enforces per-IP rate limiting and HTTPS in production', () => {
    const ip = '203.0.113.42';
    const baseTime = 1_700_000_000_000;
    for (let i = 0; i < 20; i++) {
      expect(checkUnlockRateLimit(ip, baseTime + i).allowed).toBe(true);
    }
    const blocked = checkUnlockRateLimit(ip, baseTime + 25);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);

    // HTTPS enforcement checks
    const prodHttp = new Request('http://example.com/api/unlock-pdf', { method: 'POST' });
    const prodForwardedHttp = new Request('https://example.com/api/unlock-pdf', {
      method: 'POST',
      headers: { 'x-forwarded-proto': 'http' },
    });
    const prodHttps = new Request('https://example.com/api/unlock-pdf', { method: 'POST' });
    const localHttp = new Request('http://localhost:3000/api/unlock-pdf', {
      method: 'POST',
      headers: { 'x-forwarded-proto': 'http', 'x-forwarded-host': 'localhost:3000' },
    });
    const proxiedHttp = new Request('http://127.0.0.1:3000/api/unlock-pdf', {
      method: 'POST',
      headers: { 'x-forwarded-proto': 'http', 'x-forwarded-host': 'example.com' },
    });

    expect(isRequestHttpsAllowed(prodHttp, 'production')).toBe(false);
    expect(isRequestHttpsAllowed(prodForwardedHttp, 'production')).toBe(false);
    expect(isRequestHttpsAllowed(proxiedHttp, 'production')).toBe(false);
    expect(isRequestHttpsAllowed(prodHttps, 'production')).toBe(true);
    expect(isRequestHttpsAllowed(localHttp, 'production')).toBe(true);
    expect(isRequestHttpsAllowed(prodHttp, 'development')).toBe(true);
  });

  it('client inspector accurately classifies plain, owner-only, user-password, corrupted, and fake PDFs', async () => {
    const toFile = (bytes: Uint8Array, name: string) => {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      return new File([copy.buffer], name, { type: 'application/pdf' });
    };

    expect(await inspectClientPdf(toFile(plainPdf, 'plain.pdf'))).toEqual({
      kind: 'unencrypted',
    });
    expect(await inspectClientPdf(toFile(ownerOnlyPdf, 'owner.pdf'))).toEqual({
      kind: 'owner-only',
    });
    expect(await inspectClientPdf(toFile(userProtectedPdf, 'user.pdf'))).toEqual({
      kind: 'user-password',
    });
    expect((await inspectClientPdf(toFile(corruptedPdf, 'corrupt.pdf'))).kind).toBe('corrupted');
    expect((await inspectClientPdf(toFile(nonPdfBytes, 'fake.pdf'))).kind).toBe('invalid-type');
    expect(buildUnlockedFilename('My Report (2026).pdf')).toBe('My Report (2026)-unlocked.pdf');
  }, 15_000);
});
