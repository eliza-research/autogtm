# Marketing campaign

AutoGTM combines the [campaign policy](./marketingPolicy.md) and
[device rules](./marketingDevice.md) with a durable work queue. Products
supply briefs and evidence. No product repository or service is needed.

## Story: Plan a launch from product evidence

> As a founder, I want my product, markets, customers, exclusions and evidence
> to shape the research, distribution and measurement work.

### Every launch needs a product, market, audience, objective and channel

An accepted plan names the product, its audience, at least one market and
one objective. A selected channel adds specialist prerequisites before work
can be reviewed.

```quint
pure def launchReady(product: str, audience: str, markets: int, goals: int, channels: int): bool =
  product != "" and audience != "" and markets > 0 and goals > 0 and channels > 0

pure def lawNoChannelNoLaunch(product: str, audience: str, markets: int, goals: int): bool =
  not(launchReady(product, audience, markets, goals, 0))
```

### Test several audience hypotheses for the same product

A brief can define independent audiences. Give each audience its own ID,
campaign, hypothesis, eligible channels and success measure. Assign channel
work to the intended audience. Keep the product, budgets, suppression and
account controls shared. Never credit one campaign with another’s results.
An existing single-audience brief continues to work.

```quint
pure def audienceMatch(expected: str, campaign: str, channelAllowed: bool): bool =
  expected != "" and expected == campaign and channelAllowed

pure def lawNoCrossAudienceCredit(expected: str, campaign: str, channelAllowed: bool): bool =
  expected == campaign or not(audienceMatch(expected, campaign, channelAllowed))

pure def lawNoUnplannedAudienceChannel(expected: str, campaign: str): bool =
  not(audienceMatch(expected, campaign, false))
```

### Review changes to the brief and its sources

Review the specific new brief in its original workspace. Keep its product,
identity and motion stable. Allow new evidence references, markets and
channels, without dropping existing accounts or bypassing active claims.
Preserve prior versions and recheck proposals before using revised evidence.
Labels on private records are opaque IDs. Keep personal data outside them.

```quint
pure def reviseBrief(exact: bool, authorized: bool, sameIdentity: bool, busy: bool, changed: bool): bool =
  exact and authorized and sameIdentity and not(busy) and changed

pure def lawNoRelabel(busy: bool, exact: bool, authorized: bool, changed: bool): bool =
  not(reviseBrief(exact, authorized, false, busy, changed))
```

## Story: Research markets and search visibility

> As a researcher, I need page observations and source links that distinguish
> observed facts from hypotheses about buyers, search ranking and AI answers.

### Evidence requires a source and at least one observed fact

An inaccessible page is an error. Neither its absence nor a recommendation
counts as evidence of a claim.

```quint
pure def hasEvidence(source: str, facts: int, failed: bool): bool =
  source != "" and facts > 0 and not(failed)

pure def lawFailedPageHasNoEvidence(source: str, facts: int): bool =
  not(hasEvidence(source, facts, true))
```

### A real public read is an explicit action

Allow offline documents and local examples without a network request.
For live claims only a public page read can be observed evidence. Keep
supplied documents separate from successful or failed page observations.
A person can attest a verified claim independently. A failed current page
read still blocks a claim about that source.
A list of URLs requires explicit public-read intent in every workspace.
Keep dated page evidence and its origin. An unchanged refresh supports
the same claim. A failure or missing fact on the latest observation blocks
the claim until the source is verified again.

```quint
pure def mayInspect(publicRead: bool, requested: bool, paused: bool): bool =
  not(paused) and (not(publicRead) or requested)

pure def lawNoImplicitRead(paused: bool): bool =
  not(mayInspect(true, false, paused))
```

### Compare observed answers and search results under the same conditions

Record immutable query text, topic, engine, language, location and target
page. Keep dated evidence, mentions, exact citations, and failed observations
separate. Unavailable results do not enter success rates or create ranking
trends. An operator can take one question at a time to a fresh session.

```quint
pure def visibilityComparable(sameQuery: bool, previousAvailable: bool, currentAvailable: bool, previousAt: int, currentAt: int): bool =
  sameQuery and previousAvailable and currentAvailable and previousAt < currentAt

pure def lawNoTrendAcrossMissingEvidence(sameQuery: bool, previousAvailable: bool, previousAt: int, currentAt: int): bool =
  not(visibilityComparable(sameQuery, previousAvailable, false, previousAt, currentAt))
```

### Shortlist companies from current first-party observations

Use an explicit segment, a brief goal, selected brief markets, bounded job
titles and named company domains. Require a current observation of the
company name, one selected market and every required phrase. If no phrase
was requested, use the segment. A supplied document can support a rehearsal.
A live shortlist requires public page evidence. Ignore prior captures when
a refresh removes a fact. Hold contradictory or stale evidence for review.
The brief's exclusions always apply. Never merge company domains or infer
identities, contact permission or market size. A shortlist proposes one
scoped search per company and creates no contact or external request.

```quint
pure def marketEvidence(simulated: bool, page: bool, document: bool, usable: bool, freshEnough: bool): bool =
  usable and freshEnough and (page or (simulated and document))

pure def marketFit(named: bool, markets: int, required: int, matched: int, excluded: bool, conflict: bool, stale: bool): str =
  if (excluded) "excluded"
  else if (conflict) "conflict"
  else if (stale) "refresh"
  else if (named and markets > 0 and required > 0 and matched == required) "shortlist"
  else "gap"

pure def lawLiveMapNeedsPage(usable: bool, freshEnough: bool): bool =
  not(marketEvidence(false, false, true, usable, freshEnough))

pure def lawMarketHoldsBlockSearch(named: bool, markets: int, required: int, matched: int, excluded: bool, conflict: bool, stale: bool): bool =
  (marketFit(named, markets, required, matched, excluded, conflict, stale) == "shortlist") implies
    (named and markets > 0 and required > 0 and matched == required and not(excluded or conflict or stale))
```

### Follow published bylines by topic

Use a saved public RSS or Atom document and its exact publisher URL, or
request one direct public feed with the product ID, reviewed feed URL,
publisher URL and explicit public-read intent even in simulation. Check
the public host and active brief before the request and again before
saving. Read at most 1,000,000 bytes of UTF-8 XML over anonymous HTTPS.
Never follow redirects, article links or XML references. Require one host,
no URL parameters and a matching feed self-link when supplied. Preserve
the actual feed URL and retrieval time separately from imported documents
and their supplied dates. Apply the same offline parser to both sources.
Accept only that publisher's own dated stories. Keep article links, titles,
dates, topics, bylines and the revision history. Group matches by outlet
and origin for a person to review. Never infer an address, profile or
permission from a byline. Skip unsigned work and duplicate entries.

```quint
pure def pressSource(publisherHost: str, articleHost: str, dated: int, observed: int): bool =
  publisherHost != "" and publisherHost == articleHost and dated >= 0 and dated <= observed

pure def lawNoForeignPressSource(publisherHost: str, articleHost: str, dated: int, observed: int): bool =
  (publisherHost != articleHost) implies not(pressSource(publisherHost, articleHost, dated, observed))

pure def pressBeat(bylines: int, matches: int): bool =
  bylines > 0 and matches > 0

pure def lawNoInferredByline(matches: int): bool = not(pressBeat(0, matches))

pure def lawNoUnmatchedBeat(bylines: int): bool = not(pressBeat(bylines, 0))
```

### Audit the product page and compare supplied revisions

Inspect a single page on the active brief's origin. Read a public page only
on explicit request. Compare two supplied HTML revisions at that same URL
with the same questions, renderer and checks. Keep document evidence separate
from HTTP observations. Report Googlebot exclusions and preview limits before
editorial suggestions. An adjacent answer and a reference are structural
evidence only. Separate observed findings, editorial checks and unknowns.
Never infer crawl access, indexing, rich results, factual support, ranking
or an AI citation from the source. Do not follow links or write to the page.

```quint
pure def discoveryPreview(excluded: bool, withheld: bool, limited: bool): str =
  if (excluded) "noindex"
  else if (withheld) "nosnippet"
  else if (limited) "limited"
  else "unverified"

pure def discoveryAnswer(adjacent: bool, restricted: bool, linked: bool): str =
  if (not(adjacent)) "missing"
  else if (restricted) "restricted"
  else if (linked) "reference-present"
  else "review-evidence"

pure def discoveryChange(prior: bool, observed: bool): str =
  if (prior and observed) "persistent"
  else if (prior) "resolved"
  else if (observed) "introduced"
  else "absent"

pure def lawDiscoveryExclusion(withheld: bool, limited: bool): bool =
  discoveryPreview(true, withheld, limited) == "noindex"

pure def lawDiscoveryReference(adjacent: bool, restricted: bool, linked: bool): bool =
  (discoveryAnswer(adjacent, restricted, linked) == "reference-present") implies
    (adjacent and not(restricted) and linked)
```

### Scout organizations from one selected public directory

A local batch may reuse its offline Chromium process. Each static document gets a fresh isolated context with scripts, service workers, downloads and network routes blocked. Close the context even on failure. Keep the main page summary primary and include visible neighboring body paragraphs in bounded facts, so later restrictions remain visible to qualification.

An operator selects one public HTTPS company index and a segment, exact
brief goal, markets and job titles. Inspect either supplied static HTML or
one explicit anonymous public read. Recheck the active brief before the
read and when returning. No redirects, logins, follow-up requests, script
execution, profile collection, contact creation or durable writes. Refuse
gates, restricted snippets and oversized inputs. Read only bounded visible
organization cards and explicit organization data from JSON-LD. Keep the
original source, capture digest, origin, location, label, direct link and
descriptive excerpt together as untrusted data. Normalize visible whitespace.

Keep separate hosts separate, grouping only an optional www prefix. Keep
the winning link's exact host for later research. Exclude the product and
directory hosts and their subdomains, indirect or sensitive links, ads,
conflicting names, negative evidence, suppressed website links and both
brief and operator exclusions before ranking. An exclusion on a duplicate
holds the whole group. Never borrow text across listings. Require at least
one selected descriptive term, defaulting to the segment. Score ten per
distinct matching term and one per distinct selected market on that same
description. Allow a higher term minimum and a required market match.
Names, URLs, titles, goals and existing observations give no points.
Keep the highest scoring listing per host, break ties by host and retain
at most the requested number of companies, up to sixty.

Separate directory leads from dated first-party observations. Only current
usable reads on the exact host count, with documents allowed in simulation.
Never use an old capture to replace a failed refresh. A preview has no
requests. Only exact, distinct retained target pages selected by the
operator can enter proposed research batches of ten and market maps of
twenty. If a selected URL is absent from the current retained list, refuse
the full selection. No result establishes fit, identity, contact details or
permission. A person reviews every request.

