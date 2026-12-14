# AutoGTM implementation plan

Start with an outcome and the evidence that would prove it. One product can run multiple campaigns at the same time. The product owns its budget, accounts and suppression rules. Each campaign owns its audience hypothesis, work queue and results.

## From brief to decision

1. **Define a win.** Use an existing workflow or describe eligible roles, evidence requirements, stages and a final outcome in a [target adapter](../examples/targets/contribution.json). Exercise it against [successful and incomplete cases](../examples/targets/contribution-cases.json). Check that a candidate cannot skip a stage or advance after closure.
2. **Choose who to reach.** Compare the [Alpha Phone](../examples/launch/alpha-phone.json) contributor, enthusiast and enterprise campaigns. Give each a distinct hypothesis and measure. [The Network](../examples/launch/the-network.json) is a separate public product example. It requires no access to members or service code.
3. **Prepare evidence.** Record the public sources, observation dates, exclusions and permitted channels. Treat enrichment as a source of facts. Review permission and eligibility separately.
4. **Plan and produce.** Assign audience-specific work to agents, preserve source references and review the exact proposed output. Use [the strategy library](../resources/strategy/) and [channel examples](../examples/) for research, outreach, posts and creative production.
5. **Release deliberately.** Check approval, campaign ownership, spend limits, account capacity, contact eligibility and prior opt-outs. Queue a provider submission only when its required permissions and receipts are available. Reconcile an uncertain submission before trying again.
6. **Measure the result.** Use consented page, call-to-action and conversion events, plus filtered email opens and clicks. Keep estimates separate from attributable, verified outcomes. Compare each audience against its declared goal. Record the next hypothesis as a new campaign so earlier results keep their meaning.

## Research and working resources

- [Reviewed repositories, pinned commits, findings and licensing notes](../resources/strategy/research.json)
- [Additional source reviews and reusable plays](../resources/research/expansion.json)
- [Channel definitions](../resources/strategy/channels.json), [agent tasks](../resources/strategy/skills.json), [metrics](../resources/strategy/metrics.json) and [primary references](../resources/strategy/guidance.json)
- [Service emulation research](../emulators/research.json) and [emulator manifest](../emulators/manifest.json)
- [Engine requirements and executable rules](../spec/engine/index.md), [implementation](../packages/engine/src/) and [tests](../packages/engine/test/)
- [Operating instructions](../README.md) and [offline dashboard prototype](../prototype/campaign.html)

## Deployment work

Run an offline rehearsal first. For a real pilot, connect only the approved provider accounts, route the collector through the product's HTTPS origin, verify consent and opt-out handling, and test one end-to-end receipt. Refresh proxy classification data on the trusted edge. Reconcile individual provider results and web events against independently verified business outcomes before expanding the campaign.

## Original research questions

The following planning notes record the starting point of the migration. References to the original codebase are historical. AutoGTM is independent and the product brief is the only input needed for The Network example.

| Question | Evidence to inspect | Validation and delivery |
| --- | --- | --- |
| Which pieces of The Network actually run a campaign? | Trace server, CLI, Postgres, device, dashboard, simulator and test imports from [develop at 6ebc064](https://github.com/eliza-research/thenetwork/tree/6ebc064c7baeeb648bf6e16cba290ab13761fc37/apps/marketing) including indirect package dependencies. | Preserve the MIT source and provenance, run its model, original tests and city simulation separately, and compare the active policy and device definitions. |
| What must change for a second product? | Trace F59 and F60, brand keys, city packs, account ownership, leases, budget reservations and contact suppression. | Run two products against one ledger. Test opt-outs across aliases, disjoint content, separate spend, emergency pause and ambiguous receipts. |
| How do research and sales connect to capital and distribution? | Compare Outreachr and the ten linked GTM libraries by workflow, code, tests, license and evidence quality. Inspect how each treats unavailable data and human approval. | Turn reusable methods into original skills and sourced tasks. Exercise dependence, worker conflicts, rejection, follow-up and conversion stages with synthetic fixtures. |
| Which interfaces support automation? | Compare documented platform rules, real browser surfaces, the existing digital twins and sandbox limits. | Default to local simulations. Separately label public reads, supervised handoffs, verified provider responses, synthetic results and missing parity evidence. |
| How do we learn whether it worked? | Preserve campaign, channel, audience, creative, exposure, delivery, reply, qualified opportunity, conversion, time, spend and negative signals. | Report denominators, separate responses from autoresponders, reconcile uncertain outcomes and never combine forecasts or test results with realized outcomes. |

### Sources that change the design

- [LinkedIn's automation rules](https://www.linkedin.com/help/linkedin/answer/a1341543) and [X's automation rules](https://help.x.com/en/rules-and-policies/x-automation) rule out generic browser scripting for distribution on those sites. Prepare a review packet. Leave account interactions to the account owner. [Hacker News](https://news.ycombinator.com/newsguidelines.html) is a research and human-authorship channel.
- Before commercial email, review [the FTC guidance](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business) and [Gmail sender requirements](https://support.google.com/a/answer/81126?hl=en). Check accurate identity, applicable consent, postal address, opt-out handling, domain authentication and delivery health. A public address is evidence of a route, never proof of permission. Review applicable jurisdictions separately.
- Creator campaigns require material-connection review using the [FTC disclosure guide](https://www.ftc.gov/business-guidance/resources/disclosures-101-social-media-influencers). Investor introductions require founder review of the relationship and permitted audience in light of the [SEC guidance on general solicitation](https://www.sec.gov/resources-small-businesses/capital-raising-building-blocks/general-solicitation).
- Use [Google's AI search guidance](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide) to assess useful, accessible original pages. Track citations by engine, date, query and cited URL. A crawlability check cannot predict inclusion in a generated answer.
- [Mailpit](https://mailpit.axllent.org/docs/integration/) can exercise SMTP delivery and failures. It cannot verify signed-in Gmail web review. [Google Ads test accounts](https://developers.google.com/google-ads/api/docs/best-practices/test-accounts) are useful for campaign setup but cannot establish actual auction outcomes. Measure those separately from emulator fixtures.
