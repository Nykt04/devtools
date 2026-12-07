let pending: { slug: string; files: File[] } | null = null;

export function setHandoff(slug: string, files: File[]): void {
  pending = { slug, files };
}

export function peekHandoff(slug: string): File[] {
  if (!pending || pending.slug !== slug) {
    return [];
  }
  return pending.files;
}

export function clearHandoff(slug: string): void {
  if (pending && pending.slug === slug) {
    pending = null;
  }
}

export function consumeHandoff(slug: string): File[] {
  const files = peekHandoff(slug);
  clearHandoff(slug);
  return files;
}
