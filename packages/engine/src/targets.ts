// spec/engine/index.md, "Story: Plan a launch from product evidence"
// spec/engine/index.md, "Story: Qualify a job, recruiting mandate or compute deal"
import { Schema as S } from "effect";
import { audienceMatch, targetAdvance } from "../gen/engine.ts";
import { requireThat } from "./ledger.ts";
import { motion, type Experiment, type Target } from "./records.ts";

const distinct = (values: readonly string[]) => new Set(values).size === values.length;

export function validateTarget(adapter: Target) {
  requireThat(!S.is(motion)(adapter.id) && adapter.id !== "custom", "Use a distinct target ID outside the built-in motions");
  requireThat(adapter.stages[0] === "research" && !adapter.stages.includes("lost") && distinct(adapter.stages),
    "Use an ordered list of distinct stages starting at research. Loss is handled separately");
  requireThat(distinct(adapter.roles), "Choose distinct contact roles");
  const keys = adapter.requirements.map(item => item.key);
  requireThat(distinct(keys) && !keys.some(key => ["contact", "milestone"].includes(key)),
    "Use distinct evidence keys. Contact and milestone are reserved");
  requireThat(distinct(adapter.plays?.map(item => item.id) ?? []), "Use distinct play IDs");
}

export function targetStep(adapter: Target, from: string, to: string, ready: boolean) {
  const { stages } = adapter;
  return targetAdvance(ready, stages.indexOf(from), stages.indexOf(to), stages.length - 1, to === "lost");
}

export function terminal(stage: string, adapter?: Target) {
  return stage === "lost" || (adapter ? stage === adapter.stages.at(-1) : ["accepted", "won", "committed"].includes(stage));
}

export function validateExperiments(experiments: readonly Experiment[], channels: string[]) {
  requireThat(experiments.length && distinct(experiments.map(entry => entry.id)) && distinct(experiments.map(entry => entry.campaign)),
    "Each audience needs a distinct ID and campaign");
  for (const entry of experiments) {
    requireThat(entry.channels.length && distinct(entry.channels) && entry.channels.every(channel => channels.includes(channel)),
      "Choose distinct audience channels from the product brief");
  }
}

export function experimentFor(brief: { audiences?: readonly Experiment[] }, campaign?: string, channel?: string) {
  if (!brief.audiences) return;
  const experiment = brief.audiences.find(entry =>
    audienceMatch(entry.campaign, campaign ?? "", channel === undefined || entry.channels.includes(channel)));
  requireThat(experiment, "Use a configured audience campaign and channel for this product");
  return experiment;
}

export function audienceTask(key: string, experiment?: Experiment) {
  return experiment ? experiment.id + "." + key : key;
}
