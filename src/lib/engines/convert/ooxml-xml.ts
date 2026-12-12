export interface XmlNode {
  tag: string;
  localName: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

function containsAsciiAsUtf16Le(bytes: Uint8Array, needle: string): boolean {
  if (bytes.length < needle.length * 2) return false;
  const maxCheck = Math.min(bytes.length - needle.length * 2, 65536);
  outer: for (let i = 0; i <= maxCheck; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (bytes[i + j * 2] !== needle.charCodeAt(j) || bytes[i + j * 2 + 1] !== 0) {
        continue outer;
      }
    }
    return true;
  }
  return false;
}

export function inspectOfficeContainer(
  bytes: Uint8Array,
  expectedFormat: 'docx' | 'xlsx' | 'pptx' | 'xls',
): 'zip' | 'ole2' {
  if (bytes.length < 4) {
    throw new Error(`This ${expectedFormat.toUpperCase()} file appears corrupted or invalid.`);
  }

  const isOle2 = OLE2_MAGIC.every((b, idx) => bytes[idx] === b);
  if (isOle2) {
    if (
      containsAsciiAsUtf16Le(bytes, 'EncryptionInfo') ||
      containsAsciiAsUtf16Le(bytes, 'EncryptedPackage')
    ) {
      throw new Error('This file is password-protected. Remove the password and try again.');
    }
    if (expectedFormat === 'xls') return 'ole2';
    throw new Error(
      'Legacy binary Office format detected. Save as modern .docx, .xlsx, or .pptx and try again.',
    );
  }

  const isZip =
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06));
  if (isZip) return 'zip';

  throw new Error(`This ${expectedFormat.toUpperCase()} file appears corrupted or invalid.`);
}

const XML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function decodeXmlEntities(input: string): string {
  if (!input.includes('&')) return input;
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z0-9]+);/g, (full, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const cp = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(cp) && cp > 0 ? String.fromCodePoint(cp) : full;
    }
    if (entity.startsWith('#')) {
      const cp = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 ? String.fromCodePoint(cp) : full;
    }
    return XML_ENTITIES[entity] ?? full;
  });
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(raw)) !== null) {
    attrs[m[1]] = decodeXmlEntities(m[2] ?? m[3] ?? '');
  }
  return attrs;
}

function toLocalName(tag: string): string {
  const idx = tag.indexOf(':');
  return idx >= 0 ? tag.slice(idx + 1) : tag;
}

function createEmptyRoot(): XmlNode {
  return { tag: '', localName: '', attrs: {}, children: [], text: '' };
}

export function parseXml(xml: string): XmlNode {
  const root = createEmptyRoot();
  const stack: XmlNode[] = [root];
  const len = xml.length;
  let pos = 0;

  while (pos < len) {
    const lt = xml.indexOf('<', pos);
    if (lt < 0) {
      const tail = decodeXmlEntities(xml.slice(pos));
      if (tail) stack[stack.length - 1].text += tail;
      break;
    }

    if (lt > pos) {
      const chunk = decodeXmlEntities(xml.slice(pos, lt));
      stack[stack.length - 1].text += chunk;
    }

    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4);
      pos = end >= 0 ? end + 3 : len;
      continue;
    }
    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9);
      const content = end >= 0 ? xml.slice(lt + 9, end) : xml.slice(lt + 9);
      stack[stack.length - 1].text += content;
      pos = end >= 0 ? end + 3 : len;
      continue;
    }
    if (xml.startsWith('<?', lt) || xml.startsWith('<!', lt)) {
      const end = xml.indexOf('>', lt + 2);
      pos = end >= 0 ? end + 1 : len;
      continue;
    }

    const gt = xml.indexOf('>', lt + 1);
    if (gt < 0) break;

    const inside = xml.slice(lt + 1, gt).trim();
    pos = gt + 1;
    if (!inside) continue;

    if (inside.startsWith('/')) {
      const closeTag = inside.slice(1).trim();
      const closeLocal = toLocalName(closeTag);
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === closeTag || stack[i].localName === closeLocal) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    const selfClosing = inside.endsWith('/');
    const body = selfClosing ? inside.slice(0, -1).trimEnd() : inside;
    const spaceIdx = body.search(/\s/);
    const tag = spaceIdx >= 0 ? body.slice(0, spaceIdx) : body;
    const attrPart = spaceIdx >= 0 ? body.slice(spaceIdx + 1) : '';
    const node: XmlNode = {
      tag,
      localName: toLocalName(tag),
      attrs: attrPart ? parseAttributes(attrPart) : {},
      children: [],
      text: '',
    };

    stack[stack.length - 1].children.push(node);
    if (!selfClosing) {
      stack.push(node);
    }
  }

  return root.children[0] ?? root;
}

export function findChild(node: XmlNode, localName: string): XmlNode | undefined {
  return node.children.find((c) => c.localName === localName);
}

export function findChildren(node: XmlNode, localName: string): XmlNode[] {
  return node.children.filter((c) => c.localName === localName);
}

export function findDescendants(node: XmlNode, localName: string): XmlNode[] {
  const out: XmlNode[] = [];
  const visit = (cur: XmlNode) => {
    for (const child of cur.children) {
      if (child.localName === localName) out.push(child);
      visit(child);
    }
  };
  visit(node);
  return out;
}

export function collectText(node: XmlNode): string {
  let out = node.text;
  for (const child of node.children) {
    out += collectText(child);
  }
  return out;
}

export function attr(node: XmlNode | undefined, name: string): string | undefined {
  if (!node) return undefined;
  if (node.attrs[name] !== undefined) return node.attrs[name];
  const local = toLocalName(name);
  for (const [k, v] of Object.entries(node.attrs)) {
    if (toLocalName(k) === local) return v;
  }
  return undefined;
}
