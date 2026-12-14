// spec/engine/index.md, "Story: Produce and track marketing videos"
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { constants, createReadStream, createWriteStream, lstatSync } from "node:fs";
import { chmod, link, lstat, mkdtemp, open, realpath, rm } from "node:fs/promises";
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Schema as S } from "effect";
import { montageAllowed, montageWindow } from "../gen/engine.ts";
import { brief, screens } from "./effectcraft-scene.ts";
import { parse, requireThat } from "./ledger.ts";

const fps = 30;
const movie = "hero.mp4";
const mib = 1024 * 1024;
const maxBytes = 128 * mib;
const maxPixels = 4096 * 2304;
const integer = (minimum: number, maximum: number) => S.Int.check(S.isBetween({ minimum, maximum }));
const time = (minimum: number, maximum: number) => integer(minimum, maximum).check(S.isMultipleOf(100));
const shot = S.Struct({
  path: S.NonEmptyString.check(S.isMaxLength(240),
    S.isPattern(/^(?:\.\/)?(?:\.autogtm\/)?(?:\w[\w -]*\/)*\w[\w .-]*\.(?:mp4|png|jpe?g)$/i)),
  rightsConfirmed: S.Boolean, sha256: S.optionalKey(S.String.check(S.isPattern(/^[a-f0-9]{64}$/))),
  fit: S.optionalKey(S.Literals(["contain", "cover"])), trimMs: S.optionalKey(time(0, 120000)),
  durationMs: time(100, 60000), crossfadeMs: S.optionalKey(time(0, 500)),
});
export const montageRequest = S.Struct({ aspect: brief.fields.aspect, shots: S.Array(shot).check(S.isBetweenLength(1, 8)) });
const outputPath = S.NonEmptyString.check(S.isMaxLength(512),
  S.isPattern(/^(?:\/|\.\/)?(?:\.?\w[\w. -]*\/)*\w[\w. -]*\.mp4$/i));
const isFootage = S.is(S.requiredKey(brief.fields.media));
const frameCount = (ms: number) => ms * fps / 1000;

function plan(input: unknown, out: string) {
  let value: typeof montageRequest.Type;
  try { value = parse(montageRequest, input); }
  catch { throw new Error("Expected 1–8 local shots with confirmed rights, a valid fit and bounded timing in 100 ms steps"); }
  const { shots, aspect = "16:9" } = value;
  const [width, height] = screens[aspect];
  let lengthMs = 0;
  const timeline = shots.map(({ path, sha256, rightsConfirmed, durationMs, fit = "contain", trimMs = 0, crossfadeMs = 0 }) => {
    const startMs = lengthMs - crossfadeMs;
    lengthMs = startMs + durationMs;
    const codec = /\.mp4$/i.test(path) ? "h264" : /\.png$/i.test(path) ? "png" : "mjpeg";
    return { path, sha256, rightsConfirmed, codec, fit, startMs, trimMs, durationMs, crossfadeMs };
  });
  const fits = timeline.every(({ codec, trimMs, durationMs, crossfadeMs }, i) =>
    montageWindow(i === 0, codec === "h264", trimMs, durationMs, crossfadeMs, timeline[i + 1]?.crossfadeMs ?? 0));
  const duration = Math.floor(lengthMs / 1000);
  requireThat(montageAllowed(shots.every(s => s.rightsConfirmed), shots.length, fits, lengthMs, duration),
    "Confirm rights, trim only video and leave each shot visible between fades. Plan 1–60 whole seconds after overlaps");
  requireThat(S.is(outputPath)(out), "Expected a safe local .mp4 output path");
  const destination = resolve(out);
  const path = relative(process.cwd(), destination);
  const local = isFootage({ path, width, height, fps });
  const media = { path: local ? path : basename(destination), width, height, fps } satisfies NonNullable<typeof brief.Type["media"]>;
  requireThat(isFootage(media), "Expected a compatible EffectCraft output path");
  return { timeline, destination, media, mediaRoot: local ? "." : dirname(out), duration, frames: duration * fps };
}

type Plan = ReturnType<typeof plan>;
type Shot = Plan["timeline"][number];

