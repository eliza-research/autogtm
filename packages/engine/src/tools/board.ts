// spec/engine/index.md, "Story: Keep a board of go-to-market work"
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { canMoveCard, isBoardColumn } from "../../gen/engine.ts";
import { readBoolean, readNonEmptyString, slugify } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import type { BoardCardRow, BoardColumn, ToolResponse, WorkspaceRow } from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { queryAll, queryOne } from "../db/database.ts";
import type { EngineContext } from "./context.ts";
import { errResponse, okResponse } from "./context.ts";

export const BOARD_STORY = 'spec/engine/index.md, "Story: Keep a board of go-to-market work"';

const COLUMNS: readonly { column: BoardColumn; label: string }[] = [
  { column: "todo", label: "To do" },
  { column: "doing", label: "Doing" },
  { column: "done", label: "Done" },
  { column: "skipped", label: "Skipped" },
];

type Groundwork = Pick<BoardCardRow, "key" | "area" | "title" | "detail" | "skill"> & { signOff?: true };

export const GROUNDWORK: readonly Groundwork[] = [
  {
    key: "customer",
    area: "Customer",
    title: "Say who the customer is",
    detail:
      "A written customer: who buys, who uses, the job they hire the product for, and at least 3 reasons to rule a company out. Saved as a segment with gtm_markets segment.upsert.",
    skill: "02-gtm-markets",
  },
  {
    key: "interviews",
    area: "Customer",
    title: "Talk to 5 to 12 customers per segment",
    detail: "Notes are saved and the last 2 talks brought no new theme. The main themes usually show by 6 talks.",
    skill: "02-gtm-markets",
  },
  {
    key: "positioning",
    area: "Market",
    title: "Write the positioning",
    detail:
      "One page names what a buyer would use instead, what only this product has, what that is worth, who it fits best and the category. The homepage says the same.",
    skill: "02-gtm-markets",
  },
  {
    key: "offer-price",
    area: "Market",
    title: "Decide the offer and the price",
    detail:
      "What is sold, to whom, at what price, and with what trial or free start is written down and stands on the website. A person signs it off.",
    skill: "02-gtm-markets",
    signOff: true,
  },
  {
    key: "messaging-kit",
    area: "Market",
    title: "Write the messaging kit",
    detail:
      "One sentence, a 50-word description, the tone, a logo, a picture for shared links and a one-page summary exist, and the website and every profile use the same words.",
    skill: "02-gtm-markets",
  },
  {
    key: "competitors",
    area: "Market",
    title: "Compare the alternatives",
    detail: "A table of at least 5 alternatives, doing nothing among them, each with its price and the 3 most common complaints from reviews.",
    skill: "10-gtm-seo",
  },
  {
    key: "keywords",
    area: "Market",
    title: "Research the keywords",
    detail:
      "30 to 50 search terms sorted into problem, switching, category and brand, each with volume and difficulty, and 5 chosen to go after. The switching ones are saved as repeat_queries on the segment.",
    skill: "10-gtm-seo",
  },
  {
    key: "demand-signals",
    area: "Market",
    title: "Find where buyers already ask",
    detail:
      "At least 20 dated, linked signals in the buyers' own words from Reddit, Hacker News, review sites, job posts and search trends, with hashtag sizes, top short videos and accounts to watch where buyers are on social sites, and a demand score on the segment with gtm_markets demand.record. 05-gtm-signals, section 5, says how each is recorded, and gtm_setup research.load loads a project's research files in one step.",
    skill: "02-gtm-markets",
  },
  {
    key: "stats",
    area: "Proof",
    title: "Collect statistics with their sources",
    detail: "At least 5 numbers that back the approach, each with the year and a link to the page that states it. A number without a source is left out.",
    skill: "02-gtm-markets",
  },
  {
    key: "social-proof",
    area: "Proof",
    title: "Gather testimonials, reviews and a case study",
    detail:
      "At least 3 customers allowed a quote with their name, a review profile has its first reviews, and one case study is written. Each is saved as a say claim with its source.",
    skill: "02-gtm-markets",
  },
  {
    key: "thesis",
    area: "Proof",
    title: "Write the thesis and sign it off",
    detail:
      "One sentence names the segment, the channel, the number expected and the number at which to stop, with a market size counted from the bottom up. A person signs it off.",
    skill: "02-gtm-markets",
    signOff: true,
  },
  {
    key: "goals-budget",
    area: "Proof",
    title: "Set the goals and the budget",
    detail:
      "A target for the next 90 days, the visitors, leads, meetings and wins it needs, and what each channel may cost are written down, also whether ads run. A person signs it off.",
    skill: "02-gtm-markets",
    signOff: true,
  },
  {
    key: "claims",
    area: "Proof",
    title: "Fill the Say / Don't Say register",
    detail: "Every public claim has a source or is marked dont_say, with gtm_markets claim.upsert.",
    skill: "02-gtm-markets",
  },
  {
    key: "website-search",
    area: "Website",
    title: "Make the website readable for search engines",
    detail:
      "Search Console is verified, the sitemap is submitted, robots.txt blocks nothing by mistake, every page has its own title and description, schema.org markup passes the Rich Results Test, and Core Web Vitals are good on mobile.",
    skill: "10-gtm-seo",
  },
  {
    key: "website-ai-search",
    area: "Website",
    title: "Make the website citable by AI search",
    detail:
      "robots.txt and the CDN let OAI-SearchBot, PerplexityBot, ClaudeBot and Google in, the 10 most common buyer questions each have a page that answers directly, at least 5 other sites describe the product the same way, and an aeo_score is saved with gtm_markets demand.record. llms.txt is optional.",
    skill: "02-gtm-markets",
  },
  {
    key: "lead-capture",
    area: "Website",
    title: "Catch inbound interest",
    detail:
      "A form or a booking link on the website reaches the CRM, one named person answers within a working day, and a test entry went through.",
    skill: "07-gtm-inbox",
  },
  {
    key: "link-labels",
    area: "Website",
    title: "Measure where visitors come from",
    detail:
      "Analytics counts the signup or demo request, the website is saved with gtm_seo site.set, and every link to it in a post or a message carries utm_source, utm_medium and utm_campaign.",
    skill: "10-gtm-seo",
  },
  {
    key: "website-signoff",
    area: "Website",
    title: "Sign off the website",
    detail:
      "The top of the homepage says who it is for, what it does and instead of what, with one main button, named proof, a visible price, privacy and terms pages, and analytics that count the button. A person signs it off.",
    skill: "01-gtm-setup",
    signOff: true,
  },
  {
    key: "profiles",
    area: "Presence",
    title: "Claim the profiles and listings",
    detail:
      "The name is taken on the platforms the buyers use, the company page is filled in, and the review and directory sites of the category list the product, all with the same one sentence.",
    skill: "08-gtm-content",
  },
  {
    key: "posting-routine",
    area: "Presence",
    title: "Set the posting routine",
    detail:
      "Which platforms, how many posts a week, who answers comments every day, and how one piece is used again on the others are written down.",
    skill: "08-gtm-content",
  },
  {
    key: "email-list",
    area: "Presence",
    title: "Start an email list",
    detail:
      "A signup form records consent, a welcome email goes out, and the first issue is planned.",
    skill: "08-gtm-content",
  },
  {
    key: "first-links",
    area: "Presence",
    title: "Earn the first links from other websites",
    detail:
      "10 fitting websites were asked, such as directories, partners, guest posts and podcasts, and what each one answered is written down.",
    skill: "10-gtm-seo",
  },
  {
    key: "launch-plan",
    area: "Presence",
    title: "Plan the launch",
    detail:
      "The day, the places it is announced, the post and the email for it, a press kit and a list for the day itself exist. A person signs it off.",
    skill: "08-gtm-content",
    signOff: true,
  },
  {
    key: "sending-domain",
    area: "Outreach",
    title: "Set up the sending domain",
    detail: "SPF, DKIM and DMARC pass on a test email, every email has a one-click unsubscribe, and Homou shows the mailbox as healthy.",
    skill: "06-gtm-outreach",
  },
  {
    key: "email-footer",
    area: "Outreach",
    title: "Save the postal address for the email footer",
    detail:
      "The postal address is saved with gtm_setup footer.set, every cold email carries it and says how to opt out, and the rules of each region written to are checked.",
    skill: "06-gtm-outreach",
  },
  {
    key: "first-segment",
    area: "Outreach",
    title: "Choose the first segment to contact",
    detail: "One segment whose demand was scored is set to active with gtm_markets segment.set_status. A person signs it off.",
    skill: "02-gtm-markets",
    signOff: true,
  },
  {
    key: "sales-kit",
    area: "Sales",
    title: "Prepare the sales kit",
    detail:
      "Questions for the first call, a demo, a proposal with the price, a booking link and the follow-up after a meeting exist.",
    skill: "07-gtm-inbox",
  },
  {
    key: "after-yes",
    area: "Sales",
    title: "Plan what happens after a yes",
    detail:
      "The first steps of a new customer, the moment they first get value, when to ask for a review and a referral, and how lost deals and leavers are looked at are written down.",
    skill: "07-gtm-inbox",
  },
];

