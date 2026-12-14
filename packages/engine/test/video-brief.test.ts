// spec/engine/index.md, "Story: Produce and track marketing videos"
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema as S } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { day } from "../src/contacts.ts";
import { versions } from "../src/cutdown.ts";
import { readVideo } from "../src/effectcraft-format.ts";
import { editVideo } from "../src/effectcraft.ts";
import { Workspace } from "../src/engine.ts";
import { fingerprint, parse } from "../src/ledger.ts";
import { brief, type Experiment } from "../src/records.ts";
import { planLaunch, type TaskReport } from "../src/strategy.ts";
import { videoBrief } from "../src/video-brief.ts";

const file = (path: string) => readFileSync(new URL("../../../" + path, import.meta.url), "utf8");
const product = S.fromJsonString(S.Struct({ brief }));
const guide = S.fromJsonString(S.Struct({ exampleStoryboard: S.String }));
const field = S.decodeUnknownSync(product)(file("examples/launch/product.json")).brief;
const { exampleStoryboard } = S.decodeUnknownSync(guide)(file("resources/video-brief.json"));
const example = parse(S.fromJsonString(S.JsonObject), file("examples/video/brief.json"));
const json = S.fromJsonString(S.Json);
const previewField = S.Struct({ preview: S.String });
const reviewer = "studio-editor";
const first = { id: "morning", channel: "tiktok", hook: "What do you hear at dawn?" };
const selection = {
  campaign: "walks", taskId: "prepare-video", deliverable: "timed-storyboard",
  brand: field.name, claim: field.description, cta: "Listen & explore", variants: [first],
};
const story = [first.hook, selection.claim, selection.cta].join("\n");
const gap = "Check the final sound mix.";
type Source = TaskReport["sources"][number];

function setup(audiences?: Experiment[]) {
  const w = new Workspace(":memory:");
  onTestFinished(() => w.close());
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "autogtm-brief-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, "cuts");
  const { product } = w.create({ brief: { ...field, channels: ["video"], evidence: ["record:internal"], ...(audiences && { audiences }) } });
  const run = (name: string, input: unknown = {}) => w.run(field.id, name, input);
  const apply = (input: unknown = selection, destination?: string) => videoBrief(w, field.id, input, destination);
  run("advance", { milliseconds: 0 });
  const supplied = { id: "offer", url: field.url, claim: field.description, observedOn: new Date(product.created).toISOString().slice(0, 10) };
  function complete(content = story, sources: Source[] = [supplied], gaps = [gap], status: TaskReport["status"] = "ready") {
    for (const step of planLaunch(w.tables(field.id).products.get(field.id).brief)) {
      const lease = w.claim(field.id, { taskId: step.id, agent: "studio-writer" });
      const target = step.channel === "video";
      const citations = target ? sources : [supplied];
      const report: TaskReport = {
        status: target ? status : "ready", gaps: target ? gaps : [], nextStep: "Review with the editor.",
        sources: citations, deliverables: lease.deliverables.map(name => ({
          name, sourceIds: citations.map(row => row.id),
          content: target && name === selection.deliverable ? content : "Check the rights register.",
        })),
      };
      const result = run("report", { taskId: lease.taskId, token: lease.token, report });
      if (target) return result;
      expect(result).toMatchObject({ report: { status: "ready" } });
    }
    throw new Error("Video assignment missing");
  }
  return { w, dir, out, run, apply, supplied, complete };
}

