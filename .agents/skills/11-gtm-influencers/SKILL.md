---
name: 11-gtm-influencers
description: Run AutoGTM v2's digital influencers when the `influencers` module is enabled. Keep creator personas the project owns that say openly that they are AI-generated, plan and record their channels (TikTok, Instagram, YouTube, X, LinkedIn, Bluesky, Threads, link page, blog, website), take videos, blog posts and social posts from idea to posted with a named person's approval, queue approved pieces in the project's own Postiz (`gtm postiz start`), record followers, views, likes, comments, shares and link clicks by day, and write the dashboard. The videos themselves are made by the `influencer-video` skill and the tools under `gtm/studio/` in the product repository.
---

# Step 11 — Digital Influencers: Personas, Channels, Pieces, Approvals & Metrics (`11-gtm-influencers`)

**Primary Tool:** `gtm_influencer` (`gtm influencer ...`)  
**Making Companion:** the `influencer-video` skill and the Python tools under `gtm/studio/` in the product repository (they make the videos); `treg` MCP for image, video and voice models and for reading a channel's numbers  
**Posting Companion:** the project's own [Postiz](https://github.com/gitroomhq/postiz-app) (`gtm postiz start | stop | status | connect`), an open-source scheduler that runs on this computer in Docker and holds the channel logins  
**Module Tier:** Toggleable (`influencers`; switch on with `gtm setup modules.enable --module influencers`)

> **`gtm influencer` makes no video, creates no account and keeps no password, and nothing goes out without a person's yes.** It keeps who the persona is, which channels it has, where every piece stands, who approved it and what was measured. A person claims each account and a named person approves each piece. Then the piece is queued in the project's Postiz, which publishes it at its time, or a person posts it by hand.

## Three Rules That Hold Without Exception
1. **Every persona is AI-generated and says so.** A persona is saved only with `--ai-disclosure`, the text that stands on every profile and on the website ("Emma is an AI-generated character"). It is never saved as a real person, never given a real person's name, face or voice, and never claims a job, a degree or an experience it cannot have. Platforms that have a label for AI-generated content get that label on every upload.
2. **A named person approves every piece.** `piece.approve` needs `--approved-by`, the name of the person who watched the video or read the post. Ask them and wait. Never fill the name in yourself, and never approve for them. A piece that changes after the yes needs a new one.
3. **What the persona holds back stays out.** While the persona is in the `audience` phase, a piece whose title, hook, script or topic contains a word from `--never-mention` or a name from `--product-names` is refused and nothing is saved. In the `promotion` phase a piece that names the product is refused unless it has `--disclosure`: one line that says the persona belongs to the maker of the product or is paid by it. Put the same line into the caption or the video. Moving a persona to `promotion` is a person's decision.

## Where This Sits in the Pipeline
- **Beside `08-gtm-content`:** That step posts as the company or its founder. This one runs a separate creator with its own name and channels, which builds its own audience first. The pieces are kept in the same place as the editorial calendar, so `gtm content list --platform influencer` lists them there too, but only `gtm influencer` changes one.
- **After `02-gtm-markets`:** The Segments say who should be watching, and the Claims Register is checked on every piece when `claims` is ON. A blocked claim keeps a piece from being approved.
- **With `10-gtm-seo`:** A blog post of the persona can also be a page of its website. Keep the page there when it should be followed until Google has it.
- **Into `05-gtm-signals`:** A comment that asks for the product, or a creator who wants to work together, is a signal.

## What Is Made Where

