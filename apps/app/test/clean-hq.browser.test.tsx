import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { createHttpConsoleClient } from "../src/console/client.ts";
import { OperatorConsole } from "../src/console/OperatorConsole.tsx";
import {
  type AccountRosterEntry,
  type ConsoleBootstrap,
  type ConsoleClient,
  type ConsoleMutationResponse,
  type DomainAuditItem,
  type GojiberrySnapshot,
  type InboxTriageItem,
  type LiveActivityItem,
  type ProductDetail,
  type SyncedFounderMeeting,
} from "../src/console/types.ts";
import { computeClientActivitySummary, computeClientTriageSummary } from "../src/console/gojiberry-client.ts";

const mounted: { container: HTMLDivElement; root: Root }[] = [];

// spec/app/index.md, "Story: Browse the workspace"
async function workspaceControl(role: "combobox" | "link", name: string) {
  const control = page.getByRole(role, { name, exact: true });
  await expect.element(control).toBeVisible();
  await expect.element(control).toHaveAttribute("data-story", 'spec/app/index.md, "Story: Browse the workspace"');
  await expect.element(control).toHaveAttribute("data-quint", "open");
  return control;
}

function captureClipboard() {
  return vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const { container, root } of mounted.splice(0)) {
    root.unmount();
    container.remove();
  }
});

function makeCleanHqFixtures() {
  const alphaAccounts: AccountRosterEntry[] = [
    {
      id: "ap-gmail",
      projectId: "alpha-phone",
      platform: "gmail",
      label: "Alpha Enterprise Gmail",
      handleOrEmail: "enterprise@alphaphone.example",
      chromeProfile: "Alpha Phone · Enterprise Mail",
      owner: "nubs",
      loginStatus: "ready",
      status: "ready",
      vaultRef: "1Password · GTM Vault / Alpha Enterprise Gmail",
      notes: "Primary enterprise inbox",
      updatedAt: 1798782982000,
    },
    {
      id: "ap-cami-ig",
      projectId: "alpha-phone",
      platform: "instagram",
      label: "Cami (AI Persona) IG",
      handleOrEmail: "@cami.alphaphone",
      chromeProfile: "Alpha Phone · Cami AI Persona",
      owner: "nubs",
      loginStatus: "needs_login",
      status: "needs_login",
      vaultRef: "1Password · GTM Vault / Cami Persona IG",
      notes: null,
      updatedAt: 1798782982000,
    },
    {
      id: "ap-telegram",
      projectId: "alpha-phone",
      platform: "telegram",
      label: "Alpha Phone Founders Telegram",
      handleOrEmail: "@alphaphone_ops",
      chromeProfile: "Alpha Phone · Telegram Execs",
      owner: "nubs",
      loginStatus: "ready",
      status: "ready",
      vaultRef: "1Password · GTM Vault / Alpha Telegram",
      notes: "Warm OSS maintainers",
      updatedAt: 1798782982000,
    },
  ];

  const alphaGojiberry: GojiberrySnapshot = {
    productId: "alpha-phone",
    hasData: true,
    armed: false,
    autoSend: false,
    sends: 0,
    signals: [
      {
        id: "alpha-w1-001",
        kind: "reddit_hn_thread",
        company: "elizaOS",
        companyDomain: "github.com",
        personName: "DevRel lead",
        personTitle: "DevRel lead",
        email: null,
        linkedin: null,
        xHandle: null,
        vertical: "open-source · IR:no",
        summary: "[IR CLEAR] [W1-001] [OPEN-SOURCE] — Run your agent on Alpha docs PR — Route: Warm intro [OWNER: introducer] — Depends on: [ENG: confirm APK]",
        keywords: ["ir-clear", "open-source"],
        employeeRange: null,
        foundedYear: null,
        activelyHiring: false,
        geography: "US",
        observedAt: 1798782382000,
        relevance: 95,
        authority: 60,
        intent: 74,
        compositeScore: 77,
        tier: "hot",
        excluded: false,
        whySurfaced: ["open-source"],
      },
      {
        id: "alpha-w1-006",
        kind: "reddit_hn_thread",
        company: "It's FOSS",
        companyDomain: "itsfoss.com",
        personName: "PR lead",
        personTitle: "PR lead",
        email: null,
        linkedin: null,
        xHandle: null,
        vertical: "open-source · IR:yes",
        summary: "[NEEDS IR REVIEW] [W1-006] Pre-launch embargo coverage",
        keywords: ["ir-review-required"],
        employeeRange: null,
        foundedYear: null,
        activelyHiring: false,
        geography: "US",
        observedAt: 1798779382000,
        relevance: 91,
        authority: 60,
        intent: 74,
        compositeScore: 76,
        tier: "hot",
        excluded: false,
        whySurfaced: ["open-source"],
      },
      {
        id: "alpha-w1-011",
        kind: "social_post",
        company: "MKBHD",
        companyDomain: "youtube.com",
        personName: "Creator program lead",
        personTitle: "Creator program lead",
        email: null,
        linkedin: null,
        xHandle: null,
        vertical: "creator · IR:no",
        summary: "[IR CLEAR] [W1-011] Android launcher review",
        keywords: ["ir-clear"],
        employeeRange: null,
        foundedYear: null,
        activelyHiring: false,
        geography: "US",
        observedAt: 1798779100000,
        relevance: 94,
        authority: 70,
        intent: 78,
        compositeScore: 81,
        tier: "hot",
        excluded: false,
        whySurfaced: ["creator"],
      },
      {
        id: "alpha-w1-012",
        kind: "social_post",
        company: "Dave2D",
        companyDomain: "youtube.com",
        personName: "Creator program lead",
        personTitle: "Creator program lead",
        email: null,
        linkedin: null,
        xHandle: null,
        vertical: "creator · IR:no",
        summary: "[IR CLEAR] [W1-012] Rugged hardware + launcher walkthrough",
        keywords: ["ir-clear"],
        employeeRange: null,
        foundedYear: null,
        activelyHiring: false,
        geography: "CA",
        observedAt: 1798779000000,
        relevance: 92,
        authority: 70,
        intent: 76,
        compositeScore: 79,
        tier: "hot",
        excluded: false,
        whySurfaced: ["creator"],
      },
      {
        id: "alpha-w1-013",
        kind: "reddit_hn_thread",
        company: "r/AI_Agents",
        companyDomain: "reddit.com",
        personName: "DevRel lead",
        personTitle: "DevRel lead",
        email: null,
        linkedin: null,
        xHandle: null,
        vertical: "community · IR:no",
        summary: "[IR CLEAR] [W1-013] Agentic Android launcher community thread",
        keywords: ["ir-clear"],
        employeeRange: null,
        foundedYear: null,
        activelyHiring: false,
        geography: "US",
        observedAt: 1798778900000,
        relevance: 90,
        authority: 60,
        intent: 75,
        compositeScore: 75,
        tier: "hot",
        excluded: false,
        whySurfaced: ["community"],
      },
      {
        id: "alpha-w1-014",
        kind: "reddit_hn_thread",
        company: "r/androiddev",
        companyDomain: "reddit.com",
        personName: "DevRel lead",
        personTitle: "DevRel lead",
        email: null,
        linkedin: null,
        xHandle: null,
        vertical: "community · IR:no",
        summary: "[IR CLEAR] [W1-014] Open-source Android launcher showcase",
        keywords: ["ir-clear"],
        employeeRange: null,
        foundedYear: null,
        activelyHiring: false,
        geography: "US",
        observedAt: 1798778800000,
        relevance: 89,
        authority: 60,
        intent: 74,
        compositeScore: 74,
        tier: "hot",
        excluded: false,
        whySurfaced: ["community"],
      },
    ],
    waves: [
      {
        companyDomain: "wrenchgroup.com",
        companyName: "Wrench Group",
        status: "paused_replied",
        waveWindowDays: 7,
        minPersonCooldownDays: 14,
        requireWarmTouch: true,
        warmDelayHours: 24,
        lastWaveSentAt: 1798086382000,
        nextWaveUnlockAt: null,
        fenceReason: "Human reply received",
        fencedAt: 1798087382000,
        slots: [
          {
            id: "w1-wrench",
            leadId: "wrench-devon",
            contactId: "wrench-devon",
            name: "Devon Brooks",
            title: "Head of Service Digital",
            email: "dbrooks@wrenchgroup.com",
            linkedin: null,
            xHandle: null,
            waveTier: 1,
            status: "replied",
            warmTouchId: null,
            warmCompletedAt: 1798000000000,
            warmSkipped: false,
            lastContactedAt: 1798086382000,
            actionId: "act-wrench",
            copyVariant: "A",
            signalScore: 90,
          },
        ],
        updatedAt: 1798087382000,
      },
      {
        companyDomain: "dpr.com",
        companyName: "DPR Construction",
        status: "fenced_stopped",
        waveWindowDays: 7,
        minPersonCooldownDays: 14,
        requireWarmTouch: true,
        warmDelayHours: 24,
        lastWaveSentAt: 1798086382000,
        nextWaveUnlockAt: null,
        fenceReason: "STOP received",
        fencedAt: 1798087382000,
        slots: [
          {
            id: "w1-dpr",
            leadId: "dpr-marcus",
            contactId: "dpr-marcus",
            name: "Marcus Sterling",
            title: "Director of Mobility",
            email: "m.sterling@dpr.com",
            linkedin: null,
            xHandle: null,
            waveTier: 1,
            status: "stopped",
            warmTouchId: null,
            warmCompletedAt: 1798000000000,
            warmSkipped: false,
            lastContactedAt: 1798086382000,
            actionId: "act-dpr",
            copyVariant: "B",
            signalScore: 92,
          },
        ],
        updatedAt: 1798087382000,
      },
    ],
    warmTouches: [],
    variantMetrics: [
      {
        variant: "A",
        sent: 10,
        genuineOpens: 7,
        genuineClicks: 4,
        replies: 3,
        stopped: 0,
        bounced: 0,
        clickRateBps: 4000,
        replyRateBps: 3000,
        clickPct: 40,
        replyPct: 30,
      },
      {
        variant: "B",
        sent: 10,
        genuineOpens: 5,
        genuineClicks: 2,
        replies: 1,
        stopped: 1,
        bounced: 0,
        clickRateBps: 2000,
        replyRateBps: 1000,
        clickPct: 20,
        replyPct: 10,
      },
    ],
    pixelTotals: {
      rawHits: 6,
      genuineOpens: 2,
      genuineClicks: 3,
      filteredInstantScanners: 1,
      filteredBotAgents: 1,
      filteredOther: 0,
      highIntentAlerts: 1,
    },
    pixelAlerts: [],
    contentQueue: [],
    wow: null,
    approvalQueue: [
      {
        id: "ap-official-launch",
        kind: "content_item",
        title: "Alpha Enterprise Pilot (Copy A) [IR CLEAR]",
        channel: "linkedin",
        target: "@alphaphone",
        preview: "Deploy the MIT-licensed Alpha Enterprise launcher APK onto your existing Android fleet.",
        body: "Target: Devon Brooks (Wrench Group) · Needs IR/Legal Review: NO (open-source)\nClaims: S1, S2\nSubject: MIT Android launcher APK for existing field fleets\n\nDeploy the MIT-licensed Alpha Enterprise launcher APK onto your existing Android fleet.",
        status: "pending",
        rawStatus: "pending_approval",
        fingerprint: "a".repeat(64),
        createdAt: 1798782982000,
        autoSend: false,
      },
      {
        id: "ap-telegram-oss-checkin",
        kind: "content_item",
        title: "elizaOS DevRel — MIT Launcher Docs PR",
        channel: "telegram",
        target: "official",
        preview: "Quick check-in on opening a docs PR for the MIT Android launcher APK.",
        body: "Target: elizaOS DevRel (@elizaos_devrel)\nSubject: Quick check-in on the Alpha MIT Android launcher docs PR\n\nHey — dropping a quick note ahead of our MIT Android launcher APK release. Want me to open a small docs PR this week?",
        status: "pending",
        rawStatus: "pending_approval",
        fingerprint: "c".repeat(64),
        createdAt: 1798782981000,
        autoSend: false,
      },
    ],
    cuaActions: [
      {
        actionId: "cua-email-otis-w2",
        projectId: "alpha-phone",
        platform: "gmail",
        actionType: "cold_email_draft",
        target: "david.chen@otis.com",
        companyDomain: "otis.com",
        waveNumber: 2,
        copyVariant: "B",
        subject: "Alpha Phone Enterprise — 60-day pilot for Otis Worldwide",
        exactCopy: "Hi David, reaching out regarding managed Android field fleets.",
        copySha256: "b".repeat(64),
        mediaPath: null,
        browserProfileId: "cua-alpha-phone-gmail",
        skillPath: ".agents/skills/cua/gmail.md",
        stopBeforeButton: "Send",
        status: "staged_ready_for_click",
        screenshotPath: "/tmp/staged.png",
        screenshotUrl: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
        replyText: null,
        notes: "Paused right before Send (0 sends).",
        reviewer: "nubs",
        issuedAt: 1798782982000,
        recordedAt: 1798782982000,
      },
    ],
    accountRoster: alphaAccounts,
  };

  const staged = alphaGojiberry.cuaActions[0];
  if (!staged) throw new Error("Missing staged action fixture");
  alphaGojiberry.cuaActions.push(
    { ...staged, actionId: "stopped", status: "stopped", target: "stopped@example.test" },
    { ...staged, actionId: "other", projectId: "the-network-vip", target: "other@example.test" },
  );
  alphaGojiberry.approvalQueue.push({
    id: "outreach-email",
    kind: "outreach_draft",
    channel: "email",
    target: "recipient@example.test",
    title: "Verify this outreach",
    body: "Target: a line of copy\nSubject: remains in the body\nKeep this entire draft.",
    preview: "Target: a line of copy",
    status: "pending",
    rawStatus: "Draft",
    fingerprint: "f".repeat(64),
    createdAt: 1798782980000,
    autoSend: false,
  });

  const networkGojiberry: GojiberrySnapshot = {
    ...alphaGojiberry,
    productId: "the-network-vip",
    signals: [],
    waves: [],
    cuaActions: [],
    approvalQueue: [],
    wow: {
      productId: "the-network-vip",
      baselineUsers: 10,
      targetUsers: 300,
      weeklyRateBps: 1000,
      currentWeek: 2,
      currentUsers: 13,
      lumaEventsPlanned: 4,
      lumaEventsCompleted: 2,
      milestones: [],
      updatedAt: 1798782982000,
    },
    accountRoster: [
      {
        id: "nw-luma-sf",
        projectId: "the-network-vip",
        platform: "luma",
        label: "Luma SF Salons",
        handleOrEmail: "lu.ma/thenetwork-sf",
        chromeProfile: "The Network · Luma SF",
        owner: "nubs",
        loginStatus: "ready",
        status: "ready",
        vaultRef: "1Password · GTM Vault / Network Luma SF",
        notes: null,
        updatedAt: 1798782982000,
      },
    ],
  };

  const makeDetail = (productId: string, name: string, gojiberry: GojiberrySnapshot): ProductDetail => ({
    productId,
    name,
    url: "https://alphacompute.ai",
    description: name,
    audience: "Operators",
    motion: "product",
    goals: [],
    markets: [],
    channels: ["email", "x"],
    exclusions: [],
    paused: false,
    armed: false,
    limits: { turns: 50, sends: 0, perTask: 0, daily: 0, monthly: 0, armed: false },
    lockdown: null,
    mode: { simulated: true, principal: "simulation", time: 0 },
    asOf: "2026-12-22T20:00:00.000Z",
    totals: {
      sent: 0,
      delivered: 0,
      replies: 0,
      positive: 0,
      stopped: 0,
      revenueCents: 0,
      committedCents: 0,
      fundedCents: 0,
      acquisitions: 0,
    },
    audiences: [],
    tasks: [],
    drafts: [],
    assets: [],
    accounts: [],
    alerts: [],
    optOuts: [],
    suppressions: [],
    channelRules: {},
    gojiberry,
  });

  const makeRow = (product: string) => ({
    product,
    motion: "product",
    paused: false,
    locked: false,
    priority: 1,
    pending: 1,
    safety: 0,
    receipts: 0,
    next: { group: "tasks", summary: "Review the next assignment", reason: "One task pending" },
    tasks: { ready: 0, total: 0 },
    pipeline: { open: 0, achieved: 0, lost: 0, incompleteHistory: 0 },
    outreach: { delivered: 0, replies: 0, measuredResponseBps: null, positive: 0, ambiguousReplies: 0 },
    finance: {
      measuredSpendCents: null,
      unmeasuredPlacements: 0,
      budgetExposureCents: 0,
      revenueCents: 0,
      committedCents: 0,
      fundedCents: 0,
    },
  });

  const bootstrap: ConsoleBootstrap = {
    enabled: true,
    dbPath: "/Users/nubs/.autogtm/gojiberry-v2-preview.sqlite",
    mediaDir: null,
    mode: { simulated: true, principal: "simulation", time: 0 },
    lockdown: null,
    portfolio: {
      asOf: "2026-12-22T20:00:00.000Z",
      simulated: true,
      selection: "all",
      counts: { products: 5, paused: 0, safety: 0, receipts: 0 },
      rows: [
        makeRow("alpha-phone"),
        makeRow("the-network-vip"),
        makeRow("meat-proxy"),
        makeRow("slop-cash"),
        makeRow("slop-tech"),
      ],
    },
    connections: {
      scope: "local-settings-only",
      providerReads: 0,
      workspaceOpened: false,
      authorizesRelease: false,
      limits: "",
      providers: [],
    },
    suppressions: [],
    defaultProductId: "alpha-phone",
  };

  const makeDomainAudit = (
    domain: string,
    projectLabel: string,
    owner: "nubs" | "shaw" | "custom",
    providerHint: string,
    grade: DomainAuditItem["grade"],
    score: number,
  ): DomainAuditItem => ({
    domain,
    projectId: projectLabel === "Alpha Phone" ? "alpha-phone" : null,
    projectLabel,
    owner,
    custom: owner === "custom",
    checkedAt: 1798782982000,
    cached: false,
    score,
    grade,
    readyForColdEmail: score >= 85,
    mx: {
      valid: true,
      nullMx: false,
      providerHint,
      records: [{ exchange: "route1.mx.cloudflare.net", priority: 10 }],
    },
    spf: {
      present: true,
      valid: true,
      duplicateRecords: false,
      qualifier: "~all",
      lookupCount: 1,
      exceedsLookupLimit: false,
      record: "v=spf1 include:_spf.mx.cloudflare.net ~all",
    },
    dmarc: {
      present: true,
      valid: true,
      host: `_dmarc.${domain}`,
      policy: score >= 95 ? "reject" : "none",
      subdomainPolicy: null,
      pct: 100,
      rua: `mailto:dmarc@${domain}`,
      record: `v=DMARC1; p=${score >= 95 ? "reject" : "none"}; pct=100; rua=mailto:dmarc@${domain}`,
    },
    dkim: {
      checkedSelectors: ["default", "google", "resend", "resend1", "cf2024-1", "s1", "s2", "k1"],
      verifiedSelectors: score >= 85 ? ["resend"] : [],
      valid: score >= 85,
      results: [],
    },
    fixes: [],
    providerBlueprints: [
      {
        id: "cloudflare-resend",
        name: "Cloudflare Email Routing + Resend",
        summary: "Inbound forwarding via Cloudflare Email Routing paired with Resend authenticated outbound.",
        inboundPath: `Cloudflare Email Routing (*.mx.cloudflare.net) -> personal inbox`,
        outboundPath: `Resend outbound (send.${domain} + resend._domainkey.${domain})`,
        secretRefs: ["CLOUDFLARE_API_TOKEN (env or 1Password)", "RESEND_API_KEY (env or 1Password)"],
        notes: ["Never store keys in git or SQLite."],
        records: [
          {
            type: "MX",
            host: domain,
            priority: 10,
            ttl: 3600,
            value: "route1.mx.cloudflare.net",
            purpose: "Cloudflare Email Routing inbound",
          },
          {
            type: "MX",
            host: `send.${domain}`,
            priority: 10,
            ttl: 3600,
            value: "feedback-smtp.us-east-1.amazonses.com",
            purpose: "Resend outbound bounce MX",
          },
          {
            type: "TXT",
            host: `resend._domainkey.${domain}`,
            ttl: 3600,
            value: "p=<PASTE_RESEND_DKIM_PUBLIC_KEY>",
            purpose: "Resend DKIM key",
          },
        ],
      },
      {
        id: "google-workspace-gmail",
        name: "Google Workspace / Personal Gmail",
        summary: "Direct Workspace DNS or Cloudflare forwarding into Personal Gmail CUA profile.",
        inboundPath: "Google Workspace MX (smtp.google.com) or Cloudflare Email Routing -> Personal Gmail",
        outboundPath: "Personal Gmail isolated Chrome profile via .agents/skills/cua/gmail.md (STOP before Send)",
        secretRefs: ["1Password · GTM Vault"],
        notes: ["Supervised staging only."],
        records: [
          {
            type: "MX",
            host: domain,
            priority: 1,
            ttl: 3600,
            value: "smtp.google.com",
            purpose: "Google Workspace inbound MX",
          },
        ],
      },
    ],
    armed: false,
    autoSend: false,
    sends: 0,
  });

  const domains: DomainAuditItem[] = [
    makeDomainAudit("alphacompute.ai", "Alpha Phone", "nubs", "Google Workspace", "A+", 96),
    makeDomainAudit("alphaphone.dev", "Alpha Phone", "nubs", "Cloudflare Email Routing", "B", 70),
    makeDomainAudit("meatproxy.help", "Meat Proxy", "nubs", "Not configured", "F", 0),
    makeDomainAudit("nubs.site", "Personal", "nubs", "Cloudflare Email Routing + Resend", "A+", 100),
  ];

  const meetings: SyncedFounderMeeting[] = [
    {
      slug: "2026-12-22-fr0sted-pmf-guerrilla-irl",
      title: "fr0sted — PMF, SF Guerrilla Stunts, IRL Clubs & 60s Bounce Feedback",
      started: "2026-12-22T19:10:08-08:00",
      duration: "47:27",
      hexId: "1797995408608-1712",
      summary: "47-minute PMF & distribution teardown with fr0sted focusing on 60-second bounce interviews and IRL clubs.",
      copyPrompt:
        "Use our Private AutoGTM meeting \"fr0sted\" as context.\n\nRead its summary and transcript:\n  ~/.autogtm/private-hq/meetings.sh show 2026-12-22-fr0sted-pmf-guerrilla-irl",
    },
    {
      slug: "2026-12-22-gojiberry-instantly-outbound",
      title: "Gojiberry -> Instantly & 1-Channel-First Cold Email Outbound",
      started: "2026-12-22T18:22:39-08:00",
      duration: "18:54",
      hexId: "1797992559757-1712",
      summary: "19-minute outbound teardown on 1-channel-first cold email and Gong copy physics.",
      copyPrompt:
        "Use our Private AutoGTM meeting \"Gojiberry -> Instantly\" as context.\n\nRead its summary and transcript:\n  ~/.autogtm/private-hq/meetings.sh show 2026-12-22-gojiberry-instantly-outbound",
    },
  ];

  return {
    bootstrap,
    details: {
      "alpha-phone": makeDetail("alpha-phone", "Alpha Phone Enterprise", alphaGojiberry),
      "the-network-vip": makeDetail("the-network-vip", "The Network VIP", networkGojiberry),
    } as Record<string, ProductDetail>,
    accounts: alphaAccounts,
    domains,
    meetings,
    makeDomainAudit,
  };
}

