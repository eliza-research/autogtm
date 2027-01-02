---
name: 05-gtm-signals
description: Capture, score, and route live buying signals, switching-pain queries (`repeat_query`), Reddit/HN/GitHub/hiring/funding/PR triggers, and T-21d event/CfP/grant deadlines with eligibility verdicts -> Homou tasks & deals. Also where demand research is recorded: forum and Reddit posts in buyers' own words, search trends, hashtag sizes, top short videos, creator and competitor accounts on Instagram and TikTok, and a weekly snapshot of them. Active when `signals` or `events` modules are enabled.
---

# Step 05 — Live Buying Signals, Switching Triggers & T-21d Deadlines (`05-gtm-signals`)

**Primary Tool:** `gtm_signals` (`gtm signals ...`)  
**Native Homou Companion:** `homou_companies`, `homou_deals`, `homou_tasks_notes`  
**Module Tier:** Toggleable (`signals` and/or `events`; switch on with `gtm setup modules.enable --module signals`)

## When to Use
- Finding accounts that have an **observable reason to act this week**.
- Polling the `repeat_queries` of active segments (`02-gtm-markets`) across Reddit, Hacker News, GitHub Issues/PRs, job boards, funding announcements, and competitor threads.
- Tracking conference CfPs, speaking slots, grant applications, or RFPs (`events` module) with **T-21d** alerts and explicit eligibility verdicts.
- Researching demand before there is anybody to write to: what buyers say on forums and Reddit, what they search, which hashtags and short videos they watch, and which creators and competitors they follow (section 5, the `demand-signals` card of the board).

## Step-by-Step Workflow

### 1. Run High-Intent Switching-Signal Queries (`repeat_query`)
Give every signal its `--source-adapter` and `--external-id`: the same pair is saved only once. The `--kind` says what it is:
- **Reddit / Hacker News / Forums (`switching_pain`):**
  - `"<incumbent> alternative" OR "<incumbent> pricing" OR "<incumbent> outage"`
  - `"anyone else hitting <pain>"` / `"migrating off <incumbent>"` / `"waitlist"`
- **GitHub Issues, PRs & Releases (`pr_finding`, `security_report`, `repo_signal`):**
  - Open issues complaining about missing capability your product solves.
  - Value-first findings: reproducible bug fix, performance bottleneck, broken docs/funnel, or security finding delivered directly on Touch #1.
- **Hiring & Job Descriptions (`hiring`, `job_post`):** New postings mentioning your exact tech stack, incumbent migration, or rapid team scaling (`3+` roles in one quarter).
- **Funding, Launches & Leadership Changes (`funding`, `exec_hire`, `product_launch`):** Fresh Seed–Series C rounds (new budget window: 14–90 days post-announcement), new VP/CTO hire (first 90 days = tool stack evaluation).
- **Content & Competitor Engagement (`content_engager`, `competitor_engage`, `pixel_repeat`):** High-fit commenters/likers from `08-gtm-content` or repeat high-intent docs/pricing page visits.
- **Organic Search (`search_query`, `ranking_change`; when the `seo` module is ON):** A query whose impressions climb, a competitor that takes a ranking you held, or a page that starts to convert, from `gtm seo report` ([`10-gtm-seo`](../10-gtm-seo/SKILL.md)). Usually a `hook` for a post or a reason to improve a page.

### 2. Score Signals (0–100), Assign Tier & Lane, Set an Expiry
- **Relevance (0–40):** Exact match to an `active` Segment's ICP and pain.
- **Authority (0–30):** From an ATL buyer (`30`), BTL champion (`20`), or company-wide announcement (`15`).
- **Intent & Freshness (0–30):** Explicit buying/switching intent within 7 days (`30`), within 14 days (`20`), passive/watch (`10`).

Then:
- **Tier:** `hot` (`>= 75` — act within 24h), `warm` (`50–74` — batch this week), `watch` (`< 50` — log only).
- **Lane:** `trigger` → personal outreach (`06-gtm-outreach`, `reply_method_4step`); `hook` → public posts (`08-gtm-content`); `opening` → a helpful public reply (`07-gtm-inbox` / `08-gtm-content`).
- **Expiry (`--expires-at`, in ms):** 7–14 days for news/social triggers, so that nobody pitches a stale event. Give `--observed-at` too when it happened earlier than today.
- **Source (`--source-url`):** Every signal needs a link that somebody can open.

