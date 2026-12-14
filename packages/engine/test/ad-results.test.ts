// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
// spec/engine/index.md, "Story: Review one exact action before release"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema as S } from "effect";
import { expect, onTestFinished, test } from "vitest";
import { adResults } from "../src/ad-results.ts";
import { agenda } from "../src/agenda.ts";
import { registerAsset } from "../src/assets.ts";
import { day } from "../src/contacts.ts";
import { reserve } from "../src/dispatch.ts";
import { distribution } from "../src/distribution.ts";
import { distributionPlan } from "../src/distribution-check.ts";
import { Workspace } from "../src/engine.ts";
import { fingerprint, parse } from "../src/ledger.ts";
import { brief, limits } from "../src/records.ts";
import { socialExamples } from "../src/social-input.ts";

const file = (name: string): unknown => JSON.parse(readFileSync(new URL("../../../examples/launch/" + name + ".json", import.meta.url), "utf8"));
const product = parse(S.Struct({ brief, limits }), file("product"));
const demo = parse(S.Struct({ rows: S.Array(S.JsonObject) }), file("ad-results")).rows[0];
const scenario = S.decodeUnknownSync(S.Struct({
  observations: S.Array(S.JsonObject), ad: S.Struct({ plan: distributionPlan }),
}))(file("distribution"));
const variants = {
  "google-ads": ["responsive-search", "clicks"], "meta-ads": ["instagram-feed", "link-clicks"],
  "linkedin-ads": ["single-image", "landing-page-clicks"], "tiktok-ads": ["non-spark-vertical", "destination-clicks"],
  "x-ads": ["promoted-post", "link-clicks"],
};
type Channel = keyof typeof variants;
const reviewer = "review-operator";