```quint
pure def scoutSource(document: bool, requested: bool, paused: bool, stable: bool, restricted: bool): bool =
  (document != requested) and mayInspect(not(document), requested, paused) and stable and not(restricted)

pure def lawScoutSingleSource(document: bool, requested: bool, paused: bool, stable: bool, restricted: bool): bool =
  scoutSource(document, requested, paused, stable, restricted) implies
    (document != requested and not(paused) and stable and not(restricted))

pure def scoutHold(excluded: bool, suppressed: bool, sensitive: bool, conflict: bool): bool =
  excluded or suppressed or sensitive or conflict

pure def lawScoutNoSuppressedSite(excluded: bool, sensitive: bool, conflict: bool): bool =
  scoutHold(excluded, true, sensitive, conflict)

pure def scoutScore(terms: int, markets: int, minimum: int, needsMarket: bool, blocked: bool): int =
  if (blocked or minimum < 1 or terms < minimum or terms > 8 or markets < 0 or markets > 8 or (needsMarket and markets == 0)) 0
  else 10 * terms + markets

pure def lawScoutNeedsDescription(markets: int, minimum: int, needsMarket: bool, blocked: bool): bool =
  scoutScore(0, markets, minimum, needsMarket, blocked) == 0

pure def lawScoutHoldsDominate(terms: int, markets: int, minimum: int, needsMarket: bool): bool =
  scoutScore(terms, markets, minimum, needsMarket, true) == 0

pure def lawScoutScoreBound(terms: int, markets: int, minimum: int, needsMarket: bool, blocked: bool): bool =
  scoutScore(terms, markets, minimum, needsMarket, blocked) >= 0 and
    scoutScore(terms, markets, minimum, needsMarket, blocked) <= 88

pure def scoutBatch(selected: int, retained: int, exact: bool, research: bool): bool =
  exact and selected > 0 and selected <= retained and retained <= 60 and
    selected <= (if (research) 10 else 20)

pure def lawScoutRequiresSelection(retained: int, exact: bool, research: bool): bool =
  not(scoutBatch(0, retained, exact, research))

pure def lawScoutBatchBound(selected: int, retained: int, exact: bool, research: bool): bool =
  scoutBatch(selected, retained, exact, research) implies
    (exact and selected > 0 and selected <= retained and retained <= 60 and
      (if (research) selected <= 10 else selected <= 20))
```

## Story: Rehearse channel actions in the browser

> As an operator, I want to run the actual browser workflow against local
> services, including rejection, takeover and loss of acknowledgement.

The local contract check distinguishes documented field checks, synthetic
refusals and replay of public GET shapes. Require each selected field.
The X and Pinterest services echo fictional fixtures only in the running
process. Private snapshots omit newly submitted copy and links. Mailbox
totals count distinct threads and messages, including drafts. YouTube
continuations bind to the video, ordering and page size.

### Only a local simulation may submit to the rehearsal service

Browser rehearsals use loopback origins and a separate ledger. A live
handoff leaves submission to the operator in the provider interface.
Craigslist is restricted to research even during rehearsal.

```quint
import marketingPolicy as P from "./marketingPolicy"
import marketingDevice as D from "./marketingDevice"

pure def rehearse(simulated: bool, local: bool, craigslist: bool, outbound: bool): bool =
  simulated and local and P::craigslistOutboundAllowed(craigslist, outbound)

pure def lawNoLiveRehearsal(local: bool, craigslist: bool, outbound: bool): bool =
  not(rehearse(false, local, craigslist, outbound))
```

## Story: Attribute responses and honor opt-outs

> As a recipient, I want a refusal to stop contact even if a second agent
> knows me by another handle.

### Suppression follows the recipient across products and channels

Match the thread and the sender before attributing a reply. Exclude
autoresponders and delivery notifications from human reply counts.
A refusal, report, known minor, hard bounce or explicit opt-out blocks
future contact on every linked address in the workspace.

```quint
pure def suppress(kind: str): bool =
  kind == "stop" or kind == "decline" or kind == "report" or kind == "minor" or kind == "bounce"

pure def humanReply(kind: str): bool =
  kind == "positive" or kind == "neutral" or kind == "objection" or kind == "decline" or kind == "stop" or kind == "report"

pure def lawStopAlwaysSuppresses(kind: str): bool = (kind == "stop") implies suppress(kind)
```

### Retain opt-outs when a contact is forgotten

Mail attribution requires the exact reviewed address pair and a unique
validated reply path to the sent message. During a safety poll of that
bound thread, inspect a reply with only a canonical sender match, a copy
or multiple recipients, a different Reply-To or a list footer separately.
Require a single original author matching the recipient, the verified
mailbox among distinct To addresses, consistent Sender and delivery
headers, and matching full-message metadata. Never use a copy or
Reply-To address as identity evidence. Leave failed authentication,
foreign or ambiguous authors, wrong destinations, blind copies, resent
or bulk mail and draft or sent messages unread.

Keep only the message and action digests and the reason for review.
In this separate path, explicit stops, abuse reports and minor disclosures
block linked routes. No such message counts as a response, verifies a
delivery failure or becomes a parent for subsequent replies.

Process later replies in the same verified conversation. An orphaned
safety signal must be reviewable without counting as a matched human
response. Preserve inbound safety and receipt recovery during a pause.
On erasure remove linked contact fields, allowlist addresses, personal
comments, qualification details and mail bindings. Keep suppression hashes
and quota history. Do not repopulate erased comments from a fresh poll.

```quint
pure def mayRecover(owner: bool, healthy: bool, readOnly: bool): bool =
  owner and healthy and readOnly

pure def lawNoWriteThroughRecovery(owner: bool, healthy: bool): bool =
  not(mayRecover(owner, healthy, false))
```

## Story: Coordinate parallel agents

> As an operator, I want each agent to receive only ready work and report its
> sources before a dependent agent uses the result.

### Only the current worker may return a report for a ready task

Leases expire so a crashed worker can be replaced. A stale worker cannot
overwrite a newer report. A blocked report preserves gaps for another attempt.
Quota and lockdown checks happen before assignment.

```quint
pure def assignable(pending: bool, dependenciesReady: bool, leaseUntil: int, now: int, turns: int, cap: int, paused: bool): bool =
  pending and dependenciesReady and now >= leaseUntil
    and P::canDispatchAgentTurn(false, false, true, turns, cap, false, paused)

pure def ownsWork(holder: str, worker: str, leaseUntil: int, now: int): bool =
  holder != "" and holder == worker and now < leaseUntil

pure def lawExclusiveLease(holder: str, worker: str, leaseUntil: int, now: int): bool =
  ownsWork(holder, worker, leaseUntil, now) implies (worker == holder and now < leaseUntil)

pure def lawNoPrematureAssignment(leaseUntil: int, now: int, turns: int, cap: int): bool =
  not(assignable(true, false, leaseUntil, now, turns, cap, false))
```

### A connected assistant gets one narrow view

Expose only tasks and summaries for the selected product. For audience
experiments give the research assistant a session-specific key for each
eligible task. A key identifies one task in one plan revision, without
disclosing its audience, campaign, private task key or worker token.
Video briefs select only their campaign's creative task and authorized
channels. The agenda follows the selected target's own stages and checks
whether subject permission or an analytics grant has expired. Inbound remote
requests need the configured operator, client, audience, scope and an
unexpired signature. A lease belongs to its session. Only facts explicitly
shared for assistant use leave the local store. A tool cannot approve or
release work, publish, change a contact or request a paid enrichment.

```quint
pure def assistantAllowed(authenticated: bool, client: bool, audience: bool, scoped: bool, currentToken: bool): bool =
  authenticated and client and audience and scoped and currentToken

pure def lawNoForeignAssistant(authenticated: bool, client: bool, scoped: bool, currentToken: bool): bool =
  not(assistantAllowed(authenticated, client, false, scoped, currentToken))
```

### An offered audience grants draft preparation only

An operator may share an exact current campaign preview with the assistant.
Share only an opaque offer ID, channel and counts. Recheck the preview,
contact standing and source evidence when creating drafts. The offer lasts
at most one hour and ends at midnight UTC or withdrawal. A repeated
request returns progress and cannot create duplicate drafts.

```quint
pure def assistantMayPrepare(available: bool, reviewed: bool, now: int, expires: int, count: int): bool =
  available and reviewed and now < expires and count > 0 and count <= 25

pure def lawWithdrawnOfferCannotDraft(reviewed: bool, now: int, expires: int, count: int): bool =
  not(assistantMayPrepare(false, reviewed, now, expires, count))
```

### Put safety and receipts first in a read-only operator queue

Show only the selected product's current work. During a freeze show only
safety and receipt checks. Compare contact dates in the contact's time zone
and scheduled work against the workspace clock. Surface restrictions instead
of follow-ups, then unresolved receipts before dated work. Only suggest
local inspection and manual preparation. Never copy identities, generated
content, credentials or approval values, claim a task or trigger delivery.
The private dashboard summarizes pending work, safety holds, unresolved
receipts and experiments without embedding the operator's input packets.

```quint
pure def agendaVisible(operating: bool, category: str): bool =
  operating or category == "safety" or category == "receipts"

pure def agendaTiming(target: int, now: int): str =
  if (target < now) "overdue" else if (target == now) "due" else "later"

pure def agendaPriority(category: str, blocked: bool, timing: str): int =
  if (category == "safety") 0
  else if (category == "receipts") 1
  else if (timing == "overdue") 2
  else if (timing == "due") 3
  else if (timing == "later") 8
  else if (blocked) 4
  else if (category == "agents") 5
  else if (category == "setup") 7 else 6

pure def agendaContact(restricted: bool, authorized: bool, busy: bool, dated: bool): str =
  if (restricted) "restricted"
  else if (busy) "held"
  else if (not(authorized)) "permission"
  else if (dated) "follow-up" else "none"

pure def lawOnlyFrozenRecovery(category: str): bool =
  agendaVisible(false, category) implies (category == "safety" or category == "receipts")

pure def lawNoRestrictedFollowUp(authorized: bool, busy: bool, dated: bool): bool =
  agendaContact(true, authorized, busy, dated) == "restricted"
```

### Execute one bounded campaign cycle

Preview a named product, active brief revision and ordered steps. The
operator reviews the exact plan, included accounts, action fingerprints,
public reads and agent sharing. Run intake first and stop on a failed or
ambiguous observation. Only release explicitly selected, due, approved
unpaid posts through the regular publisher. Member sharing, permission
grants, spend, outreach approval and arbitrary commands stay outside the
cycle. No stage can start after a pause, revision or lost lease. Persist
a compact checkpoint before each stage. An interrupted attempt requires
review. Never retry the same cycle or repeat an uncertain write. A fresh
cycle may request read-only reconciliation.

```quint
pure def cycleAdmission(active: bool, currentRevision: bool, exact: bool, unique: bool, free: bool, count: int): bool =
  active and currentRevision and exact and unique and free and count >= 1 and count <= 8

pure def cycleCanContinue(active: bool, currentRevision: bool, held: bool, clean: bool): bool =
  active and currentRevision and held and clean

pure def lawNoAutomaticReplay(active: bool, currentRevision: bool, exact: bool, free: bool, count: int): bool =
  not(cycleAdmission(active, currentRevision, exact, false, free, count))

pure def lawFaultHoldsCycle(active: bool, currentRevision: bool, held: bool): bool =
  not(cycleCanContinue(active, currentRevision, held, false))

pure def lawStoppedCycleCannotProceed(currentRevision: bool, held: bool, clean: bool): bool =
  not(cycleCanContinue(false, currentRevision, held, clean))
```

## Story: Qualify companies and manage introductions

> As a founder, I want to group buyers, partners, media and investors by
> company, segment and fit, and know which opportunities actually converted.

### Unknown fit earns no credit and evidence comes before outreach

Score audience fit, market match, fits for stage and deal size, and a
documented warm path separately. Two source links add at most ten points.
An identity may have several profiles. One exact recipient, a supporting
source and a documented basis are required for direct contact. Craigslist
discovery cannot supply a lead for another channel.

```quint
pure def fitPoints(audience: bool, market: bool, stage: bool, checkSize: bool, introduction: bool, sources: int): int =
  (if (audience) 25 else 0) + (if (market) 15 else 0) + (if (stage) 15 else 0)
    + (if (checkSize) 15 else 0) + (if (introduction) 20 else 0)
    + (if (sources >= 2) 10 else if (sources == 1) 5 else 0)

pure def lawScoreRange(audience: bool, market: bool, stage: bool, checkSize: bool, introduction: bool, sources: int): bool =
  fitPoints(audience, market, stage, checkSize, introduction, sources) >= 0
    and fitPoints(audience, market, stage, checkSize, introduction, sources) <= 100

pure def eligibleLead(sources: int, hasBasis: bool, hasProfile: bool, fromCraigslist: bool, blocked: bool): bool =
  sources > 0 and hasBasis and hasProfile and not(fromCraigslist) and not(blocked)

pure def lawNoCraigslistLead(sources: int, hasBasis: bool, hasProfile: bool): bool =
  not(eligibleLead(sources, hasBasis, hasProfile, true, false))
```

