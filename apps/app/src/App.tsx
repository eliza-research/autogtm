// spec/app/index.md, "Story: Browse the workspace"
import { Exit, type ManagedRuntime } from "effect";
import { type MouseEvent, type RefObject, useRef, useState } from "react";
import type { View } from "../gen/app.ts";
import type { Machine } from "../gen/app.effect.vibe";
import { useMachine } from "../gen/app.react.ts";
import { followed } from "./browse.vibe";
import { eventAt, pageFor } from "./page.ts";

export interface AppProps {
  runtime: ManagedRuntime.ManagedRuntime<Machine, unknown>;
}

function Shown({ view, moved }: { view: View; moved: RefObject<boolean> }) {
  const page = pageFor(view);
  if (!page) return null;
  const arrive = (shown: HTMLDivElement | null) => {
    if (shown && document.title !== page.title) document.title = page.title;
    const heading = moved.current ? shown?.querySelector("h1") : undefined;
    if (!heading) return;
    moved.current = false;
    heading.tabIndex = -1;
    heading.focus();
  };
  return (
    <>
      <style>{page.styles}</style>
      {/* eslint-disable-next-line @eslint-react/dom-no-dangerously-set-innerhtml -- the engine renders and escapes each workspace page */}
      <div key={view.open} ref={arrive} id={page.id || undefined} dangerouslySetInnerHTML={{ __html: page.body }} />
    </>
  );
}

/** @model spec/app/index.md */
export function App({ runtime }: AppProps) {
  const { state, cause } = useMachine(runtime);
  const [said, setSaid] = useState("");
  const movedRef = useRef(false);

  if (cause) {
    return (
      <main className="m-6 space-y-4">
        <h1 className="sr-only">AutoGTM workspace</h1>
        <div role="alert" className="rounded-lg border border-destructive bg-destructive-wash px-4 py-3 text-sm text-destructive">
          Cannot read the saved view
        </div>
        <button
          type="button"
          className="rounded-md border border-border bg-card px-3 py-1.5 text-sm font-medium text-foreground"
          onClick={() => {
            localStorage.removeItem("view");
            window.location.reload();
          }}
        >
          Reset saved view
        </button>
      </main>
    );
  }
  if (!state) return null;

  const follow = async (click: MouseEvent) => {
    if (click.defaultPrevented || click.button !== 0 || click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) return;
    if (!(click.target instanceof Element)) return;
    const link = click.target.closest("a");
    const event = link && eventAt(link.getAttribute("href") ?? "");
    if (!event) return;
    click.preventDefault();
    movedRef.current = true;
    const exit = await runtime.runPromiseExit(followed(event));
    if (Exit.isFailure(exit)) {
      movedRef.current = false;
      return;
    }
    document.title = pageFor(exit.value.state)?.title ?? document.title;
    window.scrollTo(0, 0);
    setSaid(exit.value.out.map((open) => pageFor({ open })?.name ?? "").join(" "));
  };

  return (
    <div data-story='spec/app/index.md, "Story: Browse the workspace"' data-quint="open" className="contents" onClick={(click) => void follow(click)}>
      <div
        data-demo-fixture-banner="true"
        role="note"
        aria-label="Built-in demo fixture notice"
        className="border-b border-warn/40 bg-warn-wash px-4 py-2 text-center text-xs font-semibold text-warn"
      >
        DEMO FIXTURE DATA · Built-in sample figures (Field Notes, etc.) — not connected to any live workspace, local SQLite ledger, or Network pilot · 0 live sends
      </div>
      <Shown view={state} moved={movedRef} />
      <p data-story='spec/app/index.md, "Story: Browse the workspace"' data-quint="home" role="status" className="sr-only">{said}</p>
    </div>
  );
}