function setup(channel: Channel = "google-ads") {
  const w = new Workspace(":memory:");
  onTestFinished(() => w.close());
  const productId = product.brief.id;
  const channels = [...new Set([...product.brief.channels, channel])];
  w.create({ brief: { ...product.brief, channels }, limits: {
    ...product.limits, armed: true, perTask: 20_000, daily: 30_000, monthly: 40_000,
  } });
  const run = (command: string, data: unknown) => w.run(productId, command, data);
  const advance = (milliseconds: number) => run("advance", { milliseconds });
  advance(day - w.now() % day);
  const at = w.now();
  const tables = w.tables(productId);
  run("account", { id: channel, channel, sender: "Sample ad desk", dailyCap: 10, warmupDay: 15, risk: 0, suspended: false, linkFree: false });
  for (const observation of scenario.observations) run("attest", observation);
  const attest = (input: object) => run("attest", { ...input, reviewer: "Demo authority", note: "Synthetic verification" });
  const original = scenario.ad.plan;
  if (original.channel !== "meta-ads") throw new Error("Missing demonstration ad");
  const { asset, placement, ...base } = original;
  const alternatives = ["Brooklyn market tours", "Self-guided audio walks"].map(claim => ({ ...original.headline, claim }));
  if (channel === "google-ads") {
    for (const line of alternatives) attest(line);
  } else {
    const folder = mkdtempSync(join(tmpdir(), "ad-report-"));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    const video = channel === "tiktok-ads";
    const path = join(folder, video ? "preview.mp4" : "preview.png");
    writeFileSync(path, Buffer.from(video ? socialExamples.youtube.videoBase64 :
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+kvYsAAAAASUVORK5CYII=", "base64"));
    registerAsset(w, productId, { id: asset, path, description: "Reviewed sample" });
    if (video) {
      run("asset-review", { id: asset, stage: "VideoScript", evidence: "Reviewed script" });
      run("asset-review", { id: asset, stage: "VideoVoiceRender", evidence: "Reviewed audio", safetyLintPass: true });
    }
    run("asset-review", { id: asset, stage: "VideoQa", evidence: "Checked media", safetyLintPass: true, qaApproved: true });
  }
  const keyword = "audio walks";
  const variant = channel === "google-ads" ? { match: "phrase", keyword, alternatives }
    : channel === "linkedin-ads" ? { asset, members: 500, jobFunction: "marketing" }
    : channel === "tiktok-ads" ? { asset, sound: "original" }
    : channel === "x-ads" ? { asset, keyword } : { asset, placement };
  function launch(id = "first", confirm = true) {
    const plan = { ...base, ...variant, id, campaign: id, channel, accountId: channel, begins: at, ends: at + day,
      amountCents: 12_000, authorizedCents: 15_000 };
    const preview = () => {
      const result = distribution(w, productId, { op: "preview", plan });
      if (result.op !== "preview") throw new Error("Missing distribution preview");
      return result;
    };
    for (const fact of preview().required) attest(fact);
    const ready = preview();
    expect(ready.holds).toEqual([]);
    const draft = distribution(w, productId, { op: "draft", plan, preview: ready.preview });
    if (draft.op !== "draft") throw new Error("Missing placement");
    const { action } = draft;
    const actionId = action.packet.id;
    run("approve", { id: actionId, fingerprint: action.fingerprint, reviewer });
    w.store.transaction(() => reserve(tables, productId, actionId, w.now(), action.fingerprint));
    const evidence = "Private synthetic receipt " + id;
    if (confirm) run("reconcile", { id: actionId, outcome: "confirmed", evidence, reviewer });
    const [format, clickKind] = variants[channel];
    return { ...demo, actionId, fingerprint: action.fingerprint, receipt: fingerprint(evidence),
      channel, format, clickKind, from: at, through: at + 500, observed: at + 1000,
      proof: fingerprint("report-" + id), adRef: fingerprint("ad-" + id) };
  }
  const query = (value: unknown = {}) => adResults(w, productId, value);
  const preview = (rows: unknown[]) => {
    const report = query({ rows });
    if (report.op !== "preview") throw new Error("Missing report preview");
    return report;
  };
  const submit = (rows: unknown[]) => query({ rows, preview: preview(rows).preview, reviewer });
  return { w, productId, run, launch, query, preview, submit, tables, advance, at };
}

test.each(["google-ads", "meta-ads", "linkedin-ads", "x-ads", "tiktok-ads"] as const)(
  "records a reviewed %s placement without creating a response or leaking its receipt", channel => {
    const { w, launch, query, run, preview, tables, advance } = setup(channel);
    const row = launch();
    advance(1500);
    expect(query()).toMatchObject({ placements: [{ measuredCents: null, missing: true, receipt: row.receipt, last: null }] });
    const before = w.store.verify();
    const check = preview([row]);
    expect(check).toMatchObject({ canCommit: true, held: 0, measuredDeltaCents: 657,
      selected: [{ channel, spentCents: 657, clicksPerImpressionBps: 170, recommendation: "monitor" }],
      budgetCents: { baseline: { daily: 12000 }, projected: { daily: 12000 } } });
    expect(w.store.verify()).toEqual(before);
    const input = { rows: [row], preview: check.preview, reviewer };
    expect(query(input)).toMatchObject({ op: "import", replay: false, added: 1 });
    expect(tables.performance.list()).toEqual([{ actionId: row.actionId, observed: row.observed, spentCents: 657,
      impressions: 1346, clicks: 23, evidence: row.proof }]);
    const committed = w.store.verify();
    expect(query(input)).toMatchObject({ replay: true, added: 0, measuredDeltaCents: 0 });
    expect(() => query({ ...input, reviewer: "somebody-else" })).toThrow(/reviewer/);
    expect(w.store.verify()).toEqual(committed);
    expect(JSON.stringify(query())).not.toContain("Private synthetic receipt");
    expect(tables.results.list()).toEqual([]);
    expect(tables.replies.list()).toEqual([]);
    expect(query()).toMatchObject({ placements: [{ lifetimeGoalEvents: 0, last: { proof: row.proof, clickKind: row.clickKind } }] });
    run("attribute", { id: "verified", actionId: row.actionId, event: "visit", evidence: "Synthetic landing record" });
    expect(query()).toMatchObject({ placements: [{ lifetimeGoalEvents: 1 }] });
  },
);

test("adds only the cumulative increase, keeps zero distinct and flags real overspend even when approvals were higher", () => {
  const { launch, query, submit, preview, tables, advance, at } = setup();
  const row = launch();
  advance(5000);
  const zero = { ...row, impressions: 0, clicks: 0, mediaCents: 0, otherCents: 0, proof: fingerprint("zero") };
  expect(preview([zero])).toMatchObject({ canCommit: true, selected: [{ clicksPerImpressionBps: null, measuredDeltaCents: 0 }] });
  submit([zero]);
  const first = { ...row, through: at + 1500, observed: at + 2000 };
  expect(submit([first])).toMatchObject({ measuredDeltaCents: 657 });
  const revised = { ...first, through: at + 2500, observed: at + 3000, mediaCents: 12_040, otherCents: 20,
    clicks: 3_000, impressions: 1_500, proof: fingerprint("overrun") };
  expect(preview([revised])).toMatchObject({
    canCommit: true, measuredDeltaCents: 11_403, budgetCents: { baseline: { daily: 12000 }, projected: { daily: 12060 } },
    selected: [{ recommendation: "stop-over-cap", clicksPerImpressionBps: 20000 }],
  });
  submit([revised]);
  expect(query()).toMatchObject({ placements: [{ measuredCents: 12060, recommendation: "stop-over-cap" }] });
  expect(tables.actions.get(row.actionId)).toMatchObject({ state: { phase: "Confirmed" }, metrics: { spentCents: 12060 } });
  expect(tables.performance.list()).toHaveLength(3);
});

test("holds every row on duplicate references, missing cost, incompatible click basis or a stale exact preview", () => {
  const { w, launch, preview, query, submit, tables, advance, at } = setup();
  const first = launch();
  const second = launch("second");
  advance(5000);
  const audit = w.store.verify();
  for (const changed of [
    { otherCents: null }, { impressions: null }, { proof: first.proof }, { adRef: first.adRef },
    { receipt: first.receipt }, { fingerprint: first.fingerprint }, { clickKind: "link-clicks" },
    { format: "promoted-post" }, { from: at + 1 }, { through: at + day + 1 }, { observed: at + 5001 },
    { through: at + 1100 }, { impressions: 0 },
  ]) {
    const rows = [first, { ...second, ...changed }];
    const review = preview(rows);
    expect(review).toMatchObject({ canCommit: false, measuredDeltaCents: null, budgetCents: { projected: null } });
    expect(review.selected[1].holds.length).toBeGreaterThan(0);
    expect(() => query({ rows, preview: review.preview, reviewer })).toThrow(/holds/);
  }
  expect(preview([first, first]).held).toBe(2);
  expect(w.store.verify()).toEqual(audit);
  const stale = preview([first, second]).preview;
  expect(() => query({ rows: [second], preview: stale, reviewer })).toThrow(/fresh/);
  expect(submit([first])).toMatchObject({ added: 1 });
  expect(() => query({ rows: [first, second], preview: stale, reviewer })).toThrow(/holds/);
  expect(tables.performance.list()).toHaveLength(1);
  expect(tables.actions.get(second.actionId).metrics).toBeUndefined();
  expect(preview([{ ...second, adRef: first.adRef }])).toMatchObject({ canCommit: false, held: 1 });
  expect(submit([second])).toMatchObject({ added: 1 });
});

// spec/engine/index.md, "Story: Coordinate parallel agents"
test("records both placements once and carries an overrun into the remaining product budget", () => {
  const { w, productId, run, launch, query, preview, tables, advance } = setup();
  const rows = [
    { ...launch(), mediaCents: 19_400, otherCents: 0 },
    { ...launch("second"), mediaCents: 10_000, otherCents: 0 },
  ];
  advance(1500);
  const plan = preview(rows);
  expect(plan).toMatchObject({
    canCommit: true, measuredDeltaCents: 29_400, budgetCents: { projected: { daily: 31_400, overBudget: true } },
    selected: [{ recommendation: "stop-over-cap" }, { recommendation: "stop-over-budget" }],
  });
  const input = { rows, preview: plan.preview, reviewer };
  expect(query(input)).toMatchObject({ added: 2, measuredDeltaCents: 29_400 });
  const audit = w.store.verify();
  expect(query(input)).toMatchObject({ replay: true, added: 0 });
  expect(tables.performance.list()).toHaveLength(2);
  expect(w.store.verify()).toEqual(audit);
  const stops = () => agenda(w, productId).items.filter(item => item.next.command === "ad-results");
  const notices = [
    { reason: "ad-stop-over-cap", priority: 0, group: "safety", next: { pointer: "/placements/0" } },
    { reason: "ad-stop-over-budget", priority: 0, group: "safety", next: { pointer: "/placements/1" } },
  ];
  expect(stops()).toMatchObject(notices);
  run("pause", { reason: "Review the overrun" });
  expect(stops()).toMatchObject(notices);
  run("lockdown", { reviewer, reason: "Confirm provider status" });
  expect(stops()).toMatchObject(notices);
  const later = { ...rows[0], observed: w.now(), through: w.now(), proof: fingerprint("later") };
  expect(preview([later]).canCommit).toBe(false);
  expect(preview([later]).freeze).toContain("Keep the freeze in force");
  expect(() => query({ rows: [later], reviewer, preview: preview([later]).preview })).toThrow(/active/);
  expect(tables.performance.list()).toHaveLength(2);
});

test("uses the latest observation even when an older row is stored last", () => {
  const { w, launch, query, preview, submit, advance, at, tables } = setup();
  const first = launch();
  advance(5000);
  submit([first]);
  const second = { ...first, through: at + 1700, observed: at + 2000, mediaCents: 750, proof: fingerprint("second") };
  submit([second]);
  const key = fingerprint([first.actionId, first.observed]);
  w.store.transaction(() => tables.performance.put(key, tables.performance.get(key), w.now(), "restore unchanged older statement"));
  expect(query()).toMatchObject({ placements: [{ manual: false, measuredCents: 762, last: { proof: second.proof } }] });
  const next = { ...second, mediaCents: 780, proof: fingerprint("next") };
  expect(preview([{ ...next, through: at + 1300, observed: at + 1500 }]).canCommit).toBe(false);
  expect(submit([{ ...next, through: at + 2500, observed: at + 3000 }])).toMatchObject({ added: 1, measuredDeltaCents: 30 });
  expect(tables.performance.list()).toHaveLength(3);
});

test("rejects declining totals, shortened windows, changed runs, repeated proof and disguised duplicate coverage", () => {
  const { launch, query, preview, submit, advance, at, tables } = setup();
  const first = launch();
  advance(10_000);
  submit([first]);
  const next = { ...first, observed: at + 2500, through: at + 2000, proof: fingerprint("second reading") };
  expect(preview([{ ...next, clicks: 0 }]).historyReview).toContain("performance-history");
  for (const changed of [
    { mediaCents: 644, otherCents: 20 }, { otherCents: 10, mediaCents: 760 }, { clicks: 22 }, { impressions: 1345 },
    { through: first.through }, { through: first.through - 1 }, { observed: first.observed },
    { runRef: fingerprint("other run") }, { adRef: fingerprint("other ad") }, { proof: first.proof },
  ]) expect(preview([{ ...next, ...changed }]).canCommit).toBe(false);
  expect(tables.performance.list()).toHaveLength(1);
  advance(day);
  expect(query()).toMatchObject({ placements: [{ missing: true, recommendation: "verify-stop" }] });
  submit([{ ...next, through: at + day, observed: at + day + 100 }]);
  expect(query()).toMatchObject({ placements: [{ missing: false, recommendation: "verify-stop" }] });
});

test("refuses foreign, unconfirmed, manually measured or frozen placements and raw identities", () => {
  const { w, launch, query, preview, run, advance, at } = setup();
  const row = launch();
  const pending = launch("pending", false);
  advance(2000);
  expect(preview([pending]).canCommit).toBe(false);
  w.create({ ...product, brief: { ...product.brief, id: "second-product" } });
  expect(adResults(w, "second-product", { rows: [row] })).toMatchObject({ held: 1, canCommit: false });
  for (const extra of [{ currency: "EUR" }, { level: "campaign" }, { email: "private@example.test" },
    { clicks: 3.5 }, { runRef: "raw-campaign-id" }, { proof: "raw dashboard receipt" }]) {
    expect(() => query({ rows: [{ ...row, ...extra }] })).toThrow(/USD ad rows/);
  }
  const ready = preview([row]);
  run("pause", { reason: "Check billing" });
  expect(preview([row]).canCommit).toBe(false);
  expect(() => query({ rows: [row], preview: ready.preview, reviewer })).toThrow(/active/);
  run("resume", { reason: "Reviewed" });
  run("performance", { actionId: row.actionId, observed: at + 250, spentCents: 100, impressions: 10, clicks: 1, evidence: "Manual" });
  expect(query()).toMatchObject({ placements: [{ manual: true, measuredCents: 100, missing: true }] });
  expect(preview([row]).selected[0].holds).toContain("Manual performance history needs reconciliation");
  const receipts = agenda(w, product.brief.id, { group: "receipts" }).items;
  expect(receipts.find(item => item.reason === "ad-manual")).toMatchObject({
    reason: "ad-manual", priority: 1, next: { command: "ad-results", pointer: "/placements/0" },
  });
});
