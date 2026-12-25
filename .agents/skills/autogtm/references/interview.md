# Five questions before you start

Ask these once for each new project, one at a time, in plain words. Every later skill uses the answers, so nobody has to guess.

1. **Offer and proof.** What do you sell, in one sentence? What can we show today that proves it works: a live page, a customer, a recording, a measurement?
2. **Buyer and exclusions.** Who decides to buy it, at what kind of company? Who must we leave alone?
3. **Why now.** What can we see from outside that means someone needs this now: they are hiring, they complained about a rival, they announced something, they are going to an event?
4. **One ask and one channel.** What is the smallest useful next step for them, and where do we ask for it first?
5. **Limits and owner.** What may we never claim? Who says yes before anything is sent?

## What to do with the answers

- Write the offer file from the answers. Leave out anything nobody could prove. Never add a password or a list of people.
- Preview it with `pnpm -s gtm launch-kit @offer.json`. It opens no ledger and sends nothing. Read it back and ask for corrections.
- Put forbidden words in the brief's claims, for example: never "guaranteed visitors". The email check refuses a draft that uses them.
- Choose where to go next:

  | What you heard | Go to |
  | --- | --- |
  | Nobody is sure that people want it | The demand check in `autogtm-segments` |
  | A clear buyer and a reason to write now | `autogtm-segments`, then `autogtm-prospects` |
  | People find it by watching or sharing | `autogtm-content` |
  | They already know the first ten customers | `autogtm-warm` |
