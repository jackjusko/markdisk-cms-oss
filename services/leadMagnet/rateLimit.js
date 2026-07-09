'use strict';

const WINDOW_MS = 15 * 60 * 1000;
const MAX_PER_IP = 8;

/** @type {Map<string, { count: number, resetAt: number }>} */
const buckets = new Map();

/**
 * @param {string} ip
 * @returns {boolean} true if allowed
 */
function allowRequest(ip) {
  const key = ip || 'unknown';
  const now = Date.now();
  let entry = buckets.get(key);
  if (!entry || now >= entry.resetAt) {
    entry = { count: 0, resetAt: now + WINDOW_MS };
    buckets.set(key, entry);
  }
  if (entry.count >= MAX_PER_IP) return false;
  entry.count += 1;
  return true;
}

module.exports = { allowRequest };
