// spec/app/index.md, "Story: Work one project from research to results"
import { Schema as S } from "effect";

const list = <T extends S.Top>(item: T) => S.Array(item);
const time = S.NullOr(S.Int);
const reason = S.NullOr(S.String);

export const stages = ["Found", "Enriched", "Warming", "Ready", "Emailed", "Replied", "Meeting", "Closed", "Do not contact"] as const;
export const authorities = ["buyer", "approver", "champion", "user", "blocker", "contributor"] as const;
export const companyStates = ["prospect", "relationship", "excluded"] as const;
export const signalKinds = ["hiring", "funding", "competitor", "inbound", "engagement", "event", "change", "referral", "visit"] as const;
export const segmentDecisions = ["approved", "focused", "disabled"] as const;

const followup = S.Struct({ pitch: S.String, ask: S.String });
const segment = S.Struct({
  id: S.String, name: S.String, problem: S.String, roles: list(S.String), pitch: S.String, ask: S.String, evidence: S.String,
  followup: S.optionalKey(followup), status: S.Literals(["proposed", ...segmentDecisions]), active: S.Boolean,
});
const company = S.Struct({
  domain: S.String, name: S.String, segment: S.String, status: S.Literals(companyStates), value: S.Int, urgency: S.Int,
  evidence: S.String, stage: S.String, held: reason, nextAt: time,
});
const person = S.Struct({
  contactId: S.String, name: S.String, company: S.String, segment: S.String, role: S.String, title: S.String,
  stage: S.String, reason: S.String, domain: S.String, routes: list(S.String), lastTouchAt: time,
});
const buyer = S.Struct({ contactId: S.String, domain: S.String, evidence: S.String, authority: S.Literals(authorities) });
const wave = S.Struct({
  contactId: S.String, name: S.String, domain: S.String, segment: S.String, authority: S.String, score: S.Int,
  reason: S.String, ready: S.Boolean, owed: S.Boolean, pass: S.Literals([1, 2]), opener: reason,
});
const signal = S.Struct({
  domain: S.String, kind: S.Literals(signalKinds), source: S.String, observedOn: S.String, evidence: S.String, current: S.Boolean,
});
const nextStep = S.Struct({
  contactId: S.String, owner: S.String, due: S.String, next: S.String, status: S.Literals(["open", "done"]), at: S.optionalKey(S.Int),
});
const draft = S.Struct({
  actionId: S.String, contactId: S.NullOr(S.String), channel: S.String, subject: reason, body: S.String,
  state: S.Literals(["to-approve", "ready-to-click", "sent", "held"]), reason: S.String, createdAt: S.Int,
});
const letter = S.Struct({
  ...draft.fields, to: reason, from: reason, accountId: S.String, campaign: S.String, asset: reason, approved: S.Boolean, claimed: S.Boolean,
  unsure: S.Boolean, sentAt: time, proof: reason,
});
const message = S.Struct({
  id: S.String, actionId: S.NullOr(S.String), contactId: S.NullOr(S.String), accountId: S.NullOr(S.String),
  channel: S.NullOr(S.String), type: S.String, at: S.Int, text: S.String, answered: S.Boolean, next: S.String,
});
const thread = S.Struct({
  actionId: S.String, accountId: S.optionalKey(S.String), contactId: S.optionalKey(S.String), channel: S.optionalKey(S.String),
  type: S.String, at: S.Int, next: S.String,
});
const receipt = S.Struct({ actionId: S.String, accountId: S.String, channel: S.String, phase: S.String });
const mailbox = S.Struct({
  accountId: S.String, scope: S.String, status: S.Literals(["review", "clear", "failed"]), checkedAt: S.Int, lastReadAt: time,
  messages: S.Int, pending: S.Int, safety: S.Int,
});
const gmail = S.Struct({
  accountId: S.String, actionId: S.String, status: S.Literals(["unknown", "failed", "stale", "review", "clear"]),
  checkedAt: time, lastReadAt: time, pending: S.Int,
});
const counts = S.Record(S.String, S.Int);

