import readXlsxFile from 'read-excel-file/universal-single-thread';
import writeXlsxFile from 'write-excel-file/universal-single-thread';
import { dump as yamlDump, load as yamlLoad } from 'js-yaml';
import type { DocBlock } from './blocks';

export interface TableSheet {
  name: string;
  rows: string[][];
}

function cellToString(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return '';
    // Emit date-only ISO when time is midnight UTC, else full ISO
    const iso = val.toISOString();
    return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso;
  }
  if (typeof val === 'object') {
    return JSON.stringify(val);
  }
  return String(val);
}

export function parseDelimited(text: string, delimiter: ',' | '\t'): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  if (!clean.trim()) return [];

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];

    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

export function serializeDelimited(rows: string[][], delimiter: ',' | '\t'): string {
  return rows
    .map((row) =>
      row
        .map((cell) => {
          const val = cell ?? '';
          const needsQuote =
            val.includes(delimiter) ||
            val.includes('"') ||
            val.includes('\n') ||
            val.includes('\r');
          return needsQuote ? `"${val.replace(/"/g, '""')}"` : val;
        })
        .join(delimiter),
    )
    .join('\r\n');
}

export async function getXlsxSheetNames(file: File): Promise<string[]> {
  const buffer = await file.arrayBuffer();
  const sheets = await readXlsxFile(buffer);
  return sheets.map((s) => s.sheet);
}

export async function readXlsxSheets(
  buffer: ArrayBuffer,
  sheetName?: string,
): Promise<TableSheet[]> {
  const sheets = await readXlsxFile(buffer);
  const filtered =
    sheetName && sheetName !== '__all__'
      ? sheets.filter((s) => s.sheet === sheetName)
      : sheets;

  return filtered.map((s) => ({
    name: s.sheet,
    rows: s.data.map((row) => row.map((cell) => cellToString(cell))),
  }));
}

function toTypedExcelCell(cell: string, isHeader: boolean) {
  const raw = cell ?? '';
  const style = isHeader ? { fontWeight: 'bold' as const } : {};
  if (!isHeader) {
    const trimmed = raw.trim();
    if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(trimmed)) {
      const num = Number(trimmed);
      if (Number.isFinite(num) && Math.abs(num) <= Number.MAX_SAFE_INTEGER) {
        return { type: Number, value: num };
      }
    }
    const lower = trimmed.toLowerCase();
    if (lower === 'true' || lower === 'false') {
      return { type: Boolean, value: lower === 'true' };
    }
  }
  return { type: String, value: raw, ...style };
}

function computeExcelColumns(rows: string[][]): { width: number }[] {
  const colCount = Math.max(1, ...rows.map((r) => r.length));
  return Array.from({ length: colCount }, (_, cIdx) => {
    let maxLen = 7;
    for (const row of rows) {
      const len = (row[cIdx] ?? '').length;
      if (len > maxLen) maxLen = len;
    }
    return { width: Math.min(48, Math.max(10, maxLen + 3)) };
  });
}

export async function writeXlsxBytes(sheets: TableSheet[]): Promise<Uint8Array> {
  const normalized =
    sheets.length > 0 ? sheets : [{ name: 'Sheet1', rows: [['']] }];

  const toSheetData = (rows: string[][]) =>
    (rows.length > 0 ? rows : [['']]).map((row, rowIdx) =>
      row.map((cell) => toTypedExcelCell(cell, rowIdx === 0)),
    );

  const writer =
    normalized.length === 1
      ? writeXlsxFile(toSheetData(normalized[0].rows), {
          sheet: sanitizeSheetName(normalized[0].name || 'Sheet1'),
          columns: computeExcelColumns(normalized[0].rows),
        })
      : writeXlsxFile(
          normalized.map((s, idx) => ({
            sheet: sanitizeSheetName(s.name || `Sheet${idx + 1}`),
            data: toSheetData(s.rows),
            columns: computeExcelColumns(s.rows),
          })) as unknown as Parameters<typeof writeXlsxFile>[0],
        );

  const buf = await writer.toArrayBuffer();
  return new Uint8Array(buf);
}

function sanitizeSheetName(name: string): string {
  // Excel sheet names cannot contain : \ / ? * [ ] and max 31 chars
  const clean = name.replace(/[:\\/?*[\]]/g, '_').trim().slice(0, 31);
  return clean || 'Sheet1';
}

export function rowsToJsonObjects(rows: string[][]): Record<string, string>[] {
  if (rows.length === 0) return [];
  const headerRow = rows[0];
  const seen = new Map<string, number>();
  const headers = headerRow.map((raw, idx) => {
    const base = raw.trim() || `column_${idx + 1}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });

  return rows.slice(1).map((row) => {
    const obj: Record<string, string> = {};
    for (let i = 0; i < headers.length; i++) {
      obj[headers[i]] = row[i] ?? '';
    }
    return obj;
  });
}

export function dataToRows(parsed: unknown): string[][] {
  if (parsed === null || parsed === undefined) return [];

  if (Array.isArray(parsed)) {
    if (parsed.length === 0) return [];

    // 2D array
    if (parsed.every((item) => Array.isArray(item))) {
      return parsed.map((row) => (row as unknown[]).map((cell) => cellToString(cell)));
    }

    // Array of plain objects
    if (parsed.some((item) => item !== null && typeof item === 'object' && !Array.isArray(item))) {
      const headers: string[] = [];
      const headerSet = new Set<string>();
      for (const item of parsed) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          for (const key of Object.keys(item as Record<string, unknown>)) {
            if (!headerSet.has(key)) {
              headerSet.add(key);
              headers.push(key);
            }
          }
        }
      }
      if (headers.length === 0) return [];
      const body = parsed.map((item) => {
        const rec =
          item && typeof item === 'object' && !Array.isArray(item)
            ? (item as Record<string, unknown>)
            : {};
        return headers.map((h) => cellToString(rec[h]));
      });
      return [headers, ...body];
    }

    // Array of primitives
    return [['value'], ...parsed.map((item) => [cellToString(item)])];
  }

  if (typeof parsed === 'object') {
    const entries = Object.entries(parsed as Record<string, unknown>);
    if (entries.length === 0) return [];
    return [['key', 'value'], ...entries.map(([k, v]) => [k, cellToString(v)])];
  }

  return [['value'], [cellToString(parsed)]];
}

export function parseYaml(text: string): unknown {
  return yamlLoad(text);
}

export function dumpYaml(data: unknown): string {
  return yamlDump(data, { noRefs: true, lineWidth: 100 });
}

export function sheetsToDocBlocks(sheets: TableSheet[]): DocBlock[] {
  const blocks: DocBlock[] = [];
  const multi = sheets.length > 1;
  for (const sheet of sheets) {
    if (multi && sheet.name) {
      blocks.push({ type: 'heading', level: 2, text: sheet.name });
    }
    if (sheet.rows.length > 0) {
      blocks.push({ type: 'table', rows: sheet.rows });
    }
  }
  return blocks;
}
