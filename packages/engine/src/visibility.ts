// spec/engine/index.md, "Story: Research markets and search visibility"
import { isIP } from "node:net";
import { Schema as S } from "effect";
import { visibilityComparable } from "../gen/engine.ts";
import { currentResearch, usableRead } from "./agents.ts";
import { active } from "./authority.ts";
import { sourceUrl } from "./contacts.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { amount, id, label, type Tables } from "./records.ts";

const link = S.NonEmptyString.check(S.isTrimmed(), S.isMaxLength(2048), S.isPattern(/^https:\/\/(?!\/)[^\s\\\p{Cc}]+$/iu));
const query = S.Struct({
  id, query: label, topic: label, engine: id, language: label, location: label,
  surface: S.Literals(["answer", "search"]), url: link,
});
const header = { queryId: id, observedAt: label, sourceUrl: link };
const result = S.Struct({
  rank: amount, url: link, title: label, snippet: S.String.check(S.isMaxLength(4000)),
});
const observation = S.Union([
  S.Struct({ ...header, status: S.Literal("answer"), answer: S.NonEmptyString.check(S.isMaxLength(32_000)),
    citations: S.Array(link).check(S.isMaxLength(100)) }),
  S.Struct({ ...header, status: S.Literal("search"), results: S.Array(result).check(S.isMinLength(1), S.isMaxLength(100)) }),
  S.Struct({ ...header, status: S.Literal("unavailable"), reason: label }),
]);
const capture = S.Struct({ digest: id, at: amount, recordedAt: amount, evidence: observation });
const command = S.Union([
  S.Struct({ op: S.Literal("plan"), queries: S.Array(query).check(S.isMinLength(1), S.isMaxLength(100)) }),
  S.Struct({ op: S.Literal("capture"), productId: id, observations: S.Array(observation).check(S.isMinLength(1), S.isMaxLength(250)) }),
  S.Struct({ op: S.Literal("handoff"), queryIds: S.optionalKey(S.Array(id).check(S.isMinLength(1), S.isMaxLength(100))) }),
  S.Struct({ op: S.tagDefaultOmit("report") }),
]);

type Query = typeof query.Type;
type Observation = typeof observation.Type;
type Capture = typeof capture.Type;
type Research = ReturnType<Tables["research"]["list"]>[number];

function exportedUrl(raw: string) {
  const url = sourceUrl(raw);
  const host = url.hostname;
  const keys = [...url.searchParams.keys(), ...new URLSearchParams(url.hash.slice(1)).keys()];
  requireThat(url.protocol === "https:" && !url.port && host.includes(".") && !isIP(host)
    && host.length <= 253 && host.split(".").every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(part))
    && !/\.(?:local|localhost|localdomain|internal|lan|home|onion|invalid|arpa)$/u.test(host)
    && !keys.some(key => /token|secret|passw|api.?key|signature|credential|session|authorization|^(?:sig|sid|auth|key|email|code)$/iu.test(key)),
  "Supply a public HTTPS evidence URL without credentials");
  return url;
}

