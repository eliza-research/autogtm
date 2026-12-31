# Go-to-market engine

AutoGTM v2 runs one universal go-to-market pipeline backed by a thin local SQLite GTM sidecar
(`~/.autogtm/gtm.sqlite`), Homou as the canonical CRM/Inbox/Deliverability engine via
`HomouBridge`, nine orthogonal GTM tools plus unified Homou MCP/CLI tools, composable
per-project feature modules, and Cloudflare team sharing (`https://autogtm.xyz` or a custom
endpoint) that stays off until someone switches it on.

## Story: Enforce outreach safety

> As an operator, I want every outbound send to remain unarmed by default, require a fresh
> human-signed approval, obey sticky global STOP suppressions, pass Claims Truth Guard when
> enabled, respect live replies vs. out-of-office auto-replies, and hold a contact claim lease
> on synced projects so no prospect is ever emailed without consent or touched twice.

### Outreach starts unarmed and requires a fresh signed approval

Outbound dispatch defaults to `armed = false` and `autoSend = false`. A draft is eligible for
dispatch only when armed, explicitly signed by a human, unedited since approval, unexpired,
unsuppressed, clear of Claims Guard blocks when `claims` is enabled, and covered by an active
claim lease when `sync` is enabled. The signature is the yes a person gives in Homou's review
queue. AutoGTM has no approval of its own, and a sign-off an older version recorded never counts.

```rules
Check outreachDefaultSafe(armed of boolean, autoSend of boolean) when
  not(armed) and not(autoSend).

Check approvalValid(signed of boolean, editedAfterApproval of boolean, expired of boolean) when
  signed and not(editedAfterApproval) and not(expired).

Check canDispatch(armed of boolean, autoSend of boolean, approvalOk of boolean, suppressed of boolean,
    claimsEnabled of boolean, claimsBlocked of boolean, syncEnabled of boolean, leaseOwned of boolean) when
  not(autoSend) and armed and approvalOk and not(suppressed)
    and (not(claimsEnabled) or not(claimsBlocked))
    and (not(syncEnabled) or leaseOwned).

Check lawAutoSendNeverDispatches(armed of boolean, approvalOk of boolean, suppressed of boolean,
    claimsEnabled of boolean, claimsBlocked of boolean, syncEnabled of boolean, leaseOwned of boolean) when
  not(canDispatch(armed, true, approvalOk, suppressed, claimsEnabled, claimsBlocked, syncEnabled, leaseOwned)).

Check lawUnarmedNeverDispatches(autoSend of boolean, approvalOk of boolean, suppressed of boolean,
    claimsEnabled of boolean, claimsBlocked of boolean, syncEnabled of boolean, leaseOwned of boolean) when
  not(canDispatch(false, autoSend, approvalOk, suppressed, claimsEnabled, claimsBlocked, syncEnabled, leaseOwned)).

Check lawEditedDraftCannotDispatch(signed of boolean, expired of boolean) when
  not(approvalValid(signed, true, expired)).
```

### Sticky global STOP blocks outreach forever

Any `STOP` reply, unsubscribe, hard bounce, or GDPR forget event activates a permanent global
suppression digest. Once suppressed, a recipient can never be cleared back to contactable and
can never pass dispatch. A reply that may be an opt-out blocks its sender until somebody has
read it.

```rules
Check suppressionActive(recordedStop of boolean, unsubscribed of boolean, hardBounce of boolean, gdprForget of boolean) when
  recordedStop or unsubscribed or hardBounce or gdprForget.

Check suppressionPersists(wasSuppressed of boolean, newSignal of boolean) when
  wasSuppressed or newSignal.

Check lawStopNeverClears(newSignal of boolean) when
  suppressionPersists(true, newSignal).

Check recipientBlocked(suppressed of boolean, possibleStopUnread of boolean) when
  suppressed or possibleStopUnread.

Check lawSuppressedIsBlocked(possibleStopUnread of boolean) when
  recipientBlocked(true, possibleStopUnread).

Check lawPossibleStopBlocksUntilRead(suppressed of boolean) when
  recipientBlocked(suppressed, true).

Check lawSuppressedNeverDispatches(armed of boolean, approvalOk of boolean, claimsEnabled of boolean,
    claimsBlocked of boolean, syncEnabled of boolean, leaseOwned of boolean) when
  not(canDispatch(armed, false, approvalOk, true, claimsEnabled, claimsBlocked, syncEnabled, leaseOwned)).
```

