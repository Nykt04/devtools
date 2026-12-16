'use client';

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { ArrowLeft, Clock, Lock, Palette, Search, Star, X } from 'lucide-react';
import { ToolIcon } from '@/components/ToolIcon';
import {
  DESIGN_CATEGORIES,
  designTools,
  type DesignToolCategory,
  type DesignToolDef,
} from '@/design/registry';
import {
  EMPTY_IDS,
  getFavoritesSnapshot,
  getRecentSnapshot,
  subscribeDesignStorage,
  toggleFavoriteTool,
} from '@/lib/design/storage';

type CategoryFilter = 'All' | DesignToolCategory;

function ToolCard({
  tool,
  isFavorite,
  onToggleFavorite,
}: {
  tool: DesignToolDef;
  isFavorite: boolean;
  onToggleFavorite: (id: string) => void;
}) {
  return (
    <div className="nb-card nb-card-hover group relative flex min-w-0 flex-col justify-between p-5">
      <div>
        <div className="mb-4 flex items-start justify-between gap-2">
          <div className="nb-tile h-11 w-11 shrink-0 bg-nb-bg text-nb-ink transition-colors group-hover:bg-nb-accent group-hover:text-nb-accent-ink">
            <ToolIcon name={tool.icon} className="h-5 w-5" />
          </div>
          <div className="flex items-center gap-1.5">
            <span className="nb-tag font-mono text-[10px] uppercase">{tool.category}</span>
            <button
              type="button"
              onClick={() => onToggleFavorite(tool.id)}
              aria-pressed={isFavorite}
              aria-label={isFavorite ? `Remove ${tool.name} from favorites` : `Save ${tool.name} to favorites`}
              className={`inline-flex h-7 w-7 cursor-pointer items-center justify-center border-2 border-nb-ink transition-colors focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-accent ${
                isFavorite
                  ? 'bg-nb-accent text-nb-accent-ink'
                  : 'bg-nb-surface text-nb-ink hover:bg-nb-accent hover:text-nb-accent-ink'
              }`}
            >
              <Star
                className="h-3.5 w-3.5"
                fill={isFavorite ? 'currentColor' : 'none'}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>

        <Link
          href={`/design/${tool.id}`}
          className="block focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-accent"
        >
          <h3 className="text-lg font-extrabold text-nb-ink group-hover:text-nb-accent">
            {tool.name}
          </h3>
          <p className="mt-1.5 text-sm font-medium leading-relaxed text-nb-muted">
            {tool.description}
          </p>
        </Link>
      </div>

      <div className="mt-4 space-y-2">
        {tool.acceptsUploads && (
          <p className="flex items-center gap-1 font-mono text-[10px] font-bold text-nb-muted">
            <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>Runs locally — your files never leave your device.</span>
          </p>
        )}
        <Link
          href={`/design/${tool.id}`}
          className="inline-flex items-center text-xs font-extrabold uppercase tracking-wide text-nb-ink underline decoration-2 underline-offset-4 hover:text-nb-accent"
        >
          Open tool →
        </Link>
      </div>
    </div>
  );
}

