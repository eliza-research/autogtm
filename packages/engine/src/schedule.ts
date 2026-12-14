// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
import { Schema as S } from "effect";
import { selectedPost } from "../gen/engine.ts";
import { active, reading } from "./authority.ts";
import { deliver, type Services } from "./delivery.ts";
import type { Workspace } from "./engine.ts";
import { parse, requireThat } from "./ledger.ts";
import { id, label, type Action } from "./records.ts";

const selection = S.Struct({
  id, fingerprint:id, intent:S.Literals(["rehearse","publish","handoff"]),
  path:S.optionalKey(label), reading:S.optionalKey(reading),
});
const batch = S.Struct({ items:S.Array(selection).check(S.isBetweenLength(1,25)) });

function expectation(simulated:boolean, row:Action) {
  return simulated ? "rehearse" : row.packet.provider ? "publish" : "handoff";
}

export function schedule(workspace:Workspace, productId:string) {
  const tables = workspace.tables(productId);
  const at = workspace.now();
  const paused = !active(tables,productId);
  const posts = tables.actions.list().flatMap(row => {
    const { packet, state, fingerprint } = row;
    if (packet.kind !== "post" || !packet.dueAt || ["Confirmed","Cancelled"].includes(state.phase)) return [];
    const account = tables.accounts.get(packet.accountId);
    const status = state.phase === "Draft" ? "review" : state.phase !== "Approved" ? "reconcile" :
      paused || account.suspended || account.takeover || account.risk > 24 || !account.warmupDay ? "blocked" :
      packet.dueAt > at ? "scheduled" : "due";
    return [{ id:packet.id, fingerprint, intent:expectation(workspace.simulated,row), channel:packet.channel,
      campaign:packet.campaign, accountId:packet.accountId, dueAt:packet.dueAt, asset:packet.asset, status }];
  }).sort((a,b) => a.dueAt - b.dueAt || a.id.localeCompare(b.id));
  return { productId, simulated:workspace.simulated, paused, at, posts };
}

export async function runDue(workspace:Workspace, productId:string, value:unknown, services:Services = {}) {
  const { items } = parse(batch,value);
  const tables = workspace.tables(productId);
  requireThat(new Set(items.map(row => row.id)).size === items.length, "A post can appear only once per run");
  const planned = items.map(item => {
    const row = tables.actions.get(item.id);
    const { packet } = row;
    requireThat(workspace.simulated || !packet.provider || packet.channel !== "linkedin", "LinkedIn members share directly");
    requireThat(selectedPost(packet.kind === "post", !!packet.dueAt, !!row.reviewedBy, item.fingerprint === row.fingerprint, packet.amountCents ?? 0) &&
      item.intent === expectation(workspace.simulated,row), "Select the reviewed version of a scheduled, unpaid post with matching intent");
    return { item, dueAt:packet.dueAt ?? 0 };
  }).sort((a,b) => a.dueAt - b.dueAt);
  const results = [];
  for (const { item, dueAt } of planned) {
    const now = workspace.now();
    const row = tables.actions.get(item.id);
    if (row.state.phase !== "Approved" || dueAt > now) {
      results.push({ id:item.id, status:row.state.phase === "Approved" ? "scheduled" : "skipped", phase:row.state.phase });
      continue;
    }
    try {
      const result = await deliver(workspace,productId,item,services);
      results.push({ id:item.id, status:result.action.state.phase,
        ...("handoff" in result && result.handoff ? {handoff:result.handoff} : {}) });
    } catch {
      const current = tables.actions.get(item.id);
      results.push({ id:item.id, status:"blocked", phase:current.state.phase,
        next: current.state.phase === "Approved" ? "Review policy, account, media and device" : "Verify the receipt before continuing" });
    }
  }
  return { productId, simulated:workspace.simulated, results };
}
