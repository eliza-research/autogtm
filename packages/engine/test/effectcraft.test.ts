// spec/engine/index.md, "Story: Produce and track marketing videos"
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { Schema as S } from "effect";
import { expect, it } from "vitest";
import { versions } from "../src/cutdown.ts";
import { nativeProject } from "../src/effectcraft-format.ts";
import { compose } from "../src/effectcraft-scene.ts";
import { editVideo, makeVideo, renderVideo } from "../src/effectcraft.ts";

const run = promisify(execFile);
const second = 254016000000;
const unit = S.Number.check(S.isBetween({ minimum: 0, maximum: 1 }));
const rgb = S.Tuple([unit, unit, unit]);
const vector = S.Tuple([S.Finite, S.Finite, S.Finite]);
const text = S.Struct({
  t: S.Literal("Text"),
  v: S.Struct({ text: S.NonEmptyString, size: S.Finite, font: S.String, style: S.String,
    justify: S.Literal("Center"), fill: S.Tuple([unit, unit, unit, unit]) }),
});
const numeric = S.Union([S.Struct({ t: S.Literal("Vec3"), v: vector }), S.Struct({ t: S.Literal("Scalar"), v: S.Finite })]);
const key = S.Struct({ time: S.Int, value: numeric, in_interp: S.Literal("Linear"), out_interp: S.Literal("Linear") });
const named = { uid: S.Int, match: S.NonEmptyString, name: S.NonEmptyString };
const property = S.Struct({
  ...named, node: S.Literal("Prop"), value: S.Union([text, numeric]), keys: S.optionalKey(S.Array(key)),
  ui: S.Struct({ kind: S.Literals(["Text", "Point", "Angle", "Slider", "Percent"]) }),
});
const group = { ...named, kind: S.Struct({ kind: S.Literal("Plain") }), enabled: S.Boolean };
const node = S.Struct({ node: S.Literal("Group"), ...group });
const layer = S.Struct({
  id: S.Int, name: S.NonEmptyString, label: S.Literals(["Yellow", "Lavender", "Aqua"]),
  source: S.Union([S.Struct({ type: S.Literal("Text") }), S.Struct({ type: S.Literals(["Solid", "Footage"]), item: S.Int })]),
  start_time: S.Int, in_point: S.Int, out_point: S.Int, stretch: S.Literal(100), blend_mode: S.Literal("Normal"),
  switches: S.Struct({
    video: S.Boolean, audio: S.Boolean, solo: S.Boolean, locked: S.Boolean, shy: S.Boolean, collapse: S.Boolean,
    quality: S.Literal("Best"), sampling: S.Literal("Bilinear"), effects: S.Boolean, frame_blend: S.Literal("Off"),
    motion_blur: S.Boolean, adjustment: S.Boolean, three_d: S.Boolean, guide: S.Boolean,
  }),
  props: S.Struct({ ...group, children: S.Array(S.Struct({ ...node.fields, children: S.Array(S.Union([property, node])) })) }),
});
const dimensions = { width: S.Int, height: S.Int, pixel_aspect: S.Literal(1) };
const timed = { frame_rate: S.Struct({ num: S.Int, den: S.Literal(1) }), duration: S.Int };
const kind = S.Union([
  S.Struct({ ...dimensions, type: S.Literal("Solid"), color: rgb }),
  S.Struct({ ...dimensions, ...timed, type: S.Literal("Footage"), kind: S.Literals(["Still", "Video"]),
    path: S.NonEmptyString, has_video: S.Boolean, has_audio: S.Boolean, alpha: S.Literals(["Straight", "Ignore"]) }),
  S.Struct({ ...dimensions, ...timed, type: S.Literal("Comp"), display_start: S.Int, background: rgb, poster_time: S.Int,
    work_area: S.Tuple([S.Int, S.Int]), layers: S.Array(layer), shutter_angle: S.Finite, shutter_phase: S.Finite, motion_blur_samples: S.Int }),
]);
const format = S.Struct({
  schema: S.Literal(2), next_id: S.Int, activeComp: S.Int, openComps: S.Array(S.Int), compTimes: S.Record(S.String, S.Int),
  settings: S.Struct({ bit_depth: S.Literal("Bpc8"), linearize: S.Boolean, time_display: S.Literal("Timecode"),
    frame_start: S.Int, audio_sample_rate: S.Literal(48000) }),
  items: S.Record(S.String, S.Struct({ id: S.Int, name: S.NonEmptyString, label: S.Literals(["Sandstone", "Lavender", "Aqua"]), kind })),
});

