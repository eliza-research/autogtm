// spec/engine/index.md, "Story: Discover open roles on a public job board"
import { Schema as S } from "effect";
import { freshObservation, mayInspect, watchChange, watchMatch } from "../gen/engine.ts";
import { active } from "./authority.ts";
import { startBoardsEmulator } from "./boards-emulator.ts";
import { discoverJobs, type BoardSnapshot } from "./boards.ts";
import { day } from "./contacts.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { amount, id, label, text } from "./records.ts";
import { experimentFor } from "./targets.ts";
import { inspectOpportunity, opportunityDetails } from "./vertical.ts";

const opt = S.optionalKey;
const integer = (max: number) => S.Int.check(S.isBetween({ minimum: 1, maximum: max }));
const term = label.check(S.isBetweenLength(2, 96), S.isPattern(/^[\p{L}\p{N}][\p{L}\p{N} .,'’&()+#/-]*$/u));
const words = S.Array(term).check(S.isBetweenLength(1, 12));
const source = S.Struct({
  employer: term, provider: S.Literals(["greenhouse", "lever", "ashby"]),
  board: S.String.check(S.isPattern(/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/)), region: opt(S.Literals(["global", "eu"])),
});
const selection = S.Struct({
  boards: S.Array(source).check(S.isBetweenLength(1, 5)), roles: words, skills: opt(words), locations: opt(words), exclude: opt(words),
  workplaces: opt(S.Array(S.Literals(["remote", "hybrid", "onsite"])).check(S.isBetweenLength(1, 3))),
  employment: opt(S.Array(S.Literals(["full-time", "part-time", "contract", "internship", "temporary", "freelance", "apprenticeship"]))
    .check(S.isBetweenLength(1, 7))),
});
const scan = { op: S.Literal("scan"), id, intent: opt(S.Literal("public-read")), limit: opt(integer(1000)) };
const command = S.Union([
  S.Struct({ ...scan, ...selection.fields }), S.Struct(scan), S.Struct({ op: S.Literal("report"), id }),
  S.Struct({ op: S.Literal("select"), id, key: id, digest: id, campaign: opt(id) }),
]);
const nullable = S.NullOr(text);
const posting = S.Struct({
  id: text, title: text, url: text, applyUrl: text, location: nullable, department: nullable, postedAt: nullable, updatedAt: nullable,
  workplace: nullable, employment: nullable, country: nullable, fact: text,
});
const entry = S.Struct({ key: id, job: posting, matched: S.Boolean, firstSeenAt: label, change: S.Literals(["new", "changed", "seen"]) });
const issue = S.Struct({ page: opt(amount), row: opt(amount), field: label, status: opt(amount) });
const reading = S.Struct({
  complete: S.Boolean, observedAt: label, receivedAt: amount, digest: id, count: amount,
  pages: S.Array(S.Struct({ offset: amount, count: amount, sha256: id, url: text })),
  errors: S.Array(issue),
});
const boardState = S.Struct({ last: reading, baseline: opt(S.Struct({ reading, entries: S.Array(entry) })) });
const record = S.Struct({ id, revision: amount, selection, brief: id, sources: S.Array(boardState) });
const difference = S.Struct({ field: label, before: nullable, after: nullable });
const event = S.Struct({
  revision: amount, key: id, change: S.Literals(["new", "changed", "removed", "closed"]), source,
  title: text, url: text, observedAt: label, capture: id, priorMatch: S.Boolean, matched: S.Boolean, changes: S.Array(difference),
});
type Plan = typeof selection.Type;
type Watch = typeof record.Type;
type Source = typeof source.Type;
type Job = typeof posting.Type;
type State = typeof boardState.Type;
type Event = typeof event.Type;

const folded = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu, " ").trim();
const contains = (s: string, term: string) => (" " + folded(s) + " ").includes(" " + folded(term) + " ");
const privateText = /@|%40|(?:\d[\s().+-]*){9}|(?:password|token|authorization|api[ _-]?key|secret)\s*[:=]|[\p{Cc}\p{Cf}]/iu;
const sensitive = /\b(?:gender|sex|sexual orientation|male|female|women|men|age|ethnicity|ethnic|race|religion|pregnancy|disability|disabled|veteran|nationality|citizenship|marital status|date of birth)\b/iu;
const restricted = (value: string) => privateText.test(value) || sensitive.test(folded(value));

function plan(input: Plan) {
  const value = S.decodeUnknownSync(selection)(input);
  const keys = new Set<string>();
  for (const board of value.boards) {
    const key = fingerprint([board.provider, board.board.toLowerCase(), board.region ?? "global"]);
    requireThat(!keys.has(key) && (!board.region || board.region === "global" || board.provider === "lever"),
      "Select each provider, board and region once. Only Lever supports EU.");
    keys.add(key);
  }
  for (const fields of [value.roles, value.locations, value.skills, value.workplaces, value.employment, value.exclude]) {
    if (!fields) continue;
    requireThat(new Set(fields.map(folded)).size === fields.length &&
      fields.every(item => !restricted(item) && /\p{L}/u.test(item) && !/^(?:any|all|everyone|everything|jobs)$/u.test(folded(item))),
    "Use distinct role and job criteria without personal attributes");
  }
  return value;
}

function clean(job: BoardSnapshot["jobs"][number], context?: NonNullable<BoardSnapshot["context"]>[number]): Job | undefined {
  const field = (s?: string | null) => s?.trim() && !restricted(s) ? s.trim() : null;
  const title = job.title;
  if (privateText.test(title) || ![job.url, job.applyUrl].every(raw => {
    const url = new URL(raw);
    return !url.hash && !/@|%40/iu.test(raw) && [...url.searchParams.keys()].every(name => !/pass|auth|token|secret|email|candidate|session/iu.test(name));
  })) return;
  const department = field(job.department);
  const location = field(job.location);
  const fact = field(job.evidence.fact) ?? [title, department, location].filter(Boolean).join(" · ");
  return { id: job.id, title, url: job.url, applyUrl: job.applyUrl, postedAt: job.postedAt, updatedAt: job.updatedAt,
    department, location, workplace: field(context?.workplace), employment: field(context?.employment), country: field(context?.country), fact };
}

function signals(job: Job, query: Plan, employer: string, exclusions: string[], observedAt: string) {
  const match = (terms: readonly string[] | undefined, s: string) => terms?.filter(term => contains(s, term)) ?? [];
  const location = [job.location, job.country].filter(Boolean).join(" ");
  const place = folded(job.workplace ?? location).replace(/\bon site\b/gu, "onsite");
  const contract = folded(job.employment ?? job.title).replace(/\b(full|part)time\b/gu, "$1 time").replace(/\bintern\b/gu, "internship");
  const roles = match(query.roles, job.title);
  const workplaces = match(query.workplaces, place);
  const locations = match(query.locations, location);
  const employment = match(query.employment, contract);
  const skills = match(query.skills, job.fact);
  const facts = [employer, job.fact, place, location, contract].join(" ");
  const excluded = [...exclusions, ...(query.exclude ?? [])].some(value => !restricted(value) && contains(facts, value));
  const current = [job.postedAt, job.updatedAt].every(date => !date || Date.parse(date) <= Date.parse(observedAt));
  const matched = watchMatch(current, !!roles.length, !query.workplaces || !!workplaces.length, !query.locations || !!locations.length,
    !query.employment || !!employment.length, skills.length === (query.skills?.length ?? 0), excluded);
  return { matched, roles, workplaces, locations, employment, skills };
}

function compare(snapshot: BoardSnapshot, prior: State | undefined, board: Source, query: Plan,
  exclusions: string[], revision: number, receivedAt: number) {
  const observedAt = snapshot.fetchedAt;
  const capture = fingerprint([snapshot.mode, board, snapshot.pages.map(page => page.sha256)]);
  const errors: (typeof issue.Type)[] = snapshot.errors.map(({ page, row, field, status }) => ({
    page, field, ...(row ? { row } : {}), ...(status ? { status } : {}),
  }));
  const metadata = new Map(snapshot.context?.map(item => [item.id, item]));
  const jobs: Job[] = [];
  if (snapshot.complete) for (const item of snapshot.jobs) {
    const job = clean(item, metadata.get(item.id));
    if (!job) {
      errors.push({ ...(snapshot.pages.length === 1 ? { page: 1 } : {}), field: "unsafe posting" });
      break;
    }
    jobs.push(job);
  }
  const complete = snapshot.complete && !errors.length;
  const last = { observedAt, receivedAt, digest: capture, complete, count: snapshot.jobs.length, pages: snapshot.pages, errors };
  const events: Event[] = [];
  if (watchChange(complete, !!prior, false, false, false) === "held") return { state: { ...prior, last }, events };
  const previous = new Map(prior?.baseline?.entries.map(entry => [entry.job.id, entry]));
  const entries = jobs.map(job => {
    const old = previous.get(job.id);
    previous.delete(job.id);
    const key = fingerprint([board.provider, board.board, board.region ?? "global", job.id]);
    const previousFacts = old && new Map(Object.entries(old.job));
    const changes = old ? Object.entries(job).flatMap(([field, after]) => {
      const before = previousFacts?.get(field) ?? null;
      return after === before ? [] : [{ field, before, after }];
    }) : [];
    const matched = signals(job, query, board.employer, exclusions, observedAt).matched;
    const change = watchChange(complete, !!old, true, false, !changes.length && matched === old?.matched);
    if ((matched || old?.matched) && (change === "new" || change === "changed")) {
      events.push({ revision, key, change, source: board, title: job.title, url: job.url, observedAt, capture,
        priorMatch: !!old?.matched, matched, changes });
    }
    return parse(entry, { key, job, firstSeenAt: old?.firstSeenAt ?? observedAt, matched, change });
  });
  for (const old of previous.values()) {
    const change = watchChange(complete, true, false, snapshot.closed.includes(old.job.id), false);
    requireThat(change === "closed" || (change === "removed" && snapshot.removed.includes(old.job.id)), "Unverified removal");
    if (old.matched) events.push({ revision, key: old.key, change, source: board, title: old.job.title, url: old.job.url,
      observedAt, capture, priorMatch: true, matched: false, changes: [] });
  }
  return { state: { last, baseline: { reading: last, entries } }, events };
}

function report(watch: Watch, motion: string, exclusions: string[], history: Event[], now: number, simulated: boolean) {
  const { id, revision, selection } = watch;
  const boards = selection.boards.map((board, i) => {
    const { last, baseline } = watch.sources[i];
    const fresh = freshObservation(last.receivedAt, now, day) && new Date(now).toISOString().slice(0, 10) === last.observedAt.slice(0, 10);
    const status = !last.complete ? "held" : !fresh ? "stale" : "current";
    const matches = baseline?.entries.filter(item => item.matched) ?? [];
    const openings = status === "current" ? matches.map(({ key, job, firstSeenAt, change }) => {
      const digest = fingerprint([id, revision, key, job, last.digest]);
      return { key, digest, change, firstSeenAt, observedAt: last.observedAt, ...job,
        signals: signals(job, selection, board.employer, exclusions, last.observedAt),
        select: { op: "select" as const, id, key, digest } };
    }) : [];
    return { ...board, status, last, lastCompleteAt: baseline?.reading.observedAt ?? null, lastMatched: matches.length, openings };
  });
  const employers = [...new Set(boards.map(row => row.employer))].map(employer => ({
    employer, sources: boards.filter(row => row.employer === employer),
  }));
  const changes = history.filter(event => event.revision === revision);
  const openings = boards.flatMap(row => row.openings);
  const count = (change: string) => changes.filter(event => event.change === change).length;
  return {
    id, revision, simulated, motion, selection, employers, changes, eventCount: history.length, recent: history.slice(-100),
    summary: { boards: boards.length, current: boards.filter(row => row.status === "current").length,
      openings: openings.length, held: boards.filter(row => row.status !== "current").reduce((sum, row) => sum + row.lastMatched, 0),
      seen: openings.filter(item => item.change === "seen").length, new: count("new"), changed: count("changed"),
      closed: count("closed"), removed: count("removed") },
    review: "Employer labels come from your selection. Verify each current posting and its application link manually. A missing listing gives no hiring outcome.",
  };
}

function propose(w: Workspace, productId: string, view: ReturnType<typeof report>, key: string, digest: string, campaign?: string) {
  for (const employer of view.employers) {
    for (const board of employer.sources) {
      const job = board.openings.find(row => row.key === key);
      if (!job || job.digest !== digest) continue;
      const { id, title, url, applyUrl, department, location, postedAt, updatedAt } = job;
      const observedOn = job.observedAt.slice(0, 10);
      const details = { motion: view.motion, observedOn, role: {
        id, provider: board.provider, title, url, applyUrl, department, location, postedAt, updatedAt, observedOn, open: true,
        evidence: { source: url, fact: job.fact, observedOn },
      } };
      const opportunityId = "watch-" + fingerprint([productId, key, url, title]);
      const opportunities = w.tables(productId).opportunities;
      const exists = opportunities.find(opportunityId);
      if (campaign) {
        for (const row of opportunities.list()) {
          if (row.campaign === campaign || row.motion !== view.motion) continue;
          const other = opportunityDetails(row.details);
          if (other.motion !== "job" && other.motion !== "recruit") continue;
          requireThat(row.id !== opportunityId && other.role?.url !== url && other.role?.applyUrl !== applyUrl,
            "This opening already belongs to another campaign");
        }
      }
      const scope = campaign ? { campaign } : {};
      const evidence = "Observed " + board.provider + " posting on " + job.observedAt + ". Board capture " + board.last.digest;
      return { op: "select" as const, ...scope, simulated: view.simulated, key, digest, employer: employer.employer, applyUrl,
        opportunity: exists ? null : { id: opportunityId, ...scope, details, evidence }, existingId: exists ? opportunityId : null,
        review: inspectOpportunity(details, observedOn),
        nextStep: exists ? "Review the existing opportunity before changing its evidence." :
          "Verify the source and missing evidence before recording this opportunity. Only a person may submit an application or make an introduction." };
    }
  }
  throw new Error("Select a current exact opening after a complete scan");
}

export async function jobWatch(w: Workspace, productId: string, value: unknown) {
  const decoded = S.decodeUnknownOption(command, { onExcessProperty: "error" })(value);
  requireThat(decoded._tag === "Some", "Specify a bounded watch scan, report or exact selection");
  const input = decoded.value;
  const tables = w.tables(productId);
  const { brief } = tables.products.get(productId);
  const { motion, exclusions = [] } = brief;
  requireThat(motion === "job" || motion === "recruit", "Use a job or recruiting product");
  const watches = w.store.collection(productId, "job-watch", record);
  const history = w.store.collection(productId, "job-events-" + input.id, event);
  const prior = watches.find(input.id);
  const version = fingerprint(brief);
  requireThat(!prior || prior.brief === version, "Use a new watch ID for the revised product");
  if (input.op !== "scan") {
    requireThat(prior, "Scan this watch first");
    const view = report(prior, motion, exclusions, history.list(), w.now(), w.simulated);
    if (input.op === "report") return { op: "report" as const, ...view };
    requireThat(active(tables, productId), "Job watch paused");
    // spec/engine/index.md, "Story: Plan a launch from product evidence"
    requireThat(!input.campaign || brief.audiences, "Use a configured audience campaign for this product");
    const campaign = input.campaign ?? (brief.audiences?.length === 1 ? brief.audiences[0].campaign : undefined);
    const audience = experimentFor(brief, campaign);
    return propose(w, productId, view, input.key, input.digest, audience?.campaign);
  }
  const criteria = "boards" in input ? plan(input) : prior?.selection;
  requireThat(criteria && (!prior || fingerprint(criteria) === fingerprint(prior.selection)), "Specify boards and roles for a new watch ID");
  const verify = () => {
    requireThat(mayInspect(!w.simulated, input.intent === "public-read", !active(tables, productId)), "Job watch paused or missing public-read intent");
    requireThat(fingerprint(tables.products.get(productId).brief) === version &&
      watches.find(input.id)?.revision === prior?.revision, "Watch changed during scan. Review the latest report.");
  };
  verify();
  const origin = w.simulated ? process.env.BOARDS_BASE_URL : undefined;
  const service = w.simulated && !origin ? await startBoardsEmulator() : undefined;
  const transport = service ?? (origin ? { origin } : undefined);
  const sources: State[] = [];
  const events: Event[] = [];
  const revision = (prior?.revision ?? 0) + 1;
  try {
    for (const [i, board] of criteria.boards.entries()) {
      verify();
      const base = prior?.sources[i];
      const { board: slug, region, provider } = board;
      const request = { provider, board: slug, ...(region ? { region } : {}) };
      const previous = base?.baseline ? { ...request, mode: w.simulated ? "emulated" : "live",
        jobs: base.baseline.entries.map(row => ({ id: row.job.id })) } : undefined;
      const snapshot = await discoverJobs({ ...request, limit: input.limit ?? 1000, ...(previous ? { previous } : {}) }, transport);
      const update = compare(snapshot, base, board, criteria, exclusions, revision, w.now());
      sources.push(update.state);
      events.push(...update.events);
    }
  } finally { await service?.close(); }
  return w.store.transaction(() => {
    verify();
    const at = w.now();
    const watch = watches.put(input.id, { id: input.id, revision, selection: criteria, brief: version, sources }, at, "job watch observed");
    for (const item of events) history.put(fingerprint([revision, item.key]), item, at, "posting " + item.change);
    return { op: "scan" as const, ...report(watch, motion, exclusions, history.list(), at, w.simulated) };
  });
}
