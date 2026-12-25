// spec/app/index.md, "Story: Navigate and operate the unified workspace"
import http from "node:http";
import { createEngine, createInMemoryDatabase, DEFAULT_SYNC_URL, seedDemoWorkspace } from "@autogtm/engine";
import { Effect, Layer } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { afterEach, describe, expect, it } from "vitest";
import { Machine } from "../gen/app.effect.vibe";
import { createApiHandler } from "../server/api.ts";
import { followed, view } from "../src/browse.vibe";

interface RunningServer {
  readonly server: http.Server;
  readonly url: string;
  readonly close: () => Promise<void>;
}

const servers: RunningServer[] = [];

async function startApiServer(): Promise<RunningServer> {
  const db = createInMemoryDatabase();
  seedDemoWorkspace(db);
  const engine = createEngine(db);
  const handler = createApiHandler(engine);
  const server = http.createServer((req, res) => {
    void handler(req, res).then((handled) => {
      if (!handled) {
        res.writeHead(404);
        res.end();
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const entry: RunningServer = {
    server,
    url: `http://127.0.0.1:${port}`,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      engine.close();
    },
  };
  servers.push(entry);
  return entry;
}

afterEach(async () => {
  for (const s of servers.splice(0)) {
    await s.close();
  }
});

describe("workspace state machine", () => {
  // spec/app/index.md, "Story: Navigate and operate the unified workspace"
  it("enforces transitions, module guards, project reset, disarmed approval, and corrupt state rejection", async () => {
    const appLayer = Layer.provideMerge(view, KeyValueStore.layerMemory);
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const machine = yield* Machine;
        yield* followed({ type: "open", surface: "markets" });
        const dupOpen = yield* Effect.flip(followed({ type: "open", surface: "markets" }));
        yield* followed({ type: "open", surface: "signals" });
        yield* followed({ type: "toggleModule", moduleName: "signals" });
        const afterToggle = yield* machine.get();
        const blockedSignals = yield* Effect.flip(followed({ type: "open", surface: "signals" }));
        yield* followed({ type: "selectProject", project: "northstar-ai" });
        const emptyProj = yield* Effect.flip(followed({ type: "selectProject", project: "" }));
        yield* followed({ type: "approveDraft" });
        const overApprove = yield* Effect.flip(followed({ type: "approveDraft" }));
        const finalState = yield* machine.get();
        return {
          dupOpen: dupOpen._tag,
          surfaceAfterToggle: afterToggle.surface,
          blockedSignals: blockedSignals._tag,
          emptyProj: emptyProj._tag,
          overApprove: overApprove._tag,
          finalState,
        };
      }).pipe(Effect.provide(appLayer)),
    );

    expect(result.dupOpen).toBe("Rejected");
    expect(result.surfaceAfterToggle).toBe("today");
    expect(result.blockedSignals).toBe("Rejected");
    expect(result.emptyProj).toBe("Rejected");
    expect(result.overApprove).toBe("Rejected");
    expect(result.finalState).toMatchObject({
      surface: "today",
      project: "northstar-ai",
      signalsOn: false,
      pendingApprovals: 0,
      approvedDrafts: 1,
      armed: false,
    });
  });
});

describe("in-process AutoGTM v2 API server", () => {
  // spec/app/index.md, "Story: Navigate and operate the unified workspace"
  it("serves health, workspaces, track-scoped snapshot, paginated workbook, and live tool ops over loopback", async () => {
    const api = await startApiServer();

    const healthRes = await fetch(`${api.url}/api/health`);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { ok: boolean; syncUrl: string; tools: string[] };
    expect(health.ok).toBe(true);
    expect(health.syncUrl).toBe(DEFAULT_SYNC_URL);
    expect(health.tools).toHaveLength(9);

    const wsRes = await fetch(`${api.url}/api/workspaces`);
    expect(wsRes.status).toBe(200);
    const wsPayload = (await wsRes.json()) as { ok: boolean; workspaces: { id: string; slug: string }[] };
    expect(wsPayload.ok).toBe(true);
    expect(wsPayload.workspaces.length).toBeGreaterThanOrEqual(4);

    const snapRes = await fetch(`${api.url}/api/snapshot?workspace_id=ws_alpha_compute_v2`);
    expect(snapRes.status).toBe(200);
    const snap = (await snapRes.json()) as {
      ok: boolean;
      snapshot: {
        safety: { armed: boolean };
        counts: { orgs: number };
        funnel: { orgsTotal: number; marketsActive: number };
        tracks: { slug: string; name: string }[];
        markets: { id: string; status: string }[];
      };
    };
    expect(snap.ok).toBe(true);
    expect(snap.snapshot.safety.armed).toBe(false);
    expect(snap.snapshot.counts.orgs).toBeGreaterThan(0);
    expect(snap.snapshot.funnel.orgsTotal).toBe(snap.snapshot.counts.orgs);
    expect(snap.snapshot.tracks.length).toBeGreaterThan(0);

    const firstTrackSlug = snap.snapshot.tracks[0]?.slug ?? "sales";
    const trackSnapRes = await fetch(
      `${api.url}/api/snapshot?workspace_id=ws_alpha_compute_v2&pipeline=${encodeURIComponent(firstTrackSlug)}`,
    );
    expect(trackSnapRes.status).toBe(200);
    const trackSnap = (await trackSnapRes.json()) as { ok: boolean; snapshot: { pipelineSlug: string | null } };
    expect(trackSnap.ok).toBe(true);
    expect(trackSnap.snapshot.pipelineSlug).toBe(firstTrackSlug);

    const wbRes = await fetch(`${api.url}/api/workbook?workspace_id=ws_alpha_compute_v2&page=1&limit=1`);
    expect(wbRes.status).toBe(200);
    const wb = (await wbRes.json()) as {
      ok: boolean;
      items: { org: { id: string; name: string } }[];
      total: number;
      page: number;
      limit: number;
      totalPages: number;
    };
    expect(wb.ok).toBe(true);
    expect(wb.page).toBe(1);
    expect(wb.limit).toBe(1);
    expect(wb.total).toBeGreaterThan(0);
    expect(wb.items).toHaveLength(1);
    expect(wb.totalPages).toBe(wb.total);

    const firstOrg = wb.items[0]?.org;
    if (!firstOrg) throw new Error("Expected at least one workbook org");
    const searchRes = await fetch(
      `${api.url}/api/workbook?workspace_id=ws_alpha_compute_v2&q=${encodeURIComponent(firstOrg.name.slice(0, 5))}`,
    );
    expect(searchRes.status).toBe(200);
    const searchWb = (await searchRes.json()) as { ok: boolean; items: { org: { id: string } }[] };
    expect(searchWb.ok).toBe(true);
    expect(searchWb.items.some((item) => item.org.id === firstOrg.id)).toBe(true);

    const addTrack = await fetch(`${api.url}/api/tool/gtm_setup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ op: "pipeline.upsert", name: "Enterprise Pilots", workspace_id: "ws_alpha_compute_v2" }),
    });
    expect(addTrack.status).toBe(200);

    const pauseTrack = await fetch(`${api.url}/api/tool/gtm_setup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ op: "pipeline.set_status", slug: "enterprise-pilots", status: "paused", workspace_id: "ws_alpha_compute_v2" }),
    });
    expect(pauseTrack.status).toBe(200);

    const addMarket = await fetch(`${api.url}/api/tool/gtm_markets`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        op: "segment.upsert",
        name: "Low-Fit Consumer",
        pipeline_slug: firstTrackSlug,
        status: "testing",
        workspace_id: "ws_alpha_compute_v2",
      }),
    });
    expect(addMarket.status).toBe(200);
    const addedMarketBody = (await addMarket.json()) as { data?: { segment?: { id: string } } };
    const newMarketId = addedMarketBody.data?.segment?.id;
    if (!newMarketId) throw new Error("Expected created market id");

    const ignoreMarket = await fetch(`${api.url}/api/tool/gtm_markets`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        op: "segment.set_status",
        id: newMarketId,
        status: "ignored",
        reason: "Low ACV",
        workspace_id: "ws_alpha_compute_v2",
      }),
    });
    expect(ignoreMarket.status).toBe(200);

    const blockedIgnoredDraft = await fetch(`${api.url}/api/tool/gtm_outreach`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        op: "draft.stage",
        segment_id: newMarketId,
        body: "Should be blocked for ignored market",
        workspace_id: "ws_alpha_compute_v2",
      }),
    });
    expect(blockedIgnoredDraft.status).toBe(400);

    const setStage = await fetch(`${api.url}/api/tool/gtm_crm`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        op: "entry.set_stage",
        org_id: firstOrg.id,
        pipeline_slug: firstTrackSlug,
        stage: "meeting",
        workspace_id: "ws_alpha_compute_v2",
      }),
    });
    expect(setStage.status).toBe(200);

    const badTool = await fetch(`${api.url}/api/tool/nonexistent`, { method: "POST", body: "{}" });
    expect(badTool.status).toBe(404);

    const badJson = await fetch(`${api.url}/api/tool/gtm_setup`, { method: "POST", body: "{bad" });
    expect(badJson.status).toBe(400);

    const modToggle = await fetch(`${api.url}/api/tool/gtm_setup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ op: "modules.disable", module: "content", workspace_id: "ws_alpha_compute_v2" }),
    });
    expect(modToggle.status).toBe(200);

    const approveClean = await fetch(`${api.url}/api/tool/gtm_outreach`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ op: "draft.approve", id: "drf_helix_clean", approved_by: "alice@alphacompute", workspace_id: "ws_alpha_compute_v2" }),
    });
    expect(approveClean.status).toBe(200);

    const editBlocked = await fetch(`${api.url}/api/tool/gtm_outreach`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        op: "draft.edit",
        id: "drf_helix_claims_blocked",
        subject: "Dedicated H200 security architecture for Helix",
        body: "David — single-tenant H200 clusters with isolated VLANs and hardware attestation (S1).",
        workspace_id: "ws_alpha_compute_v2",
      }),
    });
    expect(editBlocked.status).toBe(200);

    const afterSnapRes = await fetch(`${api.url}/api/snapshot?workspace_id=ws_alpha_compute_v2`);
    const afterSnap = (await afterSnapRes.json()) as {
      ok: boolean;
      snapshot: {
        modules: { enabled: { content: boolean } };
        funnel: { marketsIgnored: number };
        tracks: { slug: string; status: string }[];
        drafts: { id: string; status: string; approval_token_sig: string | null }[];
      };
    };
    expect(afterSnap.ok).toBe(true);
    expect(afterSnap.snapshot.modules.enabled.content).toBe(false);
    expect(afterSnap.snapshot.funnel.marketsIgnored).toBeGreaterThanOrEqual(1);
    expect(afterSnap.snapshot.tracks.find((t) => t.slug === "enterprise-pilots")?.status).toBe("paused");
    const approvedRow = afterSnap.snapshot.drafts.find((d) => d.id === "drf_helix_clean");
    expect(approvedRow?.status).toBe("approved");
    expect(approvedRow?.approval_token_sig).toBeTruthy();
    const editedRow = afterSnap.snapshot.drafts.find((d) => d.id === "drf_helix_claims_blocked");
    expect(editedRow?.status).toBe("pending_approval");
  });
});
