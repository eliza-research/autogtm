import { Layer, ManagedRuntime } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { page } from "vitest/browser";
import { ready } from "../gen/app.react.ts";
import { view } from "../src/browse.vibe";
import { ConsoleRoot } from "../src/console/ConsoleRoot.tsx";
import { OpeningHq, ProjectLibrary } from "../src/console/ProjectLibrary.tsx";
import { ProjectSharing } from "../src/console/ProjectSharing.tsx";
import { type SharingProject } from "../src/console/sharing.ts";
import { OperatorConsole } from "../src/console/OperatorConsole.tsx";
import {
  type ConsoleBootstrap,
  type ConsoleClient,
  type ConsoleMutationResponse,
  type CuaPlatform,
  type MetaCuaSnapshot,
  type ProductDetail,
} from "../src/console/types.ts";

const mounted: { container: HTMLDivElement; root: Root }[] = [];

afterEach(() => {
  for (const { container, root } of mounted.splice(0)) {
    root.unmount();
    container.remove();
  }
});

function makeFixtureData() {
  const networkTasks = Array.from({ length: 64 }, (_, index) => ({
    id: `net-task-${index + 1}`,
    audienceId: "nyc-short-form-video",
    campaign: "nyc-short-form-video",
    role: "Video producer",
    title: `Network pilot task ${index + 1}`,
    channel: "youtube",
    dependsOn: index === 0 ? [] : [`net-task-${index}`],
    status: index === 0 ? "available" : "waiting",
    agent: null,
    deliverables: ["cut-plan"],
    metrics: ["completion-rate"],
  }));

  const alphaTasks = Array.from({ length: 55 }, (_, index) => ({
    id: `alpha-task-${index + 1}`,
    audienceId: "enterprise-cisos",
    campaign: "alpha-enterprise",
    role: "Sales lead",
    title: `Alpha enterprise task ${index + 1}`,
    channel: "email",
    dependsOn: [],
    status: index === 0 ? "available" : "waiting",
    agent: null,
    deliverables: ["account-play"],
    metrics: ["qualified-meetings"],
  }));

  const providers = [
    "apollo", "email", "linkedin", "x", "instagram", "facebook",
    "threads", "bluesky", "tiktok", "youtube", "pinterest", "mastodon",
    "discord", "telegram", "slack", "reddit", "luma", "eventbrite",
  ].map((provider, index) => ({
    provider,
    checks: [
      {
        use: provider === "email" ? "Gmail" : "Publishing",
        state: index === 0 ? ("configured" as const) : ("missing" as const),
        settings: [
          {
            key: `AUTOGTM_${provider.toUpperCase()}_TOKEN`,
            state: index === 0 ? ("configured" as const) : ("missing" as const),
          },
        ],
        review: `Review ${provider} permissions separately.`,
      },
    ],
  }));

  const suppressions = [
    { key: "a".repeat(64), at: 1797700500000, reason: "stop", personalOnly: false },
  ];

  const cuaPlatforms: readonly CuaPlatform[] = ["x", "instagram", "tiktok", "linkedin", "partiful", "reddit"];
  const networkMetaCua: MetaCuaSnapshot = {
    productId: "the-network-nyc-pilot",
    autoSend: false,
    zeroPiiVerified: true,
    triageCounts: {
      total: 4,
      pendingApproval: 2,
      approved: 0,
      dismissed: 0,
      blockedSuppressed: 1,
      blockedMinor: 1,
      noReplyNeeded: 0,
    },
    triageItems: [
      {
        id: "triage-nyc-x-1",
        externalId: "x-mention-1",
        platform: "x",
        sourceType: "api",
        eventKind: "mention",
        authorHash: "c".repeat(64),
        city: "nyc",
        door: "ntwrk",
        doorDomain: "ntwrk.party",
        campaignId: "the-network-v1-ntwrk-nyc-sf",
        threadUrl: "https://x.com/curious/status/1900000001",
        contactId: null,
        observedAt: 1797700590000,
        ingestedAt: 1797700591000,
        classification: "positive",
        status: "pending_approval",
        privacyRedacted: false,
        inboundTextHash: "d".repeat(64),
        redactedSnippet: "Inbound mention (positive) on x · NYC / ntwrk.party · hash dddddddd…dddd",
        handoffWebUrl: "https://ntwrk.party/join?utm_source=x&city=nyc&door=ntwrk",
        handoffSmsUrl: "sms:+18087881821?body=Hey%20NYC",
        draftReply: "Love that you're down — ntwrk.party is open live in NYC. Join in 1 tap at https://ntwrk.party/join?utm_source=x&city=nyc&door=ntwrk or text +18087881821 directly.",
        draftFingerprint: "e".repeat(64),
        autoSend: false,
        requiresHumanApproval: true,
        approvedBy: null,
        approvedAt: null,
        dismissedBy: null,
        dismissedAt: null,
        actionId: null,
      },
      {
        id: "triage-nyc-rd-2",
        externalId: "rd-reply-2",
        platform: "reddit",
        sourceType: "cua_observation",
        eventKind: "reply",
        authorHash: "9".repeat(64),
        city: "nyc",
        door: "career",
        doorDomain: "peon.biz",
        campaignId: "the-network-v1-career-nyc-sf",
        threadUrl: null,
        contactId: null,
        observedAt: 1797700580000,
        ingestedAt: 1797700581000,
        classification: "neutral",
        status: "pending_approval",
        privacyRedacted: true,
        inboundTextHash: "8".repeat(64),
        redactedSnippet: "Inbound reply (neutral) on reddit · NYC / peon.biz · [PII redacted & SHA-256 hashed 88888888…8888]",
        handoffWebUrl: "https://peon.biz/join?utm_source=reddit&city=nyc&door=career",
        handoffSmsUrl: "sms:+18087881821?body=Hey%20career",
        draftReply: "Happy to share details — join at https://peon.biz/join?utm_source=reddit&city=nyc&door=career or text +18087881821.",
        draftFingerprint: "7".repeat(64),
        autoSend: false,
        requiresHumanApproval: true,
        approvedBy: null,
        approvedAt: null,
        dismissedBy: null,
        dismissedAt: null,
        actionId: null,
      },
    ],
    skills: cuaPlatforms.map((platform) => ({
      platform,
      version: 1,
      path: `.agents/skills/cua/${platform}.md`,
      sha256: "1".repeat(64),
      defaultSurface: "browser",
      surfaces: platform === "x" ? ["browser", "mac-app", "iphone-mirroring"] : ["browser", "iphone-mirroring"],
      driverBySurface: { browser: "chrome-devtools", "iphone-mirroring": "lcu", "mac-app": "lcu" },
      targetUrls: { post: `https://${platform}.example/post` },
      allowedHosts: [`${platform}.example`],
      hourlyLimit: platform === "x" ? 3 : 2,
      dailyLimit: platform === "x" ? 10 : 6,
      minIntervalSeconds: 900,
      mediaMaxBytes: 16252928,
      safetyGatesVerified: true,
      hourlyUsed: 0,
      dailyUsed: 0,
      completedRuns: 0,
      pausedRuns: 0,
      lastRunAt: null,
      browserProfile: {
        productId: "the-network-nyc-pilot",
        platform,
        accountId: platform === "x" ? "x-main" : null,
        profileId: `cua-the-network-nyc-pilot-${platform}-a1b2c3d4e5f6`,
        profileDir: `/Users/nubs/.cache/autogtm-nubs-ready/rehearsal.sqlite.profiles/cua-${platform}`,
        expectedAccount: platform === "x" ? "x-main" : null,
        expectedHandle: platform === "x" ? "ntwrk-x" : null,
        singleAccountRequired: true,
        isolatedPerProduct: true,
        isolationScope: "product-platform-account",
        initialized: platform === "x",
        profileDigest: "2".repeat(64),
        status: platform === "x" ? "bound" : "unconfigured",
        source: "engine",
      },
    })),
    cuaOutcomes: [],
    profileIsolation: {
      isolatedPerProduct: true,
      singleAccountRequired: true,
      isolationScope: "product-platform-account",
      profileRoot: "/Users/nubs/.cache/autogtm-nubs-ready/rehearsal.sqlite.profiles",
      boundCount: 1,
      missingPlatforms: ["instagram", "tiktok", "linkedin", "partiful", "reddit"],
      source: "engine",
    },
    supplyDeficits: {
      syncedAt: 1797700550000,
      kFloor: 5,
      digest: "5".repeat(64),
      cohorts: [
        {
          city: "New York",
          door: "friendship",
          siteDomain: "friends.help",
          priority: "high",
          deficitScore: 78,
          activeAdults: 24,
          waitingAdults: 11,
          openTicketCount: 8,
          topTags: ["run-club", "supper-club"],
        },
      ],
    },
    scoutRuns: [],
    defaultHandoffPreview: {
      door: "ntwrk",
      domain: "ntwrk.party",
      city: "nyc",
      platform: "x",
      campaignId: "the-network-nyc-pilot-ntwrk-nyc",
      webUrl: "https://ntwrk.party/join?utm_source=x&city=nyc&door=ntwrk",
      smsNumber: "+18087881821",
      smsUrl: "sms:+18087881821?body=Hey%20NYC",
      prefillText: "Hey! Coming from x in NYC for ntwrk — 18+ ready to join.",
      zeroPiiVerified: true,
      linkDigest: "6".repeat(64),
    },
  };

  const networkDetail: ProductDetail = {
    productId: "the-network-nyc-pilot",
    name: "The Network NYC Pilot",
    url: "https://ntwrk.party",
    description: "Invitation-only NYC pilot for slop.date and The Network hub.",
    audience: "Committed NYC adults",
    motion: "NYC pilot enrollment or partner confirmation",
    goals: ["Enroll 40-75 committed NYC adults"],
    markets: ["New York City"],
    channels: ["youtube", "tiktok", "instagram", "x"],
    exclusions: ["Minors (under 18)", "Scraped or shadow non-member profiles"],
    paused: false,
    armed: false,
    limits: { turns: 60, sends: 0, perTask: 0, daily: 0, monthly: 0, armed: false },
    lockdown: null,
    mode: { simulated: true, principal: "simulation", time: 0 },
    asOf: "2026-12-19T17:17:21.931Z",
    totals: {
      sent: 0, delivered: 0, replies: 0, positive: 0, stopped: 1,
      revenueCents: 0, committedCents: 0, fundedCents: 0, acquisitions: 0,
    },
    audiences: [
      {
        id: "nyc-short-form-video",
        audience: "NYC 21-38 adults discovering slop.date",
        campaign: "nyc-short-form-video",
        hypothesis: "Anti-slop A/B vertical videos drive opt-in requests.",
        channels: ["youtube", "tiktok", "instagram", "x"],
        successMetric: "signup",
        goal: "signup",
        successes: 0, delivered: 0, replies: 0, positive: 0, bounced: 0, ambiguousReplies: 0,
      },
    ],
    tasks: networkTasks,
    drafts: [
      {
        id: "nyc-match-shorts",
        fingerprint: "2d06a46aa5f05869055524aaa77d028f09f7ebd0f15de66931779cd626e8b4f1",
        phase: "Draft",
        attempts: 0,
        created: 1797700604050,
        reviewedBy: null,
        verifiedAt: null,
        result: null,
        receipt: null,
        erased: false,
        packet: {
          id: "nyc-match-shorts",
          accountId: "youtube",
          channel: "youtube",
          kind: "post",
          body: "Cold Open pilot cut A adapted for The Network NYC opt-in pilot (ntwrk.party).",
          subject: "What happens when an agent runs the intro",
          target: "unlisted",
          contactId: null,
          source: "https://ntwrk.party",
          campaign: "nyc-short-form-video",
          rights: "Rehearsal only. Original Cold Open synthetic film cleared for NYC pilot testing.",
          review: "Checked 9:16 720x1280 framing and captions.",
          asset: "cold-open-02-match-a",
          assetHash: "e8016d6a4dd6d8e808a4b4aa756cde1bbba6444f2f2f55ff9fe394d39d9eb3cc",
          videoUrl: null,
          imageUrl: null,
          privacy: "unlisted",
          madeForKids: false,
          synthetic: true,
          original: null,
          provider: true,
          sender: "ntwrk-youtube",
          dueAt: null,
          amountCents: null,
        },
        execution: { method: "Emulated social post", proof: "Awaiting release" },
        channelRule: "Hold for false visual claims or unlicensed assets.",
      },
      {
        id: "nyc-match-x-video",
        fingerprint: "19ecbc02d34f4dcebca6c8ef8ff4676837a337443ab7801ffa748e73787a9283",
        phase: "Draft",
        attempts: 0,
        created: 1797700640113,
        reviewedBy: null,
        verifiedAt: null,
        result: null,
        receipt: null,
        erased: false,
        packet: {
          id: "nyc-match-x-video",
          accountId: "x",
          channel: "x",
          kind: "post",
          body: "No swipe decks, no scraped profiles. Opt-in NYC introductions start this month.",
          subject: null,
          target: "public",
          contactId: null,
          source: "https://ntwrk.party",
          campaign: "nyc-short-form-video",
          rights: "Rehearsal only.",
          review: "Checked bytes and digest.",
          asset: "cold-open-02-match-a",
          assetHash: "e8016d6a4dd6d8e808a4b4aa756cde1bbba6444f2f2f55ff9fe394d39d9eb3cc",
          videoUrl: null,
          imageUrl: null,
          privacy: null,
          madeForKids: null,
          synthetic: null,
          original: true,
          provider: true,
          sender: "ntwrk-x",
          dueAt: null,
          amountCents: null,
        },
        execution: { method: "Emulated social post", proof: "Awaiting release" },
        channelRule: "No website scripting, bulk mentions, or repeated messages.",
      },
    ],
    assets: [
      {
        id: "cold-open-02-match-a",
        productId: "the-network-nyc-pilot",
        digest: "e8016d6a4dd6d8e808a4b4aa756cde1bbba6444f2f2f55ff9fe394d39d9eb3cc",
        format: "video/mp4",
        description: "Cold Open pilot 02 (match cut A, transcoded <=16 MiB)",
        created: 1797700557926,
        stage: "VideoQa",
        safetyLintPass: true,
        qaApproved: true,
        qaApprovedAt: 1797700560893,
        showsPerson: null,
        release: null,
        lintEvidence: "Whisper ASR timing + synthetic-voice disclosure checked",
        qaEvidence: "Reviewed in local Cold Open screening room",
        evidence: "Reviewed in local Cold Open screening room",
        updated: 1797700560893,
        streamAvailable: true,
        fileBytes: 2919886,
        streamUrl: "/api/console/products/the-network-nyc-pilot/assets/cold-open-02-match-a/stream",
        gates: [
          { stage: "VideoScript", label: "VideoScript", passed: true, at: 1797700559000, evidence: "Script reviewed" },
          { stage: "VideoVoiceRender", label: "VideoVoiceRender", passed: true, at: 1797700560000, evidence: "Whisper ASR lint passed" },
          { stage: "VideoQa", label: "VideoQa", passed: true, at: 1797700560893, evidence: "Screening room QA approved" },
        ],
        linkedDraftIds: ["nyc-match-shorts", "nyc-match-x-video"],
      },
    ],
    accounts: [
      {
        id: "youtube",
        channel: "youtube",
        sender: "ntwrk-youtube",
        status: "ready",
        dailyCap: 4,
        warmupDay: 4,
        risk: 0,
        linkFree: true,
        suspended: false,
        takeover: false,
        providerId: "UCabcdefghijklmnopqrstuv",
      },
      {
        id: "x-main",
        channel: "x",
        sender: "ntwrk-x",
        status: "ready",
        dailyCap: 10,
        warmupDay: 14,
        risk: 0,
        linkFree: false,
        suspended: false,
        takeover: false,
        providerId: null,
      },
    ],
    alerts: [],
    optOuts: [],
    suppressions,
    channelRules: { youtube: "Hold for false visual claims or unlicensed assets." },
    metaCua: networkMetaCua,
  };

  const alphaDetail: ProductDetail = {
    ...networkDetail,
    productId: "alpha-enterprise-binary-test",
    name: "Alpha Phone Enterprise Binary Test",
    url: "https://alphaphone.dev",
    description: "30-day binary enterprise customer validation for Alpha Phone Enterprise Edition.",
    audience: "Enterprise CISOs and mobile platform leads",
    tasks: alphaTasks,
    drafts: [],
    assets: ["still-on-disk", "still-missing"].map((id) => ({
      ...networkDetail.assets[0],
      id,
      productId: "alpha-enterprise-binary-test",
      format: "image/png",
      description: `Hero ${id}`,
      streamAvailable: id === "still-on-disk",
      fileBytes: id === "still-on-disk" ? 19 : null,
      streamUrl: `/api/console/products/alpha-enterprise-binary-test/assets/${id}/stream`,
      linkedDraftIds: [],
    })),
    accounts: [],
    audiences: [
      {
        id: "enterprise-cisos",
        audience: "Enterprise security and device leaders",
        campaign: "alpha-enterprise",
        hypothesis: "On-device MIT launcher lowers compliance approval friction.",
        channels: ["sales", "email", "linkedin"],
        successMetric: "meeting",
        goal: "meeting",
        successes: 0, delivered: 0, replies: 0, positive: 0, bounced: 0, ambiguousReplies: 0,
      },
    ],
  };

  const bootstrap: ConsoleBootstrap = {
    enabled: true,
    dbPath: "/Users/nubs/.cache/autogtm-nubs-ready/rehearsal.sqlite",
    mediaDir: "/Users/nubs/.cache/autogtm-nubs-ready/media",
    mode: { simulated: true, principal: "simulation", time: 0 },
    lockdown: null,
    portfolio: {
      asOf: "2026-12-19T17:17:21.016Z",
      simulated: true,
      selection: "all",
      counts: { products: 2, paused: 0, safety: 0, receipts: 0 },
      rows: [
        {
          product: "the-network-nyc-pilot",
          motion: "custom",
          paused: false,
          locked: false,
          priority: 4,
          pending: 9,
          safety: 0,
          receipts: 0,
          next: { group: "publishing", summary: "Inspect exact drafts privately.", reason: "draft-review" },
          tasks: { ready: 0, total: 64 },
          pipeline: { open: 0, achieved: 0, lost: 0, incompleteHistory: 0 },
          outreach: { delivered: 0, replies: 0, measuredResponseBps: null, positive: 0, ambiguousReplies: 0 },
          finance: { measuredSpendCents: null, unmeasuredPlacements: 0, budgetExposureCents: 0, revenueCents: 0, committedCents: 0, fundedCents: 0 },
        },
        {
          product: "alpha-enterprise-binary-test",
          motion: "custom",
          paused: false,
          locked: false,
          priority: 5,
          pending: 5,
          safety: 0,
          receipts: 0,
          next: { group: "agents", summary: "Inspect available tasks.", reason: "available" },
          tasks: { ready: 0, total: 55 },
          pipeline: { open: 0, achieved: 0, lost: 0, incompleteHistory: 0 },
          outreach: { delivered: 0, replies: 0, measuredResponseBps: null, positive: 0, ambiguousReplies: 0 },
          finance: { measuredSpendCents: null, unmeasuredPlacements: 0, budgetExposureCents: 0, revenueCents: 0, committedCents: 0, fundedCents: 0 },
        },
      ],
    },
    connections: {
      scope: "local-settings-only",
      providerReads: 0,
      workspaceOpened: false,
      authorizesRelease: false,
      limits: "Presence alone cannot establish token validity.",
      providers,
    },
    suppressions,
    defaultProductId: "the-network-nyc-pilot",
  };

  return { bootstrap, details: { "the-network-nyc-pilot": networkDetail, "alpha-enterprise-binary-test": alphaDetail } };
}

