// spec/engine/index.md, "Story: Run free-first enrichment within budget"
import { describe, expect, it } from "vitest";
import { createEngine, createInMemoryDatabase } from "../src/index.ts";
import { engineWithHomou } from "./fake-homou.ts";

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
        fields: { email: "lead@company.example", email_status: "published", catch_all: false },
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

      const tregPreview = await engine.execute("gtm_enrich", { op: "preview", tier: "ByokApi", count: 4, free_exhausted: true });
      expect(tregPreview.data).toMatchObject({ provider: "treg", estimatedCents: 12, permitted: true });
      const rowsPreview = await engine.execute("gtm_enrich", { op: "preview", tier: "ByokApi", estimated_cents: 40, free_exhausted: true });
      expect(rowsPreview.data).toMatchObject({ provider: "treg", estimatedCents: 40 });
      const keywordLookup = await engine.execute("gtm_enrich", {
        op: "run",
        tier: "ByokApi",
        free_exhausted: true,
        previewed: true,
        estimated_cents: 5,
        fields: { purpose: "keyword volume", keywords: 3 },
        provenance_url: "https://treg.to/",
      });
      expect(keywordLookup.data).toMatchObject({ run: { provider: "treg", cost_cents: 5, homou_contact_id: null, holds_json: "[]" }, spentCents: 17, contact: null });

      const runsList = await engine.execute("gtm_enrich", { op: "list" });
      expect((runsList.data?.["runs"] as unknown[]).length).toBeGreaterThanOrEqual(6);
    } finally {
      engine.close();
    }
  });

  it("keeps a verified address when a run finds something else, and says when it found nothing", async () => {
    const homou = await engineWithHomou();
    try {
      const { contact } = (await homou.run("gtm_crm", {
        op: "contact.upsert",
        name: "Vic Tor",
        email: "vic@acme.example",
        email_status: "vendor_verified",
      })) as { contact: { id: string } };
      const run = { op: "run", tier: "AgentResearch", contact_id: contact.id };
      expect(await homou.run("gtm_enrich", { ...run, fields: { title: "VP Infra", line_level: "atl" } })).toMatchObject({
        run: { status: "hit", provider: "agent_research" },
        contact: { email: "vic@acme.example", email_status: "vendor_verified", title: "VP Infra", line_level: "atl", holds: [], readiness: "ready" },
      });
      expect(await homou.run("gtm_enrich", { ...run, fields: { email: "v.tor@acme.example", email_status: "inferred_only" } })).toMatchObject({
        contact: { email: "vic@acme.example", email_status: "vendor_verified", inferred_email: "v.tor@acme.example" },
      });
      expect(await homou.run("gtm_enrich", { op: "run", tier: "PublicDnsMx" })).toMatchObject({ run: { status: "miss", holds_json: "[]" } });

      const guessed = (await homou.run("gtm_crm", {
        op: "contact.upsert",
        name: "Gus Guess",
        email: "gus@acme.example",
        email_status: "inferred_only",
      })) as { contact: { id: string } };
      const verified = await homou.run("gtm_enrich", { ...run, contact_id: guessed.contact.id, fields: { email_status: "vendor_verified" } });
      expect(verified).toMatchObject({ contact: { email: "gus@acme.example", inferred_email: null, readiness: "ready" } });
    } finally {
      homou.close();
    }
  });

  it("takes the budget and the price from the project, never from the caller, and refuses unknown tiers", async () => {
    const homou = await engineWithHomou();
    try {
      const paid = { op: "run", tier: "ByokApi", provider: "apollo", free_exhausted: true, previewed: true, fields: { title: "CTO" } };
      expect((await homou.engine.execute("gtm_enrich", { ...paid, estimated_cents: 0, budget_cap_cents: 0 })).ok).toBe(false);
      expect(await homou.run("gtm_enrich", { ...paid, estimated_cents: 0, budget_cap_cents: 999_999 })).toMatchObject({
        run: { cost_cents: 15 },
        budgetCapCents: 2500,
      });
      await homou.run("gtm_setup", { op: "budget.set", budget_cap_cents: 20 });
      expect((await homou.engine.execute("gtm_enrich", { ...paid, budget_cap_cents: 5000 })).error).toContain("remaining budget (5c)");
      expect((await homou.engine.execute("gtm_enrich", { ...paid, tier: "byok" })).error).toContain("Unknown tier");
    } finally {
      homou.close();
    }
  });
});
