import { DatabaseSync } from "node:sqlite";
import {
  type CrmDirectoryContact,
  type GojiberryApprovalItem,
  type GojiberryClipCampaign,
  type GojiberryCompanyWave,
  type GojiberryContentFormat,
  type GojiberryContentItem,
  type GojiberryCuaAction,
  type GojiberryPixelAlert,
  type GojiberryPixelTotals,
  type GojiberrySignalItem,
  type GojiberrySnapshot,
  type GojiberryVariantMetric,
  type GojiberryWarmTouch,
  type GojiberryWaveSlot,
  type GojiberryWowTracker,
} from "../src/console/gojiberry-types.ts";
import { readActivityFromDb } from "./hq-activity.ts";
import { hasVerifiedCuaScreenshot, readAccountRosterFromDb } from "./hq-roster.ts";
import { readTriageFromDb } from "./hq-triage.ts";
import { bool, isRecord, num, optBool, optNum, optStr, str, strList } from "./ledger-reader.ts";

const BURST_DEDUP_MS = 5_000;
const HIGH_INTENT_THRESHOLD = 3;

function readCollectionDocs(db: DatabaseSync, scope: string, collection: string): Record<string, unknown>[] {
  const rows = db
    .prepare("SELECT data FROM documents WHERE scope=? AND collection=? AND version=1 ORDER BY rowid")
    .all(scope, collection) as Array<{ data?: unknown }>;
  const docs: Record<string, unknown>[] = [];
  for (const row of rows) {
    if (typeof row.data !== "string") continue;
    try {
      const parsed: unknown = JSON.parse(row.data);
      if (isRecord(parsed)) docs.push(parsed);
    } catch {
      continue;
    }
  }
  return docs;
}

// spec/app/index.md, "Story: Browse the workspace"
export function readCrmStops(db: DatabaseSync, productId: string) {
  const erased = new Set<string>();
  const suppressed = new Set<string>();
  for (const row of db.prepare(`
    SELECT json_extract(r.data, '$.contactId') AS id, f.key AS forgotten,
      json_extract(s.data, '$.reason') AS reason, json_extract(s.data, '$.erased') AS erased
    FROM documents r
    LEFT JOIN documents f ON f.scope=r.scope AND f.collection='crm-forgotten' AND f.key=r.key
    LEFT JOIN documents s ON s.scope='workspace' AND s.collection='suppression' AND s.key=r.key
    WHERE r.scope=? AND r.collection='crm-route' AND r.version=1 AND (f.key IS NOT NULL OR s.key IS NOT NULL)
  `).iterate(productId)) {
    if (row.forgotten || row.erased || row.reason === "erased") erased.add(str(row.id));
    else suppressed.add(str(row.id));
  }
  return { erased, suppressed };
}

// spec/app/index.md, "Story: Browse the workspace"
function readCrmPeople(db: DatabaseSync, productId: string): CrmDirectoryContact[] {
  const { erased, suppressed } = readCrmStops(db, productId);
  const people: CrmDirectoryContact[] = [];
  for (const row of db.prepare(`
    SELECT p.data, json_extract(c.data, '$.data.name') AS company
    FROM documents p
    LEFT JOIN documents c ON c.scope=p.scope AND c.collection='crm-company' AND c.version=1
      AND c.key=json_extract(p.data, '$.data.company_id')
    LEFT JOIN documents f ON f.scope=p.scope AND f.collection='crm-forgotten' AND f.key=p.key
    WHERE p.scope=? AND p.collection='crm-contact' AND p.version=1 AND f.key IS NULL
    ORDER BY p.rowid
  `).iterate(productId)) {
    const doc: unknown = JSON.parse(str(row.data));
    if (!isRecord(doc) || doc.erased || !isRecord(doc.data)) continue;
    const data = doc.data;
    const id = str(doc.id);
    const name = str(data.name).trim();
    if (!id || !name || data.erased || erased.has(id) || (data.id !== undefined && data.id !== id)) continue;
    const holds = new Set<string>();
    if (suppressed.has(id)) holds.add("Suppressed");
    if (str(data.restriction)) holds.add(str(data.restriction).replaceAll("_", " "));
    if (data.review_decision === "hold" || data.review_decision === "skip") holds.add("Review decision · " + data.review_decision);
    if (Array.isArray(data.holds)) {
      for (const hold of data.holds) {
        const code = isRecord(hold) ? str(hold.code) : str(hold);
        holds.add(code.replaceAll("_", " ") || "Review required");
      }
    }
    people.push({
      id, name, company: str(row.company) || str(data.company_id) || "—", title: str(data.title) || null,
      email: str(data.email) || null, linkedin: str(data.linkedin) || null, holds: [...holds],
    });
  }
  return people;
}

