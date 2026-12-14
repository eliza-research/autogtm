// spec/engine/index.md, "Story: Qualify a job, recruiting mandate or compute deal"
// spec/engine/index.md, "Story: Qualify companies and manage introductions"
// spec/engine/index.md, "Story: Research markets and search visibility"
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema as S } from "effect";
import { afterEach, aroundAll, beforeEach, expect, it } from "vitest";
import { agenda } from "../src/agenda.ts";
import { day } from "../src/contacts.ts";
import { Workspace } from "../src/engine.ts";
import type { ResearchBrowser } from "../src/research.ts";
import { investorMap } from "../src/investor-map.ts";
import { brief } from "../src/records.ts";

const file = (path: string): unknown => JSON.parse(readFileSync(new URL("../../../" + path, import.meta.url), "utf8"));
const documents = S.Struct({ launch: S.Struct({ brief }), research: S.Array(S.Struct({ url: S.String, html: S.String })) });
const { launch, research } = S.decodeUnknownSync(documents)(file("resources/investor-map.json"));
const example = file("examples/motions/investor-map.json");
const id = launch.brief.id;
const url = "https://fund.example/mandate";
const round = { targetUsd: 300000, checkUsd: 100000, sectors: ["AI"], stage: "Seed", geographies: ["United States"] };
const mandate = { reviewed: true, conflict: false, sectors: ["AI"], stages: ["Seed"], geographies: ["United States"],
  minCheckUsd: 100000, maxCheckUsd: 200000 };
const fund = { name: "Demo Fund", domain: "fund.example", urls: [url], mandate };
const input = { briefRevision: 0, goal: launch.brief.goals[0], round, funds: [fund] };
const check = "Initial check size: USD 100,000 to USD 200,000.";
const fields = "<p>Investment sectors: AI.</p><p>Investment geography: United States.</p><p>Investment stages: Seed.</p>";
const header = "<h1>Demo Fund</h1><p>Our mandate</p>";
const html = header + fields + "<p>" + check + "</p>";
const preview = S.decodeUnknownSync(S.Struct({ preview: S.String }));
const source = S.Struct({ url: S.String, claim: S.String, observedOn: S.String });
const review = S.decodeUnknownSync(S.Struct({ review: S.Struct({ ready: S.Boolean,
  sources: S.Array(S.Struct({ ...source.fields, id: S.String, supported: S.Boolean, origin: S.String })) }) }));
const person = (key: string) => ({
  id: key, name: "Private Person", company: fund.name, role: "investor", segment: "Private desk", timeZone: "UTC",
  profiles: { email: key + "@fund.example" }, sources: [url], minor: false, banned: false, basis: "intro",
  permission: "Private permission", introduction: "Private advisor introduction",
  fit: { audience: false, market: false, stage: false, size: false },
});
let browser: ResearchBrowser;
aroundAll(run => Workspace.withResearchBrowser(shared => {
  browser = shared;
  return run();
}));
let w: Workspace;
beforeEach(() => {
  w = new Workspace(":memory:", true, browser);
  w.create(launch);
  w.run(id, "advance", { milliseconds: 0 });
});
afterEach(() => {
  w.close();
  expect(browser.activeContexts).toBe(0);
});
const map = (changes: object = {}) => investorMap(w, id, { ...input, ...changes }).funds[0];
const linked = (contactId: string) => map({ funds: [{ ...fund, contactId }] });

it("returns dated, unconfirmed findings only for the fitting example and leaves the entire ledger untouched", async () => {
  for (const page of research) await w.research(id, page);
  const before = w.store.verify();
  const report = investorMap(w, id, example);
  expect(report).toMatchObject({ productId: id, simulated: true, briefRevision: 0,
    round: { checkPercentOfTarget: 12.5 }, rollup: { funds: 2, candidates: 1, held: 1 } });
  const [seed, growth] = report.funds;
  expect(seed).toMatchObject({ decision: "candidate", score: 80, introduction: "missing",
    fit: { sectors: ["Operations software"], geographies: ["United States"], stage: true, check: true, sources: 2 },
    qualification: { missing: ["introduction"], details: { motion: "fundraise", thesisFit: { confirmed: false },
      stageFit: { confirmed: false }, checkFit: { confirmed: false, fact: "Initial check size: USD 50,000 to USD 250,000." } } } });
  expect(seed.qualification?.review).toHaveLength(4);
  const tables = w.tables(id);
  for (const citation of Object.values(seed.citations)) {
    const row = tables.research.list().find(item => item.url === citation.source);
    expect(row?.facts).toContain(citation.fact);
    expect(citation.observedOn).toBe(report.asOf.slice(0, 10));
  }
  expect(growth).toMatchObject({ decision: "gap", score: 45, fit: { stage: false, check: false }, qualification: null });
  expect(growth.gaps).toContain("Stage outside mandate.");
  expect(growth.gaps).toContain("Intended check outside mandate.");
  expect(investorMap(w, id, example)).toEqual(report);
  expect(w.store.transaction(() => investorMap(w, id, example))).toEqual(report);
  expect([tables.contacts.list(), tables.opportunities.list(), tables.actions.list(), tables.qualifications.list()]).toEqual([[], [], [], []]);
  expect(w.store.verify()).toEqual(before);
}, 90_000);

