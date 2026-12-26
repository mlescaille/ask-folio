// Zero-dependency <ask-folio> Web Component.
// Supports both zero-backend WASM mode (GitHub Pages / static hosts) and API mode.

import { loadBrowserAskFolio } from '../browser.mjs';
import { recoveryStarters, searchSummary } from '../core/starters.mjs';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function fetchJsonWithTimeout(url, init = {}, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error('The request timed out. Try again.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`Unexpected non-JSON response (HTTP ${res.status}).`);
  }
  return { res, data };
}

export class AskFolioElement extends HTMLElement {
  constructor() {
    super();
    this.folio = null;
    this.view = 'ask';
    this.lastAnswer = null;
    this.graphData = null;
    this.initialFiles = null;
    this.selectedEntityId = null;
    this.starters = [];
    this.askedQuestions = [];
    this.loading = false;
  }

  async connectedCallback() {
    this.innerHTML = `<div class="af-window"><div class="af-bar"><span class="af-title">Loading graph…</span></div></div>`;
    try {
      await this.initEngine();
      this.render();
    } catch (err) {
      this.innerHTML = `<div class="af-window"><div class="af-thread"><div class="af-gap">Could not load ask-folio: ${escapeHtml(err.message)}</div></div></div>`;
    }
  }

  async initEngine() {
    const mode = this.getAttribute('mode') || 'wasm';
    if (mode === 'wasm') {
      this.folio = await loadBrowserAskFolio({
        graphUrl: this.getAttribute('graph-url') || './graph/public.ttl',
        ontologyUrl: this.getAttribute('ontology-url') || './ontology/ontology.ttl',
        configUrl: this.getAttribute('config-url') || './ask-folio.config.json',
        wasmUrl: this.getAttribute('wasm-url') || undefined,
      });
      this.starters = this.folio.config.starters || [];
      this.graphData = this.folio.publicGraph();
      this.initialFiles = this.folio.answerQuestion('').files;
    } else {
      const startersAttr = this.getAttribute('starters');
      try {
        const parsed = startersAttr ? JSON.parse(startersAttr) : [];
        this.starters = Array.isArray(parsed) ? parsed : [];
      } catch {
        this.starters = [];
      }
    }
  }

