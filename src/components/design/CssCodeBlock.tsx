'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { copyText, downloadText } from '@/lib/design/utils';
import { useDesignToast } from '@/components/design/ToolLayout';

interface CssCodeBlockProps {
  title?: string;
  code: string;
  filename?: string;
  mimeType?: string;
  onToast?: (message: string) => void;
}

const CSS_TOKEN_RE =
  /(\/\*[\s\S]*?\*\/)|(--[a-zA-Z0-9_-]+)|((?:^|[{\s;])([a-z-]+)(?=\s*:))|(#[0-9a-fA-F]{3,8}\b)|(\b\d+(?:\.\d+)?(?:px|rem|em|%|deg|vh|vw|s|ms)?\b)|([:{}();,])/g;

function highlightCss(code: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  CSS_TOKEN_RE.lastIndex = 0;
  while ((match = CSS_TOKEN_RE.exec(code)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(code.slice(lastIndex, match.index));
    }

    const [full, comment, customProp, propWrap, propName, hex, numUnit, punct] = match;

    if (comment) {
      nodes.push(
        <span key={key++} className="italic text-nb-muted">
          {comment}
        </span>,
      );
    } else if (customProp) {
      nodes.push(
        <span key={key++} className="font-extrabold text-nb-accent">
          {customProp}
        </span>,
      );
    } else if (propWrap && propName) {
      const prefix = propWrap.slice(0, propWrap.length - propName.length);
      if (prefix) nodes.push(prefix);
      nodes.push(
        <span key={key++} className="font-extrabold text-sky-700 dark:text-sky-300">
          {propName}
        </span>,
      );
    } else if (hex) {
      nodes.push(
        <span
          key={key++}
          className="inline-flex items-center gap-1 font-extrabold text-emerald-700 dark:text-emerald-300"
        >
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 border border-nb-ink align-middle"
            style={{ backgroundColor: hex }}
          />
          {hex}
        </span>,
      );
    } else if (numUnit) {
      nodes.push(
        <span key={key++} className="font-bold text-purple-700 dark:text-purple-300">
          {numUnit}
        </span>,
      );
    } else if (punct) {
      nodes.push(
        <span key={key++} className="text-nb-muted">
          {punct}
        </span>,
      );
    } else {
      nodes.push(full);
    }

    lastIndex = match.index + full.length;
  }

  if (lastIndex < code.length) {
    nodes.push(code.slice(lastIndex));
  }

  return nodes;
}

export function CssCodeBlock({
  title = 'CSS Output',
  code,
  filename,
  mimeType = 'text/css;charset=utf-8',
  onToast,
}: CssCodeBlockProps) {
  const contextToast = useDesignToast();
  const notify = onToast ?? contextToast;
  const [copied, setCopied] = useState(false);

  const highlighted = useMemo(() => highlightCss(code), [code]);

  const handleCopy = async () => {
    const ok = await copyText(code);
    if (!ok) return;
    setCopied(true);
    notify(`Copied ${title}`);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleDownload = () => {
    if (!filename) return;
    downloadText(code, filename, mimeType);
    notify(`Downloaded ${filename}`);
  };

  return (
    <div className="min-w-0 overflow-hidden border-[3px] border-nb-ink bg-nb-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-[3px] border-nb-ink bg-nb-bg px-3 py-2">
        <span className="font-mono text-xs font-extrabold uppercase tracking-wider text-nb-ink">
          {title}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex cursor-pointer items-center gap-1 border-2 border-nb-ink bg-nb-surface px-2 py-1 font-mono text-[11px] font-extrabold text-nb-ink transition-colors hover:bg-nb-accent hover:text-black focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-accent"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
          {filename && (
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex cursor-pointer items-center gap-1 border-2 border-nb-ink bg-nb-surface px-2 py-1 font-mono text-[11px] font-extrabold text-nb-ink transition-colors hover:bg-nb-accent hover:text-black focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-accent"
            >
              <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Download</span>
            </button>
          )}
        </div>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-xs font-semibold leading-relaxed text-nb-ink">
        <code>{highlighted}</code>
      </pre>
    </div>
  );
}
