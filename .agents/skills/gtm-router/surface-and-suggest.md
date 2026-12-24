# Surface & Suggest Operator Loop

AutoGTM agents never run silently in the background firing outreach. Every session follows **Surface → Prioritize → Suggest One Next Play → Wait for Human OK**.

## 1. Surface live ground truth (read-only)

Read the connected `--live` MCP tools (or inspect Clean HQ **Today**):

1. `gtm_crm_summary` — canonical contacts, open/won deals, overdue follow-ups (`nextOn`), agenda blockers, and reconciled queue counts.
2. `gtm_approval_queue` (`op: "list"`, `status: "pending"`) — exact drafts waiting for a human OK.
3. `gtm_triage` (`op: "list"`) — unread human replies (`needs_reply` / `hot_update`) and pending STOP fences.
4. `gtm_signals` (`op: "list"`) — newest `hot` and `warm` intent signals.
5. `gtm_activity` (`op: "list"`) — recent synced sends, posts, and replies across connected accounts.

Summarize state in one crisp line matching Clean HQ **Today**:
> *X drafts wait for your OK · Y hot replies need you · Z open deals · N intent signals.*

## 2. Choose the single highest-leverage next play

Always clear safety holds, STOP requests, and hot human replies before proposing net-new outreach. Then recommend **one** bounded play:

- **Demand Check:** Validate whether buyers actively search or ask about the problem using `gtm_signals`, `problem-study`, and `discovery` before writing cold sequences.
- **AEO / ACO Audit:** Run `robots-audit`, `discovery`, `visibility`, and `search-performance` to verify search engines and AI assistants can crawl, cite, and understand the offer page.
- **5-Step Segment Outbound:** When demand is proven and holds are clear, follow [Shaw's 5-Step Outbound](shaw-5step.md) for one segment.
- **Off-X Content & Spoofs:** When the product spreads better via video, demos, or community threads (YouTube, TikTok, IG Reels, Reddit, Whop), stage link-free main copy + first-reply proof in Clean HQ **Post Desk**.
- **Inbox & Deal Follow-Up:** When open deals or `needs_reply` threads sit idle, draft crisp replies in `gtm_triage` and update follow-up dates in **People → Deals Pipeline**.

## 3. Hand back a concrete choice

End every turn with:
1. Top 1–3 items ready for `Approve` / `Skip` / `Copy` in Clean HQ **Today**.
2. Any active holds, stale sync channels, or missing setup (`pnpm -s gtm connect` / `pnpm -s gtm connections`).
3. One concrete recommended next action and who owns the OK.

Never send, post, publish, or spend autonomously (`armed: false`, `autoSend: false`, `liveSends: 0`).
