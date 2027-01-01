// spec/engine/index.md, "Story: Run digital influencers"
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEngine, handleMcpRequest, openDatabase, runCli } from "../src/index.ts";

type Row = Record<string, unknown>;
interface Answer {
  ok: boolean;
  error?: string;
  data: Row;
}

const DISCLOSURE = "Emma is an AI-generated character. No real person appears in her videos.";
const OWN_PRODUCT = "Emma is made by the team behind Bluebox.";

describe("Story: Run digital influencers", () => {
  let dir: string;
  let db: string;
  let opened: string[];

  const gtm = async (...argv: string[]): Promise<Answer> => {
    const io = { stdout: () => {}, stderr: () => {}, openPage: (url: string) => opened.push(url) };
    const { exitCode, output } = await runCli([...argv, "--db", db], io);
    const answer = JSON.parse(output) as Answer;
    expect(exitCode).toBe(answer.ok ? 0 : 1);
    return { ...answer, data: answer.data ?? {} };
  };
  const influencer = (...argv: string[]) => gtm("influencer", ...argv);
  const saved = async (...argv: string[]): Promise<Row> => {
    const answer = await influencer(...argv);
    expect(answer.error).toBeUndefined();
    return answer.data;
  };
  const refused = async (...argv: string[]): Promise<string> => (await influencer(...argv)).error ?? "it was not refused";
  const pieces = async (...flags: string[]) => (await saved("piece.list", ...flags))["pieces"] as Row[];
  const createEmma = (...flags: string[]) =>
    saved("persona.upsert", "--name", "Emma", "--handle", "@emma.explains", "--ai-disclosure", DISCLOSURE, "--never-mention", '["voice agent startup"]', "--product-names", '["Bluebox"]', ...flags);
  const claim = (platform: string) => saved("channel.upsert", "--platform", platform, "--status", "claimed", "--owner", "Shaw");
  const draftVideo = async (...flags: string[]): Promise<string> => {
    const { piece } = await saved("piece.upsert", "--title", "What is GPT?", "--hook", "You use it every day and nobody told you what it stands for", "--script", "GPT stands for generative pre-trained transformer.", ...flags);
    return String((piece as Row)["id"]);
  };

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "autogtm-influencers-"));
    db = join(dir, "gtm.sqlite");
    opened = [];
    await gtm("setup", "init", "--name", "Voice & <Co>", "--slug", "voice");
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const switchOn = () => gtm("setup", "modules.enable", "--module", "influencers");

  it("stays off until the module is switched on, which puts its cards on the board once", async () => {
    expect(await refused("report")).toContain('gtm_setup modules.enable (module: "influencers")');
    expect((await gtm("setup", "board.show")).data["summary"]).toMatchObject({ todo: 28 });

    expect((await switchOn()).data).toMatchObject({
      active: true,
      boardCardsAdded: ["influencer-persona", "influencer-handles", "influencer-website", "influencer-first-videos", "influencer-cadence", "influencer-metrics"],
    });
    await gtm("board", "move", "influencer-handles", "--to", "doing", "--json");
    expect((await switchOn()).data["boardCardsAdded"]).toBeUndefined();
    const board = (await gtm("setup", "board.show")).data;
    expect(board["summary"]).toMatchObject({ todo: 33, doing: 1 });
    const unsigned = await gtm("board", "move", "influencer-persona", "--to", "done", "--result", "Emma saved", "--json");
    expect(unsigned.error).toContain("signed_off_by");

    expect(await saved("report")).toMatchObject({ personas: [], nextAction: expect.stringContaining("persona.upsert") as string });
  });

  // spec/engine/index.md, "Story: Run digital influencers / A persona says it is AI-generated and is never saved as a real person"
  it("saves a persona only with the text that says it is AI-generated, and never as a real person", async () => {
    await switchOn();
    expect(await refused("persona.upsert", "--name", "Emma")).toContain("only with ai_disclosure");
    expect(await refused("persona.upsert", "--name", "Emma", "--ai-disclosure", DISCLOSURE, "--real-person", "true")).toContain("never saved as a real person");
    expect(await refused("persona.upsert", "--name", "Emma", "--ai-disclosure", DISCLOSURE, "--phase", "launch")).toContain('not "launch"');
    expect(await refused("persona.upsert", "--name", "Emma", "--ai-disclosure", DISCLOSURE, "--phase", "promotion")).toContain("product_names");
    expect((await saved("persona.list"))["personas"]).toEqual([]);

    const { persona } = await createEmma("--niche", "AI explained", "--topics", '["frontier models", "voice assistants"]', "--voice-rules", '["No hype words"]', "--likeness-path", "gtm/influencers/emma/likeness.png");
    expect(persona).toMatchObject({
      slug: "emma",
      name: "Emma",
      handle: "@emma.explains",
      phase: "audience",
      ai_disclosure: DISCLOSURE,
      never_mention: ["voice agent startup"],
      product_names: ["Bluebox"],
      topics: ["frontier models", "voice assistants"],
      voice_rules: ["No hype words"],
      likeness_path: "gtm/influencers/emma/likeness.png",
    });

    expect(await refused("persona.upsert", "--persona", "emma", "--ai-disclosure", " ")).toContain("only with ai_disclosure");
    expect(await refused("persona.upsert", "--persona", "emma", "--real-person", "true")).toContain("never saved as a real person");
    const changed = await saved("persona.upsert", "--persona", "emma", "--intro-line", "Hi, I'm Emma, and I'm an AI.");
    expect(changed["persona"]).toMatchObject({ intro_line: "Hi, I'm Emma, and I'm an AI.", ai_disclosure: DISCLOSURE, topics: ["frontier models", "voice assistants"] });
    expect((await saved("persona.list"))["personas"]).toHaveLength(1);
  });

  // spec/engine/index.md, "Story: Run digital influencers / A person claims each channel, and AutoGTM keeps no password"
  it("records a channel as claimed only with who owns its login, takes no password, and wants an address for a live one", async () => {
    await switchOn();
    await createEmma();
    expect(await refused("channel.upsert", "--platform", "myspace")).toContain('not on "myspace"');
    const planned = await saved("channel.upsert", "--platform", "tiktok");
    expect(planned).toMatchObject({ channel: { platform: "tiktok", handle: "@emma.explains", status: "planned", owner: null }, note: expect.stringContaining("keeps no password") as string });

    expect(await refused("channel.upsert", "--platform", "tiktok", "--status", "claimed")).toContain("only with owner");
    expect(await refused("channel.upsert", "--platform", "tiktok", "--status", "claimed", "--owner", "Shaw", "--password", "hunter2")).toContain('does not know "password"');
    expect(await refused("channel.upsert", "--platform", "tiktok", "--status", "banned", "--owner", "Shaw")).toContain('not "banned"');
    expect((await claim("tiktok"))["channel"]).toMatchObject({ status: "claimed", owner: "Shaw" });
    expect(await refused("channel.upsert", "--platform", "tiktok", "--status", "live")).toContain("A live channel has its address");
    expect(await refused("channel.upsert", "--platform", "tiktok", "--status", "live", "--url", "tiktok")).toContain("full address");
    await saved("channel.upsert", "--platform", "tiktok", "--status", "live", "--url", "https://www.tiktok.com/@emma.explains");
    await saved("channel.upsert", "--platform", "linktree", "--handle", "emma.explains");

    const channels = (await saved("channel.list"))["channels"] as Row[];
    expect(channels.map((channel) => [channel["platform"], channel["status"], channel["owner"], channel["latest"]])).toEqual([
      ["linktree", "planned", null, null],
      ["tiktok", "live", "Shaw", null],
    ]);
    expect(readFileSync(db).includes("hunter2")).toBe(false);
  });

  // spec/engine/index.md, "Story: Run digital influencers / A piece leaves out what the persona holds back, and says so when it names the product"
  it("refuses a piece with a held-back word while the audience is built, and a product name without a disclosure line in promotion", async () => {
    await switchOn();
    await createEmma();
    const heldBack = await influencer("piece.upsert", "--kind", "social", "--title", "Five tools I like", "--script", "Number three is a Voice Agent startup you have not heard of.");
    expect(heldBack.error).toContain('"Emma" is building an audience and leaves out: voice agent startup. Nothing was saved');
    expect(heldBack.data["found"]).toEqual({ never_mention: ["voice agent startup"], product_names: [] });
    expect(await refused("piece.upsert", "--kind", "video", "--title", "The easiest voice agent", "--hook", "bluebox, obviously")).toContain("leaves out: bluebox");
    expect(await refused("piece.upsert", "--kind", "podcast", "--title", "Hello")).toContain('not "podcast"');
    expect(await pieces()).toEqual([]);

    const clean = await saved("piece.upsert", "--kind", "blog", "--title", "Blueboxes are not a thing", "--script", "A post about boxes.", "--topic", "frontier models", "--due-on", "2027-01-15");
    expect(clean["piece"]).toMatchObject({ persona: "emma", kind: "blog", status: "idea", topic: "frontier models", due_on: "2027-01-15", lint_status: "pass" });
    const id = String((clean["piece"] as Row)["id"]);
    expect(await refused("piece.upsert", "--id", id, "--script", "Use Bluebox.")).toContain("leaves out: bluebox");
    expect((await pieces())[0]).toMatchObject({ script: "A post about boxes." });

    await saved("persona.upsert", "--persona", "emma", "--phase", "promotion");
    const undisclosed = await refused("piece.upsert", "--kind", "video", "--title", "Voice agents reviewed", "--script", "Bluebox was the easiest to set up.");
    expect(undisclosed).toContain("names the product (Bluebox) and has no disclosure line. Nothing was saved");
    const review = await saved("piece.upsert", "--kind", "video", "--title", "Voice agents reviewed", "--script", "Bluebox was the easiest to set up.", "--disclosure", OWN_PRODUCT);
    expect(review["piece"]).toMatchObject({ disclosure: OWN_PRODUCT, status: "idea" });
    expect(await pieces("--kind", "video")).toHaveLength(1);

    await saved("persona.upsert", "--persona", "emma", "--phase", "audience");
    const reviewId = String((review["piece"] as Row)["id"]);
    await saved("piece.upsert", "--id", id, "--status", "edited");
    expect(await refused("piece.upsert", "--id", reviewId, "--status", "edited")).toContain("leaves out: bluebox");
    expect(await refused("piece.approve", "--id", reviewId, "--approved-by", "Shaw")).toContain("Voice agents reviewed");
  });

  // spec/engine/index.md, "Story: Run digital influencers / Only a named person approves a piece, and only an approved piece is recorded as posted"
  it("lets only a named person approve an edited piece, wants a new yes after a change, and records a post only after the yes", async () => {
    await switchOn();
    await createEmma();
    await claim("tiktok");
    await saved("channel.upsert", "--platform", "youtube");
    const id = await draftVideo("--status", "scripted");
    const post = ["post.record", "--id", id, "--platform", "tiktok", "--url", "https://www.tiktok.com/@emma.explains/video/1"];

    expect(await refused("piece.upsert", "--id", id, "--status", "approved")).toContain("Only a named person approves a piece");
    expect(await refused("piece.upsert", "--id", id, "--status", "posted")).toContain("posted by a person");
    expect(await refused("piece.upsert", "--id", id, "--status", "viral")).toContain('not "viral"');
    expect(await refused("piece.approve", "--id", id, "--approved-by", "Shaw")).toContain("Only an edited piece is approved, and this one is scripted");
    expect(await refused(...post)).toContain("It is scripted, and only a piece that a named person approved is posted");

    await saved("piece.upsert", "--id", id, "--status", "edited");
    expect(await refused("piece.approve", "--id", id)).toContain("Approving needs approved_by");
    expect(await refused("piece.approve", "--id", id, "--approved-by", " ")).toContain("never approve for them");
    expect(await refused("piece.approve", "--id", id, "--approved-by", "Shaw")).toContain("only with asset_path");
    expect((await pieces())[0]).toMatchObject({ status: "edited", approved_by: null });
    const today = (await gtm("setup", "today")).data;
    expect(today["counts"]).toMatchObject({ piecesAwaitingYes: 1, piecesToPost: 0 });

    await saved("piece.upsert", "--id", id, "--asset-path", "gtm/influencers/emma/videos/what-is-gpt.mp4");
    const approved = await saved("piece.approve", "--id", id, "--approved-by", "Shaw");
    expect(approved).toMatchObject({ piece: { status: "approved", approved_by: "Shaw" }, note: expect.stringContaining("AutoGTM posts nothing") as string });

    const changed = await saved("piece.upsert", "--id", id, "--hook", "Nobody told you what GPT stands for", "--status", "approved");
    expect(changed).toMatchObject({ piece: { status: "edited", approved_by: null, approved_at: null }, note: expect.stringContaining("needs a new yes") as string });
    expect(await refused(...post)).toContain("It is edited");
    await saved("piece.approve", "--id", id, "--approved-by", "Shaw");
    expect((await saved("piece.upsert", "--id", id, "--due-on", "2027-01-05"))["piece"]).toMatchObject({ status: "approved", approved_by: "Shaw", due_on: "2027-01-05" });

    expect(await refused("post.record", "--id", id, "--platform", "tiktok")).toContain("Say where the post is: url");
    expect(await refused("post.record", "--id", id, "--platform", "youtube", "--url", "https://youtu.be/1")).toContain('no claimed channel on "youtube"');
    expect(await refused("post.record", "--id", id, "--platform", "instagram", "--url", "https://instagram.com/p/1")).toContain('no claimed channel on "instagram"');
    const posted = await saved(...post, "--posted-on", "2027-01-06");
    expect(posted["piece"]).toMatchObject({ status: "posted", posts: { tiktok: { url: "https://www.tiktok.com/@emma.explains/video/1", posted_on: "2027-01-06" } } });
    await claim("youtube");
    await saved("post.record", "--id", id, "--platform", "youtube", "--url", "https://youtu.be/1", "--posted-on", "2027-01-07");
    expect(Object.keys((await pieces("--status", "posted"))[0]?.["posts"] as Row)).toEqual(["tiktok", "youtube"]);

    expect(await refused("piece.upsert", "--id", id, "--script", "Something else.")).toContain("A posted piece keeps its text");
    expect(await refused("piece.upsert", "--id", id, "--status", "idea")).toContain("A posted piece keeps its text");
    await gtm("setup", "modules.enable", "--module", "content");
    const overwritten = await gtm("content", "upsert", "--id", id, "--body-md", "Rewritten without a yes", "--status", "published");
    expect(overwritten.error).toContain('is a piece of the persona "emma"');
    expect((await pieces())[0]).toMatchObject({ script: "GPT stands for generative pre-trained transformer.", status: "posted" });
  });

  it("does not approve a piece whose claim the Claims Register blocks", async () => {
    await switchOn();
    await gtm("setup", "modules.enable", "--module", "claims");
    await gtm("markets", "claim.upsert", "--code", "D1", "--polarity", "dont_say", "--text", "SOC2 certified");
    await createEmma();
    const id = await draftVideo("--kind", "blog", "--script", "The tool is SOC2 certified.", "--status", "edited");
    expect((await pieces())[0]).toMatchObject({ lint_status: "blocked" });
    expect(await refused("piece.approve", "--id", id, "--approved-by", "Shaw")).toContain("blocked by the Claims Register");
    await saved("piece.upsert", "--id", id, "--script", "The tool explains itself.");
    expect((await saved("piece.approve", "--id", id, "--approved-by", "Shaw"))["piece"]).toMatchObject({ status: "approved" });
  });

  // spec/engine/index.md, "Story: Run digital influencers / What was measured is recorded by day, and an unknown number stays out"
  it("records what was measured by day, leaves unknown numbers out, and shows it in the report, on the page and over MCP", async () => {
    await switchOn();
    await createEmma("--niche", "AI <explained>");
    await claim("tiktok");
    const id = await draftVideo("--status", "edited", "--asset-path", "videos/what-is-gpt.mp4", "--due-on", "2027-01-05");
    await draftVideo("--title", "Claude Code in 60 seconds", "--kind", "social", "--due-on", "2027-01-03");
    await draftVideo("--title", "No due day yet");

    const record = (...flags: string[]) => ["metrics.record", "--platform", "tiktok", ...flags];
    expect(await refused(...record("--day", "2027-01-06", "--metrics", '{"followers":-1}'))).toContain("whole numbers from 0");
    expect(await refused(...record("--day", "2027-01-06", "--metrics", '{"followers":1.5}'))).toContain("so not followers");
    expect(await refused(...record("--day", "2027-01-06", "--metrics", '{"revenue":10}'))).toContain("so not revenue");
    expect(await refused(...record("--day", "2027-01-06"))).toContain("never counted as 0");
    expect(await refused(...record("--day", "yesterday", "--metrics", '{"followers":1}'))).toContain('not "yesterday"');
    expect(await refused("metrics.record", "--platform", "youtube", "--metrics", '{"followers":1}')).toContain('no channel on "youtube"');

    await saved(...record("--day", "2027-01-06", "--metrics", '{"followers":120}', "--source-url", "https://www.tiktok.com/@emma.explains"));
    await saved(...record("--day", "2027-01-07", "--metrics", '{"followers":150}'));
    expect(await saved(...record("--day", "2027-01-07", "--metrics", '{"link_clicks":9}'))).toMatchObject({ scope: "channel", metrics: { followers: 150, link_clicks: 9 } });
    await saved("piece.approve", "--id", id, "--approved-by", "Shaw");
    await saved("post.record", "--id", id, "--platform", "tiktok", "--url", "https://www.tiktok.com/@emma.explains/video/1", "--posted-on", "2027-01-06");
    expect(await saved(...record("--id", id, "--day", "2027-01-07", "--metrics", '{"views":4300,"likes":310,"shares":0}'))).toMatchObject({ scope: "piece" });

    const report = await saved("report");
    const [emma] = report["personas"] as { channels: Row[]; pieces: { byStatus: Record<string, Row[]>; dueNext: Row[]; awaitingYes: number; total: number } }[];
    expect(emma?.channels).toMatchObject([
      { platform: "tiktok", status: "claimed", latest: { day: "2027-01-07", since: "2027-01-06", metrics: { followers: 150, link_clicks: 9 }, change: { followers: 30 } } },
    ]);
    expect(emma?.pieces.byStatus["posted"]).toMatchObject([{ title: "What is GPT?", approved_by: "Shaw", latest: { tiktok: { metrics: { views: 4300, likes: 310, shares: 0 } } } }]);
    expect(emma?.pieces.dueNext.map((piece) => [piece["title"], piece["due_on"]])).toEqual([["Claude Code in 60 seconds", "2027-01-03"], ["No due day yet", null]]);
    expect(emma?.pieces).toMatchObject({ total: 3, awaitingYes: 0 });
    expect(report["nextAction"]).toContain("Plan the next pieces");

    const page = await saved("dashboard");
    expect(opened).toEqual([page["url"]]);
    expect(opened[0]).toMatch(/^file:\/\/.*\/influencers\/voice\.html$/);
    const html = readFileSync(join(dir, "influencers", "voice.html"), "utf8");
    expect(html).toContain(`data-story='spec/engine/index.md, "Story: Run digital influencers"'`);
    expect(html).toContain("<h1>Voice &amp; &lt;Co&gt; · influencers</h1>");
    expect(html).toContain('<span class="sign">AI-generated</span><span>audience</span><span>AI &lt;explained&gt;</span>');
    expect(html).toContain(DISCLOSURE);
    expect(html).toContain('<span class="status" data-status="claimed">claimed</span>');
    expect(html).toContain("<td>Shaw</td>");
    expect(html).toContain('followers <b>150</b> <span class="change">+30</span>');
    expect(html).toContain("<b>Approved by</b> Shaw");
    expect(html).toContain('<a href="https://www.tiktok.com/@emma.explains/video/1">tiktok</a>');
    expect(html).toContain("views <b>4300</b>");
    expect(html).toContain("Claude Code in 60 seconds <span class=\"meta\">due 2027-01-03</span>");
    expect(html.indexOf('<div data-status="posted">')).toBeLessThan(html.indexOf(`data-piece="${id}"`));
    expect(html.indexOf('<div data-status="idea">')).toBeLessThan(html.indexOf('<div data-status="scripted">'));

    const engine = createEngine(openDatabase(db));
    try {
      const listed = await handleMcpRequest(engine, { id: 1, method: "tools/list" });
      expect((listed?.result?.["tools"] as { name: string }[]).map((tool) => tool.name)).toContain("gtm_influencer");
      const call = await handleMcpRequest(engine, { id: 2, method: "tools/call", params: { name: "gtm_influencer", arguments: { op: "piece.approve", id, approved_by: "" } } });
      expect(call?.result?.["isError"]).toBe(true);
      const shown = await handleMcpRequest(engine, { id: 3, method: "tools/call", params: { name: "gtm_influencer", arguments: { op: "report", persona: "emma" } } });
      expect(shown?.result?.["structuredContent"]).toMatchObject({ ok: true, project: { slug: "voice" }, data: { personas: [{ persona: { slug: "emma", ai_disclosure: DISCLOSURE } }] } });
    } finally {
      engine.close();
    }
  });

  it("asks which persona is meant once there are two", async () => {
    await switchOn();
    await createEmma();
    await saved("persona.upsert", "--name", "Max Bytes", "--ai-disclosure", "Max is an AI-generated character.");
    expect(await refused("channel.upsert", "--platform", "x")).toContain("persona is one of emma, max-bytes");
    expect(await refused("report", "--persona", "nobody")).toContain("persona is one of emma, max-bytes");
    expect((await saved("channel.upsert", "--persona", "max-bytes", "--platform", "x"))["channel"]).toMatchObject({ influencer_slug: "max-bytes", handle: null });
    expect(((await saved("report", "--persona", "max-bytes"))["personas"] as Row[])).toHaveLength(1);
  });
});
