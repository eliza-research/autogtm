// spec/engine/index.md, "Story: Research markets and search visibility"
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema as S } from "effect";
import { afterEach, aroundAll, beforeEach, expect, it } from "vitest";
import { Workspace } from "../src/engine.ts";
import type { ResearchBrowser } from "../src/research.ts";
import { parse } from "../src/ledger.ts";
import { visibility } from "../src/visibility.ts";

const scenario = parse(S.Record(S.String, S.Json), JSON.parse(readFileSync(new URL("../../../resources/visibility.json", import.meta.url), "utf8")));
const product: unknown = JSON.parse(readFileSync(new URL("../../../examples/launch/product.json", import.meta.url), "utf8"));
const productId = "field-notes";
const url = "https://field-notes.example/pilot";
const sourceUrl = "https://answers.example/record";
const query = { id: "guides", query: "Which market guides are available?", topic: "guides",
  engine: "ChatGPT", language: "en-us", location: "New York", surface: "answer", url };
const answer = { queryId: query.id, sourceUrl, observedAt: "2026-01-11T12:00:00Z", status: "answer",
  answer: "Field Notes offers market tours.", citations: [url] };
const failure = { queryId: query.id, sourceUrl, observedAt: "2026-01-12T12:00:00Z",
  status: "unavailable", reason: "Unable to confirm location" };

let browser: ResearchBrowser;
aroundAll(run => Workspace.withResearchBrowser(shared => {
  browser = shared;
  return run();
}));
let w: Workspace;
beforeEach(() => {
  w = new Workspace(":memory:", true, browser);
  w.create(product);
});
afterEach(() => {
  w.close();
  expect(browser.activeContexts).toBe(0);
});

function run(data: unknown = {}) {
  return visibility(w, productId, data);
}

function plan(...queries: unknown[]) {
  return run({ op: "plan", queries });
}

function capture(...observations: unknown[]) {
  return run({ op: "capture", productId, observations });
}

function report() {
  const result = run();
  if (result.op !== "report") throw new Error("Expected the visibility report");
  return result;
}

it("rehearses search and answer tracking from exact exports and a real offline page inspection", async () => {
  const [page] = await w.research(productId, scenario.research);
  expect(page).toMatchObject({ url, usable: true, origin: "document" });
  expect(run(scenario.plan)).toMatchObject({ inserted: 4, duplicates: 0 });
  expect(run(scenario.capture)).toMatchObject({ inserted: 5, duplicates: 0 });
  const audit = w.store.verify();
  expect(run(scenario.plan)).toMatchObject({ inserted: 0, duplicates: 4 });
  expect(run(scenario.capture)).toMatchObject({ inserted: 0, duplicates: 5 });
  const result = report();
  expect(run(scenario.report)).toEqual(result);
  expect(result).toMatchObject({ simulated: true, productId, summary: {
    planned: 4, observed: 2, unavailable: 1, unmeasured: 1, mentions: 1, citations: 2, targetLinks: 1,
    mentionRate: 0.5, citationRate: 1, targetLinkRate: 0.5,
  } });
  expect(result.breakdown).toMatchObject([
    { engine: "chatgpt", location: "Brooklyn, NY", mentionRate: 1, targetLinkRate: 0 },
    { engine: "google", surface: "search", mentionRate: 0, targetLinkRate: 1 },
    { engine: "google", surface: "answer", unavailable: 1, mentionRate: null },
    { engine: "chatgpt", location: "Queens, NY", unmeasured: 1, targetLinkRate: null },
  ]);
  const [answers, search, missing, pending] = result.queries;
  expect(answers).toMatchObject({
    status: "observed",
    latest: { metrics: { mentioned: true, cited: true, targetLinked: false, linked: ["https://field-notes.example/about"],
      otherSources: ["https://market.example/venues"] } },
    previous: { metrics: { mentioned: false, cited: false } },
    trend: { mention: "gained", citation: "gained", target: "unchanged", positionsGained: null },
    page: { topicCovered: false, evidence: { url, at: page.at, facts: page.facts } },
  });
  expect(answers.page.recommendations.join(" ")).toContain("accessible audio guides");
  expect(answers.page.recommendations).toEqual(expect.arrayContaining(page.recommendations));
  expect(answers.page.recommendations.join(" ")).toContain("noindex");
  expect(search).toMatchObject({
    latest: { metrics: { rank: 1, target: [url + "?utm_source=search#tour"], mentioned: false } },
    previous: { metrics: { rank: 2 } }, trend: { positionsGained: 1 },
    page: { topicCovered: true, matches: ["Audio walks for local markets"] },
  });
  expect(missing).toMatchObject({ status: "unavailable", latest: { metrics: null }, trend: null });
  expect(pending).toMatchObject({ status: "unmeasured", latest: null, trend: null });
  expect(result.gaps).toMatchObject([
    { queryId: answers.id, url, page: page.url, observation: answers.latest?.digest, missing: ["topic", "target-link"] },
    { queryId: search.id, url, page: page.url, observation: search.latest?.digest, missing: ["mention"] },
  ]);
  const exact = result.history.map(row => row.evidence);
  const imported = parse(S.Record(S.String, S.Json), scenario.capture);
  expect(imported.observations).toEqual(expect.arrayContaining(exact));
  expect(imported.observations).toHaveLength(exact.length);
  expect(capture(...exact)).toMatchObject({ inserted: 0, duplicates: 5 });
  const packet = run(scenario.handoff);
  expect(packet).toMatchObject({ productId, op: "handoff", requests: [
    { queryId: answers.id, engine: "chatgpt", language: "en-US", location: "Brooklyn, NY",
      message: { role: "user", content: answers.query } },
  ] });
  expect(JSON.stringify(packet)).not.toMatch(/offers a recorded tour|field-notes\.example|noindex|market\.example/u);
  expect(w.store.verify()).toEqual(audit);
}, 90_000);

