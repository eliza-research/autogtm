// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
import { randomBytes } from "node:crypto";
import { Schema as S } from "effect";
import { responseBase, responseBps } from "../gen/engine.ts";
import { active } from "./authority.ts";
import { day, measurementRecipient, sourceUrl } from "./contacts.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { amount, id, label, type Action, type Tables } from "./records.ts";
import { acquisitions } from "./spending.ts";

export { startCollector } from "./analytics-http.ts";

const command = S.Union([
  S.Struct({ operation:S.Literal("report") }),
  S.Struct({ operation:S.Literal("revoke"), id }),
  S.Struct({
    operation:S.Literal("issue"), campaign:id, consent:S.Literal(true), evidence:label,
    actionId:S.optionalKey(id), contactId:S.optionalKey(id), destination:S.optionalKey(label), expiresAt:S.optionalKey(amount),
  }),
]);

function snippet(endpoint: string) {
  return `<script>
(() => {
  const blocked = () => window.autoGtmConsent !== true || navigator.globalPrivacyControl || navigator.doNotTrack === "1";
  const installed = Symbol.for("autogtm.analytics");
  if (blocked() || document[installed]) return;
  const view = crypto.randomUUID();
  document[installed] = true;
  function signal(event) {
    if (blocked()) return;
    fetch("${endpoint}/" + event + "/" + view, {
      method: "POST", mode: "same-origin", headers: {"X-AutoGTM-Consent": "1"},
      credentials: "omit", referrerPolicy: "origin", keepalive: true
    }).catch(() => {});
  }
  signal("page");
  document.addEventListener("click", e => {
    if (e.isTrusted && e.target.closest("[data-gtm-cta]")) signal("cta");
  });
  document.addEventListener("autogtm:conversion", () => signal("conversion"));
})();
</script>`;
}

export function analyticsCommand(workspace: Workspace, productId: string, value: unknown) {
  const input = parse(command, value);
  const tables = workspace.tables(productId);
  return workspace.store.transaction(() => {
    const at = workspace.now();
    if (input.operation === "report") return analyticsReport(tables, productId);
    if (input.operation === "revoke") {
      const row = tables.analyticsSources.get(input.id);
      if (!row.revoked) tables.analyticsSources.put(input.id, { ...row, revoked:true }, at, "measurement revoked");
      return { id:input.id, revoked:true };
    }
    const { brief } = tables.products.get(productId);
    const { campaign, actionId, contactId, destination, expiresAt = at + 30 * day } = input;
    const audience = brief.audiences?.find(item => item.campaign === campaign);
    requireThat(active(tables, productId) && (!brief.audiences || audience), "Paused product or unknown campaign");
    const { origin, protocol } = sourceUrl(brief.url);
    requireThat(protocol === "https:" && expiresAt > at && expiresAt <= at + 90 * day,
      "Use a first-party HTTPS origin and a measurement window of at most 90 days");
    requireThat(!!actionId === !!contactId, "Provide the action and contact together for tracked email");
    if (actionId) {
      requireThat((audience?.channels ?? brief.channels).includes("email") && !tables.actions.find(actionId),
        "Issue before drafting in a campaign that includes email");
      requireThat(!tables.analyticsSources.list().some(row => row.actionId === actionId && !row.revoked && row.expiresAt > at),
        "Revoke the existing measurement first");
    }
    if (destination) {
      const url = sourceUrl(destination);
      requireThat(actionId && url.origin === origin && destination === origin + url.pathname &&
        !url.pathname.startsWith("/gtm/") && !url.pathname.startsWith("//"),
      "Use an exact first-party email destination without query or fragment");
    }
    const token = randomBytes(32).toString("base64url");
    const key = fingerprint(token);
    const recipient = contactId ? { contactHash:fingerprint(contactId),
      recipientHash:measurementRecipient(tables, productId, contactId, campaign, audience?.id ?? null, at) } : {};
    const source = { id:key, origin, campaign, audience:audience?.id ?? null, expiresAt, ...recipient,
      evidenceHash:fingerprint(input.evidence), revoked:false, ...(actionId ? { actionId } : {}), ...(destination ? { destination } : {}) };
    tables.analyticsSources.put(key, source, at, "consent attested");
    const endpoint = origin + "/gtm/" + token;
    const result = { id:key, expiresAt, endpoint, campaign, audience:source.audience };
    return actionId
      ? { ...result, tracking:{ token, origin, ...(destination ? { destination } : {}) } }
      : { ...result, snippet:snippet(endpoint) };
  });
}

