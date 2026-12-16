'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, Upload, X } from 'lucide-react';
import { matchTools } from '@/lib/match-tools';
import { setHandoff } from '@/lib/handoff-store';
import { formatBytes } from '@/lib/file-utils';
import type { ToolDef } from '@/tools/registry';
import { ToolIcon } from '@/components/ToolIcon';

export function UniversalDropzone() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [droppedFiles, setDroppedFiles] = useState<File[]>([]);
  const [suggestions, setSuggestions] = useState<ToolDef[]>([]);

  const handleFiles = (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setDroppedFiles(files);
    setSuggestions(matchTools(files));
  };

  const handleSelectTool = (slug: string) => {
    setHandoff(slug, droppedFiles);
    router.push(`/tools/${slug}`);
  };

  const clearSelection = () => {
    setDroppedFiles([]);
    setSuggestions([]);
    if (inputRef.current) inputRef.current.value = '';
  };

  return (
    <section aria-label="Universal file dropzone" className="mx-auto w-full max-w-3xl">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          handleFiles(e.dataTransfer.files);
        }}
        className={`nb-card relative border-dashed p-8 text-center transition-colors ${
          dragging ? '!bg-nb-accent text-nb-accent-ink' : '!bg-nb-surface'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          className="sr-only"
          aria-label="Drop or select any file"
          onChange={(e) => {
            if (e.target.files) handleFiles(e.target.files);
          }}
        />

        <div className="nb-tile mx-auto mb-3.5 h-12 w-12 bg-nb-accent text-nb-accent-ink">
          <Upload className="h-6 w-6" />
        </div>

        <h2 className={`text-xl font-extrabold ${dragging ? 'text-nb-accent-ink' : 'text-nb-ink'}`}>
          Drop any file to see matching tools
        </h2>
        <p className={`mt-1.5 text-sm font-medium ${dragging ? 'text-nb-accent-ink' : 'text-nb-muted'}`}>
          Images, videos, PDFs, Word, Excel, CSV, JSON, Markdown, or any files — processed 100% locally in your browser.
        </p>

        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="nb-btn nb-btn-primary text-sm"
          >
            Choose file(s)
          </button>
          {droppedFiles.length > 0 && (
            <button
              type="button"
              onClick={clearSelection}
              className="nb-btn nb-btn-secondary text-sm"
            >
              <X className="h-4 w-4" />
              Clear
            </button>
          )}
        </div>
      </div>

      {droppedFiles.length > 0 && (
        <div className="nb-card mt-5 min-w-0 p-4 sm:p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b-[2px] border-nb-ink pb-3">
            <div className="min-w-0 flex-1 text-sm text-nb-ink">
              <span
                className="block truncate font-extrabold"
                title={
                  droppedFiles.length === 1
                    ? droppedFiles[0].name
                    : `${droppedFiles.length} files selected`
                }
              >
                {droppedFiles.length === 1
                  ? droppedFiles[0].name
                  : `${droppedFiles.length} files selected`}
              </span>
              <span className="text-xs font-semibold text-nb-muted">
                ({formatBytes(droppedFiles.reduce((acc, f) => acc + f.size, 0))})
              </span>
            </div>
            <span className="nb-tag shrink-0 !bg-nb-invert-bg font-mono !text-nb-invert-ink">
              {suggestions.length} matching {suggestions.length === 1 ? 'tool' : 'tools'}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            {suggestions.map((tool) => (
              <button
                key={tool.slug}
                type="button"
                onClick={() => handleSelectTool(tool.slug)}
                className="nb-card nb-card-hover group flex w-full min-w-0 items-center gap-3 overflow-hidden p-3.5 text-left"
              >
                <div className="nb-tile h-10 w-10 shrink-0 bg-nb-bg text-nb-ink transition-colors group-hover:bg-nb-accent group-hover:text-nb-accent-ink">
                  <ToolIcon name={tool.icon} className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-extrabold text-nb-ink">{tool.name}</div>
                  <p className="truncate text-xs font-medium text-nb-muted">{tool.tagline}</p>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-nb-ink transition-transform group-hover:translate-x-0.5" />
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