function parseSignals(docs: readonly Record<string, unknown>[]): GojiberrySignalItem[] {
  return docs
    .map((doc): GojiberrySignalItem => ({
      id: str(doc.id),
      kind: str(doc.kind),
      company: str(doc.company),
      companyDomain: optStr(doc.companyDomain),
      personName: optStr(doc.personName),
      personTitle: optStr(doc.personTitle),
      email: optStr(doc.email),
      linkedin: optStr(doc.linkedin),
      xHandle: optStr(doc.xHandle),
      vertical: optStr(doc.vertical),
      summary: str(doc.summary),
      sourceUrl: optStr(doc.sourceUrl),
      keywords: strList(doc.keywords),
      employeeRange: optStr(doc.employeeRange),
      foundedYear: optNum(doc.foundedYear),
      activelyHiring: optBool(doc.activelyHiring),
      geography: optStr(doc.geography),
      observedAt: num(doc.observedAt),
      relevance: num(doc.relevance),
      authority: num(doc.authority),
      intent: num(doc.intent),
      compositeScore: num(doc.compositeScore),
      tier: doc.tier === "hot" ? "hot" : doc.tier === "warm" ? "warm" : "watch",
      excluded: bool(doc.excluded),
      whySurfaced: strList(doc.whySurfaced),
    }))
    .filter((item) => !item.excluded)
    .sort((a, b) => b.compositeScore - a.compositeScore || b.observedAt - a.observedAt || a.id.localeCompare(b.id));
}

function parseSlots(raw: unknown): GojiberryWaveSlot[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRecord).map((slot) => ({
    id: str(slot.id),
    leadId: str(slot.leadId),
    contactId: optStr(slot.contactId),
    name: str(slot.name),
    title: str(slot.title),
    email: optStr(slot.email),
    linkedin: optStr(slot.linkedin),
    xHandle: optStr(slot.xHandle),
    waveTier: slot.waveTier === 1 ? 1 : slot.waveTier === 2 ? 2 : 3,
    status: str(slot.status, "queued"),
    warmTouchId: optStr(slot.warmTouchId),
    warmCompletedAt: optNum(slot.warmCompletedAt),
    warmSkipped: bool(slot.warmSkipped),
    lastContactedAt: optNum(slot.lastContactedAt),
    actionId: optStr(slot.actionId),
    copyVariant: optStr(slot.copyVariant),
    signalScore: num(slot.signalScore),
  }));
}

function parseWaves(docs: readonly Record<string, unknown>[]): GojiberryCompanyWave[] {
  return docs
    .map((doc): GojiberryCompanyWave => ({
      companyDomain: str(doc.companyDomain),
      companyName: str(doc.companyName),
      status:
        doc.status === "paused_replied"
          ? "paused_replied"
          : doc.status === "fenced_stopped"
            ? "fenced_stopped"
            : doc.status === "fenced_bounced"
              ? "fenced_bounced"
              : "active",
      waveWindowDays: num(doc.waveWindowDays, 7),
      minPersonCooldownDays: num(doc.minPersonCooldownDays, 14),
      requireWarmTouch: bool(doc.requireWarmTouch, true),
      warmDelayHours: num(doc.warmDelayHours, 24),
      lastWaveSentAt: optNum(doc.lastWaveSentAt),
      nextWaveUnlockAt: optNum(doc.nextWaveUnlockAt),
      fenceReason: optStr(doc.fenceReason),
      fencedAt: optNum(doc.fencedAt),
      slots: parseSlots(doc.slots),
      updatedAt: num(doc.updatedAt),
    }))
    .sort((a, b) => a.companyDomain.localeCompare(b.companyDomain));
}

