import path from "node:path";
import type { Providers } from "@alchemy.run/cloudflare/Providers";
import * as Workers from "@alchemy.run/cloudflare/Workers";
import * as Test from "@alchemy.run/test/Vitest";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import { chromium } from "playwright";
import { expect } from "vitest";
import { hashAssetDirectory, resolveStage, verifyDeploymentEndpoints, workerOnlyProviders } from "vibestack/alchemy";

const distDir = path.resolve(import.meta.dirname, "../dist");
const stage = resolveStage({ mode: "test", cwd: path.resolve(import.meta.dirname, "..") }).stage;
const providers = await workerOnlyProviders<Providers>({ from: import.meta.url });

const AppStack = Alchemy.Stack(
  "TemplateAppWorkerdTest",
  {
    providers,
    state: Alchemy.localState(),
  },
  Effect.gen(function* () {
    const assets = hashAssetDirectory(distDir);
    const worker = yield* Workers.Worker("App", {
      assets: {
        directory: assets.directory,
        hash: assets.hash,
        notFoundHandling: "single-page-application",
      },
      workersDev: true,
    });
    return { url: worker.url, assetHash: assets.hash };
  }),
);

const { test, beforeAll, afterAll, deploy, destroy } = Test.make({
  providers,
  dev: true,
  sidecar: false,
  stage,
});

const stack = beforeAll(deploy(AppStack));
afterAll(destroy(AppStack));

// spec/app/index.md, "Story: Navigate and operate the unified workspace"
test("serves the built v2 app and its SPA fallback inside local workerd", Effect.gen(function* () {
  const outputs = yield* stack;
  expect(outputs?.url).toMatch(/^http:\/\/(?:localhost|127\.0\.0\.1):/);
  const url = outputs?.url;
  if (!url) throw new Error("Missing local workerd URL");
  const headers = { "x-content-type-options": "nosniff", "x-frame-options": "DENY", "cache-control": "must-revalidate" };
  const receipt = yield* Effect.promise(() =>
    verifyDeploymentEndpoints(
      url,
      [
        { path: "/", expectedStatus: 200, expectedHeaders: headers, bodyIncludes: ['id="root"'] },
        { path: "/deep-link/markets", expectedStatus: 200, expectedHeaders: headers, bodyIncludes: ['id="root"'] },
      ],
      { assetHash: outputs.assetHash },
    ),
  );
  expect(receipt.ok).toBe(true);
  expect(receipt.probes).toHaveLength(2);
}));

// spec/app/index.md, "Story: Navigate and operate the unified workspace"
test("navigates surfaces, persists state across reload, approves safely, and returns home", Effect.gen(function* () {
  const url = (yield* stack)?.url;
  if (!url) throw new Error("Missing local workerd URL");
  yield* Effect.promise(async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(url);
      await page.getByRole("heading", { level: 1, name: "Today" }).waitFor();
      await page.getByRole("button", { name: /^Markets/u }).click();
      await page.getByRole("heading", { level: 1, name: "Markets" }).waitFor();
      await page.reload();
      await page.getByRole("heading", { level: 1, name: "Markets" }).waitFor();
      await page.getByRole("button", { name: "AutoGTM", exact: true }).click();
      await page.getByRole("heading", { level: 1, name: "Today" }).waitFor();
      await page.getByRole("button", { name: "Approve", exact: true }).first().click();
      expect(await page.evaluate(() => JSON.parse(localStorage.getItem("view") ?? "{}") as { approvedDrafts?: number; armed?: boolean })).toMatchObject({
        approvedDrafts: 1,
        armed: false,
      });
    } finally {
      await browser.close();
    }
  });
}));
