// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
import { createHash } from "node:crypto";

type Measures = {
  sent: number;
  replies: number;
  ambiguousReplies?: number;
  spendCents: number;
  measuredSpendCents?: number | null;
  budgetExposureCents?: number;
};

export type Dashboard = {
  product: string;
  motion: string;
  simulated: boolean;
  asOf: string;
  totals: Measures & {
    positive: number;
    stopped: number;
    humanReplies?: number;
    unmeasuredPlacements?: number;
    reservedCents: number;
    revenueCents: number;
    committedCents: number;
    fundedCents?: number;
    delivered?: number;
    responseBps: number;
    measuredResponseBps?: number | null;
  };
  channels: (Measures & {
    channel: string;
    views: number | null;
    impressions?: number | null;
    latestVideo?: { observed: number; plays?:number; views: number | null; likes: number | null;
      comments: number | null; shares: number | null } | null;
    clicks: number | null;
    likes?: number | null;
    comments?: number | null;
    shares?: number | null;
    conversions: number;
  })[];
  tasks: { title: string; status: string; agent?: string }[];
  pipeline: { company: string; segment: string; stage: string; nextStep: string; score: number }[];
  actions: { id: string; channel: string; campaign: string; kind: string; phase: string }[];
  videos: { label: string; channel: string; views: number; completionBps: number | null; watchSeconds: number | null }[];
  alerts: string[];
  audiences?: {
    audience: string; campaign: string; hypothesis: string; goal: string; successes: number;
    delivered: number; replies: number; positive: number; spendCents: number;
    measuredSpendCents?: number | null; budgetExposureCents?: number;
  }[];
  analytics?: { campaigns: {
    campaign: string; trackedDeliveries: number; opens: number; openBps: number | null; clicks: number;
    filteredHits: number; pageViews: number; ctaClicks: number; conversionSignals: number;
  }[] };
  operations?: {
    pending:number; safety:number; receipts:number; publishing:number;
    stop:number; hold:number; review:number; descriptive:number;
  };
  accounts: { id: string; channel: string; status: string }[];
};

