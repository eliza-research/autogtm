// spec/app/index.md, "Story: Navigate and operate the unified workspace"

export type SurfaceId = "today" | "markets" | "signals" | "inbox" | "content";

export type SpecModuleKey = "signals" | "content" | "claims" | "sync";

export type ExtraModuleKey = "events" | "scoreboard" | "multiPipeline";

export type ModuleKey = SpecModuleKey | ExtraModuleKey;

export type MarketStatus = "active" | "testing" | "paused" | "ignored";

export type PipelineStatus = "active" | "paused";

export type ChannelKind = "Email" | "LinkedIn" | "X" | "GitHub" | "Reddit" | "Telegram" | "Hiring" | "Events" | "Funding" | "Blog" | "Video";

export type ToneKind = "primary" | "ok" | "warn" | "destructive" | "info";

export interface FunnelStage {
  readonly stage: string;
  readonly count: number;
  readonly tone: ToneKind;
}

export interface FunnelData {
  readonly marketsActive: number;
  readonly marketsTesting: number;
  readonly marketsPaused: number;
  readonly marketsIgnored: number;
  readonly orgsTotal: number;
  readonly contactsTotal: number;
  readonly contactsReady: number;
  readonly contactsHeld: number;
  readonly contactsFenced: number;
  readonly draftsPending: number;
  readonly draftsApproved: number;
  readonly draftsSent: number;
  readonly repliesTotal: number;
  readonly needsReply: number;
  readonly signalsNew: number;
  readonly deadlinesUpcoming: number;
  readonly contentTotal: number;
}

export interface TrackData {
  readonly slug: string;
  readonly name: string;
  readonly status: PipelineStatus;
  readonly goal: string | null;
  readonly stages: readonly string[];
  readonly marketsCount: number;
  readonly orgsCount: number;
  readonly contactsReady: number;
  readonly draftsPending: number;
  readonly signalsCount: number;
}

export interface ReadinessData {
  readonly ready: number;
  readonly enriching: number;
  readonly held: number;
  readonly fenced: number;
  readonly holdCodeCounts: Readonly<Record<string, number>>;
}

export interface EnrichSummaryData {
  readonly freeRuns: number;
  readonly paidRuns: number;
  readonly totalRuns: number;
  readonly costCents: number;
  readonly budgetCapCents: number;
}

export interface MarketItem {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly pipeline: string;
  readonly status: MarketStatus;
  readonly ignoredReason: string | null;
  readonly icpSummary: string | null;
  readonly orgsCount: number;
  readonly readyCount: number;
  readonly heldCount: number;
  readonly draftsCount: number;
  readonly demandScore: number | null;
  readonly aeoScore: number | null;
}

export interface ClaimEntry {
  readonly id: string;
  readonly code: string;
  readonly polarity: "say" | "dont_say" | "standing_answer" | "lesson";
  readonly category: string;
  readonly text: string;
  readonly patternRegex?: string | null;
}

export interface ClaimRule {
  readonly phrase: string;
  readonly fix: string;
  readonly patternRegex?: string | null;
}

export interface ApprovalDraft {
  readonly id: string;
  readonly channel: ChannelKind;
  readonly source: ChannelKind;
  readonly author: string;
  readonly contact: string;
  readonly company: string;
  readonly pipeline: string;
  readonly signal: string;
  readonly subject?: string | null;
  readonly body: string;
  readonly status: "pending" | "approved" | "held" | "skipped";
  readonly approvalToken?: string;
  readonly leaseOwner?: string | null;
  readonly orgId?: string | null;
  readonly contactId?: string | null;
  readonly segmentId?: string | null;
  readonly lintStatus?: "pending" | "pass" | "warn" | "blocked";
}

export interface DeadlineEntry {
  readonly id: string;
  readonly source: "entry" | "signal";
  readonly pipelineSlug: string;
  readonly orgId: string | null;
  readonly title: string;
  readonly deadlineAt: number;
  readonly stage: string | null;
  readonly eligibilityVerdict: string | null;
  readonly sourceUrl: string | null;
}

export interface EnrichTraceStep {
  readonly step: string;
  readonly cost: string;
  readonly status: "hit" | "miss" | "paid" | "queued" | "skip" | "stop";
  readonly note: string;
}

export interface WorkbookPipelineInfo {
  readonly entryId: string;
  readonly pipelineSlug: string;
  readonly stage: string;
  readonly stageType: "open" | "won" | "lost" | "parked";
  readonly priority: "P0" | "P1" | "P2" | "P3";
  readonly score: number;
  readonly segmentId: string | null;
}

export interface WorkbookAccount {
  readonly id: string;
  readonly orgId: string;
  readonly contactId: string | null;
  readonly primaryEntryId: string | null;
  readonly org: string;
  readonly domain: string;
  readonly website: string | null;
  readonly pipelines: readonly WorkbookPipelineInfo[];
  readonly segmentId: string | null;
  readonly segmentName: string | null;
  readonly segmentStatus: MarketStatus | null;
  readonly contact: string;
  readonly role: string;
  readonly email: string | null;
  readonly emailStatus: string | null;
  readonly linkedinUrl: string | null;
  readonly xHandle: string | null;
  readonly socials: readonly ChannelKind[];
  readonly score: number;
  readonly stage: string | null;
  readonly readiness: "Ready" | "Enriching" | "Held" | "STOP";
  readonly holdCodes: readonly string[];
  readonly holdCode: string | null;
  readonly leaseOwner: string | null;
  readonly trace: readonly EnrichTraceStep[];
}