function parseWarmTouches(docs: readonly Record<string, unknown>[]): GojiberryWarmTouch[] {
  return docs.map((doc) => ({
    id: str(doc.id),
    companyDomain: str(doc.companyDomain),
    slotId: str(doc.slotId),
    name: str(doc.name),
    platform: doc.platform === "x" ? "x" : "linkedin",
    targetProfile: str(doc.targetProfile),
    touchKind: doc.touchKind === "like" ? "like" : "follow",
    status:
      doc.status === "approved"
        ? "approved"
        : doc.status === "completed"
          ? "completed"
          : doc.status === "skipped"
            ? "skipped"
            : "staged",
    dryRun: true,
    autoSend: false,
    skillPath: str(doc.skillPath),
    browserProfileId: str(doc.browserProfileId),
    contentFingerprint: str(doc.contentFingerprint),
    reviewer: optStr(doc.reviewer),
    stagedAt: num(doc.stagedAt),
    completedAt: optNum(doc.completedAt),
  }));
}

const CONTENT_FORMAT_SET = new Set<GojiberryContentFormat>([
  "spoof",
  "reaction_6s",
  "crt_demo",
  "ugc_pov",
  "whop_clip",
  "short_email",
  "reply_suggest",
]);

function parseContentFormat(raw: unknown): GojiberryContentFormat | null {
  return typeof raw === "string" && CONTENT_FORMAT_SET.has(raw as GojiberryContentFormat)
    ? (raw as GojiberryContentFormat)
    : null;
}

function parseClipCampaign(raw: unknown): GojiberryClipCampaign | null {
  if (!isRecord(raw)) return null;
  return {
    cpmCents: num(raw.cpmCents),
    minViews: num(raw.minViews),
    maxPayoutPerClipCents: num(raw.maxPayoutPerClipCents),
    budgetCapCents: num(raw.budgetCapCents),
  };
}

function parseContentQueue(docs: readonly Record<string, unknown>[]): GojiberryContentItem[] {
  return docs
    .map((doc): GojiberryContentItem => ({
      id: str(doc.id),
      persona:
        doc.persona === "cami-ai"
          ? "cami-ai"
          : doc.persona === "astro-video"
            ? "astro-video"
            : doc.persona === "technical-blog"
              ? "technical-blog"
              : "official",
      channel: str(doc.channel),
      title: str(doc.title),
      body: str(doc.body),
      ...(doc.recipient !== undefined ? { recipient: optStr(doc.recipient) } : {}),
      ...(doc.subject !== undefined ? { subject: optStr(doc.subject) } : {}),
      ...(doc.mediaPath !== undefined ? { mediaPath: optStr(doc.mediaPath) } : {}),
      ...(doc.firstReply !== undefined ? { firstReply: optStr(doc.firstReply) } : {}),
      ...(doc.contentFormat !== undefined ? { contentFormat: parseContentFormat(doc.contentFormat) } : {}),
      ...(doc.clipCampaign !== undefined ? { clipCampaign: parseClipCampaign(doc.clipCampaign) } : {}),
      aiDisclosed: bool(doc.aiDisclosed),
      complianceChecked: bool(doc.complianceChecked),
      status:
        doc.status === "approved"
          ? "approved"
          : doc.status === "completed_by_human"
            ? "completed_by_human"
            : doc.status === "skipped"
              ? "skipped"
              : "pending_approval",
      contentFingerprint: str(doc.contentFingerprint),
      reviewer: optStr(doc.reviewer),
      reviewedAt: optNum(doc.reviewedAt),
      ...(doc.completedAt !== undefined ? { completedAt: optNum(doc.completedAt) } : {}),
      createdAt: num(doc.createdAt),
    }))
    .sort((a, b) => Number(a.status !== "pending_approval") - Number(b.status !== "pending_approval") || a.id.localeCompare(b.id));
}

