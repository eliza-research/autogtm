import { project } from "vibestack/testing/vitest";

export default project({
  root: import.meta.dirname,
  plugins: [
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
