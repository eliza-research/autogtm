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
can never pass dispatch. A reply that may be an opt-out, or may come from somebody under 18,
blocks its sender until somebody has read it.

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

### A cold email carries the sender's postal address and a way out

A commercial email names a postal address of its sender and says how to opt out; the law of the
United States asks for both. Once a project has its postal address saved, a cold email is drafted
and staged only when its text has that address and a line that says how to opt out, and one that
already waits is taken back like any other text that no longer passes. An answer to somebody who
wrote needs neither. Until the address is saved, AutoGTM cannot check it and says so with the
draft. It adds nothing to a text itself: a person reads the email exactly as it was saved.

```rules
Check footerComplete(coldEmail of boolean, addressSaved of boolean, namesAddress of boolean, saysHowToOptOut of boolean) when
  not(coldEmail) or not(addressSaved) or (namesAddress and saysHowToOptOut).

Check lawColdEmailNeedsTheAddress(saysHowToOptOut of boolean) when
  not(footerComplete(true, true, false, saysHowToOptOut)).

Check lawColdEmailNeedsAWayOut(namesAddress of boolean) when
  not(footerComplete(true, true, namesAddress, false)).

Check lawAnAnswerNeedsNoFooter(addressSaved of boolean, namesAddress of boolean, saysHowToOptOut of boolean) when
  footerComplete(false, addressSaved, namesAddress, saysHowToOptOut).
```

## Story: Tell where a visitor came from

> As a founder, I want every link to my website in a message or a post to say where it was
> placed, so that my analytics can tell an email from a post and one pipeline from another.

### A link to the own website names its source, medium and campaign

A link to the project's own website, which is its domain or the website saved for organic search,
carries `utm_source`, `utm_medium` and `utm_campaign`. For a draft or a post with such a link that
lacks one of them, the answer lists the link, what is missing and the address with the labels
filled in: the channel or platform as source, `email`, `sms` or `social` as medium, the pipeline as
campaign. AutoGTM changes no text and refuses none for this, and it leaves links to other
websites alone. A project without a website saved has no links to check.

```rules
Check linkLabelled(ownSite of boolean, hasSource of boolean, hasMedium of boolean, hasCampaign of boolean) when
  not(ownSite) or (hasSource and hasMedium and hasCampaign).

Compute linkMedium(channel of string) returning string using
  if (channel is "email") "email" else if (channel is "sms") "sms" else "social".

Check lawOtherWebsitesNeedNoLabels(hasSource of boolean, hasMedium of boolean, hasCampaign of boolean) when
  linkLabelled(false, hasSource, hasMedium, hasCampaign).

Check lawOwnLinkNeedsAllThree(hasSource of boolean, hasMedium of boolean, hasCampaign of boolean) when
  linkLabelled(true, hasSource, hasMedium, hasCampaign) implies (hasSource and hasMedium and hasCampaign).
```

## Story: Configure composable project modules

> As a founder or team lead, I want one universal pipeline whose core modules stay always on
> while optional modules toggle cleanly per project, and whose team sharing stays off until I
> switch it on and then defaults to `https://autogtm.xyz` with an optional custom Cloudflare
> Worker URL override.

### Core modules stay active while optional modules toggle per project

The core modules (`markets`, `crm`, `outreach_inbox`) are always active and cannot be
disabled. Optional modules (`signals`, `content`, `claims`, `events`, `scoreboard`,
`multi_pipeline`, `sync`, `seo`, `influencers`) toggle per project without vertical mode forks.
Unknown module names are never active.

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
    or name is "seo"
    or name is "influencers".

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

## Story: Use AutoGTM from a product repository

> As a founder, I want to put AutoGTM on my computer once and connect it to the repository of
> each product with one command, so that I and my agents can use the `gtm` command, the MCP
> server and the eleven skills there, without that repository getting a single file of AutoGTM.

One line puts AutoGTM in one folder on the computer and a `gtm` command on the path. The command
works in every folder and uses the Node.js it was installed with, whatever that folder uses.
Running the line again updates it. It never overwrites a program called `gtm` that it did not
write, and never throws away changes in its folder.

