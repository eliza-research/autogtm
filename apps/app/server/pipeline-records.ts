// spec/app/index.md, "Each message sits in one list"
import { DatabaseSync } from "node:sqlite";
import { onHold, waitingComment } from "../src/console/messages.ts";
import { readPost, settleFirst } from "../src/console/post.ts";
import type { EngineView, PipelineView, SignedOut } from "../src/console/view.ts";
import { isRecord, num, optStr, str } from "./ledger-reader.ts";

type Body = Record<string, unknown>;
type Letter = PipelineView["drafts"][number];

export function openLedger<T>(dbPath: string, read: (db: DatabaseSync) => T) {
  const db = new DatabaseSync(dbPath, { readOnly: true, timeout: 5000 });
  try {
    return read(db);
  } finally {
    db.close();
  }
}

export function record(row: unknown): Body {
  const data: unknown = isRecord(row) && typeof row.data === "string" ? JSON.parse(row.data) : undefined;
  return isRecord(data) ? data : {};
}

export const readRecords = (dbPath: string, project: string, collection: string) => openLedger(dbPath, db =>
  db.prepare("SELECT data FROM documents WHERE scope=? AND collection=? ORDER BY key").all(project, collection).map(record));

export const readRecord = (dbPath: string, project: string, collection: string, key: string) => record(openLedger(dbPath, db =>
  db.prepare("SELECT data FROM documents WHERE scope=? AND collection=? AND key=?").get(project, collection, key)));

export const changed = "This changed in another window.";

export const commentsWaiting = (dbPath: string, project: string) =>
  readRecords(dbPath, project, "meta-triage").filter(row => waitingComment({ status: str(row.status) })).length;

// spec/app/index.md, "A project asks for a person while anything waits"
export function signedOutAccounts(dbPath: string, project: string): SignedOut[] {
  const kept = readRecords(dbPath, project, "account-profile");
  const older = readRecords(dbPath, project, "gojiberry-account-roster").filter(row => !kept.some(item => str(item.id) === str(row.id)));
  return [
    ...kept.filter(row => row.login === "needs-login").map(row => ({ id: str(row.id), channel: str(row.channel), sender: str(row.sender) })),
    ...older.filter(row => row.loginStatus === "needs_login").map(row => ({ id: str(row.id), channel: str(row.platform), sender: str(row.handleOrEmail) })),
  ];
}

// spec/app/index.md, "Approval covers the text on the screen"
function uncheckedMedia(dbPath: string, project: string, asset: string) {
  const media = asset ? readRecord(dbPath, project, "creative", asset) : {};
  const missing = [media.safetyLintPass === true ? "" : "safety", media.qaApproved === true ? "" : "quality"].filter(Boolean);
  if (!media.id || !missing.length) return "";
  const kind = str(readRecord(dbPath, project, "media", asset).format).startsWith("video/") ? "video" : "picture";
  return "The " + missing.join(" and ") + (missing.length > 1 ? " checks on this " + kind + " have" : " check on this " + kind + " has") + " not passed yet.";
}

const unsure = "Check whether this went out, then say what happened.";
const states: Partial<Record<string, readonly [Letter["state"], string]>> = {
  Draft: ["to-approve", "Read and approve this exact text."],
  Approved: ["ready-to-click", "Approved. Post it by hand, then say what happened."],
  Reserved: ["ready-to-click", "Approved. Post it by hand, then say what happened."],
  Uncertain: ["ready-to-click", unsure],
  Confirmed: ["sent", "Confirmed as sent."],
};

export function withPosts(dbPath: string, project: string, view: EngineView, stopped: boolean): PipelineView {
  const packets = new Map(readRecords(dbPath, project, "action").filter(row => row.erased !== true).map(row => {
    const packet = isRecord(row.packet) ? row.packet : {};
    return [str(packet.id), {
      packet, phase: isRecord(row.state) ? str(row.state.phase) : "", created: num(row.created), sentAt: num(row.verifiedAt), proof: optStr(row.receipt), result: str(row.result),
    }] as const;
  }));
  const senders = new Map(readRecords(dbPath, project, "account").map(row => [str(row.id), str(row.sender)]));
  const labels = (id: string) => {
    const { packet = {}, phase = "", sentAt = 0, proof = null } = packets.get(id) ?? {};
    const target = optStr(packet.target);
    return {
      from: optStr(packet.sender) ?? (senders.get(str(packet.accountId)) || null), accountId: str(packet.accountId), campaign: str(packet.campaign),
      to: target === "public" ? null : target, asset: optStr(packet.asset), approved: phase === "Approved" || phase === "Reserved",
      claimed: phase === "Reserved" || phase === "Uncertain", unsure: phase === "Uncertain",
      sentAt: phase === "Confirmed" && sentAt ? sentAt : null, proof: phase === "Confirmed" ? proof : null,
    };
  };
  const lastOf = new Map([...packets.values()].sort((a, b) => a.created - b.created).map(row => [str(row.packet.contactId), row]));
  const skipped = Object.fromEntries([...lastOf].flatMap(([id, { phase, result }]) => id && phase === "Cancelled" && result ? [[id, result]] : []));
  const listed = new Set(view.drafts.map(row => row.actionId));
  const letters = view.drafts.map((row): Letter => {
    const label = labels(row.actionId);
    const { state = row.state, reason = row.reason } = label.unsure ? { state: "ready-to-click" as const, reason: unsure } : {};
    return { ...row, contactId: row.contactId || null, subject: row.subject || null, state, reason, ...label };
  });
  const posts = [...packets].flatMap(([actionId, { packet, phase, created }]): Letter[] => {
    const place = states[phase];
    if (listed.has(actionId) || !place || packet.contactId || !["post", "comment"].includes(str(packet.kind))) return [];
    const body = str(packet.body);
    const { unresolved } = readPost(body);
    const label = labels(actionId);
    const held = phase !== "Draft" && phase !== "Approved" ? ""
      : (phase === "Draft" && unresolved ? settleFirst(unresolved) : uncheckedMedia(dbPath, project, label.asset ?? "")) || (stopped ? onHold : "");
    return [{
      actionId, contactId: null, channel: str(packet.channel), subject: optStr(packet.subject), body, createdAt: created,
      state: held ? "held" : place[0], reason: held || place[1], ...label,
    }];
  });
  const address = ({ actionId, contactId, channel }: EngineView["messages"][number]) => {
    const { profiles } = actionId || !contactId ? {} : readRecord(dbPath, project, "contact", contactId);
    return optStr(packets.get(actionId ?? "")?.packet.target) ?? (isRecord(profiles) ? optStr(profiles[channel ?? "email"]) : null);
  };
  return {
    ...view, skipped, messages: view.messages.map(row => ({ ...row, address: address(row) })),
    drafts: [...letters, ...posts].sort((a, b) => b.createdAt - a.createdAt),
  };
}