### Keep professional research separate from permission

Review an exact batch before import. Any conflicting route or invalid row
keeps the whole batch out. An enrichment lookup records a source. A named
operator must separately document a basis before a research contact can
be used for outreach. Do not re-enable a blocked or restricted contact.
Preserve prior routes when adding one that a person verified.

```quint
pure def contactReview(exact: bool, reviewed: bool, restricted: bool, evidence: bool, pending: bool): bool =
  exact and reviewed and not(restricted) and evidence and not(pending)

pure def lawRestrictedStaysRestricted(exact: bool, reviewed: bool, evidence: bool, pending: bool): bool =
  not(contactReview(exact, reviewed, true, evidence, pending))
```

### Separate interest from commitments and realized revenue

Introductions and meetings advance into diligence or a proposal. Soft
interest does not count toward committed capital. An opportunity may be
lost before closing. Closing requires an evidenced amount in cents.

```quint
pure def advances(priorStage: str, following: str, investor: bool, cents: int): bool =
  if (following == "lost") priorStage != "won" and priorStage != "lost" and priorStage != "committed"
  else if (priorStage == "research") following == "intro" or following == "contacted" or following == "meeting"
  else if (priorStage == "intro") following == "contacted" or following == "meeting"
  else if (priorStage == "contacted") following == "meeting"
  else if (priorStage == "meeting") (if (investor) following == "diligence" else following == "proposal")
  else if (priorStage == "diligence") investor and (following == "soft" or (following == "committed" and cents > 0))
  else if (priorStage == "soft") investor and following == "committed" and cents > 0
  else priorStage == "proposal" and not(investor) and following == "won" and cents > 0

pure def lawCommitmentsRequireValue(priorStage: str, investor: bool, cents: int): bool =
  advances(priorStage, "committed", investor, cents) implies (investor and cents > 0)
```

### Import a reviewed list of professional contacts

Review only an explicitly named, bounded professional CSV for this
product. Require an adult professional review, a supplied evidence URL,
employer, role, time zone, segment and personal professional route. Never
derive a person or a route from a company page or a provider ID. Reject
restricted records and private fields. Ignore unrelated export columns.
Select by exact company, segment and role. Group canonical aliases without
merging different evidence or bypassing conflicts through a filter.
Require a fresh observation within the last 30 UTC dates. Recheck the
roster and the exact input at commit. Reject the whole batch on error.
Record only research contacts with unknown fit and an audited receipt in
one transaction. An exact retry returns the prior result without adding
contacts or restoring erased data. Permission requires a separate review.

```quint
pure def prospectBatch(eligible: int, rejected: int, fresh: bool, rosterReady: bool): bool =
  eligible > 0 and rejected == 0 and fresh and rosterReady

pure def lawNoPartialProspectImport(eligible: int, rejected: int, fresh: bool, rosterReady: bool): bool =
  (rejected > 0 or not(fresh) or not(rosterReady)) implies
    not(prospectBatch(eligible, rejected, fresh, rosterReady))
```

## Story: Review one exact action before release

> As a product owner, I want approval bound to one account, recipient,
> message, cost and product, even when several workers are active.

### Claim a reviewed action once and reconcile uncertainty

A draft needs explicit approval of its fingerprint. Before reserving a
slot or funds, the engine rechecks policy, including any late suppression,
pause, budget change or session challenge. A crash after reservation leaves
the claim pending. An operator reconciles it using evidence. A confirmed
receipt is permanent. A refused or cancelled action never dispatches.
A challenge during a reserved attempt or apparent success without a receipt
preserves the attempt and its budget as uncertain. Only verified refusal
or operator-confirmed cancellation frees the reservation.

```quint
type Phase = Draft | Approved | Reserved | Uncertain | Confirmed | Cancelled
type Dispatch = { phase: Phase, attempts: int }
pure val initial: Dispatch = { phase: Draft, attempts: 0 }

pure def canApprove(d: Dispatch, exact: bool): bool = d.phase == Draft and exact
pure def approve(d: Dispatch, exact: bool): Dispatch = { ...d, phase: Approved }

pure def canReserve(d: Dispatch, allowed: bool): bool = d.phase == Approved and allowed
pure def reserve(d: Dispatch, allowed: bool): Dispatch = { phase: Reserved, attempts: d.attempts + 1 }

pure def canLoseReceipt(d: Dispatch): bool = d.phase == Reserved
pure def loseReceipt(d: Dispatch): Dispatch = { ...d, phase: Uncertain }

pure def canConfirm(d: Dispatch, evidence: bool): bool =
  evidence and (d.phase == Reserved or d.phase == Uncertain)
pure def confirm(d: Dispatch, evidence: bool): Dispatch = { ...d, phase: Confirmed }

pure def canCancel(d: Dispatch, verified: bool): bool =
  d.phase == Draft or d.phase == Approved or (verified and (d.phase == Reserved or d.phase == Uncertain))
pure def cancel(d: Dispatch, verified: bool): Dispatch = { ...d, phase: Cancelled }

pure def alwaysOneAttempt(d: Dispatch): bool =
  if (d.phase == Draft or d.phase == Approved) d.attempts == 0
  else if (d.phase == Cancelled) d.attempts == 0 or d.attempts == 1
  else d.attempts == 1

pure def stepNoRetry(before: Dispatch, after: Dispatch): bool =
  before.attempts <= after.attempts and after.attempts <= 1

pure def sometimesRecovered(d: Dispatch): bool = d.phase == Confirmed
pure def sometimesAmbiguous(d: Dispatch): bool = d.phase == Uncertain
pure val eval_witness_sometimesRecovered = (("approve", true), ("reserve", true), "loseReceipt", ("confirm", true))
```

### Review a reserved packet in a private browser

A private browser review is available only for a single exact, outstanding supervised reservation. Recheck account and product eligibility, the approved publisher, rights, capacity, audience permission and evidence when the operator views, copies or opens the official service. Refuse automated, paid, device-bound and unsupported routes. A click can copy reviewed text or open a fixed publisher URL without packet data. Neither click nor closing the review records a delivery. The operator verifies the account and destination, completes any submission manually, and reconciles with independent evidence.

```quint
pure def handoffAvailable(d: Dispatch, exact: bool, supervised: bool, healthy: bool): bool =
  d.phase == Reserved and d.attempts == 1 and exact and supervised and healthy
```

### Product boundaries and the contact fence apply at dispatch

Never route a campaign to another product's account. Apply recipient-local
quiet hours to cold introductions. Each new direct contact needs consent
or a reviewed business basis. Promotional outreach to investors requires
a reviewed introduction. A paused product blocks all work.

```quint
pure def sameAccount(product: str, owner: str, active: bool, paused: bool): bool =
  product != "" and product == owner and active and not(paused)

pure def lawNoCrossProductDispatch(product: str, owner: str, active: bool, paused: bool): bool =
  sameAccount(product, owner, active, paused) implies product == owner

pure def touchAllowed(stopped: bool, banned: bool, minor: bool, paused: bool, cold: bool, localHour: int,
  daysSince: int, touches: int, unanswered: int, today: int, count: int, cap: int, risk: int, link: bool, suspended: bool): bool =
  P::canDispatchPlatformTouch(count, cap, risk, link, cold,
    P::contactSafetyEligible(stopped, banned, minor, paused),
    P::contactCooldownAllowed(cold, localHour < 9 or localHour >= 18, daysSince, touches, unanswered, today), suspended)

pure def lawNoStoppedTouch(cold: bool, localHour: int, daysSince: int, touches: int, unanswered: int, today: int, count: int, cap: int, risk: int): bool =
  not(touchAllowed(true, false, false, false, cold, localHour, daysSince, touches, unanswered, today, count, cap, risk, false, false))
```

### Permission covers one route and a stated purpose

Permission to use one channel does not imply permission on another.
Default to the reviewed email when one exists. For another route use its
own explicit scope or a single, unambiguous route. SMS and WhatsApp
require consent even after an introduction. Honor campaign restrictions
and expiry at approval and at the instant of release. Apply the same
checks to individual outreach and agent-prepared audiences.
In live mode require an explicit permission review for this person, even
if a previously imported row already names a basis. Recheck current brief
exclusions, including email domains and their subdomains. Apply cooldowns
across linked routes and products without revealing another product's
recipient or message to the caller.

```quint
pure def eligiblePermission(simulated: bool, reviewed: bool, excluded: bool): bool =
  not(excluded) and (simulated or reviewed)

pure def lawCheckLivePermission(excluded: bool): bool =
  not(eligiblePermission(false, false, excluded))

pure def permittedRoute(sameRoute: bool, samePurpose: bool, active: bool, mobile: bool, consent: bool): bool =
  sameRoute and samePurpose and active and (not(mobile) or consent)

pure def lawNoMobileThroughIntroduction(sameRoute: bool, samePurpose: bool, active: bool): bool =
  not(permittedRoute(sameRoute, samePurpose, active, true, false))
```

### A mail draft cannot serve as proof of dispatch

An approved email can be saved to an unsent file or to the verified
sender's Gmail drafts. The recipient, message ID, subject and bytes must
agree with the reviewed packet. A person sends it. Keep it reserved until
explicitly reconciled with distinct sent evidence, or mark the draft as
discarded. A reply must refer to that conversation and exact sender.
A permanent delivery failure requires a matched failed recipient.

```quint
pure def distinctSentProof(confirmed: bool, evidence: str, draftId: str, draftMessage: str, localMessage: str): bool =
  not(confirmed) or (evidence != "" and evidence != draftId and evidence != draftMessage and evidence != localMessage)

pure def lawDraftIsNeverProof(draftId: str, draftMessage: str, localMessage: str): bool =
  not(distinctSentProof(true, draftId, draftId, draftMessage, localMessage))
```

### Release one expected email with verified consent

A separate operator command can submit one new unscheduled plain-text
email from the enrolled primary address to its exact allowlisted
recipient. Require the approved reviewer, packet fingerprint and prior
permission-review digest for active opt-in to this email campaign.
The operator confirms this particular operational message is expected.
Require a clear sender, postal address and reply STOP instructions.
Never release a draft or tracked multipart message through this command.
Tracking needs a separate reviewed mail draft. Recheck active opt-in,
the product exclusions and the exact route at signal collection.
Never release by schedule,
agent or batch. Keep loopback rehearsals separate from live accounts.

Check the signed-in account and recheck all dispatch guards before
claiming one durable attempt. Never retry the submission. Confirm only
after an exact Gmail Sent message and unique thread anchor match the
account, recipient, subject, content digest and actual RFC Message-ID.
Keep lost or ambiguous outcomes charged and uncertain. Recovery is
read-only against Gmail and requires the original RFC Message-ID if
the provider acknowledgement was lost. A Sent copy cannot establish
delivery to the recipient. Retain reply handling and erasure.

Before approval, an operator may check the exact local packet, including
the sender identity, three-line footer and reviewed consent. This check
never contacts Gmail, writes a record, approves mail or reserves an
attempt. Direct release requires a matching verification digest for the
enrolled sender and allowlist. Verification expires at 24 hours. Check
all dispatch guards again at release. Preserve manual draft eligibility.

