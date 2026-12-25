export type GojiberrySignalTier = "hot" | "warm" | "watch";

export interface GojiberrySignalItem {
  id: string;
  kind: string;
  company: string;
  companyDomain: string | null;
  personName: string | null;
  personTitle: string | null;
  email: string | null;
  linkedin: string | null;
  xHandle: string | null;
  vertical: string | null;
  summary: string;
  sourceUrl?: string | null;
  keywords?: string[];
  employeeRange: string | null;
  foundedYear: number | null;
  activelyHiring: boolean | null;
  geography: string | null;
  observedAt: number;
  relevance: number;
  authority: number;
  intent: number;
  compositeScore: number;
  tier: GojiberrySignalTier;
  excluded: boolean;
  whySurfaced: string[];
}

export interface GojiberryWaveSlot {
  id: string;
  leadId: string;
  contactId: string | null;
  name: string;
  title: string;
  email: string | null;
  linkedin: string | null;
  xHandle: string | null;
  waveTier: 1 | 2 | 3;
  lineLevel?: "atl" | "btl";
  status: string;
  warmTouchId: string | null;
  warmCompletedAt: number | null;
  warmSkipped: boolean;
  lastContactedAt: number | null;
  actionId: string | null;
  copyVariant: string | null;
  signalScore: number;
  touchCount?: number;
  maxTouches?: number;
  nextTouchAt?: number | null;
  threadSubject?: string | null;
  lastTouchKind?: "initial" | "nudge_bump" | "proof_value_bump" | "breakup" | null;
}

export interface GojiberryCompanyWave {
  companyDomain: string;
  companyName: string;
  status: "active" | "paused_replied" | "fenced_stopped" | "fenced_bounced";
  cadenceMode?: "single_touch" | "kiss_3touch";
  waveWindowDays: number;
  minPersonCooldownDays: number;
  requireWarmTouch: boolean;
  warmDelayHours: number;
  lastWaveSentAt: number | null;
  nextWaveUnlockAt: number | null;
  fenceReason: string | null;
  fencedAt: number | null;
  slots: GojiberryWaveSlot[];
  updatedAt: number;
}

export interface GojiberryWarmTouch {
  id: string;
  companyDomain: string;
  slotId: string;
  name: string;
  platform: "linkedin" | "x";
  targetProfile: string;
  touchKind: "follow" | "like";
  status: "staged" | "approved" | "completed" | "skipped";
  dryRun: true;
  autoSend: false;
  skillPath: string;
  browserProfileId: string;
  contentFingerprint: string;
  reviewer: string | null;
  stagedAt: number;
  completedAt: number | null;
}

export interface GojiberryVariantMetric {
  variant: string;
  sent: number;
  genuineOpens: number;
  genuineClicks: number;
  replies: number;
  stopped: number;
  bounced: number;
  clickRateBps: number | null;
  replyRateBps: number | null;
  clickPct: number | null;
  replyPct: number | null;
}

export interface GojiberryPixelAlert {
  actionId: string;
  companyDomain: string | null;
  contactName: string | null;
  contactTitle: string | null;
  genuineOpens: number;
  genuineClicks: number;
  filteredInstantScanners: number;
  filteredBotAgents: number;
  hasHumanReply: boolean;
  highIntentAlert: boolean;
  alertReason: string | null;
  lastGenuineAt: number | null;
}

export interface GojiberryPixelTotals {
  rawHits: number;
  genuineOpens: number;
  genuineClicks: number;
  filteredInstantScanners: number;
  filteredBotAgents: number;
  filteredOther: number;
  highIntentAlerts: number;
}

export type GojiberryContentFormat =
  | "spoof"
  | "reaction_6s"
  | "crt_demo"
  | "ugc_pov"
  | "whop_clip"
  | "short_email"
  | "reply_suggest";

export interface GojiberryClipCampaign {
  cpmCents: number;
  minViews: number;
  maxPayoutPerClipCents: number;
  budgetCapCents: number;
}