async function tool(cwd: string, program: "ffmpeg" | "ffprobe", args: string[], timeout: number) {
  const PATH = (process.env.PATH ?? "").split(delimiter).filter(isAbsolute).join(delimiter);
  requireThat(PATH, "Local FFmpeg requires an absolute search path");
  try {
    const child = spawn(program, ["-v", "error", "-max_alloc", String(maxBytes), ...args], {
      cwd, env: { PATH, HOME: cwd, TMPDIR: cwd }, stdio: ["ignore", "pipe", "pipe"], timeout, killSignal: "SIGKILL",
    });
    const chunks: Buffer[] = [];
    let size = 0;
    let failed = false;
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 65536) child.kill("SIGKILL");
      else chunks.push(chunk);
    });
    child.stderr.on("data", () => { failed = true; });
    const code: unknown = (await once(child, "close"))[0];
    requireThat(code === 0 && !failed && size <= 65536, "Invalid local media");
    return Buffer.concat(chunks).toString("utf8");
  } catch {
    throw new Error("Local " + program + " failed. Check installation and media integrity");
  }
}

async function snapshot(item: Shot, remaining: number, destination?: string) {
  const { path, codec } = item;
  requireThat(await realpath(path) === resolve(path), "Media paths cannot contain symlinks");
  const before = await lstat(path);
  const limit = Math.min(remaining, codec === "h264" ? maxBytes : 24 * mib);
  requireThat(before.isFile() && before.nlink === 1 && before.size >= 24 && before.size <= limit,
    "Invalid or oversized local file or shot list");
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    requireThat(info.dev === before.dev && info.ino === before.ino && info.ctimeMs === before.ctimeMs &&
      info.size === before.size && info.nlink === 1, "Media changed before copy");
    const header = Buffer.alloc(24);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    const valid = codec === "h264" ? header.toString("latin1", 4, 8) === "ftyp" :
      codec === "png" ? header.toString("hex", 0, 16) === "89504e470d0a1a0a0000000d49484452" :
        header.toString("hex", 0, 3) === "ffd8ff";
    requireThat(bytesRead === header.length && valid, "Expected a local MP4, PNG or JPEG matching its extension");
    const source = handle.createReadStream({ start: 0, end: info.size - 1, autoClose: false });
    const hash = createHash("sha256");
    source.on("data", (chunk: Buffer) => { hash.update(chunk); });
    const sink = destination ? createWriteStream(destination, { flags: "wx", mode: 0o600 }) :
      new Writable({ write(_chunk, _encoding, done) { done(); } });
    await pipeline(source, sink);
    const after = await handle.stat();
    requireThat(source.bytesRead === info.size && info.size === after.size && info.ctimeMs === after.ctimeMs &&
      after.nlink === 1, "Media changed during copy");
    const sha256 = hash.digest("hex");
    requireThat(item.sha256 === undefined || item.sha256 === sha256, "Source SHA-256 does not match the shot");
    return { bytes: info.size, sha256 };
  } finally { await handle.close(); }
}

export async function previewMontage(input: unknown) {
  const { timeline, media, duration, frames } = plan(input, "reel.mp4");
  let remaining = 256 * mib;
  const sources = [];
  for (const item of timeline) {
    const copy = await snapshot(item, remaining);
    remaining -= copy.bytes;
    sources.push({ ...item, ...copy });
  }
  return { media, duration, frames, sources };
}

const video = S.Struct({
  codec_type: S.Literal("video"), codec_name: S.Literals(["h264", "png", "mjpeg"]),
  width: integer(1, 4096), height: integer(1, 4096), disposition: S.Struct({ attached_pic: S.Literal(0) }),
  nb_read_packets: S.String, nb_read_frames: S.optionalKey(S.String), sample_aspect_ratio: S.optionalKey(S.String),
  pix_fmt: S.String, start_time: S.optionalKey(S.String), duration: S.optionalKey(S.String),
  avg_frame_rate: S.optionalKey(S.String), r_frame_rate: S.optionalKey(S.String),
});
const audio = S.Struct({ codec_type: S.Literal("audio"), codec_name: S.Literal("aac") });
const probe = S.Struct({
  streams: S.Array(S.Union([video, audio])).check(S.isBetweenLength(1, 2)),
  format: S.optionalKey(S.Struct({
    duration: S.optionalKey(S.String), tags: S.optionalKey(S.Struct({ major_brand: S.String })),
  })),
});

