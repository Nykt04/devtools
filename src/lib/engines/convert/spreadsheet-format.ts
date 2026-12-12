// Standard ECMA-376 indexed palette subset & Office default theme colors
const DEFAULT_THEME_COLORS = [
  'FFFFFF', '000000', 'E7E6E6', '44546A', '4472C4',
  'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47',
];

const BUILTIN_NUM_FMTS: Record<number, string> = {
  0: 'General',
  1: '0',
  2: '0.00',
  3: '#,##0',
  4: '#,##0.00',
  9: '0%',
  10: '0.00%',
  11: '0.00E+00',
  14: 'yyyy-mm-dd',
  15: 'dd-mmm-yy',
  16: 'dd-mmm',
  17: 'mmm-yy',
  18: 'h:mm AM/PM',
  19: 'h:mm:ss AM/PM',
  20: 'h:mm',
  21: 'h:mm:ss',
  22: 'yyyy-mm-dd hh:mm',
  37: '#,##0;(#,##0)',
  38: '#,##0;[Red](#,##0)',
  39: '#,##0.00;(#,##0.00)',
  40: '#,##0.00;[Red](#,##0.00)',
  44: '$#,##0.00',
  45: 'mm:ss',
  49: '@',
};

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_FULL = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function builtinNumFmt(id: number): string {
  return BUILTIN_NUM_FMTS[id] ?? 'General';
}

export function applyExcelTint(hex: string, tint: number): string {
  const clean = hex.replace(/^#/, '');
  if (!/^[0-9A-Fa-f]{6}$/.test(clean) || !Number.isFinite(tint) || tint === 0) return clean.toUpperCase();
  const channels = [0, 2, 4].map((idx) => Number.parseInt(clean.slice(idx, idx + 2), 16));
  const adjusted = channels.map((c) =>
    Math.max(0, Math.min(255, Math.round(tint < 0 ? c * (1 + tint) : c + (255 - c) * tint))),
  );
  return adjusted.map((v) => v.toString(16).padStart(2, '0').toUpperCase()).join('');
}

export function resolveThemeColor(
  themeIdx: number,
  tint: number | undefined,
  themePalette: string[],
): string {
  const palette = themePalette.length >= 10 ? themePalette : DEFAULT_THEME_COLORS;
  const base = palette[themeIdx] ?? '000000';
  return tint !== undefined ? applyExcelTint(base, tint) : base;
}

export function excelSerialToDate(serial: number, date1904 = false): Date {
  const baseMs = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const adjusted = !date1904 && serial >= 60 ? serial : serial;
  return new Date(baseMs + Math.round(adjusted * 86400 * 1000));
}

function isDateFormatString(fmt: string): boolean {
  const stripped = fmt.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '');
  return /(?:yyyy|yy|mm|dd|hh|ss)/i.test(stripped) && !/#|0\.0|%/.test(stripped);
}

function formatExcelDate(date: Date, fmt: string): string {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + 1;
  const d = date.getUTCDate();
  const hh = date.getUTCHours();
  const mm = date.getUTCMinutes();
  const ss = date.getUTCSeconds();
  const clean = fmt.replace(/\[[^\]]*\]/g, '').replace(/"([^"]*)"/g, '$1').split(';')[0];

  if (/am\/pm/i.test(clean)) {
    const h12 = hh % 12 || 12;
    const ampm = hh >= 12 ? 'PM' : 'AM';
    return `${h12}:${String(mm).padStart(2, '0')}${/ss/i.test(clean) ? `:${String(ss).padStart(2, '0')}` : ''} ${ampm}`;
  }

  let out = clean
    .replace(/yyyy/gi, String(y))
    .replace(/yy/gi, String(y).slice(-2))
    .replace(/mmmm/gi, MONTH_FULL[m - 1])
    .replace(/mmm/gi, MONTH_SHORT[m - 1])
    .replace(/dd/gi, String(d).padStart(2, '0'))
    .replace(/\bd\b/gi, String(d))
    .replace(/hh/gi, String(hh).padStart(2, '0'))
    .replace(/ss/gi, String(ss).padStart(2, '0'));

  // Replace remaining m/mm as month when before date or minute when after hh
  out = out.replace(/mm/gi, (match, offset: number) => {
    const before = out.slice(Math.max(0, offset - 4), offset);
    return /:\s*$/.test(before) ? String(mm).padStart(2, '0') : String(m).padStart(2, '0');
  });
  return out.replace(/\\(.)/g, '$1').trim();
}

function addThousandsCommas(numStr: string): string {
  const [intPart, fracPart] = numStr.split('.');
  const formattedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fracPart !== undefined ? `${formattedInt}.${fracPart}` : formattedInt;
}

