// spec/engine/index.md, "Story: Produce and track marketing videos"
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, createReadStream, createWriteStream, existsSync, lstatSync } from "node:fs";
import { chmod, link, lstat, mkdtemp, open, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { Schema as S } from "effect";
import type { readVideo } from "./effectcraft-format.ts";
import type { Frame, Scene } from "./effectcraft-scene.ts";
import { requireThat } from "./ledger.ts";

type Video = ReturnType<typeof readVideo>;
const run = promisify(execFile);
const movie = "render.mp4";
const project = "video.ecproj";
const maxBytes = 128 * 1024 * 1024;

function options(cwd: string) {
  const PATH = (process.env.PATH ?? "").split(":").filter(isAbsolute).join(":");
  return {
    cwd, timeout: 600000, killSignal: "SIGKILL" as const,
    env: { PATH, HOME: cwd, EFFECTCRAFT_CONFIG_DIR: cwd, TMPDIR: cwd, XDG_CACHE_HOME: cwd, XDG_CONFIG_HOME: cwd },
  };
}

const probe = S.Struct({ streams: S.Array(S.Struct({
  codec_name: S.String, width: S.Int, height: S.Int,
  duration: S.optionalKey(S.String), avg_frame_rate: S.optionalKey(S.String),
})) });

async function stageMedia({ native, scene }: Video, dir: string, root: string) {
  const layer = scene.layers.find(l => l.type === "Footage");
  if (!layer) return { args: [], filter: "[0:v]", pixelFormat: "rgb24" };
  const { fps, width, height } = layer.media;
  const path = join(root, layer.media.path);
  const png = /\.png$/i.test(path);
  const file = fps ? "shot.mp4" : png ? "shot.png" : "shot.jpg";
  requireThat(await realpath(path) === resolve(path), "Media must be a local file without symlinks");
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    requireThat(info.isFile() && info.nlink === 1 && info.size > 0 && info.size <= maxBytes, "Invalid or oversized local media");
    await pipeline(handle.createReadStream({ end: info.size - 1, autoClose: false }), createWriteStream(join(dir, file), { flags: "wx" }));
  } finally {
    await handle.close();
  }
  const format = fps ? ["-f", "mov", "-enable_drefs", "0", "-use_absolute_path", "0"] : ["-f", png ? "png_pipe" : "jpeg_pipe"];
  const input = ["-protocol_whitelist", "file", "-max_pixels", "16777216", ...format];
  const { stdout } = await run("ffprobe", [
    "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,width,height,duration,avg_frame_rate",
    "-of", "json", ...input, "-i", file,
  ], options(dir));
  const [stream] = S.decodeUnknownSync(probe)(JSON.parse(stdout)).streams;
  requireThat(stream && stream.width === width && stream.height === height && stream.codec_name === (fps ? "h264" : png ? "png" : "mjpeg"),
    "Local media must match the declared dimensions and codec (H.264 MP4, PNG or JPEG)");
  if (fps) {
    const [num, den] = stream.avg_frame_rate?.split("/").map(Number) ?? [];
    requireThat(num / den === fps && Number(stream.duration) >= scene.duration, "MP4 must match media.fps and cover the video");
  }
  for (const item of Object.values(native.items)) {
    if (item.kind.type === "Footage") item.kind.path = file;
  }
  const w = Math.max(1, Math.round(width * layer.scale));
  const h = Math.max(1, Math.round(height * layer.scale));
  const x = Math.round(layer.keys[0].x - w / 2);
  const y = Math.round(layer.keys[0].y - h / 2);
  return {
    args: [...input, "-noautorotate", "-i", file],
    pixelFormat: "rgba",
    filter: `color=c=${scene.background}:s=${scene.width}x${scene.height}:r=${scene.fps}:d=${scene.duration},format=rgb24[base];` +
      `[1:v]scale=${w}:${h}:flags=lanczos[shot];[base][shot]overlay=${x}:${y}:eof_action=repeat:format=rgb[product];` +
      "[product][0:v]overlay=shortest=1:format=rgb,",
  };
}

function tween(keys: readonly Frame[], axis: "x" | "y" | "opacity") {
  let expression = String(keys[0][axis]);
  for (const [i, b] of keys.entries()) {
    if (!i) continue;
    const a = keys[i - 1];
    const delta = b[axis] - a[axis];
    if (delta) expression += `+(${delta})*clip((t-${a.time})/(${b.time}-${a.time}),0,1)`;
  }
  return expression;
}

async function lettering(scene: Scene, dir: string) {
  const lines: string[] = [];
  for (const l of scene.layers) {
    if (l.type !== "Text") continue;
    const face = [
      "/System/Library/Fonts/Supplemental/Arial" + (l.bold ? " Bold" : "") + ".ttf",
      "/usr/share/fonts/truetype/dejavu/DejaVuSans" + (l.bold ? "-Bold" : "") + ".ttf",
    ].find(path => existsSync(path));
    const font = face ? "fontfile=" + face : "font=Sans";
    for (const [row, content] of l.text.split("\n").entries()) {
      const file = "line" + lines.length + ".txt";
      await writeFile(join(dir, file), content, { flag: "wx" });
      lines.push(`drawtext=${font}:textfile=${file}:expansion=none:fontcolor=${l.color}:fontsize=${l.size}` +
        `:x='${tween(l.keys, "x")}-text_w/2':y='${tween(l.keys, "y")}+${row * l.size * 1.2}-ascent'` +
        `:alpha='(${tween(l.keys, "opacity")})/100':enable='gte(t,${l.start})*lt(t,${l.end})'`);
    }
  }
  return lines.join(",");
}

