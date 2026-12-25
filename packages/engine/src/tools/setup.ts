// spec/engine/index.md, "Story: Configure composable project modules"
import { canToggleModule, isCoreModule, isOptionalModule, moduleActive, outreachDefaultSafe } from "../../gen/engine.ts";
import { normalizeDomain, parseJsonObject, readNonEmptyString, readObject, readString, readStringArray, slugify } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { CORE_MODULES, DEFAULT_SYNC_URL, MODULE_PRESETS, OPTIONAL_MODULES } from "../core/types.ts";
import type { OptionalModule, PipelineDefinition, PipelineStatus, ToolResponse, WorkspaceModulesConfig, WorkspaceRow } from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { defaultModulesConfig, parseSafetyConfig, parseWorkspaceModules, queryAll, queryOne } from "../db/database.ts";
import type { EngineContext } from "./context.ts";
import { errResponse, okResponse, recordOutboxOp, resolveWorkspace } from "./context.ts";

function buildMcpConnectConfig(client: string, dbPath?: string): Record<string, unknown> {
  const env = dbPath ? { AUTOGTM_DB: dbPath } : {};
  const serverEntry = {
    command: "gtm",
    args: ["mcp"],
    env,
  };
  if (client === "codex") {
    return {
      client: "codex",
      configPath: "~/.codex/config.toml",
      snippet: `[mcp_servers.autogtm]\ncommand = "gtm"\nargs = ["mcp"]`,
      mcpServers: { autogtm: serverEntry },
    };
  }
  if (client === "chatgpt") {
    return {
      client: "chatgpt",
      transport: "streamable_http",
      endpoint: `${DEFAULT_SYNC_URL}/v2/mcp`,
      note: "Connect via remote Streamable HTTP MCP with workspace project_id + HKDF auth token.",
    };
  }
  const pathByClient: Record<string, string> = {
    claude: "~/.claude.json",
    "claude-desktop": "~/Library/Application Support/Claude/claude_desktop_config.json",
    cursor: "~/.cursor/mcp.json",
    antigravity: "~/.gemini/antigravity/mcp_config.json",
    windsurf: "~/.codeium/windsurf/mcp_config.json",
  };
  return {
    client,
    configPath: pathByClient[client] ?? "~/.mcp.json",
    mcpServers: { autogtm: serverEntry },
  };
}

