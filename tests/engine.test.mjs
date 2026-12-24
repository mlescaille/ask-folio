import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createNodeAskFolio, loadAskFolioFromConfig } from '../src/node.mjs';
import { recoveryStarters, searchSummary } from '../src/core/starters.mjs';
import { createAskFolioHandler } from '../src/server.mjs';
import { assertReadOnly } from '../src/core/templates.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const exampleConfig = join(root, 'examples/minimal-static/ask-folio.config.json');

test('minimal example loads, validates, and gates all starters cleanly', () => {
  const folio = loadAskFolioFromConfig(exampleConfig);
  const report = folio.validate();
  assert.equal(report.ok, true, `unexpected errors: ${report.errors.join('; ')}`);
  assert.equal(report.stats.startersPassed, 4);
  assert.equal(report.stats.openTodos, 1);
  assert.deepEqual(folio.offeredStarters().length, 4);
});

test('data-driven routing answers skill, project, causal, roles, tools, and year queries', () => {
  const folio = loadAskFolioFromConfig(exampleConfig);

  // Explicit config route (multi-skill)
  const dist = folio.answerQuestion('What has Alex built with distributed systems?');
  assert.equal(dist.unknown, false);
  assert.equal(dist.template, 'skill_evidence');
  assert.ok(dist.cards.length >= 2);
  // Unapproved project must NEVER leak
  assert.equal(JSON.stringify(dist).includes('Internal billing rewrite'), false);

  // Auto-derived alias route ("tracing" -> :sk-observability via af:alias)
  const tracing = folio.answerQuestion('Tell me about tracing experience');
  assert.equal(tracing.unknown, false);
  assert.equal(tracing.template, 'skill_evidence');
  assert.ok(tracing.cards.some((c) => c.title === 'Drift'));

  // Auto-derived causal route ("what led to Drift?")
  const led = folio.answerQuestion('What led to Drift?');
  assert.equal(led.unknown, false);
  assert.equal(led.template, 'causes');
  assert.equal(led.cards.length, 2);

  // Roles timeline
  const roles = folio.answerQuestion('Where has Alex worked?');
  assert.equal(roles.template, 'roles');
  assert.equal(roles.cards.length, 2);
  assert.equal(roles.cards[0].title, 'Staff Software Engineer');

  // Tools aggregation
  const tools = folio.answerQuestion('What tools are used most?');
  assert.equal(tools.template, 'tools');
  assert.ok(tools.paragraphs.some((p) => p.includes('Rust')));

  // Year slice
  const y2021 = folio.answerQuestion('What was Alex doing in 2021?');
  assert.equal(y2021.template, 'in_year');
  assert.ok(y2021.paragraphs.some((p) => p.includes('Northstar Labs')));
  assert.equal(y2021.paragraphs.some((p) => p.includes('Acme Cloud')), false);

  // Interests category (af:Interest + af:explores)
  const interests = folio.answerQuestion('What is Alex focused on lately?');
  assert.equal(interests.unknown, false);
  assert.equal(interests.template, 'interests');
  assert.equal(interests.cards.length, 2);
  assert.ok(interests.cards.every((c) => c.badge === 'confirmed'));
  assert.ok(interests.cards.every((c) => c.relations.includes('explores')));
  assert.ok(interests.cards.some((c) => c.detail === 'Backpressure-aware event ingestion pipeline'));
  assert.ok(interests.cards.some((c) => c.detail === 'Drift'));
});

test('out-of-graph questions fail closed with calm phrasing and inline recovery helpers', () => {
  const folio = loadAskFolioFromConfig(exampleConfig);
  const ans = folio.answerQuestion('Does Alex speak Japanese?');
  assert.equal(ans.unknown, true);
  assert.equal(ans.searched, 'the public graph');
  assert.equal(searchSummary(ans), 'searched the public graph');
  assert.equal(searchSummary({ unknown: true, searched: 'no matching path' }), 'searched the public graph');
  assert.equal(searchSummary({ unknown: false, searched: 'roles held' }), 'searched roles held');
  assert.equal(ans.ms, 0);
  assert.equal(ans.steps.length, 0);
  assert.match(ans.gap, /Not written up yet/);

  const starters = folio.config.starters;
  assert.deepEqual(recoveryStarters(starters, [], 2), starters.slice(0, 2));
  assert.deepEqual(recoveryStarters(starters, [starters[0]], 2), starters.slice(1, 3));
  assert.equal(recoveryStarters(starters, starters, 2).length, 2);
});

