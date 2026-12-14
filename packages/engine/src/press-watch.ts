// spec/engine/index.md, "Story: Research markets and search visibility"
import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import { Schema as S } from "effect";
import { chromium, type Browser } from "playwright";
import { mayInspect, pressBeat, pressSource } from "../gen/engine.ts";
import { active } from "./authority.ts";
import { sourceUrl } from "./contacts.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, requireThat } from "./ledger.ts";
import { amount, id, label } from "./records.ts";
import { readPublicFeed } from "./research.ts";

const guide = S.Struct({namespaces:S.Struct({atom:label,dc:label,content:label,xmlns:label}),topics:S.NonEmptyArray(label)});
const {namespaces,topics:availableTopics} = S.decodeUnknownSync(guide)(
  JSON.parse(readFileSync(new URL("../../../resources/press.json",import.meta.url),"utf8")),
);
const link = S.NonEmptyString.check(S.isMaxLength(2048), S.isPattern(/^https:\/\/[^\s\\@\p{Cc}\p{Cf}]+$/iu));
const topics = S.Array(label.check(S.isMaxLength(64))).check(S.isMinLength(1), S.isMaxLength(12));
const feed = S.Struct({ publisherUrl: link, xml: S.NonEmptyString.check(S.isMaxLength(1_000_000)) });
const refresh = S.Struct({
  op: S.Literal("refresh"), productId: id, observedAt: label, topics,
  feeds: S.Array(feed).check(S.isMinLength(1), S.isMaxLength(8)),
});
const read = S.Struct({
  op: S.Literal("read"), intent: S.Literal("public-read"), productId: id, publisherUrl: link, feedUrl: link, topics,
});
const command = S.Union([refresh, read, S.Struct({ op: S.tagDefaultOmit("report") })]);
const format = S.Literals(["rss", "atom"]);
const names = S.Array(S.NonEmptyString.check(S.isMaxLength(120))).check(S.isMaxLength(8));
const dateField = S.String.check(S.isMaxLength(64));
const entry = S.Struct({ title: label, url: link, bylines: names, published: dateField, updated: dateField });
const documentFeed = S.Struct({
  format, publication: label, home: link, self: S.Array(link).check(S.isMaxLength(1)),
  entries: S.Array(entry).check(S.isMinLength(1), S.isMaxLength(200)),
});
const article = S.Struct({
  articleId: id, publisherUrl: link, canonicalUrl: link, title: label, date: label,
  dateKind: S.Literals(["published", "updated"]), bylines: names, topics,
});
const reference = S.Struct({ articleId: id, revision: S.NullOr(id) });
const observation = S.Struct({
  publisherUrl: link, feedUrl: S.optionalKey(link), publication: label, format, observedAt: label, recordedAt: amount, digest: id, topics,
  entries: S.Array(reference).check(S.isMaxLength(200)),
});

type Refresh = typeof refresh.Type;
type Article = typeof article.Type;
type Observation = typeof observation.Type;

