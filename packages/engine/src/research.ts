// spec/engine/index.md, "Story: Research markets and search visibility"
import { lookup } from "node:dns/promises";
import { createHash } from "node:crypto";
import { once } from "node:events";
import type { IncomingMessage } from "node:http";
import { get } from "node:https";
import { BlockList, isIP, isIPv6 } from "node:net";
import { networkInterfaces } from "node:os";
import { chromium, type Browser, type BrowserContext } from "playwright";

export type PageEvidence = {
  url: string;
  title: string;
  summary: string;
  facts: string[];
  profiles: Record<string, string>;
  recommendations: string[];
  error?: string;
};

const maxBytes = 2 * 1024 * 1024;
const restrictedHosts = [
  "linkedin.com", "lnkd.in", "facebook.com", "fb.com", "fb.me", "instagram.com",
  "threads.net", "threads.com", "x.com", "twitter.com", "t.co", "tiktok.com",
  "youtube.com", "youtu.be", "reddit.com", "redd.it", "pinterest.com", "snapchat.com",
  "discord.com", "discord.gg", "bsky.app", "mastodon.social", "whatsapp.com", "t.me",
  "github.com", "glassdoor.com", "indeed.com", "crunchbase.com", "craigslist.org",
  "linkedin.cn", "quora.com", "yelp.com", "weibo.com", "snap.com", "vk.com",
];
const privateHost = /\.(?:localhost|local|localdomain|internal|lan|home|arpa|onion|invalid)$/;
const authPath = /(?:^|[/._-])(?:accounts?|admin|auth|authorize|oauth2?|log[-_]?(?:in|out)|password|register|reset|sign[-_]?(?:in|out|up)|sso|unsubscribe|verify)(?:$|[/.;_-])/i;

class Refusal extends Error {}

export function publicUrl(value: string, base?: URL): URL | undefined {
  if (!value.trim() || value.length > 2048 || /[\\\p{Cc}]/u.test(value)) return;
  if (!base && !/^https:\/\//i.test(value.trim())) return;
  const url = URL.parse(value, base);
  if (!url || url.protocol !== "https:" || url.port || url.username || url.password) return;
  const host = url.hostname;
  if (!host.includes(".") || host.length > 253 || isIP(host) || privateHost.test(host) || authPath.test(host)) return;
  if (host.split(".").some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return;
  url.hash = "";
  let path: string;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    return;
  }
  if (authPath.test(path) || /[%\\\p{Cc}]/u.test(path) || (path.includes("@") && !/^\/@[\w-]+\/?$/.test(path))) return;
  for (const [key, param] of url.searchParams) {
    if (/auth|pass|token|secret|key|session|code|signature|ticket|email|redirect|login|nonce|csrf|cookie|^(sig|sid)$/i.test(key)
      || authPath.test(param) || /[@%\p{Cc}]/u.test(key + param)) return;
  }
  return url;
}

const nonPublic = new BlockList();
for (const subnet of [
  "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16",
  "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "192.168.0.0/16",
  "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/3",
  "2001::/23", "2001:db8::/32", "2002::/16", "3fff::/20",
]) {
  const [address, prefix] = subnet.split("/");
  nonPublic.addSubnet(address, Number(prefix), isIPv6(address) ? "ipv6" : "ipv4");
}
nonPublic.addAddress("168.63.129.16");

async function pin(host: string, signal: AbortSignal): Promise<string> {
  if (restrictedHosts.some(domain => host === domain || host.endsWith("." + domain))) {
    throw new Refusal("Automated research on this host is disabled. Use the company's public site.");
  }
  if (host.endsWith(".test") || host.endsWith(".example")) throw new Refusal("Reserved host.");
  const addresses = await Promise.race([
    lookup(host, { all: true, order: "ipv4first" }),
    once(signal, "abort").then(() => { throw new Refusal("DNS lookup timed out."); }),
  ]);
  const local = new Set(Object.values(networkInterfaces()).flat().map(entry => entry?.address));
  for (const { address } of addresses) {
    const v6 = isIPv6(address);
    if (local.has(address) || (v6 ? !/^[23][\da-f]{3}:/i.test(address) : isIP(address) !== 4)
      || nonPublic.check(address, v6 ? "ipv6" : "ipv4")) {
      throw new Refusal("DNS returned a private, local or reserved address.");
    }
  }
  if (!addresses.length) throw new Refusal("No public address found.");
  return addresses[0].address;
}

function request(url: URL, address: string, signal: AbortSignal, accept = "text/html, application/xhtml+xml"): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    get({
      hostname: address,
      servername: url.hostname,
      path: url.pathname + url.search,
      agent: false,
      rejectUnauthorized: true,
      signal,
      headers: {
        Host: url.hostname,
        "User-Agent": "AutoGTM/1.0 (public page research)",
        Accept: accept,
        "Accept-Encoding": "identity",
      },
    }, resolve).on("error", reject);
  });
}

// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
export async function verifyPublicMedia(value: string, digest: string, mime: "image/jpeg" | "video/mp4") {
  const url = publicUrl(value);
  if (!url || value !== url.href || url.search || !url.pathname.split("/").at(-1)?.startsWith(digest + ".")) {
    throw new Refusal("Expected the exact content-addressed HTTPS media URL");
  }
  const signal = AbortSignal.timeout(20_000);
  const address = await pin(url.hostname, signal);
  const response = await request(url, address, signal, mime);
  try {
    const type = (response.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
    const max = (mime === "image/jpeg" ? 8 : 16) * 1024 * 1024;
    if (response.statusCode !== 200 || type !== mime || (response.headers["content-encoding"] ?? "identity") !== "identity"
      || Number(response.headers["content-length"]) > max) throw new Refusal("Expected unmodified public media with no redirects");
    let size = 0;
    const hash = createHash("sha256");
    for await (const chunk of response) {
      if (!Buffer.isBuffer(chunk) || (size += chunk.length) > max) throw new Refusal("Unexpected public media size");
      hash.update(chunk);
    }
    if (!size || hash.digest("hex") !== digest) throw new Refusal("Hosted media differs from the approved file");
  } finally {
    response.destroy();
  }
}

async function boundedBody(response: IncomingMessage, limit: number, tooLarge: string) {
  if ((response.headers["content-encoding"] ?? "identity").toLowerCase() !== "identity") {
    throw new Refusal("Unexpected content encoding.");
  }
  if (Number(response.headers["content-length"]) > limit) throw new Refusal(tooLarge);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response) {
    if (!Buffer.isBuffer(chunk)) throw new Refusal("Invalid page data.");
    size += chunk.length;
    if (size > limit) throw new Refusal(tooLarge);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readHtml(response: IncomingMessage): Promise<string> {
  const type = response.headers["content-type"] ?? "";
  if (!/^(?:text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(type)) {
    throw new Refusal("Expected an HTML page.");
  }
  const bytes = await boundedBody(response, maxBytes, "HTML exceeds 2 MiB.");
  const charset = /charset\s*=\s*["']?([\w-]+)/i.exec(type)?.[1];
  return new TextDecoder(charset).decode(bytes);
}

export async function readPublicFeed(value: string, permitted: () => boolean) {
  const url = publicUrl(value);
  if (!url || url.href !== value || /[?#]/u.test(value)) throw new Refusal("Expected a direct public HTTPS feed.");
  const signal = AbortSignal.timeout(12_000);
  try {
    const address = await pin(url.hostname, signal);
    if (!permitted()) throw new Refusal("Press research paused or brief changed");
    const response = await request(url, address, signal, "application/rss+xml, application/atom+xml, application/xml, text/xml");
    try {
      const type = response.headers["content-type"] ?? "";
      if (response.statusCode !== 200 || !/^(?:application\/(?:(?:rss|atom)\+)?xml|text\/xml)(?:\s*;\s*charset\s*=\s*(?:"utf-8"|utf-8))?$/iu.test(type.trim())) {
        throw new Refusal("Expected a UTF-8 XML feed without redirects.");
      }
      const bytes = await boundedBody(response, 1_000_000, "Press feed too large");
      const xml = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      const encoding = /^<\?xml\s[^?]*\bencoding\s*=\s*["']([^"']+)/iu.exec(xml)?.[1];
      if (encoding && encoding.toLowerCase() !== "utf-8") throw new Refusal("Expected UTF-8 XML.");
      return xml;
    } finally {
      response.destroy();
    }
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new Refusal("Could not retrieve a UTF-8 feed over public HTTPS.");
  }
}

// spec/engine/index.md, "Story: Research markets and search visibility"
export async function readPublicDirectory(source: URL, permitted: () => boolean) {
  const url = publicUrl(source.href);
  if (!url || url.href !== source.href || /[?#]/u.test(source.href)) throw new Refusal("Use a direct public HTTPS directory");
  const signal = AbortSignal.timeout(12_000);
  const address = await pin(url.hostname, signal);
  if (!permitted()) throw new Refusal("Directory research paused or brief changed");
  const response = await request(url, address, signal);
  try {
    if (response.statusCode !== 200 || response.headers.refresh !== undefined) throw new Refusal("Expected a direct HTML response");
    return { url, html: await readHtml(response), robots: String(response.headers["x-robots-tag"] ?? "") };
  } finally {
    response.destroy();
  }
}

export async function download(source: URL) {
  const signal = AbortSignal.timeout(12_000);
  const address = await pin(source.hostname, signal);
  let url = source;
  for (let hop = 0; hop <= 3; hop++) {
    const response = await request(url, address, signal);
    try {
      const status = response.statusCode ?? 0;
      if ([301, 302, 303, 307, 308].includes(status)) {
        const target = publicUrl(response.headers.location ?? "", url);
        if (target?.origin !== source.origin) throw new Refusal("Blocked unsafe or cross-origin redirect.");
        url = target;
        continue;
      }
      if (status !== 200) throw new Refusal("Page unavailable (HTTP " + status + ").");
      return { url, html: await readHtml(response), robots: String(response.headers["x-robots-tag"] ?? "") };
    } finally {
      response.destroy();
    }
  }
  throw new Refusal("Too many redirects.");
}

async function launchResearchBrowser() {
  const args = ["--disable-background-networking", "--dns-prefetch-disable", "--host-resolver-rules=MAP * ~NOTFOUND"];
  return chromium.launch({ args }).catch((error: unknown) => {
    if (process.platform === "darwin" && error instanceof Error && /MachPortRendezvousServer.*Permission denied/.test(error.message)) {
      return chromium.launch({ args: [...args, "--single-process"] });
    }
    throw error;
  });
}

async function isolatedContext(browser: Browser) {
  const context = await browser.newContext({
    offline: true, javaScriptEnabled: false, serviceWorkers: "block", acceptDownloads: false,
  });
  try {
    await context.route("**/*", route => route.abort("blockedbyclient"));
    return context;
  } catch (error) {
    await context.close();
    throw error;
  }
}

export async function offlineContext() {
  const browser = await launchResearchBrowser();
  try { return { context: await isolatedContext(browser), browser }; }
  catch (error) {
    await browser.close();
    throw error;
  }
}

class OfflineBatch {
  #browser?: Browser;
  #launch?: Promise<Browser>;
  #closed = false;
  #inspections = 0;

  get closed() { return this.#closed; }
  get connected() { return this.#browser?.isConnected() ?? false; }
  get activeContexts() { return this.#browser?.contexts().length ?? 0; }
  get inspections() { return this.#inspections; }

  async withContext<T>(read: (context: BrowserContext) => Promise<T>) {
    if (this.#closed) throw new Error("Research browser scope ended");
    if (!this.#browser?.isConnected()) {
      this.#launch ??= launchResearchBrowser();
      try { this.#browser = await this.#launch; }
      finally { this.#launch = undefined; }
    }
    const context = await isolatedContext(this.#browser);
    try {
      this.#inspections++;
      return await read(context);
    } finally { await context.close(); }
  }

  async close() {
    this.#closed = true;
    const browser = await this.#launch ?? this.#browser;
    await browser?.close();
  }
}

export type ResearchBrowser = Omit<OfflineBatch, "close">;

export async function withResearchBrowser<T>(read: (session: ResearchBrowser) => Promise<T>, shared?: ResearchBrowser) {
  if (shared !== undefined) {
    if (!(shared instanceof OfflineBatch) || shared.closed) throw new Error("Expected an active offline research browser");
    return read(shared);
  }
  const session = new OfflineBatch();
  try { return await read(session); }
  finally { await session.close(); }
}

async function observe(context: BrowserContext, html: string) {
  const page = await context.newPage();
  try {
    await page.setContent('<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">');
    return await page.evaluate(source => {
      const doc = new DOMParser().parseFromString(source, "text/html");
      const title = doc.querySelector("head title")?.textContent ?? "";
      const meta = (selector: string) => doc.querySelector(selector)?.getAttribute("content") ?? "";
      const description = meta('meta[name="description" i]');
      const socialDescription = meta('meta[property="og:description" i]');
      const robots = [...doc.querySelectorAll('meta[name="robots" i],meta[name="googlebot" i]')]
        .map(element => element.getAttribute("content")).join(" ");
      const base = doc.querySelector("base[href]")?.getAttribute("href");
      const canonicals = [...doc.querySelectorAll('link[rel~="canonical" i]')]
        .map(element => element.getAttribute("href") ?? "");
      const schemas = [...doc.querySelectorAll('script[type="application/ld+json" i]')]
        .map(script => script.textContent);
      const refresh = !!doc.querySelector('meta[http-equiv="refresh" i]');
      const gated = !!doc.querySelector('input[type="password" i]');
      doc.querySelectorAll("script,link,base,meta,iframe,frame,object,embed,svg,math,template,noscript,form,img,picture,video,audio,source,track,[hidden],[aria-hidden=true i]").forEach(node => node.remove());
      document.head.append(...doc.querySelectorAll("head style"));
      document.body.replaceWith(doc.body);
      const visible = (element: HTMLElement) => element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      const links = [...document.querySelectorAll<HTMLAnchorElement>("a[href]")].filter(visible).slice(0, 300)
        .map(anchor => ({
          href: anchor.getAttribute("href") ?? "",
          navigation: !!anchor.closest("header,nav,footer,[role=navigation]")
            && /^(?:follow us on )?(?:x|twitter|instagram|facebook|github|youtube|tiktok|bluesky)$/i
              .test((anchor.getAttribute("aria-label") || anchor.innerText).trim()),
        }));
      const h1s = [...document.querySelectorAll("h1")].filter(visible).map(node => node.innerText);
      document.querySelectorAll("nav,footer,[role=navigation]").forEach(node => node.remove());
      const main = document.querySelector<HTMLElement>("main, [role=main]") ?? document.body;
      const blocks = [...main.querySelectorAll<HTMLElement>("h1,h2,h3,p,li,dt,dd,blockquote,summary,tr")]
        .filter(visible).slice(0, 100).map(node => ({ tag: node.tagName, text: node.innerText.slice(0, 1000) }));
      const adjacent: string[] = [];
      if (main.parentElement === document.body) {
        for (const side of ["nextElementSibling", "previousElementSibling"] as const) {
          for (let node = main[side]; node instanceof HTMLParagraphElement && adjacent.length < 12; node = node[side]) {
            if (visible(node) && !node.matches("[role=navigation],[role=contentinfo],[role=complementary],[data-nosnippet]")) {
              adjacent.push(node.innerText.slice(0, 1000));
            }
          }
        }
      }
      return { title, description, socialDescription, robots, base, canonicals, schemas, gated, refresh, links, h1s, blocks, adjacent,
        text: visible(main) ? main.innerText.slice(0, 2000) : "" };
    }, html);
  } finally {
    await page.close();
  }
}

type Observation = Awaited<ReturnType<typeof observe>>;

function clean(text: string) {
  const line = text.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/[\s\p{Cc}]+/gu, " ").trim();
  if (/[@＠]|%40|\[at\]|\(at\)|\bat\s+\S+\s+(?:dot|\[dot\]|\(dot\))\s+\w+/i.test(line)) return "";
  return line.slice(0, 400);
}

function structuredData(schemas: string[]) {
  const types = new Set<string>();
  const companies: string[] = [];
  let malformed = false;
  for (const script of schemas) {
    let root: unknown;
    try {
      root = JSON.parse(script);
    } catch {
      malformed = true;
      continue;
    }
    const queue: unknown[] = Array.isArray(root) ? root : [root];
    for (const node of queue) {
      if (!node || typeof node !== "object") continue;
      if ("@graph" in node && Array.isArray(node["@graph"])) {
        for (const item of node["@graph"]) queue.push(item);
      }
      if (!("@type" in node)) continue;
      const raw = node["@type"];
      let organization = false;
      for (const value of Array.isArray(raw) ? raw : [raw]) {
        if (typeof value !== "string") continue;
        const type = value.replace(/^https?:\/\/schema\.org\//, "");
        if (!/^[A-Za-z][\w-]{0,64}$/.test(type)) continue;
        types.add(type);
        if (/^(Organization|Corporation|LocalBusiness)$/.test(type)) organization = true;
      }
      if (organization && "sameAs" in node) {
        const sameAs = node.sameAs;
        for (const link of Array.isArray(sameAs) ? sameAs : [sameAs]) {
          if (typeof link === "string" && companies.length < 100) companies.push(link);
        }
      }
    }
  }
  return { types: [...types].slice(0, 12), companies, malformed };
}

const socialPaths = new Map<string, RegExp>([
  ["linkedin.com", /^\/(?:company|showcase)\/[\w-]+\/?$/],
  ["youtube.com", /^\/(?:@|channel\/|c\/)[\w-]+\/?$/],
  ["github.com", /^\/[\w-]+\/?$/],
  ["x.com", /^\/\w+\/?$/],
  ["twitter.com", /^\/\w+\/?$/],
  ["instagram.com", /^\/[\w.]+\/?$/],
  ["facebook.com", /^\/[\w.]+\/?$/],
  ["tiktok.com", /^\/@[\w-]+\/?$/],
  ["bsky.app", /^\/profile\/[\w.-]+\/?$/],
]);

function profilesFor(url: URL, base: URL | undefined, links: Observation["links"], companies: string[]) {
  const profiles = new Map<string, string>();
  const brand = url.hostname.replace(/^www\./, "").split(".")[0];
  for (const { href, navigation } of [...companies.map(href => ({ href, navigation: true })), ...links]) {
    const link = publicUrl(href, base);
    if (!link || href.trim().startsWith("#")) continue;
    link.search = "";
    const path = link.pathname;
    const domain = link.hostname.replace(/^www\./, "");
    const section = /^\/(about|company|contact|team|careers|pricing|products?|solutions|customers|case-studies|blog|docs|faq|press|news|research)(?:-us)?\/?$/i.exec(path)?.[1];
    if (section && link.origin === url.origin) {
      const key = section.toLowerCase();
      if (!profiles.has(key)) profiles.set(key, link.href);
    } else if (socialPaths.get(domain)?.test(path) && !/^\/(share|intent|explore|search|home|watch|settings|help|privacy|sharer\.php|posts|reels|groups)\/?$/i.test(path)) {
      const key = domain === "twitter.com" ? "x" : domain.split(".")[0];
      const handle = path.split("/").filter(Boolean).at(-1)?.replace(/^@/, "").toLowerCase();
      const branded = handle === brand || (brand.length >= 3 && handle?.startsWith(brand));
      if (!profiles.has(key) && (navigation || key === "linkedin" || branded)) {
        profiles.set(key, link.href);
      }
    }
  }
  return Object.fromEntries(profiles);
}

export function requirePublicPage(page: { title: string; h1s: readonly string[]; text: string; gated: boolean; refresh: boolean }) {
  const title = clean(page.title);
  const headings = page.h1s.map(clean).filter(Boolean);
  if (page.refresh) throw new Refusal("Blocked a client-side refresh or redirect.");
  if (page.gated || [title, ...headings, page.text.trim()].some(text =>
    /^(sign in|log in|login|authentication required|access denied|just a moment|verify (that )?you are human|security check|captcha|forbidden|403|404|page not found|(?:please )?enable javascript to continue)\b/i.test(text))) {
    throw new Refusal("Authentication, challenge or unavailable page. Research stopped.");
  }
}

function evidence(url: URL, page: Observation, header: string): PageEvidence {
  const title = clean(page.title);
  const description = clean(page.description);
  const headings = page.h1s.map(clean).filter(Boolean);
  requirePublicPage(page);
  const blocks = page.blocks.map(({ tag, text }) => ({ tag, text: clean(text) })).filter(block => block.text);
  const paragraph = blocks.find(block => block.tag === "P")?.text;
  const summary = description || clean(page.socialDescription) || paragraph || headings[0] || blocks[0]?.text || clean(page.text);
  if (!summary && !title) throw new Refusal("No public text found in the static HTML.");
  const base = page.base ? publicUrl(page.base, url) : url;
  const canonical = publicUrl(page.canonicals[0] ?? "", base);
  const schema = structuredData(page.schemas);
  const robots = [header, page.robots].join(" ").toLowerCase().split(/[\s,]+/);
  const facts = [...new Set([title, ...headings.slice(0, 3), summary, ...blocks.map(block => block.text),
    ...page.adjacent.map(clean)].filter(Boolean))].slice(0, 12);
  const recommendations: string[] = [];
  if (!page.title.trim()) recommendations.push("Add a page title naming the offering and its audience.");
  if (!page.description.trim()) recommendations.push("Add a meta description summarizing who the page helps and how.");
  if (headings.length !== 1) recommendations.push("Use one visible H1 to state the page topic. Found " + headings.length + ".");
  if (canonical && page.canonicals.length === 1) {
    facts.push("Canonical URL declared as " + canonical.href);
    if (canonical.href !== url.href) recommendations.push("Confirm that the declared canonical is the preferred version of this page.");
  } else {
    recommendations.push("Declare one public HTTPS canonical URL for the preferred version of this page.");
  }
  if (robots.includes("noindex") || robots.includes("none")) {
    facts.push("Robots directives include noindex or none.");
    recommendations.push("Review the noindex directive before targeting search visibility. Keep it for intentionally excluded pages.");
  }
  if (robots.includes("nosnippet") || robots.includes("max-snippet:0")) {
    facts.push("Robots directives restrict snippets.");
    recommendations.push("Review snippet restrictions if search engines should quote the page.");
  }
  if (schema.types.length) facts.push("Declared JSON-LD types include " + schema.types.join(", ") + ".");
  if (schema.malformed) recommendations.push("Fix the invalid JSON in the page's JSON-LD markup.");
  if (!schema.types.length) recommendations.push("Add JSON-LD for the main entity, using only details supported by visible text.");
  const question = blocks.findIndex(block => /^(H1|H2|H3|SUMMARY|DT)$/.test(block.tag) && /\?$/.test(block.text));
  if (question < 0) {
    recommendations.push("For AI answers, add a buyer question as a heading and answer it directly with a verifiable fact.");
  } else if (!/^(P|DD)$/.test(blocks[question + 1]?.tag ?? "")) {
    recommendations.push("Put a concise, sourced answer immediately below the question “" + blocks[question].text + "”.");
  }
  return { url: url.href, title, summary, facts, profiles: profilesFor(url, base, page.links, schema.companies), recommendations };
}

function inspect(inputs: { url: string; html?: string }[], shared?: ResearchBrowser): Promise<PageEvidence[]> {
  return withResearchBrowser(async session => {
    const results: PageEvidence[] = [];
    for (const input of inputs) {
      let source = "";
      let failure = "Could not retrieve this page over public HTTPS.";
      try {
        const url = publicUrl(input.url);
        if (!url) {
          const parsed = URL.parse(input.url);
          if (parsed && /^https?:$/.test(parsed.protocol)) source = parsed.origin;
          throw new Refusal("Expected a public HTTPS URL without credentials, private addresses or authentication paths.");
        }
        source = url.href;
        const page = "html" in input ? { url, html: input.html, robots: "" } : await download(url);
        const { html } = page;
        if (!html) throw new Refusal("Empty HTML page.");
        if (Buffer.byteLength(html) > maxBytes) throw new Refusal("HTML exceeds 2 MiB.");
        failure = "Could not start offline Playwright Chromium.";
        const observation = await session.withContext(context => {
          failure = "Could not inspect the static HTML in Playwright Chromium.";
          return observe(context, html);
        });
        results.push(evidence(page.url, observation, page.robots));
      } catch (error) {
        results.push({
          url: source, title: "", summary: "", facts: [], profiles: {}, recommendations: [],
          error: error instanceof Refusal ? error.message : failure,
        });
      }
    }
    return results;
  }, shared);
}

export async function inspectPages(urls: string[], shared?: ResearchBrowser): Promise<PageEvidence[]> {
  return inspect(urls.map(url => ({ url })), shared);
}

export async function inspectHtml(url: string, html: string, shared?: ResearchBrowser): Promise<PageEvidence> {
  const [page] = await inspect([{ url, html }], shared);
  return page;
}