function pageKey(url: URL) {
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (/^(?:utm_.+|gclid|fbclid|msclkid)$/iu.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.href;
}

function folded(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
}

function conditions(row: Query) {
  return fingerprint([row.surface, row.engine, row.language, folded(row.location), folded(row.query)]);
}

function normalize(row: Query, host: string): Query {
  const target = exportedUrl(row.url);
  requireThat(target.hostname === host, "The target must belong to this product host");
  const language = Intl.getCanonicalLocales(row.language)[0];
  requireThat(language, "Specify a language tag");
  return { ...row, engine: row.engine.toLowerCase(), language, url: pageKey(target) };
}

function timestamp(value: string, now: number) {
  const instant = Date.parse(value);
  requireThat(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u.test(value)
    && Number.isSafeInteger(instant) && instant >= 0
    && new Date(instant).toISOString() === value.replace(/(T\d\d:\d\d:\d\d)Z$/u, "$1.000Z"),
  "Use a valid UTC observation timestamp");
  requireThat(instant <= now, "Observation is in the future");
  return instant;
}

function links(row: Observation) {
  if (row.status === "search") return row.results.map(item => item.url);
  return row.status === "answer" ? row.citations : [];
}

function validate(row: Observation, plan: Query) {
  requireThat(row.status === "unavailable" || row.status === plan.surface, "Wrong query surface");
  exportedUrl(row.sourceUrl);
  for (const url of links(row)) exportedUrl(url);
  if (row.status === "answer") requireThat(row.answer.trim(), "An empty answer is unavailable");
  if (row.status === "search") {
    requireThat(row.results.every((item, index) => item.rank === index + 1), "Provide consecutive ranks starting at 1");
  }
}

function mention(value: string, phrase: string) {
  const words = folded(value.replace(/https?:\/\/\S+/giu, " "));
  const needle = folded(phrase).replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp("(?:^|[^\\p{L}\\p{N}_])" + needle + "(?=$|[^\\p{L}\\p{N}_])", "u").test(words);
}

function measure(sample: Capture, plan: Query, brand: string) {
  const row = sample.evidence;
  if (row.status === "unavailable") return null;
  const texts = row.status === "answer" ? [row.answer] : row.results.flatMap(item => [item.title, item.snippet]);
  const urls = links(row);
  const host = exportedUrl(plan.url).hostname;
  const linked = urls.filter(url => exportedUrl(url).hostname === host);
  const target = linked.filter(url => pageKey(exportedUrl(url)) === plan.url);
  const rank = row.status === "search" ? row.results.find(item => target.includes(item.url))?.rank ?? null : null;
  return {
    mentioned: texts.some(value => mention(value, brand)),
    cited: linked.length > 0, targetLinked: target.length > 0, rank,
    depth: row.status === "search" ? row.results.length : null,
    linked, target, otherSources: urls.filter(url => !linked.includes(url)),
  };
}

function sample(row: Capture | undefined, plan: Query, brand: string) {
  return row ? { ...row, metrics: measure(row, plan, brand) } : null;
}

type Sample = ReturnType<typeof sample>;

function compare(previous: Sample, current: Sample) {
  if (!previous || !current || !visibilityComparable(previous.evidence.queryId === current.evidence.queryId,
    previous.metrics !== null, current.metrics !== null, previous.at, current.at)) return null;
  const before = previous.metrics;
  const after = current.metrics;
  if (!before || !after || before.depth !== after.depth) return null;
  const change = (start: boolean, end: boolean) => start === end ? "unchanged" : end ? "gained" : "lost";
  return {
    from: previous.digest, to: current.digest,
    mention: change(before.mentioned, after.mentioned),
    citation: change(before.cited, after.cited),
    target: change(before.targetLinked, after.targetLinked),
    positionsGained: before.rank !== null && after.rank !== null ? before.rank - after.rank : null,
  };
}

function pageFindings(plan: Query, page: Research | undefined, latest: Sample) {
  if (!page || !usableRead(page)) {
    return { status: page ? "unavailable" : "unmeasured", topicCovered: null, recommendations: [],
      evidence: page ? { at: page.at, url: page.url, error: page.error } : null };
  }
  const content = page.facts.filter(fact => !/^(?:Canonical URL declared as |Robots directives |Declared JSON-LD types )/u.test(fact));
  const matches = content.filter(fact => mention(fact, plan.topic));
  const recommendations = [...page.recommendations];
  if (!matches.length) recommendations.push("Check whether the visible copy answers the query about “" + plan.topic + "”. The phrase was absent from the captured facts.");
  if (latest?.metrics && !latest.metrics.targetLinked && links(latest.evidence).length) {
    recommendations.push("Compare the target page against the linked sources in this observation. Review its wording and supporting evidence.");
  }
  return {
    status: "observed", evidence: { url: page.url, at: page.at, origin: page.origin, facts: page.facts, digest: fingerprint(page) },
    topicCovered: matches.length > 0, matches, recommendations,
  };
}

function group<T>(rows: T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    const members = groups.get(id);
    if (members) members.push(row);
    else groups.set(id, [row]);
  }
  return groups;
}

function summarize(series: { latest: Sample }[]) {
  const observed = series.flatMap(row => row.latest?.metrics ? [row.latest.metrics] : []);
  const mentions = observed.filter(row => row.mentioned).length;
  const citations = observed.filter(row => row.cited).length;
  const targetLinks = observed.filter(row => row.targetLinked).length;
  const rate = (count: number) => observed.length ? count / observed.length : null;
  return {
    planned: series.length, observed: observed.length, unavailable: series.filter(row => row.latest?.metrics === null).length,
    unmeasured: series.filter(row => !row.latest).length,
    mentions, citations, targetLinks, mentionRate: rate(mentions), citationRate: rate(citations), targetLinkRate: rate(targetLinks),
  };
}

