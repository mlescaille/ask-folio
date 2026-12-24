// Pure Store-agnostic ask-folio engine.
// Works identically with Node Oxigraph (`import { Store } from 'oxigraph'`)
// and Browser WASM Oxigraph (`import init, { Store } from 'oxigraph/web.js'`).

import { normalizeConfig } from './config.mjs';
import { createPublicGraphProjector } from './public-graph.mjs';
import { createRouter } from './router.mjs';
import { gateAnswer, recoveryStarters, searchSummary } from './starters.mjs';
import { assertReadOnly, buildPrefixes, createTemplates } from './templates.mjs';
import { validateFolio } from './validate.mjs';
import { createWalker } from './walk.mjs';

function termValue(term) {
  if (term == null) return '';
  return typeof term.value === 'string' ? term.value : '';
}

function localName(iri) {
  if (!iri) return '';
  const cut = Math.max(iri.lastIndexOf('#'), iri.lastIndexOf('/'));
  return iri.slice(cut + 1);
}

export function createAskFolio({ Store, ontologyTtl, graphTtl, config: rawConfig = {} }) {
  if (!Store) throw new Error('createAskFolio requires an Oxigraph Store constructor');
  const config = normalizeConfig(rawConfig);
  const prefixes = buildPrefixes(config);
  const templates = createTemplates(config);

  const store = new Store();
  if (ontologyTtl) store.load(ontologyTtl, { format: 'text/turtle' });
  if (graphTtl) store.load(graphTtl, { format: 'text/turtle' });

  function runSparql(sparql) {
    const query = assertReadOnly(sparql);
    return [...store.query(query)].map((row) => {
      const out = {};
      for (const [key, term] of row) out[key] = termValue(term);
      return out;
    });
  }

  function query(body) {
    return runSparql(`${prefixes}\n${body}`);
  }

  function runTemplate(name, slots = {}) {
    const build = templates[name];
    if (!build) throw new Error(`unknown template: ${name}`);
    const started = Date.now();
    const rows = runSparql(`${prefixes}\n${build(slots)}`);
    return { rows, ms: Date.now() - started };
  }

  function isCitedUrl(url) {
    if (!url || !/^https?:\/\//i.test(url)) return false;
    if (url.startsWith(config.baseIri)) return false;
    try {
      const parsed = new URL(url);
      if (config.siteHosts.includes(parsed.hostname) && parsed.pathname.startsWith('/kg/')) {
        return false;
      }
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }

  function pagePath(url) {
    if (!url) return '';
    try {
      const parsed = new URL(url);
      if (config.siteHosts.includes(parsed.hostname)) return parsed.pathname;
    } catch {
      return '';
    }
    return url;
  }

  function edgeLabel(iri) {
    if (!iri) return '';
    if (iri.startsWith(config.edgeBaseIri)) return `e:${iri.slice(config.edgeBaseIri.length)}`;
    return localName(iri);
  }

  function safeIri(iri) {
    if (!iri || !iri.startsWith(config.baseIri) || /[<>"\s{}]/.test(iri)) return null;
    return iri;
  }

  function sourcesFor(iris) {
    const safe = [...new Set(iris.map(safeIri).filter(Boolean))];
    const map = new Map();
    if (!safe.length) return map;
    const values = safe.map((iri) => `<${iri}>`).join(' ');
    const rows = query(`SELECT ?edge ?source WHERE { VALUES ?edge { ${values} } ?edge af:source ?source }`);
    for (const row of rows) {
      if (!isCitedUrl(row.source)) continue;
      const list = map.get(row.edge) ?? [];
      list.push(row.source);
      map.set(row.edge, list);
    }
    return map;
  }

  // Cached metadata lookups for deterministic fast walks.
  let cache = {};

  function reviewByIri() {
    if (cache.reviews) return cache.reviews;
    const map = new Map();
    for (const row of query(`SELECT ?s ?state WHERE { ?s af:review ?state }`)) {
      map.set(row.s, localName(row.state));
    }
    cache.reviews = map;
    return map;
  }

  function reviewByName() {
    if (cache.names) return cache.names;
    const map = new Map();
    for (const row of query(`SELECT ?name ?state WHERE {
      ?s af:review ?state .
      { ?s schema:name ?name } UNION { ?s schema:roleName ?name }
    }`)) {
      const state = localName(row.state);
      const prev = map.get(row.name);
      if (!prev || state === 'Confirmed' || state === 'Approved') map.set(row.name, state);
    }
    cache.names = map;
    return map;
  }

  function roleEdgeReview() {
    if (cache.roleEdges) return cache.roleEdges;
    const rows = query(`SELECT ?role ?state WHERE {
      :${config.subject} af:heldRole ?r ~ ?e .
      ?r schema:roleName ?role .
      ?e af:review ?state .
    }`);
    cache.roleEdges = new Map(rows.map((row) => [row.role, localName(row.state)]));
    return cache.roleEdges;
  }

  function orgEdgeReview() {
    if (cache.orgEdges) return cache.orgEdges;
    const rows = query(`SELECT ?role ?state WHERE {
      ?r af:atOrganization ?o ~ ?e .
      ?r schema:roleName ?role .
      ?e af:review ?state .
    }`);
    cache.orgEdges = new Map(rows.map((row) => [row.role, localName(row.state)]));
    return cache.orgEdges;
  }

  function currentTitle() {
    if (cache.title != null) return cache.title;
    const rows = query(`SELECT ?title WHERE { :${config.subject} schema:jobTitle ?title }`);
    cache.title = rows[0]?.title ?? '';
    return cache.title;
  }

  function catalogFiles() {
    if (cache.files) return cache.files;
    const pages = query(`SELECT ?name ?url WHERE { ?p a af:Page ; schema:name ?name ; schema:url ?url } ORDER BY ?name`);
    const repos = query(`SELECT ?name ?url WHERE { ?r a af:Repo ; schema:name ?name ; schema:codeRepository ?url } ORDER BY ?name`);
    cache.files = {
      pages: pages.map((row) => ({ name: row.name, url: row.url, kind: 'page' })),
      repos: repos.map((row) => ({ name: row.name, url: row.url, kind: 'repo' })),
    };
    return cache.files;
  }

  function discoverEntities(typeIri) {
    const rows = query(`SELECT ?s ?name ?alias WHERE {
      ?s a ${typeIri} ; schema:name ?name .
      FILTER NOT EXISTS { ?s af:review af:Unapproved }
      OPTIONAL { ?s af:alias ?alias }
    }`);
    const byId = new Map();
    for (const row of rows) {
      if (!row.s.startsWith(config.baseIri)) continue;
      const id = localName(row.s);
      if (!byId.has(id)) byId.set(id, { id, name: row.name, aliases: [] });
      if (row.alias) byId.get(id).aliases.push(row.alias);
    }
    return [...byId.values()];
  }

  const graph = {
    query,
    runSparql,
    runTemplate,
    isCitedUrl,
    pagePath,
    edgeLabel,
    sourcesFor,
    reviewByIri,
    reviewByName,
    roleEdgeReview,
    orgEdgeReview,
    currentTitle,
    catalogFiles,
  };

  const skills = discoverEntities('af:Skill');
  const projects = discoverEntities('af:Project');
  const interests = discoverEntities('af:Interest');
  const routeQuestion = createRouter({ config, skills, projects, interests });
  const answerQuestion = createWalker({ graph, routeQuestion });
  const publicGraph = createPublicGraphProjector({ graph, config });

  function auditStarters(questions = config.starters, options = {}) {
    return (questions || []).map((q) => {
      const answer = answerQuestion(q);
      return { ...gateAnswer(answer, isCitedUrl, options), question: q };
    });
  }

  function offeredStarters(questions = config.starters, options = {}) {
    const rows = auditStarters(questions, options);
    const failed = rows.filter((row) => !row.pass);
    if (failed.length) {
      const lines = failed.map((row) => `${row.question}: ${row.failures.join('; ')}`);
      throw new Error(`Starter questions are not backed by the public graph:\n${lines.join('\n')}`);
    }
    return rows.map((row) => row.question);
  }

  const folio = {
    config,
    graph,
    routeQuestion,
    answerQuestion,
    publicGraph,
    auditStarters,
    offeredStarters,
    validate: (options) => validateFolio(folio, options),
  };

  return folio;
}

export { recoveryStarters, searchSummary };
