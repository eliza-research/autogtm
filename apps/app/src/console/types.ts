import { Schema as S } from "effect";
import {
  type AccountRosterEntry,
  type AccountRosterResponse,
  type ActivityAccountType,
  type ActivityChannel,
  type ActivityDirection,
  type ActivityStatus,
  type CloudSyncInitResponse,
  type CloudSyncOpenResponse,
  type CloudSyncSealResponse,
  type CrmSummaryResponse,
  type DomainCheckResponse,
  type DomainsAuditResponse,
  type GojiberryApprovalKind,
  type GojiberrySnapshot,
  type HqPlaybooksSnapshot,
  type InboxTriageListResponse,
  type InboxTriageMutationInput,
  type InboxTriageMutationResponse,
  type LiveActivityListResponse,
  type LiveActivityMutationInput,
  type LiveActivityMutationResponse,
  type SyncedMeetingsResponse,
  type TriagePlatform,
  type TriagePriority,
  type TriageStatus,
  type UpsertAccountRosterInput,
} from "./gojiberry-types.ts";

export * from "./gojiberry-types.ts";

export interface ConsoleMode {
  simulated: boolean;
  principal: string;
  time: number;
}

export interface LockdownState {
  locked: boolean;
  reviewer: string;
  at: number;
  reasonDigest: string;
}

export interface PortfolioRow {
  product: string;
  motion: string;
  paused: boolean;
  locked: boolean;
  priority: number;
  pending: number;
  safety: number;
  receipts: number;
  next: { group: string; summary: string; reason: string } | null;
  tasks: { ready: number; total: number };
  pipeline: { open: number; achieved: number; lost: number; incompleteHistory: number };
  outreach: {
    delivered: number;
    replies: number;
    measuredResponseBps: number | null;
    positive: number;
    ambiguousReplies: number;
  };
  finance: {
    measuredSpendCents: number | null;
    unmeasuredPlacements: number;
    budgetExposureCents: number;
    revenueCents: number;
    committedCents: number;
    fundedCents: number;
  };
}

export interface PortfolioSummary {
  asOf: string;
  simulated: boolean;
  selection: string;
  counts: {
    products: number;
    paused: number;
    safety: number;
    receipts: number;
  };
  rows: PortfolioRow[];
}

export interface ProviderSetting {
  key: string;
  state: "configured" | "missing" | "check-setting";
}

export interface ProviderCheck {
  use: string;
  state: "configured" | "missing" | "check-setting";
  settings: ProviderSetting[];
  review: string;
}

export interface ProviderConnection {
  provider: string;
  checks: ProviderCheck[];
}

export interface ConnectionsReport {
  scope: string;
  providerReads: number;
  workspaceOpened: boolean;
  authorizesRelease: boolean;
  limits: string;
  providers: ProviderConnection[];
}

export interface SuppressionEntry {
  key: string;
  at: number;
  reason: string;
  personalOnly: boolean;
}

export interface ProductOptOut {
  actionId: string;
  at: number;
}

export interface AssetGate {
  stage: "VideoScript" | "VideoVoiceRender" | "VideoQa";
  label: string;
  passed: boolean;
  at: number | null;
  evidence: string | null;
}

export interface CreativeAsset {
  id: string;
  productId: string;
  digest: string;
  format: string;
  description: string;
  created: number;
  stage: string;
  safetyLintPass: boolean;
  qaApproved: boolean;
  qaApprovedAt: number | null;
  showsPerson: boolean | null;
  release: string | null;
  lintEvidence: string | null;
  qaEvidence: string | null;
  evidence: string | null;
  updated: number;
  streamAvailable: boolean;
  fileBytes: number | null;
  streamUrl: string;
  gates: AssetGate[];
  linkedDraftIds: string[];
  studio?: string | null;
  aspect?: string | null;
  firstReplyText?: string | null;
  soundOffCaptionedPath?: string | null;
  srtPath?: string | null;
  posterPath?: string | null;
}

