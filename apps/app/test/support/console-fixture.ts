// spec/app/index.md, "Story: See what every project needs today"
import type { CopiedInbox, Desk, PipelineList, PipelineView, ProjectRow } from "../../src/console/view.ts";

export const now = Date.parse("2027-03-10T15:00:00Z");
const day = 86_400_000;
const pitch = "Field Notes keeps inspection records with each vehicle.", ask = "Could we show you one shift handover?";
const footer = "desk@fieldnotes.example · 1 Demo Plaza\nReply STOP to opt out.";
export const email = (first: string, opener = "") => ["Hi " + first + ",", ...(opener ? [opener] : []), pitch + " " + ask, footer].join("\n\n");

const people: PipelineView["people"] = [
  ["rowan", "Rowan Day", "Northfield Transit", "northfield.example", "Ready", "Ready for a first email"],
  ["sam", "Sam Reed", "Hill Works", "hillworks.example", "Replied", "They answered. Say what happens next"],
  ["drew", "Drew Lane", "West Bay", "westbay.example", "Emailed", "Waiting for an answer"],
  ["noor", "Noor Ellis", "Lakeside Freight", "lakeside.example", "Warming", "Followed 3 days ago"],
  ["kit", "Kit Marsh", "Lakeside Freight", "lakeside.example", "Found", "No verified address"],
  ["ash", "Ash Vale", "Quarry Lines", "quarry.example", "Do not contact", "Opted out or suppressed"],
].map(([contactId, name, company, domain, stage, reason], index) => ({
  contactId, name, company, domain, stage, reason, segment: "fleet", role: "buyer", title: "Operations director",
  routes: stage === "Found" ? [] : ["email"], lastTouchAt: index % 2 ? now - index * day : null,
}));

const draft = (actionId: string, contactId: string | null, state: PipelineView["drafts"][number]["state"], body: string, extra: Partial<PipelineView["drafts"][number]> = {}) => ({
  actionId, contactId, channel: "email", subject: "Field Notes for " + (people.find(row => row.contactId === contactId)?.company ?? "fleets"), body, state,
  reason: state === "to-approve" ? "Read and approve this exact message" : "", createdAt: now - 1000, from: "desk@fieldnotes.example", campaign: "fleet-pilot",
  asset: null, claimed: false, ...extra,
});

