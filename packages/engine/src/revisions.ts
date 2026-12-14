// spec/engine/index.md, "Story: Plan a launch from product evidence"
import { Schema as S } from "effect";
import { reviseBrief } from "../gen/engine.ts";
import { active } from "./authority.ts";
import { sourceUrl } from "./contacts.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { brief, id, label, text, type Tables } from "./records.ts";
import { reserved } from "./spending.ts";
import { parseSource, planLaunch } from "./strategy.ts";

export function revisionHash(value:unknown, revision?:number) {
  return fingerprint(revision ? { revision, value } : value);
}

export function currentBrief(product: {brief:typeof brief.Type; revision?:number}, hash?:string) {
  return hash ? hash === revisionHash(product.brief,product.revision) : !product.revision;
}

export function verifyReferences(next: typeof brief.Type, at:number) {
  const observedOn = new Date(at).toISOString().slice(0,10);
  for (const url of next.evidence ?? []) parseSource({id:"source", url, observedOn, claim:"Evidence reference"}, { recordRefs:next.evidence });
}

const amendment = S.Struct({
  brief, reason:text, preview:S.optionalKey(id), reviewer:S.optionalKey(label),
});

export function reviewBrief(tables:Tables,productId:string,value:unknown,at:number) {
  const { brief:next, preview:expected, reviewer, reason } = parse(amendment,value);
  const current = tables.products.get(productId);
  const { brief:prior } = current;
  requireThat(!!reviewer === !!expected, "Supply the reviewed preview and reviewer together");
  const same = prior.id === next.id && prior.name === next.name && prior.url === next.url &&
    (prior.motion ?? "product") === (next.motion ?? "product") &&
    fingerprint(prior.target ?? null) === fingerprint(next.target ?? null);
  requireThat(same, "Use a new product ID for a different identity or motion");
  requireThat(next.channels.length === new Set(next.channels).size && prior.channels.every(item => next.channels.includes(item)),
    "Preserve existing channels and add only distinct channels");
  requireThat(prior.evidence?.every(item => next.evidence?.includes(item)) ?? true, "Preserve historical evidence references");
  for (const experiment of prior.audiences ?? []) {
    requireThat(next.audiences?.some(item => fingerprint(item) === fingerprint(experiment)),
      "Preserve existing experiments and add a new audience and campaign for a changed hypothesis");
  }
  const existing = new Set(prior.audiences?.map(item => item.campaign));
  const added = next.audiences?.filter(item => !existing.has(item.campaign));
  if (added?.length) {
    const used = new Set([
      ...tables.actions.list().map(row => row.packet.campaign),
      ...tables.opportunities.list().map(row => row.campaign),
      ...tables.analyticsSources.list().map(row => row.campaign),
    ]);
    requireThat(added.every(item => !used.has(item.campaign)), "Use new campaigns to avoid reassigning historical outcomes");
  }
  sourceUrl(next.url);
  verifyReferences(next,at);
  const plan = planLaunch(next);
  const version = revisionHash(plan,(current.revision ?? 0) + 1);
  const outstanding = tables.actions.list().filter(row => !row.erased && ["Draft","Approved"].includes(row.state.phase));
  const busy = tables.actions.list().some(reserved) || tables.tasks.list().some(task => task.status === "leased" && task.expires > at);
  const changed = fingerprint(prior) !== fingerprint(next);
  const canCommit = reviseBrief(true,active(tables,productId),same,busy,changed);
  const revision = (current.revision ?? 0) + 1;
  const affected = outstanding.map(row => row.packet.id);
  const preview = fingerprint({ current, next, reason, revision, version, affected, busy, canCommit });
  const result = { preview, previous:prior, brief:next, revision, busy, canCommit, tasks:plan.length, staleActions:affected };
  if (!reviewer) return { ...result, committed:false };
  requireThat(reviseBrief(expected === preview,active(tables,productId),same,busy,changed),
    "Review a changed brief with a fresh preview after resolving active work");
  if (!current.revision) tables.revisions.put("0",{ brief:prior, version:current.version, at:current.created,
    reviewer:"initial operator", reason:"Original launch", revision:0 },at,"initial brief");
  tables.revisions.put(String(revision),{brief:next,version,reviewer,reason,revision,at},at,"brief change reviewed");
  tables.products.put(productId,{...current,brief:next,version,revision,revised:at},at,"updated brief");
  return { ...result, committed:true };
}