// spec/engine/index.md, "Story: Run digital influencers / A persona says it is AI-generated and is never saved as a real person"
const INFLUENCER_CARDS: readonly Groundwork[] = [
  {
    key: "influencer-persona",
    area: "Influencers",
    title: "Create the persona and its likeness",
    detail:
      "A persona is saved with gtm_influencer persona.upsert: name, handle, niche, voice rules, intro and sign-off line, the text that says it is AI-generated, the words it never mentions, and a likeness picture that shows no real person. A person signs it off.",
    skill: "11-gtm-influencers",
    signOff: true,
  },
  {
    key: "influencer-handles",
    area: "Influencers",
    title: "Claim each handle",
    detail:
      "A person made the account on every platform the persona uses and keeps its login. Each is recorded as claimed with gtm_influencer channel.upsert and the name of who owns it. AutoGTM creates no account and keeps no password.",
    skill: "11-gtm-influencers",
  },
  {
    key: "influencer-website",
    area: "Influencers",
    title: "Publish the website and the link page",
    detail:
      "The persona's website with its blog and a link page are live, both say that the persona is AI-generated, every profile links to the link page, and both channels are recorded as live.",
    skill: "11-gtm-influencers",
  },
  {
    key: "influencer-first-videos",
    area: "Influencers",
    title: "Post the first three videos",
    detail:
      "Three videos went from idea to edited, a named person approved each with gtm_influencer piece.approve, a person posted them, and each post is recorded with post.record.",
    skill: "11-gtm-influencers",
  },
  {
    key: "influencer-cadence",
    area: "Influencers",
    title: "Set the posting cadence",
    detail:
      "How many videos, blog posts and social posts a week, on which days, who approves and who posts are written down, and the next two weeks of pieces have a due day.",
    skill: "11-gtm-influencers",
  },
  {
    key: "influencer-metrics",
    area: "Influencers",
    title: "Review the metrics",
    detail:
      "Followers per channel and views, likes, comments, shares and link clicks per piece are recorded with gtm_influencer metrics.record for two weeks, and what the best hook had in common is written down.",
    skill: "11-gtm-influencers",
  },
];

