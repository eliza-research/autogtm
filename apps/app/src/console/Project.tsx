// spec/app/index.md, "Story: Work one project from research to results"
import { reviewOpen } from "../../gen/app.ts";
import { Companies } from "./Companies.tsx";
import type { ScreenProps } from "./Console.tsx";
import { Email } from "./Email.tsx";
import { sharedHold } from "./messages.ts";
import { People } from "./People.tsx";
import { Posts } from "./Posts.tsx";
import { Results } from "./Results.tsx";
import { type Section, sections, toProject, toSetup } from "./route.ts";
import { focusTab, focusTitle } from "./screen.ts";
import { Segments } from "./Segments.tsx";
import { button, Dot, Empty, HoldButton, SignedOut, textLink, WorkButtons } from "./ui.tsx";
import type { PipelineChange, PipelineView, ProjectRow } from "./view.ts";
import { WarmUp } from "./WarmUp.tsx";

export interface PartProps extends ScreenProps {
  readonly project: string;
  readonly row: ProjectRow;
  readonly view: PipelineView;
  readonly can: (pullsBack: boolean) => boolean;
  readonly save: (change: PipelineChange, message?: string) => Promise<boolean>;
}

const parts = { segments: Segments, companies: Companies, people: People, "warm-up": WarmUp, email: Email, results: Results, posts: Posts };

function Blocked({ row, view, stopped, here }: { row: ProjectRow; view: PipelineView; stopped: boolean; here: string }) {
  const hold = sharedHold(row, view, stopped);
  if (!hold) return null;
  return (
    <p className="flex items-start gap-2 text-warn"><span className="mt-1.5 flex"><Dot tone="warn" /></span>
      {row.paused || hold.href === here ? hold.cause : <a className={textLink} href={hold.href}>{hold.cause}</a>}</p>
  );
}

export function Project({ store, state, project, section }: ScreenProps & { project: string; section: Section }) {
  const row = state.list?.projects.find(item => item.id === project);
  const view = state.views[project];
  if (!row) return <Empty title="This project is not here"><a className={button + " mt-3"} href="#/">Go to Today</a></Empty>;
  const stopped = !!state.list?.lockdown;
  const Part = parts[section];
  const can = (pullsBack: boolean) => reviewOpen(!!view?.observer, row.paused || stopped, pullsBack);
  const save = (change: PipelineChange, message?: string) => store.change(project, change, message);
  return (
    <div className="mx-auto w-full max-w-205 py-6 lg:py-10">
      <header className="space-y-3 px-4 lg:px-6">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h1 tabIndex={-1} ref={focusTitle} className="min-w-0 text-xl font-semibold wrap-anywhere outline-none">{row.name}</h1>
          <div className="flex flex-wrap items-center gap-2">
            <a className={button} href={toSetup(project)}>Accounts</a>
            <HoldButton store={store} state={state} project={project} />
          </div>
        </div>
        {row.error ? <p role="alert" className="flex items-start gap-2 text-destructive"><span className="mt-1.5 flex"><Dot tone="bad" /></span>{row.error}</p> : null}
        {view ? <Blocked row={row} view={view} stopped={stopped} here={toProject(project, section)} /> : null}
        {view?.observer ? <p>This is a shared copy. Make changes on the computer that sends.</p> : null}
        <WorkButtons line row={row} />
        <SignedOut project={project} accounts={row.signedOut} />
      </header>
      <nav aria-label="Project steps" className="mt-3 overflow-x-auto px-4 sm:mt-6 lg:px-6"
        data-story='spec/app/index.md, "Story: Work one project from research to results"' data-quint="isSection">
        <div className="flex w-max min-w-full gap-4 border-b border-border sm:gap-7">
          {[...sections, ["posts", "Posts"] as const].map(([id, label]) => (
            <a key={id + String(id === section)} ref={id === section ? focusTab : undefined} href={toProject(project, id)} aria-current={id === section ? "step" : undefined}
              className={"inline-flex min-h-11 shrink-0 items-center border-b-2 text-sm " +
                (id === section ? "border-primary font-semibold" : "border-transparent text-muted-foreground hover:text-foreground")}>{label}</a>
          ))}
        </div>
      </nav>
      <div className="pt-6">
        {view ? <Part key={section} store={store} state={state} project={project} row={row} view={view} can={can} save={save} />
          : state.loading && !row.error ? <p role="status" className="px-4 py-10 text-center text-muted-foreground">Reading {row.name}</p> : null}
      </div>
    </div>
  );
}
