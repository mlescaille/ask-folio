// Incremental content sync for ask-folio.
// Detects newly published Markdown posts/articles that are not yet indexed as af:Page nodes
// in graph/public.ttl and generates valid RDF 1.2 Turtle stubs (af:Draft + af:Todo) for review.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, join, relative } from 'node:path';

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

function normalizeUrl(url) {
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

export function findNewContent({
  folio,
  contentDir,
  urlPrefix = '/writing/',
  today = new Date().toISOString().slice(0, 10),
  includeExternal = false,
}) {
  const { pages } = folio.graph.catalogFiles();
  const indexedUrls = new Set(pages.map((p) => normalizeUrl(p.url)));
  const siteBase = folio.config.siteUrl.replace(/\/+$/, '');
  const cleanPrefix = urlPrefix.startsWith('/') ? urlPrefix : `/${urlPrefix}`;
  const prefixWithSlash = cleanPrefix.endsWith('/') ? cleanPrefix : `${cleanPrefix}/`;

  const files = walkMarkdownFiles(contentDir);
  const unindexed = [];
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

    if (indexedUrls.has(normalizeUrl(url))) {
      alreadyIndexed += 1;
      continue;
    }

    unindexed.push({
      file: rel,
      slug,
      title: fm.title || basename(slug),
      date: fm.date ? String(fm.date) : '',
      note: fm.note || fm.description || '',
      url,
    });
  }

  const turtleStub = renderTurtleStubs(unindexed, folio.config);
  return {
    checkedFiles: files.length,
    alreadyIndexed,
    skipped,
    unindexed,
    turtleStub,
  };
}

export function renderTurtleStubs(items, config) {
  if (!items.length) return '';
  const blocks = items.map((item) => {
    const id = slugToId(item.slug);
    const dateLine = /^\d{4}-\d{2}-\d{2}$/.test(item.date)
      ? ` ; schema:datePublished "${item.date}"^^xsd:date`
      : '';
    return `<${item.url}> a af:Page ;
    schema:name "${escapeTurtleString(item.title)}"${dateLine} ;
    schema:url <${item.url}> ;
    af:source <${item.url}> ;
    af:review af:Draft .

:todo-page-${id} a af:Todo ;
    af:todoFor <${item.url}> ;
    af:question "New article '${escapeTurtleString(item.title)}' was published. Which projects, decisions, stories, or skills should link to it with af:documentedIn, and does it close any existing dotted-pink gaps?" .`;
  });

  return `# Suggested ask-folio additions (review and wire edges before changing af:Draft -> af:Confirmed)\n\n${blocks.join('\n\n')}\n`;
}
