---
name: autogtm-jobs
description: Search for a job or gigs when the person is the product. Use for "find me a job", "apply to these", "what openings are there", "answer the application questions", "find me gigs", "write a proposal", or to recruit for a role.
---

# Find work

The person is the product. A few well-chosen applications with a real introduction beat a hundred forms. The agent finds, prepares and tracks. The person confirms facts, holds the switches and owns every word sent in their name.

## Set up once

1. Create the project in `job` mode with `autogtm`. The shape is `packages/engine/fixtures/launch/job-search.json`.
2. Read what is still unanswered: `pnpm -s gtm --live setup PRODUCT '{"op":"questions"}'`. The person answers in an owner-only file or on stdin, never on the command line: `{"op":"answer","id":"legal_first","value":"Sam"}`. They may skip a question.
3. The person imports `answers` profiles and earlier applications with `apply` and `{"op":"history", ...}`, so that nothing is sent twice.
4. Agree on five things in one line each: role, level, place, pay floor and what they will not do.

## Work the search, every day

1. Read `pnpm -s gtm --live apply PRODUCT '{"op":"status"}'` and `agenda PRODUCT`. Deal with what waits for the person first:

   | Stage | The person does | Then |
   | --- | --- | --- |
   | `ForOwner` | Sends it on the employer's site, or signs in when the reason names an account site | `finish`, or `{"op":"sign-in","id":"ID"}` then `{"op":"signed-in","id":"ID"}` |
   | `NeedsAnswers` | Answers the missing fact | `answered` |
   | `Uncertain` | Checks whether it arrived. Never try it again | `settle` |
   | `Blocked` | Compares it with the earlier application | `requeue` only when they differ |

2. Find openings with `openings PRODUCT`, `job-watch PRODUCT` or a posting the person sends you. Take at most five employer boards in a batch. Open the employer's own page: is it still open, when does it close, does the person meet the must-haves?
3. Choose up to five. For each, name the strongest requirement and the piece of the person's work that proves it. `role-review PRODUCT` compares saved openings with their preferences.
4. Before applying, look for the hiring manager and anyone the person knows there. Use `autogtm-warm`, then `autogtm-email`. One short message about a real problem in the posting does more than a letter.
5. Queue it with `apply` and `{"op":"add", ...}` including `titleBps`, `descriptionBps` and `resumeBps`. `{"op":"run"}` fills forms from the person's records and lists missing facts.
6. When a question asks for writing, save a draft with `answers` and `{"op":"draft"}`, with its `kind`, `target` and `text`. Use only facts in their records. The person approves each version at their own terminal.
7. Track interviews, offers and rejections with `{"op":"confirm", ...}`. For an interview use the call steps in `autogtm-deals`. Send thanks the same day.

`application PRODUCT` prepares a packet with evidence that the person sends by hand. Record it afterwards with the `report` it names, so that `apply` never repeats it.

## Switches that belong to the person

The live switch `{"op":"switch","live":"SUBMIT LIVE"}`, the daily limit, the pause, handing over a staffing agency or a kind of account site, turning LinkedIn reading on, signing in at a site, importing earlier applications, `settle`, `requeue` and `finish`. Never type these for them. Give them the exact command and the `id`.

## Gigs and hiring

- Freelance gigs, proposals, a service list and a small network: read [gigs](references/gigs.md).
- Filling a role for an employer: read [recruiting](references/recruiting.md).

## Ask the operator

Is every fact true and current? Which employers must not know you are looking? What would make you say no to an offer? Who would speak for you?

## Never

- Invent experience, dates, a qualification, a right to work or a salary.
- Answer questions about health, ethnicity, religion or criminal record unless the person gave that exact answer for this purpose.
- Solve a CAPTCHA, enter an emailed code or create an account.
- Apply to the same opening twice, or send the same letter to two employers.

## Example

Sam wants a remote documentation role. Of nine openings, four were closed or repeated and two needed a degree Sam does not have. For Acme Tools the posting complains about outdated guides. Sam has a tested SDK tutorial, so that goes first in the letter. A former colleague works there. Next: Sam asks her for a word with the manager before the form goes in.

## Finish

Report openings kept and dropped, what waits for the person, and interviews ahead. Save the handoff as described in `autogtm`. The next step is the nearest closing date.
