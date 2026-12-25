// spec/app/index.md, "Story: Navigate and operate the unified workspace"
import { Input } from "@autogtm/design-system";
import { useState } from "react";
import type { EnrichPreviewResult, ProjectData } from "../data/types.ts";

export interface EnrichModalProps {
  readonly open: boolean;
  readonly project: ProjectData;
  readonly preview: EnrichPreviewResult | null;
  readonly onRequestPreview: (tier: string, provider: string, count: number) => void;
  readonly onConfirm: (tier: string, provider: string) => void;
  readonly onClose: () => void;
}

export function EnrichModal({ open, project, preview, onRequestPreview, onConfirm, onClose }: EnrichModalProps) {
  const [tier, setTier] = useState("PublicDnsMx");
  const [provider, setProvider] = useState("public_dns_mx");

  if (!open) return null;

  const heldCount = Math.max(1, project.readinessBreakdown.held + project.readinessBreakdown.enriching);
  const estCents = preview ? preview.estimatedCents : tier === "ByokApi" ? heldCount * 12 : 0;
  const spentCents = preview ? preview.spentCents : project.enrichmentSummary.costCents;
  const capCents = preview ? preview.budgetCapCents : project.enrichmentSummary.budgetCapCents;
  const permitted = preview ? preview.permitted : spentCents + estCents <= capCents;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/25 p-4" role="presentation">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Enrichment Cost Preview"
        className="flex w-full max-w-md flex-col gap-4 rounded-xl border border-border bg-card p-5 shadow-lg"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Enrichment Cost Preview</h2>
          <button type="button" onClick={onClose} className="rounded-md border border-input px-2 py-1 text-xs">
            Close
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs">
          <select
            aria-label="Enrichment tier"
            value={tier}
            onChange={(e) => {
              const nextTier = e.target.value;
              const nextProvider = nextTier === "ByokApi" ? "hunter" : "public_dns_mx";
              setTier(nextTier);
              setProvider(nextProvider);
              onRequestPreview(nextTier, nextProvider, heldCount);
            }}
            className="rounded-md border border-input bg-background px-2 py-1.5 text-xs"
          >
            <option value="PublicDnsMx">Tier 2 · Public DNS/MX ($0)</option>
            <option value="AgentResearch">Tier 3 · Agent Research ($0)</option>
            <option value="ByokApi">Tier 4 · BYOK API (Paid)</option>
          </select>
          <select
            aria-label="Enrichment provider"
            value={provider}
            onChange={(e) => {
              const nextProv = e.target.value;
              setProvider(nextProv);
              onRequestPreview(tier, nextProv, heldCount);
            }}
            className="rounded-md border border-input bg-background px-2 py-1.5 text-xs"
          >
            {tier === "ByokApi" ? (
              <>
                <option value="hunter">Hunter ($0.12)</option>
                <option value="apollo">Apollo ($0.15)</option>
                <option value="exa">Exa ($0.08)</option>
                <option value="firecrawl">Firecrawl ($0.06)</option>
              </>
            ) : (
              <option value="public_dns_mx">Free Local / DNS</option>
            )}
          </select>
        </div>

        <div className="flex flex-col gap-2 text-xs">
          <div className="flex items-center justify-between rounded-lg bg-secondary px-3 py-2">
            <span>Tiers 0–3 (Cache · Repo · DNS · Agent)</span>
            <span className="font-mono font-semibold text-ok">$0.00</span>
          </div>
          <div className="flex items-center justify-between rounded-lg bg-secondary px-3 py-2">
            <span>Estimated Run ({heldCount.toLocaleString()} held contacts)</span>
            <span className={`font-mono font-semibold ${estCents > 0 ? "text-warn" : "text-ok"}`}>
              {`$${(estCents / 100).toFixed(2)}`}
            </span>
          </div>
          <div className="flex items-center justify-between rounded-lg bg-secondary px-3 py-2">
            <span>Workspace Spend / Budget Cap</span>
            <span className="font-mono font-semibold text-muted-foreground">
              {`$${(spentCents / 100).toFixed(2)} / $${(capCents / 100).toFixed(2)}`}
            </span>
          </div>
        </div>

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-input px-3 py-1.5 text-xs font-medium"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!permitted}
            onClick={() => onConfirm(tier, provider)}
            className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-40"
          >
            Run Waterfall
          </button>
        </div>
      </div>
    </div>
  );
}

