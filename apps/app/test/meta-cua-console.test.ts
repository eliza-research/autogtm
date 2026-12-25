import { execFile, execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  defaultEngineMainPath,
  sharedNodeCompileCacheDir,
  startConsoleBridgeServer,
  type ConsoleHttpServer,
} from "../server/console-bridge.ts";
import { readCuaSkillFiles, readMetaCuaSnapshot } from "../server/meta-cua-reader.ts";
import { createApi } from "../src/console/api.ts";
import { inboxItems } from "../src/console/messages.ts";
import {
  type MetaCuaSnapshot,
  type MetaHandoffLinkResponse,
  type MetaTriageMutationResponse,
  type ProductDetail,
} from "../src/console/types.ts";

const PRODUCT = "commons-v1-nyc-sf";

function seedMetaCuaLedger(dbPath: string, cacheDir: string): void {
  const registerUrl = pathToFileURL(createRequire(import.meta.url).resolve("vibelang/register")).href;
  const engineSrcDir = dirname(defaultEngineMainPath());
  const engineUrl = pathToFileURL(join(engineSrcDir, "engine.vibe")).href;
  const metaUrl = pathToFileURL(join(engineSrcDir, "meta-network.vibe")).href;
  const handoffUrl = pathToFileURL(join(engineSrcDir, "cua-handoff.vibe")).href;
  const syncUrl = pathToFileURL(join(engineSrcDir, "network-sync.vibe")).href;
  const cuaUrl = pathToFileURL(join(engineSrcDir, "cua-runner.vibe")).href;
  const script = `
    const { Workspace } = await import(${JSON.stringify(engineUrl)});
    const { metaNetworkCommand } = await import(${JSON.stringify(metaUrl)});
    const { networkSync } = await import(${JSON.stringify(syncUrl)});
    const { cuaHandoffCommand } = await import(${JSON.stringify(handoffUrl)});
    const { cuaRunnerCommand } = await import(${JSON.stringify(cuaUrl)});
    const [dbPath] = process.argv.slice(1);
    const NOW = Date.UTC(2026, 11, 20, 18, 0, 0);
    const workspace = new Workspace(dbPath, true);
    try {
      workspace.startClock(NOW);
      workspace.create({
        brief: {
          id: ${JSON.stringify(PRODUCT)},
          name: "The Commons — Open 4-Door Launch (NYC + SF)",
          url: "https://commons.example/join",
          description: "Open 4-door adult (18+) real-life social network in NYC and SF with zero invite wall.",
          audience: "Adults (18+) in NYC and SF",
          goals: ["Drive open 18+ signups across all 4 doors"],
          markets: ["New York City (NYC)", "San Francisco (SF)"],
          channels: ["x", "instagram", "tiktok", "linkedin", "reddit", "events"],
          evidence: ["https://commons.example/join", "https://friends.example/join", "https://dates.example/join", "https://careers.example/join"],
          exclusions: ["Minors (under 18)", "Unapproved automated outbound sends"],
        },
        limits: { turns: 40, sends: 0, perTask: 0, daily: 0, monthly: 0, armed: false },
      });
      for (const channel of ["x", "instagram", "reddit", "events"]) {
        workspace.run(${JSON.stringify(PRODUCT)}, "account", {
          id: "acc-" + channel,
          channel,
          sender: "commons-" + channel,
          dailyCap: 10,
          warmupDay: 14,
          risk: 0,
          linkFree: false,
          suspended: false,
        });
      }
      for (const id of ["acc-old-x", "acc-x-old"]) {
        workspace.run(${JSON.stringify(PRODUCT)}, "account", {
          id, channel: "x", sender: "commons-" + id, dailyCap: 10, warmupDay: 14, risk: 0, linkFree: false, suspended: true,
        });
      }
      const cua = (input) => cuaRunnerCommand(workspace, ${JSON.stringify(PRODUCT)}, input);
      const reserveCua = (id, channel, target, plan) => {
        const { fingerprint } = workspace.run(${JSON.stringify(PRODUCT)}, "draft", {
          id, accountId: "acc-" + channel, channel, kind: "post", target, body: "Open house note " + id,
          source: "https://commons.example/join", campaign: "commons-v1-ntwrk-nyc-sf",
          review: "Reviewed by Robin", rights: "Original content",
        });
        workspace.run(${JSON.stringify(PRODUCT)}, "approve", { id, fingerprint, reviewer: "robin-operator" });
        cua({ op: "plan", actionId: id, fingerprint, dryRun: false, ...plan });
        return { op: "outcome", actionId: id, fingerprint, reviewer: "robin-operator", ...plan };
      };
      const web = (channel) => ({ surface: "browser", observedAccounts: ["commons-" + channel] });
      cua({ ...reserveCua("x-post", "x", "public", web("x")), state: "completed",
        postUrl: "https://x.com/commons_new/status/1900000000000000101" });
      workspace.run(${JSON.stringify(PRODUCT)}, "advance", { milliseconds: 601000 });
      cua({ ...reserveCua("x-native", "x", "public", { surface: "mac-app", nativeApp: "X" }), state: "completed",
        receipt: "x:post:1900000000000000102" });
      cua({ ...reserveCua("rd-held", "reddit", "public", web("reddit")), state: "paused_dialog",
        reason: "Dialog showed 212-555-0144" });
      reserveCua("event-www", "events", "https://www.partiful.com/e/nycNight99", web("events"));
      metaNetworkCommand(workspace, ${JSON.stringify(PRODUCT)}, {
        op: "triage-ingest",
        items: [
          {
            externalId: "x-mention-101",
            platform: "x",
            sourceType: "api",
            eventKind: "mention",
            authorRef: "@curious_nyc",
            text: "Looks great! Where do I join in NYC?",
            threadUrl: "https://x.com/curious_nyc/status/1900000000000000101",
            city: "nyc",
            door: "ntwrk",
            campaignId: "commons-v1-ntwrk-nyc-sf",
            observedAt: NOW - 60000,
          },
          {
            externalId: "rd-pii-202",
            platform: "reddit",
            sourceType: "cua_observation",
            eventKind: "reply",
            authorRef: "u/privacy_user",
            text: "How do I join? Reach me at leak@example.org or 212-555-0144.",
            city: "nyc",
            door: "career",
            campaignId: "commons-v1-career-nyc-sf",
            observedAt: NOW - 50000,
          },
          {
            externalId: "ig-dm-stop-303",
            platform: "instagram",
            sourceType: "cua_observation",
            eventKind: "dm",
            authorRef: "@optout_sf",
            text: "STOP please remove me",
            city: "sf",
            door: "friendship",
            campaignId: "commons-v1-friendship-nyc-sf",
            observedAt: NOW - 40000,
          },
          {
            externalId: "tt-minor-404",
            platform: "tiktok",
            sourceType: "cua_observation",
            eventKind: "comment",
            authorRef: "@teen_user",
            text: "I am 16 in high school, can I join?",
            city: "nyc",
            door: "friendship",
            campaignId: "commons-v1-friendship-nyc-sf",
            observedAt: NOW - 30000,
          },
          {
            externalId: "x-decline-505",
            platform: "x",
            sourceType: "api",
            eventKind: "reply",
            authorRef: "@polite_pass",
            text: "No thanks, not interested.",
            city: "sf",
            door: "love",
            campaignId: "commons-v1-love-nyc-sf",
            observedAt: NOW - 20000,
          },
        ],
      });
      await networkSync(workspace, ${JSON.stringify(PRODUCT)}, {
        op: "supply-deficits",
        payload: {
          ok: true,
          kFloor: 5,
          generatedAt: new Date(NOW).toISOString(),
          deficits: [
            {
              city: "New York",
              appId: "friendship",
              desireLane: "ideal_friends",
              activeAdults: 18,
              waitingAdults: 9,
              openTicketCount: 6,
              deficitScore: 76,
              priority: "high",
              topTags: ["run-club", "supper-club"],
            },
          ],
          supplyGapSignals: [],
        },
      });
      const posted = workspace.run(${JSON.stringify(PRODUCT)}, "draft", {
        id: "ig-posted", accountId: "acc-instagram", channel: "instagram", kind: "post", target: "public", body: "Open house on Friday.",
        source: "https://commons.example/join", campaign: "commons-v1-ntwrk-nyc-sf", review: "Reviewed", rights: "Original",
      });
      workspace.run(${JSON.stringify(PRODUCT)}, "approve", { id: "ig-posted", fingerprint: posted.fingerprint, reviewer: "Operator" });
      cuaHandoffCommand(workspace, ${JSON.stringify(PRODUCT)}, { id: "ig-posted", fingerprint: posted.fingerprint });
      cuaHandoffCommand(workspace, ${JSON.stringify(PRODUCT)}, {
        op: "record", id: "ig-posted", fingerprint: posted.fingerprint, postUrl: "https://www.instagram.com/p/C8abcDEF/", reviewer: "Operator",
      });
      metaNetworkCommand(workspace, ${JSON.stringify(PRODUCT)}, {
        op: "scout-plan",
        source: "single-player",
        singlePlayerIntent: {
          consentRecorded: true,
          adultConfirmed: true,
          city: "nyc",
          door: "friendship",
          interestTags: ["run-club", "indie-film"],
          campaignId: "commons-v1-friendship-nyc-sf",
        },
      });
    } finally {
      workspace.close();
    }
  `;
  execFileSync(process.execPath, ["--import", registerUrl, "--input-type=module", "-e", script, dbPath], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, NODE_COMPILE_CACHE: cacheDir },
  });
}

