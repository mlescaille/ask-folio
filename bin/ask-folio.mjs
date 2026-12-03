#!/usr/bin/env node
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { findNewContent, loadAskFolioFromConfig } from '../src/node.mjs';

const [, , cmd, ...args] = process.argv;

function usage() {
  console.log(`ask-folio — deterministic interviewable resume powered by RDF 1.2 + Oxigraph

Commands:
  ask-folio validate [config.json]                             Parse graph, verify provenance, leaks, and starter gate
  ask-folio ask "<question>" [config.json]                     Run a question through the local graph and print JSON
  ask-folio todos [config.json]                                List open af:Todo gaps awaiting owner confirmation
  ask-folio sync [config.json] --content <dir> [--prefix /p/]  Detect newly published Markdown posts missing from the graph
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
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token === '--content') contentDir = args[++i] || '';
    else if (token === '--prefix') urlPrefix = args[++i] || '/writing/';
    else if (token === '--write-stub') writeStubPath = args[++i] || '';
    else if (!token.startsWith('-') && !configArg) configArg = token;
  }
  if (!contentDir) {
    console.error('Missing --content <dir>. Usage: ask-folio sync [config.json] --content src/content/work [--prefix /writing/]');
    process.exit(1);
  }
  const folio = loadAskFolioFromConfig(defaultConfigPath(configArg));
  const diff = findNewContent({ folio, contentDir: resolve(contentDir), urlPrefix });
  console.log(JSON.stringify({
    checkedFiles: diff.checkedFiles,
    alreadyIndexed: diff.alreadyIndexed,
    skipped: diff.skipped.length,
    unindexed: diff.unindexed.map((u) => ({ title: u.title, url: u.url, date: u.date })),
  }, null, 2));
  if (writeStubPath) {
    writeFileSync(resolve(writeStubPath), diff.turtleStub || '');
  } else if (diff.turtleStub) {
    console.log('\n' + diff.turtleStub);
  }
  process.exit(0);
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
