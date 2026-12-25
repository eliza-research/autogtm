# App

The app in `apps/app`, the prototype in `prototype/index.html` and the files that `gtm demo` writes
share one workspace. Its overview lists five products. Field Notes links to a dashboard, growth,
research, buyers and drafts. Paper Trail links to roles. The other three products appear only
in the overview.

`productValues` supplies sample names for model exploration. The app gets its links from the pages
available in the workspace and remembers the last page. The standalone HTML files use ordinary links.

`pnpm console` opens the operator console over one local ledger, real or simulated. It has four screens: Today,
Project, Inbox and Setup. It records reviews and holds. It never sends, posts or signs in; a person does the last
click on every real site. The screens read the ledger again when a person opens one, comes back to the window or is
refused, so a stop made in another window shows. Stopping, pausing and lifting each take one question. The ledger keeps a
standard reason with the person's name, and the answer comes as soon as it is saved.

## Story: Browse the workspace

> As an operator, I want to open any product's pages from the workspace overview and return to it.

### The app shows the overview or one of a product's pages

It opens on the overview, and a reload shows the page it showed last, or the overview if that page is gone.
A product with several pages links them as tabs on each of its pages; `open` names the page, and a product's
first page carries the product's own name.

```rules
Record View has open of string.
Record Moved has state of View, out of List[string].

Value initial of View equals { open set to "" }.
Value productValues equals Set("", "field-notes", "summit-compute").
```

### A product opens only when it is named and not already shown

```rules
Check canOpen(v of View, product of string) when product is not "" and product is not v.open.

Compute open(v of View, product of string) returning Moved using { state set to { open set to product }, out set to List(product) }.
```

### The overview returns only from a product

```rules
Check canHome(v of View) when v.open is not "".

Compute home(v of View) returning Moved using { state set to { open set to "" }, out set to List("") }.
```

### Every step shows another page

```rules
Check stepShowsAnotherPage(before of View, after of View) when after.open is not before.open.
```

### Every step announces the page it shows, once

```rules
Check stepAnnouncesThePage(before of View, after of View, out of List[string]) when out is List(after.open).
```

### Opening shows the product given

```rules
Check lawOpensTheProductGiven(v of View, product of string) when open(v, product).state.open is product.
```

### The app can show a product

```rules
Check sometimesProductShown(v of View) when v.open is not "".
```

## Story: See what every project needs today

> As an operator, I want one row for each project with its next step, so that I open the one that needs me first.

### A project asks for a person while anything waits

Each project appears once with its name, what waits and, when nothing else says it, one plain sentence. The sentence
opens the step where that work happens, and so does the project's name. Work is counted
in four groups: messages that may have been sent, replies to answer, messages to approve and messages to send by hand. A
message that may have been sent is never counted as one to send. A public comment that waits counts as a reply. Each
number is the size of the same group in the inbox. An account that a person last saved as signed out is named too.
Someone who asked to stop and is not on the stop list yet is always mentioned, whatever else waits. The sentence opens the
Reply list when that person waits there. For anyone else the console has no button, so the sentence says to ask an agent, and
the project waits for a person and ranks like one with a reply. The number of replies stays the same. A reply that nobody checked may be a request to stop, and the sentence says so. Message
text and money stay inside the project.

```rules
Compute waiting(unsure of integer, replies of integer, approvals of integer, clicks of integer) returning integer using unsure plus replies plus approvals plus clicks.

Check needsPerson(unsure of integer, replies of integer, approvals of integer, clicks of integer) when waiting(unsure, replies, approvals, clicks) is greater than 0.

Check lawOneReplyNeedsAPerson(unsure of integer, replies of integer, approvals of integer, clicks of integer) when
  (replies is greater than 0 and unsure is at least 0 and approvals is at least 0 and clicks is at least 0) implies needsPerson(unsure, replies, approvals, clicks).

Check lawAnUncertainSendNeedsAPerson(unsure of integer, replies of integer, approvals of integer, clicks of integer) when
  (unsure is greater than 0 and replies is at least 0 and approvals is at least 0 and clicks is at least 0) implies needsPerson(unsure, replies, approvals, clicks).

Compute answersOwed(replies of integer, stopsElsewhere of integer) returning integer using replies plus stopsElsewhere.

Check lawAnUnsavedStopNeedsAPerson(unsure of integer, replies of integer, stopsElsewhere of integer, approvals of integer, clicks of integer) when
  (stopsElsewhere is greater than 0 and unsure is at least 0 and replies is at least 0 and approvals is at least 0 and clicks is at least 0) implies
  needsPerson(unsure, answersOwed(replies, stopsElsewhere), approvals, clicks).
```