it("separates missing results from observed absences, even across a broken series", () => {
  plan(query);
  expect(report()).toMatchObject({ gaps: [], summary: { unmeasured: 1, mentionRate: null } });
  capture(failure, answer);
  expect(report()).toMatchObject({ gaps: [], summary: { unavailable: 1, observed: 0, mentionRate: null, citationRate: null },
    queries: [{ trend: null, latest: { metrics: null, evidence: failure }, previous: { evidence: answer },
      page: { status: "unmeasured", evidence: null, recommendations: [] } }] });
  capture({ ...answer, observedAt: "2026-01-13T12:00:00Z", answer: "Field Notess and other notes.",
    citations: ["https://field-notes.example.lookalike.test/pilot"] });
  expect(report()).toMatchObject({ summary: { observed: 1, mentionRate: 0, citationRate: 0 },
    gaps: [{ missing: ["mention", "target-link"], page: null }], queries: [{ trend: null }] });
  capture({ ...answer, observedAt: "2026-01-14T12:00:00Z", answer: "Try FIELD  NOTES.", citations: [url + "?edition=other"] });
  expect(report().queries[0]).toMatchObject({ trend: { mention: "gained", citation: "gained", target: "unchanged" },
    latest: { metrics: { targetLinked: false, rank: null } } });
});

it("only recommends from a matching usable page and reports when a later inspection fails", async () => {
  plan(query);
  await w.research(productId, { url: url + "/other", html: "<p>Guides for visitors</p>" });
  expect(report().queries[0].page).toMatchObject({ status: "unmeasured", topicCovered: null, recommendations: [] });
  const tracked = url + "?utm_campaign=pilot";
  await w.research(productId, { url: tracked, html: "<p>Guides for visitors</p>" });
  expect(report().queries[0].page).toMatchObject({ status: "observed", evidence: { url: tracked }, topicCovered: true });
  await w.research(productId, { url, html: "<title>Access denied</title><p>Guides</p>" });
  const blocked = report();
  expect(blocked).toMatchObject({ gaps: [], queries: [{ page: { status: "unavailable", recommendations: [],
    evidence: { url }, topicCovered: null } }] });
  expect(blocked.queries[0].page.evidence).toHaveProperty("error", expect.stringContaining("unavailable"));
}, 90_000);

