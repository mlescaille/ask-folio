// Incremental content sync, content-addressed freshness ledger, and graph health doctor for ask-folio.
// Detects newly published Markdown posts, meaningful edits to already-indexed essays,
// and new public GitHub repositories while skipping drafts, future-dated posts,
// excluded content kinds (e.g. poems), and owner-ignored URLs.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative } from 'node:path';

export function parseFrontmatter(markdown) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(markdown || ''));
  if (!match) return {};
  const data = {};
  for (const rawLine of match[1].split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const sep = line.indexOf(':');
    if (sep === -1) continue;
    const key = line.slice(0, sep).trim();
    let val = line.slice(sep + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (val === 'true') data[key] = true;
    else if (val === 'false') data[key] = false;
    else data[key] = val;
  }
  return data;
}

export function hashContent(text) {
  const normalized = String(text ?? '').replace(/\r\n/g, '\n').trim();
  return createHash('sha256').update(normalized, 'utf8').digest('hex');
}

function walkMarkdownFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    if (entry.startsWith('.') || entry.startsWith('_')) continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...walkMarkdownFiles(full));
    } else if (['.md', '.mdx'].includes(extname(entry).toLowerCase()) && entry.toLowerCase() !== 'readme.md') {
      results.push(full);
    }
  }
  return results.sort();
}

export function normalizeUrl(url) {
  return String(url || '').replace(/\/+$/, '').toLowerCase();
}

