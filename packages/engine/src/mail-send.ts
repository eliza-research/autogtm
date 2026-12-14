// spec/engine/index.md, "Story: Review one exact action before release"
// spec/engine/marketingPolicy.md, "Story: Send and review local-device Gmail outreach safely"
import { Schema as S } from "effect";
import { directMail, freshObservation, mayReconcile, mayRecover, sentMail } from "../gen/engine.ts";
import { active, identity, reading } from "./authority.ts";
import { canonical, checkPermission, day, isSuppressed } from "./contacts.ts";
import { reserve, settle } from "./dispatch.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, requireThat } from "./ledger.ts";
import { mailbox, mailContent, mailContentDigest, providerId, reviewed, submission } from "./mail-mime.ts";
import { fullMessage, inboxThread, metadata, sentIdentity } from "./mail-replies.ts";
import { id, label, type Tables } from "./records.ts";
import { currentBrief } from "./revisions.ts";

const common = { id, fingerprint: id, reviewer: label };
const preflight = S.Struct({ id, fingerprint: id, intent: S.Literal("check") });
const release = S.Struct({ ...common, intent: S.Literals(["send", "rehearse"]), consent: id,
  expectedOperational: S.Literal(true), reading: S.optionalKey(reading) });
const recovery = S.Struct({ ...common, intent: S.Literal("recover"), messageId: S.optionalKey(providerId) });
export const sendRequest = S.decodeUnknownOption(S.Union([preflight, release, recovery]), { onExcessProperty: "error" });
export const acknowledgement = S.Struct({ id: providerId, threadId: providerId });
type Request = typeof release.Type | typeof recovery.Type;
type Lookup = <T>(schema: S.Decoder<T>, resource: string) => Promise<T>;

type MailAccount = ReturnType<Tables["accounts"]["get"]>;

function verification(w: Workspace, productId: string) {
  return w.store.collection(productId, "mail-verification", S.Struct({ digest: id }));
}

function settingsDigest(account: MailAccount) {
  return fingerprint([account.productId, account.id, account.sender, account.mail]);
}

export function recordMailVerification(w: Workspace, account: MailAccount, at: number) {
  verification(w, account.productId).put(account.id, { digest: settingsDigest(account) }, at, "verified Gmail settings");
}

function accountFor(tables: Tables, productId: string, input: Request | typeof preflight.Type) {
  const action = tables.actions.get(input.id);
  const { packet } = action;
  requireThat(!action.erased && packet.productId === productId && action.fingerprint === input.fingerprint &&
    action.fingerprint === fingerprint(packet), "Select the current email packet and its exact fingerprint");
  requireThat(!packet.tracking, "Use mail-draft to render the approved tracked email");
  requireThat(packet.channel === "email" && packet.kind === "message" && !packet.parent && !packet.provider &&
    !packet.scenario && packet.dueAt === undefined && packet.contactId, "Choose one new unscheduled email message");
  const account = tables.accounts.get(packet.accountId);
  const owner = tables.senders.find(fingerprint(canonical("email", account.sender)));
  requireThat(packet.sender === account.sender && account.channel === "email" && mailbox(packet.sender) && mailbox(packet.target) &&
    owner?.productId === productId && owner.accountId === account.id && account.productId === productId,
  "Select the enrolled primary sender on this product and one exact recipient");
  requireThat(!account.takeover && !account.suspended, "Resolve the Gmail account hold before continuing");
  return { action, account, packet, contactId: packet.contactId };
}

