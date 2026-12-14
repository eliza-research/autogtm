// spec/engine/index.md, "Story: Discover open roles on a public job board"
// spec/engine/index.md, "Story: Qualify a job, recruiting mandate or compute deal"
import { Schema as S } from "effect";
import { applicationEvidence, applicationExport, applicationReady } from "../gen/engine.ts";
import { evidence } from "./agents.ts";
import { active } from "./authority.ts";
import { day } from "./contacts.ts";
import type { Workspace } from "./engine.ts";
import { jobWatch } from "./job-watch.ts";
import { fingerprint, requireThat } from "./ledger.ts";
import { id, label, type Tables } from "./records.ts";
import { revisionHash } from "./revisions.ts";
import { opportunityDetails } from "./vertical.ts";

const alias = id.check(S.isPattern(/^[a-z][a-z0-9-]{1,63}$/u));
const requirement = label.check(S.isBetweenLength(4, 200));
const experience = S.Struct({
  source: S.String.check(S.isPattern(/^record:[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/u)),
  observedOn: S.String.check(S.isPattern(/^\d{4}-\d{2}-\d{2}$/u)),
  fact: label.check(S.isBetweenLength(12, 320), S.isPattern(/^I(?:\s|['’](?:ve|m|d)\s)/u)),
});
const entry = S.Union([
  S.Struct({ kind: S.Literal("gap"), requirement }),
  S.Struct({ kind: S.Literals(["direct", "transferable"]), requirement,
    topic: label.check(S.isBetweenLength(2, 80)), experience }),
]);
const command = S.Struct({
  watch: id, posting: S.String.check(S.isTrimmed(), S.isBetweenLength(10, 2048)), applicant: alias,
  campaign: S.optionalKey(id), matrix: S.Array(entry).check(S.isBetweenLength(1, 12)),
  preview: S.optionalKey(S.String.check(S.isPattern(/^[a-f0-9]{64}$/u))), reviewer: S.optionalKey(alias),
});
type Request = typeof command.Type;
const decode = S.decodeUnknownOption(command, { onExcessProperty: "error" });
const privateText = /@|%40|https?:|www\.|(?:\d[\s().+-]*){9}|[\p{Cc}\p{Cf}<>]|\b(?:password|passcode|api[ _-]?key|token|secret|social security|passport|birth(?:day)?|dob)\b/iu;
const traits = /\b(?:aged?|years? old|gender|sex|sexual orientation|male|female|woman|man|women|men|nonbinary|transgender|ethnicity|ethnic|race|racial|religio\w*|pregnan\w*|disabilit\w*|disabled|veterans?|nationality|citizenship|marital status)\b/iu;
const fold = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu, " ").trim();
const safe = (value: string) => !privateText.test(value.normalize("NFKC")) && !traits.test(fold(value));
const contains = (value: string, topic: string) => (" " + fold(value) + " ").includes(" " + fold(topic) + " ");

function matrix(tables: Tables, productId: string, input: Request, description: string, now: number) {
  const { assess } = evidence(tables, productId);
  const product = tables.products.get(productId);
  const seen = new Set<string>();
  return input.matrix.map(item => {
    const quote = item.requirement;
    const key = fold(quote);
    const quoted = safe(quote) && !!key && !seen.has(key) && description.includes(quote) && contains(description, quote);
    seen.add(key);
    if (item.kind === "gap") {
      requireThat(applicationEvidence(item.kind, quoted, false, false), "Quote a distinct, exact requirement from the current description");
      return { kind: item.kind, requirement: quote, experience: null, topic: null };
    }
    const { source, observedOn, fact } = item.experience;
    requireThat(product.brief.evidence?.includes(source) && [source, item.topic, fact].every(safe),
      "Use a private brief record and omit contact details, personal attributes and secrets");
    const approval = assess({ id: "experience", url: source, observedOn, claim: fact });
    const attested = approval.supported && approval.origin === "attested" && "reviewer" in approval && approval.reviewer === input.applicant &&
      approval.at !== undefined && approval.at >= (product.revised ?? product.created) && approval.at <= now;
    const anchored = /\p{L}/u.test(item.topic) && !/^(and|or|an|as|of|in|on|to|for|with|the|from|at|is|my|our|we)$/u.test(fold(item.topic))
      && contains(quote, item.topic) && contains(fact, item.topic);
    requireThat(applicationEvidence(item.kind, quoted, anchored, attested),
      "Check the exact posting excerpt, shared topic and applicant's dated attestation for this brief");
    return { kind: item.kind, requirement: quote, experience: item.experience, topic: item.topic, approval: fingerprint(approval) };
  });
}

function draft(title: string, items: ReturnType<typeof matrix>) {
  const examples = items.flatMap(item => item.experience ? [{
    kind: item.kind, requirement: item.requirement, fact: item.experience.fact,
  }] : []);
  const direct = examples.find(item => item.kind === "direct");
  const related = examples.find(item => item.kind === "transferable" && item.fact !== direct?.fact);
  const letter = [
    "Hello hiring team,",
    "I’m interested in the " + title + " role.",
    ...(direct ? ["Your posting mentions “" + direct.requirement + "”. " + direct.fact] : []),
    ...(related ? ["For “" + related.requirement + "”, I can share a related example. " + related.fact] : []),
    "Thank you for considering my application.",
  ].join("\n\n");
  return { subject: title + " application", letter, experienceLines: [...new Set(examples.map(item => item.fact))] };
}

function interview(items: ReturnType<typeof matrix>) {
  return items.map(item => ({
    requirement: item.requirement,
    prompt: item.kind === "gap" ? "Ask how the team uses this skill and what support is available to learn it."
      : item.kind === "transferable" ? "Which part of this example transfers to the role? What would you still need to learn?"
      : "What problem did you address, what did you personally do, and which result can you substantiate?",
    review: item.experience?.source ?? null,
  }));
}

function tracked(tables: Tables, url: string, applyUrl: string, title: string, today: string, campaign?: string) {
  const candidates = tables.opportunities.list().flatMap(row => {
    if (row.motion !== "job") return [];
    const details = opportunityDetails(row.details);
    if (details.motion !== "job" || !details.role || (details.role.url !== url && details.role.applyUrl !== applyUrl)) return [];
    requireThat(!campaign || row.campaign === campaign, "This opening already belongs to another campaign");
    const role = details.role;
    requireThat(row.stage === "research" && !details.application && !details.interview && role.open && role.title === title &&
      role.url === url && (!role.applyUrl || role.applyUrl === applyUrl) && (!role.through || role.through >= today),
    "Review the existing opportunity, changed role or application history before preparing another packet");
    return [row];
  });
  requireThat(candidates.length <= 1, "Review duplicate opportunities before preparing an application");
  const prior = candidates.at(0);
  if (prior) {
    const actions = new Set(tables.actions.list().filter(row => row.packet.opportunityId === prior.id).map(row => row.packet.id));
    requireThat(!tables.results.list().some(row => actions.has(row.actionId) &&
      ["application", "interview", "offer", "hire"].includes(row.event)), "Review the application history for this opportunity");
  }
  return prior;
}

// spec/engine/index.md, "Story: Freeze operations and separate product accounts"
// spec/engine/index.md, "Story: Discover open roles on a public job board"
export async function application(w: Workspace, productId: string, value: unknown) {
  const parsed = decode(value);
  requireThat(parsed._tag === "Some", "Supply one watch, exact posting URL, applicant alias and 1–12 requirements with first-person evidence or gaps");
  const input = parsed.value;
  requireThat(!!input.preview === !!input.reviewer, "Provide the exact preview and applicant reviewer together");
  const tables = w.tables(productId);
  const product = tables.products.get(productId);
  const brief = revisionHash(product.brief, product.revision);
  requireThat(product.brief.motion === "job" && active(tables, productId), "Use an active job-seeker brief");
  const watch = await jobWatch(w, productId, { op: "report", id: input.watch });
  requireThat(watch.op === "report", "Review the current board watch");
  const openings = watch.employers.flatMap(group => group.sources.flatMap(board =>
    board.openings.filter(row => row.url === input.posting).map(job => ({ board, job }))));
  requireThat(openings.length === 1, "Choose one exact open posting from the latest complete watch scan");
  const { board, job } = openings[0];
  // spec/engine/index.md, "Story: Plan a launch from product evidence"
  const selected = await jobWatch(w, productId, { ...job.select, ...(input.campaign ? { campaign: input.campaign } : {}) });
  requireThat(selected.op === "select", "Verify the current job selection");

  const finish = () => {
    const latest = tables.products.get(productId);
    const saved = w.store.collection(productId, "job-watch", S.Json).find(input.watch);
    const now = w.now();
    const today = new Date(now).toISOString().slice(0, 10);
    const observedOn = job.observedAt.slice(0, 10);
    requireThat(revisionHash(latest.brief, latest.revision) === brief && saved && typeof saved === "object" &&
      "revision" in saved && saved.revision === watch.revision && observedOn === today, "Brief or observation changed. Refresh the watch.");
    const heading = [job.title, job.department, job.location].filter(Boolean).join(" · ") + " · ";
    requireThat(job.fact.startsWith(heading) && [job.fact, board.employer, job.title].every(safe),
      "Use a posting with a public role description free of sensitive details");
    const items = matrix(tables, productId, input, job.fact.slice(heading.length), now);
    const facts = items.flatMap(item => item.experience ? [item.experience] : []);
    const prior = tracked(tables, job.url, job.applyUrl, job.title, today, selected.campaign);
    const ready = applicationReady(latest.brief.motion === "job", active(tables, productId), openings.length,
      board.status === "current" && board.last.complete && selected.digest === job.digest, facts.length);
    requireThat(ready, "Review an active opening and supply at least one approved example");
    const materials = items.find(item => item.kind === "direct")?.experience ?? facts[0];
    const proposed = selected.opportunity;
    requireThat(!selected.existingId || prior?.id === selected.existingId, "Verify the existing opportunity before proceeding");
    const opportunity = !prior && proposed ? { ...proposed, details: { ...proposed.details, materials } } : null;
    const existingId = prior?.id ?? null;
    const packet = {
      ...(selected.campaign ? { campaign: selected.campaign } : {}),
      purpose: "Private editable draft. No submission, contact or application receipt.",
      simulated: w.simulated,
      role: { title: job.title, employerLabel: board.employer, provider: board.provider, posting: job.url,
        applyUrl: job.applyUrl, observedAt: job.observedAt, watch: watch.id, revision: watch.revision, digest: job.digest },
      basis: "Selected excerpts only. Examples and relevance labels come from the applicant. Read the full posting before use.",
      matrix: items,
      gaps: items.flatMap(item => item.kind === "direct" ? [] : [{
        requirement: item.requirement, missing: item.kind === "gap" ? "No example supplied" : "No direct example supplied",
      }]),
      draft: draft(job.title, items),
      interview: interview(items),
      nextCheck: {
        on: new Date(now + day).toISOString().slice(0, 10), command: "job-watch", input: { op: "report", id: watch.id },
        beforeUse: "Check the official posting, employer, deadline and submission instructions yourself. Share only verified draft passages.",
        next: "Refresh the board before reuse. Keep any actual submission receipt separately. Never send this private evidence packet.",
      },
    };
    const preview = fingerprint({ productId, brief, applicant: input.applicant, packet, opportunity, prior: prior && fingerprint(prior) });
    const acknowledged = applicationExport(ready, input.reviewer === input.applicant, input.preview === preview);
    requireThat(!input.preview || acknowledged, "The applicant must acknowledge this exact current preview");
    return { op: acknowledged ? "acknowledged" as const : "preview" as const,
      preview, acknowledged, packet, opportunity, existingId };
  };
  return w.store.db.isTransaction ? finish() : w.store.transaction(finish);
}
