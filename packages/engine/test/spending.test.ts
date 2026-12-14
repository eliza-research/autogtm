// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema as S } from "effect";
import { expect, onTestFinished, test } from "vitest";
import { reserve } from "../src/dispatch.ts";
import { Workspace } from "../src/engine.ts";
import type { Action, draft } from "../src/records.ts";
import { campaignHealth, checkSpend, summarizeCost } from "../src/spending.ts";

const product = "trial", campaign = "pilot";
const limits = { turns: 10, sends: 50, perTask: 5000, daily: 10000, monthly: 20000, armed: true };
const source = "https://field.example/pilot";
const copy = { campaign, source, body: "Visit the pilot", target: "Local venues", rights: "Original", review: "Approved" };

function rehearsal(file = ":memory:") {
  const workspace = new Workspace(file);
  onTestFinished(() => workspace.close());
  const channels = ["email", "meta-ads", "newswire", "google-ads"];
  workspace.create({ brief: {
    id: product, name: "Trial", url: source, description: "Local rehearsal", audience: "Venues",
    markets: ["East"], goals: ["Pilot"], channels,
  }, limits });
  const tables = workspace.tables(product);
  const run = (command: string, value: unknown) => workspace.run(product, command, value);
  run("advance", { milliseconds: 0 });
  for (const channel of channels) {
    run("account", { id: channel, channel, sender: channel === "email" ? "trial@field.example" : "Account " + channel,
      postalAddress: "1 Pilot Lane",
      dailyCap: 50, warmupDay: 20, risk: 0, suspended: false, linkFree: true });
  }
  function approve(input: typeof draft.Type) {
    run("draft", input);
    const { fingerprint } = tables.actions.get(input.id);
    run("approve", { id: input.id, fingerprint, reviewer: "Rehearsal operator" });
    return tables.actions.get(input.id);
  }
  const ad = (id: string, amountCents: number, name = campaign) =>
    approve({ ...copy, id, campaign: name, amountCents, kind: "ad", channel: "meta-ads", accountId: "meta-ads" });
  const claim = (row: Action) => workspace.store.transaction(() =>
    reserve(tables, product, row.packet.id, workspace.now(), row.fingerprint));
  function finish(row: Action, outcome = "confirmed") {
    claim(row);
    return run("reconcile", { id: row.packet.id, outcome, reviewer: "Operator", evidence: "Synthetic receipt " + row.packet.id });
  }
  const check = (row: Action) => workspace.store.transaction(() =>
    checkSpend(tables, tables.actions.get(row.packet.id), tables.actions.list(), workspace.now()));
  function message(id: string, contactId: string) {
    if (!tables.contacts.find(contactId)) run("contact", {
      id: contactId, name: contactId, company: "Venue", segment: "Local", role: "buyer",
      profiles: { email: contactId + "@venue.example" },
      sources: [source], timeZone: "UTC", basis: "consent", permission: "Requested the pilot", minor: false, banned: false,
      fit: { audience: true, market: true, stage: true, size: true },
    });
    return approve({ id, campaign, kind: "message", channel: "email", accountId: "email", contactId,
      body: "Pilot details. 1 Pilot Lane. Reply STOP to opt out.", source });
  }
  return { workspace, tables, run, approve, ad, claim, finish, check, message };
}

