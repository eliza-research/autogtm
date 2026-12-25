// spec/app/index.md, "Six steps lead from a segment to a result"
import { firstSentence, inboxItems, type InboxList, toItem } from "./messages.ts";
import { shortDay } from "./screen.ts";
import type { Company, Person, PipelineView } from "./view.ts";

export interface Letter { readonly list: InboxList; readonly href: string; readonly held: boolean }
export interface Standing { readonly place: number; readonly text: string; readonly bad?: boolean }

export function letters(view: PipelineView) {
  const found = new Map<string, Letter>();
  for (const item of [...inboxItems("todo", view, []), ...inboxItems("sent", view, [])]) {
    const contactId = item.kind === "reply" ? item.message.contactId : item.kind === "draft" ? item.draft.contactId : null;
    if (contactId && !found.has(contactId)) found.set(contactId, { list: item.list, href: toItem(item), held: item.tone === "warn" });
  }
  return found;
}

export const never: Standing = { place: 9, text: "Do not contact", bad: true };
const work: Record<Exclude<InboxList, "sent">, Standing> = {
  check: { place: 0, text: "May have been sent", bad: true }, reply: { place: 1, text: "Replied" }, approve: { place: 2, text: "Waits for approval" },
  click: { place: 3, text: "Approved" },
};
export const rest = 6;
const early = new Set(["Found", "Enriched"]);
const talking = "Finish the open conversation";
const plain = [["Already contacted in this project", "Emailed"], ["Choose this person's buying role", "Choose a role"], ["Choose the buying role", "Choose a role"],
  [talking, "Someone there answered"]] as const;
const label = (reason: string) => plain.find(([start]) => reason.startsWith(start))?.[1] ?? firstSentence(reason);
const stageOf = (stage: string): Standing => ({ place: rest, text: early.has(stage) ? "" : stage });

export function standings(view: PipelineView) {
  const mail = letters(view);
  const wave = new Map(view.wave.map(row => [row.contactId, row]));
  const steps = new Map(view.followups.filter(row => row.status === "open").map(row => [row.contactId, row.due]));
  const teams = new Map<string, Person[]>();
  for (const row of view.people) teams.set(row.domain, [...teams.get(row.domain) ?? [], row]);
  const busy = ({ contactId }: Person) => {
    const list = mail.get(contactId)?.list;
    return list !== undefined && list !== "sent" || steps.has(contactId) || !!wave.get(contactId)?.ready;
  };
  const person = (row: Person): Standing => {
    const { contactId, stage, reason, domain } = row;
    const letter = mail.get(contactId), due = steps.get(contactId), turn = wave.get(contactId);
    if (stage === "Do not contact") return never;
    if (letter && letter.list !== "sent" && !letter.held) return work[letter.list];
    if (due) return { place: 4, text: "Next step by " + shortDay(Date.parse(due + "T12:00")) };
    if (turn?.ready) return { place: 5, text: reason };
    const first = turn?.owed || reason.startsWith(talking) ? teams.get(domain)?.find(other => other.contactId !== contactId && busy(other)) : undefined;
    if (first) return { place: rest, text: "Waits for " + first.name };
    return reason === view.hold || stage === "Emailed" || stage === "Replied" ? stageOf(stage) : { place: rest, text: label(reason) };
  };
  const company = ({ domain, status, stage, held, nextAt }: Company): Standing => {
    if (status === "relationship") return { place: rest, text: "Existing relationship" };
    if (status === "excluded" || stage === "Do not contact") return never;
    const [best] = (teams.get(domain) ?? []).map(person).toSorted((a, b) => a.place - b.place);
    if (best && best.place < rest) return best;
    return !held || held === view.hold ? stageOf(stage) : { place: rest, text: label(held) + (nextAt ? ". Next try " + shortDay(nextAt) : "") };
  };
  return { mail, person, company };
}
