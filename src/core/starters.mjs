// Build-time evidence gate for suggested starter questions.
// A starter chip is only offerable when the public graph backs it with cited, confirmed evidence.

export function cardHasPublicLink(card, isCitedUrl) {
  const pages = Array.isArray(card?.pages) ? card.pages : [];
  const sources = Array.isArray(card?.sources) ? card.sources : [];
  const pageOk = pages.some((url) => typeof url === 'string' && url.startsWith('/') && !url.startsWith('//'));
  const sourceOk = sources.some((url) => isCitedUrl(url));
  return pageOk || sourceOk;
}

export function gateAnswer(answer, isCitedUrl, options = {}) {
  const minCards = options.minCards ?? 2;
  const minConfirmed = options.minConfirmed ?? 1;
  const minLinks = options.minLinks ?? 1;

  const cards = Array.isArray(answer?.cards) ? answer.cards : [];
  const steps = Array.isArray(answer?.steps) ? answer.steps : [];
  const confirmed = cards.filter((card) => card?.badge === 'confirmed').length;
  const links = cards.filter((card) => cardHasPublicLink(card, isCitedUrl)).length;
  const mirrored = steps.filter((step) => step && String(step.from || '') === String(step.to || '')).length;

  const failures = [];
  if (answer?.unknown) failures.push('question did not match any public path');
  if (cards.length < minCards) failures.push(`fewer than ${minCards} cards (${cards.length})`);
  if (confirmed < minConfirmed) failures.push(`fewer than ${minConfirmed} confirmed card`);
  if (links < minLinks) failures.push(`fewer than ${minLinks} public page or source`);
  if (mirrored) failures.push('a step names the same thing as from and to');

  return {
    question: answer?.question || '',
    template: answer?.template || '',
    cards: cards.length,
    confirmed,
    links,
    mirrored,
    pass: failures.length === 0,
    failures,
  };
}

// Header summary for a walk step; avoids awkward "searched no matching path".
export function searchSummary(answer) {
  const searched = typeof answer?.searched === 'string' ? answer.searched.trim() : '';
  if (answer?.unknown || searched === 'no matching path') return 'searched the public graph';
  if (!searched) return 'walk did not finish';
  return `searched ${searched}`;
}

// Pick up to `limit` starter questions to offer inline after an empty/unknown reply,
// preferring questions the visitor has not already asked in this session.
export function recoveryStarters(starters, askedQuestions = [], limit = 3) {
  const list = Array.isArray(starters)
    ? [...new Set(starters.map((q) => String(q || '').trim()).filter(Boolean))]
    : [];
  if (!list.length || limit <= 0) return [];
  const asked = new Set(
    (Array.isArray(askedQuestions) ? askedQuestions : [])
      .map((item) => String(typeof item === 'string' ? item : item?.question || '').trim().toLowerCase())
      .filter(Boolean),
  );
  const fresh = list.filter((q) => !asked.has(q.toLowerCase()));
  const pool = fresh.length >= limit ? fresh : [...fresh, ...list.filter((q) => !fresh.includes(q))];
  return pool.slice(0, limit);
}
