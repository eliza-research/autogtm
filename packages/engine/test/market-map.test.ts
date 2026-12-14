// spec/engine/index.md, "Story: Research markets and search visibility"
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema as S } from "effect";
import { createEmulatorControlClient } from "vibestack/emulate";
import { afterEach, aroundAll, beforeEach, expect, it } from "vitest";
import { apolloSearch, startApolloEmulator } from "../src/apollo.ts";
import { Workspace } from "../src/engine.ts";
import type { ResearchBrowser } from "../src/research.ts";
import { parse } from "../src/ledger.ts";
import { marketMap } from "../src/market-map.ts";
import { brief, limits, prospect } from "../src/records.ts";

const file = (name: string): unknown => JSON.parse(readFileSync(new URL("../../../examples/launch/" + name + ".json", import.meta.url), "utf8"));
const launch = parse(S.Struct({ brief, limits }), file("product"));
const contact = parse(prospect, file("prospect"));
const input = parse(S.Record(S.String, S.Json), file("market-map"));
const id = launch.brief.id;
const target = { name: "Fictional Market", domain: "market.example" };
const url = "https://market.example/about";
const text = "Our independent venue in Brooklyn offers guided walks.";
const html = "<h1>Fictional Market</h1><p>" + text + "</p><nav><a href='/team'>Team</a>" +
  "<a href='https://www.linkedin.com/company/fictional-market'>LinkedIn</a><a href='https://instagram.com/market'>Instagram</a></nav>";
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

