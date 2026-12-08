// Saving a file the user picks. In the Mac app: native Save dialog + Rust write (a download link does nothing in WKWebView).
const inApp = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
export async function saveTextFile(defaultName: string, content: string): Promise<string | null> {
  if (inApp()) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const path = await save({ defaultPath: defaultName });
    if (!path) return null;
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("write_text", { path, content, backup: true });
    return path;
  }
  // browser preview only
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([content])); a["download"] = defaultName; a.click();
  return defaultName;
}
