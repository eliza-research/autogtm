---
name: autogtm-learn
description: Find out whether it works and decide what to do next. Use for "is this working", "why do users leave", "are people coming back", "plan my week", "what should we stop", "find more people like these", or at the end of a list or a week.
---

# Is this working?

Working means people come back or pay again. Replies, sign-ups and views only tell you where to look.

## Answer "is this working"

1. Say what you are counting and since when. Read:

   ```sh
   pnpm -s gtm --live prospecting PRODUCT
   pnpm -s gtm --live reply-window PRODUCT
   pnpm -s gtm --live retention PRODUCT
   pnpm -s gtm --live outcomes PRODUCT
   ```

   `results` in the first view compares segments and signals by emailed, replied and meetings. `learning` counts early users who left within a minute and why. When a field is missing, or every count is zero, say that nothing is recorded yet and what would record it.
   To compare two versions of the email, or to see whether the mail still arrives, use the [copy check](../autogtm-email/references/copy-check.md).
2. Report each step as a count with its base: "4 of 31 people answered". Below 30 people, give the count and no percentage. Unknown is not zero. Keep practice results out.
3. Find the first step that breaks:

   | What you see | Most likely | Do this |
   | --- | --- | --- |
   | Bounces, no answers at all | The mail does not arrive | Stop and check the domain in `autogtm-email` |
   | Delivered, no answers | Wrong people or a vague pitch | Change the segment or the pitch, not both |
   | Answers, no meetings | The ask is too big | A smaller ask |
   | Meetings, no pilots | The problem is not costly | Go back to discovery in `autogtm-deals` |
   | They try it and leave | The first minute fails | The 60-second interview |
   | They stay | It works for them | Find more of the same people |

4. Choose continue, revise, stop or hold, and say why in one sentence. Name the evidence against your choice too. The operator decides.

## The 60-second interview

Ask everyone who leaves within 60 seconds of starting why they left. Do it the same day, in person or with one short message from someone they know.

- "What did you expect to happen?"
- "What made you stop?"
- "What would have kept you for five more minutes?"

Write down their words, not your reading of them. Save each one by alias:

```json
{"op":"tester","alias":"runner-07","joinedOn":"2026-01-06","leftWithin60s":true,"reason":"Asked for a phone number before showing anything","community":"tuesday-run-club","reviewer":"ALIAS","revision":"LATEST"}
```

Pipe it to `pnpm -s gtm --live prospecting PRODUCT -`. Fix the most common reason within a day, then ask the next group.

## Plan the week

Choose one small group that already exists, one channel and one number. Then:

| Day | Do |
| --- | --- |
| 1 | Choose the group and write down the number that means keep and the number that means stop |
| 2 | Agree with its organiser. Prepare the one thing you will show |
| 3 | Bring them in together, 10 to 20 people. Watch, do not explain |
| 4 | Ask everyone who left within 60 seconds why. Fix the top reason |
| 5 | Ask them to do it again. Count who does |
| 6 | Talk to three who stayed and three who did not |
| 7 | Compare with the number from day 1. Keep, change one thing, or stop |

One channel and low volume, so that you can tell what caused the result. The checklist works for ten emails or one meetup as well. Full studies and controlled tests are in [studies](references/studies.md).

## When the list is finished

1. Check that it really is: nobody ready, nobody waiting out a delay, no unread replies, no unapproved segment.
2. Look at who answered. Write down three things they share.
3. Choose one direction: the same role in a neighbouring industry, the same industry in another place, companies like the best customer, a second role at good companies, or a partner who knows them.
4. Propose it as a new segment or new companies. Keep every earlier decision and hold.
5. Follow-ups to the first list open on the date shown in `pass`.

## Ask the operator

What number would make you stop? Who came back without being asked? What have you not told me because it is bad news?

## Never

- Change two things at once, move the goal afterwards, or stop reading at the good number.
- Call a lift "caused by" something without a comparison.
- Add volume to fix a product people leave.
- Keep real names in the tester log.

## Example

"Is this working?" on Field Notes: "31 emails, 4 answers, 2 meetings, 1 pilot since 1 December. Of 11 people at the association visit, 5 stopped within a minute, and 4 of them said the app asked for an account first. Six finished and 4 came back. The pitch is fine; the first minute is not. I would remove the account step and invite the same group again on Tuesday. Keep if 6 of 11 finish. Agree?"

## Finish

Report the counts, the first broken step, the decision, the one change, the number and the date. Give a lesson an expiry date. Save the handoff as described in `autogtm`. The next step is whichever skill makes that one change.
