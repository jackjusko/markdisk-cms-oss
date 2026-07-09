/**
 * Content Linker - analyzes article content and identifies internal link opportunities
 * Provides tag-driven matching, keyword extraction fallback, and link injection
 */

const fs = require('fs');
const path = require('path');
const {
  getPostUrl,
  getInternalLinkTargetPredicate,
  getContentMtimeFingerprint,
  postIdentityKey,
  samePost
} = require('./blog');

/** Reserved key in internalLinks.json — not a post entry */
const CACHE_META_KEY = '_meta';

const LINK_CACHE_FILE = path.join(__dirname, '..', 'data', 'internalLinks.json');
/** Max auto-injected internal links per article (manual markdown links are unchanged) */
const MAX_AUTO_LINKS = 4;
const MIN_CONFIDENCE = 0.5;
/** Cap term scoring work on long articles (extractTerms can return hundreds) */
const MAX_TERMS_TO_EVALUATE = 96;
/** Tag-driven pass: try this many top-scored targets before term fallback */
const TOP_TAG_TARGETS = 8;
/** Bump when link algorithm changes so stale opportunities are not reused */
const INTERNAL_LINKS_CACHE_VERSION = 10;

/** In-process cache of data/internalLinks.json (avoids read+parse per request) */
let linkCacheMemory = null;
let linkCacheFileMtimeMs = 0;
let linkCacheSaveTimer = null;
/** Per-process memo of analyzePost results (same article rendered multiple times per request) */
const analyzePostMemo = new Map();

/** Markdown before `## Original Press Release` only (term extraction + injection). */
const OPR_HEADING_RE = /(?:^|\r?\n)##\s+Original\s+Press\s+Release\s*\r?\n/i;

