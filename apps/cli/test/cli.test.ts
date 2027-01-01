// spec/engine/index.md, "Story: Configure composable project modules"
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { formatAutoGtmHelp, runAutoGtmCli, type CliIo } from "../src/index.ts";

const repoRoot = path.resolve(import.meta.dirname, "../../..");
const mainPath = path.resolve(import.meta.dirname, "../src/main.ts");

function createRecorder(): {
  readonly io: CliIo;
  readonly out: () => string;
  readonly err: () => string;
} {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    io: {
      writeOut: (text) => {
        stdout.push(text);
      },
      writeErr: (text) => {
        stderr.push(text);
      },
    },
    out: () => stdout.join(""),
    err: () => stderr.join(""),
  };
}

function parseJsonRecord(raw: string): Record<string, unknown> {
  return JSON.parse(raw) as Record<string, unknown>;
}

describe("AutoGTM v2 CLI", () => {
  test("prints help covering all 11 GTM nouns, Homou domains, and runtime commands", async () => {
    const helpText = formatAutoGtmHelp();
    for (const token of [
      "setup",
      "markets",
      "crm",
      "enrich",
      "signals",
      "outreach",
      "inbox",
      "content",
      "sync",
      "seo",
      "influencer",
      "homou",
      "mcp",
      "connect",
      "migrate-homou",
      "deploy",
    ]) {
      expect(helpText).toContain(token);
    }

    const rec = createRecorder();
    expect(await runAutoGtmCli(["--help"], { rootDir: repoRoot, io: rec.io })).toBe(0);
    expect(rec.out()).toBe(helpText);

    const sub = spawnSync(process.execPath, [mainPath, "--help"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    expect(sub.status).toBe(0);
    expect(sub.stdout).toContain("11 Orthogonal GTM Domain Nouns");
    expect(sub.stdout).toContain("migrate-homou");
    expect(sub.stdout).toContain("deploy");
  });

  // spec/engine/index.md, "Story: Enforce outreach safety"
  test("executes setup, markets, crm, outreach, homou, and sync against a temp SQLite database", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "autogtm-cli-e2e-"));
    const dbPath = path.join(dir, "gtm.sqlite");
    const secretsPath = path.join(dir, "secrets.enc");

    const fakeFetch: typeof fetch = () =>
      Promise.resolve(
        new Response(JSON.stringify({ id: "homou_1", ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );

    const invoke = async (argv: readonly string[]) => {
      const rec = createRecorder();
      const code = await runAutoGtmCli([...argv, "--db", dbPath], {
        rootDir: repoRoot,
        io: rec.io,
        fetchImpl: fakeFetch,
        secretsPath,
      });
      return { code, out: rec.out(), err: rec.err() };
    };

    try {
      const init = await invoke([
        "setup",
        "init",
        "--name",
        "Apex Compute",
        "--slug",
        "apex-compute",
        "--homou-url",
        "http://127.0.0.1:4747",
      ]);
      expect(init.code).toBe(0);
      const initJson = parseJsonRecord(init.out);
      expect(initJson.ok).toBe(true);
      const ws = (initJson.data as Record<string, unknown>).workspace as Record<string, unknown>;
      const workspaceId = String(ws.id);

      const enableClaims = await invoke(["setup", "modules.enable", "--workspace-id", workspaceId, "--module", "claims"]);
      expect(enableClaims.code).toBe(0);

      const seg = await invoke([
        "markets",
        "segment.upsert",
        "--workspace-id",
        workspaceId,
        "--name",
        "AI Infrastructure Teams",
        "--demand-score",
        "92",
      ]);
      expect(seg.code).toBe(0);

      const claim = await invoke([
        "markets",
        "claim.upsert",
        "--workspace-id",
        workspaceId,
        "--code",
        "NO_GUARANTEE",
        "--polarity",
        "dont_say",
        "--text",
        "guaranteed 10x",
      ]);
      expect(claim.code).toBe(0);

      const org = await invoke([
        "crm",
        "org.upsert",
        "--workspace-id",
        workspaceId,
        "--name",
        "Nebula Labs",
        "--domain",
        "nebulalabs.ai",
      ]);
      expect(org.code).toBe(0);
      const orgId = String(((parseJsonRecord(org.out).data as Record<string, unknown>).org as Record<string, unknown>).id);

      const contact = await invoke([
        "crm",
        "contact.upsert",
        "--workspace-id",
        workspaceId,
        "--org-id",
        orgId,
        "--name",
        "Maya Chen",
        "--email",
        "maya@nebulalabs.ai",
      ]);
      expect(contact.code).toBe(0);
      const contactId = String(
        ((parseJsonRecord(contact.out).data as Record<string, unknown>).contact as Record<string, unknown>).id,
      );

      const blockedDraft = await invoke([
        "outreach",
        "draft.stage",
        "--workspace-id",
        workspaceId,
        "--contact-id",
        contactId,
        "--subject",
        "GPU clusters",
        "--body",
        "We offer guaranteed 10x speedup.",
      ]);
      expect(blockedDraft.code).toBe(0);
      const blockedDraftObj = (parseJsonRecord(blockedDraft.out).data as Record<string, unknown>).draft as Record<string, unknown>;
      expect(blockedDraftObj.lint_status).toBe("blocked");

      const cleanDraft = await invoke([
        "outreach",
        "draft.stage",
        "--workspace-id",
        workspaceId,
        "--contact-id",
        contactId,
        "--subject",
        "Cluster telemetry",
        "--body",
        "Saw your inference benchmark notes and wanted to share a 3-line summary.",
      ]);
      expect(cleanDraft.code).toBe(0);
      const draftId = String(
        ((parseJsonRecord(cleanDraft.out).data as Record<string, unknown>).draft as Record<string, unknown>).id,
      );

      const approve = await invoke([
        "outreach",
        "draft.approve",
        "--workspace-id",
        workspaceId,
        "--draft-id",
        draftId,
      ]);
      expect(approve.code).toBe(1);
      expect(approve.err).toContain("a person says yes in Homou under For review");
      const typo = await invoke(["outreach", "draft.list", "--workspace-id", workspaceId, "--statsu", "approved"]);
      expect(typo.code).toBe(1);
      expect(typo.err).toContain('gtm_outreach does not know \\"statsu\\"');

      const dispatchCheck = await invoke([
        "outreach",
        "dispatch.check",
        "--workspace-id",
        workspaceId,
        "--draft-id",
        draftId,
      ]);
      expect(dispatchCheck.code).toBe(0);
      const dispatchData = parseJsonRecord(dispatchCheck.out).data as Record<string, unknown>;
      expect(dispatchData.allowed).toBe(false);
      expect(dispatchData.checks).toMatchObject({ armed: false, approvalOk: false });

      const homouCall = await invoke(["homou", "call", "--method", "GET", "--path", "/api/connections", "--workspace-id", workspaceId]);
      expect(homouCall.code).toBe(0);

      const syncConfig = await invoke(["sync", "config", "--workspace-id", workspaceId]);
      expect(syncConfig.code).toBe(0);
      expect((parseJsonRecord(syncConfig.out).data as Record<string, unknown>).sync_url).toBe("https://autogtm.xyz");

      const shareWhileOff = await invoke(["sync", "share", "--workspace-id", workspaceId]);
      expect(shareWhileOff.code).toBe(1);
      expect(shareWhileOff.err).toContain("Team sharing is off");
      await invoke(["setup", "modules.enable", "--workspace-id", workspaceId, "--module", "sync"]);
      const syncShare = await invoke(["sync", "share", "--workspace-id", workspaceId]);
      expect(syncShare.code).toBe(0);
      const shareData = parseJsonRecord(syncShare.out).data as Record<string, unknown>;
      expect(String(shareData.secret_key)).toMatch(/^agtm_sec_/);
      expect(String(shareData.sync_url)).toBe("https://autogtm.xyz");

      const customSync = await invoke([
        "sync",
        "config",
        "--workspace-id",
        workspaceId,
        "--url",
        "https://sync.example.workers.dev",
      ]);
      expect(customSync.code).toBe(0);
      expect((parseJsonRecord(customSync.out).data as Record<string, unknown>).sync_url).toBe(
        "https://sync.example.workers.dev",
      );

      const connect = await invoke(["connect", "--client", "all"]);
      expect(connect.code).toBe(0);
      expect(parseJsonRecord(connect.out).ok).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test("handles deploy --dry-run, Alchemy subprocess dispatch, flag validation, and --verify", async () => {
    const emptyHome = fs.mkdtempSync(path.join(os.tmpdir(), "autogtm-no-cf-home-"));
    try {
      const offlinePlan = createRecorder();
      expect(
        await runAutoGtmCli(["deploy", "--dry-run", "--stage", "staging", "--json"], {
          rootDir: repoRoot,
          io: offlinePlan.io,
          env: { PATH: process.env.PATH },
          homeDir: emptyHome,
        }),
      ).toBe(0);
      expect(parseJsonRecord(offlinePlan.out())).toMatchObject({
        ok: true,
        command: "deploy",
        data: {
          action: "plan",
          mode: "offline-dry-run",
          stage: "staging",
          stageKind: "staging",
          config: "alchemy.run.ts",
          exitCode: 0,
        },
      });
    } finally {
      fs.rmSync(emptyHome, { recursive: true, force: true });
    }

    const fakeRepo = fs.mkdtempSync(path.join(os.tmpdir(), "autogtm-deploy-stub-"));
    try {
      fs.writeFileSync(path.join(fakeRepo, "alchemy.run.ts"), "export default {};\n");
      const binDir = path.join(fakeRepo, "node_modules", ".bin");
      fs.mkdirSync(binDir, { recursive: true });
      const fakeAlchemy = path.join(binDir, "alchemy");
      fs.writeFileSync(
        fakeAlchemy,
        [
          "#!/bin/sh",
          'printf "FAST=%s ARGS=%s\\n" "$ALCHEMY_FAST_DISTILLED" "$*"',
        ].join("\n"),
        { mode: 0o755 },
      );

      const liveDryRun = createRecorder();
      expect(
        await runAutoGtmCli(["deploy", "--dry-run", "--stage", "staging", "--json"], {
          rootDir: fakeRepo,
          io: liveDryRun.io,
          env: { PATH: process.env.PATH, CLOUDFLARE_API_TOKEN: "test-token" },
        }),
      ).toBe(0);
      const livePayload = parseJsonRecord(liveDryRun.out());
      expect(livePayload).toMatchObject({
        ok: true,
        command: "deploy",
        data: {
          action: "plan",
          mode: "alchemy",
          stage: "staging",
          stageKind: "staging",
          config: "alchemy.run.ts",
          exitCode: 0,
        },
      });
      const output = String((livePayload.data as Record<string, unknown>).output);
      expect(output).toContain("FAST=1");
      expect(output).toContain("--fast-distilled plan --stage staging --config");
      expect(output).toContain("alchemy.run.ts");

      const destroy = async (...flags: string[]) => {
        const rec = createRecorder();
        const code = await runAutoGtmCli(["deploy", "--destroy", "--json", ...flags], { rootDir: fakeRepo, io: rec.io, env: { PATH: process.env.PATH } });
        return { code, ...parseJsonRecord(rec.out()) };
      };
      fs.writeFileSync(fakeAlchemy, `#!/bin/sh\necho "$*" >> ${path.join(fakeRepo, "calls")}\n`);
      for (const flags of [[], ["--confirm", "staging"], ["--confirm", "yes"]]) {
        expect(await destroy("--stage", "production", ...flags)).toMatchObject({ code: 2, ok: false, error: expect.stringContaining("--confirm production") as string });
      }
      expect(fs.existsSync(path.join(fakeRepo, "calls"))).toBe(false);
      expect(await destroy("--stage", "production", "--confirm", "production")).toMatchObject({ code: 0, data: { action: "destroy", stage: "production" } });
      expect(await destroy("--stage", "staging")).toMatchObject({ code: 0, data: { action: "destroy", stage: "staging" } });
      expect(fs.readFileSync(path.join(fakeRepo, "calls"), "utf8").match(/destroy --stage \w+/g)).toEqual(["destroy --stage production", "destroy --stage staging"]);
    } finally {
      fs.rmSync(fakeRepo, { recursive: true, force: true });
    }

    for (const conflictArgv of [
      ["deploy", "--dry-run", "--destroy", "--json"],
      ["deploy", "--dry-run", "--verify", "--json"],
      ["deploy", "--destroy", "--verify", "--json"],
      ["deploy", "staging", "--json"],
      ["deploy", "--url", "https://example.com", "--json"],
      ["deploy", "--stage=", "--json"],
      ["deploy", "--confirm", "production", "--json"],
    ]) {
      const rec = createRecorder();
      expect(await runAutoGtmCli(conflictArgv, { rootDir: repoRoot, io: rec.io })).toBe(2);
      expect(parseJsonRecord(rec.out())).toMatchObject({ ok: false, command: "deploy" });
    }

    const server = http.createServer((req, res) => {
      const healthy = req.url === "/health";
      res.writeHead(healthy ? 200 : 404, { "content-type": "application/json" });
      res.end(JSON.stringify(healthy ? { ok: true, service: "autogtm-sync", version: 2 } : { ok: false, error: "not_found" }));
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    try {
      const { port } = server.address() as AddressInfo;
      const verified = createRecorder();
      expect(
        await runAutoGtmCli(
          ["deploy", "--verify", "--url", `http://127.0.0.1:${String(port)}`, "--stage", "staging", "--json"],
          { rootDir: repoRoot, io: verified.io },
        ),
      ).toBe(0);
      expect(parseJsonRecord(verified.out())).toMatchObject({
        ok: true,
        command: "deploy",
        data: {
          stage: "staging",
          stageKind: "staging",
          mode: "verify",
          receipt: { ok: true },
        },
      });
    } finally {
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    }
  });

  test("returns clean non-zero exit codes on invalid subcommands", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "autogtm-cli-invalid-"));
    const dbPath = path.join(dir, "invalid.sqlite");
    try {
      const rec = createRecorder();
      expect(await runAutoGtmCli(["not-a-command", "--db", dbPath], { rootDir: repoRoot, io: rec.io })).toBe(1);
      expect(rec.err()).toContain("Unknown command");

      const sub = spawnSync(process.execPath, [mainPath, "not-a-command", "--db", dbPath], {
        cwd: repoRoot,
        encoding: "utf8",
      });
      expect(sub.status).toBe(1);
      expect(sub.stderr).toContain("Unknown command");

      const oldFile = path.join(dir, "v2.sqlite");
      const migrate = spawnSync(process.execPath, [mainPath, "migrate-homou", "--source", oldFile, "--dry-run"], { cwd: repoRoot, encoding: "utf8" });
      expect(migrate.status).toBe(1);
      expect(migrate.stderr).toBe(`There is no old database at ${oldFile}, so there is nothing to move\n`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
