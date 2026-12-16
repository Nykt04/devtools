'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Search, X } from 'lucide-react';
import { designTools } from '@/design/registry';
import { tools } from '@/tools/registry';
import { ToolIcon } from '@/components/ToolIcon';

interface PaletteItem {
  key: string;
  href: string;
  name: string;
  tagline: string;
  category: string;
  icon: string;
  keywords: string[];
}

const ALL_PALETTE_ITEMS: PaletteItem[] = [
  ...tools.map((t) => ({
    key: `tool-${t.slug}`,
    href: `/tools/${t.slug}`,
    name: t.name,
    tagline: t.tagline,
    category: t.category,
    icon: t.icon,
    keywords: t.keywords,
  })),
  {
    key: 'design-hub',
    href: '/design',
    name: 'Design Toolkit',
    tagline: 'Browse all client-side UI design tools, favorites, and recent utilities.',
    category: 'Design',
    icon: 'Palette',
    keywords: ['design', 'toolkit', 'ui', 'css', 'color', 'typography', 'svg'],
  },
  ...designTools.map((t) => ({
    key: `design-${t.id}`,
    href: `/design/${t.id}`,
    name: t.name,
    tagline: t.description,
    category: `Design • ${t.category}`,
    icon: t.icon,
    keywords: t.keywords ?? [],
  })),
];

export function CommandPalette() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ALL_PALETTE_ITEMS;
    return ALL_PALETTE_ITEMS.filter((item) => {
      return (
        item.name.toLowerCase().includes(q) ||
        item.tagline.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.keywords.some((kw) => kw.toLowerCase().includes(q))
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

  const navigateTo = (href: string) => {
    closePalette();
    router.push(href);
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
      navigateTo(filtered[safeIndex].href);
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
        <div className="flex items-center gap-3 border-b-[3px] border-nb-ink bg-nb-surface px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-nb-ink" />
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
            className="w-full bg-transparent text-sm font-semibold text-nb-ink placeholder-nb-muted outline-none"
          />
          <button
            type="button"
            onClick={closePalette}
            className="border-2 border-nb-ink bg-nb-bg p-1 text-nb-ink hover:bg-nb-accent hover:text-nb-accent-ink"
            aria-label="Close search"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <ul role="listbox" aria-label="Matching tools" className="max-h-80 space-y-1.5 overflow-y-auto p-2.5">
          {filtered.length === 0 ? (
            <li className="px-3 py-6 text-center text-sm font-semibold text-nb-muted">
              No tools match &ldquo;{query}&rdquo;.
            </li>
          ) : (
            filtered.map((item, index) => {
              const isSelected = index === safeIndex;
              return (
                <li
                  key={item.key}
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setSelectedIndex(index)}
                  onClick={() => navigateTo(item.href)}
                  className={`flex cursor-pointer items-center gap-3 px-3 py-2.5 transition-colors ${
                    isSelected
                      ? 'border-2 border-nb-ink bg-nb-accent text-nb-accent-ink'
                      : 'border-2 border-transparent bg-nb-surface text-nb-ink hover:bg-nb-bg'
                  }`}
                >
                  <div className="nb-tile h-9 w-9 shrink-0 bg-nb-surface text-nb-ink">
                    <ToolIcon name={item.icon} className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[15px] font-black tracking-tight sm:text-base">
                        {item.name}
                      </span>
                      <span
                        className={`shrink-0 border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide ${
                          isSelected
                            ? 'border-nb-accent-ink/30 bg-nb-accent-ink/10 text-nb-accent-ink/80'
                            : 'border-nb-border/60 bg-nb-bg/70 text-nb-muted'
                        }`}
                      >
                        {item.category}
                      </span>
                    </div>
                    <p
                      className={`truncate text-xs font-medium ${
                        isSelected ? 'text-nb-accent-ink/80' : 'text-nb-muted'
                      }`}
                    >
                      {item.tagline}
                    </p>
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
