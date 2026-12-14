// spec/engine/index.md, "Story: Prepare a paced campaign from sourced agent work"
// spec/engine/index.md, "Story: Freeze operations and separate product accounts"
import { Schema as S } from "effect";
import { campaignRoom, initial, sameAccount } from "../gen/engine.ts";
import { effectiveGmailDailyCap, maxPlatformReportRisk } from "../gen/engine__marketingPolicy.ts";
import { campaignDraftId, campaignTemplate, uncited } from "./agents.ts";
import { active, identity } from "./authority.ts";
import { validateAction } from "./browser-surfaces.ts";
import { checkRecipient, day, isSuppressed, links, targetFor } from "./contacts.ts";
import { propose, reserved } from "./dispatch.ts";
import { opportunityBinding } from "./opportunities.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { amount, draft, id, label, role, text, type Contact, type Tables } from "./records.ts";
import { outreachTemplate } from "./strategy.ts";
import { audienceTask, experimentFor, terminal } from "./targets.ts";

const request = S.Struct({
  id, accountId: id, segment: label, taskId: id, deliverable: id, limit: amount.check(S.isGreaterThan(0)),
  role: S.optionalKey(role), company: S.optionalKey(label), industry: S.optionalKey(label),
  minScore: S.optionalKey(amount.check(S.isLessThanOrEqualTo(100))),
  subject: S.optionalKey(label), preview: S.optionalKey(id),
});

const placeholders = /\{\{(name|company|segment|product)\}\}/gu;

function render(value: string, contact: Contact, product: string) {
  return value.replace(placeholders, (_match, key: string) => {
    if (key === "name") return contact.name;
    if (key === "company") return contact.company;
    if (key === "segment") return contact.segment;
    return product;
  });
}

