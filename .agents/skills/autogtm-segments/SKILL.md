---
name: autogtm-segments
description: Decide who a project is for and what to say to them. Use before answering any question about which customers, industries, places or kinds of company fit a project best, even if the answer seems to be in the project's own files, such as "who are our customers", "who would pay for this", "which type is the best fit", "what markets should we go after", "write the pitch", "focus on X", "drop X", or when a project has no approved audience yet.
---

# Choose the people and the pitch

A segment is one group of people with one problem, one pitch and one ask. Nothing else in the pipeline moves until a person has approved a segment.

## Steps

1. Read what exists: `pnpm -s gtm --live prospecting PRODUCT` for `segments`, and `pnpm -s gtm --live audiences PRODUCT` for the audience IDs a segment may use.
2. Study the product as it is today. Read its site, its approved claims and what the operator tells you. A private design or a waitlist shows intent, not a working product.
   When nobody has shown that people want this, run the [demand check](references/demand.md) first.
3. List every group that could matter, then cut. Consider the people who pay, use, approve, partner, contribute, invest and talk to an audience. For a market with two sides, write each side separately: what the person offering work wants is not what the person doing it wants. [Use cases](references/use-cases.md) has a starting list for seven kinds of project.
4. Ask of the list: which kind of customer is the best fit? For each group answer in one line each: the costly problem, how they cope today, why now, who decides, where to find fifty of them, and what would prove you wrong.
5. Rank by how soon someone could say yes, how much it is worth and how easily you can reach them. Offer the operator three at most and say which one you would start with. Prefer a small group that already meets or talks over a large vague market.
6. Write the pitch and ask with the operator. The pitch is one sentence that names the problem and what you do about it. The ask is one small question with an easy answer. Read them out loud. The person's opening line comes later, in `autogtm-email`.
7. Save the proposal. Pipe it to `pnpm -s gtm --live prospecting PRODUCT -`, or call `gtm_review`:

   ```json
   {"op":"segment","id":"AUDIENCE_ID","name":"Covered markets","problem":"Visitors leave the quiet stalls early","roles":["Market director"],"pitch":"We make a self-guided audio walk that leads visitors past every stall.","ask":"Could I send you a two-minute sample?","evidence":"Interview notes, 2 December","reviewer":"ALIAS","revision":"LATEST"}
   ```

   Add `followup` with its own `pitch` and `ask` for the single later email, if the operator wants one.
8. Show the operator the exact words and ask for a decision. Record it with `{"op":"decide","id":"AUDIENCE_ID","status":"focused"}`, plus the fresh `revision` and `reviewer`. Use `approved`, `focused` or `disabled`.

## How it behaves

- Every write needs the `revision` you last read. If it is refused as out of date, read the view again and check what changed. Do not just resend.
- Editing a segment sends it back to review and cancels its approval.
- When any segment is focused, only focused ones are worked on. A disabled one stops everywhere.
- Choose an `id` from `audiences`. If you see "Choose an existing audience ID", either use one of those or add an audience with `brief-review PRODUCT`: preview the changed `brief` with a `reason`, show it, then repeat with `preview` and `reviewer`. If you see "Revisit the segment against the current product brief", propose the segment again.
- Use one to eight `roles`. Fields are single lines of up to 320 characters. Pitch and ask must read well joined by one space, without a link.

## Ask the operator

- Who has already paid, used it twice or asked for it? Start there.
- What can we show this week?
- Who must we leave alone: current customers, partners, competitors, friends of the company?
- For a two-sided market: which side is harder to get? Work on that one first.

## Never

- Approve your own proposal. The decision belongs to a person.
- Invent customers, numbers, urgency or features. Mark a guess as a guess.
- Reuse one pitch for two groups, or one brand's proof for another.
- Treat an approved segment as permission to contact anyone.

## Example

Field Notes sells audio walks. Its candidates were market directors, city tourism offices, stallholders and tour guides. Stallholders have the problem but no budget. Tourism offices buy once a year. Market directors decide alone and there are 40 in the region, so they go first.

Pitch: "We make a self-guided audio walk that leads visitors past every stall." Ask: "Could I send you a two-minute sample?" It would be wrong if directors say footfall in the quiet aisles is not their job.

## Finish

Give the operator a short table: group, problem, pitch, ask, who decides, what would disprove it, decision. Save the handoff as described in `autogtm`. The next step is `autogtm-prospects` for the first focused segment.
