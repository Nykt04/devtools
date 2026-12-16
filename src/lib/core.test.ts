import { describe, expect, it } from 'vitest';
import pkg from '../../package.json';
import { APP_VERSION, RELEASE_NOTES } from '@/lib/release';
import { tools, getTool } from '@/tools/registry';
import { matchTools } from '@/lib/match-tools';
import { setHandoff, consumeHandoff } from '@/lib/handoff-store';
import { dedupeName, formatBytes, replaceExt, checkSize } from '@/lib/file-utils';

describe('toolRegistry', () => {
  it('contains 8 unique tools with complete SEO metadata and FAQs', () => {
    expect(tools).toHaveLength(8);
    const slugs = new Set(tools.map((t) => t.slug));
    expect(slugs.size).toBe(8);

    for (const tool of tools) {
      expect(tool.seo.title.length).toBeGreaterThan(5);
      expect(tool.seo.description.length).toBeGreaterThan(20);
      expect(tool.seo.faqs.length).toBeGreaterThanOrEqual(2);
      expect(getTool(tool.slug)).toEqual(tool);
    }
  });
});

describe('matchTools', () => {
  it('matches png files to image-compressor, background-remover, and zip-compressor', () => {
    const matches = matchTools([{ name: 'photo.png', type: 'image/png' }]);
    const slugs = matches.map((t) => t.slug);
    expect(slugs).toContain('image-compressor');
    expect(slugs).toContain('background-remover');
    expect(slugs).not.toContain('contrast-checker');
    expect(slugs[slugs.length - 1]).toBe('zip-compressor');
  });

  it('prioritizes pdf-merge and excludes single-file pdf-compressor for multiple PDFs', () => {
    const matches = matchTools([
      { name: 'a.pdf', type: 'application/pdf' },
      { name: 'b.pdf', type: 'application/pdf' },
    ]);
    const slugs = matches.map((t) => t.slug);
    expect(slugs[0]).toBe('pdf-merge');
    expect(slugs).toContain('unlock-pdf');
    expect(slugs).not.toContain('pdf-compressor');
    expect(slugs).toContain('zip-compressor');
  });

  it('matches .mkv with empty MIME type via extension fallback', () => {
    const matches = matchTools([{ name: 'clip.mkv', type: '' }]);
    const slugs = matches.map((t) => t.slug);
    expect(slugs).toContain('video-compressor');
  });

  it('matches docx, xlsx, csv, md, and json to file-converter first and zip-compressor last', () => {
    for (const sample of [
      { name: 'report.docx', type: '' },
      { name: 'budget.xlsx', type: '' },
      { name: 'table.csv', type: 'text/csv' },
      { name: 'notes.md', type: 'text/markdown' },
      { name: 'config.json', type: 'application/json' },
    ]) {
      const slugs = matchTools([sample]).map((t) => t.slug);
      expect(slugs[0]).toBe('file-converter');
      expect(slugs[slugs.length - 1]).toBe('zip-compressor');
    }
  });

  it('matches single and compatible multi-file inputs to file-converter while ranking pdf-merge first for PDFs', () => {
    const single = matchTools([{ name: 'doc.pdf', type: 'application/pdf' }]).map((t) => t.slug);
    expect(single).toContain('file-converter');
    expect(single).toContain('pdf-compressor');

    const multiPdf = matchTools([
      { name: 'a.pdf', type: 'application/pdf' },
      { name: 'b.pdf', type: 'application/pdf' },
    ]).map((t) => t.slug);
    expect(multiPdf[0]).toBe('pdf-merge');
    expect(multiPdf).toContain('file-converter');
    expect(multiPdf).not.toContain('pdf-compressor');

    const multiImages = matchTools([
      { name: 'scan1.png', type: 'image/png' },
      { name: 'scan2.jpg', type: 'image/jpeg' },
    ]).map((t) => t.slug);
    expect(multiImages).toContain('file-converter');
    expect(multiImages[multiImages.length - 1]).toBe('zip-compressor');

    const incompatible = matchTools([
      { name: 'video.mp4', type: 'video/mp4' },
      { name: 'doc.pdf', type: 'application/pdf' },
    ]).map((t) => t.slug);
    expect(incompatible).not.toContain('file-converter');
    expect(incompatible).toEqual(['zip-compressor']);
  });
});

describe('handoffStore', () => {
  it('returns empty on wrong slug and clears after first consume', () => {
    const file = new File(['hello'], 'hello.txt', { type: 'text/plain' });
    setHandoff('zip-compressor', [file]);

    expect(consumeHandoff('image-compressor')).toEqual([]);
    const consumed = consumeHandoff('zip-compressor');
    expect(consumed).toHaveLength(1);
    expect(consumed[0].name).toBe('hello.txt');
    expect(consumeHandoff('zip-compressor')).toEqual([]);
  });
});

describe('file-utils', () => {
  it('dedupes colliding filenames with and without extensions', () => {
    const used = new Set<string>();
    expect(dedupeName('photo.png', used)).toBe('photo.png');
    expect(dedupeName('photo.png', used)).toBe('photo (1).png');
    expect(dedupeName('photo.png', used)).toBe('photo (2).png');
    expect(dedupeName('README', used)).toBe('README');
    expect(dedupeName('README', used)).toBe('README (1)');
  });

  it('formats bytes, replaces extensions, and checks size thresholds', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(replaceExt('pic.png', '.webp')).toBe('pic.webp');
    const imgTool = getTool('image-compressor')!;
    expect(checkSize({ size: 1024 }, imgTool)).toBe('ok');
    expect(checkSize({ size: 60 * 1024 * 1024 }, imgTool)).toBe('warn');
    expect(checkSize({ size: 120 * 1024 * 1024 }, imgTool)).toBe('block');
  });
});

describe('release metadata', () => {
  it('matches package.json version and provides release notes', () => {
    expect(APP_VERSION).toBe(pkg.version);
    expect(RELEASE_NOTES.length).toBeGreaterThanOrEqual(3);
  });
});
