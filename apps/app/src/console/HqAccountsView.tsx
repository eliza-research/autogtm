import { CopyLinkButton } from "./CopyLinkButton.tsx";
import { INLINE_LINK_CLASS, resolveAccountLinkUrl } from "./link-helpers.ts";
import { type FormEvent, useId, useState } from "react";
import {
  type AccountRosterEntry,
  type AccountRosterOwner,
  type AccountRosterStatus,
  type ActivityAccountType,
  type DomainAuditItem,
  type UpsertAccountRosterInput,
} from "./gojiberry-types.ts";
import { Input } from "@autogtm/design-system";
import { HqDomainDnsDrawer } from "./HqDomainDnsDrawer.tsx";
import { formatChannelName, inferAccountTypeInfo } from "./hq-helpers.ts";

export interface HqAccountsViewProps {
  projectId: string;
  accounts: AccountRosterEntry[];
  domains: DomainAuditItem[] | null;
  domainsLoading: boolean;
  busyKey: string | null;
  onSaveAccount: (input: UpsertAccountRosterInput) => Promise<boolean>;
  onRefreshDomains: () => void;
  onCheckDomain: (domain: string) => Promise<DomainAuditItem | null>;
}

const PLATFORM_OPTIONS = [
  { value: "gmail", label: "Gmail" },
  { value: "proton", label: "Proton Mail" },
  { value: "email", label: "Domain / Website Email" },
  { value: "x", label: "X / Twitter" },
  { value: "instagram", label: "Instagram" },
  { value: "linkedin", label: "LinkedIn" },
  { value: "luma", label: "Luma" },
  { value: "reddit", label: "Reddit" },
  { value: "github", label: "GitHub / HN" },
  { value: "apollo", label: "Apollo / Instantly" },
  { value: "meta-ads", label: "Meta / X Ads" },
  { value: "telegram", label: "Telegram" },
  { value: "imessage", label: "iMessage" },
  { value: "discord", label: "Discord" },
  { value: "facebook", label: "Facebook" },
  { value: "youtube", label: "YouTube" },
] as const;

const ACCOUNT_TYPE_OPTIONS: ReadonlyArray<{ value: "auto" | ActivityAccountType; label: string }> = [
  { value: "auto", label: "Auto-detect" },
  { value: "personal_gmail", label: "Personal Gmail" },
  { value: "proton_mail", label: "Proton Mail" },
  { value: "google_workspace", label: "Google Workspace" },
  { value: "domain_email", label: "Domain Email" },
  { value: "social", label: "Social" },
];

function StatusDot({ status }: { status: AccountRosterStatus }) {
  const cls =
    status === "ready"
      ? "size-1.5 shrink-0 rounded-full bg-ok"
      : status === "warm"
        ? "size-1.5 shrink-0 rounded-full bg-warn"
        : "size-1.5 shrink-0 rounded-full bg-destructive";
  return <span aria-hidden="true" className={cls} />;
}

