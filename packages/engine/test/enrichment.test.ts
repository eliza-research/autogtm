// spec/engine/index.md, "Story: Run free-first enrichment within budget"
import { describe, expect, it } from "vitest";
import { createEngine, createInMemoryDatabase } from "../src/index.ts";
import type { ContactRow } from "../src/index.ts";

describe("Story: Run free-first enrichment within budget", () => {
  it("runs zero-cost tiers first and gates paid BYOK calls on free exhaustion, preview, and budget cap", async () => {
    const db = createInMemoryDatabase();
    const engine = createEngine(db);
    try {
      await engine.setup({ op: "init", name: "EnrichCo", slug: "enrichco" });
      const contact = (
        await engine.crm({ op: "contact.upsert", name: "Unsourced Lead", holds: ["find_email"] })
      ).data?.["contact"] as ContactRow;
      expect(contact.readiness).toBe("needs_email");

      const freePreview = await engine.enrich({ op: "preview", tier: "PublicDnsMx" });
      expect(freePreview.ok).toBe(true);
      expect(freePreview.data?.["freeTier"]).toBe(true);
      expect(freePreview.data?.["estimatedCents"]).toBe(0);

      const freeRun = await engine.enrich({
        op: "run",
        tier: "PublicDnsMx",
        contact_id: contact.id,
        fields: { email: "lead@company.example", catch_all: false },
      });
      expect(freeRun.ok).toBe(true);
      expect(freeRun.data?.["spentCents"]).toBe(0);
      const updated = freeRun.data?.["contact"] as ContactRow;
      expect(updated.email).toBe("lead@company.example");
      expect(updated.readiness).toBe("ready");

      const blockedNoFree = await engine.enrich({
        op: "run",
        tier: "ByokApi",
        provider: "hunter",
        contact_id: contact.id,
        free_exhausted: false,
        previewed: true,
      });
      expect(blockedNoFree.ok).toBe(false);

      const blockedNoPreview = await engine.enrich({
        op: "run",
        tier: "ByokApi",
        provider: "hunter",
        contact_id: contact.id,
        free_exhausted: true,
        previewed: false,
      });
      expect(blockedNoPreview.ok).toBe(false);

      const paidPreview = await engine.enrich({
        op: "preview",
        tier: "ByokApi",
        provider: "hunter",
        count: 1,
        free_exhausted: true,
      });
      expect(paidPreview.ok).toBe(true);
      expect(paidPreview.data?.["estimatedCents"]).toBe(12);
      expect(paidPreview.data?.["permitted"]).toBe(true);

      const paidRun = await engine.enrich({
        op: "run",
        tier: "ByokApi",
        provider: "hunter",
        contact_id: contact.id,
        free_exhausted: true,
        previewed: true,
        fields: { email_status: "vendor_verified", catch_all: true },
      });
      expect(paidRun.ok).toBe(true);
      expect(paidRun.data?.["spentCents"]).toBe(12);

      const blockedOverCap = await engine.enrich({
        op: "run",
        tier: "ByokApi",
        provider: "apollo",
        contact_id: contact.id,
        free_exhausted: true,
        previewed: true,
        estimated_cents: 5000,
      });
      expect(blockedOverCap.ok).toBe(false);

      const runsList = await engine.enrich({ op: "list" });
      expect((runsList.data?.["runs"] as unknown[]).length).toBeGreaterThanOrEqual(5);
    } finally {
      engine.close();
    }
  });
});
