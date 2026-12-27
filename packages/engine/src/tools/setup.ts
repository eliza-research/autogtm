// spec/engine/index.md, "Story: Configure composable project modules"
import { homedir } from "node:os";
import { join } from "node:path";
import { canToggleModule, isCoreModule, isOptionalModule, moduleActive, outreachDefaultSafe } from "../../gen/engine.ts";
import { normalizeDomain, parseJsonObject, readNonEmptyString, readObject, readString, readStringArray, slugify } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { normalizeSyncUrl } from "../core/safety.ts";
import { CORE_MODULES, DEFAULT_SYNC_URL, MODULE_PRESETS, OPTIONAL_MODULES } from "../core/types.ts";
import type { OptionalModule, PipelineDefinition, PipelineStatus, ToolResponse, WorkspaceModulesConfig, WorkspaceRow } from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { defaultModulesConfig, parseSafetyConfig, parseWorkspaceModules, queryAll, queryOne } from "../db/database.ts";
import { bootstrapHomouWorkspace, buildDualMcpConnectTargets, getHomouStatus } from "../homou/launcher.ts";
import { saveEncryptedSecret } from "../sync/secrets.ts";
import type { EngineContext } from "./context.ts";
import { errResponse, okResponse, recordOutboxOp, resolveHomouBridge, resolveWorkspace } from "./context.ts";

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

async function handleTodayStatus(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject): Promise<ToolResponse> {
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
  const linkedEntries =
    queryOne<{ c: number }>(
      ctx.db,
      "SELECT COUNT(*) as c FROM entity_links WHERE workspace_id = ? AND local_kind = 'entry'",
      ws.id,
    )?.c ?? 0;
  const hotReplies =
    queryOne<{ c: number }>(
      ctx.db,
      "SELECT COUNT(*) as c FROM entity_links WHERE workspace_id = ? AND local_kind = 'thread_message' AND metadata_json LIKE '%\"thread_status\":\"hot\"%'",
      ws.id,
    )?.c ?? 0;
  const suppressions = queryOne<{ c: number }>(ctx.db, "SELECT COUNT(*) as c FROM suppressions")?.c ?? 0;

  let homouConnected = false;
  let homouToday: unknown = null;
  const bridge = resolveHomouBridge(ctx, ws, args);
  if (bridge) {
    const liveToday = await bridge.getToday();
    if (liveToday.ok) {
      homouConnected = true;
      homouToday = liveToday.data ?? null;
    }
  }

  const summaryLine = `${pendingDrafts} drafts await OK · ${hotReplies} hot replies · ${linkedEntries} tracked deals · ${newSignals} new signals`;
  const nextAction =
    hotReplies > 0
      ? "Triage hot inbox replies first via gtm_inbox / homou_inbox"
      : pendingDrafts > 0
        ? "Review and approve pending outreach drafts via gtm_outreach / homou_approvals"
        : newSignals > 0
          ? "Promote fresh high-intent signals via gtm_signals"
          : "Source or enrich target accounts via gtm_crm / gtm_enrich";

  return okResponse("gtm_setup", op, {
    workspace: {
      id: ws.id,
      slug: ws.slug,
      name: ws.name,
      domain: ws.domain,
      homou_url: ws.homou_url,
      homou_project_id: ws.homou_project_id,
      homou_profile_dir: ws.homou_profile_dir,
      sync_mode: ws.sync_mode,
      sync_url: ws.sync_url,
    },
    pipeline_slug: pipelineSlug ?? null,
    brief,
    coreModules: [...CORE_MODULES],
    modules,
    safety,
    homou: {
      configured: bridge !== null,
      connected: homouConnected,
      today: homouToday,
    },
    summaryLine,
    nextAction,
    counts: {
      pendingDrafts,
      blockedDrafts,
      hotReplies,
      linkedEntries,
      newSignals,
      suppressions,
    },
  });
}

function ensureWorkspaceForBootstrap(ctx: EngineContext, args: JsonObject): WorkspaceRow | undefined {
  const existing = resolveWorkspace(ctx.db, args);
  if (existing) {
    return existing;
  }
  const rawRef =
    readNonEmptyString(args, "workspace_id") ??
    readNonEmptyString(args, "slug") ??
    readNonEmptyString(args, "project_name") ??
    readNonEmptyString(args, "name");
  if (!rawRef) {
    return undefined;
  }
  const slug = slugify(rawRef);
  const name = readNonEmptyString(args, "project_name") ?? readNonEmptyString(args, "name") ?? rawRef;
  const presetKey = readNonEmptyString(args, "preset") ?? "product";
  const modules: WorkspaceModulesConfig = defaultModulesConfig();
  const preset = MODULE_PRESETS[presetKey];
  if (preset) {
    for (const mod of OPTIONAL_MODULES) {
      modules.enabled[mod] = preset.enabled.includes(mod);
    }
    modules.labels = { ...preset.labels };
    modules.pipelines = preset.pipelines.map((p) => ({ ...p, stages: [...p.stages] }));
  }
  modules.enabled.sync = true;
  const nowMs = Date.now();
  const id = createUlid(nowMs);
  const safety = { armed: false, autoSend: false, budgetCapCents: 2500, dailySendCap: 30 };
  if (!outreachDefaultSafe(safety.armed, safety.autoSend)) {
    return undefined;
  }
  const homouUrl = readNonEmptyString(args, "homou_url") ?? readNonEmptyString(args, "url") ?? null;
  const syncUrl = normalizeSyncUrl(readString(args, "sync_url") ?? process.env["AUTOGTM_SYNC_URL"]);
  const homouProfileDir = readNonEmptyString(args, "homou_profile_dir") ?? join(homedir(), ".homou", "profiles", slug);
  ctx.db
    .prepare(
      `INSERT INTO workspaces (
        id, slug, name, domain, homou_url, homou_profile_dir, homou_token_ref,
        brief_json, modules_json, safety_json, sync_mode, sync_url, created_at, updated_at
      ) VALUES (?, ?, ?, NULL, ?, ?, NULL, '{}', ?, ?, 'cloud_e2e', ?, ?, ?)`,
    )
    .run(id, slug, name, homouUrl, homouProfileDir, JSON.stringify(modules), JSON.stringify(safety), syncUrl, nowMs, nowMs);
  return queryOne<WorkspaceRow>(ctx.db, "SELECT * FROM workspaces WHERE id = ?", id);
}

