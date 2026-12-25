// spec/app/index.md, "Story: Navigate and operate the unified workspace"
import { Input, Textarea } from "@autogtm/design-system";
import { useState } from "react";
import { lintClaimsText } from "../data/demo-data.ts";
import type { ChannelKind, InboxThread, ProjectData } from "../data/types.ts";
import { ChannelBadge, OrgEmblem } from "./icons.tsx";

export interface InboxSurfaceProps {
  readonly project: ProjectData;
  readonly claimsOn: boolean;
  readonly onIngestReply: (input: { readonly fromAddr: string; readonly channel: ChannelKind; readonly subject: string; readonly body: string }) => void;
  readonly onStageReply: (thread: InboxThread, replyText: string) => void;
  readonly onApplyStop: (thread: InboxThread) => void;
}

function intentBadgeClass(intent: InboxThread["intent"]): string {
  if (intent === "Interested") return "bg-ok-wash text-ok";
  if (intent === "Question") return "bg-accent text-primary";
  if (intent === "OOO") return "bg-warn-wash text-warn";
  return "bg-destructive-wash text-destructive";
}

function LogReplyPanel({
  onSubmit,
}: {
  readonly onSubmit: (input: { readonly fromAddr: string; readonly channel: ChannelKind; readonly subject: string; readonly body: string }) => void;
}) {
  const [fromAddr, setFromAddr] = useState("");
  const [channel, setChannel] = useState<ChannelKind>("Email");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");

  const handleLog = () => {
    if (!fromAddr.trim() || !body.trim()) return;
    onSubmit({ fromAddr: fromAddr.trim(), channel, subject: subject.trim(), body: body.trim() });
    setFromAddr("");
    setSubject("");
    setBody("");
  };

  return (
    <section className="flex flex-col gap-2.5 rounded-xl border border-border bg-card p-4 shadow-sm">
      <h2 className="text-sm font-semibold">Log Inbound Reply (Auto-classifies Live / OOO / STOP)</h2>
      <div className="grid grid-cols-1 gap-2 md:grid-cols-12">
        <Input
          type="text"
          aria-label="Sender email or handle"
          value={fromAddr}
          onChange={(e) => setFromAddr(e.target.value)}
          placeholder="sender@company.com or @handle"
          className="rounded-md border border-input bg-background px-2.5 py-1.5 text-xs md:col-span-4"
        />
        <select
          aria-label="Reply channel"
          value={channel}
          onChange={(e) => setChannel(e.target.value as ChannelKind)}
          className="rounded-md border border-input bg-background px-2 py-1.5 text-xs md:col-span-2"
        >
          {(["Email", "LinkedIn", "X", "Telegram", "Reddit"] as const).map((ch) => (
            <option key={ch} value={ch}>
              {ch}
            </option>
          ))}
        </select>
        <Input
          type="text"
          aria-label="Reply subject"
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          placeholder="Subject (optional)"
          className="rounded-md border border-input bg-background px-2.5 py-1.5 text-xs md:col-span-6"
        />
      </div>
      <Textarea
        aria-label="Inbound reply message"
        rows={3}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder="Paste inbound reply text (OOO dates or STOP requests are enforced automatically)..."
        className="w-full rounded-md border border-input bg-background p-2.5 text-xs"
      />
      <div className="flex justify-end">
        <button
          type="button"
          disabled={fromAddr.trim().length === 0 || body.trim().length === 0}
          onClick={handleLog}
          className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-40"
        >
          Ingest & Classify
        </button>
      </div>
    </section>
  );
}

