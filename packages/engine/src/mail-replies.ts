// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
import { Schema as S } from "effect";
import { canonical } from "./contacts.ts";
import { classifyReply } from "./inbound.ts";
import { fingerprint, requireThat } from "./ledger.ts";
import { mailbox, messageId, providerId, type MailThread } from "./mail-mime.ts";
import { label, replyInput } from "./records.ts";

const fields = S.Array(S.Struct({ name: S.NonEmptyString, value: S.String }));
const envelope = { id: providerId, threadId: providerId, labelIds: S.optionalKey(S.Array(S.String)) };
export const metadata = S.Struct({ ...envelope, payload: S.Struct({ headers: fields }) });
export const inboxThread = S.Struct({ id: providerId, messages: S.Array(metadata).check(S.isMaxLength(100)) });
const part = S.Struct({
  mimeType: S.String, filename: S.optionalKey(S.String), headers: S.optionalKey(fields),
  body: S.optionalKey(S.Struct({ data: S.optionalKey(S.String), attachmentId: S.optionalKey(S.String) })),
  parts: S.optionalKey(S.Array(S.Unknown)),
});
export const fullMessage = S.Struct({ ...envelope, payload: S.Struct({ ...part.fields, headers: fields }) });
const digest = S.String.check(S.isPattern(/^[a-f0-9]{64}$/));
const signal = S.Literals(["stop", "report", "bounce", "decline", "minor"]);
export const mailReview = S.Struct({
  id: digest, actionDigest: digest,
  reason: S.Union([signal, S.Literals(["unresolved-parent", "invalid-ancestry", "ambiguous-envelope", "unreadable"])]),
});
export type MailReview = typeof mailReview.Type;

const relevant = new Set([
  "from", "to", "sender", "reply-to", "delivered-to", "x-original-to", "subject", "message-id", "references", "in-reply-to",
  "content-type", "auto-submitted", "precedence", "x-autoreply", "x-autorespond", "feedback-type",
  "x-failed-recipients", "final-recipient", "original-recipient", "action", "status",
]);
type Headers = Record<string, string>;
type Candidate = { id: string; headers: Headers; daemon: boolean; reviewOnly: boolean };

function headers(entries: typeof fields.Type, reviewOnly = false) {
  const data: Headers = {};
  for (const field of entries) {
    const name = field.name.toLowerCase();
    const shared = name === "cc" || name.startsWith("list-");
    if (name !== name.trim() || /^(?:bcc$|resent-)/.test(name) || (shared && !reviewOnly)) return;
    if (!shared && !relevant.has(name)) continue;
    const value = field.value.replaceAll(/\r?\n[ \t]+/g, " ").replaceAll("\t", " ");
    if (Object.hasOwn(data, name) || /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) return;
    data[name] = value.trim();
  }
  if (/^(?:bulk|list|junk)\b/i.test(data.precedence ?? "")) return;
  return data;
}

function address(value: string) {
  if (!value) return;
  if (mailbox(value)) return value;
  const match = /^(?:"[^"<>@]*"|[^"@<>,:;()]*) *<([^<>]+)>$/u.exec(value);
  return match && mailbox(match[1]) ? match[1] : undefined;
}

function pair(data: Headers, from: string, to: string) {
  return address(data.from) === from && address(data.to) === to &&
    ["sender", "reply-to"].every(key => !(key in data) || address(data[key]) === from) &&
    ["delivered-to", "x-original-to"].every(key => !(key in data) || address(data[key]) === to);
}

function recipients(value: string) {
  if (!value) return;
  const result: string[] = [];
  let quoted = false, start = 0;
  for (let i = 0; i <= value.length; i++) {
    if (value[i] === '"') quoted = !quoted;
    if (i < value.length && (quoted || value[i] !== ",")) continue;
    const recipient = address(value.slice(start, i).trim());
    if (!recipient || quoted) return;
    result.push(canonical("email", recipient));
    start = i + 1;
  }
  return result;
}

function reviewEnvelope(data: Headers, from: string, thread: MailThread) {
  const author = canonical("email", from);
  const owner = canonical("email", thread.sender);
  if (author !== canonical("email", thread.target) || author === owner) return false;
  const to = recipients(data.to);
  const cc = "cc" in data ? recipients(data.cc) : [];
  if (!to?.includes(owner) || !cc || new Set([...to, ...cc]).size !== to.length + cc.length) return false;
  if ("reply-to" in data && !address(data["reply-to"])) return false;
  return ["sender", "delivered-to", "x-original-to"].every(key => {
    if (!(key in data)) return true;
    const route = address(data[key]);
    return !!route && canonical("email", route) === (key === "sender" ? author : owner);
  });
}

function references(data: Headers) {
  const direct = data["in-reply-to"];
  const ids = "references" in data ? data.references.split(/ +/) : [];
  if ("in-reply-to" in data) {
    if (ids.length && ids.at(-1) !== direct) return;
    if (!ids.length) ids.push(direct);
  }
  if (ids.includes(data["message-id"]) || new Set(ids).size !== ids.length || !ids.every(S.is(messageId))) return;
  return ids;
}

