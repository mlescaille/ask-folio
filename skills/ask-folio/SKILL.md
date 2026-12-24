---
name: ask-folio
description: Build, audit, confirm, and deploy an interviewable resume powered by an RDF 1.2 knowledge graph and Oxigraph (zero LLM at query time). Use when a user wants to turn their website, GitHub repos, or resume into a cited /ask page, review open resume gaps (af:Todo / af:Draft), or add a newly shipped project or essay to their career graph.
---

# ask-folio: Build & Curate an Interviewable Resume

`ask-folio` separates **authoring** from **answering**:
- **Authoring time (this skill):** You interview the owner, harvest their public pages and repositories, enforce employer-privacy rules, and turn verified facts into an RDF 1.2 Turtle graph (`graph/public.ttl`).
- **Query time (the website):** Zero LLM calls. Oxigraph runs vetted, read-only SPARQL 1.2 templates over `ontology.ttl` and `public.ttl` — either **100% in the browser via WASM** (zero backend, GitHub Pages ready) or behind a thin serverless endpoint.

Before writing or editing Turtle, read:
- [references/ontology-guide.md](./references/ontology-guide.md) — RDF 1.2 reifier syntax, node classes, edge kinds, valid time, confidence rubric.
- [references/provenance-rules.md](./references/provenance-rules.md) — non-negotiable honesty and employer-boundary rules.

---

## Non-Negotiable Rules

1. **Every triple cites a source (`af:source`).** Never assert an unsourced fact. If something is missing or uncertain, create an `af:Todo` node instead.
2. **Never fabricate precision.** If a source only gives a year (`2024`), write `"2024"^^xsd:gYear` — never invent a month or day. If dates are unknown, omit `af:validFrom`/`af:validUntil` and add an `af:Todo`.
3. **Never leak employer internals.** Tag employer roles and projects with `af:dayJob true`. Include only public-safe phrasing—no internal service names, customer names, confidential metrics, or unreleased work. Record explicit boundaries with `af:doNotClaim`.
4. **Never leak `af:Unapproved`.** Anything sourced only from private notes or awaiting review uses `af:review af:Unapproved` and `af:source af:PrivateNotes` until the owner explicitly confirms it.
5. **Gate every starter chip.** Every suggested question in `ask-folio.config.json` must pass `npx ask-folio validate` (at least 2 cards, 1 confirmed card, 1 public link, zero mirrored steps).

---

## Workflow

Choose the mode matching the user's request:
- **First-time setup** -> Run Phases 1 through 5.
- **Review gaps / confirm facts** -> Run Phase 3, then validate.
- **New article or repo published (incremental update)** -> Run the **Incremental Sync** section below, then Phase 3 confirmation and `npx ask-folio validate`.

### Incremental Sync (When a New Article or Repo Is Published)

Keep the graph fresh without re-harvesting everything from scratch:
1. Run `npx ask-folio sync ask-folio.config.json --content <posts-dir> --prefix /writing/` to detect published Markdown posts not yet in `graph/public.ttl` (skips `draft: true` and future dates automatically).
2. Read each newly published article (or new repo README).
3. Add the new `af:Page` / `af:Repo` node as `af:review af:Draft` and propose:
   - New `af:Story`, `af:Project`, or `af:Decision` nodes and reified evidence edges (`af:led`, `af:owned`, `af:ledTo`, `af:documentedIn`).
   - **Gap closure:** Check existing `af:Todo` nodes and dotted-pink facts (edges that previously had no public first-person page). If the new article writes one up, attach `af:documentedIn <new-page-url>` and add `<new-page-url>` to `af:source` so the dotted-pink gap automatically turns into a cited public page!
4. Confirm the new/updated edges with the owner (Phase 3) and run `npx ask-folio validate`.
5. For hands-off detection in CI, wire `examples/github-action-sync.yml` to run on pushes to `src/content/**`.

### Phase 1: Harvest Sources into Draft Triples

Ask the user which sources to read (typically their personal website / blog folder, public GitHub repositories, and optionally a local resume file for titles/dates only).

