import { pageReelStorage } from "./page-reel-store.ts";
import { Schema as S } from "effect";
import { type Ledger } from "./ledger.ts";

export const id = S.String.check(S.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/));
export const text = S.NonEmptyString.check(S.isTrimmed(), S.isMaxLength(20000));
export const label = text.check(S.isMaxLength(320), S.isPattern(/^[^\p{Cc}]+$/u));
export const amount = S.Int.check(S.isGreaterThanOrEqualTo(0), S.isLessThanOrEqualTo(9000000000000));
const strings = S.mutable(S.Array(text));
const flag = S.Boolean;
const opt = S.optionalKey;
const list = S.mutable(S.Array(label));
export const motion = S.Literals(["product", "job", "recruit", "gpu", "fundraise"]);
export const role = S.Literals(["buyer", "investor", "media", "partner", "creator", "customer", "candidate", "employer", "recruiter", "writer"]);
export const play = S.Struct({
  id, title: label, trigger: label, instructions: text, deliverables: S.NonEmptyArray(id),
  metric: label, stop: label, source: label,
});
export const target = S.Struct({
  id, name: label, outcome: label, guidance: text,
  roles: S.NonEmptyArray(role), stages: S.Array(id).check(S.isBetweenLength(2, 32)),
  requirements: S.NonEmptyArray(S.Struct({ key: id.check(S.isMaxLength(64)), requirement: label })).check(S.isMaxLength(32)),
  plays: opt(S.NonEmptyArray(play).check(S.isMaxLength(20))),
});
export type Target = typeof target.Type;
const events = ["visit", "signup", "activation", "meeting", "sale", "refund", "retained", "referral", "citation", "application", "interview", "offer", "hire", "commitment", "funded"] as const;
export const experiment = S.Struct({
  id: id.check(S.isMaxLength(60)), campaign: id, audience: label, hypothesis: text,
  channels: S.mutable(S.NonEmptyArray(id)), successMetric: S.Literals([...events, "outcome"]),
});
export type Experiment = typeof experiment.Type;
export const brief = S.Struct({
  id, motion: opt(motion), name: label, url: label, description: text, audience: text, goals: strings, markets: list,
  channels: list, evidence: opt(strings), exclusions: opt(strings),
  target: opt(target), audiences: opt(S.mutable(S.NonEmptyArray(experiment).check(S.isMaxLength(100)))),
});

export const limits = S.Struct({
  communityReads: opt(amount), apolloDaily: opt(amount), apolloMonthly: opt(amount), turns: amount, sends: amount, perTask: amount, daily: amount, monthly: amount, armed: flag,
});

export const clock = S.Struct({ simulated:S.Boolean, time:amount, principal:opt(id) });
export const product = S.Struct({ brief, limits, paused: flag, created: amount, version: id, revised:opt(amount), revision:opt(amount) });
export const defaults = { turns: 50, sends: 10, perTask: 0, daily: 0, monthly: 0, armed: false };

export const accountInput = S.Struct({
  id, channel: id, sender: label, dailyCap: amount, warmupDay: amount,
  providerId: opt(label), device: opt(flag),
  mail: opt(S.Struct({ configured: flag, enabled: flag, allowlist: list, verifiedAt: amount })),
  postalAddress: opt(label), risk: amount, linkFree: flag, suspended: flag,
});
const account = S.Struct({ ...accountInput.fields, productId: id, takeover: flag, created: amount });
export const permissionScope = S.Struct({ channel:id, campaign:opt(id), expiresAt:opt(amount) });
export const prospect = S.Struct({
  id, name: label, company: label, segment: label, role, title: opt(label), industry: opt(label),
  profiles: S.Record(id, label), sources: strings, timeZone: label,
  basis: S.Literals(["research", "consent", "business", "intro"]),
  permission: opt(text), scope:opt(permissionScope), minor: flag, banned: flag, introduction: opt(text),
  fit: S.Struct({ audience: flag, market: flag, stage: flag, size: flag }),
  verifiedOn: opt(label), nextStep: opt(label), nextOn: opt(label),
});
const contact = S.Struct({
  ...prospect.fields, score: amount, stage: id, cents: amount, note: opt(text), updated: amount,
});
export type Contact = typeof contact.Type;

