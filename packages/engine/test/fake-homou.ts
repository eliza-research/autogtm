import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEngine, createInMemoryDatabase } from "../src/index.ts";
import type { AutoGtmEngine } from "../src/index.ts";

type Row = Record<string, unknown>;

export interface HomouCall {
  method: string;
  url: string;
  path: string;
  authorized: boolean;
  body: Row;
}

export interface EngineWithHomou {
  engine: AutoGtmEngine;
  calls: HomouCall[];
  setOnline: (online: boolean) => void;
  run: (tool: Parameters<AutoGtmEngine["execute"]>[0], args: Row) => Promise<Row>;
  close: () => void;
}

const PIPELINE = { id: "pipe-sales", name: "sales", stages: ["research", "meeting", "won"].map((name) => ({ id: `stage-${name}`, name })) };

export async function engineWithHomou(options: { modules?: readonly string[] } = {}): Promise<EngineWithHomou> {
  const dir = mkdtempSync(join(tmpdir(), "autogtm-fake-homou-"));
  const calls: HomouCall[] = [];
  const records = new Map<string, Row>();
  let online = true;

  const fetchImpl: typeof fetch = (input, init) => {
    if (!online) return Promise.reject(new Error("connection refused"));
    const url = new URL(input instanceof Request ? input.url : input);
    const path = url.pathname.replace(/^\/api/, "");
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Row) : {};
    calls.push({ method, url: url.toString(), path, authorized: new Headers(init?.headers).has("authorization"), body });
    const json = (value: unknown, status = 200) =>
      Promise.resolve(new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } }));
    if (method === "GET" && path === "/pipelines") return json([PIPELINE]);
    const [, denied] = /^\/ai\/approvals\/([^/]+)\/deny$/.exec(path) ?? [];
    if (denied) return json({ id: denied, status: records.get(denied)?.["status"] === "approved" ? "approved" : "denied" });
    if (method === "PATCH") {
      const record = records.get(path.split("/").at(-1) ?? "");
      return record ? json(Object.assign(record, body)) : json({ error: "Not found" }, 404);
    }
    if (method === "POST") {
      const id = `homou-${records.size + 1}`;
      records.set(id, { id, ...body });
      return json(records.get(id), 201);
    }
    return json({ ok: true });
  };

  const engine = createEngine(createInMemoryDatabase(), {
    approvalSecret: "test-approval-secret",
    actorId: "alice",
    secretsPath: join(dir, "secrets.enc"),
    fetchImpl,
  });
  const run: EngineWithHomou["run"] = async (tool, args) => {
    const res = await engine.execute(tool, args);
    if (!res.ok) throw new Error(res.error);
    return res.data ?? {};
  };
  await run("gtm_setup", { op: "init", name: "Fake Homou", slug: "fake", homou_url: "http://127.0.0.1:4747", homou_token: "hm_live_test" });
  for (const module of options.modules ?? []) await run("gtm_setup", { op: "modules.enable", module });
  engine.db
    .prepare(
      "INSERT INTO entity_links (id, workspace_id, local_kind, local_key, homou_table, homou_id, updated_at) SELECT 'pipeline-link', id, 'pipeline', 'sales', 'pipelines', 'pipe-sales', 1 FROM workspaces",
    )
    .run();
  calls.length = 0;
  return {
    engine,
    calls,
    setOnline: (next) => {
      online = next;
    },
    run,
    close: () => {
      engine.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
