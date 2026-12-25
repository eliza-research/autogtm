// spec/engine/index.md, "Review an audience before working on its companies"
import { useState } from "react";
import type { PartProps } from "./Project.tsx";
import { toSetup } from "./route.ts";
import { prospect, useReturnFocus } from "./screen.ts";
import { button, Choice, Details, Editor, Empty, Field, Panel, primary, quiet, Row, textLink } from "./ui.tsx";
import type { Segment } from "./view.ts";

const standing = ({ status, active }: Segment, focused: boolean, held: boolean) => status === "proposed" ? "Waits for your approval" : status === "disabled" ? "Off"
  : status === "focused" ? "In focus. Other segments wait" : focused ? "Waits while another is in focus" : active || held ? "In use" : "Approved";

export function Segments({ state, project, view, can, save }: PartProps) {
  const [editing, setEditing] = useState("");
  const focus = useReturnFocus();
  const audiences = state.desks[project]?.audiences ?? [];
  const known = new Set(view.segments.map(row => row.id));
  const free = audiences.filter(row => !known.has(row.id));
  const open = (key: string) => { focus.returnTo(key); setEditing(key); };
  const close = () => setEditing("");
  const decide = (row: Segment, status: "approved" | "focused" | "disabled", message: string) => {
    focus.returnTo("row:" + row.id);
    void save({ op: "decide", id: row.id, status }, message);
  };
  const editor = (row?: Segment) => (
    <Editor binding={prospect} title={row ? "Edit " + row.name : "Add a segment"} submit="Save segment" busy={state.busy === "change"}
      note={row ? "It waits for approval again after you save." : undefined} onClose={close}
      onSave={async read => {
        const id = row?.id ?? read("id");
        const followup = { pitch: read("followupPitch"), ask: read("followupAsk") };
        const done = await save({
          op: "segment", ...(id ? { id } : {}), name: read("name"), problem: read("problem"),
          roles: read("roles").split(",").map(role => role.trim()).filter(Boolean), pitch: read("pitch"), ask: read("ask"), evidence: read("evidence"),
          ...(followup.pitch && followup.ask ? { followup } : {}),
        }, "Segment saved. It waits for approval.");
        if (done) close();
        return done;
      }}>
      {!row && free.length ? <Choice binding={prospect} first label="Audience" name="id" value={free.length === 1 ? free[0]?.id : undefined} options={free.map(item => [item.id, item.audience])} /> : null}
      <Field binding={prospect} first={!!row || !free.length} label="Name" name="name" value={row?.name} />
      <Field binding={prospect} label="Who decides" name="roles" value={row?.roles.join(", ")} hint="Job titles, separated by commas" />
      <Field binding={prospect} label="Problem they have" name="problem" value={row?.problem} long={320} />
      <Field binding={prospect} label="Pitch" name="pitch" value={row?.pitch} long={320} hint="Goes into the email word for word" />
      <Field binding={prospect} label="Ask" name="ask" value={row?.ask} long={320} />
      <Field binding={prospect} label="Follow-up pitch" name="followupPitch" value={row?.followup?.pitch} long={320} required={false}
        hint="Used once, at least 14 days after the first email, when nobody replied" />
      <Field binding={prospect} label="Follow-up ask" name="followupAsk" value={row?.followup?.ask} long={320} required={false} />
      <Field binding={prospect} label="Evidence" name="evidence" value={row?.evidence} long={320} hint="Where this comes from, with a link" />
    </Editor>
  );
  const adds = can(false) && editing !== "new" && (!audiences.length || free.length > 0);
  const add = (look: string) => (
    <button type="button" className={look} ref={focus.opener("new")} onClick={() => open("new")}
      data-story='spec/engine/index.md, "Story: Run a local prospecting pipeline"' data-quint="prospectDecision">Add a segment</button>
  );
  return (
    <Panel untitled title="Segments" actions={adds && view.segments.length ? add(button) : null}>
      {editing === "new" ? <div className="mb-4">{editor()}</div> : null}
      {!view.segments.length && editing !== "new" ? (
        <Empty title="No segments yet"><p>Name one group of people who share a problem.</p>{adds ? <div className="mt-4">{add(primary)}</div> : null}</Empty>
      ) : null}
      <ul className="space-y-2">
        {view.segments.map(row => (
          <li key={row.id} tabIndex={-1} ref={focus.holder("row:" + row.id)}>
            <Row label={row.name} title={row.name} note={row.problem} startOpen={row.status === "proposed" || view.segments.length === 1}
              status={<span className={row.active || row.status === "proposed" ? "font-medium" : "text-muted-foreground"}>{standing(row, view.segments.some(item => item.status === "focused"), !can(false))}</span>}>
              {editing === row.id ? <div className="-mx-4 lg:-mx-6">{editor(row)}</div> : <>
                <p className="max-w-prose whitespace-pre-wrap">{row.pitch} {row.ask}</p>
                {row.followup ? <p className="max-w-prose"><span className={quiet + " block"}>If nobody replies in 14 days</span>{row.followup.pitch} {row.followup.ask}</p> : null}
                <Details label="Who they are">
                  <p>{row.problem}</p>
                  <p>{row.roles.join(", ")}</p>
                  <p className="wrap-anywhere">{row.evidence}</p>
                </Details>
                <div className="flex flex-wrap gap-2">
                  {can(false) && row.status !== "approved" ? <button type="button" className={row.status === "proposed" ? primary : button}
                    onClick={() => decide(row, "approved", row.name + " is approved.")}
                    data-story='spec/engine/index.md, "Story: Run a local prospecting pipeline"' data-quint="prospectDecision">
                    {row.status === "focused" ? "End focus" : row.status === "disabled" ? "Turn on" : "Approve"}</button> : null}
                  {can(false) && row.status === "approved" ? <button type="button" className={button}
                    onClick={() => decide(row, "focused", row.name + " is in focus.")}
                    data-story='spec/engine/index.md, "Story: Run a local prospecting pipeline"' data-quint="prospectDecision">Focus on this</button> : null}
                  {can(false) ? <button type="button" className={button} ref={focus.opener(row.id)} onClick={() => open(row.id)}
                    data-story='spec/engine/index.md, "Story: Run a local prospecting pipeline"' data-quint="prospectDecision">Edit</button> : null}
                  {can(true) && row.status !== "disabled" ? <button type="button" className={button}
                    onClick={() => decide(row, "disabled", row.name + " is off.")}
                    data-story='spec/app/index.md, "Story: Work one project from research to results"' data-quint="reviewOpen">Turn off</button> : null}
                </div>
              </>}
            </Row>
          </li>
        ))}
      </ul>
      {can(false) && view.segments.length && audiences.length && !free.length ? (
        <p className="px-4 pt-6 text-muted-foreground lg:px-6">A second segment needs another audience. <a className={textLink} href={toSetup(project, "agent")}>Your agent can add one.</a></p>
      ) : null}
    </Panel>
  );
}