### Connecting changes nothing that git shows

Connecting a repository writes the project's name into the settings git keeps for that copy only,
adds the MCP server to Claude Code for that folder only, and puts links to the eleven skills into the
skills folders of the person's own account. A repository's own skills folder is often a link into a
folder that git tracks, so nothing is written there. The skills therefore show up in every
repository of that person. What `git status` says is the same before and after, and the answer
names everything that was made. Another file or link that already has the name of a skill stays as
it is, and the answer says so. Connecting again only adds what is missing and moves its own links
when AutoGTM itself moved.

```rules
Compute skillLinkStep(isTaken of boolean, pointsHere of boolean, madeHere of boolean) returning string using
  if (not(isTaken)) "create"
  else if (pointsHere) "keep"
  else if (madeHere) "replace"
  else "leave".

Check lawForeignSkillIsLeftAlone(isTaken of boolean, pointsHere of boolean) when
  isTaken implies (skillLinkStep(isTaken, pointsHere, false) is "keep" or skillLinkStep(isTaken, pointsHere, false) is "leave").

Check lawConnectingAgainChangesNothing(madeHere of boolean) when
  skillLinkStep(true, true, madeHere) is "keep".
```

### A command in a connected repository is for its project

Connecting is a person saying once which project a repository belongs to. From then on a `gtm`
command that is run there and names no project is for that one, and the answer names it. A
project that the command names always wins, also when the name is wrong or blank. Outside a
connected repository nothing changes: with more than one project every change has to name its
own, and AutoGTM never guesses. The MCP server does not know where its caller works, so a tool
call names its project itself, as before. A clone does not carry the connection, so no
repository from somebody else can choose the project.

```rules
Compute projectForCommand(namesProject of boolean, named of string, connected of string) returning string using
  if (namesProject) named else connected.

Check lawNamedProjectWins(named of string, connected of string) when
  projectForCommand(true, named, connected) is named.

Check lawNoConnectionNamesNoProject(named of string) when
  projectForCommand(false, named, "") is "".
```

### Disconnecting removes only what connecting made

Disconnecting takes away the project's name, the MCP server and the links that connecting made,
and names them. The links are for every repository, so they stay while another one is connected.
A link that somebody pointed elsewhere since then stays, and so does everything that was there
before. Projects, drafts and STOPs are never touched.

```rules
Check canRemoveLink(madeHere of boolean, isUnchanged of boolean, othersConnected of boolean) when
  madeHere and isUnchanged and not(othersConnected).

Check lawOnlyOwnLinksAreRemoved(isUnchanged of boolean, othersConnected of boolean) when
  not(canRemoveLink(false, isUnchanged, othersConnected)).

Check lawChangedLinkStays(madeHere of boolean, othersConnected of boolean) when
  not(canRemoveLink(madeHere, false, othersConnected)).

Check lawSharedLinksStayWhileNeeded(madeHere of boolean, isUnchanged of boolean) when
  not(canRemoveLink(madeHere, isUnchanged, true)).
```

## Story: Keep a board of go-to-market work

> As a founder, I want every new project to start with a board of the groundwork that comes
> before outreach, so that I and my agent both see what is open, what was found and what I
> have signed off, in the terminal and on a page.

### A new project starts with the groundwork on its board

Creating a project puts one card on its board for each piece of groundwork: who the customer
is, interviews, positioning, the offer and its price, the messaging kit, competitors, keywords,
demand signals, statistics with their sources, testimonials and reviews, a thesis, goals and
budget, the claims register, a website that search engines and AI search can read and cite, a
way to catch inbound interest, links that say where a visitor came from, the sign-off of that
website, profiles and listings, a posting routine, an email list, the first links from other
websites, a launch plan, the sending domain, the postal address for the email footer, the first
active segment, a sales kit and what happens after a customer says yes. A
card says when it is done and which skill does the work. Cards are added once, so creating
the same project again, or asking for the groundwork on an older project, never makes a second
copy and never touches a card somebody moved. A card is in one of four columns. The board is
the same from the command line, from the MCP tool and on the page, which is a file written on
this computer. A shared project shares its board: a teammate gets every card once, and a card
that nobody moved on one computer never undoes a move made on another.