function parseWow(docs: readonly Record<string, unknown>[]): GojiberryWowTracker | null {
  const doc = docs[0];
  if (!doc) return null;
  const milestones = Array.isArray(doc.milestones)
    ? doc.milestones.filter(isRecord).map((m) => ({
        week: num(m.week),
        targetUsers: num(m.targetUsers),
        label: str(m.label),
      }))
    : [];
  return {
    productId: str(doc.productId),
    baselineUsers: num(doc.baselineUsers, 10),
    targetUsers: num(doc.targetUsers, 300),
    weeklyRateBps: num(doc.weeklyRateBps, 1000),
    currentWeek: num(doc.currentWeek),
    currentUsers: num(doc.currentUsers),
    lumaEventsPlanned: num(doc.lumaEventsPlanned),
    lumaEventsCompleted: num(doc.lumaEventsCompleted),
    milestones,
    updatedAt: num(doc.updatedAt),
  };
}

function aggregatePixels(
  pixelDocs: readonly Record<string, unknown>[],
  actionById: ReadonlyMap<string, Record<string, unknown>>,
  contactById: ReadonlyMap<string, Record<string, unknown>>,
  repliedActionIds: ReadonlySet<string>,
): { totals: GojiberryPixelTotals; rollups: GojiberryPixelAlert[]; byAction: Map<string, GojiberryPixelAlert> } {
  const grouped = new Map<string, Record<string, unknown>[]>();
  const sorted = [...pixelDocs].sort((a, b) => num(a.at) - num(b.at) || str(a.id).localeCompare(str(b.id)));
  for (const doc of sorted) {
    const actionId = str(doc.actionId);
    if (!actionId) continue;
    const list = grouped.get(actionId) ?? [];
    list.push(doc);
    grouped.set(actionId, list);
  }

  const rollups: GojiberryPixelAlert[] = [];
  const byAction = new Map<string, GojiberryPixelAlert>();
  let totalOther = 0;

  for (const [actionId, events] of grouped.entries()) {
    const action = actionById.get(actionId);
    const packet = action && isRecord(action.packet) ? action.packet : null;
    const contactId = packet ? optStr(packet.contactId) : null;
    const contact = contactId ? contactById.get(contactId) : undefined;
    const target = packet ? str(packet.target) : "";
    const targetDomain = target.includes("@") ? target.split("@")[1]?.toLowerCase() ?? null : null;
    const companyDomain = events.map((e) => optStr(e.companyDomain)).find(Boolean) ?? targetDomain;

    let genuineOpens = 0;
    let genuineClicks = 0;
    let filteredInstantScanners = 0;
    let filteredBotAgents = 0;
    let lastOpenAt = -Infinity;
    let lastClickAt = -Infinity;
    let lastGenuineAt: number | null = null;

    for (const ev of events) {
      const cls = str(ev.classification);
      const at = num(ev.at);
      if (cls === "filtered_instant_scanner") {
        filteredInstantScanners += 1;
        continue;
      }
      if (cls === "filtered_agent") {
        filteredBotAgents += 1;
        continue;
      }
      if (cls !== "genuine") {
        totalOther += 1;
        continue;
      }
      if (str(ev.event) === "open.gif") {
        if (at - lastOpenAt >= BURST_DEDUP_MS) {
          genuineOpens += 1;
          lastOpenAt = at;
          lastGenuineAt = at;
        }
      } else if (at - lastClickAt >= BURST_DEDUP_MS) {
        genuineClicks += 1;
        lastClickAt = at;
        lastGenuineAt = at;
      }
    }

    const hasHumanReply = repliedActionIds.has(actionId);
    const highIntentAlert = !hasHumanReply && (genuineClicks >= HIGH_INTENT_THRESHOLD || genuineOpens >= HIGH_INTENT_THRESHOLD);
    const alert: GojiberryPixelAlert = {
      actionId,
      companyDomain,
      contactName: contact ? optStr(contact.name) : null,
      contactTitle: contact ? optStr(contact.title) : null,
      genuineOpens,
      genuineClicks,
      filteredInstantScanners,
      filteredBotAgents,
      hasHumanReply,
      highIntentAlert,
      alertReason: highIntentAlert
        ? `${genuineClicks} genuine clicks / ${genuineOpens} opens without reply — high buying intent`
        : null,
      lastGenuineAt,
    };
    rollups.push(alert);
    byAction.set(actionId, alert);
  }

  rollups.sort((a, b) =>
    Number(b.highIntentAlert) - Number(a.highIntentAlert) ||
    b.genuineClicks + b.genuineOpens - (a.genuineClicks + a.genuineOpens));

  const totals: GojiberryPixelTotals = {
    rawHits: pixelDocs.length,
    genuineOpens: rollups.reduce((s, r) => s + r.genuineOpens, 0),
    genuineClicks: rollups.reduce((s, r) => s + r.genuineClicks, 0),
    filteredInstantScanners: rollups.reduce((s, r) => s + r.filteredInstantScanners, 0),
    filteredBotAgents: rollups.reduce((s, r) => s + r.filteredBotAgents, 0),
    filteredOther: totalOther,
    highIntentAlerts: rollups.filter((r) => r.highIntentAlert).length,
  };

  return { totals, rollups, byAction };
}

