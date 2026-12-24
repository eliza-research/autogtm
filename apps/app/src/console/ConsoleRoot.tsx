import { type ManagedRuntime } from "effect";
import { useState } from "react";
import { loadDemo } from "virtual:console-mode";
import { type Machine } from "../../gen/app.effect.vibe";
import { ready } from "../../gen/app.react.ts";
import type { App } from "../App.tsx";
import { OperatorConsole } from "./OperatorConsole.tsx";
import {
  type ConsoleBootstrap,
  type ConsoleClient,
  type HqPlaybooksSnapshot,
  type ProductDetail,
} from "./types.ts";

export interface ConsoleRootProps {
  runtime: ManagedRuntime.ManagedRuntime<Machine, unknown>;
  client: ConsoleClient;
  initialBootstrap: ConsoleBootstrap | null;
  initialProduct: ProductDetail | null;
  initialPlaybooks?: HqPlaybooksSnapshot | null;
  bootError: string | null;
}

// spec/app/index.md, "Story: Browse the workspace"
export function ConsoleRoot({
  runtime,
  client,
  initialBootstrap,
  initialProduct,
  initialPlaybooks,
  bootError,
}: ConsoleRootProps) {
  const [demo, setDemo] = useState<{ title: string; App: typeof App } | null>(null);
  const [demoError, setDemoError] = useState(false);
  const openDemo = async () => {
    const title = document.title;
    setDemoError(false);
    try {
      const sample = await loadDemo();
      await sample.restore(runtime);
      await ready(runtime);
      setDemo({ title, App: sample.App });
    } catch {
      document.title = title;
      setDemoError(true);
    }
  };

  if (!initialBootstrap || bootError) {
    return (
      <main className="mx-auto max-w-lg space-y-4 px-4 py-12">
        <h1 className="text-xl font-semibold">Couldn’t open the workspace</h1>
        <p role="alert" className="text-sm text-destructive wrap-anywhere">{bootError ?? "The local ledger is unavailable."}</p>
        <button type="button" data-story='spec/app/index.md, "Story: Browse the workspace"' data-quint="open"
          onClick={() => window.location.reload()} className="rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground">
          Try again
        </button>
      </main>
    );
  }

  return (
    <>
      <div hidden={demo !== null}>
        {demoError ? <p role="alert">Couldn’t open the demo. Your workspace is still open.</p> : null}
        <OperatorConsole
          initialBootstrap={initialBootstrap}
          initialProduct={initialProduct}
          initialPlaybooks={initialPlaybooks}
          client={client}
          onShowDemo={() => void openDemo()}
        />
      </div>
      {demo ? (
        <div>
          <div className="flex items-center justify-between border-b border-border bg-card px-4 py-2 text-xs">
            <span className="font-medium text-muted-foreground">Static demo showcase active (built-in fixture figures only — not your SQLite ledger)</span>
            <button
              type="button"
              onClick={() => {
                document.title = demo.title;
                setDemo(null);
              }}
              className="rounded-md bg-primary px-3 py-1 font-semibold text-primary-foreground"
            >
              Return to Operator Console
            </button>
          </div>
          <demo.App runtime={runtime} />
        </div>
      ) : null}
    </>
  );
}
