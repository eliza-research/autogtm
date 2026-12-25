// spec/app/index.md, "A next step takes a reply off the list"
import type { ReactNode } from "react";
import { localDate } from "./messages.ts";
import { prospect } from "./screen.ts";
import { Choice, Editor, Field } from "./ui.tsx";
import type { PipelineChange, PipelineView } from "./view.ts";

type Step = Extract<PipelineChange, { op: "followup" }>;

export function NextStep({ view, contactId, name, operator, busy, submit, note, onSave, onClose, children }: {
  view: PipelineView; contactId: string; name: string; operator: string; busy: boolean; submit: string; note?: string;
  onSave: (step: Step) => Promise<boolean>; onClose: () => void; children?: ReactNode;
}) {
  const known = view.followups.find(row => row.contactId === contactId && row.status === "open");
  return (
    <Editor binding={prospect} title={"Next step with " + name} note={note} submit={submit} busy={busy} onClose={onClose}
      onSave={read => onSave({
        op: "followup", contactId, owner: read("owner"), due: read("due"), next: read("next"), status: read("status") === "done" ? "done" : "open",
      })}>
      {children}
      <Field binding={prospect} first label="Next step" name="next" value={known?.next} wide placeholder="Send the checklist" />
      <Field binding={prospect} label="Owner" name="owner" value={known?.owner ?? operator} list={view.owners} hint="A short name, for example office" />
      <Field binding={prospect} label="Due" name="due" type="date" value={known?.due ?? localDate(view.asOf)} />
      <Choice binding={prospect} label="Status" name="status" value="open" options={[["open", "Still to do"], ["done", "Nothing more to do"]]} />
    </Editor>
  );
}
