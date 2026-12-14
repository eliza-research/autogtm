// spec/engine/index.md, "Story: Produce and track marketing videos"
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, createReadStream, lstatSync } from "node:fs";
import { chmod, link, lstat, mkdtemp, open, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";
import { Schema as S } from "effect";
import { mixAllowed } from "../gen/engine.ts";
import { parse, requireThat } from "./ledger.ts";

const integer = (minimum: number, maximum: number) => S.Int.check(S.isBetween({ minimum, maximum }));
const path = S.NonEmptyString.check(S.isMaxLength(240), S.isPattern(/^(?:\.autogtm\/)?(?:\w[\w -]*\/)*\w[\w .-]*\.(?:wav|mp4)$/i));
const settings = {
  rightsConfirmed: S.Literal(true), trimMs: integer(0, 120000), startMs: integer(0, 60000),
  durationMs: integer(50, 60000), gainDb: S.Number.check(S.isBetween({ minimum: -48, maximum: 6 }), S.isMultipleOf(0.1)),
};
const track = S.Union([
  S.Struct({ ...settings, role: S.Literals(["voice", "music"]), path: path.check(S.isPattern(/\.wav$/i)) }),
  S.Struct({ ...settings, role: S.Literal("music"), demo: S.Literal("daybreak") }),
]);
export const mixRequest = S.Struct({
  video: path.check(S.isPattern(/\.mp4$/i)), replaceAudio: S.Boolean, tracks: S.Array(track).check(S.isBetweenLength(1, 8)),
});
type Track = typeof track.Type;
const run = promisify(execFile);
const maxMovie = 128 * 1024 * 1024;
const mov = ["-protocol_whitelist", "file", "-max_pixels", "16777216", "-max_streams", "2",
  "-f", "mov", "-enable_drefs", "0", "-use_absolute_path", "0"];
const video = S.Struct({
  codec_type: S.Literal("video"), codec_name: S.Literal("h264"), width: integer(1, 4096), height: integer(1, 4096),
  avg_frame_rate: S.String, duration: S.String, start_time: S.String, nb_read_packets: S.String,
  disposition: S.Struct({ attached_pic: S.Literal(0) }),
});
const audio = S.Struct({
  codec_type: S.Literal("audio"), codec_name: S.Literal("aac"), channels: integer(1, 2),
  sample_rate: S.String, duration: S.String, start_time: S.String,
});
const probe = S.Struct({
  streams: S.Array(S.Union([video, audio])).check(S.isBetweenLength(1, 2)),
  format: S.Struct({ duration: S.String, tags: S.Struct({ major_brand: S.Literals(["isom", "iso2", "mp41", "mp42", "avc1"]) }) }),
});

async function tool(cwd: string, program: "ffmpeg" | "ffprobe", args: string[]) {
  const PATH = (process.env.PATH ?? "").split(":").filter(isAbsolute).join(":");
  try {
    const { stdout } = await run(program, ["-v", "error", "-max_alloc", String(maxMovie), ...args], {
      cwd, timeout: 60000, killSignal: "SIGKILL", maxBuffer: 65536, env: { PATH, HOME: cwd, TMPDIR: cwd },
    });
    return stdout;
  } catch {
    throw new Error("Local " + program + " failed. Check installation and media integrity.");
  }
}

async function localRoot(root: string) {
  requireThat(root && !root.split("/").includes("..") && await realpath(root) === resolve(root), "Expected a local media root without symlinks");
}

async function readLocal(file: string, limit: number) {
  requireThat(await realpath(file) === resolve(file), "Media paths cannot contain symlinks");
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    requireThat(info.isFile() && info.nlink === 1 && info.size > 0 && info.size <= limit, "Invalid or oversized local file");
    const bytes = Buffer.allocUnsafe(info.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      requireThat(bytesRead, "Incomplete media");
      offset += bytesRead;
    }
    const after = await handle.stat();
    requireThat(info.size === after.size && info.ctimeMs === after.ctimeMs, "Local media changed during read");
    return bytes;
  } finally { await handle.close(); }
}

async function inspect(dir: string, file: string) {
  const fields = "stream=codec_name,codec_type,width,height,duration,start_time,avg_frame_rate,nb_read_packets,sample_rate,channels";
  const stdout = await tool(dir, "ffprobe", ["-count_packets", "-show_entries",
    fields + ":stream_disposition=attached_pic:format=duration:format_tags=major_brand", "-of", "json", ...mov, "-i", file]);
  let data: typeof probe.Type;
  try { data = S.decodeUnknownSync(probe)(JSON.parse(stdout)); }
  catch { throw new Error("Expected one H.264 video and at most one AAC audio stream"); }
  const clip = data.streams.find(stream => stream.codec_type === "video");
  const sound = data.streams.find(stream => stream.codec_type === "audio");
  requireThat(clip && data.streams.length === (sound ? 2 : 1), "Expected one H.264 video and at most one AAC audio stream");
  const [num, den] = clip.avg_frame_rate.split("/").map(Number);
  const fps = num / den;
  const duration = Number(clip.duration);
  const frames = Number(clip.nb_read_packets);
  requireThat(Number(clip.start_time) === 0 && duration >= 1 && duration <= 60 && fps >= 23 && fps <= 60 &&
    Number.isSafeInteger(frames) && Math.abs(frames / fps - duration) <= 0.001 &&
    Math.abs(Number(data.format.duration) - duration) <= 0.05, "Expected a 1 to 60 second MP4 with consistent frame timing");
  if (sound) requireThat(Number(sound.start_time) === 0 && Math.abs(Number(sound.duration) - duration) <= 0.05,
    "Audio and video durations differ");
  const hash = (await tool(dir, "ffmpeg", ["-nostdin", "-xerror", ...mov, "-i", file, "-map", "0:v:0", "-c:v", "copy",
    "-protocol_whitelist", "pipe", "-hash", "sha256", "-f", "hash", "pipe:1"])).trim();
  requireThat(/^SHA256=[a-f0-9]{64}$/.test(hash), "Missing video packet digest");
  return { width: clip.width, height: clip.height, frames, fps, duration, hash, sound };
}