export interface DraftPacket {
  id: string;
  accountId: string;
  channel: string;
  kind: string;
  body: string;
  subject: string | null;
  target: string;
  contactId: string | null;
  source: string;
  campaign: string;
  rights: string | null;
  review: string | null;
  asset: string | null;
  assetHash: string | null;
  videoUrl: string | null;
  imageUrl: string | null;
  privacy: string | null;
  madeForKids: boolean | null;
  synthetic: boolean | null;
  original: boolean | null;
  provider: boolean;
  sender: string;
  dueAt: number | null;
  amountCents: number | null;
}

export interface DraftAction {
  id: string;
  fingerprint: string;
  phase: "Draft" | "Approved" | "Reserved" | "Uncertain" | "Confirmed" | "Cancelled";
  attempts: number;
  created: number;
  reviewedBy: string | null;
  verifiedAt: number | null;
  result: string | null;
  receipt: string | null;
  erased: boolean;
  packet: DraftPacket;
  execution: { method: string; proof: string } | null;
  channelRule: string | null;
}

export interface PlanTask {
  id: string;
  audienceId: string | null;
  campaign: string | null;
  role: string;
  title: string;
  channel: string | null;
  dependsOn: string[];
  status: string;
  agent: string | null;
  deliverables: string[];
  metrics: string[];
}

export interface AudienceSummary {
  id: string;
  audience: string;
  campaign: string;
  hypothesis: string;
  channels: string[];
  successMetric: string;
  goal: string;
  successes: number;
  delivered: number;
  replies: number;
  positive: number;
  bounced: number;
  ambiguousReplies: number;
}

export interface AccountSummary {
  id: string;
  channel: string;
  sender: string;
  status: string;
  dailyCap: number;
  warmupDay: number;
  risk: number;
  linkFree: boolean;
  suspended: boolean;
  takeover: boolean;
  providerId: string | null;
}

export interface ProductLimits {
  turns: number;
  sends: number;
  perTask: number;
  daily: number;
  monthly: number;
  armed: boolean;
}

export type MetaCity = "nyc" | "sf" | "la" | "chicago" | "miami";
export type MetaDoor = "ntwrk" | "friendship" | "love" | "career";
export type CuaPlatform = "x" | "instagram" | "tiktok" | "linkedin" | "partiful" | "reddit";
export type MetaTriageStatus =
  | "pending_approval"
  | "approved"
  | "dismissed"
  | "blocked_suppressed"
  | "blocked_minor"
  | "no_reply_needed";

export interface MetaTriageCounts {
  total: number;
  pendingApproval: number;
  approved: number;
  dismissed: number;
  blockedSuppressed: number;
  blockedMinor: number;
  noReplyNeeded: number;
}

export interface MetaTriageItem {
  id: string;
  externalId: string;
  platform: string;
  sourceType: string;
  eventKind: string;
  authorHash: string;
  city: MetaCity;
  door: MetaDoor;
  doorDomain: string;
  campaignId: string;
  threadUrl: string | null;
  contactId: string | null;
  observedAt: number;
  ingestedAt: number;
  classification: string;
  status: MetaTriageStatus;
  privacyRedacted: boolean;
  inboundTextHash: string;
  redactedSnippet: string;
  handoffWebUrl: string | null;
  handoffSmsUrl: string | null;
  draftReply: string | null;
  draftFingerprint: string | null;
  autoSend: false;
  requiresHumanApproval: boolean;
  approvedBy: string | null;
  approvedAt: number | null;
  dismissedBy: string | null;
  dismissedAt: number | null;
  actionId: string | null;
}

export interface CuaBrowserProfileSummary {
  productId: string;
  platform: CuaPlatform;
  accountId: string | null;
  profileId: string;
  profileDir: string;
  expectedAccount: string | null;
  expectedHandle: string | null;
  singleAccountRequired: true;
  isolatedPerProduct: true;
  isolationScope: string;
  initialized: boolean;
  profileDigest: string | null;
  status: "bound" | "unconfigured" | "fallback";
  source: "engine" | "fallback";
}

export interface CuaSkillSummary {
  platform: CuaPlatform;
  version: number;
  path: string;
  sha256: string;
  defaultSurface: string;
  surfaces: string[];
  driverBySurface: Record<string, string>;
  targetUrls: Record<string, string>;
  allowedHosts: string[];
  hourlyLimit: number;
  dailyLimit: number;
  minIntervalSeconds: number;
  mediaMaxBytes: number;
  safetyGatesVerified: boolean;
  hourlyUsed: number;
  dailyUsed: number;
  completedRuns: number;
  pausedRuns: number;
  lastRunAt: number | null;
  browserProfile: CuaBrowserProfileSummary;
}

