// spec/app/index.md, "A domain check covers only the project's own domains"
import { useState } from "react";
import type { ScreenProps } from "./Console.tsx";
import { type Binding, focusOnMount, useReturnFocus } from "./screen.ts";
import { button, Choice, CopyButton, Details, Dot, Panel, quiet, type Tone } from "./ui.tsx";
import type { DomainReport, DomainRow } from "./view.ts";

const own: Binding = { "data-story": 'spec/app/index.md, "Story: Set up projects, accounts and domains"', "data-quint": "domainCheckable" };
const words: Record<DomainReport["state"], readonly [string, Tone?]> = {
  ready: ["Ready for email"], fix: ["Needs records", "bad"], unknown: ["Could not check. Try again", "warn"],
};
const found = { ok: "found", missing: "missing", unknown: "not known" } as const;

function Value({ type, host, value, priority = "" }: { type: string; host: string; value: string; priority?: number | "" }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <code className="min-w-0 font-mono text-xs wrap-anywhere">{type} {host} {priority} {value}</code>
      <CopyButton value={value} label="Copy" name={"Copy the " + type + " value for " + host} />
    </div>
  );
}

function Records({ report, onClose }: { report: DomainReport; onClose: () => void }) {
  const [setupId, setSetupId] = useState(report.setups[0]?.id ?? "");
  const setup = report.setups.find(row => row.id === setupId);
  return (
    <aside aria-label={"Records for " + report.domain} tabIndex={-1} ref={focusOnMount} className="mx-4 my-2 space-y-5 rounded-panel border border-border p-4 outline-none lg:mx-6 lg:p-6"
      onKeyDown={event => { if (event.key === "Escape") onClose(); }}>
      <div className="flex items-start justify-between gap-4">
        <ul className="flex min-h-9 flex-wrap items-center gap-x-6 gap-y-1">
          {report.checks.map(row => (
            <li key={row.name} className="flex items-center gap-1.5">{row.state === "ok" ? null : <Dot tone={row.state === "missing" ? "bad" : "warn"} />}{row.name} {found[row.state]}</li>
          ))}
        </ul>
        <button type="button" className={button} onClick={onClose}>Close</button>
      </div>
      {report.fixes.length ? <ul className="space-y-4">
        {report.fixes.map(row => <li key={row.type + row.issue} className="space-y-1"><p>{row.issue}</p><Value type={row.type} host={row.host} value={row.record} /></li>)}
      </ul> : null}
      {setup ? (
        <Details label="Records from your mail provider">
          <div className="max-w-sm"><Choice binding={own} label="Mail provider" value={setup.id} onChange={setSetupId} options={report.setups.map(row => [row.id, row.name])} /></div>
          <ul className="space-y-2">
            {setup.records.map(row => <li key={row.type + row.host + row.value}><Value type={row.type} host={row.host} value={row.value} priority={row.priority} /></li>)}
          </ul>
        </Details>
      ) : null}
    </aside>
  );
}

function Status({ note, report }: Pick<DomainRow, "note" | "report">) {
  if (!report) return <p className={quiet}>{note || "Not checked yet"}</p>;
  const [label, tone] = words[report.state];
  return <p className="flex items-center gap-1.5 text-xs">{tone ? <Dot tone={tone} /> : null}{label}</p>;
}

export function DomainPanel({ store, state, project }: ScreenProps & { project: string }) {
  const [open, setOpen] = useState("");
  const focus = useReturnFocus();
  const rows = state.setups[project]?.domains;
  return (
    <Panel title="Domains">
      {rows?.length === 0 ? <p className="px-4 text-muted-foreground lg:px-6">No domains yet. Add an email account first.</p> : null}
      <ul>
        {rows?.map(({ domain, checkable, note, report }) => (
          <li key={domain}>
            <div className="flex min-h-14 flex-col gap-x-4 gap-y-2 px-4 py-2 sm:flex-row sm:items-center lg:px-6">
              <div className="min-w-0 flex-1"><p className="font-medium wrap-anywhere">{domain}</p><Status note={note} report={report} /></div>
              <div className="flex flex-wrap gap-2 empty:hidden">
                {report?.state === "fix" && open !== domain ? <button type="button" className={button} ref={focus.opener(domain)} onClick={() => { focus.returnTo(domain); setOpen(domain); }}
                  data-story='spec/app/index.md, "Story: Set up projects, accounts and domains"' data-quint="domainCheckable">Show records</button> : null}
                {checkable ? <button type="button" className={button} aria-disabled={!!state.busy} onClick={() => void store.checkDomain(project, domain)}
                  data-story='spec/app/index.md, "Story: Set up projects, accounts and domains"' data-quint="domainCheckable">{state.busy === "domain:" + domain ? "Checking" : report ? "Check again" : "Check now"}</button> : null}
              </div>
            </div>
            {report?.state === "fix" && open === domain ? <Records report={report} onClose={() => setOpen("")} /> : null}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
