// spec/engine/index.md, "Story: Review one exact action before release"
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, fsyncSync, openSync, readSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Schema as S } from "effect";
import { canonical } from "./contacts.ts";
import { fingerprint, requireThat } from "./ledger.ts";
import { amount, id, label, text, tracking, type Action } from "./records.ts";

const channels = new Set(["email", "sales", "vc", "press", "partners", "creators", "podcast", "referral"]);
const domain = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const local = /^[a-z0-9_+'%-]+(?:\.[a-z0-9_+'%-]+)*$/i;

export function mailbox(address: string) {
  if (typeof address !== "string" || address.length > 254) return false;
  const [name, host, extra] = address.split("@");
  return !!host && extra === undefined && name.length <= 64 && local.test(name) && domain.test(host);
}

export const providerId = S.String.check(S.isPattern(/^[a-zA-Z0-9_-]{1,128}$/));
export const messageId = S.String.check(S.isMaxLength(512), S.isPattern(/^<[a-zA-Z0-9!#$%&'*+/=?^_\x60{|}~-]+(?:\.[a-zA-Z0-9!#$%&'*+/=?^_\x60{|}~-]+)*@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*>$/));
export const threadSchema = S.Struct({
  actionId: id, fingerprint: id, sender: label, target: label, subject: label, messageId, threadId: providerId,
});
export type MailThread = typeof threadSchema.Type;
export type MailDraft = Omit<MailThread, "threadId"> & { path: string; sha256: string; parent?: MailThread };

export function reviewed(action: Action) {
  const { packet, state, reservedAt } = action;
  requireThat(!action.erased && action.reviewedBy && state.attempts === 1 && S.is(amount)(reservedAt) &&
    action.fingerprint === fingerprint(packet), "Expected the exact reviewed mail action");
  return { actionId: packet.id, fingerprint: action.fingerprint, ...mailFields(packet) };
}

export function mailContent(packet: Action["packet"]) {
  requireThat(!packet.tracking, "Use mail-draft to render the approved tracked email");
  return mailFields(packet);
}

function mailFields(packet: Action["packet"]) {
  requireThat(channels.has(packet.channel) && packet.contactId && ["message", "reply"].includes(packet.kind) &&
    !packet.provider && !packet.asset && !packet.assetHash && !packet.imageUrl && !packet.videoUrl && !packet.amountCents,
  "Expected a direct mail action without attachments");
  const { sender, target, subject, body } = packet;
  requireThat(mailbox(sender) && mailbox(target) && canonical("email", sender) !== canonical("email", target),
    "Expected distinct single mailboxes");
  requireThat(subject && S.is(label)(subject) && !/[\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(subject), "Unsafe or missing mail subject");
  requireThat(S.is(text)(body) && !/\r(?!\n)/.test(body) && !/[\p{Cc}\p{Cs}]/u.test(body.replaceAll(/[\r\n\t]/g, "")),
    "Unsafe or missing mail body");
  return { sender, target, subject };
}

function subjectLine(subject: string) {
  if (/^[ -~]{1,69}$/.test(subject) && !subject.includes("=?")) return subject;
  const words: string[] = [];
  let word = "";
  for (const character of subject) {
    if (Buffer.byteLength(word + character) > 42) {
      words.push(word);
      word = "";
    }
    word += character;
  }
  words.push(word);
  return words.map(value => "=?UTF-8?B?" + Buffer.from(value).toString("base64") + "?=").join("\r\n ");
}

function canonicalBody(value: string) {
  requireThat(!/\r(?!\n)/u.test(value), "Invalid mail line ending");
  return Buffer.from(value.replaceAll(/\r?\n/gu, "\r\n"));
}

// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
function content({ packet, fingerprint: digest }: Action) {
  const part = (format: string, body: string) => [
    "Content-Type: text/" + format + "; charset=UTF-8", "Content-Transfer-Encoding: base64",
    "", ...(canonicalBody(body).toString("base64").match(/.{1,76}/g) ?? []), "",
  ];
  const plain = part("plain", packet.body);
  if (!packet.tracking) return plain;
  const { origin, token, destination } = packet.tracking;
  const url = URL.parse(origin);
  requireThat(S.is(tracking)(packet.tracking) && packet.channel === "email" && packet.kind === "message" &&
    url?.protocol === "https:" && url.origin === origin && (!destination || URL.parse(destination)?.origin === origin),
  "Invalid first-party measurement binding");
  const base = origin + "/gtm/" + token;
  const html = packet.body.split(/\r?\n/).map(line => {
    const safe = line.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    return line === destination ? '<a href="' + base + '/click">' + safe + '</a>' : safe;
  }).join("<br>\r\n");
  const beacon = '<img src="' + base + '/open.gif" alt="" width="1" height="1">';
  const boundary = "autogtm-" + digest.slice(0, 40);
  return ['Content-Type: multipart/alternative; boundary="' + boundary + '"', "",
    "--" + boundary, ...plain, "--" + boundary, ...part("html", "<html><body>" + html + beacon + "</body></html>"),
    "--" + boundary + "--", ""];
}

function compose(action: Action, unsent: boolean, parent?: MailThread) {
  const { reservedAt, packet } = action;
  requireThat(action.state.phase === "Reserved" && reservedAt !== undefined, "Reserve the approved action before drafting");
  const identity = reviewed(action);
  const { sender, target, subject } = identity;
  if (packet.kind === "reply") {
    requireThat(parent && S.is(threadSchema)(parent) && parent.actionId === packet.parent &&
      parent.sender === sender && parent.target === target && parent.subject.replace(/^re: */i, "") === subject.replace(/^re: */i, ""),
    "Reply needs a matching saved mail thread");
  } else requireThat(!parent && !packet.parent, "New mail cannot select a parent");
  const date = new Date(reservedAt).toUTCString().replace(/GMT$/, "+0000");
  const mid = "<" + fingerprint([identity.fingerprint, reservedAt]) + "@" + sender.split("@")[1] + ">";
  const bytes = Buffer.from([
    "Date: " + date, "From: " + sender, "To: " + target, "Subject: " + subjectLine(subject), "Message-ID: " + mid,
    ...(parent ? ["In-Reply-To: " + parent.messageId, "References: " + parent.messageId] : []),
    ...(unsent ? ["X-Unsent: 1"] : []), "MIME-Version: 1.0", ...content(action),
  ].join("\r\n"));
  return { bytes, identity, mid };
}

export function mailContentDigest(sender: string, target: string, subject: string, content: string | Buffer) {
  const value = typeof content === "string" ? content : new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(content);
  const body = canonicalBody(value);
  return fingerprint([sender, target, subject, createHash("sha256").update(body).digest("hex")]);
}

export function submission(action: Action) {
  requireThat(action.packet.kind === "message" && action.packet.channel === "email", "Direct mail needs a new email message");
  requireThat(!action.packet.tracking, "Use mail-draft to render the approved tracked email");
  const { bytes, identity, mid } = compose(action, false);
  const { sender, target, subject } = identity;
  const digest = mailContentDigest(sender, target, subject, action.packet.body);
  return { raw: bytes.toString("base64url"), messageId: mid, digest };
}

function render(action: Action, path: string, parent?: MailThread) {
  requireThat(typeof path === "string" && /\.eml$/i.test(path) && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(path), "Expected an .eml path");
  const { bytes, identity, mid } = compose(action, true, parent);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const saved: MailDraft = { ...identity, messageId: mid, path: resolve(path), sha256, ...(parent ? { parent } : {}) };
  return { saved, bytes };
}

export function saveMailDraft(action: Action, path: string, parent?: MailThread): MailDraft {
  const { saved, bytes } = render(action, path, parent);
  const file = openSync(saved.path, "wx", 0o600);
  try {
    writeFileSync(file, bytes);
    fsyncSync(file);
    return saved;
  } finally {
    closeSync(file);
  }
}

export function checkedDraft(action: Action, draft: MailDraft) {
  const { saved, bytes } = render(action, draft.path, draft.parent);
  requireThat(fingerprint(saved) === fingerprint(draft), "Saved draft differs from the reviewed mail");
  const file = openSync(saved.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(file);
    requireThat(info.isFile() && info.nlink === 1 && !(info.mode & 0o077) && info.size === bytes.length &&
      (!process.getuid || info.uid === process.getuid()), "Expected a private, intact draft");
    const content = Buffer.alloc(bytes.length + 1);
    requireThat(readSync(file, content) === bytes.length && bytes.equals(content.subarray(0, bytes.length)), "Draft contents changed");
    return bytes.toString("base64url");
  } finally {
    closeSync(file);
  }
}