export async function inspectSilent(root: string) {
  await localRoot(root);
  const info = await lstat(join(root, "video.mp4"));
  requireThat(info.isFile() && info.nlink === 1 && info.size > 32 && info.size <= maxMovie, "Invalid or oversized silent render");
  const { width, height, frames, fps, duration, sound } = await inspect(root, "video.mp4");
  requireThat(!sound, "Expected a silent video");
  return { width, height, frames, fps, duration };
}

function readWave(bytes: Buffer) {
  const tag = (at: number) => bytes.toString("latin1", at, at + 4);
  const invalid = "Expected mono or stereo 16-bit PCM WAV at 44.1 or 48 kHz, up to 120 seconds";
  requireThat(bytes.length >= 44 && tag(0) === "RIFF" && bytes.readUInt32LE(4) + 8 === bytes.length && tag(8) === "WAVE"
    && tag(12) === "fmt " && bytes.readUInt32LE(16) === 16 && bytes.readUInt16LE(20) === 1 && bytes.readUInt16LE(34) === 16, invalid);
  const channels = bytes.readUInt16LE(22);
  const rate = bytes.readUInt32LE(24);
  const frame = channels * 2;
  requireThat([1, 2].includes(channels) && [44100, 48000].includes(rate)
    && bytes.readUInt16LE(32) === frame && bytes.readUInt32LE(28) === frame * rate, invalid);
  let at = 36;
  while (at + 8 <= bytes.length && at < 65536 && (tag(at) === "LIST" || tag(at) === "JUNK")) {
    const size = bytes.readUInt32LE(at + 4);
    at += 8 + size + (size % 2);
  }
  requireThat(at <= 65536 && at + 8 < bytes.length && tag(at) === "data" && bytes.readUInt32LE(at + 4) === bytes.length - at - 8, invalid);
  const pcm = bytes.subarray(at + 8);
  requireThat(pcm.length % frame === 0 && pcm.length <= 120 * rate * frame, invalid);
  return { channels, rate, pcm };
}

function daybreak() {
  const rate = 48000;
  const pcm = Buffer.alloc(8 * rate * 4);
  const notes = [64, 71, 76, 73, 66, 69, 73, 76, 62, 69, 74, 78, 64, 68, 71, 76];
  const roots = [45, 42, 38, 40];
  const wave = (note: number, time: number) => Math.sin(2 * Math.PI * 440 * 2 ** ((note - 69) / 12) * time);
  for (let i = 0; i < rate * 8; i++) {
    const t = i / rate;
    const phase = t % 2;
    const bass = wave(roots[Math.floor(t / 2)], phase) * Math.min(1, phase * 5, (2 - phase) * 4) * 0.15;
    const beat = Math.floor(t * 2);
    let left = bass;
    let right = bass;
    for (let k = Math.max(0, beat - 3); k <= beat; k++) {
      const dt = t - k / 2;
      const tone = (wave(notes[k], dt) + 0.18 * wave(notes[k] + 12, dt)) * 0.32;
      const hit = tone * Math.min(1, dt * 80, (2 - dt) * 8) * Math.exp(-3 * dt);
      left += hit * (k % 2 ? 0.62 : 1);
      right += hit * (k % 2 ? 1 : 0.62);
    }
    const fade = Math.min(1, (8 - t) * 2);
    pcm.writeInt16LE(Math.round(left * fade * 32767), i * 4);
    pcm.writeInt16LE(Math.round(right * fade * 32767), i * 4 + 2);
  }
  return { channels: 2, rate, pcm };
}

export async function readTrack(input: unknown, root = ".") {
  const item = parse(track, input);
  await localRoot(root);
  const wav = "path" in item ? await readLocal(join(root, item.path), 24 * 1024 * 1024) : undefined;
  const { channels, rate, pcm } = wav ? readWave(wav) : daybreak();
  const offset = Math.round(item.trimMs * rate / 1000) * channels * 2;
  const end = Math.round((item.trimMs + item.durationMs) * rate / 1000) * channels * 2;
  requireThat(end <= pcm.length, "Track trim and duration exceed the source recording");
  const source = wav ?? pcm;
  return { channels, rate, pcm: pcm.subarray(offset, end), bytes: source.length, sha256: createHash("sha256").update(source).digest("hex") };
}

