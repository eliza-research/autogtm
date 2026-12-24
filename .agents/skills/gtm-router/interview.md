# 5-Question Founder Interview

Skills are for the humans. Before pulling leads, drafting copy, or tuning channels, run this tight 5-question interview once per product so every agent shares the same ground truth.

## Ask these 5 questions in plain language

1. **Offer & Proof:** What are you selling in one sentence, and what verifiable artifact proves it works today (live link, repo, customer count, demo clip, or benchmark)?
2. **Exact Buyer & Disqualifiers:** Who specifically buys or champions this (role, company size, vertical), and who should we immediately exclude?
3. **Why Now (Intent Signal):** What observable event means a team needs this this week (hiring spike, competitor complaint, launch, GitHub/Reddit/HN thread, funding, or Luma event)?
4. **One Concrete Ask & Channel:** What single low-friction next step do you want from the first touch (15-min demo, pilot install, reply with one question, event RSVP), and which one channel should go first?
5. **Guardrails & Owner:** What claims are off-limits, which domains or people are excluded, and who owns human approval before anything leaves draft state?

## Output contract

Translate the 5 answers into one reviewed brief without inventing facts or adding credentials:

- Preview offline with `pnpm -s gtm launch-kit @offer.json` (creates no ledger, sends nothing).
- Confirm the proposed segment, exclusions, and claim boundaries with the founder.
- Route immediately to the best next playbook:
  - Uncertain demand -> [Surface & Suggest Loop](surface-and-suggest.md) (Demand Check & AEO/ACO Audit).
  - Clear B2B ICP & signals -> [Shaw's 5-Step Outbound](shaw-5step.md).
  - Consumer / viral / off-X motion -> Clean HQ **Campaigns → Post Desk** and [Video Upload CUA](../cua/video-upload.md).

## Safety invariants

- Always `armed: false`, `autoSend: false`, `liveSends: 0`.
- Never put API keys, passwords, or private contact lists in briefs or prompts.
- Keep `nubs-personal` and personal inboxes isolated from business projects.