// spec/engine/index.md, "Story: Review one exact action before release"
// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
// spec/engine/marketingPolicy.md, "Story: Enforce anti-fraud payout caps, BD deal bounds, and bandit eligibility"
test("a late STOP from one of two recipients blocks a reviewed ad despite repeat touches", () => {
  const { workspace, tables, run, ad, message, check, finish, claim } = rehearsal();
  finish(message("invite", "mira"));
  finish(message("venue", "ravi"));
  finish(message("follow-up", "mira"));
  finish(message("bounce", "pat"));
  expect(run("reply", { id: "failed", actionId: "bounce", from: "pat@venue.example",
    body: "550 5.1.1 Recipient address rejected" })).toMatchObject({ type: "bounce" });
  finish(message("pending", "lee"), "uncertain");
  const buy = ad("promo", 1200);
  check(buy);
  run("reply", { id: "positive", actionId: "invite", from: "mira@venue.example", body: "Yes please!" });
  run("reply", { id: "stop", actionId: "venue", from: "ravi@venue.example", body: "STOP" });
  const audit = workspace.store.verify();
  expect(() => claim(buy)).toThrow(/Wilson.*STOP.*1\/2/);
  expect(tables.actions.get("promo")).toEqual(buy);
  expect(workspace.store.verify()).toEqual(audit);
  run("reply", { id: "again", actionId: "venue", from: "ravi@venue.example", body: "Reported as spam" });
  const health = campaignHealth(tables, campaign);
  expect(health).toMatchObject({ allowed: false, contactedCount: 2, stoppedCount: 1, stopRateBps: 5000 });
  expect(health.wilsonLowerBound95).toBeCloseTo(0.09453, 5);
  run("forget", { id: "ravi" });
  expect(() => claim(buy)).toThrow(/Wilson.*STOP.*1\/2/);
  expect(claim(ad("other", 1200, "other")).state.phase).toBe("Reserved");
});

// spec/engine/marketingPolicy.md, "Story: Enforce anti-fraud payout caps, BD deal bounds, and bandit eligibility"
test("confirmed ad exposure samples CPA without diluting STOP, and full refunds remove a distinct acquisition", () => {
  const { workspace, tables, run, ad, message, check, finish, claim } = rehearsal();
  finish(message("a", "mira"));
  finish(message("b", "ravi"));
  finish(ad("paid", 4290));
  const buy = ad("next", 100);
  const measure = (views: number) => run("measure", { actionId: "paid", observed: workspace.now(), views, evidence: "Local views" });
  measure(97);
  expect(campaignHealth(tables, campaign)).toMatchObject({ exposures: 99, acquisitions: 0, cpaCents: null, allowed: true });
  check(buy);
  run("advance", { milliseconds: 1 });
  measure(98);
  expect(() => claim(buy)).toThrow(/CPA.*2145.*4290/);
  run("advance", { milliseconds: 1 });
  run("measure", { actionId: "paid", observed: workspace.now(), views: null, likes: 2, evidence: "Partial report" });
  expect(run("campaign-health", { campaign })).toMatchObject({ adImpressions: 98, assessedCpaCents: 4290, cpaCents: null });
  expect(() => claim(buy)).toThrow(/CPA/);
  run("attribute", { id: "signup", actionId: "a", event: "signup", evidence: "Signup" });
  run("attribute", { id: "activated", actionId: "a", event: "activation", evidence: "Same person" });
  expect(campaignHealth(tables, campaign)).toMatchObject({ exposures: 100, acquisitions: 1, cpaCents: 4290, allowed: false });
  run("attribute", { id: "sale", actionId: "b", event: "sale", valueCents: 3000, evidence: "Pilot" });
  const refund = { actionId: "b", originalId: "sale", event: "refund", valueCents: 1500, evidence: "Returned" };
  run("attribute", { ...refund, id: "part" });
  expect(campaignHealth(tables, campaign)).toMatchObject({ acquisitions: 2, targetCpaCents: 858, cpaCents: 2145, allowed: true });
  check(buy);
  run("attribute", { ...refund, id: "rest" });
  expect(() => claim(buy)).toThrow(/CPA/);
  run("reply", { id: "report", actionId: "b", from: "ravi@venue.example", body: "Reported as spam" });
  expect(campaignHealth(tables, campaign)).toMatchObject({ contactedCount: 2, stoppedCount: 1, adImpressions: 98 });
  expect(() => claim(buy)).toThrow(/STOP/);
});