export interface CuaOutcomeSummary {
  id: string;
  actionId: string;
  platform: string;
  surface: string;
  driver: string;
  state: string;
  fingerprint: string;
  evidence: string;
  postUrl: string | null;
  receipt: string | null;
  profileId: string | null;
  reviewer: string;
  recordedAt: number;
  requiresHumanAction: boolean;
  autoRetryAllowed: false;
}

export interface SupplyDeficitCohort {
  city: string;
  door: string;
  siteDomain: string;
  priority: string;
  deficitScore: number;
  activeAdults: number;
  waitingAdults: number;
  openTicketCount: number;
  topTags: string[];
}

export interface SupplyDeficitsSnapshot {
  syncedAt: number;
  kFloor: number;
  digest: string;
  cohorts: SupplyDeficitCohort[];
}

export interface MetaScoutRunSummary {
  id: string;
  source: string;
  city: string;
  door: string;
  campaignId: string;
  tags: string[];
  createdAt: number;
  taskCount: number;
  planDigest: string;
  zeroPiiVerified: true;
}

export interface MetaHandoffLinkPreview {
  door: MetaDoor;
  domain: string;
  city: MetaCity;
  platform: string;
  campaignId: string;
  webUrl: string;
  smsNumber: "+18087881821";
  smsUrl: string;
  prefillText: string;
  zeroPiiVerified: true;
  linkDigest: string;
}

export interface CuaProfileIsolationSummary {
  isolatedPerProduct: true;
  singleAccountRequired: true;
  isolationScope: string;
  profileRoot: string;
  boundCount: number;
  missingPlatforms: CuaPlatform[];
  source: "engine" | "fallback";
}

export interface MetaCuaSnapshot {
  productId: string;
  autoSend: false;
  zeroPiiVerified: true;
  triageCounts: MetaTriageCounts;
  triageItems: MetaTriageItem[];
  skills: CuaSkillSummary[];
  cuaOutcomes: CuaOutcomeSummary[];
  profileIsolation: CuaProfileIsolationSummary;
  supplyDeficits: SupplyDeficitsSnapshot | null;
  scoutRuns: MetaScoutRunSummary[];
  defaultHandoffPreview: MetaHandoffLinkPreview | null;
}

export interface ProductDetail {
  productId: string;
  name: string;
  url: string;
  description: string;
  audience: string;
  motion: string;
  goals: string[];
  markets: string[];
  channels: string[];
  exclusions: string[];
  paused: boolean;
  armed: boolean;
  limits: ProductLimits;
  lockdown: LockdownState | null;
  mode: ConsoleMode;
  asOf: string;
  totals: {
    sent: number;
    delivered: number;
    replies: number;
    positive: number;
    stopped: number;
    revenueCents: number;
    committedCents: number;
    fundedCents: number;
    acquisitions: number;
  };
  audiences: AudienceSummary[];
  tasks: PlanTask[];
  drafts: DraftAction[];
  assets: CreativeAsset[];
  accounts: AccountSummary[];
  alerts: string[];
  optOuts: ProductOptOut[];
  suppressions: SuppressionEntry[];
  channelRules: Record<string, string>;
  metaCua?: MetaCuaSnapshot;
  gojiberry?: GojiberrySnapshot;
}

export interface ConsoleBootstrap {
  enabled: true;
  dbPath: string;
  mediaDir: string | null;
  mode: ConsoleMode;
  lockdown: LockdownState | null;
  portfolio: PortfolioSummary;
  connections: ConnectionsReport;
  suppressions: SuppressionEntry[];
  defaultProductId: string | null;
}

export interface ConsoleMutationResponse {
  ok: true;
  action: string;
  productId: string;
  detail: ProductDetail;
  portfolio: PortfolioSummary;
  lockdown: LockdownState | null;
}

export interface MetaTriageMutationResponse extends ConsoleMutationResponse {
  triageId: string;
  autoSend: false;
  suppressed?: boolean;
  createdActionId?: string | null;
}