function sourceArgs(file: string, codec: string) {
  const format = codec === "h264"
    ? ["-f", "mov", "-enable_drefs", "0", "-use_absolute_path", "0", "-codec_whitelist", "h264,aac"]
    : ["-f", codec === "png" ? "png_pipe" : "jpeg_pipe", "-framerate", String(fps), "-codec_whitelist", codec];
  return ["-protocol_whitelist", "file", "-max_pixels", String(maxPixels), "-max_streams", codec === "h264" ? "2" : "1",
    "-threads", "1", ...format, "-i", file];
}

async function inspect(dir: string, file: string, codec: string, verify = false) {
  const fields = "stream=codec_name,codec_type,width,height,pix_fmt,nb_read_packets,nb_read_frames,sample_aspect_ratio," +
    "duration,start_time,avg_frame_rate,r_frame_rate:stream_disposition=attached_pic:format=duration:format_tags=major_brand";
  const stdout = await tool(dir, "ffprobe", ["-count_packets", ...(verify ? ["-count_frames"] : []),
    "-show_entries", fields, "-of", "json", ...sourceArgs(file, codec)], verify ? 60000 : 15000);
  let data: typeof probe.Type;
  const invalid = "Expected a single PNG or JPEG still or one bounded H.264 MP4 video with at most one AAC track";
  try { data = S.decodeUnknownSync(probe)(JSON.parse(stdout)); }
  catch { throw new Error(invalid); }
  const clip = data.streams.find(stream => stream.codec_type === "video");
  const sound = data.streams.some(stream => stream.codec_type === "audio");
  requireThat(clip && clip.codec_name === codec && clip.width * clip.height <= maxPixels &&
    data.streams.length === (sound ? 2 : 1) && (!clip.sample_aspect_ratio || ["1:1", "0:1"].includes(clip.sample_aspect_ratio)), invalid);
  const packets = Number(clip.nb_read_packets);
  const seconds = Number(clip.duration);
  const container = Number(data.format?.duration);
  if (codec === "h264") {
    const [num, den] = clip.avg_frame_rate?.split("/").map(Number) ?? [];
    const rate = num / den;
    const brand = data.format?.tags?.major_brand;
    requireThat(brand && ["isom", "iso2", "iso4", "iso5", "iso6", "mp41", "mp42", "avc1"].includes(brand) &&
      Number(clip.start_time) === 0 && seconds > 0 && seconds <= 120 && container > 0 && container <= 120 &&
      rate >= 1 && rate <= 60 && Number.isSafeInteger(packets) && packets >= 1 && packets <= 7200 &&
      Math.abs(packets / rate - seconds) <= 0.05, invalid);
  } else {
    requireThat(!sound && packets === 1, invalid);
  }
  return { clip, seconds, container, packets, sound };
}

async function prepare(dir: string, { timeline }: Plan) {
  const sources = [];
  const args: string[] = [];
  let remaining = 256 * mib;
  let pixels = 0;
  for (const [index, item] of timeline.entries()) {
    const { codec, durationMs, trimMs, rightsConfirmed, startMs, crossfadeMs, fit } = item;
    const file = "input" + index + (codec === "h264" ? ".mp4" : codec === "png" ? ".png" : ".jpg");
    const copy = await snapshot(item, remaining, join(dir, file));
    remaining -= copy.bytes;
    const { clip, seconds } = await inspect(dir, file, codec);
    const { width, height } = clip;
    pixels += width * height;
    requireThat(pixels <= 24 * 1024 * 1024, "Combined source dimensions exceed the montage limit");
    if (codec === "h264") {
      requireThat(trimMs + durationMs <= Math.round(seconds * 1000000) / 1000, "Trim and duration exceed the source video");
    }
    args.push(...sourceArgs(file, codec));
    sources.push({ ...copy, codec, width, height, rightsConfirmed, fit, startMs, trimMs, durationMs, crossfadeMs,
      ...(codec === "h264" && { sourceDuration: seconds }) });
  }
  return { sources, args };
}

