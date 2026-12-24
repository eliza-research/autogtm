import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import vibelang from "vibelang-vite";
import { vibestackVite } from "vibestack/vite";
import { defineConfig, type Plugin } from "vite";
import { workspace } from "./workspace.ts";

const CONSOLE_MODE_ID = "virtual:console-mode";
const RESOLVED_CONSOLE_MODE_ID = "\0" + CONSOLE_MODE_ID;

const consoleModeFallback: Plugin = {
  name: "autogtm-console-mode-fallback",
  resolveId(source) {
    return source === CONSOLE_MODE_ID ? RESOLVED_CONSOLE_MODE_ID : undefined;
  },
  load(source) {
    if (source !== RESOLVED_CONSOLE_MODE_ID) return undefined;
    return `import { App } from "/src/App.tsx";
import { restore } from "/src/page.ts";
export const consoleEnabled = false;
export const loadDemo = async () => ({ App, restore });`;
  },
};

export default defineConfig({
  plugins: [consoleModeFallback, workspace, vibelang(), react(), tailwindcss(), ...vibestackVite({ mobile: { warmup: ["./src/main.tsx"] } })],
});
