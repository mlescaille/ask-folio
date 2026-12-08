// Browser WASM entrypoint for ask-folio.
// Runs Oxigraph entirely in the visitor's browser — zero backend, zero API keys, works on GitHub Pages.

import { createAskFolio } from './core/engine.mjs';

let wasmReady;

async function ensureOxigraphBrowser({ oxigraphModule, wasmUrl } = {}) {
  const mod = oxigraphModule || (await import('oxigraph/web.js'));
  if (!wasmReady) {
    wasmReady = typeof mod.default === 'function'
      ? mod.default(wasmUrl ? { module_or_path: wasmUrl } : undefined)
      : Promise.resolve();
  }
  await wasmReady;
  return mod.Store;
}

async function fetchText(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`ask-folio failed to load ${url} (HTTP ${res.status})`);
  return res.text();
}

export async function loadBrowserAskFolio({
  graphUrl,
  ontologyUrl,
  configUrl,
  config: inlineConfig,
  graphTtl,
  ontologyTtl,
  oxigraphModule,
  wasmUrl,
} = {}) {
  const [Store, loadedConfig, loadedOntology, loadedGraph] = await Promise.all([
    ensureOxigraphBrowser({ oxigraphModule, wasmUrl }),
    configUrl ? fetchText(configUrl).then((txt) => JSON.parse(txt)) : Promise.resolve(inlineConfig || {}),
    ontologyTtl ? Promise.resolve(ontologyTtl) : fetchText(ontologyUrl),
    graphTtl ? Promise.resolve(graphTtl) : fetchText(graphUrl),
  ]);

  return createAskFolio({
    Store,
    ontologyTtl: loadedOntology,
    graphTtl: loadedGraph,
    config: { ...loadedConfig, ...(inlineConfig || {}) },
  });
}

export { createAskFolio, recoveryStarters, searchSummary } from './core/engine.mjs';