export interface MetaHandoffLinkResponse {
  ok: true;
  autoSend: false;
  productId: string;
  link: MetaHandoffLinkPreview;
}

export interface ApproveMetaTriageInput {
  draftFingerprint: string;
  reviewer: string;
  createAction?: boolean;
  accountId?: string;
}

export interface DismissMetaTriageInput {
  draftFingerprint: string;
  reviewer: string;
  reason?: string;
  suppressAuthor?: boolean;
}

export interface GenerateMetaHandoffInput {
  door: MetaDoor;
  city: MetaCity;
  platform: string;
  campaignId?: string;
  contextHint?: string;
}

// spec/engine/index.md, "Story: Run a local prospecting pipeline"
const segment = {
  id: S.String, name: S.String, problem: S.String, roles: S.mutable(S.Array(S.String)),
  pitch: S.String, ask: S.String, evidence: S.String,
};
const segmentStatus = ["approved", "focused", "disabled"] as const;
const prospectSegment = S.Struct({
  ...segment, status: S.Literals(["proposed", ...segmentStatus]), active: S.Boolean,
});
const prospectCompany = S.Struct({
  domain: S.String, name: S.String, segment: S.String, evidence: S.String,
  status: S.Literals(["prospect", "relationship", "excluded"]), value: S.Int, urgency: S.Int,
});
const prospectPerson = S.Struct({
  contactId: S.String, name: S.String, company: S.String, segment: S.String, role: S.String, title: S.String,
});
const prospectBuyer = S.Struct({
  contactId: S.String, domain: S.String, evidence: S.String,
  authority: S.Literals(["buyer", "approver", "champion", "user", "blocker", "contributor"]),
});
const prospectWave = S.Struct({
  contactId: S.String, name: S.String, domain: S.String, segment: S.String,
  authority: S.String, score: S.Int, reason: S.String, ready: S.Boolean,
});
const signal = {
  domain: S.String, source: S.String, observedOn: S.String, evidence: S.String,
  kind: S.Literals(["hiring", "funding", "competitor", "inbound", "engagement", "event", "change", "referral", "visit"]),
};
const prospectSignal = S.Struct({ ...signal, current: S.Boolean });
const prospectFollowup = S.Struct({
  contactId: S.String, owner: S.String, due: S.String, next: S.String, status: S.Literals(["open", "done"]),
});
const prospectSocial = S.Struct({
  proposed: S.Int, reviewed: S.Int, skipped: S.Int, pending: S.Int, rehearsed: S.Int, recorded: S.Int, held: S.Int,
});
const prospectMailbox = S.Struct({
  accountId: S.String, scope: S.String, status: S.Literals(["review", "clear", "failed"]),
  checkedAt: S.Int, lastReadAt: S.NullOr(S.Int), messages: S.Int, pending: S.Int, safety: S.Int,
});
const prospectGmail = S.Struct({
  accountId: S.String, actionId: S.String, status: S.Literals(["unknown", "failed", "stale", "review", "clear"]),
  checkedAt: S.NullOr(S.Int), lastReadAt: S.NullOr(S.Int), pending: S.Int,
});
const prospectNativeMail = S.Struct({
  clear: S.Boolean, uncertain: S.Int, uncredited: S.Int, gmail: S.mutable(S.Array(prospectGmail)),
});
const projection = { productId: S.String, simulated: S.Boolean };
const prospectThread = S.Struct({
  actionId: S.String, accountId: S.optionalKey(S.String), contactId: S.optionalKey(S.String),
  channel: S.optionalKey(S.String), type: S.String, at: S.Int, next: S.String,
});
const prospectReceipt = S.Struct({ actionId: S.String, accountId: S.String, channel: S.String, phase: S.String });
export const prospectingView = S.Struct({
  ...projection, revision: S.NonEmptyString, enabled: S.Boolean, observer: S.Boolean, asOf: S.Int, next: S.String,
  segments: S.mutable(S.Array(prospectSegment)), companies: S.mutable(S.Array(prospectCompany)),
  people: S.mutable(S.Array(prospectPerson)), buyers: S.mutable(S.Array(prospectBuyer)), wave: S.mutable(S.Array(prospectWave)),
  signals: S.mutable(S.Array(prospectSignal)), followups: S.mutable(S.Array(prospectFollowup)),
  inbox: S.Struct({
    unanswered: S.Int, uncertain: S.Int, review: S.Int,
    threads: S.mutable(S.Array(prospectThread)), receipts: S.mutable(S.Array(prospectReceipt)),
  }),
  social: prospectSocial, instantly: S.mutable(S.Array(prospectMailbox)), nativeMail: prospectNativeMail,
});
const review = { revision: S.NonEmptyString, reviewer: S.NonEmptyString };
const prospectDecision = S.Literals(["pending", "approved", "skipped", "excluded"]);
export const prospectReviewInput = S.Struct({
  op: S.Literal("review"), record: S.NonEmptyString, digest: S.NonEmptyString, seen: prospectDecision,
  decision: prospectDecision, reviewer: S.NonEmptyString,
});
export const prospectReviewResult = S.Struct({ ...projection, record: S.String, decision: prospectDecision });
export const prospectingInput = S.Union([
  S.Struct({ op: S.Literal("segment"), ...review, ...segment }),
  S.Struct({ op: S.Literal("decide"), ...review, id: S.String, status: S.Literals(segmentStatus) }),
  S.Struct({ op: S.Literal("company"), ...review, ...prospectCompany.fields }),
  S.Struct({ op: S.Literal("buyer"), ...review, ...prospectBuyer.fields }),
  S.Struct({ op: S.Literal("signal"), ...review, ...signal }),
  S.Struct({ op: S.Literal("followup"), ...review, ...prospectFollowup.fields }),
]);
const socialKey = { key: S.String, digest: S.String };
const socialTarget = { profile: S.String, target: S.String };
const socialCopy = { reason: S.String, observedAt: S.Int, body: S.optionalKey(S.String) };
const socialProposal = {
  ...socialCopy, contactId: S.String, accountId: S.String, campaign: S.String,
  kind: S.Literals(["follow", "connect", "like", "comment"]), post: S.optionalKey(S.String),
};
export const prospectSocialItem = S.Struct({
  ...socialKey, ...socialProposal, ...socialTarget, channel: S.String, held: S.Boolean,
  status: S.Literals(["proposed", "reviewed", "skipped", "pending", "rehearsed", "recorded"]),
  holdReason: S.optionalKey(S.String), receipt: S.optionalKey(S.String), reviewer: S.optionalKey(S.String),
  revision: S.optionalKey(S.Int), updatedAt: S.optionalKey(S.Int),
});
export const prospectSocialQueue = S.Struct({ ...projection, items: S.mutable(S.Array(prospectSocialItem)) });
export const prospectSocialInput = S.Union([
  S.Struct({ op: S.Literal("propose"), ...socialProposal }),
  S.Struct({ op: S.Literal("edit"), ...socialKey, ...socialCopy }),
  S.Struct({ op: S.Literal("skip"), ...socialKey, reviewer: S.NonEmptyString }),
  S.Struct({ op: S.Literal("review"), ...socialKey, ...socialTarget, reviewer: S.NonEmptyString, sourceCurrent: S.Literal(true) }),
]);

