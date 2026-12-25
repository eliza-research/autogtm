// spec/app/index.md, "Story: Navigate and operate the unified workspace"
import type {
  ChannelKind,
  ClaimEntry,
  ClaimRule,
  FunnelStage,
  ProjectData,
  SignalItem,
  SignalVolume,
  ToneKind,
  WorkbookAccount,
  WorkbookFilterState,
  WorkbookPage,
} from "./types.ts";

export const DEFAULT_SYNC_URL = "https://autogtm.xyz";

export const STORY_CITATION = 'spec/app/index.md, "Story: Navigate and operate the unified workspace"';

export const DEFAULT_STAGES: readonly string[] = [
  "research",
  "qualified",
  "outreach",
  "replied",
  "meeting",
  "won",
  "lost",
];

export const AGENT_SKILLS: readonly { readonly id: string; readonly tool: string; readonly step: string }[] = [
  { id: "01-gtm-setup", tool: "gtm_setup", step: "01" },
  { id: "02-gtm-markets", tool: "gtm_markets", step: "02" },
  { id: "03-gtm-sourcing", tool: "gtm_crm", step: "03" },
  { id: "04-gtm-enrichment", tool: "gtm_enrich", step: "04" },
  { id: "05-gtm-signals", tool: "gtm_signals", step: "05" },
  { id: "06-gtm-outreach", tool: "gtm_outreach", step: "06" },
  { id: "07-gtm-inbox", tool: "gtm_inbox", step: "07" },
  { id: "08-gtm-content", tool: "gtm_content", step: "08" },
  { id: "09-gtm-sync", tool: "gtm_sync", step: "09" },
];

export function deriveDontSay(claims: readonly ClaimEntry[]): readonly ClaimRule[] {
  return claims
    .filter((c) => c.polarity === "dont_say")
    .map((c) => ({
      phrase: c.text,
      fix: `Remove ${c.code}`,
      patternRegex: c.patternRegex ?? null,
    }));
}

export function lintClaimsText(text: string, rules: readonly ClaimRule[], claimsOn: boolean): readonly ClaimRule[] {
  if (!claimsOn) return [];
  const lower = text.toLowerCase();
  return rules.filter((rule) => {
    if (rule.phrase.length > 0 && lower.includes(rule.phrase.toLowerCase())) {
      return true;
    }
    if (rule.patternRegex && rule.patternRegex.length > 0) {
      try {
        return new RegExp(rule.patternRegex, "i").test(text);
      } catch {
        return false;
      }
    }
    return false;
  });
}

function sourceTone(source: ChannelKind): ToneKind {
  if (source === "Reddit" || source === "Email") return "destructive";
  if (source === "Funding") return "ok";
  if (source === "Events") return "warn";
  if (source === "GitHub" || source === "Telegram") return "info";
  return "primary";
}