it("previews the example with exact line and evidence hashes, then reopens every reviewed cut without changing the ledger", () => {
  const { w, dir, out, run, apply, complete } = setup();
  expect(complete(exampleStoryboard)).toMatchObject({ report: { status: "ready" } });
  const before = w.store.verify();
  const plan = apply(example);
  expect(plan).toMatchObject({
    created: 0, simulated: true, gaps: [gap],
    provenance: { taskId: selection.taskId, deliverable: selection.deliverable,
      evidence: [{ origin: "supplied", claimHash: fingerprint(field.description), urlHash: fingerprint(field.url) }] },
    manifest: { productId: field.id, campaign: "market-walks", versions: [
      { id: "ear", aspect: "9:16", duration: 10 }, { id: "voices", aspect: "4:5", cta: "Meet the market" },
      { id: "route", aspect: "16:9", duration: 16 },
    ] },
  });
  expect(plan.scripts[0].excerpts).toMatchObject({
    hook: { line: 1, hash: fingerprint("Can you find the market by ear?") }, claim: { line: 4 }, cta: { line: 5 },
  });
  expect(plan.scripts[1].excerpts.cta.line).toBe(6);
  expect(plan.preview).toMatch(/^[a-f0-9]{64}$/u);
  expect(JSON.stringify(plan)).not.toMatch(/record:|https:|studio-writer|rights register|Review with the editor/u);
  expect(readdirSync(dir)).toEqual([]);
  expect(w.store.verify()).toEqual(before);
  const reviewed = { ...example, reviewer, preview: plan.preview };
  expect(apply(reviewed, out)).toMatchObject({ created: 3, directory: out, preview: plan.preview, reviewer });
  const read = (name: string) => readFileSync(join(out, name), "utf8");
  expect(parse(json, read("review.json"))).toMatchObject({ reviewer, preview: plan.preview, scripts: plan.scripts });
  expect(parse(json, read("manifest.json"))).toEqual(plan.manifest);
  const inputs = parse(json, read("versions.json"));
  expect(inputs).toEqual(plan.versionsInput);
  expect(versions(inputs).manifest).toEqual(plan.manifest);
  for (const [i, entry] of plan.manifest.versions.entries()) {
    const saved = parse(json, read(entry.projectFile));
    const script = plan.scripts[i];
    const { input } = readVideo(saved);
    expect(fingerprint(saved)).toBe(entry.projectFingerprint);
    expect(input).toMatchObject({ brand: "FIELD NOTES", title: script.hook, copy: field.description,
      cta: script.cta, aspect: script.aspect, captions: script.captions });
    expect(input.captions.map(row => row.text).join(" ")).toBe([script.hook, script.claim, script.cta].join(" "));
    expect(input.captions[0].start).toBe(0);
    expect(input.captions.at(-1)?.end).toBe(entry.duration);
    const vtt = read(entry.id + ".vtt");
    expect(vtt).toContain("WEBVTT\n\n00:00:00.000 -->");
    expect(vtt).toContain(script.hook);
    expect(fingerprint(vtt)).toBe(plan.provenance.captionHashes[i]);
    const edit = editVideo({ project: saved, changes: { cta: "Take a walk" } });
    expect(readVideo(edit).input.cta).toBe("Take a walk");
    expect(fingerprint(edit)).not.toBe(entry.projectFingerprint);
  }
  const names = readdirSync(out);
  expect(names).toHaveLength(9);
  expect(names.every(name => (statSync(join(out, name)).mode & 0o077) === 0)).toBe(true);
  expect(() => apply(reviewed, out)).toThrow(/EEXIST/u);
  expect(readdirSync(out)).toEqual(names);
  expect(run("status")).toMatchObject({ actions: [], media: [], creative: [] });
  expect(w.store.verify()).toEqual(before);
});

// spec/engine/index.md, "Story: Plan a launch from product evidence"
it("binds a reviewed storyboard to its audience when another campaign uses the same video channel", () => {
  const { apply, complete, out } = setup(["local.walkers", "visitors"].map<Experiment>(id => ({
    id, campaign:"pilot-" + id.replace(".", "-"), audience:id, hypothesis:"Offer a preview", channels:["video"], successMetric:"activation",
  })));
  expect(complete()).toMatchObject({ report:{ status:"ready" } });
  const choice = { ...selection, taskId:"local.walkers.prepare-video", campaign:"pilot-local-walkers",
    variants:[{ ...first, channel:"video" }] };
  expect(() => apply({ ...choice, variants:[first] })).toThrow(/channel/u);
  const plan = apply(choice);
  expect(plan).toMatchObject({ provenance:{ taskId:choice.taskId }, manifest:{ campaign:choice.campaign }, created:0 });
  expect(() => apply({ ...choice, campaign:"pilot-visitors" })).toThrow("audience campaign");
  expect(() => apply({ ...choice, deliverable:"render-and-rights-checks" })).toThrow("creative deliverable");
  const reviewed = { ...choice, preview:plan.preview, reviewer };
  expect(() => apply({ ...reviewed, campaign:"pilot-visitors" }, out)).toThrow("audience campaign");
  expect(existsSync(out)).toBe(false);
  expect(apply(reviewed, out)).toMatchObject({ created:1, provenance:{ taskId:choice.taskId } });
});

