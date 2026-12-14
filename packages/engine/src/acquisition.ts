// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
import { acquisitionBasis, attributable } from "../gen/engine.ts";
import { requireThat } from "./ledger.ts";
import type { Action, Tables } from "./records.ts";

type Result = ReturnType<Tables["results"]["get"]>;
const conversions = new Set(["signup", "activation", "sale", "hire", "funded"]);

export function acquisitionOwners(actions: Map<string, Action>, rows: Result[]) {
  const refunded = new Map<string, number>();
  for (const row of rows) {
    if (row.event !== "refund" || !row.originalId) continue;
    const total = (refunded.get(row.originalId) ?? 0) + (row.valueCents ?? 0);
    requireThat(Number.isSafeInteger(total), "Refund aggregate exceeds safe precision");
    refunded.set(row.originalId, total);
  }
  const eligible = rows.filter(row => {
    const action = actions.get(row.actionId);
    return action && attributable(action.packet.kind, action.state.phase === "Confirmed") && conversions.has(row.event) &&
      (row.event !== "sale" || (refunded.get(row.id) ?? 0) < (row.valueCents ?? 0));
  });
  const known = new Set(eligible.filter(row => row.subject).map(row => row.actionId));
  const owners = new Map<string, string>();
  for (const row of eligible) {
    const contact = actions.get(row.actionId)?.packet.contactId;
    const basis = acquisitionBasis(!!contact, !!row.subject, known.has(row.actionId));
    if (basis === "contact" && contact) owners.set(row.id, "contact:" + contact);
    if (basis === "subject" && row.subject) owners.set(row.id, "subject:" + row.subject);
    if (basis === "publication") owners.set(row.id, "publication:" + row.actionId);
  }
  return owners;
}
