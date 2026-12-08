import { invoke } from "@tauri-apps/api/core";

export interface BridgeInfo { port: number; token: string; running: boolean }

const inTauri = (): boolean => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export async function bridgeInfo(): Promise<BridgeInfo> {
  if (!inTauri()) return { port: 0, token: "", running: false };
  return invoke<BridgeInfo>("bridge_info");
}

export async function bridgeTake(): Promise<any[]> {
  if (!inTauri()) return [];
  const raw = await invoke<string[]>("bridge_take");
  const out: any[] = [];
  for (const s of raw) {
    try { out.push(JSON.parse(s)); } catch { /* skip bad */ }
  }
  return out;
}

export async function bridgeSetPlan(plan: object): Promise<void> {
  if (!inTauri()) return;
  await invoke("bridge_set_plan", { plan: JSON.stringify(plan) });
}

export async function bridgeClearPlan(): Promise<void> {
  if (!inTauri()) return;
  await invoke("bridge_clear_plan");
}
