import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import conf from "./src-tauri/tauri.conf.json";
export default defineConfig({ plugins: [react()], clearScreen: false, server: { port: 1420, strictPort: true }, define: { __APP_VERSION__: JSON.stringify(conf.version) } });
