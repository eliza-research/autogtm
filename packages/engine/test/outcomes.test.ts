// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Schema as S } from "effect";
import { expect, onTestFinished, test } from "vitest";
import { day } from "../src/contacts.ts";
import { reserve } from "../src/dispatch.ts";
import { Workspace } from "../src/engine.ts";
import { outcomes } from "../src/outcomes.ts";

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const proof = (key: string) => ({ ref: sha(key), proof: sha("receipt-" + key) });
const source = "https://private.example/";
const reviewer = "private-operator";
const product = "private-branch";
const template = S.decodeUnknownSync(S.Struct({ events: S.Array(S.JsonObject) }))(JSON.parse(
  readFileSync(new URL("../../../examples/launch/outcomes.json", import.meta.url), "utf8")));
const limits = { turns: 10, sends: 10, armed: true, perTask: 800, daily: 3000, monthly: 3000 };
const brief = { id: product, name: "Private product", description: "Practice", url: source, audience: "Independent venues",
  markets: ["North"], goals: ["Reach a venue"], channels: ["email","x","meta-ads"] };

function setup() {
  const w = new Workspace(":memory:");
  onTestFinished(() => w.close());
  function select(key: string, motion = "product") {
    w.create({ brief: { ...brief, id: key, motion }, limits });
    const run = (command: string, value: unknown) => w.run(key, command, value);
    run("advance", { milliseconds: 0 });
    for (const channel of brief.channels) {
      run("account", { id: channel, channel, sender: key + "-" + channel + "@private.example",
        postalAddress: "1 Private Street", dailyCap: 20, warmupDay: 20, risk: 0, suspended: false, linkFree: false });
    }
    const tables = w.tables(key);
    const step = (milliseconds: number) => run("advance", { milliseconds });
    function prepare(id: string, kind = "post", confirmed = true) {
      const channel = kind === "message" ? "email" : kind === "ad" ? "meta-ads" : "x";
      const target = kind === "message" ? { contactId: "private-contact" } : { target: "public" };
      run("draft", { id, channel, accountId: channel, kind, campaign: "private-campaign", ...target,
        ...(kind === "ad" ? { amountCents: 500 } : {}),
        rights: "Original", review: reviewer, source, body: "Private copy. 1 Private Street. Reply STOP to opt out." });
      const { fingerprint } = tables.actions.get(id);
      if (confirmed) {
        run("approve", { id, fingerprint, reviewer });
        w.store.transaction(() => reserve(tables, key, id, w.now(), fingerprint));
        run("reconcile", { id, reviewer, outcome: "confirmed", evidence: "receipt-" + id });
      }
      return { actionId: id, fingerprint };
    }
    const check = (events: unknown[]) => {
      const view = outcomes(w, key, { events });
      if (view.op !== "preview") throw new Error("Expected an import preview");
      return view;
    };
    const commit = (events: unknown[], preview = check(events).preview) => outcomes(w, key, { events, preview, reviewer });
    function report(period = "week") {
      const view = outcomes(w, key, { period });
      if (view.op !== "report") throw new Error("Expected an aggregate report");
      return view;
    }
    return { run, step, tables, prepare, check, commit, report };
  }
  return { w, select, ...select(product) };
}

test("previews the launch example, binds the exact reviewed batch and attributes out-of-order outcomes only once", () => {
  const { w, run, step, prepare, tables, check, commit, report } = setup();
  const binding = prepare("private-launch");
  const another = prepare("private-version");
  const before = w.now();
  step(40 * day);
  const [signup, sale, refund] = template.events.map((row, index) =>
    ({ ...row, ...binding, occurredAt: before + (index === 2 ? 39 * day : index + 1) }));
  const events = [refund, signup, sale];
  const audit = w.store.verify();
  const plan = check(events);
  expect(plan).toMatchObject({ added: 0, committed: false, newEvents: 3, previous: { acquisitions: 0 },
    projected: { acquisitions: 1, salesCents: 2400, refundCents: 400, revenueCents: 2000, reviewedRevenueCents: 2000 } });
  expect(w.store.verify()).toEqual(audit);
  expect(() => commit([sale, refund, signup], plan.preview)).toThrow(/preview/);
  expect(() => commit([{ ...sale, ...another }], plan.preview)).toThrow(/preview/);
  expect(tables.results.list()).toEqual([]);
  expect(commit(events, plan.preview)).toMatchObject({ added: 3, replay: false });
  const saved = w.store.verify();
  expect(commit(events, plan.preview)).toMatchObject({ added: 0, replay: true, duplicates: 3 });
  expect(commit([sale])).toMatchObject({ added: 0, replay: true });
  expect(() => commit([sale], plan.preview)).toThrow(/selection/);
  expect(w.store.verify()).toEqual(saved);
  expect(tables.results.list().map(row => row.at)).toEqual([before + 1, before + 2, before + 39 * day]);
  expect(report().totals).toEqual(plan.projected);
  expect(report("month").periods.map(row => row.revenueCents)).toEqual([2400,-400]);
  expect(report().periods.map(row => row.acquisitions)).toEqual([1,0]);
  expect(report().periods.every(row => new Date(row.startsOn).getUTCDay() === 1)).toBe(true);
  expect(report().totals).toMatchObject({ paidSpendCents: null, costPerPaidAcquisitionCents: null, responseBps: null });
  expect(run("status", {})).toMatchObject({ totals: { revenueCents: 2000, acquisitions: 1 } });
  expect(JSON.stringify([plan, report()])).not.toMatch(/private|receipt-|https:|@|fingerprint/i);
});

