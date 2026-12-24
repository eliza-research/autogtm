# Cloud sync

A project can be kept in step on several computers through a small server, by default the free one at
autogtm.xyz. Each shared project has a project ID and a secret key. There are no accounts: whoever holds
both can open the project. One copy sends; the others work on the records and suggest messages.

## Story: Share a project between computers

> As an operator, I want to share a project with an ID and a secret key, so that anyone I give them to
> works on the same records from their own computer or through their own agent.

### Anyone with the project ID and secret key can join

Joining needs the ID, the key and, when the project is not on autogtm.xyz, the server's address. A project
already on this computer is never replaced: joining is refused when a project with the same name is here and
is not the same shared copy. Simulated and live data never mix.

```rules
Check mayJoin(projectHere of boolean, sameCopy of boolean, sameMode of boolean) when
  sameMode and (not(projectHere) or sameCopy).

Check lawJoiningNeverReplacesAProject(sameMode of boolean) when not(mayJoin(true, false, sameMode)).

Check lawSimulatedAndLiveNeverMix(projectHere of boolean, sameCopy of boolean) when not(mayJoin(projectHere, sameCopy, false)).
```

### The server never sees the project

A project is packed and encrypted on the operator's computer before it is uploaded. The server is given a
proof made from the secret key and never the key itself, so it cannot read a project. If every copy of the
key is lost, the shared copy cannot be opened again. The key is shown only when the operator asks for it.
A server is reached over HTTPS, except one on this computer.

```rules
Check serverAllowed(secure of boolean, onThisComputer of boolean) when secure or onThisComputer.

Check lawAPlainRemoteServerIsRefused(secure of boolean) when serverAllowed(secure, false) is equal to secure.

Compute shownKey(asked of boolean, key of string) returning string using if (asked) key else "hidden".

Check lawTheKeyIsHiddenUntilAsked(key of string) when shownKey(false, key) is "hidden".
```

### The records of a project are shared and private machine state is not

A shared copy holds the project's own records and the opt-outs. It never holds operator keys, sign-ins,
browser profiles, device leases, unsubscribe secrets, workspace lockdown or library files. A kind of record
that has not been classified is not shared.

```rules
Check recordShared(classified of boolean, privateState of boolean) when classified and not(privateState).

Check lawAnUnknownRecordStaysHere(privateState of boolean) when not(recordShared(false, privateState)).
```

### Changes made on both sides are merged

Records are compared with the copy both sides last agreed on. A record changed on one side is taken from
that side; a record changed on both is merged field by field, and where the same field differs the sending
copy wins. A record removed on either side is removed on both, so a forgotten person does not come back. A
server that offers an older copy than one already seen removes nothing.

```rules
Compute mergedRecord(agreed of boolean, here of boolean, there of boolean) returning string using
  if (here and there) "merge" else if (agreed) "remove" else if (here) "keep" else if (there) "take" else "remove".

Check lawARemovedRecordStaysRemoved(here of boolean) when mergedRecord(true, here, false) is "remove".

Check lawANewRecordIsNeverDropped(here of boolean, there of boolean) when
  (here or there) implies mergedRecord(false, here, there) is not "remove".

Check agreementHolds(seen of integer, offered of integer) when offered is at least seen.

Check lawAnOlderCopyIsNotTrusted(seen of integer) when not(agreementHolds(seen, seen minus 1)).
```

### A stop is never lifted by a merge

An opt-out is added everywhere and never removed. A do-not-contact mark, a minor, a ban or a pause set on
any copy reaches every copy. Only the sending copy can lift a mark, and only one that is not newly set
elsewhere. Every opt-out in the workspace travels with every shared project, as a digest, so that a person
who opted out of one project is not contacted from another. Someone who holds a project's key could
therefore test whether an address they already know has opted out.

```rules
Check stopHolds(sendingCopy of boolean, otherCopy of boolean, agreed of boolean) when
  sendingCopy or (otherCopy and not(agreed)).

Check lawANewStopAlwaysHolds(sendingCopy of boolean, otherCopy of boolean) when
  (sendingCopy or otherCopy) implies stopHolds(sendingCopy, otherCopy, false).

Check lawAnotherCopyCannotLiftAStop(otherCopy of boolean, agreed of boolean) when stopHolds(true, otherCopy, agreed).
```

### Only the copy that shared a project sends its messages

The computer that shared a project is its sending copy. A joined copy may change contacts, prospects and
sales records and suggest drafts. It cannot approve or send, connect an account, or change the brief or the
limits. The sending copy accepts only those records and drafts from the others, checks every suggested
draft as if it were written there, and never accepts an approval. Before a shared project sends, it must have
received the latest opt-outs within ten minutes.

```rules
Check acceptedFrom(sendingCopy of boolean, workingRecord of boolean) when not(sendingCopy) or workingRecord.

Check lawTheSendingCopyKeepsItsApprovals(sendingCopy of boolean) when
  sendingCopy implies not(acceptedFrom(sendingCopy, false)).

Check maySendShared(shared of boolean, sendingCopy of boolean, sinceSync of integer) when
  not(shared) or (sendingCopy and sinceSync is at least 0 and sinceSync is at most 600000).

Check lawAJoinedCopyNeverSends(sinceSync of integer) when not(maySendShared(true, false, sinceSync)).

Check lawAStaleCopyWaits(sendingCopy of boolean, sinceSync of integer) when
  sinceSync is greater than 600000 implies not(maySendShared(true, sendingCopy, sinceSync)).
```

### A large removal waits for the operator

When a sync would remove more than twenty records and more than a tenth of the project, it changes nothing
and says how many. The operator confirms that exact number to go on.

```rules
Check removalHeld(removed of integer, total of integer, confirmed of integer) when
  removed is greater than 20 and removed times 10 is greater than total and confirmed is not removed.

Check lawAConfirmedRemovalGoesOn(removed of integer, total of integer) when not(removalHeld(removed, total, removed)).

Check lawASmallRemovalGoesOn(total of integer, confirmed of integer) when not(removalHeld(20, total, confirmed)).
```

### Only the owner can change the key or delete the shared copy

Sharing also makes an owner code, kept only on the computer that shared the project. A new key locks out
everyone who has only the old one, from later changes and not from what they already received. Deleting removes
the server's copy and leaves every computer's own records. Any copy can stop syncing and keep its records.

```rules
Check ownerChange(owner of boolean, asked of boolean) when owner and asked.

Check lawAMemberCannotDelete(asked of boolean) when not(ownerChange(false, asked)).
```
