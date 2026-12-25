// spec/app/index.md, "Story: Browse the workspace"
import { Layer, ManagedRuntime } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { StrictMode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { consoleEnabled } from "virtual:console-mode";
import { ready } from "../gen/app.react.ts";
import { App } from "./App.tsx";
import { view } from "./browse.vibe";
import { createApi } from "./console/api.ts";
import { Console } from "./console/Console.tsx";
import { initialFilters, libraryPage, libraryProjects } from "./console/library.ts";
import { ProjectLibrary } from "./console/ProjectLibrary.tsx";
import { openStore } from "./console/store.ts";
import { restore } from "./page.ts";
import "./main.css";

const container = document.getElementById("root");
if (!container) throw new Error("index.html has no #root");
const root = createRoot(container);
const runtimeOf = (layer: typeof view) => ManagedRuntime.make(Layer.provide(layer, KeyValueStore.layerStorage(() => localStorage)));
type Viewer = ReturnType<typeof runtimeOf>;

let latest = runtimeOf(view);
let showing: Viewer | undefined;

function renderConsole() {
  document.title = "AutoGTM console";
  root.render(<StrictMode><Console store={openStore(createApi())} /></StrictMode>);
}

async function renderLibrary(params: URLSearchParams) {
  try {
    const { projects } = await libraryProjects();
    const selected = projects.find(row => row.product === params.get("library"));
    const filters = initialFilters(params), query = params.get("q")?.trim().slice(0, 240) ?? "";
    const initial = selected ? await libraryPage(selected.product, "", query, 1, filters) : undefined;
    document.title = (selected?.name ?? "Project library") + " · AutoGTM";
    root.render(<StrictMode><ProjectLibrary projects={projects} selected={selected} initial={initial} filters={filters} query={query} /></StrictMode>);
  } catch {
    root.render(<main role="alert" className="p-6">Could not open the local library. <a href="./" className="underline">Open console</a></main>);
  }
}

async function show(runtime: Viewer) {
  await restore(runtime);
  await ready(runtime);
  if (runtime !== latest) return runtime.dispose();
  // eslint-disable-next-line @eslint-react/dom-no-flush-sync -- the previous runtime is disposed only once no mounted component holds it
  flushSync(() => root.render(<StrictMode><App runtime={runtime} /></StrictMode>));
  const previous = showing;
  showing = runtime;
  return previous?.dispose();
}

const params = new URLSearchParams(location.search);
if (consoleEnabled && params.has("library")) void renderLibrary(params);
else if (consoleEnabled) renderConsole();
else void show(latest);

import.meta.hot?.accept("./browse.vibe", (saved) => {
  if (saved === undefined || consoleEnabled) return;
  if (!Layer.isLayer(saved.view)) return import.meta.hot?.invalidate("browse.vibe no longer exports view");
  latest = runtimeOf(saved.view as typeof view);
  void show(latest);
});
