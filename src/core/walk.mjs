// Deterministic one-hop graph walker.
// Turns SPARQL template rows into numbered slips, grounded prose, explicit gaps, and a cited Files panel.

const KIND_LABEL = {
  heldRole: 'role',
  atOrganization: 'worked at',
  led: 'led',
  envisioned: 'envisioned',
  owned: 'owned',
  contributedTo: 'contributed to',
  ledTo: 'led to',
  unblocked: 'unblocked',
  documentedIn: 'wrote about',
  builtWith: 'built with',
  hasRepo: 'repository',
  held: 'role',
  explores: 'explores',
};

export function humanKind(kind) {
  if (!kind) return '';
  return KIND_LABEL[kind] || kind.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
}

function shownConfidence(value) {
  if (value == null || value === '') return '';
  const number = Number(value);
  if (!Number.isFinite(number) || number === 1) return '';
  return String(value);
}

function splitTitledRole(name) {
  const match = /^(Co-founder|Founder(?:\s+and\s+host)?|Volunteer\s+\w+|Advisor|Organizer),\s+(.+)$/i.exec(name || '');
  if (!match) return null;
  return { relation: match[1].toLowerCase(), entity: match[2] };
}

function dateNum(value) {
  if (!value) return null;
  const [year, month] = String(value).split('-');
  const y = Number(year);
  if (!Number.isFinite(y)) return null;
  return y * 100 + (month ? Number(month) : 0);
}

function badgeFor(steps) {
  return steps.some((step) => step.confirmed) ? 'confirmed' : 'draft';
}

function roleWhen(step) {
  if (step.gap || (!step.start && !step.end)) return 'dates not written up yet';
  if (step.current) return `since ${step.start}`;
  if (step.start && !step.end) return `from ${step.start}, end not written up yet`;
  if (step.start && step.end) return `${step.start} – ${step.end}`;
  return '';
}

function roleProse(step) {
  const titled = splitTitledRole(step.from);
  const when = roleWhen(step);
  if (titled) {
    const cap = `${titled.relation.charAt(0).toUpperCase()}${titled.relation.slice(1)}`;
    return when ? `${cap}, ${titled.entity}, ${when}.` : `${cap}, ${titled.entity}.`;
  }
  const place = step.to && !step.from.toLowerCase().includes(step.to.toLowerCase().slice(0, 16))
    ? ` at ${step.to}`
    : '';
  if (step.gap) return `${step.from}${place}. Dates not written up yet.`;
  if (step.current) return `${step.from}${place}, since ${step.start}. Current title.`;
  if (step.start && !step.end) return `${step.from}${place}, from ${step.start}. End date not written up yet.`;
  if (step.start && step.end) return `${step.from}${place}, ${step.start} – ${step.end}.`;
  return `${step.from}${place}.`;
}

function roleCard(step) {
  const titled = splitTitledRole(step.from);
  const title = titled ? titled.entity : step.from;
  const relation = titled ? titled.relation : 'role';
  const orgRepeats = titled && step.to && step.to.toLowerCase().includes(titled.entity.toLowerCase().slice(0, 16));
  const detail = titled ? '' : (step.to || '');
  return {
    n: step.n,
    title,
    relations: [relation],
    badge: step.confirmed ? 'confirmed' : 'draft',
    detail: orgRepeats ? '' : detail,
    when: roleWhen(step),
    confidence: shownConfidence(step.conf),
    pages: step.pages,
    sources: step.sources,
    gap: step.gap,
    prose: roleProse(step),
  };
}

