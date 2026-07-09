/**
 * One-time OSS extraction patches for markdisk-cms.
 * Run: node scripts/patch-for-oss.cjs
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

function patchServicesBlog() {
  const file = path.join(root, 'services', 'blog.js');
  let c = fs.readFileSync(file, 'utf8');

  // Replace hardcoded SECTION_LABELS block with config-driven builder
  c = c.replace(
    /const SECTION_LABELS = \{[\s\S]*?\};\n\nconst INDUSTRY_PRESS_SECTIONS = [\s\S]*?\n\};\n\nfunction isIndustryPress\(section\) \{[\s\S]*?\n\}/,
    `let _sectionLabelsCache = null;

function buildSectionLabelsFromConfig() {
  if (_sectionLabelsCache) return _sectionLabelsCache;
  const labels = {};
  try {
    const config = require('../config');
    for (const s of config.sections || []) {
      labels[s.key] = s.label;
      for (const child of s.children || []) {
        labels[child.key] = \`\${s.label} - \${child.label}\`;
      }
    }
  } catch (_) {
    /* config may be unavailable in some scripts */
  }
  _sectionLabelsCache = labels;
  return labels;
}

const SECTION_LABELS = new Proxy(
  {},
  {
    get(_t, prop) {
      const labels = buildSectionLabelsFromConfig();
      return labels[prop];
    },
    ownKeys() {
      return Object.keys(buildSectionLabelsFromConfig());
    },
    getOwnPropertyDescriptor(_t, prop) {
      const v = buildSectionLabelsFromConfig()[prop];
      if (v === undefined) return undefined;
      return { enumerable: true, configurable: true, value: v };
    }
  }
);

function isIndustryPress() {
  return false;
}`
  );

  // Generic sectionFromSlug from folder path
  c = c.replace(
    /function sectionFromSlug\(slug\) \{[\s\S]*?return '';\n\}/,
    `function sectionFromSlug(slug) {
  if (!slug || typeof slug !== 'string') return '';
  const s = slug.toLowerCase().replace(/\\\\/g, '/').replace(/^\\/+/, '');
  const parts = s.split('/').filter(Boolean);
  if (parts.length >= 2) {
    return \`\${parts[0]}/\${parts[1]}\`;
  }
  if (parts.length === 1) {
    return parts[0];
  }
  return '';
}`
  );

  // Generic filterPostsBySection
  c = c.replace(
    /function filterPostsBySection\(posts, sectionKey\) \{[\s\S]*?return posts\.filter\(\(p\) => p\.section === normalizedKey\);\n\}/,
    `function filterPostsBySection(posts, sectionKey) {
  const key = (sectionKey || '').toLowerCase().replace(/\\s+/g, '-');
  return posts.filter((p) => {
    const sec = (p.section || '').toLowerCase();
    if (!sec) return false;
    if (sec === key) return true;
    if (key.includes('/')) return sec === key;
    return sec === key || sec.startsWith(key + '/');
  });
}`
  );

  // Simplify evergreen/gateway - all sections are evergreen
  c = c.replace(
    /function isEvergreenSection\(section\) \{\n  return !isIndustryPress\(section\);\n\}/,
    'function isEvergreenSection() { return true; }'
  );

  c = c.replace(
    /const GATEWAY_SECTIONS = [\s\S]*?const PILLAR_SECTIONS = new Set\([\s\S]*?\]\);/,
    `const GATEWAY_SECTIONS = [];
const PILLAR_SECTIONS = new Set();`
  );

  c = c.replace(
    /function topLevelCategoryFromSection\(section\) \{[\s\S]*?return '';\n\}/,
    `function topLevelCategoryFromSection(section) {
  if (!section || typeof section !== 'string') return '';
  return section.split('/')[0].toLowerCase().trim();
}`
  );

  c = c.replace(
    /function getRecentIndustryPressByCategory\([\s\S]*?\)\.slice\(0, limit\);\n\}/,
    `function getRecentIndustryPressByCategory(allPosts, category, excludeSlug, limit = 3) {
  if (!Array.isArray(allPosts) || !category) return [];
  return sortPostsByDateDesc(
    allPosts.filter(
      (p) =>
        p.slug !== excludeSlug &&
        (p.section || '').split('/')[0] === category
    )
  ).slice(0, limit);
}`
  );

  fs.writeFileSync(file, c);
  console.log('Patched services/blog.js');
}

function removeBlock(c, startMarker, endMarker) {
  const start = c.indexOf(startMarker);
  if (start === -1) return c;
  const end = c.indexOf(endMarker, start + startMarker.length);
  if (end === -1) return c;
  return c.slice(0, start) + c.slice(end);
}