it("keeps immutable query conditions independent across engines, locales and product ledgers", () => {
  expect(plan(query)).toMatchObject({ queries: [{ engine: "chatgpt", language: "en-US" }] });
  expect(() => plan({ ...query, query: "New question?" })).toThrow("immutable");
  expect(() => plan({ ...query, id: "copy", query: query.query.toUpperCase(), location: "new  YORK", language: "en-US" }))
    .toThrow("Duplicate query conditions");
  expect(() => plan({ ...query, id: "foreign", url: "https://field-notes.example.other.test/" })).toThrow("product host");
  expect(() => plan({ ...query, id: "language", language: "not_a_locale" })).toThrow();
  plan({ ...query, id: "another", engine: "gemini" }, { ...query, id: "fr", language: "fr" },
    { ...query, id: "local", location: "Portland" });
  expect(report().breakdown).toHaveLength(4);
  const other = "new-product";
  w.create({ brief: { ...w.tables(productId).products.get(productId).brief, id: other } });
  visibility(w, other, { op: "plan", queries: [query] });
  expect(() => visibility(w, other, { op: "capture", productId, observations: [answer] })).toThrow("another product");
  capture(answer);
  expect(visibility(w, other)).toMatchObject({ history: [], summary: { planned: 1, unmeasured: 1 } });
  expect(() => run({ op: "handoff", queryIds: ["missing"] })).toThrow("existing queries");
  expect(() => run({ op: "handoff", queryIds: [query.id, query.id] })).toThrow("distinct");
  w.run(productId, "pause", { reason: "Review" });
  expect(() => run({ op: "handoff" })).toThrow("paused");
  expect(() => capture(failure)).toThrow("paused");
  expect(() => plan(query)).toThrow("paused");
  expect(report().summary.observed).toBe(1);
});

it("rejects conflicting recaptures atomically and retains exact operator text after reopening SQLite", () => {
  const directory = mkdtempSync(join(tmpdir(), "autogtm-visibility-"));
  const file = join(directory, "test.sqlite");
  const raw = { ...answer, answer: "  FIELD Notes\n\nRead more.  ", citations: [url + "#terms", url + "?utm_campaign=event"] };
  try {
    const writer = new Workspace(file);
    try {
      writer.create(product);
      visibility(writer, productId, { op: "plan", queries: [query] });
      const op = "capture";
      expect(visibility(writer, productId, { op, productId, observations: [raw, { ...raw, observedAt: "2026-01-11T12:00:00.000Z" }] }))
        .toMatchObject({ inserted: 1, duplicates: 1 });
      const audit = writer.store.verify();
      expect(() => visibility(writer, productId, { op, productId, observations: [failure, answer] })).toThrow("Conflicting observation");
      expect(writer.store.verify()).toEqual(audit);
    } finally { writer.close(); }
    const reader = new Workspace(file);
    try {
      expect(visibility(reader, productId)).toMatchObject({ history: [{ evidence: raw }],
        summary: { observed: 1, mentions: 1, targetLinks: 1, citations: 1 } });
    } finally { reader.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

it("refuses invalid captures and incomparable result depths without inferring rank", () => {
  plan({ ...query, surface: "search" });
  const result = { rank: 1, url, title: "Audio walks", snippet: "Field Notes" };
  const search = { queryId: query.id, sourceUrl, observedAt: answer.observedAt, status: "search", results: [result] };
  expect(() => capture(answer)).toThrow("surface");
  expect(() => capture({ ...search, results: [] })).toThrow();
  expect(() => capture({ ...search, results: [result, { ...result, rank: 3 }] })).toThrow("consecutive");
  capture(search, { ...search, observedAt: failure.observedAt, results: [result, { ...result, rank: 2, url: "https://market.example/" }] });
  expect(report().queries[0]).toMatchObject({ trend: null, latest: { metrics: { rank: 1, depth: 2, mentioned: true } } });
});

it("rejects missing, malformed, untrusted or future evidence before it can affect counts", () => {
  plan(query);
  const audit = w.store.verify();
  for (const invalid of [
    { ...answer, answer: "   " }, { ...answer, queryId: "unknown" }, { ...answer, fabricated: true },
    { ...failure, answer: "Made up" }, { ...answer, observedAt: "2025-02-29T12:00:00Z" },
    { ...answer, observedAt: "2999-01-01T12:00:00Z" }, { ...answer, observedAt: "2026-01-12" },
    { ...answer, sourceUrl: "https://127.0.0.1/" }, { ...answer, sourceUrl: "https://user:password@field-notes.example/" },
    { ...answer, citations: ["https://field-notes.example/?access_token=private"] },
    { ...answer, citations: ["https://field-notes.example/#session=private"] },
    { ...answer, citations: ["javascript:alert(1)"] }, { ...answer, citations: ["https://portal.internal/"] },
  ]) expect(() => capture(invalid)).toThrow();
  expect(w.store.verify()).toEqual(audit);
  expect(report().history).toEqual([]);
});