function inspect(value: unknown) {
  const project = S.decodeUnknownSync(format)(value);
  const ids = new Set<number>();
  function register(id: number) {
    expect(id > 0 && id < project.next_id && !ids.has(id)).toBe(true);
    ids.add(id);
  }
  for (const [key, item] of Object.entries(project.items)) {
    expect(key).toBe(String(item.id));
    register(item.id);
  }
  const comp = project.items[project.activeComp].kind;
  if (comp.type !== "Comp") throw new Error("Active item must be a composition");
  expect(project.openComps).toContain(project.activeComp);
  expect(project.compTimes[project.activeComp]).toBe(comp.poster_time);
  expect(comp.poster_time > 0 && comp.poster_time < comp.duration).toBe(true);
  expect(comp.work_area).toEqual([0, comp.duration]);
  for (const l of comp.layers) {
    register(l.id);
    register(l.props.uid);
    expect(l.props.name).toBe(l.name);
    expect(l.props.match).toBe("layer");
    expect(l.in_point >= 0 && l.in_point < l.out_point && l.out_point <= comp.duration).toBe(true);
    if (l.source.type !== "Text") expect(project.items[l.source.item].kind.type).toBe(l.source.type);
    const props = new Map<string, typeof property.Type["value"]>();
    for (const g of l.props.children) {
      register(g.uid);
      for (const p of g.children) {
        register(p.uid);
        if (p.node === "Group") continue;
        props.set(g.match + "/" + p.match, p.value);
        let last = -1;
        for (const k of p.keys ?? []) {
          if (k.time <= last || k.time > comp.duration || p.value.t !== k.value.t) throw new Error("Invalid layer key");
          last = k.time;
        }
      }
    }
    expect(props.get("transform/position")?.t).toBe("Vec3");
    expect(props.get("transform/opacity")?.t).toBe("Scalar");
    if (l.source.type === "Text") expect(props.get("text/sourceText")?.t).toBe("Text");
  }
  return comp;
}

const brief = { title: "New light", copy: "See the city", cta: "Book a seat", duration: 1, fps: 24 };
const keys = [{ time: 0, x: 50, y: 60, opacity: 0 }, { time: 0.425, x: 50, y: 50.25, opacity: 100 }];

it("writes schema 2 with native groups, typed keys, titled layers, stable references and timed captions", async () => {
  const example: unknown = JSON.parse(await readFile(new URL("../../../examples/video/launch.json", import.meta.url), "utf8"));
  const project = makeVideo(example);
  const comp = inspect(JSON.parse(JSON.stringify(project)));
  expect(comp).toMatchObject({ width: 720, height: 1280, duration: 8 * second, frame_rate: { num: 30, den: 1 } });
  expect(comp.layers.at(-1)?.name).toBe("Backdrop");
  expect(comp.layers.find(l => l.name === "Caption 2")).toMatchObject({ in_point: 2.6 * second, out_point: 5 * second });
  const title = comp.layers.find(l => l.name === "Title")?.props.children[0].children[0];
  if (title?.node !== "Prop" || title.value.t !== "Text") throw new Error("Missing title text");
  expect(title.value.v.text).toMatch(/Hear the city\s+wake up/);
  expect(title.value.v.style).toBe("Bold");
  expect(editVideo({ project, changes: { fps: 30 } })).toEqual(project);
});

