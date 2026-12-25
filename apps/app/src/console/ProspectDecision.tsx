// spec/engine/index.md, "Story: Run a local prospecting pipeline"
import type { Decision, Listing } from "./library.ts";

type Item = Listing["items"][number];
export type DecideProspect = (item: Item, decision: Decision) => void;
export const decisionNames = { pending: "To review", approved: "Approved", skipped: "Skipped", excluded: "Excluded", relationship: "Existing relationship" };
const choices = [["approved", "Approve"], ["skipped", "Skip"], ["excluded", "Exclude"]] as const;

export function ProspectDecision({ item, decide }: { item: Item; decide: DecideProspect }) {
  const standing = item.review?.decision;
  if (!standing || standing === "relationship") return null;
  return (
    <div role="group" aria-label={"Decision for " + item.title} className="flex gap-1">
      {choices.map(([value, name]) => (
        <button key={value} type="button" data-story='spec/engine/index.md, "Story: Run a local prospecting pipeline"' data-quint="prospectReviewReady"
          aria-label={name + " " + item.title} aria-pressed={standing === value}
          onClick={() => decide(item, standing === value ? "pending" : value)}
          className="rounded-lg border border-input bg-card px-3 py-1.5 text-sm font-medium hover:bg-secondary aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground">{name}</button>
      ))}
    </div>
  );
}
