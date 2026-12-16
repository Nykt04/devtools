export const APP_VERSION = '1.5.2';
export const RELEASE_DATE = '2026-12-16';
export const RELEASE_TITLE = 'Full Offline Support Across All Tools & Design Toolkit';
export const RELEASE_STORAGE_KEY = 'devtools:seen-version';

export const RELEASE_NOTES: string[] = [
  'Precached all 28 app routes (/design, all 5 Design Toolkit tools, all 21 utility tools, /, and /offline) so tapping any feature offline opens the tool directly instead of falling back to the home upload screen',
  'Bumped service worker caches to v3, normalized trailing slashes on offline navigations, and fixed Background Remover AI model caching for staticimgly.com',
  'Routed Visual-mode PDF-to-Word and PDF-to-HTML through openPdfDocument so self-hosted /pdfjs/ assets work offline across every PDF converter, with expanded offline Playwright E2E coverage',
];