export interface GojiberryContentItem {
  id: string;
  persona: "official" | "cami-ai" | "astro-video" | "technical-blog";
  channel: string;
  title: string;
  body: string;
  recipient?: string | null;
  subject?: string | null;
  mediaPath?: string | null;
  firstReply?: string | null;
  contentFormat?: GojiberryContentFormat | null;
  clipCampaign?: GojiberryClipCampaign | null;
  aiDisclosed: boolean;
  complianceChecked: boolean;
  status: "pending_approval" | "approved" | "completed_by_human" | "skipped";
  contentFingerprint: string;
  reviewer: string | null;
  reviewedAt: number | null;
  completedAt?: number | null;
  createdAt: number;
}

export interface GojiberryWowTracker {
  productId: string;
  baselineUsers: number;
  targetUsers: number;
  weeklyRateBps: number;
  currentWeek: number;
  currentUsers: number;
  lumaEventsPlanned: number;
  lumaEventsCompleted: number;
  milestones: Array<{ week: number; targetUsers: number; label: string }>;
  updatedAt: number;
}

export type GojiberryApprovalKind = "outreach_draft" | "warm_touch" | "content_item";

export interface GojiberryApprovalItem {
  id: string;
  kind: GojiberryApprovalKind;
  title: string;
  channel: string;
  target: string;
  preview: string;
  body?: string;
  status: "pending" | "approved" | "skipped";
  rawStatus: string;
  fingerprint: string;
  createdAt: number;
  autoSend: false;
}

export interface GojiberryCuaAction {
  actionId: string;
  projectId: string;
  platform: string;
  actionType: string;
  target: string;
  companyDomain: string | null;
  waveNumber: number | null;
  copyVariant: string | null;
  subject: string | null;
  exactCopy: string;
  copySha256: string;
  mediaPath: string | null;
  browserProfileId: string;
  skillPath: string;
  stopBeforeButton: string;
  status: string;
  screenshotPath: string | null;
  screenshotUrl?: string | null;
  replyText: string | null;
  notes: string | null;
  bounced60sReason?: string | null;
  reviewer: string | null;
  issuedAt: number;
  recordedAt: number | null;
}

export type AccountRosterOwner = "nubs" | "shaw";
export type AccountRosterStatus = "ready" | "needs_login" | "warm";

export type ActivityChannel =
  | "email"
  | "x"
  | "discord"
  | "telegram"
  | "imessage"
  | "linkedin"
  | "reddit"
  | "github";

export type ActivityAccountType =
  | "personal_gmail"
  | "proton_mail"
  | "google_workspace"
  | "domain_email"
  | "social";

export type ActivityDirection = "inbound" | "outbound" | "published";

export type ActivityStatus =
  | "sent"
  | "received"
  | "published"
  | "replied"
  | "needs_reply"
  | "draft";

export type ActivitySource = "chrome-live-sync" | "cli" | "manual";

export interface LiveActivityMetrics {
  views?: number;
  likes?: number;
  reposts?: number;
  replies?: number;
  bookmarks?: number;
}

export interface LiveActivityItem {
  id: string;
  projectId: string;
  channel: ActivityChannel;
  accountLabel: string;
  accountType: ActivityAccountType;
  direction: ActivityDirection;
  status: ActivityStatus;
  externalKey: string;
  fromAddr: string;
  toAddr: string | null;
  subject: string | null;
  bodyPreview: string;
  permalink: string | null;
  metrics: LiveActivityMetrics | null;
  occurredAt: number;
  syncedAt: number;
  source: ActivitySource;
  updatedAt: number;
}

export interface StaleActivityChannel {
  channel: ActivityChannel;
  latestSyncedAt: number | null;
  ageMs: number | null;
  reason: "never_synced" | "stale";
}

