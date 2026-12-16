export const APP_VERSION = '1.3.0';
export const RELEASE_DATE = '2026-12-16';
export const RELEASE_TITLE = 'Unlock PDF Tool & Secure Decryption API';
export const RELEASE_STORAGE_KEY = 'devtools:seen-version';

export const RELEASE_NOTES: string[] = [
  'New Unlock PDF tool (/tools/unlock-pdf) to remove passwords and editing/printing restrictions from authorized PDFs',
  'Automatic encryption detection on upload: skips unprotected PDFs, unlocks owner-restriction-only files with no password, and supports per-file or shared passwords for batch unlocking',
  'Secure POST /api/unlock-pdf endpoint powered by qpdf-wasm with %PDF magic-byte validation, 50 MB size limit, rate limiting, HTTPS enforcement, zero password logging, and immediate in-memory cleanup',
  'Single-file download or automatic ZIP archive bundling when unlocking multiple PDFs, with inline retry for wrong passwords',
];
