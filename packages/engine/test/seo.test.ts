// spec/engine/index.md, "Story: Grow organic search"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEngine, createInMemoryDatabase, ensureSchemaMigrations, runCli } from "../src/index.ts";
import type { AutoGtmEngine } from "../src/index.ts";

type Row = Record<string, unknown>;

const TITLE = "Bare metal GPU cluster quote in 48 hours";
const DESCRIPTION = "How a dedicated single-tenant cluster is quoted, provisioned and handed over, with the real timeline.";
const PAGE = {
  op: "page.upsert",
  kind: "landing_page",
  title: TITLE,
  page_path: "gpu-cluster-quote",
  target_keyword: "bare metal gpu cluster quote",
  meta_description: DESCRIPTION,
  body_md: "Most teams wait three weeks for a quote.\n\n## What you get\n\nA dedicated cluster.",
};

describe("Story: Grow organic search", () => {
  let engine: AutoGtmEngine;
  const run = async (args: Row): Promise<Row> => {
    const answer = await engine.execute("gtm_seo", args);
    return answer.ok ? (answer.data ?? {}) : { error: answer.error };
  };

  beforeEach(async () => {
    engine = createEngine(createInMemoryDatabase());
    await engine.execute("gtm_setup", { op: "init", name: "Alpha Compute", slug: "alpha", domain: "alpha-compute.example", preset: "job_search" });
  });
  afterEach(() => {
    engine.close();
  });
  const switchOn = () => engine.execute("gtm_setup", { op: "modules.enable", module: "seo" });

  it("stays off until the module is switched on, and says how to switch it on", async () => {
    expect((await run({ op: "report" }))["error"]).toContain('gtm_setup modules.enable (module: "seo")');
    expect((await switchOn()).data?.["active"]).toBe(true);
    expect(await run({ op: "report" })).toMatchObject({ nextAction: expect.stringContaining("site.set") as string });
  });

  it("keeps the website and where it is measured, and refuses an address that is none", async () => {
    await switchOn();
    expect((await run({ op: "site.set", site_url: "alpha-compute" }))["error"]).toContain("full address");
    await run({ op: "site.set", site_url: "https://alpha-compute.example", search_console_property: "sc-domain:alpha-compute.example" });
    expect(await run({ op: "site.set", analytics_property: "483566226" })).toEqual({
      site: { site_url: "https://alpha-compute.example", search_console_property: "sc-domain:alpha-compute.example", analytics_property: "483566226" },
    });
    expect(await run({ op: "site.get" })).toMatchObject({ site: { analytics_property: "483566226" } });
  });

  // spec/engine/index.md, "Story: Grow organic search / Keywords are ranked by intent, volume and difficulty, and unknown numbers stay unknown"
  it("ranks keywords by intent, volume and difficulty, and never counts an unknown number as 0", async () => {
    await switchOn();
    const add = (keyword: string, rest: Row) => run({ op: "keyword.upsert", keyword, ...rest });
    expect(await add("H200  Waitlist Alternative", { intent: "commercial", volume: 480, difficulty: 22, provider: "treg" })).toMatchObject({
      keyword: { keyword: "h200 waitlist alternative", score: 30 + 20 + 78, status: "candidate", provider: "treg" },
    });
    await add("bare metal gpu cluster quote", { intent: "transactional", volume: 90, difficulty: 35 });
    await add("what is bare metal", { intent: "informational", volume: 12000, difficulty: 81 });
    expect(await add("gpu cluster pricing", { intent: "commercial" })).toMatchObject({ keyword: { volume: null, difficulty: null, score: null }, note: expect.stringContaining("never counted as 0") as string });

    const listed = (await run({ op: "keyword.list" }))["keywords"] as { keyword: string; score: number | null }[];
    expect(listed.map((row) => [row.keyword, row.score])).toEqual([
      ["h200 waitlist alternative", 128],
      ["bare metal gpu cluster quote", 40 + 10 + 65],
      ["what is bare metal", 20 + 40 + 19],
      ["gpu cluster pricing", null],
    ]);
    expect(await add("gpu cluster pricing", { volume: 300 })).toMatchObject({ keyword: { intent: "commercial", volume: 300, score: null } });
    expect(await run({ op: "keyword.list", intent: "commercial" })).toMatchObject({ total: 2 });

    expect((await add("x", { intent: "curious" }))["error"]).toContain("Unknown intent");
    expect((await add("x", { difficulty: 140 }))["error"]).toContain("0 to 100");
    expect((await add("x", { volume: -1 }))["error"]).toContain("cannot be negative");
    expect((await add("x", { segment_id: "nobody" }))["error"]).toContain("not found");
    expect(await run({ op: "keyword.list", status: "candidate" })).toMatchObject({ total: 4 });
  });

  it("records competitors with what was measured, and not the project's own website", async () => {
    await switchOn();
    expect((await run({ op: "competitor.upsert", domain: "https://www.alpha-compute.example/pricing" }))["error"]).toContain("own website");
    await run({ op: "competitor.upsert", domain: "https://www.rival.example/", name: "Rival", positioning: "Cheapest shared GPUs", metrics: { referring_domains: 410 } });
    expect(await run({ op: "competitor.upsert", domain: "rival.example", weaknesses: "Shared tenancy", metrics: { ranked_keywords: 1900 } })).toMatchObject({
      competitor: { domain: "rival.example", name: "Rival", kind: "direct", weaknesses: "Shared tenancy", metrics_json: '{"referring_domains":410,"ranked_keywords":1900}' },
    });
    expect((await run({ op: "competitor.upsert", domain: "rival.example", kind: "enemy" }))["error"]).toContain("Unknown kind");
    expect((await run({ op: "competitor.list" }))["competitors"]).toHaveLength(1);
  });

  // spec/engine/index.md, "Story: Grow organic search / A page waits for a yes only when its claims and its search basics are in order"
  it("lets a page wait for a yes only when its claims and its search basics are in order", async () => {
    await switchOn();
    await engine.execute("gtm_setup", { op: "modules.enable", module: "claims" });
    await engine.execute("gtm_markets", { op: "claim.upsert", code: "D1", polarity: "dont_say", text: "No guaranteed uptime", pattern_regex: "guaranteed uptime" });
    await run({ op: "keyword.upsert", keyword: PAGE.target_keyword, intent: "transactional", volume: 90, difficulty: 35 });

    const poor = await run({ ...PAGE, title: "Quote", meta_description: "Short.", target_keyword: "", status: "pending_approval" });
    expect(poor).toMatchObject({ page: { status: "draft", platform: "website", kind: "landing_page", page_path: "/gpu-cluster-quote" }, searchBasics: { inOrder: false } });
    expect((poor["searchBasics"] as { findings: string[] }).findings).toEqual([
      "The title has 5 characters; a search result shows 15 to 60",
      "The description has 6 characters; a search result shows 50 to 160",
      "No target keyword",
    ]);
    expect(poor["note"]).toContain("search basics");
    const { id } = poor["page"] as { id: string };

    const twoHeadings = await run({ ...PAGE, id, body_md: `# ${TITLE}\n\n# Again\n\nText.\n\n\`\`\`sh\n# a comment in code\n\`\`\``, status: "scheduled" });
    expect(twoHeadings).toMatchObject({ page: { status: "draft" }, searchBasics: { findings: [expect.stringContaining("2 top headings")] } });

    const blocked = await run({ ...PAGE, id, body_md: "We offer guaranteed uptime.", status: "published", url: "https://alpha-compute.example/gpu-cluster-quote" });
    expect(blocked).toMatchObject({ page: { status: "draft", lint_status: "blocked" }, searchBasics: { inOrder: true }, note: expect.stringContaining("claim is blocked") as string });

    const clean = await run({ ...PAGE, id, status: "pending_approval" });
    expect(clean).toMatchObject({ page: { id, status: "pending_approval", lint_status: "pass", title: TITLE, meta_title: null, nextIndexStep: "publish_first" }, searchBasics: { inOrder: true, findings: [] } });
    expect(clean["note"]).toBeUndefined();
    expect(await run({ op: "keyword.list", status: "targeted" })).toMatchObject({ keywords: [{ keyword: PAGE.target_keyword, content_id: id }] });

    expect((await run({ ...PAGE, id, status: "approved" }))["error"]).toContain("AutoGTM approves nothing");
    expect((await run({ op: "page.upsert", title: "A page nobody put anywhere", status: "published" }))["error"]).toContain("Say where the page is");
    expect((await run({ op: "page.upsert", title: "No text yet" }))["error"]).toContain("requires body_md");
    expect(await run({ op: "page.upsert", title: "An idea for later", status: "idea" })).toMatchObject({ page: { status: "idea" } });
    expect((await run({ op: "page.upsert", id: "missing", title: "x" }))["error"]).toContain("not found");
    expect((await run({ ...PAGE, kind: "tweet" }))["error"]).toContain("Unknown kind");

    expect((await engine.execute("gtm_setup", { op: "today" })).data).toMatchObject({ counts: { pagesAwaitingYes: 1, pagesToIndex: 0 } });
    expect(await run({ op: "page.upsert", id, status: "published" })).toMatchObject({ page: { status: "published", url: "https://alpha-compute.example/gpu-cluster-quote" } });
    expect((await engine.execute("gtm_setup", { op: "today" })).data).toMatchObject({ counts: { pagesAwaitingYes: 0, pagesToIndex: 1 } });
  });

  // spec/engine/index.md, "Story: Grow organic search / A published page is followed until Google has it"
  it("follows a published page until Google has it, one step at a time", async () => {
    await switchOn();
    const url = "https://alpha-compute.example/gpu-cluster-quote";
    const { page } = (await run({ ...PAGE, status: "pending_approval" })) as { page: { id: string } };
    const record = async (args: Row) => (await run({ op: "index.record", ...args }))["nextStep"];

    expect(await record({ id: page.id, index_state: "not_indexed", in_sitemap: true })).toBe("publish_first");
    expect((await engine.execute("gtm_setup", { op: "today" })).data).toMatchObject({ counts: { pagesAwaitingYes: 1, pagesToIndex: 0 }, nextAction: expect.stringContaining("wait for a yes") as string });

    expect(await run({ op: "page.upsert", id: page.id, status: "published", url })).toMatchObject({ page: { status: "published", url, nextIndexStep: "request_indexing" } });
    expect(await record({ url, index_state: "unknown", in_sitemap: false })).toBe("add_to_sitemap");
    expect(await record({ url, in_sitemap: true })).toBe("inspect");
    const asked = await run({ op: "index.record", url, index_state: "not_indexed", provider: "treg" });
    expect(asked).toMatchObject({ nextStep: "request_indexing", index: { state: "not_indexed", in_sitemap: true, provider: "treg" }, note: expect.stringContaining("A person asks") as string });
    expect(await run({ op: "report" })).toMatchObject({ pages: { byStatus: { published: 1 }, toIndex: [{ id: page.id, url, nextStep: "request_indexing" }] } });
    expect((await engine.execute("gtm_setup", { op: "today" })).data).toMatchObject({ counts: { pagesToIndex: 1 } });

    expect(await record({ url, index_state: "excluded" })).toBe("fix_page");
    expect(await record({ url, index_state: "indexed" })).toBe("done");
    expect(await run({ op: "page.list", status: "published" })).toMatchObject({ pages: [{ id: page.id, nextIndexStep: "done" }] });
    expect(await run({ op: "report" })).toMatchObject({ pages: { toIndex: [] } });

    expect((await run({ op: "index.record", url, index_state: "crawled" }))["error"]).toContain("Unknown index_state");
    expect((await run({ op: "index.record", url: "https://alpha-compute.example/other" }))["error"]).toContain("Record it first");
  });

  it("keeps what was measured per period, for the website and for one page, and shows the change", async () => {
    await switchOn();
    const url = "https://alpha-compute.example/gpu-cluster-quote";
    await run({ ...PAGE, status: "published", url });
    const measure = (args: Row) => run({ op: "metrics.record", source: "search_console", ...args });

    await measure({ period_start: "2026-11-01", period_end: "2026-11-28", metrics: { clicks: 40, impressions: 2100, position: 18.4 } });
    await measure({ period_start: "2026-12-01", period_end: "2026-12-28", metrics: { clicks: 10, impressions: 9 } });
    expect(await measure({ period_start: "2026-12-01", period_end: "2026-12-28", metrics: { clicks: 95, impressions: 4300, ctr: null } })).toMatchObject({ scope: "site" });
    await run({ op: "metrics.record", source: "analytics", period_start: "2026-12-01", period_end: "2026-12-28", metrics: { sessions: 310, signups: 7 } });
    expect(await measure({ url, period_start: "2026-12-01", period_end: "2026-12-28", metrics: { clicks: 31 } })).toMatchObject({ scope: "page", snapshot: { page_url: url } });

    const { measured } = (await run({ op: "report" })) as { measured: Row[] };
    expect(measured).toEqual([
      { source: "analytics", period_start: "2026-12-01", period_end: "2026-12-28", metrics: { sessions: 310, signups: 7 } },
      {
        source: "search_console",
        period_start: "2026-12-01",
        period_end: "2026-12-28",
        metrics: { clicks: 95, impressions: 4300, ctr: null },
        previous: { period_start: "2026-11-01", period_end: "2026-11-28", metrics: { clicks: 40, impressions: 2100, position: 18.4 } },
        change: { clicks: 55, impressions: 2200 },
      },
    ]);
    const [shown] = (await run({ op: "page.list" }))["pages"] as { metrics_json: string }[];
    expect(JSON.parse(shown?.metrics_json ?? "{}")).toEqual({ search_console: { clicks: 31, period_start: "2026-12-01", period_end: "2026-12-28" } });

    expect((await measure({ period_start: "2026-12-28", period_end: "2026-12-01", metrics: { clicks: 1 } }))["error"]).toContain("the start first");
    expect((await measure({ period_start: "Dec 1", period_end: "2026-12-28", metrics: { clicks: 1 } }))["error"]).toContain("2026-12-01");
    expect((await measure({ period_start: "2026-12-01", period_end: "2026-12-28" }))["error"]).toContain("requires metrics");
    expect((await measure({ url: "https://alpha-compute.example/none", period_start: "2026-12-01", period_end: "2026-12-28", metrics: { clicks: 1 } }))["error"]).toContain("No such page");
    expect((await run({ op: "metrics.record", metrics: { clicks: 1 } }))["error"]).toContain("requires source");
  });

  // spec/engine/index.md, "Story: Grow organic search / Demand research is recorded once, measured by day, and is no buying signal"
  it("loads a project's research files in one step, adds nothing the second time, and keeps research apart from signals to promote", async () => {
    const root = mkdtempSync(join(tmpdir(), "autogtm-research-"));
    const write = (name: string, text: string) => {
      writeFileSync(join(root, name), text);
    };
    const video = (id: string, views: number) => ({ url: `https://www.instagram.com/reel/${id}/`, username: "gpu.dana", views, likes: 40, shares: null, seconds: 21, caption: "Three weeks on a waitlist" });
    const snapshot = (date: string, posts: number, followers: number | null) =>
      JSON.stringify({
        date,
        hashtags: { gpucluster: posts, mlops: 5100 },
        accounts: { "gpu.dana": { followers, posts: 88 }, rivalcloud: { followers: 9000 } },
        reel_searches: { "gpu waitlist": { returned: 20, on_topic: 2, median_views: 700, top: [video("A1", 900), video("B2", 500)] } },
      });
    write("research.json", JSON.stringify({ keywords_md: "keywords.md", keywords_provider: "treg", competitors_csv: "competitors.csv", demand_signals: "demand.json", social_watchlist: "watchlist.json", social_snapshots: "snapshots.jsonl" }));
    write("keywords.md", "# Keywords\n\n| Phrase | Monthly searches | Difficulty | CPC |\n|---|---|---|---|\n| GPU cluster pricing | 1,300 | 22 | $4.10 |\n| what is bare metal | 480 | no data | |\n| never looked up | no data | 10 | |\n\nText between.\n\n| Article | Target phrase | Monthly searches |\n|---|---|---|\n| Guide | best gpu cloud | 880 |\n");
    write("competitors.csv", 'company,product,url,strengths,weaknesses_from_reviews,monthly_price,source_date\nRival Inc.,Rival Cloud,https://www.rival.example/pricing,"Cheap, fast","Shared ""noisy"" tenancy",$99,2026-12-15\nRival Inc.,Rival Edge,https://rival.example/edge,Edge,None,$49,2026-12-15\n,Alpha,https://alpha-compute.example,,,,\n');
    write(
      "demand.json",
      JSON.stringify({
        signals: [
          { url: "https://reddit.example/r/mlops/1", source: "Reddit r/mlops", date: "2026-11-03", quote: "Three weeks for a quote.", theme: "waitlist", upvotes: 41 },
          { url: "https://reviews.example/rival", source: "G2 (review)", date: "2026-10", quote: "Noisy neighbours.", theme: "tenancy" },
          { url: "https://reviews.example/rival", source: "G2 (review)", date: "2026-09", quote: "Support took a week.", theme: "support" },
          { source: "Forum", quote: "No link to open." },
        ],
        search_trends: { source: "Trends through treg, weekly, 2026-01-04 to 2026-12-31", note: "Index 0 to 100", groups: { pain: { "gpu waitlist": { mean: 2.7, peak: 100 } } } },
      }),
    );
    write("watchlist.json", JSON.stringify({ platform: "instagram", accounts: { creators: ["gpu.dana"], competitors: ["rivalcloud"] } }));
    write("snapshots.jsonl", `${snapshot("2026-12-21", 1000, null)}\n${snapshot("2026-12-28", 1180, 2400)}\n`);
    const load = async (args: Row = {}) => {
      const answer = await engine.execute("gtm_setup", { op: "research.load", file: "research.json", root, ...args });
      return { ok: answer.ok, error: answer.error, ...answer.data };
    };

    await switchOn();
    await engine.execute("gtm_setup", { op: "modules.disable", module: "signals" });
    await engine.execute("gtm_setup", { op: "modules.disable", module: "events" });
    const first = await load();
    expect(first).toMatchObject({
      ok: false,
      read: { keywords: 3, competitors: 2, search_trends: 1, snapshots: 2 },
      added: { keywords: 3, competitors: 1, signals: 0, measurements: 3 },
      skipped: [expect.stringContaining('gtm_setup modules.enable (module: "signals")') as string],
      sharedLinks: ["competitors rival.example (2 rows, kept as one)", "demand_posts https://reviews.example/rival (2 rows, kept as one)"],
      failed: ["competitors: alpha-compute.example is this project's own website, not a competitor", expect.stringContaining("without a link") as string],
    });
    expect(await run({ op: "keyword.list" })).toMatchObject({
      keywords: [
        { keyword: "gpu cluster pricing", intent: "transactional", volume: 1300, difficulty: 22, cpc_cents: 410, provider: "treg", source_url: "keywords.md" },
        { keyword: "best gpu cloud", intent: "commercial", volume: 880, difficulty: null, status: "targeted" },
        { keyword: "what is bare metal", intent: "informational", volume: 480, difficulty: null, status: "candidate" },
      ],
    });
    expect(await run({ op: "competitor.list" })).toMatchObject({ competitors: [{ domain: "rival.example", name: "Rival Edge (Rival Inc.)", weaknesses: "None", metrics_json: JSON.stringify({ monthly_price: "$49", checked: "2026-12-15" }) }] });

    await engine.execute("gtm_setup", { op: "modules.enable", module: "signals" });
    expect(await load()).toMatchObject({ read: { demand_posts: 3, accounts: 2, videos: 2 }, added: { keywords: 0, competitors: 0, signals: 6, measurements: 0 }, skipped: [] });
    expect(await load()).toMatchObject({ added: { keywords: 0, competitors: 0, signals: 0, measurements: 0 } });

    const listed = async (kind: string) => ((await engine.execute("gtm_signals", { op: "list", kind })).data?.["signals"] ?? []) as Row[];
    expect(await listed("demand_post")).toMatchObject([
      { summary: "Three weeks for a quote. (Reddit r/mlops, 2026-11-03)", source_adapter: "reddit", external_id: "https://reddit.example/r/mlops/1", repeat_query: "waitlist", observed_at: Date.UTC(2026, 10, 3), lane: "hook" },
      { summary: "Noisy neighbours. (G2 (review), 2026-10)", source_adapter: "g", repeat_query: "tenancy" },
    ]);
    expect(await listed("social_reel")).toMatchObject([{ source_adapter: "instagram_reel", repeat_query: "gpu waitlist", summary: expect.stringContaining("900 views, 21 s, @gpu.dana") as string }, { external_id: "https://www.instagram.com/reel/B2/" }]);
    expect((await listed("creator_account")).map((account) => [account["external_id"], account["source_url"], account["summary"]])).toEqual(
      expect.arrayContaining([["gpu.dana", "https://www.instagram.com/gpu.dana", "@gpu.dana: 2400 followers on 2026-12-28 (creators)"]]),
    );

    const { measured } = (await run({ op: "report" })) as { measured: Row[] };
    expect(measured).toEqual([
      {
        source: "instagram",
        period_start: "2026-12-28",
        period_end: "2026-12-28",
        metrics: { hashtag_posts: { gpucluster: 1180, mlops: 5100 }, account_followers: { "gpu.dana": 2400, rivalcloud: 9000 }, reel_searches: { "gpu waitlist": { returned: 20, on_topic: 2, median_views: 700 } } },
        previous: expect.objectContaining({ period_end: "2026-12-21" }) as Row,
        change: { hashtag_posts: { gpucluster: 180, mlops: 0 }, account_followers: { rivalcloud: 0 }, reel_searches: { "gpu waitlist": { returned: 0, on_topic: 0, median_views: 0 } } },
      },
      { source: "search_trends", period_start: "2026-01-04", period_end: "2026-12-31", metrics: { note: "Index 0 to 100", pain: { "gpu waitlist": { mean: 2.7, peak: 100 } } } },
    ]);

    await engine.execute("gtm_signals", { op: "record", kind: "hiring", summary: "Hiring 3 GPU engineers", source_adapter: "jobs", external_id: "job-1" });
    const today = (await engine.execute("gtm_setup", { op: "today" })).data ?? {};
    expect(today).toMatchObject({ counts: { newSignals: 1, demandResearch: 6 }, summaryLine: expect.stringContaining("1 new signals") as string });
    await engine.execute("gtm_signals", { op: "dismiss", id: String(((await listed("hiring"))[0] ?? {})["id"]) });
    expect((await engine.execute("gtm_setup", { op: "today" })).data).toMatchObject({ counts: { newSignals: 0, demandResearch: 6 }, nextAction: expect.not.stringContaining("Promote") as string });

    write("wrong.json", JSON.stringify({ keyword_md: "keywords.md" }));
    expect((await load({ file: "wrong.json" })).error).toContain("keyword_md, which research.load does not know");
    write("gone.json", JSON.stringify({ competitors_csv: "none.csv" }));
    expect((await load({ file: "gone.json" })).error).toContain("named under competitors_csv");
    expect((await load({ file: "none.json" })).error).toContain("Nothing was loaded");
    expect((await load({ segment_id: "nobody" })).error).toContain('Segment "nobody" not found');
    expect((await engine.execute("gtm_setup", { op: "research.load" })).error).toContain("requires file");
    rmSync(root, { recursive: true });
  });

  it("takes the same commands from the command line and adds the new columns to an older database", async () => {
    const old = new DatabaseSync(":memory:");
    old.exec("CREATE TABLE content_items (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, pipeline_slug TEXT NOT NULL DEFAULT 'default', body_md TEXT NOT NULL) STRICT;");
    ensureSchemaMigrations(old);
    ensureSchemaMigrations(old);
    const columns = (old.prepare("PRAGMA table_info(content_items)").all() as { name: string }[]).map((column) => column.name);
    expect(columns).toEqual(expect.arrayContaining(["page_path", "target_keyword", "meta_title", "meta_description"]));
    old.close();

    const lines: string[] = [];
    const cli = async (...argv: string[]) => {
      const result = await runCli([...argv, "--db", ":memory:"], { stdout: (chunk) => lines.push(chunk), stderr: (chunk) => lines.push(chunk) });
      return result.output;
    };
    expect(await cli("seo", "--help")).toContain("gtm seo — Organic search");
    expect(await cli("seo", "report")).toContain("Workspace not found");
    expect(await cli("setup", "--help")).toContain("research.load");
    expect(await cli("setup", "research.load", "--file", "research.json")).toContain("No workspace found");
  });
});