export async function runSetupTool(ctx: EngineContext, args: JsonObject): Promise<ToolResponse> {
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
        homou_url: ws.homou_url,
        homou_project_id: ws.homou_project_id,
        homou_profile_dir: ws.homou_profile_dir,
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

    const homouUrl = readNonEmptyString(args, "homou_url") ?? null;
    const homouProfileDir = readNonEmptyString(args, "homou_profile_dir") ?? join(homedir(), ".homou", "profiles", slug);
    const homouToken = readNonEmptyString(args, "homou_token");
    const homouTokenRef = homouToken ? `homou:${id}` : null;
    if (homouToken && homouTokenRef) {
      saveEncryptedSecret(homouTokenRef, homouToken, ctx.secretsPath);
    }

    ctx.db
      .prepare(
        `INSERT INTO workspaces (
          id, slug, name, domain, homou_url, homou_profile_dir, homou_token_ref,
          brief_json, modules_json, safety_json, sync_mode, sync_url, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'local', ?, ?, ?)`,
      )
      .run(
        id,
        slug,
        name,
        domain,
        homouUrl,
        homouProfileDir,
        homouTokenRef,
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
    const homouUrl = readNonEmptyString(args, "homou_url");
    const syncUrl = readNonEmptyString(args, "sync_url");
    return okResponse("gtm_setup", op, {
      targets: buildDualMcpConnectTargets(requested, dbPath, homouUrl, syncUrl),
    });
  }

  if (op === "homou.status") {
    const wsOpt = resolveWorkspace(ctx.db, args);
    const homouUrl = readNonEmptyString(args, "homou_url") ?? readNonEmptyString(args, "url") ?? wsOpt?.homou_url ?? undefined;
    const homouDir = readNonEmptyString(args, "homou_dir");
    const status = await getHomouStatus({
      ...(homouUrl ? { homouUrl } : {}),
      ...(homouDir ? { homouDir } : {}),
      fetchImpl: ctx.fetchImpl,
    });
    return okResponse("gtm_setup", op, { ...status });
  }

  if (op === "homou.bootstrap") {
    const bootWs = ensureWorkspaceForBootstrap(ctx, args);
    if (!bootWs) {
      return errResponse("gtm_setup", op, "No workspace found; pass --workspace-id <slug> or run gtm_setup init first");
    }
    const homouUrl = readNonEmptyString(args, "homou_url") ?? readNonEmptyString(args, "url");
    const syncUrl = readNonEmptyString(args, "sync_url");
    const homouToken = readNonEmptyString(args, "homou_token") ?? readNonEmptyString(args, "token");
    const tokenName = readNonEmptyString(args, "token_name");
    const client = readNonEmptyString(args, "client");
    const dbPath = readNonEmptyString(args, "db");
    const result = await bootstrapHomouWorkspace(ctx, bootWs, {
      ...(homouUrl ? { homouUrl } : {}),
      ...(syncUrl ? { syncUrl } : {}),
      ...(homouToken ? { homouToken } : {}),
      ...(tokenName ? { tokenName } : {}),
      ...(client ? { client } : {}),
      ...(dbPath ? { dbPath } : {}),
    });
    if (!result.ok) {
      return errResponse("gtm_setup", op, result.error);
    }
    return okResponse("gtm_setup", op, { ...result.report });
  }

  const ws = resolveWorkspace(ctx.db, args);
  if (!ws) {
    return errResponse("gtm_setup", op, "No workspace found; run gtm_setup init first");
  }

  if (op === "homou.connect") {
    const homouUrl = readNonEmptyString(args, "homou_url") ?? readNonEmptyString(args, "url") ?? ws.homou_url ?? "http://127.0.0.1:4747";
    const homouProfileDir = readNonEmptyString(args, "homou_profile_dir") ?? ws.homou_profile_dir ?? join(homedir(), ".homou", "profiles", ws.slug);
    const homouToken = readNonEmptyString(args, "homou_token") ?? readNonEmptyString(args, "token");
    const homouTokenRef = homouToken ? `homou:${ws.id}` : ws.homou_token_ref;
    if (homouToken && homouTokenRef) {
      saveEncryptedSecret(homouTokenRef, homouToken, ctx.secretsPath);
    }
    const nowMs = Date.now();
    ctx.db
      .prepare("UPDATE workspaces SET homou_url = ?, homou_profile_dir = ?, homou_token_ref = ?, updated_at = ? WHERE id = ?")
      .run(homouUrl, homouProfileDir, homouTokenRef, nowMs, ws.id);
    const updated = queryOne<WorkspaceRow>(ctx.db, "SELECT * FROM workspaces WHERE id = ?", ws.id);
    const bridge = updated ? resolveHomouBridge(ctx, updated) : null;
    const ping = bridge ? await bridge.ping() : { ok: false, status: 0 };
    return okResponse("gtm_setup", op, {
      workspace_id: ws.id,
      homou_url: homouUrl,
      homou_profile_dir: homouProfileDir,
      has_token: Boolean(homouTokenRef),
      reachable: ping.ok,
    });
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