```rules
Check isBoardColumn(column of string) when
  column is "todo" or column is "doing" or column is "done" or column is "skipped".

Check lawNoOtherColumn(column of string) when
  (column is "blocked" or column is "") implies not(isBoardColumn(column)).
```

### A card is done with a result, skipped with a reason, and signed off by a person

A card moves to done only with a result: what was found or decided, with its source where
there is one. A card that does not apply is skipped with the reason. Some cards are a person's
decision, such as the sign-off of the website, the thesis, the price and the launch. Such a card is done only with
the name of the person who said yes. AutoGTM cannot see who is typing, so that name is a record
and no proof: an agent asks the person and never signs for them. The board keeps nobody from
outreach; the checks of the outreach story do that.

```rules
Check canFinishCard(hasResult of boolean, needsSignOff of boolean, namesWhoSignedOff of boolean) when
  hasResult and (not(needsSignOff) or namesWhoSignedOff).

Check canMoveCard(column of string, hasResult of boolean, hasReason of boolean,
    needsSignOff of boolean, namesWhoSignedOff of boolean) when
  isBoardColumn(column)
    and (column is not "done" or canFinishCard(hasResult, needsSignOff, namesWhoSignedOff))
    and (column is not "skipped" or hasReason).

Check lawDoneNeedsAResult(hasReason of boolean, needsSignOff of boolean, namesWhoSignedOff of boolean) when
  not(canMoveCard("done", false, hasReason, needsSignOff, namesWhoSignedOff)).

Check lawSignOffNeedsAName(hasResult of boolean, hasReason of boolean) when
  not(canMoveCard("done", hasResult, hasReason, true, false)).

Check lawSkipNeedsAReason(hasResult of boolean, needsSignOff of boolean, namesWhoSignedOff of boolean) when
  not(canMoveCard("skipped", hasResult, false, needsSignOff, namesWhoSignedOff)).

Check lawBackToOpenIsAlwaysAllowed(hasResult of boolean, hasReason of boolean,
    needsSignOff of boolean, namesWhoSignedOff of boolean) when
  canMoveCard("todo", hasResult, hasReason, needsSignOff, namesWhoSignedOff)
    and canMoveCard("doing", hasResult, hasReason, needsSignOff, namesWhoSignedOff).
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

## Story: Run digital influencers

> As a founder, I want AutoGTM to keep the digital influencers I own, which are creator personas
> that say openly that they are AI-generated, with their channels, their videos, blog posts and
> social posts, who approved each piece and what was measured, and to queue an approved piece in
> my own Postiz, so that my agent and I build an audience and nothing goes out that no person has
> seen.

### A persona says it is AI-generated and is never saved as a real person

A persona has a slug, a display name, a handle, a niche and topics, voice rules, an intro line
and a sign-off line, a picture of its likeness and a folder of assets. It is saved only with a
text that says it is AI-generated, and never as a real person. It is in one of two phases. While
it builds an `audience`, its pieces leave out the words on its never-mention list and the names
of the product. Once it is in `promotion` it may name the product, so the product's names have
to be known by then. Switching the `influencers` module on puts its cards on the project's board
once: the persona and its likeness, which a person signs off, claiming each handle, the website
and the link page, the first three videos, the posting cadence and the review of the metrics.

```rules
Check isInfluencerPhase(phase of string) when
  phase is "audience" or phase is "promotion".

Check canSavePersona(hasAiDisclosure of boolean, saidToBeRealPerson of boolean, phase of string,
    productNamed of boolean) when
  hasAiDisclosure
    and not(saidToBeRealPerson)
    and isInfluencerPhase(phase)
    and (phase is not "promotion" or productNamed).

Check lawNoPersonaWithoutAiDisclosure(saidToBeRealPerson of boolean, phase of string, productNamed of boolean) when
  not(canSavePersona(false, saidToBeRealPerson, phase, productNamed)).