it("edits a serialized project without discarding custom motion, untouched colors or footage", () => {
  const media = { path: "clips/morning.mp4", width: 1280, height: 720, fps: 24 };
  const input = { ...brief, media, keyframes: { title: keys }, colors: { background: "#001122" } };
  const project = makeVideo(input);
  const saved = JSON.stringify(project);
  const changes = { title: "First light", copy: "Start early", cta: "See times", aspect: "16:9", fps: 60,
    colors: { accent: "#abcdef" }, captions: [{ start: 0.25, end: 1, text: "Good morning." }] };
  const restored: unknown = JSON.parse(saved);
  const variant = editVideo({ project: restored, changes });
  const comp = inspect(variant);
  expect(JSON.stringify(project)).toBe(saved);
  expect(comp).toMatchObject({ width: 1280, height: 720, frame_rate: { num: 60 }, background: [0, 17 / 255, 34 / 255] });
  const title = comp.layers.find(l => l.name === "Title");
  const position = title?.props.children.find(g => g.match === "transform")?.children.find(p => p.match === "position");
  expect(position).toMatchObject({ keys: [
    { time: 0, value: { t: "Vec3", v: [640, 432, 0] } },
    { time: second * 0.425, value: { t: "Vec3", v: [640, 361.8, 0] } },
  ] });
  expect(Object.values(variant.items).find(a => a.kind.type === "Footage")?.kind).toMatchObject({
    type: "Footage", path: media.path, frame_rate: { num: 24, den: 1 },
  });
  expect(JSON.stringify(variant)).toContain("See times");
  expect(editVideo({ project: variant, changes: { media: null, keyframes: { title: null }, captions: [] } }))
    .toEqual(makeVideo({ ...brief, ...changes, colors: { background: "#001122", accent: "#abcdef" }, captions: [] }));
  const scene = compose(input);
  const layers = scene.layers.toSorted((a, b) => Number(a.type === "Footage") - Number(b.type === "Footage"));
  const legacy = nativeProject({ ...scene, layers });
  const top = legacy.items[1].kind.layers[0];
  expect(top.source.type).toBe("Footage");
  expect(editVideo({ project: legacy, changes })).toEqual(variant);
  top.switches.video = false;
  expect(() => editVideo({ project: legacy, changes })).toThrow(/EffectCraft/);
});

it.each([
  ["9:16", 720, 1280], ["16:9", 1280, 720], ["1:1", 1080, 1080], ["4:5", 864, 1080],
] as const)("keeps default text rows separated at %s", (aspect, width, height) => {
  const project = makeVideo({
    ...brief, aspect, title: "Lose yourself in a new part of town",
    copy: "Listen to the baker, the bus driver and the street musician tell the story of your neighborhood.",
    brand: "Daybreak", captions: [{ start: 0, end: 1, text: "How much can you hear when you slow down for a moment?" }],
  });
  const comp = inspect(project);
  expect([comp.width, comp.height]).toEqual([width, height]);
  let bottom = 0;
  for (const name of ["Brand", "Title", "Copy", "Call to action", "Caption 1"]) {
    const groups = comp.layers.find(l => l.name === name)?.props.children;
    const text = groups?.find(g => g.match === "text")?.children[0];
    const position = groups?.find(g => g.match === "transform")?.children.find(p => p.match === "position");
    if (text?.node !== "Prop" || text.value.t !== "Text" || position?.node !== "Prop") throw new Error("Missing text");
    const point = position.keys?.at(-1)?.value ?? position.value;
    if (point.t !== "Vec3") throw new Error("Missing position");
    const { text: content, size } = text.value.v;
    expect(point.v[1] - size * 0.8).toBeGreaterThan(bottom);
    bottom = point.v[1] + size * (0.25 + 1.2 * (content.split("\n").length - 1));
  }
  expect(bottom).toBeLessThan(0.975 * height);
});

