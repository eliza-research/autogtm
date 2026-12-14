// spec/engine/index.md, "Story: Review one exact action before release"
// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
// spec/engine/marketingPolicy.md, "Story: Send and review local-device Gmail outreach safely"
import { randomUUID } from "node:crypto";
import { Schema as S } from "effect";
import { mayRecover, suppress } from "../gen/engine.ts";
import { active, reading } from "./authority.ts";
import { block, isSuppressed, receive, targetFor } from "./contacts.ts";
import { reserve, settle } from "./dispatch.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import {
  checkMailCredential, createGmailDraft, MailError, readGmailReplies, saveMailDraft, startMailEmulator, verifyGmailSender,
  type MailThread, type MailTransport,
} from "./mail.ts";
import { mailbox } from "./mail-mime.ts";
import { recordMailVerification } from "./mail-send.ts";
import { mailReview, type MailReview } from "./mail-replies.ts";
import { id, label, type Tables } from "./records.ts";

function thread(tables:Tables, actionId:string): MailThread {
  const row = tables.mail.get(actionId);
  const action = tables.actions.get(actionId);
  const { packet } = action;
  requireThat(action.state.phase === "Confirmed" && packet.subject && row.threadId &&
    row.fingerprint === action.fingerprint && !action.erased, "Confirm the original mailbox thread before continuing");
  return { actionId, fingerprint:row.fingerprint, sender:packet.sender, target:packet.target,
    subject:packet.subject, messageId:row.messageId, threadId:row.threadId };
}

async function connect<T>(workspace: Workspace, sender:string, injected: {origin:string}|undefined, run:(transport:MailTransport) => Promise<T>) {
  if (!workspace.simulated) {
    requireThat(!injected, "Cannot mix live and rehearsal mail");
    return run("gmail");
  }
  if (injected) return run(injected);
  const origin = process.env.MAIL_BASE_URL;
  if (origin) return run({origin});
  const service = await startMailEmulator(sender);
  try { return await run(service); }
  finally { await service.close(); }
}

function connected(tables:Tables, key:string, productId:string, recovery = false) {
  const account = tables.accounts.get(key);
  requireThat(account.productId === productId && mailbox(account.sender) && !account.takeover &&
    !account.suspended && (active(tables, productId) || mayRecover(account.productId === productId, !account.takeover && !account.suspended, recovery)), "Mail account or workspace inactive");
  return account;
}

export async function verifyMail(workspace:Workspace, productId:string, input:unknown, service?:{origin:string}) {
  const {id:key,allowlist} = parse(S.Struct({ id, allowlist:S.mutable(S.Array(label)).check(S.isMinLength(1),S.isMaxLength(500)) }),input);
  const tables = workspace.tables(productId);
  const account = connected(tables,key,productId);
  requireThat(allowlist.every(mailbox), "Use individual reviewed mailboxes");
  await connect(workspace,account.sender,service,transport => verifyGmailSender(account.sender,transport));
  return workspace.store.transaction(() => {
    const at = workspace.now();
    const current = connected(tables,key,productId);
    requireThat(fingerprint(account) === fingerprint(current), "Account changed during verification");
    const mail = { configured:true, enabled:true, allowlist, verifiedAt:at };
    const verified = tables.accounts.put(key,{...current,mail},at,"sender verified");
    recordMailVerification(workspace,verified,at);
    return {id:key, verifiedAt:at, recipients:allowlist.length};
  });
}

