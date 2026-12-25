// spec/app/index.md, "Story: Browse the workspace"
import { Layer, ManagedRuntime } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { StrictMode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { consoleEnabled, loadDemo } from "virtual:console-mode";
import { ready } from "../gen/app.react.ts";
import { view } from "./browse.vibe";
import { createHttpConsoleClient } from "./console/client.ts";
import { ConsoleRoot } from "./console/ConsoleRoot.tsx";
import { type Project, initialFilters, libraryPage, libraryProjects } from "./console/library.ts";
import { OpeningHq, ProjectLibrary } from "./console/ProjectLibrary.tsx";
import { ProjectSharing } from "./console/ProjectSharing.tsx";
import { sharingProjects } from "./console/sharing.ts";
import "./main.css";

const container = document.getElementById("root");
if (!container) throw new Error("index.html has no #root");
const root = createRoot(container);
const runtimeOf = (layer: typeof view) => ManagedRuntime.make(Layer.provide(layer, KeyValueStore.layerStorage(() => localStorage)));
type Viewer = ReturnType<typeof runtimeOf>;

let latest = runtimeOf(view);
let showing: Viewer | undefined;

async function renderConsole(runtime: Viewer) {
  const params = new URLSearchParams(location.search);
  // spec/engine/sync.md, "Story: Share a project between computers"
  if (params.has("sharing")) {
    try {
      const initial = await sharingProjects();
      if (runtime !== latest) return runtime.dispose();
      document.title = "Share projects · AutoGTM";
      root.render(<StrictMode><ProjectSharing initial={initial} /></StrictMode>);
    } catch {
      root.render(<main role="alert" className="p-6">Could not read the shared projects. <a href="?hq" className="underline">Open HQ</a></main>);
    }
    const previous = showing;
    showing = runtime;
    return previous?.dispose();
  }
  const hq = params.get("hq");
  if (hq === null) {
    try {
      const { projects, hasImports } = await libraryProjects();
      if (hasImports || params.has("library")) {
        const selected = projects.find(p => p.product === params.get("library"));
        const filters = initialFilters(params);
        const query = params.get("q")?.trim().slice(0, 240) ?? "";
        const initial = selected ? await libraryPage(selected.product, "", query, 1, filters) : undefined;
        if (runtime !== latest) return runtime.dispose();
        document.title = (selected?.name ?? "Project library") + " · AutoGTM";
        root.render(<StrictMode><ProjectLibrary projects={projects} selected={selected} initial={initial} filters={filters} query={query} /></StrictMode>);
        const previous = showing;
        showing = runtime;
        return previous?.dispose();
      }
    } catch {
      root.render(<main role="alert" className="p-6">Could not open the local library. <a href="?hq" className="underline">Open HQ</a></main>);
      return;
    }
  }
  const client = createHttpConsoleClient();
  let initialBootstrap = null;
  let initialProduct = null;
  let initialPlaybooks = null;
  let bootError: string | null = null;
  let projects: readonly Project[] = [];
  let product: string | undefined;
  const progress = () => {
    if (runtime === latest && !showing && !bootError) root.render(<OpeningHq projects={projects} product={product} />);
  };
  progress();
  if (hq !== null && !showing) {
    void libraryProjects().then(results => {
      projects = results.projects;
      progress();
    }).catch(() => undefined);
  }
  try {
    initialBootstrap = await client.loadBootstrap();
    if (hq && !initialBootstrap.portfolio.rows.some(row => row.product === hq)) throw new Error("Unknown HQ project.");
    const first = hq || initialBootstrap.defaultProductId;
    if (first) {
      product = first;
      progress();
      initialProduct = await client.loadProduct(first);
      if (initialBootstrap.mode.simulated && initialProduct.mode.simulated && initialProduct.gojiberry && client.loadPlaybooks) {
        initialPlaybooks = await client.loadPlaybooks().catch(() => null);
      }
    }
    document.title = initialBootstrap.mode.simulated
      ? "Operator Console (Simulation) · AutoGTM"
      : "Operator Console (Live) · AutoGTM";
  } catch (error) {
    bootError = error instanceof Error ? error.message : "Failed to connect to local console bridge";
  }
  if (runtime !== latest) return runtime.dispose();
  // eslint-disable-next-line @eslint-react/dom-no-flush-sync -- the previous runtime is disposed only once no mounted component holds it
  flushSync(() =>
    root.render(
      <StrictMode>
        <ConsoleRoot
          runtime={runtime}
          client={client}
          initialBootstrap={initialBootstrap}
          initialProduct={initialProduct}
          initialPlaybooks={initialPlaybooks}
          bootError={bootError}
        />
      </StrictMode>,
    ),
  );
  const previous = showing;
  showing = runtime;
  return previous?.dispose();
}

async function show(runtime: Viewer) {
  if (consoleEnabled) return renderConsole(runtime);
  const { App, restore } = await loadDemo();
  await restore(runtime);
  await ready(runtime);
  if (runtime !== latest) return runtime.dispose();
  // eslint-disable-next-line @eslint-react/dom-no-flush-sync -- the previous runtime is disposed only once no mounted component holds it
  flushSync(() => root.render(<StrictMode><App runtime={runtime} /></StrictMode>));
  const previous = showing;
  showing = runtime;
  return previous?.dispose();
}

void show(latest);

import.meta.hot?.accept("./browse.vibe", (saved) => {
  if (saved === undefined) return;
  if (!Layer.isLayer(saved.view)) return import.meta.hot?.invalidate("browse.vibe no longer exports view");
  latest = runtimeOf(saved.view as typeof view);
  void show(latest);
});
