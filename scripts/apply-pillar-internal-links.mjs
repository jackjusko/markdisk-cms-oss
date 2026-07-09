#!/usr/bin/env node
/**
 * Add one in-body pillar internal link to non-presswire posts that lack any.
 * Does NOT modify industry-presswire files.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BLOG = path.join(ROOT, 'content', 'blog');
const PRESS_DIR = 'industry-presswire';
const DRY = process.argv.includes('--dry-run');

const HUBS = {
  beer: {
    default: {
      url: '/beer/editorials/great-reset-beer-industry-2026',
      title: 'The Great Beer Reset',
    },
    'brewery-deep-dive': {
      url: '/beer/editorials/crisp-comeback-lager-renaissance-2026',
      title: 'The Crisp Comeback',
    },
    lists: {
      url: '/beer/editorials/great-reset-beer-industry-2026',
      title: 'The Great Beer Reset',
    },
    reports: {
      url: '/beer/reports/north-america-na-alt-beverage-opportunities-2026',
      title: 'North American NA and alt-beverage opportunities in 2026',
    },
  },
  wine: {
    default: {
      url: '/wine/editorials/sommeliers-secret-navigating-unknown-wine-list',
      title: 'The Sommelier’s Secret',
    },
    lists: {
      url: '/wine/lists/best-cheap-wines-taste-expensive-guide',
      title: 'cheap wines that taste expensive',
    },
    reports: {
      url: '/wine/editorials/fifty-dollar-sancerre-dead-2026-trade-wars-wine-list',
      title: 'The $50 Sancerre is Dead',
    },
  },
  spirits: {
    default: {
      url: '/spirits/editorials/craft-spirits-low-barrier-growth-levers',
      title: 'low-barrier growth levers for craft distilleries',
    },
    lists: {
      url: '/spirits/lists/old-forester-bourbon-business-model-explained-guide',
      title: 'Old Forester’s bourbon business model',
    },
    reports: {
      url: '/spirits/reports/perro-verde-mezcal-premium-strategy-report',
      title: 'Perro Verde mezcal premium strategy',
    },
  },
  'guest-content': {
    default: {
      url: '/guest-content/articles/the-rise-of-low-abv-and-non-alcoholic-drinks',
      title: 'the rise of low-ABV and non-alcoholic drinks',
    },
  },
  newsletter: {
    default: {
      url: '/wine/editorials/sommeliers-secret-navigating-unknown-wine-list',
      title: 'The Sommelier’s Secret',
    },
  },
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
  const patterns = [
    /\]\(\/(?:beer|wine|spirits|guest-content|company)\/[^)]+\)/g,
    /https:\/\/bevwire\.com\/(?:beer|wine|spirits|guest-content|company)\/[^)\s"]+/g,
  ];
  for (const re of patterns) {
    for (const match of body.matchAll(re)) {
      const url = match[0].startsWith('](') ? match[0].slice(2, -1) : match[0];
      if (!/industry-press/i.test(url)) return true;
    }
  }
  return false;
}

function verticalOf(rel) {
  const p = rel.split('/');
  if (p[0] === 'guest-content' || p[0] === 'newsletter') return p[0];
  if (['beer', 'wine', 'spirits'].includes(p[0])) return p[0];
  return 'beer';
}

function subtypeOf(rel, fm) {
  const parts = rel.split('/');
  if (parts[0] === 'guest-content') return 'articles';
  if (parts[0] === 'newsletter') return 'editions';
  if (parts.length >= 2) return parts[1];
  const sec = (fm.section || '').split('/');
  return sec[1] || 'editorials';
}

function postUrl(fm, rel) {
  const slug = fm.slug || path.basename(rel, '.md');
  let section = fm.section || '';
  if (!section.includes('/')) {
    const v = verticalOf(rel);
    section = `${v}/${section || subtypeOf(rel, fm)}`;
  }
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

function pickHub(vert, subtype) {
  const h = HUBS[vert] || HUBS.beer;
  return h[subtype] || h.default;
}

function buildSentence(sourceMeta, target) {
  const anchor = shortenTitle(target.shortTitle || target.title);
  const url = target.url;
  const { subtype, vert } = sourceMeta;

  if (subtype === 'brewery-deep-dive' && target.subtype === 'brewery-deep-dive') {
    return `For another brewery profile in the same vein, see [${anchor}](${url}).`;
  }
  if (subtype === 'brewery-deep-dive') {
    return `Single-brewery stories like this one sit inside a wider market shift—[${anchor}](${url}) picks up the national context.`;
  }
  if (subtype === 'lists' && target.subtype === 'lists') {
    return `Shoppers comparing bottles often pair this guide with [${anchor}](${url}).`;
  }
  if (subtype === 'lists') {
    return `For the market frame behind the bottle picks, see [${anchor}](${url}).`;
  }
  if (subtype === 'reports' || subtype === 'news') {
    return `This report connects to ongoing BevWire coverage in [${anchor}](${url}).`;
  }
  if (vert === 'guest-content') {
    return `Guest contributors on BevWire have explored adjacent ground in [${anchor}](${url}).`;
  }
  return `For related BevWire coverage, see [${anchor}](${url}).`;
}

function findInsertIndex(body) {
  const markers = [
    /^## Works cited/mi,
    /^## Sources consulted/mi,
    /^## Sources$/mi,
    /^\*\*Sources consulted/mi,
    /^---\r?\n\r?\n\*\*Sources/m,
    /^\d+\.\s+\*\*/,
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
  const { body } = bodyParts(raw);
  const prefix = bodyParts(raw);
  const head = raw.slice(0, prefix.fmEnd);
  const b = prefix.body;
  const base = findInsertIndex(b);
  const block = `\n\n${sentence}\n`;
  const newBody = base + block + b.slice(base.length);
  return head + newBody;
}

