import fs from 'node:fs';
import path from 'node:path';
import createQpdfRaw from '@neslinesli93/qpdf-wasm';
import {
  MAX_UNLOCK_PDF_BYTES,
  MAX_UNLOCK_PDF_MB,
  hasPdfMagicBytes,
  type PdfEncryptionState,
  type PdfUnlockErrorCode,
} from '@/lib/pdf-unlock-shared';

interface RawQpdfInstance {
  callMain: (args: string[]) => number;
  FS: {
    init: (
      stdin: (() => number | null) | null,
      stdout: ((ch: number | null) => void) | null,
      stderr: ((ch: number | null) => void) | null,
    ) => void;
    writeFile: (filePath: string, data: Uint8Array) => void;
    readFile: (filePath: string) => Uint8Array;
    unlink: (filePath: string) => void;
  };
}

type QpdfFactory = (options: {
  locateFile: () => string;
  noInitialRun?: boolean;
  noFSInit?: boolean;
  preRun?: Array<(mod: RawQpdfInstance) => void>;
}) => Promise<RawQpdfInstance>;

export class PdfUnlockError extends Error {
  readonly code: PdfUnlockErrorCode;
  readonly status: number;

  constructor(code: PdfUnlockErrorCode, status: number, message: string) {
    super(message);
    this.name = 'PdfUnlockError';
    this.code = code;
    this.status = status;
  }
}

let cachedWasmPath: string | null = null;

function resolveQpdf(): { factory: QpdfFactory; wasmPath: string } {
  const mod = createQpdfRaw as unknown as QpdfFactory | { default: QpdfFactory };
  const factory = typeof mod === 'function' ? mod : mod.default;

  if (!cachedWasmPath) {
    let dir = process.cwd();
    while (true) {
      const candidate = path.join(
        dir,
        'node_modules',
        '@neslinesli93',
        'qpdf-wasm',
        'dist',
        'qpdf.wasm',
      );
      if (fs.existsSync(candidate)) {
        cachedWasmPath = candidate;
        break;
      }
      const parent = path.dirname(dir);
      if (parent === dir) {
        cachedWasmPath = path.join(
          process.cwd(),
          'node_modules',
          '@neslinesli93',
          'qpdf-wasm',
          'dist',
          'qpdf.wasm',
        );
        break;
      }
      dir = parent;
    }
  }

  return { factory, wasmPath: cachedWasmPath };
}

interface QpdfRunResult {
  rc: number;
  stdout: string;
  stderr: string;
  outputBytes: Uint8Array | null;
}

const IN_PATH = '/in.pdf';
const OUT_PATH = '/out.pdf';

// Fresh WASM instance per invocation keeps virtual FS and linear memory isolated per request.
async function runQpdf(
  args: string[],
  inputBytes: Uint8Array,
  readOutput = false,
): Promise<QpdfRunResult> {
  const { factory, wasmPath } = resolveQpdf();
  const outChunks: number[] = [];
  const errChunks: number[] = [];

  const qpdf = await factory({
    locateFile: () => wasmPath,
    noInitialRun: true,
    noFSInit: true,
    preRun: [
      (mod) => {
        mod.FS.init(
          null,
          (ch) => {
            if (ch !== null && ch !== undefined) outChunks.push(ch);
          },
          (ch) => {
            if (ch !== null && ch !== undefined) errChunks.push(ch);
          },
        );
      },
    ],
  });

  // Preserve process.exitCode synchronously around Emscripten's callMain exit hook.
  const prevExitCode = process.exitCode;
  let rc = 2;
  let outputBytes: Uint8Array | null = null;

  try {
    qpdf.FS.writeFile(IN_PATH, inputBytes);
    rc = qpdf.callMain([...args]);
    if (readOutput) {
      try {
        const raw = qpdf.FS.readFile(OUT_PATH);
        outputBytes = new Uint8Array(raw.byteLength);
        outputBytes.set(raw);
      } catch {
        outputBytes = null;
      }
    }
  } finally {
    process.exitCode = prevExitCode;
    for (const filePath of [IN_PATH, OUT_PATH]) {
      try {
        qpdf.FS.unlink(filePath);
      } catch {
        // File may not exist on error paths
      }
    }
  }

  return {
    rc,
    stdout: Buffer.from(outChunks).toString('utf8'),
    stderr: Buffer.from(errChunks).toString('utf8'),
    outputBytes,
  };
}

function assertValidPdfInput(bytes: Uint8Array): void {
  if (bytes.byteLength === 0) {
    throw new PdfUnlockError(
      'CORRUPTED_PDF',
      400,
      'The uploaded PDF file is empty or corrupted.',
    );
  }
  if (bytes.byteLength > MAX_UNLOCK_PDF_BYTES) {
    throw new PdfUnlockError(
      'FILE_TOO_LARGE',
      413,
      `File exceeds the ${MAX_UNLOCK_PDF_MB} MB size limit.`,
    );
  }
  if (!hasPdfMagicBytes(bytes)) {
    throw new PdfUnlockError(
      'INVALID_FILE_TYPE',
      400,
      'Invalid file type. Please upload a valid PDF document.',
    );
  }
}