function buildVariantMetrics(
  waves: readonly GojiberryCompanyWave[],
  pixelByAction: ReadonlyMap<string, GojiberryPixelAlert>,
): GojiberryVariantMetric[] {
  const buckets = new Map<string, { sent: number; opens: number; clicks: number; replies: number; stopped: number; bounced: number }>();
  for (const wave of waves) {
    for (const slot of wave.slots) {
      if (!["sent", "replied", "stopped", "bounced"].includes(slot.status)) continue;
      const variant = slot.copyVariant ?? "A";
      const cur = buckets.get(variant) ?? { sent: 0, opens: 0, clicks: 0, replies: 0, stopped: 0, bounced: 0 };
      cur.sent += 1;
      if (slot.status === "replied") cur.replies += 1;
      if (slot.status === "stopped") cur.stopped += 1;
      if (slot.status === "bounced") cur.bounced += 1;
      if (slot.actionId) {
        const px = pixelByAction.get(slot.actionId);
        if (px) {
          if (px.genuineOpens > 0) cur.opens += 1;
          if (px.genuineClicks > 0) cur.clicks += 1;
        }
      }
      buckets.set(variant, cur);
    }
  }
  return [...buckets.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([variant, d]) => {
      const clickRateBps = d.sent > 0 ? Math.round((d.clicks / d.sent) * 10_000) : null;
      const replyRateBps = d.sent > 0 ? Math.round((d.replies / d.sent) * 10_000) : null;
      return {
        variant,
        sent: d.sent,
        genuineOpens: d.opens,
        genuineClicks: d.clicks,
        replies: d.replies,
        stopped: d.stopped,
        bounced: d.bounced,
        clickRateBps,
        replyRateBps,
        clickPct: clickRateBps !== null ? Number((clickRateBps / 100).toFixed(1)) : null,
        replyPct: replyRateBps !== null ? Number((replyRateBps / 100).toFixed(1)) : null,
      };
    });
}

function trimPreview(raw: string, maxChars = 360): string {
  const compact = raw.replace(/\s+/gu, " ").trim();
  if (compact.length <= maxChars) return compact;
  const sliced = compact.slice(0, maxChars);
  const lastSpace = sliced.lastIndexOf(" ");
  const boundary = lastSpace > Math.floor(maxChars * 0.6) ? sliced.slice(0, lastSpace) : sliced;
  return `${boundary.replace(/[,:;.\-\s]+$/u, "")}…`;
}

