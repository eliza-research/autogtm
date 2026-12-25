// spec/app/index.md, "Story: Browse the workspace"
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  defaultEngineMainPath,
  sharedNodeCompileCacheDir,
  startConsoleBridgeServer,
  type ConsoleHttpServer,
} from "../server/console-bridge.ts";
import { readSyncedFounderMeetings } from "../server/hq-domains-meetings.ts";
import { loadHqPlaybooksForMode } from "../server/hq-roster.ts";
import { buildBoardCards } from "../src/console/board-helpers.ts";
import {
  decodeCrmSummaryResponse,
  decodeGojiberrySnapshot,
  decodeOutboundScorecardResponse,
  deriveCloudSyncAuthToken,
} from "../src/console/gojiberry-client.ts";
import { HqPeopleView } from "../src/console/HqPeopleView.tsx";
import { HqTodayView } from "../src/console/HqTodayView.tsx";
import { buildDealCards, computeTodayFunnel, filterLiveActivityItems } from "../src/console/hq-helpers.ts";
import { buildPostDeskCuts, splitPostAndFirstReply } from "../src/console/post-desk-helpers.ts";
import {
  type CloudSyncInitResponse,
  type CloudSyncOpenResponse,
  type CloudSyncSealResponse,
  type ConsoleBootstrap,
  type ConsoleMutationResponse,
  type CrmSummaryResponse,
  type DomainCheckResponse,
  type DomainsAuditResponse,
  type InboxTriageListResponse,
  type InboxTriageMutationResponse,
  type LiveActivityListResponse,
  type LiveActivityMutationResponse,
  type ProductDetail,
  type SyncedMeetingsResponse,
} from "../src/console/types.ts";

