#!/usr/bin/env node
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  fetchPublicGithubRepos,
  findNewContent,
  ignoreSource,
  loadAskFolioFromConfig,
  readSyncLedger,
  runDoctor,
  syncLedgerFromGraph,
  writeSyncLedger,
} from '../src/node.mjs';

const [, , cmd, ...args] = process.argv;

function usage() {
  console.log(`ask-folio — deterministic interviewable resume powered by RDF 1.2 + Oxigraph

Commands:
  ask-folio validate [config.json]                             Parse graph, verify provenance, leaks, and starter gate
  ask-folio ask "<question>" [config.json]                     Run a question through the local graph and print JSON
  ask-folio todos [config.json]                                List open af:Todo gaps awaiting owner confirmation
  ask-folio sync [config.json] --content <dir> [--prefix /p/] [--ledger <file>] [--github-user <u>] [--init-ledger]
  ask-folio ignore <url> --ledger <file> [--reason <text>]     Mark a URL ignored in the freshness ledger
  ask-folio doctor [config.json] [--check-links]               Audit graph provenance, starter gate, todos, and links
  ask-folio init [dir]                                         Scaffold a minimal static ask-folio folder`);
}

function defaultConfigPath(arg) {
  return resolve(arg || 'ask-folio.config.json');
}

if (!cmd || cmd === '-h' || cmd === '--help') {
  usage();
  process.exit(0);
}

if (cmd === 'validate') {
  const cfg = defaultConfigPath(args[0]);
  const folio = loadAskFolioFromConfig(cfg);
  const report = folio.validate();
  console.log(JSON.stringify(report.stats, null, 2));
  if (report.warnings.length) {
    console.warn('\nWarnings:');
    for (const w of report.warnings) console.warn(`  - ${w}`);
  }
  if (!report.ok) {
    console.error('\nValidation failed:');
    for (const e of report.errors) console.error(`  - ${e}`);
    process.exit(1);
  }
  console.log('\nOK: graph, provenance rules, and starter gates passed.');
  process.exit(0);
}

if (cmd === 'ask') {
  const question = args[0];
  if (!question) {
    console.error('Missing question. Usage: ask-folio ask "<question>" [config.json]');
    process.exit(1);
  }
  const folio = loadAskFolioFromConfig(defaultConfigPath(args[1]));
  console.log(JSON.stringify(folio.answerQuestion(question), null, 2));
  process.exit(0);
}

if (cmd === 'todos') {
  const folio = loadAskFolioFromConfig(defaultConfigPath(args[0]));
  const report = folio.validate();
  if (!report.todos.length) {
    console.log('No open af:Todo items.');
    process.exit(0);
  }
  for (const todo of report.todos) {
    console.log(`- [${todo.t.split('/').pop()}] ${todo.q}`);
  }
  process.exit(0);
}

if (cmd === 'sync') {
  let configArg = '';
  let contentDir = '';
  let urlPrefix = '/writing/';
  let writeStubPath = '';
  let ledgerPath = '';
  let githubUser = '';
  let initLedger = false;
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token === '--content') contentDir = args[++i] || '';
    else if (token === '--prefix') urlPrefix = args[++i] || '/writing/';
    else if (token === '--write-stub') writeStubPath = args[++i] || '';
    else if (token === '--ledger') ledgerPath = args[++i] || '';
    else if (token === '--github-user') githubUser = args[++i] || '';
    else if (token === '--init-ledger') initLedger = true;
    else if (!token.startsWith('-') && !configArg) configArg = token;
  }
  if (!contentDir && !githubUser) {
    console.error('Missing --content <dir> or --github-user <user>. Usage: ask-folio sync [config.json] --content src/content/work [--prefix /writing/] [--ledger graph/sync-state.json]');
    process.exit(1);
  }
  const folio = loadAskFolioFromConfig(defaultConfigPath(configArg));
  const absLedger = ledgerPath ? resolve(ledgerPath) : '';
  const ledger = absLedger ? readSyncLedger(absLedger) : null;
  const githubRepos = githubUser ? await fetchPublicGithubRepos(githubUser) : [];

  if (initLedger && absLedger) {
    const refreshed = syncLedgerFromGraph({
      folio,
      contentDir: contentDir ? resolve(contentDir) : '',
      urlPrefix,
      ledger,
      githubRepos,
    });
    writeSyncLedger(absLedger, refreshed);
    console.log(`Updated freshness ledger at ${absLedger} (${Object.keys(refreshed.sources).length} tracked sources).`);
    process.exit(0);
  }

  const diff = findNewContent({
    folio,
    contentDir: contentDir ? resolve(contentDir) : '',
    urlPrefix,
    ledger,
    githubRepos,
  });
  console.log(JSON.stringify({
    checkedFiles: diff.checkedFiles,
    checkedRepos: diff.checkedRepos,
    alreadyIndexed: diff.alreadyIndexed,
    skipped: diff.skipped.length,
    hasChanges: diff.hasChanges,
    unindexed: diff.unindexed.map((u) => ({ title: u.title, url: u.url, date: u.date, sha256: u.sha256 })),
    updated: diff.updated.map((u) => ({ title: u.title, url: u.url, updatedAt: u.updatedAt, sha256: u.sha256 })),
    unindexedRepos: diff.unindexedRepos.map((r) => ({ name: r.name, url: r.url, pushedAt: r.pushedAt })),
    updatedRepos: diff.updatedRepos.map((r) => ({ name: r.name, url: r.url, pushedAt: r.pushedAt })),
  }, null, 2));
  if (writeStubPath) {
    writeFileSync(resolve(writeStubPath), diff.turtleStub || '');
  } else if (diff.turtleStub) {
    console.log('\n' + diff.turtleStub);
  }
  process.exit(0);
}