### Claims Truth Guard blocks unapproved phrases when enabled

When the `claims` module is enabled, any `dont_say` violation or unresolved `requires_review`
gate blocks outreach approval and dispatch.

```rules
Check claimsLintPassed(claimsEnabled of boolean, dontSayHits of integer, reviewPending of boolean) when
  not(claimsEnabled) or (dontSayHits is 0 and not(reviewPending)).

Check lawDontSayBlocksClaims(dontSayHits of integer, reviewPending of boolean) when
  dontSayHits is greater than 0 implies not(claimsLintPassed(true, dontSayHits, reviewPending)).

Check lawClaimsBlockStopsDispatch(armed of boolean, approvalOk of boolean, syncEnabled of boolean, leaseOwned of boolean) when
  not(canDispatch(armed, false, approvalOk, false, true, true, syncEnabled, leaseOwned)).
```

### Live replies pause waves while out-of-office replies defer

A human reply pauses the organization's active sequence immediately. An out-of-office
auto-reply defers the next touch until the parsed return date instead of pausing the wave,
and a `STOP` signal triggers permanent suppression. A deferred text that already waits for a
yes is taken back, and Homou gets the date with the text when it is staged again. A text
planned for a day after the return keeps that day.

```rules
Choice ReplyKind is one of LiveReply or OooAway or StopSignal.
Choice WaveOutcome is one of PauseWave or DeferUntilResume or SuppressForever.

Compute classifyReply(kind of ReplyKind) returning WaveOutcome using
  if (kind is LiveReply) PauseWave
  else if (kind is OooAway) DeferUntilResume
  else SuppressForever.

Check lawLiveReplyPausesWave(kind of ReplyKind) when
  kind is LiveReply implies classifyReply(kind) is PauseWave.

Check lawOooDefersWave(kind of ReplyKind) when
  kind is OooAway implies classifyReply(kind) is DeferUntilResume.

Check lawStopReplySuppresses(kind of ReplyKind) when
  kind is StopSignal implies classifyReply(kind) is SuppressForever.
```

### Contact Claim Leases prevent double-touching across teammates

On synced projects, an agent may acquire a claim lease only when no other teammate holds an
unexpired lease on that contact, and live dispatch requires holding an unexpired lease.

```rules
Check canAcquireLease(holder of string, requester of string, expired of boolean) when
  requester is not "" and (holder is "" or holder is requester or expired).

Check leaseOwnedBy(holder of string, requester of string, expired of boolean) when
  requester is not "" and holder is requester and not(expired).

Check lawActiveLeaseBlocksOtherAgent(holder of string, requester of string) when
  (holder is not "" and requester is not "" and holder is not requester)
    implies not(canAcquireLease(holder, requester, false)).

Check lawSyncedDispatchRequiresLease(armed of boolean, approvalOk of boolean, claimsEnabled of boolean, claimsBlocked of boolean) when
  not(canDispatch(armed, false, approvalOk, false, claimsEnabled, claimsBlocked, true, false)).
```

### Only active markets are eligible for outbound outreach

Target market segments follow a first-class lifecycle (`active`, `testing`, `paused`, `ignored`).
Only markets with status `active` are eligible for outbound prospecting; `ignored`, `paused`, and
`testing` markets cannot be targeted for outbound outreach drafts.

