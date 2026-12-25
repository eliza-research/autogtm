// spec/engine/index.md, "Review an audience before working on its companies"
import { useState } from "react";
import type { PartProps } from "./Project.tsx";
import { toProject } from "./route.ts";
import { day, prospect, shortDay, useReturnFocus, word } from "./screen.ts";
import { rest, standings } from "./standing.ts";
import { button, Choice, Editor, Empty, Field, Panel, primary, quiet, type Read, Row, SearchBox, Status } from "./ui.tsx";
import { type Company, companyStates, signalKinds } from "./view.ts";

const stateWords: Record<Company["status"], string> = { prospect: "Can be contacted", relationship: "Existing relationship", excluded: "Do not contact" };

const plainDomain = (text: string) => text.trim().toLowerCase().replace(/^https?:\/\//u, "").replace(/^www\./u, "").replace(/[/?#].*$/u, "");
const isDomain = (text: string) => /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/u.test(text);
const here = (name: string) => name + " is already here. Edit it instead.";
const score = (text: string) => /^\d+$/u.test(text) && Number(text) <= 100;

function readRows(text: string, segment: string, companies: readonly Company[]) {
  const rows = [];
  const known = new Map(companies.map(row => [row.domain, here(row.name)]));
  for (const [index, line] of text.split("\n").entries()) {
    if (!line.trim()) continue;
    const place = "Line " + String(index + 1);
    const [name = "", site = "", value = "", urgency = "", ...rest] = line.split("|").map(part => part.trim());
    const evidence = rest.join(" | ");
    if (!name || !site || !evidence) return place + " needs a name, a domain, two numbers and a reason.";
    const domain = plainDomain(site);
    if (!isDomain(domain)) return place + " needs a domain such as company.example.";
    if (!score(value) || !score(urgency)) return place + " needs a value and an urgency from 0 to 100.";
    const again = known.get(domain);
    if (again) return place + ": " + again;
    known.set(domain, domain + " is already on an earlier line.");
    rows.push({ name, domain, segment, status: "prospect" as const, value: Number(value), urgency: Number(urgency), evidence });
  }
  return rows;
}

export function Companies({ store, state, project, view, can, save }: PartProps) {
  const [editing, setEditing] = useState("");
  const [query, setQuery] = useState("");
  const focus = useReturnFocus();
  const usable = view.segments.filter(row => row.active).map(row => [row.id, row.name] as const);
  const segments = new Map(view.segments.map(row => [row.id, row.name]));
  const open = (key: string) => { focus.returnTo(key); setEditing(key); };
  const close = () => setEditing("");
  const busy = state.busy === "change";
  const company = (read: Read, row?: Company) => ({
    op: "company" as const, domain: row?.domain ?? plainDomain(read("domain")), name: read("name"), segment: read("segment"),
    status: companyStates.find(item => item === read("status")) ?? "prospect", value: Number(read("value")), urgency: Number(read("urgency")), evidence: read("evidence"),
  });
  const closing = async (saved: Promise<boolean>) => {
    const done = await saved;
    if (done) close();
    return done;
  };
  const editor = (row?: Company) => (
    <Editor binding={prospect} title={row ? "Edit " + row.name : "Add a company"} submit="Save company" busy={busy} onClose={close}
      onSave={read => {
        const next = company(read, row);
        const known = row ? undefined : view.companies.find(item => item.domain === next.domain);
        return known ? store.refuse(here(known.name)) : closing(save(next, "Company saved."));
      }}>
      <Field binding={prospect} first label="Company name" name="name" value={row?.name} />
      <Field binding={prospect} label="Website domain" name="domain" value={row?.domain} readOnly={!!row} placeholder="company.example" />
      <Choice binding={prospect} label="Segment" name="segment" value={row?.segment ?? usable[0]?.[0]} options={row ? view.segments.map(item => [item.id, item.name]) : usable} />
      <Choice binding={prospect} label="Contact" name="status" value={row?.status ?? "prospect"} options={companyStates.map(item => [item, stateWords[item]])} />
      <Field binding={prospect} label="Value, 0 to 100" name="value" type="number" value={row?.value ?? 50} />
      <Field binding={prospect} label="Urgency, 0 to 100" name="urgency" type="number" value={row?.urgency ?? 50} />
      <Field binding={prospect} label="Evidence" name="evidence" value={row?.evidence} long={320} hint="Why this company fits, with a link" />
    </Editor>
  );
  const batch = (
    <Editor binding={prospect} title="Add several companies" submit="Add companies" busy={busy} onClose={close}
      note="Every line needs all five parts. All or none are added, up to 50 at a time." onSave={read => {
        const rows = readRows(read("rows"), read("segment"), view.companies);
        if (typeof rows === "string") return store.refuse(rows);
        return closing(save({ op: "companies", rows }, String(rows.length) + (rows.length === 1 ? " company added." : " companies added.")));
      }}>
      <Choice binding={prospect} first label="Segment" name="segment" value={usable[0]?.[0]} options={usable} />
      <Field binding={prospect} label="One company per line" name="rows" long={12_000} placeholder="Hill Works | hillworks.example | 70 | 60 | https://hillworks.example/jobs"
        hint="Name | domain | value | urgency | why it fits, with a link" />
    </Editor>
  );
  const signal = (row: Company) => (
    <Editor binding={prospect} title={"Add a signal for " + row.name} submit="Save signal" busy={busy} onClose={close}
      note="A public event that makes now a good time. It counts for 30 days." onSave={read => {
        const kind = signalKinds.find(item => item === read("kind"));
        return kind && closing(save({ op: "signal", domain: row.domain, kind, source: read("source"), observedOn: read("observedOn"), evidence: read("evidence") }, "Signal saved."));
      }}>
      <Choice binding={prospect} first label="What happened" name="kind" options={signalKinds.map(item => [item, word(item)])} />
      <Field binding={prospect} label="Seen on" name="observedOn" type="date" max={day(view.asOf)} />
      <Field binding={prospect} label="Public page" name="source" type="url" wide />
      <Field binding={prospect} label="What it says" name="evidence" long={320} />
    </Editor>
  );
  const standing = standings(view);
  const placed = new Map(view.companies.map(row => [row.domain, standing.company(row)]));
  const placeOf = ({ domain }: Company) => placed.get(domain)?.place ?? rest;
  const words = query.trim().toLowerCase();
  const rows = view.companies.filter(row => (row.name + " " + row.domain + " " + row.stage).toLowerCase().includes(words))
    .toSorted((a, b) => placeOf(a) - placeOf(b) || Number(!!a.held) - Number(!!b.held) || b.value * b.urgency - a.value * a.urgency);
  const adds = can(false) && usable.length > 0 && editing !== "new" && editing !== "batch";
  const add = (look: string) => <>
    <button type="button" className={look} ref={focus.opener("new")} onClick={() => open("new")}
      data-story='spec/engine/index.md, "Story: Run a local prospecting pipeline"' data-quint="prospectDecision">Add a company</button>
    <button type="button" className={button} ref={focus.opener("batch")} onClick={() => open("batch")}
      data-story='spec/engine/index.md, "Story: Run a local prospecting pipeline"' data-quint="prospectDecision">Add several</button>
  </>;
  const some = view.companies.length > 0;
  return (
    <Panel untitled title="Companies">
      {some && (adds || view.companies.length > 8) ? (
        <div className="flex flex-wrap items-end gap-2 px-4 pb-4 lg:px-6">
          {view.companies.length > 8 ? <div className="min-w-48 flex-1"><SearchBox label="Find a company" value={query} onChange={setQuery} /></div> : null}
          {adds ? <div className="ml-auto flex flex-wrap gap-2">{add(button)}</div> : null}
        </div>
      ) : null}
      {editing === "new" || editing === "batch" ? <div className="mb-4">{editing === "new" ? editor() : batch}</div> : null}
      {!some && editing !== "new" && editing !== "batch" ? (
        <Empty title="No companies yet">
          <p>{usable.length ? "Add the companies you want to reach." : "A company needs an approved segment first."}</p>
          {adds ? <div className="mt-4 flex flex-wrap justify-center gap-2">{add(primary)}</div>
            : usable.length ? null : <a className={primary + " mt-4"} href={toProject(project)}>Go to Segments</a>}
        </Empty>
      ) : null}
      {some && !rows.length ? <Empty title="No company matches" /> : null}
      <ul>
        {rows.map(row => {
          const { domain, name, segment, value, urgency, evidence, held, nextAt } = row;
          const signals = view.signals.filter(item => item.domain === domain && item.current);
          const aside = row.status !== "prospect";
          const place = placed.get(domain);
          return (
            <li key={domain} tabIndex={-1} ref={focus.holder("row:" + domain)}>
              <Row label={name} title={name} note={domain} status={place?.text ? <Status {...place} /> : null}>
                {editing === domain ? <div className="-mx-4 lg:-mx-6">{editor(row)}</div>
                  : editing === "signal:" + domain ? <div className="-mx-4 lg:-mx-6">{signal(row)}</div> : <>
                    {held && held !== view.hold && (nextAt || placeOf(row) >= rest) && !place?.text.startsWith(held) ? <p>{held}.{nextAt ? " Next try " + shortDay(nextAt) + "." : ""}</p> : null}
                    {signals.map(item => <p key={item.kind + item.source} className="wrap-anywhere"><span className="font-medium">{word(item.kind)}.</span> {item.evidence}</p>)}
                    <p className="wrap-anywhere">{evidence}</p>
                    <p className={quiet}>{segments.get(segment) ?? segment}</p>
                    <div className="flex flex-wrap gap-2">
                      {can(false) ? <button type="button" className={button} ref={focus.opener(domain)} onClick={() => open(domain)}
                        data-story='spec/engine/index.md, "Story: Run a local prospecting pipeline"' data-quint="prospectDecision">Edit</button> : null}
                      {can(false) && !aside ? <button type="button" className={button} ref={focus.opener("signal:" + domain)} onClick={() => open("signal:" + domain)}
                        data-story='spec/engine/index.md, "Story: Run a local prospecting pipeline"' data-quint="prospectDecision">Add signal</button> : null}
                      {can(true) && !aside ? <button type="button" className={button} onClick={() => {
                        focus.returnTo("row:" + domain);
                        void save({ op: "company", domain, name, segment, value, urgency, evidence, status: "excluded" }, name + " is set aside. Nobody there will be contacted.");
                      }} data-story='spec/app/index.md, "Story: Work one project from research to results"' data-quint="reviewOpen">Set aside</button> : null}
                    </div>
                  </>}
              </Row>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
