import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { page } from "vitest/browser";
import { OperatorConsole } from "../src/console/OperatorConsole.tsx";
import {
  type ConsoleBootstrap,
  type ConsoleClient,
  type ConsoleMutationResponse,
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
    ],
    alerts: [],
    optOuts: [],
    suppressions,
    channelRules: { youtube: "Hold for false visual claims or unlicensed assets." },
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
    assets: [],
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
it("renders operator safety banner, switches products, approves/rejects drafts, screens videos, and opens connections drawer", async () => {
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
    lockdownWorkspace: (reason, reviewer) => {
      state.calls.push(`lockdown:${reviewer}:${reason}`);
      const lockdown = { locked: true, reviewer, at: 1797700700000, reasonDigest: "b".repeat(64) };
      state.bootstrap = { ...state.bootstrap, lockdown };
      return Promise.resolve({
        ok: true,
        action: "lockdown",
        productId: "the-network-nyc-pilot",
        detail: { ...state.details["the-network-nyc-pilot"], lockdown },
        portfolio: state.bootstrap.portfolio,
        lockdown,
      });
    },
    unlockWorkspace: () => Promise.resolve({
      ok: true,
      action: "unlock",
      productId: "the-network-nyc-pilot",
      detail: state.details["the-network-nyc-pilot"],
      portfolio: state.bootstrap.portfolio,
      lockdown: null,
    }),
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

  await page.getByRole("button", { name: /alpha-enterprise-binary-test/u }).click();
  await expect.element(page.getByRole("heading", { name: "Alpha Phone Enterprise Binary Test" })).toBeVisible();
  await expect.element(page.getByText("Task Queue (55 of 55)")).toBeVisible();
});