export function fieldNotes(): PipelineView {
  return {
    productId: "field-notes", simulated: true, asOf: now, revision: "a".repeat(64), observer: false, enabled: true,
    next: "Read and approve the prepared emails. 2 waiting.",
    segments: [
      { id: "fleet", name: "Fleet teams", problem: "Inspection notes get lost at shift change.", roles: ["Operations director", "Fleet manager"], pitch, ask,
        evidence: "Interviews, https://fieldnotes.example/notes", followup: { pitch: "One short follow-up on inspection records.", ask: "Is this worth ten minutes?" }, status: "approved", active: true },
      { id: "yards", name: "Rental yards", problem: "Returns are checked twice.", roles: ["Yard manager"], pitch: "Check a return once.", ask: "Could we show you?",
        evidence: "Two calls", status: "proposed", active: false },
    ],
    companies: [
      { domain: "northfield.example", name: "Northfield Transit", segment: "fleet", status: "prospect", value: 90, urgency: 72, evidence: "Open roles, https://northfield.example/careers", stage: "Ready", held: null, nextAt: null },
      { domain: "lakeside.example", name: "Lakeside Freight", segment: "fleet", status: "prospect", value: 60, urgency: 50, evidence: "Trade directory", stage: "Warming", held: "Wait 14 days between contacts at one company", nextAt: now + 5 * day },
      { domain: "quarry.example", name: "Quarry Lines", segment: "fleet", status: "relationship", value: 40, urgency: 20, evidence: "Existing customer", stage: "Do not contact", held: "Existing relationship", nextAt: null },
    ],
    people, buyers: [{ contactId: "rowan", domain: "northfield.example", evidence: "Team page, https://northfield.example/team", authority: "buyer" }],
    wave: [
      { contactId: "rowan", name: "Rowan Day", domain: "northfield.example", segment: "fleet", authority: "buyer", score: 88, reason: "Ready", ready: true, pass: 1, opener: "You are hiring two depot leads." },
      { contactId: "noor", name: "Noor Ellis", domain: "lakeside.example", segment: "fleet", authority: "approver", score: 61, reason: "Wait 14 days between contacts at one company", ready: false, pass: 1, opener: null },
    ],
    signals: [{ domain: "northfield.example", kind: "hiring", source: "https://northfield.example/careers", observedOn: "2027-03-01", evidence: "Two open depot roles", current: true }],
    followups: [],
    inbox: { unanswered: 1, uncertain: 1, review: 0, threads: [{ actionId: "mail-sam", accountId: "fleet-mail", contactId: "sam", channel: "email", type: "positive", at: now - 7200_000, next: "Offer two times" }],
      receipts: [{ actionId: "mail-lost", accountId: "fleet-mail", channel: "email", phase: "Uncertain" }],
      triage: { total: 6, known: 0, unknown: 2, stopsToConfirm: 1 } },
    nativeMail: { clear: true, uncertain: 0, uncredited: 0, gmail: [] }, instantly: [],
    social: { proposed: 0, reviewed: 0, skipped: 0, pending: 0, rehearsed: 0, recorded: 0, held: 0 },
    counts: { Found: 1, Enriched: 0, Warming: 1, Ready: 1, Emailed: 1, Replied: 1, Meeting: 0, Closed: 0, "Do not contact": 1 },
    pass: { number: 1, remainingFirst: 2, opensAt: null },
    drafts: [
      draft("prospect-noor", "noor", "to-approve", email("Noor")),
      draft("post-held", null, "held", "Target: public\nInspection notes that stay with the van.\n\nFirst reply: https://fieldnotes.example/demo\nNeeds Legal Review: yes, pricing line",
        { channel: "x", subject: null, reason: "Settle this first: Needs Legal Review: yes, pricing line", from: "fieldnotes" }),
      draft("prospect-kit", "kit", "to-approve", email("Kit")),
      draft("prospect-drew-2", "drew", "to-approve", email("Drew"), { from: null }),
      draft("mail-ready", "drew", "ready-to-click", email("Drew"), { claimed: true, reason: "Approved. A person sends it and records the receipt" }),
      draft("mail-sam", "sam", "sent", email("Sam"), { reason: "Confirmed as sent", createdAt: now - day }),
    ],
    messages: [{ id: "reply-sam", actionId: "mail-sam", contactId: "sam", accountId: "fleet-mail", channel: "email", type: "positive", at: now - 7200_000,
      text: "This looks useful.\nCan you send the checklist before Friday?", answered: false, next: "Offer two times" }],
    owners: ["office"],
    results: [{ label: "Fleet teams", kind: "segment", emailed: 2, replied: 1, meetings: 0 }, { label: "hiring", kind: "signal", emailed: 1, replied: 1, meetings: 0 }],
    testers: [{ alias: "tester-one", joinedOn: "2027-03-02", leftWithin60s: true, reason: "Could not find the start button", community: "Fleet forum" }],
    learning: { testers: 1, left60s: 1, reasons: [{ reason: "Could not find the start button", count: 1 }] },
  };
}

export function harborDesk(): PipelineView {
  return { ...fieldNotes(), productId: "harbor-desk", next: "Propose a segment with evidence, buying roles, pitch and ask.", segments: [], companies: [], people: [], buyers: [], wave: [], signals: [],
    inbox: { unanswered: 0, uncertain: 0, review: 0, threads: [], receipts: [], triage: { total: 0, known: 0, unknown: 0, stopsToConfirm: 0 } }, drafts: [], messages: [], owners: [], results: [], testers: [],
    learning: { testers: 0, left60s: 0, reasons: [] }, counts: {}, pass: { number: 1, remainingFirst: 0, opensAt: null } };
}

const thread = (id: string, platform: string, senderName: string, senderHandle: string, subject: string, extra: Partial<CopiedInbox["threads"][number]> = {}): CopiedInbox["threads"][number] => ({
  id, platform, threadKey: platform + ":" + id, senderName, senderHandle, subject, snippet: subject, status: "needs_reply", priority: "normal", lastMessageAt: now - 3 * 3600_000,
  suggestedReply: null, notes: null, contactId: null, suppressed: false, stopFenceHint: null, ...extra,
});

