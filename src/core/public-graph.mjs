// Read-only Graph Explorer projection.
// Exposes ONLY Confirmed / Approved edges and strips internal review notes from descriptions.

const PREDICATES = {
  heldRole: 'held role',
  atOrganization: 'at',
  led: 'led',
  envisioned: 'envisioned',
  owned: 'owned',
  ledTo: 'led to',
  documentedIn: 'documented in',
  hasRepo: 'has repo',
  contributedTo: 'contributed to',
  builtWith: 'built with',
  unblocked: 'unblocked',
  explores: 'explores',
};

const GROUP_ORDER = ['Person', 'Interests', 'Roles', 'Organizations', 'Projects', 'Decisions', 'Stories', 'Repositories', 'Pages'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function localName(iri) {
  if (!iri) return '';
  const cut = Math.max(iri.lastIndexOf('#'), iri.lastIndexOf('/'));
  return iri.slice(cut + 1);
}

function humanPredicate(iri) {
  const name = localName(iri);
  return PREDICATES[name] || name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
}

function formatDate(value) {
  const match = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(String(value || ''));
  if (!match) return '';
  const [, year, month, day] = match;
  if (day && month) return `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`;
  if (month) return `${MONTHS[Number(month) - 1]} ${year}`;
  return year;
}

function whenText(start, end) {
  const from = formatDate(start);
  const until = formatDate(end);
  if (from && until) return `${from} – ${until}`;
  if (from) return `From ${from}`;
  if (until) return `Until ${until}`;
  return '';
}

function linkLabel(url, pageNames) {
  const bare = url.split('#')[0];
  if (pageNames.get(url)) return pageNames.get(url);
  if (pageNames.get(bare)) return pageNames.get(bare);
  try {
    const parsed = new URL(url);
    if (parsed.hostname === 'github.com') {
      const [owner, repo] = parsed.pathname.split('/').filter(Boolean);
      const base = owner && repo ? `${parsed.hostname}/${owner}/${repo}` : parsed.hostname;
      if (parsed.hash) return `${base} (${parsed.hash.slice(1).replace(/-/g, ' ')})`;
      return base;
    }
    const slug = parsed.pathname.split('/').filter(Boolean).pop();
    return slug ? slug.replace(/-/g, ' ') : parsed.hostname;
  } catch {
    return url;
  }
}

export function createPublicGraphProjector({ graph, config }) {
  const ns = config.ontologyIri;
  const typeRank = [
    [`${ns}Page`, 'Page', 'Pages'],
    [`${ns}Repo`, 'Repo', 'Repositories'],
    [`${ns}Role`, 'Role', 'Roles'],
    [`${ns}Interest`, 'Interest', 'Interests'],
    [`${ns}Project`, 'Project', 'Projects'],
    [`${ns}Decision`, 'Decision', 'Decisions'],
    [`${ns}Story`, 'Story', 'Stories'],
    ['https://schema.org/Person', 'Person', 'Person'],
    ['https://schema.org/Organization', 'Org', 'Organizations'],
  ];

  const redactRx = config.redactDescriptionPatterns.length
    ? new RegExp(config.redactDescriptionPatterns.join('|'), 'i')
    : null;

  function visitorDescription(text) {
    const value = String(text || '').trim();
    if (!value) return '';
    if (redactRx && redactRx.test(value)) return '';
    return value;
  }

  function nodeId(iri) {
    if (iri.startsWith(config.baseIri) || iri.startsWith(config.ontologyIri)) {
      return localName(iri);
    }
    return `url:${iri}`;
  }

  function pickType(types) {
    for (const [iri, label, group] of typeRank) {
      if (types.has(iri)) return { type: label, group };
    }
    if ([...types].some((iri) => iri.startsWith('http'))) return { type: 'Page', group: 'Pages' };
    return { type: 'Thing', group: 'Pages' };
  }

  return function publicGraph() {
    const triples = graph.query(`SELECT ?s ?p ?o ?edge WHERE {
      VALUES ?state { af:Confirmed af:Approved }
      ?edge rdf:reifies <<( ?s ?p ?o )>> ; af:review ?state .
      FILTER(isIRI(?s) && isIRI(?o))
      FILTER(?p != af:review && ?p != rdf:type)
    }`);
    const sourceRows = graph.query(`SELECT ?edge ?source WHERE {
      VALUES ?state { af:Confirmed af:Approved }
      ?edge af:review ?state ; af:source ?source .
    }`);
    const names = graph.query(`SELECT ?s ?name WHERE {
      { ?s schema:name ?name } UNION { ?s schema:roleName ?name }
    }`);
    const descriptions = graph.query(`SELECT ?s ?desc WHERE { ?s schema:description ?desc }`);
    const dates = graph.query(`SELECT ?s ?start ?end WHERE {
      ?s schema:startDate|schema:endDate ?any .
      OPTIONAL { ?s schema:startDate ?start }
      OPTIONAL { ?s schema:endDate ?end }
    }`);
    const roleDates = graph.query(`SELECT ?s ?start ?end WHERE {
      ?who af:heldRole ?s ~ ?e .
      OPTIONAL { ?e af:validFrom ?start }
      OPTIONAL { ?e af:validUntil ?end }
    }`);
    const types = graph.query(`SELECT ?s ?type WHERE { ?s a ?type FILTER(isIRI(?type)) }`);
    const urls = graph.query(`SELECT ?s ?url WHERE {
      { ?s schema:url ?url } UNION { ?s schema:codeRepository ?url } UNION { ?s af:source ?url }
    }`);
    const pages = graph.query(`SELECT ?s ?name ?url WHERE { ?s a af:Page ; schema:name ?name ; schema:url ?url }`);

    const pageNames = new Map();
    for (const row of pages) pageNames.set(row.url, row.name);

    const sourcesByEdge = new Map();
    for (const row of sourceRows) {
      if (!graph.isCitedUrl(row.source)) continue;
      const list = sourcesByEdge.get(row.edge) ?? [];
      if (!list.some((item) => item.href === row.source)) {
        list.push({ href: row.source, label: linkLabel(row.source, pageNames) });
      }
      sourcesByEdge.set(row.edge, list);
    }

    const nameByIri = new Map();
    for (const row of names) if (!nameByIri.has(row.s)) nameByIri.set(row.s, row.name);
    for (const row of pages) if (!nameByIri.has(row.s)) nameByIri.set(row.s, row.name);

    const descByIri = new Map();
    for (const row of descriptions) {
      const text = visitorDescription(row.desc);
      if (text && !descByIri.has(row.s)) descByIri.set(row.s, text);
    }

    const dateByIri = new Map();
    for (const row of [...roleDates, ...dates]) {
      const prev = dateByIri.get(row.s) ?? { start: '', end: '' };
      dateByIri.set(row.s, { start: row.start || prev.start, end: row.end || prev.end });
    }

    const typesByIri = new Map();
    for (const row of types) {
      const set = typesByIri.get(row.s) ?? new Set();
      set.add(row.type);
      typesByIri.set(row.s, set);
    }

    const linksByIri = new Map();
    for (const row of [...urls, ...pages]) {
      if (!graph.isCitedUrl(row.url)) continue;
      const list = linksByIri.get(row.s) ?? [];
      if (!list.some((item) => item.href === row.url)) {
        list.push({ href: row.url, label: linkLabel(row.url, pageNames) });
      }
      linksByIri.set(row.s, list);
    }

    const degree = new Map();
    const edges = triples.map((row) => {
      degree.set(row.s, (degree.get(row.s) ?? 0) + 1);
      degree.set(row.o, (degree.get(row.o) ?? 0) + 1);
      return {
        from: nodeId(row.s),
        to: nodeId(row.o),
        predicate: humanPredicate(row.p),
        sources: sourcesByEdge.get(row.edge) ?? [],
      };
    });

    const iris = new Set();
    for (const row of triples) {
      iris.add(row.s);
      iris.add(row.o);
    }

    const nodes = [...iris].map((iri) => {
      const id = nodeId(iri);
      const named = nameByIri.get(iri) || (graph.isCitedUrl(iri) ? linkLabel(iri, pageNames) : localName(iri));
      const kind = iri.startsWith('http') && !iri.startsWith(config.baseIri) && !(typesByIri.get(iri)?.size)
        ? { type: 'Page', group: 'Pages' }
        : pickType(typesByIri.get(iri) ?? new Set());
      const when = whenText(dateByIri.get(iri)?.start, dateByIri.get(iri)?.end);
      const links = linksByIri.get(iri) ?? (graph.isCitedUrl(iri) ? [{ href: iri, label: linkLabel(iri, pageNames) }] : []);
      return {
        id,
        name: named,
        type: kind.type,
        group: kind.group,
        edgeCount: degree.get(iri) ?? 0,
        description: descByIri.get(iri) || '',
        when,
        links,
      };
    });

    nodes.sort((a, b) => {
      const ga = GROUP_ORDER.indexOf(a.group);
      const gb = GROUP_ORDER.indexOf(b.group);
      return (ga - gb) || a.name.localeCompare(b.name);
    });

    return {
      entityCount: nodes.length,
      edgeCount: edges.length,
      nodes,
      edges,
    };
  };
}
