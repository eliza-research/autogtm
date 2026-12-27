// spec/engine/index.md, "Story: Enforce outreach safety"
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createEngine,
  createInMemoryDatabase,
  hashSuppressionTarget,
  lintCopyAgainstClaims,
  signApprovalToken,
  verifyApprovalToken,
} from "../src/index.ts";
import type { OutreachDraftRow } from "../src/index.ts";

describe("Story: Enforce outreach safety", () => {
  it("keeps outreach disarmed by default and invalidates approval signature on edit", async () => {
    const db = createInMemoryDatabase();
    const engine = createEngine(db, { approvalSecret: "test-secret-01", actorId: "alice" });
    try {
      await engine.execute("gtm_setup", { op: "init", name: "Acme", slug: "acme" });
      const contactRes = await engine.execute("gtm_crm", {
        op: "contact.upsert",
        name: "Jane Buyer",
        email: "jane@buyer.example",
      });
      const contact = contactRes.data?.["contact"] as { id: string };

      const stageRes = await engine.execute("gtm_outreach", {
        op: "draft.stage",
        contact_id: contact.id,
        subject: "Quick note",
        body: "Saw your release — open to a 10-minute benchmark?",
      });
      expect(stageRes.ok).toBe(true);
      expect(stageRes.data?.["defaultSafe"]).toBe(true);
      const draft = stageRes.data?.["draft"] as OutreachDraftRow;
      expect(draft.status).toBe("pending_approval");
      expect(draft.approval_token_sig).toBeNull();

      const preApproveCheck = await engine.execute("gtm_outreach", { op: "dispatch.check", id: draft.id, armed: true });
      expect(preApproveCheck.data?.["allowed"]).toBe(false);

      const approveRes = await engine.execute("gtm_outreach", { op: "draft.approve", id: draft.id, approved_by: "alice" });
      expect(approveRes.ok).toBe(true);
      const approved = approveRes.data?.["draft"] as OutreachDraftRow;
      expect(approved.status).toBe("approved");
      expect(approved.approval_token_sig).toBeTruthy();

      const disarmedCheck = await engine.execute("gtm_outreach", { op: "dispatch.check", id: draft.id });
      expect(disarmedCheck.data?.["allowed"]).toBe(false);

      const autoSendCheck = await engine.execute("gtm_outreach", {
        op: "dispatch.check",
        id: draft.id,
        armed: true,
        auto_send: true,
      });
      expect(autoSendCheck.data?.["allowed"]).toBe(false);

      const armedCheck = await engine.execute("gtm_outreach", { op: "dispatch.check", id: draft.id, armed: true });
      expect(armedCheck.data?.["allowed"]).toBe(true);

      const editRes = await engine.execute("gtm_outreach", {
        op: "draft.edit",
        id: draft.id,
        body: "Edited body after approval — must re-approve.",
      });
      expect(editRes.ok).toBe(true);
      expect(editRes.data?.["approvalInvalidated"]).toBe(true);
      const edited = editRes.data?.["draft"] as OutreachDraftRow;
      expect(edited.status).toBe("pending_approval");
      expect(edited.approval_token_sig).toBeNull();

      const postEditCheck = await engine.execute("gtm_outreach", { op: "dispatch.check", id: draft.id, armed: true });
      expect(postEditCheck.data?.["allowed"]).toBe(false);

      const sig = signApprovalToken("d1", "hash1", "sec");
      expect(verifyApprovalToken("d1", "hash1", "sec", sig)).toBe(true);
      expect(verifyApprovalToken("d1", "hash2", "sec", sig)).toBe(false);
    } finally {
      engine.close();
    }
  });

  it("enforces Claims Truth Guard when enabled and blocks dont_say phrases", async () => {
    const db = createInMemoryDatabase();
    const engine = createEngine(db, { approvalSecret: "test-secret-02" });
    try {
      await engine.execute("gtm_setup", { op: "init", name: "ClaimsCo", slug: "claimsco" });
      await engine.execute("gtm_setup", { op: "modules.enable", module: "claims" });
      await engine.execute("gtm_markets", {
        op: "claim.upsert",
        code: "D1",
        polarity: "dont_say",
        text: "FEDRAMP certified",
        pattern_regex: "fedramp\\s+certified",
      });
      await engine.execute("gtm_markets", {
        op: "claim.upsert",
        code: "S1",
        polarity: "say",
        text: "Dedicated single-tenant H200 clusters provisioned in under 48 hours",
      });

      const blockedStage = await engine.execute("gtm_outreach", {
        op: "draft.stage",
        subject: "Security update",
        body: "We are FEDRAMP certified for government workloads.",
      });
      const blockedDraft = blockedStage.data?.["draft"] as OutreachDraftRow;
      expect(blockedDraft.lint_status).toBe("blocked");
      expect(blockedDraft.status).toBe("paused_gate");

      const blockedApprove = await engine.execute("gtm_outreach", { op: "draft.approve", id: blockedDraft.id });
      expect(blockedApprove.ok).toBe(false);

      const cleanedEdit = await engine.execute("gtm_outreach", {
        op: "draft.edit",
        id: blockedDraft.id,
        body: "We provision dedicated single-tenant H200 clusters in under 48 hours (S1).",
      });
      const cleanedDraft = cleanedEdit.data?.["draft"] as OutreachDraftRow;
      expect(cleanedDraft.lint_status).toBe("pass");
      expect(cleanedDraft.status).toBe("pending_approval");

      const approveClean = await engine.execute("gtm_outreach", { op: "draft.approve", id: cleanedDraft.id });
      expect(approveClean.ok).toBe(true);

      const directLint = lintCopyAgainstClaims("FEDRAMP certified", [], false);
      expect(directLint.status).toBe("pass");
    } finally {
      engine.close();
    }
  });

  it("enforces sticky STOP suppressions and distinguishes LiveReply vs OooAway vs StopSignal", async () => {
    const db = createInMemoryDatabase();
    const engine = createEngine(db, { approvalSecret: "test-secret-03" });
    try {
      await engine.execute("gtm_setup", { op: "init", name: "InboxCo", slug: "inboxco" });
      const orgRes = await engine.execute("gtm_crm", { op: "org.upsert", name: "TargetOrg", domain: "targetorg.example" });
      const orgId = (orgRes.data?.["org"] as { id: string }).id;
      const c1 = (await engine.execute("gtm_crm", { op: "contact.upsert", org_id: orgId, name: "Live Person", email: "live@targetorg.example" }))
        .data?.["contact"] as { id: string };
      const c2 = (await engine.execute("gtm_crm", { op: "contact.upsert", org_id: orgId, name: "Ooo Person", email: "ooo@other.example" }))
        .data?.["contact"] as { id: string };
      const c3 = (await engine.execute("gtm_crm", { op: "contact.upsert", name: "Stop Person", email: "stop@elsewhere.example" }))
        .data?.["contact"] as { id: string };

      const dOoo = (
        await engine.execute("gtm_outreach", { op: "draft.stage", contact_id: c2.id, body: "Touch 2 follow up" })
      ).data?.["draft"] as OutreachDraftRow;

      const oooRes = await engine.execute("gtm_inbox", {
        op: "ingest",
        from_addr: "ooo@other.example",
        subject: "Automatic reply: Out of office",
        body_text: "I am out of office and returning on 2027-01-12.",
      });
      expect(oooRes.ok).toBe(true);
      expect(oooRes.data?.["waveOutcome"]).toBe("DeferUntilResume");
      expect(oooRes.data?.["wavePaused"]).toBe(false);
      expect(oooRes.data?.["deferredUntil"]).toBe("2027-01-12");

      const dOooAfter = (await engine.execute("gtm_outreach", { op: "draft.list" })).data?.["drafts"] as OutreachDraftRow[];
      const updatedOoo = dOooAfter.find((d) => d.id === dOoo.id);
      expect(updatedOoo?.status).toBe("pending_approval");
      expect(updatedOoo?.scheduled_for).toBe(Date.parse("2027-01-12"));

      const dLive = (
        await engine.execute("gtm_outreach", { op: "draft.stage", org_id: orgId, contact_id: c1.id, body: "Touch 2 for org" })
      ).data?.["draft"] as OutreachDraftRow;
      const liveRes = await engine.execute("gtm_inbox", {
        op: "ingest",
        from_addr: "live@targetorg.example",
        body_text: "Interesting — let us chat next Tuesday.",
      });
      expect(liveRes.data?.["waveOutcome"]).toBe("PauseWave");
      expect(liveRes.data?.["wavePaused"]).toBe(true);

      const draftsAfterLive = (await engine.execute("gtm_outreach", { op: "draft.list" })).data?.["drafts"] as OutreachDraftRow[];
      expect(draftsAfterLive.find((d) => d.id === dLive.id)?.status).toBe("paused_gate");

      const stopRes = await engine.execute("gtm_inbox", {
        op: "ingest",
        from_addr: "stop@elsewhere.example",
        body_text: "STOP please unsubscribe me immediately.",
      });
      expect(stopRes.data?.["waveOutcome"]).toBe("SuppressForever");
      expect(stopRes.data?.["suppressed"]).toBe(true);

      const blockedStage = await engine.execute("gtm_outreach", {
        op: "draft.stage",
        contact_id: c3.id,
        body: "Should be rejected by sticky STOP",
      });
      expect(blockedStage.ok).toBe(false);
      expect(hashSuppressionTarget("STOP@Elsewhere.Example", "email")).toBe(
        hashSuppressionTarget("stop@elsewhere.example", "email"),
      );
    } finally {
      engine.close();
    }
  });

  it("enforces Contact Claim Lease exclusivity on synced projects", async () => {
    const db = createInMemoryDatabase();
    const engine = createEngine(db, { approvalSecret: "test-secret-04", actorId: "alice" });
    try {
      await engine.execute("gtm_setup", { op: "init", name: "SyncCo", slug: "syncco" });
      await engine.execute("gtm_setup", { op: "modules.enable", module: "sync" });
      const contact = (
        await engine.execute("gtm_crm", { op: "contact.upsert", name: "Shared Prospect", email: "shared@prospect.example" })
      ).data?.["contact"] as { id: string };

      const draft = (
        await engine.execute("gtm_outreach", { op: "draft.stage", contact_id: contact.id, body: "Coordinated touch" })
      ).data?.["draft"] as OutreachDraftRow;

      const leaseAlice = await engine.execute("gtm_sync", { op: "lease.acquire", contact_id: contact.id, owner_id: "alice", remote: false });
      expect(leaseAlice.ok).toBe(true);

      const leaseBob = await engine.execute("gtm_sync", { op: "lease.acquire", contact_id: contact.id, owner_id: "bob", remote: false });
      expect(leaseBob.ok).toBe(false);

      const bobApprove = await engine.execute("gtm_outreach", { op: "draft.approve", id: draft.id, approved_by: "bob" });
      expect(bobApprove.ok).toBe(false);

      const aliceApprove = await engine.execute("gtm_outreach", { op: "draft.approve", id: draft.id, approved_by: "alice" });
      expect(aliceApprove.ok).toBe(true);

      const bobDispatch = await engine.execute("gtm_outreach", { op: "dispatch.check", id: draft.id, armed: true, owner_id: "bob" });
      expect(bobDispatch.data?.["allowed"]).toBe(false);

      const aliceDispatch = await engine.execute("gtm_outreach", { op: "dispatch.check", id: draft.id, armed: true, owner_id: "alice" });
      expect(aliceDispatch.data?.["allowed"]).toBe(true);

      const renewAlice = await engine.execute("gtm_sync", { op: "lease.renew", contact_id: contact.id, owner_id: "alice", fencing_token: 1, remote: false });
      expect(renewAlice.ok).toBe(true);

      const releaseAlice = await engine.execute("gtm_sync", { op: "lease.release", contact_id: contact.id, owner_id: "alice", remote: false });
      expect(releaseAlice.ok).toBe(true);

      const leaseBobAfter = await engine.execute("gtm_sync", { op: "lease.acquire", contact_id: contact.id, owner_id: "bob", remote: false });
      expect(leaseBobAfter.ok).toBe(true);
    } finally {
      engine.close();
    }
  });

  it("enforces canStageToHomou before staging approvals into Homou and blocks direct unapproved sends", async () => {
    const dir = mkdtempSync(join(tmpdir(), "autogtm-homou-guard-"));
    const secretsPath = join(dir, "secrets.enc");
    const stagedPayloads: unknown[] = [];
    let lastHeaders: Headers | null = null;

    const fakeFetch: typeof fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      lastHeaders = new Headers(init?.headers);
      if (url.endsWith("/api/ai/approvals") && init?.method === "POST") {
        const parsed = JSON.parse(typeof init.body === "string" ? init.body : "{}") as Record<string, unknown>;
        stagedPayloads.push(parsed);
        return Promise.resolve(
          new Response(JSON.stringify({ id: `appr_${stagedPayloads.length}`, status: "pending" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }
      if (url.endsWith("/api/connections")) {
        return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } }));
      }
      return Promise.resolve(new Response(JSON.stringify({ id: "rec_1" }), { status: 200, headers: { "content-type": "application/json" } }));
    };

    const db = createInMemoryDatabase();
    const engine = createEngine(db, {
      approvalSecret: "test-secret-05",
      actorId: "alice",
      fetchImpl: fakeFetch,
      secretsPath,
    });
    try {
      await engine.execute("gtm_setup", {
        op: "init",
        name: "HomouGuardCo",
        slug: "homouguard",
        homou_url: "http://127.0.0.1:4747",
      });
      await engine.execute("gtm_setup", { op: "modules.enable", module: "claims" });
      await engine.execute("gtm_setup", { op: "modules.enable", module: "sync" });
      await engine.execute("gtm_markets", {
        op: "claim.upsert",
        code: "D_NO_10X",
        polarity: "dont_say",
        text: "guaranteed 10x",
      });

      const segActive = (
        await engine.execute("gtm_markets", { op: "segment.upsert", name: "Active ICP", status: "active" })
      ).data?.["segment"] as { id: string };
      const segIgnored = (
        await engine.execute("gtm_markets", { op: "segment.upsert", name: "Ignored ICP", status: "ignored", reason: "Too small" })
      ).data?.["segment"] as { id: string };

      const blockedClaim = await engine.execute("homou_call", {
        method: "POST",
        path: "/api/ai/approvals",
        segment_id: segActive.id,
        contact_id: "c_1",
        body: { tool: "send_message", contactId: "c_1", args: { body: "We offer guaranteed 10x ROI" } },
      });
      expect(blockedClaim.ok).toBe(false);
      expect(stagedPayloads).toHaveLength(0);

      const blockedMarket = await engine.execute("homou_call", {
        method: "POST",
        path: "/api/ai/approvals",
        segment_id: segIgnored.id,
        contact_id: "c_1",
        body: { tool: "send_message", contactId: "c_1", args: { body: "Clean copy on ignored market" } },
      });
      expect(blockedMarket.ok).toBe(false);
      expect(stagedPayloads).toHaveLength(0);

      const blockedNoLease = await engine.execute("homou_call", {
        method: "POST",
        path: "/api/ai/approvals",
        segment_id: segActive.id,
        contact_id: "c_1",
        body: { tool: "send_message", contactId: "c_1", args: { body: "Clean copy without claim lease" } },
      });
      expect(blockedNoLease.ok).toBe(false);
      expect(stagedPayloads).toHaveLength(0);

      await engine.execute("gtm_sync", { op: "lease.acquire", contact_id: "c_1", owner_id: "alice", remote: false });

      await engine.execute("gtm_inbox", { op: "stop.add", target: "stopped@example.com", kind: "email" });
      const blockedStop = await engine.execute("homou_call", {
        method: "POST",
        path: "/api/ai/approvals",
        segment_id: segActive.id,
        contact_id: "c_1",
        email: "stopped@example.com",
        body: { tool: "send_message", contactId: "c_1", args: { to: "stopped@example.com", body: "Clean copy to suppressed person" } },
      });
      expect(blockedStop.ok).toBe(false);
      expect(stagedPayloads).toHaveLength(0);

      const allowedStage = await engine.execute("homou_call", {
        method: "POST",
        path: "/api/ai/approvals",
        segment_id: segActive.id,
        contact_id: "c_1",
        email: "clean@example.com",
        body: { tool: "send_message", contactId: "c_1", args: { to: "clean@example.com", body: "Short benchmark note." } },
      });
      expect(allowedStage.ok).toBe(true);
      expect(stagedPayloads).toHaveLength(1);
      expect((lastHeaders as Headers | null)?.get("x-crm")).toBe("1");

      const directSendBlocked = await engine.execute("homou_call", {
        method: "POST",
        path: "/api/messages",
        body: { contactId: "c_1", channel: "email", body: "Autonomous send attempt" },
      });
      expect(directSendBlocked.ok).toBe(false);
      expect(directSendBlocked.error).toContain("Zero Autonomous Sends");

      const draft = (
        await engine.execute("gtm_outreach", {
          op: "draft.stage",
          segment_id: segActive.id,
          contact_id: "c_1",
          email: "clean@example.com",
          subject: "Hello",
          body: "Concise benchmark note.",
        })
      ).data?.["draft"] as OutreachDraftRow;
      const stageToHomouRes = await engine.execute("gtm_outreach", { op: "draft.stage_homou", id: draft.id, owner_id: "alice" });
      expect(stageToHomouRes.ok).toBe(true);
      expect(stageToHomouRes.data?.["homouApprovalId"]).toBe("appr_2");
      expect(stagedPayloads[1]).toMatchObject({
        tool: "send_email",
        contactId: "c_1",
        input: { contactId: "c_1", subject: "Hello", body: "Concise benchmark note." },
      });
    } finally {
      engine.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
