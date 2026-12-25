// spec/app/index.md, "Story: See what every project needs today"
import { Input } from "@autogtm/design-system";
import { type ReactNode, useState, useSyncExternalStore } from "react";
import { ledgerLabel, waiting } from "../../gen/app.ts";
import { Inbox } from "./Inbox.tsx";
import { Project } from "./Project.tsx";
import { type Route, toInbox, toProject, toSetup } from "./route.ts";
import { Setup } from "./Setup.tsx";
import type { ConsoleState, Store } from "./store.ts";
import { Today } from "./Today.tsx";
import { focusOnMount, when } from "./screen.ts";
import { button, control, danger, Dot, primary, quiet } from "./ui.tsx";
import type { Hold } from "./view.ts";

export interface ScreenProps { readonly store: Store; readonly state: ConsoleState }

function Count({ value }: { value: number }) {
  return value ? <span className="ml-auto text-xs tabular-nums text-muted-foreground">{value}</span> : null;
}

function RailLink({ href, current, children }: { href: string; current: boolean; children: ReactNode }) {
  return (
    <a href={href} aria-current={current ? "page" : undefined}
      className={"flex min-h-9 items-center gap-2 rounded-md px-2.5 text-sm transition-colors duration-fast " +
        (current ? "bg-secondary font-medium" : "text-muted-foreground hover:bg-secondary hover:text-foreground")}>
      {children}
    </a>
  );
}

function ThemeButton() {
  const [scheme, setScheme] = useState(() => document.documentElement.classList.contains("dark") ? "dark"
    : document.documentElement.classList.contains("light") ? "light" : "system");
  const next = scheme === "system" ? "dark" : scheme === "dark" ? "light" : "system";
  const change = () => {
    const root = document.documentElement;
    root.classList.remove("dark", "light");
    if (next !== "system") root.classList.add(next);
    localStorage.setItem("color-scheme", next);
    document.querySelector('meta[name="color-scheme"]')?.setAttribute("content", next === "system" ? "light dark" : next);
    setScheme(next);
  };
  return <button type="button" className={button} onClick={change}>Theme: {scheme}</button>;
}

const at = (route: Route, project: string) => "project" in route && route.project === project && route.screen === "project";

function Mode({ simulated }: { simulated: boolean }) {
  return (
    <span className={"inline-flex w-fit items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium " + (simulated ? "border-border bg-secondary text-muted-foreground" : "border-ok bg-ok-wash text-ok")}
      title={simulated ? "Practice data on this computer" : "Your real ledger on this computer"} data-story='spec/app/index.md, "Story: See what every project needs today"' data-quint="ledgerLabel">
      <Dot tone={simulated ? "quiet" : "ok"} />{ledgerLabel(simulated)}</span>
  );
}

function Rail({ store, state }: ScreenProps) {
  const { route, list, loading, updatedAt } = state;
  const projects = list?.projects ?? [];
  const total = projects.reduce((sum, row) => sum + waiting(row.toReply, row.toApprove, row.toClick), 0);
  return (
    <div className="sticky top-0 z-10 flex shrink-0 flex-col gap-3 border-b border-border bg-background px-3 py-2 lg:static lg:h-full lg:w-56 lg:border-r lg:border-b-0 lg:py-4">
      <div className="flex items-center gap-1 lg:flex-col lg:items-stretch">
        <div className="mr-auto flex flex-col gap-0.5 px-1 lg:mr-0 lg:flex-row lg:items-center lg:justify-between lg:px-2.5 lg:pb-3">
          <span className="font-semibold">AutoGTM</span>{list ? <Mode simulated={list.simulated} /> : null}</div>
        <nav aria-label="Console" className="flex gap-1 lg:flex-col">
          <RailLink href="#/" current={route.screen === "today"}>Today</RailLink>
          <RailLink href={toInbox()} current={route.screen === "inbox"}>Inbox<Count value={total} /></RailLink>
          <RailLink href={toSetup()} current={route.screen === "setup"}>Setup</RailLink>
        </nav>
      </div>
      <nav aria-label="Projects" className="hidden min-h-0 flex-1 overflow-y-auto lg:block">
        <p className="px-2.5 pb-1 text-xs font-medium text-muted-foreground">Projects</p>
        {projects.map(row => (
          <RailLink key={row.id} href={toProject(row.id)} current={at(route, row.id)}>
            <Dot tone={row.error ? "bad" : row.paused ? "warn" : "ok"} />
            <span className="truncate">{row.name}</span>
            <Count value={waiting(row.toReply, row.toApprove, row.toClick)} />
          </RailLink>
        ))}
      </nav>
      <div className="hidden space-y-2 border-t border-border px-1 pt-3 lg:block">
        <p className="text-xs">
          {list?.operator ? <>Reviewing as <strong>{list.operator}</strong></> : <a className="underline" href={toSetup()}>Add your name to review</a>}
        </p>
        <a className="text-xs underline" href="?library" data-story='spec/app/index.md, "Story: Browse the workspace"' data-quint="open">Project library</a>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className={button} aria-disabled={loading} onClick={() => { if (!loading) void store.refresh(); }}>
            {loading ? "Refreshing" : "Refresh"}
          </button>
          <ThemeButton />
        </div>
        <p className={quiet}>{updatedAt ? "Updated " + when(updatedAt) : "Not read yet"}</p>
      </div>
    </div>
  );
}