export const scenario = S.Literals(["positive", "negative", "stop", "bounce", "silent", "timeout", "takeover", "reject"]);
// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
export const tracking = S.Struct({
  token: S.String.check(S.isPattern(/^[a-zA-Z0-9_-]{43}$/)), origin: label, destination: opt(label),
});
const analyticsSource = S.Struct({
  id, campaign: id, audience: S.NullOr(id), origin: label, actionId: opt(id), destination: opt(label),
  contactHash: opt(id), recipientHash: opt(id), evidenceHash: id, expiresAt: amount, revoked: flag,
});
const analyticsCounts = S.Struct({
  raw: amount, accepted: amount, duplicate: amount, network: amount, host: amount, agent: amount, preload: amount,
});
export const kind = S.Literals(["research", "generate", "message", "post", "reply", "comment", "edit", "archive", "submit", "ad", "record"]);
export const draft = S.Struct({
  id, accountId: id, channel: id, kind, body: text, subject: opt(label),
  target: opt(label), contactId: opt(id), opportunityId:opt(id), source: text, campaign: id,
  amountCents: opt(amount), rights: opt(text), review: opt(text), scenario: opt(scenario),
  altText:opt(text), link:opt(text), original:opt(S.Boolean),
  provider: opt(S.Boolean), privacy: opt(S.Literals(["public","private","unlisted"])), imageUrl: opt(label), videoUrl: opt(label), madeForKids: opt(flag), synthetic: opt(flag),
  dueAt: opt(amount), asset: opt(id), parent: opt(id), tracking: opt(tracking),
});
export const communityBinding = S.Struct({ key:id, digest:id, fingerprint:id, transport:label });
const packet = S.Struct({ ...draft.fields, community:opt(communityBinding), briefHash:opt(id), opportunityHash:opt(id), productId: id, sender: label, target: label, accountHash:id, assetHash:opt(id) });
const dispatch = S.Struct({ phase: S.Literals(["Draft", "Approved", "Reserved", "Uncertain", "Confirmed", "Cancelled"]), attempts: amount });
export const metrics = S.Struct({ spentCents: amount, impressions: amount, clicks: amount });
export const performance = S.Struct({ actionId:id, observed:amount, evidence:text, ...metrics.fields });
const action = S.Struct({
  packet, fingerprint: id, state: dispatch, created: amount, reviewedBy: opt(label), reservedAt: opt(amount), providerSubmittedAt: opt(amount),
  flight: opt(S.Struct({ tokenHash: id, until: amount })), erased: opt(flag), receiptHash: opt(id),
  pendingReceipt: opt(text), receipt: opt(text), result: opt(text), metrics: opt(metrics), verifiedAt: opt(amount),
  providerStage: opt(S.Literals(["upload","publishing","candidate"])),
  mediaAttestation: opt(S.Struct({reviewer:label,assetHash:id,at:amount})),
});
export type Action = typeof action.Type;
export const replyInput = S.Struct({
  id, actionId: id, from: label, body: text, subject: opt(label), headers: opt(S.Record(S.String, S.String)),
});
const reply = S.Struct({ id, actionId: id, review:opt(flag), matched:opt(flag), type: S.Literals(["positive", "objection", "decline", "stop", "bounce", "delay", "away", "minor", "report", "neutral"]), human: flag, at: amount, digest: id, nextStep: label });
const observation = S.Struct({
  url: label, title: S.String, summary: S.String, facts: strings, profiles: S.Record(S.String, S.String),
  recommendations: strings, origin: opt(S.Literals(["page", "document"])), error: opt(text), at: amount, usable: flag,
});

const work = S.Struct({
  id, version: id, inputs: opt(id), token: id, agent: label, expires: amount, assigned: amount,
  status: S.Literals(["leased", "ready", "blocked"]), report: opt(S.Json),
});
const block = S.Struct({ at: amount, reason: label });
const usage = S.Struct({ turns: amount });
export const resultInput = S.Struct({
  id, actionId: id, event: S.Literals(events),
  valueCents: opt(amount), evidence: text, originalId: opt(id),
});
const result = S.Struct({ ...resultInput.fields, at: amount, subject: opt(S.String.check(S.isPattern(/^[a-f0-9]{64}$/u))) });