Only the original approving reviewer can recover a direct send. An
access challenge after acknowledgement holds the account and leaves
the attempt uncertain. Resolve the account hold before recovery.
Never repeat the submission. For the Sent content digest, normalize
LF and CRLF to CRLF and preserve all other UTF-8 content exactly.

```quint
pure def directMail(approved: bool, exact: bool, expected: bool, consent: bool,
  reviewed: bool, listed: bool, currentRevision: bool): bool =
  approved and exact and expected and consent and reviewed and listed and currentRevision

pure def lawDirectMailNeedsConsent(approved: bool, exact: bool, expected: bool,
  reviewed: bool, listed: bool, currentRevision: bool): bool =
  not(directMail(approved, exact, expected, false, reviewed, listed, currentRevision))

pure def sentMail(acknowledged: bool, originalId: bool, sent: bool, unique: bool, samePacket: bool): bool =
  (acknowledged or originalId) and sent and unique and samePacket

pure def lawSentMailNeedsEvidence(acknowledged: bool, originalId: bool, sent: bool, unique: bool, samePacket: bool): bool =
  sentMail(acknowledged, originalId, sent, unique, samePacket) implies
    ((acknowledged or originalId) and sent and unique and samePacket)
```

## Story: Lease a healthy account and resolve takeover

> As a channel operator, I want a security challenge to pause all further
> work until a person resolves it.

### F60 requires current telemetry, one holder and explicit resolution

Lease checks use the device warm-up schedule and expire after at most
five minutes. A browser session uses account health and the same exclusive
reservation. A challenge requires human resolution with a recorded reason.

```quint
pure def sessionReady(online: bool, busy: bool, takeover: bool, battery: int, temperature: int,
  today: int, day: int, paused: bool, stopped: bool, duration: int, voip: bool): bool =
  D::canAcquireDeviceLeaseSafe(online, busy, takeover, battery, temperature, today, day, paused, stopped, duration, voip)

pure def lawChallengeStopsSession(online: bool, busy: bool, battery: int, temperature: int, today: int, day: int, duration: int): bool =
  not(sessionReady(online, busy, true, battery, temperature, today, day, false, false, duration, false))
```

### Hold challenged accounts until resolved

An authentication challenge suspends the account and invalidates device access independently of the action's delivery state. A retained pending receipt cannot defeat a challenge. Resolution and publication verification are separate operator actions. An explicit creator rehearsal may complete a held YouTube or TikTok upload with a fresh reading from its unexpired device lease. Recheck the original pending action and current account without charging another reservation.

```quint
pure def holdAccount(challenge: bool, alreadyHeld: bool): bool =
  challenge or alreadyHeld

pure def lawNoResolutionWithoutChallenge(challenge: bool): bool =
  not(challenge) implies not(holdAccount(challenge, false))
```

## Story: Measure acquisition and guard paid distribution

> As a growth lead, I want spend and outcomes attributed to their source,
> with uncapped, ambiguous and unsafe buys refused.

### F59 counts outstanding reservations toward positive spend caps

An ad buy is a paid action on an armed product with no emergency pause.
Each audience report uses its own campaign and channel set. Count open
reservations in its exposure and display measured spend as unknown until
all its confirmed paid placements report spend.
Reserve its full cost against UTC daily and monthly caps, including
unresolved prior claims, before browser execution. For creative work,
publication needs verified rights, safety review and final approval.

```quint
pure def adAllowed(amount: int, perTask: int, today: int, daily: int, month: int, monthly: int,
  armed: bool, paused: bool, pressure: bool, rights: bool, reviewed: bool): bool =
  not(pressure) and rights and reviewed
    and P::canAuthorizeTaskSpend(3, amount, perTask, today, daily, month, monthly, armed, paused, false, false, false)

pure def lawAdRequiresBilling(amount: int, perTask: int, today: int, daily: int, month: int, monthly: int): bool =
  not(adAllowed(amount, perTask, today, daily, month, monthly, false, false, false, true, true))

pure def responseBps(responses: int, contacted: int): int =
  if (contacted <= 0 or responses <= 0) 0 else if (responses >= contacted) 10000 else (responses * 10000) / contacted

pure def lawEmptyRate(responses: int): bool = responseBps(responses, 0) == 0
```

### Count recipients once and reconcile actual spend

Compute response rate over distinct recipients of confirmed outreach,
excluding hard bounces and follow-up replies. Count a human refusal as a
reply, separately from positive interest. A manual opt-out affects the
campaign safety check without generating a reply. Count acquisitions once
per recipient, first-party subject or unidentified converting publication,
excluding fully refunded sales.

Use the latest provider spend in the report when present. Charge at least
the authorized amount to the cap, even if the ad underspends. Record new
cumulative observations only for confirmed actions, strictly in time order.
Keep observed zero separate from a missing count.

Apply the same rules to the whole product and independently to each channel.
Count each recipient of verified, confirmed direct outreach once. Exclude
outbound replies and threads with a matched hard bounce. Count each matched
human message, each distinct responder and each distinct positive responder
separately. A human refusal counts as a response. Automated notices and
manual opt-outs earn no response credit.

Keep unmatched messages and messages awaiting review separate. They cannot
establish a response or a bounce. Withhold both response and positive rates
when the cohort has no eligible recipients or any ambiguous replies. Show
which condition applies. Zero is a measured rate only with a nonempty,
uncontested cohort.

Report lifetime measured spend only when at least one paid placement is
confirmed and every such placement has a provider measurement. Use the latest
cumulative amount per placement, including a reported zero. Otherwise show
unknown. Keep reservations and uncertain attempts out of measured spend.

Budget exposure includes outstanding reservations and uncertain attempts
once, plus the greater of authorized and observed cost for each confirmed
placement. Keep lifetime exposure separate from current UTC day and month
cap usage. Mark active attempts as in progress until reconciliation is
available. Preserve legacy ledger totals and raw ratios for compatibility.
Use only measured amounts and reportable rates for dashboard results.

```quint
pure def responseBase(confirmed: bool, hasRecipient: bool, bounced: bool, followUp: bool): bool =
  confirmed and hasRecipient and not(bounced) and not(followUp)

pure def lawBouncesAreExcluded(confirmed: bool, hasRecipient: bool, followUp: bool): bool =
  not(responseBase(confirmed, hasRecipient, true, followUp))

pure def capCharge(authorized: int, observed: int): int =
  if (observed > authorized) observed else authorized

pure def lawCapCoversDelivery(authorized: int, observed: int): bool =
  capCharge(authorized, observed) >= observed and capCharge(authorized, observed) >= authorized
```

### Separate measured engagement from private or automated fetches

Only an active, consented source can add a new open, click or web signal.
Ignore repeated or automated fetches, including recognized mail preloads
and proxies, in the engagement estimate. An image request is not proof
that a human read the message. No tracking signal qualifies a lead, grants
permission, advances an opportunity or records a sale.

```quint
pure def countSignal(consent: bool, active: bool, automated: bool, duplicate: bool): bool =
  consent and active and not(automated) and not(duplicate)

pure def lawNoProxyOpen(consent: bool, active: bool, duplicate: bool): bool =
  not(countSignal(consent, active, true, duplicate))

pure def lawNoUnconsentedSignal(active: bool, automated: bool, duplicate: bool): bool =
  not(countSignal(false, active, automated, duplicate))
```

### Do not use internal work to justify more spending

Only a confirmed message, reply, comment, post, submission or ad can
support a conversion. Ignore any legacy conversions attached to research,
generation, edits, archives or record keeping when computing campaign
health. Approving or reserving a live paid placement requires its verified
distribution plan. A hand-entered draft cannot bypass that review.

```quint
pure def attributable(kind: str, confirmed: bool): bool =
  confirmed and (kind == "message" or kind == "reply" or kind == "comment"
    or kind == "post" or kind == "submit" or kind == "ad")

pure def placementRequired(simulated: bool, paid: bool, reviewed: bool): bool =
  simulated or not(paid) or reviewed

pure def lawNoAcquisitionFromResearch(confirmed: bool): bool =
  not(attributable("research", confirmed))

pure def lawLivePaidReview(paid: bool): bool = paid implies not(placementRequired(false, paid, false))
```

### Authorize a bounded placement against verified claims

Require a named editorial contact or a paid distribution plan with a
verified audience, clear commercial terms and the exact reviewed budget.
Reject sensitive targeting and unsupported claims. A paid placement must
fit its quote and date window, as well as the existing spend limits.
Respect embargoes. A proposal cannot trigger payment.

```quint
pure def distributionPermitted(restricted: bool, verified: bool, amount: int, authorized: int, begins: int, ends: int, now: int): bool =
  not(restricted) and verified and amount > 0 and amount <= authorized and begins < ends and now < ends

pure def lawNoRestrictedPlacements(verified: bool, amount: int, authorized: int, begins: int, ends: int, now: int): bool =
  not(distributionPermitted(true, verified, amount, authorized, begins, ends, now))
```

### Review a preregistered growth experiment

Commit one immutable, reviewed control and variant before the first UTC
day of measurement. Bind the product, channel, assignment method,
eligible population, exclusions, primary conversion, minimum meaningful
lift, guardrail, cost ceiling and sample required in each arm. Compare
distinct eligible units using a single paired cumulative export. Require
an attestation of the exact aggregate evidence. Duplicate imports add no
units. Corrections name the current export and preserve every revision.

Stop on a measured guardrail or cost breach, even before the flight ends.
Hold when the final UTC day has not fully elapsed, the final export or
a required measure is missing, the scope changed or either sample falls
short. Descriptive comparisons cannot establish incrementality. Randomized
estimates need assignment audit evidence. Use the independent binomial
Wilson and Newcombe 95% intervals at the fixed horizon. Compare the lower
and upper limits, rounded outward in basis points, with the registered
minimum lift. Missing cohort measures and undefined rates stay unknown.
No experiment authorizes delivery or spending.

```quint
pure def experimentRegistration(exact: bool, active: bool, now: int, begins: int, ends: int): bool =
  exact and active and now < begins and begins < ends

pure def experimentHarm(events: int, eligible: int, ceilingBps: int): bool =
  eligible > 0 and events * 10000 > eligible * ceilingBps

pure def experimentDecision(breach: bool, closed: bool, complete: bool, control: int, treatment: int,
  minimum: int, randomized: bool, verified: bool): str =
  if (breach) "stop"
  else if (not(closed) or not(complete) or minimum <= 0 or control < minimum or treatment < minimum) "hold"
  else if (not(randomized)) "descriptive"
  else if (verified) "review"
  else "hold"

pure def experimentComparison(lowBps: int, highBps: int, minimumBps: int): str =
  if (lowBps > highBps or minimumBps <= 0) "unknown"
  else if (lowBps >= minimumBps) "meets-minimum"
  else if (highBps < 0) "below-control"
  else if (highBps < minimumBps) "below-minimum"
  else "inconclusive"

pure def lawExperimentStopsForHarm(closed: bool, complete: bool, control: int, treatment: int,
  minimum: int, randomized: bool, verified: bool): bool =
  experimentDecision(true, closed, complete, control, treatment, minimum, randomized, verified) == "stop"

pure def lawExperimentNeedsClosedWindow(complete: bool, control: int, treatment: int,
  minimum: int, randomized: bool, verified: bool): bool =
  experimentDecision(false, false, complete, control, treatment, minimum, randomized, verified) == "hold"

pure def lawNoUnverifiedIncrementality(closed: bool, complete: bool, control: int, treatment: int,
  minimum: int, randomized: bool): bool =
  experimentDecision(false, closed, complete, control, treatment, minimum, randomized, false) != "review"
```

### Review first-party outcomes against confirmed delivery

