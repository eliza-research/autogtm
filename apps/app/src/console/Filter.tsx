// spec/app/index.md, "Copied threads wait beside replies"
import { accountWords, channelName, type Filters, type InboxItem, statusWords } from "./inbox-items.ts";
import { when } from "./screen.ts";
import { Dot, quiet, SearchBox } from "./ui.tsx";
import { accountTypes, type CopiedInbox, type ProjectRow } from "./view.ts";

type Options = readonly (readonly [value: string, label: string])[];
const states: Options = [["reply", "Needs an answer"], ["hot_update", statusWords.hot_update], ["open", statusWords.open], ["waiting", statusWords.waiting_on_them], ["seen", statusWords.seen],
  ["closed", "Closed"], ["closed_stop", "Stopped"], ["all", "Everything"]];
const directions: Options = [["", "Sent and received"], ["sent", "Sent and published"], ["received", "Received"], ["needs_reply", "Needs reply"]];
const kinds: Options = [["", "Every account"], ...accountTypes.map(kind => [kind, accountWords[kind]] as const)];

function Pick({ label, value, options, quint, onChange }: { label: string; value: string; options: Options; quint: string; onChange: (value: string) => void }) {
  return (
    <select aria-label={label} value={value} onChange={event => onChange(event.target.value)} data-story='spec/app/index.md, "Story: Approve messages and answer replies"' data-quint={quint}
      className="min-h-9 min-w-0 flex-1 rounded-md border border-input bg-card px-2 text-xs text-foreground">
      {options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
    </select>
  );
}

export function Filter({ tab, items, filters, onChange }: { tab: "reply" | "activity"; items: readonly InboxItem[]; filters: Filters; onChange: (next: Filters) => void }) {
  const found = [...new Set(items.map(row => row.channel))].sort((a, b) => a.localeCompare(b));
  const channels = filters.channel && !found.includes(filters.channel) ? [...found, filters.channel] : found;
  const pick = (next: Partial<Filters>) => onChange({ ...filters, ...next });
  return (
    <div role="search" aria-label="Filter this list" className="space-y-1.5 border-b border-border px-4 py-2">
      <div className="flex flex-wrap gap-1.5">
        {tab === "reply" ? <Pick label="Status" value={filters.show} options={states} quint="threadList" onChange={show => pick({ show })} />
          : <><Pick label="Direction" value={filters.direction} options={directions} quint="otherSide" onChange={direction => pick({ direction })} />
            <Pick label="Account type" value={filters.account} options={kinds} quint="otherSide" onChange={account => pick({ account })} /></>}
        <Pick label="Channel" value={filters.channel} options={[["", "Every channel"], ...channels.map(name => [name, name] as const)]} quint={tab === "reply" ? "threadList" : "otherSide"} onChange={channel => pick({ channel })} />
      </div>
      <SearchBox label="Search" value={filters.query} onChange={query => pick({ query })} />
    </div>
  );
}

// spec/app/index.md, "Activity shows copied mail and posts"
export function Freshness({ projects, copied }: { projects: readonly ProjectRow[]; copied: Readonly<Partial<Record<string, CopiedInbox>>> }) {
  const latest = new Map<string, number>();
  for (const { channel, at } of projects.flatMap(row => copied[row.id]?.copies ?? [])) latest.set(channel, Math.max(at, latest.get(channel) ?? 0));
  const stale = projects.flatMap(row => (copied[row.id]?.stale ?? []).map(({ channel, latestSyncedAt }) => ({
    key: row.id + channel, words: channelName(channel) + (projects.length > 1 ? " for " + row.name : "") + (latestSyncedAt === null ? " was never copied" : " was last copied " + when(latestSyncedAt)),
  })));
  const fresh = [...latest].filter(([channel]) => !projects.some(row => copied[row.id]?.stale.some(item => item.channel === channel)));
  if (!stale.length && !fresh.length) return null;
  return (
    <div role="note" aria-label="How fresh the copies are" className="space-y-0.5 border-b border-border px-4 py-2 text-xs">
      {fresh.length ? <p className={quiet}>{fresh.map(([channel, at]) => channelName(channel) + " copied " + when(at)).join(" · ")}</p> : null}
      {stale.map(({ key, words }) => <p key={key} className="flex items-center gap-1.5 text-warn"><Dot tone="warn" />{words}</p>)}
    </div>
  );
}
