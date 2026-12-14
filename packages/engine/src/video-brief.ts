// spec/engine/index.md, "Story: Produce and track marketing videos"
import { closeSync, mkdirSync, openSync, readFileSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { Schema as S } from "effect";
import { freshObservation, videoBriefAllowed } from "../gen/engine.ts";
import { queue } from "./agents.ts";
import { active } from "./authority.ts";
import { day, links } from "./contacts.ts";
import { versions } from "./cutdown.ts";
import { brief } from "./effectcraft-scene.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { id, label, text, type Tables } from "./records.ts";
import { revisionHash } from "./revisions.ts";
import { experimentFor } from "./targets.ts";

const { title, copy, cta, aspect, duration, colors, fps } = brief.fields;
const preset = S.Struct({ aspect: S.requiredKey(aspect), duration: S.requiredKey(duration) });
const guide = S.Struct({
  deliverables: S.Record(id, S.NonEmptyArray(id)), platforms: S.Record(id, preset),
  invitations: S.NonEmptyArray(label), review: S.NonEmptyArray(label), usage: S.NonEmptyArray(text), exampleStoryboard: text,
});
const resource = new URL("../../../resources/video-brief.json", import.meta.url);
const settings = parse(S.fromJsonString(guide), readFileSync(resource, "utf8"));
const platforms = new Map(Object.entries(settings.platforms));
const deliverables = new Map(Object.entries(settings.deliverables));
const cut = S.Struct({
  id, channel: id, hook: title, claim: S.optionalKey(copy), cta: S.optionalKey(cta), aspect, duration,
});
const request = S.Struct({
  taskId: id, deliverable: id, campaign: id, brand: label.check(S.isMaxLength(30)), colors, fps,
  claim: copy, cta, variants: S.Array(cut).check(S.isBetweenLength(1, 12)),
  preview: S.optionalKey(id.check(S.isPattern(/^[a-f0-9]{64}$/u))), reviewer: S.optionalKey(label),
});
const decode = S.decodeUnknownOption(request, { onExcessProperty: "error" });
type Selection = Omit<typeof request.Type, "preview" | "reviewer">;
type Source = ReturnType<typeof queue>["tasks"][number]["provenance"][number];

const fold = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
const sensitive = /@|%40|\[at\]|\(at\)|\bat \S+ dot\b|(?:\p{N}[\s().+-]*){7}|[\p{Cf}\p{Cs}]|\b(?:record\s*:|file\s*:|mailto\s*:|password|secret|api[ _-]?key|bearer|token|credential|authorization|confidential|private|sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|AKIA[A-Z0-9]{16})|[\w-]{40}/iu;
const declined = /\b(?:declin(?:e|ed)|rejected|refused|vetoed|not (?:approved|cleared|authorized)|no permission|rights denied|(?:do not|cannot|can['’]t) (?:use|produce|proceed|publish|verify|approve))\b/iu;
const promotion = /[\p{N}\p{Sc}%]|\b(?:best|only|guaranteed?|free|proven|fastest|cheapest|unlimited|doubles?|triples?|awards?|endorsed|ranked)\b/iu;
const words = (s: string) => fold(s).replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();

function clean(value: string) {
  const normalized = value.normalize("NFKC");
  return /\p{L}/u.test(normalized) && !sensitive.test(normalized) && !links(normalized).length &&
    !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>/\\{}[\]]| {2}|(?:^|\s)(?:https?|data|javascript):/iu.test(normalized);
}

function publicHost(value: string) {
  const url = URL.parse(value);
  const local = /(?:^|\.)(?:localhost|local|localdomain|internal|lan|home|corp|intranet|private|onion|invalid|arpa|localtest\.me|lvh\.me|nip\.io|sslip\.io)$/u;
  requireThat(url && /^https:\/\/[a-z0-9.-]+(?:\/[\w./-]*)?$/iu.test(value) &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/u.test(url.hostname) &&
    !local.test(url.hostname) && !sensitive.test(value) &&
    !/(?:^|[/._-])(?:admin|accounts?|auth|login|oauth|session|signin|reset|unsubscribe)(?:$|[/._-])/iu.test(value),
  "Video evidence needs a public HTTPS source without private paths or parameters");
  return url.hostname;
}

function citations(sources: readonly Source[], host: string, at: number) {
  return sources.map(source => {
    const firstParty = publicHost(source.url) === host;
    requireThat(source.supported && !sensitive.test(fold(source.claim)) &&
      freshObservation(Date.parse(source.observedOn), at, 30 * day), "Refresh private, stale or unsupported video evidence");
    return {
      firstParty, origin: source.origin, observedOn: source.observedOn,
      capture: "capture" in source ? source.capture : undefined,
      urlHash: fingerprint(source.url), claimHash: fingerprint(source.claim), sourceHash: fingerprint(source),
    };
  });
}

function excerpt(lines: readonly string[], role: string, value: string) {
  requireThat(clean(value), "Use plain public video text without links, private details or markup");
  const index = lines.findIndex(line => {
    const content = line.trim().replace(/^(?:[-*•]|\d+[.)])\s+/u, "")
      .replace(/^\[?\d{1,2}:\d{2}(?:\s*[-–]\s*\d{1,2}:\d{2})?\]?\s+/u, "");
    const prefix = /^(hook|claim|cta):\s+/iu.exec(content);
    if (prefix && prefix[1].toLowerCase() !== role) return false;
    const authored = content.slice(prefix?.[0].length ?? 0);
    return authored === value || authored.split(/(?<=[.!?])\s+/u).includes(value);
  });
  requireThat(index >= 0, "Select an exact authored " + role + " line from this deliverable");
  return { line: index + 1, hash: fingerprint(value) };
}

function captions(hook: string, claim: string, action: string, seconds: number) {
  const middle = Math.floor(claim.length / 2);
  const spaces = [...claim.matchAll(/ /gu)].map(match => match.index).filter(i => i <= 72 && claim.length - i - 1 <= 72);
  const split = spaces.sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))[0];
  requireThat(claim.length <= 72 || split !== undefined, "Choose a claim that fits two caption lines");
  const body = claim.length <= 72 ? [claim] : [claim.slice(0, split), claim.slice(split + 1)];
  const lines = [hook, ...body, action];
  const weights = lines.map(line => Math.max(line.length, 18));
  const size = weights.reduce((sum, weight) => sum + weight, 0);
  let consumed = 0;
  let end = 0;
  return lines.map((text, index) => {
    const start = end;
    consumed += weights[index];
    end = Math.round(seconds * consumed / size * 1000) / 1000;
    return { start, end, text };
  });
}

