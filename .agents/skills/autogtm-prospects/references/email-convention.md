# Work out a company's address pattern

`enrich` does this after the providers have found nothing. It needs at least two verified addresses at the same domain that follow one pattern, such as `first.last@` or `first@`.

1. Look for published addresses on the company's own pages: press, team, legal notice, conference pages.
2. With two that agree, the engine builds the likely address and stores it with the status `guess`.
3. A guess is never sent to. It becomes usable when a connected verifier confirms it, or when a person confirms it from a real source.

To see the likely forms yourself, run `infer-pattern` with `{"domain":"canal.example","knownEmails":["ada.reed@canal.example"],"targetFirstName":"Robin","targetLastName":"Vale"}`. Every address it lists is a guess too.

An address an earlier version worked out from a pattern is a guess in every project of the ledger. An address in its saved leads is named as not reviewed. Confirm either from the page that shows it.

Do not test an address by sending to it. Two bounces at one domain hold the whole company, and bounces hurt every later email from that sender.

Stop when the published addresses disagree, the domain accepts every address, the company uses a separate mail domain, or the name could be written in several ways. Use the published general address with the operator's agreement, a call to the front desk, or a social message the person sends themselves.

`verify-email` checks the format and flags shared or throwaway addresses. Pass `checkMx` as false to stay offline. A valid format is not a working mailbox, and a working mailbox is not permission.
