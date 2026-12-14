import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema as S } from "effect";
import { chromium } from "playwright";
import { expect, onTestFinished, test } from "vitest";
import { registerAsset } from "../src/assets.ts";
import { renderDashboard, type Dashboard } from "../src/dashboard.ts";
import { dashboard } from "../src/demo.ts";
import { reserve } from "../src/dispatch.ts";
import { Workspace } from "../src/engine.ts";
import { outcomes } from "../src/outcomes.ts";
import type { draft } from "../src/records.ts";
import { socialExamples } from "../src/social-input.ts";

const prototypeHtml = readFileSync(new URL("../../../prototype/campaign.html", import.meta.url), "utf8");
const campaign: Dashboard = {
  product: "Lark & Reed", motion: "fundraise", simulated: false, asOf: "2026-11-24T10:00:00.000Z",
  totals: {
    sent: 400, delivered: 400, replies: 75, positive: 18, stopped: 3, responseBps: 1875,
    humanReplies: 91, ambiguousReplies: 0, measuredResponseBps: 1875, measuredSpendCents: 17341, budgetExposureCents: 22309,
    spendCents: 17341, reservedCents: 2309, revenueCents: 561, committedCents: 875000, fundedCents: 341923,
  },
  channels: [
    { channel: "email", sent: 400, replies: 75, ambiguousReplies: 0, spendCents: 0,
      measuredSpendCents: null, budgetExposureCents: 0, views: 0, clicks: 0, conversions: 1 },
    { channel: "meta-ads", sent: 2, replies: 0, ambiguousReplies: 0, spendCents: 17341,
      impressions: 4330, latestVideo: { observed: Date.parse("2026-11-24T09:50:00Z"), views: 700, likes: 8, comments: 0, shares: null },
      measuredSpendCents: 17341, budgetExposureCents: 22309, views: 3800, clicks: 144, conversions: 55 },
  ],
  audiences: [{ audience:"Pilot operators", campaign:"spring", hypothesis:"Test a walkthrough", delivered:400,
    replies:75, positive:18, spendCents:17341, measuredSpendCents:17341, budgetExposureCents:22309, goal:"Verified pilot", successes:8 }],
  analytics: { campaigns:[{ campaign:"spring", trackedDeliveries:100, opens:22, openBps:2200,
    clicks:9, filteredHits:45, pageViews:82, ctaClicks:14, conversionSignals:6 }] },
  tasks: [{ title: "Review fit", status: "ready", agent: "Research" }, { title: "Check ad placements", status: "waiting" }],
  pipeline: [{ company: "Fablewren", segment: "Seed", stage: "diligence", nextStep: "Review milestone", score: 90 }],
  actions: [{ id: "boost-042", channel: "meta-ads", campaign: "seed", kind: "ad", phase: "Uncertain" }],
  videos: [
    { label: "Studio tour", channel: "meta-ads", views: 3100, completionBps: 7425, watchSeconds: 8452 },
    { label: "Teaser", channel: "meta-ads", views: 700, completionBps: null, watchSeconds: null },
  ],
  operations: { pending:9, safety:2, receipts:1, publishing:0, stop:0, hold:1, review:1, descriptive:0 },
  alerts: ["Check account status", "Reconcile boost-042 before retrying this account."],
  accounts: [{ id: "paid-social", channel: "meta-ads", status: "takeover" }],
};

// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
test("embeds the same authorized stylesheet, local section links and story in both standalone documents", () => {
  const rendered = renderDashboard(campaign);
  const sheet = /<style>([\s\S]+?)<\/style>/u.exec(rendered)?.[1];
  if (!sheet) throw new Error("Missing dashboard stylesheet");
  const hash = createHash("sha256").update(sheet).digest("base64");
  for (const html of [rendered, prototypeHtml]) {
    expect(html).toContain(`<style>${sheet}</style>`);
    expect(html).toContain(`style-src 'sha256-${hash}'`);
    expect(html).toContain("Tracked recipients");
    expect(html).toContain(`<main aria-label="Campaign dashboard" data-story='spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"' data-quint="responseBps"`);
    expect(html).not.toMatch(/<script|<iframe|<form|\ssrc=|\sstyle=|url\(/iu);
    const links = [...html.matchAll(/href="([^"]*)"/gu)].map(match => match[1]);
    expect(links).toEqual(["#audiences", "#analytics", "#channels", "#video", "#pipeline", "#tasks", "#accounts", "#actions", "#top"]);
    for (const href of links) expect(html).toContain(`id="${href.slice(1)}"`);
  }
});

// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
test("separates held funds, commitments and receipts, including an empty campaign and measured zeroes", () => {
  const html = renderDashboard(campaign);
  for (const value of ["$173.41", "$23.09", "$5.61", "$8,750.00", "$3,419.23", "8,452 s", "74.25%"]) {
    expect(html).toContain(value);
  }
  expect(html).toContain("Verified pilot");
  expect(html).toContain("22 · 22%");
  expect(html).toContain("exclude recognized automated");
  expect(html).toContain("<dt>Measured spend</dt><dd>$173.41</dd>");
  expect(html).toContain("<dt>Budget exposure</dt><dd>$223.09</dd>");
  const empty = renderDashboard({
    ...campaign, audiences:[], analytics:{ campaigns:[] }, channels: [], tasks: [], pipeline: [], accounts: [], actions: [], alerts: [], videos: [],
    totals: {
      sent: 0, delivered: 0, replies: 0, positive: 0, stopped: 0, responseBps: 0,
      humanReplies: 0, ambiguousReplies: 0, measuredResponseBps: null, measuredSpendCents: null, budgetExposureCents: 0,
      spendCents: 0, reservedCents: 0, revenueCents: 0, committedCents: 0,
    },
  });
  expect(empty).toContain("No tasks yet");
  expect(empty).toContain("No tracking data");
  expect(empty).toContain("no audience experiments");
  expect(empty).toContain("No channels selected");
  expect(empty).toContain("No video measurements");
  expect(empty).not.toContain("Video by channel");
  expect(empty).toContain("<strong>—</strong><span>Response rate</span><span>No recipients</span>");
  expect(empty).not.toContain("<strong>0%</strong>");
  expect(empty).toContain("<dt>Measured spend</dt><dd>Unknown</dd>");
  expect(empty).not.toMatch(/Needs attention|NaN|Infinity|undefined/);
  const zero = renderDashboard({
    ...campaign, videos: [{ label: "Cut A", channel: "video", views: 10, completionBps: 0, watchSeconds: 0 }],
    totals: { ...campaign.totals, replies: 0, humanReplies: 0, positive: 0, responseBps: 0, measuredResponseBps: 0 },
  });
  expect(zero).toContain("<strong>0%</strong>");
  expect(zero).toContain("0 s");
  expect(zero).toContain("<b>0%</b>");
  expect(zero).not.toContain("Not reported");
});

const approval = S.Struct({ fingerprint: S.String });
const channelMetrics = S.Struct({
  channel: S.String, sent: S.Int, delivered: S.Int, replies: S.Int, positive: S.Int, humanReplies: S.Int,
  impressions: S.NullOr(S.Int), latestVideo: S.NullOr(S.Struct({ observed: S.Int, views: S.NullOr(S.Int),
    likes: S.NullOr(S.Int), comments: S.NullOr(S.Int), shares: S.NullOr(S.Int) })),
  ambiguousReplies: S.Int, measuredResponseBps: S.NullOr(S.Int), measuredPositiveBps: S.NullOr(S.Int),
  measuredSpendCents: S.NullOr(S.Int), unmeasuredPlacements: S.Int, budgetExposureCents: S.Int, reservedCents: S.Int,
});
const statusReport = S.Struct({ channels: S.Array(channelMetrics) });
const pilotSource = "https://studio.example/pilot";

function rehearsal(channels = ["email", "sales", "meta-ads"]) {
  const w = new Workspace(":memory:");
  const dir = mkdtempSync(join(tmpdir(), "campaign-dashboard-"));
  onTestFinished(() => {
    w.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const product = "studio";
  const reviewer = "Local operator";
  w.create({ brief: { id: product, name: "Studio", url: pilotSource, description: "Private rehearsal", audience: "Venues",
    markets: ["North"], goals: ["Pilot"], channels },
    limits: { turns: 10, sends: 20, perTask: 500, daily: 800, monthly: 1600, armed: true } });
  const run = (command: string, input: unknown = {}) => w.run(product, command, input);
  run("advance", { milliseconds: 0 });
  run("advance", { milliseconds: Date.UTC(2090, 0, 31, 12) - w.now() });
  for (const channel of channels) {
    run("account", { id: channel, channel, sender: channel + "@studio.example", postalAddress: "1 Studio Lane",
      dailyCap: 20, warmupDay: 20, risk: 0, suspended: false, linkFree: true });
  }
  const tables = w.tables(product);
  function claim(packet: typeof draft.Type, active = false) {
    const { fingerprint } = S.decodeUnknownSync(approval)(run("draft", packet));
    run("approve", { id: packet.id, fingerprint, reviewer });
    return w.store.transaction(() => reserve(tables, product, packet.id, w.now(), fingerprint,
      active ? { token: "simulated-attempt" } : {}));
  }
  const settle = (id: string, outcome = "confirmed") =>
    run("reconcile", { id, outcome, reviewer, evidence: "Local receipt " + id });
  function view(name: string) {
    const before = w.store.verify();
    const status = run("status");
    const report = S.decodeUnknownSync(statusReport)(status);
    const { output, totals } = dashboard(w, product, join(dir, name + ".html"));
    expect(status).toMatchObject({ totals });
    expect(outcomes(w, product)).toMatchObject({ op: "report", totals: {
      delivered: totals.delivered, responders: totals.replies, positiveResponders: totals.positive,
      humanReplies: totals.humanReplies, ambiguousReplies: totals.ambiguousReplies, bouncedThreads: totals.bounced,
      responseBps: totals.measuredResponseBps, paidSpendCents: totals.measuredSpendCents,
    } });
    expect(w.store.verify()).toEqual(before);
    const channel = (key: string) => report.channels.find(row => row.channel === key);
    return { channel, totals, html: readFileSync(output, "utf8") };
  }
  return { w, run, claim, settle, view, dir };
}

function videoRehearsal() {
  const { w, run, claim, settle, view, dir } = rehearsal(["youtube", "tiktok", "instagram", "x", "meta-ads"]);
  const path = join(dir, "premiere.mp4");
  writeFileSync(path, Buffer.from(socialExamples.youtube.videoBase64, "base64"));
  const asset = "original";
  const evidence = "Private measurement notes";
  registerAsset(w, "studio", { id: asset, description: "Private cut", path });
  run("asset-review", { id: asset, stage: "VideoScript", evidence });
  run("asset-review", { id: asset, stage: "VideoVoiceRender", safetyLintPass: true, evidence });
  run("asset-review", { id: asset, stage: "VideoQa", qaApproved: true, evidence });
  function post(channel: string, id = channel, video = true) {
    claim({ id, channel, accountId: channel, campaign: "pilot", kind: "post", target: "public",
      body: "Private caption", rights: "Original", review: "Reviewed", source: pilotSource, ...(video ? { asset } : {}) });
    settle(id);
  }
  const measure = (actionId: string, views: number | null, observed = w.now()) =>
    run("measure", { actionId, views, likes: 7, comments: 0, observed, evidence });
  return { post, measure, view, w, run };
}

// spec/engine/index.md, "Story: Produce and track marketing videos"
test("highlights only dated video observations, retaining measured zero and excluding post impressions", () => {
  const { post, measure, view, w, run } = videoRehearsal();
  post("x", "text", false);
  measure("text", 12345);
  post("youtube", "premiere");
  run("performance", { actionId: "premiere", observed: w.now(), spentCents: 0, impressions: 4876, clicks: 3, evidence: "Private delivery" });
  const pending = view("pending");
  expect(pending.html).not.toMatch(/Video by channel|12,345/u);
  expect(pending.channel("youtube")).toMatchObject({ latestVideo: null, impressions: 4876 });
  expect(() => measure("premiere", 1, w.now() + 1)).toThrow(/measurement/u);
  measure("premiere", null);
  const first = view("unknown");
  expect(first.channel("youtube")?.latestVideo).toEqual({ views: null, likes: 7, comments: 0, shares: null, observed: w.now() });
  expect(first.html).toContain("<strong>—</strong> Video views");
  expect(first.html).toContain("Impressions</span>4,876</td>");
  expect(first.html).toContain("No video view counts reported yet.");
  post("youtube", "encore");
  const earlier = w.now();
  run("advance", { milliseconds: 1000 });
  measure("premiere", 0);
  measure("encore", 500, earlier);
  const current = view("measured");
  expect(current.channel("youtube")?.latestVideo).toMatchObject({ observed: w.now(), views: 0 });
  expect(current.html).toContain("<strong>0</strong> Video views");
  expect(current.html).not.toMatch(/Private caption|Private cut|Private delivery|Private measurement/u);
});

// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
// spec/engine/index.md, "Story: Freeze operations and separate product accounts"
test("keeps active and pending reservations in exposure and requires every confirmed cost for measured spend", () => {
  const { w, run, claim, settle, view } = rehearsal();
  const ad = (id: string, amountCents: number, inFlight = false) => claim({
    id, amountCents, accountId: "meta-ads", channel: "meta-ads", kind: "ad", campaign: "pilot", target: "Venues",
    source: pilotSource, rights: "Original", review: "Reviewed", body: "Visit the studio.",
  }, inFlight);
  const measure = (actionId: string, spentCents: number) => run("performance", {
    actionId, observed: w.now(), impressions: 20, clicks: 1, spentCents, evidence: "Local performance report",
  });
  ad("first", 500, true);
  const active = view("active");
  expect(active.totals).toMatchObject({ spendCents: 0, reservedCents: 500, measuredSpendCents: null, budgetExposureCents: 500 });
  expect(active.html).toContain("Delivery active for first");
  expect(active.html).not.toMatch(/Reconcile first|simulated-attempt/u);
  expect(() => settle("first")).toThrow(/Active execution/u);
  run("advance", { milliseconds: 600_000 });
  settle("first", "uncertain");
  expect(() => measure("first", 0)).toThrow(/confirmed/u);
  const pending = view("pending");
  expect(pending.html).toContain("Reconcile first");
  expect(pending.html).toContain("<strong>$5.00</strong> in pending reservations");
  expect(pending.channel("meta-ads")).toMatchObject({ sent: 0, reservedCents: 500, measuredSpendCents: null, budgetExposureCents: 500 });
  settle("first");
  const absent = view("unmeasured");
  expect(absent.totals).toMatchObject({ spendCents: 500, reservedCents: 0, measuredSpendCents: null, unmeasuredPlacements: 1 });
  expect(absent.html).toContain("<dt>Measured spend</dt><dd>Unknown</dd>");
  expect(absent.html).toContain("<dt>Budget exposure</dt><dd>$5.00</dd>");
  expect(absent.html).toContain("Missing spend reports for <strong>1</strong> confirmed placement.");
  measure("first", 0);
  const zero = view("zero");
  expect(zero.totals).toMatchObject({ spendCents: 0, measuredSpendCents: 0, budgetExposureCents: 500 });
  expect(zero.html).toContain("<dt>Measured spend</dt><dd>$0.00</dd>");
  expect(() => measure("first", 125)).toThrow(/fresh/u);
  run("advance", { milliseconds: 1 });
  measure("first", 125);
  expect(() => ad("over-cap", 301)).toThrow(/UTC daily/u);
  expect(run("action", { id: "over-cap" })).toMatchObject({ state: { phase: "Approved" } });
  ad("second", 300);
  expect(view("held").totals).toMatchObject({ measuredSpendCents: 125, reservedCents: 300, budgetExposureCents: 800 });
  settle("second");
  const partial = view("partial");
  expect(partial.totals).toMatchObject({ measuredSpendCents: null, spendCents: 425, unmeasuredPlacements: 1, budgetExposureCents: 800 });
  expect(partial.html).not.toContain("$4.25");
  expect(partial.html).toContain("<dt>Measured spend</dt><dd>Unknown</dd>");
  expect(partial.channel("meta-ads")).toMatchObject({ sent: 2, measuredSpendCents: null, unmeasuredPlacements: 1, budgetExposureCents: 800 });
  measure("second", 350);
  const complete = view("complete");
  expect(complete.totals).toMatchObject({ measuredSpendCents: 475, spendCents: 475, unmeasuredPlacements: 0,
    budgetExposureCents: 850, dailyExposureCents: 850, monthlyExposureCents: 850 });
  expect(complete.channel("meta-ads")).toMatchObject({ sent: 2, measuredSpendCents: 475, budgetExposureCents: 850 });
  expect(complete.channel("email")).toMatchObject({ measuredSpendCents: null, budgetExposureCents: 0 });
  expect(complete.html).toContain("Measured spend</span>$4.75</td>");
  expect(complete.html).toContain("Budget exposure</span>$8.50</td>");
  run("advance", { milliseconds: 86_400_000 });
  expect(view("next-month").totals).toMatchObject({ budgetExposureCents: 850, dailyExposureCents: 0, monthlyExposureCents: 0 });
});

// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
test("counts unique responders and matched human messages, withholding only rates with no recipients or unresolved replies", () => {
  const { run, claim, settle, view } = rehearsal();
  const address = (name: string) => name + "@venue.example";
  for (const id of ["mira", "pat", "lee", "sam"]) {
    run("contact", { id, name: id, company: "Venue", segment: "Local", role: "buyer", profiles: { email: address(id) },
      sources: [pilotSource], timeZone: "UTC", basis: "consent", permission: "Requested a pilot", minor: false, banned: false,
      fit: { audience: true, market: true, stage: false, size: false } });
  }
  const message = (id: string, contactId: string, channel = "email", parent?: string) => claim({
    id, contactId, channel, accountId: channel, campaign: "pilot", source: pilotSource, body: "Visit us. 1 Studio Lane. Reply STOP to opt out.",
    kind: parent ? "reply" : "message", ...(parent ? { parent } : {}),
  });
  message("invite", "mira");
  const empty = view("before-delivery");
  expect(empty.totals).toMatchObject({ delivered: 0, measuredResponseBps: null, measuredPositiveBps: null });
  expect(empty.html).toContain("No recipients");
  settle("invite");
  const thread = { actionId: "invite", from: address("mira") };
  expect(() => run("reply", { ...thread, from: address("other"), id: "wrong", body: "Yes please!" })).toThrow(/sender/u);
  run("reply", { ...thread, id: "away", body: "Out of office", headers: { "auto-submitted": "auto-replied" } });
  const unanswered = view("unanswered");
  expect(unanswered.totals).toMatchObject({ delivered: 1, replies: 0, humanReplies: 0, measuredResponseBps: 0, measuredPositiveBps: 0 });
  expect(unanswered.html).toContain("<strong>0%</strong><span>Response rate</span>");
  run("reply", { ...thread, id: "yes", body: "Yes please!" });
  message("repeat", "mira");
  settle("repeat");
  run("reply", { ...thread, actionId: "repeat", id: "thanks", body: "Thanks for sharing." });
  message("follow", "mira", "email", "invite");
  settle("follow");
  run("reply", { ...thread, actionId: "follow", id: "extra", body: "Yes please!" });
  message("sales-note", "lee", "sales");
  settle("sales-note");
  run("reply", { id: "declined", actionId: "sales-note", from: address("lee"), body: "No thanks." });
  message("failed", "pat");
  settle("failed");
  const body = "550 5.1.1 Recipient address rejected";
  run("reply", { id: "bounce", actionId: "failed", from: address("pat"), body });
  const confirmed = view("confirmed");
  expect(confirmed.totals).toMatchObject({ sent: 5, delivered: 2, replies: 2, positive: 1, humanReplies: 3, bounced: 1,
    ambiguousReplies: 0, measuredResponseBps: 10000, measuredPositiveBps: 5000 });
  expect(confirmed.html).toContain("<strong>100%</strong><span>Response rate</span>");
  message("unresolved", "sam");
  expect(run("reply", { id: "early", actionId: "unresolved", from: address("sam"), body }))
    .toMatchObject({ type: "bounce", review: true, matched: true, human: false });
  expect(view("pending-delivery").totals).toMatchObject({ delivered: 2, ambiguousReplies: 0, measuredResponseBps: 10000 });
  settle("unresolved");
  const review = view("under-review");
  expect(review.totals).toMatchObject({ delivered: 3, replies: 2, positive: 1, bounced: 1, ambiguousReplies: 1,
    responseBps: 6666, measuredResponseBps: null, measuredPositiveBps: null });
  expect(review.html).toContain("<strong>—</strong><span>Response rate</span><span>Pending review</span>");
  expect(review.html).not.toMatch(/66\.66%|stroke-dasharray=|@venue\.example/u);
  expect(run("reply", { ...thread, id: "stray", from: address("other"), body: "STOP" }))
    .toMatchObject({ matched: false, review: true });
  const contested = view("contested");
  expect(contested.totals).toMatchObject({ replies: 2, humanReplies: 3, ambiguousReplies: 2, measuredResponseBps: null });
  expect(contested.channel("email")).toMatchObject({ delivered: 2, replies: 1, humanReplies: 2, ambiguousReplies: 2,
    measuredResponseBps: null, measuredPositiveBps: null });
  expect(contested.channel("sales")).toMatchObject({ delivered: 1, replies: 1, positive: 0, ambiguousReplies: 0,
    measuredResponseBps: 10000, measuredPositiveBps: 0 });
  expect(contested.html).toContain("<dt>Human replies</dt><dd>3</dd>");
  expect(contested.html).toContain("<dt>Replies in review</dt><dd>2</dd>");
});

// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
test("treats every input as data, masks addresses and omits unrelated private fields", () => {
  const attack = `</style><img src=x onerror="alert('oops')">&`;
  const source = {
    ...campaign, audiences:campaign.audiences?.map(row => ({...row, audience:attack, goal:attack, hypothesis:attack})),
    analytics:{ campaigns:(campaign.analytics?.campaigns ?? []).map(row => ({ ...row, campaign:attack })) },
    product: attack, motion: attack, asOf: attack, recipient: "private-recipient",
    alerts: [attack, "Contact help@example.test via https://example.test/private-link"],
    channels: [{ ...campaign.channels[1], channel: attack }],
    pipeline: [{ company: attack, segment: attack, stage: attack, nextStep: attack, score: 100 }],
    tasks: [{ title: attack, agent: attack, status: attack }],
    actions: [{ id: attack, campaign: attack, channel: attack, kind: attack, phase: attack, body: "private-message" }],
    videos: [{ ...campaign.videos[0], label: attack, channel: attack }],
    accounts: [{ id: attack, channel: attack, status: attack, sender: "private-sender" }],
  };
  const html = renderDashboard(source);
  expect(html).toContain("&lt;/style&gt;&lt;img src=x onerror=&quot;alert(&#39;oops&#39;)&quot;&gt;&amp;");
  expect(html).not.toMatch(/<img|<script|example\.test|private-(recipient|message|link|sender)/i);
  expect(html).toContain("default-src 'none'");
  expect(html).toContain("script-src 'none'");
  expect(html).toContain("style-src 'sha256-");
  expect(html).not.toContain("unsafe-inline");
});

// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
// spec/engine/index.md, "Story: Produce and track marketing videos"
test.each(["rendered", "prototype"])("%s dashboard stays readable and navigable offline on desktop and mobile", { timeout: 60_000 }, async version => {
  const prototype = version === "prototype";
  const html = prototype ? prototypeHtml : renderDashboard(campaign);
  const server = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(html);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected a loopback address");
    const url = `http://127.0.0.1:${address.port}/campaign.html`;
    const browser = await chromium.launch({ headless: true });
    try {
      for (const width of [1440, 390, 320]) {
        const page = await browser.newPage({ viewport: { width, height: 900 }, serviceWorkers: "block" });
        const unexpected: string[] = [];
        await page.route("**/*", route => {
          if (route.request().url() === url && route.request().isNavigationRequest()) return route.continue();
          unexpected.push(route.request().url());
          return route.abort();
        });
        page.on("console", message => {
          if (message.type() === "error") unexpected.push(message.text());
        });
        await page.goto(url);
        await page.context().setOffline(true);
        const main = page.getByRole("main", { name: "Campaign dashboard", exact: true })
          .and(page.locator(`[data-story='spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"'][data-quint="responseBps"]`));
        expect(await main.isVisible()).toBe(true);
        expect(await main.getByRole("heading", { name: prototype ? "Orbitvale Studio" : "Lark & Reed" }).isVisible()).toBe(true);
        for (const label of [prototype ? "Simulation" : "Live mode", prototype ? "4 of 6 tasks ready" : "1 of 2 tasks ready", "18.75%"]) {
          expect(await main.getByText(label, { exact: true }).isVisible()).toBe(true);
        }
        const growth = main.getByRole("region", { name: "Growth", exact: true }).and(
          page.locator(`[data-story='spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"'][data-quint="responseBase"]`));
        expect(await growth.getByText("18.75%", { exact: true }).isVisible()).toBe(true);
        expect(await growth.getByText("Responders", { exact: true }).isVisible()).toBe(true);
        expect(await growth.getByText(prototype ? "234" : "75", { exact: true }).isVisible()).toBe(true);
        expect(await growth.getByText(prototype ? "251" : "91", { exact: true }).isVisible()).toBe(true);
        expect(await growth.getByText("Replies in review", { exact: true }).isVisible()).toBe(true);
        const finance = main.getByRole("region", { name: "Spend and revenue", exact: true }).and(
          page.locator(`[data-story='spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"'][data-quint="capCharge"]`));
        for (const label of ["Measured spend", "Budget exposure", prototype ? "$842.50" : "$173.41",
          prototype ? "$1,020.00" : "$223.09", prototype ? "$120.00" : "$23.09"]) {
          expect(await finance.getByText(label, { exact: true }).isVisible()).toBe(true);
        }
        expect(await finance.getByText(/in pending reservations/u).isVisible()).toBe(true);
        const alerts = main.getByRole("region", { name: "Alerts" });
        expect(await alerts.getByRole("listitem").count()).toBe(prototype ? 1 : 2);
        expect(await alerts.getByText(/Reconcile boost-042/).isVisible()).toBe(true);
        const work = main.getByRole("region", {name:"Work queue",exact:true}).and(
          page.locator(`[data-story='spec/engine/index.md, "Story: Coordinate parallel agents"'][data-quint="agendaPriority"]`));
        expect(await work.getByText(prototype ? "12" : "9",{exact:true}).isVisible()).toBe(true);
        const pilots = main.getByRole("region", {name:"Growth experiments",exact:true}).and(
          page.locator(`[data-story='spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"'][data-quint="experimentDecision"]`));
        expect(await pilots.getByText("Review results",{exact:true}).isVisible()).toBe(true);
        const channels = main.getByRole("table", { name: "Channel performance" });
        const summary = main.getByRole("region", { name: "Video by channel", exact: true }).and(
          page.locator(`[data-story='spec/engine/index.md, "Story: Produce and track marketing videos"'][data-quint="videoHighlight"]`));
        const spot = summary.getByRole("listitem").filter({ hasText: "Meta Ads" });
        expect(await spot.getByRole("heading", { name: "Meta Ads", exact: true }).isVisible()).toBe(true);
        expect(await spot.getByText(prototype ? "1,420" : "700", { exact: true }).isVisible()).toBe(true);
        expect(await spot.getByText(/Reported video views/u).isVisible()).toBe(true);
        expect(await summary.getByText(/View definitions vary/u).isVisible()).toBe(true);
        const bounds = await summary.boundingBox();
        expect(bounds && bounds.y > 0 && bounds.y + bounds.height <= 900).toBe(true);
        expect(await channels.getByRole("row").filter({ hasText: /meta ads/i }).getByText("55", { exact: true }).isVisible()).toBe(true);
        const paid = channels.getByRole("row").filter({ hasText: "Meta Ads" });
        expect(await paid.getByRole("cell", { name: prototype ? "1,420" : "700", exact: true }).isVisible()).toBe(true);
        expect(await paid.getByRole("cell", { name: prototype ? "16,820" : "4,330", exact: true }).isVisible()).toBe(true);
        expect(await paid.getByRole("cell", { name: prototype ? "$318.50" : "$173.41", exact: true }).isVisible()).toBe(true);
        expect(await paid.getByRole("cell", { name: prototype ? "$470.00" : "$223.09", exact: true }).isVisible()).toBe(true);
        const email = channels.getByRole("row").filter({ hasText: "Email" });
        expect(await email.getByRole("cell", { name: "Unknown", exact: true }).isVisible()).toBe(true);
        const videos = main.getByRole("table", { name: "Video performance" });
        expect(await videos.getByText("74.25%").isVisible()).toBe(true);
        expect(await videos.getByText("Not reported").count()).toBe(2);
        expect(await page.locator("script, [style], iframe, img, form, button").count()).toBe(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        expect(await page.locator(".overview").evaluate(node => getComputedStyle(node).display)).toBe("grid");
        for (const [name, content] of [
          ["Audiences", prototype ? "Independent creators" : "Verified pilot"], ["Analytics", prototype ? "studio-trial" : "22 · 22%"],
          ["Channels", "Meta Ads"], ["Video", "Studio tour"], ["Pipeline", prototype ? "Confirm pilot scope" : "Review milestone"],
          ["Tasks", "Check ad placements"], ["Accounts", "paid-social"], ["Actions", "Uncertain"],
        ]) {
          await page.getByRole("link", { name, exact: true }).click();
          await page.waitForURL(url + "#" + name.toLowerCase());
          const section = main.locator(":target");
          expect(await section.getByText(content).isVisible()).toBe(true);
          const box = await section.boundingBox();
          expect(box && box.y >= 0 && box.y < 900).toBe(true);
        }
        await page.getByRole("link", { name: "Back to top" }).click();
        expect(await page.evaluate(() => window.scrollY)).toBe(0);
        expect(unexpected).toEqual([]);
        await page.close();
      }
    } finally { await browser.close(); }
  } finally { server.close(); }
});

// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
// spec/engine/index.md, "Story: Coordinate parallel agents"
// spec/engine/index.md, "Story: Produce and track marketing videos"
test("opens the standalone files without a connection", { timeout: 30_000 }, async () => {
  const { post, measure, view } = videoRehearsal();
  for (const channel of ["youtube", "tiktok", "instagram", "x"]) {
    post(channel);
    measure(channel, channel === "x" ? 67 : 83);
  }
  const launch = view("launch").html;
  const browser = await chromium.launch({ headless: true });
  try {
    for (const markup of [renderDashboard(campaign), prototypeHtml, launch]) {
      for (const width of [1440, 390, 320]) {
        const page = await browser.newPage({ viewport: { width, height: 900 }, serviceWorkers: "block", offline: true });
        await page.setContent(markup);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        expect(await page.locator(".overview").evaluate(node => getComputedStyle(node).display)).toBe("grid");
        const growth = await page.getByRole("region", { name: "Growth", exact: true }).boundingBox();
        const finance = await page.getByRole("region", { name: "Spend and revenue", exact: true }).boundingBox();
        if (!growth || !finance) throw new Error("Missing summary panels");
        if (markup === launch) {
          const summary = page.getByRole("region", { name: "Video by channel", exact: true }).and(
            page.locator(`[data-story='spec/engine/index.md, "Story: Produce and track marketing videos"'][data-quint="videoHighlight"]`));
          const box = await summary.boundingBox();
          expect(box && box.y + box.height <= Math.min(growth.y, 900)).toBe(true);
          expect(await summary.getByRole("heading", { level: 3 }).allTextContents()).toEqual(["YouTube", "TikTok", "Instagram", "X"]);
          expect(await summary.locator("strong").allTextContents()).toEqual(["83", "83", "83", "67"]);
          expect(await summary.getByText(/Media views across posts/u).isVisible()).toBe(true);
          expect(await summary.getByText(/Reel views/u).isVisible()).toBe(true);
          expect(await summary.getByText("Reposts", { exact: true }).isVisible()).toBe(true);
          expect(await summary.locator("dd").allTextContents()).toEqual(Array.from({ length: 4 }, () => ["7", "0", "—"]).flat());
        }
        if (width === 1440) expect(finance.x).toBeGreaterThan(growth.x + growth.width);
        else expect(finance.y).toBeGreaterThan(growth.y + growth.height);
        const row = page.getByRole("table", { name: "Channel performance" }).getByRole("row").filter({ hasText: "Meta Ads" });
        expect(await row.evaluate(node => getComputedStyle(node).display)).toBe(width === 1440 ? "table-row" : "grid");
        expect(await page.getByRole("main", { name: "Campaign dashboard" }).isVisible()).toBe(true);
        await page.close();
      }
    }
  } finally { await browser.close(); }
});