it("compares whole USD amounts inclusively and checks every declared page", async () => {
  await w.research(id, { url, html });
  expect(investorMap(w, id, input).round.checkPercentOfTarget).toBe(33.33);
  for (const checkUsd of [100000, 200000]) {
    expect(map({ round: { ...round, checkUsd } })).toMatchObject({ decision: "candidate", score: 75, fit: { check: true } });
  }
  for (const checkUsd of [99999, 200001]) {
    expect(map({ round: { ...round, checkUsd } })).toMatchObject({ decision: "gap", fit: { check: false }, qualification: null });
  }
  expect(map({ round: { ...round, stage: "Pre-Seed" } }).fit.stage).toBe(false);
  expect(map({ round: { ...round, sectors: ["Retail"] } }).fit.sectors).toEqual([]);
  for (const partial of [{ reviewed: false, conflict: false }, { reviewed: true, conflict: false, stages: ["Seed"] }]) {
    expect(map({ funds: [{ ...fund, mandate: partial }] })).toMatchObject({ decision: "gap", qualification: null });
  }
  expect(map({ funds: [{ ...fund, mandate: { ...mandate, conflict: true } }] })).toMatchObject({ decision: "conflict", score: 0 });
  expect(map({ funds: [{ ...fund, urls: [url, "https://fund.example/missing"] }] })).toMatchObject({ decision: "held", qualification: null });
  expect(map({ funds: [{ ...fund, urls: ["https://fund.example/missing"] }] })).toMatchObject({ decision: "gap", score: 0, citations: {} });
}, 90_000);

it("holds a percentage even when it equals the exact fixed check and accepts only the explicit USD amount", async () => {
  const fixed = { ...input, round: { ...round, targetUsd: 50, checkUsd: 50 },
    funds: [{ ...fund, mandate: { ...mandate, minCheckUsd: 50, maxCheckUsd: 50 } }] };
  await w.research(id, { url, html: header + fields + "<p>Initial check: USD 50%.</p><p>Initial check: 50 percent.</p><p>Fund size: USD 50.</p>" });
  expect(investorMap(w, id, fixed).funds[0]).toMatchObject({ decision: "gap", fit: { check: false }, qualification: null });
  await w.research(id, { url, html: header + fields + "<p>Initial check: USD 50.</p>" });
  expect(investorMap(w, id, fixed)).toMatchObject({ round: { checkPercentOfTarget: 100 },
    funds: [{ decision: "candidate", fit: { check: true }, citations: { check: { fact: "Initial check: USD 50." } } }] });
}, 90_000);

it("rejects name, portfolio and substring matches, hidden text, metadata, percentages and unrelated dollar amounts", async () => {
  const noise = "<title>Investment sectors: AI.</title><meta name='description' content='Investment stages: Seed.'>" +
    "<h1>Demo Fund</h1><p>Demo Fund invested in Seed companies based in United States in 2020.</p>" +
    "<p>Retail tools and training. Seedlings in the United States.</p><p hidden>Investment geography: United States.</p>" +
    "<p>Our assets grew from USD 100,000 to USD 200,000.</p><p>Initial check size: USD 100,000 to USD 200,000%.</p>" +
    "<p>Initial check size: USD 100,000 to USD 200,000.50.</p><p>Portfolio: 100000, 200000.</p><p>Private Person 212 555 0123</p>";
  await w.research(id, { url, html: noise });
  expect(map()).toMatchObject({ decision: "gap", score: 0, fit: { sectors: [], geographies: [], stage: false, check: false, sources: 0 } });
  expect(Object.keys(map().citations)).toEqual(["identity"]);
  expect(JSON.stringify(map())).not.toMatch(/Private Person|212 555|portfolio|assets grew/i);
  await w.research(id, { url, html: header + "<p>Investment sectors: Retail.</p><p>Investment geography: United States Minor Outlying Islands.</p>" +
    "<p>Investment stage: Pre-Seed.</p><p>Initial check size: USD 1000000 to USD 2000000.</p>" });
  expect(map()).toMatchObject({ decision: "conflict", score: 0, fit: { sectors: [], geographies: [], stage: false, check: false } });
  await w.research(id, { url, html: html.replace("Demo Fund", "Demo Fund Partners") });
  expect(map()).toMatchObject({ decision: "gap", score: 0, citations: {}, qualification: null });
}, 90_000);