/** Generic terms to skip in extraction and tag-driven anchor selection */
const COMMON_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by', 'from', 'as',
  'is', 'was', 'are', 'were', 'be', 'been', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would',
  'could', 'should', 'may', 'might', 'can', 'this', 'that', 'these', 'those', 'it', 'its', 'they', 'them',
  'their', 'we', 'our', 'us', 'i', 'me', 'my', 'he', 'him', 'his', 'she', 'her', 'you', 'your',
  'company', 'companies', 'brewery', 'breweries', 'brewing', 'beer', 'beers', 'first', 'original',
  'production', 'producing', 'made', 'make', 'making', 'drink', 'drinking', 'location', 'located',
  'opened', 'opening', 'founded', 'founder', 'owners', 'owned', 'business', 'brand', 'product',
  'products', 'offering', 'offerings', 'style', 'styles', 'tasting', 'taste', 'flavor', 'flavors',
  'ever', 'never', 'always', 'sometimes', 'often', 'rarely', 'complete', 'completely', 'full', 'fully',
  'total', 'totally', 'all', 'any', 'some', 'many', 'much', 'more', 'most', 'less', 'least', 'very',
  'quite', 'rather', 'really', 'actually', 'certainly', 'definitely', 'absolutely', 'exactly',
  'miles', 'glass', 'window', 'real', 'time', 'times', 'country', 'countries', 'state', 'states',
  'part', 'parts', 'place', 'places', 'way', 'ways', 'thing', 'things', 'man', 'men', 'woman', 'women',
  'child', 'children', 'people', 'person', 'group', 'groups', 'hand', 'hands', 'day', 'days',
  'night', 'nights', 'morning', 'evening', 'week', 'weeks', 'month', 'months', 'year', 'years',
  'water', 'air', 'fire', 'earth', 'sun', 'moon', 'star', 'stars', 'light', 'dark', 'space',
  'where', 'when', 'what', 'how', 'why', 'who', 'whom', 'whose', 'which', 'whether',
  'park', 'parks', 'street', 'road', 'avenue', 'drive', 'area', 'region', 'city', 'town',
  'after', 'before', 'during', 'while', 'since', 'until', 'ago', 'earlier', 'later', 'soon', 'now',
  'today', 'tomorrow', 'yesterday', 'then', 'next', 'last', 'final', 'finally', 'initial', 'initially',
  'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth',
  'into', 'through', 'over', 'under', 'above', 'below', 'between', 'among', 'within', 'without',
  'across', 'along', 'around', 'behind', 'beside', 'beyond', 'inside', 'outside', 'near', 'far',
  'said', 'says', 'told', 'tell', 'came', 'come', 'went', 'go', 'gone', 'saw', 'see', 'seen',
  'took', 'take', 'taken', 'got', 'get', 'gotten', 'gave', 'give', 'given',
  'began', 'begin', 'begun', 'knew', 'know', 'known', 'thought', 'think', 'felt', 'feel',
  'found', 'find', 'asked', 'ask', 'seemed', 'seem', 'looked', 'look', 'called', 'call',
  'used', 'use', 'worked', 'work', 'became', 'become', 'left', 'leave', 'put',
  'mean', 'meant', 'kept', 'keep', 'let', 'helped', 'help', 'showed', 'show', 'shown',
  'heard', 'hear', 'played', 'play', 'ran', 'run', 'moved', 'move',
  'lived', 'live', 'believed', 'believe', 'brought', 'bring', 'happened', 'happen',
  'stood', 'stand', 'lost', 'lose', 'paid', 'pay', 'met', 'meet',
  'included', 'include', 'continued', 'continue', 'set', 'learned', 'learn', 'changed', 'change',
  'watched', 'watch', 'followed', 'follow', 'stopped', 'stop', 'created', 'create',
  'spoke', 'speak', 'spoken', 'read', 'allowed', 'allow', 'added', 'add', 'spent', 'spend',
  'grew', 'grow', 'grown', 'walked', 'walk', 'offered', 'offer', 'remembered', 'remember',
  'loved', 'love', 'considered', 'consider', 'appeared', 'appear', 'bought', 'buy',
  'waited', 'wait', 'served', 'serve', 'sent', 'send', 'expected', 'expect',
  'built', 'build', 'stayed', 'stay', 'fell', 'fall', 'fallen', 'cut', 'reached', 'reach',
  'suggested', 'suggest', 'raised', 'raise', 'passed', 'pass', 'sold', 'sell',
  'required', 'require', 'reported', 'report', 'decided', 'decide', 'pulled', 'pull',
  'returned', 'return', 'explained', 'explain', 'carried', 'carry', 'developed', 'develop',
  'news', 'drove', 'drive', 'driven', 'broke', 'break', 'broken', 'received', 'receive',
  'agreed', 'agree', 'supported', 'support', 'removed', 'remove',
  'described', 'describe', 'discovered', 'discover', 'written', 'write', 'joined', 'join',
  'reduced', 'reduce', 'established', 'establish', 'worn', 'wear',
  'hit', 'beat', 'beaten', 'rose', 'rise', 'risen', 'ate', 'eat', 'eaten',
  'led', 'lead', 'understood', 'understand', 'drew', 'draw',
  'industry', 'other', 'distribution'
]);

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Strip HTML tags but preserve inner text (for term extraction).
 * @param {string} md
 * @returns {string}
 */
