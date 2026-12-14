import { Schema as S } from "effect";
import { aliasSuppressed, contactReview, eligiblePermission, freshObservation, eligibleLead, fitPoints, humanReply, permittedRoute, suppress, touchAllowed } from "../gen/engine.ts";
import { effectiveGmailDailyCap, canDispatchLocalGmail, shouldSuppressFromGmailPoll } from "../gen/engine__marketingPolicy.ts";
import { classifyReply } from "./inbound.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { id, label, permissionScope, prospect, replyInput, type Action, type Contact, type Tables } from "./records.ts";

export function links(value:string) {
  return value.normalize("NFKC").replaceAll(/\p{Cf}/gu, "").match(/(?:https?:\/\/|www\.|record:)[^\s<>"']+|(?<![@\w.-])(?:[\p{L}\p{N}-]+\.)+[\p{L}]{2,63}(?:\/[^\s<>"']*)?/giu) ?? [];
}

export const day = 86_400_000;
const postal = new Set(["email", "sales", "vc", "press", "partners", "creators", "podcast", "referral"]);
const noSolicitation = new Set(["linkedin", "instagram", "telegram", "whatsapp", "sms", "x", "discord", "slack"]);
const address = /^[^\s@,;<>]+@[a-z0-9.-]+\.[a-z]{2,}$/i;

export function canonical(channel: string, raw: string): string {
  let value = raw.trim().normalize("NFKC").toLowerCase();
  const header = /^[^<>,;]*<([^<>]+)>$/.exec(value);
  if (header && address.test(header[1])) value = header[1];
  if (address.test(value)) {
    value = value.replace(/@googlemail\.com$/, "@gmail.com");
    const [local, domain] = value.split("@");
    return "email:" + (domain === "gmail.com" ? local.split("+")[0].replaceAll(".", "") + "@" + domain : value);
  }
  if (channel === "sms" || channel === "whatsapp") return "phone:" + value.replace(/\D/g, "");
  const link = URL.parse(value);
  if (link) value = link.hostname.replace(/^www\./, "").replace(/^twitter\.com$/, "x.com") + link.pathname.replace(/\/+$/, "");
  return channel + ":" + value.replace(/^@/, "").replace(/^(?:x\.com|instagram\.com|linkedin\.com\/in)\//, "");
}

export function routes(profiles: Record<string, string>) {
  return Object.entries(profiles).map(([channel, value]) => fingerprint(canonical(channel, value)));
}

export function isSuppressed(tables: Tables, profiles: Record<string, string>) {
  return routes(profiles).some(key => tables.suppressed.find(key));
}

// spec/engine/index.md, "Story: Freeze operations and separate product accounts"
export function linkAliases(tables: Tables, profiles: Record<string, string>, at: number, reason?: string) {
  const ids = routes(profiles);
  const keys = [...new Set(ids.flatMap(key => tables.aliases.find(key)?.keys ?? [key]))].sort();
  const prior = keys.map(key => tables.suppressed.find(key)).find(Boolean);
  for (const key of keys) {
    const before = tables.aliases.find(key);
    if (!before || before.keys.length !== keys.length) tables.aliases.put(key, { keys }, at, "link recipient routes");
    if (aliasSuppressed(!!tables.suppressed.find(key), keys.includes(key), !!reason || !!prior)) {
      tables.suppressed.put(key, { at, reason:reason ?? prior?.reason ?? "restricted" }, at, "contact fence");
    }
  }
}

export function block(tables: Tables, profiles: Record<string, string>, at: number, reason: string) {
  linkAliases(tables, profiles, at, reason);
}

export function sourceUrl(value: string) {
  const url = URL.parse(value);
  requireThat(url && ["https:", "http:"].includes(url.protocol) && !url.username && !url.password, "Expected an evidence URL without credentials");
  return url;
}

const restricted = (value: string) => /(^|[./])craigslist\.(org|com)(?:[/:]|$)/i.test(value);

export function matchingContact(tables: Tables, profiles: Record<string, string>) {
  const keys = new Set(routes(profiles));
  return tables.contacts.list().find(row => routes(row.profiles).some(key => keys.has(key)));
}

export function excluded(tables: Tables, productId:string,
  data:Pick<typeof prospect.Type, "company"|"name"|"profiles"> &
    Partial<Pick<typeof prospect.Type,"segment"|"industry"|"title">> & {domain?:string}) {
  const { exclusions } = tables.products.get(productId).brief;
  if (!exclusions?.length) return false;
  const fold = (value:string) => value.trim().normalize("NFKC").toLowerCase();
  const fields = [data.company, data.name, data.segment, data.industry, data.title, data.domain, ...Object.values(data.profiles)].map(v => v && fold(v));
  const domains = Object.values(data.profiles).flatMap(value => {
    if (address.test(value)) return [fold(value.split("@")[1])];
    const url = URL.parse(value);
    return url && /^https?:$/.test(url.protocol) ? [fold(url.hostname)] : [];
  });
  if (data.domain) domains.push(fold(data.domain));
  return exclusions.some(value => {
    const rule = fold(value);
    const domain = rule.replace(/^@/, "");
    return fields.includes(rule) || domains.some(name => name === domain || name.endsWith("." + domain));
  });
}

// spec/engine/index.md, "Story: Qualify companies and manage introductions"
function validateContact(tables: Tables, productId: string, input: unknown, at: number) {
  const data = parse(prospect, input);
  requireThat(!excluded(tables,productId,data), "Excluded by brief");
  requireThat(data.sources.length && Object.keys(data.profiles).length, "Provide a source and a route");
  for (const source of data.sources) sourceUrl(source);
  if (data.profiles.email) requireThat(address.test(data.profiles.email), "Invalid single email route");
  for (const channel of ["sms", "whatsapp"]) {
    if (data.profiles[channel]) requireThat(/^\+[1-9]\d{6,14}$/.test(data.profiles[channel]), "Use a confirmed international number");
  }
  new Intl.DateTimeFormat("en-US", { timeZone: data.timeZone }).format(at);
  if (data.basis !== "research") requireThat(data.permission, "Document the contact basis");
  if (data.basis === "intro") requireThat(data.introduction, "Document the introduction");
  if (data.scope) {
    requireThat(data.basis !== "research" && data.permission, "Review the permission first");
    const destination = data.profiles[data.scope.channel] ?? (postal.has(data.scope.channel) ? data.profiles.email : undefined);
    requireThat(destination && (data.scope.expiresAt === undefined || data.scope.expiresAt > at), "Verify permission route and validity");
  }
  const fit = data.fit;
  const score = fitPoints(fit.audience, fit.market, fit.stage, fit.size, !!data.introduction, new Set(data.sources).size);
  return { data, score };
}

export function addContact(tables: Tables, productId: string, input: unknown, at: number) {
  const { data, score } = validateContact(tables,productId,input,at);
  requireThat(!tables.contacts.find(data.id) && !matchingContact(tables, data.profiles), "Existing identity. Review and link aliases first");
  linkAliases(tables, data.profiles, at, data.minor || data.banned ? "restricted" : undefined);
  return tables.contacts.put(data.id, { ...data, score, stage: "research", cents: 0, updated: at }, at, "sourced");
}

// spec/engine/index.md, "Story: Qualify companies and manage introductions"
export function reviewContact(tables: Tables, productId: string, input: unknown, at: number) {
  const { id:key, source, reviewer, preview:expected, profiles:extra, ...review } = parse(S.Struct({
    id, source:label, permission:label, basis:S.Literals(["business","intro","consent"]), introduction:S.optionalKey(label),
    profiles:S.optionalKey(prospect.fields.profiles), reviewer:S.optionalKey(label), preview:S.optionalKey(id),
    adultConfirmed:S.Literal(true), scope:S.optionalKey(permissionScope),
  }),input);
  const row = tables.contacts.get(key);
  requireThat(!!reviewer === !!expected, "To commit, provide reviewer and the exact preview fingerprint together");
  const profiles = { ...row.profiles, ...extra };
  requireThat(Object.entries(row.profiles).every(([name,value]) => profiles[name] === value), "Preserve existing routes");
  requireThat(!row.minor && !row.banned && !isSuppressed(tables,profiles), "Suppressed or restricted contact");
  requireThat(![source, ...row.sources, ...Object.values(profiles)].some(restricted), "Research-only source");
  requireThat(!tables.control.find("lockdown")?.locked && !tables.products.get(productId).paused, "Review paused");
  const hashes = new Set(routes(profiles).flatMap(key => tables.aliases.find(key)?.keys ?? [key]));
  for (const other of tables.contacts.list()) {
    requireThat(other.id === key || !routes(other.profiles).some(route => hashes.has(route)), "Route belongs to another contact");
  }
  const pending = tables.actions.list().some(a => a.packet.contactId === key && !["Confirmed","Cancelled"].includes(a.state.phase));
  requireThat(!row.scope || review.scope, "Reconfirm the route and restrictions for this contact");
  const original = { ...S.decodeUnknownSync(prospect)(row) };
  delete original.introduction;
  delete original.scope;
  const { data, score } = validateContact(tables,productId,{
    ...original, profiles, basis:review.basis, permission:review.permission,
    ...(review.introduction ? {introduction:review.introduction} : {}), ...(review.scope ? {scope:review.scope} : {}),
    sources:[...new Set([...row.sources,source])],
  },at);
  requireThat(review.basis !== "intro" || review.introduction, "Review a current introduction");
  const preview = fingerprint({ productId, row, data, score, pending });
  if (!reviewer) return { preview, contact:data, pending, committed:false };
  requireThat(contactReview(expected === preview, !!reviewer, isSuppressed(tables,profiles), !!data.permission, pending),
    "Stale approval or outstanding contact action");
  linkAliases(tables,profiles,at);
  const updated = { ...row, ...data, score, updated:at };
  if (!review.introduction) delete updated.introduction;
  if (!review.scope) delete updated.scope;
  const contact = tables.contacts.put(key, updated, at, "operator verified permission");
  tables.permissions.put(key,{contactId:key, reviewer, digest:preview, at},at,"permission reviewed");
  return { preview, contact, committed:true };
}

export function targetFor(contact: Contact, channel: string): string {
  const route = contact.profiles[channel] ?? (postal.has(channel) ? contact.profiles.email : undefined);
  requireThat(route && (!postal.has(channel) || address.test(route)), "No matching contact route");
  return route;
}

export function checkPermission(tables: Tables, productId:string, contact: Contact, channel: string, campaign: string, at:number) {
  const denied = excluded(tables,productId,contact);
  const approval = tables.permissions.find(contact.id);
  requireThat(eligiblePermission(tables.mode.get("clock").simulated, !!approval && approval.contactId === contact.id, denied),
    denied ? "Excluded by brief" : "Review contact permission before live outreach");
  const routes = Object.keys(contact.profiles).filter(name => name !== "apollo");
  const approvedChannel = contact.scope?.channel ?? (contact.profiles.email ? "email" : routes.length === 1 ? routes[0] : undefined);
  const match = approvedChannel === channel || (approvedChannel === "email" && postal.has(channel) &&
    !contact.profiles[channel] && !!contact.profiles.email);
  const purpose = contact.scope?.campaign;
  const active = contact.basis !== "research" && !!contact.permission && (contact.scope?.expiresAt === undefined || contact.scope.expiresAt > at);
  requireThat(permittedRoute(match, purpose === undefined || purpose === campaign, active,
    channel === "sms" || channel === "whatsapp", contact.basis === "consent"), "Recipient lacks permission for this route and purpose");
}

export function counted(row: Action) {
  return ["Reserved", "Uncertain", "Confirmed"].includes(row.state.phase);
}

// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
export function measurementRecipient(tables: Tables, productId: string, contactId: string, campaign: string, audience: string | null, at: number) {
  const contact = tables.contacts.get(contactId);
  checkPermission(tables, productId, contact, "email", campaign, at);
  requireThat(contact.basis === "consent" && !contact.banned && !contact.minor && !isSuppressed(tables, contact.profiles) &&
    (!audience || audience === contact.segment), "Tracking requires an opted-in recipient in this audience");
  return fingerprint([contactId, targetFor(contact, "email"), contact.permission, contact.scope]);
}

export function checkRecipient(tables: Tables, action: Action, at: number, used: number, cap: number, simulated = false) {
  const { packet } = action;
  if (!packet.contactId) return;
  const contact = tables.contacts.get(packet.contactId);
  const account = tables.accounts.get(packet.accountId);
  const product = tables.products.get(packet.productId);
  const blocked = isSuppressed(tables, contact.profiles);
  const cold = contact.basis === "business";
  checkPermission(tables,packet.productId,contact,packet.channel,packet.campaign,at);
  requireThat(eligibleLead(contact.sources.length, contact.basis !== "research" && !!contact.permission,
    targetFor(contact, packet.channel) === packet.target,
    [...contact.sources, ...Object.values(contact.profiles), packet.source].some(restricted), blocked),
  "Recipient lacks permission, is suppressed, or came from a research-only source");
  if (contact.role === "investor" || packet.channel === "vc" || product.brief.motion === "fundraise") {
    requireThat(contact.basis === "intro" && contact.introduction, "Investor contact needs a reviewed introduction");
  }
  requireThat(!(cold && noSolicitation.has(packet.channel)), "This channel requires an invitation");
  const keys = new Set(routes(contact.profiles).flatMap(hash => tables.aliases.find(hash)?.keys ?? [hash]));
  const history = tables.contactTouches(other => !!other.packet.contactId && counted(other) &&
    (other.packet.productId !== packet.productId || other.packet.id !== packet.id) &&
    keys.has(fingerprint(canonical(other.packet.channel,other.packet.target))));
  const last = history.reduce((latest,touch) => Math.max(latest,touch.reservedAt),0);
  const local = new Intl.DateTimeFormat("en-GB", { timeZone: contact.timeZone, hour: "2-digit", hourCycle: "h23" });
  const localDay = new Intl.DateTimeFormat("sv-SE", { timeZone: contact.timeZone });
  requireThat(touchAllowed(blocked, contact.banned, contact.minor, product.paused, cold, Number(local.format(at)),
    Math.floor((at - last) / day), history.filter(row => at - row.reservedAt < 30 * day).length,
    history.filter(row => !row.answered).length,
    history.filter(row => localDay.format(row.reservedAt) === localDay.format(at)).length,
    used, cap, account.risk, (account.linkFree || cold) && links((packet.subject ?? "") + " " + packet.body).length > 0, account.suspended),
  "Contact safety, cooldown, local time or outreach cap blocks this action");
  if (postal.has(packet.channel)) {
    const gmailCap = effectiveGmailDailyCap(account.warmupDay, cap);
    const settings = account.mail;
    const allowlisted = !!settings?.allowlist.some(value => canonical("email", value) === canonical("email", packet.target));
    const configured = !!settings?.configured && freshObservation(settings.verifiedAt, at, day);
    const leakFree = !/(?:-----BEGIN .*PRIVATE KEY-----|(?:password|api[_ -]?key|authorization|access[_ -]?token)\s*[:=]|(?:sk-|gh[pousr]_|xox[baprs]-)[a-z0-9_-]{14,})/i.test((packet.subject ?? "") + "\n" + packet.body);
    requireThat(address.test(account.sender) && canonical("email", packet.target) !== canonical("email", account.sender)
      && canDispatchLocalGmail(true, simulated || !!settings?.enabled, simulated || configured, account.takeover,
        true, simulated || allowlisted, !blocked, leakFree, used, gmailCap),
    "Sender identity or Gmail warm-up refused");
    requireThat(account.postalAddress && packet.body.includes(account.postalAddress) && /unsubscribe|opt out|reply stop/i.test(packet.body),
      "Outreach needs postal address and opt-out instructions");
  }
}

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
export function receive(tables: Tables, input: unknown, at: number) {
  const message = parse(replyInput, input);
  const action = tables.actions.get(message.actionId);
  const { packet } = action;
  requireThat(!action.erased && packet.contactId && counted(action), "Unknown or unconfirmed direct thread");
  const sender = canonical(packet.channel, message.from);
  requireThat(sender !== canonical(packet.channel, packet.sender), "Reply sender mismatch");
  const tracked = sender === canonical(packet.channel, packet.target);
  const contact = tables.contacts.get(packet.contactId);
  const mail = postal.has(packet.channel);
  const type = classifyReply({ text: message.body, channel: mail ? "email" : packet.channel, ...message });
  const bulk = Object.entries(message.headers ?? {}).some(([k,v]) =>
    /^list-id$|^list-unsubscribe$/i.test(k) || (/^precedence$/i.test(k) && /bulk|list|junk/i.test(v)));
  const stopped = suppress(type) && (!mail || shouldSuppressFromGmailPoll(type === "bounce", false, bulk, true, true, type === "minor"));
  requireThat((tracked && action.state.phase === "Confirmed") || stopped, "Reply sender mismatch or unresolved delivery");
  const prior = tables.replies.find(message.id);
  const digest = fingerprint(message);
  if (prior) {
    requireThat(digest === prior.digest, "Conflicting reply ID");
    return prior;
  }
  if (!tracked || action.state.phase !== "Confirmed") {
    const known = routes(contact.profiles).some(hash => hash === fingerprint(sender) ||
      tables.aliases.find(hash)?.keys.includes(fingerprint(sender)));
    if (tracked || known) block(tables, contact.profiles, at, type);
    else block(tables, { [packet.channel]:message.from }, at, type);
    return tables.replies.put(message.id, {id:message.id,actionId:message.actionId,type,human:false,at,digest,
      review:true, matched:tracked || known, nextStep:"Verify the sender and thread. Keep the sender suppressed."},at,"suppression held for review");
  }
  if (stopped) block(tables, contact.profiles, at, type);
  const nextStep = stopped ? "Suppress all contact routes" : type === "positive" ? "Review and schedule a conversation"
    : type === "objection" ? "Route the objection to a person" : "Review before following up";
  return tables.replies.put(message.id, { id: message.id, actionId: message.actionId, type,
    human: humanReply(type) && !bulk, at, digest, nextStep }, at, "inbound");
}

export function stopContact(tables: Tables, input: unknown, at: number) {
  const { contactId, reason } = parse(S.Struct({ contactId: id, reason: label }), input);
  const row = tables.contacts.get(contactId);
  block(tables, row.profiles, at, reason);
  for (const action of tables.actions.list()) {
    const packet = action.packet;
    if (packet.contactId === contactId && counted(action) && !tables.optouts.find(packet.id)) {
      tables.optouts.put(packet.id, { actionId:packet.id, at }, at, "operator recorded opt-out");
    }
  }
  return { contactId, suppressed: true };
}