// spec/app/index.md, "Story: Browse the workspace"
it("renders operator safety banner, switches products, approves/rejects drafts, screens videos, and opens connections drawer", { timeout: 120_000 }, async () => {
  const fixtures = makeFixtureData();
  const state = {
    bootstrap: fixtures.bootstrap,
    details: { ...fixtures.details },
    calls: [] as string[],
  };

  const client: ConsoleClient = {
    loadBootstrap: () => Promise.resolve(state.bootstrap),
    loadProduct: (productId) => {
      const found = productId === "alpha-enterprise-binary-test"
        ? state.details["alpha-enterprise-binary-test"]
        : state.details["the-network-nyc-pilot"];
      return Promise.resolve(found);
    },
    loadConnections: () => Promise.resolve({
      connections: state.bootstrap.connections,
      suppressions: state.bootstrap.suppressions,
    }),
    approveDraft: (productId, actionId, fingerprint, reviewer) => {
      state.calls.push(`approve:${productId}:${actionId}:${fingerprint}:${reviewer}`);
      const current = state.details["the-network-nyc-pilot"];
      const updated: ProductDetail = {
        ...current,
        drafts: current.drafts.map((item) =>
          item.id === actionId ? { ...item, phase: "Approved", reviewedBy: reviewer } : item,
        ),
      };
      state.details["the-network-nyc-pilot"] = updated;
      const result: ConsoleMutationResponse = {
        ok: true,
        action: "approve",
        productId,
        detail: updated,
        portfolio: state.bootstrap.portfolio,
        lockdown: state.bootstrap.lockdown,
      };
      return Promise.resolve(result);
    },
    rejectDraft: (productId, actionId, fingerprint, reviewer, reason) => {
      state.calls.push(`reject:${productId}:${actionId}:${fingerprint}:${reviewer}:${reason}`);
      const current = state.details["the-network-nyc-pilot"];
      const updated: ProductDetail = {
        ...current,
        drafts: current.drafts.map((item) =>
          item.id === actionId ? { ...item, phase: "Cancelled", result: reason } : item,
        ),
      };
      state.details["the-network-nyc-pilot"] = updated;
      return Promise.resolve({
        ok: true,
        action: "reject",
        productId,
        detail: updated,
        portfolio: state.bootstrap.portfolio,
        lockdown: state.bootstrap.lockdown,
      });
    },
    pauseProduct: (productId, reason) => {
      state.calls.push(`pause:${productId}:${reason}`);
      const current = state.details["the-network-nyc-pilot"];
      const updated: ProductDetail = { ...current, paused: true };
      state.details["the-network-nyc-pilot"] = updated;
      return Promise.resolve({
        ok: true,
        action: "pause",
        productId,
        detail: updated,
        portfolio: {
          ...state.bootstrap.portfolio,
          counts: { ...state.bootstrap.portfolio.counts, paused: 1 },
          rows: state.bootstrap.portfolio.rows.map((row) =>
            row.product === productId ? { ...row, paused: true } : row,
          ),
        },
        lockdown: state.bootstrap.lockdown,
      });
    },
    resumeProduct: (productId) => Promise.resolve({
      ok: true,
      action: "resume",
      productId,
      detail: { ...state.details["the-network-nyc-pilot"], paused: false },
      portfolio: state.bootstrap.portfolio,
      lockdown: state.bootstrap.lockdown,
    }),
    lockdownWorkspace: (reason, reviewer, productId = "the-network-nyc-pilot") => {
      state.calls.push(`lockdown:${reviewer}:${reason}`);
      const lockdown = { locked: true, reviewer, at: 1797700700000, reasonDigest: "b".repeat(64) };
      state.bootstrap = { ...state.bootstrap, lockdown };
      return Promise.resolve({
        ok: true,
        action: "lockdown",
        productId,
        detail: { ...state.details[productId as keyof typeof state.details], lockdown },
        portfolio: state.bootstrap.portfolio,
        lockdown,
      });
    },
    unlockWorkspace: (_reason, _reviewer, productId = "the-network-nyc-pilot") => Promise.resolve({
      ok: true,
      action: "unlock",
      productId,
      detail: state.details[productId as keyof typeof state.details],
      portfolio: state.bootstrap.portfolio,
      lockdown: null,
    }),
    approveMetaTriage: (productId, triageId, input) => {
      state.calls.push(`meta-approve:${productId}:${triageId}:${input.draftFingerprint}:${String(input.createAction)}`);
      const current = state.details["the-network-nyc-pilot"];
      const prevMeta = current.metaCua;
      const updatedMeta = prevMeta
        ? {
            ...prevMeta,
            triageCounts: {
              ...prevMeta.triageCounts,
              pendingApproval: Math.max(0, prevMeta.triageCounts.pendingApproval - 1),
              approved: prevMeta.triageCounts.approved + 1,
            },
            triageItems: prevMeta.triageItems.map((item) =>
              item.id === triageId
                ? { ...item, status: "approved" as const, approvedBy: input.reviewer, actionId: "meta-reply-101" }
                : item,
            ),
          }
        : undefined;
      const updated: ProductDetail = { ...current, metaCua: updatedMeta };
      state.details["the-network-nyc-pilot"] = updated;
      return Promise.resolve({
        ok: true,
        action: "triage-approve",
        productId,
        triageId,
        autoSend: false,
        createdActionId: input.createAction ? "meta-reply-101" : null,
        detail: updated,
        portfolio: state.bootstrap.portfolio,
        lockdown: state.bootstrap.lockdown,
      });
    },
    dismissMetaTriage: (productId, triageId, input) => {
      state.calls.push(`meta-dismiss:${productId}:${triageId}:${input.draftFingerprint}:${String(input.suppressAuthor)}`);
      const current = state.details["the-network-nyc-pilot"];
      const prevMeta = current.metaCua;
      const nextSuppressions = input.suppressAuthor
        ? [
            ...current.suppressions,
            { key: "9".repeat(64), at: 1797700710000, reason: input.reason ?? "dismissed", personalOnly: false },
          ]
        : current.suppressions;
      const updatedMeta = prevMeta
        ? {
            ...prevMeta,
            triageCounts: {
              ...prevMeta.triageCounts,
              pendingApproval: Math.max(0, prevMeta.triageCounts.pendingApproval - 1),
              dismissed: prevMeta.triageCounts.dismissed + 1,
            },
            triageItems: prevMeta.triageItems.map((item) =>
              item.id === triageId
                ? { ...item, status: "dismissed" as const, dismissedBy: input.reviewer }
                : item,
            ),
          }
        : undefined;
      const updated: ProductDetail = { ...current, suppressions: nextSuppressions, metaCua: updatedMeta };
      state.details["the-network-nyc-pilot"] = updated;
      return Promise.resolve({
        ok: true,
        action: "triage-dismiss",
        productId,
        triageId,
        autoSend: false,
        suppressed: Boolean(input.suppressAuthor),
        detail: updated,
        portfolio: state.bootstrap.portfolio,
        lockdown: state.bootstrap.lockdown,
      });
    },
    generateMetaHandoffLink: (productId, input) => {
      state.calls.push(`meta-handoff:${productId}:${input.door}:${input.city}:${input.platform}`);
      const domains = { ntwrk: "ntwrk.party", friendship: "friends.help", love: "slop.date", career: "peon.biz" };
      const domain = domains[input.door];
      return Promise.resolve({
        ok: true,
        autoSend: false,
        productId,
        link: {
          door: input.door,
          domain,
          city: input.city,
          platform: input.platform,
          campaignId: `${productId}-${input.door}-${input.city}`,
          webUrl: `https://${domain}/join?utm_source=${input.platform}&city=${input.city}&door=${input.door}`,
          smsNumber: "+18087881821",
          smsUrl: `sms:+18087881821?body=Hey%20${input.city}`,
          prefillText: `Hey! Coming from ${input.platform} in ${input.city.toUpperCase()} for ${input.door} — 18+ ready to join.`,
          zeroPiiVerified: true,
          linkDigest: "4".repeat(64),
        },
      });
    },
  };

  const runtime = ManagedRuntime.make(Layer.provide(view, KeyValueStore.layerMemory));
  onTestFinished(() => runtime.dispose());
  await ready(runtime);
  const consoleTitle = "Operator Console (Simulation) · AutoGTM";
  document.title = consoleTitle;
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  mounted.push({ container, root });
  root.render(
    <ConsoleRoot
      runtime={runtime}
      client={client}
      initialBootstrap={null}
      initialProduct={null}
      bootError="Cannot read the selected ledger"
    />,
  );
  await expect.element(page.getByRole("alert")).toHaveTextContent("Cannot read the selected ledger");
  const retry = page.getByRole("button", { name: "Try again" });
  await expect.element(retry).toBeVisible();
  await expect.element(retry).toHaveAttribute("data-story", 'spec/app/index.md, "Story: Browse the workspace"');
  await expect.element(retry).toHaveAttribute("data-quint", "open");
  await expect.element(page.getByRole("main", { name: "Workspace overview" })).not.toBeInTheDocument();
  root.render(
    <ConsoleRoot
      runtime={runtime}
      client={client}
      initialBootstrap={state.bootstrap}
      initialProduct={state.details["the-network-nyc-pilot"]}
      bootError={null}
    />,
  );

  const library = page.getByRole("link", { name: "Project library" });
  await expect.element(library).toHaveAttribute("data-story", 'spec/app/index.md, "Story: Browse the workspace"');
  await expect.element(library).toHaveAttribute("data-quint", "open");
  await expect.element(library).toHaveAttribute("href", "?library=the-network-nyc-pilot");
  await expect.element(page.getByText("SIMULATION — 0 LIVE SENDS")).toBeVisible();
  await expect.element(page.getByText("DEMO / REHEARSAL LEDGER — NOT LIVE")).toBeVisible();
  expect(document.querySelectorAll("main").length).toBe(1);
  await expect.element(page.getByText("2d06a46aa5f05869055524aaa77d028f09f7ebd0f15de66931779cd626e8b4f1")).toBeVisible();

  await page.getByRole("button", { name: "Approve Draft as nubs-operator" }).click();
  await expect.element(page.getByText(/Approved nyc-match-shorts/u)).toBeVisible();
  expect(state.calls[0]).toContain("2d06a46aa5f05869055524aaa77d028f09f7ebd0f15de66931779cd626e8b4f1");

  await page.getByRole("button", { name: /nyc-match-x-video/u }).click();
  await page.getByRole("button", { name: "Reject / Hold Draft" }).click();
  await expect.element(page.getByText(/Held \/ cancelled nyc-match-x-video/u)).toBeVisible();

  await page.getByRole("button", { name: /Video Screening \(1\)/u }).click();
  const gatesList = page.getByRole("list");
  await expect.element(gatesList.getByText("VideoScript")).toBeVisible();
  await expect.element(gatesList.getByText("VideoVoiceRender")).toBeVisible();
  await expect.element(gatesList.getByText("VideoQa")).toBeVisible();
  expect(document.querySelectorAll("video[controls]").length).toBe(1);

  await page.getByRole("button", { name: /Connections \(1\/18\)/u }).click();
  await expect.element(page.getByRole("dialog", { name: "Connections and global STOP suppressions" })).toBeVisible();
  await page.getByRole("button", { name: /Global STOP Suppressions \(1\)/u }).click();
  await expect.element(page.getByText("stop", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "Pause Product" }).click();
  await expect.element(page.getByRole("button", { name: "Resume Product" })).toBeVisible();

  await page.getByRole("button", { name: "Global Lockdown" }).click();
  await expect.element(page.getByText("GLOBAL LOCKDOWN")).toBeVisible();

  await page.getByRole("button", { name: "Static Demo" }).click();
  await expect.element(page.getByRole("main", { name: "Workspace overview" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Lift Lockdown" })).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Return to Operator Console" }).click();
  await expect.element(page.getByText("GLOBAL LOCKDOWN")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Lift Lockdown" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Resume Product" })).toBeVisible();
  await expect.element(page.getByRole("main", { name: "Workspace overview" })).not.toBeInTheDocument();
  expect(document.title).toBe(consoleTitle);

  await page.getByRole("button", { name: /Overview & Tasks/u }).click();
  await page.getByLabelText("Filter tasks by audience").selectOptions("nyc-short-form-video");
  await page.getByRole("button", { name: "waiting (63)" }).click();
  await expect.element(page.getByText("Task Queue (63 of 64)")).toBeVisible();

  const alphaHeading = page.getByRole("heading", { name: "Alpha Phone Enterprise Binary Test" });
  const original = location.href;
  try {
    history.replaceState(history.state, "", "?hq=the-network-nyc-pilot&step=targets&segment=nyc-short-form-video");
    await page.getByRole("button", { name: /alpha-enterprise-binary-test/u }).click();
    await expect.element(alphaHeading).toBeVisible();
    expect(location.search).toBe("?hq=alpha-enterprise-binary-test");
  } finally {
    history.replaceState(history.state, "", original);
  }
  await expect.element(page.getByText("Task Queue (55 of 55)")).toBeVisible();
  await expect.element(page.getByLabelText("Filter tasks by audience")).toHaveValue("all");

  await page.getByRole("button", { name: "Lift Lockdown" }).click();
  await expect.element(page.getByText("Workspace lockdown lifted")).toBeVisible();
  await expect.element(alphaHeading).toBeVisible();
  await page.getByRole("button", { name: "Global Lockdown" }).click();
  await expect.element(page.getByText("Global workspace lockdown engaged")).toBeVisible();
  await expect.element(alphaHeading).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Pause Product" })).toBeVisible();

  await page.getByRole("button", { name: /Video Screening \(2\)/u }).click();
  await expect.element(page.getByRole("img", { name: "Hero still-on-disk" })).toBeInTheDocument();
  expect(document.body.textContent.match(/was not found in the ledger media directory/gu)).toHaveLength(1);
  expect(document.querySelectorAll("video").length).toBe(0);
});