function htmlToPlainText(md) {
  if (!md || typeof md !== 'string') return '';
  return md
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * @param {string} markdown
 * @returns {{ editorial: string, rest: string }}
 */
function splitEditorialAndRest(markdown) {
  if (!markdown || typeof markdown !== 'string') {
    return { editorial: '', rest: '' };
  }
  const m = markdown.match(OPR_HEADING_RE);
  if (!m || m.index == null) {
    return { editorial: markdown, rest: '' };
  }
  const idx = m.index;
  return {
    editorial: markdown.slice(0, idx),
    rest: markdown.slice(idx)
  };
}

/** Title contribution only (0 or 0.4), shared by confidence and single-word gate. */
function titleMatchScore(term, targetPost) {
  const termLower = term.toLowerCase();
  if (!targetPost.title) return 0;
  const titleLower = targetPost.title.toLowerCase();
  if (!titleLower.includes(termLower)) return 0;
  if (termLower.length >= 5 || new RegExp(`\\b${escapeRegExp(termLower)}\\b`, 'i').test(targetPost.title)) {
    return 0.4;
  }
  return 0;
}

function isSingleWordTerm(term) {
  return typeof term === 'string' && !/\s/.test(term.trim());
}

/**
 * Document order first; longer phrases tiebreak at the same position.
 * @param {Array<{ term: string, position: number }>} terms
 */
function sortTermsDocumentOrder(terms) {
  return [...terms].sort((a, b) => {
    const posDiff = (a.position || 0) - (b.position || 0);
    if (posDiff !== 0) return posDiff;
    const aw = String(a.term).includes(' ') ? String(a.term).trim().split(/\s+/).length : 1;
    const bw = String(b.term).includes(' ') ? String(b.term).trim().split(/\s+/).length : 1;
    return bw - aw;
  });
}

function capAutoLinks(links) {
  if (!Array.isArray(links) || links.length <= MAX_AUTO_LINKS) return links || [];
  return links.slice(0, MAX_AUTO_LINKS);
}

function currentContentFingerprint() {
  return getContentMtimeFingerprint();
}

function isPostCacheKey(key) {
  return typeof key === 'string' && key !== CACHE_META_KEY;
}

/**
 * Drop all per-post link entries when content/blog changes (same fingerprint as loadAllPosts).
 * @param {Object} cache
 * @returns {Object}
 */
function syncCacheWithContentFingerprint(cache) {
  const obj = cache && typeof cache === 'object' ? cache : {};
  const current = currentContentFingerprint();
  const stored = obj[CACHE_META_KEY] && obj[CACHE_META_KEY].contentFingerprint;

  if (stored === current) {
    linkCacheMemory = obj;
    return obj;
  }

  analyzePostMemo.clear();
  const fresh = { [CACHE_META_KEY]: { contentFingerprint: current } };
  linkCacheMemory = fresh;

  if (stored != null && stored !== current) {
    if (linkCacheSaveTimer) {
      clearTimeout(linkCacheSaveTimer);
      linkCacheSaveTimer = null;
    }
    try {
      const dataDir = path.dirname(LINK_CACHE_FILE);
      if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
      }
      fs.writeFileSync(LINK_CACHE_FILE, JSON.stringify(fresh, null, 2));
      linkCacheFileMtimeMs = fs.statSync(LINK_CACHE_FILE).mtimeMs;
    } catch (error) {
      console.error('Error resetting link cache after content change:', error.message);
      linkCacheFileMtimeMs = 0;
    }
  }

  return fresh;
}

function touchCacheMeta(cache) {
  if (!cache[CACHE_META_KEY]) {
    cache[CACHE_META_KEY] = {};
  }
  cache[CACHE_META_KEY].contentFingerprint = currentContentFingerprint();
}

function loadLinkCache() {
  try {
    if (!fs.existsSync(LINK_CACHE_FILE)) {
      linkCacheMemory = syncCacheWithContentFingerprint(linkCacheMemory || {});
      return linkCacheMemory;
    }
    const st = fs.statSync(LINK_CACHE_FILE);
    if (linkCacheMemory && st.mtimeMs === linkCacheFileMtimeMs) {
      return syncCacheWithContentFingerprint(linkCacheMemory);
    }
    const content = fs.readFileSync(LINK_CACHE_FILE, 'utf8');
    linkCacheMemory = syncCacheWithContentFingerprint(JSON.parse(content));
    linkCacheFileMtimeMs = st.mtimeMs;
    return linkCacheMemory;
  } catch (error) {
    console.error('Error loading link cache:', error.message);
    linkCacheMemory = syncCacheWithContentFingerprint(linkCacheMemory || {});
    return linkCacheMemory;
  }
}

function saveLinkCache(cache) {
  linkCacheMemory = cache;
  if (linkCacheSaveTimer) clearTimeout(linkCacheSaveTimer);
  linkCacheSaveTimer = setTimeout(flushLinkCacheToDisk, 400);
}