export const pipelineView = S.Struct({
  productId: S.String, simulated: S.Boolean, asOf: S.Int, revision: S.NonEmptyString, observer: S.Boolean, enabled: S.Boolean,
  next: S.String, hold: reason, segments: list(segment), companies: list(company), people: list(person), buyers: list(buyer), wave: list(wave),
  signals: list(signal), followups: list(nextStep),
  inbox: S.Struct({ unanswered: S.Int, uncertain: S.Int, review: S.Int, threads: list(thread), receipts: list(receipt),
    triage: S.Struct({ total: S.Int, known: S.Int, unknown: S.Int, stopsToConfirm: S.Int }) }),
  nativeMail: S.Struct({ clear: S.Boolean, uncertain: S.Int, uncredited: S.Int, gmail: list(gmail) }),
  instantly: list(mailbox),
  social: S.Struct({ proposed: S.Int, reviewed: S.Int, skipped: S.Int, pending: S.Int, rehearsed: S.Int, recorded: S.Int, held: S.Int }),
  counts, pass: S.Struct({ number: S.Literals([1, 2]), remainingFirst: S.Int, opensAt: time }),
  drafts: list(draft), messages: list(message), owners: list(S.String),
  results: list(S.Struct({
    label: S.String, kind: S.Literals(["segment", "signal"]), emailed: S.Int, replied: S.Int, meetings: S.Int,
  })),
  testers: list(S.Struct({
    alias: S.String, joinedOn: S.String, leftWithin60s: S.Boolean, reason: S.String, community: S.String,
  })),
  learning: S.Struct({
    testers: S.Int, left60s: S.Int, reasons: list(S.Struct({ reason: S.String, count: S.Int })),
  }),
});

export const consoleView = S.Struct({
  ...pipelineView.fields, skipped: S.Record(S.String, S.String), drafts: list(letter), messages: list(S.Struct({ ...message.fields, address: reason })),
});

const lockdown = S.NullOr(S.Struct({ reviewer: S.String, at: S.Int }));
export const holdAnswer = S.Struct({ lockdown, paused: list(S.String) });
export const pipelineList = S.Struct({
  simulated: S.Boolean, operator: reason, lockdown,
  projects: list(S.Struct({
    id: S.String, name: S.String, simulated: S.Boolean, paused: S.Boolean, next: S.String,
    step: S.Literals(["segments", "companies", "people", "email"]), toCheck: S.Int, toReply: S.Int, toApprove: S.Int, toClick: S.Int,
    stopsHere: S.Int, stopsElsewhere: S.Int, signedOut: list(S.Struct({ id: S.String, channel: S.String, sender: S.String })), error: reason,
  })),
});

export const previewReply = S.Struct({
  preview: S.String,
  emails: list(S.Struct({ contactId: S.String, name: S.String, to: S.String, from: S.String, subject: S.String, body: S.String })),
  held: list(S.Struct({ contactId: S.String, reason: S.String })),
});

const account = S.Struct({
  id: S.String, channel: S.String, sender: S.String, status: S.String, dailyCap: S.Int, warmupDay: S.Int,
  profile: reason, login: S.Literals(["ready", "needs-login", "warming", "unknown"]), owner: reason, vaultItem: reason,
  postalAddress: reason,
});
export const accountDraft = S.Struct({
  id: S.optionalKey(S.String), channel: S.String, sender: S.String, profile: reason, login: account.fields.login, owner: reason, vaultItem: reason,
  postalAddress: S.optionalKey(S.String), seen: S.optionalKey(S.String),
});
export const accountStamp = ({ channel, sender, profile, login, owner, vaultItem, postalAddress }: typeof account.Type) =>
  JSON.stringify([channel, sender, profile, login, owner, vaultItem, postalAddress]);
export const accountList = S.Struct({ accounts: list(account) });

const dnsRecord = S.Struct({ type: S.String, host: S.String, value: S.String, priority: S.optionalKey(S.Int), purpose: S.String });
export const domainReport = S.Struct({
  domain: S.String, checkedAt: S.Int, state: S.Literals(["ready", "fix", "unknown"]), grade: S.String, provider: reason,
  checks: list(S.Struct({ name: S.String, state: S.Literals(["ok", "missing", "unknown"]), detail: S.String })),
  fixes: list(S.Struct({ type: S.String, host: S.String, issue: S.String, record: S.String })),
  setups: list(S.Struct({ id: S.String, name: S.String, summary: S.String, records: list(dnsRecord) })),
});
export const domainList = S.Struct({
  domains: list(S.Struct({ domain: S.String, checkable: S.Boolean, note: S.String, report: S.NullOr(domainReport) })),
});

export const syncStatus = S.Struct({
  role: S.String, digest: reason, briefMatches: S.NullOr(S.Boolean), next: S.String,
  snapshot: S.NullOr(S.Struct({ sequence: S.Int, asOf: S.Int })), handoff: reason,
});

