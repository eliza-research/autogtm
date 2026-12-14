// spec/engine/index.md, "Story: Produce and track marketing videos"
import { Schema as S } from "effect";
import { parse, requireThat } from "./ledger.ts";

export const screens = { "9:16": [720, 1280], "16:9": [1280, 720], "1:1": [1080, 1080], "4:5": [864, 1080] } as const;
export const ticks = 254_016_000_000;

const line = (max: number) => S.NonEmptyString.check(S.isTrimmed(), S.isMaxLength(max), S.isPattern(/^[^\p{Cc}\p{Cs}\p{Zl}\p{Zp}]+$/u));
const color = S.String.check(S.isPattern(/^#[\da-fA-F]{6}$/));
const seconds = S.Number.check(S.isBetween({ minimum: 0, maximum: 60 }), S.isMultipleOf(0.001));
const percent = S.Number.check(S.isBetween({ minimum: 0, maximum: 100 }), S.isMultipleOf(0.01));
const dimension = S.Int.check(S.isBetween({ minimum: 1, maximum: 4096 }));
const fps = S.Literals([24, 25, 30, 50, 60]);
const opt = S.optionalKey;
const footage = S.Struct({
  path: line(240).check(S.isPattern(/^(?:[\w][\w -]*\/)*[\w][\w .-]*\.(?:png|jpe?g|mp4)$/i)),
  width: dimension, height: dimension, fps: opt(fps),
});
const motion = S.Array(S.Struct({ time: seconds, x: percent, y: percent, opacity: percent })).check(S.isBetweenLength(2, 24));
const fields = {
  brand: opt(S.NullOr(line(30))),
  aspect: opt(S.Literals(["9:16", "16:9", "1:1", "4:5"])),
  duration: opt(S.Int.check(S.isBetween({ minimum: 1, maximum: 60 }))),
  fps: opt(fps),
  colors: opt(S.Struct({ background: opt(color), foreground: opt(color), accent: opt(color) })),
  captions: opt(S.Array(S.Struct({ start: seconds, end: seconds, text: line(72) })).check(S.isMaxLength(60))),
  media: opt(S.NullOr(footage)),
  keyframes: opt(S.Struct({ title: opt(S.NullOr(motion)), copy: opt(S.NullOr(motion)), cta: opt(S.NullOr(motion)) })),
};
export const brief = S.Struct({ title: line(56), copy: line(112), cta: line(26), ...fields });
export const edit = S.Struct({
  project: S.Unknown,
  changes: S.Struct({ title: opt(brief.fields.title), copy: opt(brief.fields.copy), cta: opt(brief.fields.cta), ...fields }),
});

export type Frame = typeof motion.Type[number];
type Layer = {
  name: string;
  start: number;
  end: number;
  keys: readonly Frame[];
  custom?: boolean;
} & (
  | { type: "Text"; text: string; color: string; bold: boolean; size: number }
  | { type: "Solid"; color: string; width: number; height: number }
  | { type: "Footage"; media: typeof footage.Type; scale: number }
);

function fit(text: string, width: number, cap: number, rows: number, maxHeight = cap) {
  const units = (s: string) => Array.from(s).reduce((sum, c) =>
    sum + (/[iljtfr .,!:']/u.test(c) ? 0.43 : /[a-z0-9]/u.test(c) && !/[wm]/u.test(c) ? 0.66 : /[A-Z]/u.test(c) && !/[WM]/u.test(c) ? 0.79 : 1.08), 0);
  for (let size = Math.floor(cap); size >= 16; size--) {
    const lines = [""];
    for (const word of text.split(" ")) {
      const i = lines.length - 1;
      const next = lines[i] ? lines[i] + " " + word : word;
      if (lines[i] && units(next) * size > width) lines.push(word);
      else lines[i] = next;
    }
    const height = (lines.length - 1) * size * 1.2;
    if (lines.length <= rows && height + size <= maxHeight && lines.every(l => units(l) * size <= width) && lines.join(" ") === text) {
      return { text: lines.join("\n"), size, height };
    }
  }
  throw new Error("Text does not fit the composition. Shorten the line or split long words");
}

export function compose(value: unknown) {
  const input = parse(brief, value);
  const { title, copy, cta, brand, media, duration = 8, fps = 30, captions = [], keyframes = {} } = input;
  const { background = "#101531", foreground = "#fff9ee", accent = "#acfa75" } = input.colors ?? {};
  requireThat([foreground, accent].every(c => c.toLowerCase() !== background.toLowerCase()), "Text and accent colors must differ from the background");
  const [width, height] = screens[input.aspect ?? "9:16"];
  const wide = width > height;
  const short = Math.min(width, height);
  const layers: Layer[] = [];
  const key = (time: number, x: number, y: number, opacity = 100) => ({ time, x, y, opacity });
  const still = (x: number, y: number) => [key(0, x, y)];
  const enter = (x: number, y: number, at: number, custom?: readonly Frame[] | null) => {
    if (custom) {
      let last = -1;
      for (const frame of custom) {
        requireThat(frame.time > last && frame.time <= duration, "Keyframes must be strictly ordered and within the video");
        last = frame.time;
      }
      return custom.map(k => key(k.time, k.x * width / 100, k.y * height / 100, k.opacity));
    }
    const t = Math.min(1, duration / 3);
    return [key(at * t, x, y + short * 0.048, at === 0 ? 72 : 0), key((at + 0.24) * t, x, y + short * 0.006, 88), key((at + 0.42) * t, x, y)];
  };
  function solid(name: string, color: string, w: number, h: number, keys: readonly Frame[]) {
    layers.push({ type: "Solid", name, start: 0, end: duration, keys, color, width: Math.round(w), height: Math.round(h) });
  }
  const cx = Math.round(width * (wide ? 0.306 : 0.5));
  const span = width * (wide ? 0.49 : 0.84);
  const heroX = Math.round(width * (wide ? 0.772 : 0.5));
  const heroY = Math.round(height * (wide ? 0.445 : 0.25));
  const heroW = width * (wide ? 0.34 : 0.82);
  const heroH = height * (wide ? 0.61 : 0.26);
  solid("Backdrop", background, width, height, still(width / 2, height / 2));
  if (media) {
    requireThat(/\.mp4$/i.test(media.path) === (media.fps !== undefined), "Supply media.fps for MP4 only");
    const scale = Math.min(heroW / media.width, heroH / media.height);
    layers.push({ type: "Footage", name: "Product shot", start: 0, end: duration, media, scale, keys: still(heroX, heroY) });
  } else {
    const count = 13;
    for (let i = 0; i < count; i++) {
      const x = heroX + (i - 6) * heroW / count;
      const h = heroH * (0.13 + 0.51 * Math.sin(Math.PI * (i + 1) / (count + 1)) ** 2);
      const keys = Array.from({ length: duration * 2 + 1 }, (_, j) => {
        const wave = Math.sin(j * Math.PI / 2 - i * 0.65);
        return key(j / 2, x, heroY + wave * heroH * 0.16, 76 + wave * 24);
      });
      solid("Pulse " + (i + 1), i === 6 ? foreground : accent, heroW * 0.68 / count, h, keys);
    }
  }
  const heading = fit(title, span, short * 0.108, 2, height * (wide ? 0.224 : 0.144));
  const body = fit(copy, span, short * 0.046, 3, height * (wide ? 0.145 : 0.102));
  const button = fit(cta, span * 0.79, short * 0.044, 1);
  const titleY = height * (wide ? 0.355 : 0.496) - heading.height / 2 + heading.size * 0.34;
  const bodyY = height * (wide ? 0.558 : 0.632) - body.height / 2 + body.size * 0.34;
  const buttonKeys = enter(cx, height * (wide ? 0.756 : 0.77) + button.size * 0.34, 0.88, keyframes.cta);
  solid("CTA plate", accent, span * 0.89, short * 0.099, buttonKeys.map(k => ({ ...k, y: k.y - button.size * 0.34 })));
  function text(name: string, layout: { text: string; size: number }, color: string, bold: boolean, keys: readonly Frame[],
    custom = false, start = 0, end = duration) {
    layers.push({ type: "Text", name, start, end, keys, custom, color, bold, text: layout.text, size: layout.size });
  }
  text("Title", heading, foreground, true, enter(cx, titleY, 0, keyframes.title), !!keyframes.title);
  text("Copy", body, foreground, false, enter(cx, bodyY, 0.4, keyframes.copy), !!keyframes.copy);
  text("Call to action", button, background, true, buttonKeys, !!keyframes.cta);
  if (brand) text("Brand", fit(brand, span, short * 0.036, 1), accent, true, still(cx, height * (wide ? 0.135 : 0.082)));
  const firstFrame = (time: number) => Math.ceil(Math.round(time * 1000) * fps / 1000);
  let end = 0;
  for (const [i, caption] of captions.entries()) {
    requireThat(caption.start >= end && caption.end <= duration && firstFrame(caption.start) < firstFrame(caption.end),
      "Captions must be ordered, non-overlapping, visible for a frame and within the video");
    const layout = fit(caption.text, width * 0.86, short * 0.038, 2, height * 0.086);
    text("Caption " + (i + 1), layout, foreground, false, still(width / 2, height * 0.9 - layout.height / 2), false, caption.start, caption.end);
    end = caption.end;
  }
  solid("Playback line", accent, width, Math.max(4, short * 0.008), [
    key(0, -width / 2, height * 0.975), key(duration, width / 2, height * 0.975),
  ]);
  return { title, width, height, fps, duration, background, layers };
}

export type Scene = ReturnType<typeof compose>;
