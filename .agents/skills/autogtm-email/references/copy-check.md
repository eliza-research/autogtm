# Write, check and compare the copy

Every command here reads the ledger and returns advice. None of them sends or approves an email. Use the tool `gtm_outbound_scorecard`, or pipe the same JSON to `pnpm -s gtm --live outbound-scorecard PRODUCT -`.

## Four steps, when there is news

The plain email in the skill is the default. When a company has a current, saved reason to hear from you now, the opener can carry it:

1. The news, stated as a fact from a page you can cite.
2. The problem that news makes worse for them.
3. One sentence of proof from the brief.
4. One small question.

`{"op":"four-step","contactId":"robin-vale"}` proposes the wording from the saved signal and the approved segment. `saveWith` is the opener to save, after the operator has read it. Without a current signal it answers with the plain email instead. Never invent news to fill the gap.

## Check a draft

`{"op":"lint-copy","subject":"Quiet stalls","body":"THE WHOLE EMAIL"}` gives a grade and what to change. It looks for more than 75 words, a subject over four words, stock phrases, adverts, a booking link in the first email, a missing line about opting out, and words the brief forbids. Fix every critical point before you ask for approval. A good grade does not make a claim true.

## The follow-up

There is one, at least 14 days after the first email. It goes out with "Re:" and the first subject, from the same account. That is the only honest use of "Re:". Give a new fact or a smaller ask. Any human answer, on any channel, holds the company. An away note holds nobody: wait until the date it names.

## Before a batch

With no input the same command grades the list and the sending history. It answers `healthy`, `watch` or `pause_recommended` and says why.

- Stop at 5% bounces or 1.5% opt-outs. Slow down at 2% or 0.5%.
- `{"op":"record-domain-check","domain":"studio.field-notes.example"}` makes public DNS queries and saves the answer. Ask first. `{"op":"watch-list"}` shows what got worse since the last check.
- The grade cannot pass while the list holds addresses nobody has verified.

Nothing resumes sending by itself after a pause. The operator reads the reason and decides.

## Compare two versions

`gtm_gepa_evolve`, or `gepa-evolve PRODUCT`, counts what each version earned and suggests the next one to try. It says nothing about a winner until each version has enough sends. Change one sentence at a time. A new version is a proposal: save it through `autogtm-segments`, where a person approves the words. `{"op":"adapter-plan","maxBudgetCents":0}` lists where to look for more companies, free places first.
