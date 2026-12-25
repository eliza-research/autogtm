// spec/app/index.md, "Story: Approve messages and answer replies"
import type { CopiedInbox, DomainRow, PipelineView } from "../../src/console/view.ts";
import { copied, desk, email, fieldNotes, harborDesk, now, projects } from "./console-fixture.ts";

type Body = Record<string, unknown>;
export interface Call { readonly path: string; readonly body: Body }

const json = (body: unknown, status = 200) => Response.json(body, { status });

export function consoleFetch() {
  const calls: Call[] = [];
  const answers = new Map<string, () => Response | Promise<Response>>();
  let list = projects();
  const views: Record<string, PipelineView> = { "field-notes": fieldNotes(), "harbor-desk": harborDesk() };
  const inboxes: Record<string, CopiedInbox> = { "field-notes": copied(), "harbor-desk": { threads: [], activity: [], copies: [], stale: [] } };
  let accounts: Body[] = [{ id: "fleet-mail", channel: "email", sender: "desk@fieldnotes.example", status: "ready", dailyCap: 20, warmupDay: 10,
    profile: "Field Notes", login: "ready", owner: "maya", vaultItem: "fieldnotes desk", accountType: "domain_email", label: "Depot desk", notes: null }];
  let domains: DomainRow[] = [
    { domain: "fieldnotes.example", checkable: true, note: "", report: null },
    { domain: "gmail.com", checkable: false, note: "A free mailbox. Its provider manages the records.", report: null },
  ];
  const save = (id: string, next: Partial<PipelineView>) => {
    const view = { ...views[id], ...next, revision: String(calls.length).padStart(64, "0") };
    views[id] = view;
    return json(view);
  };
  function change(id: string, body: Body) {
    const view = views[id];
    if (!view) return json({ error: "Unknown project. Refresh Today." }, 404);
    if (body.revision !== view.revision) return json({ error: "Someone else changed this project. Refresh, then try again." }, 409);
    if (body.op === "decide") return save(id, { segments: view.segments.map(row => row.id === body.id ? { ...row, status: body.status as "approved", active: body.status !== "disabled" } : row) });
    if (body.op === "company") return save(id, { companies: view.companies.map(row => row.domain === body.domain ? { ...row, status: body.status as "excluded", held: "Set aside" } : row) });
    if (body.op === "followup") {
      const contactId = String(body.contactId);
      return save(id, { followups: [{ contactId, owner: String(body.owner), due: String(body.due), next: String(body.next), status: "open", at: now }] });
    }
    return save(id, {});
  }
  function thread(id: string, { op, id: key, status, text }: Body) {
    const inbox = inboxes[id];
    const row = inbox?.threads.find(item => item.id === key), entry = inbox?.activity.find(item => item.id === key);
    if (!inbox) return json({ error: "Unknown project. Refresh Today." }, 404);
    if (op === "move" && entry) {
      const moved = { ...copied().threads[0], id: "moved", platform: entry.channel, threadKey: "activity:" + entry.channel + ":" + entry.externalKey, senderName: entry.fromAddr, senderHandle: entry.fromAddr,
        subject: entry.subject ?? "", snippet: entry.bodyPreview, lastMessageAt: entry.occurredAt, suggestedReply: null, notes: null } as CopiedInbox["threads"][number];
      inboxes[id] = { ...inbox, threads: [moved, ...inbox.threads] };
      return json({ id: "moved", status: "needs_reply", before: null, stopped: false, next: "" });
    }
    if (op === "practice") {
      inboxes[id] = copied();
      return json({ id: "", status: null, before: null, stopped: false, next: "" });
    }
    if (!row) return json({ error: "No thread with this ID. List the inbox again" }, 400);
    const next = op === "draft" ? { ...row, suggestedReply: String(text) || null }
      : op === "stop" ? { ...row, status: "closed_stop" as const, suppressed: true, stopFenceHint: null } : { ...row, status: status as typeof row.status };
    inboxes[id] = { ...inbox, threads: inbox.threads.map(item => item === row ? next : item) };
    return json({ id: row.id, status: next.status, before: row.status, stopped: next.suppressed, next: "" });
  }
  function decide(id: string, { actionId, action, contactIds, answer }: Body) {
    const view = views[id];
    if (!view) return json({ error: "Unknown project. Refresh Today." }, 404);
    if (action === "create") {
      const made = (contactIds as string[]).map(contactId => ({ actionId: "prospect-" + contactId, contactId, channel: "email", subject: "Field Notes for Northfield Transit", body: email("Rowan", "You are hiring two depot leads."),
        state: "to-approve" as const, reason: "Read and approve this exact message", createdAt: now, from: "desk@fieldnotes.example", campaign: "fleet", asset: null, claimed: false }));
      return save(id, { drafts: [...made, ...view.drafts] });
    }
    return save(id, { drafts: view.drafts.flatMap(row => {
      if (row.actionId !== actionId) return [row];
      if (action === "approve") return [{ ...row, state: "ready-to-click" as const, reason: "Approved. A person sends it and records the receipt" }];
      if (action === "start") return [{ ...row, claimed: true }];
      if (action === "report" && answer === "sent") return [{ ...row, state: "sent" as const, reason: "Confirmed as sent" }];
      if (action === "report" && answer === "not-sure") return [{ ...row, reason: "Check whether this went out, then report what happened." }];
      return [];
    }) });
  }
  const answer = (path: string, body: Body): Response | Promise<Response> => {
    const special = answers.get(path);
    if (special) return special();
    const [, , area = "", first = "", id = "", part = ""] = path.split("/");
    if (area === "console") {
      if (path === "/api/console/connections") return json({ connections: { providers: [{ provider: "bluesky", checks: [{ use: "post", state: "missing", settings: [{ key: "BLUESKY_HANDLE", state: "missing" }] }] }] } });
      return part === "prospect-social" ? json({ productId: id, simulated: true, items: [] }) : json(desk(id));
    }
    if (!first) return "name" in body ? json({ ok: true }) : json(list);
    if (first === "operator") {
      list = { ...list, operator: String(body.name) };
      return json({ operator: body.name });
    }
    if (first === "hold") {
      list = body.op === "lockdown" || body.op === "unlock" ? { ...list, lockdown: body.op === "lockdown" ? { reviewer: list.operator ?? "local-operator", at: now } : null }
        : { ...list, projects: list.projects.map(row => row.id === body.project ? { ...row, paused: body.op === "pause" } : row) };
      return json(list);
    }
    const view = views[first];
    if (!view) return json({ error: "Unknown project. Refresh Today." }, 404);
    if (!id) return "op" in body ? change(first, body) : json(view);
    if (id === "drafts") return decide(first, body);
    if (id === "inbox") return "op" in body ? thread(first, body) : json(inboxes[first]);
    if (id === "preview") {
      return json({ preview: "c".repeat(64), held: [], emails: (body.contactIds as string[]).map(contactId => ({ contactId, name: "Rowan Day", to: "rowan@northfield.example",
        from: "desk@fieldnotes.example", subject: "Field Notes for Northfield Transit", body: email("Rowan", "You are hiring two depot leads.") })) });
    }
    if (id === "accounts") {
      if ("id" in body) accounts = [...accounts.filter(item => item.id !== body.id), { ...body, status: "not enrolled", dailyCap: 0, warmupDay: 0 }];
      return json({ accounts });
    }
    if (id === "domains") {
      if ("domain" in body) domains = domains.map(row => row.domain === body.domain ? { ...row, report: { domain: row.domain, checkedAt: now, state: "fix", grade: "C", provider: null,
        checks: [{ name: "SPF", state: "missing", detail: "" }], fixes: [{ type: "TXT", host: "@", issue: "Add an SPF record.", record: "v=spf1 -all" }], setups: [] } } : row);
      return json({ domains });
    }
    return json({ role: "sender", digest: "d".repeat(64), briefMatches: null, next: "Prepare a handoff when you want to share.", snapshot: null, handoff: null });
  };
  return {
    calls, answers, views, inboxes, projects: () => list,
    setList: (next: Partial<typeof list>) => { list = { ...list, ...next }; },
    fetch: (input: string | URL | Request, init?: RequestInit) => {
      const path = typeof input === "string" ? input : input instanceof URL ? input.pathname : input.url;
      const body = typeof init?.body === "string" ? JSON.parse(init.body) as Body : {};
      if (init?.method === "POST") calls.push({ path, body });
      return Promise.resolve(answer(path, body));
    },
  };
}
