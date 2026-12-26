// Parameterized, vetted, read-only SPARQL 1.2 templates.
// Visitor text never becomes raw SPARQL: the router only chooses a template ID
// and fills slots from closed IRIs discovered in the graph or config.

const SAFE_LOCAL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function assertLocalName(value, label = 'slot') {
  const str = String(value ?? '').replace(/^:/, '');
  if (!SAFE_LOCAL_NAME.test(str)) {
    throw new Error(`rejected: invalid ${label} local name "${value}"`);
  }
  return str;
}

export function assertYear(value) {
  const year = Number(value);
  if (!Number.isInteger(year) || year < 1900 || year > 2199) {
    throw new Error(`rejected: invalid year "${value}"`);
  }
  return year;
}

export function buildPrefixes(config) {
  return `PREFIX : <${config.baseIri}>
PREFIX af: <${config.ontologyIri}>
PREFIX schema: <https://schema.org/>
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>`;
}

const label = (v, out) => `OPTIONAL { ${v} schema:name|schema:roleName ${out} }`;
const pages = (v, out) => `OPTIONAL { ${v} af:documentedIn/af:documentedIn? ${out} . ${out} a af:Page }`;
const hide = (review, ...vs) =>
  review ? '' : vs.map((v) => `FILTER NOT EXISTS { ${v} af:review af:Unapproved }`).join('\n  ');
const iris = (xs) => {
  if (!Array.isArray(xs) || xs.length === 0) throw new Error('rejected: empty IRI list');
  return xs.map((x) => `:${assertLocalName(x, 'iri')}`).join(' ');
};

