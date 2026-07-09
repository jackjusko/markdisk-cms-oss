/**
 * Blog service - loads markdown posts from content/blog/
 * Parses YAML frontmatter and renders markdown with marked.
 */
const fs = require('fs');
const path = require('path');
const { marked } = require('marked');
const yaml = require('js-yaml');
const { SITE_ORIGIN_DEFAULT } = require('./authorStructuredData');

// Simple HTML escape function for the renderer
function escapeHtml(text) {
  if (!text || typeof text !== 'string') return '';
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Sanitize href to prevent XSS via dangerous protocols
function sanitizeHref(href) {
  if (!href || typeof href !== 'string') return '#';
  
  // Allow relative URLs, http, https, mailto, tel
  const allowedProtocols = ['http:', 'https:', 'mailto:', 'tel:'];
  const lowerHref = href.toLowerCase().trim();
  
  // Check for dangerous protocols
  const dangerousProtocols = ['javascript:', 'data:', 'vbscript:', 'file:', 'about:', 'blob:'];
  if (dangerousProtocols.some(p => lowerHref.startsWith(p))) {
    return '#';
  }
  
  // If it has a protocol prefix that's not allowed, block it
  if (lowerHref.includes(':') && !allowedProtocols.some(p => lowerHref.startsWith(p))) {
    return '#';
  }
  
  return href;
}

// Helper to check if a link is internal (same site)
function isInternalLink(href) {
  if (!href || typeof href !== 'string') return false;
  // Internal links start with / or are relative (no protocol)
  return href.startsWith('/') || !href.includes('://');
}

/**
 * Manual dofollow: use [text](url "dofollow") or [text](url "Tooltip | dofollow").
 * Never applied automatically; external links default to rel="nofollow".
 */
function parseLinkTitleForDofollow(rawTitle) {
  if (rawTitle == null || typeof rawTitle !== 'string') {
    return { displayTitle: '', dofollow: false };
  }
  const t = rawTitle.trim();
  if (/^dofollow$/i.test(t)) {
    return { displayTitle: '', dofollow: true };
  }
  const pipe = t.match(/^(.+?)\s*\|\s*dofollow\s*$/i);
  if (pipe) {
    return { displayTitle: pipe[1].trim(), dofollow: true };
  }
  return { displayTitle: rawTitle, dofollow: false };
}

// Custom renderer to add nofollow to external links only
const renderer = new marked.Renderer();
renderer.link = function({ href, title, text }) {
  const safeHref = escapeHtml(sanitizeHref(href));
  const safeText = escapeHtml(text);
  const { displayTitle, dofollow } = parseLinkTitleForDofollow(title);
  const titleAttr = displayTitle ? ` title="${escapeHtml(displayTitle)}"` : '';
  const internal = isInternalLink(href);
  const relAttr = internal || dofollow ? '' : ' rel="nofollow"';
  return `<a href="${safeHref}"${titleAttr}${relAttr}>${safeText}</a>`;
};

marked.setOptions({ 
  breaks: true,
  renderer: renderer 
});

const CONTENT_DIR = path.join(__dirname, '..', 'content', 'blog');

let _sectionLabelsCache = null;

function buildSectionLabelsFromConfig() {
  if (_sectionLabelsCache) return _sectionLabelsCache;
  const labels = {};
  try {
    const config = require('../config');
    for (const s of config.sections || []) {
      labels[s.key] = s.label;
      for (const child of s.children || []) {
        labels[child.key] = `${s.label} - ${child.label}`;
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
      return buildSectionLabelsFromConfig()[prop];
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
}

function unquote(val) {
  if (typeof val !== 'string') return val;
  const s = val.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

function normalizeSectionKey(label) {
  if (!label || typeof label !== 'string') return '';
  // Allow / for hierarchical paths, but normalize spaces and special chars otherwise
  return label.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-/]/g, '');
}

const MAX_REFERENCED_BY = 25;

/**
 * Normalize frontmatter `referencedBy` for Schema.org isReferencedBy (external http(s) URLs only).
 * @param {unknown} raw - YAML value: string, array of strings, or array of { url, name? }
 * @returns {{ url: string, name?: string }[]}
 */
function normalizeReferencedBy(raw) {
  if (raw == null || raw === '') return [];
  const items = Array.isArray(raw) ? raw : [raw];
  const seen = new Set();
  const out = [];
  for (const item of items) {
    if (out.length >= MAX_REFERENCED_BY) break;
    let urlStr = '';
    let name = '';
    if (typeof item === 'string') {
      urlStr = item.trim();
    } else if (item && typeof item === 'object' && !Array.isArray(item)) {
      urlStr = item.url != null ? String(item.url).trim() : '';
      name = item.name != null ? String(item.name).trim() : '';
    } else {
      continue;
    }
    if (!urlStr) continue;
    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch {
      continue;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
    const key = parsed.href;
    if (seen.has(key)) continue;
    seen.add(key);
    if (name) out.push({ url: key, name });
    else out.push({ url: key });
  }
  return out;
}

const MAX_BRAVE_CITATIONS = 30;

/**
 * Normalize frontmatter `braveCitations` from the editorial pipeline (https URLs, deduped).
 * @param {unknown} raw - YAML: array of { url, title? }
 * @returns {{ url: string, title?: string }[]}
 */
function normalizeBraveCitations(raw) {
  if (raw == null || raw === '') return [];
  const items = Array.isArray(raw) ? raw : [raw];
  const seen = new Set();
  const out = [];
  for (const item of items) {
    if (out.length >= MAX_BRAVE_CITATIONS) break;
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const urlStr = item.url != null ? String(item.url).trim() : '';
    if (!urlStr) continue;
    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch {
      continue;
    }
    if (parsed.protocol !== 'https:') continue;
    const key = parsed.href.replace(/\/$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    const title = item.title != null ? String(item.title).trim() : '';
    if (title) out.push({ url: key, title });
    else out.push({ url: key });
  }
  return out;
}

function titleFromBody(body) {
  if (!body || typeof body !== 'string') return '';
  const m = body.match(/^#\s+(.+)$/m);
  return m ? m[1].trim() : '';
}

function excerptFromBody(body) {
  if (!body || typeof body !== 'string') return '';
  const raw = body.replace(/^#\s+.+[\r\n]+/m, '').trim();
  const para = raw.match(/^(.+?)(?:\n\n|$)/s);
  if (!para) return '';
  let text = para[1].replace(/\n/g, ' ').replace(/\s+/g, ' ').trim();
  text = text.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*]+)\*/g, '$1');
  return text.length > 200 ? text.slice(0, 197) + '…' : text;
}

function sectionFromSlug(slug) {
  if (!slug || typeof slug !== 'string') return '';
  const s = slug.toLowerCase().replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = s.split('/').filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]}/${parts[1]}`;
  }
  if (parts.length === 1) {
    return parts[0];
  }
  return '';
}

/**
 * Normalize FAQ items from frontmatter for JSON-LD (question/answer only).
 * Accepts question/answer or schema-style name/text per item.
 *
 * Frontmatter note: if js-yaml parses the file, unquoted `answer:` text that
 * contains a colon followed by a space (e.g. "ideas: functional") can break YAML
 * and force the simple frontmatter fallback, which drops nested `faq`. Quote
 * those answers (double quotes) or use a `>` block scalar.
 */
function normalizeFaqItems(metaFaq) {
  if (!Array.isArray(metaFaq)) return [];
  const out = [];
  for (const item of metaFaq) {
    if (!item || typeof item !== 'object') continue;
    const q = item.question != null ? item.question : item.name;
    const a = item.answer != null ? item.answer : item.text;
    const question = typeof q === 'string' ? q.trim() : '';
    const answer = typeof a === 'string' ? a.trim() : '';
    if (question && answer) out.push({ question, answer });
  }
  return out;
}

/**
 * URL-safe company slug aligned with newswire `slugify` (lowercase, hyphens, alnum).
 * @param {string} input
 * @returns {string}
 */
function slugifyCompanySlug(input) {
  if (!input || typeof input !== 'string') return '';
  return input
    .toString()
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .substring(0, 60);
}

/**
 * Normalize companies from frontmatter (YAML array or JSON string).
 * @param {unknown} raw
 * @returns {Array<{ name: string, slug: string }>}
 */
function normalizeCompanies(raw) {
  if (raw == null) return [];
  let arr = raw;
  if (typeof raw === 'string') {
    const s = unquote(raw).trim();
    if (!s) return [];
    try {
      arr = JSON.parse(s.replace(/'/g, '"'));
    } catch {
      return [];
    }
  }
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    let slug = typeof item.slug === 'string' ? slugifyCompanySlug(item.slug) : '';
    if (!slug && name) slug = slugifyCompanySlug(name);
    if (!name || !slug) continue;
    if (seen.has(slug)) continue;
    seen.add(slug);
    out.push({ name, slug });
  }
  return out;
}

function parseFrontmatter(content) {
  const raw = (content && content.charAt(0) === '\uFEFF') ? content.slice(1) : content;
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!match) return { meta: {}, body: raw };
  const [, frontmatter, body] = match;
  
  // Use js-yaml for proper YAML parsing (supports nested structures like structuredData)
  let meta = {};
  try {
    meta = yaml.load(frontmatter) || {};
  } catch (e) {
    console.warn('[blog] YAML parsing failed, falling back to simple parser:', e.message);
    // Fallback to simple parser for backward compatibility
    frontmatter.split(/\r?\n/).forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      const m = trimmed.match(/^(\w+):\s*(.*)$/);
      if (m) {
        let val = m[2] ? m[2].trim() : '';
        const key = m[1].trim();
        if (key === 'popular' || key === 'coverStory' || key === 'featured') {
          val = /^(true|yes|1)$/i.test(val);
        } else if (key === 'section' && typeof val === 'string') {
          val = unquote(val).trim();
          val = normalizeSectionKey(val) || val;
        } else if (typeof val === 'string' && ['title', 'excerpt', 'author', 'coverImage', 'coverHeadline', 'authorImage', 'listImage', 'leadImage', 'leadCaption', 'figureImage', 'figureCaption'].includes(key)) {
          val = unquote(val);
        } else if (key === 'takeaways' && typeof val === 'string') {
          val = unquote(val);
          val = val ? val.split(',').map((s) => s.trim()).filter(Boolean) : [];
        } else if (key === 'tags' && typeof val === 'string') {
          val = unquote(val);
          try {
            val = val ? JSON.parse(val.replace(/'/g, '"')) : [];
          } catch (e) {
            val = val ? val.split(',').map((s) => s.trim()).filter(Boolean) : [];
          }
        } else if (key === 'companies' && typeof val === 'string') {
          val = unquote(val);
          try {
            val = val ? JSON.parse(val.replace(/'/g, '"')) : [];
          } catch (e) {
            val = [];
          }
        }
        meta[key] = val;
      }
    });
  }
  
  // Normalize specific fields after parsing
  if (meta.section && typeof meta.section === 'string') {
    meta.section = normalizeSectionKey(meta.section) || meta.section;
  }
  
  return { meta, body };
}

/** @type {{ fingerprint: string, posts: Array, ragPaths?: string[] } | null} */
let postsCache = null;

/**
 * Walk content/blog for .md files only; max mtime + count invalidates cache on add/edit/delete.
 * Cheaper than reading and parsing every file when nothing changed.
 */
function getContentMtimeFingerprint() {
  if (!fs.existsSync(CONTENT_DIR)) return '0:0';
  const resolvedContentDir = path.resolve(CONTENT_DIR);
  let maxMtime = 0;
  let count = 0;
  function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.name.startsWith('.') || entry.name.includes('..')) continue;
      const resolvedPath = path.resolve(fullPath);
      if (!resolvedPath.startsWith(resolvedContentDir)) continue;
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.md')) {
        count += 1;
        const st = fs.statSync(fullPath);
        if (st.mtimeMs > maxMtime) maxMtime = st.mtimeMs;
      }
    }
  }
  walk(CONTENT_DIR);
  return `${count}:${maxMtime}`;
}

function loadAllPostsFromDisk() {
  const posts = [];
  if (!fs.existsSync(CONTENT_DIR)) return posts;
  
  // Recursively get all .md files from content/blog and subdirectories
  function getMarkdownFiles(dir, baseDir = CONTENT_DIR) {
    const files = [];
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      // Security: Skip hidden files and any entry containing suspicious patterns
      if (entry.name.startsWith('.') || entry.name.includes('..')) {
        continue;
      }
      if (entry.isDirectory()) {
        // Recursively get files from subdirectories
        files.push(...getMarkdownFiles(fullPath, baseDir));
      } else if (entry.isFile() && entry.name.endsWith('.md')) {
        files.push(fullPath);
      }
    }
    return files;
  }
  
  const markdownFiles = getMarkdownFiles(CONTENT_DIR);
  
  // Validate all resolved paths are within CONTENT_DIR
  const resolvedContentDir = path.resolve(CONTENT_DIR);
  for (const filePath of markdownFiles) {
    try {
      const resolvedPath = path.resolve(filePath);
      if (!resolvedPath.startsWith(resolvedContentDir)) {
        console.warn('[blog] Path traversal blocked:', filePath);
        continue;
      }
      const raw = fs.readFileSync(filePath, 'utf8');
      const { meta, body } = parseFrontmatter(raw);
      // Get slug from the relative path (including subfolder)
      const relativePath = path.relative(CONTENT_DIR, filePath);
      const slugFromPath = relativePath.replace(/\.md$/i, '').replace(/\\/g, '/');
      const slug = meta.slug || slugFromPath;
      const title = (meta.title || titleFromBody(body) || 'Untitled').trim();
      const excerpt = (meta.excerpt || excerptFromBody(body) || '').trim();
      const sectionFromMeta = meta.section ? normalizeSectionKey(meta.section) : '';
      const section = sectionFromMeta || sectionFromSlug(slug);
      const author = (meta.author && String(meta.author).trim()) || '';
      const authorImage = (meta.authorImage && String(meta.authorImage).trim()) || '';
      // Ensure date is always a string (js-yaml parses dates as Date objects)
      const dateValue = meta.date;
      const dateString = dateValue instanceof Date ? dateValue.toISOString().split('T')[0] : (dateValue || '');
      
      // Preserve structuredData from frontmatter if present
      const structuredData = meta.structuredData || [];
      const faq = normalizeFaqItems(meta.faq);
      const referencedBy = normalizeReferencedBy(meta.referencedBy);
      const braveCitations = normalizeBraveCitations(meta.braveCitations);
      const companies = normalizeCompanies(meta.companies);
      
      const emailGate = !!(meta.emailGate === true || meta.emailGate === 'true' || meta.emailGate === 1);
      const leadMagnetPdf =
        meta.leadMagnetPdf && typeof meta.leadMagnetPdf === 'string' ? meta.leadMagnetPdf.trim() : '';
      let emailGatePreviewSections = 1;
      if (meta.emailGatePreviewSections != null && meta.emailGatePreviewSections !== '') {
        const n = Number(meta.emailGatePreviewSections);
        if (Number.isFinite(n) && n >= 1) emailGatePreviewSections = Math.floor(n);
      }
      const emailGateHeadline =
        meta.emailGateHeadline && typeof meta.emailGateHeadline === 'string'
          ? meta.emailGateHeadline.trim()
          : '';
      const emailGateButton =
        meta.emailGateButton && typeof meta.emailGateButton === 'string'
          ? meta.emailGateButton.trim()
          : '';

      const sourceFile = relativePath.replace(/\\/g, '/');

      posts.push({
        slug,
        sourceFile,
        title,
        date: dateString,
        author,
        structuredData,
        faq,
        referencedBy,
        braveCitations,
        excerpt,
        section,
        popular: !!meta.popular,
        coverStory: !!meta.coverStory,
        coverImage: meta.coverImage || '',
        coverHeadline: meta.coverHeadline || '',
        authorImage,
        listImage: meta.listImage || '',
        leadImage: meta.leadImage || '',
        leadCaption: meta.leadCaption || '',
        figureImage: meta.figureImage || '',
        figureCaption: meta.figureCaption || '',
        takeaways: Array.isArray(meta.takeaways) ? meta.takeaways : (typeof meta.takeaways === 'string' && meta.takeaways ? meta.takeaways.split(',').map((s) => s.trim()).filter(Boolean) : []),
        tags: Array.isArray(meta.tags) ? meta.tags : (typeof meta.tags === 'string' && meta.tags ? meta.tags.split(',').map((s) => s.trim()).filter(Boolean) : []),
        companies,
        featured: !!meta.featured,
        emailGate,
        leadMagnetPdf,
        emailGatePreviewSections,
        emailGateHeadline,
        emailGateButton,
        body
      });
    } catch (e) {
      console.warn('[blog] Failed to load post:', filePath, e);
    }
  }
  return posts.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
}

/**
 * Normalize a canonical article path for RAG lookup.
 * @param {string} rawPath
 * @returns {string|null}
 */
function normalizeCanonicalPath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') return null;
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes('\0') || trimmed.includes('..')) return null;
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  const normalized = withLeading.replace(/\/+/g, '/');
  if (normalized !== '/' && normalized.endsWith('/')) {
    return normalized.slice(0, -1);
  }
  return normalized;
}

/**
 * Find a post by canonical site path (e.g. /beer/industry-press/foo).
 * @param {string} pathInput
 * @returns {Object|null}
 */
function getPostByCanonicalPath(pathInput) {
  const normalized = normalizeCanonicalPath(pathInput);
  if (!normalized) return null;
  const posts = loadAllPosts();
  const post = posts.find((p) => getPostUrl(p) === normalized) || null;
  if (!post || !isIndustryPress(post.section)) return null;
  return post;
}

/**
 * Sorted canonical paths for industry-press posts only (RAG index).
 * @returns {string[]}
 */
function getRagArticlePaths() {
  const fingerprint = getContentMtimeFingerprint();
  if (postsCache && postsCache.fingerprint === fingerprint && postsCache.ragPaths) {
    return postsCache.ragPaths;
  }
  const posts = loadAllPosts();
  const paths = posts
    .filter((p) => isIndustryPress(p.section))
    .map((p) => getPostUrl(p))
    .sort((a, b) => a.localeCompare(b));
  if (postsCache && postsCache.fingerprint === fingerprint) {
    postsCache.ragPaths = paths;
  }
  return paths;
}

/**
 * Read raw markdown (with frontmatter) from disk for a canonical path.
 * @param {string} pathInput
 * @returns {{ path: string, markdown: string, mtimeMs: number }|null}
 */
function readRawMarkdownByPath(pathInput) {
  const post = getPostByCanonicalPath(pathInput);
  if (!post || !post.sourceFile) return null;

  const resolvedContentDir = path.resolve(CONTENT_DIR);
  const filePath = path.join(CONTENT_DIR, post.sourceFile);
  const resolvedPath = path.resolve(filePath);
  if (!resolvedPath.startsWith(resolvedContentDir)) {
    console.warn('[blog] RAG path traversal blocked:', pathInput);
    return null;
  }
  if (!fs.existsSync(resolvedPath)) return null;

  const markdown = fs.readFileSync(resolvedPath, 'utf8');
  const mtimeMs = fs.statSync(resolvedPath).mtimeMs;
  return { path: getPostUrl(post), markdown, mtimeMs };
}

/**
 * Lightweight article rows for the read-finder client (Fuse.js). Omits body.
 * Uses the same memoized post list as the rest of the site via `loadAllPosts()`.
 * @returns {Array<{ path: string, title: string, excerpt: string, tags: string[], tagsJoined: string, section: string, author: string, date: string }>}
 */
function getReadFinderIndex() {
  const posts = loadAllPosts();
  return posts.map((p) => {
    const tags = Array.isArray(p.tags) ? p.tags : [];
    return {
      path: getPostUrl(p),
      title: p.title || '',
      excerpt: p.excerpt || '',
      tags,
      tagsJoined: tags.join(' '),
      section: p.section || '',
      author: p.author || '',
      date: p.date || ''
    };
  });
}

/**
 * All posts from markdown, sorted newest first. Results are memoized until content/blog .md set changes (mtime fingerprint).
 */
function loadAllPosts() {
  const fingerprint = getContentMtimeFingerprint();
  if (postsCache && postsCache.fingerprint === fingerprint) {
    return postsCache.posts;
  }
  const posts = loadAllPostsFromDisk();
  postsCache = { fingerprint, posts, ragPaths: undefined };
  return posts;
}

/** Newest posts for layout ticker; uses same cache as loadAllPosts. */
function getRecentTickerPosts(n = 20) {
  const c = typeof n === 'number' && n > 0 ? n : 20;
  return loadAllPosts().slice(0, c);
}

const SEARCH_BODY_SNIPPET_LEN = 2000;

/**
 * Search posts by query: every whitespace token must appear in title, excerpt, tags, section, author, or body prefix.
 * @param {string} query
 * @param {{ limit?: number }} [options]
 * @returns {Array} Matching posts, newest first
 */
function searchPosts(query, options = {}) {
  const limit = typeof options.limit === 'number' && options.limit > 0 ? options.limit : 80;
  const raw = (query || '').trim().toLowerCase();
  if (!raw) return [];

  const tokens = raw.split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];

  const posts = loadAllPosts();
  return posts
    .filter((p) => {
      const tags = (p.tags || []).join(' ').toLowerCase();
      const bodyBit = (p.body || '').slice(0, SEARCH_BODY_SNIPPET_LEN).toLowerCase();
      const hay = [
        (p.title || '').toLowerCase(),
        (p.excerpt || '').toLowerCase(),
        tags,
        (p.section || '').toLowerCase(),
        (p.author || '').toLowerCase(),
        bodyBit
      ].join(' ');

      return tokens.every((t) => hay.includes(t));
    })
    .slice(0, limit);
}

/**
 * Load a single post by slug or hierarchical path
 * Supports both flat slug lookup and hierarchical path lookup
 * @param {string} slug - Post slug (e.g., "article-slug") or hierarchical path (e.g., "beer/industry-press/article-slug")
 * @param {Array|undefined} postsOptional - If provided, search this list instead of calling loadAllPosts()
 * @returns {Object|null} Post object or null if not found
 */
function loadPost(slug, postsOptional) {
  const posts = Array.isArray(postsOptional) ? postsOptional : loadAllPosts();
  
  // First try exact slug match (for flat URLs and backward compatibility)
  const exactMatch = posts.find((p) => p.slug === slug);
  if (exactMatch) return exactMatch;
  
  // Try matching against hierarchical path (category/subcategory/slug)
  // Extract the slug part from the end of the path
  const pathParts = slug.split('/');
  const slugFromPath = pathParts[pathParts.length - 1];
  
  // Find post where the slug matches the last part of the path
  const hierarchicalMatch = posts.find((p) => p.slug === slugFromPath);
  if (hierarchicalMatch) return hierarchicalMatch;
  
  return null;
}

/**
 * Stable identity for deduping posts (section + slug; slugs are not unique site-wide).
 * @param {Object} post
 * @returns {string}
 */
function postIdentityKey(post) {
  if (!post || !post.slug) return '';
  const slug = String(post.slug).replace(/\\/g, '/').replace(/^\/+/, '');
  const section = (post.section || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (slug.includes('/')) return slug;
  return section ? `${section}/${slug}` : slug;
}

/**
 * @param {Object} a
 * @param {Object} b
 * @returns {boolean}
 */
function samePost(a, b) {
  const keyA = postIdentityKey(a);
  const keyB = postIdentityKey(b);
  return keyA !== '' && keyA === keyB;
}

/**
 * Get the hierarchical URL path for a post
 * @param {Object} post - Post object with section and slug
 * @returns {string} Hierarchical URL path (e.g., "/beer/industry-press/article-slug")
 */
function getPostUrl(post) {
  if (!post || !post.slug) return '/';

  const slug = String(post.slug).replace(/\\/g, '/').replace(/^\/+/, '');
  const section = (post.section || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');

  // File-derived slugs can be a full path (e.g. beer/reports/my-article) without meta.slug
  if (slug.includes('/')) {
    return `/${slug}`;
  }
  if (!section) return `/${slug}`;
  return `/${section}/${slug}`;
}

/**
 * Numeric sort key for post dates (invalid/missing dates sort as 0).
 * @param {string|undefined} dateStr
 * @returns {number}
 */
function postDateSortKey(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return 0;
  const t = new Date(dateStr).getTime();
  return Number.isFinite(t) ? t : 0;
}

/**
 * Newest first; stable when dates tie or are invalid.
 * @param {Array} posts
 * @returns {Array}
 */
function sortPostsByDateDesc(posts) {
  return [...posts].sort((a, b) => postDateSortKey(b.date) - postDateSortKey(a.date));
}

/**
 * Non–industry-press sections (editorial, deep dives, reports).
 * @param {string|undefined} section
 * @returns {boolean}
 */
function isEvergreenSection() { return true; }

const GATEWAY_SECTIONS = [];
const PILLAR_SECTIONS = new Set();

/**
 * List / SEO gateway sections (evergreen but not pillar).
 * @param {string|undefined} section
 * @returns {boolean}
 */
function isGatewaySection(section) {
  if (!section || typeof section !== 'string') return false;
  return GATEWAY_SECTIONS.includes(section.toLowerCase().trim());
}

/**
 * Journalistic pillar sections (deep dives, editorials, reports) — not gateway, not press.
 * @param {string|undefined} section
 * @returns {boolean}
 */
function isPillarSection(section) {
  if (!section || typeof section !== 'string') return false;
  return PILLAR_SECTIONS.has(section.toLowerCase().trim());
}

/**
 * Top-level beverage category from a section key (beer / wine / spirits), or ''.
 * @param {string|undefined} section
 * @returns {string}
 */
function topLevelCategoryFromSection(section) {
  if (!section || typeof section !== 'string') return '';
  return section.split('/')[0].toLowerCase().trim();
}

/**
 * Predicate: may `target` be an auto-internal-link destination for `source`?
 * Any non–industry-press post except the source itself. Relevance is tag/category-scored in contentLinker.
 * @param {Object} sourcePost
 * @returns {(targetPost: Object) => boolean}
 */
function getInternalLinkTargetPredicate(sourcePost) {
  const source = sourcePost && typeof sourcePost === 'object' ? sourcePost : {};
  return (targetPost) => {
    if (!targetPost || samePost(targetPost, source)) return false;
    return isEvergreenSection(targetPost.section || '');
  };
}

/**
 * Find related posts based on tags and category matching
 * Uses a scoring system: +3 points for matching tag, +2 points for same category, +1 point for same subcategory type
 * @param {Object} currentPost - The post to find related content for
 * @param {number} limit - Maximum number of related posts to return
 * @param {Array|undefined} allPostsOptional - If provided, use this list instead of loadAllPosts() (avoids duplicate work per request)
 * @param {{ eligiblePost?: (p: Object) => boolean }} [options] - Optional filter before scoring
 * @returns {Array} Array of related posts
 */
function getRelatedPosts(currentPost, limit = 4, allPostsOptional, options = {}) {
  const allPosts = Array.isArray(allPostsOptional) ? allPostsOptional : loadAllPosts();
  if (!currentPost || !allPosts.length) return [];

  const eligiblePost =
    typeof options.eligiblePost === 'function' ? options.eligiblePost : null;

  const currentSlug = currentPost.slug;
  const currentTags = currentPost.tags || [];
  const currentSection = currentPost.section || '';
  
  // Extract category and subcategory type from section
  // e.g., "beer/industry-press" -> category: "beer", type: "industry-press"
  const sectionParts = currentSection.split('/');
  const currentCategory = sectionParts[0] || '';
  const currentType = sectionParts[1] || '';

  // Score each post
  const scoredPosts = allPosts
    .filter((p) => p.slug !== currentSlug) // Exclude current post
    .filter((p) => !eligiblePost || eligiblePost(p))
    .map((p) => {
      let score = 0;
      const pTags = p.tags || [];
      const pSection = p.section || '';
      const pSectionParts = pSection.split('/');
      const pCategory = pSectionParts[0] || '';
      const pType = pSectionParts[1] || '';

      // Tag matching: +3 points per matching tag
      const matchingTags = currentTags.filter((tag) => pTags.includes(tag));
      score += matchingTags.length * 3;

      // Same category: +2 points
      if (pCategory === currentCategory) {
        score += 2;
      }

      // Same subcategory type: +1 point (e.g., both are "industry-press")
      if (pType && pType === currentType) {
        score += 1;
      }

      return { post: p, score, matchingTags: matchingTags.length };
    })
    .filter((item) => item.score > 0) // Only include posts with at least one match
    .sort((a, b) => {
      // Sort by score descending, then by matching tags, then by date
      if (b.score !== a.score) return b.score - a.score;
      if (b.matchingTags !== a.matchingTags) return b.matchingTags - a.matchingTags;
      return (b.post.date || '').localeCompare(a.post.date || '');
    });

  return scoredPosts.slice(0, limit).map((item) => item.post);
}

/**
 * Related posts restricted to evergreen (non–industry-press) sections.
 */
function getRelatedEvergreenPosts(currentPost, limit = 4, allPostsOptional) {
  return getRelatedPosts(currentPost, limit, allPostsOptional, {
    eligiblePost: (p) => isEvergreenSection(p.section)
  });
}

/**
 * Sidebar evergreen list: tag-scored evergreen first, then same-category evergreen by date, then any evergreen.
 * @param {Object} currentPost
 * @param {number} targetCount
 * @param {Array|undefined} allPostsOptional
 * @returns {Array}
 */
function getEvergreenSidebarPosts(currentPost, targetCount = 4, allPostsOptional) {
  const allPosts = Array.isArray(allPostsOptional) ? allPostsOptional : loadAllPosts();
  if (!currentPost || !allPosts.length) return [];

  const scored = getRelatedEvergreenPosts(currentPost, targetCount, allPosts);
  /** @type {Set<string>} */
  const picked = new Set([currentPost.slug]);
  for (const p of scored) picked.add(p.slug);

  const out = [...scored];
  if (out.length >= targetCount) return out.slice(0, targetCount);

  const currentCategory = (currentPost.section || '').split('/')[0] || '';
  const sameCategoryEvergreen = sortPostsByDateDesc(
    allPosts.filter(
      (p) =>
        !picked.has(p.slug) &&
        isEvergreenSection(p.section) &&
        (p.section || '').split('/')[0] === currentCategory
    )
  );
  for (const p of sameCategoryEvergreen) {
    if (out.length >= targetCount) break;
    out.push(p);
    picked.add(p.slug);
  }

  if (out.length < targetCount) {
    const restEvergreen = sortPostsByDateDesc(
      allPosts.filter((p) => !picked.has(p.slug) && isEvergreenSection(p.section))
    );
    for (const p of restEvergreen) {
      if (out.length >= targetCount) break;
      out.push(p);
      picked.add(p.slug);
    }
  }

  return out.slice(0, targetCount);
}

/**
 * Gateway article sidebar: pillar posts in the same beverage category, tag-scored first then newest pillars.
 * @param {Object} currentPost
 * @param {number} targetCount
 * @param {Array|undefined} allPostsOptional
 * @returns {Array}
 */
function getGatewayPillarSidebarPosts(currentPost, targetCount = 4, allPostsOptional) {
  const allPosts = Array.isArray(allPostsOptional) ? allPostsOptional : loadAllPosts();
  if (!currentPost || !allPosts.length || !isGatewaySection(currentPost.section)) return [];

  const currentCat = topLevelCategoryFromSection(currentPost.section || '');
  if (!currentCat) return [];

  const eligiblePost = (p) =>
    isPillarSection(p.section) && topLevelCategoryFromSection(p.section || '') === currentCat;

  const scored = getRelatedPosts(currentPost, targetCount, allPosts, { eligiblePost });
  /** @type {Set<string>} */
  const picked = new Set([currentPost.slug]);
  for (const p of scored) picked.add(p.slug);

  const out = [...scored];
  if (out.length >= targetCount) return out.slice(0, targetCount);

  const pillarSameCat = sortPostsByDateDesc(
    allPosts.filter((p) => !picked.has(p.slug) && eligiblePost(p))
  );
  for (const p of pillarSameCat) {
    if (out.length >= targetCount) break;
    out.push(p);
    picked.add(p.slug);
  }

  return out.slice(0, targetCount);
}

/**
 * Recent industry-press posts in a top-level category (beer / wine / spirits).
 * @param {Array} allPosts
 * @param {string} category
 * @param {string} excludeSlug
 * @param {number} limit
 * @returns {Array}
 */
function getRecentIndustryPressByCategory(allPosts, category, excludeSlug, limit = 3) {
  if (!Array.isArray(allPosts) || !category) return [];
  return sortPostsByDateDesc(
    allPosts.filter(
      (p) =>
        p.slug !== excludeSlug &&
        (p.section || '').split('/')[0] === category
    )
  ).slice(0, limit);
}

function filterPostsBySection(posts, sectionKey) {
  const key = (sectionKey || '').toLowerCase().replace(/\s+/g, '-');
  return posts.filter((p) => {
    const sec = (p.section || '').toLowerCase();
    if (!sec) return false;
    if (sec === key) return true;
    if (key.includes('/')) return sec === key;
    return sec === key || sec.startsWith(key + '/');
  });
}

function loadPostsBySection(sectionKey) {
  return filterPostsBySection(loadAllPosts(), sectionKey);
}

function slugifyAuthor(name) {
  if (!name || typeof name !== 'string') return '';
  return name.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
}

function loadPostsByAuthor(authorSlug, siteName) {
  const posts = loadAllPosts();
  const slug = (authorSlug || '').toLowerCase().replace(/\s+/g, '-');
  return posts.filter((p) => slugifyAuthor(p.author || siteName || '') === slug);
}

/**
 * Posts that reference this company slug in frontmatter (newest first).
 * @param {string} companySlug
 * @returns {Array}
 */
function loadPostsByCompanySlug(companySlug) {
  const key = slugifyCompanySlug(companySlug || '');
  if (!key) return [];
  const posts = loadAllPosts();
  return posts.filter((p) => (p.companies || []).some((c) => c.slug === key));
}

/**
 * Unique companies that have at least one post; display name from the most recently dated post per slug.
 * Sorted by article count descending, then name (case-insensitive) ascending as a tie-breaker.
 * @returns {Array<{ slug: string, name: string, count: number }>}
 */
function listCompaniesWithPosts() {
  const posts = loadAllPosts();
  /** @type {Map<string, { name: string, lastDate: string, count: number }>} */
  const map = new Map();
  for (const p of posts) {
    const list = p.companies || [];
    if (!list.length) continue;
    const dateStr = p.date || '';
    for (const c of list) {
      if (!c || !c.slug) continue;
      const slug = c.slug;
      const prev = map.get(slug);
      if (!prev) {
        map.set(slug, {
          name: c.name || slug,
          lastDate: dateStr,
          count: 1
        });
        continue;
      }
      prev.count += 1;
      if (dateStr && (!prev.lastDate || dateStr.localeCompare(prev.lastDate) > 0)) {
        prev.lastDate = dateStr;
        prev.name = c.name || prev.name;
      }
    }
  }
  return Array.from(map.entries())
    .map(([slug, v]) => ({ slug, name: v.name, count: v.count }))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });
}

/**
 * Search company directory rows: every whitespace token must appear in name or slug (lowercase).
 * @param {string} query
 * @param {{ limit?: number }} [options]
 * @returns {Array<{ slug: string, name: string, count: number }>}
 */
function searchCompanies(query, options = {}) {
  const limit = typeof options.limit === 'number' && options.limit > 0 ? options.limit : 200;
  const raw = (query || '').trim().toLowerCase();
  if (!raw) return [];

  const tokens = raw.split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];

  const rows = listCompaniesWithPosts();
  return rows
    .filter((r) => {
      const hay = `${(r.name || '').toLowerCase()} ${(r.slug || '').toLowerCase()}`;
      return tokens.every((t) => hay.includes(t));
    })
    .slice(0, limit);
}

/**
 * Search companies and attach article titles + canonical paths/URLs.
 * @param {string} query
 * @param {{ limit?: number }} [options]
 * @returns {{ query: string, companies: Array<{ slug: string, name: string, articleCount: number, articles: Array<{ title: string, path: string, url: string }> }> }}
 */
function searchCompaniesWithArticles(query, options = {}) {
  const rawLimit =
    typeof options.limit === 'number' && options.limit > 0 ? Math.floor(options.limit) : 200;
  const limit = Math.min(500, Math.max(1, rawLimit));
  const queryTrimmed = (query || '').trim();
  const rows = searchCompanies(queryTrimmed, { limit });
  if (!rows.length) {
    return { query: queryTrimmed, companies: [] };
  }
  const posts = loadAllPosts();
  const origin = String(SITE_ORIGIN_DEFAULT || 'http://localhost:3080').replace(/\/$/, '');
  const companies = rows.map((row) => {
    const key = row.slug;
    const matching = posts.filter((p) => (p.companies || []).some((c) => c.slug === key));
    const sorted = sortPostsByDateDesc(matching);
    const articles = sorted.map((p) => {
      const relPath = getPostUrl(p);
      const pathStr = relPath.startsWith('/') ? relPath : `/${relPath}`;
      return {
        title: p.title || '',
        path: pathStr,
        url: `${origin}${pathStr}`
      };
    });
    return {
      slug: row.slug,
      name: row.name,
      articleCount: articles.length,
      articles
    };
  });
  return { query: queryTrimmed, companies };
}

function renderMarkdown(md) {
  if (!md || typeof md !== 'string') return '';
  return marked.parse(md);
}

/**
 * Render markdown content with internal link injection
 * @param {string} md - Markdown content
 * @param {Object} post - Current post object for context
 * @param {Array} allPosts - All posts for link matching
 * @returns {string} Rendered HTML with injected internal links
 */
function renderMarkdownWithLinks(md, post, allPosts) {
  if (!md || typeof md !== 'string') {
    console.warn('[blog] renderMarkdownWithLinks called with invalid markdown');
    return '';
  }
  
  // Only inject links if we have valid post context and other posts to link to
  if (post && typeof post === 'object' && allPosts && Array.isArray(allPosts) && allPosts.length > 0) {
    try {
      // Lazy-load contentLinker to avoid circular dependency
      const contentLinker = require('./contentLinker');
      
      // Analyze post and get link opportunities
      const links = contentLinker.analyzePost(post, allPosts);
      
      // Inject links into markdown before rendering
      if (links && links.length > 0) {
        md = contentLinker.injectLinks(md, links);
      }
    } catch (error) {
      console.error('[blog] Error injecting internal links:', error.message);
      // Continue with unlinked markdown - don't fail the render
    }
  }
  
  return marked.parse(md);
}

module.exports = {
  loadAllPosts,
  getContentMtimeFingerprint,
  getRagArticlePaths,
  getPostByCanonicalPath,
  readRawMarkdownByPath,
  getReadFinderIndex,
  getRecentTickerPosts,
  loadPost,
  filterPostsBySection,
  loadPostsBySection,
  loadPostsByAuthor,
  loadPostsByCompanySlug,
  listCompaniesWithPosts,
  slugifyCompanySlug,
  getRelatedPosts,
  getRelatedEvergreenPosts,
  getEvergreenSidebarPosts,
  getRecentIndustryPressByCategory,
  sortPostsByDateDesc,
  postDateSortKey,
  isEvergreenSection,
  isGatewaySection,
  isPillarSection,
  getInternalLinkTargetPredicate,
  getGatewayPillarSidebarPosts,
  topLevelCategoryFromSection,
  postIdentityKey,
  samePost,
  getPostUrl,
  slugifyAuthor,
  renderMarkdown,
  renderMarkdownWithLinks,
  normalizeReferencedBy,
  normalizeBraveCitations,
  SECTION_LABELS,
  isIndustryPress,
  searchPosts,
  searchCompanies,
  searchCompaniesWithArticles
};