```rules
Check isMarketStatus(status of string) when
  status is "active"
    or status is "testing"
    or status is "paused"
    or status is "ignored".

Check marketEligibleForOutreach(status of string) when
  status is "active".

Check lawIgnoredMarketNeverEligible(status of string) when
  status is "ignored" implies not(marketEligibleForOutreach(status)).

Check lawActiveMarketIsEligible(status of string) when
  status is "active" implies marketEligibleForOutreach(status).
```

### Homou approval staging requires clean claims, active market, non-suppression, and lease

Before AutoGTM stages any outbound draft into Homou's human approval queue (`POST /api/ai/approvals`,
or `POST /api/social` for a card on another site), the draft must pass Claims Truth Guard (when `claims` is enabled), target an `active` market,
target a non-suppressed recipient, and hold an active Contact Claim Lease when `sync` is enabled.
That Homou must also have every recorded STOP on its never-email list first, so it can refuse on
its own what AutoGTM would refuse. A paused pipeline stages nothing and a contact on hold gets no
email, except the answer to somebody who wrote. No email goes to a guess, which every address is
that was saved without its source. An address that a person typed into Homou is no guess. A text
that waits in the queue is taken back when its market, pipeline, wording, address, age or an
open hold would no longer let it in. A card cannot be taken back; the next section says what
happens to it instead.

```rules
Check canStageToHomou(marketStatus of string, suppressed of boolean,
    claimsEnabled of boolean, claimsBlocked of boolean,
    syncEnabled of boolean, leaseOwned of boolean, stopsDelivered of boolean) when
  marketEligibleForOutreach(marketStatus)
    and not(suppressed)
    and (not(claimsEnabled) or not(claimsBlocked))
    and (not(syncEnabled) or leaseOwned)
    and stopsDelivered.

Check lawClaimsBlockStopsHomouStage(marketStatus of string, suppressed of boolean,
    syncEnabled of boolean, leaseOwned of boolean, stopsDelivered of boolean) when
  not(canStageToHomou(marketStatus, suppressed, true, true, syncEnabled, leaseOwned, stopsDelivered)).

Check lawInactiveMarketStopsHomouStage(marketStatus of string, suppressed of boolean,
    claimsEnabled of boolean, claimsBlocked of boolean,
    syncEnabled of boolean, leaseOwned of boolean, stopsDelivered of boolean) when
  not(marketEligibleForOutreach(marketStatus))
    implies not(canStageToHomou(marketStatus, suppressed, claimsEnabled, claimsBlocked, syncEnabled, leaseOwned, stopsDelivered)).

Check lawSuppressedStopsHomouStage(marketStatus of string,
    claimsEnabled of boolean, claimsBlocked of boolean,
    syncEnabled of boolean, leaseOwned of boolean, stopsDelivered of boolean) when
  not(canStageToHomou(marketStatus, true, claimsEnabled, claimsBlocked, syncEnabled, leaseOwned, stopsDelivered)).

Check lawSyncedHomouStageRequiresLease(marketStatus of string, suppressed of boolean,
    claimsEnabled of boolean, claimsBlocked of boolean, stopsDelivered of boolean) when
  not(canStageToHomou(marketStatus, suppressed, claimsEnabled, claimsBlocked, true, false, stopsDelivered)).

Check lawUndeliveredStopStopsHomouStage(marketStatus of string, suppressed of boolean,
    claimsEnabled of boolean, claimsBlocked of boolean,
    syncEnabled of boolean, leaseOwned of boolean) when
  not(canStageToHomou(marketStatus, suppressed, claimsEnabled, claimsBlocked, syncEnabled, leaseOwned, false)).
```

### Messages on other sites wait as cards that only a person sends