// spec/app/index.md, "Story: Browse the workspace"
it("renders the Meta & CUA tab with 6 CUA skills, isolated Chrome profiles, triage approve/STOP, and 1-tap handoff builder", async () => {
  const fixtures = makeFixtureData();
  const state = {
    bootstrap: fixtures.bootstrap,
    details: { ...fixtures.details },
    calls: [] as string[],
  };
  const noopMutation = (productId: string): Promise<ConsoleMutationResponse> =>
    Promise.resolve({
      ok: true,
      action: "noop",
      productId,
      detail: state.details["the-network-nyc-pilot"],
      portfolio: state.bootstrap.portfolio,
      lockdown: state.bootstrap.lockdown,
    });

  const client: ConsoleClient = {
    loadBootstrap: () => Promise.resolve(state.bootstrap),
    loadProduct: (productId) => Promise.resolve(productId === "alpha-enterprise-binary-test"
      ? state.details["alpha-enterprise-binary-test"]
      : state.details["the-network-nyc-pilot"]),
    loadConnections: () => Promise.resolve({
      connections: state.bootstrap.connections,
      suppressions: state.bootstrap.suppressions,
    }),
    approveDraft: (productId) => noopMutation(productId),
    rejectDraft: (productId) => noopMutation(productId),
    pauseProduct: (productId) => noopMutation(productId),
    resumeProduct: (productId) => noopMutation(productId),
    lockdownWorkspace: () => noopMutation("the-network-nyc-pilot"),
    unlockWorkspace: () => noopMutation("the-network-nyc-pilot"),
    approveMetaTriage: (productId, triageId, input) => {
      state.calls.push(`meta-approve:${triageId}:${input.draftFingerprint}:${String(input.createAction)}`);
      const current = state.details["the-network-nyc-pilot"];
      const prevMeta = current.metaCua!;
      const updated: ProductDetail = {
        ...current,
        metaCua: {
          ...prevMeta,
          triageCounts: {
            ...prevMeta.triageCounts,
            pendingApproval: prevMeta.triageCounts.pendingApproval - 1,
            approved: prevMeta.triageCounts.approved + 1,
          },
          triageItems: prevMeta.triageItems.map((item) =>
            item.id === triageId
              ? { ...item, status: "approved", approvedBy: input.reviewer, actionId: "meta-reply-101" }
              : item,
          ),
        },
      };
      state.details["the-network-nyc-pilot"] = updated;
      return Promise.resolve({
        ok: true,
        action: "triage-approve",
        productId,
        triageId,
        autoSend: false,
        createdActionId: "meta-reply-101",
        detail: updated,
        portfolio: state.bootstrap.portfolio,
        lockdown: state.bootstrap.lockdown,
      });
    },
    dismissMetaTriage: (productId, triageId, input) => {
      state.calls.push(`meta-dismiss:${triageId}:${input.draftFingerprint}:${String(input.suppressAuthor)}`);
      const current = state.details["the-network-nyc-pilot"];
      const prevMeta = current.metaCua!;
      const updated: ProductDetail = {
        ...current,
        suppressions: [
          ...current.suppressions,
          { key: "9".repeat(64), at: 1797700710000, reason: input.reason ?? "stop", personalOnly: false },
        ],
        metaCua: {
          ...prevMeta,
          triageCounts: {
            ...prevMeta.triageCounts,
            pendingApproval: prevMeta.triageCounts.pendingApproval - 1,
            dismissed: prevMeta.triageCounts.dismissed + 1,
          },
          triageItems: prevMeta.triageItems.map((item) =>
            item.id === triageId ? { ...item, status: "dismissed", dismissedBy: input.reviewer } : item,
          ),
        },
      };
      state.details["the-network-nyc-pilot"] = updated;
      return Promise.resolve({
        ok: true,
        action: "triage-dismiss",
        productId,
        triageId,
        autoSend: false,
        suppressed: Boolean(input.suppressAuthor),
        detail: updated,
        portfolio: state.bootstrap.portfolio,
        lockdown: state.bootstrap.lockdown,
      });
    },
    generateMetaHandoffLink: (productId, input) => {
      state.calls.push(`meta-handoff:${input.door}:${input.city}:${input.platform}`);
      return Promise.resolve({
        ok: true,
        autoSend: false,
        productId,
        link: {
          door: input.door,
          domain: "slop.date",
          city: input.city,
          platform: input.platform,
          campaignId: `${productId}-${input.door}-${input.city}`,
          webUrl: `https://slop.date/join?utm_source=${input.platform}&city=${input.city}&door=${input.door}`,
          smsNumber: "+18087881821",
          smsUrl: `sms:+18087881821?body=Hey%20${input.city}`,
          prefillText: "Hey! Coming from instagram in SF for love — 18+ ready to join.",
          zeroPiiVerified: true,
          linkDigest: "4".repeat(64),
        },
      });
    },
  };

  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  mounted.push({ container, root });
  root.render(
    <OperatorConsole
      initialBootstrap={state.bootstrap}
      initialProduct={state.details["the-network-nyc-pilot"]}
      client={client}
    />,
  );

  const metaTab = page.getByRole("button", { name: /Meta & CUA \(2 pending\)/u });
  await expect.element(metaTab).toHaveAttribute("data-story", 'spec/app/index.md, "Story: Browse the workspace"');
  await expect.element(metaTab).toHaveAttribute("data-quint", "open");
  await metaTab.click();

  await expect.element(page.getByText("Pending Triage")).toBeVisible();
  await expect.element(page.getByText("6 CUA Skills")).toBeVisible();
  await expect.element(page.getByText("Isolated Chrome Profile · 0 Auto-Sends")).toBeVisible();
  await expect.element(page.getByRole("heading", { name: "Partiful" })).toBeVisible();
  await expect.element(page.getByText("cua-the-network-nyc-pilot-x-a1b2c3d4e5f6")).toBeVisible();

  const cohorts = page.getByRole("region", { name: "Supply-Deficit Cohorts", exact: true });
  await expect.element(cohorts).toHaveAttribute("data-story", 'spec/engine/index.md, "Story: Measure acquisition"');
  await expect.element(cohorts).toHaveAttribute("data-quint", "supplyDemandCellReportable");
  await expect.element(cohorts.getByText("24 active · 11 waiting · 8 open", { exact: true })).toBeVisible();
  const approveTriage = page.getByRole("button", { name: "Approve to Queue" });
  await expect.element(approveTriage).toHaveAttribute("data-story", 'spec/engine/index.md, "Story: Review an action before release"');
  await expect.element(approveTriage).toHaveAttribute("data-quint", "approve");
  await approveTriage.click();
  await expect.element(page.getByText(/Approved triage triage-nyc-x-1/u)).toBeVisible();
  expect(state.calls[0]).toBe(`meta-approve:triage-nyc-x-1:${"e".repeat(64)}:true`);

  const stopTriage = page.getByRole("button", { name: "Dismiss + STOP" });
  await expect.element(stopTriage).toHaveAttribute("data-story", 'spec/engine/index.md, "Story: Attribute replies and honor opt-outs"');
  await expect.element(stopTriage).toHaveAttribute("data-quint", "suppress");
  await stopTriage.click();
  await expect.element(page.getByText(/Dismissed triage-nyc-rd-2 and added author to global STOP/u)).toBeVisible();
  expect(state.calls[1]).toBe(`meta-dismiss:triage-nyc-rd-2:${"7".repeat(64)}:true`);
  await expect.element(page.getByRole("button", { name: /STOP \(2\)/u })).toBeVisible();

  await page.getByLabelText("Handoff door").selectOptions("love");
  await page.getByLabelText("Handoff city").selectOptions("sf");
  await page.getByLabelText("Handoff platform").selectOptions("instagram");
  await page.getByRole("button", { name: "Generate 1-Tap Link" }).click();
  await expect.element(page.getByText("https://slop.date/join?utm_source=instagram&city=sf&door=love")).toBeVisible();
  expect(state.calls[2]).toBe("meta-handoff:love:sf:instagram");
  await page.getByRole("button", { name: /alpha-enterprise-binary-test/u }).click();
  await expect.element(page.getByRole("link", { name: "Project library" })).toHaveAttribute("href", "?library=alpha-enterprise-binary-test");
  await expect.element(page.getByText("0 CUA Skills")).toBeVisible();
  await expect.element(page.getByLabelText("Handoff door")).not.toBeInTheDocument();
  await expect.element(page.getByText("https://slop.date/join?utm_source=instagram&city=sf&door=love")).not.toBeInTheDocument();
  await expect.element(page.getByText("cua-the-network-nyc-pilot-x-a1b2c3d4e5f6")).not.toBeInTheDocument();
  await page.getByRole("button", { name: /the-network-nyc-pilot/u }).click();
  await expect.element(page.getByLabelText("Handoff door")).toHaveValue("ntwrk");
});

