'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Safe PDF filename from frontmatter (basename only, .pdf extension).
 * @param {string} filename
 * @returns {string|null}
 */
function sanitizePdfFilename(filename) {
  if (!filename || typeof filename !== 'string') return null;
  const base = path.basename(filename.trim());
  if (!base || base.includes('..') || !/\.pdf$/i.test(base)) return null;
  if (!/^[a-zA-Z0-9._-]+\.pdf$/i.test(base)) return null;
  return base;
}

/**
 * Resolve PDF path under pdfDir; returns null if outside directory or missing.
 * @param {string} pdfDir
 * @param {string} filename
 * @returns {string|null} absolute path
 */
function resolvePdfPath(pdfDir, filename) {
  const safe = sanitizePdfFilename(filename);
  if (!safe) return null;
  const root = path.resolve(pdfDir);
  const resolved = path.resolve(root, safe);
  const rel = path.relative(root, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  if (!fs.existsSync(resolved)) return null;
  return resolved;
}

/**
 * Normalize post path for API (no leading slash).
 * @param {string} postPath
 * @returns {string}
 */
function normalizePostPath(postPath) {
  if (!postPath || typeof postPath !== 'string') return '';
  return postPath.trim().replace(/^\/+/, '').replace(/\/+$/, '');
}

module.exports = {
  sanitizePdfFilename,
  resolvePdfPath,
  normalizePostPath
};
