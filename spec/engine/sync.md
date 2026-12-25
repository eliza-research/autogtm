# Cloud sync

A project can be kept in step on several computers through a small server. One copy sends; the others work on
the records and suggest messages. A ledger that was shared or joined keeps its place here, whichever version of
AutoGTM opens it.

## Story: Share a project between computers

> As an operator, I want to share a project with an ID and a secret key, so that anyone I give them to
> works on the same records from their own computer or through their own agent.

### Only the copy that shared a project sends its messages

The computer that shared a project is its sending copy. A joined copy may change contacts, prospects and sales
records, add new evidence and suggest drafts. It cannot approve or send, record permission to contact someone,
prepare a campaign, spend credits, record copy results, a reply or a domain check, connect an account, or change
the brief, the segments or the limits, because the others would not receive them. It can always record that someone
asked to stop, and pause. A shared project is not exported or sealed as a second copy, which could send the same
messages again. Sending belongs to one database file, so a copied, moved or restored file counts as a joined copy.

The status of a shared project says whether this computer sends for it and when it last received the opt-outs of
the others. Before a shared project sends, it must have received them within ten minutes. This version does not
sync by itself. Run `sync PRODUCT` with the version that shared the project, then send.

A forgotten person is also removed from the copy that both sides last agreed on, and their ID is not used again in
the project.

```rules
Check maySendShared(shared of boolean, sendingCopy of boolean, sinceSync of integer) when
  not(shared) or (sendingCopy and sinceSync is at least 0 and sinceSync is at most 600000).

Check lawAJoinedCopyNeverSends(sinceSync of integer) when not(maySendShared(true, false, sinceSync)).

Check lawAStaleCopyWaits(sendingCopy of boolean, sinceSync of integer) when
  sinceSync is greater than 600000 implies not(maySendShared(true, sendingCopy, sinceSync)).
```
