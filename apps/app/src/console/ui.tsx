// spec/app/index.md, "Story: Work one project from research to results"
import { Input, Textarea } from "@autogtm/design-system";
import { type ReactNode, useId, useRef, useState } from "react";
import { needsPerson } from "../../gen/app.ts";
import { toInbox, toSetup } from "./route.ts";
import { type Binding, channelName, focusIfLost, focusOnMount, shortDay, showOnMount, single } from "./screen.ts";
import { rest, type Standing } from "./standing.ts";
import type { ConsoleState, Store } from "./store.ts";
import type { Hold as HoldOp, ProjectRow } from "./view.ts";

export type Tone = "warn" | "bad";

export const button = "inline-flex min-h-9 pointer-coarse:min-h-11 items-center justify-center gap-1.5 rounded-md border border-input bg-card px-3 py-1.5 text-sm font-medium text-foreground transition-colors duration-fast hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50";
export const primary = "inline-flex min-h-9 pointer-coarse:min-h-11 items-center justify-center gap-1.5 rounded-md border border-primary bg-primary px-3 py-1.5 text-sm font-semibold text-primary-foreground transition-opacity duration-fast hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50";
export const danger = "inline-flex min-h-9 pointer-coarse:min-h-11 items-center justify-center gap-1.5 rounded-md border border-destructive bg-card px-3 py-1.5 text-sm font-medium text-destructive transition-colors duration-fast hover:bg-destructive-wash disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50";
const final = "inline-flex min-h-9 pointer-coarse:min-h-11 items-center justify-center gap-1.5 rounded-md border border-destructive bg-destructive px-3 py-1.5 text-sm font-semibold text-destructive-foreground transition-opacity duration-fast hover:opacity-90 aria-disabled:cursor-not-allowed aria-disabled:opacity-50";
export const control = "mt-1 block min-h-9 pointer-coarse:min-h-11 w-full min-w-0 rounded-md border border-input bg-card px-2.5 py-1.5 text-sm font-normal text-foreground placeholder:text-muted-foreground disabled:opacity-60";
export const quiet = "text-xs text-muted-foreground";
export const textLink = "inline-flex min-h-6 items-center underline underline-offset-4 wrap-anywhere pointer-coarse:min-h-11";
export const column = "mx-auto w-full max-w-205 px-4 py-6 lg:px-6";
const tones: Record<Tone, string> = { warn: "bg-warn", bad: "bg-destructive" };

export function Dot({ tone }: { tone: Tone }) {
  return <span aria-hidden="true" className={"inline-block size-2 shrink-0 rounded-full " + tones[tone]} />;
}

export function Status({ place, text, bad = false }: Standing) {
  return <span className={"inline-flex items-center gap-1.5 " + (bad ? "" : place < rest ? "font-medium" : "text-muted-foreground")}>{bad ? <Dot tone="bad" /> : null}{text}</span>;
}

export const trouble = "flex items-start gap-2 text-destructive";
export const Mark = () => <span className="mt-1.5 flex"><Dot tone="bad" /></span>;
// spec/app/index.md, "A project asks for a person while anything waits"
export const StopElsewhere = () => <p className={trouble}><Mark />Someone asked to stop, but you cannot save that here. Ask your agent to put them on the stop list.</p>;

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="px-4 py-10 text-center">
      <p className="font-medium">{title}</p>
      {children ? <div className="mx-auto mt-1 max-w-md text-muted-foreground">{children}</div> : null}
    </div>
  );
}

