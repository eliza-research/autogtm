import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { get } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { defaultEngineMainPath, resolveConsoleDbPath, sharedNodeCompileCacheDir, startConsoleBridgeServer, type ConsoleHttpServer } from "../server/console-bridge.ts";
import { createHttpConsoleClient } from "../src/console/client.ts";
import { type ConsoleBootstrap, type ConsoleMutationResponse, type ProductDetail } from "../src/console/types.ts";

async function seedLedger(dbPath: string, cacheDir: string, script: string, ...args: string[]): Promise<void> {
  const registerUrl = pathToFileURL(createRequire(import.meta.url).resolve("vibelang/register")).href;
  const engineUrl = pathToFileURL(join(dirname(defaultEngineMainPath()), "engine.vibe")).href;
  const source = `
    const engine = ${JSON.stringify(engineUrl)};
    const { Workspace } = await import(engine);
    ${script}
  `;
  await promisify(execFile)(process.execPath, ["--import", registerUrl, "--input-type=module", "-e", source, dbPath, ...args], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, NODE_COMPILE_CACHE: cacheDir },
  });
}

async function seedFixtureLedger(dbPath: string, videoFile: string, cacheDir: string): Promise<void> {
  await seedLedger(dbPath, cacheDir, `
    const { registerAsset } = await import(new URL("assets.vibe", engine));
    const [dbPath, videoFile] = process.argv.slice(1);
    const workspace = new Workspace(dbPath, true);
    try {
      workspace.create({
        brief: {
          id: "pilot-alpha",
          name: "Pilot Alpha",
          url: "https://pilot.example.com",
          description: "Opt-in local console test campaign.",
          audience: "NYC opted-in early testers",
          goals: ["Validate local review workflow"],
          markets: ["New York City"],
          channels: ["x", "youtube", "email"],
          evidence: ["https://pilot.example.com"],
          exclusions: ["Minors (under 18)"],
          audiences: [
            {
              id: "video-testers",
              campaign: "video-launch",
              audience: "Short video testers",
              hypothesis: "Clear opt-in cuts lift verified signups",
              channels: ["x", "youtube"],
              successMetric: "signup",
            },
          ],
        },
        limits: { turns: 20, sends: 0, perTask: 0, daily: 0, monthly: 0, armed: false },
      });
      workspace.create({
        brief: {
          id: "pilot-beta",
          name: "Pilot Beta",
          url: "https://beta.example.com",
          description: "Second portfolio product for switching tests.",
          audience: "Enterprise evaluators",
          goals: ["Test portfolio switcher"],
          markets: ["United States"],
          channels: ["email", "sales"],
        },
        limits: { turns: 20, sends: 0, perTask: 0, daily: 0, monthly: 0, armed: false },
      });
      workspace.run("pilot-alpha", "account", {
        id: "x-main",
        channel: "x",
        sender: "pilot-x",
        dailyCap: 4,
        warmupDay: 4,
        providerId: "101",
        risk: 0,
        linkFree: true,
        suspended: false,
      });
      registerAsset(workspace, "pilot-alpha", {
        id: "cold-open-cut-a",
        path: videoFile,
        description: "Test Cold Open MP4 cut",
      });
      workspace.run("pilot-alpha", "asset-review", {
        id: "cold-open-cut-a",
        stage: "VideoScript",
        evidence: "Script verified",
      });
      workspace.run("pilot-alpha", "asset-review", {
        id: "cold-open-cut-a",
        stage: "VideoVoiceRender",
        safetyLintPass: true,
        evidence: "ASR + disclosure lint passed",
      });
      workspace.run("pilot-alpha", "asset-review", {
        id: "cold-open-cut-a",
        stage: "VideoQa",
        qaApproved: true,
        evidence: "Operator screening room QA approved",
      });
      workspace.run("pilot-alpha", "draft", {
        id: "draft-approve-me",
        accountId: "x-main",
        channel: "x",
        kind: "post",
        body: "Opt-in introductions built without swipe decks.",
        target: "public",
        source: "https://pilot.example.com",
        campaign: "video-launch",
        rights: "Original synthetic cut cleared for simulation.",
        review: "Checked framing and copy.",
        original: true,
        provider: true,
        asset: "cold-open-cut-a",
      });
      workspace.run("pilot-alpha", "draft", {
        id: "draft-reject-me",
        accountId: "x-main",
        channel: "x",
        kind: "post",
        body: "Second variant held for operator revision.",
        target: "public",
        source: "https://pilot.example.com",
        campaign: "video-launch",
        rights: "Original synthetic cut cleared for simulation.",
        review: "Needs updated hook.",
        original: true,
        provider: true,
        asset: "cold-open-cut-a",
      });
      workspace.run("pilot-alpha", "contact", {
        id: "stop-contact-1",
        name: "Alex Stop",
        company: "Example Co",
        segment: "video-testers",
        role: "customer",
        profiles: { email: "alex.stop@example.com" },
        sources: ["https://pilot.example.com"],
        timeZone: "America/New_York",
        basis: "research",
        minor: false,
        banned: false,
        fit: { audience: true, market: true, stage: true, size: true },
      });
      workspace.run("pilot-alpha", "stop", { contactId: "stop-contact-1", reason: "Replied STOP" });
      workspace.run("pilot-alpha", "contact", {
        id: "producer", name: "Sample Producer", company: "Orbit", segment: "video-testers",
        role: "creator", title: "Producer", profiles: { x: "orbitproducer", email: "producer@orbit.example" },
        sources: ["https://orbit.example/about"], timeZone: "UTC", basis: "research", minor: false, banned: false,
        fit: { audience: true, market: true, stage: true, size: true },
      });
    } finally {
      workspace.close();
    }
  `, videoFile);
}

