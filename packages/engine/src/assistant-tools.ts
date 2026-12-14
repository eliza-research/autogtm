// spec/engine/index.md, "Story: Coordinate parallel agents"
// spec/engine/index.md, "Story: Prepare a paced campaign from sourced agent work"
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import type { Readable, Writable } from "node:stream";
import { Schema as S } from "effect";
import { assistantCampaigns, outreachTools } from "./assistant-outreach.ts";
import { evidence, queue } from "./agents.ts";
import { active } from "./authority.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { id, type Tables } from "./records.ts";

const names = S.Literals(["gtm_status", "gtm_claim", "gtm_report"]);
const resource = new URL("../../../resources/assistant-tools.json", import.meta.url);
export const assistantTools = parse(S.Array(S.Struct({
  type: S.Literal("function"), name: names, description: S.NonEmptyString, strict: S.Literal(true), parameters: S.JsonObject,
})), JSON.parse(readFileSync(resource, "utf8")));
const tools = assistantTools.map(({ name, description, parameters }) => ({ name, description, inputSchema: parameters }));

const research = new Set(["evidence", "market", "positioning", "measurement", "experiment"]);
const credential = /\b(?:sk[-_]|gh[pousr]_|github_pat_|AKIA[A-Z0-9]{16}|xox[baprs]-|bearer|api[ _-]?key|password|credential|secret|token|private key)/i;
const prose = S.NonEmptyString.check(
  S.isTrimmed(), S.isMaxLength(1000), S.isPattern(/^[\p{L}\p{M}\p{N} ,.'’!?%()–—-]+$/u),
  S.makeFilter(value => {
    const normalized = value.normalize("NFKC");
    return !credential.test(normalized) && !/\.(?! |$)|(?:\p{N}[ ().-]*){7}|[\w-]{32}/u.test(normalized);
  }),
);
const report = S.Struct({
  claimId: S.String.check(S.isUUID(4)), status: S.Literals(["ready", "blocked"]),
  deliverables: S.Array(S.Struct({ name: id, content: prose, sourceIds: S.NonEmptyArray(id) })),
  gaps: S.Array(prose), nextStep: prose,
});

function sharedSources(tables: Tables, productId: string) {
  const { assess } = evidence(tables, productId);
  return tables.attestations.list()
    .filter(row => row.note === "Share claim with assistant" && /^\d{4}-\d{2}-\d{2}$/.test(row.observedOn) && S.is(prose)(row.claim)
      && assess({ id:"review",url:row.url,observedOn:row.observedOn,claim:row.claim }).supported)
    .slice(-16).map(({ url, observedOn, claim }, index) => ({ id: "s" + String(index + 1), url, observedOn, claim }));
}

const object = S.Record(S.String, S.Unknown);
const meta = { _meta: S.optionalKey(object) };
const empty = S.Struct(meta);
const initialized = S.decodeUnknownOption(empty, { onExcessProperty: "error" });
const call = S.Struct({ name: S.Union([names,S.Literals(["gtm_campaigns","gtm_prepare_drafts"])]), arguments: S.optionalKey(object), ...meta });
const initialize = S.Struct({
  protocolVersion: S.NonEmptyString, capabilities: object,
  clientInfo: S.Struct({ name: S.NonEmptyString, version: S.NonEmptyString, title: S.optionalKey(S.String) }), ...meta,
});
const request = S.Struct({
  jsonrpc: S.Literal("2.0"), method: S.NonEmptyString,
  id: S.optionalKey(S.Union([S.Int, id.check(S.makeFilter(value => !credential.test(value)))])), params: S.optionalKey(S.Unknown),
});
const versions = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

// spec/engine/index.md, "Story: Plan a launch from product evidence"
export function session(workspace: Workspace, productId: string) {
  const outreach = assistantCampaigns(workspace,productId);
  const tables = workspace.tables(productId);
  let phase: "new" | "starting" | "ready" = "new";
  let lease: { claimId: string; taskId: string; localId: string; token: string; expires: number; sources: ReturnType<typeof sharedSources> } | undefined;
  const salt = randomUUID();
  function visibleTasks() {
    const plan = queue(tables, productId, workspace.now());
    const tasks = new Map<string, (typeof plan.tasks)[number]>();
    for (const task of plan.tasks) {
      const audience = task.audienceId;
      const skill = audience ? task.id.slice(audience.length + 1) : task.id;
      if (!research.has(skill)) continue;
      const key = audience ? skill + "." + fingerprint([salt, audience, task.planVersion]).slice(0, 16) : skill;
      requireThat(!tasks.has(key), "Ambiguous research task");
      tasks.set(key, task);
    }
    return { plan, tasks };
  }

  function availableTools() {
    const choices = tables.products.get(productId).brief.audiences ? [...visibleTasks().tasks.keys()] : undefined;
    const selected = choices ? tools.map(tool => tool.name !== "gtm_claim" ? tool : {
      ...tool, inputSchema: { ...tool.inputSchema, properties: { taskId: { type: "string", enum: choices } } },
    }) : tools;
    return outreach.list().length ? [...selected, ...outreachTools] : selected;
  }

  function prepare(params: unknown) {
    const { name, arguments: args = {} } = parse(call, params);
    if (name === "gtm_campaigns") {
      requireThat(!Object.keys(args).length, "Unexpected arguments");
      return () => ({lease, data:outreach.list()});
    }
    if (name === "gtm_prepare_drafts") {
      const selection = parse(S.Struct({ offerId:id }),args);
      return () => ({lease, data:outreach.prepare(selection)});
    }
    if (name === "gtm_status") {
      requireThat(!Object.keys(args).length, "Unexpected arguments");
      return () => {
        const tasks = [...visibleTasks().tasks].map(([taskId, { status }]) => ({ taskId, status }));
        const data = { simulated: workspace.simulated, paused: !active(tables, productId), sharedEvidence: sharedSources(tables,productId).length, tasks };
        return { lease, data };
      };
    }
    if (name === "gtm_claim") {
      const { taskId } = parse(S.Struct({ taskId: id }), args);
      requireThat(research.has(taskId.split(".")[0]), "Unknown task");
      return () => {
        const at = workspace.now();
        requireThat(!lease || lease.expires <= at, "Already leased");
        const { plan, tasks } = visibleTasks();
        const task = tasks.get(taskId);
        requireThat(task, "Unknown task");
        const sources = sharedSources(tables,productId);
        const { token, expires, deliverables } = plan.claim("assistant", task.id);
        const claimId = randomUUID();
        const evidence = sources.map(({ id, observedOn, claim }) => ({ id, observedOn, claim }));
        const prefix = task.audienceId ? task.audienceId + " · " : "";
        requireThat(task.title.startsWith(prefix), "Unknown research title");
        const data = { claimId, taskId, expires, title: parse(prose, task.title.slice(prefix.length)), deliverables: parse(S.Array(id), deliverables), evidence };
        return { lease: { claimId, taskId, localId: task.id, token, expires, sources }, data };
      };
    }
    const { claimId, ...data } = parse(report, args);
    return () => {
      requireThat(lease?.claimId === claimId && active(tables, productId), "No active lease");
      const { taskId, localId, token } = lease;
      const ids = new Set(data.deliverables.flatMap(item => item.sourceIds));
      const sources = lease.sources.filter(source => ids.has(source.id));
      const shared = sharedSources(tables,productId);
      requireThat(ids.size === sources.length && sources.every(source => shared.some(row =>
        row.url === source.url && row.observedOn === source.observedOn && row.claim === source.claim)), "Invalid evidence");
      const result = queue(tables, productId, workspace.now()).report(localId, token, { ...data, sources });
      return { lease: undefined, data: { taskId, status: result.report.status } };
    };
  }

  return (value: unknown) => {
    let rpcId: string | number | null = null;
    const error = (code: number, message: string) => ({ jsonrpc: "2.0", id: rpcId, error: { code, message } });
    const result = (result: unknown) => ({ jsonrpc: "2.0", id: rpcId, result });
    if (value === undefined) return error(-32700, "Parse error");
    try {
      const { id, method, params = {} } = parse(request, value);
      if (id === undefined) {
        if (method === "notifications/initialized" && phase === "starting" && initialized(params)._tag === "Some") phase = "ready";
        return;
      }
      rpcId = id;
      if (method === "initialize") {
        if (phase !== "new") return error(-32600, "Already initialized");
        const { protocolVersion } = parse(initialize, params);
        phase = "starting";
        return result({
          protocolVersion: versions.includes(protocolVersion) ? protocolVersion : versions[0],
          capabilities: { tools: {} }, serverInfo: { name: "autogtm", version: "0.1.0" },
        });
      }
      if (method === "ping") {
        parse(empty, params);
        return result({});
      }
      if (phase !== "ready") return error(-32002, "Not initialized");
      if (method === "tools/list") {
        parse(empty, params);
        return result({ tools:availableTools() });
      }
      if (method !== "tools/call") return error(-32601, "Method not found");
      const execute = prepare(params);
      try {
        const { data, lease: next } = workspace.store.transaction(() => execute());
        lease = next;
        return result({ content: [{ type: "text", text: JSON.stringify(data) }] });
      } catch {
        return result({ isError: true, content: [{ type: "text", text: "Task, lease or report refused. Check status and evidence." }] });
      }
    } catch {
      return rpcId === null ? error(-32600, "Invalid Request") : error(-32602, "Invalid params");
    }
  };
}

export async function serveAssistant(workspace: Workspace, productId: string,
  input: Readable = process.stdin, output: Writable = process.stdout): Promise<void> {
  const handle = session(workspace, productId);
  const frame = Buffer.alloc(65536);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let length = 0;
  async function flush() {
    let value: unknown;
    try {
      if (length <= frame.length) value = JSON.parse(decoder.decode(frame.subarray(0, length)));
    } catch {
      value = undefined;
    }
    length = 0;
    const response = handle(value);
    if (response && !output.write(JSON.stringify(response) + "\n")) await once(output, "drain");
  }
  const chunks: AsyncIterable<unknown> = input;
  for await (const chunk of chunks) {
    const bytes = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    requireThat(Buffer.isBuffer(bytes), "Expected stdio bytes");
    let start = 0;
    while (start < bytes.length) {
      const newline = bytes.indexOf(10, start);
      const end = newline < 0 ? bytes.length : newline;
      if (length + end - start <= frame.length) bytes.copy(frame, length, start, end);
      length += end - start;
      if (newline >= 0) await flush();
      start = end + 1;
    }
  }
  if (length) await flush();
}