// spec/app/index.md, "Story: Browse the workspace"
it("renders 3-column Clean HQ across channels, messaging, People, Accounts, and Campaigns", async () => {
  const clipboard = captureClipboard();
  const fixtures = makeCleanHqFixtures();
  const state = {
    bootstrap: fixtures.bootstrap,
    details: { ...fixtures.details },
    accounts: [...fixtures.accounts],
    domains: [...fixtures.domains],
    meetings: [...fixtures.meetings],
    calls: [] as string[],
  };

  const alphaDefault = state.details["alpha-phone"];
  if (!alphaDefault) throw new Error("Missing alpha-phone fixture");

  const noopMutation = (productId: string): Promise<ConsoleMutationResponse> =>
    Promise.resolve({
      ok: true,
      action: "noop",
      productId,
      detail: state.details["alpha-phone"] ?? alphaDefault,
      portfolio: state.bootstrap.portfolio,
      lockdown: null,
    });

  const client: ConsoleClient = {
    loadBootstrap: () => Promise.resolve(state.bootstrap),
    loadProduct: (productId) => Promise.resolve(state.details[productId] ?? alphaDefault),
    loadConnections: () => Promise.resolve({ connections: state.bootstrap.connections, suppressions: [] }),
    approveDraft: (p) => noopMutation(p),
    rejectDraft: (p) => noopMutation(p),
    pauseProduct: (p) => noopMutation(p),
    resumeProduct: (p) => noopMutation(p),
    lockdownWorkspace: () => noopMutation("alpha-phone"),
    unlockWorkspace: () => noopMutation("alpha-phone"),
    approveMetaTriage: () => Promise.reject(new Error("unused")),
    dismissMetaTriage: () => Promise.reject(new Error("unused")),
    generateMetaHandoffLink: () => Promise.reject(new Error("unused")),
    approveGojiberryItem: (productId, kind, itemId, fingerprint, reviewer) => {
      state.calls.push(`approve:${productId}:${kind}:${itemId}:${fingerprint}:${reviewer}`);
      const current = state.details["alpha-phone"] ?? alphaDefault;
      const currentGoji = current.gojiberry;
      if (!currentGoji) throw new Error("Missing gojiberry fixture");
      const updated: ProductDetail = {
        ...current,
        gojiberry: {
          ...currentGoji,
          approvalQueue: currentGoji.approvalQueue.map((item) =>
            item.id === itemId ? { ...item, status: "approved" } : item,
          ),
        },
      };
      state.details["alpha-phone"] = updated;
      return Promise.resolve({
        ok: true,
        action: "gojiberry-approve",
        productId,
        detail: updated,
        portfolio: state.bootstrap.portfolio,
        lockdown: null,
      });
    },
    skipGojiberryItem: (p) => noopMutation(p),
    upsertAccount: (input) => {
      state.calls.push(`account:${input.projectId}:${input.platform}:${input.handleOrEmail}`);
      const saved: AccountRosterEntry = {
        id: input.id ?? "acc-new-1",
        projectId: input.projectId,
        platform: input.platform,
        label: input.label,
        handleOrEmail: input.handleOrEmail,
        chromeProfile: input.chromeProfile,
        owner: input.owner,
        loginStatus: input.loginStatus,
        status: input.loginStatus,
        vaultRef: input.vaultRef,
        notes: input.notes ?? null,
        updatedAt: 1798782999000,
      };
      state.accounts = [...state.accounts.filter((a) => a.id !== saved.id), saved];
      return Promise.resolve({
        ok: true,
        armed: false,
        autoSend: false,
        liveSends: 0,
        zeroPasswordsVerified: true,
        projectId: input.projectId,
        entry: saved,
        accounts: state.accounts,
      });
    },
    loadDomains: (opts) => {
      state.calls.push(`domains-load:${opts?.refresh ? "refresh" : "initial"}`);
      return Promise.resolve({
        ok: true,
        armed: false,
        autoSend: false,
        liveSends: 0,
        checkedAt: 1798782982000,
        domains: state.domains,
      });
    },
    checkDomain: (rawDomain) => {
      const clean = rawDomain.trim().toLowerCase();
      state.calls.push(`domain-check:${clean}`);
      const checked = fixtures.makeDomainAudit(clean, "Custom", "custom", "Cloudflare Email Routing + Resend", "A", 90);
      state.domains = [...state.domains.filter((d) => d.domain !== clean), checked];
      return Promise.resolve({
        ok: true,
        armed: false,
        autoSend: false,
        liveSends: 0,
        domain: checked,
        domains: state.domains,
      });
    },
    loadMeetings: () =>
      Promise.resolve({
        ok: true,
        armed: false,
        autoSend: false,
        liveSends: 0,
        meetings: state.meetings,
      }),
    exportSharedState: () =>
      Promise.resolve({ schemaVersion: "autogtm-shared-state/v2", armed: false, zeroSecretsVerified: true }),
    importSharedState: () =>
      Promise.resolve({
        ok: true,
        armed: false,
        autoSend: false,
        liveSends: 0,
        projectsTotal: 5,
        projectsCreated: 0,
        signalsImported: 12,
        portfolio: state.bootstrap.portfolio,
      }),
  };

  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  mounted.push({ container, root });
  root.render(
    <OperatorConsole
      initialBootstrap={state.bootstrap}
      initialProduct={alphaDefault}
      defaultView="hq"
      client={client}
    />,
  );

  await expect.element(page.getByText("Local sandbox")).toBeVisible();
  expect(document.body.textContent).not.toContain("DISARMED · 0 LIVE SENDS");
  expect(document.body.textContent).not.toContain("a".repeat(64));
  expect(document.body.textContent).not.toContain("copySha256");
  expect(document.body.textContent).not.toContain("Claims: S1");

  await page.getByRole("button", { name: "Switch project" }).click();
  await expect.element(page.getByRole("option", { name: "Alpha Phone" })).toBeVisible();
  await expect.element(page.getByRole("option", { name: "The Network" })).toBeVisible();
  await expect.element(page.getByRole("option", { name: "Meat Proxy" })).toBeVisible();
  await expect.element(page.getByRole("option", { name: "Slop.cash" })).toBeVisible();
  await expect.element(page.getByRole("option", { name: "Slop.tech" })).toBeVisible();
  await page.getByRole("button", { name: "Switch project" }).click();

  await expect.element(page.getByRole("button", { name: /^Email\b/u })).toBeVisible();
  await expect.element(page.getByRole("button", { name: /^X \/ Twitter\b/u })).toBeVisible();
  await expect.element(page.getByRole("button", { name: /^LinkedIn\b/u })).toBeVisible();
  await expect.element(page.getByRole("button", { name: /^Telegram & iMessage\b/u })).toBeVisible();
  await expect.element(page.getByRole("button", { name: /^Instagram & TikTok\b/u })).toBeVisible();
  await expect.element(page.getByRole("button", { name: /^Reddit\b/u })).toBeVisible();
  await expect.element(page.getByRole("button", { name: /^Luma & Events\b/u })).toBeVisible();

  const dashboard = await workspaceControl("link", "Project dashboard");
  await expect.element(dashboard).toHaveAttribute("href", "?library=alpha-phone");
  const folder = await workspaceControl("combobox", "Inbox folder");
  await expect.element(folder).toHaveValue("review");
  await folder.selectOptions("staged");
  await expect.element(folder).toHaveDisplayValue("Staged (1)");
  await expect.element(page.getByText("Staged in Chrome — paused before Send")).toBeVisible();
  await expect.element(page.getByText("j/k move", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Expand screenshot" }).click();
  await expect.element(page.getByRole("button", { name: "Close" })).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: /^Email\b/u }).click();
  await page.getByRole("button", { name: /Verify this outreach/u }).click();
  const reading = page.getByRole("region", { name: "Message detail" });
  await expect.element(reading.getByText("recipient@example.test")).toBeVisible();
  await expect.element(reading.getByText(/Subject: remains in the body/u)).toBeVisible();
  await userEvent.keyboard("{Control>}a{/Control}");
  await expect.element(page.getByRole("button", { name: "Approve", exact: true })).toBeEnabled();
  expect(state.calls).toEqual([]);

  await page.getByRole("button", { name: /^Telegram & iMessage\b/u }).click();
  await expect.element(page.getByText("j/k move · a approve · s skip", { exact: true })).toBeVisible();
  await expect.element(page.getByText(/@alphaphone_ops · Chrome: Alpha Phone · Telegram Execs · Nubs/u)).toBeVisible();
  await expect.element(page.getByRole("heading", { name: "Quick check-in on the Alpha MIT Android launcher docs PR" })).toBeVisible();

  await page.getByRole("button", { name: /^LinkedIn\b/u }).click();
  expect(document.body.textContent).not.toContain("Needs IR/Legal Review:");
  expect(document.body.textContent).not.toContain("Claims: S1");
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect.element(page.getByText(/Approved Alpha Enterprise Pilot/u)).toBeVisible();

  await page.getByRole("button", { name: /^People\b/u }).click();
  await expect.element(page.getByText("Wrench Group")).toBeVisible();
  await page.getByRole("tab", { name: /IR Clear/u }).click();
  await expect.element(page.getByText("elizaOS")).toBeVisible();
  await expect.element(page.getByText("MKBHD")).toBeVisible();
  await expect.element(page.getByText("Dave2D")).toBeVisible();
  await expect.element(page.getByText("r/AI_Agents")).toBeVisible();
  await expect.element(page.getByText("r/androiddev")).toBeVisible();
  await page.getByText("elizaOS").click();
  await expect.element(page.getByRole("complementary", { name: "Person detail" })).toBeVisible();
  expect(document.body.textContent).not.toContain("[OWNER:");
  expect(document.body.textContent).not.toContain("[ENG:");
  expect(document.body.textContent).not.toContain("— Route:");
  await page.getByRole("button", { name: "Close person details" }).click();
  await page.getByRole("tab", { name: /Fenced/u }).click();
  await expect.element(page.getByText("DPR Construction")).toBeVisible();

  await page.getByRole("button", { name: /^Accounts\b/u }).click();
  await expect.element(page.getByText("enterprise@alphaphone.example")).toBeVisible();
  await expect.element(page.getByText("@alphaphone_ops")).toBeVisible();
  await expect.element(page.getByRole("heading", { name: "Domains & Email DNS" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "nubs.site" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "alphacompute.ai" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "meatproxy.help" })).toBeVisible();
  expect(state.calls).toContain("domains-load:initial");
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  expect(state.calls).toContain("domains-load:refresh");
  await page.getByRole("button", { name: "nubs.site" }).click();
  await expect.element(page.getByRole("complementary", { name: "Domain DNS setup" })).toBeVisible();
  await expect.element(page.getByText("send.nubs.site", { exact: true })).toBeVisible();
  await expect.element(page.getByText("resend._domainkey.nubs.site", { exact: true })).toBeVisible();
  clipboard.mockRejectedValueOnce(new DOMException("Permission denied", "NotAllowedError"));
  await page.getByRole("button", { name: "Copy All DNS" }).click();
  await page.getByRole("button", { name: "Copy failed" }).click();
  await expect.element(page.getByRole("button", { name: "Copied" }).first()).toBeVisible();
  expect(clipboard.mock.lastCall?.[0]).toContain("send.nubs.site.");
  await page.getByRole("tab", { name: "Google Workspace / Gmail" }).click();
  await expect.element(page.getByText("smtp.google.com", { exact: true })).toBeVisible();
  await expect.element(page.getByText(/skills\/cua\/gmail\.md/u)).toBeVisible();
  await page.getByRole("button", { name: "Close domain DNS setup" }).click();

  await page.getByLabelText("Check another domain").fill("my-startup.dev");
  await page.getByRole("button", { name: "Check", exact: true }).click();
  await expect.element(page.getByRole("button", { name: "my-startup.dev" })).toBeVisible();
  await expect.element(page.getByRole("complementary", { name: "Domain DNS setup" })).toBeVisible();
  expect(state.calls).toContain("domain-check:my-startup.dev");
  await page.getByRole("button", { name: "Close domain DNS setup" }).click();

  await page.getByRole("button", { name: "+ Add Account" }).click();
  await page.getByLabelText("Account Label").fill("Alpha YouTube");
  await page.getByLabelText("Handle or Email").fill("@alphaphone_yt");
  await page.getByLabelText("Chrome Profile").fill("Alpha Phone · YouTube Studio");
  await page.getByLabelText("1Password Reference").fill("1Password · GTM Vault / Alpha YouTube");
  await page.getByRole("button", { name: "Save Account" }).click();
  await expect.element(page.getByText("@alphaphone_yt")).toBeVisible();
  expect(state.calls.some((c) => c.includes("@alphaphone_yt"))).toBe(true);

  await page.getByRole("button", { name: "Switch project" }).click();
  await page.getByRole("option", { name: "Meat Proxy" }).click();
  await expect.element(page.getByRole("alert")).toBeVisible();
  await expect.element(dashboard).toHaveAttribute("href", "?library=alpha-phone");
  await expect.element(page.getByText("@alphaphone_yt")).toBeVisible();
  await page.getByRole("button", { name: "Switch project" }).click();
  await page.getByRole("option", { name: "The Network" }).click();
  await expect.element(page.getByText("lu.ma/thenetwork-sf")).toBeVisible();
  await expect.element(dashboard).toHaveAttribute("href", "?library=the-network-vip");
  await expect.element(page.getByText("@alphaphone_yt")).not.toBeInTheDocument();
  await page.getByRole("button", { name: /^Campaigns\b/u }).click();
  await expect.element(page.getByText(/Autonomous Dinner Party \(SF \/ NYC AI Bouncer FOMO Stunt\)/u)).toBeVisible();
  await expect.element(page.getByText("Corgi Cafe", { exact: true })).toBeVisible();
  await expect.element(page.getByText("Mr. Mahjong's", { exact: true })).toBeVisible();
  await expect.element(page.getByText("Cold Drinks Bar", { exact: true })).toBeVisible();
  await expect.element(page.getByText("Agent Builders Breakfast", { exact: true })).toBeVisible();
  await expect.element(page.getByText("Dense IRL Clubs Cross-Pollination + 60-Second Bounce Loop")).toBeVisible();

  await page.getByRole("button", { name: /^Agent & Sync\b/u }).click();
  await expect.element(page.getByRole("heading", { name: "Synced Founder Calls" })).toBeVisible();
  await expect.element(page.getByText(/fr0sted — PMF, SF Guerrilla Stunts/u)).toBeVisible();
  await expect.element(page.getByText(/Gojiberry -> Instantly/u)).toBeVisible();
  await page.getByRole("button", { name: "Copy", exact: true }).first().click();
  expect(clipboard.mock.lastCall?.[0]).toBe(`pnpm -s gtm --db '${state.bootstrap.dbPath}' mcp`);
  await page.getByRole("button", { name: "Copy for Agent" }).first().click();
  expect(clipboard.mock.lastCall?.[0]).toBe(state.meetings[0]?.copyPrompt);
  await expect.element(page.getByRole("button", { name: "Copied" }).first()).toBeVisible();
  await expect.element(page.getByText("Skydive", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Export JSON for Shaw" }).click();
  await expect.element(page.getByText(/Exported shared state JSON for Shaw/u)).toBeVisible();
  await page.getByLabelText("Shared state JSON payload").fill(JSON.stringify(await client.exportSharedState?.()));
  await page.getByRole("button", { name: "Import JSON" }).click();
  await expect.element(page.getByText("The snapshot matches this ledger. No projects changed.")).toBeVisible();

  await page.getByRole("button", { name: "Audit", exact: true }).click();
  await expect.element(page.getByText("SIMULATION — 0 LIVE SENDS")).toBeVisible();
  // spec/engine/index.md, "Story: Coordinate parallel agents"
  const portfolio = page.getByRole("region", { name: "Portfolio switcher" });
  const story = 'spec/engine/index.md, "Story: Coordinate parallel agents"';
  await expect.element(portfolio).toHaveAttribute("data-story", story);
  await expect.element(portfolio).toHaveAttribute("data-quint", "portfolioPriority");
  const project = portfolio.getByRole("button", { name: /alpha-phone/u });
  const tasks = project.getByText("0/0 tasks");
  const next = project.getByText(/Review the next assignment/u);
  await expect.element(tasks).toHaveAttribute("data-story", story);
  await expect.element(tasks).toHaveAttribute("data-quint", "assignable");
  await expect.element(next).toHaveAttribute("data-story", story);
  await expect.element(next).toHaveAttribute("data-quint", "agendaPriority");
  await expect.element(page.getByRole("button", { name: "Prospecting" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: /^GTM Pipeline/u })).toBeVisible();
  await page.getByRole("button", { name: "Clean HQ" }).click();
  await expect.element(page.getByRole("button", { name: "Switch project" })).toBeVisible();
});

// spec/app/index.md, "Story: Browse the workspace"
it("falls back to the classic operator console on a mismatched or empty ledger while unlocking Clean HQ on a consistent live ledger", async () => {
  const { bootstrap, details } = makeCleanHqFixtures();
  const alpha = details["alpha-phone"];
  if (!alpha?.gojiberry) throw new Error("Missing product snapshot");
  const client = createHttpConsoleClient();
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  mounted.push({ container, root });
  const live = { ...bootstrap.mode, simulated: false, principal: "live" };
  const blockedCases = [
    { key: "mode-mismatch", ledger: { ...bootstrap, mode: live }, detail: alpha },
    { key: "mismatch", ledger: bootstrap, detail: { ...alpha, gojiberry: { ...alpha.gojiberry, productId: "other" } } },
    { key: "empty", ledger: { ...bootstrap, defaultProductId: null }, detail: null },
  ];
  for (const { key, ledger, detail } of blockedCases) {
    root.render(<OperatorConsole key={key} initialBootstrap={ledger} initialProduct={detail} defaultView="hq" client={client} />);
    await expect.element(page.getByRole("button", { name: "Global Lockdown" })).toBeVisible();
    if (detail) await expect.element(page.getByRole("button", { name: "Prospecting" })).toBeVisible();
    else await expect.element(page.getByRole("button", { name: "Pause Product" })).toBeDisabled();
    await expect.element(page.getByRole("button", { name: "Switch project" })).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Clean HQ" })).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: /^GTM Pipeline/u })).not.toBeInTheDocument();
  }

  root.render(
    <OperatorConsole
      key="live-ok"
      initialBootstrap={{ ...bootstrap, mode: live }}
      initialProduct={{ ...alpha, name: "Field Notes", mode: live }}
      client={client}
    />,
  );
  await expect.element(page.getByText("Live workspace")).toBeVisible();
  await expect.element(await workspaceControl("combobox", "Inbox folder")).toHaveDisplayValue(/^Live Feed\b/u);
  await expect.element(page.getByRole("button", { name: "Switch project" }).getByText("Field Notes", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /^Campaigns\b/u }).click();
  await expect.element(page.getByText("No campaigns configured for this project.")).toBeVisible();
  await expect.element(page.getByRole("region", { name: "Campaign list" }).getByRole("button")).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Audit", exact: true }).click();
  await expect.element(page.getByRole("button", { name: "Global Lockdown" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Clean HQ" })).toBeVisible();
  const pipeline = page.getByRole("button", { name: /^GTM Pipeline/u });
  await expect.element(pipeline).toHaveAttribute("data-story", 'spec/app/index.md, "Story: Browse the workspace"');
  await expect.element(pipeline).toHaveAttribute("data-quint", "open");
  await pipeline.click();
  await expect.element(page.getByText("Pending Approvals", { exact: true })).toBeVisible();
  await expect.element(page.getByText(/Pending Approvals \(Simulation\)/u)).not.toBeInTheDocument();
  // spec/engine/index.md, "A site's prepared replies belong to that site's own product"
  const meta = page.getByRole("button", { name: /^Meta & CUA/u });
  await expect.element(meta).toHaveAttribute("data-story", 'spec/app/index.md, "Story: Browse the workspace"');
  await expect.element(meta).toHaveAttribute("data-quint", "open");
  await meta.click();
  await expect.element(page.getByRole("region", { name: "Meta and CUA summary" })).toBeVisible();
  await expect.element(page.getByLabelText("Handoff door")).not.toBeInTheDocument();
  await expect.element(page.getByText(/meta-network/u)).not.toBeInTheDocument();
});

// spec/app/index.md, "Story: Browse the workspace"
it("renders Post Desk (Viral Cuts) inside Campaigns with MP4 preview, muted copy preview toggle, Main Post + First Reply copy, and SHA-256 Approve/Skip", async () => {
  const clipboard = captureClipboard();
  const fixtures = makeCleanHqFixtures();
  const cutFingerprintA = "d".repeat(64);
  const cutFingerprintB = "e".repeat(64);
  const calls: string[] = [];

  const alphaBase = fixtures.details["alpha-phone"];
  if (!alphaBase || !alphaBase.gojiberry) throw new Error("Missing alpha-phone fixture");

  let alphaDetail: ProductDetail = {
    ...alphaBase,
    assets: [
      {
        id: "alpha-pin-brick-16x9",
        productId: "alpha-phone",
        digest: "f".repeat(64),
        format: "video/mp4",
        description: "Your $700 AI Pin Just Got Bricked",
        created: 1798782982000,
        stage: "VideoQa",
        safetyLintPass: true,
        qaApproved: true,
        qaApprovedAt: 1798782982000,
        showsPerson: false,
        release: null,
        lintEvidence: "Passed claims.md check",
        qaEvidence: "Frame-by-frame QA passed",
        evidence: null,
        updated: 1798782982000,
        streamAvailable: true,
        fileBytes: 4_200_000,
        streamUrl: "/api/console/products/alpha-phone/assets/alpha-pin-brick-16x9/stream",
        gates: [],
        linkedDraftIds: ["cut-alpha-pin"],
        studio: "launch-videos",
        aspect: "16:9",
        firstReplyText:
          "mit licensed signed apk for stock android 10+ (github releases, no play store needed)\n\nsource + apk: github.com/AlphaPhone/alpha",
        soundOffCaptionedPath: "/tmp/alpha-pin-captioned.mp4",
        srtPath: "/tmp/alpha-pin.srt",
        posterPath: "/tmp/alpha-pin-poster.png",
      },
    ],
    gojiberry: {
      ...alphaBase.gojiberry,
      contentQueue: [
        {
          id: "cut-alpha-pin",
          persona: "astro-video",
          channel: "x",
          title: "Your $700 AI Pin Just Got Bricked [IR CLEAR]",
          body: "people really spent $700 on an ai lapel pin that turned into a paperweight\n\nwe made a free open source android launcher for the phone you already have\n\nalphaphone.dev",
          aiDisclosed: true,
          complianceChecked: true,
          status: "pending_approval",
          contentFingerprint: cutFingerprintA,
          reviewer: null,
          reviewedAt: null,
          createdAt: 1798782982000,
        },
        {
          id: "cut-alpha-reddit-proof",
          persona: "astro-video",
          channel: "reddit",
          title: "Offline Gemma 4 E2B Chat Proof Clip",
          body: "Raw airplane-mode Android 10+ capture showing offline chat and approval cards.\n\nFirst reply:\nHonest note: local actions are tracked in issue #3134; chat runs offline on Gemma 4 E2B.",
          aiDisclosed: false,
          complianceChecked: true,
          status: "pending_approval",
          contentFingerprint: cutFingerprintB,
          reviewer: null,
          reviewedAt: null,
          createdAt: 1798782981000,
        },
      ],
      approvalQueue: [
        ...alphaBase.gojiberry.approvalQueue,
        {
          id: "cut-alpha-pin",
          kind: "content_item",
          title: "Your $700 AI Pin Just Got Bricked [IR CLEAR]",
          channel: "x",
          target: "astro-video",
          preview: "people really spent $700 on an ai lapel pin that turned into a paperweight",
          body: "people really spent $700 on an ai lapel pin that turned into a paperweight\n\nwe made a free open source android launcher for the phone you already have\n\nalphaphone.dev",
          status: "pending",
          rawStatus: "pending_approval",
          fingerprint: cutFingerprintA,
          createdAt: 1798782982000,
          autoSend: false,
        },
        {
          id: "cut-alpha-reddit-proof",
          kind: "content_item",
          title: "Offline Gemma 4 E2B Chat Proof Clip",
          channel: "reddit",
          target: "astro-video",
          preview: "Raw airplane-mode Android 10+ capture showing offline chat and approval cards.",
          body: "Raw airplane-mode Android 10+ capture showing offline chat and approval cards.\n\nFirst reply:\nHonest note: local actions are tracked in issue #3134; chat runs offline on Gemma 4 E2B.",
          status: "pending",
          rawStatus: "pending_approval",
          fingerprint: cutFingerprintB,
          createdAt: 1798782981000,
          autoSend: false,
        },
      ],
    },
  };

  const noopMutation = (productId: string): Promise<ConsoleMutationResponse> =>
    Promise.resolve({
      ok: true,
      action: "noop",
      productId,
      detail: alphaDetail,
      portfolio: fixtures.bootstrap.portfolio,
      lockdown: null,
    });

  const client: ConsoleClient = {
    loadBootstrap: () => Promise.resolve(fixtures.bootstrap),
    loadProduct: () => Promise.resolve(alphaDetail),
    loadConnections: () => Promise.resolve({ connections: fixtures.bootstrap.connections, suppressions: [] }),
    approveDraft: (p) => noopMutation(p),
    rejectDraft: (p) => noopMutation(p),
    pauseProduct: (p) => noopMutation(p),
    resumeProduct: (p) => noopMutation(p),
    lockdownWorkspace: () => noopMutation("alpha-phone"),
    unlockWorkspace: () => noopMutation("alpha-phone"),
    approveMetaTriage: () => Promise.reject(new Error("unused")),
    dismissMetaTriage: () => Promise.reject(new Error("unused")),
    generateMetaHandoffLink: () => Promise.reject(new Error("unused")),
    approveGojiberryItem: (productId, kind, itemId, fingerprint, reviewer) => {
      calls.push(`approve:${productId}:${kind}:${itemId}:${fingerprint}:${reviewer}`);
      if (!alphaDetail.gojiberry) throw new Error("Missing gojiberry");
      alphaDetail = {
        ...alphaDetail,
        gojiberry: {
          ...alphaDetail.gojiberry,
          approvalQueue: alphaDetail.gojiberry.approvalQueue.map((item) =>
            item.id === itemId ? { ...item, status: "approved" } : item,
          ),
          contentQueue: alphaDetail.gojiberry.contentQueue.map((item) =>
            item.id === itemId ? { ...item, status: "approved" } : item,
          ),
        },
      };
      return Promise.resolve({
        ok: true,
        action: "gojiberry-approve",
        productId,
        detail: alphaDetail,
        portfolio: fixtures.bootstrap.portfolio,
        lockdown: null,
      });
    },
    skipGojiberryItem: (productId, kind, itemId, fingerprint, reviewer) => {
      calls.push(`skip:${productId}:${kind}:${itemId}:${fingerprint}:${reviewer}`);
      if (!alphaDetail.gojiberry) throw new Error("Missing gojiberry");
      alphaDetail = {
        ...alphaDetail,
        gojiberry: {
          ...alphaDetail.gojiberry,
          approvalQueue: alphaDetail.gojiberry.approvalQueue.map((item) =>
            item.id === itemId ? { ...item, status: "skipped" } : item,
          ),
          contentQueue: alphaDetail.gojiberry.contentQueue.map((item) =>
            item.id === itemId ? { ...item, status: "skipped" } : item,
          ),
        },
      };
      return Promise.resolve({
        ok: true,
        action: "gojiberry-skip",
        productId,
        detail: alphaDetail,
        portfolio: fixtures.bootstrap.portfolio,
        lockdown: null,
      });
    },
  };

  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  mounted.push({ container, root });
  root.render(
    <OperatorConsole
      initialBootstrap={fixtures.bootstrap}
      initialProduct={alphaDetail}
      defaultView="hq"
      client={client}
    />,
  );

  await page.getByRole("button", { name: /^Campaigns\b/u }).click();
  await expect.element(page.getByRole("heading", { name: "Post Desk (Viral Cuts)" })).toBeVisible();
  await expect.element(page.getByText("Remotion (launch-videos)", { exact: false })).toBeVisible();
  await expect.element(page.getByText("16:9", { exact: false }).first()).toBeVisible();

  const videoEl = container.querySelector("video");
  expect(videoEl).not.toBeNull();
  expect(videoEl?.getAttribute("src")).toBe("/api/console/products/alpha-phone/assets/alpha-pin-brick-16x9/stream");
  expect(videoEl?.muted).toBe(false);

  const captionsToggle = page.getByRole("button", { name: /Muted copy preview:/u });
  await captionsToggle.click();
  await expect.element(page.getByRole("button", { name: "Muted copy preview: On" })).toBeVisible();
  expect(container.querySelector("video")?.muted).toBe(true);
  await expect.element(page.getByText("alpha-pin.srt", { exact: false })).toBeVisible();

  await expect.element(page.getByText(/people really spent \$700 on an ai lapel pin/u).first()).toBeVisible();
  await expect.element(page.getByText(/mit licensed signed apk for stock android 10\+/u)).toBeVisible();

  await page.getByRole("button", { name: "Copy Main Post" }).click();
  await expect.element(page.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(clipboard.mock.lastCall?.[0]).toContain("people really spent $700 on an ai lapel pin");
  await page.getByRole("button", { name: "Copy First Reply" }).click();
  await expect.element(page.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(clipboard.mock.lastCall?.[0]).toMatch(/mit licensed signed apk for stock android 10\+/iu);

  expect(document.body.textContent).not.toContain("DISARMED · 0 LIVE SENDS");
  expect(document.body.textContent).not.toContain("copySha256");
  expect(document.body.textContent).not.toContain(cutFingerprintA);
  expect(document.body.textContent).not.toContain("[IR CLEAR]");

  await page.getByRole("button", { name: "Approve Cut" }).click();
  expect(calls.some((entry) => entry.includes(`approve:alpha-phone:content_item:cut-alpha-pin:${cutFingerprintA}`))).toBe(true);

  await page.getByRole("tab", { name: /Offline Gemma 4 E2B Chat Proof Clip/u }).click();
  await expect.element(page.getByText(/local actions are tracked in issue #3134/u)).toBeVisible();
  await page.getByRole("button", { name: "Skip Cut" }).click();
  expect(calls.some((entry) => entry.includes(`skip:alpha-phone:content_item:cut-alpha-reddit-proof:${cutFingerprintB}`))).toBe(true);
});

// spec/app/index.md, "Story: Browse the workspace"
it("renders Replies & Triage in Clean HQ with live rail count, keyboard triage (j/k/e/w), Copy Reply, and STOP fence hints", async () => {
  const clipboard = captureClipboard();
  const fixtures = makeCleanHqFixtures();
  const alphaBase = fixtures.details["alpha-phone"];
  if (!alphaBase?.gojiberry) throw new Error("Missing alpha-phone fixture");

  let triageItems: InboxTriageItem[] = [
    {
      id: "trg-email-devon",
      projectId: "alpha-phone",
      platform: "email",
      threadKey: "gmail:wrench-pilot-1",
      senderName: "Devon Brooks",
      senderHandle: "dbrooks@wrenchgroup.com",
      subject: "Re: Alpha Phone on-device agent pilot",
      snippet: "Can we test 5 rugged Android units next Tuesday?",
      status: "needs_reply",
      priority: "urgent",
      lastMessageAt: 1798782982000,
      suggestedReply: "Hi Devon — Tuesday at 10am PT works great for a live on-device agent demo.",
      notes: "Warm Wave-1 buyer",
      stopFenceHint: null,
      updatedAt: 1798782982000,
    },
    {
      id: "trg-discord-samir",
      projectId: "alpha-phone",
      platform: "discord",
      threadKey: "discord:launcher-apk-2",
      senderName: "Samir Rao",
      senderHandle: "@samir_android",
      subject: "Signed APK sideload feedback",
      snippet: "Tested on Android 12 and offline chat worked immediately.",
      status: "needs_reply",
      priority: "high",
      lastMessageAt: 1798782600000,
      suggestedReply: "Thanks Samir — glad offline chat worked cleanly on Android 12.",
      notes: null,
      stopFenceHint: null,
      updatedAt: 1798782600000,
    },
    {
      id: "trg-github-kira",
      projectId: "alpha-phone",
      platform: "github",
      threadKey: "gh:AlphaPhone/alpha#pr-12",
      senderName: "Kira Patel",
      senderHandle: "@kirapatel",
      subject: "PR review: docs update",
      snippet: "Left two comments on offline model storage.",
      status: "hot_update",
      priority: "high",
      lastMessageAt: 1798781000000,
      suggestedReply: "Updating the README section now.",
      notes: null,
      stopFenceHint: null,
      updatedAt: 1798781000000,
    },
  ];

  const alphaDetail: ProductDetail = {
    ...alphaBase,
    gojiberry: {
      ...alphaBase.gojiberry,
      triageItems,
    },
  };

  const noopMutation = (productId: string): Promise<ConsoleMutationResponse> =>
    Promise.resolve({
      ok: true,
      action: "noop",
      productId,
      detail: alphaDetail,
      portfolio: fixtures.bootstrap.portfolio,
      lockdown: null,
    });

  const calls: string[] = [];
  const client: ConsoleClient = {
    loadBootstrap: () => Promise.resolve(fixtures.bootstrap),
    loadProduct: () => Promise.resolve(alphaDetail),
    loadConnections: () => Promise.resolve({ connections: fixtures.bootstrap.connections, suppressions: [] }),
    approveDraft: (p) => noopMutation(p),
    rejectDraft: (p) => noopMutation(p),
    pauseProduct: (p) => noopMutation(p),
    resumeProduct: (p) => noopMutation(p),
    lockdownWorkspace: () => noopMutation("alpha-phone"),
    unlockWorkspace: () => noopMutation("alpha-phone"),
    approveMetaTriage: () => Promise.reject(new Error("unused")),
    dismissMetaTriage: () => Promise.reject(new Error("unused")),
    generateMetaHandoffLink: () => Promise.reject(new Error("unused")),
    loadTriage: () =>
      Promise.resolve({
        ok: true,
        armed: false,
        autoSend: false,
        liveSends: 0,
        sends: 0,
        zeroSecretsVerified: true,
        projectId: "alpha-phone",
        summary: computeClientTriageSummary(triageItems),
        items: triageItems,
      }),
    mutateTriage: (input) => {
      if (input.op === "update") {
        calls.push(`triage-update:${input.id}:${input.status ?? "draft"}`);
        triageItems = triageItems.map((item) => {
          if (item.id !== input.id) return item;
          const nextStatus = input.status ?? item.status;
          const stopFenceHint =
            nextStatus === "closed_stop" && item.senderHandle.includes("@") && !item.senderHandle.startsWith("@")
              ? {
                  kind: "email" as const,
                  target: item.senderHandle,
                  domain: item.senderHandle.split("@")[1] ?? "",
                  action: "suppress_and_fence" as const,
                  note: `Sender ${item.senderHandle} marked closed_stop; record STOP in gtm_waves.`,
                }
              : null;
          return {
            ...item,
            status: nextStatus,
            suggestedReply: input.suggestedReply !== undefined ? input.suggestedReply : item.suggestedReply,
            stopFenceHint,
            updatedAt: item.updatedAt + 1000,
          };
        });
        const updated = triageItems.find((item) => item.id === input.id) ?? null;
        return Promise.resolve({
          ok: true,
          op: "update",
          armed: false,
          autoSend: false,
          liveSends: 0,
          sends: 0,
          zeroSecretsVerified: true,
          projectId: "alpha-phone",
          item: updated,
          stopFenceHint: updated?.stopFenceHint ?? null,
          summary: computeClientTriageSummary(triageItems),
          items: triageItems,
        });
      }
      return Promise.resolve({
        ok: true,
        op: "seed-demo",
        armed: false,
        autoSend: false,
        liveSends: 0,
        sends: 0,
        zeroSecretsVerified: true,
        projectId: "alpha-phone",
        summary: computeClientTriageSummary(triageItems),
        items: triageItems,
      });
    },
  };

  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  mounted.push({ container, root });
  const original = window.location.href;
  const width = window.innerWidth;
  const height = window.innerHeight;
  try {
    await page.viewport(390, 844);
    for (const [project, view, expected] of [
      ["alpha-phone", "people", "people"],
      ["the-network-vip", "people", "all"],
      ["alpha-phone", "campaigns", "campaigns"],
      ["alpha-phone", "unknown", "all"],
      ["alpha-phone", "triage", "triage"],
    ] as const) {
      const url = new URL(original);
      url.searchParams.set("hq", project);
      url.searchParams.set("view", view);
      window.history.replaceState(window.history.state, "", url);
      root.render(
        <OperatorConsole key={url.href} initialBootstrap={fixtures.bootstrap} initialProduct={alphaDetail}
          defaultView="hq" client={client} />,
      );
      const viewPicker = await workspaceControl("combobox", "HQ view");
      await expect.element(viewPicker).toHaveValue(expected);
      if (expected === "people") await expect.element(page.getByRole("region", { name: "People directory" })).toBeVisible();
      if (expected === "campaigns") await expect.element(page.getByRole("region", { name: "Campaign list" })).toBeVisible();
      if (expected === "all") await expect.element(page.getByRole("region", { name: "All messages" })).toBeVisible();
      if (expected === "triage") {
        await expect.element(page.getByRole("heading", { name: "Re: Alpha Phone on-device agent pilot" })).toBeVisible();
        await expect.element(await workspaceControl("combobox", "Triage status")).toHaveDisplayValue("Needs Reply (2)");
        await viewPicker.selectOptions("email");
        await expect.element(page.getByRole("region", { name: "Email messages" })).toBeVisible();
        await viewPicker.selectOptions("people");
        await expect.element(page.getByRole("region", { name: "People directory" })).toBeVisible();
      }
    }
    expect(calls).toEqual([]);
  } finally {
    window.history.replaceState(window.history.state, "", original);
    await page.viewport(width, height);
  }
  root.render(
    <OperatorConsole
      initialBootstrap={fixtures.bootstrap}
      initialProduct={alphaDetail}
      defaultView="hq"
      client={client}
    />,
  );

  const workspaceNav = page.getByRole("navigation", { name: "Workspace" });
  await expect.element(workspaceNav.getByRole("button", { name: /^Replies & Triage\s+2$/u })).toBeVisible();
  const navButtons = Array.from(container.querySelectorAll('nav[aria-label="Workspace"] button')).map(
    (btn) => btn.textContent?.trim() ?? "",
  );
  expect(navButtons[0]).toMatch(/^Today\b/u);
  expect(navButtons[1]).toMatch(/^Replies & Triage\s+2$/u);
  expect(navButtons[2]).toMatch(/^People\b/u);

  await workspaceNav.getByRole("button", { name: /^Replies & Triage\b/u }).click();
  await expect.element(page.getByRole("heading", { name: "Re: Alpha Phone on-device agent pilot" })).toBeVisible();
  await expect.element(page.getByText("j/k move · e seen · w waiting · esc close", { exact: true })).toBeVisible();

  const draftBox = page.getByLabelText("Suggested reply draft");
  await draftBox.fill("Hi Devon — Tuesday works well for an on-device walkthrough.");
  await page.getByRole("button", { name: "Save Draft" }).click();
  expect(calls).toContain("triage-update:trg-email-devon:draft");
  await page.getByRole("button", { name: "Copy Reply" }).click();
  await expect.element(page.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(clipboard.mock.lastCall?.[0]).toBe("Hi Devon — Tuesday works well for an on-device walkthrough.");

  const reading = page.getByRole("region", { name: "Triage thread detail" });
  await reading.click();
  await userEvent.keyboard("j");
  await expect.element(page.getByRole("heading", { name: "Signed APK sideload feedback" })).toBeVisible();
  await userEvent.keyboard("e");
  expect(calls).toContain("triage-update:trg-discord-samir:seen");
  await expect.element(workspaceNav.getByRole("button", { name: /^Replies & Triage\s+1$/u })).toBeVisible();

  const status = await workspaceControl("combobox", "Triage status");
  await expect.element(status).toHaveDisplayValue("Needs Reply (1)");
  await status.selectOptions("hot_update");
  await expect.element(page.getByRole("heading", { name: "PR review: docs update" })).toBeVisible();

  await status.selectOptions("needs_reply");
  await expect.element(page.getByRole("heading", { name: "Re: Alpha Phone on-device agent pilot" })).toBeVisible();

  await page.getByRole("button", { name: "Close detail pane" }).click();
  await expect.element(page.getByRole("region", { name: "Triage thread detail" })).not.toBeInTheDocument();
  await page.getByText("Re: Alpha Phone on-device agent pilot").first().click();
  await expect.element(page.getByRole("region", { name: "Triage thread detail" })).toBeVisible();

  await page.getByRole("button", { name: "Done / Archive" }).click();
  expect(calls).toContain("triage-update:trg-email-devon:resolved");
  await status.selectOptions("resolved");
  await expect.element(page.getByText("Re: Alpha Phone on-device agent pilot").first()).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  expect(calls).toContain("triage-update:trg-email-devon:needs_reply");
  await status.selectOptions("needs_reply");

  await page.getByRole("button", { name: "STOP / Suppress" }).click();
  expect(calls).not.toContain("triage-update:trg-email-devon:closed_stop");
  await expect.element(page.getByText(/Permanently suppresses external sender/u)).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Confirm STOP / Suppress" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  expect(calls).not.toContain("triage-update:trg-email-devon:closed_stop");

  await page.getByRole("button", { name: "STOP / Suppress" }).click();
  await page.getByRole("button", { name: "Confirm STOP / Suppress" }).click();
  expect(calls).toContain("triage-update:trg-email-devon:closed_stop");
  await expect.element(page.getByRole("button", { name: "Undo" })).toBeVisible();

  await status.selectOptions("closed_stop");
  await expect.element(page.getByText(/STOP fence hint/u)).toBeVisible();
  await expect.element(page.getByText("dbrooks@wrenchgroup.com").first()).toBeVisible();
  await expect.element(workspaceNav.getByRole("button", { name: /^Replies & Triage\s+0$/u })).toBeVisible();

  await page.getByRole("button", { name: /Switch to (?:dark|light) mode/u }).click();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
});

// spec/app/index.md, "Story: Browse the workspace"
it("renders Clean HQ Live Feed in --live zero-mock mode across all email types and X metrics with Move to Needs Reply and Account Type labels", async () => {
  const clipboard = captureClipboard();
  const fixtures = makeCleanHqFixtures();
  const alphaBase = fixtures.details["alpha-phone"];
  if (!alphaBase?.gojiberry) throw new Error("Missing alpha-phone fixture");

  const liveMode = { simulated: false, principal: "live", time: 1_798_200_000_000 };
  const calls: string[] = [];
  let triageItems: InboxTriageItem[] = [];

  const liveAccounts: AccountRosterEntry[] = [
    {
      id: "acc-personal-gmail",
      projectId: "alpha-phone",
      platform: "gmail",
      label: "Personal Gmail",
      handleOrEmail: "nubsontopgang@gmail.com",
      accountType: "personal_gmail",
      chromeProfile: "Live · Personal Gmail",
      owner: "nubs",
      loginStatus: "ready",
      status: "ready",
      vaultRef: "1Password · Personal Gmail",
      notes: null,
      updatedAt: 1_798_200_000_000,
    },
    {
      id: "acc-proton-mail",
      projectId: "alpha-phone",
      platform: "proton",
      label: "Proton Security",
      handleOrEmail: "nubscarson@proton.me",
      chromeProfile: "Live · Proton Mail",
      owner: "nubs",
      loginStatus: "ready",
      status: "ready",
      vaultRef: "1Password · Proton Mail",
      notes: null,
      updatedAt: 1_798_200_000_000,
    },
    {
      id: "acc-workspace",
      projectId: "alpha-phone",
      platform: "gmail",
      label: "Slop.cash Workspace",
      handleOrEmail: "nubs@slop.cash",
      chromeProfile: "Live · Google Workspace",
      owner: "nubs",
      loginStatus: "ready",
      status: "ready",
      vaultRef: "1Password · Slop.cash Google Workspace",
      notes: "Google Workspace sending inbox",
      updatedAt: 1_798_200_000_000,
    },
    {
      id: "acc-domain-email",
      projectId: "alpha-phone",
      platform: "email",
      label: "nubs.site Domain Email",
      handleOrEmail: "nubs@nubs.site",
      chromeProfile: "Live · Cloudflare + Resend",
      owner: "nubs",
      loginStatus: "ready",
      status: "ready",
      vaultRef: "1Password · nubs.site Resend",
      notes: "Cloudflare Email Routing + Resend",
      updatedAt: 1_798_200_000_000,
    },
    {
      id: "acc-x-nubsvault",
      projectId: "alpha-phone",
      platform: "x",
      label: "Nubs Vault X",
      handleOrEmail: "@nubsvault",
      chromeProfile: "Live · X",
      owner: "nubs",
      loginStatus: "ready",
      status: "ready",
      vaultRef: "1Password · X @nubsvault",
      notes: null,
      updatedAt: 1_798_200_000_000,
    },
  ];

  const liveActivity: LiveActivityItem[] = [
    {
      id: "act-x-1",
      projectId: "alpha-phone",
      channel: "x",
      accountLabel: "X · @nubsvault",
      accountType: "social",
      direction: "published",
      status: "published",
      externalKey: "x:189999001",
      fromAddr: "@nubsvault",
      toAddr: null,
      subject: null,
      bodyPreview: "Shipped local-first approval cards on stock Android 10+. Zero cloud lock-in.",
      permalink: "https://x.com/nubsvault/status/189999001",
      metrics: { views: 12400, likes: 318, reposts: 64, replies: 29 },
      occurredAt: 1_798_200_500_000,
      syncedAt: 1_798_200_510_000,
      source: "chrome-live-sync",
      updatedAt: 1_798_200_510_000,
    },
    {
      id: "act-proton-1",
      projectId: "alpha-phone",
      channel: "email",
      accountLabel: "Proton Mail · nubscarson@proton.me",
      accountType: "proton_mail",
      direction: "inbound",
      status: "needs_reply",
      externalKey: "proton:thread-01",
      fromAddr: "security@auditlab.example",
      toAddr: "nubscarson@proton.me",
      subject: "Re: Signed MIT APK verification",
      bodyPreview: "Checked the release hash on Pixel 8 Pro. Ready for Thursday walkthrough?",
      permalink: null,
      metrics: null,
      occurredAt: 1_798_200_400_000,
      syncedAt: 1_798_200_410_000,
      source: "chrome-live-sync",
      updatedAt: 1_798_200_410_000,
    },
    {
      id: "act-gws-1",
      projectId: "alpha-phone",
      channel: "email",
      accountLabel: "Google Workspace · nubs@slop.cash",
      accountType: "google_workspace",
      direction: "inbound",
      status: "received",
      externalKey: "gws:thread-02",
      fromAddr: "lead@protocol.example",
      toAddr: "nubs@slop.cash",
      subject: "Protocol bounty scope confirmed",
      bodyPreview: "Looping in our core Rust maintainer for the 10-issue pool.",
      permalink: null,
      metrics: null,
      occurredAt: 1_798_200_300_000,
      syncedAt: 1_798_200_310_000,
      source: "chrome-live-sync",
      updatedAt: 1_798_200_310_000,
    },
    {
      id: "act-domain-1",
      projectId: "alpha-phone",
      channel: "email",
      accountLabel: "Domain Email · nubs@nubs.site",
      accountType: "domain_email",
      direction: "outbound",
      status: "sent",
      externalKey: "domain:thread-03",
      fromAddr: "nubs@nubs.site",
      toAddr: "ops@fieldteam.example",
      subject: "Alpha Phone rugged Android demo",
      bodyPreview: "Sharing the GitHub link and airplane-mode recording.",
      permalink: null,
      metrics: null,
      occurredAt: 1_798_200_200_000,
      syncedAt: 1_798_200_210_000,
      source: "cli",
      updatedAt: 1_798_200_210_000,
    },
    {
      id: "act-personal-1",
      projectId: "alpha-phone",
      channel: "email",
      accountLabel: "Personal Gmail · nubsontopgang@gmail.com",
      accountType: "personal_gmail",
      direction: "outbound",
      status: "sent",
      externalKey: "gmail:thread-04",
      fromAddr: "nubsontopgang@gmail.com",
      toAddr: "friend@sfbuilders.example",
      subject: "Coffee at 9 Claude Lane",
      bodyPreview: "See you Thursday morning to test the local agent flow.",
      permalink: null,
      metrics: null,
      occurredAt: 1_798_200_100_000,
      syncedAt: 1_798_200_110_000,
      source: "chrome-live-sync",
      updatedAt: 1_798_200_110_000,
    },
  ];

  const liveDetail: ProductDetail = {
    ...alphaBase,
    mode: liveMode,
    gojiberry: {
      ...alphaBase.gojiberry,
      signals: [],
      waves: [],
      warmTouches: [],
      contentQueue: [],
      approvalQueue: [],
      cuaActions: [],
      crmPeople: Array.from({ length: 101 }, (_, index) => ({
        id: "person-" + index, name: "Researcher " + index, company: "Library", title: "Archivist",
        email: null, linkedin: null, holds: index === 100 ? ["identity review"] : [],
      })),
      accountRoster: liveAccounts,
      triageItems: [],
      liveActivity,
      hasData: true,
    },
  };

  const liveBootstrap: ConsoleBootstrap = {
    ...fixtures.bootstrap,
    dbPath: "/Users/nubs/.autogtm/live.sqlite",
    mode: liveMode,
    portfolio: { ...fixtures.bootstrap.portfolio, simulated: false },
  };

  const client: ConsoleClient = {
    loadBootstrap: () => Promise.resolve(liveBootstrap),
    loadProduct: () => Promise.resolve(liveDetail),
    loadConnections: () =>
      Promise.resolve({ connections: liveBootstrap.connections, suppressions: liveBootstrap.suppressions }),
    approveDraft: () => Promise.reject(new Error("unused")),
    rejectDraft: () => Promise.reject(new Error("unused")),
    pauseProduct: () => Promise.reject(new Error("unused")),
    resumeProduct: () => Promise.reject(new Error("unused")),
    lockdownWorkspace: () => Promise.reject(new Error("unused")),
    unlockWorkspace: () => Promise.reject(new Error("unused")),
    approveMetaTriage: () => Promise.reject(new Error("unused")),
    dismissMetaTriage: () => Promise.reject(new Error("unused")),
    generateMetaHandoffLink: () => Promise.reject(new Error("unused")),
    loadDomains: () =>
      Promise.resolve({
        ok: true,
        armed: false,
        autoSend: false,
        liveSends: 0,
        checkedAt: 1_798_200_000_000,
        domains: [],
      }),
    loadMeetings: () =>
      Promise.resolve({
        ok: true,
        armed: false,
        autoSend: false,
        liveSends: 0,
        meetings: [],
      }),
    loadCrmSummary: () =>
      Promise.resolve({
        op: "crm-summary",
        ok: true,
        productId: "alpha-phone",
        productName: "Alpha Phone",
        motion: "product",
        asOf: "2026-12-23T18:00:00.000Z",
        simulated: false,
        paused: false,
        armed: false,
        autoSend: false,
        liveSends: 0,
        sends: 0,
        contacts: {
          total: 4,
          suppressed: 1,
          byRole: { buyer: 4 },
          byBasis: { warm: 4 },
          items: [],
        },
        opportunities: { total: 2, open: 2, readyOpen: 2, achieved: 0, lost: 0, items: [] },
        pipeline: {
          motion: "product",
          goal: "sales",
          total: 2,
          open: 2,
          readyOpen: 2,
          closed: 0,
          achieved: 0,
          lost: 0,
          incompleteHistory: 0,
          closedWonCents: 0,
          committedCents: null,
        },
        agenda: { total: 3, restricted: 0, optOutRequests: 0, groups: {}, blockers: [], items: [] },
        outcomes: {
          delivered: 0,
          responders: 2,
          positiveResponders: 1,
          humanReplies: 2,
          acquisitions: 1,
          salesCents: 250000,
          refundCents: 0,
          revenueCents: 250000,
          committedCents: 0,
          fundedCents: 0,
        },
        prospecting: {
          enabled: false,
          wavesCompatible: true,
          segments: 0,
          companies: 0,
          buyers: 0,
          signals: 0,
          openFollowups: 0,
          totalFollowups: 0,
          note: "Read-only canonical CRM bridge active; gtm_waves pacing remains unlocked.",
        },
        suppressions: { workspaceTotal: 1, productOptOuts: 1 },
        reconciled: {
          approvalQueue: { total: 4, pending: 2, approved: 1, skipped: 1 },
          triage: { total: 1, needsReply: 1, actionable: 1, resolved: 0, closedStop: 0 },
          waves: { total: 1, active: 1, pausedReplied: 0, fencedStopped: 0, fencedBounced: 0 },
        },
      }),
    loadActivity: () =>
      Promise.resolve({
        ok: true,
        simulated: false,
        armed: false,
        autoSend: false,
        liveSends: 0,
        sends: 0,
        zeroSecretsVerified: true,
        projectId: "alpha-phone",
        summary: computeClientActivitySummary(liveActivity),
        items: liveActivity,
      }),
    loadTriage: () =>
      Promise.resolve({
        ok: true,
        armed: false,
        autoSend: false,
        liveSends: 0,
        sends: 0,
        zeroSecretsVerified: true,
        projectId: "alpha-phone",
        summary: computeClientTriageSummary(triageItems),
        items: triageItems,
      }),
    mutateTriage: (input) => {
      if (input.op === "upsert") {
        calls.push(`triage-upsert:${input.platform}:${input.status ?? "needs_reply"}:${input.subject}`);
        const created: InboxTriageItem = {
          id: "trg-from-live-1",
          projectId: input.projectId,
          platform: input.platform,
          threadKey: input.threadKey,
          senderName: input.senderName,
          senderHandle: input.senderHandle,
          subject: input.subject,
          snippet: input.snippet,
          status: input.status ?? "needs_reply",
          priority: input.priority ?? "high",
          lastMessageAt: input.lastMessageAt ?? 1_798_200_400_000,
          suggestedReply: input.suggestedReply ?? null,
          notes: input.notes ?? null,
          stopFenceHint: null,
          updatedAt: 1_798_200_600_000,
        };
        triageItems = [created];
        return Promise.resolve({
          ok: true,
          op: "upsert",
          armed: false,
          autoSend: false,
          liveSends: 0,
          sends: 0,
          zeroSecretsVerified: true,
          projectId: input.projectId,
          item: created,
          stopFenceHint: null,
          summary: computeClientTriageSummary(triageItems),
          items: triageItems,
        });
      }
      if (input.op === "update") {
        calls.push(`triage-update:${input.id}:${input.status ?? "draft"}`);
        triageItems = triageItems.map((item) =>
          item.id === input.id && input.status ? { ...item, status: input.status } : item,
        );
        const updated = triageItems.find((item) => item.id === input.id) ?? null;
        return Promise.resolve({
          ok: true,
          op: "update",
          armed: false,
          autoSend: false,
          liveSends: 0,
          sends: 0,
          zeroSecretsVerified: true,
          projectId: input.projectId ?? "alpha-phone",
          item: updated,
          stopFenceHint: null,
          summary: computeClientTriageSummary(triageItems),
          items: triageItems,
        });
      }
      return Promise.reject(new Error("unexpected triage op"));
    },
  };

  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  mounted.push({ container, root });
  root.render(
    <OperatorConsole
      initialBootstrap={liveBootstrap}
      initialProduct={liveDetail}
      client={client}
    />,
  );

  await expect.element(page.getByText("Live workspace")).toBeVisible();
  await expect.element(page.getByText("Local sandbox")).not.toBeInTheDocument();
  await expect.element(await workspaceControl("combobox", "Inbox folder")).toHaveDisplayValue("Live Feed (5)");
  await expect.element(page.getByRole("status", { name: "Channel sync freshness" })).toBeVisible();

  await expect.element(page.getByText("12,400 views · 318 likes · 64 reposts · 29 replies").first()).toBeVisible();
  const detailRegion = page.getByRole("region", { name: "Live activity detail" });
  expect(detailRegion.element().textContent).not.toContain("Published · Published");
  const threadLink = page.getByRole("link", { name: "Open original thread" });
  await expect.element(threadLink).toHaveAttribute("href", "https://x.com/nubsvault/status/189999001");

  const typeGroup = page.getByRole("group", { name: "Filter by account type" });
  await typeGroup.getByRole("button", { name: "Personal Gmail" }).click();
  await expect.element(page.getByText("Coffee at 9 Claude Lane").first()).toBeVisible();
  await expect.element(page.getByText("Re: Signed MIT APK verification")).not.toBeInTheDocument();

  await typeGroup.getByRole("button", { name: "Proton Mail" }).click();
  await expect.element(page.getByText("Re: Signed MIT APK verification").first()).toBeVisible();

  await typeGroup.getByRole("button", { name: "Workspace" }).click();
  await expect.element(page.getByText("Protocol bounty scope confirmed").first()).toBeVisible();

  await typeGroup.getByRole("button", { name: "Domain Email" }).click();
  await expect.element(page.getByText("Alpha Phone rugged Android demo").first()).toBeVisible();

  await typeGroup.getByRole("button", { name: "Social" }).click();
  await expect.element(page.getByText(/Shipped local-first approval cards/u).first()).toBeVisible();

  await typeGroup.getByRole("button", { name: "All Types" }).click();
  const dirGroup = page.getByRole("group", { name: "Filter by direction" });
  await dirGroup.getByRole("button", { name: "Needs Reply" }).click();
  await expect.element(page.getByText("Re: Signed MIT APK verification").first()).toBeVisible();
  await expect.element(page.getByText("Coffee at 9 Claude Lane")).not.toBeInTheDocument();

  await page.getByRole("button", { name: "Move to Needs Reply" }).click();
  expect(calls).toContain("triage-upsert:email:needs_reply:Re: Signed MIT APK verification");
  await page.getByRole("button", { name: "Close detail pane" }).click();
  await expect.element(page.getByRole("region", { name: "Live activity detail" })).not.toBeInTheDocument();
  await page.getByText("Re: Signed MIT APK verification").first().click();
  await expect.element(page.getByRole("region", { name: "Live activity detail" })).toBeVisible();

  const workspaceNav = page.getByRole("navigation", { name: "Workspace" });
  await expect.element(workspaceNav.getByRole("button", { name: /^Replies & Triage\s+1$/u })).toBeVisible();

  await workspaceNav.getByRole("button", { name: /^Board\b/u }).click();
  await expect.element(page.getByRole("region", { name: "Workspace board" })).toBeVisible();
  const jumpGroup = page.getByRole("group", { name: "Jump to board column" });
  await expect.element(jumpGroup.getByRole("button", { name: /^Backlog\b/u })).toBeVisible();
  await expect.element(jumpGroup.getByRole("button", { name: /^Review\b/u })).toBeVisible();
  await expect.element(jumpGroup.getByRole("button", { name: /^Done\b/u })).toBeVisible();
  const doingCol = page.getByRole("region", { name: "Doing column" });
  const doneCol = page.getByRole("region", { name: "Done column" });
  await expect.element(doingCol.getByText("Re: Signed MIT APK verification")).toBeVisible();
  await expect.element(doneCol.getByText(/Shipped local-first approval cards/u)).toBeVisible();
  const boardFilter = page.getByRole("group", { name: "Filter board by channel" });
  await boardFilter.getByRole("button", { name: "X" }).click();
  await expect.element(doneCol.getByText(/Shipped local-first approval cards/u)).toBeVisible();
  await expect.element(doingCol.getByText("Re: Signed MIT APK verification")).not.toBeInTheDocument();
  await boardFilter.getByRole("button", { name: "All" }).click();
  await doingCol.getByRole("button", { name: "Waiting" }).click();
  expect(calls).toContain("triage-update:trg-from-live-1:waiting_on_them");
  await doingCol.getByRole("button", { name: "Done" }).click();
  expect(calls).toContain("triage-update:trg-from-live-1:resolved");
  await expect.element(page.getByRole("button", { name: "Undo" })).toBeVisible();
  await expect.element(doneCol.getByText("Re: Signed MIT APK verification")).toBeVisible();
  await expect.element(doneCol.getByText("Resolved", { exact: true })).toBeVisible();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
  await doneCol.getByText(/Shipped local-first approval cards/u).click();
  await expect.element(page.getByRole("heading", { name: "X / Twitter" })).toBeVisible();

  await workspaceNav.getByRole("button", { name: "People 101" }).click();
  const directory = page.getByRole("region", { name: "People directory" });
  await expect.element(directory).toHaveAttribute("data-story", 'spec/app/index.md, "Story: Browse the workspace"');
  await expect.element(directory).toHaveAttribute("data-quint", "open");
  await expect.element(directory.getByText(/for research only/u)).toBeVisible();
  await expect.element(directory.getByText("Researcher 100", { exact: true })).not.toBeInTheDocument();
  await directory.getByRole("button", { name: /Show more people/u }).click();
  await expect.element(directory.getByText("Researcher 100", { exact: true })).toBeVisible();
  await directory.getByRole("searchbox", { name: "Search people" }).fill("identity review");
  await expect.element(directory.getByText("Researcher 0", { exact: true })).not.toBeInTheDocument();
  await directory.getByText("Researcher 100", { exact: true }).click();
  const person = directory.getByRole("complementary", { name: "Person detail" });
  await expect.element(person.getByText("On hold")).toBeVisible();
  await expect.element(person.getByText("identity review")).toBeVisible();
  await workspaceNav.getByRole("button", { name: /^Accounts\b/u }).click();
  const accountsTable = page.getByRole("region", { name: "Accounts table" });
  await expect.element(accountsTable.getByText("Personal Gmail", { exact: true }).first()).toBeVisible();
  await expect.element(accountsTable.getByText("Proton Mail", { exact: true }).first()).toBeVisible();
  await expect.element(accountsTable.getByText("Google Workspace", { exact: true }).first()).toBeVisible();
  await expect.element(accountsTable.getByText("Domain Email", { exact: true }).first()).toBeVisible();
  await expect.element(accountsTable.getByText("X / Twitter", { exact: true }).first()).toBeVisible();

  await workspaceNav.getByRole("button", { name: /^Agent & Sync\b/u }).click();
  await expect.element(page.getByRole("region", { name: "Canonical CRM and pipeline summary" })).toBeVisible();
  await expect.element(page.getByRole("region", { name: "Permissionless Encrypted Team Sync" })).toBeVisible();
  await expect.element(page.getByText("nubs-personal is permanently excluded")).toBeVisible();
  await expect.element(page.getByText("4 (1 STOP)")).toBeVisible();
  await expect.element(page.getByText("2 open · 0 won")).toBeVisible();
  await expect.element(page.getByText(/never pushed via sync\.sh/u)).toBeVisible();
  await expect.element(page.getByText(/live snapshot/u)).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Export workspace JSON" })).toBeVisible();
  await page.getByRole("button", { name: "Copy", exact: true }).first().click();
  expect(clipboard.mock.lastCall?.[0]).toBe("pnpm -s gtm --live --db '/Users/nubs/.autogtm/live.sqlite' mcp");
});

// spec/app/index.md, "Story: Browse the workspace"
it("renders accurate per-channel sync ages in --live mode when bootstrap.mode.time is 0 and channels are stale", async () => {
  const fixtures = makeCleanHqFixtures();
  const alphaBase = fixtures.details["alpha-phone"];
  if (!alphaBase?.gojiberry) throw new Error("Missing alpha-phone fixture");

  const nowMs = Date.UTC(2026, 11, 24, 12, 0, 0);
  const nowIso = new Date(nowMs).toISOString();
  const liveModeZeroTime = { simulated: false, principal: "live", time: 0 };

  const staleItems: LiveActivityItem[] = [
    {
      id: "act-gh-10m",
      projectId: "alpha-phone",
      channel: "github",
      accountLabel: "GitHub · @AlphaPhone",
      accountType: "social",
      direction: "inbound",
      status: "received",
      externalKey: "gh:10m-ago",
      fromAddr: "@contributor",
      toAddr: null,
      subject: "PR #12 review",
      bodyPreview: "Looks good to merge.",
      permalink: null,
      metrics: null,
      occurredAt: nowMs - 10 * 60_000,
      syncedAt: nowMs - 10 * 60_000,
      source: "cli",
      updatedAt: nowMs - 10 * 60_000,
    },
    {
      id: "act-email-8h",
      projectId: "alpha-phone",
      channel: "email",
      accountLabel: "Personal Gmail · nubsontopgang@gmail.com",
      accountType: "personal_gmail",
      direction: "inbound",
      status: "received",
      externalKey: "gmail:8h-ago",
      fromAddr: "buyer@fieldops.example",
      toAddr: "nubsontopgang@gmail.com",
      subject: "Older pilot email",
      bodyPreview: "Synced 8 hours ago.",
      permalink: null,
      metrics: null,
      occurredAt: nowMs - 8 * 3_600_000,
      syncedAt: nowMs - 8 * 3_600_000,
      source: "chrome-live-sync",
      updatedAt: nowMs - 8 * 3_600_000,
    },
    {
      id: "act-x-9h",
      projectId: "alpha-phone",
      channel: "x",
      accountLabel: "X · @nubsvault",
      accountType: "social",
      direction: "published",
      status: "published",
      externalKey: "x:9h-ago",
      fromAddr: "@nubsvault",
      toAddr: null,
      subject: null,
      bodyPreview: "Older post synced 9 hours ago.",
      permalink: null,
      metrics: null,
      occurredAt: nowMs - 9 * 3_600_000,
      syncedAt: nowMs - 9 * 3_600_000,
      source: "chrome-live-sync",
      updatedAt: nowMs - 9 * 3_600_000,
    },
  ];

  const liveDetail: ProductDetail = {
    ...alphaBase,
    asOf: nowIso,
    mode: liveModeZeroTime,
    gojiberry: {
      ...alphaBase.gojiberry,
      signals: [],
      waves: [],
      warmTouches: [],
      contentQueue: [],
      approvalQueue: [],
      cuaActions: [],
      accountRoster: [],
      triageItems: [],
      liveActivity: staleItems,
      hasData: true,
    },
  };
  const liveBootstrap: ConsoleBootstrap = {
    ...fixtures.bootstrap,
    mode: liveModeZeroTime,
    portfolio: { ...fixtures.bootstrap.portfolio, asOf: nowIso },
  };
  const client: ConsoleClient = {
    loadBootstrap: () => Promise.resolve(liveBootstrap),
    loadProduct: () => Promise.resolve(liveDetail),
    loadConnections: () => Promise.resolve({ connections: fixtures.bootstrap.connections, suppressions: [] }),
    approveDraft: () => Promise.reject(new Error("unused")),
    rejectDraft: () => Promise.reject(new Error("unused")),
    pauseProduct: () => Promise.reject(new Error("unused")),
    resumeProduct: () => Promise.reject(new Error("unused")),
    lockdownWorkspace: () => Promise.reject(new Error("unused")),
    unlockWorkspace: () => Promise.reject(new Error("unused")),
    approveMetaTriage: () => Promise.reject(new Error("unused")),
    dismissMetaTriage: () => Promise.reject(new Error("unused")),
    generateMetaHandoffLink: () => Promise.reject(new Error("unused")),
    loadActivity: () =>
      Promise.resolve({
        ok: true,
        simulated: false,
        armed: false,
        autoSend: false,
        liveSends: 0,
        sends: 0,
        zeroSecretsVerified: true,
        projectId: "alpha-phone",
        summary: {
          ...computeClientActivitySummary(staleItems),
          staleChannels: [
            { channel: "email", latestSyncedAt: nowMs - 8 * 3_600_000, ageMs: 8 * 3_600_000, reason: "stale" },
            { channel: "x", latestSyncedAt: nowMs - 9 * 3_600_000, ageMs: 9 * 3_600_000, reason: "stale" },
          ],
        },
        items: staleItems,
      }),
    loadTriage: () =>
      Promise.resolve({
        ok: true,
        armed: false,
        autoSend: false,
        liveSends: 0,
        sends: 0,
        zeroSecretsVerified: true,
        projectId: "alpha-phone",
        summary: computeClientTriageSummary([]),
        items: [],
      }),
  };

  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  mounted.push({ container, root });
  root.render(<OperatorConsole initialBootstrap={liveBootstrap} initialProduct={liveDetail} client={client} />);

  const freshness = page.getByRole("status", { name: "Channel sync freshness" });
  await expect.element(freshness).toBeVisible();
  await expect.element(freshness.getByText("10m ago")).toBeVisible();
  await expect.element(freshness.getByText("8h ago")).toBeVisible();
  await expect.element(freshness.getByText("9h ago")).toBeVisible();
  await expect.element(freshness.getByText("Email · X stale")).toBeVisible();
  expect(freshness.element().textContent).not.toContain("just now");
});

// spec/app/index.md, "Story: Browse the workspace"
it("renders non-dev Today view with live funnel, Needs Your OK cards, jump cards, and Deals Pipeline tab inside People", async () => {
  const clipboard = captureClipboard();
  const fixtures = makeCleanHqFixtures();
  const alphaBase = fixtures.details["alpha-phone"];
  const networkBase = fixtures.details["the-network-vip"];
  if (!alphaBase?.gojiberry || !networkBase?.gojiberry) throw new Error("Missing project fixtures");

  const calls: string[] = [];
  const triageItems: InboxTriageItem[] = [
    {
      id: "trg-today-1",
      projectId: "alpha-phone",
      platform: "email",
      threadKey: "gmail:today-1",
      senderName: "Devon Brooks",
      senderHandle: "dbrooks@wrenchgroup.com",
      subject: "Re: Field fleet Android pilot",
      snippet: "Can we walk through the signed APK rollout with our IT lead?",
      status: "needs_reply",
      priority: "urgent",
      lastMessageAt: 1798782990000,
      suggestedReply: "Yes — happy to walk through the signed APK rollout this week.",
      notes: null,
      stopFenceHint: null,
      updatedAt: 1798782990000,
    },
  ];

  const liveActivity: LiveActivityItem[] = [
    {
      id: "act-today-sent-1",
      projectId: "alpha-phone",
      channel: "email",
      accountLabel: "Workspace · enterprise@alphaphone.example",
      accountType: "google_workspace",
      direction: "outbound",
      status: "sent",
      externalKey: "gws:sent-today-1",
      fromAddr: "enterprise@alphaphone.example",
      toAddr: "dbrooks@wrenchgroup.com",
      subject: "Alpha Phone on-device pilot",
      bodyPreview: "Sharing the signed MIT APK and offline walkthrough.",
      permalink: null,
      metrics: null,
      occurredAt: 1798782500000,
      syncedAt: 1798782600000,
      source: "cli",
      updatedAt: 1798782600000,
    },
  ];

  let alphaDetail: ProductDetail = {
    ...alphaBase,
    gojiberry: {
      ...alphaBase.gojiberry,
      crmPeople: [
        {
          id: "c-devon",
          name: "Devon Brooks",
          company: "Wrench Group",
          title: "Head of Service Digital",
          email: "dbrooks@wrenchgroup.com",
          linkedin: null,
          holds: ["identity review"],
        },
      ],
      triageItems,
      liveActivity,
    },
  };

  const crmByProject = {
    "alpha-phone": {
      op: "crm-summary" as const,
      ok: true as const,
      productId: "alpha-phone",
      productName: "Alpha Phone Enterprise",
      motion: "product",
      asOf: "2026-12-24T06:00:00.000Z",
      simulated: true,
      paused: false,
      armed: false as const,
      autoSend: false as const,
      liveSends: 0 as const,
      sends: 0 as const,
      contacts: {
        total: 4,
        suppressed: 0,
        byRole: { buyer: 4 },
        byBasis: { warm: 4 },
        items: [
          { id: "c-devon", name: "Devon Brooks", company: "Wrench Group", role: "buyer", basis: "warm", suppressed: false, nextOn: "2026-12-28" },
          { id: "c-maya", name: "Maya Lin", company: "Gridline Ops", role: "buyer", basis: "warm", suppressed: false, nextOn: "2026-12-29" },
          { id: "c-owen", name: "Owen Clark", company: "FieldCore", role: "buyer", basis: "warm", suppressed: false, nextOn: "2026-12-30" },
          { id: "c-nina", name: "Nina Patel", company: "Helios Fleet", role: "buyer", basis: "warm", suppressed: false, nextOn: null },
        ],
      },
      opportunities: {
        total: 4,
        open: 3,
        readyOpen: 2,
        achieved: 1,
        lost: 0,
        items: [
          { id: "opp-research-1", stage: "research", motion: "product", cents: 0, contactId: "c-maya", campaign: "field-pilot", ready: false, updated: 1798782100000 },
          { id: "opp-contacted-1", stage: "contacted", motion: "product", cents: 0, contactId: "c-owen", campaign: "field-pilot", ready: true, updated: 1798782200000 },
          { id: "opp-proposal-1", stage: "proposal", motion: "product", cents: 480000, contactId: "c-devon", campaign: "enterprise-mdm", ready: true, updated: 1798782900000 },
          { id: "opp-won-1", stage: "won", motion: "product", cents: 250000, contactId: "c-nina", campaign: "enterprise-mdm", ready: true, updated: 1798782800000 },
        ],
      },
      pipeline: {
        motion: "product",
        goal: "won",
        total: 4,
        open: 3,
        readyOpen: 2,
        closed: 1,
        achieved: 1,
        lost: 0,
        incompleteHistory: 0,
        closedWonCents: 250000,
        committedCents: null,
      },
      agenda: { total: 1, restricted: 0, optOutRequests: 0, groups: {}, blockers: [], items: [] },
      outcomes: {
        delivered: 20,
        responders: 4,
        positiveResponders: 2,
        humanReplies: 4,
        acquisitions: 1,
        salesCents: 250000,
        refundCents: 0,
        revenueCents: 250000,
        committedCents: 0,
        fundedCents: 0,
      },
      prospecting: {
        enabled: false,
        wavesCompatible: true,
        segments: 0,
        companies: 0,
        buyers: 0,
        signals: 0,
        openFollowups: 0,
        totalFollowups: 0,
        note: "Canonical CRM active.",
      },
      suppressions: { workspaceTotal: 0, productOptOuts: 0 },
      reconciled: {
        approvalQueue: { total: 3, pending: 3, approved: 0, skipped: 0 },
        triage: { total: 1, needsReply: 1, actionable: 1, resolved: 0, closedStop: 0 },
        waves: { total: 2, active: 0, pausedReplied: 1, fencedStopped: 1, fencedBounced: 0 },
      },
    },
    "the-network-vip": {
      op: "crm-summary" as const,
      ok: true as const,
      productId: "the-network-vip",
      productName: "The Network VIP",
      motion: "product",
      asOf: "2026-12-24T06:00:00.000Z",
      simulated: true,
      paused: false,
      armed: false as const,
      autoSend: false as const,
      liveSends: 0 as const,
      sends: 0 as const,
      contacts: { total: 0, suppressed: 0, byRole: {}, byBasis: {}, items: [] },
      opportunities: { total: 0, open: 0, readyOpen: 0, achieved: 0, lost: 0, items: [] },
      pipeline: {
        motion: "product",
        goal: "won",
        total: 0,
        open: 0,
        readyOpen: 0,
        closed: 0,
        achieved: 0,
        lost: 0,
        incompleteHistory: 0,
        closedWonCents: 0,
        committedCents: null,
      },
      agenda: { total: 0, restricted: 0, optOutRequests: 0, groups: {}, blockers: [], items: [] },
      outcomes: {
        delivered: 0,
        responders: 0,
        positiveResponders: 0,
        humanReplies: 0,
        acquisitions: 0,
        salesCents: 0,
        refundCents: 0,
        revenueCents: 0,
        committedCents: 0,
        fundedCents: 0,
      },
      prospecting: {
        enabled: false,
        wavesCompatible: true,
        segments: 0,
        companies: 0,
        buyers: 0,
        signals: 0,
        openFollowups: 0,
        totalFollowups: 0,
        note: "No deals yet.",
      },
      suppressions: { workspaceTotal: 0, productOptOuts: 0 },
      reconciled: {
        approvalQueue: { total: 0, pending: 0, approved: 0, skipped: 0 },
        triage: { total: 0, needsReply: 0, actionable: 0, resolved: 0, closedStop: 0 },
        waves: { total: 0, active: 0, pausedReplied: 0, fencedStopped: 0, fencedBounced: 0 },
      },
    },
  };

  const noopMutation = (productId: string): Promise<ConsoleMutationResponse> =>
    Promise.resolve({
      ok: true,
      action: "noop",
      productId,
      detail: alphaDetail,
      portfolio: fixtures.bootstrap.portfolio,
      lockdown: null,
    });

  const client: ConsoleClient = {
    loadBootstrap: () => Promise.resolve(fixtures.bootstrap),
    loadProduct: (pid) => Promise.resolve(pid === "the-network-vip" ? networkBase : alphaDetail),
    loadConnections: () => Promise.resolve({ connections: fixtures.bootstrap.connections, suppressions: [] }),
    approveDraft: (p) => noopMutation(p),
    rejectDraft: (p) => noopMutation(p),
    pauseProduct: (p) => noopMutation(p),
    resumeProduct: (p) => noopMutation(p),
    lockdownWorkspace: () => noopMutation("alpha-phone"),
    unlockWorkspace: () => noopMutation("alpha-phone"),
    approveMetaTriage: () => Promise.reject(new Error("unused")),
    dismissMetaTriage: () => Promise.reject(new Error("unused")),
    generateMetaHandoffLink: () => Promise.reject(new Error("unused")),
    loadCrmSummary: (pid) => Promise.resolve(pid === "the-network-vip" ? crmByProject["the-network-vip"] : crmByProject["alpha-phone"]),
    loadTriage: () =>
      Promise.resolve({
        ok: true,
        armed: false,
        autoSend: false,
        liveSends: 0,
        sends: 0,
        zeroSecretsVerified: true,
        projectId: "alpha-phone",
        summary: computeClientTriageSummary(triageItems),
        items: triageItems,
      }),
    loadActivity: () =>
      Promise.resolve({
        ok: true,
        simulated: true,
        armed: false,
        autoSend: false,
        liveSends: 0,
        sends: 0,
        zeroSecretsVerified: true,
        projectId: "alpha-phone",
        summary: computeClientActivitySummary(liveActivity),
        items: liveActivity,
      }),
    approveGojiberryItem: (productId, kind, itemId, fingerprint) => {
      calls.push(`approve:${productId}:${kind}:${itemId}:${fingerprint}`);
      if (!alphaDetail.gojiberry) throw new Error("Missing gojiberry");
      alphaDetail = {
        ...alphaDetail,
        gojiberry: {
          ...alphaDetail.gojiberry,
          approvalQueue: alphaDetail.gojiberry.approvalQueue.map((item) =>
            item.id === itemId ? { ...item, status: "approved" } : item,
          ),
        },
      };
      return Promise.resolve({
        ok: true,
        action: "gojiberry-approve",
        productId,
        detail: alphaDetail,
        portfolio: fixtures.bootstrap.portfolio,
        lockdown: null,
      });
    },
    skipGojiberryItem: (productId, kind, itemId, fingerprint) => {
      calls.push(`skip:${productId}:${kind}:${itemId}:${fingerprint}`);
      if (!alphaDetail.gojiberry) throw new Error("Missing gojiberry");
      alphaDetail = {
        ...alphaDetail,
        gojiberry: {
          ...alphaDetail.gojiberry,
          approvalQueue: alphaDetail.gojiberry.approvalQueue.map((item) =>
            item.id === itemId ? { ...item, status: "skipped" } : item,
          ),
        },
      };
      return Promise.resolve({
        ok: true,
        action: "gojiberry-skip",
        productId,
        detail: alphaDetail,
        portfolio: fixtures.bootstrap.portfolio,
        lockdown: null,
      });
    },
  };

  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  mounted.push({ container, root });
  root.render(
    <OperatorConsole
      initialBootstrap={fixtures.bootstrap}
      initialProduct={alphaDetail}
      defaultView="hq"
      client={client}
    />,
  );

  const workspaceNav = page.getByRole("navigation", { name: "Workspace" });
  await expect.element(workspaceNav.getByRole("button", { name: /^Today\s+4$/u })).toBeVisible();
  const navButtons = Array.from(container.querySelectorAll('nav[aria-label="Workspace"] button')).map(
    (btn) => btn.textContent?.trim() ?? "",
  );
  expect(navButtons[0]).toMatch(/^Today\s+4$/u);
  expect(navButtons[1]).toMatch(/^Replies & Triage\s+1$/u);

  await workspaceNav.getByRole("button", { name: /^Today\b/u }).click();
  const todayRegion = page.getByRole("region", { name: "Today overview" });
  await expect.element(todayRegion).toBeVisible();
  await expect
    .element(todayRegion.getByText("3 drafts wait for your OK · 1 hot reply needs you · 3 open deals · 6 intent signals"))
    .toBeVisible();

  const funnel = todayRegion.getByRole("region", { name: "Sales funnel numbers" });
  await expect.element(funnel.getByRole("button", { name: /Signals.*6/u })).toBeVisible();
  await expect.element(funnel.getByRole("button", { name: /Drafts Pending.*3/u })).toBeVisible();
  await expect.element(funnel.getByRole("button", { name: /Open Deals.*3/u })).toBeVisible();
  await expect.element(funnel.getByRole("button", { name: /Won.*1/u })).toBeVisible();

  const okSection = todayRegion.getByRole("region", { name: "Needs Your OK" });
  await expect.element(okSection.getByText("Devon Brooks")).toBeVisible();
  await expect.element(okSection.getByText("MIT Android launcher APK for existing field fleets")).toBeVisible();
  await okSection.getByRole("button", { name: "Copy", exact: true }).first().click();
  await expect.element(okSection.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(clipboard.mock.lastCall?.[0]).toContain("MIT-licensed Alpha Enterprise launcher APK");

  await okSection.getByRole("button", { name: "Approve", exact: true }).first().click();
  await expect
    .element(todayRegion.getByText("2 drafts wait for your OK · 1 hot reply needs you · 3 open deals · 6 intent signals"))
    .toBeVisible();
  expect(calls.some((entry) => entry.startsWith("approve:alpha-phone:content_item:ap-official-launch:"))).toBe(true);
  await okSection.getByRole("button", { name: "Skip", exact: true }).first().click();
  await expect
    .element(todayRegion.getByText("1 draft waits for your OK · 1 hot reply needs you · 3 open deals · 6 intent signals"))
    .toBeVisible();
  expect(calls.some((entry) => entry.startsWith("skip:alpha-phone:content_item:ap-telegram-oss-checkin:"))).toBe(true);

  const hotReplies = todayRegion.getByRole("region", { name: "Hot Replies" });
  await hotReplies.getByText("Re: Field fleet Android pilot").click();
  await expect.element(page.getByRole("heading", { name: "Re: Field fleet Android pilot" })).toBeVisible();

  await workspaceNav.getByRole("button", { name: /^Today\b/u }).click();
  const followUps = page.getByRole("region", { name: "Follow-Ups Due & Open Deals" });
  await expect.element(followUps.getByText("Due 2026-12-28")).toBeVisible();
  await followUps.getByText("Devon Brooks").click();

  const dealsBoard = page.getByRole("region", { name: "Deals pipeline" });
  await expect.element(dealsBoard).toBeVisible();
  await expect.element(dealsBoard.getByRole("region", { name: "Research deals" }).getByText("Maya Lin")).toBeVisible();
  await expect.element(dealsBoard.getByRole("region", { name: "Contacted / Qualified deals" }).getByText("Owen Clark")).toBeVisible();
  await expect.element(dealsBoard.getByRole("region", { name: "Meeting / Proposal deals" }).getByText("Devon Brooks")).toBeVisible();
  await expect.element(dealsBoard.getByRole("region", { name: "Meeting / Proposal deals" }).getByText("Next: 2026-12-28")).toBeVisible();
  await expect.element(dealsBoard.getByRole("region", { name: "Won / Lost deals" }).getByText("Nina Patel")).toBeVisible();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);

  await page.getByRole("tab", { name: /^Contacts\b/u }).click();
  await expect.element(page.getByText(/CRM contacts \(1\) are for research only/u)).toBeVisible();

  await page.getByRole("button", { name: "Switch project" }).click();
  await page.getByRole("option", { name: "The Network" }).click();
  await page.getByRole("tab", { name: /^Deals Pipeline\b/u }).click();
  await expect.element(page.getByText(/No deals recorded for this project yet/u)).toBeVisible();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);

  const [alphaThread] = triageItems;
  if (!alphaThread || !client.loadTriage) throw new Error("Missing triage fixture");
  const loadTriage = client.loadTriage.bind(client);
  const alphaCrm = crmByProject["alpha-phone"];
  let networkThread: InboxTriageItem = { ...alphaThread, id: "trg-network-1", projectId: "the-network-vip", threadKey: "gmail:venue-1", subject: "Venue question" };
  const triageFor = (projectId: string, items: InboxTriageItem[]) =>
    loadTriage().then((res) => ({ ...res, projectId, items, summary: computeClientTriageSummary(items) }));
  let release = (): void => undefined;
  const alphaGate = new Promise<void>((resolve) => { release = resolve; });
  const crmCalls: string[] = [];
  root.render(
    <OperatorConsole
      key="switching"
      initialBootstrap={fixtures.bootstrap}
      initialProduct={alphaDetail}
      defaultView="hq"
      client={{
        ...client,
        loadProduct: (pid) => Promise.resolve(pid === "the-network-vip"
          ? { ...networkBase, gojiberry: { ...networkBase.gojiberry, productId: pid, triageItems: [networkThread] } as GojiberrySnapshot }
          : alphaDetail),
        loadCrmSummary: async (pid) => {
          crmCalls.push(pid);
          if (pid === "alpha-phone") await alphaGate;
          const stopped = networkThread.status === "closed_stop";
          return { ...alphaCrm, productId: pid, contacts: { ...alphaCrm.contacts,
            items: alphaCrm.contacts.items.map((item) => ({ ...item, suppressed: stopped && item.id === "c-devon" })) } };
        },
        loadTriage: async (options) => {
          if (options?.projectId !== "alpha-phone") return triageFor("the-network-vip", [networkThread]);
          await alphaGate;
          return triageFor("alpha-phone", triageItems);
        },
        mutateTriage: async (input) => {
          if (input.op === "update") networkThread = { ...networkThread, status: input.status ?? networkThread.status };
          const res = await triageFor("the-network-vip", [networkThread]);
          return { ...res, op: "update", item: networkThread, stopFenceHint: null };
        },
      }}
    />,
  );
  await workspaceNav.getByRole("button", { name: /^Today\b/u }).click();
  await expect.element(followUps.getByText("Loading open deals and follow-up dates...")).toBeVisible();
  await page.getByRole("button", { name: "Switch project" }).click();
  await page.getByRole("option", { name: "The Network" }).click();
  await expect.element(followUps.getByText("Due 2026-12-28")).toBeVisible();
  await expect.element(hotReplies.getByText("Venue question")).toBeVisible();
  expect(crmCalls).toEqual(["alpha-phone", "the-network-vip"]);
  release();
  await workspaceNav.getByRole("button", { name: /^Replies & Triage\s+1$/u }).click();
  await expect.element(page.getByRole("heading", { name: "Venue question" })).toBeVisible();
  await page.getByRole("button", { name: "STOP / Suppress" }).click();
  await page.getByRole("button", { name: "Confirm STOP / Suppress" }).click();
  await expect.element(workspaceNav.getByRole("button", { name: /^Replies & Triage\s+0$/u })).toBeVisible();
  await workspaceNav.getByRole("button", { name: /^Today\b/u }).click();
  await expect.element(followUps.getByText("Maya Lin")).toBeVisible();
  await expect.element(followUps.getByText("Devon Brooks")).not.toBeInTheDocument();
  await expect.element(hotReplies.getByText("No hot replies waiting in triage.")).toBeVisible();
});

// spec/app/index.md, "Story: Browse the workspace"
it("operates Permissionless Encrypted Team Sync card (init, seal, dry-run verify, and nubs-personal block)", async () => {
  const fixtures = makeCleanHqFixtures();
  const alphaBase = fixtures.details["alpha-phone"];
  if (!alphaBase?.gojiberry) throw new Error("Missing alpha-phone fixture");
  const fakeKey = "A".repeat(43);
  const fakeHash = "b".repeat(64);
  const fakeEnvelope = {
    format: "autogtm-cf-e2e/v1" as const,
    projectId: "alpha-phone",
    schemaVersion: "autogtm-shared-state/v2" as const,
    version: 1,
    iv: "C".repeat(16),
    ciphertext: "D".repeat(32),
    tag: "E".repeat(22),
    sealedAt: 1_798_200_000_000,
    envelopeSha256: "f".repeat(64),
  };
  const calls: string[] = [];
  let importable = true;
  const client: ConsoleClient = {
    loadBootstrap: () => Promise.resolve(fixtures.bootstrap),
    loadProduct: () => Promise.resolve(alphaBase),
    loadConnections: () => Promise.resolve({ connections: fixtures.bootstrap.connections, suppressions: [] }),
    approveDraft: () => Promise.reject(new Error("unused")),
    rejectDraft: () => Promise.reject(new Error("unused")),
    pauseProduct: () => Promise.reject(new Error("unused")),
    resumeProduct: () => Promise.reject(new Error("unused")),
    lockdownWorkspace: () => Promise.reject(new Error("unused")),
    unlockWorkspace: () => Promise.reject(new Error("unused")),
    approveMetaTriage: () => Promise.reject(new Error("unused")),
    dismissMetaTriage: () => Promise.reject(new Error("unused")),
    generateMetaHandoffLink: () => Promise.reject(new Error("unused")),
    loadMeetings: () =>
      Promise.resolve({ ok: true, armed: false, autoSend: false, liveSends: 0, meetings: [] }),
    initCloudSync: (input) => {
      calls.push(`init:${input?.projectId ?? ""}`);
      return Promise.resolve({
        op: "init",
        ok: true,
        format: "autogtm-cf-e2e/v1",
        projectId: input?.projectId ?? "alpha-phone",
        secretKey: fakeKey,
        authToken: "G".repeat(43),
        authTokenHash: fakeHash,
        armed: false,
        autoSend: false,
        liveSends: 0,
        sends: 0,
        zeroKnowledgeVerified: true,
        zeroSecretsVerified: true,
        nubsPersonalExcluded: true,
        warning: "Share via 1Password",
      });
    },
    sealCloudSync: (input) => {
      calls.push(`seal:${input.projectId}:v${input.version ?? 1}`);
      return Promise.resolve({
        op: "seal",
        ok: true,
        format: "autogtm-cf-e2e/v1",
        projectId: input.projectId,
        version: input.version ?? 1,
        simulated: true,
        armed: false,
        autoSend: false,
        liveSends: 0,
        sends: 0,
        zeroKnowledgeVerified: true,
        zeroSecretsVerified: true,
        nubsPersonalExcluded: true,
        authToken: "G".repeat(43),
        authTokenHash: fakeHash,
        snapshotDigest: "a".repeat(64),
        plaintextBytes: 512,
        envelopeBytes: 768,
        envelope: fakeEnvelope,
      });
    },
    openCloudSync: (input) => {
      calls.push(`open:${input.dryRun ? "dry" : "apply"}`);
      return Promise.resolve({
        op: "open",
        ok: true,
        dryRun: Boolean(input.dryRun),
        imported: !input.dryRun,
        format: "autogtm-cf-e2e/v1",
        projectId: "alpha-phone",
        schemaVersion: "autogtm-shared-state/v2",
        version: 1,
        sealedAt: 1_798_200_000_000,
        exportedAt: 1_798_200_000_000,
        simulated: true,
        envelopeSha256: fakeEnvelope.envelopeSha256,
        snapshotDigest: "a".repeat(64),
        authTokenHash: fakeHash,
        armed: false,
        autoSend: false,
        liveSends: 0,
        sends: 0,
        zeroKnowledgeVerified: true,
        zeroSecretsVerified: true,
        nubsPersonalExcluded: true,
        summary: {
          projectsTotal: 1,
          projectName: "Alpha Phone",
          signalsCount: 3,
          enrichmentsCount: 1,
          wavesCount: 1,
          warmTouchesCount: 1,
          contentQueueCount: 2,
          accountRosterCount: 4,
          suppressionsCount: 0,
        },
        ...(input.dryRun ? { importable } : { importResult: { projectsTotal: 1, projectsCreated: 0, signalsImported: 0, enrichmentsImported: 0,
          wavesImported: 0, warmTouchesImported: 0, contentImported: 0, suppressionsImported: 0 } }),
      });
    },
  };

  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  mounted.push({ container, root });
  root.render(<OperatorConsole initialBootstrap={fixtures.bootstrap} initialProduct={alphaBase} client={client} />);

  const workspaceNav = page.getByRole("navigation", { name: "Workspace" });
  await workspaceNav.getByRole("button", { name: /^Agent & Sync\b/u }).click();

  const syncCard = page.getByRole("region", { name: "Permissionless Encrypted Team Sync" });
  await expect.element(syncCard).toBeVisible();
  await expect.element(syncCard.getByText("nubs-personal is permanently excluded")).toBeVisible();

  await syncCard.getByRole("button", { name: "Generate Share Key" }).click();
  expect(calls).toContain("init:alpha-phone");
  await expect.element(syncCard.getByText(`Auth Token SHA-256: ${fakeHash}`)).toBeVisible();

  await syncCard.getByRole("button", { name: "Seal Encrypted Envelope" }).click();
  expect(calls).toContain("seal:alpha-phone:v1");
  await expect.element(syncCard.getByRole("button", { name: "Copy Envelope" })).toBeVisible();

  await syncCard.getByRole("textbox", { name: "Encrypted sync envelope payload" }).fill(JSON.stringify(fakeEnvelope));
  await syncCard.getByRole("button", { name: "Verify Envelope (Dry-Run)" }).click();
  expect(calls).toContain("open:dry");
  await expect.element(syncCard.getByText(/Dry-run verified alpha-phone v1/u)).toBeVisible();
  await expect.element(syncCard.getByText(/ready to import/u)).toBeVisible();
  await expect.element(syncCard.getByText(/^Import works only in a fresh ledger/u)).toBeVisible();

  await syncCard.getByRole("button", { name: "Open & Import Encrypted" }).click();
  await expect.element(syncCard.getByText("Verified alpha-phone v1. This ledger already matches, so nothing was imported.")).toBeVisible();

  const stored = { version: 3 };
  const expected: (string | null)[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => {
    if (init?.method !== "PUT") return Promise.resolve(Response.json({ ok: true, envelope: { ...fakeEnvelope, version: stored.version } }));
    expected.push(new Headers(init.headers).get("X-Expected-Version"));
    return Promise.resolve(expected.at(-1) === String(stored.version) ? Response.json({ ok: true })
      : Response.json({ ok: false, error: "Optimistic concurrency version conflict" }, { status: 409 }));
  });
  const version = syncCard.getByRole("textbox", { name: "Encrypted sync version" });
  const push = syncCard.getByRole("button", { name: "Push to Worker" });
  await syncCard.getByRole("textbox", { name: "Self-hosted Worker URL" }).fill("https://sync.example.test");
  await version.fill("7");
  await push.click();
  await expect.element(syncCard.getByText("Optimistic concurrency version conflict. Pull from the Worker, then push the next version.")).toBeVisible();
  importable = false;
  await syncCard.getByRole("button", { name: "Pull from Worker" }).click();
  await expect.element(syncCard.getByText(/this ledger differs, so import it into a fresh ledger/u)).toBeVisible();
  await version.fill("4");
  await push.click();
  await expect.element(syncCard.getByText(/^Pushed encrypted envelope for alpha-phone to Worker/u)).toBeVisible();
  await expect.element(version).toHaveValue("5");
  await version.fill("9");
  await push.click();
  await expect.element(syncCard.getByText(/version conflict/u)).toBeVisible();
  expect(expected).toEqual(["0", "3", "4"]);

  const hash = syncCard.getByText(`Auth Token SHA-256: ${fakeHash}`);
  await expect.element(hash).toBeVisible();
  await syncCard.getByLabelText("Encrypted sync Secret Key").fill("B".repeat(43));
  await expect.element(hash).not.toBeInTheDocument();
  await syncCard.getByRole("button", { name: "Seal Encrypted Envelope" }).click();
  await expect.element(hash).toBeVisible();
  await syncCard.getByRole("textbox", { name: "Encrypted sync Project ID" }).fill("other-project");
  await expect.element(hash).not.toBeInTheDocument();

  await syncCard.getByRole("textbox", { name: "Encrypted sync Project ID" }).fill("nubs-personal");
  await expect.element(syncCard.getByRole("alert")).toBeVisible();
  await expect.element(syncCard.getByRole("button", { name: "Seal Encrypted Envelope" })).toBeDisabled();
});
