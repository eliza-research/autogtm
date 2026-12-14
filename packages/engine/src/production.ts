// spec/engine/index.md, "Story: Produce and track marketing videos"
import { createHash } from "node:crypto";
import { linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { Schema as S } from "effect";
import { mixAllowed, productionAllowed } from "../gen/engine.ts";
import { queue } from "./agents.ts";
import { registerAsset } from "./assets.ts";
import { inspectSilent, mixRequest, mixVideo, readTrack } from "./audio.ts";
import { active } from "./authority.ts";
import { versions } from "./cutdown.ts";
import { brief } from "./effectcraft-scene.ts";
import { renderVideo } from "./effectcraft.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { montage, montageRequest, previewMontage } from "./montage.ts";
import { id, label } from "./records.ts";
import { revisionHash } from "./revisions.ts";
import { videoBrief } from "./video-brief.ts";

const digest = id.check(S.isPattern(/^[a-f0-9]{64}$/u));
const request = S.Struct({
  id, description: label, brief: S.optionalKey(brief), script: S.optionalKey(S.JsonObject),
  shots: S.optionalKey(montageRequest.fields.shots), tracks: S.optionalKey(mixRequest.fields.tracks),
  preview: S.optionalKey(digest), reviewer: S.optionalKey(label),
});
const receipt = S.Struct({ preview: digest, reviewer: label, manifestHash: digest, digest });
type Choice = Omit<typeof request.Type, "preview" | "reviewer">;
const hash = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n";
const day = (time: number) => new Date(time).toISOString().slice(0, 10);

function destination(out?: string) {
  requireThat(out && !out.split("/").includes("..") && /^(?:\/|\.\/)?(?:\.?\w[\w. -]*\/)*\w[\w. -]*$/u.test(out),
    "Specify --out with a new local directory");
  const directory = resolve(out);
  const parent = dirname(directory);
  requireThat(directory.length <= 300 && realpathSync(parent) === parent, "Use a short local directory without symlinks");
  requireThat(!lstatSync(directory, { throwIfNoEntry: false }), "Output already exists");
  for (let at = parent; at !== dirname(at); at = dirname(at)) {
    if (lstatSync(join(at, ".git"), { throwIfNoEntry: false })) {
      requireThat(relative(at, directory).startsWith(".autogtm/"), "Choose a destination outside the checkout or under .autogtm");
    }
  }
  return directory;
}

function script(w: Workspace, productId: string, choice: Choice, brand: string) {
  requireThat(!!choice.brief !== !!choice.script, "Provide one authored brief or one sourced script");
  if (choice.script) {
    const selected = videoBrief(w, productId, choice.script);
    const { versionsInput, preview, gaps, provenance, scripts } = selected;
    requireThat(scripts.length === 1, "Produce one selected video-brief cut");
    const { channel, hook, copy, cta, aspect, duration, captions } = versionsInput.variants[0];
    const base = parse(brief, { ...versionsInput.brief, title: hook, copy, cta, aspect, duration, captions });
    return { channel, base, source: { preview, day: selected.day, gaps, provenance, scripts } };
  }
  const base = choice.brief;
  requireThat(base && !base.media && base.captions?.length, "Supply timed captions and use shots for original media");
  requireThat(!base.brand || base.brand.toLowerCase() === brand.toLowerCase(), "Use the current product brand");
  return { channel: "video", source: undefined, base: { ...base, brand: base.brand === undefined && brand.length <= 30 ? brand : base.brand ?? null } };
}

function wave({ channels, rate, pcm: samples }: Awaited<ReturnType<typeof readTrack>>, padMs: number) {
  const pcm = Buffer.concat([Buffer.alloc(Math.round(padMs * rate / 1000) * channels * 2), samples]);
  const header = Buffer.alloc(44);
  header.write("RIFF");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

async function soundtrack(tracks: Choice["tracks"], duration: number) {
  if (!tracks) return;
  const fits = tracks.every(item => item.startMs + item.durationMs <= duration * 1000);
  requireThat(mixAllowed(tracks.every(item => item.rightsConfirmed), tracks.length, false, false, fits),
    "Confirm rights and fit each licensed track to the video");
  const sources = [];
  const clips = [];
  const parts = [];
  for (const [i, item] of tracks.entries()) {
    const recording = await readTrack(item);
    const { channels, rate, sha256, bytes } = recording;
    const { role, gainDb, rightsConfirmed, startMs, trimMs, durationMs } = item;
    const path = "track-" + (i + 1) + ".wav";
    const padMs = rate === 44100 ? trimMs % 10 : 0;
    const data = wave(recording, padMs);
    parts.push({ role, path, gainDb, rightsConfirmed, startMs, trimMs: padMs, durationMs });
    clips.push({ path, data });
    sources.push({ source: "path" in item ? "wav" : item.demo, channels, rate, sha256, bytes, trimMs, clipHash: hash(data) });
  }
  return { clips, sources, mix: { video: "silent.mp4", replaceAudio: false, tracks: parts } };
}

async function prepare(w: Workspace, productId: string, choice: Choice, directory: string) {
  const tables = w.tables(productId);
  requireThat(active(tables, productId), "Workspace or product paused");
  requireThat(!tables.creative.find(choice.id) && !tables.media.find(choice.id), "Use a new asset ID");
  const product = tables.products.get(productId);
  const { channel, base, source } = script(w, productId, choice, product.brief.name);
  const aspect = base.aspect ?? "9:16";
  const reel = choice.shots && await previewMontage({ aspect, shots: choice.shots });
  const cut = versions({
    productId, campaign: choice.id, brief: base,
    variants: [{ id: "edit", channel, hook: base.title, ...(reel && { media: reel.media }) }],
  }).versions[0];
  const { project, projectFingerprint, vtt, duration, width, height, fps } = cut;
  requireThat(vtt, "Missing timed captions");
  const audio = await soundtrack(choice.tracks, duration);
  const plan = {
    productId, id: choice.id, description: choice.description, simulated: w.simulated, day: day(w.now()),
    productCreated: product.created, briefHash: revisionHash(product.brief, product.revision), source,
    destinationHash: fingerprint(directory), requestHash: fingerprint(choice),
    edit: { channel, aspect, width, height, fps, duration, frames: duration * fps, projectFingerprint,
      projectHash: hash(json(project)), captions: base.captions, vttHash: hash(vtt) },
    reel: reel && { media: reel.media, duration: reel.duration, frames: reel.frames,
      shots: reel.sources.map(({ path, ...item }) => ({ ...item, pathHash: fingerprint(path) })) },
    audio: audio && { sources: audio.sources, mix: audio.mix },
  };
  return { plan, project, vtt, audio, preview: fingerprint(plan) };
}

type Prepared = Awaited<ReturnType<typeof prepare>>;

function check(w: Workspace, { plan, preview }: Prepared, expected?: string, reviewer?: string) {
  const { productId, source, reel, edit } = plan;
  const tables = w.tables(productId);
  const product = tables.products.get(productId);
  const now = w.now();
  const task = source && queue(tables, productId, now).tasks.find(t => t.id === source.provenance.taskId);
  const fresh = plan.briefHash === revisionHash(product.brief, product.revision) && plan.day === day(now) &&
    (!source || (task?.status === "ready" && task.revision === source.provenance.revision && source.day === plan.day));
  requireThat(productionAllowed(active(tables, productId), fresh, !reel || reel.duration === edit.duration,
    !!expected || !!reviewer, !!reviewer, expected === preview),
  "Review the exact current preview and reviewer, match reel timing and check for a pause");
}

async function render(root: string, choice: Choice, prepared: Prepared) {
  const { project, vtt, audio, plan } = prepared;
  const files: { file: string; bytes: number; sha256: string }[] = [];
  function save(file: string, data: Buffer | string) {
    writeFileSync(join(root, file), data, { flag: "wx", mode: 0o600 });
    files.push({ file, bytes: Buffer.byteLength(data), sha256: hash(data) });
  }
  save("edit.ecproj", json(project));
  save("edit.vtt", vtt);
  let reel: Awaited<ReturnType<typeof montage>>["sources"] | undefined;
  if (plan.reel && choice.shots) {
    const hashes = plan.reel.shots;
    const shots = choice.shots.map((item, i) => ({ ...item, sha256: hashes[i].sha256 }));
    const result = await montage({ aspect: plan.edit.aspect, shots }, join(root, "reel.mp4"));
    files.push({ file: "reel.mp4", bytes: result.bytes, sha256: result.sha256 });
    reel = result.sources;
  }
  const file = audio ? audio.mix.video : "video.mp4";
  const rendered = await renderVideo(project, join(root, file), root);
  files.push({ file, bytes: rendered.bytes, sha256: rendered.sha256 });
  if (audio) {
    for (const { path, data } of audio.clips) save(path, data);
    save("mix.json", json(audio.mix));
  }
  const mixed = audio && await mixVideo(audio.mix, join(root, "video.mp4"), root);
  const actual = mixed ?? await inspectSilent(root);
  const { width, height, frames, fps, duration } = plan.edit;
  requireThat(actual.width === width && actual.height === height && actual.frames === frames &&
    actual.fps === fps && actual.duration === duration, "Rendered timing or dimensions differ from the preview");
  if (mixed) files.push({ file: "video.mp4", bytes: mixed.bytes, sha256: mixed.sha256 });
  return { renderer: rendered.renderer, files, reel, digest: (mixed ?? rendered).sha256 };
}

export async function produceVideo(w: Workspace, productId: string, value: unknown, out?: string) {
  const { preview: expected, reviewer, ...choice } = parse(request, value);
  requireThat(!!expected === !!reviewer, "Return the preview and reviewer together");
  const directory = destination(out);
  const prepared = await prepare(w, productId, choice, directory);
  const { plan, preview, project, vtt } = prepared;
  check(w, prepared, expected, reviewer);
  if (!reviewer) return { created: false as const, preview, plan, project, vtt };
  const root = mkdtempSync(join(dirname(destination(directory)), ".production-"));
  const linked: string[] = [];
  let created = false;
  try {
    const movie = await render(root, choice, prepared);
    const manifest = { preview, reviewer, plan, ...movie, at: w.now() };
    const body = json(manifest);
    const manifestHash = hash(body);
    writeFileSync(join(root, "manifest.json"), body, { flag: "wx", mode: 0o600 });
    mkdirSync(destination(directory), { mode: 0o700 });
    created = true;
    for (const file of [...movie.files.map(row => row.file), "manifest.json"]) {
      linkSync(join(root, file), join(directory, file));
      linked.push(file);
    }
    const { id, description } = choice;
    const path = join(directory, "video.mp4");
    const asset = registerAsset(w, productId, { id, description, path }, digest => {
      check(w, prepared, expected, reviewer);
      requireThat(digest === movie.digest, "Final video changed before registration");
      w.store.collection(productId, "video-production", receipt).put(id,
        { preview, reviewer, manifestHash, digest }, manifest.at, "reviewed production awaiting creative QA");
    });
    return { created: true as const, preview, directory, path, manifest, manifestHash, asset };
  } catch (error) {
    if (created && realpathSync(directory) === directory) {
      for (const file of linked) {
        const written = lstatSync(join(root, file));
        const target = lstatSync(join(directory, file), { throwIfNoEntry: false });
        if (target?.dev === written.dev && target.ino === written.ino) unlinkSync(join(directory, file));
      }
      if (!readdirSync(directory).length) rmdirSync(directory);
    }
    throw error;
  } finally { rmSync(root, { force: true, recursive: true }); }
}
