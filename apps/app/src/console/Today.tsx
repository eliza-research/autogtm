// spec/app/index.md, "Story: See what every project needs today"
import { needsPerson } from "../../gen/app.ts";
import type { ScreenProps } from "./Console.tsx";
import { toHome, toSetup } from "./route.ts";
import { focusTitle } from "./screen.ts";
import { column, Dot, Empty, primary, SignedOut, textLink, WorkButtons } from "./ui.tsx";
import type { ProjectRow } from "./view.ts";

const waits = (row: ProjectRow) => !!row.error || needsPerson(row.toCheck, row.toReply, row.toApprove, row.toClick);

function Why({ row }: { row: ProjectRow }) {
  if (row.error) return <p role="alert" className="flex items-start gap-2 text-destructive"><span className="mt-1.5 flex"><Dot tone="bad" /></span>{row.error}</p>;
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 empty:hidden">
        {row.paused ? <p className="flex items-center gap-2 text-warn"><Dot tone="warn" />Paused</p> : null}
        <WorkButtons row={row} />
      </div>
      <SignedOut project={row.id} accounts={row.signedOut} />
      {row.next && !row.paused ? <p><a className={textLink + " text-muted-foreground hover:text-foreground"} href={toHome(row)}
        data-story='spec/app/index.md, "Story: See what every project needs today"' data-quint="needsPerson">{row.next}</a></p> : null}
    </>
  );
}

function Projects({ rows }: { rows: readonly ProjectRow[] }) {
  return (
    <ul className="space-y-8">
      {rows.map(row => (
        <li key={row.id} className="grid gap-x-6 gap-y-1 sm:grid-cols-4"
          data-story='spec/app/index.md, "Story: See what every project needs today"' data-quint="needsPerson">
          <a href={toHome(row)} className="flex min-h-9 min-w-0 items-center self-start text-base font-semibold hover:underline pointer-coarse:min-h-11"><span className="min-w-0 wrap-anywhere">{row.name}</span></a>
          <div className="flex min-w-0 flex-col justify-center gap-2 empty:hidden sm:col-span-3 sm:min-h-9"><Why row={row} /></div>
        </li>
      ))}
    </ul>
  );
}

export function Today({ state }: ScreenProps) {
  const projects = state.list?.projects ?? [];
  if (!projects.length) {
    return (
      <div className="flex min-h-full flex-col justify-center">
        <Empty title="No projects yet">
          <p>Start with a name, a website and what you offer.</p>
          <a className={primary + " mt-4"} href={toSetup()}>Add a project</a>
        </Empty>
      </div>
    );
  }
  const [first, rest] = [projects.filter(waits), projects.filter(row => !waits(row))];
  return (
    <section aria-label="Projects today" className={column + " space-y-8 lg:py-10"}>
      <h1 tabIndex={-1} ref={focusTitle} className="text-xl font-semibold outline-none">Today</h1>
      {first.length ? <Projects rows={first} /> : <p className="text-base">Nothing waits for you.</p>}
      {rest.length ? <div className="border-t border-border pt-8"><Projects rows={rest} /></div> : null}
    </section>
  );
}
