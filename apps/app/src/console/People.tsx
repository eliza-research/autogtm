// spec/app/index.md, "Six steps lead from a segment to a result"
import { useState } from "react";
import type { InboxList } from "./messages.ts";
import { NextStep } from "./NextStep.tsx";
import type { PartProps } from "./Project.tsx";
import { toProject, toSetup } from "./route.ts";
import { channelName, knownPages, prospect, shortDay, useReturnFocus, word } from "./screen.ts";
import { standings } from "./standing.ts";
import { button, Choice, control, Editor, Empty, Field, Panel, primary, quiet, Row, SearchBox, Status } from "./ui.tsx";
import { authorities, type Person, stages } from "./view.ts";

const actions: Record<InboxList, string> = {
  check: "Check the message", reply: "Read the reply", approve: "Read the draft", click: "Open the message", sent: "See what was sent",
};
const early = new Set<string>(["Found", "Enriched"]);

export function People({ state, project, view, can, save }: PartProps) {
  const [editing, setEditing] = useState("");
  const [query, setQuery] = useState("");
  const [stage, setStage] = useState("all");
  const focus = useReturnFocus();
  const close = () => setEditing("");
  const closing = async (saved: Promise<boolean>) => {
    const done = await saved;
    if (done) close();
    return done;
  };
  const busy = state.busy === "change";
  const openers = new Map(view.wave.map(row => [row.contactId, row]));
  const buyers = new Map(view.buyers.map(row => [row.contactId, row]));
  const steps = new Map(view.followups.filter(row => row.status === "open").map(row => [row.contactId, row]));
  const standing = standings(view);
  const letters = standing.mail;
  const placed = new Map(view.people.map(row => [row.contactId, standing.person(row)]));
  const placeOf = ({ contactId }: Person) => placed.get(contactId)?.place ?? 0;
  const words = query.trim().toLowerCase();
  const rows = view.people.filter(row => (stage === "all" || row.stage === stage) &&
    [row.name, row.company, row.title, row.domain].join(" ").toLowerCase().includes(words)).toSorted((a, b) => placeOf(a) - placeOf(b));
  const open = (key: string) => { focus.returnTo(key); setEditing(key); };
  const companies = view.companies.filter(row => row.status === "prospect").map(row => [row.domain, row.name] as const);

  const role = (row: Person) => (
    <Editor binding={prospect} title={"Role of " + row.name} submit="Save role" busy={busy} onClose={close}
      note="Only someone who can decide gets an email." onSave={read => {
        const authority = authorities.find(item => item === read("authority"));
        return authority && closing(save({ op: "buyer", contactId: row.contactId, domain: read("domain"), authority, evidence: read("evidence") }, row.name + "'s role is saved."));
      }}>
      <Choice binding={prospect} first label="Company" name="domain" value={row.domain} options={companies} />
      <Choice binding={prospect} label="Role in the decision" name="authority" value={buyers.get(row.contactId)?.authority} options={authorities.map(item => [item, word(item)])} />
      <Field binding={prospect} label="Evidence" name="evidence" value={buyers.get(row.contactId)?.evidence} long={320} hint="Where you saw it, with a link" />
    </Editor>
  );
  const opening = (row: Person) => (
    <Editor binding={prospect} title={"Opening sentence for " + row.name} submit="Save sentence" busy={busy} onClose={close}
      note="One true sentence about them, with no link. It goes before the pitch." onSave={read =>
        closing(save({ op: "opener", contactId: row.contactId, text: read("text"), source: read("source") }, "Opening sentence saved."))}>
      <Field binding={prospect} first label="Opening sentence" name="text" value={openers.get(row.contactId)?.opener ?? ""} long={240} />
      <Field binding={prospect} label="Public page it comes from" name="source" type="url" wide list={knownPages(view, row.contactId)} value={knownPages(view, row.contactId)[0]} />
    </Editor>
  );
  const detail = (row: Person) => {
    const { contactId: id, reason, routes, lastTouchAt } = row;
    const step = steps.get(id);
    const opener = openers.get(id)?.opener;
    const letter = letters.get(id);
    const authority = buyers.get(id)?.authority;
    const stopped = row.stage === "Do not contact";
    const mailed = letter?.list === "sent" || stages.findIndex(item => item === row.stage) >= stages.indexOf("Emailed");
    return (
      <>
        {reason === view.hold || letter && letter.list !== "sent" && !letter.held && !stopped ? null : <p>{reason.replace(/[.]?$/u, ".")}</p>}
        {step && !stopped ? <p><span className="font-medium">{word(step.owner)} by {shortDay(Date.parse(step.due + "T12:00"))}:</span> {step.next}</p> : null}
        {opener && !mailed ? <p className="max-w-prose wrap-anywhere"><span className={quiet + " block"}>The email opens with</span>{opener}</p> : null}
        <p className={quiet}>{[authority ? word(authority) : "", ...routes.length ? routes.map(channelName) : ["No address or profile yet"],
          lastTouchAt ? "Last contact " + shortDay(lastTouchAt) : "Never contacted"].filter(Boolean).join(" · ")}</p>
        <div className="flex flex-wrap gap-2">
          {letter ? <a className={letter.list === "sent" || stopped ? button : primary} href={letter.href}>{actions[letter.list]}</a> : null}
          {can(false) && !stopped && companies.length ? <button type="button" className={button} ref={focus.opener("role:" + id)} onClick={() => open("role:" + id)}
            data-story='spec/engine/index.md, "Story: Run a local prospecting pipeline"' data-quint="prospectDecision">{authority ? "Change role" : "Set role"}</button> : null}
          {can(false) && !mailed && authority ? <button type="button" className={button} ref={focus.opener("open:" + id)} onClick={() => open("open:" + id)}
            data-story='spec/engine/index.md, "Story: Run a local prospecting pipeline"' data-quint="prospectDecision">Opening sentence</button> : null}
          {can(true) && !stopped ? <button type="button" className={button} ref={focus.opener("step:" + id)} onClick={() => open("step:" + id)}
            data-story='spec/app/index.md, "Story: Work one project from research to results"' data-quint="reviewOpen">Next step</button> : null}
        </div>
      </>
    );
  };
  const form = (row: Person) => {
    if (editing === "role:" + row.contactId) return role(row);
    if (editing === "open:" + row.contactId) return opening(row);
    return editing === "step:" + row.contactId ? (
      <NextStep view={view} contactId={row.contactId} name={row.name} operator={state.list?.operator ?? ""} busy={busy} submit="Save next step"
        note="Who does what, and by when." onClose={close} onSave={change => closing(save(change, "Next step saved."))} />
    ) : null;
  };
  return (
    <Panel untitled title="People">
      {view.people.length > 8 ? (
        <div className="flex flex-wrap gap-2 px-4 pb-4 lg:px-6">
          <div className="min-w-48 flex-1"><SearchBox label="Find a person" value={query} onChange={setQuery} /></div>
          <select aria-label="Stage" value={stage} onChange={event => setStage(event.target.value)} className={control + " sm:max-w-52"}
            data-story='spec/app/index.md, "Story: Work one project from research to results"' data-quint="isSection">
            <option value="all">All stages</option>
            {stages.filter(item => view.counts[item] && !early.has(item)).map(item => <option key={item} value={item}>{item} ({view.counts[item]})</option>)}
          </select>
        </div>
      ) : null}
      {view.people.length ? null : (
        <Empty title="No people yet">{view.companies.length
          ? <><p>Your agent adds the people at these companies.</p><a className={primary + " mt-4"} href={toSetup(project, "agent")}>Connect an agent</a></>
          : <><p>Start with the companies you want to reach.</p><a className={primary + " mt-4"} href={toProject(project, "companies")}>Go to Companies</a></>}</Empty>
      )}
      {view.people.length && !rows.length ? <Empty title="Nobody matches" /> : null}
      <ul>
        {rows.map(row => {
          const editor = form(row);
          const place = placed.get(row.contactId);
          return (
            <li key={row.contactId}>
              <Row label={row.name} title={row.name} note={[row.title || word(row.role), row.company].filter(Boolean).join(", ")} status={place?.text ? <Status {...place} /> : null}>
                {editor ? <div className="-mx-4 lg:-mx-6">{editor}</div> : detail(row)}
              </Row>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
