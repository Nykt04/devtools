'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  FileWarning,
  KeyRound,
  LockOpen,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Upload,
  X,
} from 'lucide-react';
import { useObjectUrl } from '@/components/tool-ui/use-object-url';
import {
  ClientUnlockError,
  bundleUnlockedPdfsAsZip,
  inspectClientPdf,
  isClientHttpsSecure,
  uploadAndUnlockPdf,
  type UnlockedPdfOutput,
} from '@/lib/engines/pdf-unlock-client';
import { formatBytes } from '@/lib/file-utils';
import { clearHandoff, peekHandoff } from '@/lib/handoff-store';
import { MAX_UNLOCK_PDF_BYTES, MAX_UNLOCK_PDF_MB } from '@/lib/pdf-unlock-shared';

const SLUG = 'unlock-pdf';

type FileItemStatus =
  | 'checking'
  | 'unencrypted'
  | 'owner-only'
  | 'user-password'
  | 'corrupted'
  | 'unlocked';

interface PdfQueueItem {
  id: string;
  file: File;
  status: FileItemStatus;
  password: string;
  showPassword: boolean;
  error: string | null;
  retryable: boolean;
  unlocked: UnlockedPdfOutput | null;
}

interface ActiveProgress {
  fileId: string;
  filename: string;
  index: number;
  total: number;
  phase: 'uploading' | 'unlocking';
  uploadPercent: number;
}

let nextItemId = 1;

function makeId(): string {
  nextItemId += 1;
  return `pdf-unlock-${nextItemId}`;
}

function isPdfExtensionOrMime(file: File): boolean {
  const lower = file.name.toLowerCase();
  return lower.endsWith('.pdf') || file.type.toLowerCase() === 'application/pdf';
}

function SingleDownloadLink({ output, label }: { output: UnlockedPdfOutput; label: string }) {
  const url = useObjectUrl(output.blob);
  return (
    <a
      href={url ?? undefined}
      download={output.filename}
      className="nb-btn nb-btn-primary text-sm"
    >
      <Download className="h-4 w-4" />
      {label}
    </a>
  );
}

function IndividualDownloadLink({ output }: { output: UnlockedPdfOutput }) {
  const url = useObjectUrl(output.blob);
  return (
    <a
      href={url ?? undefined}
      download={output.filename}
      className="nb-btn nb-btn-secondary !px-3 !py-1.5 text-xs"
      aria-label={`Download ${output.filename}`}
    >
      <Download className="h-3.5 w-3.5" />
      Download
    </a>
  );
}

function ZipDownloadButton({
  zipBlob,
  filename,
}: {
  zipBlob: Blob;
  filename: string;
}) {
  const url = useObjectUrl(zipBlob);
  return (
    <a
      href={url ?? undefined}
      download={filename}
      className="nb-btn nb-btn-primary text-sm"
    >
      <Archive className="h-4 w-4" />
      Download all as ZIP
    </a>
  );
}

function partitionIncomingFiles(incoming: File[]): {
  accepted: PdfQueueItem[];
  rejected: string[];
} {
  const rejected: string[] = [];
  const accepted: PdfQueueItem[] = [];
  for (const file of incoming) {
    if (!isPdfExtensionOrMime(file)) {
      rejected.push(`${file.name} was rejected — only .pdf files are supported.`);
      continue;
    }
    if (file.size > MAX_UNLOCK_PDF_BYTES) {
      rejected.push(
        `${file.name} exceeds the ${MAX_UNLOCK_PDF_MB} MB limit (${formatBytes(file.size)}).`,
      );
      continue;
    }
    accepted.push({
      id: makeId(),
      file,
      status: 'checking',
      password: '',
      showPassword: false,
      error: null,
      retryable: false,
      unlocked: null,
    });
  }
  return { accepted, rejected };
}