function escapeTurtleString(str) {
  return String(str || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function slugToId(slug) {
  return String(slug || 'page')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'page';
}

export function emptySyncLedger(filters = {}) {
  return {
    version: 1,
    filters: {
      includeKinds: Array.isArray(filters.includeKinds) ? [...filters.includeKinds] : [],
      includeShelves: Array.isArray(filters.includeShelves) ? [...filters.includeShelves] : [],
      excludeRepos: Array.isArray(filters.excludeRepos) ? [...filters.excludeRepos] : [],
    },
    sources: {},
  };
}

export function readSyncLedger(ledgerPath) {
  if (!ledgerPath || !existsSync(ledgerPath)) return emptySyncLedger();
  const parsed = JSON.parse(readFileSync(ledgerPath, 'utf8'));
  const base = emptySyncLedger(parsed.filters || {});
  if (parsed && typeof parsed.sources === 'object' && parsed.sources) {
    base.sources = { ...parsed.sources };
  }
  return base;
}

export function writeSyncLedger(ledgerPath, ledger) {
  const sortedSources = {};
  for (const key of Object.keys(ledger.sources || {}).sort()) {
    sortedSources[key] = ledger.sources[key];
  }
  const out = {
    version: ledger.version || 1,
    filters: {
      includeKinds: [...(ledger.filters?.includeKinds || [])],
      includeShelves: [...(ledger.filters?.includeShelves || [])],
      excludeRepos: [...(ledger.filters?.excludeRepos || [])],
    },
    sources: sortedSources,
  };
  mkdirSync(dirname(ledgerPath), { recursive: true });
  writeFileSync(ledgerPath, `${JSON.stringify(out, null, 2)}\n`, 'utf8');
  return out;
}

function findLedgerEntry(ledger, url) {
  if (!ledger?.sources) return null;
  if (ledger.sources[url]) return { key: url, entry: ledger.sources[url] };
  const target = normalizeUrl(url);
  for (const [key, entry] of Object.entries(ledger.sources)) {
    if (normalizeUrl(key) === target) return { key, entry };
  }
  return null;
}

export function ignoreSource(ledger, url, {
  reason = 'ignored-by-owner',
  sha256 = '',
  type = 'page',
  file = '',
  today = new Date().toISOString().slice(0, 10),
} = {}) {
  const next = ledger || emptySyncLedger();
  next.sources = next.sources || {};
  const existing = findLedgerEntry(next, url);
  const key = existing?.key || url;
  next.sources[key] = {
    ...(existing?.entry || {}),
    type: existing?.entry?.type || type,
    ...(file ? { file } : {}),
    ...(sha256 ? { sha256 } : {}),
    status: 'ignored',
    reason,
    lastSyncedAt: today,
  };
  return next;
}

export function syncLedgerFromGraph({
  folio,
  contentDir,
  urlPrefix = '/writing/',
  ledger = emptySyncLedger(),
  githubRepos = [],
  today = new Date().toISOString().slice(0, 10),
}) {
  const next = {
    ...emptySyncLedger(ledger.filters),
    sources: { ...(ledger.sources || {}) },
  };
  const { pages, repos } = folio.graph.catalogFiles();
  const indexedPages = new Set(pages.map((p) => normalizeUrl(p.url)));
  const indexedRepos = new Set(repos.map((r) => normalizeUrl(r.url)));
  const siteBase = folio.config.siteUrl.replace(/\/+$/, '');
  const cleanPrefix = urlPrefix.startsWith('/') ? urlPrefix : `/${urlPrefix}`;
  const prefixWithSlash = cleanPrefix.endsWith('/') ? cleanPrefix : `${cleanPrefix}/`;

  if (contentDir && existsSync(contentDir)) {
    for (const file of walkMarkdownFiles(contentDir)) {
      const raw = readFileSync(file, 'utf8');
      const fm = parseFrontmatter(raw);
      const rel = relative(contentDir, file);
      const slug = rel.replace(/\.(md|mdx)$/i, '').replace(/\/index$/i, '');
      const url = fm.url && /^https?:\/\//i.test(String(fm.url))
        ? String(fm.url)
        : `${siteBase}${prefixWithSlash}${slug}/`;
      if (!indexedPages.has(normalizeUrl(url))) continue;
      const existing = findLedgerEntry(next, url);
      next.sources[existing?.key || url] = {
        ...(existing?.entry || {}),
        type: 'page',
        file: rel,
        sha256: hashContent(raw),
        status: 'indexed',
        lastSyncedAt: today,
      };
    }
  }

  for (const repo of githubRepos || []) {
    const repoUrl = repo.url || repo.html_url || '';
    if (!repoUrl || !indexedRepos.has(normalizeUrl(repoUrl))) continue;
    const existing = findLedgerEntry(next, repoUrl);
    const fingerprint = hashContent(`${repo.description || ''}\n${repo.readme || ''}\n${repo.pushedAt || repo.pushed_at || ''}`);
    next.sources[existing?.key || repoUrl] = {
      ...(existing?.entry || {}),
      type: 'repo',
      name: repo.fullName || repo.full_name || repo.name || '',
      sha256: fingerprint,
      status: 'indexed',
      lastSyncedAt: today,
    };
  }

  return next;
}

export function findNewContent({
  folio,
  contentDir,
  urlPrefix = '/writing/',
  today = new Date().toISOString().slice(0, 10),
  includeExternal = false,
  ledger = null,
  includeKinds = null,
  includeShelves = null,
  excludeRepos = null,
  githubRepos = [],
}) {
  const { pages, repos } = folio.graph.catalogFiles();
  const indexedPageUrls = new Set(pages.map((p) => normalizeUrl(p.url)));
  const indexedRepoUrls = new Set(repos.map((r) => normalizeUrl(r.url)));
  const siteBase = folio.config.siteUrl.replace(/\/+$/, '');
  const cleanPrefix = urlPrefix.startsWith('/') ? urlPrefix : `/${urlPrefix}`;
  const prefixWithSlash = cleanPrefix.endsWith('/') ? cleanPrefix : `${cleanPrefix}/`;

  const allowedKinds = (includeKinds ?? ledger?.filters?.includeKinds ?? []).map((s) => String(s).toLowerCase()).filter(Boolean);
  const allowedShelves = (includeShelves ?? ledger?.filters?.includeShelves ?? []).map((s) => String(s).toLowerCase()).filter(Boolean);
  const excludedRepoSet = new Set((excludeRepos ?? ledger?.filters?.excludeRepos ?? []).map((s) => String(s).toLowerCase()));

  const files = contentDir && existsSync(contentDir) ? walkMarkdownFiles(contentDir) : [];
  const unindexed = [];
  const updated = [];
  const skipped = [];
  let alreadyIndexed = 0;

  for (const file of files) {
    const raw = readFileSync(file, 'utf8');
    const fm = parseFrontmatter(raw);
    const rel = relative(contentDir, file);
    const slug = rel.replace(/\.(md|mdx)$/i, '').replace(/\/index$/i, '');

    if (fm.draft === true) {
      skipped.push({ file: rel, reason: 'draft' });
      continue;
    }
    if (fm.date && /^\d{4}-\d{2}-\d{2}$/.test(String(fm.date)) && String(fm.date) > today) {
      skipped.push({ file: rel, reason: 'future-dated' });
      continue;
    }
    if (fm.external && !includeExternal) {
      skipped.push({ file: rel, reason: 'external' });
      continue;
    }

    const url = fm.url && /^https?:\/\//i.test(String(fm.url))
      ? String(fm.url)
      : `${siteBase}${prefixWithSlash}${slug}/`;

    const ledgerMatch = findLedgerEntry(ledger, url);
    if (ledgerMatch?.entry?.status === 'ignored') {
      skipped.push({ file: rel, reason: `ignored:${ledgerMatch.entry.reason || 'ledger'}` });
      continue;
    }

    const sha256 = hashContent(raw);
    const isIndexed = indexedPageUrls.has(normalizeUrl(url));

    if (isIndexed) {
      alreadyIndexed += 1;
      if (ledgerMatch?.entry?.sha256 && ledgerMatch.entry.sha256 !== sha256) {
        updated.push({
          file: rel,
          slug,
          title: fm.title || basename(slug),
          date: fm.date ? String(fm.date) : '',
          updatedAt: fm.updatedAt ? String(fm.updatedAt) : '',
          url,
          previousSha256: ledgerMatch.entry.sha256,
          sha256,
          reason: 'content_updated',
        });
      }
      continue;
    }

    const kind = String(fm.kind || '').toLowerCase();
    const shelf = String(fm.shelf || '').toLowerCase();
    if (allowedKinds.length && !allowedKinds.includes(kind)) {
      skipped.push({ file: rel, reason: `kind:${kind || 'none'}` });
      continue;
    }
    if (allowedShelves.length && !allowedShelves.includes(shelf)) {
      skipped.push({ file: rel, reason: `shelf:${shelf || 'none'}` });
      continue;
    }

    unindexed.push({
      file: rel,
      slug,
      title: fm.title || basename(slug),
      kind: fm.kind ? String(fm.kind) : '',
      shelf: fm.shelf ? String(fm.shelf) : '',
      date: fm.date ? String(fm.date) : '',
      note: fm.note || fm.description || '',
      url,
      sha256,
      reason: 'new_post',
    });
  }

  const unindexedRepos = [];
  const updatedRepos = [];
  for (const repo of githubRepos || []) {
    const repoUrl = repo.url || repo.html_url || '';
    const fullName = String(repo.fullName || repo.full_name || repo.name || '').toLowerCase();
    const shortName = String(repo.name || '').toLowerCase();
    if (!repoUrl) continue;
    if (repo.fork || repo.archived || repo.private || repo.isPrivate) {
      skipped.push({ repo: fullName || repoUrl, reason: repo.fork ? 'fork' : repo.archived ? 'archived' : 'private' });
      continue;
    }
    if (excludedRepoSet.has(fullName) || excludedRepoSet.has(shortName)) {
      skipped.push({ repo: fullName || repoUrl, reason: 'excluded-repo' });
      continue;
    }
    const ledgerMatch = findLedgerEntry(ledger, repoUrl);
    if (ledgerMatch?.entry?.status === 'ignored') {
      skipped.push({ repo: fullName || repoUrl, reason: `ignored:${ledgerMatch.entry.reason || 'ledger'}` });
      continue;
    }
    const sha256 = hashContent(`${repo.description || ''}\n${repo.readme || ''}\n${repo.pushedAt || repo.pushed_at || ''}`);
    if (indexedRepoUrls.has(normalizeUrl(repoUrl))) {
      if (ledgerMatch?.entry?.sha256 && ledgerMatch.entry.sha256 !== sha256) {
        updatedRepos.push({
          name: repo.fullName || repo.full_name || repo.name,
          url: repoUrl,
          description: repo.description || '',
          pushedAt: repo.pushedAt || repo.pushed_at || '',
          previousSha256: ledgerMatch.entry.sha256,
          sha256,
          reason: 'repo_updated',
        });
      }
      continue;
    }
    unindexedRepos.push({
      name: repo.fullName || repo.full_name || repo.name,
      url: repoUrl,
      language: repo.language || '',
      description: repo.description || '',
      pushedAt: repo.pushedAt || repo.pushed_at || '',
      sha256,
      reason: 'new_repo',
    });
  }

  const turtleStub = renderTurtleStubs(unindexed, folio.config, unindexedRepos);
  const hasChanges = unindexed.length > 0 || updated.length > 0 || unindexedRepos.length > 0 || updatedRepos.length > 0;
  return {
    checkedFiles: files.length,
    checkedRepos: (githubRepos || []).length,
    alreadyIndexed,
    skipped,
    unindexed,
    updated,
    unindexedRepos,
    updatedRepos,
    hasChanges,
    turtleStub,
  };
}

export function renderTurtleStubs(items, config, repos = []) {
  if (!items.length && !repos.length) return '';
  const blocks = [];
  for (const item of items) {
    const id = slugToId(item.slug);
    const dateLine = /^\d{4}-\d{2}-\d{2}$/.test(item.date)
      ? ` ; schema:datePublished "${item.date}"^^xsd:date`
      : '';
    blocks.push(`<${item.url}> a af:Page ;
    schema:name "${escapeTurtleString(item.title)}"${dateLine} ;
    schema:url <${item.url}> ;
    af:source <${item.url}> ;
    af:review af:Draft .

:todo-page-${id} a af:Todo ;
    af:todoFor <${item.url}> ;
    af:question "New article '${escapeTurtleString(item.title)}' was published. Which projects, decisions, stories, interests, or skills should link to it with af:documentedIn, and does it close any existing dotted-pink gaps?" .`);
  }

  for (const repo of repos) {
    const id = slugToId(String(repo.name || 'repo').split('/').pop());
    const langLine = repo.language ? ` ; schema:programmingLanguage "${escapeTurtleString(repo.language)}"` : '';
    blocks.push(`:repo-${id} a af:Repo ;
    schema:name "${escapeTurtleString(repo.name)}" ;
    schema:codeRepository <${repo.url}>${langLine} ;
    af:source <${repo.url}> ;
    af:review af:Draft .

:todo-repo-${id} a af:Todo ;
    af:todoFor :repo-${id} ;
    af:question "New public repository '${escapeTurtleString(repo.name)}' was found. Should it be linked to an af:Project or marked ignored in graph/sync-state.json?" .`);
  }

  return `# Suggested ask-folio additions (review and wire edges before changing af:Draft -> af:Confirmed)\n\n${blocks.join('\n\n')}\n`;
}

export async function fetchPublicGithubRepos(username, { token = process.env.GITHUB_TOKEN, fetchImpl = fetch } = {}) {
  const headers = {
    accept: 'application/vnd.github+json',
    'user-agent': 'ask-folio-sync',
  };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetchImpl(`https://api.github.com/users/${encodeURIComponent(username)}/repos?type=owner&sort=pushed&per_page=100`, { headers });
  if (!res.ok) throw new Error(`GitHub API error ${res.status} while listing repos for ${username}`);
  const rows = await res.json();
  return (Array.isArray(rows) ? rows : []).map((r) => ({
    name: r.name,
    fullName: r.full_name,
    url: r.html_url,
    description: r.description || '',
    language: r.language || '',
    pushedAt: r.pushed_at || '',
    fork: Boolean(r.fork),
    archived: Boolean(r.archived),
    private: Boolean(r.private),
  }));
}

export async function runDoctor({ folio, checkLinks = false, fetchImpl = fetch } = {}) {
  const validation = folio.validate();
  const { graph } = folio;

  // Detect open af:Todo items whose target node already has a public af:Page via af:documentedIn.
  const closableTodos = graph.query(`SELECT DISTINCT ?todo ?target ?question ?page WHERE {
    ?todo a af:Todo ; af:todoFor ?target ; af:question ?question .
    ?target af:documentedIn/af:documentedIn? ?page .
    ?page a af:Page .
  }`);

  const brokenLinks = [];
  let checkedLinks = 0;
  if (checkLinks) {
    const urlRows = graph.query(`SELECT DISTINCT ?url WHERE {
      { ?s af:source ?url } UNION { ?s schema:url ?url } UNION { ?s schema:codeRepository ?url }
    }`);
    const urls = [...new Set(urlRows.map((r) => r.url).filter((u) => folio.graph.isCitedUrl(u)))];
    for (const url of urls) {
      checkedLinks += 1;
      try {
        let res = await fetchImpl(url, { method: 'HEAD', redirect: 'follow' });
        if (res.status === 405 || res.status === 403) {
          res = await fetchImpl(url, { method: 'GET', redirect: 'follow' });
        }
        if (!res.ok) {
          brokenLinks.push({ url, status: res.status });
        }
      } catch (err) {
        brokenLinks.push({ url, status: 0, error: String(err?.message || err) });
      }
    }
  }

  return {
    ok: validation.ok && brokenLinks.length === 0,
    validation,
    closableTodos,
    checkedLinks,
    brokenLinks,
  };
}
