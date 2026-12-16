'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, Copy, Download, Lock, Star } from 'lucide-react';
import type { DesignToolDef } from '@/design/registry';
import {
  EMPTY_IDS,
  getFavoritesSnapshot,
  recordRecentTool,
  subscribeDesignStorage,
  toggleFavoriteTool,
} from '@/lib/design/storage';
import { copyText, downloadText } from '@/lib/design/utils';

type ToastFn = (message: string) => void;

const noopToast: ToastFn = () => {};

const DesignToastContext = createContext<ToastFn>(noopToast);

export function useDesignToast(): ToastFn {
  return useContext(DesignToastContext);
}

export function DesignToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const showToast = useCallback((nextMessage: string) => {
    setMessage(nextMessage);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setMessage(null);
      timerRef.current = null;
    }, 2200);
  }, []);

  return (
    <DesignToastContext.Provider value={showToast}>
      {children}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="pointer-events-none fixed right-4 bottom-4 z-50 max-w-xs"
      >
        {message && (
          <div className="nb-card pointer-events-auto flex items-center gap-2 !bg-nb-invert-bg px-3.5 py-2.5 text-xs font-extrabold !text-nb-invert-ink">
            <Check className="h-4 w-4 shrink-0 text-nb-accent" aria-hidden="true" />
            <span>{message}</span>
          </div>
        )}
      </div>
    </DesignToastContext.Provider>
  );
}

export interface ToolOutputAction {
  id: string;
  label: string;
  kind: 'copy' | 'download';
  getValue?: () => string;
  onAction?: () => void | Promise<void>;
  filename?: string;
  mimeType?: string;
  toastMessage?: string;
}

export interface ToolLayoutProps {
  tool: Pick<DesignToolDef, 'id' | 'name' | 'description' | 'category' | 'acceptsUploads'>;
  headerActions?: ReactNode;
  inputs: ReactNode;
  preview: ReactNode;
  output?: ReactNode;
  outputActions?: ToolOutputAction[];
  extraSections?: ReactNode;
}

export function ToolLayout({
  tool,
  headerActions,
  inputs,
  preview,
  output,
  outputActions,
  extraSections,
}: ToolLayoutProps) {
  const showToast = useDesignToast();
  const [recentActionId, setRecentActionId] = useState<string | null>(null);
  const actionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const favorites = useSyncExternalStore(
    subscribeDesignStorage,
    getFavoritesSnapshot,
    () => EMPTY_IDS,
  );
  const isFavorite = favorites.includes(tool.id);

  useEffect(() => {
    recordRecentTool(tool.id);
  }, [tool.id]);

  useEffect(() => {
    return () => {
      if (actionTimerRef.current) clearTimeout(actionTimerRef.current);
    };
  }, []);

  const handleToggleFavorite = () => {
    const updated = toggleFavoriteTool(tool.id);
    showToast(updated.includes(tool.id) ? `Saved ${tool.name} to Favorites` : `Removed from Favorites`);
  };

  const handleOutputAction = async (action: ToolOutputAction) => {
    if (action.onAction) {
      await action.onAction();
      showToast(action.toastMessage ?? `${action.label} complete`);
    } else if (action.kind === 'copy' && action.getValue) {
      const ok = await copyText(action.getValue());
      if (!ok) return;
      showToast(action.toastMessage ?? `Copied ${action.label}`);
    } else if (action.kind === 'download' && action.getValue && action.filename) {
      downloadText(action.getValue(), action.filename, action.mimeType);
      showToast(action.toastMessage ?? `Downloaded ${action.filename}`);
    } else {
      return;
    }

    setRecentActionId(action.id);
    if (actionTimerRef.current) clearTimeout(actionTimerRef.current);
    actionTimerRef.current = setTimeout(() => {
      setRecentActionId(null);
      actionTimerRef.current = null;
    }, 1500);
  };

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-10">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/design"
          className="inline-flex items-center gap-1.5 text-sm font-bold text-nb-ink underline decoration-2 underline-offset-4 hover:text-nb-accent"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Design Toolkit
        </Link>

        <div className="flex items-center gap-2">
          <span className="nb-tag font-mono text-[11px] uppercase">{tool.category}</span>
          <button
            type="button"
            onClick={handleToggleFavorite}
            aria-pressed={isFavorite}
            aria-label={isFavorite ? `Remove ${tool.name} from favorites` : `Save ${tool.name} to favorites`}
            className={`inline-flex cursor-pointer items-center gap-1.5 border-2 border-nb-ink px-2.5 py-1 text-xs font-extrabold transition-colors focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-accent ${
              isFavorite
                ? 'bg-nb-accent text-nb-accent-ink'
                : 'bg-nb-surface text-nb-ink hover:bg-nb-accent hover:text-nb-accent-ink'
            }`}
          >
            <Star
              className="h-3.5 w-3.5 shrink-0"
              fill={isFavorite ? 'currentColor' : 'none'}
              aria-hidden="true"
            />
            <span>{isFavorite ? 'Favorited' : 'Favorite'}</span>
          </button>
        </div>
      </div>

      <div className="mb-7 space-y-2.5">
        <p className="inline-flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wide text-nb-ink">
          <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {tool.acceptsUploads
            ? 'Runs locally — your files never leave your device.'
            : '100% client-side — runs locally in your browser'}
        </p>
        <h1 className="text-3xl font-black tracking-tight text-nb-ink sm:text-4xl">
          {tool.name}
        </h1>
        <p className="text-base font-medium text-nb-muted">{tool.description}</p>
      </div>

      <div className="nb-card min-w-0 space-y-6 p-4 sm:p-7">
        {headerActions && (
          <div className="border-b-[3px] border-nb-ink pb-4">{headerActions}</div>
        )}

        <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
          <div className="min-w-0 space-y-5">{inputs}</div>

          <div className="min-w-0 space-y-5">
            {preview}

            {(output || (outputActions && outputActions.length > 0)) && (
              <section
                aria-label="Output and export"
                className="min-w-0 space-y-3 border-[3px] border-nb-ink bg-nb-bg p-4"
              >
                <h2 className="text-xs font-extrabold uppercase tracking-wider text-nb-ink">
                  Output &amp; Export
                </h2>

                {output}

                {outputActions && outputActions.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {outputActions.map((action) => {
                      const done = recentActionId === action.id;
                      const Icon = done
                        ? Check
                        : action.kind === 'download'
                          ? Download
                          : Copy;
                      return (
                        <button
                          key={action.id}
                          type="button"
                          onClick={() => void handleOutputAction(action)}
                          className="nb-btn nb-btn-secondary !px-3 !py-2 text-xs"
                        >
                          <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>{done ? 'Done!' : action.label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            )}
          </div>
        </div>

        {extraSections}
      </div>
    </div>
  );
}