Homou sends nothing on LinkedIn, X, Instagram, Facebook, Threads, Bluesky, TikTok, Reddit, Telegram,
WhatsApp or Discord. A draft for one of them passes every check an email passes and then waits there
as a card, until a person copies the text, sends it on the site and says so. A hold that is only about
the email address keeps nobody from getting a card. The first message to somebody on LinkedIn asks to
connect, also after a comment, every other one is a message unless the draft says that it answers a
story or comments on a post, and a comment names the address of that post. A card is shown at once, so a draft that is
planned for later is staged on its day and no sooner. Whether it asks to connect is settled when it is
staged, not when it is written, so of two that were written together only the first one asks. The card
has the id of the draft, so a repeat, also one through `homou_call`, finds the first card and never
makes a second one while that one waits. It opens the page a person
typed into Homou for the contact, else the one saved here, else the one the draft names, and a draft
that names another page than the contact has is refused. The name somebody has on one site is not
taken for their page on another. A page or a post that a person corrected on the card stays there,
until the draft itself gets another one.

A STOP that comes from that page, or from the one a person typed on the card, stops the contact, also
after the card was sent and also when the STOP was there first. It stops nobody else: two Facebook
pages that only differ in their number are two people. An older version kept no number with such a
STOP, so that one goes on holding for every page of this kind.

What a person says about the card is what becomes of the draft. It counts once they can no longer
take it back, and until then nobody edits, holds or skips the draft. For a card that was sent, Homou
notes when that is; for one that was skipped it is about ten seconds.
"sent" never means more than that a person said so, and the draft then has the text and the page or
post that were on the card, because a person may have changed them there. AutoGTM changes the text of a card
that waits when its draft is edited, after the same checks. It never says that a card was sent,
skipped or answered, and it cannot take one back. After a hold, a
skip, a STOP or a failed check it says that the card still waits and that a person presses Skip in
Homou, and Homou itself no longer takes "I sent it" for somebody who said STOP. How many a day are
usual is up to Homou alone. A Homou that has no cards yet is too old for them, and the draft stays as
it was.

```rules
Check isCardSite(channel of string) when
  channel is "linkedin"
    or channel is "x"
    or channel is "instagram"
    or channel is "facebook"
    or channel is "threads"
    or channel is "bluesky"
    or channel is "tiktok"
    or channel is "reddit"
    or channel is "telegram"
    or channel is "whatsapp"
    or channel is "discord".

Check isMessageKind(kind of string) when
  kind is "connect" or kind is "message" or kind is "story" or kind is "comment".

Compute usualMessageKind(channel of string, firstMessage of boolean) returning string using
  if (channel is "linkedin" and firstMessage) "connect" else "message".

Check messageKindFits(channel of string, kind of string, namesPost of boolean) when
  isCardSite(channel) and isMessageKind(kind) and namesPost is (kind is "comment").

Compute draftAfterCard(answer of string, stillUndoable of boolean) returning string using
  if (stillUndoable) "staged"
  else if (answer is "sent") "sent"
  else if (answer is "skipped") "skipped"
  else if (answer is "expired") "expired"
  else "staged".

Check lawEmailAndTextAreNoCards(channel of string) when
  (channel is "email" or channel is "sms") implies not(isCardSite(channel)).

Check lawUsualKindFits(channel of string, firstMessage of boolean) when
  isCardSite(channel) implies messageKindFits(channel, usualMessageKind(channel, firstMessage), false).

Check lawOnlyAPersonsWordMeansSent(answer of string, stillUndoable of boolean) when
  draftAfterCard(answer, stillUndoable) is "sent" implies (answer is "sent" and not(stillUndoable)).
```

## Story: Configure composable project modules

> As a founder or team lead, I want one universal pipeline whose core modules stay always on
> while optional modules toggle cleanly per project, and whose team sharing stays off until I
> switch it on and then defaults to `https://autogtm.xyz` with an optional custom Cloudflare
> Worker URL override.

### Core modules stay active while optional modules toggle per project

The core modules (`markets`, `crm`, `outreach_inbox`) are always active and cannot be
disabled. Optional modules (`signals`, `content`, `claims`, `events`, `scoreboard`,
`multi_pipeline`, `sync`, `seo`) toggle per project without vertical mode forks. Unknown module
names are never active.

