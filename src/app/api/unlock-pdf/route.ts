import {
  MAX_UNLOCK_PDF_BYTES,
  MAX_UNLOCK_PDF_MB,
  buildUnlockedFilename,
  type PdfUnlockErrorCode,
} from '@/lib/pdf-unlock-shared';
import {
  PdfUnlockError,
  checkUnlockRateLimit,
  isRequestHttpsAllowed,
  unlockPdfBytes,
} from '@/lib/server/pdf-unlock';

// Allow up to 1 MB for multipart boundaries and form fields alongside the 50 MB PDF cap.
const MAX_MULTIPART_BYTES = MAX_UNLOCK_PDF_BYTES + 1024 * 1024;

function jsonError(
  code: PdfUnlockErrorCode,
  error: string,
  status: number,
  extraHeaders?: Record<string, string>,
): Response {
  return Response.json(
    { code, error },
    {
      status,
      headers: {
        'Cache-Control': 'no-store',
        ...extraHeaders,
      },
    },
  );
}

function getClientKey(request: Request): string {
  const xff = request.headers.get('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  return 'local';
}

function buildContentDisposition(filename: string): string {
  const asciiFallback = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(filename);
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

export async function POST(request: Request): Promise<Response> {
  if (!isRequestHttpsAllowed(request)) {
    return jsonError('HTTPS_REQUIRED', 'HTTPS is required to upload PDF files.', 403);
  }

  const rate = checkUnlockRateLimit(getClientKey(request));
  if (!rate.allowed) {
    return jsonError(
      'RATE_LIMITED',
      'Too many requests. Please wait a moment and try again.',
      429,
      { 'Retry-After': String(rate.retryAfterSec) },
    );
  }

  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader) {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > MAX_MULTIPART_BYTES) {
      return jsonError(
        'FILE_TOO_LARGE',
        `File exceeds the ${MAX_UNLOCK_PDF_MB} MB size limit.`,
        413,
      );
    }
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return jsonError(
      'MISSING_FILE',
      'Invalid multipart/form-data request. Please upload a PDF file.',
      400,
    );
  }

  const fileEntry = formData.get('file');
  if (!fileEntry || typeof fileEntry === 'string') {
    return jsonError('MISSING_FILE', 'No PDF file was provided.', 400);
  }

  if (fileEntry.size === 0) {
    return jsonError('CORRUPTED_PDF', 'The uploaded PDF file is empty or corrupted.', 400);
  }

  if (fileEntry.size > MAX_UNLOCK_PDF_BYTES) {
    return jsonError(
      'FILE_TOO_LARGE',
      `File exceeds the ${MAX_UNLOCK_PDF_MB} MB size limit.`,
      413,
    );
  }

  const passwordEntry = formData.get('password');
  const password = typeof passwordEntry === 'string' ? passwordEntry : '';

  let inputBytes: Uint8Array | null = null;
  try {
    inputBytes = new Uint8Array(await fileEntry.arrayBuffer());
    const result = await unlockPdfBytes(inputBytes, password);
    // Drop uploaded bytes immediately before streaming the unlocked PDF.
    inputBytes.fill(0);
    inputBytes = null;

    const filename = buildUnlockedFilename('name' in fileEntry ? fileEntry.name : 'document.pdf');
    let payload: Uint8Array | null = result.bytes;
    const contentLength = payload.byteLength;

    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (payload) {
          controller.enqueue(payload);
          payload = null;
        }
        controller.close();
      },
      cancel() {
        payload = null;
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Length': String(contentLength),
        'Content-Disposition': buildContentDisposition(filename),
        'Cache-Control': 'no-store, private, max-age=0',
        'X-Content-Type-Options': 'nosniff',
        'X-PDF-Encryption-Mode': result.encryptionState,
        'X-RateLimit-Remaining': String(rate.remaining),
      },
    });
  } catch (err) {
    if (inputBytes) {
      inputBytes.fill(0);
      inputBytes = null;
    }
    if (err instanceof PdfUnlockError) {
      return jsonError(err.code, err.message, err.status);
    }
    return jsonError(
      'PROCESSING_ERROR',
      'Failed to unlock PDF. Please try again.',
      500,
    );
  }
}
