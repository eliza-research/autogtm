// spec/engine/index.md, "Story: Review one exact action before release"
// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
import { randomUUID } from "node:crypto";
import { request as http, type IncomingMessage } from "node:http";
import { request as https } from "node:https";
import { Schema as S } from "effect";
import { settle } from "./dispatch.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, requireThat } from "./ledger.ts";
import { emulatorConnection, startMailEmulator } from "./mail-emulator.ts";
import { checkedDraft, mailbox, providerId, reviewed, threadSchema, type MailDraft, type MailThread } from "./mail-mime.ts";
import { acknowledgeMail, acknowledgement, claimMail, pendingMail, releaseSender, sendRequest, verifySent } from "./mail-send.ts";
import { fullMessage, inboxThread, readThread, type MailReview } from "./mail-replies.ts";
import type { Action, replyInput } from "./records.ts";

export { startMailEmulator };
export { saveMailDraft } from "./mail-mime.ts";
export type { MailDraft, MailThread } from "./mail-mime.ts";

export type MailTransport = "gmail" | { origin: string };
export type GmailDraft = MailThread & { draftId: string; draftMessageId: string };
export type MailReply = typeof replyInput.Type;

export class MailError extends Error {
  readonly state: "takeover" | "rejected" | "uncertain";
  constructor(state: MailError["state"], message: string) {
    super(message);
    this.state = state;
  }
}

const profile = S.Struct({ emailAddress: S.NonEmptyString });
const draftResponse = S.Struct({
  id: providerId, message: S.Struct({ id: providerId, threadId: providerId, labelIds: S.Array(S.String) }),
});

function endpoint(transport: MailTransport) {
  if (transport === "gmail") return { origin: "https://gmail.googleapis.com" };
  const origin = transport?.origin;
  const createConnection = emulatorConnection(transport);
  const url = typeof origin === "string" ? URL.parse(origin) : null;
  requireThat(url && url.origin === origin && url.protocol === "http:" && url.hostname === "127.0.0.1" &&
    (createConnection ? url.port === "0" : Number(url.port) >= 1024), "Expected a Gmail loopback origin with an explicit port");
  return { origin: url.origin, createConnection };
}

async function json<T>(response: IncomingMessage, schema: S.Decoder<T>) {
  const code = response.statusCode ?? 0;
  if (code === 401 || code === 403) throw new MailError("takeover", "Verify Gmail access and permissions");
  if ([400, 404, 405, 413, 415, 422, 429].includes(code)) throw new MailError("rejected", "Gmail refused the request (HTTP " + String(code) + ")");
  requireThat(code === 200 && /^application\/json(?:\s*;|$)/i.test(response.headers["content-type"] ?? ""), "Expected Gmail JSON");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response) {
    requireThat(Buffer.isBuffer(chunk) && (size += chunk.length) <= 2_097_152, "Invalid Gmail response size");
    chunks.push(chunk);
  }
  requireThat(response.complete, "Incomplete Gmail response");
  const data: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  requireThat(data && typeof data === "object" && !("error" in data) && !("errors" in data), "Gmail returned an error");
  return S.decodeUnknownSync(schema)(data);
}

export function checkMailCredential(live: boolean) {
  const token = live ? process.env.AUTOGTM_GMAIL_TOKEN : "rehearsal-gmail";
  if (!token || token.length > 8192 || !/^[A-Za-z0-9._~+/-]+=*$/.test(token)) {
    throw new MailError("takeover", "Configure a valid AUTOGTM_GMAIL_TOKEN access token");
  }
  return token;
}

async function verified(sender: string, transport: MailTransport) {
  const { origin, createConnection } = endpoint(transport);
  const base = origin + "/gmail/v1/users/me/";
  requireThat(mailbox(sender), "Expected a single Gmail sender");
  const live = transport === "gmail";
  const token = checkMailCredential(live);
  const signal = AbortSignal.timeout(live ? 30_000 : 5000);
  async function request<T>(schema: S.Decoder<T>, resource: string | { raw: string; threadId?: string } | { submission: string }) {
    const send = typeof resource !== "string" && "submission" in resource;
    const body = typeof resource === "string" ? undefined : JSON.stringify(send ? { raw: resource.submission } : { message: resource });
    try {
      const response = await new Promise<IncomingMessage>((resolve, reject) => {
        const options = { method: body ? "POST" : "GET", signal, rejectUnauthorized: true,
          ...(createConnection ? { createConnection } : { agent: false }) };
        const url = base + (typeof resource === "string" ? resource : send ? "messages/send" : "drafts");
        const req = live ? https(url, options, resolve) : http(url, options, resolve);
        req.once("error", reject);
        if (createConnection) req.setHeader("Host", "127.0.0.1:0");
        req.setHeader("Authorization", "Bearer " + (!live && send ? "rehearsal-gmail-send" : token));
        req.setHeader("Accept", "application/json");
        req.setHeader("Cache-Control", "no-store");
        if (body) {
          req.setHeader("Content-Type", "application/json");
          req.setHeader("Content-Length", Buffer.byteLength(body));
        }
        req.end(body);
      });
      try { return await json(response, schema); }
      finally { response.destroy(); }
    } catch (error) {
      if (error instanceof MailError) throw error;
      if (send) throw new MailError("uncertain", "Gmail acknowledgement missing. Inspect Sent without resending.");
      if (body) throw new MailError("uncertain", "Inspect Gmail Drafts before retrying. Creation was not verified.");
      throw new MailError("rejected", "Gmail lookup failed or returned invalid data");
    }
  }
  const account = await request(profile, "profile?fields=emailAddress");
  if (account.emailAddress !== sender) throw new MailError("takeover", "Signed-in Gmail address differs from the reviewed sender");
  return request;
}

