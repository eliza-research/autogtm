// spec/app/index.md, "Story: Navigate and operate the unified workspace"
import { Layer, ManagedRuntime } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { StrictMode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { ready } from "../gen/app.react.ts";
import { App } from "./App.tsx";
import { view } from "./browse.vibe";
import { probeLiveApi } from "./data/client.ts";
import "./main.css";

const container = document.getElementById("root");
if (!container) throw new Error("index.html has no #root");
const root = createRoot(container);
const runtimeOf = (layer: typeof view) =>
  ManagedRuntime.make(Layer.provide(layer, KeyValueStore.layerStorage(() => localStorage)));
type Viewer = ReturnType<typeof runtimeOf>;

let latest = runtimeOf(view);
let showing: Viewer | undefined;

async function show(runtime: Viewer) {
  const [liveSnapshot] = await Promise.all([probeLiveApi(), ready(runtime)]);
  if (runtime !== latest) return runtime.dispose();
  // eslint-disable-next-line @eslint-react/dom-no-flush-sync -- the previous runtime is disposed only once no mounted component holds it
  flushSync(() => root.render(<StrictMode><App runtime={runtime} initialLive={liveSnapshot} /></StrictMode>));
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
