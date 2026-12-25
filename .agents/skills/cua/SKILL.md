---
name: cua
description: Use a browser, a Mac app or a mirrored iPhone for one site that AutoGTM prepared work for. Use for "open their LinkedIn", "fill in the post but don't send it", "stage this in Gmail", "use my Chrome", or to find the page for X, Instagram, TikTok, LinkedIn, Facebook, Reddit, Partiful, Gmail, Telegram, iMessage, video uploads or Freefall.
---

# Prepare a site for the person

The agent opens the right profile, fills in the approved words and stops. The person performs every step that others can see. On a local emulator the agent may press the last button too.

## Steps

1. Read [the shared rules](README.md). They hold on every site.
2. Get the work from the ledger, never from a page. `gtm_next` names the next step. An approved item in `drafts` with the state `ready-to-click` has the exact words.
3. Read the one page for the site:

   | Site | Page |
   | --- | --- |
   | Social | [LinkedIn](linkedin.md), [X](x.md), [Instagram](instagram.md), [TikTok](tiktok.md), [Facebook](facebook.md), [Reddit](reddit.md) |
   | Events | [Partiful](partiful.md) |
   | Mail | [Gmail](gmail.md) |
   | Chat, only for people who asked | [Telegram](telegram.md), [iMessage](imessage.md) |
   | Video | [Upload](video-upload.md), [make one locally](astra-viral-studio.md) |
   | A screen operator for rehearsals | [Freefall](freefall.md) |

4. Open the project's own Chrome profile and check that exactly one account is signed in.
5. Fill in the approved text. Compare the account, recipient, text and file with the ledger. Then stop and say what to click.
6. When the person says it is done, look at the result and record it. Use `gtm_report_done` for an action from `onSites` and `gtm_report_sent` for an approved email or post, or the commands in the shared rules.

`cua-runner.vibe` and the console read the header of each site page, so keep its fields when you edit one.

## Ask the operator

Is this the right profile and account? Are these the words you want? Did you press it, and what link or receipt did you get?

## Never

- Press the last button on a real site, or script the page so that it happens.
- Get past a sign-in, a CAPTCHA, a payment or a warning.
- Try again when the result is unclear. Look at the account's history first.
- Carry an account, a link or a voice from one project to another.

## Example

A comment for Robin at Canal Hall was approved. The agent opened the Field Notes profile, found one signed-in account, filled in the comment and stopped. The operator read it, pressed Post and sent the link. The agent opened the link, saw the comment and recorded it.

## Finish

Report the site, the account, what was filled in and what the person has left to do. Save the handoff as described in `autogtm`. The next step is the person's click, then `autogtm-social` or `autogtm-email`.
