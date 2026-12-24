# Sync server

The server at autogtm.xyz keeps one encrypted copy of each shared project in a D1 database. It has no
accounts and cannot read what it keeps. Anyone can run the same server on their own Cloudflare account.
[Cloud sync](../engine/sync.md) says what is shared and how copies are merged.

## Story: Keep shared projects on a server

> As an operator, I want a free server that keeps the latest encrypted copy of my project, so that every
> computer with the key can find it.

### A copy is opened only with proof of its key

The server keeps a digest of the proof and compares digests. An unknown project and a wrong key get the same
answer. Someone who already has a project ID can find out whether it is taken by trying to start a project with
it, and learns nothing else.

```rules
Compute readAnswer(known of boolean, proven of boolean) returning integer using if (known and proven) 200 else 404.

Check lawAWrongKeyLooksLikeNoProject(proven of boolean) when readAnswer(true, false) is readAnswer(false, proven).
```

### An upload replaces only the copy it was made from

Each stored copy has its own version. An upload names the version it started from, and one made from an older
version is refused, so the client merges again and nobody's change is lost. A first upload never replaces a
project.

```rules
Compute uploadAnswer(known of boolean, proven of boolean, first of boolean, latest of boolean) returning integer using
  if (first) (if (known) 412 else 201)
  else if (not(known) or not(proven)) 404
  else if (latest) 200 else 412.

Check lawAStaleUploadIsRefused(known of boolean, proven of boolean) when uploadAnswer(known, proven, false, false) is at least 400.

Check lawAFirstUploadNeverReplaces(proven of boolean, latest of boolean) when uploadAnswer(true, proven, true, latest) is 412.

Check lawAnUnprovenUploadIsRefused(known of boolean, latest of boolean) when uploadAnswer(known, false, false, latest) is 404.
```

### The free server has limits

A copy can hold 16 MiB. One network address can start ten projects a day, and one project can be uploaded two
thousand times a day, with a separate allowance for its owner so nobody else can use it up. Uploads still
arriving count towards what the database holds. When it holds 8 GB, new projects are refused and a project may
grow by at most 1 MiB in one upload. From 9 GB a project may grow by at most 4 KiB in one upload, enough to mark
a send. At 9.5 GB no project may grow. A project that does not grow always syncs. An upload that has not
finished after two minutes is dropped.

```rules
Check copyFits(bytes of integer) when bytes is greater than 0 and bytes is at most 16777216.

Check mayStart(startedToday of integer, held of integer) when startedToday is less than 10 and held is less than 8000000000.

Check mayUpload(uploadedToday of integer) when uploadedToday is less than 2000.

Check mayGrow(before of integer, after of integer, held of integer) when after is at most before or held is less than 8000000000 or
  (after is at most before plus 1048576 and held is less than 9000000000) or
  (after is at most before plus 4096 and held is less than 9500000000).

Check lawAFullServerKeepsSyncing(before of integer, held of integer) when mayGrow(before, before, held).

Check lawAFullServerStopsGrowing(before of integer, held of integer) when held is at least 9500000000 implies
  not(mayGrow(before, before plus 1, held)).

Check lawAFullServerStillMarksASend(before of integer, held of integer) when held is less than 9500000000 implies
  mayGrow(before, before plus 4096, held).
```

### Only the owner code deletes a copy or replaces its key

A deleted project's ID is not used again, so nobody can put another copy in its place.

```rules
Check ownerOnly(known of boolean, owner of boolean) when known and owner.

Check lawAKeyHolderCannotDelete(known of boolean) when not(ownerOnly(known, false)).
```