function publicLink(value: string) {
  const url = sourceUrl(value);
  const host = url.hostname;
  const local = /(?:^|\.)(?:localhost|local|localdomain|internal|lan|home|corp|intranet|private|onion|invalid|arpa|localtest\.me|lvh\.me|nip\.io|sslip\.io)$/u;
  requireThat(url.protocol === "https:" && !url.port && host.length <= 253 && host.includes(".")
    && !isIP(host) && !local.test(host) && /^https:\/\/[a-z0-9.-]+(?:\/|$|\?|#)/iu.test(value)
    && host.split(".").every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(part)),
  "Use a public HTTPS publisher or article URL");
  const path = decodeURIComponent(url.pathname);
  requireThat(!/[%\\@<>?#\p{Cc}\p{Cf}]|\/\/|(?:^|[/._-])(?:redirect|redir|out|go|login|auth|oauth|token|password|unsubscribe)(?:$|[/._-])/iu.test(path)
    && !/[?&=@%:/\\]/u.test(url.hash), "Use a direct article or publication link");
  url.hash = "";
  for (const [key, value] of [...url.searchParams]) {
    requireThat(/^[\p{L}\p{M}\p{N} ._~-]{1,256}$/u.test(value), "Unsafe link parameter");
    if (/^(?:utm_[a-z_]+|gclid|fbclid|msclkid)$/iu.test(key)) url.searchParams.delete(key);
    else requireThat(/^(?:p|id|post|article|story|page|edition|lang|slug)$/iu.test(key)
      && url.searchParams.getAll(key).length === 1, "Use a direct link without private or redirect parameters");
  }
  url.searchParams.sort();
  requireThat(url.href.length <= 2048, "Link too long");
  return url;
}

function instant(value: string) {
  const rss = /^(?:(Mon|Tue|Wed|Thu|Fri|Sat|Sun), )?(\d{1,2}) ([A-Z][a-z]{2}) (\d{4}) (\d\d:\d\d)(:\d\d)? (GMT|UTC|UT|[+-]\d{4})$/u.exec(value);
  let iso = value;
  if (rss) {
    const [, , day, month, year, time, seconds, zone] = rss;
    const index = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ").indexOf(month) + 1;
    const offset = zone.length === 5 ? zone.slice(0, 3) + ":" + zone.slice(3) : "Z";
    iso = year + "-" + String(index).padStart(2, "0") + "-" + day.padStart(2, "0") + "T" + time + (seconds ?? ":00") + offset;
  }
  const day = iso.slice(0, 10);
  const at = Date.parse(iso);
  requireThat(/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/u.test(iso)
    && Number.isSafeInteger(at) && new Date(day).toISOString().startsWith(day)
    && (!rss?.[1] || new Date(day).toUTCString().startsWith(rss[1])), "Expected a valid dated source with a time zone");
  return at;
}

function plain(value: string) {
  const text = value.normalize("NFKC");
  requireThat(!/[<>\p{Cc}\p{Cf}\p{Zl}\p{Zp}@]|%40|\[at\]|\(at\)|\bat\s+\S+\s+dot\b/iu.test(text)
    && !/\/\/|www\.|\b(?:mailto|javascript|file):|\bdata:\S/iu.test(text),
    "Expected plain text without markup, links, controls or email addresses");
  return value.trim();
}

function byline(value: string) {
  const name = plain(value).normalize("NFC").replace(/ +/gu, " ");
  requireThat(/^\p{L}[\p{L}\p{M} .’'‐‑-]*$/u.test(name) && !/\bat\b.*(?:\bdot\b|\.\s*\p{L})/iu.test(name.normalize("NFKC")),
    "Expected a name in the article byline");
  return name;
}

function words(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
}

async function prepare(data: Refresh | typeof read.Type, now: number, permitted: () => boolean) {
  const selected = data.topics.map(value => value.normalize("NFKC").toLowerCase().replace(/ +/gu, " ")).sort();
  requireThat(new Set(selected).size === selected.length && selected.every(topic => availableTopics.includes(topic)),
    "Choose distinct non-sensitive topics from the report's availableTopics");
  let at: number;
  let sources: Refresh["feeds"];
  if (data.op === "read") {
    const { publisherUrl, feedUrl } = data;
    const publisher = publicLink(publisherUrl);
    const source = publicLink(feedUrl);
    requireThat(publisher.href === publisherUrl && source.href === feedUrl && publisher.hostname === source.hostname
      && !/[?#]/u.test(publisherUrl + feedUrl), "Review direct publisher and feed URLs on one host without parameters");
    const xml = await readPublicFeed(feedUrl, permitted);
    requireThat(permitted(), "Press research paused or brief changed");
    at = Date.now();
    sources = [{ publisherUrl, xml }];
  } else {
    requireThat(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/u.test(data.observedAt), "Use a UTC observation time");
    at = instant(data.observedAt);
    requireThat(at >= 0 && at <= now, "Observation outside the workspace clock");
    sources = data.feeds;
  }
  let bytes = 0;
  const feeds = sources.map(({ publisherUrl, xml }) => {
    const publisher = publicLink(publisherUrl);
    const size = Buffer.byteLength(xml);
    bytes += size;
    requireThat(size <= 1_000_000 && bytes <= 2_000_000 && xml.split("<", 10_002).length <= 10_001, "Press feed too large");
    const body = xml.replace(/^\uFEFF?<\?xml\s/u, "");
    requireThat(!/<!(?!--|\[CDATA\[)|<\?|\p{Cs}|(?![\t\n\r])\p{Cc}/u.test(body), "No DTDs, controls, entities or processing instructions");
    return { publisher, xml, feedUrl: data.op === "read" ? data.feedUrl : undefined };
  });
  requireThat(new Set(feeds.map(row => row.publisher.href)).size === feeds.length, "Supply one feed per publisher per observation");
  return { feeds, selected, at };
}

function extract({xml, atom, dc, content, xmlns}: {xml:string} & typeof namespaces) {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const root = doc.documentElement;
  const rss = root.localName === "rss" && root.namespaceURI === null && root.getAttribute("version") === "2.0";
  const invalid = () => new Error("Malformed or unsupported RSS 2.0 or Atom feed");
  if (doc.doctype || doc.getElementsByTagNameNS("*", "parsererror").length ||
    (!rss && !(root.localName === "feed" && root.namespaceURI === atom))) throw invalid();

  const children = (parent: Element, name: string, ns = root.namespaceURI) =>
    [...parent.children].filter(node => node.namespaceURI === ns && node.localName === name);
  const one = (nodes: Element[]) => {
    if (nodes.length !== 1) throw invalid();
    return nodes[0];
  };
  const text = (node: Element) => {
    if (node.childElementCount) throw invalid();
    return node.textContent;
  };
  const field = (parent: Element, name: string) => text(one(children(parent, name))).trim();
  const optional = (nodes: Element[]) => {
    if (!nodes.length) return "";
    const value = text(one(nodes)).trim();
    if (!value) throw invalid();
    return value;
  };
  const channel = rss ? one(children(root, "channel")) : root;
  const items = children(channel, rss ? "item" : "entry");
  if ((rss && root.childElementCount !== 1) || !items.length || items.length > 200) throw invalid();

  const self: string[] = [];
  const inert = rss
    ? ["title", "link", "description", "language", "copyright", "generator", "lastBuildDate", "pubDate", "category", "ttl", "guid", "author", "byline"]
    : ["id", "title", "subtitle", "updated", "published", "rights", "summary", "content", "category", "generator"];
  for (const node of doc.getElementsByTagName("*")) {
    const { localName: name, namespaceURI: ns, parentElement: parent } = node;
    const atomLink = ns === atom && name === "link";
    for (const attr of node.attributes) {
      if (attr.namespaceURI === xmlns || attr.name === "xml:lang") continue;
      if (node === root && rss && attr.name === "version") continue;
      if (atomLink && ["href", "rel", "type", "hreflang", "length", "title"].includes(attr.name)) continue;
      if (name === "guid" && attr.name === "isPermaLink") continue;
      if (name === "category" && ["term", "label"].includes(attr.name)) continue;
      if (attr.name === "type" && ["title", "subtitle", "summary", "content", "rights"].includes(name)
        && (attr.value === "text" || (name !== "title" && attr.value === "html"))) continue;
      throw invalid();
    }
    const container = node === root || node === channel || items.includes(node);
    if ((container || name === "author" && ns === atom) && [...node.childNodes].some(child =>
      (child.nodeType === Node.TEXT_NODE || child.nodeType === Node.CDATA_SECTION_NODE) && child.textContent?.trim())) throw invalid();
    if (container) continue;
    if (!rss && ns === atom && name === "name" && parent?.localName === "author" && !node.childElementCount) continue;
    if (!parent || (parent !== channel && !items.includes(parent))) throw invalid();
    if (!rss && ns === atom && name === "author") {
      if (node.childElementCount !== 1 || children(node, "name").length !== 1) throw invalid();
      continue;
    }
    if (node.childElementCount) throw invalid();
    if (atomLink) {
      const rel = node.getAttribute("rel") ?? "alternate";
      const href = node.getAttribute("href");
      if (!href || node.textContent.trim()) throw invalid();
      if (rel === "self" && parent === channel) self.push(href);
      else if (rss || rel !== "alternate" || !["text/html", "application/xhtml+xml"].includes(node.getAttribute("type") ?? "text/html")) throw invalid();
      continue;
    }
    if (rss && ns === dc && ["creator", "date", "subject", "language", "rights"].includes(name)) continue;
    if (rss && ns === content && name === "encoded") continue;
    if (ns !== root.namespaceURI || !inert.includes(name)) throw invalid();
  }

  const target = (parent: Element) => rss ? field(parent, "link")
    : one(children(parent, "link").filter(node => node.getAttribute("rel") !== "self")).getAttribute("href");
  return {
    format: rss ? "rss" : "atom", publication: field(channel, "title"), home: target(channel), self,
    entries: items.map(item => ({
      title: field(item, "title"), url: target(item),
      published: rss ? optional([...children(item, "pubDate"), ...children(item, "date", dc)]) : optional(children(item, "published")),
      updated: rss ? "" : optional(children(item, "updated")),
      bylines: rss
        ? [...children(item, "author"), ...children(item, "byline"), ...children(item, "creator", dc)].map(text)
        : children(item, "author").map(author => text(one(children(author, "name")))),
    })),
  };
}

function accept(raw: unknown, publisher: URL, xml: string, selected: string[], at: number, feedUrl?: string) {
  const result = S.decodeUnknownOption(documentFeed, { onExcessProperty: "error" })(raw);
  requireThat(result._tag === "Some", "Invalid feed title, link, date, byline or item count");
  const { format, publication, home, self, entries } = result.value;
  const publisherUrl = publisher.href;
  requireThat(publicLink(home).href === publisherUrl && self.every(url =>
    feedUrl ? url === feedUrl : publicLink(url).hostname === publisher.hostname),
    "Feed does not match its declared publisher");
  const seen = new Map<string, string>();
  const matches = new Map<string, Article>();
  const references: (typeof reference.Type)[] = [];
  for (const row of entries) {
    const target = publicLink(row.url);
    const dated = instant(row.published || row.updated);
    const updated = row.updated ? instant(row.updated) : dated;
    requireThat(target.href !== publisherUrl && (target.pathname !== "/" || target.search)
      && pressSource(publisher.hostname, target.hostname, dated, at) && updated >= dated && updated <= at,
    "Use a dated article on the publisher host no later than the observation");
    const canonicalUrl = target.href;
    const articleId = fingerprint([publisherUrl, canonicalUrl]);
    const bylines = [...new Set(row.bylines.map(byline))].sort();
    const title = plain(row.title);
    const headline = " " + words(title) + " ";
    const topics = selected.filter(topic => headline.includes(" " + topic + " "));
    const evidence: Article = {
      articleId, publisherUrl, canonicalUrl, title, date: new Date(dated).toISOString(),
      dateKind: row.published ? "published" : "updated", bylines, topics,
    };
    const digest = fingerprint(evidence);
    const prior = seen.get(articleId);
    requireThat(!prior || prior === digest, "Conflicting evidence for one canonical article");
    if (prior) continue;
    seen.set(articleId, digest);
    const matched = pressBeat(bylines.length, topics.length);
    if (matched) matches.set(digest, evidence);
    references.push({ articleId, revision: matched ? digest : null });
  }
  return {
    matches, snapshot: {
      publisherUrl, ...(feedUrl ? { feedUrl } : {}), publication: plain(publication), format, observedAt: new Date(at).toISOString(),
      digest: fingerprint(xml), topics: selected, entries: references,
    },
  };
}

export async function withFeedBrowser<T>(read: (browser: Browser) => Promise<T>) {
  const args = ["--disable-background-networking", "--dns-prefetch-disable", "--host-resolver-rules=MAP * ~NOTFOUND"];
  const browser = await chromium.launch({ args }).catch((error: unknown) => {
    if (process.platform === "darwin" && error instanceof Error && /MachPortRendezvousServer.*Permission denied/u.test(error.message)) {
      return chromium.launch({ args: [...args, "--single-process"] });
    }
    throw error;
  });
  try { return await read(browser); }
  finally { await browser.close(); }
}

async function readFeeds({ feeds, selected, at }: Awaited<ReturnType<typeof prepare>>, browser: Browser) {
  const context = await browser.newContext({ offline: true, javaScriptEnabled: false, serviceWorkers: "block", acceptDownloads: false });
  try {
    await context.route("**/*", route => route.abort("blockedbyclient"));
    const page = await context.newPage();
    const captures: ReturnType<typeof accept>[] = [];
    let rows = 0;
    for (const { publisher, xml, feedUrl } of feeds) {
      const raw: unknown = await page.evaluate(extract, {xml,...namespaces});
      const capture = accept(raw, publisher, xml, selected, at, feedUrl);
      for (const match of capture.matches.values()) rows += match.bylines.length * match.topics.length;
      requireThat(rows <= 2_000, "Refresh would produce more than 2000 press rows");
      captures.push(capture);
    }
    return captures;
  } finally {
    await context.close();
  }
}

function provenance(feedUrl?: string) {
  return { origin: feedUrl ? "feed" : "document", feedUrl: feedUrl ?? null };
}

type Author = { articles: number; topics: Set<string> };
type Publication = {
  origin: string;
  publisherUrl: string;
  publication: string;
  observedAt: string;
  authors: Map<string, Author>;
};

function report(snapshots: Observation[], lookup: (revision: string) => Article) {
  const groups = new Map<string, Publication>();
  const seen = new Set<string>();
  const revisions = new Map<string, Article>();
  const current: { source: Article; observedAt: string; publication: string; group: Publication; feedUrl: string | null }[] = [];
  const history = snapshots.sort((a, b) => b.observedAt.localeCompare(a.observedAt)).map(({ entries, ...capture }) => {
    const { publication, publisherUrl, observedAt } = capture;
    const { origin, feedUrl } = provenance(capture.feedUrl);
    const key = origin + publisherUrl;
    const group = groups.get(key) ?? { origin, publisherUrl, publication, observedAt, authors: new Map<string, Author>() };
    groups.set(key, group);
    const articles: Article[] = [];
    for (const { articleId, revision } of entries) {
      const latest = !seen.has(origin + articleId);
      seen.add(origin + articleId);
      if (!revision) continue;
      const source = revisions.get(revision) ?? lookup(revision);
      revisions.set(revision, source);
      articles.push(source);
      if (latest) current.push({ source, observedAt, publication, group, feedUrl });
    }
    return { ...capture, origin, feedUrl, seen: entries.length, articles };
  });
  current.sort((a, b) => b.source.date.localeCompare(a.source.date) || a.source.canonicalUrl.localeCompare(b.source.canonicalUrl));
  const rows = current.flatMap(({ source, observedAt, publication, group, feedUrl }) => {
    const { bylines, topics, ...evidence } = source;
    return bylines.flatMap(byline => {
      const summary = group.authors.get(byline) ?? { articles: 0, topics: new Set<string>() };
      summary.articles++;
      for (const topic of topics) summary.topics.add(topic);
      group.authors.set(byline, summary);
      return topics.map(topic => ({ publication, byline, topic, ...evidence, observedAt, origin: group.origin, feedUrl }));
    });
  });
  const publications = [...groups.values()].map(({ authors, ...publisher }) => ({
    ...publisher,
    authors: [...authors].map(([byline, summary]) => ({ byline, articles: summary.articles, topics: [...summary.topics].sort() })),
  }));
  return { availableTopics: [...availableTopics], publications, rows, history };
}

export async function pressWatch(w: Workspace, productId: string, input: unknown, session?: Browser) {
  const decoded = S.decodeUnknownOption(command, { onExcessProperty: "error" })(input);
  requireThat(decoded._tag === "Some", "Expected a press report, bounded JSON refresh or one explicit public-read feed");
  const data = decoded.value;
  const tables = w.tables(productId);
  const observations = w.store.collection(productId, "press-observation", observation);
  const evidence = w.store.collection(productId, "press-article", article);
  const scope = { productId, simulated: w.simulated };
  if (data.op === "report") {
    return w.store.transaction(() => ({ ...scope, op: data.op, ...report(observations.list(), key => evidence.get(key)) }));
  }
  requireThat(data.productId === productId, "Press request belongs to another product");
  const version = tables.products.get(productId).version;
  const permitted = () => mayInspect(data.op === "read", data.op === "read" && data.intent === "public-read", !active(tables, productId))
    && tables.products.get(productId).version === version;
  requireThat(permitted(), "Press research paused or brief changed");
  const batch = await prepare(data, w.now(), permitted);
  const captures = session ? await readFeeds(batch, session) : await withFeedBrowser(browser => readFeeds(batch, browser));
  return w.store.transaction(() => {
    requireThat(permitted(), "Press research paused or brief changed");
    const recordedAt = w.now();
    const feeds = captures.map(({ snapshot, matches }) => {
      const { publisherUrl, observedAt, feedUrl } = snapshot;
      const key = fingerprint(feedUrl ? [publisherUrl, observedAt, feedUrl] : [publisherUrl, observedAt]);
      const prior = observations.find(key);
      if (prior) requireThat(fingerprint(prior) === fingerprint({ ...snapshot, recordedAt: prior.recordedAt }),
        "Conflicting observation for the same publisher and time");
      let inserted = 0;
      if (!prior) {
        for (const [revision, source] of matches) {
          if (evidence.find(revision)) continue;
          evidence.put(revision, source, recordedAt, "recorded bylined press evidence");
          inserted++;
        }
        observations.put(key, { ...snapshot, recordedAt }, recordedAt, feedUrl ? "read public press feed" : "observed local press feed");
      }
      return { publisherUrl, observedAt, ...provenance(feedUrl), replay: !!prior, seen: snapshot.entries.length,
        matched: matches.size, inserted, duplicates: matches.size - inserted };
    });
    return { ...scope, op: data.op, feeds };
  });
}