it("accepts twelve distinct authored hooks and rejects a thirteenth, duplicates, unsourced edits and arbitrary overrides", () => {
  const { apply, complete } = setup();
  const sounds = ["bread", "fruit", "bells", "coffee", "carts", "steps", "rain", "music", "lunch", "tea", "chimes", "laughter", "dinner"];
  const variants = sounds.map(sound => ({ ...first, id: sound, hook: "Can you hear " + sound + "?" }));
  const invented = "Every tour doubles sales.";
  complete([story, ...variants.map(row => "- " + row.hook), invented, "Get 50% off", "Try it for free"].join("\n"));
  const dozen = apply({ ...selection, variants: variants.slice(0, 12) });
  expect(dozen.scripts).toHaveLength(12);
  expect(new Set(dozen.manifest.versions.map(row => row.projectFingerprint)).size).toBe(12);
  for (const changes of [
    { variants: [] }, { variants }, { variants: [first, { ...first, id: "other" }] },
    { variants: [first, { ...variants[0], id: first.id }] }, { deliverable: "render-and-rights-checks" },
    { taskId: "evidence", deliverable: "product-facts" }, { claim: invented }, { cta: "Try it for free" },
    { brand: "Unrelated brand" }, { media: "custom.mp4" }, { reviewer }, { approved: true }, { out: "from-data" },
  ]) expect(() => apply({ ...selection, ...changes })).toThrow();
  for (const changes of [
    { id: "../escape" }, { id: "nul" }, { channel: "mail" }, { hook: "hear at dawn?" }, { hook: "Get 50% off" },
    { hook: invented }, { hook: "A new angle" }, { hook: "Check the rights register." }, { hook: "What do you hear at dawn?\u202e" },
    { claim: invented }, { cta: "Unwritten" }, { duration: 0 }, { aspect: "3:2" }, { captions: [] },
  ]) expect(() => apply({ ...selection, variants: [{ ...first, ...changes }] })).toThrow();
});

it("requires a fresh matched review and a new local path outside the JSON input", () => {
  const { w, dir, out, apply, run, complete } = setup();
  complete();
  const { preview } = apply();
  const reviewed = { ...selection, preview, reviewer };
  const before = w.store.verify();
  expect(() => apply(reviewed)).toThrow(/out/u);
  for (const request of [
    selection, { ...selection, preview }, { ...selection, reviewer }, { ...reviewed, reviewer: " " },
    { ...reviewed, preview: "0".repeat(64) }, { ...reviewed, campaign: "other" },
    { ...reviewed, colors: { accent: "#abcdef" } }, { ...reviewed, variants: [{ ...first, duration: 11 }] },
  ]) expect(() => apply(request, out)).toThrow();
  expect(() => apply(reviewed, dir + "/../outside")).toThrow(/local/u);
  expect(readdirSync(dir)).toEqual([]);
  const link = join(dir, "link");
  symlinkSync(dir, link, "dir");
  expect(() => apply(reviewed, join(link, "cuts"))).toThrow(/symlink/u);
  expect(w.store.verify()).toEqual(before);
  run("pause", { reason: "Script review" });
  expect(() => apply()).toThrow(/paused/u);
  expect(() => apply(reviewed, out)).toThrow(/paused/u);
  run("resume", { reason: "Check again" });
  run("lockdown", { reviewer, reason: "Suspend production" });
  expect(() => apply(reviewed, out)).toThrow(/paused/u);
  run("unlock", { reviewer, reason: "Resume" });
  run("advance", { milliseconds: day });
  expect(() => apply(reviewed, out)).toThrow(/preview/u);
  expect(apply().preview).not.toBe(preview);
  run("advance", { milliseconds: 29 * day });
  expect(() => apply()).toThrow(/stale/u);
  expect(existsSync(out)).toBe(false);
});

it("won't carry a previous review across a revised brief even with the same authored copy", () => {
  const { w, out, apply, run, complete } = setup();
  complete();
  const old = apply();
  const prior = w.tables(field.id).products.get(field.id).brief;
  const change = { brief: { ...prior, audience: "Independent market visitors" }, reason: "Narrow the audience" };
  const { preview } = S.decodeUnknownSync(previewField)(run("brief-review", change));
  run("brief-review", { ...change, preview, reviewer });
  expect(() => apply()).toThrow(/current/u);
  complete();
  expect(apply().provenance.briefHash).not.toBe(old.provenance.briefHash);
  expect(() => apply({ ...selection, preview: old.preview, reviewer }, out)).toThrow(/preview/u);
  expect(existsSync(out)).toBe(false);
});