Check lawNoPersonaAsARealPerson(hasAiDisclosure of boolean, phase of string, productNamed of boolean) when
  not(canSavePersona(hasAiDisclosure, true, phase, productNamed)).

Check lawPromotionKnowsTheProduct(hasAiDisclosure of boolean, saidToBeRealPerson of boolean) when
  not(canSavePersona(hasAiDisclosure, saidToBeRealPerson, "promotion", false)).
```

### A person claims each channel, and AutoGTM keeps no password

A persona has channels on `tiktok`, `instagram`, `youtube`, `x`, `linkedin`, `bluesky`, `threads`,
`linktree`, a `blog` and a `website`, each with a handle and an address. A channel is `planned`,
then `claimed`, then `live`. AutoGTM creates no account and keeps no password: a person claims
the account, and a channel is claimed or live only with the name of who owns its login. A live
channel has its address. That person keeps every login of one persona in a browser profile of
its own, which holds nothing else, so the person switches to it with one click and an agent
that works in that browser, or in one that took the cookies of the persona's sites from it,
reaches the accounts without a password passing through AutoGTM. The person who owns the login may connect it in the project's Postiz,
the scheduler AutoGTM starts on this computer. A channel is linked to that Postiz channel only
once it is claimed, and only when the Postiz channel is on the same platform.

```rules
Check isChannelPlatform(platform of string) when
  platform is "tiktok"
    or platform is "instagram"
    or platform is "youtube"
    or platform is "x"
    or platform is "linkedin"
    or platform is "bluesky"
    or platform is "threads"
    or platform is "linktree"
    or platform is "blog"
    or platform is "website".

Check isChannelStatus(status of string) when
  status is "planned" or status is "claimed" or status is "live".

Check canSetChannelStatus(status of string, namesOwner of boolean, hasAddress of boolean) when
  isChannelStatus(status)
    and (status is "planned" or namesOwner)
    and (status is not "live" or hasAddress).

Check lawClaimedChannelNamesWhoOwnsIt(hasAddress of boolean) when
  not(canSetChannelStatus("claimed", false, hasAddress))
    and not(canSetChannelStatus("live", false, hasAddress)).

Check lawLiveChannelHasAnAddress(namesOwner of boolean) when
  not(canSetChannelStatus("live", namesOwner, false)).

Check postizNameFits(platform of string, postizName of string) when
  postizName is platform
    or (platform is "instagram" and postizName is "instagram-standalone")
    or (platform is "linkedin" and postizName is "linkedin-page").

Check canLinkChannel(status of string, platform of string, postizName of string) when
  isChannelStatus(status) and status is not "planned" and postizNameFits(platform, postizName).

Check lawPlannedChannelIsNeverLinked(platform of string, postizName of string) when
  not(canLinkChannel("planned", platform, postizName)).

Check lawAChannelIsLinkedOnlyOnItsOwnPlatform(status of string) when
  not(canLinkChannel(status, "instagram", "tiktok")) and not(canLinkChannel(status, "x", "linkedin")).
```

### A piece leaves out what the persona holds back, and says so when it names the product

A piece is a `video`, a `blog` post or a `social` post with a title, a hook, a script and a
topic. Its text is checked on every save, before a person approves it and before it is recorded
as posted. While the persona builds an audience, a piece whose text contains a word from the
never-mention list or a name of the product is refused. In promotion, a piece that names the
product is refused unless it carries a disclosure line, which says that the persona belongs to
the maker of the product or is paid by it.

```rules
Check isPieceKind(kind of string) when
  kind is "video" or kind is "blog" or kind is "social".

Check pieceTextAllowed(phase of string, hasHeldBackWord of boolean, namesProduct of boolean,
    hasDisclosureLine of boolean) when
  (phase is not "audience" or (not(hasHeldBackWord) and not(namesProduct)))
    and (phase is not "promotion" or not(namesProduct) or hasDisclosureLine).