| Job | Where it is done |
| :--- | :--- |
| Persona, channels, pieces, approvals, metrics, dashboard, board cards | Here: `gtm influencer ...` |
| Likeness picture and reference pictures | An image model (treg: `catalog_search` "image generation"); the files go into the persona's `--assets-dir` in the product repository |
| Recording a talking take from the likeness and the script | The `influencer-video` skill, `gtm/studio/` in the product repository (an image-to-video model with speech) |
| The edit: jump cuts, full-screen graphics, captions | The same skill and tools |
| Research: real screenshots, stock video, memes, reaction clips | The same skill and tools. Every borrowed picture or clip is saved with where it comes from and its licence; one without a licence note is left out |
| The persona's website, its posts, thumbnails and search metadata | The same skill and tools (`yt_thumbs.py`, `seo.py`), published from the persona's folder |
| Posting | A person on the platform, or on their word an agent in the persona's browser profile, then `post.record`; or the project's Postiz, for a channel its owner connected there (`post.queue`) |

When the product repository has no `gtm/studio/` yet, say so and stop at the script: do not build a second video pipeline here.

## Step-by-Step Workflow

### 1. Create the Persona (a Person Signs Off)
Write down who the persona is before anything is generated: the name, the handle you will ask for on every platform, the niche and three to five topics, and the voice as rules an editor could check ("no hype words", "one idea a video", "says when she does not know"). Give it an intro line and a sign-off line that it uses every time, and keep the intro honest about what it is.
- **The likeness:** One picture of a face that belongs to nobody. Do not start from a photo of a real person, and do not aim for a resemblance. Keep the picture and its variations in `--assets-dir` and point `--likeness-path` at the one everything is generated from.
- **`--never-mention`:** The words this persona does not say yet, such as the category the product sells in when that would give the plan away. **`--product-names`:** What the product is called, in every spelling ("Bluebox", "blue box"). A word is found as a whole word, in any case.
- **The sign-off:** The card `influencer-persona` on the board is done only with the name of the person who looked at the persona and its likeness and said yes.

### 2. Plan the Channels, Then a Person Claims Them
Save every channel as `planned` with the handle you want. Then a person makes each account: they pick the password, pass the phone or email check and keep the login in their own password manager. You do not make accounts, you do not type passwords, and no password is saved here: `--password` is refused.

**First, one browser profile for each persona.** Tell the person to do this before the first account, and give them these steps as they stand:
1. **Make the profile.** In Chrome, click the profile picture at the top right, then **Add**, then **Continue without an account**. Name it after the persona ("Emma") and give it its own colour. A profile has its own cookies, so two personas stay signed in side by side and nothing of the person's own accounts is in it.
2. **Sign in there, and only there.** In that profile, sign in to the persona's email first, then make or sign in to every account of the persona and choose to stay signed in. Never sign in to a personal account in it.
3. **Switch with one click.** The profile picture, then the persona's name, opens its window. On a Mac a terminal does the same: `open -na "Google Chrome" --args --profile-directory="Profile 1"`; the folder name is the last part of "Profile Path" on `chrome://version` in that profile.
4. **Let the agent in, one of two ways.** *Work in the profile:* install the agent's browser extension (Claude in Chrome, for one) in that profile and sign in to the extension; an extension belongs to one profile, so it has to be added there again. *Or import its cookies:* where the agent has a browser of its own that can import cookies, the person imports them from that profile and ticks only the persona's sites (`instagram.com`, `tiktok.com`, `x.com`, `linkedin.com`, `youtube.com` with `google.com`). When a site signs the agent's browser out, the person imports again; the agent does not sign in.
5. **Check before you go on.** Open each platform in the browser you will work in. A login page means the step above is not done for that site: say which one and wait.

A password, a code sent by mail or phone, a CAPTCHA and a "yes" to terms stay with the person, in the profile as anywhere else.
- After that, record the channel as `claimed` with `--owner`, the name of the person who keeps the login.
- When the profile is filled in (picture, one-sentence bio, the AI disclosure, the link to the link page), record it as `live` with its `--url`.
- The link page and the website are channels too (`linktree`, `website`, `blog`). Both say that the persona is AI-generated.

