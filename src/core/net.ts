// Network helper: use the Tauri HTTP plugin inside the app (no CORS, scoped by capabilities), plain fetch in a browser/test.
export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export async function httpFetch(url: string, init?: RequestInit): Promise<Response> {
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    const { fetch: tauriFetch } = await import("@tauri-apps/plugin-http");
    return tauriFetch(url, init);
  }
  return globalThis.fetch(url, init);
}
