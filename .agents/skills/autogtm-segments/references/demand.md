# Check demand before you write to anyone

Two questions come before a list. Do people already look for an answer to this problem? When they ask a search engine or an assistant, can it find the project? Both checks save what you saw. Neither one reads the web, writes to anyone or spends money. You bring the evidence.

## Do people want it

1. Read ten to twenty public posts where people describe the problem in their own words. Keep the link, the date and how many people agreed. Leave out names.
2. Note who they use today and what they complain about.
3. Save it with `gtm_demand_check`, or pipe it to `pnpm -s gtm --live demand-check PRODUCT -`:

   ```json
   {"op":"evaluate","id":"quiet-stalls","hypothesis":"Market directors want visitors to reach the quiet stalls"}
   ```

   Add `painThreads`, `competitors` and `waitlist` when you have them. The result has a score, a verdict and what is missing.
4. Read earlier checks with `{"op":"list"}`. Saving the same `id` again replaces that check.

A low score means that you have not shown demand yet. It does not prove that there is none. A high score comes from posts by strangers, so confirm it with three conversations before you build a list.

## Can they find it

1. Open the project's page as a stranger would. Check that it says in the first lines what it is, for whom and what it costs.
2. Look at `robots.txt`, `llms.txt`, the structured data and the questions the page answers. `robots-audit PRODUCT @snapshot.json` reads a saved copy of `robots.txt`.
3. Save the result with `gtm_aeo_audit`, or pipe `{"op":"audit", ...}` to `pnpm -s gtm --live aeo-audit PRODUCT -`. The answer lists fixes, most important first.
4. Ask an assistant the question a customer would ask. Save whether it named the project, and who it named instead, with `{"op":"record-citation", ...}`. One answer is one observation. Ask again on another day before you call it a change.

Tell the operator the one fix that matters most. Changing the site is their decision.