const numbers = new Intl.NumberFormat("en-US");
const count = (value: number) => numbers.format(value);
const noted = (value: number | null | undefined) => value === null || value === undefined ? "—" : count(value);
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const stamp = new Intl.DateTimeFormat("en-US", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC", timeZoneName: "short",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const money = (cents: number) => usd.format(cents / 100);
const reportedMoney = (cents: number | null | undefined) => typeof cents === "number" ? money(cents) : "Unknown";
const percent = (bps: number) => count(bps / 100) + "%";

function escape(value: string): string {
  return value.replace(/https?:\/\/[^\s<>"']+/giu, "[link]")
    .replace(/[^\s<>@"']+@[^\s<>@"']+/gu, "[email]")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

const paths = {
  audiences: "M3 18v-1a5 5 0 0 1 10 0v1 M5 7a3 3 0 1 0 6 0 3 3 0 1 0-6 0 M15 5a3 3 0 0 1 0 6 M16 13q5 0 5 5",
  analytics: "M2 12h5l3-8 4 16 3-8h5",
  lock: "M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3",
  flask: "M9 3h6 M10 3v7L4 19q-1 2 1.5 2h13q2.5 0 1.5-2l-6-9V3 M7 15h10",
  live: "M5 12h.1 M3 12h4l3-8 4 16 3-8h4",
  warning: "M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3z M12 9v4 M12 17h.01",
  growth: "M2 17l7-7 4 4 8-9 M14 5h7v7",
  wallet: "M20 8H5a2 2 0 0 1 0-4h12v4 M3 6v12a2 2 0 0 0 2 2h15V8 M21 12h-5a2 2 0 0 0 0 4h5z",
  channels: "M4 20v-6h3v6z M11 20V4h3v16z M18 20V9h3v11z",
  video: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M10 9l5 3-5 3z",
  pipeline: "M3 4h18v3H3z M6 11h12v3H6z M10 18h4v2h-4z",
  tasks: "M2 6l2 2 4-5 M11 6h10 M2 16l2 2 4-5 M11 16h10",
  accounts: "M8 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M2 20a6 6 0 0 1 12 0 M15 4a4 4 0 0 1 0 8 M17 15q5 1 5 5",
  actions: "M13 2L3 14h8l-1 8 11-13h-9z",
  email: "M3 5h18v14H3z M3 6l9 7 9-7",
  ads: "M3 9h5l12-5v16L8 15H3z M8 9v6l2 6H6l-2-6",
  network: "M9 3 5 21 M19 3l-4 18 M4 9h18 M2 15h18",
  up: "M12 20V4 M5 11l7-7 7 7",
};

function icon(key: keyof typeof paths): string {
  return `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[key]}"/></svg>`;
}

const networks = new Map([
  ["linkedin", "LinkedIn"], ["youtube", "YouTube"], ["tiktok", "TikTok"], ["github", "GitHub"],
  ["hackernews", "Hacker News"], ["producthunt", "Product Hunt"], ["seo", "SEO"], ["aeo", "AEO"],
]);

function channelName(name: string): string {
  return escape(name).split("-").map(part => networks.get(part) ?? part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

function channelLabel(name: string): string {
  const symbol = name.endsWith("-ads") ? "ads" : name === "email" ? "email"
    : ["youtube", "tiktok", "video"].includes(name) ? "video" : "network";
  return `<div class="channel">${icon(symbol)}<b>${channelName(name)}</b></div>`;
}

function status(value: string): string {
  const key = value.toLowerCase();
  const tone = ["ready", "confirmed", "won", "committed", "hired"].includes(key) ? "good"
    : ["blocked", "stale", "uncertain", "takeover", "paused", "suspended", "reserved"].includes(key) ? "warn"
    : ["waiting", "draft", "cancelled", "lost"].includes(key) ? "muted" : "active";
  return `<span class="status ${tone}">${escape(value)}</span>`;
}

function bar(value: number, max: number): string {
  const width = max > 0 ? Math.min(100, Math.max(0, value / max * 100)) : 0;
  return `<svg class="bar" aria-hidden="true" width="100%" height="6"><rect width="${width}%" height="6" rx="3" fill="currentColor"/></svg>`;
}

function panel(key: keyof typeof paths, title: string, columns: string[], rows: string[][], empty: string): string {
  const table = `<table aria-label="${title}">
<thead><tr>${columns.map(label => `<th scope="col">${label}</th>`).join("")}</tr></thead>
<tbody>${rows.map(row => `<tr>${row.map((cell, i) =>
    `<td><span class="field" aria-hidden="true">${columns[i]}</span>${cell}</td>`).join("")}</tr>`).join("\n")}</tbody>
</table>`;
  return `<section class="panel" id="${key}" aria-labelledby="${key}-title">
<h2 id="${key}-title">${icon(key)}${title} <span class="count">${count(rows.length)}</span></h2>
${rows.length ? table : `<p class="empty">${empty}</p>`}
</section>`;
}

function metrics(entries: [string, string][]): string {
  return `<dl>${entries.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join("")}</dl>`;
}

// spec/engine/index.md, "Story: Produce and track marketing videos"
function videoSummary(channels: Dashboard["channels"]) {
  const day = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
  const items = channels.flatMap(({ channel, latestVideo }) => {
    if (!latestVideo) return [];
    const { observed, views, likes, comments, shares } = latestVideo;
    const basis = latestVideo.plays !== undefined ? "Reel plays excluding replays" : channel === "x" ? "Media views across posts" : channel === "instagram" ? "Reel views" :
      channel === "youtube" || channel === "tiktok" ? "Video views" : "Reported video views";
    return [`<li>
<div><h3>${channelName(channel)}</h3><time datetime="${new Date(observed).toISOString()}" title="${stamp.format(observed)}">${day.format(observed)}</time></div>
<p><strong>${noted(latestVideo.plays ?? views)}</strong> ${basis}</p>
${metrics([["Likes", noted(likes)], [channel === "x" ? "Replies" : "Comments", noted(comments)],
      [channel === "x" ? "Reposts" : "Shares", noted(shares)]])}
</li>`];
  });
  return items.length ? `<section class="highlights" aria-labelledby="highlights-title" data-story='spec/engine/index.md, "Story: Produce and track marketing videos"' data-quint="videoHighlight">
<div><h2 id="highlights-title">${icon("video")}Video by channel</h2>
<p>Latest sample per channel · View definitions vary · — = unknown</p></div>
<ul>${items.join("\n")}</ul>
</section>` : "";
}

// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
function growth(totals: Dashboard["totals"]) {
  const rate = totals.measuredResponseBps ?? null;
  const missing = totals.ambiguousReplies ? "Pending review" : totals.delivered === 0 ? "No recipients" : "Unknown";
  return `<section class="growth" aria-label="Growth" data-story='spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"' data-quint="responseBase">
<h2>${icon("growth")}Growth</h2>
<div class="outreach">
<div class="rate">
<svg aria-hidden="true" viewBox="0 0 108 108" fill="none" stroke-width="7">
<circle cx="54" cy="54" r="49" stroke="currentColor" opacity=".2"/>
${rate === null ? "" : `<circle cx="54" cy="54" r="49" stroke="currentColor" transform="rotate(-90 54 54)" pathLength="10000" stroke-dasharray="${Math.max(0, Math.min(10000, rate))} 10000"/>`}
</svg><strong>${rate === null ? "—" : percent(rate)}</strong><span>Response rate</span>${rate === null ? `<span>${missing}</span>` : ""}</div>
${metrics([["Recipients", noted(totals.delivered)], ["Responders", count(totals.replies)],
    ["Positive responders", count(totals.positive)], ["Stopped", count(totals.stopped)],
    ["Human replies", noted(totals.humanReplies)], ["Replies in review", noted(totals.ambiguousReplies)]])}
</div>
</section>`;
}

// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
function overview({ motion, product, simulated, asOf, tasks, alerts, totals, channels, operations: progressData }: Dashboard): string {
  const date = new Date(asOf);
  const timestamp = Number.isFinite(date.getTime()) ? `<time datetime="${date.toISOString()}">${stamp.format(date)}</time>` : escape(asOf);
  const ready = tasks.filter(task => task.status === "ready").length;
  const mode = simulated ? `<span class="mode active">${icon("flask")}Simulation</span>`
    : `<span class="mode good">${icon("live")}Live mode</span>`;
  const progress = tasks.length ? `${count(ready)} of ${count(tasks.length)} tasks ready` : "No tasks yet";
  return `<div class="intro">
<div><div class="name"><h1>${escape(product)}</h1>${mode}</div>
<p>As of ${timestamp}</p></div>
<div class="motion"><div><strong>${motion === "gpu" ? "GPU" : escape(motion)} motion</strong><span>${progress}</span></div>${bar(ready, tasks.length)}</div>
</div>
${alerts.length ? `<section class="alerts" aria-label="Alerts">
<h2>${icon("warning")}Needs attention</h2>
<ul>${alerts.map(alert => `<li>${escape(alert)}</li>`).join("")}</ul></section>` : ""}
${videoSummary(channels)}
<div class="overview">
${growth(totals)}
<section class="finance" aria-label="Spend and revenue" data-story='spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"' data-quint="capCharge">
<h2>${icon("wallet")}Spend &amp; revenue <span>USD</span></h2>
${metrics([["Measured spend", reportedMoney(totals.measuredSpendCents)], ["Budget exposure", reportedMoney(totals.budgetExposureCents)],
    ["Revenue", money(totals.revenueCents)], ["Committed", money(totals.committedCents)]])}
${totals.unmeasuredPlacements ? `<p>Missing spend reports for <strong>${count(totals.unmeasuredPlacements)}</strong> confirmed ${totals.unmeasuredPlacements === 1 ? "placement" : "placements"}.</p>` : ""}
<p>All-time exposure includes <strong>${money(totals.reservedCents)}</strong> in pending reservations. Each confirmed placement counts at the higher of its authorized and measured costs.</p>
${motion === "fundraise" || totals.fundedCents ? `<p>Capital received <strong>${money(totals.fundedCents ?? 0)}</strong></p>` : ""}
</section>
${operations(progressData)}
</div>`;
}

// spec/engine/index.md, "Story: Coordinate parallel agents"
// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
function operations(data:Dashboard["operations"]) {
  if (!data) return "";
  return `<section aria-label="Work queue" data-story='spec/engine/index.md, "Story: Coordinate parallel agents"' data-quint="agendaPriority">
<h2>Work queue</h2>
${metrics([["Queue items", count(data.pending)],
    ["Safety checks", count(data.safety)],
    ["Check receipts", count(data.receipts)],
    ["Publishing", count(data.publishing)]])}
</section>
<section aria-label="Growth experiments" data-story='spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"' data-quint="experimentDecision">
<h2>Growth experiments</h2>
${metrics([["Stop", count(data.stop)],
    ["On hold", count(data.hold)],
    ["Review results", count(data.review)],
    ["Descriptive", count(data.descriptive)]])}
</section>`;
}

export function renderDashboard(snapshot: Dashboard): string {
  const { channels, videos, pipeline, tasks, accounts, actions } = snapshot;
  const peak = channels.reduce((max, row) => Math.max(row.conversions, max), 0);
  const missing = '<span class="missing">Not reported</span>';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'sha256-${styleHash}'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<meta name="format-detection" content="telephone=no,email=no,address=no">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Campaign dashboard · AutoGTM</title>
<style>${styles}</style>
</head>
<body id="top">
<header><div class="wrap">
<div class="brand"><svg aria-hidden="true" viewBox="0 0 36 32" width="36" height="32" fill="currentColor"><path d="M0 29 15 3h7L7 29zm11 0 13-22 4 7-9 15zm12 0 7-12 6 12z"/></svg>AutoGTM</div>
<nav aria-label="Dashboard sections"><a href="#audiences">Audiences</a><a href="#analytics">Analytics</a><a href="#channels">Channels</a><a href="#video">Video</a><a href="#pipeline">Pipeline</a><a href="#tasks">Tasks</a><a href="#accounts">Accounts</a><a href="#actions">Actions</a></nav>
<span class="private">${icon("lock")}Private snapshot</span>
</div></header>
<main aria-label="Campaign dashboard" data-story='spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"' data-quint="responseBps" class="wrap">
${overview(snapshot)}
${panel("audiences", "Audience experiments", ["Audience", "Campaign", "Recipients", "Replies", "Positive", "Measured spend", "Budget exposure", "Goal", "Results"],
    (snapshot.audiences ?? []).map(row => [`<b>${escape(row.audience)}</b><br>${escape(row.hypothesis)}`, escape(row.campaign),
      count(row.delivered), count(row.replies), count(row.positive), reportedMoney(row.measuredSpendCents),
      reportedMoney(row.budgetExposureCents), escape(row.goal), count(row.successes)]),
    "This brief has no audience experiments.")}
${panel("analytics", "Email and web analytics", ["Campaign", "Tracked recipients", "Estimated opens", "Email clicks", "Filtered", "Page views", "CTA clicks", "Conversion signals"],
    (snapshot.analytics?.campaigns ?? []).map(row => [`<b>${escape(row.campaign)}</b>`, count(row.trackedDeliveries),
      row.openBps === null ? "—" : count(row.opens) + " · " + percent(row.openBps), count(row.clicks), count(row.filteredHits),
      count(row.pageViews), count(row.ctaClicks), count(row.conversionSignals)]), "No tracking data for this product.")}
<p class="measurement-note">Open estimates exclude recognized automated and proxy loads. Web signals are observations. Only recorded outcomes count toward audience goals.</p>
${panel("channels", "Channel performance", ["Channel", "Confirmed", "Responders", "Replies in review", "Latest video views", "Impressions", "Likes", "Comments", "Shares", "Clicks", "Conversions", "Measured spend", "Budget exposure"],
    channels.map(row => [channelLabel(row.channel), count(row.sent), count(row.replies), noted(row.ambiguousReplies),
      noted(row.latestVideo?.views), noted(row.impressions), noted(row.likes), noted(row.comments), noted(row.shares), noted(row.clicks),
      `<div class="measure">${bar(row.conversions, peak)}<b>${count(row.conversions)}</b></div>`,
      reportedMoney(row.measuredSpendCents), reportedMoney(row.budgetExposureCents)]),
    "No channels selected.")}
${panel("video", "Video performance", ["Video", "Channel", "Views", "Completion", "Watch time"],
    videos.map(row => [`<b>${escape(row.label)}</b>`, channelName(row.channel), count(row.views),
      row.completionBps === null ? missing : `<div class="measure">${bar(row.completionBps, 10000)}<b>${percent(row.completionBps)}</b></div>`,
      row.watchSeconds === null ? missing : count(row.watchSeconds) + " s"]),
    channels.some(row => row.latestVideo) ? "No video view counts reported yet." : "No video measurements yet.")}
${panel("pipeline", "Pipeline", ["Company", "Segment", "Score", "Stage", "Next step"],
    pipeline.map(row => [`<b>${escape(row.company)}</b>`, escape(row.segment), count(row.score), status(row.stage), escape(row.nextStep)]),
    "No opportunities yet.")}
<div class="work">
${panel("tasks", "Motion tasks", ["Task", "Agent", "Status"],
    tasks.map(row => [`<b>${escape(row.title)}</b>`, row.agent ? escape(row.agent) : "Unassigned", status(row.status)]),
    "No tasks planned.")}
${panel("accounts", "Accounts", ["Account", "Channel", "Status"],
    accounts.map(row => [`<b>${escape(row.id)}</b>`, channelName(row.channel), status(row.status)]), "No accounts linked.")}
</div>
${panel("actions", "Campaign actions", ["Action", "Campaign", "Channel", "Kind", "Phase"],
    actions.map(row => [`<b>${escape(row.id)}</b>`, escape(row.campaign), channelName(row.channel), escape(row.kind), status(row.phase)]),
    "No campaign actions yet.")}
</main>
<footer class="wrap"><span>AutoGTM · Offline snapshot</span><a href="#top">Back to top ${icon("up")}</a></footer>
</body>
</html>
`;
}

const styles = `
:root {
  --background: #f6f7fb;
  --card: #fff;
  --foreground: #191b30;
  --quiet: #62677e;
  --border: #e3e5ee;
  --primary: #5044d9;
  --accent: #eeedff;
  --gutter: clamp(1rem, 2.2vw, 1.75rem);
  --space: clamp(1rem, 1.7vw, 1.375rem);
  --radius: 1rem;
}
* { box-sizing: border-box; min-width: 0 }
body {
  margin: 0;
  background: var(--background);
  color: var(--foreground);
  font: .9rem/1.5 ui-sans-serif, system-ui, sans-serif;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
h1, h2, p, ul, dl, dd { margin: 0 }
svg { flex: none; display: block }
.wrap { width: min(73rem, 92%); margin-inline: auto }
header { background: var(--card); border-bottom: 1px solid var(--border) }
header .wrap, .brand, .private, nav, a, footer, .intro, .name, .motion div, h2, .mode, .channel, .measure {
  display: flex; align-items: center; gap: .625rem;
}
header .wrap { min-height: 4.5rem; gap: clamp(1.25rem, 4vw, 4rem) }
.brand { font-size: 1.25rem; font-weight: 760; letter-spacing: -.055em; gap: .5rem }
.brand svg, h2 svg { color: var(--primary) }
nav { gap: clamp(.875rem, 2.1vw, 2rem) }
a { color: var(--quiet); font-weight: 550; text-decoration: none; min-height: 2.75rem; font-size: .875rem }
a:hover { color: var(--primary); text-decoration: underline; text-underline-offset: .35em }
a:focus-visible { outline: 3px solid var(--primary); outline-offset: 2px; border-radius: .2rem }
.private, footer, .intro p, .motion span, .missing, .empty { color: var(--quiet); font-size: .8125rem }
.private { margin-left: auto; gap: .4rem; font-weight: 500 }
.private svg, .mode svg, footer svg { width: 1rem; height: 1rem }
main { display: grid; gap: var(--space); padding-top: var(--space) }
.intro { justify-content: space-between; gap: 1.5rem; margin: .75rem 0 .3rem }
.intro p { margin-top: .45rem }
.name { flex-wrap: wrap; gap: .65rem 1rem }
h1 { font-size: clamp(1.875rem, 3.5vw, 2.5rem); letter-spacing: -.05em; line-height: 1.15; font-weight: 710 }
.mode, .status { width: fit-content; max-width: 100%; padding: .25rem .625rem; border-radius: 2rem; font-weight: 600; font-size: .78rem; gap: .35rem }
.motion { width: min(100%, 19rem); flex: none }
.motion div { justify-content: space-between; margin-bottom: .65rem; align-items: baseline }
.motion strong::first-letter, .status::first-letter { text-transform: uppercase }
.motion span { flex: none }
.bar { background: var(--border); color: var(--primary); border-radius: 1rem }
h2 { font-size: 1.0625rem; font-weight: 660; line-height: 1.35; letter-spacing: -.025em }
.alerts { display: flex; gap: 1rem; background: #fff7e8; border: 1px solid #f3daae; color: #794215; border-radius: .75rem; padding: .85rem 1.25rem; font-size: .875rem }
.alerts h2 { font-size: inherit; flex: none; align-self: flex-start; line-height: 1.5; letter-spacing: -.01em }
.alerts svg { color: #ae5a08 }
.alerts ul { padding: 0 0 0 1rem; border-left: 1px solid #eecb98; list-style: none }
.alerts li + li { margin-top: .35rem }
.overview, .work { display: grid; grid-template-columns: 1.35fr 1fr; gap: var(--space) }
.work:has(tbody tr:nth-child(10)) { grid-template-columns: 1fr }
section { scroll-margin-top: 1rem }
.panel, .highlights, .overview section { border-radius: var(--radius); background: var(--card); border: 1px solid var(--border); box-shadow: 0 2px 4px #24205805 }
.highlights { overflow: hidden; font-size: .8125rem }
.highlights > div, .highlights li > div { display: flex; align-items: baseline; flex-wrap: wrap; justify-content: space-between; gap: .2rem .5rem }
.highlights > div { padding: 1rem var(--gutter); align-items: center }
.highlights ul { padding: 0; display: flex; flex-wrap: wrap; gap: 1px; background: var(--border); border-top: 1px solid var(--border); list-style: none }
.highlights li { flex: 1 0 21%; background: var(--card); padding: 1rem var(--gutter) 1.15rem }
.highlights h3 { font-size: .9375rem; letter-spacing: -.02em; margin: 0 }
.highlights p, .highlights time { color: var(--quiet) }
.highlights time, .highlights dt { font-size: .75rem }
.highlights li p { margin: .4rem 0 .75rem }
.highlights strong { font-size: 1.875rem; line-height: 1.2; letter-spacing: -.04em; color: var(--primary); margin-right: .25rem; vertical-align: middle }
.highlights dl { display: flex; justify-content: space-between; flex-wrap: wrap; gap: .3rem .625rem; max-width: 17rem }
.highlights dd { font-size: .975rem; letter-spacing: 0 }
.overview section { display: flex; flex-direction: column; gap: 1.4rem; padding: var(--gutter) }
.overview .growth {
  color: white;
  border-color: transparent;
  background:
    repeating-radial-gradient(ellipse 61% 130% at 108% -14%, transparent 0 12px, #ffffff0d 13px, transparent 14px),
    linear-gradient(112deg, #352d9b, #5244de 66%, #6152eb);
}
.growth h2 svg { color: inherit }
.outreach { display: grid; grid-template-columns: 32% 1fr; gap: 7%; flex: 1; align-items: center }
.rate { position: relative; width: 100%; max-width: 10rem; aspect-ratio: 1; display: grid; place-content: center; text-align: center; font-size: .75rem; font-weight: 500; justify-self: center }
.rate svg { position: absolute; inset: 0; width: 100% }
.rate strong { font-size: clamp(1.375rem, 2.35vw, 1.875rem); line-height: 1.25; letter-spacing: -.045em }
dl { display: grid; grid-template-columns: 1fr 1fr; gap: 1.25rem 1rem; align-content: center; flex: 1 }
dt { font-size: .84rem; font-weight: 500; color: var(--quiet); margin-bottom: .2rem }
dd { font-size: clamp(1.3rem, 2.15vw, 1.75rem); line-height: 1.2; font-weight: 660; letter-spacing: -.035em }
.growth dt { color: #e5e4ff }
.growth dd { font-size: clamp(1.6rem, 2.5vw, 2rem) }
.finance h2 span { margin-left: auto; color: var(--quiet); font-size: .72rem; letter-spacing: .08em }
.finance dl { row-gap: 0 }
.finance dl div:nth-child(-n+2) { border-bottom: 1px solid var(--border); padding-bottom: .95rem }
.finance dl div:nth-child(n+3) { padding-top: .95rem }
.panel { container-type: inline-size; align-self: start }
.measurement-note { color: var(--quiet); font-size: .82rem; margin-top: -.5rem }
nav { flex-wrap: wrap }
#audiences td:first-child { width: 30% }
#audiences td, #analytics td { overflow-wrap: anywhere }
.panel h2 { padding: 1.25rem var(--gutter) }
.count { background: #f0f1f7; color: var(--quiet); font-size: .75rem; padding: .15rem .5rem; border-radius: 1rem; letter-spacing: 0 }
.empty { border-top: 1px solid var(--border); padding: 1.25rem var(--gutter) }
table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: .875rem; text-align: left }
th, td { border-top: 1px solid var(--border); padding: .9rem .6rem }
th, .field { font-size: .75rem; font-weight: 600; color: var(--quiet) }
th { background: #f9fafe; padding-block: .65rem }
tr > :first-child { padding-left: var(--gutter) }
tr > :last-child { padding-right: var(--gutter) }
tbody tr:last-child td { padding-bottom: 1.15rem }
tbody tr:hover td { background: #f9f9ff }
tbody tr:last-child td:first-child { border-bottom-left-radius: var(--radius) }
tbody tr:last-child td:last-child { border-bottom-right-radius: var(--radius) }
td b { font-weight: 610 }
.field { display: none }
.channel svg { padding: 6px; width: 2rem; height: 2rem; border-radius: .55rem; background: var(--accent); color: var(--primary) }
.measure { justify-content: flex-end; gap: .8rem }
.measure .bar { width: clamp(3rem, 8cqi, 6rem); background: var(--accent) }
.measure b { width: 3ch; min-width: fit-content }
#video .measure b { width: 7ch }
#channels tr > :nth-child(n+2), #video tr > :nth-child(n+3) { text-align: right }
#channels tr > :not(:first-child, :last-child) { padding-inline: .35rem }
#pipeline tr > :last-child { width: 34% }
.status { display: block; border-radius: .45rem; padding: .2rem .55rem }
.active { background: var(--accent); color: #4435bd }
.good { background: #e1f7ee; color: #126344 }
.warn { background: #fff1d9; color: #864208 }
.muted { background: #eff0f6; color: #53576c }
footer { justify-content: space-between; padding-block: 1.25rem 2rem }
@media (min-width: 58rem) {
  .highlights li:only-child { display: grid; grid-template-columns: 1fr 1fr 1fr; align-items: center; gap: var(--space) }
  .highlights li:only-child > div { display: block }
  .highlights li:only-child p { margin: 0 }
}
@media (max-width: 58rem) {
  .highlights li { flex-basis: 46% }
  header .wrap { flex-wrap: wrap; gap: .25rem; padding-top: .8rem }
  nav { order: 1; width: 100%; justify-content: space-between; gap: .5rem }
  .overview, .work { grid-template-columns: 1fr }
  .outreach { grid-template-columns: min(38%, 12rem) 1fr; gap: 8% }
  .intro { margin-top: .25rem }
  .finance dl { grid-template-columns: repeat(4, 1fr) }
  .finance dl div:nth-child(n) { padding-block: 0; border: 0 }
}
@media (max-width: 40rem) {
  .highlights > div, .highlights li { padding: .875rem }
  .highlights li > div { display: block }
  .highlights p { font-size: .75rem }
  .highlights strong { display: block; margin: 0 }
  .highlights li p { min-height: 4.5rem; margin: .375rem 0 }
  .highlights dl { display: grid; grid-template-columns: 1fr; gap: .125rem }
  .highlights dl div { display: flex; align-items: baseline; justify-content: space-between; gap: .25rem }
  .highlights dt { margin: 0 }
  .highlights dd { font-size: .875rem }
  .intro, .alerts { flex-direction: column; align-items: stretch; gap: 1rem }
  .alerts { gap: .4rem; padding: .875rem 1rem }
  .alerts ul { border: 0; padding: 0 0 0 1.9rem }
  .motion { width: 100% }
  .motion div { margin-bottom: .4rem }
  .finance dl { grid-template-columns: 1fr 1fr; row-gap: 1rem }
  .overview section { gap: 1.15rem }
  .outreach { grid-template-columns: 39% 1fr; gap: 5% }
  .growth dl { column-gap: .5rem }
  .growth dd { font-size: 1.375rem }
  .rate { font-size: .68rem }
  .rate strong { font-size: 1.25rem }
  dt, .private, nav a { font-size: .75rem }
  .brand { font-size: 1.1rem }
  .brand svg { width: 1.875rem }
  .panel h2 { padding-block: 1rem }
}
@media (max-width: 24rem) {
  nav { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0 }
  nav a { justify-content: center }
  .outreach { grid-template-columns: 1fr; gap: 1rem }
  .growth dl { text-align: center; row-gap: .75rem }
}
@container (max-width: 44rem) {
  :is(#channels, #video, #pipeline, #actions, #audiences, #analytics) :is(table, tbody) { display: block }
  :is(#channels, #video, #pipeline, #actions, #audiences, #analytics) thead { position: absolute; clip-path: inset(50%); width: 1px; height: 1px; overflow: hidden }
  :is(#channels, #video, #pipeline, #actions, #audiences, #analytics) tbody tr { display: grid; grid-template-columns: 1fr 1fr; gap: .875rem .5rem; padding: 1rem var(--gutter); border-top: 1px solid var(--border) }
  #channels tbody tr { grid-template-columns: repeat(3, 1fr) }
  :is(#channels, #video, #pipeline, #actions, #audiences, #analytics) tbody tr td:nth-child(n) { padding: 0; border: 0; text-align: left; width: auto; background: none }
  :is(#channels, #video, #pipeline, #actions, #audiences, #analytics) td:first-child, #pipeline td:last-child { grid-column: 1 / -1 }
  :is(#channels, #video, #pipeline, #actions, #audiences, #analytics) .field { display: block; margin-bottom: .15rem }
  :is(#channels, #video, #pipeline, #actions, #audiences, #analytics) td:first-child .field { display: none }
  .measure { display: grid; grid-template-columns: 1fr; gap: .35rem }
  .measure .bar { order: 1; width: 100%; max-width: 5rem }
  .measure b, #video .measure b { width: auto; min-width: 0 }
}
@container (max-width: 25rem) {
  :is(#tasks, #accounts) table, :is(#tasks, #accounts) tbody { display: block }
  :is(#tasks, #accounts) thead { position: absolute; clip-path: inset(50%); width: 1px; height: 1px; overflow: hidden }
  :is(#tasks, #accounts) tbody tr { display: grid; grid-template-columns: 1fr auto; align-items: center; padding: .875rem var(--gutter); gap: .25rem .5rem; border-top: 1px solid var(--border) }
  :is(#tasks, #accounts) tbody tr td:nth-child(n) { padding: 0; border: 0; background: none }
  :is(#tasks, #accounts) td:nth-child(2) { color: var(--quiet); font-size: .8125rem }
  :is(#tasks, #accounts) td:last-child { grid-column: 2; grid-row: 1 / 3 }
}
@media print {
  nav, footer a { display: none }
  body { print-color-adjust: exact; background: white }
  section, tr { break-inside: avoid }
  .overview, .work { display: block }
  .overview section, .work section { margin-bottom: 1rem }
}
`;
const styleHash = createHash("sha256").update(styles).digest("base64");