it("maps only selected first-party facts and groups unblocked contacts without leaking private routes or creating records", async () => {
  const [page] = await w.research(id, { url, html: html + "<p>Guided walks booking 212 555 0123</p>" +
    "<p>Guided walks at alice@market.example</p><p>Guided walks token=private_value</p>" +
    "<a href='https://linkedin.com/in/private_person'>Founder</a><a href='https://x.com/market_private'>Profile</a>" +
    "<p hidden>School groups</p><script>document.body.remove()</script>" });
  expect(page).toMatchObject({ usable: true, origin: "document" });
  await w.research(id, { url: "https://market.example.other.example/team", html: "<p>School groups at the East Hall</p>" });
  await w.research(id, { url: "https://market.example/press?draft=unreleased", html: "<p>We stopped guided walks.</p>" });
  w.run(id, "contact", contact);
  w.run(id, "contact", { ...contact, id: "other", profiles: { email: "first@market.example.other.example" } });
  w.run(id, "contact", { ...contact, id: "ambiguous", profiles: { email: "first@market.example", sales: "sales@elsewhere.example" } });
  w.run(id, "contact", { ...contact, id: "blocked", profiles: { email: "second@market.example" } });
  w.run(id, "stop", { contactId: "blocked", reason: "Requested removal" });
  w.run(id, "contact", { ...contact, id: "friend", role: "partner", segment: "Other", profiles: { x: "@another" } });
  const audit = w.store.verify();
  const report = marketMap(w, id, input);
  expect(report.rollup).toEqual({ companies: 2, observations: 1, shortlisted: 1, excluded: 0, conflicts: 0, refresh: 0,
    gaps: 1, existingContacts: 2, segmentContacts: 1,
    byMarket: [{ market: "Brooklyn", shortlisted: 1 }, { market: "Queens", shortlisted: 0 }] });
  const [row, unknown] = report.companies;
  expect(row).toMatchObject({ decision: "shortlist", matchedMarkets: ["Brooklyn"], matchedTerms: ["independent venue", "guided walks"],
    gaps: [], crm: { total: 2, inSegment: 1, byRole: [{ role: "buyer", count: 1 }, { role: "partner", count: 1 }] } });
  expect(row.signals).toContainEqual(expect.objectContaining({ kind: "term", phrase: "guided walks", url, excerpt: text,
    observedAt: new Date(page.at).toISOString(), origin: "document" }));
  for (const signal of row.signals) expect(page.facts).toContain(signal.excerpt);
  expect(row.profiles.map(p => p.channel).sort()).toEqual(["instagram", "linkedin", "team"]);
  expect(row.profiles.every(p => p.source.url === url && !p.identityVerified)).toBe(true);
  expect(unknown).toMatchObject({ decision: "gap", apolloSearch: null, profiles: [], signals: [] });
  expect(JSON.stringify(report)).not.toMatch(/Mira|@market|@another|private_|East Hall|other\.example|unreleased|212 555|permission":/u);
  expect(marketMap(w, id, report.query)).toEqual(report);
  expect(w.store.verify()).toEqual(audit);
  expect(w.tables(id).actions.list()).toEqual([]);
}, 90_000);

it("holds organization links shared across domains, hides blocked aliases and honors a private exclusion without quoting it", async () => {
  await w.research(id, { url, html });
  w.run(id, "contact", { ...contact, profiles: { instagram: "@market" } });
  w.run(id, "stop", { contactId: contact.id, reason: "Do not use this profile" });
  const shortlist = marketMap(w, id, input).companies[0];
  expect(shortlist.decision).toBe("shortlist");
  expect(shortlist.profiles.map(row => row.channel).sort()).toEqual(["linkedin", "team"]);
  expect(shortlist.crm.total).toBe(0);
  const sibling = { name: target.name, domain: "market.test" };
  await w.research(id, { url: "https://market.test/about", html });
  const shared = marketMap(w, id, { ...input, companies: [target, sibling] });
  expect(shared.rollup.conflicts).toBe(2);
  expect(shared.companies.every(row => !row.apolloSearch && row.profiles.length === 0)).toBe(true);
  await w.research(id, { url, html: html + "<p>For school groups call 212 555 0123.</p>" });
  const report = marketMap(w, id, input);
  expect(report.companies[0]).toMatchObject({ decision: "excluded", apolloSearch: null, exclusions: ["School groups"] });
  expect(JSON.stringify(report)).not.toContain("212 555");
}, 90_000);

it("holds conflicting observations, honors brief exclusions and refuses to resurrect older claims after refresh", async () => {
  await w.research(id, { url, html });
  const original = marketMap(w, id, input);
  expect(original.companies[0].decision).toBe("shortlist");
  const other = "https://market.example/updates";
  await w.research(id, { url: other, html: "<p>We no longer offer guided walks.</p><nav>" +
    "<a href='https://instagram.com/fictionalmarket'>Instagram</a></nav>" });
  const conflict = marketMap(w, id, input).companies[0];
  expect(conflict).toMatchObject({ decision: "conflict", profiles: [], apolloSearch: null });
  expect(conflict.gaps.join(" ")).toMatch(/inconsistent instagram/);
  expect(conflict.signals.some(hit => hit.url === other && hit.negative && hit.phrase === "guided walks")).toBe(true);
  await w.research(id, { url: other, html: "<h1>School groups</h1><p>Online only</p>" });
  const excluded = marketMap(w, id, input).companies[0];
  expect(excluded).toMatchObject({ decision: "excluded", exclusions: ["School groups", "online only"], profiles: [], apolloSearch: null });
  await w.research(id, { url: other, html: "<p>Upcoming activities for members.</p>" });
  w.run(id, "advance", { milliseconds: 30 * 86_400_000 });
  const stale = marketMap(w, id, input);
  expect(stale.digest).not.toBe(original.digest);
  expect(stale.companies[0]).toMatchObject({ decision: "refresh", signals: [], profiles: [], apolloSearch: null });
  expect(stale.expiresAt).toBeNull();
  await w.research(id, { url: other, html: "<p>New public activities.</p>" });
  await w.research(id, { url, html: "<h1>Fictional Market</h1><p>Independent venue in Brooklynshire. Unguided walks.</p>" });
  const current = marketMap(w, id, input).companies[0];
  expect(current).toMatchObject({ decision: "gap", matchedMarkets: [], matchedTerms: ["independent venue"], apolloSearch: null });
  expect(current.signals.some(hit => hit.excerpt === text)).toBe(false);
  await w.research(id, { url, html: "<h1>Access denied</h1>" });
  expect(marketMap(w, id, input).companies[0]).toMatchObject({ decision: "refresh", apolloSearch: null, signals: [] });
}, 120_000);

// spec/engine/index.md, "Story: Enrich a selected professional through Apollo"
it("prepares an exact organization and title search and spends no credits when a reviewer rehearses the proposal", async () => {
  await w.research(id, { url: "https://orbit.example/about", html: "<h1>Orbit Tools</h1><p>We run maker spaces in Queens.</p>" });
  const service = await startApolloEmulator();
  try {
    const control = createEmulatorControlClient(service.origin);
    const result = marketMap(w, id, { segment: "Maker spaces", goal: launch.brief.goals[0], markets: ["Queens"],
      companies: [{ name: "Orbit Tools", domain: "ORBIT.example" }], titles: ["Founder"] });
    const proposal = result.companies[0].apolloSearch;
    expect(proposal).toEqual({ person_titles: ["Founder"], q_organization_domains_list: ["orbit.example"], page: 1, per_page: 10 });
    expect(await control.state()).toMatchObject({ searches: 0, matches: 0, credits: 0 });
    expect(await apolloSearch(proposal, service)).toEqual([expect.objectContaining({ title: "Founder", company: "Orbit Tools", verified: false })]);
    expect(await control.state()).toMatchObject({ searches: 1, matches: 0, credits: 0 });
    expect(w.tables(id).contacts.list()).toEqual([]);
  } finally { await service.close(); }
}, 90_000);

it("keeps supplied HTML separate from live first-party observations without accessing the network", async () => {
  const dir = mkdtempSync(join(tmpdir(), "market-map-"));
  const local = new Workspace(join(dir, "live.sqlite"), false, browser);
  try {
    local.create(launch);
    await local.research(id, { url, html });
    const audit = local.store.verify();
    const report = marketMap(local, id, input);
    expect(report.companies[0]).toMatchObject({ decision: "refresh", profiles: [], signals: [], apolloSearch: null,
      observations: [{ url, origin: "document", status: "unverified" }] });
    expect(local.store.verify()).toEqual(audit);
  } finally {
    local.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 90_000);

it("rejects broad or private queries, foreign goals, mixed identities, unsupported operators and paused research", () => {
  for (const change of [
    { companies: [] }, { companies: [target, { name: "Other", domain: "MARKET.example" }] },
    { companies: Array.from({ length: 21 }, (_, i) => ({ name: "Company " + i, domain: "company" + i + ".example" })) },
    { goal: "Unreviewed goal" }, { markets: ["Atlantis"] }, { titles: [] }, { titles: ["anyone"] },
    { matchTerms: [] }, { matchTerms: ["slot", "SLOT"] }, { maxAgeDays: 0 }, { maxAgeDays: 91 },
    { profile: "private@market.example" }, { titles: ["*"] }, { segment: "All companies" }, { per_page: 100 },
    ...["*.example", "127.0.0.1", "localhost", "team.internal", "gmail.com", "www.linkedin.com",
      "market.example?email=private", "https://market.example", "x.com", "market.example/path"].map(domain => ({
      companies: [{ name: "Fictional Market", domain }],
    })),
  ]) expect(() => marketMap(w, id, { ...input, ...change })).toThrow(/^(?:Specify|Select|Use)/);
  w.run(id, "pause", { reason: "Recheck company selection" });
  expect(() => marketMap(w, id, input)).toThrow(/paused/);
  w.run(id, "resume", { reason: "Selection reviewed" });
  w.run(id, "lockdown", { reviewer: "Reviewer", reason: "Workspace freeze" });
  expect(() => marketMap(w, id, input)).toThrow(/paused/);
});