// spec/engine/index.md, "Story: Plan a launch from product evidence"
function prepare(tables: Tables, productId: string, choice: Selection, at: number) {
  const product = tables.products.get(productId);
  const { taskId, deliverable, campaign, brand } = choice;
  const task = queue(tables, productId, at).tasks.find(row => row.id === taskId);
  requireThat(task?.status === "ready" && task.report?.status === "ready" && task.revision,
    "Select a completed, current sourced task for this brief");
  const audience = experimentFor(product.brief, campaign, task.channel ?? undefined);
  requireThat(task.audienceId === audience?.id && task.campaign === audience?.campaign, "Choose a task from this audience campaign");
  const skill = audience ? taskId.slice(audience.id.length + 1) : taskId;
  const { report } = task;
  const item = report.deliverables.find(row => row.name === deliverable);
  requireThat(item && deliverables.get(skill)?.includes(deliverable), "Choose a creative deliverable from the selected task");
  const material = [report.nextStep, ...report.gaps, ...report.deliverables.map(row => row.content)];
  requireThat(!material.some(value => declined.test(fold(value))), "The task declined this work");
  requireThat(!material.some(value => sensitive.test(fold(value))) && report.gaps.every(clean) &&
    [productId, campaign, ...choice.variants.map(row => row.id)].every(key => !sensitive.test(key) && !links(key).length),
  "Remove private details from the task and video identifiers");
  const host = publicHost(product.brief.url);
  const sources = citations(task.provenance, host, at);
  const evidence = sources.filter((_, i) => item.sourceIds.includes(task.provenance[i].id));
  const proof = new Map<string, string>();
  const external: string[] = [];
  for (const [i, source] of task.provenance.entries()) {
    if (!sources[i].firstParty) external.push(words(source.claim));
    else if (item.sourceIds.includes(source.id)) proof.set(source.claim, sources[i].sourceHash);
  }
  const original = (value: string) => {
    const phrase = words(value);
    return !external.some(other => other && (other.includes(phrase) || phrase.includes(other)));
  };
  requireThat(report.gaps.every(original), "Keep third-party text out of task gaps");
  const lines = item.content.split(/\r\n?|\n/u);
  requireThat(clean(brand) && fold(brand) === fold(product.brief.name), "Use the current product name for the brand");
  const claimLine = (value: string) => {
    const line = excerpt(lines, "claim", value);
    const fact = proof.get(value);
    requireThat(fact && original(value), "Each claim must match a cited first-party fact exactly");
    return { ...line, sourceHash: fact };
  };
  const creativeLine = (role: string, value: string) => {
    const line = excerpt(lines, role, value);
    requireThat(original(value), "Choose original wording, free of third-party excerpts");
    const phrase = words(value);
    const invitation = settings.invitations.some(verb => phrase === verb || phrase.startsWith(verb + " "));
    const prompt = invitation || (role === "hook" && value.endsWith("?"));
    requireThat(proof.has(value) || (prompt && !/[.!?]\s/u.test(value) && !promotion.test(fold(value))),
      "Choose a question or invitation and keep factual statements in verified copy");
    return line;
  };
  const commonClaim = claimLine(choice.claim);
  const commonCta = creativeLine("cta", choice.cta);
  const scripts = choice.variants.map(variant => {
    const { id, channel, hook, claim = choice.claim, cta = choice.cta } = variant;
    experimentFor(product.brief, campaign, channel);
    const defaults = platforms.get(channel);
    requireThat(defaults, "Choose a video platform");
    const { aspect = defaults.aspect, duration = defaults.duration } = variant;
    const excerpts = {
      hook: creativeLine("hook", hook),
      claim: variant.claim ? claimLine(claim) : commonClaim,
      cta: variant.cta ? creativeLine("cta", cta) : commonCta,
    };
    requireThat(new Set([hook, claim, cta].map(fold)).size === 3, "Choose separate hook, claim and CTA lines");
    return { id, channel, aspect, duration, hook, claim, cta, excerpts, captions: captions(hook, claim, cta, duration) };
  });
  const variants = scripts.map(({ id, channel, aspect, duration, hook, claim, cta, captions }) =>
    ({ id, channel, aspect, duration, hook, copy: claim, cta, captions }));
  const base = {
    title: variants[0].hook, copy: choice.claim, cta: choice.cta, brand, aspect: variants[0].aspect,
    ...(choice.colors && { colors: choice.colors }), ...(choice.fps && { fps: choice.fps }),
  };
  const versionsInput = { productId, campaign, brief: base, variants };
  const batch = versions(versionsInput);
  const provenance = {
    briefHash: revisionHash(product.brief, product.revision), planVersion: task.planVersion,
    taskId, revision: task.revision, deliverable, deliverableHash: fingerprint(item), evidence,
    selectionHash: fingerprint(choice), captionHashes: batch.versions.map(row => fingerprint(row.vtt)),
  };
  const result = {
    productId, simulated: tables.mode.get("clock").simulated, day: new Date(at).toISOString().slice(0, 10), provenance,
    scripts, gaps: report.gaps, review: settings.review, versionsInput, manifest: batch.manifest,
  };
  return { result, batch, current: task.planVersion === product.version, sourced: evidence.length === item.sourceIds.length && evidence.length > 0 };
}

