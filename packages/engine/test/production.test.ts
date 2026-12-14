// spec/engine/index.md, "Story: Produce and track marketing videos"
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Schema as S } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { mixVideo } from "../src/audio.ts";
import { day } from "../src/contacts.ts";
import { readVideo } from "../src/effectcraft-format.ts";
import { editVideo, renderVideo } from "../src/effectcraft.ts";
import { Workspace } from "../src/engine.ts";
import { fingerprint, parse } from "../src/ledger.ts";
import { produceVideo } from "../src/production.ts";
import { planLaunch } from "../src/strategy.ts";

const run = promisify(execFile);
const hash = (content: Buffer) => createHash("sha256").update(content).digest("hex");
const file = (path: string) => parse(S.fromJsonString(S.JsonObject), readFileSync(path, "utf8"));
const sample = file(join(import.meta.dirname, "../../../examples/video/production.json"));
const brief = {
  id: "walk", name: "Field Notes", description: "Listen to market stories along a self-guided walk.",
  url: "https://walk.example/", audience: "Local visitors", markets: ["Queens"], channels: ["video"], goals: ["Book a walk"],
};
const reviewer = "studio-editor";
const short = {
  id: "short", description: "A one-second animated invitation.",
  brief: { title: "The market", copy: "A sound walk.", cta: "Explore", duration: 1,
    captions: [{ text: "Listen & explore", start: 0, end: 1 }] },
};

function setup() {
  const w = new Workspace(":memory:");
  onTestFinished(() => w.close());
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "production-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, "preview-cut");
  w.create({ brief });
  w.run(brief.id, "advance", { milliseconds: 0 });
  const produce = (input: unknown, dest = out) => produceVideo(w, brief.id, input, dest);
  return { w, dir, out, produce, tables: w.tables(brief.id) };
}

it("reviews the source-free example without writes, then binds the exact scored edit and pending asset", async () => {
  const { w, dir, out, tables, produce } = setup();
  const before = w.store.verify();
  const draft = await produce(sample);
  if (draft.created) throw new Error("Unexpected render");
  const { preview, project, vtt, plan } = draft;
  expect(fingerprint(plan)).toBe(preview);
  expect(plan).toMatchObject({ simulated: true, edit: { frames: 240, duration: 8, width: 720, height: 1280 },
    audio: { sources: [{ source: "daybreak", rate: 48000 }] } });
  expect(readVideo(project).input.brand).toBe(brief.name);
  expect(vtt).toContain("00:00:06.500 --> 00:00:08.000");
  expect(readdirSync(dir)).toEqual([]);
  expect(w.store.verify()).toEqual(before);
  const reviewed = { ...sample, preview, reviewer };
  const result = await produce(reviewed);
  if (!result.created) throw new Error("Expected a new asset");
  const { asset, manifest, manifestHash } = result;
  const bytes = (name: string) => readFileSync(join(out, name));
  expect(readdirSync(dir)).toEqual(["preview-cut"]);
  expect(statSync(out).mode & 0o077).toBe(0);
  expect(file(join(out, "edit.ecproj"))).toEqual(project);
  expect(bytes("edit.vtt").toString()).toBe(vtt);
  expect(hash(bytes("manifest.json"))).toBe(manifestHash);
  expect(file(join(out, "manifest.json"))).toEqual(manifest);
  expect(manifest).toMatchObject({ preview, reviewer, digest: asset.digest });
  expect(manifest.renderer).toMatch(/^(?:ffmpeg|effectcraft-cli)$/u);
  for (const row of manifest.files) {
    const data = bytes(row.file);
    expect(row).toMatchObject({ bytes: data.length, sha256: hash(data) });
    expect(statSync(join(out, row.file)).mode & 0o077).toBe(0);
  }
  expect(asset.digest).toBe(hash(bytes("video.mp4")));
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,channels,sample_rate,duration",
    "-of", "json", result.path]);
  expect(JSON.parse(stdout)).toMatchObject({ streams: [
    { codec_name: "h264", duration: "8.000000" }, { codec_name: "aac", channels: 2, sample_rate: "48000" },
  ] });
  expect(tables.creative.get(asset.id)).toMatchObject({ stage: "VideoTrend", digest: asset.digest, safetyLintPass: false, qaApproved: false });
  expect(tables.actions.list()).toEqual([]);
  expect(w.store.collection(brief.id, "video-production", S.JsonObject).get(asset.id))
    .toEqual({ preview, reviewer, digest: asset.digest, manifestHash });
  const registered = w.store.verify();
  await expect(produce(reviewed)).rejects.toThrow(/already exists/u);
  await expect(produce(reviewed, join(dir, "elsewhere"))).rejects.toThrow(/new asset ID/u);
  expect(w.store.verify()).toEqual(registered);
}, 90000);

