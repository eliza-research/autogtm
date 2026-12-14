// spec/engine/index.md, "Story: Plan a launch from product evidence"
import { readFileSync } from "node:fs";
import { Schema as S } from "effect";
import { motion as motionId, play, type Target } from "./records.ts";

const catalog = S.Struct({ plays: S.Record(motionId, S.NonEmptyArray(play)) });
const path = new URL("../../../resources/research/expansion.json", import.meta.url);
const { plays } = S.decodeUnknownSync(catalog)(JSON.parse(readFileSync(path, "utf8")));
const byMotion = new Map(Object.entries(plays));

export function playsFor(motion: string | Target) {
  const entries = typeof motion === "string" ? byMotion.get(motion) : motion.plays ?? [];
  if (!entries) throw new Error("Unknown motion");
  return entries.map(entry => ({ ...entry, deliverables: [...entry.deliverables] }));
}
