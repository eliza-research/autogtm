// spec/app/index.md, "Copied threads wait beside replies"
import { otherSide } from "../gen/app.ts";
import { movedKey } from "../src/console/inbox-items.ts";
import { copiedInbox, type CopiedInbox, threadResult, type ThreadChange } from "../src/console/view.ts";
import { Schema as S } from "effect";
import { EngineFailure } from "./engine-runner.ts";
import { isRecord } from "./ledger-reader.ts";
import type { Scope } from "./pipeline-bridge.ts";

const refuse = (status: number, message: string): never => { throw new EngineFailure(status, message); };
const doc = (value: unknown): Record<string, unknown> => isRecord(value) ? value : {};
const unread = "The copied threads came back in an unexpected form. Update AutoGTM, then refresh.";

function read<T>(schema: S.Decoder<T>, value: unknown): T {
  const result = S.decodeUnknownOption(schema)(value);
  return result._tag === "Some" ? result.value : refuse(502, unread);
}

export async function readCopied({ engine, flags }: Scope, id: string): Promise<CopiedInbox> {
  const [threads, activity] = (await Promise.all([engine.read([...flags, "triage", id]), engine.read([...flags, "activity", id])])).map(doc);
  const { latestSyncedByChannel, staleChannels } = doc(activity.summary);
  const copies = Object.entries(doc(latestSyncedByChannel)).flatMap(([channel, at]) => typeof at === "number" ? [{ channel, at }] : []);
  return read(copiedInbox, { threads: threads.items, activity: activity.items, copies, stale: staleChannels });
}

const cut = (text: string) => text.replaceAll(/\p{Cc}+/gu, " ").trim().slice(0, 320).trim();

// spec/app/index.md, "Activity shows copied mail and posts"
async function moveToReplies(current: Scope, project: string, id: string) {
  const row = (await readCopied(current, project)).activity.find(item => item.id === id) ?? refuse(404, "This entry is no longer in the ledger. Refresh.");
  const senderHandle = cut(otherSide(row.direction, row.fromAddr, row.toAddr ?? ""));
  const subject = cut(row.subject ?? row.bodyPreview.split("\n").find(line => line.trim()) ?? row.bodyPreview);
  return {
    op: "upsert", platform: row.channel, threadKey: movedKey(row), senderName: senderHandle.includes("@") && !senderHandle.startsWith("@") ? senderHandle.split("@")[0] : senderHandle,
    senderHandle, subject, snippet: row.bodyPreview, status: "needs_reply", priority: "high", lastMessageAt: row.occurredAt,
    notes: "Moved from Activity (" + row.accountLabel + ")" + (row.permalink ? "\nLink: " + row.permalink : ""),
  };
}

export async function changeThread(current: Scope, project: string, change: ThreadChange, reviewer: () => string) {
  const input = change.op === "status" ? { op: "update", id: change.id, status: change.status }
    : change.op === "draft" ? { op: "update", id: change.id, suggestedReply: change.text }
      : change.op === "stop" ? { op: "update", id: change.id, status: "closed_stop", confirmStop: true, reviewer: reviewer() }
        : change.op === "move" ? await moveToReplies(current, project, change.id) : { op: "seed-demo" };
  const saved = doc(await current.engine.write([...current.flags, "triage", project], input));
  const item = doc(saved.item);
  return read(threadResult, {
    id: item.id ?? "", status: item.status ?? null, before: saved.previousStatus ?? null, stopped: saved.stopRecorded === true || item.suppressed === true, next: saved.next ?? "",
  });
}
