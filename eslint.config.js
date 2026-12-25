import js from "@eslint/js";
import react from "@eslint-react/eslint-plugin";
import tailwind from "eslint-plugin-better-tailwindcss";
import boundaries from "eslint-plugin-boundaries";
import reactHooks from "eslint-plugin-react-hooks";
import refresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";
import vibelang from "vibelang/eslint";
import { vibestackConfig } from "vibestack/eslint";

const config = vibestackConfig({
  root: import.meta.dirname,
  design: "packages/design-system",
  plugins: { js, tseslint, vibelang, react, reactHooks, refresh, boundaries, tailwind },
});

const project = config.find(entry => entry.settings?.["boundaries/elements"]);
const [severity, dependencies] = project.rules["boundaries/dependencies"];

export default [
  ...config,
  {
    files: ["apps/**/*.{ts,tsx,vibe}", "packages/**/*.{ts,tsx,vibe}"],
    rules: {
      "boundaries/dependencies": [severity, {
        ...dependencies,
        policies: [
          ...dependencies.policies,
          {
            from: { element: { type: "package", captured: { name: "app" } } },
            allow: [
              { to: { element: { type: "package", captured: { name: "engine" } } } },
              { to: { element: { type: "package", captured: { name: "design-system" } } } },
            ],
          },
          {
            from: { element: { type: "package", captured: { name: "cli" } } },
            allow: [
              { to: { element: { type: "package", captured: { name: "engine" } } } },
            ],
          },
          {
            from: { element: { type: "package", captured: { name: "sync-worker" } } },
            allow: [
              { to: { element: { type: "package", captured: { name: "engine" } } } },
            ],
          },
        ],
      }],
    },
  },
];
