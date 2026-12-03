import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createNodeAskFolio, loadAskFolioFromConfig } from '../src/node.mjs';
import { findNewContent, parseFrontmatter } from '../src/core/sync.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const exampleConfig = join(root, 'examples/minimal-static/ask-folio.config.json');

test('parseFrontmatter reads title, date, draft, and note', () => {
  const fm = parseFrontmatter(`---
title: "Shipping Backpressure"
date: 2026-12-01
draft: false
note: "Bounded queues in practice."
---
Body text here.`);
  assert.equal(fm.title, 'Shipping Backpressure');
  assert.equal(fm.date, '2026-12-01');
  assert.equal(fm.draft, false);
  assert.equal(fm.note, 'Bounded queues in practice.');
});

test('findNewContent detects newly published articles, skips drafts/future posts, and emits valid Turtle 1.2', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ask-folio-sync-'));
  try {
    mkdirSync(dir, { recursive: true });
    // Already in examples/minimal-static/graph/public.ttl
    writeFileSync(join(dir, 'backpressure.md'), `---
title: "Queues that push back"
date: 2025-05-01
draft: false
---
Already indexed.`);
    // Newly published article (should be detected)
    writeFileSync(join(dir, 'local-first-tracing.md'), `---
title: "Local-first tracing with SQLite"
date: 2026-11-28
draft: false
---
New article about Drift.`);
    // Draft (should be skipped)
    writeFileSync(join(dir, 'wip-notes.md'), `---
title: "Unfinished idea"
date: 2026-11-30
draft: true
---
Do not index.`);
    // Future-dated (should be skipped)
    writeFileSync(join(dir, 'scheduled.md'), `---
title: "Future essay"
date: 2099-01-01
draft: false
---
Not live yet.`);

    const folio = loadAskFolioFromConfig(exampleConfig);
    const diff = findNewContent({
      folio,
      contentDir: dir,
      urlPrefix: '/writing/',
      today: '2026-12-02',
    });

    assert.equal(diff.alreadyIndexed, 1);
    assert.equal(diff.unindexed.length, 1);
    assert.equal(diff.unindexed[0].slug, 'local-first-tracing');
    assert.equal(diff.unindexed[0].url, 'https://alexrivera.dev/writing/local-first-tracing/');
    assert.equal(diff.skipped.length, 2);
    assert.match(diff.turtleStub, /<https:\/\/alexrivera\.dev\/writing\/local-first-tracing\/> a af:Page/);
    assert.match(diff.turtleStub, /:todo-page-local-first-tracing a af:Todo/);

    // Verify generated Turtle stub parses cleanly in Oxigraph alongside the prefixes.
    const combined = `@prefix : <https://alexrivera.dev/kg/> .
@prefix af: <https://ask-folio.dev/ns#> .
@prefix schema: <https://schema.org/> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
${diff.turtleStub}`;
    assert.doesNotThrow(() => createNodeAskFolio({ graphTtl: combined, config: folio.config }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