export function DesignHub() {
  const [query, setQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<CategoryFilter>('All');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const favoriteIds = useSyncExternalStore(
    subscribeDesignStorage,
    getFavoritesSnapshot,
    () => EMPTY_IDS,
  );
  const recentIds = useSyncExternalStore(
    subscribeDesignStorage,
    getRecentSnapshot,
    () => EMPTY_IDS,
  );

  // Capture Ctrl/Cmd+K on /design to focus the Design Toolkit search bar directly
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        e.stopPropagation();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, []);

  const toolMap = useMemo(
    () => new Map(designTools.map((tool) => [tool.id, tool])),
    [],
  );

  const favoriteTools = useMemo(
    () =>
      favoriteIds
        .map((id) => toolMap.get(id))
        .filter((tool): tool is DesignToolDef => Boolean(tool)),
    [favoriteIds, toolMap],
  );

  const recentTools = useMemo(
    () =>
      recentIds
        .map((id) => toolMap.get(id))
        .filter((tool): tool is DesignToolDef => Boolean(tool)),
    [recentIds, toolMap],
  );

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { All: designTools.length };
    for (const cat of DESIGN_CATEGORIES) {
      counts[cat] = designTools.filter((t) => t.category === cat).length;
    }
    return counts;
  }, []);

  const filteredTools = useMemo(() => {
    const q = query.trim().toLowerCase();
    return designTools.filter((tool) => {
      if (activeCategory !== 'All' && tool.category !== activeCategory) {
        return false;
      }
      if (!q) return true;
      return (
        tool.name.toLowerCase().includes(q) ||
        tool.description.toLowerCase().includes(q) ||
        tool.category.toLowerCase().includes(q) ||
        (tool.keywords?.some((kw) => kw.toLowerCase().includes(q)) ?? false)
      );
    });
  }, [activeCategory, query]);

  const showShelves = query.trim() === '' && activeCategory === 'All';

  return (
    <div className="mx-auto max-w-6xl space-y-10 px-4 py-8 sm:px-6 sm:py-12">
      <div className="space-y-4">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-sm font-bold text-nb-ink underline decoration-2 underline-offset-4 hover:text-nb-accent"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          All DevTools
        </Link>

        <div className="space-y-2.5">
          <p className="inline-flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-nb-ink">
            <Palette className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            100% Client-Side • Zero Uploads • No Sign-Up
          </p>
          <h1 className="text-4xl font-black tracking-tight text-nb-ink sm:text-5xl">
            Design Toolkit
          </h1>
          <p className="max-w-2xl text-base font-medium text-nb-muted sm:text-lg">
            Browser-based UI design utilities for color accessibility, CSS generators, typography,
            and SVG assets — everything runs locally with instant previews.
          </p>
        </div>
      </div>

      {/* Search & Category Filter Bar */}
      <section aria-label="Filter design tools" className="nb-card space-y-4 p-4 sm:p-5">
        <div className="relative flex items-center">
          <Search
            className="pointer-events-none absolute left-3.5 h-4 w-4 text-nb-ink"
            aria-hidden="true"
          />
          <input
            ref={searchInputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search design tools (e.g. contrast, WCAG, palette)…"
            aria-label="Search design tools"
            className="nb-input w-full !pr-20 !pl-10 text-sm"
          />
          <div className="absolute right-2.5 flex items-center gap-1.5">
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="border-2 border-nb-ink bg-nb-bg p-1 text-nb-ink hover:bg-nb-accent hover:text-nb-accent-ink"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
            <kbd className="hidden border-2 border-nb-ink bg-nb-bg px-1.5 py-0.5 font-mono text-xs font-bold text-nb-ink sm:inline">
              ⌘K
            </kbd>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Categories">
          {(['All', ...DESIGN_CATEGORIES] as CategoryFilter[]).map((category) => {
            const active = activeCategory === category;
            return (
              <button
                key={category}
                type="button"
                onClick={() => setActiveCategory(category)}
                aria-pressed={active}
                className={`inline-flex cursor-pointer items-center gap-1.5 border-2 border-nb-ink px-3 py-1.5 text-xs font-extrabold transition-colors focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-accent ${
                  active
                    ? 'bg-nb-accent text-nb-accent-ink shadow-[2px_2px_0_0_var(--nb-shadow)]'
                    : 'bg-nb-surface text-nb-ink hover:bg-nb-bg'
                }`}
              >
                <span>{category}</span>
                <span className="font-mono text-[11px] opacity-80">
                  ({categoryCounts[category] ?? 0})
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Favorites Shelf */}
      {showShelves && favoriteTools.length > 0 && (
        <section aria-label="Favorite design tools" className="space-y-3.5">
          <div className="flex items-center gap-2 border-b-[3px] border-nb-ink pb-2">
            <Star className="h-4 w-4 text-nb-accent" fill="currentColor" aria-hidden="true" />
            <h2 className="text-base font-black uppercase tracking-wider text-nb-ink">
              Favorites
            </h2>
          </div>
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {favoriteTools.map((tool) => (
              <ToolCard
                key={`fav-${tool.id}`}
                tool={tool}
                isFavorite
                onToggleFavorite={toggleFavoriteTool}
              />
            ))}
          </div>
        </section>
      )}

      {/* Recent Shelf */}
      {showShelves && recentTools.length > 0 && (
        <section aria-label="Recently used design tools" className="space-y-3.5">
          <div className="flex items-center gap-2 border-b-[3px] border-nb-ink pb-2">
            <Clock className="h-4 w-4 text-nb-ink" aria-hidden="true" />
            <h2 className="text-base font-black uppercase tracking-wider text-nb-ink">
              Recent
            </h2>
          </div>
          <div className="flex flex-wrap gap-2.5">
            {recentTools.map((tool) => (
              <Link
                key={`recent-${tool.id}`}
                href={`/design/${tool.id}`}
                className="nb-btn nb-btn-secondary !px-3.5 !py-2 text-xs"
              >
                <ToolIcon name={tool.icon} className="h-3.5 w-3.5 shrink-0" />
                <span>{tool.name}</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Main Tool Grid */}
      <section aria-label="All design tools" className="space-y-4">
        <div className="flex items-center justify-between border-b-[3px] border-nb-ink pb-2.5">
          <h2 className="text-lg font-black text-nb-ink">
            {activeCategory === 'All' ? 'All Design Tools' : activeCategory}
          </h2>
          <span className="font-mono text-xs font-bold uppercase text-nb-ink">
            {filteredTools.length} {filteredTools.length === 1 ? 'tool' : 'tools'}
          </span>
        </div>

        {filteredTools.length === 0 ? (
          <div className="nb-card space-y-3 p-8 text-center">
            <p className="text-sm font-extrabold text-nb-ink">
              {query.trim()
                ? `No design tools match "${query.trim()}".`
                : `No tools in ${activeCategory} yet — coming in upcoming phases.`}
            </p>
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setActiveCategory('All');
              }}
              className="nb-btn nb-btn-secondary text-xs"
            >
              Reset filters
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {filteredTools.map((tool) => (
              <ToolCard
                key={tool.id}
                tool={tool}
                isFavorite={favoriteIds.includes(tool.id)}
                onToggleFavorite={toggleFavoriteTool}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
