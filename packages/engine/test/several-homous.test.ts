// spec/engine/index.md, "Story: Enforce outreach safety"
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEngine, createInMemoryDatabase, runCli } from "../src/index.ts";
import type { AutoGtmEngine } from "../src/index.ts";
import { createFakeHomou } from "./fake-homou.ts";
import type { FakeHomou } from "./fake-homou.ts";

type Row = Record<string, unknown>;

const codeOf = (text: string) => createHash("sha256").update(text).digest("hex");

describe("Projects in several Homous", () => {
  let dir: string;
  let engine: AutoGtmEngine;
  let homous: Record<"team" | "products" | "private", FakeHomou>;
  const fetchImpl: typeof fetch = async (input, init) =>
    homous[new URL(input instanceof Request ? input.url : input).hostname.replace(".test", "") as keyof typeof homous].fetchImpl(input, init);

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "autogtm-several-homous-"));
    homous = { team: createFakeHomou(), products: createFakeHomou(), private: createFakeHomou() };
    engine = createEngine(createInMemoryDatabase(), { secretsPath: join(dir, "secrets.enc"), fetchImpl });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    engine.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const run = async (tool: Parameters<AutoGtmEngine["execute"]>[0], args: Row): Promise<Row> => {
    const res = await engine.execute(tool, args);
    if (!res.ok) throw new Error(res.error);
    return res.data ?? {};
  };
  const addProject = async (slug: string, homou?: string) => run("gtm_setup", { op: "init", name: slug, slug, ...(homou ? { homou_url: `http://${homou}.test` } : {}) });

  it("gives the address behind a STOP to the Homou of its own project, and only its code to every other one", async () => {
    for (const name of ["team", "products", "private"]) await addProject(name, name);
    homous.team.addContact({ id: "c-friend", email: "friend@person.example" });
    homous.team.addContact({ id: "c-ann", email: "ann@acme.example" });

    const stop = await run("gtm_inbox", { op: "stop.add", workspace_id: "private", target: "friend@person.example" });
    expect(stop).toMatchObject({ homouBlocklistMirrored: true });
    for (const name of ["team", "products"] as const) {
      expect(homous[name].neverEmail).toEqual([{ value: `sha256:${codeOf("friend@person.example")}`, digest: codeOf("friend@person.example") }]);
      expect(JSON.stringify(homous[name].calls)).not.toContain("friend@person.example");
    }
    expect(homous.private.neverEmail[0]).toMatchObject({ value: "friend@person.example" });
    expect(["c-friend", "c-ann"].map((id) => homous.team.contacts.get(id)?.["dnd"])).toEqual([{ all: true }, {}]);

    const draft = { op: "draft.stage", workspace_id: "team", body: "hello" };
    expect((await engine.execute("gtm_outreach", { ...draft, contact_id: "c-friend" })).error).toContain("STOP");
    expect((await engine.execute("gtm_outreach", { ...draft, contact_id: "c-ann" })).ok).toBe(true);
  });

  it("takes AUTOGTM_HOMOU_URL only as the address to connect to, and sends its key nowhere else", async () => {
    vi.stubEnv("AUTOGTM_HOMOU_URL", "http://team.test/");
    vi.stubEnv("AUTOGTM_HOMOU_TOKEN", "hm_live_team");
    for (const [slug, homou] of [["private"], ["shop", "products"], ["alpha"]] as const) await addProject(slug, homou);
    const saveKim = async (workspace_id: string) => run("gtm_crm", { op: "contact.upsert", workspace_id, name: "Kim Lee", email: "kim@acme.example" });

    expect(await saveKim("private")).toMatchObject({ homouDelegated: false });
    expect(await saveKim("shop")).toMatchObject({ homouDelegated: true });
    expect(homous.team.calls).toEqual([]);
    expect(homous.products.calls.some((call) => call.authorized)).toBe(false);

    expect(await run("gtm_setup", { op: "homou.connect", workspace_id: "alpha" })).toMatchObject({ homou_url: "http://team.test/", reachable: true });
    expect(await saveKim("alpha")).toMatchObject({ homouDelegated: true });
    expect(homous.team.contacts.size).toBe(1);
    expect(homous.team.calls.every((call) => call.authorized)).toBe(true);
  });

  it("never guesses the address of a project's Homou", async () => {
    await addProject("alpha");
    for (const args of [{ op: "homou.connect" }, { op: "homou.bootstrap" }, { op: "homou.bootstrap", slug: "brand-new" }]) {
      expect((await engine.execute("gtm_setup", args)).error).toContain("Say which Homou this project belongs to");
    }
    expect((await run("gtm_setup", { op: "list" }))["workspaces"]).toMatchObject([{ slug: "alpha", homou_url: null }]);

    await run("gtm_setup", { op: "homou.connect", homou_url: "http://team.test" });
    expect(await run("gtm_setup", { op: "homou.connect" })).toMatchObject({ homou_url: "http://team.test", reachable: true });
    expect(await run("gtm_setup", { op: "homou.bootstrap", slug: "brand-new", homou_url: "http://products.test" })).toMatchObject({ homouUrl: "http://products.test", projectCreated: true });
  });

  const shareOneHomou = async () => {
    homous.team.projects.push({ id: "h-alpha", slug: "alpha" }, { id: "h-beta", slug: "beta" });
    for (const slug of ["alpha", "beta"]) {
      await addProject(slug);
      const connected = await run("gtm_setup", { op: "homou.connect", workspace_id: slug, homou_url: "http://team.test" });
      expect(connected).toMatchObject({ homou_project_id: `h-${slug}`, covers: expect.stringContaining("Only what belongs to this project") as string });
    }
  };

  it("lists one project of a Homou with several, and says so when an answer covers all of them", async () => {
    await shareOneHomou();
    homous.team.addContact({ id: "c-ann", firstName: "Ann", projectId: "h-alpha" });
    homous.team.addContact({ id: "c-bea", firstName: "Bea", projectId: "h-beta" });
    const list = async (workspace_id: string) => run("gtm_crm", { op: "contact.list", workspace_id });
    expect(await list("alpha")).toMatchObject({ contacts: { rows: [{ id: "c-ann" }] }, covers: expect.stringContaining("Only what belongs") as string });
    expect(await run("gtm_crm", { op: "search", workspace_id: "alpha", query: "bea" })).toMatchObject({ homouHitsCover: expect.stringContaining("Everything in this Homou") as string });
    expect(await run("gtm_setup", { op: "today", workspace_id: "alpha" })).toMatchObject({ homou: { covers: expect.stringContaining("Everything in this Homou") as string } });

    await addProject("gamma");
    const gamma = await run("gtm_setup", { op: "homou.connect", workspace_id: "gamma", homou_url: "http://team.test" });
    expect(gamma).toMatchObject({ homou_project_id: null, covers: expect.stringContaining("Everything in this Homou") as string });
    expect(await list("gamma")).toMatchObject({ contacts: { total: 2 }, covers: expect.stringContaining("Everything in this Homou") as string });

    expect(await run("gtm_setup", { op: "homou.connect", workspace_id: "alpha", homou_url: "http://products.test" })).toMatchObject({ homou_project_id: null });
  });

  it("files a person who asked for no contact in Homou under their own project, and keeps no details of anybody else's", async () => {
    await shareOneHomou();
    await run("gtm_setup", { op: "modules.enable", workspace_id: "alpha", module: "sync" });
    await run("gtm_sync", { op: "share", workspace_id: "alpha" });
    homous.team.addContact({ id: "c-bea", firstName: "Bea", email: "bea@beta.example", projectId: "h-beta", dnd: { all: true } });
    homous.team.addContact({ id: "c-zoe", firstName: "Zoe", email: "zoe@other.example", projectId: "h-unknown", dnd: { email: true } });
    homous.team.addContact({ id: "c-kim", firstName: "Kim", email: "kim@other.example", phone: "+14155550122", projectId: "h-unknown" });
    homous.team.addContact({ id: "c-ann", firstName: "Ann", email: "ann@alpha.example", projectId: "h-alpha", dnd: { sms: true } });
    homous.team.addContact({ id: "c-bob", firstName: "Bob", email: "bob@alpha.example", projectId: "h-alpha" });
    await run("gtm_inbox", { op: "stop.add", workspace_id: "beta", target: "kim@other.example" });
    await run("gtm_setup", { op: "today", workspace_id: "alpha" });

    const fenced = async (workspace_id: string) => (await run("gtm_crm", { op: "contact.list", workspace_id, readiness: "fenced" }))["contacts"] as Row[];
    expect((await fenced("alpha")).flatMap((contact) => contact["email"] ?? [])).toEqual(["ann@alpha.example"]);
    expect((await fenced("beta")).flatMap((contact) => contact["email"] ?? [])).toEqual(["bea@beta.example"]);
    const uploads = JSON.stringify(engine.db.prepare("SELECT payload_json FROM _sync WHERE workspace_id = (SELECT id FROM workspaces WHERE slug = 'alpha')").all());
    expect(uploads).toContain("ann@alpha.example");
    for (const secret of ["bea@", "Bea", "zoe@", "Zoe", "kim@", "Kim", "14155550122"]) expect(uploads).not.toContain(secret);

    const draft = async (args: Row) => engine.execute("gtm_outreach", { op: "draft.stage", workspace_id: "alpha", body: "hello", ...args });
    for (const recipient of [{ email: "bea@beta.example" }, { contact_id: "c-zoe" }, { email: "zoe@other.example" }, { recipient_handle: "+1 415 555 0122", channel: "sms" }]) {
      expect((await draft(recipient)).error).toContain("STOP");
    }
    expect((await draft({ contact_id: "c-bob" })).ok).toBe(true);
  });

  it("wants the project named before it reads people or a Homou, and names it in the answer", async () => {
    await addProject("team", "team");
    expect((await engine.execute("gtm_crm", { op: "contact.list" })).project).toEqual({ slug: "team", homou_url: "http://team.test" });
    await addProject("private", "private");
    for (const workspace_id of ["team", "private"]) await run("gtm_setup", { op: "modules.enable", workspace_id, module: "signals" });
    homous.team.calls.length = 0;
    const reads = [
      ["gtm_outreach", { op: "draft.list" }],
      ["gtm_enrich", { op: "list" }],
      ["gtm_signals", { op: "list" }],
      ["homou_call", { method: "GET", path: "/contacts" }],
      ["gtm_crm", { op: "contact.list" }],
      ["gtm_crm", { op: "search", query: "kim" }],
      ["gtm_crm", { op: "workbook.query" }],
      ["gtm_crm", {}],
      ["gtm_inbox", { op: "list" }],
      ["gtm_setup", { op: "today" }],
      ["gtm_setup", { op: "homou.status" }],
    ] as const;
    for (const [tool, args] of reads) expect((await engine.execute(tool, args)).error).toContain("workspace_id is one of private, team");
    expect(homous.team.calls.length + homous.private.calls.length).toBe(0);

    for (const [tool, args] of reads) {
      expect(await engine.execute(tool, { ...args, workspace_id: "team" })).toMatchObject({ ok: true, project: { slug: "team", homou_url: "http://team.test" } });
    }
    expect(homous.team.calls.length).toBeGreaterThan(0);
    expect(homous.private.calls).toEqual([]);
    expect(await engine.execute("gtm_markets", { op: "segment.list" })).toMatchObject({ ok: true, project: { slug: expect.any(String) as string } });
    expect(await engine.execute("gtm_setup", { op: "homou.status", homou_url: "http://team.test" })).toMatchObject({ ok: true, data: { url: "http://team.test" } });
  });

  it("asks the project's own Homou for its status on the command line too", async () => {
    const gtm = async (...argv: string[]) => {
      const { output } = await runCli([...argv, "--db", join(dir, "gtm.sqlite")], { stdout: () => {}, stderr: () => {}, fetchImpl });
      return JSON.parse(output) as Row;
    };
    for (const name of ["team", "private"]) await gtm("setup", "init", "--name", name, "--homou-url", `http://${name}.test`);
    expect(await gtm("homou", "status", "--workspace-id", "private")).toMatchObject({ ok: true, data: { url: "http://private.test" }, project: { slug: "private" } });
    expect((await gtm("homou", "status"))["error"]).toContain("workspace_id is one of private, team");
    expect(await gtm("homou", "status", "--workspace-id", "typo")).toMatchObject({ ok: false, error: "Workspace not found" });
    expect(homous.team.calls).toEqual([]);
    expect(await gtm("homou", "status", "--homou-url", "http://team.test")).toMatchObject({ ok: true, data: { url: "http://team.test" } });
    homous.private.setOnline(false);
    expect(await gtm("homou", "status", "--workspace-id", "private")).toMatchObject({ ok: false, data: { running: false } });
  });

  it("prints no Homou for a project that has none, and does not look at one either", async () => {
    await addProject("team", "team");
    await addProject("alpha");
    const connect = async (args: Row) => run("gtm_setup", { op: "connect", client: "claude", workspace_id: "alpha", ...args });
    const printed = await connect({});
    expect(printed).toMatchObject({ homou_url: null, note: expect.stringContaining("homou.connect") as string });
    expect(Object.keys((printed["targets"] as { mcpServers: Row }[])[0]?.mcpServers ?? {})).toEqual(["autogtm", "treg"]);
    expect(JSON.stringify([printed, await connect({ client: "codex" }), await connect({ client: "chatgpt" })])).not.toContain("4747");
    expect((await engine.execute("gtm_setup", { op: "homou.status", workspace_id: "alpha" })).error).toContain("Say which Homou this project belongs to");

    const named = await connect({ homou_url: "http://products.test" });
    expect(named).toMatchObject({ targets: [{ mcpServers: { homou: { env: { CRM_URL: "http://products.test" } } } }] });
    expect(named).not.toHaveProperty("note");
    expect(await run("gtm_setup", { op: "homou.status", workspace_id: "alpha", homou_url: "http://products.test" })).toMatchObject({ url: "http://products.test", running: true });
  });

  it("prints the connection of each project under its own name, so a second one never replaces the first", async () => {
    await addProject("team", "team");
    await addProject("private", "private");
    expect((await engine.execute("gtm_setup", { op: "connect", client: "codex" })).error).toContain("workspace_id is one of private, team");
    const printed = await Promise.all(
      ["team", "private"].map(async (workspace_id) => ((await run("gtm_setup", { op: "connect", client: "codex", workspace_id }))["targets"] as Row[])[0]),
    );
    expect(printed).toMatchObject([
      { snippet: expect.stringContaining("[mcp_servers.homou-team]") as string, mcpServers: { "homou-team": { env: { CRM_URL: "http://team.test" } } } },
      { snippet: expect.stringContaining("[mcp_servers.homou-private]") as string, mcpServers: { "homou-private": { env: { CRM_URL: "http://private.test" } } } },
    ]);
  });
});
