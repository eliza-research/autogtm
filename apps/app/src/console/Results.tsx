// spec/app/index.md, "Six steps lead from a segment to a result"
import { useState } from "react";
import type { PartProps } from "./Project.tsx";
import { toInbox, toProject } from "./route.ts";
import { day, prospect, shortDay, useReturnFocus, word } from "./screen.ts";
import { Bars, button, Choice, Details, Editor, Empty, Field, Panel, primary, quiet, textLink } from "./ui.tsx";
import type { PipelineView } from "./view.ts";

type Result = PipelineView["results"][number];
type Total = Pick<Result, "emailed" | "replied" | "meetings">;

const enough = 100;
const share = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 1 });
const rate = ({ emailed, replied }: Total) => emailed ? replied / emailed : 0;
const plural = (count: number, one: string) => String(count) + " " + one + (count === 1 ? "" : "s");
const answered = (row: Total) =>
  (row.emailed < enough ? String(row.replied) : share.format(rate(row))) + " of " + String(row.emailed) + " replied" + (row.meetings ? ", " + plural(row.meetings, "meeting") : "");
const byReplies = (rows: readonly Result[]) => rows.toSorted((a, b) => b.replied - a.replied || a.emailed - b.emailed)
  .map(row => ({ label: word(row.label), value: row.replied, of: row.emailed, text: answered(row) }));

function ahead(best: Total, worst: Total) {
  const all = (best.replied + worst.replied) / (best.emailed + worst.emailed);
  return rate(best) - rate(worst) > 2 * Math.sqrt(all * (1 - all) * (1 / best.emailed + 1 / worst.emailed));
}

function advice(rows: readonly Result[], { emailed, replied, meetings }: Total) {
  if (emailed < enough) return "It is too early to change the pitch. Look again at " + String(enough) + " emailed.";
  if (!replied) return "Nobody has replied. Change the pitch before you write to more people.";
  const judged = rows.filter(row => row.emailed >= enough).toSorted((a, b) => rate(b) - rate(a));
  const [best] = judged, worst = judged.at(-1);
  if (best && worst && ahead(best, worst)) return best.label + " reply more often than " + worst.label + ". Send more to the first, or change the pitch for the second.";
  if (!meetings && replied >= 10) return "People reply, but nobody has booked a meeting. Try a smaller ask.";
  return judged.length > 1 ? "No segment is clearly ahead." : "Email " + String(enough) + " people in a second segment to compare.";
}

function Outreach({ project, row: { toApprove, toClick }, view }: PartProps) {
  const rows = view.results.filter(row => row.kind === "segment" && row.emailed > 0);
  const signals = view.results.filter(row => row.kind === "signal" && row.emailed > 0);
  const sum = (key: keyof Total) => rows.reduce((total, row) => total + row[key], 0);
  const total = { emailed: sum("emailed"), replied: sum("replied"), meetings: sum("meetings") };
  const unsure = view.drafts.filter(row => row.unsure && row.contactId).length;
  const missing = unsure ? (
    <p><a className={textLink} href={toInbox(project, "check")}>{unsure === 1 ? "1 email may have been sent. It is" : String(unsure) + " emails may have been sent. They are"} not counted here.</a></p>
  ) : null;
  if (!total.emailed) {
    const [href, label] = toApprove ? [toInbox(project, "approve"), "Read what waits for approval"] : toClick ? [toInbox(project, "click"), "Send what is approved"]
      : [toProject(project, "email"), "Choose who to email"];
    return <Empty title="Nothing sent yet">{missing}<a className={primary + " mt-4"} href={href}>{label}</a></Empty>;
  }
  const part = (value: number) => String(value) + (total.emailed < enough ? "" : " (" + share.format(value / total.emailed) + ")");
  return (
    <div className="space-y-10 px-4 lg:px-6">
      <div className="space-y-6">
        <div className="space-y-1">
          <p className="max-w-prose text-base font-medium">{advice(rows, total)}</p>
          {total.emailed < enough ? null : <p><a className={textLink} href={toProject(project)}>Go to Segments</a></p>}
          {missing}
        </div>
        {total.replied + total.meetings === 0 ? <p>{total.emailed} emailed. No replies yet.</p> : <Bars rows={[{ label: "Emailed", value: total.emailed, text: String(total.emailed) }, { label: "Replied", value: total.replied, of: total.emailed, text: part(total.replied) },
          { label: "Meetings", value: total.meetings, of: total.emailed, text: part(total.meetings) }]} />}
      </div>
      {rows.length > 1 ? <section aria-label="Segments" className="space-y-4"><h3 className="text-base font-semibold">Segments</h3><Bars rows={byReplies(rows)} scale={total.emailed} /></section> : null}
      {signals.length ? <Details label="By signal"><Bars rows={byReplies(signals)} scale={total.emailed} /></Details> : null}
    </div>
  );
}

function EarlyUsers({ state, view: { asOf, learning, results, testers }, can, save }: PartProps) {
  const [adding, setAdding] = useState(false);
  const focus = useReturnFocus();
  const close = () => setAdding(false);
  if (!learning.testers && !results.some(row => row.emailed > 0)) return null;
  return (
    <Panel title="Early users" note={learning.testers ? undefined : "Note who tried it and why they left."}
      actions={can(true) && !adding ? <button type="button" className={button} ref={focus.opener("tester")} onClick={() => { focus.returnTo("tester"); setAdding(true); }}
        data-story='spec/engine/index.md, "Story: Run a local prospecting pipeline"' data-quint="prospectDecision">Log a user</button> : null}>
      {adding ? <div className="mb-6">
        <Editor binding={prospect} title="Log an early user" submit="Save" busy={state.busy === "change"} onClose={close}
          note="Use a made-up name, never a real one." onSave={async read => {
            const done = await save({
              op: "tester", alias: read("alias"), joinedOn: read("joinedOn"), leftWithin60s: read("left") === "yes", reason: read("reason"), community: read("community"),
            }, "Saved.");
            if (done) close();
            return done;
          }}>
          <Field binding={prospect} first label="Made-up name" name="alias" placeholder="tester-one" />
          <Field binding={prospect} label="Joined on" name="joinedOn" type="date" value={day(asOf)} max={day(asOf)} />
          <Choice binding={prospect} label="Left within 60 seconds" name="left" options={[["no", "No"], ["yes", "Yes"]]} />
          <Field binding={prospect} label="Where they came from" name="community" />
          <Field binding={prospect} label="What they said" name="reason" long={320} />
        </Editor>
      </div> : null}
      {learning.testers ? (
        <div className="space-y-4 px-4 lg:px-6">
          <p>{learning.testers} joined. {learning.left60s} left within 60 seconds.</p>
          <Bars rows={learning.reasons.map(({ reason, count }) => (
            { label: reason, value: count, of: learning.left60s, text: String(count) + " of " + String(learning.left60s) }))} />
          <Details label="What each user said">
            <ul className="space-y-3">
              {testers.toReversed().map(row => <li key={row.alias}><p>{row.reason}</p><p className={quiet}>{row.alias}, {row.community}, {shortDay(Date.parse(row.joinedOn + "T12:00"))}</p></li>)}
            </ul>
          </Details>
        </div>
      ) : null}
    </Panel>
  );
}

export function Results(props: PartProps) {
  return (
    <div className="space-y-12">
      <Panel untitled title="Results"><Outreach {...props} /></Panel>
      <EarlyUsers {...props} />
    </div>
  );
}