it("holds conflicts and exclusions, expires at the boundary and never revives superseded evidence", async () => {
  await w.research(id, { url, html: html.replace("Our mandate", "We no longer invest at Seed.") });
  expect(map()).toMatchObject({ decision: "conflict", qualification: null });
  await w.research(id, { url, html: html + "<p>We exclude AI.</p>" });
  expect(map().decision).toBe("conflict");
  await w.research(id, { url, html: html + "<p>Initial check size: USD 1 to USD 2.</p>" });
  expect(map().decision).toBe("conflict");
  await w.research(id, { url, html: html + "<p>Restricted portfolio details 212 555 0123</p>" });
  expect(map()).toMatchObject({ decision: "excluded", score: 0, qualification: null });
  expect(JSON.stringify(map())).not.toContain("212 555");
  await w.research(id, { url, html });
  const update = "https://fund.example/updates";
  await w.research(id, { url: update, html: header + "<p>Investment stages: Series C.</p>" });
  expect(map()).toMatchObject({ decision: "conflict", qualification: null });
  await w.research(id, { url: update, html: header + "<p>Our new site is available.</p>" });
  w.run(id, "advance", { milliseconds: day - 1 });
  expect(map({ maxAgeDays: 1 }).decision).toBe("candidate");
  w.run(id, "advance", { milliseconds: 1 });
  expect(map({ maxAgeDays: 1 })).toMatchObject({ decision: "refresh", citations: {}, observations: [{ status: "stale" }] });
  await w.research(id, { url, html: header + fields });
  w.run(id, "attest", { url, claim: check, observedOn: new Date(w.now()).toISOString().slice(0, 10), reviewer: "Operator", note: "Prior record" });
  expect(map()).toMatchObject({ decision: "gap", fit: { check: false }, qualification: null });
  await w.research(id, { url, html: "<h1>Access denied</h1>" });
  expect(map()).toMatchObject({ decision: "refresh", observations: [{ status: "unavailable" }], citations: {} });
}, 120_000);

it("matches only an eligible existing investor and rechecks expiry, suppression, and the product boundary", async () => {
  await w.research(id, { url, html });
  const rows = [
    { ...person("wrong-role"), role: "buyer" }, { ...person("wrong-fund"), company: "Demo Fund Partners" },
    { ...person("wrong-source"), sources: ["https://fund.example.other.example/team"] },
    { ...person("wrong-route"), profiles: { email: "private@fund.example.other.example" } },
  ];
  for (const row of rows) {
    w.run(id, "contact", row);
    expect(linked(row.id)).toMatchObject({ decision: "held", introduction: "unmatched", qualification: null });
  }
  w.run(id, "contact", { ...person("consent"), basis: "consent" });
  expect(linked("consent")).toMatchObject({ decision: "held", introduction: "missing", qualification: null });
  w.run(id, "contact", { ...person("mobile"), profiles: { sms: "+12025550101" }, scope: { channel: "sms" } });
  expect(linked("mobile")).toMatchObject({ decision: "held", introduction: "permission" });
  for (const key of ["minor", "banned"]) {
    w.run(id, "contact", { ...person(key), [key]: true });
    expect(linked(key)).toMatchObject({ decision: "held", introduction: "restricted" });
  }
  w.run(id, "contact", { ...person("expires"), scope: { channel: "email", expiresAt: w.now() + 1 } });
  expect(linked("expires")).toMatchObject({ decision: "candidate", score: 95, introduction: "documented" });
  w.run(id, "advance", { milliseconds: 1 });
  expect(linked("expires")).toMatchObject({ decision: "held", introduction: "permission" });
  w.create({ brief: { ...launch.brief, id: "other" } });
  w.run("other", "contact", person("other"));
  expect(linked("other").introduction).toBe("unmatched");
  expect(investorMap(w, "other", input).funds[0].decision).toBe("gap");
  w.run(id, "contact", person("other"));
  w.run("other", "stop", { contactId: "other", reason: "Private refusal" });
  expect(linked("other")).toMatchObject({ decision: "held", introduction: "restricted", qualification: null });
  expect(JSON.stringify(linked("other"))).not.toMatch(/Private Person|@fund|Private advisor|Private permission|Private refusal/u);
}, 90_000);