async function ingestRepeatAuthorMessage(dbPath: string, cacheDir: string, authorRef: string) {
  const registerUrl = pathToFileURL(createRequire(import.meta.url).resolve("vibelang/register")).href;
  const input = {
    op: "triage-ingest",
    items: [{
      externalId: "rd-repeat-after-stop",
      platform: "reddit",
      sourceType: "cua_observation",
      eventKind: "reply",
      authorRef,
      text: "Actually send me the join link again!",
      city: "nyc",
      door: "career",
      campaignId: "commons-v1-career-nyc-sf",
      observedAt: Date.UTC(2026, 11, 20, 19, 0, 0),
    }],
  };
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ["--import", registerUrl, defaultEngineMainPath(), "--db", dbPath, "meta-network", PRODUCT, JSON.stringify(input)],
    { encoding: "utf8", env: { ...process.env, NODE_COMPILE_CACHE: cacheDir } },
  );
  return JSON.parse(stdout) as { blockedSuppressed: number; pendingApproval: number };
}

function sendRawHostRequest(origin: string, path: string, hostHeader: string): Promise<number> {
  const url = new URL(origin + path);
  return new Promise((resolveStatus, reject) => {
    const req = httpRequest(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname,
        method: "GET",
        headers: { Host: hostHeader },
      },
      (res) => {
        res.resume();
        res.on("end", () => resolveStatus(res.statusCode ?? 0));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

describe("Meta & CUA operator console server endpoints", () => {
  let tempDir = "";
  let dbPath = "";
  let cacheDir = "";
  let server: ConsoleHttpServer | undefined;
  let unnamed: ConsoleHttpServer | undefined;

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "autogtm-meta-cua-console-"));
    dbPath = join(tempDir, "meta-console.sqlite");
    cacheDir = sharedNodeCompileCacheDir();
    seedMetaCuaLedger(dbPath, cacheDir);
    chmodSync(dbPath, 0o600);
    server = await startConsoleBridgeServer({ dbPath, port: 0, operator: "robin-operator" });
  }, 120_000);

  afterAll(async () => {
    await server?.close();
    await unnamed?.close();
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  });

  // spec/app/index.md, "Story: Browse the workspace"
  it("returns Meta triage counts, zero PII, all 6 CUA skills with isolated profiles, deficits, and scout runs", async () => {
    if (!server) throw new Error("Server not started");
    const response = await fetch(`${server.origin}/api/console/products/${PRODUCT}/meta`);
    expect(response.status).toBe(200);
    const snapshot = (await response.json()) as MetaCuaSnapshot;

    expect(snapshot.autoSend).toBe(false);
    expect(snapshot.zeroPiiVerified).toBe(true);
    expect(snapshot.triageCounts).toEqual({
      total: 5,
      pendingApproval: 2,
      approved: 0,
      dismissed: 0,
      blockedSuppressed: 1,
      blockedMinor: 1,
      noReplyNeeded: 1,
    });

    const serialized = JSON.stringify(snapshot);
    expect(serialized).not.toContain("leak@example.org");
    expect(serialized).not.toContain("212-555-0144");
    expect(serialized).not.toContain("@curious_nyc");
    expect(snapshot.triageItems.map((item) => item.redactedSnippet)).toEqual(["", "", "", "", ""]);
    expect(serialized).not.toContain("curious_nyc");
    expect(snapshot.triageItems.find((item) => item.externalId === "x-mention-101")?.threadUrl)
      .toBe("https://x.com/i/web/status/1900000000000000101");
    expect(Object.fromEntries(snapshot.cuaOutcomes.map((run) => [run.actionId, run.evidence]))).toEqual({
      "x-post": "https://x.com/commons_new/status/1900000000000000101",
      "x-native": "x:post:1900000000000000102",
      "rd-held": "paused_dialog: Dialog showed [redacted-phone]",
    });
    expect(snapshot.skills.find((skill) => skill.platform === "partiful")).toMatchObject({ hourlyUsed: 1, dailyUsed: 1 });

    expect(snapshot.skills.map((skill) => skill.platform)).toEqual([
      "x",
      "instagram",
      "tiktok",
      "linkedin",
      "partiful",
      "reddit",
    ]);
    const unavailable = readMetaCuaSnapshot(dbPath, PRODUCT, { engineProfiles: null });
    expect(unavailable.profileIsolation.boundCount).toBe(0);
    expect(unavailable.skills.some(skill => skill.browserProfile.status === "bound")).toBe(false);

    expect(snapshot.profileIsolation.source).toBe("engine");
    expect(snapshot.profileIsolation.profileRoot.endsWith(".profiles")).toBe(true);
    expect(snapshot.profileIsolation.boundCount).toBe(4);
    expect(snapshot.profileIsolation.missingPlatforms).toEqual(["tiktok", "linkedin"]);
    for (const skill of snapshot.skills) {
      expect(skill.safetyGatesVerified).toBe(true);
      expect(skill.browserProfile.isolatedPerProduct).toBe(true);
      expect(skill.browserProfile.singleAccountRequired).toBe(true);
      expect(skill.browserProfile.productId).toBe(PRODUCT);
    }
    expect(snapshot.skills.find((skill) => skill.platform === "instagram")).toMatchObject({ hourlyUsed: 1, dailyUsed: 1, completedRuns: 0 });
    const xSkill = snapshot.skills.find((skill) => skill.platform === "x");
    expect(xSkill).toMatchObject({ hourlyUsed: 2, dailyUsed: 2, completedRuns: 2 });
    if (!xSkill || xSkill.lastRunAt === null) throw new Error("Expected completed X posts");
    const expired = readMetaCuaSnapshot(dbPath, PRODUCT, { nowMs: xSkill.lastRunAt + 86_400_000 });
    expect(expired.skills.find((skill) => skill.platform === "x")).toMatchObject({ hourlyUsed: 0, dailyUsed: 0, completedRuns: 2 });
    expect(xSkill?.browserProfile.source).toBe("engine");
    expect(xSkill?.browserProfile.status).toBe("bound");
    expect(xSkill?.browserProfile.profileId).toMatch(/^cua-/u);
    expect(xSkill?.browserProfile).toMatchObject({ accountId: "acc-x", expectedHandle: "commons-x" });

    expect(snapshot.supplyDeficits?.kFloor).toBe(5);
    expect(snapshot.supplyDeficits?.cohorts).toHaveLength(1);
    expect(snapshot.scoutRuns).toHaveLength(1);
    expect(snapshot.defaultHandoffPreview?.smsNumber).toBe("+12025550143");
    expect(snapshot.defaultHandoffPreview?.webUrl).toContain("https://commons.example/join?");
  });

  // spec/app/index.md, "Story: Browse the workspace"
  it("rejects symlinked CUA skill markdown files in safe non-symlink reader", () => {
    const trapDir = join(tempDir, "skills-trap");
    mkdirSync(trapDir, { mode: 0o700 });
    const secretFile = join(tempDir, "secret-skill.txt");
    writeFileSync(secretFile, "---\nplatform: x\n---\nSECRET_TOKEN", { mode: 0o600 });
    symlinkSync(secretFile, join(trapDir, "x.md"));

    const loaded = readCuaSkillFiles(trapDir);
    expect(loaded).toHaveLength(0);
  });

  // spec/app/index.md, "Story: Browse the workspace"
  it("enforces loopback Host/Origin/JSON checks, exact draftFingerprint on approve and dismiss, and global STOP", async () => {
    if (!server) throw new Error("Server not started");

    const badHostStatus = await sendRawHostRequest(server.origin, `/api/console/products/${PRODUCT}/meta`, "evil.example");
    expect(badHostStatus).toBe(403);

    const traversalApprove = await fetch(
      `${server.origin}/api/console/products/${PRODUCT}/meta/triage/..%2Fescape/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draftFingerprint: "a".repeat(64) }),
      },
    );
    expect(traversalApprove.status).toBe(400);

    const metaRes = await fetch(`${server.origin}/api/console/products/${PRODUCT}/meta`);
    const snapshot = (await metaRes.json()) as MetaCuaSnapshot;
    const xPending = snapshot.triageItems.find((item) => item.externalId === "x-mention-101");
    const rdPending = snapshot.triageItems.find((item) => item.externalId === "rd-pii-202");
    if (!xPending?.draftFingerprint || !rdPending?.draftFingerprint) {
      throw new Error("Expected pending triage items with draftFingerprint");
    }

    const crossSite = await fetch(
      `${server.origin}/api/console/products/${PRODUCT}/meta/triage/${xPending.id}/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
        body: JSON.stringify({ draftFingerprint: xPending.draftFingerprint }),
      },
    );
    expect(crossSite.status).toBe(403);

    const wrongContentType = await fetch(
      `${server.origin}/api/console/products/${PRODUCT}/meta/handoff-link`,
      {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: "door=love",
      },
    );
    expect(wrongContentType.status).toBe(415);

    const missingFpDismiss = await fetch(
      `${server.origin}/api/console/products/${PRODUCT}/meta/triage/${rdPending.id}/dismiss`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
    );
    expect(missingFpDismiss.status).toBe(400);

    const wrongFpApprove = await fetch(
      `${server.origin}/api/console/products/${PRODUCT}/meta/triage/${xPending.id}/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draftFingerprint: "0".repeat(64) }),
      },
    );
    expect(wrongFpApprove.status).toBe(409);

    const wrongFpDismiss = await fetch(
      `${server.origin}/api/console/products/${PRODUCT}/meta/triage/${rdPending.id}/dismiss`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draftFingerprint: "f".repeat(64), suppressAuthor: true }),
      },
    );
    expect(wrongFpDismiss.status).toBe(409);

    const approvedRes = await fetch(
      `${server.origin}/api/console/products/${PRODUCT}/meta/triage/${xPending.id}/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          draftFingerprint: xPending.draftFingerprint,
          createAction: true,
          accountId: "acc-x",
        }),
      },
    );
    expect(approvedRes.status).toBe(200);
    const approvedData = (await approvedRes.json()) as MetaTriageMutationResponse;
    expect(approvedData.autoSend).toBe(false);
    expect(approvedData.createdActionId).toBeTruthy();
    expect(approvedData.detail.drafts.some((draft) => draft.id === approvedData.createdActionId && draft.phase === "Approved")).toBe(true);
    expect(approvedData.detail.metaCua?.triageCounts.approved).toBe(1);
    expect(approvedData.detail.metaCua?.triageItems.find((item) => item.id === xPending.id)?.approvedBy).toBe("robin-operator");
    const view = await createApi(server.origin).view(PRODUCT);
    expect(inboxItems("click", view, []).find((item) => item.id === approvedData.createdActionId)).toMatchObject({ list: "click", channel: "x" });

    unnamed = await startConsoleBridgeServer({ dbPath, port: 0 });
    const triage = `${unnamed.origin}/api/console/products/${PRODUCT}/meta/triage/${rdPending.id}`;
    const unnamedApprove = await fetch(`${triage}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ draftFingerprint: rdPending.draftFingerprint }),
    });
    expect([unnamedApprove.status, await unnamedApprove.json()]).toEqual([409, { error: "Add your name first. Every decision records who made it." }]);

    const beforeSuppressions = approvedData.detail.suppressions.length;
    const dismissedRes = await fetch(
      `${triage}/dismiss`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          draftFingerprint: rdPending.draftFingerprint,
          reason: "Operator dismissed and stopped",
          suppressAuthor: true,
        }),
      },
    );
    expect(dismissedRes.status).toBe(200);
    const dismissedData = (await dismissedRes.json()) as MetaTriageMutationResponse;
    expect(dismissedData.autoSend).toBe(false);
    expect(dismissedData.suppressed).toBe(true);
    expect(dismissedData.detail.metaCua?.triageItems.find((item) => item.id === rdPending.id)?.dismissedBy).toBe("local-operator");
    expect(dismissedData.detail.suppressions.length).toBeGreaterThan(beforeSuppressions);
    expect(dismissedData.detail.metaCua?.triageCounts.pendingApproval).toBe(0);
    expect(dismissedData.detail.metaCua?.triageCounts.dismissed).toBe(1);

    const replayApprove = await fetch(
      `${server.origin}/api/console/products/${PRODUCT}/meta/triage/${xPending.id}/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draftFingerprint: xPending.draftFingerprint }),
      },
    );
    expect(replayApprove.status).toBe(409);

    const repeatIngest = await ingestRepeatAuthorMessage(dbPath, cacheDir, "u/privacy_user");
    expect(repeatIngest.blockedSuppressed).toBe(1);
    expect(repeatIngest.pendingApproval).toBe(0);
  }, 120_000);

  // spec/app/index.md, "Story: Browse the workspace"
  it("shows the owner's own sites when they are configured", async () => {
    vi.stubEnv("AUTOGTM_NETWORK", JSON.stringify({ name: "North Rooms", sms: "+12025550199", ntwrk: "rooms.example", friendship: "pals.example", love: "pairs.example", career: "work.example" }));
    vi.resetModules();
    try {
      const reader = await import("../server/meta-cua-reader.ts");
      expect(reader.META_DOOR_DOMAINS.career).toBe("work.example");
      expect(reader.sanitizeZeroPiiText("Text +12025550199 or +12025550143")).toBe("Text +12025550199 or [redacted-phone]");
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  // spec/app/index.md, "Story: Browse the workspace"
  it("generates zero-PII 4-door + sms:+12025550143 handoff links and rejects PII context hints", async () => {
    if (!server) throw new Error("Server not started");

    const okRes = await fetch(`${server.origin}/api/console/products/${PRODUCT}/meta/handoff-link`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        door: "love",
        city: "sf",
        platform: "instagram",
        contextHint: "mission_coffee",
      }),
    });
    expect(okRes.status).toBe(200);
    const data = (await okRes.json()) as MetaHandoffLinkResponse;
    expect(data.autoSend).toBe(false);
    expect(data.link.zeroPiiVerified).toBe(true);
    expect(data.link.domain).toBe("dates.example");
    expect(data.link.webUrl).toContain("https://dates.example/join?");
    expect(data.link.webUrl).toContain("utm_source=instagram");
    expect(data.link.webUrl).toContain("city=sf");
    expect(data.link.smsUrl.startsWith("sms:+12025550143?body=")).toBe(true);

    const piiRes = await fetch(`${server.origin}/api/console/products/${PRODUCT}/meta/handoff-link`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        door: "love",
        city: "sf",
        platform: "instagram",
        contextHint: "alice@example.org",
      }),
    });
    expect(piiRes.status).toBe(400);

    const productRes = await fetch(`${server.origin}/api/console/products/${PRODUCT}`);
    expect(productRes.status).toBe(200);
    const detail = (await productRes.json()) as ProductDetail;
    expect(detail.metaCua?.skills).toHaveLength(6);
    expect(detail.metaCua?.profileIsolation.boundCount).toBe(4);
    expect(detail.metaCua?.defaultHandoffPreview?.domain).toBe("commons.example");
  }, 120_000);
});
