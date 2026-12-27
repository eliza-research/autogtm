// spec/engine/index.md, "Story: Run free-first enrichment within budget"
import { describe, expect, it } from "vitest";
import { createEngine, createInMemoryDatabase } from "../src/index.ts";

describe("Story: Run free-first enrichment within budget", () => {
  it("runs zero-cost tiers first, records typed holds, writes back to Homou, and gates paid BYOK calls", async () => {
    const homouPatches: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fakeFetch: typeof fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (init?.method === "PATCH" && url.includes("/api/contacts/")) {
        homouPatches.push({ url, body: JSON.parse(typeof init.body === "string" ? init.body : "{}") as Record<string, unknown> });
      }
      return Promise.resolve(new Response(JSON.stringify({ id: "hc_1" }), { status: 200, headers: { "content-type": "application/json" } }));
    };

    const db = createInMemoryDatabase();
    const engine = createEngine(db, { fetchImpl: fakeFetch });
    try {
      await engine.execute("gtm_setup", { op: "init", name: "EnrichCo", slug: "enrichco", homou_url: "http://127.0.0.1:4747" });
      const contact = (
        await engine.execute("gtm_crm", { op: "contact.upsert", name: "Unsourced Lead", holds: ["find_email"] })
      ).data?.["contact"] as { id: string; readiness: string };
      expect(contact.readiness).toBe("needs_email");

      const freePreview = await engine.execute("gtm_enrich", { op: "preview", tier: "PublicDnsMx" });
      expect(freePreview.ok).toBe(true);
      expect(freePreview.data?.["freeTier"]).toBe(true);
      expect(freePreview.data?.["estimatedCents"]).toBe(0);

      const freeRun = await engine.execute("gtm_enrich", {
        op: "run",
        tier: "PublicDnsMx",
        contact_id: contact.id,
        fields: { email: "lead@company.example", catch_all: false },
      });
      expect(freeRun.ok).toBe(true);
      expect(freeRun.data?.["spentCents"]).toBe(0);
      expect(freeRun.data?.["homouUpdated"]).toBe(true);
      expect(homouPatches.length).toBeGreaterThanOrEqual(1);
      const updated = freeRun.data?.["contact"] as { email: string; readiness: string };
      expect(updated.email).toBe("lead@company.example");
      expect(updated.readiness).toBe("ready");

      const blockedNoFree = await engine.execute("gtm_enrich", {
        op: "run",
        tier: "ByokApi",
        provider: "hunter",
        contact_id: contact.id,
        free_exhausted: false,
        previewed: true,
      });
      expect(blockedNoFree.ok).toBe(false);

      const blockedNoPreview = await engine.execute("gtm_enrich", {
        op: "run",
        tier: "ByokApi",
        provider: "hunter",
        contact_id: contact.id,
        free_exhausted: true,
        previewed: false,
      });
      expect(blockedNoPreview.ok).toBe(false);

      const paidPreview = await engine.execute("gtm_enrich", {
        op: "preview",
        tier: "ByokApi",
        provider: "hunter",
        count: 1,
        free_exhausted: true,
      });
      expect(paidPreview.ok).toBe(true);
      expect(paidPreview.data?.["estimatedCents"]).toBe(12);
      expect(paidPreview.data?.["permitted"]).toBe(true);

      const paidRun = await engine.execute("gtm_enrich", {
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
      const runRow = paidRun.data?.["run"] as { holds_json: string };
      expect(runRow.holds_json).toContain("validate_catch_all");

      const blockedOverCap = await engine.execute("gtm_enrich", {
        op: "run",
        tier: "ByokApi",
        provider: "apollo",
        contact_id: contact.id,
        free_exhausted: true,
        previewed: true,
        estimated_cents: 5000,
      });
      expect(blockedOverCap.ok).toBe(false);

      const runsList = await engine.execute("gtm_enrich", { op: "list" });
      expect((runsList.data?.["runs"] as unknown[]).length).toBeGreaterThanOrEqual(5);
    } finally {
      engine.close();
    }
  });
});
