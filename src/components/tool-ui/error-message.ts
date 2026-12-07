export function formatToolError(err: unknown, isHeavyEngine = false): string | null {
  if (err instanceof DOMException && err.name === 'AbortError') {
    return null;
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine && isHeavyEngine) {
    return "Connect once to download the local engine (~30–45 MB). It's cached for offline use afterwards.";
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return 'Something went wrong while processing this file.';
}
