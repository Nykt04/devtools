import { zip, type AsyncZippable } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { loadPdfJs } from '@/lib/engines/convert/pdfjs-loader';
import { dedupeName } from '@/lib/file-utils';
import {
  MAX_UNLOCK_PDF_BYTES,
  MAX_UNLOCK_PDF_MB,
  buildUnlockedFilename,
  hasPdfMagicBytes,
  type PdfUnlockErrorCode,
} from '@/lib/pdf-unlock-shared';

export type ClientInspectionResult =
  | { kind: 'unencrypted' }
  | { kind: 'owner-only' }
  | { kind: 'user-password' }
  | { kind: 'corrupted'; error: string }
  | { kind: 'invalid-type'; error: string }
  | { kind: 'too-large'; error: string };

export async function inspectClientPdf(file: File): Promise<ClientInspectionResult> {
  if (file.size > MAX_UNLOCK_PDF_BYTES) {
    return {
      kind: 'too-large',
      error: `${file.name} exceeds the ${MAX_UNLOCK_PDF_MB} MB file size limit.`,
    };
  }

  if (file.size === 0) {
    return {
      kind: 'corrupted',
      error: 'This file is empty or corrupted.',
    };
  }

  const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  if (!hasPdfMagicBytes(head)) {
    return {
      kind: 'invalid-type',
      error: `${file.name} is not a valid PDF file (invalid file signature).`,
    };
  }

  const buffer = await file.arrayBuffer();
  const pdfjs = await loadPdfJs();

  try {
    const task = pdfjs.getDocument({
      data: new Uint8Array(buffer.slice(0)),
      password: '',
    });
    const doc = await task.promise;
    const perms = await doc.getPermissions();
    await doc.destroy();

    if (perms !== null) {
      return { kind: 'owner-only' };
    }

    // Double-check with pdf-lib to catch owner-only PDFs that leave all permission bits enabled.
    try {
      await PDFDocument.load(buffer);
      return { kind: 'unencrypted' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err ?? '');
      if (/encrypted/i.test(msg)) {
        return { kind: 'owner-only' };
      }
      return { kind: 'unencrypted' };
    }
  } catch (err) {
    const name =
      err && typeof err === 'object' && 'name' in err
        ? String((err as { name: unknown }).name)
        : '';
    const msg = err instanceof Error ? err.message : String(err ?? '');
    if (name === 'PasswordException' || /password/i.test(msg)) {
      return { kind: 'user-password' };
    }
    return {
      kind: 'corrupted',
      error: 'This PDF appears corrupted or is not a valid PDF document.',
    };
  }
}

export class ClientUnlockError extends Error {
  readonly code: PdfUnlockErrorCode | 'NETWORK_ERROR';
  readonly retryable: boolean;

  constructor(
    code: PdfUnlockErrorCode | 'NETWORK_ERROR',
    message: string,
    retryable = false,
  ) {
    super(message);
    this.name = 'ClientUnlockError';
    this.code = code;
    this.retryable = retryable;
  }
}

export interface UnlockedPdfOutput {
  blob: Blob;
  filename: string;
  originalName: string;
  originalBytes: number;
  outputBytes: number;
}

export interface UploadUnlockOptions {
  signal?: AbortSignal;
  onUploadProgress?: (percent: number) => void;
  onProcessing?: () => void;
}

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export function isClientHttpsSecure(): boolean {
  if (typeof window === 'undefined') return true;
  if (window.location.protocol === 'https:') return true;
  return LOCAL_HOSTNAMES.has(window.location.hostname.toLowerCase());
}

export function uploadAndUnlockPdf(
  file: File,
  password: string,
  options: UploadUnlockOptions = {},
): Promise<UnlockedPdfOutput> {
  const { signal, onUploadProgress, onProcessing } = options;

  if (!isClientHttpsSecure()) {
    return Promise.reject(
      new ClientUnlockError(
        'HTTPS_REQUIRED',
        'HTTPS is required to upload PDF files securely.',
        false,
      ),
    );
  }

  return new Promise<UnlockedPdfOutput>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Operation cancelled.', 'AbortError'));
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/unlock-pdf');
    xhr.responseType = 'blob';

    const onAbort = () => {
      xhr.abort();
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        const pct = Math.min(100, Math.round((event.loaded / event.total) * 100));
        onUploadProgress?.(pct);
      }
    };

    xhr.upload.onload = () => {
      onUploadProgress?.(100);
      onProcessing?.();
    };

    xhr.onload = async () => {
      cleanup();
      if (xhr.status >= 200 && xhr.status < 300) {
        const blob = xhr.response as Blob;
        resolve({
          blob,
          filename: buildUnlockedFilename(file.name),
          originalName: file.name,
          originalBytes: file.size,
          outputBytes: blob.size,
        });
        return;
      }

      let code: PdfUnlockErrorCode | 'NETWORK_ERROR' = 'PROCESSING_ERROR';
      let message = 'Failed to unlock PDF. Please try again.';
      try {
        const text = await (xhr.response as Blob).text();
        const parsed = JSON.parse(text) as { code?: PdfUnlockErrorCode; error?: string };
        if (parsed.code) code = parsed.code;
        if (parsed.error) message = parsed.error;
      } catch {
        if (xhr.status === 401) {
          code = 'INCORRECT_PASSWORD';
          message = 'Incorrect password';
        } else if (xhr.status === 413) {
          code = 'FILE_TOO_LARGE';
          message = `File exceeds the ${MAX_UNLOCK_PDF_MB} MB size limit.`;
        } else if (xhr.status === 429) {
          code = 'RATE_LIMITED';
          message = 'Too many requests. Please wait a moment and try again.';
        }
      }

      const retryable = xhr.status >= 500 || xhr.status === 429 || code === 'PROCESSING_ERROR';
      reject(new ClientUnlockError(code, message, retryable));
    };

    xhr.onerror = () => {
      cleanup();
      reject(
        new ClientUnlockError(
          'NETWORK_ERROR',
          'Network error while uploading. Check your connection and retry.',
          true,
        ),
      );
    };

    xhr.onabort = () => {
      cleanup();
      reject(new DOMException('Operation cancelled.', 'AbortError'));
    };

    const formData = new FormData();
    formData.append('file', file, file.name);
    formData.append('password', password);
    xhr.send(formData);
  });
}

export async function bundleUnlockedPdfsAsZip(
  items: UnlockedPdfOutput[],
): Promise<{ blob: Blob; filename: string; totalBytes: number }> {
  const usedNames = new Set<string>();
  const entries: AsyncZippable = {};

  for (const item of items) {
    const uniqueName = dedupeName(item.filename, usedNames);
    const bytes = new Uint8Array(await item.blob.arrayBuffer());
    // Store PDFs uncompressed (level 0) since PDF streams are already compressed.
    entries[uniqueName] = [bytes, { level: 0 }];
  }

  const zipped = await new Promise<Uint8Array>((resolve, reject) => {
    zip(entries, (err, data) => {
      if (err) reject(err);
      else resolve(data);
    });
  });

  const copy = new Uint8Array(zipped.byteLength);
  copy.set(zipped);
  const blob = new Blob([copy.buffer], { type: 'application/zip' });
  return {
    blob,
    filename: 'unlocked-pdfs.zip',
    totalBytes: blob.size,
  };
}
