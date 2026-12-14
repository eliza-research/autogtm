// spec/engine/index.md, "Story: Qualify a job, recruiting mandate or compute deal"
// spec/engine/index.md, "Story: Qualify companies and manage introductions"
import { Schema as S } from "effect";
import { currentEvidence, motionStage, qualifiedOutreach } from "../gen/engine.ts";
import { evidence } from "./agents.ts";
import { day, isSuppressed } from "./contacts.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { amount, id, label, motion as builtin, text, type Contact, type Opportunity, type Tables, type Target } from "./records.ts";
import { parseSource, type TaskReport } from "./strategy.ts";
import { experimentFor, targetStep, terminal } from "./targets.ts";
import { inspectOpportunity, motionExamples, opportunityDetails } from "./vertical.ts";

const opt = S.optionalKey;
const qualification = S.Struct({ id, contactId: opt(id), campaign: opt(id), details: S.Json, evidence: text });
const proof = S.Struct({ url: text, observedOn: label, claim: text });
const progress = S.Struct({
  id, stage: id, cents: opt(amount), details: opt(S.Json), evidence: text,
  source: opt(S.Struct({ ...proof.fields, claim: opt(text) })),
});
const fact = S.Struct({ source: S.String, fact: S.String, observedOn: opt(S.String) });
const references = S.decodeUnknownOption(S.Struct({ sources: S.Array(S.Struct({ id, reference: id })) }));
const personal = new Set(["contact", "application", "interview", "introduction", "milestone"]);
const asOf = (at: number) => new Date(at).toISOString().slice(0, 10);
const dayOf = (value: string) => {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && asOf(timestamp) === value ? timestamp / day : NaN;
};
type Details = ReturnType<typeof opportunityDetails>;
type Source = TaskReport["sources"][number];
type Citation = Source & { origin: string; supported: boolean; current: boolean; validThrough: string | null };
type Intent = { kind: string; campaign: string; channel: string; contactId?: string; opportunityId?: string; parent?: string };

function fixture(tables: Tables, row: Opportunity) {
  return S.is(builtin)(row.motion) && !row.contactId && tables.mode.get("clock").simulated &&
    fingerprint(row.details) === fingerprint(motionExamples[row.motion]);
}

function roleKey(details: Details) {
  if (details.motion !== "job" && details.motion !== "recruit") return;
  const role = details.role;
  return role?.url && role.title ? fingerprint([role.url, role.title, role.provider, role.id]) : undefined;
}

function matches(contact: Contact, details: Details, adapter?: Target) {
  switch (details.motion) {
    case "custom": return adapter?.roles.includes(contact.role);
    case "job": return contact.role === "recruiter" || contact.role === "employer";
    case "recruit": return ["candidate", "employer", "recruiter"].includes(contact.role);
    case "gpu": return ["buyer", "partner", "customer"].includes(contact.role);
    case "fundraise": return contact.role === "investor" && contact.basis === "intro" &&
      !!contact.introduction && contact.introduction === details.introduction?.fact;
    case "product": return ["buyer", "customer", "partner"].includes(contact.role);
  }
}

function subject(product: string, row: Opportunity, details: Details) {
  const target = row.contactId ? " for contact " + row.contactId : "";
  const job = (details.motion === "job" || details.motion === "recruit") && details.role?.url ? " at " + details.role.url : "";
  return row.motion + " opportunity " + row.id + " in " + product + target + job + (row.campaign ? " under campaign " + row.campaign : "");
}

function stageProof(tables: Tables, product: string, row: Opportunity, input: typeof progress.Type, at: number) {
  const { source, stage, cents = 0 } = input;
  requireThat(source, "Provide a dated stage source");
  const details = opportunityDetails(input.details ?? row.details);
  const prior = row.milestone && parse(proof, row.milestone);
  const amount = cents ? " for " + cents + " cents" : "";
  const revision = " under qualification revision " + (row.revision ?? 0);
  const claim = "Recorded " + stage + amount + " on " + source.observedOn + " for " +
    subject(product, row, details) + revision + ". " + input.evidence;
  requireThat(source.claim === undefined || source.claim === claim, "Stage claim must match the exact milestone");
  const parsed = parseSource({ id: "milestone", ...source, claim }, { recordRefs: tables.products.get(product).brief.evidence });
  requireThat(source.observedOn <= asOf(at) && (!prior || prior.observedOn <= source.observedOn),
    "A milestone must follow prior events and cannot be in the future");
  if (details.motion === "job" || details.motion === "recruit") {
    const first = details.motion === "job" ? details.application : details.introduction;
    const event = stage === "applied" || stage === "introduced" ? first : details.interview ?? first;
    requireThat(!event?.on || event.on <= source.observedOn, "Milestone predates its supporting event");
  }
  return { url: parsed.url, observedOn: parsed.observedOn, claim: parsed.claim };
}

