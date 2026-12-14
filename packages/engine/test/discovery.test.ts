// spec/engine/index.md, "Story: Research markets and search visibility"
import { readFileSync } from "node:fs";
import { Schema as S } from "effect";
import { afterEach, aroundAll, beforeEach, expect, it } from "vitest";
import { discovery } from "../src/discovery.ts";
import { Workspace } from "../src/engine.ts";
import type { ResearchBrowser } from "../src/research.ts";
import { parse } from "../src/ledger.ts";
import { brief, limits } from "../src/records.ts";

const file = (name: string): unknown => JSON.parse(readFileSync(new URL("../../../examples/launch/" + name + ".json", import.meta.url), "utf8"));
const launch = parse(S.Struct({ brief, limits }), file("product"));
const example = parse(S.Struct({ url: S.String, topics: S.Array(S.String), html: S.String, previousHtml: S.String }), file("discovery"));
const { url, html } = example;
const id = launch.brief.id;
let browser: ResearchBrowser;
aroundAll(run => Workspace.withResearchBrowser(shared => {
  browser = shared;
  return run();
}));
let w: Workspace;
beforeEach(() => {
  w = new Workspace(":memory:", true, browser);
  w.create(launch);
});
afterEach(() => {
  w.close();
  expect(browser.activeContexts).toBe(0);
});

it("compares the pilot page revisions, keeps the provenance local and leaves the workspace unchanged", async () => {
  const before = w.store.verify();
  const inspected = browser.inspections;
  const report = await discovery(w, id, example);
  expect(browser.inspections - inspected).toBe(2);
  expect(browser.activeContexts).toBe(0);
  expect(report).toMatchObject({
    origin: "document", page: { httpStatus: null, redirected: false },
    signals: {
      title: { count: 1, nonempty: 1 }, canonical: { target: "self", inHead: 1 },
      robots: { noindex: false, headerPresent: null, preview: "unverified" },
      links: { internal: 1, distinctInternal: 1, external: 0 },
      jsonLd: { count: 1, syntax: [], shape: [], recognized: ["WebPage"] },
      headings: { levels: [1, 2] }, answers: [{ position: 2, state: "reference-present", references: [1] }],
      matches: [{ main: true, question: true }, { main: true, answer: true }],
    },
    comparison: {
      introduced: [], persistent: [], unavailable: [],
      previous: { robots: { preview: "noindex" }, jsonLd: { syntax: [1] }, headings: { skipped: [2] } },
    },
    byEvidence: { observed: [], editorial: [] }, priority: ["verify", "support"],
  });
  expect(report.byEvidence.unknown[0].source).toContain("developers.google.com");
  expect(report.comparison?.resolved).toEqual(expect.arrayContaining(["title", "description", "noindex", "heading", "syntax", "citation", "topic"]));
  expect(report.comparison?.changed).toContain("canonical");
  expect(report.unverified).toContain("AI citations");
  expect(w.store.verify()).toEqual(before);
  expect(w.tables(id).research.list()).toEqual([]);
}, 90_000);

it("keeps same-page comparisons deterministic and detects a title edit even when its length is unchanged", async () => {
  const unchanged = await discovery(w, id, { url, html, previousHtml: html });
  expect(unchanged.comparison).toMatchObject({ introduced: [], resolved: [], changed: [], previousDigest: unchanged.digest });
  expect(unchanged.comparison?.previous).toEqual(unchanged.signals);
  const changed = await discovery(w, id, { url, previousHtml: html, html: html.replace("Venue pilot", "Venue trial") });
  expect(changed.comparison?.changed).toEqual(["title"]);
  expect(changed.comparison?.previousDigest).toBe(unchanged.digest);
  expect(changed.digest).not.toBe(unchanged.digest);
}, 90_000);

