---
name: autogtm-email
description: Write and queue cold emails with the operator, one person per company at a time. Use for "write the next emails", "who should I email", "write the cold email", "next wave", "follow up with everyone", or when people are at Ready.
---

# Write the next emails

Three sentences, written with the operator, to one person at each company. The ledger decides who may be written to. The person approves every message and does the sending.

## The rules of the queue

One first email per person. At least 48 hours between two people at the same company. One follow-up per person, at least 14 days after the first email and only after everyone on the list has had theirs. Never a third.

A reply, a STOP or an open conversation holds the whole company. A bounce closes that person's address; two bounces at one domain hold the company. No score overrides a hold.

## Steps

1. Clear the inbox first with `autogtm-inbox`. New email waits while a reply, an uncertain send or a stale mailbox read is open.
2. Read `pnpm -s gtm --live prospecting PRODUCT`. Work from `wave`, which is ranked best first. Take rows with `ready` true, at most 10 at a time. For the others read `reason` to the operator in plain words. An open follow-up holds that person until you mark it `done`.
3. Check that the segment's pitch and ask still sound right. They are the same for everyone in the segment. If the operator wants different words, change the segment with `autogtm-segments`; that cancels old approvals.
4. Write one opening sentence for each person, together. Read the page you will cite and offer two versions. The operator picks, edits or skips. Save it:

   ```json
   {"op":"opener","contactId":"robin-vale","text":"Your note about opening the east wing in March made me think of the quiet stalls at the back.","source":"https://canal-hall.example/news","reviewer":"ALIAS","revision":"LATEST"}
   ```

   One sentence, up to 240 characters, no link. `source` must be a public page already saved for that person, company or signal. No good opener? Leave it out. A plain email beats a fake compliment.
   When the company has current news, [write, check and compare the copy](references/copy-check.md) shows how to build on it and how to check a draft and the sending history.
5. Preview the exact emails with `gtm_preview_email`, or pipe `{"op":"preview","contactIds":["robin-vale"],"subject":"Quiet stalls at Canal Hall"}` to `pnpm -s gtm --live prospecting PRODUCT -`. Nothing is stored. Show the whole message: From, To, Subject, body, footer.
6. After the operator agrees, send the same object as `{"op":"draft", ...}` with the returned `preview`. Each message now waits in the Inbox screen under "To approve".
7. The person approves each one there, or runs `approve PRODUCT` with the `id`, `fingerprint` and their alias as `reviewer`. Then they send it: the project's Gmail with `mail-draft` and their own `mail-confirm`, as in [browser Gmail](references/browser-gmail.md). If they sent it from their own mail program, record it with `gtm_report_sent`: copy `actionId`, `digest` and `sender` from `toSend` in `gtm_next`, then add `by`, `sentAt` with its time zone and the message link or ID as `evidence`. It then counts in the results and in the wait before a second email. Never report an email as sent until the ledger shows it.
8. When nobody is left for a first email, `pass` shows when follow-ups open. Write the segment's `followup` with the operator before that date: a new fact or a smaller ask, never "just checking in".

## The sending limit

A new project can start with a sending limit of zero. Then everyone in `wave` is held with "Daily outreach cap reached". To see the limit, read `settings.limits` in `status PRODUCT`: `sends` is how many messages the whole project may send in a day. Each account has its own `dailyCap` as well.

Ask the operator for a number, and start with 5 to 10 on a new address. Then pipe the complete `limits` object to `limits PRODUCT -` with only `sends` changed, because the command replaces every limit at once.

## The three sentences

1. **Why you, today.** The opener. Something they did or said, in your words. It should be impossible to send to anyone else.
2. **What we do about a problem you have.** The segment's pitch.
3. **One small question.** The segment's ask. They can answer it in five words from a phone.

Then the name, postal address and "Reply STOP to opt out."

Cut anything the reader could guess was generated: "I hope this finds you well", "I came across", "impressive", "quick question", lists of features, three adjectives in a row, an apology for writing, false urgency, or a meeting link in the first email. Use a subject of two to five plain words they might use themselves. Never put "Re:" on a first email.

Read it out loud. If the operator would not say it to the person's face, change it.

## Ask the operator

- Is this true, and would you say it like that?
- Is there anyone on this list you know? Take them out and use `autogtm-warm`.
- What will you do on the day three of them say yes?

## Never

- Write to a guessed address, a personal mailbox or a person with no permission review.
- Use a second account, person or address to get around a hold or a limit.
- Raise a sending limit without being asked. Turn on open tracking without checking the country rules.
- Merge five facts about someone into one message. One is enough.

Before the first email from a new domain or to a new country, read [sending rules](references/sending-rules.md).

## Example

> Subject: Quiet stalls at Canal Hall
>
> Hi Robin,
>
> Your note about opening the east wing in March made me think of the quiet stalls at the back.
>
> We make a self-guided audio walk that leads visitors past every stall. Could I send you a two-minute sample?
>
> studio@field-notes.example · 100 Example Plaza, Brooklyn NY 11201
> Reply STOP to opt out.

Another director at Canal Hall is ready too. She waits at least 48 hours, and longer if Robin answers.

## Finish

Report drafts prepared, people held and why, and what waits for the person. Save the handoff as described in `autogtm`. The next step is the person's approval, then `autogtm-inbox` the next morning.
