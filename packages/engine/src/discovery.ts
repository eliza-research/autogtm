// spec/engine/index.md, "Story: Research markets and search visibility"
import { readFileSync } from "node:fs";
import { Schema as S } from "effect";
import type { BrowserContext } from "playwright";
import { discoveryAnswer, discoveryChange, discoveryPreview, mayInspect } from "../gen/engine.ts";
import { active } from "./authority.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { label } from "./records.ts";
import { download, publicUrl, requirePublicPage, withResearchBrowser } from "./research.ts";

const topic = label.check(S.isBetweenLength(2, 96), S.isPattern(/^[\p{L}\p{N}][\p{L}\p{N} .,'’&()+#?-]*$/u));
const scope = { url: label, topics: S.optionalKey(S.Array(topic).check(S.isBetweenLength(1, 8))) };
const html = S.NonEmptyString.check(S.isMaxLength(2 * 1024 * 1024));
const command = S.Union([
  S.Struct({ ...scope, html, previousHtml: S.optionalKey(html) }),
  S.Struct({ ...scope, intent: S.Literal("public-read") }),
]);
const guide = parse(S.Struct({
  scope: S.String, method: S.String, limits: S.String, sources: S.Record(S.String, S.String),
  checks: S.Array(S.Struct({
    id: label, evidence: S.Literals(["observed", "editorial", "unknown"]), source: label, next: label,
  })),
}), JSON.parse(readFileSync(new URL("../../../resources/discovery.json", import.meta.url), "utf8")));

function fold(text: string) {
  return text.normalize("NFKC").replace(/\s+/gu, " ").trim().toLowerCase();
}

async function inspect(context: BrowserContext, html: string) {
  const page = await context.newPage();
  try {
    await page.setContent('<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">');
    return await page.evaluate(source => {
      const doc = new DOMParser().parseFromString(source, "text/html");
      if (doc.querySelectorAll("*").length > 20000 || doc.links.length > 1000) return null;
      const meta = (selector: string) => [...doc.querySelectorAll(selector)].map(node => node.getAttribute("content") ?? "");
      const head = {
        titles: [...doc.querySelectorAll("head title")].map(node => node.textContent),
        descriptions: meta('head meta[name="description" i]'),
        agents: meta('meta[name="robots" i],meta[name="googlebot" i]'),
        base: doc.querySelector("base[href]")?.getAttribute("href") ?? null,
        canonicals: [...doc.querySelectorAll('link[rel~="canonical" i]')].map(node => ({
          inHead: doc.head.contains(node), href: node.getAttribute("href") ?? "",
        })),
        scripts: [...doc.scripts].filter(node => node.type.split(";")[0].trim().toLowerCase() === "application/ld+json")
          .map(node => node.textContent),
        refresh: !!doc.querySelector('meta[http-equiv="refresh" i]'),
        gated: !!doc.querySelector('input[type="password" i]'),
      };
      doc.querySelectorAll("script,link,base,meta,iframe,frame,object,embed,svg,math,template,noscript,form,picture source,video,audio,track").forEach(node => node.remove());
      doc.body.querySelectorAll("[hidden],[aria-hidden=true i]").forEach(node => node.remove());
      document.head.append(...doc.querySelectorAll("head style"));
      const still = document.createElement("style");
      still.textContent = "*{animation:none!important;transition:none!important}";
      document.head.append(still);
      document.body.replaceWith(doc.body);
      const visible = (node: HTMLElement) => node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      const anchors = [...document.querySelectorAll<HTMLAnchorElement>("a[href]")].filter(visible);
      const positions = new Map(anchors.map((link, index) => [link, index]));
      const links = anchors.map(link => ({
        href: link.getAttribute("href") ?? "",
        label: link.innerText.trim() || [...link.querySelectorAll("img")].filter(visible).map(img => img.alt).join(" ").trim(),
        nofollow: link.rel.toLowerCase().split(/\s+/u).includes("nofollow"),
      }));
      const ids = [...document.querySelectorAll("[id],a[name]")].map(node => node.id || node.getAttribute("name") || "");
      document.querySelectorAll("nav,footer,[role=navigation]").forEach(node => node.remove());
      const main = [...document.querySelectorAll<HTMLElement>('main,[role=main]')].find(visible) ?? document.body;
      const nodes = [...main.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6,dt,summary")].filter(visible);
      if (nodes.length > 500 || nodes.some(node => node.textContent.length > 4096)) return null;
      const headings = nodes.filter(node => node.tagName.startsWith("H")).map(node => ({
        level: Number(node.tagName.slice(1)), text: node.innerText.trim(),
      }));
      const restrict = "span[data-nosnippet],div[data-nosnippet],section[data-nosnippet]";
      const questions = nodes.flatMap((node, index) => {
        const question = node.innerText.trim();
        if (!/[?？؟]$/u.test(question)) return [];
        const next = node.nextElementSibling;
        const answer = next instanceof HTMLElement && next.matches("p,dd") && visible(next) ? next : null;
        return [{
          position: index + 1, question, text: answer?.innerText.trim() ?? "",
          restricted: !!(answer?.closest(restrict) || answer?.querySelector(restrict)),
          links: [...(answer?.querySelectorAll<HTMLAnchorElement>("a[href]") ?? [])]
            .map(link => positions.get(link)).filter(i => i !== undefined),
        }];
      });
      const count = (selector: string) => [...main.querySelectorAll<HTMLElement>(selector)].filter(visible).length;
      const attribution = { authorLinks: count('a[href][rel~="author" i]'), citations: count("cite"), times: count("time[datetime]") };
      return { ...head, links, ids, headings, questions, attribution, text: visible(main) ? main.innerText.trim() : "" };
    }, html);
  } finally {
    await page.close();
  }
}

type Page = NonNullable<Awaited<ReturnType<typeof inspect>>>;

function controls(tags: string[], header: string | null) {
  const directives = [...tags];
  let scoped = false;
  let ambiguous = false;
  for (const part of header?.toLowerCase().split(",") ?? []) {
    const agent = /^\s*([a-z0-9*-]+)\s*:/u.exec(part);
    if (agent && !agent[1].startsWith("max-")) {
      scoped = true;
      if (agent[1] === "googlebot") directives.push(part.slice(agent[0].length));
    } else if (scoped) ambiguous = true;
    else directives.push(part);
  }
  const value = directives.join(",").toLowerCase();
  const tokens = new Set(value.split(/[\s,]+/u));
  const caps = [...value.matchAll(/(?:^|[\s,])max-snippet:\s*(\d+)(?=$|[\s,])/gu)]
    .map(match => Number(match[1])).filter(Number.isSafeInteger);
  const limit = caps.length ? caps.reduce((a, b) => Math.min(a, b)) : null;
  const noindex = tokens.has("noindex") || tokens.has("none");
  const nofollow = tokens.has("nofollow") || tokens.has("none");
  const nosnippet = tokens.has("nosnippet") || limit === 0;
  return {
    metaTags: tags.length, headerPresent: header === null ? null : !!header, ambiguous,
    noindex, nofollow, nosnippet, maxSnippet: limit,
    preview: discoveryPreview(noindex, nosnippet, limit !== null),
  };
}

const object = S.is(S.Record(S.String, S.Unknown));
const types = new Set(["WebPage", "Article", "Product", "Offer", "Organization", "Person", "SoftwareApplication",
  "BlogPosting", "FAQPage", "QAPage", "Event", "VideoObject", "BreadcrumbList", "JobPosting", "LocalBusiness"]);

function structured(scripts: string[]) {
  const syntax: number[] = [], shape: number[] = [];
  const recognized = new Set<string>();
  let values = 0, typed = 0, withoutContext = 0;
  let exceeded = scripts.length > 16 || scripts.reduce((bytes, script) => bytes + Buffer.byteLength(script), 0) > 131072;
  function visit(node: unknown, level: number, context: boolean, root: boolean): boolean {
    if (++values > 1024 || level > 12) {
      exceeded = true;
      return false;
    }
    if (Array.isArray(node)) return (!root || !!node.length) && node.every(child => visit(child, level + 1, context, root));
    if (!object(node)) return !root;
    const scoped = "@context" in node ? !!node["@context"] : context;
    if ("@type" in node) {
      const names: unknown[] = Array.isArray(node["@type"]) ? node["@type"] : [node["@type"]];
      if (!names.length || !names.every(name => typeof name === "string" && !!name.trim())) return false;
      typed++;
      if (!scoped) withoutContext++;
      for (const name of names) {
        if (typeof name !== "string") continue;
        const local = name.replace(/^https?:\/\/schema\.org\//u, "");
        if (types.has(local)) recognized.add(local);
      }
    }
    return Object.entries(node).every(([key, child]) =>
      key === "@context" || visit(child, level + 1, scoped, key === "@graph"));
  }
  for (const [index, script] of scripts.entries()) {
    if (exceeded) break;
    let value: unknown;
    try {
      value = JSON.parse(script);
    } catch {
      syntax.push(index + 1);
      continue;
    }
    const before = typed;
    if ((!visit(value, 1, false, true) || before === typed) && !exceeded) shape.push(index + 1);
  }
  return {
    count: scripts.length, digest: fingerprint(scripts), exceeded,
    syntax: exceeded ? null : syntax, shape: exceeded ? null : shape,
    typed: exceeded ? null : typed, withoutContext: exceeded ? null : withoutContext,
    recognized: exceeded ? null : [...recognized].sort(),
  };
}

function metadata(values: string[]) {
  const contents = values.map(value => value.trim());
  return { count: values.length, nonempty: contents.filter(Boolean).length,
    lengths: contents.map(value => [...value].length), digest: fingerprint(contents) };
}

function destinations(page: Page, url: URL) {
  const base = page.base === null ? url : publicUrl(page.base, url);
  const canonical = page.canonicals[0];
  const resolve = (raw: string) => base || /^https:\/\//iu.test(raw) ? publicUrl(raw, base) : undefined;
  const target = canonical && resolve(canonical.href);
  const navigation = {
    count: page.canonicals.length, inHead: page.canonicals.filter(item => item.inHead).length,
    target: !canonical ? "absent" : page.canonicals.length > 1 ? "multiple" : !target ? "unresolved"
      : target.href === url.href ? "self" : target.origin === url.origin ? "same-origin" : "other-origin",
    relative: !!canonical && !/^https:\/\//iu.test(canonical.href.trim()),
    fragment: !!canonical?.href.includes("#"), digest: fingerprint(page.canonicals),
  };
  const ids = new Set(page.ids);
  const broken: number[] = [], unlabeled: number[] = [];
  const internal = new Set<string>(), references = new Set<number>();
  let outside = 0, same = 0, omitted = 0, local = 0, nofollow = 0;
  for (const [index, anchor] of page.links.entries()) {
    const link = resolve(anchor.href);
    if (!link) {
      omitted++;
      continue;
    }
    if (anchor.nofollow) nofollow++;
    if (!anchor.label) unlabeled.push(index + 1);
    if (link.href !== url.href) {
      references.add(index);
      if (link.origin !== url.origin) outside++;
      else {
        local++;
        internal.add(link.href);
      }
      continue;
    }
    same++;
    const hash = anchor.href.slice(anchor.href.indexOf("#") + 1);
    if (anchor.href.includes("#") && hash && !/^top$/iu.test(hash) && !hash.includes(":~:")) {
      try {
        if (!ids.has(decodeURIComponent(hash))) broken.push(index + 1);
      } catch {
        broken.push(index + 1);
      }
    }
  }
  return {
    canonical: navigation, references,
    links: {
      base: !base ? "unresolved" : base.origin === url.origin ? "same-origin" : "other-origin",
      count: page.links.length, internal: local, distinctInternal: internal.size,
      external: outside, samePage: same, outsideScope: omitted, nofollow, unlabeled, broken,
      digest: fingerprint([page.base, page.links]),
    },
  };
}

function summarize(page: Page, url: URL, header: string | null, topics: string[]) {
  const { canonical, links, references } = destinations(page, url);
  const robots = controls(page.agents, header);
  const jsonLd = structured(page.scripts);
  const title = metadata(page.titles), description = metadata(page.descriptions);
  const headings = {
    levels: page.headings.map(h => h.level), digest: fingerprint(page.headings),
    primary: page.headings.filter(h => h.level === 1 && h.text).length,
    empty: page.headings.filter(h => !h.text).length,
    skipped: page.headings.flatMap((h, i) => i && h.level > page.headings[i - 1].level + 1 ? [i + 1] : []),
  };
  const answers = page.questions.map(item => {
    const candidates = item.links.filter(i => references.has(i)).map(i => i + 1);
    return {
      position: item.position, length: item.text.length, digest: fingerprint([item.question, item.text]),
      references: candidates, state: discoveryAnswer(!!item.text, item.restricted, !!candidates.length),
    };
  });
  const text = fold(page.text);
  const matches = topics.map((term, i) => ({
    position: i + 1, title: page.titles.some(value => fold(value).includes(term)),
    heading: page.headings.some(h => fold(h.text).includes(term)), main: text.includes(term),
    question: page.questions.some(q => fold(q.question).includes(term)),
    answer: page.questions.some(q => fold(q.text).includes(term)),
  }));
  const signals = { robots, canonical, title, description, headings, links, jsonLd, answers, matches, attribution: page.attribution,
    main: { length: page.text.length, digest: fingerprint(page.text) } };
  const flags: Record<string, boolean> = {
    noindex: robots.noindex, snippet: robots.nosnippet || robots.maxSnippet !== null,
    scope: robots.ambiguous, nofollow: robots.nofollow,
    canonical: canonical.count > 1 || canonical.inHead !== canonical.count || canonical.target === "unresolved"
      || canonical.relative || canonical.fragment,
    base: links.base !== "same-origin", alternate: ["same-origin", "other-origin"].includes(canonical.target),
    title: title.count !== 1 || !title.nonempty, description: description.count !== 1 || !description.nonempty,
    syntax: !!jsonLd.syntax?.length, shape: !!jsonLd.shape?.length, budget: jsonLd.exceeded, context: !!jsonLd.withoutContext,
    labels: !!links.unlabeled.length, fragments: !!links.broken.length, internal: !links.internal,
    heading: headings.primary !== 1 || headings.levels[0] !== 1 || !!headings.empty || !!headings.skipped.length,
    topic: matches.some(hit => !hit.main), question: !answers.length || answers.some(answer => answer.state === "missing"),
    restricted: answers.some(answer => answer.state === "restricted"),
    citation: answers.some(answer => answer.state === "review-evidence"),
    support: answers.some(answer => answer.references.length), verify: true,
  };
  return { signals, flags };
}

type Audit = ReturnType<typeof summarize> & { digest: string };

function compare(prior: Audit, latest: Audit) {
  const baseline: Record<string, unknown> = prior.signals;
  const changes = { introduced: new Array<string>(), resolved: new Array<string>(),
    persistent: new Array<string>(), unavailable: new Array<string>() };
  for (const { id, evidence } of guide.checks) {
    if (evidence === "unknown" && id !== "budget") continue;
    if (["syntax", "shape", "context"].includes(id) && (prior.flags.budget || latest.flags.budget)) {
      changes.unavailable.push(id);
      continue;
    }
    const delta = discoveryChange(prior.flags[id], latest.flags[id]);
    if (delta === "introduced" || delta === "resolved" || delta === "persistent") changes[delta].push(id);
  }
  return {
    previousDigest: prior.digest, previous: prior.signals,
    changed: Object.entries(latest.signals).filter(([key, signal]) => fingerprint(signal) !== fingerprint(baseline[key])).map(([key]) => key),
    ...changes,
  };
}

export async function discovery(w: Workspace, productId: string, value: unknown) {
  const parsed = S.decodeUnknownOption(command, { onExcessProperty: "error" })(value);
  requireThat(parsed._tag === "Some", "Supply a page URL with HTML or explicit public-read intent. Compare only supplied HTML.");
  const input = parsed.value;
  const tables = w.tables(productId);
  const { brief, version } = tables.products.get(productId);
  const url = publicUrl(input.url);
  requireThat(url && !input.url.includes("#") && url.origin === publicUrl(brief.url)?.origin,
    "Use a public HTTPS page on the current product origin without credentials or a fragment");
  requireThat(mayInspect(!("html" in input), "intent" in input, !active(tables, productId)), "Research paused or missing public-read intent");
  const topics = (input.topics ?? []).map(fold);
  requireThat(new Set(topics).size === topics.length, "Select distinct topics");
  const prior = "html" in input ? input.previousHtml : undefined;
  return withResearchBrowser(async browser => {
    const source = "html" in input ? { url, html: input.html, robots: null }
      : await download(url).catch(() => { throw new Error("Public page unavailable or outside allowed public reads"); });
    requireThat([source.html, prior ?? ""].every(markup => Buffer.byteLength(markup) <= 2 * 1024 * 1024), "HTML exceeds 2 MiB");
    async function audit(markup: string) {
      const page = await browser.withContext(context => inspect(context, markup));
      requireThat(page, "Use at most 20,000 elements, 1,000 links and 500 heading or question candidates of at most 4,096 characters each");
      requirePublicPage({ ...page, title: page.titles[0] ?? "", h1s: page.headings.filter(h => h.level === 1).map(h => h.text) });
      requireThat(page.text, "No public text in static HTML");
      return { ...summarize(page, source.url, source.robots, topics), digest: fingerprint(markup) };
    }
    const latest = await audit(source.html);
    const comparison = prior === undefined ? null : compare(await audit(prior), latest);
    requireThat(active(tables, productId) && tables.products.get(productId).version === version, "Research paused or product changed");
    const queue = guide.checks.filter(row => latest.flags[row.id]).map(row => ({ ...row, source: guide.sources[row.source] }));
    return {
      productId, briefVersion: version, origin: "html" in input ? "document" : "page",
      page: { origin: source.url.origin, key: fingerprint(source.url.href), redirected: source.url.href !== url.href,
        httpStatus: source.robots === null ? null : 200 },
      conditions: fingerprint({ url: source.url.href, topics, publicRead: "intent" in input }),
      digest: latest.digest, signals: latest.signals, comparison,
      byEvidence: {
        observed: queue.filter(row => row.evidence === "observed"),
        editorial: queue.filter(row => row.evidence === "editorial"),
        unknown: queue.filter(row => row.evidence === "unknown"),
      },
      priority: queue.map(row => row.id), limits: guide.limits,
      unverified: ["robots.txt", "indexed", "canonical selection", "ranking", "rich results", "claim support", "AI citations"],
    };
  }, w.researchBrowser);
}
