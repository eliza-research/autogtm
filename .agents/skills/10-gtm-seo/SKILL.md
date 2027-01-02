---
name: 10-gtm-seo
description: Run AutoGTM v2's organic search loop when the `seo` module is enabled. Research the keywords buyers type and score them by intent, volume and difficulty, analyze who ranks and why, write blog posts and landing pages for the website with Claims linting and search basics, follow each published page until Google has indexed it, and record what Search Console and Google Analytics measured, and what search trends, hashtags and accounts on Instagram or TikTok show week by week. Uses treg for live search data when it is connected.
---

# Step 10 — Organic Search: Keywords, Competitors, Pages, Indexing & Analytics (`10-gtm-seo`)

**Primary Tool:** `gtm_seo` (`gtm seo ...`)  
**Data Companion:** `treg` MCP (`catalog_search`, `catalog_get`, `call`) for keyword, ranking, backlink, Search Console and Analytics data; `gtm_enrich` records what a paid lookup cost  
**Module Tier:** Toggleable (`seo`; switch on with `gtm setup modules.enable --module seo`)

> **`gtm seo` looks nothing up and publishes nothing.** You look up with your own tools and record what you found with its source. A person puts a page on the website and asks Google for indexing. A number nobody looked up stays out: never write `0` for it.

## Where This Sits in the Pipeline
Outreach (`03`–`07`) writes to people. This step lets people find the product themselves, and it runs beside the others, not after them:
- **After `02-gtm-markets`:** Its Segments, `repeat_queries` and AEO audit are the seed for keywords and page ideas. What you learn here goes back into the demand score and the Claims Register.
- **Beside `08-gtm-content`:** A page lives on the website and is found by search; a post lives on a platform and is found in a feed. Announce a published page with a post there.
- **Into `05-gtm-signals`:** A query that climbs, a competitor that takes a ranking, or a page that converts is a signal.

## Inputs & Prerequisites
- At least one `active` or `testing` Segment with its ICP and pain (`02-gtm-markets`), and the Claims Register when `claims` is ON.
- The website: its address, and the folder of its code when you are to write page files.
- **Live data.** With treg connected (`gtm setup connect` prints its settings) search its catalog by the job, read the price, then call. Search Console and Google Analytics are free there once a person has connected the Google account that owns the property. Without treg, use your own search and fetch tools and what the person exports from Search Console.

| Job | treg tool (ids change: `catalog_search` the job first) | Cost |
| :--- | :--- | :-: |
| Queries and pages the site already gets | `google-search-console.performance` | free |
| Whether Google has a page | `google-search-console.url_inspection`, `google-search-console.sitemaps` | free |
| Sessions and conversions by page or channel | `google-analytics.report` | free |
| Search volume, CPC, difficulty | `treg.google.keywords.volume` | paid |
| Who ranks for a query | `treg.google.serp.organic` (a few free calls a day as `:free`) | free, then paid |
| What a domain ranks for | job `google.domain.ranked_keywords` | paid per row |
| Who competes with a domain in search | job `google.domain.competitors` | paid per row |
| Backlinks and referring domains | `treg.web.backlinks.summary` | paid |

## Step-by-Step Workflow

### 1. Say Which Website This Is
Save the address, the Search Console property (`sc-domain:example.com` or a URL prefix), the Analytics property id, and where the page files live. Then check the ground before you build on it:
- **Search Console:** The property is verified and a sitemap is submitted. No property yet means a person verifies the domain first.
- **Analytics:** The measurement tag (`G-...`) is in the page source of the live site, and the event that counts as a conversion (signup, demo request) is marked as a key event. Record what is missing as the first thing to fix; do not guess a property id.
- **Crawl basics:** `robots.txt` lets search engines in, the sitemap lists the live pages, and pages answer `200` with their text in the HTML. The AI-search half of this is the AEO audit in `02-gtm-markets`.

### 2. Research Keywords (Free Sources First)
Collect candidates, then look up numbers only for the ones worth it:
1. **What the site already gets (free):** Search Console queries from the last 28 days. A query at position 5–30 with real impressions is the cheapest win: a page exists and needs to be better.
2. **What buyers say:** The posts, hashtags and searches of the demand research (`gtm signals list --kind demand_post`, [`05-gtm-signals`](../05-gtm-signals/SKILL.md), section 5), each Segment's `repeat_queries`, the wording of pain quotes from `02`, objections from `07-gtm-inbox`, and questions under your posts.
3. **What competitors rank for:** Their ranked keywords that you have no page for (step 3).
4. **Numbers:** Volume and difficulty for the shortlist. Give each keyword its **intent**: `transactional` (ready to buy or sign up: "quote", "pricing", "buy"), `commercial` (comparing: "best", "vs", "alternative"), `informational` (learning: "what is", "how to"), `navigational` (looking for one brand).

