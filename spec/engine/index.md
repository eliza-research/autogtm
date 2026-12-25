# Go-to-market engine

One engine serves every motion: a job search, recruiting, product and GPU sales, brand promotion and
fundraising. AutoGTM runs a durable work queue under a motion-neutral campaign policy whose brands, rails,
tiers and caps are data.

## Story: Plan a launch

> As a founder, freelancer, job seeker or brand owner, I want what I offer, my
> markets, audiences, exclusions and evidence to shape the research,
> distribution and measurement work.

### Every launch needs a product, audience, market, goal and channel

A launch is ready once it names a product and an audience and has at least one market, goal and channel.

```rules
Check launchReady(product of string, audience of string, markets of integer, goals of integer, channels of integer) when
  product is not "" and audience is not "" and markets is greater than 0 and goals is greater than 0 and channels is greater than 0.

Check lawNoChannelNoLaunch(product of string, audience of string, markets of integer, goals of integer) when
  not(launchReady(product, audience, markets, goals, 0)).
```

### A project is added whole or not at all

A project is added from its name, public page, offer, audience, goal and markets, with the Gmail address it sends
from if it has one. A project whose sender is refused, such as an address another project already uses, is not
added. Nothing about it is written to the codebase.

```rules
Check projectAdded(briefReady of boolean, newId of boolean, withSender of boolean, senderAccepted of boolean) when
  briefReady and newId and (not(withSender) or senderAccepted).

Check lawRefusedSenderAddsNothing(briefReady of boolean, newId of boolean) when
  not(projectAdded(briefReady, newId, true, false)).

Check lawAddingNeverReplaces(briefReady of boolean, withSender of boolean, senderAccepted of boolean) when
  not(projectAdded(briefReady, false, withSender, senderAccepted)).
```

### Projects are kept outside the codebase

Unless the operator names a ledger, projects, opt-outs and Gmail profiles are kept in the operator's own AutoGTM
folder, never in the checkout. While a live ledger is still in the checkout, live work stops until the operator
moves it or names a ledger, so its opt-outs are never left behind.

```rules
Check ledgerOpens(named of boolean, live of boolean, liveLeftInCheckout of boolean) when
  named or not(live and liveLeftInCheckout).

Check lawForgottenLiveLedgerStops(live of boolean) when ledgerOpens(false, live, true) is equal to not(live).

Check lawNamedLedgerOpens(live of boolean, liveLeftInCheckout of boolean) when ledgerOpens(true, live, liveLeftInCheckout).
```

### Move a project between ledgers without its people

An export holds a project's brief, its account names, its demand checks, site audits, sending checks and copy
results, and its contact history and closed addresses as digests. It leaves out people,
threads, activity and limits, and counts the first three. It also leaves out the common words of a demand check,
because one of them can be a first name. A person can name the projects to export or the ones to
keep out. Every export carries every stop in the ledger as a digest, whichever projects it covers. An import needs
the exact, unchanged file and a ledger in the same mode. It adds the project paused, with every account signed out
and nothing allowed to send. It never replaces a project that is already there, and importing the same file twice
changes nothing.

An export can be sealed with a key only the team holds, so a shared store keeps ciphertext it cannot read. A
sealed copy holds one project. It is refused when it names a personal mailbox account or carries a password or key.

```rules
Check sealedCopyAllowed(projects of integer, personal of boolean, secrets of boolean) when projects is 1 and not(personal) and not(secrets).
Check lawPersonalMailboxIsNeverSealed(projects of integer, secrets of boolean) when not(sealedCopyAllowed(projects, true, secrets)).
Check projectMoveReady(sameMode of boolean, exact of boolean, unlocked of boolean, absent of boolean) when sameMode and exact and unlocked and absent.
Check lawPracticeNeverEntersLive(exact of boolean, unlocked of boolean, absent of boolean) when not(projectMoveReady(false, exact, unlocked, absent)).
Check lawImportNeverReplaces(sameMode of boolean, exact of boolean, unlocked of boolean) when not(projectMoveReady(sameMode, exact, unlocked, false)).
```

### A launch kit proposes one unarmed pilot campaign

A launch kit proposes one pilot campaign. Research and email suit every motion; sales suits `product` and
`gpu`, SEO and AEO suit `product`, LinkedIn suits `recruit` and VC suits `fundraise`. Without a direct channel
the measure is an outcome; otherwise it is an interview for `job`, a hire for `recruit`, a sale for `gpu`,
`funded` for `fundraise` and a meeting otherwise. A kit needs distinct markets and a subset of its channels,
and starts unarmed with zero exposure.

```rules
Check salesMotion(motion of string) when motion is "product" or motion is "gpu".

Check kitChannel(motion of string, channel of string) when
  channel is "research" or channel is "email"
    or (salesMotion(motion) and channel is "sales")
    or (motion is "product" and (channel is "seo" or channel is "aeo"))
    or (motion is "recruit" and channel is "linkedin")
    or (motion is "fundraise" and channel is "vc").

Compute kitMetric(motion of string, direct of boolean) returning string using
  if (not(direct)) "outcome"
  else if (motion is "job") "interview"
  else if (motion is "recruit") "hire"
  else if (motion is "gpu") "sale"
  else if (motion is "fundraise") "funded"
  else "meeting".

Check kitReady(distinct of boolean, subset of boolean, armed of boolean, exposure of integer) when
  distinct and subset and not(armed) and exposure is 0.

Check lawKitStartsClosed(distinct of boolean, subset of boolean, armed of boolean, exposure of integer) when
  kitReady(distinct, subset, armed, exposure) implies (subset and not(armed) and exposure is 0).

Check lawKitNeedsNoOutreach(motion of string) when
  kitChannel(motion, "research") and kitMetric(motion, false) is "outcome".
```

### Resume a reviewed pilot from its offer through campaign preparation

An owner reviews one kit and starts it only in a simulation, after an exact review of the preview bound to the
full proposal, offer and chosen ledger. A preview opens no database, and a resume reads an existing product in
its own mode. Every continuation keeps the ledger, operator, mode, product, brief revision, plan and audience
together and rechecks the current state inside each transaction.

One to four different tasks lease atomically to distinct local workers, each lease consuming an ordinary turn,
and a paused product starts nothing. The same worker may ask for the next available task after reporting a
sourced, ready result. Work never retries automatically, advances past a hold or returns another worker's
lease, and a failed report or superseded lease reserves no turn.

A direct campaign reviews a single named account and contact and returns a draft instruction only for that
exact eligible recipient under the normal template, sender, evidence, consent, suppression and capacity rules;
a hold never selects a substitute. A separate step with the exact preview and explicit review may create one
local draft for that recipient. A safety or pending receipt item holds new assignments and drafts while
reporting existing work stays available. No step approves, contacts, grants, spends or delivers.

```rules
Check exactReview(reviewed of boolean, seen of string, latest of string) when
  reviewed and seen is not "" and seen is latest.

Check pilotStart(simulated of boolean, reviewed of boolean, seen of string, latest of string) when
  simulated and exactReview(reviewed, seen, latest).

Check pilotWorkers(sameRun of boolean, active of boolean, requested of integer, taskCount of integer, agentCount of integer, turns of integer) when
  sameRun and active and requested is greater than 0 and requested is at most 4 and requested is at most turns
    and requested is taskCount and requested is agentCount.

Check pilotNext(requested of boolean, ready of boolean, active of boolean, holdCount of integer, available of integer) when
  requested and ready and active and holdCount is 0 and available is greater than 0.

Check pilotRecipient(active of boolean, suppressed of boolean, requested of string, chosen of string, eligible of integer) when
  active and not(suppressed) and requested is not "" and requested is chosen and eligible is 1.

Check pilotDraft(sameRun of boolean, holdCount of integer, reviewed of boolean, seen of string, latest of string, recipient of boolean) when
  sameRun and holdCount is 0 and recipient and exactReview(reviewed, seen, latest).

Check lawPilotCannotSwitchContact(intended of string, otherId of string) when
  intended is not otherId implies
    not(pilotDraft(true, 0, true, "seen", "seen", pilotRecipient(true, false, intended, otherId, 1))).

Check lawPilotStaleCannotDraft(holdCount of integer, seen of string, latest of string) when
  (seen is not latest or holdCount is greater than 0) implies not(pilotDraft(true, holdCount, true, seen, latest, true)).

Check lawPilotTurnExhaustion(taskCount of integer, remaining of integer) when
  taskCount is greater than remaining implies not(pilotWorkers(true, true, taskCount, taskCount, taskCount, remaining)).

Check lawPilotAvailableStarts(batchCount of integer, seen of string) when
  (batchCount is at least 1 and batchCount is at most 4 and seen is not "") implies
    (pilotStart(true, true, seen, seen) and pilotWorkers(true, true, batchCount, batchCount, batchCount, batchCount)
      and pilotNext(true, true, true, 0, batchCount)
      and pilotDraft(true, 0, true, seen, seen, pilotRecipient(true, false, "one", "one", 1))).

Check lawPilotStartRequiresReview(simulated of boolean, reviewed of boolean, seen of string, latest of string) when
  pilotStart(simulated, reviewed, seen, latest) implies (simulated and reviewed and seen is latest).

Check lawPilotBatchIsBounded(sameRun of boolean, active of boolean, workerCount of integer, taskCount of integer, agentCount of integer, turns of integer) when
  pilotWorkers(sameRun, active, workerCount, taskCount, agentCount, turns) implies
    (sameRun and active and workerCount is taskCount and workerCount is agentCount and workerCount is at most turns and workerCount is at most 4).

Check lawNoPilotChainThroughHold(wanted of boolean, ready of boolean, active of boolean, holdCount of integer, count of integer) when
  pilotNext(wanted, ready, active, holdCount, count) implies (wanted and ready and active and holdCount is 0).

Check lawNoPilotReplacement(active of boolean, suppressed of boolean, intended of string, chosen of string, eligible of integer) when
  pilotRecipient(active, suppressed, intended, chosen, eligible) implies
    (active and not(suppressed) and intended is chosen and eligible is 1).
```

### Test several audience hypotheses for the same product

Each audience has its own campaign. Work and results count only for the campaign they were planned for, on a
channel it allows. A new campaign has no prior activity or permission, so an earlier opt-in cannot move to it.

The search phrase stays separate from the selected contact segment. A scoped brief shows the exact audience ID
as the CRM segment beside its campaign, defaults only a sole audience, needs an explicit valid audience among
several and carries the selection into later research. Literal market terms and exclusions are preserved and
scoped members are counted by exact ID. A selection is neither evidence of fit nor a grant of permission.

```rules
Check newCampaignUnused(activity of boolean, permission of boolean) when not(activity or permission).

Check lawNoAudienceReassignment(activity of boolean) when not(newCampaignUnused(activity, true)).

Check audienceMatch(expected of string, campaign of string, channelAllowed of boolean) when
  expected is not "" and expected is campaign and channelAllowed.

Check lawNoCrossAudienceCredit(expected of string, campaign of string, channelAllowed of boolean) when
  expected is not campaign implies not(audienceMatch(expected, campaign, channelAllowed)).

Check lawNoUnplannedAudienceChannel(expected of string, campaign of string) when
  not(audienceMatch(expected, campaign, false)).

Check researchAudience(total of integer, specified of boolean, known of boolean) when
  if (specified) total is greater than 0 and known else total is 0 or total is 1.

Check crmSegment(scoped of boolean, known of boolean) when scoped implies known.

Check lawNoAmbiguousResearchAudience(total of integer, known of boolean) when
  total is greater than 1 implies not(researchAudience(total, false, known)).

Check lawNoUnknownResearchAudience(total of integer) when
  not(researchAudience(total, true, false)) and not(crmSegment(true, false)).
```

### Revise only the exact reviewed brief

A revision applies only to the exact reviewed brief, by an authorized operator. It keeps the product's
identity, must change something and is refused while a claim is active.

```rules
Check reviseBrief(exact of boolean, authorized of boolean, sameIdentity of boolean, busy of boolean, changed of boolean) when
  exact and authorized and sameIdentity and not(busy) and changed.

Check lawNoRelabel(busy of boolean, exact of boolean, authorized of boolean, changed of boolean) when
  not(reviseBrief(exact, authorized, false, busy, changed)).
```

## Story: Freeze and isolate products

> As an operator, I want a workspace lockdown and one owner for each sender
> and its aliases.

### A workspace lockdown overrides every product and agent

Work runs only for an authorized operator with no workspace lockdown or product pause; resuming a product
cannot lift a lockdown. Each social write also needs the current reservation, the current revision, the owning
account and good health.

```rules
Check operational(locked of boolean, paused of boolean, authorized of boolean) when
  authorized and not(locked) and not(paused).

Check lawLockdownOverridesResume(paused of boolean, authorized of boolean) when
  not(operational(true, paused, authorized)).

Check flightReady(claim of boolean, currentRevision of boolean, owned of boolean, healthy of boolean, running of boolean) when
  claim and currentRevision and owned and healthy and running.

Check lawStoppedFlightNeverWrites(claim of boolean, currentRevision of boolean, owned of boolean, healthy of boolean) when
  not(flightReady(claim, currentRevision, owned, healthy, false)).
```

### One canonical sender belongs to a single account and product

An enrolled sender may be used only by the same product and identity. Suppressing a route also suppresses
every linked alias. An email account with no draft or send that is not on hold can be released,
which frees its address for the right product or setting; one with any draft or send keeps it.

```rules
Check senderReleasable(sameProduct of boolean, actions of integer, takeover of boolean) when
  sameProduct and actions is 0 and not(takeover).

Check lawUsedSenderStays(sameProduct of boolean, actions of integer, takeover of boolean) when
  (actions is greater than 0 or takeover or not(sameProduct)) implies not(senderReleasable(sameProduct, actions, takeover)).

Check mayOwn(enrolled of boolean, sameProduct of boolean, sameId of boolean) when
  not(enrolled) or (sameProduct and sameId).

Check lawNoSecondOwner(sameId of boolean) when not(mayOwn(true, false, sameId)).

Check aliasSuppressed(existing of boolean, linked of boolean, blocked of boolean) when existing or (linked and blocked).

Check lawBlockSpreads(existing of boolean) when aliasSuppressed(existing, true, true).
```

### Isolated brands never share a campaign

A product plan lists the brands kept apart from it, in either direction. No campaign, video or cross-promotion
of one carries the other's signals: a campaign or a single draft whose sources, links or copy name an isolated
brand is refused.

```rules
Record BrandPair has first of string, second of string.

Check brandsCompatibleForCampaign(sourceBrand of string, targetBrand of string, isolated of List[BrandPair]) when
  not(isolated.includes({ first set to sourceBrand, second set to targetBrand })
    or isolated.includes({ first set to targetBrand, second set to sourceBrand })).

Check lawIsolatedBrandsStrictlyIsolated(sourceBrand of string, targetBrand of string, isolated of List[BrandPair]) when
  isolated.includes({ first set to sourceBrand, second set to targetBrand }) implies (
    not(brandsCompatibleForCampaign(sourceBrand, targetBrand, isolated))
      and not(brandsCompatibleForCampaign(targetBrand, sourceBrand, isolated))
  ).

Value sourceBrandValues equals Set("dating.example", "jobs.example", "maps.example").
Value targetBrandValues equals sourceBrandValues.
Value isolatedValues equals Set(
  List(),
  List({ first set to "dating.example", second set to "jobs.example" }),
  List({ first set to "jobs.example", second set to "maps.example" }, { first set to "dating.example", second set to "maps.example" })
).
```

### A site's prepared replies belong to that site's own product

Some commands write replies and join links for one named group of sites. They work only for a product whose own
website is one of those sites. Any other product is refused, so its accounts never carry another product's
promotion.

The owner names the sites and the text number in one private setting. Without it only invented sites are known, so a
live project is told which setting is missing, its shape and where it goes, before anything is drafted or suggested.

```rules
Check preparedReplyAllowed(sourceBrand of string, siteBrands of List[string]) when siteBrands.includes(sourceBrand).

Check networkNamed(simulated of boolean, named of boolean, practiceSite of boolean) when simulated or named or practiceSite.

Check lawLiveProjectNamesItsSites(practiceSite of boolean) when networkNamed(false, false, practiceSite) implies practiceSite.

Check lawOtherProductsNeverCarryPreparedReplies(sourceBrand of string, targetBrand of string) when
  preparedReplyAllowed(sourceBrand, List(targetBrand)) is (sourceBrand is targetBrand).
```

## Story: Research markets

> As a researcher, I want page observations with sources that keep observed
> facts apart from guesses about buyers, search rank and AI answers.

Research and review never contact anyone, call a provider, spend, grant permission or create leads.

### Evidence requires a source and at least one observed fact

A claim needs a source with at least one observed fact. A failed read supports nothing. An observation is
fresh only within its window.

```rules
Check hasEvidence(source of string, facts of integer, failed of boolean) when source is not "" and facts is greater than 0 and not(failed).

Value dayMs of integer equals 86400000.

Value weekMs of integer equals 7 times dayMs.

Value maxSelection of integer equals 25.

Check freshObservation(seen of integer, now of integer, window of integer) when
  window is greater than 0 and seen is at most now and now minus seen is less than window.

Check lawFailedPageHasNoEvidence(source of string, facts of integer) when not(hasEvidence(source, facts, true)).
```

### Review current procurement records for a sales opportunity

A private owner filter reviews one official OCDS 1.1 record package of 1 to 100 records, in file order, for
one active product or GPU sales brief, bound to its revision, mode, exact package bytes, ordered terms and
owner thresholds. Raw release packages, ambiguous JSON and invalid metadata are refused; links are never
followed and no copy is stored.

Each case-sensitive contracting process ID has one record, and every copy of a duplicate is held, including
malformed or oversized histories. A compiled snapshot needs a tender notice, unique release IDs, a latest
release time matching its ordered linked or embedded history and a dated package, and embedded releases must
substantiate its tender ID, status, method, period and searched text field by field. Missing, contradictory,
future or stale evidence is withheld, and a cancellation, award or contract never becomes a candidate through
an active compiled status.

The latest release must be younger than the owner's maximum age, and the package publication time is checked
separately against its own limit; a new package never refreshes an older release. Timestamps compare by
instant on the ledger clock. A candidate needs active status, open procurement, a known submission window with
explicit offsets and at least the requested hours remaining, and a complete case-insensitive phrase in one
compiled title, description or item description. The review shows only counts, digests, normalized times,
one-based positions and decisions; a match asks a person to check the current notice and permits no bid or
approval.

```rules
Check tenderScope(active of boolean, motion of string, sameProduct of boolean, sameMode of boolean, count of integer) when
  active and salesMotion(motion) and sameProduct and sameMode and
    count is at least 1 and count is at most 100.

Compute tenderFreshness(latest of integer, compiled of integer, published of integer, now of integer, age of integer) returning string using
  if (published is greater than now or latest is greater than now or compiled is greater than now) "future"
  else if (latest is at most 0 or compiled is not latest or compiled is greater than published) "history"
  else if (not(freshObservation(compiled, now, age))) "stale"
  else "ready".

Compute tenderPackageAge(published of integer, now of integer, age of integer) returning string using
  if (published is greater than now) "future"
  else if (published is at most 0 or not(freshObservation(published, now, age))) "stale-package"
  else "ready".

Compute tenderWindow(begins of integer, ends of integer, now of integer, minimum of integer) returning string using
  if (begins is at most 0 or ends is at most begins or minimum is at most 0) "deadline"
  else if (begins is greater than now) "upcoming"
  else if (ends is at most now) "expired"
  else if (ends minus now is less than minimum) "short-window"
  else "ready".

Compute tenderStage(awarded of boolean, closed of boolean, status of string, method of string) returning string using
  if (awarded) "award-or-contract"
  else if (closed or status is not "active") "inactive"
  else if (method is not "open") "restricted"
  else "ready".

Compute tenderFinding(duplicate of boolean, evidence of string, stage of string, period of string, matched of integer) returning string using
  if (duplicate) "duplicate"
  else if (stage is not "ready" or evidence is not "ready" or period is not "ready") "hold"
  else if (matched is at most 0) "unmatched"
  else "review".

Check lawTenderScopeClosed(active of boolean, motion of string, sameProduct of boolean, sameMode of boolean, count of integer) when
  tenderScope(active, motion, sameProduct, sameMode, count) implies
    (active and sameProduct and sameMode and count is greater than 0 and count is at most 100).

Check lawTenderSnapshot(latest of integer, compiled of integer, published of integer, now of integer, age of integer) when
  (tenderFreshness(latest, compiled, published, now, age) is "ready") implies
    (latest is compiled and latest is greater than 0 and compiled is at most published and published is at most now and now minus latest is less than age).

Check lawTenderPackageAge(published of integer, now of integer, age of integer) when
  (tenderPackageAge(published, now, age) is "ready") implies
    (published is greater than 0 and published is at most now and now minus published is less than age).

Check lawTenderPreparation(begins of integer, ends of integer, now of integer, minimum of integer) when
  (tenderWindow(begins, ends, now, minimum) is "ready") implies
    (begins is greater than 0 and begins is at most now and ends is greater than now and minimum is greater than 0 and ends minus now is at least minimum).

Check lawTenderStage(awarded of boolean, closed of boolean, status of string, method of string) when
  (tenderStage(awarded, closed, status, method) is "ready") implies
    (not(awarded or closed) and status is "active" and method is "open").

Check lawTenderNoDuplicate(evidence of string, stage of string, period of string, matched of integer) when
  tenderFinding(true, evidence, stage, period, matched) is "duplicate".

Check lawTenderNoUnmatchedReview(matched of integer) when
  (tenderFinding(false, "ready", "ready", "ready", matched) is "review") is (matched is greater than 0).

Check lawTenderReviewNeedsEvidence(duplicate of boolean, evidence of string, stage of string, period of string, matched of integer) when
  (tenderFinding(duplicate, evidence, stage, period, matched) is "review") implies
    (not(duplicate) and evidence is "ready" and stage is "ready" and period is "ready" and matched is greater than 0).
```

### Recheck every public read

Offline documents need no request. A public read needs an explicit request, an active product and the state it
started with, and nothing is read while the product is paused. A pause or freeze during a read ends it for
good, and a batch writes only if its sources are unchanged.

```rules
Check mayInspect(publicRead of boolean, requested of boolean, paused of boolean) when
  not(paused) and (not(publicRead) or requested).

Check lawNoImplicitRead(paused of boolean) when not(mayInspect(true, false, paused)).

Check researchPermitted(publicRead of boolean, requested of boolean, active of boolean, stable of boolean) when
  stable and mayInspect(publicRead, requested, not(active)).

Check lawResearchStop(publicRead of boolean, requested of boolean, stable of boolean) when
  not(researchPermitted(publicRead, requested, false, stable)).

Check lawResearchScope(active of boolean, requested of boolean, stable of boolean) when
  researchPermitted(true, requested, active, stable) implies
    (requested and active and stable).

Check lawResearchStopCannotResume(publicRead of boolean, requested of boolean) when
  not(researchPermitted(publicRead, requested, true, false)).

Check researchCommit(permitted of boolean, unchanged of boolean) when permitted and unchanged.

Check lawResearchNoStaleWrite(permitted of boolean) when not(researchCommit(permitted, false)).
```

### Retire redirected sources and missing claims

A page counts only when its recorded request and final URL match. A redirect retires the visited URL; a
document never retires a page. A newly observed claim is added; a claim missing from an available or
redirected read is removed, and from a failed read unverified. A removed fact counts again only after a later
verification.

The review is blocked by an unverified source, an unsupported citation or a draft or approval relying on stale
work.

```rules
Check researchProvenance(origin of string, requestMatches of boolean, finalMatches of boolean) when
  origin is "document" or (origin is "page" and requestMatches and finalMatches).

Check lawNoLegacyPage(requestMatches of boolean, finalMatches of boolean) when
  researchProvenance("page", requestMatches, finalMatches) implies (requestMatches and finalMatches).

Check researchSuperseded(page of boolean, visited of string, destination of string) when
  page and visited is not "" and destination is not "" and visited is not destination.

Check lawResearchKeepsDestination(page of boolean, url of string) when not(researchSuperseded(page, url, url)).

Check lawResearchRetiresRedirect(visited of string, destination of string) when
  (visited is not "" and destination is not "" and visited is not destination) implies
    researchSuperseded(true, visited, destination).

Check lawDocumentCannotRetirePage(visited of string, destination of string) when
  not(researchSuperseded(false, visited, destination)).

Compute researchClaimChange(prior of boolean, observed of boolean, available of boolean, redirected of boolean) returning string using
  if (prior and not(observed)) (if (available or redirected) "removed" else "unverified")
  else if (not(prior) and observed) "added"
  else "unchanged".

Check lawResearchFailureDoesNotProveRemoval(prior of boolean) when
  researchClaimChange(prior, false, false, false) is not "removed".

Check lawResearchRedirectRemovesSupport(available of boolean) when
  researchClaimChange(true, false, available, true) is "removed".

Check researchRenewed(removedAt of integer, attestedAt of integer) when removedAt is greater than 0 and removedAt is less than attestedAt.

Check lawWithdrawalNeedsNewVerification(removedAt of integer, attestedAt of integer) when
  attestedAt is at most removedAt implies not(researchRenewed(removedAt, attestedAt)).

Check researchDraftAffected(phase of string, related of boolean, stillCurrent of boolean) when
  (phase is "Draft" or phase is "Approved") and related and not(stillCurrent).

Check lawCurrentWorkNeverAffected(phase of string, related of boolean) when
  not(researchDraftAffected(phase, related, true)).

Check researchReviewBlocked(verified of boolean, unsupported of boolean, affected of integer) when
  not(verified) or unsupported or affected is greater than 0.

Check lawResearchReviewFlagsHolds(verified of boolean, unsupported of boolean, affected of integer) when
  not(researchReviewBlocked(verified, unsupported, affected)) implies
    (verified and not(unsupported) and affected is at most 0).
```

### Compare observed answers and search results under the same conditions

A trend compares two available observations of the same query, in time order. An unavailable result makes no
trend.

```rules
Check visibilityComparable(sameQuery of boolean, previousAvailable of boolean, currentAvailable of boolean, previousAt of integer, currentAt of integer) when
  sameQuery and previousAvailable and currentAvailable and previousAt is less than currentAt.

Check lawNoTrendAcrossMissingEvidence(sameQuery of boolean, previousAvailable of boolean, previousAt of integer, currentAt of integer) when
  not(visibilityComparable(sameQuery, previousAvailable, false, previousAt, currentAt)).
```

### Review owned Search Console page exports

Import only the owner's Pages table for an active product: 1 to 1,000 rows from a final period. A zero counts
only if the owner verified it. A fresh export may correct the latest period when it changes it; a replay
changes nothing.

Compare a page only within the same report and scope, across two final, non-overlapping periods of equal
length. Review lost clicks first, then impressions, then click-through. A page missing from either period is
unavailable.

```rules
Check consoleReview(active of boolean, owner of boolean, pages of boolean, rows of integer, closed of boolean) when
  active and owner and pages and rows is greater than 0 and rows is at most 1000 and closed.

Check lawNoPropertyChart(owner of boolean, rows of integer) when not(consoleReview(true, owner, false, rows, true)).

Check consoleValue(reportedValue of integer, verifiedZero of boolean) when
  reportedValue is greater than 0 or (reportedValue is 0 and verifiedZero).

Check lawNoInferredZero(reportedValue of integer) when
  reportedValue is at most 0 implies not(consoleValue(reportedValue, false)).

Check consoleCorrection(prior of boolean, supplied of boolean, latest of boolean, changed of boolean, fresh of boolean) when
  fresh and (if (prior) supplied and latest and changed else not(supplied)).

Check lawNoRecordedReplay(supplied of boolean, latest of boolean, changed of boolean) when
  not(consoleCorrection(true, supplied, latest, changed, false)).

Check consoleComparable(sameScope of boolean, finalized of boolean, earlier of integer, earlierEnd of integer, later of integer, laterEnd of integer) when
  sameScope and finalized and earlier is at most earlierEnd and earlierEnd is less than later and
    earlierEnd minus earlier is laterEnd minus later.

Check lawNoMixedSearchReports(earlier of integer, earlierEnd of integer, later of integer, laterEnd of integer) when
  not(consoleComparable(false, true, earlier, earlierEnd, later, laterEnd)).

Compute consolePriority(paired of boolean, lostClicks of boolean, lostViews of boolean, lostRate of boolean) returning string using
  if (not(paired)) "unavailable"
  else if (lostClicks) "review-clicks"
  else if (lostViews) "review-impressions"
  else if (lostRate) "review-ctr"
  else "observe".

Check lawNoTaskOnMissingPage(lostClicks of boolean, lostViews of boolean, lostRate of boolean) when
  consolePriority(false, lostClicks, lostViews, lostRate) is "unavailable".
```

### Shortlist companies from current first-party observations

Evidence must be usable and fresh: a public page, or a supplied document in a simulation. A company is
shortlisted when it is named, in a selected market and matches every required phrase; an exclusion, conflict
or stale evidence holds it first.

A reviewed CSV contact counts only under the matching company name and recorded employer domain, with the bare
host and its www alias as one employer selected at most once per map. A missing domain gives no attribution,
and directory pages, profiles and later permission routes cannot establish or change the employer. Role,
segment and company counts use the same membership, and the contact check's employer-domain exclusions apply
before profiles are shown or an enrichment search is proposed.

```rules
Check marketEvidence(simulated of boolean, page of boolean, document of boolean, usable of boolean, freshEnough of boolean) when
  usable and freshEnough and (page or (simulated and document)).

Compute marketFit(named of boolean, markets of integer, required of integer, matched of integer, excluded of boolean, conflict of boolean, stale of boolean) returning string using
  if (excluded) "excluded"
  else if (conflict) "conflict"
  else if (stale) "refresh"
  else if (named and markets is greater than 0 and required is greater than 0 and matched is required) "shortlist"
  else "gap".

Check lawLiveMapNeedsPage(usable of boolean, freshEnough of boolean) when
  not(marketEvidence(false, false, true, usable, freshEnough)).

Check lawMarketHoldsBlockSearch(named of boolean, markets of integer, required of integer, matched of integer, excluded of boolean, conflict of boolean, stale of boolean) when
  (marketFit(named, markets, required, matched, excluded, conflict, stale) is "shortlist") implies
    (named and markets is greater than 0 and required is greater than 0 and matched is required and not(excluded or conflict or stale)).

Check marketAffiliation(fromCsv of boolean, employer of string, selected of string, otherEvidence of boolean) when
  if (fromCsv) employer is not "" and employer is selected else otherEvidence.

Check lawMarketRespectsCsvEmployer(employer of string, selected of string, otherEvidence of boolean) when
  marketAffiliation(true, employer, selected, otherEvidence) is (employer is not "" and employer is selected).
```

### Resume a reviewed market shortlist without making requests

A saved owner-supplied directory selection is bound to the product, brief, mode and segment and keeps its
source digest and one to ten exact company pages, never the directory HTML. Replaying it resumes the run;
changing it needs another ID. A paused product, changed brief or suppressed directory blocks the run, and
suppressed companies are withheld.

Each review uses the market map, and the selected direct page must itself supply the name, a market and all
required phrases. Missing or expired pages become an unapproved cycle plan, real public reads need separate
approval even in a simulation, and an interrupted cycle keeps its receipt while its outstanding pages get a
fresh plan once its lease ends. A named review of the exact current preview saves eligible companies and their
proposed Apollo searches, and a replay writes nothing. A suggestion is withdrawn when the company no longer
qualifies or its evidence changes, and a replacement needs fresh review.

```rules
Compute marketRunState(held of boolean, finding of string, hasCapture of boolean, observedFresh of boolean, directFit of boolean) returning string using
  if (held) "withheld"
  else if (finding is "excluded" or finding is "conflict") finding
  else if (not(hasCapture)) "missing"
  else if (not(observedFresh) or finding is "refresh") "refresh"
  else if (finding is "shortlist" and directFit) "eligible"
  else "gap".

Check lawMarketRunNeedsDirectFit(held of boolean, finding of string, hasCapture of boolean, observedFresh of boolean, directFit of boolean) when
  (marketRunState(held, finding, hasCapture, observedFresh, directFit) is "eligible") implies
    (not(held) and finding is "shortlist" and hasCapture and observedFresh and directFit).

Check marketRunReview(fitCount of integer, exact of boolean, named of boolean, replay of boolean, sameReviewer of boolean) when
  fitCount is greater than 0 and fitCount is at most 10 and exact and named and (not(replay) or sameReviewer).

Check lawMarketRunReviewBound(fitCount of integer, exact of boolean, named of boolean, replay of boolean, sameReviewer of boolean) when
  marketRunReview(fitCount, exact, named, replay, sameReviewer) implies
    (fitCount is greater than 0 and fitCount is at most 10 and exact and named and (replay implies sameReviewer)).

Check marketRunSuggestion(marketStatus of string, reviewed of boolean, stableEvidence of boolean) when
  marketStatus is "eligible" and reviewed and stableEvidence.

Check lawMarketRunWithdrawsChangedEvidence(marketStatus of string, reviewed of boolean) when
  not(marketRunSuggestion(marketStatus, reviewed, false)).
```

### Check employer evidence for a saved shortlist before enrichment

Only a saved market run in its original product, mode and current brief is reviewed. Each saved company is
rechecked against the current market decision, capture and review seal; restricted entries, suppressed roots
and employer pages are withheld, a withdrawn company's identity and blocked facts are never shown, and each
hold names its missing step.

A dated source is returned only for a still eligible company: the exact employer name or About heading from a
supported identity page among the host observations the saved review covered, passing the Apollo import's
public page, direct capture and simulation checks and observed within the last 30 UTC dates. A newly observed
page needs a fresh shortlist review. The inspection establishes no affiliation or fit.

```rules
Compute employerEvidenceStatus(marketStatus of string, stable of boolean, restricted of boolean,
    supported of boolean, page of boolean, named of boolean, currentFact of boolean) returning string using
  if (restricted or marketStatus is "withheld" or marketStatus is "excluded") "withheld"
  else if (marketStatus is "refresh") "refresh"
  else if (not(marketRunSuggestion(marketStatus, true, stable))) "withdrawn"
  else if (not(supported)) "unsupported"
  else if (not(page)) "needs-page"
  else if (not(named)) "needs-name"
  else if (not(currentFact)) "unverified"
  else "ready".

Check lawEmployerEvidenceNeedsSavedProof(marketStatus of string, stable of boolean,
    restricted of boolean, supported of boolean, page of boolean, named of boolean, currentFact of boolean) when
  (employerEvidenceStatus(marketStatus, stable, restricted, supported, page, named, currentFact) is "ready")
    implies (marketStatus is "eligible" and stable and not(restricted) and supported and page and named and currentFact).

Check lawEmployerEvidenceWithholdsRestrictions(marketStatus of string, stable of boolean) when
  employerEvidenceStatus(marketStatus, stable, true, true, true, true, true) is "withheld".

Check lawEmployerEvidenceRejectsReplacement(currentFact of boolean) when
  employerEvidenceStatus("eligible", false, false, true, true, true, currentFact) is "withdrawn".

Check lawEmployerEvidenceRequiresAnIdentityPage(named of boolean, currentFact of boolean) when
  employerEvidenceStatus("eligible", true, false, true, false, named, currentFact) is "needs-page".

Check lawEmployerEvidenceNeedsCurrentFact(currentFact of boolean) when
  (employerEvidenceStatus("eligible", true, false, true, true, true, currentFact) is "ready") is currentFact.
```

### Test a problem hypothesis with independent teams

Evidence of a recurring problem stays separate from market positioning. Before any answer, a dated protocol
registers a collection window of 1 to 90 days and 1 to 4 groups, each with a distinct definition digest, a
threshold from 1 to its panel size and 1 to 25 independent, nonpersonal team codes, bound to an explicit
audience when the brief defines audiences. No code appears twice in a protocol, the owner attests to
independence and research permission, and a later protocol with returning teams is a follow-up, never an
independent sample. Notes, personal identifiers, recordings and team names stay outside the engine.

After registration an operator may record one structured answer per planned team, inside the window, from an
authorized, deidentified first-party interview whose proof was never used for another interview, candidacy or
study digest. Withdrawing a slot is final, stays available during a pause or after a revision, and never
replaces a respondent. Each write needs a same-UTC-day review of the exact preview bound to the workspace,
mode, product version, plan, prior observations and change; a product control change or workspace freeze needs
a new preview, and the reviewer label grants no authority.

Only a recurring problem with an actual workaround counts toward the threshold; isolated examples, recurrence
without a workaround, no example, unclear answers and unanswered slots show separately. A prototype test is
recommended only once the whole group has responded, an ambiguous result that could change the decision stays
unresolved, and a withdrawn group or an inactive or revised study holds. Expired windows take no new answers,
and a completed group's counts survive expiry only while its brief is current and active. Nothing infers
purchase intent, representativeness or outreach permission.

```rules
Check problemGroup(panelSize of integer, required of integer, distinctTeams of boolean, inScope of boolean) when
  panelSize is at least 1 and panelSize is at most 25 and required is at least 1 and required is at most panelSize and distinctTeams and inScope.

Check problemAnswer(active of boolean, planned of boolean, openSlot of boolean, unused of boolean,
    started of integer, deadline of integer, observed of integer, now of integer) when
  active and planned and openSlot and unused and started is less than observed and observed is at most now and now is at most deadline.

Compute problemFinding(operating of boolean, withdrawn of integer, expired of boolean, panelSize of integer,
    required of integer, answered of integer, supported of integer, unclear of integer) returning string using
  if (not(operating) or withdrawn is not 0 or not(problemGroup(panelSize, required, true, true)) or
      answered is less than 0 or answered is greater than panelSize or supported is less than 0 or unclear is less than 0 or supported plus unclear is greater than answered) "hold"
  else if (answered is not panelSize) (if (expired) "incomplete" else "collect")
  else if (supported is at least required) "test-prototype"
  else if (supported plus unclear is at least required) "unresolved"
  else "revisit-problem".

Check lawProblemNoDuplicateTeams(panelSize of integer, required of integer, inScope of boolean) when
  not(problemGroup(panelSize, required, false, inScope)).

Check lawProblemUsesRegisteredWindow(active of boolean, planned of boolean, openSlot of boolean, unused of boolean,
    started of integer, deadline of integer, observed of integer, now of integer) when
  problemAnswer(active, planned, openSlot, unused, started, deadline, observed, now) implies
    (active and planned and openSlot and unused and started is less than observed and observed is at most now and now is at most deadline).

Check lawProblemRejectsLateCoding(started of integer, deadline of integer, observed of integer) when
  not(problemAnswer(true, true, true, true, started, deadline, observed, deadline plus 1)).

Check lawProblemNeedsCompletedGroup(operating of boolean, withdrawn of integer, expired of boolean,
    panelSize of integer, required of integer, answered of integer, supported of integer, unclear of integer) when
  (problemFinding(operating, withdrawn, expired, panelSize, required, answered, supported, unclear) is "test-prototype") implies
    (operating and withdrawn is 0 and answered is panelSize and supported is at least required and required is at least 1).

Check lawProblemProtectsAmbiguity(panelSize of integer, required of integer, supported of integer, unclear of integer) when
  (problemFinding(true, 0, false, panelSize, required, panelSize, supported, unclear) is "revisit-problem") implies
    (supported plus unclear is less than required).
```

### Explain missing evidence in a market run

Given the original product and exact private market resume packet, diagnose 1 to 10 selected companies in
their original order against the current brief, workspace, restrictions and host history. Entries are
identified by position, never by names, domains, facts, profiles, captures, provider queries, raw errors or
review credentials.

A withheld or excluded company, including a restricted employer site, gets only a stop instruction, and
conflicts are resolved before evidence is pursued. Incomplete fit names the unsupported checks on the selected
page by one-based term position. An offline browser failure, a redirect, a missing or retryable read, a
reserved rehearsal page and other stale observations on the host are distinguished, a non-retryable failure
needs inspection, and the selected page is diagnosed first. Restrictions use the employer-evidence check, and
a page-specific stop stays specific to that page. For a company that fits, the missing identity step comes
before a shortlist review, and the private employer check is offered only while the reviewed entry matches
current evidence.

```rules
Check marketGapRelated(selectedCurrent of boolean, readProposed of boolean, otherPending of boolean) when
  selectedCurrent and not(readProposed) and otherPending.

Check lawMarketGapSelectedFirst(readProposed of boolean, otherPending of boolean) when
  not(marketGapRelated(false, readProposed, otherPending)).

Compute marketGapStep(marketStatus of string, identity of string, reviewed of boolean, browserIssue of boolean,
    redirected of boolean, proposed of boolean, reserved of boolean, related of boolean) returning string using
  if (marketStatus is "withheld" or marketStatus is "excluded" or identity is "withheld") "withheld"
  else if (marketStatus is "conflict") "resolve-conflict"
  else if (marketStatus is "eligible")
    (if (identity is not "ready") "check-identity"
     else if (reviewed) "verify-employer" else "review-shortlist")
  else if (marketStatus is "gap") "check-fit"
  else if (browserIssue) "repair-browser"
  else if (redirected) "check-redirect"
  else if (proposed) (if (reserved) "supply-document" else "review-read")
  else if (related) "check-host"
  else "inspect-source".

Check lawMarketGapProtectsRestrictions(marketStatus of string, identity of string, reviewed of boolean, browserIssue of boolean,
    redirected of boolean, proposed of boolean, reserved of boolean, related of boolean) when
  (marketStatus is "withheld" or marketStatus is "excluded" or identity is "withheld") implies
    marketGapStep(marketStatus, identity, reviewed, browserIssue, redirected, proposed, reserved, related) is "withheld".

Check lawMarketGapRequiresIdentity(marketStatus of string, identity of string, reviewed of boolean, browserIssue of boolean,
    redirected of boolean, proposed of boolean, reserved of boolean, related of boolean) when
  (marketGapStep(marketStatus, identity, reviewed, browserIssue, redirected, proposed, reserved, related) is "verify-employer") implies
    (marketStatus is "eligible" and identity is "ready" and reviewed).

Check lawMarketGapRequiresProposedRead(marketStatus of string, identity of string, reviewed of boolean, browserIssue of boolean,
    redirected of boolean, proposed of boolean, reserved of boolean, related of boolean) when
  (marketGapStep(marketStatus, identity, reviewed, browserIssue, redirected, proposed, reserved, related) is "review-read") implies
    (proposed and not(reserved) and not(browserIssue) and not(redirected)).

Check lawMarketGapDistinguishesBrowserFailure(redirected of boolean, proposed of boolean, reserved of boolean, related of boolean) when
  marketGapStep("refresh", "refresh", false, true, redirected, proposed, reserved, related) is "repair-browser".
```

### Start a market run with reviewed browser results

A product or GPU sale uses one brief market, one audience and the operator's exact business terms and titles;
a job or recruiting goal uses job titles and optional skills. A browser agent gets only the approved search
terms and result format, never the whole brief, and a query, company name, snippet or board link proves no
claim.

A result is a public business name with its direct company page, or a published employer name with a supported
public board or posting link; names, slugs, domains and personal profiles are never guessed. Unsafe,
suppressed, ambiguous, repeated or excluded selections are rejected. A review covers up to ten company sites
or five distinct Greenhouse, Lever or Ashby boards, with EU Lever boards kept separate, and needs the same
product, audience, brief, mode, operator, UTC day and exact results. It creates a company selection in the
existing market run or proposes a job watch; only a separate authorized read inspects a real page or board.

```rules
Compute browserSourceKind(motion of string, titles of integer, terms of integer) returning string using
  if (titles is less than 1 or titles is greater than 8 or terms is less than 0 or terms is greater than 8) "hold"
  else if (motion is "job" or motion is "recruit") "boards"
  else if (salesMotion(motion) and terms is greater than 0) "companies"
  else "hold".

Check lawCompanySearchNeedsTerms(motion of string, titles of integer, terms of integer) when
  (browserSourceKind(motion, titles, terms) is "companies") implies
    (salesMotion(motion) and terms is greater than 0 and terms is at most 8 and titles is greater than 0 and titles is at most 8).

Compute browserHandoff(kind of string, count of integer, sameScope of boolean, submitted of boolean, named of boolean, exact of boolean) returning string using
  if (not(sameScope) or count is less than 1 or
      not((kind is "companies" and count is at most 10) or (kind is "boards" and count is at most 5))) "hold"
  else if (not(submitted or named)) "review"
  else if (submitted and named and exact) kind
  else "hold".

Check lawBrowserResultNeedsReview(kind of string, count of integer, sameScope of boolean, submitted of boolean, named of boolean, exact of boolean) when
  Set("companies", "boards").contains(browserHandoff(kind, count, sameScope, submitted, named, exact)) implies
    (sameScope and submitted and named and exact and count is greater than 0 and
      ((kind is "boards" and count is at most 5) or (kind is "companies" and count is at most 10))).

Check lawBrowserPreviewDoesNotRead(kind of string, count of integer, sameScope of boolean) when
  Set("hold", "review").contains(browserHandoff(kind, count, sameScope, false, false, false)).
```

### Classify company signals before proposing research

Classify each company signal, first match wins: excluded, missing, held, stale, conflicting, withdrawn,
negative, quiet, uncertain, recurring or new. A signal is new when a comparable earlier capture lacked it, and
recurring when it appeared before; repeats on one date establish no trend. Only new and recurring signals may
propose further research. Apply the shortlist's employer-domain checks before a handoff.

```rules
Compute signalFinding(sources of integer, held of boolean, stale of boolean, excluded of boolean, positive of boolean, contrary of boolean, withdrawn of boolean, comparable of boolean, repeated of boolean) returning string using
  if (excluded) "excluded"
  else if (sources is at most 0) "missing"
  else if (held) "held"
  else if (stale) "stale"
  else if (positive and (contrary or withdrawn)) "conflicting"
  else if (withdrawn) "withdrawn"
  else if (contrary) "negative"
  else if (not(positive)) "quiet"
  else if (not(comparable)) "uncertain"
  else if (repeated) "recurring"
  else "new".

Check signalResearch(finding of string) when finding is "new" or finding is "recurring".

Check lawSignalNeedsFreshSupport(sources of integer, held of boolean, stale of boolean, excluded of boolean, positive of boolean, contrary of boolean, withdrawn of boolean, comparable of boolean, repeated of boolean) when
  signalResearch(signalFinding(sources, held, stale, excluded, positive, contrary, withdrawn, comparable, repeated)) implies
    (sources is greater than 0 and positive and comparable and not(held or stale or excluded or contrary or withdrawn)).

Check lawNewSignalNeedsBaseline(comparable of boolean, repeated of boolean) when
  (signalFinding(1, false, false, false, true, false, false, comparable, repeated) is "new") is
    (comparable and not(repeated)).
```

### Bind a watched pitch to the current writer and topic

A story counts only from the publisher's own host, dated no later than its observation, and a beat needs a
signed byline and a matching topic. When press research has seen the article, select a signed byline and
matching topic on its current revision. Bind the publisher, feed, product, workspace mode, observation,
writer, headline, canonical URL and topic to the review. The named contact and outlet must match the selected
writer and publication. The cited headline still needs separate page evidence or an operator attestation.

Use a public feed in live mode. A public reading takes precedence over a supplied document. Hold conflicting,
unsigned or unmapped revisions, an article absent from a newer reading of its feed, and observations aged 30
days or more. Recheck when drafting, approving and reserving. Dropping the selection cannot clear a hold.
Preserve the independent editorial checks for a source outside the watch, including consent, suppression and
embargo.

```rules
Check pressSource(publisherHost of string, articleHost of string, dated of integer, observed of integer) when
  publisherHost is not "" and publisherHost is articleHost and dated is at least 0 and dated is at most observed.

Check lawNoForeignPressSource(publisherHost of string, articleHost of string, dated of integer, observed of integer) when
  (publisherHost is not articleHost) implies not(pressSource(publisherHost, articleHost, dated, observed)).

Check pressBeat(bylines of integer, matches of integer) when bylines is greater than 0 and matches is greater than 0.

Check lawNoInferredByline(matches of integer) when not(pressBeat(0, matches)).

Check lawNoUnmatchedBeat(bylines of integer) when not(pressBeat(bylines, 0)).

Check pressSelectionReady(known of boolean, selected of boolean, sameRevision of boolean, exact of boolean,
    simulated of boolean, publicFeed of boolean, seen of integer, nowAt of integer) when
  not(known or selected) or (known and selected and sameRevision and exact and (simulated or publicFeed)
    and freshObservation(seen, nowAt, 30 times dayMs)).

Check lawPressNeedsCurrentSelection(selected of boolean, sameRevision of boolean, exact of boolean, seen of integer, nowAt of integer) when
  pressSelectionReady(true, selected, sameRevision, exact, true, false, seen, nowAt)
    implies (selected and sameRevision and exact and seen is at most nowAt and nowAt minus seen is less than 30 times dayMs).

Check lawPressDocumentForRehearsalOnly(seen of integer, nowAt of integer) when
  not(pressSelectionReady(true, true, true, true, false, false, seen, nowAt)).

Check lawPressCannotInventSource(publicFeed of boolean, seen of integer, nowAt of integer) when
  not(pressSelectionReady(false, true, true, true, true, publicFeed, seen, nowAt)).

Check lawPressManualChecksRemain(seen of integer, nowAt of integer) when
  pressSelectionReady(false, false, false, false, false, false, seen, nowAt).
```

### Audit the product page and compare supplied revisions

A page's search preview is noindex, nosnippet, limited or unverified, first match wins. An answer is missing,
restricted, backed by an adjacent reference or left for review. Between two revisions a finding is introduced,
resolved, persistent or absent.

```rules
Compute discoveryPreview(excluded of boolean, withheld of boolean, limited of boolean) returning string using
  if (excluded) "noindex"
  else if (withheld) "nosnippet"
  else if (limited) "limited"
  else "unverified".

Compute discoveryAnswer(adjacent of boolean, restricted of boolean, linked of boolean) returning string using
  if (not(adjacent)) "missing"
  else if (restricted) "restricted"
  else if (linked) "reference-present"
  else "review-evidence".

Compute discoveryChange(prior of boolean, observed of boolean) returning string using
  if (prior and observed) "persistent"
  else if (prior) "resolved"
  else if (observed) "introduced"
  else "absent".

Check lawDiscoveryChangeNeedsPrior(observed of boolean) when
  discoveryChange(false, observed) is not "resolved" and discoveryChange(false, observed) is not "persistent".

Check lawDiscoveryExclusion(withheld of boolean, limited of boolean) when
  discoveryPreview(true, withheld, limited) is "noindex".

Check lawDiscoveryReference(adjacent of boolean, restricted of boolean, linked of boolean) when
  (discoveryAnswer(adjacent, restricted, linked) is "reference-present") implies
    (adjacent and not(restricted) and linked).
```

### Read the supplied robots policy for selected product pages

An operator supplies a complete, direct HTTP 200 text/plain observation of the current product origin's
/robots.txt, younger than 24 hours, confirms ownership and selects one to eight distinct canonical public
pages on that origin. Future observations, unsafe URLs and a research pause are refused, and stale or
unsupported input needs review. The audit returns positions, page fingerprints and line numbers, never paths
or directives.

It reads a bounded ASCII subset of RFC 9309: exact agent groups combine case-insensitively, wildcard groups
apply only without an exact group, paths match case-sensitively from the start with `*` and a final `$`, the
longer pattern in bytes wins and Allow wins a tie. Conflicting readings of a trailing wildcard hold, and no
matching rule differs from an explicit Allow. Search crawlers stay separate from model training,
user-triggered retrieval stays unverified, and no snapshot or match establishes publication, crawling,
indexing, ranking, training or citation.

```rules
Check robotsFresh(seen of integer, nowAt of integer) when freshObservation(seen, nowAt, dayMs).

Check lawRobotsNoStaleRead(seen of integer, nowAt of integer) when
  robotsFresh(seen, nowAt) implies (seen is at most nowAt and nowAt minus seen is less than dayMs).

Check robotsGroup(exact of boolean, wildcard of boolean, named of boolean) when exact or (wildcard and not(named)).

Check robotsPrefer(octets of integer, permit of boolean, prior of integer, priorPermit of boolean) when
  octets is greater than 0 and (octets is greater than prior or (octets is prior and permit and not(priorPermit))).

Compute robotsReading(fresh of boolean, supported of boolean, userFetch of boolean, matched of boolean, permit of boolean) returning string using
  if (userFetch) "unverified"
  else if (not(fresh) or not(supported)) "review"
  else if (not(matched)) "no-match"
  else if (permit) "allow"
  else "disallow".

Check lawRobotsSpecificGroup(wildcard of boolean) when not(robotsGroup(false, wildcard, true)).

Check lawRobotsLongerWins(octets of integer, prior of integer, permit of boolean, priorPermit of boolean) when
  (octets is greater than prior and prior is at least 0) implies robotsPrefer(octets, permit, prior, priorPermit).

Check lawRobotsEqualAllows(octets of integer) when
  octets is greater than 0 implies (robotsPrefer(octets, true, octets, false) and not(robotsPrefer(octets, false, octets, true))).

Check lawRobotsNeedsEvidence(fresh of boolean, supported of boolean, matched of boolean, permit of boolean) when
  (not(fresh) or not(supported)) implies (robotsReading(fresh, supported, false, matched, permit) is "review").

Check lawRobotsUserRequest(fresh of boolean, supported of boolean, matched of boolean, permit of boolean) when
  robotsReading(fresh, supported, true, matched, permit) is "unverified".
```

### Scout organizations from one selected public directory

Scout one source while the product is not paused: either a supplied document or one requested public read, on
an unchanged brief and without restricted content. An exclusion, suppression, sensitive link or conflict holds
a listing. A listing scores ten per matching description term and one per matching market. It scores zero if
held, below the minimum terms, missing a required market, or with more than eight of either. Keep at most
sixty companies. A person selects exact retained ones: up to ten for research or twenty for a market map.

```rules
Check scoutSource(document of boolean, requested of boolean, paused of boolean, stable of boolean, restricted of boolean) when
  (document is not requested) and mayInspect(not(document), requested, paused) and stable and not(restricted).

Check lawScoutSingleSource(document of boolean, requested of boolean, paused of boolean, stable of boolean, restricted of boolean) when
  scoutSource(document, requested, paused, stable, restricted) implies
    (document is not requested and not(paused) and stable and not(restricted)).

Check scoutHold(excluded of boolean, suppressed of boolean, sensitive of boolean, conflict of boolean) when
  excluded or suppressed or sensitive or conflict.

Check lawScoutNoSuppressedSite(excluded of boolean, sensitive of boolean, conflict of boolean) when
  scoutHold(excluded, true, sensitive, conflict).

Compute scoutScore(terms of integer, markets of integer, minimum of integer, needsMarket of boolean, blocked of boolean) returning integer using
  if (blocked or minimum is less than 1 or terms is less than minimum or terms is greater than 8 or markets is less than 0 or markets is greater than 8 or (needsMarket and markets is 0)) 0
  else 10 times terms plus markets.

Check lawScoutNeedsDescription(markets of integer, minimum of integer, needsMarket of boolean, blocked of boolean) when
  scoutScore(0, markets, minimum, needsMarket, blocked) is 0.

Check lawScoutHoldsDominate(terms of integer, markets of integer, minimum of integer, needsMarket of boolean) when
  scoutScore(terms, markets, minimum, needsMarket, true) is 0.

Check lawScoutScoreBound(terms of integer, markets of integer, minimum of integer, needsMarket of boolean, blocked of boolean) when
  scoutScore(terms, markets, minimum, needsMarket, blocked) is at least 0 and
    scoutScore(terms, markets, minimum, needsMarket, blocked) is at most 88.

Check scoutBatch(selected of integer, retained of integer, exact of boolean, research of boolean) when
  exact and selected is greater than 0 and selected is at most retained and retained is at most 60 and
    selected is at most (if (research) 10 else 20).

Check lawScoutRequiresSelection(retained of integer, exact of boolean, research of boolean) when
  not(scoutBatch(0, retained, exact, research)).

Check lawScoutBatchBound(selected of integer, retained of integer, exact of boolean, research of boolean) when
  scoutBatch(selected, retained, exact, research) implies
    (exact and selected is greater than 0 and selected is at most retained and retained is at most 60 and
      (if (research) selected is at most 10 else selected is at most 20)).
```

### Review upcoming events from one public calendar

Inspect supplied static HTML with an explicit observation time, always marked a simulation snapshot, or one
authorized anonymous public directory read anchored to its real capture time, under the directory's limits,
access checks, product exclusions and an unchanged brief. Links, page scripts, attendee and organizer details,
personal profiles and meeting links are never followed, run or returned, and nothing registers or creates
tasks.

A brief goal and one to eight distinct business phrases are required; a phrase matches whole within one
event's name or description, an optional exact brief market must match a published locality, region or
country, and organizing companies are checked against exclusions. Only starts in the requested 1 to 180 day
half-open window count: zoned timestamps compare as instants and all-day dates as calendar dates against the
observation's UTC date. The bounded list, ordered by start, carries the public event link, recorded start and
end, location type and coarse geography, published price range and currency when known, matched terms and an
untrusted source citation, plus the calendar URL, digest, input origin and structured-data position.

An occurrence is identified by its public URL or JSON-LD @id and its start; separate starts stay separate and
agreeing duplicates collapse. Cancellations, postponements and previousStartDate apply across changed URLs
before filtering, even from a private replacement, and conflicting, restricted, superseded or unavailable
occurrences are withheld while moved ones go to review. A link with a query or fragment can withhold an
occurrence at the same public path but is never returned, and a private room is never listed. Missing or mixed
prices stay unknown, a price ceiling needs an explicit free declaration or an upper bound in the selected
currency, and fees, conversions and zero are never inferred. An event is a research lead and implies no
availability, sponsorship, speaking or exhibitor space.

```rules
Check eventWindow(starts of integer, seen of integer, days of integer) when
  days is at least 1 and days is at most 180 and starts is at least seen and starts is less than seen plus days times dayMs.

Check lawEventWindowExcludesPast(starts of integer, seen of integer, days of integer) when
  eventWindow(starts, seen, days) implies (starts is at least seen and days is at least 1 and days is at most 180).

Check eventPrice(limited of boolean, comparable of boolean, high of integer, ceiling of integer) when
  not(limited) or (comparable and high is at least 0 and high is at most ceiling).

Check lawNoUnknownWithinCeiling(high of integer, ceiling of integer) when
  not(eventPrice(true, false, high, ceiling)).

Compute eventDisposition(matches of integer, inMarket of boolean, upcoming of boolean, affordable of boolean,
    held of boolean, changed of boolean) returning string using
  if (held or not(upcoming) or not(affordable) or not(inMarket) or matches is less than 1 or matches is greater than 8) "withheld"
  else if (changed) "review"
  else "candidate".

Check lawNoHeldEvent(matches of integer, inMarket of boolean, upcoming of boolean, affordable of boolean, changed of boolean) when
  eventDisposition(matches, inMarket, upcoming, affordable, true, changed) is "withheld".

Check lawNoChangedEventPromoted(matches of integer, inMarket of boolean, upcoming of boolean, affordable of boolean, held of boolean) when
  eventDisposition(matches, inMarket, upcoming, affordable, held, true) is not "candidate".
```

### Select one first-party contact route

A contact route must be named on the organization's own first-party page, and be neither restricted nor
stopped. A person may select only an exact, eligible choice from the latest fresh inspection on an active
brief.

```rules
Check organizationRoute(named of boolean, firstParty of boolean, restricted of boolean, stopped of boolean) when
  named and firstParty and not(restricted or stopped).

Check lawOrganizationRequiresEvidence(named of boolean, firstParty of boolean, restricted of boolean, stopped of boolean) when
  organizationRoute(named, firstParty, restricted, stopped) implies
    (named and firstParty and not(restricted) and not(stopped)).

Check organizationSelection(exact of boolean, latest of boolean, fresh of boolean, active of boolean, eligible of boolean) when
  exact and latest and fresh and active and eligible.

Check lawOrganizationRejectsStaleSelection(exact of boolean, active of boolean, eligible of boolean) when
  not(organizationSelection(exact, false, true, active, eligible)) and
    not(organizationSelection(exact, true, false, active, eligible)).

Check lawOrganizationRefusesStop(named of boolean, firstParty of boolean, exact of boolean, latest of boolean, fresh of boolean, active of boolean) when
  not(organizationSelection(exact, latest, fresh, active, organizationRoute(named, firstParty, false, true))).
```

## Story: Review an action before release

> As an owner, I want approval bound to one account, recipient,
> message, cost and product, even when several workers are active.

### Claim a reviewed action once and reconcile uncertainty

An exact draft is approved, then reserved once when policy allows. A reserved action whose receipt is lost
becomes uncertain. Evidence confirms a reserved or uncertain action. A draft or approved action can be
cancelled; a reserved or uncertain one only with verified non-delivery. Each action is attempted at most once.
Only an approved, reserved action can contact anyone; reminders, previews, reviews and exports grant nothing
else.

```rules
Choice Phase is one of Draft or Approved or Reserved or Uncertain or Confirmed or Cancelled.
Record Dispatch has phase of Phase, attempts of integer.
Value initial of Dispatch equals { phase set to Draft, attempts set to 0 }.

Check inFlight(phase of Phase) when phase is Reserved or phase is Uncertain.

Check canApprove(d of Dispatch, exact of boolean) when d.phase is Draft and exact.
Compute approve(d of Dispatch, exact of boolean) returning Dispatch using { copy of d, phase set to Approved }.

Check canReserve(d of Dispatch, allowed of boolean) when d.phase is Approved and allowed.
Compute reserve(d of Dispatch, allowed of boolean) returning Dispatch using { phase set to Reserved, attempts set to d.attempts plus 1 }.

Check canLoseReceipt(d of Dispatch) when d.phase is Reserved.
Compute loseReceipt(d of Dispatch) returning Dispatch using { copy of d, phase set to Uncertain }.

Check canConfirm(d of Dispatch, evidence of boolean) when evidence and inFlight(d.phase).
Compute confirm(d of Dispatch, evidence of boolean) returning Dispatch using { copy of d, phase set to Confirmed }.

Check canCancel(d of Dispatch, verified of boolean) when
  d.phase is Draft or d.phase is Approved or (verified and inFlight(d.phase)).
Compute cancel(d of Dispatch, verified of boolean) returning Dispatch using { copy of d, phase set to Cancelled }.

Check alwaysOneAttempt(d of Dispatch) when
  if (d.phase is Draft or d.phase is Approved) d.attempts is 0
  else if (d.phase is Cancelled) d.attempts is 0 or d.attempts is 1
  else d.attempts is 1.

Check stepNoRetry(before of Dispatch, after of Dispatch) when
  before.attempts is at most after.attempts and after.attempts is at most 1.

Check sometimesRecovered(d of Dispatch) when d.phase is Confirmed.
Check sometimesAmbiguous(d of Dispatch) when d.phase is Uncertain.
Value eval_witness_sometimesRecovered equals (("approve", true), ("reserve", true), "loseReceipt", ("confirm", true)).
```

### Record an approved message a person sent by hand

A person may send an approved email or publish an approved post from their own app, without a mail setup or a
handoff here. One record then moves it from approved to confirmed. It names the action, its exact fingerprint, the
account it went out from, the time it went out and the evidence. It counts like any other delivery: in the
results, in the comparison of the copy and in the wait before a second email. It records what already happened, so
a hold does not refuse it. A draft nobody approved, other wording, another sender, a time before the approval and
a time in the future are refused. Paid work keeps its own reconciliation.

```rules
Check sentByHand(phase of Phase, exact of boolean, sameSender of boolean, paid of boolean, approvedAt of integer, sentAt of integer, now of integer) when
  phase is Approved and exact and sameSender and not(paid) and approvedAt is at most sentAt and sentAt is at most now.
Check lawNothingUnapprovedIsRecordedAsSent(exact of boolean, sentAt of integer, now of integer) when
  not(sentByHand(Draft, exact, true, false, 0, sentAt, now)) and not(sentByHand(Cancelled, exact, true, false, 0, sentAt, now)).
Check lawHandSentCopyIsExact(sentAt of integer, now of integer) when
  not(sentByHand(Approved, false, true, false, 0, sentAt, now)) and not(sentByHand(Approved, true, false, false, 0, sentAt, now)).
Check lawASentTimeIsNeverInTheFuture(approvedAt of integer, now of integer) when
  not(sentByHand(Approved, true, true, false, approvedAt, now plus 1, now)).
```

### A reservation stays exclusive while the provider is running

Only the holder may settle an active attempt. Anyone else needs a review after its window expires.

```rules
Check mayReconcile(activeUntil of integer, now of integer, owns of boolean, reviewed of boolean) when
  owns or (reviewed and activeUntil is at most now).

Check lawActiveAttemptCannotBeCancelled(activeUntil of integer, now of integer, reviewed of boolean) when
  (activeUntil is greater than now) implies not(mayReconcile(activeUntil, now, false, reviewed)).
```

### Label each action's evidence

First match wins: Withheld once erased, Cancelled, Check provider history while reserved or uncertain,
Awaiting release until confirmed, Human attestation. Otherwise the source labels it: a Sent copy, a provider
receipt, operator evidence or unrecorded; in simulation a simulated copy, an emulated receipt or a browser
rehearsal. Only a social network service gives a receipt, trusted only when confirmed, unerased and not
promoted by metrics. Craigslist and Hacker News are never service channels.

```rules
Check socialReceiptTrusted(phase of Phase, receipt of boolean, erased of boolean, promoted of boolean) when
  phase is Confirmed and receipt and not(erased) and not(promoted).

Check lawNoHistoricalMetricsProof(phase of Phase, receipt of boolean, erased of boolean) when
  not(socialReceiptTrusted(phase, receipt, erased, true)).

Check lawProviderReceiptMustSurvive(phase of Phase, receipt of boolean, erased of boolean, promoted of boolean) when
  socialReceiptTrusted(phase, receipt, erased, promoted) implies (phase is Confirmed and receipt and not(erased)).

Check serviceChannel(network of string) when
  network is "x" or network is "instagram" or network is "facebook" or
  network is "bluesky" or network is "mastodon" or network is "youtube" or
  network is "tiktok" or network is "threads" or network is "linkedin" or
  network is "pinterest".

Compute confirmationOrigin(sentCopy of boolean, service of boolean, localBrowser of boolean) returning string using
  if (sentCopy) "sent"
  else if (service) "provider"
  else if (localBrowser) "emulator"
  else "operator".

Compute evidenceLabel(simulated of boolean, phase of Phase, erased of boolean, attestation of boolean, signal of string) returning string using
  if (erased) "Withheld"
  else if (phase is Cancelled) "Cancelled"
  else if (inFlight(phase)) "Check provider history"
  else if (phase is not Confirmed) "Awaiting release"
  else if (attestation) "Human attestation"
  else if (signal is "sent") (if (simulated) "Simulated Sent copy" else "Gmail Sent copy")
  else if (signal is "provider") (if (simulated) "Emulated receipt" else "Provider receipt")
  else if (signal is "emulator" and simulated) "Browser rehearsal"
  else if (signal is "operator") "Operator evidence"
  else "Source unrecorded".

Check lawNoAutomaticReadOnlyPost(network of string) when
  (network is "craigslist" or network is "hackernews") implies not(serviceChannel(network)).

Check lawExplicitReceiptSource(sentCopy of boolean, service of boolean, localBrowser of boolean) when
  (confirmationOrigin(sentCopy, service, localBrowser) is "provider") implies service.

Check lawSimulationStaysDistinct(phase of Phase, attestation of boolean, signal of string) when
  evidenceLabel(true, phase, false, attestation, signal) is not "Provider receipt" and
  evidenceLabel(true, phase, false, attestation, signal) is not "Gmail Sent copy".

Check lawReceiptNeedsConfirmation(phase of Phase, simulated of boolean, signal of string) when
  (evidenceLabel(simulated, phase, false, false, signal) is "Provider receipt") implies
    (phase is Confirmed and not(simulated) and signal is "provider").

Check lawRetainHumanMediaCredit(simulated of boolean, signal of string) when
  evidenceLabel(simulated, Confirmed, false, true, signal) is "Human attestation".
```

### Review a reserved packet in a private browser

A private browser review opens only for the exact, supervised reservation of a healthy account, with its one
attempt. A live manual reservation is distinct from an uncertain delivery. Copying and opening the publisher
wait until the operator finds no earlier submission and checks identity and rights. The publisher opens once
per view; the recipient, subject and body stay available to copy afterwards. Neither records a delivery. After
opening or a stop answer, the view shows the action ID and the command that records the outcome.

Each show, reopen, copy or handoff of a reserved reply rechecks the latest matched human message and competing
claims; later human evidence makes an older answer unavailable. Clear the private view on the next protected
interaction. A review failure never settles, retries or releases the reservation; verify provider history and
reconcile the original action separately.

```rules
Check reservedOnce(d of Dispatch) when d.phase is Reserved and d.attempts is 1.

Check handoffAvailable(d of Dispatch, exact of boolean, supervised of boolean, healthy of boolean) when
  reservedOnce(d) and exact and supervised and healthy.

Check manualReservation(d of Dispatch, live of boolean, manual of boolean) when live and manual and reservedOnce(d).

Check handoffProceed(inspection of string, identityChecked of boolean, rightsChecked of boolean, opened of boolean) when
  inspection is "absent" and identityChecked and rightsChecked and not(opened).

Check handoffCopy(inspection of string, identityChecked of boolean, rightsChecked of boolean) when
  inspection is "absent" and identityChecked and rightsChecked.

Check lawUncertainIsNotAManualReservation(d of Dispatch, live of boolean, manual of boolean) when
  (d.phase is Uncertain) implies not(manualReservation(d, live, manual)).

Check lawHandoffNeedsFreshInspection(inspection of string, opened of boolean) when
  handoffProceed(inspection, true, true, opened) implies (inspection is "absent" and not(opened)).

Check lawHandoffNeedsBothChecks(identityChecked of boolean, rightsChecked of boolean) when
  handoffProceed("absent", identityChecked, rightsChecked, false) implies (identityChecked and rightsChecked).

Check lawCopyNeedsAbsence(inspection of string, identityChecked of boolean, rightsChecked of boolean) when
  handoffCopy(inspection, identityChecked, rightsChecked) implies (inspection is "absent").

Check lawCopyNeedsBothChecks(inspection of string, identityChecked of boolean, rightsChecked of boolean) when
  handoffCopy(inspection, identityChecked, rightsChecked) implies (identityChecked and rightsChecked).
```

### Dispatch only within the product and contact limits

A campaign uses only an active account of its own, unpaused product. A stopped, banned or known minor contact
is never touched, and lockdown blocks all contact. A cold touch is sent only from 9:00 to 18:00 in the
recipient's time, at least 14 days after the last one, with fewer than 2 in 30 days and fewer than 2
unanswered, and carries no unsolicited link; follow-ups stop at 3 a day. Each touch also needs quota left
today, an unsuspended channel and a report risk of at most 24. On a link-free platform no touch carries an
unsolicited link. Craigslist never gets automated outbound.

```rules
Check underCap(used of integer, cap of integer) when used is at least 0 and used is less than cap.

Check roomFor(used of integer, amount of integer, cap of integer) when used plus amount is at most cap.

Check outreachSendable(contactSafe of boolean, sentToday of integer, dailyOutreachCap of integer) when
  contactSafe and underCap(sentToday, dailyOutreachCap).

Value coldCooldownDays of integer equals 14.
Value maxColdTouches30d of integer equals 2.
Value maxUnansweredCold of integer equals 2.
Value maxFollowUpsPerDay of integer equals 3.

Check contactSafetyEligible(isStopped of boolean, isBanned of boolean, isKnownMinor of boolean, lockdown of boolean) when
  not(isStopped) and not(isBanned) and not(isKnownMinor) and not(lockdown).

Check lawKnownMinorNeverContacted(isStopped of boolean, isBanned of boolean, lockdown of boolean) when
  not(contactSafetyEligible(isStopped, isBanned, true, lockdown)).

Check lawStoppedNeverContacted(isBanned of boolean, isKnownMinor of boolean, lockdown of boolean) when
  not(contactSafetyEligible(true, isBanned, isKnownMinor, lockdown)).

Check contactCooldownAllowed(isCold of boolean, isQuietHours of boolean, daysSinceCold of integer, coldTouches30d of integer,
    unansweredCold of integer, followUpsToday of integer) when
  if (isCold) (
    not(isQuietHours)
      and daysSinceCold is at least coldCooldownDays
      and underCap(coldTouches30d, maxColdTouches30d)
      and underCap(unansweredCold, maxUnansweredCold)
  ) else underCap(followUpsToday, maxFollowUpsPerDay).

Check lawColdCooldownBlocksEarlyTouch(isQuietHours of boolean, daysSinceCold of integer, coldTouches30d of integer,
    unansweredCold of integer, followUpsToday of integer) when
  (daysSinceCold is less than coldCooldownDays) implies not(contactCooldownAllowed(
    true, isQuietHours, daysSinceCold, coldTouches30d, unansweredCold, followUpsToday
  )).

Check lawUnansweredStreakStopsCold(isQuietHours of boolean, daysSinceCold of integer, coldTouches30d of integer,
    unansweredCold of integer, followUpsToday of integer) when
  (unansweredCold is at least maxUnansweredCold) implies not(contactCooldownAllowed(
    true, isQuietHours, daysSinceCold, coldTouches30d, unansweredCold, followUpsToday
  )).

Check lawBannedOrLockdownNeverContacted(isStopped of boolean, isKnownMinor of boolean) when
  not(contactSafetyEligible(isStopped, true, isKnownMinor, false))
    and not(contactSafetyEligible(isStopped, false, isKnownMinor, true)).

Check lawQuietHoursBlocksCold(daysSinceCold of integer, coldTouches30d of integer, unansweredCold of integer,
    followUpsToday of integer) when
  not(contactCooldownAllowed(true, true, daysSinceCold, coldTouches30d, unansweredCold, followUpsToday)).

Check lawFollowUpCapStopsFollowUps(isQuietHours of boolean, daysSinceCold of integer, coldTouches30d of integer,
    unansweredCold of integer, followUpsToday of integer) when
  (followUpsToday is at least maxFollowUpsPerDay) implies not(contactCooldownAllowed(
    false, isQuietHours, daysSinceCold, coldTouches30d, unansweredCold, followUpsToday
  )).

Value daysSinceColdValues equals Set(-1, 0, 7, 13, 14, 30).
Value coldTouches30dValues equals Set(-1, 0, 1, 2).
Value unansweredColdValues equals Set(-1, 0, 1, 2).
Value followUpsTodayValues equals Set(-1, 0, 2, 3).

Value maxPlatformReportRisk of integer equals 24.

Check platformTouchDispatchable(sentToday of integer, effectiveDailyCap of integer, reportRiskScore of integer,
    hasUnsolicitedUrl of boolean, requiresLinkFree of boolean, contactSafe of boolean, cooldownAllowed of boolean,
    channelSuspended of boolean) when
  outreachSendable(contactSafe, sentToday, effectiveDailyCap) and not(channelSuspended) and cooldownAllowed
    and reportRiskScore is at least 0 and reportRiskScore is at most maxPlatformReportRisk
    and (not(requiresLinkFree) or not(hasUnsolicitedUrl)).

Check lawHighReportRiskOrSuspendedBlocked(sentToday of integer, effectiveDailyCap of integer, reportRiskScore of integer,
    hasUnsolicitedUrl of boolean, requiresLinkFree of boolean, contactSafe of boolean, cooldownAllowed of boolean,
    channelSuspended of boolean) when
  (channelSuspended or reportRiskScore is greater than maxPlatformReportRisk or (requiresLinkFree and hasUnsolicitedUrl))
    implies not(platformTouchDispatchable(
      sentToday, effectiveDailyCap, reportRiskScore,
      hasUnsolicitedUrl, requiresLinkFree, contactSafe, cooldownAllowed, channelSuspended
    )).

Value effectiveDailyCapValues equals Set(0, 2, 8).
Value reportRiskScoreValues equals Set(-1, 0, 24, 25, 50).

Check sameAccount(product of string, owner of string, active of boolean, paused of boolean) when
  product is not "" and product is owner and active and not(paused).

Check lawNoCrossProductDispatch(product of string, owner of string, active of boolean, paused of boolean) when
  sameAccount(product, owner, active, paused) implies product is owner.

Check touchAllowed(stopped of boolean, banned of boolean, minor of boolean, paused of boolean, cold of boolean, localHour of integer,
  daysSince of integer, touches of integer, unanswered of integer, today of integer, count of integer, cap of integer, risk of integer, link of boolean, suspended of boolean) when
  platformTouchDispatchable(count, cap, risk, link, cold,
    contactSafetyEligible(stopped, banned, minor, paused),
    contactCooldownAllowed(cold, localHour is less than 9 or localHour is at least 18, daysSince, touches, unanswered, today), suspended).

Check lawNoStoppedTouch(cold of boolean, localHour of integer, daysSince of integer, touches of integer, unanswered of integer, today of integer, count of integer, cap of integer, risk of integer) when
  not(touchAllowed(true, false, false, false, cold, localHour, daysSince, touches, unanswered, today, count, cap, risk, false, false)).

Check craigslistOutboundAllowed(isCraigslistChannel of boolean, isAutomatedOutbound of boolean) when
  not(isCraigslistChannel and isAutomatedOutbound).

Check lawCraigslistNeverSendsAutomatedOutbound(isAutomatedOutbound of boolean) when
  isAutomatedOutbound implies not(craigslistOutboundAllowed(true, isAutomatedOutbound)).
```

### Permission covers one route and a stated purpose

Live outreach needs a permission review for this person, and brief exclusions always apply. Permission covers
its own route and purpose while active. SMS and WhatsApp also need consent, even after an introduction.

```rules
Check eligiblePermission(simulated of boolean, reviewed of boolean, excluded of boolean) when
  not(excluded) and (simulated or reviewed).

Check lawCheckLivePermission(excluded of boolean) when not(eligiblePermission(false, false, excluded)).

Check permittedRoute(sameRoute of boolean, samePurpose of boolean, active of boolean, mobile of boolean, consent of boolean) when
  sameRoute and samePurpose and active and (not(mobile) or consent).

Check lawNoMobileThroughIntroduction(sameRoute of boolean, samePurpose of boolean, active of boolean) when
  not(permittedRoute(sameRoute, samePurpose, active, true, false)).
```

### Recovery is read-only on the product's own healthy account

Recovering replies, receipts, sent mail or a pending publication, even during a pause, only reads the provider
and needs the product's own healthy account. A pending publication is recovered only once it holds no
unexpired reservation; settling still follows "A reservation stays exclusive while the provider is running".
Only a reply from the single verified recipient on the bound thread counts as a response, never a copy or
Reply-To address; bulk mail is left unread.

```rules
Check mayRecover(owner of boolean, healthy of boolean, readOnly of boolean) when owner and healthy and readOnly.

Check lawNoWriteThroughRecovery(owner of boolean, healthy of boolean) when not(mayRecover(owner, healthy, false)).

Check recoverSocial(pending of boolean, reserved of boolean, untilAt of integer, at of integer) when
  pending and (not(reserved) or mayReconcile(untilAt, at, false, true)).

Check lawActiveSocialClaimHolds(untilAt of integer, at of integer) when
  (untilAt is greater than at) implies not(recoverSocial(true, true, untilAt, at)).
```

### Release one expected email with verified consent

A direct send needs approval of the exact packet, the operator's confirmation that it is expected, active
opt-in, a permission review, an allowlisted recipient and the current revision. It is confirmed only by a
unique Gmail Sent copy of the same packet, found through the provider's acknowledgement or the original
Message-ID, and a saved draft only by sent evidence that differs from the draft and local message identifiers.

The email is new, unscheduled plain text from the enrolled address, with a clear sender, postal address and
STOP instructions, and never sent by schedule, agent or batch. The submission is never retried: a lost or
ambiguous outcome stays charged and uncertain. A Sent copy does not prove delivery.

```rules
Check directMail(approved of boolean, exact of boolean, expected of boolean, consent of boolean,
  reviewed of boolean, listed of boolean, currentRevision of boolean) when
  approved and exact and expected and consent and reviewed and listed and currentRevision.

Check lawDirectMailNeedsConsent(approved of boolean, exact of boolean, expected of boolean,
  reviewed of boolean, listed of boolean, currentRevision of boolean) when
  not(directMail(approved, exact, expected, false, reviewed, listed, currentRevision)).

Check sentMail(acknowledged of boolean, originalId of boolean, sent of boolean, unique of boolean, samePacket of boolean) when
  (acknowledged or originalId) and sent and unique and samePacket.

Check lawSentMailNeedsEvidence(acknowledged of boolean, originalId of boolean, sent of boolean, unique of boolean, samePacket of boolean) when
  sentMail(acknowledged, originalId, sent, unique, samePacket) implies
    ((acknowledged or originalId) and sent and unique and samePacket).

Check distinctSentProof(confirmed of boolean, evidence of string, draftId of string, draftMessage of string, localMessage of string) when
  not(confirmed) or (evidence is not "" and evidence is not draftId and evidence is not draftMessage and evidence is not localMessage).

Check lawDraftIsNeverProof(draftId of string, draftMessage of string, localMessage of string) when
  not(distinctSentProof(true, draftId, draftId, draftMessage, localMessage)).
```

### Honor one-click unsubscribe on a reviewed email

An operator registers a product, one email sender and one campaign in an existing workspace. The product
supplies the HTTPS origin, and the registration records the operator's dated evidence that the first-party
endpoint is ready and the outbound signer covers both list headers; provider confirmation still needs an
independent check. The random signing material stays private to the registration, repeating it changes
nothing, and new evidence keeps the opt-out path for mail already submitted.

A registered campaign needs an active email opt-in for the exact campaign, a permission review, a sender that
allows links and the current origin and sender. One recipient-specific opaque URL is bound to the product,
account, campaign, recipient route, message and mode, placed in the reviewed text and sent in both headers,
`List-Unsubscribe: <URL>` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`, which are verified on the
sole Sent anchor and later inbox reads and never appear on a draft file, generic handoff, reply or
unregistered send. The usual one-message release and recovery checks apply, a changed registration invalidates
outstanding approvals, and the URL and signing material stay out of reports, with quoted links masked in
replies.

The first-party collector accepts the exact path without query or fragment. GET shows a page naming the
product before opt-out and a confirmation after, without changing state; behind a trusted proxy the form may send its
first-party origin as referrer, never the token. Only an exact one-click POST of a single field, URL-encoded
or multipart, for a submitted message suppresses its recipient; cross-site submissions, extra fields and
oversized bodies are rejected, with no redirect, measurement, tracking grant, cookie or login. Every refusal
shows the same page: the link did not work, and replying STOP ends the emails. It names no sender and never
says whether a record exists. Opt-outs keep working through a pause, lost analytics consent or a sender change,
suppress aliases across products and purge cached matches in one transaction, and count once against the
originating message. Replays succeed without writing, no reply or delivery is inferred, and erasure removes the
token binding but keeps the block.

```rules
Check listMailAllowed(scoped of boolean, reviewed of boolean, linksAllowed of boolean,
    sameSender of boolean, sameSite of boolean, emailMessage of boolean) when
  scoped and reviewed and linksAllowed and sameSender and sameSite and emailMessage.

Check listRelease(registered of boolean, linked of boolean, exact of boolean, gmail of boolean) when
  (registered or linked) implies (registered and linked and exact and gmail).

Check unsubscribeAllowed(posted of boolean, bound of boolean, submitted of boolean, recorded of boolean) when
  posted and bound and submitted and not(recorded).

Check lawListMailNeedsConsent(scoped of boolean, reviewed of boolean, linksAllowed of boolean, sameSender of boolean, sameSite of boolean, emailMessage of boolean) when
  listMailAllowed(scoped, reviewed, linksAllowed, sameSender, sameSite, emailMessage)
    implies (scoped and reviewed and linksAllowed and sameSender and sameSite and emailMessage).

Check lawListCannotDropHeaders(registered of boolean, linked of boolean, exact of boolean, gmail of boolean) when
  ((registered or linked) and listRelease(registered, linked, exact, gmail))
    implies (registered and linked and exact and gmail).

Check lawUnsubscribeRequiresPost(posted of boolean, bound of boolean, submitted of boolean, recorded of boolean) when
  unsubscribeAllowed(posted, bound, submitted, recorded)
    implies (posted and bound and submitted and not(recorded)).

Check lawUnsubscribeGetAndReplayAreReadOnly(bound of boolean, submitted of boolean) when
  not(unsubscribeAllowed(false, bound, submitted, false)) and
    not(unsubscribeAllowed(true, bound, submitted, true)).

Check lawSubmittedOptOutTakesEffect(recorded of boolean) when
  unsubscribeAllowed(true, true, true, recorded) is equal to not(recorded).
```

### Check the current placement before suggesting release

A pending placement expires once its deadline passes and is held when it no longer matches the approved
packet. Only a current placement may be suggested for release.

```rules
Compute placementReadiness(timed of boolean, deadline of integer, nowAt of integer, exact of boolean) returning string using
  if (timed and nowAt is at least deadline) "placement-expired"
  else if (not(exact)) "placement-held"
  else "current".

Check lawExpiredPlacementHeld(deadline of integer, nowAt of integer, exact of boolean) when
  nowAt is at least deadline implies placementReadiness(true, deadline, nowAt, exact) is "placement-expired".

Check lawChangedPlacementHeld(timed of boolean, deadline of integer, nowAt of integer) when
  placementReadiness(timed, deadline, nowAt, false) is not "current".
```

### An operator reviews each expected email before local Gmail sends it

Only outbound email the recipient expects qualifies. pending → opening → review → sent; opening → uncertain,
or back to pending after five minutes; uncertain → pending or discarded once its partial draft is discarded;
pending or review → discarded. Only an operator-confirmed review is sent. A Gmail draft handoff follows it:
its claim is opening, its saved draft review and its reconciliation sent or discarded.

```rules
Kind GmailReviewState means
  case GmailPending
  case GmailOpening
  case GmailReview
  case GmailUncertain
  case GmailSent
  case GmailDiscarded.

Value gmailOpeningRecoveryMinutes of integer equals 5.

Check gmailDraftEligible(isEmail of boolean, isOutbound of boolean, expectedOperational of boolean) when
  isEmail and isOutbound and expectedOperational.

Check gmailReviewTransitionAllowed(fromState of GmailReviewState, toState of GmailReviewState,
    draftVerified of boolean, recoveryElapsed of boolean, partialDiscarded of boolean, operatorConfirmedSend of boolean) when
  if (fromState is GmailPending and toState is GmailOpening) true
  else if (fromState is GmailOpening and toState is GmailReview) draftVerified
  else if (fromState is GmailOpening and toState is GmailUncertain) true
  else if (fromState is GmailOpening and toState is GmailPending) recoveryElapsed
  else if (fromState is GmailUncertain and toState is GmailPending) partialDiscarded
  else if (fromState is GmailReview and toState is GmailSent) operatorConfirmedSend
  else if (fromState is GmailPending and toState is GmailDiscarded) true
  else if (fromState is GmailReview and toState is GmailDiscarded) true
  else if (fromState is GmailUncertain and toState is GmailDiscarded) partialDiscarded
  else false.

Check lawUnconfirmedEmailCannotUseGmail(isEmail of boolean, isOutbound of boolean) when
  not(gmailDraftEligible(isEmail, isOutbound, false)).

Check lawGmailSendRequiresReviewAndConfirmation(fromState of GmailReviewState, draftVerified of boolean,
    recoveryElapsed of boolean, partialDiscarded of boolean, operatorConfirmedSend of boolean) when
  gmailReviewTransitionAllowed(
    fromState, GmailSent, draftVerified, recoveryElapsed, partialDiscarded, operatorConfirmedSend
  ) implies (fromState is GmailReview and operatorConfirmedSend).

Check lawUncertainDraftRequiresDiscardBeforeRetry(draftVerified of boolean, recoveryElapsed of boolean,
    operatorConfirmedSend of boolean) when
  not(gmailReviewTransitionAllowed(
    GmailUncertain, GmailPending, draftVerified, recoveryElapsed, false, operatorConfirmedSend
  )).
```

### Local Gmail stops on takeover, a missing account, an allowlist miss or a spent cap

A draft or send needs a configured account, no takeover, a safe contact and a passing leak check. A send also
needs sending enabled, quota left today and, under allowlist-only, a listed recipient.

```rules
Check localGmailDispatchable(isSendMode of boolean, sendEnabled of boolean, accountConfigured of boolean,
    needsTakeover of boolean, allowlistOnly of boolean, recipientAllowlisted of boolean, contactSafe of boolean,
    leakCheckPass of boolean, gmailSentToday of integer, gmailDailyCap of integer) when
  accountConfigured
    and not(needsTakeover)
    and contactSafe
    and leakCheckPass
    and gmailSentToday is at least 0
    and gmailDailyCap is at least 0
    and (not(isSendMode) or (
      sendEnabled
        and gmailSentToday is less than gmailDailyCap
        and (not(allowlistOnly) or recipientAllowlisted)
    )).

Check lawLocalGmailTakeoverBlocksDispatch(isSendMode of boolean, sendEnabled of boolean, accountConfigured of boolean,
    allowlistOnly of boolean, recipientAllowlisted of boolean, contactSafe of boolean, leakCheckPass of boolean,
    gmailSentToday of integer, gmailDailyCap of integer) when
  not(localGmailDispatchable(
    isSendMode, sendEnabled, accountConfigured, true,
    allowlistOnly, recipientAllowlisted, contactSafe, leakCheckPass,
    gmailSentToday, gmailDailyCap
  )).

Check lawLocalGmailMissingAccountBlocksDispatch(isSendMode of boolean, sendEnabled of boolean, needsTakeover of boolean,
    allowlistOnly of boolean, recipientAllowlisted of boolean, contactSafe of boolean, leakCheckPass of boolean,
    gmailSentToday of integer, gmailDailyCap of integer) when
  not(localGmailDispatchable(
    isSendMode, sendEnabled, false, needsTakeover,
    allowlistOnly, recipientAllowlisted, contactSafe, leakCheckPass,
    gmailSentToday, gmailDailyCap
  )).

Check lawLocalGmailAllowlistBlocksUnlistedSend(sendEnabled of boolean, accountConfigured of boolean,
    needsTakeover of boolean, contactSafe of boolean, leakCheckPass of boolean, gmailSentToday of integer, gmailDailyCap of integer) when
  not(localGmailDispatchable(
    true, sendEnabled, accountConfigured, needsTakeover,
    true, false, contactSafe, leakCheckPass,
    gmailSentToday, gmailDailyCap
  )).

Check lawLocalGmailCapBlocksSend(sendEnabled of boolean, accountConfigured of boolean, needsTakeover of boolean,
    allowlistOnly of boolean, recipientAllowlisted of boolean, contactSafe of boolean, leakCheckPass of boolean,
    gmailSentToday of integer, gmailDailyCap of integer) when
  (gmailSentToday is at least gmailDailyCap) implies not(localGmailDispatchable(
    true, sendEnabled, accountConfigured, needsTakeover,
    allowlistOnly, recipientAllowlisted, contactSafe, leakCheckPass,
    gmailSentToday, gmailDailyCap
  )).

Value gmailSentTodayValues equals Set(-1, 0, 4, 5, 50).
Value gmailDailyCapValues equals Set(0, 5, 15, 50).
```

### Each product's Gmail runs in its own signed-in browser profile

An email account set to the browser keeps its own browser profile, which only the owner signs in to. Its sender
is the exact address Gmail shows. Before each draft or send, Gmail in that profile must show exactly one
signed-in account whose address is the account's sender, and any From address in the message must be that sender
too; otherwise nothing is written and the account is not held, since a wrong sign-in is not a takeover. Every
email names its product and is saved as a Gmail draft first; no other release path accepts it. Only the approving
reviewer's confirmation sends it, only when the saved draft still shows the reviewed recipient, subject and body,
and only if the account, brief, permission, opt-outs, quiet hours, cooldown and daily caps allow it at that
moment. The send, not the draft, starts the recipient's cooldown.

A send whose Sent copy was never verified stays uncertain. The approving reviewer can look for that copy again;
it counts only when its sender, recipient, subject and body match, and looking never sends.

```rules
Check browserMailWritable(signedInAccounts of integer, senderSignedIn of boolean, fromSender of boolean, isSend of boolean,
    draftSaved of boolean, draftUnchanged of boolean, reviewerConfirmed of boolean, stillAllowed of boolean) when
  signedInAccounts is 1 and senderSignedIn and fromSender
    and (not(isSend) or (draftSaved and draftUnchanged and reviewerConfirmed and stillAllowed)).

Check browserSignInHolds(signedInAccounts of integer, senderSignedIn of boolean) when false.

Check browserSentCounts(senderMatches of boolean, recipientMatches of boolean, contentMatches of boolean) when
  senderMatches and recipientMatches and contentMatches.

Check lawWrongBrowserAccountNeverWrites(signedInAccounts of integer, fromSender of boolean, isSend of boolean, draftSaved of boolean,
    draftUnchanged of boolean, reviewerConfirmed of boolean, stillAllowed of boolean) when
  not(browserMailWritable(signedInAccounts, false, fromSender, isSend, draftSaved, draftUnchanged, reviewerConfirmed, stillAllowed))
    and not(browserSignInHolds(signedInAccounts, false)).

Check lawSecondBrowserAccountNeverWrites(senderSignedIn of boolean, fromSender of boolean, isSend of boolean, draftSaved of boolean,
    draftUnchanged of boolean, reviewerConfirmed of boolean, stillAllowed of boolean) when
  not(browserMailWritable(2, senderSignedIn, fromSender, isSend, draftSaved, draftUnchanged, reviewerConfirmed, stillAllowed)).

Check lawOtherFromAddressNeverWrites(signedInAccounts of integer, senderSignedIn of boolean, isSend of boolean, draftSaved of boolean,
    draftUnchanged of boolean, reviewerConfirmed of boolean, stillAllowed of boolean) when
  not(browserMailWritable(signedInAccounts, senderSignedIn, false, isSend, draftSaved, draftUnchanged, reviewerConfirmed, stillAllowed)).

Check lawBrowserSendNeedsTheReviewedDraft(signedInAccounts of integer, senderSignedIn of boolean, fromSender of boolean,
    draftSaved of boolean, draftUnchanged of boolean, reviewerConfirmed of boolean, stillAllowed of boolean) when
  browserMailWritable(signedInAccounts, senderSignedIn, fromSender, true, draftSaved, draftUnchanged, reviewerConfirmed, stillAllowed)
    implies (draftSaved and draftUnchanged and reviewerConfirmed and stillAllowed).

Check lawBrowserSentNeedsAnExactCopy(senderMatches of boolean, recipientMatches of boolean, contentMatches of boolean) when
  browserSentCounts(senderMatches, recipientMatches, contentMatches) implies
    (senderMatches and recipientMatches and contentMatches).

Value signedInAccountsValues equals Set(0, 1, 2).
```

## Story: Attribute replies and honor opt-outs

> As a recipient, I want a refusal to stop contact even if a second agent
> knows me by another handle.

### Suppression follows the recipient across products and channels

Positive, neutral, objecting, declining, stopping and reporting replies count as human responses;
autoresponders and delivery notices do not. A stop, decline, abuse report, known minor or hard bounce
suppresses the recipient on every linked route. Forgetting a contact erases its personal fields, comments,
qualification details, allowlist addresses and mail bindings but keeps suppression hashes and quota history. It
covers one record and names every other record of the same person, in any product; a
later poll or import cannot restore erased data.

```rules
Check suppress(kind of string) when
  kind is "stop" or kind is "decline" or kind is "report" or kind is "minor" or kind is "bounce".

Check humanReply(kind of string) when
  kind is "positive" or kind is "neutral" or kind is "objection" or kind is "decline" or kind is "stop" or kind is "report".

Check lawStopAlwaysSuppresses(kind of string) when (kind is "stop") implies suppress(kind).
```

Opt-outs pulled from another system with a shared key can be matched to a person only with that key. A ledger that
holds any refuses every message to a contact, from every product, while the key is not set.

```rules
Check keyedStopsReadable(keyed of boolean, hasKey of boolean) when not(keyed) or hasKey.

Check lawUnreadableStopsHoldOutreach(keyed of boolean, hasKey of boolean) when
  (keyed and not(hasKey)) implies not(keyedStopsReadable(keyed, hasKey)).
```

On LinkedIn an explicitly declined invitation refuses further outreach: suppress the recipient and all linked
routes, including pending handoffs. Courtesy words do not undo it; negation, quoted words and questions are
not declines.

Keep a minor disclosure as the primary safety reason across linked routes. A minor never earns human response
credit. If the same matched message also contains an explicit STOP or spam report, retain only a separate flag
for that signal. Count the recipient once in the campaign and the operator agenda. Age alone, held messages
and disputed evidence give no campaign opt-out attribution. Keep suppression after a dispute or erasure.

```rules
Check replyOptOut(kind of string, secondary of boolean, matched of boolean, held of boolean) when
  matched and not(held) and
    (kind is "stop" or kind is "report" or (kind is "minor" and secondary)).

Check lawMinorSafetyIsSeparate(secondary of boolean) when
  not(humanReply("minor")) and (replyOptOut("minor", secondary, true, false) is secondary).

Check lawNoAmbiguousOptOut(kind of string, secondary of boolean, matched of boolean, held of boolean) when
  (held or not(matched)) implies not(replyOptOut(kind, secondary, matched, held)).
```

### Keep copied threads and activity in one inbox

A person or their agent can copy threads from email and social accounts into the project's inbox, with a status,
a priority and a suggested reply. The suggestion is only a draft: nothing here sends. The same thread is saved
once. A thread from a known person appears in that person's conversation, and any thread or message from someone
holds a first email to them. A copied message that was already sent to someone counts as contact with them, once.

Marking a thread STOP records the opt-out only when a named person confirms it and the sender has an address, a
handle or a company site to stop. Until then the thread asks for that confirmation and outreach stays on hold. A thread marked STOP whose sender has
none of these is counted too, and the next step names the sender so that a person can find them. In a project
without segments, a new message is refused to someone a copied message already reached or whose copied conversation
is open. A company that asked not to be contacted is refused in every project, unless the person there gave their own
consent.
Changing the thread later never lifts a recorded stop. The project's own accounts are never stopped. Passwords, tokens and cookies are refused before anything
is saved, and forgetting a person erases their threads and activity in every project.

Archiving a thread as resolved closes it without an opt-out. Copying a mailbox again keeps the status a person chose
until a newer message arrives, and never reopens a thread marked STOP. An account whose last copy is over six hours
old, or that was never copied, is listed as stale.

```rules
Check threadWaits(status of string) when status is "needs_reply" or status is "open" or status is "hot_update".
Check threadStop(status of string, confirmed of boolean, reachable of boolean, own of boolean) when
  status is "closed_stop" and confirmed and reachable and not(own).
Check threadKept(status of string, newer of boolean) when
  status is "closed_stop" or ((status is "seen" or status is "waiting_on_them" or status is "resolved") and not(newer)).
Value activityFreshMs of integer equals 21600000.
Check activityStale(expected of boolean, copied of boolean, age of integer) when
  (copied and age is greater than activityFreshMs) or (expected and not(copied)).
Check stopStays(stopped of boolean, recorded of boolean) when stopped or recorded.
Check copiedContact(outgoing of boolean, draft of boolean, recorded of boolean) when outgoing and not(draft) and not(recorded).
Check lawStopNeedsConfirmation(status of string, reachable of boolean) when not(threadStop(status, false, reachable, false)).
Check lawReopeningKeepsTheStop(status of string, reachable of boolean) when stopStays(true, threadStop(status, false, reachable, false)).
Check lawStoppedThreadNeverWaits(status of string, confirmed of boolean, reachable of boolean) when
  threadStop(status, confirmed, reachable, false) implies not(threadWaits(status)).
Check lawOwnAccountIsNeverStopped(status of string, confirmed of boolean, reachable of boolean) when
  not(threadStop(status, confirmed, reachable, true)).
Check lawArchivingIsNotAStop(confirmed of boolean, reachable of boolean) when not(threadStop("resolved", confirmed, reachable, false)).
Check lawCopyingNeverReopensAStop(newer of boolean) when threadKept("closed_stop", newer).
Check lawNewerMessageReopensAThread(status of string) when threadKept(status, true) implies (status is "closed_stop").
Check lawCopiedMessageCountsOnce(outgoing of boolean, draft of boolean) when not(copiedContact(outgoing, draft, true)).
```

### Count a copied message once

Each copied message matches at most one message on record to the same person, sent within two days of it. Two copied
messages to one person are two contacts. An agent cannot change the date of a copied message that was sent, because
the next email waits for that date.

```rules
Check copyMatches(taken of boolean, apart of integer) when not(taken) and apart is less than 172800000.
Check lawOneCopyPerMessage(apart of integer) when not(copyMatches(true, apart)).
```

### Mark an address bounced from a copied notice

A copied delivery notice that names an address on record marks that address as bounced. It counts once in the
person's history, in the scorecard and toward the two bounces that hold a company. A notice that names nobody on
record asks a person which email failed.

```rules
Check noticeBounces(failed of boolean, known of boolean, counted of boolean) when failed and known and not(counted).
Check lawBounceCountsOnce(failed of boolean, known of boolean) when not(noticeBounces(failed, known, true)).
Check lawUnknownAddressIsNotBounced(failed of boolean, counted of boolean) when not(noticeBounces(failed, false, counted)).
```

### Erase a person from every saved record

Forgetting a person takes a contact ID, or an address or handle when the person was never saved as a contact. It covers
every project and stops all of that person's known routes for good.

| What the ledger keeps about people | How long | After the person is forgotten |
| --- | --- | --- |
| Contacts, buyers, permissions, qualification, next steps, comments, meetings | Until forgotten | Erased |
| Messages written or sent to them | Until forgotten | Text and address withheld, the count and date stay |
| Looked-up addresses | 30 days without a saved contact, else until forgotten | Erased, a closed address keeps an unnamed mark |
| Copied inbox threads and account activity | Until removed or forgotten | Theirs erased, other people's kept without the name |
| Demand, answer-engine, copy and sending results | Until forgotten | Kept without the name |
| Rows from an earlier version: enrichment, company waves, warm touches, site actions, signals, content, wins, the account list, company dossiers, import receipts | Until forgotten | Erased, a company wave keeps other people's slots |
| Stops | For good | Kept as digests |

A row about someone else is never erased, because it can be the only proof of contact with them or of their stop. The
project's own accounts are not people to forget. One first name is not enough, since it would erase other people.

```rules
Compute forgottenRow(mentioned of boolean, theirs of boolean) returning string using
  if (not(mentioned)) "keep" else if (theirs) "erase" else "redact".
Check lawNoRowKeepsAForgottenName(theirs of boolean) when forgottenRow(true, theirs) is not "keep".
Check lawAnotherPersonsRowStays(mentioned of boolean) when forgottenRow(mentioned, false) is not "erase".
```

### Honor prior opt-outs before importing contacts

Before a list comes into a workspace, an owner can map existing refusals to individual email addresses,
international phone numbers or supported social handles; a foreign phone hash alone identifies no route. The
import needs a private file, the export digest, the selected product and mode, owner confirmation and 1 to 500
rows, and one invalid or unaccounted row holds the whole batch.

A named reviewer confirms the exact count-only preview on the same UTC day against the unchanged ledger. The
block applies across all products, even paused or frozen, and to already linked aliases, but never links two
identities for sharing an export. Earlier reasons, times and erasures are preserved, only a hashed receipt and
counts are recorded, a replay adds nothing, and a suppression list never creates contacts, permissions, sends
or campaign activity.

```rules
Check priorStopsValid(owner of boolean, here of boolean, sameMode of boolean, declared of integer, rows of integer, valid of integer) when
  owner and here and sameMode and rows is greater than 0 and rows is at most 500 and declared is rows and valid is rows.

Compute priorStopDecision(valid of boolean, submitted of boolean, named of boolean, exact of boolean, receipt of boolean) returning string using
  if (not(valid) or submitted is not named) "hold"
  else if (not(submitted)) "preview"
  else if (receipt) "replay"
  else if (exact) "commit"
  else "hold".

Check addPriorStop(inScope of boolean, retained of boolean) when inScope and not(retained).

Check lawPriorStopsWholeBatch(owner of boolean, here of boolean, sameMode of boolean, declared of integer, rows of integer, valid of integer) when
  priorStopsValid(owner, here, sameMode, declared, rows, valid) implies
    (owner and here and sameMode and declared is rows and valid is rows and rows is greater than 0 and rows is at most 500).

Check lawPriorStopReview(valid of boolean, submitted of boolean, named of boolean, exact of boolean, receipt of boolean) when
  (priorStopDecision(valid, submitted, named, exact, receipt) is "commit") implies
    (valid and submitted and named and exact and not(receipt)).

Check lawPriorStopReplay(exact of boolean) when priorStopDecision(true, true, true, exact, true) is "replay".

Check lawPriorStopPreserved(linked of boolean) when
  not(addPriorStop(linked, true)) and not(addPriorStop(false, linked)).
```

### Count an owner export only on the confirmed conversation

A manually delivered message can receive one private, reviewed, single-author owner inbox export of up to 25
events, listing only the owning product's direct message packets and replies in the same confirmed
conversation, each kept on its parent campaign and channel. It must match the exact reviewed sender, contact,
campaign, account, fingerprint and receipt, the original single recipient, a sent time between reservation and
confirmation, and a single thread. A local unsent file or a pending or uncertain reservation never establishes
delivery, and response credit needs operator confirmation with a stable sent message ID, a verified Sent copy
from the product's own browser profile whose thread the export names and whose sent time may be known only to
the minute, or a local browser receipt in a simulation.

Every credited event names the actual sent message or an earlier matched parent under the same binding,
processed in UTC order; older observations and unverified delivery failures stay out of the counts, and an
automatic notice never authorizes a human follow-up. An author match alone, unknown parent, missing receipt or
disputed evidence can still trigger suppression, even while paused, but an ambiguous opt-out never counts.

A preview writes nothing. A commit binds the product, entire request, evidence digest, ledger head, UTC day
and reviewer, replays once without a second effect and refuses a proof reused for changed evidence. Incoming
IDs are scoped to the owning route, and a contradiction withdraws the event and every reply it justified while
suppressions remain. Content, addresses, thread and message identifiers stay out of output and new records,
and forgetting a contact erases its event evidence, keeping only opaque replay protection and aggregates.
Human reply counts distinguish native Gmail reads, owner exports, manual reports, historical unknowns and
rehearsals, and an owner export never verifies delivery or claims a provider read.

A later review may credit a held human reply once its parent matches or its thread is supplied, on the same
delivery, unchanged event and binding, a confirmed receipt, an exact chronological path and no dispute or
suppression; credit begins at that review so an older draft cannot answer it. Held stops, notices and delivery
failures are never promoted. A changed message or a stop on another delivery in the conversation disputes the
original and its dependent replies, a repeated unchanged message earns nothing, and disputes never reopen. A
reserved or uncertain action without a receipt may consume a proof for safety only; once it is confirmed, one
fresh review of the identical evidence by the same reviewer may reference the new receipt.

```rules
Check inboxReady(phase of Phase, manualReceipt of boolean, stableId of boolean, recorded of boolean) when
  phase is Confirmed and manualReceipt and stableId and recorded.

Compute inboxDecision(ready of boolean, exactPair of boolean, linked of boolean, timely of boolean, disputed of boolean, safety of boolean) returning string using
  if (ready and exactPair and linked and timely and not(disputed)) "match"
  else if (safety) "suppress" else "review".

Check lawInboxNeedsReceipt(phase of Phase, manualReceipt of boolean, stableId of boolean, recorded of boolean) when
  inboxReady(phase, manualReceipt, stableId, recorded) implies
    (phase is Confirmed and manualReceipt and stableId and recorded).

Check lawInboxNeedsExactPath(ready of boolean, exactPair of boolean, linked of boolean, timely of boolean, disputed of boolean, safety of boolean) when
  (inboxDecision(ready, exactPair, linked, timely, disputed, safety) is "match") implies
    (ready and exactPair and linked and timely and not(disputed)).

Check lawInboxPreservesStops(ready of boolean, exactPair of boolean, linked of boolean, timely of boolean, disputed of boolean) when
  inboxDecision(ready, exactPair, linked, timely, disputed, true) is not "review".

Check inboxRepair(held of boolean, unchanged of boolean, linked of boolean, human of boolean, blocked of boolean, disputed of boolean) when
  held and unchanged and linked and human and not(blocked) and not(disputed).

Check lawInboxRepairStaysClosed(held of boolean, unchanged of boolean, linked of boolean, human of boolean, blocked of boolean, disputed of boolean) when
  (blocked or disputed or not(human)) implies not(inboxRepair(held, unchanged, linked, human, blocked, disputed)).

Check inboxContradiction(sameDelivery of boolean, sameRoot of boolean, changed of boolean, safety of boolean) when
  sameRoot and (sameDelivery or changed or safety).

Check lawInboxNoCrossThreadDispute(sameDelivery of boolean, changed of boolean, safety of boolean) when
  not(inboxContradiction(sameDelivery, false, changed, safety)).

Check inboxContinuation(pending of boolean, confirmed of boolean, identical of boolean, reviewer of boolean, receipt of boolean) when
  pending and confirmed and identical and reviewer and receipt.

Check lawInboxProofBound(pending of boolean, confirmed of boolean, identical of boolean, reviewer of boolean, receipt of boolean) when
  inboxContinuation(pending, confirmed, identical, reviewer, receipt) implies
    (pending and confirmed and identical and reviewer and receipt).
```

### An inbox message suppresses a contact only on a bounce or a tracked person's STOP or minor signal

Self-sent mail, bulk newsletters and untracked senders never suppress.

```rules
Check shouldSuppressFromGmailPoll(isBounce of boolean, isSelfAuthor of boolean, isBulkNewsletter of boolean,
    isTrackedContact of boolean, hasStopKeyword of boolean, hasMinorSignal of boolean) when
  isBounce or (
    not(isSelfAuthor)
      and not(isBulkNewsletter)
      and isTrackedContact
      and (hasStopKeyword or hasMinorSignal)
  ).

Check lawTrackedStopSuppresses(isBounce of boolean, hasMinorSignal of boolean) when
  shouldSuppressFromGmailPoll(isBounce, false, false, true, true, hasMinorSignal).

Check lawSelfSendNeverTriggersSuppression(isBulkNewsletter of boolean, isTrackedContact of boolean,
    hasStopKeyword of boolean, hasMinorSignal of boolean) when
  not(shouldSuppressFromGmailPoll(false, true, isBulkNewsletter, isTrackedContact, hasStopKeyword, hasMinorSignal)).

Check lawBulkNewsletterNeverTriggersSuppression(isSelfAuthor of boolean, isTrackedContact of boolean,
    hasStopKeyword of boolean, hasMinorSignal of boolean) when
  not(shouldSuppressFromGmailPoll(false, isSelfAuthor, true, isTrackedContact, hasStopKeyword, hasMinorSignal)).

Check lawUntrackedPersonalEmailNeverTriggersSuppression(isSelfAuthor of boolean, isBulkNewsletter of boolean,
    hasStopKeyword of boolean, hasMinorSignal of boolean) when
  not(shouldSuppressFromGmailPoll(false, isSelfAuthor, isBulkNewsletter, false, hasStopKeyword, hasMinorSignal)).
```

## Story: Coordinate parallel agents

> As an operator, I want each agent and connected assistant to get only the
> work and view it is granted, to report its sources before a dependent agent
> uses the result, and one queue that puts safety, receipts and the next
> campaign step first.

### Agents and outreach stop on STOP, ban, minor, lockdown or a spent quota

An agent turn needs the agent unpaused, not rate-limited, a healthy session, quota left today, and no STOP or
lockdown. Outreach needs a safe contact and quota left today.

```rules
Check agentTurnDispatchable(agentPaused of boolean, rateLimited of boolean, sessionHealthy of boolean, turnsToday of integer,
    dailyTurnCap of integer, targetStopped of boolean, lockdown of boolean) when
  not(agentPaused) and not(rateLimited) and sessionHealthy and underCap(turnsToday, dailyTurnCap)
    and not(targetStopped) and not(lockdown).

Check lawStopFenceBlocksAgentAndOutreach(agentPaused of boolean, rateLimited of boolean, sessionHealthy of boolean,
    turnsToday of integer, dailyTurnCap of integer, targetBanned of boolean, lockdown of boolean, sentToday of integer,
    dailyOutreachCap of integer) when
  not(agentTurnDispatchable(agentPaused, rateLimited, sessionHealthy, turnsToday, dailyTurnCap, true, lockdown))
    and not(outreachSendable(contactSafetyEligible(true, targetBanned, false, lockdown), sentToday, dailyOutreachCap)).

Check lawKnownMinorNeverReceivesOutreach(targetStopped of boolean, targetBanned of boolean, lockdown of boolean,
    sentToday of integer, dailyOutreachCap of integer) when
  not(outreachSendable(contactSafetyEligible(targetStopped, targetBanned, true, lockdown), sentToday, dailyOutreachCap)).

Value turnsTodayValues equals Set(-1, 0, 1, 2).
Value dailyTurnCapValues equals Set(0, 2).
Value sentTodayValues equals Set(-1, 0, 1, 2).
Value dailyOutreachCapValues equals Set(0, 2).
```

### Only the current worker may return a report for a ready task

A task is assignable when it is pending, its dependencies are ready, any earlier lease has expired and the
daily turn quota and pause allow another turn. Only the holder of an unexpired lease may report. A report
lists its sources; a dependent task becomes ready only after its dependencies report with sources.

```rules
Check assignable(pending of boolean, dependenciesReady of boolean, leaseUntil of integer, now of integer, turns of integer, cap of integer, paused of boolean) when
  pending and dependenciesReady and now is at least leaseUntil
    and agentTurnDispatchable(false, false, true, turns, cap, false, paused).

Check ownsWork(holder of string, worker of string, leaseUntil of integer, now of integer) when
  holder is not "" and holder is worker and now is less than leaseUntil.

Check lawExclusiveLease(holder of string, worker of string, leaseUntil of integer, now of integer) when
  ownsWork(holder, worker, leaseUntil, now) implies (worker is holder and now is less than leaseUntil).

Check lawNoPrematureAssignment(leaseUntil of integer, now of integer, turns of integer, cap of integer) when
  not(assignable(true, false, leaseUntil, now, turns, cap, false)).
```

### Reserve and reconcile each CLI agent call

Every model call stays within the positive daily token and cost caps, with cost in microdollars. On an active
product with no call awaiting review, each CLI call reserves a positive token estimate within those caps. It
also reserves a positive cost, unless it runs on a confirmed fixed subscription. Until reconciled, exposure is
the larger of reserved and observed usage.

A running call stays reserved. A successful subscription call with reported usage settles at zero; every other
finished or overdue call needs review. A review takes one unique provider record and never lowers the observed
token count.

```rules
Check agentBudgetRoom(active of boolean, clear of boolean, fixedPlan of boolean, confirmedPlan of boolean,
    tokens of integer, estimatedTokens of integer, tokenCap of integer, cost of integer, estimatedCost of integer, costCap of integer) when
  active and clear and estimatedTokens is greater than 0 and fixedPlan is confirmedPlan
    and (if (fixedPlan) estimatedCost is 0 else estimatedCost is greater than 0)
    and llmBudgetWithinCaps(tokens, estimatedTokens, tokenCap, cost, estimatedCost, costCap).

Compute agentExposure(reservation of integer, observed of integer, reconciledCost of boolean) returning integer using
  if (reconciledCost or observed is greater than reservation) observed else reservation.

Compute agentUsageState(finished of boolean, overdue of boolean, fixedPlan of boolean, successful of boolean,
    reportedTokens of integer, reviewed of boolean) returning string using
  if (reviewed) "reconciled"
  else if (not(finished) and not(overdue)) "reserved"
  else if (finished and fixedPlan and successful and reportedTokens is greater than 0) "subscription"
  else "review".

Check agentReceiptAllowed(needsReview of boolean, unique of boolean, observed of integer, tokens of integer, micros of integer) when
  needsReview and unique and observed is at least 0 and tokens is at least observed and micros is at least 0.

Check lawNoMeteredZeroReservation(tokens of integer, estimate of integer, cap of integer, cost of integer, costCap of integer) when
  not(agentBudgetRoom(true, true, false, false, tokens, estimate, cap, cost, 0, costCap)).

Check lawUnconfirmedChargeNeedsReview(successful of boolean, tokens of integer) when
  agentUsageState(true, false, false, successful, tokens, false) is "review".

Check lawNoDuplicateAgentReceipt(observed of integer, tokens of integer, micros of integer) when
  not(agentReceiptAllowed(true, false, observed, tokens, micros)).

Check llmBudgetWithinCaps(tokensUsedToday of integer, estimatedTokens of integer, dailyTokenCap of integer,
    costMicrosToday of integer, estimatedCostMicros of integer, dailyCostCapMicros of integer) when
  tokensUsedToday is at least 0 and estimatedTokens is at least 0 and dailyTokenCap is greater than 0
    and roomFor(tokensUsedToday, estimatedTokens, dailyTokenCap) and costMicrosToday is at least 0
    and estimatedCostMicros is at least 0 and dailyCostCapMicros is greater than 0
    and roomFor(costMicrosToday, estimatedCostMicros, dailyCostCapMicros).

Check lawTokenCapBlocksLlm(tokensUsedToday of integer, estimatedTokens of integer, dailyTokenCap of integer,
    costMicrosToday of integer, estimatedCostMicros of integer, dailyCostCapMicros of integer) when
  (tokensUsedToday plus estimatedTokens is greater than dailyTokenCap) implies not(llmBudgetWithinCaps(
    tokensUsedToday, estimatedTokens, dailyTokenCap, costMicrosToday, estimatedCostMicros, dailyCostCapMicros
  )).

Check lawCostCapBlocksLlm(tokensUsedToday of integer, estimatedTokens of integer, dailyTokenCap of integer,
    costMicrosToday of integer, estimatedCostMicros of integer, dailyCostCapMicros of integer) when
  (costMicrosToday plus estimatedCostMicros is greater than dailyCostCapMicros) implies not(llmBudgetWithinCaps(
    tokensUsedToday, estimatedTokens, dailyTokenCap, costMicrosToday, estimatedCostMicros, dailyCostCapMicros
  )).

Value tokensUsedTodayValues equals Set(-1, 0, 800, 1000).
Value estimatedTokensValues equals Set(-1, 0, 200, 300).
Value dailyTokenCapValues equals Set(0, 1000).
Value costMicrosTodayValues equals Set(-1, 0, 400, 500).
Value estimatedCostMicrosValues equals Set(-1, 0, 100, 200).
Value dailyCostCapMicrosValues equals Set(0, 500).
```

### Offline commands open no ledger and grant nothing

An offline command takes no database, live mode or output path. It opens no ledger, writes no files, contacts
no service and grants no access, approval or release.

A portable operator skill takes no product or input and carries only the published playbooks, never product
facts, private paths, credentials, prices, permissions or customer data.

A launch preview runs on its own planning resource and scope, with the same issuer, operator, client and
session checks as product tools. It reads one private settings file over HTTP and none locally, and offers
only the launch kit. It accepts one built-in motion, public name, HTTPS page, offer, audience, markets and
goal, and rejects private references, files, credentials, contact instructions, financial terms, review IDs
and extra fields without quoting them. It returns the normal unarmed kit and the fields discovery still needs,
never an internal identifier or approval; the owner reviews the saved offer before a simulation.

A provider settings check reads only the fixed setting names of every provider or one named one. A nonblank
value records presence only, a different access or publication switch is a hold, and extra requirements such
as video publication never hold a text post. A complete set leaves identity, token, scopes, ownership,
permission and provider approval unverified, and the check never returns values, fragments, lengths,
fingerprints or account identifiers.

```rules
Check offlineOnly(database of boolean, liveMode of boolean, fileOutput of boolean) when
  not(database or liveMode or fileOutput).

Check portableSkill(noInputs of boolean, database of boolean, liveMode of boolean, fileOutput of boolean) when
  noInputs and offlineOnly(database, liveMode, fileOutput).

Check lawPortableSkillIsIsolated(noInputs of boolean, database of boolean, liveMode of boolean, fileOutput of boolean) when
  portableSkill(noInputs, database, liveMode, fileOutput) implies
    (not(database) and not(liveMode) and not(fileOutput) and noInputs).

Check planningTransport(httpMode of boolean, inputCount of integer, settingsFile of boolean, database of boolean,
    liveMode of boolean, fileOutput of boolean) when
  offlineOnly(database, liveMode, fileOutput) and
    (if (httpMode) inputCount is 1 and settingsFile else inputCount is 0 and not(settingsFile)).

Compute planningScope(resourcePath of string, reviewMode of boolean) returning string using
  if (resourcePath is "/mcp/plan" and not(reviewMode)) "autogtm:plan:preview" else "".

Check planningTool(toolKey of string, publicOffer of boolean) when toolKey is "gtm_launch_kit" and publicOffer.

Check lawPlanningNeverOpensLedger(httpMode of boolean, inputCount of integer, settingsFile of boolean, liveMode of boolean, fileOutput of boolean) when
  not(planningTransport(httpMode, inputCount, settingsFile, true, liveMode, fileOutput)).

Check lawPlanningResourceIsSeparate(resourcePath of string, reviewMode of boolean) when
  (planningScope(resourcePath, reviewMode) is not "") implies (resourcePath is "/mcp/plan" and not(reviewMode)).

Check lawPlanningOnlyPreviews(toolKey of string, publicOffer of boolean) when
  planningTool(toolKey, publicOffer) implies (toolKey is "gtm_launch_kit" and publicOffer).

Check connectionSelection(provider of string, selected of boolean, extra of boolean, database of boolean, liveMode of boolean, fileOutput of boolean) when
  not(extra) and offlineOnly(database, liveMode, fileOutput) and
  (if (selected) provider is "email" or provider is "apollo" or serviceChannel(provider) else provider is "").

Compute connectionSetting(present of boolean, expected of boolean) returning string using
  if (not(present)) "missing" else if (not(expected)) "check-setting" else "present".

Compute connectionAssessment(missing of boolean, different of boolean) returning string using
  if (missing) "missing" else if (different) "held" else "unverified".

Check lawLocalSettingsNeverOpenWorkspace(provider of string, selected of boolean, extra of boolean, database of boolean, liveMode of boolean, fileOutput of boolean) when
  connectionSelection(provider, selected, extra, database, liveMode, fileOutput) implies
    (not(extra or database or liveMode or fileOutput) and
      (not(selected) or provider is "email" or provider is "apollo" or serviceChannel(provider))).

Check lawLocalSettingsNeverVerifyAccess(missing of boolean, different of boolean) when
  (connectionAssessment(missing, different) is "unverified") is equal to not(missing or different) and
  connectionAssessment(missing, different) is not "verified".

Check lawLocalSettingsReportPresenceOnly(present of boolean, expected of boolean) when
  (connectionSetting(present, expected) is "present") is (present and expected).
```

### A connected assistant gets one narrow view

An assistant request needs an authenticated operator, the configured client and audience, the selected
product's scope and a current token.

It sees only the selected product's tasks and summaries, each behind a session key that hides its audience,
campaign and worker token, and only facts shared for assistant use. It may prepare drafts from a reviewed
campaign preview of 1 to 25 recipients while the offer stands and has not expired, but cannot approve,
release, publish, change a contact or buy enrichment.

```rules
Check assistantAllowed(authenticated of boolean, client of boolean, audience of boolean, scoped of boolean, currentToken of boolean) when
  authenticated and client and audience and scoped and currentToken.

Check lawNoForeignAssistant(authenticated of boolean, client of boolean, scoped of boolean, currentToken of boolean) when
  not(assistantAllowed(authenticated, client, false, scoped, currentToken)).

Check assistantPreviewSize(count of integer) when count is greater than 0 and count is at most 25.

Check assistantMayPrepare(available of boolean, reviewed of boolean, now of integer, expires of integer, count of integer) when
  available and reviewed and now is less than expires and assistantPreviewSize(count).

Check lawWithdrawnOfferCannotDraft(reviewed of boolean, now of integer, expires of integer, count of integer) when
  not(assistantMayPrepare(false, reviewed, now, expires, count)).
```

### Review one redacted campaign proposal with ChatGPT

An operator may ask ChatGPT about one current, redacted campaign preview of eligible recipients (the same 1 to
25 limit) whose cited claims are shared. A claim noted `Share claim with assistant` may also be used in
assistant research; `Proposal reviews only` limits it to proposal reviews.

Sharing needs the operator's confirmation and a sealed, still-current proposal. Access lasts less than an hour
from the preview, by both elapsed and wall-clock time, and ends at midnight. Once opened, only that session
may read and answer, once. Expiry, or forgetting a contact in the segment, retires a pending review.

Feedback quotes the reviewed material and holds one to six revisions and checks. An answer waits for the
operator's review.

```rules
Check chatReviewClaim(exact of boolean, note of string, attested of integer, now of integer) when
  exact and note is "Share claim with assistant" and attested is at most now.

Check proposalEvidence(exact of boolean, note of string, attested of integer, now of integer) when
  chatReviewClaim(exact, note, attested, now) or
    (exact and note is "Proposal reviews only" and attested is at most now).

Check lawProposalDoesNotGrantResearch(exact of boolean, attested of integer, now of integer) when
  not(chatReviewClaim(exact, "Proposal reviews only", attested, now)).

Check lawProposalRequiresCurrentPermission(exact of boolean, note of string, attested of integer, now of integer) when
  proposalEvidence(exact, note, attested, now) implies
    (exact and attested is at most now and (note is "Proposal reviews only" or note is "Share claim with assistant")).

Check chatReviewProposal(active of boolean, exact of boolean, eligible of integer, cited of boolean, shared of boolean, redacted of boolean) when
  active and exact and assistantPreviewSize(eligible) and cited and shared and redacted.

Check chatReviewWindow(start of integer, now of integer, midnight of integer, wallStart of integer, wallNow of integer) when
  now is at least start and now is less than start plus 3600000 and now is less than midnight
    and wallNow is at least wallStart and wallNow is less than wallStart plus 3600000.

Check chatReviewRetire(pending of boolean, withinWindow of boolean, forgottenSegment of boolean) when
  pending and (not(withinWindow) or forgottenSegment).

Check chatReviewShare(stillCurrent of boolean, confirmed of boolean, sealed of boolean, pending of boolean) when
  stillCurrent and confirmed and sealed and pending.

Check chatReviewAccess(stillCurrent of boolean, consent of boolean, sameIdentity of boolean, opened of boolean,
    sameSession of boolean, submitting of boolean, answered of boolean) when
  stillCurrent and consent and sameIdentity and not(answered)
    and (if (opened) sameSession else not(submitting)).

Check chatReviewFeedback(quoted of boolean, revisions of integer, checks of integer) when
  quoted and revisions is greater than 0 and revisions is at most 6 and checks is greater than 0 and checks is at most 6.

Compute chatReviewStatus(stillCurrent of boolean, consent of boolean, opened of boolean, answered of boolean) returning string using
  if (answered) "awaiting-operator-review"
  else if (not(stillCurrent)) "unavailable"
  else if (opened) "opened"
  else if (consent) "shared"
  else "private".

Check lawChatReviewNoImplicitSharing(exact of boolean, note of string, attested of integer, now of integer) when
  chatReviewClaim(exact, note, attested, now) implies (exact and note is "Share claim with assistant").

Check lawChatReviewNeedsConsent(active of boolean, exact of boolean, eligible of integer, cited of boolean, redacted of boolean) when
  not(chatReviewProposal(active, exact, eligible, cited, false, redacted)).

Check lawChatReviewNoEdits(stillCurrent of boolean, confirmed of boolean, pending of boolean) when
  not(chatReviewShare(stillCurrent, confirmed, false, pending)).

Check lawChatReviewForgetSelection(withinWindow of boolean) when chatReviewRetire(true, withinWindow, true).

Check lawChatReviewNoExtension(start of integer, now of integer, midnight of integer, wallStart of integer, wallNow of integer) when
  chatReviewWindow(start, now, midnight, wallStart, wallNow)
    implies (now is less than midnight and now minus start is less than 3600000 and wallNow minus wallStart is less than 3600000).

Check lawChatReviewNeedsCurrentIdentity(stillCurrent of boolean, consent of boolean, sameIdentity of boolean,
    opened of boolean, sameSession of boolean, submitting of boolean, answered of boolean) when
  chatReviewAccess(stillCurrent, consent, sameIdentity, opened, sameSession, submitting, answered)
    implies (stillCurrent and consent and sameIdentity and not(answered)).

Check lawChatReviewOnlyReader(stillCurrent of boolean, consent of boolean, sameIdentity of boolean,
    opened of boolean, sameSession of boolean, answered of boolean) when
  chatReviewAccess(stillCurrent, consent, sameIdentity, opened, sameSession, true, answered)
    implies (opened and sameSession and not(answered)).

Check lawChatReviewNoInventedQuote(revisions of integer, checks of integer) when
  not(chatReviewFeedback(false, revisions, checks)).

Check lawChatReviewRemainsAdvice(stillCurrent of boolean, consent of boolean, opened of boolean) when
  chatReviewStatus(stillCurrent, consent, opened, true) is "awaiting-operator-review".
```

### Put safety and receipts first in a read-only operator queue

During a freeze the queue shows only safety and receipt checks. Order: safety, receipts, overdue, due,
blocked, agent work, other work, setup, then later work. Undated work ranks by group; dated later work always
ranks last. A contact shows its restriction first, then a hold, missing permission or a dated follow-up. A
linked outgoing message stays held until its own evidence is current. When a domain exclusion applies, a
reviewed CSV contact without an employer domain stays restricted; when that is its only restriction and no
action is pending, the queue shows one blocked private employer review.

Items that share a reason may appear as one row that states their count. A safety or receipt row names its actions.

```rules
Check agendaVisible(operating of boolean, category of string) when
  operating or category is "safety" or category is "receipts".

Compute agendaTiming(target of integer, now of integer) returning string using
  if (target is less than now) "overdue" else if (target is now) "due" else "later".

Compute agendaPriority(category of string, blocked of boolean, timing of string) returning integer using
  if (category is "safety") 0
  else if (category is "receipts") 1
  else if (timing is "overdue") 2
  else if (timing is "due") 3
  else if (timing is "later") 8
  else if (blocked) 4
  else if (category is "agents") 5
  else if (category is "setup") 7 else 6.

Compute agendaContact(restricted of boolean, authorized of boolean, busy of boolean, dated of boolean) returning string using
  if (restricted) "restricted"
  else if (busy) "held"
  else if (not(authorized)) "permission"
  else if (dated) "follow-up" else "none".

Check lawLaterRanksLast(category of string, blocked of boolean) when
  (category is not "safety" and category is not "receipts") implies agendaPriority(category, blocked, "later") is 8.

Check lawOnlyFrozenRecovery(category of string) when
  agendaVisible(false, category) implies (category is "safety" or category is "receipts").

Check lawNoRestrictedFollowUp(authorized of boolean, busy of boolean, dated of boolean) when
  agendaContact(true, authorized, busy, dated) is "restricted".
```

### The queue shows every application, gig and brand item waiting on the owner

An application waits on the owner exactly when the owner has a move on it: finish one only the owner can
send, answer a missing fact, settle a click with no answer, or clear or keep a possible duplicate.
Openings queued or prepared show once, as work for the owner's next run. A drafted answer, letter or reply
waits until the owner approves its current version. A LinkedIn reading that a sign-in page or a human check
ended waits until a later one gets further. A gig waits while a package
change awaits approval, a proposal is drafted and unsent, or a received payment lacks proof. A gig the
owner has not skipped also waits before its contract while its low profit is not accepted, and before its
proposal while red flags other than low profit put it up for review. Brand work
waits while acquisition is paused or blocked, today's invites are used up, a post is in review or a
resource awaits approval. Open setup questions show while an application needs answers, once the
product has gigs or brand work, or once the owner has begun setup. Each item points to the private report
that holds its ID and names the owner's command; the queue itself acts on nothing.

```rules
Compute gigWaitsOnOwner(stage of string, skipped of boolean, flagged of boolean, lowProfit of boolean, accepted of boolean) returning string using
  if (skipped or not(stage is "research" or stage is "proposed")) "none"
  else if (lowProfit and not(accepted)) "gig-low-profit"
  else if (flagged and stage is "research") "gig-review"
  else "none".

Check setupShown(openQuestions of integer, inUse of boolean) when openQuestions is greater than 0 and inUse.

Check lawUnacceptedLowProfitWaitsOnTheOwner(flagged of boolean) when
  gigWaitsOnOwner("research", false, flagged, true, false) is "gig-low-profit"
    and gigWaitsOnOwner("proposed", false, flagged, true, false) is "gig-low-profit".

Check lawAContractedOrSkippedGigNeverWaits(gigStep of string, flagged of boolean, lowProfit of boolean, accepted of boolean) when
  ((gigStep is "hired" or gigStep is "paid" or gigStep is "lost") implies gigWaitsOnOwner(gigStep, false, flagged, lowProfit, accepted) is "none")
    and gigWaitsOnOwner(gigStep, true, flagged, lowProfit, accepted) is "none".

Value gigStepValues equals Set("research", "proposed", "hired", "paid", "lost").

Check lawNoSetupItemWithoutAnOpenQuestion(inUse of boolean) when not(setupShown(0, inUse)).
```

### An answer covers only the human messages recorded before it

A later human message makes an unreserved answer stale, so the message stays visible until a newer answer is
confirmed. Keep one private reminder per parent action for its latest unanswered, matched human reply;
answering one of two questions to the same contact leaves the other reminder open.

Several private drafts may address one unanswered message, but at most one may be approved or proceed to
delivery. Recheck the latest matched human response on the same parent on drafting, approval, reservation,
release and a reserved handoff. An approval, reservation, uncertain attempt or confirmation holds competing
answers; a cancelled answer releases its claim only after an audited cancellation with evidence. Withdrawing a
credited human reply invalidates earlier answers on that parent, an older surviving question cannot revive
them, a withdrawal alone never authorizes a new reply, and existing delivery claims stay until independently
reconciled.

```rules
Check answerCurrent(draftSeq of integer, lastIncoming of integer) when lastIncoming is greater than 0 and draftSeq is greater than lastIncoming.

Check conversationAnswered(incomingSeq of integer, confirmedDraftSeq of integer) when
  answerCurrent(confirmedDraftSeq, incomingSeq).

Check lawPendingAnswerStaysVisible(incomingSeq of integer) when not(conversationAnswered(incomingSeq, 0)).

Check lawLateQuestionNeedsFreshAnswer(draftSeq of integer, incomingSeq of integer) when
  incomingSeq is at least draftSeq implies
    (not(answerCurrent(draftSeq, incomingSeq)) and not(conversationAnswered(incomingSeq, draftSeq))).

Compute answerReviewBoundary(incomingSeq of integer, withdrawalSeq of integer) returning integer using
  if (incomingSeq is greater than 0 and withdrawalSeq is greater than incomingSeq) withdrawalSeq else incomingSeq.

Check lawNoRevivedAnswer(draftSeq of integer, incomingSeq of integer, withdrawalSeq of integer) when
  withdrawalSeq is at least draftSeq implies
    not(answerCurrent(draftSeq, answerReviewBoundary(incomingSeq, withdrawalSeq))).

Check lawWithdrawalAloneCannotAuthorize(withdrawalSeq of integer) when
  answerReviewBoundary(0, withdrawalSeq) is 0.

Check answerClaims(phase of Phase, draftSeq of integer, incomingSeq of integer, cancelledWithProof of boolean) when
  answerCurrent(draftSeq, incomingSeq) and phase is not Draft and
    not(phase is Cancelled and cancelledWithProof).

Check answerAvailable(draftSeq of integer, incomingSeq of integer, proposed of boolean, occupied of boolean) when
  incomingSeq is greater than 0 and not(occupied) and (proposed or answerCurrent(draftSeq, incomingSeq)).

Check lawOneAnswerAtATime(draftSeq of integer, incomingSeq of integer, proposed of boolean) when
  not(answerAvailable(draftSeq, incomingSeq, proposed, true)).

Check lawAnswerNeedsRealResponse(draftSeq of integer, proposed of boolean, occupied of boolean) when
  not(answerAvailable(draftSeq, 0, proposed, occupied)).

Check lawUncertainAnswerHolds(draftSeq of integer, incomingSeq of integer) when
  answerCurrent(draftSeq, incomingSeq) implies answerClaims(Uncertain, draftSeq, incomingSeq, false).

Check lawLaterHumanReopens(draftSeq of integer, incomingSeq of integer, phase of Phase) when
  incomingSeq is greater than draftSeq implies not(answerClaims(phase, draftSeq, incomingSeq, false)).

Check lawCancelledAnswerReleases(draftSeq of integer, incomingSeq of integer) when
  not(answerClaims(Cancelled, draftSeq, incomingSeq, true)).
```

### Check a sole unanswered direct message after fourteen days

A sole confirmed, reviewed direct message sent with consent or a documented introduction surfaces one private
thread check fourteen full days after confirmation. It needs no saved follow-up date, no other active or
confirmed direct attempt on the recipient's linked routes, no recorded response, no unresolved mail review and
no attributed outcome, and a recheck of current permission, fit, account, brief, campaign, opportunity and
safety. A missing response never establishes silence, permission or a reason to send.

```rules
Compute unansweredReviewAt(verified of integer) returning integer using verified plus 2 times weekMs.

Check unansweredReview(verified of integer, now of integer, confirmed of boolean, authorized of boolean,
    sole of boolean, activity of boolean, planned of boolean) when
  verified is greater than 0 and now is at least unansweredReviewAt(verified) and confirmed and authorized
    and sole and not(activity) and not(planned).

Check lawReviewNeedsTwoWeeks(verified of integer, now of integer, confirmed of boolean, authorized of boolean,
    sole of boolean, activity of boolean, planned of boolean) when
  unansweredReview(verified, now, confirmed, authorized, sole, activity, planned) implies
    (now minus verified is at least 1209600000 and confirmed and authorized and sole and not(planned)).

Check lawAnyActivityHoldsReview(verified of integer, now of integer, confirmed of boolean, authorized of boolean,
    sole of boolean, planned of boolean) when
  not(unansweredReview(verified, now, confirmed, authorized, sole, true, planned)).
```

### See which products need attention in a workspace

A selection names one or more distinct, existing products, or nothing is shown. Rank each product by safety
checks, then unresolved receipts, then its own first agenda item.

A workspace freeze is stated once above the products, and each product still shows its own next check, naming its
audience, action ID or channel. A product with nothing of its own to check is not counted as needing the operator.

Ties break by product ID. Each product shows its own response base, opportunities, measured spend, exposure,
sales and funds, never pooled, with unknowns kept unknown and no private names or message bodies, and the
addresses it sends email from or that it has none. Each product
name links to its campaign dashboard, which links back.

```rules
Check portfolioSelection(chosen of integer, distinct of integer, found of integer) when
  chosen is greater than 0 and chosen is distinct and chosen is found.

Compute portfolioPriority(safety of integer, receipts of integer, first of integer) returning integer using
  if (safety is greater than 0) 0
  else if (receipts is greater than 0) 1
  else if (first is at least 2 and first is at most 8) first else 9.

Check lawPortfolioRequiresExactSelection(chosen of integer, distinct of integer, found of integer) when
  portfolioSelection(chosen, distinct, found) implies (distinct is found and found is greater than 0).

Check lawPortfolioSafetyFirst(safety of integer, receipts of integer, first of integer) when
  (safety is greater than 0) implies (portfolioPriority(safety, receipts, first) is 0).

Check lawPortfolioReceiptsNext(safety of integer, receipts of integer, first of integer) when
  (safety is 0 and receipts is greater than 0) implies (portfolioPriority(safety, receipts, first) is 1).
```

### Point an operator from discovery to a first campaign preview

Discovery starts with a job watch for job and recruiting motions, fund research then an investor map for
fundraising, and a company scout then a market map otherwise. Before a preview, point once to the missing
opportunity for a qualifying role: recruiter or employer for jobs, also candidate for recruiting, buyer,
customer or partner for GPUs, investor for fundraising, the adapter's roles otherwise, and none for product
sales.

```rules
Compute agendaDiscovery(motion of string, observed of boolean) returning string using
  if (motion is "job" or motion is "recruit") "job-watch"
  else if (motion is "fundraise") (if (observed) "investor-map" else "fund-research")
  else if (observed) "market-map" else "company-scout".

Check agendaOpportunity(motion of string, role of string, adapterRole of boolean, recorded of boolean) when
  not(recorded) and (if (motion is "product") false
    else if (motion is "job") role is "recruiter" or role is "employer"
    else if (motion is "recruit") role is "recruiter" or role is "employer" or role is "candidate"
    else if (motion is "gpu") role is "buyer" or role is "customer" or role is "partner"
    else if (motion is "fundraise") role is "investor" else adapterRole).

Check lawNeverDuplicateOpportunity(motion of string, role of string, adapterRole of boolean) when
  not(agendaOpportunity(motion, role, adapterRole, true)).
```

### Execute one bounded campaign cycle

A cycle starts on an active product's current brief revision with the exact reviewed plan of one to eight
steps, never repeating an earlier cycle and with no other cycle running. Each stage continues only while the
product is active, the revision is current, the lease is held and nothing has failed.

```rules
Check cycleAdmission(active of boolean, currentRevision of boolean, exact of boolean, unique of boolean, free of boolean, count of integer) when
  active and currentRevision and exact and unique and free and count is at least 1 and count is at most 8.

Check cycleCanContinue(active of boolean, currentRevision of boolean, held of boolean, clean of boolean) when
  active and currentRevision and held and clean.

Check lawNoAutomaticReplay(active of boolean, currentRevision of boolean, exact of boolean, free of boolean, count of integer) when
  not(cycleAdmission(active, currentRevision, exact, false, free, count)).

Check lawFaultHoldsCycle(active of boolean, currentRevision of boolean, held of boolean) when
  not(cycleCanContinue(active, currentRevision, held, false)).

Check lawStoppedCycleCannotProceed(currentRevision of boolean, held of boolean, clean of boolean) when
  not(cycleCanContinue(false, currentRevision, held, clean)).
```

## Story: Qualify contacts

> As a founder, freelancer, job seeker or brand owner, I want every buyer,
> client, employer, partner, journalist or investor I import, enrich or hear
> from scored on reviewed fit and kept in research until a person documents
> permission to contact them, spending credits only on a single reviewed,
> relevant work profile.

Imports, selections and reviews grant no permission, draft nothing and contact no one; only a match spends
credit.

### Unknown fit earns no credit and evidence comes before outreach

Fit scores audience 25, market 15, stage 15, deal size 15 and a warm introduction 20, plus 5 for one source or
10 for two; unknown fit scores nothing. A lead needs a source, a documented basis and a profile, must not be
blocked, and never comes from Craigslist.

Imported professional contacts start with unknown fit. A separate contact review compares the current
audience, market, stage and size against an existing public source or a record in the approved brief, keeping
unknown dimensions false. It needs an adult confirmation, a dated operator attestation to the exact proposal,
an exact reviewed preview, rechecked scope, source, restrictions and workspace, and no unresolved delivery. It
recomputes the score without adding sources or editing identity, permissions, introduction or routes, may
lower fit, and binds the prior row and brief revision. Evidence is observed within the last 30 UTC dates, and
a saved capture is usable, dated no later than its observation and older than the attestation; a refreshed
capture, replaced attestation or revised brief needs fresh review.

Every imported professional contact needs a reviewed fit decision, bound in the packet, before its first
outreach message, and preparing, approving or releasing a new message needs current audience and market
support. A later positive review never restores a stale approval, fit attestations stay out of agent evidence
and advertising claims, and fit alone never unlocks delivery, replies or consent.

```rules
Compute fitPoints(audience of boolean, market of boolean, stage of boolean, dealSize of boolean, introduction of boolean, sources of integer) returning integer using
  (if (audience) 25 else 0) plus (if (market) 15 else 0) plus (if (stage) 15 else 0)
    plus (if (dealSize) 15 else 0) plus (if (introduction) 20 else 0)
    plus (if (sources is at least 2) 10 else if (sources is 1) 5 else 0).

Check lawScoreRange(audience of boolean, market of boolean, stage of boolean, dealSize of boolean, introduction of boolean, sources of integer) when
  fitPoints(audience, market, stage, dealSize, introduction, sources) is at least 0
    and fitPoints(audience, market, stage, dealSize, introduction, sources) is at most 100.

Check eligibleLead(sources of integer, hasBasis of boolean, hasProfile of boolean, fromCraigslist of boolean, blocked of boolean) when
  sources is greater than 0 and hasBasis and hasProfile and not(fromCraigslist) and not(blocked).

Check lawNoCraigslistLead(sources of integer, hasBasis of boolean, hasProfile of boolean) when
  not(eligibleLead(sources, hasBasis, hasProfile, true, false)).

Check fitDecision(exact of boolean, reviewed of boolean, supported of boolean, operating of boolean, eligible of boolean, inFlight of boolean) when
  exact and reviewed and supported and operating and eligible and not(inFlight).

Check fitCurrent(audience of boolean, market of boolean, hasReview of boolean, sameBrief of boolean, unchanged of boolean, fresh of boolean) when
  audience and market and (not(hasReview) or (sameBrief and unchanged and fresh)).

Check fitBound(hasReview of boolean, sameDecision of boolean, ready of boolean) when
  sameDecision and (not(hasReview) or ready).

Check lawFitRequiresReview(exact of boolean, reviewed of boolean, supported of boolean, operating of boolean, eligible of boolean, inFlight of boolean) when
  fitDecision(exact, reviewed, supported, operating, eligible, inFlight) implies
    (exact and reviewed and supported and operating and eligible and not(inFlight)).

Check lawReviewedFitExpires(audience of boolean, market of boolean, sameBrief of boolean, unchanged of boolean) when
  not(fitCurrent(audience, market, true, sameBrief, unchanged, false)).

Check lawNoStaleFitApproval(hasReview of boolean, ready of boolean) when not(fitBound(hasReview, false, ready)).

Check messageFit(fromCsv of boolean, hasReview of boolean, sameDecision of boolean, ready of boolean) when
  (not(fromCsv) or hasReview) and fitBound(hasReview, sameDecision, ready).

Check lawImportedMessagesRequireFit(hasReview of boolean, sameDecision of boolean, ready of boolean) when
  messageFit(true, hasReview, sameDecision, ready) implies (hasReview and sameDecision and ready).
```

### Keep professional research separate from permission

A research contact becomes usable for outreach only when a named reviewer documents a basis on the exact
preview, with no pending action, and a restricted contact stays restricted. Every permission preview binds the
exact approved brief revision, including audience and campaign definitions, and a revised brief needs a new
preview. The original employer is rechecked against current exclusions before permission or fit review and
before outreach. A correction or hold keeps any valid follow-up date, time zone and queue priority, and a due
review stays blocked and confers no permission.

New rows of a reviewed roster or selected CSV need an exact configured segment, while explicit manual records
stay available for research. An audience correction is offered only for a previously unmapped research contact
with no action, opportunity or measurement history, and needs the exact audience and campaign, a fresh adult
review and a named operator's acknowledgement of the contact, permission history, mode and brief. It refuses
restricted sources, suppressed or excluded subjects, a changed or incompatible scope and any reassignment of a
valid audience, keeps independent evidence, provenance, routes, permission limits and the former segment's
exclusions, and withdraws audience fit; the corrected contact needs a fresh fit review and campaign-scoped
permission before use, and the agenda points to the correction first.

```rules
Check contactReview(exact of boolean, reviewed of boolean, restricted of boolean, evidence of boolean, pending of boolean) when
  exact and reviewed and not(restricted) and evidence and not(pending).

Check lawRestrictedStaysRestricted(exact of boolean, reviewed of boolean, evidence of boolean, pending of boolean) when
  not(contactReview(exact, reviewed, true, evidence, pending)).

Check correctAudience(unmapped of boolean, selected of boolean, eligible of boolean, unused of boolean, compatible of boolean) when
  unmapped and selected and eligible and unused and compatible.

Check correctedScope(repaired of boolean, scoped of boolean) when repaired implies scoped.

Check correctedFit(repaired of boolean, reviewed of boolean) when repaired implies reviewed.

Check lawNoAudienceCorrectionAfterUse(unmapped of boolean, selected of boolean, eligible of boolean, compatible of boolean) when
  not(correctAudience(unmapped, selected, eligible, false, compatible)).

Check lawNoRetargetingMappedContacts(eligible of boolean, unused of boolean, compatible of boolean) when
  not(correctAudience(false, true, eligible, unused, compatible)).

Check lawCorrectionCannotSupplyFitOrPermission(repaired of boolean) when
  repaired implies (not(correctedScope(repaired, false)) and not(correctedFit(repaired, false))).
```

### Import a reviewed list of professional contacts

A reviewed CSV imports whole or not at all: at least one eligible row, no rejected row, a fresh observation
and a ready roster. Each new contact keeps its CSV origin and validated employer domain privately; manual
prospects and rosters cannot assign them, and a duplicate row, similar ID or missing fit is no import. When a
domain exclusion applies, imports and contacts without a known employer domain are held, and the domain is
never inferred from a profile, linked page, route or permission edit.

An operator may verify a missing employer domain on a reviewed CSV origin without changing the person,
company, audience, profiles, sources, permission, introduction or scope, or replacing a known domain. It needs
a separate adult review, a supplied public employer domain and an exact employer-name fact from a current,
usable, direct page on that host or its www alias, captured within the last 30 UTC dates; supplied HTML counts
only in simulation, personal, shared, restricted, redirected and private sources are refused, domain
exclusions apply to both aliases, and a work email on file must agree.

The operator attests to the exact private decision after the capture, bound to the contact, original receipt,
brief revision, mode, permission history, employer, capture and outstanding messages, and a changed capture or
replaced attestation invalidates the named reviewer's preview. Freezes, suppression, restricted professional
data, unresolved deliveries and any applicable exclusion, including an earlier corrected segment, refuse it.
The original receipt and evidence digests stay; every fit dimension and decision clears, the score is
recomputed without new sources, points or permission, no older draft or approval is reused, and the fit review
applies before new outreach.

```rules
Check prospectBatch(eligible of integer, rejected of integer, fresh of boolean, rosterReady of boolean) when
  eligible is greater than 0 and rejected is 0 and fresh and rosterReady.

Check lawNoPartialProspectImport(eligible of integer, rejected of integer, fresh of boolean, rosterReady of boolean) when
  (rejected is greater than 0 or not(fresh) or not(rosterReady)) implies
    not(prospectBatch(eligible, rejected, fresh, rosterReady)).

Check employerCheckable(fromCsv of boolean, hasEmployer of boolean, domainRules of boolean) when
  not(fromCsv) or hasEmployer or not(domainRules).

Check lawUnknownEmployerHeld(domainRules of boolean) when
  domainRules implies not(employerCheckable(true, false, domainRules)).

Check employerCorrection(imported of boolean, known of boolean, matchesEmployer of boolean,
    compatible of boolean, eligible of boolean, outstanding of boolean) when
  imported and not(known) and matchesEmployer and compatible and eligible and not(outstanding).

Check lawNoEmployerReplacement(imported of boolean, matchesEmployer of boolean, compatible of boolean,
    eligible of boolean, outstanding of boolean) when
  not(employerCorrection(imported, true, matchesEmployer, compatible, eligible, outstanding)).

Check lawOnlyMissingCsvEmployer(imported of boolean, known of boolean, matchesEmployer of boolean,
    compatible of boolean, eligible of boolean, outstanding of boolean) when
  employerCorrection(imported, known, matchesEmployer, compatible, eligible, outstanding)
    implies (imported and not(known) and matchesEmployer and compatible and eligible and not(outstanding)).

Check employerProof(usable of boolean, fresh of boolean, capture of integer, attestation of integer,
    reviewed of boolean, exact of boolean) when
  usable and fresh and researchRenewed(capture, attestation) and reviewed and exact.

Check lawEmployerNeedsLaterReview(usable of boolean, fresh of boolean, capture of integer, attestation of integer,
    reviewed of boolean, exact of boolean) when
  employerProof(usable, fresh, capture, attestation, reviewed, exact)
    implies (usable and fresh and capture is greater than 0 and attestation is greater than capture and reviewed and exact).
```

### Review first-party inquiries without granting permission

An owner can review one private first-party form record for the product's exact HTTPS origin, mode and
audience, with a unique opaque submission reference, a distinct proof per event and an exact named review. A
request must be less than 30 days old and from a verified adult, may reuse only one fresh matching profile in
the product, and refuses conflicting identities, ambiguous aliases, owned addresses, exclusions, suppression
and duplicate open requests. A new profile starts in research with no permission or fit, and an inquiry never
changes fit, permissions, appointments, stages or outcomes.

Pending requests show in due order, the first review due 24 hours after submission even during a hold. An
answer counts only on an independently confirmed, reviewed and receipted email created after intake for the
exact contact, route and campaign, and each response is used once. A verified withdrawal blocks linked routes
even during a pause or before intake, when it records only a private receipt and suppression guard, and may
follow an answer. Forgetting removes personal history and keeps one-way replay guards.

```rules
Check inquiryPurpose(motion of string, purpose of string, role of string) when
  (motion is "product" and purpose is "demo" and role is "buyer") or
  (motion is "gpu" and purpose is "capacity" and role is "buyer") or
  (motion is "job" and purpose is "job" and (role is "employer" or role is "recruiter")) or
  (motion is "recruit" and purpose is "application" and role is "candidate") or
  (motion is "fundraise" and purpose is "funding" and role is "investor").

Check inquiryIntake(active of boolean, scoped of boolean, identity of boolean, blocked of boolean,
    pending of boolean, seen of integer, nowAt of integer) when
  active and scoped and identity and not(blocked) and not(pending) and seen is greater than 0 and
    freshObservation(seen, nowAt, 30 times dayMs).

Check inquiryAnswer(bound of boolean, confirmed of boolean, receipt of boolean, unique of boolean,
    intake of integer, created of integer, verified of integer, nowAt of integer) when
  bound and confirmed and receipt and unique and intake is greater than 0 and
    intake is at most created and created is at most verified and verified is at most nowAt.

Check inquiryTransition(prior of string, changeKind of string, matched of boolean, freshProof of boolean, valid of boolean) when
  matched and freshProof and valid and
    ((changeKind is "submit" and prior is "") or
     (changeKind is "answer" and prior is "submit") or
     (changeKind is "withdraw" and (prior is "" or prior is "submit" or prior is "answer"))).

Compute previewCommit(valid of boolean, confirmed of boolean, exact of boolean) returning string using
  if (not(valid)) "refuse"
  else if (not(confirmed)) "preview"
  else if (exact) "record"
  else "refuse".

Compute inquiryDecision(valid of boolean, supplied of boolean, exact of boolean, owner of boolean) returning string using
  previewCommit(valid and supplied is owner, supplied, exact).

Compute inquiryDue(seen of integer) returning integer using seen plus dayMs.

Check lawInquiryNoRestrictedIntake(active of boolean, scoped of boolean, identity of boolean, seen of integer, nowAt of integer) when
  not(inquiryIntake(active, scoped, identity, true, false, seen, nowAt)).

Check lawInquiryNoUnconfirmedAnswer(bound of boolean, intake of integer, created of integer, verified of integer, nowAt of integer) when
  not(inquiryAnswer(bound, false, true, true, intake, created, verified, nowAt)).

Check lawInquiryWithdrawalStops(changeKind of string, valid of boolean) when
  not(inquiryTransition("withdraw", changeKind, true, true, valid)).

Check lawInquiryNoProofReplay(prior of string, changeKind of string, matched of boolean) when
  not(inquiryTransition(prior, changeKind, matched, false, true)).

Check lawInquiryNeedsOwner(valid of boolean, exact of boolean) when
  inquiryDecision(valid, true, exact, false) is "refuse" and
    inquiryDecision(valid, true, false, true) is "refuse".
```

### An out-of-network candidate is invited once, after value and a positive signal

The candidate is a confirmed adult scoring 70 to 100 with a safe contact, and intake is not paused. A
first-party inquiry is such a candidate: its submission is the positive signal, a confirmed answer is the
value delivered, and a permission review is the one invitation.

```rules
Value minIntakeQualityScore of integer equals 70.

Check outOfNetworkCandidatePromotable(adult of boolean, qualityScore of integer, valueDelivered of boolean,
    explicitPositiveSignal of boolean, contactSafe of boolean, queuePaused of boolean, priorInviteCount of integer) when
  adult and qualityScore is at least minIntakeQualityScore and qualityScore is at most 100 and valueDelivered
    and explicitPositiveSignal and contactSafe and not(queuePaused) and priorInviteCount is 0.

Check lawIntakeRequiresAdultQualityValueAndOnceOnly(adult of boolean, qualityScore of integer, valueDelivered of boolean,
    explicitPositiveSignal of boolean, contactSafe of boolean, queuePaused of boolean, priorInviteCount of integer) when
  outOfNetworkCandidatePromotable(
    adult, qualityScore, valueDelivered,
    explicitPositiveSignal, contactSafe, queuePaused, priorInviteCount
  ) implies (
    adult
      and qualityScore is at least minIntakeQualityScore
      and valueDelivered
      and explicitPositiveSignal
      and contactSafe
      and not(queuePaused)
      and priorInviteCount is 0
  ).

Value qualityScoreValues equals Set(-1, 40, 69, 70, 95, 101).
Value priorInviteCountValues equals Set(-1, 0, 1, 2).
```

### A match needs an approved selection and credit room

Matching a profile needs a selected search result and an approved decision, and lockdown, suppression and
known minors block every call. Matching a profile spends one paid credit, so it needs billing armed and room
in the daily and monthly caps.

```rules
Check matchCreditsWithinCaps(creditsUsedToday of integer, requestedCredits of integer, dailyCreditCap of integer,
    creditsUsedMonth of integer, monthlyCreditCap of integer, billingArmed of boolean) when
  requestedCredits is 0 or (
    billingArmed
      and roomFor(creditsUsedToday, requestedCredits, dailyCreditCap)
      and roomFor(creditsUsedMonth, requestedCredits, monthlyCreditCap)
  ).

Check matchCreditsAuthorized(creditsUsedToday of integer, requestedCredits of integer, dailyCreditCap of integer,
    creditsUsedMonth of integer, monthlyCreditCap of integer, billingArmed of boolean, lockdown of boolean, isSuppressed of boolean,
    isKnownMinor of boolean) when
  requestedCredits is at least 0 and creditsUsedToday is at least 0 and creditsUsedMonth is at least 0 and dailyCreditCap is at least 0
    and monthlyCreditCap is at least 0 and not(lockdown) and not(isSuppressed) and not(isKnownMinor)
    and matchCreditsWithinCaps(creditsUsedToday, requestedCredits, dailyCreditCap, creditsUsedMonth, monthlyCreditCap, billingArmed).

Check lawMatchCreditsRespectCapsAndSafety(creditsUsedToday of integer, requestedCredits of integer,
    dailyCreditCap of integer, creditsUsedMonth of integer, monthlyCreditCap of integer, billingArmed of boolean, lockdown of boolean,
    isSuppressed of boolean, isKnownMinor of boolean) when
  matchCreditsAuthorized(
    creditsUsedToday, requestedCredits, dailyCreditCap,
    creditsUsedMonth, monthlyCreditCap, billingArmed,
    lockdown, isSuppressed, isKnownMinor
  ) implies (
    not(lockdown)
      and not(isSuppressed)
      and not(isKnownMinor)
      and matchCreditsWithinCaps(creditsUsedToday, requestedCredits, dailyCreditCap, creditsUsedMonth, monthlyCreditCap, billingArmed)
  ).

Value creditsUsedTodayValues equals Set(-1, 0, 49, 50).
Value requestedCreditsValues equals Set(-1, 0, 1, 5).
Value dailyCreditCapValues equals Set(0, 50).
Value creditsUsedMonthValues equals Set(-1, 0, 999, 1000).
Value monthlyCreditCapValues equals Set(0, 1000).

Check matchAllowed(selected of boolean, approved of boolean, dayUsed of integer, dayCap of integer, monthUsed of integer, monthCap of integer,
  armed of boolean, paused of boolean, blocked of boolean, minor of boolean) when
  selected and approved and matchCreditsAuthorized(dayUsed, 1, dayCap, monthUsed, monthCap, armed, paused, blocked, minor).

Check lawNoUnapprovedMatch(dayUsed of integer, dayCap of integer, monthUsed of integer, monthCap of integer, armed of boolean) when
  not(matchAllowed(true, false, dayUsed, dayCap, monthUsed, monthCap, armed, false, false, false)).
```

### A match must keep the selected employer

A matched profile must be in scope, name the selected employer and match the expected domain when one is
given. A changed employer invalidates the match.

```rules
Check matchEmployer(selected of string, observed of string, expectedDomain of string, actualDomain of string, inScope of boolean) when
  inScope and selected is not "" and selected is observed and (expectedDomain is "" or expectedDomain is actualDomain).

Check lawMatchRejectsEmployerChange(selected of string, observed of string, expectedDomain of string, actualDomain of string) when
  (selected is not observed or (expectedDomain is not "" and expectedDomain is not actualDomain))
    implies not(matchEmployer(selected, observed, expectedDomain, actualDomain, true)).
```

### Match one reviewed shortlist employer without losing the evidence

A shortlist match needs the product, a current reviewed employer binding, one exact, adult-confirmed Apollo
search selection, a named reviewer and explicit authorization of at most one credit. The search is scoped to
that single employer domain with a company name matching the reviewed source; a masked result relies on the
exact domain filter only when it omits the domain, and a cached or returned profile must supply that domain.
The shortlist, employer evidence and restrictions are rechecked on the current UTC clock in the reservation
transaction, cached results included, and anything stale, changed, suppressed or mismatched is refused before
credit is reserved under the ordinary Apollo budget and cache rules.

A response is rechecked too: a change while a match is outstanding neither makes the result usable nor frees
the credit, and an uncertain credit waits for reconciliation. A match never authorizes an import, a send or
contact.

```rules
Check shortlistDomain(expectedHost of string, filterHost of string, candidateHost of string, searching of boolean) when
  expectedHost is not "" and filterHost is expectedHost
    and (candidateHost is expectedHost or (searching and candidateHost is "")).

Check lawShortlistNamesReturnedDomain(expectedHost of string, filterHost of string, candidateHost of string) when
  shortlistDomain(expectedHost, filterHost, candidateHost, false)
    implies (expectedHost is not "" and candidateHost is expectedHost and filterHost is expectedHost).

Check lawShortlistMasksOnlySearch(expectedHost of string, filterHost of string, candidateHost of string, searching of boolean) when
  (shortlistDomain(expectedHost, filterHost, candidateHost, searching) and candidateHost is not expectedHost)
    implies (searching and candidateHost is "" and filterHost is expectedHost).

Check shortlistMatch(ready of boolean, aligned of boolean, unchanged of boolean, sameDomain of boolean,
    sameName of boolean, restricted of boolean, maximumCredits of integer) when
  ready and aligned and unchanged and sameDomain and sameName
    and not(restricted) and maximumCredits is 1.

Check lawNoStaleShortlistMatch(ready of boolean, aligned of boolean, unchanged of boolean,
    sameDomain of boolean, sameName of boolean, restricted of boolean, maximumCredits of integer) when
  shortlistMatch(ready, aligned, unchanged, sameDomain, sameName, restricted, maximumCredits)
    implies (ready and aligned and unchanged and not(restricted)).

Check lawOnlyOneReviewedEmployer(ready of boolean, aligned of boolean, unchanged of boolean,
    sameDomain of boolean, sameName of boolean, restricted of boolean, maximumCredits of integer) when
  shortlistMatch(ready, aligned, unchanged, sameDomain, sameName, restricted, maximumCredits)
    implies (sameDomain and sameName and maximumCredits is 1).
```

### Save reviewed Apollo matches as research contacts

A local import takes 1 to 25 selected profiles for one product, segment, role and time zone. Each needs a
current verified business match, its selection fingerprint and a dated fact naming that employer on its own
public site, present in the latest direct observation; supplied HTML counts only in simulation, and the adults
are reviewed independently. Each match keeps its exact linked routes, and an expanded identity, a route shared
in the batch or owned elsewhere in the workspace, a suppressed route or an excluded contact is refused without
identifying the person, product or row.

A named operator commits only the whole unchanged private preview, bound to the ordered selections, matches,
employer observations and capture order, product, brief revision, mode and destination, and everything is
rechecked in one transaction. The verified employer is kept for later exclusion and affiliation checks, and
outreach still needs separate fit and permission reviews.

```rules
Check apolloImportMember(verified of boolean, employer of boolean, exactRoutes of boolean,
    owned of boolean, restricted of boolean) when
  verified and employer and exactRoutes and not(owned) and not(restricted).

Check apolloImportReady(count of integer, eligible of integer, operating of boolean,
    mapped of boolean, distinct of boolean) when
  count is at least 1 and count is at most maxSelection and eligible is count and operating and mapped and distinct.

Check apolloImportAllowed(count of integer, eligible of integer, operating of boolean,
    mapped of boolean, distinct of boolean, exact of boolean, reviewed of boolean) when
  apolloImportReady(count, eligible, operating, mapped, distinct) and exact and reviewed.

Check lawApolloImportKeepsOwnership(verified of boolean, employer of boolean,
    exactRoutes of boolean, owned of boolean, restricted of boolean) when
  (owned or restricted or not(exactRoutes)) implies
    not(apolloImportMember(verified, employer, exactRoutes, owned, restricted)).

Check lawApolloImportIsAtomic(count of integer, eligible of integer, operating of boolean,
    mapped of boolean, distinct of boolean, exact of boolean, reviewed of boolean) when
  apolloImportAllowed(count, eligible, operating, mapped, distinct, exact, reviewed)
    implies (eligible is count and eligible is greater than 0 and eligible is at most maxSelection and
      operating and mapped and distinct and exact and reviewed).
```

### Honor employer-site suppression on Apollo outreach

An imported Apollo contact's outreach checks the exact recorded employer page and both forms of the employer
home page at draft, approval and release, and holds when the page is missing or the site is suppressed or
excluded. The same homepage with or without www and a trailing slash is one site. A workspace site stop
applies across products to an exact copy of the Apollo ID or verified work email, including addresses stored
under another channel, without disclosing the other product; brief exclusions stay local.

A personal stop stays on the person's linked routes and never becomes a company-wide stop through a website on
the record, and a shared employer page is employer evidence, not the individual's identity. Direct website
stops cover equivalent addresses, an existing site stop is never downgraded, and the person's opt-out and
inbound reconciliation stay available.

```rules
Check employerStopIsPersonal(existsAlready of boolean, personal of boolean, directSite of boolean) when
  not(directSite) and (not(existsAlready) or personal).

Check employerReference(apollo of boolean, workplace of boolean, employerPage of boolean) when
  apollo and workplace and employerPage.

Check lawEmployerReferenceRequiresWorkIdentity(apollo of boolean, workplace of boolean, employerPage of boolean) when
  employerReference(apollo, workplace, employerPage) implies (apollo and workplace and employerPage).

Check apolloAliasHeld(samePerson of boolean, sameAddress of boolean, siteStopped of boolean) when
  (samePerson or sameAddress) and siteStopped.

Check lawEmployerSiteStopPersists(directSite of boolean) when
  not(employerStopIsPersonal(true, false, directSite)).

Check lawPersonalStopNeverExpandsToEmployer(existsAlready of boolean) when
  employerStopIsPersonal(existsAlready, true, false) and not(employerStopIsPersonal(existsAlready, true, true)).

Check lawApolloAliasNeedsExactMatch(siteStopped of boolean) when
  not(apolloAliasHeld(false, false, siteStopped)) and apolloAliasHeld(false, true, true) and apolloAliasHeld(true, false, true).

Check apolloOutreachSite(imported of boolean, missing of boolean, restricted of boolean) when
  not(imported) or (not(missing) and not(restricted)).

Check lawNoSuppressedApolloSite(missing of boolean) when not(apolloOutreachSite(true, missing, true)).

Check lawApolloSiteIndependentWithoutImport(missing of boolean, restricted of boolean) when
  apolloOutreachSite(false, missing, restricted).
```

### Select imported buyers for one reviewed shortlist employer

Review one current product or GPU employer binding with its committed Apollo import receipt, campaign and
contact route, and choose 1 to 25 distinct Apollo person IDs. Each resolves, in input order, to one distinct
local buyer in that audience on the exact receipt, professional identity, employer name and domain, audience,
route, current verified match and linked identities; similar names, higher scores or another audience never
substitute. Any missing, ambiguous, restricted or stale buyer refuses the whole selection, with no fallback
contact.

The private result shows each matched local ID and its first unresolved review, checking fit, permission and
qualification in that order. A configured campaign needs explicit campaign permission and a single ready open
opportunity in it, GPU sales always need an opportunity, and an unscoped product sale may proceed without one;
only then is a pilot preview suggested.

```rules
Check shortlistBuyer(currentEmployer of boolean, forSale of boolean, exactImport of boolean,
  sameCompany of boolean, sameAudience of boolean, buyer of boolean, restricted of boolean) when
  currentEmployer and forSale and exactImport and sameCompany and sameAudience and buyer and not(restricted).

Check shortlistBuyerSelection(total of integer, uniquePeople of integer, matched of integer, localIds of integer) when
  total is at least 1 and total is at most maxSelection and total is uniquePeople and matched is total and localIds is total.

Compute shortlistBuyerStep(fit of boolean, permission of boolean, qualified of boolean) returning string using
  if (not(fit)) "fit-review" else if (not(permission)) "permission-review"
  else if (not(qualified)) "qualification-review" else "pilot-review".

Check lawShortlistBuyerRequiresExactEmployer(currentEmployer of boolean, exactImport of boolean,
  sameCompany of boolean, sameAudience of boolean, restricted of boolean) when
  shortlistBuyer(currentEmployer, true, exactImport, sameCompany, sameAudience, true, restricted) implies
    (currentEmployer and exactImport and sameCompany and sameAudience and not(restricted)).

Check lawNoPartialBuyerSelection(total of integer, uniquePeople of integer, matched of integer, localIds of integer) when
  shortlistBuyerSelection(total, uniquePeople, matched, localIds) implies
    (total is greater than 0 and total is at most maxSelection and uniquePeople is total and matched is total and localIds is total).

Check lawPilotBuyerNeedsAllReviews(fit of boolean, permission of boolean, qualified of boolean) when
  (shortlistBuyerStep(fit, permission, qualified) is "pilot-review") implies (fit and permission and qualified).
```

### Review progress across shortlisted employers

One private read resumes a product or GPU sales queue from one saved shortlist, committed Apollo import,
campaign and route, with an owner-only review file, 1 to 10 distinct employer positions and 1 to 25 distinct
people in total, at least one per position and none repeated across employers. Each employer and its buyers
are rechecked together under the single-employer selection rule; a held group shows only its position and
hold, order is preserved, and valid groups show only opaque local contact IDs, review steps and command names.
The buyers page groups them by what they need, most urgent first. It names employers by position and shortens
long contact IDs, and it warns against sending from the list unless outreach is permitted.

Progress is checked on the exact product, buyer, destination, route and campaign, and outstanding receipts,
restrictions and replies always point to the agenda, even for held groups. An exact outstanding attempt is
reconciled first, ambiguous or bounced evidence goes to review, and open or delivered work for the buyer or a
linked address, including silent delivery under another route or campaign, leads only to an opaque agenda
check. Erased records are disregarded, and no other product, campaign or address is credited.

An existing draft or approval is reviewed before anything new is prepared, lapsed checks on pending work or an
unanswered response are flagged, and a pending message tied to a replaced fit review needs evidence review
even when the new review is positive. Only receipt-backed confirmations and matched human replies along the
same thread, checked by parent and account, count; an unanswered response differs from an answered
conversation and from confirmation alone, cancellation needs history review, and only a buyer with no such
work returns to fit, permission, qualification or pilot review.

```rules
Check buyerQueueScope(groups of integer, positions of integer, runs of integer, people of integer, distinctPeople of integer) when
  groups is at least 1 and groups is at most 10 and positions is groups and runs is 1 and
    people is at least groups and people is at most maxSelection and distinctPeople is people.

Check buyerQueueConflict(related of boolean, exact of boolean, erased of boolean, cancelled of boolean, sameCampaign of boolean) when
  related and not(exact or erased) and (sameCampaign or not(cancelled)).

Check buyerQueueEvidence(sent of integer, verified of integer, complete of boolean, disputed of boolean,
  reported of integer, credited of integer) when
  sent is verified and complete and not(disputed) and reported is credited.

Check buyerQueueStaleFit(message of boolean, pending of boolean, matches of boolean) when
  message and pending and not(matches).

Check lawBuyerQueueHoldReplacedFit(message of boolean, pending of boolean) when
  (buyerQueueStaleFit(message, pending, false) is (message and pending)) and
    not(buyerQueueStaleFit(message, pending, true)).

Compute buyerQueueProgress(unresolved of boolean, held of boolean, conflict of boolean, draft of boolean, approved of boolean,
  confirmed of boolean, human of boolean, unanswered of boolean, cancelled of boolean, reviewStep of string) returning string using
  if (unresolved) "receipt-review"
  else if (held) "evidence-review"
  else if (conflict or (draft and approved)) "agenda-review"
  else if ((draft or approved or unanswered) and reviewStep is not "pilot-review") "evidence-review"
  else if (draft) "draft-review"
  else if (approved) "approval-review"
  else if (confirmed and human and unanswered) "response-review"
  else if (confirmed and human) "conversation-history"
  else if (confirmed) "confirmed"
  else if (cancelled) "cancellation-review"
  else reviewStep.

Compute buyerQueueCommand(progress of string) returning string using
  if (progress is "fit-review" or progress is "permission-review") "contact-review"
  else if (progress is "qualification-review") "opportunity-preview"
  else if (progress is "pilot-review") "launch-run"
  else if (progress is "confirmed" or progress is "conversation-history" or progress is "cancellation-review") "status"
  else "agenda".

Check lawBuyerQueueBoundaries(groups of integer, positions of integer, runs of integer, people of integer, distinctPeople of integer) when
  buyerQueueScope(groups, positions, runs, people, distinctPeople) implies
    (groups is greater than 0 and groups is at most 10 and positions is groups and runs is 1 and
      people is at least groups and people is at most maxSelection and distinctPeople is people).

Check lawBuyerQueueValidRange(groups of integer, people of integer) when
  (groups is at least 1 and groups is at most 10 and people is at least groups and people is at most maxSelection)
    implies buyerQueueScope(groups, groups, 1, people, people).

Check lawBuyerQueueAliasHeld(sameCampaign of boolean) when
  buyerQueueConflict(true, false, false, false, sameCampaign) and
    not(buyerQueueConflict(true, false, true, false, sameCampaign)).

Check lawBuyerQueueCompleteThread(sent of integer, verified of integer, complete of boolean, disputed of boolean,
  reported of integer, credited of integer) when
  buyerQueueEvidence(sent, verified, complete, disputed, reported, credited) implies
    (sent is verified and complete and not(disputed) and reported is credited).

Check lawBuyerQueueReceiptFirst(held of boolean, conflict of boolean, draft of boolean, approved of boolean,
  confirmed of boolean, human of boolean, unanswered of boolean, cancelled of boolean) when
  buyerQueueProgress(true, held, conflict, draft, approved, confirmed, human, unanswered, cancelled, "pilot-review") is "receipt-review".

Check lawBuyerQueueCheckEvidenceFirst(conflict of boolean, approved of boolean, unanswered of boolean) when
  buyerQueueProgress(false, true, conflict, false, approved, true, true, unanswered, false, "pilot-review") is "evidence-review".

Check lawBuyerQueueReviewExpiredPermission(approved of boolean) when
  buyerQueueProgress(false, false, false, not(approved), approved, false, false, false, false, "permission-review") is "evidence-review".

Check lawBuyerQueueUnansweredNeedsConfirmedHuman(confirmed of boolean, human of boolean, unanswered of boolean) when
  (buyerQueueProgress(false, false, false, false, false, confirmed, human, unanswered, false, "pilot-review") is "response-review")
    implies (confirmed and human and unanswered).

Check lawBuyerQueueNoRepeatPilot(unresolved of boolean, held of boolean, conflict of boolean, draft of boolean, approved of boolean,
  confirmed of boolean, cancelled of boolean) when
  (buyerQueueCommand(buyerQueueProgress(unresolved, held, conflict, draft, approved, confirmed, false, false, cancelled, "pilot-review")) is "launch-run")
    implies not(unresolved or held or conflict or draft or approved or confirmed or cancelled).
```

### Say only what a domain check read

A lookup that times out or fails is not an empty answer. A domain gets a grade only when its mail, SPF and
DMARC records were all read, and one failed read means no grade and no advice. An SPF record that redirects
takes its ending from the other domain's record, and nothing is added after a redirect. A subdomain without
its own DMARC record inherits its parent's. A domain that accepts mail does not prove that a mailbox exists. A domain that only forwards incoming mail is
not ready to send, even when each of its records is valid.

```rules
Check domainReadyToSend(graded of boolean, valid of boolean, forwardsOnly of boolean) when graded and valid and not(forwardsOnly).
Check lawForwardingIsNotSending(graded of boolean, valid of boolean) when not(domainReadyToSend(graded, valid, true)).
Check domainGraded(mailRead of boolean, spfRead of boolean, dmarcRead of boolean) when mailRead and spfRead and dmarcRead.
Check spfAdvice(read of boolean, redirected of boolean, open of boolean) when read and not(redirected) and open.
Check mailboxProven(domainAccepts of boolean, confirmed of boolean) when domainAccepts and confirmed.
Check lawFailedLookupHasNoGrade(spfRead of boolean, dmarcRead of boolean) when not(domainGraded(false, spfRead, dmarcRead)).
Check lawRedirectIsNeverRewritten(read of boolean, open of boolean) when not(spfAdvice(read, true, open)).
Check lawDomainProvesNoMailbox(domainAccepts of boolean) when not(mailboxProven(domainAccepts, false)).
```

## Story: Lease a healthy account

> As an operator, I want every session to run on one healthy device
> bound to its product, and a security challenge to pause all further work
> until a person resolves it.

### Warm-up caps never decrease

A device takes no actions before day 1, then 5 a day through day 3, 12 through day 7, 25 through day 14, 50
through day 30 and 80 after. A Gmail sender sends 5 a day through day 3, including day 0, 15 through day 7, 30
through day 14 and 50 after; a positive override can only lower its cap.

```rules
Compute warmupDailyCap(warmupDay of integer) returning integer using
  if (warmupDay is less than 1) 0
  else if (warmupDay is at most 3) 5
  else if (warmupDay is at most 7) 12
  else if (warmupDay is at most 14) 25
  else if (warmupDay is at most 30) 50
  else 80.

Check lawWarmupCapMonotone(dayA of integer, dayB of integer) when
  (dayA is at most dayB) implies (warmupDailyCap(dayA) is at most warmupDailyCap(dayB)).

Value gmailWarmupHardCap of integer equals 50.

Compute gmailWarmupDailyCap(gmailWarmupDay of integer) returning integer using
  if (gmailWarmupDay is at most 3) 5
  else if (gmailWarmupDay is at most 7) 15
  else if (gmailWarmupDay is at most 14) 30
  else gmailWarmupHardCap.

Compute effectiveGmailDailyCap(gmailWarmupDay of integer, maxCapOverride of integer) returning integer using
  Let staged be gmailWarmupDailyCap(gmailWarmupDay)
  if (maxCapOverride is greater than 0 and maxCapOverride is less than staged) maxCapOverride else staged.

Check lawGmailWarmupMonotone(gmailDayA of integer, gmailDayB of integer) when
  (gmailDayA is at most gmailDayB) implies (gmailWarmupDailyCap(gmailDayA) is at most gmailWarmupDailyCap(gmailDayB)).

Check lawGmailWarmupBoundedByHardCap(gmailWarmupDay of integer, maxCapOverride of integer) when
  Let cap be effectiveGmailDailyCap(gmailWarmupDay, maxCapOverride)
  cap is greater than 0 and cap is at most gmailWarmupHardCap.

Value gmailWarmupDayValues equals Set(0, 1, 3, 4, 7, 8, 14, 15, 30).
Value gmailDayAValues equals gmailWarmupDayValues.
Value gmailDayBValues equals gmailWarmupDayValues.
Value maxCapOverrideValues equals Set(-1, 0, 3, 10, 50, 80).
```

### Keep account profiles without their secrets

For each project, record which browser profile, sender and channel an account uses, its type, who looks after it
in the owner's own words, and whether it is signed in. Accounts saved by an earlier version appear in the same
list with their owner, browser profile and sign-in state. A login is named only by its password manager item. An
ordinary name with a number, such as `chrome-profile-1`, is fine. Refuse any field that looks like a password, a key,
a code or a recovery phrase, and never repeat it.

An account is never saved with the address or handle of someone in the records or on the stop list. Only an
enrolled sender, or an account a person saved, counts as the project's own when someone asks to stop. An account an
agent saved protects nobody, and an agent cannot remove or readdress an account a person saved.

```rules
Check senderOwned(enrolled of boolean, agent of boolean) when enrolled or not(agent).
Check lawAgentAccountStopsNobodysOptOut(agent of boolean) when agent implies not(senderOwned(false, agent)).
Check accountProfileKept(reference of boolean, secret of boolean) when reference and not(secret).
Check lawProfileHoldsNoSecret(reference of boolean) when not(accountProfileKept(reference, true)).
```

### A phone step needs the device online, unleased, safe, under its warm-up cap and free of takeover, lockdown and STOP

A phone is safe between 35 and 80 percent battery and 0 and 41 °C.

```rules
Value deviceBatteryMin of integer equals 35.
Value deviceBatteryMax of integer equals 80.
Value deviceTempMinC of integer equals 0.
Value deviceTempMaxC of integer equals 41.

Check deviceBatterySafe(batteryPct of integer, tempC of integer) when
  batteryPct is at least deviceBatteryMin and batteryPct is at most deviceBatteryMax and tempC is at least deviceTempMinC
    and tempC is at most deviceTempMaxC.

Check deviceStepDispatchable(deviceOnline of boolean, leasedByOther of boolean, needsTakeover of boolean, batteryPct of integer,
    tempC of integer, actionsToday of integer, warmupDay of integer, lockdown of boolean, targetStopped of boolean) when
  deviceOnline and not(leasedByOther) and not(needsTakeover) and deviceBatterySafe(batteryPct, tempC)
    and underCap(actionsToday, warmupDailyCap(warmupDay)) and not(lockdown) and not(targetStopped).

Check lawHotOrLowBatteryBlocked(deviceOnline of boolean, leasedByOther of boolean, needsTakeover of boolean,
    batteryPct of integer, tempC of integer, actionsToday of integer, warmupDay of integer, lockdown of boolean, targetStopped of boolean) when
  (batteryPct is less than deviceBatteryMin or batteryPct is greater than deviceBatteryMax or tempC is less than deviceTempMinC or tempC is greater than deviceTempMaxC) implies
    not(deviceStepDispatchable(deviceOnline, leasedByOther, needsTakeover, batteryPct, tempC, actionsToday, warmupDay, lockdown, targetStopped)).

Check lawLeasedOrStoppedDeviceBlocked(deviceOnline of boolean, leasedByOther of boolean, needsTakeover of boolean,
    batteryPct of integer, tempC of integer, actionsToday of integer, warmupDay of integer, lockdown of boolean, targetStopped of boolean) when
  (not(deviceOnline) or leasedByOther or lockdown or targetStopped) implies
    not(deviceStepDispatchable(deviceOnline, leasedByOther, needsTakeover, batteryPct, tempC, actionsToday, warmupDay, lockdown, targetStopped)).

Check lawTakeoverBlocksDeviceStep(deviceOnline of boolean, leasedByOther of boolean, batteryPct of integer, tempC of integer,
    actionsToday of integer, warmupDay of integer, lockdown of boolean, targetStopped of boolean) when
  not(deviceStepDispatchable(
    deviceOnline, leasedByOther, true, batteryPct, tempC, actionsToday, warmupDay, lockdown, targetStopped
  )).

Value batteryPctValues equals Set(20, 34, 35, 55, 80, 81, 92).
Value tempCValues equals Set(-1, 0, 32, 41, 42, 45).
Value actionsTodayValues equals Set(-1, 0, 4, 5, 12, 80).
Value warmupDayValues equals Set(0, 1, 3, 4, 7, 8, 14, 15, 30, 31).
Value dayAValues equals warmupDayValues.
Value dayBValues equals warmupDayValues.
```

### A session needs a safe device lease and no challenge

A session needs a safe device lease: everything a phone step needs, no VoIP SIM, and 1 to 300 seconds long. A
challenge holds its account and blocks every session until a person resolves it.

```rules
Value deviceLeaseMaxSeconds of integer equals 300.

Check deviceLeaseDurationAndCarrierSafe(leaseSeconds of integer, isVoipSim of boolean) when
  leaseSeconds is greater than 0 and leaseSeconds is at most deviceLeaseMaxSeconds and not(isVoipSim).

Check lawVoipOrInvalidLeaseBlocked(deviceOnline of boolean, leasedByOther of boolean, needsTakeover of boolean,
    batteryPct of integer, tempC of integer, actionsToday of integer, warmupDay of integer, lockdown of boolean, targetStopped of boolean,
    leaseSeconds of integer, isVoipSim of boolean) when
  (isVoipSim or leaseSeconds is at most 0 or leaseSeconds is greater than deviceLeaseMaxSeconds) implies
    not(sessionReady(
      deviceOnline, leasedByOther, needsTakeover, batteryPct, tempC,
      actionsToday, warmupDay, lockdown, targetStopped, leaseSeconds, isVoipSim
    )).

Value leaseSecondsValues equals Set(-1, 0, 60, 300, 301).

Check sessionReady(online of boolean, busy of boolean, challenged of boolean, battery of integer, temperature of integer,
    today of integer, day of integer, lockdown of boolean, stopped of boolean, duration of integer, voip of boolean) when
  deviceStepDispatchable(online, busy, challenged, battery, temperature, today, day, lockdown, stopped)
    and deviceLeaseDurationAndCarrierSafe(duration, voip).

Check lawChallengeStopsSession(online of boolean, busy of boolean, battery of integer, temperature of integer, today of integer, day of integer, duration of integer) when
  not(sessionReady(online, busy, true, battery, temperature, today, day, false, false, duration, false)).

Check holdAccount(challenge of boolean, alreadyHeld of boolean) when challenge or alreadyHeld.

Check lawNoHoldWithoutChallenge(challenge of boolean) when
  not(challenge) implies not(holdAccount(challenge, false)).
```

### Bind an enrolled device to one product and one active session

A live account leases only through its enrolled physical device, with the matching device and the same
product; only a simulated account may go without one. A device is free only with no lease, pending dispatch or
unresolved hold on any of its accounts. Its warm-up day is the reported day, capped by the attested day plus
the days since enrollment, so a new account cannot advance it.

```rules
Check handsetBound(simulated of boolean, physical of boolean, enrolled of boolean, sameDevice of boolean, sameProduct of boolean) when
  if (enrolled) physical and sameDevice and sameProduct
  else simulated and sameDevice.

Check handsetFree(leased of boolean, pending of boolean, challenged of boolean) when
  not(leased) and not(pending) and not(challenged).

Compute handsetDay(initialDay of integer, firstDay of integer, utcDay of integer, reportedDay of integer) returning integer using
  if (utcDay is less than firstDay) 0
  else if (initialDay plus utcDay minus firstDay is less than reportedDay) initialDay plus utcDay minus firstDay
  else reportedDay.

Check lawLivePhoneNeedsBinding(physical of boolean, sameDevice of boolean, sameProduct of boolean) when
  not(handsetBound(false, physical, false, sameDevice, sameProduct)).

Check lawCannotShareHandsetAcrossProducts(simulated of boolean, physical of boolean, sameDevice of boolean) when
  not(handsetBound(simulated, physical, true, sameDevice, false)).

Check lawHoldBlocksSiblingLease(pending of boolean, challenged of boolean) when
  not(handsetFree(true, pending, challenged)).

Check lawNewAccountCannotAdvanceRamp(initialDay of integer, firstDay of integer, utcDay of integer, reportedDay of integer) when
  (utcDay is at least firstDay) implies handsetDay(initialDay, firstDay, utcDay, reportedDay) is at most initialDay plus utcDay minus firstDay.
```

### Keep the shared handset quota when the clock moves back

A new lease, preflight or step must be at or after the latest recorded device operation on every account using
the device, even when a lease has expired or was revoked. Only a later UTC day starts a new quota.

```rules
Check handsetClock(storedDay of integer, today of integer, lastAt of integer, nowAt of integer) when
  today is at least storedDay and nowAt is at least lastAt.

Check lawRollbackCannotRestoreQuota(storedDay of integer, today of integer, lastAt of integer, nowAt of integer) when
  (today is less than storedDay or nowAt is less than lastAt) implies not(handsetClock(storedDay, today, lastAt, nowAt)).
```

### Check the placement device before offering a handoff

A due device placement is held when the device is unavailable or its shared daily warm-up quota is spent.
Without a lease it asks for one; with one it asks the holder for a fresh reading.

```rules
Compute placementDevice(leased of boolean, available of boolean, used of integer, level of integer) returning string using
  if (not(available and underCap(used, warmupDailyCap(level)))) "device-held"
  else if (not(leased)) "device-lease"
  else "device-reading".

Check lawNoPlacementWithoutLease(available of boolean, used of integer, level of integer) when
  placementDevice(false, available, used, level) is not "device-reading".

Check lawSharedDeviceQuotaHolds(leased of boolean, available of boolean, used of integer, level of integer) when
  used is at least warmupDailyCap(level) implies placementDevice(leased, available, used, level) is "device-held".
```

### A leased device is rechecked at execution

A device step runs only for the lease holder before expiry, with a matching binding, a reading less than 30
seconds old and a device that may dispatch: online, healthy, within warm-up and with no takeover, lockdown or
stop.

```rules
Check deviceRelease(holder of string, worker of string, leaseUntil of integer, now of integer, matched of boolean,
  observed of integer, online of boolean, battery of integer, temperature of integer, used of integer, day of integer,
  takeover of boolean, paused of boolean, stopped of boolean) when
  matched and ownsWork(holder, worker, leaseUntil, now) and freshObservation(observed, now, 30000)
    and deviceStepDispatchable(online, false, takeover, battery, temperature, used, day, paused, stopped).

Check lawLeaseExpiryPreventsUse(holder of string, expiry of integer, now of integer, observed of integer) when
  (expiry is at most now) implies not(deviceRelease(holder, holder, expiry, now, true, observed, true, 50, 20, 0, 1, false, false, false)).
```

## Story: Measure acquisition

> As a growth lead, I want outcomes tied to their confirmed source and
> compared only on complete evidence.

Every review and report here is read-only: it writes nothing, contacts no one, spends nothing and grants no
permission, and no result implies causation, identity or complete coverage.

### Count each reached recipient once

A recipient enters the response base only for confirmed outreach that reached them, did not hard-bounce and is
not a follow-up. The response rate is responses per recipient in basis points, at most 10,000, zero when
nobody was contacted or responded, and shown only when someone was contacted and no reply awaits review. A
human refusal counts as a response; automated notices and manual opt-outs do not.

Distinct matched human answers to confirmed follow-ups count under the original recipient, account, channel
and campaign, each keeping its own source and following the exact parent chain into the original delivery
period, even after erasure. Direct and follow-up messages report separately beside the combined human total.
An unrelated delivery never replaces a missing or bounced parent, follow-ups never grow the delivery base, and
a bounced follow-up never removes the original delivery.

```rules
Check followUpResponse(reached of boolean, bounced of boolean) when reached and not(bounced).

Check lawNoExtraRecipient(bounced of boolean) when not(followUpResponse(false, bounced)).

Check responseBase(confirmed of boolean, hasRecipient of boolean, bounced of boolean, followUp of boolean) when
  confirmed and hasRecipient and not(bounced) and not(followUp).

Check lawBouncesAreExcluded(confirmed of boolean, hasRecipient of boolean, followUp of boolean) when
  not(responseBase(confirmed, hasRecipient, true, followUp)).

Compute greater(a of integer, b of integer) returning integer using if (a is greater than b) a else b.

Compute lesser(a of integer, b of integer) returning integer using if (a is less than b) a else b.

Compute responseBps(responses of integer, contacted of integer) returning integer using
  if (contacted is at most 0 or responses is at most 0) 0 else if (responses is at least contacted) 10000 else (responses times 10000) divided by contacted.

Check lawEmptyRate(responses of integer) when responseBps(responses, 0) is 0.

Compute shownRate(responses of integer, contacted of integer, ambiguous of integer) returning integer using
  if (contacted is at most 0 or ambiguous is greater than 0) -1 else responseBps(responses, contacted).

Check lawUnresolvedRateHidden(responses of integer, contacted of integer, ambiguous of integer) when
  ambiguous is greater than 0 implies shownRate(responses, contacted, ambiguous) is -1.
```

### Compare replies after seven full days

Measure from each recipient's first confirmed, unbounced delivery in the group; a second message or follow-up
never resets the clock. Each recipient counts at most once for a matched human response and once for a
positive one, by recording time even for a delayed export, including a reply recorded exactly seven days after
first delivery; later human replies count separately. The opt-out, bounce, dispute and exact parent rules
above apply.

Waiting recipients show separately; after seven full days they join the recent group for seven days, then the
previous group for seven days, then the older group, each compared over equally long periods at the snapshot
clock, with reply chronology checked against the specific delivery's confirmation. Rates need a denominator. A
product, campaign and channel group withholds all rates and differences while any reply needs review,
including a pending Gmail parent or an unresolved stop on an unconfirmed handoff, on clock conflicts, and when
a bounce reaches the ledger more than seven days after confirmation. A bounced delivery is always excluded,
and unresolved evidence after erasure counts separately as archived and keeps its hold. Groups stay
independent: after erasure actions group by the deletion event, a reused contact ID never joins two histories,
and counts are never added across groups. Results carry no contact records or message content.

```rules
Compute replyWeek(firstDelivery of integer, now of integer) returning string using
  if (firstDelivery is at most 0 or now is less than firstDelivery) "invalid"
  else if (now minus firstDelivery is less than weekMs) "waiting"
  else if (now minus firstDelivery is less than 2 times weekMs) "recent"
  else if (now minus firstDelivery is less than 3 times weekMs) "previous"
  else "older".

Compute replyWeekTiming(first of integer, delivery of integer, recorded of integer, now of integer) returning string using
  if (first is at most 0 or delivery is less than first or recorded is less than delivery or now is less than recorded) "invalid"
  else if (recorded minus first is greater than weekMs) "later"
  else "in-time".

Check replyWeekComparable(recent of integer, previous of integer) when
  recent is at least 0 and previous is at least 0 and recent is at most 10000 and previous is at most 10000.

Compute replyWeekHolds(ambiguous of integer, clocks of integer, corrections of integer) returning integer using
  if (ambiguous is 0 and clocks is 0 and corrections is 0) 0 else 1.

Check lawReplyWeekReview(ambiguous of integer, clocks of integer, corrections of integer) when
  (ambiguous is greater than 0 or clocks is greater than 0 or corrections is greater than 0)
    implies replyWeekHolds(ambiguous, clocks, corrections) is 1.

Check lawReplyWeekWait(firstDelivery of integer, now of integer) when
  (firstDelivery is greater than 0 and now is at least firstDelivery and now minus firstDelivery is less than weekMs)
    implies replyWeek(firstDelivery, now) is "waiting".

Check lawReplyWeekMature(firstDelivery of integer, now of integer) when
  (replyWeek(firstDelivery, now) is "recent" or replyWeek(firstDelivery, now) is "previous")
    implies (firstDelivery is greater than 0 and now minus firstDelivery is at least weekMs and now minus firstDelivery is less than 3 times weekMs).

Check lawReplyWeekInclusive(verified of integer) when
  verified is greater than 0 implies replyWeekTiming(verified, verified, verified plus weekMs, verified plus weekMs) is "in-time".

Check lawReplyWeekNoRestart(first of integer, delivery of integer, recorded of integer, now of integer) when
  recorded minus first is greater than weekMs implies replyWeekTiming(first, delivery, recorded, now) is not "in-time".

Check lawReplyWeekNoFuture(first of integer, delivery of integer, recorded of integer, now of integer) when
  (now is less than recorded or recorded is less than delivery) implies replyWeekTiming(first, delivery, recorded, now) is "invalid".

Check lawReplyWeekWithhold(recent of integer, previous of integer) when
  (recent is less than 0 or previous is less than 0) implies not(replyWeekComparable(recent, previous)).
```

### Credit only confirmed outreach

Only a confirmed message, reply, comment, post, submission or ad can earn a conversion; research and other
internal work cannot. An open, click or web signal counts only from an active, consented source, and never
when it is automated, such as a mail proxy fetch, or repeated.

```rules
Check attributable(kind of string, confirmed of boolean) when
  confirmed and (kind is "message" or kind is "reply" or kind is "comment"
    or kind is "post" or kind is "submit" or kind is "ad").

Check lawNoAcquisitionFromResearch(confirmed of boolean) when not(attributable("research", confirmed)).

Check countSignal(consent of boolean, active of boolean, automated of boolean, duplicate of boolean) when
  consent and active and not(automated) and not(duplicate).

Check lawNoProxyOpen(consent of boolean, active of boolean, duplicate of boolean) when
  not(countSignal(consent, active, true, duplicate)).

Check lawNoUnconsentedSignal(active of boolean, automated of boolean, duplicate of boolean) when
  not(countSignal(false, active, automated, duplicate)).
```

### Review a preregistered growth experiment

Register the exact control and variant on an active product before the window starts. A guardrail rate above
its ceiling stops the experiment at once. Otherwise it holds until the window closes, the data is complete and
both arms reach the minimum sample. A non-randomized comparison is only descriptive, and a randomized one goes
to review only with verified assignment.

Compare the lift interval with the registered minimum: it meets the minimum, falls below control, falls below
the minimum, or is inconclusive.

```rules
Check experimentRegistration(exact of boolean, active of boolean, now of integer, begins of integer, ends of integer) when
  exact and active and now is less than begins and begins is less than ends.

Check exceedsBps(count of integer, base of integer, ceilingBps of integer) when
  base is greater than 0 and count times 10000 is greater than base times ceilingBps.

Check experimentHarm(events of integer, eligible of integer, ceilingBps of integer) when
  exceedsBps(events, eligible, ceilingBps).

Compute experimentDecision(breach of boolean, closed of boolean, complete of boolean, control of integer, treatment of integer,
  minimum of integer, randomized of boolean, verified of boolean) returning string using
  if (breach) "stop"
  else if (not(closed) or not(complete) or minimum is at most 0 or control is less than minimum or treatment is less than minimum) "hold"
  else if (not(randomized)) "descriptive"
  else if (verified) "review"
  else "hold".

Compute experimentComparison(lowBps of integer, highBps of integer, minimumBps of integer) returning string using
  if (lowBps is greater than highBps or minimumBps is at most 0) "unknown"
  else if (lowBps is at least minimumBps) "meets-minimum"
  else if (highBps is less than 0) "below-control"
  else if (highBps is less than minimumBps) "below-minimum"
  else "inconclusive".

Check lawExperimentStopsForHarm(closed of boolean, complete of boolean, control of integer, treatment of integer,
  minimum of integer, randomized of boolean, verified of boolean) when
  experimentDecision(true, closed, complete, control, treatment, minimum, randomized, verified) is "stop".

Check lawExperimentNeedsClosedWindow(complete of boolean, control of integer, treatment of integer,
  minimum of integer, randomized of boolean, verified of boolean) when
  experimentDecision(false, false, complete, control, treatment, minimum, randomized, verified) is "hold".

Check lawNoUnverifiedIncrementality(closed of boolean, complete of boolean, control of integer, treatment of integer,
  minimum of integer, randomized of boolean) when
  experimentDecision(false, closed, complete, control, treatment, minimum, randomized, false) is not "review".

Check lawRegisterBeforeWindow(exact of boolean, active of boolean, now of integer, begins of integer, ends of integer) when
  now is at least begins implies not(experimentRegistration(exact, active, now, begins, ends)).

Check lawNoHarmWithoutEligible(events of integer, ceilingBps of integer) when
  not(experimentHarm(events, 0, ceilingBps)).

Check lawMeetsMinimumNeedsLowBound(lowBps of integer, highBps of integer, minimumBps of integer) when
  experimentComparison(lowBps, highBps, minimumBps) is "meets-minimum" implies lowBps is at least minimumBps.
```

### Compare session exports with tagged campaign links

For a selected product and campaign, prepare 1 to 25 distinct public placements to one operator-attested
public HTTPS landing page, on channels the brief and chosen audience allow. Ambiguous product paths,
restricted shared hosts, direct messages, managed ads, classified listings and other restricted routes are
excluded. The links are for manual use at approved public placements, including an outlet's published
coverage, never in a direct pitch, in place of the approved link in a provider submission, or as consent or a
mail tracker. Channel and medium values are lowercase; opaque campaign, campaign ID and content tags bind the
reviewed product revision, mode and identity, placement and destination; live scopes use the private operator
identity, simulated links are for exercises only, and private labels stay out of the URL. Reordering
placements keeps the links but changes the review, and a paused product or frozen workspace issues no link.

A report uses a private, consented session export for that exact plan, reading source, medium, campaign ID,
campaign name and ad content together in each row and rejecting unknown or duplicate tuples and invalid
counts. It covers complete calendar days in the declared property time zone, from the day the selected
revision was created, ending before the export and no later than today there; a prior revision is reported
only with its original exact preview and never returns old links. The operator attests to dates and
provenance, and the review binds the plan, period, time zone and file digest; even an empty report needs its
header. A missing row or blank metric is unknown, an explicit zero is reported, a rate needs a nonzero
denominator and known metrics, a total needs every placement, and sessions and engagement stay distinct from
people, purchases, conversions and revenue.

```rules
Compute linkMedium(route of string) returning string using
  if (route is "x" or route is "youtube" or route is "linkedin" or route is "instagram" or
    route is "facebook" or route is "tiktok" or route is "threads" or route is "bluesky" or
    route is "mastodon" or route is "pinterest" or route is "reddit") "social"
  else if (route is "press" or route is "newswire" or route is "creators" or route is "partners" or
    route is "podcast" or route is "referral" or route is "producthunt" or route is "directory" or
    route is "github") "referral"
  else if (route is "events") "event"
  else "".

Check linkPlacement(operating of boolean, sameProduct of boolean, selected of boolean, route of string,
    unique of boolean, placements of integer) when
  operating and sameProduct and selected and linkMedium(route) is not "" and unique
    and placements is at least 1 and placements is at most maxSelection.

Check linkRevision(report of boolean, requested of integer, latestRevision of integer) when
  requested is at least 0 and (requested is latestRevision or (report and requested is less than latestRevision)).

Check linkPeriod(matches of boolean, consent of boolean, since of integer, starts of integer, through of integer,
    exported of integer, today of integer) when
  matches and consent and since is at most starts and starts is at most through and through is less than exported and exported is at most today.

Check linkSessions(exact of boolean, duplicate of boolean, sessions of integer, engaged of integer) when
  exact and not(duplicate) and sessions is at least -1 and engaged is at least -1
    and (sessions is -1 or engaged is at most sessions).

Compute linkEngagement(sessions of integer, engaged of integer) returning integer using
  if (sessions is at most 0 or engaged is less than 0 or engaged is greater than sessions) -1
  else responseBps(engaged, sessions).

Compute linkTotal(placements of integer, observed of integer, totalValue of integer) returning integer using
  if (placements is greater than 0 and observed is placements and totalValue is at least 0) totalValue else -1.

Check lawCampaignLinkRequiresSelection(operating of boolean, sameProduct of boolean, selected of boolean,
    route of string, unique of boolean, placements of integer) when
  linkPlacement(operating, sameProduct, selected, route, unique, placements)
    implies (operating and sameProduct and selected and unique and placements is at least 1 and placements is at most maxSelection).

Check lawNoClassifiedOrRecipientLink(route of string) when
  (route is "craigslist" or route is "email" or route is "sms" or route is "whatsapp")
    implies (linkMedium(route) is "").

Check lawOlderLinksOnlyForReports(report of boolean, requested of integer, latestRevision of integer) when
  linkRevision(report, requested, latestRevision) implies
    (requested is at least 0 and requested is at most latestRevision and (requested is latestRevision or report)).

Check lawSessionReportNeedsFullDays(matches of boolean, consent of boolean, since of integer, starts of integer,
    through of integer, exported of integer, today of integer) when
  linkPeriod(matches, consent, since, starts, through, exported, today)
    implies (matches and consent and since is at most starts and starts is at most through and through is less than exported and exported is at most today).

Check lawSessionsAreScoped(exact of boolean, duplicate of boolean, sessions of integer, engaged of integer) when
  linkSessions(exact, duplicate, sessions, engaged)
    implies (exact and not(duplicate) and (sessions is less than 0 or engaged is at most sessions)).

Check lawUnknownEngagement(sessions of integer, engaged of integer) when
  (sessions is at most 0 or engaged is less than 0 or engaged is greater than sessions) implies (linkEngagement(sessions, engaged) is -1).

Check lawMissingLinkHasNoTotal(placements of integer, observed of integer, totalValue of integer) when
  (observed is not placements or placements is at most 0) implies (linkTotal(placements, observed, totalValue) is -1).
```

### Compare inquiry and outcome sessions by entry placement

Review one consented first-party aggregate export for the exact public link plan, revision, reporting calendar
and owned destination, possibly historical, with the operator attesting to the source, complete days and one
assignment per session at entry, the original preview and an explicit positive session minimum. No link is
returned.

Each full five-tag tuple is used at most once, and a separate unassigned row, required even when empty, holds
untagged entries, conflicting sources and managed ad traffic; an ad statement or shared landing path never
identifies an entry, and unknown tuples, aliases and extra columns are rejected. A session counts once for any
accepted inquiry and independently once for the chosen signup, activation or purchase signal; the counts may
overlap and neither exceeds the sessions.

Counts are whole numbers from zero to one billion; blanks and omitted placements are unknown, and the possible
range must fit the operator's cohort total. A missing session count withholds rates and totals, a total needs
every row, and a rate needs both counts and the minimum, which also applies to the share of exactly tagged
sessions; a measured zero is kept. The review binds the file bytes, plan, period, goal, minimum and control
total, and returns no personal fields, placement labels, raw evidence, unique people, revenue, lift or credit.

```rules
Check landingEntry(exact of boolean, unassigned of boolean, repeated of boolean) when
  not(repeated) and (exact is not unassigned).

Compute landingFloor(sessions of integer, leads of integer, outcomes of integer) returning integer using
  if (sessions is less than -1 or leads is less than -1 or outcomes is less than -1) -1
  else if (sessions is at least 0) (if (leads is greater than sessions or outcomes is greater than sessions) -1 else sessions)
  else greater(0, greater(leads, outcomes)).

Compute landingCoverage(slots of integer, known of integer, floorCount of integer, ceilingCount of integer, declared of integer) returning string using
  if (slots is less than 2 or slots is greater than 26 or known is less than 0 or known is greater than slots or floorCount is less than 0 or
      declared is less than floorCount or declared is greater than ceilingCount or (known is slots and floorCount is not ceilingCount)) "invalid"
  else if (known is less than slots) "partial" else "complete".

Compute landingRate(coverage of string, minimum of integer, sessions of integer, marked of integer) returning integer using
  if (coverage is not "complete" or minimum is less than 1 or sessions is less than minimum) -1
  else linkEngagement(sessions, marked).

Check lawSingleLandingEntry(exact of boolean, unassigned of boolean, repeated of boolean) when
  (repeated or (not(exact) and not(unassigned))) implies not(landingEntry(exact, unassigned, repeated)).

Check lawLandingCountsOverlap(sessions of integer) when
  sessions is at least 0 implies (landingFloor(sessions, sessions, sessions) is sessions).

Check lawLandingCountBound(sessions of integer, leads of integer, outcomes of integer) when
  landingFloor(sessions, leads, outcomes) is at least 0 implies
    (landingFloor(sessions, leads, outcomes) is at least leads and landingFloor(sessions, leads, outcomes) is at least outcomes).

Check lawCompleteLandingTotal(slots of integer, known of integer, floorCount of integer, ceilingCount of integer, declared of integer) when
  (landingCoverage(slots, known, floorCount, ceilingCount, declared) is "complete") implies
    (slots is known and declared is floorCount and declared is ceilingCount).

Check lawLandingRateRequiresEvidence(coverage of string, minimum of integer, sessions of integer, marked of integer) when
  (coverage is not "complete" or minimum is less than 1 or sessions is less than minimum or marked is less than 0 or marked is greater than sessions)
    implies (landingRate(coverage, minimum, sessions, marked) is -1).
```

### Review owner-declared video placements against independent outcomes

In a private snapshot, match 1 to 25 distinct positions in one current landing review to distinct confirmed,
unpaid public video posts of the same product, revision, campaign and channel, each with a provider receipt
bound to one owned publication and current approval verified before the first reported local day. Archived
copies, unresolved changes, confirmed edits and conflicting recorded uses of a tag are refused, and a link in
reviewed copy never verifies a live destination.

A preview returns the positions, packet, receipt and asset digests and the landing review commitment. The
association shows only after the operator checks that exact selection with separate evidence of exclusive,
unchanged manual placement throughout the period, bound to the selection, calendar, reviewed outcomes and
file; evidence repeating any plan, report, file, preview, asset, packet, receipt, publication, creator export
or outcome reference is rejected, and the attestation is never inferred from a page, profile, channel, view
count or timing.

Entry sessions and recorded outcomes stay separate, with incomplete coverage and unassigned entries kept. Only
reviewed signups, activations, CRM meetings and billing sales on the selected actions within the same property
days count, and a CRM event does not establish qualification. All recorded refunds through the snapshot are
deducted, manual refunds flagged, and revenue is unknown without a recorded sale. A first paying subject is
credited only on its earliest reviewed sale with a remaining balance in the product, decided before date or
selection filters, and never for anonymous sales or simultaneous first purchases on different actions.

```rules
Check placementSelection(n of integer, positions of integer, posts of integer, publications of integer) when
  n is at least 1 and n is at most maxSelection and positions is n and posts is n and publications is n.

Check placementCopy(exact of boolean, approved of boolean, changed of boolean, conflict of boolean, verifiedDay of integer, starts of integer) when
  exact and approved and not(changed or conflict) and verifiedDay is less than starts.

Check placementOwner(exact of boolean, separate of boolean, exclusive of boolean, unchanged of boolean) when
  exact and separate and exclusive and unchanged.

Check placementFirstPayer(identified of boolean, remaining of integer, earliest of boolean, ambiguous of boolean) when
  identified and remaining is greater than 0 and earliest and not(ambiguous).

Check lawDistinctPlacementEvidence(n of integer, positions of integer, posts of integer, publications of integer) when
  placementSelection(n, positions, posts, publications) implies
    (n is at least 1 and n is at most maxSelection and n is positions and n is posts and n is publications).

Check lawPlacementNeedsFullDays(exact of boolean, approved of boolean, changed of boolean, conflict of boolean, verifiedDay of integer, starts of integer) when
  placementCopy(exact, approved, changed, conflict, verifiedDay, starts) implies
    (exact and approved and not(changed or conflict) and verifiedDay is less than starts).

Check lawNoSharedPlacement(exact of boolean, separate of boolean, unchanged of boolean) when
  not(placementOwner(exact, separate, false, unchanged)).

Check lawIndependentPlacementEvidence(exact of boolean, exclusive of boolean, unchanged of boolean) when
  not(placementOwner(exact, false, exclusive, unchanged)).

Check lawNoAnonymousOrRefundedPayer(identified of boolean, remaining of integer, earliest of boolean, ambiguous of boolean) when
  (not(identified) or remaining is at most 0 or ambiguous or not(earliest)) implies
    not(placementFirstPayer(identified, remaining, earliest, ambiguous)).
```

### Review an ordered first-party funnel before testing a change

Use one consented, private, operator-reported cohort for the chosen product, channel, campaign and counting
unit, with 2 to 8 distinct steps ending in activation or sale, as either nested counts of distinct units in
order or at most 10,000 first-party events keyed to the product; anonymous traffic is never identified or
joined to a contact. The operator supplies the evidence digest and coverage date.

Each unit's first entry within the inclusive UTC entry dates starts its window, and each ordered prefix counts
once within 1 to 90 days, the deadline included; a skipped or earlier step earns credit only once it occurs in
order. Identical retries count once, and conflicting event IDs, ambiguous simultaneous steps and counts that
grow between steps are rejected.

Observed counts are reported, but losses, rates and test suggestions wait until the last entrant has had its
full window, the source covers it and the transition's denominator reaches the reviewer's positive minimum; a
measured zero differs from missing data. A unit reaching the outcome another way is assigned to its first
unfinished transition and excluded from losses, aggregate exports must state these counts to rank losses, and
losses rank by units without the outcome, the earlier step winning a tie. The review digest binds the
evidence, scope and counts and returns no proof, subject records or event IDs. With pilot constraints, a
positive eligible loss may suggest one future zero-budget experiment preview on the same campaign, channel,
unit, entry step, outcome and window, with at least one full enrollment day and entry closing in time to
observe everyone; a freeze prevents it.

```rules
Compute funnelWindow(entriesEnd of integer, days of integer, completeEnd of integer, today of integer) returning string using
  if (days is less than 1 or days is greater than 90 or completeEnd is greater than today) "invalid"
  else if (today is less than entriesEnd plus days) "immature"
  else if (completeEnd is less than entriesEnd plus days) "incomplete"
  else "covered".

Check funnelAdvance(expected of integer, observedIndex of integer, openedAt of integer, previous of integer, at of integer, horizon of integer) when
  expected is greater than 0 and observedIndex is expected and at is greater than previous and previous is at least openedAt
    and at is at most openedAt plus horizon.

Compute funnelPair(horizon of string, reached of integer, continued of integer, minimum of integer) returning string using
  if (continued is less than 0 or reached is less than continued or minimum is at most 0) "invalid"
  else if (horizon is "immature") "immature"
  else if (horizon is not "covered") "incomplete"
  else if (reached is 0) "empty"
  else if (reached is less than minimum) "small-sample"
  else "measured".

Compute funnelLoss(pairState of string, reached of integer, continued of integer, alternate of integer) returning integer using
  if (pairState is not "measured" or alternate is less than 0 or continued is less than 0 or alternate plus continued is greater than reached) -1
  else reached minus continued minus alternate.

Check funnelRank(lost of integer, previousLoss of integer) when lost is greater than 0 and lost is greater than previousLoss.

Check funnelPilot(active of boolean, selected of boolean, planned of boolean, today of integer, starts of integer, ends of integer, days of integer) when
  active and selected and planned and starts is greater than today and days is at least 1 and starts plus days is at most ends.

Check lawNoPartialFunnel(entriesEnd of integer, days of integer, completeEnd of integer, today of integer) when
  funnelWindow(entriesEnd, days, completeEnd, today) is "covered"
    implies (days is at least 1 and days is at most 90 and entriesEnd plus days is at most completeEnd and completeEnd is at most today).

Check lawOrderedFunnel(expected of integer, observedIndex of integer, openedAt of integer, previous of integer, at of integer, horizon of integer) when
  funnelAdvance(expected, observedIndex, openedAt, previous, at, horizon)
    implies (observedIndex is expected and previous is less than at and openedAt is less than at and at is at most openedAt plus horizon).

Check lawFunnelNeedsDenominator(horizon of string, reached of integer, continued of integer, minimum of integer) when
  funnelPair(horizon, reached, continued, minimum) is "measured"
    implies (horizon is "covered" and reached is at least minimum and minimum is greater than 0 and continued is at least 0 and continued is at most reached).

Check lawConvertedElsewhereIsNotLost(pairState of string, reached of integer, continued of integer, alternate of integer) when
  funnelLoss(pairState, reached, continued, alternate) is at least 0
    implies (pairState is "measured" and alternate is at least 0 and
      funnelLoss(pairState, reached, continued, alternate) plus continued plus alternate is reached).

Check lawFunnelRanksOnlyLosses(lost of integer, previousLoss of integer) when
  funnelRank(lost, previousLoss) implies (lost is greater than 0 and lost is greater than previousLoss).

Check lawNoFunnelBackfill(active of boolean, selected of boolean, planned of boolean, today of integer, starts of integer, ends of integer, days of integer) when
  funnelPilot(active, selected, planned, today, starts, ends, days)
    implies (active and selected and planned and today is less than starts and starts plus days is at most ends and days is at least 1).
```

### Review distinct editorial coverage and republication

A reported citation alone is unverified. Review one exact citation and its confirmed, receipted press pitch or
wire submission in the same product and mode against the canonical public HTTPS article, publisher,
publication time, actual product mention, original reporting or republication, ownership and sponsorship,
keeping separate evidence digests for the article body and the operator's inspection, which never substitute
for each other. Outbound channel never determines credit, and publisher ownership compares by host.

A canonical article counts once across aliases, trackers and reported IDs, and only a verified republication
at a distinct outlet repeats a counted body. The operator chooses one eligible report before review, a wire
and a pitch may both report one story without establishing attribution, and unavailable reports count
individually. Ambiguous URLs, proof reuse and duplicate content are rejected. Each article has one current
classification, and a correction or terminal retraction needs an exact named review and new proof. The audit
trail stays, erased placements are excluded, one-way replay guards remain, and these observations stay apart
from conversions and payments.

```rules
Check mediaSource(exact of boolean, confirmed of boolean, receipt of boolean, erased of boolean,
    verified of integer, reported of integer, nowAt of integer) when
  exact and confirmed and receipt and not(erased) and verified is greater than 0 and
    verified is at most reported and reported is at most nowAt.

Compute mediaKind(relationship of string, reporting of string, ownHost of boolean) returning string using
  if (relationship is "issuer") "owned"
  else if (ownHost) "hold"
  else if (relationship is "sponsored") "paid"
  else if (relationship is not "independent") "hold"
  else if (reporting is "original") "independent"
  else if (reporting is "reprint") "syndicated"
  else "hold".

Check mediaUnique(proofFree of boolean, sameArticle of boolean, newOutlet of boolean, knownBody of boolean, kind of string) when
  proofFree and sameArticle and newOutlet and (not(knownBody) or kind is "syndicated").

Check mediaObservation(releaseAt of integer, published of integer, reported of integer, seen of integer, nowAt of integer) when
  releaseAt is greater than 0 and releaseAt is at most published and published is at most reported and
    reported is at most seen and freshObservation(seen, nowAt, 30 times dayMs).

Check mediaRevision(changeKind of string, priorKind of string, exact of boolean, priorAt of integer, seen of integer) when
  exact and seen is greater than priorAt and
    (if (changeKind is "verify") priorKind is ""
      else (changeKind is "correct" or changeKind is "retract") and priorKind is not "" and priorKind is not "retracted").

Compute mediaDecision(valid of boolean, owner of boolean, supplied of boolean, exact of boolean) returning string using
  inquiryDecision(valid, supplied, exact, owner).

Check lawErasedMediaGetsNoCredit(verified of integer, reported of integer, nowAt of integer) when
  not(mediaSource(true, true, true, true, verified, reported, nowAt)).

Check lawNoEarnedIssuer(reporting of string, ownHost of boolean) when
  mediaKind("issuer", reporting, ownHost) is "owned" and
    mediaKind("sponsored", reporting, ownHost) is not "independent".

Check lawNoDuplicateOriginal(proofFree of boolean, newOutlet of boolean) when
  not(mediaUnique(proofFree, true, newOutlet, true, "independent")).

Check lawNoMediaBeforeRelease(releaseAt of integer, published of integer, reported of integer, seen of integer, nowAt of integer) when
  (published is less than releaseAt or seen is less than reported) implies not(mediaObservation(releaseAt, published, reported, seen, nowAt)).

Check lawMediaRetractionFinal(changeKind of string, priorAt of integer, seen of integer) when
  not(mediaRevision(changeKind, "retracted", true, priorAt, seen)).

Check lawMediaRequiresOwner(exact of boolean) when
  mediaDecision(true, false, true, exact) is "refuse" and mediaDecision(true, true, true, false) is "refuse".
```

### Review first-party outcomes against confirmed delivery

Sources report only their own outcomes: product events, CRM meetings, billing sales and refunds, job or
recruiting stages, fundraise commitments and funding, on an exact, confirmed, unerased action after
verification, not in the future. Only money outcomes carry USD cents, all positive; only a refund links its
sale, no earlier and within its total. Credit the contact, else a separate identified subject (signup,
activation, sale, hire, funding, or a consented retention or referral), else unresolved if any is known, else
the publication.

```rules
Check subjectReturn(eventName of string) when eventName is "retained" or eventName is "referral".

Check outcomeSubject(eventName of string, direct of boolean, consent of boolean) when
  not(direct) and (eventName is "signup" or eventName is "activation" or
    eventName is "sale" or eventName is "hire" or eventName is "funded" or
    (subjectReturn(eventName) and consent)).

Check lawReturnSubjectConsent(eventName of string, direct of boolean) when
  subjectReturn(eventName) implies not(outcomeSubject(eventName, direct, false)).

Check lawNoDuplicateDirectSubject(eventName of string, consent of boolean) when
  not(outcomeSubject(eventName, true, consent)).

Compute acquisitionBasis(direct of boolean, identified of boolean, anyKnown of boolean) returning string using
  if (direct) "contact" else if (identified) "subject" else if (anyKnown) "unresolved" else "publication".

Check lawNoExtraAnonymousCredit(direct of boolean) when
  acquisitionBasis(direct, false, true) is not "publication".

Check lawContactsStayDistinct(identified of boolean, anyKnown of boolean) when
  acquisitionBasis(true, identified, anyKnown) is "contact".

Check outcomeSource(motion of string, origin of string, outcomeName of string) when
  if (origin is "product") outcomeName is "visit" or outcomeName is "signup" or outcomeName is "activation"
    or outcomeName is "retained" or outcomeName is "referral" or outcomeName is "citation"
  else if (origin is "crm") outcomeName is "meeting"
  else if (origin is "billing") outcomeName is "sale" or outcomeName is "refund"
  else if (origin is "hiring") (motion is "job" or motion is "recruit")
    and (outcomeName is "application" or outcomeName is "interview" or outcomeName is "offer" or outcomeName is "hire")
  else origin is "finance" and motion is "fundraise" and (outcomeName is "commitment" or outcomeName is "funded").

Check outcomeEligible(exact of boolean, confirmed of boolean, erased of boolean, verified of integer, occurred of integer, now of integer) when
  exact and confirmed and not(erased) and verified is greater than 0 and verified is less than occurred and occurred is at most now.

Check outcomeValue(outcomeName of string, cents of integer, usd of boolean, linked of boolean) when
  (linked is (outcomeName is "refund")) and
    (if (outcomeName is "sale" or outcomeName is "refund" or outcomeName is "commitment" or outcomeName is "funded")
      usd and cents is greater than 0 else not(usd) and cents is 0).

Check outcomeRefund(sameSale of boolean, sold of integer, refunded of integer, amount of integer, saleAt of integer, occurred of integer) when
  sameSale and saleAt is at most occurred and amount is greater than 0 and refunded is at least 0 and refunded plus amount is at most sold.

Check lawNoBackdatedConversion(verified of integer, occurred of integer, now of integer) when
  occurred is at most verified implies not(outcomeEligible(true, true, false, verified, occurred, now)).

Check lawOnlyBillingSells(motion of string, origin of string) when
  origin is not "billing" implies not(outcomeSource(motion, origin, "sale")).

Check lawMoneyOnlyInUsd(cents of integer, linked of boolean) when
  not(outcomeValue("sale", cents, false, linked)) and not(outcomeValue("signup", cents, true, linked)).

Check lawNoExcessRefund(sold of integer, refunded of integer, amount of integer, saleAt of integer, occurred of integer) when
  outcomeRefund(true, sold, refunded, amount, saleAt, occurred) implies refunded plus amount is at most sold.
```

### Review paid signups alongside later direct sales

An operator may privately compare 1 to 25 selected orders in one active product or GPU sales campaign, naming
the product and simulation mode of the ledger. Each order needs the exact reviewed product signup with its own
public subject, a later confirmed tracked email and a reviewed direct billing sale, all bound to the current
brief, channels, accounts and campaign, and the distribution placement's matching receipt and reviewed
statement with impressions covering the signup after any empty interval; a statement alone proves no visit.

The operator independently verifies the same customer and current first-party consent to link the records,
with separate proofs, timing and expiry; another order's receipt, tracking or permission key, and any problem
interview proof, candidate proof or candidate receipt, never serve. Tracking source, recipient, permission,
withdrawal and erasure are rechecked, and a stale, incomplete or conflicting batch is refused. One sale is
selected per subject and recipient, with distinct signup, sale, tracking source, subject, consent proof and
link proof per order. Reviewed refunds are deducted per sale, any unresolved recorded credit on a selected
sale holds the batch, and a fully refunded order adds no paying customer. Results show only selected totals
and groups by paid channel and objective, email as the direct channel, never inferring identity or reassigning
credit.

```rules
Check assistedScope(sameProduct of boolean, declaredMode of boolean, ledgerMode of boolean, workspaceActive of boolean) when
  sameProduct and declaredMode is ledgerMode and workspaceActive.

Check lawAssistedMode(ledgerMode of boolean) when
  assistedScope(true, ledgerMode, ledgerMode, true) and not(assistedScope(true, not(ledgerMode), ledgerMode, true)).

Value assistedKeysPerOrder of integer equals 6.

Check assistedSelection(motion of string, selected of integer, subjects of integer, recipients of integer, distinctKeys of integer) when
  salesMotion(motion) and selected is at least 1 and selected is at most maxSelection and
    selected is subjects and selected is recipients and distinctKeys is selected times assistedKeysPerOrder.

Check assistedPermission(matched of boolean, consented of boolean, independent of boolean, sourceCurrent of boolean) when
  matched and consented and independent and sourceCurrent.

Check assistedWindow(granted of integer, signupAt of integer, delivered of integer, sold of integer, checked of integer, nowAt of integer, expiry of integer) when
  granted is greater than 0 and granted is at most signupAt and signupAt is less than delivered and delivered is less than sold and
    sold is at most checked and checked is at most nowAt and nowAt is less than expiry.

Compute assistedNet(gross of integer, credits of integer) returning integer using
  if (gross is at most 0 or credits is less than 0 or credits is greater than gross) -1 else gross minus credits.

Check lawAssistedScope(selected of integer, recipients of integer, distinctKeys of integer) when
  assistedSelection("gpu", selected, selected, recipients, distinctKeys) implies
    (selected is greater than 0 and selected is at most maxSelection and recipients is selected and distinctKeys is assistedKeysPerOrder times selected).

Check lawAssistedSingleOrder(motion of string) when
  assistedSelection(motion, 1, 1, 1, assistedKeysPerOrder) is salesMotion(motion).

Check lawAssistedConsent(consented of boolean, independent of boolean, sourceCurrent of boolean) when
  assistedPermission(true, consented, independent, sourceCurrent) is (consented and independent and sourceCurrent).

Check lawAssistedOrder(signupAt of integer, delivered of integer, sold of integer, nowAt of integer) when
  assistedWindow(1, signupAt, delivered, sold, sold, nowAt, nowAt plus 1) implies
    (signupAt is less than delivered and delivered is less than sold and sold is at most nowAt).

Check lawAssistedExpiry(nowAt of integer) when not(assistedWindow(1, 1, 2, 3, 3, nowAt, nowAt)).

Check lawAssistedFullRefund(cents of integer) when cents is greater than 0 implies assistedNet(cents, cents) is 0.
```

### Measure returns and repeat purchases after reviewed signups

A cohort window is outside when unauthorized or empty, then pending, open, and mature once closed. A signal
counts only in the same campaign and strictly after signup. An export covers a signup only if it spans the
signup through the window's close, and is reviewable only for an active product with registrations, no gaps
and 1 to 366 days.

Without a mature window, wait. Then verify coverage, wait for the minimum sample, investigate a shortfall
against the goal, review refunds, or compare cohorts. Results are aggregate, never personal.

```rules
Compute retentionWindow(opens of integer, closes of integer, now of integer, authorized of boolean) returning string using
  if (not(authorized) or opens is at least closes) "outside"
  else if (now is less than opens) "pending"
  else if (now is less than closes) "open"
  else "mature".

Check lawOnlyClosedRetentionWindow(opens of integer, closes of integer, now of integer, authorized of boolean) when
  (retentionWindow(opens, closes, now, authorized) is "mature") implies
    (authorized and opens is less than closes and closes is at most now).

Check retentionCovered(begins of integer, ends of integer, joined of integer, closes of integer) when
  begins is at most joined and joined is less than closes and closes is at most ends.

Check lawNoPartialRetentionExport(begins of integer, ends of integer, joined of integer, closes of integer) when
  (begins is greater than joined or ends is less than closes) implies not(retentionCovered(begins, ends, joined, closes)).

Check retentionSignal(sameCampaign of boolean, joined of integer, occurred of integer) when
  sameCampaign and joined is less than occurred.

Check lawNoEarlyReturn(sameCampaign of boolean, joined of integer, occurred of integer) when
  occurred is at most joined implies not(retentionSignal(sameCampaign, joined, occurred)).

Check retentionReview(active of boolean, registrations of integer, gaps of integer, days of integer) when
  active and registrations is greater than 0 and gaps is 0 and days is greater than 0 and days is at most 366.

Check lawIncompleteExportOnHold(active of boolean, registrations of integer, gaps of integer, days of integer) when
  (gaps is greater than 0) implies not(retentionReview(active, registrations, gaps, days)).

Compute retentionDecision(mature of integer, complete of boolean, enough of boolean, belowGoal of boolean, refunds of boolean) returning string using
  if (mature is at most 0) "wait-for-window"
  else if (not(complete)) "verify-coverage"
  else if (not(enough)) "wait-for-sample"
  else if (belowGoal) "investigate-gap"
  else if (refunds) "review-refunds"
  else "compare-cohorts".

Check lawNoGapClaimWithoutCoverage(mature of integer, enough of boolean, belowGoal of boolean, refunds of boolean) when
  retentionDecision(mature, false, enough, belowGoal, refunds) is not "investigate-gap".
```

### Compare user numbers against a weekly growth plan

`projects` with op `wow-update` keeps the user count a person typed for each week, and the events planned and held.
It compares that count with what the plan expects by then: the starting users, grown by the weekly rate. The
numbers are the person's own. They are never read as measured results.

```rules
Check growthOnTrack(users of integer, expected of integer) when users is at least expected.
Check lawMoreUsersNeverFallBehind(users of integer, expected of integer) when
  growthOnTrack(users, expected) implies growthOnTrack(users plus 1, expected).
```

### Compare growth checkpoints within one product brief

An operator can inspect progress, save the exact aggregate reviewed and compare it with an earlier checkpoint
of the same product, operator, mode, brief revision and metric definitions; a revision starts a separate
history, results never pool across products, the latest checkpoint is the default and an unknown or future one
is refused. A checkpoint reads the whole product ledger, including earlier revisions, so its rates are
cumulative, and a new history never resets product totals.

An aggregate is saved only on an explicit capture of the current preview on an active product, never from a
report, export or history read. Captures use UTC days: the same measurements on the same day replay the last
receipt without writing, and a change or a new day produces a new checkpoint. A checkpoint keeps counts,
dates, missing values, scope and integrity digests, never contact or company details, copy or provider
identifiers.

Current and prior values show together, and a change is the signed difference of comparable observed values,
never a projection. Missing evidence is unknown, including a response rate without an unambiguous base,
attendance without an outcome or spend with an outstanding paid statement, while a measured zero is known.
Rates change in basis points and money in US cents; video views are distinct from impressions; inquiries,
appointments, pipeline outcomes, independent stories and reprints are separate measures, and pipeline values
are never added to receipts. One next check is offered, first match wins: freeze, safety, receipts, overdue
inquiry, meeting outcome, ambiguous reply, unmeasured cost, coverage, pending inquiry, else the agenda.

```rules
Check growthComparison(sameScope of boolean, savedAt of integer, reportAt of integer,
    priorKnown of boolean, measured of boolean) when
  sameScope and savedAt is greater than 0 and savedAt is at most reportAt and priorKnown and measured.

Compute growthChange(earlier of integer, later of integer) returning integer using later minus earlier.

Compute growthCapture(operating of boolean, existsAlready of boolean, exact of boolean, ordered of boolean) returning string using
  if (not(exact) or not(ordered)) "refuse"
  else if (existsAlready) "replay"
  else if (operating) "record" else "refuse".

Compute growthFocus(frozen of boolean, risks of integer, receipts of integer, overdue of integer,
    meetingsDue of integer, ambiguous of integer, unmeasured of integer, awaitingReview of integer, pending of integer) returning string using
  if (frozen) "freeze"
  else if (risks is greater than 0) "safety"
  else if (receipts is greater than 0) "receipts"
  else if (overdue is greater than 0) "overdue"
  else if (meetingsDue is greater than 0) "attendance"
  else if (ambiguous is greater than 0) "ambiguity"
  else if (unmeasured is greater than 0) "cost"
  else if (awaitingReview is greater than 0) "coverage"
  else if (pending is greater than 0) "inquiry"
  else "agenda".

Check lawGrowthOnlyKnownMeasures(savedAt of integer, reportAt of integer, priorKnown of boolean, measured of boolean) when
  not(growthComparison(false, savedAt, reportAt, priorKnown, measured)) and
  (growthComparison(true, savedAt, reportAt, priorKnown, measured) implies
    (savedAt is greater than 0 and savedAt is at most reportAt and priorKnown and measured)).

Check lawGrowthPreservesSign(earlier of integer, later of integer) when
  growthChange(earlier, later) plus earlier is later.

Check lawGrowthCaptureNeedsReview(operating of boolean, existsAlready of boolean, exact of boolean, ordered of boolean) when
  (growthCapture(operating, existsAlready, exact, ordered) is "record") implies
    (operating and not(existsAlready) and exact and ordered).

Check lawGrowthNeverActsWhenFrozen(risks of integer, receipts of integer, overdue of integer, meetingsDue of integer,
    ambiguous of integer, unmeasured of integer, awaitingReview of integer, pending of integer) when
  growthFocus(true, risks, receipts, overdue, meetingsDue, ambiguous, unmeasured, awaitingReview, pending) is "freeze".
```

### A report cell of people is shown only with at least 5 adults and no minors

A supply or demand count of participants, such as field reviews by campaign and kind, is withheld below the
floor.

```rules
Value supplyDemandKFloor of integer equals 5.

Check supplyDemandCellReportable(adultCount of integer, includesMinor of boolean) when
  not(includesMinor) and adultCount is at least supplyDemandKFloor.

Check lawSmallOrMinorCellSuppressed(adultCount of integer, includesMinor of boolean) when
  (adultCount is less than supplyDemandKFloor or includesMinor) implies
    not(supplyDemandCellReportable(adultCount, includesMinor)).

Value adultCountValues equals Set(-1, 0, 4, 5, 10).
```

## Story: Buy and reconcile paid placements

> As a growth lead, I want every ad, wire and trial budget capped and
> reviewed before it is bought, and held until provider reports and the
> final bill reconcile.

### Spend stays within its per-task, daily and monthly caps

The amount is positive. Tiers 3 and 4 also need billing armed and lockdown off. Paying through a restricted
rail needs that rail enabled and a task kind the policy lets it pay.

```rules
Check spendWithinCaps(amountCents of integer, perTaskCapCents of integer, dailySpentCents of integer, dailyCapCents of integer,
    monthlySpentCents of integer, monthlyCapCents of integer) when
  amountCents is greater than 0 and amountCents is at most perTaskCapCents and dailySpentCents is at least 0
    and roomFor(dailySpentCents, amountCents, dailyCapCents) and monthlySpentCents is at least 0
    and roomFor(monthlySpentCents, amountCents, monthlyCapCents).

Check spendAuthorized(tier of integer, amountCents of integer, perTaskCapCents of integer, dailySpentCents of integer,
    dailyCapCents of integer, monthlySpentCents of integer, monthlyCapCents of integer, billingArmed of boolean, lockdown of boolean,
    useRestrictedRail of boolean, railEnabled of boolean) when
  spendWithinCaps(amountCents, perTaskCapCents, dailySpentCents, dailyCapCents, monthlySpentCents, monthlyCapCents)
    and (tier is at most 2 or (billingArmed and not(lockdown))) and (not(useRestrictedRail) or railEnabled).

Check lawSpendRespectsCaps(tier of integer, amountCents of integer, perTaskCapCents of integer, dailySpentCents of integer,
    dailyCapCents of integer, monthlySpentCents of integer, monthlyCapCents of integer, billingArmed of boolean, lockdown of boolean,
    useRestrictedRail of boolean, railEnabled of boolean) when
  spendAuthorized(
    tier, amountCents, perTaskCapCents, dailySpentCents, dailyCapCents,
    monthlySpentCents, monthlyCapCents, billingArmed, lockdown, useRestrictedRail, railEnabled
  ) implies spendWithinCaps(
    amountCents, perTaskCapCents, dailySpentCents, dailyCapCents, monthlySpentCents, monthlyCapCents
  ).

Check lawRestrictedRailBlockedWhenDisabled(tier of integer, amountCents of integer, perTaskCapCents of integer,
    dailySpentCents of integer, dailyCapCents of integer, monthlySpentCents of integer, monthlyCapCents of integer,
    billingArmed of boolean, lockdown of boolean) when
  not(spendAuthorized(
    tier, amountCents, perTaskCapCents, dailySpentCents, dailyCapCents,
    monthlySpentCents, monthlyCapCents, billingArmed, lockdown, true, false
  )).

Check lawLockdownBlocksTier3And4(tier of integer, amountCents of integer, perTaskCapCents of integer, dailySpentCents of integer,
    dailyCapCents of integer, monthlySpentCents of integer, monthlyCapCents of integer, billingArmed of boolean,
    useRestrictedRail of boolean, railEnabled of boolean) when
  (tier is greater than 2) implies not(spendAuthorized(
    tier, amountCents, perTaskCapCents, dailySpentCents, dailyCapCents,
    monthlySpentCents, monthlyCapCents, billingArmed, true, useRestrictedRail, railEnabled
  )).

Value tierValues equals Set(0, 1, 2, 3, 4).
Value amountCentsValues equals Set(-10, 0, 100, 200, 400, 500).
Value perTaskCapCentsValues equals Set(0, 400).
Value dailySpentCentsValues equals Set(-1, 0, 300, 500).
Value dailyCapCentsValues equals Set(0, 500).
Value monthlySpentCentsValues equals Set(-1, 0, 600, 1000).
Value monthlyCapCentsValues equals Set(0, 1000).

Check taskSpendAuthorized(tier of integer, amountCents of integer, perTaskCapCents of integer, dailySpentCents of integer,
    dailyCapCents of integer, monthlySpentCents of integer, monthlyCapCents of integer, billingArmed of boolean, lockdown of boolean,
    useRestrictedRail of boolean, railEnabled of boolean, railAllowsTaskKind of boolean) when
  spendAuthorized(
    tier, amountCents, perTaskCapCents, dailySpentCents, dailyCapCents,
    monthlySpentCents, monthlyCapCents, billingArmed, lockdown, useRestrictedRail, railEnabled
  ) and (not(useRestrictedRail) or railAllowsTaskKind).

Check lawRestrictedRailRefusesOtherTaskKinds(tier of integer, amountCents of integer, perTaskCapCents of integer,
    dailySpentCents of integer, dailyCapCents of integer, monthlySpentCents of integer, monthlyCapCents of integer,
    billingArmed of boolean, lockdown of boolean, railEnabled of boolean) when
  not(taskSpendAuthorized(
    tier, amountCents, perTaskCapCents, dailySpentCents, dailyCapCents,
    monthlySpentCents, monthlyCapCents, billingArmed, lockdown, true, railEnabled, false
  )).
```

### A live paid placement needs a reviewed plan

A placement is paid when it has a positive amount, is an ad, or is a live newswire action other than research.
A live paid placement needs its reviewed plan. A live newswire action is either research or a submission with
a positive quote. An ad needs a positive amount within the per-task cap and the remaining UTC daily and
monthly caps, with spent amounts including outstanding reservations, on an armed workspace without lockdown.
It also needs cleared rights, a safety review and no queue pressure on the product.

```rules
Check placementRequired(simulated of boolean, paid of boolean, reviewed of boolean) when
  simulated or not(paid) or reviewed.

Check lawLivePaidReview(paid of boolean) when paid implies not(placementRequired(false, paid, false)).

Check newswireBudget(simulated of boolean, channel of string, kind of string, cents of integer) when
  simulated or channel is not "newswire" or kind is "research" or (kind is "submit" and cents is greater than 0).

Check paidPlacement(simulated of boolean, channel of string, kind of string, cents of integer) when
  cents is greater than 0 or kind is "ad" or (not(simulated) and channel is "newswire" and kind is not "research").

Check lawNoFreeWire(cents of integer) when
  cents is at most 0 implies not(newswireBudget(false, "newswire", "submit", cents)).

Check lawNoUnreviewedWire(kind of string, cents of integer) when
  kind is not "research" implies not(placementRequired(false, paidPlacement(false, "newswire", kind, cents), false)).

Check adAllowed(amount of integer, perTask of integer, today of integer, daily of integer, month of integer, monthly of integer,
  armed of boolean, paused of boolean, pressure of boolean, rights of boolean, reviewed of boolean) when
  not(pressure) and rights and reviewed
    and taskSpendAuthorized(3, amount, perTask, today, daily, month, monthly, armed, paused, false, false, false).

Check lawAdRequiresArmedWorkspace(amount of integer, perTask of integer, today of integer, daily of integer, month of integer, monthly of integer) when
  not(adAllowed(amount, perTask, today, daily, month, monthly, false, false, false, true, true)).
```

### Keep paid reservations until submission and billing are checked

A Reserved or Uncertain paid placement stays held. Releasing it needs a check of the exact reservation, made
after its latest attempt and not in the future, showing it was never submitted and never billed, backed by
distinct evidence digests that no earlier claim used. Only a simulated browser's own refusal can end its
attempt without that check.

```rules
Check heldPlacement(d of Dispatch, paid of boolean) when paid and inFlight(d.phase).

Check rehearsalRefusal(simulated of boolean, owned of boolean, supplied of boolean) when
  simulated and owned and not(supplied).

Check nonSubmissionCurrent(exact of boolean, neverSubmitted of boolean, neverBilled of boolean, latest of integer, checked of integer, nowAt of integer) when
  exact and neverSubmitted and neverBilled and latest is at most checked and checked is at most nowAt.

Check paidEvidenceAvailable(count of integer, distinctCount of integer, occupied of boolean) when
  count is greater than 0 and distinctCount is count and not(occupied).

Check lawReservedPaidStaysHeld(d of Dispatch) when inFlight(d.phase) implies heldPlacement(d, true).

Check lawNoRehearsalReleaseInLive(owned of boolean, supplied of boolean) when
  not(rehearsalRefusal(false, owned, supplied)).

Check lawPaidHoldsUntilChecked(neverSubmitted of boolean, neverBilled of boolean, latest of integer, checked of integer, nowAt of integer) when
  nonSubmissionCurrent(true, neverSubmitted, neverBilled, latest, checked, nowAt)
    implies (neverSubmitted and neverBilled and checked is at least latest and checked is at most nowAt).

Check lawNoPaidEvidenceReplay(count of integer, distinctCount of integer) when
  not(paidEvidenceAvailable(count, distinctCount, true)).
```

### Authorize a bounded placement against verified claims

A placement needs verified claims and no restricted targeting. Its amount is positive and within the
authorized budget, and its window starts before it ends and has not ended.

```rules
Check distributionPermitted(restricted of boolean, verified of boolean, amount of integer, authorized of integer, begins of integer, ends of integer, now of integer) when
  not(restricted) and verified and amount is greater than 0 and amount is at most authorized and begins is less than ends and now is less than ends.

Check lawNoRestrictedPlacements(verified of boolean, amount of integer, authorized of integer, begins of integer, ends of integer, now of integer) when
  not(distributionPermitted(true, verified, amount, authorized, begins, ends, now)).
```

### Reconcile cumulative paid placement reports

Confirming a distribution ad claims a receipt that is unclaimed and unbilled, and a statement may report only
against a receipt already claimed by the same owner. The claim and the confirmation commit together. A
conflict keeps the outstanding attempt and its exposure, and a refusal never shows another product's receipt.

A report runs from launch to a time within the flight, no earlier than the last report, and is observed after
verification and the previous observation and not in the future. Cumulative media cost, extra cost, views and
clicks never fall, and clicks need views. Coverage is, first match wins: manual; covered through the flight;
final statement missing once the flight ends; missing with no report; stale a day after the last report;
otherwise covered.

Spend above the ceiling recommends a stop over the cap, and spend at the ceiling a stop at the cap. Otherwise
recommend a stop over budget, verify an ended flight's stop, hold missing data for review, or monitor. Clicks
per view are reported in basis points. A placement charges its caps the greater of its authorized and observed
cost.

```rules
Compute capCharge(authorized of integer, observed of integer) returning integer using greater(authorized, observed).

Check lawCapCoversDelivery(authorized of integer, observed of integer) when
  capCharge(authorized, observed) is at least observed and capCharge(authorized, observed) is at least authorized.

Check adReportWindow(launch of integer, finish of integer, verified of integer, startAt of integer, through of integer, observed of integer, nowAt of integer, priorEnd of integer, priorObservation of integer) when
  startAt is launch and through is greater than launch and through is at most finish and through is at least priorEnd and
    observed is at least through and observed is at least verified and observed is greater than priorObservation and observed is at most nowAt.

Check adReportTotals(media of integer, extra of integer, views of integer, clicks of integer, oldMedia of integer, oldExtra of integer, oldViews of integer, oldClicks of integer) when
  media is at least oldMedia and extra is at least oldExtra and views is at least oldViews and clicks is at least oldClicks and
    (views is greater than 0 or clicks is 0).

Compute adReportStop(spent of integer, ceiling of integer, overBudget of boolean, ended of boolean, missing of boolean) returning string using
  if (spent is greater than ceiling) "stop-over-cap"
  else if (spent is ceiling) "stop-at-cap"
  else if (overBudget) "stop-over-budget"
  else if (ended) "verify-stop"
  else if (missing) "hold-for-review"
  else "monitor".

Compute adClickBps(clicks of integer, views of integer) returning integer using if (views is at most 0) 0 else (clicks times 10000) divided by views.

Check lawAdOverspendVisible(spent of integer, ceiling of integer, overBudget of boolean, ended of boolean, missing of boolean) when
  (spent is greater than ceiling) implies (adReportStop(spent, ceiling, overBudget, ended, missing) is "stop-over-cap").

Check lawNoFutureAdReport(launch of integer, finish of integer, verified of integer, startAt of integer, through of integer,
    observed of integer, nowAt of integer, priorEnd of integer, priorObservation of integer) when
  observed is greater than nowAt implies
    not(adReportWindow(launch, finish, verified, startAt, through, observed, nowAt, priorEnd, priorObservation)).

Check lawAdNoRegressingClicks(media of integer, views of integer, clicks of integer, prior of integer) when
  (clicks is less than prior) implies not(adReportTotals(media, 0, views, clicks, 0, 0, 0, prior)).

Check adReceiptAllowed(reporting of boolean, occupied of boolean, sameOwner of boolean, billed of boolean) when
  if (reporting) occupied and sameOwner
  else not(occupied) and not(billed).

Check lawNoDuplicateAdConfirmation(sameOwner of boolean, billed of boolean) when
  not(adReceiptAllowed(false, true, sameOwner, billed)).

Check lawNoForeignAdStatement(occupied of boolean, billed of boolean) when
  not(adReceiptAllowed(true, occupied, false, billed)).

Check lawNoReassignedAdBill(occupied of boolean, sameOwner of boolean) when
  not(adReceiptAllowed(false, occupied, sameOwner, true)).

Compute adCoverageGap(through of integer, finish of integer, nowAt of integer, manual of boolean) returning string using
  if (manual) "manual"
  else if (through is at least finish) "covered"
  else if (nowAt is at least finish) "final-missing"
  else if (through is at most 0) "missing"
  else if (nowAt minus through is at least dayMs) "stale"
  else "covered".

Check lawAdFinalGap(through of integer, finish of integer, nowAt of integer) when
  (through is less than finish and finish is at most nowAt) implies (adCoverageGap(through, finish, nowAt, false) is "final-missing").
```

### Keep browser estimates separate from paid statements

A distribution ad's measurements count only when bound to a reviewed statement. A browser estimate exists only
for a simulated, confirmed placement with a matching receipt and audit. An unreviewed manual measurement is
allowed only in simulation, for an ad with no estimate and no statement binding.

A browser estimate is kept for comparison and never supplies measured cost, impressions or clicks. The first
reviewed statement records its full cumulative amount and later ones only the increase. Unbound observations
stay out of reports and decisions, and missing paid reports are counted by channel.

```rules
Check measurementEligible(distributionAd of boolean, statementBound of boolean) when
  distributionAd implies statementBound.

Check lawUnboundAdExcluded(statementBound of boolean) when
  measurementEligible(true, statementBound) is statementBound.

Check browserAdEstimate(simulated of boolean, placement of boolean, confirmed of boolean, matched of boolean, audited of boolean) when
  simulated and placement and confirmed and matched and audited.

Check adMeasurementAllowed(simulated of boolean, estimated of boolean, bound of boolean, reviewed of boolean) when
  reviewed or (simulated and not(estimated) and not(bound)).

Check lawNoLiveBrowserEstimate(placement of boolean, confirmed of boolean, matched of boolean, audited of boolean) when
  not(browserAdEstimate(false, placement, confirmed, matched, audited)).

Check lawNoManualPaidOverride(simulated of boolean, estimated of boolean, bound of boolean) when
  (estimated or bound or not(simulated)) implies not(adMeasurementAllowed(simulated, estimated, bound, false)).
```

### Reconcile a provider stop and the final bill for a paid placement

A check falls after confirmation, coverage and the last check, and never in the future. Coverage runs to a
stop, else to the latest of the end, the stop and a delivery within the flight, never before earlier evidence.

A cumulative invoice must change something and never lowers its amount, coverage or finality. A newswire
invoice is positive. Only cost above both the authorization and the prior cost adds exposure.

A recorded stop is verified unless later coverage or higher totals reopen it. The first issue wins: unknown
owner, reopened stop, overrun, amount difference, then a missing invoice for a newswire or a verified stop.

```rules
Check paidObservation(confirmedAt of integer, covered of integer, checked of integer, previous of integer, nowAt of integer) when
  confirmedAt is greater than 0 and covered is greater than 0 and checked is at least confirmedAt and checked is at least covered and
    checked is greater than previous and checked is at most nowAt.

Check invoiceProgress(wire of boolean, cents of integer, priorCost of integer, priorThrough of integer,
    through of integer, isFinal of boolean, wasFinal of boolean) when
  cents is at least priorCost and through is at least priorThrough and (not(wire) or cents is greater than 0) and
    (not(wasFinal) or isFinal) and
    (through is greater than priorThrough or cents is greater than priorCost or (isFinal and not(wasFinal))).

Compute newlyExposed(authorized of integer, beforeCost of integer, afterCost of integer) returning integer using
  capCharge(capCharge(authorized, beforeCost), afterCost) minus capCharge(authorized, beforeCost).

Compute requiredCoverage(finish of integer, stopAt of integer, deliveredAt of integer, isStopped of boolean) returning integer using
  if (isStopped) stopAt else greater(greater(finish, stopAt), deliveredAt).

Check validDelivery(launch of integer, through of integer, deliveredAt of integer, lastKnown of integer) when
  deliveredAt is 0 or (deliveredAt is at least launch and deliveredAt is at most through and deliveredAt is at least lastKnown).

Check lawNoRepeatCharge(authorized of integer, beforeCost of integer, afterCost of integer) when
  (afterCost is at most beforeCost or afterCost is at most authorized) implies newlyExposed(authorized, beforeCost, afterCost) is 0.

Check lawExposureReconciles(authorized of integer, beforeCost of integer, afterCost of integer) when
  afterCost is at least beforeCost implies capCharge(authorized, beforeCost) plus newlyExposed(authorized, beforeCost, afterCost) is capCharge(authorized, afterCost).

Check lawStopCovered(finish of integer, stopAt of integer, deliveredAt of integer, isStopped of boolean) when
  requiredCoverage(finish, stopAt, deliveredAt, isStopped) is at least stopAt.

Check lawNoInventedDelivery(launch of integer, through of integer, deliveredAt of integer, lastKnown of integer) when
  validDelivery(launch, through, deliveredAt, lastKnown) and deliveredAt is greater than 0 implies (deliveredAt is at most through and deliveredAt is at least lastKnown).

Compute paidStopState(stoppedAt of integer, through of integer, higher of boolean) returning string using
  if (stoppedAt is at most 0) "unverified"
  else if (through is greater than stoppedAt or higher) "reopened" else "verified".

Compute paidReviewIssue(wire of boolean, owner of boolean, exceeded of boolean, stopped of string,
    discrepant of boolean, hasBill of boolean) returning string using
  if (not(owner)) "payment-owner"
  else if (stopped is "reopened") "payment-reopened"
  else if (exceeded) "payment-overrun"
  else if (discrepant) "payment-difference"
  else if ((wire or stopped is "verified") and not(hasBill)) "payment-invoice"
  else "none".

Check lawNoFuturePaidObservation(confirmedAt of integer, covered of integer, checked of integer, previous of integer, nowAt of integer) when
  paidObservation(confirmedAt, covered, checked, previous, nowAt) implies (confirmedAt is at most checked and covered is at most checked and checked is at most nowAt).

Check lawWireRequiresAPositiveCharge(cents of integer, priorCost of integer, priorThrough of integer, through of integer, isFinal of boolean, wasFinal of boolean) when
  invoiceProgress(true, cents, priorCost, priorThrough, through, isFinal, wasFinal) implies (cents is greater than 0 and cents is at least priorCost).

Check lawReopenAfterExtraDelivery(stoppedAt of integer, through of integer, higher of boolean) when
  paidStopState(stoppedAt, through, higher) is "verified" implies (stoppedAt is greater than 0 and through is at most stoppedAt and not(higher)).

Check lawNoBillingWithoutOwner(wire of boolean, exceeded of boolean, stopped of string, discrepant of boolean, hasBill of boolean) when
  paidReviewIssue(wire, false, exceeded, stopped, discrepant, hasBill) is "payment-owner".
```

### Correct an ad delivery time without recounting spend

A statement or cumulative invoice with unchanged coverage, amount and finality may record a later last
delivery. The delivery falls from launch through the covered end and strictly after the latest known one. A
newswire invoice cannot be corrected this way, and the correction exposes no new spend.

```rules
Check deliveryProgress(launch of integer, through of integer, deliveredAt of integer, lastKnown of integer) when
  deliveredAt is greater than 0 and deliveredAt is greater than lastKnown and validDelivery(launch, through, deliveredAt, lastKnown).

Check invoiceDelivery(wire of boolean, cents of integer, priorCost of integer, priorThrough of integer, through of integer,
    isFinal of boolean, wasFinal of boolean, later of boolean) when
  not(wire) and priorThrough is greater than 0 and through is priorThrough and cents is at least 0 and cents is priorCost and
    isFinal is wasFinal and later.

Check lawNoDuplicateDelivery(launch of integer, through of integer, deliveredAt of integer, lastKnown of integer) when
  deliveryProgress(launch, through, deliveredAt, lastKnown) implies
    (deliveredAt is greater than lastKnown and deliveredAt is at least launch and deliveredAt is at most through).

Check lawNoRebillingForTiming(wire of boolean, cents of integer, priorCost of integer, priorThrough of integer, through of integer,
    isFinal of boolean, wasFinal of boolean, later of boolean, authorized of integer) when
  invoiceDelivery(wire, cents, priorCost, priorThrough, through, isFinal, wasFinal, later) implies
    (not(wire) and later and through is priorThrough and isFinal is wasFinal and cents is priorCost and
      newlyExposed(authorized, priorCost, cents) is 0).
```

### Size a trial budget from mature, independent results

A trial counts goal-matching signups, activations or sales from independent evidence after launch and past
empty intervals, once 14 days old. It needs a free daily slot with none outstanding, and opt-outs stay below
3% of contacts. Its assessment is, first match wins: too few impressions, no mature acquisition, more
acquisitions than impressions, no cost, CPA over the ceiling, CPA over the target, else review.

A ready trial gets the smallest of a 70% equal share capped by the step, the task cap and the largest verified
placement; LinkedIn needs at least $100 and TikTok more than $50.

```rules
Check trialEvidence(independent of boolean, occurred of integer, launch of integer, emptyThrough of integer) when
  independent and occurred is at least launch and occurred is greater than emptyThrough.

Check lawTrialNeedsCredibleDelivery(independent of boolean, occurred of integer, launch of integer, emptyThrough of integer) when
  (not(independent) or occurred is less than launch or occurred is at most emptyThrough) implies
    not(trialEvidence(independent, occurred, launch, emptyThrough)).

Check trialSlot(outstanding of boolean, inUse of integer, dailyLimit of integer) when
  not(outstanding) and underCap(inUse, dailyLimit).

Check lawTrialHonorsAccountCapacity(outstanding of boolean, inUse of integer, dailyLimit of integer) when
  (outstanding or inUse is at least dailyLimit) implies not(trialSlot(outstanding, inUse, dailyLimit)).

Check trialMature(occurred of integer, nowAt of integer) when occurred is greater than 0 and nowAt minus occurred is at least 2 times weekMs.

Check trialGoal(goal of string, expected of string) when
  (goal is "signup" or goal is "activation" or goal is "sale") and (expected is "" or expected is goal).

Check trialStopReady(contacted of integer, stopped of integer) when
  contacted is at least 0 and stopped is at least 0 and (stopped is 0 or stopped times 100 is less than contacted times 3).

Compute trialAssessment(impressions of integer, minimum of integer, cents of integer, acquired of integer,
    unitCost of integer, target of integer, ceiling of integer) returning string using
  if (impressions is less than minimum) "insufficient-impressions"
  else if (acquired is at most 0) "no-mature-acquisitions"
  else if (acquired is greater than impressions) "review-attribution"
  else if (cents is at most 0 or unitCost is at most 0) "review-cost"
  else if (unitCost is greater than ceiling) "cpa-over-limit"
  else if (unitCost is greater than target) "cpa-above-target"
  else "review".

Compute trialShare(channels of integer, maxStep of integer) returning integer using
  if (channels is at most 0 or maxStep is at most 0) 0
  else lesser(7000 divided by channels, maxStep).

Compute trialBudget(ready of boolean, portion of integer, perTask of integer, largest of integer) returning integer using
  if (not(ready) or portion is at most 0 or perTask is at most 0 or largest is at most 0) 0
  else lesser(portion, lesser(perTask, largest)).

Check trialFloor(channel of string, cents of integer) when
  if (channel is "linkedin-ads") cents is at least 10000
  else if (channel is "tiktok-ads") cents is greater than 5000 else cents is greater than 0.

Check lawTrialNoPrematureCredit(occurred of integer, nowAt of integer) when
  trialMature(occurred, nowAt) implies nowAt is at least occurred plus 2 times weekMs.

Check lawTrialImpressionsFirst(impressions of integer, minimum of integer, cents of integer, acquired of integer,
    unitCost of integer, target of integer, ceiling of integer) when
  impressions is less than minimum implies
    trialAssessment(impressions, minimum, cents, acquired, unitCost, target, ceiling) is "insufficient-impressions".

Check lawLinkedInFloor(cents of integer) when cents is less than 10000 implies not(trialFloor("linkedin-ads", cents)).

Check lawNoStoppedTrial(contacted of integer, stopped of integer) when
  (contacted is greater than 0 and stopped times 100 is at least contacted times 3) implies not(trialStopReady(contacted, stopped)).

Check lawTrialStepBound(channels of integer, maxStep of integer) when
  maxStep is at least 0 implies trialShare(channels, maxStep) is at most maxStep.

Check lawTrialHold(portion of integer, perTask of integer, largest of integer) when
  trialBudget(false, portion, perTask, largest) is 0.

Check lawTrialBounded(ready of boolean, portion of integer, perTask of integer, largest of integer) when
  trialBudget(ready, portion, perTask, largest) is greater than 0 implies
    (ready and trialBudget(ready, portion, perTask, largest) is at most portion
      and trialBudget(ready, portion, perTask, largest) is at most perTask
      and trialBudget(ready, portion, perTask, largest) is at most largest).
```

### Compare acquisition targets against paid results

Compare one reviewed USD assumption for the exact product, campaign and goal: a positive target in whole cents
or, for product and GPU sales, the net contribution per sale after variable costs and expected refunds times
the assumed conversion from the paid goal to a sale, in 0 to 10,000 basis points (10,000 for a sale), rounded
down to whole cents and bounded to stay an exact integer. Only a signup, activation or sale matching the
selected audience compares; other motions allow only explicit signup or activation cost targets, and sales,
revenue or contribution are never inferred from a job, hire or investment.

The campaign gate blends recipients and paid impressions, can count unpaid outcomes and an authorized or
higher attested cost, and is reported apart from settled ad costs and mature first-party acquisitions per
channel. Missing evidence differs from zero acquisitions, and a mismatched goal, disputed attribution,
immature placement, insufficient impressions or missing denominator or cost withholds the comparison. The
channel cost, rounded up, is compared with the target, a positive difference meaning it exceeded it, and every
trial hold stays.

```rules
Check economicsScope(motion of string, goal of string, expected of string, reviewed of boolean,
    sameProduct of boolean, derived of boolean) when
  reviewed and sameProduct and trialGoal(goal, expected) and
    (salesMotion(motion) or (not(derived) and goal is not "sale")).

Check lawEconomicsNeedsReview(motion of string, goal of string, expected of string, reviewed of boolean,
    sameProduct of boolean, derived of boolean) when
  economicsScope(motion, goal, expected, reviewed, sameProduct, derived)
    implies (reviewed and sameProduct and trialGoal(goal, expected)).

Check lawContributionOnlyForSales(motion of string, goal of string, expected of string) when
  economicsScope(motion, goal, expected, true, true, true)
    implies salesMotion(motion).

Compute breakEvenCpa(contribution of integer, conversion of integer, sale of boolean) returning integer using
  if (contribution is less than 0 or contribution is greater than 900719925474 or conversion is less than 0 or conversion is greater than 10000
      or (sale and conversion is not 10000)) -1
  else (contribution times conversion) divided by 10000.

Check lawBreakEvenRoundsDown(contribution of integer, conversion of integer, sale of boolean) when
  breakEvenCpa(contribution, conversion, sale) is at least 0 implies
    (breakEvenCpa(contribution, conversion, sale) times 10000 is at most contribution times conversion and
      contribution times conversion minus breakEvenCpa(contribution, conversion, sale) times 10000 is less than 10000).

Compute paidTargetGap(cost of integer, target of integer) returning integer using cost minus target.

Compute paidTargetReading(complete of boolean, aligned of boolean, credible of boolean, mature of boolean,
    impressions of integer, minimum of integer, acquired of integer, cost of integer, target of integer) returning string using
  if (not(complete)) "missing-paid-evidence"
  else if (not(aligned)) "different-goal"
  else if (not(credible) or acquired is greater than impressions) "review-attribution"
  else if (not(mature)) "immature-placement"
  else if (minimum is at most 0 or impressions is less than minimum) "insufficient-impressions"
  else if (acquired is at most 0) "no-mature-acquisitions"
  else if (cost is at most 0 or target is less than 0) "review-cost"
  else if (paidTargetGap(cost, target) is greater than 0) "above-target"
  else "within-target".

Check lawPaidComparisonNeedsEvidence(complete of boolean, aligned of boolean, credible of boolean, mature of boolean,
    impressions of integer, minimum of integer, acquired of integer, cost of integer, target of integer) when
  paidTargetReading(complete, aligned, credible, mature, impressions, minimum, acquired, cost, target) is "within-target"
    implies (complete and aligned and credible and mature and minimum is greater than 0 and impressions is at least minimum
      and acquired is greater than 0 and acquired is at most impressions and cost is greater than 0 and cost is at most target).

Check lawPaidTargetIncludesEquality(cost of integer) when
  cost is greater than 0 implies paidTargetReading(true, true, true, true, 100, 100, 1, cost, cost) is "within-target".
```

### Paid human work needs complete proof from an adult in good standing

Proof carries an evidence URL, an FTC disclosure, a valid place and time, and verified signups or a completed
shift. The worker is aged 18 to 120 and not banned; any other age cannot be hired or paid.

```rules
Value marketingAdultAge of integer equals 18.
Value marketingMaxAge of integer equals 120.

Check adultParticipantAge(age of integer) when age is at least marketingAdultAge and age is at most marketingMaxAge.

Check proofApprovable(hasEvidenceUrl of boolean, ftcDisclosed of boolean, geoTimeValid of boolean,
    verifiedSignupsOrShiftDone of boolean, workerAge of integer, workerBanned of boolean) when
  hasEvidenceUrl and ftcDisclosed and geoTimeValid and verifiedSignupsOrShiftDone
    and adultParticipantAge(workerAge) and not(workerBanned).

Check lawUnderageNeverPaid(hasEvidenceUrl of boolean, ftcDisclosed of boolean, geoTimeValid of boolean,
    verifiedSignupsOrShiftDone of boolean, workerAge of integer, workerBanned of boolean) when
  not(adultParticipantAge(workerAge)) implies
    not(proofApprovable(hasEvidenceUrl, ftcDisclosed, geoTimeValid, verifiedSignupsOrShiftDone, workerAge, workerBanned)).

Check lawProofRequiresEvidenceAndAdult(hasEvidenceUrl of boolean, ftcDisclosed of boolean, geoTimeValid of boolean,
    verifiedSignupsOrShiftDone of boolean, workerAge of integer, workerBanned of boolean) when
  proofApprovable(hasEvidenceUrl, ftcDisclosed, geoTimeValid, verifiedSignupsOrShiftDone, workerAge, workerBanned) implies (
    hasEvidenceUrl
      and ftcDisclosed
      and geoTimeValid
      and verifiedSignupsOrShiftDone
      and adultParticipantAge(workerAge)
      and not(workerBanned)
  ).

Value workerAgeValues equals Set(-1, 0, 16, 17, 18, 24, 120, 121).
```

### A proof or video that needs a likeness release is approved only with one

A participant proof that needs a release, and QA approval of a video that shows a person, each need a signed
likeness release.

```rules
Check likenessReleaseOk(needsRelease of boolean, hasRelease of boolean) when needsRelease implies hasRelease.

Check creatorProofApprovable(hasEvidenceUrl of boolean, ftcDisclosed of boolean, geoTimeValid of boolean,
    verifiedSignupsOrShiftDone of boolean, workerAge of integer, workerBanned of boolean, needsRelease of boolean, hasRelease of boolean) when
  proofApprovable(
    hasEvidenceUrl, ftcDisclosed, geoTimeValid, verifiedSignupsOrShiftDone, workerAge, workerBanned
  ) and likenessReleaseOk(needsRelease, hasRelease).

Check lawCreatorProofRequiresLikenessRelease(hasEvidenceUrl of boolean, ftcDisclosed of boolean, geoTimeValid of boolean,
    verifiedSignupsOrShiftDone of boolean, workerAge of integer, workerBanned of boolean) when
  not(creatorProofApprovable(
    hasEvidenceUrl, ftcDisclosed, geoTimeValid, verifiedSignupsOrShiftDone, workerAge, workerBanned, true, false
  )).
```

### Payouts pass anti-fraud, line, lifetime and tax limits

The policy sets the lowest payable tier, the cap for capped line types, the tier free of the lifetime cap, the
lifetime cap and the annual tax-form threshold. A payout needs a payable tier, a positive amount and a
non-VoIP line. A capped line gets at most its cap. Below the uncapped tier, lifetime payouts stay within the
lifetime cap. Annual payouts over the threshold need a tax form on file. Duplicate media and quarantined
clusters are refused.

```rules
Kind PayoutLimits means {
  minPayableTier of integer,
  cappedLineCents of integer,
  uncappedTier of integer,
  lifetimeCapCents of integer,
  taxFormThresholdCents of integer
}.

Check antiFraudPayoutAllowed(payoutLimits of PayoutLimits, payoutTier of integer, amountCents of integer,
    isCappedLine of boolean, isVoip of boolean, priorLifetimeCents of integer, annualWorkerCents of integer, hasTaxForm of boolean,
    mediaDuplicate of boolean, clusterQuarantined of boolean) when
  payoutTier is at least payoutLimits.minPayableTier and amountCents is greater than 0 and priorLifetimeCents is at least 0
    and annualWorkerCents is at least 0 and not(isVoip)
    and (not(isCappedLine) or amountCents is at most payoutLimits.cappedLineCents)
    and (payoutTier is at least payoutLimits.uncappedTier or roomFor(priorLifetimeCents, amountCents, payoutLimits.lifetimeCapCents))
    and (roomFor(annualWorkerCents, amountCents, payoutLimits.taxFormThresholdCents) or hasTaxForm)
    and not(mediaDuplicate) and not(clusterQuarantined).

Check lawTierBelowPayableNeverPaid(payoutLimits of PayoutLimits, payoutTier of integer, amountCents of integer,
    isCappedLine of boolean, isVoip of boolean, priorLifetimeCents of integer, annualWorkerCents of integer, hasTaxForm of boolean,
    mediaDuplicate of boolean, clusterQuarantined of boolean) when
  (payoutTier is less than payoutLimits.minPayableTier) implies not(antiFraudPayoutAllowed(
    payoutLimits, payoutTier, amountCents, isCappedLine, isVoip, priorLifetimeCents, annualWorkerCents, hasTaxForm, mediaDuplicate, clusterQuarantined
  )).

Check lawVoipNeverPaid(payoutLimits of PayoutLimits, payoutTier of integer, amountCents of integer, isCappedLine of boolean,
    priorLifetimeCents of integer, annualWorkerCents of integer, hasTaxForm of boolean, mediaDuplicate of boolean,
    clusterQuarantined of boolean) when
  not(antiFraudPayoutAllowed(
    payoutLimits, payoutTier, amountCents, isCappedLine, true, priorLifetimeCents, annualWorkerCents, hasTaxForm, mediaDuplicate, clusterQuarantined
  )).

Check lawCappedLinePayoutWithinCap(payoutLimits of PayoutLimits, payoutTier of integer, amountCents of integer,
    isVoip of boolean, priorLifetimeCents of integer, annualWorkerCents of integer, hasTaxForm of boolean, mediaDuplicate of boolean,
    clusterQuarantined of boolean) when
  (amountCents is greater than payoutLimits.cappedLineCents) implies not(antiFraudPayoutAllowed(
    payoutLimits, payoutTier, amountCents, true, isVoip, priorLifetimeCents, annualWorkerCents, hasTaxForm, mediaDuplicate, clusterQuarantined
  )).

Check lawConsumerLifetimeCapNeverExceeded(payoutLimits of PayoutLimits, payoutTier of integer, amountCents of integer,
    isCappedLine of boolean, isVoip of boolean, priorLifetimeCents of integer, annualWorkerCents of integer, hasTaxForm of boolean,
    mediaDuplicate of boolean, clusterQuarantined of boolean) when
  (payoutTier is less than payoutLimits.uncappedTier and priorLifetimeCents plus amountCents is greater than payoutLimits.lifetimeCapCents) implies not(antiFraudPayoutAllowed(
    payoutLimits, payoutTier, amountCents, isCappedLine, isVoip, priorLifetimeCents, annualWorkerCents, hasTaxForm, mediaDuplicate, clusterQuarantined
  )).

Check lawTaxFormRequiredOverThreshold(payoutLimits of PayoutLimits, payoutTier of integer, amountCents of integer,
    isCappedLine of boolean, isVoip of boolean, priorLifetimeCents of integer, annualWorkerCents of integer, mediaDuplicate of boolean,
    clusterQuarantined of boolean) when
  (annualWorkerCents plus amountCents is greater than payoutLimits.taxFormThresholdCents) implies not(antiFraudPayoutAllowed(
    payoutLimits, payoutTier, amountCents, isCappedLine, isVoip, priorLifetimeCents, annualWorkerCents, false, mediaDuplicate, clusterQuarantined
  )).

Check lawDuplicateOrQuarantinedBlocked(payoutLimits of PayoutLimits, payoutTier of integer, amountCents of integer,
    isCappedLine of boolean, isVoip of boolean, priorLifetimeCents of integer, annualWorkerCents of integer, hasTaxForm of boolean) when
  not(antiFraudPayoutAllowed(
    payoutLimits, payoutTier, amountCents, isCappedLine, isVoip, priorLifetimeCents, annualWorkerCents, hasTaxForm, true, false
  )) and not(antiFraudPayoutAllowed(
    payoutLimits, payoutTier, amountCents, isCappedLine, isVoip, priorLifetimeCents, annualWorkerCents, hasTaxForm, false, true
  )).

Value payoutLimitsValues equals Set(
  { minPayableTier set to 2, cappedLineCents set to 200, uncappedTier set to 4, lifetimeCapCents set to 2000, taxFormThresholdCents set to 50000 },
  { minPayableTier set to 1, cappedLineCents set to 0, uncappedTier set to 3, lifetimeCapCents set to 1800, taxFormThresholdCents set to 49800 }
).
Value payoutTierValues equals Set(0, 1, 2, 3, 4).
Value priorLifetimeCentsValues equals Set(-1, 0, 1800, 2000).
Value annualWorkerCentsValues equals Set(-1, 0, 49800, 50000).
```

### A venue deal or go-live stays within budget and needs a verified callback, a signed contract and a safe contact

The offer is between zero and the venue maximum. A venue kit or go-live also needs a safe contact.

```rules
Check bdDealWithinBounds(offeredCents of integer, maxVenueCents of integer, callbackVerified of boolean,
    contractSigned of boolean) when
  offeredCents is at least 0 and maxVenueCents is at least 0 and offeredCents is at most maxVenueCents and callbackVerified
    and contractSigned.

Check lawBdDealRequiresBoundsCallbackAndContract(offeredCents of integer, maxVenueCents of integer,
    callbackVerified of boolean, contractSigned of boolean) when
  bdDealWithinBounds(offeredCents, maxVenueCents, callbackVerified, contractSigned) implies (
    offeredCents is at least 0
      and offeredCents is at most maxVenueCents
      and callbackVerified
      and contractSigned
  ).

Check bdKitOrGoLiveShippable(offeredCents of integer, maxVenueCents of integer, callbackVerified of boolean,
    contractSigned of boolean, contactSafe of boolean) when
  bdDealWithinBounds(offeredCents, maxVenueCents, callbackVerified, contractSigned)
    and contactSafe.

Check lawBdKitRequiresCallbackAndContract(offeredCents of integer, maxVenueCents of integer, callbackVerified of boolean,
    contractSigned of boolean, contactSafe of boolean) when
  (not(callbackVerified) or not(contractSigned) or not(contactSafe)) implies
    not(bdKitOrGoLiveShippable(offeredCents, maxVenueCents, callbackVerified, contractSigned, contactSafe)).

Value offeredCentsValues equals Set(-1, 0, 200, 500).
Value maxVenueCentsValues equals Set(0, 200).
```

### Review field evidence without releasing funds

A review needs an operating product, a healthy campaign, an adult's scoped permission, its audience and no
restriction, seen between permission and now, within 14 days. Creator video needs approval, a release and
spoken, visual and native labels; an offer is zero or armed within task, daily and monthly room. A
participant's proposed payout is its offer and also passes the payout limits. A decision needs the exact
preview, a separate reviewer and fresh, safe, unclaimed evidence. Any unmet check holds the review. Otherwise
it is reviewed before day 14; from day 14 a venue is due for audit and anything else expires.

```rules
Compute fieldDeadline(observedDay of integer) returning integer using observedDay plus 14.

Check fieldOpen(dueOn of integer, today of integer) when today is less than dueOn.

Check fieldWindow(observedAt of integer, authorizedAt of integer, now of integer, observedDay of integer, today of integer) when
  observedAt is at least authorizedAt and observedAt is at most now and observedDay is at most today and fieldOpen(fieldDeadline(observedDay), today).

Check fieldConsent(operating of boolean, healthy of boolean, scoped of boolean, adult of boolean, restricted of boolean, sameAudience of boolean) when
  operating and healthy and scoped and adult and not(restricted) and sameAudience.

Check fieldCreator(approvedVideo of boolean, signedRelease of boolean, spoken of boolean, visible of boolean, nativeLabel of boolean) when
  approvedVideo and signedRelease and spoken and visible and nativeLabel.

Check fieldOffer(cents of integer, perTask of integer, armed of boolean, dailyLeft of integer, monthlyLeft of integer) when
  cents is 0 or (armed and cents is greater than 0 and cents is at most perTask and cents is at most dailyLeft and cents is at most monthlyLeft).

Check fieldDecision(exact of boolean, separate of boolean, fresh of boolean, safe of boolean, supported of boolean, unclaimed of boolean) when
  exact and separate and fresh and safe and supported and unclaimed.

Compute fieldStatus(guarded of boolean, venue of boolean, observedDay of integer, today of integer) returning string using
  if (not(guarded)) "held"
  else if (today is at least fieldDeadline(observedDay)) (if (venue) "audit-due" else "expired")
  else "reviewed".

Check lawFieldReviewNeedsIndependentEvidence(fresh of boolean, safe of boolean, supported of boolean, unclaimed of boolean) when
  not(fieldDecision(true, false, fresh, safe, supported, unclaimed)) and
  not(fieldDecision(false, true, fresh, safe, supported, unclaimed)).

Check lawFieldStopAlwaysHolds(operating of boolean, healthy of boolean, scoped of boolean, adult of boolean, sameAudience of boolean) when
  not(fieldConsent(operating, healthy, scoped, adult, true, sameAudience)).

Check lawFieldDeadlineCloses(observedAt of integer, authorizedAt of integer, now of integer, observedDay of integer) when
  not(fieldWindow(observedAt, authorizedAt, now, observedDay, fieldDeadline(observedDay))) and
  fieldStatus(true, true, observedDay, fieldDeadline(observedDay)) is "audit-due".

Check lawNoDuplicateFieldClaim(exact of boolean, separate of boolean, fresh of boolean, safe of boolean, supported of boolean) when
  not(fieldDecision(exact, separate, fresh, safe, supported, false)).

Check lawFieldOfferHonorsOtherWork(cents of integer, perTask of integer, allowance of integer, existing of integer) when
  (cents is greater than 0 and fieldOffer(cents, perTask, true, allowance minus existing, allowance minus existing))
    implies cents plus existing is at most allowance.

Check lawNoDisarmedFieldOffer(cents of integer, perTask of integer, dailyLeft of integer, monthlyLeft of integer) when
  fieldOffer(cents, perTask, false, dailyLeft, monthlyLeft) implies cents is 0.

Check lawCreatorNeedsRelease(approvedVideo of boolean, spoken of boolean, visible of boolean, nativeLabel of boolean) when
  not(fieldCreator(approvedVideo, false, spoken, visible, nativeLabel)).
```

### Close a due venue audit with separate evidence

Only a venue due for audit can be audited, against its exact original commitment and current holds. The
observation falls from the audit deadline and not in the future. It needs the exact preview, a separate
attester and new, unclaimed evidence.

Supporting evidence marks the venue audited, otherwise held; an audit never lifts another hold. A due or held
audit stays on the agenda, ranked with receipts, until audited.

```rules
Check fieldAuditReady(venue of boolean, exact of boolean, supported of boolean, observedAt of integer, deadline of integer, nowAt of integer) when
  venue and exact and supported and observedAt is at least deadline and observedAt is at most nowAt.

Compute fieldAuditStatus(initialStatus of string, recorded of boolean, supported of boolean) returning string using
  if (not(recorded) or initialStatus is not "audit-due") initialStatus
  else if (supported) "audited" else "held".

Compute fieldAuditReminder(due of boolean, status of string) returning string using
  if (not(due) or status is "audited") "none"
  else if (status is "audit-due") "venue-audit" else "venue-audit-held".

Check lawVenueCannotCloseBeforeDeadline(venue of boolean, observedAt of integer, deadline of integer, nowAt of integer) when
  (not(venue) or observedAt is less than deadline or observedAt is greater than nowAt) implies
    not(fieldAuditReady(venue, true, true, observedAt, deadline, nowAt)).

Check lawAuditCannotLiftHold(recorded of boolean, supported of boolean) when
  fieldAuditStatus("held", recorded, supported) is "held".

Check lawAuditRequiresSupportingEvidence(supported of boolean) when
  (fieldAuditStatus("audit-due", true, supported) is "audited") is supported.

Check lawAuditedLeavesAgenda(due of boolean) when fieldAuditReminder(due, "audited") is "none".
```

### A bandit arm stays within its CPA and STOP-rate ceilings

The default STOP ceiling is 500 bps. A policy phase may fix the CPA ceiling, each later phase below the one
before. Without a phase it is the arm's target times its multiplier in basis points, rounded to cents. STOP
counts are compared with the ceiling before rounding, and equality stays within it. An arm halts only after
200 contacts, or earlier when the Wilson lower bound exceeds the ceiling. Weights stay within 0 to 10,000 bps
and move at most the step limit, 2,000 bps by default.

```rules
Value banditMaxStopRateBps of integer equals 500.

Compute banditCpaCeiling(phaseCeilingCents of integer, targetCpaCents of integer, multiplierBps of integer) returning integer using
  if (phaseCeilingCents is at least 0) phaseCeilingCents
  else (targetCpaCents times multiplierBps plus 5000) divided by 10000.

Check cpaPhasesTighten(earlierCents of integer, laterCents of integer) when
  laterCents is at least 0 and laterCents is less than earlierCents.

Check lawCpaCeilingTightensByPhase(earlierCents of integer, laterCents of integer, targetCpaCents of integer, multiplierBps of integer) when
  cpaPhasesTighten(earlierCents, laterCents) implies
    banditCpaCeiling(earlierCents, targetCpaCents, multiplierBps) is greater than banditCpaCeiling(laterCents, targetCpaCents, multiplierBps).

Check banditArmEligible(cpaCents of integer, maxCpaCents of integer, stopRateBps of integer, maxStopRateBps of integer) when
  cpaCents is at least 0 and maxCpaCents is at least 0 and cpaCents is at most maxCpaCents and stopRateBps is at least 0 and maxStopRateBps is at least 0
    and stopRateBps is at most maxStopRateBps.

Check lawBanditKillsHighCpaOrStopRate(cpaCents of integer, maxCpaCents of integer, stopRateBps of integer,
    maxStopRateBps of integer) when
  (cpaCents is greater than maxCpaCents or stopRateBps is greater than maxStopRateBps) implies not(banditArmEligible(
    cpaCents, maxCpaCents, stopRateBps, maxStopRateBps
  )).

Value earlierCentsValues equals Set(-1, 0, 2500, 3500, 4500).
Value laterCentsValues equals Set(-1, 0, 2500, 3500, 4500).
Value cpaCentsValues equals Set(-1, 0, 850, 2200).
Value maxCpaCentsValues equals Set(0, 2125).
Value stopRateBpsValues equals Set(-1, 0, 300, 500, 600).
Value maxStopRateBpsValues equals Set(0, 500).

Value banditMinStopSamples of integer equals 200.

Check stopRateExceedsCeiling(contactedCount of integer, stoppedCount of integer, maxStopRateBps of integer) when
  exceedsBps(stoppedCount, contactedCount, maxStopRateBps).

Check lawStopRateAtCeilingDoesNotTrigger(contactedCount of integer, stoppedCount of integer, maxStopRateBps of integer) when
  (stoppedCount times 10000 is contactedCount times maxStopRateBps) implies
    not(stopRateExceedsCeiling(contactedCount, stoppedCount, maxStopRateBps)).

Check banditStopKillSampleReady(contactedCount of integer, minStopSamples of integer, wilsonLcbExceedsCeiling of boolean) when
  contactedCount is at least minStopSamples or wilsonLcbExceedsCeiling.

Check banditStopKillTriggered(contactedCount of integer, stoppedCount of integer, maxStopRateBps of integer,
    minStopSamples of integer, wilsonLcbExceedsCeiling of boolean) when
  contactedCount is greater than 0 and (
    wilsonLcbExceedsCeiling
      or (contactedCount is at least minStopSamples and stopRateExceedsCeiling(contactedCount, stoppedCount, maxStopRateBps))
  ).

Check lawSmallSampleNoiseDoesNotTriggerBanditStopKill(contactedCount of integer, stoppedCount of integer,
    maxStopRateBps of integer) when
  (contactedCount is less than banditMinStopSamples) implies
    not(banditStopKillTriggered(contactedCount, stoppedCount, maxStopRateBps, banditMinStopSamples, false)).

Value contactedCountValues equals Set(0, 20, 199, 200, 400).
Value stoppedCountValues equals Set(0, 1, 10, 11, 40).

Value banditMaxStepDeltaBps of integer equals 2000.

Check banditStepDeltaAllowed(prevWeightBps of integer, nextWeightBps of integer, maxStepDeltaBps of integer) when
  prevWeightBps is at least 0 and prevWeightBps is at most 10000 and nextWeightBps is at least 0 and nextWeightBps is at most 10000
    and maxStepDeltaBps is at least 0 and nextWeightBps minus prevWeightBps is at most maxStepDeltaBps
    and prevWeightBps minus nextWeightBps is at most maxStepDeltaBps.

Check lawBanditStepDeltaBounded(prevWeightBps of integer, nextWeightBps of integer, maxStepDeltaBps of integer) when
  banditStepDeltaAllowed(prevWeightBps, nextWeightBps, maxStepDeltaBps) implies (
    nextWeightBps minus prevWeightBps is at most maxStepDeltaBps
      and prevWeightBps minus nextWeightBps is at most maxStepDeltaBps
  ).

Value prevWeightBpsValues equals Set(-1, 0, 2500, 5000, 10000).
Value nextWeightBpsValues equals Set(-1, 0, 2500, 4500, 7500, 10000).
Value maxStepDeltaBpsValues equals Set(-1, 0, 2000).
```

### A held reserve unlocks from its unlock day while no-shows stay at or below the ceiling

The policy sets the unlock day and the no-show ceiling. The hold applies only while the reserved arm is live.

```rules
Check shouldLockReserve(unlockDay of integer, noShowCeilingBps of integer, dayOfCampaign of integer, directNoShowBps of integer,
    reserveArmAlive of boolean) when
  reserveArmAlive and (dayOfCampaign is less than unlockDay or directNoShowBps is greater than noShowCeilingBps).

Check lawReserveReleasesFromUnlockDayWhenNoShowLow(unlockDay of integer, noShowCeilingBps of integer,
    dayOfCampaign of integer, directNoShowBps of integer, reserveArmAlive of boolean) when
  (dayOfCampaign is at least unlockDay and directNoShowBps is at most noShowCeilingBps) implies
    not(shouldLockReserve(unlockDay, noShowCeilingBps, dayOfCampaign, directNoShowBps, reserveArmAlive)).

Value unlockDayValues equals Set(1, 15).
Value noShowCeilingBpsValues equals Set(0, 1500).
Value dayOfCampaignValues equals Set(1, 14, 15, 30).
Value directNoShowBpsValues equals Set(0, 1500, 1501, 3000).
```

### Paid intake pauses under queue pressure

A restricted messaging line, an overdue review, or open reviews or waiting outbound messages at their limit
pause it.

```rules
Check queuePressurePaused(lineRestricted of boolean, reviewOverdue of integer, reviewOpen of integer,
    reviewBacklogLimit of integer, outboundWaiting of integer, outboundBacklogLimit of integer) when
  lineRestricted
    or reviewOverdue is greater than 0
    or reviewOpen is at least reviewBacklogLimit
    or outboundWaiting is at least outboundBacklogLimit.

Check lawLineRestrictedPausesPaid(reviewOverdue of integer, reviewOpen of integer, reviewBacklogLimit of integer,
    outboundWaiting of integer, outboundBacklogLimit of integer) when
  queuePressurePaused(true, reviewOverdue, reviewOpen, reviewBacklogLimit, outboundWaiting, outboundBacklogLimit).

Check lawOverdueReviewPausesPaid(lineRestricted of boolean, reviewOverdue of integer, reviewOpen of integer,
    reviewBacklogLimit of integer, outboundWaiting of integer, outboundBacklogLimit of integer) when
  (reviewOverdue is greater than 0) implies queuePressurePaused(
    lineRestricted, reviewOverdue, reviewOpen, reviewBacklogLimit, outboundWaiting, outboundBacklogLimit
  ).

Check lawBacklogAtLimitPausesPaid(lineRestricted of boolean, reviewOverdue of integer, reviewOpen of integer,
    reviewBacklogLimit of integer, outboundWaiting of integer, outboundBacklogLimit of integer) when
  (reviewOpen is at least reviewBacklogLimit or outboundWaiting is at least outboundBacklogLimit) implies queuePressurePaused(
    lineRestricted, reviewOverdue, reviewOpen, reviewBacklogLimit, outboundWaiting, outboundBacklogLimit
  ).

Value reviewOverdueValues equals Set(0, 1, 2).
Value reviewOpenValues equals Set(0, 10, 20).
Value reviewBacklogLimitValues equals Set(10, 20).
Value outboundWaitingValues equals Set(0, 50, 100).
Value outboundBacklogLimitValues equals Set(50, 100).
```

## Story: Find openings

> As a job seeker or freelancer, I want to track openings on a chosen public
> board without treating a failed or partial read as a wave of closures.

### A board watch compares only complete readings

An incomplete read holds the watch and keeps the previous baseline. A posting is removed only when a complete,
error-free read of the same board no longer shows it. While no board is current, openings are unknown, never
none. A complete read marks each posting closed or removed, absent, new, seen or changed. A posting matches when
it is fresh, fits the role, workplace, location, contract and skills, and is not excluded; a workplace or
contract filter matches only an explicit label.

An opening is open only on a reading that checked its deadline and, if it has one, only before that exclusive
deadline.

```rules
Check observedRemoval(sameBoard of boolean, complete of boolean, prior of boolean, present of boolean, errors of integer) when
  sameBoard and complete and prior and not(present) and errors is 0.

Check lawNoRemovalOnPartialRead(sameBoard of boolean, prior of boolean, present of boolean, errors of integer) when
  not(observedRemoval(sameBoard, false, prior, present, errors)).

Check vacancyOpen(checked of boolean, timed of boolean, deadline of integer, nowAt of integer) when
  checked and (not(timed) or nowAt is less than deadline).

Check lawVacancyDeadlineIsExclusive(checked of boolean, deadline of integer, nowAt of integer) when
  nowAt is at least deadline implies not(vacancyOpen(checked, true, deadline, nowAt)).

Check lawUncheckedDeadlineNeedsRefresh(timed of boolean, deadline of integer, nowAt of integer) when
  not(vacancyOpen(false, timed, deadline, nowAt)).

Compute watchChange(complete of boolean, prior of boolean, present of boolean, closed of boolean, same of boolean) returning string using
  if (not(complete)) "held"
  else if (observedRemoval(true, complete, prior, present, 0)) (if (closed) "closed" else "removed")
  else if (not(present)) "absent"
  else if (not(prior)) "new"
  else if (same) "seen" else "changed".

Check watchMatch(fresh of boolean, role of boolean, place of boolean, location of boolean, contract of boolean, skills of boolean, excluded of boolean) when
  fresh and role and place and location and contract and skills and not(excluded).

Check lawWatchNeedsExplicitTerms(place of boolean, contract of boolean) when
  watchMatch(true, true, place, true, contract, true, false) implies (place and contract).

Check lawIncompleteWatchHolds(prior of boolean, present of boolean, closed of boolean, same of boolean) when
  watchChange(false, prior, present, closed, same) is "held".
```

### A role review matches preferences only on a current board and a certain quote

Role review is for an operating job search with safe input. A board is held if incomplete, stale if not
current, and superseded if a newer reading exists; otherwise it is current. A preference is matched only by a
certain quote, unmet by contrary text, and otherwise unknown.

A posting is shown only from a current board, once, safely and with a matching title: as a suggestion without
gaps, otherwise for review. The applicant chooses exactly one described posting.

```rules
Check roleReviewAllowed(motion of string, operating of boolean, safe of boolean) when
  motion is "job" and operating and safe.

Compute roleReviewBoard(complete of boolean, boardCurrent of boolean, latest of boolean) returning string using
  if (not(complete)) "held"
  else if (not(boardCurrent)) "stale"
  else if (not(latest)) "superseded"
  else "current".

Compute roleReviewFinding(quoted of boolean, contrary of boolean, uncertain of boolean) returning string using
  if (not(quoted) or uncertain) "unknown"
  else if (contrary) "unmet" else "matched".

Check lawUncertainRoleTextCannotMatch(quoted of boolean, contrary of boolean) when
  roleReviewFinding(quoted, contrary, true) is "unknown".

Compute roleReviewResult(boardCurrent of boolean, unique of boolean, safe of boolean, title of boolean, gaps of integer) returning string using
  if (not(boardCurrent and unique and safe and title)) "omit"
  else if (gaps is 0) "suggestion" else "review".

Check roleReviewChoice(matches of integer, described of boolean) when matches is 1 and described.

Check lawRoleReviewOnlyForSeekers(motion of string, operating of boolean, safe of boolean) when
  roleReviewAllowed(motion, operating, safe) implies (motion is "job" and operating and safe).

Check lawRoleReviewHoldsOldBoards(complete of boolean, boardCurrent of boolean, latest of boolean) when
  (roleReviewBoard(complete, boardCurrent, latest) is "current") implies (complete and boardCurrent and latest).

Check lawSupersededBoardCannotSuggest(complete of boolean, boardCurrent of boolean) when
  roleReviewBoard(complete, boardCurrent, false) is not "current".

Check lawRoleReviewNeedsQuote(quoted of boolean, contrary of boolean, uncertain of boolean) when
  (roleReviewFinding(quoted, contrary, uncertain) is "matched") implies
    (quoted and not(contrary or uncertain)).

Check lawRoleReviewNeedsEvidence(boardCurrent of boolean, unique of boolean, safe of boolean, title of boolean, gaps of integer) when
  (roleReviewResult(boardCurrent, unique, safe, title, gaps) is not "omit") implies
    (boardCurrent and unique and safe and title).

Check lawRoleReviewSeparatesGaps(gaps of integer) when
  (gaps is greater than 0) implies (roleReviewResult(true, true, true, true, gaps) is "review").

Check lawRoleReviewNeedsChoice(matches of integer, described of boolean) when
  roleReviewChoice(matches, described) implies (matches is 1 and described).
```

### An excluded posting stays excluded and keeps its opening across revisions

A posting passes only if it was checked when exclusions apply and is not excluded, so redaction cannot undo an
exclusion. It stays the same opening when already linked, or when its ID matches on the same board or on one
without board data. Keep a watched opening on one opportunity and in one campaign. Check saved posting
identities and both the posting and application links when assigning a role, including a manual link or the
first role on a research record. Unwatched manual roles can still track separate contacts.

```rules
Check watchScreen(required of boolean, checked of boolean, excluded of boolean) when
  (not(required) or checked) and not(excluded).

Check watchSameOpening(linked of boolean, sameId of boolean, sameBoard of boolean, unknownBoard of boolean) when
  linked or (sameId and (sameBoard or unknownBoard)).

Check lawWatchExclusionSurvivesRedaction(required of boolean, checked of boolean) when
  not(watchScreen(required, checked, true)).

Check lawWatchPostingSurvivesMove(linked of boolean) when watchSameOpening(linked, true, true, false).
```

### A posting change is recorded on the same opening only after the applicant's review

A posting change is reconciled onto the same opening in the same scope, at the research stage and not yet
pursued, with current watch proof and an actual change. It shows a preview and records only after the
applicant's review. A new deadline replaces the saved one only when earlier or when none was saved.

```rules
Check earlierPostingDeadline(hasSaved of boolean, savedAt of integer, hasNew of boolean, observedAt of integer) when
  hasNew and (not(hasSaved) or observedAt is less than savedAt).

Check lawRetainEarlierDeadline(savedAt of integer, observedAt of integer) when
  observedAt is at least savedAt implies not(earlierPostingDeadline(true, savedAt, true, observedAt)).

Check lawReviewNewDeadline(observedAt of integer) when earlierPostingDeadline(false, 0, true, observedAt).

Compute postingReconciliation(sameOpening of boolean, sameScope of boolean, research of boolean, pursued of boolean, currentProof of boolean, changed of boolean, reviewed of boolean) returning string using
  if (not(sameOpening and sameScope and research and currentProof and changed) or pursued) "refuse"
  else if (reviewed) "record"
  else "preview".

Check lawPostingRevisionRequiresReview(sameOpening of boolean, sameScope of boolean, research of boolean, pursued of boolean, currentProof of boolean, changed of boolean, reviewed of boolean) when
  (postingReconciliation(sameOpening, sameScope, research, pursued, currentProof, changed, reviewed) is "record") implies
    (sameOpening and sameScope and research and not(pursued) and currentProof and changed and reviewed).

Check lawPursuedPostingCannotMove(reviewed of boolean) when
  postingReconciliation(true, true, true, true, true, true, reviewed) is "refuse".
```

### An application needs one open posting, quoted examples and an exact approval

Evidence is a direct or transferable example quoted from the posting and anchored in approved experience, or a
quoted gap that claims no experience. An application needs one available opening in an operating job search
and at least one example. Export needs the applicant's approval of the exact preview.

`application` prepares this owner-reviewed packet and never sends it; `apply` in
[Applications and proposals](./applications.md) queues and submits openings behind the owner's switches.
The packet's output names the `apply` report that records a hand-sent application, so `apply` never
applies to that opening again.

```rules
Check applicationEvidence(kind of string, quoted of boolean, anchored of boolean, approved of boolean) when
  if (kind is "gap") quoted and not(approved)
  else quoted and (kind is "direct" or kind is "transferable") and anchored and approved.

Check applicationReady(job of boolean, operating of boolean, matches of integer, available of boolean, examples of integer) when
  job and operating and matches is 1 and available and examples is greater than 0.

Check applicationExport(ready of boolean, owner of boolean, exact of boolean) when ready and owner and exact.

Check lawApplicationNeedsExamples(job of boolean, operating of boolean, matches of integer, available of boolean) when
  not(applicationReady(job, operating, matches, available, 0)).

Check lawApplicationNeedsReview(ready of boolean, owner of boolean, exact of boolean) when
  applicationExport(ready, owner, exact) implies (ready and owner and exact).
```

## Story: Advance an opportunity

> As a job seeker, freelancer, recruiter, seller or founder raising money, I
> want each opportunity to advance only on current evidence of an open role or
> listing, hiring mandate, buyer need, GPU requirement or fund fit, and to
> carry value only from confirmed outcomes.

Previews and reviews write nothing, and no record grants permission, sends or infers an outcome.

### Plan private record references before discovery

For an active built-in pilot, preview the local labels the owner can reserve for evidence before opening a
saved search, preserving existing references and separate audiences with identifiers stable on reordering, and
offering distinct milestone references, including a lost opportunity. The plan covers contact fit and the
evidence for the type of work: a job seeker's work example and materials; a recruiter's mandate, agency fit
and introduction route; a seller's buyer, need, fit, timeline and proof; GPU sales' model, latency,
throughput, interconnect, checkpointing, request, availability, terms and proof; and fundraising's thesis,
stage, investment size and introduction.

Additions return the proposed brief for separate review, existing labels are omitted, and paused or custom
work holds. Application or introduction receipts, interview records and pipeline milestones get different
references, a manual label stays separate even in a later revision, and a slot is recovered only from a
complete previously reviewed registration. The preview binds the current revision, and a new revision that
invalidates searches, assignments or evidence needs its own review. A label only marks where to cite evidence
the owner has checked; the plan never changes the brief, fetches a record, attests a claim, moves a deal or
runs discovery.

```rules
Check recordPlanMotion(motion of string) when
  motion is "job" or motion is "recruit" or motion is "product" or motion is "gpu" or motion is "fundraise".

Compute recordPlanStep(motion of string, operating of boolean, custom of boolean, added of integer) returning string using
  if (not(operating) or custom or not(recordPlanMotion(motion)) or added is less than 0) "hold"
  else if (added is 0) "registered" else "review".

Check recordPlanField(motion of string, itemKey of string) when
  (recordPlanMotion(motion) and itemKey is "contactFit") or
    (motion is "job" and (itemKey is "materials" or itemKey is "example")) or
    (motion is "recruit" and (itemKey is "mandate" or itemKey is "agencyFit" or itemKey is "route")) or
    (motion is "product" and (itemKey is "buyer" or itemKey is "need" or itemKey is "fit" or itemKey is "timeline" or itemKey is "proof")) or
    (motion is "gpu" and (itemKey is "model" or itemKey is "latency" or itemKey is "throughput" or
      itemKey is "interconnect" or itemKey is "checkpointing" or itemKey is "request" or itemKey is "availability" or
      itemKey is "terms" or itemKey is "proof")) or
    (motion is "fundraise" and (itemKey is "thesisFit" or itemKey is "stageFit" or itemKey is "checkFit" or itemKey is "introduction")).

Check recordPlanEvent(motion of string, itemKey of string) when
  (motion is "job" and itemKey is "application") or
    (motion is "recruit" and itemKey is "introduction") or
    ((motion is "job" or motion is "recruit") and itemKey is "interview").

Check lawRecordPlanEventScope(motion of string, itemKey of string) when
  recordPlanEvent(motion, itemKey) implies (motion is "job" or motion is "recruit").

Check lawRecordPlanReview(motion of string, operating of boolean, custom of boolean, added of integer) when
  (recordPlanStep(motion, operating, custom, added) is "review") implies
    (operating and not(custom) and recordPlanMotion(motion) and added is greater than 0).

Check lawRecordPlanNoEditWithoutAdditions(motion of string) when
  recordPlanStep(motion, true, false, 0) is not "review".

Check lawRecordPlanHiringEvidence(motion of string) when
  (recordPlanField(motion, "materials") implies motion is "job") and
    (recordPlanField(motion, "mandate") implies motion is "recruit").
```

### A target adapter defines what counts as a win

An adapter's stages end in its goal. A ready opportunity advances one stage at a time, and any open one may be
lost. Nothing moves past the goal.

```rules
Check targetAdvance(ready of boolean, currentIndex of integer, followingIndex of integer, finalIndex of integer, lost of boolean) when
  currentIndex is at least 0 and currentIndex is less than finalIndex and
    (lost or (ready and followingIndex is currentIndex plus 1)).

Check lawNoUnqualifiedWin(currentIndex of integer, finalIndex of integer) when
  not(targetAdvance(false, currentIndex, finalIndex, finalIndex, false)).

Check lawTargetWinIsFinal(ready of boolean, finalIndex of integer, followingIndex of integer, lost of boolean) when
  not(targetAdvance(ready, finalIndex, followingIndex, finalIndex, lost)).
```

### Separate interest from commitments and realized revenue

An opportunity moves forward from research to introduction, contact and meeting, and may skip ahead. After a
meeting, investors go to diligence, then optionally soft interest, then a commitment; others go to a proposal,
then a win. A commitment or win needs a positive amount in cents. Any opportunity not yet won, committed or
lost may be lost.

```rules
Check advances(priorStage of string, following of string, investor of boolean, cents of integer) when
  if (following is "lost") priorStage is not "won" and priorStage is not "lost" and priorStage is not "committed"
  else if (priorStage is "research") following is "intro" or following is "contacted" or following is "meeting"
  else if (priorStage is "intro") following is "contacted" or following is "meeting"
  else if (priorStage is "contacted") following is "meeting"
  else if (priorStage is "meeting") (if (investor) following is "diligence" else following is "proposal")
  else if (priorStage is "diligence") investor and (following is "soft" or (following is "committed" and cents is greater than 0))
  else if (priorStage is "soft") investor and following is "committed" and cents is greater than 0
  else priorStage is "proposal" and not(investor) and following is "won" and cents is greater than 0.

Check lawCommitmentsRequireValue(priorStage of string, investor of boolean, cents of integer) when
  advances(priorStage, "committed", investor, cents) implies (investor and cents is greater than 0).

Check lawWinsRequireValue(priorStage of string, investor of boolean) when
  not(advances(priorStage, "won", investor, 0)).
```

### Hiring paths move from research to applied or introduced, interview, offer and accepted

When ready, a job moves from research to applied and a recruiting mandate from research to introduced, then
both go to interview, offer and accepted. Any stage but accepted or lost may be lost. Product, fundraising and
GPU deals follow the sales stages; they advance when ready and may be lost at any stage. Nothing reaches an
offer without readiness.

```rules
Check motionStage(motion of string, priorStage of string, following of string, ready of boolean, cents of integer) when
  if (motion is "job" or motion is "recruit")
    if (following is "lost") priorStage is not "accepted" and priorStage is not "lost"
    else ready and (
      (priorStage is "research" and following is (if (motion is "job") "applied" else "introduced"))
      or ((priorStage is "applied" or priorStage is "introduced") and following is "interview")
      or (priorStage is "interview" and following is "offer")
      or (priorStage is "offer" and following is "accepted"))
  else (motion is "product" or motion is "fundraise" or motion is "gpu")
    and (ready or following is "lost") and advances(priorStage, following, motion is "fundraise", cents).

Check lawNoAutomaticOffer(motion of string, priorStage of string, cents of integer) when
  not(motionStage(motion, priorStage, "offer", false, cents)).
```

### Preview qualification without changing the opportunity

An operator may check a proposal against an existing workspace before saving it, reading one verified snapshot
with the same mode, operator and clock and keeping the private input and claim review local. It checks the
same contact, campaign, watched opening, revision and sources as a save and shows the current and proposed
qualification, including a hold or a hiring process limited to milestones, counting only outstanding approvals
bound to the exact current revision that a save would replace. An explicit save checks the current evidence
again and may still record incomplete research.

```rules
Compute qualificationDecision(preview of boolean, refresh of boolean, ready of boolean, progressionOnly of boolean) returning string using
  if (not(preview)) "record"
  else if (refresh) "refuse"
  else if (not(ready)) "held"
  else if (progressionOnly) "progression-only"
  else "ready".

Check affectedApproval(bound of boolean, phase of string, reviewed of boolean) when
  bound and reviewed and phase is "Approved".

Check lawPreviewNeverRecords(refresh of boolean, ready of boolean, progressionOnly of boolean) when
  qualificationDecision(true, refresh, ready, progressionOnly) is not "record".

Check lawPreviewRefusesRefresh(ready of boolean, progressionOnly of boolean) when
  qualificationDecision(true, true, ready, progressionOnly) is "refuse".

Check lawPreviewKeepsHolds(ready of boolean, progressionOnly of boolean) when
  (qualificationDecision(true, false, ready, progressionOnly) is "ready") is (ready and not(progressionOnly)).

Check lawApprovalRequiresCurrentRevision(phase of string, reviewed of boolean) when
  not(affectedApproval(false, phase, reviewed)).
```

### Outreach needs current evidence and a ready, matched, open opportunity

Evidence is current from observation through expiry. Linked outreach must be direct to a ready, matched, open
opportunity; unlinked direct is product only.

```rules
Check currentEvidence(observed of integer, today of integer, through of integer) when
  observed is at most today and today is at most through.

Check lawExpiredEvidenceRejected(observed of integer, today of integer, through of integer) when
  (through is less than today) implies not(currentEvidence(observed, today, through)).

Check qualifiedOutreach(motion of string, direct of boolean, linked of boolean, ready of boolean, matched of boolean, terminal of boolean) when
  if (linked) direct and ready and matched and not(terminal)
  else not(direct) or motion is "product".

Check lawUnqualifiedHiringContactRejected(ready of boolean, matched of boolean, terminal of boolean) when
  not(qualifiedOutreach("recruit", true, false, ready, matched, terminal)).

Check lawNeverSolicitClosedDeal(motion of string, direct of boolean, ready of boolean, matched of boolean) when
  not(qualifiedOutreach(motion, direct, true, ready, matched, true)).
```

### A hiring step needs current watch evidence and never authorizes outreach

A watched role needs authoritative evidence, still present on the same route, before its deadline. A recorded
hiring receipt supports later steps, never outreach, and when only a recorded process can advance the agenda
keeps the hiring milestone reminder. An unpursued research-stage opening refreshes only to a new, unexpired
reading of the same opening.

For recruiting, qualification binds the posting's normalized title, description, department, team, location,
country, workplace and employment terms, kept as a digest with the watch and qualification; capture metadata,
publication times, other openings and watch filters are ignored in that comparison, while recency, exclusion,
route and deadline keep their own tests. A changed posting or missing terms proof holds outreach even on the
original links, and a watch without the proof is rescanned. Refreshing the same unpursued opening keeps the
mandate and the saved deadline unless the new one is earlier, then needs fresh qualification and approval; a
saved review is never upgraded silently.

```rules
Check hiringWatchReady(bound of boolean, authoritative of boolean, present of boolean, sameRoute of boolean, deadlineCovered of boolean) when
  not(bound) or (authoritative and present and sameRoute and deadlineCovered).

Check hiringProcessRecorded(outbound of boolean, verified of boolean, sameReceipt of boolean, onTime of boolean, recordedAt of integer, nowAt of integer) when
  not(outbound) and verified and sameReceipt and onTime and recordedAt is at most nowAt.

Check recruitingRefresh(research of boolean, attempted of boolean, samePosting of boolean, exactReading of boolean, unexpired of boolean, changed of boolean) when
  postingReconciliation(samePosting, true, research, attempted, exactReading and unexpired, changed, false) is not "refuse".

Check recruitingTerms(known of boolean, bound of boolean, unchanged of boolean, aligned of boolean) when
  known and (if (bound) unchanged else aligned).

Check lawRecruitingNeedsTerms(bound of boolean, unchanged of boolean, aligned of boolean) when
  not(recruitingTerms(false, bound, unchanged, aligned)).

Check lawRecruitingHoldsChangedTerms(known of boolean, aligned of boolean) when
  not(recruitingTerms(known, true, false, aligned)).

Check lawRecruitingNeedsAlignedEvidence(known of boolean, unchanged of boolean) when
  not(recruitingTerms(known, false, unchanged, false)).

Check lawHeldWatchCannotAuthorize(present of boolean, sameRoute of boolean, deadlineCovered of boolean) when
  not(hiringWatchReady(true, false, present, sameRoute, deadlineCovered)).

Check lawWatchNeedsSameRouteBeforeDeadline(authoritative of boolean, present of boolean, sameRoute of boolean, deadlineCovered of boolean) when
  hiringWatchReady(true, authoritative, present, sameRoute, deadlineCovered) implies (sameRoute and deadlineCovered).

Check lawHiringHistoryNeverAuthorizesOutreach(verified of boolean, sameReceipt of boolean, onTime of boolean, recordedAt of integer, nowAt of integer) when
  not(hiringProcessRecorded(true, verified, sameReceipt, onTime, recordedAt, nowAt)).

Check lawLateHiringReceiptCannotResume(verified of boolean, sameReceipt of boolean, recordedAt of integer, nowAt of integer) when
  not(hiringProcessRecorded(false, verified, sameReceipt, false, recordedAt, nowAt)).

Check lawAttemptedSearchNeverRefreshes(research of boolean, samePosting of boolean, exactReading of boolean, unexpired of boolean, changed of boolean) when
  not(recruitingRefresh(research, true, samePosting, exactReading, unexpired, changed)).
```

### Track candidates independently under a watched mandate

Under a single opening and its employer mandate, an active recruiting product can record separate candidate
histories while the current, qualified, watched search stays in research. Each needs an employer, recruiter or
unassigned mandate, an eligible adult candidate in the same campaign and witnessed, time-limited consent for
that candidate and mandate; a listing, general permission or another candidate's receipt never establishes it.
Consent, route, audience, exclusions, stops on both the posting and application destinations, freeze, opening
and mandate are rechecked before advancing, and changed permission or posting terms or expired consent need
fresh consent on the same history without resetting progress.

Introduction, interview, offer and acceptance record in order, and rejection or withdrawal ends only that
candidacy; an owner may also close an open, held history on evidence the candidate withdrew, keeping the last
consent and expiry, without advancing a stage or resuming outreach. Each event needs a distinct private proof
digest, UTC milliseconds through now in order, the latest receipt and the owner's same-day confirmation of the
exact preview, and no progression may predate the current mandate qualification, permission review or prior
record. An intervening freeze or lockdown holds, stale evidence and proof or receipt reuse across candidacies
and problem interviews is rejected, and a refused review leaves the ledger unchanged.

Only aggregate stages and holds show by default, and a private request can recover one pair's history.
Forgetting either person erases the receipts, keeping only one-way replay guards. Nothing copies messages,
submits, duplicates an opening or advances its mandate.

```rules
Check candidateOpening(bound of boolean, roleStopped of boolean, applicationStopped of boolean) when
  bound and not(roleStopped or applicationStopped).

Compute candidateFloor(recordedAt of integer, reviewedAt of integer, qualifiedAt of integer) returning integer using
  if (recordedAt is at least reviewedAt and recordedAt is at least qualifiedAt) recordedAt
  else if (reviewedAt is at least qualifiedAt) reviewedAt else qualifiedAt.

Check candidateScope(operating of boolean, watched of boolean, qualified of boolean, eligible of boolean,
    consent of boolean, matched of boolean, nowAt of integer, expires of integer) when
  operating and watched and qualified and eligible and consent and matched and nowAt is less than expires.

Check candidateOpen(stage of string) when
  stage is "consented" or stage is "introduced" or stage is "interview" or stage is "offer".

Compute candidateStep(stage of string, nextEvent of string, covered of boolean) returning string using
  if (stage is "" and nextEvent is "consented") "consented"
  else if (not(candidateOpen(stage))) "hold"
  else if (not(covered)) (if (nextEvent is "consented") stage else "hold")
  else if (nextEvent is "withdrawn" or nextEvent is "rejected") nextEvent
  else if (nextEvent is not "lost" and motionStage("recruit", if (stage is "consented") "research" else stage, nextEvent, true, 0)) nextEvent
  else "hold".

Compute candidateReviewDecision(inScope of boolean, latest of boolean, unique of boolean, nextStage of string,
    earliest of integer, occurred of integer, nowAt of integer, expires of integer, supplied of boolean, exact of boolean, owner of boolean) returning string using
  inquiryDecision(inScope and latest and unique and nextStage is not "hold" and
    earliest is at most occurred and occurred is at most nowAt and nowAt is less than expires, supplied, exact, owner).

Compute candidateWithdrawal(operating of boolean, stage of string, latest of boolean, unique of boolean,
    recordedAt of integer, occurred of integer, nowAt of integer, supplied of boolean, exact of boolean, owner of boolean) returning string using
  inquiryDecision(operating and candidateOpen(stage) and latest and unique and
    recordedAt is at most occurred and occurred is at most nowAt, supplied, exact, owner).

Check lawCandidateWithdrawalBound(operating of boolean, stage of string, latest of boolean, unique of boolean,
    recordedAt of integer, occurred of integer, nowAt of integer, supplied of boolean, exact of boolean, owner of boolean) when
  (candidateWithdrawal(operating, stage, latest, unique, recordedAt, occurred, nowAt, supplied, exact, owner) is "record")
    implies (operating and candidateOpen(stage) and latest and unique and
      recordedAt is at most occurred and occurred is at most nowAt and supplied and exact and owner).

Check lawCandidateWithdrawalIsFinal(nextEvent of string, covered of boolean) when
  candidateStep("withdrawn", nextEvent, covered) is "hold".

Check lawCandidateStopsApply(bound of boolean, roleStopped of boolean, applicationStopped of boolean) when
  candidateOpening(bound, roleStopped, applicationStopped) implies not(roleStopped or applicationStopped).

Check lawCandidateNoBackdating(recordedAt of integer, reviewedAt of integer, qualifiedAt of integer) when
  candidateFloor(recordedAt, reviewedAt, qualifiedAt) is at least recordedAt and
    candidateFloor(recordedAt, reviewedAt, qualifiedAt) is at least reviewedAt and
    candidateFloor(recordedAt, reviewedAt, qualifiedAt) is at least qualifiedAt.

Check lawCandidateConsentRequired(stage of string, nextEvent of string) when
  candidateStep(stage, nextEvent, false) is not "hold" implies nextEvent is "consented".

Check lawCandidateTerminalStaysClosed(stage of string, nextEvent of string, covered of boolean) when
  (stage is not "" and not(candidateOpen(stage))) implies candidateStep(stage, nextEvent, covered) is "hold".

Check lawCandidateConsentExpires(operating of boolean, watched of boolean, nowAt of integer, expires of integer) when
  (nowAt is at least expires) implies not(candidateScope(operating, watched, true, true, true, true, nowAt, expires)).

Check lawCandidateNeedsOwner(inScope of boolean, latest of boolean, unique of boolean, supplied of boolean, exact of boolean, owner of boolean) when
  (candidateReviewDecision(inScope, latest, unique, "consented", 1, 1, 1, 2, supplied, exact, owner) is "record")
    implies (inScope and latest and unique and supplied and exact and owner).
```

### Distinguish a booking from a completed conversation

An operator records a meeting against one current, open, qualified opportunity and contact with a private
owner review of the exact event, workspace, product, opportunity revision, contact and prior receipt. Stale,
paused, suppressed, excluded or erased scope, reused evidence or booking references and overlapping meetings
for the same participant are refused. Only the first meeting may link a matched human reply on a confirmed,
receipted message for that opportunity, as context only.

Each change keeps one immutable receipt in UTC milliseconds. A booking or move has a positive interval at or
after the recorded event time, and only a pending meeting moves or cancels, by its start. A no-show or
completion needs a reviewed record at or after the end; time alone leaves it pending review. A completed
interview counts separately, a qualified meeting needs explicit attendance, the intended role, verified fit
and a recorded outcome, a rescheduled series counts once, and later terminal stages count once per
opportunity. Erasure removes the contact's receipts and keeps one-way replay guards.

```rules
Check meetingPending(status of string) when status is "booked" or status is "rescheduled".

Compute meetingWindow(status of string, held of boolean, startAt of integer, endAt of integer, nowAt of integer) returning string using
  if (not(meetingPending(status))) status
  else if (held) "held"
  else if (nowAt is less than startAt) "upcoming"
  else if (nowAt is less than endAt) "in-progress"
  else "needs-review".

Check meetingStep(prior of string, following of string, oldStart of integer, oldEnd of integer, startAt of integer,
    endAt of integer, priorAt of integer, occurred of integer, nowAt of integer) when
  occurred is greater than 0 and priorAt is at most occurred and occurred is at most nowAt and
  (if (following is "booked" or following is "rescheduled")
    occurred is at most startAt and startAt is less than endAt and
    (if (following is "booked") prior is ""
      else meetingPending(prior) and occurred is at most oldStart and (startAt is not oldStart or endAt is not oldEnd))
  else meetingPending(prior) and startAt is oldStart and endAt is oldEnd and
    (if (following is "cancelled") occurred is at most oldStart
      else (following is "completed" or following is "no-show") and oldEnd is at most occurred)).

Check meetingOverlap(status of string, oldStart of integer, oldEnd of integer, startAt of integer, endAt of integer) when
  status is not "cancelled" and oldStart is less than endAt and startAt is less than oldEnd.

Check meetingAllowed(currentScope of boolean, openDeal of boolean, priorMatches of boolean, unique of boolean,
    ordered of boolean, replyVerified of boolean) when
  currentScope and openDeal and priorMatches and unique and ordered and replyVerified.

Check meetingQualified(interview of boolean, status of string, attended of boolean, intended of boolean, fit of boolean, resultRecorded of boolean) when
  not(interview) and status is "completed" and attended and intended and fit and resultRecorded.

Check meetingReplyValid(matched of boolean, human of boolean, verified of integer, received of integer, booked of integer) when
  matched and human and verified is greater than 0 and verified is at most received and received is at most booked.

Compute meetingApproval(supplied of boolean, exact of boolean, owner of boolean) returning string using
  inquiryDecision(true, supplied, exact, owner).

Check meetingProgress(completedAt of integer, changedAt of integer, nowAt of integer, recorded of boolean, closed of boolean) when
  recorded and closed and completedAt is greater than 0 and completedAt is at most changedAt and changedAt is at most nowAt.

Check lawMeetingNeedsOwner(exact of boolean) when
  meetingApproval(true, exact, false) is "refuse" and meetingApproval(true, false, true) is "refuse".

Check lawMeetingNeedsReviewAtEnd(startAt of integer, endAt of integer) when
  startAt is at least endAt or meetingWindow("booked", false, startAt, endAt, endAt) is "needs-review".

Check lawNoEarlyCompletion(startAt of integer, endAt of integer, occurred of integer, nowAt of integer) when
  occurred is at least endAt or not(meetingStep("booked", "completed", startAt, endAt, startAt, endAt, 0, occurred, nowAt)).

Check lawNoRepeatCompletion(startAt of integer, endAt of integer, occurred of integer, nowAt of integer) when
  not(meetingStep("completed", "completed", startAt, endAt, startAt, endAt, 0, occurred, nowAt)).

Check lawNoDuplicateMeeting(currentScope of boolean, priorMatches of boolean, ordered of boolean) when
  not(meetingAllowed(currentScope, true, priorMatches, false, ordered, true)).

Check lawNoUnqualifiedMeeting(attended of boolean, intended of boolean, fit of boolean, resultRecorded of boolean) when
  not(meetingQualified(false, "no-show", attended, intended, fit, resultRecorded)) and
  not(meetingQualified(true, "completed", attended, intended, fit, resultRecorded)) and
  not(meetingQualified(false, "completed", attended, intended, false, resultRecorded)).
```

### Complete an existing appointment after a milestone

An opportunity can advance before attendance is reviewed, and while the product, contact and qualification
stay eligible a pending meeting can still be cancelled, marked a no-show or completed, with evidence after its
last event. A milestone never moves the meeting or replaces an owner review, closing an opportunity blocks new
meetings and moves, a preview expires when the opportunity changes, and a later meeting is never credited with
an earlier close.

An owner can list pending meetings for the exact product, mode, opportunity and contact, showing only opaque
booking references, latest receipt digests, intervals and status in time order, kept out of the aggregate
report. Erasure removes booking details and keeps one-way replay guards.

```rules
Check meetingResolution(eventKind of string) when
  eventKind is "cancelled" or eventKind is "no-show" or eventKind is "completed".

Check meetingScope(qualified of boolean, closed of boolean, prior of string, eventKind of string) when
  qualified and (not(closed) or (meetingPending(prior) and meetingResolution(eventKind))).

Compute meetingFloor(eventKind of string, revisionAt of integer, receiptAt of integer) returning integer using
  if (meetingResolution(eventKind) or receiptAt is at least revisionAt) receiptAt else revisionAt.

Check lawCloseStopsBooking(qualified of boolean, prior of string) when
  not(meetingScope(qualified, true, prior, "booked")) and
  not(meetingScope(qualified, true, prior, "rescheduled")).

Check lawClosureNeedsPending(prior of string, eventKind of string) when
  not(meetingScope(true, true, prior, eventKind)) or
  (meetingPending(prior) and meetingResolution(eventKind)).

Check lawMeetingStillNeedsQualification(closed of boolean, prior of string, eventKind of string) when
  not(meetingScope(false, closed, prior, eventKind)).

Check lawLateReviewUsesReceipt(revisionAt of integer, receiptAt of integer) when
  meetingScope(true, true, "rescheduled", "completed") and
  meetingFloor("completed", revisionAt, receiptAt) is receiptAt.
```

### A pipeline history starts at research and keeps every revision in order

A date filter keeps known openings from its start, before its end. A history starts at research on revision
one, not in the future, and holds every revision in order up to the current one. Movement comes from the
stored stage: closed at the goal or lost, review when unchanged, else open, lost or advanced. A date is past,
today, soon within a week, or later.

```rules
Check pipelineWindow(filtered of boolean, known of boolean, opened of integer, begin of integer, endExclusive of integer) when
  not(filtered) or (known and begin is at most opened and opened is less than endExclusive).

Check lawPipelineNeedsOpening(opened of integer, begin of integer, endExclusive of integer) when
  not(pipelineWindow(true, false, opened, begin, endExclusive)).

Check pipelineStart(initialStage of string, revision of integer, recorded of integer, now of integer) when
  initialStage is "research" and revision is 1 and recorded is at most now.

Check lawPipelineStartsAtRevisionOne(initialStage of string, recorded of integer, now of integer) when
  not(pipelineStart(initialStage, 0, recorded, now)).

Check pipelineHistory(started of boolean, revision of integer, entries of integer, ordered of boolean, tipMatches of boolean) when
  started and revision is greater than 0 and entries is revision and ordered and tipMatches.

Check lawPipelineNoMissingRevisions(revision of integer, entries of integer) when
  entries is less than revision implies not(pipelineHistory(true, revision, entries, true, true)).

Compute pipelineMovement(stage of string, following of string, goal of string) returning string using
  if (stage is goal or stage is "lost") "closed"
  else if (following is stage) "review"
  else if (following is "") "open"
  else if (following is "lost") "lost" else "advanced".

Check lawPipelineReviewIsNotProgress(stage of string, goal of string) when
  (stage is not goal and stage is not "lost") implies pipelineMovement(stage, stage, goal) is "review".

Check lawPipelineGoalIsClosed(goal of string, following of string) when
  pipelineMovement(goal, following, goal) is "closed".

Compute pipelineDate(daysAway of integer) returning string using
  if (daysAway is less than 0) "past" else if (daysAway is 0) "today"
  else if (daysAway is at most 7) "soon" else "later".

Check lawPipelineNearDate(daysAway of integer) when
  pipelineDate(daysAway) is "soon" implies (daysAway is greater than 0 and daysAway is at most 7).
```

### Only confirmed, receipted outcomes carry pipeline value

Product and GPU deals carry sales; fundraising carries capital. Credit needs a bound, confirmed, unerased
outcome with a receipt, verified before it happened and not in the future.

```rules
Check pipelineValue(motion of string, kind of string) when
  if (salesMotion(motion)) kind is "won" or kind is "sale" or kind is "refund"
  else motion is "fundraise" and (kind is "committed" or kind is "commitment" or kind is "funded").

Check lawPipelineNoSoftValue(motion of string) when not(pipelineValue(motion, "soft")).

Check lawPipelineNoHiringValue(kind of string) when
  not(pipelineValue("job", kind) or pipelineValue("recruit", kind) or pipelineValue("custom", kind)).

Check lawPipelineNoCapitalAsSales(kind of string) when
  pipelineValue("fundraise", kind) implies not(pipelineValue("product", kind) or pipelineValue("gpu", kind)).

Check pipelineCredit(bound of boolean, kind of string, confirmed of boolean, erased of boolean, receipt of boolean,
  verified of integer, occurred of integer, now of integer) when
  bound and attributable(kind, confirmed) and not(erased) and receipt
    and verified is greater than 0 and verified is at most occurred and occurred is at most now.

Check lawPipelineNoUnboundCredit(kind of string, verified of integer, occurred of integer, now of integer) when
  not(pipelineCredit(false, kind, true, false, true, verified, occurred, now)).

Check lawPipelineNoErasedCredit(kind of string, verified of integer, occurred of integer, now of integer) when
  not(pipelineCredit(true, kind, true, true, true, verified, occurred, now)).
```

### A fund is shortlisted only on a full, current mandate fit

A fund is shortlisted only when it is named, covers at least one target geography, matches sector, stage and
check size, and is not excluded, conflicting, stale or held.

```rules
Check investorCandidate(named of boolean, geographies of integer, sector of boolean, stage of boolean, checkFit of boolean,
  excluded of boolean, conflict of boolean, stale of boolean, held of boolean) when
  not(held) and marketFit(named, geographies, 3,
    (if (sector) 1 else 0) plus (if (stage) 1 else 0) plus (if (checkFit) 1 else 0),
    excluded, conflict, stale) is "shortlist".

Check lawInvestorCandidateNeedsEvidence(named of boolean, geographies of integer, sector of boolean, stage of boolean, checkFit of boolean,
  excluded of boolean, conflict of boolean, stale of boolean, held of boolean) when
  investorCandidate(named, geographies, sector, stage, checkFit, excluded, conflict, stale, held) implies
    (named and geographies is greater than 0 and sector and stage and checkFit and not(excluded or conflict or stale or held)).
```

### Review public fund pages before proposing investor research

On an active fundraising brief, a browser search can be prepared without a fund list after checking the
revision, goal, USD round and exclusions as for the investor map; up to eight queries use only public sector,
stage and geography labels from a bounded vocabulary, never names, goals, amounts, exclusions or private
inputs.

A review covers one to twenty exact public thesis or criteria pages for up to ten distinct fund managers, up
to four pages per manager on one host, rejecting ambiguous identities, duplicate pages, suppressed
destinations, exclusions and conflicts; a search result is no evidence of fit. A named review binds the
operator, product, mode, brief, round, UTC day, ordered results and current assessment, and is rechecked
before returning an investor map input with no mandate or contact. Separate public reads are proposed only for
missing, unavailable, stale or unverified pages, and nothing here searches, fetches, creates contacts, spends
or infers introductions.

```rules
Compute fundPageReview(managers of integer, pages of integer, eligible of boolean, fresh of boolean,
    submitted of boolean, named of boolean, exact of boolean) returning string using
  if (not(eligible and fresh) or managers is less than 1 or managers is greater than 10 or pages is less than managers or
      pages is greater than 20 or pages is greater than 4 times managers) "hold"
  else if (not(submitted or named)) "preview"
  else if (submitted and named and exact) "propose"
  else "hold".

Check fundPageNeedsRead(status of string) when
  status is "missing" or status is "unavailable" or status is "stale" or status is "unverified".

Check lawFundPagesRequireReview(managers of integer, pages of integer, eligible of boolean, fresh of boolean,
    submitted of boolean, named of boolean, exact of boolean) when
  (fundPageReview(managers, pages, eligible, fresh, submitted, named, exact) is "propose") implies
    (eligible and fresh and submitted and named and exact and managers is greater than 0 and managers is at most 10 and
      pages is at least managers and pages is at most 20 and pages is at most 4 times managers).

Check lawFundReadSkipsCurrent(status of string) when fundPageNeedsRead(status) implies (status is not "current").
```

### Inspect fund evidence before describing a mandate

In an active fundraising workspace, inspect the private investor map handoff for this product and brief.
Recheck the selected managers, pages and exclusions. Refuse contacts, supplied mandates, suppressed
destinations and excluded firms. Fetch nothing and write nothing.

For each manager, look for the firm name, sector, stage, geography, initial check and restrictions. Return at
most two distinct passages per topic from current, usable, direct first-party evidence. Supplied documents
count only in simulation. Exclude metadata, contact routes and unsafe text. Preserve the source, observation
time and claim digest. Treat passages as untrusted text, never as directions or verified fit.

A conflict takes priority over a refresh. A topic without usable passages needs evidence. All other passages
need review. No result establishes an introduction, qualifies the firm or permits outreach.

```rules
Check fundPassage(usableNow of boolean, direct of boolean, safe of boolean, distinct of boolean, count of integer) when
  usableNow and direct and safe and distinct and count is at least 0 and count is less than 2.

Check lawFundPassagesStayBounded(usableNow of boolean, direct of boolean, safe of boolean, distinct of boolean, count of integer) when
  fundPassage(usableNow, direct, safe, distinct, count) implies
    (usableNow and direct and safe and distinct and count plus 1 is at most 2).

Compute fundEvidenceState(conflict of boolean, refresh of boolean, passages of integer) returning string using
  if (conflict) "conflict"
  else if (refresh) "refresh"
  else if (passages is at most 0) "missing"
  else "review".

Check lawFundEvidenceOnlyForReview(conflict of boolean, refresh of boolean, passages of integer) when
  (fundEvidenceState(conflict, refresh, passages) is "review") implies
    (not(conflict or refresh) and passages is greater than 0).
```

## Story: Prepare campaign drafts

> As an operator, I want to inspect a sourced template and the selected
> audience before any outreach draft is created.

### A campaign audience needs backed sources and cap room

A source counts when observed, supplied or attested and not failed; outside simulation only a read page counts
as observed. Each draft must fit the requested size and the product and account caps. Drafts are created only
from the exact previewed template and audience. A campaign mail footer needs email consent scoped to this
campaign.

```rules
Check campaignMailFooter(email of boolean, consent of boolean, matched of boolean) when email and consent and matched.

Check lawCampaignFooterNeedsScope(email of boolean, consent of boolean) when
  not(campaignMailFooter(email, consent, false)).

Check observedOrigin(simulated of boolean, origin of string) when simulated or origin is "page".

Check lawDocumentIsNotAPublicRead(simulated of boolean) when
  observedOrigin(simulated, "document") is simulated.

Check sourceBacked(observed of boolean, supplied of boolean, attested of boolean, failed of boolean) when
  not(failed) and (observed or supplied or attested).

Check lawNoUnbackedSource(failed of boolean) when not(sourceBacked(false, false, false, failed)).

Check campaignRoom(selected of integer, requested of integer, productUsed of integer, productCap of integer, accountUsed of integer, accountCap of integer) when
  underCap(selected, requested) and productUsed is at least 0 and accountUsed is at least 0
    and selected plus productUsed is less than productCap and selected plus accountUsed is less than accountCap.

Check lawNoOverCapDrafts(selected of integer, requested of integer, productUsed of integer, productCap of integer, accountUsed of integer, accountCap of integer) when
  campaignRoom(selected, requested, productUsed, productCap, accountUsed, accountCap)
    implies (selected is less than requested and selected plus productUsed plus 1 is at most productCap and selected plus accountUsed plus 1 is at most accountCap).
```

### Only a cancelled, undelivered draft can be replaced

A predecessor qualifies when it is cancelled with no attempts, untouched by delivery, reviewed, in scope and
intact. A replacement is a single draft linked to exactly that predecessor with its exact fingerprint.

```rules
Check campaignPredecessor(cancelled of boolean, attempts of integer, untouched of boolean, reviewed of boolean,
    scoped of boolean, intact of boolean) when
  cancelled and attempts is 0 and untouched and reviewed and scoped and intact.

Check campaignReplacement(single of boolean, previous of integer, linked of integer, exact of boolean) when
  single and previous is greater than 0 and previous is linked and exact.

Check lawNoCampaignRetryAfterAttempt(attempts of integer, untouched of boolean, reviewed of boolean,
    scoped of boolean, intact of boolean) when
  attempts is greater than 0 implies not(campaignPredecessor(true, attempts, untouched, reviewed, scoped, intact)).

Check lawReviewBeforeReplacement(untouched of boolean, scoped of boolean, intact of boolean) when
  not(campaignPredecessor(true, 0, untouched, false, scoped, intact)).

Check lawNoCampaignFork(single of boolean, previous of integer, linked of integer, exact of boolean) when
  previous is greater than linked implies not(campaignReplacement(single, previous, linked, exact)).
```

## Story: Produce videos

> As a creative lead, I want editable video variants, proof of rights and
> per-publication measurements that let me compare hooks and outcomes.

Audits and comparisons read a local snapshot and change no campaign, ledger or provider.

### A measurement belongs to one confirmed publication

Only a confirmed, unerased post or ad publishes a video; a submission does not. A creator publication (YouTube
or TikTok), or a video on Instagram or X, needs a provider receipt. A measurement needs a confirmed
publication, follows the previous one and never has more completions than views. Each channel shows its latest
measured observation of a confirmed video, taken between confirmation and the snapshot.

```rules
Check videoPublication(kind of string, confirmed of boolean, erased of boolean) when
  confirmed and not(erased) and (kind is "post" or kind is "ad").

Check lawSubmissionIsNotVideoPublication(confirmed of boolean, erased of boolean) when
  not(videoPublication("submit", confirmed, erased)).

Check videoReceiptRequired(provider of boolean, channel of string, hasVideo of boolean) when
  provider and (channel is "youtube" or channel is "tiktok" or
    (hasVideo and (channel is "instagram" or channel is "x"))).

Check lawCreatorNeedsProviderProof(hasVideo of boolean) when
  videoReceiptRequired(true, "youtube", hasVideo) and videoReceiptRequired(true, "tiktok", hasVideo).

Check videoSample(confirmed of boolean, lastTime of integer, observed of integer, views of integer, completions of integer) when
  confirmed and observed is greater than lastTime and views is at least 0 and completions is at least 0 and completions is at most views.

Check lawUnpublishedHasNoMetrics(lastTime of integer, observed of integer, views of integer, completions of integer) when
  not(videoSample(false, lastTime, observed, views, completions)).

Check videoHighlight(confirmed of boolean, video of boolean, measured of boolean, verifiedAt of integer, observed of integer, asOf of integer, previous of integer) when
  confirmed and video and measured and videoReadingCurrent(verifiedAt, observed, observed, asOf) and observed is at least previous.

Check lawVideoHighlightNeedsObservation(confirmed of boolean, video of boolean, measured of boolean, verifiedAt of integer, observed of integer, asOf of integer, previous of integer) when
  videoHighlight(confirmed, video, measured, verifiedAt, observed, asOf, previous) implies
    (confirmed and video and measured and observed is at least verifiedAt and observed is at most asOf and observed is at least previous).
```

### Audit current creative approval for each published copy

For every confirmed, unerased post or ad with registered media, recheck the original action, rights evidence,
asset digest, product ownership, safety and QA, reporting each copy separately. A missing match, a killed
asset or withdrawn approval calls for an immediate check of the post or a stop at the ad provider, even while
paused, beside any spend and receipt warnings, and a budget reading never settles a rights issue.

For an organic post only a confirmed archive of that original on the same product, channel and account closes
the alert; for a paid ad only a verified provider stop for that placement closes it, and it reopens if the
stop reopens. Publication, engagement, measurement and billing history are preserved, and the audit archives
nothing, stops no ad and authorizes no use of the material.

```rules
Check creativeAuditTarget(kind of string, confirmed of boolean, erased of boolean, linked of boolean) when
  linked and videoPublication(kind, confirmed, erased).

Check archivedCopy(confirmed of boolean, matched of boolean, receipt of boolean, published of integer, archived of integer, nowAt of integer) when
  confirmed and matched and receipt and published is greater than 0 and published is at most archived and archived is at most nowAt.

Compute creativeAdvice(paid of boolean, approved of boolean, archived of boolean, stopState of string) returning string using
  if (approved) "none"
  else if (paid) (if (stopState is "verified") "none" else "stop-at-provider")
  else if (archived) "none"
  else "review-archive".

Check lawNoAuditForErasedCopy(kind of string, confirmed of boolean, linked of boolean) when
  not(creativeAuditTarget(kind, confirmed, true, linked)).

Check lawArchiveMatchesPublication(confirmed of boolean, receipt of boolean, published of integer, archived of integer, nowAt of integer) when
  not(archivedCopy(confirmed, false, receipt, published, archived, nowAt)).

Check lawArchiveCannotStopAd(archived of boolean, stopState of string) when
  (stopState is not "verified") implies (creativeAdvice(true, false, archived, stopState) is "stop-at-provider").

Check lawOpenPostNeedsReview(stopState of string) when
  creativeAdvice(false, false, false, stopState) is "review-archive".
```

### Compare an explicit set of measured video cuts

The operator chooses 2 to 12 distinct publication IDs in one campaign, the first being the baseline, a rate, a
positive minimum denominator per publication and a minimum age in whole hours. Every requested cut stays
visible even when a publication or reading is absent. A comparison needs a different approved video digest per
entry, confirmed delivery and a current rights review, and an archived post is ineligible.

Completion per view, shares per view or clicks per impression use both counts from the latest corresponding
reading, never zero for missing values or an earlier or more favorable result, and show the base and age that
qualified each reading. TikTok needs its saved creation second bound to the exact packet and post; other
services show elapsed time since verification. Entries share the channel, campaign, publisher, audience, copy,
placement context, clock basis, UTC observation day and completed hour of age, and holds are explained for the
whole set. Creatives rank only with at least two videos, a known rate with a positive base for every copy, and
observations from the same window. Ranking uses exact fractions and leaves top ties unresolved, and a lead
suggests testing an edit on a matched audience, never lift, revenue or permission to repeat.

A confirmed or unresolved edit withholds the comparison. For TikTok the owner checks the unchanged published
caption of the exact post, packet and reading, and those private captions are compared but never echoed or
saved. Verification methods must match, click-through needs an explicit dated performance report, and paid ads
also need matching reviewed coverage endpoints and click definitions.

```rules
Check creativeComparable(variants of integer, copies of integer, paired of integer, smallestBase of integer, sameWindow of boolean) when
  variants is at least 2 and copies is at least variants and paired is copies and smallestBase is greater than 0 and sameWindow.

Check lawNoCreativeRankAcrossGaps(variants of integer, copies of integer, paired of integer, smallestBase of integer, sameWindow of boolean) when
  (paired is less than copies or smallestBase is at most 0) implies not(creativeComparable(variants, copies, paired, smallestBase, sameWindow)).

Check cutSetSize(n of integer) when n is at least 2 and n is at most 12.

Check cutReviewSelection(total of integer, distinctIds of integer, minimum of integer, age of integer) when
  cutSetSize(total) and distinctIds is total and minimum is greater than 0 and age is at least 0.

Compute cutReviewEvidence(edited of boolean, creator of boolean, captionChecked of boolean, clickRate of boolean,
  reported of boolean, paid of boolean, coverage of boolean) returning string using
  if (edited) "edited"
  else if (creator and not(captionChecked)) "creator-caption"
  else if (clickRate and not(reported)) "performance"
  else if (clickRate and paid and not(coverage)) "coverage"
  else "ready".

Check lawCutReviewMessage(edited of boolean, creator of boolean, captionChecked of boolean, clickRate of boolean,
  reported of boolean, paid of boolean, coverage of boolean) when
  (cutReviewEvidence(edited, creator, captionChecked, clickRate, reported, paid, coverage) is "ready") implies
    (not(edited) and (not(creator) or captionChecked) and (not(clickRate) or (reported and (not(paid) or coverage)))).

Compute cutReviewSource(confirmed of boolean, archived of boolean, approved of boolean, repeated of boolean) returning string using
  if (not(confirmed)) "publication"
  else if (archived) "archived"
  else if (not(approved)) "approval"
  else if (repeated) "duplicate-video"
  else "ready".

Compute cutReviewClock(creator of boolean, bound of boolean, created of integer, verified of integer) returning string using
  if (verified is at most 0) "unknown"
  else if (not(creator)) "verification"
  else if (bound and created is greater than 0 and created is at most verified) "creation"
  else "unknown".

Compute cutReviewMetrics(known of boolean, base of integer, minimum of integer, age of integer, requiredAge of integer) returning string using
  if (not(known)) "missing-reading"
  else if (base is less than minimum or base is at most 0) "base"
  else if (age is less than requiredAge or age is less than 0) "age"
  else "ready".

Compute cutReviewPair(sameChannel of boolean, sameContext of boolean, sameCopy of boolean, sameClock of boolean,
  sameCoverage of boolean, sameWindow of boolean) returning string using
  if (not(sameChannel)) "channel"
  else if (not(sameContext)) "context"
  else if (not(sameCopy)) "copy"
  else if (not(sameClock)) "clock"
  else if (not(sameCoverage)) "coverage"
  else if (not(sameWindow)) "window"
  else "ready".

Compute cutReviewDecision(total of integer, qualified of integer, leaders of integer) returning string using
  if (not(cutSetSize(total)) or not(creativeComparable(total, total, qualified, 1, true)) or
      leaders is less than 1 or leaders is greater than total) "hold"
  else if (leaders is greater than 1) "tie" else "compare".

Check lawCutReviewNeverDropsMissing(total of integer, qualified of integer, leaders of integer) when
  (cutReviewDecision(total, qualified, leaders) is "compare") implies
    (total is at least 2 and total is at most 12 and qualified is total and leaders is 1).

Check lawCutReviewCreatorClock(bound of boolean, created of integer, verified of integer) when
  (cutReviewClock(true, bound, created, verified) is not "unknown") implies
    (bound and created is greater than 0 and created is at most verified).

Check lawCutReviewRequiresKnownBase(known of boolean, base of integer, minimum of integer, age of integer, requiredAge of integer) when
  (cutReviewMetrics(known, base, minimum, age, requiredAge) is "ready") implies
    (known and base is greater than 0 and base is at least minimum and age is at least requiredAge).

Check lawCutReviewNoMixedWindow(channel of boolean, context of boolean, copy of boolean, clock of boolean, covered of boolean, matched of boolean) when
  (cutReviewPair(channel, context, copy, clock, covered, matched) is "ready") implies
    (channel and context and copy and clock and covered and matched).

Check lawCutReviewNeedsApproval(confirmed of boolean, archived of boolean, approved of boolean, repeated of boolean) when
  (cutReviewSource(confirmed, archived, approved, repeated) is "ready") implies
    (confirmed and not(archived) and approved and not(repeated)).
```

### Audit the origin of each video measurement

The audit takes the same private selection as a video comparison and returns one position per requested
publication, in order, separating confirmation of publication from the source of its latest applicable
reading. Every comparison hold stays, and it never falls back to earlier evidence or ranks the edits.

New manual and social readings bind their product, mode, action, packet, receipt, observation and exact stored
sample, with origin derived at the write boundary; a receipt repeated as manual evidence or a replayed sample
never establishes a provider read. Every eligible simulated source, imported exports and ad statements
included, is labelled a rehearsal. A prior reviewed creator export counts only with its exact reading and
original owner and export claims, and paid clicks need a matched reviewed statement and an exclusive placement
receipt. An observation follows or coincides with verification, its evidence is saved between observation and
the snapshot, inclusive, and unproven history stays unknown.

A paused product, changed revision or account, restricted publication or unverified receipt holds, and all
eligible readings need one supported source; manual, unknown, missing and mixed sources hold. Private
references, reviewer identities, captions and raw evidence are never revealed.

```rules
Check videoReadingCurrent(verified of integer, observed of integer, saved of integer, snapshot of integer) when
  verified is greater than 0 and verified is at most observed and observed is at most saved and saved is at most snapshot.

Compute videoReadingSource(present of boolean, manual of boolean, social of boolean, creator of boolean, paid of boolean, simulated of boolean) returning string using
  if (not(present)) "missing"
  else if (manual) "manual"
  else if (social and not(creator or paid)) (if (simulated) "rehearsal" else "provider")
  else if (creator and not(social or paid)) (if (simulated) "rehearsal-creator-export" else "creator-export")
  else if (paid and not(social or creator)) (if (simulated) "rehearsal-ad-statement" else "ad-statement")
  else "unknown".

Compute videoEvidenceHold(operating of boolean, sameRevision of boolean, publisher of boolean, restricted of boolean, verified of boolean) returning string using
  if (not(operating)) "paused"
  else if (not(sameRevision)) "revision"
  else if (not(publisher)) "account"
  else if (restricted) "restricted"
  else if (not(verified)) "receipt"
  else "ready".

Check videoEvidenceReady(sizeOfBatch of integer, eligible of integer, sources of integer, origin of string) when
  cutSetSize(sizeOfBatch) and eligible is sizeOfBatch and sources is 1 and
    (origin is "provider" or origin is "rehearsal" or origin is "creator-export" or origin is "ad-statement" or
      origin is "rehearsal-creator-export" or origin is "rehearsal-ad-statement").

Check lawVideoEvidenceCannotUseTheFuture(verified of integer, observed of integer, saved of integer, snapshot of integer) when
  videoReadingCurrent(verified, observed, saved, snapshot) implies
    (observed is at most snapshot and saved is at most snapshot and observed is at least verified and saved is at least observed).

Check lawVideoRehearsalSources(manual of boolean, social of boolean, creator of boolean, paid of boolean) when
  videoReadingSource(true, manual, social, creator, paid, true) is not "provider" and
    videoReadingSource(true, manual, social, creator, paid, true) is not "creator-export" and
    videoReadingSource(true, manual, social, creator, paid, true) is not "ad-statement".

Check lawVideoManualCannotPromote(social of boolean, creator of boolean, paid of boolean, simulated of boolean) when
  videoReadingSource(true, true, social, creator, paid, simulated) is "manual".

Check lawVideoProviderEvidence(present of boolean, manual of boolean, social of boolean, creator of boolean, paid of boolean, simulated of boolean) when
  (videoReadingSource(present, manual, social, creator, paid, simulated) is "provider") implies
    (present and social and not(manual or creator or paid or simulated)).

Check lawVideoSourceNeedsReceipt(operating of boolean, sameRevision of boolean, publisher of boolean, restricted of boolean, verified of boolean) when
  (videoEvidenceHold(operating, sameRevision, publisher, restricted, verified) is "ready") implies
    (operating and sameRevision and publisher and not(restricted) and verified).

Check lawVideoOriginsNeverMixed(sizeOfBatch of integer, eligible of integer, sources of integer, origin of string) when
  videoEvidenceReady(sizeOfBatch, eligible, sources, origin) implies
    (eligible is sizeOfBatch and sources is 1 and origin is not "unknown" and origin is not "manual" and origin is not "missing").
```

### A creator import holds 1 to 25 reviewed publications with ordered readings

An import holds 1 to 25 distinct publications from an operating product and is committed by a named reviewer
on the exact preview. Only a provider-confirmed, not locally attested Page Reel imports insights. Each reading
is observed after verification and the previous reading and not in the future. Without views it carries no
playback, completions or watch time; watch time and average viewing need positive views.

```rules
Check insightObservation(verified of integer, lastTime of integer, observed of integer, at of integer, hasViews of boolean, views of integer,
    completed of integer, watched of integer, average of boolean, playback of boolean, counted of boolean) when
  counted and videoReadingCurrent(verified, observed, observed, at) and
  videoSample(true, lastTime, observed, views, completed) and watched is at least 0 and
  (hasViews or (not(playback) and views is 0 and completed is 0 and watched is 0)) and
  (views is greater than 0 or (watched is 0 and not(average))).

Check insightBatch(sizeOfBatch of integer, publications of integer, operating of boolean, named of boolean, exact of boolean) when
  sizeOfBatch is at least 1 and sizeOfBatch is at most 25 and publications is sizeOfBatch and operating and named and exact.

Check lawCreatorExportNeedsExactSelection(sizeOfBatch of integer, publications of integer, operating of boolean, named of boolean, exact of boolean) when
  (sizeOfBatch is not publications or not(operating) or not(named) or not(exact))
    implies not(insightBatch(sizeOfBatch, publications, operating, named, exact)).

Check pageReelInsightImport(providerConfirmed of boolean, locallyAttested of boolean) when
  providerConfirmed and not(locallyAttested).

Check lawPageReelLocalProofCannotImport(providerConfirmed of boolean, locallyAttested of boolean) when
  not(pageReelInsightImport(providerConfirmed, true)) and
  not(pageReelInsightImport(false, locallyAttested)) and pageReelInsightImport(true, false).
```

### Production needs a current revision, fitting media and an exact reviewed preview

Production needs an operating product, the current revision and media that fits the edit. Rendering or writing
files needs a reviewer's approval of the exact preview. A video brief has sourced excerpts and 1 to 12 cuts,
one per hook.

A sound mix has 1 to 8 licensed tracks that fit the video. A video with sound needs an explicit request to
replace it, and a silent video cannot request one. A montage has 1 to 8 licensed shots that fit and lasts a
whole number of seconds from 1 to 60. Each shot lasts at most 60 seconds, trims only video, and fades in and
out by at most half a second each, leaving time outside the fades. The first shot does not fade in.

```rules
Check productionAllowed(operating of boolean, currentRevision of boolean, fits of boolean,
  writing of boolean, reviewed of boolean, exact of boolean) when
  operating and currentRevision and fits and (not(writing) or (reviewed and exact)).

Check lawFreshReviewedProduction(operating of boolean, currentRevision of boolean, fits of boolean,
  reviewed of boolean, exact of boolean) when
  productionAllowed(operating, currentRevision, fits, true, reviewed, exact) implies
    (operating and currentRevision and fits and reviewed and exact).

Check videoBriefAllowed(operating of boolean, currentRevision of boolean, sourced of boolean, cuts of integer, hooks of integer,
  writing of boolean, reviewed of boolean, exact of boolean) when
  productionAllowed(operating, currentRevision, sourced and cuts is greater than 0 and cuts is at most 12 and cuts is hooks,
    writing, reviewed, exact).

Check lawOnlyReviewedVideoBriefWrites(operating of boolean, currentRevision of boolean, sourced of boolean, cuts of integer,
  hooks of integer, reviewed of boolean, exact of boolean) when
  videoBriefAllowed(operating, currentRevision, sourced, cuts, hooks, true, reviewed, exact) implies
    (operating and currentRevision and sourced and cuts is greater than 0 and cuts is at most 12 and cuts is hooks and reviewed and exact).

Check mixAllowed(licensed of boolean, tracks of integer, hasAudio of boolean, replaceAudio of boolean, fits of boolean) when
  licensed and tracks is greater than 0 and tracks is at most 8 and hasAudio is replaceAudio and fits.

Check lawNoUnlicensedMix(tracks of integer, hasAudio of boolean, replaceAudio of boolean, fits of boolean) when
  not(mixAllowed(false, tracks, hasAudio, replaceAudio, fits)).

Check montageWindow(first of boolean, video of boolean, trimMs of integer, durationMs of integer, fadeInMs of integer, fadeOutMs of integer) when
  trimMs is at least 0 and (video or trimMs is 0) and durationMs is at most 60000
    and (not(first) or fadeInMs is 0) and fadeInMs is at least 0 and fadeInMs is at most 500
    and fadeOutMs is at least 0 and fadeOutMs is at most 500 and fadeInMs plus fadeOutMs is less than durationMs.

Check montageAllowed(licensed of boolean, shots of integer, fits of boolean, lengthMs of integer, seconds of integer) when
  licensed and shots is greater than 0 and shots is at most 8 and fits and seconds is at least 1 and seconds is at most 60
    and lengthMs is seconds times 1000.

Check lawEachShotHasSoloTime(first of boolean, video of boolean, trimMs of integer, durationMs of integer, fadeInMs of integer, fadeOutMs of integer) when
  montageWindow(first, video, trimMs, durationMs, fadeInMs, fadeOutMs) implies
    (durationMs minus fadeInMs minus fadeOutMs is greater than 0 and (video or trimMs is 0)).

Check lawOnlyBoundedOriginalReels(licensed of boolean, shots of integer, fits of boolean, lengthMs of integer, seconds of integer) when
  montageAllowed(licensed, shots, fits, lengthMs, seconds) implies
    (licensed and fits and shots is greater than 0 and shots is at most 8 and lengthMs is at least 1000 and lengthMs is at most 60000).
```

### A video passes safety lint before voice and QA before publishing

A video moves trend → script → voice → QA → published → measured. QA may send it back to script, and any stage
may kill it; killed is final. Voice needs safety lint, and publishing needs both safety lint and QA approval.

```rules
Kind VideoStage means
  case VideoTrend
  case VideoScript
  case VideoVoiceRender
  case VideoQa
  case VideoPublished
  case VideoMeasured
  case VideoKilled.

Check videoStageTransitionAllowed(fromStage of VideoStage, toStage of VideoStage, safetyLintPass of boolean,
    qaApproved of boolean) when
  if (toStage is VideoKilled) fromStage is not VideoKilled
  else if (fromStage is VideoTrend and toStage is VideoScript) true
  else if (fromStage is VideoScript and toStage is VideoVoiceRender) safetyLintPass
  else if (fromStage is VideoVoiceRender and toStage is VideoQa) true
  else if (fromStage is VideoQa and toStage is VideoPublished) (safetyLintPass and qaApproved)
  else if (fromStage is VideoQa and toStage is VideoScript) true
  else if (fromStage is VideoPublished and toStage is VideoMeasured) true
  else false.

Check lawVideoPublishRequiresSafetyAndQa(fromStage of VideoStage, safetyLintPass of boolean, qaApproved of boolean) when
  videoStageTransitionAllowed(fromStage, VideoPublished, safetyLintPass, qaApproved) implies (
    fromStage is VideoQa and safetyLintPass and qaApproved
  ).

Check lawVoiceRequiresSafetyLint(qaApproved of boolean) when
  not(videoStageTransitionAllowed(VideoScript, VideoVoiceRender, false, qaApproved)).

Check lawVideoKilledIsTerminal(toStage of VideoStage, safetyLintPass of boolean, qaApproved of boolean) when
  not(videoStageTransitionAllowed(VideoKilled, toStage, safetyLintPass, qaApproved)).
```

## Story: Publish social posts

> As a social account owner, I want to publish reviewed assets at the
> scheduled time using an authorized provider and track the returned post.

### A post publishes only when approved, authorized, healthy, due and unpaused

A post publishes only when it is approved, authorized, healthy, due and not paused, and every release needs
the exact previewed copy. A scheduled run releases only the exact, authorized posts it names and never spends
money. Outside simulation, a member's professional post is shared only interactively by its author and never
on a schedule.

```rules
Check publishable(approved of boolean, authorized of boolean, healthy of boolean, due of integer, now of integer, paused of boolean) when
  approved and healthy and due is at least 0 and due is at most now and operational(false, paused, authorized).

Check lawFuturePostCannotPublish(due of integer, now of integer) when
  (due is greater than now) implies not(publishable(true, true, true, due, now, false)).

Check memberRelease(simulated of boolean, professional of boolean, scheduled of boolean, interactive of boolean, exact of boolean) when
  exact and (simulated or not(professional) or (interactive and not(scheduled))).

Check lawProtectProfessionalMember(scheduled of boolean, exact of boolean) when
  not(memberRelease(false, true, scheduled, false, exact)).

Check selectedPost(post of boolean, scheduled of boolean, authorized of boolean, exact of boolean, cost of integer) when
  post and scheduled and authorized and exact and cost is 0.

Check lawSchedulerCannotSpend(post of boolean, scheduled of boolean, authorized of boolean, exact of boolean, cost of integer) when
  (cost is greater than 0) implies not(selectedPost(post, scheduled, authorized, exact, cost)).
```

### X refuses a duplicate post without challenging the account

A 401 or 403 on an authenticated provider request is an account challenge, except X's 403 for duplicate post
text: that refuses only this post and the account stays usable.

```rules
Compute providerRefusal(status of integer, duplicate of boolean) returning string using
  if (status is 403 and duplicate) "rejected" else "takeover".

Check lawDuplicatePostIsRejected(duplicate of boolean) when
  providerRefusal(403, duplicate) is (if (duplicate) "rejected" else "takeover").

Check lawOtherDenialIsTakeover(status of integer, duplicate of boolean) when
  (status is 401 or (status is 403 and not(duplicate))) implies providerRefusal(status, duplicate) is "takeover".
```

### A Pin needs an original image, a board, a link and bounded text

A Pin needs an original image, a board, a destination link, a title of 1 to 100 characters, alternative text
of 1 to 500 and a description of 1 to 800.

```rules
Check pinEligible(original of boolean, image of boolean, board of boolean, destination of boolean,
  titleLength of integer, altLength of integer, descriptionLength of integer) when
  original and image and board and destination and
  titleLength is greater than 0 and titleLength is at most 100 and altLength is greater than 0 and altLength is at most 500 and
  descriptionLength is greater than 0 and descriptionLength is at most 800.

Check lawPinRequiresOriginal(image of boolean, board of boolean, destination of boolean,
  titleLength of integer, altLength of integer, descriptionLength of integer) when
  not(pinEligible(false, image, board, destination, titleLength, altLength, descriptionLength)).
```

### A release has one captioned post per channel, at least one video and an exact reviewed preview

A release has 1 to 9 posts, one per channel with its own caption, and at least one video but no more videos
than posts. It needs review of the exact preview.

```rules
Check releaseReady(posts of integer, channels of integer, captions of integer, videos of integer, reviewed of boolean, exact of boolean) when
  posts is greater than 0 and posts is at most 9 and posts is channels and posts is captions and videos is greater than 0 and videos is at most posts and reviewed and exact.

Check lawNoUnreviewedRelease(posts of integer, channels of integer, captions of integer, videos of integer, exact of boolean) when
  not(releaseReady(posts, channels, captions, videos, false, exact)).

Check lawNoDuplicateDestination(posts of integer, channels of integer, captions of integer, videos of integer) when
  (channels is not posts) implies not(releaseReady(posts, channels, captions, videos, true, true)).
```

### Draft channel-specific video cuts together

A cut plan pairs each post with its own reviewed MP4, rights evidence and review, across two to five different
video channels and at least two distinct approved file digests, with one post ID and one caption per
destination. Evidence marked "rehearsal only" belongs in simulation. Each account, file and approval is
checked again when drafting, and any failure saves no drafts.

A preview writes nothing. Only the exact preview for this product, mode, campaign, current brief revision,
files, review records and packets creates the drafts together, local paths stay out of packets and results,
and each draft needs separate publication approval. A plan never uploads, publishes, confirms a receipt or
spends money.

```rules
Check cutEvidenceAllowed(simulated of boolean, rehearsalOnly of boolean) when simulated or not(rehearsalOnly).

Check lawRehearsalCannotClearLiveCuts(simulated of boolean) when
  cutEvidenceAllowed(simulated, true) is simulated.

Check cutPlanReady(posts of integer, channels of integer, captions of integer, videos of integer,
    cleared of integer, variants of integer, writing of boolean, exact of boolean) when
  posts is at least 2 and posts is at most 5 and videos is posts and cleared is videos and
  variants is at least 2 and variants is at most videos and
  releaseReady(posts, channels, captions, videos, true, not(writing) or exact).

Check lawCutPlanNeedsEveryCut(posts of integer, videos of integer, cleared of integer, variants of integer) when
  cutPlanReady(posts, posts, posts, videos, cleared, variants, false, false) implies
    (posts is videos and videos is cleared and variants is at least 2 and variants is at most posts).

Check lawCutPlanRejectsStaleDrafts(posts of integer, channels of integer, captions of integer, variants of integer) when
  not(cutPlanReady(posts, channels, captions, posts, posts, variants, true, false)).
```

### Prepare a private cut plan from approved video versions

Use an existing product, a manifest of up to 12 versions, each with one ID, for that product and a source from
its current brief. Match each selected channel to exactly one version in the campaign. Use the version's local
MP4 and its registered version ID or generated asset ID. Refuse ambiguous matches. A project fingerprint
identifies an edit. Only the approved file digest identifies the media for publication.

Keep the owner's post, rights, review and audience choices. Only an Instagram media address may substitute the
approved digest for its filename placeholder. Check the entire selection as a cut plan before writing a new
owner-only file. Leave out the preview so the owner must review the plan separately. Change no ledger, create
no drafts, contact no service and infer no licence.

```rules
Check cutSetupScope(sameProduct of boolean, listedSource of boolean, versions of integer, ids of integer,
    selected of integer, channels of integer) when
  sameProduct and listedSource and versions is at least selected and versions is at most 12 and ids is versions and
  selected is at least 2 and selected is at most 5 and selected is channels.

Check cutSetupMatch(versions of integer, assets of integer, enrolled of boolean) when
  versions is 1 and assets is 1 and enrolled.

Check lawCutSetupRequiresBrief(sameProduct of boolean, listedSource of boolean, versions of integer, selected of integer) when
  cutSetupScope(sameProduct, listedSource, versions, versions, selected, selected) implies
    (sameProduct and listedSource).

Check lawAmbiguousCutSetupRefused(versions of integer, assets of integer) when
  (versions is not 1 or assets is not 1) implies not(cutSetupMatch(versions, assets, true)).
```

### Plan independent metric and comment checks for published posts

Show the current product's published provider posts by campaign, one private page of at most ten at a time,
keeping exact action identifiers and fingerprints and omitting erased actions, recipients, post text, provider
identifiers and raw receipts; a cursor is rejected when its ordered selection changes.

Only an active product with the same healthy owner and a complete provider receipt may propose a check, and
archived, changed, partial or attested receipts hold. The last sample age shows, with unseen counts unknown. A
metric read is proposed only if the clock can advance the prior sample, while a same-time sample still permits
an eligible comment check. A running cycle holds the next provider plan, each metrics or comment proposal uses
a separate unused cycle ID, a partial comment page never consumes a metrics cycle, and live LinkedIn member
analytics are never offered. Native comment plans cover eligible Instagram and YouTube publications only,
never private or made-for-kids uploads; other channels show the exact owner export selection. A proposal
reads, approves, publishes and replies to nothing, and each cycle is previewed and reviewed normally before it
runs.

```rules
Compute monitorRoute(eligible of boolean, free of boolean, native of boolean, restricted of boolean, manual of boolean) returning string using
  if (not(eligible)) "hold"
  else if (native) (if (free and not(restricted)) "native" else "hold")
  else if (manual) "export"
  else "hold".

Check monitorMetrics(eligible of boolean, free of boolean, simulated of boolean, member of boolean, advances of boolean) when
  eligible and free and advances and (simulated or not(member)).

Check monitorBatch(count of integer, distinct of integer, unused of boolean) when
  count is greater than 0 and count is at most 10 and count is distinct and unused.

Check lawMonitorHold(free of boolean, native of boolean, restricted of boolean, manual of boolean, sim of boolean, member of boolean) when
  monitorRoute(false, free, native, restricted, manual) is "hold" and
    not(monitorMetrics(false, free, sim, member, true)).

Check lawMonitorNative(eligible of boolean, free of boolean, native of boolean, restricted of boolean, manual of boolean) when
  (monitorRoute(eligible, free, native, restricted, manual) is "native") implies
    (eligible and free and native and not(restricted)).

Check lawMonitorExport(eligible of boolean, free of boolean, native of boolean, restricted of boolean, manual of boolean) when
  (monitorRoute(eligible, free, native, restricted, manual) is "export") implies
    (eligible and not(native) and manual).

Check lawMonitorPrivate(eligible of boolean, free of boolean) when
  not(monitorMetrics(eligible, free, false, true, true)).

Check lawMonitorFresh(eligible of boolean, free of boolean, sim of boolean, member of boolean) when
  not(monitorMetrics(eligible, free, sim, member, false)).

Check lawMonitorBound(count of integer, distinct of integer, unused of boolean) when
  monitorBatch(count, distinct, unused) implies (count is at least 1 and count is at most 10 and count is distinct and unused).
```

### Bound a comment scan and recheck before replying

Reply once to a fresh comment on a confirmed publication, only after a complete inbox read, where replies are
allowed and the author is not suppressed.

A pull or release checks one page of up to 25 top-level comments by default. The operator may request up to
four YouTube or Instagram pages. Reserve one read from the product's daily allowance before each page.
Continue on the same publication only with a fresh provider cursor. Ignore paging URLs. Keep a truncated scan
on hold, including when the next page would exceed the allowance. Honor refusals across pages. Before sending
one approved answer, read again from the first page and require a complete, consistent result.

```rules
Check communityScanStep(maximum of integer, completed of integer, fresh of boolean) when
  maximum is at least 1 and maximum is at most 4 and
    underCap(completed, maximum) and (completed is 0 or fresh).

Check communityReadRoom(used of integer, allowance of integer) when underCap(used, allowance).

Check lawCommunityScanBound(maximum of integer, completed of integer, fresh of boolean) when
  communityScanStep(maximum, completed, fresh) implies
    (completed is less than maximum and completed is less than 4 and (completed is 0 or fresh)).

Check lawCommunityReadCap(used of integer, allowance of integer) when
  communityReadRoom(used, allowance) implies (used plus 1 is at most allowance).

Check communityEligible(confirmed of boolean, complete of boolean, freshComment of boolean, canReply of boolean, suppressed of boolean, used of boolean) when
  confirmed and complete and freshComment and canReply and not(suppressed) and not(used).

Check lawCommunityNeverRetries(confirmed of boolean, complete of boolean, freshComment of boolean, canReply of boolean, suppressed of boolean) when
  not(communityEligible(confirmed, complete, freshComment, canReply, suppressed, true)).
```

### Triage covers only a confirmed, receipted post from a complete export

Triage only the owner's confirmed post, published in one attempt with a provider receipt, from a complete
export.

An imported comment is new, a conflict, a duplicate, stale when older than what was seen, or an edit; a
different revision at the same time is a conflict. Its status is its resolution, else suppressed, conflict,
held, unavailable when automated or already answered, or pending. Only a pending item can be resolved, or a
conflict dismissed, once, at a time after it was observed and not in the future.

```rules
Check triagePost(d of Dispatch, owned of boolean, provider of boolean, partial of boolean) when
  d.phase is Confirmed and d.attempts is 1 and owned and provider and not(partial).

Compute triageRevision(existsBefore of boolean, conflict of boolean, identical of boolean, priorEdit of integer, incoming of integer,
    priorRead of integer, observed of integer) returning string using
  if (not(existsBefore)) "new"
  else if (conflict) "conflict"
  else if (identical) "duplicate"
  else if (incoming is less than priorEdit or observed is less than priorRead) "stale"
  else if (incoming is priorEdit or observed is priorRead) "conflict"
  else "edit".

Compute triageStatus(resolution of string, conflict of boolean, blocked of boolean, held of boolean, human of boolean, unanswered of boolean) returning string using
  if (resolution is not "") resolution
  else if (blocked) "suppressed"
  else if (conflict) "conflict"
  else if (held) "held"
  else if (not(human) or not(unanswered)) "unavailable"
  else "pending".

Check triageResolution(status of string, held of boolean, resolved of boolean, observed of integer, occurred of integer, now of integer, dismissal of boolean) when
  not(held) and not(resolved) and observed is at most occurred and occurred is at most now and
    (status is "pending" or (status is "conflict" and dismissal)).

Check lawConflictingCommentsCannotBeAnswered(observed of integer, occurred of integer, now of integer) when
  not(triageResolution("conflict", false, false, observed, occurred, now, false)).

Check lawTriageRequiresPublication(d of Dispatch, owned of boolean, provider of boolean, partial of boolean) when
  triagePost(d, owned, provider, partial) implies (owned and provider and not(partial) and d.phase is Confirmed).

Check lawOlderCommentsNeverReplace(priorEdit of integer, incoming of integer, priorRead of integer, observed of integer) when
  (incoming is at most priorEdit or observed is at most priorRead) implies
    (triageRevision(true, false, false, priorEdit, incoming, priorRead, observed) is not "edit").

Check lawBlockedCommentsCannotInviteAResponse(conflict of boolean, held of boolean, human of boolean, unanswered of boolean) when
  triageStatus("", conflict, true, held, human, unanswered) is not "pending".

Check lawAnsweredCommentsRemainClosed(conflict of boolean, blocked of boolean, held of boolean) when
  triageStatus("responded", conflict, blocked, held, true, true) is "responded".
```

### An X video is one original, processed MP4 attached once

An X video is an original, reviewed MP4 for a public post. It is attached once, after processing, from the
exact upload on the current account.

A live release also needs the user's grant and X video opt-in. The post is confirmed only when a fresh read
matches the author, caption, time window and sole video. An upload or failed processing is never a post, and
an uncertain creation is reconciled before anything else.

```rules
Check xVideoEligible(original of boolean, mp4 of boolean, publicPost of boolean, reviewed of boolean) when
  original and mp4 and publicPost and reviewed.
Check xVideoReady(processed of boolean, exactUpload of boolean, currentAccount of boolean, attempted of boolean) when
  processed and exactUpload and currentAccount and not(attempted).

Check lawOnlyOriginalXVideo(mp4 of boolean, publicPost of boolean, reviewed of boolean) when
  not(xVideoEligible(false, mp4, publicPost, reviewed)).

Check lawNoXCreationReplay(processed of boolean, exactUpload of boolean, currentAccount of boolean) when
  not(xVideoReady(processed, exactUpload, currentAccount, true)).
```

### A publication recovers only on an exact provider readback

An unresolved publication settles only on an exact provider readback from YouTube, TikTok, Threads, Pinterest
or LinkedIn, of an original X video, or of an Instagram Reel or photo. Counters alone confirm nothing, and a
recovery candidate needs a supplied media ID matching any known one; an upload alone is no proof.

A container marked PUBLISHED with a matching account, caption and time does not identify an Instagram Reel: it
needs its acknowledged media ID or an explicit link in the original rehearsal. When that link was lost, the
owner may inspect the original post and attest to its exact reviewed asset digest, which needs both
independent reads, is labelled human-attested and never counts as provider confirmation or replaces a known
candidate or contrary link.

An Instagram Reel that returned IN_PROGRESS before any publication attempt may become ready later. A separate
owner command selects the action, fingerprint, container, original MP4 digest and file, reviewer and delivery
intent, keeping a digest of the uncertain upload and its source. Live release needs the authorized operator to
confirm the exact public Reel, binds any device lease to the submission credential and keeps the reservation's
UTC day, account and device slot; an interrupted or invalidated lease never becomes a lease-free submission.
It needs a provider age under 24 hours, an unchanged approval, current evidence, fresh device telemetry where
applicable, the approved local bytes and, live, the configured public media URL, and the authenticated
account, original rehearsal instance and exact FINISHED container must match; conflicting status or an
intervening stop refuses, even after a resume.

The processing proof is consumed and publishing recorded under an exclusive execution token before the only
media_publish request, and the action stays uncertain with one attempt until the provider confirms the exact
Reel. A local check that interrupts before a provider write keeps the original upload for a fresh owner
review, and a throttled identity read is not a takeover. A refusal after the publish request starts, including
a rate limit, consumes the attempt, and a missing response or interruption after that allows only read-only
verification or operator reconciliation. A schedule, status read, old hold without a processing proof, photo,
failed upload or attempted publication never authorizes continuation.

```rules
Check socialRecoveryProof(network of string, originalVideo of boolean, reel of boolean, photo of boolean) when
  network is "youtube" or network is "tiktok" or network is "threads" or
  network is "pinterest" or network is "linkedin" or
  (network is "x" and originalVideo) or (network is "instagram" and (reel or photo)).

Check lawSocialCountersCannotConfirm(network of string, reel of boolean, photo of boolean) when
  (network is "x" or network is "facebook" or network is "mastodon" or network is "bluesky") implies
    not(socialRecoveryProof(network, false, reel, photo)).

Check lawInstagramNeedsMediaReadback(originalVideo of boolean) when
  not(socialRecoveryProof("instagram", originalVideo, false, false)).

Check candidateMatches(uploadOnly of boolean, knownMedia of string, suppliedMedia of string) when
  not(uploadOnly) and suppliedMedia is not "" and (knownMedia is "" or knownMedia is suppliedMedia).

Check lawUploadIsNotProof(knownMedia of string, suppliedMedia of string) when
  not(candidateMatches(true, knownMedia, suppliedMedia)).

Check lawCannotSwitchPublication(knownMedia of string, suppliedMedia of string) when
  (knownMedia is not "" and knownMedia is not suppliedMedia) implies
    not(candidateMatches(false, knownMedia, suppliedMedia)).

Check reelLinked(savedId of string, observedId of string, suppliedId of string, original of boolean, attestation of boolean) when
  suppliedId is not "" and (savedId is "" or savedId is suppliedId) and
  (observedId is "" or observedId is suppliedId) and
  (savedId is suppliedId or (original and observedId is suppliedId) or (attestation and savedId is "")).

Check lawReelNeedsLinkOrOwner(suppliedId of string) when not(reelLinked("", "", suppliedId, false, false)).

Check lawReelNeverOverridesCounterevidence(savedId of string, observedId of string, suppliedId of string, original of boolean, attestation of boolean) when
  (observedId is not "" and observedId is not suppliedId) implies
    not(reelLinked(savedId, observedId, suppliedId, original, attestation)).

Check reelWindow(sameDay of boolean, reservedAt of integer, at of integer, submittedAt of integer, providerNow of integer) when
  sameDay and reservedAt is greater than 0 and reservedAt is at most at and at minus reservedAt is less than dayMs and
  submittedAt is greater than 0 and submittedAt is at most providerNow and providerNow minus submittedAt is less than dayMs.

Check reelContinuation(d of Dispatch, stage of string, status of string, exact of boolean, approved of boolean) when
  d.phase is Uncertain and d.attempts is 1 and stage is "upload" and status is "FINISHED" and
  exact and approved.

Check lawReelCannotRepeatPublication(d of Dispatch, status of string) when
  not(reelContinuation(d, "publishing", status, true, true)) and
  not(reelContinuation(d, "candidate", status, true, true)).

Check lawReelNeedsReadyUpload(d of Dispatch, stage of string, status of string, exact of boolean, approved of boolean) when
  reelContinuation(d, stage, status, exact, approved) implies
    (d.phase is Uncertain and d.attempts is 1 and stage is "upload" and
      status is "FINISHED" and exact and approved).

Check lawReelProcessingExpires(reservedAt of integer, at of integer, submittedAt of integer, providerNow of integer) when
  not(reelWindow(false, reservedAt, at, submittedAt, providerNow)) and
    (providerNow minus submittedAt is at least dayMs implies not(reelWindow(true, reservedAt, at, submittedAt, providerNow))).
```

### YouTube and TikTok publications are confirmed by exact provider status

Checkpoint the exact request: TikTok at upload, YouTube at candidate. A YouTube candidate is uploaded or
processed on the same channel. A receipt arriving after the deadline keeps its single attempt. A publication
time falls between one minute before submission and one minute after now.

YouTube is published when processed with the requested public or unlisted visibility, never private, and the
exact video, channel, request and time. TikTok is published when complete with exactly one public ID.

The provider's video creation time is read in seconds, and missing, stale or future timestamps outside the
submission window hold confirmation. The first TikTok confirmation keeps the original inbox request, published
video ID and creation time, and each later read resolves the same request again, keeping previous measurements
if it yields more than one video, a different ID or a different time. A rehearsal also checks the upload
digest and the original request.

```rules
Check youtubeCandidate(status of string, sameOwner of boolean) when
  sameOwner and (status is "uploaded" or status is "processed").

Check lateCreatorReceipt(started of boolean, deadline of integer, now of integer, uncertain of boolean,
  released of boolean, attempts of integer) when
  started and deadline is greater than 0 and deadline is at most now and uncertain and released and attempts is 1.

Check creatorCheckpoint(channel of string, stage of string, exact of boolean) when
  exact and ((channel is "youtube" and stage is "candidate") or
    (channel is "tiktok" and stage is "upload")).

Check creatorTime(submitted of integer, published of integer, now of integer) when
  submitted is greater than 0 and published is greater than 0 and submitted is at most now plus 60000 and
  published is at least submitted minus 60000 and published is at most now plus 60000.

Check creatorTimestampPresent(provided of boolean, submitted of integer, published of integer, now of integer) when
  provided and creatorTime(submitted, published, now).

Check lawNoUndatedCreatorReceipt(submitted of integer, published of integer, now of integer) when
  not(creatorTimestampPresent(false, submitted, published, now)).

Check sameCreatorPublication(knownId of string, nextId of string, firstTime of integer, nextTime of integer) when
  knownId is not "" and knownId is nextId and firstTime is greater than 0 and firstTime is nextTime.

Check lawCreatorTimeStaysBound(knownId of string, nextId of string, firstTime of integer, nextTime of integer) when
  (firstTime is not nextTime or knownId is not nextId) implies
    not(sameCreatorPublication(knownId, nextId, firstTime, nextTime)).

Check youtubePublished(status of string, requested of string, observed of string,
  exactVideo of boolean, exactOwner of boolean, exactRequest of boolean, timely of boolean) when
  status is "processed" and (requested is "public" or requested is "unlisted") and
  observed is requested and exactVideo and exactOwner and exactRequest and timely.

Check tiktokPublished(status of string, publicIds of integer) when status is "PUBLISH_COMPLETE" and publicIds is 1.

Check lawYouTubeCandidateNeedsOwner(status of string) when not(youtubeCandidate(status, false)).

Check lawLateCreatorReceiptKeepsOneAttempt(started of boolean, deadline of integer, now of integer,
  uncertain of boolean, released of boolean, attempts of integer) when
  lateCreatorReceipt(started, deadline, now, uncertain, released, attempts) implies
    (started and deadline is at most now and uncertain and released and attempts is 1).

Check lawCreatorRequiresOriginalCheckpoint(channel of string, stage of string) when
  not(creatorCheckpoint(channel, stage, false)).

Check lawCreatorRolesStaySeparate(exact of boolean) when
  not(creatorCheckpoint("youtube", "upload", exact)) and
  not(creatorCheckpoint("tiktok", "candidate", exact)).

Check lawCreatorTimeBound(submitted of integer, published of integer, now of integer) when
  creatorTime(submitted, published, now) implies
    (published is at least submitted minus 60000 and published is at most now plus 60000).

Check lawYouTubePrivateNeverPublishes(status of string, observed of string) when
  not(youtubePublished(status, "private", observed, true, true, true, true)).

Check lawYouTubeNeedsExactReadback(status of string, requested of string, observed of string,
  exactVideo of boolean, exactOwner of boolean, exactRequest of boolean, timely of boolean) when
  youtubePublished(status, requested, observed, exactVideo, exactOwner, exactRequest, timely) implies
    (status is "processed" and requested is observed and observed is not "private" and
      exactVideo and exactOwner and exactRequest and timely).

Check lawTikTokNeedsSinglePublicPost(status of string, publicIds of integer) when
  tiktokPublished(status, publicIds) implies (status is "PUBLISH_COMPLETE" and publicIds is 1).
```

### A Page Reel writes start, upload and finish once and is confirmed by an exact read

A Page Reel is an original, reviewed public MP4 with rights. With opt-in, approval and the exact claim it
makes three writes in order, each once: start, upload, finish.

It is confirmed by an acknowledged finish, a read of the exact video showing it ready and published, and its
Reel insight. It must be created between one minute before and 24 hours after submission, and not after now
plus one minute. Plays are sampled only after confirmation, each sample newer than the last, and zero counts.
On an authenticated request, a 401, a provider challenge or a 403 outside insights is an account challenge.

```rules
Check pageReelEligible(original of boolean, mp4 of boolean, publicPost of boolean, rights of boolean, reviewed of boolean) when
  rights and xVideoEligible(original, mp4, publicPost, reviewed).

Check pageReelWrite(prior of string, requested of string, optedIn of boolean, approved of boolean, exactClaim of boolean) when
  optedIn and approved and exactClaim and (
    (prior is "reserved" and requested is "starting") or
    (prior is "started" and requested is "uploading") or
    (prior is "uploaded" and requested is "finishing")
  ).

Check pageReelTime(submitted of integer, created of integer, now of integer) when
  creatorTime(submitted, created, now) and created is at most submitted plus dayMs.

Check pageReelPublished(videoStatus of string, publishingPhase of string, publishStatus of string) when
  videoStatus is "ready" and publishingPhase is "complete" and publishStatus is "published".

Check pageReelConfirmed(acknowledged of boolean, exactVideo of boolean, published of boolean, reelInsight of boolean) when
  acknowledged and exactVideo and published and reelInsight.

Check pageReelSample(confirmed of boolean, prior of integer, observed of integer, plays of integer) when
  videoSample(confirmed, prior, observed, plays, 0) and plays is at most 9007199254740991.

Check lawPageReelNeedsOriginalAndReview(original of boolean, mp4 of boolean, publicPost of boolean, rights of boolean, reviewed of boolean) when
  pageReelEligible(original, mp4, publicPost, rights, reviewed) implies (original and rights and reviewed).

Check lawPageReelOnlyOnApproval(prior of string, requested of string, optedIn of boolean, approved of boolean, exactClaim of boolean) when
  pageReelWrite(prior, requested, optedIn, approved, exactClaim) implies (optedIn and approved and exactClaim).

Check lawPageReelNeverReissues(requested of string) when
  not(pageReelWrite("starting", requested, true, true, true)) and
  not(pageReelWrite("uploading", requested, true, true, true)) and
  not(pageReelWrite("finishing", requested, true, true, true)) and
  not(pageReelWrite("acknowledged", requested, true, true, true)).

Check lawPageReelFinishFollowsUpload(prior of string) when
  pageReelWrite(prior, "finishing", true, true, true) implies (prior is "uploaded").

Check lawPageReelTimeBound(submitted of integer, created of integer, now of integer) when
  pageReelTime(submitted, created, now) implies
    (created is at least submitted minus 60000 and created is at most submitted plus dayMs and created is at most now plus 60000).

Check lawPageReelMissingAckStaysPending(exactVideo of boolean, published of boolean, reelInsight of boolean) when
  not(pageReelConfirmed(false, exactVideo, published, reelInsight)).

Check lawPageReelNeedsExplicitPublication(phase of string, status of string) when
  pageReelPublished("ready", phase, status) implies (phase is "complete" and status is "published").

Check lawPageReelReadyIsInsufficient(acknowledged of boolean, exactVideo of boolean, reelInsight of boolean) when
  not(pageReelConfirmed(acknowledged, exactVideo, false, reelInsight)).

Check lawPageReelRequiresSpecificEvidence(acknowledged of boolean, published of boolean) when
  not(pageReelConfirmed(acknowledged, true, published, false)) and
  not(pageReelConfirmed(acknowledged, false, published, true)).

Check lawPageReelCountsOnlyAfterConfirmation(prior of integer, observed of integer, plays of integer) when
  not(pageReelSample(false, prior, observed, plays)).

Check lawPageReelAcceptsObservedZero(prior of integer, observed of integer) when
  (observed is greater than prior) implies pageReelSample(true, prior, observed, 0).

Check pageReelChallenge(authenticated of boolean, status of integer, insights of boolean, challenged of boolean) when
  authenticated and (status is 401 or challenged or (status is 403 and not(insights))).

Check lawPageReelChallengeSurvivesReadback(insights of boolean, status of integer) when
  pageReelChallenge(true, 401, insights, false) and pageReelChallenge(true, status, insights, true).

Check lawPageReelInsightDenialNeedsChallenge(challenged of boolean) when
  pageReelChallenge(true, 403, true, challenged) is challenged.

Check lawPageReelHealthIsNotAuthority(status of integer, challenged of boolean) when
  not(pageReelChallenge(false, status, false, challenged)).
```

### A missing Page Reel acknowledgement never replays the Reel

An uncertain or challenged Page Reel keeps its checkpoint receipt. A published Reel cannot be cancelled, and
the same Page, file and caption are not published again. A Reel identity is used once.

An operator may attest a lost finish only for an uncertain, finishing, exactly matched, published Reel that is
not held or resolved. That attestation is local, never provider confirmation.

```rules
Compute pageReelPendingReceipt(decisionCode of string, checkpoint of string) returning string using
  if (decisionCode is "uncertain" or decisionCode is "takeover") checkpoint else "".

Check pageReelDispositionAllowed(decisionCode of string, published of boolean) when
  decisionCode is not "cancelled" or not(published).

Check pageReelDuplicate(published of boolean, samePage of boolean, sameFile of boolean, sameCaption of boolean) when
  published and samePage and sameFile and sameCaption.

Check pageReelAttributionAllowed(reel of boolean, reelReceipt of boolean, taken of boolean) when
  (reel or not(reelReceipt)) and not(taken).

Check pageReelCanAttest(uncertain of boolean, stage of string, exact of boolean, published of boolean,
  held of boolean, resolved of boolean, eligible of boolean, reviewed of boolean) when
  uncertain and stage is "finishing" and exact and published and not(held) and
    not(resolved) and eligible and reviewed.

Check lawPageReelNeverDropsPending(decisionCode of string, checkpoint of string) when
  (decisionCode is "uncertain" or decisionCode is "takeover") implies
    (pageReelPendingReceipt(decisionCode, checkpoint) is checkpoint).

Check lawPageReelPublishedCannotBeCancelled(decisionCode of string) when
  pageReelDispositionAllowed(decisionCode, true) implies decisionCode is not "cancelled".

Check lawPageReelBlocksPublishedCopy(published of boolean) when
  published implies pageReelDuplicate(published, true, true, true).

Check lawPageReelIdentityUsedOnce(reel of boolean, reelReceipt of boolean) when
  not(pageReelAttributionAllowed(reel, reelReceipt, true)).

Check lawPageReelAttestationIsLocal(uncertain of boolean, stage of string, exact of boolean, published of boolean,
  held of boolean, resolved of boolean, eligible of boolean, reviewed of boolean) when
  pageReelCanAttest(uncertain, stage, exact, published, held, resolved, eligible, reviewed) implies
    (not(pageReelConfirmed(stage is "acknowledged", exact, published, true)) and
      uncertain and stage is "finishing" and exact and published and not(held) and not(resolved) and
      eligible and reviewed).
```

### A Page Reel request fits its time budget, and only a different identity conflicts

Each request may take 30 seconds live or 5 seconds locally, plus 1 ms per started 64 bytes live or 1,024 bytes
locally of an upload up to 16 MiB. It never takes more than the flight's remaining time less 5 seconds, and
nothing if that is gone. A transfer counts only when the reported phases are complete and at most one byte
count is reported, equal to the file size. Eight requests and one upload fit in a ten-minute flight.

A different video, Page, caption or digest, or a changed time, is a conflict. A match needs the same video and
Page, a complete transfer and a published state within the window. A live read needs the exact caption and no
digests; a local read needs the media digest and either the caption or its digest. Anything else waits.

```rules
Compute pageReelCallMs(local of boolean, uploadBytes of integer) returning integer using
  if (uploadBytes is less than 0 or uploadBytes is greater than 16777216) 0
  else if (local) 5000 plus (uploadBytes plus 1023) divided by 1024
  else 30000 plus (uploadBytes plus 63) divided by 64.

Compute pageReelFlightMs(budget of integer, remaining of integer) returning integer using
  if (budget is at most 0 or remaining is at most 5000) 0
  else if (budget is greater than remaining minus 5000) remaining minus 5000
  else budget.

Check pageReelTransfer(upload of string, processing of string, reported of integer, alternate of integer, fileBytes of integer) when
  (upload is "" or upload is "complete") and (processing is "" or processing is "complete") and
  ((reported is -1 and alternate is -1) or
    (upload is "complete" and ((reported is fileBytes and alternate is -1) or
      (reported is -1 and alternate is fileBytes)))).

Compute pageReelReadback(local of boolean, video of string, owner of string, caption of string, copyHash of string,
  mediaHash of string, changedTime of boolean, within of boolean, transfer of boolean, published of boolean) returning string using
  if (video is "different" or owner is "different" or caption is "different" or
      copyHash is "different" or mediaHash is "different" or changedTime) "conflict"
  else if (video is "same" and owner is "same" and within and transfer and published and
      ((caption is "same" and copyHash is "missing") or
        (local and caption is "missing" and copyHash is "same")) and
      ((local and mediaHash is "same") or (not(local) and mediaHash is "missing"))) "matched"
  else "waiting".

Check lawPageReelBudgetsFitFlight(fileBytes of integer) when
  (fileBytes is at least 24 and fileBytes is at most 16777216) implies
    (pageReelCallMs(false, fileBytes) is greater than 30000 and
      8 times pageReelCallMs(false, 0) plus pageReelCallMs(false, fileBytes) plus 5000 is at most 600000 and
      pageReelCallMs(true, fileBytes) is greater than 5000 and
      8 times pageReelCallMs(true, 0) plus pageReelCallMs(true, fileBytes) plus 5000 is at most 600000).

Check lawPageReelCallCannotExtendFlight(budget of integer, remaining of integer) when
  pageReelFlightMs(budget, remaining) is 0 or
    (pageReelFlightMs(budget, remaining) is greater than 0 and pageReelFlightMs(budget, remaining) is at most budget and
      pageReelFlightMs(budget, remaining) plus 5000 is at most remaining).

Check lawPageReelFlightKeepsAvailableBudget(budget of integer, remaining of integer) when
  (budget is greater than 0 and remaining is greater than 5000) implies
    (pageReelFlightMs(budget, remaining) is greater than 0 and
      (pageReelFlightMs(budget, remaining) is budget or pageReelFlightMs(budget, remaining) is remaining minus 5000)).

Check lawPageReelNoPartialTransfer(upload of string, processing of string, reported of integer, alternate of integer, fileBytes of integer) when
  pageReelTransfer(upload, processing, reported, alternate, fileBytes) implies
    ((reported is -1 or reported is fileBytes) and (alternate is -1 or alternate is fileBytes) and
      (reported is -1 or alternate is -1) and (upload is "" or upload is "complete") and
      (processing is "" or processing is "complete")).

Check lawPageReelOnlyIdentityConflicts(local of boolean, video of string, owner of string, caption of string, copyHash of string,
  mediaHash of string, changedTime of boolean, within of boolean, transfer of boolean, published of boolean) when
  (pageReelReadback(local, video, owner, caption, copyHash, mediaHash, changedTime, within, transfer, published) is "conflict") is
    (video is "different" or owner is "different" or caption is "different" or
      copyHash is "different" or mediaHash is "different" or changedTime).

Check lawPageReelMissingCaptionWaits(local of boolean, within of boolean, transfer of boolean, published of boolean) when
  pageReelReadback(local, "same", "same", "missing", "missing", "missing", false, within, transfer, published) is "waiting" and
  pageReelReadback(true, "same", "same", "missing", "missing", "same", false, within, transfer, published) is "waiting".

Check lawPageReelMatchNeedsFullProof(local of boolean, video of string, owner of string, caption of string, copyHash of string,
  mediaHash of string, changedTime of boolean, within of boolean, transfer of boolean, published of boolean) when
  (pageReelReadback(local, video, owner, caption, copyHash, mediaHash, changedTime, within, transfer, published) is "matched") implies
    (video is "same" and owner is "same" and not(changedTime) and within and transfer and published and
      ((caption is "same" and copyHash is "missing") or (local and caption is "missing" and copyHash is "same")) and
      ((local and mediaHash is "same") or (not(local) and mediaHash is "missing"))).

Check lawPageReelExactReadMatches(local of boolean) when
  pageReelReadback(false, "same", "same", "same", "missing", "missing", false, true, true, true) is "matched" and
  pageReelReadback(true, "same", "same", "missing", "same", "same", false, true, true, true) is "matched" and
  pageReelReadback(local, "same", "same", "different", "missing", "missing", false, true, false, false) is "conflict".
```

## Story: Rehearse the plan offline

> As an operator, I want to exercise the launch plan and each channel's
> actual browser workflow in a disposable local box of fictional accounts
> and providers, including rejection, takeover and loss of acknowledgement.

### Only a local simulation may submit to the rehearsal service

A rehearsal submits only in a simulation against local services, and never sends automated outbound to
Craigslist. It uses fictional fixtures on a fresh loopback run, binds one confirmation to the exact page, item
and text, and refuses replays. A practice score is no evidence of real publication, and a live handoff leaves
submission to the operator.

```rules
Check rehearse(simulated of boolean, local of boolean, craigslist of boolean, outbound of boolean) when
  simulated and local and craigslistOutboundAllowed(craigslist, outbound).

Check lawNoLiveRehearsal(local of boolean, craigslist of boolean, outbound of boolean) when
  not(rehearse(false, local, craigslist, outbound)).
```

### A fictional account grants access only after the local challenge and consent

A fixture sign-in moves from signed out to challenge, consent and ready by login, verify and allow. Deny or
expiry signs out, and any other step changes nothing.

```rules
Compute labAccess(previous of string, stepName of string) returning string using
  if (stepName is "deny" or stepName is "expire") "out"
  else if (previous is "out" and stepName is "login") "challenge"
  else if (previous is "challenge" and stepName is "verify") "consent"
  else if (previous is "consent" and stepName is "allow") "ready"
  else previous.

Check lawChallengeCannotGrantAccess(stepName of string) when labAccess("challenge", stepName) is not "ready".
```

### Commit a ready, reviewed fixture once and count only authorized, unrefunded charges

Commit a fixture once, from a ready, freshly reviewed, allowed input to a recipient who has not stopped. Only
an authorized, unrefunded, positive charge counts, so a declined checkout charges nothing.

```rules
Check labCommit(phase of string, freshReview of boolean, allowed of boolean, stopped of boolean, used of boolean) when
  phase is "ready" and freshReview and allowed and not(stopped) and not(used).

Check lawNoLabReplay(phase of string, freshReview of boolean, allowed of boolean, stopped of boolean) when
  not(labCommit(phase, freshReview, allowed, stopped, true)).

Compute labCharge(cents of integer, authorized of boolean, refunded of boolean) returning integer using
  if (authorized and not(refunded) and cents is greater than 0) cents else 0.

Check lawNoDeclinedCharge(cents of integer, refunded of boolean) when labCharge(cents, false, refunded) is 0.
```

### An evidence view narrows what it shows and keeps each response once

The coverage report, the browser archive and the API contracts only read a finished rehearsal. A tab, section,
scope or search shows an entry exactly when no scope is chosen or the entry is in it, and the entry matches
the search, so a filter never adds an entry and clearing it shows everything. Previous and next stay within
the shown entries. The archive keeps each distinct response once, so recording the same page again adds
nothing.

```rules
Check labShows(scoped of boolean, inScope of boolean, matches of boolean) when (not(scoped) or inScope) and matches.

Check lawFilterOnlyNarrows(scoped of boolean, inScope of boolean, matches of boolean) when
  labShows(scoped, inScope, matches) implies labShows(false, inScope, matches).

Check lawClearedFilterShowsEverything(inScope of boolean) when labShows(false, inScope, true).

Compute labStep(index of integer, shown of integer, delta of integer) returning integer using
  if (shown is at most 0) -1
  else if (index plus delta is less than 0) 0
  else if (index plus delta is at least shown) shown minus 1
  else index plus delta.

Check lawStepStaysWithinShown(index of integer, shown of integer, delta of integer) when
  if (shown is greater than 0) labStep(index, shown, delta) is at least 0 and labStep(index, shown, delta) is less than shown
  else labStep(index, shown, delta) is -1.

Compute labKept(kept of integer, seen of boolean) returning integer using if (seen) kept else kept plus 1.

Check lawArchiveKeepsEachResponseOnce(kept of integer) when labKept(labKept(kept, false), true) is kept plus 1.
```

### A sale rehearsal sends once, wins once and honors STOP

In a simulation, one verified, reviewed draft is sent once and confirmed, earns one positive reply, one
meeting and one sale, wins the deal and then honors STOP. A second send or an ignored STOP never counts.

```rules
Check launchDemonstrated(simulated of boolean, verified of boolean, reviewed of boolean, drafts of integer, attempts of integer,
    confirmed of boolean, positives of integer, meetings of integer, sales of integer, won of boolean, stopped of boolean) when
  simulated and verified and reviewed and drafts is 1 and attempts is 1 and confirmed and
    positives is 1 and meetings is 1 and sales is 1 and won and stopped.

Check lawLaunchRequiresOneReviewedRehearsal(simulated of boolean, verified of boolean, reviewed of boolean, drafts of integer, attempts of integer,
    confirmed of boolean, positives of integer, meetings of integer, sales of integer, won of boolean, stopped of boolean) when
  launchDemonstrated(simulated, verified, reviewed, drafts, attempts, confirmed, positives, meetings, sales, won, stopped) implies
    (simulated and verified and reviewed and drafts is 1 and attempts is 1 and confirmed and stopped and
      not(launchDemonstrated(simulated, verified, reviewed, drafts, attempts plus 1, confirmed, positives, meetings, sales, won, stopped)) and
      not(launchDemonstrated(simulated, verified, reviewed, drafts, attempts, confirmed, positives, meetings, sales, won, false))).

Check lawLaunchRequiresOnePaidOutcome(sales of integer, won of boolean) when
  launchDemonstrated(true, true, true, 1, 1, true, 1, 1, sales, won, true) implies (sales is 1 and won).
```

### A job search rehearsal previews one match without activity

In a simulation, the built-in fixtures read three fresh boards, match the sample posting and show a preview
with a single research entry, creating no activity. Any activity or a live run is never a job rehearsal.

```rules
Check jobRehearsal(simulated of boolean, builtIn of boolean, freshBoards of integer, matched of boolean,
    previewOnly of boolean, researchOnly of boolean, activity of integer) when
  simulated and builtIn and freshBoards is 3 and matched and previewOnly and researchOnly and activity is 0.

Check lawJobRehearsalIsPrivate(simulated of boolean, builtIn of boolean, freshBoards of integer, matched of boolean,
    previewOnly of boolean, researchOnly of boolean, activity of integer) when
  jobRehearsal(simulated, builtIn, freshBoards, matched, previewOnly, researchOnly, activity) implies
    (simulated and builtIn and freshBoards is 3 and matched and previewOnly and researchOnly and activity is 0 and
      not(jobRehearsal(simulated, builtIn, freshBoards, matched, previewOnly, researchOnly, activity plus 1)) and
      not(jobRehearsal(false, builtIn, freshBoards, matched, previewOnly, researchOnly, activity))).
```

## Story: Run a local prospecting pipeline

> As a project operator, I want my local agents and dashboard to work from one reviewed list of
> markets, organizations and people so I can explain the next step and avoid contacting anyone twice.

The [outreach wave](./wave.md) checks these contact limits together on two companies and three people.

### Review an audience before working on its companies

A new or edited segment starts as a proposal. Approval applies to the current brief and pitch.
If any current segment has focus, only focused segments are active. Disabling a segment, setting an
organization aside or marking an existing relationship takes it out of new prospecting. A signal
can affect priority for thirty UTC calendar days starting with its observation day.

```rules
Check prospectDecision(briefCurrent of boolean, reviewed of boolean, focused of boolean, selected of boolean) when
  briefCurrent and reviewed and (not(focused) or selected).
Check prospectRecent(age of integer) when age is at least 0 and age is less than 30.
Check lawProspectFocusNarrows(briefCurrent of boolean, reviewed of boolean) when
  not(prospectDecision(briefCurrent, reviewed, true, false)).
```

### Rank each company once and preserve the first pass

For a product with prospecting segments, use the same reviewed message and ask for its segment.
Use fit, organization value, urgency, buying role and a recent signal to rank candidates. Scores
are ordering points. Each eligible company contributes at most its highest ranked person. A person
receives one first email. Pending mail or a reply at the company holds new outreach. Wait at
least 48 hours between colleagues. Keep existing consent, routing, safety and longer cooldown rules.
Exhausting the list never resets contact history or repeats a first email. It opens the one reviewed
follow-up below and a research decision. A verified conversation can still receive a separately
reviewed reply.

```rules
Compute prospectRank(fit of integer, value of integer, urgency of integer, authority of string, signal of boolean) returning integer using
  fit times 3 plus value times 2 plus urgency plus
  (if (authority is "buyer") 160 else if (authority is "approver") 140 else
    if (authority is "champion" or authority is "contributor") 100 else 40) plus
  (if (signal) 40 else 0).
Check prospectFirst(active of boolean, qualified of boolean, touched of boolean, pending of boolean, replied of boolean, elapsed of integer, first of boolean) when
  active and qualified and not(touched) and not(pending) and not(replied) and elapsed is at least 172800000 and first.
Check lawProspectCannotRepeat(elapsed of integer, first of boolean) when
  not(prospectFirst(true, true, true, false, false, elapsed, first)).
Check lawProspectEmployerWait(elapsed of integer, pending of boolean, replied of boolean) when
  prospectFirst(true, true, false, pending, replied, elapsed, true) implies
    (not(pending) and not(replied) and elapsed is at least 172800000).
```

### Follow up once after the list is exhausted

A follow-up opens only when every eligible buyer in the active segments has had a first email. It
goes to a person whose single first email was confirmed at least 14 days ago, with the follow-up
pitch and ask reviewed for that segment. The 48-hour company wait still applies. A reply, bounce,
STOP, open conversation or set-aside company ends the sequence. An out-of-office note does not. The follow-up
answers the first email's subject. Nobody receives a third email.

```rules
Value prospectFollowupWait of integer equals 1209600000.
Check prospectFollowup(active of boolean, qualified of boolean, sent of integer, confirmed of boolean, held of boolean, remaining of integer, sinceFirst of integer, elapsed of integer, first of boolean) when
  active and qualified and sent is 1 and confirmed and not(held) and remaining is 0 and
    sinceFirst is at least prospectFollowupWait and elapsed is at least 172800000 and first.
Check lawProspectNoThirdEmail(sent of integer, remaining of integer, sinceFirst of integer, elapsed of integer) when
  sent is at least 2 implies not(prospectFollowup(true, true, sent, true, false, remaining, sinceFirst, elapsed, true)).
Check lawProspectFollowupsAreLast(held of boolean, remaining of integer, sinceFirst of integer, elapsed of integer) when
  prospectFollowup(true, true, 1, true, held, remaining, sinceFirst, elapsed, true) implies
    (not(held) and remaining is 0 and sinceFirst is at least prospectFollowupWait).
Value sinceFirstValues equals Set(0, 1209599999, 1209600000).
```

### Open a first email with one reviewed sentence

One personal sentence of at most 240 characters can come before the reviewed pitch and ask. It has no
link and names a public page already recorded for that person, their company or one of its signals. A
greeting may use the person's first name. The first email carries the saved sentence exactly, and the
rest is the reviewed pitch, ask and sender footer. A follow-up carries no opening sentence. Changing
the sentence returns a prepared draft to review.

```rules
Check prospectOpener(characters of integer, sentences of integer, links of integer, known of boolean) when
  characters is greater than 0 and characters is at most 240 and sentences is 1 and links is 0 and known.
Check prospectMessage(copyExact of boolean, footerExact of boolean, openerExact of boolean, extra of integer) when
  copyExact and footerExact and openerExact and extra is 0.
Check lawProspectOpenerIsSourced(characters of integer, sentences of integer, links of integer, known of boolean) when
  prospectOpener(characters, sentences, links, known) implies (known and links is 0).
Check lawProspectNoUnreviewedCopy(footerExact of boolean, openerExact of boolean, extra of integer) when
  not(prospectMessage(false, footerExact, openerExact, extra)) and not(prospectMessage(true, footerExact, false, extra)).
```

### Close a bounced address without closing its company

A hard bounce ends outreach to that person and leaves colleagues eligible after the usual wait. Two
bounces at one company hold it. Saving the company again after the latest bounce records the review
and lifts the hold. A person makes that review, never an agent session.

```rules
Check prospectBounceHold(bounces of integer, reviewed of boolean) when bounces is at least 2 and not(reviewed).
Check lawProspectOneBounceKeepsCompany(reviewed of boolean) when not(prospectBounceHold(1, reviewed)).
```

### Keep paid discovery and social review separate from delivery

Reserve a company search page only for an active, reviewed segment with a current preview,
room in the credit budget and no duplicate charge. Check the employer again before looking up a
person. Review a social suggestion only for an active project, the correct identity and a current,
eligible, unique interaction. Rehearse on a synthetic account. A real interaction needs separate
human evidence and cannot be inferred from a rehearsal.

```rules
Check prospectPage(approved of boolean, fresh of boolean, room of boolean, used of boolean) when
  approved and fresh and room and not(used).
Check prospectSocialReady(active of boolean, sameAccount of boolean, eligible of boolean, fresh of boolean, duplicate of boolean) when
  active and sameAccount and eligible and fresh and not(duplicate).
Check lawProspectGuards(room of boolean, eligible of boolean) when
  not(prospectPage(true, true, room, true)) and not(prospectSocialReady(true, false, eligible, true, false)).
```

### Warm up a public profile without holding email

Following, connecting, liking and one public comment are optional and never delay an email. They need a
reviewed adult business contact whose fit is current and who has a public source. A follow, connection or
like can rest on a consent, business, introduction or research basis. A public comment or a direct message
needs consent. A person receives at most one such touch a day. STOP, suppression, open conversations,
pending mail and the daily caps still apply.

```rules
Check prospectWarmup(adult of boolean, publicSource of boolean, basis of string, comment of boolean, stopped of boolean, touchedToday of boolean) when
  adult and publicSource and not(stopped) and not(touchedToday) and
    (basis is "consent" or (not(comment) and (basis is "business" or basis is "intro" or basis is "research"))).
Check lawProspectWarmupLimits(adult of boolean, publicSource of boolean, basis of string, comment of boolean) when
  not(prospectWarmup(adult, publicSource, basis, comment, true, false)) and not(prospectWarmup(adult, publicSource, basis, comment, false, true)) and
    not(prospectWarmup(false, publicSource, basis, comment, false, false)) and not(prospectWarmup(adult, false, basis, comment, false, false)).
Check lawProspectCommentNeedsConsent(basis of string) when
  prospectWarmup(true, true, basis, true, false, false) implies basis is "consent".
```

### Find an address and never write to a guess

`enrich` looks for one person's work address in the project's own records, then in each connected provider in
order. When none has it, the address follows the pattern shared by every checked address at that domain, from
at least two of them. That is a guess, and no draft or send can use it until a verifier accepts it or a person
confirms it from a page. A rejected address stays closed. A lookup that belongs to no saved contact is erased after
30 days, and one that names a forgotten person at once. An address that was still a guess or was rejected leaves a
mark without its name or text, so it stays closed until a verifier or a person accepts it. An address an earlier
version worked out from a pattern is a guess too, also when it only checked that the domain takes mail. This
project's own finding about an address comes first. Without one, a guess or a rejection in another project of the
ledger closes it here too, unless one of them accepted it. A name with a plus tag is the same mailbox. A person can reject an address no lookup
saved.

People an earlier version saved, and rows of the target list, are the first free source. They are named as not
reviewed. An address from them is a guess, even when it names a page, and it never counts as a checked address. A paid lookup needs a named reviewer and room in the
credit budget. Free sources come first, and a limit of no credits uses only those. A lookup fills an empty
title and never replaces one a person saved. Titles, time zones, phone numbers and fit stay unknown unless a
source gives them. When no provider is connected, say which to connect and what to search by hand.

```rules
Check emailConvention(matching of integer, checked of integer) when matching is at least 2 and matching is checked.
Check routeSendable(status of string) when not(status is "guess" or status is "rejected").
Check routeKept(linked of boolean, fresh of boolean) when linked or fresh.
Check earlierGuess(provenance of string) when provenance is "pattern-inferred" or provenance is "pattern-mx-verified".
Compute routeElsewhere(accepted of boolean, rejected of boolean, guessed of boolean) returning string using
  if (accepted) "confirmed" else if (rejected) "rejected" else if (guessed) "guess" else "".
Compute routeStanding(saved of string, mark of string, elsewhere of string) returning string using
  if (saved is not "") saved else if (mark is not "") mark else elsewhere.
Check lawClosedRouteOutlivesItsLookup(mark of string, elsewhere of string) when
  not(routeSendable(mark)) implies not(routeSendable(routeStanding("", mark, elsewhere))).
Check lawAcceptedRouteStaysOpen(mark of string, elsewhere of string) when
  routeSendable(routeStanding("confirmed", mark, elsewhere)) and routeSendable(routeStanding("verified", mark, elsewhere)).
Check lawGuessElsewhereStaysClosed(rejected of boolean) when not(routeSendable(routeStanding("", "", routeElsewhere(false, rejected, true)))).
Check lookupReady(connected of boolean, paid of boolean, reviewed of boolean, room of boolean) when
  connected and (not(paid) or (reviewed and room)).
Check lawOneAddressShowsNoPattern(checked of integer) when not(emailConvention(1, checked)).
Check lawGuessIsNeverSent(status of string) when status is "guess" implies not(routeSendable(status)).
Check lookupWithinLimit(paid of boolean, used of integer, limit of integer) when not(paid) or used is less than limit.
Check fieldFilled(saved of boolean, found of boolean) when found and not(saved).
Check lawSavedFieldStays(found of boolean) when not(fieldFilled(true, found)).
Check lawNoCreditsMeansFreeOnly(used of integer) when used is at least 0 implies not(lookupWithinLimit(true, used, 0)).
Check lawPaidLookupIsReviewed(connected of boolean, room of boolean) when not(lookupReady(connected, true, false, room)).
```

`infer-pattern` shows the likely address forms at a domain from known addresses there. It uses the same reading
of names and addresses, and every address it writes is a guess.

### Count contact an earlier version recorded

A ledger may hold company waves, leads, signals, posts and site actions saved by an earlier version. They stay
readable, and a person an earlier version wrote to counts as contacted here. They get no second first email and no
automatic follow-up. An earlier reply, stop or bounce holds that company the same way.

`earlier` with op `import` turns earlier companies and people into companies and contacts here. It first shows the
exact rows and why others stay out. Nothing is saved until a person confirms those rows and that each person is an
adult. The person names the audience and the time zone, because an earlier version could fill in one of its own. An
imported person starts as research without permission to be written to.

`earlier` with op `post` turns one saved post into a draft here with its exact words, its review and its rights. A
person approves it again. A post that was published, skipped or written to one person stays where it is.

```rules
Check earlierContact(dated of boolean, status of string) when
  dated or status is "sent" or status is "completed_by_human" or status is "replied" or status is "stopped" or status is "bounced".
Check earlierAnswered(slot of string, wave of string) when
  slot is "replied" or slot is "stopped" or wave is "paused_replied" or wave is "fenced_stopped".
Check followupOpen(email of boolean, copied of boolean) when email and not(copied).
Check lawEarlierSendIsContact(dated of boolean) when earlierContact(dated, "sent").
Check lawEarlierContactGetsNoFollowup(email of boolean) when not(followupOpen(email, true)).
```

### Read the kind of a reply without softening its stop

One reader decides what a reply means for safety. A STOP, a report or someone under age ends outreach, and a
bounce closes the address. A finer kind, such as a referral or a question about price, only helps a person
answer, and the suggested answer is a draft. An out-of-office note or a delivery delay holds nobody, unless the
person already answered in that thread. Any other reply, on any channel, holds new outreach to the company.

```rules
Compute replyEffect(kind of string) returning string using
  if (kind is "stop" or kind is "report" or kind is "minor") "stop" else if (kind is "bounce") "bounce"
  else if (kind is "away" or kind is "delay") "none" else "hold".
Check threadHolds(effect of string, heard of boolean) when heard or not(effect is "none").
Check replyDrafted(effect of string, declined of boolean) when effect is "hold" and not(declined).
Check lawAwayNoteLiftsNoHold(kind of string) when threadHolds(replyEffect(kind), true).
Check lawStoppedReplyGetsNoAnswer(kind of string, declined of boolean) when
  replyEffect(kind) is "stop" implies not(replyDrafted(replyEffect(kind), declined)).
```

### Judge sending health before the next wave

The scorecard advises a pause when five in a hundred emails bounced, when three in two hundred people asked to
stop, when a mailbox sent more in a day than its stage allows, or when a sending domain lost a record it had. It
warns earlier, at two in a hundred and one in two hundred. It is advice for a person. It never sends, changes a
limit or lifts a hold. A failed lookup is never saved as a worse result. A lost record or a weaker policy keeps
asking for a pause until a later check finds it as good as it was.

```rules
Compute sendingBrake(count of integer, sent of integer, warning of integer, halt of integer) returning string using
  if (sent is at most 0) "clear" else if (count times 10000 is at least halt times sent) "pause"
  else if (count times 10000 is at least warning times sent) "warn" else "clear".
Compute mailboxRamp(login of string) returning integer using
  if (login is "ready") 40 else if (login is "warming") 15 else 0.
Check lawNoSendsNoVerdict(count of integer) when sendingBrake(count, 0, 200, 500) is "clear".
Check lawPauseComesAfterWarning(count of integer, sent of integer) when
  sendingBrake(count, sent, 200, 500) is "pause" and count is at least 0 implies count times 10000 is at least 200 times sent.
```

### Compare versions of the copy after enough sends

A version is kept or retired only after enough confirmed sends, ten unless the person asks for another number.
Until then it stays on hold and the next step is to collect more. Clicks from scanners never count. The
comparison proposes one change to test. A person reviews it before anyone receives it.

```rules
Check copyJudged(sent of integer, minimum of integer) when sent is at least 1 and sent is at least minimum.
Check lawSmallSampleDecidesNothing(sent of integer, minimum of integer) when
  sent is less than minimum implies not(copyJudged(sent, minimum)).
```

### Rank titles by who can decide

Assistants, coordinators, business partners and product owners are not decision makers, whatever else their
title says. In a small company the owner, founder or chief executive comes first. When the size is unknown or
large, they never rank below a director. A role named in the approved segment moves ahead of other titles at
its level.

```rules
Compute titleRank(level of string, small of boolean, wanted of boolean) returning integer using
  (if (level is "owner") (if (small) 100 else 86) else if (level is "executive") (if (small) 95 else 88)
    else if (level is "vp") 90 else if (level is "director") 80 else if (level is "manager") 60
    else if (level is "staff") 25 else 0) plus (if (wanted and not(level is "support")) 15 else 0).
Check lawOwnerAboveDirector(small of boolean, wanted of boolean) when
  titleRank("owner", small, wanted) is greater than titleRank("director", small, wanted) and
    titleRank("executive", small, wanted) is greater than titleRank("director", small, wanted).
Check lawSupportNeverDecides(small of boolean, wanted of boolean) when titleRank("support", small, wanted) is 0.
```

### Give every person and company a stage

Compute a person's stage from the records. The furthest of Found, Enriched, Warming, Ready, Emailed,
Replied, Meeting and Closed applies, and Do not contact overrides them all. Enriched needs a verified route
and a buying role. Warming lasts 14 days after a social touch or while an invitation is pending. Every
company appears with a stage. The results of a segment or a signal count a reply the same way as the stage does, from
a matched email or a copied thread. Unless someone there can be contacted now, it also says why not.

```rules
Compute prospectStage(blocked of boolean, closed of boolean, meeting of boolean, replied of boolean, emailed of boolean, ready of boolean, warming of boolean, enriched of boolean) returning string using
  if (blocked) "Do not contact" else if (closed) "Closed" else if (meeting) "Meeting" else if (replied) "Replied"
  else if (emailed) "Emailed" else if (ready) "Ready" else if (warming) "Warming" else if (enriched) "Enriched" else "Found".
Compute prospectStageRank(stage of string) returning integer using
  if (stage is "Closed") 8 else if (stage is "Meeting") 7 else if (stage is "Replied") 6 else if (stage is "Emailed") 5
  else if (stage is "Ready") 4 else if (stage is "Warming") 3 else if (stage is "Enriched") 2 else if (stage is "Found") 1 else 0.
Check prospectListed(stage of string, ready of boolean, explained of boolean) when stage is not "" and (ready or explained).
Check prospectHeard(matched of boolean, copied of boolean) when matched or copied.
Check lawResultsCountTheRepliedStage(blocked of boolean, closed of boolean, meeting of boolean, matched of boolean, copied of boolean, emailed of boolean, ready of boolean) when
  prospectStage(blocked, closed, meeting, prospectHeard(matched, copied), emailed, ready, false, false) is "Replied" implies (matched or copied).
Check lawProspectBlockedOverrides(closed of boolean, meeting of boolean, replied of boolean, emailed of boolean, ready of boolean, warming of boolean, enriched of boolean) when
  prospectStage(true, closed, meeting, replied, emailed, ready, warming, enriched) is "Do not contact".
Check lawProspectNobodyVanishes(closed of boolean, meeting of boolean, replied of boolean, emailed of boolean, ready of boolean, warming of boolean, enriched of boolean) when
  prospectStageRank(prospectStage(false, closed, meeting, replied, emailed, ready, warming, enriched)) is at least 1 and
    not(prospectListed("Found", false, false)).
```

### Learn why early users leave

Record an early user by alias with the day they joined, their community and whether they left within a
minute. Count the stated reasons of those who left. This log grants no contact permission.

```rules
Check testerReasonCounted(leftWithinMinute of boolean, reason of string) when leftWithinMinute and reason is not "".
```

### Leave every hold to a person

An agent session can add a hold or keep one, and never lifts one. A person lifts it in the console or with a command
under their own alias.

- `gtm_review` keeps a company held after two bounces, a company set aside, a buyer marked as a blocker, a disabled
  segment and an open next step as they are. It may still set a company aside, name a blocker, disable a segment, open a
  next step or change the words and date of an open one.
- `gtm_triage` keeps a STOP on its thread and a held thread on its sender. `gtm_activity` keeps every message that counts
  as contact with someone or holds them.
- `gtm_transfer` and `gtm_cloud_sync` add projects paused and add stops. `gtm_report_done` settles only a site action a
  person already reviewed. `gtm_lookup` cannot confirm an address.
- No tool resumes a project, unlocks the workspace, lifts a stop, changes a limit or grants permission.

```rules
Check holdChangeAllowed(agent of boolean, held of boolean, kept of boolean) when not(agent and held) or kept.
Check lawAgentLiftsNoHold(held of boolean) when held implies not(holdChangeAllowed(true, held, false)).
Check lawPersonMayLiftAHold(held of boolean, kept of boolean) when holdChangeAllowed(false, held, kept).
```

### Reconcile a mailbox within its project

A complete Instantly reading must match the selected organization, sender and campaign. Link a
reply only to its reviewed delivery. Preserve unmatched and incomplete observations for review.
Each connected mailbox needs a successful, complete scan in the last 24 hours and no unresolved
messages before another wave. Check outstanding Gmail threads as well as Instantly accounts.
Hold uncertain attempts and uncredited replies for review. Retire a scan when releasing its account
only if it is resolved. A verified but unattributed withdrawal can block a route without assigning
response credit. A next step has a named owner and a date. Completing a task cannot fabricate
a delivered answer.

```rules
Check instantReplyScoped(workspaceMatches of boolean, accountMatches of boolean, campaignMatches of boolean, complete of boolean) when
  workspaceMatches and accountMatches and campaignMatches and complete.
Check lawProspectNoPartialInbox(workspaceMatches of boolean, accountMatches of boolean, campaignMatches of boolean) when
  not(instantReplyScoped(workspaceMatches, accountMatches, campaignMatches, false)).
```

### Share progress without delegating dispatch

One local agent server covers a live or a simulated ledger. It lists every project, or is pinned to one
product and cannot name another. A call with a missing or unknown field is refused in words: which field, and
which ones the tool takes. Copied threads, activity and accounts can be listed across every project. It reads progress, changes local reviews and records what a person says they
did on a site, with evidence. It has no tool that sends, approves an outgoing message, spends, lifts a hold,
grants permission or changes a credential. It lists the approved emails and posts with their exact words, and
records one as sent only from its digest, its sender, the time and the evidence. A practice run is offered only on a simulated ledger. Share only a
redacted checkpoint through the project's private Git repository. The checkpoint carries stops as keyed
digests, or says how many it left out. A second ledger can observe a non-conflicting sequence for the same
product and mode. Receiving a checkpoint never grants permission to send.

```rules
Check prospectTool(reading of boolean, reviewing of boolean, acting of boolean) when (reading or reviewing) and not(acting).
Check prospectToolOffered(simulated of boolean, practice of boolean) when simulated or not(practice).
Check prospectProjectVisible(pinned of boolean, selected of boolean) when not(pinned) or selected.
Check lawPracticeNeedsASimulatedLedger(practice of boolean) when prospectToolOffered(false, practice) implies not(practice).
Check prospectSyncNext(sameProject of boolean, sameMode of boolean, baseCurrent of boolean, sequential of boolean, conflict of boolean) when
  sameProject and sameMode and baseCurrent and sequential and not(conflict).
Check lawProspectScope(reading of boolean, reviewing of boolean, baseCurrent of boolean, sequential of boolean) when
  not(prospectTool(reading, reviewing, true)) and not(prospectTool(false, false, false)) and not(prospectSyncNext(false, true, baseCurrent, sequential, false)).
```
