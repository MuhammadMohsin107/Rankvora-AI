import { MAX_DOCUMENT_BYTES, readDocument, writeDocument } from '../services/store-document.service.js';

/**
 * A newest-first history kept in one store document. It is trimmed by count AND by size, so a few very
 * long entries drop the oldest ones instead of making the next save fail.
 */
export async function readList<T>(storeId: number, key: string): Promise<T[]> {
  const saved = await readDocument<{ items?: T[] }>(storeId, key);
  return Array.isArray(saved?.items) ? saved.items : [];
}

export async function prependToList<T>(storeId: number, key: string, entry: T, keep: number): Promise<T[]> {
  // Read here, just before writing, so the slow work that produced the entry is not inside the window.
  const items = [entry, ...(await readList<T>(storeId, key))].slice(0, keep);
  while (items.length > 1 && Buffer.byteLength(JSON.stringify({ items }), 'utf8') > MAX_DOCUMENT_BYTES) items.pop();
  await writeDocument(storeId, key, { items });
  return items;
}
