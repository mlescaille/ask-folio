# Provenance & Safety Checklist

Run this mental checklist before adding or confirming any node or edge in `graph/public.ttl`:

1. **Source Check:** Does every node and every reified edge have `af:source`?
2. **Public vs. Unpublished:** If a fact came only from a private resume or notes:
   - Keep it `af:review af:Unapproved` with `af:source af:PrivateNotes` until the owner explicitly approves publishing it.
   - Once confirmed, cite a dated confirmation node (`:confirmed-YYYY-MM-DD`). Note that edges without an HTTP public page will intentionally display as dotted-pink *"Not written up yet in a first-person page"* in `/ask`.
3. **Employer Boundary (`af:dayJob true`):**
   - No internal service names, team codenames, or proprietary architecture jargon.
   - No internal business metrics, revenue numbers, or customer names unless already published publicly.
   - Add `af:doNotClaim` for any tempting over-statement.
4. **No Silent Date Guessing:**
   - If two resumes disagree on a month, record only the year (`xsd:gYear`).
   - Never fill in `"01"` as a placeholder month or day.
5. **Confirm Before Promoting:**
   - AI-extracted triples start at `af:Draft` (for public sources) or `af:Unapproved` (for private notes).
   - Only promote to `af:Confirmed` after the owner reviews and agrees.
6. **Verify With Tooling:**
   - Always run `npx ask-folio validate` after editing `public.ttl` or `ask-folio.config.json`.