// spec/app/index.md, "Story: Browse the workspace"
it("opens the local library by product and keeps the previous project out of its list", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  mounted.push({ container, root });
  const projects = ["studio", "press"].map(product => ({
    product, name: product.toUpperCase(), url: "https://" + product + ".example/", description: "Private notes for " + product,
    total: 1, sections: [{ section: "Research", total: 1 }],
  }));
  root.render(<OpeningHq projects={projects} />);
  await expect.element(page.getByRole("status")).toHaveTextContent("Checking the workspace and its audit history…");
  const shortcut = page.getByRole("link", { name: /STUDIO/u });
  await expect.element(shortcut).toHaveAttribute("href", "?library=studio");
  await expect.element(shortcut).toHaveAttribute("data-story", 'spec/app/index.md, "Story: Browse the workspace"');
  await expect.element(shortcut).toHaveAttribute("data-quint", "open");
  root.render(<OpeningHq projects={projects} product="press" />);
  await expect.element(page.getByRole("status")).toHaveTextContent("Loading PRESS activity and approvals…");
  for (const item of projects) {
    root.render(<ProjectLibrary projects={projects} />);
    const link = page.getByRole("link", { name: item.name, exact: true });
    await expect.element(link).toHaveAttribute("href", "?library=" + item.product);
    await expect.element(link).toHaveAttribute("data-story", 'spec/app/index.md, "Story: Browse the workspace"');
    await expect.element(link).toHaveAttribute("data-quint", "open");
    root.render(<ProjectLibrary projects={projects} selected={item} initial={{
      product: item.product, total: 1, items: [{
        id: 1, section: "Research", source: "Notebook", title: item.product + " report", path: "intro.txt",
        format: "text", digest: "a".repeat(64), bytes: 42, inline: "Research notes",
        detail: {
          angle: "media", priority: "P1", flagged: 0, status: "", owner: "", due: "", ir: 0,
          summary: "Weekly reviews", template: "", hold: "Verify route", dependency: "",
        },
      }],
    }} />);
    await expect.element(page.getByRole("heading", { level: 1, name: item.name })).toBeVisible();
    const selector = page.getByRole("combobox", { name: "Project", exact: true });
    await expect.element(selector).toHaveValue(item.product);
    await expect.element(selector).toHaveAttribute("data-story", 'spec/app/index.md, "Story: Browse the workspace"');
    await expect.element(selector).toHaveAttribute("data-quint", "open");
    for (const candidate of projects) {
      await expect.element(selector.getByRole("option", { name: candidate.name })).toHaveAttribute("value", candidate.product);
    }
    const report = page.getByRole("button", { name: new RegExp(item.product + " report", "u") });
    await expect.element(report).toBeVisible();
    await expect.element(report.getByText("Verify route")).toBeVisible();
    await report.click();
    const download = page.getByRole("link", { name: "Download" });
    await expect.element(download).toHaveAttribute("href", "/api/console/library/" + item.product + "/1/download");
    await expect.element(download).toHaveAttribute("data-story", 'spec/app/index.md, "Story: Browse the workspace"');
    await expect.element(download).toHaveAttribute("data-quint", "open");
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect.element(page.getByRole("button", { name: "Previous" })).toBeDisabled();
    await expect.element(page.getByRole("button", { name: "Next" })).toBeDisabled();
    await expect.element(page.getByRole("link", { name: "All projects" })).toHaveAttribute("data-quint", "home");
    expect(container.textContent).not.toContain(item === projects[0] ? "press report" : "studio report");
  }
  const dashboard = {
    asOf: "2026-06-18", notes: { fit: "Proposals", targets: "Research", outreach: "Planning" },
    resources: { fit: ["brief.txt"], targets: [], outreach: [] }, sources: [{ id: 1, path: "brief.txt" }],
    angles: [{ angle: "media", targets: 7, outreach: 2 }], flagged: 3, ir: 1, parked: 1,
    priorities: ["P1", "P2"], statuses: ["parked", "proposed"], owners: ["Producer"],
    segments: ["Editors", "Reviewers"].map(name => ({
      slug: name.toLowerCase(), name, angle: "media", fit: "Hypothesis", rationale: "Repeat work", gap: "Prove weekly use",
      experiment: "Test presets for " + name, measure: "Second visit in a week", target: "Studio teams",
      query: name, sources: ["brief.txt"], owner: "Producer",
    })),
  };
  const initial = { product: "studio", items: [], total: 0, dashboard };
  const renderStep = (step: "fit" | "targets" | "outreach" | "files") => root.render(
    <ProjectLibrary key={step} projects={projects} selected={projects[0]} initial={initial} filters={{ step }} />,
  );
  const bound = async (locator: ReturnType<typeof page.getByRole>) => {
    await expect.element(locator).toHaveAttribute("data-story", 'spec/app/index.md, "Story: Browse the workspace"');
    await expect.element(locator).toHaveAttribute("data-quint", "open");
    return locator;
  };
  renderStep("fit");
  await expect.element(page.getByText("Test presets for Editors")).toBeVisible();
  const cards = page.getByRole("group", { name: "Market segments" });
  await expect.element(await bound(cards.getByRole("button", { name: /Editors/u }))).toHaveAttribute("aria-pressed", "true");
  await (await bound(cards.getByRole("button", { name: /Reviewers/u }))).click();
  await expect.element(cards.getByRole("button", { name: /Reviewers/u })).toHaveAttribute("aria-pressed", "true");
  await expect.element(page.getByText("Test presets for Reviewers")).toBeVisible();
  await expect.element(page.getByRole("article")).toHaveFocus();
  const segment = await bound(page.getByRole("combobox", { name: "Market segment", exact: true }));
  await segment.selectOptions("editors");
  await expect.element(page.getByText("Test presets for Editors")).toBeVisible();
  await segment.selectOptions("reviewers");
  const next = await bound(page.getByRole("link", { name: "Find customers →", exact: true }));
  await expect.element(next).toHaveAttribute("href", "?library=studio&step=targets&segment=reviewers");
  const views = page.getByRole("navigation", { name: "Project views" });
  const outreach = await bound(views.getByRole("link", { name: /Outreach/u }));
  await expect.element(outreach).toHaveAttribute("href", "?library=studio&step=outreach&segment=reviewers");
  await expect.element(await bound(page.getByRole("link", { name: "Open HQ" }))).toHaveAttribute("href", "?hq=studio&step=fit&segment=reviewers");
  const scope = {
    slug: "reviewers", group: "drafts" as const, templates: 1, references: 1, suggestions: 0,
    counts: { targets: 3, companies: 1, people: 1, plans: 2, drafts: 3, replies: 0, next: 1 },
  };
  root.render(<ProjectLibrary key="scope" projects={projects} selected={projects[0]} initial={{ ...initial, scope }}
    filters={{ step: "outreach", segment: "reviewers", group: "drafts" }} />);
  await expect.element(await bound(page.getByRole("combobox", { name: "Market segment", exact: true }))).toHaveValue("reviewers");
  await expect.element(page.getByText("Saved drafts 1 · Templates 1 · Draft references 1")).toBeVisible();
  const groups = page.getByRole("navigation", { name: "Segment records" });
  for (const [name, group] of [["Plans 2", "plans"], ["Drafts 3", "drafts"], ["Replies 0", "replies"], ["Next steps 1", "next"]]) {
    const tab = await bound(groups.getByRole("link", { name }));
    await expect.element(tab).toHaveAttribute("href", "?library=studio&step=outreach&segment=reviewers&group=" + group);
  }
  await expect.element(await bound(views.getByRole("link", { name: /Find customers/u })))
    .toHaveAttribute("href", "?library=studio&step=targets&segment=reviewers");
  await expect.element(await bound(views.getByRole("link", { name: /All files/u })))
    .toHaveAttribute("href", "?library=studio&step=files&segment=reviewers");
  for (const step of ["targets", "outreach", "files"] as const) {
    renderStep(step);
    const options = step === "targets" ? ["Market", "Priority", "Verification"]
      : step === "outreach" ? ["Market", "Owner", "Status", "Review"] : ["Collection"];
    for (const name of options) await bound(page.getByRole("combobox", { name, exact: true }));
    if (step !== "files") {
      const target = step === "targets";
      const link = await bound(page.getByRole("link", { name: target ? /People in HQ/u : /Review replies in HQ/u }));
      await expect.element(link).toHaveAttribute("href", "?hq=studio&view=" + (target ? "people" : "triage"));
    }
  }
});