export function campaign(tables: Tables, productId: string, value: unknown, at: number, simulated: boolean, create: boolean) {
  const { preview: expected, ...input } = parse(request, value);
  requireThat(create === !!expected, "Review campaign-preview first and supply its preview hash only to campaign-draft");
  const product = tables.products.get(productId);
  const account = tables.accounts.get(input.accountId);
  const { channel } = account;
  const mail = channel !== "sms" && channel !== "whatsapp";
  const experiment = experimentFor(product.brief, input.id, channel);
  requireThat(!experiment || input.segment === experiment.id, "Use the audience ID as the campaign segment");
  requireThat(input.taskId === audienceTask("prepare-" + channel, experiment) && outreachTemplate(channel) === input.deliverable,
    "Choose a direct outreach template prepared for this account channel");
  const template = campaignTemplate(tables, productId, channel, at, input.id);
  requireThat(template, "The campaign needs a current sourced report");
  const { templateBody, provenance, source, revision } = template;
  requireThat(mail === !!input.subject, "Provide a subject for mail only");
  requireThat(!/[{}]/u.test((templateBody + "\n" + (input.subject ?? "")).replace(placeholders, "")),
    "Templates may use only {{name}}, {{company}}, {{segment}} and {{product}}");
  requireThat(S.is(text)(source), "Reduce the number of citations on this template");

  const matched = tables.contacts.list().filter(row => row.segment === input.segment &&
    (!input.role || row.role === input.role) && (!input.company || row.company === input.company) &&
    (!input.industry || row.industry === input.industry) && row.score >= (input.minScore ?? 0))
    .sort((a,b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const today = Math.floor(at / day);
  const actions = tables.actions.list();
  const pending = actions.filter(row => !row.erased && (row.state.phase === "Draft" || row.state.phase === "Approved" || reserved(row)));
  const used = [...pending, ...actions.filter(row => row.state.phase === "Confirmed" && Math.floor((row.reservedAt ?? 0) / day) === today)];
  const productUsed = used.filter(row => row.packet.contactId || row.packet.community).length;
  const onAccount = used.filter(row => row.packet.accountId === account.id);
  const accountUsed = onAccount.length;
  const productCap = product.limits.sends;
  const accountCap = mail ? Math.min(account.dailyCap, effectiveGmailDailyCap(account.warmupDay, account.dailyCap)) : account.dailyCap;
  const pacing = { productUsed, productCap, accountUsed, accountCap, requested: input.limit, warmupDay: account.warmupDay };
  const paused = !active(tables, productId);
  const usable = sameAccount(productId, account.productId, !account.suspended, paused);
  const answered = new Set(tables.replies.list().filter(reply => reply.human).map(reply => reply.actionId));
  const conversations = new Set(actions.filter(row => answered.has(row.packet.id)).map(row => row.packet.contactId));
  const claimed = new Set(pending.map(row => row.packet.contactId));
  const opportunities = tables.opportunities.list().filter(row => !terminal(row.stage, product.brief.target) &&
    ((!experiment && !row.campaign) || row.campaign === input.id));
  const prior = new Set(actions.filter(row => row.packet.campaign === input.id).map(row => row.packet.contactId));

  function prepare(contact: Contact, selected: number) {
    requireThat(!isSuppressed(tables, contact.profiles), "Suppressed recipient");
    requireThat(!contact.banned && !contact.minor && contact.basis !== "research" && contact.permission, "Missing contact authorization");
    requireThat(contact.fit.audience && contact.fit.market, "Audience or market fit is missing");
    requireThat(mail || contact.basis === "consent", "Explicit channel consent required");
    requireThat(!conversations.has(contact.id), "Review the existing conversation");
    requireThat(!claimed.has(contact.id), "A draft or outstanding attempt already exists");
    requireThat(!prior.has(contact.id), "Recipient already included in this campaign");
    requireThat(usable && !account.takeover && account.risk <= maxPlatformReportRisk && account.warmupDay > 0,
      "Account paused, suspended or awaiting review");
    requireThat(!onAccount.some(reserved), "Reconcile the outstanding attempt first");
    requireThat(campaignRoom(selected, input.limit, productUsed, productCap, accountUsed, accountCap),
      selected >= input.limit ? "Requested limit reached" : "No remaining product or account capacity");
    const linked = opportunities.filter(row => row.contactId === contact.id);
    requireThat(linked.length <= 1, "Choose one opportunity in a direct draft");
    const target = targetFor(contact, channel);
    const subject = input.subject && render(input.subject, contact, product.brief.name);
    const copy = render(templateBody, contact, product.brief.name);
    const content = (subject ?? "") + "\n" + copy;
    requireThat(!/\brecord:/iu.test(content) && !uncited(content, provenance), "Private reference or unsupported link in copy");
    requireThat(!(account.linkFree || contact.basis === "business") || !links(content).length, "Link-free copy is required");
    requireThat(!mail || account.postalAddress, "Missing sender postal address");
    const footer = mail ? account.sender + " · " + account.postalAddress : account.sender;
    const packet = parse(draft, {
      id: campaignDraftId(productId, input.id, contact.id), accountId: account.id, channel, kind: "message",
      contactId: contact.id, source, campaign: input.id, body: copy + "\n\n" + footer + "\nReply STOP to opt out.",
      ...(subject ? { subject } : {}), ...(linked.length ? { opportunityId:linked[0].id } : {}),
    });
    const opportunityHash = opportunityBinding(tables,productId,packet,at);
    const candidate = { ...packet, productId, target, sender: account.sender, accountHash:identity(account) };
    const issue = validateAction(candidate);
    requireThat(!issue, issue ?? "Invalid message");
    checkRecipient(tables, { packet: candidate, fingerprint: fingerprint(candidate), state: initial, created: at },
      at, accountUsed + selected, account.dailyCap, simulated);
    return { contactId: contact.id, name: contact.name, company: contact.company, role: contact.role, score: contact.score, target, packet, ...(opportunityHash ? { opportunityHash } : {}) };
  }

  const eligible: ReturnType<typeof prepare>[] = [];
  const held: { contactId: string; reason: string }[] = [];
  for (const row of matched) {
    try { eligible.push(prepare(row, eligible.length)); }
    catch (error) { held.push({ contactId: row.id, reason: error instanceof Error ? error.message : "Review this recipient" }); }
  }
  const preview = fingerprint({ input, product, account, today, paused, simulated, revision,
    matched, eligible, held, pacing, provenance, capacity: used.map(row => [row.fingerprint, row.state.phase]) });
  if (create) {
    requireThat(!paused, "Paused workspace or product");
    requireThat(expected === preview, "Campaign changed. Review a fresh preview");
    requireThat(eligible.length, "No eligible recipients");
  }
  const drafts = create ? eligible.map(({ packet }) => propose(tables, productId, packet, at, simulated)) : [];
  return { preview, eligible, held, pacing, provenance, drafts };
}
