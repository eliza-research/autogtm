// spec/engine/index.md, "Story: Qualify a job, recruiting mandate or compute deal"
import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import { Schema as S } from "effect";
import { parse, requireThat } from "./ledger.ts";
import { id, target, type Target } from "./records.ts";
import { targetStep, validateTarget } from "./targets.ts";

const opt = S.optionalKey;
const line = S.String.check(S.isMaxLength(2048));
const field = opt(line);
const nullable = opt(S.NullOr(line));
const flag = opt(S.Boolean);
const provider = S.Literals(["greenhouse", "lever", "ashby"]);

function publicLink(value: string | undefined): boolean {
  if (!value || !/^https:\/\//i.test(value) || /[\\\p{Cc}\s]/u.test(value)) return false;
  const link = URL.parse(value);
  if (!link || link.username || link.password || link.port || !link.hostname.includes(".")
    || isIP(link.hostname) || /\.(?:local|localhost|internal|onion)\.?$/i.test(link.hostname)) return false;
  return ![...link.searchParams.keys()].some(key => /token|secret|password|session|signature|api.?key|email/i.test(key));
}

function postingLink(value: string | undefined): value is string {
  if (!value || !publicLink(value)) return false;
  const url = new URL(value);
  if (url.pathname === "/" && !url.search) return false;
  try {
    return !/^\/(?:in|profiles?|people|users?)(\/|$)/i.test(decodeURIComponent(url.pathname));
  } catch {
    return false;
  }
}

function source(value: string | undefined): string | null {
  return value && (/^record:\w[\w.-]*$/.test(value) || publicLink(value)) ? value : null;
}

function day(value: string | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value);
}