Import only a reviewed batch from first-party product, billing, sales,
hiring or finance records. Bind each immutable event reference and proof
to one exact confirmed action across the workspace. Hold the whole batch on
conflicts, stale previews or mismatched evidence. Count identical replays
once. Record UTC occurrence times, positive USD cents for financial events
and cumulative refunds within the original sale. Credit each recipient once across periods, excluding fully refunded sales.
For public work, accept only a product-specific opaque digest of a stable
first-party subject ID. Bind it to the product again locally. Never use an
email, profile or device identifier. Where no first-party subject was
observed, count a converting publication once. Show that fallback count
separately and withhold cost per identified customer. Never add a fallback
credit to an already identified acquisition. Report overall spend from
actual observations. Do not allocate lifetime costs to a calendar period
without evidence for that period. Detect reuse of an explicit proof digest
across imports and manual claims. Keep
commitments separate from cash received. Treat attribution as descriptive.

```quint
pure def acquisitionBasis(direct: bool, identified: bool, anyKnown: bool): str =
  if (direct) "contact" else if (identified) "subject" else if (anyKnown) "unresolved" else "publication"

pure def lawNoExtraAnonymousCredit(direct: bool): bool =
  acquisitionBasis(direct, false, true) != "publication"

pure def lawContactsStayDistinct(identified: bool, anyKnown: bool): bool =
  acquisitionBasis(true, identified, anyKnown) == "contact"

pure def outcomeSource(motion: str, origin: str, outcomeName: str): bool =
  if (origin == "product") outcomeName == "visit" or outcomeName == "signup" or outcomeName == "activation"
    or outcomeName == "retained" or outcomeName == "referral" or outcomeName == "citation"
  else if (origin == "crm") outcomeName == "meeting"
  else if (origin == "billing") outcomeName == "sale" or outcomeName == "refund"
  else if (origin == "hiring") (motion == "job" or motion == "recruit")
    and (outcomeName == "application" or outcomeName == "interview" or outcomeName == "offer" or outcomeName == "hire")
  else origin == "finance" and motion == "fundraise" and (outcomeName == "commitment" or outcomeName == "funded")

pure def outcomeEligible(exact: bool, confirmed: bool, erased: bool, verified: int, occurred: int, now: int): bool =
  exact and confirmed and not(erased) and verified > 0 and verified < occurred and occurred <= now

pure def outcomeValue(outcomeName: str, cents: int, usd: bool, linked: bool): bool =
  (linked == (outcomeName == "refund")) and
    (if (outcomeName == "sale" or outcomeName == "refund" or outcomeName == "commitment" or outcomeName == "funded")
      usd and cents > 0 else not(usd) and cents == 0)

pure def outcomeRefund(sameSale: bool, sold: int, refunded: int, amount: int, saleAt: int, occurred: int): bool =
  sameSale and saleAt <= occurred and amount > 0 and refunded >= 0 and refunded + amount <= sold

pure def lawNoBackdatedConversion(verified: int, occurred: int, now: int): bool =
  occurred <= verified implies not(outcomeEligible(true, true, false, verified, occurred, now))

pure def lawNoExcessRefund(sold: int, refunded: int, amount: int, saleAt: int, occurred: int): bool =
  outcomeRefund(true, sold, refunded, amount, saleAt, occurred) implies refunded + amount <= sold
```

### Reconcile cumulative paid placement reports

Use operator-reviewed dashboard rows for a confirmed distribution ad in
one product. Bind one external run, individual ad, approval fingerprint
and confirmation receipt. Require one row per placement, fresh dated USD
totals from the approved launch, explicit additional costs and the correct
click definition. Hold the batch on missing evidence, duplicate claims,
conflicting bindings, inconsistent periods or falling cumulative values.
Commit the exact preview atomically through performance history. An exact
review replay spends nothing. Record actual overspend and recommend a
manual stop without releasing a hold, changing the budget or operating an
external account. Clicks per impression may exceed one and cannot stand
in for visits, replies, conversions or acquired customers.

```quint
pure def adReportWindow(launch: int, finish: int, verified: int, startAt: int, through: int, observed: int, nowAt: int, priorEnd: int, priorObservation: int): bool =
  startAt == launch and through > launch and through <= finish and through >= priorEnd and
    observed >= through and observed >= verified and observed > priorObservation and observed <= nowAt

pure def adReportTotals(media: int, extra: int, views: int, clicks: int, oldMedia: int, oldExtra: int, oldViews: int, oldClicks: int): bool =
  media >= oldMedia and extra >= oldExtra and views >= oldViews and clicks >= oldClicks and
    (views > 0 or clicks == 0)

pure def adReportStop(spent: int, ceiling: int, overBudget: bool, ended: bool, missing: bool): str =
  if (spent > ceiling) "stop-over-cap"
  else if (spent == ceiling) "stop-at-cap"
  else if (overBudget) "stop-over-budget"
  else if (ended) "verify-stop"
  else if (missing) "hold-for-review"
  else "monitor"

pure def adClickBps(clicks: int, views: int): int =
  if (views <= 0) 0 else (clicks * 10000) / views

pure def lawAdOverspendVisible(spent: int, ceiling: int, overBudget: bool, ended: bool, missing: bool): bool =
  (spent > ceiling) implies (adReportStop(spent, ceiling, overBudget, ended, missing) == "stop-over-cap")

pure def lawAdNoRegressingClicks(media: int, views: int, clicks: int, prior: int): bool =
  (clicks < prior) implies not(adReportTotals(media, 0, views, clicks, 0, 0, 0, prior))
```

### Keep paid placement stops and coverage gaps visible

Use the greatest observation timestamp per action, independent of storage
order. Surface a paid spend stop as a safety item and missing evidence as
a receipt item, even during a product pause or workspace freeze. Ask for
a fresh dashboard check after a full day of uncovered delivery. At the end
of the flight require a final cumulative statement. These are read-only
reminders. Neither preview nor a stop notice changes a provider account.
Keep reviewed imports disabled during a freeze and retain the higher
totals when a provider revises a cumulative statement downward.

```quint
pure def adCoverageGap(through: int, finish: int, nowAt: int, manual: bool): str =
  if (manual) "manual"
  else if (through >= finish) "covered"
  else if (nowAt >= finish) "final-missing"
  else if (through <= 0) "missing"
  else if (nowAt - through >= 86400000) "stale"
  else "covered"

pure def lawAdFinalGap(through: int, finish: int, nowAt: int): bool =
  (through < finish and finish <= nowAt) implies (adCoverageGap(through, finish, nowAt, false) == "final-missing")
```

## Story: Enrich a selected professional through Apollo

> As a researcher, I want to search for candidates first, then reserve
> credits for a single reviewed, relevant work profile.

### Search cannot grant permission or consume an enrichment reservation

Search results are research inputs. Before matching an ID, require a fresh
selection, an explicit decision, a non-suppressed subject and credit headroom.
No phone or personal email reveal. A failed or uncertain match consumes its
reservation until reviewed. Recheck suppression before returning a cached
record and before accepting a match. Never turn enrichment into consent.

```quint
pure def matchAllowed(selected: bool, approved: bool, dayUsed: int, dayCap: int, monthUsed: int, monthCap: int,
  armed: bool, paused: bool, blocked: bool, minor: bool): bool =
  selected and approved and P::canAuthorizeApolloCredits(dayUsed, 1, dayCap, monthUsed, monthCap, armed, paused, blocked, minor)

pure def lawNoUnapprovedMatch(dayUsed: int, dayCap: int, monthUsed: int, monthCap: int, armed: bool): bool =
  not(matchAllowed(true, false, dayUsed, dayCap, monthUsed, monthCap, armed, false, false, false))

pure def freshObservation(seen: int, now: int, window: int): bool =
  window > 0 and seen <= now and now - seen < window
```

### Recheck the selected employer and retire stale enrichment

Apply the current brief exclusions, contact suppression and age rules to
searches, reservations, cached profiles and provider responses. A match
must still belong to the reviewed selection and company, agree with any
observed domain and satisfy the requested domain filter. A new employer
invalidates the old profile. Hold uncertain or mismatched charges until
reconciled. Remove search records after one day, profiles after thirty
days and blocked records on review, erasure, advancement or reopening.
Keep the credit fingerprint and accounting evidence without retaining
the provider ID after retirement.

```quint
pure def apolloEmployer(selected: str, observed: str, expectedDomain: str, actualDomain: str, inScope: bool): bool =
  inScope and selected != "" and selected == observed and (expectedDomain == "" or expectedDomain == actualDomain)

pure def lawApolloRejectsEmployerChange(selected: str, observed: str, expectedDomain: str, actualDomain: str): bool =
  (selected != observed or (expectedDomain != "" and expectedDomain != actualDomain))
    implies not(apolloEmployer(selected, observed, expectedDomain, actualDomain, true))
```

## Story: Qualify a job, recruiting mandate or compute deal

> As a job seeker, recruiter or seller, I want a next action tied to
> evidence of an open role, hiring mandate or actual compute requirements.

### A target adapter defines what counts as a win

A product may select a built-in workflow or supply an adapter with its own
evidence requirements and ordered stages. The last stage is the declared
outcome. Only a ready opportunity can advance one step. A lost or completed
opportunity is terminal. A new adapter never grants permission to send.

```quint
pure def targetAdvance(ready: bool, currentIndex: int, followingIndex: int, finalIndex: int, lost: bool): bool =
  currentIndex >= 0 and currentIndex < finalIndex and
    (lost or (ready and followingIndex == currentIndex + 1))

pure def lawNoUnqualifiedWin(currentIndex: int, finalIndex: int): bool =
  not(targetAdvance(false, currentIndex, finalIndex, finalIndex, false))

pure def lawTargetWinIsFinal(ready: bool, finalIndex: int, followingIndex: int, lost: bool): bool =
  not(targetAdvance(ready, finalIndex, followingIndex, finalIndex, lost))
```

### Separate the candidate and employer path from product sales

A work profile cannot stand in for an open role. A recruiter needs an
authorized search and a relevant professional route. A compute offer needs
a documented workload, capacity, geography and terms. People decide hiring.
An opportunity can move forward only when the relevant evidence is ready.
A terminal outcome cannot be overwritten by a subsequent activity.

```quint
pure def motionStage(motion: str, priorStage: str, following: str, ready: bool, cents: int): bool =
  if (motion == "job" or motion == "recruit")
    if (following == "lost") priorStage != "accepted" and priorStage != "lost"
    else ready and (
      (priorStage == "research" and following == (if (motion == "job") "applied" else "introduced"))
      or ((priorStage == "applied" or priorStage == "introduced") and following == "interview")
      or (priorStage == "interview" and following == "offer")
      or (priorStage == "offer" and following == "accepted"))
  else (motion == "product" or motion == "fundraise" or motion == "gpu")
    and (ready or following == "lost") and advances(priorStage, following, motion == "fundraise", cents)

pure def lawNoAutomaticOffer(motion: str, priorStage: str, cents: int): bool =
  not(motionStage(motion, priorStage, "offer", false, cents))
```

### Review the current qualification before contacting a candidate or customer

Bind job, recruiting, compute and fundraising outreach to a ready
opportunity for the specific contact. Accept a source only within its
observation and validity window. Recheck dates, role, evidence and revision
when moving a deal forward or dispatching. Preserve every qualification
and milestone. A terminal opportunity cannot authorize a new introduction.

