// spec/engine/index.md, "Story: Run digital influencers"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, runCli } from "../src/index.ts";
import { createFakePostiz } from "./fake-postiz.ts";
import type { FakePostiz } from "./fake-postiz.ts";

type Row = Record<string, unknown>;
interface Answer {
  ok: boolean;
  error?: string;
  data: Row;
}

const DISCLOSURE = "Emma is an AI-generated character. No real person appears in her videos.";
const HOOK = "You use it every day and nobody told you what it stands for";
const AHEAD = "2099-01-15T17:00:00.000Z";

describe("Story: Run digital influencers, with the project's own Postiz", () => {
  let dir: string;
  let db: string;
  let postiz: FakePostiz;
  let ran: string[];
  let docker: { installed: boolean; running: boolean };

  const gtm = async (...argv: string[]): Promise<Answer> => {
    const { exitCode, output } = await runCli([...argv, "--db", db], {
      stdout: () => {},
      stderr: () => {},
      fetchImpl: postiz.fetchImpl,
      secretsPath: join(dir, "secrets.enc"),
      postizDir: join(dir, "postiz"),
      runCommand: (command, args) => {
        ran.push([command, ...args].join(" "));
        const isCheck = args.includes("version");
        const works = isCheck ? docker.installed : docker.running;
        return Promise.resolve({ code: works ? 0 : 1, output: works ? "" : "Cannot connect to the Docker daemon" });
      },
    });
    const answer = JSON.parse(output) as Answer;
    expect(exitCode).toBe(answer.ok ? 0 : 1);
    return { ...answer, data: answer.data ?? {} };
  };
  const saved = async (...argv: string[]): Promise<Row> => {
    const answer = await gtm(...argv);
    expect(answer.error).toBeUndefined();
    return answer.data;
  };
  const refused = async (...argv: string[]): Promise<string> => (await gtm(...argv)).error ?? "it was not refused";
  const piece = async (id: string): Promise<Row> => ((await saved("influencer", "piece.list"))["pieces"] as Row[]).find((row) => row["id"] === id) ?? {};
  const connect = () => saved("postiz", "connect", "--postiz-key", postiz.key);
  const claim = (platform: string) => saved("influencer", "channel.upsert", "--platform", platform, "--status", "claimed", "--owner", "Shaw");
  const draft = async (...flags: string[]): Promise<string> => {
    const answer = await saved("influencer", "piece.upsert", "--title", "What is GPT?", "--hook", HOOK, "--script", "GPT stands for generative pre-trained transformer.", "--status", "edited", ...flags);
    return String((answer["piece"] as Row)["id"]);
  };
  const approve = (id: string) => saved("influencer", "piece.approve", "--id", id, "--approved-by", "Shaw");
  const linkInstagram = async () => {
    postiz.channels.push({ id: "ig-1", name: "Emma", identifier: "instagram-standalone", profile: "emma.explains", disabled: false, refreshNeeded: false });
    await connect();
    await claim("instagram");
    await saved("influencer", "channel.link", "--platform", "instagram");
  };

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "autogtm-postiz-"));
    db = join(dir, "gtm.sqlite");
    postiz = createFakePostiz();
    ran = [];
    docker = { installed: true, running: true };
    await gtm("setup", "init", "--name", "Voice", "--slug", "voice");
    await gtm("setup", "modules.enable", "--module", "influencers");
    await saved("influencer", "persona.upsert", "--name", "Emma", "--handle", "@emma.explains", "--ai-disclosure", DISCLOSURE, "--assets-dir", dir);
    writeFileSync(join(dir, "gpt.mp4"), "not a real video");
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  // spec/engine/index.md, "Story: Run digital influencers / An approved piece is queued in Postiz only for a linked channel, and is posted once Postiz says so"
  it("starts Postiz with Docker from its own files, and never writes the settings file twice", async () => {
    docker.installed = false;
    expect(await refused("postiz", "start")).toContain("Docker was not found");
    docker = { installed: true, running: false };
    expect(await refused("postiz", "start")).toContain("not running");
    expect(existsSync(join(dir, "postiz", "docker-compose.yaml"))).toBe(false);

    docker.running = true;
    const started = await saved("postiz", "start");
    expect(started).toMatchObject({ started: true, url: "http://localhost:4007" });
    expect(ran.at(-1)).toBe(`docker compose -p autogtm-postiz -f ${join(dir, "postiz", "docker-compose.yaml")} up -d`);
    const compose = readFileSync(join(dir, "postiz", "docker-compose.yaml"), "utf8");
    expect(compose).toContain("'127.0.0.1:4007:5000'");
    expect(compose).not.toContain("container_name");
    expect(existsSync(join(dir, "postiz", "dynamicconfig", "development-sql.yaml"))).toBe(true);

    const settings = join(dir, "postiz", "postiz.env");
    const secret = /^JWT_SECRET=(\S{40,})$/m.exec(readFileSync(settings, "utf8"))?.[1];
    expect(secret).toBeDefined();
    writeFileSync(settings, `${readFileSync(settings, "utf8")}X_API_KEY=mine\n`);
    await saved("postiz", "start");
    expect(readFileSync(settings, "utf8")).toContain(`JWT_SECRET=${secret ?? ""}\n`);
    expect(readFileSync(settings, "utf8")).toContain("X_API_KEY=mine");

    expect(await saved("postiz", "stop")).toMatchObject({ stopped: true });
    expect(ran.at(-1)).toContain(" stop");
  });

  it("connects only with a key Postiz accepts, and keeps the key out of the database", async () => {
    expect(await refused("postiz", "connect")).toContain("postiz_key");
    expect(await refused("postiz", "connect", "--postiz-key", "wrong")).toContain("did not accept this key");
    expect(await saved("postiz", "status")).toMatchObject({ running: true, connected: false });

    postiz.channels.push({ id: "bs-1", name: "Emma", identifier: "bluesky", profile: "emma.bsky.social", disabled: false, refreshNeeded: false });
    expect(await connect()).toMatchObject({ connected: true, postiz_url: "http://localhost:4007", channels: [{ id: "bs-1", platform: "bluesky" }] });
    expect(readFileSync(db).includes(postiz.key)).toBe(false);
    expect(await saved("postiz", "status")).toMatchObject({ connected: true, channels: [{ id: "bs-1", handle: "emma.bsky.social" }] });

    postiz.online = false;
    expect(await saved("postiz", "status")).toMatchObject({ running: false, next: expect.stringContaining("gtm postiz start") as string });
  });

  // spec/engine/index.md, "Story: Run digital influencers / A person claims each channel, and AutoGTM keeps no password"
  it("links a channel only once it is claimed, and only to a Postiz channel on its own platform", async () => {
    await saved("influencer", "channel.upsert", "--platform", "instagram");
    expect(await refused("influencer", "channel.link", "--platform", "instagram")).toContain("no Postiz yet");
    await connect();
    expect(await refused("influencer", "channel.link", "--platform", "instagram")).toContain("Postiz has no channel on instagram yet");

    postiz.channels.push(
      { id: "tt-1", name: "Emma", identifier: "tiktok", profile: "emma", disabled: false, refreshNeeded: false },
      { id: "ig-1", name: "Emma", identifier: "instagram-standalone", profile: "emma.explains", disabled: false, refreshNeeded: false },
    );
    expect(await refused("influencer", "channel.link", "--platform", "instagram")).toContain("still planned");
    await claim("instagram");
    expect(await refused("influencer", "channel.link", "--platform", "instagram", "--postiz-id", "tt-1")).toContain("is on tiktok, not on instagram");
    const linked = await saved("influencer", "channel.link", "--platform", "instagram");
    expect(linked["channel"]).toMatchObject({ platform: "instagram", postiz_id: "ig-1", postiz_name: "instagram-standalone" });
  });

  // spec/engine/index.md, "Story: Run digital influencers / An approved piece is queued in Postiz only for a linked channel, and is posted once Postiz says so"
  it("queues only an approved piece for a linked channel, with the approved text, its file and the AI mark", async () => {
    const id = await draft("--asset-path", "gpt.mp4", "--disclosure", "Emma is made by the team behind Bluebox.");
    await linkInstagram();
    await claim("tiktok");

    expect(await refused("influencer", "post.queue", "--id", id, "--platform", "instagram", "--at", AHEAD)).toContain("only a piece that a named person approved is queued");
    await approve(id);
    expect(await refused("influencer", "post.queue", "--id", id, "--platform", "tiktok", "--at", AHEAD)).toContain("linked to Postiz");
    expect(await refused("influencer", "post.queue", "--id", id, "--platform", "instagram", "--at", "2020-01-01T00:00:00Z")).toContain("already past");
    expect(postiz.created).toEqual([]);

    const queued = await saved("influencer", "post.queue", "--id", id, "--platform", "instagram", "--at", AHEAD, "--settings", '{"made_with_ai":false,"is_trial_reel":true}');
    expect(queued["sent"]).toMatchObject({ text: `${HOOK}\n\nEmma is made by the team behind Bluebox.` });
    expect(postiz.uploads).toEqual([{ name: "gpt.mp4", type: "video/mp4", size: 16 }]);
    expect(postiz.created).toMatchObject([
      {
        type: "schedule",
        date: AHEAD,
        posts: [
          {
            integration: { id: "ig-1" },
            value: [{ content: `${HOOK}\n\nEmma is made by the team behind Bluebox.`, image: [{ id: "media-1" }] }],
            settings: { __type: "instagram-standalone", post_type: "post", made_with_ai: true, is_trial_reel: true },
          },
        ],
      },
    ]);
    expect(await piece(id)).toMatchObject({ status: "approved", posts: { instagram: { reported: "queued", postiz_id: "post-1", queued_for: AHEAD } } });
    expect(await refused("influencer", "post.queue", "--id", id, "--platform", "instagram")).toContain("already queued");

    expect(await refused("influencer", "piece.upsert", "--id", id, "--hook", "A new hook nobody approved")).toContain("keeps its text until it is taken out");
    await saved("influencer", "post.unqueue", "--id", id, "--platform", "instagram");
    expect(postiz.posts.size).toBe(0);
    const changed = await saved("influencer", "piece.upsert", "--id", id, "--hook", "A new hook nobody approved");
    expect(changed["piece"]).toMatchObject({ status: "edited", posts: {} });
    expect(await refused("influencer", "post.queue", "--id", id, "--platform", "instagram")).toContain("only a piece that a named person approved");
  });

  it("links and queues in a database that an older version made, before it knew Postiz", async () => {
    const old = openDatabase(db);
    old.exec(`
      ALTER TABLE workspaces DROP COLUMN postiz_url;
      ALTER TABLE workspaces DROP COLUMN postiz_key_ref;
      ALTER TABLE influencer_channels DROP COLUMN postiz_id;
      ALTER TABLE influencer_channels DROP COLUMN postiz_name;
      PRAGMA user_version = 7;
    `);
    old.close();

    const id = await draft("--asset-path", "gpt.mp4");
    await linkInstagram();
    await approve(id);
    await saved("influencer", "post.queue", "--id", id, "--platform", "instagram", "--at", AHEAD);
    expect(await piece(id)).toMatchObject({ posts: { instagram: { reported: "queued", postiz_id: "post-1" } } });
    expect(((await saved("influencer", "channel.list"))["channels"] as Row[])[0]).toMatchObject({ postiz_id: "ig-1" });
  });

  it("queues a video only with its file", async () => {
    const id = await draft("--kind", "video", "--asset-path", "missing.mp4");
    await linkInstagram();
    await approve(id);
    expect(await refused("influencer", "post.queue", "--id", id, "--platform", "instagram")).toContain("Its file was not found: missing.mp4");
    expect(postiz.created).toEqual([]);
  });

  it("counts a piece as posted only once Postiz published it with its address, and never a failed one", async () => {
    await linkInstagram();
    const first = await draft("--asset-path", "gpt.mp4");
    const second = await draft("--asset-path", "gpt.mp4", "--title", "What is a token?");
    await approve(first);
    await approve(second);
    await saved("influencer", "post.queue", "--id", first, "--platform", "instagram", "--at", AHEAD);
    await saved("influencer", "post.queue", "--id", second, "--platform", "instagram", "--at", AHEAD);

    expect(await saved("influencer", "post.sync")).toMatchObject({ posted: [], failed: [], queued: [{ id: first }, { id: second }] });
    expect((await saved("influencer", "report"))["nextAction"]).toContain("post.sync");

    postiz.publish("post-1", null);
    postiz.fail("post-2", "Media could not be fetched");
    const early = await saved("influencer", "post.sync");
    expect(early).toMatchObject({ posted: [], failed: [{ id: second, error: "Media could not be fetched" }], queued: [{ id: first, note: expect.stringContaining("gave no address") as string }] });
    expect(await piece(second)).toMatchObject({ status: "approved", posts: { instagram: { reported: "failed", error: "Media could not be fetched" } } });

    postiz.publish("post-1", "https://www.instagram.com/reel/abc/");
    expect(await saved("influencer", "post.sync")).toMatchObject({ posted: [{ id: first, url: "https://www.instagram.com/reel/abc/" }], failed: [], queued: [] });
    expect(await piece(first)).toMatchObject({ status: "posted", posts: { instagram: { reported: "posted", url: "https://www.instagram.com/reel/abc/", posted_on: "2099-01-15" } } });
    expect(await saved("influencer", "post.sync")).toMatchObject({ note: "Nothing is queued in Postiz" });

    const again = await saved("influencer", "post.queue", "--id", second, "--platform", "instagram");
    expect(again["piece"]).toMatchObject({ posts: { instagram: { reported: "queued", postiz_id: "post-3" } } });
    expect(postiz.created[2]).toMatchObject({ type: "now" });
  });

  // spec/engine/index.md, "Story: Run digital influencers / What was measured is recorded by day, and an unknown number stays out"
  it("records the numbers Postiz has under their own names, and leaves an unknown one out", async () => {
    await linkInstagram();
    expect(await refused("influencer", "metrics.pull", "--platform", "instagram")).toContain("never counted as 0");

    postiz.numbers.set("ig-1", [
      { label: "Followers", data: [{ total: "118", date: "2027-01-01" }, { total: "131", date: "2027-01-02" }] },
      { label: "Impressions", data: [{ total: "400", date: "2027-01-01" }, { total: "250", date: "2027-01-02" }] },
      { label: "Profile visits", data: [{ total: "9", date: "2027-01-02" }] },
    ]);
    const pulled = await saved("influencer", "metrics.pull", "--platform", "instagram", "--day", "2027-01-02");
    expect(pulled).toMatchObject({ platform: "instagram", day: "2027-01-02", scope: "channel", metrics: { followers: 131, views: 650 }, left_out: ["Profile visits"] });
    const [channel] = (await saved("influencer", "channel.list"))["channels"] as Row[];
    expect(channel).toMatchObject({ latest: { day: "2027-01-02", metrics: { followers: 131, views: 650 } } });
  });
});
