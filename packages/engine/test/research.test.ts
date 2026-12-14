// spec/engine/index.md, "Story: Research markets and search visibility"
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { RequestOptions } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { Schema as S } from "effect";
import { afterEach, aroundAll, beforeEach, expect, it, vi } from "vitest";
import { Workspace } from "../src/engine.ts";
import { marketMap } from "../src/market-map.ts";
import { pressWatch, withFeedBrowser } from "../src/press-watch.ts";
import { inspectHtml, inspectPages, type ResearchBrowser } from "../src/research.ts";
import { visibility } from "../src/visibility.ts";

const network = vi.hoisted(() => ({
  lookup: vi.fn<(host: string) => Promise<{ address: string }[]>>(),
  get: vi.fn<(options: RequestOptions, respond: (body: Readable) => void) => EventEmitter>(),
}));

vi.mock("node:dns/promises", () => ({ lookup: network.lookup }));
vi.mock("node:https", () => ({ get: network.get }));

let browser: ResearchBrowser;
aroundAll(async run => {
  await Workspace.withResearchBrowser(shared => {
    browser = shared;
    return run();
  });
  expect(browser.closed).toBe(true);
  expect(browser.connected).toBe(false);
});
afterEach(() => {
  expect(browser.activeContexts).toBe(0);
});

beforeEach(() => {
  network.lookup.mockReset();
  network.get.mockReset();
});

function reply(statusCode: number, html: string | Buffer = "", headers: Record<string, string> = {}, onResponse?: () => void) {
  network.get.mockImplementationOnce((_, respond) => {
    respond(Object.assign(Readable.from([typeof html === "string" ? Buffer.from(html) : html]), {
      statusCode,
      headers: { "content-type": "text/html; charset=UTF-8", ...headers },
    }));
    onResponse?.();
    return new EventEmitter();
  });
}

const source = "https://acme.test/";
const empty = { title: "", summary: "", facts: [], profiles: {}, recommendations: [] };

it("reads public market evidence and company references without following links or executing the page", async () => {
  const page = await inspectHtml(source, `
    <title>Acme &amp; Co</title>
    <meta name="description" content="Warehouse planning for small retailers.">
    <link rel="canonical" href="/">
    <link rel="preconnect" href="https://unused.invalid/">
    <script type="application/ld+json">
      {"@graph":[{"@type":"Organization","sameAs":["https://www.linkedin.com/company/acme/?trk=abc","mailto:personal@acme.test"]},
                 {"@type":"Person","sameAs":"https://github.com/personal"}]}
    </script>
    <script>document.title = "Script ran"; document.cookie = "tracking=1"</script>
    <style>.hidden { display: none }</style>
    <nav><a href="/pricing?utm_source=test#plans">Pricing</a><a href="/login">Account</a></nav>
    <main>
      <h1>Warehouse planning</h1>
      <h2>Who uses Acme?</h2><p>We serve 60 shops in Oregon.</p>
      <p>We serve 60 shops in Oregon.</p>
      <p hidden>Hidden text</p><p class="hidden">Hidden claim</p>
      <p>Contact Jane&#64;acme.test</p><p>Jane [at] acme [dot] test</p>
      <img src="https://unused.invalid/media"><iframe src="https://unused.invalid/frame"></iframe>
      <a href="mailto:jane@acme.test">Email</a>
      <a href="https://linkedin.com/in/personal">Founder</a>
      <a href="https://github.com/personal">Author</a>
      <a href="https://x.com/acme/status/123">Post</a>
      <a href="https://acme.test.evil.test/about">External</a>
      <a href="https://x.com.evil.test/acme">External</a>
      <a href="https://user:password@acme.test/team">Private</a>
      <a href="http://acme.test/careers">Insecure</a>
      <a href="/contact?email=jane%40acme.test">Personal</a>
      <a href="/unrelated">Other</a>
    </main>
    <footer>
      <a href="https://x.com/acme?ref=tracker">Follow us</a><a href="/about">About</a>
      <a href="https://github.com/personal">Website by Jane</a>
      <a href="https://www.youtube.com/@acme">Acme videos</a>
    </footer>
  `, browser);
  expect(page.error).toBeUndefined();
  expect(page).toMatchObject({ url: source, title: "Acme & Co", summary: "Warehouse planning for small retailers." });
  expect(page.profiles).toEqual({
    about: source + "about",
    pricing: source + "pricing",
    linkedin: "https://www.linkedin.com/company/acme/",
    x: "https://x.com/acme",
    youtube: "https://www.youtube.com/@acme",
  });
  expect(page.facts.filter(fact => fact.includes("60 shops"))).toEqual(["We serve 60 shops in Oregon."]);
  expect(page.facts.join(" ")).toContain("JSON-LD types include Organization, Person");
  expect(JSON.stringify(page)).not.toMatch(/hidden|script ran|jane|personal|tracking|unused|password/i);
  expect(page.recommendations).toEqual([]);
  expect(network.lookup).not.toHaveBeenCalled();
  expect(network.get).not.toHaveBeenCalled();
});