function graph({ timeline, media: { width, height } }: Plan) {
  const filters: string[] = [];
  const clock = `settb=1/${fps},setpts=N`;
  const color = "flags=lanczos:out_range=tv:out_color_matrix=bt709";
  const contain = `scale='max(1,round(min(${width},${height}*iw/ih)))':'max(1,round(min(${height},${width}*ih/iw)))':${color},` +
    `format=yuv444p,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black`;
  const cover = `crop='max(1,min(iw,ih*${width}/${height}))':'max(1,min(ih,iw*${height}/${width}))':exact=1,` +
    `scale=${width}:${height}:${color},format=yuv444p`;
  let previous = "";
  for (const [i, { codec, trimMs, durationMs, startMs, crossfadeMs, fit }] of timeline.entries()) {
    const window = codec === "h264"
      ? `setpts=PTS-STARTPTS,fps=${fps},trim=start_frame=${frameCount(trimMs)}:end_frame=${frameCount(trimMs + durationMs)}`
      : "trim=end_frame=1" + (codec === "png" ? ",format=gbrap,premultiply=inplace=1:planes=7" : "");
    const hold = codec === "h264" ? "" : `,tpad=stop_mode=clone:stop=${frameCount(durationMs) - 1}`;
    const part = `[shot${i}]`;
    filters.push(`[${i}:v:0]${window},${fit === "contain" ? contain : cover},setsar=1${hold},${clock}${part}`);
    if (i === 0) previous = part;
    else {
      const transition = crossfadeMs === 0 ? `concat=n=2:v=1:a=0,fps=${fps}` :
        `xfade=transition=fade:duration=${crossfadeMs / 1000}:offset=${startMs / 1000}`;
      const next = `[join${i}]`;
      filters.push(`${previous}${part}${transition},${clock}${next}`);
      previous = next;
    }
  }
  filters.push(previous + "format=yuv420p[reel]");
  return filters.join(";");
}

async function render(dir: string, edit: Plan, args: string[]) {
  await tool(dir, "ffmpeg", ["-nostdin", "-n", "-xerror", "-filter_threads", "1", "-filter_complex_threads", "1",
    ...args, "-filter_complex", graph(edit), "-map", "[reel]", "-an", "-sn", "-dn",
    "-map_metadata", "-1", "-map_metadata:s", "-1", "-map_chapters", "-1",
    "-frames:v", String(edit.frames), "-r", String(fps), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-threads:v", "2",
    "-colorspace", "bt709", "-color_range", "tv", "-preset", "veryfast", "-crf", "18", "-maxrate", "12M", "-bufsize", "24M", "-fs", String(maxBytes),
    "-movflags", "+faststart", "-protocol_whitelist", "file", "-f", "mp4", movie], 180000);
}

async function verify(dir: string, { media, frames, duration }: Plan) {
  const file = join(dir, movie);
  const info = await lstat(file);
  requireThat(info.isFile() && info.nlink === 1 && info.size > 32 && info.size <= maxBytes, "Missing or oversized reel");
  const { clip, seconds, container, packets, sound } = await inspect(dir, movie, "h264", true);
  requireThat(!sound && clip.width === media.width && clip.height === media.height && clip.pix_fmt === "yuv420p" &&
    clip.avg_frame_rate === fps + "/1" && clip.r_frame_rate === fps + "/1" && packets === frames &&
    Number(clip.nb_read_frames) === frames && seconds === duration && container === duration,
  "Expected a silent H.264 reel at the planned dimensions, frame count, frame rate and duration");
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(file)) {
    requireThat(Buffer.isBuffer(chunk), "Invalid MP4 data");
    digest.update(chunk);
  }
  await chmod(file, 0o600);
  return { file, bytes: info.size, sha256: digest.digest("hex") };
}

export async function montage(input: unknown, out: string) {
  const edit = plan(input, out);
  const { destination, media, mediaRoot, duration, frames } = edit;
  const parent = dirname(destination);
  try {
    requireThat(await realpath(parent) === parent, "Output directory cannot contain symlinks");
    requireThat(!lstatSync(destination, { throwIfNoEntry: false }), "Output already exists");
    const dir = await mkdtemp(join(parent, ".montage-"));
    try {
      const { sources, args } = await prepare(dir, edit);
      await render(dir, edit, args);
      const { file, bytes, sha256 } = await verify(dir, edit);
      await link(file, destination);
      const format = { renderer: "ffmpeg", mediaType: "video/mp4" } satisfies { renderer: "ffmpeg"; mediaType: "video/mp4" };
      return { output: out, ...format, bytes, sha256, width: media.width, height: media.height, fps, duration, frames,
        media, mediaRoot, sources };
    } finally { await rm(dir, { recursive: true, force: true }); }
  } catch (error) {
    if (error instanceof Error && "code" in error) {
      throw new Error(error.code === "EEXIST" ? "Output already exists" : "Cannot read local media or write the new reel", { cause: error });
    }
    throw error;
  }
}