function seedGojiberryConsoleLedger(dbPath: string, cacheDir: string): void {
  const registerUrl = pathToFileURL(createRequire(import.meta.url).resolve("vibelang/register")).href;
  const engineSrcDir = dirname(defaultEngineMainPath());
  const engineUrl = pathToFileURL(join(engineSrcDir, "engine.vibe")).href;
  const simUrl = pathToFileURL(join(engineSrcDir, "simulate-e2e.vibe")).href;
  const cuaUrl = pathToFileURL(join(engineSrcDir, "cua-next-action.vibe")).href;
  const script = `
    const { Workspace } = await import(${JSON.stringify(engineUrl)});
    const { runGojiberryE2E } = await import(${JSON.stringify(simUrl)});
    const { nextActionCommand, recordOutcomeCommand } = await import(${JSON.stringify(cuaUrl)});
    const [dbPath] = process.argv.slice(1);
    const workspace = new Workspace(dbPath, true);
    try {
      await runGojiberryE2E(workspace);
      const next = nextActionCommand(workspace, { projectId: "alpha-phone" });
      if (!next.packet) throw new Error("Expected next CUA action packet");
      recordOutcomeCommand(workspace, {
        projectId: "alpha-phone",
        actionId: next.packet.actionId,
        status: "staged_ready_for_click",
        screenshotPath: "screenshots/alpha-phone/staged.png",
        notes: "Staged pre-filled Gmail compose before Send",
      });
      const legacy = nextActionCommand(workspace, { projectId: "meat-proxy" });
      if (legacy.packet) {
        recordOutcomeCommand(workspace, {
          projectId: "meat-proxy",
          actionId: legacy.packet.actionId,
          status: "staged_ready_for_click",
          screenshotPath: "/tmp/legacy-outside-sandbox-screenshot.png",
          notes: "Legacy path outside allowed ledgerDir/screenshots/<productId>/ sandbox",
        });
      }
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

function seedDealLedger(dbPath: string, cacheDir: string): void {
  const engineSrcDir = dirname(defaultEngineMainPath());
  const registerUrl = pathToFileURL(createRequire(import.meta.url).resolve("vibelang/register")).href;
  const at = (path: string) => JSON.stringify(pathToFileURL(join(engineSrcDir, path)).href);
  const script = `
    const { readFileSync } = await import("node:fs");
    const { Workspace } = await import(${at("engine.vibe")});
    const { motionExamples } = await import(${at("vertical.vibe")});
    const { activityCommand } = await import(${at("live-activity.vibe")});
    const { triageCommand } = await import(${at("inbox-triage.vibe")});
    const read = (path) => JSON.parse(readFileSync(new URL(path, ${at("engine.vibe")}), "utf8"));
    const [dbPath] = process.argv.slice(1);
    const w = new Workspace(dbPath, true);
    const base = { url: "https://studio.example/", description: "d", audience: "Operators", markets: ["West"], goals: ["g"], channels: ["email"] };
    const contact = (project, id, name, extra = {}) => w.run(project, "contact", { id, name, company: "Company " + id, segment: "S", role: "buyer",
      profiles: { email: id + "@people.example" }, sources: ["https://people.example/x"], basis: "consent", permission: "asked",
      minor: false, banned: false, timeZone: "UTC", fit: { audience: true, market: true, stage: true, size: true }, ...extra });
    const deal = (project, id, contactId, details = motionExamples.product) =>
      w.run(project, "opportunity", { id, ...(contactId ? { contactId } : {}), details, evidence: "call" });
    try {
      w.create({ brief: { ...base, id: "many", name: "Many" } });
      contact("many", "c000", "Person c000", { nextOn: "2027-01-01" });
      deal("many", "deal-c000", "c000");
      const many = w.tables("many");
      w.store.transaction(() => {
        const { nextOn, ...person } = many.contacts.get("c000"), row = many.opportunities.get("deal-c000");
        for (let i = 1; i < 102; i++) {
          const id = "c" + String(i).padStart(3, "0");
          many.contacts.put(id, { ...person, id, name: "Person " + id, profiles: { email: id + "@people.example" },
            ...(i < 25 ? { nextOn: nextOn.slice(0, 8) + String(i + 1).padStart(2, "0") } : i > 99 ? { nextOn: "2027-02-01" } : {}) }, w.now(), "seed");
          if (i < 25 || i > 99) many.opportunities.put("deal-" + id, { ...row, id: "deal-" + id, contactId: id }, w.now(), "seed");
        }
      });
      for (const id of ["c000", "c101"]) triageCommand(w, { op: "upsert", projectId: "many", platform: "email", threadKey: "gmail:" + id,
        senderName: "Person " + id, senderHandle: id + "@people.example", subject: "stop", snippet: "stop", status: "closed_stop" });
      w.create({ brief: { ...base, id: "ann", name: "Ann" } });
      contact("ann", "ann", "Ann");
      contact("ann", "bob", "Bob Stone", { nextOn: "2027-02-03" });
      contact("ann", "kid", "Young Person", { minor: true, nextOn: "2027-02-04" });
      deal("ann", "deal-ann", "ann");
      const activity = { op: "upsert", projectId: "ann", channel: "email", accountLabel: "me@studio.example", accountType: "domain_email", occurredAt: 1798000000000 };
      const inbound = (externalKey, from, subject, bodyPreview, occurredAt = 1798000000000) => activityCommand(w, { ...activity, direction: "inbound",
        status: "needs_reply", externalKey, fromAddr: from + "@people.example", subject, bodyPreview, occurredAt });
      inbound("m1", "carol", "Quick question", "Carol asks for pricing");
      inbound("m2", "dan", "Pilot", "Please stop emailing me");
      inbound("m4", "fay", "Invoice", "Fay is all set");
      inbound("m5", "gus", "Renewal", "Gus wrote again", 1798000009000);
      inbound("m6", "erin", "Quick question", "Erin copy of the triage thread");
      activityCommand(w, { ...activity, direction: "outbound", status: "draft", externalKey: "m3", fromAddr: "me@studio.example", subject: "Draft", bodyPreview: "unsent draft" });
      const triage = (threadKey, from, subject, status) => {
        const row = { projectId: "ann", platform: "email", snippet: "s", priority: "high", lastMessageAt: 1798000000000,
          threadKey, senderName: from, senderHandle: from + "@people.example", subject };
        const saved = triageCommand(w, { op: "upsert", ...row, status: "needs_reply" });
        if (status) triageCommand(w, { op: "update", projectId: "ann", id: saved.item.id, status });
      };
      triage("gmail:other", "erin", "Quick question");
      triage("activity:email:m2", "dan", "Pilot", "closed_stop");
      triage("activity:email:m4", "fay", "Invoice", "resolved");
      triage("activity:email:m5", "gus", "Renewal", "resolved");
      w.create({ brief: { ...base, id: "threads", name: "Threads" } });
      for (const [key, from, subject, bodyPreview, thread, status, channel = "email"] of [
        ["t1", "hal@people.example", "Re: Fwd: Demo", "Hal wants no more mail", "Demo", "closed_stop"],
        ["t2", "Hal <hal@people.example>", "Something else", "Hal wrote before the stop"],
        ["t3", "Ivy <ivy@people.example>", "RE: Terms", "Ivy copy of the triage thread", "Terms"],
        ["t4", "@jon", undefined, "Yo how much?", "Yo how much?", undefined, "x"],
        ["t5", "ivy@people.example", "Re: Renewal", "Ivy has a second question"],
      ]) {
        activityCommand(w, { ...activity, projectId: "threads", channel, accountType: channel === "x" ? "social" : "domain_email", direction: "inbound", status: "needs_reply",
          externalKey: key, fromAddr: from, ...(subject ? { subject } : {}), bodyPreview });
        if (!thread) continue;
        const { item } = triageCommand(w, { op: "upsert", projectId: "threads", platform: channel, threadKey: "thread:" + key, senderName: "Triage " + key,
          senderHandle: /<(.+)>/u.exec(from)?.[1] ?? from, subject: thread, snippet: "s", status: "needs_reply", priority: "high", lastMessageAt: 1798000000000 });
        if (status) triageCommand(w, { op: "update", projectId: "threads", id: item.id, status });
      }
      w.create({ brief: { ...base, id: "barred", name: "Barred" } });
      contact("barred", "cas", "Casey Stone", { company: "Casino Royale", nextOn: "2027-03-01" });
      contact("barred", "ok", "Olive Kay", { nextOn: "2027-03-02" });
      deal("barred", "deal-cas", "cas");
      const barred = w.tables("barred");
      w.store.transaction(() => {
        const product = barred.products.get("barred");
        barred.products.put("barred", { ...product, brief: { ...product.brief, exclusions: ["Casino Royale"] } }, w.now(), "brief reviewed");
      });
      w.create({ brief: { ...base, id: "jobs", name: "Jobs", motion: "job" } });
      contact("jobs", "rec", "Rae Recruiter", { role: "recruiter", nextOn: "2027-01-07" });
      for (const [i, followUpOn] of ["2027-01-05", "2027-01-09", "2027-01-20"].entries()) {
        const { role, ...job } = motionExamples.job;
        deal("jobs", "job-" + i, i === 1 ? "rec" : undefined, { application: { source: "record:r", on: "2026-04-05" }, ...job, followUpOn,
          role: { ...role, url: "https://careers.example/jobs/" + (301 + i) } });
      }
      w.create({ brief: { ...base, id: "oss", name: "OSS", target: read("../fixtures/targets/contribution.json") } });
      contact("oss", "dev", "Dev One", { role: "creator" });
      contact("oss", "two", "Dev Two", { role: "creator" });
      const { details } = read("../fixtures/targets/contribution-cases.json")[0];
      deal("oss", "patch", "dev", details);
      deal("oss", "open-patch", "two", details);
      const { opportunities } = w.tables("oss");
      w.store.transaction(() => opportunities.put("patch", { ...opportunities.get("patch"), stage: "merged" }, w.now(), "milestone verified"));
    } finally {
      w.close();
    }
  `;
  execFileSync(process.execPath, ["--import", registerUrl, "--input-type=module", "-e", script, dbPath], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, NODE_COMPILE_CACHE: cacheDir },
  });
}

describe("Gojiberry v2 operator console bridge", () => {
  let dir = "";
  let dbPath = "";
  let privateHqDir = "";
  let domainAuditCalls = 0;
  let server: ConsoleHttpServer | undefined;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "autogtm-gojiberry-console-"));
    dbPath = join(dir, "sim-console.sqlite");
    privateHqDir = join(dir, "private-hq");
    const meetingsDir = join(privateHqDir, "notes", "meetings");
    mkdirSync(meetingsDir, { recursive: true, mode: 0o700 });
    writeFileSync(join(meetingsDir, "README.md"), "# README should be ignored\n", { mode: 0o600 });
    writeFileSync(
      join(meetingsDir, "2026-12-22-fr0sted-pmf-guerrilla-irl.md"),
      [
        "# fr0sted — PMF, SF Guerrilla Stunts, IRL Clubs & 60s Bounce Feedback",
        "",
        "- Meeting: 1797995408608-1712",
        "- Started: 2026-12-22T19:10:08-08:00",
        "- Duration: 47:27",
        "",
        "## Summary",
        "",
        "47-minute PMF teardown with **fr0sted**.",
        "- **60-Second Bounce Rule:** Interview users who leave within 60s.",
        "",
        "## Transcript",
        "",
        "**You** · 00:01",
        "Hey",
      ].join("\n"),
      { mode: 0o600 },
    );
    writeFileSync(
      join(meetingsDir, "2026-12-22-gojiberry-instantly-outbound.md"),
      [
        "# Gojiberry -> Instantly & 1-Channel-First Cold Email Outbound",
        "",
        "- Meeting: 1797992559757-1712",
        "- Started: 2026-12-22T18:22:39-08:00",
        "- Duration: 18:54",
        "",
        "## Summary",
        "",
        "19-minute outbound teardown focused on 1-channel-first cold email.",
      ].join("\n"),
      { mode: 0o600 },
    );
    const secretFile = join(dir, "outside-secret.md");
    writeFileSync(secretFile, "# SECRET\nSHOULD_NOT_LOAD\n", { mode: 0o600 });
    symlinkSync(secretFile, join(meetingsDir, "2026-12-22-symlink-trap.md"));
    writeFileSync(join(meetingsDir, "invalid slug.md"), "# Invalid", { mode: 0o600 });

    seedGojiberryConsoleLedger(dbPath, sharedNodeCompileCacheDir());
    server = await startConsoleBridgeServer({
      dbPath,
      port: 0,
      privateHqDir,
      domainChecker: (domain) => {
        domainAuditCalls += 1;
        const isCfResend = domain === "nubs.site" || domain === "ntwrk.party";
        return Promise.resolve({
          op: "check-domain",
          domain,
          score: isCfResend ? 100 : 75,
          grade: isCfResend ? "A+" : "B",
          readyForColdEmail: isCfResend,
          mx: {
            valid: true,
            nullMx: false,
            providerHint: isCfResend ? "Cloudflare Email Routing + Resend" : "Google Workspace",
            records: isCfResend
              ? [{ exchange: "route1.mx.cloudflare.net", priority: 10 }]
              : [{ exchange: "smtp.google.com", priority: 1 }],
          },
          spf: {
            present: true,
            valid: true,
            duplicateRecords: false,
            qualifier: "~all",
            lookupCount: 1,
            exceedsLookupLimit: false,
            record: isCfResend
              ? "v=spf1 include:_spf.mx.cloudflare.net ~all"
              : "v=spf1 include:_spf.google.com ~all",
          },
          dmarc: {
            present: true,
            valid: true,
            host: `_dmarc.${domain}`,
            policy: isCfResend ? "reject" : "none",
            subdomainPolicy: null,
            pct: 100,
            rua: `mailto:dmarc@${domain}`,
            record: `v=DMARC1; p=${isCfResend ? "reject" : "none"}; pct=100; rua=mailto:dmarc@${domain}`,
          },
          dkim: {
            checkedSelectors: ["default", "google", "resend", "resend1", "cf2024-1", "s1", "s2", "selector1", "selector2", "k1"],
            verifiedSelectors: isCfResend ? ["resend"] : ["google"],
            valid: true,
            results: [],
          },
          fixes: [],
          armed: false,
          autoSend: false,
          sends: 0,
        });
      },
    });
  }, 120_000);

  afterAll(async () => {
    await server?.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("keeps research contacts scoped and excludes erased identities from the People directory", async () => {
    const file = join(dir, "directory.sqlite");
    const db = new DatabaseSync(file);
    try {
      db.exec("CREATE TABLE documents(scope TEXT, collection TEXT, key TEXT, version INTEGER, data TEXT, PRIMARY KEY(scope,collection,key))");
      const insert = db.prepare("INSERT INTO documents VALUES(?,?,?,1,?)");
      const save = (scope: string, collection: string, key: string, data: object) =>
        insert.run(scope, collection, key, JSON.stringify(data));
      save("workspace", "mode", "clock", { simulated: true, time: 0 });
      for (const scope of ["field-notes", "other"]) {
        save("workspace", "product", scope, {});
        save(scope, "crm-company", "org", { data: { name: scope + " studio" } });
        save(scope, "crm-contact", "entry", { id: scope, data: {
          name: "Sample", company_id: "org", restriction: "do_not_contact", holds: [{ code: "identity_review" }],
          inferred_email: "private@example.test", notes: "withheld",
        } });
      }
      save("field-notes", "crm-contact", "forgotten", { id: "forgotten", data: { name: "Removed" } });
      save("field-notes", "crm-forgotten", "forgotten", { at: 1 });
      save("field-notes", "crm-contact", "gone", { id: "gone", data: { name: "Forgotten route" } });
      save("field-notes", "crm-route", "past", { contactId: "gone" });
      save("workspace", "suppression", "past", { reason: "erased" });
      save("field-notes", "crm-contact", "alias", { id: "alias", data: { name: "Erased alias" } });
      save("field-notes", "crm-route", "alias-route", { contactId: "alias" });
      save("workspace", "suppression", "alias-route", { reason: "stop", erased: true });
      save("field-notes", "crm-contact", "flagged", { id: "flagged", data: { name: "Erased", erased: true } });
      save("field-notes", "crm-route", "stop", { contactId: "field-notes" });
      save("workspace", "suppression", "stop", { reason: "stop" });
    } finally {
      db.close();
    }
    const local = await startConsoleBridgeServer({ dbPath: file, port: 0 });
    try {
      const result = await fetch(local.origin + "/api/console/products/field-notes/gojiberry");
      expect(result.status).toBe(200);
      const raw: unknown = await result.json();
      const contacts = [{
        id: "field-notes", name: "Sample", company: "field-notes studio", title: null,
        email: null, linkedin: null, holds: ["Suppressed", "do not contact", "identity review"],
      }];
      expect(raw).toMatchObject({ crmPeople: contacts, approvalQueue: [], signals: [], waves: [] });
      expect(JSON.stringify(raw)).not.toMatch(/private@example|withheld|Removed|Forgotten route|Erased|other studio/u);
      expect(decodeGojiberrySnapshot(raw)?.crmPeople).toEqual(contacts);
    } finally {
      await local.close();
    }
  });

  it("loads all five seeded projects and exposes Gojiberry pipeline telemetry with 0 live sends", async () => {
    if (!server) throw new Error("Bridge server not started");
    const healthRes = await fetch(`${server.origin}/api/console/health`);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as {
      ok: boolean;
      mode: string;
      dbPath: string;
      armed: boolean;
      liveSends: number;
    };
    expect(health).toMatchObject({
      ok: true,
      mode: "simulation",
      dbPath,
      armed: false,
      liveSends: 0,
    });

    const crmRes = await fetch(`${server.origin}/api/console/products/alpha-phone/crm`);
    expect(crmRes.status).toBe(200);
    const crm = (await crmRes.json()) as CrmSummaryResponse;
    expect(crm.op).toBe("crm-summary");
    expect(crm.productId).toBe("alpha-phone");
    expect(crm.armed).toBe(false);
    expect(crm.autoSend).toBe(false);
    expect(crm.liveSends).toBe(0);
    expect(crm.prospecting.wavesCompatible).toBe(true);
    expect(crm.reconciled.approvalQueue.total).toBeGreaterThanOrEqual(1);

    const demandAeoRes = await fetch(`${server.origin}/api/console/products/alpha-phone/demand-aeo`);
    expect(demandAeoRes.status).toBe(200);
    const demandAeo = (await demandAeoRes.json()) as {
      ok: boolean;
      productId: string;
      armed: boolean;
      autoSend: boolean;
      liveSends: number;
      demand: { op: string; total: number };
      aeo: { op: string; auditedDomains: number };
    };
    expect(demandAeo).toMatchObject({
      ok: true,
      productId: "alpha-phone",
      armed: false,
      autoSend: false,
      liveSends: 0,
      demand: { op: "list", total: 0 },
      aeo: { op: "summary", auditedDomains: 0 },
    });

    const gepaRes = await fetch(`${server.origin}/api/console/products/alpha-phone/gepa?minSample=10`);
    expect(gepaRes.status).toBe(200);

    const scorecardRes = await fetch(`${server.origin}/api/console/products/alpha-phone/scorecard`);
    expect(scorecardRes.status).toBe(200);
    const scorecardRaw: unknown = await scorecardRes.json();
    const scorecard = decodeOutboundScorecardResponse(scorecardRaw);
    expect(scorecard).toMatchObject({
      op: "scorecard",
      ok: true,
      productId: "alpha-phone",
      armed: false,
      autoSend: false,
      liveSends: 0,
      sends: 0,
    });
    expect(scorecard.listQuality.totalLeads).toBeGreaterThanOrEqual(1);
    expect(["green", "watch", "burning"]).toContain(scorecard.watchStatus);
    expect((await fetch(`${server.origin}/api/console/products/missing-product/scorecard`)).status).toBe(404);
    expect((await fetch(`${server.origin}/api/console/products/bad%20id/scorecard`)).status).toBe(400);
    const gepa = (await gepaRes.json()) as {
      ok: boolean;
      op: string;
      productId: string;
      armed: boolean;
      autoSend: boolean;
      liveSends: number;
      minSample: number;
      status: string;
      paretoWinners: unknown[];
      killedLosers: unknown[];
      adapterPlan: { preview: { freeFirstVerified: boolean; freeRoutesCostCents: number } };
    };
    expect(gepa).toMatchObject({
      ok: true,
      op: "evolve",
      productId: "alpha-phone",
      armed: false,
      autoSend: false,
      liveSends: 0,
      minSample: 10,
      status: "insufficient_sample",
      paretoWinners: [],
      killedLosers: [],
      adapterPlan: { preview: { freeFirstVerified: true, freeRoutesCostCents: 0 } },
    });

    const badGepaRes = await fetch(`${server.origin}/api/console/products/alpha-phone/gepa?minSample=0`);
    expect(badGepaRes.status).toBe(400);
    const unknownDemandRes = await fetch(`${server.origin}/api/console/products/no-such-product/demand-aeo`);
    expect(unknownDemandRes.status).toBe(404);

    const bootRes = await fetch(`${server.origin}/api/console/bootstrap`);
    expect(bootRes.status).toBe(200);
    const bootstrap = (await bootRes.json()) as ConsoleBootstrap;
    expect(bootstrap.mode.simulated).toBe(true);
    expect(bootstrap.portfolio.rows.map((r) => r.product).sort()).toEqual([
      "alpha-phone",
      "meat-proxy",
      "slop-cash",
      "slop-tech",
      "the-network-vip",
    ]);

    const alphaRes = await fetch(`${server.origin}/api/console/products/alpha-phone`);
    expect(alphaRes.status).toBe(200);
    const alpha = (await alphaRes.json()) as ProductDetail;
    expect(alpha.gojiberry?.hasData).toBe(true);
    expect(alpha.gojiberry?.armed).toBe(false);
    expect(alpha.gojiberry?.sends).toBe(0);
    expect(alpha.gojiberry?.signals.length).toBeGreaterThanOrEqual(4);
    expect(alpha.gojiberry?.waves.some((w) => w.companyDomain === "dpr.com" && w.status === "fenced_stopped")).toBe(true);
    expect(alpha.gojiberry?.waves.some((w) => w.companyDomain === "wrenchgroup.com" && w.status === "paused_replied")).toBe(true);
    expect(alpha.gojiberry?.pixelTotals.filteredInstantScanners).toBeGreaterThanOrEqual(1);
    expect(alpha.gojiberry?.pixelTotals.genuineClicks).toBe(3);
    expect(alpha.gojiberry?.pixelAlerts.length).toBeGreaterThanOrEqual(1);
    expect(alpha.gojiberry?.variantMetrics.length).toBeGreaterThanOrEqual(2);
    expect(alpha.gojiberry?.cuaActions.some((a) => a.status === "staged_ready_for_click" && a.platform === "gmail")).toBe(true);

    const stagedBeforeFile = alpha.gojiberry?.cuaActions.find((a) => a.screenshotPath === "screenshots/alpha-phone/staged.png");
    expect(stagedBeforeFile).toBeTruthy();
    expect(stagedBeforeFile?.screenshotUrl).toBeNull();

    const folder = join(dir, "screenshots", "alpha-phone");
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const image = join(folder, "staged.png");
    const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
    writeFileSync(image, bytes, { mode: 0o600 });
    const alphaWithFile = (await (await fetch(`${server.origin}/api/console/products/alpha-phone`)).json()) as ProductDetail;
    const screenshotUrl = alphaWithFile.gojiberry?.cuaActions.find((a) => a.screenshotPath === "screenshots/alpha-phone/staged.png")?.screenshotUrl;
    if (!screenshotUrl) throw new Error("Expected verified staged screenshotUrl");
    const staged = await fetch(server.origin + screenshotUrl);
    expect(staged.status).toBe(200);
    expect(Buffer.from(await staged.arrayBuffer())).toEqual(bytes);

    const outside = join(dir, "outside.png");
    renameSync(image, outside);
    symlinkSync(outside, image);
    const alphaWithSymlink = (await (await fetch(`${server.origin}/api/console/products/alpha-phone`)).json()) as ProductDetail;
    expect(
      alphaWithSymlink.gojiberry?.cuaActions.find((a) => a.screenshotPath === "screenshots/alpha-phone/staged.png")?.screenshotUrl,
    ).toBeNull();
    expect((await fetch(server.origin + screenshotUrl)).status).toBe(404);

    const meatRes = await fetch(`${server.origin}/api/console/products/meat-proxy`);
    expect(meatRes.status).toBe(200);
    const meat = (await meatRes.json()) as ProductDetail;
    expect(meat.gojiberry?.hasData).toBe(true);
    expect(meat.gojiberry?.signals.length).toBeGreaterThanOrEqual(2);
    const legacyAction = meat.gojiberry?.cuaActions.find((a) => a.screenshotPath === "/tmp/legacy-outside-sandbox-screenshot.png");
    expect(legacyAction).toBeTruthy();
    expect(legacyAction?.screenshotUrl).toBeNull();

    const networkRes = await fetch(`${server.origin}/api/console/products/the-network-vip`);
    expect(networkRes.status).toBe(200);
    const network = (await networkRes.json()) as ProductDetail;
    expect(network.gojiberry?.wow?.baselineUsers).toBe(10);
    expect(network.gojiberry?.wow?.targetUsers).toBe(300);
    expect(network.gojiberry?.signals.some((s) => s.id === "nw-sig-autonomous-dinner-sf")).toBe(true);
    expect(network.gojiberry?.signals.some((s) => s.id === "nw-sig-irl-clubs-sf")).toBe(true);

    const slopCashRes = await fetch(`${server.origin}/api/console/products/slop-cash`);
    expect(slopCashRes.status).toBe(200);
    const slopCash = (await slopCashRes.json()) as ProductDetail;
    expect(slopCash.gojiberry?.hasData).toBe(true);
    expect(slopCash.gojiberry?.signals.some((s) => s.id === "sc-sig-defi-bounty")).toBe(true);

    const exportRes = await fetch(`${server.origin}/api/console/gojiberry/export`);
    expect(exportRes.status).toBe(200);
    const exported = (await exportRes.json()) as {
      schemaVersion: string;
      zeroSecretsVerified: boolean;
      projects: Array<{ id: string }>;
      suppressionDigests: string[];
    };
    expect(exported.schemaVersion).toBe("autogtm-shared-state/v2");
    expect(exported.zeroSecretsVerified).toBe(true);
    expect(exported.projects.some((p) => p.id === "nubs-personal")).toBe(false);

    const playbooksRes = await fetch(`${server.origin}/api/console/playbooks`);
    expect(playbooksRes.status).toBe(200);
    const playbooks = (await playbooksRes.json()) as {
      networkGuerrilla: { venues: Array<{ name: string }>; plays: Array<{ id: string; cadence: string }> };
      projectPlaybooks: Record<string, { campaigns: Array<{ name: string; summary?: string }> }>;
      agentPrompts: Array<{ prompt: string }>;
    };
    expect(playbooks.networkGuerrilla.venues.map((v) => v.name)).toContain("Corgi Cafe");
    expect(playbooks.networkGuerrilla.plays).toHaveLength(5);
    expect(
      playbooks.networkGuerrilla.plays.find((p) => p.id === "autonomous-dinner-party")?.cadence,
    ).toContain("16 seats");
    expect(Object.keys(playbooks.projectPlaybooks).sort()).toEqual([
      "alpha-phone",
      "meat-proxy",
      "nubs-personal",
      "slop-cash",
      "slop-tech",
      "the-network-vip",
    ]);

    const livePlaybooks = loadHqPlaybooksForMode({
      simulated: false,
      dbPath: "/Users/nubs/.autogtm/live.sqlite",
    });
    expect(livePlaybooks.projectPlaybooks).toEqual({});
    expect(livePlaybooks.networkGuerrilla).toMatchObject({ plays: [], venues: [], stickers: [] });
    expect(livePlaybooks.agentPrompts.length).toBeGreaterThanOrEqual(1);
    for (const item of livePlaybooks.agentPrompts) {
      expect(item.prompt).toContain("--live");
      expect(item.prompt).not.toMatch(/simulation ledger|fictional/iu);
    }
  }, 120_000);

  it("manages Accounts & Chrome Profiles Roster over GET/POST /api/console/accounts while rejecting raw passwords", async () => {
    if (!server) throw new Error("Bridge server not started");

    expect((await fetch(server.origin + "/api/console/accounts?projectId=missing")).status).toBe(404);
    expect((await fetch(server.origin + "/api/console/accounts?projectId=alpha-phone&projectId=slop-cash")).status).toBe(400);
    const listRes = await fetch(`${server.origin}/api/console/accounts?projectId=alpha-phone`);
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as {
      ok: boolean;
      armed: boolean;
      liveSends: number;
      zeroPasswordsVerified: boolean;
      accounts: Array<{ id: string; handleOrEmail: string; loginStatus: string; status: string }>;
    };
    expect(listed.ok).toBe(true);
    expect(listed.armed).toBe(false);
    expect(listed.liveSends).toBe(0);
    expect(listed.zeroPasswordsVerified).toBe(true);
    expect(listed.accounts.some((a) => a.handleOrEmail === "@alphaphone")).toBe(true);
    expect(listed.accounts.some((a) => a.handleOrEmail === "@cami_alphaphone")).toBe(true);

    const badPassRes = await fetch(`${server.origin}/api/console/accounts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: "alpha-phone",
        platform: "gmail",
        label: "Leaked Password Attempt",
        handleOrEmail: "bad@alphaphone.dev",
        chromeProfile: "Alpha Phone · Bad",
        owner: "nubs",
        loginStatus: "ready",
        vaultRef: "1Password · GTM Vault / Bad",
        password: "super-secret-plaintext",
      }),
    });
    expect(badPassRes.status).toBe(400);

    const addRes = await fetch(`${server.origin}/api/console/accounts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: "slop-cash",
        platform: "telegram",
        label: "Slop.cash Security Channel",
        handleOrEmail: "@slop_cash_alerts",
        chromeProfile: "Slop.cash · Security Telegram",
        owner: "shaw",
        loginStatus: "warm",
        vaultRef: "1Password · GTM Vault / Slop.cash Telegram",
        notes: "Protocol bounty announcements",
      }),
    });
    expect(addRes.status).toBe(200);
    const added = (await addRes.json()) as {
      ok: boolean;
      liveSends: number;
      zeroPasswordsVerified: boolean;
      accounts: Array<{ handleOrEmail: string; loginStatus: string }>;
    };
    expect(added.ok).toBe(true);
    expect(added.liveSends).toBe(0);
    expect(added.zeroPasswordsVerified).toBe(true);
    expect(added.accounts.some((a) => a.handleOrEmail === "@slop_cash_alerts" && a.loginStatus === "warm")).toBe(true);

    const exportPayload: unknown = await (await fetch(`${server.origin}/api/console/gojiberry/export`)).json();
    const importRes = await fetch(`${server.origin}/api/console/gojiberry/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ snapshot: exportPayload }),
    });
    expect(importRes.status).toBe(200);
    const imported = (await importRes.json()) as { ok: boolean; armed: boolean; liveSends: number; projectsTotal: number };
    expect(imported.ok).toBe(true);
    expect(imported.armed).toBe(false);
    expect(imported.liveSends).toBe(0);
    expect(imported.projectsTotal).toBe(5);
  }, 120_000);

  it("enforces exact SHA-256 fingerprint on 1-click approve and skip endpoints", async () => {
    if (!server) throw new Error("Bridge server not started");
    const detail = (await (await fetch(`${server.origin}/api/console/products/alpha-phone`)).json()) as ProductDetail;
    const pendingContent = detail.gojiberry?.approvalQueue.find(
      (item) => item.kind === "content_item" && item.status === "pending",
    );
    expect(pendingContent).toBeTruthy();
    if (!pendingContent) return;

    const badRes = await fetch(
      `${server.origin}/api/console/products/alpha-phone/gojiberry/approval/content_item/${pendingContent.id}/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fingerprint: "0".repeat(64), reviewer: "nubs-operator" }),
      },
    );
    expect(badRes.status).toBe(400);

    const okRes = await fetch(
      `${server.origin}/api/console/products/alpha-phone/gojiberry/approval/content_item/${pendingContent.id}/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fingerprint: pendingContent.fingerprint, reviewer: "nubs-operator" }),
      },
    );
    expect(okRes.status).toBe(200);
    const mutated = (await okRes.json()) as ConsoleMutationResponse;
    const updatedItem = mutated.detail.gojiberry?.approvalQueue.find((i) => i.id === pendingContent.id);
    expect(updatedItem?.status).toBe("approved");

    const nextPending = mutated.detail.gojiberry?.approvalQueue.find(
      (item) => item.kind === "content_item" && item.status === "pending",
    );
    expect(nextPending).toBeTruthy();
    if (!nextPending) return;

    const skipRes = await fetch(
      `${server.origin}/api/console/products/alpha-phone/gojiberry/approval/content_item/${nextPending.id}/skip`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fingerprint: nextPending.fingerprint,
          reviewer: "nubs-operator",
          reason: "Holding for later launch window",
        }),
      },
    );
    expect(skipRes.status).toBe(200);
    const skipped = (await skipRes.json()) as ConsoleMutationResponse;
    expect(skipped.detail.gojiberry?.approvalQueue.find((i) => i.id === nextPending.id)?.status).toBe("skipped");
  }, 120_000);

  it("audits default and custom domains with TTL caching and providerBlueprints over /api/console/domains", async () => {
    if (!server) throw new Error("Bridge server not started");
    const firstRes = await fetch(`${server.origin}/api/console/domains`);
    expect(firstRes.status).toBe(200);
    const first = (await firstRes.json()) as DomainsAuditResponse;
    expect(first.ok).toBe(true);
    expect(first.armed).toBe(false);
    expect(first.autoSend).toBe(false);
    expect(first.liveSends).toBe(0);
    expect(first.domains.map((d) => d.domain)).toEqual([
      "alphacompute.ai",
      "alphaphone.dev",
      "ntwrk.party",
      "nubscarson.com",
      "meatproxy.help",
      "slop.cash",
      "slop.tech",
      "nubs.site",
    ]);
    const nubsDomain = first.domains.find((d) => d.domain === "nubs.site");
    expect(nubsDomain?.projectId).toBe("nubs-personal");
    expect(nubsDomain?.projectLabel).toBe("Nubs Personal");
    expect(nubsDomain?.mx.providerHint).toBe("Cloudflare Email Routing + Resend");
    expect(nubsDomain?.providerBlueprints.map((bp) => bp.id)).toEqual([
      "cloudflare-resend",
      "google-workspace-gmail",
    ]);
    const callsAfterFirst = domainAuditCalls;
    expect(callsAfterFirst).toBe(8);

    const cachedRes = await fetch(`${server.origin}/api/console/domains`);
    expect(cachedRes.status).toBe(200);
    const cached = (await cachedRes.json()) as DomainsAuditResponse;
    expect(domainAuditCalls).toBe(callsAfterFirst);
    expect(cached.domains.every((d) => d.cached)).toBe(true);

    const checkRes = await fetch(`${server.origin}/api/console/domains/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ domain: "https://www.founders-lab.dev/team" }),
    });
    expect(checkRes.status).toBe(200);
    const checked = (await checkRes.json()) as DomainCheckResponse;
    expect(checked.ok).toBe(true);
    expect(checked.domain.domain).toBe("founders-lab.dev");
    expect(checked.domain.custom).toBe(true);
    expect(checked.domain.providerBlueprints).toHaveLength(2);
    expect(checked.domains.some((d) => d.domain === "founders-lab.dev")).toBe(true);

    const badDomain = await fetch(`${server.origin}/api/console/domains/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ domain: "not a domain" }),
    });
    expect(badDomain.status).toBe(400);

    const secretPayload = await fetch(`${server.origin}/api/console/domains/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ domain: "founders-lab.dev", apiKey: "sk-secret1234567890" }),
    });
    expect(secretPayload.status).toBe(400);
  }, 60_000);

  it("reads synced founder calls over GET /api/console/meetings, skips README/symlinks, and handles missing dirs", async () => {
    if (!server) throw new Error("Bridge server not started");
    const res = await fetch(`${server.origin}/api/console/meetings`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as SyncedMeetingsResponse;
    expect(data.ok).toBe(true);
    expect(data.armed).toBe(false);
    expect(data.liveSends).toBe(0);
    expect(data.meetings).toHaveLength(2);
    expect(data.meetings[0]?.slug).toBe("2026-12-22-fr0sted-pmf-guerrilla-irl");
    expect(data.meetings[0]?.duration).toBe("47:27");
    expect(data.meetings[0]?.hexId).toBe("1797995408608-1712");
    expect(data.meetings[0]?.copyPrompt).toContain(
      "~/.autogtm/private-hq/meetings.sh show 2026-12-22-fr0sted-pmf-guerrilla-irl",
    );
    expect(data.meetings[0]?.copyPrompt).toContain("--summary");
    expect(data.meetings.some((m) => m.slug.toLowerCase().includes("readme"))).toBe(false);
    expect(data.meetings.some((m) => m.slug.includes("symlink-trap"))).toBe(false);

    const missing = readSyncedFounderMeetings(join(dir, "does-not-exist-private-hq"));
    expect(missing.ok).toBe(true);
    expect(missing.meetings).toEqual([]);

    const localMeetingsDir = join(dir, "local-meetings");
    mkdirSync(localMeetingsDir, { recursive: true, mode: 0o700 });
    writeFileSync(
      join(localMeetingsDir, "2026-12-23-local-founder-sync.md"),
      [
        "# Local Founder Sync",
        "",
        "- Started: 2026-12-23T09:00:00-08:00",
        "- Duration: 14:10",
        "",
        "## Summary",
        "",
        "- **Local only:** Verified `~/.autogtm/local-meetings/` loads first without private repo transcripts.",
      ].join("\n"),
      { mode: 0o600 },
    );
    writeFileSync(
      join(localMeetingsDir, "2026-12-23-steve-call.md"),
      [
        "# Meeting — 9:49 PM",
        "",
        "- Started: 2026-12-23T21:49:00-08:00",
        "- Duration: 604:13",
        "",
        "## Transcript",
        "",
        "**You** · 00:04",
        "Opening note",
        "**Steve** · 90:39",
        "Wrapping up after 90 minutes",
      ].join("\n"),
      { mode: 0o600 },
    );
    const fromLocal = readSyncedFounderMeetings(join(dir, "does-not-exist-private-hq"), localMeetingsDir);
    expect(fromLocal.ok).toBe(true);
    expect(fromLocal.meetings).toHaveLength(2);
    const steveCall = fromLocal.meetings.find((m) => m.slug === "2026-12-23-steve-call");
    expect(steveCall?.title).toBe("Steve Call");
    expect(steveCall?.duration).toBe("1h 30m");
    const localSync = fromLocal.meetings.find((m) => m.slug === "2026-12-23-local-founder-sync");
    expect(localSync?.copyPrompt).toContain(
      "~/.autogtm/local-meetings/meetings.sh show 2026-12-23-local-founder-sync",
    );

    const fallbackFromPrivate = readSyncedFounderMeetings(join(dir, "private-hq"), join(dir, "missing-local-meetings"));
    expect(fallbackFromPrivate.ok).toBe(true);
    expect(fallbackFromPrivate.meetings).toHaveLength(2);
    expect(fallbackFromPrivate.meetings[0]?.copyPrompt).toContain("~/.autogtm/private-hq/meetings.sh show");

    const bothMissing = readSyncedFounderMeetings(join(dir, "does-not-exist-private-hq"), join(dir, "missing-local-meetings"));
    expect(bothMissing.ok).toBe(true);
    expect(bothMissing.meetings).toEqual([]);
  }, 30_000);

  it("extracts Post Desk (Viral Cuts) bundles with Main Post + First Reply split and zero banned dev strings", () => {
    const split = splitPostAndFirstReply(
      "people really spent $700 on a brick\n\nFirst reply:\nsource + apk: github.com/AlphaPhone/alpha",
    );
    expect(split.mainPost).toBe("people really spent $700 on a brick");
    expect(split.firstReply).toBe("source + apk: github.com/AlphaPhone/alpha");

    const sources: Parameters<typeof buildPostDeskCuts> = [
      [
        {
          id: "lv-alpha-cut",
          productId: "alpha-phone",
          digest: "a".repeat(64),
          format: "video/mp4",
          description: "Alpha 16:9 launch cut",
          created: 1798782982000,
          stage: "VideoQa",
          safetyLintPass: true,
          qaApproved: true,
          qaApprovedAt: 1798782982000,
          showsPerson: false,
          release: null,
          lintEvidence: null,
          qaEvidence: null,
          evidence: null,
          updated: 1798782982000,
          streamAvailable: true,
          fileBytes: 3_145_728,
          streamUrl: "/api/console/products/alpha-phone/assets/lv-alpha-cut/stream",
          gates: [],
          linkedDraftIds: [],
          studio: "launch-videos",
          aspect: "16:9",
          firstReplyText: "mit licensed signed apk for stock android 10+",
          soundOffCaptionedPath: "/tmp/lv-alpha-captioned.mp4",
          srtPath: "/tmp/lv-alpha.srt",
          posterPath: "/tmp/lv-alpha-poster.png",
        },
      ],
      {
        productId: "alpha-phone",
        hasData: true,
        armed: false,
        autoSend: false,
        sends: 0,
        signals: [],
        waves: [],
        warmTouches: [],
        variantMetrics: [],
        pixelTotals: {
          rawHits: 0,
          genuineOpens: 0,
          genuineClicks: 0,
          filteredInstantScanners: 0,
          filteredBotAgents: 0,
          filteredOther: 0,
          highIntentAlerts: 0,
        },
        pixelAlerts: [],
        contentQueue: [
          {
            id: "ap-viral-cut",
            persona: "astro-video",
            channel: "x",
            title: "Alpha Launcher Cold Open [IR CLEAR]",
            body: "Claims: S1, S2\nwe made a free open source android launcher\n\nFirst reply:\ngithub.com/AlphaPhone/alpha",
            aiDisclosed: true,
            complianceChecked: true,
            status: "pending_approval",
            contentFingerprint: "b".repeat(64),
            reviewer: null,
            reviewedAt: null,
            createdAt: 1798782982000,
          },
        ],
        wow: null,
        approvalQueue: [
          {
            id: "ap-viral-cut",
            kind: "content_item",
            title: "Alpha Launcher Cold Open [IR CLEAR]",
            channel: "x",
            target: "astro-video",
            preview: "we made a free open source android launcher",
            body: "Claims: S1, S2\nwe made a free open source android launcher\n\nFirst reply:\ngithub.com/AlphaPhone/alpha",
            status: "pending",
            rawStatus: "pending_approval",
            fingerprint: "b".repeat(64),
            createdAt: 1798782982000,
            autoSend: false,
          },
        ],
        cuaActions: [],
      },
    ];

    const cuts = buildPostDeskCuts(...sources);
    expect(cuts).toHaveLength(2);
    const pendingCut = cuts.find((c) => c.id === "content:ap-viral-cut");
    expect(pendingCut?.title).toBe("Alpha Launcher Cold Open");
    expect(pendingCut?.mainPost).not.toContain("Claims: S1");
    expect(pendingCut?.firstReply).toBe("github.com/AlphaPhone/alpha");
    expect(pendingCut?.approvalItem?.fingerprint).toBe("b".repeat(64));

    const assetCut = cuts.find((c) => c.id === "asset:lv-alpha-cut");
    expect(assetCut?.streamAvailable).toBe(true);
    expect(assetCut?.studio).toBe("Remotion (launch-videos)");
    expect(assetCut?.aspect).toBe("16:9");
    expect(assetCut?.srtLabel).toBe("lv-alpha.srt");
    expect(assetCut?.posterLabel).toBe("lv-alpha-poster.png");
    expect(assetCut?.firstReply).toBe("mit licensed signed apk for stock android 10+");

    const [assets, snapshot] = sources;
    const action = {
      actionId: "cua-viral",
      projectId: snapshot.productId,
      platform: "video-upload",
      actionType: "video_upload_draft",
      target: "video-upload:astro-video",
      companyDomain: null,
      waveNumber: null,
      copyVariant: null,
      subject: "Other cut",
      exactCopy: "Other post",
      copySha256: "f".repeat(64),
      mediaPath: "media/lv-alpha-cut-2.mp4",
      browserProfileId: "alpha",
      skillPath: ".agents/skills/cua/video-upload.md",
      stopBeforeButton: "Publish",
      status: "replied",
      screenshotPath: null,
      replyText: "Private customer response",
      notes: null,
      reviewer: null,
      issuedAt: 1798782982000,
      recordedAt: 1798782983000,
    };
    const reviewed = buildPostDeskCuts(assets, {
      ...snapshot,
      contentQueue: snapshot.contentQueue.map(item => ({ ...item, title: "Video [NEEDS IR REVIEW]" })),
      approvalQueue: snapshot.approvalQueue.map(item => ({ ...item, title: "Video [NEEDS IR REVIEW]" })),
      cuaActions: [action],
    });
    expect(reviewed.find(c => c.id === assetCut?.id)?.cuaAction).toBeNull();
    expect(reviewed.find(c => c.id === "cua:cua-viral")).toMatchObject({
      firstReply: null, approvalItem: null, status: "held",
    });
    expect(reviewed.find(c => c.id === pendingCut?.id)).toMatchObject({
      approvalItem: null, status: "held",
    });
    const completed = buildPostDeskCuts(assets, {
      ...snapshot,
      cuaActions: [{ ...action, mediaPath: "media/lv-alpha-cut-aaaaaaaaaaaa.mp4", status: "completed_by_human" }],
    });
    expect(completed.find(c => c.id === assetCut?.id)).toMatchObject({
      status: "completed", approvalItem: null, cuaAction: { actionId: action.actionId },
    });
    const conflicting = buildPostDeskCuts(
      ["lv-one", "lv-two"].map(id => ({ ...assets[0], id, linkedDraftIds: ["ap-viral-cut"] })),
      snapshot,
    );
    expect(conflicting.map(c => [c.status, c.approvalItem])).toEqual([["held", null], ["held", null]]);

    const subjectCut = buildPostDeskCuts([], {
      ...snapshot,
      contentQueue: snapshot.contentQueue.map(item => ({
        ...item,
        subject: "Launch Cut Override Subject",
        mediaPath: "media/real-launch-cut.mp4",
      })),
      approvalQueue: snapshot.approvalQueue.map(item => ({
        ...item,
        title: "Launch Cut Override Subject",
      })),
      cuaActions: [
        {
          ...action,
          actionId: "cua-subject-match",
          subject: "Launch Cut Override Subject",
          exactCopy: snapshot.contentQueue[0]?.body ?? "",
          status: "staged_ready_for_click",
          mediaPath: "media/real-launch-cut.mp4",
        },
      ],
    });
    expect(subjectCut.find(c => c.id === "content:ap-viral-cut")).toMatchObject({
      title: "Launch Cut Override Subject",
      status: "staged",
      cuaAction: { actionId: "cua-subject-match" },
    });
  });

  it("manages cross-platform Replies & Triage over GET/POST /api/console/triage with dedup, STOP hints, and secret rejection", async () => {
    if (!server) throw new Error("Bridge server not started");

    expect((await fetch(`${server.origin}/api/console/triage?projectId=missing`)).status).toBe(404);
    expect((await fetch(`${server.origin}/api/console/triage?platform=bogus`)).status).toBe(400);
    expect((await fetch(`${server.origin}/api/console/triage?projectId=alpha-phone&projectId=slop-cash`)).status).toBe(400);

    const seedRes = await fetch(`${server.origin}/api/console/triage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op: "seed-demo", projectId: "alpha-phone" }),
    });
    expect(seedRes.status).toBe(200);
    const seeded = (await seedRes.json()) as InboxTriageMutationResponse;
    expect(seeded.ok).toBe(true);
    expect(seeded.armed).toBe(false);
    expect(seeded.autoSend).toBe(false);
    expect(seeded.liveSends).toBe(0);
    expect(seeded.sends).toBe(0);
    expect(seeded.zeroSecretsVerified).toBe(true);
    expect(seeded.items.length).toBeGreaterThanOrEqual(3);

    const upsertRes = await fetch(`${server.origin}/api/console/triage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "upsert",
        projectId: "alpha-phone",
        platform: "email",
        threadKey: "gmail:api-triage-thread-1",
        senderName: "Dana Brooks",
        senderHandle: "dana.brooks@fieldops.example",
        subject: "Re: Rugged Android field pilot",
        snippet: "Can we test 5 handhelds next week?",
        status: "needs_reply",
        priority: "urgent",
        suggestedReply: "Hi Dana — happy to set up a 15-minute walkthrough.",
      }),
    });
    expect(upsertRes.status).toBe(200);
    const upserted = (await upsertRes.json()) as InboxTriageMutationResponse;
    expect(upserted.item?.status).toBe("needs_reply");
    expect(upserted.stopFenceHint).toBeNull();
    const createdId = upserted.item?.id;
    if (!createdId) throw new Error("Expected created triage item id");

    const dedupRes = await fetch(`${server.origin}/api/console/triage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "upsert",
        projectId: "alpha-phone",
        platform: "email",
        threadKey: "GMAIL:API-TRIAGE-THREAD-1",
        senderName: "Dana Brooks",
        senderHandle: "dana.brooks@fieldops.example",
        subject: "Re: Rugged Android field pilot",
        snippet: "Updated: our ops director wants to join too.",
        status: "hot_update",
      }),
    });
    expect(dedupRes.status).toBe(200);
    const deduped = (await dedupRes.json()) as InboxTriageMutationResponse;
    expect(deduped.item?.id).toBe(createdId);
    expect(deduped.item?.status).toBe("hot_update");

    const resolvedRes = await fetch(`${server.origin}/api/console/triage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "update",
        id: createdId,
        projectId: "alpha-phone",
        status: "resolved",
      }),
    });
    expect(resolvedRes.status).toBe(200);
    const resolved = (await resolvedRes.json()) as InboxTriageMutationResponse;
    expect(resolved.item?.status).toBe("resolved");
    expect(resolved.stopFenceHint).toBeNull();
    expect(resolved.suppressed).toBe(false);
    expect(resolved.summary.resolved).toBeGreaterThanOrEqual(1);

    const stopRes = await fetch(`${server.origin}/api/console/triage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "update",
        id: createdId,
        projectId: "alpha-phone",
        status: "closed_stop",
      }),
    });
    expect(stopRes.status).toBe(200);
    const stopped = (await stopRes.json()) as InboxTriageMutationResponse;
    expect(stopped.item?.status).toBe("closed_stop");
    expect(stopped.suppressed).toBe(true);
    expect(stopped.stopFenceHint).toMatchObject({
      kind: "email",
      target: "dana.brooks@fieldops.example",
      domain: "fieldops.example",
      action: "suppress_and_fence",
    });

    const secretRes = await fetch(`${server.origin}/api/console/triage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "update",
        id: createdId,
        projectId: "alpha-phone",
        notes: "api_key=sk-supersecret1234567890",
      }),
    });
    expect(secretRes.status).toBe(400);

    const listRes = await fetch(`${server.origin}/api/console/triage?projectId=alpha-phone&platform=email&status=closed_stop`);
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as InboxTriageListResponse;
    expect(listed.ok).toBe(true);
    expect(listed.liveSends).toBe(0);
    expect(listed.items.some((item) => item.id === createdId)).toBe(true);

    const detail = (await (await fetch(`${server.origin}/api/console/products/alpha-phone`)).json()) as ProductDetail;
    expect(detail.gojiberry?.triageItems?.some((item) => item.id === createdId)).toBe(true);
  }, 60_000);

  it("manages cross-platform Live Feed activity over GET/POST /api/console/activity with dedup, email-type filtering, permalink validation, and secret rejection", async () => {
    if (!server) throw new Error("Bridge server not started");

    expect((await fetch(`${server.origin}/api/console/activity?projectId=missing`)).status).toBe(404);
    expect((await fetch(`${server.origin}/api/console/activity?accountType=bogus`)).status).toBe(400);
    expect((await fetch(`${server.origin}/api/console/activity?channel=email&channel=x`)).status).toBe(400);

    const batchRes = await fetch(`${server.origin}/api/console/activity`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "upsert-batch",
        projectId: "alpha-phone",
        items: [
          {
            channel: "email",
            accountLabel: "Personal Gmail · nubsontopgang@gmail.com",
            accountType: "personal_gmail",
            direction: "outbound",
            status: "sent",
            externalKey: "gmail:api-001",
            fromAddr: "nubsontopgang@gmail.com",
            toAddr: "buyer@fieldops.example",
            subject: "Personal Gmail check-in",
            bodyPreview: "Following up on our Android launcher walkthrough.",
            occurredAt: 1_798_100_100_000,
            source: "chrome-live-sync",
          },
          {
            channel: "email",
            accountLabel: "Proton Mail · nubscarson@proton.me",
            accountType: "proton_mail",
            direction: "inbound",
            status: "needs_reply",
            externalKey: "proton:api-002",
            fromAddr: "audit@security.example",
            toAddr: "nubscarson@proton.me",
            subject: "Re: APK hash",
            bodyPreview: "Checksum verified — ready for call.",
            occurredAt: 1_798_100_200_000,
            source: "chrome-live-sync",
          },
          {
            channel: "email",
            accountLabel: "Google Workspace · nubs@slop.cash",
            accountType: "google_workspace",
            direction: "inbound",
            status: "received",
            externalKey: "gws:api-003",
            fromAddr: "ops@protocol.example",
            toAddr: "nubs@slop.cash",
            subject: "Workspace thread",
            bodyPreview: "Confirmed timeline for Q1 pool.",
            occurredAt: 1_798_100_300_000,
            source: "chrome-live-sync",
          },
          {
            channel: "email",
            accountLabel: "Domain Email · nubs@nubs.site",
            accountType: "domain_email",
            direction: "outbound",
            status: "sent",
            externalKey: "domain:api-004",
            fromAddr: "nubs@nubs.site",
            toAddr: "editor@devnews.example",
            subject: "Domain Email pitch",
            bodyPreview: "Sharing the open-source MIT APK link.",
            occurredAt: 1_798_100_400_000,
            source: "cli",
          },
          {
            channel: "x",
            accountLabel: "X · @nubsvault",
            accountType: "social",
            direction: "published",
            status: "published",
            externalKey: "x:api-005",
            fromAddr: "@nubsvault",
            bodyPreview: "Live post metrics synced into AutoGTM Live Feed.",
            permalink: "https://x.com/nubsvault/status/1234567890",
            metrics: { views: 3400, likes: 92, reposts: 15, replies: 8 },
            occurredAt: 1_798_100_500_000,
            source: "chrome-live-sync",
          },
        ],
      }),
    });
    expect(batchRes.status).toBe(200);
    const batched = (await batchRes.json()) as LiveActivityMutationResponse;
    expect(batched.ok).toBe(true);
    expect(batched.armed).toBe(false);
    expect(batched.autoSend).toBe(false);
    expect(batched.liveSends).toBe(0);
    expect(batched.createdCount).toBe(5);
    expect(batched.items).toHaveLength(5);

    const xItem = batched.items.find((item) => item.channel === "x");
    if (!xItem) throw new Error("Expected synced X item");

    const dedupRes = await fetch(`${server.origin}/api/console/activity`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "upsert",
        projectId: "alpha-phone",
        channel: "x",
        accountLabel: "X · @nubsvault",
        accountType: "social",
        direction: "published",
        status: "published",
        externalKey: "X:API-005",
        fromAddr: "@nubsvault",
        bodyPreview: "Live post metrics synced into AutoGTM Live Feed.",
        permalink: "https://x.com/nubsvault/status/1234567890",
        metrics: { views: 4100, likes: 110, reposts: 19, replies: 9 },
        source: "chrome-live-sync",
      }),
    });
    expect(dedupRes.status).toBe(200);
    const deduped = (await dedupRes.json()) as LiveActivityMutationResponse;
    expect(deduped.item?.id).toBe(xItem.id);
    expect(deduped.item?.metrics?.views).toBe(4100);

    const badPermalinkRes = await fetch(`${server.origin}/api/console/activity`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "upsert",
        projectId: "alpha-phone",
        channel: "x",
        accountLabel: "X · @nubsvault",
        accountType: "social",
        direction: "published",
        status: "published",
        externalKey: "x:bad-link",
        fromAddr: "@nubsvault",
        bodyPreview: "Should reject javascript: permalink",
        permalink: "javascript:alert(1)",
      }),
    });
    expect(badPermalinkRes.status).toBe(400);

    const badSecretRes = await fetch(`${server.origin}/api/console/activity`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "upsert",
        projectId: "alpha-phone",
        channel: "email",
        accountLabel: "Personal Gmail · nubsontopgang@gmail.com",
        accountType: "personal_gmail",
        direction: "inbound",
        status: "received",
        externalKey: "gmail:secret",
        fromAddr: "bad@example.test",
        bodyPreview: "cookie=auth_token_leaked_123456789",
      }),
    });
    expect(badSecretRes.status).toBe(400);

    const protonListRes = await fetch(`${server.origin}/api/console/activity?projectId=alpha-phone&accountType=proton_mail&direction=inbound`);
    expect(protonListRes.status).toBe(200);
    const protonListed = (await protonListRes.json()) as LiveActivityListResponse;
    expect(protonListed.items).toHaveLength(1);
    expect(protonListed.items[0]?.fromAddr).toBe("audit@security.example");
    expect(protonListed.liveSends).toBe(0);
    expect(typeof protonListed.summary.latestSyncedByChannel.email).toBe("number");
    expect(typeof protonListed.summary.latestSyncedByAccountType.proton_mail).toBe("number");
    expect(Array.isArray(protonListed.summary.staleChannels)).toBe(true);

    const detail = (await (await fetch(`${server.origin}/api/console/products/alpha-phone`)).json()) as ProductDetail;
    expect(detail.gojiberry?.liveActivity?.length).toBeGreaterThanOrEqual(5);

    const removeRes = await fetch(`${server.origin}/api/console/activity`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op: "remove", projectId: "alpha-phone", id: xItem.id }),
    });
    expect(removeRes.status).toBe(200);
    const removed = (await removeRes.json()) as LiveActivityMutationResponse;
    expect(removed.removedId).toBe(xItem.id);
    expect(removed.items).toHaveLength(4);
  }, 60_000);

  it("handles zero-knowledge encrypted cloud-sync init, seal, and open over loopback endpoints while rejecting nubs-personal", async () => {
    if (!server) throw new Error("Bridge server not started");

    const personalInit = await fetch(`${server.origin}/api/console/cloud-sync/init`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: "nubs-personal" }),
    });
    expect(personalInit.status).toBe(403);

    const initRes = await fetch(`${server.origin}/api/console/cloud-sync/init`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: "alpha-phone" }),
    });
    expect(initRes.status).toBe(200);
    const initialized = (await initRes.json()) as CloudSyncInitResponse;
    expect(initialized).toMatchObject({
      op: "init",
      ok: true,
      format: "autogtm-cf-e2e/v1",
      projectId: "alpha-phone",
      armed: false,
      autoSend: false,
      liveSends: 0,
      zeroKnowledgeVerified: true,
      zeroSecretsVerified: true,
      nubsPersonalExcluded: true,
    });
    expect(await deriveCloudSyncAuthToken("alpha-phone", initialized.secretKey)).toBe(initialized.authToken);

    const personalSeal = await fetch(`${server.origin}/api/console/cloud-sync/seal`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: "nubs-personal", secretKey: initialized.secretKey }),
    });
    expect(personalSeal.status).toBe(403);

    const badKeySeal = await fetch(`${server.origin}/api/console/cloud-sync/seal`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: "alpha-phone", secretKey: "short" }),
    });
    expect(badKeySeal.status).toBe(400);

    const sealRes = await fetch(`${server.origin}/api/console/cloud-sync/seal`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: "alpha-phone", secretKey: initialized.secretKey, version: 1 }),
    });
    expect(sealRes.status).toBe(200);
    const sealed = (await sealRes.json()) as CloudSyncSealResponse;
    expect(sealed).toMatchObject({
      op: "seal",
      ok: true,
      projectId: "alpha-phone",
      version: 1,
      armed: false,
      autoSend: false,
      liveSends: 0,
      authTokenHash: initialized.authTokenHash,
      nubsPersonalExcluded: true,
    });
    expect(JSON.stringify(sealed)).not.toContain(initialized.secretKey);
    expect(JSON.stringify(sealed.envelope)).not.toContain("Alpha Phone");

    const personalOpen = await fetch(`${server.origin}/api/console/cloud-sync/open`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        secretKey: initialized.secretKey,
        envelope: { ...sealed.envelope, projectId: "nubs-personal" },
        dryRun: true,
      }),
    });
    expect(personalOpen.status).toBe(403);

    const otherInit = (await (
      await fetch(`${server.origin}/api/console/cloud-sync/init`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: "alpha-phone" }),
      })
    ).json()) as CloudSyncInitResponse;

    const wrongKeyOpen = await fetch(`${server.origin}/api/console/cloud-sync/open`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        secretKey: otherInit.secretKey,
        envelope: sealed.envelope,
        dryRun: true,
      }),
    });
    expect(wrongKeyOpen.status).toBe(400);

    const dryOpenRes = await fetch(`${server.origin}/api/console/cloud-sync/open`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        secretKey: initialized.secretKey,
        envelope: sealed.envelope,
        dryRun: true,
        expectedProjectId: "alpha-phone",
      }),
    });
    expect(dryOpenRes.status).toBe(200);
    const dryOpened = (await dryOpenRes.json()) as CloudSyncOpenResponse;
    expect(dryOpened).toMatchObject({
      op: "open",
      ok: true,
      dryRun: true,
      imported: false,
      projectId: "alpha-phone",
      version: 1,
      armed: false,
      autoSend: false,
      liveSends: 0,
      nubsPersonalExcluded: true,
    });
    expect(dryOpened.summary.signalsCount).toBeGreaterThan(0);

    const idempotentOpenRes = await fetch(`${server.origin}/api/console/cloud-sync/open`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        secretKey: initialized.secretKey,
        envelope: sealed.envelope,
        expectedProjectId: "alpha-phone",
      }),
    });
    expect(idempotentOpenRes.status).toBe(200);
    const idempotentOpened = (await idempotentOpenRes.json()) as CloudSyncOpenResponse;
    expect(idempotentOpened).toMatchObject({
      op: "open",
      ok: true,
      dryRun: false,
      imported: true,
      projectId: "alpha-phone",
      armed: false,
      autoSend: false,
      liveSends: 0,
    });
  }, 60_000);
});

// spec/app/index.md, "Story: Browse the workspace"
it("shows each deal's own date and stage, withholds stopped people, and lists only replies still waiting", async () => {
  const dir = mkdtempSync(join(tmpdir(), "autogtm-deals-console-"));
  const file = join(dir, "deals.sqlite");
  seedDealLedger(file, sharedNodeCompileCacheDir());
  const local = await startConsoleBridgeServer({ dbPath: file, port: 0 });
  const noop = () => undefined;
  const open = async (id: string) => {
    const load = async (path: string): Promise<unknown> => {
      const res = await fetch(`${local.origin}/api/console/products/${id}${path}`);
      expect(res.status).toBe(200);
      return res.json();
    };
    const crmSummary = decodeCrmSummaryResponse(await load("/crm"));
    const snapshot = decodeGojiberrySnapshot(await load("/gojiberry"));
    if (!snapshot) throw new Error("Missing snapshot");
    const view = {
      snapshot, crmSummary, messages: [], triageItems: snapshot.triageItems ?? [], liveActivity: snapshot.liveActivity ?? [],
      totals: { sent: 0, delivered: 0, replies: 0 }, simulated: true,
    };
    const text = (html: string) => html.replaceAll(/<[^>]+>/gu, "|").replaceAll(/\|+/gu, "|");
    const today = text(renderToStaticMarkup(createElement(HqTodayView, {
      ...view, projectId: id, projectName: id, crmLoading: false, busyKey: null, onApproveItem: noop, onSkipItem: noop,
      onNavigate: noop, onOpenDeals: noop, onRefresh: noop,
    })));
    const people = text(renderToStaticMarkup(createElement(HqPeopleView, { snapshot, crmSummary, initialMode: "deals" })));
    return { ...view, deals: buildDealCards(crmSummary, snapshot), funnel: computeTodayFunnel(view), today, people };
  };
  try {
    const many = await open("many");
    expect(many.deals).toHaveLength(27);
    expect(many.deals.find((deal) => deal.id === "deal-c024")).toMatchObject({ contactName: "Person c024", nextOn: "2027-01-25", suppressed: false });
    expect(many.deals.find((deal) => deal.id === "deal-c000")).toMatchObject({ nextOn: null, suppressed: true });
    expect(many.deals.find((deal) => deal.id === "deal-c100")).toMatchObject({ nextOn: "2027-02-01", suppressed: false });
    expect(many.deals.find((deal) => deal.id === "deal-c101")).toMatchObject({ nextOn: null, suppressed: true });
    expect(many.today).toContain("Showing 100 of 102 contacts.");
    expect(many.today).not.toContain("Person c000");
    expect(many.today).not.toContain("deal-c101");
    expect(many.today).toContain("Person c001");
    expect(many.today).toContain("Follow-Ups Due &amp; Open Deals |25|");
    expect(many.people).toContain("Showing 100 of 102 contacts.");
    expect(many.people).toContain("On hold · contact suppressed");
    expect(many.people).not.toContain("Next: 2027-01-01");

    const ann = await open("ann");
    expect(ann.deals).toMatchObject([{ id: "deal-ann", contactName: "Ann", nextOn: null, suppressed: false }]);
    expect(ann.today).toContain("Bob Stone");
    expect(ann.today.match(/Due 2027-02-03/gu)).toHaveLength(1);
    expect(ann.today).not.toContain("Young Person");
    expect(ann.today).not.toContain("Showing ");
    expect(ann.today).toContain("Hot Replies |3|");
    expect(ann.today).toContain("Carol asks for pricing");
    expect(ann.today).toContain("Gus wrote again");
    expect(ann.today).not.toContain("Please stop emailing me");
    expect(ann.today).not.toContain("Fay is all set");
    expect(ann.today).not.toContain("Erin copy of the triage thread");
    expect(ann.funnel.sent).toBe(0);
    expect(filterLiveActivityItems(ann.liveActivity, "sent_published", "all", "")).toEqual([]);
    const board = buildBoardCards({ ...ann, projectId: "ann", activityItems: ann.liveActivity, assets: [] });
    expect(board.find((card) => card.title === "Draft")).toMatchObject({ column: "backlog", statusBadge: "Draft" });
    const [draft] = ann.liveActivity.filter((item) => item.status === "draft");
    if (!draft) throw new Error("Missing draft");
    expect(computeTodayFunnel({ ...ann, liveActivity: [draft, { ...draft, id: "s", status: "sent" }] }).sent).toBe(1);

    const threads = await open("threads");
    expect(threads.today).toContain("Hot Replies |3|");
    expect(threads.today).not.toMatch(/Hal w|Ivy copy of the triage thread|@jon/u);
    expect(threads.today).toContain("Triage t3");
    expect(threads.today).toContain("Triage t4");
    expect(threads.today).toContain("Ivy has a second question");

    const barred = await open("barred");
    expect(barred.crmSummary.contacts).toMatchObject({ suppressed: 0 });
    expect(barred.deals).toMatchObject([{ id: "deal-cas", nextOn: null, suppressed: true }]);
    expect(barred.today).not.toContain("2027-03-01");
    expect(barred.today).toContain("Due 2027-03-02");
    expect(barred.people).toContain("On hold · contact suppressed");

    const jobs = await open("jobs");
    expect(jobs.deals.map((deal) => [deal.id, deal.nextOn]).sort()).toEqual([
      ["job-0", "2027-01-05"], ["job-1", "2027-01-09"], ["job-2", "2027-01-20"],
    ]);
    expect(jobs.today.match(/Due 2027-01-\d\d/gu)).toEqual(["Due 2027-01-05", "Due 2027-01-07", "Due 2027-01-09", "Due 2027-01-20"]);

    const oss = await open("oss");
    expect(oss.funnel).toMatchObject({ openDeals: 1, won: 1 });
    expect(oss.deals.find((deal) => deal.id === "patch")).toMatchObject({ stage: "merged", stageGroup: "won_lost", stageTone: "ok" });
    expect(oss.deals.find((deal) => deal.id === "open-patch")).toMatchObject({ stageGroup: "research" });
    expect(oss.today).not.toContain("Dev One");
    expect(oss.today).toContain("Dev Two");
  } finally {
    await local.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 240_000);
