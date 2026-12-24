# Applications and proposals

An agent finds an opening, prepares an application from the owner's own records and sends
it only while every switch allows it. This spec follows one opening from discovery to the
other side's confirmation and states what must hold whoever acts: an agent, the owner, the site or the
clock. It covers job applications; a proposal for a gig goes through [Gigs](gigs.md), whose approval,
claims, spending and overlap checks an agent's click here would skip. An evidence packet the owner
reviews and sends by hand is the `application` command of [Find openings](./index.md#story-find-openings);
recording it here with `report` puts it on record.

## Domain

### Where an application stands

```rules
Choice Stage is one of Found or Queued or Preparing or Ready or NeedsAnswers or Blocked or ForOwner
           case Submitting case Uncertain case Submitted case ByOwner case Confirmed case Closed.
```

`Ready` is prepared and not being sent now. `NeedsAnswers` asks for a fact found nowhere in the owner's
records. `Blocked` is set aside as a possible duplicate. `ForOwner` is one an agent cannot finish: a
LinkedIn Easy Apply form, a site behind an account, a marketplace with no way to send, a captcha or an
emailed code. `Uncertain` is a submit click with no answer from the site. `ByOwner` went out some other
way than an agent's click. `Closed` is a posting its board no longer lists, or whose form could not be read
run after run.

### What is known about one opening

`ownerOnly`: only the owner can send it. `formless`: it is held for the owner only because the page had no
form, with no other reason the owner must send it. `signIn`: it is held for the owner only until the owner
hands its kind of account site to the agents or signs in there. `backed`: every required answer and every claim in it comes from
the owner's records. `possibleDuplicate`: the ledger holds an application that may be this one, and
`cleared` says the owner judged it different. `clicks` counts agents' submit clicks and `sent` how often
it is known to have gone out. `history`: the ledger holds the owner's earlier applications.
`countedToday`: sends counted toward today's limit, `limit`: the owner's daily limit, two at the start.
`clickedToday`: this opening's click was made today and counted toward today's limit. `operational`: the
workspace is not locked down and the product is not paused, as the engine's operational rule says.

```rules
Kind Opening means {
  stage of Stage, ownerOnly of boolean, formless of boolean, possibleDuplicate of boolean, cleared of boolean, backed of boolean, claimed of boolean,
  humanCheck of boolean, signIn of boolean, clicks of integer, sent of integer, live of boolean, paused of boolean, history of boolean, countedToday of integer, limit of integer,
  clickedToday of boolean, operational of boolean
}.

Check isOnRecord(s of Stage) when s is Submitted or s is ByOwner or s is Confirmed.

Check isPrepared(w of Opening) when
  not(w.ownerOnly) and w.backed and (not(w.possibleDuplicate) or w.cleared).

Check mayBeSentNow(w of Opening) when
  w.operational and w.live and not(w.paused) and w.history and w.countedToday is less than w.limit.
```

## Story: Queue an opening once

> As a job seeker or freelancer, I want every relevant opening stored once and judged once, so that
> nothing is worked on twice.

### An opening starts as a listing nobody has judged, never clicked

```rules
Value initial of Opening equals {
  stage set to Found, ownerOnly set to false, formless set to false, possibleDuplicate set to false, cleared set to false, backed set to false, claimed set to false,
  humanCheck set to false, signIn set to false, clicks set to 0, sent set to 0, live set to false, paused set to false, history set to false, countedToday set to 0, limit set to 2,
  clickedToday set to false, operational set to true
}.

Check alwaysAFoundListingIsUntouched(w of Opening) when w.stage is Found implies w.clicks is 0.
```

### A listing is judged once and then queued

Whether only the owner can send it and whether that is only because its page had no form, whether it may
duplicate an application on record and whether the owner's records back every answer are fixed when it
is read. Only a later application reported with no link makes one a possible duplicate afterwards (see "Each
posting at a staffing agency is its own opening, whatever its title"). Whether only the owner can send it and whether the records back every answer are read again
only when the employer's own form replaces the board's (see "An opening a board gave no form for is
queued again only with the same posting from the employer's own board"). A site that waits only for the
owner's sign-in is no such reason: its opening is queued and held once an agent takes it up (see "The owner
signs in in the workspace's own browser, and no agent types a password or creates an account"). An opening
found to need the owner while it is prepared records then whether that is only for want of a form (see "What
only the owner can send is reserved for the owner and never clicked").

```rules
Check heldOnlyForWantOfAForm(noForm of boolean, otherReason of boolean) when noForm and not(otherReason).

Check lawAnotherReasonIsNeverOnlyForWantOfAForm(noForm of boolean) when not(heldOnlyForWantOfAForm(noForm, true)).

Check canDiscover(w of Opening, onlyOwner of boolean, maybeDuplicate of boolean, known of boolean, noForm of boolean) when w.stage is Found.

Compute discover(w of Opening, onlyOwner of boolean, maybeDuplicate of boolean, known of boolean, noForm of boolean) returning Opening using
  { copy of w, stage set to Queued, ownerOnly set to onlyOwner, formless set to onlyOwner and noForm, possibleDuplicate set to maybeDuplicate, backed set to known }.
```

### A gig proposal is never queued here

A proposal for a gig is refused with a pointer to the gigs command, and one queued before is held for the
owner, so no agent's click skips the owner's approval, the claims library, the spending limits or the
overlap check of [Gigs](gigs.md).

```rules
Check queuedHere(gig of boolean) when not(gig).

Check lawAGigIsNeverQueuedHere(gig of boolean) when gig implies not(queuedHere(gig)).
```

### The same listing from another source is the same opening

Two readings are one opening when the canonical link matches, when the requisition id and the role match
at one employer, or when the employer and the role match within 60 days. A posting already sent, or whose
click may have gone out, matches at any age. At a staffing agency the role never makes two postings one (see
"Each posting at a staffing agency is its own opening, whatever its title").

```rules
Check sameOpening(sameLink of boolean, sameRequisition of boolean, sameRole of boolean, ageDays of integer, sentBefore of boolean) when
  sameLink or sameRequisition or (sameRole and (sentBefore or ageDays is at most 60)).

Check lawASentRoleMatchesAtAnyAge(ageDays of integer) when sameOpening(false, false, true, ageDays, true).
```

### Each posting at a staffing agency is its own opening, whatever its title

One title at an agency covers many clients' roles. When the agency itself is the employer named, or both
postings come from one agency, only the same link or job number makes them one opening. An application
there with a link of its own never holds another posting on the same site for its title or counts toward the
agency's limit for 30 days there, and a report with a link marks no posting with another link on that site
and no record without one. Links on two sites, such as LinkedIn's and the agency's own, may be one posting:
once either application goes out or may have, the other is held as a possible duplicate until the owner
clears it. Where a client is named, its own
limit still counts. An application on record with no link may be any posting of that title, so it holds
them until the owner clears it: one reported once any such posting is known goes on record by itself,
and each of them not yet on record is held as a possible duplicate, whatever its stage; one whose click got
no answer is held if the owner says it did not go through. A reply by mail names no link either, so one for
such a posting that no agent sent goes on record by itself and holds the same postings. A report with a link
the ledger does not have holds an agency's posting for that client and role the same way when it comes from
elsewhere, and never marks it as the one applied to.

```rules
Check titleNamesTheOpening(sameRole of boolean, agencyIsTheEmployer of boolean, sameAgency of boolean) when
  sameRole and not(agencyIsTheEmployer or sameAgency).

Check mayBeTheOpeningByTitle(sameRole of boolean, agencyIsTheEmployer of boolean, sameAgency of boolean, bothLinked of boolean) when
  titleNamesTheOpening(sameRole, agencyIsTheEmployer, sameAgency) or (sameRole and not(bothLinked)).

Check countsAtTheEmployer(agencyIsTheEmployer of boolean, bothLinked of boolean) when not(agencyIsTheEmployer and bothLinked).

Check lawAnAgencysTitleNeverMakesTwoPostingsOne(sameRole of boolean, sameAgency of boolean, ageDays of integer, sentBefore of boolean) when
  not(sameOpening(false, false, titleNamesTheOpening(sameRole, true, sameAgency), ageDays, sentBefore)).

Check lawOneAgencysPostingsForOneClientStayApart(sameRole of boolean, ageDays of integer, sentBefore of boolean) when
  not(sameOpening(false, false, titleNamesTheOpening(sameRole, false, true), ageDays, sentBefore)).

Check lawAwayFromAnAgencyTheRoleStillNamesTheOpening(sameRole of boolean, bothLinked of boolean) when
  titleNamesTheOpening(sameRole, false, false) is sameRole and mayBeTheOpeningByTitle(sameRole, false, false, bothLinked) is sameRole.

Check lawALinkedAgencyApplicationHoldsNoOtherPosting(sameRole of boolean, sameAgency of boolean) when
  not(mayBeTheOpeningByTitle(sameRole, true, sameAgency, true)) and not(countsAtTheEmployer(true, true)).

Check lawAnAgencyApplicationWithNoLinkStillHoldsItsTitle(sameAgency of boolean) when
  mayBeTheOpeningByTitle(true, true, sameAgency, false) and countsAtTheEmployer(true, false).

Check canSuspectDuplicate(w of Opening) when
  not(w.possibleDuplicate and not(w.cleared)) and (w.stage is Queued or w.stage is Preparing or w.stage is Ready
    or w.stage is NeedsAnswers or w.stage is ForOwner or w.stage is Closed or w.stage is Submitting or w.stage is Uncertain).

Compute suspectDuplicate(w of Opening) returning Opening using
  { copy of w, stage set to if (w.stage is Ready or w.stage is NeedsAnswers) Queued else w.stage, possibleDuplicate set to true, cleared set to false }.

Check stepASuspectedDuplicateIsNeverClicked(before of Opening, via of string, after of Opening) when
  (before.possibleDuplicate and not(before.cleared)) implies after.clicks is before.clicks.
```

### A staffing agency's pages are read few at a time, at its site's pace, and a posting is never read twice

Aquent, Artisan Talent, 24 Seven and Onward Search are read as sources of openings, and each posting names
its agency. One reading opens at most 15 new job pages, waiting ten seconds between pages at Aquent, as its
site asks, and one second at the others. A posting once read is kept and given again while the agency lists
it. A page that is refused or holds no posting is reported, never stops the others and is tried again after a
day. Only https pages on the agency's own host are read and no redirect is followed; Artisan's postings come
from the one Bullhorn service its own site names. A listing read only in part, as 24 Seven's and Onward
Search's always are, never shows that a posting is gone. While an agency is the owner's, the form behind its
posting is not read when the posting is added.

```rules
Value detailPagesPerReading equals 15.

Check detailPageDue(readNow of integer, kept of boolean, triedBefore of boolean, minutesSince of integer) when
  not(kept) and readNow is less than detailPagesPerReading and (not(triedBefore) or minutesSince is at least 1440).

Compute agencyPauseSeconds(source of string) returning integer using if (source is "aquent") 10 else 1.

Check agencyPageAllowed(https of boolean, ownHost of boolean) when https and ownHost.

Check lawAKeptPostingIsNeverReadAgain(readNow of integer, triedBefore of boolean, minutesSince of integer) when
  not(detailPageDue(readNow, true, triedBefore, minutesSince)).

Check lawAReadingNeverOpensMorePagesThanItsBudget(readNow of integer, kept of boolean, triedBefore of boolean, minutesSince of integer) when
  readNow is at least detailPagesPerReading implies not(detailPageDue(readNow, kept, triedBefore, minutesSince)).

Check lawAFailedPageWaitsADay(readNow of integer, minutesSince of integer) when
  minutesSince is less than 1440 implies not(detailPageDue(readNow, false, true, minutesSince)).

Check lawEveryAgencySiteIsGivenASecond(source of string) when agencyPauseSeconds(source) is at least 1.

Check lawAPlainOrForeignLinkIsNeverRead(https of boolean, ownHost of boolean) when
  not(agencyPageAllowed(false, ownHost)) and not(agencyPageAllowed(https, false)).
```

### LinkedIn is read only once the owner takes the risk, a few pages at a time, and nothing there is clicked

LinkedIn's terms do not allow automated reading, so it is off until the owner, at a terminal, turns it on in
words that say so and that the risk to the account is the owner's. Anyone may turn it off, and the switch is
read again before every page. LinkedIn is read in the workspace's own browser, undisguised, where only the
owner signs in (see "The owner signs in in the workspace's own browser, and no agent types a password or
creates an account"). Its pages are opened by address and scrolled; nothing on them is clicked, typed or sent.

One reading makes at most three searches, for the words asked or the first three wanted titles of the
owner's schedule, and opens at most ten postings, taken from each search in turn, waiting at least seven
seconds between pages. The next is
due six hours later. A sign-in page ends the reading and the next is due two hours later; a human check ends
it, unanswered, and the next is due a day later. A posting opened once is never opened again: what it held is
kept, and given again while a search lists it and until the next reading is due. A search never shows that a
posting is gone. The owner's agenda names a reading that a sign-in page or a check ended until a later one
gets further; one that fails before LinkedIn answers leaves it there. All products of a workspace share these
readings and what they held. Products asked away wait in line, and once a reading is due every other product
gives way to the first in line, for a day at most for each. One turned away because the browser is in use waits
in line too.

A posting that names the employer's own form is an opening at that form, judged like any other; when that
employer or form is one of the staffing agencies read here, it is that agency's. An Easy Apply posting, or
one that does not show where its form is, is the owner's to apply to. An address on LinkedIn is never taken
for the employer's form, no other board is searched for one, and no posting closed to applications is given.

```rules
Value linkedInReadAtTheStart equals false.

Value linkedInSearches equals 3.

Value linkedInPostings equals 10.

Value linkedInPauseSeconds equals 7.

Check mayChangeLinkedInReading(owner of boolean, takesTheRisk of boolean, on of boolean) when not(on) or (owner and takesTheRisk).

Compute linkedInWaitMinutes(ended of string) returning integer using
  if (ended is "check") 1440 else if (ended is "signIn") 120 else 360.

Check linkedInReadingDue(on of boolean, readBefore of boolean, ended of string, minutesSince of integer) when
  on and (not(readBefore) or minutesSince is at least linkedInWaitMinutes(ended)).

Compute linkedInReadingEnds(humanCheck of boolean, signInPage of boolean) returning string using
  if (humanCheck) "check" else if (signInPage) "signIn" else "".

Check linkedInWaitsOnTheOwner(on of boolean, ended of string) when on and (ended is "signIn" or ended is "check").

Compute linkedInStopKept(ended of string, before of string) returning string using
  if (ended is "signIn" or ended is "check") ended else if (ended is "failed") before else "".

Check linkedInGivesWay(anotherIsNext of boolean, minutesOffered of integer) when anotherIsNext and minutesOffered is less than 1440.

Check linkedInPostingDue(opened of integer, openedBefore of boolean) when not(openedBefore) and opened is less than linkedInPostings.

Compute linkedInLeadsTo(closed of boolean, easyApply of boolean, formElsewhere of boolean) returning string using
  if (closed) "nothing" else if (formElsewhere and not(easyApply)) "form" else "owner".

Value endedValues equals Set("", "read", "failed", "signIn", "check").

Value beforeValues equals endedValues.

Value minutesSinceValues equals Set(0, 119, 120, 359, 360, 1439, 1440).

Value minutesOfferedValues equals minutesSinceValues.

Check lawLinkedInIsUnreadUntilTheOwnerTakesTheRisk(readBefore of boolean, ended of string, minutesSince of integer) when
  not(linkedInReadingDue(linkedInReadAtTheStart, readBefore, ended, minutesSince)).

Check lawOnlyTheOwnerTakesTheLinkedInRisk(owner of boolean, takesTheRisk of boolean) when
  mayChangeLinkedInReading(owner, takesTheRisk, true) is (owner and takesTheRisk) and mayChangeLinkedInReading(owner, takesTheRisk, false).

Check lawLinkedInIsReadAtMostEverySixHoursOrTwoAfterASignInPage(on of boolean, ended of string, minutesSince of integer) when
  linkedInReadingDue(on, true, ended, minutesSince) implies (minutesSince is at least 360 or (ended is "signIn" and minutesSince is at least 120)).

Check lawAHumanCheckEndsLinkedInForADay(on of boolean, signInPage of boolean, minutesSince of integer) when
  minutesSince is less than 1440 implies not(linkedInReadingDue(on, true, linkedInReadingEnds(true, signInPage), minutesSince)).

Check lawAReadingLinkedInStoppedWaitsOnTheOwner(humanCheck of boolean, signInPage of boolean) when
  linkedInWaitsOnTheOwner(true, linkedInReadingEnds(humanCheck, signInPage)) is (humanCheck or signInPage).

Check lawAnOpenedPostingIsNeverOpenedAgain(opened of integer) when not(linkedInPostingDue(opened, true)).

Check lawALinkedInReadingStaysSmall(opened of integer, openedBefore of boolean) when
  opened is at least linkedInPostings implies not(linkedInPostingDue(opened, openedBefore)).

Check lawAFailedReadingKeepsTheOwnersNotice(on of boolean, before of string) when
  linkedInWaitsOnTheOwner(on, linkedInStopKept("failed", before)) is linkedInWaitsOnTheOwner(on, before)
    and not(linkedInWaitsOnTheOwner(on, linkedInStopKept("read", before))).

Check lawAProductGivesWayForADayAndNeverToItself(anotherIsNext of boolean, minutesOffered of integer) when
  not(linkedInGivesWay(false, minutesOffered)) and (minutesOffered is at least 1440 implies not(linkedInGivesWay(anotherIsNext, minutesOffered))).

Check lawEasyApplyOrAnUnshownFormIsTheOwners(easyApply of boolean, formElsewhere of boolean) when
  (linkedInLeadsTo(false, easyApply, formElsewhere) is "owner") is (easyApply or not(formElsewhere)).

Check lawAClosedPostingLeadsNowhere(easyApply of boolean, formElsewhere of boolean) when
  linkedInLeadsTo(true, easyApply, formElsewhere) is "nothing".
```

### An opening is queued for the search profile it fits best

Relevance is 55% title, 30% description and 15% similarity to the profile's resume, in basis points. An
excluded title or employer, or a required title word that is missing, scores zero. Below the profile's
minimum, or older than 45 days, the opening is skipped.

```rules
Compute relevanceBps(titleBps of integer, descriptionBps of integer, resumeBps of integer, excluded of boolean) returning integer using
  if (excluded) 0 else (55 times titleBps plus 30 times descriptionBps plus 15 times resumeBps) divided by 100.

Check worthQueueing(relevance of integer, minimum of integer, ageDays of integer) when relevance is at least minimum and ageDays is at most 45.

Check lawAnExcludedOpeningIsNeverQueued(titleBps of integer, descriptionBps of integer, resumeBps of integer, minimum of integer, ageDays of integer) when
  minimum is greater than 0 implies not(worthQueueing(relevanceBps(titleBps, descriptionBps, resumeBps, true), minimum, ageDays)).
```

### An opening a board gave no form for is queued again only with the same posting from the employer's own board

The employer's public Greenhouse, Ashby and Lever boards are tried under its whole name run together and
hyphenated, without a legal suffix and never a part of it alone; at most six employers a run, each at
most once a day unless the owner forces it. A posting there is the same one only when its normalized
title is the same and at least 60% of the shorter text's distinct words longer than three letters, at
least 40 of them, are in the longer one. Only an opening held for the owner only because its page had no
form then takes the employer's form and goes back to the queue, where that form is judged again from the
start. One held for any other reason, such as a site only the owner can use, an account wall or an
emailed code, or one that met a human check, stays with the owner.

```rules
Value employerLookupsPerRun equals 6.

Check employerLookupDue(looked of integer, lookedBefore of boolean, minutesSince of integer, force of boolean) when
  looked is less than employerLookupsPerRun and (force or not(lookedBefore) or minutesSince is at least 1440).

Check samePosting(shortWords of integer, sharedWords of integer) when
  shortWords is at least 40 and 100 times sharedWords is at least 60 times shortWords.

Check employerFormMatches(sameTitle of boolean, shortWords of integer, sharedWords of integer) when
  sameTitle and samePosting(shortWords, sharedWords).

Check lawTooLittleTextNeverMatches(sameTitle of boolean, shortWords of integer, sharedWords of integer) when
  shortWords is less than 40 implies not(employerFormMatches(sameTitle, shortWords, sharedWords)).

Check lawADifferentTitleNeverMatches(shortWords of integer, sharedWords of integer) when
  not(employerFormMatches(false, shortWords, sharedWords)).

Check lawMostlyDifferentTextNeverMatches(sameTitle of boolean, shortWords of integer, sharedWords of integer) when
  100 times sharedWords is less than 60 times shortWords implies not(employerFormMatches(sameTitle, shortWords, sharedWords)).

Check lawAtMostSixEmployersARun(looked of integer, lookedBefore of boolean, minutesSince of integer, force of boolean) when
  looked is at least employerLookupsPerRun implies not(employerLookupDue(looked, lookedBefore, minutesSince, force)).

Check lawAnEmployerIsLookedUpOnceADay(looked of integer, minutesSince of integer) when
  minutesSince is less than 1440 implies not(employerLookupDue(looked, true, minutesSince, false)).

Check canFindEmployerForm(w of Opening) when w.stage is ForOwner and w.formless and not(w.humanCheck).

Compute findEmployerForm(w of Opening) returning Opening using { copy of w, stage set to Queued, ownerOnly set to false, formless set to false, backed set to false }.

Value eval_witness_canFindEmployerForm equals
  (("discover", true, false, true, true), "claim", ("reserveForOwner", false, false), "findEmployerForm").
```

## Story: Prepare an application

> As a job seeker or freelancer, I want each agent to read the form, answer it from my records without
> waiting for me and check everything before anything could be sent.

Each opening that waits on the owner, to send it by hand, to supply a missing
fact or to say whether an uncertain send went through, appears in the
operator agenda; while a fact is missing, so do the open setup questions.

### One agent at a time works on an opening, and none while everything is paused

A queued opening can always be taken up; a prepared one only for a live run. A workspace lockdown or a
paused product stops it as the owner's pause does.

```rules
Check canClaim(w of Opening) when
  w.operational and not(w.paused) and not(w.claimed) and (w.stage is Queued or (w.stage is Ready and w.live)).

Compute claim(w of Opening) returning Opening using { copy of w, stage set to Preparing, claimed set to true }.

Check alwaysClaimedWhileAnAgentWorks(w of Opening) when
  w.claimed is (w.stage is Preparing or w.stage is Submitting).

Check lawAStoppedWorkspaceNeverClaims(w of Opening) when not(w.operational) implies not(canClaim(w)).
```

### A run never takes back the claim of another run that is still working

A run holds the queue under a lease of 15 minutes that each of its steps renews. Another run or a
scheduled tick waits while the lease holds, and gives back what a run left in hand only once its lease
has run out. A run that finds its lease taken stops before it moves anything.

```rules
Value runLeaseMinutes equals 15.

Check runMayStart(holder of string, leaseUntil of integer, now of integer) when holder is "" or now is at least leaseUntil.

Check runHolds(holder of string, worker of string, leaseUntil of integer, now of integer) when
  holder is not "" and holder is worker and now is less than leaseUntil.

Check lawALiveRunIsNeverTakenOver(holder of string, leaseUntil of integer, now of integer) when
  (holder is not "" and now is less than leaseUntil) implies not(runMayStart(holder, leaseUntil, now)).

Check lawAnExpiredRunIsTakenOver(holder of string, leaseUntil of integer, now of integer) when
  now is at least leaseUntil implies runMayStart(holder, leaseUntil, now).

Check lawOnlyTheHolderWorks(holder of string, worker of string, leaseUntil of integer, now of integer) when
  holder is not worker implies not(runHolds(holder, worker, leaseUntil, now)).
```

### Only an application form is filled and clicked

A page is an application form when it can be submitted and asks for a resume, or when it is on a known
application system (Greenhouse, Lever, Ashby, SmartRecruiters or Workable) and asks for a name and an
email address. Anything else, such as a newsletter, a contact form or a careers page, is held for the owner
only for want of a form, so the employer's own form can still be found for it, and nothing of the owner's
is typed into it, not even in a fill for the owner to finish by hand.

```rules
Check isApplicationForm(knownSystem of boolean, resumeUpload of boolean, nameAndEmail of boolean, canSubmit of boolean) when
  canSubmit and (resumeUpload or (knownSystem and nameAndEmail)).

Check lawANameAndEmailElsewhereIsNoApplication(nameAndEmail of boolean, canSubmit of boolean) when
  not(isApplicationForm(false, false, nameAndEmail, canSubmit)).

Check lawAFormThatCannotBeSentIsNoApplication(knownSystem of boolean, resumeUpload of boolean, nameAndEmail of boolean) when
  not(isApplicationForm(knownSystem, resumeUpload, nameAndEmail, false)).
```

### What only the owner can send is reserved for the owner and never clicked

An opening found to need the owner while it is prepared, such as a site that now asks for a code, goes
to the owner too, and whether that is only because its page now has no form is recorded with it. For a
job opening held for the owner or waiting on an answer whose page is an application form, the owner can
have its form filled from the records in a browser window to finish by hand; that fill never clicks and
changes nothing on record. A page that is no application form, or a gig proposal, is refused before
anything is typed.

```rules
Check canReserveForOwner(w of Opening, needsOwnerNow of boolean, noForm of boolean) when
  w.stage is Preparing and (w.ownerOnly or needsOwnerNow).

Compute reserveForOwner(w of Opening, needsOwnerNow of boolean, noForm of boolean) returning Opening using
  { copy of w, stage set to ForOwner, claimed set to false, formless set to if (w.ownerOnly) w.formless else noForm }.

Check alwaysOwnerOnlyIsNeverClicked(w of Opening) when w.ownerOnly implies w.clicks is 0.

Check prefillable(s of Stage, gig of boolean, applicationForm of boolean) when
  (s is ForOwner or s is NeedsAnswers) and queuedHere(gig) and applicationForm.

Check lawAPrefillIsNeverForWhatIsOnRecord(s of Stage, gig of boolean, applicationForm of boolean) when
  prefillable(s, gig, applicationForm) implies not(isOnRecord(s)).

Check lawAPrefillNeverTypesIntoAPageThatIsNoApplication(s of Stage, gig of boolean) when not(prefillable(s, gig, false)).

Check lawAGigIsNeverPrefilled(s of Stage, applicationForm of boolean) when not(prefillable(s, true, applicationForm)).
```

### A staffing agency's opening is the owner's until the owner hands that agency to the agents

Handing an agency over makes its later openings like any other; it never overrides another reason the
owner must send one.

```rules
Check onlyOwnerAtDiscovery(otherReason of boolean, fromAgency of boolean, handedOver of boolean) when
  otherReason or (fromAgency and not(handedOver)).

Check lawAnAgencyIsTheOwnersUntilHandedOver(otherReason of boolean) when onlyOwnerAtDiscovery(otherReason, true, false).

Check lawHandingOverLeavesEveryOtherReason(fromAgency of boolean, handedOver of boolean) when
  onlyOwnerAtDiscovery(true, fromAgency, handedOver).

Check lawAHandedOverAgencyIsLikeAnyOtherSource(otherReason of boolean) when
  onlyOwnerAtDiscovery(otherReason, true, true) is onlyOwnerAtDiscovery(otherReason, false, false).
```

### A kind of account site is the owner's until the owner hands that kind to the agents, and LinkedIn always is

Workday, iCIMS, Taleo, SuccessFactors, UKG, ADP, Paylocity and Oracle keep applications behind a candidate
account. The owner, at a terminal, hands each kind over by itself, and anyone may take one back. The kind is
read from the exact host, or a subdomain of it, of the opening's link and of the page its form is on after
every redirect, never from what the listing says; at Oracle only the hosts of its recruiting service count,
not its public file hosting. An agent does not open a link to a kind that is not handed
over, and types nothing where a link leads to one. No agent applies on LinkedIn, its short links included,
whatever is handed over, and no form there is filled for the owner to finish.
Nothing is typed there for an agent that asks to prefill either; the owner, at a terminal, may still have such
a form filled to finish by hand. A form spread over several pages stays with the owner on any site.
Handing a kind over overrides no other reason the owner must send an opening. The switch is read again
at the click, so taking a kind back also stops an application that is being prepared.

```rules
Check accountSiteOpen(linkedIn of boolean, handedOver of boolean) when handedOver and not(linkedIn).

Check mayChangeAccounts(owner of boolean, handsOver of boolean) when owner or not(handsOver).

Compute accountHold(otherReason of boolean, accountSite of boolean, linkedIn of boolean, handedOver of boolean, signInShowing of boolean) returning string using
  if (otherReason or not(accountSite)) ""
  else if (linkedIn) "never"
  else if (not(accountSiteOpen(linkedIn, handedOver))) "handOver"
  else if (signInShowing) "signIn"
  else "".

Check lawLinkedInIsNeverHandedOver(handedOver of boolean, signInShowing of boolean) when
  not(accountSiteOpen(true, handedOver)) and accountHold(false, true, true, handedOver, signInShowing) is "never".

Check lawAKindIsTheOwnersUntilHandedOver(signInShowing of boolean) when
  accountHold(false, true, false, false, signInShowing) is "handOver".

Check lawAnotherReasonIsNeverASignInHold(accountSite of boolean, linkedIn of boolean, handedOver of boolean, signInShowing of boolean) when
  accountHold(true, accountSite, linkedIn, handedOver, signInShowing) is "".

Check lawASiteWithNoAccountIsNeverHeldForOne(linkedIn of boolean, handedOver of boolean, signInShowing of boolean) when
  accountHold(false, false, linkedIn, handedOver, signInShowing) is "".

Check lawNoAgentHandsAKindOver(handsOver of boolean) when mayChangeAccounts(false, handsOver) is equal to not(handsOver).
```

### The owner signs in in the workspace's own browser, and no agent types a password or creates an account

Agents read and fill the forms of the kinds handed over in one browser profile that belongs to the
workspace: a folder beside its ledger that only the owner's user account can open, never a browser the owner
uses elsewhere. On such a site an agent follows only the posting's own Apply link, never one to another host
or one of several, and until it submits
clicks nothing there, a cookie banner included. A page that shows a
password field, or asks for nothing but an email or user name, and takes no resume is a sign-in page. Its opening goes to the owner with the site's name and
the command to sign in, which opens that browser at the opening for the owner, at a terminal, and waits until
its window is closed. The window closes at once, with the name of the host, when the link leads to any other
kind of site, and does not open for one already sent or closed. The owner signs in at LinkedIn there too, by naming the site instead of an opening, once
its reading is turned on. The owner then sends the opening back to the queue, where its form is judged afresh; one held
because its kind was not handed over goes back the same way once it is. A site that forgets the owner when
the window closes shows its sign-in page again, and the opening goes to the owner again. A box that creates
an account is never ticked, and a form there that shows a password field at all is the owner's. An opening
held at an account wall before kinds could be handed over is held for a sign-in like any other. Saying it is
done for an opening still in the queue changes nothing but its note.

```rules
Check signInShows(passwordField of boolean, onlyAsksWho of boolean, resumeUpload of boolean) when
  (passwordField or onlyAsksWho) and not(resumeUpload).

Check lawAFormThatTakesAResumeIsNoSignInPage(passwordField of boolean, onlyAsksWho of boolean) when
  not(signInShows(passwordField, onlyAsksWho, true)).

Check canHoldForSignIn(w of Opening) when w.stage is Preparing and not(w.ownerOnly).

Compute holdForSignIn(w of Opening) returning Opening using { copy of w, stage set to ForOwner, claimed set to false, signIn set to true, formless set to false }.

Check canSignedIn(w of Opening) when w.stage is ForOwner and w.signIn and not(w.humanCheck).

Compute signedIn(w of Opening) returning Opening using { copy of w, stage set to Queued, signIn set to false, backed set to false }.

Check alwaysASignInHoldHasNoOtherReason(w of Opening) when
  w.signIn implies (not(w.ownerOnly) and not(w.formless) and not(w.humanCheck)
                    and (w.stage is ForOwner or w.stage is ByOwner or w.stage is Confirmed)).

Check stepASignInHoldIsQueuedOnlyByTheOwner(before of Opening, via of string, after of Opening) when
  (before.stage is ForOwner and before.signIn and after.stage is Queued) implies via is "signedIn".

Value eval_witness_canSignedIn equals (("discover", false, false, true, false), "claim", "holdForSignIn", "signedIn").
```

### The workspace's browser is open in one window or run at a time

Whoever opens it holds it for 15 minutes, renewed at each page a run or a LinkedIn reading opens, on any site,
and each minute a window stays open. Meanwhile, or when that browser cannot start, a sign-in or a LinkedIn
reading is refused, and a run gives its opening back to the queue without counting a failure.

```rules
Check browserMayOpen(holder of string, worker of string, leaseUntil of integer, now of integer) when
  holder is worker or runMayStart(holder, leaseUntil, now).

Check lawAnOpenBrowserIsNeverShared(holder of string, worker of string, leaseUntil of integer, now of integer) when
  (holder is not "" and holder is not worker and now is less than leaseUntil) implies not(browserMayOpen(holder, worker, leaseUntil, now)).
```

### A fact found nowhere in the owner's records is listed and never guessed

The agent answers from what the records hold. Only a missing fact sets the opening aside, in one line,
and the run goes on. An answer added later sends it back. Reading the form settles whether the records
back it: an opening queued without them is backed once they cover every answer the form asks, and one
that was backed is no longer when the form asks for a fact they lack, and is then listed.

```rules
Check canRecordsCoverTheForm(w of Opening) when w.stage is Preparing and not(w.ownerOnly) and not(w.backed).

Compute recordsCoverTheForm(w of Opening) returning Opening using { copy of w, backed set to true }.

Check canFormAsksMore(w of Opening) when w.stage is Preparing and not(w.ownerOnly) and w.backed.

Compute formAsksMore(w of Opening) returning Opening using { copy of w, backed set to false }.

Check canListMissingFact(w of Opening) when w.stage is Preparing and not(w.ownerOnly) and not(w.backed).

Compute listMissingFact(w of Opening) returning Opening using { copy of w, stage set to NeedsAnswers, claimed set to false }.

Check canAnswer(w of Opening) when w.stage is NeedsAnswers.

Compute answer(w of Opening) returning Opening using { copy of w, stage set to Queued, backed set to true }.

Check stepListedOnlyForAMissingFact(before of Opening, via of string, after of Opening) when
  (after.stage is NeedsAnswers and before.stage is not NeedsAnswers) implies not(before.backed).
```

### A prepared application that may not be sent now rests as ready

A dry run ends here, and so does a live run when the switch, a pause, a lockdown, the history or the daily
limit says no.

```rules
Check canRest(w of Opening) when w.stage is Preparing and isPrepared(w) and not(mayBeSentNow(w)).

Compute rest(w of Opening) returning Opening using { copy of w, stage set to Ready, claimed set to false }.
```

### A posting taken off its board, or whose form cannot be read three runs in a row, is closed

A form that cannot be read goes back to the queue with the reason; on the third run in a row it is closed,
and so is an opening whose posting a scheduled reading finds gone. A closed opening is listed with its
reason and no agent takes it up until the owner reopens it.

```rules
Check closesAfterFailures(failures of integer) when failures is at least 3.

Check lawFewerThanThreeFailuresNeverClose(failures of integer) when failures is less than 3 implies not(closesAfterFailures(failures)).

Check canClosePosting(w of Opening) when
  w.stage is Queued or w.stage is Preparing or w.stage is Ready or w.stage is NeedsAnswers or w.stage is Blocked.

Compute closePosting(w of Opening) returning Opening using { copy of w, stage set to Closed, claimed set to false }.

Check canReopenPosting(w of Opening) when w.stage is Closed.

Compute reopenPosting(w of Opening) returning Opening using { copy of w, stage set to Queued }.

Check sometimesClosed(w of Opening) when w.stage is Closed.
```

## Story: Never apply twice

> As a job seeker or freelancer, I want an application that went out, or may have gone out, never to be
> sent again, so that nobody hears from me twice for one opening.

### An application goes out at most once and is on record exactly when it has

An application whose click was made and not settled may have gone out, and counts as sent wherever an
earlier application holds an opening.

```rules
Check mayHaveGoneOut(w of Opening) when w.sent is greater than 0 or w.stage is Uncertain or w.stage is Submitting.

Check alwaysWhatWentOutMayHaveGoneOut(w of Opening) when w.sent is greater than 0 implies mayHaveGoneOut(w).

Check alwaysSentAtMostOnce(w of Opening) when w.sent is at most 1.

Check alwaysOnRecordExactlyWhenSent(w of Opening) when w.sent is (if (isOnRecord(w.stage)) 1 else 0).

Check stepSentNeverGoesBack(before of Opening, after of Opening) when after.sent is at least before.sent.
```

### A possible duplicate is set aside and nothing is typed

The owner's requeue says it is a different opening; nobody asks for it.

```rules
Check canHoldDuplicate(w of Opening) when
  w.stage is Preparing and not(w.ownerOnly) and w.possibleDuplicate and not(w.cleared).

Compute holdDuplicate(w of Opening) returning Opening using { copy of w, stage set to Blocked, claimed set to false }.

Check canRequeue(w of Opening) when w.stage is Blocked.

Compute requeue(w of Opening) returning Opening using { copy of w, stage set to Queued, cleared set to true }.
```

### An earlier application to the same employer holds the opening

An opening is skipped when it was sent or possibly sent before, when the same role was applied for, when
an application to that employer names no role and is recent, or when the employer's limit for 30 days is
reached; an application counts here once it went out or may have. At a staffing agency an application with a
link of its own holds no other posting on the same site (see "Each posting at a staffing agency is its own opening, whatever
its title"). The same role sent or possibly sent
before is already the same opening at any age (see "The same listing from another source is the same
opening"). The owner's clearing covers only applications recorded before it, and lifts a hold for a title only
when the opening cleared had that title.

```rules
Check priorHold(sentBefore of boolean, sameRole of boolean, recentWithoutRole of boolean, employerCount of integer,
                   employerLimit of integer, recordedAfterClearing of boolean, clearing of boolean) when
  sentBefore or ((sameRole or recentWithoutRole or employerCount is at least employerLimit)
                 and (not(clearing) or recordedAfterClearing)).

Check lawWhatWentOutIsNeverCleared(sameRole of boolean, recentWithoutRole of boolean, employerCount of integer,
                                      employerLimit of integer, recordedAfterClearing of boolean, clearing of boolean) when
  priorHold(true, sameRole, recentWithoutRole, employerCount, employerLimit, recordedAfterClearing, clearing).

Check lawALaterApplicationHoldsAgain(employerCount of integer, employerLimit of integer) when
  priorHold(false, true, false, employerCount, employerLimit, true, true).
```

### A click with no answer from the site waits for the owner and is never retried

```rules
Check stepUncertainIsNeverRetriedByAnAgent(before of Opening, via of string, after of Opening) when
  before.stage is Uncertain implies
    (after.stage is Uncertain or via is "ownerSaysItWentThrough" or via is "ownerSaysItDidNot").
```

## Story: Record applications made elsewhere

> As a job seeker or freelancer, I want an application I made by hand, or that a browser session made for
> me, on record at once, so that duplicate protection never waits for a spreadsheet.

### Reporting an application puts it on record and ends an agent's work on it

One that an agent is clicking, or that may already have gone out, is already counted.

```rules
Check canReportExternal(w of Opening) when
  w.stage is Queued or w.stage is Preparing or w.stage is Ready or w.stage is NeedsAnswers
  or w.stage is Blocked or w.stage is ForOwner or w.stage is Closed.

Compute reportExternal(w of Opening) returning Opening using { copy of w, stage set to ByOwner, claimed set to false, sent set to w.sent plus 1 }.
```

### Earlier applications reach the ledger from any reading of them, and a ledger without them holds sends

```rules
Check canImportHistory(w of Opening) when not(w.history).

Compute importHistory(w of Opening) returning Opening using { copy of w, history set to true }.

Check sometimesHeldByAnEmptyLedger(w of Opening) when w.stage is Ready and w.live and not(w.history).
```

### A job seeker with no earlier applications says so instead of inventing one

The owner declares it in words, as the live switch is turned on, and the ledger then holds sends no longer
for want of history, with no application put on record.

```rules
Check canDeclareNoHistory(w of Opening) when not(w.history).

Compute declareNoHistory(w of Opening) returning Opening using { copy of w, history set to true }.
```

## Story: Submit only when everything allows it

> As a job seeker or freelancer, I want an agent to click submit only when the live switch is on, nothing
> is paused, the ledger knows my history, every answer is backed and the day's limit is not reached.

### The switches are the owner's

```rules
Check canTurnLiveOn(w of Opening) when not(w.live).
Compute turnLiveOn(w of Opening) returning Opening using { copy of w, live set to true }.

Check canTurnLiveOff(w of Opening) when w.live.
Compute turnLiveOff(w of Opening) returning Opening using { copy of w, live set to false }.

Check canPauseQueue(w of Opening) when not(w.paused).
Compute pauseQueue(w of Opening) returning Opening using { copy of w, paused set to true }.

Check canResumeQueue(w of Opening) when w.paused.
Compute resumeQueue(w of Opening) returning Opening using { copy of w, paused set to false }.
```

### A workspace lockdown or a paused product stops every claim and click

Every claim and every click reads it again, so a lockdown in the middle of a run leaves what was being
prepared ready, and a scheduled tick does nothing while it holds.

```rules
Check canWorkspaceStops(w of Opening) when w.operational.

Compute workspaceStops(w of Opening) returning Opening using { copy of w, operational set to false }.

Check canWorkspaceResumes(w of Opening) when not(w.operational).

Compute workspaceResumes(w of Opening) returning Opening using { copy of w, operational set to true }.

Check lawAStoppedWorkspaceNeverClicks(w of Opening) when not(w.operational) implies not(mayBeSentNow(w)).
```

### The click is made only on a prepared application that may be sent now, and nothing else is asked

There is no per-application approval: the live switch is the owner's approval. The form is filled while
the opening is still being prepared, and the click is decided after the fill, so a pause, the live switch
turned off or a lockdown during the fill stops the click; a fill that does not keep its values, a form
that refuses itself or a wall found before the click sends nothing and counts nothing.

```rules
Check canClickSubmit(w of Opening) when w.stage is Preparing and isPrepared(w) and mayBeSentNow(w).

Compute clickSubmit(w of Opening) returning Opening using
  { copy of w, stage set to Submitting, clicks set to w.clicks plus 1, countedToday set to w.countedToday plus 1, clickedToday set to true }.

Check stepAClickNeedsEverything(before of Opening, via of string, after of Opening) when
  via is "clickSubmit" implies
    (before.operational and before.live and not(before.paused) and before.history and before.backed and not(before.ownerOnly)
     and (not(before.possibleDuplicate) or before.cleared) and before.countedToday is less than before.limit).

Check stepOnlyTheClickAddsAClick(before of Opening, via of string, after of Opening) when
  after.clicks is before.clicks or (via is "clickSubmit" and after.clicks is before.clicks plus 1).

Check lawNothingElseIsAskedBeforeTheClick(w of Opening) when
  (w.stage is Preparing and w.operational and w.live and not(w.paused) and w.history and w.backed and not(w.ownerOnly)
   and (not(w.possibleDuplicate) or w.cleared) and w.countedToday is less than w.limit) implies canClickSubmit(w).
```

### No more sends count toward a day than its limit, and the count starts again at midnight

The owner sets the limit, from what was already sent today up to 200; to stop sooner the owner pauses.
Midnight is the owner's, in the time zone of the owner's schedule, and every command reads the day afresh,
so a new day's count starts at zero before anything is asked of it. A day starts only when the owner's date
moves forward: changing the schedule's time zone so the date reads earlier keeps the day and its count.

```rules
Value limitValues equals Set(0, 1, 2, 3).

Check canSetLimit(w of Opening, limit of integer) when limit is at least w.countedToday and limit is at most 200 and limit is not w.limit.

Compute setLimit(w of Opening, limit of integer) returning Opening using { copy of w, limit set to limit }.

Check alwaysWithinTheDailyLimit(w of Opening) when 0 is at most w.countedToday and w.countedToday is at most w.limit.

Check canNewDay(w of Opening) when w.countedToday is greater than 0.

Compute newDay(w of Opening) returning Opening using { copy of w, countedToday set to 0, clickedToday set to false }.

Check dayStarts(lastDay of integer, today of integer) when today is greater than lastDay.

Check lawAnEarlierDateNeverStartsADay(lastDay of integer, today of integer) when today is at most lastDay implies not(dayStarts(lastDay, today)).

Check alwaysATodaysClickIsCounted(w of Opening) when w.clickedToday implies w.countedToday is greater than 0.

Check sometimesSentOnAnEarlierDay(w of Opening) when w.stage is Submitted and w.clicks is greater than 0 and w.countedToday is 0.

Value eval_witness_sometimesSentOnAnEarlierDay equals
  (("discover", false, false, true, false), "turnLiveOn", "importHistory", "claim", "clickSubmit", "siteConfirms", "newDay").
```

### Only the site's confirmation makes it submitted, and the other side's word is a further step

The outcome is read from the page: confirmation wording or a confirmation address, a captcha, an emailed
code, validation errors on the same page, which fail, or nothing within 45 seconds, which is uncertain.
A failed click may still have gone out, so it is uncertain too and the owner settles it. A confirmation
by mail, an interview, an assessment, an offer or a hire is the other side's word: it confirms an
application that can still move, and puts one not yet on record on record, since the other side has
seen it; one that cannot move keeps it as the outcome (see the inbox rule). A rejection is the other
side's word as well, but it is kept as the outcome and confirms nothing. The confirmation sentence, the
page the click ended on and the answers filled, never a password, are kept with the application and
shown in its status and the tracker.

```rules
Compute submitOutcome(confirmed of boolean, captcha of boolean, code of boolean, invalid of boolean) returning string using
  if (captcha) "challenge" else if (code) "challenge" else if (confirmed) "submitted"
  else if (invalid) "failed" else "uncertain".

Check lawNoConfirmationIsNeverSubmitted(captcha of boolean, code of boolean, invalid of boolean) when
  submitOutcome(false, captcha, code, invalid) is not "submitted".

Compute outcomeEvent(read of string) returning string using
  if (read is "submitted") "siteConfirms" else if (read is "challenge") "siteChallenges" else "siteStaysSilent".

Check lawAFailedOrSilentClickIsUncertain(invalid of boolean) when
  outcomeEvent(submitOutcome(false, false, false, invalid)) is "siteStaysSilent".

Check canSiteConfirms(w of Opening) when w.stage is Submitting.

Compute siteConfirms(w of Opening) returning Opening using { copy of w, stage set to Submitted, claimed set to false, sent set to w.sent plus 1 }.

Check canEmployerConfirms(w of Opening) when w.stage is Submitted or w.stage is ByOwner or canReportExternal(w).

Compute employerConfirms(w of Opening) returning Opening using
  { copy of w, stage set to Confirmed, claimed set to false, sent set to if (isOnRecord(w.stage)) w.sent else w.sent plus 1 }.

Check sometimesSubmittedByAnAgent(w of Opening) when w.stage is Submitted and w.clicks is greater than 0.

Check sometimesEmployerConfirmed(w of Opening) when w.stage is Confirmed.
```

### A site's human check goes to the owner and the click does not count for the day

Three emailed codes from one site within the owner's day send every later form on that site to the owner. Only
the owner, or the other side's word that the owner sent it, moves an opening held for the owner, except
one held only for want of a form that never met a human check: it goes back to the queue, its answers to be judged again, when the employer's own form is
found. The owner sends one held only for a sign-in back to the queue, its answers to be judged again.

```rules
Check siteNeedsOwner(codesToday of integer) when codesToday is at least 3.

Check canSiteChallenges(w of Opening) when w.stage is Submitting.

Compute siteChallenges(w of Opening) returning Opening using
  { copy of w, stage set to ForOwner, claimed set to false, humanCheck set to true, formless set to false, clickedToday set to false,
    countedToday set to if (w.clickedToday and w.countedToday is greater than 0) w.countedToday minus 1 else w.countedToday }.

Check alwaysAHumanCheckNeverReturnsToAnAgent(w of Opening) when
  w.humanCheck implies (w.stage is ForOwner or w.stage is ByOwner or w.stage is Confirmed).

Check stepForOwnerIsMovedOnlyByTheOwner(before of Opening, via of string, after of Opening) when
  before.stage is ForOwner implies
    (after.stage is ForOwner or via is "finishByHand" or via is "reportExternal" or via is "employerConfirms"
     or (via is "findEmployerForm" and before.formless and not(before.humanCheck)
         and after.stage is Queued and not(after.backed))
     or (via is "signedIn" and before.signIn and not(before.humanCheck)
         and after.stage is Queued and not(after.backed))).

Check canFinishByHand(w of Opening) when w.stage is ForOwner.

Compute finishByHand(w of Opening) returning Opening using { copy of w, stage set to ByOwner, sent set to w.sent plus 1 }.

Check sometimesFinishedByHandAfterAHumanCheck(w of Opening) when w.stage is ByOwner and w.humanCheck.

Value eval_witness_sometimesFinishedByHandAfterAHumanCheck equals
  (("discover", false, false, true, false), "turnLiveOn", "importHistory", "claim", "clickSubmit", "siteChallenges", "finishByHand").
```

### A run that stops gives its opening back unless the click was under way, and the owner settles an uncertain click

A click the owner says did not go out is taken off today's count only when it was made today.

```rules
Check canSiteStaysSilent(w of Opening) when w.stage is Submitting.

Compute siteStaysSilent(w of Opening) returning Opening using { copy of w, stage set to Uncertain, claimed set to false }.

Check canProcessStops(w of Opening) when w.stage is Preparing or w.stage is Submitting.

Compute processStops(w of Opening) returning Opening using
  { copy of w, stage set to if (w.stage is Submitting) Uncertain else Queued, claimed set to false }.

Check canOwnerSaysItWentThrough(w of Opening) when w.stage is Uncertain.

Compute ownerSaysItWentThrough(w of Opening) returning Opening using { copy of w, stage set to Submitted, sent set to w.sent plus 1 }.

Check canOwnerSaysItDidNot(w of Opening) when w.stage is Uncertain.

Compute ownerSaysItDidNot(w of Opening) returning Opening using
  { copy of w, stage set to Queued, clickedToday set to false,
    countedToday set to if (w.clickedToday and w.countedToday is greater than 0) w.countedToday minus 1 else w.countedToday }.

Check sometimesUncertain(w of Opening) when w.stage is Uncertain.

Check sometimesQueuedAgainAfterAClick(w of Opening) when w.stage is Queued and w.clicks is greater than 0.

Value eval_witness_sometimesQueuedAgainAfterAClick equals
  (("discover", false, false, true, false), "turnLiveOn", "importHistory", "claim", "clickSubmit", "siteStaysSilent", "ownerSaysItDidNot").
```

### A send given back never lowers another day's count

```rules
Check stepARefundIsOnlyForTodaysClick(before of Opening, via of string, after of Opening) when
  (after.countedToday is less than before.countedToday and via is not "newDay") implies before.clickedToday.
```

### Each application shows the furthest it reached, and an attempt never reads as sent

```rules
Choice Reach is one of Discovered or Prepared or Attempted or Sent or OtherSideConfirmed.

Compute reachOf(w of Opening) returning Reach using
  if (w.stage is Confirmed) OtherSideConfirmed
  else if (w.stage is Submitted or w.stage is ByOwner) Sent
  else if (w.clicks is greater than 0 or w.stage is Submitting or w.stage is Uncertain) Attempted
  else if (w.stage is Ready) Prepared
  else Discovered.

Check alwaysAttemptedIsNotSubmitted(w of Opening) when
  (reachOf(w) is Sent or reachOf(w) is OtherSideConfirmed) is (w.sent is 1).

Check sometimesAttemptedAndNotSent(w of Opening) when reachOf(w) is Attempted and w.sent is 0.
```

### The exported tracker lists every opening and imports back as exactly the applications on record

A row of the export shows the employer, role, link, source, stage, reach, when and by whom it was sent,
the other side's word and the site's confirmation. Read back as history, a row counts as an earlier application only when its reach
says it went out; a file without a reach column is all earlier applications.

```rules
Check reimportedAsSent(r of Reach) when r is Sent or r is OtherSideConfirmed.

Check lawATrackerRowImportsExactlyWhenOnRecord(w of Opening) when
  reimportedAsSent(reachOf(w)) is isOnRecord(w.stage).
```

## Story: Answer a form from the owner's records

> As a job seeker or freelancer, I want every field answered from my own records, never from a guess or
> from someone else's answers, so that what goes out is true.

### An answer fills a field only from an exact match that its tier agrees on

Answers are scoped to one opening, one employer, one search profile, one resume family, one region or
everything, most specific first. The search profile is the one the opening was queued for; its resume
family and region come from that profile's entry in the owner's records, the region otherwise being where
the owner lives, and the resume sent is the family's. The owner's setup answers are the everything tier.
Within the most specific tier that has one, every applicable answer must agree. An exact match scores
10000 basis points and a pattern 9000; a fuzzy match below that is only a suggestion. Anything else is
asked of the owner once.

```rules
Compute answerAction(found of boolean, tierAgrees of boolean, matchBps of integer) returning string using
  if (not(found)) "ask" else if (not(tierAgrees)) "ask" else if (matchBps is at least 9000) "fill" else "suggest".

Check lawAFuzzyMatchNeverFills(tierAgrees of boolean, matchBps of integer) when
  matchBps is less than 9000 implies answerAction(true, tierAgrees, matchBps) is not "fill".

Check lawDisagreementIsAsked(matchBps of integer) when answerAction(true, false, matchBps) is "ask".
```

### Negated or reversed wording is inverted or asked, never answered as written

A question about work authorization, sponsorship, citizenship, age, relocation, pay, agreements or other
eligibility facts is answered only when its wording is recognized; "Will you NOT require sponsorship?"
inverts the owner's answer. Work authorization, sponsorship and citizenship are facts about one country
each: a question is answered only from the owner's answer for the one chosen country it names,
nationalities included, or, when it names none, for the one country the owner chose to work in. It is
asked otherwise, and whenever it could name a place the owner gave no answer for or speaks of another,
dual or additional country or citizenship: "Do you have dual citizenship?" and "Are you a citizen of a
country other than the United States?" are asked (see the setup rule on the country an eligibility
answer is about).

```rules
Compute wordedAnswer(recognized of boolean, negated of boolean, answer of boolean) returning string using
  if (not(recognized)) "ask" else if (negated is answer) "no" else "yes".

Check lawUnrecognizedWordingIsAsked(negated of boolean, answer of boolean) when
  wordedAnswer(false, negated, answer) is "ask".
```

### A consent box is ticked only when the form needs it, and marketing is always No

A box that certifies the application is true, acknowledges a notice or agrees to the terms a form needs
is ticked only from the owner's standing yes; without it the box waits for the owner and the form is not
sent. Optional texts follow the owner's answer. Marketing email and account creation are never ticked.

```rules
Check consentTicked(required of boolean, marketing of boolean, accountCreation of boolean, standing of boolean, ownerYes of boolean) when
  not(marketing) and not(accountCreation) and (if (required) standing else ownerYes).

Check lawMarketingIsNeverTicked(required of boolean, accountCreation of boolean, standing of boolean, ownerYes of boolean) when
  not(consentTicked(required, true, accountCreation, standing, ownerYes)).

Check lawARequiredBoxWaitsForTheStandingYes(marketing of boolean, accountCreation of boolean, ownerYes of boolean) when
  not(consentTicked(true, marketing, accountCreation, false, ownerYes)).
```

### An option is chosen only by a clear match

```rules
Check optionChosen(bestBps of integer, secondBps of integer) when bestBps is at least 9000 and bestBps minus secondBps is at least 800.

Check lawACloseSecondIsAsked(bestBps of integer, secondBps of integer) when
  bestBps minus secondBps is less than 800 implies not(optionChosen(bestBps, secondBps)).
```

### Pay is quoted from the posted range by the owner's strategy and never below the floor

A prior quote to the same employer wins: one the owner recorded, or one an application carried that the
agent sent. Otherwise the posting's own range, kept when it was queued, gives its lowest figure by
default, its middle or its top as the owner chose, raised to the confirmed floor. A posted maximum below
the floor skips the opening. Without a range a question naming no unit is quoted in the unit of the one
floor the owner set, and without a range or a floor the pay is asked.

```rules
Compute postedPay(strategy of string, low of integer, high of integer) returning integer using
  if (strategy is "highest") high else if (strategy is "middle") (low plus high) divided by 2 else low.

Compute payQuote(strategy of string, low of integer, high of integer, floor of integer, prior of integer) returning integer using
  if (prior is greater than 0) prior
  else if (postedPay(strategy, low, high) is less than floor) floor
  else postedPay(strategy, low, high).

Check paySkips(high of integer, floor of integer) when high is greater than 0 and floor is greater than 0 and high is less than floor.

Check lawNeverBelowTheFloor(strategy of string, low of integer, high of integer, floor of integer) when
  payQuote(strategy, low, high, floor, 0) is at least floor.

Check lawAPriorQuoteWins(strategy of string, low of integer, high of integer, floor of integer, prior of integer) when
  prior is greater than 0 implies payQuote(strategy, low, high, floor, prior) is prior.
```

### An employer the owner never applies to, or a posting that pays below the floor, is turned away

An employer on the owner's list of companies never to apply to, or a posting whose posted maximum is below
the owner's floor with no prior quote to that employer, is not queued.

```rules
Check turnedAway(avoided of boolean, high of integer, floor of integer) when avoided or paySkips(high, floor).

Check lawAnAvoidedEmployerIsTurnedAway(high of integer, floor of integer) when turnedAway(true, high, floor).

Check lawAPostingBelowTheFloorIsTurnedAway(high of integer, floor of integer) when
  paySkips(high, floor) implies turnedAway(false, high, floor).
```

### A legal agreement is accepted only in the version shown, and what was sent keeps its identity

A tick needs the owner's consent to that agreement's current version; a new version needs fresh consent.
An update to the owner's records changes what is sent from now on and never what was sent.

```rules
Check agreementTickable(shownVersion of integer, consentedVersion of integer) when
  shownVersion is greater than 0 and consentedVersion is shownVersion.

Check lawANewVersionNeedsFreshConsent(shownVersion of integer, consentedVersion of integer) when
  shownVersion is greater than consentedVersion implies not(agreementTickable(shownVersion, consentedVersion)).

Compute sentIdentity(sent of boolean, sentVersion of integer, currentVersion of integer) returning integer using if (sent) sentVersion else currentVersion.

Check lawWhatWasSentKeepsItsIdentity(sentVersion of integer, currentVersion of integer) when
  sentIdentity(true, sentVersion, currentVersion) is sentVersion.
```

### A drafted answer, letter or reply is used only once the owner approves exactly that text

An agent may draft the answer to an open question, a cover letter for one opening, or a reply to an
employer's mail about one opening. The owner approves the version they read, at a terminal; a later edit
is a new version that needs fresh approval, and until then the last approved text stands. An approved
answer joins the owner's answers with its question's scope, which the draft shows. An approved letter
replaces the standard one for its opening only, and neither may still hold a bracketed blank. An approved
reply is handed to the owner to send: nothing here sends it.

Only free text is drafted. Eligibility, pay, contact details, signatures, equal-opportunity questions,
counts, dates and plain yes or no answers are facts that only the owner gives.

```rules
Check draftable(freeText of boolean, ownersFact of boolean) when freeText and not(ownersFact).

Check draftApproved(owner of boolean, readVersion of integer, currentVersion of integer) when
  owner and readVersion is greater than 0 and readVersion is currentVersion.

Check draftWaits(currentVersion of integer, approvedVersion of integer) when currentVersion is greater than approvedVersion.

Check lawAnOwnersFactIsNeverDrafted(freeText of boolean) when not(draftable(freeText, true)).

Check lawNoAgentApprovesADraft(readVersion of integer, currentVersion of integer) when
  not(draftApproved(false, readVersion, currentVersion)).

Check lawAnEditedDraftNeedsFreshApproval(owner of boolean, readVersion of integer, currentVersion of integer) when
  readVersion is less than currentVersion implies
    (not(draftApproved(owner, readVersion, currentVersion)) and draftWaits(currentVersion, readVersion)).
```

### A rehearsal never sends to a real site

A submit click on a real site needs the live workspace; a simulated one fills a local look-alike form.

```rules
Check realSiteClickAllowed(simulated of boolean, live of boolean) when not(simulated) and live.

Check lawARehearsalNeverSends(live of boolean) when not(realSiteClickAllowed(true, live)).
```

### A reply in the inbox moves only the application it names

Mail counts only when it comes from an application system or its subject speaks of an application, an
interview, a role, a position or an opportunity; then it is a confirmation, a rejection, an interview or
an assessment. Its score for an application: the employer named in whole words (3), the role named (2),
the address applied with (1), an application sent or uncertain (1). It matches one sent or uncertain
when it scores at least 3, and any other only when both its employer and its role are named. Mail that
names the employer of any application matches only an application of an employer it names, and of
those the one with the highest score.

Every reply from the other side shows the application went out, so an opening not yet on record goes on
record and is never applied to again: a rejection only puts it on record, any other reply confirms it. Where
that opening is an agency's posting that no agent sent, an application of its own goes on record instead
(see "Each posting at a staffing agency is its own opening, whatever its title").
An opening that cannot move, such as an uncertain click the owner settles, keeps the reply as its
outcome. The owner telling of a reply does exactly what the same reply by mail does.

```rules
Check mailCounts(fromApplicationSystem of boolean, subjectAboutAnApplication of boolean) when
  fromApplicationSystem or subjectAboutAnApplication.

Compute mailScore(employer of boolean, role of boolean, address of boolean, sentOrUncertain of boolean) returning integer using
  (if (employer) 3 else 0) plus (if (role) 2 else 0) plus (if (address) 1 else 0) plus (if (sentOrUncertain) 1 else 0).

Check mailMatches(employer of boolean, role of boolean, address of boolean, sentOrUncertain of boolean) when
  mailScore(employer, role, address, sentOrUncertain) is at least (if (sentOrUncertain) 3 else 5).

Check lawARoleAloneNeverMatches(address of boolean) when not(mailMatches(false, true, false, false)).

Check lawAnOpeningNotSentNeedsItsEmployerAndRole(employer of boolean, role of boolean, address of boolean) when
  mailMatches(employer, role, address, false) implies (employer and role).

Check mailMatchesAmong(employer of boolean, role of boolean, address of boolean, sentOrUncertain of boolean, someEmployerNamed of boolean) when
  mailMatches(employer, role, address, sentOrUncertain) and (employer or not(someEmployerNamed)).

Check lawMailNamingAnEmployerNeverMatchesAnother(role of boolean, address of boolean, sentOrUncertain of boolean) when
  not(mailMatchesAmong(false, role, address, sentOrUncertain, true)).

Compute replyAction(w of Opening, rejection of boolean) returning string using
  if (not(rejection) and canEmployerConfirms(w)) "employerConfirms"
  else if (canReportExternal(w)) "reportExternal"
  else "keep".

Check lawEveryReplyPutsAnOpeningOnRecord(w of Opening, rejection of boolean) when
  canReportExternal(w) implies replyAction(w, rejection) is not "keep".

Check lawARejectionNeverConfirms(w of Opening) when replyAction(w, true) is not "employerConfirms".
```

## Story: Run on the owner's schedule

> As a job seeker or freelancer, I want the agents to look for openings and work them only on the days and
> hours I choose, so that a run never surprises me and never repeats within the interval I set.

### A scheduled run is due only on an allowed day, inside the owner's hours and once its interval has passed

Days and hours are read in the owner's time zone. A tick that is not due changes nothing; a tick that is
due records when it ran before anything else, so a second tick within the interval waits.

```rules
Compute scheduleWait(days of Set[integer], day of integer, fromHour of integer, toHour of integer, hour of integer,
                      everyMinutes of integer, ranBefore of boolean, minutesSince of integer) returning string using
  if (not(days.contains(day))) "day"
  else if (hour is less than fromHour or hour is at least toHour) "hours"
  else if (ranBefore and minutesSince is less than everyMinutes) "interval"
  else "".

Check scheduleDue(days of Set[integer], day of integer, fromHour of integer, toHour of integer, hour of integer,
                     everyMinutes of integer, ranBefore of boolean, minutesSince of integer) when
  scheduleWait(days, day, fromHour, toHour, hour, everyMinutes, ranBefore, minutesSince) is "".

Check lawNothingIsDueWithNoDays(day of integer, fromHour of integer, toHour of integer, hour of integer,
                                   everyMinutes of integer, ranBefore of boolean, minutesSince of integer) when
  not(scheduleDue(Set(), day, fromHour, toHour, hour, everyMinutes, ranBefore, minutesSince)).

Check lawNothingIsDueOutsideTheHours(days of Set[integer], day of integer, fromHour of integer, toHour of integer, hour of integer,
                                        everyMinutes of integer, ranBefore of boolean, minutesSince of integer) when
  (hour is less than fromHour or hour is at least toHour) implies
    not(scheduleDue(days, day, fromHour, toHour, hour, everyMinutes, ranBefore, minutesSince)).

Check lawASecondTickWithinTheIntervalWaits(days of Set[integer], day of integer, fromHour of integer, toHour of integer, hour of integer,
                                              everyMinutes of integer, minutesSince of integer) when
  minutesSince is less than everyMinutes implies
    not(scheduleDue(days, day, fromHour, toHour, hour, everyMinutes, true, minutesSince)).

Check lawAnAllowedHourIsDueOnceTheIntervalPassed(days of Set[integer], day of integer, fromHour of integer, toHour of integer, hour of integer,
                                                    everyMinutes of integer, ranBefore of boolean, minutesSince of integer) when
  (days.contains(day) and fromHour is at most hour and hour is less than toHour and (not(ranBefore) or minutesSince is at least everyMinutes))
    implies scheduleDue(days, day, fromHour, toHour, hour, everyMinutes, ranBefore, minutesSince).
```

### A scheduled run queues each new posting like any other opening and then works the queue once

Each source is read as `openings` reads it, and each posting is added as one listing, so the same opening
and relevance rules apply. With wanted titles the minimum is at least the title's share, so the posting's
title must name one of them: a role naming none is skipped whatever its description says. A description
that names one adds the description's share, which counts only once the owner sets a minimum above the
title's share. With no wanted titles every posting scores in full; nothing is compared with a resume. A
source that cannot be read or a posting whose form cannot be read is reported, and the tick still reads the
rest and works the queue. In a simulated workspace each form is the openings emulator's local look-alike
of the posting's page.

```rules
Compute wantedBps(wanted of boolean, named of boolean) returning integer using if (named or not(wanted)) 10000 else 0.

Compute scheduledMinimum(wanted of boolean, minimum of integer) returning integer using if (wanted and minimum is less than 5500) 5500 else minimum.

Check lawWithoutWantedTitlesEveryPostingScoresInFull(named of boolean) when wantedBps(false, named) is 10000.

Check lawARoleNamingNoWantedTitleIsSkipped(descriptionBps of integer, minimum of integer, ageDays of integer) when
  descriptionBps is at most 10000 implies
    not(worthQueueing(relevanceBps(wantedBps(true, false), descriptionBps, 0, false), scheduledMinimum(true, minimum), ageDays)).
```