```quint
pure def currentEvidence(observed: int, today: int, through: int): bool =
  observed <= today and today <= through

pure def lawExpiredEvidenceRejected(observed: int, today: int, through: int): bool =
  (through < today) implies not(currentEvidence(observed, today, through))

pure def qualifiedOutreach(motion: str, direct: bool, linked: bool, ready: bool, matched: bool, terminal: bool): bool =
  if (linked) direct and ready and matched and not(terminal)
  else not(direct) or motion == "product"

pure def lawUnqualifiedHiringContactRejected(ready: bool, matched: bool, terminal: bool): bool =
  not(qualifiedOutreach("recruit", true, false, ready, matched, terminal))

pure def lawNeverSolicitClosedDeal(motion: str, direct: bool, ready: bool, matched: bool): bool =
  not(qualifiedOutreach(motion, direct, true, ready, matched, true))
```

### Shortlist funds from current, reviewed mandates

For a private fundraise, bind the round to the current brief revision and
goal. Select the sectors or geographies from its markets. Review up to 20
distinct funds with one to four exact first-party HTTPS URLs each. Require
the fund name on each page and complete, visible mandate statements for a
matching sector, geography, stage and inclusive initial check range in
whole USD. Compare the intended check with that range and the round target.
Never infer fit from a fund name, historical deal, percentage or unrelated
number. Require the latest capture to be usable and less than 30 days old
by default, with an age limit of at most 90 days. Supplied documents count
only during simulation. Other current pages on the same host can flag
conflicts and exclusions only. Inspect at most 100 pages in total.

Hold exclusions, conflicting evidence, refresh failures and incomplete
reviews. Apply the existing fit score to supported dimensions and distinct
mandate URLs. A score cannot override a hold. An omitted contact
leaves a research candidate only. For a supplied contact recheck investor
identity, introduction, restrictions, permission and outstanding actions.
Hold unresolved qualifications or a history with only closed deals. Keep contact
details private. Offer dated, unconfirmed findings for human qualification.
Never create an opportunity, grant permission, contact a person, recommend
an investment or count a commitment from this review.

```quint
pure def investorCandidate(named: bool, geographies: int, sector: bool, stage: bool, checkFit: bool,
  excluded: bool, conflict: bool, stale: bool, held: bool): bool =
  not(held) and marketFit(named, geographies, 3,
    (if (sector) 1 else 0) + (if (stage) 1 else 0) + (if (checkFit) 1 else 0),
    excluded, conflict, stale) == "shortlist"

pure def lawInvestorCandidateNeedsEvidence(named: bool, geographies: int, sector: bool, stage: bool, checkFit: bool,
  excluded: bool, conflict: bool, stale: bool, held: bool): bool =
  investorCandidate(named, geographies, sector, stage, checkFit, excluded, conflict, stale, held) implies
    (named and geographies > 0 and sector and stage and checkFit and not(excluded or conflict or stale or held))
```

## Story: Produce and track marketing videos

> As a creative lead, I want editable video variants, proof of rights and
> per-publication measurements that let me compare hooks and outcomes.

### Tie every measurement to one confirmed publication and creative

Keep cumulative video snapshots in time order. Count the latest snapshot
per publication once. Completions cannot exceed starts. Never infer
engagement, conversion or watch time from a missing measure. Store the
creative fingerprint with the approval so edits need a new review.

```quint
pure def videoSample(confirmed: bool, lastTime: int, observed: int, views: int, completions: int): bool =
  confirmed and observed > lastTime and views >= 0 and completions >= 0 and completions <= views

pure def lawUnpublishedHasNoMetrics(lastTime: int, observed: int, views: int, completions: int): bool =
  not(videoSample(false, lastTime, observed, views, completions))
```

### Preserve video and rights when adding sound

Combine one to eight licensed voice or music tracks on a local export.
Do not replace an existing track without explicit intent. Every trimmed
track fits the source and the video. Preserve every video packet. Check
the mixed output and review the new digest before using it for publication.

```quint
pure def mixAllowed(licensed: bool, tracks: int, hasAudio: bool, replaceAudio: bool, fits: bool): bool =
  licensed and tracks > 0 and tracks <= 8 and hasAudio == replaceAudio and fits

pure def lawNoUnlicensedMix(tracks: int, hasAudio: bool, replaceAudio: bool, fits: bool): bool =
  not(mixAllowed(false, tracks, hasAudio, replaceAudio, fits))
```

### Compare observed video rates under matching conditions

Group reviewed video copies by digest within a channel. Only confirmed posts
and ads count as publications. A submission receipt alone proves no release.
Keep outstanding holds separate. Distinguish measured spend from ledger spend,
which uses the confirmed authorization when delivery costs are missing. Deduct
attributed refunds from sales. Count each publication's latest sample once.
Leave an incomplete total unknown and show signed changes only between
adjacent known counts.

Compare completions per view or clicks per impression within the same campaign,
channel, account and audience. Paid comparisons also require matching placement
details. Require at least two distinct videos and a known pair with a positive
denominator for every copy. The latest observations must share a UTC date and
the same number of whole hours since confirmation. Pool each video's counts
before comparing the fractions. Show the highest observed rates, including
ties, without attributing the difference to the creative.

```quint
pure def creativeComparable(variants: int, copies: int, paired: int, smallestBase: int, sameWindow: bool): bool =
  variants >= 2 and copies >= variants and paired == copies and smallestBase > 0 and sameWindow

pure def lawNoCreativeRankAcrossGaps(variants: int, copies: int, paired: int, smallestBase: int, sameWindow: bool): bool =
  (paired < copies or smallestBase <= 0) implies not(creativeComparable(variants, copies, paired, smallestBase, sameWindow))
```

### Review sourced script excerpts before creating editable cuts

Use one ready creative deliverable from the current product plan. Recheck
its prerequisites and public evidence each time. Select complete original
lines or sentences. Use the product name for branding and questions or
invitations for creative copy. Each factual statement must also match a
cited fact on the product host. Require citations from the last thirty UTC
days. Stop on private material, a declined task or a pause. Show gaps,
script lines, timed captions and the provenance of each cut to the reviewer.

Preview one to twelve distinct hooks. Bind the preview to the workspace
mode, product, brief revision, task, sources, choices, gaps, UTC day and
exact projects and captions. Only a named reviewer returning that preview
can create files in a fresh local directory. Keep rendering, rights checks,
asset approval, spending and publication separate.

```quint
pure def videoBriefAllowed(operating: bool, currentRevision: bool, sourced: bool, cuts: int, hooks: int,
  writing: bool, reviewed: bool, exact: bool): bool =
  operating and currentRevision and sourced and cuts > 0 and cuts <= 12 and cuts == hooks
    and (not(writing) or (reviewed and exact))

pure def lawOnlyReviewedVideoBriefWrites(operating: bool, currentRevision: bool, sourced: bool, cuts: int,
  hooks: int, reviewed: bool, exact: bool): bool =
  videoBriefAllowed(operating, currentRevision, sourced, cuts, hooks, true, reviewed, exact) implies
    (operating and currentRevision and sourced and cuts > 0 and cuts <= 12 and cuts == hooks and reviewed and exact)
```

### Assemble a silent reel from original product shots

Plan one to eight ordered local H.264 MP4, PNG or JPEG shots. Confirm
rights to each original and check any supplied SHA-256 against the exact
bytes used. A trim must fit its clip. Hold stills without trimming them.
Contain the shot or crop it to cover the frame. Cut or overlap adjacent
shots by at most half a second. Keep part of each shot outside the fades.
The first shot starts without a transition. Count each overlap once.

Use bounded local copies and fixed editing operations. Write a new private
file only after verifying one silent H.264 stream at 30 frames per second
with the planned dimensions, frame count and whole-second duration.
Return the media reference and ordered digests and timings for review.
Adding sound, reviewing the final asset and releasing it are separate steps.

```quint
pure def montageWindow(first: bool, video: bool, trimMs: int, durationMs: int, fadeInMs: int, fadeOutMs: int): bool =
  trimMs >= 0 and (video or trimMs == 0) and durationMs <= 60000
    and (not(first) or fadeInMs == 0) and fadeInMs >= 0 and fadeInMs <= 500
    and fadeOutMs >= 0 and fadeOutMs <= 500 and fadeInMs + fadeOutMs < durationMs

pure def montageAllowed(licensed: bool, shots: int, fits: bool, lengthMs: int, seconds: int): bool =
  licensed and shots > 0 and shots <= 8 and fits and seconds >= 1 and seconds <= 60
    and lengthMs == seconds * 1000

pure def lawEachShotHasSoloTime(first: bool, video: bool, trimMs: int, durationMs: int, fadeInMs: int, fadeOutMs: int): bool =
  montageWindow(first, video, trimMs, durationMs, fadeInMs, fadeOutMs) implies
    (durationMs - fadeInMs - fadeOutMs > 0 and (video or trimMs == 0))

pure def lawOnlyBoundedOriginalReels(licensed: bool, shots: int, fits: bool, lengthMs: int, seconds: int): bool =
  montageAllowed(licensed, shots, fits, lengthMs, seconds) implies
    (licensed and fits and shots > 0 and shots <= 8 and lengthMs >= 1000 and lengthMs <= 60000)
```

### Bind production to reviewed originals and a fresh edit

Preview a local captioned cut from operator copy or one sourced script.
For a sourced script, apply the same current plan, first-party citations
and excerpt checks as a video brief. Show the exact editable project,
captions and composition timing. Hash each original shot, WAV and optional
generated score. Require rights and bounded timing. The silent reel must
cover exactly the edit. Every audio excerpt must fit. A preview writes
neither files nor ledger records.

Bind the preview to the workspace mode, product revision, UTC day, new
asset ID, destination, project, captions, timing and source digests.
Only a named reviewer returning that exact preview may render. Use the
checked shot bytes and trimmed PCM excerpts. Keep relative media references,
a private manifest and a new directory. At registration, recheck activity,
current evidence, frame timing and the final MP4 digest. Bind the manifest
to that asset in the ledger. Leave safety and QA unapproved. Production
never authorizes spending, scheduling or publication.

```quint
pure def productionAllowed(operating: bool, currentRevision: bool, fits: bool,
  writing: bool, reviewed: bool, exact: bool): bool =
  operating and currentRevision and fits and (not(writing) or (reviewed and exact))

pure def lawFreshReviewedProduction(operating: bool, currentRevision: bool, fits: bool,
  reviewed: bool, exact: bool): bool =
  productionAllowed(operating, currentRevision, fits, true, reviewed, exact) implies
    (operating and currentRevision and fits and reviewed and exact)
```

### Show a recent video observation for each measured channel

Near the top of the campaign dashboard, show the most recent dated video
measurement per channel in campaign order. Include only confirmed video
publications with at least one measured counter, observed between confirmation
and the snapshot. For tied observations use the last in ledger order. Keep
unknown counters distinct from measured zero. Label platform definitions,
including media views across posts on X. Never pool or rank views between
channels. Show delivery impressions separately in channel performance and
never substitute them for missing video views. Facebook Page Reel starts
exclude replays. Keep these lifetime starts distinct from video views.

```quint
pure def videoHighlight(confirmed: bool, video: bool, measured: bool, verifiedAt: int, observed: int, asOf: int, previous: int): bool =
  confirmed and video and measured and verifiedAt > 0 and observed >= verifiedAt and observed <= asOf and observed >= previous

pure def lawVideoHighlightNeedsObservation(confirmed: bool, video: bool, measured: bool, verifiedAt: int, observed: int, asOf: int, previous: int): bool =
  videoHighlight(confirmed, video, measured, verifiedAt, observed, asOf, previous) implies
    (confirmed and video and measured and observed >= verifiedAt and observed <= asOf and observed >= previous)
```

## Story: Publish reviewed social content and reconcile delivery

> As a social account owner, I want to publish reviewed assets at the
> scheduled time using an authorized provider and track the returned post.

### A schedule never grants approval