export interface LiveActivitySummary {
  total: number;
  byChannel: Record<ActivityChannel, number>;
  byAccountType: Record<ActivityAccountType, number>;
  byDirection: Record<ActivityDirection, number>;
  byStatus: Record<ActivityStatus, number>;
  latestOccurredAt: number | null;
  latestSyncedAt: number | null;
  latestSyncedByChannel: Record<ActivityChannel, number | null>;
  latestSyncedByAccountType: Record<ActivityAccountType, number | null>;
  staleChannels: StaleActivityChannel[];
}

export interface LiveActivityListResponse {
  ok: true;
  simulated: boolean;
  armed: false;
  autoSend: false;
  liveSends: 0;
  sends: 0;
  zeroSecretsVerified: true;
  projectId: string | null;
  summary: LiveActivitySummary;
  items: LiveActivityItem[];
}

export interface UpsertLiveActivityInput {
  op: "upsert";
  id?: string;
  projectId: string;
  channel: ActivityChannel;
  accountLabel: string;
  accountType: ActivityAccountType;
  direction: ActivityDirection;
  status: ActivityStatus;
  externalKey: string;
  fromAddr: string;
  toAddr?: string | null;
  subject?: string | null;
  bodyPreview: string;
  permalink?: string | null;
  metrics?: LiveActivityMetrics | null;
  occurredAt?: number;
  syncedAt?: number;
  source?: ActivitySource;
}

export interface UpsertBatchLiveActivityInput {
  op: "upsert-batch";
  projectId?: string;
  items: Array<Omit<UpsertLiveActivityInput, "op" | "projectId"> & { projectId?: string }>;
}

export interface RemoveLiveActivityInput {
  op: "remove";
  id: string;
  projectId?: string;
}

export type LiveActivityMutationInput =
  | UpsertLiveActivityInput
  | UpsertBatchLiveActivityInput
  | RemoveLiveActivityInput;

export interface LiveActivityMutationResponse {
  ok: true;
  op: "upsert" | "upsert-batch" | "remove";
  simulated: boolean;
  armed: false;
  autoSend: false;
  liveSends: 0;
  sends: 0;
  zeroSecretsVerified: true;
  projectId: string | null;
  item?: LiveActivityItem | null;
  removedId?: string;
  createdCount?: number;
  updatedCount?: number;
  dedupedCount?: number;
  summary: LiveActivitySummary;
  items: LiveActivityItem[];
}

export interface AccountRosterEntry {
  id: string;
  projectId: string;
  platform: string;
  label: string;
  handleOrEmail: string;
  accountType?: ActivityAccountType;
  chromeProfile: string;
  owner: AccountRosterOwner;
  loginStatus: AccountRosterStatus;
  status: AccountRosterStatus;
  vaultRef: string;
  notes: string | null;
  updatedAt: number;
}

export interface AccountRosterResponse {
  ok: true;
  armed: false;
  autoSend: false;
  liveSends: 0;
  zeroPasswordsVerified: true;
  projectId: string | null;
  accounts: AccountRosterEntry[];
}

export interface UpsertAccountRosterInput {
  id?: string;
  projectId: string;
  platform: string;
  label: string;
  handleOrEmail: string;
  accountType?: ActivityAccountType;
  chromeProfile: string;
  owner: AccountRosterOwner;
  loginStatus: AccountRosterStatus;
  vaultRef: string;
  notes?: string | null;
}

export interface HqAgentPrompt {
  id: string;
  client: string;
  command: string;
  prompt: string;
}

export interface HqVenue {
  name: string;
  location: string;
  angle: string;
}

export interface HqGuerrillaPlay {
  id: string;
  title: string;
  cadence: string;
  summary: string;
}

export interface HqStarterCampaign {
  id: string;
  name: string;
  status: string;
  channel: string;
  summary: string;
}

export interface HqProjectPlaybook {
  headline: string;
  northStar: string;
  campaigns: HqStarterCampaign[];
  bullets: string[];
}