function yearCards(steps) {
  const groups = new Map();
  const order = [];
  for (const step of steps.filter((item) => item.status === 'in')) {
    const key = step.kind === 'heldRole' ? step.to : step.kind === 'atOrganization' ? step.from : `${step.from}|${step.to}`;
    if (!groups.has(key)) {
      groups.set(key, []);
      order.push(key);
    }
    groups.get(key).push(step);
  }
  return order.map((key, index) => {
    const group = groups.get(key);
    const org = group.find((step) => step.kind === 'atOrganization');
    const held = group.find((step) => step.kind === 'heldRole');
    const sample = org || held || group[0];
    const roleName = held ? held.to : (org ? org.from : (sample.to || sample.from));
    const orgName = org ? org.to : '';
    const orgAdds = orgName && !roleName.toLowerCase().includes(orgName.toLowerCase().slice(0, 18));
    const when = sample.end ? `${sample.start} – ${sample.end}` : (sample.start ? `from ${sample.start}, end not written up yet` : '');
    const relations = [];
    if (held) relations.push('role');
    if (org) relations.push('worked at');
    for (const step of group) {
      const label = humanKind(step.kind);
      if (label && !relations.includes(label)) relations.push(label);
    }
    const prose = orgAdds
      ? `${roleName} at ${orgName}${when ? `, ${when}` : ''}.`
      : `${roleName}${when ? `, ${when}` : ''}.`;
    return {
      n: index + 1,
      title: roleName,
      relations,
      badge: badgeFor(group),
      detail: orgAdds ? orgName : '',
      when,
      confidence: '',
      pages: [],
      sources: [],
      gap: false,
      prose,
    };
  });
}

function evidenceCards(steps) {
  const groups = new Map();
  const order = [];
  for (const step of steps) {
    const key = (step.to || step.from || step.edge || String(step.n)).toLowerCase();
    if (!groups.has(key)) {
      groups.set(key, []);
      order.push(key);
    }
    groups.get(key).push(step);
  }
  return order.map((key, index) => {
    const group = groups.get(key);
    const relations = [];
    const pages = [];
    const sources = [];
    const froms = [];
    for (const step of group) {
      const label = humanKind(step.kind);
      if (label && !relations.includes(label)) relations.push(label);
      for (const page of step.pages) if (!pages.includes(page)) pages.push(page);
      for (const source of step.sources) if (!sources.includes(source)) sources.push(source);
      if (step.from && !froms.includes(step.from)) froms.push(step.from);
    }
    const shortFroms = froms.filter((name) => name.length <= 40 || group.some((step) => step.kind === 'explores'));
    const confidences = group.map((step) => shownConfidence(step.conf)).filter(Boolean);
    return {
      n: index + 1,
      title: group[0].to || group[0].from,
      relations,
      badge: badgeFor(group),
      detail: shortFroms.join(' · '),
      when: '',
      confidence: confidences[0] || '',
      pages,
      sources,
      gap: group.every((step) => step.gap),
    };
  });
}

function causeCards(steps) {
  return steps.map((step, index) => ({
    n: index + 1,
    title: step.from || step.to,
    relations: [humanKind(step.kind)].filter(Boolean),
    badge: step.confirmed ? 'confirmed' : 'draft',
    detail: step.to && step.to !== step.from ? step.to : '',
    when: '',
    confidence: shownConfidence(step.conf),
    pages: step.pages,
    sources: step.sources,
    gap: step.gap,
  }));
}

function cardsFor(route, steps) {
  if (route.template === 'roles') return steps.map(roleCard);
  if (route.template === 'in_year') return yearCards(steps);
  if (route.template === 'causes') return causeCards(steps);
  return evidenceCards(steps);
}

function paragraphsByTarget(steps) {
  const seen = new Set();
  const paragraphs = [];
  for (const step of steps) {
    const key = (step.to || step.from || '').toLowerCase();
    if (!step.impact || seen.has(key)) continue;
    seen.add(key);
    paragraphs.push(step.impact);
  }
  return paragraphs;
}

function paragraphsFor(route, steps, cards, rows) {
  if (route.template === 'roles') return cards.map((card) => card.prose);
  if (route.template === 'in_year') {
    if (!cards.length) return [`Nothing dated falls in ${route.year}.`];
    return cards.map((card) => card.prose);
  }
  if (route.template === 'tools') {
    return rows.map((row) => `${row.tool}, used in ${row.projects} project${row.projects === '1' ? '' : 's'}: ${row.usedIn}.`);
  }
  if (route.template === 'causes') {
    return steps.map((step) => step.impact).filter(Boolean);
  }
  return paragraphsByTarget(steps);
}