export function releaseSender(w: Workspace, productId: string, input: typeof release.Type | typeof preflight.Type) {
  const tables = w.tables(productId);
  const { action, account, packet, contactId } = accountFor(tables, productId, input);
  const checking = input.intent === "check";
  requireThat(checking || (input.intent === "rehearse") === w.simulated, "Choose the explicit mail intent for this workspace");
  const approved = action.state.phase === "Approved" && action.state.attempts === 0;
  requireThat(!tables.mail.find(input.id) && (approved || checking && action.state.phase === "Draft"),
    "Choose an unused approved action. Never resend an attempted email");
  const product = tables.products.get(productId);
  requireThat(active(tables, productId), "Mail release paused for this product or workspace");
  const current = currentBrief(product, packet.briefHash) && identity(account) === packet.accountHash;
  requireThat(current, "The product or sender changed. Review a new packet");
  mailContent(packet);
  const lines = packet.body.split(/\r?\n/u);
  requireThat(lines.at(-3) === product.brief.name && account.postalAddress && lines.at(-2) === account.postalAddress &&
    /^reply stop to opt out\.?$/iu.test(lines.at(-1) ?? "") && !/[\p{Cf}\p{Zl}\p{Zp}]/u.test(packet.body),
  "End with separate lines for the product name, postal address and Reply STOP to opt out.");
  const contact = tables.contacts.get(contactId);
  requireThat(!contact.minor && !contact.banned && !isSuppressed(tables, contact.profiles), "Recipient restricted or suppressed");
  const authorized = contact.basis === "consent" && !!contact.permission && contact.profiles.email === packet.target &&
    contact.scope?.channel === "email" && contact.scope.campaign === packet.campaign;
  requireThat(authorized, "Obtain opt-in for this exact email address and campaign through contact-review");
  const permission = tables.permissions.find(contactId);
  requireThat(permission?.contactId === contactId, "Commit the recipient consent review first");
  const now = w.now();
  checkPermission(tables, productId, contact, "email", packet.campaign, now);
  const settings = account.mail;
  requireThat(settings?.enabled && settings.configured, "Configure the sender with mail-verify");
  requireThat(freshObservation(settings.verifiedAt, now, day), "Repeat mail-verify. Sender verification lasts 24 hours");
  requireThat(verification(w, productId).find(account.id)?.digest === settingsDigest(account),
    "Run mail-verify for these exact sender settings and allowlist");
  const listed = settings.allowlist.includes(packet.target);
  requireThat(listed, "Review the recipient and include the exact mailbox in mail-verify");
  if (!checking) {
    const exact = action.reviewedBy === input.reviewer;
    const reviewed = permission.digest === input.consent;
    requireThat(directMail(approved, exact, input.expectedOperational, authorized, reviewed, listed, current),
      !exact ? "The approving reviewer must release the email" : "Provide the exact campaign consent review digest");
  }
  return { sender: account.sender, expiresAt: settings.verifiedAt + day };
}

export function claimMail(w: Workspace, productId: string, input: typeof release.Type, token: string) {
  return w.store.transaction(() => {
    releaseSender(w, productId, input);
    const tables = w.tables(productId);
    const at = w.now();
    const row = reserve(tables, productId, input.id, at, input.fingerprint, { token, reading: input.reading });
    const { raw, messageId, digest } = submission(row);
    tables.mail.put(input.id, { actionId: input.id, fingerprint: input.fingerprint, messageId, digest, created: at }, at, "Gmail send claim");
    tables.actions.put(input.id, { ...row, providerSubmittedAt: at }, at, "one authorized Gmail attempt");
    return raw;
  });
}

export function acknowledgeMail(w: Workspace, productId: string, input: Request, token: string, ack: typeof acknowledgement.Type) {
  w.store.transaction(() => {
    const tables = w.tables(productId);
    const row = tables.actions.get(input.id);
    const mail = tables.mail.get(input.id);
    requireThat(row.state.phase === "Reserved" && row.flight?.tokenHash === fingerprint(token) &&
      !row.pendingReceipt && !mail.threadId && mail.fingerprint === input.fingerprint, "Gmail claim changed");
    const at = w.now();
    tables.mail.put(input.id, { ...mail, threadId: ack.threadId }, at, "unverified Gmail thread");
    tables.actions.put(input.id, { ...row, pendingReceipt: ack.id }, at, "unverified Gmail acknowledgement");
  });
}

