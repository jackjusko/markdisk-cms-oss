/**
 * Merge author profile URL with optional sameAs from content/authors.json
 * for schema.org Person JSON-LD.
 */

const SITE_ORIGIN_DEFAULT = process.env.BASE_URL || 'http://localhost:3080';

function isValidHttpUrl(s) {
  if (!s || typeof s !== 'string') return false;
  const t = s.trim();
  if (!t) return false;
  try {
    const u = new URL(t);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function collectSameAsFromJson(sameAsFromJson) {
  const out = [];
  if (sameAsFromJson == null) return out;
  if (typeof sameAsFromJson === 'string') {
    if (isValidHttpUrl(sameAsFromJson)) out.push(sameAsFromJson.trim());
    return out;
  }
  if (Array.isArray(sameAsFromJson)) {
    for (const item of sameAsFromJson) {
      if (typeof item === 'string' && isValidHttpUrl(item)) out.push(item.trim());
    }
  }
  return out;
}

/**
 * @param {string} [authorSlug] - authors.json slug (no leading slash)
 * @param {string|string[]} [sameAsFromJson] - optional sameAs from authors.json
 * @param {string} [siteOrigin] - origin for /author/{slug} URL
 * @returns {string|string[]|undefined}
 */
function buildPersonSameAs(authorSlug, sameAsFromJson, siteOrigin = SITE_ORIGIN_DEFAULT) {
  const origin = (siteOrigin || SITE_ORIGIN_DEFAULT).replace(/\/$/, '');
  const urls = [];
  if (authorSlug) {
    const slug = String(authorSlug).replace(/^\//, '');
    urls.push(`${origin}/author/${slug}`);
  }
  for (const u of collectSameAsFromJson(sameAsFromJson)) {
    if (!urls.includes(u)) urls.push(u);
  }
  if (urls.length === 0) return undefined;
  if (urls.length === 1) return urls[0];
  return urls;
}

module.exports = { buildPersonSameAs, SITE_ORIGIN_DEFAULT };
