// Data-driven closed-catalog router.
// Derives matchable routes from the loaded graph (skills, projects, aliases)
// plus optional explicit routes in ask-folio.config.json.
// Visitor text never reaches SPARQL — it only selects a template ID and closed IRI slots.

function normalizeText(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function phraseRegex(phrase) {
  const clean = normalizeText(phrase);
  if (!clean || clean.length < 3) return null;
  return new RegExp(`\\b${escapeRegex(clean)}\\b`);
}

function compileConfigRoute(entry) {
  let matcher = null;
  if (typeof entry.test === 'function') {
    matcher = entry.test;
  } else if (entry.pattern) {
    const rx = new RegExp(entry.pattern, 'i');
    matcher = (q) => rx.test(q);
  } else if (Array.isArray(entry.keywords) && entry.keywords.length) {
    const rxs = entry.keywords.map(phraseRegex).filter(Boolean);
    matcher = (q) => rxs.some((rx) => rx.test(q));
  }
  if (!matcher) return null;
  return {
    test: matcher,
    template: entry.template,
    slots: entry.slots || {},
    searched: entry.searched || entry.template,
    gaps: entry.gaps,
  };
}

export function createRouter({ config, skills = [], projects = [], interests = [] }) {
  const explicitRoutes = (config.routes || []).map(compileConfigRoute).filter(Boolean);

  // Auto-generated project routes:
  // 1) "what led to <project>" -> causes
  // 2) direct mention of <project> name or alias -> neighbors
  const causeRoutes = [];
  const projectRoutes = [];
  for (const proj of projects) {
    const names = [proj.name, ...(proj.aliases || [])].filter(Boolean);
    const cleanNames = names.map(normalizeText).filter((n) => n.length >= 3);
    if (!cleanNames.length) continue;

    const causeRxs = cleanNames.map((n) => new RegExp(`\\b(?:led to|caused|behind|inspired|unblocked)\\s+(?:the\\s+)?${escapeRegex(n)}\\b`));
    causeRoutes.push({
      test: (q) => causeRxs.some((rx) => rx.test(q)),
      template: 'causes',
      slots: { node: proj.id },
      searched: `what led to ${proj.name}`,
    });

    const nameRxs = cleanNames.map(phraseRegex).filter(Boolean);
    projectRoutes.push({
      test: (q) => nameRxs.some((rx) => rx.test(q)),
      template: 'neighbors',
      slots: { node: proj.id },
      searched: `one hop from ${proj.name}`,
    });
  }

  // Auto-generated skill routes from af:Skill schema:name + af:alias.
  // Collect all matching skills so compound questions match multiple skills cleanly.
  const skillMatchers = skills
    .map((skill) => {
      const terms = [skill.name, ...(skill.aliases || [])]
        .map(phraseRegex)
        .filter(Boolean);
      return terms.length ? { skill, terms } : null;
    })
    .filter(Boolean);

  const builtinRoutes = [
    {
      test: (q) => /\b(worked|work history|roles|employment|career|experience timeline)\b/.test(q),
      template: 'roles',
      slots: {},
      searched: 'roles held',
    },
    {
      test: (q) => /\b(driven|drove|end to end|owned|led projects)\b/.test(q),
      template: 'drove',
      slots: {},
      searched: 'led · envisioned · owned',
    },
    {
      test: (q) => /\b(tools?|stack|technologies|tech stack)\b/.test(q),
      template: 'tools',
      slots: {},
      searched: 'tools, by how many projects use them',
    },
    ...(interests.length ? [{
      test: (q) => /\b(interests?|exploring|explorations?|research questions?|curious about|focused on|focusing on|lately)\b/.test(q),
      template: 'interests',
      slots: {},
      searched: 'interests and active explorations',
    }] : []),
  ];

  return function routeQuestion(question) {
    const text = normalizeText(question);
    if (!text) return { unknown: true };

    // Timeline slice: "what was she/he/they doing in 2020", "in 2020", "work in 2022"
    const yearMatch = /\b(?:doing in|work(?:ed|ing)? in|in)\s+((?:19|20)\d{2})\b/.exec(text);
    if (yearMatch) {
      const year = Number(yearMatch[1]);
      return {
        template: 'in_year',
        slots: { year },
        searched: `year ${year}`,
        year,
      };
    }

    // 1. Explicit config routes take highest priority (lets owners bundle multi-skill topics like "leadership").
    const explicitHit = explicitRoutes.find((entry) => entry.test(text));
    if (explicitHit) {
      return {
        template: explicitHit.template,
        slots: explicitHit.slots,
        searched: explicitHit.searched,
        gaps: explicitHit.gaps,
      };
    }

    // 2. Causal questions about a specific project ("what led to Lore?").
    const causeHit = causeRoutes.find((entry) => entry.test(text));
    if (causeHit) return { template: causeHit.template, slots: causeHit.slots, searched: causeHit.searched };

    // 3. Direct questions about a specific project.
    const projHit = projectRoutes.find((entry) => entry.test(text));
    if (projHit) return { template: projHit.template, slots: projHit.slots, searched: projHit.searched };

    // 4. Built-in structural queries (roles, drove, tools).
    const builtinHit = builtinRoutes.find((entry) => entry.test(text));
    if (builtinHit) return { template: builtinHit.template, slots: builtinHit.slots, searched: builtinHit.searched };

    // 5. Data-driven skill matches derived from af:Skill names and af:alias keywords.
    const matchedSkills = skillMatchers
      .filter(({ terms }) => terms.some((rx) => rx.test(text)))
      .map(({ skill }) => skill);

    if (matchedSkills.length) {
      const ids = matchedSkills.map((s) => s.id);
      return {
        template: 'skill_evidence',
        slots: { skills: ids },
        searched: `skills: ${matchedSkills.map((s) => s.name.toLowerCase()).join(' · ')}`,
        gaps: ids,
      };
    }

    return { unknown: true };
  };
}