export function formatExcelValue(
  rawValue: string | number | boolean | Date | null | undefined,
  numFmt = 'General',
  date1904 = false,
): string {
  if (rawValue === null || rawValue === undefined) return '';
  if (typeof rawValue === 'boolean') return rawValue ? 'TRUE' : 'FALSE';
  if (rawValue instanceof Date) {
    return formatExcelDate(rawValue, numFmt === 'General' ? 'yyyy-mm-dd' : numFmt);
  }
  if (typeof rawValue === 'string') return rawValue;
  if (!Number.isFinite(rawValue)) return '';

  const fmt = (numFmt || 'General').trim();
  if (fmt === 'General' || fmt === '@') {
    return String(Math.round(rawValue * 1e10) / 1e10);
  }

  if (isDateFormatString(fmt)) {
    return formatExcelDate(excelSerialToDate(rawValue, date1904), fmt);
  }

  const sections = fmt.split(';');
  const activeSection = rawValue < 0 && sections[1] ? sections[1] : rawValue === 0 && sections[2] ? sections[2] : sections[0];
  const stripped = activeSection.replace(/\[[^\]]*\]/g, '').replace(/_./g, '').replace(/\*/g, '');

  const isNegSection = rawValue < 0 && sections[1] !== undefined;
  const wrapParens = isNegSection && /\(.*\)/.test(stripped);
  const absVal = isNegSection ? Math.abs(rawValue) : rawValue;

  if (/E\+/i.test(stripped)) {
    const decMatch = stripped.match(/\.([0#]+)/);
    return rawValue.toExponential(decMatch ? decMatch[1].length : 2).toUpperCase();
  }

  const isPercent = stripped.includes('%');
  const scaled = isPercent ? absVal * 100 : absVal;
  const decMatch = stripped.match(/\.([0#]+)/);
  const decimals = decMatch ? decMatch[1].length : 0;
  const hasComma = stripped.includes(',');

  const fixed = scaled.toFixed(decimals);
  let numText = hasComma ? addThousandsCommas(fixed) : fixed;
  if (decMatch && !decMatch[1].includes('0')) {
    numText = numText.replace(/\.?0+$/, '');
  }

  const currencyMatch = stripped.match(/"([^"]*)"|([$€£¥₱₹])/);
  const currency = currencyMatch ? (currencyMatch[1] ?? currencyMatch[2]) : '';
  const sign = rawValue < 0 && !isNegSection ? '-' : '';
  const suffix = isPercent ? '%' : '';
  const combined = `${currency}${numText}${suffix}`;
  return wrapParens ? `(${combined})` : `${sign}${combined}`;
}

export function colLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

export function parseCellRef(ref: string): { row: number; col: number } | null {
  const m = ref.replace(/\$/g, '').match(/^([A-Z]+)(\d+)$/i);
  if (!m) return null;
  return { row: Number(m[2]) - 1, col: colLettersToIndex(m[1].toUpperCase()) };
}

function expandRange(
  rangeRef: string,
  getCell: (r: number, c: number) => number | string | null,
): (number | string | null)[] {
  const parts = rangeRef.split(':');
  if (parts.length === 1) {
    const pos = parseCellRef(parts[0]);
    return pos ? [getCell(pos.row, pos.col)] : [];
  }
  const a = parseCellRef(parts[0]);
  const b = parseCellRef(parts[1]);
  if (!a || !b) return [];
  const r0 = Math.min(a.row, b.row);
  const r1 = Math.max(a.row, b.row);
  const c0 = Math.min(a.col, b.col);
  const c1 = Math.max(a.col, b.col);
  const vals: (number | string | null)[] = [];
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) vals.push(getCell(r, c));
  }
  return vals;
}

function splitFormulaArgs(raw: string): string[] {
  const args: string[] = [];
  let depth = 0;
  let inStr = false;
  let start = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '"') inStr = !inStr;
    if (inStr) continue;
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    else if (ch === ',' && depth === 0) {
      args.push(raw.slice(start, i).trim());
      start = i + 1;
    }
  }
  const last = raw.slice(start).trim();
  if (last) args.push(last);
  return args;
}

