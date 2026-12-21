import { Layer, ManagedRuntime } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { page } from "vitest/browser";
import { runModel } from "vibestack/testing";
import * as viewModel from "../gen/app.ts";
import type { Machine } from "../gen/app.effect.vibe";
import { ready } from "../gen/app.react.ts";
import { App } from "../src/App.tsx";
import { view } from "../src/browse.vibe";
import { restore } from "../src/page.ts";

const opened: { container: HTMLDivElement; root: Root; runtime: ManagedRuntime.ManagedRuntime<Machine, unknown> }[] = [];

async function closeOpened() {
  for (const { container, root, runtime } of opened.splice(0)) {
    root.unmount();
    container.remove();
    await runtime.dispose();
  }
}

async function open() {
  await closeOpened();
  const runtime = ManagedRuntime.make(Layer.provide(view, KeyValueStore.layerStorage(() => localStorage)));
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  opened.push({ container, root, runtime });
  await restore(runtime);
  await ready(runtime);
  root.render(<App runtime={runtime} />);
}

async function cleanup() {
  await closeOpened();
  localStorage.clear();
}

afterEach(cleanup);

const storedView = (): unknown => JSON.parse(localStorage.getItem("view") ?? "null");
const shown = (selector: string) => () => document.querySelector(selector) !== null;
const heading = () => document.querySelector("h1")?.textContent;
const announced = () => page.getByRole("status").element().textContent;
const focused = () => document.activeElement?.tagName === "H1" ? document.activeElement.textContent : document.activeElement?.tagName;

const figure = (name: string) => [...document.querySelectorAll("main dt")].find((term) => term.textContent === name)?.nextElementSibling?.textContent;

async function follow(name: string, href: string) {
  const link = page.getByRole("link", { name, exact: true });
  await expect.element(link).toHaveAttribute("data-story", 'spec/app/index.md, "Story: Browse the workspace"');
  await expect.element(link).toHaveAttribute("data-quint", href === "index.html" ? "home" : "open");
  await expect.element(link).toHaveAttribute("href", href);
  await link.click();
}

// spec/app/index.md, "Story: Browse the workspace"
it("Open a product from the overview, reload, then return home", async () => {
  await open();
  await expect.element(page.getByRole("note", { name: "Built-in demo fixture notice" })).toBeVisible();
  expect(document.querySelector('[data-demo-fixture-banner="true"]')?.textContent).toContain("DEMO FIXTURE DATA");
  await expect.element(page.getByRole("main", { name: "Workspace overview" })).toBeVisible();
  expect(document.querySelector('[data-quint="open"]')?.getAttribute("data-story")).toBe('spec/app/index.md, "Story: Browse the workspace"');
  expect(storedView()).toBeNull();
  expect([...document.querySelectorAll(".queue > li > b")].map((row) => row.textContent))
    .toEqual(["field-notes", "summit-compute", "fieldwork-seed", "paper-trail", "civic-lab"]);

  await follow("field-notes", "field-notes.html");
  await expect.poll(storedView).toEqual({ open: "field-notes" });
  await expect.poll(heading).toBe("Field Notes");
  expect([figure("Recipients"), figure("Responders"), figure("Positive"), figure("Revenue")]).toEqual(["1,248", "234", "86", "$14,600.00"]);
  // spec/app/index.md, "Every step announces the page it shows, once"
  await expect.poll(announced).toBe("Field Notes");
  await expect.poll(focused).toBe("Field Notes");
  expect(document.title).toBe("Field Notes · AutoGTM");

  await open();
  await expect.poll(heading).toBe("Field Notes");
  await follow("AutoGTM", "index.html");
  await expect.poll(storedView).toEqual({ open: "" });
  await expect.poll(announced).toBe("Workspace overview");
  await expect.poll(focused).toBe("Workspace overview");
  expect(document.title).toBe("Workspace overview · AutoGTM");
  const status = page.getByRole("status");
  await expect.element(status).toHaveAttribute("data-quint", "home");
});