it("refuses unfinished, declined and privately sourced material even when the lines match", () => {
  const { apply, complete, supplied } = setup();
  expect(() => apply()).toThrow(/completed/u);
  expect(complete(story, [supplied], ["Declined"], "blocked")).toMatchObject({ report: { status: "blocked" } });
  expect(() => apply()).toThrow(/completed/u);
  for (const bad of [
    { gaps: ["The producer declined this work."] }, { gaps: ["Rights not cleared."] },
    { gaps: ["Contact editor@field.example"] }, { text: story + "\nCall 555 123 4567" },
    { text: story + "\nNote\u200bhidden" }, { text: story + "\nCopy record:internal", url: "record:internal" },
    { url: "record:internal" }, { url: "https://127.0.0.1/notes" },
  ]) {
    const other = setup();
    const sources = [other.supplied];
    if (bad.url) {
      const reference = { url: bad.url, observedOn: other.supplied.observedOn, claim: "Studio notes" };
      other.run("attest", { ...reference, reviewer, note: "Studio reference" });
      sources.push({ id: "notes", ...reference });
    }
    expect(other.complete(bad.text, sources, bad.gaps)).toMatchObject({ report: { status: "ready" } });
    expect(() => other.apply()).toThrow(/private|declined|public/u);
  }
});

it("holds invented and copied third-party material even if a ready report mentions it", () => {
  const { apply, complete, run, supplied } = setup();
  const other = { url: "https://publication.example/walks", observedOn: supplied.observedOn, claim: "An editor's favorite walk" };
  run("attest", { ...other, reviewer, note: "Read the article" });
  const article = { id: "press", ...other };
  expect(complete(story + "\n" + other.claim + "\n" + other.claim + "?", [supplied, article]))
    .toMatchObject({ report: { status: "ready" } });
  expect(() => apply({ ...selection, claim: other.claim })).toThrow(/first-party/u);
  expect(() => apply({ ...selection, variants: [{ ...first, hook: other.claim }] })).toThrow(/third-party/u);
  expect(() => apply({ ...selection, variants: [{ ...first, hook: other.claim + "?" }] })).toThrow(/third-party/u);
  expect(JSON.stringify(apply())).not.toContain(other.claim);
  const another = setup();
  expect(another.complete(story, [{ ...supplied, url: "https://unverified.example/" }])).toMatchObject({ report: { status: "blocked" } });
  expect(() => another.apply()).toThrow(/current/u);
});

it("binds an alternate claim to the exact attestation and rechecks it before writing", () => {
  const { apply, complete, out, run, supplied } = setup();
  const fact = { url: field.url + "walks", observedOn: supplied.observedOn, claim: "Follow the market trail." };
  run("attest", { ...fact, reviewer, note: "Verified on the route card" });
  const hook = "Want a closer look?";
  complete(story + "\n[00:00–00:02] " + hook + " " + fact.claim, [supplied, { id: "route", ...fact }]);
  const request = { ...selection, variants: [first, { id: "trail", channel: "youtube", hook, claim: fact.claim }] };
  const plan = apply(request);
  expect(plan.scripts[1]).toMatchObject({ claim: fact.claim, excerpts: { claim: { line: 4 } } });
  expect(plan.provenance.evidence[1]).toMatchObject({ origin: "attested", sourceHash: plan.scripts[1].excerpts.claim.sourceHash });
  run("attest", { ...fact, reviewer, note: "Updated verification" });
  expect(() => apply({ ...request, preview: plan.preview, reviewer }, out)).toThrow(/preview/u);
  expect(existsSync(out)).toBe(false);
  const next = apply(request);
  expect(next.preview).not.toBe(plan.preview);
  expect(apply({ ...request, preview: next.preview, reviewer }, out)).toMatchObject({ created: 2 });
  expect(readFileSync(join(out, "trail.vtt"), "utf8")).toContain("Listen &amp; explore");
});

it("rechecks an observed fact after offline research changes and never exports a lost claim", { timeout: 60_000 }, async () => {
  const { w, out, complete, supplied, apply } = setup();
  const url = field.url + "walks";
  const [capture] = await w.research(field.id, { url, html: "<p>" + supplied.claim + "</p>" });
  expect(capture).toMatchObject({ usable: true, origin: "document", facts: [supplied.claim] });
  complete(story, [{ ...supplied, url }]);
  const plan = apply();
  expect(plan.provenance.evidence[0]).toMatchObject({ origin: "observed", capture: "document" });
  await w.research(field.id, { url, html: "<p>Walks have ended.</p>" });
  expect(() => apply({ ...selection, reviewer, preview: plan.preview }, out)).toThrow(/current/u);
  expect(existsSync(out)).toBe(false);
});