export function stageSource(tables: Tables, product: string, value: unknown, at: number) {
  const input = parse(progress, value);
  return stageProof(tables, product, tables.opportunities.get(input.id), input, at);
}

function review(tables: Tables, product: string, row: Opportunity, at: number, assess = evidence(tables, product).assess) {
  const { brief } = tables.products.get(product);
  const details = opportunityDetails(row.details);
  const motion = details.motion === "custom" ? details.target : details.motion;
  requireThat(motion === row.motion && row.motion === (brief.target?.id ?? brief.motion ?? "product") &&
    (details.motion === "custom") === !!brief.target, "Opportunity belongs to a different workflow");
  const today = asOf(at);
  const shape = inspectOpportunity(details, today, brief.target);
  const sample = fixture(tables, row);
  const required: Citation[] = [];
  const gaps = [...shape.gaps];
  const date = details.observedOn ?? asOf(row.updated);
  const person = row.contactId ? tables.contacts.find(row.contactId) : undefined;

  function cite(key: string, url: string | undefined, claim: string | undefined, observedOn = date, through?: string) {
    if (sample || !url || !claim) return;
    const source = { id: key, url, claim, observedOn };
    const current = currentEvidence(dayOf(observedOn), dayOf(today), dayOf(through ?? today));
    let citation: Citation;
    try {
      citation = { ...assess(parseSource(source, { recordRefs: brief.evidence })), current, validThrough:through ?? null };
    } catch {
      citation = { ...source, current, validThrough:through ?? null, supported: false, origin: "invalid" };
    }
    required.push(citation);
    if (!current) gaps.push("Refresh the date or validity window for " + key + ".");
    if (!citation.supported) gaps.push("Verify the exact source, date and claim for " + key + ".");
  }

  const keys = new Set(shape.checklist.filter(item => item.met).map(item => item.key));
  if (details.motion === "custom") {
    for (const [key, item] of Object.entries(details.facts)) {
      if (keys.has(key)) cite(key, item.source, item.fact, item.observedOn, item.through);
    }
  }
  for (const [key, entry] of Object.entries<unknown>(details)) {
    if (keys.has(key) && S.is(fact)(entry) && !["mandate", "application", "interview"].includes(key) &&
      !(key === "introduction" && details.motion === "recruit")) {
      cite(key, entry.source, entry.fact, entry.observedOn);
    }
  }

  if (row.contactId && !sample) {
    const audience = brief.audiences?.find(item => item.campaign === row.campaign);
    if (!person || !matches(person, details, brief.target) || (audience && person.segment !== audience.id) ||
      person.minor || person.banned || isSuppressed(tables, person.profiles)) {
      gaps.push("Match the opportunity to an eligible contact and the required role or introduction.");
    }
    if (person) {
      const sector = [person.segment, person.industry].filter(Boolean).join(", ");
      cite("contact", person.sources[0], "The " + person.role + " at " + person.company + " (" + sector +
        ") is the reviewed contact for " + subject(product, row, details) + ".", person.verifiedOn);
    }
  }

  if (details.motion === "gpu") {
    for (const key of ["request", "availability"] as const) {
      const item = details[key];
      if (!item || !keys.has(key)) continue;
      const units = item.count + " units of " + item.gpu + " in " + item.region + " from " + item.from + " through " + item.through;
      cite(key, item.source, "The " + details.workload + " " + key + " covers " + units + ".", item.observedOn, item.through);
    }
  }

  if ((details.motion === "job" || details.motion === "recruit") && !sample) {
    const { role, interview } = details;
    const first = details.motion === "job" ? details.application : details.introduction;
    const roleDate = role?.observedOn ?? role?.evidence?.observedOn ?? date;
    const end = role?.through ?? roleDate;
    const posting = [role?.title, role?.location, role?.department, role?.provider, role?.id].filter(Boolean).join(" · ");
    const route = role?.applyUrl && role.applyUrl !== role.url ? " Apply at " + role.applyUrl + "." : "";
    if (keys.has("role")) cite("role", role?.url, posting + " is open through " + end + "." + route, roleDate, end);
    if (role?.evidence) cite("posting", role.evidence.source, role.evidence.fact, role.evidence.observedOn ?? roleDate, end);
    for (const timestamp of [role?.postedAt, role?.updatedAt]) {
      if (timestamp != null && (!Number.isFinite(dayOf(timestamp.slice(0, 10))) ||
        !Number.isFinite(Date.parse(timestamp)) || asOf(Date.parse(timestamp)) > roleDate)) {
        gaps.push("Verify the role after its publication and latest edit.");
      }
    }
    if (details.motion === "recruit" && details.mandate && keys.has("mandate") && role?.url) {
      const mandate = details.mandate;
      const through = mandate.through ?? mandate.observedOn ?? date;
      cite("mandate", mandate.source, "Authorized search for " + posting + " at " + role.url + " through " +
        through + ". " + mandate.fact, mandate.observedOn, through);
    }
    if (row.stage !== "research" && row.stage !== "lost" && !first) gaps.push("Record the application or introduction receipt.");
    if (["interview", "offer", "accepted"].includes(row.stage) && !interview) gaps.push("Record a dated interview receipt.");
    const firstName = details.motion === "job" ? "application" : "introduction";
    for (const [key, item] of [[firstName, first], ["interview", interview]] as const) {
      if (!item || !keys.has(key)) continue;
      const observed = item.observedOn ?? item.on;
      if (item.on && observed && observed < item.on) gaps.push("Verify " + key + " after the event.");
      cite(key, item.source, "Recorded " + key + " on " + item.on + " for " + subject(product, row, details) + "." +
        (item.fact ? " " + item.fact : ""), observed);
    }
  }

  if (row.milestone) {
    const item = parse(proof, row.milestone);
    cite("milestone", item.url, item.claim, item.observedOn);
  } else if (row.stage !== "research" && !sample) gaps.push("Verify the most recent milestone.");

  const provenance = parse(S.Json, {
    sample, person: person ? fingerprint(person) : null,
    sources: required.map(entry => ({ id: entry.id, origin: entry.origin, observedOn: entry.observedOn,
      reference: fingerprint([entry.url, entry.observedOn, entry.claim]),
      digest: fingerprint(entry), supported: entry.supported, current: entry.current })),
  });
  const checks = shape.checklist.map(check => ({
    ...check, met: check.met && required.filter(entry => entry.id === check.key).every(entry => entry.supported && entry.current),
  }));
  return { ...shape, scope: "workspace", ready: !gaps.length, nextStep: gaps[0] ?? shape.nextStep, gaps, checklist: checks,
    sources: required, sample, provenance };
}