it("hands off exact research to qualification, rechecks introduction evidence and keeps closed deals out of the active agenda", async () => {
  await w.research(id, { url, html });
  const contactId = "private-contact";
  const contact = person(contactId);
  w.run(id, "contact", contact);
  const before = w.store.verify();
  const candidate = linked(contactId);
  expect(candidate).toMatchObject({ decision: "candidate", introduction: "documented", score: 95, pipeline: { open: 0 } });
  expect(JSON.stringify(candidate)).not.toMatch(/private-|Private Person|@fund|Private advisor|Private permission/u);
  expect(w.store.verify()).toEqual(before);
  const packet = candidate.qualification;
  if (!packet) throw new Error("Expected fundraise inputs");
  const { thesisFit, stageFit, checkFit } = packet.details;
  const submit = (details: object) => review(w.run(id, "opportunity", {
    id: "private-deal", contactId, details, evidence: "Private review",
  })).review;
  expect(submit(packet.details).ready).toBe(false);
  expect(linked(contactId)).toMatchObject({ decision: "held", pipeline: { open: 1, gaps: 1, closed: 0 } });
  expect(agenda(w, id, { group: "pipeline" }).items[0].reason).toBe("qualification-gap");
  const details = {
    motion: "fundraise", thesisFit: { ...thesisFit, confirmed: true }, stageFit: { ...stageFit, confirmed: true },
    checkFit: { ...checkFit, confirmed: true },
    introduction: { confirmed: true, source: "record:reviewed-introduction", fact: contact.introduction },
  };
  const attest = (value: unknown) => w.run(id, "attest", { ...S.decodeUnknownSync(source)(value), reviewer: "Operator", note: "Private validation" });
  const first = submit(details);
  expect(first.sources.filter(item => item.origin === "observed").map(item => item.id).sort()).toEqual(["checkFit", "stageFit", "thesisFit"]);
  expect(first.ready).toBe(false);
  for (const item of first.sources) if (!item.supported) attest(item);
  expect(submit(details).ready).toBe(true);
  expect(linked(contactId)).toMatchObject({ decision: "candidate", pipeline: { open: 1, gaps: 0, closed: 0 } });
  const mismatch = { ...details, introduction: { ...details.introduction, fact: "Another introduction" } };
  const changed = submit(mismatch);
  for (const item of changed.sources) if (!item.supported) attest(item);
  expect(submit(mismatch).ready).toBe(false);
  expect(linked(contactId)).toMatchObject({ decision: "held", pipeline: { gaps: 1 } });
  const lost = { id: "private-deal", stage: "lost", evidence: "Closed privately",
    source: { url: "record:reviewed-introduction", observedOn: new Date(w.now()).toISOString().slice(0, 10) } };
  attest(w.run(id, "stage-source", lost));
  w.run(id, "stage", lost);
  expect(agenda(w, id, { group: "pipeline" }).items).toEqual([]);
  expect(linked(contactId)).toMatchObject({ decision: "held", pipeline: { open: 0, gaps: 0, closed: 1 }, qualification: null });
  expect(w.tables(id).actions.list()).toEqual([]);
  const next = { id: "second-deal", contactId, details, evidence: "New review" };
  const fresh = review(w.run(id, "opportunity", next)).review;
  for (const item of fresh.sources) if (!item.supported) attest(item);
  expect(review(w.run(id, "opportunity", next)).review.ready).toBe(true);
  expect(linked(contactId).pipeline).toEqual({ open: 1, gaps: 0, closed: 1 });
  w.run(id, "account", { id: "desk", channel: "vc", sender: "desk@operations.example", dailyCap: 1,
    warmupDay: 1, risk: 0, linkFree: true, suspended: false });
  w.run(id, "draft", { id: "pending", kind: "message", channel: "vc", accountId: "desk", contactId,
    opportunityId: next.id, source: url, body: "Private rehearsal", campaign: id });
  const audit = w.store.verify();
  expect(linked(contactId)).toMatchObject({ decision: "held", introduction: "held", qualification: null });
  expect(w.tables(id).actions.list()).toMatchObject([{ state: { phase: "Draft" } }]);
  expect(w.store.verify()).toEqual(audit);
}, 90_000);