// spec/engine/sync.md, "Story: Share a project between computers"
it("shares a project, keeps its key hidden until asked, and adds one from an ID and key", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  mounted.push({ container, root });
  const story = 'spec/engine/sync.md, "Story: Share a project between computers"';
  const key = "gtm_" + "a1".repeat(32);
  const shared = { productId: "studio", name: "Studio", shared: true as const, id: "b2".repeat(16), key: "hidden", server: "https://autogtm.xyz",
    sends: true, owner: true, syncedAt: Date.parse("2026-01-05T12:00:00Z") };
  const local = { productId: "press", name: "Press", shared: false as const };
  let projects: SharingProject[] = [shared, local];
  const requests: unknown[] = [];
  const answer = (value: unknown, status = 200) => Promise.resolve(Response.json(value, { status }));
  vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
    if (typeof init.body !== "string") return answer({ projects });
    const body = JSON.parse(init.body) as { op: string; key?: string };
    requests.push(body);
    if (body.op === "key") return answer({ id: shared.id, key, server: shared.server });
    if (body.op === "sync") return answer({ received: 0, removed: 0, sent: false });
    if (body.op === "share") {
      projects = [shared, { ...shared, ...local, shared: true }];
      return answer({});
    }
    return body.key === key ? answer({ productId: "archive" }) : answer({ error: "No shared project matches this ID and key" }, 400);
  });
  onTestFinished(() => { vi.unstubAllGlobals(); });
  root.render(<ProjectSharing initial={projects} />);

  const studio = page.getByRole("region", { name: "Studio" });
  await expect.element(studio.getByText("This computer sends the messages.")).toBeVisible();
  expect(container.textContent).not.toContain(key);
  const show = studio.getByRole("button", { name: "Show key" });
  await expect.element(show).toHaveAttribute("data-story", story);
  await expect.element(show).toHaveAttribute("data-quint", "shownKey");
  await show.click();
  await expect.element(studio.getByText(key)).toBeVisible();
  await studio.getByRole("button", { name: "Hide key" }).click();
  await expect.element(studio.getByText(key)).not.toBeInTheDocument();
  await studio.getByRole("button", { name: "Sync now" }).click();
  await expect.element(page.getByRole("status")).toHaveTextContent("Already up to date.");

  const press = page.getByRole("region", { name: "Press" });
  await press.getByRole("button", { name: "Share project" }).click();
  await expect.element(press.getByRole("button", { name: "Show key" })).toBeVisible();

  const add = page.getByRole("form", { name: "Add a shared project" });
  await add.getByLabelText("Project ID").fill("c3".repeat(16));
  await add.getByLabelText("Secret key").fill("gtm_" + "0".repeat(64));
  await add.getByRole("button", { name: "Add project" }).click();
  await expect.element(page.getByRole("alert")).toHaveTextContent("No shared project matches this ID and key");
  await add.getByLabelText("Secret key").fill(key);
  await add.getByRole("button", { name: "Add project" }).click();
  await expect.element(page.getByRole("status")).toHaveTextContent("archive is on this computer and in step.");
  expect(requests.at(-1)).toEqual({ op: "join", id: "c3".repeat(16), key });
});
