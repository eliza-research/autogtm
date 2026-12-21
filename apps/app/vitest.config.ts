import { project } from "vibestack/testing/vitest";
import { consolePlugin } from "./server/console-plugin.ts";
import { workspace } from "./workspace.ts";

export default project({
  root: import.meta.dirname,
  plugins: [
    consolePlugin(),
    workspace,
    {
      name: "autogtm-browser-dependencies",
      config: () => ({
        optimizeDeps: {
          include: [
            "react",
            "react/jsx-runtime",
            "react/jsx-dev-runtime",
            "react-dom",
            "react-dom/client",
            "effect",
            "effect/persistence/KeyValueStore",
          ],
        },
      }),
    },
  ],
});
