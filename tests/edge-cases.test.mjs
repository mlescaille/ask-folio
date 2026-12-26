import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadAskFolioFromConfig } from '../src/node.mjs';
import { createAskFolioHandler } from '../src/server.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXAMPLE_CONFIG = path.join(ROOT, 'examples/minimal-static/ask-folio.config.json');

test('handles empty, punctuation-only, out-of-range year, and SPARQL injection inputs safely', () => {
  const folio = loadAskFolioFromConfig(EXAMPLE_CONFIG);

  const empty = folio.answerQuestion('   ');
  assert.equal(empty.unknown, true);
  assert.equal(empty.cards.length, 0);

  const punct = folio.answerQuestion('??? !!! ---');
  assert.equal(punct.unknown, true);

  const injection = folio.answerQuestion('"; DROP ALL; SELECT ?s WHERE { ?s ?p ?o } #');
  assert.equal(injection.unknown, true);
  assert.equal(injection.cards.length, 0);

  const futureYear = folio.answerQuestion('What did Alex build in 2099?');
  assert.equal(futureYear.template, 'in_year');
  assert.equal(futureYear.cards.length, 0);
  assert.ok(futureYear.gap);
});

test('server handler rejects malformed JSON, non-string question, oversized input, and enforces rate limits', async () => {
  const folio = loadAskFolioFromConfig(EXAMPLE_CONFIG);
  const api = createAskFolioHandler(folio, { rateLimitMax: 2, windowMs: 60_000, maxKeys: 1 });

  const malformed = await api.handleAsk(
    new Request('https://alexrivera.dev/api/ask', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '10.0.0.1' },
      body: '{bad-json',
    }),
  );
  assert.equal(malformed.status, 400);

  const nonString = await api.handleAsk(
    new Request('https://alexrivera.dev/api/ask', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '10.0.0.1' },
      body: JSON.stringify({ question: { nested: true } }),
    }),
  );
  assert.equal(nonString.status, 400);

  const rateLimited = await api.handleAsk(
    new Request('https://alexrivera.dev/api/ask', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '10.0.0.1' },
      body: JSON.stringify({ question: 'What tools does Alex use?' }),
    }),
  );
  assert.equal(rateLimited.status, 429);
  assert.ok(Number(rateLimited.headers.get('retry-after')) >= 1);

  const oversized = await api.handleAsk(
    new Request('https://alexrivera.dev/api/ask', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '10.0.0.2' },
      body: JSON.stringify({ question: 'x'.repeat(650) }),
    }),
  );
  assert.equal(oversized.status, 400);

  const emptyBody = await api.handleAsk(
    new Request('https://alexrivera.dev/api/ask', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '10.0.0.3' },
      body: '',
    }),
  );
  assert.equal(emptyBody.status, 400);
});
