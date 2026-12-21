import { type ManagedRuntime } from "effect";
import { useState } from "react";
import { type Machine } from "../../gen/app.effect.vibe";
import { App } from "../App.tsx";
import { OperatorConsole } from "./OperatorConsole.tsx";
import { type ConsoleBootstrap, type ConsoleClient, type ProductDetail } from "./types.ts";

export interface ConsoleRootProps {
  runtime: ManagedRuntime.ManagedRuntime<Machine, unknown>;
  client: ConsoleClient;
  initialBootstrap: ConsoleBootstrap | null;
  initialProduct: ProductDetail | null;
  bootError: string | null;
}

export function ConsoleRoot({
  runtime,
  client,
  initialBootstrap,
  initialProduct,
  bootError,
}: ConsoleRootProps) {
  const [showDemo, setShowDemo] = useState(initialBootstrap === null);

  if (showDemo || !initialBootstrap) {
    return (
      <div>
        {initialBootstrap ? (
          <div className="flex items-center justify-between border-b border-border bg-card px-4 py-2 text-xs">
            <span className="font-medium text-muted-foreground">Static demo showcase active (built-in fixture figures only — not your SQLite ledger)</span>
            <button
              type="button"
              onClick={() => setShowDemo(false)}
              className="rounded-md bg-primary px-3 py-1 font-semibold text-primary-foreground"
            >
              Return to Operator Console
            </button>
          </div>
        ) : bootError ? (
          <div role="alert" className="border-b border-destructive bg-destructive-wash px-4 py-2 text-xs text-destructive">
            Local SQLite console unavailable ({bootError}). Falling back to built-in static demo fixtures (0 live sends).
          </div>
        ) : null}
        <App runtime={runtime} />
      </div>
    );
  }

  return (
    <OperatorConsole
      initialBootstrap={initialBootstrap}
      initialProduct={initialProduct}
      client={client}
      onShowDemo={() => setShowDemo(true)}
    />
  );
}
