// spec/engine/index.md, "Story: Produce and track marketing videos"
import { isDeepStrictEqual } from "node:util";
import { Schema as S } from "effect";
import { compose, screens, ticks, type Frame, type Scene } from "./effectcraft-scene.ts";
import { requireThat } from "./ledger.ts";

const rgb = (hex: string) => [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
const hex = (channels: readonly number[]) => "#" + channels.slice(0, 3).map(c => Math.round(255 * c).toString(16).padStart(2, "0")).join("");
const tick = (time: number) => Math.round(time * ticks);
const rate = (num: number) => ({ num, den: 1 });
const vec = (x: number, y: number, z = 0) => ({ t: "Vec3", v: [x, y, z] } as const);
const scalar = (v: number) => ({ t: "Scalar", v } as const);

type Layer = Scene["layers"][number];
type Source = { type: "Text" } | { type: "Solid" | "Footage"; item: number };
type Asset = {
  id: number; name: string; label: string;
  kind: { width: number; height: number; pixel_aspect: number } & (
    | { type: "Solid"; color: number[] }
    | {
      type: "Footage"; path: string; kind: "Video" | "Still"; frame_rate: ReturnType<typeof rate>;
      duration: number; has_video: boolean; has_audio: boolean; alpha: "Ignore" | "Straight";
    }
  );
};

function properties(uid: () => number, layer: Layer) {
  const group = (match: string, name: string) => ({
    uid: uid(), match, name, kind: { kind: "Plain" }, enabled: true,
  });
  const prop = (match: string, name: string) => ({ node: "Prop" as const, uid: uid(), match, name });
  const [x, y] = layer.type === "Text" ? [0, 0] : layer.type === "Solid" ? [layer.width / 2, layer.height / 2] :
    [layer.media.width / 2, layer.media.height / 2];
  const scale = layer.type === "Footage" ? layer.scale * 100 : 100;
  function animated<T>(read: (frame: Frame) => T) {
    return {
      value: read(layer.keys[0]),
      keys: layer.keys.length === 1 ? [] : layer.keys.map(k => ({
        time: tick(k.time), value: read(k), in_interp: "Linear", out_interp: "Linear", spatial_auto: false,
      })),
    };
  }
  const point = { ui: { kind: "Point" }, spatial: true, shown_dims: 2 };
  const transform = {
    node: "Group" as const, ...group("transform", "Transform"),
    children: [
      { ...prop("anchor", "Anchor Point"), ...point, value: vec(x, y) },
      { ...prop("position", "Position"), ...point, ...animated(k => vec(k.x, k.y)) },
      { ...prop("scale", "Scale"), ui: { kind: "Percent" }, shown_dims: 2, value: vec(scale, scale, 100) },
      { ...prop("rotation", "Rotation"), ui: { kind: "Angle" }, value: scalar(0) },
      { ...prop("opacity", "Opacity"), ...animated(k => scalar(k.opacity)),
        ui: { kind: "Slider", min: 0, max: 100, slider_min: 0, slider_max: 100, decimals: 0 } },
    ],
  };
  const text = layer.type === "Text" ? [{
    node: "Group" as const, ...group("text", "Text"),
    children: [{
      ...prop("sourceText", "Source Text"), ui: { kind: "Text" }, hold_only: true,
      value: { t: "Text" as const, v: {
        text: layer.text, font: "Inter", style: layer.bold ? "Bold" : "Regular",
        size: layer.size, leading: layer.size * 1.2, justify: "Center", apply_fill: true, fill: [...rgb(layer.color), 1],
      } },
    }, { node: "Group" as const, ...group("animators", "Animators"), children: [] }],
  }] : [];
  return {
    ...group("layer", layer.name),
    children: [...text, { node: "Group" as const, ...group("masks", "Masks"), children: [] },
      { node: "Group" as const, ...group("effects", "Effects"), children: [] }, transform],
  };
}

export function nativeProject(scene: Scene) {
  const duration = tick(scene.duration);
  const poster = tick(Math.round(Math.min(1.5, scene.duration / 2) * scene.fps) / scene.fps);
  const assets: Record<number, Asset> = {};
  let next = 2;
  const uid = () => next++;
  function source(layer: Layer): Source {
    if (layer.type === "Text") return { type: "Text" };
    const id = uid();
    if (layer.type === "Solid") {
      assets[id] = { id, name: layer.name, label: "Lavender", kind: {
        type: "Solid", color: rgb(layer.color), width: layer.width, height: layer.height, pixel_aspect: 1,
      } };
    } else {
      const { path, width, height, fps } = layer.media;
      assets[id] = { id, name: layer.name, label: "Aqua", kind: {
        type: "Footage", kind: fps ? "Video" : "Still", path, width, height, pixel_aspect: 1, frame_rate: rate(fps ?? scene.fps),
        duration, has_video: true, has_audio: false, alpha: fps ? "Ignore" : "Straight",
      } };
    }
    return { type: layer.type, item: id };
  }
  const layers = scene.layers.map(layer => ({
    id: uid(), name: layer.name, name_follows_text: false, source: source(layer),
    label: layer.type === "Text" ? "Yellow" : layer.type === "Solid" ? "Lavender" : "Aqua",
    comment: layer.custom ? "Custom motion" : "",
    start_time: 0, in_point: tick(layer.start), out_point: tick(layer.end), stretch: 100,
    switches: {
      video: true, audio: false, solo: false, locked: false, shy: false, collapse: false, quality: "Best",
      sampling: "Bilinear", effects: true, frame_blend: "Off", motion_blur: false, adjustment: false, three_d: false, guide: false,
    },
    blend_mode: "Normal", props: properties(uid, layer),
  })).reverse();
  const comp = {
    id: 1, name: scene.title, label: "Sandstone",
    kind: {
      type: "Comp" as const, width: scene.width, height: scene.height, pixel_aspect: 1, frame_rate: rate(scene.fps), duration,
      display_start: 0, background: rgb(scene.background), work_area: [0, duration], poster_time: poster, layers,
      shutter_angle: 180, shutter_phase: -90, motion_blur_samples: 16,
    },
  };
  const items: Record<number, Asset | typeof comp> & { 1: typeof comp } = { 1: comp, ...assets };
  return {
    schema: 2 as const,
    settings: { bit_depth: "Bpc8", linearize: false, time_display: "Timecode", frame_start: 0, audio_sample_rate: 48000 },
    items, next_id: next, activeComp: 1, openComps: [1], compTimes: { 1: poster },
  };
}

const channel = S.Number.check(S.isBetween({ minimum: 0, maximum: 1 }));
const vector = S.Tuple([S.Number, S.Number, S.Number]);
const key = S.Struct({ time: S.Int, value: S.Struct({ v: S.Union([vector, S.Number]) }) });
const doc = S.Struct({ text: S.String.check(S.isMaxLength(120)), fill: S.Tuple([channel, channel, channel, channel]) });
const group = S.Struct({
  match: S.String,
  children: S.Array(S.Struct({ match: S.String, keys: S.optionalKey(S.Array(key).check(S.isMaxLength(121))), value: S.optionalKey(S.Unknown) })),
});
const layer = S.Struct({
  name: S.String, comment: S.String, in_point: S.Int, out_point: S.Int, props: S.Struct({ children: S.Array(group) }),
});
const frameRate = S.Struct({ num: S.Int });
const composition = S.Struct({
  width: S.Int, height: S.Int, duration: S.Int, frame_rate: frameRate, background: vector,
  layers: S.Array(layer).check(S.isMaxLength(82)),
});
const project = S.Struct({ schema: S.Literal(2), items: S.Record(S.String, S.Struct({
  name: S.String, kind: S.Struct({
    type: S.String, color: S.optionalKey(vector), path: S.optionalKey(S.String), width: S.Int, height: S.Int,
    frame_rate: S.optionalKey(frameRate), kind: S.optionalKey(S.String),
  }),
})) });
const unsupported = "Expected an unmodified AutoGTM EffectCraft project. Use editVideo for variants or EffectCraft for custom projects";

function read(value: unknown) {
  const { items } = S.decodeUnknownSync(project)(value);
  const comp = S.decodeUnknownSync(S.Struct({ items: S.Struct({ "1": S.Struct({ kind: composition }) }) }))(value).items["1"].kind;
  const aspect = Object.entries(screens).find(([, [w, h]]) => w === comp.width && h === comp.height)?.[0];
  const find = (name: string) => comp.layers.find(l => l.name === name);
  function source(name: string) {
    const source = find(name)?.props.children.find(g => g.match === "text")?.children.find(p => p.match === "sourceText");
    return S.decodeUnknownSync(S.Struct({ v: doc }))(source?.value).v;
  }
  const line = (name: string) => source(name).text.replaceAll("\n", " ");
  function motion(name: string) {
    const layer = find(name);
    if (layer?.comment !== "Custom motion") return null;
    const transform = layer.props.children.find(g => g.match === "transform")?.children;
    const position = transform?.find(p => p.match === "position")?.keys;
    const opacity = transform?.find(p => p.match === "opacity")?.keys;
    requireThat(position && opacity, unsupported);
    return position.map(({ time, value }, i) => {
      const alpha = opacity[i]?.value.v;
      requireThat(typeof value.v !== "number" && typeof alpha === "number", unsupported);
      return {
        time: time / ticks, x: Math.round(value.v[0] * 10000 / comp.width) / 100,
        y: Math.round(value.v[1] * 10000 / comp.height) / 100, opacity: alpha,
      };
    });
  }
  const assets = Object.values(items);
  const accent = assets.find(a => a.name === "CTA plate" && a.kind.type === "Solid")?.kind.color;
  const media = assets.find(a => a.kind.type === "Footage")?.kind;
  requireThat(accent && aspect, unsupported);
  const input = {
    title: line("Title"), copy: line("Copy"), cta: line("Call to action"), brand: find("Brand") ? line("Brand") : null,
    aspect, duration: comp.duration / ticks, fps: comp.frame_rate.num,
    colors: { background: hex(comp.background), foreground: hex(source("Title").fill), accent: hex(accent) },
    captions: comp.layers.filter(l => l.name.startsWith("Caption ")).reverse().map(l => ({
      start: l.in_point / ticks, end: l.out_point / ticks, text: line(l.name),
    })),
    media: media ? { path: media.path, width: media.width, height: media.height, ...(media.kind === "Video" && { fps: media.frame_rate?.num }) } : null,
    keyframes: { title: motion("Title"), copy: motion("Copy"), cta: motion("Call to action") },
  };
  const scene = compose(input);
  const native = nativeProject(scene);
  if (!isDeepStrictEqual(native, value)) {
    const shot = scene.layers.find(l => l.type === "Footage");
    requireThat(shot, unsupported);
    const legacy = nativeProject({ ...scene, layers: [...scene.layers.filter(l => l !== shot), shot] });
    requireThat(isDeepStrictEqual(legacy, value), unsupported);
  }
  return { native, scene, input };
}

export function readVideo(value: unknown) {
  try { return read(value); }
  catch { throw new Error(unsupported); }
}