async function stageTrack(dir: string, item: Track, index: number, root: string) {
  const { channels, rate, pcm } = await readTrack(item, root);
  const file = "track" + index + ".pcm";
  await writeFile(join(dir, file), pcm, { mode: 0o600, flag: "wx" });
  const input = ["-protocol_whitelist", "file", "-f", "s16le", "-ar", String(rate), "-ac", String(channels), "-i", file];
  const label = "[part" + index + "]";
  const filter = "[" + (index + 1) + ":a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=" + item.gainDb +
    "dB,afade=t=in:ss=0:ns=480,afade=t=out:ss=" + (item.durationMs * 48 - 480) + ":ns=480,adelay=" + item.startMs * 48 + "S:all=1" + label;
  return { input, label, filter };
}

async function encode(dir: string, duration: number, tracks: readonly Track[], root: string) {
  const staged = [];
  for (const [index, item] of tracks.entries()) {
    staged.push(await stageTrack(dir, item, index, root));
  }
  const samples = Math.round(duration * 48000);
  const filter = staged.map(t => t.filter).join(";") + ";" + staged.map(t => t.label).join("") +
    "amix=inputs=" + tracks.length + ":duration=longest:normalize=0,alimiter=limit=0.85:level=0:latency=1," +
    "apad=whole_len=" + samples + ",atrim=end_sample=" + samples + "[mix]";
  await tool(dir, "ffmpeg", ["-nostdin", "-n", "-xerror", "-filter_complex_threads", "1", ...mov, "-i", "source.mp4",
    ...staged.flatMap(t => t.input), "-filter_complex", filter, "-map", "0:v:0", "-map", "[mix]",
    "-map_metadata", "-1", "-map_metadata:s", "-1", "-map_chapters", "-1", "-c:v", "copy", "-c:a", "aac",
    "-threads:a", "1", "-ar", "48000", "-ac", "2", "-b:a", "128k", "-movflags", "+faststart", "-protocol_whitelist", "file", "mix.mp4"]);
}

function readPlan(value: unknown) {
  try { return parse(mixRequest, value); }
  catch { throw new Error("Expected a local MP4, explicit replaceAudio and 1–8 rights-confirmed WAV or demo tracks with bounded timing and gain"); }
}

export async function mixVideo(input: unknown, output: string, root = ".") {
  await localRoot(root);
  const { video, tracks, replaceAudio } = readPlan(input);
  requireThat(typeof output === "string" && output.length <= 512 && /^(?:\/|\.\/)?(?:[\w.][\w. -]*\/)*\w[\w. -]*\.mp4$/i.test(output)
    && !output.split("/").includes(".."), "Expected a safe local .mp4 output path");
  const destination = resolve(output);
  requireThat(await realpath(dirname(destination)) === dirname(destination), "Output directory cannot contain symlinks");
  requireThat(!lstatSync(destination, { throwIfNoEntry: false }), "Output already exists");
  const dir = await mkdtemp(join(dirname(destination), ".mix-"));
  try {
    const source = await readLocal(join(root, video), maxMovie);
    requireThat(source.toString("latin1", 4, 8) === "ftyp", "Expected a local MP4");
    await writeFile(join(dir, "source.mp4"), source, { mode: 0o600, flag: "wx" });
    const before = await inspect(dir, "source.mp4");
    requireThat(Boolean(before.sound) === replaceAudio, "Set replaceAudio to true only when intentionally replacing one AAC track");
    const fits = tracks.every(item => (item.startMs + item.durationMs) * 48 <= Math.round(before.duration * 48000));
    requireThat(mixAllowed(tracks.every(item => item.rightsConfirmed),tracks.length,Boolean(before.sound),replaceAudio,fits),
      "Track timing exceeds the video");
    await encode(dir, before.duration, tracks, root);
    const file = join(dir, "mix.mp4");
    const info = await lstat(file);
    requireThat(info.isFile() && info.nlink === 1 && info.size > 32 && info.size <= maxMovie, "Invalid or oversized mixed video");
    const { width, height, duration, frames, fps, hash, sound } = await inspect(dir, "mix.mp4");
    requireThat(hash === before.hash && width === before.width && height === before.height && fps === before.fps &&
      frames === before.frames && duration === before.duration && sound?.channels === 2 && sound.sample_rate === "48000",
    "The mix did not preserve the video or produce stereo AAC at 48 kHz");
    const digest = createHash("sha256");
    for await (const chunk of createReadStream(file)) {
      requireThat(Buffer.isBuffer(chunk), "Invalid MP4 data");
      digest.update(chunk);
    }
    await chmod(file, 0o600);
    await link(file, destination);
    return { output, bytes: info.size, mediaType: "video/mp4" as const, sha256: digest.digest("hex"),
      width, height, duration, frames, fps, tracks: tracks.length, audioCodec: sound.codec_name, replacedAudio: replaceAudio };
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
}
