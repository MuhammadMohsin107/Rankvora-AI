/**
 * A CSV file made in the browser from rows the app already holds. Quoted as RFC 4180 describes, with a
 * byte-order mark so Excel reads it as UTF-8. A text value that a spreadsheet would run as a formula
 * (one beginning = + - @, a tab or a return) gets an apostrophe in front, so a product title can never
 * execute on the merchant's computer.
 */
export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function csvFile(header: readonly string[], rows: ReadonlyArray<ReadonlyArray<unknown>>): Blob {
  const text = [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
  return new Blob([`${String.fromCharCode(0xfeff)}${text}\r\n`], { type: 'text/csv;charset=utf-8' });
}