test("refuses ambiguous or unverifiable records, stale selections, reused proof and cross-product reattribution", () => {
  const { w, prepare, check, step, commit, select, run, tables } = setup();
  const original = prepare("first");
  const other = prepare("second");
  const internal = prepare("internal", "research");
  const draft = prepare("draft", "post", false);
  const side = select("other");
  const foreign = side.prepare("first");
  const confirmed = w.now();
  step(1);
  const event = { ...original, ...proof("signup"), occurredAt: w.now(), source: "product", event: "signup" };
  for (const change of [
    { ref: "raw-contact@private.example" }, { identity: "private" }, { count: 300 }, { evidence: "private" },
    { source: "ad-network" }, { source: "billing" }, { valueCents: 0 }, { currency: "USD" }, { originalId: "first" },
    { event: "sale", source: "billing", valueCents: 1, currency: "GBP" }, { event: "sale", source: "billing", valueCents: 5 },
    { occurredAt: confirmed }, { occurredAt: w.now() + 1 }, { fingerprint: sha("wrong") }, foreign, internal, draft,
  ]) expect(() => check([{ ...event, ...change }])).toThrow();
  expect(() => check([event, event])).toThrow(/Duplicate/);
  expect(() => check([event, { ...event, ref: sha("other") }])).toThrow(/Duplicate/);
  expect(() => outcomes(w, product, { events: [event], reviewer })).toThrow(/together/);
  expect(() => outcomes(w, product, { events: [event], preview: check([event]).preview })).toThrow(/together/);
  expect(() => outcomes(w, product, { events: Array.from({ length: 101 }, () => event) })).toThrow();
  const preview = check([event]).preview;
  run("pause", { reason: "Operator hold" });
  expect(check([event]).canCommit).toBe(false);
  expect(() => commit([event], preview)).toThrow();
  run("resume", { reason: "Resolved" });
  commit([event]);
  expect(() => check([{ ...event, ...other }])).toThrow(/attributed/);
  expect(() => check([{ ...event, proof: sha("changed-proof") }])).toThrow(/attributed/);
  expect(() => check([{ ...event, ref: sha("changed-ref") }])).toThrow(/attributed/);
  expect(() => side.check([{ ...event, ...foreign }])).toThrow(/attributed/);
  expect(tables.results.list()).toHaveLength(1);
  expect(side.tables.results.list()).toEqual([]);
});