// spec/engine/marketingPolicy.md, "Story: Enforce anti-fraud payout caps, BD deal bounds, and bandit eligibility"
test("a fractional CPA breach survives display rounding, duplicate outcomes and a lower external estimate", () => {
  const { workspace, run, ad, finish, claim } = rehearsal();
  for (const actionId of ["first", "second", "third"]) {
    finish(ad(actionId, actionId === "third" ? 2146 : 2145));
    for (const event of ["signup", "activation"]) {
      run("attribute", { id: actionId + "-" + event, actionId, event, evidence: "One registration" });
    }
  }
  run("measure", { actionId: "first", views: 100, observed: workspace.now(), evidence: "Ad views" });
  run("campaign-signal", { signal: { campaign, cpaCents: 1000 }, url: source, observedOn: "2025-01-01",
    reviewer: "Rehearsal operator", note: "Lower estimate" });
  expect(run("campaign-health", { campaign })).toMatchObject({
    spentCents: 6436, acquisitions: 3, cpaCents: 2145, assessedCpaCents: 2146, allowed: false,
  });
  expect(() => claim(ad("fourth", 100))).toThrow(/CPA.*2145.*2146/);
});

test("old uncertain and reserved costs cross UTC boundaries, settled charges expire and cancellations free capacity", () => {
  const { workspace, tables, run, ad, approve, claim, finish, check } = rehearsal();
  const advanceTo = (time: number) => run("advance", { milliseconds: time - workspace.now() });
  advanceTo(Date.UTC(2090, 0, 31, 23, 59));
  finish(ad("old", 500));
  finish(ad("cancelled", 400), "cancelled");
  finish(ad("pending", 600), "uncertain");
  claim(approve({ ...copy, id: "release", accountId: "newswire", channel: "newswire", kind: "submit", amountCents: 200 }));
  advanceTo(Date.UTC(2090, 1, 1));
  expect(summarizeCost(tables.actions.list(), workspace.now())).toEqual({ daily: 800, monthly: 800, held: 800, total: 500 });
  const buy = approve({ ...copy, id: "other", campaign: "other", accountId: "google-ads", channel: "google-ads",
    kind: "ad", amountCents: 200 });
  run("limits", { ...limits, daily: 1000, monthly: 1000 });
  check(buy);
  run("limits", { ...limits, daily: 999 });
  expect(() => claim(buy)).toThrow(/UTC daily/);
  run("limits", { ...limits, monthly: 999 });
  expect(() => claim(buy)).toThrow(/UTC monthly/);
  expect(campaignHealth(tables, campaign)).toMatchObject({ spentCents: 500, acquisitions: 0 });
});

