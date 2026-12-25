# App

The app in `apps/app`, the prototype in `prototype/index.html` and the files that `gtm demo` writes
share one workspace. Its overview lists five products. Field Notes links to a dashboard, growth,
research, buyers and drafts. Paper Trail links to roles. The other three products appear only
in the overview.

`productValues` supplies sample names for model exploration. The app gets its links from the pages
available in the workspace and remembers the last page. The standalone HTML files use ordinary links.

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
outreach and the return from HQ. Reloading keeps the selection. Search, paging and clearing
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
dropdowns, including collections, inbox folders and triage filters. HQ and the dashboard link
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