function buildApprovalQueue(
  actionDocs: readonly Record<string, unknown>[],
  warmTouches: readonly GojiberryWarmTouch[],
  contentQueue: readonly GojiberryContentItem[],
): GojiberryApprovalItem[] {
  const items: GojiberryApprovalItem[] = [];
  for (const doc of actionDocs) {
    if (bool(doc.erased)) continue;
    const state = isRecord(doc.state) ? doc.state : null;
    const packet = isRecord(doc.packet) ? doc.packet : null;
    const phase = state ? str(state.phase) : "";
    if (!packet || !["Draft", "Approved", "Cancelled"].includes(phase)) continue;
    items.push({
      id: str(packet.id),
      kind: "outreach_draft",
      title: optStr(packet.subject) ?? `${str(packet.channel)} ${str(packet.kind)}`,
      channel: str(packet.channel),
      target: str(packet.target),
      preview: trimPreview(str(packet.body)),
      body: str(packet.body),
      status: phase === "Draft" ? "pending" : phase === "Approved" ? "approved" : "skipped",
      rawStatus: phase,
      fingerprint: str(doc.fingerprint),
      createdAt: num(doc.created),
      autoSend: false,
    });
  }
  for (const warm of warmTouches) {
    items.push({
      id: warm.id,
      kind: "warm_touch",
      title: `${warm.platform.toUpperCase()} warm ${warm.touchKind} -> ${warm.name} (${warm.companyDomain})`,
      channel: warm.platform,
      target: warm.targetProfile,
      preview: `CUA dry-run (${warm.skillPath}, profile ${warm.browserProfileId})`,
      status: warm.status === "staged" ? "pending" : warm.status === "skipped" ? "skipped" : "approved",
      rawStatus: warm.status,
      fingerprint: warm.contentFingerprint,
      createdAt: warm.stagedAt,
      autoSend: false,
    });
  }
  for (const content of contentQueue) {
    items.push({
      id: content.id,
      kind: "content_item",
      title: content.subject ?? content.title,
      channel: content.channel,
      target: content.recipient ?? content.persona,
      preview: trimPreview(content.body),
      body: content.body,
      status: content.status === "pending_approval" ? "pending" : content.status === "skipped" ? "skipped" : "approved",
      rawStatus: content.status,
      fingerprint: content.contentFingerprint,
      createdAt: content.createdAt,
      autoSend: false,
    });
  }
  return items.sort(
    (a, b) => Number(a.status !== "pending") - Number(b.status !== "pending") || b.createdAt - a.createdAt || a.id.localeCompare(b.id),
  );
}

function parseCuaActions(
  docs: readonly Record<string, unknown>[],
  dbPath: string,
  productId: string,
): GojiberryCuaAction[] {
  return docs
    .map((doc): GojiberryCuaAction => {
      const actionId = str(doc.actionId);
      const screenshotPath = optStr(doc.screenshotPath);
      const verifiedScreenshot = hasVerifiedCuaScreenshot(dbPath, productId, screenshotPath);
      return {
        actionId,
        projectId: str(doc.projectId),
        platform: str(doc.platform),
        actionType: str(doc.actionType),
        target: str(doc.target),
        companyDomain: optStr(doc.companyDomain),
        waveNumber: optNum(doc.waveNumber),
        copyVariant: optStr(doc.copyVariant),
        subject: optStr(doc.subject),
        exactCopy: str(doc.exactCopy),
        copySha256: str(doc.copySha256),
        mediaPath: optStr(doc.mediaPath),
        browserProfileId: str(doc.browserProfileId),
        skillPath: str(doc.skillPath),
        stopBeforeButton: str(doc.stopBeforeButton, "Send"),
        status: str(doc.status, "issued"),
        screenshotPath,
        screenshotUrl: verifiedScreenshot
          ? `/api/console/products/${encodeURIComponent(productId)}/gojiberry/cua/${encodeURIComponent(actionId)}/screenshot`
          : null,
        replyText: optStr(doc.replyText),
        notes: optStr(doc.notes),
        ...(doc.bounced60sReason !== undefined ? { bounced60sReason: optStr(doc.bounced60sReason) } : {}),
        reviewer: optStr(doc.reviewer),
        issuedAt: num(doc.issuedAt),
        recordedAt: optNum(doc.recordedAt),
      };
    })
    .sort((a, b) => (b.recordedAt ?? b.issuedAt) - (a.recordedAt ?? a.issuedAt) || a.actionId.localeCompare(b.actionId));
}