type Receipt = ReturnType<typeof prepare>["result"] & { preview: string; reviewer: string };

function writeProjects(out: string, batch: ReturnType<typeof versions>, receipt: Receipt) {
  requireThat(/^(?:\/|\.\/)?(?:[\w.][\w. -]*\/)*[\w][\w. -]*$/u.test(out) && !out.split("/").includes(".."),
    "Specify a fresh local --out directory");
  const directory = resolve(out);
  requireThat(realpathSync(dirname(directory)) === dirname(directory), "Choose a local directory without symlinks");
  mkdirSync(directory, { mode: 0o700 });
  const files: string[] = [];
  function save(name: string, contents: string) {
    const file = join(directory, name);
    const fd = openSync(file, "wx", 0o600);
    try {
      files.push(file);
      writeFileSync(fd, contents);
    } finally { closeSync(fd); }
  }
  try {
    for (const clip of batch.versions) {
      requireThat(clip.vtt && clip.vttFile, "Missing timed captions");
      save(clip.projectFile, JSON.stringify(clip.project));
      save(clip.vttFile, clip.vtt);
    }
    save("versions.json", JSON.stringify(receipt.versionsInput, null, 2));
    save("review.json", JSON.stringify(receipt, null, 2));
    save("manifest.json", JSON.stringify(batch.manifest, null, 2));
    return directory;
  } catch (error) {
    for (const file of files) unlinkSync(file);
    rmdirSync(directory);
    throw error;
  }
}

export function videoBrief(w: Workspace, productId: string, value: unknown, out?: string) {
  const decoded = decode(value);
  requireThat(decoded._tag === "Some", "Specify one video brief with 1–12 cuts and only supported fields");
  const { preview: expected, reviewer, ...choice } = decoded.value;
  requireThat(out !== undefined || (!expected && !reviewer), "Use --out only with the reviewed preview and reviewer");
  requireThat(!reviewer || clean(reviewer), "Use a public reviewer label");
  return w.store.transaction(() => {
    const tables = w.tables(productId);
    const operating = active(tables, productId);
    requireThat(operating, "Workspace or product paused");
    const { result, batch, current, sourced } = prepare(tables, productId, choice, w.now());
    const preview = fingerprint(result);
    const hooks = new Set(result.scripts.map(row => fold(row.hook)));
    requireThat(videoBriefAllowed(operating, current, sourced, result.scripts.length, hooks.size,
      out !== undefined, !!reviewer, expected === preview),
    "Choose distinct hooks from current evidence and return the exact preview with a reviewer to create projects");
    if (out === undefined) return { ...result, preview, created: 0 };
    requireThat(reviewer, "Name the reviewer of this script");
    const receipt = { ...result, preview, reviewer };
    const directory = writeProjects(out, batch, receipt);
    return { ...receipt, directory, created: batch.versions.length };
  });
}