test("campaign-specific FTC failures and attested CPA stay effective after reopening and cannot lower local risk", () => {
  const dir = mkdtempSync(join(tmpdir(), "autogtm-spend-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "trial.sqlite");
  const { workspace, tables, run, approve, ad, check, claim } = rehearsal(file);
  const buy = approve({ ...copy, id: "release", accountId: "newswire", channel: "newswire", kind: "submit", amountCents: 100 });
  const evidence = { url: source, observedOn: "2025-01-01", reviewer: "Test operator", note: "Local outcome report" };
  const attest = (signal: unknown) => run("campaign-signal", { signal, ...evidence });
  run("attest", { ...evidence, claim: "Ordinary research about FTC disclosures" });
  expect(() => attest({ campaign, ftcFailCount: -1 })).toThrow();
  expect(() => attest({ campaign })).toThrow();
  expect(() => attest({ campaign, cpaCents: 1.25 })).toThrow();
  run("attest", { ...evidence, claim: "F59:broken:{\"cpaCents\":-1}" });
  expect(() => claim(ad("broken", 50, "broken"))).toThrow(/Invalid campaign/);
  check(buy);
  const failure = { campaign, ftcFailCount: 1 };
  attest(failure);
  attest(failure);
  attest({ campaign, ftcFailCount: 0 });
  expect(run("campaign-health", { campaign })).toMatchObject({ ftcFailCount: 1, allowed: false });
  expect(() => claim(buy)).toThrow(/FTC/);
  workspace.create({ brief: { ...tables.products.get(product).brief, id: "unrelated" }, limits });
  expect(workspace.run("unrelated", "campaign-health", { campaign })).toMatchObject({ ftcFailCount: 0, allowed: true });
  const other = ad("other", 200, "pilot2");
  check(other);
  attest({ campaign: "pilot2", cpaCents: 2146 });
  attest({ campaign: "pilot2", cpaCents: 1 });
  const reader = new Workspace(file);
  try {
    const reopened = reader.tables(product);
    const audit = reader.store.verify();
    for (const [id, reason] of [["release", "FTC"], ["other", "CPA"]]) {
      const action = reopened.actions.get(id);
      expect(() => reader.store.transaction(() => reserve(reopened, product, id, reader.now(), action.fingerprint))).toThrow(reason);
      expect(reopened.actions.get(id).state).toEqual({ phase: "Approved", attempts: 0 });
    }
    expect(reader.store.verify()).toEqual(audit);
  } finally { reader.close(); }
});

test("billing, lockdown, positive caps and overdue reviews are rechecked before funds are held", () => {
  const { tables, run, ad, claim, check } = rehearsal();
  const buy = ad("paid", 100);
  run("limits", { ...limits, armed: false });
  expect(() => check(buy)).toThrow(/Billing/);
  run("limits", { ...limits, perTask: 99 });
  expect(() => check(buy)).toThrow(/per-task/);
  run("limits", limits);
  const order = { reviewer: "Owner", reason: "Exercise emergency stop" };
  run("lockdown", order);
  expect(() => check(buy)).toThrow(/lockdown/);
  run("unlock", order);
  run("draft", { ...copy, id: "stale", accountId: "newswire", channel: "newswire", kind: "submit" });
  run("advance", { milliseconds: 86400001 });
  expect(() => check(buy)).toThrow(/queue pressure/);
  const { fingerprint } = tables.actions.get("stale");
  run("approve", { id: "stale", fingerprint, reviewer: "Rehearsal operator" });
  check(buy);
  expect(claim(buy).state).toEqual({ phase: "Reserved", attempts: 1 });
});

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
// spec/engine/index.md, "Story: Produce and track marketing videos"
test("matches verified recipients, manual stops, net acquisitions and recorded spend across reports", () => {
  const { tables, run, workspace, ad, message, check, finish } = rehearsal();
  finish(ad("audience",500));
  const initial = { actionId:"audience",observed:workspace.now(),spentCents:300,impressions:500,clicks:10,evidence:"Local delivery" };
  run("performance",initial);
  expect(summarizeCost(tables.actions.list(),workspace.now())).toMatchObject({daily:500,total:300});
  expect(run("performance",initial)).toEqual(initial);
  expect(() => run("performance",{...initial,spentCents:700})).toThrow("fresh");
  run("advance",{milliseconds:100});
  const next = {...initial,observed:workspace.now(),spentCents:800,impressions:1050};
  run("performance",next);
  expect(run("performance-history",{id:"audience"})).toEqual([initial,next]);
  run("limits",{...limits,daily:1200});
  expect(() => check(ad("excess",500))).toThrow("UTC daily");
  for (const name of ["ravi","pat","lee","sam"]) finish(message(name,name));
  finish(message("again","ravi"));
  run("reply",{id:"positive",actionId:"ravi",from:"ravi@venue.example",body:"Yes please!"});
  run("reply",{id:"again",actionId:"again",from:"ravi@venue.example",body:"Yes please!"});
  run("reply",{id:"bounce",actionId:"pat",from:"pat@venue.example",body:"550 5.1.1 Recipient address rejected"});
  run("reply",{id:"stray",actionId:"sam",from:"someone@other.example",body:"STOP"});
  run("stop",{contactId:"lee",reason:"Requested in person"});
  for (const event of ["signup","activation","sale"]) run("attribute",{id:event,event,actionId:"ravi",evidence:"Local conversion",
    ...(event === "sale" ? {valueCents:120} : {})});
  run("attribute",{id:"sale-2",event:"sale",actionId:"sam",evidence:"Local conversion",valueCents:50});
  run("attribute",{id:"refund",event:"refund",actionId:"sam",evidence:"Returned",valueCents:50,originalId:"sale-2"});
  const report = run("status",{});
  expect(report).toMatchObject({totals:{sent:5,delivered:3,replies:1,positive:1,bounced:1,responseBps:3333,
    acquisitions:1,spendCents:800,revenueCents:120}});
  expect(S.decodeUnknownSync(S.Struct({channels:S.Array(S.Json)}))(report).channels).toEqual(expect.arrayContaining([
    expect.objectContaining({channel:"email",views:null,clicks:null,conversions:1}),
    expect.objectContaining({channel:"meta-ads",views:1050,clicks:10,spendCents:800}),
    expect.objectContaining({channel:"meta-ads",impressions:1050,latestVideo:null}),
  ]));
  expect(campaignHealth(tables,campaign)).toMatchObject({contactedCount:3,stoppedCount:1,acquisitions:1,spentCents:800});
  expect(() => run("performance",{...next,actionId:"lee"})).toThrow("confirmed");
});

// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
test.each([false,true])("a hand-entered ad or wire needs a verified plan even with live billing set to %s", armed => {
  const dir = mkdtempSync(join(tmpdir(),"autogtm-live-placement-"));
  const w = new Workspace(join(dir,"workspace.sqlite"),false);
  onTestFinished(() => {w.close(); rmSync(dir,{recursive:true,force:true});});
  const channels=["meta-ads","newswire"];
  w.create({brief:{id:product,motion:"recruit",name:"Hiring",url:source,description:"A recruiting brief",
    audience:"Teams",goals:["One hire"],markets:["Local"],channels},limits:{...limits,armed}});
  for (const channel of channels) {
    w.run(product,"account",{id:channel,channel,sender:"Studio",dailyCap:5,warmupDay:10,risk:0,suspended:false,linkFree:true});
    w.run(product,"draft",{...copy,id:channel,accountId:channel,channel,kind:channel==="newswire"?"submit":"ad",amountCents:200});
    const tables=w.tables(product);
    const {fingerprint}=tables.actions.get(channel);
    expect(() => w.run(product,"approve",{id:channel,fingerprint,reviewer:"Operator"})).toThrow("through distribution");
    expect(() => w.store.transaction(()=> reserve(tables,product,channel,w.now(),fingerprint))).toThrow("through distribution");
    expect(tables.actions.get(channel).state).toEqual({phase:"Draft",attempts:0});
  }
});

// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
test("research, generation and archival activity cannot satisfy the paid acquisition guard", () => {
  const {tables,workspace,run,approve,ad,finish,claim}=rehearsal();
  finish(ad("paid",4290));
  run("measure",{actionId:"paid",observed:workspace.now(),views:100,evidence:"Observed exposure"});
  finish(approve({...copy,id:"publication",channel:"newswire",accountId:"newswire",kind:"post"}));
  for (const kind of ["research","generate","record","archive"] as const) {
    const row=approve({...copy,id:kind,channel:"newswire",accountId:"newswire",kind,target:"publication"});
    finish(row);
    expect(() => run("attribute",{id:"signup-"+kind,actionId:kind,event:"signup",evidence:"Report"})).toThrow("after outreach");
  }
  expect(tables.results.list()).toHaveLength(0);
  expect(campaignHealth(tables,campaign)).toMatchObject({exposures:100,acquisitions:0,allowed:false});
  expect(() => claim(ad("next",100))).toThrow(/CPA/);
});