export async function verifyGmailSender(sender: string, transport: MailTransport) {
  await verified(sender, transport);
  return { sender };
}

// spec/engine/index.md, "Story: Review one exact action before release"
export async function createGmailDraft(action: Action, draft: MailDraft, transport: MailTransport): Promise<GmailDraft> {
  requireThat(transport !== "gmail" || !action.packet.scenario, "A rehearsal cannot create a live draft");
  const raw = checkedDraft(action, draft);
  const identity = reviewed(action);
  const messageId = draft.messageId;
  const threadId = draft.parent?.threadId;
  const request = await verified(identity.sender, transport);
  const result = await request(draftResponse, { raw, threadId });
  const { message } = result;
  if (message.labelIds.length !== 1 || message.labelIds[0] !== "DRAFT" || (threadId && message.threadId !== threadId)) {
    throw new MailError("uncertain", "Unexpected Gmail draft receipt. Inspect Gmail Drafts before retrying.");
  }
  return { ...identity, messageId, draftId: result.id, draftMessageId: message.id, threadId: message.threadId };
}

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
export async function readGmailReplies(
  action: Action, saved: MailThread, transport: MailTransport, onReview?: (entry: MailReview) => void,
) {
  requireThat(transport !== "gmail" || !action.packet.scenario, "A rehearsal cannot read live replies");
  requireThat(action.state.phase === "Confirmed" && action.receipt, "Reconcile the actual sent mail before reading replies");
  const identity = reviewed(action);
  const thread = S.decodeUnknownOption(threadSchema)(saved);
  requireThat(thread._tag === "Some" && thread.value.actionId === identity.actionId && thread.value.fingerprint === identity.fingerprint &&
    thread.value.sender === identity.sender && thread.value.target === identity.target && thread.value.subject === identity.subject,
  "Saved thread differs from the confirmed mail");
  const binding = thread.value;
  const request = await verified(binding.sender, transport);
  const metadata = await request(inboxThread, "threads/" + binding.threadId + "?format=metadata");
  return readThread(metadata, binding, id => request(fullMessage, "messages/" + id + "?format=full"), onReview);
}

// spec/engine/index.md, "Story: Review one exact action before release"
// spec/engine/marketingPolicy.md, "Story: Send and review local-device Gmail outreach safely"
export async function sendMail(w: Workspace, productId: string, value: unknown, service?: { origin: string }) {
  const parsed = sendRequest(value);
  requireThat(parsed._tag === "Some", "Check one email, authorize an expected operational message, or recover one Gmail send");
  const input = parsed.value;
  requireThat(!service || w.simulated, "Cannot inject a rehearsal into live mode");
  if (input.intent === "check") {
    const { expiresAt } = w.store.transaction(() => releaseSender(w, productId, input));
    return { id: input.id, fingerprint: input.fingerprint, contentChecked: true, senderVerificationExpiresAt: expiresAt,
      simulated: w.simulated, sent: false };
  }
  const sender = input.intent === "recover" ? pendingMail(w, productId, input).sender : releaseSender(w, productId, input).sender;
  const origin = w.simulated ? process.env.MAIL_BASE_URL : undefined;
  const local = w.simulated && !service && !origin ? await startMailEmulator(sender) : undefined;
  const transport: MailTransport = w.simulated ? service ?? local ?? { origin: origin ?? "" } : "gmail";
  requireThat((transport !== "gmail") === w.simulated, "Mail transport differs from workspace");
  const tables = w.tables(productId);
  let token: string | undefined;
  let accepted = false;
  try {
    const request = await verified(sender, transport);
    if (input.intent === "recover") return await verifySent(w, productId, input, request);
    const claim = randomUUID();
    const raw = claimMail(w, productId, input, claim);
    token = claim;
    const ack = await request(acknowledgement, { submission: raw });
    accepted = true;
    acknowledgeMail(w, productId, input, token, ack);
    return await verifySent(w, productId, input, request, token);
  } catch (error) {
    const takeover = error instanceof MailError && error.state === "takeover";
    const refused = error instanceof MailError && error.state === "rejected";
    const outcome = accepted ? "uncertain" : takeover ? "takeover" : refused ? "cancelled" : "uncertain";
    if (token || takeover) w.store.transaction(() => {
      const row = tables.actions.get(input.id);
      const at = w.now();
      if (token && row.state.phase === "Reserved" && row.flight?.tokenHash === fingerprint(token)) {
        settle(tables, { id: input.id, outcome, evidence: "Gmail send " + outcome }, at, token);
      }
      if (takeover) {
        const account = tables.accounts.get(row.packet.accountId);
        if (!account.takeover) tables.accounts.put(account.id, { ...account, takeover: true }, at, "Gmail identity challenge");
      }
    });
    if (takeover && (accepted || input.intent === "recover")) {
      throw new MailError("uncertain", "Gmail Sent verification lost access. Do not resend. Resolve the account hold and use recover.");
    }
    if (token && outcome === "uncertain") throw new MailError("uncertain", "Verify the Gmail Sent copy with recover. Do not resend.");
    throw error;
  } finally {
    await local?.close();
  }
}
