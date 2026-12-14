// spec/engine/index.md, "Story: Research markets and search visibility"
import { Schema as S } from "effect";
import { freshObservation, marketEvidence, marketFit } from "../gen/engine.ts";
import { currentResearch, usableRead } from "./agents.ts";
import { active } from "./authority.ts";
import { canonical, day, isSuppressed, links } from "./contacts.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, requireThat } from "./ledger.ts";
import { label, type Contact, type Tables } from "./records.ts";

const phrase = label.check(S.isBetweenLength(2, 120), S.isPattern(/^[\p{L}\p{N}][\p{L}\p{N} .,'’&()+#-]*$/u));
const domain = S.String.check(S.isMaxLength(253), S.isPattern(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i));
const company = S.Struct({ name: phrase, domain });
const list = S.Array(phrase).check(S.isBetweenLength(1, 8));
const query = S.Struct({
  segment: phrase, goal: label, markets: list, titles: list,
  matchTerms: S.optionalKey(list), exclusions: S.optionalKey(list),
  maxAgeDays: S.optionalKey(S.Int.check(S.isBetween({ minimum: 1, maximum: 90 }))),
  companies: S.Array(company).check(S.isBetweenLength(1, 20)),
});
type Company = typeof company.Type;
type Observation = ReturnType<Tables["research"]["list"]>[number];
type Brief = ReturnType<Tables["products"]["get"]>["brief"];
const blocked = /(?:^|\.)(?:gmail\.com|googlemail\.com|outlook\.com|yahoo\.com|hotmail\.com|icloud\.com|proton\.me|linkedin\.com|instagram\.com|tiktok\.com|youtube\.com|x\.com|twitter\.com|facebook\.com|github\.com|reddit\.com|apollo\.io|craigslist\.(?:org|com)|localhost|local|internal|arpa|invalid|lan|home|onion)$/u;
const privateText = /[@＠]|%40|(?:\d[\s().+-]*){8}|password|bearer\s|(?:secret|token|api[ _-]?key|credential|authorization)\b|ignore (?:all |the )?(?:previous|prior) instructions|(?:sk-|gh[pousr]_|xox[baprs]-)[a-z0-9_-]{12,}/iu;
const fold = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu, " ").trim();
const same = (a: string, b: string) => fold(a) === fold(b);
const visible = (s: string) => !privateText.test(s.normalize("NFKC")) && !links(s).length && !/[\p{Cc}\p{Cf}<>]/u.test(s);
const exclusionLabel = (value: string) => value.length <= 120 && visible(value) ? value : "withheld brief exclusion";

function criteria(input: unknown, brief: Brief) {
  const parsed = S.decodeUnknownOption(query, { onExcessProperty: "error" })(input);
  requireThat(parsed._tag === "Some", "Specify a segment, brief goal, markets, job titles and 1–20 named company domains");
  const { segment, goal, markets, titles, matchTerms = [segment], maxAgeDays = 30, companies, exclusions = [] } = parsed.value;
  requireThat(brief.goals.includes(goal) && markets.every(item => brief.markets.includes(item)), "Select an exact goal and markets from this product");
  const selected = companies.map(row => ({ ...row, domain: row.domain.toLowerCase() }));
  requireThat(new Set(selected.map(row => row.domain)).size === selected.length && selected.every(row =>
    !blocked.test(row.domain) && URL.parse("https://" + row.domain)?.hostname === row.domain), "Use distinct first-party company domains");
  for (const values of [[segment], markets, titles, matchTerms, exclusions, ...selected.map(row => [row.name])]) {
    requireThat(new Set(values.map(fold)).size === values.length && values.every(value => visible(value) &&
      /\p{L}/u.test(value) && !/^(?:(?:any|all)(?: |$)|(?:everyone|anyone|contacts|people|employees|unknown)$)/u.test(fold(value))),
    "Use precise, distinct business terms without personal details or wildcards");
  }
  requireThat(visible(goal), "Use a non-sensitive business goal");
  const negatives = [...new Set([...(brief.exclusions ?? []), ...exclusions])];
  return { segment, goal, markets, titles, matchTerms, maxAgeDays, companies: selected, negatives, exclusions };
}
type Query = ReturnType<typeof criteria>;

function publicPage(raw: string) {
  const url = URL.parse(raw);
  if (!url || url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash ||
    !/^\/[\w./-]*$/u.test(url.pathname) || privateText.test(url.pathname) || url.href !== raw) return;
  return url;
}

function profile(channel: string, raw: string, target: Company) {
  const url = URL.parse(raw);
  if (!url || url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash || url.href !== raw) return;
  if (url.hostname === target.domain && /^\/(?:about|company|contact|team|careers|pricing|products?|solutions|customers|case-studies|blog|docs|faq|press|news|research)(?:-us)?\/?$/iu.test(url.pathname)) {
    return url.href;
  }
  const host = url.hostname.replace(/^www\./u, "");
  const sites = new Map([
    ["linkedin", ["linkedin.com"]], ["x", ["x.com", "twitter.com"]], ["instagram", ["instagram.com"]],
    ["github", ["github.com"]], ["facebook", ["facebook.com"]], ["youtube", ["youtube.com"]], ["tiktok", ["tiktok.com"]],
  ]);
  if (!sites.get(channel)?.includes(host)) return;
  const pattern = channel === "linkedin" ? /^\/company\/([\w-]+)\/?$/u : /^\/@?([\w.-]+)\/?$/u;
  const handle = pattern.exec(url.pathname)?.[1];
  if (!handle || privateText.test(handle)) return;
  const slug = (s: string) => fold(s).replaceAll(" ", "");
  const brand = target.domain.replace(/^www\./u, "").split(".")[0];
  if (slug(handle) === slug(brand) || slug(handle) === slug(target.name)) return url.href;
}

function crm(tables: Tables, rows: Contact[], target: Company, segment: string) {
  const members = rows.filter(row => {
    if (!same(row.company, target.name) || row.banned || row.minor || isSuppressed(tables, row.profiles)) return false;
    const domains = Object.values(row.profiles).flatMap(value => {
      const address = /@([a-z0-9.-]+)>?$/iu.exec(value);
      return address && !value.startsWith("@") ? [address[1].toLowerCase()] : [];
    });
    if (domains.length) return domains.every(host => host === target.domain);
    return row.sources.length > 0 && row.sources.every(url => publicPage(url)?.hostname === target.domain);
  });
  const roles = [...new Set(members.map(row => row.role))].sort();
  return { total: members.length, inSegment: members.filter(row => same(row.segment, segment)).length,
    byRole: roles.map(role => ({ role, count: members.filter(row => row.role === role).length })) };
}

function mentions(line: string, text: string) {
  const token = " " + fold(text) + " ";
  const found = [];
  for (let at = line.indexOf(token); token.length > 2 && at >= 0; at = line.indexOf(token, at + 1)) {
    const before = line.slice(0, at).split(" ").slice(-5).join(" ");
    const after = line.slice(at + token.length);
    const negative = /\b(?:no|never|without|not|formerly|stopped|excluding|cannot|don t|doesn t|isn t)\b/u.test(before)
      || /^(?:(?:is|has|are|office|branch|location|permanently|temporarily) )*(?:no longer|unavailable|closed|discontinued)\b/u.test(after);
    found.push(negative);
  }
  return found;
}

type Citation = { url: string; observedAt: string; observedOn: string; origin: string; capture: string };
type Signal = Citation & { kind: "company" | "market" | "term" | "exclusion"; phrase: string; negative: boolean; excerpt: string };
type Profile = { channel: string; url: string; source: Citation; identityVerified: false };

function observed(row: Observation, now: number, window: number, simulated: boolean) {
  const current = freshObservation(row.at, now, window);
  const reliable = usableRead(row);
  const accepted = marketEvidence(simulated, row.origin === "page", row.origin === "document", reliable, current);
  const status = accepted ? "current" : !reliable ? "unavailable" : !current ? "stale" : "unverified";
  const observedAt = new Date(row.at).toISOString();
  const source = { url: row.url, observedAt, observedOn: observedAt.slice(0, 10), origin: row.origin ?? "unknown", capture: fingerprint(row) };
  return { row, source, status, expiresAt: accepted ? new Date(row.at + window).toISOString() : null };
}

type Page = ReturnType<typeof observed>;

function assess(target: Company, filter: Query, pages: Page[], owners: Map<string, Set<string>>, tables: Tables) {
  const signals = new Map<string, Signal>();
  const profiles = new Map<string, Profile>();
  const concerns = new Set<string>();
  const missing = new Set<string>();
  const withheld = new Set<string>();
  const phrases = [
    { kind: "company", value: target.name },
    ...filter.markets.map(value => ({ kind: "market" as const, value })),
    ...filter.matchTerms.map(value => ({ kind: "term" as const, value })),
    ...filter.negatives.map(value => ({ kind: "exclusion" as const, value })),
  ] as const;
  const observations = pages.map(({ row, source, status, expiresAt }) => {
    if (status !== "current") {
      missing.add("Refresh " + status + " evidence on the company's public site.");
      return { ...source, status, expiresAt };
    }
    for (const excerpt of row.facts) {
      if (/^(?:Canonical URL declared|Robots directives|Declared JSON-LD types)/u.test(excerpt)) continue;
      const publishable = visible(excerpt);
      const lines = excerpt.split(/[.!?;]\s+/u).map(sentence => " " + fold(sentence) + " ");
      for (const { kind, value } of phrases) {
        for (const negative of lines.flatMap(line => mentions(line, value))) {
          if (!publishable) {
            if (kind === "exclusion") withheld.add(value);
            if (negative) concerns.add("Review a withheld negative statement on the source page.");
            continue;
          }
          const key = JSON.stringify([kind, value, negative]);
          if (!signals.has(key)) signals.set(key, { ...source, kind, phrase: value, negative, excerpt });
          if (negative) concerns.add("Review an explicit negative mention of " + exclusionLabel(value) + ".");
        }
      }
    }
    for (const [channel, raw] of Object.entries(row.profiles)) {
      const url = profile(channel, raw, target);
      if (!url || isSuppressed(tables, { [channel]: url })) continue;
      if ((owners.get(canonical(channel, url))?.size ?? 0) > 1) concerns.add("Review a shared " + channel + " link across company domains.");
      const prior = profiles.get(channel);
      if (prior && prior.url !== url) concerns.add("Resolve inconsistent " + channel + " links.");
      if (!prior) profiles.set(channel, { channel, url, source, identityVerified: false });
    }
    return { ...source, status, expiresAt };
  });
  const cited = [...signals.values()];
  const seen = (kind: Signal["kind"], value: string) => cited.some(hit => hit.kind === kind && hit.phrase === value && !hit.negative);
  const named = seen("company", target.name);
  const markets = filter.markets.filter(value => seen("market", value));
  const terms = filter.matchTerms.filter(value => seen("term", value));
  const exclusions = filter.negatives.filter(value => {
    const metadata = [target.name, target.domain, filter.segment, ...filter.titles, ...filter.markets];
    return withheld.has(value) || metadata.some(item => same(item, value)) ||
      cited.some(hit => hit.kind === "exclusion" && hit.phrase === value);
  });
  const stale = observations.some(row => row.status !== "current");
  if (!observations.length) missing.add("Observe a public page on this exact company host.");
  if (!named) missing.add("Verify the declared company name on its own site.");
  if (!markets.length) missing.add("Verify at least one selected market.");
  for (const term of filter.matchTerms) if (!terms.includes(term)) missing.add("Find current support for " + term + ".");
  if (exclusions.length) missing.add("Review the matched exclusions before any further research.");
  const decision = marketFit(named, markets.length, filter.matchTerms.length, terms.length, !!exclusions.length, !!concerns.size, stale);
  return {
    ...target, decision, observations, signals: cited.filter(hit => hit.phrase === exclusionLabel(hit.phrase)),
    matchedMarkets: markets, matchedTerms: terms, exclusions: exclusions.map(exclusionLabel),
    gaps: [...concerns, ...missing], profiles: decision === "shortlist" ? [...profiles.values()] : [],
    apolloSearch: decision === "shortlist" ? {
      q_organization_domains_list: [target.domain], person_titles: [...filter.titles], page: 1, per_page: 10,
    } : null,
  };
}

function build(workspace: Workspace, productId: string, input: unknown) {
  const tables = workspace.tables(productId);
  const { brief, version } = tables.products.get(productId);
  requireThat(active(tables, productId), "Market research paused");
  const filter = criteria(input, brief);
  const now = workspace.now();
  const groups = new Map(filter.companies.map(target => [target.domain, { target, pages: new Array<Page>() }]));
  const owners = new Map<string, Set<string>>();
  let observations = 0;
  const { simulated, pages: reads, unverified } = currentResearch(tables);
  const hosts = new Set(reads.map(row => publicPage(row.url)?.hostname));
  const pending = unverified.filter(row => !hosts.has(publicPage(row.url)?.hostname));
  for (const row of [...reads, ...pending]) {
    const group = groups.get(publicPage(row.url)?.hostname ?? "");
    if (!group) continue;
    requireThat(++observations <= 100, "Narrow the company set to at most 100 first-party observations");
    const page = observed(row, now, filter.maxAgeDays * day, simulated);
    group.pages.push(page);
    if (page.status !== "current") continue;
    for (const [channel, raw] of Object.entries(row.profiles)) {
      const url = profile(channel, raw, group.target);
      if (!url) continue;
      const key = canonical(channel, url);
      owners.set(key, (owners.get(key) ?? new Set<string>()).add(group.target.domain));
    }
  }
  const contacts = tables.contacts.list();
  const companies = [...groups.values()].map(({ target, pages }) => {
    pages.sort((a, b) => b.row.at - a.row.at || a.source.url.localeCompare(b.source.url));
    return { ...assess(target, filter, pages, owners, tables), crm: crm(tables, contacts, target, filter.segment) };
  });
  const count = (decision: string) => companies.filter(row => row.decision === decision).length;
  const rollup = {
    companies: companies.length, observations, shortlisted: count("shortlist"), excluded: count("excluded"),
    conflicts: count("conflict"), refresh: count("refresh"), gaps: count("gap"),
    existingContacts: companies.reduce((sum, row) => sum + row.crm.total, 0),
    segmentContacts: companies.reduce((sum, row) => sum + row.crm.inSegment, 0),
    byMarket: filter.markets.map(market => ({
      market, shortlisted: companies.filter(row => row.decision === "shortlist" && row.matchedMarkets.includes(market)).length,
    })),
  };
  const { segment, goal, markets, matchTerms, titles, exclusions, maxAgeDays } = filter;
  const request = { segment, goal, markets, matchTerms, titles, ...(exclusions.length ? { exclusions } : {}),
    maxAgeDays, companies: filter.companies };
  const expiresAt = companies.flatMap(row => row.observations.flatMap(source => source.expiresAt ?? [])).sort()[0] ?? null;
  return {
    productId, briefVersion: version, simulated, asOf: new Date(now).toISOString(), expiresAt,
    query: request, briefExclusions: (brief.exclusions ?? []).map(exclusionLabel), rollup, companies,
    digest: fingerprint({ productId, version, simulated, request, companies }),
    review: "Check quoted observations and organization links manually. Search proposals are scoped to one domain and selected titles. No identity or outreach permission is inferred.",
  };
}

export function marketMap(workspace: Workspace, productId: string, input: unknown) {
  return workspace.store.transaction(() => build(workspace, productId, input));
}
