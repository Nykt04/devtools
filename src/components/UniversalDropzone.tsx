'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, Upload, X } from 'lucide-react';
import { matchTools } from '@/lib/match-tools';
import { setHandoff } from '@/lib/handoff-store';
import { formatBytes } from '@/lib/file-utils';
import type { ToolDef } from '@/tools/registry';
import { ToolIcon } from '@/components/ToolIcon';
import { categoryTileClass } from '@/lib/category-style';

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
          dragging ? '!bg-nb-cyan' : '!bg-white'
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

        <div className="nb-tile mx-auto mb-3.5 h-12 w-12 bg-nb-yellow text-black">
          <Upload className="h-6 w-6" />
        </div>

        <h2 className="text-xl font-extrabold text-black">
          Drop any file to see matching tools
        </h2>
        <p className="mt-1.5 text-sm font-medium text-neutral-700">
          Images, videos, PDFs, or any files to archive — processed 100% locally in your browser.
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
        <div className="nb-card mt-5 p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b-[2px] border-black pb-3">
            <div className="text-sm text-black">
              <span className="font-extrabold">
                {droppedFiles.length === 1
                  ? droppedFiles[0].name
                  : `${droppedFiles.length} files selected`}
              </span>{' '}
              <span className="font-semibold text-neutral-700">
                ({formatBytes(droppedFiles.reduce((acc, f) => acc + f.size, 0))})
              </span>
            </div>
            <span className="nb-badge bg-nb-green">
              {suggestions.length} matching {suggestions.length === 1 ? 'tool' : 'tools'}
            </span>
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2">
            {suggestions.map((tool) => (
              <button
                key={tool.slug}
                type="button"
                onClick={() => handleSelectTool(tool.slug)}
                className="nb-card nb-card-hover group flex items-center gap-3 p-3.5 text-left"
              >
                <div
                  className={`nb-tile h-10 w-10 shrink-0 ${categoryTileClass(tool.category)}`}
                >
                  <ToolIcon name={tool.icon} className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-extrabold text-black">{tool.name}</div>
                  <p className="truncate text-xs font-medium text-neutral-700">{tool.tagline}</p>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-black transition-transform group-hover:translate-x-0.5" />
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
