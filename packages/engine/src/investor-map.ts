// spec/engine/index.md, "Story: Qualify a job, recruiting mandate or compute deal"
// spec/engine/index.md, "Story: Qualify companies and manage introductions"
// spec/engine/index.md, "Story: Research markets and search visibility"
import { Schema as S } from "effect";
import { agendaContact, eligiblePermission, fitPoints, freshObservation, marketEvidence, marketFit, motionStage } from "../gen/engine.ts";
import { currentResearch, usableRead } from "./agents.ts";
import { active } from "./authority.ts";
import { day, excluded, isSuppressed, links } from "./contacts.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, requireThat } from "./ledger.ts";
import { listOpportunities } from "./opportunities.ts";
import { amount, id, label, type Tables } from "./records.ts";
import { revisionHash } from "./revisions.ts";
import { planLaunch } from "./strategy.ts";
import { inspectOpportunity } from "./vertical.ts";

const opt = S.optionalKey;
const usd = S.Int.check(S.isBetween({ minimum: 1, maximum: 100_000_000_000 }));
const term = label.check(S.isBetweenLength(2, 80), S.isPattern(/^[\p{L}\p{N}][\p{L}\p{N} .&'’()+#-]*$/u));
const terms = S.Array(term).check(S.isBetweenLength(1, 8));
const mandate = S.Struct({
  reviewed: S.Boolean, conflict: S.Boolean, sectors: opt(terms), geographies: opt(terms), stages: opt(terms),
  minCheckUsd: opt(usd), maxCheckUsd: opt(usd),
});
const fund = S.Struct({
  name: term, domain: S.String.check(S.isMaxLength(253), S.isPattern(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/iu)),
  urls: S.Array(label).check(S.isBetweenLength(1, 4)), mandate: opt(mandate), contactId: opt(id),
});
const request = S.Struct({
  briefRevision: amount, goal: label, maxAgeDays: opt(S.Int.check(S.isBetween({ minimum: 1, maximum: 90 }))),
  round: S.Struct({ targetUsd: usd, checkUsd: usd, stage: term, sectors: terms, geographies: terms }),
  funds: S.Array(fund).check(S.isBetweenLength(1, 20)),
});
type Fund = typeof fund.Type;
type Read = ReturnType<Tables["research"]["get"]>;
type Field = "identity" | "sectors" | "geographies" | "stages" | "check";
type Citation = { source: string; observedOn: string; fact: string };
type Citations = Partial<Record<Field, Citation>>;

const fold = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
const distinct = (values: readonly string[]) => new Set(values.map(fold)).size === values.length;
const sensitive = /@|%40|(?:\d[\s().+-]*){8}|password|bearer\s|secret|token|api[ _-]?key|credential|authorization|session|ignore (?:all |the )?(?:previous|prior) instructions|(?:sk-|gh[pousr]_|xox[baprs]-)[a-z0-9_-]{12,}/iu;
const blockedHost = /(?:^|\.)(?:gmail\.com|googlemail\.com|hotmail\.com|outlook\.com|yahoo\.com|icloud\.com|proton\.me|linkedin\.com|lnkd\.in|instagram\.com|facebook\.com|tiktok\.com|youtube\.com|x\.com|twitter\.com|github\.com|reddit\.com|crunchbase\.com|apollo\.io|craigslist\.(?:org|com)|localhost|local|localdomain|internal|lan|home|arpa|onion|invalid)$/u;

function publicHost(raw: string) {
  const url = URL.parse(raw);
  if (url?.protocol !== "https:" || url.origin + url.pathname !== raw || url.port ||
    !/^\/[\w./-]*$/u.test(url.pathname) || /(?:^|[./_-])(?:accounts?|admin|auth|authorize|oauth2?|log[-_]?(?:in|out)|private|register|reset|sign[-_]?(?:in|out|up)|sso|unsubscribe|verify)(?:[./_-]|$)/iu.test(raw) ||
    blockedHost.test(url.hostname) || sensitive.test(raw)) return;
  return url.hostname;
}

function selection(input: unknown, product: ReturnType<Tables["products"]["get"]>) {
  const parsed = S.decodeUnknownOption(request, { onExcessProperty: "error" })(input);
  requireThat(parsed._tag === "Some", "Specify the reviewed revision, goal, USD round and 1–20 funds with 1–4 first-party URLs each");
  const { brief, version, revision } = product;
  const { briefRevision, goal, round, funds, maxAgeDays = 30 } = parsed.value;
  requireThat(brief.motion === "fundraise" && briefRevision === (revision ?? 0) && version === revisionHash(planLaunch(brief), revision),
    "Review the current fundraise brief and plan");
  requireThat(brief.goals.includes(goal) && [round.sectors, round.geographies].some(items => items.every(item => brief.markets.includes(item))),
    "Select a brief goal and brief markets for the sectors or geographies");
  requireThat(round.checkUsd <= round.targetUsd, "The intended check cannot exceed the target");
  const selected = funds.map(item => ({ ...item, domain: item.domain.toLowerCase() }));
  requireThat(distinct(selected.map(item => item.name)) && distinct(selected.map(item => item.domain.replace(/^www\./u, ""))),
    "Use distinct funds and hosts");
  const groups: (readonly string[])[] = [round.sectors, round.geographies, [round.stage]];
  for (const { name, domain, urls, mandate: m } of selected) {
    requireThat(new Set(urls).size === urls.length && urls.every(url => publicHost(url) === domain), "Use distinct public HTTPS URLs on the exact fund host");
    requireThat(!m?.minCheckUsd || !m.maxCheckUsd || m.minCheckUsd <= m.maxCheckUsd, "Use an ordered USD check range");
    groups.push([name], m?.sectors ?? [], m?.geographies ?? [], m?.stages ?? []);
  }
  requireThat(groups.every(group => distinct(group) && group.every(item => /\p{L}/u.test(item) && !sensitive.test(fold(item)) &&
    !links(item).length && !/^(?:any|all|unknown|everyone|none|not|no|never|excluding)\b/u.test(fold(item)))),
  "Use distinct, precise business terms without private details");
  return { round, funds: selected, maxAgeDays, goal };
}

function statement(fact: string, m: typeof mandate.Type): { key: Field; agrees: boolean } | undefined {
  const line = fold(fact).replace(/\.$/u, "");
  function list(key: "sectors" | "geographies" | "stages", text: string) {
    const expected = m[key];
    const values = text.split(/,\s*/u);
    if (expected) return { key, agrees: values.length === expected.length && expected.every(item => values.includes(fold(item))) };
  }
  const places = /^(?:investment geograph(?:y|ies): |we invest in companies based in (?:the )?)(.+)$/u.exec(line);
  if (places) return list("geographies", places[1]);
  const sectors = /^investment sectors?: (.+)$/u.exec(line) ?? /^we invest in (.+) companies$/u.exec(line);
  if (sectors) return list("sectors", sectors[1]);
  const stages = /^investment stages?: (.+)$/u.exec(line) ?? /^we invest at the (.+) stage$/u.exec(line);
  if (stages) return list("stages", stages[1]);
  const range = /^(?:initial check(?: size| range)?s?: |we write initial checks of )usd ([\d,]+)(?:(?: *[-–] *| to )(?:usd )?([\d,]+))?$/iu.exec(fact.replace(/\.$/u, ""));
  if (!range || !m.minCheckUsd || !m.maxCheckUsd) return;
  const dollars = (s: string) => /^[1-9](?:\d*|\d{0,2}(?:,\d{3})+)$/u.test(s) ? Number(s.replaceAll(",", "")) : NaN;
  return { key: "check", agrees: dollars(range[1]) === m.minCheckUsd && dollars(range[2] || range[1]) === m.maxCheckUsd };
}

function introduction(tables: Tables, productId: string, target: Fund, now: number, busy: Set<string>) {
  const { contactId, domain, name } = target;
  if (!contactId) return "missing";
  const row = tables.contacts.find(contactId);
  if (!row || row.role !== "investor" || fold(row.company) !== fold(name) ||
    !row.sources.some(url => publicHost(url) === domain) ||
    Object.values(row.profiles).some(value => /.+@/u.test(value) && value.split("@").at(-1)?.toLowerCase() !== domain)) return "unmatched";
  const restricted = row.minor || row.banned || isSuppressed(tables, row.profiles) || excluded(tables, productId, row) ||
    [...row.sources, ...Object.values(row.profiles)].some(value => /(^|[./])craigslist\.(org|com)(?:[/:]|$)/iu.test(value));
  const documented = row.basis === "intro" && !!row.introduction;
  const routes = Object.keys(row.profiles).filter(channel => channel !== "apollo");
  const route = row.scope?.channel ?? (row.profiles.email ? "email" : routes.length === 1 ? routes[0] : undefined);
  const authorized = documented && !!row.permission && !!route && route !== "sms" && route !== "whatsapp" &&
    (row.scope?.expiresAt === undefined || row.scope.expiresAt > now) &&
    eligiblePermission(tables.mode.get("clock").simulated, tables.permissions.find(contactId)?.contactId === contactId, restricted);
  const status = agendaContact(restricted, authorized, busy.has(contactId), false);
  if (status === "permission" && !documented) return "missing";
  return status === "none" ? "documented" : status;
}

function observation(url: string, row: Read | undefined, now: number, window: number, simulated: boolean) {
  if (!row) return { url, status: "missing", origin: null, observedAt: null, expiresAt: null };
  const fresh = freshObservation(row.at, now, window);
  const usable = usableRead(row);
  const current = marketEvidence(simulated, row.origin === "page", row.origin === "document", usable, fresh);
  return { url, origin: row.origin ?? "unknown", observedAt: new Date(row.at).toISOString(),
    status: current ? "current" : !usable ? "unavailable" : !fresh ? "stale" : "unverified",
    expiresAt: current ? new Date(row.at + window).toISOString() : null };
}

function findings(citations: Citations) {
  const { sectors: thesisFit, stages: stageFit, check: checkFit } = citations;
  requireThat(thesisFit && stageFit && checkFit, "Incomplete fundraise findings");
  const details = {
    motion: "fundraise", thesisFit: { ...thesisFit, confirmed: false },
    stageFit: { ...stageFit, confirmed: false }, checkFit: { ...checkFit, confirmed: false },
  };
  const { checklist } = inspectOpportunity(details);
  return { details, missing: checklist.filter(item => !item.source).map(item => item.key),
    review: checklist.filter(item => !item.met).map(item => item.requirement) };
}

function build(w: Workspace, productId: string, input: unknown) {
  const tables = w.tables(productId);
  requireThat(active(tables, productId), "Investor research paused");
  const product = tables.products.get(productId);
  const { round, funds, maxAgeDays, goal } = selection(input, product);
  const now = w.now();
  const { pages, unverified, simulated } = currentResearch(tables);
  const reads = new Map([...unverified, ...pages].map(row => [row.url, row]));
  const extra = new Map(funds.map(item => [item.domain, new Array<Read>()]));
  const declared = new Set(funds.flatMap(item => item.urls));
  let count = declared.size;
  for (const row of pages) {
    const host = extra.get(publicHost(row.url) ?? "");
    if (!host || declared.has(row.url) || observation(row.url, row, now, maxAgeDays * day, simulated).status !== "current") continue;
    requireThat(++count <= 100, "Narrow the selection to at most 100 current first-party pages");
    host.push(row);
  }
  const linkedFunds = funds.some(item => item.contactId);
  const busy = new Set((linkedFunds ? tables.actions.list() : []).flatMap(row => !row.erased && row.packet.contactId &&
    !["Cancelled", "Confirmed"].includes(row.state.phase) ? [row.packet.contactId] : []));
  const opportunities = linkedFunds ? listOpportunities(tables, productId, now) : [];
  const words = (text: string) => fold(text).replace(/[^\p{L}\p{N}+#]+/gu, " ").trim();
  const negatives = (product.brief.exclusions ?? []).map(words).filter(Boolean);
  const contains = (text: string, choices: string[]) => {
    const line = " " + words(text) + " ";
    return choices.some(item => line.includes(" " + item + " "));
  };

  function assess(target: Fund) {
    const { name, domain, urls, mandate: m, contactId } = target;
    const observations = urls.map(url => observation(url, reads.get(url), now, maxAgeDays * day, simulated));
    const citations: Citations = {};
    const gaps = new Set<string>();
    const selected = [round.stage, ...round.sectors, ...round.geographies, ...(m?.sectors ?? []), ...(m?.stages ?? []), ...(m?.geographies ?? [])];
    const subjects = selected.map(words);
    let blocked = excluded(tables, productId, { company: name, name, domain, profiles: {} }) ||
      [name, ...selected].some(value => contains(value, negatives));
    let conflict = !!m?.conflict;
    if (conflict) gaps.add("Resolve the declared fund conflict.");
    if (!m?.reviewed) gaps.add("Review the fund mandate and possible conflicts.");
    const current = observations.flatMap(page => {
      const row = reads.get(page.url);
      if (row && page.status === "current") return [row];
      gaps.add("Refresh " + page.status + " first-party evidence.");
      return [];
    });
    for (const row of [...current, ...(extra.get(domain) ?? [])]) {
      const selectedPage = urls.includes(row.url);
      const location = selectedPage ? row.url : "another page on the same host";
      const visible = (fact: string) => fact !== row.title && fact !== row.summary && fact.length < 400;
      const identity = selectedPage && row.facts.find(fact => visible(fact) && fold(fact) === fold(name));
      if (selectedPage && !identity) gaps.add("Verify the exact fund name on " + location + ".");
      const cite = (fact: string) => ({ source: row.url, observedOn: new Date(row.at).toISOString().slice(0, 10), fact });
      if (identity) citations.identity ??= cite(identity);
      for (const fact of row.facts) {
        if (/^(?:Canonical URL declared|Robots directives|Declared JSON-LD types)/u.test(fact)) continue;
        if (contains(fact, negatives)) blocked = true;
        if (/\b(?:no|never|not|exclud\w*|except|stopped|paused|closed|cannot|only|exclusively|don['’]t|doesn['’]t|won['’]t)\b/iu.test(fact) &&
          (/\b(?:invest\w*|checks?|funding|back\w*|funds?|sectors?|stages?)\b/iu.test(fact) || contains(fact, subjects))) {
          conflict = true;
          gaps.add("Review a restriction on " + location + ".");
        }
        if (!m?.reviewed) continue;
        const hit = statement(fact, m);
        if (!hit) continue;
        if (!hit.agrees) {
          conflict = true;
          gaps.add("Resolve contradictory evidence for " + hit.key + " on " + location + ".");
        } else if (identity && visible(fact)) citations[hit.key] ??= cite(fact);
      }
    }
    const match = (key: "sectors" | "geographies" | "stages", wanted: readonly string[]) =>
      wanted.filter(value => citations[key] && m?.[key]?.some(item => fold(item) === fold(value)));
    const sectors = match("sectors", round.sectors);
    const geographies = match("geographies", round.geographies);
    const stage = !!match("stages", [round.stage]).length;
    const check = !!citations.check && !!m?.minCheckUsd && !!m.maxCheckUsd && m.minCheckUsd <= round.checkUsd && round.checkUsd <= m.maxCheckUsd;
    const intro = introduction(tables, productId, target, now, busy);
    const linked = intro === "documented" ? opportunities.filter(row => row.motion === "fundraise" && row.contactId === contactId) : [];
    const open = linked.filter(row => motionStage(row.motion, row.stage, "lost", false, 0));
    const pipeline = { open: open.length, gaps: open.filter(row => !row.ready).length, closed: linked.length - open.length };
    if (blocked) gaps.add("Held by a brief exclusion.");
    if (!sectors.length) gaps.add(citations.sectors ? "Sector outside mandate." : "Verify investment sectors.");
    if (!geographies.length) gaps.add(citations.geographies ? "Geography outside mandate." : "Verify investment geographies.");
    if (!stage) gaps.add(citations.stages ? "Stage outside mandate." : "Verify investment stages.");
    if (!check) gaps.add(citations.check ? "Intended check outside mandate." : "Verify the initial USD check range.");
    const stale = observations.some(page => page.status !== "current" && page.status !== "missing");
    const status = marketFit(!!citations.identity, geographies.length, 3, [!!sectors.length, stage, check].filter(Boolean).length,
      blocked, conflict, stale);
    if (contactId && intro !== "documented") gaps.add("Review the investor introduction locally (" + intro + ").");
    if (linked.length && !open.length) gaps.add("The prior opportunity is closed.");
    if (pipeline.gaps) gaps.add("Review existing qualification gaps in the agenda.");
    const decision = status !== "shortlist" ? status : gaps.size ? "held" : "candidate";
    if (!contactId) gaps.add("A documented investor introduction is missing.");
    const sources = new Set([citations.sectors, citations.geographies, citations.stages, citations.check]
      .flatMap(item => item ? [item.source] : [])).size;
    const score = blocked || conflict || stale || !sources || decision === "held" ? 0 :
      fitPoints(!!sectors.length, !!geographies.length, stage, check, intro === "documented", sources);
    return { name, domain, decision, score, fit: { sectors, geographies, stage, check, sources }, observations, citations,
      introduction: intro, pipeline, gaps: [...gaps], qualification: decision === "candidate" ? findings(citations) : null };
  }

  const rows = funds.map(assess);
  const candidates = rows.filter(row => row.decision === "candidate").length;
  return { productId, briefVersion: product.version, briefRevision: product.revision ?? 0, simulated, asOf: new Date(now).toISOString(), maxAgeDays,
    round: { ...round, checkPercentOfTarget: Math.round(round.checkUsd * 10_000 / round.targetUsd) / 100 },
    funds: rows, rollup: { funds: rows.length, candidates, held: rows.length - candidates },
    digest: fingerprint({ productId, version: product.version, simulated, goal, round, funds, maxAgeDays, rows }),
    review: "Research candidates only. Verify each finding, contact and exact introduction privately before qualification. No permission or commitment is inferred." };
}

export function investorMap(w: Workspace, productId: string, input: unknown) {
  const read = () => build(w, productId, input);
  return w.store.db.isTransaction ? read() : w.store.transaction(read);
}