const asset = S.Struct({ id, digest: id, format: label, description: text, created: amount });
export const videoMetrics = S.Struct({
  actionId:id, views:S.NullOr(amount), completions:opt(amount), watchSeconds:opt(amount),
  likes:opt(amount), comments:opt(amount), shares:opt(amount), evidence:text, observed:amount,
});
const opportunity = S.Struct({id, motion:id, campaign:opt(id), contactId:opt(id), revision:opt(amount), provenance:opt(S.Json), milestone:opt(S.Json), ready:flag, details:S.Json, stage:id, updated:amount, cents:amount, evidence:text});
export type Opportunity = typeof opportunity.Type;

export function collections(store: Ledger, scope: string) {
  return {
    mode: store.collection("workspace", "mode", clock),
    products: store.collection("workspace", "product", product),
    revisions: store.collection(scope,"brief-revision",S.Struct({ brief, version:id, revision:amount, reviewer:label, reason:text, at:amount })),
    captures: store.collection(scope,"capture",observation),
    pageReels: pageReelStorage(store,scope),
    simulation: store.collection(scope,"social-rehearsal",S.Struct({state:opt(S.Json),originHash:opt(id),at:amount})),
    control: store.collection("workspace", "control", S.Struct({ locked: flag, reviewer: label, at: amount, reasonDigest: id })),
    aliases: store.collection("workspace", "alias", S.Struct({ keys: list })),
    senders: store.collection("workspace", "sender", S.Struct({ productId:id, accountId:id })),
    devices: store.collection(scope, "device", S.Struct({ worker:id, tokenHash:opt(id), expires:amount, day:amount, used:amount })),
    assetOwners: store.collection("workspace", "asset-owner", S.Struct({ productId: id, assetId: id })),
    creative: store.collection(scope, "creative", S.Struct({ id, productId: id, digest: id,
      stage: S.Literals(["VideoTrend","VideoScript","VideoVoiceRender","VideoQa","VideoPublished","VideoMeasured","VideoKilled"]),
      safetyLintPass: flag, qaApproved: flag, lintEvidence: opt(text), qaEvidence: opt(text), evidence: opt(text), updated: amount })),
    suppressed: store.collection("workspace", "suppression", block),
    accounts: store.collection(scope, "account", account),
    contacts: store.collection(scope, "contact", contact),
    actions: store.collection(scope, "action", action),
    mail: store.collection(scope, "mail", S.Struct({ actionId:id, fingerprint:id, messageId:text, digest:id, created:amount,
      threadId:opt(label), draftId:opt(label), draftMessageId:opt(label) })),
    replies: store.collection(scope, "reply", reply),
    contactTouches: (matches: (item:typeof action.Type) => boolean) =>
      store.collection("workspace","product",product).list().flatMap(({brief}) => {
        const attempts = store.collection(brief.id,"action",action).list().filter(matches);
        if (attempts.length === 0) return [];
        const answers = new Set(store.collection(brief.id,"reply",reply).list().filter(row => row.human).map(row => row.actionId));
        return attempts.map(item => ({ reservedAt:item.reservedAt ?? 0, answered:answers.has(item.packet.id) }));
      }),
    optouts: store.collection(scope, "optout", S.Struct({ actionId:id, at:amount })),
    performance: store.collection(scope, "performance", performance),
    permissions: store.collection(scope, "permission", S.Struct({ contactId:id, reviewer:label, digest:id, at:amount })),
    attestations: store.collection(scope, "attestation", S.Struct({ url: text, observedOn: label, claim: text, reviewer: label, note: text, at: amount })),
    research: store.collection(scope, "research", observation),
    tasks: store.collection(scope, "task", work),
    usage: store.collection(scope, "usage", usage),
    media: store.collection(scope, "media", asset),
    samples: store.collection(scope, "sample", videoMetrics),
    video: store.collection(scope, "video", videoMetrics),
    qualifications: store.collection(scope, "qualification", opportunity),
    opportunities: store.collection(scope, "opportunity", opportunity),
    outcomeKeys: store.collection("workspace", "outcome-key", S.Struct({ claim: id })),
    results: store.collection(scope, "result", result),
    analyticsSources: store.collection(scope, "analytics-source", analyticsSource),
    analyticsCounts: store.collection(scope, "analytics-counts", analyticsCounts),
    analyticsSeen: store.collection(scope, "analytics-seen", S.Literal(true)),
  };
}
export type Tables = ReturnType<typeof collections>;