function handlePipelineOps(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): ToolResponse {
  if (op === "pipeline.upsert") {
    const rawName = readNonEmptyString(args, "name");
    const rawSlug = readNonEmptyString(args, "slug") ?? readNonEmptyString(args, "pipeline_slug");
    if (!rawName && !rawSlug) {
      return errResponse("gtm_setup", op, "pipeline.upsert requires slug or name");
    }
    const slug = slugify(rawSlug ?? rawName ?? "default");
    const modules = parseWorkspaceModules(ws.modules_json);
    const existingIdx = modules.pipelines.findIndex((p) => p.slug === slug);
    const existing = existingIdx >= 0 ? modules.pipelines[existingIdx] : undefined;

    const rawStatus = readNonEmptyString(args, "status");
    if (rawStatus && rawStatus !== "active" && rawStatus !== "paused") {
      return errResponse("gtm_setup", op, `Invalid pipeline status "${rawStatus}"; expected "active" or "paused"`);
    }
    const status: PipelineStatus =
      rawStatus === "paused" ? "paused" : rawStatus === "active" ? "active" : (existing?.status ?? "active");

    const name = rawName ?? existing?.name ?? slug;
    const goal = readNonEmptyString(args, "goal") ?? existing?.goal;
    const stagesArr = readStringArray(args, "stages");
    const stagesCsv = readNonEmptyString(args, "stages");
    const parsedStages =
      stagesArr.length > 0
        ? stagesArr
        : stagesCsv
          ? stagesCsv
              .split(",")
              .map((s) => s.trim())
              .filter((s) => s.length > 0)
          : existing?.stages ?? ["research", "qualified", "outreach", "replied", "meeting", "won", "lost"];

    const nextPipeline: PipelineDefinition = {
      slug,
      name,
      status,
      ...(goal ? { goal } : {}),
      stages: parsedStages,
    };

    const nextPipelines = [...modules.pipelines];
    if (existingIdx >= 0) {
      nextPipelines[existingIdx] = nextPipeline;
    } else {
      nextPipelines.push(nextPipeline);
    }
    modules.pipelines = nextPipelines;
    if (modules.pipelines.length > 1) {
      modules.enabled.multi_pipeline = true;
    }
    const nowMs = Date.now();
    ctx.db
      .prepare("UPDATE workspaces SET modules_json = ?, updated_at = ? WHERE id = ?")
      .run(JSON.stringify(modules), nowMs, ws.id);
    recordOutboxOp(ctx, ws.id, "patch", "workspaces", ws.id, { modules_json: JSON.stringify(modules) });
    return okResponse("gtm_setup", op, {
      workspace_id: ws.id,
      created: existingIdx < 0,
      pipeline: nextPipeline,
      pipelines: modules.pipelines,
    });
  }

  if (op === "pipeline.set_status") {
    const slug = readNonEmptyString(args, "slug") ?? readNonEmptyString(args, "pipeline_slug");
    const status = readNonEmptyString(args, "status");
    if (!slug || !status) {
      return errResponse("gtm_setup", op, "pipeline.set_status requires slug and status");
    }
    if (status !== "active" && status !== "paused") {
      return errResponse("gtm_setup", op, `Invalid pipeline status "${status}"; expected "active" or "paused"`);
    }
    const modules = parseWorkspaceModules(ws.modules_json);
    const idx = modules.pipelines.findIndex((p) => p.slug === slug);
    const target = idx >= 0 ? modules.pipelines[idx] : undefined;
    if (!target) {
      return errResponse("gtm_setup", op, `Pipeline "${slug}" not found`);
    }
    const updated: PipelineDefinition = { ...target, status };
    modules.pipelines = modules.pipelines.map((p, i) => (i === idx ? updated : p));
    const nowMs = Date.now();
    ctx.db
      .prepare("UPDATE workspaces SET modules_json = ?, updated_at = ? WHERE id = ?")
      .run(JSON.stringify(modules), nowMs, ws.id);
    recordOutboxOp(ctx, ws.id, "patch", "workspaces", ws.id, { modules_json: JSON.stringify(modules) });
    return okResponse("gtm_setup", op, {
      workspace_id: ws.id,
      pipeline: updated,
      pipelines: modules.pipelines,
    });
  }

  const statusFilter = readNonEmptyString(args, "status");
  const modules = parseWorkspaceModules(ws.modules_json);
  const pipelines = statusFilter ? modules.pipelines.filter((p) => p.status === statusFilter) : modules.pipelines;
  return okResponse("gtm_setup", op, {
    workspace_id: ws.id,
    pipelines,
  });
}