it("keeps adjacent public restrictions without promoting hidden material, neighboring panels or footers", async () => {
  const paragraph = "Order individual tickets here.";
  const primary = "<h1>Walking tours</h1><p>" + paragraph + "</p>";
  const longer = "Visible notice ".repeat(45);
  const html = "<main>" + primary + "</main><p>We serve school groups.</p>" +
    "<p hidden>Invisible restriction</p><p aria-hidden='TRUE'>Unlisted visitors</p>" +
    "<p style='display:none'>Hidden notice</p><p>Private visitor@example.org</p><p>" + longer + "</p>" +
    "<aside><p>Sidebar promotion</p></aside><footer><p>Footer promotion</p></footer><nav><p>Navigation text</p></nav>";
  const page = await inspectHtml(source, html, browser);
  expect(page.summary).toBe(paragraph);
  expect(page.facts).toEqual(["Walking tours", paragraph, "We serve school groups.", longer.slice(0, 400)]);
  expect(network.lookup).not.toHaveBeenCalled();
  expect(network.get).not.toHaveBeenCalled();
});

it("reuses only the offline browser and closes separate contexts even when an inspection throws", async () => {
  const inspected = browser.inspections;
  await expect(browser.withContext(async context => {
    expect(browser.activeContexts).toBe(1);
    await context.addCookies([{ url: source, name: "synthetic", value: "one" }]);
    expect((await context.cookies()).map(cookie => cookie.name)).toEqual(["synthetic"]);
    const page = await context.newPage();
    const responses: string[] = [];
    context.on("response", response => { responses.push(response.url()); });
    const [blocked] = await Promise.all([
      page.waitForEvent("requestfailed"),
      page.setContent('<body><p>Original</p><script>document.querySelector("p").remove()</script><img src="https://unused.invalid/pixel">'),
    ]);
    expect(blocked.url()).toBe("https://unused.invalid/pixel");
    expect(blocked.failure()).toBeTruthy();
    expect(await page.locator("p").textContent()).toBe("Original");
    expect(responses).toEqual([]);
    throw new Error("Inspection ended");
  })).rejects.toThrow("Inspection ended");
  expect(browser.activeContexts).toBe(0);
  expect(browser.connected).toBe(true);
  await browser.withContext(async context => {
    expect(context.pages()).toEqual([]);
    expect(await context.cookies()).toEqual([]);
  });
  expect(browser.inspections - inspected).toBe(2);
  expect(browser.activeContexts).toBe(0);
  const retired = await Workspace.withResearchBrowser(scope => Promise.resolve(scope));
  await expect(inspectPages([source], retired)).rejects.toThrow(/active offline/u);
  expect(network.lookup).not.toHaveBeenCalled();
  expect(network.get).not.toHaveBeenCalled();
});