export interface NewProjectModalProps {
  readonly open: boolean;
  readonly onCreate: (input: { readonly name: string; readonly domain: string; readonly preset: string }) => void;
  readonly onClose: () => void;
}

export function NewProjectModal({ open, onCreate, onClose }: NewProjectModalProps) {
  const [name, setName] = useState("");
  const [domain, setDomain] = useState("");
  const [preset, setPreset] = useState("product");

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/25 p-4" role="presentation">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="New Project"
        className="flex w-full max-w-md flex-col gap-4 rounded-xl border border-border bg-card p-5 shadow-lg"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">New GTM Project</h2>
          <button type="button" onClick={onClose} className="rounded-md border border-input px-2 py-1 text-xs">
            Close
          </button>
        </div>

        <div className="flex flex-col gap-2.5 text-xs">
          <Input
            type="text"
            aria-label="Project name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Project name (e.g. Slop Cash)"
            className="rounded-md border border-input bg-background px-2.5 py-1.5 text-xs"
          />
          <Input
            type="text"
            aria-label="Project domain"
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            placeholder="Domain (optional, e.g. slop.cash)"
            className="rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-xs"
          />
          <select
            aria-label="Project preset"
            value={preset}
            onChange={(e) => setPreset(e.target.value)}
            className="rounded-md border border-input bg-background px-2.5 py-1.5 text-xs"
          >
            <option value="product">Product Launch (Sales + Capital)</option>
            <option value="agency">Service / Agency (Retainers)</option>
            <option value="job_search">Job Search (Applications)</option>
            <option value="creator">Creator / Content (Collabs)</option>
            <option value="fundraise">Fundraise / Ecosystem (Investors + Partners)</option>
          </select>
        </div>

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-md border border-input px-3 py-1.5 text-xs font-medium">
            Cancel
          </button>
          <button
            type="button"
            disabled={name.trim().length === 0}
            onClick={() => {
              onCreate({ name: name.trim(), domain: domain.trim(), preset });
              setName("");
              setDomain("");
            }}
            className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-40"
          >
            Create Project
          </button>
        </div>
      </div>
    </div>
  );
}

export interface NewTrackModalProps {
  readonly open: boolean;
  readonly onCreate: (input: { readonly name: string; readonly goal: string; readonly stages: readonly string[] }) => void;
  readonly onClose: () => void;
}

export function NewTrackModal({ open, onCreate, onClose }: NewTrackModalProps) {
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const [stagesCsv, setStagesCsv] = useState("research, qualified, outreach, replied, meeting, won, lost");

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/25 p-4" role="presentation">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="New Campaign Track"
        className="flex w-full max-w-md flex-col gap-4 rounded-xl border border-border bg-card p-5 shadow-lg"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Add Campaign Track</h2>
          <button type="button" onClick={onClose} className="rounded-md border border-input px-2 py-1 text-xs">
            Close
          </button>
        </div>

        <div className="flex flex-col gap-2.5 text-xs">
          <Input
            type="text"
            aria-label="Track name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Track name (e.g. Enterprise Pilots)"
            className="rounded-md border border-input bg-background px-2.5 py-1.5 text-xs"
          />
          <Input
            type="text"
            aria-label="Track goal"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="Goal (e.g. Close 10 Q2 design partners)"
            className="rounded-md border border-input bg-background px-2.5 py-1.5 text-xs"
          />
          <Input
            type="text"
            aria-label="Track stages"
            value={stagesCsv}
            onChange={(e) => setStagesCsv(e.target.value)}
            placeholder="Comma-separated stages"
            className="rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-xs"
          />
        </div>

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-md border border-input px-3 py-1.5 text-xs font-medium">
            Cancel
          </button>
          <button
            type="button"
            disabled={name.trim().length === 0}
            onClick={() => {
              const stages = stagesCsv
                .split(",")
                .map((s) => s.trim())
                .filter((s) => s.length > 0);
              onCreate({ name: name.trim(), goal: goal.trim(), stages });
              setName("");
              setGoal("");
            }}
            className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-40"
          >
            Add Track
          </button>
        </div>
      </div>
    </div>
  );
}