function* frames(scene: Scene, transparent: boolean) {
  const { width, height, fps, duration } = scene;
  const channels = transparent ? 4 : 3;
  const backdrop = transparent ? Buffer.alloc(width * height * 4) :
    Buffer.alloc(width * height * 3, Buffer.from(scene.background.slice(1), "hex"));
  const solids = scene.layers.filter(l => l.type === "Solid").slice(1);
  for (let frame = 0; frame < duration * fps; frame++) {
    const pixels = Buffer.from(backdrop);
    const time = frame / fps;
    for (const { keys, color, width: w, height: h } of solids) {
      const i = keys.findIndex(k => k.time > time);
      const a = keys[i < 0 ? keys.length - 1 : Math.max(0, i - 1)];
      const b = i < 0 ? a : keys[i];
      const t = a === b ? 0 : (time - a.time) / (b.time - a.time);
      const x = Math.round(a.x + t * (b.x - a.x) - w / 2);
      const y = Math.round(a.y + t * (b.y - a.y) - h / 2);
      const alpha = (a.opacity + t * (b.opacity - a.opacity)) / 100;
      const left = Math.max(0, x);
      const right = Math.min(width, x + w);
      if (!alpha || left >= right) continue;
      const rgb = Buffer.from(color.slice(1), "hex");
      const fill = transparent ? Buffer.from([...rgb, Math.round(255 * alpha)]) : rgb;
      for (let row = Math.max(0, y); row < Math.min(height, y + h); row++) {
        const start = channels * (row * width + left);
        const end = channels * (row * width + right);
        if (transparent || alpha === 1) pixels.fill(fill, start, end);
        else for (let p = start; p < end; p++) pixels[p] = Math.round(pixels[p] * (1 - alpha) + rgb[p % 3] * alpha);
      }
    }
    yield pixels;
  }
}

async function fallback(scene: Scene, media: Awaited<ReturnType<typeof stageMedia>>, dir: string) {
  const full = ["/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg", "/usr/local/opt/ffmpeg-full/bin/ffmpeg"].find(path => existsSync(path));
  const filter = media.filter + await lettering(scene, dir);
  const encoding = run(full ?? "ffmpeg", [
    "-nostdin", "-loglevel", "error", "-n", "-protocol_whitelist", "pipe", "-f", "rawvideo", "-pix_fmt", media.pixelFormat,
    "-s", scene.width + "x" + scene.height, "-framerate", String(scene.fps), "-i", "pipe:0", ...media.args,
    "-filter_complex", filter, "-an", "-frames:v", String(scene.fps * scene.duration), "-c:v", "libx264", "-threads", "2",
    "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", movie,
  ], options(dir));
  const stdin = encoding.child.stdin;
  requireThat(stdin, "Missing FFmpeg input stream");
  const [encoder, input] = await Promise.allSettled([encoding, pipeline(frames(scene, media.pixelFormat === "rgba"), stdin)]);
  if (encoder.status === "rejected") throw new Error("Local export requires FFmpeg with drawtext and libx264", { cause: encoder.reason });
  if (input.status === "rejected") throw new Error("Could not stream video frames to FFmpeg", { cause: input.reason });
}

async function render(video: Video, dir: string, root: string) {
  const media = await stageMedia(video, dir, root);
  await writeFile(join(dir, project), JSON.stringify(video.native), { flag: "wx" });
  try {
    await run("effectcraft-cli", ["render", "--project", project, "--out", movie, "--format", "h264", "--audio", "off"], options(dir));
    return "effectcraft-cli" as const;
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
  await fallback(video.scene, media, dir);
  return "ffmpeg" as const;
}

export async function exportMovie(video: Video, output: string, root = ".") {
  requireThat(root && !root.split("/").includes("..") && await realpath(root) === resolve(root), "Expected a local media root without symlinks");
  requireThat(typeof output === "string" && /^(?:\/|\.\/)?(?:[\w.][\w. -]*\/)*[\w][\w. -]*\.mp4$/i.test(output) &&
    !output.split("/").includes(".."), "Expected a safe local .mp4 output path");
  const destination = resolve(output);
  requireThat(!lstatSync(destination, { throwIfNoEntry: false }), "Output already exists");
  const dir = await mkdtemp(join(dirname(destination), ".effectcraft-"));
  try {
    const renderer = await render(video, dir, root);
    const file = join(dir, movie);
    const info = await lstat(file);
    requireThat(info.isFile() && info.size > 32, "Missing rendered media");
    await chmod(file, 0o600);
    const hash = createHash("sha256");
    let first = true;
    for await (const chunk of createReadStream(file)) {
      requireThat(Buffer.isBuffer(chunk), "Invalid media stream");
      if (first) requireThat(chunk.toString("ascii", 4, 8) === "ftyp", "Expected MP4 output");
      hash.update(chunk);
      first = false;
    }
    await link(file, destination);
    const { width, height, fps, duration } = video.scene;
    return { output, renderer, mediaType: "video/mp4" as const, bytes: info.size, sha256: hash.digest("hex"),
      width, height, fps, duration, frames: duration * fps };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
