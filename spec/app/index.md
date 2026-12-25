# App

The app in `apps/app`, the prototype in `prototype/index.html` and the files that `gtm demo` writes
share one workspace. Its overview lists five products. Field Notes links to a dashboard, growth,
research, buyers and drafts. Paper Trail links to roles. The other three products appear only
in the overview.

`productValues` supplies sample names for model exploration. The app gets its links from the pages
available in the workspace and remembers the last page. The standalone HTML files use ordinary links.

`pnpm console` opens the operator console over one local ledger, real or simulated. It has four screens: Today,
Project, Inbox and Setup. It records reviews and holds. It never sends, posts or signs in; a person does the last
click on every real site.

## Story: Browse the workspace

> As an operator, I want to open any product's pages from the workspace overview and return to it.

Every product has the same four views in `prototype/workspace.html` and the local dashboard,
including new projects with no file import or search index. The project picker includes them all.
Use the selected project's brief, segments, research, companies and follow-ups when a curated
library is unavailable. Show missing evidence and empty steps explicitly. A missing or stale
index must never remove steps, create research or use another project's information.
Open market fit to compare audiences, supporting evidence, gaps and proposed repeat-use tests.
Every market shows as a card on one page. Choose a card to jump to its evidence below.
Switch markets there with a dropdown to compare the proposed tests.
Carry the chosen segment by project and segment ID through the step links, customer research,
outreach and the return from Inbox. Reloading keeps the selection. Search, paging and clearing
local filters stay inside it. The segment dropdown switches segments or returns to all segments.
Switching projects resets the selection. All files still searches the project. An unknown segment
must never silently show the wider market as its results.

Find customers shows the segment's target list and linked prospect records. Distinguish
research matches from recorded relationships. Open outreach for this segment's plans, drafts,
replies and next steps, including owners, dates, dependencies and holds where recorded.
Use explicit segment assignments and stable project-local links to targets, companies,
contacts and messages. A shared market or a text match alone cannot assign outreach to a
segment. Keep unlinked work in the project view. Show empty groups honestly. Separate source
templates and suggestions from saved drafts, received replies and recorded follow-ups.
Research records and planned outreach are separate from qualified customers and deliveries.
Each step links to its working material. All files searches the project's collections, text,
structured records and history, with the original source available. Long lists of choices use
dropdowns, including collections, inbox folders and triage filters. Inbox and the dashboard link
back to the same project. An unknown project must never open a different project's records.
These read-only pages use the existing `open` action. They cannot change outreach permissions.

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

Each project appears once, in the order the engine ranked them, with its next step, its people by stage and
three counts: replies to answer, messages to approve and messages ready to click. Names, message text and money
stay inside the project.

```rules
Compute waiting(replies of integer, approvals of integer, clicks of integer) returning integer using replies plus approvals plus clicks.

Check needsPerson(replies of integer, approvals of integer, clicks of integer) when waiting(replies, approvals, clicks) is greater than 0.

Check lawOneReplyNeedsAPerson(replies of integer, approvals of integer, clicks of integer) when
  (replies is greater than 0 and approvals is at least 0 and clicks is at least 0) implies needsPerson(replies, approvals, clicks).
```

### The console always says whether the ledger is live

A label beside the name on every screen reads Live or Simulation, so nobody mistakes practice for real work.

```rules
Compute ledgerLabel(simulated of boolean) returning string using if (simulated) "Simulation" else "Live".

Check lawPracticeIsNeverCalledLive(simulated of boolean) when (ledgerLabel(simulated) is "Live") implies not(simulated).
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

The strip reads Segments, Companies, People, Warm up, Email, Results. Warm-up is optional. Every person shows a stage,
and everyone who cannot be contacted shows the reason and the next possible time when the engine knows it.

```rules
Check isSection(section of string) when
  section is "segments" or section is "companies" or section is "people" or section is "warm-up" or section is "email" or section is "results".
```

## Story: Approve messages and answer replies

> As an operator, I want to read the exact message before I approve it and to answer every reply, so that nobody
> gets a message I did not see and no reply is forgotten.

### Approval covers the text on the screen

A person gives their name once and every decision carries it. The name is self-declared. Approving needs that name,
a message that is still waiting, no hold, and the same subject and text that the ledger has now.

```rules
Check approvalReady(named of boolean, waits of boolean, held of boolean, same of boolean) when named and waits and same and not(held).

Check lawChangedTextIsNeverApproved(named of boolean, waits of boolean, held of boolean) when not(approvalReady(named, waits, held, false)).