### 3. Write Pieces: Hook First
A piece is a `video`, a `blog` post or a `social` post. Save the idea early, with a `--due-on` day, and move it forward as the work is done: `idea` → `scripted` → `recorded` → `edited`.
- **The hook** is the first sentence or the first two seconds. It names something the viewer already does or believes and turns it. Write five, keep one.
- **The script** is what is said, in the persona's voice rules, with the intro and sign-off line. For a video, mark where a full-screen graphic, a screenshot or a clip goes.
- **A refused save** names the words it found. Take them out; do not respell them to get past the check.
- **Blog and social posts** skip `recorded`: go from `scripted` to `edited` when the text is final.

### 4. Make the Video (the `influencer-video` Skill)
Hand the script and the likeness to the `influencer-video` skill in the product repository. It records the take, cuts it, adds the graphics and captions, and collects the research with its licence notes. When the file exists, save its path with `--asset-path` and set the piece to `edited`. Watch it yourself first: the lips match, the text on screen is spelled right, nothing borrowed is without a source.

### 5. Ask a Person for the Yes
Show the person the file or the text, and the piece's hook and due day. After their yes, record it with their name. A video is approved only with its `--asset-path`, an edited piece only, and never with a blocked claim. If anything changes afterwards (text, disclosure or file), the piece is `edited` again and the yes is asked again.

### 6. Queue It in Postiz, or a Person Posts and You Record Where
**Once per computer:** `gtm postiz start` writes Postiz's files to `~/.autogtm/postiz` and starts it with Docker at `http://localhost:4007` (the first start downloads images and takes minutes; it wants 4 GB of memory for Docker). A person signs up there once, which makes them its owner, and copies the key under Settings, Developers, Public API. Save it with `gtm postiz connect --postiz-key <key>`; it is kept encrypted and never in the database. You do not sign up for them and you do not type their password.

**Once per channel:** The person who owns the login connects it in Postiz under Add Channel. Bluesky needs only an app password. X, LinkedIn, YouTube, Instagram, Threads and TikTok each need the keys of a developer app that person made; they go into `~/.autogtm/postiz/postiz.env`, which AutoGTM writes once and never changes, and then `gtm postiz start` again. TikTok and Instagram fetch a video from a public address, so they also need the `CLOUDFLARE_` values and `STORAGE_PROVIDER=cloudflare` there. `gtm postiz status` says what is running, which keys are set and which channels Postiz has. Then link each claimed channel with `channel.link`.

**Every piece:** `post.queue` sends an approved piece to Postiz for one linked channel, at `--at` or now. What goes out is the text the person approved (the script of a social post, the hook of a video or a blog post, then the disclosure line) with its file, marked as made with AI where the platform has such a mark. A queued piece keeps its text; `post.unqueue` takes it out. `post.sync` asks Postiz what happened: a published post is recorded as posted with its address, a failed one with what the platform answered, and it stays approved so it can be queued again. Run `post.sync` after every time a post was due.

**In the persona's browser profile, without Postiz:** Once the person says which approved pieces go out and when, open the platform in the persona's profile (step 2) and load each one into the platform's own scheduler: TikTok Studio, Meta Business Suite for Instagram, YouTube Studio, and the schedule button on X and LinkedIn. Use the text as approved and its file, switch on the platform's AI-generated label, and show the person the filled-in form before the last click the first time on each platform. No developer app and no server are needed, and the platform publishes at the time even when no agent is running. Work like a person would: one sitting for the week, not a post every few minutes, and stop at a CAPTCHA or a login page. Then record each post with its address (`post.record`) once it is out.

**By hand instead:** The person uploads the piece and switches on the platform's AI-generated label. Then record the post with its address and the day (`post.record`). Only an approved piece can be queued or recorded as posted, and only on a channel that is claimed. A posted piece keeps its text; what comes next is a new piece.

