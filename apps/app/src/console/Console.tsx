// spec/app/index.md, "Story: See what every project needs today"
import { type ReactNode, useSyncExternalStore } from "react";
import { waiting } from "../../gen/app.ts";
import { Inbox } from "./Inbox.tsx";
import { Project } from "./Project.tsx";
import { toHome, toInbox, toSetup } from "./route.ts";
import { when } from "./screen.ts";
import { Setup } from "./Setup.tsx";
import type { ConsoleState, Store } from "./store.ts";
import { Today } from "./Today.tsx";
import { button, Dot, HoldButton, Leaving, textLink } from "./ui.tsx";
import type { ProjectRow } from "./view.ts";

export interface ScreenProps { readonly store: Store; readonly state: ConsoleState }

const work = (row: ProjectRow) => waiting(row.toCheck, row.toReply, row.toApprove, row.toClick);

function RailLink({ href, current, count = 0, children }: { href: string; current: boolean; count?: number; children: ReactNode }) {
  return (
    <a href={href} aria-current={current ? "page" : undefined}
      className={"flex min-h-10 min-w-0 items-center gap-2 rounded-md px-2 text-sm transition-colors duration-fast lg:px-3 pointer-coarse:min-h-11 " +
        (current ? "bg-secondary font-semibold" : "text-muted-foreground hover:bg-secondary hover:text-foreground")}>
      {children}
      {count ? <span className="text-xs tabular-nums lg:ml-auto">{count}</span> : null}
    </a>
  );
}

function ProjectLink({ row, current }: { row: ProjectRow; current: boolean }) {
  const { error, paused, toCheck, signedOut } = row;
  const problem = error ? "cannot be read" : toCheck ? "has a message that may have been sent" : signedOut.length ? "has a signed-out account" : "";
  return (
    <RailLink href={toHome(row)} current={current}>
      <span className="truncate">{row.name}</span>
      {problem || paused ? <><Dot tone={problem ? "bad" : "warn"} /><span className="sr-only">{problem || "is paused"}</span></> : null}
    </RailLink>
  );
}

function Rail({ store, state }: ScreenProps) {
  const { route, list, notice } = state;
  const projects = list?.projects ?? [];
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border bg-background px-2 py-1.5 lg:w-60 lg:flex-col lg:flex-nowrap lg:items-stretch lg:gap-4 lg:border-r lg:border-b-0 lg:p-3">
      <span className="hidden px-3 pt-2 font-semibold lg:block">AutoGTM</span>
      <nav aria-label="Console" className="flex min-w-0 flex-wrap lg:flex-col lg:gap-1">
        <RailLink href="#/" current={route.screen === "today"}>Today</RailLink>
        <RailLink href={toInbox()} current={route.screen === "inbox"} count={projects.reduce((sum, row) => sum + work(row), 0)}>Inbox</RailLink>
        <RailLink href={toSetup()} current={route.screen === "setup"}>Setup</RailLink>
      </nav>
      <nav aria-label="Projects" className="hidden min-h-0 flex-1 flex-col gap-1 overflow-y-auto border-t border-border pt-4 lg:flex">
        {projects.map(row => <ProjectLink key={row.id} row={row} current={route.screen === "project" && route.project === row.id} />)}
      </nav>
      <p role="status" className="flex h-5 min-w-0 items-center max-sm:order-last max-sm:w-full sm:flex-1 sm:justify-center lg:h-24 lg:flex-none lg:items-end lg:justify-start">
        {notice ? <span key={notice} className="max-w-full animate-[leave_300ms_ease-in_6s_forwards] rounded-md bg-foreground px-2 text-xs/5 font-medium text-background max-lg:truncate lg:px-3 lg:py-1.5"><span className="wrap-anywhere lg:line-clamp-4">{notice}</span></span> : null}
      </p>
      <div className="ml-auto flex items-center gap-2 lg:ml-0 lg:justify-between lg:pl-3">
        {list ? <span className={list.simulated ? "text-xs text-muted-foreground" : "rounded-md bg-warn px-2 py-1 text-xs font-semibold text-background"}>
          {list.simulated ? "Practice" : "Live"}</span> : null}
        {!list || list.projects.length && !list.lockdown ? <HoldButton store={store} state={state} /> : null}
      </div>
    </header>
  );
}

const bar = "flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2 lg:px-6 ";

function Notices({ store, state }: ScreenProps) {
  const { problem, problemLink, list, unread, updatedAt } = state;
  const lockdown = list?.lockdown;
  const read = unread && updatedAt ? "Not refreshed since " + when(updatedAt) + "." : "";
  const refresh = <button type="button" className={button} onClick={() => void store.refresh()}>Refresh</button>;
  return (
    <>
      {lockdown ? (
        <section aria-label="Safety" className={bar + "bg-destructive font-medium text-destructive-foreground"}>
          <p>Everything is stopped{lockdown.reviewer === "local-operator" ? "" : " by " + lockdown.reviewer} since {when(lockdown.at)}.</p>
          <HoldButton store={store} state={state} />
        </section>
      ) : null}
      {problem ? (
        <div role="alert" className={bar + "bg-destructive-wash text-destructive"}>
          <p className="min-w-0 wrap-anywhere">{problemLink ? <a className={textLink} href={problemLink}>{problem}</a> : problem} {read}</p>
          <span className="flex gap-2">
            {unread ? refresh : null}
            {list ? <button type="button" className={button} onClick={store.dismiss}>Dismiss</button> : null}
          </span>
        </div>
      ) : null}
      <div role="status">
        {read && !problem ? <div className={bar + "bg-warn-wash text-warn"}><p>{read}</p>{refresh}</div> : null}
        {list || problem ? null : <p className="px-4 py-24 text-center text-muted-foreground">Reading your projects</p>}
      </div>
    </>
  );
}

function Screen({ store, state }: ScreenProps) {
  const { route, list } = state;
  if (!list) return null;
  if (route.screen === "project") return <Project key={route.project} store={store} state={state} project={route.project} section={route.section} />;
  if (route.screen === "inbox") return <Inbox key={route.project} store={store} state={state} route={route} />;
  if (route.screen === "setup") return <Setup store={store} state={state} project={route.project} account={route.account} />;
  return <Today store={store} state={state} />;
}

export function Console({ store }: { store: Store }) {
  const state = useSyncExternalStore(store.subscribe, store.get);
  const { route } = state;
  return (
    <div data-console="" data-moved={state.moved || undefined} className="flex h-dvh min-w-0 flex-col overflow-x-hidden overflow-y-auto bg-card pt-safe-top pb-safe-bottom text-sm text-foreground lg:flex-row">
      <Rail store={store} state={state} />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <Notices store={store} state={state} />
        <main key={route.screen + ("project" in route ? route.project : "")} aria-label={route.screen}
          className={"min-h-60 min-w-0 flex-1 " + (route.screen === "inbox" ? "max-lg:overflow-y-auto lg:flex lg:flex-col" : "overflow-y-auto")}>
          <Screen store={store} state={state} />
        </main>
      </div>
      <Leaving store={store} state={state} />
    </div>
  );
}
