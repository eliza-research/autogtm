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
import { createHttpConsoleClient } from "./console/client.ts";
import { ConsoleRoot } from "./console/ConsoleRoot.tsx";
import { restore } from "./page.ts";
import "./main.css";

const container = document.getElementById("root");
if (!container) throw new Error("index.html has no #root");
const root = createRoot(container);
const runtimeOf = (layer: typeof view) => ManagedRuntime.make(Layer.provide(layer, KeyValueStore.layerStorage(() => localStorage)));
type Viewer = ReturnType<typeof runtimeOf>;

let latest = runtimeOf(view);
let showing: Viewer | undefined;

async function renderConsole(runtime: Viewer) {
  const client = createHttpConsoleClient();
  let initialBootstrap = null;
  let initialProduct = null;
  let initialPlaybooks = null;
  let bootError: string | null = null;
  try {
    initialBootstrap = await client.loadBootstrap();
    if (initialBootstrap.defaultProductId) {
      initialProduct = await client.loadProduct(initialBootstrap.defaultProductId);
      if (initialBootstrap.mode.simulated === initialProduct.mode.simulated && initialProduct.gojiberry && client.loadPlaybooks) {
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
  await restore(runtime);
  await ready(runtime);
  if (consoleEnabled) return renderConsole(runtime);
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
