# Share a project through a private Git repository

One ledger sends. Everyone else watches. Two copies of a ledger would each believe a person is free to email, so a database never goes into Git.

## What goes in the private repository

The manifest, approved claims, reviewed segments and the numbered snapshots below. Never a SQLite file, contact list, inbox export, private handoff, browser profile, key or token.

## On the sending machine

1. Read `pnpm -s gtm --live prospect-sync PRODUCT`. Note `role`, `digest`, `briefMatches` and `next`.
2. After the operator asks to share, pipe `{"op":"export","base":DIGEST_OR_NULL,"reviewer":"ALIAS"}` to `pnpm -s gtm --live prospect-sync PRODUCT -`. This makes the ledger the one dispatcher for good.
3. Save only `.snapshot` as the next numbered file, starting at `handoffs/00000001.json`. Never overwrite one.
4. Show the operator the exact diff, the remote and who can read it. The operator commits and pushes.

An unchanged summary returns the same snapshot. After an interruption read the status again before exporting.

## On a collaborator's machine

1. Check the repository, author and product. Pull with fast-forward only.
2. The first time, run `create` with the same reviewed brief, `limits` with `armed` false, and no accounts or contacts. This ledger is now an observer. Never import into the dispatcher.
3. Import each file in order with `{"op":"import","base":LOCAL_DIGEST,"reviewer":"ALIAS","snapshot":{...}}`.
4. Compare `role`, `digest` and the brief with what the sender reported.

To recover an earlier file use `{"op":"read","digest":"PARENT"}`, where the parent comes from the next snapshot. If a file is missing or two histories disagree, stop and look at the sender's Git history. Do not edit JSON by hand or force-push.

A digest shows that something changed, not who changed it. Moving or copying the sending ledger blocks it until the original file is back. An import grants no permission to contact anyone. Collaborators send observations back to the dispatcher.

## Move a project to another ledger

`projects '{"op":"export"}' --out project.json` saves the briefs, account names, contact history and stops as digests, without people, threads or activity. On the other machine pipe `{"op":"import","snapshot":{...}}` to `pnpm -s gtm --live projects -`. The projects arrive paused and signed out. Use this to move a project for good, not to share progress: only one ledger may send. Add `"excludeProductIds":["ID"]` to keep a project out. Every export carries all stops in the ledger.

## Report

Role, sequence number, what changed, any gap, and who acts next.
