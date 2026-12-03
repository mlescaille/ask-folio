// Provenance, safety, and starter-gate validator for ask-folio graphs.
// Run in CI, pre-commit hooks, or via `npx ask-folio validate`.

const DATE_FORMATS = /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/;

export function validateFolio(folio, options = {}) {
  const errors = [];
  const warnings = [];
  const { graph, config } = folio;

  // 1. Subject node exists with a name.
  const subjectRows = graph.query(`SELECT ?name WHERE { :${config.subject} schema:name ?name }`);
  if (!subjectRows.length) {
    errors.push(`Subject node :${config.subject} is missing schema:name.`);
  }

  // 2. Every reified edge has af:source and af:confidence.
  const edges = graph.query(`SELECT ?edge ?s ?p ?o ?conf ?review WHERE {
    ?edge rdf:reifies <<( ?s ?p ?o )>> .
    OPTIONAL { ?edge af:confidence ?conf }
    OPTIONAL { ?edge af:review ?review }
  }`);

  const edgeSources = new Map();
  for (const row of graph.query(`SELECT ?edge ?src WHERE { ?edge af:source ?src }`)) {
    const list = edgeSources.get(row.edge) || [];
    list.push(row.src);
    edgeSources.set(row.edge, list);
  }

  for (const edge of edges) {
    const label = graph.edgeLabel(edge.edge);
    const review = edge.review ? edge.review.slice(Math.max(edge.review.lastIndexOf('#'), edge.review.lastIndexOf('/')) + 1) : '';
    const isUnapproved = review === 'Unapproved';
    const sources = edgeSources.get(edge.edge) || [];

    if (!sources.length) {
      errors.push(`Edge ${label} is missing af:source.`);
    }
    if (!isUnapproved && sources.some((s) => s.endsWith('#PrivateNotes') || s.endsWith('/PrivateNotes'))) {
      errors.push(`Public edge ${label} cites af:PrivateNotes (must be marked af:Unapproved or given a real source).`);
    }
    if (edge.conf === '') {
      errors.push(`Edge ${label} is missing af:confidence.`);
    } else {
      const c = Number(edge.conf);
      if (!Number.isFinite(c) || c < 0 || c > 1) {
        errors.push(`Edge ${label} has invalid af:confidence "${edge.conf}" (must be 0..1).`);
      } else if (!isUnapproved && c < 0.7) {
        errors.push(`Public edge ${label} has af:confidence ${c} < 0.7 (assert an af:Todo instead, or mark af:Unapproved).`);
      }
    }
    if (!review) {
      warnings.push(`Edge ${label} has no af:review state (expected af:Draft, af:Confirmed, af:Approved, or af:Unapproved).`);
    }
  }

  // 3. Valid-time precision checks.
  const validDates = graph.query(`SELECT DISTINCT ?edge ?from ?until WHERE {
    ?edge af:validFrom|af:validUntil ?any .
    OPTIONAL { ?edge af:validFrom ?from }
    OPTIONAL { ?edge af:validUntil ?until }
  }`);
  for (const row of validDates) {
    const label = graph.edgeLabel(row.edge);
    if (row.from && !DATE_FORMATS.test(row.from)) {
      errors.push(`Edge ${label} has non-ISO af:validFrom "${row.from}".`);
    }
    if (row.until && !DATE_FORMATS.test(row.until)) {
      errors.push(`Edge ${label} has non-ISO af:validUntil "${row.until}".`);
    }
    if (row.from && row.until && row.from > row.until) {
      errors.push(`Edge ${label} has af:validFrom (${row.from}) after af:validUntil (${row.until}).`);
    }
  }

  // 4. Unapproved nodes never appear in the public Graph Explorer projection.
  const unapprovedNodes = new Set(
    graph.query(`SELECT ?s WHERE { ?s af:review af:Unapproved }`).map((r) => r.s),
  );
  const publicProj = folio.publicGraph();
  for (const node of publicProj.nodes) {
    const full = `${config.baseIri}${node.id}`;
    if (unapprovedNodes.has(full)) {
      errors.push(`Unapproved node ${node.id} leaked into publicGraph().`);
    }
  }

  // 5. Starter gate audit.
  const starterResults = folio.auditStarters(options.starters);
  for (const row of starterResults) {
    if (!row.pass) {
      errors.push(`Starter "${row.question}" failed gate: ${row.failures.join('; ')}.`);
    }
  }

  // 6. Open todos count (informational).
  const todos = graph.query(`SELECT ?t ?q WHERE { ?t a af:Todo ; af:question ?q }`);

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    stats: {
      reifiedEdges: edges.length,
      confirmedEntities: publicProj.entityCount,
      confirmedEdges: publicProj.edgeCount,
      openTodos: todos.length,
      startersPassed: starterResults.filter((r) => r.pass).length,
      startersTotal: starterResults.length,
    },
    starters: starterResults,
    todos,
  };
}