if (cmd === 'ignore') {
  let url = '';
  let ledgerPath = '';
  let reason = 'ignored-by-owner';
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token === '--ledger') ledgerPath = args[++i] || '';
    else if (token === '--reason') reason = args[++i] || reason;
    else if (!token.startsWith('-') && !url) url = token;
  }
  if (!url || !ledgerPath) {
    console.error('Usage: ask-folio ignore <url> --ledger graph/sync-state.json [--reason <text>]');
    process.exit(1);
  }
  const absLedger = resolve(ledgerPath);
  const ledger = readSyncLedger(absLedger);
  ignoreSource(ledger, url, { reason });
  writeSyncLedger(absLedger, ledger);
  console.log(`Marked ${url} as ignored (${reason}) in ${absLedger}.`);
  process.exit(0);
}

if (cmd === 'doctor') {
  let configArg = '';
  let checkLinks = false;
  for (const token of args) {
    if (token === '--check-links') checkLinks = true;
    else if (!token.startsWith('-') && !configArg) configArg = token;
  }
  const folio = loadAskFolioFromConfig(defaultConfigPath(configArg));
  const report = await runDoctor({ folio, checkLinks });
  console.log(JSON.stringify({
    ok: report.ok,
    stats: report.validation.stats,
    errors: report.validation.errors,
    warnings: report.validation.warnings,
    closableTodos: report.closableTodos,
    checkedLinks: report.checkedLinks,
    brokenLinks: report.brokenLinks,
  }, null, 2));
  process.exit(report.ok ? 0 : 1);
}

if (cmd === 'init') {
  const target = resolve(args[0] || 'ask-folio-site');
  const graphDir = join(target, 'graph');
  mkdirSync(graphDir, { recursive: true });
  const cfgFile = join(target, 'ask-folio.config.json');
  const ttlFile = join(graphDir, 'public.ttl');
  if (!existsSync(cfgFile)) {
    writeFileSync(cfgFile, JSON.stringify({
      subject: 'me',
      siteUrl: 'https://example.com',
      baseIri: 'https://example.com/kg/',
      ontologyIri: 'https://ask-folio.dev/ns#',
      graphPath: 'graph/public.ttl',
      windowTitle: 'ASK — INTERVIEWABLE RESUME',
      starters: ['Where have they worked?'],
      routes: [],
    }, null, 2) + '\n');
  }
  if (!existsSync(ttlFile)) {
    writeFileSync(ttlFile, `@prefix :       <https://example.com/kg/> .
@prefix e:      <https://example.com/kg/edge/> .
@prefix af:     <https://ask-folio.dev/ns#> .
@prefix schema: <https://schema.org/> .
@prefix xsd:    <http://www.w3.org/2001/XMLSchema#> .

:me a schema:Person ;
    schema:name "Your Name" ;
    schema:jobTitle "Your Title" ;
    schema:url <https://example.com/> ;
    af:source <https://example.com/about/> ;
    af:review af:Draft .
`);
  }
  console.log(`Scaffolded ask-folio starter in ${target}`);
  console.log('Next: run the ask-folio Agent Skill to harvest sources and confirm facts, then run `npx ask-folio validate`.');
  process.exit(0);
}

console.error(`Unknown command: ${cmd}`);
usage();
process.exit(1);
