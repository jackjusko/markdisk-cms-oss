#!/usr/bin/env node
/**
 * Add one in-body pillar internal link to posts that lack any.
 * For markdisk-cms demo sections: news/, guides/, reports/.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BLOG = path.join(ROOT, 'content', 'blog');
const DRY = process.argv.includes('--dry-run');

const HUBS = {
  news: {
    default: {
      url: '/news/announcements/welcome-to-markdisk',
      title: 'Welcome to Markdisk'
    },
    announcements: {
      url: '/news/announcements/welcome-to-markdisk',
      title: 'Welcome to Markdisk'
    },
    updates: {
      url: '/news/updates/search-and-tags-demo',
      title: 'Search and Tags Demo'
    }
  },
  guides: {
    default: {
      url: '/guides/tutorials/writing-with-frontmatter',
      title: 'Writing with Frontmatter'
    },
    tutorials: {
      url: '/guides/tutorials/writing-with-frontmatter',
      title: 'Writing with Frontmatter'
    },
    reference: {
      url: '/guides/tutorials/writing-with-frontmatter',
      title: 'Writing with Frontmatter'
    }
  },
  reports: {
    default: {
      url: '/reports/analysis/lead-magnet-gated-report',
      title: 'Lead Magnet Gated Report'
    },
    analysis: {
      url: '/reports/analysis/lead-magnet-gated-report',
      title: 'Lead Magnet Gated Report'
    }
  }
};

function walk(dir, files = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, files);
    else if (ent.name.endsWith('.md')) files.push(p);
  }
  return files;
}

function parseFrontmatter(raw) {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const fm = { tags: [] };
  let inTags = false;
  for (const line of m[1].split('\n')) {
    if (/^tags:\s*$/.test(line)) {
      inTags = true;
      continue;
    }
    if (inTags && line.trim().startsWith('- ')) {
      fm.tags.push(
        line
          .replace(/^\s*-\s*/, '')
          .replace(/^["']|["']$/g, '')
          .trim()
      );
      continue;
    }
    const titleMatch = line.match(/^title:\s*['"](.+)['"]\s*$/);
    if (titleMatch) fm.title = titleMatch[1].trim();
    const titlePlain = line.match(/^title:\s*(.+)$/);
    if (!fm.title && titlePlain && !titlePlain[1].startsWith('[')) {
      fm.title = titlePlain[1].replace(/^["']|["']$/g, '').trim();
    }
    if (inTags && /^\w[\w-]*:/.test(line) && !line.trim().startsWith('- ')) inTags = false;
    const kv = line.match(/^(\w[\w-]*):\s*(.+)$/);
    if (kv && kv[1] !== 'tags') {
      fm[kv[1]] = kv[2].replace(/^["']|["']$/g, '').trim();
    }
  }
  return fm;
}

function bodyParts(raw) {
  const m = raw.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?([\s\S]*)$/);
  return { body: m ? m[1] : raw, fmEnd: m ? raw.indexOf(m[1]) : 0 };
}

function hasPillarLink(body) {
  return /\]\(\/(?:news|guides|reports)\/[^)]+\)/.test(body);
}

function sectionOf(rel, fm) {
  if (fm.section && fm.section.includes('/')) return fm.section.split('/')[0];
  const parts = rel.split('/');
  return parts[0] || 'news';
}

function subtypeOf(rel, fm) {
  const parts = rel.split('/');
  if (parts.length >= 2) return parts[1];
  const sec = (fm.section || '').split('/');
  return sec[1] || 'default';
}

function postUrl(fm, rel) {
  const slug = fm.slug || path.basename(rel, '.md');
  const section = fm.section || rel.replace(/\.md$/, '').replace(/\\/g, '/');
  return `/${section}/${slug}`;
}

function scoreTags(sourceTags, targetTags, targetHay) {
  let s = 0;
  for (const t of sourceTags) {
    const tl = t.toLowerCase();
    if (targetTags.some((x) => x.toLowerCase() === tl)) s += 5;
    else if (targetHay.includes(tl)) s += 2;
  }
  return s;
}

function shortenTitle(title) {
  let t = title.replace(/^['"]|['"]$/g, '');
  if (t.length > 70) t = t.slice(0, 67) + '…';
  return t;
}

function pickHub(section, subtype) {
  const h = HUBS[section] || HUBS.news;
  return h[subtype] || h.default;
}

function buildSentence(target) {
  const anchor = shortenTitle(target.shortTitle || target.title);
  const url = target.url;
  return `For related coverage, see [${anchor}](${url}).`;
}

function findInsertIndex(body) {
  const markers = [
    /^## Works cited/mi,
    /^## Sources consulted/mi,
    /^## Sources$/mi,
    /^\*\*Sources consulted/mi,
    /^---\r?\n\r?\n\*\*Sources/m,
    /^\d+\.\s+\*\*/
  ];
  const lines = body.split('\n');
  for (let i = 0; i < lines.length; i++) {
    for (const re of markers) {
      if (re.test(lines[i])) {
        return lines.slice(0, i).join('\n').replace(/\s+$/, '');
      }
    }
  }
  return body.replace(/\s+$/, '');
}

function insertLink(raw, sentence) {
  const prefix = bodyParts(raw);
  const head = raw.slice(0, prefix.fmEnd);
  const b = prefix.body;
  const base = findInsertIndex(b);
  const block = `\n\n${sentence}\n`;
  const newBody = base + block + b.slice(base.length);
  return head + newBody;
}

const all = walk(BLOG);
const index = [];
const toFix = [];

for (const file of all) {
  const rel = path.relative(BLOG, file).replace(/\\/g, '/');
  const raw = fs.readFileSync(file, 'utf8');
  const fm = parseFrontmatter(raw);
  const { body } = bodyParts(raw);
  const section = sectionOf(rel, fm);
  const subtype = subtypeOf(rel, fm);
  const meta = {
    file,
    rel,
    url: postUrl(fm, rel),
    section,
    subtype,
    slug: fm.slug || path.basename(rel, '.md'),
    title: fm.title || fm.slug,
    tags: fm.tags || [],
    hay: `${fm.title} ${fm.slug} ${(fm.tags || []).join(' ')} ${rel}`.toLowerCase()
  };
  index.push(meta);
  if (!hasPillarLink(body)) toFix.push(meta);
}

let updated = 0;
const log = [];

for (const source of toFix) {
  let best = null;
  let bestScore = 0;

  for (const target of index) {
    if (target.file === source.file) continue;
    let score = scoreTags(source.tags, target.tags, target.hay);
    if (target.section === source.section) score += 2;
    if (score > bestScore) {
      bestScore = score;
      best = target;
    }
  }

  if (!best || bestScore < 3) {
    const hub = pickHub(source.section, source.subtype);
    best = { ...hub, shortTitle: hub.title, subtype: 'hub' };
  }

  const sentence = buildSentence(best);
  const raw = fs.readFileSync(source.file, 'utf8');
  const next = insertLink(raw, sentence);

  if (next !== raw) {
    log.push({ rel: source.rel, url: best.url, score: bestScore });
    if (!DRY) fs.writeFileSync(source.file, next, 'utf8');
    updated++;
  }
}

console.log(
  JSON.stringify(
    { dryRun: DRY, total: index.length, fixed: updated, samples: log.slice(0, 15) },
    null,
    2
  )
);