it("distinguishes quoted claims from SEO and answer suggestions on incomplete pages", async () => {
  const page = await inspectHtml(source, `
    <meta name="robots" content="NOINDEX, nosnippet">
    <script type="application/ld+json">{oops</script>
    <p>Acme measures inventory daily.</p>
  `, browser);
  expect(page.summary).toBe("Acme measures inventory daily.");
  expect(page.facts).toContain(page.summary);
  expect(page.facts.join(" ")).not.toMatch(/ranking|AI answers/);
  const actions = page.recommendations.join(" ");
  for (const signal of ["title", "meta description", "H1", "canonical", "noindex", "snippet", "invalid JSON", "AI answers"]) {
    expect(actions).toContain(signal);
  }
});

it("declines sign-ins, client redirects and empty or oversized documents without evidence", async () => {
  for (const [html, reason] of [
    ['<title>Portal</title><input type="password">', "Authentication"],
    ['<meta http-equiv="refresh" content="0;url=https://unused.invalid/"><p>Redirect</p>', "redirect"],
    ["<h1>Verify you are human</h1>", "challenge"],
    ["<script>document.write('Not a public fact')</script>", "No public text"],
    ["x".repeat(2 * 1024 * 1024 + 1), "2 MiB"],
  ]) {
    const result = await inspectHtml(source, html, browser);
    expect(result.error).toContain(reason);
    expect(result).toMatchObject(empty);
  }
  expect(network.lookup).not.toHaveBeenCalled();
  expect(network.get).not.toHaveBeenCalled();
});

it("refuses unsafe targets and prohibited social hosts before DNS", async () => {
  const urls = [
    "not a url", "file:///etc/hosts", "http://acme.com", "https://acme.com:8443/",
    "https://user:password@acme.com/", "https://acme.com/?token=secret", "https://acme.com/%6cogin", "https://login.acme.com/",
    "https://localhost.", "https://printer.local", "https://intranet", "https://db.internal",
    "https://127.1", "https://0x7f000001", "https://[::ffff:127.0.0.1]", "https://169.254.169.254",
    "https://www.linkedin.com./company/acme", "https://m.facebook.com/acme", "https://x.com/acme",
  ];
  const pages = await inspectPages(urls, browser);
  expect(pages).toHaveLength(urls.length);
  expect(JSON.stringify(pages)).not.toMatch(/password|secret/);
  for (const page of pages) {
    expect(page.error).toBeTruthy();
    expect(page).toMatchObject(empty);
  }
  expect(network.lookup).not.toHaveBeenCalled();
  expect(network.get).not.toHaveBeenCalled();
});

const address = "93.184.216.34";

it("refuses the entire DNS answer when even one address is non-public", async () => {
  for (const unsafe of ["10.2.3.4", "100.64.0.1", "169.254.169.254", "192.168.0.1", "198.18.0.1",
    "::1", "::ffff:10.1.2.3", "fc00::1", "fe80::1", "64:ff9b::7f00:1", "2002:7f00:1::", "2001:db8::1"]) {
    network.lookup.mockResolvedValueOnce([{ address }, { address: unsafe }]);
    const [result] = await inspectPages(["https://example.org"], browser);
    expect(result.error).toMatch(/private/);
    expect(result).toMatchObject(empty);
  }
  expect(network.get).not.toHaveBeenCalled();
});

it("finishes each page before resolving the next and returns sanitized failures in order", async () => {
  const ipv6 = "2606:4700:4700::1111";
  network.lookup.mockResolvedValueOnce([{ address: ipv6 }]).mockRejectedValueOnce(new Error("private DNS detail"));
  reply(503);
  const pending = inspectPages(["https://example.org/", "https://example.com/"], browser);
  expect(network.lookup).toHaveBeenCalledTimes(1);
  const pages = await pending;
  expect(network.get).toHaveBeenCalledTimes(1);
  expect(network.get.mock.calls[0][0].hostname).toBe(ipv6);
  expect(pages.map(page => page.url)).toEqual(["https://example.org/", "https://example.com/"]);
  expect(pages[0].error).toContain("503");
  expect(pages[1].error).toBeTruthy();
  expect(pages[1]).toMatchObject(empty);
  expect(JSON.stringify(pages)).not.toContain("private DNS detail");
});

