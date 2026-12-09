// Encrypted vault blob lives in IndexedDB (no 5 MB localStorage cap). Migrates the old localStorage copy once.
import type { Sealed } from "./vault";
export const LEGACY_KEY = "cp.vault";
export function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((res, rej) => {
    const r = indexedDB.open("chartpilot", 2);
    r.onupgradeneeded = () => { const db = r.result; if (!db.objectStoreNames.contains("keys")) db.createObjectStore("keys"); if (!db.objectStoreNames.contains("data")) db.createObjectStore("data"); };
    r.onsuccess = () => res(r.result); r.onerror = () => { dbPromise = null; rej(r.error); };
  });
  return dbPromise;
}
let dbPromise: Promise<IDBDatabase> | null = null;
const tx = <T>(db: IDBDatabase, mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> => new Promise((res, rej) => {
  const t = db.transaction("data", mode), q = f(t.objectStore("data")); let out: T;
  if (q) q.onsuccess = () => { out = q.result; };
  t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error ?? new Error("Save aborted (disk full?)"));
});
export async function loadSealed(): Promise<Sealed | null> {
  const db = await openDb();
  const found = await tx<Sealed | undefined>(db, "readonly", (s) => s.get("vault"));
  if (found) return found;
  const legacy = localStorage.getItem(LEGACY_KEY);
  if (!legacy) return null;
  let sealed: Sealed;
  try { sealed = JSON.parse(legacy) as Sealed; } catch { localStorage.removeItem(LEGACY_KEY); return null; }
  await saveSealed(sealed);
  const back = await tx<Sealed | undefined>(db, "readonly", (s) => s.get("vault"));
  if (back && back.ct === sealed.ct) localStorage.removeItem(LEGACY_KEY); // only after a verified copy exists
  return sealed;
}
export async function saveSealed(s: Sealed): Promise<void> {
  const db = await openDb();
  await tx(db, "readwrite", (st) => { st.put(s, "vault"); });
}