Release requires an approved packet for this account and channel, an
explicitly selected transport, a due date in the past or present, and a
healthy session. A draft, processing status or upload is not a published
post. Record unconfirmed outcomes for reconciliation without a second send.
Verify a managed rehearsal against its original service instance. Use the
provider clock for simulated publication checks and the workspace clock for
scheduling and measurement. Preserve unlisted visibility and never convert a
private upload to public through a rehearsal command.

```quint
pure def publishable(approved: bool, authorized: bool, healthy: bool, due: int, now: int, paused: bool): bool =
  approved and authorized and healthy and due >= 0 and due <= now and not(paused)

pure def lawFuturePostCannotPublish(due: int, now: int): bool =
  (due > now) implies not(publishable(true, true, true, due, now, false))
```

### Respect the member's control of professional posts

An automated release cannot publish a member's LinkedIn post. In a
live workspace only the authenticated author may share the exact public
copy immediately after previewing it and actively confirming the share.
No scheduled or agentic posting on this route. Live proofs retain only a
local digest. No enrichment or activity tracking with member API data.
A Threads container or pending processing state is not a published post.
Verify the exact account, copy, media ID and publication time before
confirming. Keep unknown counts unknown.

```quint
pure def memberRelease(simulated: bool, professional: bool, scheduled: bool, interactive: bool, exact: bool): bool =
  exact and (simulated or not(professional) or (interactive and not(scheduled)))

pure def lawProtectProfessionalMember(scheduled: bool, exact: bool): bool =
  not(memberRelease(false, true, scheduled, false, exact))
```

### Choose one original image Pin

Each Pin needs the owner's individual approval, including scheduled Pins.
Bind one fresh, owner-created image and its rights, verified SHA-256,
account, public board, title, accessible alternative text, description
and the product's exact HTTPS page. Use only a user-authorized app with
Standard access for live publication. Confirm the authenticated account,
board ownership, public visibility and absence of an ad-only restriction.
Recheck the approved image and send a single standard JPEG or PNG Pin.

A write acknowledgement alone cannot confirm publication. Read back
the same Pin with its authenticated owner, board, image type, submission
time, title, description, alternative text and link. Never retry a lost
or conflicting result. Keep only a local commitment for a live receipt.
A later check requires the owner to supply the matching Pin ID and reads
the current data again. Count only observed lifetime comments. Leave
views, likes and shares unknown.

```quint
pure def pinEligible(original: bool, image: bool, board: bool, destination: bool,
  titleLength: int, altLength: int, descriptionLength: int): bool =
  original and image and board and destination and
  titleLength > 0 and titleLength <= 100 and altLength > 0 and altLength <= 500 and
  descriptionLength > 0 and descriptionLength <= 800

pure def lawPinRequiresOriginal(image: bool, board: bool, destination: bool,
  titleLength: int, altLength: int, descriptionLength: int): bool =
  not(pinEligible(false, image, board, destination, titleLength, altLength, descriptionLength))
```

### Prepare a release around one reviewed video

A release can contain one cut of a video plus distinct accompanying copy
for selected social channels. Each platform has one post and a reviewed
account. Verify the current file digest, intended audience, timing, source,
disclosures and rights for each destination. Prepare the drafts together
only when the preview still matches, with no payment, approval or publication.
A report may refresh selected receipts. Verify each fingerprint, leave
unavailable values unknown and never publish from the measurement path.

```quint
pure def releaseReady(posts: int, channels: int, captions: int, videos: int, reviewed: bool, exact: bool): bool =
  posts > 0 and posts <= 9 and posts == channels and posts == captions and videos > 0 and videos <= posts and reviewed and exact

pure def lawNoUnreviewedRelease(posts: int, channels: int, captions: int, videos: int, exact: bool): bool =
  not(releaseReady(posts, channels, captions, videos, false, exact))

pure def lawNoDuplicateDestination(posts: int, channels: int, captions: int, videos: int): bool =
  (channels != posts) implies not(releaseReady(posts, channels, captions, videos, true, true))
```

### Dispatch only reviewed publications from a schedule

A scheduled run names each post, fingerprint and delivery intent. A due
time is mandatory. A late run may execute only the approved versions in
that list, with current policy and account checks for each. Skip future
work and leave unconfirmed deliveries for reconciliation. An image or Reel URL
must resolve to the reviewed bytes on the configured media origin.
Keep contact, comment and spending decisions outside the publisher.

```quint
pure def selectedPost(post: bool, scheduled: bool, authorized: bool, exact: bool, cost: int): bool =
  post and scheduled and authorized and exact and cost == 0

pure def lawSchedulerCannotSpend(post: bool, scheduled: bool, authorized: bool, exact: bool, cost: int): bool =
  (cost > 0) implies not(selectedPost(post, scheduled, authorized, exact, cost))
```

### Respond once to a verified comment on a confirmed publication

Bind an individually reviewed reply to a single author and exact comment
revision. Refresh the bounded incoming page, apply opt-outs to all linked
routes, check eligibility and reserve the reply at most once. A partial
inbox is a reason for human review. Count these touches toward the same
product and account daily limits as direct outreach.

```quint
pure def communityEligible(confirmed: bool, complete: bool, freshComment: bool, canReply: bool, suppressed: bool, used: bool): bool =
  confirmed and complete and freshComment and canReply and not(suppressed) and not(used)

pure def lawCommunityNeverRetries(confirmed: bool, complete: bool, freshComment: bool, canReply: bool, suppressed: bool): bool =
  not(communityEligible(confirmed, complete, freshComment, canReply, suppressed, true))
```

### Verify a single original video on X

An X video is a single original, reviewed MP4 with rights evidence for a public post. Its file digest, caption, connected owner and destination are part of the approved packet. Live release also needs a user grant and an explicit X video publishing opt-in. Check the public account before upload and again after processing. Only a matching processed upload may be attached once. Keep the media key with its candidate post ID until a fresh read matches the exact author, caption, creation window and sole video attachment. An upload, failed processing or missing acknowledgement is never a confirmed post. Recovery reads status or verifies a known post only. For an upload with no creation attempt, the owner checks the original packet and timeline before separate manual handling. An uncertain creation must be reconciled before any further action. Report public media views for that video across X separately from post impressions, retaining unknown counts as missing.

```quint
pure def xVideoEligible(original: bool, mp4: bool, publicPost: bool, reviewed: bool): bool =
  original and mp4 and publicPost and reviewed
pure def xVideoReady(processed: bool, exactUpload: bool, currentAccount: bool, attempted: bool): bool =
  processed and exactUpload and currentAccount and not(attempted)

pure def lawOnlyOriginalXVideo(mp4: bool, publicPost: bool, reviewed: bool): bool =
  not(xVideoEligible(false, mp4, publicPost, reviewed))

pure def lawNoXCreationReplay(processed: bool, exactUpload: bool, currentAccount: bool): bool =
  not(xVideoReady(processed, exactUpload, currentAccount, true))
```

### Recover a publication with independent evidence

The optional providerStage is upload, publishing or candidate. Publishing records intent immediately before the request because a crash can prevent knowing whether it reached the provider. Pending media or containers never count as posts. Store acknowledged X post and Instagram media identifiers before readback. Verify the reviewed account, caption, time window, audience and video identity against the original approval. An operator recovering an unacknowledged publication supplies the action ID, unchanged fingerprint, provider post ID and reviewer. A known candidate ID or attempted X attachment key cannot be substituted. Reject duplicate X post attribution across plain and structured receipts. An owner who independently re-uploaded a file after an upload-only hold must attest to the approved assetHash if the returned X media key differs. Persist mediaAttestation with the reviewer, assetHash and time and report the source as human-attested. The same explicit check can upgrade an older manually recorded X post ID. Never treat an operator's statement as provider proof of transcoded bytes.

```quint
pure def candidateMatches(uploadOnly: bool, knownMedia: str, suppliedMedia: str): bool =
  not(uploadOnly) and suppliedMedia != "" and (knownMedia == "" or knownMedia == suppliedMedia)

pure def lawUploadIsNotProof(knownMedia: str, suppliedMedia: str): bool =
  not(candidateMatches(true, knownMedia, suppliedMedia))

pure def lawCannotSwitchPublication(knownMedia: str, suppliedMedia: str): bool =
  (knownMedia != "" and knownMedia != suppliedMedia) implies
    not(candidateMatches(false, knownMedia, suppliedMedia))
```

### Publish one original Facebook Page Reel and verify its lifetime plays

The operator selects an original MP4, usage rights, approved public caption
and authorized Facebook Page. Bind that Page, creative digest, caption,
destination and original-footage declaration to the reviewed packet. Require
explicit video QA, approval of this fingerprint, a due schedule if present,
the exact local file, an explicit delivery intent and a single reservation.
Live operation requires a Page token and separate publishing opt-in. Recheck
the Page, opt-in and current social flight before each write. The only writes
are one start, one exact binary upload and one public finish in that order.

Persist a pending receipt before each possible write and each acknowledgement
before moving on. Keep the video ID as soon as it is known. Preserve partial
evidence if a response is lost or the worker stops. An interrupted reservation
can be examined after expiry. Never retry or resume a write. Reconciliation
only reads the selected provider object. Leave a lost finish acknowledgement,
conflicting identity or human stop for operator review.

Confirm only a successful finish with a fresh independent read of the same
published video on the same Page, the exact caption, a valid creation time
and one matching lifetime Reel insight. Encoding readiness alone proves
nothing about publication. Allow one minute of clock skew and a maximum of
24 hours from submission to creation. Preserve earlier confirmation when a
later measurement is unavailable. Record blue_reels_play_count separately.
It counts lifetime plays excluding replays. Keep observed zero, leave missing
counts unknown and never convert plays to reach, generic views or impressions.

```quint
pure def pageReelEligible(original: bool, mp4: bool, publicPost: bool, rights: bool, reviewed: bool): bool =
  original and mp4 and publicPost and rights and reviewed

pure def pageReelWrite(prior: str, requested: str, optedIn: bool, approved: bool, exactClaim: bool): bool =
  optedIn and approved and exactClaim and (
    (prior == "reserved" and requested == "starting") or
    (prior == "started" and requested == "uploading") or
    (prior == "uploaded" and requested == "finishing")
  )

pure def pageReelTime(submitted: int, created: int, now: int): bool =
  submitted > 0 and created > 0 and submitted <= now + 60000 and
  created >= submitted - 60000 and created <= submitted + 86400000 and created <= now + 60000

pure def pageReelPublished(videoStatus: str, publishingPhase: str, publishStatus: str): bool =
  videoStatus == "ready" and publishingPhase == "complete" and publishStatus == "published"

pure def pageReelConfirmed(acknowledged: bool, exactVideo: bool, published: bool, reelInsight: bool): bool =
  acknowledged and exactVideo and published and reelInsight

pure def pageReelSample(confirmed: bool, prior: int, observed: int, plays: int): bool =
  confirmed and observed > prior and plays >= 0 and plays <= 9007199254740991

pure def lawPageReelNeedsOriginalAndReview(original: bool, mp4: bool, publicPost: bool, rights: bool, reviewed: bool): bool =
  pageReelEligible(original, mp4, publicPost, rights, reviewed) implies (original and rights and reviewed)

pure def lawPageReelOnlyOnApproval(prior: str, requested: str, optedIn: bool, approved: bool, exactClaim: bool): bool =
  pageReelWrite(prior, requested, optedIn, approved, exactClaim) implies (optedIn and approved and exactClaim)

pure def lawPageReelNeverReissues(requested: str): bool =
  not(pageReelWrite("starting", requested, true, true, true)) and
  not(pageReelWrite("uploading", requested, true, true, true)) and
  not(pageReelWrite("finishing", requested, true, true, true)) and
  not(pageReelWrite("acknowledged", requested, true, true, true))

pure def lawPageReelFinishFollowsUpload(prior: str): bool =
  pageReelWrite(prior, "finishing", true, true, true) implies (prior == "uploaded")

pure def lawPageReelTimeBound(submitted: int, created: int, now: int): bool =
  pageReelTime(submitted, created, now) implies
    (created >= submitted - 60000 and created <= submitted + 86400000 and created <= now + 60000)

pure def lawPageReelMissingAckStaysPending(exactVideo: bool, published: bool, reelInsight: bool): bool =
  not(pageReelConfirmed(false, exactVideo, published, reelInsight))

pure def lawPageReelNeedsExplicitPublication(phase: str, status: str): bool =
  pageReelPublished("ready", phase, status) implies (phase == "complete" and status == "published")

pure def lawPageReelReadyIsInsufficient(acknowledged: bool, exactVideo: bool, reelInsight: bool): bool =
  not(pageReelConfirmed(acknowledged, exactVideo, false, reelInsight))

pure def lawPageReelRequiresSpecificEvidence(acknowledged: bool, published: bool): bool =
  not(pageReelConfirmed(acknowledged, true, published, false)) and
  not(pageReelConfirmed(acknowledged, false, published, true))

pure def lawPageReelCountsOnlyAfterConfirmation(prior: int, observed: int, plays: int): bool =
  not(pageReelSample(false, prior, observed, plays))

pure def lawPageReelAcceptsObservedZero(prior: int, observed: int): bool =
  (observed > prior) implies pageReelSample(true, prior, observed, 0)
```

