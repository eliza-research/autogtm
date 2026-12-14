import { audienceMatch, pageReelEligible } from "../gen/engine.ts";
import { requirePageReelReceipt } from "./page-reel-store.ts";
import { currentBrief, revisionHash } from "./revisions.ts";
import { Schema as S } from "effect";
import { apply, pinEligible, xVideoEligible, distinctSentProof, mayReconcile, decodeEvent, decodeState, initial, publishable, sameAccount } from "../gen/engine.store.ts";
import { canSendOutreach } from "../gen/engine__marketingPolicy.ts";
import { requireCampaignEvidence } from "./agents.ts";
import { checkTracking } from "./analytics.ts";
import { checkAsset, publishedAsset } from "./assets.ts";
import { active, identity, useDevice } from "./authority.ts";
import { opportunityBinding } from "./opportunities.ts";
import { requireDistributionEvidence } from "./distribution-check.ts";
import { checkSpend, reserved } from "./spending.ts";
import { validateAction } from "./browser-surfaces.ts";
import { checkPermission, checkRecipient, counted, day, targetFor } from "./contacts.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { draft, id, label, text, type Action, type Tables, type communityBinding } from "./records.ts";

export { reserved, summarizeCost } from "./spending.ts";

export class Refusal extends Error {}

export function recordTransition(tables: Tables, row: Action, input: unknown, at: number) {
  const decoded = decodeEvent(input);
  if (!decoded.ok) throw new Refusal("Unknown dispatch event");
  const event = decoded.value;
  const state = decodeState(row.state);
  requireThat(state.ok, "Invalid dispatch state");
  const next = apply(state.value, event);
  if (!next.ok) throw new Refusal("Refused " + event.type + " from " + row.state.phase);
  return tables.actions.put(row.packet.id, { ...row, state: next.value }, at, event.type).state;
}

const directChannels = new Set(["email", "vc", "sales", "press", "partners", "creators", "podcast", "sms", "whatsapp", "referral"]);
const creative = new Set(["post", "ad", "submit", "edit"]);
const guarded = new Set(["craigslist", "hackernews"]);

// spec/engine/index.md, "Story: Plan a launch from product evidence"
function checkOriginal(tables: Tables, packet: Action["packet"]) {
  if (packet.kind !== "edit" && packet.kind !== "archive") return;
  const original = tables.actions.get(packet.target);
  requireThat(original.state.phase === "Confirmed" && original.packet.accountId === packet.accountId &&
    ["post","record","ad"].includes(original.packet.kind), "Change the original on the same account");
  requireThat(!tables.products.get(packet.productId).brief.audiences ||
    audienceMatch(original.packet.campaign, packet.campaign, original.packet.channel === packet.channel),
  "Keep edits and archives tied to the original campaign");
}