export interface HqPlaybooksSnapshot {
  agentPrompts: HqAgentPrompt[];
  networkGuerrilla: {
    northStar: string;
    venues: HqVenue[];
    plays: HqGuerrillaPlay[];
    irlClubs: {
      title: string;
      communities: string[];
      feedbackLoop: string;
    };
    stickers: string[];
  };
  projectPlaybooks: Record<string, HqProjectPlaybook>;
}

export interface CrmDirectoryContact {
  id: string;
  name: string;
  company: string;
  title: string | null;
  email: string | null;
  linkedin: string | null;
  holds: string[];
}

export interface GojiberrySnapshot {
  crmPeople?: CrmDirectoryContact[];
  productId: string;
  hasData: boolean;
  armed: false;
  autoSend: false;
  sends: 0;
  signals: GojiberrySignalItem[];
  waves: GojiberryCompanyWave[];
  warmTouches: GojiberryWarmTouch[];
  variantMetrics: GojiberryVariantMetric[];
  pixelTotals: GojiberryPixelTotals;
  pixelAlerts: GojiberryPixelAlert[];
  contentQueue: GojiberryContentItem[];
  wow: GojiberryWowTracker | null;
  approvalQueue: GojiberryApprovalItem[];
  cuaActions: GojiberryCuaAction[];
  accountRoster?: AccountRosterEntry[];
  triageItems?: InboxTriageItem[];
  liveActivity?: LiveActivityItem[];
}

export type TriagePlatform =
  | "email"
  | "x"
  | "discord"
  | "telegram"
  | "imessage"
  | "linkedin"
  | "reddit"
  | "github";

export type TriageStatus =
  | "needs_reply"
  | "open"
  | "waiting_on_them"
  | "hot_update"
  | "seen"
  | "resolved"
  | "closed_stop";

export type TriagePriority = "urgent" | "high" | "normal" | "low";

export interface TriageStopFenceHint {
  kind: "email" | "domain";
  target: string;
  domain: string;
  action: "suppress_and_fence";
  note: string;
}

export interface InboxTriageItem {
  id: string;
  projectId: string;
  platform: TriagePlatform;
  threadKey: string;
  senderName: string;
  senderHandle: string;
  subject: string;
  snippet: string;
  status: TriageStatus;
  priority: TriagePriority;
  lastMessageAt: number;
  suggestedReply: string | null;
  notes: string | null;
  stopFenceHint: TriageStopFenceHint | null;
  replyBucket?: string | null;
  oooResumeHint?: string | null;
  crossChannelPausedDomain?: string | null;
  updatedAt: number;
}

export interface InboxTriageSummary {
  total: number;
  needsReply: number;
  open: number;
  hotUpdate: number;
  waitingOnThem: number;
  seen: number;
  resolved: number;
  closedStop: number;
  actionable: number;
  byStatus: Record<TriageStatus, number>;
  byPlatform: Record<TriagePlatform, number>;
  byPriority: Record<TriagePriority, number>;
}

export interface InboxTriageListResponse {
  ok: true;
  armed: false;
  autoSend: false;
  liveSends: 0;
  sends: 0;
  zeroSecretsVerified: true;
  projectId: string | null;
  summary: InboxTriageSummary;
  items: InboxTriageItem[];
}

export interface UpsertInboxTriageInput {
  op: "upsert";
  id?: string;
  projectId: string;
  platform: TriagePlatform;
  threadKey: string;
  senderName: string;
  senderHandle: string;
  subject: string;
  snippet: string;
  status?: TriageStatus;
  priority?: TriagePriority;
  lastMessageAt?: number;
  suggestedReply?: string | null;
  notes?: string | null;
}

export interface UpdateInboxTriageInput {
  op: "update";
  id: string;
  projectId?: string;
  status?: TriageStatus;
  priority?: TriagePriority;
  senderName?: string;
  senderHandle?: string;
  subject?: string;
  snippet?: string;
  lastMessageAt?: number;
  suggestedReply?: string | null;
  notes?: string | null;
}