function historyKey(row: Opportunity) {
  return fingerprint([row.id, row.revision ?? 0]);
}

export function forgetQualifications(tables: Tables, contactId: string, at: number) {
  const current = tables.opportunities.list();
  const history = tables.qualifications.list();
  const affected = new Set(current.filter(row => row.contactId === contactId).map(row => row.id));
  const detach = new Set<string>();
  const keep = new Set<string>();
  for (const row of [...current, ...history]) {
    const sources = references(row.provenance);
    if (sources._tag === "None") continue;
    for (const { id, reference } of sources.value.sources) {
      if (!affected.has(row.id)) keep.add(reference);
      else if (personal.has(id) || !S.is(builtin)(row.motion)) detach.add(reference);
    }
  }
  for (const key of detach) {
    if (!keep.has(key) && tables.attestations.find(key)) tables.attestations.erase(key, at);
  }
  for (const row of history) if (affected.has(row.id)) tables.qualifications.erase(historyKey(row), at);
  for (const key of affected) tables.opportunities.erase(key, at);
}

function save(tables: Tables, row: Opportunity, prior: Opportunity | undefined, why: string) {
  if (prior && prior.revision === undefined) {
    tables.qualifications.put(historyKey(prior), prior, row.updated, "prior qualification");
  }
  const key = historyKey(row);
  requireThat(!tables.qualifications.find(key), "Qualification revision already exists");
  tables.qualifications.put(key, row, row.updated, why);
  return tables.opportunities.put(row.id, row, row.updated, why);
}

function prepare(tables: Tables, row: Opportunity, old?: Opportunity, adapter?: Target) {
  requireThat(!old || !terminal(old.stage, adapter), "Terminal opportunity cannot be changed");
  const details = opportunityDetails(row.details);
  if (old) {
    const prior = opportunityDetails(old.details);
    requireThat(!roleKey(prior) || roleKey(prior) === roleKey(details), "Use a separate opportunity for another role");
    requireThat(!old.contactId || row.contactId === old.contactId, "Opportunity contact cannot change");
    requireThat(old.campaign === row.campaign, "Opportunity campaign cannot change");
  }
  if (details.observedOn === undefined && !fixture(tables, row)) {
    return { ...row, details: parse(S.Json, { ...details, observedOn: asOf(row.updated) }) };
  }
  return row;
}