// Index pillar posts
const all = walk(BLOG);
const index = [];
const toFix = [];

for (const file of all) {
  const rel = path.relative(BLOG, file).replace(/\\/g, '/');
  if (rel.includes(`/${PRESS_DIR}/`) || rel.startsWith(`${PRESS_DIR}/`)) continue;

  const raw = fs.readFileSync(file, 'utf8');
  const fm = parseFrontmatter(raw);
  const { body } = bodyParts(raw);
  const url = postUrl(fm, rel);
  const vert = verticalOf(rel);
  const subtype = subtypeOf(rel, fm);
  const meta = {
    file,
    rel,
    url,
    vert,
    subtype,
    slug: fm.slug || path.basename(rel, '.md'),
    title: fm.title || fm.slug,
    tags: fm.tags || [],
    hay: `${fm.title} ${fm.slug} ${(fm.tags || []).join(' ')} ${rel}`.toLowerCase(),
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
    if (target.vert === source.vert) score += 2;
    if (target.subtype === 'lists' || target.subtype === 'editorials') score += 1;
    if (target.subtype === 'reports' && source.subtype === 'reports') score += 1;
    // Ohio brewery pairing
    if (
      source.subtype === 'brewery-deep-dive' &&
      target.subtype === 'brewery-deep-dive' &&
      /ohio/i.test(source.rel) &&
      /ohio/i.test(target.rel) &&
      target.slug !== source.slug
    ) {
      score += 4;
    }
    if (score > bestScore) {
      bestScore = score;
      best = target;
    }
  }

  if (!best || bestScore < 3) {
    const hub = pickHub(source.vert, source.subtype);
    best = { ...hub, shortTitle: hub.title, subtype: 'hub' };
  }

  const sentence = buildSentence(source, best);
  const raw = fs.readFileSync(source.file, 'utf8');
  const next = insertLink(raw, sentence);

  if (next !== raw) {
    log.push({ rel: source.rel, url: best.url || best.url, score: bestScore });
    if (!DRY) fs.writeFileSync(source.file, next, 'utf8');
    updated++;
  }
}

console.log(
  JSON.stringify(
    { dryRun: DRY, pillarTotal: index.length, fixed: updated, samples: log.slice(0, 15) },
    null,
    2
  )
);
