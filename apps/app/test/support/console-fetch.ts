// spec/app/index.md, "Story: Approve messages and answer replies"
import { Schema as S } from "effect";
import { inboxItems, unsavedStops } from "../../src/console/messages.ts";
import {
  accountDraft, type AccountRow, type Desk, type DomainRow, type Draft, type DraftDecision, draftDecision, type NewAccount, type PipelineView, type ReplyAnswer,
  replyAnswer,
} from "../../src/console/view.ts";
import { desk, email, fieldNotes, harborDesk, now, projects } from "./console-fixture.ts";

type Body = Record<string, unknown>;
export interface Call { readonly path: string; readonly body: Body }

const json = (body: unknown, status = 200) => Response.json(body, { status });
const refuse = (error: string, status = 409) => json({ error }, status);
const asked = <T>(schema: S.Decoder<T>, body: Body) => S.decodeUnknownSync(schema, { onExcessProperty: "error" })(body);
const elsewhere = "This changed in another window.";
const slug = (text: string) => text.toLowerCase().replaceAll(/[^a-z0-9]+/gu, "-").replaceAll(/^-|-$/gu, "");

export function consoleFetch() {
  const calls: Call[] = [];
  const answers = new Map<string, () => Response | Promise<Response>>();
  const slow = new Map<string, Promise<void>>();
  let list = projects();
  const views: Record<string, PipelineView> = { "field-notes": fieldNotes(), "harbor-desk": harborDesk() };
  const desks: Record<string, Desk> = { "field-notes": desk("field-notes"), "harbor-desk": desk("harbor-desk") };
  const accounts: Record<string, readonly AccountRow[]> = { "field-notes": [{ id: "fleet-mail", channel: "email", sender: "desk@fieldnotes.example", status: "ready", dailyCap: 20,
    warmupDay: 10, profile: "Field Notes", login: "ready", owner: "maya", vaultItem: "fieldnotes desk", postalAddress: "1 Demo Plaza" }] };
  const domains: Record<string, readonly DomainRow[]> = { "field-notes": [
    { domain: "fieldnotes.example", checkable: true, note: "", report: null },
    { domain: "gmail.com", checkable: false, note: "A free mailbox. Its provider manages the records.", report: null },
  ] };
  const save = (id: string, next: Partial<PipelineView>) => {
    const view = { ...views[id] ?? harborDesk(), ...next, revision: String(calls.length).padStart(64, "0") };
    views[id] = view;
    return json(view);
  };
  const listed = () => ({ ...list, projects: list.projects.map(row => {
    const view = views[row.id];
    if (row.error || !view) return row;
    const size = (tab: "check" | "reply" | "approve" | "click") => inboxItems(tab, view, desks[row.id]?.metaCua?.triageItems ?? []).length;
    return { ...row, toCheck: size("check"), toReply: size("reply"), toApprove: size("approve"), toClick: size("click"), ...unsavedStops(view) };
  }) });
  function change(view: PipelineView, body: Body) {
    const id = view.productId;
    if (body.revision !== view.revision) return refuse(elsewhere);
    if (body.op === "decide") {
      return save(id, { segments: view.segments.map(row => row.id === body.id ? { ...row, status: body.status as "approved", active: body.status !== "disabled" } : row) });
    }
    if (body.op === "company") return save(id, { companies: view.companies.map(row => row.domain === body.domain ? { ...row, status: body.status as "excluded", held: "Set aside" } : row) });
    if (body.op === "followup") {
      const contactId = String(body.contactId);
      return save(id, { followups: [{ contactId, owner: String(body.owner), due: String(body.due), next: String(body.next), status: "open", at: now }] });
    }
    return save(id, {});
  }
  function create(view: PipelineView, contactIds: readonly string[]) {
    const made = contactIds.map((contactId): Draft => ({ actionId: "prospect-" + contactId, contactId, channel: "email", subject: "Field Notes for Northfield Transit",
      body: email("Rowan", "You are hiring two depot leads."), state: "to-approve", reason: "Read and approve this exact message", createdAt: now, to: "rowan@northfield.example",
      from: "desk@fieldnotes.example", accountId: "fleet-mail", campaign: "fleet", asset: null, approved: false, claimed: false, unsure: false, sentAt: null, proof: null }));
    return save(view.productId, { drafts: [...made, ...view.drafts] });
  }
  function settle(row: Draft, input: DraftDecision): readonly Draft[] | undefined {
    if (input.action === "report") {
      if (!row.claimed) return undefined;
      return input.answer === "not-sent" ? [] : input.answer === "sent" ? [{ ...row, state: "sent", unsure: false, reason: "Confirmed as sent.", sentAt: now, proof: input.evidence }]
        : [{ ...row, unsure: true, reason: "Check whether this went out, then say what happened." }];
    }
    if (input.action === "start") return row.approved && !row.claimed ? [{ ...row, claimed: true }] : undefined;
    if (row.claimed || row.state === "sent") return undefined;
    if (input.action === "skip") return [];
    if (input.action === "edit") {
      const first = views["field-notes"]?.people.find(person => person.contactId === row.contactId)?.name.split(" ")[0] ?? "";
      return [{ ...row, actionId: row.actionId + "-again", subject: input.subject ?? row.subject, body: email(first, input.opener) }];
    }
    return row.state === "to-approve" ? [{ ...row, state: "ready-to-click", approved: true, reason: "Approved. Send it by hand, then say what happened" }] : undefined;
  }
  function decide(view: PipelineView, input: DraftDecision) {
    const row = view.drafts.find(one => one.actionId === input.actionId);
    const receipts = view.inbox.receipts.filter(one => one.actionId !== input.actionId);
    if (!row) return receipts.length < view.inbox.receipts.length ? save(view.productId, { inbox: { ...view.inbox, receipts } }) : refuse(elsewhere);
    const next = settle(row, input);
    return next ? save(view.productId, { drafts: view.drafts.flatMap(one => one === row ? next : [one]) }) : refuse(elsewhere);
  }
  // spec/app/index.md, "A next step takes a reply off the list"
  function reply(view: PipelineView, input: ReplyAnswer) {
    const { contactId } = input;
    if (input.action === "stop") {
      return save(view.productId, { messages: view.messages.filter(row => row.contactId !== contactId), people: view.people.map(row =>
        row.contactId === contactId ? { ...row, stage: "Do not contact", reason: "They asked to stop or are on the stop list" } : row),
      inbox: { ...view.inbox, threads: view.inbox.threads.filter(row => row.contactId !== contactId) } });
    }
    if (view.messages.some(row => row.contactId === contactId && row.at > input.seenAt)) return refuse("They wrote again. Read the new reply first.");
    const later = input.action === "later";
    const { owner, next } = view.followups.find(row => row.contactId === contactId && row.status === "open") ?? { owner: "maya", next: "Answer their reply" };
    return save(view.productId, { followups: [{ contactId, owner, due: later ? input.due : "2027-03-10", next, status: later ? "open" : "done", at: view.asOf }] });
  }
  function hold(body: Body) {
    const locks = body.op === "lockdown" || body.op === "unlock";
    list = locks ? { ...list, lockdown: body.op === "lockdown" ? { reviewer: list.operator ?? "local-operator", at: now } : null }
      : { ...list, projects: list.projects.map(row => row.id === body.project ? { ...row, paused: body.op === "pause" } : row) };
    return json({ lockdown: list.lockdown, paused: list.projects.filter(row => row.paused).map(row => row.id) });
  }
  function add(body: Body) {
    const name = String(body.name), id = slug(name);
    views[id] = { ...harborDesk(), productId: id };
    list = { ...list, projects: [...list.projects, { id, name, simulated: true, paused: false, next: "Add who you want to reach.", step: "segments",
      toCheck: 0, toReply: 0, toApprove: 0, toClick: 0, stopsHere: 0, stopsElsewhere: 0, signedOut: [], error: null }] };
    return json({ ok: true, id });
  }
  function keepAccount(project: string, { id, seen: _seen, ...body }: NewAccount) {
    const kept = accounts[project] ?? [];
    const row = { id: id ?? slug(body.channel + "-" + body.sender), status: "not enrolled", dailyCap: 0, warmupDay: 0, postalAddress: null, ...kept.find(one => one.id === id), ...body };
    accounts[project] = [row, ...kept.filter(one => one.id !== row.id)];
    list = { ...list, projects: list.projects.map(one => one.id === project ? { ...one, signedOut: one.signedOut.filter(account => account.id !== row.id || row.login === "needs-login") } : one) };
  }
  function product(id: string, part: string, item: string) {
    const known = desks[id] ?? desk(id);
    if (part === "prospect-social") return json({ productId: id, simulated: true, items: [] });
    if (part !== "meta") return json(known);
    desks[id] = { ...known, metaCua: { triageItems: known.metaCua?.triageItems.filter(row => row.id !== item) ?? [] } };
    return json({ ok: true });
  }
  const answer = (path: string, body: Body): Response | Promise<Response> => {
    const special = answers.get(path);
    if (special) return special();
    const [, , area = "", first = "", id = "", part = "", , item = ""] = path.split("/");
    if (area === "console") {
      return first === "connections" ? json({ connections: { providers: [{ provider: "bluesky", checks: [{ use: "post", state: "missing", settings: [{ key: "BLUESKY_HANDLE", state: "missing" }] }] }] } })
        : product(id, part, item);
    }
    if (!first) return "name" in body ? add(body) : json(listed());
    if (first === "operator") {
      list = { ...list, operator: String(body.name) };
      return json({ operator: body.name });
    }
    if (first === "hold") return hold(body);
    const view = views[first];
    if (!view) return refuse("This project is not here.", 404);
    if (!id) return "op" in body ? change(view, body) : json(view);
    if (id === "drafts") return body.action === "create" ? create(view, body.contactIds as string[]) : decide(view, asked(draftDecision, body));
    if (id === "reply") return reply(view, asked(replyAnswer, body));
    if (id === "preview") {
      return json({ preview: "c".repeat(64), held: [], emails: (body.contactIds as string[]).map(contactId => ({ contactId, name: "Rowan Day", to: "rowan@northfield.example",
        from: "desk@fieldnotes.example", subject: "Field Notes for Northfield Transit", body: email("Rowan", "You are hiring two depot leads.") })) });
    }
    if (id === "accounts") {
      if ("sender" in body) keepAccount(first, asked(accountDraft, body));
      return json({ accounts: accounts[first] ?? [] });
    }
    if (id === "domains") {
      if ("domain" in body) domains[first] = (domains[first] ?? []).map(row => row.domain === body.domain ? { ...row, report: { domain: row.domain, checkedAt: now, state: "fix", grade: "C", provider: null,
        checks: [{ name: "SPF", state: "missing", detail: "" }], fixes: [{ type: "TXT", host: "@", issue: "Add an SPF record.", record: "v=spf1 -all" }], setups: [] } } : row);
      return json({ domains: domains[first] ?? [] });
    }
    return json({ role: "sender", digest: "d".repeat(64), briefMatches: null, next: "Prepare a handoff when you want to share.", snapshot: null, handoff: null });
  };
  return {
    calls, answers, views, desks, accounts,
    setList: (next: Partial<typeof list>) => { list = { ...list, ...next }; },
    setView: (id: string, next: Partial<PipelineView>) => { save(id, next); },
    wait: (path: string) => {
      const gate = Promise.withResolvers<void>();
      slow.set(path, gate.promise);
      return () => { slow.delete(path); gate.resolve(); };
    },
    fetch: async (input: string | URL | Request, init?: RequestInit) => {
      const path = typeof input === "string" ? input : input instanceof URL ? input.pathname : input.url;
      const body = typeof init?.body === "string" ? JSON.parse(init.body) as Body : {};
      if (init?.method === "POST") calls.push({ path, body });
      await slow.get(path);
      return await answer(path, body);
    },
  };
}