export function readGojiberrySnapshot(dbPath: string, productId: string): GojiberrySnapshot {
  const db = new DatabaseSync(dbPath, { readOnly: true, timeout: 5000 });
  try {
    db.exec("BEGIN DEFERRED");
    const signals = parseSignals(readCollectionDocs(db, productId, "gojiberry-signal"));
    const waves = parseWaves(readCollectionDocs(db, productId, "gojiberry-company-wave"));
    const warmTouches = parseWarmTouches(readCollectionDocs(db, productId, "gojiberry-warm-touch"));
    const contentQueue = parseContentQueue(readCollectionDocs(db, productId, "gojiberry-content"));
    const cuaActions = parseCuaActions(readCollectionDocs(db, productId, "gojiberry-cua-action"), dbPath, productId);
    const wow = parseWow(readCollectionDocs(db, productId, "gojiberry-wow"));
    const pixelDocs = readCollectionDocs(db, productId, "pixel-event-log");
    const actionDocs = readCollectionDocs(db, productId, "action");
    const contactDocs = readCollectionDocs(db, productId, "contact");
    const replyDocs = readCollectionDocs(db, productId, "reply");

    const actionById = new Map<string, Record<string, unknown>>();
    for (const action of actionDocs) {
      const packet = isRecord(action.packet) ? action.packet : null;
      const aid = packet ? str(packet.id) : "";
      if (aid) actionById.set(aid, action);
    }
    const contactById = new Map<string, Record<string, unknown>>();
    for (const contact of contactDocs) {
      const cid = str(contact.id);
      if (cid) contactById.set(cid, contact);
    }
    const repliedActionIds = new Set<string>();
    for (const reply of replyDocs) {
      if (bool(reply.human) && reply.matched !== false && !bool(reply.review)) {
        repliedActionIds.add(str(reply.actionId));
      }
    }

    const { totals: pixelTotals, rollups, byAction } = aggregatePixels(pixelDocs, actionById, contactById, repliedActionIds);
    const variantMetrics = buildVariantMetrics(waves, byAction);
    const approvalQueue = buildApprovalQueue(actionDocs, warmTouches, contentQueue);
    const accountRoster = readAccountRosterFromDb(dbPath, productId);
    const triageItems = readTriageFromDb(dbPath, productId);
    const liveActivity = readActivityFromDb(dbPath, productId);
    const hasData =
      signals.length > 0 ||
      waves.length > 0 ||
      contentQueue.length > 0 ||
      cuaActions.length > 0 ||
      wow !== null ||
      pixelDocs.length > 0 ||
      accountRoster.length > 0 ||
      triageItems.length > 0 ||
      liveActivity.length > 0;

    return {
      productId,
      crmPeople: readCrmPeople(db, productId),
      hasData,
      armed: false,
      autoSend: false,
      sends: 0,
      signals,
      waves,
      warmTouches,
      variantMetrics,
      pixelTotals,
      pixelAlerts: rollups.filter((r) => r.highIntentAlert),
      contentQueue,
      wow,
      approvalQueue,
      cuaActions,
      accountRoster,
      triageItems,
      liveActivity,
    };
  } finally {
    db.close();
  }
}