it("pins the verified address through same-origin redirects, never forwards cookies and preserves TLS identity", async () => {
  network.lookup.mockResolvedValueOnce([{ address }]).mockResolvedValueOnce([{ address: "10.0.0.2" }]);
  reply(302, "", { location: "/market", "set-cookie": "session=secret" });
  reply(401);
  const [page, later] = await inspectPages(["https://example.org/start", "https://example.org/again"], browser);
  expect(page.error).toContain("401");
  expect(page).toMatchObject(empty);
  expect(later.error).toMatch(/private/);
  expect(network.lookup).toHaveBeenCalledWith("example.org", { all: true, order: "ipv4first" });
  expect(network.get.mock.calls.map(([options]) => options.path)).toEqual(["/start", "/market"]);
  for (const [options] of network.get.mock.calls) {
    expect(options).toMatchObject({
      hostname: address, servername: "example.org", headers: { Host: "example.org" }, agent: false, rejectUnauthorized: true,
    });
    expect(JSON.stringify(options.headers)).not.toMatch(/cookie|secret|authorization/i);
  }
});

it("stops unsafe redirects and refuses non-HTML, failed and oversized responses", async () => {
  network.lookup.mockResolvedValue([{ address }]);
  reply(301, "", { location: "//other.org/landing" });
  reply(307, "", { location: "https://127.0.0.1/" });
  reply(302, "", { location: "/auth/login" });
  reply(403, "<p>Private</p>");
  reply(200, "media", { "content-type": "video/mp4" });
  reply(200, "x".repeat(2 * 1024 * 1024 + 1));
  const paths = ["/cross", "/private", "/redirect", "/unavailable", "/media", "/large"];
  const results = await inspectPages(paths.map(path => "https://example.org" + path), browser);
  expect(network.get.mock.calls.map(([options]) => options.path)).toEqual(paths);
  const reasons = ["redirect", "redirect", "redirect", "403", "HTML", "2 MiB"];
  for (const [index, result] of results.entries()) {
    expect(result.error).toContain(reasons[index]);
    expect(result).toMatchObject(empty);
  }
});

it("caps redirect loops and refuses protocol downgrades before opening another connection", async () => {
  network.lookup.mockResolvedValue([{ address }]);
  for (let hop = 0; hop < 4; hop++) reply(308, "", { location: "/loop" });
  reply(302, "", { location: "http://example.org/target" });
  const [loop, downgrade] = await inspectPages(["https://example.org/loop", "https://example.org/start"], browser);
  expect(loop.error).toContain("Too many redirects");
  expect(downgrade.error).toContain("Blocked");
  expect(network.get).toHaveBeenCalledTimes(5);
});

it("observes the final source and isolates successful pages on either side of a failed request", async () => {
  network.lookup.mockResolvedValue([{ address }]);
  reply(302, "", { location: "/market" });
  reply(200, '<title>Retail</title><h1>Oregon market</h1><a href="/pricing">Pricing</a>', { "x-robots-tag": "noindex" });
  reply(429);
  reply(200, "<p>Public page</p>");
  const inspected = browser.inspections;
  const [first, failed, last] = await inspectPages(["https://example.org", "https://example.org/busy", "https://example.com"], browser);
  expect(browser.inspections - inspected).toBe(2);
  expect(browser.activeContexts).toBe(0);
  expect(network.lookup).toHaveBeenCalledTimes(3);
  expect(network.get).toHaveBeenCalledTimes(4);
  expect(first.url).toBe("https://example.org/market");
  expect(first.facts).toContain("Oregon market");
  expect(first.profiles).toEqual({ pricing: "https://example.org/pricing" });
  expect(first.recommendations.join(" ")).toContain("noindex");
  expect(failed.error).toContain("429");
  expect(last.facts).toEqual(["Public page"]);
  expect(last.title).toBe("");
  expect(last.profiles).toEqual({});
  expect(last.recommendations.join(" ")).not.toContain("noindex");
});

