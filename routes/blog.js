/**
 * Blog routes - server-rendered HTML at root
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const blogService = require('../services/blog');
const { buildPersonSameAs, SITE_ORIGIN_DEFAULT } = require('../services/authorStructuredData');
const {
  slugifyAuthor,
  isIndustryPress,
  isGatewaySection,
  getPostUrl,
  getEvergreenSidebarPosts,
  getGatewayPillarSidebarPosts,
  getRecentIndustryPressByCategory,
  sortPostsByDateDesc
} = blogService;
const { layout, escapeHtml } = require('../templates/blog-layout');
const { renderLeadMagnetGate } = require('../templates/lead-magnet-gate');
const { splitEmailGateBody } = require('../services/leadMagnet/splitBody');
const { postPathFromPost } = require('../services/leadMagnet/posts');
const { loadLastSnapshot, saveSnapshot, getChanges } = require('../services/snapshotTracker');
const { submitToIndexNow } = require('../services/indexNow');

/** Allow only http(s) URLs for section landing external links. */
function sanitizePublicUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.href;
  } catch {
    return '';
  }
}

function escapeXml(s) {
  if (!s || typeof s !== 'string') return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function authorLinkHtml(author, siteName) {
  const display = author || siteName || '';
  if (!display) return '';
  const slug = slugifyAuthor(display);
  if (!slug) return escapeHtml(display);
  return `<a href="/author/${escapeHtml(slug)}" class="text-accent">${escapeHtml(display)}</a>`;
}



function sanitizeHttpUrlForAttr(raw) {
  if (!raw || typeof raw !== 'string') return '';
  try {
    const u = new URL(raw.trim());
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.href;
  } catch (_) {}
  return '';
}

/** XSS-safe Sources block for Brave citation URLs from frontmatter */
function braveSourcesSectionHtml(citations) {
  if (!Array.isArray(citations) || citations.length === 0) return '';
  const items = citations
    .map((c) => {
      const href = sanitizeHttpUrlForAttr(c.url);
      if (!href) return '';
      const label = (c.title && String(c.title).trim()) || href;
      return `<li class="article-sources__item"><a href="${escapeHtml(href)}" class="article-sources__link" rel="nofollow noopener noreferrer" target="_blank">${escapeHtml(label)}</a></li>`;
    })
    .filter(Boolean);
  if (!items.length) return '';
  return `<aside class="article-sources not-prose my-10 border border-slate-200 rounded-lg p-6 bg-slate-50" aria-label="External sources">
  <h2 class="font-['Bebas_Neue'] text-xl text-slate-900 mb-3">Sources</h2>
  <ol class="article-sources__list list-decimal list-inside space-y-2 text-sm text-slate-700">${items.join('')}</ol>
</aside>`;
}

/**
 * Renders post body; inserts Sources between editorial content and Original Press Release when split marker exists.
 * Email-gated posts only render the preview portion of the markdown (server-side).
 */
function renderArticleBodyHtml(post, allPosts) {
  let body = post.body;
  if (post.emailGate && post.leadMagnetPdf) {
    const split = splitEmailGateBody(body, post.emailGatePreviewSections);
    if (split.gated) {
      body = split.preview;
    } else {
      console.warn(
        `[lead-magnet] "${post.title}": add <!-- email-gate --> or more ## sections; applying safe preview trim.`
      );
      const firstH2 = body.search(/^##\s+/m);
      if (firstH2 > 0) {
        body = body.slice(0, firstH2).trimEnd();
      } else if (body.length > 4500) {
        body = `${body.slice(0, 4500).trimEnd()}\n\n…`;
      }
    }
  }
  const renderPost = body === post.body ? post : { ...post, body };
  const cites = renderPost.braveCitations;
  if (!cites || cites.length === 0 || !ORIGINAL_PRESS_SPLIT.test(body)) {
    return blogService.renderMarkdownWithLinks(body, renderPost, allPosts);
  }
  const parts = body.split(ORIGINAL_PRESS_SPLIT);
  if (parts.length < 2) {
    return blogService.renderMarkdownWithLinks(body, renderPost, allPosts);
  }
  const before = parts[0];
  const prRest = parts.slice(1).join('');
  if (/\*\*Sources consulted \(web research\):\*\*/.test(prRest)) {
    return blogService.renderMarkdownWithLinks(body, renderPost, allPosts);
  }
  const htmlBefore = blogService.renderMarkdownWithLinks(before, renderPost, allPosts);
  const htmlPr = blogService.renderMarkdownWithLinks(`## Original Press Release\n${prRest}`, renderPost, allPosts);
  return htmlBefore + braveSourcesSectionHtml(cites) + htmlPr;
}

/** Sticky sidebar list rows for article pages (evergreen + recent press). */
function articleSidebarPostRowsHtml(posts) {
  return posts
    .map((p) => {
      const isIndustry = isIndustryPress(p.section);
      const thumbImg = isIndustry ? '/images/pressicon.avif' : (p.leadImage || p.coverImage || p.listImage);
      const imgClass = isIndustry ? 'w-full h-full object-contain p-1' : 'w-full h-full object-cover group-hover:scale-110 transition duration-300';
      const imgBgClass = isIndustry ? 'bg-slate-50' : 'bg-slate-200';
      const postUrl = getPostUrl(p);
      return `<li class="group">
    <a href="${escapeHtml(postUrl)}" class="flex gap-3">
      ${thumbImg ? `<div class="w-16 h-16 flex-shrink-0 rounded overflow-hidden ${imgBgClass}"><img src="${escapeHtml(thumbImg)}" alt="" class="${imgClass}"></div>` : '<div class="w-16 h-16 flex-shrink-0 rounded bg-slate-200 flex items-center justify-center text-slate-400 text-xs">—</div>'}
      <div class="flex-1 min-w-0">
        <h4 class="font-medium text-sm text-slate-800 group-hover:text-red-600 transition line-clamp-2">${escapeHtml(p.title)}</h4>
        <p class="text-xs text-slate-400 mt-1">${escapeHtml(p.date || '')}</p>
      </div>
    </a>
  </li>`;
    })
    .join('');
}

/** Shared article card for homepage section rails, section grids, and /search results */
function postGridCardHtml(p, siteName, sectionLinks) {
  let sectionLabel = '';
  if (sectionLinks && sectionLinks.length) {
    for (const s of sectionLinks) {
      if (s.key === p.section) {
        sectionLabel = s.label;
        break;
      }
      if (s.children) {
        const childLabel = s.children.find((c) => c.key === p.section)?.label;
        if (childLabel) {
          sectionLabel = childLabel;
          break;
        }
      }
    }
    if (!sectionLabel) sectionLabel = blogService.SECTION_LABELS[p.section] || '';
  }
  const isIndustry = isIndustryPress(p.section);
  const thumbImg = isIndustry ? '/images/pressicon.avif' : (p.leadImage || p.coverImage || p.listImage);
  const imgContainerClass = isIndustry ? 'aspect-square bg-slate-50 p-4' : 'aspect-video';
  const imgClass = isIndustry ? 'w-full h-full object-contain' : 'w-full h-full object-cover group-hover:scale-105 transition duration-300';
  return `<article class="bg-white rounded-xl shadow-sm overflow-hidden hover:shadow-lg transition group relative">
  <div class="${imgContainerClass} overflow-hidden">
    ${thumbImg ? `<img src="${escapeHtml(thumbImg)}" alt="" class="${imgClass}" loading="lazy">` : '<div class="w-full h-full bg-slate-200 flex items-center justify-center text-slate-400">—</div>'}
  </div>
  <div class="p-4 space-y-2">
    ${sectionLabel ? `<span class="inline-block text-xs font-medium text-red-600 uppercase tracking-wider">${escapeHtml(sectionLabel)}</span>` : ''}
    <h3 class="font-['Bebas_Neue'] text-xl text-slate-900 transition line-clamp-2">
      <a href="${escapeHtml(getPostUrl(p))}" class="after:absolute after:inset-0 after:z-10 group-hover:text-red-600 transition">${escapeHtml(p.title)}</a>
    </h3>
    <p class="text-sm text-slate-600 line-clamp-2">${escapeHtml(p.excerpt || ((p.body || '').slice(0, 120) + '…'))}</p>
    <div class="flex items-center gap-2 text-xs text-slate-400 pt-2">
      <span class="text-slate-500 relative z-20">${authorLinkHtml(p.author, siteName)}</span>
      <span>·</span>
      <span>${escapeHtml(p.date || '')}</span>
    </div>
  </div>
</article>`;
}

function normalizeQueryString(param) {
  if (param == null) return '';
  const v = Array.isArray(param) ? param[0] : param;
  return typeof v === 'string' ? v.trim() : String(v).trim();
}

/** True if If-None-Match matches our ETag (handles weak ETags and comma-separated lists). */
function clientEtagMatches(ifNoneMatch, etag) {
  const stripWeak = (s) => String(s || '').trim().replace(/^W\//i, '');
  const target = stripWeak(etag);
  if (!target || target === '*') return false;
  return String(ifNoneMatch || '')
    .split(',')
    .map((s) => stripWeak(s))
    .filter(Boolean)
    .some((p) => p === target);
}

/** Section pill label for nested config.sections (parent + children keys). */
function sectionLabelForSectionKey(sectionKey, sectionLinks) {
  for (const s of sectionLinks || []) {
    if (s.key === sectionKey) return s.label;
    if (s.children) {
      const child = s.children.find((c) => c.key === sectionKey);
      if (child) return child.label;
    }
  }
  return blogService.SECTION_LABELS[sectionKey] || '';
}

/**
 * Resolve homepage pin: full section path + slug (e.g. beer/brewery-deep-dive/article-slug) or short slug.
 */
function resolvePinnedPostFromId(posts, identifier) {
  const id = (identifier || '').trim();
  if (!id) return null;
  const parts = id.split('/').filter(Boolean);
  if (parts.length >= 3) {
    const slug = parts[parts.length - 1];
    const section = parts.slice(0, -1).join('/');
    const found = posts.find((p) => p.section === section && p.slug === slug);
    if (found) return found;
    console.warn('[blog] homeFeatured: no post for section/slug', id);
    return null;
  }
  const exact = posts.find((p) => p.slug === id);
  if (exact) return exact;
  const lastSeg = parts.length ? parts[parts.length - 1] : id;
  const loose = posts.find((p) => p.slug === lastSeg);
  if (loose) return loose;
  console.warn('[blog] homeFeatured: no post for slug', id);
  return null;
}

/**
 * Homepage hero: env HOME_FEATURED_SLUG > config.homeFeatured > featured frontmatter (non–industry-press) > newest non–industry-press.
 */
function resolveHomeFeaturedPost(posts, config) {
  const nonIndustry = posts;
  const rawPin = (process.env.HOME_FEATURED_SLUG || '').trim() || String(config.homeFeatured || '').trim();
  if (rawPin) {
    const pinned = resolvePinnedPostFromId(posts, rawPin);
    if (pinned) return pinned;
  }
  const featuredEditorial = nonIndustry.filter((p) => p.featured);
  if (featuredEditorial.length) return featuredEditorial[0];
  return nonIndustry[0] || null;
}

function samePost(a, b) {
  return !!(a && b && a.slug === b.slug && a.section === b.section);
}

/** Build schema.org FAQPage from normalized { question, answer }[] or null if empty */
function buildFaqPageSchema(faqItems) {
  if (!Array.isArray(faqItems) || faqItems.length === 0) return null;
  const mainEntity = faqItems.map(({ question, answer }) => ({
    '@type': 'Question',
    name: question,
    acceptedAnswer: {
      '@type': 'Answer',
      text: answer
    }
  }));
  // Omit @context here: merged into layout @graph, which already sets @context.
  return {
    '@type': 'FAQPage',
    mainEntity
  };
}

function siteBaseUrl(config) {
  return String(config.baseUrl || 'http://localhost:3080').replace(/\/$/, '');
}

module.exports = function blogRoutes(config) {
  const router = express.Router();
  const layoutOpts = { config };
  function mergeLayoutOpts(req, extra = {}) {
    return { ...layoutOpts, ...extra };
  }

  function denyUnlessDebugRoutes(req, res, next) {
    if (config.debugRoutes) return next();
    res.status(404).send('Not found');
  }

  // GET /:key.txt - IndexNow key verification endpoint
  // Serves the API key for Bing/Webmaster Tools verification
  // Key must be 8-128 chars, alphanumeric + dashes per IndexNow spec
  router.get('/:key.txt', (req, res) => {
    const requestedKey = req.params.key;
    const configuredKey = config.indexNow?.apiKey;
    const userAgent = req.get('User-Agent') || 'no-agent';
    const ip = req.ip || req.connection.remoteAddress || 'unknown';

    // Validate key format (8-128 chars, alphanumeric + dashes only)
    const validKeyPattern = /^[a-zA-Z0-9-]{8,128}$/;
    if (!validKeyPattern.test(requestedKey)) {
      console.log(`[IndexNow Key] Rejected invalid format from ${ip}`);
      return res.status(404).send('Not found');
    }

    // Only serve the key if it matches the configured key
    if (configuredKey && requestedKey === configuredKey) {
      console.log(`[IndexNow Key] Served verification file to ${ip} (UA: ${userAgent})`);
      // UTF-8 text file as required by IndexNow spec, no trailing newline
      res.set('Content-Type', 'text/plain; charset=utf-8');
      res.send(Buffer.from(configuredKey, 'utf8'));
    } else {
      console.log(`[IndexNow Key] Rejected mismatch from ${ip}`);
      res.status(404).send('Not found');
    }
  });

  // GET /indexnow-debug - Debug endpoint to verify IndexNow configuration
  router.get('/indexnow-debug', denyUnlessDebugRoutes, async (req, res) => {
    const configuredKey = config.indexNow?.apiKey;
    const keyLocation = config.indexNow?.keyLocation;
    const isEnabled = config.indexNow?.enabled;
    const host = config.indexNow?.host;

    // Show sample URLs that would be submitted
    const posts = blogService.loadAllPosts();
    const baseUrl = siteBaseUrl(config);
    const sampleUrls = [
      baseUrl + '/',
      ...posts.slice(0, 3).map(post => {
        const section = post.section || 'uncategorized';
        return `${baseUrl}/${section}/${post.slug}`;
      })
    ];

    let totalUrls = 4 + posts.length;
    try {
      totalUrls = (await getCurrentSitemapUrls()).length;
    } catch (_) {
      /* keep fallback */
    }

    res.json({
      enabled: isEnabled,
      hasKey: !!configuredKey,
      keyLength: configuredKey ? configuredKey.length : 0,
      keyLocation: keyLocation,
      keyFirstChars: configuredKey ? configuredKey.substring(0, 8) + '...' : null,
      testUrl: configuredKey ? `/${configuredKey}.txt` : null,
      host: host,
      baseUrl: baseUrl,
      sampleUrls: sampleUrls,
      totalUrls: totalUrls,
      envHost: process.env.INDEXNOW_HOST || 'not set (using default)'
    });
  });

  // GET /sitemap.xml - dynamic sitemap from blog posts + beer label directory
  router.get('/sitemap.xml', async (req, res) => {
    const baseUrl = siteBaseUrl(config);
    const today = new Date().toISOString().slice(0, 10);
    const posts = blogService.loadAllPosts();
    // Collect all section keys including hierarchical children
    const sectionKeys = [];
    (config.sections || []).forEach((s) => {
      sectionKeys.push(s.key);
      if (s.children) {
        s.children.forEach((child) => sectionKeys.push(child.key));
      }
    });

    const staticUrls = [
      { loc: '/', changefreq: 'weekly', priority: '1.0' },
      { loc: '/about', changefreq: 'monthly', priority: '0.7' },
      { loc: '/contact', changefreq: 'monthly', priority: '0.7' },
      { loc: '/pp', changefreq: 'monthly', priority: '0.5' },
      { loc: '/search', changefreq: 'weekly', priority: '0.6' },
      { loc: '/api-docs', changefreq: 'monthly', priority: '0.5' }
    ];

    const sectionUrls = sectionKeys.map((key) => ({
      loc: `/section/${key}`,
      changefreq: 'weekly',
      priority: '0.7'
    }));

    const postUrls = posts.map((p) => ({
      loc: getPostUrl(p),
      lastmod: p.date || '',
      changefreq: 'monthly',
      priority: '0.6'
    }));

    const authorSlugs = [...new Set(posts.map((p) => slugifyAuthor(p.author || config.siteName || '')).filter(Boolean))];
    const authorUrls = authorSlugs.map((slug) => ({
      loc: `/author/${slug}`,
      changefreq: 'weekly',
      priority: '0.5',
      lastmod: today
    }));

    const urlEntries = [
      ...staticUrls.map((u) => ({ ...u, lastmod: today })),
      ...sectionUrls.map((u) => ({ ...u, lastmod: today })),
      ...authorUrls,
      ...postUrls
    ];

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlEntries
  .map(
    (u) => `  <url>
    <loc>${escapeXml(baseUrl + u.loc)}</loc>
    <lastmod>${escapeXml(u.lastmod || today)}</lastmod>
    <changefreq>${escapeXml(u.changefreq)}</changefreq>
    <priority>${escapeXml(u.priority)}</priority>
  </url>`
  )
  .join('\n')}
</urlset>`;

    res.type('application/xml').send(xml);
  });

  // Helper function to generate current sitemap URLs
  async function getCurrentSitemapUrls() {
    const posts = blogService.loadAllPosts();
    const baseUrl = siteBaseUrl(config);
    const sectionKeys = [];
    (config.sections || []).forEach((s) => {
      sectionKeys.push(s.key);
      if (s.children) s.children.forEach((child) => sectionKeys.push(child.key));
    });
    const authorSlugs = [...new Set(posts.map((p) => slugifyAuthor(p.author || config.siteName || '')).filter(Boolean))];
    const core = [
      baseUrl + '/',
      baseUrl + '/about',
      baseUrl + '/contact',
      baseUrl + '/pp',
      baseUrl + '/search',
      baseUrl + '/api-docs',
      ...sectionKeys.map((key) => baseUrl + '/section/' + key),
      ...authorSlugs.map((slug) => baseUrl + '/author/' + slug),
      ...posts.map((post) => baseUrl + getPostUrl(post))
    ];
    return core.sort();
  }

  // Helper function to check and submit to IndexNow (returns result without sending HTTP response)
  async function checkAndSubmitToIndexNow(forceSubmit = false) {
    // Check if IndexNow is configured
    if (!config.indexNow || !config.indexNow.enabled) {
      return {
        success: false,
        error: 'IndexNow not enabled',
        submitted: false
      };
    }

    // Generate current sitemap URLs
    const currentUrls = await getCurrentSitemapUrls();

    // Load last snapshot
    const snapshot = loadLastSnapshot();

    // Get changes
    const changes = getChanges(currentUrls, snapshot);

    // Determine if we need to submit
    const hasChanges = changes.added.length > 0 || changes.removed.length > 0;
    const isFirstRun = changes.isFirstRun;

    // Skip API call if no changes and not first run (unless forced)
    if (!forceSubmit && !isFirstRun && !hasChanges) {
      return {
        success: true,
        submitted: false,
        reason: 'No changes detected - skipping Bing API call',
        submissionType: 'none',
        totalUrls: currentUrls.length,
        changes: {
          isFirstRun: false,
          added: 0,
          removed: 0,
          unchanged: currentUrls.length
        },
        snapshot: snapshot ? {
          savedAt: snapshot.savedAt,
          urlCount: snapshot.urlCount
        } : null
      };
    }

    // Determine URLs to submit
    let urlsToSubmit;
    let submissionType;

    if (isFirstRun) {
      // First run - submit all
      urlsToSubmit = currentUrls.slice(0, 10000);
      submissionType = 'full';
    } else {
      // Submit only changed URLs
      urlsToSubmit = changes.added.slice(0, 10000);
      submissionType = 'delta';
    }

    // Submit to IndexNow
    let submissionResult = null;
    let error = null;

    try {
      submissionResult = await submitToIndexNow(urlsToSubmit, config);
    } catch (submitError) {
      error = submitError.message;
    }

    // Check if submission succeeded
    const isSuccess = !error && (submissionResult?.statusCode === 200 || submissionResult?.statusCode === 202);
    
    // Only save snapshot if submission succeeded - otherwise URLs will be retried next run
    let newSnapshot;
    if (isSuccess) {
      newSnapshot = saveSnapshot(currentUrls);
    } else {
      // Keep the old snapshot for retry
      newSnapshot = snapshot || { savedAt: 'never', urlCount: 0 };
    }

    return {
      success: isSuccess,
      submitted: true,
      submissionType,
      urlsSubmitted: urlsToSubmit.length,
      totalUrls: currentUrls.length,
      changes: {
        isFirstRun,
        added: changes.added.length,
        removed: changes.removed.length,
        unchanged: changes.unchanged.length
      },
      submission: submissionResult ? {
        statusCode: submissionResult.statusCode,
        response: submissionResult.response
      } : null,
      error,
      snapshotUpdated: isSuccess,
      snapshot: {
        savedAt: newSnapshot.savedAt,
        urlCount: newSnapshot.urlCount
      }
    };
  }

  // GET /indexnow - Submit changed URLs to Bing IndexNow API
  router.get('/indexnow', denyUnlessDebugRoutes, async (req, res) => {
    try {
      // Check for force parameter (?force=true to submit even if no changes)
      const forceSubmit = req.query.force === 'true';
      const result = await checkAndSubmitToIndexNow(forceSubmit);

      if (result.error === 'IndexNow not enabled') {
        return res.status(503).json(result);
      }

      res.json(result);

    } catch (error) {
      console.error('[IndexNow Error]', error);
      res.status(500).json({
        success: false,
        error: 'Internal server error',
        message: error.message
      });
    }
  });

  // GET /indexnow-test - Test IndexNow with just one URL (homepage)
  router.get('/indexnow-test', denyUnlessDebugRoutes, async (req, res) => {
    try {
      if (!config.indexNow || !config.indexNow.enabled) {
        return res.status(503).json({ error: 'IndexNow not enabled' });
      }

      const { submitToIndexNow } = require('../services/indexNow');
      const testUrls = [`https://${config.indexNow.host}/`];

      console.log('[IndexNow Test] Submitting single URL:', testUrls[0]);
      const submissionResult = await submitToIndexNow(testUrls, config);

      res.json({
        success: submissionResult.statusCode === 200 || submissionResult.statusCode === 202,
        statusCode: submissionResult.statusCode,
        response: submissionResult.response,
        submittedUrl: testUrls[0],
        payload: {
          host: config.indexNow.host,
          key: config.indexNow.apiKey,
          keyLocation: config.indexNow.keyLocation,
          urlList: testUrls
        }
      });

    } catch (error) {
      console.error('[IndexNow Test Error]', error);
      res.status(500).json({
        success: false,
        error: error.message
      });
    }
  });

  // GET /indexnow-test-bing - Test specifically with Bing's endpoint
  router.get('/indexnow-test-bing', denyUnlessDebugRoutes, async (req, res) => {
    try {
      if (!config.indexNow || !config.indexNow.enabled) {
        return res.status(503).json({ error: 'IndexNow not enabled' });
      }

      const https = require('https');
      const testUrls = [`https://${config.indexNow.host}/`];

      const payload = {
        host: config.indexNow.host,
        key: config.indexNow.apiKey,
        keyLocation: config.indexNow.keyLocation,
        urlList: testUrls
      };

      const postData = JSON.stringify(payload);
      const bingEndpoint = 'https://www.bing.com/indexnow';

      console.log('[IndexNow Bing Test] Submitting to Bing directly:', bingEndpoint);
      console.log('[IndexNow Bing Test] Payload:', postData);

      const url = new URL(bingEndpoint);
      const options = {
        hostname: url.hostname,
        port: 443,
        path: url.pathname,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(postData),
          'User-Agent': 'Markdisk-IndexNow/1.0'
        }
      };

      const result = await new Promise((resolve, reject) => {
        const request = https.request(options, (response) => {
          let data = '';
          response.on('data', (chunk) => data += chunk);
          response.on('end', () => {
            resolve({
              statusCode: response.statusCode,
              headers: response.headers,
              body: data
            });
          });
        });
        request.on('error', reject);
        request.write(postData);
        request.end();
      });

      res.json({
        success: result.statusCode === 200 || result.statusCode === 202,
        statusCode: result.statusCode,
        headers: result.headers,
        response: result.body,
        endpoint: bingEndpoint,
        payload: payload
      });

    } catch (error) {
      console.error('[IndexNow Bing Test Error]', error);
      res.status(500).json({
        success: false,
        error: error.message
      });
    }
  });

  // GET /indexnow-verify-key - Show exactly what the key file serves
  router.get('/indexnow-verify-key', denyUnlessDebugRoutes, (req, res) => {
    const configuredKey = config.indexNow?.apiKey;
    if (!configuredKey) {
      return res.status(503).json({ error: 'IndexNow not configured' });
    }

    // Analyze the key content
    const keyBuffer = Buffer.from(configuredKey, 'utf8');
    const hexDump = keyBuffer.toString('hex').match(/.{1,2}/g).join(' ');

    res.json({
      key: configuredKey,
      length: configuredKey.length,
      hexDump: hexDump,
      hasBOM: keyBuffer.slice(0, 3).toString('hex') === 'efbbbf',
      charCodes: Array.from(configuredKey).map(c => c.charCodeAt(0)),
      expectedUrl: `https://${config.indexNow.host}/${configuredKey}.txt`
    });
  });

  // GET /indexnow-fetch-key - Fetch key file as Bing would see it
  router.get('/indexnow-fetch-key', denyUnlessDebugRoutes, async (req, res) => {
    try {
      const https = require('https');
      const keyUrl = config.indexNow?.keyLocation;

      if (!keyUrl) {
        return res.status(503).json({ error: 'keyLocation not configured' });
      }

      console.log(`[IndexNow Fetch] Fetching key from: ${keyUrl}`);

      const result = await new Promise((resolve, reject) => {
        const url = new URL(keyUrl);
        const options = {
          hostname: url.hostname,
          port: 443,
          path: url.pathname,
          method: 'GET',
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
            'Accept': '*/*'
          }
        };

        const request = https.request(options, (response) => {
          let data = [];
          response.on('data', (chunk) => data.push(chunk));
          response.on('end', () => {
            const buffer = Buffer.concat(data);
            resolve({
              statusCode: response.statusCode,
              headers: response.headers,
              body: buffer.toString('utf8'),
              hex: buffer.toString('hex'),
              length: buffer.length
            });
          });
        });
        request.on('error', reject);
        request.end();
      });

      res.json({
        keyUrl: keyUrl,
        result: result,
        matchesExpected: result.body === config.indexNow.apiKey
      });

    } catch (error) {
      res.status(500).json({
        error: error.message,
        stack: error.stack
      });
    }
  });

  // GET /indexnow-test-get - Test IndexNow with GET method (single URL)
  router.get('/indexnow-test-get', denyUnlessDebugRoutes, async (req, res) => {
    try {
      const https = require('https');
      const host = config.indexNow?.host;
      const key = config.indexNow?.apiKey;
      const testUrl = `https://${host}/`;

      // Try GET method as specified in IndexNow docs
      const getUrl = `https://www.bing.com/indexnow?url=${encodeURIComponent(testUrl)}&key=${key}`;
      
      console.log('[IndexNow GET Test] URL:', getUrl);

      const result = await new Promise((resolve, reject) => {
        const url = new URL(getUrl);
        const options = {
          hostname: url.hostname,
          port: 443,
          path: url.pathname + url.search,
          method: 'GET',
          headers: {
            'User-Agent': 'Markdisk-IndexNow/1.0'
          }
        };

        const request = https.request(options, (response) => {
          let data = '';
          response.on('data', (chunk) => data += chunk);
          response.on('end', () => {
            resolve({
              statusCode: response.statusCode,
              body: data
            });
          });
        });
        request.on('error', reject);
        request.end();
      });

      res.json({
        method: 'GET',
        url: getUrl,
        statusCode: result.statusCode,
        response: result.body,
        success: result.statusCode === 200
      });

    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // GET /indexnow-diagnose - Comprehensive diagnostic
  router.get('/indexnow-diagnose', denyUnlessDebugRoutes, async (req, res) => {
    try {
      const https = require('https');
      const host = config.indexNow?.host;
      const key = config.indexNow?.apiKey;
      const keyLocation = config.indexNow?.keyLocation;

      const results = {
        config: {
          host: host,
          keyLength: key?.length,
          keyLocation: keyLocation
        },
        tests: []
      };

      // Test 1: Can we fetch our own key file?
      const keyTest = await new Promise((resolve) => {
        const url = new URL(keyLocation);
        https.get(url, (res) => {
          let data = '';
          res.on('data', chunk => data += chunk);
          res.on('end', () => resolve({
            name: 'Fetch own key file',
            statusCode: res.statusCode,
            matches: data === key,
            receivedLength: data.length,
            expectedLength: key?.length
          }));
        }).on('error', (e) => resolve({
          name: 'Fetch own key file',
          error: e.message
        }));
      });
      results.tests.push(keyTest);

      // Test 2: Try submitting to Yandex (different search engine)
      const yandexTest = await new Promise((resolve) => {
        const payload = JSON.stringify({
          host: host,
          key: key,
          keyLocation: keyLocation,
          urlList: [`https://${host}/`]
        });

        const options = {
          hostname: 'yandex.com',
          path: '/indexnow',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload)
          }
        };

        const req = https.request(options, (res) => {
          let data = '';
          res.on('data', chunk => data += chunk);
          res.on('end', () => resolve({
            name: 'Submit to Yandex',
            statusCode: res.statusCode,
            response: data
          }));
        });
        req.on('error', (e) => resolve({
          name: 'Submit to Yandex',
          error: e.message
        }));
        req.write(payload);
        req.end();
      });
      results.tests.push(yandexTest);

      // Test 3: Try with www prefix in host
      const wwwTest = await new Promise((resolve) => {
        const payload = JSON.stringify({
          host: `www.${host}`,
          key: key,
          keyLocation: keyLocation.replace(`https://${host}/`, `https://www.${host}/`),
          urlList: [`https://www.${host}/`]
        });

        const options = {
          hostname: 'api.indexnow.org',
          path: '/indexnow',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload)
          }
        };

        const req = https.request(options, (res) => {
          let data = '';
          res.on('data', chunk => data += chunk);
          res.on('end', () => resolve({
            name: 'Submit with www prefix',
            statusCode: res.statusCode,
            response: data
          }));
        });
        req.on('error', (e) => resolve({
          name: 'Submit with www prefix',
          error: e.message
        }));
        req.write(payload);
        req.end();
      });
      results.tests.push(wwwTest);

      res.json(results);

    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // GET /news-sitemap.xml - Google News sitemap with 48-hour article limit
  router.get('/news-sitemap.xml', (req, res) => {
    const baseUrl = siteBaseUrl(config);
    const publicationName = config.siteName || 'Markdisk';
    const now = new Date();
    const fortyEightHoursAgo = new Date(now.getTime() - (48 * 60 * 60 * 1000));

    const posts = blogService.loadAllPosts();

    // Filter posts from last 48 hours only
    const recentPosts = posts.filter((p) => {
      if (!p.date) return false;
      const postDate = new Date(p.date);
      return postDate >= fortyEightHoursAgo;
    });

    const urlEntries = recentPosts.map((p) => {
      // Format publication date in W3C format (ISO 8601)
      // Append midnight UTC time if only date is provided
      const pubDate = p.date.includes('T') ? p.date : `${p.date}T00:00:00Z`;
      // Join tags as keywords if available
      const keywords = (p.tags || []).join(', ');

      return {
        loc: baseUrl + getPostUrl(p),
        pubDate: escapeXml(pubDate),
        title: escapeXml(p.title || ''),
        keywords: escapeXml(keywords)
      };
    });

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">
${urlEntries
  .map(
    (u) => `  <url>
    <loc>${u.loc}</loc>
    <news:news>
      <news:publication>
        <news:name>${escapeXml(publicationName)}</news:name>
        <news:language>en</news:language>
      </news:publication>
      <news:publication_date>${u.pubDate}</news:publication_date>
      <news:title>${u.title}</news:title>${u.keywords ? `\n      <news:keywords>${u.keywords}</news:keywords>` : ''}
    </news:news>
  </url>`
  )
  .join('\n')}
</urlset>`;

    res.type('application/xml').send(xml);
  });

  // GET /feed.xml - RSS 2.0 feed with recent articles
  router.get('/feed.xml', (req, res) => {
    const baseUrl = siteBaseUrl(config);
    const siteName = config.siteName || 'Markdisk';
    const siteDescription = config.siteTagline || 'a digital journal for beverage enthusiasts';
    const now = new Date();

    // RFC 822 date formatter
    function formatRfc822Date(date) {
      if (!date) return '';
      const d = new Date(date);
      if (isNaN(d.getTime())) return '';
      const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const dayName = days[d.getUTCDay()];
      const day = String(d.getUTCDate()).padStart(2, '0');
      const month = months[d.getUTCMonth()];
      const year = d.getUTCFullYear();
      const hours = String(d.getUTCHours()).padStart(2, '0');
      const minutes = String(d.getUTCMinutes()).padStart(2, '0');
      const seconds = String(d.getUTCSeconds()).padStart(2, '0');
      return `${dayName}, ${day} ${month} ${year} ${hours}:${minutes}:${seconds} GMT`;
    }

    const posts = blogService.loadAllPosts();
    const recentPosts = posts.slice(0, 20); // Most recent 20 articles

    const lastBuildDate = formatRfc822Date(now);
    const latestPostDate = recentPosts.length > 0 ? formatRfc822Date(recentPosts[0].date) : lastBuildDate;

    const itemEntries = recentPosts.map((p) => {
      const postUrl = baseUrl + getPostUrl(p);
      const pubDate = formatRfc822Date(p.date);

      // Build categories from section and tags
      const categories = [];
      if (p.section) {
        const sectionParts = p.section.split('/');
        categories.push(...sectionParts);
      }
      if (p.tags && p.tags.length > 0) {
        categories.push(...p.tags);
      }

      // Use excerpt for description, wrapped in CDATA
      const description = p.excerpt || p.body.slice(0, 300) + '...';

      return {
        title: escapeXml(p.title || ''),
        link: postUrl,
        description: description,
        pubDate: pubDate,
        guid: postUrl,
        categories: [...new Set(categories)], // Remove duplicates
        author: p.author ? escapeXml(p.author) : ''
      };
    });

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(siteName)}</title>
    <link>${baseUrl}</link>
    <description>${escapeXml(siteDescription)}</description>
    <language>en-us</language>
    <lastBuildDate>${lastBuildDate}</lastBuildDate>
    <pubDate>${latestPostDate}</pubDate>
    <generator>markdisk-cms</generator>
    <atom:link href="${baseUrl}/feed.xml" rel="self" type="application/rss+xml" />
${itemEntries
  .map(
    (item) => `    <item>
      <title>${item.title}</title>
      <link>${item.link}</link>
      <description><![CDATA[${item.description}]]></description>
      <pubDate>${item.pubDate}</pubDate>
      <guid isPermaLink="true">${item.guid}</guid>${item.categories.map((cat) => `\n      <category>${escapeXml(cat)}</category>`).join('')}${item.author ? `\n      <author>${item.author}</author>` : ''}
    </item>`
  )
  .join('\n')}
  </channel>
</rss>`;

    res.type('application/xml').send(xml);
  });

  // GET /blog - redirect to root (backwards compatibility)
  router.get('/blog', (req, res) => {
    res.redirect('/');
  });

  // GET / - magazine-style homepage with 3-column layout
  router.get('/', (req, res) => {
    const posts = blogService.loadAllPosts();
    const sectionLinks = config.sections || [
      { key: 'brewery-deep-dive', label: 'Brewery Deep Dive' },
      { key: 'industry-press', label: 'Industry Press Analysis' }
    ];

    const featuredPost = resolveHomeFeaturedPost(posts, config);
    const nonWirePosts = posts;
    const latestSource = featuredPost
      ? nonWirePosts.filter((p) => !samePost(p, featuredPost))
      : nonWirePosts;
    const latestPosts = sortPostsByDateDesc(latestSource).slice(0, 4);

    const breakingPosts = sortPostsByDateDesc(posts.filter((p) => (p.section || '').startsWith('news'))).slice(0, 7);

    // Build featured article HTML with Tailwind classes
    const featuredHtml = featuredPost ? (() => {
      const sectionLabel = sectionLabelForSectionKey(featuredPost.section, sectionLinks);
      const thumbImg = featuredPost.leadImage || featuredPost.coverImage || featuredPost.listImage;
      return `<div class="relative h-[300px] sm:h-[400px] md:h-[500px] bg-slate-900 rounded-xl overflow-hidden shadow-xl group">
  ${thumbImg ? `<div class="absolute inset-0 bg-cover bg-center transition duration-500 group-hover:scale-105" style="background-image: url('${escapeHtml(thumbImg)}')"></div>
  <div class="absolute inset-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent"></div>` : '<div class="absolute inset-0 bg-slate-800"></div>'}
  <div class="absolute bottom-0 left-0 right-0 p-6 md:p-8 text-white z-20 pointer-events-none">
    <span class="inline-block bg-red-600 text-white px-3 py-1 rounded-full text-sm font-medium mb-3">${escapeHtml(sectionLabel)}</span>
    <h1 class="font-['Bebas_Neue'] text-3xl md:text-5xl leading-tight mb-3 break-words">
      <a href="${escapeHtml(getPostUrl(featuredPost))}" class="relative z-20 pointer-events-auto hover:text-red-400 transition">${escapeHtml(featuredPost.title)}</a>
    </h1>
    <p class="text-slate-200 text-sm md:text-base mb-4 max-w-2xl line-clamp-2">${escapeHtml(featuredPost.excerpt || featuredPost.body.slice(0, 200) + '…')}</p>
    <div class="flex items-center gap-3 text-sm text-slate-300">
      <span class="relative z-20 pointer-events-auto">${authorLinkHtml(featuredPost.author, config.siteName)}</span>
      <span class="text-slate-500">·</span>
      <span>${escapeHtml(featuredPost.date || '')}</span>
    </div>
  </div>
  <a href="${escapeHtml(getPostUrl(featuredPost))}" class="absolute inset-0 z-10" aria-label="${escapeHtml(featuredPost.title)}"></a>
</div>`;
    })() : '<div class="h-[300px] bg-slate-100 rounded-xl flex items-center justify-center"><p class="text-slate-400">No featured article yet.</p></div>';

    // Build latest news list HTML with Tailwind
    const latestNewsHtml = latestPosts.length > 0 ? latestPosts.map((p) => {
      const thumbImg = p.leadImage || p.coverImage || p.listImage;
      const imgClass = 'w-20 h-20 object-cover rounded';
      return `<article class="flex gap-4 p-3 bg-white rounded-lg shadow-sm hover:shadow-md transition group relative">
  <div class="flex-shrink-0">
    ${thumbImg ? `<img src="${escapeHtml(thumbImg)}" alt="" class="${imgClass}" loading="lazy">` : '<div class="w-20 h-20 bg-slate-200 rounded flex items-center justify-center text-slate-400">—</div>'}
  </div>
  <div class="flex-1 min-w-0">
    <h3 class="font-semibold text-slate-900 transition line-clamp-2 text-sm md:text-base">
      <a href="${escapeHtml(getPostUrl(p))}" class="after:absolute after:inset-0 after:z-10 group-hover:text-red-600 transition">${escapeHtml(p.title)}</a>
    </h3>
    <p class="text-xs text-slate-500 mt-1">${escapeHtml(p.date || '')}</p>
  </div>
</article>`;
    }).join('') : '<p class="text-slate-400 text-center py-8">No guides or reports yet.</p>';

    const breakingNewsHtml = breakingPosts.length
      ? breakingPosts
          .map(
            (p) => `<li class="border-b border-slate-100 last:border-0 py-3">
  <a href="${escapeHtml(getPostUrl(p))}" class="block group">
    <h4 class="font-medium text-slate-800 group-hover:text-red-600 transition line-clamp-2 text-sm">${escapeHtml(p.title)}</h4>
    <p class="text-xs text-slate-400 mt-1">${escapeHtml(p.date || '')}</p>
  </a>
</li>`
          )
          .join('')
      : '<li class="py-4 text-center text-slate-400 text-sm">No recent news yet.</li>';

    // Build magazine layout with Tailwind
    const magazineHtml = `<div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
  <!-- Featured Article Section -->
  <section class="mb-12">
    ${featuredHtml}
  </section>

  <div class="grid grid-cols-1 lg:grid-cols-3 gap-8 lg:items-stretch">
    <!-- Left Column: Latest stories -->
    <aside class="lg:col-span-1 h-full min-h-0">
      <div class="bg-white rounded-xl shadow-sm p-6 h-full flex flex-col min-h-0">
        <div class="flex items-center justify-between mb-4">
          <h2 class="font-['Bebas_Neue'] text-2xl text-slate-900">Latest stories</h2>
          <a href="/section/news" class="text-sm text-red-600 hover:text-red-700 transition">View All</a>
        </div>
        <div class="space-y-3">
          ${latestNewsHtml}
        </div>
      </div>
    </aside>

    <!-- Right Column: Breaking news analysis -->
    <aside class="lg:col-span-2 h-full min-h-0">
      <div class="bg-white rounded-xl shadow-sm p-6 h-full flex flex-col min-h-0">
        <div class="flex-shrink-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-4 border-b border-slate-100 pb-2">
          <h3 class="font-['Bebas_Neue'] text-xl text-slate-900">Recent News</h3>
        </div>
        <ul class="space-y-1 flex-1 min-h-0">
          ${breakingNewsHtml}
        </ul>
      </div>
    </aside>
  </div>
</div>`;

    // Build sections HTML with Tailwind
    const sectionsHtml = sectionLinks.map((section) => {
      let sectionPosts;
      if (section.children && section.children.length > 0) {
        const childKeys = section.children.map((c) => c.key);
        sectionPosts = sortPostsByDateDesc(
          posts.filter((p) => childKeys.includes(p.section))
        ).slice(0, 6);
      } else {
        sectionPosts = posts.filter((p) => p.section === section.key).slice(0, 6);
      }
      
      if (sectionPosts.length === 0) return '';
      const sectionViewHref =
        section.navHref && typeof section.navHref === 'string' && section.navHref.startsWith('/') && !section.navHref.includes('://')
          ? section.navHref
          : `/section/${section.key}`;
      return `<section class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
  <div class="flex items-center justify-between mb-8">
    <h2 class="font-['Bebas_Neue'] text-3xl text-slate-900">${escapeHtml(section.label)}</h2>
    <a href="${escapeHtml(sectionViewHref)}" class="inline-flex items-center gap-1 text-red-600 hover:text-red-700 font-medium transition">
      View All
      <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
      </svg>
    </a>
  </div>
  <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
    ${sectionPosts.map((p) => postGridCardHtml(p, config.siteName, sectionLinks)).join('')}
  </div>
</section>`;
    }).join('');

    const body = `${magazineHtml}
${sectionsHtml}`;
    res.send(layout('', config.siteTagline, '/', body, mergeLayoutOpts(req, { sectionLinks })));
  });

  // Helper function to render section page
  function renderSectionPage(req, res, category, subcategory) {
    const key = subcategory ? `${category}/${subcategory}` : category;
    const posts = blogService.loadPostsBySection(key);
    
    // Handle tag filtering
    const activeTag = req.query.tag;
    let filteredPosts = posts;
    if (activeTag && typeof activeTag === 'string') {
      filteredPosts = posts.filter(p => (p.tags || []).includes(activeTag));
    }
    
    // Find section config - check for exact match first, then parent category
    let sectionConfig = (config.sections || []).find((s) => s.key === key);
    
    // If not found and it's a subcategory, check parent category config
    if (!sectionConfig && key.includes('/')) {
      const parentKey = key.split('/')[0];
      const parentSection = (config.sections || []).find((s) => s.key === parentKey);
      if (parentSection && parentSection.children) {
        sectionConfig = parentSection.children.find((s) => s.key === key);
      }
    }
    
    const baseLabel = sectionConfig ? sectionConfig.label : (blogService.SECTION_LABELS[key] || key.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()));
    // Update label if tag filter is active
    const label = activeTag ? `${baseLabel} - Tagged "${escapeHtml(activeTag)}"` : baseLabel;
    const sectionLinks = config.sections || [];

    // Check if this is an industry press section
    const isIndustrySection = isIndustryPress(key);
    
    // Pagination setup (use filtered posts for calculations)
    const postsPerPage = 12;
    const rawPage = parseInt(req.query.page);
    let currentPage = (!isNaN(rawPage) && rawPage > 0) ? rawPage : 1;
    const totalPosts = filteredPosts.length;
    const hasFeaturedPost = totalPosts > 0 && !activeTag; // No featured post when filtering by tag
    const totalPages = Math.max(1, Math.ceil((totalPosts - (hasFeaturedPost ? 1 : 0)) / postsPerPage));
    
    // Clamp page to valid range (prevent empty pages beyond total)
    if (currentPage > totalPages) {
      currentPage = totalPages;
    }
    
    // Featured post (first in section, if any posts exist and not filtering by tag)
    const featuredPost = hasFeaturedPost ? filteredPosts[0] : null;
    const skipCount = hasFeaturedPost ? 1 : 0;
    const remainingPosts = filteredPosts.slice(skipCount + (currentPage - 1) * postsPerPage, skipCount + currentPage * postsPerPage);
    
    // Build pagination query params (preserve tag filter during pagination)
    const tagParam = activeTag ? `&tag=${encodeURIComponent(activeTag)}` : '';
    
    // Build pagination HTML
    const paginationHtml = totalPages > 1 ? `
<div class="flex items-center justify-center gap-2 mt-12">
  ${currentPage > 1 ? `
  <a href="/section/${key}${currentPage === 2 ? `?${tagParam.substring(1)}` : `?page=${currentPage - 1}${tagParam}`}" 
     class="px-4 py-2 bg-slate-100 text-slate-700 rounded-lg hover:bg-red-100 hover:text-red-700 transition">
    ← Previous
  </a>` : '<div></div>'}
  
  <span class="text-slate-500">Page ${currentPage} of ${totalPages}</span>
  
  ${currentPage < totalPages ? `
  <a href="/section/${key}?page=${currentPage + 1}${tagParam}" 
     class="px-4 py-2 bg-slate-100 text-slate-700 rounded-lg hover:bg-red-100 hover:text-red-700 transition">
    Next →
  </a>` : '<div></div>'}
</div>` : '';
    
    // Generate pagination link tags for SEO
    let paginationLinkTags = '';
    if (currentPage > 1) {
      const prevUrl = currentPage === 2 
        ? `/section/${key}${activeTag ? `?tag=${encodeURIComponent(activeTag)}` : ''}` 
        : `/section/${key}?page=${currentPage - 1}${tagParam}`;
      paginationLinkTags += `<link rel="prev" href="${siteBaseUrl(config)}${prevUrl}">\n  `;
    }
    if (currentPage < totalPages) {
      paginationLinkTags += `<link rel="next" href="${siteBaseUrl(config)}/section/${key}?page=${currentPage + 1}${tagParam}">\n  `;
    }

    // Build featured article HTML with Tailwind
    // For industry press sections, show a simpler text-based featured article without large image
    const featuredHtml = featuredPost ? (() => {
      if (isIndustrySection) {
        // Simpler layout for industry press - no large image
        return `<div class="bg-white rounded-xl shadow-md overflow-hidden mb-12 relative group hover:shadow-lg transition">
  <div class="p-6 md:p-8">
    <div class="flex flex-col sm:flex-row items-start gap-6">
      <div class="flex-shrink-0 w-24 h-24 bg-slate-50 rounded-lg p-4 flex items-center justify-center pointer-events-none">
        <img src="/images/pressicon.avif" alt="" class="w-full h-full object-contain">
      </div>
      <div class="flex-1 relative z-20 pointer-events-none">
        <span class="inline-block bg-red-600 text-white px-3 py-1 rounded-full text-sm font-medium mb-4">Featured ${escapeHtml(label)}</span>
        <h1 class="font-['Bebas_Neue'] text-3xl md:text-4xl text-slate-900 leading-tight mb-4 break-words group-hover:text-red-600 transition">${escapeHtml(featuredPost.title)}</h1>
        <p class="text-slate-600 mb-4 line-clamp-3">${escapeHtml(featuredPost.excerpt || featuredPost.body.slice(0, 250) + '…')}</p>
        <div class="flex items-center gap-3 text-sm text-slate-500 mb-6">
          <span class="relative z-20 pointer-events-auto">${authorLinkHtml(featuredPost.author, config.siteName)}</span>
          <span>·</span>
          <span>${escapeHtml(featuredPost.date || '')}</span>
        </div>
        <div class="inline-flex items-center gap-2 bg-red-600 text-white px-6 py-3 rounded-lg font-medium">
          Read Full Story
          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14 5l7 7m0 0l-7 7m7-7H3" />
          </svg>
        </div>
      </div>
    </div>
  </div>
  <a href="${escapeHtml(getPostUrl(featuredPost))}" class="absolute inset-0 z-10" aria-label="${escapeHtml(featuredPost.title)}"></a>
</div>`;
      }
      // Regular layout with large image for non-industry sections
      const thumbImg = featuredPost.leadImage || featuredPost.coverImage || featuredPost.listImage;
      return `<div class="bg-white rounded-xl shadow-md overflow-hidden mb-12 relative group hover:shadow-lg transition">
  <div class="flex flex-col md:flex-row">
    <div class="md:w-1/2 aspect-video md:aspect-auto md:min-h-[400px] relative overflow-hidden pointer-events-none">
      ${thumbImg ? `<img src="${escapeHtml(thumbImg)}" alt="" class="w-full h-full object-cover transition duration-500 group-hover:scale-105" loading="eager">` : '<div class="w-full h-full bg-slate-200 flex items-center justify-center text-slate-400">—</div>'}
    </div>
    <div class="md:w-1/2 p-6 md:p-8 flex flex-col justify-center relative z-20 pointer-events-none">
      <span class="inline-block bg-red-600 text-white px-3 py-1 rounded-full text-sm font-medium mb-4 w-fit">Featured ${escapeHtml(label)}</span>
      <h1 class="font-['Bebas_Neue'] text-3xl md:text-4xl text-slate-900 leading-tight mb-4 break-words group-hover:text-red-600 transition">${escapeHtml(featuredPost.title)}</h1>
      <p class="text-slate-600 mb-4 line-clamp-3">${escapeHtml(featuredPost.excerpt || featuredPost.body.slice(0, 250) + '…')}</p>
      <div class="flex items-center gap-3 text-sm text-slate-500 mb-6">
        <span class="relative z-20 pointer-events-auto">${authorLinkHtml(featuredPost.author, config.siteName)}</span>
        <span>·</span>
        <span>${escapeHtml(featuredPost.date || '')}</span>
      </div>
      <div class="inline-flex items-center gap-2 bg-red-600 text-white px-6 py-3 rounded-lg font-medium w-fit">
        Read Full Story
        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14 5l7 7m0 0l-7 7m7-7H3" />
        </svg>
      </div>
    </div>
  </div>
  <a href="${escapeHtml(getPostUrl(featuredPost))}" class="absolute inset-0 z-10" aria-label="${escapeHtml(featuredPost.title)}"></a>
</div>`;
    })() : '';

    // Build subcategories grid for parent category pages (e.g., /section/beer)
    let subcategoriesHtml = '';
    const isParentCategory = !subcategory && sectionConfig && sectionConfig.children && sectionConfig.children.length > 0;
    
    if (isParentCategory) {
      const allPosts = blogService.loadAllPosts();
      const subcategoryCards = sectionConfig.children.map((child) => {
        // Count posts in this subcategory
        const childPosts = allPosts.filter((p) => p.section === child.key);
        const postCount = childPosts.length;
        const isChildIndustry = isIndustryPress(child.key);
        
        // Get a sample image from the subcategory or use press icon
        let previewImg = '/images/pressicon.avif';
        if (!isChildIndustry && childPosts.length > 0) {
          const samplePost = childPosts[0];
          previewImg = samplePost.leadImage || samplePost.coverImage || samplePost.listImage || '/images/pressicon.avif';
        }
        
        const imgContainerClass = isChildIndustry ? 'aspect-square bg-slate-50 p-6' : 'aspect-video';
        const imgClass = isChildIndustry ? 'w-full h-full object-contain' : 'w-full h-full object-cover';
        
        return `<a href="/section/${escapeHtml(child.key)}" class="block bg-white rounded-xl shadow-sm overflow-hidden hover:shadow-lg transition group">
  <div class="${imgContainerClass} overflow-hidden">
    <img src="${escapeHtml(previewImg)}" alt="" class="${imgClass}">
  </div>
  <div class="p-4">
    <h3 class="font-['Bebas_Neue'] text-xl text-slate-900 group-hover:text-red-600 transition">${escapeHtml(child.label)}</h3>
    <p class="text-sm text-slate-500 mt-1">${postCount} article${postCount === 1 ? '' : 's'}</p>
  </div>
</a>`;
      }).join('');
      
      if (subcategoryCards) {
        subcategoriesHtml = `<div class="mb-12">
  <h2 class="font-['Bebas_Neue'] text-2xl text-slate-900 mb-6">Categories</h2>
  <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
    ${subcategoryCards}
  </div>
</div>`;
      }
    }

    // Handle empty state messaging
    let emptyMessage = '';
    if (remainingPosts.length === 0) {
      if (activeTag) {
        emptyMessage = `<p class="text-center text-slate-400 py-12">No posts found with tag "${escapeHtml(activeTag)}". <a href="/section/${key}" class="text-red-600 hover:underline">Clear filter</a> to see all posts.</p>`;
      } else if (posts.length === 0) {
        emptyMessage = '<p class="text-center text-slate-400 py-12">No posts in this category yet.</p>';
      }
    }
    
    const gridHtml = remainingPosts.length > 0
      ? `<div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">${remainingPosts.map((p) => postGridCardHtml(p, config.siteName)).join('')}</div>`
      : emptyMessage;

    // Generate tag cloud for this section (use all posts, not filtered, to show all available tags)
    const tagCounts = posts.reduce((acc, p) => {
      (p.tags || []).forEach((tag) => {
        acc[tag] = (acc[tag] || 0) + 1;
      });
      return acc;
    }, {});
    
    const sortedTags = Object.entries(tagCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20); // Top 20 tags
    
    const maxCount = sortedTags.length > 0 ? sortedTags[0][1] : 0;
    const minCount = sortedTags.length > 0 ? sortedTags[sortedTags.length - 1][1] : 0;
    
    const tagCloudHtml = sortedTags.length > 0 ? `
<div class="mb-8">
  <div class="flex items-center justify-between mb-3">
    <h3 class="font-['Bebas_Neue'] text-lg text-slate-700">Popular Topics</h3>
    ${activeTag ? `<a href="/section/${key}" class="text-sm text-red-600 hover:underline font-medium">Clear filter "${escapeHtml(activeTag)}"</a>` : ''}
  </div>
  <div class="flex flex-wrap gap-2">
    ${sortedTags.map(([tag, count]) => {
      // Calculate font size based on frequency (0.75rem to 1.25rem)
      const size = maxCount === minCount ? 1 : 
        0.75 + ((count - minCount) / (maxCount - minCount)) * 0.5;
      // Highlight active tag
      const isActive = tag === activeTag;
      return `<a href="/section/${key}?tag=${encodeURIComponent(tag)}" 
        class="inline-flex items-center px-3 py-1 rounded-full text-sm font-medium 
        ${isActive ? 'bg-red-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-red-100 hover:text-red-700'} transition"
        style="font-size: ${size.toFixed(2)}rem">
        ${escapeHtml(tag)} <span class="ml-1 ${isActive ? 'text-red-200' : 'text-slate-500'}">(${count})</span>
      </a>`;
    }).join('')}
  </div>
</div>` : '';

    const landing = sectionConfig && sectionConfig.landing ? sectionConfig.landing : null;
    const landingDescription =
      landing && typeof landing.description === 'string' ? landing.description.trim() : '';
    const ext = landing && landing.externalLink ? landing.externalLink : {};
    const partnerUrl = sanitizePublicUrl(ext.url);
    const partnerLabel =
      ext.label && typeof ext.label === 'string' ? ext.label.trim() : 'Learn more';
    let landingCalloutHtml = '';
    if (landingDescription || partnerUrl) {
      const ctaHtml = partnerUrl
        ? `<a href="${escapeHtml(partnerUrl)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-2 mt-4 bg-red-600 text-white px-6 py-3 rounded-lg font-medium hover:bg-red-700 transition">${escapeHtml(partnerLabel)}<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" /></svg></a>`
        : '';
      const calloutBody = landingDescription
        ? `<p class="text-slate-700 leading-relaxed">${escapeHtml(landingDescription)}</p>${ctaHtml}`
        : ctaHtml;
      if (calloutBody) {
        landingCalloutHtml = `<div class="bg-amber-50 border border-amber-200 rounded-xl p-6 mb-8">${calloutBody}</div>`;
      }
    }
    const headerSubtitle = landingCalloutHtml
      ? 'Latest articles and updates'
      : landingDescription
        ? escapeHtml(landingDescription)
        : 'Latest articles and updates';

    const body = `<div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
  <!-- Section Header -->
  <div class="py-8 bg-slate-50 border-b border-slate-200 mb-8 -mx-4 px-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
    <div class="max-w-7xl mx-auto">
      <h1 class="font-['Bebas_Neue'] text-4xl md:text-5xl text-slate-900 mb-2">${escapeHtml(label)}</h1>
      <p class="text-slate-600">${headerSubtitle}</p>
    </div>
  </div>

  ${landingCalloutHtml}
  ${tagCloudHtml}
  ${subcategoriesHtml}
  ${featuredHtml}
  ${gridHtml}
  ${paginationHtml}
</div>`;
    res.send(layout(label, `${label} articles`, `/section/${key}`, body, mergeLayoutOpts(req, {
      sectionLinks,
      paginationLinks: paginationLinkTags
    })));
  }

  // Legacy section URLs (news/reviews removed → reports)
  ['beer', 'wine', 'spirits'].forEach((cat) => {
    router.get(`/section/${cat}/news`, (req, res) => {
      res.redirect(301, `/section/${cat}/reports`);
    });
    router.get(`/section/${cat}/reviews`, (req, res) => {
      res.redirect(301, `/section/${cat}/reports`);
    });
  });

  // Route for single-level sections: /section/:category
  router.get('/section/:category', (req, res) => {
    const category = (req.params.category || '').toLowerCase().replace(/\s+/g, '-');
    renderSectionPage(req, res, category, '');
  });

  // Route for two-level sections: /section/:category/:subcategory
  router.get('/section/:category/:subcategory', (req, res) => {
    const category = (req.params.category || '').toLowerCase().replace(/\s+/g, '-');
    const subcategory = (req.params.subcategory || '').toLowerCase().replace(/\s+/g, '-');
    renderSectionPage(req, res, category, subcategory);
  });

  // GET /author/:slug - author page
  router.get('/author/:slug', (req, res) => {
    const authorSlug = (req.params.slug || '').toLowerCase().replace(/\s+/g, '-');
    const posts = blogService.loadPostsByAuthor(authorSlug, config.siteName);
    const sectionLinks = config.sections || [];

    // Load author metadata from content/authors.json
    let authorMeta = null;
    const authorsPath = path.join(__dirname, '..', 'content', 'authors.json');
    if (fs.existsSync(authorsPath)) {
      try {
        const authorsData = JSON.parse(fs.readFileSync(authorsPath, 'utf8'));
        
        // Handle new nested structure: authors organized by category (beer, wine, spirits)
        // Search through all category arrays to find author with matching slug
        const categories = ['beer', 'wine', 'spirits'];
        for (const category of categories) {
          if (Array.isArray(authorsData[category])) {
            const found = authorsData[category].find(a => a.slug === authorSlug);
            if (found) {
              authorMeta = found;
              break;
            }
          }
        }
        
        // Fallback to old flat structure or default author
        if (!authorMeta && authorsData[authorSlug]) {
          authorMeta = authorsData[authorSlug];
        }
      } catch (e) {
        console.warn('[blog] Failed to load authors.json:', e.message);
      }
    }

    const displayName = authorMeta?.name
      || (posts.length ? (posts[0].author || config.siteName) : null)
      || authorSlug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    const authorImage = authorMeta?.image || (posts[0]?.authorImage) || '';
    const authorBio = authorMeta?.bio || '';

    // Author article card HTML with Tailwind
    const authorArticleHtml = (p) => {
      const thumbImg = p.leadImage || p.coverImage || p.listImage;
      const imgContainerClass = 'aspect-video';
      const imgClass = 'w-full h-full object-cover group-hover:scale-105 transition duration-300';
      return `<article class="bg-white rounded-xl shadow-sm overflow-hidden hover:shadow-lg transition group">
  <a href="${escapeHtml(getPostUrl(p))}" class="block">
    <div class="${imgContainerClass} overflow-hidden">
      ${thumbImg ? `<img src="${escapeHtml(thumbImg)}" alt="" class="${imgClass}" loading="lazy">` : '<div class="w-full h-full bg-slate-200 flex items-center justify-center text-slate-400">—</div>'}
    </div>
    <div class="p-4 space-y-2">
      <h3 class="font-['Bebas_Neue'] text-xl text-slate-900 group-hover:text-red-600 transition line-clamp-2">${escapeHtml(p.title)}</h3>
      <p class="text-sm text-slate-600 line-clamp-2">${escapeHtml(p.excerpt || p.body.slice(0, 120) + '…')}</p>
      <p class="text-xs text-slate-400 pt-2">${escapeHtml(p.date || '')}</p>
    </div>
  </a>
</article>`;
    };

    // Author profile header with Tailwind
    const profileHtml = `<div class="bg-slate-50 border-b border-slate-200 py-12 mb-8 -mx-4 px-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
  <div class="max-w-7xl mx-auto">
    <div class="flex flex-col md:flex-row items-center md:items-start gap-6">
      <div class="w-24 h-24 md:w-32 md:h-32 rounded-full overflow-hidden bg-slate-200 flex-shrink-0 shadow-md">
        ${authorImage
          ? `<img src="${escapeHtml(authorImage)}" alt="${escapeHtml(displayName)}" class="w-full h-full object-cover">`
          : `<div class="w-full h-full bg-slate-300 flex items-center justify-center text-slate-500 text-2xl font-bold">${escapeHtml(displayName.charAt(0).toUpperCase())}</div>`}
      </div>
      <div class="text-center md:text-left">
        <h1 class="font-['Bebas_Neue'] text-4xl md:text-5xl text-slate-900 mb-2">${escapeHtml(displayName)}</h1>
        ${authorBio ? `<p class="text-slate-600 max-w-xl">${escapeHtml(authorBio)}</p>` : ''}
        <p class="text-sm text-slate-500 mt-3 bg-slate-100 inline-block px-4 py-2 rounded">To contact ${escapeHtml(displayName)}, reach out to <a href="mailto:hello@example.com?subject=${encodeURIComponent('[' + displayName + '] ')}" class="text-red-600 hover:text-red-700 underline">hello@example.com</a> — please include <strong>[${escapeHtml(displayName.toUpperCase())}]</strong> at the start of the subject line.</p>
        <p class="text-sm text-slate-400 mt-2">${posts.length} article${posts.length === 1 ? '' : 's'}</p>
      </div>
    </div>
  </div>
</div>`;

    const body = `<div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
  ${profileHtml}
  <div class="mb-8">
    <h2 class="font-['Bebas_Neue'] text-2xl text-slate-900 mb-6">Articles</h2>
    <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
      ${posts.length ? posts.map(authorArticleHtml).join('') : '<p class="text-center text-slate-400 py-12 col-span-full">No posts by this author yet.</p>'}
    </div>
  </div>
</div>`;
    res.send(layout(displayName, `Articles by ${escapeHtml(displayName)}`, `/author/${authorSlug}`, body, mergeLayoutOpts(req, { sectionLinks })));
  });

  // GET /api/read-finder-index.json — full article metadata for client-side Fuse (no body)
  router.get('/api/read-finder-index.json', (req, res) => {
    const fingerprint = blogService.getContentMtimeFingerprint();
    const etag = `"${fingerprint}"`;
    const inm = req.headers['if-none-match'];
    if (inm && clientEtagMatches(inm, etag)) {
      res.status(304).end();
      return;
    }
    const articles = blogService.getReadFinderIndex();
    res.set('Cache-Control', 'public, max-age=120, stale-while-revalidate=300');
    res.set('ETag', etag);
    res.type('application/json; charset=utf-8');
    res.json({
      version: 1,
      generatedAt: new Date().toISOString(),
      fingerprint,
      articles
    });
  });

  // Static page wrapper helper
  const staticPageBody = (title, subtitle, content) => `
<article class="bg-white min-h-screen">
  <!-- Page Header -->
  <div class="bg-slate-50 border-b border-slate-200 py-12">
    <div class="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
      <h1 class="font-['Bebas_Neue'] text-4xl md:text-5xl text-slate-900 mb-3">${escapeHtml(title)}</h1>
      ${subtitle ? `<p class="text-slate-600 text-lg">${escapeHtml(subtitle)}</p>` : ''}
    </div>
  </div>

  <!-- Content -->
  <div class="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
    <div class="prose prose-lg prose-slate max-w-none blog-post-content">
      ${content}
    </div>
  </div>
</article>`;

  // GET /api-docs — minimal API reference (JSON endpoint documented below)
  router.get('/api-docs', (req, res) => {
    const sectionLinks = config.sections || [];
    const base = siteBaseUrl(config);
    const body = staticPageBody(
      'API',
      'Read-only JSON endpoints',
      `<p><code>GET /api/read-finder-index.json</code> — article metadata for the read-finder widget (ETag support).</p>
      <p><code>GET /search</code> — full-text search across posts.</p>
      <pre class="bg-slate-100 rounded-lg p-4 text-sm overflow-x-auto"><code>curl -sS "${base}/api/read-finder-index.json"</code></pre>`
    );
    res.send(layout('API', 'markdisk-cms API reference', '/api-docs', body, mergeLayoutOpts(req, { sectionLinks })));
  });

  // GET /about - static about page
  router.get('/about', (req, res) => {
    const aboutPath = path.join(__dirname, '..', 'content', 'about.md');
    let bodyHtml = '';
    if (fs.existsSync(aboutPath)) {
      const raw = fs.readFileSync(aboutPath, 'utf8');
      bodyHtml = blogService.renderMarkdown(raw);
    } else {
      bodyHtml = '<p class="text-slate-400 text-center py-12">About content not found.</p>';
    }
    const sectionLinks = config.sections || [];
    const body = staticPageBody('About', 'Your guide to the beverage world', bodyHtml);
    res.send(layout('About', 'About', '/about', body, mergeLayoutOpts(req, { sectionLinks })));
  });

  // GET /contact - static contact page
  router.get('/contact', (req, res) => {
    const contactPath = path.join(__dirname, '..', 'content', 'contact.md');
    let bodyHtml = '';
    if (fs.existsSync(contactPath)) {
      const raw = fs.readFileSync(contactPath, 'utf8');
      bodyHtml = blogService.renderMarkdown(raw);
    } else {
      bodyHtml = '<p class="text-slate-400 text-center py-12">Contact content not found.</p>';
    }
    const sectionLinks = config.sections || [];
    const body = staticPageBody('Contact', 'Get in touch', bodyHtml);
    res.send(layout('Contact', 'Contact', '/contact', body, mergeLayoutOpts(req, { sectionLinks })));
  });

  // GET /pp - static privacy policy page
  router.get('/pp', (req, res) => {
    const ppPath = path.join(__dirname, '..', 'content', 'privacy-policy.md');
    let bodyHtml = '';
    if (fs.existsSync(ppPath)) {
      const raw = fs.readFileSync(ppPath, 'utf8');
      bodyHtml = blogService.renderMarkdown(raw);
    } else {
      bodyHtml = '<p class="text-slate-400 text-center py-12">Privacy policy content not found.</p>';
    }
    const sectionLinks = config.sections || [];
    const body = staticPageBody('Privacy Policy', 'How we handle your data', bodyHtml);
    res.send(layout('Privacy Policy', 'Privacy Policy', '/pp', body, mergeLayoutOpts(req, { sectionLinks })));
  });

  // GET /search — must be before /:slug so "search" is not captured as a flat slug
  router.get('/search', (req, res) => {
    const sectionLinks = config.sections || [];
    const q = normalizeQueryString(req.query.q);
    const results = q ? blogService.searchPosts(q) : [];
    const cards = results.map((p) => postGridCardHtml(p, config.siteName)).join('');
    const resultsBlock = !q
      ? ''
      : results.length > 0
        ? `<div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 mt-8">${cards}</div>`
        : `<p class="text-center text-slate-500 py-12 mt-4">No articles matched <strong class="text-slate-700">${escapeHtml(q)}</strong>. Try different keywords.</p>`;
    const body = `<div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
  <div class="max-w-2xl mx-auto text-center mb-10">
    <h1 class="font-['Bebas_Neue'] text-4xl text-slate-900 mb-2">Search</h1>
    <p class="text-slate-600 text-sm mb-6">Find articles by title, topic, author, or keywords.</p>
    <form method="get" action="/search" class="flex flex-col sm:flex-row gap-3 justify-center items-stretch sm:items-center">
      <label class="sr-only" for="search-q">Search query</label>
      <input id="search-q" type="search" name="q" value="${escapeHtml(q)}" placeholder="e.g. IPA, bourbon, winery…" autocomplete="off" class="flex-1 min-w-0 rounded-lg border border-slate-300 px-4 py-3 text-slate-900 focus:ring-2 focus:ring-red-500 focus:border-red-500 outline-none">
      <button type="submit" class="rounded-lg bg-red-600 text-white px-6 py-3 font-medium hover:bg-red-700 transition">Search</button>
    </form>
  </div>
  ${resultsBlock}
</div>`;
    const metaDesc = q
      ? `Search results for “${q.slice(0, 120)}” on ${config.siteName}`
      : `Search ${config.siteName} articles`;
    res.send(
      layout('Search', metaDesc, '/search', body, mergeLayoutOpts(req, {
        sectionLinks,
        metaRobots: q ? 'noindex, follow' : undefined
      }))
    );
  });

  // Legacy article URLs (news/reviews → reports)
  ['beer', 'wine', 'spirits'].forEach((cat) => {
    router.get(`/${cat}/news/:slug`, (req, res) => {
      res.redirect(301, `/${cat}/reports/${req.params.slug}`);
    });
    router.get(`/${cat}/reviews/:slug`, (req, res) => {
      res.redirect(301, `/${cat}/reports/${req.params.slug}`);
    });
  });

  // GET /:category/:subcategory/:slug - single post with hierarchical URL (NEW - must be before flat slug route)
  router.get('/:category/:subcategory/:slug', (req, res) => {
    const { category, subcategory, slug } = req.params;
    const fullSlug = `${category}/${subcategory}/${slug}`;
    const allPosts = blogService.loadAllPosts();
    const post = blogService.loadPost(fullSlug, allPosts);
    if (!post) {
      res.status(404).send(layout('Not Found', 'Post not found', '/', `<div class="site-content" style="padding:4rem 1rem"><div style="max-width:720px;margin:0 auto"><p style="color:var(--ed-muted)">Post not found. <a href="/" class="text-accent">Back to ${escapeHtml(config.siteName)}</a></p></div></div>`, mergeLayoutOpts(req)));
      return;
    }

    let authorImage = '';
    let authorSlug = '';
    let authorSameAsJson = undefined;
    /** JSON-LD reviewedBy: same reviewer on every article */
    const reviewerName = 'John Jusko';
    const reviewerSlug = 'john-jusko';
    const reviewerSameAsJson = [
      'https://www.linkedin.com/in/john-jusko-5b144b1b4/',
      'https://getbrewledger.com/',
      'https://beerguyscarolinas.com/'
    ];
    const authorsPath = path.join(__dirname, '..', 'content', 'authors.json');
    let authorsData = null;
    if (fs.existsSync(authorsPath)) {
      try {
        authorsData = JSON.parse(fs.readFileSync(authorsPath, 'utf8'));
      } catch (e) {
        console.warn('[blog] Failed to load authors.json:', e.message);
      }
    }

    if (authorsData && post.author) {
      const deptKeys = ['beer', 'wine', 'spirits'];
      for (const cat of deptKeys) {
        if (Array.isArray(authorsData[cat])) {
          const found = authorsData[cat].find((a) => a.name === post.author);
          if (found) {
            authorImage = found.image || '';
            authorSlug = found.slug || '';
            authorSameAsJson = found.sameAs;
            break;
          }
        }
      }
    }

    const authorPressCover = post.author ? `/images/presscovers/${post.author.replace(/\s/g, '')}.jpg` : '';

    const sectionParts = (post.section || '').split('/');

    // Render markdown with internal link injection; Sources after takeaway when braveCitations present
    const htmlBody = renderArticleBodyHtml(post, allPosts);
    const lmConfig = config.leadMagnet || {};
    let articleContentHtml = htmlBody;
    let leadMagnetScript = '';
    if (post.emailGate && post.leadMagnetPdf) {
      articleContentHtml = `<div class="lead-magnet-preview-block">
      <div class="lead-magnet-preview">${htmlBody}<div class="lead-magnet-fade" aria-hidden="true"></div></div>
      ${renderLeadMagnetGate({
        postPath: postPathFromPost(post),
        headline:
          post.emailGateHeadline ||
          lmConfig.defaultHeadline ||
          'This report and full data are available free in your email.',
        buttonText: post.emailGateButton || lmConfig.defaultButton || 'Get my report',
        disclaimer:
          lmConfig.disclaimer || 'By submitting your email you agree to receive updates. Unsubscribe anytime.'
      })}
    </div>`;
      leadMagnetScript = '<script src="/lead-magnet.js" defer></script>';
    }

    // Get Previous/Next posts within the same subcategory
    const sectionPosts = blogService.filterPostsBySection(allPosts, post.section)
      .sort((a, b) => {
        const timeA = a.date ? new Date(a.date).getTime() : 0;
        const timeB = b.date ? new Date(b.date).getTime() : 0;
        return (isNaN(timeA) ? 0 : timeA) - (isNaN(timeB) ? 0 : timeB);
      });
    const currentIndex = sectionPosts.findIndex((p) => p.slug === post.slug);
    // Only provide prev/next if current post was found in its section
    const prevPost = (currentIndex > 0) ? sectionPosts[currentIndex - 1] : null;
    const nextPost = (currentIndex >= 0 && currentIndex < sectionPosts.length - 1) ? sectionPosts[currentIndex + 1] : null;
    
    const prevNextNav = (prevPost || nextPost) ? `
<div class="flex items-center justify-between gap-4 mt-12 pt-8 border-t border-slate-100">
  ${prevPost ? `
  <a href="${escapeHtml(getPostUrl(prevPost))}" class="group flex items-center gap-3 max-w-[45%]">
    <div class="flex-shrink-0 w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center group-hover:bg-red-100 transition">
      <svg class="w-5 h-5 text-slate-500 group-hover:text-red-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7" />
      </svg>
    </div>
    <div class="text-left">
      <span class="text-xs text-slate-400 uppercase tracking-wider">Previous</span>
      <p class="font-medium text-slate-700 group-hover:text-red-600 transition line-clamp-2">${escapeHtml(prevPost.title)}</p>
    </div>
  </a>` : '<div></div>'}
  
  ${nextPost ? `
  <a href="${escapeHtml(getPostUrl(nextPost))}" class="group flex items-center gap-3 max-w-[45%] text-right">
    <div>
      <span class="text-xs text-slate-400 uppercase tracking-wider">Next</span>
      <p class="font-medium text-slate-700 group-hover:text-red-600 transition line-clamp-2">${escapeHtml(nextPost.title)}</p>
    </div>
    <div class="flex-shrink-0 w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center group-hover:bg-red-100 transition">
      <svg class="w-5 h-5 text-slate-500 group-hover:text-red-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
      </svg>
    </div>
  </a>` : '<div></div>'}
</div>` : '';
    
    const leadImg = post.leadImage || post.coverImage || post.listImage || (isIndustryPress(post.section) ? authorPressCover : '');
    const sectionLinksArticle = config.sections || [];
    const sectionLabel = sectionLabelForSectionKey(post.section, sectionLinksArticle);
    
    // Parse section for breadcrumbs - reuse sectionParts from FAQ section, but use route params for fallbacks
    const breadcrumbMainCategory = sectionParts[0] || category;
    const breadcrumbSubCategory = sectionParts[1] || subcategory;
    const categoryDisplayName = breadcrumbMainCategory.charAt(0).toUpperCase() + breadcrumbMainCategory.slice(1);
    const subCategoryDisplayName = sectionLabelForSectionKey(post.section, sectionLinksArticle) || breadcrumbSubCategory.replace(/-/g, ' ');

    // Build breadcrumb navigation
    const breadcrumbHtml = `
<nav class="text-sm text-slate-500 mb-6" aria-label="Breadcrumb">
  <ol class="flex flex-wrap items-center gap-2">
    <li><a href="/" class="hover:text-red-600 transition">Home</a></li>
    <li><span class="text-slate-300">/</span></li>
    <li><a href="/section/${escapeHtml(breadcrumbMainCategory)}" class="hover:text-red-600 transition">${escapeHtml(categoryDisplayName)}</a></li>
    <li><span class="text-slate-300">/</span></li>
    <li><a href="/section/${escapeHtml(post.section || `${breadcrumbMainCategory}/${breadcrumbSubCategory}`)}" class="hover:text-red-600 transition">${escapeHtml(subCategoryDisplayName)}</a></li>
    <li><span class="text-slate-300">/</span></li>
    <li class="text-slate-900 font-medium truncate max-w-[200px]" title="${escapeHtml(post.title)}">${escapeHtml(post.title.length > 40 ? post.title.substring(0, 37) + '...' : post.title)}</li>
  </ol>
</nav>`;

    const currentCategory = (post.section || '').split('/')[0];

    const gatewayPage = isGatewaySection(post.section);
    const evergreenPosts = gatewayPage
      ? getGatewayPillarSidebarPosts(post, 12, allPosts)
      : getEvergreenSidebarPosts(post, 12, allPosts);
    const recentPressPosts = getRecentIndustryPressByCategory(allPosts, currentCategory, post.slug, 3);

    const guidesHeading = gatewayPage ? 'Deep dives &amp; analysis' : 'Guides &amp; analysis';
    const evergreenSidebar = evergreenPosts.length
      ? `<div class="bg-white rounded-xl shadow-sm p-6">
  <h3 class="font-['Bebas_Neue'] text-xl text-slate-900 mb-4 border-b border-slate-100 pb-3">${guidesHeading}</h3>
  <ul class="space-y-4">${articleSidebarPostRowsHtml(evergreenPosts)}</ul>
</div>`
      : '';
    const recentPressSidebar = recentPressPosts.length
      ? `<div class="bg-white rounded-xl shadow-sm p-6">
  <h3 class="font-['Bebas_Neue'] text-xl text-slate-900 mb-4 border-b border-slate-100 pb-3">Recent press</h3>
  <ul class="space-y-4">${articleSidebarPostRowsHtml(recentPressPosts)}</ul>
</div>`
      : '';
    const companySidebar =
      Array.isArray(post.companies) && post.companies.length > 0
        ? `<div class="bg-white rounded-xl shadow-sm p-6 border border-slate-100">
  <h3 class="font-['Bebas_Neue'] text-xl text-slate-900 mb-2 border-b border-slate-100 pb-3">Research this company</h3>
  <p class="text-xs text-slate-500 mb-4">Related articles and guides in one place.</p>
  <ul class="space-y-2">
    ${post.companies
      .map(
        (c) =>
          `<li><a href="/company/${escapeHtml(c.slug)}" class="text-red-600 hover:text-red-700 font-medium text-sm">${escapeHtml(c.name)}</a></li>`
      )
      .join('')}
  </ul>
</div>`
        : '';
    const sidebarPieces = [evergreenSidebar, recentPressSidebar, companySidebar].filter(Boolean);
    const sidebarHtml = sidebarPieces.length
      ? `<div class="space-y-6">${sidebarPieces.join('\n')}</div>`
      : '';

    const crossCategoryPosts = allPosts
      .filter((p) => p.slug !== post.slug)
      .filter((p) => {
        const pCategory = (p.section || '').split('/')[0];
        return pCategory !== currentCategory;  // Different category
      })
      .map((p) => {
        // Score based on tag overlap only
        const matchingTags = (post.tags || []).filter((tag) =>
          (p.tags || []).includes(tag)
        );
        return { post: p, score: matchingTags.length * 3, matchingTags: matchingTags.length };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
      .map((item) => item.post);

    // Build "See Also" cross-category widget
    const seeAlsoWidget = crossCategoryPosts.length > 0 ? `
<div class="bg-white border border-slate-200 rounded-xl p-6 mt-8">
  <h3 class="font-['Bebas_Neue'] text-xl text-slate-900 mb-4 flex items-center gap-2">
    <svg class="w-5 h-5 text-red-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 20l4-16m2 8l4-16M6 9h14M4 15h14" />
    </svg>
    See Also
  </h3>
  <p class="text-sm text-slate-500 mb-4">Related coverage from other categories</p>
  <div class="space-y-4">${crossCategoryPosts.map((p) => {
    const postUrl = getPostUrl(p);
    const pCategory = (p.section || '').split('/')[0];
    const categoryLabel = pCategory.charAt(0).toUpperCase() + pCategory.slice(1);
    return `
    <a href="${escapeHtml(postUrl)}" class="group flex items-start gap-3 p-3 rounded-lg hover:bg-slate-50 transition">
      <div class="flex-shrink-0">
        <span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-800">
          ${escapeHtml(categoryLabel)}
        </span>
      </div>
      <div>
        <h4 class="font-medium text-sm text-slate-800 group-hover:text-red-600 transition line-clamp-2">${escapeHtml(p.title)}</h4>
        <p class="text-xs text-slate-500 mt-1">${escapeHtml(p.date || '')}</p>
      </div>
    </a>
  `;}).join('')}</div>
</div>` : '';

    // Build cross-linking banner for industry-press articles
    let crossLinkBanner = '';
    if (isIndustryPress(post.section)) {
      const parentSection = (config.sections || []).find((s) => s.key === currentCategory);
      const categoryLinks = (parentSection?.children || []).filter((c) => c.key !== post.section);
      
      if (categoryLinks.length > 0) {
        crossLinkBanner = `
<div class="bg-gradient-to-r from-red-600 to-red-700 text-white rounded-xl p-6 mb-8">
  <h3 class="font-['Bebas_Neue'] text-xl mb-2">Explore More ${escapeHtml(currentCategory.charAt(0).toUpperCase() + currentCategory.slice(1))} Coverage</h3>
  <p class="text-red-100 text-sm mb-4">Get deeper insights beyond the press releases.</p>
  <div class="flex flex-wrap gap-2">${categoryLinks.map((link) => `
    <a href="/section/${escapeHtml(link.key)}" class="inline-flex items-center gap-1 bg-white/10 hover:bg-white/20 text-white px-3 py-1.5 rounded-lg text-sm font-medium transition">
      ${escapeHtml(link.label)}
      <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
      </svg>
    </a>
  `).join('')}</div>
</div>`;
      }
    }

    // Hero image section
    const heroHtml = leadImg
      ? `<div class="relative h-[300px] sm:h-[400px] md:h-[500px] bg-slate-900">
  <img src="${escapeHtml(leadImg)}" alt="" class="w-full h-full object-cover" loading="eager">
</div>`
      : '';

    // Article body with Tailwind
    const body = `<article class="bg-white min-h-screen">
  ${heroHtml}
  <div class="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 md:py-12">
    <!-- Breadcrumb Navigation -->
    ${breadcrumbHtml}

    <!-- Article Header -->
    <header class="mb-8">
      ${sectionLabel ? `<span class="inline-block bg-red-600 text-white px-3 py-1 rounded-full text-sm font-medium mb-4">${escapeHtml(sectionLabel)}</span>` : ''}
      <h1 class="font-['Bebas_Neue'] text-4xl md:text-5xl lg:text-6xl text-slate-900 leading-tight mb-6 break-words">${escapeHtml(post.title)}</h1>
      <div class="flex flex-wrap items-center gap-4 text-slate-500 text-sm border-b border-slate-100 pb-6">
        <div class="flex items-center gap-3">
          ${authorImage
            ? `<img src="${escapeHtml(authorImage)}" alt="${escapeHtml(post.author || '')}" class="w-10 h-10 rounded-full object-cover border border-slate-200">`
            : `<div class="w-10 h-10 rounded-full bg-slate-200 flex items-center justify-center text-slate-400">
                <svg class="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
                  <path fill-rule="evenodd" d="M10 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z" clip-rule="evenodd" />
                </svg>
              </div>`}
          <span class="text-slate-700 font-medium">${authorLinkHtml(post.author, config.siteName)}</span>
        </div>
        <span class="text-slate-300">|</span>
        <time class="text-slate-500">${escapeHtml(post.date)}</time>
      </div>
    </header>

    ${crossLinkBanner}

    ${post.takeaways && post.takeaways.length ? `
    <!-- Takeaways Box -->
    <div class="bg-slate-50 border-l-4 border-red-600 rounded-r-lg p-6 mb-8">
      <h3 class="font-['Bebas_Neue'] text-xl text-slate-900 mb-4">Key Takeaways</h3>
      <ul class="space-y-3">
        ${post.takeaways.map((t) => `<li class="flex items-start gap-3">
          <span class="text-red-600 mt-1">—</span>
          <span class="text-slate-700">${escapeHtml(t)}</span>
        </li>`).join('')}
      </ul>
    </div>` : ''}

    <!-- Article Content -->
    <div class="prose prose-lg prose-slate max-w-none blog-post-content">
      ${articleContentHtml}
    </div>

    ${leadMagnetScript}

    ${seeAlsoWidget}

    ${prevNextNav}

    <!-- Article Footer -->
    <div class="mt-12 pt-8 border-t border-slate-100">
      <div class="flex items-center justify-between">
        <a href="/" class="inline-flex items-center gap-2 text-red-600 hover:text-red-700 font-medium transition">
          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 19l-7-7m0 0l7-7m-7 7h18" />
          </svg>
          Back to Home
        </a>
        <span class="text-slate-400 text-sm">Published on ${escapeHtml(post.date)}</span>
      </div>
    </div>
  </div>
</article>`;

    // Build canonical URL for this article
    const canonicalUrl = `${siteBaseUrl(config)}/${fullSlug}`;
    
    // Use NewsArticle schema for industry press sections, regular Article for others
    const isIndustryArticle = isIndustryPress(post.section);
    const authorPerson = {
      '@type': 'Person',
      name: post.author || config.siteName
    };
    const authorSameAs = buildPersonSameAs(authorSlug, authorSameAsJson, SITE_ORIGIN_DEFAULT);
    if (authorSameAs !== undefined) authorPerson.sameAs = authorSameAs;

    const articleSchema = {
      '@type': [isIndustryArticle ? 'NewsArticle' : 'Article', 'WebPage'],
      headline: post.title,
      description: post.excerpt || post.title,
      author: authorPerson,
      datePublished: post.date || '',
      dateModified: post.date || '',
      url: canonicalUrl,
      publisher: {
        '@type': 'Organization',
        name: config.siteName,
        url: '' + siteBaseUrl(config) + '/'
      }
    };
    if (leadImg) articleSchema.image = leadImg.startsWith('http') ? leadImg : `${siteBaseUrl(config)}${leadImg.startsWith('/') ? leadImg : '/' + leadImg}`;
    const reviewedByPerson = {
      '@type': 'Person',
      name: reviewerName
    };
    const reviewerSameAs = buildPersonSameAs(reviewerSlug, reviewerSameAsJson, SITE_ORIGIN_DEFAULT);
    if (reviewerSameAs !== undefined) reviewedByPerson.sameAs = reviewerSameAs;
    articleSchema.reviewedBy = reviewedByPerson;

    const refBy = post.referencedBy && post.referencedBy.length ? post.referencedBy : [];
    if (refBy.length > 0) {
      articleSchema['@id'] = canonicalUrl;
      articleSchema.isReferencedBy = refBy.map((ref) =>
        ref.name
          ? { '@type': 'WebPage', '@id': ref.url, url: ref.url, name: ref.name }
          : ref.url
      );
    }

    // Build BreadcrumbList structured data
    const breadcrumbItems = [
      {
        '@type': 'ListItem',
        position: 1,
        name: 'Home',
        item: '' + siteBaseUrl(config) + '/'
      }
    ];
    
    if (sectionParts[0]) {
      breadcrumbItems.push({
        '@type': 'ListItem',
        position: 2,
        name: sectionParts[0].charAt(0).toUpperCase() + sectionParts[0].slice(1),
        item: `${siteBaseUrl(config)}/section/${sectionParts[0]}`
      });
    }
    
    if (sectionParts[1]) {
      const subSectionLabel = sectionLabelForSectionKey(post.section, sectionLinksArticle) || sectionParts[1];
      breadcrumbItems.push({
        '@type': 'ListItem',
        position: 3,
        name: subSectionLabel,
        item: `${siteBaseUrl(config)}/section/${post.section}`
      });
    }
    
    breadcrumbItems.push({
      '@type': 'ListItem',
      position: breadcrumbItems.length + 1,
      name: post.title,
      item: canonicalUrl
    });
    
    const breadcrumbSchema = {
      '@type': 'BreadcrumbList',
      itemListElement: breadcrumbItems
    };

    // Merge custom structuredData from post frontmatter with generated schemas
    const customSchemas = post.structuredData || [];
    const schemas = [articleSchema, breadcrumbSchema];
    const faqPageSchema = buildFaqPageSchema(post.faq || []);
    if (faqPageSchema) schemas.push(faqPageSchema);
    const allStructuredData = [...schemas, ...customSchemas];

    res.send(layout(post.title, post.excerpt || post.title, `/${fullSlug}`, body, mergeLayoutOpts(req, {
      sectionLinks: config.sections || [],
      sidebarHtml,
      structuredData: allStructuredData,
      canonicalUrl,
      ogImage: leadImg ? (leadImg.startsWith('http') ? leadImg : `${siteBaseUrl(config)}${leadImg.startsWith('/') ? leadImg : '/' + leadImg}`) : null,
      recentTickerPosts: allPosts.slice(0, 20)
    })));
  });

  // GET /:slug - redirect old flat URLs to new hierarchical URLs (must be after /history, /about, /contact)
  router.get('/:slug', (req, res) => {
    const slug = req.params.slug;
    const allPostsFlat = blogService.loadAllPosts();
    const post = blogService.loadPost(slug, allPostsFlat);
    if (!post) {
      res.status(404).send(layout('Not Found', 'Post not found', '/', `<div class="site-content" style="padding:4rem 1rem"><div style="max-width:720px;margin:0 auto"><p style="color:var(--ed-muted)">Post not found. <a href="/" class="text-accent">Back to ${escapeHtml(config.siteName)}</a></p></div></div>`, mergeLayoutOpts(req)));
      return;
    }
    
    // Redirect to new hierarchical URL with 301 (permanent redirect)
    const newUrl = getPostUrl(post);
    res.redirect(301, newUrl);
  });

  // Setup IndexNow scheduler - runs every 30 minutes
  // Only submits to Bing if there are actual changes and IndexNow is configured
  const INDEXNOW_INTERVAL = 30 * 60 * 1000; // 30 minutes in milliseconds

  function startIndexNowScheduler() {
    const isConfigured = config.indexNow && config.indexNow.enabled;
    
    if (isConfigured) {
      console.log('[IndexNow Scheduler] Starting - will check every 30 minutes');
    } else {
      console.log('[IndexNow Scheduler] Starting - checking sitemap changes only (IndexNow API not configured)');
    }

    // Run immediately on startup (with small delay to let server fully start)
    setTimeout(async () => {
      console.log('[IndexNow Scheduler] Initial check...');
      const result = await checkAndSubmitToIndexNow(false);
      
      if (result.error === 'IndexNow not enabled') {
        console.log('[IndexNow] Sitemap tracking active - API key not configured');
      } else if (result.submitted && result.success) {
        console.log(`[IndexNow] Submitted ${result.urlsSubmitted} URLs to Bing (status: ${result.submission?.statusCode}, snapshot updated)`);
      } else if (result.submitted && !result.success) {
        console.error(`[IndexNow] Submission failed (status: ${result.submission?.statusCode}) - URLs will be retried. Error: ${result.submission?.response || result.error || 'Unknown'}`);
      } else if (result.reason) {
        console.log(`[IndexNow] ${result.reason}`);
      } else if (result.error) {
        console.log(`[IndexNow] Error: ${result.error}`);
      }
    }, 5000);

    // Then run every 30 minutes
    setInterval(async () => {
      const timestamp = new Date().toISOString();
      console.log(`[IndexNow Scheduler] Running scheduled check at ${timestamp}`);

      try {
        const result = await checkAndSubmitToIndexNow(false);

        if (result.error === 'IndexNow not enabled') {
          console.log('[IndexNow] Sitemap tracking active - API key not configured');
        } else if (result.submitted && result.success) {
          console.log(`[IndexNow] Successfully submitted ${result.submissionType} update (snapshot updated):`);
          console.log(`  - URLs submitted: ${result.urlsSubmitted}`);
          console.log(`  - Total URLs: ${result.totalUrls}`);
          console.log(`  - New URLs: ${result.changes.added}`);
          console.log(`  - Removed URLs: ${result.changes.removed}`);
          console.log(`  - Bing response: ${result.submission?.statusCode}`);
        } else if (result.submitted && !result.success) {
          console.error(`[IndexNow] Submission failed (snapshot NOT updated) - will retry on next run:`);
          console.error(`  - URLs attempted: ${result.urlsSubmitted}`);
          console.error(`  - Bing response: ${result.submission?.statusCode}`);
          console.error(`  - Error: ${result.submission?.response || result.error || 'Unknown error'}`);
        } else if (result.reason) {
          console.log(`[IndexNow] ${result.reason}`);
        } else if (result.error) {
          console.error(`[IndexNow] Error: ${result.error}`);
        }
      } catch (error) {
        console.error('[IndexNow Scheduler] Unexpected error:', error.message);
      }
    }, INDEXNOW_INTERVAL);
  }

  // Start the scheduler always - it will check internally if IndexNow is properly configured
  startIndexNowScheduler();

  return router;
};
