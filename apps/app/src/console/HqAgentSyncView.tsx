import { CopyLinkButton } from "./CopyLinkButton.tsx";
import { type ChangeEvent, useState } from "react";
import { deriveCloudSyncAuthToken } from "./gojiberry-client.ts";
import {
  type CloudSyncInitResponse,
  type CloudSyncOpenResponse,
  type CloudSyncSealResponse,
  type CrmSummaryResponse,
  type HqPlaybooksSnapshot,
  type SyncedFounderMeeting,
} from "./gojiberry-types.ts";
import { Input, Textarea } from "@autogtm/design-system";

export interface HqAgentSyncViewProps {
  projectId: string;
  dbPath: string;
  simulated?: boolean;
  playbooks: HqPlaybooksSnapshot;
  meetings: SyncedFounderMeeting[] | null;
  meetingsLoading: boolean;
  crmSummary?: CrmSummaryResponse | null;
  crmLoading?: boolean;
  onRefreshCrm?: () => void;
  busyKey: string | null;
  onExportJson: () => Promise<string | null>;
  onImportJson: (rawJson: string) => Promise<boolean>;
  onInitCloudSync?: (targetProjectId?: string) => Promise<CloudSyncInitResponse | null>;
  onSealCloudSync?: (input: {
    projectId: string;
    secretKey: string;
    version?: number;
  }) => Promise<CloudSyncSealResponse | null>;
  onOpenCloudSync?: (input: {
    secretKey: string;
    envelope: unknown;
    dryRun?: boolean;
    expectedProjectId?: string;
  }) => Promise<CloudSyncOpenResponse | null>;
  onNotify?: (notice: { tone: "ok" | "error"; text: string } | null) => void;
}

function formatMeetingMeta(started: string | null, duration: string | null): string {
  const parts: string[] = [];
  if (started) {
    const parsed = Date.parse(started);
    if (Number.isFinite(parsed)) {
      parts.push(
        new Intl.DateTimeFormat("en-US", {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        }).format(new Date(parsed)),
      );
    } else {
      parts.push(started);
    }
  }
  if (duration) parts.push(duration);
  return parts.join(" · ");
}

function formatUsdCents(cents: number): string {
  const dollars = cents / 100;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(dollars);
}

interface CanonicalCrmSummarySectionProps {
  readonly crmSummary: CrmSummaryResponse | null;
  readonly crmLoading: boolean;
  readonly busyKey: string | null;
  readonly onRefreshCrm?: () => void;
}

function CanonicalCrmSummarySection({
  crmSummary,
  crmLoading,
  busyKey,
  onRefreshCrm,
}: CanonicalCrmSummarySectionProps) {
  return (
    <section aria-label="Canonical CRM and pipeline summary" className="space-y-3 border-b border-border pb-6">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          Canonical CRM · Pipeline · Agenda · Outcomes
        </h2>
        {onRefreshCrm ? (
          <button
            type="button"
            disabled={crmLoading || busyKey !== null}
            onClick={onRefreshCrm}
            className="rounded-md border border-border bg-card px-2 py-0.5 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-45"
          >
            {crmLoading ? "Loading..." : "Refresh"}
          </button>
        ) : null}
      </div>

      {crmSummary ? (
        <div className="space-y-2.5">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <div className="rounded-md border border-border bg-card px-3 py-2">
              <div className="text-[11px] text-muted-foreground">Contacts</div>
              <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-foreground">
                {crmSummary.contacts.total}
                {crmSummary.contacts.suppressed > 0 ? ` (${crmSummary.contacts.suppressed} STOP)` : ""}
              </div>
            </div>
            <div className="rounded-md border border-border bg-card px-3 py-2">
              <div className="text-[11px] text-muted-foreground">Pipeline Deals</div>
              <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-foreground">
                {crmSummary.pipeline.open} open · {crmSummary.pipeline.achieved} won
              </div>
            </div>
            <div className="rounded-md border border-border bg-card px-3 py-2">
              <div className="text-[11px] text-muted-foreground">Agenda Next Steps</div>
              <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-foreground">
                {crmSummary.agenda.total}
                {crmSummary.agenda.blockers.length > 0 ? ` · ${crmSummary.agenda.blockers.length} blocked` : ""}
              </div>
            </div>
            <div className="rounded-md border border-border bg-card px-3 py-2">
              <div className="text-[11px] text-muted-foreground">Outcomes</div>
              <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-foreground">
                {crmSummary.outcomes.humanReplies} replies · {formatUsdCents(crmSummary.outcomes.revenueCents)}
              </div>
            </div>
            <div className="rounded-md border border-border bg-card px-3 py-2">
              <div className="text-[11px] text-muted-foreground">Approval Queue</div>
              <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-foreground">
                {crmSummary.reconciled.approvalQueue.pending} pending / {crmSummary.reconciled.approvalQueue.total}
              </div>
            </div>
            <div className="rounded-md border border-border bg-card px-3 py-2">
              <div className="text-[11px] text-muted-foreground">Suppressions</div>
              <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-foreground">
                {crmSummary.suppressions.workspaceTotal} global · {crmSummary.reconciled.waves.fencedStopped} fenced
              </div>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            {crmSummary.prospecting.note}
          </p>
        </div>
      ) : (
        <p className="py-1 text-xs text-muted-foreground">
          {crmLoading
            ? "Reading canonical CRM, pipeline, agenda, and outcomes tables..."
            : "Read-only bridge to canonical engine contacts, opportunities, pipeline, agenda, and outcomes (gtm_crm_summary)."}
        </p>
      )}
    </section>
  );
}

