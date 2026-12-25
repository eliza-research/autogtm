// spec/engine/index.md, "Story: Publish social posts"
import { type DraftItem, inboxItems, toItem } from "./messages.ts";
import type { PartProps } from "./Project.tsx";
import { channelName } from "./screen.ts";
import { Dot, Empty, Panel, quiet } from "./ui.tsx";
import type { Asset, PipelineView } from "./view.ts";

export function Video({ asset }: { asset: Asset }) {
  const name = asset.description || asset.id;
  return (
    <article aria-label={name} className="min-w-0">
      {!asset.streamAvailable ? <p className="flex min-h-40 items-center justify-center rounded-lg bg-secondary px-3 text-center text-muted-foreground">The file is not on this computer.</p>
        : asset.format.startsWith("video/") ? (
          <video controls playsInline preload="metadata" src={asset.streamUrl} aria-label={"Play " + name}
            className="max-h-96 w-full rounded-lg bg-secondary object-contain"><track kind="captions" label="No captions file" /></video>
        ) : <img src={asset.streamUrl} alt={name} className="max-h-96 w-full rounded-lg bg-secondary object-contain" />}
      <h3 className="mt-2 text-sm font-medium wrap-anywhere">{name}</h3>
    </article>
  );
}

const checks = ({ gates }: Asset) => gates.filter(gate => !gate.passed)
  .map(({ stage }) => stage === "VideoQa" ? "quality" : stage.replace(/^Video/u, "").replaceAll(/\B[A-Z]/gu, letter => " " + letter).toLowerCase());

function Thumbnail({ asset }: { asset: Asset | undefined }) {
  if (!asset?.streamAvailable) return null;
  const look = "size-12 shrink-0 rounded-md bg-secondary object-cover";
  return asset.format.startsWith("video/") ? <video muted playsInline preload="metadata" src={asset.streamUrl} aria-hidden="true" tabIndex={-1} className={look} />
    : <img src={asset.streamUrl} alt="" className={look} />;
}

const posts = (view: PipelineView, tab: "todo" | "sent") =>
  inboxItems(tab, view, []).filter((item): item is DraftItem => item.kind === "draft" && item.draft.contactId === null);

export function Posts({ state, project, view }: PartProps) {
  const open = posts(view, "todo");
  const groups = [["Waiting", open.filter(item => item.list !== "click")], ["Ready", open.filter(item => item.list === "click")], ["Posted", posts(view, "sent")]] as const;
  const assets = state.desks[project]?.assets ?? [];
  const media = new Map(assets.map(row => [row.id, row]));
  const used = new Set(view.drafts.map(row => row.asset));
  const loose = assets.filter(row => !used.has(row.id));
  const standing = ({ list, tone, draft }: DraftItem) => draft.unsure ? "May have been posted" : tone ? /^.+? must check/u.exec(draft.reason)?.[0] ?? "Held" : list === "approve" ? "To approve" : "";
  return (
    <Panel untitled title="Posts">
      <div className="space-y-8">
        {groups.map(([label, items]) => items.length ? (
          <section key={label} aria-label={label}>
            <h3 className="px-4 pb-1 font-semibold lg:px-6">{label}</h3>
            <ul>
              {items.map(item => (
                <li key={item.id}>
                  <a href={toItem(item)} className="flex min-h-14 items-center gap-3 px-4 py-2.5 hover:bg-secondary lg:px-6"
                    data-story='spec/engine/index.md, "Story: Publish social posts"' data-quint="publishable">
                    <Thumbnail asset={media.get(item.draft.asset ?? "")} />
                    <span className="min-w-0 flex-1"><span className="block truncate font-medium">{item.title}</span>
                      <span className={quiet + " block truncate"}>{channelName(item.channel)}</span></span>
                    {standing(item) ? <span className="inline-flex shrink-0 items-center gap-1.5 text-xs">{item.tone ? <Dot tone={item.tone} /> : null}{standing(item)}</span> : null}
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ) : null)}
        {loose.length ? (
          <section aria-label="Not in a post yet" className="px-4 lg:px-6">
            <h3 className="pb-3 font-semibold">Not in a post yet</h3>
            <ul className="grid gap-6 sm:grid-cols-2">
              {loose.map(row => <li key={row.id}><Video asset={row} />{checks(row).length ? <p className={quiet}>Still to check: {checks(row).join(", ")}</p> : null}</li>)}
            </ul>
          </section>
        ) : null}
      </div>
      {open.length || groups[2][1].length || loose.length ? null : <Empty title="No posts yet"><p>Posts that you or an agent prepare appear here.</p></Empty>}
    </Panel>
  );
}