### 3. Manage T-21d CfP, Event & Grant Deadlines (*When `events` Module Is Enabled*)
For conferences, speaking CfPs, accelerator cohorts, hackathons, and grants:
1. Record the exact `deadline_at` (epoch ms), the organizer (`org_id`), and what is needed (`next_step`) with `gtm signals event.upsert`. With a Homou connected it keeps one task per event there, due 21 days before the deadline.
2. Give it an **`eligibility_verdict`**:
   - **`go`:** Meets 100% of criteria and maps to an active pipeline goal → also make it a deal (`gtm crm entry.upsert --pipeline-slug events`).
   - **`conditional`:** Missing 1 prerequisite (e.g., partner co-speaker or benchmark artifact) → name that blocker in `next_step`.
   - **`no_go`:** Ineligible or off-ICP → log the reason and do not spend cycles.
3. Put every `go`/`conditional` deadline within **T-21 days** at the top of the daily standup (`01-gtm-setup`).

### 4. Turn the Best Signals into CRM Records + Drafts
- Drop any signal tied to a suppressed domain, email, or handle.
- Link `hot`/`warm` signals to their company and contact (`03-gtm-sourcing` / `04-gtm-enrichment`), then draft outreach with the trigger in it (`gtm signals stage_draft`) or use it as a content hook (`08-gtm-content`).
- `stage_draft` refuses a suppressed person, and a signal that names nobody to write to: link a contact, or pass `--email` or `--recipient-handle`. The name somebody has on one site is not taken for their page on another: pass `--recipient-handle` with the right one. The draft waits; it goes out only after a person's yes (`06-gtm-outreach`).

### 5. Research Where Buyers Already Ask and Watch (Demand Research)
This is the work of the `demand-signals` card of the board (`01-gtm-setup`), and it feeds the demand score of `02-gtm-markets` and the keywords of `10-gtm-seo`. Research shows demand and names nobody to write to, so it is kept apart: `gtm setup today` counts it as `demandResearch`, never among the new signals, and it is never a reason to promote or draft.

> **AutoGTM looks nothing up.** You read with your own tools and record what you found with its link. Use what is free first: your own search and fetch, then treg's free routes (`catalog_search` the job, and call the `:free` route when one is listed). A paid call needs a person's yes first: `gtm enrich preview` with the price, then `gtm enrich run` to record what it cost (`10-gtm-seo`, section 8). A number nobody read stays out: never write `0` for it.

**Things found once are signals** (`gtm signals record`). Set `--external-id` to the link, so that finding the same thing again saves nothing, and put the theme or the search that found it in `--repeat-query`:

| What | `--kind` | `--source-adapter` | `--external-id` | `--repeat-query` | `--lane` / `--tier` / `--score` | Where to read it |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| A post in a buyer's own words: Reddit, Hacker News, a forum, a review | `demand_post` | the site: `reddit`, `hacker_news`, `trustpilot` | the link to the post | the theme: `waitlist`, `pricing` | `hook` / `warm` / 60 | your own search and fetch; treg job "reddit search" |
| A short video among the top results of a search | `social_reel` | `instagram_reel`, `tiktok_video` | the link to the video | the search you typed | `hook` / `warm` / 50 | treg `treg.instagram.search.reels`, job "tiktok search videos" |
| An account of a creator or a competitor | `creator_account` | `instagram_account`, `tiktok_account` | the handle, without `@` | leave out | `opening` / `watch` / 40 | treg `treg.instagram.user.profile`, job "tiktok user profile" |

- **Summary:** For a post, the quote word for word, then the site and the date: `"Three weeks for a quote." (Reddit r/mlops, 2026-11-03)`. For a video, its views, length, account and the start of its caption. For an account, the handle, its followers and the day you read them.
- **`--observed-at`:** The day the post was written, in ms, not today. **`--source-url`:** always, so that somebody can open it. **`--evidence`:** what else you read, such as `{"upvotes": 41, "paraphrase": "..."}` or `{"views": 31000, "likes": 2100, "seconds": 15}`.
- **Two things behind one link** (two reviews on one page) are saved as one. Give the second its own `--external-id`, such as the link with `#review-2`.
- At least 20 dated, linked posts make the card done. Then score the demand with `gtm markets demand.record` and move the card.

**Numbers read again every week are measurements** (`gtm seo metrics.record`, with the `seo` module on): one row per source and day, with `--period-start` and `--period-end` set to the day they were read. `gtm seo report` shows the latest of each source with the change since the one before, also for each hashtag and account inside a group.