export interface SeedDemoInboxTriageInput {
  op: "seed-demo";
  projectId?: string;
}

export type InboxTriageMutationInput =
  | UpsertInboxTriageInput
  | UpdateInboxTriageInput
  | SeedDemoInboxTriageInput;

export interface InboxTriageMutationResponse {
  ok: true;
  op: "upsert" | "update" | "seed-demo";
  armed: false;
  autoSend: false;
  liveSends: 0;
  sends: 0;
  zeroSecretsVerified: true;
  projectId: string | null;
  item?: InboxTriageItem | null;
  stopFenceHint?: TriageStopFenceHint | null;
  suppressed?: boolean;
  fencedDomain?: string | null;
  seededCount?: number;
  summary: InboxTriageSummary;
  items: InboxTriageItem[];
}

export type DomainDeliverabilityGrade = "A+" | "A" | "B" | "C" | "D" | "F";

export interface ProviderDnsRecordBlueprint {
  type: "MX" | "TXT" | "CNAME";
  host: string;
  value: string;
  priority?: number;
  ttl: number;
  purpose: string;
}

export interface ProviderSetupBlueprint {
  id: "cloudflare-resend" | "google-workspace-gmail";
  name: string;
  summary: string;
  inboundPath: string;
  outboundPath: string;
  secretRefs: string[];
  notes: string[];
  records: ProviderDnsRecordBlueprint[];
}

export interface DomainDeliverabilityFix {
  recordType: "MX" | "SPF" | "DMARC" | "DKIM";
  severity: "critical" | "high" | "medium" | "info";
  host: string;
  issue: string;
  suggestedRecord: string;
}

export interface DomainDkimSelectorCheck {
  selector: string;
  host: string;
  found: boolean;
  valid: boolean;
  revoked: boolean;
  record: string | null;
}

export interface DomainAuditItem {
  domain: string;
  projectId: string | null;
  projectLabel: string;
  owner: "nubs" | "shaw" | "custom";
  custom: boolean;
  checkedAt: number;
  cached: boolean;
  score: number;
  grade: DomainDeliverabilityGrade;
  readyForColdEmail: boolean;
  mx: {
    valid: boolean;
    nullMx: boolean;
    providerHint: string | null;
    records: Array<{ exchange: string; priority: number }>;
  };
  spf: {
    present: boolean;
    valid: boolean;
    duplicateRecords: boolean;
    qualifier: string | null;
    lookupCount: number;
    exceedsLookupLimit: boolean;
    record: string | null;
  };
  dmarc: {
    present: boolean;
    valid: boolean;
    host: string;
    policy: string | null;
    subdomainPolicy: string | null;
    pct: number | null;
    rua: string | null;
    record: string | null;
  };
  dkim: {
    checkedSelectors: string[];
    verifiedSelectors: string[];
    valid: boolean;
    results: DomainDkimSelectorCheck[];
  };
  fixes: DomainDeliverabilityFix[];
  providerBlueprints: ProviderSetupBlueprint[];
  armed: false;
  autoSend: false;
  sends: 0;
}

export interface DomainsAuditResponse {
  ok: true;
  armed: false;
  autoSend: false;
  liveSends: 0;
  checkedAt: number;
  domains: DomainAuditItem[];
}

export interface DomainCheckResponse {
  ok: true;
  armed: false;
  autoSend: false;
  liveSends: 0;
  domain: DomainAuditItem;
  domains: DomainAuditItem[];
}

export interface SyncedFounderMeeting {
  slug: string;
  title: string;
  started: string | null;
  duration: string | null;
  hexId: string | null;
  summary: string;
  copyPrompt: string;
}

export interface SyncedMeetingsResponse {
  ok: true;
  armed: false;
  autoSend: false;
  liveSends: 0;
  meetings: SyncedFounderMeeting[];
}

