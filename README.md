# ask-folio

**An agent skill for an interviewable resume powered by an RDF 1.2 knowledge graph and Oxigraph, with zero LLM calls at query time.**

Born out of [mlescaille.com/ask](https://www.mlescaille.com/ask), `ask-folio` flips the usual "chat with my resume" architecture:

- **AI at authoring time:** Use the portable [`skills/ask-folio`](./skills/ask-folio/SKILL.md) Agent Skill (works in Antigravity, Claude Code, Cursor, and Codex) to interview you, harvest your public site/repos, strip employer internals, and build a verified RDF 1.2 Turtle graph.
- **Deterministic graph at query time:** Oxigraph runs eight vetted, read-only SPARQL 1.2 templates over `ontology.ttl` and `public.ttl`. Zero API keys, zero runtime token spend, zero hallucinations—and explicit *"Not written up yet"* gap reporting when the graph doesn't cover a question.
- **Runs anywhere:** Embed `<ask-folio mode="wasm">` for **zero-backend GitHub Pages / static sites** (Oxigraph WASM runs directly in the visitor's browser), or wire `ask-folio/server` into Astro, Vercel, Cloudflare Workers, or Node.

## Quickstart

### 1. Build your graph with the Agent Skill

Install or copy [`skills/ask-folio`](./skills/ask-folio) into your agent's skills directory (e.g. `.agents/skills/ask-folio/`) and ask your agent:

> *"Use the ask-folio skill to build an interviewable resume from my website and GitHub repos."*

The agent harvests your public work into `af:Draft` triples, applies `af:dayJob true` safety rules, interviews you to confirm open `af:Todo` gaps, and runs the build-time starter gate.

### 2. Validate your graph

```bash
npx ask-folio validate examples/minimal-static/ask-folio.config.json
npx ask-folio ask "What has Alex built with distributed systems?" examples/minimal-static/ask-folio.config.json
npx ask-folio todos examples/minimal-static/ask-folio.config.json
```

### 3. Embed with zero backend (Browser WASM)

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

Want the classic retro Mac look from `mlescaille.com/ask`? Switch `data-theme="paper"` to `data-theme="system6"`.

### Optional: Serverless / Node endpoint

```js
import { loadAskFolioFromConfig } from 'ask-folio';
import { createAskFolioHandler } from 'ask-folio/server';

const folio = loadAskFolioFromConfig('./ask-folio.config.json');
const api = createAskFolioHandler(folio);

// Wire api.handleAsk(request) -> POST /api/ask
// Wire api.handleGraph(request) -> GET /api/graph
```

## Why RDF 1.2 Reifiers?

Every career edge asserts a plain triple *and* carries named provenance, confidence, impact, review state, and valid time:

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

- `af:Unapproved` facts are filtered out at the SPARQL level and never leak publicly.
- `af:Draft` vs `af:Confirmed` renders transparently on every card; the Graph Explorer shows confirmed edges only.
- Missing dates stay `"dates unknown"` rather than matching every year.
- Starter questions fail validation if the graph cannot back them with cited, confirmed evidence.

## Running Tests

```bash
npm install
npm test
npm run validate:example
```
