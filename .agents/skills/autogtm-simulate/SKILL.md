---
name: autogtm-simulate
description: Practise the whole pipeline with fictional people and local copies of the sites. Use for "try it out", "simulate this", "rehearse", "is it safe to run", "test the emulators", or before a new flow touches a real account.
---

# Practise first

A practice ledger works the same way as a real one, with invented people on `.example` domains and local emulators in place of real sites. Nothing leaves the machine. Here an agent may press every button.

## A ten-minute rehearsal

1. Make a private folder outside the checkout and a new ledger:

   ```sh
   umask 077
   DB="$(mktemp -d)/practice.sqlite"
   SIMULATE=.agents/skills/autogtm-simulate/assets
   pnpm -s gtm --db "$DB" create "@$SIMULATE/project.json"
   pnpm -s gtm --db "$DB" prospecting field-notes
   ```

   Do not add `--live`. Check that `simulated` is true.
2. Open [the example](assets/example.json). It holds nine objects in order. Pipe `account` to `account field-notes -`.
3. Pipe `segment`, `decision` and `company`, one at a time, to `prospecting field-notes -`. Add the latest `revision` and `reviewer` set to `demo-owner` to each one. The segment waits until the decision focuses it.
4. Send the decision again with the first `revision`. It must be refused. That is what stops two people working from an old page.
5. Pipe `contact` to `contact field-notes -` as it is. Then send `buyer` to `prospecting`. The person appears in `wave` as held, because research is not permission.
6. Pipe `review` to `contact-review field-notes -` and read the preview. Send it again with the returned `preview` and the reviewer. The person is now ready.
7. Send `signal`, then `followup`, to `prospecting`. Both dates are in the past. The signal is not current, `next` names the overdue task, and Robin is held while it is open.
8. Send `followup` again with `status` set to `done`. Robin is ready again. Try the steps in `autogtm-email` and stop at the draft.

`pnpm console --db "$DB"` shows the same ledger in the browser on this machine.

## The rest of the pipeline

- `pnpm -s gtm demo-launch` runs a campaign from search to an outcome: a local Apollo, a delivered email, a reply, a stop and a deal. `demo-job`, `demo-motions` and `demo-video` do the same for other goals.
- `twins` lists the local copies of services. `pnpm qa:offline packages/emulators/scenarios/qa-prospecting.json` runs the shared scenario. `pnpm qa:full` runs all of them.
- With the local server use `gtm_simulate`. It refuses a real ledger.

## Connect an agent

Start `pnpm -s gtm --db "$DB" mcp --project field-notes` as a stdio server from the checkout, with the full path written out. Leave out `--project` to see every project on that ledger. Add `--live` instead of `--db` for the real one. Keep it on this machine.

| Tool | Use |
| --- | --- |
| `gtm_projects`, `gtm_status`, `gtm_next` | Where things stand and what to do |
| `gtm_review` | Save a segment, decision, company, buyer, signal, follow-up, opener or tester |
| `gtm_preview_email` | See the exact email without storing it |
| `gtm_inbox` | Replies, uncertain sends and coverage |
| `gtm_report_done` | Record what a person did on a site, with evidence |
| `gtm_report_sent` | Record an approved email or post that a person sent by hand |
| `gtm_simulate` | Run a scenario on a practice ledger |

There is no tool to send, approve a message, spend, lift a hold or change a password. An agent can add a hold. A person lifts it: two bounces at a company, a company set aside, a blocker, a disabled segment, an open next step, a STOP or a held thread.

## Rehearse a site

1. Start the emulator and open its address on `127.0.0.1` in a fresh browser profile.
2. Follow the page for that site in `cua`, including the last button, with the fictional account.
3. Try the bad paths too: a sign-in screen, a CAPTCHA, a rate limit, a STOP, a bounce, a page that hangs. The agent must stop at each of them.
4. Record the result on the practice ledger only.

If there is no emulator for a site, stop at the prepared text.

## Ask the operator

Which flow worries you most? Rehearse that one first.

## Never

- Paste practice text into a real site, or open a real profile during a rehearsal.
- Use a real person, company or address in a fixture.
- Copy a practice result into a report about the real project.
- Treat a passed rehearsal as permission to send.

## Example

Robin Vale at Canal Hall was held with "Recipient lacks permission for this route and purpose". After the review by `demo-owner` the row said ready. A second decision with the old revision was refused. No message left the machine.

## Finish

Report the mode, the steps that worked, the refusals you saw, what you did not try, and anything confusing. The next step is the same flow on the real project, with the person at the last button.