export interface AddTargetModalProps {
  readonly open: boolean;
  readonly project: ProjectData;
  readonly onAdd: (input: {
    readonly orgName: string;
    readonly domain: string;
    readonly contactName: string;
    readonly role: string;
    readonly email: string;
    readonly pipeline: string;
    readonly segmentId: string | null;
  }) => void;
  readonly onClose: () => void;
}

export function AddTargetModal({ open, project, onAdd, onClose }: AddTargetModalProps) {
  const [orgName, setOrgName] = useState("");
  const [domain, setDomain] = useState("");
  const [contactName, setContactName] = useState("");
  const [role, setRole] = useState("");
  const [email, setEmail] = useState("");
  const [pipeline, setPipeline] = useState(project.activeTrack ?? project.tracks[0]?.slug ?? "default");
  const [segmentId, setSegmentId] = useState("");

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/25 p-4" role="presentation">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Add Target Account"
        className="flex w-full max-w-md flex-col gap-4 rounded-xl border border-border bg-card p-5 shadow-lg"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Add Target Account</h2>
          <button type="button" onClick={onClose} className="rounded-md border border-input px-2 py-1 text-xs">
            Close
          </button>
        </div>

        <div className="flex flex-col gap-2.5 text-xs">
          <Input
            type="text"
            aria-label="Organization name"
            value={orgName}
            onChange={(e) => setOrgName(e.target.value)}
            placeholder="Organization name *"
            className="rounded-md border border-input bg-background px-2.5 py-1.5 text-xs"
          />
          <Input
            type="text"
            aria-label="Organization domain"
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            placeholder="Domain (e.g. acme.ai)"
            className="rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-xs"
          />
          <div className="grid grid-cols-2 gap-2">
            <Input
              type="text"
              aria-label="Contact name"
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
              placeholder="Contact name"
              className="rounded-md border border-input bg-background px-2.5 py-1.5 text-xs"
            />
            <Input
              type="text"
              aria-label="Contact role"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              placeholder="Title / Role"
              className="rounded-md border border-input bg-background px-2.5 py-1.5 text-xs"
            />
          </div>
          <Input
            type="email"
            aria-label="Contact email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email (optional)"
            className="rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-xs"
          />
          <div className="grid grid-cols-2 gap-2">
            <select
              aria-label="Target track"
              value={pipeline}
              onChange={(e) => setPipeline(e.target.value)}
              className="rounded-md border border-input bg-background px-2 py-1.5 text-xs"
            >
              {project.tracks.length > 0 ? (
                project.tracks.map((t) => (
                  <option key={t.slug} value={t.slug}>
                    {t.name}
                  </option>
                ))
              ) : (
                <option value="default">default</option>
              )}
            </select>
            <select
              aria-label="Target market"
              value={segmentId}
              onChange={(e) => setSegmentId(e.target.value)}
              className="rounded-md border border-input bg-background px-2 py-1.5 text-xs"
            >
              <option value="">No market segment</option>
              {project.markets
                .filter((m) => m.status !== "ignored")
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
            </select>
          </div>
        </div>

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-md border border-input px-3 py-1.5 text-xs font-medium">
            Cancel
          </button>
          <button
            type="button"
            disabled={orgName.trim().length === 0}
            onClick={() => {
              onAdd({
                orgName: orgName.trim(),
                domain: domain.trim(),
                contactName: contactName.trim(),
                role: role.trim(),
                email: email.trim(),
                pipeline: pipeline || project.tracks[0]?.slug || "default",
                segmentId: segmentId || null,
              });
              setOrgName("");
              setDomain("");
              setContactName("");
              setRole("");
              setEmail("");
            }}
            className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-40"
          >
            Add Target
          </button>
        </div>
      </div>
    </div>
  );
}