function handleTodayStatus(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): ToolResponse {
  const modules = parseWorkspaceModules(ws.modules_json);
  const safety = parseSafetyConfig(ws.safety_json);
  const brief = parseJsonObject(ws.brief_json);
  const pipelineSlug = readNonEmptyString(args, "pipeline_slug");
  const pendingDrafts = pipelineSlug
    ? (queryOne<{ c: number }>(
        ctx.db,
        "SELECT COUNT(*) as c FROM outreach_drafts WHERE workspace_id = ? AND pipeline_slug = ? AND status = 'pending_approval' AND deleted_at IS NULL",
        ws.id,
        pipelineSlug,
      )?.c ?? 0)
    : (queryOne<{ c: number }>(
        ctx.db,
        "SELECT COUNT(*) as c FROM outreach_drafts WHERE workspace_id = ? AND status = 'pending_approval' AND deleted_at IS NULL",
        ws.id,
      )?.c ?? 0);
  const blockedDrafts = pipelineSlug
    ? (queryOne<{ c: number }>(
        ctx.db,
        "SELECT COUNT(*) as c FROM outreach_drafts WHERE workspace_id = ? AND pipeline_slug = ? AND lint_status = 'blocked' AND deleted_at IS NULL",
        ws.id,
        pipelineSlug,
      )?.c ?? 0)
    : (queryOne<{ c: number }>(
        ctx.db,
        "SELECT COUNT(*) as c FROM outreach_drafts WHERE workspace_id = ? AND lint_status = 'blocked' AND deleted_at IS NULL",
        ws.id,
      )?.c ?? 0);
  const hotReplies =
    queryOne<{ c: number }>(
      ctx.db,
      "SELECT COUNT(*) as c FROM messages WHERE workspace_id = ? AND thread_status IN ('hot', 'needs_reply')",
      ws.id,
    )?.c ?? 0;
  const openEntries = pipelineSlug
    ? (queryOne<{ c: number }>(
        ctx.db,
        "SELECT COUNT(*) as c FROM pipeline_entries WHERE workspace_id = ? AND pipeline_slug = ? AND stage_type = 'open' AND deleted_at IS NULL",
        ws.id,
        pipelineSlug,
      )?.c ?? 0)
    : (queryOne<{ c: number }>(
        ctx.db,
        "SELECT COUNT(*) as c FROM pipeline_entries WHERE workspace_id = ? AND stage_type = 'open' AND deleted_at IS NULL",
        ws.id,
      )?.c ?? 0);
  const newSignals = pipelineSlug
    ? (queryOne<{ c: number }>(
        ctx.db,
        "SELECT COUNT(*) as c FROM signals WHERE workspace_id = ? AND pipeline_slug = ? AND status = 'new' AND deleted_at IS NULL",
        ws.id,
        pipelineSlug,
      )?.c ?? 0)
    : (queryOne<{ c: number }>(
        ctx.db,
        "SELECT COUNT(*) as c FROM signals WHERE workspace_id = ? AND status = 'new' AND deleted_at IS NULL",
        ws.id,
      )?.c ?? 0);
  const suppressions = queryOne<{ c: number }>(ctx.db, "SELECT COUNT(*) as c FROM suppressions")?.c ?? 0;

  const summaryLine = `${pendingDrafts} drafts await OK · ${hotReplies} hot replies · ${openEntries} open entries · ${newSignals} new signals`;
  const nextAction =
    hotReplies > 0
      ? "Triage hot inbox replies first via gtm_inbox"
      : pendingDrafts > 0
        ? "Review and approve pending outreach drafts via gtm_outreach"
        : newSignals > 0
          ? "Promote fresh high-intent signals via gtm_signals"
          : "Source or enrich target accounts via gtm_crm / gtm_enrich";

  return okResponse("gtm_setup", op, {
    workspace: {
      id: ws.id,
      slug: ws.slug,
      name: ws.name,
      domain: ws.domain,
      sync_mode: ws.sync_mode,
      sync_url: ws.sync_url,
    },
    pipeline_slug: pipelineSlug ?? null,
    brief,
    coreModules: [...CORE_MODULES],
    modules,
    safety,
    summaryLine,
    nextAction,
    counts: {
      pendingDrafts,
      blockedDrafts,
      hotReplies,
      openEntries,
      newSignals,
      suppressions,
    },
  });
}