it("rejects unsupported documents, unsafe paths and invalid timing before spawning a renderer", async () => {
  for (const invalid of [
    { aspect: "2:1" }, { fps: 0 }, { title: " \n" }, { title: "bad\u0000input" }, { copy: "A".repeat(113) },
    { colors: { accent: "#00ff00;run" } }, { duration: 900 }, { keyframes: { title: keys.toReversed() } },
    { captions: [{ text: "One", start: 0, end: 0.8 }, { text: "Two", start: 0.7, end: 1 }] },
    { captions: [{ text: "One", start: 0.1, end: 4 }] }, { exec: "whoami" },
    ...["file:///secret.png", "https://example.invalid/a.jpg", "../private.png", "/tmp/x.png", "-a.jpg", "a;echo b.png",
      "a/../c.jpg", "a%04d.png", "asset.mp4", "media.m3u8"].map(path => ({ media: { path, width: 8, height: 8 } })),
  ]) expect(() => makeVideo({ ...brief, ...invalid })).toThrow();
  const project = makeVideo(brief);
  expect(() => editVideo({ project, changes: { filters: [] } })).toThrow();
  for (const output of ["pipe:1", "../private.mp4", "https://example.invalid/out.mp4", "a;echo.mp4", "-out.mp4", "file.webm"]) {
    await expect(renderVideo(project, output)).rejects.toThrow(/output path/);
  }
  const modified = { ...project, render_queue: [{ output: "another.mp4" }] };
  expect(() => editVideo({ project: modified, changes: { title: "Other" } })).toThrow(/EffectCraft/);
  await expect(renderVideo(modified, "movie.mp4")).rejects.toThrow(/EffectCraft/);
});