export const copied = (): CopiedInbox => ({
  threads: [
    thread("pull", "github", "Noa Finch", "@noa-finch", "Setup notes review", { priority: "urgent", lastMessageAt: now - 1800_000, threadKey: "https://github.com/fieldnotes/van-notes/pull/12",
      snippet: "I left two questions here: https://github.com/fieldnotes/van-notes/commit/0123456789abcdef0123456789abcdef01234567.\nNot a page: javascript:alert(1)",
      suggestedReply: "Thanks. I will answer both today.", notes: "Wants an offline mode\nURL: https://github.com/fieldnotes/van-notes/pull/12" }),
    thread("hall", "linkedin", "Wren Hale", "wren-hale", "Two depots on one calendar", { status: "hot_update" }),
    thread("off", "email", "Lee North", "lee@north-arcade.example", "Please take us off your list", { status: "closed_stop", stopFenceHint: { target: "lee@north-arcade.example" }, lastMessageAt: now - 5 * day }),
    thread("later", "reddit", "Mika Frost", "@mika_frost", "Back in May", { status: "waiting_on_them" }),
    thread("read", "discord", "Ola Berg", "ola", "Nice release", { status: "seen" }),
    thread("over", "email", "Ivo Lund", "ivo@harbor.example", "All set, thank you", { status: "resolved" }),
  ],
  activity: [
    { id: "ask", channel: "email", accountLabel: "Desk", accountType: "proton_mail", direction: "inbound", status: "received", externalKey: "m:7", fromAddr: "pia@quay.example", toAddr: "desk@fieldnotes.example",
      subject: "Can we talk Thursday?", bodyPreview: "Can we talk Thursday?\nNotes: https://quay.example/plans/" + "long-".repeat(20) + "end", permalink: null, occurredAt: now - 600_000, syncedAt: now - 300_000, metrics: null },
    { id: "post", channel: "x", accountLabel: "X @fieldnotes", accountType: "social", direction: "published", status: "published", externalKey: "x:1", fromAddr: "@fieldnotes", toAddr: null,
      subject: null, bodyPreview: "Inspection notes that stay with the van.", permalink: "https://x.com/fieldnotes/status/1", occurredAt: now - day, syncedAt: now - 9 * 3600_000, metrics: { views: 4200, likes: 128 } },
    { id: "out", channel: "email", accountLabel: "Desk", accountType: "domain_email", direction: "outbound", status: "sent", externalKey: "m:3", fromAddr: "desk@fieldnotes.example", toAddr: "press@news.example",
      subject: "Our depot numbers", bodyPreview: "Sharing the numbers from March.", permalink: null, occurredAt: now - 2 * day, syncedAt: now - 300_000, metrics: null },
  ],
  copies: [{ channel: "email", at: now - 300_000 }, { channel: "x", at: now - 9 * 3600_000 }],
  stale: [{ channel: "x", latestSyncedAt: now - 9 * 3600_000 }, { channel: "discord", latestSyncedAt: null }],
});

const row = (id: string, name: string, view: PipelineView, extra: Partial<ProjectRow> = {}): ProjectRow => ({
  id, name, simulated: true, paused: false, next: view.next, counts: view.counts, toReply: 0, toApprove: 0, toClick: 0, nextAt: null, error: null, ...extra,
});
export const projects = (): PipelineList => ({
  simulated: true, operator: "maya", lockdown: null,
  projects: [row("field-notes", "Field Notes", fieldNotes(), { toReply: 4, toApprove: 3, toClick: 2, nextAt: now + 5 * day }), row("harbor-desk", "Harbor Desk", harborDesk())],
});

export const desk = (productId: string): Desk => ({
  productId, url: "https://fieldnotes.example/", channels: ["email", "x"], audiences: [{ id: "fleet", audience: "Fleet teams" }],
  accounts: [{ id: "fleet-mail", channel: "email", sender: "desk@fieldnotes.example", suspended: false, takeover: false, dailyCap: 20, warmupDay: 10 },
    { id: "fleet-x", channel: "x", sender: "fieldnotes", suspended: false, takeover: false, dailyCap: 4, warmupDay: 10 }],
  assets: [{ id: "walkaround", description: "Walkaround cut", format: "video/mp4", stage: "VideoQa", streamAvailable: false, streamUrl: "", fileBytes: 2_400_000, linkedDraftIds: [], firstReplyText: null,
    gates: [{ stage: "VideoScript", passed: true, evidence: "Script checked" }, { stage: "VideoQa", passed: false, evidence: null }] },
  { id: "van-card", description: "Van card", format: "image/png", stage: "VideoQa", streamAvailable: true, streamUrl: "data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=", fileBytes: 19, linkedDraftIds: [], firstReplyText: null, gates: [] }],
  metaCua: { triageItems: productId === "field-notes" ? [{ id: "comment-1", platform: "x", eventKind: "comment", status: "pending_approval", redactedSnippet: "Does this work offline?",
    draftReply: "Yes. Notes sync when you are back online.", draftFingerprint: "b".repeat(64), threadUrl: "https://x.com/fieldnotes/status/1", contactId: null, observedAt: now - 3600_000, actionId: null }] : [] },
});
