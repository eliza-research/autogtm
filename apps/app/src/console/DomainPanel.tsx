// spec/app/index.md, "A domain check covers only the project's own domains"
import { useState } from "react";
import type { ScreenProps } from "./Console.tsx";
import { type Binding, focusOnMount, useReturnFocus, when } from "./screen.ts";
import { button, Choice, CopyButton, Dot, Empty, Panel, quiet, type Tone } from "./ui.tsx";
import type { DomainReport } from "./view.ts";

const own: Binding = { "data-story": 'spec/app/index.md, "Story: Set up projects, accounts and domains"', "data-quint": "domainCheckable" };
const words: Record<DomainReport["state"], readonly [string, Tone]> = {
  ready: ["Ready for email", "ok"], fix: ["Needs records", "bad"], unknown: ["Could not check, try again", "warn"],
};

function Records({ report, onClose }: { report: DomainReport; onClose: () => void }) {
  const [setupId, setSetupId] = useState(report.setups[0]?.id ?? "");
  const setup = report.setups.find(row => row.id === setupId);
  return (
    <aside aria-label={"Records for " + report.domain} tabIndex={-1} ref={focusOnMount} className="space-y-4 border-t border-border bg-background px-4 py-4 outline-none lg:px-6"
      onKeyDown={event => { if (event.key === "Escape") onClose(); }}>
      <div className="flex items-start justify-between gap-2">
        <div><h3 className="font-semibold">{report.domain}</h3><p className={quiet}>Checked {when(report.checkedAt)}. {report.provider ?? ""}</p></div>
        <button type="button" className={button} onClick={onClose}>Close</button>
      </div>
      <ul className="grid gap-2 sm:grid-cols-2">
        {report.checks.map(row => (
          <li key={row.name}><p className="flex items-center gap-1.5 font-medium"><Dot tone={row.state === "ok" ? "ok" : row.state === "missing" ? "bad" : "warn"} />{row.name}: {row.state === "ok" ? "found" : row.state === "missing" ? "missing" : "not known"}</p>
            {row.detail ? <p className="font-mono text-xs text-muted-foreground wrap-anywhere">{row.detail}</p> : null}</li>
        ))}
      </ul>
      {report.fixes.length ? <ul className="space-y-3">
        {report.fixes.map(row => (
          <li key={row.type + row.issue}><p>{row.issue}</p>
            <div className="mt-1 flex flex-wrap items-center gap-2"><code className="min-w-0 font-mono text-xs wrap-anywhere">{row.type} {row.host} {row.record}</code><CopyButton value={row.record} label="Copy value" name={"Copy the " + row.type + " value for " + row.host} /></div></li>
        ))}
      </ul> : null}
      {setup ? (
        <div className="space-y-2">
          <div className="max-w-sm"><Choice binding={own} label="Records for a mail provider" value={setup.id} onChange={setSetupId} options={report.setups.map(row => [row.id, row.name])} /></div>
          <p className={quiet}>{setup.summary}</p>
          <ul className="space-y-2">
            {setup.records.map(row => (
              <li key={row.type + row.host + row.value} className="flex flex-wrap items-center gap-2"><code className="min-w-0 font-mono text-xs wrap-anywhere">{row.type} {row.host} {row.priority ?? ""} {row.value}</code>
                <CopyButton value={row.value} label="Copy value" name={"Copy the " + row.type + " value for " + row.host} /></li>
            ))}
          </ul>
        </div>
      ) : null}
    </aside>
  );
}

export function DomainPanel({ store, state, project }: ScreenProps & { project: string }) {
  const [open, setOpen] = useState("");
  const focus = useReturnFocus();
  const rows = state.setups[project]?.domains;
  return (
    <Panel title="Domains" note="Public DNS records of this project's own domains. A live ledger checks each one once when you open Setup.">
      {rows && !rows.length ? <Empty title="No domains yet"><p>Add a website or an email account first.</p></Empty> : null}
      <ul className="divide-y divide-border border-y border-border empty:hidden">
        {rows?.map(({ domain, checkable, note, report }) => (
          <li key={domain}>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 lg:px-6">
              <div className="min-w-0 flex-1"><p className="font-medium wrap-anywhere">{domain}</p>
                <p className="flex items-center gap-1.5 text-xs"><Dot tone={report ? words[report.state][1] : "quiet"} />{report ? words[report.state][0] + (report.grade ? " · " + report.grade : "") : note || (state.checking === domain ? "Checking now" : "Not checked yet")}</p></div>
              {report && report.state !== "unknown" && open !== domain ? <button type="button" className={button} ref={focus.opener(domain)} onClick={() => { focus.returnTo(domain); setOpen(domain); }}>Show records</button> : null}
              {checkable ? <button type="button" className={button} aria-disabled={!!state.busy} onClick={() => void store.checkDomain(project, domain)}
                data-story='spec/app/index.md, "Story: Set up projects, accounts and domains"' data-quint="domainCheckable">{state.busy === "domain:" + domain || state.checking === domain ? "Checking" : report ? "Check again" : "Check now"}</button> : null}
            </div>
            {report && open === domain ? <Records report={report} onClose={() => setOpen("")} /> : null}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