export function runSetupTool(ctx: EngineContext, args: JsonObject): ToolResponse {
  const op = readNonEmptyString(args, "op") ?? "status";

  if (op === "list") {
    const workspaces = queryAll<WorkspaceRow>(
      ctx.db,
      "SELECT * FROM workspaces WHERE deleted_at IS NULL ORDER BY updated_at DESC",
    );
    return okResponse("gtm_setup", op, {
      workspaces: workspaces.map((ws) => ({
        id: ws.id,
        slug: ws.slug,
        name: ws.name,
        domain: ws.domain,
        sync_mode: ws.sync_mode,
        sync_url: ws.sync_url,
        modules: parseWorkspaceModules(ws.modules_json),
        safety: parseSafetyConfig(ws.safety_json),
      })),
    });
  }

  if (op === "init") {
    const name = readNonEmptyString(args, "name") ?? "Untitled GTM Project";
    const slug = slugify(readNonEmptyString(args, "slug") ?? name);
    const domain = normalizeDomain(readString(args, "domain"));
    const presetKey = readNonEmptyString(args, "preset");
    const existing = queryOne<WorkspaceRow>(ctx.db, "SELECT * FROM workspaces WHERE slug = ? AND deleted_at IS NULL", slug);
    if (existing) {
      return okResponse("gtm_setup", op, {
        created: false,
        workspace: existing,
        modules: parseWorkspaceModules(existing.modules_json),
        safety: parseSafetyConfig(existing.safety_json),
      });
    }

    const modules: WorkspaceModulesConfig = defaultModulesConfig();
    if (presetKey && MODULE_PRESETS[presetKey]) {
      const preset = MODULE_PRESETS[presetKey];
      for (const mod of OPTIONAL_MODULES) {
        modules.enabled[mod] = preset.enabled.includes(mod);
      }
      modules.labels = { ...preset.labels };
      modules.pipelines = preset.pipelines.map((p) => ({ ...p, stages: [...p.stages] }));
    }

    const nowMs = Date.now();
    const id = readNonEmptyString(args, "id") ?? createUlid(nowMs);
    const brief = readObject(args, "brief");
    const safety = { armed: false, autoSend: false, budgetCapCents: 2500, dailySendCap: 30 };
    if (!outreachDefaultSafe(safety.armed, safety.autoSend)) {
      return errResponse("gtm_setup", op, "Safety default violated");
    }

    ctx.db
      .prepare(
        `INSERT INTO workspaces (
          id, slug, name, domain, brief_json, modules_json, safety_json, sync_mode, sync_url, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'local', ?, ?, ?)`,
      )
      .run(
        id,
        slug,
        name,
        domain,
        JSON.stringify(brief),
        JSON.stringify(modules),
        JSON.stringify(safety),
        DEFAULT_SYNC_URL,
        nowMs,
        nowMs,
      );

    const workspace = queryOne<WorkspaceRow>(ctx.db, "SELECT * FROM workspaces WHERE id = ?", id);
    return okResponse("gtm_setup", op, {
      created: true,
      workspace,
      modules,
      safety,
      coreModules: [...CORE_MODULES],
    });
  }

  if (op === "connect") {
    const requested = readNonEmptyString(args, "client") ?? "all";
    const dbPath = readNonEmptyString(args, "db");
    const targets =
      requested === "all" ? ["claude", "codex", "cursor", "antigravity", "chatgpt"] : [requested.toLowerCase()];
    return okResponse("gtm_setup", op, {
      targets: targets.map((client) => buildMcpConnectConfig(client, dbPath)),
    });
  }

  const ws = resolveWorkspace(ctx.db, args);
  if (!ws) {
    return errResponse("gtm_setup", op, "No workspace found; run gtm_setup init first");
  }

  if (op === "modules.enable" || op === "modules.disable") {
    const modName = readNonEmptyString(args, "module") ?? "";
    if (isCoreModule(modName)) {
      return errResponse("gtm_setup", op, `Core module "${modName}" is always active and cannot be toggled`);
    }
    if (!canToggleModule(modName) || !isOptionalModule(modName)) {
      return errResponse("gtm_setup", op, `Unknown optional module "${modName}"`);
    }
    const enable = op === "modules.enable";
    const modules = parseWorkspaceModules(ws.modules_json);
    const typedMod = modName as OptionalModule;
    modules.enabled[typedMod] = enable;
    const nowMs = Date.now();
    ctx.db
      .prepare("UPDATE workspaces SET modules_json = ?, updated_at = ? WHERE id = ?")
      .run(JSON.stringify(modules), nowMs, ws.id);
    recordOutboxOp(ctx, ws.id, "patch", "workspaces", ws.id, { modules_json: JSON.stringify(modules) });
    return okResponse("gtm_setup", op, {
      workspace_id: ws.id,
      module: modName,
      active: moduleActive(modName, enable),
      modules,
    });
  }

  if (op === "preset.apply") {
    const presetKey = readNonEmptyString(args, "preset") ?? "";
    const preset = MODULE_PRESETS[presetKey];
    if (!preset) {
      return errResponse("gtm_setup", op, `Unknown preset "${presetKey}"`, {
        availablePresets: Object.keys(MODULE_PRESETS),
      });
    }
    const modules = parseWorkspaceModules(ws.modules_json);
    for (const mod of OPTIONAL_MODULES) {
      modules.enabled[mod] = preset.enabled.includes(mod);
    }
    modules.labels = { ...preset.labels };
    modules.pipelines = preset.pipelines.map((p) => ({ ...p, stages: [...p.stages] }));
    const nowMs = Date.now();
    ctx.db
      .prepare("UPDATE workspaces SET modules_json = ?, updated_at = ? WHERE id = ?")
      .run(JSON.stringify(modules), nowMs, ws.id);
    recordOutboxOp(ctx, ws.id, "patch", "workspaces", ws.id, { modules_json: JSON.stringify(modules) });
    return okResponse("gtm_setup", op, {
      workspace_id: ws.id,
      preset: preset.key,
      modules,
    });
  }

  if (op === "pipeline.upsert" || op === "pipeline.set_status" || op === "pipeline.list") {
    return handlePipelineOps(ctx, ws, op, args);
  }

  if (op === "status" || op === "today") {
    return handleTodayStatus(ctx, ws, op, args);
  }

  return errResponse("gtm_setup", op, `Unsupported gtm_setup op "${op}"`);
}