function readCards(ctx: EngineContext, workspaceId: string): BoardCardRow[] {
  return queryAll<BoardCardRow>(
    ctx.db,
    "SELECT * FROM board_cards WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY position ASC, updated_at ASC, id ASC",
    workspaceId,
  );
}

function insertCard(ctx: EngineContext, workspaceId: string, card: Groundwork, position: number, updatedAt: number): boolean {
  const { changes } = ctx.db
    .prepare(
      `INSERT OR IGNORE INTO board_cards (id, workspace_id, key, area, title, detail, skill, needs_sign_off, position, created_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(createUlid(), workspaceId, card.key, card.area, card.title, card.detail, card.skill, card.signOff ? 1 : 0, position, ctx.actorId, updatedAt);
  return Number(changes) > 0;
}

const NEVER_MOVED = 0;

export function addGroundwork(ctx: EngineContext, workspaceId: string): string[] {
  return GROUNDWORK.filter((card, position) => insertCard(ctx, workspaceId, card, position, NEVER_MOVED)).map((card) => card.key);
}

export function addInfluencerCards(ctx: EngineContext, workspaceId: string): string[] {
  const start = readCards(ctx, workspaceId).length;
  return INFLUENCER_CARDS.filter((card, position) => insertCard(ctx, workspaceId, card, start + position, NEVER_MOVED)).map((card) => card.key);
}

export interface BoardSummary {
  todo: number;
  doing: number;
  done: number;
  skipped: number;
  next: string | null;
}

export function summarizeBoard(ctx: EngineContext, workspaceId: string): BoardSummary {
  const cards = readCards(ctx, workspaceId);
  const count = (column: BoardColumn) => cards.filter((card) => card.status === column).length;
  const next = cards.find((card) => card.status === "doing") ?? cards.find((card) => card.status === "todo");
  return { todo: count("todo"), doing: count("doing"), done: count("done"), skipped: count("skipped"), next: next ? `${next.title} (${next.key})` : null };
}

function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  for (const word of text.split(/\s+/).flatMap((part) => part.match(new RegExp(`.{1,${width}}`, "g")) ?? [])) {
    const last = lines.at(-1);
    if (last !== undefined && last.length + 1 + word.length <= width) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

const TEXT_WIDTH = 26;

function cardLines(card: BoardCardRow): string[] {
  const mark = card.status === "done" ? "✓" : card.status === "skipped" ? "–" : card.needs_sign_off ? "✍" : "□";
  return [
    ...wrap(`${mark} ${card.title}`, TEXT_WIDTH),
    ...wrap(card.key, TEXT_WIDTH - 2).map((line) => `  ${line}`),
    ...(card.signed_off_by ? wrap(`signed off: ${card.signed_off_by}`, TEXT_WIDTH - 2).map((line) => `  ${line}`) : []),
    "",
  ];
}

export function renderBoardText(ws: Pick<WorkspaceRow, "name" | "slug">, cards: readonly BoardCardRow[]): string {
  const columns = COLUMNS.map(({ column, label }) => {
    const mine = cards.filter((card) => card.status === column);
    return [`${label} (${mine.length})`, "─".repeat(TEXT_WIDTH), ...mine.flatMap(cardLines)];
  });
  const height = Math.max(...columns.map((lines) => lines.length));
  const rows = Array.from({ length: height }, (_, row) => columns.map((lines) => (lines[row] ?? "").padEnd(TEXT_WIDTH)).join(" │ ").trimEnd());
  return [
    `${ws.name} (${ws.slug}) · board`,
    "",
    ...rows,
    ...(cards.length === 0 ? ["No cards yet. gtm board seed puts the groundwork of a new project here", ""] : []),
    "✍ a person signs this off · move a card: gtm board move <card> --to todo|doing|done|skipped [--result ...] [--reason ...] [--signed-off-by ...]",
    "",
  ].join("\n");
}

export function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function cardHtml(card: BoardCardRow): string {
  const line = (name: string, label: string, text: string | null) => (text ? `<p class="${name}"><b>${label}</b> ${escapeHtml(text)}</p>` : "");
  return `<li class="card" data-card="${escapeHtml(card.key)}">
  <p class="tags"><span>${escapeHtml(card.area)}</span>${card.needs_sign_off ? '<span class="sign">A person signs off</span>' : ""}</p>
  <h3>${escapeHtml(card.title)}</h3>
  ${line("detail", "Done when", card.detail)}
  ${line("result", card.status === "skipped" ? "Why skipped" : "Result", card.result)}
  ${line("signed", "Signed off by", card.signed_off_by)}
  <p class="meta"><code>${escapeHtml(card.key)}</code>${card.skill ? ` · skill ${escapeHtml(card.skill)}` : ""}</p>
</li>`;
}

export const PAGE_STYLE = `
:root { color-scheme: light dark; --bg: #f6f5f1; --panel: #ecebe5; --card: #fff; --ink: #1c1b18; --soft: #6b6960; --line: #dcdad2; --accent: #1f6f5c; --sign: #9a5b12; }
@media (prefers-color-scheme: dark) { :root { --bg: #161614; --panel: #1f1f1c; --card: #2a2a26; --ink: #efeee9; --soft: #a3a195; --line: #3a3a34; --accent: #6fd0b6; --sign: #e6ad5e; } }
* { box-sizing: border-box; }
body { margin: 0; padding: 2rem clamp(1rem, 4vw, 3rem); background: var(--bg); color: var(--ink); font: 15px/1.5 ui-sans-serif, system-ui, sans-serif; }
header h1 { margin: 0; font-size: 1.5rem; }
header p { margin: 0.25rem 0 1.5rem; color: var(--soft); }
main { display: grid; grid-template-columns: repeat(4, minmax(15rem, 1fr)); gap: 1rem; align-items: start; overflow-x: auto; }
section { background: var(--panel); border-radius: 0.75rem; padding: 0.75rem; }
section h2 { margin: 0.25rem 0.25rem 0.75rem; font-size: 0.8rem; letter-spacing: 0.06em; text-transform: uppercase; color: var(--soft); }
ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.6rem; }
.card { background: var(--card); border: 1px solid var(--line); border-radius: 0.6rem; padding: 0.75rem; }
.card h3 { margin: 0.35rem 0; font-size: 1rem; line-height: 1.3; }
.card p { margin: 0.35rem 0; overflow-wrap: anywhere; }
.tags span { display: inline-block; margin-right: 0.35rem; padding: 0 0.45rem; border-radius: 1rem; border: 1px solid var(--line); font-size: 0.75rem; color: var(--soft); }
.tags .sign { color: var(--sign); border-color: currentColor; }
.detail, .meta { color: var(--soft); font-size: 0.85rem; }
.result { border-left: 3px solid var(--accent); padding-left: 0.5rem; }
.signed { color: var(--accent); }
.empty { color: var(--soft); font-size: 0.85rem; padding: 0.25rem; }
footer { margin-top: 1.5rem; color: var(--soft); font-size: 0.85rem; }
`;

export function renderBoardPage(ws: Pick<WorkspaceRow, "name" | "slug">, cards: readonly BoardCardRow[], writtenAt: Date): string {
  const columns = COLUMNS.map(({ column, label }) => {
    const mine = cards.filter((card) => card.status === column);
    return `<section data-column="${column}" aria-label="${label}">
<h2>${label} · ${mine.length}</h2>
${mine.length > 0 ? `<ul>\n${mine.map(cardHtml).join("\n")}\n</ul>` : '<p class="empty">Nothing here</p>'}
</section>`;
  });
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(ws.name)} · board</title>
<style>${PAGE_STYLE}</style>
</head>
<body>
<header>
<h1>${escapeHtml(ws.name)}</h1>
<p>Go-to-market board of <code>${escapeHtml(ws.slug)}</code>, as it was on ${escapeHtml(writtenAt.toISOString().slice(0, 16).replace("T", " "))} UTC</p>
</header>
<main data-story='${BOARD_STORY}'>
${columns.join("\n")}
</main>
<footer>This page is a copy. Move a card with <code>gtm board move &lt;card&gt; --to done --result "..."</code>, then <code>gtm board open</code> writes it again.</footer>
</body>
</html>
`;
}

function showBoard(ctx: EngineContext, ws: WorkspaceRow, op: string, extra: Record<string, unknown> = {}): ToolResponse {
  const cards = readCards(ctx, ws.id);
  return okResponse("gtm_setup", op, {
    ...extra,
    summary: summarizeBoard(ctx, ws.id),
    columns: Object.fromEntries(COLUMNS.map(({ column }) => [column, cards.filter((card) => card.status === column)])),
    text: renderBoardText(ws, cards),
  });
}

function findCard(ctx: EngineContext, ws: WorkspaceRow, args: JsonObject): BoardCardRow | undefined {
  const ref = readNonEmptyString(args, "card") ?? readNonEmptyString(args, "id") ?? "";
  return queryOne<BoardCardRow>(ctx.db, "SELECT * FROM board_cards WHERE workspace_id = ? AND deleted_at IS NULL AND (key = ? OR id = ?)", ws.id, ref, ref);
}

function moveCard(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): ToolResponse {
  const card = findCard(ctx, ws, args);
  if (!card) return errResponse("gtm_setup", op, `No such card. Give card, one of: ${readCards(ctx, ws.id).map((known) => known.key).join(", ")}`);
  const column = readNonEmptyString(args, "to") ?? "";
  if (!isBoardColumn(column)) return errResponse("gtm_setup", op, `A card moves to todo, doing, done or skipped, not to "${column}"`);
  const reason = readNonEmptyString(args, "reason");
  const result = column === "skipped" ? reason : (readNonEmptyString(args, "result") ?? card.result);
  const signedOffBy = column === "done" ? (readNonEmptyString(args, "signed_off_by") ?? card.signed_off_by) : null;
  const needsSignOff = card.needs_sign_off === 1;
  if (!canMoveCard(column, Boolean(result), Boolean(reason), needsSignOff, Boolean(signedOffBy))) {
    const missing =
      column === "skipped"
        ? "the reason it does not apply, as reason"
        : !result
          ? "a result: what was found or decided, with its source"
          : "signed_off_by, the name of the person who said yes. Ask them; never sign for them";
    return errResponse("gtm_setup", op, `"${card.title}" stays in ${card.status}. Moving it to ${column} needs ${missing}`);
  }
  ctx.db
    .prepare("UPDATE board_cards SET status = ?, result = ?, signed_off_by = ?, updated_at = ? WHERE id = ?")
    .run(column, result ?? null, signedOffBy, Date.now(), card.id);
  return showBoard(ctx, ws, op, { card: findCard(ctx, ws, { id: card.id }) });
}

function addCard(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): ToolResponse {
  const title = readNonEmptyString(args, "title");
  if (!title) return errResponse("gtm_setup", op, "board.add requires title");
  const key = slugify(readNonEmptyString(args, "card") ?? title);
  const card: Groundwork = {
    key,
    area: readNonEmptyString(args, "area") ?? "Other",
    title,
    detail: readNonEmptyString(args, "detail") ?? null,
    skill: readNonEmptyString(args, "skill") ?? null,
    ...(readBoolean(args, "needs_sign_off") ? { signOff: true } : {}),
  };
  if (!insertCard(ctx, ws.id, card, readCards(ctx, ws.id).length, Date.now())) return errResponse("gtm_setup", op, `There is a card "${key}" already. Give another one as card`);
  return showBoard(ctx, ws, op, { card: findCard(ctx, ws, { card: key }) });
}

function writePage(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): ToolResponse {
  const home = ctx.db.location();
  const path = resolve(readNonEmptyString(args, "out") ?? join(home ? dirname(home) : tmpdir(), "boards", `${ws.slug}.html`));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, renderBoardPage(ws, readCards(ctx, ws.id), new Date()));
  return showBoard(ctx, ws, op, { path, url: pathToFileURL(path).href });
}

export function runBoardOp(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): ToolResponse {
  if (op === "board.show") return showBoard(ctx, ws, op);
  if (op === "board.seed") return showBoard(ctx, ws, op, { added: addGroundwork(ctx, ws.id) });
  if (op === "board.add") return addCard(ctx, ws, op, args);
  if (op === "board.move") return moveCard(ctx, ws, op, args);
  if (op === "board.open") return writePage(ctx, ws, op, args);
  return errResponse("gtm_setup", op, `Unsupported gtm_setup op "${op}"`);
}
