// spec/app/index.md, "Story: Navigate and operate the unified workspace"
import type { ToneKind } from "./types.ts";

export function toneBgClass(tone: ToneKind): string {
  if (tone === "ok") return "bg-ok text-primary-foreground";
  if (tone === "warn") return "bg-warn text-primary-foreground";
  if (tone === "destructive") return "bg-destructive text-destructive-foreground";
  if (tone === "info") return "bg-info text-primary-foreground";
  return "bg-primary text-primary-foreground";
}

export function toneWashClass(tone: ToneKind): string {
  if (tone === "ok") return "bg-ok-wash text-ok";
  if (tone === "warn") return "bg-warn-wash text-warn";
  if (tone === "destructive") return "bg-destructive-wash text-destructive";
  if (tone === "info") return "bg-accent text-info";
  return "bg-accent text-primary";
}

export function toneVar(tone: ToneKind): string {
  if (tone === "ok") return "var(--ok)";
  if (tone === "warn") return "var(--warn)";
  if (tone === "destructive") return "var(--destructive)";
  if (tone === "info") return "var(--info)";
  return "var(--primary)";
}

export function initialsOf(name: string): string {
  const parts = name.replace(/[^a-zA-Z0-9 ]/g, "").trim().split(/\s+/);
  if (parts.length >= 2 && parts[0] && parts[1]) {
    return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
  }
  return (parts[0] ?? "?").slice(0, 2).toUpperCase();
}

export function hashTone(seed: string): ToneKind {
  const tones: readonly ToneKind[] = ["primary", "ok", "info", "warn", "destructive"];
  let h = 0;
  for (let i = 0; i < seed.length; i += 1) {
    h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return tones[h % tones.length] ?? "primary";
}
