// spec/engine/index.md, "Story: Enforce outreach safety"
import { describe, expect, it } from "vitest";
import {
  createEngine,
  createInMemoryDatabase,
  hashSuppressionTarget,
  lintCopyAgainstClaims,
  signApprovalToken,
  verifyApprovalToken,
} from "../src/index.ts";
import type { ContactRow, OutreachDraftRow } from "../src/index.ts";

describe("Story: Enforce outreach safety", () => {
  it("keeps outreach disarmed by default and invalidates approval signature on edit", async () => {
    const db = createInMemoryDatabase();
    const engine = createEngine(db, { approvalSecret: "test-secret-01", actorId: "alice" });
    try {
      await engine.setup({ op: "init", name: "Acme", slug: "acme" });
      const contactRes = await engine.crm({
        op: "contact.upsert",
        name: "Jane Buyer",
        email: "jane@buyer.example",
      });
      const contact = contactRes.data?.["contact"] as ContactRow;

      const stageRes = await engine.outreach({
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

      const preApproveCheck = await engine.outreach({ op: "dispatch.check", id: draft.id, armed: true });
      expect(preApproveCheck.data?.["allowed"]).toBe(false);

      const approveRes = await engine.outreach({ op: "draft.approve", id: draft.id, approved_by: "alice" });
      expect(approveRes.ok).toBe(true);
      const approved = approveRes.data?.["draft"] as OutreachDraftRow;
      expect(approved.status).toBe("approved");
      expect(approved.approval_token_sig).toBeTruthy();

      const disarmedCheck = await engine.outreach({ op: "dispatch.check", id: draft.id });
      expect(disarmedCheck.data?.["allowed"]).toBe(false);

      const autoSendCheck = await engine.outreach({
        op: "dispatch.check",
        id: draft.id,
        armed: true,
        auto_send: true,
      });
      expect(autoSendCheck.data?.["allowed"]).toBe(false);

      const armedCheck = await engine.outreach({ op: "dispatch.check", id: draft.id, armed: true });
      expect(armedCheck.data?.["allowed"]).toBe(true);

      const editRes = await engine.outreach({
        op: "draft.edit",
        id: draft.id,
        body: "Edited body after approval — must re-approve.",
      });
      expect(editRes.ok).toBe(true);
      expect(editRes.data?.["approvalInvalidated"]).toBe(true);
      const edited = editRes.data?.["draft"] as OutreachDraftRow;
      expect(edited.status).toBe("pending_approval");
      expect(edited.approval_token_sig).toBeNull();

      const postEditCheck = await engine.outreach({ op: "dispatch.check", id: draft.id, armed: true });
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
      await engine.setup({ op: "init", name: "ClaimsCo", slug: "claimsco" });
      await engine.setup({ op: "modules.enable", module: "claims" });
      await engine.markets({
        op: "claim.upsert",
        code: "D1",
        polarity: "dont_say",
        text: "FEDRAMP certified",
        pattern_regex: "fedramp\\s+certified",
      });
      await engine.markets({
        op: "claim.upsert",
        code: "S1",
        polarity: "say",
        text: "Dedicated single-tenant H200 clusters provisioned in under 48 hours",
      });

      const blockedStage = await engine.outreach({
        op: "draft.stage",
        subject: "Security update",
        body: "We are FEDRAMP certified for government workloads.",
      });
      const blockedDraft = blockedStage.data?.["draft"] as OutreachDraftRow;
      expect(blockedDraft.lint_status).toBe("blocked");
      expect(blockedDraft.status).toBe("paused_gate");

      const blockedApprove = await engine.outreach({ op: "draft.approve", id: blockedDraft.id });
      expect(blockedApprove.ok).toBe(false);

      const cleanedEdit = await engine.outreach({
        op: "draft.edit",
        id: blockedDraft.id,
        body: "We provision dedicated single-tenant H200 clusters in under 48 hours (S1).",
      });
      const cleanedDraft = cleanedEdit.data?.["draft"] as OutreachDraftRow;
      expect(cleanedDraft.lint_status).toBe("pass");
      expect(cleanedDraft.status).toBe("pending_approval");

      const approveClean = await engine.outreach({ op: "draft.approve", id: cleanedDraft.id });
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
      await engine.setup({ op: "init", name: "InboxCo", slug: "inboxco" });
      const orgRes = await engine.crm({ op: "org.upsert", name: "TargetOrg", domain: "targetorg.example" });
      const orgId = (orgRes.data?.["org"] as { id: string }).id;
      const c1 = (await engine.crm({ op: "contact.upsert", org_id: orgId, name: "Live Person", email: "live@targetorg.example" }))
        .data?.["contact"] as ContactRow;
      const c2 = (await engine.crm({ op: "contact.upsert", org_id: orgId, name: "Ooo Person", email: "ooo@other.example" }))
        .data?.["contact"] as ContactRow;
      const c3 = (await engine.crm({ op: "contact.upsert", name: "Stop Person", email: "stop@elsewhere.example" }))
        .data?.["contact"] as ContactRow;

      const dOoo = (
        await engine.outreach({ op: "draft.stage", contact_id: c2.id, body: "Touch 2 follow up" })
      ).data?.["draft"] as OutreachDraftRow;

      const oooRes = await engine.inbox({
        op: "ingest",
        from_addr: "ooo@other.example",
        subject: "Automatic reply: Out of office",
        body_text: "I am out of office and returning on 2027-01-12.",
      });
      expect(oooRes.ok).toBe(true);
      expect(oooRes.data?.["waveOutcome"]).toBe("DeferUntilResume");
      expect(oooRes.data?.["wavePaused"]).toBe(false);
      expect(oooRes.data?.["deferredUntil"]).toBe("2027-01-12");

      const dOooAfter = (await engine.outreach({ op: "draft.list" })).data?.["drafts"] as OutreachDraftRow[];
      const updatedOoo = dOooAfter.find((d) => d.id === dOoo.id);
      expect(updatedOoo?.status).toBe("pending_approval");
      expect(updatedOoo?.scheduled_for).toBe(Date.parse("2027-01-12"));

      const dLive = (
        await engine.outreach({ op: "draft.stage", org_id: orgId, contact_id: c1.id, body: "Touch 2 for org" })
      ).data?.["draft"] as OutreachDraftRow;
      const liveRes = await engine.inbox({
        op: "ingest",
        from_addr: "live@targetorg.example",
        body_text: "Interesting — let us chat next Tuesday.",
      });
      expect(liveRes.data?.["waveOutcome"]).toBe("PauseWave");
      expect(liveRes.data?.["wavePaused"]).toBe(true);

      const draftsAfterLive = (await engine.outreach({ op: "draft.list" })).data?.["drafts"] as OutreachDraftRow[];
      expect(draftsAfterLive.find((d) => d.id === dLive.id)?.status).toBe("paused_gate");

      const stopRes = await engine.inbox({
        op: "ingest",
        from_addr: "stop@elsewhere.example",
        body_text: "STOP please unsubscribe me immediately.",
      });
      expect(stopRes.data?.["waveOutcome"]).toBe("SuppressForever");
      expect(stopRes.data?.["suppressed"]).toBe(true);

      const blockedStage = await engine.outreach({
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
      await engine.setup({ op: "init", name: "SyncCo", slug: "syncco" });
      await engine.setup({ op: "modules.enable", module: "sync" });
      const contact = (
        await engine.crm({ op: "contact.upsert", name: "Shared Prospect", email: "shared@prospect.example" })
      ).data?.["contact"] as ContactRow;

      const draft = (
        await engine.outreach({ op: "draft.stage", contact_id: contact.id, body: "Coordinated touch" })
      ).data?.["draft"] as OutreachDraftRow;

      const leaseAlice = await engine.sync({ op: "lease.acquire", contact_id: contact.id, owner_id: "alice" });
      expect(leaseAlice.ok).toBe(true);

      const leaseBob = await engine.sync({ op: "lease.acquire", contact_id: contact.id, owner_id: "bob" });
      expect(leaseBob.ok).toBe(false);

      const bobApprove = await engine.outreach({ op: "draft.approve", id: draft.id, approved_by: "bob" });
      expect(bobApprove.ok).toBe(false);

      const aliceApprove = await engine.outreach({ op: "draft.approve", id: draft.id, approved_by: "alice" });
      expect(aliceApprove.ok).toBe(true);

      const bobDispatch = await engine.outreach({ op: "dispatch.check", id: draft.id, armed: true, owner_id: "bob" });
      expect(bobDispatch.data?.["allowed"]).toBe(false);

      const aliceDispatch = await engine.outreach({ op: "dispatch.check", id: draft.id, armed: true, owner_id: "alice" });
      expect(aliceDispatch.data?.["allowed"]).toBe(true);

      const renewAlice = await engine.sync({ op: "lease.renew", contact_id: contact.id, owner_id: "alice", fencing_token: 1 });
      expect(renewAlice.ok).toBe(true);

      const releaseAlice = await engine.sync({ op: "lease.release", contact_id: contact.id, owner_id: "alice" });
      expect(releaseAlice.ok).toBe(true);

      const leaseBobAfter = await engine.sync({ op: "lease.acquire", contact_id: contact.id, owner_id: "bob" });
      expect(leaseBobAfter.ok).toBe(true);
    } finally {
      engine.close();
    }
  });

  it("blocks outreach staging, signal promotion, approval, and dispatch for non-active markets", async () => {
    const db = createInMemoryDatabase();
    const engine = createEngine(db, { approvalSecret: "test-secret-05", actorId: "alice" });
    try {
      await engine.setup({ op: "init", name: "MarketGuardCo", slug: "marketguard" });
      const segRes = await engine.markets({
        op: "segment.upsert",
        name: "Low ACV Hobbyists",
        pipeline_slug: "sales",
        status: "active",
        icp_summary: "Small hobby accounts",
      });
      expect(segRes.ok).toBe(true);
      const segId = (segRes.data?.["segment"] as { id: string }).id;

      const ignoreRes = await engine.markets({
        op: "segment.set_status",
        id: segId,
        status: "ignored",
        reason: "Below minimum contract size",
      });
      expect(ignoreRes.ok).toBe(true);
      expect(ignoreRes.data?.["eligibleForOutreach"]).toBe(false);
      expect((ignoreRes.data?.["segment"] as { ignored_reason: string }).ignored_reason).toBe(
        "Below minimum contract size",
      );

      const stageIgnored = await engine.outreach({
        op: "draft.stage",
        segment_id: segId,
        body: "Should be blocked because market is ignored",
      });
      expect(stageIgnored.ok).toBe(false);
      expect(stageIgnored.error).toContain("ignored");

      const sigRes = await engine.signals({
        op: "record",
        segment_id: segId,
        summary: "Signal on ignored market",
      });
      const sigId = (sigRes.data?.["signal"] as { id: string }).id;
      const promoteIgnored = await engine.signals({ op: "stage_draft", signal_id: sigId });
      expect(promoteIgnored.ok).toBe(false);

      await engine.markets({ op: "segment.set_status", id: segId, status: "paused" });
      const stagePaused = await engine.outreach({
        op: "draft.stage",
        segment_id: segId,
        body: "Should be blocked because market is paused",
      });
      expect(stagePaused.ok).toBe(false);

      const activateRes = await engine.markets({ op: "segment.set_status", id: segId, status: "active" });
      expect(activateRes.ok).toBe(true);
      expect((activateRes.data?.["segment"] as { ignored_reason: string | null }).ignored_reason).toBeNull();

      const stageActive = await engine.outreach({
        op: "draft.stage",
        segment_id: segId,
        body: "Allowed because market is active",
      });
      expect(stageActive.ok).toBe(true);
      const draftId = (stageActive.data?.["draft"] as OutreachDraftRow).id;

      await engine.markets({ op: "segment.set_status", id: segId, status: "ignored", reason: "Deprioritized" });
      const approveAfterIgnore = await engine.outreach({ op: "draft.approve", id: draftId });
      expect(approveAfterIgnore.ok).toBe(false);

      const checkAfterIgnore = await engine.outreach({ op: "dispatch.check", id: draftId, armed: true });
      expect(checkAfterIgnore.data?.["allowed"]).toBe(false);
    } finally {
      engine.close();
    }
  });
});
