# Workspace app

The React workspace in `apps/app` and the standalone prototype in `prototype/index.html` share
one unified five-surface AutoGTM v2 shell (`today`, `markets`, `signals`, `inbox`, `content`),
per-project composable module toggles, and a human-gated approval queue that never auto-sends.

## Story: Navigate and operate the unified workspace

> As an operator, I want to switch between the five workspace surfaces, change projects,
> toggle optional project modules, and approve queued drafts safely without ever arming
> autonomous sends.

### The workspace opens on Today with safe defaults

The app opens on the `today` surface for the active project with `armed = false`. Optional
surfaces (`signals` and `content`) are reachable only while their module is enabled.

```rules
Record View has surface of string, project of string, signalsOn of boolean, contentOn of boolean, claimsOn of boolean, syncOn of boolean, pendingApprovals of integer, approvedDrafts of integer, armed of boolean.

Record Moved has state of View, out of List[string].

Value initial of View equals { surface set to "today", project set to "autogtm", signalsOn set to true, contentOn set to true, claimsOn set to true, syncOn set to false, pendingApprovals set to 1, approvedDrafts set to 0, armed set to false }.

Value surfaceValues equals Set("today", "markets", "signals", "inbox", "content").
Value projectValues equals Set("", "autogtm", "northstar-ai").
Value moduleNameValues equals Set("markets", "signals", "content", "claims", "sync").

Check surfaceAvailable(v of View, surface of string) when
  surface is "today"
    or surface is "markets"
    or surface is "inbox"
    or (surface is "signals" and v.signalsOn)
    or (surface is "content" and v.contentOn).
```

### Opening a surface switches only to an enabled, different surface

```rules
Check canOpen(v of View, surface of string) when
  surface is not v.surface and surfaceAvailable(v, surface).

Compute open(v of View, surface of string) returning Moved using
  { state set to { copy of v, surface set to surface }, out set to List(surface) }.
```

### Returning home goes back to Today

```rules
Check canHome(v of View) when v.surface is not "today".

Compute home(v of View) returning Moved using
  { state set to { copy of v, surface set to "today" }, out set to List("today") }.
```

### Switching projects resets to Today and stays unarmed

```rules
Check canSelectProject(v of View, project of string) when
  project is not "" and project is not v.project.

Compute selectProject(v of View, project of string) returning Moved using
  { state set to { copy of v, project set to project, surface set to "today", armed set to false }, out set to List(project) }.
```

### Toggling an optional module keeps the active surface valid

Disabling `signals` or `content` while viewing that surface returns the operator cleanly to
`today`.

```rules
Check canToggleModule(v of View, moduleName of string) when
  moduleName is "signals" or moduleName is "content" or moduleName is "claims" or moduleName is "sync".

Compute toggleModule(v of View, moduleName of string) returning Moved using
  if (moduleName is "signals")
    { state set to { copy of v, signalsOn set to not(v.signalsOn), surface set to if (v.signalsOn and v.surface is "signals") "today" else v.surface }, out set to List("signals") }
  else if (moduleName is "content")
    { state set to { copy of v, contentOn set to not(v.contentOn), surface set to if (v.contentOn and v.surface is "content") "today" else v.surface }, out set to List("content") }
  else if (moduleName is "claims")
    { state set to { copy of v, claimsOn set to not(v.claimsOn) }, out set to List("claims") }
  else
    { state set to { copy of v, syncOn set to not(v.syncOn) }, out set to List("sync") }.
```

### Approving a draft moves one pending item without arming auto-send

```rules
Check canApproveDraft(v of View) when v.pendingApprovals is greater than 0.

Compute approveDraft(v of View) returning Moved using
  { state set to { copy of v, pendingApprovals set to v.pendingApprovals minus 1, approvedDrafts set to v.approvedDrafts plus 1 }, out set to List("approved") }.
```

### Workspace invariants hold on every reachable state

```rules
Check alwaysValidSurface(v of View) when surfaceAvailable(v, v.surface).

Check alwaysSafeApprovalState(v of View) when
  not(v.armed) and v.pendingApprovals is at least 0 and v.approvedDrafts is at least 0.

Check lawOpenShowsSurface(v of View, surface of string) when
  open(v, surface).state.surface is surface.

Check lawHomeReturnsToday(v of View) when
  home(v).state.surface is "today".

Check lawApproveMovesOneDraft(v of View) when
  approveDraft(v).state.approvedDrafts is v.approvedDrafts plus 1.

Check sometimesNonHomeSurface(v of View) when v.surface is not "today".

Check sometimesDraftApproved(v of View) when v.approvedDrafts is greater than 0.
```