function makeMinimalMp4(tag: string): Buffer {
  const ftyp = Buffer.from([
    0x00, 0x00, 0x00, 0x18,
    0x66, 0x74, 0x79, 0x70,
    0x69, 0x73, 0x6f, 0x6d,
    0x00, 0x00, 0x02, 0x00,
    0x69, 0x73, 0x6f, 0x6d,
    0x6d, 0x70, 0x34, 0x31,
  ]);
  return Buffer.concat([ftyp, Buffer.from(tag.repeat(64), "utf8")]);
}

describe("Local ledger API bridge", () => {
  let tempDir = "";
  let dbPath = "";
  let mediaDir = "";
  let mp4Bytes: Buffer = Buffer.alloc(0);
  let mp4Digest = "";
  let server: ConsoleHttpServer | undefined;

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "autogtm-console-bridge-"));
    dbPath = join(tempDir, "console-test.sqlite");
    mediaDir = join(tempDir, "media");
    mkdirSync(mediaDir, { mode: 0o700 });

    mp4Bytes = makeMinimalMp4("cold-open-cut-a");
    mp4Digest = createHash("sha256").update(mp4Bytes).digest("hex");
    const videoFile = join(mediaDir, "cold-open-cut-a.mp4");
    writeFileSync(videoFile, mp4Bytes, { mode: 0o600 });

    const secretFile = join(tempDir, "outside-secret.txt");
    writeFileSync(secretFile, "DO-NOT-EXFILTRATE", { mode: 0o600 });
    symlinkSync(secretFile, join(mediaDir, "symlink-trap.mp4"));

    await seedFixtureLedger(dbPath, videoFile, sharedNodeCompileCacheDir());

    chmodSync(dbPath, 0o600);
    server = await startConsoleBridgeServer({ dbPath, mediaDir, port: 0 });
  }, 120_000);

  afterAll(async () => {
    await server?.close();
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  });

  // spec/app/index.md, "Story: Browse the workspace"
  it("serves bootstrap portfolio, all 19 connections with zero provider reads, and global STOP suppressions", async () => {
    if (!server) throw new Error("Server failed to start");
    const response = await fetch(`${server.origin}/api/console/bootstrap`);
    expect(response.status).toBe(200);
    const data = (await response.json()) as ConsoleBootstrap;
    expect(data.enabled).toBe(true);
    expect(data.mode.simulated).toBe(true);
    expect(data.portfolio.rows.map((row) => row.product).sort()).toEqual(["pilot-alpha", "pilot-beta"]);
    expect(data.connections.providerReads).toBe(0);
    expect(data.connections.providers.map(({ provider }) => provider).sort()).toEqual([
      "apollo", "bluesky", "discord", "email", "eventbrite", "facebook", "instagram", "instantly", "linkedin", "luma",
      "mastodon", "pinterest", "reddit", "slack", "telegram", "threads", "tiktok", "x", "youtube",
    ]);
    expect(data.suppressions.length).toBeGreaterThanOrEqual(1);
    expect(data.suppressions[0]?.reason).toBe("Replied STOP");
  });

  // spec/app/index.md, "Story: Browse the workspace"
  it("browses only the selected product's library and verifies its stored bytes before preview or download", async () => {
    if (!server) throw new Error("Server failed to start");
    const api = server.origin + "/api/console/library";
    const alpha = api + "/pilot-alpha";
    const beta = api + "/pilot-beta";
    const read = async (url: string): Promise<unknown> => {
      const response = await fetch(url);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      return response.json();
    };
    expect(await read(api)).toEqual({ projects: [] });
    const db = new DatabaseSync(dbPath);
    onTestFinished(() => db.close());
    db.exec(readFileSync(new URL("../server/project-library.sql", import.meta.url), "utf8"));
    const add = db.prepare(`INSERT INTO project_library
      (id, product, section, source, path, title, digest, format, content) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const binary = Buffer.from("unsearchable-binary\0");
    const source = Buffer.from("<script>ÉTÉ 25%_off</script>");
    const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
    add.run(1, "pilot-beta", "Assets", "Second", "../file.html", "Video", digest(binary), "binary", binary);
    add.run(2, "pilot-alpha", "Research", "Notebook", "notes/intro.html", "Highlights", digest(source), "text", source);
    for (let id = 3; id <= 42; id++) {
      const content = Buffer.from(JSON.stringify({ id }));
      add.run(id, "pilot-alpha", "Rows", "Directory", "items.json", "Entry", digest(content), "json", content);
    }
    add.run(43, "orphan", "Unknown", "Missing", "unknown", "Out of scope", digest(binary), "binary", binary);
    expect(await read(api)).toMatchObject({ projects: [
      { product: "pilot-alpha", name: "Pilot Alpha", url: "https://pilot.example.com",
        description: "Opt-in local console test campaign.", total: 41,
        sections: [{ section: "Research", total: 1 }, { section: "Rows", total: 40 }] },
      { product: "pilot-beta", name: "Pilot Beta", total: 1, sections: [{ section: "Assets", total: 1 }] },
    ] });
    expect(await read(alpha)).toMatchObject({ total: 41, items: Array.from({ length: 40 }, (_, i) => ({ id: i + 2 })) });
    expect(await read(alpha + "?page=2")).toMatchObject({ product: "pilot-alpha", total: 41, items: [{ id: 42 }] });
    expect(await read(alpha + "?page=3")).toEqual({ product: "pilot-alpha", total: 41, items: [] });
    expect(await read(alpha + "?section=Rows&q=highlights")).toMatchObject({ total: 0, items: [] });
    const entry = { id: 2, title: "Highlights", section: "Research", source: "Notebook", path: "notes/intro.html",
      bytes: source.length, format: "text", digest: digest(source) };
    for (const term of ["higHlights", "noteBOOK", "intro.HTML", "été", "25%_off"]) {
      expect(await read(alpha + "?section=Research&q=" + encodeURIComponent(term))).toEqual({
        product: "pilot-alpha", total: 1, items: [entry],
      });
    }
    expect(await read(beta + "?q=unsearchable")).toMatchObject({ total: 0, items: [] });
    expect(await read(alpha + "/2")).toEqual({ product: "pilot-alpha", ...entry, text: source.toString() });
    expect(await read(alpha + "/42")).toMatchObject({ format: "json", text: '{"id":42}' });
    expect(await read(beta + "/1")).toMatchObject({ product: "pilot-beta", text: null });
    const file = await fetch(beta + "/1/download");
    expect(file.headers.get("content-disposition")).toBe('attachment; filename="record-1.bin"');
    expect(file.headers.get("content-type")).toBe("application/octet-stream");
    expect(file.headers.get("x-content-type-options")).toBe("nosniff");
    expect(file.headers.get("cache-control")).toBe("no-store");
    expect(Buffer.from(await file.arrayBuffer())).toEqual(binary);
    for (const path of ["/orphan", "/orphan/43", "/pilot-alpha/1", "/pilot-beta/2/download"]) {
      expect((await fetch(api + path)).status).toBe(404);
    }
    expect((await fetch(alpha + "?page=-1")).status).toBe(400);
    expect((await fetch(alpha + "/2", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status).toBe(404);
    db.exec("UPDATE project_library SET content=X'00' WHERE id=2");
    expect((await fetch(alpha + "/2")).status).toBe(409);
    expect((await fetch(alpha + "/2/download")).status).toBe(409);
  });

  // spec/app/index.md, "Story: Browse the workspace"
  it("returns product details with drafts, fingerprints, channel rules, and all 3 video asset-review gates", async () => {
    if (!server) throw new Error("Server failed to start");
    const response = await fetch(`${server.origin}/api/console/products/pilot-alpha`);
    expect(response.status).toBe(200);
    const detail = (await response.json()) as ProductDetail;
    expect(detail.productId).toBe("pilot-alpha");
    expect(detail.drafts).toHaveLength(2);
    expect(detail.drafts[0]?.fingerprint).toMatch(/^[a-f0-9]{64}$/u);
    expect(detail.drafts[0]?.channelRule).toBeTruthy();
    expect(detail.assets).toHaveLength(1);
    const asset = detail.assets[0];
    expect(asset?.digest).toBe(mp4Digest);
    expect(asset?.streamAvailable).toBe(true);
    expect(asset?.gates.map((gate) => [gate.stage, gate.passed])).toEqual([
      ["VideoScript", true],
      ["VideoVoiceRender", true],
      ["VideoQa", true],
    ]);
  });

  // spec/app/index.md, "Story: Browse the workspace"
  it("streams digest-verified MP4 bytes with Range support and blocks traversal or unregistered assets", async () => {
    if (!server) throw new Error("Server failed to start");
    const full = await fetch(`${server.origin}/api/console/products/pilot-alpha/assets/cold-open-cut-a/stream`);
    expect(full.status).toBe(200);
    expect(full.headers.get("content-type")).toBe("video/mp4");
    expect(full.headers.get("accept-ranges")).toBe("bytes");
    expect(full.headers.get("x-autogtm-asset-digest")).toBe(mp4Digest);
    const fullBuf = Buffer.from(await full.arrayBuffer());
    expect(fullBuf.equals(mp4Bytes)).toBe(true);

    const partial = await fetch(`${server.origin}/api/console/products/pilot-alpha/assets/cold-open-cut-a/stream`, {
      headers: { Range: "bytes=0-15" },
    });
    expect(partial.status).toBe(206);
    expect(partial.headers.get("content-range")).toBe(`bytes 0-15/${mp4Bytes.length}`);
    const sliceBuf = Buffer.from(await partial.arrayBuffer());
    expect(sliceBuf.equals(mp4Bytes.subarray(0, 16))).toBe(true);

    const videoFile = join(mediaDir, "cold-open-cut-a.mp4");
    for (const [prefix, status] of [[mp4Digest.slice(0, 12), 200], ["0".repeat(12), 404]] as const) {
      const generatedFile = join(mediaDir, `cold-open-cut-a-${prefix}.mp4`);
      renameSync(videoFile, generatedFile);
      const generated = await fetch(`${server.origin}/api/console/products/pilot-alpha/assets/cold-open-cut-a/stream`);
      renameSync(generatedFile, videoFile);
      expect(generated.status).toBe(status);
    }

    const unregistered = await fetch(`${server.origin}/api/console/products/pilot-alpha/assets/symlink-trap/stream`);
    expect(unregistered.status).toBe(404);

    const traversal = await fetch(`${server.origin}/api/console/products/pilot-alpha/assets/..%2Foutside-secret.txt/stream`);
    expect(traversal.status).toBe(400);
  });

  // spec/app/index.md, "Story: Browse the workspace"
  it("enforces exact fingerprints on approve/reject, updates pause and lockdown, and blocks cross-site mutations", async () => {
    if (!server) throw new Error("Server failed to start");
    const detail = (await (await fetch(`${server.origin}/api/console/products/pilot-alpha`)).json()) as ProductDetail;
    const approveTarget = detail.drafts.find((item) => item.id === "draft-approve-me");
    const rejectTarget = detail.drafts.find((item) => item.id === "draft-reject-me");
    if (!approveTarget || !rejectTarget) throw new Error("Expected test drafts");

    const crossSite = await fetch(`${server.origin}/api/console/products/pilot-alpha/pause`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
      body: JSON.stringify({ reason: "Cross-site attempt" }),
    });
    expect(crossSite.status).toBe(403);

    const wrongFp = await fetch(`${server.origin}/api/console/products/pilot-alpha/drafts/draft-approve-me/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fingerprint: "0".repeat(64), reviewer: "nubs-operator" }),
    });
    expect(wrongFp.status).toBe(400);

    const approvedRes = await fetch(`${server.origin}/api/console/products/pilot-alpha/drafts/draft-approve-me/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fingerprint: approveTarget.fingerprint, reviewer: "nubs-operator" }),
    });
    expect(approvedRes.status).toBe(200);
    const approvedData = (await approvedRes.json()) as ConsoleMutationResponse;
    expect(approvedData.detail.drafts.find((item) => item.id === "draft-approve-me")?.phase).toBe("Approved");

    await seedLedger(dbPath, sharedNodeCompileCacheDir(), `
      const { reserve } = await import(new URL("dispatch.vibe", engine));
      const w = new Workspace(process.argv[1], true);
      try {
        const tables = w.tables("pilot-alpha"), id = "draft-approve-me";
        w.store.transaction(() => reserve(tables, "pilot-alpha", id, w.now(), tables.actions.get(id).fingerprint));
      } finally { w.close(); }
    `);
    const handedOff = await fetch(`${server.origin}/api/console/products/pilot-alpha/drafts/draft-approve-me/reject`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fingerprint: approveTarget.fingerprint,
        reviewer: "nubs-operator",
        reason: "Copy needs revision before release",
      }),
    });
    expect(handedOff.status).toBe(409);
    const held = (await (await fetch(`${server.origin}/api/console/products/pilot-alpha`)).json()) as ProductDetail;
    expect(held.drafts.find((item) => item.id === "draft-approve-me")).toMatchObject({ phase: "Reserved", attempts: 1 });
    await seedLedger(dbPath, sharedNodeCompileCacheDir(), `
      const w = new Workspace(process.argv[1], true);
      try {
        w.run("pilot-alpha", "reconcile", { id: "draft-approve-me", outcome: "cancelled",
          evidence: "Checked the account and nothing was posted", reviewer: "nubs-operator" });
      } finally { w.close(); }
    `);

    const staleReject = await fetch(`${server.origin}/api/console/products/pilot-alpha/drafts/draft-reject-me/reject`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fingerprint: "f".repeat(64), reviewer: "nubs-operator", reason: "Hold copy" }),
    });
    expect(staleReject.status).toBe(409);

    const rejectedRes = await fetch(`${server.origin}/api/console/products/pilot-alpha/drafts/draft-reject-me/reject`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fingerprint: rejectTarget.fingerprint,
        reviewer: "nubs-operator",
        reason: "Copy needs revision before release",
      }),
    });
    expect(rejectedRes.status).toBe(200);
    const rejectedData = (await rejectedRes.json()) as ConsoleMutationResponse;
    expect(rejectedData.detail.drafts.find((item) => item.id === "draft-reject-me")?.phase).toBe("Cancelled");

    const pausedRes = await fetch(`${server.origin}/api/console/products/pilot-alpha/pause`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "Operator precautionary pause" }),
    });
    expect(pausedRes.status).toBe(200);
    expect(((await pausedRes.json()) as ConsoleMutationResponse).detail.paused).toBe(true);

    const resumedRes = await fetch(`${server.origin}/api/console/products/pilot-alpha/resume`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "Resume after review" }),
    });
    expect(resumedRes.status).toBe(200);
    expect(((await resumedRes.json()) as ConsoleMutationResponse).detail.paused).toBe(false);

    const lockRes = await fetch(`${server.origin}/api/console/lockdown`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "Emergency lockdown test", reviewer: "nubs-operator" }),
    });
    expect(lockRes.status).toBe(200);
    expect(((await lockRes.json()) as ConsoleMutationResponse).lockdown?.locked).toBe(true);

    const unlockRes = await fetch(`${server.origin}/api/console/unlock`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "Unlock after check", reviewer: "nubs-operator" }),
    });
    expect(unlockRes.status).toBe(200);
    expect(((await unlockRes.json()) as ConsoleMutationResponse).lockdown?.locked).toBe(false);

    const client = createHttpConsoleClient(server.origin);
    for (const product of ["pilot-beta", "pilot-alpha"]) {
      const locked = await client.lockdownWorkspace("Second product check", "nubs-operator", product);
      expect(locked).toMatchObject({ detail: { productId: product }, lockdown: { locked: true } });
      const lifted = await client.unlockWorkspace("Check complete", "nubs-operator", product);
      expect(lifted).toMatchObject({ detail: { productId: product }, lockdown: { locked: false } });
    }

    const unknownSend = await fetch(`${server.origin}/api/console/products/pilot-alpha/deliver`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(unknownSend.status).toBe(404);
  }, 90_000);

  // spec/engine/index.md, "Story: Run a local prospecting pipeline"
  it("refuses a missing named project ledger even when another database is available", async () => {
    vi.stubEnv("AUTOGTM_DB", dbPath);
    onTestFinished(() => { vi.unstubAllEnvs(); });
    expect(resolveConsoleDbPath()).toBe(dbPath);
    expect(() => resolveConsoleDbPath(join(tempDir, "missing.sqlite"))).toThrow();
    expect(() => resolveConsoleDbPath(dbPath, true)).toThrow("Expected a live ledger");
    vi.stubEnv("AUTOGTM_DB", undefined);
    const home = mkdtempSync(join(tempDir, "operator-"));
    vi.stubEnv("AUTOGTM_HOME", home);
    const rehearsal = join(home, "simulation.sqlite");
    await seedLedger(rehearsal, sharedNodeCompileCacheDir(), "new Workspace(process.argv[1], true).close();");
    expect(resolveConsoleDbPath(rehearsal)).toBe(rehearsal);
    expect(() => resolveConsoleDbPath()).toThrow("SQLite ledger not found");
    renameSync(rehearsal, join(home, "live.sqlite"));
    expect(() => resolveConsoleDbPath()).toThrow("Expected a live ledger");
  }, 90_000);

  // spec/engine/index.md, "Story: Freeze and isolate products"
  it("unlocks zero-mock Clean HQ and operator routes on a live ledger while refusing mock seeds and corrupted mode state", async () => {
    vi.stubEnv("AUTOGTM_OPERATOR_KEY_FILE", undefined);
    onTestFinished(() => { vi.unstubAllEnvs(); });
    vi.stubEnv("AUTOGTM_DB", undefined);
    vi.stubEnv("AUTOGTM_HOME", tempDir);
    const livePath = join(tempDir, "live.sqlite");
    await seedLedger(livePath, sharedNodeCompileCacheDir(), `
      const workspace = new Workspace(process.argv[1], false);
      try {
        workspace.create({ brief: { id: "alpha-phone", name: "Pilot", url: "https://pilot.example/",
          description: "Review pilot messages", audience: "Operators", markets: ["West"],
          goals: ["Review results"], channels: ["email"] } });
      } finally { workspace.close(); }
    `);
    expect(resolveConsoleDbPath()).toBe(livePath);
    const local = await startConsoleBridgeServer({
      dbPath: livePath,
      port: 0,
      domainChecker: (domain) => Promise.resolve({
        op: "check-domain",
        domain,
        score: 95,
        grade: "A",
        readyForColdEmail: true,
        mx: { valid: true, nullMx: false, providerHint: "Google Workspace", records: [{ exchange: "smtp.google.com", priority: 1 }] },
        spf: { present: true, valid: true, duplicateRecords: false, qualifier: "~all", lookupCount: 1, exceedsLookupLimit: false, record: "v=spf1 include:_spf.google.com ~all" },
        dmarc: { present: true, valid: true, host: `_dmarc.${domain}`, policy: "reject", subdomainPolicy: null, pct: 100, rua: null, record: "v=DMARC1; p=reject;" },
        dkim: { checkedSelectors: ["google"], verifiedSelectors: ["google"], valid: true, results: [] },
        fixes: [],
        armed: false,
        autoSend: false,
        sends: 0,
      }),
    });
    onTestFinished(() => local.close());
    const api = local.origin + "/api/console/";
    const product = "products/alpha-phone";
    const detail = await local.bridge.getProductDetail("alpha-phone");
    expect(detail.mode.simulated).toBe(false);
    expect(detail.gojiberry).toMatchObject({ productId: "alpha-phone", armed: false, autoSend: false, sends: 0 });
    expect((await fetch(api + product + "/prospecting")).status).toBe(200);
    for (const route of ["accounts?projectId=alpha-phone", "triage?projectId=alpha-phone", "activity?projectId=alpha-phone",
      "domains", "meetings", "playbooks", "gojiberry/export", product + "/gojiberry"]) {
      expect((await fetch(api + route)).status).toBe(200);
    }
    expect(await (await fetch(api + "domains")).json()).toMatchObject({ domains: [] });
    expect(await (await fetch(api + "playbooks")).json()).toMatchObject({ networkGuerrilla: { plays: [], venues: [] } });
    expect((await fetch(api + product + "/gojiberry/cua/sample/screenshot")).status).toBe(404);

    const liveActivityRes = await fetch(api + "activity", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "upsert",
        projectId: "alpha-phone",
        channel: "email",
        accountLabel: "Domain Email · nubs@nubs.site",
        accountType: "domain_email",
        direction: "outbound",
        status: "sent",
        externalKey: "live-bridge-msg-1",
        fromAddr: "nubs@nubs.site",
        toAddr: "ops@example.test",
        subject: "Live workspace check",
        bodyPreview: "Real operator email synced cleanly with 0 live sends.",
        source: "chrome-live-sync",
      }),
    });
    expect(liveActivityRes.status).toBe(200);
    expect(await liveActivityRes.json()).toMatchObject({
      ok: true,
      simulated: false,
      armed: false,
      autoSend: false,
      liveSends: 0,
    });

    const blockedSeedTriage = await fetch(api + "triage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op: "seed-demo", projectId: "alpha-phone" }),
    });
    expect(blockedSeedTriage.status).toBe(400);

    const blockedSeedAccounts = await fetch(api + "accounts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op: "seed", projectId: "alpha-phone" }),
    });
    expect(blockedSeedAccounts.status).toBe(400);

    const db = new DatabaseSync(livePath);
    try {
      for (const patch of ["UPDATE documents SET data='{}'", "DELETE FROM documents"]) {
        db.exec(patch + " WHERE scope='workspace' AND collection='mode' AND key='clock'");
        expect((await fetch(api + "playbooks")).status).toBe(409);
      }
    } finally { db.close(); }
  }, 90_000);

  // spec/engine/index.md, "Story: Run a local prospecting pipeline"
  it("saves a reviewed segment in one product, refuses stale decisions and keeps other projects independent", async () => {
    if (!server) throw new Error("Server failed to start");
    const client = createHttpConsoleClient(server.origin);
    if (!client.loadProspecting || !client.updateProspecting || !client.loadProspectSocial || !client.updateProspectSocial) {
      throw new Error("Missing prospecting client");
    }
    const product = "pilot-alpha";
    const prior = await client.loadProspecting(product);
    expect(prior).toMatchObject({
      productId: product, simulated: true, observer: false,
      inbox: { review: 0, unanswered: 0, uncertain: 0, threads: [], receipts: [] },
      nativeMail: { clear: true, uncertain: 0, uncredited: 0, gmail: [] },
    });
    const id = "video-testers", reviewer = "qa-reviewer";
    const segment = {
      op: "segment" as const, revision: prior.revision, reviewer, id, name: "Short video testers",
      problem: "Confusing onboarding", roles: ["Producer"], pitch: "Test one cut before launch",
      ask: "Review our sample", evidence: "Pilot interviews",
    };
    const injection = await fetch(server.origin + "/api/console/products/" + product + "/prospecting", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...segment, productId: "pilot-beta", intent: "send" }),
    });
    expect(injection.status).toBe(400);
    const proposal = await client.updateProspecting(product, segment);
    expect(proposal.segments).toContainEqual(expect.objectContaining({ id, status: "proposed", active: false }));
    const focused = await client.updateProspecting(product, {
      op: "decide", revision: proposal.revision, reviewer, id, status: "focused",
    });
    expect(focused.revision).not.toBe(proposal.revision);
    await expect(client.updateProspecting(product, {
      op: "decide", revision: proposal.revision, reviewer, id, status: "disabled",
    })).rejects.toThrow();
    const reopened = await client.loadProspecting(product);
    expect(reopened.segments).toContainEqual(expect.objectContaining({ id, status: "focused", active: true }));
    expect(reopened.revision).toBe(focused.revision);
    await expect(client.updateProspecting("pilot-beta", { ...segment, revision: reopened.revision })).rejects.toThrow();
    const other = await client.loadProspecting("pilot-beta");
    expect(other.segments).toHaveLength(0);
    expect(other.revision).not.toBe(reopened.revision);
    expect(await client.loadProspectSocial(product)).toMatchObject({ productId: product, simulated: true, items: [] });
    const domain = "orbit.example", contactId = "producer";
    const company = await client.updateProspecting(product, {
      op: "company", revision: reopened.revision, reviewer, domain, name: "Orbit", segment: id,
      status: "prospect", value: 70, urgency: 80, evidence: "Pilot event",
    });
    const people = await client.updateProspecting(product, {
      op: "buyer", revision: company.revision, reviewer, domain, contactId, authority: "champion", evidence: "Pilot organizer",
    });
    expect(people.buyers).toMatchObject([{ contactId, domain, authority: "champion", evidence: "Pilot organizer" }]);
    expect(people.wave).toContainEqual(expect.objectContaining({ contactId, domain, ready: false }));
    const item = await client.updateProspectSocial(product, {
      op: "propose", contactId, accountId: "x-main", campaign: "video-launch", kind: "follow",
      reason: "Review their public production notes", observedAt: people.asOf,
    });
    expect(item).toMatchObject({ contactId, held: true, status: "proposed" });
    const { key, digest, profile, target } = item;
    await expect(client.updateProspectSocial(product, {
      op: "review", key, digest, reviewer, profile, target, sourceCurrent: true,
    })).rejects.toThrow();
    const skipped = await client.updateProspectSocial(product, { op: "skip", key, digest, reviewer });
    expect(skipped.status).toBe("skipped");
    expect((await client.loadProspectSocial(product)).items).toEqual([skipped]);
    const refreshed = await client.loadProspecting(product);
    expect(refreshed.social).toMatchObject({ skipped: 1, reviewed: 0, recorded: 0 });
    const due = new Date(refreshed.asOf).toISOString().slice(0, 10);
    const step = { op: "followup" as const, contactId, reviewer, owner: "sales", due, next: "Review their production schedule" };
    const assigned = await client.updateProspecting(product, { ...step, revision: refreshed.revision, status: "open" });
    expect(assigned.followups).toMatchObject([{ contactId, owner: step.owner, due, next: step.next, status: "open" }]);
    expect(assigned.next).toContain(due);
    const closed = await client.updateProspecting(product, { ...step, revision: assigned.revision, status: "done" });
    expect(closed.followups).toMatchObject([{ contactId, status: "done" }]);
    expect(closed.next).not.toContain(due);
    expect(closed.inbox).toEqual(refreshed.inbox);
    expect((await client.loadProspecting(product)).followups).toEqual(closed.followups);
  }, 90_000);

  // spec/engine/index.md, "Story: Run a local prospecting pipeline"
  // spec/engine/index.md, "Reconcile a mailbox within its project"
  it("keeps human replies, mismatched opt-outs and pending receipts distinct in a simulated inbox", async () => {
    const inboxDb = join(tempDir, "inbox.sqlite");
    await seedLedger(inboxDb, sharedNodeCompileCacheDir(), `
      const { reserve } = await import(new URL("dispatch.vibe", engine));
      const w = new Workspace(process.argv[1], true);
      try {
        const product = "mail-test", reviewer = "qa-reviewer", source = "https://studio.example/notes";
        const run = (command, input) => w.run(product, command, input);
        w.startClock(Date.parse("2026-01-05T12:00:00Z"));
        w.create({ brief: { id: product, name: "Studio", url: "https://studio.example/",
          description: "Review pilot messages", audience: "Operators", markets: ["West"],
          goals: ["Review results"], channels: ["email"] } });
        run("account", { id: "mail", channel: "email", sender: "team@studio.example",
          postalAddress: "1 Studio Lane", dailyCap: 10, warmupDay: 10, risk: 0, suspended: false, linkFree: false });
        const tables = w.tables(product);
        for (const id of ["answered", "pending"]) {
          const email = "buyer@" + id + ".example";
          run("contact", { id, name: "Operator " + id, company: id, segment: "Operators", role: "buyer",
            profiles: { email }, sources: [source], basis: "consent", permission: "Pilot request",
            minor: false, banned: false, timeZone: "UTC", fit: { audience: true, market: true, stage: true, size: true } });
          run("draft", { id, accountId: "mail", channel: "email", kind: "message", contactId: id,
            campaign: "pilot", source, subject: "Invitation " + id, body: "Pilot request. 1 Studio Lane. Reply STOP to opt out." });
          const { fingerprint } = tables.actions.get(id);
          run("approve", { id, reviewer, fingerprint });
          w.store.transaction(() => reserve(tables, product, id, w.now(), fingerprint));
          if (id === "answered") run("reconcile", { id, outcome: "confirmed", evidence: "pilot-receipt", reviewer });
        }
        run("reply", { id: "human", actionId: "answered", from: "buyer@answered.example", body: "Can we meet next week?" });
        run("reply", { id: "safety", actionId: "answered", from: "unknown@other.example", body: "STOP" });
      } finally { w.close(); }
    `);
    const local = await startConsoleBridgeServer({ dbPath: inboxDb, mediaDir, port: 0 });
    onTestFinished(() => local.close());
    const client = createHttpConsoleClient(local.origin);
    if (!client.loadProspecting) throw new Error("Missing prospecting client");
    const view = await client.loadProspecting("mail-test");
    expect(view.inbox).toMatchObject({
      review: 1, unanswered: 1, uncertain: 1,
      threads: [{ actionId: "answered", accountId: "mail", contactId: "answered", channel: "email",
        at: Date.parse("2026-01-05T12:00:00Z") }],
      receipts: [{ actionId: "pending", accountId: "mail", channel: "email", phase: "Reserved" }],
    });
    expect(view.inbox.threads[0]?.type).toBeTypeOf("string");
    expect(view.inbox.threads[0]?.next).toBeTypeOf("string");
    expect(view.nativeMail).toMatchObject({ clear: false, uncredited: 1 });
    expect(view.next).toMatch(/reconcile/i);
    expect(JSON.stringify(view.inbox)).not.toMatch(/@|Can we meet/);
  }, 90_000);

  // spec/engine/index.md, "Story: Run a local prospecting pipeline"
  it("limits the bridge to local review requests for a known product", async () => {
    if (!server) throw new Error("Server failed to start");
    const { origin } = server;
    const base = origin + "/api/console/products/pilot-alpha/";
    const post = async (path: string, op: string, headers: Record<string, string> = {}) => {
      const response = await fetch(base + path, {
        method: "POST", headers: { "Content-Type": "application/json", Origin: origin, ...headers },
        body: JSON.stringify({ op }),
      });
      return response.status;
    };
    const wrongHost = await new Promise((resolve, reject) => {
      get(base + "prospecting", { headers: { Host: "localhost.example" } }, response => {
        response.resume();
        resolve(response.statusCode);
      }).on("error", reject);
    });
    expect(wrongHost).toBe(403);
    expect((await fetch(origin + "/api/console/products/unknown/prospecting")).status).toBe(404);
    expect((await fetch(base + "prospecting", { headers: { Origin: "http://localhost:7" } })).status).toBe(403);
    expect((await fetch(base + "prospecting?product=pilot-beta")).status).toBe(404);
    expect((await fetch(base + "prospecting/send")).status).toBe(404);
    expect(await post("prospecting/send", "send")).toBe(404);
    expect(await post("prospecting", "deliver")).toBe(400);
    expect(await post("prospecting", "segment", { Origin: "http://127.0.0.1:7" })).toBe(403);
    expect(await post("prospecting", "segment", { "Content-Type": "application/jsonp" })).toBe(415);
    expect(await post("prospecting", "x".repeat(70 * 1024))).toBe(413);
    for (const op of ["rehearse", "record", "recover", "abandon"]) expect(await post("prospect-social", op)).toBe(400);
  });

  // spec/engine/sync.md, "Story: Share a project between computers"
  it("shares a project, shows its key only when asked, and adds it to another ledger", async () => {
    const root = mkdtempSync(join(tmpdir(), "autogtm-sharing-"));
    vi.stubEnv("AUTOGTM_HOME", root);
    const module = (await import(new URL("../../../packages/engine/test/sync-server.vibe", import.meta.url).href)) as {
      startSyncServer: () => Promise<{ origin: string; close: () => Promise<void> }>;
    };
    const cloud = await module.startSyncServer();
    const cache = sharedNodeCompileCacheDir();
    const [here, there] = [join(root, "here.sqlite"), join(root, "there.sqlite")];
    await seedLedger(here, cache, `
      const w = new Workspace(process.argv[1], true);
      w.create({ brief: { id: "field-notes", name: "Field Notes", url: "https://notes.example/", description: "A shared notebook",
        audience: "Editors", markets: ["West"], goals: ["Book a pilot"], channels: ["email"] } });
      w.close();
    `);
    await seedLedger(there, cache, "new Workspace(process.argv[1], true).close();");
    const consoles = await Promise.all([here, there].map(path => startConsoleBridgeServer({ dbPath: path, port: 0 })));
    onTestFinished(async () => {
      vi.unstubAllEnvs();
      await Promise.all(consoles.map(item => item.close()));
      await cloud.close();
      rmSync(root, { recursive: true, force: true });
    });
    const [first, second] = consoles.map(item => item.origin + "/api/console/sharing");
    const post = async (url: string, body: object, origin = new URL(url).origin) => {
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify(body) });
      return { status: response.status, body: (await response.json()) as Record<string, string> };
    };
    const list = async (url: string): Promise<unknown> => (await fetch(url)).json();

    expect(await list(first)).toEqual({ projects: [{ productId: "field-notes", name: "Field Notes", shared: false }] });
    expect((await post(first, { op: "share", productId: "field-notes", server: cloud.origin }, "http://127.0.0.1:7")).status).toBe(403);
    expect((await post(first, { op: "delete", productId: "field-notes" })).status).toBe(400);
    expect((await post(first, { op: "share", productId: "field-notes", server: cloud.origin })).status).toBe(200);
    expect(await list(first)).toMatchObject({ projects: [{ shared: true, key: "hidden", sends: true }] });
    const { id, key } = (await post(first, { op: "key", productId: "field-notes" })).body;
    expect(key).toMatch(/^gtm_[a-f0-9]{64}$/u);

    expect((await post(second, { op: "join", id, key: "gtm_short" })).status).toBe(400);
    expect(await list(second)).toEqual({ projects: [] });
    expect(await post(second, { op: "join", id, key, server: cloud.origin })).toMatchObject({ status: 200, body: { productId: "field-notes" } });
    expect(await list(second)).toMatchObject({ projects: [{ name: "Field Notes", shared: true, key: "hidden", sends: false }] });
    expect(await post(first, { op: "sync", productId: "field-notes" })).toMatchObject({ status: 200, body: { synced: true } });
  }, 120_000);
});