it("locks every shot and WAV byte, then reopens the reel and remixes from a moved bundle without the originals", async () => {
  const { w, out, dir, produce } = setup();
  const source = mkdtempSync("production-input-");
  onTestFinished(() => rmSync(source, { recursive: true, force: true }));
  const first = join(source, "open.png");
  const last = join(source, "close.png");
  const voice = join(source, "voice.wav");
  const ffmpeg = (...args: string[]) => run("ffmpeg", ["-v", "error", "-nostdin", "-n", "-filter_threads", "1", ...args]);
  for (const [name, color] of [[first, "blue"], [last, "orange"]]) {
    await ffmpeg("-f", "lavfi", "-i", "color=c=" + color + ":s=96x80", "-frames:v", "1", "-update", "1", "-threads:v", "1", name);
  }
  await ffmpeg("-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100:duration=1", "-ac", "1", "-c:a", "pcm_s16le", voice);
  const shots = [{ path: first, rightsConfirmed: true, durationMs: 600 },
    { path: last, rightsConfirmed: true, durationMs: 600, crossfadeMs: 200, fit: "cover" }];
  const tracks = [{ role: "voice", path: voice, rightsConfirmed: true, trimMs: 105, startMs: 100, durationMs: 505, gainDb: -4 }];
  const value = { ...short, shots, tracks };
  const prior = w.store.verify();
  const draft = await produce(value);
  if (draft.created) throw new Error("Unexpected render");
  const { preview, plan } = draft;
  expect(plan.reel?.shots).toMatchObject([
    { startMs: 0, sha256: hash(readFileSync(first)) }, { startMs: 400, sha256: hash(readFileSync(last)) },
  ]);
  expect(plan.audio?.sources[0].sha256).toBe(hash(readFileSync(voice)));
  expect(JSON.stringify(draft)).not.toContain(source);
  const reviewed = { ...value, preview, reviewer };
  for (const path of [last, voice]) {
    const original = readFileSync(path);
    const altered = Buffer.from(original);
    altered[altered.length - 1] ^= 1;
    writeFileSync(path, altered);
    await expect(produce(reviewed)).rejects.toThrow(/preview/u);
    writeFileSync(path, original);
  }
  expect(w.store.verify()).toEqual(prior);
  expect(readdirSync(dir)).toEqual([]);
  const result = await produce(reviewed);
  expect(result.created).toBe(true);
  rmSync(source, { recursive: true });
  const moved = join(dir, "moved");
  renameSync(out, moved);
  const project = file(join(moved, "edit.ecproj"));
  expect(readVideo(project).input.media).toMatchObject({ path: "reel.mp4", fps: 30 });
  expect(hash(readFileSync(join(moved, "track-1.wav")))).toBe(plan.audio?.sources[0].clipHash);
  expect(readFileSync(join(moved, "edit.vtt"), "utf8")).toContain("Listen &amp; explore");
  const edited = editVideo({ project, changes: { title: "A morning walk" } });
  const reopened = await renderVideo(edited, join(moved, "second.mp4"), moved);
  expect(reopened).toMatchObject({ frames: 30, duration: 1 });
  const mix = file(join(moved, "mix.json"));
  const remix = await mixVideo({ ...mix, video: "second.mp4" }, join(moved, "remix.mp4"), moved);
  expect(remix).toMatchObject({ frames: 30, duration: 1, tracks: 1, audioCodec: "aac" });
  expect(w.tables(brief.id).media.list()).toHaveLength(1);
}, 90000);