### 7. Record What Was Measured
For a channel that is linked to Postiz, `metrics.pull` records the numbers Postiz has (for the channel, or with `--id` for a piece that went out through it); what it names that AutoGTM does not know is listed as left out. Otherwise read the numbers on the platform (or with treg's social tools) and record them with the day you read them: `followers` and `link_clicks` for the channel, `views`, `likes`, `comments` and `shares` for a piece on a channel (`--id`). Leave out what you did not read; nothing is ever counted as `0`. Once a week is enough at the start.

### 8. Read the Report, Open the Dashboard
`gtm influencer report` gives each persona with its channels, its pieces by status, what is due next, the latest numbers with the change since the time before, and the one next step. `gtm influencer dashboard` writes the same as a page on this computer and opens it. Show the person the page when you ask for a yes or review the week.
- A hook that held viewers is worth three more pieces on the same idea; a topic nobody watched is dropped.
- `gtm setup today` counts the pieces that wait for a yes and the ones that wait to be posted.

### 9. The Board Cards
Switching the module on puts six cards on the project's board: the persona and its likeness (a person signs it off), claiming each handle, the website and the link page, the first three videos, the posting cadence, and the review of the metrics. Move each to `done` with what was decided, as in [`01-gtm-setup`](../01-gtm-setup/SKILL.md).

### 10. The Website, Its Posts and Search
The website is a channel and most of the persona's lasting reach, so build it before the first video is posted and keep it in the persona's folder in the assets repository.
- **One header, then the posts.** The header holds the persona's picture, a wordmark and one icon for each channel; the home page goes straight to the list of posts, each with its thumbnail beside the title. A link to a channel nobody has claimed leads to an empty profile, so claim the handle first or leave the icon out.
- **A biography a person wrote down.** Where the persona comes from, what it did before and what it likes outside the topic are decided once, kept with the persona and used everywhere the same way. A post never adds a fact to it.
- **A post answers one search.** Collect what people type (Google's autocomplete is free; [`10-gtm-seo`](../10-gtm-seo/SKILL.md) keeps the keywords and the competitors) and read the first page for each. A new website wins long questions, not the short head terms. The title starts with the search, the first paragraph answers it, the headings are the next questions, a source is a link on the sentence it supports, and the post ends with three or four questions people ask and the video when there is one. Say that a volume is judged and not measured unless a keyword tool read it.
- **One spelling.** Pick the spelling of the place the persona is from and keep it in every post.
- **The thumbnail is the link preview.** The persona in front of a scene that is the joke, with two lines of large text. Look at every one before it goes up.
- **Metadata after every change of a title:** the canonical address, the tags that make a link preview, the article and question data, the sitemap and the feed. When the website moves to its own domain, stamp it again with the new address, then fetch the home page, a post, the sitemap and a thumbnail from that address before you record the channel as `live`.
- **A person reads the risky page.** A post about law, money or health says that it is general information, links the authority it rests on, and waits for a person.

## Commands

No `gtm` command, but a clone of AutoGTM? Write `pnpm gtm` there instead of `gtm`.

```sh
# 0. Switch the module on (adds the board cards once)
gtm setup modules.enable --workspace-id <slug> --module influencers

# 1. The persona: AI-generated, with what it holds back
gtm influencer persona.upsert --workspace-id <slug> \
  --name "Emma" \
  --handle "@emma.explains" \
  --niche "AI explained for people who build things" \
  --topics '["frontier models", "coding agents", "voice assistants"]' \
  --voice-rules '["No hype words", "One idea a video", "Says when she does not know"]' \
  --intro-line "Hi, I am Emma, and yes, I am an AI." \
  --signoff-line "That's the tip. See you tomorrow." \
  --ai-disclosure "Emma is an AI-generated character. No real person appears in her videos." \
  --never-mention '["voice agent startup"]' \
  --product-names '["Bluebox", "blue box"]' \
  --phase audience \
  --likeness-path gtm/influencers/emma/likeness.png \
  --assets-dir gtm/influencers/emma
gtm influencer persona.list --workspace-id <slug>

# 2. Channels: planned, then claimed by a person, then live
gtm influencer channel.upsert --workspace-id <slug> --persona emma --platform tiktok --handle "@emma.explains"
gtm influencer channel.upsert --workspace-id <slug> --persona emma --platform tiktok --status claimed --owner "Shaw"
gtm influencer channel.upsert --workspace-id <slug> --persona emma --platform tiktok \
  --status live \
  --url https://www.tiktok.com/@emma.explains
gtm influencer channel.list --workspace-id <slug> --persona emma

# 3. A piece, from idea to edited
gtm influencer piece.upsert --workspace-id <slug> --persona emma \
  --kind video \
  --title "What is GPT, and where did it come from?" \
  --hook "You say GPT every day and nobody told you what the letters mean" \
  --script $'Hi, I am Emma, and yes, I am an AI.\n\nGPT stands for generative pre-trained transformer.' \
  --topic "frontier models" \
  --due-on 2027-01-15 \
  --status scripted
gtm influencer piece.upsert --workspace-id <slug> --id <piece_id> \
  --asset-path gtm/influencers/emma/videos/what-is-gpt.mp4 \
  --status edited
gtm influencer piece.list --workspace-id <slug> --persona emma --status edited

# 4. The yes of a named person, then where a person posted it
gtm influencer piece.approve --workspace-id <slug> --id <piece_id> --approved-by "Shaw"
gtm influencer post.record --workspace-id <slug> --id <piece_id> \
  --platform tiktok \
  --url https://www.tiktok.com/@emma.explains/video/7300000000000000000 \
  --posted-on 2027-01-15

# 4b. Or queue it in the project's Postiz (start and connect once, link each channel once)
gtm postiz start
gtm postiz connect --workspace-id <slug> --postiz-key <key>
gtm postiz status --workspace-id <slug>
gtm influencer channel.link --workspace-id <slug> --persona emma --platform tiktok
gtm influencer post.queue --workspace-id <slug> --id <piece_id> --platform tiktok --at 2027-01-15T17:00:00Z
gtm influencer post.sync --workspace-id <slug>
gtm influencer post.unqueue --workspace-id <slug> --id <piece_id> --platform tiktok
gtm influencer metrics.pull --workspace-id <slug> --persona emma --platform tiktok --days 7

# 5. What was measured: the channel, then one piece on it
gtm influencer metrics.record --workspace-id <slug> --persona emma \
  --platform tiktok \
  --day 2027-01-16 \
  --metrics '{"followers":150,"link_clicks":9}' \
  --source-url https://www.tiktok.com/@emma.explains
gtm influencer metrics.record --workspace-id <slug> --id <piece_id> \
  --platform tiktok \
  --day 2027-01-16 \
  --metrics '{"views":4300,"likes":310,"comments":12,"shares":40}'

# 6. The report and the dashboard page
gtm influencer report --workspace-id <slug>
gtm influencer dashboard --workspace-id <slug> --persona emma

# 7. Promotion, when a person decided it: the product is named only with the disclosure line
gtm influencer persona.upsert --workspace-id <slug> --persona emma --phase promotion
gtm influencer piece.upsert --workspace-id <slug> --persona emma \
  --kind video \
  --title "Five voice agents, set up and compared" \
  --script "I set up five voice agents. Bluebox took the fewest steps." \
  --disclosure "Emma is made by the team behind Bluebox."
```

As a tool call every flag is an input with `_` for `-`: `gtm_influencer` `{"op": "piece.approve", "workspace_id": "<slug>", "id": "<piece_id>", "approved_by": "<the person's name>"}`.

## Next Skill Handoff
- **Posts as the company or its founder:** [`08-gtm-content`](../08-gtm-content/SKILL.md).
- **A comment or a creator worth following up:** [`05-gtm-signals`](../05-gtm-signals/SKILL.md).
- **The persona's blog post as a page to index:** [`10-gtm-seo`](../10-gtm-seo/SKILL.md).