Check lawAudiencePhaseHoldsWordsBack(namesProduct of boolean, hasDisclosureLine of boolean) when
  not(pieceTextAllowed("audience", true, namesProduct, hasDisclosureLine)).

Check lawAudiencePhaseNeverNamesTheProduct(hasHeldBackWord of boolean, hasDisclosureLine of boolean) when
  not(pieceTextAllowed("audience", hasHeldBackWord, true, hasDisclosureLine)).

Check lawPromotionIsDisclosed(hasHeldBackWord of boolean) when
  not(pieceTextAllowed("promotion", hasHeldBackWord, true, false)).
```

### Only a named person approves a piece, and only an approved piece is recorded as posted

A piece is an `idea`, then `scripted`, `recorded`, `edited`, `approved` and `posted`. An agent
moves it up to `edited`. It becomes `approved` only from `edited`, with the name of the person
who said yes, a text that passes the check above and has no blocked claim when the Claims
Register is on, and for a video the file that person watched.
AutoGTM cannot see who is typing, so that name is a record and no proof: an agent asks the person
and never approves for them. A text or a file that changes after the yes needs a new yes. Nothing
goes out without that yes: a person posts the approved piece on a channel that is claimed, by
hand or by telling an agent that works in the persona's browser profile, or it is queued in
Postiz as the next rule says, and it is recorded as posted there with its address
and the day. A posted piece keeps its text.

```rules
Compute pieceStatusRank(status of string) returning integer using
  if (status is "idea") 1
  else if (status is "scripted") 2
  else if (status is "recorded") 3
  else if (status is "edited") 4
  else if (status is "approved") 5
  else if (status is "posted") 6
  else 0.

Check isPieceStatus(status of string) when
  pieceStatusRank(status) is at least 1.

Check isWorkStatus(status of string) when
  pieceStatusRank(status) is at least 1 and pieceStatusRank(status) is at most 4.

Check canApprovePiece(status of string, namesApprover of boolean, textAllowed of boolean,
    claimsClean of boolean, isVideo of boolean, hasAsset of boolean) when
  status is "edited" and namesApprover and textAllowed and claimsClean and (not(isVideo) or hasAsset).

Compute pieceStatusAfterEdit(status of string, textChanged of boolean) returning string using
  if (textChanged and status is "approved") "edited" else status.

Check canEditPieceText(status of string) when
  status is not "posted".

Check canRecordPost(status of string, textAllowed of boolean, channelClaimed of boolean, hasAddress of boolean) when
  (status is "approved" or status is "posted") and textAllowed and channelClaimed and hasAddress.

Check lawNobodyApprovesWithoutAName(status of string, textAllowed of boolean, claimsClean of boolean,
    isVideo of boolean, hasAsset of boolean) when
  not(canApprovePiece(status, false, textAllowed, claimsClean, isVideo, hasAsset)).

Check lawRefusedTextIsNeverApproved(status of string, namesApprover of boolean, claimsClean of boolean,
    isVideo of boolean, hasAsset of boolean) when
  not(canApprovePiece(status, namesApprover, false, claimsClean, isVideo, hasAsset)).

Check lawBlockedClaimIsNeverApproved(status of string, namesApprover of boolean, textAllowed of boolean,
    isVideo of boolean, hasAsset of boolean) when
  not(canApprovePiece(status, namesApprover, textAllowed, false, isVideo, hasAsset)).

Check lawAnAgentNeverSetsApprovedOrPosted(status of string) when
  (status is "approved" or status is "posted") implies not(isWorkStatus(status)).

Check lawChangedTextNeedsANewYes(status of string) when
  pieceStatusAfterEdit("approved", true) is "edited"
    and pieceStatusAfterEdit(status, false) is status.

Check lawUnapprovedPieceIsNeverPosted(status of string, textAllowed of boolean, channelClaimed of boolean, hasAddress of boolean) when
  isWorkStatus(status) implies not(canRecordPost(status, textAllowed, channelClaimed, hasAddress)).