export default function UnlockPdfTool() {
  const dropInputRef = useRef<HTMLInputElement>(null);
  const addInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const sharedPwId = useId();
  const sharedToggleId = useId();

  const [initialHandoff] = useState(() => partitionIncomingFiles(peekHandoff(SLUG)));
  const [items, setItems] = useState<PdfQueueItem[]>(() => initialHandoff.accepted);
  const [dragging, setDragging] = useState(false);
  const [rejectionMessages, setRejectionMessages] = useState<string[]>(
    () => initialHandoff.rejected,
  );
  const [useSharedPassword, setUseSharedPassword] = useState(false);
  const [sharedPassword, setSharedPassword] = useState('');
  const [showSharedPassword, setShowSharedPassword] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ActiveProgress | null>(null);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [zipBundle, setZipBundle] = useState<{ blob: Blob; filename: string } | null>(null);
  const [showResultScreen, setShowResultScreen] = useState(false);

  const httpsSecure = isClientHttpsSecure();

  const applyInspectionResult = (
    id: string,
    result: Awaited<ReturnType<typeof inspectClientPdf>>,
  ) => {
    if (result.kind === 'invalid-type' || result.kind === 'too-large') {
      setItems((prev) => prev.filter((item) => item.id !== id));
      setRejectionMessages((prev) => [...prev, result.error]);
      return;
    }

    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        if (result.kind === 'corrupted') {
          return {
            ...item,
            status: 'corrupted',
            error: result.error,
            retryable: false,
          };
        }
        return {
          ...item,
          status: result.kind,
          error: null,
          retryable: false,
        };
      }),
    );
  };

  const inspectAndUpdate = async (id: string, file: File) => {
    const result = await inspectClientPdf(file);
    if (!mountedRef.current) return;
    applyInspectionResult(id, result);
  };

  const addFiles = (incomingList: FileList | File[]) => {
    const incoming = Array.from(incomingList);
    if (incoming.length === 0) return;

    const { accepted, rejected } = partitionIncomingFiles(incoming);
    setRejectionMessages(rejected);
    setGlobalError(null);
    setShowResultScreen(false);
    setZipBundle(null);

    if (accepted.length === 0) return;

    setItems((prev) => [...prev, ...accepted]);
    for (const entry of accepted) {
      void inspectAndUpdate(entry.id, entry.file);
    }
  };

  useEffect(() => {
    let cancelled = false;
    mountedRef.current = true;
    clearHandoff(SLUG);
    for (const entry of initialHandoff.accepted) {
      void inspectClientPdf(entry.file).then((result) => {
        if (!cancelled) {
          applyInspectionResult(entry.id, result);
        }
      });
    }
    return () => {
      cancelled = true;
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, [initialHandoff]);

  const reset = () => {
    abortRef.current?.abort();
    setItems([]);
    setRejectionMessages([]);
    setUseSharedPassword(false);
    setSharedPassword('');
    setShowSharedPassword(false);
    setRunning(false);
    setProgress(null);
    setGlobalError(null);
    setZipBundle(null);
    setShowResultScreen(false);
  };

  const removeItem = (id: string) => {
    setItems((prev) => {
      const next = prev.filter((item) => item.id !== id);
      const remainingProtected = next.filter((i) => i.status === 'user-password').length;
      if (remainingProtected < 2) {
        setUseSharedPassword(false);
      }
      return next;
    });
  };

  const updatePassword = (id: string, value: string) => {
    setItems((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, password: value, error: null, retryable: false } : item,
      ),
    );
  };

  const toggleShowPassword = (id: string) => {
    setItems((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, showPassword: !item.showPassword } : item,
      ),
    );
  };

  const userPasswordItems = useMemo(
    () => items.filter((item) => item.status === 'user-password'),
    [items],
  );

  const pendingUnlockItems = useMemo(
    () =>
      items.filter(
        (item) => item.status === 'owner-only' || item.status === 'user-password',
      ),
    [items],
  );

  const unlockedItems = useMemo(
    () => items.filter((item) => item.status === 'unlocked' && item.unlocked !== null),
    [items],
  );

  const isCheckingAny = items.some((item) => item.status === 'checking');
  const hasRetryableErrors = items.some((item) => item.retryable && item.error);
  const canUseSharedPassword = userPasswordItems.length >= 2;

  const allRequiredPasswordsProvided = userPasswordItems.every((item) => {
    const pw = useSharedPassword && canUseSharedPassword ? sharedPassword : item.password;
    return pw.length > 0;
  });

  const canUnlock =
    !running &&
    !isCheckingAny &&
    httpsSecure &&
    pendingUnlockItems.length > 0 &&
    allRequiredPasswordsProvided;

  const handleUnlock = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!canUnlock) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setGlobalError(null);
    setZipBundle(null);

    const targets = pendingUnlockItems;
    const newlyUnlocked = new Map<string, UnlockedPdfOutput>();
    let anyFailed = false;
    let anyWrongPasswordInShared = false;
    let aborted = false;

    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      const effectivePassword =
        target.status === 'owner-only'
          ? ''
          : useSharedPassword && canUseSharedPassword
            ? sharedPassword
            : target.password;

      setProgress({
        fileId: target.id,
        filename: target.file.name,
        index: i + 1,
        total: targets.length,
        phase: 'uploading',
        uploadPercent: 0,
      });

      try {
        const output = await uploadAndUnlockPdf(target.file, effectivePassword, {
          signal: controller.signal,
          onUploadProgress: (pct) => {
            if (!mountedRef.current) return;
            setProgress((prev) =>
              prev && prev.fileId === target.id ? { ...prev, uploadPercent: pct } : prev,
            );
          },
          onProcessing: () => {
            if (!mountedRef.current) return;
            setProgress((prev) =>
              prev && prev.fileId === target.id
                ? { ...prev, phase: 'unlocking', uploadPercent: 100 }
                : prev,
            );
          },
        });

        newlyUnlocked.set(target.id, output);
        if (!mountedRef.current) return;
        setItems((prev) =>
          prev.map((item) =>
            item.id === target.id
              ? {
                  ...item,
                  status: 'unlocked',
                  password: '',
                  error: null,
                  retryable: false,
                  unlocked: output,
                }
              : item,
          ),
        );
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          aborted = true;
          break;
        }

        if (!mountedRef.current) return;
        const unlockErr =
          err instanceof ClientUnlockError
            ? err
            : new ClientUnlockError(
                'PROCESSING_ERROR',
                'Failed to unlock PDF. Please try again.',
                true,
              );

        if (unlockErr.code === 'NOT_ENCRYPTED') {
          setItems((prev) =>
            prev.map((item) =>
              item.id === target.id
                ? { ...item, status: 'unencrypted', password: '', error: null, retryable: false }
                : item,
            ),
          );
          continue;
        }

        if (unlockErr.code === 'CORRUPTED_PDF' || unlockErr.code === 'INVALID_FILE_TYPE') {
          setItems((prev) =>
            prev.map((item) =>
              item.id === target.id
                ? {
                    ...item,
                    status: 'corrupted',
                    password: '',
                    error: unlockErr.message,
                    retryable: false,
                  }
                : item,
            ),
          );
          continue;
        }

        anyFailed = true;
        if (unlockErr.code === 'INCORRECT_PASSWORD' && useSharedPassword && canUseSharedPassword) {
          anyWrongPasswordInShared = true;
        }

        setItems((prev) =>
          prev.map((item) =>
            item.id === target.id
              ? {
                  ...item,
                  error: unlockErr.message,
                  retryable: unlockErr.retryable,
                  // Preserve shared password into individual input if switching out of shared mode
                  password:
                    useSharedPassword && canUseSharedPassword ? sharedPassword : item.password,
                }
              : item,
          ),
        );

        if (unlockErr.code === 'RATE_LIMITED' || unlockErr.code === 'HTTPS_REQUIRED') {
          setGlobalError(unlockErr.message);
          break;
        }
      }
    }

    if (!mountedRef.current) return;

    if (anyWrongPasswordInShared) {
      setUseSharedPassword(false);
    }

    setRunning(false);
    setProgress(null);
    abortRef.current = null;

    if (aborted) return;

    const allUnlocked: UnlockedPdfOutput[] = [
      ...unlockedItems.map((i) => i.unlocked!),
      ...Array.from(newlyUnlocked.values()),
    ];

    if (!anyFailed && allUnlocked.length > 0) {
      if (allUnlocked.length > 1) {
        try {
          const bundled = await bundleUnlockedPdfsAsZip(allUnlocked);
          if (mountedRef.current) {
            setZipBundle({ blob: bundled.blob, filename: bundled.filename });
          }
        } catch {
          if (mountedRef.current) {
            setGlobalError('Unlocked PDFs are ready, but creating the ZIP failed. Download files individually below.');
          }
        }
      }
      // Clear shared password from memory once unlocking completes
      setSharedPassword('');
      setShowResultScreen(true);
    }
  };

  if (showResultScreen && unlockedItems.length > 0) {
    const skippedItems = items.filter(
      (item) => item.status === 'unencrypted' || item.status === 'corrupted',
    );
    const singleOutput = unlockedItems.length === 1 ? unlockedItems[0].unlocked! : null;

    return (
      <div className="space-y-5">
        <div
          role="status"
          aria-live="polite"
          className="nb-card space-y-4 p-4 sm:p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b-[2px] border-nb-ink pb-3">
            <div className="flex items-center gap-2.5 text-nb-ink">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-nb-ink" />
              <h2 className="text-lg font-black text-nb-ink">
                {unlockedItems.length === 1
                  ? 'PDF unlocked successfully'
                  : `${unlockedItems.length} PDFs unlocked successfully`}
              </h2>
            </div>
            <span className="nb-tag !bg-nb-accent font-mono !text-nb-accent-ink">
              PASSWORD REMOVED
            </span>
          </div>

          <ul className="space-y-2.5">
            {unlockedItems.map((item) => {
              const out = item.unlocked!;
              return (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 border-[2px] border-nb-ink bg-nb-bg px-3.5 py-2.5 text-sm"
                >
                  <div className="min-w-0 flex-1">
                    <span
                      className="block truncate font-extrabold text-nb-ink"
                      title={out.filename}
                    >
                      {out.filename}
                    </span>
                    <span className="text-xs font-semibold text-nb-muted">
                      {formatBytes(out.outputBytes)}
                    </span>
                  </div>
                  {unlockedItems.length > 1 && <IndividualDownloadLink output={out} />}
                </li>
              );
            })}
          </ul>

          {skippedItems.length > 0 && (
            <div className="nb-alert-warn space-y-1.5 px-3.5 py-3 text-xs font-bold">
              <p className="font-extrabold text-nb-ink">Skipped files:</p>
              <ul className="list-disc space-y-1 pl-5">
                {skippedItems.map((item) => (
                  <li key={item.id}>
                    <span className="font-extrabold">{item.file.name}</span>:{' '}
                    {item.status === 'unencrypted'
                      ? 'This file is not protected'
                      : (item.error ?? 'Corrupted or invalid PDF')}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {globalError && (
            <div role="alert" className="nb-alert-error flex items-start gap-2.5 px-4 py-3 text-xs font-bold">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-nb-accent" />
              <span>{globalError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            {singleOutput ? (
              <SingleDownloadLink output={singleOutput} label="Download unlocked PDF" />
            ) : (
              zipBundle && (
                <ZipDownloadButton
                  zipBlob={zipBundle.blob}
                  filename={zipBundle.filename}
                />
              )
            )}
            <button
              type="button"
              onClick={reset}
              className="nb-btn nb-btn-secondary text-sm"
            >
              <RotateCcw className="h-4 w-4" />
              Start over
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="nb-alert-warn flex items-start gap-2.5 px-3.5 py-2.5 text-xs font-bold">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-nb-ink" />
        <span>
          Only unlock files you own or have permission to modify. Passwords are never stored or logged, and files are deleted immediately after unlocking.
        </span>
      </div>

      {!httpsSecure && (
        <div role="alert" className="nb-alert-error flex items-start gap-2.5 px-4 py-3 text-xs font-bold">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-nb-accent" />
          <span>
            HTTPS is required to upload PDF files. Switch to an encrypted HTTPS connection to use Unlock PDF.
          </span>
        </div>
      )}

      {items.length === 0 ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            addFiles(e.dataTransfer.files);
          }}
          className={`border-[3px] border-dashed border-nb-ink p-7 text-center transition-colors ${
            dragging ? 'bg-nb-accent text-nb-accent-ink' : 'bg-nb-bg'
          }`}
        >
          <input
            ref={dropInputRef}
            type="file"
            accept=".pdf,application/pdf"
            multiple
            className="sr-only"
            aria-label="Select PDF files to unlock"
            onChange={(e) => {
              if (e.target.files) addFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <div className="nb-tile mx-auto mb-3 h-10 w-10 bg-nb-accent text-nb-accent-ink">
            <Upload className="h-5 w-5" />
          </div>
          <p className={`text-sm font-bold ${dragging ? 'text-nb-accent-ink' : 'text-nb-ink'}`}>
            Drag &amp; drop password-protected PDF files here, or click to browse
          </p>
          <p className={`mt-1 text-xs font-medium ${dragging ? 'text-nb-accent-ink' : 'text-nb-muted'}`}>
            PDF files only • Up to {MAX_UNLOCK_PDF_MB} MB per file
          </p>
          <button
            type="button"
            onClick={() => dropInputRef.current?.click()}
            className="nb-btn nb-btn-primary mt-4 text-sm"
          >
            Select PDF files
          </button>
        </div>
      ) : (
        <form
          onSubmit={handleUnlock}
          onDragOver={(e) => {
            e.preventDefault();
          }}
          onDrop={(e) => {
            e.preventDefault();
            if (!running && e.dataTransfer.files.length > 0) {
              addFiles(e.dataTransfer.files);
            }
          }}
          className="space-y-4"
        >
          {canUseSharedPassword && (
            <div className="space-y-3 border-[3px] border-nb-ink bg-nb-bg p-4">
              <label
                htmlFor={sharedToggleId}
                className="flex cursor-pointer items-center gap-2.5 text-sm font-extrabold text-nb-ink"
              >
                <input
                  id={sharedToggleId}
                  type="checkbox"
                  checked={useSharedPassword}
                  disabled={running}
                  onChange={(e) => {
                    setUseSharedPassword(e.target.checked);
                    setItems((prev) =>
                      prev.map((item) =>
                        item.status === 'user-password'
                          ? { ...item, error: null, retryable: false }
                          : item,
                      ),
                    );
                  }}
                  className="h-4 w-4 accent-[var(--nb-accent)]"
                />
                Use one password for all protected files
              </label>

              {useSharedPassword && (
                <div className="space-y-1.5">
                  <label
                    htmlFor={sharedPwId}
                    className="block text-xs font-extrabold uppercase tracking-wide text-nb-ink"
                  >
                    Shared PDF password
                  </label>
                  <div className="flex items-stretch gap-2">
                    <input
                      id={sharedPwId}
                      type={showSharedPassword ? 'text' : 'password'}
                      value={sharedPassword}
                      onChange={(e) => setSharedPassword(e.target.value)}
                      disabled={running}
                      autoComplete="off"
                      placeholder="Enter password for all protected PDFs"
                      className="nb-input flex-1 text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSharedPassword((s) => !s)}
                      disabled={running}
                      aria-label={showSharedPassword ? 'Hide shared password' : 'Show shared password'}
                      aria-pressed={showSharedPassword}
                      className="border-[3px] border-nb-ink bg-nb-surface px-3 text-nb-ink hover:bg-nb-accent hover:text-nb-accent-ink focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-accent disabled:opacity-50"
                    >
                      {showSharedPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <ul className="space-y-3" aria-label="Selected PDF files">
            {items.map((item) => {
              const inputId = `pw-${item.id}`;
              const errId = `err-${item.id}`;
              const needsIndividualInput =
                item.status === 'user-password' && !(useSharedPassword && canUseSharedPassword);

              return (
                <li
                  key={item.id}
                  className="space-y-3 border-[3px] border-nb-ink bg-nb-surface p-4 shadow-[3px_3px_0_0_var(--nb-shadow)]"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="min-w-0 truncate text-sm font-extrabold text-nb-ink"
                          title={item.file.name}
                        >
                          {item.file.name}
                        </span>
                        <span className="shrink-0 font-mono text-xs font-semibold text-nb-muted">
                          ({formatBytes(item.file.size)})
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {item.status === 'checking' && (
                          <span className="nb-tag font-mono">Checking protection…</span>
                        )}
                        {item.status === 'unencrypted' && (
                          <span className="nb-tag !bg-nb-bg">
                            This file is not protected — will be skipped
                          </span>
                        )}
                        {item.status === 'owner-only' && (
                          <span className="nb-tag !bg-nb-accent !text-nb-accent-ink">
                            <LockOpen className="h-3.5 w-3.5" />
                            Restrictions only — no password needed
                          </span>
                        )}
                        {item.status === 'user-password' && (
                          <span className="nb-tag !bg-nb-invert-bg !text-nb-invert-ink">
                            <KeyRound className="h-3.5 w-3.5" />
                            Password required
                          </span>
                        )}
                        {item.status === 'corrupted' && (
                          <span className="nb-tag !bg-nb-invert-bg !text-nb-accent">
                            <FileWarning className="h-3.5 w-3.5" />
                            Invalid or corrupted PDF
                          </span>
                        )}
                        {item.status === 'unlocked' && (
                          <span className="nb-tag !bg-nb-accent !text-nb-accent-ink">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Unlocked
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {item.status === 'unlocked' && item.unlocked && (
                        <IndividualDownloadLink output={item.unlocked} />
                      )}
                      <button
                        type="button"
                        onClick={() => removeItem(item.id)}
                        disabled={running}
                        aria-label={`Remove ${item.file.name}`}
                        className="border-2 border-nb-ink bg-nb-surface p-1.5 text-nb-ink hover:bg-nb-invert-bg hover:text-nb-invert-ink focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-accent disabled:opacity-30"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {needsIndividualInput && (
                    <div className="space-y-1.5">
                      <label
                        htmlFor={inputId}
                        className="block text-xs font-extrabold uppercase tracking-wide text-nb-ink"
                      >
                        Password for {item.file.name}
                      </label>
                      <div className="flex items-stretch gap-2">
                        <input
                          id={inputId}
                          type={item.showPassword ? 'text' : 'password'}
                          value={item.password}
                          onChange={(e) => updatePassword(item.id, e.target.value)}
                          disabled={running}
                          autoComplete="off"
                          placeholder="Enter PDF password"
                          aria-invalid={item.error ? 'true' : undefined}
                          aria-describedby={item.error ? errId : undefined}
                          className="nb-input flex-1 text-sm"
                        />
                        <button
                          type="button"
                          onClick={() => toggleShowPassword(item.id)}
                          disabled={running}
                          aria-label={
                            item.showPassword
                              ? `Hide password for ${item.file.name}`
                              : `Show password for ${item.file.name}`
                          }
                          aria-pressed={item.showPassword}
                          className="border-[3px] border-nb-ink bg-nb-surface px-3 text-nb-ink hover:bg-nb-accent hover:text-nb-accent-ink focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-accent disabled:opacity-50"
                        >
                          {item.showPassword ? (
                            <EyeOff className="h-4 w-4" />
                          ) : (
                            <Eye className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  )}

                  {item.error && (
                    <div
                      id={errId}
                      role="alert"
                      aria-live="assertive"
                      className="nb-alert-error flex items-start gap-2 px-3 py-2 text-xs font-bold"
                    >
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-nb-accent" />
                      <span className="min-w-0 break-words">{item.error}</span>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          {running && progress && (
            <div
              role="status"
              aria-live="polite"
              className="nb-card space-y-3 p-4 sm:p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="min-w-0 truncate font-extrabold text-nb-ink">
                  {progress.phase === 'uploading'
                    ? `Uploading ${progress.filename}…`
                    : 'Unlocking PDF...'}
                  {progress.total > 1 ? ` (${progress.index}/${progress.total})` : ''}
                </span>
                <span className="nb-tag !bg-nb-accent font-mono !text-nb-accent-ink">
                  {progress.phase === 'uploading'
                    ? `${progress.uploadPercent}%`
                    : 'DECRYPTING'}
                </span>
              </div>

              <div
                role="progressbar"
                aria-valuenow={progress.uploadPercent}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={
                  progress.phase === 'uploading'
                    ? `Uploading ${progress.filename}`
                    : 'Unlocking PDF'
                }
                className="relative h-5 w-full overflow-hidden border-[3px] border-nb-ink bg-nb-surface"
              >
                {progress.phase === 'unlocking' && (
                  <div className="nb-slide absolute inset-y-0 left-0 z-10 w-1/4 bg-nb-accent" />
                )}
                {progress.phase === 'uploading' && (
                  <div
                    className="h-full bg-nb-accent transition-[width] duration-150"
                    style={{ width: `${progress.uploadPercent}%` }}
                  />
                )}
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="nb-btn nb-btn-secondary !px-3.5 !py-1.5 text-xs"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {!running && (
            <div className="flex flex-wrap items-center gap-3">
              <input
                ref={addInputRef}
                type="file"
                accept=".pdf,application/pdf"
                multiple
                className="sr-only"
                aria-label="Add more PDF files"
                onChange={(e) => {
                  if (e.target.files) addFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => addInputRef.current?.click()}
                className="nb-btn nb-btn-secondary text-sm"
              >
                <Plus className="h-4 w-4" />
                Add more PDFs
              </button>

              <button
                type="submit"
                disabled={!canUnlock}
                className="nb-btn nb-btn-primary text-sm"
              >
                {hasRetryableErrors ? (
                  <>
                    <RefreshCw className="h-4 w-4" />
                    Retry Unlock PDF
                  </>
                ) : (
                  <>
                    <LockOpen className="h-4 w-4" />
                    Unlock PDF
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={reset}
                className="nb-btn nb-btn-secondary text-sm"
              >
                <RotateCcw className="h-4 w-4" />
                Start over
              </button>
            </div>
          )}

          {!running && !isCheckingAny && pendingUnlockItems.length === 0 && items.length > 0 && (
            unlockedItems.length > 0 ? (
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={async () => {
                    const outputs = unlockedItems.map((i) => i.unlocked!);
                    if (outputs.length > 1) {
                      const bundled = await bundleUnlockedPdfsAsZip(outputs);
                      if (mountedRef.current) {
                        setZipBundle({ blob: bundled.blob, filename: bundled.filename });
                      }
                    }
                    if (mountedRef.current) setShowResultScreen(true);
                  }}
                  className="nb-btn nb-btn-primary text-sm"
                >
                  <Download className="h-4 w-4" />
                  {unlockedItems.length === 1
                    ? 'View unlocked PDF'
                    : `View ${unlockedItems.length} unlocked PDFs`}
                </button>
              </div>
            ) : (
              <p role="status" className="text-xs font-bold text-nb-muted">
                No password-protected PDFs to unlock. Add a protected PDF or start over.
              </p>
            )
          )}
        </form>
      )}

      {rejectionMessages.length > 0 && (
        <div
          role="alert"
          aria-live="assertive"
          className="nb-alert-error space-y-1.5 px-4 py-3 text-xs font-bold"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-nb-accent" />
              <ul className="space-y-1">
                {rejectionMessages.map((msg, idx) => (
                  <li key={idx}>{msg}</li>
                ))}
              </ul>
            </div>
            <button
              type="button"
              onClick={() => setRejectionMessages([])}
              aria-label="Dismiss file errors"
              className="shrink-0 p-0.5 text-nb-invert-ink hover:text-nb-accent"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {globalError && (
        <div
          role="alert"
          aria-live="assertive"
          className="nb-alert-error flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs font-bold"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-nb-accent" />
            <span className="min-w-0 break-words">{globalError}</span>
          </div>
          {canUnlock && (
            <button
              type="button"
              onClick={() => void handleUnlock()}
              className="nb-btn nb-btn-primary !px-3 !py-1.5 text-xs"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </button>
          )}
        </div>
      )}
    </div>
  );
}
