// spec/app/index.md, "Story: Navigate and operate the unified workspace"
import { Effect, Layer, ManagedRuntime } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { createRoot, type Root } from "react-dom/client";
import { runModel } from "vibestack/testing";
import { afterEach, expect, it } from "vitest";
import { page } from "vitest/browser";
import type { Machine } from "../gen/app.effect.vibe";
import { ready } from "../gen/app.react.ts";
import * as viewModel from "../gen/app.ts";
import { App } from "../src/App.tsx";
import { followed, view } from "../src/browse.vibe";

const STORY = 'spec/app/index.md, "Story: Navigate and operate the unified workspace"';

const opened: { container: HTMLDivElement; root: Root; runtime: ManagedRuntime.ManagedRuntime<Machine, unknown> }[] = [];

async function closeOpened() {
  for (const { container, root, runtime } of opened.splice(0)) {
    root.unmount();
    container.remove();
    await runtime.dispose();
  }
}

async function mountApp() {
  await closeOpened();
  const runtime = ManagedRuntime.make(Layer.provide(view, KeyValueStore.layerStorage(() => localStorage)));
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  opened.push({ container, root, runtime });
  await ready(runtime);
  root.render(<App runtime={runtime} />);
  return runtime;
}

async function cleanup() {
  await closeOpened();
  localStorage.clear();
}

afterEach(cleanup);

const storedView = (): unknown => JSON.parse(localStorage.getItem("view") ?? "null");
const heading = () => document.querySelector("h1")?.textContent;

// spec/app/index.md, "Story: Navigate and operate the unified workspace"
it("walks surfaces, switches projects and tracks, manages markets and claims, and approves safely while staying disarmed", async () => {
  await mountApp();
  await expect.element(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
  expect(document.querySelector('[data-armed="false"]')?.textContent).toContain("Disarmed");

  await page.getByRole("button", { name: /^GPU Sales/u }).first().click();
  await page.getByRole("button", { name: /^All Tracks/u }).click();

  const marketsBtn = page.getByRole("button", { name: /^Markets/u });
  await expect.element(marketsBtn).toHaveAttribute("data-story", STORY);
  await expect.element(marketsBtn).toHaveAttribute("data-quint", "open");
  await marketsBtn.click();
  await expect.poll(heading).toBe("Markets");
  await expect.poll(() => (storedView() as viewModel.View | null)?.surface).toBe("markets");

  await page.getByRole("button", { name: /^Show Ignored/u }).click();
  await expect.element(page.getByText("Sovereign Public AI")).toBeVisible();
  await page.getByRole("button", { name: "Restore" }).first().click();

  await page.getByRole("button", { name: /^Claims Register/u }).click();
  await expect.element(page.getByRole("dialog", { name: "Claims Register" })).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "Enrich Preview" }).click();
  await expect.element(page.getByRole("dialog", { name: "Enrichment Cost Preview" })).toBeVisible();
  await page.getByRole("button", { name: "Run Waterfall" }).click();

  const contentBtn = page.getByRole("button", { name: /^Content/u });
  await contentBtn.click();
  await expect.poll(heading).toBe("Content");

  await page.getByRole("button", { name: /^Modules/u }).click();
  const toggleContent = page.getByRole("switch", { name: "Toggle Content Studio" });
  await expect.element(toggleContent).toHaveAttribute("data-story", STORY);
  await expect.element(toggleContent).toHaveAttribute("data-quint", "toggleModule");
  await toggleContent.click();
  await expect.poll(heading).toBe("Today");
  await expect.poll(() => (storedView() as viewModel.View | null)?.contentOn).toBe(false);
  await page.getByRole("button", { name: "Close" }).click();

  const approveButtons = page.getByRole("button", { name: "Approve", exact: true });
  const firstApprove = approveButtons.first();
  await expect.element(firstApprove).toHaveAttribute("data-story", STORY);
  await expect.element(firstApprove).toHaveAttribute("data-quint", "approveDraft");
  await firstApprove.click();
  await expect.poll(() => (storedView() as viewModel.View | null)?.approvedDrafts).toBe(1);
  await expect.poll(() => (storedView() as viewModel.View | null)?.pendingApprovals).toBe(0);
  await expect.poll(() => (storedView() as viewModel.View | null)?.armed).toBe(false);

  const projectSelect = page.getByRole("combobox", { name: "Active project" });
  await expect.element(projectSelect).toHaveAttribute("data-story", STORY);
  await expect.element(projectSelect).toHaveAttribute("data-quint", "selectProject");
  await projectSelect.selectOptions("northstar-ai");
  await expect.poll(() => (storedView() as viewModel.View | null)?.project).toBe("northstar-ai");
  await expect.poll(heading).toBe("Today");

  await page.getByRole("button", { name: /^Inbox/u }).click();
  await expect.poll(heading).toBe("Inbox");
  const homeBtn = page.getByRole("button", { name: "AutoGTM" });
  await expect.element(homeBtn).toHaveAttribute("data-story", STORY);
  await expect.element(homeBtn).toHaveAttribute("data-quint", "home");
  await homeBtn.click();
  await expect.poll(heading).toBe("Today");

  await page.getByRole("button", { name: /^autogtm\.xyz/u }).click();
  await expect.element(page.getByRole("dialog", { name: "Sync and Agent Pack" })).toBeVisible();
  await page.getByRole("button", { name: "Agent Pack (9+9)" }).click();
  await expect.element(page.getByText("09-gtm-sync")).toBeVisible();
});