test('publicGraph exposes only Confirmed edges and excludes Draft and Unapproved', () => {
  const folio = loadAskFolioFromConfig(exampleConfig);
  const proj = folio.publicGraph();
  assert.ok(proj.entityCount > 0);
  assert.ok(proj.edgeCount > 0);
  assert.equal(proj.nodes.some((n) => n.id === 'proj-unreleased'), false);
  // Draft decision edge (dec-local-sqlite -> proj-drift) should not be in confirmed graph
  assert.equal(proj.nodes.some((n) => n.id === 'dec-local-sqlite'), false);
  // Confirmed Interests group is exposed in Graph Explorer
  const interestNodes = proj.nodes.filter((n) => n.group === 'Interests');
  assert.equal(interestNodes.length, 2);
  assert.ok(proj.edges.some((e) => e.predicate === 'explores'));
});

test('Fetch server adapter handles POST /api/ask, GET /api/graph, and rejects bad methods/origins', async () => {
  const folio = loadAskFolioFromConfig(exampleConfig);
  const api = createAskFolioHandler(folio);

  const okAsk = await api.handleAsk(new Request('https://alexrivera.dev/api/ask', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://alexrivera.dev' },
    body: JSON.stringify({ question: 'Where has Alex worked?' }),
  }));
  assert.equal(okAsk.status, 200);
  const body = await okAsk.json();
  assert.equal(body.template, 'roles');

  const badOrigin = await api.handleAsk(new Request('https://alexrivera.dev/api/ask', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
    body: JSON.stringify({ question: 'Where has Alex worked?' }),
  }));
  assert.equal(badOrigin.status, 403);

  const okGraph = await api.handleGraph(new Request('https://alexrivera.dev/api/graph', {
    method: 'GET',
    headers: { origin: 'https://alexrivera.dev' },
  }));
  assert.equal(okGraph.status, 200);
  const g = await okGraph.json();
  assert.ok(g.entityCount > 0);
});

test('read-only SPARQL guard rejects mutations', () => {
  assert.throws(() => assertReadOnly('DELETE WHERE { ?s ?p ?o }'), /not read-only/);
  assert.throws(() => assertReadOnly('INSERT DATA { :a :b :c }'), /not read-only/);
  assert.throws(() => assertReadOnly('SELECT * WHERE { SERVICE <http://x> { ?s ?p ?o } }'), /not read-only/);
  assert.doesNotThrow(() => assertReadOnly('PREFIX : <https://example.com/>\nSELECT ?s WHERE { ?s ?p ?o }'));
});

test('supports custom ontology namespace via ontologyIri config', () => {
  const customOntology = `
@prefix custom: <https://custom.example/ns#> .
@prefix schema: <https://schema.org/> .
@prefix rdf:    <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
@prefix rdfs:   <http://www.w3.org/2000/01/rdf-schema#> .
custom:Role a rdfs:Class .
custom:Project a rdfs:Class .
custom:Skill a rdfs:Class .
custom:Page a rdfs:Class .
custom:EdgeKind a rdfs:Class .
custom:owned a rdf:Property, custom:EdgeKind .
custom:heldRole a rdf:Property .
custom:atOrganization a rdf:Property .
`;
  const customGraph = `
@prefix :       <https://custom.example/kg/> .
@prefix e:      <https://custom.example/kg/edge/> .
@prefix custom: <https://custom.example/ns#> .
@prefix schema: <https://schema.org/> .
@prefix xsd:    <http://www.w3.org/2001/XMLSchema#> .

:sam a schema:Person ; schema:name "Sam" ; schema:jobTitle "Principal Engineer" ; custom:source <https://custom.example/about/> ; custom:review custom:Confirmed .
:org-x a schema:Organization ; schema:name "Org X" ; custom:source <https://custom.example/about/> ; custom:review custom:Confirmed .
:role-x a custom:Role ; schema:roleName "Principal Engineer" ; custom:source <https://custom.example/about/> ; custom:review custom:Confirmed .
:sam custom:heldRole :role-x ~ e:held-x {| custom:confidence 1.0 ; custom:source <https://custom.example/about/> ; custom:review custom:Confirmed ; custom:validFrom "2024"^^xsd:gYear |} .
:role-x custom:atOrganization :org-x ~ e:at-x {| custom:confidence 1.0 ; custom:source <https://custom.example/about/> ; custom:review custom:Confirmed ; custom:validFrom "2024"^^xsd:gYear |} .
`;

  const folio = createNodeAskFolio({
    ontologyTtl: customOntology,
    graphTtl: customGraph,
    config: {
      subject: 'sam',
      siteUrl: 'https://custom.example',
      baseIri: 'https://custom.example/kg/',
      ontologyIri: 'https://custom.example/ns#',
    },
  });

  const roles = folio.answerQuestion('Where has Sam worked?');
  assert.equal(roles.template, 'roles');
  assert.equal(roles.cards.length, 1);
  assert.equal(roles.cards[0].detail, 'Org X');

  const g = folio.publicGraph();
  assert.equal(g.entityCount, 3);
  assert.equal(g.edgeCount, 2);

  // Graphs without af:Interest nodes fail closed on interest queries
  assert.equal(folio.answerQuestion('What is Sam focused on lately?').unknown, true);
});
