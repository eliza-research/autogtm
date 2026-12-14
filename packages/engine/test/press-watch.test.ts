// spec/engine/index.md, "Story: Research markets and search visibility"
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema as S } from "effect";
import { afterEach, beforeEach, expect, it } from "vitest";
import { Workspace } from "../src/engine.ts";
import { parse } from "../src/ledger.ts";
import { pressWatch, withFeedBrowser } from "../src/press-watch.ts";

const productId = "field-notes";
const product: unknown = JSON.parse(readFileSync(new URL("../../../examples/launch/product.json", import.meta.url), "utf8"));
const example = S.Struct({
  op: S.Literal("refresh"), productId: S.String, observedAt: S.String, topics: S.Array(S.String),
  feeds: S.Array(S.Struct({ publisherUrl: S.String, xml: S.String })),
});
const sample = parse(example, JSON.parse(readFileSync(new URL("../../../examples/launch/press-feed.json", import.meta.url), "utf8")));
const readExample: unknown = JSON.parse(readFileSync(new URL("../../../examples/launch/press-read.json", import.meta.url), "utf8"));
const [rss, atom] = sample.feeds;
const publisherUrl = "https://city-weekly.example/";
const canonicalUrl = publisherUrl + "guides/42";
const observedAt = "2026-01-16T12:00:00Z";

function issue(entries: string) {
  return { publisherUrl, xml: '<rss version="2.0"><channel><title>City Weekly</title><link>' + publisherUrl +
    "</link><description>City listings</description>" + entries + "</channel></rss>" };
}

function item(author = "Mira Vale", title = "Audio walks downtown", url = canonicalUrl) {
  return "<item><title>" + title + "</title><link>" + url + "</link>" + (author ? "<author>" + author + "</author>" : "") +
    "<pubDate>Thu, 15 Jan 2026 09:00:00 GMT</pubDate></item>";
}

let w: Workspace;
beforeEach(() => {
  w = new Workspace(":memory:");
  w.create(product);
});
afterEach(() => w.close());

async function report(workspace = w) {
  const result = await pressWatch(workspace, productId, {});
  if (result.op !== "report") throw new Error("Expected the press report");
  return result;
}

it("reads the local RSS and Atom example, keeping bylined coverage separate from contact and release evidence", async () => {
  const result = await pressWatch(w, productId, sample);
  expect(result).toMatchObject({ productId, simulated: true, op: "refresh", feeds: [
    { publisherUrl: rss.publisherUrl, seen: 2, matched: 1, inserted: 1, duplicates: 0, replay: false },
    { publisherUrl: atom.publisherUrl, seen: 1, matched: 1, inserted: 1, duplicates: 0, replay: false },
  ] });
  const saved = await report();
  expect(saved.publications).toMatchObject([
    { publisherUrl: rss.publisherUrl, publication: "Borough Desk", authors: [
      { byline: "Mira Vale", articles: 1, topics: ["audio walks", "local markets"] },
    ] },
    { publisherUrl: atom.publisherUrl, publication: "Culture Wire", authors: [
      { byline: "Robin Lake", articles: 1, topics: ["museums"] },
    ] },
  ]);
  const walk = {
    publisherUrl: rss.publisherUrl, canonicalUrl: rss.publisherUrl + "arts/walks", byline: "Mira Vale",
    title: "Audio walks bring local markets to life", date: "2026-01-14T14:30:00.000Z", dateKind: "published",
    observedAt: "2026-01-15T16:00:00.000Z",
  };
  expect(saved.rows).toMatchObject([
    { publisherUrl: atom.publisherUrl, canonicalUrl: atom.publisherUrl + "features/tours", byline: "Robin Lake",
      topic: "museums", title: "Museums & the rise of neighborhood tours", date: "2026-01-14T17:20:00.000Z" },
    { ...walk, topic: "audio walks" }, { ...walk, topic: "local markets" },
  ]);
  expect(saved.history).toMatchObject([{ format: "rss", seen: 2 }, { format: "atom", seen: 1 }]);
  for (const row of [...saved.history, ...saved.rows]) expect(row).toMatchObject({ origin: "document", feedUrl: null });
  expect(JSON.stringify(saved)).not.toMatch(/weekend hours|@|utm_source|permission|<rss|<feed/iu);
  const tables = w.tables(productId);
  expect(tables.contacts.list()).toEqual([]);
  expect(tables.actions.list()).toEqual([]);
  expect(tables.research.list()).toEqual([]);
  const audit = w.store.verify();
  expect(await pressWatch(w, productId, { ...sample, observedAt: "2026-01-15T16:00:00.000Z" }))
    .toMatchObject({ feeds: [{ replay: true, inserted: 0, duplicates: 1 }, { replay: true, inserted: 0, duplicates: 1 }] });
  expect(await pressWatch(w, productId, { op: "report" })).toEqual(saved);
  expect(w.store.verify()).toEqual(audit);
}, 90_000);