## Story: Prepare a paced campaign from sourced agent work

> As an operator, I want to inspect a sourced template and the selected
> audience before creating any individual outreach drafts.

### Verify sources before preparing a bounded audience

Reports cite a usable observation, a supplied record or an independent
operator attestation. A bare invented link and an inaccessible page provide
no evidence. Draft creation requires a fresh preview of the same account,
sources, deliverable, audience and available capacity. Show holds for
suppression, missing permission, unresolved accounts or existing threads.
Include pending work in the pacing calculation. Batching creates drafts
only. Approval and release recheck the source and prerequisite revisions.
Keep superseded drafts cancellable. Every release still requires independent
review of the exact content.

```quint
pure def observedOrigin(simulated: bool, origin: str): bool = simulated or origin == "page"

pure def lawDocumentIsNotAPublicRead(simulated: bool): bool =
  observedOrigin(simulated, "document") == simulated

pure def sourceBacked(observed: bool, supplied: bool, attested: bool, failed: bool): bool =
  not(failed) and (observed or supplied or attested)

pure def lawNoUnbackedSource(failed: bool): bool =
  not(sourceBacked(false, false, false, failed))

pure def campaignRoom(selected: int, requested: int, productUsed: int, productCap: int, accountUsed: int, accountCap: int): bool =
  selected >= 0 and selected < requested and productUsed >= 0 and accountUsed >= 0
    and selected + productUsed < productCap and selected + accountUsed < accountCap

pure def lawNoOverCapDrafts(selected: int, requested: int, productUsed: int, productCap: int, accountUsed: int, accountCap: int): bool =
  campaignRoom(selected, requested, productUsed, productCap, accountUsed, accountCap)
    implies (selected < requested and selected + productUsed + 1 <= productCap and selected + accountUsed + 1 <= accountCap)
```

## Story: Discover open roles on a public job board

> As a job seeker, I want to track open roles on a chosen public board
> without treating a failed or partial read as a wave of closures.

### Infer removals only after a complete observation of the same board

Only read a bounded public feed from the selected board provider. Match
published identifiers and application links. Retain explicit closures and
per-row errors separately. Compare against a snapshot of that board in
the same mode, and infer missing roles only after a clean exhaustive scan.
This action never applies to a role.

```quint
pure def observedRemoval(sameBoard: bool, complete: bool, prior: bool, present: bool, errors: int): bool =
  sameBoard and complete and prior and not(present) and errors == 0

pure def lawNoRemovalOnPartialRead(sameBoard: bool, prior: bool, present: bool, errors: int): bool =
  not(observedRemoval(sameBoard, false, prior, present, errors))
```

### Compare a named board watch only against its last complete reading

Keep one fixed selection per product and watch. Require explicit intent for
each live read. Commit changes by provider, board, region and posting ID only
after a complete scan of that board. A failed or partial read leaves the
previous baseline intact and holds that board for review. Repeated facts
produce no new event. Match published role, workplace, location, employment
and skill terms without inferring a person's eligibility. A current exact
selection can only propose an unqualified opportunity for human review.

```quint
pure def watchChange(complete: bool, prior: bool, present: bool, closed: bool, same: bool): str =
  if (not(complete)) "held"
  else if (observedRemoval(true, complete, prior, present, 0)) (if (closed) "closed" else "removed")
  else if (not(present)) "absent"
  else if (not(prior)) "new"
  else if (same) "seen" else "changed"

pure def watchMatch(fresh: bool, role: bool, place: bool, location: bool, contract: bool, skills: bool, excluded: bool): bool =
  fresh and role and place and location and contract and skills and not(excluded)

pure def lawIncompleteWatchHolds(prior: bool, present: bool, closed: bool, same: bool): bool =
  watchChange(false, prior, present, closed, same) == "held"
```

### Prepare a private application from a watched opening

A job seeker selects one exact URL from a current complete watch. Match
literal excerpts of the observed posting to the applicant's own approved
experience in private brief records. Preserve direct examples, transferable
examples and missing evidence separately. A gap cannot supply a credential.
Require at least one example. Omit personal traits and contact information.
Reuse a qualification proposal without recording a stage change. Refuse a
closed, superseded, already pursued or ambiguous opening. Show the editable
draft and interview prompts locally. Export only after the same applicant
acknowledges the exact preview for this brief revision, watch capture and
evidence. Acknowledgement never applies, contacts anyone or proves submission.

```quint
pure def applicationEvidence(kind: str, quoted: bool, anchored: bool, approved: bool): bool =
  if (kind == "gap") quoted and not(approved)
  else quoted and (kind == "direct" or kind == "transferable") and anchored and approved

pure def applicationReady(job: bool, operating: bool, matches: int, available: bool, examples: int): bool =
  job and operating and matches == 1 and available and examples > 0

pure def applicationExport(ready: bool, owner: bool, exact: bool): bool =
  ready and owner and exact

pure def lawApplicationNeedsExamples(job: bool, operating: bool, matches: int, available: bool): bool =
  not(applicationReady(job, operating, matches, available, 0))

pure def lawApplicationNeedsReview(ready: bool, owner: bool, exact: bool): bool =
  applicationExport(ready, owner, exact) implies (ready and owner and exact)
```

## Story: Freeze operations and separate product accounts

> As an operator, I want a workspace emergency stop and one accountable
> owner for each sending identity, including aliases of the same mailbox.

### A workspace stop overrides every product and agent

A product resume cannot override workspace lockdown. Stop new research,
assignments, spend, enrichment, sessions and delivery. Keep receipt recovery,
opt-outs and evidence review available. In a live workspace only the local
operator holding its private key may change state. Record the principal
separately from a reviewer's label. Agent workers have no operator authority.

```quint
pure def operational(locked: bool, paused: bool, authorized: bool): bool =
  authorized and not(locked) and not(paused)

pure def lawGlobalStopOverridesResume(paused: bool, authorized: bool): bool =
  not(operational(true, paused, authorized))
```

### One canonical sender belongs to a single account and product

Canonicalize sender routes across account names and channels. Multiple
products cannot enroll one provider account or rotate aliases to reset
quota or bypass takeover. Keep linked recipient routes separate from
account ownership. Propagate a suppression to every previously linked
alias and any alias linked later. When erasing a recipient, preserve the
delivery and receipt fingerprints, primary keys and quota history.

```quint
pure def mayOwn(enrolled: bool, sameProduct: bool, sameId: bool): bool =
  not(enrolled) or (sameProduct and sameId)

pure def lawNoSecondOwner(sameId: bool): bool =
  not(mayOwn(true, false, sameId))

pure def aliasSuppressed(existing: bool, linked: bool, blocked: bool): bool =
  existing or (linked and blocked)

pure def lawBlockSpreads(existing: bool): bool =
  aliasSuppressed(existing, true, true)
```

### A leased device is rechecked at execution

The holder supplies its token, worker identity and a fresh reading at
dispatch. A different worker, expired lease or unsafe reading blocks the
step. Charge warm-up usage on a reserved step. A challenge invalidates
the current lease. A browser or provider session cannot bypass another
worker's device lease.

```quint
pure def deviceRelease(holder: str, worker: str, leaseUntil: int, now: int, matched: bool,
  observed: int, online: bool, battery: int, temperature: int, used: int, day: int,
  takeover: bool, paused: bool, stopped: bool): bool =
  matched and ownsWork(holder, worker, leaseUntil, now) and freshObservation(observed, now, 30000)
    and D::canDispatchDeviceStep(online, false, takeover, battery, temperature, used, day, paused, stopped)

pure def lawLeaseExpiryPreventsUse(holder: str, expiry: int, now: int, observed: int): bool =
  (expiry <= now) implies not(deviceRelease(holder, holder, expiry, now, true, observed, true, 50, 20, 0, 1, false, false, false))
```

### A reservation stays exclusive while the provider is running

Live and simulated provider calls reserve once in a transaction. A bounded
execution window protects an active request from manual cancellation. Only
the holder may finish the attempt inside that window. A handoff goes to a
person immediately. Recovery after expiry or lost acknowledgement needs a
reviewed receipt or evidence of non-delivery. Never automatically retry.

```quint
pure def mayReconcile(activeUntil: int, now: int, owns: bool, reviewed: bool): bool =
  owns or (reviewed and activeUntil <= now)

pure def lawActiveAttemptCannotBeCancelled(activeUntil: int, now: int, reviewed: bool): bool =
  (activeUntil > now) implies not(mayReconcile(activeUntil, now, false, reviewed))
```

### Recheck each social write against the current reservation

Before each mutating social request, recheck the exact unexpired reservation, reviewed packet, product and approved creative. Confirm the canonical sender and provider ID still belong to that active account and that its health and any required device lease remain valid. Changes to the workspace stop, product or account since reservation invalidate the flight even after an immediate resume. Serialize each check with starting just that request and release the ledger lock before waiting for the response. An earlier upload can require review, but cannot confirm publication. A stop cannot retract an already issued request. Preserve read-only receipt verification and opt-out handling. A local creator's separate publish step also requires an active workspace and the original pending upload.

```quint
pure def flightReady(claim: bool, currentRevision: bool, owned: bool, healthy: bool, running: bool): bool =
  claim and currentRevision and owned and healthy and running

pure def lawStoppedFlightNeverWrites(claim: bool, currentRevision: bool, owned: bool, healthy: bool): bool =
  not(flightReady(claim, currentRevision, owned, healthy, false))
```

Retain the exact in-flight reservation until release or expiry. A provider acknowledgment is a candidate, never sufficient evidence by itself. Persist the pending identifier and provider stage with the original rehearsal source before attempting verification. These updates cannot reset the reservation clock or mask an earlier stop. A crashed attempt can be recovered with read-only verification after the holder's window ends. Keep an earlier upload distinct from a request that may have reached the publisher. Never repeat a write during recovery.

```quint
pure def recoverSocial(pending: bool, reserved: bool, untilAt: int, at: int): bool =
  pending and (not(reserved) or untilAt <= at)

pure def lawActiveSocialClaimHolds(untilAt: int, at: int): bool =
  (untilAt > at) implies not(recoverSocial(true, true, untilAt, at))
```