`gtm seo keyword.list` ranks them by score = intent (40 / 30 / 20 / 10) + volume (0 below 10 searches a month, 10 from 10, 20 from 100, 30 from 1000, 40 from 10000) + (100 − difficulty). A keyword without volume or difficulty has no score and is listed last. Group keywords that one page can answer under one `--cluster`, tie them to a Segment with `--segment-id`, and mark what you decided against as `dropped`.

### 3. Analyze Competitors
Two kinds matter, and they are often different companies: who the buyer compares you with (`direct`, `indirect`), and who holds the rankings you want (`search`: often a directory, a review site or a blog).
- **Who ranks:** For the top keywords, read the first ten results. Note the kind of page that wins (comparison, tool, guide), how deep it goes, and what it leaves out.
- **Their footprint:** Ranked keywords, the pages that bring them traffic, backlinks and referring domains. Save the numbers under `--metrics` with the source.
- **Their position:** Read their homepage and pricing. Save how they position, what they are strong at and where they are weak, in words a salesperson could use.
- **What follows:** A gap they leave becomes a keyword and a page. A claim about them goes on a page only as a verified `say` with its source; an unverified one belongs in `dont_say` (`02-gtm-markets`). Excluding a competitor's people from outreach is a `competitor_conflict` STOP (`03-gtm-sourcing`), not this.

### 4. Write Pages
One page per cluster, with the kind that fits the intent: `landing_page` for transactional, `comparison` for commercial, `blog_post` for informational, `docs` for how-to that belongs to the product.
- **Answer first:** The first paragraph answers the query in two or three sentences. Then the proof, then the detail. That is what a search result and an AI answer quote.
- **Real substance:** Numbers, steps, screenshots, a worked example, an honest "not for you if". No filler written around a keyword.
- **Search basics (checked on every save):** A title of 15–60 characters that contains the target keyword, a description of 50–160 characters, a path, and at most one `# ` heading in the text, because the title is the first. `--meta-title` is the title for the search result when it should differ from the headline.
- **Links:** From this page to the product and to two or three related pages, and from older pages to this one.
- **Claims:** The text is checked like every other text. A blocked claim keeps the page a draft.

Save it as `pending_approval` and show the person the text. A page whose basics are not in order is saved as `draft`, with what to fix under `searchBasics.findings`.

### 5. Put the Page on the Website (a Person's Yes)
AutoGTM approves nothing and publishes nothing.
- After the person's yes, and only when they ask you to, write the page file into the website's code (`repo_path`, `content_dir`), in the format that site uses, with the title, description and path you saved. Add it to the sitemap and to the navigation or a hub page when the site does not do that by itself.
- Open it for review the way that repository works (a branch and a pull request). Do not merge or deploy it yourself unless the person says so.
- When the page is live, record it: `--status published --url <address>`. Check the live page first: it answers `200`, shows the title and description you saved, and is not marked `noindex`.

### 6. Follow It Until Google Has It
Inspect the URL (Search Console URL inspection) and record the answer with `index.record`. The answer names the one next step:
- `add_to_sitemap` — the sitemap does not list it yet.
- `inspect` — nobody looked yet.
- `request_indexing` — Google knows the page and has not indexed it. **A person** presses *Request indexing* in Search Console. Nothing here submits to Google.
- `fix_page` — Google left it out on purpose (`noindex`, a canonical that points elsewhere, a duplicate, thin text). Read the reason in the inspection and fix the page.
- `done` — indexed. Look again after a big change.

Days pass between publishing and indexing. Look again after about a week instead of asking twice.

### 7. Record What Was Measured
Every week or two, record the same 28-day period from both sources, for the whole website and for each published page:
- **Search Console (`--source search_console`):** `clicks`, `impressions`, `ctr`, `position`.
- **Analytics (`--source analytics`):** `sessions`, the conversion you defined, and organic sessions apart from the rest when you have them.
- **Demand outside the website (`--source search_trends`, `instagram`, `tiktok`):** A search trend index, the posts under a hashtag, the followers of creator and competitor accounts and what a search for short videos returns, one row per day read. Any source name is taken. The fields, the free treg routes and the weekly snapshot are in [`05-gtm-signals`](../05-gtm-signals/SKILL.md), section 5, and `gtm setup research.load` records a project's research files in one step.

`gtm seo report` shows the keywords to go for next, pages by status, what still waits for Google, and under `measured` the latest measurement of every source with the change since the one before, also for a number inside a group such as one hashtag. A number that was not read both times has no change. Use it to decide:
- Impressions without clicks → rewrite the title and description.
- Position 5–30 → make the page better and link to it.
- Clicks without conversions → the page answers the query and does not lead anywhere: fix the next step.
- Update a keyword's `--position` and set it to `ranking` once its page is on the first page.

Put the organic numbers that matter for the bet on the scoreboard (`02-gtm-markets`), and record a rising query or a converting page as a signal (`05-gtm-signals`).