test("protects earlier sale and credit amounts, stale previews and the downstream acquisition count", () => {
  const { w, run, prepare, step, report, check, commit, tables } = setup();
  const sale = prepare("purchase");
  const other = prepare("unrelated");
  const initial = { actionId: sale.actionId, evidence: "Private billing source" };
  run("attribute", { ...initial, id: "existing", event: "sale", valueCents: 900 });
  run("attribute", { ...initial, id: "discount", originalId: "existing", event: "refund", valueCents: 100 });
  step(1);
  const refund = { ...sale, ...proof("refund"), event: "refund", occurredAt: w.now(),
    currency: "USD", source: "billing", valueCents: 800, originalId: "existing" };
  const plan = check([refund]);
  expect(plan.projected).toMatchObject({ acquisitions: 0, manual: 2, imported: 1, reviewedRevenueCents: 0, revenueCents: 0 });
  expect(() => check([{ ...refund, ref: sha("existing") }])).toThrow(/manual/);
  expect(() => check([{ ...refund, ...other }])).toThrow(/Refund/);
  expect(() => check([{ ...refund, originalId: "discount" }])).toThrow(/Refund/);
  const extra = { ...refund, ...proof("extra"), valueCents: 1 };
  expect(() => check([extra, refund])).toThrow(/Refund/);
  run("attribute", { ...initial, id: "prior", originalId: "existing", event: "refund", valueCents: 1 });
  expect(() => commit([refund], plan.preview)).toThrow(/Refund/);
  expect(tables.results.list()).toHaveLength(3);
  const rest = { ...refund, valueCents: 799 };
  const { preview } = check([rest]);
  run("attribute", { ...initial, id: "meeting", event: "meeting" });
  expect(() => commit([rest], preview)).toThrow(/preview/);
  expect(report().totals).toMatchObject({ acquisitions: 1, revenueCents: 799 });
  commit([rest]);
  expect(report().totals).toMatchObject({ acquisitions: 0, salesCents: 900, refundCents: 900, revenueCents: 0 });
  expect(run("campaign-health", { campaign: "private-campaign" })).toMatchObject({ acquisitions: 0 });
});

test("counts verified hiring milestones separately from commitments, cash received and product revenue", () => {
  const { w, select } = setup();
  for (const motion of ["job", "recruit", "fundraise", "gpu"]) {
    const { prepare, step, commit, check, report } = select(motion, motion);
    const target = prepare("outreach");
    step(1);
    const entry = (event: string, source: string, valueCents?: number) => ({
      ...target, ...proof(motion + event), occurredAt: w.now(), source, event, ...(valueCents ? { currency: "USD", valueCents } : {}),
    });
    const interview = entry("interview", "hiring");
    const funded = entry("funded", "finance", 700);
    if (motion === "job" || motion === "recruit") {
      expect(() => check([funded])).toThrow(/motion/);
      commit([entry("application", "hiring"), interview, entry("offer", "hiring"), entry("hire", "hiring")]);
      expect(report().totals).toMatchObject({ acquisitions: 1, events: { interview: 1, offer: 1, hire: 1 }, fundedCents: 0 });
    } else if (motion === "fundraise") {
      expect(() => check([interview])).toThrow(/motion/);
      commit([entry("commitment", "finance", 1000)]);
      expect(report().totals).toMatchObject({ acquisitions: 0, committedCents: 1000, fundedCents: 0 });
      commit([funded]);
      expect(report().totals).toMatchObject({ acquisitions: 1, committedCents: 1000, fundedCents: 700, revenueCents: 0 });
    } else {
      commit([entry("sale", "billing", 1100)]);
      expect(report().totals).toMatchObject({ salesCents: 1100, acquisitions: 1 });
    }
  }
});

test("reports known paid cost only with measured spend and a distinct acquisition", () => {
  const { w, prepare, step, report, run, commit } = setup();
  const target = prepare("paid", "ad");
  step(1);
  commit(["signup", "activation"].map(event => ({ ...target, ...proof(event), event, source: "product", occurredAt: w.now() })));
  expect(report().totals).toMatchObject({ paidAcquisitions: 1, costPerPaidAcquisitionCents: null });
  run("performance", { actionId: target.actionId, observed: w.now(), impressions: 35, clicks: 1, spentCents: 45, evidence: "Private" });
  expect(report().totals).toMatchObject({ paidAcquisitions: 1, paidSpendCents: 45, costPerPaidAcquisitionCents: 45, convertingPublicationsWithoutIdentity: 1, costPerIdentifiedCustomerCents: null });
});

test("deduplicates direct recipients and counts actual human replies while leaving ambiguous responses unresolved", () => {
  const { w, run, prepare, report, check, step, commit } = setup();
  const from = "fictional@private.example";
  run("contact", { id: "private-contact", name: "Private recipient", company: "Private store", segment: "Local", role: "buyer",
    profiles: { email: from }, sources: [source], timeZone: "UTC", basis: "consent", permission: "Requested a demo",
    minor: false, banned: false, fit: { audience: true, market: true, stage: false, size: false } });
  const first = prepare("welcome", "message");
  const second = prepare("next", "message");
  step(1);
  const signup = { ...first, ...proof("new"), event: "signup", source: "product", occurredAt: w.now() };
  commit([signup, { ...second, ...proof("active"), source: "product", event: "activation", occurredAt: w.now() }]);
  const thread = { from, actionId: first.actionId };
  run("reply", { ...thread, id: "yes", body: "Yes please!" });
  run("reply", { ...thread, id: "thanks", body: "Thanks for sharing." });
  run("reply", { ...thread, id: "away", body: "Out of office", headers: { "auto-submitted": "auto-replied" } });
  expect(report().totals).toMatchObject({ delivered: 1, responders: 1, humanReplies: 2, responseBps: 10000, acquisitions: 1 });
  run("reply", { ...thread, id: "unmatched", from: "other@private.example", body: "STOP" });
  expect(report().totals).toMatchObject({ responders: 1, ambiguousReplies: 1, responseBps: null });
  expect(JSON.stringify(report())).not.toMatch(/private|@|thanks/i);
  run("forget", { id: "private-contact" });
  expect(() => check([signup])).toThrow(/matching confirmed/);
  expect(report().totals.acquisitions).toBe(1);
});

