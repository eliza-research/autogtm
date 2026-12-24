import { createHash } from "node:crypto";
import path from "node:path";
import * as D1 from "@alchemy.run/cloudflare/D1";
import { providers as cloudflare } from "@alchemy.run/cloudflare/Providers";
import * as Workers from "@alchemy.run/cloudflare/Workers";
import * as Test from "@alchemy.run/test/Vitest";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import { chromium } from "playwright";
import { expect } from "vitest";
import { hashAssetDirectory, resolveStage, verifyDeploymentEndpoints } from "vibestack/alchemy";

const distDir = path.resolve(import.meta.dirname, "../dist");
const stage = resolveStage({ mode: "test", cwd: path.resolve(import.meta.dirname, "..") }).stage;
const workerDir = path.resolve(import.meta.dirname, "../worker");
const providers = cloudflare();

const AppStack = Alchemy.Stack(
  "TemplateAppWorkerdTest",
  {
    providers,
    state: Alchemy.localState(),
  },
  Effect.gen(function* () {
    const assets = hashAssetDirectory(distDir);
    const database = yield* D1.Database("Sync", { migrations: path.join(workerDir, "migrations") });
    const worker = yield* Workers.Worker("App", {
      main: path.join(workerDir, "sync.ts"),
      env: { DB: database },
      assets: {
        directory: assets.directory,
        hash: assets.hash,
        notFoundHandling: "single-page-application",
        runWorkerFirst: ["/api/*"],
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

// spec/app/index.md, "Story: Browse the workspace"
test("serves the built app and its SPA fallback inside local workerd", Effect.gen(function* () {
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
        { path: "/deep-link/product", expectedStatus: 200, expectedHeaders: headers, bodyIncludes: ['id="root"'] },
      ],
      { assetHash: outputs.assetHash },
    ),
  );
  expect(receipt.ok).toBe(true);
  expect(receipt.probes).toHaveLength(2);
}));

// spec/app/index.md, "Story: Browse the workspace"
test("opens a product from the overview, keeps it across a reload and returns home", Effect.gen(function* () {
  const url = (yield* stack)?.url;
  if (!url) throw new Error("Missing local workerd URL");
  yield* Effect.promise(async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(url);
      await page.getByRole("main", { name: "Workspace overview" }).waitFor();
      const queue = page.getByRole("main", { name: "Workspace overview" }).locator(".queue");
      expect(await queue.locator(":scope > li > b").allTextContents()).toEqual(["Field Notes", "Summit Compute", "Fieldwork Seed", "Paper Trail", "Civic Lab"]);
      await queue.getByRole("link", { name: "Field Notes" }).click();
      await page.getByRole("heading", { level: 1, name: "Field Notes" }).waitFor();
      expect(await page.locator("dt", { hasText: /^Reached$/u }).locator("+ dd").textContent()).toBe("1,248");
      await page.getByRole("status").filter({ hasText: "Field Notes" }).waitFor({ state: "attached" });
      expect(await page.evaluate(() => [document.activeElement?.textContent, document.title])).toEqual(["Field Notes", "Field Notes · AutoGTM"]);
      expect(await page.evaluate(() => localStorage.getItem("view"))).toBe(JSON.stringify({ open: "field-notes" }));
      await page.reload();
      await page.getByRole("heading", { level: 1, name: "Field Notes" }).waitFor();
      await page.getByRole("banner").getByRole("link", { name: "AutoGTM", exact: true }).click();
      await page.getByRole("main", { name: "Workspace overview" }).waitFor();
      await page.getByRole("status").filter({ hasText: "3 of 5 products need you" }).waitFor({ state: "attached" });
      expect(await page.evaluate(() => localStorage.getItem("view"))).toBe(JSON.stringify({ open: "" }));
    } finally {
      await browser.close();
    }
  });
}));

// spec/app/sync.md, "Story: Keep shared projects on a server"
test("keeps a shared copy in D1 for the holder of its key, across versions, a new key and deletion", Effect.gen(function* () {
  const origin = (yield* stack)?.url;
  if (!origin) throw new Error("Missing local workerd URL");
  yield* Effect.promise(async () => {
    const hash = (value: string) => createHash("sha256").update(value).digest("hex");
    const [id, key, nextKey, owner] = ["1".repeat(32), "a".repeat(64), "b".repeat(64), "c".repeat(64)];
    const url = new URL("/api/sync/" + id, origin);
    const call = (method: string, token: string, headers: Record<string, string> = {}, body?: Uint8Array<ArrayBuffer>) =>
      fetch(url, { method, headers: { authorization: "Bearer " + token, ...headers }, ...(body ? { body } : {}) });
    const tagOf = (response: Response) => response.headers.get("etag") ?? "";
    const large = new Uint8Array(2_500_000).map((_, index) => index % 251);

    // spec/app/sync.md, "A copy is opened only with proof of its key"
    expect((await call("GET", key)).status).toBe(404);
    const first = await call("PUT", key, { "if-none-match": "*", "autogtm-owner": hash(owner) }, large);
    expect([first.status, first.headers.get("autogtm-sync")]).toEqual([201, "1"]);
    expect((await call("GET", nextKey)).status).toBe(404);
    const opened = await call("GET", key);
    expect(tagOf(opened)).toBe(tagOf(first));
    expect(hash(Buffer.from(await opened.arrayBuffer()).toString("latin1"))).toBe(hash(Buffer.from(large).toString("latin1")));

    // spec/app/sync.md, "An upload replaces only the copy it was made from"
    const small = new Uint8Array([1, 2, 3]);
    expect((await call("PUT", key, { "if-none-match": "*", "autogtm-owner": hash(owner) }, small)).status).toBe(412);
    const second = await call("PUT", key, { "if-match": tagOf(first) }, small);
    expect(second.status).toBe(200);
    expect((await call("PUT", key, { "if-match": tagOf(first) }, large)).status).toBe(412);
    expect(new Uint8Array(await (await call("GET", key)).arrayBuffer())).toEqual(small);

    // spec/app/sync.md, "Only the owner code deletes a copy or replaces its key"
    const replacing = { "if-match": tagOf(second), "autogtm-access": hash(nextKey) };
    expect((await call("PUT", key, { ...replacing, "autogtm-owner": key }, small)).status).toBe(404);
    expect((await call("PUT", key, { ...replacing, "autogtm-owner": owner }, small)).status).toBe(200);
    expect((await call("GET", key)).status).toBe(404);
    expect((await call("GET", nextKey)).status).toBe(200);
    expect((await call("DELETE", nextKey)).status).toBe(404);
    expect((await call("DELETE", owner)).status).toBe(200);
    expect((await call("GET", nextKey)).status).toBe(404);
  });
}));
