#!/usr/bin/env node
/**
 * Diagnose content linker coverage across the corpus or a single post.
 *
 *   node scripts/diagnose-content-linker.mjs
 *   node scripts/diagnose-content-linker.mjs --slug history-of-single-malt-scotch-whisky
 */
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const cl = require('../services/contentLinker.js');
const blog = require('../services/blog.js');

const slugArg = process.argv.find((a) => a.startsWith('--slug='));
const slugFilter = slugArg ? slugArg.slice('--slug='.length) : null;

cl.invalidateAllCache();

const posts = blog.loadAllPosts();
const targets = slugFilter ? posts.filter((p) => p.slug === slugFilter) : posts;

if (slugFilter && targets.length === 0) {
  console.error(`No post with slug: ${slugFilter}`);
  process.exit(1);
}

const bySection = {};
const byReason = {};
let withLinks = 0;
let zeroLinks = 0;
const samples = { zero: [], reasons: {} };

for (const p of targets) {
  const sectionKey = (p.section || 'unknown').split('/').slice(0, 2).join('/') || 'unknown';
  if (!bySection[sectionKey]) bySection[sectionKey] = { withLinks: 0, zero: 0 };

  const links = cl.generateLinks(p, posts);
  const diag = links.length === 0 ? cl.diagnosePost(p, posts) : { links, reason: 'ok' };

  if (links.length > 0) {
    withLinks += 1;
    bySection[sectionKey].withLinks += 1;
  } else {
    zeroLinks += 1;
    bySection[sectionKey].zero += 1;
    const reason = diag.reason || 'unknown';
    byReason[reason] = (byReason[reason] || 0) + 1;
    if (samples.zero.length < 8) {
      samples.zero.push({ slug: p.slug, section: p.section, reason });
    }
    if (!samples.reasons[reason]) samples.reasons[reason] = [];
    if (samples.reasons[reason].length < 3) {
      samples.reasons[reason].push({ slug: p.slug, section: p.section, ...diag });
    }
  }
}

const demoSections = new Set([
  'news/announcements',
  'news/updates',
  'guides/tutorials',
  'reports/analysis'
]);
let demoWith = 0;
let demoTotal = 0;

for (const p of posts) {
  const sec = p.section || '';
  if (demoSections.has(sec)) {
    demoTotal += 1;
    if (cl.generateLinks(p, posts).length > 0) demoWith += 1;
  }
}

console.log(
  JSON.stringify(
    {
      total: targets.length,
      withLinks,
      zeroLinks,
      demoCoverage: demoTotal ? `${demoWith}/${demoTotal} (${((demoWith / demoTotal) * 100).toFixed(1)}%)` : 'n/a',
      bySection,
      byReason,
      samples
    },
    null,
    2
  )
);