export function qualify(tables: Tables, product: string, value: unknown, at: number) {
  const data = parse(qualification, value);
  const old = tables.opportunities.find(data.id);
  const { brief } = tables.products.get(product);
  const details = opportunityDetails(data.details);
  const motion = details.motion === "custom" ? details.target : details.motion;
  experimentFor(brief, data.campaign ?? old?.campaign);
  if (data.contactId) tables.contacts.get(data.contactId);
  const candidate = prepare(tables, {
    ...old, ...data, motion, stage: old?.stage ?? "research", updated: at,
    ready: false, revision: (old?.revision ?? 0) + 1, cents: old?.cents ?? 0,
  }, old, brief.target);
  const result = review(tables, product, candidate, at);
  const row = save(tables, { ...candidate, ready: result.ready, provenance: result.provenance }, old, "qualification reviewed");
  return { row, review: result };
}

function current(tables: Tables, product: string, row: Opportunity, at: number, assess?: ReturnType<typeof evidence>["assess"]) {
  const assessment = review(tables, product, row, at, assess);
  const unchanged = row.provenance && fingerprint(assessment.provenance) === fingerprint(row.provenance);
  if (assessment.ready && (!unchanged || !row.ready)) {
    const nextStep = "Requalify this opportunity against the current evidence.";
    return { ...assessment, ready: false, gaps: [nextStep, ...assessment.gaps], nextStep };
  }
  return assessment;
}

export function advance(tables: Tables, product: string, value: unknown, at: number) {
  const input = parse(progress, value);
  const { target } = tables.products.get(product).brief;
  const old = tables.opportunities.get(input.id);
  const { stage, cents = 0 } = input;
  let row = prepare(tables, {
    ...old, details: input.details ?? old.details, updated: at, evidence: input.evidence,
    stage, cents, revision: (old.revision ?? 0) + 1,
  }, old, target);
  const sample = fixture(tables, row);
  requireThat(cents === 0 || (!target && (stage === "won" || stage === "committed")), "Only realized amounts belong on closing milestones");
  const { assess } = evidence(tables, product);
  if (!sample || input.source) {
    const source = stageProof(tables, product, old, input, at);
    requireThat(assess({ id: "milestone", ...source }).supported, "Verify the exact milestone source");
    row = { ...row, milestone: source };
  }
  if (stage !== "lost") {
    if (!input.details) requireThat(current(tables, product, old, at, assess).ready, "Requalify before advancing");
    if (old.milestone) requireThat(assess({ id: "prior", ...parse(proof, old.milestone) }).supported, "Verify the prior milestone");
  }
  const result = review(tables, product, row, at, assess);
  requireThat(target ? targetStep(target, old.stage, stage, result.ready) :
    motionStage(old.motion, old.stage, stage, result.ready, cents), "Invalid or unsupported milestone");
  return save(tables, { ...row, ready: result.ready, provenance: result.provenance }, old, "milestone verified");
}

export function listOpportunities(tables: Tables, product: string, at: number) {
  const { assess } = evidence(tables, product);
  return tables.opportunities.list().map(row => {
    const review = current(tables, product, row, at, assess);
    return { ...row, ready: review.ready, review };
  });
}

export function opportunityBinding(tables: Tables, product: string, input: Intent, at: number) {
  const { brief } = tables.products.get(product);
  const motion = brief.target?.id ?? brief.motion ?? "product";
  const audience = experimentFor(brief, input.campaign, input.channel);
  if (audience && input.contactId) {
    requireThat(tables.contacts.get(input.contactId).segment === audience.id, "Recipient segment does not match the campaign audience");
  }
  const direct = !!input.contactId || input.kind === "message" || input.kind === "reply";
  const row = input.opportunityId ? tables.opportunities.get(input.opportunityId) : undefined;
  const ready = row && current(tables, product, row, at).ready;
  const matched = row && !!input.contactId && row.motion === motion && row.contactId === input.contactId &&
    ((!audience && !row.campaign) || row.campaign === input.campaign);
  requireThat(qualifiedOutreach(motion, direct, !!row, !!ready, !!matched, !!row && terminal(row.stage, brief.target)),
    "Outreach requires a current, qualified opportunity for this contact");
  if (input.kind === "reply" && input.parent) {
    const parent = tables.actions.get(input.parent).packet;
    requireThat(parent.opportunityId === input.opportunityId, "Keep replies tied to the original opportunity");
    requireThat(!audience || parent.campaign === input.campaign, "Keep replies tied to the original campaign");
  }
  return row ? fingerprint(row) : undefined;
}