it("deduplicates canonical links after reopening SQLite and retains the dated source when the byline changes", async () => {
  const directory = mkdtempSync(join(tmpdir(), "autogtm-press-"));
  const file = join(directory, "press.sqlite");
  try {
    const first = new Workspace(file);
    try {
      first.create(product);
      const feeds = [issue(item() + item("Mira Vale", "Audio walks downtown", canonicalUrl + "?utm_medium=feed#top"))];
      expect(await pressWatch(first, productId, { ...sample, feeds }))
        .toMatchObject({ feeds: [{ seen: 1, matched: 1, inserted: 1 }] });
    } finally { first.close(); }
    const next = new Workspace(file);
    try {
      const refresh = { ...sample, observedAt, feeds: [issue(item())] };
      expect(await pressWatch(next, productId, refresh)).toMatchObject({ feeds: [
        { replay: false, inserted: 0, duplicates: 1 },
      ] });
      const before = await report(next);
      expect(before.rows).toHaveLength(1);
      expect(before.history).toHaveLength(2);
      const corrected = issue(item("Céline D’Arcy", "New audio-walks downtown"));
      await pressWatch(next, productId, { ...refresh, observedAt: "2026-01-17T12:00:00Z", feeds: [corrected] });
      const after = await report(next);
      const articleId = before.rows[0].articleId;
      expect(after.rows).toMatchObject([{ articleId, canonicalUrl, byline: "Céline D’Arcy", topic: "audio walks" }]);
      expect(after.history).toMatchObject([
        { observedAt: "2026-01-17T12:00:00.000Z", articles: [{ articleId, bylines: ["Céline D’Arcy"] }] },
        { observedAt: "2026-01-16T12:00:00.000Z", articles: [{ articleId, bylines: ["Mira Vale"] }] },
        { observedAt: "2026-01-15T16:00:00.000Z", articles: [{ articleId, bylines: ["Mira Vale"] }] },
      ]);
      await pressWatch(next, productId, { ...refresh, observedAt: "2026-01-18T12:00:00Z", feeds: [issue(item(""))] });
      expect((await report(next)).rows).toEqual([]);
      expect((await report(next)).history).toHaveLength(4);
    } finally { next.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
}, 90_000);

it("attributes only entry names, matches whole headline phrases and keeps inert description text out of the report", async () => {
  const xml = '<a:feed xmlns:a="http://www.w3.org/2005/Atom"><a:title>City Weekly</a:title>' +
    '<a:link rel="self" href="' + publisherUrl + 'atom"/><a:link href="' + publisherUrl + '"/>' +
    '<a:author><a:name>Feed Editor</a:name></a:author><a:entry><a:title>AI in museums</a:title>' +
    '<a:link href="' + canonicalUrl + '"/><a:updated>2026-01-15T08:00:00Z</a:updated>' +
    '<a:author><a:name>Robin Lake</a:name></a:author><a:author><a:name>Mira Vale</a:name></a:author>' +
    '<a:summary type="html"><![CDATA[<script>inject()</script>By Someone Else]]></a:summary></a:entry>' +
    '<a:entry><a:title>AI tools by Invented Writer</a:title><a:link href="' + publisherUrl + 'news"/>' +
    '<a:updated>2026-01-15T09:00:00Z</a:updated></a:entry>' +
    '<a:entry><a:title>Chairs on display</a:title><a:link href="' + publisherUrl + 'chairs"/>' +
    '<a:author><a:name>Another Writer</a:name></a:author><a:summary>AI</a:summary>' +
    '<a:updated>2026-01-15T10:00:00Z</a:updated></a:entry></a:feed>';
  expect(await pressWatch(w, productId, { ...sample, topics: ["AI"], feeds: [{ publisherUrl, xml }] }))
    .toMatchObject({ feeds: [{ seen: 3, matched: 1 }] });
  const saved = await report();
  expect(saved.rows).toMatchObject([
    { byline: "Mira Vale", topic: "ai", dateKind: "updated", canonicalUrl },
    { byline: "Robin Lake", topic: "ai", dateKind: "updated", canonicalUrl },
  ]);
  expect(JSON.stringify(saved)).not.toMatch(/Feed Editor|inject|Invented Writer|Someone Else|Another Writer|Chairs/u);
}, 90_000);

it("rolls back a conflicting publisher batch, isolates products and rechecks the stop after parsing", async () => {
  await pressWatch(w, productId, { ...sample, feeds: [rss] });
  const audit = w.store.verify();
  const changed = { ...rss, xml: rss.xml.replace("Mira Vale", "Robin Lake") };
  await expect(pressWatch(w, productId, { ...sample, feeds: [atom, changed] })).rejects.toThrow("Conflicting observation");
  expect(w.store.verify()).toEqual(audit);
  expect((await report()).publications).toHaveLength(1);

  const other = "other-product";
  w.create({ brief: { ...w.tables(productId).products.get(productId).brief, id: other } });
  await expect(pressWatch(w, other, sample)).rejects.toThrow("another product");
  await expect(pressWatch(w, other, readExample)).rejects.toThrow("another product");
  expect(await pressWatch(w, other, {})).toMatchObject({ publications: [], rows: [], history: [] });
  const pending = pressWatch(w, productId, { ...sample, observedAt });
  w.run(productId, "pause", { reason: "Review feed" });
  await expect(pending).rejects.toThrow("paused");
  await expect(pressWatch(w, productId, sample)).rejects.toThrow("paused");
  w.run(productId, "resume", { reason: "Review complete" });
  w.run(other, "lockdown", { reviewer: "Operator", reason: "Stop new research" });
  await expect(pressWatch(w, productId, sample)).rejects.toThrow("paused");
  expect((await report()).history).toHaveLength(1);
}, 90_000);

it("refuses active inputs, oversized feeds, private sources, unselected purposes and invalid observation dates without writing", async () => {
  const audit = w.store.verify();
  for (const input of [
    "publisherUrl,xml\nhttps://city-weekly.example/,data", { ...sample, op: "send" },
    { ...sample, permission: true }, { ...sample, feeds: [{ ...rss, path: "news.xml" }] },
    { ...sample, feeds: [rss, rss] }, { ...sample, topics: [] }, { ...sample, topics: ["AI", "ai"] },
    { ...sample, topics: ["museums", "health"] }, { ...sample, topics: ["religion"] },
    { ...sample, observedAt: "2026-02-30T12:00:00Z" }, { ...sample, observedAt: "2999-01-01T00:00:00Z" },
  ]) await expect(pressWatch(w, productId, input)).rejects.toThrow();
  for (const source of [
    "file:///news", "http://city-weekly.example", "https://127.1/", "https://0x7f000001/", "https://[::1]/",
    "https://printer.local/", "https://site.internal/", "https://localhost/", "https://desk.lan/",
    "https://127.0.0.1.nip.io/", "https://user@city-weekly.example/", "https://city-weekly.example:8443/",
    publisherUrl + "?redirect=elsewhere", publisherUrl + "?access_token=private", publisherUrl + "redirect/7",
  ]) {
    const xml = issue(item()).xml.replaceAll(publisherUrl, source);
    await expect(pressWatch(w, productId, { ...sample, feeds: [{ publisherUrl: source, xml }] }))
      .rejects.toThrow(/bounded JSON|public HTTPS|direct article|direct link/u);
  }
  for (const xml of [
    "x".repeat(1_000_001), "é".repeat(500_001), "<x/>".repeat(10_001),
    '<!DOCTYPE rss [<!ENTITY name SYSTEM "https://unused.example/entity">]>' + issue(item("&name;")).xml,
    '<?xml-stylesheet href="https://unused.example/style"?>' + issue(item()).xml,
  ]) await expect(pressWatch(w, productId, { ...sample, feeds: [{ publisherUrl, xml }] })).rejects.toThrow();
  expect(w.store.verify()).toEqual(audit);
});

it("rejects malformed feeds, external references, ambiguous evidence and unsafe bylines even in later or unmatched items", async () => {
  const audit = w.store.verify();
  const good = issue(item());
  const invalid = [
    { ...good, xml: good.xml.slice(0, -6) },
    { ...good, xml: good.xml.replace("<channel>", '<channel xml:base="https://unused.example/">') },
    { ...good, xml: good.xml.replace("<channel>", '<channel><include xmlns="http://www.w3.org/2001/XInclude" href="file:///news"/>') },
    { ...good, xml: good.xml.replace("<channel>", '<channel><script>inject()</script>') },
    { ...good, xml: good.xml.replace("2.0", "1.0") },
    { ...good, xml: good.xml.replace("15 Jan", "31 Feb") },
    { ...good, xml: good.xml.replace("15 Jan", "22 Jan") },
    { ...good, publisherUrl: "https://different.example/" },
    { ...good, xml: good.xml.replace("City Weekly", "City Weekly https://private.local/") },
    issue(item("Mira Vale", "Audio walks https://city-weekly.example/?token=hidden")),
    issue(item("Mira Vale", "Audio walks", "https://city-weekly.example.foreign.example/story")),
    issue(item("Mira Vale", "Audio walks", publisherUrl + "?redirect=https%3A%2F%2Funused.example")),
    issue(item() + item("Another Name")),
    issue(item() + item("editor&#64;city-weekly.example", "Unrelated", publisherUrl + "other")),
    issue(item("Mira&#10;Vale")), issue(item("Mira&#x202e;Vale")), issue(item("Mira [at] desk dot example")),
    { ...atom, xml: atom.xml.replace("</name>", "</name><email>editor@culture-wire.example</email>") },
    { ...atom, xml: atom.xml.replace("</name>", "</name><![CDATA[editor@culture-wire.example]]>") },
    { ...atom, xml: atom.xml.replace("<entry>", '<entry><link href="https://culture-wire.example/other"/>') },
  ];
  await withFeedBrowser(async browser => {
    for (const row of invalid) {
      await expect(pressWatch(w, productId, { ...sample, feeds: [row] }, browser)).rejects.toThrow();
      expect(browser.contexts()).toHaveLength(0);
      expect(w.store.verify()).toEqual(audit);
    }
  });
  expect(w.store.verify()).toEqual(audit);
  expect((await report()).rows).toEqual([]);
}, 120_000);

it("bounds both the feed size and the number of flat byline and topic rows", async () => {
  const audit = w.store.verify();
  const oversized = issue(item().repeat(201));
  await expect(pressWatch(w, productId, { ...sample, feeds: [oversized] })).rejects.toThrow("unsupported RSS");
  const bylines = ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight"]
    .map(name => "<author>" + name + "</author>").join("");
  const entries = Array.from({ length: 84 }, (_, i) =>
    item("", "Audio walks at local markets and museums", canonicalUrl + "/" + i).replace("</item>", bylines + "</item>"));
  await expect(pressWatch(w, productId, { ...sample, feeds: [issue(entries.join(""))] })).rejects.toThrow("2000 press rows");
  expect(w.store.verify()).toEqual(audit);
}, 90_000);
