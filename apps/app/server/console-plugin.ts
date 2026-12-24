import type { Plugin } from "vite";
import { createConsoleBridge, resolveConsoleDbPath } from "./console-bridge.ts";

const VIRTUAL_ID = "virtual:console-mode";
const RESOLVED_ID = "\0" + VIRTUAL_ID;

function envConsoleEnabled(): boolean {
  return process.env.AUTOGTM_CONSOLE === "1" || Boolean(process.env.AUTOGTM_DB?.trim());
}

export function consolePlugin(): Plugin {
  let active = false;
  return {
    name: "autogtm-operator-console",
    enforce: "pre",
    configResolved(config) {
      active = config.command === "serve" && envConsoleEnabled();
    },
    resolveId(source) {
      return source === VIRTUAL_ID ? RESOLVED_ID : undefined;
    },
    load(source) {
      if (source !== RESOLVED_ID) return undefined;
      return `export const consoleEnabled = ${active ? "true" : "false"};
export async function loadDemo() {
  const [{ App }, { restore }] = await Promise.all([import("/src/App.tsx"), import("/src/page.ts")]);
  return { App, restore };
}`;
    },
    configureServer(server) {
      if (!active) return;
      const dbPath = resolveConsoleDbPath(process.env.AUTOGTM_DB);
      const mediaDir = process.env.AUTOGTM_MEDIA_DIR?.trim() || undefined;
      const bridge = createConsoleBridge({ dbPath, mediaDir });
      server.httpServer?.once("listening", () => {
        void bridge.getConnections().catch(() => undefined);
      });
      server.httpServer?.once("close", () => bridge.close());
      server.middlewares.use((req, res, next) => {
        void bridge
          .handleRequest(req, res)
          .then((handled) => {
            if (!handled && !res.writableEnded) next();
          })
          .catch((error: unknown) => {
            if (!res.writableEnded) next(error);
          });
      });
    },
  };
}