| What | `--source` | `--metrics` | Where to read it |
| :--- | :--- | :--- | :--- |
| Posts under a hashtag | `instagram`, `tiktok` | `{"hashtag_posts": {"gpucluster": 1180}}` | treg `tikhub.instagram-v1-fetch-search` with `select=hashtags`; job "tiktok hashtag" |
| Followers of a creator or competitor account | `instagram`, `tiktok` | `{"account_followers": {"gpu.dana": 2400}}` | the profile route above |
| What a search for short videos returns | `instagram`, `tiktok` | `{"reel_searches": {"gpu waitlist": {"returned": 20, "on_topic": 2, "median_views": 700}}}` | the search route above |
| A search trend index for a group of phrases | `search_trends` | `{"pain": {"gpu waitlist": {"mean": 2.7, "peak": 100, "peak_week": "2026-12-13"}}}` | treg job "search trends" (read its price first); Google Trends by hand |

Put the hashtags, followers and searches of one day into one `metrics` object for that platform. A trend index covers a period, so its `--period-start` and `--period-end` are the first and last day of the data, and `--provider` says where the index comes from, because an index is only comparable with the same source.

**The weekly snapshot.** Keep the research as files in the product's repository and load them in one step, so that the next project copies no script:
1. A watchlist (`social_watchlist`): `{"platform": "instagram", "accounts": {"creators": ["gpu.dana"], "competitors": ["rivalcloud"]}}`, with the hashtags and searches you read every week written next to it for yourself.
2. Every week, read the hashtag sizes, the searches and the followers through the free routes, and append one line to the snapshots file (`social_snapshots`, one JSON object per line):
   `{"date": "2026-12-28", "hashtags": {"gpucluster": 1180}, "accounts": {"gpu.dana": {"followers": 2400, "posts": 88}}, "reel_searches": {"gpu waitlist": {"returned": 20, "on_topic": 2, "median_views": 700, "top": [{"url": "https://www.instagram.com/reel/A1/", "username": "gpu.dana", "views": 900, "likes": 40, "seconds": 21, "caption": "Three weeks on a waitlist"}]}}}`
3. Run `gtm setup research.load`. It records every line as a measurement of its day, and the accounts and top videos of the latest line as signals. A line for another platform says `"platform": "tiktok"`.

The file that `--file` names lists the research files, every key optional, with paths read from the folder the command runs in (or `--root`):

| Key | File | Goes to |
| :--- | :--- | :--- |
| `keywords_md` | Markdown tables with the columns `Phrase` (or `Target phrase`, `Keyword`), `Monthly searches` (or `Volume`), and optionally `Difficulty`, `CPC`, `Intent`. A row without a volume is left out. `keywords_provider` names who measured; `keywords_commercial` is a regular expression for the project's own comparing words, such as `for seniors` | `gtm seo keyword.upsert` |
| `competitors_csv` | Columns `company`, `product`, `url`, `strengths`, `weaknesses_from_reviews`, `source_date`; any other column, such as a price, is kept under the competitor's metrics | `gtm seo competitor.upsert` |
| `demand_signals` | `{"signals": [{"url", "source", "date", "quote", "paraphrase", "theme", "upvotes", "comments"}], "search_trends": {"source", "period_start", "period_end", "note", "groups": {...}}}` | `gtm signals record` (`demand_post`), `gtm seo metrics.record` (`search_trends`) |
| `social_watchlist`, `social_snapshots` | As above | `gtm seo metrics.record` (the platform), `gtm signals record` (`creator_account`, `social_reel`) |

Loading again adds nothing: keywords, competitors and measurements are updated in place and a signal is saved once per link. The answer says what was `read` and `added`, names rows that share one link or one domain under `sharedLinks` (two products on one domain are one competitor), lists what could not be saved under `failed`, and says under `skipped` when the `signals` or `seo` module is off. It reads files and writes to this project only: nothing is looked up, sent or spent.

## Commands

No `gtm` command, but a clone of AutoGTM? Write `pnpm gtm` there instead of `gtm`.