export function createTemplates(config) {
  const subject = assertLocalName(config.subject, 'subject');

  return {
    // T1: edges evidencing one or more skills, ordered by ownership rank then confidence.
    skill_evidence: ({ skills, review }) => `SELECT ?edge ?from ?kind ?to ?conf ?impact (GROUP_CONCAT(DISTINCT STR(?page); separator=" ") AS ?pages)
WHERE {
  VALUES ?skill { ${iris(skills)} }
  ?edge rdf:reifies <<( ?s ?k ?o )>> ; af:showsSkill ?skill ; af:impact ?impact ; af:confidence ?conf .
  ?k a af:EdgeKind . FILTER(?k != af:documentedIn || ?s = ?skill)
  ${hide(review, '?edge', '?s', '?o')}
  ${label('?s', '?from')} ${label('?o', '?to')}
  ${pages('?o', '?pageO')}
  ${pages('?s', '?pageS')}
  BIND(COALESCE(IF(?k = af:documentedIn, ?o, ?pageO), ?pageS) AS ?page)
  BIND(STRAFTER(STR(?k), "#") AS ?kind)
  BIND(IF(?k IN (af:led, af:envisioned, af:owned, af:contributedTo), 0, IF(?k IN (af:ledTo, af:unblocked), 1, IF(?k = af:documentedIn, 2, 3))) AS ?rank)
}
GROUP BY ?edge ?from ?kind ?to ?conf ?impact ?rank
ORDER BY ?rank DESC(?conf) ?from LIMIT 30`,

    // T2: everything one hop from a node, strongest edges first.
    neighbors: ({ node, review }) => {
      const safeNode = assertLocalName(node, 'node');
      return `SELECT ?dir ?kind ?other ?conf ?impact ?edge
WHERE {
  { :${safeNode} ?k ?n ~ ?edge {| af:confidence ?conf |} BIND("out" AS ?dir) }
  UNION
  { ?n ?k :${safeNode} ~ ?edge {| af:confidence ?conf |} BIND("in" AS ?dir) }
  ${hide(review, '?edge', '?n')}
  OPTIONAL { ?edge af:impact ?impact }
  OPTIONAL { ?n schema:name|schema:roleName ?nm }
  BIND(COALESCE(?nm, STR(?n)) AS ?other)
  BIND(STRAFTER(STR(?k), "#") AS ?kind)
}
ORDER BY DESC(?conf) ?kind LIMIT 20`;
    },

    // T3: roles timeline for the configured subject.
    roles: ({ review } = {}) => `SELECT ?role ?org ?start ?end ?conf ?e
WHERE {
  :${subject} af:heldRole ?r ~ ?e {| af:confidence ?conf |} .
  ?r schema:roleName ?role .
  ${hide(review, '?e', '?r')}
  OPTIONAL { ?r af:atOrganization ?o ~ ?eo . ?o schema:name ?org . ${hide(review, '?eo', '?o')} }
  OPTIONAL { ?e af:validFrom ?vf } OPTIONAL { ?e af:validUntil ?vu }
  OPTIONAL { ?r schema:startDate ?ns } OPTIONAL { ?r schema:endDate ?ne }
  BIND(COALESCE(?vf, ?ns) AS ?start)
  BIND(COALESCE(?vu, ?ne) AS ?end)
}
ORDER BY DESC(COALESCE(?end, ?start, "9999"))`,

    // T4: tools ranked by project usage.
    tools: ({ review } = {}) => `SELECT ?tool (COUNT(DISTINCT ?p) AS ?projects) (GROUP_CONCAT(DISTINCT ?pname; separator=", ") AS ?usedIn)
WHERE { ?p af:builtWith ?t ~ ?e . ?t schema:name ?tool . ?p schema:name ?pname . ${hide(review, '?e', '?p', '?t')} }
GROUP BY ?tool ORDER BY DESC(?projects) ?tool LIMIT 12`,

    // T5: what led to or unblocked a node.
    causes: ({ node, review }) => {
      const safeNode = assertLocalName(node, 'node');
      return `SELECT ?cause ?type ?kind ?conf ?impact ?e ?to
WHERE {
  VALUES ?k { af:ledTo af:unblocked }
  ?c ?k :${safeNode} ~ ?e {| af:confidence ?conf ; af:impact ?impact |} .
  ?c a ?t ; schema:name ?cause .
  :${safeNode} schema:name ?to .
  ${hide(review, '?e', '?c')}
  BIND(STRAFTER(STR(?t), "#") AS ?type) BIND(STRAFTER(STR(?k), "#") AS ?kind)
}
ORDER BY DESC(?conf)`;
    },

    // T6: projects led, envisioned, or owned.
    drove: ({ review } = {}) => `SELECT ?who ?kind ?what ?conf ?impact ?dayJob
WHERE {
  VALUES ?k { af:led af:envisioned af:owned }
  ?s ?k ?o ~ ?e {| af:confidence ?conf ; af:impact ?impact |} .
  ?o a af:Project .
  ${hide(review, '?e', '?o')}
  ?s schema:name|schema:roleName ?who . ?o schema:name ?what .
  OPTIONAL { ?o af:dayJob ?dj } BIND(COALESCE(?dj, false) AS ?dayJob)
  BIND(STRAFTER(STR(?k), "#") AS ?kind)
}
ORDER BY DESC(?conf) ?what`,

    // T7: open Todo gaps attached to queried nodes/skills.
    gaps: ({ skills }) => `SELECT ?for ?question
WHERE { VALUES ?n { ${iris(skills)} } ?t a af:Todo ; af:todoFor ?n ; af:question ?question . ?n schema:name ?for }`,

    // T9: active interests / questions explored by cited examples (requires af:impact so structural subject links stay for Graph View).
    interests: ({ review } = {}) => `SELECT ?edge ?from ?kind ?to ?conf ?impact (GROUP_CONCAT(DISTINCT STR(?page); separator=" ") AS ?pages)
WHERE {
  ?edge rdf:reifies <<( ?s af:explores ?o )>> ; af:impact ?impact ; af:confidence ?conf .
  ?o a af:Interest .
  ${hide(review, '?edge', '?s', '?o')}
  ${label('?s', '?from')} ${label('?o', '?to')}
  ${pages('?o', '?pageO')}
  ${pages('?s', '?pageS')}
  BIND(COALESCE(?pageO, ?pageS) AS ?page)
  BIND("explores" AS ?kind)
}
GROUP BY ?edge ?from ?kind ?to ?conf ?impact
ORDER BY DESC(?conf) ?from LIMIT 30`,

    // T8: timeline slice for a specific year with explicit unknown-date handling.
    in_year: ({ year, review } = {}) => {
      const safeYear = assertYear(year);
      const currentYear = new Date().getUTCFullYear();
      return `SELECT ?from ?kind ?to ?validFrom ?validUntil ?status
WHERE {
  VALUES ?k { af:heldRole af:atOrganization af:led af:envisioned af:owned af:contributedTo }
  ?s ?k ?o ~ ?e {| af:confidence ?conf |} .
  ${hide(review, '?e', '?s', '?o')}
  ${label('?s', '?from')} ${label('?o', '?to')}
  OPTIONAL { ?e af:validFrom ?validFrom }
  OPTIONAL { ?e af:validUntil ?validUntil }
  BIND(${safeYear} AS ?y)
  BIND(IF(BOUND(?validFrom), xsd:integer(SUBSTR(STR(?validFrom), 1, 4)), 0) AS ?fromY)
  BIND(IF(BOUND(?validUntil), xsd:integer(SUBSTR(STR(?validUntil), 1, 4)), 0) AS ?untilY)
  BIND(
    IF(!BOUND(?validFrom) && !BOUND(?validUntil), "dates unknown",
    IF(!BOUND(?validFrom) && BOUND(?validUntil), IF(?y > ?untilY, "out", "dates unknown"),
    IF(BOUND(?validFrom) && !BOUND(?validUntil), IF(?y >= ?fromY && ?y <= ${currentYear}, "in", "out"),
    IF(?y >= ?fromY && ?y <= ?untilY, "in", "out"))))
    AS ?status)
  BIND(STRAFTER(STR(?k), "#") AS ?kind)
  FILTER(?status != "out")
}
ORDER BY ?status DESC(?validFrom) ?kind ?from`;
    },
  };
}

// Read-only guard applied before every SPARQL execution.
export function assertReadOnly(sparql) {
  const body = String(sparql || '').replace(/"[^"]*"/g, '""');
  if (/\b(INSERT|DELETE|LOAD|CLEAR|DROP|CREATE|ADD|MOVE|COPY|SERVICE)\b/i.test(body)) {
    throw new Error('rejected: not read-only');
  }
  if (!/^\s*(PREFIX[^\n]*\n\s*)*(SELECT|ASK|CONSTRUCT|DESCRIBE)\b/i.test(sparql)) {
    throw new Error('rejected: not a query form');
  }
  return sparql;
}