it("keeps the keyed hook and CTA plate in front of an opaque product shot in the editable cut and MP4", async () => {
  const dir = await mkdtemp("effectcraft-test-");
  try {
    const path = join(dir, "shot.png");
    await run("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=red:s=1280x720", "-frames:v", "1", path]);
    const motion = [{ time: 0, x: 50, y: 25, opacity: 100 }, { time: 0.5, x: 50, y: 25, opacity: 0 }];
    const cta = motion.map(k => ({ ...k, y: 34, opacity: 100 }));
    const cut = (title: typeof motion) => versions({
      campaign: "morning",
      brief: { ...brief, aspect: "9:16", media: { path, width: 1280, height: 720 }, brand: "Daybreak",
        captions: [{ start: 0, end: 1, text: "Early start" }] },
      variants: [{ id: "dawn", channel: "tiktok", hook: "GO", keyframes: { title, cta } }],
    }).versions[0].project;
    expect(() => cut(motion.map(k => ({ ...k, opacity: 0 })))).toThrow(/Title overlay/);
    const project = cut(motion);
    const comp = inspect(project);
    expect(comp.layers.map(l => l.name)).toEqual([
      "Playback line", "Caption 1", "Brand", "Call to action", "Copy", "Title", "CTA plate", "Product shot", "Backdrop",
    ]);
    const title = comp.layers.find(l => l.name === "Title")?.props.children;
    expect(title?.find(g => g.match === "text")?.children[0]).toMatchObject({ value: { v: { text: "GO", style: "Bold" } } });
    const transform = title?.find(g => g.match === "transform")?.children;
    expect(transform?.find(p => p.match === "position")).toMatchObject({ keys: [
      { time: 0, value: { v: [360, 320, 0] } }, { time: second / 2, value: { v: [360, 320, 0] } },
    ] });
    expect(transform?.find(p => p.match === "opacity")).toMatchObject({ keys: [
      { time: 0, value: { v: 100 } }, { time: second / 2, value: { v: 0 } },
    ] });
    const movie = await renderVideo(project, join(dir, "cut.mp4"));
    const { stdout: luma } = await run("ffmpeg", ["-v", "error", "-i", movie.output, "-vf", "crop=400:240:160:224,scale=100:60",
      "-pix_fmt", "gray", "-f", "rawvideo", "pipe:1"], { encoding: "buffer" });
    const frameBytes = 100 * 60;
    const hook = (frame: number) => luma.subarray(frame * frameBytes, frame * frameBytes + 100 * 36);
    expect(luma.length).toBe(24 * frameBytes);
    expect(hook(0).filter(y => y > 200).length).toBeGreaterThan(40);
    const halfway = Math.max(...hook(6));
    expect(halfway).toBeGreaterThan(110);
    expect(halfway).toBeLessThan(230);
    expect(Math.min(...hook(23))).toBeGreaterThan(45);
    expect(Math.max(...hook(23))).toBeLessThan(110);
    const plate = luma.subarray(50 * 100, 50 * 100 + 12);
    expect(Math.min(...plate)).toBeGreaterThan(180);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 90000);

it("renders a playable local MP4 with real frame timing, refuses overwrite and handles local footage", async () => {
  const dir = await mkdtemp("effectcraft-test-");
  try {
    const video = join(dir, "first.mp4");
    const project = makeVideo({ ...brief, copy: "100% local: $(echo never) ' [v] ;", keyframes: { title: keys },
      captions: [{ start: 0, end: 0.5, text: "Morning" }, { start: 0.5, end: 1, text: "Evening" }] });
    const receipt = await renderVideo(project, video);
    const bytes = await readFile(video);
    expect(receipt).toMatchObject({ output: video, mediaType: "video/mp4", bytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"), frames: 24 });
    expect(["effectcraft-cli", "ffmpeg"]).toContain(receipt.renderer);
    const { stdout } = await run("ffprobe", ["-v", "error", "-count_frames", "-show_entries",
      "stream=codec_name,width,height,avg_frame_rate,nb_read_frames", "-of", "json", video]);
    expect(JSON.parse(stdout)).toMatchObject({ streams: [
      { codec_name: "h264", width: 720, height: 1280, avg_frame_rate: "24/1", nb_read_frames: "24" },
    ] });
    const { stdout: luma } = await run("ffmpeg", ["-v", "error", "-i", video, "-vf", "crop=720:160:0:530,scale=180:40",
      "-pix_fmt", "gray", "-f", "rawvideo", "pipe:1"], { encoding: "buffer" });
    const frameBytes = 180 * 40;
    expect(luma.length).toBe(24 * frameBytes);
    expect(Math.max(...luma.subarray(0, frameBytes))).toBeLessThan(60);
    expect(Math.max(...luma.subarray(-frameBytes))).toBeGreaterThan(180);
    await expect(renderVideo(project, video)).rejects.toThrow(/exists/);
    const withMedia = editVideo({ project, changes: { media: { path: video, width: 720, height: 1280, fps: 24 }, aspect: "16:9" } });
    const second = await renderVideo(withMedia, join(dir, "second.mp4"));
    expect(second).toMatchObject({ width: 1280, height: 720 });
    const image = join(dir, "still.png");
    await run("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=red:s=80x40", "-frames:v", "1", image]);
    const imageBrief = { ...brief, media: { path: image, width: 80, height: 40 } };
    const still = makeVideo(imageBrief);
    inspect(still);
    const third = await renderVideo(still, join(dir, "third.mp4"));
    expect(third.bytes).toBeGreaterThan(1000);
    const { stdout: sample } = await run("ffmpeg", ["-v", "error", "-i", third.output, "-frames:v", "1",
      "-vf", "crop=32:32:344:304,scale=1:1", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"], { encoding: "buffer" });
    expect(sample[0]).toBeGreaterThan(190);
    expect(sample[1] + sample[2]).toBeLessThan(60);
    const jpg = join(dir, "still.jpg");
    await run("ffmpeg", ["-v", "error", "-i", image, "-frames:v", "1", jpg]);
    const photo = editVideo({ project: still, changes: { media: { ...imageBrief.media, path: jpg } } });
    expect((await renderVideo(photo, join(dir, "fourth.mp4"))).frames).toBe(24);
    const wrong = makeVideo({ ...imageBrief, media: { ...imageBrief.media, width: 10 } });
    await expect(renderVideo(wrong, join(dir, "wrong.mp4"))).rejects.toThrow(/dimensions/);
    const link = join(dir, "alias.png");
    await symlink("still.png", link);
    const alias = makeVideo({ ...imageBrief, media: { ...imageBrief.media, path: link } });
    await expect(renderVideo(alias, join(dir, "alias.mp4"))).rejects.toThrow(/symlinks/);
    const bad = join(dir, "bad.png");
    await writeFile(bad, "#EXTM3U");
    await expect(renderVideo(makeVideo({ ...imageBrief, media: { ...imageBrief.media, path: bad } }), join(dir, "bad.mp4"))).rejects.toThrow();
    expect((await readdir(dir)).sort()).toEqual(["alias.png", "bad.png", "first.mp4", "fourth.mp4", "second.mp4", "still.jpg", "still.png", "third.mp4"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 90000);
