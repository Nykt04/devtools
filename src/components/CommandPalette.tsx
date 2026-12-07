'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Search, X } from 'lucide-react';
import { tools } from '@/tools/registry';
import { ToolIcon } from '@/components/ToolIcon';
import { categoryTileClass } from '@/lib/category-style';

export function CommandPalette() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return tools;
    return tools.filter((tool) => {
      return (
        tool.name.toLowerCase().includes(q) ||
        tool.tagline.toLowerCase().includes(q) ||
        tool.category.toLowerCase().includes(q) ||
        tool.keywords.some((kw) => kw.toLowerCase().includes(q))
      );
    });
  }, [query]);

  const closePalette = () => {
    setOpen(false);
    setQuery('');
    setSelectedIndex(0);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((prev) => {
          if (prev) {
            setQuery('');
            setSelectedIndex(0);
            return false;
          }
          setQuery('');
          setSelectedIndex(0);
          return true;
        });
      }
    };
    const onCustomOpen = () => {
      setQuery('');
      setSelectedIndex(0);
      setOpen(true);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('open-command-palette', onCustomOpen);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('open-command-palette', onCustomOpen);
    };
  }, []);

  const navigateTo = (slug: string) => {
    closePalette();
    router.push(`/tools/${slug}`);
  };

  if (!open) return null;

  const safeIndex = filtered.length === 0 ? -1 : Math.min(selectedIndex, filtered.length - 1);

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closePalette();
      return;
    }
    if (filtered.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % filtered.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
    } else if (e.key === 'Enter' && safeIndex >= 0) {
      e.preventDefault();
      navigateTo(filtered[safeIndex].slug);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 px-4 pt-20"
      onClick={closePalette}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search tools"
        className="nb-card w-full max-w-lg overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b-[3px] border-black bg-white px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-black" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={handleInputKeyDown}
            placeholder="Search tools (e.g., compress, merge, zip)..."
            aria-label="Search tools input"
            className="w-full bg-transparent text-sm font-semibold text-black placeholder-neutral-500 outline-none"
          />
          <button
            type="button"
            onClick={closePalette}
            className="rounded-md border-2 border-black bg-nb-bg p-1 text-black hover:bg-nb-yellow"
            aria-label="Close search"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <ul role="listbox" aria-label="Matching tools" className="max-h-80 space-y-1.5 overflow-y-auto p-2.5">
          {filtered.length === 0 ? (
            <li className="px-3 py-6 text-center text-sm font-semibold text-neutral-700">
              No tools match &ldquo;{query}&rdquo;.
            </li>
          ) : (
            filtered.map((tool, index) => {
              const isSelected = index === safeIndex;
              return (
                <li
                  key={tool.slug}
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setSelectedIndex(index)}
                  onClick={() => navigateTo(tool.slug)}
                  className={`flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 transition-colors ${
                    isSelected
                      ? 'border-2 border-black bg-nb-yellow text-black'
                      : 'border-2 border-transparent bg-white text-black hover:bg-nb-bg'
                  }`}
                >
                  <div
                    className={`nb-tile h-9 w-9 shrink-0 ${categoryTileClass(tool.category)}`}
                  >
                    <ToolIcon name={tool.icon} className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-extrabold">{tool.name}</span>
                      <span className="rounded border border-black bg-white px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-black">
                        {tool.category}
                      </span>
                    </div>
                    <p className="truncate text-xs font-medium text-neutral-700">{tool.tagline}</p>
                  </div>
                </li>
              );
            })
          )}
        </ul>
      </div>
    </div>
  );
}