export function pendingMail(w: Workspace, productId: string, input: Request, token?: string) {
  const tables = w.tables(productId);
  const { action, account } = accountFor(tables, productId, input);
  const mail = tables.mail.get(input.id);
  const owned = !!token && action.flight?.tokenHash === fingerprint(token);
  const reviewer = input.reviewer === action.reviewedBy;
  requireThat(reviewer, "The approving reviewer must recover the Gmail Sent copy");
  const known = action.pendingReceipt;
  const supplied = input.intent === "recover" ? input.messageId : undefined;
  const message = known ?? supplied;
  requireThat((action.state.phase === "Uncertain" || action.state.phase === "Reserved") &&
    mayRecover(account.productId === productId, !account.takeover && !account.suspended, true) &&
    mayReconcile(action.flight?.until ?? 0, w.now(), owned, reviewer) &&
    action.providerSubmittedAt === mail.created && mail.fingerprint === action.fingerprint && !mail.draftId &&
    mail.actionId === input.id && !!known === !!mail.threadId && (!supplied || message === supplied) && S.is(providerId)(message),
  "Recover one outstanding Gmail send using its Sent message ID after the active claim expires");
  return { ...reviewed(action), mail, known: !!known, message };
}

export async function verifySent(w: Workspace, productId: string, input: Request, lookup: Lookup, token?: string) {
  const pending = () => pendingMail(w, productId, input, token);
  const expected = pending();
  const { mail, message } = expected;
  const path = "messages/" + message;
  const record = await lookup(metadata, path + "?format=metadata");
  const actual = sentIdentity(record, expected);
  requireThat(record.id === message && (!mail.threadId || record.threadId === mail.threadId) &&
    (expected.known || actual === mail.messageId), "Gmail Sent identity mismatch");
  const threadId = record.threadId;
  const thread = await lookup(inboxThread, "threads/" + threadId + "?format=metadata");
  const anchor = thread.messages.find(row => row.id === message);
  const matches = thread.messages.filter(row => row.payload.headers.some(header =>
    header.name.toLowerCase() === "message-id" && header.value.trim() === actual));
  const unique = thread.id === threadId && thread.messages.every(row => row.threadId === threadId) &&
    new Set(thread.messages.map(row => row.id)).size === thread.messages.length && matches.length === 1 &&
    !!anchor && sentIdentity(anchor, expected) === actual;
  requireThat(unique && fingerprint(pending()) === fingerprint(expected), "Gmail Sent anchor changed or is ambiguous");
  const full = await lookup(fullMessage, path + "?format=full");
  const { payload } = full;
  const data = payload.body?.data;
  requireThat(data && /^[a-zA-Z0-9_-]+={0,2}$/u.test(data) && payload.mimeType === "text/plain" && !payload.filename &&
    !payload.body?.attachmentId && !payload.parts?.length, "Require one plain text Sent body");
  const bytes = Buffer.from(data, "base64url");
  const same = full.id === message && full.threadId === threadId && sentIdentity(full, expected) === actual &&
    (!data.endsWith("=") || data.length % 4 === 0) && bytes.toString("base64url") === data.replace(/=+$/u, "") &&
    mailContentDigest(expected.sender, expected.target, expected.subject, bytes) === mail.digest;
  requireThat(sentMail(expected.known, actual === mail.messageId, !!full.labelIds?.includes("SENT"), unique, same),
    "Gmail Sent copy differs from the approved message");
  return w.store.transaction(() => {
    requireThat(fingerprint(pending()) === fingerprint(expected), "Gmail claim changed during readback");
    const tables = w.tables(productId);
    const at = w.now();
    tables.mail.put(input.id, { ...mail, threadId, messageId: actual }, at, "verified Gmail Sent copy");
    const action = { ...tables.actions.get(input.id) };
    delete action.pendingReceipt;
    tables.actions.put(input.id, action, at, "verified Gmail receipt");
    settle(tables, { id: input.id, reviewer: input.reviewer, outcome: "confirmed", evidence: message }, at, token, message);
    return { id: input.id, state: "Confirmed", receipt: message, threadId, simulated: w.simulated, sent: !w.simulated,
      evidence: "Gmail Sent copy", recipientDelivery: "unknown" };
  });
}
