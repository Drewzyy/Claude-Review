import { openDb } from "./store";
// Passphrase-encrypted local storage. AES-256-GCM, key from PBKDF2-SHA256 (600k iterations).
// The key lives only in memory while unlocked; nothing readable is written to disk.
export interface Sealed { v: 1; salt: string; iv: string; ct: string }
const b64 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const ITER = 600_000;

export async function deriveKey(pass: string, salt: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt: salt as BufferSource, iterations: ITER, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
export const newSalt = () => crypto.getRandomValues(new Uint8Array(16));

export async function seal(key: CryptoKey, salt: Uint8Array, data: unknown): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(data))));
  return { v: 1, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
}
/** Throws on wrong passphrase or tampered data (GCM auth). */
export async function open<T>(key: CryptoKey, s: Sealed): Promise<T> {
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(s.iv) as BufferSource }, key, unb64(s.ct) as BufferSource);
  return JSON.parse(new TextDecoder().decode(pt));
}
export const saltOf = (s: Sealed) => unb64(s.salt);

/** Device key: random AES key created once, stored non-extractable in IndexedDB. No passphrase.
 * The in-flight promise is memoized so two concurrent callers (React StrictMode double-effect) cannot
 * each generate a different key and leave the vault sealed under a key that gets overwritten. */
let keyPromise: Promise<CryptoKey> | null = null;
export function deviceKey(): Promise<CryptoKey> { return (keyPromise ??= makeDeviceKey()); }
async function makeDeviceKey(): Promise<CryptoKey> {
  const db = await openDb();
  const get = () => new Promise<CryptoKey | undefined>((res, rej) => { const q = db.transaction("keys").objectStore("keys").get("main"); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  try {
    const found = await get();
    if (found) return found;
    // Generate outside any transaction (await would auto-close it), then put-if-absent and re-read the winner.
    const fresh = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    await new Promise<void>((res, rej) => {
      const t = db.transaction("keys", "readwrite"), store = t.objectStore("keys");
      const q = store.get("main"); q.onsuccess = () => { if (!q.result) store.put(fresh, "main"); };
      t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
    });
    return (await get()) ?? fresh;
  } catch (e) { keyPromise = null; throw e; }
}
