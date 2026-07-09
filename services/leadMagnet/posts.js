'use strict';

const { getPostUrl } = require('../blog');
const { normalizePostPath } = require('./paths');

/**
 * @param {string} postPath
 * @param {Array} posts
 * @returns {object|null}
 */
function findGatedPostByPath(postPath, posts) {
  const norm = normalizePostPath(postPath);
  if (!norm) return null;
  return (
    posts.find((p) => {
      if (!p.emailGate || !p.leadMagnetPdf) return false;
      const urlPath = getPostUrl(p).replace(/^\//, '');
      return urlPath === norm;
    }) || null
  );
}

/**
 * Canonical path without leading slash (for DB + API).
 * @param {object} post
 * @returns {string}
 */
function postPathFromPost(post) {
  return getPostUrl(post).replace(/^\//, '');
}

module.exports = {
  findGatedPostByPath,
  postPathFromPost
};
