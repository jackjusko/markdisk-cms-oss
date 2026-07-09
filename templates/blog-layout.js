const fs = require('fs');
const path = require('path');
const { getReadFinderFragments } = require('./read-finder-snippet');
const { buildPersonSameAs } = require('../services/authorStructuredData');
const { getRecentTickerPosts, getPostUrl, SECTION_LABELS } = require('../services/blog');

/**
 * Editorial layout for markdisk-cms.
 */
function escapeHtml(s) {
  if (!s || typeof s !== 'string') return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

const RECENT_TICKER_COUNT = 20;

function buildRecentTickerHtml(options = {}) {
  if (options.recentTicker === false) return '';
  let posts;
  try {
    if (Array.isArray(options.recentTickerPosts) && options.recentTickerPosts.length > 0) {
      posts = options.recentTickerPosts.slice(0, RECENT_TICKER_COUNT);
    } else {
      posts = getRecentTickerPosts(RECENT_TICKER_COUNT);
    }
  } catch {
    return '';
  }
  if (!posts.length) return '';

  const itemsHtml = posts
    .map((p) => {
      const href = escapeHtml(getPostUrl(p));
      const title = escapeHtml(p.title || 'Untitled');
      const sec = p.section ? SECTION_LABELS[p.section] || p.section : '';
      const secHtml = sec
        ? `<span class="recent-ticker-section">${escapeHtml(sec)}</span>`
        : '';
      return `<a href="${href}" class="recent-ticker-link">${secHtml}<span class="recent-ticker-title">${title}</span></a><span class="recent-ticker-sep" aria-hidden="true">·</span>`;
    })
    .join('');

  const segment = `<div class="recent-ticker-segment">${itemsHtml}</div>`;

  return `
    <div class="recent-ticker border-t border-slate-700/80 bg-slate-800" role="region" aria-label="Latest headlines">
      <div class="recent-ticker-viewport">
        <div class="recent-ticker-track">
          ${segment}
          ${segment}
        </div>
      </div>
    </div>`;
}

function layout(title, metaDescription, canonical, bodyHtml, options = {}) {
  const config = options.config || {};
  const baseUrl = String(config.baseUrl || 'http://localhost:3080').replace(/\/$/, '');
  const siteName = config.siteName || 'Markdisk';
  const siteTagline = config.siteTagline || 'A file-based publishing CMS';
  const sectionLinks = options.sectionLinks || config.sections || [];
  const navSectionLinks = sectionLinks.filter((s) => !s.moreOnly);
  const sidebarHtml = options.sidebarHtml || '';
  const structuredData = options.structuredData || [];

  const fullCanonical = canonical
    ? canonical.startsWith('http')
      ? canonical
      : `${baseUrl}${canonical}`
    : `${baseUrl}/`;

  const websiteSchema = {
    '@type': 'WebSite',
    name: siteName,
    url: `${baseUrl}/`,
    description: siteTagline
  };

  let authorsData = {};
  try {
    const authorsPath = path.join(__dirname, '..', 'content', 'authors.json');
    if (fs.existsSync(authorsPath)) {
      authorsData = JSON.parse(fs.readFileSync(authorsPath, 'utf8'));
    }
  } catch (_) {
    /* ignore */
  }

  const employees = [];
  if (authorsData && typeof authorsData === 'object') {
    Object.values(authorsData).forEach((dept) => {
      if (Array.isArray(dept)) {
        dept.forEach((author) => {
          if (author && author.name) {
            const person = { '@type': 'Person', name: author.name };
            const sameAs = buildPersonSameAs(author.slug, author.sameAs, baseUrl);
            if (sameAs !== undefined) person.sameAs = sameAs;
            employees.push(person);
          }
        });
      }
    });
  }

  const organizationSchema = {
    '@type': 'Organization',
    name: siteName,
    url: `${baseUrl}/`
  };
  if (employees.length > 0) {
    organizationSchema.employee = employees;
  }

  const allSchemas = [websiteSchema, organizationSchema, ...structuredData].filter(Boolean);
  const graphSchema = {
    '@context': 'https://schema.org',
    '@graph': allSchemas
  };

  const graphJson = JSON.stringify(graphSchema)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
  const schemaScripts = `  <script type="application/ld+json">${graphJson}</script>`;

  const { readFinderHtml, readFinderScriptsStr } = getReadFinderFragments({
    enabled: options.readFinder !== false
  });

  function sectionParentHref(s) {
    const raw = s && s.navHref;
    if (typeof raw === 'string' && raw.startsWith('/') && !raw.includes('://')) {
      return raw;
    }
    return `/section/${s.key}`;
  }

  const headerNav = navSectionLinks
    .map((s) => {
      const parentHref = escapeHtml(sectionParentHref(s));
      if (s.children && s.children.length > 0) {
        const childLinks = s.children
          .map(
            (c) =>
              `<a href="/section/${escapeHtml(c.key)}" class="block px-4 py-2 text-sm text-slate-700 hover:bg-slate-50 hover:text-red-600 transition">${escapeHtml(c.label)}</a>`
          )
          .join('');
        return `<div class="relative group">
  <a href="${parentHref}" class="flex items-center gap-1 text-slate-300 hover:text-white transition py-2">
    ${escapeHtml(s.label)}
    <svg class="w-4 h-4 transition-transform group-hover:rotate-180" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
    </svg>
  </a>
  <div class="absolute left-0 mt-0 w-48 bg-white rounded-md shadow-lg opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 z-50 border border-slate-200">
    <div class="py-1">${childLinks}</div>
  </div>
</div>`;
      }
      return `<a href="${parentHref}" class="text-slate-300 hover:text-white transition py-2">${escapeHtml(s.label)}</a>`;
    })
    .join('');

  const moreMenuLinks = [
    { label: 'Search', href: '/search' },
    { label: 'About', href: '/about' },
    { label: 'Contact', href: '/contact' },
    { label: 'Privacy', href: '/pp' },
    { label: 'API', href: '/api-docs' }
  ];

  const moreDropdownLinks = moreMenuLinks
    .map(
      (link) =>
        `<a href="${escapeHtml(link.href)}" class="block px-4 py-2 text-sm text-slate-700 hover:bg-slate-50 hover:text-red-600 transition">${escapeHtml(link.label)}</a>`
    )
    .join('');

  const footerMoreLinks = moreMenuLinks
    .map(
      (link) =>
        `<li><a href="${escapeHtml(link.href)}" class="text-slate-400 hover:text-white transition text-sm">${escapeHtml(link.label)}</a></li>`
    )
    .join('');

  const footerSectionColumns = navSectionLinks
    .map((s) => {
      const footParentHref = escapeHtml(sectionParentHref(s));
      if (s.children && s.children.length > 0) {
        const childLinks = s.children
          .map(
            (c) =>
              `<li><a href="/section/${escapeHtml(c.key)}" class="text-slate-400 hover:text-white transition text-sm">${escapeHtml(c.label)}</a></li>`
          )
          .join('');
        return `<div><h4 class="text-white font-semibold mb-3"><a href="${footParentHref}" class="hover:text-red-200 transition">${escapeHtml(s.label)}</a></h4><ul class="space-y-2">${childLinks}</ul></div>`;
      }
      return `<div><h4 class="text-white font-semibold mb-3"><a href="${footParentHref}" class="hover:text-red-200 transition">${escapeHtml(s.label)}</a></h4></div>`;
    })
    .join('');

  const mobileNavScript = `
<script>
  document.addEventListener('DOMContentLoaded', function() {
    const mobileMenuBtn = document.getElementById('mobile-menu-btn');
    const mobileMenu = document.getElementById('mobile-menu');
    if (mobileMenuBtn && mobileMenu) {
      mobileMenuBtn.addEventListener('click', function() {
        mobileMenu.classList.toggle('hidden');
      });
    }
  });
</script>`;

  const headerHtml = `
  <header class="bg-slate-900 text-white sticky top-0 z-50 shadow-md">
    <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
      <div class="flex items-center justify-between h-16">
        <a href="/" class="flex flex-col hover:opacity-90 transition">
          <span class="font-['Bebas_Neue'] text-2xl tracking-wide leading-none">${escapeHtml(siteName)}</span>
          <span class="text-xs text-slate-400 leading-none mt-0.5">${escapeHtml(siteTagline)}</span>
        </a>
        <nav class="hidden md:flex items-center gap-4 text-sm font-medium flex-wrap justify-end">
          <a href="/search" class="text-slate-300 hover:text-white transition py-2">Search</a>
          ${headerNav}
          <div class="relative group">
            <a href="#" class="flex items-center gap-1 text-slate-300 hover:text-white transition py-2" onclick="event.preventDefault();">
              More
              <svg class="w-4 h-4 transition-transform group-hover:rotate-180" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
              </svg>
            </a>
            <div class="absolute right-0 mt-0 w-48 bg-white rounded-md shadow-lg opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 z-50 border border-slate-200">
              <div class="py-1">${moreDropdownLinks}</div>
            </div>
          </div>
        </nav>
        <button id="mobile-menu-btn" class="md:hidden p-2 text-slate-300 hover:text-white transition" aria-label="Open menu">
          <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>
      </div>
      <nav id="mobile-menu" class="hidden md:hidden pb-4 border-t border-slate-700 mt-2">
        <div class="flex flex-col gap-2 pt-4">
          <a href="/search" class="text-slate-300 hover:text-white transition py-2">Search</a>
          ${navSectionLinks
            .map((s) => {
              const mobParentHref = escapeHtml(sectionParentHref(s));
              if (s.children && s.children.length > 0) {
                const childLinks = s.children
                  .map(
                    (c) =>
                      `<a href="/section/${escapeHtml(c.key)}" class="pl-4 text-slate-400 hover:text-white transition py-1 text-sm">${escapeHtml(c.label)}</a>`
                  )
                  .join('');
                return `<div class="flex flex-col"><a href="${mobParentHref}" class="text-white font-medium py-2">${escapeHtml(s.label)}</a>${childLinks}</div>`;
              }
              return `<a href="${mobParentHref}" class="text-slate-300 hover:text-white transition py-2">${escapeHtml(s.label)}</a>`;
            })
            .join('')}
          <div class="flex flex-col">
            <span class="text-white font-medium py-2">More</span>
            ${moreMenuLinks
              .map(
                (link) =>
                  `<a href="${escapeHtml(link.href)}" class="pl-4 text-slate-400 hover:text-white transition py-1 text-sm">${escapeHtml(link.label)}</a>`
              )
              .join('')}
          </div>
        </div>
      </nav>
    </div>
${buildRecentTickerHtml(options)}
  </header>`;

  const footerHtml = `
  <footer class="bg-slate-900 text-slate-300 mt-auto">
    <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
      <div class="grid grid-cols-2 md:grid-cols-4 gap-8 mb-8">
        <div class="col-span-2 md:col-span-1">
          <a href="/" class="block mb-4">
            <span class="font-['Bebas_Neue'] text-xl text-white">${escapeHtml(siteName)}</span>
          </a>
          <p class="text-sm text-slate-400 mb-4">${escapeHtml(siteTagline)}</p>
        </div>
        <div>
          <h4 class="text-white font-semibold mb-3">Pages</h4>
          <ul class="space-y-2">${footerMoreLinks}</ul>
        </div>
        ${footerSectionColumns}
      </div>
      <div class="border-t border-slate-800 pt-8">
        <p class="text-sm text-slate-500">© ${new Date().getFullYear()} ${escapeHtml(siteName)}. All rights reserved.</p>
      </div>
    </div>
  </footer>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title ? escapeHtml(title) + ' | ' : ''}${escapeHtml(siteName)}</title>
  <meta name="description" content="${escapeHtml(metaDescription || siteTagline)}">
  ${options.metaRobots ? `<meta name="robots" content="${escapeHtml(options.metaRobots)}">` : ''}
  <link rel="canonical" href="${escapeHtml(fullCanonical)}">
  <link rel="alternate" type="application/rss+xml" title="${escapeHtml(siteName)} Feed" href="/feed.xml">
  ${options.paginationLinks || ''}
  <meta property="og:type" content="article">
  <meta property="og:url" content="${escapeHtml(options.canonicalUrl || fullCanonical)}">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(metaDescription || siteTagline)}">
  <meta property="og:site_name" content="${escapeHtml(siteName)}">
  ${options.ogImage ? `<meta property="og:image" content="${escapeHtml(options.ogImage)}">` : ''}
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(title)}">
  <meta name="twitter:description" content="${escapeHtml(metaDescription || siteTagline)}">
  <link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Source+Serif+4:ital,wght@0,400;0,600;0,700;1,400&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/styles.css">
  <script src="https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4"></script>
${schemaScripts}
  ${options.headExtra || ''}
</head>
<body class="bg-slate-50 min-h-screen flex flex-col">
${headerHtml}
  <main class="flex-grow">
    ${
      sidebarHtml
        ? `
    <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <div class="flex flex-col lg:flex-row gap-8">
        <div class="flex-1 min-w-0">${bodyHtml}</div>
        <aside class="lg:w-80 flex-shrink-0">${sidebarHtml}</aside>
      </div>
    </div>`
        : bodyHtml
    }
  </main>
${footerHtml}
${readFinderHtml}
  ${mobileNavScript}${readFinderScriptsStr}
</body>
</html>`;
}

module.exports = { layout, escapeHtml };