// spec/app/index.md, "The app shows the overview or one of a product's pages"
it("Move between a product's pages from its tabs, then open another product's only page", async () => {
  await open();
  await follow("field-notes", "field-notes.html");
  await expect.poll(heading).toBe("Field Notes");
  const tabs = page.getByRole("navigation", { name: "Product pages" });
  await expect.element(tabs.getByRole("link", { name: "Dashboard", exact: true })).toHaveAttribute("aria-current", "page");
  expect([...document.querySelectorAll('nav[aria-label="Product pages"] a')].map((link) =>
    [link.textContent, link.getAttribute("href"), link.getAttribute("data-story"), link.getAttribute("data-quint")])).toEqual(
    [["Dashboard", "field-notes.html"], ["Growth", "field-notes-growth.html"], ["Research", "field-notes-research.html"],
      ["Buyers", "field-notes-buyers.html"], ["Drafts", "field-notes-drafts.html"]]
      .map(([name, href]) => [name, href, 'spec/app/index.md, "Story: Browse the workspace"', "open"]));
  for (const [name, title, story, quint] of [
    ["Growth", "Growth checkpoints", "Measure acquisition", "growthComparison"], ["Research", "Research", "Research markets", "marketGapStep"],
    ["Buyers", "Buyers", "Qualify contacts", "buyerQueueProgress"], ["Drafts", "Drafts", "Prepare campaign drafts", "campaignRoom"],
  ] as const) {
    await follow(name, `field-notes-${name.toLowerCase()}.html`);
    await expect.poll(storedView).toEqual({ open: "field-notes-" + name.toLowerCase() });
    await expect.poll(heading).toBe(title);
    await expect.poll(announced).toBe(title);
    await expect.element(page.getByRole("main", { name: title })).toHaveAttribute("data-story", `spec/engine/index.md, "Story: ${story}"`);
    await expect.element(page.getByRole("main", { name: title })).toHaveAttribute("data-quint", quint);
    await expect.element(tabs.getByRole("link", { name, exact: true })).toHaveAttribute("aria-current", "page");
  }
  await follow("Dashboard", "field-notes.html");
  await expect.poll(storedView).toEqual({ open: "field-notes" });
  await follow("AutoGTM", "index.html");
  await expect.poll(storedView).toEqual({ open: "" });
  await follow("paper-trail", "paper-trail.html");
  await expect.poll(storedView).toEqual({ open: "paper-trail" });
  await expect.poll(heading).toBe("Roles");
  await expect.poll(announced).toBe("Roles");
  await expect.poll(focused).toBe("Roles");
  await open();
  await expect.poll(heading).toBe("Roles");
  await expect.element(page.getByRole("main", { name: "Roles" })).toHaveAttribute("data-story", 'spec/engine/index.md, "Story: Find openings"');
  await expect.element(page.getByRole("main", { name: "Roles" })).toHaveAttribute("data-quint", "watchChange");
  expect(document.querySelector('nav[aria-label="Product pages"]')).toBeNull();
  await follow("AutoGTM", "index.html");
  await expect.poll(storedView).toEqual({ open: "" });
  await expect.poll(heading).toBe("Workspace overview");
});

// spec/app/index.md, "The app shows the overview or one of a product's pages"
it("A product the workspace no longer has returns to the overview", async () => {
  localStorage.setItem("view", JSON.stringify({ open: "gone" }));
  await open();
  await expect.poll(storedView).toEqual({ open: "" });
  await expect.element(page.getByRole("main", { name: "Workspace overview" })).toBeVisible();
  expect(document.title).toBe("Workspace overview · AutoGTM");
});

// spec/app/index.md, "The app shows the overview or one of a product's pages"
it("Prototype keys return to overview and corrupt storage renders the recovery alert", async () => {
  localStorage.setItem("view", JSON.stringify({ open: "toString" }));
  await open();
  await expect.poll(storedView).toEqual({ open: "" });
  await expect.element(page.getByRole("main", { name: "Workspace overview" })).toBeVisible();

  localStorage.setItem("view", '{"open":3}');
  await open();
  await expect.element(page.getByRole("alert")).toHaveTextContent("Cannot read the saved view");
  await expect.element(page.getByRole("button", { name: "Reset saved view" })).toBeVisible();
});

// spec/app/index.md, "Story: Browse the workspace"; spec/app/index.md, "A product opens only when it is named and not already shown"; spec/app/index.md, "The overview returns only from a product"; spec/app/index.md, "The app can show a product"
it("Model-based traversal covers pages opened, returned from and loaded again", async () => {
  const go = (href: string) => {
    const link = document.body.appendChild(document.createElement("a"));
    link.setAttribute("href", href);
    document.querySelector('[data-quint="open"]')?.appendChild(link).click();
    link.remove();
  };
  const report = await runModel(viewModel, {
    setup: async () => {
      await cleanup();
      await open();
      await expect.poll(shown("main")).toBe(true);
      return undefined;
    },
    teardown: cleanup,
    events: {
      open: (event) => { go(event.product + ".html"); return Promise.resolve(); },
      home: () => { go("index.html"); return Promise.resolve(); },
    },
    assertState: async (state) => {
      await expect.poll(storedView).toEqual(state.open === "" && localStorage.getItem("view") === null ? null : state);
    },
  }, {
    events: [
      { type: "open", product: "field-notes" },
      { type: "home" },
    ],
    strategy: "transitions",
    predicates: { productShown: viewModel.sometimesProductShown },
    assertCoverage: true,
  });

  expect(report.paths).toBeGreaterThan(0);
  expect(report.coverage.transitions).toEqual({ total: 2, accepted: ["home", "open"], refused: ["home", "open"], uncovered: [] });
});