### 8. Money: Free First, Then One Budget
- Search Console, Analytics, your own reading of search results and treg's `:free` calls cost nothing. Use them first.
- Before a paid lookup, run `gtm enrich preview` with `--provider treg` and the price treg quotes, show the person the cost and wait for their yes. Afterwards record it with `gtm enrich run` (no contact). Keyword lookups and contact enrichment are paid from the same project budget.
- Ask for volume and difficulty in one batch for the shortlist, not one keyword at a time.

## Commands

No `gtm` command, but a clone of AutoGTM? Write `pnpm gtm` there instead of `gtm`.

```sh
# 1. The website and where it is measured
gtm seo site.set --workspace-id <slug> \
  --site-url https://alpha-compute.example \
  --search-console-property sc-domain:alpha-compute.example \
  --analytics-property 483566226 \
  --repo-path ../alpha-compute-site \
  --content-dir content/blog \
  --sitemap-url https://alpha-compute.example/sitemap.xml
gtm seo site.get --workspace-id <slug>

# 2. Keywords: record what you looked up, list them best first
gtm seo keyword.upsert --workspace-id <slug> \
  --keyword "h200 waitlist alternative" \
  --intent commercial \
  --volume 480 \
  --difficulty 22 \
  --position 14 \
  --cluster gpu-capacity \
  --segment-id ai-infra-ctos \
  --provider treg \
  --source-url https://treg.to/
gtm seo keyword.list --workspace-id <slug> --status candidate

# 3. Competitors
gtm seo competitor.upsert --workspace-id <slug> \
  --domain rival.example \
  --name "Rival Cloud" \
  --kind direct \
  --positioning "Cheapest shared GPUs by the hour" \
  --strengths "Ranks first for every pricing query" \
  --weaknesses "Shared tenancy, no private networking" \
  --metrics '{"ranked_keywords":1900,"referring_domains":410}' \
  --source-url https://rival.example/pricing
gtm seo competitor.list --workspace-id <slug>

# 4. A page: save it for a person's yes, then record it as published
gtm seo page.upsert --workspace-id <slug> \
  --kind comparison \
  --title "H200 waitlist alternative: dedicated clusters in 48 hours" \
  --page-path /blog/h200-waitlist-alternative \
  --target-keyword "h200 waitlist alternative" \
  --meta-description "Stuck on a hyperscaler H200 waitlist? How a dedicated single-tenant cluster is quoted and handed over in 48 hours, with the real timeline." \
  --body-md $'Most AI infra teams wait three weeks for H200 capacity. A dedicated single-tenant cluster is handed over in 48 hours.\n\n## How the 48 hours break down\n\nQuote, provisioning, handover.' \
  --status pending_approval
gtm seo page.upsert --workspace-id <slug> --id <page_id> \
  --status published \
  --url https://alpha-compute.example/blog/h200-waitlist-alternative
gtm seo page.list --workspace-id <slug> --status published

# 5. What Google knows about a published page
gtm seo index.record --workspace-id <slug> \
  --url https://alpha-compute.example/blog/h200-waitlist-alternative \
  --index-state not_indexed \
  --in-sitemap true \
  --provider treg

# 6. What was measured, for the website and for one page
gtm seo metrics.record --workspace-id <slug> \
  --source search_console \
  --period-start 2026-12-01 \
  --period-end 2026-12-28 \
  --metrics '{"clicks":95,"impressions":4300,"ctr":0.022,"position":17.8}'
gtm seo metrics.record --workspace-id <slug> \
  --source analytics \
  --period-start 2026-12-01 \
  --period-end 2026-12-28 \
  --url https://alpha-compute.example/blog/h200-waitlist-alternative \
  --metrics '{"sessions":64,"signups":3}'
gtm seo report --workspace-id <slug>

# 7. A paid lookup: preview, a person's yes, then record what it cost
gtm enrich preview --workspace-id <slug> \
  --tier ByokApi \
  --provider treg \
  --estimated-cents 9 \
  --free-exhausted true
gtm enrich run --workspace-id <slug> \
  --tier ByokApi \
  --provider treg \
  --free-exhausted true \
  --previewed true \
  --estimated-cents 9 \
  --provenance-url https://treg.to/ \
  --fields '{"purpose":"keyword volume","keywords":5}'
```

As a tool call every flag is an input with `_` for `-`: `gtm_seo` `{"op": "keyword.upsert", "workspace_id": "<slug>", "keyword": "h200 waitlist alternative", "intent": "commercial", "volume": 480, "difficulty": 22}`.

## Next Skill Handoff
- **A published page to announce:** [`08-gtm-content`](../08-gtm-content/SKILL.md).
- **A rising query, a lost ranking or a converting page:** [`05-gtm-signals`](../05-gtm-signals/SKILL.md).
- **What search taught you about demand or claims:** [`02-gtm-markets`](../02-gtm-markets/SKILL.md).
- **Forum posts, search trends, hashtags, short videos and accounts to watch:** [`05-gtm-signals`](../05-gtm-signals/SKILL.md), section 5.
