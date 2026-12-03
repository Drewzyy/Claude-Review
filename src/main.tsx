import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { Overlay, Control } from "./Auto";
import "./styles.css";
const label = (window as any).__TAURI_INTERNALS__?.metadata?.currentWindow?.label ?? "main";
const Root = label === "overlay" ? Overlay : label === "control" ? Control : App;
createRoot(document.getElementById("root")!).render(<React.StrictMode><Root /></React.StrictMode>);