  async ask(question) {
    const trimmed = String(question || '').trim();
    if (!trimmed || this.loading) return;
    if (!this.askedQuestions.includes(trimmed)) this.askedQuestions.push(trimmed);
    if (this.folio) {
      this.lastAnswer = this.folio.answerQuestion(trimmed);
    } else {
      this.loading = true;
      this.render();
      try {
        const endpoint = this.getAttribute('ask-endpoint') || '/api/ask';
        const { data } = await fetchJsonWithTimeout(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ question: trimmed }),
        });
        this.lastAnswer = data;
      } catch (err) {
        this.lastAnswer = {
          question: trimmed,
          outcome: 'error',
          gap: err instanceof Error ? err.message : 'The walk did not finish. Nothing was invented.',
          cards: [],
          paragraphs: [],
          counts: { edges: 0, pages: 0 },
        };
      } finally {
        this.loading = false;
      }
    }
    this.view = 'ask';
    this.render();
  }

  async openGraph() {
    if (!this.graphData) {
      try {
        const endpoint = this.getAttribute('graph-endpoint') || '/api/graph';
        const { res, data } = await fetchJsonWithTimeout(endpoint);
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        this.graphData = data;
      } catch {
        this.graphData = { entityCount: 0, edgeCount: 0, nodes: [], edges: [] };
      }
    }
    if (!this.selectedEntityId && this.graphData?.nodes?.length) {
      this.selectedEntityId = this.graphData.nodes[0].id;
    }
    this.view = 'graph';
    this.render();
  }

  render() {
    const title = this.getAttribute('window-title') || this.folio?.config?.windowTitle || 'ASK · INTERVIEWABLE RESUME';
    const badge = this.folio?.config?.badge || 'oxigraph · one hop';

    this.innerHTML = `
      <div class="af-window">
        <div class="af-bar">
          <span class="af-title">${escapeHtml(title)}</span>
          <div class="af-nav">
            <span style="margin-right:10px;opacity:.7">${escapeHtml(badge)}</span>
            <button type="button" data-view="ask" aria-pressed="${this.view === 'ask'}">Ask</button>
            <button type="button" data-view="graph" aria-pressed="${this.view === 'graph'}">Graph</button>
          </div>
        </div>
        ${this.view === 'graph' ? this.renderGraphView() : this.renderAskView()}
      </div>
    `;

    this.querySelector('[data-view="ask"]')?.addEventListener('click', () => {
      this.view = 'ask';
      this.render();
    });
    this.querySelector('[data-view="graph"]')?.addEventListener('click', () => this.openGraph());

    this.querySelectorAll('[data-starter]').forEach((btn) => {
      btn.addEventListener('click', () => this.ask(btn.getAttribute('data-starter')));
    });

    this.querySelector('[data-open-graph]')?.addEventListener('click', () => this.openGraph());

    this.querySelector('.af-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = this.querySelector('.af-form input');
      this.ask(input?.value || '');
    });

    this.querySelectorAll('[data-entity]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedEntityId = btn.getAttribute('data-entity');
        this.render();
      });
    });
  }

  renderAskView() {
    const ans = this.lastAnswer;
    const files = ans?.files || this.initialFiles || { pages: [], repos: [] };

    const recovery = ans && !(ans.cards?.length) && ans.gap
      ? recoveryStarters(this.starters, this.askedQuestions, 3)
      : [];

    const replyHtml = ans
      ? `
        <div class="af-q">${escapeHtml(ans.question)}</div>
        <div class="af-summary">
          <span>${escapeHtml(searchSummary(ans))}</span>
          <span>${ans.counts?.edges ?? 0} edges · ${ans.counts?.pages ?? 0} pages · ${ans.ms ?? 0} ms</span>
        </div>
        ${ans.cards?.length ? `
          <div class="af-slips">
            ${ans.cards.map((c) => `
              <div class="af-slip ${c.badge} ${c.gap ? 'gap' : ''}">
                <div>
                  <strong>${String(c.n).padStart(2, '0')}</strong>
                  <span class="af-badge ${c.badge}">${escapeHtml(c.badge)}</span>
                </div>
                <div style="font-size:11px;color:var(--af-accent);margin-top:3px">${escapeHtml((c.relations || []).join(' · '))}</div>
                <div style="font-weight:700;margin-top:2px">${escapeHtml(c.title)}</div>
                ${c.detail ? `<div style="font-size:11px;color:var(--af-muted)">${escapeHtml(c.detail)}</div>` : ''}
                ${c.when ? `<div style="font-size:11px;color:var(--af-muted)">${escapeHtml(c.when)}</div>` : ''}
              </div>
            `).join('')}
          </div>
        ` : ''}
        ${ans.paragraphs?.length ? `<div class="af-prose">${ans.paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('')}</div>` : ''}
        ${ans.gap ? `<div class="af-gap">${escapeHtml(ans.gap)}</div>` : ''}
        ${recovery.length ? `
          <div class="af-recover" aria-label="Try one of these questions">
            <div class="af-recover-lbl">Try one of these</div>
            <div class="af-recover-chips">
              ${recovery.map((q) => `<button type="button" class="af-recover-chip" data-starter="${escapeHtml(q)}">${escapeHtml(q)}</button>`).join('')}
            </div>
            <button type="button" class="af-recover-graph" data-open-graph>or browse the full graph →</button>
          </div>
        ` : ''}
      `
      : `<p style="color:var(--af-muted)">Ask a question. The walk uses only the public graph, one hop at a time, and says when a page has not been written up yet.</p>`;

    return `
      <div class="af-grid">
        <div class="af-col">
          <div class="af-section-label">Start here</div>
          <div class="af-starters">
            ${this.starters.map((q) => `<button type="button" data-starter="${escapeHtml(q)}">${escapeHtml(q)}</button>`).join('')}
          </div>
        </div>
        <div class="af-col">
          <div class="af-thread">${replyHtml}</div>
          <form class="af-form">
            <input type="text" maxlength="600" placeholder="Ask about experience, projects, or a year…" aria-label="Ask a question" ${this.loading ? 'disabled' : ''} />
            <button type="submit" ${this.loading ? 'disabled' : ''}>${this.loading ? 'Walking…' : 'Ask'}</button>
          </form>
        </div>
        <div class="af-col">
          <div class="af-section-label">Files (${files.pages.length} + ${files.repos.length} repos)</div>
          <div>
            ${[...files.pages, ...files.repos]
              .sort((a, b) => (a.hop ?? 999) - (b.hop ?? 999))
              .map((f) => `
                <a class="af-file ${f.hop ? 'hit' : ''} ${f.gap ? 'gap' : ''}" href="${escapeHtml(f.url)}" target="_blank" rel="noopener">
                  <span>${escapeHtml(f.name)}</span>
                  <span class="af-hop">${f.hop ? `#${f.hop}` : ''}</span>
                </a>
              `).join('')}
          </div>
        </div>
      </div>
    `;
  }

  renderGraphView() {
    const data = this.graphData || { entityCount: 0, edgeCount: 0, nodes: [], edges: [] };
    const selected = data.nodes.find((n) => n.id === this.selectedEntityId) || data.nodes[0];
    const edges = selected ? data.edges.filter((e) => e.from === selected.id || e.to === selected.id) : [];

    return `
      <div class="af-graph">
        <div class="af-col">
          <div class="af-section-label">Confirmed graph (${data.entityCount} entities · ${data.edgeCount} edges)</div>
          <div>
            ${data.nodes.map((n) => `
              <button type="button" class="af-entity-btn ${selected?.id === n.id ? 'active' : ''}" data-entity="${escapeHtml(n.id)}">
                <span>${escapeHtml(n.name)}</span>
                <span style="opacity:.65">${escapeHtml(n.type)}</span>
              </button>
            `).join('')}
          </div>
        </div>
        <div class="af-col" style="padding:18px 22px">
          ${selected ? `
            <div style="font-size:11px;text-transform:uppercase;color:var(--af-gap)">${escapeHtml(selected.type)}</div>
            <h2 style="font:500 22px/1.2 var(--af-font-serif);margin:4px 0 8px">${escapeHtml(selected.name)}</h2>
            ${selected.when ? `<div style="font-size:12px;color:var(--af-muted);margin-bottom:8px">${escapeHtml(selected.when)}</div>` : ''}
            ${selected.description ? `<p class="af-prose" style="margin-top:0">${escapeHtml(selected.description)}</p>` : ''}
            <div class="af-section-label" style="padding-left:0">Connected edges (${edges.length})</div>
            ${edges.map((e) => `
              <div style="padding:8px 0;border-bottom:1px solid var(--af-line)">
                <span style="color:var(--af-gap)">${escapeHtml(e.predicate)}</span>
                <span> ${escapeHtml(e.from === selected.id ? `-> ${e.to}` : `<- ${e.from}`)}</span>
              </div>
            `).join('')}
          ` : '<p>No confirmed entities yet.</p>'}
        </div>
      </div>
    `;
  }
}

if (typeof customElements !== 'undefined' && !customElements.get('ask-folio')) {
  customElements.define('ask-folio', AskFolioElement);
}