export function checkTracking(tables: Tables, packet: Action["packet"], at: number) {
  if (!packet.tracking) return;
  const { token, origin, destination } = packet.tracking;
  const source = tables.analyticsSources.get(fingerprint(token));
  requireThat(packet.kind === "message" && packet.channel === "email" && packet.contactId && !tables.accounts.get(packet.accountId).linkFree,
  "Tracking requires opted-in email and a link-enabled account");
  requireThat(packet.subject && !packet.parent && !packet.asset && !packet.imageUrl && !packet.videoUrl,
    "Tracked email needs a subject and a new message without attachments");
  requireThat(!source.revoked && source.expiresAt > at && source.actionId === packet.id && source.campaign === packet.campaign &&
    source.recipientHash === measurementRecipient(tables, packet.productId, packet.contactId, packet.campaign, source.audience, at) &&
    source.origin === origin && source.destination === destination && (!destination || packet.body.split(/\r?\n/).includes(destination)),
  "Tracking must match this action, campaign and a destination on its own line");
}

export function forgetAnalytics(tables: Tables, contactId: string, at: number) {
  const contactHash = fingerprint(contactId);
  for (const source of tables.analyticsSources.list()) {
    if (source.contactHash !== contactHash) continue;
    for (const signal of ["open.gif", "click"]) {
      const key = source.id + ":" + signal;
      if (tables.analyticsCounts.find(key)) tables.analyticsCounts.erase(key, at);
    }
    tables.analyticsSources.erase(source.id, at);
  }
}

export function analyticsReport(tables: Tables, productId: string) {
  const { brief } = tables.products.get(productId);
  const confirmed = tables.actions.list().filter(row => row.state.phase === "Confirmed");
  const sources = tables.analyticsSources.list();
  const bounced = new Set(tables.replies.list().filter(row => row.matched !== false && row.type === "bounce").map(row => row.actionId));
  const campaigns = new Map((brief.audiences ?? []).map(row => [row.campaign, row.id]));
  const names = new Set([...campaigns.keys(), ...sources.map(row => row.campaign), ...confirmed.map(row => row.packet.campaign)]);
  function metrics(campaign?: string) {
    const actions = new Map(confirmed.filter(row => !campaign || row.packet.campaign === campaign).map(row => [row.packet.id, row]));
    const recipients = new Set<string>(), links = new Set<string>(), opened = new Set<string>(), clicked = new Set<string>();
    let rawHits = 0, duplicateHits = 0, pageViews = 0, ctaClicks = 0, conversionSignals = 0, rawOpens = 0, rawClicks = 0;
    const exclusions = { network:0, host:0, agent:0, preload:0 };
    for (const source of sources) {
      if (campaign && source.campaign !== campaign) continue;
      const row = source.actionId ? actions.get(source.actionId) : undefined;
      const recipient = row?.packet.contactId;
      if (source.actionId) {
        if (!row || row.erased || !recipient || !row.packet.tracking || fingerprint(row.packet.tracking.token) !== source.id ||
          tables.mail.find(source.actionId)?.fingerprint !== row.fingerprint ||
          !responseBase(true, true, bounced.has(source.actionId), row.packet.kind === "reply")) continue;
        recipients.add(recipient);
        if (source.destination) links.add(recipient);
      }
      for (const event of source.actionId ? ["open.gif","click"] : ["page","cta","conversion"]) {
        const stats = tables.analyticsCounts.find(source.id + ":" + event);
        if (!stats) continue;
        rawHits += stats.raw;
        duplicateHits += stats.duplicate;
        exclusions.network += stats.network;
        exclusions.host += stats.host;
        exclusions.agent += stats.agent;
        exclusions.preload += stats.preload;
        if (event === "open.gif") {
          rawOpens += stats.raw;
          if (recipient && stats.accepted) opened.add(recipient);
        }
        if (event === "click") {
          rawClicks += stats.raw;
          if (recipient && stats.accepted) clicked.add(recipient);
        }
        if (event === "page") pageViews += stats.accepted;
        if (event === "cta") ctaClicks += stats.accepted;
        if (event === "conversion") conversionSignals += stats.accepted;
      }
    }
    return {
      rawHits, rawOpens, rawClicks, filteredHits:Object.values(exclusions).reduce((n, v) => n + v, 0), exclusions, duplicateHits,
      trackedDeliveries:recipients.size, opens:opened.size, openBps:recipients.size ? responseBps(opened.size, recipients.size) : null,
      linkedDeliveries:links.size, clicks:clicked.size, clickBps:links.size ? responseBps(clicked.size, links.size) : null,
      pageViews, ctaClicks, conversionSignals, confirmedConversions:acquisitions(tables, actions),
    };
  }
  return { productId, totals:metrics(), campaigns:[...names].map(campaign => ({
    campaign, audience:campaigns.get(campaign) ?? null, ...metrics(campaign),
  })) };
}