export type ProspectSegment = typeof prospectSegment.Type;
export type ProspectCompany = typeof prospectCompany.Type;
export type ProspectPerson = typeof prospectPerson.Type;
export type ProspectBuyer = typeof prospectBuyer.Type;
export type ProspectWave = typeof prospectWave.Type;
export type ProspectSignal = typeof prospectSignal.Type;
export type ProspectFollowup = typeof prospectFollowup.Type;
export type ProspectSocial = typeof prospectSocial.Type;
export type ProspectMailbox = typeof prospectMailbox.Type;
export type ProspectGmail = typeof prospectGmail.Type;
export type ProspectNativeMail = typeof prospectNativeMail.Type;
export type ProspectThread = typeof prospectThread.Type;
export type ProspectReceipt = typeof prospectReceipt.Type;
export type ProspectingView = typeof prospectingView.Type;
export type ProspectingInput = typeof prospectingInput.Type;
export type ProspectSocialItem = typeof prospectSocialItem.Type;
export type ProspectSocialQueue = typeof prospectSocialQueue.Type;
export type ProspectSocialInput = typeof prospectSocialInput.Type;

export interface ConsoleClient {
  loadProspecting?(productId: string): Promise<ProspectingView>;
  updateProspecting?(productId: string, input: ProspectingInput): Promise<ProspectingView>;
  loadProspectSocial?(productId: string): Promise<ProspectSocialQueue>;
  updateProspectSocial?(productId: string, input: ProspectSocialInput): Promise<ProspectSocialItem>;
  loadBootstrap(): Promise<ConsoleBootstrap>;
  loadProduct(productId: string): Promise<ProductDetail>;
  loadConnections(): Promise<{ connections: ConnectionsReport; suppressions: SuppressionEntry[] }>;
  approveDraft(productId: string, actionId: string, fingerprint: string, reviewer: string): Promise<ConsoleMutationResponse>;
  rejectDraft(productId: string, actionId: string, fingerprint: string, reviewer: string, reason: string): Promise<ConsoleMutationResponse>;
  pauseProduct(productId: string, reason: string): Promise<ConsoleMutationResponse>;
  resumeProduct(productId: string, reason: string): Promise<ConsoleMutationResponse>;
  lockdownWorkspace(reason: string, reviewer: string, productId?: string): Promise<ConsoleMutationResponse>;
  unlockWorkspace(reason: string, reviewer: string, productId?: string): Promise<ConsoleMutationResponse>;
  approveMetaTriage(productId: string, triageId: string, input: ApproveMetaTriageInput): Promise<MetaTriageMutationResponse>;
  dismissMetaTriage(productId: string, triageId: string, input: DismissMetaTriageInput): Promise<MetaTriageMutationResponse>;
  generateMetaHandoffLink(productId: string, input: GenerateMetaHandoffInput): Promise<MetaHandoffLinkResponse>;
  approveGojiberryItem?(
    productId: string,
    kind: GojiberryApprovalKind,
    itemId: string,
    fingerprint: string,
    reviewer: string,
  ): Promise<ConsoleMutationResponse>;
  skipGojiberryItem?(
    productId: string,
    kind: GojiberryApprovalKind,
    itemId: string,
    fingerprint: string,
    reviewer: string,
    reason?: string,
  ): Promise<ConsoleMutationResponse>;
  loadAccounts?(projectId?: string): Promise<AccountRosterResponse>;
  upsertAccount?(input: UpsertAccountRosterInput): Promise<AccountRosterResponse & { entry: AccountRosterEntry }>;
  loadDomains?(options?: { refresh?: boolean }): Promise<DomainsAuditResponse>;
  checkDomain?(domain: string): Promise<DomainCheckResponse>;
  loadMeetings?(): Promise<SyncedMeetingsResponse>;
  loadCrmSummary?(productId: string): Promise<CrmSummaryResponse>;
  loadTriage?(options?: {
    projectId?: string;
    platform?: TriagePlatform;
    status?: TriageStatus;
    priority?: TriagePriority;
    query?: string;
  }): Promise<InboxTriageListResponse>;
  mutateTriage?(input: InboxTriageMutationInput): Promise<InboxTriageMutationResponse>;
  loadActivity?(options?: {
    projectId?: string;
    channel?: ActivityChannel;
    accountType?: ActivityAccountType;
    direction?: ActivityDirection;
    status?: ActivityStatus;
    query?: string;
  }): Promise<LiveActivityListResponse>;
  mutateActivity?(input: LiveActivityMutationInput): Promise<LiveActivityMutationResponse>;
  loadPlaybooks?(): Promise<HqPlaybooksSnapshot>;
  exportSharedState?(): Promise<Record<string, unknown>>;
  importSharedState?(snapshot: unknown): Promise<{
    ok: true;
    armed: false;
    autoSend: false;
    liveSends: 0;
    projectsTotal: number;
    projectsCreated: number;
    signalsImported: number;
    portfolio: PortfolioSummary;
  }>;
  initCloudSync?(input?: { projectId?: string }): Promise<CloudSyncInitResponse>;
  sealCloudSync?(input: { projectId: string; secretKey: string; version?: number }): Promise<CloudSyncSealResponse>;
  openCloudSync?(input: {
    secretKey: string;
    envelope: unknown;
    dryRun?: boolean;
    expectedProjectId?: string;
  }): Promise<CloudSyncOpenResponse>;
}
