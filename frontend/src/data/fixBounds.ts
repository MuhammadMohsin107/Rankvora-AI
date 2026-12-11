/**
 * ─── The range an SEO title FIELD must fall in, given the store's theme ──────────────────────
 *
 * The title-tags check scores the RENDERED title — what the merchant writes in Shopify plus the
 * suffix their theme appends (usually " | Store name") — against 30-60 characters. So the field's
 * own range is that range less the suffix: a 30-character suffix leaves 10-30 for the field, with a
 * floor of 10 so a fix still names the page. This is the browser's copy of titleFieldRule in
 * backend/src/lib/ai/fix-policy.ts, which the server judges every value by; it is only here so an
 * editor can show the range and not offer Apply for a value the server is certain to refuse.
 */

export const TITLE_FIELD_FLOOR = 10;

export function titleFieldBounds(minLength: number, maxLength: number, suffixLength: number): { minLength: number; maxLength: number } {
  if (suffixLength <= 0) return { minLength, maxLength };
  const fieldMax = maxLength - suffixLength;
  // The theme's own text fills the whole title: no field value can fix that, and the server keeps
  // the plain range too.
  if (fieldMax < 1) return { minLength, maxLength };
  // The floor never takes more than half the room left, so the range never closes to one length.
  return { minLength: Math.max(1, minLength - suffixLength, Math.min(TITLE_FIELD_FLOOR, Math.floor(fieldMax / 2))), maxLength: fieldMax };
}

export interface LengthBounds {
  minLength: number;
  maxLength: number;
}

/** The server's own bounds (FIELD_RULES in fix-policy.ts), for until it has sent them. */
export const FIELD_LENGTHS: Record<string, LengthBounds> = {
  'title-tags': { minLength: 30, maxLength: 60 },
  'meta-descriptions': { minLength: 70, maxLength: 160 },
  'image-alt-text': { minLength: 1, maxLength: 512 },
};

/** Wording that stands for text still to be written; the server refuses it. */
const PLACEHOLDER = /\b(lorem ipsum|tbd|insert your|your (product|brand|store) (name|here))\b|\bx{3,8}\b|\[[^\]]{2,}\]|\{\{[^}]*\}\}/i;

/**
 * Why the server would refuse this value, or null. The browser's copy of validateProposedValue in
 * backend/src/lib/ai/fix-policy.ts, with lengths counted the way it counts them, so a value that is
 * certain to be refused is not offered for saving. The server judges every value again.
 */
export function valueProblem(value: string, current: string, bounds: LengthBounds | undefined): string | null {
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (!normalized) return 'Recommendation is empty';
  if (/[\r\n]/.test(value.trim())) return 'Keep it to a single line';
  if (/<[^>]+>|&[a-z]+;|&#\d+;/i.test(normalized)) return 'Use plain text, without HTML';
  if (bounds && (normalized.length < bounds.minLength || normalized.length > bounds.maxLength)) {
    return `Use ${bounds.minLength}-${bounds.maxLength} characters`;
  }
  if (PLACEHOLDER.test(normalized)) return 'Replace the placeholder wording';
  if (normalized === current.replace(/\s+/g, ' ').trim()) return 'Same as the current value';
  return null;
}