export interface WorkbookPage {
  readonly items: readonly WorkbookAccount[];
  readonly total: number;
  readonly page: number;
  readonly limit: number;
  readonly totalPages: number;
}

export interface WorkbookFilterState {
  readonly segmentId: string | null;
  readonly readiness: "all" | "Ready" | "Held" | "Enriching" | "STOP";
  readonly stage: string;
  readonly q: string;
  readonly page: number;
  readonly limit: number;
}

export interface SignalItem {
  readonly id: string;
  readonly pipelineSlug: string;
  readonly source: ChannelKind;
  readonly kind: string;
  readonly tier: "hot" | "warm" | "watch";
  readonly score: number;
  readonly org: string;
  readonly contact: string;
  readonly text: string;
  readonly sourceUrl: string | null;
  readonly time: string;
  readonly status: "new" | "promoted" | "dismissed";
  readonly drafted: boolean;
}

export interface SignalVolume {
  readonly source: ChannelKind;
  readonly count: number;
  readonly tone: ToneKind;
}

export interface SuppressionEntry {
  readonly digest: string;
  readonly kind: "email" | "domain" | "handle" | "phone";
  readonly reason: string;
  readonly hint: string;
}

export interface InboxMessage {
  readonly dir: "inbound" | "outbound";
  readonly sender: string;
  readonly time: string;
  readonly text: string;
}

export interface InboxThread {
  readonly id: string;
  readonly threadKey: string;
  readonly channel: ChannelKind;
  readonly contact: string;
  readonly company: string;
  readonly domain: string;
  readonly lease: string | null;
  readonly intent: "Interested" | "Question" | "OOO" | "STOP";
  readonly oooResumeOn: string | null;
  readonly time: string;
  readonly snippet: string;
  readonly messages: readonly InboxMessage[];
  readonly draftReply: string;
}

export interface CalendarSlot {
  readonly id: string;
  readonly pipelineSlug: string;
  readonly day: string;
  readonly date: string;
  readonly platform: ChannelKind | null;
  readonly title: string;
  readonly status: "" | "Idea" | "Draft" | "Scheduled" | "Published";
  readonly body: string;
  readonly firstReply: string;
}

export interface StandingAnswer {
  readonly id: string;
  readonly trigger: string;
  readonly reply: string;
}

export interface EngagerItem {
  readonly id: string;
  readonly name: string;
  readonly company: string;
  readonly platform: ChannelKind;
  readonly quote: string;
  readonly fit: number;
  readonly promoted: boolean;
}

export interface LeaseEntry {
  readonly id: string;
  readonly target: string;
  readonly targetKey?: string;
  readonly owner: string;
  readonly expiresIn: string;
}

export interface EnrichPreviewResult {
  readonly tier: string;
  readonly provider: string;
  readonly count: number;
  readonly estimatedCents: number;
  readonly spentCents: number;
  readonly budgetCapCents: number;
  readonly remainingBudgetCents: number;
  readonly permitted: boolean;
}

export interface ProjectData {
  readonly id: string;
  readonly slug: string;
  readonly workspaceId?: string;
  readonly projectId: string;
  readonly secretKey: string;
  readonly name: string;
  readonly domain: string | null;
  readonly activeTrack: string | null;
  readonly tracks: readonly TrackData[];
  readonly extraModules: Readonly<Record<ExtraModuleKey, boolean>>;
  readonly funnel: FunnelData;
  readonly readinessBreakdown: ReadinessData;
  readonly enrichmentSummary: EnrichSummaryData;
  readonly markets: readonly MarketItem[];
  readonly claims: readonly ClaimEntry[];
  readonly dontSay: readonly ClaimRule[];
  readonly approvals: readonly ApprovalDraft[];
  readonly approvalsBlockedCount: number;
  readonly deadlines: readonly DeadlineEntry[];
  readonly workbook: readonly WorkbookAccount[];
  readonly workbookTotal: number;
  readonly signals: readonly SignalItem[];
  readonly suppressions: readonly SuppressionEntry[];
  readonly stopFence: readonly string[];
  readonly inbox: readonly InboxThread[];
  readonly calendar: readonly CalendarSlot[];
  readonly standingAnswers: readonly StandingAnswer[];
  readonly engagers: readonly EngagerItem[];
  readonly leases: readonly LeaseEntry[];
}

export interface LiveApiSnapshot {
  readonly live: boolean;
  readonly syncUrl: string;
  readonly workspaceCount: number;
  readonly projects?: Readonly<Record<string, ProjectData>>;
  readonly initialWorkbook?: WorkbookPage | null;
}