function follows(ids: string[], path: string[]) {
  let cursor = 0;
  for (const id of ids.slice(Math.max(0, ids.indexOf(path[0])))) {
    const position = path.indexOf(id, cursor);
    if (position < 0) return false;
    cursor = position + 1;
  }
  return true;
}

function recipient(data: Headers, target: string) {
  return (!("x-failed-recipients" in data) || address(data["x-failed-recipients"]) === target) &&
    ["final-recipient", "original-recipient"].every(name => !(name in data) || /^rfc822;\s*(\S+)$/i.exec(data[name])?.[1] === target);
}

function candidate(item: typeof metadata.Type, thread: MailThread, reviewOnly = false): Candidate | undefined {
  if (item.threadId !== thread.threadId || item.labelIds?.some(label => label === "SENT" || label === "DRAFT")) return;
  if (item.payload.headers.some(field => /^authentication-results$/i.test(field.name) && /\bdmarc\s*=\s*fail\b/i.test(field.value))) return;
  const data = headers(item.payload.headers, reviewOnly);
  if (!data || !recipient(data, thread.target)) return;
  const from = address(data.from);
  if (!from || from === thread.sender) return;
  const daemon = /^(?:mailer-daemon|postmaster)@/i.test(from);
  if (reviewOnly) {
    if (daemon || !reviewEnvelope(data, from, thread)) return;
  } else if (!pair(data, from, thread.sender)) return;
  else if (daemon) {
    if (!data["x-failed-recipients"] && !data["final-recipient"] &&
      !/\bdelivery-status\b/i.test(data["content-type"] ?? "")) return;
  } else if (from !== thread.target) return;
  return { id: item.id, headers: data, daemon, reviewOnly };
}

function boundMessages(inbox: typeof inboxThread.Type, thread: MailThread, review: boolean) {
  const { messages } = inbox;
  requireThat(inbox.id === thread.threadId && messages.every(row => row.threadId === inbox.id) &&
    new Set(messages.map(row => row.id)).size === messages.length, "Gmail returned inconsistent thread metadata");
  const sent = messages.filter(item => {
    if (!item.labelIds?.includes("SENT") || item.labelIds.includes("DRAFT")) return false;
    const data = headers(item.payload.headers);
    return data && data["message-id"] === thread.messageId && pair(data, thread.sender, thread.target);
  });
  requireThat(sent.length === 1, "No unique sent message matches the saved thread and recipient");
  const matches = new Map<Candidate, string[] | undefined>();
  const safety: Candidate[] = [];
  const seen = new Set([thread.messageId]);
  const ambiguous = new Set<string>();
  for (const item of messages) {
    const match = candidate(item, thread);
    if (!match) {
      const other = review && candidate(item, thread, true);
      if (other) safety.push(other);
      continue;
    }
    const id = match.headers["message-id"];
    if (S.is(messageId)(id)) {
      if (seen.has(id)) ambiguous.add(id);
      seen.add(id);
    }
    matches.set(match, references(match.headers));
  }
  return { matches, ambiguous, safety };
}

function decode(data: string) {
  if (!/^[a-zA-Z0-9_-]+={0,2}$/.test(data)) return;
  const bytes = Buffer.from(data, "base64url");
  if ((data.endsWith("=") && data.length % 4) || bytes.toString("base64url") !== data.replace(/=+$/, "")) return;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes).replaceAll(/\r\n/g, "\n").trim();
  } catch { return; }
}

function replySubject(value: string) {
  if (!value || value.length > 2048) return;
  try {
    const subject = value.replaceAll(/(\?=) +(?==\?utf-8\?)/gi, "$1")
      .replaceAll(/=\?utf-8\?([bq])\?([^?\s]+)\?=/gi, (word: string, encoding: string, data: string) => {
        if (encoding.toLowerCase() === "q") {
          return decodeURIComponent(data.replaceAll("%", "%25").replaceAll("_", " ").replaceAll("=", "%"));
        }
        const bytes = Buffer.from(data, "base64");
        if (bytes.toString("base64") !== data) return word;
        return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      });
    if (S.is(label)(subject)) return subject;
  } catch { return; }
}

// spec/engine/index.md, "Story: Review one exact action before release"
export function sentIdentity(item: typeof metadata.Type, expected: Pick<MailThread, "sender" | "target" | "subject">) {
  const data = headers(item.payload.headers);
  requireThat(item.labelIds?.includes("SENT") && !item.labelIds.includes("DRAFT") && data &&
    pair(data, expected.sender, expected.target) && S.is(messageId)(data["message-id"]) &&
    replySubject(data.subject) === expected.subject && !("references" in data || "in-reply-to" in data) &&
    !item.payload.headers.some(field => /^(?:x-unsent|content-disposition|auto-submitted)$/iu.test(field.name)),
  "The Gmail Sent envelope differs from the reviewed email");
  return data["message-id"];
}

