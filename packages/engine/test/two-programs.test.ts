// spec/engine/index.md, "Story: Enforce outreach safety"
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEngine, openDatabase } from "../src/index.ts";
import type { AutoGtmEngine } from "../src/index.ts";
import { createFakeHomou } from "./fake-homou.ts";

type Row = Record<string, unknown>;

const HOMOU_URL = "http://127.0.0.1:4747";
const CLI = join(import.meta.dirname, "../src/cli/main.ts");

function makeSignal(): { fire: () => void; fired: Promise<void> } {
  let fire = () => {};
  const fired = new Promise<void>((resolve) => {
    fire = resolve;
  });
  return { fire, fired };
}

describe("Several programs on one database", () => {
  let dir: string;
  let dbPath: string;
  let engines: AutoGtmEngine[];

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "autogtm-two-programs-"));
    dbPath = join(dir, "gtm.sqlite");
    engines = [];
  });
  afterEach(() => {
    for (const engine of engines) engine.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const start = (fetchImpl: typeof fetch) => {
    const engine = createEngine(openDatabase(dbPath), { secretsPath: join(dir, "secrets.enc"), fetchImpl });
    engines.push(engine);
    return async (tool: Parameters<AutoGtmEngine["execute"]>[0], args: Row): Promise<Row> => {
      const res = await engine.execute(tool, args);
      if (!res.ok) throw new Error(res.error);
      return res.data ?? {};
    };
  };
  const offline = () => start(() => Promise.reject(new Error("offline")));
  const slowly = (fetchImpl: typeof fetch, isSlow: (method: string, path: string) => boolean) => {
    const [reached, go] = [makeSignal(), makeSignal()];
    const slow: typeof fetch = async (input, init) => {
      const answer = await fetchImpl(input, init);
      if (!isSlow(init?.method ?? "GET", new URL(input instanceof Request ? input.url : input).pathname)) return answer;
      reached.fire();
      await go.fired;
      return answer;
    };
    return { slow, reached: reached.fired, go: go.fire };
  };
  const atOnce = async (commands: readonly string[][]) => {
    const startAt = Date.now() + 1500;
    const program = `
      const { runCli } = await import(${JSON.stringify(CLI)});
      while (Date.now() < ${startAt});
      process.exitCode = (await runCli([...JSON.parse(process.argv[1]), "--db", ${JSON.stringify(dbPath)}], { secretsPath: ${JSON.stringify(join(dir, "secrets.enc"))} })).exitCode;`;
    const env = { PATH: process.env["PATH"] ?? "", HOME: dir };
    const run = promisify(execFile);
    return Promise.all(
      commands.map(async (command) => {
        try {
          await run(process.execPath, ["--input-type=module", "-e", program, JSON.stringify(command)], { env });
          return "ok";
        } catch (err) {
          return err instanceof Error && "stderr" in err ? String(err.stderr) : String(err);
        }
      }),
    );
  };

  it("keeps do not contact when an edit that began before the STOP ends after it", async () => {
    const homou = createFakeHomou((made) => `h-${made}`);
    const { slow, reached, go } = slowly(homou.fetchImpl, (method, path) => method === "PATCH" && path.includes("/contacts/"));
    const [first, second] = [start(slow), start(homou.fetchImpl)];
    await first("gtm_setup", { op: "init", name: "P", slug: "p", homou_url: HOMOU_URL });
    const kim = (await first("gtm_crm", { op: "contact.upsert", name: "Kim Lee", email: "kim@acme.example" }))["contact"] as Row;
    const edit = first("gtm_crm", { op: "contact.upsert", id: kim["id"], name: "Kim Lee", title: "CTO" });
    await reached;
    const stop = second("gtm_inbox", { op: "ingest", from_addr: "kim.private@mail.example", contact_id: kim["id"], body_text: "STOP" });
    go();
    await stop;
    expect(await edit).toMatchObject({ suppressed: true, contact: { title: "CTO", restriction: "do_not_contact", readiness: "fenced" } });
    await expect(second("gtm_outreach", { op: "draft.stage", contact_id: kim["id"], body: "hello" })).rejects.toThrow("STOP");
    expect(homou.contacts.get(String(kim["id"]))).toMatchObject({ dnd: { all: true } });
  });

  it.each([
    ["Not interested. Please cease all contact.", "may be a STOP", []],
    ["STOP", "STOP suppression", []],
    [null, null, [{ to: "kim@acme.example" }]],
  ])("takes a text back from Homou when %j arrives while it is being staged", async (body_text, reason, sent) => {
    const homou = createFakeHomou((made) => `h-${made}`);
    homou.addContact({ id: "c-kim", firstName: "Kim", email: "kim@acme.example" });
    const { slow, reached, go } = slowly(homou.fetchImpl, (method, path) => method === "POST" && path === "/api/ai/approvals");
    const [first, second] = [start(slow), start(homou.fetchImpl)];
    await first("gtm_setup", { op: "init", name: "P", slug: "p", homou_url: HOMOU_URL });
    const text = { op: "draft.stage", contact_id: "c-kim", email: "kim@acme.example", subject: "Hi", body: "hello", stage_homou: true };
    const staging = first("gtm_outreach", text);
    await reached;
    if (body_text) await second("gtm_inbox", { op: "ingest", from_addr: "kim@acme.example", body_text });
    go();
    const { homouStage, draft } = await staging;
    expect(homouStage).toMatchObject(reason ? { staged: false, error: expect.stringContaining(reason) as string } : { staged: true });
    expect(draft).toMatchObject({ status: reason ? "paused_gate" : "staged" });
    for (const approval of homou.approvals.keys()) homou.sayYes(approval);
    expect(homou.sent).toMatchObject(sent);
  });

  // spec/engine/index.md, "Story: Enforce outreach safety / Messages on other sites wait as cards that only a person sends"
  it.each([
    ["STOP", "STOP suppression"],
    [null, null],
  ])("says that a card waits in Homou when %j arrives while it is being made, and never that it was taken back", async (body_text, reason) => {
    const homou = createFakeHomou((made) => `h-${made}`);
    homou.addContact({ id: "c-kim", firstName: "Kim", email: "kim@acme.example.test" });
    const { slow, reached, go } = slowly(homou.fetchImpl, (method, path) => method === "POST" && path === "/api/social");
    const [first, second] = [start(slow), start(homou.fetchImpl)];
    await first("gtm_setup", { op: "init", name: "P", slug: "p", homou_url: HOMOU_URL });
    const staging = first("gtm_outreach", { op: "draft.stage", contact_id: "c-kim", channel: "x", recipient_handle: "@kimlee", body: "hello", stage_homou: true });
    await reached;
    if (body_text) await second("gtm_inbox", { op: "ingest", from_addr: "@kimlee", channel: "x", body_text });
    go();
    const { homouStage, draft } = (await staging) as { homouStage: Row; draft: Row };
    expect(homouStage).toMatchObject({ staged: reason === null });
    if (reason) expect(homouStage["error"]).toMatch(new RegExp(`^Not to be sent, because .*${reason}.*a person has to press Skip there`));
    expect(draft).toMatchObject({ status: reason ? "paused_gate" : "staged", homou_approval_id: draft["id"] });
    expect(homou.cards.get(String(draft["id"]))).toMatchObject({ status: "waiting" });
    expect(homou.answerCard(draft["id"], "sent")).toBe(reason ? "refused" : "taken");
  });

  it("loses no detail, no pipeline and no STOP when four commands run at the same moment", async () => {
    const run = offline();
    await run("gtm_setup", { op: "init", name: "P", slug: "p" });
    const kim = (await run("gtm_crm", { op: "contact.upsert", name: "Kim Lee", email: "kim@acme.example" }))["contact"] as Row;
    for (let round = 0; round < 3; round += 1) {
      const edit = (flag: string, value: string) => ["crm", "contact.upsert", "--name", "Kim Lee", "--email", "kim@acme.example", flag, `${value}-${round}`];
      expect(await atOnce([edit("--title", "CTO"), edit("--role", "buyer"), edit("--x-handle", "@kim"), edit("--line-level", "atl")])).toEqual(["ok", "ok", "ok", "ok"]);
      const saved = (await run("gtm_crm", { op: "contact.get", id: kim["id"] }))["contact"];
      expect(saved).toMatchObject({ title: `CTO-${round}`, role: `buyer-${round}`, x_handle: `@kim-${round}`, line_level: `atl-${round}`, restriction: "none" });
    }
    const pipelines = ["alpha", "beta", "gamma"];
    await atOnce(pipelines.map((name) => ["setup", "pipeline.upsert", "--name", name]));
    expect(((await run("gtm_setup", { op: "pipeline.list" }))["pipelines"] as Row[]).map((pipeline) => pipeline["slug"])).toEqual(expect.arrayContaining(pipelines));

    const id = String(kim["id"]);
    await atOnce([
      ["inbox", "ingest", "--from-addr", "kim.private@mail.example", "--contact-id", id, "--body-text", "STOP"],
      ["crm", "contact.upsert", "--id", id, "--name", "Kim Lee", "--title", "CEO"],
      ["crm", "contact.upsert", "--id", id, "--name", "Kim Lee", "--role", "owner"],
    ]);
    expect((await run("gtm_crm", { op: "contact.get", id }))["contact"]).toMatchObject({ title: "CEO", role: "owner", restriction: "do_not_contact", readiness: "fenced" });
  }, 60_000);

  it("records every STOP when four programs open an older database at the same moment", async () => {
    const stops = [1, 2, 3, 4].map((i) => ["inbox", "ingest", "--from-addr", `kim${i}@acme.example`, "--body-text", "STOP"]);
    const before = openDatabase(dbPath);
    before.exec(`
      INSERT INTO workspaces (id, slug, name, created_at, updated_at) VALUES ('p', 'p', 'P', 1, 1);
      ALTER TABLE suppressions DROP COLUMN old_code;
      ALTER TABLE suppressions DROP COLUMN alias_of;
      ALTER TABLE suppressions DROP COLUMN delivered_to_json;
      ALTER TABLE outreach_drafts DROP COLUMN homou_approval_url;
      ALTER TABLE outreach_drafts DROP COLUMN recipient_handle;
      PRAGMA user_version = 0;
    `);
    before.close();
    expect(await atOnce(stops)).toEqual(["ok", "ok", "ok", "ok"]);
    const run = offline();
    for (const i of [1, 2, 3, 4]) {
      await expect(run("gtm_outreach", { op: "draft.stage", email: `kim${i}@acme.example`, body: "hello" })).rejects.toThrow("STOP");
    }
    await run("gtm_outreach", { op: "draft.stage", email: "ann@acme.example", body: "hello" });
  }, 60_000);

  it("lets four commands make a new database at the same moment", async () => {
    expect(await atOnce([1, 2, 3, 4].map((i) => ["setup", "init", "--name", `P${i}`]))).toEqual(["ok", "ok", "ok", "ok"]);
    expect((await offline()("gtm_setup", { op: "list" }))["workspaces"]).toHaveLength(4);
  }, 60_000);
});