```rules
Check isCoreModule(name of string) when
  name is "markets" or name is "crm" or name is "outreach_inbox".

Check isOptionalModule(name of string) when
  name is "signals"
    or name is "content"
    or name is "claims"
    or name is "events"
    or name is "scoreboard"
    or name is "multi_pipeline"
    or name is "sync"
    or name is "seo".

Check isKnownModule(name of string) when
  isCoreModule(name) or isOptionalModule(name).

Check moduleActive(name of string, optedIn of boolean) when
  isCoreModule(name) or (isOptionalModule(name) and optedIn).

Check canToggleModule(name of string) when
  isOptionalModule(name).

Check lawCoreAlwaysActive(name of string, optedIn of boolean) when
  isCoreModule(name) implies moduleActive(name, optedIn).

Check lawCoreCannotBeToggled(name of string) when
  isCoreModule(name) implies not(canToggleModule(name)).

Check lawUnknownModuleNeverActive(name of string, optedIn of boolean) when
  not(isKnownModule(name)) implies not(moduleActive(name, optedIn)).
```

### Sync defaults to autogtm.xyz and allows a custom URL override

Enabling multiplayer sync uses `https://autogtm.xyz` whenever no custom endpoint is
configured, and honors any non-empty custom Worker URL override. Joining or syncing a project
requires both a non-empty `project_id` and a locally held `secret_key`.

```rules
Value defaultSyncUrl of string equals "https://autogtm.xyz".

Compute resolveSyncUrl(customUrl of string) returning string using
  if (customUrl is "") defaultSyncUrl else customUrl.

Check syncCredentialsReady(projectId of string, secretKeyPresent of boolean) when
  projectId is not "" and secretKeyPresent.

Check lawDefaultSyncUrlWhenBlank(customUrl of string) when
  customUrl is "" implies resolveSyncUrl(customUrl) is defaultSyncUrl.

Check lawCustomSyncUrlOverridesDefault(customUrl of string) when
  customUrl is not "" implies resolveSyncUrl(customUrl) is customUrl.
```

### Team sharing stays off until someone switches it on

Two people work together by signing in to one hosted Homou. AutoGTM's own team sharing, which
copies records between computers, is off in every new project and every preset. Nothing is
uploaded or fetched until someone switches the `sync` module on for that project and then
shares or joins it.

```rules
Check sharingAllowed(switchedOn of boolean, projectId of string, secretKeyPresent of boolean) when
  switchedOn and syncCredentialsReady(projectId, secretKeyPresent).

Check lawSharingIsOffUntilSwitchedOn(projectId of string, secretKeyPresent of boolean) when
  not(sharingAllowed(false, projectId, secretKeyPresent)).
```

## Story: Run free-first enrichment within budget

> As an operator, I want enrichment to exhaust zero-cost tiers before calling any paid BYOK
> API, and to require a cost preview within the project's budget cap before spending credits.
> The same holds for every other lookup that costs money, such as keyword, ranking and
> backlink data.

### Free tiers precede paid BYOK adapters within budget

Zero-cost tiers (`Cache`, `RepoCsv`, `PublicDnsMx`, `AgentResearch`) always rank ahead of
paid `ByokApi` lookups. A paid BYOK call is permitted only after free tiers are exhausted,
a cost preview has been shown, and `spentCents + estimatedCents` remains within
`budgetCapCents`. A paid lookup is one through treg, which needs no key of your own, or through
an API key you bring. AutoGTM looks nothing up itself: the agent does, and records what it found
and what it cost. Search data for the `seo` module is paid from the same budget and recorded the
same way, with no contact.