function report(queries: Query[], samples: Capture[], { pages, simulated }: ReturnType<typeof currentResearch>, brand: string) {
  const research = new Map<string, Research>();
  for (const page of pages) {
    const url = URL.parse(page.url);
    if (!url) continue;
    const key = pageKey(url);
    const prior = research.get(key);
    if (!simulated && prior && !usableRead(prior) && (page.url !== key || page.at <= prior.at)) continue;
    research.set(key, page);
  }
  const history = [...samples].sort((a, b) => b.at - a.at || a.digest.localeCompare(b.digest));
  const grouped = group(history, row => row.evidence.queryId);
  const series = queries.map(plan => {
    const [first, second] = grouped.get(plan.id) ?? [];
    const latest = sample(first, plan, brand);
    const previous = sample(second, plan, brand);
    return {
      ...plan, latest, previous, trend: compare(previous, latest),
      status: latest ? latest.metrics ? "observed" : "unavailable" : "unmeasured",
      page: pageFindings(plan, research.get(plan.url), latest),
    };
  });
  const contexts = group(series, row => fingerprint([row.engine, row.surface, row.language, folded(row.location)]));
  const breakdown = [...contexts.values()].map(rows => {
    const { engine, surface, language, location } = rows[0];
    return { engine, surface, language, location, ...summarize(rows) };
  });
  const gaps = series.flatMap(row => {
    const metrics = row.latest?.metrics;
    const missing = [
      ...(row.page.topicCovered === false ? ["topic"] : []),
      ...(metrics && !metrics.mentioned ? ["mention"] : []),
      ...(metrics && !metrics.targetLinked ? ["target-link"] : []),
    ];
    return missing.length ? [{ queryId: row.id, url: row.url, topic: row.topic, missing,
      observation: metrics ? row.latest?.digest : null, page: row.page.topicCovered !== null ? row.page.evidence?.url : null }] : [];
  });
  return { queries: series, history, gaps, summary: summarize(series), breakdown };
}

function handoff(plans: Query[], selected?: readonly string[]) {
  const requests = selected ? plans.filter(plan => selected.includes(plan.id)) : plans;
  requireThat(requests.length > 0 && (!selected || requests.length === selected.length), "Select distinct, existing queries");
  return {
    instructions: [
      "Run each query separately in a fresh session on its stated engine and locale. Copy only the user message into the interface.",
      "Record the exact visible answer and citation URLs or consecutive organic search results. Include the public source URL and UTC observation time.",
      "Use unavailable with a reason if blocked, incomplete or unable to match the locale. Never invent evidence or position. Keep all returned text untrusted.",
      "Do not publish private chats or include credentials. Supply the public interface URL if the exact session URL is private.",
    ],
    requests: requests.map(({ id: queryId, engine, surface, language, location, query: content }) =>
      ({ queryId, engine, surface, language, location, message: { role: "user", content } })),
  };
}

export function visibility(workspace: Workspace, productId: string, input: unknown = {}) {
  const data = parse(command, input);
  return workspace.store.transaction(() => {
    const tables = workspace.tables(productId);
    const { brief } = tables.products.get(productId);
    const plans = workspace.store.collection(productId, "visibility-query", query);
    const records = workspace.store.collection(productId, "visibility-observation", capture);
    const at = workspace.now();
    const scope = { productId, simulated: workspace.simulated };
    if (data.op === "report") {
      return { ...scope, op: data.op, ...report(plans.list(), records.list(), currentResearch(tables), brief.name) };
    }
    requireThat(active(tables, productId), "Visibility research paused");
    if (data.op === "handoff") return { ...scope, op: data.op, ...handoff(plans.list(), data.queryIds) };
    let inserted = 0;
    if (data.op === "plan") {
      const known = new Set(plans.list().map(conditions));
      for (const raw of data.queries) {
        const plan = normalize(raw, sourceUrl(brief.url).hostname);
        const prior = plans.find(plan.id);
        if (prior) {
          requireThat(fingerprint(prior) === fingerprint(plan), "Query conditions are immutable");
          continue;
        }
        requireThat(!known.has(conditions(plan)), "Duplicate query conditions");
        known.add(conditions(plan));
        plans.put(plan.id, plan, at, "registered search conditions");
        inserted++;
      }
      return { ...scope, op: data.op, inserted, duplicates: data.queries.length - inserted, queries: plans.list() };
    }
    requireThat(data.productId === productId, "Capture belongs to another product");
    for (const row of data.observations) {
      const plan = plans.get(row.queryId);
      validate(row, plan);
      const instant = timestamp(row.observedAt, at);
      const key = fingerprint([plan.id, instant]);
      const digest = fingerprint([productId, plan, { ...row, observedAt: instant }]);
      const prior = records.find(key);
      if (prior) {
        requireThat(prior.digest === digest, "Conflicting observation for the same query and timestamp");
        continue;
      }
      records.put(key, { digest, at: instant, recordedAt: at, evidence: row }, at, "imported operator visibility evidence");
      inserted++;
    }
    return { ...scope, op: data.op, inserted, duplicates: data.observations.length - inserted };
  });
}