### The project that needs a person first is on top

A project that cannot be read comes first. Then come projects with a message that may have been sent, a reply, an
approval, a message to send by hand, projects with nothing waiting and last the paused ones with nothing waiting. The
engine's ranking breaks ties. It is read again at most every ten minutes, and when it fails the projects keep a plain
order, so one bad project never hides the others.

```rules
Compute projectPlace(unreadable of boolean, paused of boolean, unsure of integer, replies of integer, approvals of integer, clicks of integer) returning integer using
  if (unreadable) 0
  else if (unsure is greater than 0) 1
  else if (replies is greater than 0) 2
  else if (approvals is greater than 0) 3
  else if (clicks is greater than 0) 4
  else if (paused) 6 else 5.

Check lawWorkComesBeforeAnIdlePause(paused of boolean, unsure of integer, replies of integer, approvals of integer, clicks of integer) when
  (unsure is greater than 0 or replies is greater than 0 or approvals is greater than 0 or clicks is greater than 0) implies
  projectPlace(false, paused, unsure, replies, approvals, clicks) is less than projectPlace(false, true, 0, 0, 0, 0).
```

## Story: Work one project from research to results

> As an operator, I want to see one project's segments, companies, people, warm-up, email and results in order,
> so that I can fix whatever holds it back.

### A hold still lets a person pull back

A paused or locked project refuses new work. Disabling a segment, setting a company aside and recording a next step stay open.
A shared copy of a project records nothing.

```rules
Check reviewOpen(observer of boolean, held of boolean, pullsBack of boolean) when not(observer) and (pullsBack or not(held)).

Check lawASharedCopyRecordsNothing(held of boolean, pullsBack of boolean) when not(reviewOpen(true, held, pullsBack)).

Check lawAHoldStopsNewWork(observer of boolean) when not(reviewOpen(observer, true, false)).
```

### Six steps lead from a segment to a result

The strip reads Segments, Companies, People, Warm up, Email, Results. Warm-up is optional. Every person and company
shows one short status, and the opened row gives the full reason and the next possible time when the engine knows it. A
company shows the status of the person there who is furthest along. Someone who waits for a colleague's message, reply
or next step names that colleague. A person nobody has worked on yet shows no status. People who need something come
first, and people who must not be contacted come last. A stop or a pause is said once at the top and changes no status.

```rules
Check isSection(section of string) when
  section is "segments" or section is "companies" or section is "people" or section is "warm-up" or section is "email" or section is "results".
```

## Story: Approve messages and answer replies

> As an operator, I want to read the exact message before I approve it and to answer every reply, so that nobody
> gets a message I did not see and no reply is forgotten.

### Approval covers the text on the screen

A person gives their name once and every decision carries it. The name is self-declared and kept in a short form, so
Maya Lopez is saved as maya-lopez. Approving needs that name,
a message that is still waiting, no hold, and the same subject and text that the ledger has now.

```rules
Check approvalReady(named of boolean, waits of boolean, held of boolean, same of boolean) when named and waits and same and not(held).

Check lawChangedTextIsNeverApproved(named of boolean, waits of boolean, held of boolean) when not(approvalReady(named, waits, held, false)).

Check lawNobodyApprovesUnnamed(waits of boolean, held of boolean, same of boolean) when not(approvalReady(false, waits, held, same)).
```

### Each message sits in one list

The inbox has two pages: To do and Sent. To do groups what waits under Check first, Reply, Approve and Send by hand, and
leaves out a heading with nothing under it. A message that may have been sent is always under Check first and never among
the ones to send. A held message stays in its group and shows why: one still to approve stays under Approve, and an
approved one stays under Send by hand. A hold on a whole project is said once above the list, and a message's own reason
comes before it. Replies are listed oldest first. A stop request that nobody confirmed stays under Reply until that person
is on the stop list. When the console has no button for that person, an empty list says to ask an agent instead of saying
that nothing waits. An approved public reply moves to Send by hand, so approving it needs an account on that channel. A
sent message shows its day and its proof.

```rules
Compute inboxList(draft of string, approved of boolean, unsure of boolean) returning string using
  if (unsure) "check"
  else if (draft is "sent") "sent"
  else if (approved or draft is "ready-to-click") "click" else "approve".

Check lawAnUncertainSendIsCheckedFirst(draft of string, approved of boolean) when inboxList(draft, approved, true) is "check".

Check lawAHeldMessageStaysInItsGroup(approved of boolean) when
  inboxList("held", approved, false) is (if (approved) "click" else "approve").
```

