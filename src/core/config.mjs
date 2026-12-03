// Configuration normalization for ask-folio.
// Keeps person/site identity cleanly separated from the graph engine.

export const DEFAULT_CONFIG = {
  subject: 'me',
  baseIri: 'https://example.com/kg/',
  ontologyIri: 'https://ask-folio.dev/ns#',
  siteUrl: 'https://example.com',
  title: 'Ask — Interviewable Resume',
  windowTitle: 'ASK — INTERVIEWABLE RESUME',
  badge: 'oxigraph · one hop',
  pronouns: {
    subject: 'they',
    possessive: 'their',
    verbHave: 'have',
    verbDo: 'do',
    verbBePast: 'were',
  },
  starters: [],
  routes: [],
  redactDescriptionPatterns: [
    'resume',
    'confirmation',
    'not published',
    'sign-off',
    'disagree',
    'local source',
  ],
};

function ensureTrailingSlash(url) {
  return url.endsWith('/') ? url : `${url}/`;
}

function ensureOntologyDelimiter(iri) {
  return iri.endsWith('#') || iri.endsWith('/') ? iri : `${iri}#`;
}

export function normalizeConfig(raw = {}) {
  const siteUrl = String(raw.siteUrl || DEFAULT_CONFIG.siteUrl).replace(/\/+$/, '');
  const baseIri = ensureTrailingSlash(raw.baseIri || `${siteUrl}/kg/`);
  const ontologyIri = ensureOntologyDelimiter(raw.ontologyIri || DEFAULT_CONFIG.ontologyIri);
  const subject = String(raw.subject || DEFAULT_CONFIG.subject).replace(/^:/, '');

  let siteHosts = [];
  try {
    const parsed = new URL(siteUrl);
    const bare = parsed.hostname.replace(/^www\./, '');
    siteHosts = [...new Set([parsed.hostname, bare, `www.${bare}`])];
  } catch {
    siteHosts = [];
  }

  return {
    ...DEFAULT_CONFIG,
    ...raw,
    subject,
    siteUrl,
    siteHosts,
    baseIri,
    edgeBaseIri: `${baseIri}edge/`,
    ontologyIri,
    pronouns: {
      ...DEFAULT_CONFIG.pronouns,
      ...(raw.pronouns || {}),
    },
    starters: Array.isArray(raw.starters) ? raw.starters.filter(Boolean) : [],
    routes: Array.isArray(raw.routes) ? raw.routes : [],
    redactDescriptionPatterns: Array.isArray(raw.redactDescriptionPatterns)
      ? raw.redactDescriptionPatterns
      : DEFAULT_CONFIG.redactDescriptionPatterns,
  };
}
