'use client';

import { useRef, useState } from 'react';
import { AlertTriangle, Upload } from 'lucide-react';
import { checkSize } from '@/lib/file-utils';
import type { ToolDef } from '@/tools/registry';

interface FileDropProps {
  tool: ToolDef;
  onFiles: (files: File[]) => void;
  label?: string;
  acceptOverride?: string;
  multipleOverride?: boolean;
}

export function FileDrop({
  tool,
  onFiles,
  label,
  acceptOverride,
  multipleOverride,
}: FileDropProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [sizeError, setSizeError] = useState<string | null>(null);
  const [sizeWarning, setSizeWarning] = useState<string | null>(null);

  const allowMultiple = multipleOverride ?? tool.multiple;
  const acceptAttr =
    acceptOverride ??
    (tool.accept.extensions.includes('*')
      ? undefined
      : [...tool.accept.mimeTypes, ...tool.accept.extensions].join(','));

  const handleSelected = (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    const picked = allowMultiple ? incoming : [incoming[0]];
    setSizeError(null);
    setSizeWarning(null);

    const blocked = picked.find((f) => checkSize(f, tool) === 'block');
    if (blocked) {
      setSizeError(
        `${blocked.name} exceeds the ${tool.maxRecommendedMB.block} MB browser memory limit for ${tool.name}.`,
      );
      return;
    }

    const warned = picked.find((f) => checkSize(f, tool) === 'warn');
    if (warned) {
      setSizeWarning(
        `${warned.name} is over ${tool.maxRecommendedMB.warn} MB. Processing may take longer or use significant tab memory.`,
      );
    }

    onFiles(picked);
  };

  return (
    <div className="space-y-3">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          handleSelected(e.dataTransfer.files);
        }}
        className={`border-[3px] border-dashed border-nb-ink p-7 text-center transition-colors ${
          dragging ? 'bg-nb-accent text-nb-accent-ink' : 'bg-nb-bg'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept={acceptAttr}
          multiple={allowMultiple}
          className="sr-only"
          aria-label={label ?? `Select file for ${tool.name}`}
          onChange={(e) => {
            if (e.target.files) handleSelected(e.target.files);
            e.target.value = '';
          }}
        />
        <div className="nb-tile mx-auto mb-3 h-10 w-10 bg-nb-accent text-nb-accent-ink">
          <Upload className="h-5 w-5" />
        </div>
        <p className={`text-sm font-bold ${dragging ? 'text-nb-accent-ink' : 'text-nb-ink'}`}>
          {label ??
            (allowMultiple
              ? 'Drag & drop files here, or click to browse'
              : 'Drag & drop a file here, or click to browse')}
        </p>
        <p className={`mt-1 text-xs font-medium ${dragging ? 'text-nb-accent-ink' : 'text-nb-muted'}`}>
          Recommended up to {tool.maxRecommendedMB.warn} MB (max {tool.maxRecommendedMB.block} MB)
        </p>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="nb-btn nb-btn-primary mt-4 text-sm"
        >
          {allowMultiple ? 'Select files' : 'Select file'}
        </button>
      </div>

      {sizeWarning && (
        <div className="nb-alert-warn flex items-start gap-2.5 px-4 py-3 text-xs font-bold">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-nb-ink" />
          <span className="min-w-0 break-words [overflow-wrap:anywhere]">{sizeWarning}</span>
        </div>
      )}

      {sizeError && (
        <div className="nb-alert-error flex items-start gap-2.5 px-4 py-3 text-xs font-bold">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-nb-accent" />
          <span className="min-w-0 break-words [overflow-wrap:anywhere]">{sizeError}</span>
        </div>
      )}
    </div>
  );
}
