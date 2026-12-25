// spec/app/index.md, "Story: See what every project needs today"
import type { ScreenProps } from "./Console.tsx";
import { asksForPerson } from "./messages.ts";
import { toHome, toInbox, toSetup } from "./route.ts";
import { focusTitle } from "./screen.ts";
import { column, Dot, Empty, primary, SignedOut, textLink, WorkButtons } from "./ui.tsx";
import type { ProjectRow } from "./view.ts";

const waits = (row: ProjectRow) => !!row.error || asksForPerson(row);

const bad = "flex items-start gap-2 text-destructive";
const Mark = () => <span className="mt-1.5 flex"><Dot tone="bad" /></span>;
const Unread = ({ error }: { error: string }) => <p role="alert" className={bad}><Mark />{error}</p>;

function Why({ row }: { row: ProjectRow }) {
  if (row.error) return <Unread error={row.error} />;
  return (
    <>
      <WorkButtons row={row} />
      {row.stopsHere ? <p><a className={textLink + " gap-2 text-destructive"} href={toInbox(row.id, "reply")}
        data-story='spec/app/index.md, "Story: See what every project needs today"' data-quint="needsPerson"><Dot tone="bad" />Someone asked to stop and is not on the stop list yet.</a></p> : null}
      {row.stopsElsewhere ? <p className={bad}><Mark />Someone asked to stop, but you cannot save that here. Ask your agent to put them on the stop list.</p> : null}
      <SignedOut project={row.id} accounts={row.signedOut} />
      {row.next ? <p><a className={textLink + " text-muted-foreground hover:text-foreground"} href={toHome(row)}
        data-story='spec/app/index.md, "Story: See what every project needs today"' data-quint="needsPerson">{row.next}</a></p> : null}
    </>
  );
}

function Projects({ rows, shared }: { rows: readonly ProjectRow[]; shared: boolean }) {
  return (
    <ul className="space-y-8">
      {rows.map(row => (
        <li key={row.id} className="grid gap-x-6 gap-y-1 sm:grid-cols-4"
          data-story='spec/app/index.md, "Story: See what every project needs today"' data-quint="needsPerson">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 self-start">
            <a href={toHome(row)} className="flex min-h-9 min-w-0 items-center text-base font-semibold hover:underline pointer-coarse:min-h-11"><span className="min-w-0 wrap-anywhere">{row.name}</span></a>
            {row.paused ? <span className="flex items-center gap-2 text-warn"><Dot tone="warn" />Paused</span> : null}
          </div>
          <div className="flex min-w-0 flex-col justify-center gap-2 empty:hidden sm:col-span-3 sm:min-h-9">{shared ? null : <Why row={row} />}</div>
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
  const [{ error }] = projects;
  const shared = projects.length > 1 && !!error && projects.every(row => row.error === error);
  const [first, rest] = [projects.filter(waits), projects.filter(row => !waits(row))];
  return (
    <section aria-label="Projects today" className={column + " space-y-8 lg:py-10"}>
      <h1 tabIndex={-1} ref={focusTitle} className="text-xl font-semibold outline-none">Today</h1>
      {shared ? <Unread error={error} /> : null}
      {first.length ? <Projects rows={first} shared={shared} /> : <p className="text-base">Nothing waits for you.</p>}
      {rest.length ? <div className="border-t border-border pt-8"><Projects rows={rest} shared={false} /></div> : null}
    </section>
  );
}
