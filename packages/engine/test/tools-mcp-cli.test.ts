// spec/engine/index.md, "Story: Configure composable project modules"
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CANONICAL_TABLES,
  createEngine,
  createInMemoryDatabase,
  executeTool,
  formatCliHelp,
  formatNounHelp,
  handleMcpRequest,
  runCli,
  seedDemoWorkspace,
  TOOL_DEFINITIONS,
} from "../src/index.ts";

describe("Story: Configure composable project modules", () => {
  it("creates exact 13 canonical tables + fts_entities and seeds idempotent multi-project demo data", () => {
    const db = createInMemoryDatabase();
    const engine = createEngine(db);
    try {
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'fts_entities_%'")
        .all() as Array<{ name: string }>;
      const names = tables.map((t) => t.name);
      for (const expected of CANONICAL_TABLES) {
        expect(names).toContain(expected);
      }
      expect(names).toContain("fts_entities");

      const firstSeed = seedDemoWorkspace(db);
      expect(firstSeed.seeded).toBe(true);
      expect(firstSeed.workspaceIds).toHaveLength(4);

      const secondSeed = seedDemoWorkspace(db);
      expect(secondSeed.seeded).toBe(false);

      const snapshot = engine.getDashboardSnapshot("alpha-compute");
      expect(snapshot).not.toBeNull();
      expect(snapshot?.workspace.name).toBe("Alpha Compute");
      expect(snapshot?.counts.blockedDrafts).toBe(1);
      expect(snapshot?.counts.pendingDrafts).toBe(1);
      expect(snapshot?.counts.suppressions).toBeGreaterThanOrEqual(1);
      expect(snapshot?.counts.activeLeases).toBeGreaterThanOrEqual(1);
      expect(snapshot?.funnel.marketsActive).toBe(2);
      expect(snapshot?.funnel.marketsTesting).toBe(1);
      expect(snapshot?.funnel.marketsIgnored).toBe(1);
      expect(snapshot?.funnel.orgsTotal).toBe(4);
      expect(snapshot?.funnel.contactsReady).toBe(2);
      expect(snapshot?.funnel.contactsHeld).toBe(1);
      expect(snapshot?.tracks.length).toBeGreaterThanOrEqual(3);
      expect(snapshot?.readinessBreakdown.holdCodeCounts["verify_email"]).toBe(1);
      expect(snapshot?.enrichmentSummary.freeRuns).toBe(2);
      expect(snapshot?.enrichmentSummary.paidRuns).toBe(1);
      expect(snapshot?.enrichmentSummary.costCents).toBe(12);
      expect(snapshot?.markets.find((m) => m.id === "seg_alpha_robotics")?.orgsCount).toBe(1);
      expect(snapshot?.deadlines.length).toBeGreaterThanOrEqual(1);

      const gpuSnap = engine.getDashboardSnapshot("alpha-compute", "gpu-sales");
      expect(gpuSnap?.pipelineSlug).toBe("gpu-sales");
      expect(gpuSnap?.funnel.orgsTotal).toBe(2);
      expect(gpuSnap?.funnel.draftsPending).toBe(1);
    } finally {
      engine.close();
    }
  });

  it("queries paginated SQL+FTS5 workbook, filters by track/readiness/stage, and updates entry stages", async () => {
    const db = createInMemoryDatabase();
    const engine = createEngine(db);
    try {
      seedDemoWorkspace(db);

      const allPage = engine.queryWorkbook({ workspaceId: "alpha-compute", page: 1, limit: 2 });
      expect(allPage.total).toBe(4);
      expect(allPage.totalPages).toBe(2);
      expect(allPage.items).toHaveLength(2);

      const helixPage = engine.queryWorkbook({
        workspaceId: "alpha-compute",
        pipelineSlug: "gpu-sales",
        readiness: "ready",
        q: "Helix",
      });
      expect(helixPage.total).toBe(1);
      expect(helixPage.items[0]?.org.name).toBe("Helix Robotics AI");
      expect(helixPage.items[0]?.pipelines.map((p) => p.pipelineSlug)).toContain("gpu-sales");
      expect(helixPage.items[0]?.pipelines.map((p) => p.pipelineSlug)).toContain("capital");
      expect(helixPage.items[0]?.leaseOwner).toBe("alice@alphacompute");

      const stageRes = await engine.crm({
        op: "entry.set_stage",
        workspace_id: "alpha-compute",
        org_id: "org_helix_ai",
        pipeline_slug: "gpu-sales",
        stage: "meeting",
      });
      expect(stageRes.ok).toBe(true);
      expect((stageRes.data?.["entry"] as { stage: string }).stage).toBe("meeting");

      const meetingPage = await engine.crm({
        op: "workbook.query",
        workspace_id: "alpha-compute",
        pipeline_slug: "gpu-sales",
        stage: "meeting",
      });
      expect(meetingPage.ok).toBe(true);
      expect(meetingPage.data?.["total"]).toBe(1);

      const segDefault = await engine.markets({ op: "segment.list", workspace_id: "alpha-compute" });
      expect(segDefault.data?.["ignoredCount"]).toBe(1);
      expect((segDefault.data?.["segments"] as Array<{ status: string }>).every((s) => s.status !== "ignored")).toBe(
        true,
      );

      const segAll = await engine.markets({
        op: "segment.list",
        workspace_id: "alpha-compute",
        include_ignored: true,
      });
      expect((segAll.data?.["segments"] as Array<{ status: string }>).some((s) => s.status === "ignored")).toBe(true);
    } finally {
      engine.close();
    }
  });

  it("executes all 9 orthogonal tools including signals, content, FTS5 search, and MCP JSON-RPC roundtrip", async () => {
    const db = createInMemoryDatabase();
    const engine = createEngine(db);
    try {
      seedDemoWorkspace(db);

      const todayRes = await executeTool(engine, "gtm_setup", { op: "today", workspace_id: "alpha-compute" });
      expect(todayRes.ok).toBe(true);
      expect(String(todayRes.data?.["summaryLine"])).toContain("drafts await OK");

      const connectRes = await engine.setup({ op: "connect", client: "all" });
      expect(connectRes.ok).toBe(true);
      expect((connectRes.data?.["targets"] as unknown[]).length).toBe(5);

      const segRes = await engine.markets({
        op: "segment.upsert",
        workspace_id: "alpha-compute",
        name: "Sovereign Cloud Operators",
        demand_score: 88,
      });
      expect(segRes.ok).toBe(true);

      const demandRes = await engine.markets({
        op: "demand.record",
        workspace_id: "alpha-compute",
        slug: "sovereign-cloud-operators",
        aeo_score: 79,
        verdict: "validated",
      });
      expect(demandRes.ok).toBe(true);

      const importRes = await engine.crm({
        op: "import.json",
        workspace_id: "alpha-compute",
        items: [
          {
            org_name: "Kestrel Compute",
            domain: "kestrel.compute",
            contact_name: "Nora Lin",
            email: "nora@kestrel.compute",
            pipeline_slug: "gpu-sales",
            stage: "qualified",
          },
        ],
      });
      expect(importRes.ok).toBe(true);
      expect(importRes.data?.["orgsCreated"]).toBe(1);

      const searchRes = await engine.crm({ op: "search", workspace_id: "alpha-compute", query: "Kestrel" });
      expect(searchRes.ok).toBe(true);
      expect((searchRes.data?.["hits"] as unknown[]).length).toBeGreaterThanOrEqual(1);

      const sigRes = await engine.signals({
        op: "record",
        workspace_id: "alpha-compute",
        summary: "Kestrel announced 256-GPU training cluster expansion",
        source_adapter: "hn_watch",
        external_id: "hn-9901",
      });
      expect(sigRes.ok).toBe(true);
      const signalId = (sigRes.data?.["signal"] as { id: string }).id;

      const stageFromSig = await engine.signals({
        op: "stage_draft",
        workspace_id: "alpha-compute",
        signal_id: signalId,
      });
      expect(stageFromSig.ok).toBe(true);

      const contentRes = await engine.content({
        op: "upsert",
        workspace_id: "alpha-compute",
        platform: "x",
        body_md: "We are FEDRAMP certified!",
      });
      expect(contentRes.ok).toBe(true);
      expect((contentRes.data?.["item"] as { lint_status: string }).lint_status).toBe("blocked");

      const promoteRes = await engine.content({
        op: "engager.promote",
        workspace_id: "alpha-compute",
        handle: "@gpu_architect",
        content_id: "cnt_post_mon",
      });
      expect(promoteRes.ok).toBe(true);

      const initResp = await handleMcpRequest(engine, { id: 1, method: "initialize" });
      expect(initResp?.result?.["protocolVersion"]).toBe("2024-11-05");

      const listResp = await handleMcpRequest(engine, { id: 2, method: "tools/list" });
      const mcpTools = listResp?.result?.["tools"] as Array<{ name: string }>;
      expect(mcpTools).toHaveLength(TOOL_DEFINITIONS.length);
      expect(mcpTools).toHaveLength(9);

      const callResp = await handleMcpRequest(engine, {
        id: 3,
        method: "tools/call",
        params: { name: "gtm_setup", arguments: { op: "list" } },
      });
      expect(callResp?.result?.["isError"]).toBe(false);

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

  it("dispatches CLI commands against a temp SQLite database and reports errors cleanly", async () => {
    const dir = mkdtempSync(join(tmpdir(), "autogtm-engine-cli-"));
    const dbPath = join(dir, "test.sqlite");
    try {
      expect(formatCliHelp()).toContain("9 Orthogonal Domain Nouns");
      expect(formatNounHelp("markets")).toContain("segment.set_status");
      const helpRes = await runCli(["--help"], { stdout: () => {}, stderr: () => {} });
      expect(helpRes.exitCode).toBe(0);

      const nounHelpRes = await runCli(["setup", "--help"], { stdout: () => {}, stderr: () => {} });
      expect(nounHelpRes.exitCode).toBe(0);
      expect(nounHelpRes.output).toContain("pipeline.upsert");

      const seedRes = await runCli(["seed-demo", "--db", dbPath], { stdout: () => {}, stderr: () => {} });
      expect(seedRes.exitCode).toBe(0);

      const todayRes = await runCli(["setup", "today", "--workspace-id", "alpha-compute", "--db", dbPath], {
        stdout: () => {},
        stderr: () => {},
      });
      expect(todayRes.exitCode).toBe(0);
      expect(todayRes.output).toContain("Alpha Compute");

      const badCmd = await runCli(["nonexistent", "--db", dbPath], { stdout: () => {}, stderr: () => {} });
      expect(badCmd.exitCode).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
