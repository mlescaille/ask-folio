// Node.js entrypoint for ask-folio.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from 'oxigraph';
import { createAskFolio } from './core/engine.mjs';

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_ONTOLOGY_PATH = join(pkgRoot, 'ontology', 'ontology.ttl');

export function readDefaultOntology() {
  return readFileSync(DEFAULT_ONTOLOGY_PATH, 'utf8');
}

export function loadAskFolioFromConfig(configPath) {
  const absConfig = resolve(configPath);
  const baseDir = dirname(absConfig);
  const rawConfig = JSON.parse(readFileSync(absConfig, 'utf8'));

  const ontologyPath = rawConfig.ontologyPath
    ? resolve(baseDir, rawConfig.ontologyPath)
    : DEFAULT_ONTOLOGY_PATH;
  const graphPath = resolve(baseDir, rawConfig.graphPath || 'graph/public.ttl');

  const ontologyTtl = readFileSync(ontologyPath, 'utf8');
  const graphTtl = readFileSync(graphPath, 'utf8');

  return createAskFolio({
    Store,
    ontologyTtl,
    graphTtl,
    config: rawConfig,
  });
}

export function createNodeAskFolio({ ontologyTtl, graphTtl, config = {} }) {
  return createAskFolio({
    Store,
    ontologyTtl: ontologyTtl ?? readDefaultOntology(),
    graphTtl,
    config,
  });
}

export { createAskFolio, recoveryStarters, searchSummary } from './core/engine.mjs';
export {
  emptySyncLedger,
  fetchPublicGithubRepos,
  findNewContent,
  hashContent,
  ignoreSource,
  parseFrontmatter,
  readSyncLedger,
  renderTurtleStubs,
  runDoctor,
  syncLedgerFromGraph,
  writeSyncLedger,
} from './core/sync.mjs';