1. Scaffold `ask-folio.config.json` and `graph/public.ttl` (or run `npx ask-folio init`).
2. Extract:
   - `:me` (`schema:Person`), organizations (`schema:Organization`), roles (`af:Role`), interests (`af:Interest`), skills (`af:Skill` with `af:alias` keywords), tools (`af:Tool`), public pages (`af:Page`), repos (`af:Repo`), projects (`af:Project`), stories (`af:Story`), and decisions (`af:Decision`).
   - Reified edges (`af:heldRole`, `af:atOrganization`, `af:led`, `af:envisioned`, `af:owned`, `af:contributedTo`, `af:builtWith`, `af:ledTo`, `af:unblocked`, `af:documentedIn`, `af:explores`) using RDF 1.2 annotation syntax (`~ e:<edge-id> {| ... |}`).
3. Assign initial review states:
   - Publicly published on the user's site/repo -> `af:review af:Draft` (never skip straight to `af:Confirmed` without owner review!).
   - Taken from a local resume or private notes -> `af:review af:Unapproved` + `af:source af:PrivateNotes` until Phase 3 confirmation.
   - Confidence below `0.7` -> do **not** assert as a public edge; create an `af:Todo` node linked via `af:todoFor`.

### Phase 2: Sanitize & Boundary Check

Before interviewing the user, audit every `af:dayJob true` node and edge:
- Remove internal codenames, team acronyms, customer names, and unapproved numbers.
- Rewrite descriptions in generic architectural terms (e.g., *"Identity connections platform"* rather than an internal service name).
- Add `af:doNotClaim` notes wherever an ambiguous summary could tempt over-claiming.

### Phase 3: Confirmation Interview (Human-in-the-Loop)

Run `npx ask-folio todos` (or inspect `af:Todo` and `af:Draft` / `af:Unapproved` items) and walk through them with the user in concise batches of 3–5 questions:
- **Role/leadership accuracy:** *"For Project X, did you `led`, `envisioned`, `owned`, or `contributedTo` it?"*
- **Missing dates:** *"What years did Role Y run?"*
- **Resume-only facts:** *"Do you want Fact Z published on `/ask` (it will appear with a dotted-pink 'no first-person page yet' note), or keep it `af:Unapproved`?"*

When the user confirms items:
1. Add a dated confirmation record node (e.g., `:confirmed-YYYY-MM-DD a schema:CreativeWork ; schema:datePublished "YYYY-MM-DD"^^xsd:date`).
2. Add that node to `af:source` and flip `af:review` to `af:Confirmed`.
3. Remove resolved `af:Todo` nodes.

### Phase 4: Configure Routing & Gate Starters

1. Verify `af:Skill` and `af:Project` nodes carry useful `af:alias` keywords so natural visitor questions route automatically.
2. Add any multi-skill bundle routes (like `"leadership"`) to `routes` in `ask-folio.config.json`.
3. Choose 3–5 strong `starters` in `ask-folio.config.json`.
4. Run validation:
   ```bash
   npx ask-folio validate ask-folio.config.json
   ```
5. Fix every error (missing sources, confidence < 0.7, date range issues, unapproved leaks, failing starter chips) until validation exits `0`.

### Phase 5: Deploy (`/ask` Page)

Ask the user which runtime mode fits their site:
- **Zero-Backend Browser WASM (Recommended for GitHub Pages / static Astro / Hugo / Eleventy):**
  Serve `ontology.ttl`, `graph/public.ttl`, and `ask-folio.config.json` as static assets and drop `<ask-folio mode="wasm" ...>` into `/ask`. Zero servers, zero cold starts, zero API keys.
- **Server Adapter (Astro SSR / Vercel / Cloudflare Workers / Node):**
  Wire `createAskFolioHandler(folio)` from `ask-folio/server` to `POST /api/ask` and `GET /api/graph`, and mount `<ask-folio mode="api">`.

Finally, run a smoke test on at least one in-graph question and one out-of-graph question (e.g., *"Do they speak Japanese?"*) to confirm the out-of-graph question returns `unknown: true` and *"Not written up yet."*