Check lawNobodyApprovesUnnamed(waits of boolean, held of boolean, same of boolean) when not(approvalReady(false, waits, held, same)).
```

### Each message sits in one list

The inbox has five lists: Replies, To approve, Ready to click, Sent and Activity. A held message stays with the ones to
approve and shows why it is held.

```rules
Compute inboxList(draft of string) returning string using
  if (draft is "ready-to-click") "click"
  else if (draft is "sent") "sent" else "approve".
```

### A next step takes a reply off the list

A reply waits until an answer is on record or a person writes down who does what next, and by when. A newer reply
from the same person waits again.

```rules
Check replyWaits(answered of boolean, repliedAt of integer, nextStepAt of integer) when not(answered) and nextStepAt is less than repliedAt.

Check lawANewReplyWaitsAgain(repliedAt of integer, nextStepAt of integer) when
  (repliedAt is greater than nextStepAt) implies replyWaits(false, repliedAt, nextStepAt).
```

### Copied threads wait beside replies

Threads that an agent copies from email and social accounts sit in Replies with the answers to our own messages. Replies
opens on what needs an answer. Its filters show what waits on the other person, what was seen, what is closed, one channel
or a search. A thread marked STOP stays on top until a named person confirms it. A closed thread, and every thread
from someone on the stop list, never waits.

A person moves a thread by saying that they wait for an answer, that they saw it, that it is done or that it needs a reply,
and can undo the last move. They can edit, save and copy the suggested reply. Nothing is sent from here.

A stop asks twice. Undo moves the thread back and never lifts a recorded stop, and the screen says so. There is no separate
board: each card on it was one of these messages, and the lists already are its columns.

```rules
Compute threadList(status of string, stopped of boolean, toConfirm of boolean, planned of boolean) returning string using
  if (toConfirm) "reply"
  else if (stopped or status is "resolved" or status is "closed_stop") "closed"
  else if (status is "seen") "seen"
  else if (status is "waiting_on_them" or planned) "waiting" else "reply".

Check lawAStopToConfirmStaysInSight(status of string, stopped of boolean, planned of boolean) when
  threadList(status, stopped, true, planned) is "reply".

Check lawAStoppedSenderNeverWaits(status of string, planned of boolean) when threadList(status, true, false, planned) is "closed".
```

### Activity shows copied mail and posts

Activity lists the newest copied mail and posts, received and sent, with the kind of account, the other side of
the message and the numbers a post reached. It says which accounts have no fresh copy. An entry is a record and asks
for nothing until a person moves it to Replies.

```rules
Compute otherSide(direction of string, sender of string, recipient of string) returning string using
  if (direction is "inbound" or recipient is "") sender else recipient.

Check lawAReceivedMessageNamesItsSender(sender of string, recipient of string) when otherSide("inbound", sender, recipient) is sender.
```

### A link opens only a web page

Links in copied text are shortened and show the whole address on hover. Only an http or https address without
a name or password in it opens. A draft that waits for approval is always shown exactly as written.

```rules
Check linkOpens(web of boolean, carriesLogin of boolean) when web and not(carriesLogin).
```

### The next message takes the place of a handled one

```rules
Compute nextItem(index of integer, remaining of integer) returning integer using
  if (index is less than remaining) index
  else if (remaining is greater than 0) remaining minus 1 else 0.

Check lawTheNextMessageExists(index of integer, remaining of integer) when
  (index is at least 0 and remaining is greater than 0) implies nextItem(index, remaining) is less than remaining.
```

### A person reports what happened on the site

For a message that is ready to click, the person says that they sent it, that they did not send it, or that they are not
sure. Not sure keeps the person on hold until a receipt settles it.

```rules
Compute clickOutcome(answer of string) returning string using
  if (answer is "sent") "confirmed"
  else if (answer is "not-sent") "cancelled" else "uncertain".
```

## Story: Set up projects, accounts and domains

> As an operator, I want to add a project, its accounts and its sending domains in one place, so that every project
> starts the same way and no password is stored here.

### A domain check covers only the project's own domains

The project's website and the domains of its email accounts are its own. A shared mail host such as a free mailbox provider
and a reserved example name are never looked up. On a live ledger the first visit to Setup checks each own domain
once. After that, and always in a simulation, a check runs only when a person asks for it.

```rules
Check domainCheckable(own of boolean, sharedHost of boolean, reserved of boolean) when own and not(sharedHost) and not(reserved).

Check firstCheck(checkable of boolean, live of boolean, checked of boolean) when checkable and live and not(checked).

Check lawASimulationLooksNothingUp(checkable of boolean, checked of boolean) when not(firstCheck(checkable, false, checked)).

Check lawOnlyOwnDomains(sharedHost of boolean, reserved of boolean) when not(domainCheckable(false, sharedHost, reserved)).
```