```sh
# 1. Record a switching-pain or hiring signal
gtm signals record --workspace-id <slug> \
  --pipeline-slug gpu-sales \
  --org-id <org_id> \
  --segment-id <segment_id> \
  --kind hiring \
  --lane trigger \
  --tier hot \
  --score 88 \
  --source-adapter github_jobs \
  --external-id "job-2026-12-24-acme" \
  --source-url "https://acme.example/careers/infra" \
  --repeat-query "H200 bare metal cluster engineer" \
  --expires-at 1799280000000 \
  --summary "Hiring 3 GPU cluster engineers citing AWS H200 queue bottlenecks"

# 2. List signals by pipeline, status, or kind
gtm signals list --workspace-id <slug> --pipeline-slug gpu-sales --status new
gtm signals list --workspace-id <slug> --kind event_deadline

# 3. Track an event / CfP / grant deadline
gtm signals event.upsert --workspace-id <slug> \
  --pipeline-slug events \
  --org-id <org_id> \
  --title "OCP Summit Bare-Metal Attestation Talk" \
  --deadline-at 1799971200000 \
  --eligibility-verdict go \
  --next-step "Submit 300-word abstract before T-21d cutoff"

# 4. Turn a hot trigger into a draft that waits for a yes, or dismiss noise
gtm signals stage_draft --workspace-id <slug> --signal-id <signal_id> --contact-id <contact_id> --channel email \
  --subject "h200 cluster queue" \
  --body $'Dana, saw Acme is hiring 3 GPU infra engineers. Worth a 2-min capacity sheet?\n\nReply STOP to opt out.'
gtm signals dismiss --workspace-id <slug> --id <signal_id>

# 5. Demand research: a post in a buyer's own words, a top short video, an account to watch
gtm signals record --workspace-id <slug> \
  --kind demand_post --lane hook --tier warm --score 60 \
  --source-adapter reddit \
  --external-id "https://www.reddit.com/r/mlops/comments/abc123/" \
  --source-url "https://www.reddit.com/r/mlops/comments/abc123/" \
  --repeat-query waitlist \
  --observed-at 1793664000000 \
  --evidence '{"upvotes":41,"paraphrase":"An ML lead waits three weeks for a quote on dedicated GPUs"}' \
  --summary '"Three weeks for a quote." (Reddit r/mlops, 2026-11-03)'
gtm signals record --workspace-id <slug> \
  --kind social_reel --lane hook --tier warm --score 50 \
  --source-adapter instagram_reel \
  --external-id "https://www.instagram.com/reel/A1/" \
  --source-url "https://www.instagram.com/reel/A1/" \
  --repeat-query "gpu waitlist" \
  --evidence '{"views":900,"likes":40,"seconds":21}' \
  --summary "900 views, 21 s, @gpu.dana: Three weeks on a waitlist"
gtm signals record --workspace-id <slug> \
  --kind creator_account --lane opening --tier watch --score 40 \
  --source-adapter instagram_account \
  --external-id gpu.dana \
  --source-url "https://www.instagram.com/gpu.dana" \
  --evidence '{"followers":2400,"group":"creators"}' \
  --summary "@gpu.dana: 2400 followers on 2026-12-28 (creators)"
gtm signals list --workspace-id <slug> --kind demand_post

# 6. The weekly snapshot: hashtag sizes, followers and searches of one day, and a search trend index
gtm seo metrics.record --workspace-id <slug> \
  --source instagram \
  --period-start 2026-12-28 \
  --period-end 2026-12-28 \
  --provider "treg free routes" \
  --metrics '{"hashtag_posts":{"gpucluster":1180},"account_followers":{"gpu.dana":2400},"reel_searches":{"gpu waitlist":{"returned":20,"on_topic":2,"median_views":700}}}'
gtm seo metrics.record --workspace-id <slug> \
  --source search_trends \
  --period-start 2026-01-04 \
  --period-end 2026-12-31 \
  --provider "DataForSEO Trends through treg, United States, weekly" \
  --metrics '{"pain":{"gpu waitlist":{"mean":2.7,"peak":100,"peak_week":"2026-12-13"}}}'
gtm seo report --workspace-id <slug>

# 7. Or load the project's research files in one step; loading again adds nothing
gtm setup research.load --workspace-id <slug> --file gtm/research.json --segment-id ai-infra-ctos
```

As a tool call every flag is an input with `_` for `-`: `gtm_signals` `{"op": "list", "workspace_id": "<slug>", "pipeline_slug": "gpu-sales", "status": "new"}`. Loading research is `gtm_setup` `{"op": "research.load", "workspace_id": "<slug>", "file": "gtm/research.json", "segment_id": "ai-infra-ctos"}`.

## Next Skill Handoff
- **`trigger` signals with a known contact:** [`06-gtm-outreach`](../06-gtm-outreach/SKILL.md).
- **New accounts without decision makers:** [`04-gtm-enrichment`](../04-gtm-enrichment/SKILL.md) first.
- **`hook` signals (when `content` module is ON):** [`08-gtm-content`](../08-gtm-content/SKILL.md).
- **Demand research:** the demand score in [`02-gtm-markets`](../02-gtm-markets/SKILL.md), keywords and measurements in [`10-gtm-seo`](../10-gtm-seo/SKILL.md), and creators worth learning from in [`11-gtm-influencers`](../11-gtm-influencers/SKILL.md).