export function computeSignalVolumes(signals: readonly SignalItem[]): readonly SignalVolume[] {
  const counts = new Map<ChannelKind, number>();
  for (const sig of signals) {
    if (sig.status === "dismissed") continue;
    counts.set(sig.source, (counts.get(sig.source) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([source, count]) => ({ source, count, tone: sourceTone(source) }));
}

export function buildFunnelStages(proj: ProjectData): readonly FunnelStage[] {
  const drafted = proj.funnel.draftsPending + proj.funnel.draftsApproved + proj.funnel.draftsSent;
  return [
    { stage: "Orgs", count: proj.funnel.orgsTotal, tone: "primary" },
    { stage: "Contacts", count: proj.funnel.contactsTotal, tone: "info" },
    { stage: "Ready", count: proj.funnel.contactsReady, tone: "ok" },
    { stage: "Drafted", count: drafted, tone: "warn" },
    { stage: "Replied", count: proj.funnel.repliesTotal, tone: "ok" },
  ];
}

export function filterLocalWorkbook(
  accounts: readonly WorkbookAccount[],
  activeTrack: string | null,
  filter: WorkbookFilterState,
): WorkbookPage {
  const q = filter.q.trim().toLowerCase();
  const matched = accounts.filter((row) => {
    if (activeTrack && activeTrack !== "all") {
      if (!row.pipelines.some((p) => p.pipelineSlug === activeTrack)) return false;
    }
    if (filter.segmentId && row.segmentId !== filter.segmentId) return false;
    if (filter.readiness !== "all" && row.readiness !== filter.readiness) return false;
    if (filter.stage && filter.stage !== "all") {
      const hasStage = row.stage === filter.stage || row.pipelines.some((p) => p.stage === filter.stage);
      if (!hasStage) return false;
    }
    if (q.length > 0) {
      const hay = `${row.org} ${row.domain} ${row.contact} ${row.role} ${row.email ?? ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const total = matched.length;
  const totalPages = total === 0 ? 0 : Math.ceil(total / filter.limit);
  const safePage = totalPages === 0 ? 1 : Math.min(Math.max(1, filter.page), totalPages);
  const start = (safePage - 1) * filter.limit;
  return {
    items: matched.slice(start, start + filter.limit),
    total,
    page: safePage,
    limit: filter.limit,
    totalPages,
  };
}

export function formatDeadlineCountdown(deadlineAt: number): { readonly label: string; readonly tone: ToneKind } {
  const diffDays = Math.ceil((deadlineAt - Date.now()) / 86_400_000);
  if (diffDays <= 0) return { label: "Due", tone: "destructive" };
  if (diffDays <= 14) return { label: `T-${diffDays}d`, tone: "destructive" };
  if (diffDays <= 30) return { label: `T-${diffDays}d`, tone: "warn" };
  return { label: `T-${diffDays}d`, tone: "primary" };
}

const DAY_MS = 86_400_000;
const BASE_NOW = Date.now();

const ALPHA_CLAIMS: readonly ClaimEntry[] = [
  { id: "cl-s1", code: "S1", polarity: "say", category: "hardware", text: "Dedicated single-tenant NVIDIA B200/H200 clusters with InfiniBand and hardware attestation" },
  { id: "cl-d1", code: "D1", polarity: "dont_say", category: "compliance", text: "HIPAA certified", patternRegex: "hipaa\\s+certified" },
  { id: "cl-d2", code: "D2", polarity: "dont_say", category: "legal", text: "guarantee", patternRegex: "\\bguarante(e|ed|es)\\b" },
  { id: "cl-d3", code: "D3", polarity: "dont_say", category: "regulatory", text: "SEC-approved", patternRegex: "sec[-\\s]+approved" },
  { id: "cl-d4", code: "D4", polarity: "dont_say", category: "capacity", text: "unlimited", patternRegex: "\\bunlimited\\b" },
  { id: "cl-sa1", code: "SA1", polarity: "standing_answer", category: "security", text: "Single-tenant bare-metal clusters with hardware TEE attestation and BAA available on enterprise agreements." },
];

const NORTHSTAR_CLAIMS: readonly ClaimEntry[] = [
  { id: "cl-ns-s1", code: "S1", polarity: "say", category: "delivery", text: "4-week fixed-scope eval + guardrails sprint led by senior ML engineers" },
  { id: "cl-ns-d1", code: "D1", polarity: "dont_say", category: "claims", text: "100% hallucination-free", patternRegex: "100%\\s+hallucination" },
];

const GRACE_CLAIMS: readonly ClaimEntry[] = [
  { id: "cl-gr-s1", code: "S1", polarity: "say", category: "product", text: "Consumer voice-guided family communication tablet designed for older adults" },
  { id: "cl-gr-d1", code: "D1", polarity: "dont_say", category: "fda", text: "FDA-cleared", patternRegex: "fda[-\\s]+cleared" },
  { id: "cl-gr-sa1", code: "SA1", polarity: "standing_answer", category: "positioning", text: "Grace is a consumer family communication tablet, not a medical device." },
];

export const DEMO_PROJECTS: Readonly<Record<string, ProjectData>> = {
  autogtm: {
    id: "autogtm",
    slug: "alpha-compute",
    projectId: "proj_alphacompute_9f4a",
    secretKey: "agtm_sec_9f4a7c2e1b8d4k8m2",
    name: "Alpha Compute",
    domain: "alphacompute.ai",
    activeTrack: null,
    tracks: [
      { slug: "gpu-sales", name: "GPU Sales", status: "active", goal: "Close 12-month single-tenant B200/H200 clusters", stages: DEFAULT_STAGES, marketsCount: 1, orgsCount: 2, contactsReady: 1, draftsPending: 1, signalsCount: 1 },
      { slug: "confidential-compute", name: "Confidential Compute", status: "active", goal: "Win regulated health & legal enclave inference workloads", stages: DEFAULT_STAGES, marketsCount: 1, orgsCount: 2, contactsReady: 1, draftsPending: 1, signalsCount: 1 },
      { slug: "capital", name: "Capital", status: "active", goal: "Source GPU SPV & infrastructure debt partners", stages: ["target", "intro", "pitched", "diligence", "committed", "passed"], marketsCount: 1, orgsCount: 1, contactsReady: 1, draftsPending: 0, signalsCount: 1 },
      { slug: "events", name: "Events", status: "active", goal: "Book executive meetings & CfP slots for Q1/Q2 summits", stages: ["evaluating", "submitted", "accepted", "attending", "closed"], marketsCount: 0, orgsCount: 0, contactsReady: 0, draftsPending: 0, signalsCount: 0 },
    ],
    extraModules: { events: true, scoreboard: true, multiPipeline: true },
    funnel: {
      marketsActive: 2,
      marketsTesting: 1,
      marketsPaused: 0,
      marketsIgnored: 1,
      orgsTotal: 4,
      contactsTotal: 4,
      contactsReady: 2,
      contactsHeld: 1,
      contactsFenced: 1,
      draftsPending: 2,
      draftsApproved: 0,
      draftsSent: 0,
      repliesTotal: 2,
      needsReply: 1,
      signalsNew: 3,
      deadlinesUpcoming: 2,
      contentTotal: 2,
    },
    readinessBreakdown: {
      ready: 2,
      enriching: 0,
      held: 1,
      fenced: 1,
      holdCodeCounts: { find_email: 1 },
    },
    enrichmentSummary: {
      freeRuns: 14,
      paidRuns: 1,
      totalRuns: 15,
      costCents: 12,
      budgetCapCents: 2500,
    },
    markets: [
      { id: "seg-labs", slug: "mid-size-ai-labs", name: "Mid-Size AI Labs (<2k)", pipeline: "gpu-sales", status: "active", ignoredReason: null, icpSummary: "Series A–C labs hitting AWS p5 / H100 queue wait times", orgsCount: 2, readyCount: 1, heldCount: 1, draftsCount: 1, demandScore: 92, aeoScore: 78 },
      { id: "seg-tee", slug: "regulated-health-legal", name: "Regulated Health & Legal", pipeline: "confidential-compute", status: "active", ignoredReason: null, icpSummary: "Legal & clinical AI teams needing verifiable enclave inference", orgsCount: 1, readyCount: 1, heldCount: 0, draftsCount: 1, demandScore: 84, aeoScore: 71 },
      { id: "seg-cap", slug: "infra-credit-spvs", name: "Infra Credit & GPU SPVs", pipeline: "capital", status: "testing", ignoredReason: null, icpSummary: "Private credit & structured GPU lease desks", orgsCount: 1, readyCount: 0, heldCount: 0, draftsCount: 0, demandScore: 76, aeoScore: 60 },
      { id: "seg-gov", slug: "sovereign-public-ai", name: "Sovereign Public AI", pipeline: "confidential-compute", status: "ignored", ignoredReason: "18mo procurement cycles & ITAR blockers", icpSummary: "Federal sovereign cloud procurements", orgsCount: 0, readyCount: 0, heldCount: 0, draftsCount: 0, demandScore: 34, aeoScore: 40 },
    ],
    claims: ALPHA_CLAIMS,
    dontSay: deriveDontSay(ALPHA_CLAIMS),
    approvals: [
      {
        id: "ap-ac-2",
        channel: "Email",
        source: "Hiring",
        author: "Maya",
        contact: "Marcus Vance",
        company: "Helios BioAI",
        pipeline: "gpu-sales",
        signal: "Hiring Staff ML Eng: AWS p5 queue friction",
        subject: "Dedicated B200 clusters vs AWS p5 queue",
        body: "Marcus — noticed Helios scaling protein-folding runs off p5 queues. Single-tenant NVIDIA B200 clusters on 12-month terms with InfiniBand are open. Worth comparing specs?",
        status: "pending",
        orgId: "org-helios",
        contactId: "cnt-marcus",
        segmentId: "seg-labs",
        lintStatus: "pass",
      },
      {
        id: "ap-ac-1",
        channel: "Email",
        source: "Reddit",
        author: "Claude",
        contact: "Dr. Elena Rostova",
        company: "Cortex Legal AI",
        pipeline: "confidential-compute",
        signal: "r/LocalLLaMA: enclave inference for legal briefs",
        subject: "Enclave inference attestation for Cortex",
        body: "Elena — saw your note on keeping client briefs out of multi-tenant LLM logs. We run HIPAA certified, guaranteed private B200 TEE clusters. Worth sharing our 1-page attestation sheet?",
        status: "pending",
        orgId: "org-cortex",
        contactId: "cnt-elena",
        segmentId: "seg-tee",
        lintStatus: "blocked",
      },
    ],
    approvalsBlockedCount: 1,
    deadlines: [
      { id: "dl-metro", source: "entry", pipelineSlug: "events", orgId: null, title: "Metro Connect 2027 CfP", deadlineAt: BASE_NOW + 18 * DAY_MS, stage: "evaluating", eligibilityVerdict: "go", sourceUrl: "https://metroconnect.example" },
      { id: "dl-gtc", source: "entry", pipelineSlug: "events", orgId: null, title: "GTC San Jose Partner Showcase", deadlineAt: BASE_NOW + 42 * DAY_MS, stage: "submitted", eligibilityVerdict: "conditional", sourceUrl: null },
    ],
    workbook: [
      {
        id: "org-helios",
        orgId: "org-helios",
        contactId: "cnt-marcus",
        primaryEntryId: "ent-helios-gpu",
        org: "Helios BioAI",
        domain: "heliosbio.ai",
        website: "https://heliosbio.ai",
        pipelines: [
          { entryId: "ent-helios-gpu", pipelineSlug: "gpu-sales", stage: "outreach", stageType: "open", priority: "P0", score: 94, segmentId: "seg-labs" },
          { entryId: "ent-helios-cap", pipelineSlug: "capital", stage: "target", stageType: "open", priority: "P2", score: 78, segmentId: "seg-cap" },
        ],
        segmentId: "seg-labs",
        segmentName: "Mid-Size AI Labs (<2k)",
        segmentStatus: "active",
        contact: "Marcus Vance",
        role: "VP Infrastructure",
        email: "mvance@heliosbio.ai",
        emailStatus: "verified",
        linkedinUrl: "https://linkedin.com/in/mvance",
        xHandle: "@mvance_ml",
        socials: ["Email", "LinkedIn", "X"],
        score: 94,
        stage: "outreach",
        readiness: "Ready",
        holdCodes: [],
        holdCode: null,
        leaseOwner: "Maya",
        trace: [
          { step: "0_cache", cost: "$0.00", status: "hit", note: "Existing workspace record" },
          { step: "2_public_dns_mx", cost: "$0.00", status: "hit", note: "Google Workspace MX verified" },
        ],
      },
      {
        id: "org-cortex",
        orgId: "org-cortex",
        contactId: "cnt-elena",
        primaryEntryId: "ent-cortex-tee",
        org: "Cortex Legal AI",
        domain: "cortexlegal.ai",
        website: "https://cortexlegal.ai",
        pipelines: [
          { entryId: "ent-cortex-tee", pipelineSlug: "confidential-compute", stage: "qualified", stageType: "open", priority: "P1", score: 89, segmentId: "seg-tee" },
        ],
        segmentId: "seg-tee",
        segmentName: "Regulated Health & Legal",
        segmentStatus: "active",
        contact: "Dr. Elena Rostova",
        role: "CTO",
        email: "elena@cortexlegal.ai",
        emailStatus: "published",
        linkedinUrl: "https://linkedin.com/in/erostova",
        xHandle: null,
        socials: ["Email", "LinkedIn"],
        score: 89,
        stage: "qualified",
        readiness: "Ready",
        holdCodes: [],
        holdCode: null,
        leaseOwner: null,
        trace: [{ step: "2_public_dns_mx", cost: "$0.00", status: "hit", note: "Published author email" }],
      },
      {
        id: "org-veloce",
        orgId: "org-veloce",
        contactId: "cnt-sam",
        primaryEntryId: "ent-veloce-gpu",
        org: "Veloce Robotics",
        domain: "velocerobotics.io",
        website: "https://velocerobotics.io",
        pipelines: [
          { entryId: "ent-veloce-gpu", pipelineSlug: "gpu-sales", stage: "research", stageType: "open", priority: "P1", score: 82, segmentId: "seg-labs" },
        ],
        segmentId: "seg-labs",
        segmentName: "Mid-Size AI Labs (<2k)",
        segmentStatus: "active",
        contact: "Sam Patel",
        role: "Head of ML Platform",
        email: null,
        emailStatus: "unknown",
        linkedinUrl: "https://linkedin.com/in/sampatel",
        xHandle: null,
        socials: ["LinkedIn"],
        score: 82,
        stage: "research",
        readiness: "Held",
        holdCodes: ["find_email"],
        holdCode: "find_email",
        leaseOwner: null,
        trace: [{ step: "3_agent_research", cost: "$0.00", status: "miss", note: "No public email; needs enrichment" }],
      },
      {
        id: "org-legacy",
        orgId: "org-legacy",
        contactId: "cnt-pat",
        primaryEntryId: "ent-legacy-cap",
        org: "Legacy Cloud Corp",
        domain: "legacycloud.example",
        website: "https://legacycloud.example",
        pipelines: [
          { entryId: "ent-legacy-cap", pipelineSlug: "capital", stage: "passed", stageType: "lost", priority: "P3", score: 40, segmentId: "seg-cap" },
        ],
        segmentId: "seg-cap",
        segmentName: "Infra Credit & GPU SPVs",
        segmentStatus: "testing",
        contact: "Pat Morales",
        role: "VP Corp Dev",
        email: "pat@legacycloud.example",
        emailStatus: "published",
        linkedinUrl: null,
        xHandle: null,
        socials: ["Email"],
        score: 40,
        stage: "passed",
        readiness: "STOP",
        holdCodes: ["do_not_contact"],
        holdCode: "do_not_contact",
        leaseOwner: null,
        trace: [{ step: "0_cache", cost: "$0.00", status: "stop", note: "Global STOP suppression active" }],
      },
    ],
    workbookTotal: 4,
    signals: [
      { id: "sig-ac-1", pipelineSlug: "gpu-sales", source: "Hiring", kind: "hiring_signal", tier: "hot", score: 94, org: "Helios BioAI", contact: "Marcus Vance", text: "Hiring Staff ML Infra Eng to migrate off AWS p5 queues", sourceUrl: null, time: "2h", status: "new", drafted: false },
      { id: "sig-ac-2", pipelineSlug: "confidential-compute", source: "Reddit", kind: "switching_pain", tier: "hot", score: 90, org: "Cortex Legal AI", contact: "Dr. Elena Rostova", text: "Asked r/LocalLLaMA about private enclave inference for legal briefs", sourceUrl: null, time: "5h", status: "new", drafted: false },
      { id: "sig-ac-3", pipelineSlug: "capital", source: "Funding", kind: "funding_round", tier: "warm", score: 85, org: "Vertex Credit", contact: "Hannah Park", text: "Closed $400M AI infrastructure credit vehicle", sourceUrl: null, time: "1d", status: "new", drafted: false },
    ],
    suppressions: [
      { digest: "sup_legacy_001", kind: "domain", reason: "stop", hint: "legacycloud.example" },
    ],
    stopFence: ["legacycloud.example"],
    inbox: [
      {
        id: "th-ac-1",
        threadKey: "email:mvance@heliosbio.ai",
        channel: "Email",
        contact: "Marcus Vance",
        company: "Helios BioAI",
        domain: "heliosbio.ai",
        lease: "Maya",
        intent: "Interested",
        oooResumeOn: null,
        time: "1h",
        snippet: "Can you share the 12-month B200 InfiniBand pricing table?",
        messages: [
          { dir: "inbound", sender: "Marcus Vance", time: "Today 09:15", text: "Saw your note — we are evaluating 64-GPU dedicated clusters for Q2. Can you send the 12-month B200 InfiniBand architecture spec?" },
        ],
        draftReply: "Marcus — sending over the 1-page single-tenant B200 InfiniBand topology and 12-month reservation options now.",
      },
      {
        id: "th-ac-2",
        threadKey: "email:elena@cortexlegal.ai",
        channel: "Email",
        contact: "Dr. Elena Rostova",
        company: "Cortex Legal AI",
        domain: "cortexlegal.ai",
        lease: null,
        intent: "OOO",
        oooResumeOn: "2027-01-12",
        time: "4h",
        snippet: "Out of office until 2027-01-12 — limited email access.",
        messages: [
          { dir: "inbound", sender: "Dr. Elena Rostova", time: "Today 06:00", text: "Automatic reply: I am out of office returning on 2027-01-12." },
        ],
        draftReply: "",
      },
    ],
    calendar: [
      { id: "c1", pipelineSlug: "gpu-sales", day: "Mon", date: "28", platform: "LinkedIn", title: "Why p5 queue wait times kill training velocity", status: "Scheduled", body: "Three engineering teams showed us their real GPU utilization logs this week. Idle queue wait time cost more than compute.", firstReply: "Benchmark methodology & raw queue math." },
      { id: "c2", pipelineSlug: "gpu-sales", day: "Tue", date: "29", platform: null, title: "", status: "", body: "", firstReply: "" },
      { id: "c3", pipelineSlug: "confidential-compute", day: "Wed", date: "30", platform: "X", title: "Hardware TEE attestation in 4 steps", status: "Draft", body: "How regulated legal and healthcare teams verify model weights and prompts never leave encrypted memory.", firstReply: "Attestation checklist." },
      { id: "c4", pipelineSlug: "gpu-sales", day: "Thu", date: "31", platform: null, title: "", status: "", body: "", firstReply: "" },
      { id: "c5", pipelineSlug: "gpu-sales", day: "Fri", date: "01", platform: null, title: "", status: "", body: "", firstReply: "" },
      { id: "c6", pipelineSlug: "gpu-sales", day: "Sat", date: "02", platform: null, title: "", status: "", body: "", firstReply: "" },
      { id: "c7", pipelineSlug: "gpu-sales", day: "Sun", date: "03", platform: null, title: "", status: "", body: "", firstReply: "" },
    ],
    standingAnswers: [
      { id: "sa-1", trigger: "SA1 · security", reply: "Single-tenant bare-metal clusters with hardware TEE attestation and BAA available on enterprise agreements." },
    ],
    engagers: [
      { id: "eng-1", name: "Priya Nair", company: "NovaFold Labs", platform: "LinkedIn", quote: "Our p5 reservations slipped 3 weeks — would love those utilization benchmarks.", fit: 93, promoted: false },
    ],
    leases: [
      { id: "ls-1", target: "contact:cnt-marcus", targetKey: "contact:cnt-marcus", owner: "Maya", expiresIn: "42m" },
    ],
  },
  "northstar-ai": {
    id: "northstar-ai",
    slug: "northstar-advisory",
    projectId: "proj_northstar_4b2c",
    secretKey: "agtm_sec_4b2c8e1f0a9d3k7p",
    name: "Northstar Advisory",
    domain: "northstaradvisory.ai",
    activeTrack: null,
    tracks: [
      { slug: "retainers", name: "Retainers", status: "active", goal: "Close 4-week eval & guardrails sprints", stages: ["sourced", "audit_sent", "discovery", "proposal", "won", "lost"], marketsCount: 1, orgsCount: 1, contactsReady: 1, draftsPending: 1, signalsCount: 1 },
    ],
    extraModules: { events: false, scoreboard: true, multiPipeline: false },
    funnel: {
      marketsActive: 1,
      marketsTesting: 0,
      marketsPaused: 0,
      marketsIgnored: 0,
      orgsTotal: 1,
      contactsTotal: 1,
      contactsReady: 1,
      contactsHeld: 0,
      contactsFenced: 0,
      draftsPending: 1,
      draftsApproved: 0,
      draftsSent: 0,
      repliesTotal: 0,
      needsReply: 0,
      signalsNew: 1,
      deadlinesUpcoming: 0,
      contentTotal: 0,
    },
    readinessBreakdown: { ready: 1, enriching: 0, held: 0, fenced: 0, holdCodeCounts: {} },
    enrichmentSummary: { freeRuns: 3, paidRuns: 0, totalRuns: 3, costCents: 0, budgetCapCents: 1500 },
    markets: [
      { id: "seg-ns-1", slug: "fintech-llm-teams", name: "Fintech LLM Teams", pipeline: "retainers", status: "active", ignoredReason: null, icpSummary: "VP Eng at Series B fintechs shipping customer-facing copilots", orgsCount: 1, readyCount: 1, heldCount: 0, draftsCount: 1, demandScore: 88, aeoScore: 70 },
    ],
    claims: NORTHSTAR_CLAIMS,
    dontSay: deriveDontSay(NORTHSTAR_CLAIMS),
    approvals: [
      {
        id: "ap-ns-1",
        channel: "Email",
        source: "GitHub",
        author: "Operator",
        contact: "Claire Brooks",
        company: "LedgerFlow",
        pipeline: "retainers",
        signal: "Opened PR adding LLM eval harness",
        subject: "4-week eval & guardrails sprint for LedgerFlow",
        body: "Claire — saw LedgerFlow building out an internal eval harness. We run 4-week fixed-scope eval sprints for fintech teams. Worth sharing a sample scorecard?",
        status: "pending",
        orgId: "org-ledger",
        contactId: "cnt-claire",
        segmentId: "seg-ns-1",
        lintStatus: "pass",
      },
    ],
    approvalsBlockedCount: 0,
    deadlines: [],
    workbook: [
      {
        id: "org-ledger",
        orgId: "org-ledger",
        contactId: "cnt-claire",
        primaryEntryId: "ent-ledger-ret",
        org: "LedgerFlow",
        domain: "ledgerflow.com",
        website: "https://ledgerflow.com",
        pipelines: [{ entryId: "ent-ledger-ret", pipelineSlug: "retainers", stage: "discovery", stageType: "open", priority: "P1", score: 91, segmentId: "seg-ns-1" }],
        segmentId: "seg-ns-1",
        segmentName: "Fintech LLM Teams",
        segmentStatus: "active",
        contact: "Claire Brooks",
        role: "VP Engineering",
        email: "claire@ledgerflow.com",
        emailStatus: "verified",
        linkedinUrl: "https://linkedin.com/in/cbrooks",
        xHandle: null,
        socials: ["Email", "LinkedIn"],
        score: 91,
        stage: "discovery",
        readiness: "Ready",
        holdCodes: [],
        holdCode: null,
        leaseOwner: null,
        trace: [{ step: "0_cache", cost: "$0.00", status: "hit", note: "Verified contact" }],
      },
    ],
    workbookTotal: 1,
    signals: [
      { id: "sig-ns-1", pipelineSlug: "retainers", source: "GitHub", kind: "github_pr", tier: "hot", score: 91, org: "LedgerFlow", contact: "Claire Brooks", text: "Opened PR #412 refactoring prompt evaluation suite", sourceUrl: null, time: "3h", status: "new", drafted: false },
    ],
    suppressions: [],
    stopFence: [],
    inbox: [],
    calendar: [
      { id: "cn1", pipelineSlug: "retainers", day: "Mon", date: "28", platform: null, title: "", status: "", body: "", firstReply: "" },
      { id: "cn2", pipelineSlug: "retainers", day: "Tue", date: "29", platform: null, title: "", status: "", body: "", firstReply: "" },
      { id: "cn3", pipelineSlug: "retainers", day: "Wed", date: "30", platform: null, title: "", status: "", body: "", firstReply: "" },
      { id: "cn4", pipelineSlug: "retainers", day: "Thu", date: "31", platform: null, title: "", status: "", body: "", firstReply: "" },
      { id: "cn5", pipelineSlug: "retainers", day: "Fri", date: "01", platform: null, title: "", status: "", body: "", firstReply: "" },
      { id: "cn6", pipelineSlug: "retainers", day: "Sat", date: "02", platform: null, title: "", status: "", body: "", firstReply: "" },
      { id: "cn7", pipelineSlug: "retainers", day: "Sun", date: "03", platform: null, title: "", status: "", body: "", firstReply: "" },
    ],
    standingAnswers: [],
    engagers: [],
    leases: [],
  },
  "grace-senior": {
    id: "grace-senior",
    slug: "grace-senior-care",
    projectId: "proj_grace_7d1e",
    secretKey: "agtm_sec_7d1e5b4a2c8f9q3r",
    name: "Grace Senior Care",
    domain: "graceforseniors.com",
    activeTrack: null,
    tracks: [
      { slug: "pilots", name: "Community Pilots", status: "active", goal: "Sign 50-unit assisted living communication pilots", stages: DEFAULT_STAGES, marketsCount: 1, orgsCount: 1, contactsReady: 1, draftsPending: 0, signalsCount: 1 },
      { slug: "grants", name: "AgeTech Grants", status: "active", goal: "Submit Q1 AgeTech accelerator & pilot grants", stages: ["evaluating", "drafting", "submitted", "awarded", "closed"], marketsCount: 0, orgsCount: 0, contactsReady: 0, draftsPending: 0, signalsCount: 0 },
    ],
    extraModules: { events: true, scoreboard: false, multiPipeline: true },
    funnel: {
      marketsActive: 1,
      marketsTesting: 0,
      marketsPaused: 0,
      marketsIgnored: 0,
      orgsTotal: 1,
      contactsTotal: 1,
      contactsReady: 1,
      contactsHeld: 0,
      contactsFenced: 0,
      draftsPending: 0,
      draftsApproved: 0,
      draftsSent: 0,
      repliesTotal: 1,
      needsReply: 1,
      signalsNew: 1,
      deadlinesUpcoming: 1,
      contentTotal: 1,
    },
    readinessBreakdown: { ready: 1, enriching: 0, held: 0, fenced: 0, holdCodeCounts: {} },
    enrichmentSummary: { freeRuns: 5, paidRuns: 0, totalRuns: 5, costCents: 0, budgetCapCents: 1000 },
    markets: [
      { id: "seg-gr-1", slug: "assisted-living", name: "Assisted Living Groups", pipeline: "pilots", status: "active", ignoredReason: null, icpSummary: "Regional 5–25 community operators improving family check-ins", orgsCount: 1, readyCount: 1, heldCount: 0, draftsCount: 0, demandScore: 90, aeoScore: 74 },
    ],
    claims: GRACE_CLAIMS,
    dontSay: deriveDontSay(GRACE_CLAIMS),
    approvals: [],
    approvalsBlockedCount: 0,
    deadlines: [
      { id: "dl-aarp", source: "entry", pipelineSlug: "grants", orgId: "org-aarp", title: "AARP AgeTech Spring Pilot Grant", deadlineAt: BASE_NOW + 19 * DAY_MS, stage: "drafting", eligibilityVerdict: "go", sourceUrl: null },
    ],
    workbook: [
      {
        id: "org-aarp",
        orgId: "org-aarp",
        contactId: "cnt-rick",
        primaryEntryId: "ent-aarp-pilot",
        org: "AARP AgeTech",
        domain: "aarp.org",
        website: "https://aarp.org",
        pipelines: [{ entryId: "ent-aarp-pilot", pipelineSlug: "pilots", stage: "replied", stageType: "open", priority: "P0", score: 96, segmentId: "seg-gr-1" }],
        segmentId: "seg-gr-1",
        segmentName: "Assisted Living Groups",
        segmentStatus: "active",
        contact: "Rick Robinson",
        role: "VP AgeTech Collaborative",
        email: "rrobinson@aarp.org",
        emailStatus: "verified",
        linkedinUrl: "https://linkedin.com/in/rrobinson",
        xHandle: null,
        socials: ["Email", "LinkedIn"],
        score: 96,
        stage: "replied",
        readiness: "Ready",
        holdCodes: [],
        holdCode: null,
        leaseOwner: "Shaw",
        trace: [{ step: "2_public_dns_mx", cost: "$0.00", status: "hit", note: "Eligibility GO" }],
      },
    ],
    workbookTotal: 1,
    signals: [
      { id: "sig-g1", pipelineSlug: "grants", source: "Events", kind: "event_deadline", tier: "hot", score: 96, org: "AARP AgeTech", contact: "Rick Robinson", text: "Spring 2027 pilot grant closes in 19 days", sourceUrl: null, time: "2h", status: "new", drafted: false },
    ],
    suppressions: [{ digest: "sup_medicare_1", kind: "domain", reason: "stop", hint: "medicare-legacy.org" }],
    stopFence: ["medicare-legacy.org"],
    inbox: [
      {
        id: "th-gr-1",
        threadKey: "email:abby@primetimepartners.com",
        channel: "Email",
        contact: "Abby Miller Levy",
        company: "Primetime Partners",
        domain: "primetimepartners.com",
        lease: "Maya",
        intent: "Interested",
        oooResumeOn: null,
        time: "1h",
        snippet: "Can you share home-pilot weekly voice-call retention notes?",
        messages: [
          { dir: "inbound", sender: "Abby Miller Levy", time: "Today 07:45", text: "Can you include home-pilot usage notes before Thursday?" },
        ],
        draftReply: "Attaching the home-pilot weekly voice-call retention summary now.",
      },
    ],
    calendar: [
      { id: "cg1", pipelineSlug: "pilots", day: "Mon", date: "28", platform: "Video", title: "Voice-guided family calls", status: "Scheduled", body: "No passwords, no tiny icons — one voice prompt connects family calls.", firstReply: "Pilot waitlist." },
      { id: "cg2", pipelineSlug: "pilots", day: "Tue", date: "29", platform: null, title: "", status: "", body: "", firstReply: "" },
      { id: "cg3", pipelineSlug: "pilots", day: "Wed", date: "30", platform: null, title: "", status: "", body: "", firstReply: "" },
      { id: "cg4", pipelineSlug: "pilots", day: "Thu", date: "31", platform: null, title: "", status: "", body: "", firstReply: "" },
      { id: "cg5", pipelineSlug: "pilots", day: "Fri", date: "01", platform: null, title: "", status: "", body: "", firstReply: "" },
      { id: "cg6", pipelineSlug: "pilots", day: "Sat", date: "02", platform: null, title: "", status: "", body: "", firstReply: "" },
      { id: "cg7", pipelineSlug: "pilots", day: "Sun", date: "03", platform: null, title: "", status: "", body: "", firstReply: "" },
    ],
    standingAnswers: [
      { id: "sag-1", trigger: "SA1 · positioning", reply: "Grace is a consumer family communication tablet, not a medical device." },
    ],
    engagers: [
      { id: "eg1", name: "Linda Morales", company: "SilverBridge Care", platform: "LinkedIn", quote: "420 caregiver families ask for this weekly!", fit: 95, promoted: false },
    ],
    leases: [{ id: "ls-g1", target: "contact:cnt-rick", targetKey: "contact:cnt-rick", owner: "Shaw", expiresIn: "51m" }],
  },
};

export const PROJECT_LIST: readonly ProjectData[] = Object.values(DEMO_PROJECTS);

export const DEFAULT_PROJECT: ProjectData = DEMO_PROJECTS.autogtm ?? PROJECT_LIST[0] ?? {
  id: "autogtm",
  slug: "autogtm",
  projectId: "proj_local",
  secretKey: "agtm_sec_local",
  name: "AutoGTM",
  domain: null,
  activeTrack: null,
  tracks: [],
  extraModules: { events: false, scoreboard: false, multiPipeline: false },
  funnel: {
    marketsActive: 0,
    marketsTesting: 0,
    marketsPaused: 0,
    marketsIgnored: 0,
    orgsTotal: 0,
    contactsTotal: 0,
    contactsReady: 0,
    contactsHeld: 0,
    contactsFenced: 0,
    draftsPending: 0,
    draftsApproved: 0,
    draftsSent: 0,
    repliesTotal: 0,
    needsReply: 0,
    signalsNew: 0,
    deadlinesUpcoming: 0,
    contentTotal: 0,
  },
  readinessBreakdown: { ready: 0, enriching: 0, held: 0, fenced: 0, holdCodeCounts: {} },
  enrichmentSummary: { freeRuns: 0, paidRuns: 0, totalRuns: 0, costCents: 0, budgetCapCents: 2500 },
  markets: [],
  claims: [],
  dontSay: [],
  approvals: [],
  approvalsBlockedCount: 0,
  deadlines: [],
  workbook: [],
  workbookTotal: 0,
  signals: [],
  suppressions: [],
  stopFence: [],
  inbox: [],
  calendar: [],
  standingAnswers: [],
  engagers: [],
  leases: [],
};
