import { revisionHash } from "./revisions.ts";
// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
// spec/engine/index.md, "Story: Prepare a paced campaign from sourced agent work"
// spec/engine/index.md, "Story: Review one exact action before release"
import { isIP } from "node:net";
import { Schema as S } from "effect";
import { distributionPermitted, placementRequired, initial, sameAccount } from "../gen/engine.ts";
import { maxPlatformReportRisk } from "../gen/engine__marketingPolicy.ts";
import { evidence, uncited } from "./agents.ts";
import { checkAsset } from "./assets.ts";
import { active, identity } from "./authority.ts";
import { validateAction } from "./browser-surfaces.ts";
import { checkRecipient, counted, day, isSuppressed, links, sourceUrl, targetFor } from "./contacts.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { opportunityBinding } from "./opportunities.ts";
import { amount, draft, id, label, text, type Action, type Tables } from "./records.ts";
import { checkSpend, reserved, summarizeCost } from "./spending.ts";
import { parseSource } from "./strategy.ts";

const reference = S.Struct({ url: label, observedOn: label });
const citation = S.Struct({ ...reference.fields, claim: text.check(S.isMaxLength(1500)) });
const core = {
  id, campaign: id, accountId: id, headline: citation,
  claims: S.Array(citation).check(S.isMinLength(1), S.isMaxLength(10)),
};
const purchase = {
  currency: S.Literal("USD"), amountCents: amount, authorizedCents: amount, authorization: reference,
};
const ad = {
  ...core, ...purchase, begins: amount, ends: amount, market: label, destination: label,
  goal: S.Literals(["visit", "signup", "activation", "meeting", "sale"]),
  category: S.Literals(["standard", "employment", "housing", "credit", "finance", "health", "politics", "minors", "sensitive", "other-restricted"]),
};
const keyword = label.check(S.isMaxLength(80), S.isPattern(/^[\p{L}\p{M}][\p{L}\p{M}\p{N} '&-]*$/u));
const social = { ...ad, asset: id };
export const distributionPlan = S.Union([
  S.Struct({ ...ad, channel: S.Literal("google-ads"), keyword, match: S.Literals(["exact", "phrase"]),
    alternatives: S.Array(citation).check(S.isMinLength(2), S.isMaxLength(14)) }),
  S.Struct({ ...social, channel: S.Literal("meta-ads"), placement: S.Literals(["facebook-feed", "instagram-feed", "instagram-reels"]) }),
  S.Struct({ ...social, channel: S.Literal("linkedin-ads"), members: amount,
    jobFunction: S.Literals(["marketing", "sales", "operations", "engineering", "purchasing", "education", "business-development"]) }),
  S.Struct({ ...social, channel: S.Literal("tiktok-ads"), sound: S.Literals(["original", "commercial-library", "silent"]) }),
  S.Struct({ ...social, channel: S.Literal("x-ads"), keyword }),
  S.Struct({ ...core, channel: S.Literal("press"), contactId: id, byline: citation, embargoUntil: amount }),
  S.Struct({ ...core, ...purchase, channel: S.Literal("newswire"), service: S.Literal("PR Newswire"),
    issuer: label, dateline: label, circuit: label, embargoUntil: amount, publishAt: amount,
    mediaContact: S.Struct({ name: label, phone: label.check(S.isPattern(/^\+[1-9]\d{6,14}$/u)) }),
    quote: S.Struct({ ...reference.fields, number: id, expiresAt: amount, correctionRoute: label }),
  }),
]);
export type DistributionPlan = typeof distributionPlan.Type;
type Ad = Extract<DistributionPlan, { begins: number }>;
type Wire = Extract<DistributionPlan, { channel: "newswire" }>;
type Source = ReturnType<typeof parseSource>;
type Evidence = ReturnType<ReturnType<typeof evidence>["assess"]>;
type Packet = Action["packet"];
type Prepared = { input: typeof draft.Type; packet: Packet; fingerprint: string };

const stored = S.fromJsonString(S.Struct({ distribution: S.Literal(1), plan: distributionPlan, settings: S.Json, revision: id }));
const identifier = (productId: string, key: string) => "distribution-" + fingerprint([productId, key]);
const iso = (at: number) => new Date(at).toISOString();
const normalized = (value: string) => value.normalize("NFKC").replace(/\p{Cf}/gu, "").toLowerCase();
const restricted = /\b(?:hiring|recruit(?:ment|ing)?|employment|jobs?|vacanc(?:y|ies)|housing|mortgages?|loans?|credit|insurance|invest(?:ing|ment)|political|election|patients?|minors?|children|teens?|race|ethnicity|religion|pregnan(?:t|cy)|disability|sexual orientation|gender)\b/iu;
const words = /^[\p{L}\p{M}][\p{L}\p{M} .,'’&-]*$/u;

export function distributionSource(packet: Packet) {
  if (!/^distribution-[a-f0-9]{64}$/u.test(packet.id) && !packet.source.startsWith('{"distribution":1,')) return;
  const source = parse(stored, packet.source);
  requireThat(identifier(packet.productId, source.plan.id) === packet.id, "Distribution ID does not match its plan");
  return source;
}

function publicCopy(plan: DistributionPlan) {
  const headlines = [plan.headline, ...(plan.channel === "google-ads" ? plan.alternatives : [])];
  const lines = [...headlines, ...plan.claims];
  return { headlines, lines, body: plan.claims.map(row => row.claim).join("\n\n") };
}

function publicPage(value: string) {
  const url = sourceUrl(value);
  requireThat(url.protocol === "https:" && !url.port && !isIP(url.hostname) && url.hostname.includes(".")
    && !/\.(?:local|localhost|internal|lan|home|onion|invalid|arpa)$/u.test(url.hostname)
    && url.hostname.split(".").every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(part)),
  "Use a public HTTPS page for the byline or destination");
  return url;
}

function validateAd(plan: Ad, markets: readonly string[], host: string, mediaType?: string) {
  const { lines, headlines } = publicCopy(plan);
  requireThat(markets.includes(plan.market) && words.test(plan.market), "Select one named market in the product brief");
  const url = publicPage(plan.destination);
  requireThat(url.hostname === host && !url.hash && !url.search
    && plan.destination === url.href && lines.some(row => row.url === plan.destination),
  "Use a clean product HTTPS landing page backed by a cited claim");
  if ("keyword" in plan) {
    const phrase = normalized(plan.keyword);
    requireThat(lines.some(row => normalized(row.claim).includes(phrase)), "Choose a contextual keyword from the cited copy");
  }
  if ("asset" in plan) requireThat(mediaType?.startsWith("image/") || mediaType === "video/mp4", "Use a reviewed image or MP4");
  const days = Math.ceil((plan.ends - plan.begins) / day);
  switch (plan.channel) {
    case "google-ads":
      requireThat(days <= 90, "Search total budgets support at most 90 days");
      requireThat(headlines.every(row => row.claim.length <= 30) && plan.claims.length >= 2 && plan.claims.length <= 4
        && plan.claims.every(row => row.claim.length <= 90), "Review responsive Search headline and description limits");
      break;
    case "linkedin-ads":
      requireThat(plan.members >= 300, "LinkedIn audience estimate below 300");
      requireThat(plan.amountCents >= Math.max(10_000, days * 1_000), "Check the LinkedIn lifetime budget minimum");
      requireThat(mediaType?.startsWith("image/"), "Use a reviewed LinkedIn single image");
      break;
    case "tiktok-ads":
      requireThat(plan.amountCents > 5_000 && plan.amountCents >= days * 2_000, "Check TikTok campaign and ad group minimums");
      requireThat(mediaType === "video/mp4", "Provide the reviewed vertical MP4 for TikTok");
      break;
    case "meta-ads":
      requireThat(plan.placement !== "instagram-reels" || mediaType === "video/mp4", "Supply a reviewed Reel in MP4 format");
      break;
    case "x-ads":
      requireThat(lines.map(row => row.claim).join(" ").length <= 255, "Shorten the promoted copy and verify its rendered length");
      break;
  }
}

function launchSettings(plan: DistributionPlan) {
  if (plan.channel === "press") return {
    route: "named-editorial", contactId: plan.contactId, byline: plan.byline.url, discloseAfter: plan.embargoUntil ? iso(plan.embargoUntil) : null,
  };
  if (plan.channel === "newswire") return {
    route: "paid-syndication", service: plan.service, issuer: plan.issuer, circuit: plan.circuit,
    quote: plan.quote.number, correctionRoute: plan.quote.correctionRoute,
    currency: plan.currency, totalCents: plan.amountCents, discloseAfter: plan.embargoUntil ? iso(plan.embargoUntil) : null,
    submitBefore: iso(Math.min(plan.quote.expiresAt, plan.publishAt)), publishAt: iso(plan.publishAt),
  };
  const flight = { route: "paid-ad", state: "paused", market: plan.market, goal: plan.goal, destination: plan.destination,
    begins: iso(plan.begins), ends: iso(plan.ends), currency: plan.currency, totalCents: plan.amountCents,
    automaticExpansion: false, audienceUploads: false, ...("asset" in plan ? { asset: plan.asset } : {}) };
  switch (plan.channel) {
    case "google-ads": return { ...flight, format: "responsive-search", keyword: plan.keyword, match: plan.match,
      headlines: publicCopy(plan).headlines.map(row => row.claim), descriptions: plan.claims.map(row => row.claim) };
    case "meta-ads": return { ...flight, format: plan.placement, audience: "broad" };
    case "linkedin-ads": return { ...flight, format: "single-image", jobFunction: plan.jobFunction, estimatedMembers: plan.members };
    case "tiktok-ads": return { ...flight, format: "non-spark-vertical", audience: "broad", sound: plan.sound };
    case "x-ads": return { ...flight, format: "promoted-post", keyword: plan.keyword };
  }
}

function quoteClaim(plan: Wire) {
  return {
    url: plan.quote.url, observedOn: plan.quote.observedOn,
    claim: "PR Newswire quote " + plan.quote.number + " for " + plan.issuer + " covers " + plan.circuit
      + " for an all-inclusive USD " + plan.amountCents + " cents through " + iso(plan.quote.expiresAt)
      + ". Release proof " + fingerprint([plan.headline, plan.claims, plan.mediaContact, plan.dateline, plan.publishAt, plan.quote.correctionRoute]) + ".",
  };
}

function authorization(plan: Exclude<DistributionPlan, { channel: "press" }>, productId: string, briefHash: string, accountHash: string, assetHash?: string) {
  const scope = plan.channel === "newswire"
    ? "Authorized sender, issuer, public media contact, release accuracy, publication timing, corrections and redistribution rights checked."
    : "Standard audience, placements, paid creative rights, landing page, conversion tracking, fixed total cap and stop date checked.";
  return { ...plan.authorization,
    claim: scope + " Authorize up to USD " + plan.authorizedCents + " cents for one " + plan.channel + " placement. Plan "
      + fingerprint([productId, briefHash, accountHash, assetHash, plan, launchSettings(plan)]) + ".",
  };
}

function editorial(tables: Tables, plan: Extract<DistributionPlan, { channel: "press" }>, copy: string,
  account: ReturnType<Tables["accounts"]["get"]>, others: Action[]) {
  const contact = tables.contacts.get(plan.contactId);
  publicPage(plan.byline.url);
  requireThat(contact.role === "writer" || contact.role === "media", "Select one named writer or media contact");
  requireThat(contact.sources.includes(plan.byline.url) && S.is(label)(plan.byline.claim)
    && !/^(?:editor|team|newsroom|press|staff|unknown)$/iu.test(contact.name), "Match the byline to a named contact and their public source");
  requireThat(contact.fit.audience && contact.fit.market && !isSuppressed(tables, contact.profiles), "Review contact fit or suppression");
  requireThat(!others.some(row => row.packet.contactId === contact.id && row.state.phase !== "Cancelled" &&
    (row.state.phase !== "Confirmed" || row.packet.campaign === plan.campaign)), "A pitch or open action already covers this contact");
  requireThat(account.postalAddress, "A press pitch needs a sender address");
  const body = "Hi " + contact.name + ",\n\nYour coverage of “" + plan.byline.claim + "” at " + contact.company
    + " prompted this note.\n\n" + copy + "\n\nWould further details be helpful?\n\n"
    + account.sender + " · " + account.postalAddress + "\nReply STOP to opt out.";
  return { body, contact, target: targetFor(contact, "press") };
}

function release(plan: Wire, body: string) {
  return plan.dateline + " • " + iso(plan.publishAt).slice(0, 10) + "\n\n" + body + "\n\nIssued by " + plan.issuer
    + "\nMedia contact, " + plan.mediaContact.name + " " + plan.mediaContact.phone;
}

export function reviewDistribution(tables: Tables, productId: string, plan: DistributionPlan, at: number, checking?: string) {
  const product = tables.products.get(productId);
  const { brief, limits } = product;
  const briefHash = revisionHash(brief,product.revision);
  const simulated = tables.mode.get("clock").simulated;
  const account = tables.accounts.find(plan.accountId);
  const media = "asset" in plan ? tables.media.find(plan.asset) : undefined;
  const creative = media && tables.creative.find(media.id);
  const actionId = identifier(productId, plan.id);
  const others = tables.actions.list().filter(row => row.packet.id !== checking);
  const pending = others.filter(row => row.state.phase === "Draft" || row.state.phase === "Approved");
  const cost = summarizeCost(others, at);
  const pendingCents = pending.reduce((sum, row) => sum + (row.packet.amountCents ?? 0), 0);
  const holds: string[] = [];
  const required: (typeof citation.Type)[] = [];
  const sources: Evidence[] = [];
  const { assess } = evidence(tables, productId);
  const { lines, body } = publicCopy(plan);
  const settings = launchSettings(plan);
  const source = (name: string, value: typeof citation.Type, attestation = false) => {
    const input = parseSource({ id: name, ...value }, { recordRefs: brief.evidence });
    const proof = assess(input);
    sources.push(proof);
    if (!proof.supported || proof.observedOn > iso(at).slice(0, 10)
      || (proof.origin !== "attested" && (attestation || proof.origin !== "observed"))) {
      holds.push("Verify the exact " + name + " claim, date and source");
    }
    return proof;
  };
  let prepared: Prepared | undefined;
  try {
    requireThat(account && account.channel === plan.channel && brief.channels.includes(plan.channel), "Select a matching enrolled channel account");
    const accountHash = identity(account);
    const copySources: Source[] = lines.map((row, index) => source("copy-" + (index + 1), row));
    if (plan.channel === "press") copySources.push(source("byline", plan.byline));
    const paused = !active(tables, productId);
    requireThat(sameAccount(productId, account.productId, !account.suspended, paused) && !account.takeover
      && account.risk <= maxPlatformReportRisk && account.warmupDay > 0, "Account paused, suspended or awaiting review");
    requireThat(!others.some(row => row.packet.id === actionId), "Distribution action ID already exists");
    requireThat(new Set(lines.map(row => normalized(row.claim))).size === lines.length, "Use distinct copy claims");
    requireThat(lines.every(row => !/[\p{Cc}\p{Cf}]/u.test(row.claim)) && S.is(label)(plan.headline.claim),
      "Use one clean line for each cited statement");
    const schedule = "begins" in plan ? plan.begins : plan.embargoUntil;
    const used = others.filter(row => !row.erased && (row.state.phase === "Draft" || row.state.phase === "Approved" || (counted(row) &&
      (reserved(row) || Math.floor((row.reservedAt ?? 0) / day) === Math.floor(at / day)))));
    const accountUse = used.filter(row => row.packet.accountId === account.id);
    requireThat(!accountUse.some(reserved) && accountUse.length < account.dailyCap, "Account capacity or outstanding reservation requires review");
    const pitch = plan.channel === "press" ? editorial(tables, plan, body, account, others) : undefined;
    let paid: { rights: string; review: string; amountCents: number } | undefined;
    if (plan.channel !== "press") {
      if (plan.channel === "newswire") {
        requireThat(plan.embargoUntil < plan.publishAt && plan.embargoUntil < plan.quote.expiresAt,
          "Allow a submission window after the embargo and before publication and quote expiry");
        requireThat(words.test(plan.dateline) && words.test(plan.mediaContact.name) && !links(plan.issuer).length,
          "Review the issuer, dateline and media contact");
        requireThat(!others.some(row => {
          if (row.erased || row.state.phase === "Cancelled" || row.packet.channel !== "newswire") return false;
          const prior = distributionSource(row.packet)?.plan;
          return prior?.channel === "newswire" && prior.quote.number === plan.quote.number;
        }), "This wire quote already has a submission");
        const quote = quoteClaim(plan);
        required.push(quote);
        source("wire-quote", quote, true);
      } else {
        requireThat(!("asset" in plan) || media, "Register the exact creative first");
        validateAd(plan, brief.markets, sourceUrl(brief.url).hostname, media?.format);
        const targeting = [plan.market, "keyword" in plan ? plan.keyword : ""].map(normalized);
        requireThat(!brief.exclusions?.some(item => targeting.includes(normalized(item))), "Excluded by the product brief");
      }
      const approval = authorization(plan, productId, briefHash, accountHash, media?.digest);
      const proof = source("authorization", approval, true);
      const special = plan.channel !== "newswire" && (plan.category !== "standard" ||
        ["job", "recruit", "fundraise"].includes(brief.motion ?? "product") ||
        restricted.test(normalized([brief.description, ...lines.map(row => row.claim), plan.market].join(" "))));
      const end = plan.channel === "newswire" ? Math.min(plan.quote.expiresAt, plan.publishAt) : plan.ends;
      if (!distributionPermitted(special, !holds.length, plan.amountCents, plan.authorizedCents, schedule, end, at)) {
        requireThat(!special, "Restricted campaigns require a separate audience and policy review");
        requireThat(schedule < end && at < end, "Invalid or expired flight, publication or quote");
        requireThat(plan.amountCents > 0 && plan.amountCents <= plan.authorizedCents, "Amount exceeds authorization or is zero");
        holds.push("Paid claims or purchase authority still need verification");
      }
      required.push(approval);
      requireThat(Number.isSafeInteger(pendingCents) && cost.daily + pendingCents + plan.amountCents <= limits.daily
        && cost.monthly + pendingCents + plan.amountCents <= limits.monthly, "Pending placements exceed available daily or monthly headroom");
      paid = { amountCents: plan.amountCents, rights: approval.claim, review: proof.url + " • " + proof.observedOn };
    } else {
      requireThat(used.filter(row => row.packet.contactId || row.packet.community).length < limits.sends, "Outreach cap reached");
    }
    const revision = fingerprint({ productId, accountHash, sources, contact: pitch?.contact, media: media?.digest, qa: [creative?.lintEvidence, creative?.qaEvidence] });
    const encoded = JSON.stringify({ distribution: 1, plan, settings, revision });
    requireThat(S.is(text)(encoded), "Shorten the distribution plan before review");
    const target = pitch?.target ?? (plan.channel === "newswire" ? plan.service + " • " + plan.circuit : "destination" in plan ? plan.destination : "");
    const input = parse(draft, {
      id: actionId, campaign: plan.campaign, channel: plan.channel, accountId: account.id,
      kind: pitch ? "message" : plan.channel === "newswire" ? "submit" : "ad",
      ...(pitch ? { contactId: pitch.contact.id } : { target }),
      subject: plan.headline.claim, body: pitch?.body ?? (plan.channel === "newswire" ? release(plan, body) : body),
      source: encoded, dueAt: schedule, ...paid, ...(media ? { asset: media.id } : {}),
    });
    const visible = plan.headline.claim + "\n" + input.body + "\n" + lines.map(row => row.claim).join("\n");
    requireThat(!/\brecord:/iu.test(visible) && !uncited(visible, copySources), "Remove private references or unsupported links from the copy");
    const opportunityHash = opportunityBinding(tables, productId, input, at);
    const packet = { ...input, productId, briefHash, target, sender: account.sender, accountHash, ...(media ? { assetHash: media.digest } : {}),
      ...(opportunityHash ? { opportunityHash } : {}) };
    const issue = validateAction(packet);
    requireThat(!issue, issue ?? "Invalid distribution action");
    const candidate = { packet, fingerprint: fingerprint(packet), state: initial, created: at };
    if (pitch) checkRecipient(tables, candidate, at, accountUse.length, account.dailyCap, simulated);
    if (paid) checkSpend(tables, candidate, others, at);
    checkAsset(tables, packet);
    if (!holds.length) prepared = { input, packet, fingerprint: candidate.fingerprint };
  } catch (error) {
    holds.push(error instanceof Error ? error.message : "Review this distribution plan");
  }
  const preview = fingerprint({ product, account, plan, simulated, sources, holds, day: Math.floor(at / day),
    pendingCents, cost, action: prepared?.fingerprint });
  return { preview, actionId, settings, prepared, holds, required, sources, cost: { ...cost, pendingCents } };
}

export function requireDistributionEvidence(tables: Tables, packet: Packet, at: number) {
  const source = distributionSource(packet);
  requireThat(placementRequired(tables.mode.get("clock").simulated,!!packet.amountCents,!!source),
    "Prepare and verify the live placement through distribution");
  if (!source) return;
  const check = reviewDistribution(tables, packet.productId, source.plan, at, packet.id);
  requireThat(check.prepared?.fingerprint === fingerprint(packet), "Distribution evidence or conditions changed. " + check.holds.join(". "));
}
