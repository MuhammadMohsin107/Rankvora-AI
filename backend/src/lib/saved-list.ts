import { MAX_DOCUMENT_BYTES, readDocument, updateDocument } from '../services/store-document.service.js';

type Saved<T> = { items?: T[] };

const itemsOf = <T>(saved: Saved<T> | null): T[] => (Array.isArray(saved?.items) ? saved.items : []);

/**
 * A newest-first history kept in one store document. It is trimmed by count AND by size, so a few very
 * long entries drop the oldest ones instead of making the next save fail.
 */
export async function readList<T>(storeId: number, key: string): Promise<T[]> {
  return itemsOf(await readDocument<Saved<T>>(storeId, key));
}

/**
 * Puts the entry at the front. It goes in through updateDocument, so two runs that finish at the same
 * moment (two tabs, a scheduled run and a manual one) both stay: each entry is put in front of the list
 * as it is stored when the write is made, not in front of the list as it was when the run started. The
 * slow work that produced the entry is therefore not inside the window either.
 */
export async function prependToList<T>(storeId: number, key: string, entry: T, keep: number): Promise<T[]> {
  return updateDocument<Saved<T>, T[]>(storeId, key, (saved) => {
    const items = [entry, ...itemsOf(saved)].slice(0, keep);
    while (items.length > 1 && Buffer.byteLength(JSON.stringify({ items }), 'utf8') > MAX_DOCUMENT_BYTES) items.pop();
    return { write: { items }, result: items };
  });
}
