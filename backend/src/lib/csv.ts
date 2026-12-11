/**
 * ─── CSV for files a merchant opens in a spreadsheet ─────────────────
 * Quoted as RFC 4180 asks, and a text value that a spreadsheet would run as a formula (it starts with
 * =, +, -, @, a tab or a return) is written with a leading apostrophe so it stays text. Product titles
 * and URLs come from outside, so neither can be trusted to be harmless. Numbers are written as they are.
 */
export function csvCell(value: string | number | boolean | Date | null | undefined): string {
  let text = value instanceof Date ? value.toISOString() : String(value ?? '');
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** A whole file: one header line and one line per row, ending in CRLF as the format expects. */
export function csvFile(header: string[], rows: Array<Array<string | number | boolean | Date | null | undefined>>): string {
  return [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
}