function patchBlogRoutes() {
  const file = path.join(root, 'routes', 'blog.js');
  let c = fs.readFileSync(file, 'utf8');

  c = c.replace(
    / \* Blog routes[\s\S]*?\n \*\//,
    ` * Blog routes - server-rendered HTML at root`
  );

  c = c.replace(/const \{ isBevWireApp \} = require\('\.\.\/services\/bevWireAppClient'\);\n/, '');
  c = c.replace(
    /const \{ normalizeWineryBase, winerySlugPath \} = require\('\.\.\/wineries\/router'\);\n/,
    ''
  );
  c = c.replace(/  getRecentIndustryPressByCategory,\n/, '');
  c = c.replace(/  isIndustryPress,\n/, '');

  c = c.replace(
    /function mergeLayoutOpts\(req, extra = \{\}\) \{\n    return \{ \.\.\.layoutOpts, \.\.\.extra, embedApp: isBevWireApp\(req, config\) \};\n  \}/,
    'function mergeLayoutOpts(req, extra = {}) {\n    return { ...layoutOpts, ...extra };\n  }'
  );

  c = c.replace(
    /  function requireRagApiKey\(req, res, next\) \{[\s\S]*?  \}\n\n/,
    ''
  );

  // Helper after module.exports function starts
  if (!c.includes('function siteBaseUrl(config)')) {
    c = c.replace(
      /module\.exports = function blogRoutes\(config\) \{\n  const router = express\.Router\(\);/,
      `function siteBaseUrl(config) {
  return String(config.baseUrl || 'http://localhost:3080').replace(/\\/$/, '');
}

module.exports = function blogRoutes(config) {
  const router = express.Router();`
    );
  }

  c = c.replace(/const baseUrl = 'https:\/\/bevwire\.com';/g, 'const baseUrl = siteBaseUrl(config);');
  c = c.replace(/const baseUrl = `https:\/\/\$\{host\}`;/g, 'const baseUrl = siteBaseUrl(config);');

  // Remove RAG + companies routes
  c = removeBlock(c, '  // GET /api/rag/articles.json', '  // Static page wrapper helper');

  // Simplify static sitemap URLs
  c = c.replace(
    /const staticUrls = \[[\s\S]*?\];/,
    `const staticUrls = [
      { loc: '/', changefreq: 'weekly', priority: '1.0' },
      { loc: '/about', changefreq: 'monthly', priority: '0.7' },
      { loc: '/contact', changefreq: 'monthly', priority: '0.7' },
      { loc: '/pp', changefreq: 'monthly', priority: '0.5' },
      { loc: '/search', changefreq: 'weekly', priority: '0.6' },
      { loc: '/api-docs', changefreq: 'monthly', priority: '0.5' }
    ];`
  );

  // Remove company URLs from sitemap
  c = c.replace(
    /const companyRows = blogService\.listCompaniesWithPosts\(\);[\s\S]*?}\);\n\n    const labelBasePath/,
    'const labelBasePath'
  );
  c = c.replace(
    /const labelBasePath[\s\S]*?console\.warn\('\[sitemap\] shop URLs skipped:', e\.message\);\n    \}\n\n    const urlEntries/,
    `const urlEntries`
  );
  c = c.replace(
    /\.\.\.companyUrls,\n      \.\.\.postUrls,\n      \.\.\.labelUrlEntries,\n      \.\.\.wineryUrlEntries,\n      \.\.\.shopUrlEntries/,
    '...postUrls'
  );

  // Simplify getCurrentSitemapUrls
  c = c.replace(
    /async function getCurrentSitemapUrls\(\) \{[\s\S]*?return core\.sort\(\);\n  \}/,
    `async function getCurrentSitemapUrls() {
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
  }`
  );

  c = c.replace(/'User-Agent': 'BevWire-IndexNow\/1\.0'/g, "'User-Agent': 'Markdisk-IndexNow/1.0'");
  c = c.replace(/config\.siteName \|\| 'BevWire'/g, "config.siteName || 'Markdisk'");
  c = c.replace(/<generator>BevWire CMS<\/generator>/g, '<generator>markdisk-cms</generator>');

  // Homepage: simplify breaking news
  c = c.replace(
    /const nonWirePosts = posts\.filter\(\(p\) => !isIndustryPress\(p\.section\)\);/,
    'const nonWirePosts = posts;'
  );
  c = c.replace(
    /const breakingPosts = sortPostsByDateDesc\(posts\.filter\(\(p\) => isIndustryPress\(p\.section\)\)\)\.slice\(0, 7\);/,
    "const breakingPosts = sortPostsByDateDesc(posts.filter((p) => (p.section || '').startsWith('news'))).slice(0, 7);"
  );
  c = c.replace(
    /<a href="\/section\/beer" class="text-sm text-red-600 hover:text-red-700 transition">View All<\/a>/,
    '<a href="/section/news" class="text-sm text-red-600 hover:text-red-700 transition">View All</a>'
  );
  c = c.replace(
    /<h3 class="font-\['Bebas_Neue'\] text-xl text-slate-900">Breaking News Analysis<\/h3>[\s\S]*?<\/div>\n        <\/div>/,
    `<h3 class="font-['Bebas_Neue'] text-xl text-slate-900">Recent News</h3>
        </div>`
  );
  c = c.replace(
    /: '<li class="py-4 text-center text-slate-400 text-sm">No industry press analysis yet.<\/li>'/,
    ": '<li class=\"py-4 text-center text-slate-400 text-sm\">No recent news yet.</li>'"
  );
  c = c.replace(
    /childKeys\.includes\(p\.section\) && !isIndustryPress\(p\.section\)/g,
    'childKeys.includes(p.section)'
  );

  // Remove press icon special casing in thumbnails
  c = c.replace(
    /const isIndustry = isIndustryPress\(p\.section\);\n      const thumbImg = isIndustry \? '\/images\/pressicon\.avif' : \(p\.leadImage \|\| p\.coverImage \|\| p\.listImage\);\n      const imgContainerClass = isIndustry \? 'aspect-square bg-slate-50 p-4' : 'aspect-video';\n      const imgClass = isIndustry \? 'w-full h-full object-contain' : 'w-full h-full object-cover group-hover:scale-105 transition duration-300';/g,
    "const thumbImg = p.leadImage || p.coverImage || p.listImage;\n      const imgContainerClass = 'aspect-video';\n      const imgClass = 'w-full h-full object-cover group-hover:scale-105 transition duration-300';"
  );
  c = c.replace(
    /const isIndustry = isIndustryPress\(p\.section\);\n      const thumbImg = isIndustry \? '\/images\/pressicon\.avif' : \(p\.leadImage \|\| p\.coverImage \|\| p\.listImage\);\n      const imgClass = isIndustry \? 'w-20 h-20 object-contain rounded bg-slate-50 p-2' : 'w-20 h-20 object-cover rounded';/g,
    "const thumbImg = p.leadImage || p.coverImage || p.listImage;\n      const imgClass = 'w-20 h-20 object-cover rounded';"
  );

  c = c.replace(
    /resolveHomeFeaturedPost\(posts, config\) \{\n  const nonIndustry = posts\.filter\(\(p\) => !isIndustryPress\(p\.section\)\);/,
    'resolveHomeFeaturedPost(posts, config) {\n  const nonIndustry = posts;'
  );

  // Remove BevWire-specific static routes
  c = removeBlock(c, '  // GET /history - static history page', '  // GET /about - static about page');
  c = removeBlock(c, '  // GET /publisher-standards - static publisher standards page', '  // GET /support - static support page');
  c = removeBlock(c, '  // GET /support - static support page', '  function loadSponsorsList()');
  c = removeBlock(c, '  function loadSponsorsList()', '  // GET /pp - static privacy policy page');

  // Generic api-docs
  c = c.replace(
    /router\.get\('\/api-docs',[\s\S]*?\/api-docs',\n        body,\n        mergeLayoutOpts\(req, \{ sectionLinks \}\)\n      \)\n    \);\n  \}\);/,
    `router.get('/api-docs', (req, res) => {
    const sectionLinks = config.sections || [];
    const base = siteBaseUrl(config);
    const body = staticPageBody(
      'API',
      'Read-only JSON endpoints',
      \`<p><code>GET /api/read-finder-index.json</code> — article metadata for the read-finder widget (ETag support).</p>
      <p><code>GET /search</code> — full-text search across posts.</p>
      <pre class="bg-slate-100 rounded-lg p-4 text-sm overflow-x-auto"><code>curl -sS "\${base}/api/read-finder-index.json"</code></pre>\`
    );
    res.send(layout('API', 'markdisk-cms API reference', '/api-docs', body, mergeLayoutOpts(req, { sectionLinks })));
  });`
  );

  c = c.replace(/About BevWire/g, 'About');
  c = c.replace(/Contact BevWire/g, 'Contact');
  c = c.replace(/Get in touch with the BevWire team/g, 'Get in touch');
  c = c.replace(/staff@bevwire\.com/g, 'hello@example.com');

  // Remove ORIGINAL_PRESS_SPLIT usage - keep function but noop split
  c = c.replace(/const ORIGINAL_PRESS_SPLIT = [\s\S]*?;/, '');

  fs.writeFileSync(file, c);
  console.log('Patched routes/blog.js');
}

patchServicesBlog();
patchBlogRoutes();
console.log('OSS patches complete.');
