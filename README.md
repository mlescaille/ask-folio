# ask-folio

**An interviewable resume powered by an RDF 1.2 knowledge graph and Oxigraph that uses AI only at authoring time and runs deterministically with zero LLM calls at query time.**

- **Live Demo (no setup):** https://www.mlescaille.com/ask/
- **Write-up:** https://www.mlescaille.com/writing/ask-interviewable-resume/
- **Agent Skill:** [skills/ask-folio/SKILL.md](skills/ask-folio/SKILL.md)

![Live ask-folio instance on mlescaille.com showing confirmed evidence slips and cited public files](docs/screenshot.png)

---

## Try It in Two Minutes

1. Open the live demo at https://www.mlescaille.com/ask/.
2. Click any starter question (for example, *"What is she focused on lately?"*) to see numbered evidence slips, review badges, and the right-hand **Files** panel highlighting exact cited pages and repositories.
3. Ask something outside the graph (for example, *"Does she speak Japanese?"*) to see fail-closed *"Not written up yet"* reporting with inline recovery chips.
4. Click **Graph** in the top bar to browse confirmed entities and edges directly.

Or validate and query the bundled example locally in 30 seconds:

```bash
npm install
npx ask-folio validate examples/minimal-static/ask-folio.config.json
npx ask-folio ask "What has Alex built with distributed systems?" examples/minimal-static/ask-folio.config.json
npx ask-folio todos examples/minimal-static/ask-folio.config.json
```

---

## What It Does

`ask-folio` flips the standard "chat with my resume" RAG stack:

- **AI at authoring time:** The portable [`skills/ask-folio`](skills/ask-folio/SKILL.md) Agent Skill (Antigravity, Claude Code, Cursor, Codex) harvests your public site and GitHub repos into `af:Draft` Turtle triples, strips employer internals via `af:dayJob` safety rules, interviews you to close open `af:Todo` gaps, and checks every starter question at build time.
- **Deterministic graph at query time:** Oxigraph runs vetted, read-only SPARQL 1.2 templates over `ontology.ttl` and `public.ttl`. Visitor text never enters SPARQL directly; it only selects a template ID and closed IRI slots. Zero runtime API keys, zero token spend, and zero hallucinations.
- **Runs anywhere:** Embed `<ask-folio mode="wasm">` on static hosts (GitHub Pages, Netlify, Astro) so Oxigraph WASM runs inside the visitor's browser, or wire `ask-folio/server` into Vercel, Cloudflare Workers, or Node.

---

## Embed with Zero Backend (Browser WASM)

```html
<link rel="stylesheet" href="ask-folio/ui.css" />
<ask-folio
  mode="wasm"
  data-theme="paper"
  config-url="./ask-folio.config.json"
  graph-url="./graph/public.ttl"
  ontology-url="./ontology/ontology.ttl"
></ask-folio>
<script type="module" src="ask-folio/ui"></script>
```

Switch `data-theme="paper"` to `data-theme="system6"` for the retro Mac styling used on `mlescaille.com/ask`.

### Optional: Serverless / Node Endpoint

```js
import { loadAskFolioFromConfig } from 'ask-folio';
import { createAskFolioHandler } from 'ask-folio/server';

const folio = loadAskFolioFromConfig('./ask-folio.config.json');
const api = createAskFolioHandler(folio);

// Wire api.handleAsk(request) -> POST /api/ask
// Wire api.handleGraph(request) -> GET /api/graph
```

---

## Design Tradeoffs & What I Would Change at Scale

- **RDF 1.2 reifiers (`~ e:id {| ... |}`) over plain RDF triples:** Plain triples cannot attach per-claim provenance, review state, confidence, impact summaries, and valid-time ranges to a career edge without polluting the target entity or falling back to verbose RDF 1.0 blank-node reification. RDF 1.2 asserts the normal triple *and* binds a named reifier in one readable block:

```turtle
:alex af:owned :proj-drift ~ e:drift-owned {|
    af:impact "Built Drift, an open-source local-first trace diffing tool backed by SQLite." ;
    af:showsSkill :sk-observability, :sk-distributed-systems ;
    af:confidence 1.0 ;
    af:source <https://github.com/alexrivera/drift> ;
    af:review af:Confirmed ;
    af:validFrom "2025"^^xsd:gYear
|} .
```

- **Closed SPARQL template routing over runtime LLM RAG:** A closed-catalog router limits free-form phrasing compared to an LLM, yet guarantees sub-10 ms deterministic responses, strict `af:Unapproved` filtering at the SPARQL layer, honest `"dates unknown"` handling, bounded open-ended date ranges (so future years like 2099 never match active roles), and build-time starter verification.
- **Authoring-time freshness & safety gates:** Every starter question must produce cited, confirmed evidence during CI validation; `PrivateNotes` leaks, missing sources, and invalid date ranges fail the build.
- **What I would change at scale:** For a multi-person organization directory or 100k+ edges, I would replace single-file Turtle loading with a persistent Oxigraph store updated incrementally per named graph, add SHACL schema validation in CI, move server rate limiting from the bounded in-memory Map to edge KV or a Durable Object, and pair the closed template catalog with a small local intent classifier that still maps strictly onto vetted template IDs and closed IRIs.

---

## Repository Layout

```text
ask-folio/
├── bin/ask-folio.mjs          # CLI: validate, ask, todos, sync
├── ontology/ontology.ttl      # Core RDF 1.2 career ontology
├── skills/ask-folio/          # Portable Agent Skill + provenance & ontology guides
├── src/
│   ├── core/                  # Store-agnostic engine, router, SPARQL 1.2 templates, validator, walker
│   ├── ui/                    # Zero-dependency <ask-folio> Web Component + CSS themes
│   ├── browser.mjs            # Oxigraph WASM loader
│   ├── node.mjs               # Node Oxigraph loader
│   └── server.mjs             # Standard Fetch API /api/ask and /api/graph adapter
├── examples/minimal-static/   # Runnable Alex Rivera static example
└── tests/                     # Engine, validator, sync, and edge-case test suite
```

## Running Tests

```bash
npm install
npm test
npm run validate:example
```