```rules
Choice EnrichTier is one of Cache or RepoCsv or PublicDnsMx or AgentResearch or ByokApi.

Check isFreeTier(tier of EnrichTier) when
  tier is not ByokApi.

Compute tierRank(tier of EnrichTier) returning integer using
  if (tier is Cache) 0
  else if (tier is RepoCsv) 1
  else if (tier is PublicDnsMx) 2
  else if (tier is AgentResearch) 3
  else 4.

Check canRunPaidEnrich(freeExhausted of boolean, previewed of boolean, estimatedCents of integer,
    spentCents of integer, budgetCapCents of integer) when
  freeExhausted
    and previewed
    and estimatedCents is at least 0
    and spentCents is at least 0
    and budgetCapCents is at least 0
    and (spentCents plus estimatedCents) is at most budgetCapCents.

Check lawFreeTiersPrecedeByok(tier of EnrichTier) when
  isFreeTier(tier) implies tierRank(tier) is less than tierRank(ByokApi).

Check lawPaidRequiresFreeExhausted(previewed of boolean, estimatedCents of integer, spentCents of integer, budgetCapCents of integer) when
  not(canRunPaidEnrich(false, previewed, estimatedCents, spentCents, budgetCapCents)).

Check lawPaidRequiresPreview(freeExhausted of boolean, estimatedCents of integer, spentCents of integer, budgetCapCents of integer) when
  not(canRunPaidEnrich(freeExhausted, false, estimatedCents, spentCents, budgetCapCents)).

Check lawPaidRespectsBudgetCap(freeExhausted of boolean, previewed of boolean, estimatedCents of integer,
    spentCents of integer, budgetCapCents of integer) when
  canRunPaidEnrich(freeExhausted, previewed, estimatedCents, spentCents, budgetCapCents)
    implies (spentCents plus estimatedCents) is at most budgetCapCents.
```

## Story: Grow organic search

> As a founder, I want to know which searches my buyers type, who ranks for them and why, and
> to put blog posts and landing pages on my website that answer them, so that people find the
> product on Google and in AI search without my writing to them, and I can see whether they do.

### Keywords are ranked by intent, volume and difficulty, and unknown numbers stay unknown

A keyword has an intent: `informational`, `commercial`, `transactional` or `navigational`. Its
score is the sum of three parts. Intent gives 40 for transactional, 30 for commercial, 20 for
informational and 10 for anything else. Monthly volume gives 0 below 10 searches, 10 from 10,
20 from 100, 30 from 1000 and 40 from 10000. Difficulty, from 0 to 100, gives 100 minus the
difficulty. A keyword whose volume or difficulty nobody looked up has no score: it is listed
after the scored ones and is never counted as 0.

```rules
Check isSearchIntent(intent of string) when
  intent is "informational"
    or intent is "commercial"
    or intent is "transactional"
    or intent is "navigational".

Compute intentPoints(intent of string) returning integer using
  if (intent is "transactional") 40
  else if (intent is "commercial") 30
  else if (intent is "informational") 20
  else 10.

Compute volumePoints(volume of integer) returning integer using
  if (volume is at least 10000) 40
  else if (volume is at least 1000) 30
  else if (volume is at least 100) 20
  else if (volume is at least 10) 10
  else 0.

Check difficultyKnown(difficulty of integer) when
  difficulty is at least 0 and difficulty is at most 100.

Compute keywordScore(intent of string, volume of integer, difficulty of integer) returning integer using
  intentPoints(intent) plus volumePoints(volume) plus (100 minus difficulty).

Check lawEasierKeywordNeverScoresLower(intent of string, volume of integer, easier of integer, harder of integer) when
  easier is at most harder
    implies keywordScore(intent, volume, easier) is at least keywordScore(intent, volume, harder).

Check lawMoreSearchesNeverScoreLower(intent of string, fewer of integer, more of integer, difficulty of integer) when
  fewer is at most more
    implies keywordScore(intent, more, difficulty) is at least keywordScore(intent, fewer, difficulty).

Check lawBuyingIntentScoresHighest(intent of string, volume of integer, difficulty of integer) when
  keywordScore("transactional", volume, difficulty) is at least keywordScore(intent, volume, difficulty).
```

### A page waits for a yes only when its claims and its search basics are in order