### A next step takes a reply off the list

A reply waits until an answer is on record or a person writes down who does what next, and by when. An open next step
puts the reply off until its due date. On that day the reply waits again, and after it the reply is overdue. A finished
next step takes the reply off for good. Answering keeps a next step that a person planned for a later day. Putting a reply
off moves the day of an open next step and keeps its owner. A newer reply from the same person always waits. Days are
counted on the operator's own calendar.

```rules
Check replyWaits(answered of boolean, repliedAt of integer, nextStepAt of integer, pending of boolean, dueDay of integer, today of integer) when
  not(answered) and (nextStepAt is less than repliedAt or (pending and dueDay is at most today)).

Check replyOverdue(pending of boolean, dueDay of integer, today of integer) when pending and dueDay is less than today.

Check lawANewReplyWaitsAgain(repliedAt of integer, nextStepAt of integer, pending of boolean, dueDay of integer, today of integer) when
  (repliedAt is greater than nextStepAt) implies replyWaits(false, repliedAt, nextStepAt, pending, dueDay, today).

Check lawADelayedReplyReturns(repliedAt of integer, nextStepAt of integer, dueDay of integer, today of integer) when
  (dueDay is at most today) implies replyWaits(false, repliedAt, nextStepAt, true, dueDay, today).

Check lawADelayedReplyRestsUntilItsDay(repliedAt of integer, nextStepAt of integer, dueDay of integer, today of integer) when
  (repliedAt is at most nextStepAt and dueDay is greater than today) implies not(replyWaits(false, repliedAt, nextStepAt, true, dueDay, today)).

Check keepsStep(planned of boolean, dueDay of integer, today of integer) when planned and dueDay is greater than today.

Check lawAPlannedStepKeepsTheReplyAway(planned of boolean, repliedAt of integer, dueDay of integer, today of integer) when
  keepsStep(planned, dueDay, today) implies not(replyWaits(false, repliedAt, repliedAt, true, dueDay, today)).

Check lawAFinishedStepEndsTheWait(repliedAt of integer, nextStepAt of integer, dueDay of integer, today of integer) when
  (repliedAt is at most nextStepAt) implies not(replyWaits(false, repliedAt, nextStepAt, false, dueDay, today)).
```

### The next message takes the place of a handled one

The next message opens at the click that handles this one. Nothing moves when the save ends, so a person who is already
reading or typing stays where they are. If the save is refused, the notice names the person and links back to the message.
A request to stop writing is the exception: it is sent at once, also while another save runs, and the question stays
open until the stop itself is saved.

```rules
Compute nextItem(index of integer, remaining of integer) returning integer using
  if (index is less than remaining) index
  else if (remaining is greater than 0) remaining minus 1 else 0.

Check lawTheNextMessageExists(index of integer, remaining of integer) when
  (index is at least 0 and remaining is greater than 0) implies nextItem(index, remaining) is less than remaining.
```

### A person reports what happened on the site

For a message that is ready to click, the person says that they sent it, that they did not send it, or that they are not
sure. Not sure keeps the message under Check first until a receipt settles it. For an email, every email in the project
waits until then. A report records what already happened and releases nothing, so it is accepted while everything is
stopped or the project is paused. Only a press on one of the three answers records it. The Enter key in the note does not.
An account finishes one message before it starts another, so the next one names the message that is still open.

```rules
Compute clickOutcome(answer of string) returning string using
  if (answer is "sent") "confirmed"
  else if (answer is "not-sent") "cancelled" else "uncertain".
```

## Story: Set up projects, accounts and domains

> As an operator, I want to add a project, its accounts and its sending domains in one place, so that every project
> starts the same way and no password is stored here.

An account or a segment gets its short ID from its channel and handle or its name, and keeps that ID when it is edited.
An email account needs a full address. It can send only after it has a postal address, and saving one enrolls the mailbox
in that project. An account that already sends keeps its channel and address, and a new address is a new account. A form
never overwrites what another window saved. A project name is used once.

### A domain check covers only the project's own domains

The project's website and the domains of its email accounts are its own. A shared mail host such as a free mailbox provider
and a reserved example name are never looked up. A check runs only when a person asks for it.

```rules
Check domainCheckable(own of boolean, sharedHost of boolean, reserved of boolean) when own and not(sharedHost) and not(reserved).

Check lawOnlyOwnDomains(sharedHost of boolean, reserved of boolean) when not(domainCheckable(false, sharedHost, reserved)).
```