// spec/engine/index.md, "Story: Review one exact action before release"
export function previewAction(tables: Tables, productId: string, value: unknown, at: number, simulated: boolean, community?:typeof communityBinding.Type) {
  const input = parse(draft, value);
  requireThat(!tables.actions.find(input.id), "Action ID already used");
  const account = tables.accounts.get(input.accountId);
  requireThat(account.productId === productId && account.channel === input.channel, "Account channel mismatch");
  requireThat(!guarded.has(input.channel) || input.kind === "research", "Read-only channel");
  requireThat(!input.scenario || simulated, "No simulated response in a live workspace");
  const conversation = ["youtube", "instagram"].includes(input.channel) && input.kind === "comment";
  requireThat(conversation === !!community && (!community || input.parent), "Reply through the matched community conversation");
  const direct = input.kind === "message" || input.kind === "reply" || (input.kind === "comment" && !community);
  requireThat(input.kind !== "comment" || community || (!directChannels.has(input.channel) && input.review && input.rights && input.contactId),
    "Public comments require a reviewed conversation or verified author");
  requireThat(!directChannels.has(input.channel) || direct || input.kind === "research", "Contact route requires a recipient");
  requireThat(direct === !!input.contactId && direct !== !!input.target, "Use a contact for messages or an explicit destination for publication");
  requireThat(input.kind !== "ad" || input.amountCents, "Ad budget is missing");
  requireThat(!input.channel.endsWith("-ads") || ["ad","research","archive"].includes(input.kind), "Use a capped ad buy");
  requireThat(!input.amountCents || input.kind === "ad" || input.kind === "submit", "Unexpected charge");
  const pin = input.provider && input.channel === "pinterest";
  const pageReel = !!(input.provider && input.channel === "facebook" && input.asset);
  const xVideo = !!(input.provider && input.channel === "x" && input.asset);
  requireThat(pin || (input.altText === undefined && input.link === undefined && (xVideo || pageReel || input.original === undefined)),
    "Pin metadata is restricted to Pinterest. Only X videos and Facebook Page Reels also accept original footage confirmation.");
  if (input.provider) {
    requireThat(input.kind === "post" && account.providerId && ["x","instagram","facebook","bluesky","mastodon","youtube","tiktok","threads","linkedin","pinterest"].includes(input.channel),
      "Automatic publishing requires an eligible provider and account");
    requireThat(simulated || input.channel !== "linkedin" || input.dueAt === undefined, "Member posts cannot be scheduled");
    if (pageReel && input.asset) {
      requireThat(pageReelEligible(input.original === true, tables.media.get(input.asset).format === "video/mp4",
        input.target === "public", !!input.rights, !!input.review), "Review the original MP4, Page Reel rights and public audience");
    }
    if (xVideo && input.asset) {
      requireThat(xVideoEligible(input.original === true, tables.media.get(input.asset).format === "video/mp4",
        input.target === "public", !!(input.review && input.rights)), "Review the original MP4, rights and public X audience");
    }
    if (pin) {
      const url = tables.products.get(productId).brief.url;
      const format = input.asset ? tables.media.get(input.asset).format : undefined;
      requireThat(pinEligible(input.original === true, format === "image/jpeg" || format === "image/png",
        !!input.target && /^[1-9][0-9]{0,29}$/.test(input.target),
        input.link === url && url.startsWith("https://") && !/[?#]/.test(url),
        input.subject?.length ?? 0,input.altText?.length ?? 0,input.body.length)
        && input.privacy === undefined && input.synthetic === undefined && input.madeForKids === undefined,
        "Confirm the Pin board ID, original media, accessible text, title and exact product URL");
    } else if (input.channel === "youtube") {
      requireThat(input.subject && input.asset && input.privacy && input.madeForKids !== undefined && input.synthetic !== undefined
        && input.target === input.privacy, "Specify matching YouTube audience, title and disclosure fields");
    } else {
      requireThat(input.privacy === undefined && input.synthetic === undefined && input.madeForKids === undefined && input.subject === undefined,
        "Visibility, title and audience fields are supported only by YouTube");
      requireThat(input.target === (input.channel === "tiktok" ? "creator-inbox" : "public"), "Explicit provider audience required");
    }
    requireThat((input.channel === "instagram") === !!(input.imageUrl || input.videoUrl) && !(input.imageUrl && input.videoUrl),
      "Instagram requires one reviewed JPEG or Reel URL");
    requireThat((xVideo || pageReel || ["youtube", "tiktok", "instagram", "pinterest"].includes(input.channel)) === !!input.asset, "Media uploads require an approved media ID");
  }
  if (creative.has(input.kind)) requireThat(input.review && input.rights, "Creative review and rights evidence required");
  if (input.kind === "reply") {
    const parent = input.parent && tables.actions.get(input.parent);
    requireThat(parent && parent.state.phase === "Confirmed" && parent.packet.contactId === input.contactId &&
      parent.packet.accountId === input.accountId && tables.replies.list().some(reply => reply.actionId === input.parent && reply.human),
    "Reply needs a matched human conversation");
  }
  if (input.contactId) checkPermission(tables,productId,tables.contacts.get(input.contactId),input.channel,input.campaign,at);
  const target = input.contactId ? targetFor(tables.contacts.get(input.contactId), input.channel) : input.target;
  requireThat(target, "No target");
  const asset = input.asset && tables.media.get(input.asset);
  if (input.provider && input.channel === "instagram") {
    if (input.videoUrl) requireThat(asset && asset.format === "video/mp4" && input.videoUrl.endsWith("/" + asset.digest + ".mp4"),
      "Use the approved Reel digest as the filename");
    else requireThat(asset && asset.format === "image/jpeg" && (input.imageUrl?.endsWith("/" + asset.digest + ".jpg") ||
      input.imageUrl?.endsWith("/" + asset.digest + ".jpeg")), "Use the approved JPEG digest as the filename");
  }
  const opportunityHash = opportunityBinding(tables,productId,input,at);
  const packet = { ...input, briefHash:revisionHash(tables.products.get(productId).brief,tables.products.get(productId).revision), ...(opportunityHash ? { opportunityHash } : {}), ...(community ? {community} : {}), target, productId, sender: account.sender, accountHash:identity(account),
    ...(asset ? { assetHash: asset.digest } : {}) };
  checkOriginal(tables, packet);
  checkTracking(tables, packet, at);
  const issue = validateAction(packet);
  requireThat(!issue, issue ?? "Invalid action");
  return { packet, fingerprint:fingerprint(packet), state:initial, created:at };
}

// spec/engine/index.md, "Story: Review one exact action before release"
export function propose(tables: Tables, productId:string, value:unknown, at:number, simulated:boolean, community?:typeof communityBinding.Type) {
  const row = previewAction(tables,productId,value,at,simulated,community);
  return tables.actions.put(row.packet.id,row,at,"draft");
}

export function approve(tables: Tables, input: unknown, at: number) {
  const decision = parse(S.Struct({ id, fingerprint: id, reviewer: label }), input);
  const row = tables.actions.get(decision.id);
  checkOriginal(tables, row.packet);
  checkTracking(tables, row.packet, at);
  requireThat(currentBrief(tables.products.get(row.packet.productId),row.packet.briefHash), "Product brief changed after drafting");
  if (row.packet.contactId) checkPermission(tables,row.packet.productId,tables.contacts.get(row.packet.contactId),row.packet.channel,row.packet.campaign,at);
  requireCampaignEvidence(tables, row.packet, at);
  requireDistributionEvidence(tables,row.packet,at);
  requireThat(opportunityBinding(tables,row.packet.productId,row.packet,at) === row.packet.opportunityHash, "Opportunity changed after drafting");
  const state = recordTransition(tables, row, { type: "approve", exact: row.fingerprint === decision.fingerprint && row.fingerprint === fingerprint(row.packet) }, at);
  return tables.actions.put(decision.id, { ...row, reviewedBy: decision.reviewer, state }, at, "approved");
}

// spec/engine/index.md, "Story: Lease a healthy account and resolve takeover"
// spec/engine/index.md, "Story: Review one exact action before release"
// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
export function reserve(tables: Tables, productId: string, actionId: string, at: number, expected: string,
  options: {token?:string; reading?: unknown; community?:string} = {}) {
  const row = tables.actions.get(actionId);
  const { packet } = row;
  checkOriginal(tables, packet);
  checkTracking(tables, packet, at);
  const account = tables.accounts.get(packet.accountId);
  const product = tables.products.get(productId);
  requireThat(!packet.community || (options.token && options.community === packet.community.fingerprint), "Community approval required");
  requireThat(!row.erased && active(tables, productId), "Workspace or product paused");
  requireThat(row.fingerprint === expected && expected === fingerprint(packet) && packet.productId === productId, "Approval no longer matches");
  requireThat(sameAccount(productId, account.productId, !account.suspended, product.paused)
    && account.channel === packet.channel && packet.accountHash === identity(account), "Inactive, paused or changed account");
  requireThat(currentBrief(product,packet.briefHash), "Product brief changed after review");
  requireCampaignEvidence(tables, packet, at);
  requireDistributionEvidence(tables,packet,at);
  requireThat(opportunityBinding(tables,productId,packet,at) === packet.opportunityHash, "Opportunity changed after review");
  const all = tables.actions.list();
  const used = all.filter(item => counted(item) && (reserved(item) || Math.floor((item.reservedAt ?? 0) / day) === Math.floor(at / day)));
  const onAccount = used.filter(item => item.packet.accountId === account.id);
  requireThat(!onAccount.some(reserved), "Reconcile the outstanding account claim first");
  const healthy = !account.takeover && account.risk <= 24 && account.warmupDay > 0;
  requireThat(publishable(row.state.phase === "Approved", !!row.reviewedBy, healthy, packet.dueAt ?? 0, at, product.paused),
    "Unapproved, pending schedule or unhealthy account");
  requireThat(onAccount.length < account.dailyCap, "Daily account cap reached");
  if (packet.contactId || packet.community) {
    requireThat(canSendOutreach(false, false, product.paused, used.filter(item => item.packet.contactId || item.packet.community).length, product.limits.sends),
      "Daily outreach cap reached");
    if (packet.contactId) checkRecipient(tables, row, at, onAccount.length, account.dailyCap, tables.mode.get("clock").simulated);
  }
  if (packet.amountCents) checkSpend(tables, row, all, at);
  checkAsset(tables, packet);
  useDevice(tables, packet.accountId, options.reading, at);
  const state = recordTransition(tables, row, { type: "reserve", allowed: true }, at);
  return tables.actions.put(actionId, { ...row, state, reservedAt: at,
    ...(options.token ? { flight:{tokenHash:fingerprint(options.token), until:at + 600000} } : {}) }, at, "claimed");
}

// spec/engine/index.md, "Story: Freeze operations and separate product accounts"
// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
export function distinctXPost(tables:Tables, actionId:string, postId:string) {
  const used = tables.actions.list().some(other => {
    if (other.packet.channel !== "x" || other.packet.id === actionId) return false;
    const id = /^(?:xvideo|upload:x:check):([1-9]\d{0,18}):/.exec(other.receipt ?? other.pendingReceipt ?? "")?.[1];
    return other.receipt === postId || id === postId || other.receiptHash === fingerprint(postId);
  });
  requireThat(!used,"X post already attributed");
}

// spec/engine/index.md, "Story: Freeze operations and separate product accounts"
export function settle(tables: Tables, input: unknown, at: number, token?: string, verifiedMail?: string, verifiedSocial?:string) {
  const disposition = parse(S.Struct({ id, outcome: S.Literals(["confirmed","cancelled","uncertain","takeover"]), evidence: text, reviewer:S.optionalKey(label) }), input);
  const answer = { ...disposition };
  const row = tables.actions.get(answer.id);
  const owned = !!token && row.flight?.tokenHash === fingerprint(token);
  requireThat(!row.erased && mayReconcile(row.flight?.until ?? 0, at, owned, !!answer.reviewer),
    "Active execution or missing reconciliation reviewer");
  const confirmed = answer.outcome === "confirmed";
  if (confirmed) requirePageReelReceipt(tables.pageReels, row, answer.evidence);
  requireThat(!confirmed || !/^(?:inbox|upload|container):/i.test(answer.evidence), "A pending upload is not a publication receipt");
  if (!tables.mode.get("clock").simulated && row.packet.provider && !token) {
    if (row.packet.channel === "linkedin") answer.evidence = "local-" + fingerprint(answer.evidence);
    if (row.packet.channel === "pinterest" && !/^pin-[a-f0-9]{64}$/.test(answer.evidence)) {
      answer.evidence = "local-" + fingerprint(answer.evidence);
    }
  }
  if (confirmed && row.packet.provider && ((row.packet.channel === "x" && row.packet.assetHash) ||
    (row.packet.channel === "instagram" && row.packet.videoUrl))) {
    requireThat(owned || verifiedSocial === answer.evidence,"Verify the video through social-metrics before confirmation");
  }
  if (confirmed && row.packet.provider && row.packet.channel === "x") {
    const postId = row.packet.assetHash ? /^xvideo:([1-9]\d{0,18}):13_[1-9]\d{0,18}:[a-f0-9]{64}$/.exec(answer.evidence)?.[1] : answer.evidence;
    requireThat(postId,"Missing a verified X video receipt");
    distinctXPost(tables,row.packet.id,postId);
  }
  const mail = tables.mail.find(answer.id);
  if (mail && row.providerSubmittedAt !== undefined && confirmed) {
    requireThat(verifiedMail === answer.evidence && mail.threadId, "Verify Gmail Sent before confirming direct mail");
  }
  requireThat(!mail || distinctSentProof(confirmed, answer.evidence, mail.draftId ?? "", mail.draftMessageId ?? "", mail.messageId),
    "Confirm the sent receipt separately from the draft");
  if (confirmed) requireThat(!tables.actions.list().some(other => (other.receipt === answer.evidence || other.receiptHash === fingerprint(answer.evidence)) && other.packet.channel === row.packet.channel),
    "Receipt already attributed");
  const state = recordTransition(tables, row, confirmed ? { type: "confirm", evidence: true }
    : answer.outcome === "cancelled" ? { type: "cancel", verified: true } : { type: "loseReceipt" }, at);
  if (answer.outcome === "takeover") {
    const account = tables.accounts.get(row.packet.accountId);
    tables.accounts.put(account.id, { ...account, takeover: true }, at, "security challenge");
  }
  if (confirmed) publishedAsset(tables, row.packet, at);
  const completed = { ...row };
  delete completed.flight;
  if (completed.providerStage && (confirmed || answer.outcome === "cancelled")) {
    delete completed.pendingReceipt;
    delete completed.providerStage;
  }
  return tables.actions.put(answer.id, { ...completed, state, verifiedAt: at, result: answer.evidence,
    ...(confirmed ? { receipt: answer.evidence } : {}) }, at, answer.outcome + (answer.reviewer ? " " + fingerprint(answer.reviewer) : ""));
}
