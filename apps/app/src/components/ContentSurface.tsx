// spec/app/index.md, "Story: Navigate and operate the unified workspace"
import { Input, Textarea } from "@autogtm/design-system";
import { useState } from "react";
import { lintClaimsText } from "../data/demo-data.ts";
import type { CalendarSlot, ChannelKind, EngagerItem, ProjectData } from "../data/types.ts";
import { ChannelBadge, OrgEmblem } from "./icons.tsx";

export interface ContentSurfaceProps {
  readonly project: ProjectData;
  readonly claimsOn: boolean;
  readonly onSavePost: (slotId: string, platform: ChannelKind, title: string, body: string, firstReply: string) => void;
  readonly onPromoteEngager: (engager: EngagerItem) => void;
}

const PLATFORMS: readonly ChannelKind[] = ["LinkedIn", "X", "Blog", "Video"];

export function ContentSurface({
  project,
  claimsOn,
  onSavePost,
  onPromoteEngager,
}: ContentSurfaceProps) {
  const firstSlot = project.calendar[0];
  const [slotId, setSlotId] = useState<string>(firstSlot?.id ?? "slot-1");
  const [platform, setPlatform] = useState<ChannelKind>(firstSlot?.platform ?? "LinkedIn");
  const [title, setTitle] = useState<string>(firstSlot?.title ?? "");
  const [body, setBody] = useState<string>(firstSlot?.body ?? "");
  const [firstReply, setFirstReply] = useState<string>(firstSlot?.firstReply ?? "");

  const [engHandle, setEngHandle] = useState("");
  const [engCompany, setEngCompany] = useState("");
  const [engQuote, setEngQuote] = useState("");

  const loadSlot = (slot: CalendarSlot) => {
    setSlotId(slot.id);
    setPlatform(slot.platform ?? "LinkedIn");
    setTitle(slot.title);
    setBody(slot.body);
    setFirstReply(slot.firstReply);
  };

  const violations = lintClaimsText(`${title}\n${body}\n${firstReply}`, project.dontSay, claimsOn);
  const scheduledCount = project.calendar.filter((c) => c.title.length > 0).length;

  const handleManualPromote = () => {
    if (!engHandle.trim()) return;
    onPromoteEngager({
      id: `eng-manual-${Date.now()}`,
      name: engHandle.trim(),
      company: engCompany.trim() || project.name,
      platform,
      quote: engQuote.trim() || `Engaged with ${title || "post"}`,
      fit: 85,
      promoted: false,
    });
    setEngHandle("");
    setEngCompany("");
    setEngQuote("");
  };

  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Content Calendar</h2>
          <span className="font-mono text-xs text-muted-foreground">
            {scheduledCount} items{project.activeTrack ? ` · ${project.activeTrack}` : ""}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          {project.calendar.map((slot) => {
            const active = slot.id === slotId;
            return (
              <button
                key={slot.id}
                type="button"
                onClick={() => loadSlot(slot)}
                className={`flex min-h-24 flex-col justify-between rounded-lg border p-2.5 text-left transition-colors ${
                  active ? "border-primary bg-accent" : "border-border bg-secondary hover:bg-accent"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] font-semibold text-muted-foreground">
                    {slot.day} {slot.date}
                  </span>
                  {slot.platform && <ChannelBadge kind={slot.platform} size={15} />}
                </div>
                {slot.title ? (
                  <div className="mt-1.5 flex flex-col gap-1">
                    <span className="line-clamp-2 text-[11px] font-semibold leading-snug">{slot.title}</span>
                    <span className="font-mono text-[10px] text-primary">{slot.status}</span>
                  </div>
                ) : (
                  <span className="text-[11px] text-muted-foreground">+ Slot</span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-sm lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Post Composer</h2>
            <div className="flex items-center gap-1.5">
              {PLATFORMS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPlatform(p)}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${
                    platform === p ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground"
                  }`}
                >
                  <ChannelBadge kind={p} size={14} />
                  <span>{p}</span>
                </button>
              ))}
            </div>
          </div>

          <Input
            type="text"
            aria-label="Post headline"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Post headline"
            className="rounded-md border border-input bg-background px-2.5 py-1.5 text-xs font-medium"
          />

          <Textarea
            aria-label="Main post body"
            rows={4}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Link-free main post..."
            className="rounded-md border border-input bg-background p-2.5 text-xs"
          />

          <Input
            type="text"
            aria-label="First reply proof link"
            value={firstReply}
            onChange={(e) => setFirstReply(e.target.value)}
            placeholder="First reply proof / link"
            className="rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-xs"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            {violations.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {violations.map((v) => (
                  <span key={v.phrase} className="rounded-full bg-destructive-wash px-2.5 py-0.5 font-mono text-[11px] font-semibold text-destructive">
                    Blocked: {v.phrase} → {v.fix}
                  </span>
                ))}
              </div>
            ) : (
              <span className="rounded-full bg-ok-wash px-2.5 py-0.5 text-[11px] font-semibold text-ok">
                {claimsOn ? "Claims clean" : "Claims OFF"}
              </span>
            )}
            <button
              type="button"
              disabled={violations.length > 0 || (title.trim().length === 0 && body.trim().length === 0)}
              onClick={() => onSavePost(slotId, platform, title.trim() || body.trim().slice(0, 48), body, firstReply)}
              className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-40"
            >
              + Save Post
            </button>
          </div>
        </section>

        <div className="flex flex-col gap-4 lg:col-span-5">
          <section className="flex flex-col gap-2.5 rounded-xl border border-border bg-card p-4 shadow-sm">
            <h2 className="text-sm font-semibold">Promote Engager → Signal</h2>
            {project.engagers.map((eng) => (
              <div key={eng.id} className="flex items-center justify-between gap-2 rounded-lg border border-border bg-secondary p-2.5">
                <div className="flex min-w-0 items-center gap-2">
                  <ChannelBadge kind={eng.platform} size={17} />
                  <OrgEmblem name={eng.company} size="sm" />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold">
                      {eng.name} · {eng.company}
                    </div>
                    <div className="truncate text-[11px] text-muted-foreground">{eng.quote}</div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={eng.promoted}
                  onClick={() => onPromoteEngager(eng)}
                  className="shrink-0 rounded-md bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground disabled:opacity-40"
                >
                  {eng.promoted ? "In Signals" : "+ Signal"}
                </button>
              </div>
            ))}

            <div className="flex flex-col gap-1.5 rounded-lg border border-border bg-secondary p-2.5">
              <div className="grid grid-cols-2 gap-1.5">
                <Input
                  type="text"
                  aria-label="Engager handle or name"
                  value={engHandle}
                  onChange={(e) => setEngHandle(e.target.value)}
                  placeholder="@handle or name"
                  className="rounded-md border border-input bg-card px-2 py-1 text-xs"
                />
                <Input
                  type="text"
                  aria-label="Engager company"
                  value={engCompany}
                  onChange={(e) => setEngCompany(e.target.value)}
                  placeholder="Company"
                  className="rounded-md border border-input bg-card px-2 py-1 text-xs"
                />
              </div>
              <div className="flex gap-1.5">
                <Input
                  type="text"
                  aria-label="Engager comment"
                  value={engQuote}
                  onChange={(e) => setEngQuote(e.target.value)}
                  placeholder="Comment or buying signal note"
                  className="min-w-0 flex-1 rounded-md border border-input bg-card px-2 py-1 text-xs"
                />
                <button
                  type="button"
                  disabled={engHandle.trim().length === 0}
                  onClick={handleManualPromote}
                  className="shrink-0 rounded-md bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground disabled:opacity-40"
                >
                  Promote
                </button>
              </div>
            </div>
          </section>

          <section className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4 shadow-sm">
            <h2 className="text-sm font-semibold">Standing Answers</h2>
            {project.standingAnswers.length > 0 ? (
              project.standingAnswers.map((ans) => (
                <div key={ans.id} className="rounded-lg bg-secondary p-2.5 text-xs">
                  <div className="font-semibold text-primary">{ans.trigger}</div>
                  <p className="mt-0.5 text-muted-foreground">{ans.reply}</p>
                </div>
              ))
            ) : (
              <span className="text-xs text-muted-foreground">No standing answers yet. Add one in Claims Register.</span>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
