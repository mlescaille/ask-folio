// Optional standard Fetch API server adapter (works in Astro, Vercel, Cloudflare Workers, Node, Bun, Deno).
// Provides POST /api/ask and GET /api/graph with same-origin checks and in-memory rate limiting.

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  });
}

function originAllowed(request, allowedHosts) {
  const origin = request.headers.get('origin');
  if (!origin) return true; // allow curl / server-to-server requests
  try {
    const parsed = new URL(origin);
    if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') return true;
    return allowedHosts.includes(parsed.hostname);
  } catch {
    return false;
  }
}

function createMemoryLimiter({ maxPerWindow = 20, windowMs = 10 * 60 * 1000, maxKeys = 5000 } = {}) {
  const buckets = new Map();
  return function check(key) {
    const now = Date.now();
    if (buckets.size > maxKeys) {
      for (const [k, timestamps] of buckets) {
        const alive = timestamps.filter((ts) => now - ts < windowMs);
        if (alive.length) buckets.set(k, alive);
        else buckets.delete(k);
      }
    }
    const recent = (buckets.get(key) || []).filter((ts) => now - ts < windowMs);
    if (recent.length >= maxPerWindow) {
      buckets.set(key, recent);
      const retryAfter = Math.max(1, Math.ceil((windowMs - (now - recent[0])) / 1000));
      return { ok: false, retryAfter };
    }
    recent.push(now);
    buckets.set(key, recent);
    return { ok: true, retryAfter: 0 };
  };
}

export function createAskFolioHandler(folio, options = {}) {
  const maxChars = options.maxChars ?? 600;
  const allowedHosts = options.allowedHosts ?? folio.config.siteHosts ?? [];
  const checkLimit = createMemoryLimiter({
    maxPerWindow: options.rateLimitMax ?? 20,
    windowMs: options.rateLimitWindowMs ?? 10 * 60 * 1000,
  });

  function clientKey(request) {
    return request.headers.get('cf-connecting-ip')
      || request.headers.get('x-real-ip')
      || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
      || 'anonymous';
  }

  return {
    async handleAsk(request) {
      if (request.method !== 'POST') {
        return jsonResponse({ outcome: 'invalid', gap: 'Send a question with POST.' }, 405, { allow: 'POST' });
      }
      if (!originAllowed(request, allowedHosts)) {
        return jsonResponse({ outcome: 'invalid', gap: 'Request origin is not allowed.' }, 403);
      }
      const gate = checkLimit(clientKey(request));
      if (!gate.ok) {
        return jsonResponse(
          { outcome: 'rate_limited', gap: "That's enough questions for the moment.", steps: [], cards: [], paragraphs: [] },
          429,
          { 'retry-after': String(gate.retryAfter) },
        );
      }

      let question = '';
      try {
        const raw = await request.text();
        if (raw.length > 4000) {
          return jsonResponse({ outcome: 'invalid', gap: `Keep the question under ${maxChars} characters.` }, 400);
        }
        if (!raw.trim()) {
          return jsonResponse({ outcome: 'invalid', gap: 'Ask a question first.' }, 400);
        }
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || typeof parsed.question !== 'string') {
          return jsonResponse({ outcome: 'invalid', gap: 'Send a JSON object with a string question field.' }, 400);
        }
        question = parsed.question.replace(/\s+/g, ' ').trim();
      } catch {
        return jsonResponse({ outcome: 'invalid', gap: 'Malformed JSON request body.' }, 400);
      }

      if (!question || question.length > maxChars) {
        return jsonResponse(
          { outcome: 'invalid', gap: question ? `Keep the question under ${maxChars} characters.` : 'Ask a question first.' },
          400,
        );
      }

      try {
        const result = folio.answerQuestion(question);
        return jsonResponse(result, 200);
      } catch {
        return jsonResponse({ outcome: 'error', gap: 'The walk did not finish. Nothing was invented.' }, 502);
      }
    },

    async handleGraph(request) {
      if (request.method !== 'GET') {
        return jsonResponse({ error: 'Use GET for graph explorer data.' }, 405, { allow: 'GET' });
      }
      if (!originAllowed(request, allowedHosts)) {
        return jsonResponse({ error: 'Request origin is not allowed.' }, 403);
      }
      return jsonResponse(folio.publicGraph(), 200);
    },
  };
}
