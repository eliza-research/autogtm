// spec/engine/index.md, "Story: Enforce outreach safety"
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { createEngine, migrateV1Database, openDatabase } from "../src/index.ts";

describe("Story: Enforce outreach safety", () => {
  it("migrates v1 SQLite documents cleanly without loss while skipping project_library blobs and sidecars", () => {
    const dir = mkdtempSync(join(tmpdir(), "autogtm-migrate-v1-"));
    const sourcePath = join(dir, "v1-sales.sqlite");
    const targetPath = join(dir, "v2.sqlite");

    try {
      const v1 = new DatabaseSync(sourcePath);
      v1.exec(`
        CREATE TABLE documents (scope TEXT, collection TEXT, key TEXT, data TEXT);
        CREATE TABLE events (id INTEGER PRIMARY KEY, payload TEXT);
        CREATE TABLE project_library (path TEXT PRIMARY KEY, blob TEXT);
      `);
      v1.prepare("INSERT INTO project_library (path, blob) VALUES (?, ?)").run("huge.html", "x".repeat(4096));
      const insert = v1.prepare("INSERT INTO documents (scope, collection, key, data) VALUES (?, ?, ?, ?)");
      insert.run(
        "workspace",
        "product",
        "alpha-compute",
        JSON.stringify({ brief: { id: "alpha-compute", name: "Alpha Compute", url: "https://alphacompute.ai/" } }),
      );
      insert.run(
        "alpha-compute",
        "prospect-segment",
        "ai-labs",
        JSON.stringify({ id: "ai-labs", name: "AI Inference Labs", roles: ["CTO"], pitch: "48h H200" }),
      );
      insert.run(
        "alpha-compute",
        "crm-company",
        "01-advisors",
        JSON.stringify({
          id: "01-advisors",
          data: {
            id: "01-advisors",
            name: "01 Advisors",
            website: "https://01a.com/",
            country: "United States",
            pipelines: { capital: { stage: "deferred", next_action: "Verify fit" } },
          },
        }),
      );
      insert.run(
        "alpha-compute",
        "crm-contact",
        "c-bernt",
        JSON.stringify({
          id: "c-bernt",
          data: {
            id: "c-bernt",
            company_id: "01-advisors",
            name: "Bernt Bornich",
            title: "Founder and CEO",
            email: "bernt@01a.com",
            email_status: "vendor_verified",
            catch_all: true,
          },
        }),
      );
      insert.run(
        "alpha-compute",
        "drafts",
        "d-1",
        JSON.stringify({ contact_id: "c-bernt", subject: "Hello", body: "Intro note", channel: "email" }),
      );
      insert.run(
        "alpha-compute",
        "messages",
        "m-1",
        JSON.stringify({ from: "bernt@01a.com", body: "Looks great", channel: "email" }),
      );
      insert.run(
        "alpha-compute",
        "stops",
        "optout@blocked.example",
        JSON.stringify({ email: "optout@blocked.example", reason: "stop" }),
      );
      insert.run("alpha-compute", "library-import", "lib-1", JSON.stringify({ files: 99 }));
      v1.close();

      const dryReport = migrateV1Database({ sourceDbPath: sourcePath, targetDbPath: targetPath, dryRun: true });
      expect(dryReport.dryRun).toBe(true);
      expect(dryReport.workspaces).toBe(1);
      expect(dryReport.orgs).toBe(1);
      expect(dryReport.contacts).toBe(1);
      expect(dryReport.skippedCollections).toContain("table:project_library");
      expect(dryReport.skippedCollections).toContain("library-import");

      const report = migrateV1Database({ sourceDbPath: sourcePath, targetDbPath: targetPath });
      expect(report.dryRun).toBe(false);
      expect(report.workspaces).toBe(1);
      expect(report.segments).toBe(1);
      expect(report.orgs).toBe(1);
      expect(report.contacts).toBe(1);
      expect(report.entries).toBeGreaterThanOrEqual(1);
      expect(report.drafts).toBe(1);
      expect(report.messages).toBe(1);
      expect(report.suppressions).toBe(1);
      expect(report.targetBytes).toBeGreaterThan(0);

      const migratedDb = openDatabase(targetPath);
      const engine = createEngine(migratedDb);
      try {
        const snap = engine.getDashboardSnapshot("alpha-compute");
        expect(snap?.workspace.name).toBe("Alpha Compute");
        expect(snap?.orgs).toHaveLength(1);
        expect(snap?.contacts).toHaveLength(1);
        expect(snap?.drafts).toHaveLength(1);
        expect(snap?.messages).toHaveLength(1);
        expect(snap?.suppressions).toHaveLength(1);
      } finally {
        engine.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