function AddAccountDrawer({
  projectId,
  busyKey,
  onSaveAccount,
  onCancel,
}: {
  projectId: string;
  busyKey: string | null;
  onSaveAccount: (input: UpsertAccountRosterInput) => Promise<boolean>;
  onCancel: () => void;
}) {
  const formId = useId();
  const [platform, setPlatform] = useState("gmail");
  const [accountType, setAccountType] = useState<"auto" | ActivityAccountType>("auto");
  const [label, setLabel] = useState("");
  const [handleOrEmail, setHandleOrEmail] = useState("");
  const [chromeProfile, setChromeProfile] = useState("");
  const [owner, setOwner] = useState<AccountRosterOwner>("nubs");
  const [loginStatus, setLoginStatus] = useState<AccountRosterStatus>("ready");
  const [vaultRef, setVaultRef] = useState("1Password · GTM Vault / ");
  const [notes, setNotes] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    if (!label.trim() || !handleOrEmail.trim() || !chromeProfile.trim() || !vaultRef.trim()) {
      setFormError("Fill in all required fields. Store only a 1Password reference — never a password.");
      return;
    }
    const ok = await onSaveAccount({
      projectId,
      platform,
      ...(accountType !== "auto" ? { accountType } : {}),
      label: label.trim(),
      handleOrEmail: handleOrEmail.trim(),
      chromeProfile: chromeProfile.trim(),
      owner,
      loginStatus,
      vaultRef: vaultRef.trim(),
      notes: notes.trim() || null,
    });
    if (ok) onCancel();
  };

  return (
    <form
      onSubmit={(event) => void handleSubmit(event)}
      aria-labelledby={`${formId}-title`}
      className="border-b border-border bg-card px-5 py-4"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id={`${formId}-title`} className="text-xs font-medium text-foreground">
          New account binding
        </h2>
        <span className="text-xs text-muted-foreground">1Password references only</span>
      </div>

      {formError ? (
        <div role="alert" className="mb-3 text-xs text-destructive">
          {formError}
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1">
          <label htmlFor={`${formId}-platform`} className="block text-xs text-muted-foreground">
            Platform
          </label>
          <select
            id={`${formId}-platform`}
            name="platform"
            value={platform}
            onChange={(event) => setPlatform(event.target.value)}
            className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs text-foreground"
          >
            {PLATFORM_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor={`${formId}-label`} className="block text-xs text-muted-foreground">
            Account Label
          </label>
          <Input
            id={`${formId}-label`}
            name="label"
            type="text"
            required
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            placeholder="Official X"
            className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs text-foreground"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor={`${formId}-handle`} className="block text-xs text-muted-foreground">
            Handle or Email
          </label>
          <Input
            id={`${formId}-handle`}
            name="handleOrEmail"
            type="text"
            required
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            value={handleOrEmail}
            onChange={(event) => setHandleOrEmail(event.target.value)}
            placeholder="@handle or ops@domain.com"
            className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs text-foreground"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor={`${formId}-profile`} className="block text-xs text-muted-foreground">
            Chrome Profile
          </label>
          <Input
            id={`${formId}-profile`}
            name="chromeProfile"
            type="text"
            required
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            value={chromeProfile}
            onChange={(event) => setChromeProfile(event.target.value)}
            placeholder="Alpha Phone · Official X"
            className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs text-foreground"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor={`${formId}-owner`} className="block text-xs text-muted-foreground">
            Owner
          </label>
          <select
            id={`${formId}-owner`}
            name="owner"
            value={owner}
            onChange={(event) => setOwner(event.target.value === "shaw" ? "shaw" : "nubs")}
            className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs text-foreground"
          >
            <option value="nubs">Nubs</option>
            <option value="shaw">Shaw</option>
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor={`${formId}-status`} className="block text-xs text-muted-foreground">
            Status
          </label>
          <select
            id={`${formId}-status`}
            name="loginStatus"
            value={loginStatus}
            onChange={(event) => {
              const val = event.target.value;
              setLoginStatus(val === "ready" || val === "warm" ? val : "needs_login");
            }}
            className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs text-foreground"
          >
            <option value="ready">Ready</option>
            <option value="warm">Warm</option>
            <option value="needs_login">Needs Login</option>
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor={`${formId}-vault`} className="block text-xs text-muted-foreground">
            1Password Reference
          </label>
          <Input
            id={`${formId}-vault`}
            name="vaultRef"
            type="text"
            required
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            value={vaultRef}
            onChange={(event) => setVaultRef(event.target.value)}
            className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs text-foreground"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor={`${formId}-notes`} className="block text-xs text-muted-foreground">
            Notes
          </label>
          <Input
            id={`${formId}-notes`}
            name="notes"
            type="text"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Optional note"
            className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs text-foreground"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor={`${formId}-account-type`} className="block text-xs text-muted-foreground">
            Account Type
          </label>
          <select
            id={`${formId}-account-type`}
            name="accountType"
            value={accountType}
            onChange={(event) => {
              const val = event.target.value;
              setAccountType(
                val === "personal_gmail" ||
                  val === "proton_mail" ||
                  val === "google_workspace" ||
                  val === "domain_email" ||
                  val === "social"
                  ? val
                  : "auto",
              );
            }}
            className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs text-foreground"
          >
            {ACCOUNT_TYPE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="mt-3 flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-md border border-border bg-background px-3 py-1 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={busyKey !== null}
          className="rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-45"
        >
          {busyKey === "account-save" ? "Saving..." : "Save Account"}
        </button>
      </div>
    </form>
  );
}

function DnsCheckDot({ ok, warn }: { ok: boolean; warn?: boolean }) {
  const cls = ok
    ? "size-1.5 shrink-0 rounded-full bg-ok"
    : warn
      ? "size-1.5 shrink-0 rounded-full bg-warn"
      : "size-1.5 shrink-0 rounded-full bg-destructive";
  return <span aria-hidden="true" className={cls} />;
}

function DomainGradeText({ grade, score }: { grade: DomainAuditItem["grade"]; score: number }) {
  const color =
    grade === "A+" || grade === "A"
      ? "text-ok"
      : grade === "B" || grade === "C"
        ? "text-warn"
        : "text-destructive";
  return (
    <span className={`font-mono font-semibold tabular-nums ${color}`} title={`Deliverability score ${score}/100`}>
      {grade}
    </span>
  );
}

function DomainsDnsSection({
  domainList,
  domainsLoading,
  busyKey,
  selectedDomainName,
  customDomain,
  onCustomDomainChange,
  onSelectDomain,
  onCheckSubmit,
  onRefreshDomains,
}: {
  domainList: DomainAuditItem[];
  domainsLoading: boolean;
  busyKey: string | null;
  selectedDomainName: string | null;
  customDomain: string;
  onCustomDomainChange: (value: string) => void;
  onSelectDomain: (domain: string) => void;
  onCheckSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onRefreshDomains: () => void;
}) {
  return (
    <section aria-label="Domains and Email DNS" className="border-t border-border">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-background px-5 py-3">
        <div className="flex items-center gap-3">
          <h2 className="text-xs font-medium text-foreground">Domains &amp; Email DNS</h2>
          <span className="text-xs tabular-nums text-muted-foreground">
            {domainsLoading && domainList.length === 0
              ? "Auditing DNS..."
              : `${domainList.length} domains · Click a row for Cloudflare + Resend or Gmail DNS`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <form onSubmit={onCheckSubmit} className="flex items-center gap-1.5">
            <Input
              type="text"
              aria-label="Check another domain"
              value={customDomain}
              onChange={(event) => onCustomDomainChange(event.target.value)}
              placeholder="Check another domain..."
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              className="w-48 rounded-md border border-border bg-background px-2.5 py-1 text-xs text-foreground placeholder:text-muted-foreground"
            />
            <button
              type="submit"
              disabled={domainsLoading || busyKey !== null || !customDomain.trim()}
              className="rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-45"
            >
              {busyKey === "domain-check" ? "Checking..." : "Check"}
            </button>
          </form>

          <button
            type="button"
            disabled={domainsLoading || busyKey !== null}
            onClick={onRefreshDomains}
            className="rounded-md border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-45"
          >
            {domainsLoading ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </div>

      <div
        tabIndex={0}
        role="region"
        aria-label="Domains and Email DNS table"
        data-hq-table-wrap=""
        className="min-w-0 overflow-x-auto"
      >
        <table className="w-full min-w-[580px] table-fixed border-collapse text-left text-xs">
          <thead className="border-b border-border bg-muted text-muted-foreground">
            <tr>
              <th scope="col" className="w-[20%] px-5 py-2 font-medium">Domain</th>
              <th scope="col" className="w-[17%] px-2.5 py-2 font-medium">Project / Owner</th>
              <th scope="col" className="w-[20%] px-2.5 py-2 font-medium">Provider</th>
              <th scope="col" className="w-[34%] px-2.5 py-2 font-medium">MX / SPF / DMARC / DKIM</th>
              <th scope="col" className="w-[9%] pr-5 pl-2 py-2 text-right font-medium">Grade</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {domainsLoading && domainList.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-5 py-8 text-center text-muted-foreground">
                  Running read-only DNS audit for sending domains...
                </td>
              </tr>
            ) : domainList.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-5 py-8 text-center text-muted-foreground">
                  No domains audited yet. Click Refresh or check a domain above.
                </td>
              </tr>
            ) : (
              domainList.map((item) => {
                const active = selectedDomainName === item.domain;
                const ownerLabel =
                  item.owner === "shaw" ? "Shaw" : item.owner === "nubs" ? "Nubs" : "Custom";
                return (
                  <tr
                    key={item.domain}
                    onClick={() => onSelectDomain(item.domain)}
                    className={
                      active
                        ? "cursor-pointer bg-secondary"
                        : "cursor-pointer transition-colors hover:bg-secondary/50"
                    }
                  >
                    <th scope="row" className="truncate px-5 py-2.5 font-mono font-medium text-foreground">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            onSelectDomain(item.domain);
                          }}
                          className="min-w-0 truncate text-left font-mono font-medium text-foreground hover:underline"
                        >
                          {item.domain}
                        </button>
                        <a
                          href={`https://${item.domain}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open https://${item.domain}`}
                          title={`Open https://${item.domain}`}
                          onClick={(event) => event.stopPropagation()}
                          className="shrink-0 text-info transition-opacity hover:opacity-80"
                        >
                          ↗
                        </a>
                      </div>
                    </th>
                    <td className="truncate px-2.5 py-2.5 text-foreground" title={`${item.projectLabel} · ${ownerLabel}`}>
                      {item.projectLabel} · <span className="text-muted-foreground">{ownerLabel}</span>
                    </td>
                    <td className="truncate px-2.5 py-2.5 text-muted-foreground" title={item.mx.providerHint ?? "Not configured"}>
                      {item.mx.providerHint ?? "Not configured"}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2.5">
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1">
                          <DnsCheckDot ok={item.mx.valid} />
                          <span className={item.mx.valid ? "text-foreground" : undefined}>MX</span>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <DnsCheckDot ok={item.spf.valid} warn={item.spf.present && !item.spf.valid} />
                          <span className={item.spf.valid ? "text-foreground" : undefined}>SPF</span>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <DnsCheckDot
                            ok={item.dmarc.valid && item.dmarc.policy !== "none"}
                            warn={item.dmarc.present && item.dmarc.policy === "none"}
                          />
                          <span className={item.dmarc.valid ? "text-foreground" : undefined}>DMARC</span>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <DnsCheckDot ok={item.dkim.valid} />
                          <span className={item.dkim.valid ? "text-foreground" : undefined}>DKIM</span>
                        </span>
                      </div>
                    </td>
                    <td className="whitespace-nowrap pr-5 pl-2 py-2.5 text-right">
                      <DomainGradeText grade={item.grade} score={item.score} />
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function HqAccountsView({
  projectId,
  accounts,
  domains,
  domainsLoading,
  busyKey,
  onSaveAccount,
  onRefreshDomains,
  onCheckDomain,
}: HqAccountsViewProps) {
  const [adding, setAdding] = useState(false);
  const [selectedDomainName, setSelectedDomainName] = useState<string | null>(null);
  const [customDomain, setCustomDomain] = useState("");

  const readyCount = accounts.filter((a) => a.loginStatus === "ready").length;
  const warmCount = accounts.filter((a) => a.loginStatus === "warm").length;
  const needsLoginCount = accounts.filter((a) => a.loginStatus === "needs_login").length;
  const domainList = domains ?? [];
  const selectedDomain = selectedDomainName
    ? domainList.find((item) => item.domain === selectedDomainName) ?? null
    : null;

  const handleCheckDomainSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleaned = customDomain.trim();
    if (!cleaned) return;
    const checked = await onCheckDomain(cleaned);
    if (checked) {
      setCustomDomain("");
      setSelectedDomainName(checked.domain);
    }
  };

  const updateStatus = (entry: AccountRosterEntry, nextStatus: AccountRosterStatus) => {
    void onSaveAccount({
      id: entry.id,
      projectId: entry.projectId,
      platform: entry.platform,
      ...(entry.accountType ? { accountType: entry.accountType } : {}),
      label: entry.label,
      handleOrEmail: entry.handleOrEmail,
      chromeProfile: entry.chromeProfile,
      owner: entry.owner,
      loginStatus: nextStatus,
      vaultRef: entry.vaultRef,
      notes: entry.notes,
    });
  };

  return (
    <section aria-label="Accounts and Chrome profiles" className="flex min-h-0 min-w-0 flex-1 flex-col lg:h-full">
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border px-5">
        <div className="flex items-center gap-3">
          <h1 className="font-medium text-foreground">Accounts</h1>
          <span className="text-xs tabular-nums text-muted-foreground">
            {readyCount} ready · {warmCount} warm · {needsLoginCount} needs login · 1Password refs only
          </span>
        </div>

        <button
          type="button"
          aria-expanded={adding}
          onClick={() => setAdding((prev) => !prev)}
          className="rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-foreground hover:opacity-90"
        >
          {adding ? "Cancel" : "+ Add Account"}
        </button>
      </header>

      {adding ? (
        <AddAccountDrawer
          projectId={projectId}
          busyKey={busyKey}
          onSaveAccount={onSaveAccount}
          onCancel={() => setAdding(false)}
        />
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          <div
            tabIndex={0}
            role="region"
            aria-label="Accounts table"
            data-hq-table-wrap=""
            className="min-w-0 overflow-x-auto"
          >
            <table className="w-full min-w-[780px] table-fixed border-collapse text-left text-xs">
              <thead className="border-b border-border bg-muted text-muted-foreground">
                <tr>
                  <th scope="col" className="w-[12%] px-5 py-2 font-medium">Platform</th>
                  <th scope="col" className="w-[24%] px-3 py-2 font-medium">Account / Handle</th>
                  <th scope="col" className="w-[22%] px-3 py-2 font-medium">Chrome Profile</th>
                  <th scope="col" className="w-[7%] px-3 py-2 font-medium">Owner</th>
                  <th scope="col" className="w-[15%] px-3 py-2 font-medium">Status</th>
                  <th scope="col" className="w-[20%] px-3 py-2 font-medium">1Password</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {accounts.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-10 text-center text-muted-foreground">
                      No accounts added yet.
                    </td>
                  </tr>
                ) : (
                  accounts.map((entry) => {
                    const accountTypeInfo = inferAccountTypeInfo(entry);
                    const accountHref = resolveAccountLinkUrl(entry.platform, entry.handleOrEmail, entry.accountType);
                    return (
                      <tr key={entry.id} className="transition-colors hover:bg-secondary/50">
                        <th scope="row" className="px-5 py-2.5 text-left font-medium text-foreground">
                          <div className="truncate">{formatChannelName(entry.platform)}</div>
                          <div className="mt-0.5 truncate text-[11px] font-normal text-muted-foreground">
                            {accountTypeInfo.label}
                          </div>
                        </th>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="truncate font-mono text-foreground" title={entry.handleOrEmail}>
                                {accountHref ? (
                                  <a
                                    href={accountHref.href}
                                    target={accountHref.external ? "_blank" : undefined}
                                    rel={accountHref.external ? "noopener noreferrer" : undefined}
                                    title={accountHref.href}
                                    className={INLINE_LINK_CLASS}
                                  >
                                    {entry.handleOrEmail}
                                  </a>
                                ) : (
                                  entry.handleOrEmail
                                )}
                              </div>
                              <div className="truncate text-muted-foreground" title={entry.label}>
                                {entry.label}
                              </div>
                            </div>
                            <CopyLinkButton
                              value={entry.handleOrEmail}
                              label="Copy"
                              className="shrink-0 rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground"
                            />
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-foreground" title={entry.chromeProfile}>
                              {entry.chromeProfile}
                            </span>
                            <CopyLinkButton
                              value={entry.chromeProfile}
                              label="Copy"
                              className="shrink-0 rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground"
                            />
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-foreground">
                          {entry.owner === "shaw" ? "Shaw" : "Nubs"}
                        </td>
                        <td className="px-3 py-2.5">
                          <span className="flex w-full min-w-0 items-center gap-1.5 overflow-hidden">
                            <StatusDot status={entry.loginStatus} />
                            <select
                              aria-label={`Login status for ${entry.label}`}
                              disabled={busyKey !== null}
                              value={entry.loginStatus}
                              onChange={(event) => {
                                const val = event.target.value;
                                updateStatus(entry, val === "ready" || val === "warm" ? val : "needs_login");
                              }}
                              className="min-w-0 flex-1 truncate bg-transparent pr-1 text-xs text-foreground outline-none"
                            >
                              <option value="ready">Ready</option>
                              <option value="warm">Warm</option>
                              <option value="needs_login">Needs Login</option>
                            </select>
                          </span>
                        </td>
                        <td className="truncate px-3 py-2.5 text-muted-foreground" title={entry.vaultRef}>
                          {entry.vaultRef.replace(/^1Password\s*·\s*/u, "")}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <DomainsDnsSection
            domainList={domainList}
            domainsLoading={domainsLoading}
            busyKey={busyKey}
            selectedDomainName={selectedDomain?.domain ?? null}
            customDomain={customDomain}
            onCustomDomainChange={setCustomDomain}
            onSelectDomain={setSelectedDomainName}
            onCheckSubmit={(event) => void handleCheckDomainSubmit(event)}
            onRefreshDomains={onRefreshDomains}
          />
        </div>

        {selectedDomain ? (
          <HqDomainDnsDrawer
            key={selectedDomain.domain}
            item={selectedDomain}
            onClose={() => setSelectedDomainName(null)}
          />
        ) : null}
      </div>
    </section>
  );
}
