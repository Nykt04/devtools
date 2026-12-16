export const MAX_UNLOCK_PDF_MB = 50;
export const MAX_UNLOCK_PDF_BYTES = MAX_UNLOCK_PDF_MB * 1024 * 1024;

export type PdfEncryptionState = 'unencrypted' | 'owner-only' | 'user-password';

export type PdfUnlockErrorCode =
  | 'INCORRECT_PASSWORD'
  | 'NOT_ENCRYPTED'
  | 'CORRUPTED_PDF'
  | 'INVALID_FILE_TYPE'
  | 'FILE_TOO_LARGE'
  | 'RATE_LIMITED'
  | 'HTTPS_REQUIRED'
  | 'MISSING_FILE'
  | 'PROCESSING_ERROR';

// "%PDF-"
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const;

export function hasPdfMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PDF_MAGIC.length) return false;
  for (let i = 0; i < PDF_MAGIC.length; i++) {
    if (bytes[i] !== PDF_MAGIC[i]) return false;
  }
  return true;
}

export function buildUnlockedFilename(name: string): string {
  const base = (name || 'document.pdf').replace(/[/\\]/g, '_').trim() || 'document.pdf';
  const stripped = base.replace(/\.pdf$/i, '');
  const cleanStem = stripped.replace(/[^\w.\- ()]/g, '_') || 'document';
  return `${cleanStem}-unlocked.pdf`;
}
