// spec/engine/index.md, "Story: Configure composable project modules"
import type { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  createEngine,
  createHomouBridge,
  createInMemoryDatabase,
  detectHomouInstallation,
  deterministicUuidV5,
  formatCliHelp,
  formatNounHelp,
  getHomouStatus,
  handleMcpRequest,
  loadEncryptedSecret,
  migrateToHomou,
  openDatabase,
  runCli,
  SIDECAR_TABLES,
  startMcpServer,
  startHomouServer,
  TOOL_DEFINITIONS,
} from "../src/index.ts";

describe("Story: Configure composable project modules", () => {
  it("creates exact 16 focused GTM sidecar tables + _sync + fts_gtm and exposes 12 lean MCP tools + homou/autogtm/treg connect", async () => {
    const db = createInMemoryDatabase();
    const engine = createEngine(db);
    try {
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'fts_gtm_%'")
        .all() as Array<{ name: string }>;
      const names = tables.map((t) => t.name);
      expect(SIDECAR_TABLES).toHaveLength(17);
      for (const expected of SIDECAR_TABLES) {
        expect(names).toContain(expected);
      }
      expect(names).toContain("fts_gtm");
      expect(names).not.toContain("orgs");
      expect(names).not.toContain("contacts");
      expect(names).not.toContain("pipeline_entries");
      expect(names).not.toContain("messages");

      const initResp = await handleMcpRequest(engine, { id: 1, method: "initialize" });
      expect(initResp?.result?.["protocolVersion"]).toBe("2024-11-05");

      const listResp = await handleMcpRequest(engine, { id: 2, method: "tools/list" });
      const mcpTools = listResp?.result?.["tools"] as Array<{ name: string }>;
      expect(mcpTools).toHaveLength(TOOL_DEFINITIONS.length);
      expect(mcpTools).toHaveLength(12);
      expect(mcpTools.map((t) => t.name)).toContain("gtm_setup");
      expect(mcpTools.map((t) => t.name)).toContain("gtm_seo");
      expect(mcpTools.map((t) => t.name)).toContain("gtm_influencer");
      expect(mcpTools.map((t) => t.name)).toContain("homou_call");

      const connectRes = await engine.execute("gtm_setup", { op: "connect", client: "all" });
      expect(connectRes.ok).toBe(true);
      const targets = connectRes.data?.["targets"] as Array<{ client: string; mcpServers?: Record<string, unknown> }>;
      const claudeCfg = targets.find((t) => t.client === "claude");
      expect(claudeCfg?.mcpServers).toHaveProperty("homou");
      expect(claudeCfg?.mcpServers?.["treg"]).toEqual({ type: "http", url: "https://treg.to/mcp/" });
      expect(targets.find((t) => t.client === "codex")).toMatchObject({ snippet: expect.stringContaining('[mcp_servers.treg]\nurl = "https://treg.to/mcp/"') as string });
      expect(targets.find((t) => t.client === "chatgpt")).toMatchObject({ endpoints: { treg: "https://treg.to/mcp/" } });
      const autogtm = claudeCfg?.mcpServers?.["autogtm"] as { command: string; args: string[] };
      expect(autogtm.command).toBe(process.execPath);
      expect(existsSync(autogtm.args[0] ?? "")).toBe(true);
      expect(autogtm.args[1]).toBe("mcp");

      await engine.execute("gtm_setup", { op: "init", name: "Elsewhere", slug: "elsewhere", homou_url: "http://127.0.0.1:5795" });
      const readUrls = async (args: Record<string, unknown>) => {
        const configs = (await engine.execute("gtm_setup", { op: "connect", client: "claude", ...args })).data?.["targets"];
        const servers = (configs as Array<{ mcpServers: Record<string, { env?: Record<string, string> }> }>)[0]?.mcpServers ?? {};
        return Object.entries(servers).flatMap(([name, { env }]) => (name === "autogtm" || name === "treg" ? [] : [[name, env?.["CRM_URL"]]]));
      };
      expect(await readUrls({ workspace_id: "elsewhere" })).toEqual([["homou-elsewhere", "http://127.0.0.1:5795"]]);
      expect(await readUrls({ homou_url: "https://crm.example" })).toEqual([["homou", "https://crm.example"]]);
      expect((await engine.execute("gtm_setup", { op: "connect", workspace_id: "typo" })).error).toBe("Workspace not found");
      await engine.execute("gtm_setup", { op: "init", name: "No Homou", slug: "no-homou" });
      expect(await readUrls({ workspace_id: "no-homou" })).toEqual([]);

      const unknownResp = await handleMcpRequest(engine, {
        id: 4,
        method: "tools/call",
        params: { name: "gtm_unknown", arguments: {} },
      });
      expect(unknownResp?.error?.code).toBe(-32602);
    } finally {
      engine.close();
    }
  });

  it("answers every MCP request, stays silent on notifications, and survives a failing tool", async () => {
    const db = createInMemoryDatabase();
    const engine = createEngine(db);
    try {
      await engine.execute("gtm_setup", { op: "init", name: "Mcp", slug: "mcp" });
      db.exec("DROP TABLE claims");
      const call = (id: number, name: string, args: Record<string, unknown>) => ({ id, method: "tools/call", params: { name, arguments: args } });
      const requests = [
        { method: "notifications/cancelled" },
        { method: "tools/list_changed" },
        call(1, "gtm_markets", { op: "claim.list" }),
        call(2, "gtm_crm", { op: "search", query: "acme.example" }),
        { id: 3, method: "ping" },
      ];
      const lines: string[] = [];
      await startMcpServer(
        engine,
        Readable.from(requests.map((request) => `${JSON.stringify({ jsonrpc: "2.0", ...request })}\n`)),
        new Writable({
          write(chunk, _encoding, done) {
            lines.push(String(chunk));
            done();
          },
        }),
      );
      const answers = lines.map((line) => JSON.parse(line) as { id: number; result: { isError?: boolean; structuredContent?: { error?: string } } });
      expect(answers.map((answer) => [answer.id, answer.result.isError])).toEqual([[1, true], [2, false], [3, undefined]]);
      expect(answers[0]?.result.structuredContent?.error).toContain("no such table");
    } finally {
      engine.close();
    }
  });

  it("lists every input a tool reads and refuses the ones it does not know", async () => {
    const engine = createEngine(createInMemoryDatabase());
    const toolsDir = join(import.meta.dirname, "../src/tools");
    try {
      for (const { name, inputSchema } of TOOL_DEFINITIONS) {
        const source = readFileSync(join(toolsDir, `${name.replace(/^gtm_|_call$/g, "")}.ts`), "utf8");
        const read = [...source.matchAll(/\bargs(?:, |\[)"([a-z_0-9]+)"/g)].map((match) => match[1] ?? "");
        expect(read.length).toBeGreaterThan(3);
        expect(read.filter((input) => !Object.hasOwn(inputSchema.properties, input))).toEqual([]);
        expect(inputSchema.additionalProperties).toBe(false);
        const refused = await engine.execute(name, { op: "list", workspce_id: "x" });
        expect(refused.error).toMatch(new RegExp(`${name} does not know .*"workspce_id".*It takes: .*workspace_id`));
      }
    } finally {
      engine.close();
    }
  });

  it("knows every command that the README and the skills show", () => {
    const root = join(import.meta.dirname, "../../..");
    const skills = join(root, ".agents/skills");
    const guides = [join(root, "README.md"), ...readdirSync(skills).filter((name) => /^\d\d-/.test(name)).map((name) => join(skills, name, "SKILL.md"))];
    const shown = guides.flatMap((guide) =>
      [...readFileSync(guide, "utf8").replaceAll("\\\n", " ").matchAll(/^(?:pnpm )?gtm (.+)$/gm)].map((match) => (match[1] ?? "").replaceAll(/'[^']*'|"[^"]*"/g, "x")),
    );
    const wrong = shown.flatMap((command) => {
      const [noun = "", op = ""] = command.split(" ");
      const tool = TOOL_DEFINITIONS.find((def) => def.noun === (op === "bootstrap" ? "setup" : noun));
      if (!tool || (noun === "homou" && op !== "bootstrap")) return ["homou start", "homou status", "postiz start", "postiz status --workspace-id", "postiz connect --workspace-id", "migrate-homou --source", "deploy ", "repo connect", "repo status", "repo disconnect"].some((known) => command.startsWith(known)) ? [] : [command];
      const { op: ops, ...inputs } = tool.inputSchema.properties as Record<string, { enum?: string[] }>;
      const flags = [...command.matchAll(/ --([a-z0-9-]+)/g)].map((match) => (match[1] ?? "").replaceAll("-", "_"));
      const isKnown = op === "bootstrap" || ops?.enum?.includes(op);
      return isKnown && flags.every((flag) => Object.hasOwn(inputs, flag)) ? [] : [command];
    });
    const skillTexts = guides.slice(1).map((guide) => readFileSync(guide, "utf8"));
    expect(skillTexts.filter((text) => /^pnpm gtm /m.test(text) || !text.includes("Write `pnpm gtm` there instead of `gtm`"))).toEqual([]);
    expect(shown.length).toBeGreaterThan(50);
    expect(wrong).toEqual([]);
  });

  it("wants the project named for a change once there are two, and never guesses", async () => {
    const engine = createEngine(createInMemoryDatabase());
    const claim = { op: "claim.upsert", code: "S1", text: "Provisioned in 48 hours" };
    try {
      await engine.execute("gtm_setup", { op: "init", name: "One", slug: "one" });
      expect((await engine.execute("gtm_markets", claim)).ok).toBe(true);
      await engine.execute("gtm_setup", { op: "init", name: "Two", slug: "two" });
      for (const [tool, args] of [
        ["gtm_markets", claim],
        ["gtm_inbox", { op: "stop.add", target: "kim@acme.example" }],
        ["gtm_setup", { op: "modules.enable", module: "claims" }],
        ["gtm_setup", { op: "homou.bootstrap" }],
        ["homou_call", { method: "POST", path: "/tasks", body: { title: "x" } }],
      ] as const) {
        expect((await engine.execute(tool, args)).error).toContain("workspace_id is one of one, two");
      }
      expect((await engine.execute("gtm_markets", { op: "claim.list" })).ok).toBe(true);
      expect((await engine.execute("gtm_markets", { ...claim, workspace_id: "two" })).ok).toBe(true);
    } finally {
      engine.close();
    }
  });

  it("says when Homou is too old instead of failing halfway", async () => {
    const engine = createEngine(createInMemoryDatabase(), {
      fetchImpl: (input) => {
        const isHealth = String(input instanceof Request ? input.url : input).endsWith("/api/health");
        return Promise.resolve(Response.json(isHealth ? { ok: true } : { error: "Not found" }, { status: isHealth ? 200 : 404 }));
      },
    });
    try {
      const refused = await engine.execute("gtm_setup", { op: "homou.bootstrap", slug: "new-project", homou_url: "http://127.0.0.1:4747" });
      expect(refused.error).toContain("too old");
      const status = await engine.execute("gtm_setup", { op: "homou.status" });
      expect(status.data?.["warnings"]).toEqual([expect.stringContaining("too old"), expect.stringContaining("could not check whether this Homou uploads")]);
    } finally {
      engine.close();
    }
  });

  it.each([
    ["is off", { "/supabase/status": { project: null }, "/host": { phase: "here", online: false } }, []],
    ["is off, and the Homou is a hosted one", { "/host": { phase: "away", online: true } }, []],
    ["goes to Supabase", { "/supabase/status": { project: { name: "crm-copy" } }, "/host": { phase: "here" } }, ['every project, to the Supabase project "crm-copy"']],
    ["went online", { "/supabase/status": { project: null }, "/host": { phase: "away", online: false, address: "https://crm.example" } }, ["every project: https://crm.example"]],
    ["goes to Cloudflare", { "/sync/cloudflare/status": { configured: true, url: "https://sync.example" } }, ["every project, to https://sync.example"]],
    ["cannot be read", {}, ["could not check whether this Homou uploads"]],
    ["is known only in part", { "/sync/cloudflare/status": { configured: false }, "/supabase/status": 403, "/host": 500 }, ["No answer about Supabase, a copy online."]],
    ["goes to Cloudflare, and the rest is unknown", { "/sync/cloudflare/status": { configured: true, url: "https://sync.example" }, "/host": 403 }, ["No answer about a copy online.", "every project, to https://sync.example"]],
  ])("says so when the data of a Homou %s", async (_name, pages, expected) => {
    const engine = createEngine(createInMemoryDatabase(), {
      fetchImpl: (input) => {
        const path = new URL(input instanceof Request ? input.url : input).pathname.replace("/api", "");
        const known: Record<string, unknown> = { "/health": { ok: true }, "/projects": [], "/segments": [], "/reports/today": {}, "/contacts/query": { rows: [] }, ...pages };
        const page = known[path];
        const status = typeof page === "number" ? page : page ? 200 : 404;
        return Promise.resolve(Response.json(status === 200 ? page : { error: "No" }, { status }));
      },
    });
    try {
      await engine.execute("gtm_setup", { op: "init", name: "One", slug: "one", homou_url: "http://127.0.0.1:4747" });
      for (const op of ["today", "homou.status"]) {
        expect((await engine.execute("gtm_setup", { op })).data?.["warnings"]).toEqual(expected.map((text) => expect.stringContaining(text) as string));
      }
    } finally {
      engine.close();
    }
  });

  it("reads digits, booleans and JSON from the command line the way each input needs them", async () => {
    const dir = mkdtempSync(join(tmpdir(), "autogtm-cli-values-"));
    const run = async (...argv: string[]) => {
      const io = { stdout: () => {}, stderr: () => {}, secretsPath: join(dir, "secrets.enc") };
      return JSON.parse((await runCli([...argv, "--db", join(dir, "gtm.sqlite")], io)).output) as { ok: boolean; data: Record<string, unknown> };
    };
    try {
      await run("setup", "init", "--name", "2027", "--preset", "product");
      const phone = await run("inbox", "stop.add", "--target", "15550102222", "--kind", "phone");
      expect(phone.data["suppression"]).toMatchObject({ kind: "phone" });
      const signal = ["signals", "record", "--summary", "s", "--external-id", "9901", "--score", "88", "--evidence", '{"a":1}'];
      expect((await run(...signal)).data).toMatchObject({ duplicate: false, signal: { external_id: "9901", score: 88, evidence_json: '{"a":1}' } });
      expect((await run(...signal)).data["duplicate"]).toBe(true);

      const draft = (await run("outreach", "draft.stage", "--email", "a@b.example", "--body", "hi")).data["draft"] as { id: string };
      expect((await run("outreach", "dispatch.check", `--id=${draft.id}`)).data).toMatchObject({ draft_id: draft.id });
      const preview = ["enrich", "preview", "--tier", "ByokApi", "--provider", "hunter", "--free-exhausted", "true"];
      expect((await run(...preview)).data).toMatchObject({ permitted: true, estimatedCents: 12 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("supports HomouBridge local (X-CRM: 1) and remote Bearer auth plus live CRM/signals/content/CLI flows", async () => {
    const seenHeaders: Array<{ url: string; xCrm: string | null; auth: string | null }> = [];
    const fakeFetch: typeof fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      seenHeaders.push({ url, xCrm: headers.get("x-crm"), auth: headers.get("authorization") });
      return Promise.resolve(
        new Response(JSON.stringify({ id: "homou_rec_1", ok: true, items: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    };

    const localBridge = createHomouBridge({ baseUrl: "http://127.0.0.1:4747", fetchImpl: fakeFetch });
    const localPing = await localBridge.ping();
    expect(localPing.ok).toBe(true);
    expect(seenHeaders[0]?.xCrm).toBe("1");
    expect(seenHeaders[0]?.auth).toBeNull();

    const remoteBridge = createHomouBridge({
      baseUrl: "https://crm.team.example",
      token: "hm_live_testtoken",
      fetchImpl: fakeFetch,
    });
    const remoteCompanies = await remoteBridge.listCompanies({ limit: 10 });
    expect(remoteCompanies.ok).toBe(true);
    expect(seenHeaders[1]?.auth).toBe("Bearer hm_live_testtoken");
    expect(seenHeaders[1]?.xCrm).toBeNull();

    await localBridge.request({ method: "GET", path: "/locks", query: { targetKey: "contact:c_99" } });
    expect(seenHeaders.some((h) => h.url.endsWith("/api/locks?targetKey=contact%3Ac_99"))).toBe(true);

    const db = createInMemoryDatabase();
    const engine = createEngine(db, { fetchImpl: fakeFetch });
    try {
      await engine.execute("gtm_setup", {
        op: "init",
        name: "Alpha Compute",
        slug: "alpha-compute",
        preset: "product",
        homou_url: "http://127.0.0.1:4747",
      });

      const todayRes = await engine.execute("gtm_setup", { op: "today", workspace_id: "alpha-compute" });
      expect(todayRes.ok).toBe(true);
      expect((todayRes.data?.["homou"] as { connected: boolean }).connected).toBe(true);

      const importRes = await engine.execute("gtm_crm", {
        op: "import.json",
        workspace_id: "alpha-compute",
        items: [
          {
            org_name: "Kestrel Compute",
            domain: "kestrel.compute",
            contact_name: "Nora Lin",
            email: "nora@kestrel.compute",
            pipeline_slug: "sales",
            stage: "qualified",
          },
        ],
      });
      expect(importRes.ok).toBe(true);
      expect(importRes.data?.["orgsCreated"]).toBe(1);

      const searchRes = await engine.execute("gtm_crm", { op: "search", workspace_id: "alpha-compute", query: "Kestrel" });
      expect(searchRes.ok).toBe(true);
      expect((searchRes.data?.["hits"] as unknown[]).length).toBeGreaterThanOrEqual(1);

      const sigRes = await engine.execute("gtm_signals", {
        op: "record",
        workspace_id: "alpha-compute",
        summary: "Kestrel announced 256-GPU training cluster expansion",
        source_adapter: "hn_watch",
        external_id: "hn-9901",
      });
      expect(sigRes.ok).toBe(true);
      const signalId = (sigRes.data?.["signal"] as { id: string }).id;
      const stageArgs = { op: "stage_draft", workspace_id: "alpha-compute", signal_id: signalId };
      expect((await engine.execute("gtm_signals", stageArgs)).ok).toBe(false);
      const stageFromSig = await engine.execute("gtm_signals", {
        ...stageArgs,
        email: "nora@kestrel.compute",
        subject: "256-gpu expansion",
        body: "Saw the 256-GPU expansion. Worth a 2-minute capacity sheet?",
      });
      expect(stageFromSig.data?.["draft"]).toMatchObject({ signal_id: signalId, subject: "256-gpu expansion", status: "pending_approval" });

      const post = {
        op: "upsert",
        workspace_id: "alpha-compute",
        platform: "x",
        body_md: "Short launch note",
        first_reply_md: "Link + proof in first reply",
      };
      const contentOff = await engine.execute("gtm_content", post);
      expect(contentOff.ok).toBe(false);
      expect(contentOff.error).toContain("modules.enable");
      await engine.execute("gtm_setup", { op: "modules.enable", workspace_id: "alpha-compute", module: "content" });
      expect((await engine.execute("gtm_content", post)).ok).toBe(true);

      const homouLockRes = await engine.execute("homou_call", {
        method: "POST",
        path: "/api/locks/acquire",
        workspace_id: "alpha-compute",
        body: { contactId: "hc_1", ownerId: "operator" },
      });
      expect(homouLockRes.ok).toBe(true);
    } finally {
      engine.close();
    }
  });

  it("migrates v2.sqlite read-only to gtm.sqlite + Homou with zero data loss and inferred_only email safety", async () => {
    const dir = mkdtempSync(join(tmpdir(), "autogtm-migrate-homou-"));
    const srcPath = join(dir, "v2.sqlite");
    const dstPath = join(dir, "gtm.sqlite");
    const pushedCompanies: Record<string, unknown>[] = [];
    const pushedContacts: Record<string, unknown>[] = [];
    const pushedOpps: Record<string, unknown>[] = [];
    const pushedBlocklist: unknown[] = [];
    const pushedNotes: unknown[] = [];
    const pushedTasks: unknown[] = [];
    let records = 0;
    let areProjectsKnown = true;

    const fakeFetch: typeof fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      if (url.endsWith("/api/companies") && init?.method === "POST") {
        const made = { ...body, id: `homou-company-${(records += 1)}` };
        pushedCompanies.push(made);
        return Promise.resolve(new Response(JSON.stringify(made), { status: 200, headers: { "content-type": "application/json" } }));
      }
      if (url.endsWith("/api/contacts") && init?.method === "POST") {
        const made = { ...body, id: `homou-contact-${(records += 1)}` };
        pushedContacts.push(made);
        return Promise.resolve(new Response(JSON.stringify(made), { status: 200, headers: { "content-type": "application/json" } }));
      }
      if (url.endsWith("/api/opportunities") && init?.method === "POST") {
        const made = { ...body, id: `homou-deal-${(records += 1)}` };
        pushedOpps.push(made);
        return Promise.resolve(new Response(JSON.stringify(made), { status: 200, headers: { "content-type": "application/json" } }));
      }
      if (url.endsWith("/api/blocklist") && init?.method === "POST") {
        pushedBlocklist.push(body);
        return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } }));
      }
      if (!areProjectsKnown && url.includes("/api/projects")) return Promise.resolve(new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers: { "content-type": "application/json" } }));
      const [, asked] = /\/api\/(?:companies|contacts|opportunities)\/([^/?]+)$/.exec(url) ?? [];
      if (asked && (init?.method ?? "GET") === "GET" && ![...pushedCompanies, ...pushedContacts, ...pushedOpps].some((record) => record["id"] === asked)) {
        return Promise.resolve(new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers: { "content-type": "application/json" } }));
      }
      if (init?.method === "POST" && url.endsWith("/api/notes")) pushedNotes.push(body);
      if (init?.method === "POST" && url.endsWith("/api/tasks")) pushedTasks.push(body);
      return Promise.resolve(new Response(JSON.stringify({ ok: true, id: "ok_1" }), { status: 200, headers: { "content-type": "application/json" } }));
    };

    try {
      const src = new DatabaseSync(srcPath);
      src.exec(`
        CREATE TABLE workspaces (id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, domain TEXT, brief_json TEXT NOT NULL DEFAULT '{}', modules_json TEXT NOT NULL DEFAULT '{}', safety_json TEXT NOT NULL DEFAULT '{}', sync_mode TEXT NOT NULL DEFAULT 'local', sync_url TEXT NOT NULL DEFAULT 'https://autogtm.xyz', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE segments (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, pipeline_slug TEXT NOT NULL DEFAULT 'default', slug TEXT NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', ignored_reason TEXT, verdict TEXT NOT NULL DEFAULT 'test_first', icp_json TEXT NOT NULL DEFAULT '{}', experiment_json TEXT NOT NULL DEFAULT '{}', repeat_queries_json TEXT NOT NULL DEFAULT '[]', demand_score INTEGER, aeo_score INTEGER, owner_id TEXT, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE claims (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, code TEXT NOT NULL, polarity TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'product', status TEXT NOT NULL DEFAULT 'verified', text TEXT NOT NULL, pattern_regex TEXT, source_url TEXT, evidence_grade TEXT, requires_review TEXT NOT NULL DEFAULT 'none', expires_at INTEGER, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE orgs (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, canonical_domain TEXT, name TEXT NOT NULL, aliases_json TEXT NOT NULL DEFAULT '[]', kind TEXT NOT NULL DEFAULT 'company', website TEXT, location TEXT, size_band TEXT, external_ids_json TEXT NOT NULL DEFAULT '{}', sources_json TEXT NOT NULL DEFAULT '[]', dossier_md TEXT, custom_json TEXT NOT NULL DEFAULT '{}', updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE contacts (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, org_id TEXT, name TEXT NOT NULL, title TEXT, role TEXT NOT NULL DEFAULT 'buyer', line_level TEXT, email TEXT, email_status TEXT NOT NULL DEFAULT 'unknown', inferred_email TEXT, catch_all INTEGER NOT NULL DEFAULT 0, phones_json TEXT NOT NULL DEFAULT '[]', linkedin_url TEXT, x_handle TEXT, profiles_json TEXT NOT NULL DEFAULT '{}', timezone TEXT, readiness TEXT NOT NULL DEFAULT 'unverified', holds_json TEXT NOT NULL DEFAULT '[]', restriction TEXT NOT NULL DEFAULT 'none', custom_json TEXT NOT NULL DEFAULT '{}', updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE pipeline_entries (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, pipeline_slug TEXT NOT NULL DEFAULT 'default', segment_id TEXT, org_id TEXT, contact_id TEXT, title TEXT NOT NULL, stage TEXT NOT NULL, stage_type TEXT NOT NULL DEFAULT 'open', priority TEXT NOT NULL DEFAULT 'P2', score INTEGER DEFAULT 0, value_cents INTEGER NOT NULL DEFAULT 0, currency TEXT NOT NULL DEFAULT 'USD', owner_id TEXT, eligibility_verdict TEXT, deadline_at INTEGER, next_step TEXT, next_action_on TEXT, qualification_json TEXT NOT NULL DEFAULT '{}', notes_md TEXT, custom_json TEXT NOT NULL DEFAULT '{}', updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE signals (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, pipeline_slug TEXT NOT NULL DEFAULT 'default', org_id TEXT, contact_id TEXT, segment_id TEXT, kind TEXT NOT NULL, lane TEXT NOT NULL DEFAULT 'trigger', tier TEXT NOT NULL DEFAULT 'warm', score INTEGER NOT NULL DEFAULT 50, source_adapter TEXT NOT NULL, external_id TEXT, source_url TEXT, repeat_query TEXT, summary TEXT NOT NULL, evidence_json TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'new', observed_at INTEGER NOT NULL, expires_at INTEGER, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE outreach_drafts (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, pipeline_slug TEXT NOT NULL DEFAULT 'default', segment_id TEXT, org_id TEXT, contact_id TEXT, signal_id TEXT, sequence_key TEXT, touch_number INTEGER NOT NULL DEFAULT 1, cadence_mode TEXT NOT NULL DEFAULT 'single_touch', channel TEXT NOT NULL, copy_variant TEXT, subject TEXT, body TEXT NOT NULL, claim_citations_json TEXT NOT NULL DEFAULT '[]', lint_status TEXT NOT NULL DEFAULT 'pending', lint_findings_json TEXT NOT NULL DEFAULT '[]', copy_sha256 TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending_approval', approval_token_sig TEXT, approved_by TEXT, approved_at INTEGER, scheduled_for INTEGER, expires_at INTEGER, lease_fencing_token INTEGER, created_by TEXT NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE content_items (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, pipeline_slug TEXT NOT NULL DEFAULT 'default', segment_id TEXT, account_handle TEXT NOT NULL, platform TEXT NOT NULL, format TEXT NOT NULL, topic_pillar TEXT, title TEXT, body_md TEXT NOT NULL, first_reply_md TEXT, media_artifact_sha256 TEXT, claim_citations_json TEXT NOT NULL DEFAULT '[]', lint_status TEXT NOT NULL DEFAULT 'pending', lint_findings_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'draft', approval_token_sig TEXT, approved_by TEXT, approved_at INTEGER, scheduled_for INTEGER, published_at INTEGER, external_post_url TEXT, metrics_json TEXT NOT NULL DEFAULT '{}', created_by TEXT NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE suppressions (digest TEXT PRIMARY KEY, scope TEXT NOT NULL DEFAULT 'global', kind TEXT NOT NULL, reason TEXT NOT NULL, value_hint TEXT, source_workspace_id TEXT, created_by TEXT NOT NULL, created_at INTEGER NOT NULL) STRICT;

        INSERT INTO workspaces VALUES ('ws_1', 'alpha-compute', 'Alpha Compute', 'alphacompute.io', '{}', '{}', '{}', 'local', 'https://autogtm.xyz', 1, 1, NULL);
        INSERT INTO segments VALUES ('seg_1', 'ws_1', 'gpu-sales', 'ai-infra', 'AI Infra', 'active', NULL, 'validated', '{}', '{}', '[]', 90, 80, NULL, 1, NULL);
        INSERT INTO claims VALUES ('clm_1', 'ws_1', 'D1', 'dont_say', 'product', 'verified', 'guaranteed 10x', NULL, NULL, 'A', 'none', NULL, 1, NULL);
        INSERT INTO orgs VALUES ('org_1', 'ws_1', 'helix.ai', 'Helix AI', '[]', 'company', 'https://helix.ai', 'SF', '50-200', '{}', '[]', '# Helix Dossier', '{}', 1, NULL);
        INSERT INTO contacts VALUES ('cnt_1', 'ws_1', 'org_1', 'Maya Verified', 'CTO', 'buyer', 'atl', 'maya@helix.ai', 'vendor_verified', NULL, 0, '["+1 555 010 2222"]', NULL, '@mayav', '{}', NULL, 'ready', '[]', 'none', '{}', 1, NULL);
        INSERT INTO contacts VALUES ('cnt_2', 'ws_1', 'org_1', 'Inferred Person', 'VP', 'buyer', 'atl', 'guess@helix.ai', 'inferred_only', 'guess@helix.ai', 0, '[]', NULL, NULL, '{}', NULL, 'needs_email', '[]', 'none', '{}', 1, NULL);
        INSERT INTO pipeline_entries VALUES ('ent_1', 'ws_1', 'gpu-sales', 'seg_1', 'org_1', NULL, 'Helix Research', 'researching', 'open', 'P2', 50, 0, 'USD', NULL, NULL, NULL, NULL, NULL, '{}', NULL, '{}', 1, NULL);
        INSERT INTO pipeline_entries VALUES ('ent_2', 'ws_1', 'gpu-sales', 'seg_1', 'org_1', NULL, 'Helix Active Deal', 'dataroom_dd', 'open', 'P0', 95, 5000000, 'USD', NULL, NULL, NULL, NULL, NULL, '{}', NULL, '{}', 1, NULL);
        INSERT INTO pipeline_entries VALUES ('ent_3', 'ws_1', 'events', 'seg_1', 'org_1', NULL, 'GTC CfP', 'research', 'open', 'P1', 80, 0, 'USD', NULL, 'go', 1900000000000, NULL, NULL, '{}', NULL, '{}', 1, NULL);
        INSERT INTO signals VALUES ('sig_1', 'ws_1', 'gpu-sales', 'org_1', 'cnt_1', 'seg_1', 'event_deadline', 'opening', 'hot', 90, 'events', 'ev1', NULL, NULL, 'GTC deadline', '{}', 'new', 1, 1900000000000, 1, NULL);
        INSERT INTO outreach_drafts VALUES ('drf_1', 'ws_1', 'gpu-sales', 'seg_1', 'org_1', 'cnt_1', NULL, NULL, 1, 'single_touch', 'email', 'A', 'Blocked', 'guaranteed 10x', '[]', 'blocked', '[]', 'abc', 'paused_gate', NULL, NULL, NULL, NULL, NULL, NULL, 'op', 1, NULL);
        INSERT INTO content_items VALUES ('cnti_1', 'ws_1', 'gpu-sales', 'seg_1', '@alpha', 'x', 'post', NULL, NULL, 'Post', NULL, NULL, '[]', 'pass', '[]', 'draft', NULL, NULL, NULL, NULL, NULL, NULL, '{}', 'op', 1, NULL);
        INSERT INTO suppressions VALUES ('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'global', 'domain', 'competitor_conflict', 'riv***', 'ws_1', 'op', 1);
      `);
      src.close();

      expect(deterministicUuidV5("company:ws_1:org_1")).toBe(deterministicUuidV5("company:ws_1:org_1"));

      areProjectsKnown = false;
      const refused = await migrateToHomou({ sourceDbPath: srcPath, targetDbPath: dstPath, homouUrl: "http://127.0.0.1:4747", fetchImpl: fakeFetch });
      expect(refused.workspaces).toMatchObject([{ pushedToHomou: false, homouError: expect.any(String) as string }]);
      expect([pushedCompanies, pushedContacts, pushedOpps]).toEqual([[], [], []]);
      areProjectsKnown = true;

      const report = await migrateToHomou({
        sourceDbPath: srcPath,
        targetDbPath: dstPath,
        homouUrl: "http://127.0.0.1:4747",
        fetchImpl: fakeFetch,
      });

      expect(report.totals.workspaces).toBe(1);
      expect(report.totals.orgs).toBe(1);
      expect(report.totals.contacts).toBe(2);
      expect(report.totals.inferredEmailsKeptCustomOnly).toBe(1);
      expect(report.totals.promotedDealsDeduplicated).toBe(2);
      expect(report.totals.draftsBlockedKeptInSidecar).toBe(1);
      expect(report.totals.suppressions).toBe(1);
      expect(pushedCompanies).toHaveLength(1);
      expect(pushedContacts).toHaveLength(2);
      expect(pushedContacts.find((c) => c["firstName"] === "Maya")?.["email"]).toBe("maya@helix.ai");
      expect(pushedContacts.find((c) => c["firstName"] === "Inferred")?.["email"]).toBeUndefined();
      expect(pushedOpps).toHaveLength(2);
      expect(pushedOpps.some((o) => o["valueCents"] === 5000000)).toBe(true);
      expect(pushedBlocklist).toHaveLength(1);
      expect(pushedBlocklist[0]).toMatchObject({
        digests: ["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"],
        reason: "competitor_conflict",
        sticky: true,
      });

      const moved = createEngine(openDatabase(dstPath), { fetchImpl: fakeFetch });
      const [helix, maya] = [pushedCompanies[0]?.["id"], pushedContacts.find((c) => c["firstName"] === "Maya")?.["id"]];
      const readIds = () =>
        moved.db
          .prepare("SELECT local_key, homou_id, json_extract(metadata_json, '$.org_id') AS org_id, json_extract(metadata_json, '$.name') AS name FROM entity_links WHERE local_kind IN ('org', 'contact', 'entry') ORDER BY local_key")
          .all();
      expect(readIds()).toEqual([
        { local_key: "cnt_1", homou_id: maya, org_id: helix, name: "Maya Verified" },
        { local_key: "cnt_2", homou_id: pushedContacts.find((c) => c["firstName"] === "Inferred")?.["id"], org_id: helix, name: "Inferred Person" },
        { local_key: "ent_2", homou_id: pushedOpps.find((o) => o["name"] === "Helix Active Deal")?.["id"], org_id: helix, name: null },
        { local_key: "ent_3", homou_id: pushedOpps.find((o) => o["name"] === "GTC CfP")?.["id"], org_id: helix, name: null },
        { local_key: "org_1", homou_id: helix, org_id: null, name: "Helix AI" },
      ]);
      expect(pushedOpps).toMatchObject([{ companyId: helix }, { companyId: helix }]);
      for (const table of ["signals", "outreach_drafts"]) {
        expect(moved.db.prepare(`SELECT homou_company_id, homou_contact_id FROM ${table} WHERE id IN ('sig_1', 'drf_1')`).all()).toEqual([{ homou_company_id: helix, homou_contact_id: maya }]);
      }
      const draft = { op: "draft.stage", contact_id: pushedContacts.find((c) => c["firstName"] === "Maya")?.["id"], body: "hello" };
      expect((await moved.execute("gtm_outreach", draft)).ok).toBe(true);
      moved.db
        .prepare("INSERT INTO suppressions (digest, scope, kind, reason, created_by, created_at) VALUES (?, 'global', 'handle', 'stop', 'older version', 1)")
        .run(createHash("sha256").update("handle:@mayav").digest("hex"));
      expect((await moved.execute("gtm_outreach", draft)).error).toContain("STOP");
      moved.close();

      const later = new DatabaseSync(srcPath);
      later.exec(`
        INSERT INTO workspaces VALUES ('ws_2', 'two', 'Two', NULL, '{}', '{}', '{}', 'local', 'https://autogtm.xyz', 1, 1, NULL);
        INSERT INTO contacts VALUES ('cnt_3', 'ws_1', NULL, 'Kim Lee', NULL, 'buyer', NULL, 'kim@acme.example', 'published', NULL, 0, '[]', NULL, NULL, '{}', NULL, 'ready', '[]', 'none', '{}', 1, NULL);
        INSERT INTO contacts VALUES ('cnt_4', 'ws_1', NULL, 'Rival One', NULL, 'buyer', NULL, 'rival@corp.example', 'published', NULL, 0, '[]', NULL, NULL, '{}', NULL, 'ready', '[]', 'do_not_contact', '{}', 1, NULL);
        INSERT INTO contacts VALUES ('cnt_5', 'ws_2', NULL, 'Rival One', NULL, 'buyer', NULL, 'rival@corp.example', 'published', NULL, 0, '[]', NULL, NULL, '{}', NULL, 'ready', '[]', 'none', '{}', 1, NULL);
        INSERT INTO contacts VALUES ('cnt_6', 'ws_1', NULL, 'Una Ray', NULL, 'buyer', NULL, 'una@acme.example', 'unknown', NULL, 0, '[]', NULL, NULL, '{}', NULL, 'ready', '[]', 'none', '{}', 1, NULL);
        INSERT INTO contacts VALUES ('cnt_7', 'ws_1', NULL, 'Hal Fox', NULL, 'buyer', NULL, NULL, 'unknown', NULL, 0, '[]', NULL, NULL, '{}', NULL, 'needs_email', '["needs_ir_review"]', 'none', '{}', 1, NULL);
        INSERT INTO outreach_drafts VALUES ('drf_2', 'ws_1', 'gpu-sales', NULL, NULL, 'cnt_3', NULL, NULL, 1, 'single_touch', 'linkedin', 'A', NULL, 'to kim', '[]', 'pass', '[]', 'abc', 'pending_approval', NULL, NULL, NULL, NULL, NULL, NULL, 'op', 1, NULL);
      `);
      later.close();
      const moveAgain = async () => {
        await migrateToHomou({ sourceDbPath: srcPath, targetDbPath: dstPath, homouUrl: "http://127.0.0.1:4747", fetchImpl: fakeFetch });
        return createEngine(openDatabase(dstPath), { fetchImpl: fakeFetch, secretsPath: join(dir, "secrets.enc") });
      };
      const readContactId = (engine: ReturnType<typeof createEngine>, key: string) =>
        String(engine.db.prepare("SELECT homou_id FROM entity_links WHERE local_kind = 'contact' AND local_key = ?").get(key)?.["homou_id"]);
      const readKim = (engine: ReturnType<typeof createEngine>) =>
        engine.db
          .prepare("SELECT status, json_extract(metadata_json, '$.restriction') AS restriction FROM outreach_drafts, entity_links WHERE outreach_drafts.id = 'drf_2' AND homou_id = ?")
          .get(readContactId(engine, "cnt_3"));
      const countPushed = () => [pushedCompanies, pushedContacts, pushedOpps, pushedNotes, pushedTasks].map((list) => list.length);
      expect(countPushed()).toEqual([1, 2, 2, 1, 1]);
      const second = await moveAgain();
      expect(countPushed()).toEqual([1, 7, 2, 1, 1]);
      const kimId = readContactId(second, "cnt_3");
      expect(kimId).toBe(pushedContacts.find((c) => c["firstName"] === "Kim")?.["id"]);
      expect(readKim(second)).toEqual({ status: "pending_approval", restriction: "none" });
      expect(pushedContacts.find((c) => c["firstName"] === "Kim")).toMatchObject({ email: "kim@acme.example", custom: { gtm_readiness: "ready" } });
      const una = pushedContacts.find((c) => c["firstName"] === "Una");
      expect(una).toMatchObject({ custom: { gtm_inferred_email: "una@acme.example", gtm_readiness: "needs_email" } });
      expect(una).not.toHaveProperty("email");
      expect(second.db.prepare("SELECT metadata_json FROM entity_links WHERE homou_id = ?").get(String(una?.["id"]))?.["metadata_json"]).toContain('"email":null,"inferred_email":"una@acme.example"');
      const hal = pushedContacts.find((c) => c["firstName"] === "Hal");
      expect(hal).toMatchObject({ custom: { gtm_holds: ["needs_ir_review"] } });
      expect(hal?.["custom"]).not.toHaveProperty("gtm_email_status");
      expect((await second.execute("gtm_crm", { op: "contact.list", workspace_id: "alpha-compute", readiness: "needs_email" })).data?.["contacts"]).toEqual(
        expect.arrayContaining([expect.objectContaining({ name: "Hal Fox", email_status: null, holds: ["needs_ir_review"] })]),
      );
      const toRival = { op: "draft.stage", workspace_id: "two", contact_id: readContactId(second, "cnt_5"), body: "hello" };
      expect((await second.execute("gtm_outreach", toRival)).error).toContain("STOP");
      const stop = { op: "ingest", workspace_id: "alpha-compute", from_addr: "kim.private@mail.example", contact_id: kimId, body_text: "STOP" };
      expect((await second.execute("gtm_inbox", stop)).ok).toBe(true);
      second.close();
      const newest = new DatabaseSync(srcPath);
      newest.exec(`
        INSERT INTO contacts VALUES ('cnt_8', 'ws_1', 'org_1', 'Lou Fox', NULL, 'buyer', NULL, NULL, 'unknown', NULL, 0, '[]', NULL, NULL, '{}', NULL, 'needs_email', '[]', 'none', '{}', 1, NULL);
        INSERT INTO outreach_drafts VALUES ('drf_3', 'ws_1', 'gpu-sales', NULL, 'org_1', 'cnt_3', NULL, NULL, 1, 'single_touch', 'linkedin', 'A', NULL, 'to kim again', '[]', 'pass', '[]', 'abc', 'pending_approval', NULL, NULL, NULL, NULL, NULL, NULL, 'op', 1, NULL);
      `);
      newest.close();
      const third = await moveAgain();
      expect(countPushed()).toEqual([1, 8, 2, 1, 1]);
      expect(pushedContacts.at(-1)).toMatchObject({ firstName: "Lou", companyId: helix });
      expect(third.db.prepare("SELECT json_extract(metadata_json, '$.org_id') AS org_id FROM entity_links WHERE local_key = 'cnt_8'").get()).toEqual({ org_id: helix });
      expect(third.db.prepare("SELECT status, homou_company_id, homou_contact_id FROM outreach_drafts WHERE id = 'drf_3'").get()).toEqual({ status: "paused_gate", homou_company_id: helix, homou_contact_id: kimId });
      expect(readKim(third)).toEqual({ status: "paused_gate", restriction: "do_not_contact" });
      expect((await third.execute("gtm_outreach", { op: "draft.stage", workspace_id: "two", email: "kim@acme.example", body: "hello" })).error).toContain("STOP");
      expect((await third.execute("gtm_outreach", { op: "draft.stage", workspace_id: "two", email: "ann@acme.example", body: "hello" })).ok).toBe(true);
      third.close();

      for (const list of [pushedCompanies, pushedContacts, pushedOpps, pushedNotes, pushedTasks]) list.length = 0;
      const elsewhere = await moveAgain();
      expect(countPushed()).toEqual([1, 8, 2, 1, 1]);
      expect(pushedOpps).toMatchObject([{ companyId: pushedCompanies[0]?.["id"] }, { companyId: pushedCompanies[0]?.["id"] }]);
      expect(readKim(elsewhere)).toEqual({ status: "paused_gate", restriction: "do_not_contact" });
      elsewhere.close();

      const cliRes = await runCli(["migrate-homou", "--source", srcPath, "--target", dstPath, "--dry-run"], {
        stdout: () => {},
        stderr: () => {},
      });
      expect(cliRes.exitCode).toBe(0);
      expect(cliRes.output).toContain("promotedDealsDeduplicated");
      expect(formatCliHelp()).toContain("12 tools: 11 gtm_* + homou_call");
      expect(formatNounHelp("homou")).toContain("homou mcp");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("supports native Homou projects/segments/CF-sync bridge, live gtm_markets mirroring, gtm homou bootstrap/status/start, and multi-project migration", async () => {
    const dir = mkdtempSync(join(tmpdir(), "autogtm-homou-polish-"));
    const secretsPath = join(dir, "secrets.enc");
    const dbPath = join(dir, "gtm.sqlite");
    const srcPath = join(dir, "multi-v2.sqlite");

    const projects: Array<Record<string, unknown>> = [];
    const pipelines: Array<Record<string, unknown>> = [];
    const segments: Array<Record<string, unknown>> = [];
    const segmentPatchCalls: Array<{ id: string; body: Record<string, unknown> }> = [];
    const cfSyncConfigs: Array<Record<string, unknown>> = [];
    const tokensCreated: Array<Record<string, unknown>> = [];
    const companiesCreated: Array<Record<string, unknown>> = [];
    const contactsCreated: Array<Record<string, unknown>> = [];
    const oppsCreated: Array<Record<string, unknown>> = [];
    const blocklistCalls: Array<Record<string, unknown>> = [];
    const seenUrls: string[] = [];

    let made = 0;
    const fakeFetch: typeof fetch = (input, init) => {
      const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      seenUrls.push(`${init?.method ?? "GET"} ${urlStr}`);
      const url = new URL(urlStr);
      const method = (init?.method ?? "GET").toUpperCase();
      const body = typeof init?.body === "string" && init.body.length > 0 ? (JSON.parse(init.body) as Record<string, unknown>) : {};

      if (url.pathname === "/api/health" && method === "GET") {
        return Promise.resolve(new Response(JSON.stringify({ ok: true, app: "homou-crm", version: "1.1.0" }), { status: 200, headers: { "content-type": "application/json" } }));
      }
      if (url.pathname === "/api/connections" && method === "GET") {
        return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } }));
      }
      if (url.pathname === "/api/mcp" && method === "POST") {
        return Promise.resolve(new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { protocolVersion: "2024-11-05" } }), { status: 200, headers: { "content-type": "application/json" } }));
      }
      if (url.pathname === "/api/projects" && method === "GET") {
        return Promise.resolve(new Response(JSON.stringify(projects), { status: 200, headers: { "content-type": "application/json" } }));
      }
      if (url.pathname === "/api/projects" && method === "POST") {
        const rec = { id: `proj_${projects.length + 1}`, ...body };
        projects.push(rec);
        return Promise.resolve(new Response(JSON.stringify(rec), { status: 201, headers: { "content-type": "application/json" } }));
      }
      if (url.pathname.startsWith("/api/projects/") && method === "PATCH") {
        return Promise.resolve(new Response(JSON.stringify({ id: url.pathname.split("/").pop(), ...body }), { status: 200, headers: { "content-type": "application/json" } }));
      }
      if (url.pathname === "/api/pipelines" && method === "GET") {
        const pid = url.searchParams.get("projectId");
        const filtered = pid ? pipelines.filter((p) => p["projectId"] === pid) : pipelines;
        return Promise.resolve(new Response(JSON.stringify(filtered), { status: 200, headers: { "content-type": "application/json" } }));
      }
      if (url.pathname === "/api/pipelines" && method === "POST") {
        const rawStages = Array.isArray(body["stages"]) ? body["stages"] : [];
        const stages = rawStages.map((s, i) => ({
          id: `st_${pipelines.length + 1}_${i + 1}`,
          name: typeof s === "object" && s !== null && "name" in s ? String((s as { name: unknown }).name) : `stage_${i}`,
        }));
        const rec = { id: `pipe_${pipelines.length + 1}`, ...body, stages };
        pipelines.push(rec);
        return Promise.resolve(new Response(JSON.stringify(rec), { status: 201, headers: { "content-type": "application/json" } }));
      }
      if (url.pathname === "/api/segments" && method === "GET") {
        const pid = url.searchParams.get("projectId");
        const filtered = pid ? segments.filter((s) => s["projectId"] === pid) : segments;
        return Promise.resolve(new Response(JSON.stringify(filtered), { status: 200, headers: { "content-type": "application/json" } }));
      }
      if (url.pathname === "/api/segments" && method === "POST") {
        const rec = { id: `seg_${segments.length + 1}`, ...body };
        segments.push(rec);
        return Promise.resolve(new Response(JSON.stringify(rec), { status: 201, headers: { "content-type": "application/json" } }));
      }
      if (url.pathname.startsWith("/api/segments/") && method === "PATCH") {
        const segId = url.pathname.split("/").pop() ?? "";
        segmentPatchCalls.push({ id: segId, body });
        const found = segments.find((s) => s["id"] === segId);
        if (found) Object.assign(found, body);
        return Promise.resolve(new Response(JSON.stringify(found ?? { id: segId, ...body }), { status: 200, headers: { "content-type": "application/json" } }));
      }
      if (url.pathname.startsWith("/api/segments/") && method === "DELETE") {
        return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } }));
      }
      if (url.pathname === "/api/tokens" && method === "POST") {
        tokensCreated.push(body);
        return Promise.resolve(
          new Response(
            JSON.stringify({ id: "tok_1", name: body["name"], prefix: "hm_live_test01", outboundMode: body["outboundMode"] ?? "always_ask", token: "hm_live_test01_secret_value_abc" }),
            { status: 201, headers: { "content-type": "application/json" } },
          ),
        );
      }
      if (url.pathname === "/api/sync/cloudflare/config" && method === "POST") {
        if (typeof body["secretKey"] !== "string" || body["secretKey"].trim().length === 0) {
          return Promise.resolve(new Response(JSON.stringify({ error: "Provide a secret key to set up sync" }), { status: 400, headers: { "content-type": "application/json" } }));
        }
        cfSyncConfigs.push(body);
        return Promise.resolve(new Response(JSON.stringify({ ok: true, ...body }), { status: 200, headers: { "content-type": "application/json" } }));
      }
      if (url.pathname === "/api/sync/cloudflare/status" && method === "GET") {
        return Promise.resolve(new Response(JSON.stringify({ configured: cfSyncConfigs.length > 0, url: cfSyncConfigs.at(-1)?.["url"] ?? null }), { status: 200, headers: { "content-type": "application/json" } }));
      }
      if (url.pathname === "/api/sync/cloudflare/push" || url.pathname === "/api/sync/cloudflare/pull") {
        return Promise.resolve(new Response(JSON.stringify({ ok: true, headSeq: 5 }), { status: 200, headers: { "content-type": "application/json" } }));
      }
      if (url.pathname === "/api/companies" && method === "POST") {
        companiesCreated.push(body);
        return Promise.resolve(new Response(JSON.stringify({ id: `co_${(made += 1)}` }), { status: 200, headers: { "content-type": "application/json" } }));
      }
      if (url.pathname === "/api/contacts" && method === "POST") {
        contactsCreated.push(body);
        return Promise.resolve(new Response(JSON.stringify({ id: `ct_${(made += 1)}` }), { status: 200, headers: { "content-type": "application/json" } }));
      }
      if (url.pathname === "/api/opportunities" && method === "POST") {
        oppsCreated.push(body);
        return Promise.resolve(new Response(JSON.stringify({ id: `op_${(made += 1)}` }), { status: 200, headers: { "content-type": "application/json" } }));
      }
      if (url.pathname === "/api/blocklist" && method === "POST") {
        blocklistCalls.push(body);
        return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } }));
      }
      return Promise.resolve(new Response(JSON.stringify({ ok: true, id: "ok_1" }), { status: 200, headers: { "content-type": "application/json" } }));
    };

    try {
      const bridge = createHomouBridge({ baseUrl: "http://127.0.0.1:4747", fetchImpl: fakeFetch });
      expect((await bridge.createProject({ slug: "bridge-proj", name: "Bridge Proj", status: "active" })).ok).toBe(true);
      const segment = {
        projectId: "proj_1",
        slug: "s1",
        name: "Segment 1",
        status: "active" as const,
        ignoredReason: null,
        icpSummary: null,
        disqualifiers: null,
        demandScore: null,
        aeoScore: null,
        notes: null,
      };
      expect((await bridge.createSegment(segment)).ok).toBe(true);
      expect((await bridge.updateSegment("seg_1", { ...segment, status: "ignored", ignoredReason: "Low ACV" })).ok).toBe(true);
      expect((await bridge.listCompanies({ projectId: "proj_1", segmentId: "seg_1", limit: 10 })).ok).toBe(true);
      expect((await bridge.listContacts({ projectId: "proj_1", segmentId: "seg_1", limit: 10 })).ok).toBe(true);
      expect(seenUrls.some((u) => u.includes("/api/companies?projectId=proj_1&segmentId=seg_1"))).toBe(true);

      const db = createInMemoryDatabase();
      const engine = createEngine(db, { fetchImpl: fakeFetch, secretsPath });
      try {
        await engine.execute("gtm_setup", { op: "init", name: "Alpha Compute", slug: "alpha-compute", preset: "product" });
        await engine.execute("gtm_markets", {
          op: "segment.upsert",
          workspace_id: "alpha-compute",
          pipeline_slug: "sales",
          slug: "gpu-infra",
          name: "GPU Infra CTOs",
          status: "active",
          icp_summary: "AI infra teams hitting H200 queues",
          icp: { disqualifiers: ["<10 employees", "resellers"] },
        });

        const bootstrapRes = await engine.execute("gtm_setup", {
          op: "homou.bootstrap",
          workspace_id: "alpha-compute",
          homou_url: "http://127.0.0.1:4747",
        });
        expect(bootstrapRes.ok).toBe(true);
        expect(bootstrapRes.data?.["projectCreated"]).toBe(true);
        expect(bootstrapRes.data?.["pipelinesSynced"]).toBe(2);
        expect(bootstrapRes.data?.["segmentsSynced"]).toBe(1);
        expect(bootstrapRes.data?.["tokenCreated"]).toBe(true);
        expect(tokensCreated.at(-1)?.["outboundMode"]).toBe("always_ask");
        await engine.execute("gtm_setup", { op: "modules.enable", workspace_id: "alpha-compute", module: "sync" });
        expect((await engine.execute("gtm_sync", { op: "share", workspace_id: "alpha-compute" })).ok).toBe(true);
        expect(cfSyncConfigs).toEqual([]);
        expect(seenUrls.filter((url) => url.includes("autogtm.xyz"))).toEqual([]);

        const storedToken = loadEncryptedSecret(String(bootstrapRes.data?.["tokenRef"]), secretsPath);
        expect(storedToken).toBe("hm_live_test01_secret_value_abc");

        const mirrorUpsert = await engine.execute("gtm_markets", {
          op: "segment.upsert",
          workspace_id: "alpha-compute",
          pipeline_slug: "sales",
          slug: "edge-inference",
          name: "Edge Inference",
          status: "testing",
        });
        expect(mirrorUpsert.ok).toBe(true);
        expect(mirrorUpsert.data?.["homouMirrored"]).toBe(true);
        const mirroredId = String(mirrorUpsert.data?.["homouSegmentId"]);
        expect(mirroredId).toMatch(/^seg_/);

        const mirrorStatus = await engine.execute("gtm_markets", {
          op: "segment.set_status",
          workspace_id: "alpha-compute",
          slug: "edge-inference",
          status: "ignored",
          reason: "Too early",
        });
        expect(mirrorStatus.ok).toBe(true);
        expect(mirrorStatus.data?.["homouMirrored"]).toBe(true);
        expect(segmentPatchCalls.some((c) => c.id === mirroredId && c.body["status"] === "ignored" && c.body["ignoredReason"] === "Too early")).toBe(true);
      } finally {
        engine.close();
      }

      const statusReport = await getHomouStatus({ homouUrl: "http://127.0.0.1:4747", fetchImpl: fakeFetch });
      expect(statusReport.running).toBe(true);
      expect(statusReport.mcpAvailable).toBe(true);
      expect(statusReport.projectsCount).toBeGreaterThanOrEqual(2);
      expect(statusReport.segmentsCount).toBeGreaterThanOrEqual(2);

      const cliStatus = await runCli(["homou", "status", "--homou-url", "http://127.0.0.1:4747", "--db", join(dir, "status.sqlite")], {
        stdout: () => {},
        stderr: () => {},
        fetchImpl: fakeFetch,
      });
      expect(cliStatus.exitCode).toBe(0);
      expect(cliStatus.output).toContain("segmentsCount");

      const freshBootDb = join(dir, "fresh-boot-gtm.sqlite");
      const cliBootstrapFresh = await runCli(
        [
          "homou",
          "bootstrap",
          "--workspace-id",
          "qa-boot",
          "--project-name",
          "QA Boot",
          "--homou-url",
          "http://127.0.0.1:4747",
          "--db",
          freshBootDb,
        ],
        {
          stdout: () => {},
          stderr: () => {},
          fetchImpl: fakeFetch,
          secretsPath,
        },
      );
      expect(cliBootstrapFresh.exitCode).toBe(0);
      const parsedBoot = JSON.parse(cliBootstrapFresh.output) as { ok: boolean; data?: Record<string, unknown> };
      expect(parsedBoot.ok).toBe(true);
      expect(parsedBoot.data?.["workspaceSlug"]).toBe("qa-boot");
      expect(parsedBoot.data?.["projectCreated"]).toBe(true);
      expect(parsedBoot.data?.["tokenCreated"]).toBe(true);
      expect(cfSyncConfigs).toEqual([]);
      const bootWsId = typeof parsedBoot.data?.["workspaceId"] === "string" ? parsedBoot.data["workspaceId"] : "";
      expect(loadEncryptedSecret(`sync:${bootWsId}`, secretsPath)).toBeUndefined();

      const missingDir = join(dir, "missing");
      expect(detectHomouInstallation({ homouDir: missingDir, cwd: dir, env: { PATH: "" } }).mode).toBe("none");
      const spawned: string[] = [];
      const spawnImpl = ((_command: string, args: readonly string[]) => {
        spawned.push(args[0] ?? "");
        return { pid: 4242, exitCode: null, unref: () => {} };
      }) as unknown as typeof spawn;
      const startMissing = await startHomouServer({ homouDir: missingDir, cwd: dir, env: { PATH: "" }, spawnImpl });
      expect(startMissing.started).toBe(false);
      expect(spawned).toEqual([]);

      const homouDir = join(dir, "homou");
      const serverEntry = join(homouDir, "server", "index.ts");
      mkdirSync(join(homouDir, "server"), { recursive: true });
      writeFileSync(serverEntry, "");
      let healthChecks = 0;
      const slowHealth: typeof fetch = () => {
        healthChecks += 1;
        return healthChecks < 3 ? Promise.reject(new Error("starting")) : Promise.resolve(new Response("{}"));
      };
      const startOptions = { homouDir, dataDir: join(dir, "homou-data"), env: { PATH: "" }, spawnImpl, fetchImpl: slowHealth };
      const started = await startHomouServer(startOptions);
      expect(started).toMatchObject({ started: true, pid: 4242, dataDir: startOptions.dataDir });
      expect(started).not.toHaveProperty("note");
      expect(spawned).toEqual([serverEntry]);
      expect(await startHomouServer(startOptions)).toMatchObject({
        started: true,
        pid: null,
        dataDir: null,
        note: expect.stringContaining("already running at http://127.0.0.1:4747") as string,
      });
      expect(spawned).toHaveLength(1);

      const src = new DatabaseSync(srcPath);
      src.exec(`
        CREATE TABLE workspaces (id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, domain TEXT, brief_json TEXT NOT NULL DEFAULT '{}', modules_json TEXT NOT NULL DEFAULT '{}', safety_json TEXT NOT NULL DEFAULT '{}', sync_mode TEXT NOT NULL DEFAULT 'local', sync_url TEXT NOT NULL DEFAULT 'https://autogtm.xyz', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE segments (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, pipeline_slug TEXT NOT NULL DEFAULT 'default', slug TEXT NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', ignored_reason TEXT, verdict TEXT NOT NULL DEFAULT 'test_first', icp_json TEXT NOT NULL DEFAULT '{}', experiment_json TEXT NOT NULL DEFAULT '{}', repeat_queries_json TEXT NOT NULL DEFAULT '[]', demand_score INTEGER, aeo_score INTEGER, owner_id TEXT, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE claims (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, code TEXT NOT NULL, polarity TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'product', status TEXT NOT NULL DEFAULT 'verified', text TEXT NOT NULL, pattern_regex TEXT, source_url TEXT, evidence_grade TEXT, requires_review TEXT NOT NULL DEFAULT 'none', expires_at INTEGER, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE orgs (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, canonical_domain TEXT, name TEXT NOT NULL, aliases_json TEXT NOT NULL DEFAULT '[]', kind TEXT NOT NULL DEFAULT 'company', website TEXT, location TEXT, size_band TEXT, external_ids_json TEXT NOT NULL DEFAULT '{}', sources_json TEXT NOT NULL DEFAULT '[]', dossier_md TEXT, custom_json TEXT NOT NULL DEFAULT '{}', updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE contacts (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, org_id TEXT, name TEXT NOT NULL, title TEXT, role TEXT NOT NULL DEFAULT 'buyer', line_level TEXT, email TEXT, email_status TEXT NOT NULL DEFAULT 'unknown', inferred_email TEXT, catch_all INTEGER NOT NULL DEFAULT 0, phones_json TEXT NOT NULL DEFAULT '[]', linkedin_url TEXT, x_handle TEXT, profiles_json TEXT NOT NULL DEFAULT '{}', timezone TEXT, readiness TEXT NOT NULL DEFAULT 'unverified', holds_json TEXT NOT NULL DEFAULT '[]', restriction TEXT NOT NULL DEFAULT 'none', custom_json TEXT NOT NULL DEFAULT '{}', updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE pipeline_entries (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, pipeline_slug TEXT NOT NULL DEFAULT 'default', segment_id TEXT, org_id TEXT, contact_id TEXT, title TEXT NOT NULL, stage TEXT NOT NULL, stage_type TEXT NOT NULL DEFAULT 'open', priority TEXT NOT NULL DEFAULT 'P2', score INTEGER DEFAULT 0, value_cents INTEGER NOT NULL DEFAULT 0, currency TEXT NOT NULL DEFAULT 'USD', owner_id TEXT, eligibility_verdict TEXT, deadline_at INTEGER, next_step TEXT, next_action_on TEXT, qualification_json TEXT NOT NULL DEFAULT '{}', notes_md TEXT, custom_json TEXT NOT NULL DEFAULT '{}', updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE signals (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, pipeline_slug TEXT NOT NULL DEFAULT 'default', org_id TEXT, contact_id TEXT, segment_id TEXT, kind TEXT NOT NULL, lane TEXT NOT NULL DEFAULT 'trigger', tier TEXT NOT NULL DEFAULT 'warm', score INTEGER NOT NULL DEFAULT 50, source_adapter TEXT NOT NULL, external_id TEXT, source_url TEXT, repeat_query TEXT, summary TEXT NOT NULL, evidence_json TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'new', observed_at INTEGER NOT NULL, expires_at INTEGER, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE outreach_drafts (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, pipeline_slug TEXT NOT NULL DEFAULT 'default', segment_id TEXT, org_id TEXT, contact_id TEXT, signal_id TEXT, sequence_key TEXT, touch_number INTEGER NOT NULL DEFAULT 1, cadence_mode TEXT NOT NULL DEFAULT 'single_touch', channel TEXT NOT NULL, copy_variant TEXT, subject TEXT, body TEXT NOT NULL, claim_citations_json TEXT NOT NULL DEFAULT '[]', lint_status TEXT NOT NULL DEFAULT 'pending', lint_findings_json TEXT NOT NULL DEFAULT '[]', copy_sha256 TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending_approval', approval_token_sig TEXT, approved_by TEXT, approved_at INTEGER, scheduled_for INTEGER, expires_at INTEGER, lease_fencing_token INTEGER, created_by TEXT NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE content_items (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, pipeline_slug TEXT NOT NULL DEFAULT 'default', segment_id TEXT, account_handle TEXT NOT NULL, platform TEXT NOT NULL, format TEXT NOT NULL, topic_pillar TEXT, title TEXT, body_md TEXT NOT NULL, first_reply_md TEXT, media_artifact_sha256 TEXT, claim_citations_json TEXT NOT NULL DEFAULT '[]', lint_status TEXT NOT NULL DEFAULT 'pending', lint_findings_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'draft', approval_token_sig TEXT, approved_by TEXT, approved_at INTEGER, scheduled_for INTEGER, published_at INTEGER, external_post_url TEXT, metrics_json TEXT NOT NULL DEFAULT '{}', created_by TEXT NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE suppressions (digest TEXT PRIMARY KEY, scope TEXT NOT NULL DEFAULT 'global', kind TEXT NOT NULL, reason TEXT NOT NULL, value_hint TEXT, source_workspace_id TEXT, created_by TEXT NOT NULL, created_at INTEGER NOT NULL) STRICT;

        INSERT INTO workspaces VALUES ('ws_a', 'grace', 'Grace', 'grace.example', '{}', '{"enabled":{"sync":true,"claims":true},"pipelines":[{"slug":"direct-sales","name":"Direct Sales","status":"active","stages":["research","meeting","won"]}]}', '{}', 'cloud_e2e', 'https://autogtm.xyz', 1, 1, NULL);
        INSERT INTO workspaces VALUES ('ws_b', 'slop-cash', 'Slop Cash', 'slop.cash', '{}', '{"pipelines":[{"slug":"security-bounties","name":"Security Bounties","status":"active","stages":["research","submitted","won"]}]}', '{}', 'local', 'https://autogtm.xyz', 1, 1, NULL);
        INSERT INTO segments VALUES ('seg_a1', 'ws_a', 'direct-sales', 'care-orgs', 'Care Orgs', 'active', NULL, 'validated', '{"summary":"Senior care","disqualifiers":["consumer"]}', '{}', '[]', 85, 70, NULL, 1, NULL);
        INSERT INTO segments VALUES ('seg_b1', 'ws_b', 'security-bounties', 'defi-audits', 'DeFi Audits', 'ignored', 'Out of scope', 'dropped', '{}', '{}', '[]', 40, 50, NULL, 1, NULL);
        INSERT INTO orgs VALUES ('org_a1', 'ws_a', 'oak.care', 'Oak Care', '[]', 'company', 'https://oak.care', 'Austin', '50', '{}', '[]', NULL, '{}', 1, NULL);
        INSERT INTO orgs VALUES ('org_b1', 'ws_b', 'vault.fi', 'Vault Fi', '[]', 'company', 'https://vault.fi', 'NYC', '20', '{}', '[]', NULL, '{}', 1, NULL);
        INSERT INTO contacts VALUES ('ct_a1', 'ws_a', 'org_a1', 'Sam Care', 'CEO', 'buyer', 'atl', 'sam@oak.care', 'published', NULL, 0, '[]', NULL, NULL, '{}', NULL, 'ready', '[]', 'none', '{}', 1, NULL);
        INSERT INTO contacts VALUES ('ct_b1', 'ws_b', 'org_b1', 'Pat Sec', 'CTO', 'buyer', 'atl', 'pat@vault.fi', 'inferred_only', 'pat@vault.fi', 0, '[]', NULL, NULL, '{}', NULL, 'needs_email', '[]', 'none', '{}', 1, NULL);
        INSERT INTO pipeline_entries VALUES ('ent_a1', 'ws_a', 'direct-sales', 'seg_a1', 'org_a1', 'ct_a1', 'Oak Pilot', 'meeting', 'open', 'P1', 90, 120000, 'USD', NULL, NULL, NULL, NULL, NULL, '{}', NULL, '{}', 1, NULL);
        INSERT INTO pipeline_entries VALUES ('ent_b1', 'ws_b', 'security-bounties', 'seg_b1', 'org_b1', 'ct_b1', 'Vault Audit', 'submitted', 'open', 'P1', 88, 500000, 'USD', NULL, NULL, NULL, NULL, NULL, '{}', NULL, '{}', 1, NULL);
        INSERT INTO suppressions VALUES ('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'global', 'email', 'stop', 'no***', 'ws_a', 'op', 1);
      `);
      src.close();

      companiesCreated.length = 0;
      contactsCreated.length = 0;
      oppsCreated.length = 0;
      blocklistCalls.length = 0;

      const multiReport = await migrateToHomou({
        sourceDbPath: srcPath,
        targetDbPath: dbPath,
        homouUrl: "http://127.0.0.1:4747",
        fetchImpl: fakeFetch,
      });

      expect(multiReport.totals.workspaces).toBe(2);
      expect(multiReport.totals.homouProjectsPushed).toBe(2);
      expect(multiReport.totals.homouPipelinesPushed).toBe(2);
      expect(multiReport.totals.homouSegmentsPushed).toBe(2);
      expect(companiesCreated).toHaveLength(2);
      expect(companiesCreated.every((c) => typeof c["projectId"] === "string" && typeof c["segmentId"] === "string")).toBe(true);
      expect(contactsCreated).toHaveLength(2);
      expect(contactsCreated.find((c) => c["firstName"] === "Pat")?.["email"]).toBeUndefined();
      expect(oppsCreated).toHaveLength(2);
      expect(oppsCreated.every((o) => typeof o["projectId"] === "string" && typeof o["pipelineId"] === "string" && typeof o["stageId"] === "string" && typeof o["segmentId"] === "string")).toBe(true);
      expect(blocklistCalls).toHaveLength(1);
      const moved = createEngine(openDatabase(dbPath));
      const grace = await moved.execute("gtm_setup", { op: "list" });
      expect((grace.data?.["workspaces"] as Record<string, unknown>[]).find((ws) => ws["slug"] === "grace")).toMatchObject({
        sync_mode: "local",
        modules: { enabled: { sync: false, claims: true } },
      });
      expect(multiReport.workspaces.map((ws) => ws.homouUrl)).toEqual(["http://127.0.0.1:4747", "http://127.0.0.1:4747"]);

      moved.db.exec("UPDATE workspaces SET homou_url = 'http://private.test' WHERE slug = 'grace'");
      moved.close();
      for (const list of [companiesCreated, contactsCreated, oppsCreated, blocklistCalls]) list.length = 0;
      const later = new DatabaseSync(srcPath);
      for (const [id, ws, name] of [["ct_a2", "ws_a", "Lea Care"], ["ct_b2", "ws_b", "Lou Sec"]] as const) {
        later.prepare("INSERT INTO contacts SELECT ?, ?, NULL, ?, title, role, line_level, NULL, email_status, NULL, catch_all, phones_json, NULL, NULL, profiles_json, timezone, readiness, holds_json, restriction, custom_json, updated_at, deleted_at FROM contacts WHERE id = 'ct_b1'").run(id, ws, name);
      }
      later.close();
      const again = await migrateToHomou({ sourceDbPath: srcPath, targetDbPath: dbPath, homouUrl: "http://127.0.0.1:4747/", fetchImpl: fakeFetch });
      expect(again.workspaces).toMatchObject([
        { slug: "grace", homouUrl: "http://private.test", pushedToHomou: false, homouContactsPushed: 0 },
        { slug: "slop-cash", homouUrl: "http://127.0.0.1:4747", pushedToHomou: true, homouContactsPushed: 1 },
      ]);
      expect(contactsCreated).toMatchObject([{ firstName: "Lou" }]);
      expect([companiesCreated, oppsCreated]).toEqual([[], []]);
      expect(JSON.stringify([companiesCreated, contactsCreated, oppsCreated])).not.toContain("oak.care");
      expect(blocklistCalls).toHaveLength(1);
      const kept = createEngine(openDatabase(dbPath));
      expect((await kept.execute("gtm_setup", { op: "list" })).data?.["workspaces"]).toEqual(
        expect.arrayContaining([expect.objectContaining({ slug: "grace", homou_url: "http://private.test" })]),
      );
      kept.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