export function Panel({ title, note, actions, children, label, untitled = false }: {
  title: string; note?: ReactNode; actions?: ReactNode; children: ReactNode; label?: string; untitled?: boolean;
}) {
  const bare = untitled && !note && !actions;
  return (
    <section aria-label={label ?? title} className="min-w-0">
      <div className={bare ? "sr-only" : "flex flex-wrap items-center justify-between gap-2 px-4 py-3 lg:px-6"}>
        <div className="min-w-0">
          <h2 className={untitled ? "sr-only" : "text-base font-semibold"}>{title}</h2>
          {note ? <p className={quiet}>{note}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

interface FieldProps {
  readonly binding: Binding; readonly label: string; readonly name: string; readonly value?: string | number; readonly hint?: string;
  readonly type?: "text" | "date" | "number" | "url" | "email"; readonly required?: boolean; readonly readOnly?: boolean; readonly max?: string;
  readonly long?: number; readonly first?: boolean; readonly wide?: boolean; readonly list?: readonly string[]; readonly placeholder?: string;
}

export function Field({ binding, label, name, value, hint, type = "text", required = true, readOnly, max, long, first, wide, list, placeholder }: FieldProps) {
  const id = useId();
  const shared = {
    ...binding, name, required, readOnly, placeholder, defaultValue: value, className: readOnly ? control + " text-muted-foreground" : control, "aria-describedby": hint ? id : undefined,
    ref: first ? focusOnMount : undefined,
  };
  return (
    <div className={wide || long ? "min-w-0 sm:col-span-2" : "min-w-0"}>
      <label className="block text-xs font-medium">{label}
        {long ? <Textarea {...shared} rows={long > 400 ? 6 : 3} maxLength={long} />
          : <Input {...shared} type={type} maxLength={320} min={type === "number" ? 0 : undefined}
              max={type === "number" ? 100 : max} list={list ? id + "-list" : undefined} />}
      </label>
      {list ? <datalist id={id + "-list"}>{list.map(item => <option key={item} value={item} />)}</datalist> : null}
      {hint ? <p id={id} className={quiet + " mt-1"}>{hint}</p> : null}
    </div>
  );
}

export type Option = readonly [value: string, label: string];

export function Choice({ binding, label, name, value = "", options, first, onChange }: {
  binding: Binding; label: string; name?: string; value?: string; options: readonly Option[]; first?: boolean; onChange?: (value: string) => void;
}) {
  const selected = onChange ? { value, onChange: (event: { target: { value: string } }) => onChange(event.target.value) } : { defaultValue: value };
  return (
    <label className="block min-w-0 text-xs font-medium">{label}
      <select {...binding} {...selected} name={name} required className={control} ref={first ? focusOnMount : undefined}>
        {options.some(([id]) => id === value) ? null : <option disabled value="">Choose</option>}
        {options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
      </select>
    </label>
  );
}

export type Read = (name: string) => string;

const isChanged = (form: HTMLFormElement | null) => form?.dataset.changed !== undefined;

export function Editor({ binding, title, note, submit, busy, children, onSave, onClose }: {
  binding: Binding; title: string; note?: string; submit: string; busy: boolean; children: ReactNode;
  onSave: (read: Read) => unknown; onClose: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const leave = (form: HTMLFormElement | null) => {
    if (busy) return;
    if (isChanged(form)) setAsking(true);
    else onClose();
  };
  return (
    <form {...binding} aria-label={title} autoComplete="off" className="min-w-0 space-y-3 border-b border-border bg-background p-4 lg:px-6"
      onChange={event => { event.currentTarget.dataset.changed = ""; }}
      onKeyDown={event => {
        if (event.key !== "Escape") return;
        if (asking) setAsking(false);
        else leave(event.currentTarget);
      }}
      onSubmit={event => {
        event.preventDefault();
        if (busy) return;
        const form = event.currentTarget;
        const values = new FormData(form);
        const typed = isChanged(form);
        delete form.dataset.changed;
        void Promise.resolve(onSave(name => {
          const value = values.get(name);
          return typeof value === "string" ? value.trim() : "";
        })).then(done => { if (typed && done === false) form.dataset.changed = ""; });
      }}>
      <div>
        <h3 className="font-semibold">{title}</h3>
        {note ? <p className={quiet}>{note}</p> : null}
      </div>
      <div className="grid max-w-3xl gap-3 sm:grid-cols-2">{children}</div>
      {asking ? (
        <div role="group" aria-label="Discard your changes?" className="flex flex-wrap items-center gap-2">
          <p className="mr-2 font-medium">Discard your changes?</p>
          <button {...binding} type="button" className={button} ref={focusOnMount} onClick={() => setAsking(false)}>Keep editing</button>
          <button {...binding} type="button" className={danger} onClick={onClose}>Discard</button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button {...binding} type="submit" className={primary} aria-disabled={busy}>{busy ? "Saving" : submit}</button>
          <button {...binding} type="button" className={button} onClick={event => leave(event.currentTarget.form)}>Cancel</button>
        </div>
      )}
    </form>
  );
}

const showModal = (element: HTMLDialogElement | null) => { element?.showModal(); };
const dialog = "m-auto w-full max-w-sm rounded-panel border border-border bg-popover p-6 text-popover-foreground shadow-lg backdrop:bg-foreground/50 dark:backdrop:bg-background/75";

export function Leaving({ store, state }: { store: Store; state: ConsoleState }) {
  return state.leaving ? (
    <dialog ref={showModal} aria-label="Discard your changes?" className={dialog} onClose={() => { store.keepEditing(); }}>
      <div className="grid gap-2">
        <h2 className="pb-3 text-lg font-semibold">Discard your changes?</h2>
        <button type="button" className={button} onClick={event => { event.currentTarget.closest("dialog")?.close(); }}>Keep editing</button>
        <button type="button" className={danger} onClick={() => { store.discard(); }}>Discard</button>
      </div>
    </dialog>
  ) : null;
}

export function Ask({ binding, title, yes, final: last = false, forever = false, trigger, onYes }: {
  binding: Binding; title: string; yes: string; final?: boolean; forever?: boolean; trigger: (open: () => void) => ReactNode; onYes: () => Promise<string>;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const answer = async () => {
    if (saving) return;
    setSaving(true);
    setProblem("");
    const refused = await onYes();
    setSaving(false);
    setProblem(refused);
    if (!refused) dialogRef.current?.close();
  };
  return (
    <>
      {trigger(() => {
        setProblem("");
        dialogRef.current?.showModal();
        if (forever) cancelRef.current?.focus();
      })}
      <dialog ref={dialogRef} aria-label={title} className={dialog} onCancel={event => { if (saving) event.preventDefault(); }}>
        <div className="grid gap-2">
          <h2 className="pb-3 text-lg font-semibold">{title}</h2>
          {problem ? <p role="alert" className="pb-3 text-destructive wrap-anywhere">{problem}</p> : null}
          <button {...binding} type="button" className={last || forever ? final : primary} aria-disabled={saving} onClick={single(() => void answer())}>{saving ? "Saving" : yes}</button>
          {saving ? null : <button type="button" className={button} ref={cancelRef} onClick={() => dialogRef.current?.close()}>Cancel</button>}
        </div>
      </dialog>
    </>
  );
}

const operational: Binding = { "data-story": 'spec/engine/index.md, "Story: Freeze and isolate products"', "data-quint": "operational" };
const holdWords: Record<HoldOp, readonly [ask: string, yes: string]> = {
  lockdown: ["Stop every project now?", "Stop everything"], unlock: ["Lift the stop on every project?", "Lift the stop"],
  pause: ["Pause this project?", "Pause project"], resume: ["Resume this project?", "Resume project"],
};

export function HoldButton({ store, state, project }: { store: Store; state: ConsoleState; project?: string }) {
  const { lockdown, projects } = state.list ?? { lockdown: null, projects: [] };
  const row = projects.find(item => item.id === project);
  const op: HoldOp = project ? row?.paused ? "resume" : "pause" : lockdown ? "unlock" : "lockdown";
  const [title, yes] = holdWords[op];
  return (
    <Ask binding={operational} title={row ? title.replace("this project", row.name) : title} yes={yes} final={op === "lockdown"} onYes={() => store.hold(op, project).then(() => "")}
      trigger={open => (
        <button type="button" className={op === "lockdown" ? danger : button} ref={project ? undefined : focusIfLost} onClick={open}
          data-story='spec/engine/index.md, "Story: Freeze and isolate products"' data-quint="operational">{op === "lockdown" ? <span>Stop<span className="max-sm:sr-only"> everything</span></span> : yes}</button>
      )} />
  );
}

export function WorkButtons({ row, line = false }: { row: ProjectRow; line?: boolean }) {
  const { id, toCheck, toReply, toApprove, toClick } = row;
  if (!needsPerson(toCheck, toReply, toApprove, toClick)) return null;
  const work = [["check", toCheck, "may have been sent"], ["reply", toReply, "to answer"], ["approve", toApprove, "to approve"],
    ["click", toClick, "to send by hand"]] as const;
  return (
    <div className={"flex min-w-0 items-center gap-2 " + (line ? "*:shrink-0 max-sm:-mx-4 max-sm:-my-1 max-sm:overflow-x-auto max-sm:px-4 max-sm:py-1 sm:flex-wrap" : "flex-wrap")}>
      {work.map(([tab, count, label]) => count ? (
        <a key={tab} href={toInbox(id, tab)} className={tab === "check" ? danger : button}
          data-story='spec/app/index.md, "Story: See what every project needs today"' data-quint="needsPerson">{tab === "check" ? <Dot tone="bad" /> : null}{count} {label}</a>
      ) : null)}
    </div>
  );
}

export function SignedOut({ project, accounts }: { project: string; accounts: ProjectRow["signedOut"] }) {
  return accounts.length ? (
    <p className="flex min-w-0 flex-wrap gap-x-4">
      {accounts.map(({ id, channel, sender }) => (
        <a key={id} href={toSetup(project, id)} className={textLink + " gap-1.5 text-xs text-destructive"}
          data-story='spec/app/index.md, "Story: See what every project needs today"' data-quint="needsPerson">
          <Dot tone="bad" />{sender}{channel === "email" ? "" : " on " + channelName(channel)} is signed out</a>
      ))}
    </p>
  ) : null;
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className={"size-4 shrink-0 fill-none stroke-muted-foreground stroke-2 transition-transform duration-fast " + (open ? "rotate-180" : "")}><path d="m5 8 5 5 5-5" /></svg>
  );
}

export function Row({ label, title, note, status, startOpen = false, children }: {
  label: string; title: ReactNode; note?: ReactNode; status?: ReactNode; startOpen?: boolean; children: ReactNode;
}) {
  const [open, setOpen] = useState(startOpen);
  const [used, setUsed] = useState(startOpen);
  return (
    <article aria-label={label} className="min-w-0">
      <button type="button" aria-expanded={open} className="flex min-h-14 w-full min-w-0 items-center gap-3 px-4 py-2.5 text-left hover:bg-secondary lg:px-6"
        onClick={() => { setUsed(true); setOpen(!open); }}>
        <span className="min-w-0 flex-1"><span className="block truncate font-medium">{title}</span>
          {note ? <span className={quiet + " block truncate"}>{note}</span> : null}</span>
        {status ? <span className="max-w-1/2 shrink-0 text-right text-xs">{status}</span> : null}
        <Chevron open={open} />
      </button>
      {used ? <div hidden={!open} className="space-y-3 px-4 pt-1 pb-5 lg:px-6">{children}</div> : null}
    </article>
  );
}

export function Details({ label, startOpen = false, children }: { label: string; startOpen?: boolean; children: ReactNode }) {
  return (
    <details open={startOpen} ref={startOpen ? showOnMount : undefined}>
      <summary className="min-h-9 cursor-pointer py-2 text-xs font-medium text-muted-foreground hover:text-foreground pointer-coarse:min-h-11">{label}</summary>
      <div className="space-y-3 pt-1 pb-3">{children}</div>
    </details>
  );
}

export interface Bar { readonly label: string; readonly value: number; readonly text: string; readonly of?: number }

export function Bars({ rows, scale = 1 }: { rows: readonly Bar[]; scale?: number }) {
  const most = Math.max(scale, ...rows.map(({ value, of = 0 }) => Math.max(value, of)));
  const width = (value: number) => String(value / most * 100) + "%";
  return (
    <ul className="space-y-4">
      {rows.map(({ label, value, text, of }) => (
        <li key={label} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 gap-y-1.5">
          <span className="min-w-0 font-medium wrap-anywhere">{label}</span><span className="text-right tabular-nums">{text}</span>
          <svg aria-hidden="true" className="col-span-2 block h-3 w-full">
            {of ? <rect className="fill-border" width={width(of)} height="100%" rx="3" /> : null}
            <rect className="fill-primary" width={width(value)} height="100%" rx="3" />
          </svg>
        </li>
      ))}
    </ul>
  );
}

export function CopyButton({ value, label, name }: { value: string; label: string; name?: string }) {
  const [result, setResult] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setResult("Copied");
    } catch {
      setResult("Copy failed");
    }
  };
  return <button type="button" className={button} aria-label={name} onClick={() => void copy()}>{result || label}</button>;
}

export function Hold({ reason, nextAt }: { reason: string; nextAt?: number | null }) {
  return (
    <p className="flex items-start gap-1.5 text-xs text-warn">
      <span className="mt-1 flex"><Dot tone="warn" /></span>
      <span>{reason}{nextAt ? (/[.!?]$/u.test(reason) ? "" : ".") + " Next try " + shortDay(nextAt) + "." : ""}</span>
    </p>
  );
}

export function SearchBox({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <Input type="search" aria-label={label} placeholder={label} value={value} onChange={event => onChange(event.target.value)} className={control} />;
}