const PERSONAL_PROJECT_PATTERN = /^nubs[-_.]?personal$/iu;

function normalizeWorkerUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/u, "");
  const parsed = new URL(trimmed);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Worker URL must start with https:// or http://");
  }
  return trimmed;
}

function parseVersionInput(raw: string): number {
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : 1;
}

interface CloudEncryptedSyncSectionProps {
  readonly projectId: string;
  readonly busyKey: string | null;
  readonly onInitCloudSync?: HqAgentSyncViewProps["onInitCloudSync"];
  readonly onSealCloudSync?: HqAgentSyncViewProps["onSealCloudSync"];
  readonly onOpenCloudSync?: HqAgentSyncViewProps["onOpenCloudSync"];
  readonly onNotify?: HqAgentSyncViewProps["onNotify"];
}

interface CloudSyncWorkerResult {
  readonly pushToWorker: (args: {
    workerUrl: string;
    projectId: string;
    secretKey: string;
    version: number;
    expectedVersion: number;
  }) => Promise<{ authTokenHash: string; envelopeText: string; summary: string } | null>;
  readonly pullFromWorker: (args: {
    workerUrl: string;
    projectId: string;
    secretKey: string;
  }) => Promise<{ envelopeText: string; status: string; version: number | null } | null>;
}

function importNote(preview: CloudSyncOpenResponse): string {
  return "importable" in preview && preview.importable === true ? "ready to import"
    : "importable" in preview && preview.importable === false ? "this ledger differs, so import it into a fresh ledger"
      : "imports only into a fresh or matching ledger";
}

