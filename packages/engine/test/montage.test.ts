// spec/engine/index.md, "Story: Produce and track marketing videos"
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { link, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, truncate, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { Schema as S } from "effect";
import { expect, it } from "vitest";
import { mixVideo } from "../src/audio.ts";
import { makeVideo, type VideoBrief } from "../src/effectcraft.ts";
import { montage } from "../src/montage.ts";

const run = promisify(execFile);
const generate = (...args: string[]) => run("ffmpeg", ["-v", "error", "-nostdin", "-n", "-filter_threads", "1",
  ...args.slice(0, -1), "-threads:v", "1", ...args.slice(-1)], { timeout: 15000 });
const still = (path: string, color: string, size = "80x80") =>
  generate("-f", "lavfi", "-i", "color=c=" + color + ":s=" + size, "-frames:v", "1", "-update", "1", path);
const video = (path: string) => generate("-f", "lavfi", "-i",
  "color=c=blue:s=96x160:r=24:d=6,drawbox=color=white:t=fill:enable='lt(t,1)'",
  "-f", "lavfi", "-i", "sine=frequency=440:duration=6", "-c:a", "aac", "-c:v", "libx264",
  "-pix_fmt", "yuv420p", "-metadata", "title=private_source_tag", "-metadata:s:v", "handler_name=original_name", path);
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const streamInfo = S.fromJsonString(S.Struct({ streams: S.Array(S.Struct({
  codec_name: S.String, width: S.Int, height: S.Int, pix_fmt: S.String, start_time: S.String,
  duration: S.String, avg_frame_rate: S.String, nb_read_frames: S.String,
})) }));

async function samples(path: string, frames: number) {
  const { stdout } = await run("ffmpeg", ["-v", "error", "-nostdin", "-filter_threads", "1", "-threads", "1", "-i", path,
    "-vf", "scale=16:10:flags=area", "-pix_fmt", "rgb24", "-threads:v", "1", "-f", "rawvideo", "pipe:1"],
  { encoding: "buffer", timeout: 30000 });
  expect(stdout.length).toBe(16 * 10 * 3 * frames);
  return (frame: number, column = 8) => {
    const offset = ((frame * 10 + 5) * 16 + column) * 3;
    return [stdout[offset], stdout[offset + 1], stdout[offset + 2]];
  };
}

it("assembles the example as a silent hero with a trimmed take, a dissolve and a cut, ready for an editable project", async () => {
  const dir = await mkdtemp("montage-test-");
  try {
    const file = new URL("../../../examples/video/montage.json", import.meta.url);
    const example: unknown = JSON.parse(await readFile(file, "utf8"));
    const shots = [
      { path: "shots/market.png", rightsConfirmed: true, durationMs: 2000, fit: "contain" },
      { path: "shots/walk.mp4", rightsConfirmed: true, trimMs: 1000, durationMs: 4400, fit: "cover", crossfadeMs: 400 },
      { path: "shots/rooftop.jpg", rightsConfirmed: true, durationMs: 2000, fit: "cover" },
    ];
    expect(example).toEqual({ aspect: "16:9", shots });
    await mkdir(join(dir, "shots"));
    const paths = shots.map(s => join(dir, s.path));
    await still(paths[0], "red");
    await video(paths[1]);
    await still(paths[2], "lime");
    const originals = await Promise.all(paths.map(path => readFile(path)));
    const input = { aspect: "16:9", shots: shots.map((s, i) => ({ ...s, path: paths[i], sha256: hash(originals[i]) })) };
    const output = join(dir, "hero reel.mp4");
    const result = await montage(input, output);
    const bytes = await readFile(output);
    expect(result).toMatchObject({
      output, renderer: "ffmpeg", mediaType: "video/mp4", sha256: hash(bytes), bytes: bytes.length,
      width: 1280, height: 720, fps: 30, frames: 240, duration: 8, mediaRoot: ".",
      sources: [
        { codec: "png", startMs: 0, durationMs: 2000, trimMs: 0, fit: "contain", crossfadeMs: 0 },
        { codec: "h264", startMs: 1600, durationMs: 4400, trimMs: 1000, fit: "cover", crossfadeMs: 400, sourceDuration: 6 },
        { codec: "mjpeg", startMs: 6000, durationMs: 2000, trimMs: 0, fit: "cover", crossfadeMs: 0 },
      ],
    });
    expect(result.media).toEqual({ path: output, width: 1280, height: 720, fps: 30 });
    for (const [i, source] of result.sources.entries()) {
      expect(source).toMatchObject({ sha256: hash(originals[i]), bytes: originals[i].length, rightsConfirmed: true });
      expect(source).not.toHaveProperty("path");
      expect(hash(await readFile(paths[i]))).toBe(source.sha256);
    }
    expect(JSON.stringify(result)).not.toContain("shots/");
    expect(bytes.includes("private_source_tag")).toBe(false);
    expect(bytes.includes("original_name")).toBe(false);
    expect((await stat(output)).mode & 0o777).toBe(0o600);
    const { stdout } = await run("ffprobe", ["-v", "error", "-threads", "1", "-count_frames", "-show_entries",
      "stream=codec_name,width,height,pix_fmt,start_time,duration,avg_frame_rate,nb_read_frames", "-of", "json", output]);
    expect(S.decodeUnknownSync(streamInfo)(stdout).streams).toEqual([{
      codec_name: "h264", width: 1280, height: 720, pix_fmt: "yuv420p", start_time: "0.000000",
      duration: "8.000000", avg_frame_rate: "30/1", nb_read_frames: "240",
    }]);
    const pixel = await samples(output, 240);
    expect(Math.max(...pixel(0, 1))).toBeLessThan(15);
    expect(pixel(47)[0]).toBeGreaterThan(220);
    const [red, green, blue] = pixel(54);
    expect(Math.min(red, blue)).toBeGreaterThan(75);
    expect(Math.max(red, blue)).toBeLessThan(185);
    expect(green).toBeLessThan(30);
    expect(pixel(61, 1)[2]).toBeGreaterThan(210);
    expect(pixel(61, 1)[0]).toBeLessThan(30);
    expect(pixel(179)[2]).toBeGreaterThan(210);
    expect(pixel(180)[1]).toBeGreaterThan(210);
    expect(pixel(239, 1)[1]).toBeGreaterThan(210);
    const brief: VideoBrief = { title: "Daybreak", copy: "Walk the market", cta: "Explore", duration: result.duration, media: result.media };
    const project = makeVideo(brief);
    expect(Object.values(project.items).find(a => a.kind.type === "Footage")?.kind).toMatchObject({
      kind: "Video", path: output, frame_rate: { num: 30, den: 1 }, has_audio: false,
    });
    const mixed = await mixVideo({ video: result.media.path, replaceAudio: false, tracks: [
      { role: "music", demo: "daybreak", rightsConfirmed: true, trimMs: 0, startMs: 0, durationMs: 8000, gainDb: -6 },
    ] }, join(dir, "scored.mp4"));
    expect(mixed).toMatchObject({ frames: 240, duration: 8, audioCodec: "aac", replacedAudio: false });
    await expect(montage(input, output)).rejects.toThrow(/already exists/);
    expect(hash(await readFile(output))).toBe(result.sha256);
    expect((await readdir(dir)).sort()).toEqual(["hero reel.mp4", "scored.mp4", "shots"]);
  } finally { await rm(dir, { recursive: true, force: true }); }
}, 90000);

it("publishes a single still once under contention and keeps a usable media path for a private output directory", async () => {
  const dir = await mkdtemp("montage-test-");
  try {
    const path = join(dir, "product photo.jpeg");
    await still(path, "blue");
    const parent = join(dir, ".autogtm");
    await mkdir(parent);
    const output = join(parent, "take.mp4");
    const input = { aspect: "4:5", shots: [{ path, rightsConfirmed: true, durationMs: 1000 }] };
    const attempts = await Promise.allSettled([montage(input, output), montage(input, output)]);
    const success = attempts.find(item => item.status === "fulfilled");
    const refusal = attempts.find(item => item.status === "rejected");
    if (!success || !refusal) throw new Error("Expected one new file and one refusal");
    expect(refusal.reason).toMatchObject({ message: "Output already exists" });
    const { media, mediaRoot, sha256, frames, sources } = success.value;
    expect(media).toEqual({ path: "take.mp4", width: 864, height: 1080, fps: 30 });
    expect(mediaRoot).toBe(parent);
    expect(frames).toBe(30);
    expect(sources[0]).toMatchObject({ codec: "mjpeg", fit: "contain", sha256: hash(await readFile(path)) });
    expect(hash(await readFile(resolve(mediaRoot, media.path)))).toBe(sha256);
    expect(await readdir(parent)).toEqual(["take.mp4"]);
  } finally { await rm(dir, { recursive: true, force: true }); }
}, 60000);

it("refuses unconfirmed or unbounded plans, impossible fades, protocols and filter expressions before reading a shot", async () => {
  const shot = { path: "unopened.png", rightsConfirmed: true, durationMs: 1000 };
  const input = { shots: [shot] };
  for (const bad of [
    null, {}, { shots: [] }, { shots: Array.from({ length: 9 }, () => shot) },
    { ...input, aspect: "3:2" }, { ...input, fps: 60 }, { ...input, filter: "private_value" },
    ...[
      { rightsConfirmed: undefined }, { rightsConfirmed: "yes" }, { sha256: "wrong" }, { sha256: "A".repeat(64) },
      { durationMs: -100 }, { durationMs: 0 }, { durationMs: 1000.5 }, { durationMs: 60100 }, { durationMs: 1050 },
      { trimMs: -100 }, { trimMs: 120100 }, { trimMs: Number.NaN }, { crossfadeMs: 600 }, { crossfadeMs: -100 },
      { filter: "private_value" }, { fit: "cover,scale=400:400" }, { transition: "fade" }, { args: ["-y"] },
    ].map(change => ({ shots: [{ ...shot, ...change }] })),
    ...["/tmp/hidden.png", "../outside.jpg", "img/../outside.png", ".hidden/still.jpg", ".autogtm/../still.png",
      "https://example.invalid/one.mp4", "file:///one.jpeg", "pipe:0", "concat:a.mp4|b.mp4", "take%03d.png",
      "asset.png?private_value", "-i.mp4", "image;cmd.png", "input.m3u8", "x\\y.png", "hero.gif"].map(path => ({
      shots: [{ ...shot, path }],
    })),
  ]) {
    await expect(montage(bad, "blocked.mp4")).rejects.toThrow(/^Expected 1–8 local shots with confirmed rights, a valid fit and bounded timing in 100 ms steps$/);
  }
  for (const shots of [
    [shot, { ...shot, rightsConfirmed: false }], [{ ...shot, trimMs: 100 }], [{ ...shot, crossfadeMs: 100, durationMs: 1100 }],
    [{ ...shot, durationMs: 900 }], [{ ...shot, durationMs: 1100 }], [{ ...shot, durationMs: 60000 }, shot],
    [{ ...shot, durationMs: 400 }, { ...shot, durationMs: 200, crossfadeMs: 100 }, { ...shot, durationMs: 600, crossfadeMs: 100 }],
  ]) {
    await expect(montage({ shots }, "blocked.mp4")).rejects.toThrow(/^Confirm rights/);
  }
  for (const output of ["", "../blocked.mp4", "dir/../blocked.mp4", "-bad.mp4", "pipe:1", "x;run.mp4", "bad.mov",
    "file:///out.mp4", "https://example.invalid/out.mp4"]) {
    await expect(montage(input, output)).rejects.toThrow(/output path/);
  }
});

it("leaves no reel or scratch files after digest, trim, codec, size, link or integrity failures", async () => {
  const dir = await mkdtemp("montage-test-");
  try {
    const output = join(dir, "blocked.mp4");
    const first = { path: join(dir, "poster.png"), rightsConfirmed: true, durationMs: 1000 };
    const take = { ...first, path: join(dir, "private_take.mp4") };
    await still(first.path, "red");
    await video(take.path);
    const refuse = (path: string) => montage({ shots: [{ ...first, path }] }, output);
    await expect(montage({ shots: [first, { ...take, sha256: "0".repeat(64) }] }, output)).rejects.toThrow(/^Source SHA-256 does not match the shot$/);
    await expect(montage({ shots: [{ ...take, trimMs: 5100 }] }, output)).rejects.toThrow(/exceed the source video/);
    const unsupported = join(dir, "unsupported.mp4");
    await generate("-f", "lavfi", "-i", "color=red:s=96x80:r=30:d=1", "-c:v", "mpeg4", unsupported);
    await expect(refuse(unsupported)).rejects.toThrow(/H.264|ffprobe/);
    const wide = join(dir, "wide.png");
    await still(wide, "red", "4100x20");
    await expect(refuse(wide)).rejects.toThrow(/bounded|ffprobe/);
    const playlist = join(dir, "playlist.mp4");
    await writeFile(playlist, "#EXTM3U\nhttps://example.invalid/private_value.mp4");
    await expect(refuse(playlist)).rejects.toThrow(/matching its extension/);
    const damaged = join(dir, "damaged.png");
    await writeFile(damaged, (await readFile(first.path)).subarray(0, 24));
    await expect(refuse(damaged)).rejects.toThrow(/ffprobe|bounded|ffmpeg/);
    const large = join(dir, "large.png");
    await writeFile(large, "");
    await truncate(large, 24 * 1024 * 1024 + 1);
    await expect(refuse(large)).rejects.toThrow(/oversized/);
    await expect(refuse(join(dir, "private_missing.png"))).rejects.toThrow(/^Cannot read local media or write the new reel$/);
    const alias = join(dir, "alias.png");
    await symlink("poster.png", alias);
    await expect(refuse(alias)).rejects.toThrow(/symlinks/);
    const through = join(dir, "through");
    await symlink(".", through);
    await expect(refuse(join(through, "poster.png"))).rejects.toThrow(/symlinks/);
    await expect(montage({ shots: [first] }, join(through, "blocked.mp4"))).rejects.toThrow(/symlinks/);
    const linked = join(dir, "linked.png");
    await link(first.path, linked);
    await expect(refuse(linked)).rejects.toThrow(/local file/);
    const dangling = join(dir, "dangling.mp4");
    await symlink("blocked.mp4", dangling);
    await expect(montage({ shots: [take] }, dangling)).rejects.toThrow(/already exists/);
    expect((await readdir(dir)).sort()).toEqual(["alias.png", "damaged.png", "dangling.mp4", "large.png", "linked.png",
      "playlist.mp4", "poster.png", "private_take.mp4", "through", "unsupported.mp4", "wide.png"]);
  } finally { await rm(dir, { recursive: true, force: true }); }
}, 60000);