export async function inspectPdfEncryption(bytes: Uint8Array): Promise<PdfEncryptionState> {
  assertValidPdfInput(bytes);
  const { rc, stdout, stderr } = await runQpdf(['--show-encryption', IN_PATH], bytes, false);

  if (rc === 0 || rc === 3) {
    return /file is not encrypted/i.test(stdout) ? 'unencrypted' : 'owner-only';
  }
  if (/invalid password/i.test(stderr)) {
    return 'user-password';
  }
  throw new PdfUnlockError(
    'CORRUPTED_PDF',
    422,
    'This PDF appears corrupted or is not a valid PDF document.',
  );
}

export interface UnlockPdfResult {
  bytes: Uint8Array;
  encryptionState: 'owner-only' | 'user-password';
}

export async function unlockPdfBytes(
  bytes: Uint8Array,
  password = '',
): Promise<UnlockPdfResult> {
  assertValidPdfInput(bytes);

  if (password.includes('\0')) {
    throw new PdfUnlockError('INCORRECT_PASSWORD', 401, 'Incorrect password');
  }

  const encryptionState = await inspectPdfEncryption(bytes);

  if (encryptionState === 'unencrypted') {
    throw new PdfUnlockError('NOT_ENCRYPTED', 422, 'This file is not protected.');
  }

  if (encryptionState === 'user-password' && password.length === 0) {
    throw new PdfUnlockError('INCORRECT_PASSWORD', 401, 'Incorrect password');
  }

  // Owner-only PDFs open with the empty user password; passing a wrong password would fail.
  const effectivePassword = encryptionState === 'owner-only' ? '' : password;

  const { rc, stderr, outputBytes } = await runQpdf(
    [`--password=${effectivePassword}`, '--decrypt', IN_PATH, OUT_PATH],
    bytes,
    true,
  );

  // qpdf exit code 0 = success, 3 = succeeded with non-fatal warnings
  if ((rc === 0 || rc === 3) && outputBytes && hasPdfMagicBytes(outputBytes)) {
    return { bytes: outputBytes, encryptionState };
  }

  if (/invalid password/i.test(stderr)) {
    throw new PdfUnlockError('INCORRECT_PASSWORD', 401, 'Incorrect password');
  }

  throw new PdfUnlockError(
    'CORRUPTED_PDF',
    422,
    'This PDF appears corrupted or could not be decrypted.',
  );
}

// shortcut: in-memory per-instance rate limit, upgrade to Redis/Upstash for multi-instance deployments
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 20;
const rateBuckets = new Map<string, number[]>();

export function checkUnlockRateLimit(
  clientKey: string,
  now = Date.now(),
): { allowed: boolean; retryAfterSec: number; remaining: number } {
  const cutoff = now - RATE_LIMIT_WINDOW_MS;

  if (rateBuckets.size > 1000) {
    for (const [k, stamps] of rateBuckets) {
      const fresh = stamps.filter((t) => t > cutoff);
      if (fresh.length === 0) rateBuckets.delete(k);
      else rateBuckets.set(k, fresh);
    }
  }

  const existing = (rateBuckets.get(clientKey) ?? []).filter((t) => t > cutoff);
  if (existing.length >= RATE_LIMIT_MAX_REQUESTS) {
    const oldest = existing[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + RATE_LIMIT_WINDOW_MS - now) / 1000));
    rateBuckets.set(clientKey, existing);
    return { allowed: false, retryAfterSec, remaining: 0 };
  }

  existing.push(now);
  rateBuckets.set(clientKey, existing);
  return {
    allowed: true,
    retryAfterSec: 0,
    remaining: RATE_LIMIT_MAX_REQUESTS - existing.length,
  };
}

export function resetUnlockRateLimit(): void {
  rateBuckets.clear();
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export function isRequestHttpsAllowed(
  request: Request,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): boolean {
  if (nodeEnv !== 'production') return true;

  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return false;
  }

  const forwardedHost = request.headers
    .get('x-forwarded-host')
    ?.split(',')[0]
    ?.trim()
    .split(':')[0]
    .toLowerCase();
  const isLocalUrl = LOCAL_HOSTS.has(url.hostname.toLowerCase());
  if (isLocalUrl && (!forwardedHost || LOCAL_HOSTS.has(forwardedHost))) {
    return true;
  }

  const forwardedProto = request.headers.get('x-forwarded-proto');
  if (forwardedProto) {
    const firstProto = forwardedProto.split(',')[0].trim().toLowerCase();
    return firstProto === 'https';
  }

  return url.protocol === 'https:';
}