it("keeps supplied documents and imported intro claims separate from verified live evidence", async () => {
  const dir = mkdtempSync(join(tmpdir(), "investor-map-"));
  const live = new Workspace(join(dir, "live.sqlite"), false, browser);
  try {
    live.create(launch);
    await live.research(id, { url, html });
    const contact = person("live-person");
    live.run(id, "contact", contact);
    const local = () => investorMap(live, id, { ...input, funds: [{ ...fund, contactId: contact.id }] }).funds[0];
    const before = live.store.verify();
    expect(local()).toMatchObject({ decision: "refresh", score: 0, citations: {}, introduction: "permission", qualification: null,
      observations: [{ status: "unverified", origin: "document" }] });
    expect(live.store.verify()).toEqual(before);
    const approval = { id: contact.id, source: url, permission: contact.permission, introduction: contact.introduction,
      adultConfirmed: true, basis: "intro" };
    const pending = preview(live.run(id, "contact-review", approval));
    live.run(id, "contact-review", { ...approval, ...pending, reviewer: "Operator" });
    expect(local()).toMatchObject({ decision: "refresh", introduction: "documented", score: 0, qualification: null });
    expect(live.tables(id).actions.list()).toEqual([]);
  } finally {
    live.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 90_000);

it("enforces a bounded reviewed round, exact public URLs, exclusions and workspace stops", () => {
  const many = Array.from({ length: 21 }, (_, index) => ({
    ...fund, name: "Fund " + index, domain: "fund" + index + ".example", urls: ["https://fund" + index + ".example/"],
  }));
  expect(investorMap(w, id, { ...input, funds: many.slice(0, 20), maxAgeDays: 90 }).funds).toHaveLength(20);
  for (const change of [
    { funds: [] }, { funds: many }, { funds: [fund, { ...fund, name: "Other", domain: "FUND.example" }] },
    { funds: [fund, { ...many[0], name: "Demo FUND" }] }, { goal: "New goal" }, { briefRevision: 1 }, { execute: true },
    { maxAgeDays: 0 }, { maxAgeDays: 91 }, { maxAgeDays: 1.5 },
    ...[0, -1, 1.5, "15%", 100000000001, 300001].map(checkUsd => ({ round: { ...round, checkUsd } })),
    ...[0, -10, "300000", 100000000001].map(targetUsd => ({ round: { ...round, targetUsd } })),
    ...[[], ["any"], ["AI", "ai"], ["*"], ["private@example.org"], Array.from({ length: 9 }, (_, i) => "Field " + i)]
      .map(sectors => ({ round: { ...round, sectors } })),
    { round: { ...round, geographies: ["Other"] } }, { round: { ...round, stage: " " } },
    ...[{ urls: [] }, { urls: [url, url] }, { urls: [url, url, url, url, url] }, { name: "private@example.org" },
      { profiles: { email: "private@example.org" } }, { mandate: { ...mandate, minCheckUsd: 200001 } },
      { mandate: { ...mandate, minCheckUsd: 0 } }, { mandate: { ...mandate, maxCheckUsd: "200%" } },
      { mandate: { ...mandate, stages: ["Seed", "seed"] } }].map(fields => ({ funds: [{ ...fund, ...fields }] })),
    ...["http://fund.example/", "https://fund.example.other.example/", "https://www.fund.example/", url + "?q=one",
      url + "#", url + "?", url + "#section", url + "/../other", "https://fund.example:8000/", "https://fund.example/sign-in",
      "https://someone@fund.example/"].map(value => ({ funds: [{ ...fund, urls: [value] }] })),
    ...["127.0.0.1", "localhost", "fund.internal", "gmail.com", "www.linkedin.com", "crunchbase.com", "craigslist.org"]
      .map(domain => ({ funds: [{ ...fund, domain, urls: ["https://" + domain + "/"] }] })),
  ]) expect(() => map(change)).toThrow(/^(?:Specify|Select|Review|Use|The intended)/u);
  expect(map({ funds: [{ ...fund, domain: "child.excluded.example", urls: ["https://child.excluded.example/"] }] }))
    .toMatchObject({ decision: "excluded", qualification: null });
  w.create({ brief: { ...launch.brief, motion: "product", id: "sales" } });
  expect(() => investorMap(w, "sales", input)).toThrow("fundraise");
  const amendment = { brief: { ...launch.brief, exclusions: [fund.name] }, reason: "New exclusion" };
  w.run(id, "brief-review", { ...amendment, ...preview(w.run(id, "brief-review", amendment)), reviewer: "Operator" });
  expect(() => map()).toThrow("fundraise");
  expect(map({ briefRevision: 1 }).decision).toBe("excluded");
  w.run(id, "pause", { reason: "Review" });
  expect(() => map({ briefRevision: 1 })).toThrow("paused");
  w.run(id, "resume", { reason: "Reviewed" });
  w.run(id, "lockdown", { reason: "Hold", reviewer: "Operator" });
  expect(() => map({ briefRevision: 1 })).toThrow("paused");
});