export function InboxSurface({
  project,
  claimsOn,
  onIngestReply,
  onStageReply,
  onApplyStop,
}: InboxSurfaceProps) {
  const [intentFilter, setIntentFilter] = useState<"all" | InboxThread["intent"]>("all");
  const [selectedId, setSelectedId] = useState<string | null>(project.inbox[0]?.id ?? null);
  const [replyEdits, setReplyEdits] = useState<Readonly<Record<string, string>>>({});
  const [showLogForm, setShowLogForm] = useState(false);

  const filtered = project.inbox.filter((th) => intentFilter === "all" || th.intent === intentFilter);
  const active = filtered.find((th) => th.id === selectedId) ?? filtered[0] ?? null;
  const replyText = active ? (replyEdits[active.id] ?? active.draftReply) : "";
  const violations = active ? lintClaimsText(replyText, project.dontSay, claimsOn) : [];
  const isStopped = active ? active.intent === "STOP" || project.stopFence.includes(active.domain) : false;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-4 py-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-1.5">
          {(["all", "Interested", "Question", "OOO", "STOP"] as const).map((intent) => (
            <button
              key={intent}
              type="button"
              onClick={() => setIntentFilter(intent)}
              className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                intentFilter === intent
                  ? "bg-primary text-primary-foreground"
                  : "bg-secondary text-muted-foreground hover:bg-accent"
              }`}
            >
              {intent === "all" ? `All (${project.inbox.length})` : intent}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setShowLogForm((v) => !v)}
          className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground"
        >
          {showLogForm ? "Cancel" : "+ Log Inbound Reply"}
        </button>
      </div>

      {showLogForm && (
        <LogReplyPanel
          onSubmit={(input) => {
            onIngestReply(input);
            setShowLogForm(false);
          }}
        />
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <section className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3.5 shadow-sm lg:col-span-5">
          {filtered.length > 0 ? (
            filtered.map((th) => {
              const isSelected = active?.id === th.id;
              return (
                <button
                  key={th.id}
                  type="button"
                  onClick={() => setSelectedId(th.id)}
                  className={`flex flex-col gap-1.5 rounded-lg border p-2.5 text-left transition-colors ${
                    isSelected ? "border-primary bg-accent" : "border-border bg-secondary hover:bg-accent"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <ChannelBadge kind={th.channel} size={16} />
                      <span className="truncate text-xs font-semibold">{th.contact}</span>
                      <span className="truncate text-[11px] text-muted-foreground">{th.company}</span>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{th.time}</span>
                  </div>
                  <p className="truncate text-xs text-muted-foreground">{th.snippet}</p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${intentBadgeClass(th.intent)}`}>
                      {th.intent}
                    </span>
                    {th.oooResumeOn && (
                      <span className="rounded-full bg-warn-wash px-2 py-0.5 font-mono text-[10px] text-warn">
                        Resume {th.oooResumeOn}
                      </span>
                    )}
                    {th.lease && (
                      <span className="rounded-full bg-card px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                        Lease: {th.lease}
                      </span>
                    )}
                  </div>
                </button>
              );
            })
          ) : (
            <div className="p-6 text-center text-xs text-muted-foreground">
              No threads yet. Use + Log Inbound Reply to ingest responses.
            </div>
          )}
        </section>

        <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-sm lg:col-span-7">
          {active ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                <div className="flex items-center gap-2">
                  <ChannelBadge kind={active.channel} size={20} />
                  <OrgEmblem name={active.company} />
                  <div>
                    <div className="text-sm font-semibold">{active.contact}</div>
                    <div className="font-mono text-[11px] text-muted-foreground">
                      {active.company} · {active.domain}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${intentBadgeClass(active.intent)}`}>
                    {active.intent}
                  </span>
                  <button
                    type="button"
                    disabled={isStopped}
                    onClick={() => onApplyStop(active)}
                    className="rounded-md bg-destructive px-2.5 py-1 text-xs font-semibold text-destructive-foreground disabled:opacity-40"
                  >
                    Mark STOP
                  </button>
                </div>
              </div>

              <div className="flex flex-col gap-2">
                {active.messages.map((msg) => (
                  <div
                    key={`${msg.dir}-${msg.time}-${msg.sender}-${msg.text.slice(0, 24)}`}
                    className={`flex flex-col gap-1 rounded-lg p-3 text-xs ${
                      msg.dir === "outbound"
                        ? "ml-6 border border-border bg-accent"
                        : "mr-6 border border-border bg-secondary"
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span className="font-semibold text-foreground">{msg.sender}</span>
                      <span className="font-mono">{msg.time}</span>
                    </div>
                    <p className="leading-relaxed">{msg.text}</p>
                  </div>
                ))}
              </div>

              <div className="mt-auto flex flex-col gap-2 border-t border-border pt-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold">Reply Draft (Queued for Approval)</span>
                  {violations.length > 0 ? (
                    <span className="rounded-full bg-destructive-wash px-2 py-0.5 text-[11px] font-semibold text-destructive">
                      Claims blocked ({violations.length})
                    </span>
                  ) : (
                    <span className="rounded-full bg-ok-wash px-2 py-0.5 text-[11px] font-semibold text-ok">
                      Claims clean
                    </span>
                  )}
                </div>
                <Textarea
                  aria-label="Reply composer"
                  rows={3}
                  disabled={isStopped}
                  value={replyText}
                  onChange={(e) => setReplyEdits((prev) => ({ ...prev, [active.id]: e.target.value }))}
                  placeholder={isStopped ? "Suppressed by global STOP fence" : "Draft response..."}
                  className="w-full rounded-md border border-input bg-background p-2.5 text-xs disabled:opacity-50"
                />
                {violations.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {violations.map((v) => (
                      <span key={v.phrase} className="rounded-md bg-destructive-wash px-2 py-0.5 font-mono text-[11px] text-destructive">
                        {v.phrase} → {v.fix}
                      </span>
                    ))}
                  </div>
                )}
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={isStopped || violations.length > 0 || replyText.trim().length === 0}
                    onClick={() => onStageReply(active, replyText)}
                    className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-40"
                  >
                    Stage Reply
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="p-6 text-center text-xs text-muted-foreground">Select a thread or log an inbound reply.</div>
          )}
        </section>
      </div>
    </div>
  );
}