```

### An approved piece is queued in Postiz only for a linked channel, and is posted once Postiz says so

A project is connected to one Postiz with its address and its key, which is kept encrypted on
this computer. An approved piece is queued there for a channel that is linked, for a time that
is still ahead or for now, and a video only with its file. What goes out is the text the person
approved: the script of a social post, the hook of a video or of a blog post, and the disclosure
line when the piece has one. Every queued post is marked as made with AI where the platform has
such a mark, because every persona is AI-generated. A queued piece keeps its text until it is
taken out of the queue. Postiz publishes at the time, and the piece counts as posted on that
channel only once Postiz says it was published and gives its address. A post Postiz could not
publish is failed, with what the platform answered, and is never counted as posted.

```rules
Check canQueuePost(status of string, textAllowed of boolean, channelLinked of boolean, postizConnected of boolean,
    timeAhead of boolean, mediaReady of boolean) when
  (status is "approved" or status is "posted")
    and textAllowed
    and channelLinked
    and postizConnected
    and timeAhead
    and mediaReady.

Compute postStateFromPostiz(reported of string, hasAddress of boolean) returning string using
  if (reported is "PUBLISHED" and hasAddress) "posted"
  else if (reported is "ERROR") "failed"
  else "queued".

Check canChangeQueuedPiece(isQueued of boolean) when
  not(isQueued).

Check lawUnapprovedPieceIsNeverQueued(status of string, textAllowed of boolean, channelLinked of boolean,
    postizConnected of boolean, timeAhead of boolean, mediaReady of boolean) when
  isWorkStatus(status) implies not(canQueuePost(status, textAllowed, channelLinked, postizConnected, timeAhead, mediaReady)).

Check lawRefusedTextIsNeverQueued(status of string, channelLinked of boolean, postizConnected of boolean,
    timeAhead of boolean, mediaReady of boolean) when
  not(canQueuePost(status, false, channelLinked, postizConnected, timeAhead, mediaReady)).

Check lawNothingIsQueuedForAnUnlinkedChannel(status of string, textAllowed of boolean, postizConnected of boolean,
    timeAhead of boolean, mediaReady of boolean) when
  not(canQueuePost(status, textAllowed, false, postizConnected, timeAhead, mediaReady)).

Check lawOnlyAPublishedPostWithItsAddressIsPosted(reported of string, hasAddress of boolean) when
  postStateFromPostiz(reported, hasAddress) is "posted" implies (reported is "PUBLISHED" and hasAddress).

Check lawAFailedPostIsNeverPosted(hasAddress of boolean) when
  postStateFromPostiz("ERROR", hasAddress) is "failed".
```

### What was measured is recorded by day, and an unknown number stays out

Followers, views, likes, comments, shares and link clicks are recorded for a channel or for a
piece on a channel, with the day they were read. The agent reads the numbers and records them,
or AutoGTM takes them from the project's Postiz for a linked channel, under the name Postiz
gives each number. A number nobody read is left out and is never counted as 0. The report
and the dashboard, a page written on this computer, show each persona with its channels, its
pieces by status, what is due next and the latest numbers with their change since the day
before.

```rules
Check isInfluencerMetric(name of string) when
  name is "followers"
    or name is "views"
    or name is "likes"
    or name is "comments"
    or name is "shares"
    or name is "link_clicks".

Check canRecordMetric(name of string, value of integer) when
  isInfluencerMetric(name) and value is at least 0.

Check lawNoNegativeMetric(name of string, value of integer) when
  value is less than 0 implies not(canRecordMetric(name, value)).

Compute metricFromPostizLabel(label of string) returning string using
  if (label is "followers" or label is "subscribers") "followers"
  else if (label is "views" or label is "impressions" or label is "plays") "views"
  else if (label is "likes") "likes"
  else if (label is "comments" or label is "replies") "comments"
  else if (label is "shares" or label is "reposts" or label is "retweets") "shares"
  else if (label is "clicks" or label is "link clicks") "link_clicks"
  else "".

Check lawAnUnknownPostizNumberStaysOut(label of string) when
  metricFromPostizLabel(label) is "" or isInfluencerMetric(metricFromPostizLabel(label)).
```