function plain(value: string | null | undefined): string {
  return (value ?? "").replaceAll("&amp;", "&").replaceAll("&lt;", "<").replaceAll("&gt;", ">")
    .replace(/&(?:nbsp|#160);/gi, " ").replace(/&(?:apos|#39);/gi, "'").replaceAll("&quot;", '"')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<[^<>]*>/g, " ").replace(/[\s\p{Cc}]+/gu, " ").trim();
}

const name = S.Struct({ name: nullable });
const description = opt(S.NullOr(S.String.check(S.isMaxLength(250000))));
const posting = S.Struct({
  id: opt(S.Union([S.Int, line])),
  title: field, text: field, absolute_url: field, hostedUrl: field, jobUrl: field, applyUrl: field,
  location: opt(S.NullOr(S.Union([name, line]))),
  departments: opt(S.NullOr(S.Array(name).check(S.isMaxLength(100)))),
  department: nullable, team: nullable,
  categories: opt(S.Struct({
    location: nullable, allLocations: opt(S.NullOr(S.Array(line).check(S.isMaxLength(100)))), department: nullable, team: nullable,
  })),
  descriptionPlain: description, descriptionHtml: description, description, content: description,
  createdAt: opt(S.NullOr(S.Int)), first_published: nullable, publishedAt: nullable, updated_at: nullable,
  isListed: flag, listed: flag, isOpen: flag, open: flag, active: flag, isActive: flag, isPublished: flag, published: flag,
  closed: flag, isClosed: flag, archived: flag, isArchived: flag,
  status: field, state: field, closedAt: nullable, closed_at: nullable,
});
const postings = S.Array(posting).check(S.isMaxLength(1000));
const boardFeed = S.Struct({ jobs: postings, meta: opt(S.JsonObject) });
const decodeFeed = S.decodeUnknownOption(S.Union([postings, boardFeed]));

function listed(row: typeof posting.Type) {
  return ![row.isListed, row.listed, row.isOpen, row.open, row.active, row.isActive, row.isPublished, row.published].includes(false)
    && !row.closed && !row.isClosed && !row.archived && !row.isArchived && !row.closedAt && !row.closed_at
    && [row.status, row.state].every(status => status === undefined || /^(open|published|active|listed|live)$/i.test(status.trim()));
}

function timestamp(value: string | number | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "string" ? !day(value.slice(0, 10)) : value < 0) throw new Error("Invalid job date");
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error("Invalid job date");
  return date.toISOString();
}

function normalize(row: typeof posting.Type, board: typeof provider.Type) {
  const url = row.absolute_url ?? row.hostedUrl ?? row.jobUrl;
  const applyUrl = row.applyUrl ?? url;
  if (!postingLink(url) || !postingLink(applyUrl)) throw new Error("Expected a public HTTPS job URL");
  const title = plain(board === "lever" ? row.text : row.title);
  const id = String(row.id ?? (board === "ashby" ? url : "")).trim();
  if (!title || !id || (typeof row.id === "number" && row.id <= 0)) throw new Error("Missing job title or identifier");
  const categories = row.categories;
  const location = plain(categories?.allLocations?.filter(Boolean).join(", ") || categories?.location
    || (typeof row.location === "string" ? row.location : row.location?.name)).slice(0, 2048) || null;
  const department = plain(row.departments?.map(item => item.name).filter(Boolean).join(", ")
    || categories?.department || categories?.team || row.department || row.team).slice(0, 2048) || null;
  const postedAt = timestamp(board === "lever" ? row.createdAt : board === "ashby" ? row.publishedAt : row.first_published);
  const updatedAt = timestamp(row.updated_at);
  const excerpt = plain(row.content || row.descriptionPlain || row.descriptionHtml || row.description).slice(0, 600);
  const fact = [title, department, location, excerpt].filter(Boolean).join(" · ");
  return { provider: board, id, title, open: true, url, applyUrl, location, department, postedAt, updatedAt,
    evidence: { source: url, fact } };
}

export function importJobs(value: unknown) {
  const result = decodeFeed(value);
  if (result._tag === "None") throw new Error("Expected Greenhouse, Lever or Ashby job feed JSON");
  const feed = result.value;
  const wrapped = "jobs" in feed;
  const rows = wrapped ? feed.jobs : feed;
  const ids = new Set<string>();
  const urls = new Set<string>();
  const jobs: ReturnType<typeof normalize>[] = [];
  for (const row of rows) {
    if (!listed(row)) continue;
    const board = row.absolute_url ? "greenhouse" : row.jobUrl ? "ashby" : "lever";
    if ((board === "lever") === wrapped || [row.absolute_url, row.jobUrl, row.hostedUrl].filter(Boolean).length !== 1
      || (jobs.length && jobs[0].provider !== board)) throw new Error("Invalid or mixed job board payload");
    const entry = normalize(row, board);
    if (ids.has(entry.id) || urls.has(entry.url)) throw new Error("Duplicate posting in job board payload");
    ids.add(entry.id);
    urls.add(entry.url);
    jobs.push(entry);
  }
  return jobs;
}

// spec/engine/index.md, "Story: Discover open roles on a public job board"
const attributes = S.Struct({
  workplaceType: nullable, isRemote: opt(S.NullOr(S.Boolean)), employmentType: nullable, country: nullable,
  categories: opt(S.NullOr(S.Struct({ commitment: nullable }))),
});

export function jobContext(value: unknown) {
  const decoded = S.decodeUnknownOption(attributes)(value);
  if (decoded._tag === "None") return;
  const row = decoded.value;
  const workplace = plain(row.workplaceType) || (row.isRemote ? "Remote" : "");
  const employment = plain(row.employmentType) || plain(row.categories?.commitment);
  const country = plain(row.country);
  if (!workplace && !employment && !country) return;
  return { ...(workplace ? { workplace } : {}), ...(employment ? { employment } : {}), ...(country ? { country } : {}) };
}

const evidence = S.Struct({ source: field, fact: field, observedOn: field });
const finding = S.Struct({ ...evidence.fields, confirmed: flag });
const event = S.Struct({ ...evidence.fields, on: field });
const role = S.Struct({
  title: field, url: field, open: flag, provider: opt(provider), id: field, applyUrl: field,
  department: nullable, location: nullable, postedAt: nullable, updatedAt: nullable,
  observedOn: field, through: field,
  evidence: opt(S.Struct({ source: line, fact: S.String.check(S.isMaxLength(8192)), observedOn: field })),
});
const hiring = { observedOn: field, role: opt(role), interview: opt(event), followUpOn: field };
const capacity = S.Struct({
  source: field, gpu: field, count: opt(S.Int), region: field, from: field, through: field, observedOn: field,
});
const compute = S.Struct({
  motion: S.Literal("gpu"), observedOn: field, workload: opt(S.Literals(["inference", "training", "unknown"])),
  model: opt(evidence), latency: opt(evidence), throughput: opt(evidence),
  interconnect: opt(evidence), checkpointing: opt(evidence),
  request: opt(capacity), availability: opt(capacity), terms: opt(finding), proof: opt(finding),
});
const sale = S.Struct({
  motion: S.Literal("product"), observedOn: field, buyer: opt(evidence), need: opt(evidence), fit: opt(finding),
  timeline: opt(evidence), proof: opt(evidence),
});
const search = S.Struct({ motion: S.Literal("job"), ...hiring, materials: opt(evidence), application: opt(event) });
const agency = S.Struct({
  motion: S.Literal("recruit"), ...hiring, mandate: opt(S.Struct({ ...finding.fields, through: field })), agencyFit: opt(finding),
  route: opt(finding), introduction: opt(event),
});
const venture = S.Struct({
  motion: S.Literal("fundraise"), observedOn: field, thesisFit: opt(finding), stageFit: opt(finding),
  checkFit: opt(finding), introduction: opt(finding),
});
const custom = S.Struct({
  motion: S.Literal("custom"), target: id, observedOn: field,
  facts: S.Record(id, S.Struct({ ...finding.fields, through: field })),
});
const intake = S.Union([sale, search, agency, compute, venture, custom]);
const decodeIntake = S.decodeUnknownOption(intake, { onExcessProperty: "error" });

function example<T>(name: string, schema: S.Decoder<T>): T {
  const path = new URL("../../../examples/motions/" + name + ".json", import.meta.url);
  const data: unknown = JSON.parse(readFileSync(path, "utf8"));
  return S.decodeUnknownSync(schema, { onExcessProperty: "error" })(data);
}

export const motionExamples = {
  get product() { return example("product", sale); },
  get job() { return example("job", search); },
  get recruit() { return example("recruit", agency); },
  get gpu() { return example("gpu", compute); },
  get fundraise() { return example("fundraise", venture); },
};
export const jobFeedExamples = {
  get greenhouse() { return example("greenhouse", boardFeed); },
  get lever() { return example("lever", postings); },
  get ashby() { return example("ashby", boardFeed); },
};

type Check = { key: string; requirement: string; met: boolean; source: string | null };

function checklist() {
  const items: Check[] = [];
  function check(key: string, requirement: string, met: boolean, ref?: string) {
    items.push({ key, requirement, met, source: source(ref) });
  }
  function fact(key: string, requirement: string, entry: typeof evidence.Type | undefined) {
    check(key, requirement, Boolean(entry?.fact?.trim() && source(entry.source)), entry?.source);
  }
  function confirm(key: string, requirement: string, entry: typeof finding.Type | undefined) {
    check(key, requirement, Boolean(entry?.confirmed && entry.fact?.trim() && source(entry.source)), entry?.source);
  }
  return { items, check, fact, confirm };
}

function hiringReview(input: Extract<typeof intake.Type, { motion: "job" | "recruit" }>, list: ReturnType<typeof checklist>, today: string) {
  const { role, interview, followUpOn } = input;
  const url = role?.url;
  const linked = postingLink(url);
  list.check("role", "Verify an open role with a job title and a public posting URL.",
    Boolean(role?.open && plain(role.title) && linked && (role.through === undefined || (day(role.through) && role.through >= today))
      && (role.applyUrl === undefined || postingLink(role.applyUrl))
      && (!role.evidence || (role.evidence.source === url && role.evidence.fact.trim()))), linked ? url : undefined);
  if (input.motion === "job") {
    list.fact("materials", "Link application materials that address this opening.", input.materials);
  } else {
    const end = input.mandate?.through;
    list.confirm("mandate", "Document the employer's authorization for this search.",
      end === undefined || (day(end) && end >= today) ? input.mandate : undefined);
    list.confirm("agencyFit", "Confirm the agency covers the role's specialty and location.", input.agencyFit);
    list.confirm("route", "Verify a relevant professional introduction route.", input.route);
  }

  const first = input.motion === "job" ? input.application : input.introduction;
  const name = input.motion === "job" ? "application" : "introduction";
  if (!first && !interview && followUpOn === undefined) {
    return input.motion === "job" ? "Review the application and posting before deciding whether to apply."
      : "Review the mandate and obtain permission before any introduction.";
  }
  list.check(name, "Record the " + name + " date and receipt.", Boolean(day(first?.on) && first.on <= today && source(first?.source)), first?.source);
  if (interview) {
    list.check("interview", "Cite interview notes dated on or after the " + name + ".",
      Boolean(day(first?.on) && day(interview.on) && interview.on <= today && interview.on >= first.on && source(interview.source)), interview.source);
  }
  const last = (interview ?? first)?.on;
  list.check("followUpOn", "Set a follow-up date on or after the latest event.",
    day(last) && day(followUpOn) && followUpOn >= last);
  return "Review the " + (interview ? "interview" : name) + " follow-up on " + followUpOn + " before any contact.";
}

function computeReview(input: typeof compute.Type, list: ReturnType<typeof checklist>, today: string) {
  const { workload, request, availability } = input;
  list.check("workload", "Identify the workload as inference or training.", workload === "inference" || workload === "training");
  list.fact("model", "Cite the model and its operating requirements.", input.model);
  if (workload === "inference") {
    list.fact("latency", "Document the serving latency target.", input.latency);
    list.fact("throughput", "Document the target request or token rate.", input.throughput);
  } else if (workload === "training") {
    list.fact("interconnect", "Document the training topology and interconnect requirements.", input.interconnect);
    list.fact("checkpointing", "Document checkpoint storage and recovery requirements.", input.checkpointing);
  }

  function complete(entry: typeof capacity.Type | undefined): entry is Required<Omit<typeof capacity.Type, "observedOn">> {
    return Boolean(entry?.gpu?.trim() && entry.region?.trim() && (entry.count ?? 0) > 0 && source(entry.source)
      && day(entry.from) && day(entry.through) && entry.from <= entry.through && today <= entry.through);
  }
  const demand = complete(request);
  const supply = complete(availability);
  list.check("request", "Cite the requested GPU, positive count, region and date range.", demand, request?.source);
  list.check("availability", "Verify available hardware, count, region and date range against inventory.", supply, availability?.source);
  if (demand && supply) {
    list.check("gpu", "Match the requested GPU model.", request.gpu.trim() === availability.gpu.trim(), availability.source);
    list.check("count", "Find enough available GPUs for the requested count.", availability.count >= request.count, availability.source);
    list.check("region", "Match the requested region.", request.region.trim() === availability.region.trim(), availability.source);
    list.check("window", "Cover the entire requested date range.",
      availability.from <= request.from && availability.through >= request.through, availability.source);
  }
  list.confirm("terms", "Confirm duration, billing and cancellation terms with supporting evidence.", input.terms);
  list.confirm("proof", "Verify a representative workload run on the proposed hardware.", input.proof);
  return "Review the " + workload + " benchmark and recheck capacity and terms before preparing a proposal.";
}

export function opportunityDetails(value: unknown) {
  const result = decodeIntake(value);
  if (result._tag === "None") throw new Error("Invalid opportunity. Use one motion's documented fields only.");
  return result.value;
}

export function inspectOpportunity(value: unknown, today = new Date().toISOString().slice(0, 10), adapter?: Target) {
  const input = opportunityDetails(value);
  requireThat(!adapter || input.motion === "custom", "Use this target's custom opportunity fields");
  const list = checklist();
  let review: string;
  switch (input.motion) {
    case "custom": {
      requireThat(adapter && adapter.id === input.target, "Choose the matching target adapter");
      validateTarget(adapter);
      const required = new Set(adapter.requirements.map(item => item.key));
      requireThat(Object.keys(input.facts).every(key => required.has(key)), "Unknown target evidence key");
      for (const { key, requirement } of adapter.requirements) {
        const item = Object.hasOwn(input.facts, key) ? input.facts[key] : undefined;
        const observed = item?.observedOn ?? input.observedOn ?? today;
        const through = item?.through ?? today;
        list.confirm(key, requirement, day(observed) && day(through) && observed <= today && today <= through ? item : undefined);
      }
      review = "Review the next milestone toward " + adapter.outcome + ".";
      break;
    }
    case "product":
      list.fact("buyer", "Identify the team responsible for the purchase.", input.buyer);
      list.fact("need", "Cite a specific buyer problem.", input.need);
      list.confirm("fit", "Verify the product meets the buyer's requirements.", input.fit);
      list.fact("timeline", "Document the buyer's evaluation timeline.", input.timeline);
      list.fact("proof", "Supply a relevant demonstration or customer outcome.", input.proof);
      review = "Review the use case and prepare a discovery call agenda.";
      break;
    case "fundraise":
      list.confirm("thesisFit", "Check the fund's investment thesis against the business.", input.thesisFit);
      list.confirm("stageFit", "Confirm the fund invests at this round's stage.", input.stageFit);
      list.confirm("checkFit", "Compare the planned allocation with the fund's investment range.", input.checkFit);
      list.confirm("introduction", "Document a reviewed introduction before any investor outreach.", input.introduction);
      review = "Review the introduction and diligence brief. Track commitments separately.";
      break;
    case "gpu":
      review = computeReview(input, list, today);
      break;
    case "job":
    case "recruit":
      review = hiringReview(input, list, today);
      break;
  }
  const gaps = list.items.filter(item => !item.met).map(item => item.requirement);
  return { scope: "checklist", motion: input.motion === "custom" ? input.target : input.motion,
    ready: gaps.length === 0, gaps, nextStep: gaps[0] ?? review, checklist: list.items };
}

export function testTarget(value: unknown, cases?: unknown) {
  const adapter = parse(target, value);
  validateTarget(adapter);
  const { id: key, stages, requirements } = adapter;
  const facts = Object.fromEntries(requirements.map(({ key }) => [key, { confirmed: true, source: "record:sample", fact: "Sample" }]));
  const complete = { motion: "custom", target: key, facts };
  const examples = cases === undefined ? [
    { id: "complete", details: complete, ready: true },
    ...requirements.map(({ key }) => ({ id: "missing-" + key, ready: false,
      details: { ...complete, facts: Object.fromEntries(Object.entries(facts).filter(([name]) => name !== key)) } })),
  ] : parse(S.NonEmptyArray(S.Struct({ id, details: custom, ready: S.Boolean })), cases);
  const checks = examples.map(row => {
    const review = inspectOpportunity(row.details, undefined, adapter);
    requireThat(review.ready === row.ready, "Unexpected qualification result for " + row.id);
    return { id: row.id, ready: review.ready, gaps: review.gaps };
  });
  const transitions = stages.slice(1).map((to, index) => {
    const from = stages[index];
    requireThat(targetStep(adapter, from, to, true) && !targetStep(adapter, from, to, false)
      && !targetStep(adapter, to, from, true) && targetStep(adapter, from, "lost", false)
      && stages.slice(index + 2).every(later => !targetStep(adapter, from, later, true)),
    "Unsupported transition from " + from + " to " + to);
    return { from, to };
  });
  const win = stages[stages.length - 1];
  requireThat([win, "lost"].every(from => [...stages, "lost"].every(to => !targetStep(adapter, from, to, true))),
    "A closed target cannot advance again");
  return { scope: "checklist", target: key, outcome: adapter.outcome, checks, transitions };
}