const holdWords: Record<Hold, { ask: string; label: string; yes: string }> = {
  lockdown: { ask: "Stop every project now?", label: "Stop everything", yes: "Stop everything" },
  unlock: { ask: "Lift the stop on every project?", label: "Lift the stop", yes: "Lift the stop" },
  pause: { ask: "Pause this project?", label: "Pause project", yes: "Pause project" },
  resume: { ask: "Resume this project?", label: "Resume project", yes: "Resume project" },
};

export function HoldButton({ store, op, project }: { store: Store; op: Hold; project?: string }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const words = holdWords[op];
  const stops = op === "lockdown" || op === "pause";
  if (!open) {
    return (
      <button type="button" className={stops ? danger : button} onClick={() => setOpen(true)}
        data-story='spec/engine/index.md, "Story: Freeze and isolate products"' data-quint="operational">{words.label}</button>
    );
  }
  return (
    <form autoComplete="off" className="flex min-w-0 flex-wrap items-end gap-2 rounded-md border border-border bg-card p-2" aria-label={words.ask}
      onKeyDown={event => { if (event.key === "Escape") setOpen(false); }}
      onSubmit={event => {
        event.preventDefault();
        const reason = new FormData(event.currentTarget).get("reason");
        if (saving || typeof reason !== "string" || !reason.trim()) return;
        setSaving(true);
        void store.hold(op, reason.trim(), project).then(done => {
          setSaving(false);
          if (done) setOpen(false);
        });
      }}>
      <label className="min-w-0 flex-1 text-xs font-medium">{words.ask} Say why.
        <Input name="reason" required maxLength={320} className={control} ref={focusOnMount}
          data-story='spec/engine/index.md, "Story: Freeze and isolate products"' data-quint="operational" />
      </label>
      <button type="submit" className={stops ? danger : primary} aria-disabled={saving}>{saving ? "Saving" : words.yes}</button>
      <button type="button" className={button} onClick={() => setOpen(false)}>Cancel</button>
    </form>
  );
}

function StatusStrip({ store, state }: ScreenProps) {
  const { list } = state;
  if (!list) return null;
  const { lockdown } = list;
  return (
    <section aria-label="Safety" className={"flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-4 py-2 text-xs lg:px-6 " +
      (lockdown ? "bg-destructive-wash" : "bg-background")}>
      <span className="min-w-0 flex-1 text-muted-foreground lg:flex-none">Nothing is sent from here. A person does the last click on every site.</span>
      {lockdown ? <strong className="order-1 w-full text-destructive lg:order-none lg:w-auto">Everything is stopped by {lockdown.reviewer} since {when(lockdown.at)}.</strong> : null}
      {list.projects.length ? (
        <span className="ml-auto"><HoldButton key={lockdown ? "unlock" : "lockdown"} store={store} op={lockdown ? "unlock" : "lockdown"} /></span>
      ) : null}
    </section>
  );
}

function Notices({ store, state }: ScreenProps) {
  const { problem, notice, undo, list, loading } = state;
  return (
    <>
      <div role="status" className={notice ? "flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-ok-wash px-4 py-2 text-ok lg:px-6" : "sr-only"}>
        <span className="min-w-0 wrap-anywhere">{notice}</span>
        {notice && undo ? <button type="button" className={button} aria-disabled={!!state.busy} onClick={() => void store.undo()}
          data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint="threadList">Undo</button> : null}
      </div>
      {problem ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-destructive-wash px-4 py-2 text-destructive lg:px-6">
          <span className="min-w-0 wrap-anywhere">{problem}</span>
          <span className="flex gap-2">
            <button type="button" className={button} onClick={() => void store.refresh()}>Try again</button>
            {list ? <button type="button" className={button} onClick={store.dismiss}>Dismiss</button> : null}
          </span>
        </div>
      ) : null}
      {loading && !list ? <p role="status" className="px-4 py-10 text-center text-muted-foreground">Reading the ledger</p> : null}
    </>
  );
}

function Screen({ store, state }: ScreenProps) {
  const { route, list } = state;
  if (!list) return null;
  if (route.screen === "project") return <Project key={route.project} store={store} state={state} project={route.project} section={route.section} />;
  if (route.screen === "inbox") return <Inbox key={route.project} store={store} state={state} route={route} />;
  if (route.screen === "setup") return <Setup key={route.project} store={store} state={state} project={route.project} />;
  return <Today store={store} state={state} />;
}

export function Console({ store }: { store: Store }) {
  const state = useSyncExternalStore(store.subscribe, store.get);
  const { route } = state;
  const wide = route.screen === "inbox";
  return (
    <div data-console="" className="flex min-h-dvh min-w-0 flex-col bg-card text-sm text-foreground lg:h-dvh lg:flex-row lg:overflow-hidden">
      <Rail store={store} state={state} />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <StatusStrip store={store} state={state} />
        <Notices store={store} state={state} />
        <main key={route.screen} aria-label={route.screen} className={"min-h-0 min-w-0 flex-1 " + (wide ? "flex flex-col" : "lg:overflow-y-auto")}>
          <Screen store={store} state={state} />
        </main>
        <footer className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border bg-background px-4 py-2 lg:hidden">
          <button type="button" className={button} onClick={() => void store.refresh()}>{state.loading ? "Refreshing" : "Refresh"}</button>
          <ThemeButton />
          <span className={quiet}>{state.list?.operator ? "Reviewing as " + state.list.operator : "No reviewer name yet"}</span>
        </footer>
      </div>
    </div>
  );
}