test("separates buyers on a public ad and withholds lifetime costs from calendar windows", () => {
  const { w, prepare, step, report, run, commit, check } = setup();
  const ad = prepare("broadcast","ad");
  const second = prepare("return","ad");
  step(1);
  const conversion = (key:string, customer:string) => ({ ...ad, ...proof(key), source:"product",
    event:"signup", subject:sha(customer), occurredAt:w.now() });
  const original = conversion("first","buyer-one");
  const backup = { ...ad, ...proof("unspecified"), source:"product", event:"activation", occurredAt:w.now() };
  commit([original,backup]);
  run("performance",{actionId:ad.actionId,observed:w.now(),impressions:15,clicks:2,spentCents:10,evidence:"First reading"});
  step(day*14);
  const later = [conversion("two","buyer-two"),conversion("three","buyer-three"),
    {...conversion("follow","buyer-one"),...second,event:"activation"}];
  const receipt = check(later);
  commit(later,receipt.preview);
  run("performance",{actionId:second.actionId,observed:w.now(),impressions:25,clicks:2,spentCents:42,evidence:"Second ad"});
  run("performance",{actionId:ad.actionId,observed:w.now(),impressions:55,clicks:5,spentCents:59,evidence:"Cumulative"});
  expect(commit(later,receipt.preview)).toMatchObject({replay:true,added:0});
  const view = report();
  expect(view.totals).toMatchObject({ acquisitions:3,identifiedAcquisitions:3,convertingPublicationsWithoutIdentity:0,
    paidSpendCents:101,paidAcquisitions:3,costPerPaidAcquisitionCents:34,costPerIdentifiedCustomerCents:34 });
  expect(view.periods.map(row => row.acquisitions)).toEqual([1,2]);
  for (const period of view.periods) {
    expect(period).toMatchObject({paidSpendCents:null,costPerPaidAcquisitionCents:null,costPerIdentifiedCustomerCents:null});
  }
  expect(JSON.stringify(view)).not.toContain(original.subject);
  expect(run("status",{})).toMatchObject({totals:{acquisitions:3}});
  const invalid = conversion("collision","buyer-four");
  expect(() => check([{...invalid, subject:invalid.proof}])).toThrow(/separate subject/);
  expect(() => check([{...invalid, subject:"someone@example.com"}])).toThrow(/personal fields/);
});

test("reserves explicit proof digests across manual entries and first-party imports in both directions", () => {
  const {w,prepare,select,run,step,commit} = setup();
  const post = prepare("post");
  const other = select("second-workspace-product");
  const target = other.prepare("alternate");
  step(1);
  const signup = { ...post, ...proof("unique"), event:"signup",source:"product",occurredAt:w.now() };
  commit([signup]);
  const manual = { actionId:target.actionId,id:"first-manual",event:"signup",evidence:signup.proof };
  expect(() => other.run("attribute",manual)).toThrow(/proof/);
  const evidence = sha("a different order");
  other.run("attribute",{...manual,evidence});
  expect(() => run("attribute",{...manual,actionId:post.actionId,evidence})).toThrow(/proof/);
  expect(() => commit([{...signup,ref:sha("distinct"),proof:evidence}])).toThrow(/already attributed/);
});

test("first-party reports identify the selected target adapter", () => {
  const { w } = setup();
  const adapter: unknown = JSON.parse(readFileSync(new URL("../../../examples/targets/contribution.json", import.meta.url), "utf8"));
  const id = "contributor-community";
  w.create({ brief: { ...brief, id }, limits }, adapter);
  expect(outcomes(w, id)).toMatchObject({ op: "report", motion: "contribution" });
});