export interface CrmSummaryResponse {
  op: "crm-summary";
  ok: true;
  productId: string;
  productName: string;
  motion: string;
  asOf: string;
  simulated: boolean;
  paused: boolean;
  armed: false;
  autoSend: false;
  liveSends: 0;
  sends: 0;
  contacts: {
    total: number;
    suppressed: number;
    byRole: Record<string, number>;
    byBasis: Record<string, number>;
    items: Array<{
      id: string;
      name: string;
      company: string;
      role: string;
      basis: string;
      suppressed: boolean;
      nextOn: string | null;
    }>;
  };
  opportunities: {
    total: number;
    open: number;
    readyOpen: number;
    achieved: number;
    lost: number;
    items: Array<{
      id: string;
      stage: string;
      motion: string;
      cents: number;
      contactId: string | null;
      campaign: string | null;
      ready: boolean;
      updated: number;
      suppressed?: boolean;
      nextOn?: string | null;
      closed?: boolean;
    }>;
  };
  pipeline: {
    motion: string;
    goal: string;
    total: number;
    open: number;
    readyOpen: number;
    closed: number;
    achieved: number;
    lost: number;
    incompleteHistory: number;
    closedWonCents: number | null;
    committedCents: number | null;
  };
  agenda: {
    total: number;
    restricted: number;
    optOutRequests: number;
    groups: Record<string, number>;
    blockers: string[];
    items: Array<{
      contactId?: string | null;
      opportunityId?: string | null;
      reason: string;
      group: string;
      summary: string;
      blocked: boolean;
      priority: number;
      channel: string | null;
      dueAt: number | null;
      nextOn: string | null;
    }>;
  };
  outcomes: {
    delivered: number;
    responders: number;
    positiveResponders: number;
    humanReplies: number;
    acquisitions: number;
    salesCents: number;
    refundCents: number;
    revenueCents: number;
    committedCents: number;
    fundedCents: number;
  };
  prospecting: {
    enabled: boolean;
    wavesCompatible: boolean;
    segments: number;
    companies: number;
    buyers: number;
    signals: number;
    openFollowups: number;
    totalFollowups: number;
    note: string;
  };
  suppressions: {
    workspaceTotal: number;
    productOptOuts: number;
  };
  reconciled: {
    approvalQueue: {
      total: number;
      pending: number;
      approved: number;
      skipped: number;
    };
    triage: {
      total: number;
      needsReply: number;
      actionable: number;
      resolved: number;
      closedStop: number;
    };
    waves: {
      total: number;
      active: number;
      pausedReplied: number;
      fencedStopped: number;
      fencedBounced: number;
    };
  };
}

export interface CloudSyncEnvelope {
  format: "autogtm-cf-e2e/v1";
  projectId: string;
  schemaVersion: "autogtm-shared-state/v2";
  version: number;
  iv: string;
  ciphertext: string;
  tag: string;
  sealedAt: number;
  envelopeSha256: string;
}

export interface CloudSyncSummary {
  projectsTotal: number;
  projectName: string;
  signalsCount: number;
  enrichmentsCount: number;
  wavesCount: number;
  warmTouchesCount: number;
  contentQueueCount: number;
  accountRosterCount: number;
  suppressionsCount: number;
}

export interface CloudSyncInitResponse {
  op: "init";
  ok: true;
  format: "autogtm-cf-e2e/v1";
  projectId: string;
  secretKey: string;
  authToken: string;
  authTokenHash: string;
  armed: false;
  autoSend: false;
  liveSends: 0;
  sends: 0;
  zeroKnowledgeVerified: true;
  zeroSecretsVerified: true;
  nubsPersonalExcluded: true;
  warning: string;
}