it("separates explicit preview controls from editorial checks and never emits untrusted content or private paths", async () => {
  const markup = '<title>Never echo this</title><title>Duplicate</title>' +
    '<meta name="bingbot" content="noindex"><meta name="googlebot-image" content="noindex">' +
    '<meta name="robots" content="index,nofollow,max-snippet:110"><meta name="GoogleBot" content="max-snippet: 0">' +
    '<link rel="canonical" href="https://other.example/private-path">' +
    '<script type="application/ld+json; charset=utf-8">{"@type":12}</script><script type="application/ld+json">{"@type":["Product"],"name":"Hidden listing"}</script>' +
    '<script>document.body.remove()</script><style>.concealed{display:none}</style><main><h1>Private marker</h1>' +
    '<h2 class="concealed">Invisible question?</h2><p hidden>Secret topic</p><h3>Which plan?</h3><div>Unpaired</div>' +
    '<section data-nosnippet><h2>How long?</h2><p>Read <a href="https://other.example/footnote">support</a></p></section>' +
    '<cite>Documentation</cite><time datetime="2026-01-01">January</time>' +
    '<a rel="author" href="/guide"><img alt="Guide"></a><a rel="nofollow" href="/guide#part">Jump</a>' +
    '<a href="#missing">Broken</a><a href="mailto:personal@company.example">Mail</a>' +
    '<a href="?token=do-not-copy">Account</a></main>';
  const report = await discovery(w, id, { url, html: markup, topics: ["Secret topic"] });
  expect(report.signals).toMatchObject({
    robots: { noindex: false, nofollow: true, nosnippet: true, maxSnippet: 0, preview: "nosnippet" },
    canonical: { target: "other-origin" }, title: { count: 2 }, attribution: { authorLinks: 1, citations: 1, times: 1 },
    jsonLd: { shape: [1], syntax: [], withoutContext: 1, recognized: ["Product"] },
    headings: { levels: [1, 3, 2] }, matches: [{ main: false }],
    answers: [{ state: "missing" }, { state: "restricted", references: [1] }],
    links: { internal: 2, distinctInternal: 1, external: 1, nofollow: 1, unlabeled: [], broken: [4], outsideScope: 2 },
  });
  expect(report.priority[0]).toBe("snippet");
  expect(report.byEvidence.editorial.map(row => row.id)).toContain("topic");
  expect(JSON.stringify(report)).not.toMatch(/Never echo|Invisible question|Private marker|Hidden listing|personal@|other\.example|private-path|do-not-copy|Secret topic/u);
}, 90_000);

it("withholds unsupported structured-data conclusions and prioritizes explicit exclusions over other notices", async () => {
  const previousHtml = '<title>One</title><script type="application/ld+json">not JSON</script><h1>One</h1>';
  const tooDeep = "[".repeat(20) + "{}" + "]".repeat(20);
  const source = '<meta name="robots" content="none"><meta name="Googlebot" content="index,follow,max-snippet:45">' +
    '<script type="application/ld+json">' + tooDeep + '</script><h1>One</h1>';
  const report = await discovery(w, id, { url, html: source, previousHtml });
  expect(report.signals.jsonLd).toMatchObject({ exceeded: true, syntax: null, shape: null, recognized: null });
  expect(report.signals.robots).toMatchObject({ preview: "noindex", nofollow: true, maxSnippet: 45 });
  expect(report.priority[0]).toBe("noindex");
  expect(report.comparison?.unavailable).toContain("syntax");
  expect(report.comparison?.resolved).not.toContain("syntax");
  expect(report.comparison?.introduced).toEqual(expect.arrayContaining(["budget", "noindex"]));
}, 90_000);

it("rejects implicit reads, cross-product pages, mixed evidence, unsupported URLs and frozen operations before browsing", async () => {
  for (const input of [
    { url }, { url, html, intent: "public-read" }, { url, intent: "public-read", previousHtml: html },
    { url: "https://other.example/", html }, { url: url + "?token=private", html }, { url: "https://127.0.0.1/", html },
    { url, html, topics: ["Pilot", "pilot"] }, { url, html: "€".repeat(800_000) },
  ]) await expect(discovery(w, id, input)).rejects.toThrow(/Supply|HTTPS|distinct|2 MiB/);
  await expect(discovery(w, id, { url, intent: "public-read" })).rejects.toThrow(/Public page unavailable/);
  w.run(id, "pause", { reason: "Redo the scope" });
  await expect(discovery(w, id, example)).rejects.toThrow(/paused/);
  w.run(id, "resume", { reason: "Reviewed" });
  w.run(id, "lockdown", { reviewer: "Reviewer", reason: "Workspace freeze" });
  await expect(discovery(w, id, { url, intent: "public-read" })).rejects.toThrow(/paused/);
});

it("refuses authentication gates and refreshes even when only the comparison page is unavailable", async () => {
  await expect(discovery(w, id, { url, html: '<h1>Welcome</h1><input type="password">' })).rejects.toThrow(/Authentication|challenge/);
  await expect(discovery(w, id, { url, html, previousHtml: '<meta http-equiv="refresh" content="0"><p>Redirect</p>' }))
    .rejects.toThrow(/refresh|redirect/);
}, 90_000);