// spec/app/index.md, "Story: Navigate and operate the unified workspace"
it("renders recovery alert on corrupt saved view", async () => {
  localStorage.setItem("view", '{"surface":3}');
  await mountApp();
  await expect.element(page.getByRole("alert")).toBeVisible();
  await expect.element(page.getByRole("heading", { name: "Cannot read the saved view" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Reset saved view" })).toBeVisible();
});

// spec/app/index.md, "Story: Navigate and operate the unified workspace"
it("model-based traversal verifies all five spec transitions and their guard refusals", async () => {
  const report = await runModel(
    viewModel,
    {
      setup: async () => {
        await cleanup();
        const runtime = await mountApp();
        await expect.poll(heading).toBe("Today");
        return { runtime, persisted: false };
      },
      teardown: cleanup,
      events: {
        open: async (event) => {
          const label = event.surface.charAt(0).toUpperCase() + event.surface.slice(1);
          await page.getByRole("button", { name: new RegExp(`^${label}`, "u") }).click();
        },
        home: async () => {
          await page.getByRole("button", { name: "AutoGTM" }).click();
        },
        selectProject: async (event) => {
          await page.getByRole("combobox", { name: "Active project" }).selectOptions(event.project);
        },
        toggleModule: async (event) => {
          await page.getByRole("button", { name: /^Modules/u }).click();
          const labelMap: Record<string, string> = {
            signals: "Toggle Signals",
            content: "Toggle Content Studio",
            claims: "Toggle Claims Guard",
            sync: "Toggle Team Sync",
          };
          await page.getByRole("switch", { name: labelMap[event.moduleName] ?? event.moduleName }).click();
          await page.getByRole("button", { name: "Close" }).click();
        },
        approveDraft: async () => {
          await page.getByRole("button", { name: /^Approve next/u }).click();
        },
      },
      assertRefusal: async (event, state, { runtime }) => {
        const before = [localStorage.getItem("view"), heading()];
        const error = await runtime.runPromise(Effect.flip(followed(event)));
        expect(error).toMatchObject({ _tag: "Rejected", event, state });
        expect([localStorage.getItem("view"), heading()]).toEqual(before);
      },
      assertState: async (state, context, { step }) => {
        const expectedTitle = state.surface.charAt(0).toUpperCase() + state.surface.slice(1);
        await expect.poll(heading).toBe(expectedTitle);
        if (step?.allowed) context.persisted = true;
        if (context.persisted) await expect.poll(storedView).toEqual(state);
      },
    },
    {
      events: [
        { type: "open", surface: "markets" },
        { type: "home" },
        { type: "selectProject", project: "northstar-ai" },
        { type: "toggleModule", moduleName: "signals" },
        { type: "approveDraft" },
      ],
      strategy: "transitions",
      predicates: {
        nonHome: viewModel.sometimesNonHomeSurface,
        draftApproved: viewModel.sometimesDraftApproved,
      },
      assertCoverage: true,
    },
  );

  expect(report.paths).toBeGreaterThan(0);
  expect(report.coverage.transitions.uncovered).toEqual([]);
});