// spec/engine/index.md, "Story: Research markets and search visibility"
// spec/engine/index.md, "Story: Coordinate parallel agents"
it("keeps the current live page authoritative across document imports, withdrawals and failures", async () => {
  const dir = mkdtempSync(join(tmpdir(), "research-evidence-"));
  const workspace = new Workspace(join(dir, "live.sqlite"), false, browser);
  try {
    const id = "acme";
    const url = "https://example.org/market";
    const markets = ["Oregon"];
    const goal = "Review venues";
    workspace.create({ brief: { id, name: "Acme", url, description: "Venue research", markets,
      goals: [goal], audience: "Owners", channels: ["research"] } });
    visibility(workspace, id, { op: "plan", queries: [{ id: "walks", url, topic: "guided walks", query: "Where are guided walks?",
      engine: "search", language: "en", location: "Oregon", surface: "search" }] });
    const company = () => marketMap(workspace, id, { segment: "Guided walks", goal, markets, titles: ["Director"],
      companies: [{ name: "Acme", domain: "example.org" }] }).companies[0];
    const pasted = { url, html: "<p>Acme stopped guided walks in Oregon.</p>" };
    await workspace.research(id, pasted);
    expect(visibility(workspace, id)).toMatchObject({ queries: [{ page: { status: "unmeasured", evidence: null } }] });
    network.lookup.mockResolvedValue([{ address }]);
    const read = { intent: "public-read", urls: [url] };
    const claim = "Acme offers guided walks in Oregon.";
    reply(200, "<p>" + claim + "</p>");
    const [page] = await workspace.research(id, read);
    expect(page).toMatchObject({ origin: "page", usable: true, facts: [claim] });
    const [document] = await workspace.research(id, pasted);
    expect(document.usable).toBe(true);
    await workspace.research(id, { ...pasted, url: url + "/notes" });
    expect(visibility(workspace, id)).toMatchObject({ queries: [{ page: { status: "observed", topicCovered: true,
      evidence: { origin: "page", facts: [claim] } } }] });
    expect(company()).toMatchObject({ decision: "shortlist", observations: [{ origin: "page", status: "current" }] });
    const task = workspace.claim(id, { taskId: "evidence", agent: "researcher" });
    expect(task.prompt).toContain(claim);
    expect(task.prompt).not.toContain(document.facts[0]);
    const report = { status: "ready", sources: [{ id: "s", url, claim, observedOn: new Date(page.at).toISOString().slice(0, 10) }],
      deliverables: task.deliverables.map(name => ({ name, content: claim, sourceIds: ["s"] })), gaps: [], nextStep: "Review." };
    expect(workspace.run(id, "report", { taskId: task.taskId, token: task.token, report })).toMatchObject({
      report: { status: "ready" }, provenance: [{ origin: "observed", capture: "page", supported: true }],
    });
    reply(200, "<p>Acme is in Oregon.</p>");
    await workspace.research(id, read);
    await workspace.research(id, { url, html: "<p>" + claim + "</p>" });
    expect(company()).toMatchObject({ decision: "gap", matchedTerms: [] });
    expect(workspace.run(id, "plan")).toContainEqual(expect.objectContaining({ id: "evidence", status: "blocked" }));
    reply(503);
    reply(200, "<p>" + claim + "</p>");
    await workspace.research(id, { ...read, urls: [url, url + "?utm_source=guide"] });
    expect(company()).toMatchObject({ decision: "refresh", observations: [{ origin: "page", status: "unavailable" }] });
    expect(visibility(workspace, id)).toMatchObject({ queries: [{ page: { status: "unavailable", topicCovered: null,
      evidence: { error: "Page unavailable (HTTP 503)." } } }] });
    reply(200, "<p>" + claim + "</p>");
    await workspace.research(id, read);
    expect(company().decision).toBe("shortlist");
    expect(workspace.run(id, "plan")).toContainEqual(expect.objectContaining({ id: "evidence", status: "ready" }));
    expect(network.get).toHaveBeenCalledTimes(5);
  } finally {
    workspace.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);

const productId = "acme";
const publisherUrl = "https://example.org/";
const feedUrl = publisherUrl + "news.xml";
const press = { op: "read", intent: "public-read", productId, publisherUrl, feedUrl, topics: ["museums"] };
const feedType = { "content-type": 'application/rss+xml; charset="UTF-8"' };
const rss = '<rss version="2.0"><channel><title>Weekly</title><link>https://example.org/</link>' +
  '<item><title>Museums reopen</title><link>https://example.org/arts</link><author>Robin Lake</author>' +
  '<pubDate>Mon, 06 Jan 2025 12:00:00 GMT</pubDate></item></channel></rss>';
const atom = '<feed xmlns="http://www.w3.org/2005/Atom"><title>Weekly</title><link href="https://example.org/"/>' +
  '<link rel="self" href="https://example.org/news.xml"/><entry><title>Museums reopen</title>' +
  '<link href="https://example.org/arts"/><author><name>Mira Vale</name></author>' +
  '<updated>2025-01-06T12:00:00Z</updated></entry></feed>';
const pressBrief = { id: productId, name: "Acme", url: publisherUrl, description: "Venue research", markets: ["Oregon"],
  goals: ["Review venues"], audience: "Owners", channels: ["research"] };

it("pins one reviewed feed per read and separates real observations from later imports on a simulated clock", () => withFeedBrowser(async feed => {
  const w = new Workspace(":memory:");
  try {
    w.create({ brief: pressBrief });
    w.run(productId, "advance", { milliseconds: 86_400_000 });
    network.lookup.mockResolvedValue([{ address }]);
    const before = Date.now();
    reply(200, rss, { ...feedType, "set-cookie": "ignored=private" });
    expect(await pressWatch(w, productId, press, feed)).toMatchObject({ op: "read", simulated: true,
      feeds: [{ origin: "feed", publisherUrl, feedUrl, seen: 1, matched: 1, inserted: 1 }] });
    reply(200, atom, { "content-type": "application/atom+xml" });
    await pressWatch(w, productId, press, feed);
    const after = Date.now();
    await pressWatch(w, productId, { op: "refresh", productId, topics: press.topics, observedAt: new Date(w.now()).toISOString(),
      feeds: [{ publisherUrl, xml: rss.replace("Robin Lake", "Local Writer") }] }, feed);
    const saved = await pressWatch(w, productId, {}, feed);
    if (saved.op !== "report") throw new Error("Expected press report");
    expect(saved.history).toMatchObject([
      { origin: "document", feedUrl: null, format: "rss" },
      { origin: "feed", feedUrl, format: "atom", articles: [{ bylines: ["Mira Vale"] }] },
      { origin: "feed", feedUrl, format: "rss", articles: [{ bylines: ["Robin Lake"] }] },
    ]);
    for (const snapshot of saved.history.slice(1)) {
      expect(Date.parse(snapshot.observedAt)).toBeGreaterThanOrEqual(before);
      expect(Date.parse(snapshot.observedAt)).toBeLessThanOrEqual(after);
      expect(snapshot.recordedAt).toBe(w.now());
    }
    expect(saved.rows).toMatchObject([{ origin: "document", byline: "Local Writer" }, { origin: "feed", feedUrl, byline: "Mira Vale" }]);
    expect(saved.publications).toHaveLength(2);
    expect(w.tables(productId).contacts.list()).toEqual([]);
    expect(w.tables(productId).actions.list()).toEqual([]);
    expect(network.lookup).toHaveBeenCalledTimes(2);
    expect(network.get).toHaveBeenCalledTimes(2);
    for (const [options] of network.get.mock.calls) {
      expect(options).toMatchObject({ hostname: address, servername: "example.org", path: "/news.xml", agent: false,
        rejectUnauthorized: true, headers: { Host: "example.org", "Accept-Encoding": "identity" } });
      expect(JSON.stringify(options.headers)).not.toMatch(/cookie|private|authorization|referer/i);
    }
    expect(feed.contexts()).toHaveLength(0);
  } finally { w.close(); }
}), 90_000);

it("refuses unreviewed or unsafe feeds before a request and discards changed, redirected or unsupported sources", () => withFeedBrowser(async feed => {
  const w = new Workspace(":memory:");
  try {
    w.create({ brief: pressBrief });
    const audit = w.store.verify();
    for (const change of [
      { intent: undefined }, { productId: undefined }, { productId: "other" }, { observedAt: "2025-01-08T00:00:00Z" },
      { topics: ["health"] }, { feedUrl: "https://other.org/feed" }, { feedUrl: feedUrl + "?utm_source=tracker" },
      { feedUrl: feedUrl + "#ref" }, { feedUrl: publisherUrl + "signin/feed" }, { feedUrl: "https://user@example.org/feed" },
      { publisherUrl: "https://x.com/", feedUrl: "https://x.com/feed" }, { feeds: [{ publisherUrl, xml: rss }] },
    ]) await expect(pressWatch(w, productId, { ...press, ...change }, feed)).rejects.toThrow();
    expect(network.lookup).not.toHaveBeenCalled();
    network.lookup.mockResolvedValueOnce([{ address }, { address: "127.0.0.1" }]).mockResolvedValue([{ address }]);
    await expect(pressWatch(w, productId, press, feed)).rejects.toThrow("private");
    expect(network.get).not.toHaveBeenCalled();
    reply(302, "", { ...feedType, location: "/other.xml" });
    await expect(pressWatch(w, productId, press, feed)).rejects.toThrow("redirect");
    expect(network.get).toHaveBeenCalledTimes(1);
    const invalid: Record<string, string>[] = [
      {}, { "content-type": "text/xml; charset=ISO-8859-1" }, { ...feedType, "content-encoding": "gzip" },
      { ...feedType, "content-length": "1000001" },
    ];
    for (const headers of invalid) {
      reply(200, rss, headers);
      await expect(pressWatch(w, productId, press, feed)).rejects.toThrow();
    }
    for (const xml of [
      "é".repeat(500_001), Buffer.of(0xff), '<?xml version="1.0" encoding="ISO-8859-1"?>' + rss,
      "<!DOCTYPE rss>" + rss, atom.replace("news.xml", "other.xml"),
      rss.replace("Mon, 06 Jan 2025", "01 Jan 2999"), rss.replace(".org/arts", ".com/arts"),
    ]) {
      reply(200, xml, { "content-type": "application/xml" });
      await expect(pressWatch(w, productId, press, feed)).rejects.toThrow();
    }
    expect(w.store.verify()).toEqual(audit);
    const pending = pressWatch(w, productId, press, feed);
    const calls = network.get.mock.calls.length;
    w.run(productId, "pause", { reason: "Hold research" });
    await expect(pending).rejects.toThrow("paused");
    expect(network.get).toHaveBeenCalledTimes(calls);
    w.run(productId, "resume", { reason: "Reviewed" });
    reply(200, rss, feedType, () => {
      const amendment = { brief: { ...pressBrief, audience: "Museums" }, reason: "Change audience" };
      const { preview } = S.decodeUnknownSync(S.Struct({ preview: S.String }))(w.run(productId, "brief-review", amendment));
      w.run(productId, "brief-review", { ...amendment, preview, reviewer: "Operator" });
    });
    await expect(pressWatch(w, productId, press, feed)).rejects.toThrow("brief changed");
    expect(await pressWatch(w, productId, {}, feed)).toMatchObject({ rows: [], history: [] });
    expect(feed.contexts()).toHaveLength(0);
  } finally { w.close(); }
}), 90_000);