export interface CloudSyncSealResponse {
  op: "seal";
  ok: true;
  format: "autogtm-cf-e2e/v1";
  projectId: string;
  version: number;
  simulated: boolean;
  armed: false;
  autoSend: false;
  liveSends: 0;
  sends: 0;
  zeroKnowledgeVerified: true;
  zeroSecretsVerified: true;
  nubsPersonalExcluded: true;
  authToken: string;
  authTokenHash: string;
  snapshotDigest: string;
  plaintextBytes: number;
  envelopeBytes: number;
  envelope: CloudSyncEnvelope;
}

export interface CloudSyncOpenResponse {
  op: "open";
  ok: true;
  dryRun: boolean;
  imported: boolean;
  importable?: boolean;
  format: "autogtm-cf-e2e/v1";
  projectId: string;
  schemaVersion: "autogtm-shared-state/v2";
  version: number;
  sealedAt: number;
  exportedAt: number;
  simulated: boolean;
  envelopeSha256: string;
  snapshotDigest: string;
  authTokenHash: string;
  armed: false;
  autoSend: false;
  liveSends: 0;
  sends: 0;
  zeroKnowledgeVerified: true;
  zeroSecretsVerified: true;
  nubsPersonalExcluded: true;
  summary: CloudSyncSummary;
  importResult?: {
    projectsTotal: number;
    projectsCreated: number;
    signalsImported: number;
    enrichmentsImported: number;
    wavesImported: number;
    warmTouchesImported: number;
    contentImported: number;
    suppressionsImported: number;
  };
}

export type OutboundWatchState = "green" | "watch" | "burning";
export type OutboundScorecardStatus = "healthy" | "watch" | "pause_recommended";

export interface OutboundScorecardResponse {
  op: "scorecard";
  ok: true;
  productId: string;
  productName: string;
  simulated?: boolean;
  evaluatedAt: number;
  status: OutboundScorecardStatus;
  watchStatus: OutboundWatchState;
  pauseReasons: string[];
  warnings: string[];
  recommendedActions: string[];
  listQuality: {
    score: number;
    grade: "A" | "B" | "C" | "D" | "F";
    verifyGatePassed: boolean;
    verifyGateReasons: string[];
    totalLeads: number;
    eligibleLeads: number;
    withValidBusinessEmail: number;
    riskyRoleOrDisposableCount: number;
    invalidSyntaxCount: number;
    suppressedOrExcludedCount: number;
    atlCount: number;
    btlCount: number;
    signalBackedCompanyPct: number;
    warmRouteCoveragePct: number;
    breakdown: {
      verificationScore: number;
      authorityFitScore: number;
      signalCoverageScore: number;
      waveHygieneScore: number;
    };
  };
  deliverabilityWatch: {
    watchStatus: OutboundWatchState;
    domainsTracked: number;
    regressedDomains: string[];
    mailboxes: Array<{
      id: string;
      label: string;
      handleOrEmail: string;
      loginStatus: AccountRosterStatus;
      dailyCap: number;
      sentLast24h: number;
      utilizationPct: number;
      capExceeded: boolean;
      watchState: OutboundWatchState;
    }>;
  };
  funnel: {
    sent: number;
    delivered: number;
    bounced: number;
    bounceRateBps: number;
    stopped: number;
    stopRateBps: number;
    genuineOpens: number;
    genuineClicks: number;
    filteredBotClicks: number;
    humanReplies: number;
    positiveReplies: number;
    oooReplies: number;
    meetings: number;
    fencedDomains: string[];
    pausedRepliedDomains: string[];
  };
  copyLint: {
    auditedDrafts: number;
    avgScore: number | null;
    passingCount: number;
    failingCount: number;
  };
  gepaLeader: {
    variant: string;
    copyStyle: "segment_3line" | "reply_method_4step";
    sampleSize: number;
    clickRateBps: number | null;
    replyRateBps: number | null;
    meetingRateBps: number | null;
  } | null;
  armed: false;
  autoSend: false;
  liveSends: 0;
  sends: 0;
}