A page for the website is a blog post, a landing page, a comparison page or a docs page. It
is checked against the Claims Register like every other text, and against the basics a search
result needs: a title of 15 to 60 characters, a description of 50 to 160 characters, a target
keyword that the title contains, a path on the website, and at most one top heading in the
text, because the title is the first. A page with a blocked claim stays a draft. A page whose
basics are not in order can be an idea, a draft or archived, and can be recorded as published
when a person already published it, but it cannot wait for a yes or be scheduled. AutoGTM
publishes nothing and approves nothing: a person puts the page on the website and says so.

```rules
Check isPageKind(kind of string) when
  kind is "blog_post" or kind is "landing_page" or kind is "comparison" or kind is "docs".

Check isPageStatus(status of string) when
  status is "idea"
    or status is "draft"
    or status is "pending_approval"
    or status is "scheduled"
    or status is "published"
    or status is "archived".

Check titleFits(characters of integer) when
  characters is at least 15 and characters is at most 60.

Check descriptionFits(characters of integer) when
  characters is at least 50 and characters is at most 160.

Check searchBasicsInOrder(titleLength of integer, descriptionLength of integer, hasKeyword of boolean,
    keywordInTitle of boolean, hasPath of boolean, topHeadings of integer) when
  titleFits(titleLength)
    and descriptionFits(descriptionLength)
    and hasKeyword
    and keywordInTitle
    and hasPath
    and topHeadings is at most 1.

Compute pageStatusAfterSave(asked of string, claimsClean of boolean, basicsInOrder of boolean) returning string using
  if (asked is "idea" or asked is "draft" or asked is "archived") asked
  else if (not(claimsClean)) "draft"
  else if (asked is "published") "published"
  else if (basicsInOrder) asked
  else "draft".

Check lawNoPageIsApprovedHere(status of string) when
  status is "approved" implies not(isPageStatus(status)).

Check lawBlockedClaimKeepsPageADraft(basicsInOrder of boolean) when
  pageStatusAfterSave("pending_approval", false, basicsInOrder) is "draft"
    and pageStatusAfterSave("scheduled", false, basicsInOrder) is "draft"
    and pageStatusAfterSave("published", false, basicsInOrder) is "draft".

Check lawPoorBasicsNeverWaitForYes(claimsClean of boolean) when
  pageStatusAfterSave("pending_approval", claimsClean, false) is "draft"
    and pageStatusAfterSave("scheduled", claimsClean, false) is "draft".

Check lawCleanPageKeepsWhatWasAsked(asked of string) when
  isPageStatus(asked) implies pageStatusAfterSave(asked, true, true) is asked.
```

### A published page is followed until Google has it

What Google knows about a page is `unknown`, `not_indexed`, `indexed` or `excluded`. From that,
AutoGTM says the one next step. A page that is not published is published first. An indexed
page needs nothing. An excluded page is fixed, because Google chose to leave it out. Any other
page that is not in the sitemap is added to it. A page in the sitemap that nobody inspected is
inspected, and one that Google has not indexed gets a request for indexing, which a person
makes in Search Console. AutoGTM submits nothing to Google.

```rules
Check isIndexState(indexState of string) when
  indexState is "unknown" or indexState is "not_indexed" or indexState is "indexed" or indexState is "excluded".

Compute nextIndexStep(published of boolean, inSitemap of boolean, indexState of string) returning string using
  if (not(published)) "publish_first"
  else if (indexState is "indexed") "done"
  else if (indexState is "excluded") "fix_page"
  else if (not(inSitemap)) "add_to_sitemap"
  else if (indexState is "not_indexed") "request_indexing"
  else "inspect".

Check lawUnpublishedPageIsPublishedFirst(inSitemap of boolean, indexState of string) when
  nextIndexStep(false, inSitemap, indexState) is "publish_first".

Check lawIndexedPageNeedsNothing(inSitemap of boolean) when
  nextIndexStep(true, inSitemap, "indexed") is "done".

Check lawIndexingIsAskedOnlyFromTheSitemap(published of boolean, inSitemap of boolean, indexState of string) when
  nextIndexStep(published, inSitemap, indexState) is "request_indexing"
    implies (published and inSitemap and indexState is "not_indexed").
```
