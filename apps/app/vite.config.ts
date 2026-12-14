import { createReadStream } from "node:fs";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import vibelang from "vibelang-vite";
import { vibestackVite } from "vibestack/vite";
import { defineConfig, type Plugin } from "vite";

const walkthrough: Plugin = {
  name: "autogtm-walkthrough",
  apply: "serve",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const path = req.url?.split("?")[0];
      if (path !== "/engine.html" && path !== "/.cache/autogtm-engine.html") return next();
      if (req.method !== "GET" && req.method !== "HEAD") return next();
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache");
      if (req.method === "HEAD") return res.end();
      createReadStream(new URL("../../docs/autogtm-engine.html", import.meta.url))
        .on("error", next)
        .pipe(res);
    });
  },
};

export default defineConfig({ plugins: [walkthrough, vibelang(), react(), tailwindcss(), ...vibestackVite()] });