function createCloudSyncWorkerActions(options: {
  readonly onSealCloudSync?: HqAgentSyncViewProps["onSealCloudSync"];
  readonly onOpenCloudSync?: HqAgentSyncViewProps["onOpenCloudSync"];
}): CloudSyncWorkerResult {
  return {
    async pushToWorker({ workerUrl, projectId, secretKey, version, expectedVersion }) {
      if (!options.onSealCloudSync) return null;
      const base = normalizeWorkerUrl(workerUrl);
      const sealed = await options.onSealCloudSync({ projectId, secretKey, version });
      if (!sealed) return null;
      const endpoint = `${base}/v1/projects/${encodeURIComponent(sealed.projectId)}/snapshot`;
      const response = await fetch(endpoint, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${sealed.authToken}`,
          "Content-Type": "application/json",
          "X-Expected-Version": String(expectedVersion),
        },
        body: JSON.stringify(sealed.envelope),
      });
      const body: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        const msg =
          typeof body === "object" && body !== null && "error" in body && typeof body.error === "string"
            ? body.error
            : `Worker push failed (${response.status})`;
        throw new Error(response.status === 409 ? `${msg}. Pull from the Worker, then push the next version.` : msg);
      }
      return {
        authTokenHash: sealed.authTokenHash,
        envelopeText: JSON.stringify(sealed.envelope, null, 2),
        summary: `Pushed v${sealed.version} · ${sealed.envelopeBytes} bytes`,
      };
    },
    async pullFromWorker({ workerUrl, projectId, secretKey }) {
      const base = normalizeWorkerUrl(workerUrl);
      const authToken = await deriveCloudSyncAuthToken(projectId, secretKey);
      const endpoint = `${base}/v1/projects/${encodeURIComponent(projectId)}/snapshot`;
      const response = await fetch(endpoint, {
        method: "GET",
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const body: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        const msg =
          typeof body === "object" && body !== null && "error" in body && typeof body.error === "string"
            ? body.error
            : `Worker pull failed (${response.status})`;
        throw new Error(msg);
      }
      const envelope = typeof body === "object" && body !== null && "envelope" in body ? body.envelope : body;
      const envelopeText = JSON.stringify(envelope, null, 2);
      const version =
        typeof envelope === "object" && envelope !== null && "version" in envelope && typeof envelope.version === "number"
          ? envelope.version
          : null;
      if (options.onOpenCloudSync) {
        const preview = await options.onOpenCloudSync({
          secretKey,
          envelope,
          dryRun: true,
          expectedProjectId: projectId,
        });
        if (preview) {
          return {
            envelopeText,
            version,
            status: `Pulled & verified ${preview.projectId} v${preview.version} (${preview.summary.signalsCount} signals · ${importNote(preview)})`,
          };
        }
      }
      return { envelopeText, version, status: `Pulled encrypted envelope for ${projectId} from Worker` };
    },
  };
}

interface CloudSyncOpenFormProps {
  readonly incomingEnvelopeText: string;
  readonly onChangeEnvelopeText: (value: string) => void;
  readonly disabled: boolean;
  readonly personalBlocked: boolean;
  readonly busyKey: string | null;
  readonly canOpen: boolean;
  readonly onOpenEnvelope: (dryRun: boolean) => void;
}

function CloudSyncOpenForm({
  incomingEnvelopeText,
  onChangeEnvelopeText,
  disabled,
  personalBlocked,
  busyKey,
  canOpen,
  onOpenEnvelope,
}: CloudSyncOpenFormProps) {
  const actionDisabled = disabled || personalBlocked || !canOpen || !incomingEnvelopeText.trim();
  return (
    <div className="space-y-2 pt-1">
      <div>
        <div className="text-xs font-medium text-foreground">Open Encrypted Envelope (autogtm-cf-e2e/v1)</div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Import works only in a fresh ledger or one that already matches the snapshot. Import changes into a fresh ledger using the CLI.
        </p>
      </div>
      <Textarea
        aria-label="Encrypted sync envelope payload"
        rows={3}
        value={incomingEnvelopeText}
        onChange={(event) => onChangeEnvelopeText(event.target.value)}
        placeholder="Paste autogtm-cf-e2e/v1 ciphertext envelope or pull from your Worker..."
        className="w-full rounded-md border border-input bg-card p-2.5 font-mono text-xs text-foreground placeholder:text-muted-foreground"
      />
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={actionDisabled}
          onClick={() => onOpenEnvelope(true)}
          className="rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-45"
        >
          {busyKey === "cloud-sync-verify" ? "Verifying..." : "Verify Envelope (Dry-Run)"}
        </button>
        <button
          type="button"
          disabled={actionDisabled}
          onClick={() => onOpenEnvelope(false)}
          className="rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-45"
        >
          {busyKey === "cloud-sync-open" ? "Opening..." : "Open & Import Encrypted"}
        </button>
      </div>
    </div>
  );
}

interface CloudSyncCredentialsFieldsProps {
  readonly syncProjectId: string;
  readonly onChangeProjectId: (value: string) => void;
  readonly versionText: string;
  readonly onChangeVersionText: (value: string) => void;
  readonly secretKey: string;
  readonly onChangeSecretKey: (value: string) => void;
  readonly authTokenHash: string | null;
  readonly workerUrl: string;
  readonly onChangeWorkerUrl: (value: string) => void;
  readonly disabled: boolean;
  readonly personalBlocked: boolean;
  readonly busyKey: string | null;
  readonly canGenerate: boolean;
  readonly onGenerateKey: () => void;
}

function CloudSyncCredentialsFields({
  syncProjectId,
  onChangeProjectId,
  versionText,
  onChangeVersionText,
  secretKey,
  onChangeSecretKey,
  authTokenHash,
  workerUrl,
  onChangeWorkerUrl,
  disabled,
  personalBlocked,
  busyKey,
  canGenerate,
  onGenerateKey,
}: CloudSyncCredentialsFieldsProps) {
  return (
    <>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor="cf-sync-project-id" className="block text-[11px] font-medium text-muted-foreground">
            Project ID
          </label>
          <Input
            id="cf-sync-project-id"
            aria-label="Encrypted sync Project ID"
            value={syncProjectId}
            onChange={(event) => onChangeProjectId(event.target.value)}
            placeholder="alpha-phone"
            className="w-full rounded-md border border-input bg-card px-2.5 py-1.5 font-mono text-xs text-foreground"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="cf-sync-version" className="block text-[11px] font-medium text-muted-foreground">
            Envelope Version
          </label>
          <Input
            id="cf-sync-version"
            aria-label="Encrypted sync version"
            value={versionText}
            onChange={(event) => onChangeVersionText(event.target.value)}
            placeholder="1"
            className="w-full rounded-md border border-input bg-card px-2.5 py-1.5 font-mono text-xs text-foreground"
          />
        </div>
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="cf-sync-secret-key" className="block text-[11px] font-medium text-muted-foreground">
            Shareable Secret Key (never saved in SQLite or git)
          </label>
          <div className="flex items-center gap-1.5">
            {secretKey.trim() ? (
              <CopyLinkButton
                value={secretKey.trim()}
                label="Copy Key"
                className="rounded-md border border-border bg-card px-2 py-0.5 text-[11px] text-foreground hover:bg-secondary"
              />
            ) : null}
            <button
              type="button"
              disabled={disabled || personalBlocked || !canGenerate}
              onClick={onGenerateKey}
              className="rounded-md border border-border bg-card px-2.5 py-0.5 text-[11px] font-medium text-foreground hover:bg-secondary disabled:opacity-45"
            >
              {busyKey === "cloud-sync-init" ? "Generating..." : "Generate Share Key"}
            </button>
          </div>
        </div>
        <Input
          id="cf-sync-secret-key"
          aria-label="Encrypted sync Secret Key"
          type="password"
          value={secretKey}
          onChange={(event) => onChangeSecretKey(event.target.value)}
          placeholder="Generate or paste 32-byte base64url Secret Key..."
          className="w-full rounded-md border border-input bg-card px-2.5 py-1.5 font-mono text-xs text-foreground"
        />
        {authTokenHash ? (
          <div className="font-mono text-[11px] text-muted-foreground">
            Auth Token SHA-256: {authTokenHash}
          </div>
        ) : null}
      </div>

      <div className="space-y-1">
        <label htmlFor="cf-sync-worker-url" className="block text-[11px] font-medium text-muted-foreground">
          Self-Hosted Cloudflare Worker URL (optional)
        </label>
        <Input
          id="cf-sync-worker-url"
          aria-label="Self-hosted Worker URL"
          value={workerUrl}
          onChange={(event) => onChangeWorkerUrl(event.target.value)}
          placeholder="https://sync.example.com"
          className="w-full rounded-md border border-input bg-card px-2.5 py-1.5 font-mono text-xs text-foreground"
        />
      </div>
    </>
  );
}

function CloudEncryptedSyncSection({
  projectId,
  busyKey,
  onInitCloudSync,
  onSealCloudSync,
  onOpenCloudSync,
  onNotify,
}: CloudEncryptedSyncSectionProps) {
  const initialProject = PERSONAL_PROJECT_PATTERN.test(projectId) ? "" : projectId;
  const [syncProjectId, setSyncProjectId] = useState(initialProject);
  const [secretKey, setSecretKey] = useState("");
  const [authTokenHash, setAuthTokenHash] = useState<string | null>(null);
  const [versionText, setVersionText] = useState("1");
  const [workerUrl, setWorkerUrl] = useState("");
  const [seenVersion, setSeenVersion] = useState<number | null>(null);
  const [sealedEnvelopeText, setSealedEnvelopeText] = useState<string | null>(null);
  const [sealedSummary, setSealedSummary] = useState<string | null>(null);
  const [incomingEnvelopeText, setIncomingEnvelopeText] = useState("");
  const [workerBusy, setWorkerBusy] = useState<"push" | "pull" | null>(null);
  const [syncStatus, setSyncStatus] = useState<string | null>(null);

  const personalBlocked =
    PERSONAL_PROJECT_PATTERN.test(projectId) || PERSONAL_PROJECT_PATTERN.test(syncProjectId);
  const disabled = busyKey !== null || workerBusy !== null;
  const workerActions = createCloudSyncWorkerActions({ onSealCloudSync, onOpenCloudSync });

  const changeTarget = (change: (value: string) => void) => (value: string) => {
    change(value);
    setAuthTokenHash(null);
    setSeenVersion(null);
  };

  const handleGenerateKey = async () => {
    if (!onInitCloudSync || personalBlocked) return;
    const res = await onInitCloudSync(syncProjectId.trim() || undefined);
    if (!res) return;
    setSyncProjectId(res.projectId);
    setSecretKey(res.secretKey);
    setSeenVersion(null);
    setAuthTokenHash(res.authTokenHash);
    setSyncStatus(`Key ready for ${res.projectId} · auth hash ${res.authTokenHash.slice(0, 12)}...`);
  };

  const handleSeal = async () => {
    if (!onSealCloudSync || personalBlocked || !syncProjectId.trim() || !secretKey.trim()) return;
    const res = await onSealCloudSync({
      projectId: syncProjectId.trim(),
      secretKey: secretKey.trim(),
      version: parseVersionInput(versionText),
    });
    if (!res) return;
    setAuthTokenHash(res.authTokenHash);
    setSealedEnvelopeText(JSON.stringify(res.envelope, null, 2));
    setSealedSummary(
      `v${res.version} · ${res.envelopeBytes} bytes · sha256 ${res.envelope.envelopeSha256.slice(0, 12)}...`,
    );
    setSyncStatus(`Sealed ${res.projectId} v${res.version} locally (AES-256-GCM + HKDF-SHA256)`);
  };

  const handlePushWorker = async () => {
    if (personalBlocked || !syncProjectId.trim() || !secretKey.trim() || !workerUrl.trim()) return;
    setWorkerBusy("push");
    const version = parseVersionInput(versionText);
    try {
      const pushed = await workerActions.pushToWorker({
        workerUrl,
        projectId: syncProjectId.trim(),
        secretKey: secretKey.trim(),
        version,
        expectedVersion: seenVersion ?? 0,
      });
      if (!pushed) return;
      setSeenVersion(version);
      setAuthTokenHash(pushed.authTokenHash);
      setSealedEnvelopeText(pushed.envelopeText);
      setSealedSummary(pushed.summary);
      setVersionText(String(version + 1));
      setSyncStatus(`Pushed encrypted envelope for ${syncProjectId.trim()} to Worker (zero-knowledge)`);
      onNotify?.({ tone: "ok", text: `Pushed encrypted ${syncProjectId.trim()} snapshot to Worker` });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Worker push failed";
      setSyncStatus(message);
      onNotify?.({ tone: "error", text: message });
    } finally {
      setWorkerBusy(null);
    }
  };

  const handlePullWorker = async () => {
    if (personalBlocked || !syncProjectId.trim() || !secretKey.trim() || !workerUrl.trim()) return;
    setWorkerBusy("pull");
    try {
      const pulled = await workerActions.pullFromWorker({
        workerUrl,
        projectId: syncProjectId.trim(),
        secretKey: secretKey.trim(),
      });
      if (!pulled) return;
      setSeenVersion(pulled.version);
      setIncomingEnvelopeText(pulled.envelopeText);
      setSyncStatus(pulled.status);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Worker pull failed";
      setSyncStatus(message);
      onNotify?.({ tone: "error", text: message });
    } finally {
      setWorkerBusy(null);
    }
  };

  const handleOpenEnvelope = async (dryRun: boolean) => {
    if (!onOpenCloudSync || personalBlocked || !secretKey.trim() || !incomingEnvelopeText.trim()) return;
    let parsedEnvelope: unknown;
    try {
      parsedEnvelope = JSON.parse(incomingEnvelopeText);
    } catch {
      onNotify?.({ tone: "error", text: "Invalid encrypted envelope JSON" });
      return;
    }
    const res = await onOpenCloudSync({
      secretKey: secretKey.trim(),
      envelope: parsedEnvelope,
      dryRun,
      ...(syncProjectId.trim() ? { expectedProjectId: syncProjectId.trim() } : {}),
    });
    if (!res) return;
    setSyncStatus(
      res.dryRun
        ? `Dry-run verified ${res.projectId} v${res.version} (${res.summary.signalsCount} signals · SQLite unchanged · ${importNote(res)})`
        : res.importResult?.projectsCreated === 0
          ? `Verified ${res.projectId} v${res.version}. This ledger already matches, so nothing was imported.`
          : `Opened & imported ${res.projectId} v${res.version} (paused · 0 live sends)`,
    );
    if (!res.dryRun) setIncomingEnvelopeText("");
  };

  return (
    <section
      aria-label="Permissionless Encrypted Team Sync"
      className="space-y-4 border-b border-border pb-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          Permissionless Encrypted Team Sync (Project ID + Secret Key)
        </h2>
        <span className="rounded-md border border-border bg-card px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
          nubs-personal is permanently excluded
        </span>
      </div>

      <p className="text-xs leading-relaxed text-muted-foreground">
        Zero-knowledge AES-256-GCM + HKDF-SHA256 client-side sync for non-dev sales stakeholders.
        Share only Project ID + Secret Key via 1Password or encrypted messaging; the Cloudflare Worker sees only ciphertext.
      </p>

      {personalBlocked ? (
        <div role="alert" className="rounded-md border border-border bg-card px-3 py-2 text-xs text-destructive">
          nubs-personal is permanently excluded from encrypted team sync. Switch to a shared business project to seal or sync.
        </div>
      ) : null}

      <CloudSyncCredentialsFields
        syncProjectId={syncProjectId}
        onChangeProjectId={changeTarget(setSyncProjectId)}
        versionText={versionText}
        onChangeVersionText={setVersionText}
        secretKey={secretKey}
        onChangeSecretKey={changeTarget(setSecretKey)}
        authTokenHash={authTokenHash}
        workerUrl={workerUrl}
        onChangeWorkerUrl={(value) => {
          setWorkerUrl(value);
          setSeenVersion(null);
        }}
        disabled={disabled}
        personalBlocked={personalBlocked}
        busyKey={busyKey}
        canGenerate={Boolean(onInitCloudSync)}
        onGenerateKey={() => void handleGenerateKey()}
      />

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={disabled || personalBlocked || !onSealCloudSync || !syncProjectId.trim() || !secretKey.trim()}
          onClick={() => void handleSeal()}
          className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-45"
        >
          {busyKey === "cloud-sync-seal" ? "Sealing..." : "Seal Encrypted Envelope"}
        </button>
        <button
          type="button"
          disabled={
            disabled
            || personalBlocked
            || !onSealCloudSync
            || !syncProjectId.trim()
            || !secretKey.trim()
            || !workerUrl.trim()
          }
          onClick={() => void handlePushWorker()}
          className="rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-45"
        >
          {workerBusy === "push" ? "Pushing..." : "Push to Worker"}
        </button>
        <button
          type="button"
          disabled={disabled || personalBlocked || !syncProjectId.trim() || !secretKey.trim() || !workerUrl.trim()}
          onClick={() => void handlePullWorker()}
          className="rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-45"
        >
          {workerBusy === "pull" ? "Pulling..." : "Pull from Worker"}
        </button>
        {sealedEnvelopeText ? (
          <CopyLinkButton
            value={sealedEnvelopeText}
            label="Copy Envelope"
            className="rounded-md border border-border bg-card px-3 py-1.5 text-xs text-foreground hover:bg-secondary"
          />
        ) : null}
      </div>

      {sealedSummary || syncStatus ? (
        <div role="status" className="rounded-md border border-border bg-card px-3 py-2 font-mono text-[11px] text-muted-foreground">
          {syncStatus ?? sealedSummary}
        </div>
      ) : null}

      <CloudSyncOpenForm
        incomingEnvelopeText={incomingEnvelopeText}
        onChangeEnvelopeText={setIncomingEnvelopeText}
        disabled={disabled}
        personalBlocked={personalBlocked}
        busyKey={busyKey}
        canOpen={Boolean(onOpenCloudSync && secretKey.trim())}
        onOpenEnvelope={(dryRun) => void handleOpenEnvelope(dryRun)}
      />
    </section>
  );
}

export function HqAgentSyncView({
  projectId,
  dbPath,
  simulated = true,
  playbooks,
  meetings,
  meetingsLoading,
  crmSummary = null,
  crmLoading = false,
  onRefreshCrm,
  busyKey,
  onExportJson,
  onImportJson,
  onInitCloudSync,
  onSealCloudSync,
  onOpenCloudSync,
  onNotify,
}: HqAgentSyncViewProps) {
  const [exportedText, setExportedText] = useState<string | null>(null);
  const [importText, setImportText] = useState("");
  const meetingList = meetings ?? [];
  const escapedDbPath = dbPath.replaceAll("'", "'\\''");
  const mcpCommand = simulated
    ? `pnpm -s gtm --db '${escapedDbPath}' mcp`
    : `pnpm -s gtm --live --db '${escapedDbPath}' mcp`;

  const handleExport = async () => {
    const jsonText = await onExportJson();
    if (!jsonText) return;
    setExportedText(jsonText);
    try {
      const blob = new Blob([jsonText], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "autogtm-shared-state-all-projects.json";
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      return;
    }
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    void file.text().then((content) => setImportText(content));
  };

  const handleImport = async () => {
    if (!importText.trim()) return;
    const ok = await onImportJson(importText);
    if (ok) setImportText("");
  };

  return (
    <section aria-label="Agent and sync settings" className="flex min-h-0 min-w-0 flex-1 flex-col bg-background lg:h-full">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-border px-6">
        <h1 className="font-medium text-foreground">Agent &amp; Sync</h1>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span aria-hidden="true" className="size-1.5 rounded-full bg-ok" />
          {simulated ? "Simulation" : "Live workspace"}
        </span>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="max-w-2xl space-y-8 px-6 py-7">
        <div className="space-y-2 border-b border-border pb-6">
          <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            MCP Connection
          </h2>
          <div className="flex items-center justify-between gap-4 py-1">
            <div>
              <div className="wrap-anywhere font-mono text-xs text-foreground">{mcpCommand}</div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {simulated
                  ? "Use this console’s simulation ledger. Keep drafts and evidence in the local rehearsal."
                  : "Connect agents to this live zero-mock workspace ledger (armed: false, 0 auto-sends)."}
              </p>
            </div>
            <CopyLinkButton
              value={mcpCommand}
              label="Copy"
              className="shrink-0 rounded-md border border-border bg-card px-2.5 py-1 text-xs text-foreground hover:bg-secondary"
            />
          </div>
        </div>

        <CanonicalCrmSummarySection
          crmSummary={crmSummary}
          crmLoading={crmLoading}
          busyKey={busyKey}
          onRefreshCrm={onRefreshCrm}
        />

        <section aria-label="Synced Founder Calls" className="space-y-2 border-b border-border pb-6">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Synced Founder Calls
            </h2>
            <span className="text-xs tabular-nums text-muted-foreground">
              {meetingsLoading && meetingList.length === 0
                ? "Loading..."
                : `${meetingList.length} synced`}
            </span>
          </div>

          {meetingList.length === 0 ? (
            <p className="py-1 text-xs text-muted-foreground">
              {meetingsLoading
                ? "Reading local founder call notes..."
                : "No founder calls available. Call transcripts stay strictly local on this machine (never pushed via sync.sh)."}
            </p>
          ) : (
            <div className="divide-y divide-border">
              {meetingList.map((meeting) => {
                const meta = formatMeetingMeta(meeting.started, meeting.duration);
                return (
                  <div key={meeting.slug} className="flex items-start justify-between gap-4 py-3 first:pt-1">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span className="text-xs font-medium text-foreground">{meeting.title}</span>
                        {meta ? (
                          <span className="text-xs tabular-nums text-muted-foreground">{meta}</span>
                        ) : null}
                      </div>
                      <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                        {meeting.summary}
                      </p>
                    </div>
                    <CopyLinkButton
                      value={meeting.copyPrompt}
                      label="Copy for Agent"
                      className="shrink-0 rounded-md border border-border bg-card px-2.5 py-1 text-xs text-foreground hover:bg-secondary"
                    />
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <div className="space-y-2 border-b border-border pb-6">
          <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Agent Prompts
          </h2>
          <div className="divide-y divide-border">
            {playbooks.agentPrompts.map((item) => {
              const promptText = item.prompt.replaceAll("{{project}}", projectId);
              return (
                <div key={item.id} className="flex items-start justify-between gap-4 py-3 first:pt-1">
                  <div className="min-w-0 space-y-1">
                    <div className="text-xs font-medium text-foreground">{item.client}</div>
                    <p className="text-xs leading-relaxed text-muted-foreground">{promptText}</p>
                  </div>
                  <CopyLinkButton
                    value={promptText}
                    label="Copy"
                    className="shrink-0 rounded-md border border-border bg-card px-2.5 py-1 text-xs text-foreground hover:bg-secondary"
                  />
                </div>
              );
            })}
          </div>
        </div>

        <CloudEncryptedSyncSection
          projectId={projectId}
          busyKey={busyKey}
          onInitCloudSync={onInitCloudSync}
          onSealCloudSync={onSealCloudSync}
          onOpenCloudSync={onOpenCloudSync}
          onNotify={onNotify}
        />

        <div className="space-y-5">
          <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            {simulated ? "Share State with Shaw" : "Workspace snapshots"}
          </h2>

          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-5">
            <div>
              <div className="text-xs font-medium text-foreground">Export JSON</div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {simulated
                  ? "Shared projects exclude nubs-personal by default. Review the file before sharing."
                  : "The snapshot can contain several projects, including signals, waves, suppressions and vault references. Review it before sharing."}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void handleExport()}
                className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-45"
              >
                {busyKey === "export-json" ? "Exporting..." : simulated ? "Export JSON for Shaw" : "Export workspace JSON"}
              </button>
              {exportedText ? (
                <CopyLinkButton
                  value={exportedText}
                  label="Copy JSON"
                  className="rounded-md border border-border bg-card px-3 py-1.5 text-xs text-foreground hover:bg-secondary"
                />
              ) : null}
            </div>
          </div>

          <div className="space-y-2.5">
            <div>
              <div className="text-xs font-medium text-foreground">Import JSON</div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {simulated
                  ? "Select or paste a simulation snapshot to check it against this ledger. Import changes into a fresh simulation using the CLI."
                  : "Select or paste a live snapshot to check it against this ledger. Import changes into a fresh live ledger using the CLI."}
              </p>
            </div>
            <Input
              type="file"
              accept=".json,application/json"
              aria-label="Choose shared state JSON file"
              onChange={handleFileChange}
              className="block w-full text-xs text-muted-foreground file:mr-2.5 file:rounded-md file:border file:border-border file:bg-secondary file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-foreground"
            />
            <Textarea
              aria-label="Shared state JSON payload"
              rows={3}
              value={importText}
              onChange={(event) => setImportText(event.target.value)}
              placeholder="Paste exported JSON snapshot..."
              className="w-full rounded-md border border-input bg-card p-2.5 font-mono text-xs text-foreground placeholder:text-muted-foreground"
            />
            <button
              type="button"
              disabled={busyKey !== null || !importText.trim()}
              onClick={() => void handleImport()}
              className="rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-45"
            >
              {busyKey === "import-json" ? "Importing..." : "Import JSON"}
            </button>
          </div>
        </div>
      </div>
      </div>
    </section>
  );
}