export async function draftMail(workspace:Workspace, productId:string, input:unknown, service?:{origin:string}) {
  const request = parse(S.Struct({ id, fingerprint:id, path:label, destination:S.Literals(["file","gmail","rehearse"]), reading:S.optionalKey(reading) }),input);
  const tables = workspace.tables(productId);
  const before = tables.actions.get(request.id);
  const {packet} = before;
  const file = request.destination === "file";
  requireThat(file || ((request.destination === "rehearse") === workspace.simulated), "Choose a mail destination matching the workspace");
  requireThat(!service || workspace.simulated, "Cannot inject a rehearsal into live mode");
  requireThat(packet.contactId && packet.subject && mailbox(packet.sender) && mailbox(packet.target) && !packet.asset && !packet.provider &&
    /\.eml$/i.test(request.path) && ["message","reply"].includes(packet.kind), "Expected a reviewed email draft");
  const parent = packet.parent ? thread(tables,packet.parent) : undefined;
  const token = randomUUID();
  if (!file && !workspace.simulated) checkMailCredential(true);
  const {action,draft} = workspace.store.transaction(() => {
    const action = reserve(tables,productId,request.id,workspace.now(),request.fingerprint,{token,reading:request.reading});
    return {action, draft:saveMailDraft(action,request.path,parent)};
  });
  let providerAttempt = false;
  try {
    const provider = file ? undefined : await connect(workspace,packet.sender,service,transport => {
      connected(tables,packet.accountId,productId);
      providerAttempt = true;
      return createGmailDraft(action,draft,transport);
    });
    return workspace.store.transaction(() => {
      const at = workspace.now();
      const current = tables.actions.get(packet.id);
      requireThat(current.flight?.tokenHash === fingerprint(token) && current.state.phase === "Reserved", "Mail claim changed during creation");
      const saved = tables.mail.put(packet.id,{actionId:packet.id,fingerprint:action.fingerprint,messageId:draft.messageId,digest:draft.sha256,created:at,
        ...(provider ? {threadId:provider.threadId,draftId:provider.draftId,draftMessageId:provider.draftMessageId} : {})},at,"unsent draft saved");
      const handoff = {...current,result:"Review the unsent draft. Reconcile a distinct sent receipt or verified discard."};
      delete handoff.flight;
      tables.actions.put(packet.id,handoff,at,"mail handoff");
      return { ...saved, path:draft.path, state:"Reserved", sent:false, next:handoff.result };
    });
  } catch (error) {
    const outcome = error instanceof MailError && error.state === "takeover" ? "takeover" :
      providerAttempt && (!(error instanceof MailError) || error.state === "uncertain") ? "uncertain" : "cancelled";
    workspace.store.transaction(() => {
      if (tables.actions.get(packet.id).state.phase === "Reserved") {
        settle(tables,{id:packet.id,outcome,evidence:"Mail draft " + outcome},workspace.now(),token);
      }
    });
    throw error;
  }
}

function reviews(workspace: Workspace, productId: string) {
  return workspace.store.collection(productId, "mail-review", mailReview);
}

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
export function mailReviews(workspace: Workspace, productId: string) {
  const retained = new Set(workspace.tables(productId).mail.list().map(row => row.fingerprint));
  return reviews(workspace, productId).list().filter(row => retained.has(row.actionDigest));
}

const pollRequest = S.Struct({ id });

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
export async function pollMail(workspace:Workspace, productId:string, input:unknown, service?:{origin:string}) {
  const { id:key } = parse(pollRequest,input);
  const tables = workspace.tables(productId);
  const action = tables.actions.get(key);
  const account = connected(tables,action.packet.accountId,productId,true);
  const saved = thread(tables,key);
  const skipped: MailReview[] = [];
  const receipt = await connect(workspace, account.sender, service, transport =>
    readGmailReplies(action, saved, transport, entry => skipped.push(entry)));
  return workspace.store.transaction(() => {
    const at = workspace.now();
    const { packet } = action;
    requireThat(packet.contactId && fingerprint(thread(tables, key)) === fingerprint(saved), "Mail binding changed during poll");
    const contact = tables.contacts.get(packet.contactId);
    requireThat(targetFor(contact, packet.channel) === saved.target, "Mail recipient changed during poll");
    requireThat(connected(tables,packet.accountId,productId,true).sender === account.sender, "Mailbox changed during poll");
    const pending = reviews(workspace, productId);
    const replies = receipt.replies.map(message => {
      const row = receive(tables, message, at);
      if (pending.find(message.id)) pending.erase(message.id, at);
      return row;
    });
    let stopped = false;
    for (const entry of skipped) {
      if (tables.replies.find(entry.id)) continue;
      const prior = pending.find(entry.id);
      if (prior && (prior.reason === entry.reason || suppress(prior.reason))) continue;
      pending.put(entry.id, entry, at, "mail awaiting review");
      if (suppress(entry.reason) && !isSuppressed(tables, contact.profiles)) {
        block(tables, contact.profiles, at, entry.reason);
        stopped = true;
      }
    }
    if (stopped || replies.length) workspace.purge(at);
    const review = receipt.review.filter(id => !tables.replies.find(fingerprint([saved.sender, id])));
    return { replies, review };
  });
}