function gapNote(route, steps, gapRows, rows) {
  if (route.template === 'in_year') {
    const unknown = rows.filter((row) => row.status === 'dates unknown').length;
    const inside = rows.filter((row) => row.status === 'in').length;
    if (!inside) return `Not written up yet for ${route.year}. ${unknown} dates not written up.`;
    if (unknown) return `${unknown} dates not written up.`;
    return '';
  }
  const missing = steps.filter((step) => step.gap);
  if (route.template === 'roles' && missing.length) {
    return `Not written up yet: dates for ${missing.map((step) => step.from).join('; ')}.`;
  }
  if (missing.length && route.template === 'skill_evidence') {
    const names = [...new Set(missing.map((step) => step.to).filter(Boolean))];
    return `Not written up yet in a first-person page: ${names.join('; ')}.`;
  }
  if (route.template === 'neighbors' && steps.some((step) => step.kind === 'documentedIn' && step.to.includes('/'))) {
    return 'Not written up yet in a first-person page. The public note is the repository README.';
  }
  if (gapRows.length && steps.every((step) => step.pages.length === 0)) {
    return 'Not written up yet.';
  }
  return '';
}

export function createWalker({ graph, routeQuestion }) {
  function pagesOf(row) {
    return (row.pages || '').split(/\s+/).map((u) => graph.pagePath(u)).filter(Boolean);
  }

  function fileSlug(url) {
    const path = graph.pagePath(url);
    const parts = path.split('/').filter(Boolean);
    return parts.at(-1) ? `${parts.at(-1)}.md` : path;
  }

  function stepReview(edgeIri, objectName, roleName) {
    const edgeState = edgeIri ? graph.reviewByIri().get(edgeIri) : graph.roleEdgeReview().get(roleName);
    const objectState = graph.reviewByName().get(objectName);
    return {
      confirmed: edgeState === 'Confirmed' || edgeState === 'Approved',
      draft: edgeState === 'Draft' || (edgeState !== 'Confirmed' && edgeState !== 'Approved' && objectState === 'Draft'),
      objectDraft: objectState === 'Draft',
    };
  }

  function stepsFor(route, rows) {
    if (route.template === 'in_year') {
      const known = rows.filter((row) => row.status === 'in');
      const unknown = rows.filter((row) => row.status === 'dates unknown');
      const roles = graph.roleEdgeReview();
      const orgs = graph.orgEdgeReview();
      const names = graph.reviewByName();
      return [...known, ...unknown].map((row, index) => {
        const edgeState = row.kind === 'heldRole'
          ? roles.get(row.to)
          : row.kind === 'atOrganization'
            ? orgs.get(row.from)
            : '';
        return {
          n: index + 1,
          from: row.from,
          kind: row.kind,
          to: row.to,
          conf: '',
          impact: '',
          pages: [],
          sources: [],
          edge: '',
          status: row.status,
          start: row.validFrom,
          end: row.validUntil,
          confirmed: edgeState === 'Confirmed' || edgeState === 'Approved',
          draft: row.status === 'dates unknown' || edgeState === 'Draft',
          objectDraft: names.get(row.to) === 'Draft',
          gap: row.status !== 'in',
        };
      });
    }

    if (route.template === 'roles') {
      const title = graph.currentTitle();
      const roleEdgeIris = rows.map((row) => row.e).filter(Boolean);
      const roleSources = graph.sourcesFor(roleEdgeIris);
      const built = rows.map((row, index) => {
        const review = stepReview(row.e || '', row.org, row.role);
        const open = Boolean(row.start) && !row.end;
        const current = open && row.role === title;
        const httpSources = roleSources.get(row.e) ?? [];
        const rolePages = httpSources.map((u) => graph.pagePath(u)).filter((url) => url.startsWith('/'));
        return {
          n: index + 1,
          from: row.role,
          kind: 'held',
          to: row.org || '',
          conf: row.conf,
          impact: '',
          pages: rolePages,
          sources: httpSources,
          edge: graph.edgeLabel(row.e || ''),
          status: !row.start && !row.end ? 'dates unknown' : (current ? 'current' : ''),
          start: row.start,
          end: row.end,
          confirmed: review.confirmed,
          draft: !review.confirmed,
          objectDraft: review.objectDraft,
          gap: !row.start && !row.end,
          current,
        };
      });
      built.sort((a, b) => {
        const rank = (step) => {
          if (!step.start && !step.end) return [-1, 0];
          if (step.current) return [1_000_000, dateNum(step.start) || 0];
          return [dateNum(step.end) ?? dateNum(step.start) ?? 0, dateNum(step.start) || 0];
        };
        const [a0, a1] = rank(a);
        const [b0, b1] = rank(b);
        return b0 - a0 || b1 - a1;
      });
      return built.map((step, index) => ({ ...step, n: index + 1 }));
    }

    const edgeOf = (row) => row.edge || row.e || '';
    const edgeIris = rows.map(edgeOf).filter(Boolean);
    const sources = graph.sourcesFor(edgeIris);

    return rows.map((row, index) => {
      const edgeIri = edgeOf(row);
      const labelTo = row.to || row.what || row.other || row.cause || row.tool || '';
      const review = stepReview(edgeIri, labelTo, '');
      const httpSources = sources.get(edgeIri) ?? [];
      let pages = pagesOf(row);
      if (route.template === 'causes' && pages.length === 0) {
        pages = httpSources.map((u) => graph.pagePath(u)).filter((url) => url.startsWith('/'));
      }
      const noPage = route.template === 'skill_evidence' && pages.length === 0 && httpSources.length === 0;
      return {
        n: index + 1,
        from: row.from || row.who || row.cause || '',
        kind: row.kind || (row.tool ? 'builtWith' : ''),
        to: labelTo,
        conf: row.conf || '',
        impact: row.impact || '',
        pages,
        sources: httpSources,
        edge: graph.edgeLabel(edgeIri),
        status: '',
        start: row.start || '',
        end: row.end || '',
        projects: row.projects || '',
        usedIn: row.usedIn || '',
        confirmed: review.confirmed,
        draft: review.draft && !review.confirmed,
        objectDraft: review.objectDraft && review.confirmed,
        gap: noPage,
      };
    });
  }

  function filePanel(steps) {
    const { pages, repos } = graph.catalogFiles();
    const hops = new Map();
    steps.forEach((step) => {
      for (const page of step.pages) if (!hops.has(page)) hops.set(page, step.n);
      for (const source of step.sources) if (!hops.has(source)) hops.set(source, step.n);
    });
    const pageRows = pages.map((page) => ({
      name: fileSlug(page.url),
      kind: 'page',
      url: page.url,
      hop: hops.get(page.url) ?? hops.get(graph.pagePath(page.url)) ?? null,
      gap: false,
    }));
    const repoRows = repos.map((repo) => {
      const hop = hops.get(repo.url) ?? null;
      const citedWithoutPage = steps.some((step) => step.gap && step.sources.includes(repo.url));
      return {
        name: `${repo.name} / README`,
        kind: 'repo',
        url: repo.url,
        hop,
        gap: Boolean(hop && citedWithoutPage),
      };
    });
    return { pages: pageRows, repos: repoRows };
  }

  return function answerQuestion(question) {
    const route = routeQuestion(question);
    if (route.unknown) {
      return {
        question,
        unknown: true,
        template: null,
        searched: 'the public graph',
        ms: 0,
        steps: [],
        cards: [],
        paragraphs: [],
        gap: "Not written up yet. The public pages don't cover that question.",
        files: filePanel([]),
        counts: { edges: 0, pages: 0, gaps: 1 },
      };
    }

    const { rows, ms } = graph.runTemplate(route.template, route.slots);
    const gapRows = route.gaps ? graph.runTemplate('gaps', { skills: route.gaps }).rows : [];
    const steps = stepsFor(route, rows);
    const cards = cardsFor(route, steps);
    const paragraphs = paragraphsFor(route, steps, cards, rows);
    const gap = gapNote(route, steps, gapRows, rows);
    return {
      question,
      unknown: false,
      template: route.template,
      searched: route.searched,
      year: route.year ?? null,
      ms,
      steps,
      cards,
      paragraphs,
      gap,
      files: filePanel(steps),
      counts: {
        edges: steps.length,
        pages: new Set(steps.flatMap((step) => step.pages)).size,
        gaps: steps.filter((step) => step.gap).length + (gap ? 1 : 0),
      },
    };
  };
}