export function evaluateFormulaFallback(
  formula: string,
  getCell: (r: number, c: number) => number | string | null,
  depth = 0,
): number | string | null {
  if (depth > 16) return null;
  const clean = formula.trim().replace(/^=/, '');
  if (!clean) return null;

  const fnMatch = clean.match(/^([A-Z]+)\(([\s\S]*)\)$/i);
  if (fnMatch) {
    const name = fnMatch[1].toUpperCase();
    const args = splitFormulaArgs(fnMatch[2]);
    const numericArgs = (): number[] =>
      args.flatMap((arg) => {
        if (/^[A-Z$]+\d+:[A-Z$]+\d+$/i.test(arg)) {
          return expandRange(arg, getCell).filter((v): v is number => typeof v === 'number');
        }
        const v = evaluateFormulaFallback(arg, getCell, depth + 1);
        return typeof v === 'number' ? [v] : [];
      });

    if (name === 'SUM') return numericArgs().reduce((s, v) => s + v, 0);
    if (name === 'AVERAGE') {
      const nums = numericArgs();
      return nums.length > 0 ? nums.reduce((s, v) => s + v, 0) / nums.length : 0;
    }
    if (name === 'MIN') {
      const nums = numericArgs();
      return nums.length > 0 ? Math.min(...nums) : 0;
    }
    if (name === 'MAX') {
      const nums = numericArgs();
      return nums.length > 0 ? Math.max(...nums) : 0;
    }
    if (name === 'COUNT') return numericArgs().length;
    if (name === 'COUNTA') {
      return args.flatMap((a) => (/:/i.test(a) ? expandRange(a, getCell) : [evaluateFormulaFallback(a, getCell, depth + 1)]))
        .filter((v) => v !== null && v !== '').length;
    }
    if (name === 'ABS') {
      const v = evaluateFormulaFallback(args[0] ?? '0', getCell, depth + 1);
      return typeof v === 'number' ? Math.abs(v) : null;
    }
    if (name === 'ROUND') {
      const v = Number(evaluateFormulaFallback(args[0] ?? '0', getCell, depth + 1));
      const d = Number(evaluateFormulaFallback(args[1] ?? '0', getCell, depth + 1));
      if (!Number.isFinite(v) || !Number.isFinite(d)) return null;
      const f = 10 ** Math.round(d);
      return Math.round(v * f) / f;
    }
    if (name === 'IF' && args.length >= 2) {
      const cond = evaluateFormulaFallback(args[0], getCell, depth + 1);
      const truthy = typeof cond === 'number' ? cond !== 0 : Boolean(cond);
      return evaluateFormulaFallback(truthy ? args[1] : (args[2] ?? '""'), getCell, depth + 1);
    }
  }

  if (/^"[^"]*"$/.test(clean)) return clean.slice(1, -1);
  if (/^[+-]?\d+(?:\.\d+)?$/.test(clean)) return Number(clean);

  const cellRef = parseCellRef(clean);
  if (cellRef) return getCell(cellRef.row, cellRef.col);

  // Simple binary arithmetic/comparison fallback (without nested function calls)
  const cmpMatch = clean.match(/^(.+?)(>=|<=|<>|=|>|<)(.+)$/);
  if (cmpMatch) {
    const l = evaluateFormulaFallback(cmpMatch[1], getCell, depth + 1);
    const r = evaluateFormulaFallback(cmpMatch[3], getCell, depth + 1);
    const op = cmpMatch[2];
    if (l === null || r === null) return null;
    if (op === '=') return l === r ? 1 : 0;
    if (op === '<>') return l !== r ? 1 : 0;
    if (op === '>') return Number(l) > Number(r) ? 1 : 0;
    if (op === '<') return Number(l) < Number(r) ? 1 : 0;
    if (op === '>=') return Number(l) >= Number(r) ? 1 : 0;
    if (op === '<=') return Number(l) <= Number(r) ? 1 : 0;
  }

  // Evaluate + - * / expressions respecting precedence
  const tokens = clean.match(/(?:\$?[A-Z]+\$?\d+|\d+(?:\.\d+)?|[+\-*/()])/gi);
  if (tokens && tokens.join('').length === clean.replace(/\s+/g, '').length) {
    let idx = 0;
    const parseExpr = (): number => {
      let left = parseTerm();
      while (tokens[idx] === '+' || tokens[idx] === '-') {
        const op = tokens[idx++];
        const right = parseTerm();
        left = op === '+' ? left + right : left - right;
      }
      return left;
    };
    const parseTerm = (): number => {
      let left = parseFactor();
      while (tokens[idx] === '*' || tokens[idx] === '/') {
        const op = tokens[idx++];
        const right = parseFactor();
        left = op === '*' ? left * right : right === 0 ? 0 : left / right;
      }
      return left;
    };
    const parseFactor = (): number => {
      const tok = tokens[idx++];
      if (!tok) return 0;
      if (tok === '(') {
        const val = parseExpr();
        if (tokens[idx] === ')') idx += 1;
        return val;
      }
      if (tok === '-') return -parseFactor();
      if (/^\d/.test(tok)) return Number(tok);
      const ref = parseCellRef(tok);
      if (ref) {
        const v = getCell(ref.row, ref.col);
        return typeof v === 'number' ? v : Number(v) || 0;
      }
      return 0;
    };
    const val = parseExpr();
    if (Number.isFinite(val)) return val;
  }

  return null;
}
