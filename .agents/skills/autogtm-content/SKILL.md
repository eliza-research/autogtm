---
name: autogtm-content
description: 'Plan, write and check what a project publishes on its own accounts: posts, videos, articles, ads and launch pages. Use before suggesting any post or caption, such as "write a post", "what should we post this week", "make a launch video", "start a blog", "run ads", "test this idea with a waitlist", or "how did that post do".'
---

# Make something worth showing

Show the real thing working and ask for one action. The agent prepares everything up to the last button. The person publishes.

## Steps

1. Choose one audience question from the approved segment. Good sources are replies, objections and reasons people left.
2. Choose the smallest format that answers it:

   | Goal | Format |
   | --- | --- |
   | Show that it works | A 15 to 38 second screen recording |
   | Teach something | A short tutorial or an article |
   | Build trust | A founder's note about a real decision |
   | Reach a new group | Something made with a creator they already follow |
   | Test an idea before building | A waitlist page, see below |

3. Get the proof first: a recording, a number with its source, a customer's words with written permission. No proof, no post.
4. Write it with the operator in the project's voice. Open with the point. One idea, one action, no hashtags unless the place uses them. Cut anything a reader would call generated.
5. Check claims against the project's approved list, rights to every picture, voice and song, captions, alt text, and the AI label for synthetic media.
6. Prepare the platform version. Limits and upload steps are in `autogtm-social`. For a video read [the video guide](../cua/astra-viral-studio.md). For measuring, ads and several edits read [release and measure](references/release-and-measure.md).
7. Save the exact text as a draft, see the commands below. The operator reads and approves it. Give them the file, the text, the link and the account. STOP BEFORE POST. They publish and send you the link.
8. Look at results after 24 and 72 hours. Count people who took the action, not views.

Two or three posts a week from one account beats daily posts nobody finishes. Post from the project's own accounts. A made-up presenter must be labelled as one, with a real person to contact.

## Commands

Run each one as `pnpm -s gtm --live --db "$DB" COMMAND PRODUCT @file.json`. The agent never runs `approve`.

| Step | Command and input |
| --- | --- |
| Save the draft | `draft` with `id`, `accountId`, `channel`, `kind` as `post`, `target` as `public`, `body`, `source`, `campaign`, `review` and `rights`. Add `asset` for a picture or video registered with `asset` |
| Use a post an earlier version saved | `earlier` with `op` as `post`, its `id`, `accountId`, `campaign`, `review` and `rights` |
| Approve, a person only | `approve` with `id`, `fingerprint` and `reviewer` |
| See what waits | `gtm_next` lists `posts.toApprove`, `posts.held` and `posts.toPublish`. `gtm_status` and `prospecting` list every post |
| Preview the steps on the site | `cua-handoff` with `op` as `prepare`, `previewOnly`, `id` and `fingerprint` |
| Record what the person published | `gtm_report_sent` with `actionId`, `digest`, `by`, `sender`, `sentAt` and the link as `evidence`, or `cua-handoff` with `op` as `record`, `id`, `fingerprint`, `reviewer`, `sender`, `sentAt` and `postUrl` |

## Test an idea with a waitlist

1. Write down, before anything is published: the audience, the promise, the number that means yes, the number that means no, the budget and the end date.
2. Make one page that says honestly what exists today and what does not. Ask for an email address and one question: "What do you do about this now?"
3. Make one short video or post that leads to it. Show it to one group.
4. On the end date compare with the number you wrote down. Do not move it.
5. A sign-up is interest. Call ten of them. A deposit or a booked trial is worth more. Build only what they would use this month.

A crowdfunding launch follows the same steps, with the delivery risk stated on the page.

## Ask the operator

What is the one thing you want people to do? What may we show? Whose voice is it? Is there money for this, and how much is the limit?

## Never

- Press Post, Publish, Boost or Pay.
- Invent a testimonial, customer, number, partner or urgency. Never fake a screen.
- Use music, footage, faces or voices without the right to.
- Put an advert in a community that did not ask. Read `autogtm-community` first.
- Raise an ad budget from a small lucky sample.

## Example

Field Notes was asked four times how long a walk takes. The answer became a 24-second clip: one visitor, one stall, the audio playing, captions burned in. Main text: "one market. eleven stalls. nineteen minutes." The first reply holds the link and says it works only in English for now. The operator posted both. After 72 hours: 3,100 views, 41 visits, 6 sample requests. The sample requests are the number that counts.

## Finish

Report the piece, its proof, what is still missing for approval, the action you will count and the day you will look. Save the handoff as described in `autogtm`. The next step is the person publishing, then `autogtm-learn`.