function flushLinkCacheToDisk() {
  linkCacheSaveTimer = null;
  if (!linkCacheMemory) return;
  try {
    const dataDir = path.dirname(LINK_CACHE_FILE);
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    fs.writeFileSync(LINK_CACHE_FILE, JSON.stringify(linkCacheMemory, null, 2));
    try {
      linkCacheFileMtimeMs = fs.statSync(LINK_CACHE_FILE).mtimeMs;
    } catch (_) {
      /* ignore */
    }
  } catch (error) {
    console.error('Error saving link cache:', error.message);
  }
}

/**
 * Plain text for term extraction from editorial markdown.
 * @param {string} bodyForTerms
 * @returns {string}
 */
function editorialPlainTextForTerms(bodyForTerms) {
  return htmlToPlainText(bodyForTerms)
    .replace(/[#*_`\[\]()]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extract potential link terms from article content
 * @param {string} content - Article content (plain text)
 * @param {Array} existingLinks - Already linked terms to exclude
 * @returns {Array} Array of terms with positions
 */
function extractTerms(content, existingLinks = []) {
  const terms = [];
  const existingSet = new Set(existingLinks.map((l) => l.term.toLowerCase()));

  const paragraphs = content.split(/\n\n+|\r\n\r\n+/);
  let charOffset = 0;

  paragraphs.forEach((paragraph, pIndex) => {
    const words = paragraph.split(/\s+/);
    let charPos = 0;

    for (let i = 0; i < words.length; i++) {
      const word = words[i];
      const searchStart = paragraph.substring(charPos);
      const wordIndexInSearch = searchStart.indexOf(word);
      if (wordIndexInSearch === -1) continue;

      const wordStart = charPos + wordIndexInSearch;
      const cleanWord = word.toLowerCase().replace(/[^\w]/g, '');

      if (cleanWord.length >= 5 && !COMMON_WORDS.has(cleanWord) && !existingSet.has(cleanWord)) {
        terms.push({
          term: word.replace(/[^\w-]/g, ''),
          position: charOffset + wordStart,
          paragraphIndex: pIndex,
          wordIndex: i
        });
      }

      for (let len = 2; len <= 4 && i + len <= words.length; len++) {
        const phraseWords = words.slice(i, i + len);
        const firstWord = phraseWords[0].toLowerCase().replace(/[^\w]/g, '');
        const lastWord = phraseWords[phraseWords.length - 1].toLowerCase().replace(/[^\w]/g, '');

        if (len === 2 && (COMMON_WORDS.has(firstWord) || COMMON_WORDS.has(lastWord))) {
          continue;
        }

        const phrase = phraseWords.join(' ');
        const cleanPhrase = phrase.replace(/[^\w\s-]/g, '').trim();

        if (cleanPhrase.length >= 6 && !existingSet.has(cleanPhrase.toLowerCase())) {
          const hasMeaningfulWord = phraseWords.some((w) => {
            const clean = w.toLowerCase().replace(/[^\w]/g, '');
            return clean.length > 2 && !COMMON_WORDS.has(clean);
          });

          if (hasMeaningfulWord) {
            terms.push({
              term: cleanPhrase,
              position: charOffset + wordStart,
              paragraphIndex: pIndex,
              wordIndex: i
            });
          }
        }
      }

      charPos = wordStart + word.length;
    }

    charOffset += paragraph.length + 2;
  });

  const seen = new Set();
  return terms.filter((t) => {
    const key = t.term.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function calculateConfidence(term, targetPost, sourcePost) {
  let score = 0;
  const termLower = term.toLowerCase();

  score += titleMatchScore(term, targetPost);

  if (targetPost.tags && targetPost.tags.length) {
    const tagHit = targetPost.tags.some((tag) => {
      const t = String(tag == null ? '' : tag).toLowerCase();
      if (!t) return false;
      if (/\s/.test(termLower)) {
        return t.includes(termLower) || termLower.includes(t);
      }
      if (t === termLower) return true;
      return new RegExp(`\\b${escapeRegExp(termLower)}\\b`, 'i').test(tag);
    });
    if (tagHit) {
      score += 0.3;
    }
  }

  if (targetPost.slug && targetPost.slug.toLowerCase().includes(termLower.replace(/\s+/g, '-'))) {
    score += 0.2;
  }

  if (targetPost.excerpt) {
    const exLower = targetPost.excerpt.toLowerCase();
    if (exLower.includes(termLower)) {
      if (termLower.length >= 5 || new RegExp(`\\b${escapeRegExp(termLower)}\\b`, 'i').test(targetPost.excerpt)) {
        score += 0.1;
      }
    }
  }

  if (sourcePost.section && targetPost.section) {
    const sourceCategory = sourcePost.section.split('/')[0];
    const targetCategory = targetPost.section.split('/')[0];
    if (sourceCategory === targetCategory) {
      score += 0.15;
    }
  }

  if (sourcePost.section && targetPost.section) {
    const sourceType = sourcePost.section.split('/')[1];
    const targetType = targetPost.section.split('/')[1];
    if (sourceType && sourceType === targetType) {
      score += 0.05;
    }
  }

  return Math.min(score, 1.0);
}

function findLinkTargets(term, sourcePost, allPosts) {
  const targets = [];

  allPosts.forEach((targetPost) => {
    if (samePost(targetPost, sourcePost)) return;

    const confidence = calculateConfidence(term, targetPost, sourcePost);
    if (isSingleWordTerm(term) && titleMatchScore(term, targetPost) < 0.4) return;

    if (confidence >= MIN_CONFIDENCE) {
      targets.push({
        post: targetPost,
        confidence,
        url: getPostUrl(targetPost)
      });
    }
  });

  return targets.sort((a, b) => b.confidence - a.confidence);
}

/**
 * Score a target post for tag-driven linking (same weights as getRelatedPosts).
 */
function scoreTargetForTags(sourcePost, targetPost) {
  let score = 0;
  const sourceTags = sourcePost.tags || [];
  const targetTags = targetPost.tags || [];
  const matchingTags = sourceTags.filter((tag) => targetTags.includes(tag));
  score += matchingTags.length * 3;

  const sourceSection = sourcePost.section || '';
  const targetSection = targetPost.section || '';
  const sourceParts = sourceSection.split('/');
  const targetParts = targetSection.split('/');
  if (sourceParts[0] && sourceParts[0] === targetParts[0]) score += 2;
  if (sourceParts[1] && sourceParts[1] === targetParts[1]) score += 1;

  return { score, matchingTags };
}

function getHtmlRegions(md) {
  const htmlRegions = [];
  const htmlTagRegex = /<[^>]+>/g;
  let hm;
  while ((hm = htmlTagRegex.exec(md)) !== null) {
    htmlRegions.push({ start: hm.index, end: hm.index + hm[0].length });
  }
  return htmlRegions;
}

/**
 * Build anchor candidates for a target (longest/most specific first).
 */
function buildAnchorCandidates(sourcePost, targetPost) {
  const candidates = [];
  const seen = new Set();

  const add = (term) => {
    const t = String(term || '').trim();
    if (!t || t.length < 4) return;
    const key = t.toLowerCase();
    if (seen.has(key) || COMMON_WORDS.has(key)) return;
    seen.add(key);
    candidates.push(t);
  };

  const sourceTagSet = new Set((sourcePost.tags || []).map((t) => String(t).toLowerCase()));
  const matchingTags = (targetPost.tags || [])
    .filter((t) => sourceTagSet.has(String(t).toLowerCase()))
    .sort((a, b) => String(b).length - String(a).length);
  for (const tag of matchingTags) add(tag);

  const titleWords = (targetPost.title || '').split(/\s+/);
  for (const raw of titleWords) {
    const w = raw.replace(/[^\w-]/g, '');
    if (w.length >= 5 && !COMMON_WORDS.has(w.toLowerCase())) add(w);
  }

  if (targetPost.slug) {
    const slugParts = targetPost.slug.split('-').filter((p) => p.length >= 4 && !COMMON_WORDS.has(p));
    if (slugParts.length >= 2) {
      add(slugParts.slice(0, 2).join(' '));
    }
    if (slugParts.length >= 3) {
      add(slugParts.slice(0, 3).join(' '));
    }
  }

  return candidates;
}

/**
 * Tag-driven link opportunities (primary matcher).
 */
function generateLinksFromTags(sourcePost, eligibleTargets, editorialMd, state) {
  const { mdRegions, htmlRegions, usedRanges, usedTerms, usedTargets, linkOpportunities } = state;

  const scored = eligibleTargets
    .filter((p) => !samePost(p, sourcePost))
    .map((p) => ({ post: p, ...scoreTargetForTags(sourcePost, p) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, TOP_TAG_TARGETS);

  for (const row of scored) {
    if (linkOpportunities.length >= MAX_AUTO_LINKS) break;
    if (usedTargets.has(postIdentityKey(row.post))) continue;

    const anchors = buildAnchorCandidates(sourcePost, row.post);
    for (const anchor of anchors) {
      if (usedTerms.has(anchor.toLowerCase())) continue;
      const span = findFirstInjectableSpan(editorialMd, anchor, mdRegions, usedRanges, htmlRegions);
      if (!span) continue;

      linkOpportunities.push({
        term: span.actual,
        targetSlug: row.post.slug,
        targetSection: row.post.section,
        targetTitle: row.post.title,
        confidence: Math.min(1, row.score / 10),
        url: getPostUrl(row.post),
        position: span.start,
        paragraphIndex: 0,
        source: 'tags'
      });

      usedTerms.add(span.actual.toLowerCase());
      usedTargets.add(postIdentityKey(row.post));
      usedRanges.push({ start: span.start, end: span.end });
      break;
    }
  }

  return linkOpportunities;
}

/**
 * Term-matching fallback (fills remaining slots after tag pass).
 */
function generateLinksFromTerms(sourcePost, eligibleTargets, plainText, editorialMd, state) {
  const { mdRegions, htmlRegions, usedRanges, usedTerms, usedTargets, linkOpportunities } = state;
  const terms = sortTermsDocumentOrder(extractTerms(plainText, linkOpportunities));

  let termsEvaluated = 0;
  for (const termData of terms) {
    if (linkOpportunities.length >= MAX_AUTO_LINKS) break;
    if (termsEvaluated >= MAX_TERMS_TO_EVALUATE) break;

    const term = termData.term;
    if (usedTerms.has(term.toLowerCase())) continue;

    termsEvaluated += 1;
    const targets = findLinkTargets(term, sourcePost, eligibleTargets);
    if (targets.length === 0) continue;

    const bestTarget = targets[0];
    if (usedTargets.has(postIdentityKey(bestTarget.post))) continue;

    const span = findFirstInjectableSpan(editorialMd, term, mdRegions, usedRanges, htmlRegions);
    if (!span) continue;

    linkOpportunities.push({
      term: span.actual,
      targetSlug: bestTarget.post.slug,
      targetSection: bestTarget.post.section,
      targetTitle: bestTarget.post.title,
      confidence: bestTarget.confidence,
      url: bestTarget.url,
      position: termData.position,
      paragraphIndex: termData.paragraphIndex,
      source: 'terms'
    });

    usedTerms.add(span.actual.toLowerCase());
    usedTargets.add(postIdentityKey(bestTarget.post));
    usedRanges.push({ start: span.start, end: span.end });
  }

  return linkOpportunities;
}

/**
 * Generate internal link opportunities for an article (hybrid: tags first, terms fallback).
 */
function generateLinks(sourcePost, allPosts) {
  const rawContent = sourcePost.body || sourcePost.content || '';
  if (!rawContent) return [];

  const { editorial, rest } = splitEditorialAndRest(rawContent);
  const hasOprBlock = rest.length > 0;
  const editorialMd = hasOprBlock ? editorial : rawContent;
  const plainText = editorialPlainTextForTerms(hasOprBlock ? editorial : rawContent);

  if (!plainText) return [];

  const eligibleTargets = allPosts.filter(getInternalLinkTargetPredicate(sourcePost));
  const mdRegions = getMarkdownLinkRegions(editorialMd);
  const htmlRegions = getHtmlRegions(editorialMd);

  const state = {
    mdRegions,
    htmlRegions,
    usedRanges: [],
    usedTerms: new Set(),
    usedTargets: new Set(),
    linkOpportunities: []
  };

  generateLinksFromTags(sourcePost, eligibleTargets, editorialMd, state);
  generateLinksFromTerms(sourcePost, eligibleTargets, plainText, editorialMd, state);

  return capAutoLinks(state.linkOpportunities);
}

/**
 * Diagnose why a post got N links (for scripts/diagnose-content-linker.mjs).
 */
function diagnosePost(sourcePost, allPosts) {
  const rawContent = sourcePost.body || sourcePost.content || '';
  if (!rawContent) {
    return { links: [], reason: 'no_body' };
  }

  const { editorial, rest } = splitEditorialAndRest(rawContent);
  const hasOprBlock = rest.length > 0;
  const editorialMd = hasOprBlock ? editorial : rawContent;
  const plainText = editorialPlainTextForTerms(hasOprBlock ? editorial : rawContent);

  if (!plainText) {
    return { links: [], reason: 'no_editorial_text', editorialLen: editorialMd.length };
  }

  const links = generateLinks(sourcePost, allPosts);
  if (links.length > 0) {
    return { links, reason: 'ok' };
  }

  const eligibleTargets = allPosts.filter(getInternalLinkTargetPredicate(sourcePost));
  const tagScored = eligibleTargets
    .filter((p) => p.slug !== sourcePost.slug)
    .map((p) => ({ post: p, ...scoreTargetForTags(sourcePost, p) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score);

  if (tagScored.length === 0 && extractTerms(plainText).length === 0) {
    return { links: [], reason: 'no_confident_match', plainTextLen: plainText.length };
  }

  const mdRegions = getMarkdownLinkRegions(editorialMd);
  const htmlRegions = getHtmlRegions(editorialMd);
  let hadMatchNoSpan = false;

  for (const row of tagScored.slice(0, TOP_TAG_TARGETS)) {
    for (const anchor of buildAnchorCandidates(sourcePost, row.post)) {
      const span = findFirstInjectableSpan(editorialMd, anchor, mdRegions, [], htmlRegions);
      if (span) {
        hadMatchNoSpan = true;
        break;
      }
    }
  }

  if (!hadMatchNoSpan) {
    const terms = sortTermsDocumentOrder(extractTerms(plainText)).slice(0, MAX_TERMS_TO_EVALUATE);
    for (const termData of terms) {
      const targets = findLinkTargets(termData.term, sourcePost, eligibleTargets);
      if (targets.length > 0) {
        const span = findFirstInjectableSpan(editorialMd, termData.term, mdRegions, [], htmlRegions);
        if (!span) {
          return { links: [], reason: 'no_injectable_span', sampleTerm: termData.term };
        }
        hadMatchNoSpan = true;
      }
    }
  }

  return {
    links: [],
    reason: hadMatchNoSpan ? 'no_injectable_span' : 'no_confident_match',
    plainTextLen: plainText.length,
    tagCandidates: tagScored.length
  };
}

function getMarkdownLinkRegions(md) {
  const regions = [];
  const re = /!?\[((?:[^\[\]]|\[[^\]]*\])*)\]\([^)]*\)/g;
  let m;
  while ((m = re.exec(md)) !== null) {
    regions.push({ start: m.index, end: m.index + m[0].length });
  }
  return regions;
}

function rangesOverlap(aStart, aEnd, bStart, bEnd) {
  return !(aEnd <= bStart || aStart >= bEnd);
}

function posInsideAnyRegion(pos, regions) {
  return regions.some((r) => pos >= r.start && pos < r.end);
}

function findFirstInjectableSpan(md, term, mdRegions, usedRanges, htmlRegions) {
  const escaped = escapeRegExp(term);
  const re = new RegExp(`(?<![\\w-])${escaped}(?![\\w-])`, 'gi');
  let m;
  while ((m = re.exec(md)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (mdRegions.some((r) => rangesOverlap(start, end, r.start, r.end))) continue;
    if (usedRanges.some((r) => rangesOverlap(start, end, r.start, r.end))) continue;
    if (posInsideAnyRegion(start, htmlRegions)) continue;
    return { start, end, actual: m[0] };
  }
  return null;
}

function injectLinksIntoRegion(regionMd, links) {
  if (!links || links.length === 0) return regionMd;

  const htmlRegions = getHtmlRegions(regionMd);
  const mdRegions = getMarkdownLinkRegions(regionMd);
  const usedRanges = [];
  const planned = [];

  for (const link of links) {
    if (!link.term || !link.url) continue;
    const span = findFirstInjectableSpan(regionMd, link.term, mdRegions, usedRanges, htmlRegions);
    if (!span) continue;
    planned.push({
      start: span.start,
      end: span.end,
      actual: span.actual,
      url: link.url
    });
    usedRanges.push({ start: span.start, end: span.end });
  }

  planned.sort((a, b) => b.start - a.start);

  let result = regionMd;
  for (const p of planned) {
    const linkMarkdown = `[${p.actual}](${p.url})`;
    result = result.substring(0, p.start) + linkMarkdown + result.substring(p.end);
  }

  return result;
}

function injectLinks(content, links) {
  if (!links || links.length === 0) return content;
  const { editorial, rest } = splitEditorialAndRest(content);
  if (!rest) {
    return injectLinksIntoRegion(content, links);
  }
  return injectLinksIntoRegion(editorial, links) + rest;
}

function analyzePost(post, allPosts) {
  if (!post || !post.slug) {
    console.warn('[contentLinker] analyzePost called without valid post');
    return [];
  }

  const section = post.section || 'uncategorized';
  const cacheKey = `v${INTERNAL_LINKS_CACHE_VERSION}:${section}/${post.slug}`;

  if (analyzePostMemo.has(cacheKey)) {
    return analyzePostMemo.get(cacheKey);
  }

  const cache = loadLinkCache();

  if (cache[cacheKey] && cache[cacheKey].lastUpdated) {
    const cacheDate = new Date(cache[cacheKey].lastUpdated);
    const postDate = post.date ? new Date(post.date) : null;

    const cacheTime = isNaN(cacheDate.getTime()) ? 0 : cacheDate.getTime();
    const postTime = !postDate || isNaN(postDate.getTime()) ? 0 : postDate.getTime();

    if (postTime === 0 || cacheTime >= postTime) {
      const cached = capAutoLinks(cache[cacheKey].links);
      analyzePostMemo.set(cacheKey, cached);
      return cached;
    }
  }

  const links = generateLinks(post, allPosts);

  touchCacheMeta(cache);
  cache[cacheKey] = {
    links: links || [],
    lastUpdated: new Date().toISOString()
  };

  saveLinkCache(cache);
  analyzePostMemo.set(cacheKey, links);

  return links;
}

function invalidateCache(section, slug) {
  const cache = loadLinkCache();
  const cacheKey = `v${INTERNAL_LINKS_CACHE_VERSION}:${section}/${slug}`;

  analyzePostMemo.delete(cacheKey);
  if (cache[cacheKey]) {
    delete cache[cacheKey];
    saveLinkCache(cache);
  }
}

function invalidateAllCache() {
  analyzePostMemo.clear();
  linkCacheMemory = {};
  linkCacheFileMtimeMs = 0;
  if (linkCacheSaveTimer) {
    clearTimeout(linkCacheSaveTimer);
    linkCacheSaveTimer = null;
  }
  try {
    if (fs.existsSync(LINK_CACHE_FILE)) {
      fs.unlinkSync(LINK_CACHE_FILE);
    }
  } catch (error) {
    console.error('Error clearing link cache:', error.message);
  }
}

module.exports = {
  analyzePost,
  injectLinks,
  generateLinks,
  generateLinksFromTags,
  calculateConfidence,
  diagnosePost,
  invalidateCache,
  invalidateAllCache,
  loadLinkCache,
  saveLinkCache,
  getPostUrl,
  htmlToPlainText,
  editorialPlainTextForTerms
};
