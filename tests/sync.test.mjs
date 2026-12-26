import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createNodeAskFolio, loadAskFolioFromConfig } from '../src/node.mjs';
import {
  emptySyncLedger,
  findNewContent,
  ignoreSource,
  parseFrontmatter,
  readSyncLedger,
  runDoctor,
  syncLedgerFromGraph,
  writeSyncLedger,
} from '../src/core/sync.mjs';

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

test('freshness ledger skips ignored/filtered content, detects edits via SHA-256, and diffs GitHub repos', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ask-folio-ledger-'));
  try {
    const contentDir = join(dir, 'work');
    const ledgerPath = join(dir, 'graph/sync-state.json');
    mkdirSync(contentDir, { recursive: true });

    const indexedPath = join(contentDir, 'backpressure.md');
    writeFileSync(indexedPath, `---
title: "Queues that push back"
kind: essay
shelf: systems
date: 2025-05-01
draft: false
---
Original benchmark: 50 ms.`);

    writeFileSync(join(contentDir, 'poem.md'), `---
title: "Evening rain"
kind: poem
date: 2026-01-10
draft: false
---
A short poem that should stay out of the career graph.`);

    writeFileSync(join(contentDir, 'declined.md'), `---
title: "Personal reflection"
kind: essay
shelf: systems
date: 2026-02-10
draft: false
---
Owner opted out.`);

    const folio = loadAskFolioFromConfig(exampleConfig);
    const seedLedger = syncLedgerFromGraph({
      folio,
      contentDir,
      urlPrefix: '/writing/',
      ledger: emptySyncLedger({ includeKinds: ['essay', 'explorable'], excludeRepos: ['alexrivera/old-fork'] }),
      today: '2026-12-26',
    });
    ignoreSource(seedLedger, 'https://alexrivera.dev/writing/declined/', { reason: 'personal', today: '2026-12-26' });
    writeSyncLedger(ledgerPath, seedLedger);

    const loaded = readSyncLedger(ledgerPath);
    const clean = findNewContent({
      folio,
      contentDir,
      urlPrefix: '/writing/',
      ledger: loaded,
      today: '2026-12-26',
    });
    assert.equal(clean.hasChanges, false);
    assert.equal(clean.unindexed.length, 0);
    assert.equal(clean.updated.length, 0);

    // Edit an already-indexed essay -> SHA-256 mismatch flags it in `updated`
    writeFileSync(indexedPath, `---
title: "Queues that push back"
kind: essay
shelf: systems
date: 2025-05-01
updatedAt: 2026-12-26
draft: false
---
Updated benchmark: 7 ms.`);

    const edited = findNewContent({
      folio,
      contentDir,
      urlPrefix: '/writing/',
      ledger: loaded,
      today: '2026-12-26',
      githubRepos: [
        { name: 'drift', fullName: 'alexrivera/drift', url: 'https://github.com/alexrivera/drift', fork: false, archived: false },
        { name: 'old-fork', fullName: 'alexrivera/old-fork', url: 'https://github.com/alexrivera/old-fork', fork: false, archived: false },
        { name: 'archived-toy', fullName: 'alexrivera/archived-toy', url: 'https://github.com/alexrivera/archived-toy', fork: false, archived: true },
        { name: 'edge-cache', fullName: 'alexrivera/edge-cache', url: 'https://github.com/alexrivera/edge-cache', language: 'Rust', description: 'Tiny edge cache', pushedAt: '2026-12-20', fork: false, archived: false },
      ],
    });
    assert.equal(edited.hasChanges, true);
    assert.equal(edited.unindexed.length, 0);
    assert.equal(edited.updated.length, 1);
    assert.equal(edited.updated[0].slug, 'backpressure');
    assert.equal(edited.updated[0].updatedAt, '2026-12-26');
    assert.equal(edited.unindexedRepos.length, 1);
    assert.equal(edited.unindexedRepos[0].name, 'alexrivera/edge-cache');
    assert.match(edited.turtleStub, /:repo-edge-cache a af:Repo/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('runDoctor validates graph, flags closable todos, and checks links when requested', async () => {
  const folio = loadAskFolioFromConfig(exampleConfig);
  const report = await runDoctor({
    folio,
    checkLinks: true,
    fetchImpl: async (url) => ({ ok: !url.includes('drift'), status: url.includes('drift') ? 404 : 200 }),
  });
  assert.equal(report.validation.ok, true);
  assert.equal(report.checkedLinks > 0, true);
  assert.equal(report.brokenLinks.length, 1);
  assert.equal(report.brokenLinks[0].status, 404);
  assert.equal(report.ok, false);
});