const domain = S.String;
const change = [
  S.Struct({
    op: S.Literal("segment"), id: S.optionalKey(S.String), name: S.String, problem: S.String, roles: list(S.String), pitch: S.String, ask: S.String,
    evidence: S.String, followup: S.optionalKey(followup),
  }),
  S.Struct({ op: S.Literal("decide"), id: S.String, status: S.Literals(segmentDecisions) }),
  S.Struct({
    op: S.Literal("company"), domain, name: S.String, segment: S.String, status: S.Literals(companyStates), value: S.Int,
    urgency: S.Int, evidence: S.String,
  }),
  S.Struct({
    op: S.Literal("companies"), rows: list(S.Struct({
      domain, name: S.String, segment: S.String, status: S.Literals(companyStates), value: S.Int, urgency: S.Int, evidence: S.String,
    })),
  }),
  S.Struct({ op: S.Literal("buyer"), contactId: S.String, domain, authority: S.Literals(authorities), evidence: S.String }),
  S.Struct({
    op: S.Literal("signal"), domain, kind: S.Literals(signalKinds), source: S.String, observedOn: S.String, evidence: S.String,
  }),
  S.Struct({ op: S.Literal("opener"), contactId: S.String, text: S.String, source: S.String }),
  S.Struct({
    op: S.Literal("followup"), contactId: S.String, owner: S.String, due: S.String, next: S.String, status: S.Literals(["open", "done"]),
  }),
  S.Struct({
    op: S.Literal("tester"), alias: S.String, joinedOn: S.String, leftWithin60s: S.Boolean, reason: S.String, community: S.String,
  }),
] as const;
export const pipelineChange = S.Union(change);

const shown = { subject: reason, body: S.String };
export const draftDecision = S.Union([
  S.Struct({ actionId: S.String, action: S.Literal("approve"), ...shown }),
  S.Struct({ actionId: S.String, action: S.Literal("skip"), reason: S.String }),
  S.Struct({
    actionId: S.String, action: S.Literal("edit"), subject: S.optionalKey(S.String), opener: S.optionalKey(S.String),
    source: S.optionalKey(S.String),
  }),
  S.Struct({ actionId: S.String, action: S.Literal("start") }),
  S.Struct({ actionId: S.String, action: S.Literal("report"), answer: S.Literals(["sent", "not-sent", "not-sure"]), evidence: S.String }),
]);

export const replyAnswer = S.Union([
  S.Struct({ action: S.Literal("answered"), contactId: S.String, seenAt: S.Int }),
  S.Struct({ action: S.Literal("later"), contactId: S.String, seenAt: S.Int, due: S.String }),
  S.Struct({ action: S.Literal("stop"), contactId: S.String }),
]);

export type EngineView = typeof pipelineView.Type;
export type PipelineView = typeof consoleView.Type;
export type PipelineList = typeof pipelineList.Type;
export type ProjectRow = PipelineList["projects"][number];
export type Segment = PipelineView["segments"][number];
export type Company = PipelineView["companies"][number];
export type Person = PipelineView["people"][number];
export type Draft = PipelineView["drafts"][number];
export type Message = PipelineView["messages"][number];
export type PipelineChange = typeof pipelineChange.Type;
export type DraftDecision = typeof draftDecision.Type;
export type ReplyAnswer = typeof replyAnswer.Type;
export type SignedOut = ProjectRow["signedOut"][number];
export type Preview = typeof previewReply.Type;
export type AccountRow = typeof account.Type;
export type NewAccount = typeof accountDraft.Type;
export type DomainReport = typeof domainReport.Type;
export type DomainRow = typeof domainList.Type["domains"][number];
export type SyncStatus = typeof syncStatus.Type;
export type Hold = "pause" | "resume" | "lockdown" | "unlock";

const asset = S.Struct({
  id: S.String, description: S.String, format: S.String, stage: S.String, streamAvailable: S.Boolean, streamUrl: S.String,
  fileBytes: S.NullOr(S.Int), linkedDraftIds: list(S.String), firstReplyText: S.optionalKey(reason),
  gates: list(S.Struct({ stage: S.String, passed: S.Boolean, evidence: reason })),
});
const comment = S.Struct({
  id: S.String, platform: S.String, eventKind: S.String, status: S.String, redactedSnippet: S.String, draftReply: reason,
  draftFingerprint: reason, threadUrl: reason, contactId: reason, observedAt: S.Int, actionId: reason,
});
export const deskView = S.Struct({
  productId: S.String, url: S.String, channels: list(S.String), assets: list(asset),
  audiences: list(S.Struct({ id: S.String, audience: S.String })),
  accounts: list(S.Struct({
    id: S.String, channel: S.String, sender: S.String, suspended: S.Boolean, takeover: S.Boolean, dailyCap: S.Int, warmupDay: S.Int,
  })),
  metaCua: S.optionalKey(S.Struct({ triageItems: list(comment) })),
});
export const connectionList = S.Struct({
  connections: S.Struct({
    providers: list(S.Struct({
      provider: S.String,
      checks: list(S.Struct({
        use: S.String, state: S.Literals(["configured", "missing", "check-setting"]),
        settings: list(S.Struct({ key: S.String, state: S.String })),
      })),
    })),
  }),
});
export type Desk = typeof deskView.Type;
export type Asset = typeof asset.Type;
export type Comment = typeof comment.Type;
export type Connection = typeof connectionList.Type["connections"]["providers"][number];