it("binds one sourced storyboard to the current launch, refuses a stale review and registers only the refreshed silent cut", async () => {
  const { w, produce, tables, out } = setup();
  const script = {
    campaign: "walks", taskId: "prepare-video", deliverable: "timed-storyboard",
    brand: brief.name, claim: brief.description, cta: "Explore the market",
    variants: [{ id: "route", channel: "video", hook: "Can you hear the market?", duration: 2 }],
  };
  const value = { id: "walks", description: "Market introduction", script };
  await expect(produce(value)).rejects.toThrow(/completed/u);
  const source = { id: "offer", url: brief.url, claim: brief.description, observedOn: new Date(w.now()).toISOString().slice(0, 10) };
  const content = [script.variants[0].hook, script.claim, script.cta].join("\n");
  for (const step of planLaunch(brief)) {
    const lease = w.claim(brief.id, { taskId: step.id, agent: "studio-writer" });
    const report = {
      status: "ready", gaps: [], nextStep: "Check the edit.", sources: [source],
      deliverables: lease.deliverables.map(name => ({
        name, sourceIds: [source.id], content: name === script.deliverable ? content : "Review launch materials.",
      })),
    };
    w.run(brief.id, "report", { taskId: lease.taskId, token: lease.token, report });
    if (step.id === script.taskId) break;
  }
  const { preview } = await produce(value);
  await expect(produce({ ...value, script: { ...script, claim: "Invented copy" } })).rejects.toThrow();
  w.run(brief.id, "advance", { milliseconds: day });
  await expect(produce({ ...value, reviewer, preview })).rejects.toThrow(/preview/u);
  expect(existsSync(out)).toBe(false);
  const fresh = await produce(value);
  expect(fresh).toMatchObject({ plan: { source: { provenance: { taskId: script.taskId, evidence: [{ firstParty: true }] } } } });
  const result = await produce({ ...value, reviewer, preview: fresh.preview });
  expect(result.created).toBe(true);
  expect(readdirSync(out).sort()).toEqual(["edit.ecproj", "edit.vtt", "manifest.json", "video.mp4"]);
  expect(tables.creative.get(value.id)).toMatchObject({ stage: "VideoTrend", safetyLintPass: false, qaApproved: false });
  expect(tables.actions.list()).toEqual([]);
}, 60000);

it("rejects unsafe destinations, unconfirmed inputs, changed reviews, product revisions and pauses before production", async () => {
  const { w, dir, out, produce } = setup();
  const { preview } = await produce(short);
  const confirmed = { ...short, preview, reviewer };
  const prior = w.store.verify();
  for (const input of [
    { ...short, preview }, { ...short, reviewer }, { ...confirmed, preview: "0".repeat(64) },
    { ...confirmed, brief: { ...short.brief, title: "Changed" } }, { ...confirmed, description: "A new edit" },
    { ...short, shots: [{ path: "unknown.png", durationMs: 1000, rightsConfirmed: false }] },
    { ...short, tracks: [{ role: "music", demo: "daybreak", rightsConfirmed: false, trimMs: 0, startMs: 0, durationMs: 500, gainDb: 0 }] },
    { ...short, brief: { ...short.brief, media: { path: "input.png", width: 100, height: 100 } } },
    { ...short, brief: { ...short.brief, captions: [] } }, { ...short, brief: { ...short.brief, brand: "Unrelated" } },
    { ...short, out }, { ...short, qaApproved: true },
  ]) await expect(produce(input)).rejects.toThrow();
  await expect(produce(confirmed, join(dir, "changed"))).rejects.toThrow(/preview/u);
  await expect(produce(confirmed, dir + "/../escape")).rejects.toThrow(/local/u);
  const link = join(dir, "link");
  symlinkSync(dir, link, "dir");
  await expect(produce(short, join(link, "edit"))).rejects.toThrow(/symlink/u);
  mkdirSync(join(dir, ".git"));
  await expect(produce(short)).rejects.toThrow(/checkout/u);
  rmSync(join(dir, ".git"), { recursive: true });
  expect(w.store.verify()).toEqual(prior);
  const change = { brief: { ...brief, audience: "Visitors at weekend markets" }, reason: "Focus the launch" };
  const reviewed = S.decodeUnknownSync(S.Struct({ preview: S.String }))(w.run(brief.id, "brief-review", change));
  w.run(brief.id, "brief-review", { ...change, reviewer, preview: reviewed.preview });
  await expect(produce(confirmed)).rejects.toThrow(/preview/u);
  w.run(brief.id, "pause", { reason: "Review the new brief." });
  await expect(produce(short)).rejects.toThrow(/paused/u);
  expect(existsSync(out)).toBe(false);
});