function collect(node: typeof part.Type, type: string, results: string[], depth = 0) {
  if (depth > 8 || node.filename || node.body?.attachmentId || node.headers?.some(field =>
    /^content-disposition$/i.test(field.name) && /^\s*attachment\b/i.test(field.value))) return;
  if (node.mimeType.toLowerCase() === type && node.body?.data) {
    const value = decode(node.body.data);
    if (value) results.push(value);
  } else if (/^multipart\/(?:alternative|mixed|related|report|signed)$/i.test(node.mimeType)) {
    for (const raw of node.parts ?? []) {
      const nested = S.decodeUnknownOption(part)(raw);
      if (nested._tag === "Some") collect(nested.value, type, results, depth + 1);
    }
  }
}

function deliveryStatus(data: Headers, parts: string[], target: string) {
  if (parts.length > 1) return;
  const report: Headers = {};
  for (const line of (parts[0] ?? "").split("\n")) {
    const match = /^(final-recipient|original-recipient|status|action):\s*(.*)$/i.exec(line);
    if (!match) continue;
    const key = match[1].toLowerCase();
    if (key in report || (key in data && data[key] !== match[2])) return;
    report[key] = match[2];
  }
  if (parts.length && !report["final-recipient"]) return;
  const status = { ...data, ...report };
  if (!(status["final-recipient"] || status["x-failed-recipients"]) || !recipient(status, target)) return;
  const code = /^([45])\.\d{1,3}\.\d{1,3}$/.exec(status.status);
  if (!code || status.action?.toLowerCase() !== (code[1] === "5" ? "failed" : "delayed")) return;
  return { headers: status, body: "Delivery " + status.action + " (" + status.status + ")" };
}

function readReply(thread: MailThread, expected: Candidate, message: typeof fullMessage.Type) {
  const actual = candidate(message, thread, expected.reviewOnly);
  if (!actual || fingerprint(actual) !== fingerprint(expected)) return;
  const parts: string[] = [];
  collect(message.payload, actual.daemon ? "message/delivery-status" : "text/plain", parts);
  const content = actual.daemon ? deliveryStatus(actual.headers, parts, thread.target)
    : parts.length === 1 ? { body: parts[0], headers: actual.headers } : undefined;
  if (!content || content.body.includes("\0")) return;
  const subject = !actual.daemon && replySubject(actual.headers.subject);
  const decoded = S.decodeUnknownOption(replyInput)({
    id: fingerprint([thread.sender, actual.id]), actionId: thread.actionId, from: thread.target, ...content,
    ...(subject ? { subject } : {}),
  });
  if (decoded._tag === "Some") return decoded.value;
}

export async function readThread(
  inbox: typeof inboxThread.Type, thread: MailThread, fetchMessage: (id: string) => Promise<typeof fullMessage.Type>,
  onReview?: (entry: MailReview) => void,
) {
  const { matches, ambiguous, safety } = boundMessages(inbox, thread, !!onReview);
  const paths = new Map<string, string[]>();
  if (!ambiguous.has(thread.messageId)) paths.set(thread.messageId, [thread.messageId]);
  const replies: (typeof replyInput.Type)[] = [];
  const review: string[] = [];
  function skip(item: Candidate, reason: MailReview["reason"]) {
    review.push(item.id);
    onReview?.({ id: fingerprint([thread.sender, item.id]), actionDigest: thread.fingerprint, reason });
  }
  while (matches.size) {
    const before = matches.size;
    for (const [item, ids] of matches) {
      const id = item.headers["message-id"];
      const parent = ids?.at(-1);
      const path = parent && paths.get(parent);
      if (!ids || !path || !S.is(messageId)(id) || ambiguous.has(id) || !follows(ids, path)) continue;
      matches.delete(item);
      const reply = readReply(thread, item, await fetchMessage(item.id));
      if (!reply) {
        skip(item, "unreadable");
        continue;
      }
      replies.push(reply);
      if (!item.daemon) paths.set(id, [...path, id]);
    }
    if (matches.size === before) break;
  }
  if (onReview) {
    for (const item of safety) matches.set(item, undefined);
    for (const [item, ids] of matches) {
      const id = item.headers["message-id"];
      if (id === thread.messageId) {
        skip(item, "invalid-ancestry");
        continue;
      }
      const reply = readReply(thread, item, await fetchMessage(item.id));
      if (!reply) {
        skip(item, "unreadable");
        continue;
      }
      const kind = classifyReply({ ...reply, channel: "email", text: reply.body });
      const invalid = !ids || !S.is(messageId)(id) || ambiguous.has(id) || ambiguous.has(thread.messageId);
      if (item.reviewOnly) skip(item, kind === "stop" || kind === "report" || kind === "minor" ? kind : "ambiguous-envelope");
      else if (S.is(signal)(kind) && (kind !== "bounce" || item.daemon)) skip(item, kind);
      else skip(item, invalid ? "invalid-ancestry" : "unresolved-parent");
    }
  }
  return { replies, review };
}
