/**
 * Sitemap snapshot tracker for IndexNow API
 * Tracks URL changes between scraper runs
 */
const fs = require('fs');
const path = require('path');

const SNAPSHOT_PATH = path.join(__dirname, '../data/sitemapSnapshot.json');

/**
 * Load last sitemap snapshot
 * @returns {Object|null} Snapshot object or null if no snapshot exists
 */
function loadLastSnapshot() {
  try {
    if (fs.existsSync(SNAPSHOT_PATH)) {
      return JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8'));
    }
  } catch (error) {
    console.error('[SnapshotTracker] Error loading sitemap snapshot:', error);
  }
  return null;
}

/**
 * Save current sitemap snapshot
 * @param {string[]} urls - Array of URLs to save
 * @returns {Object} The saved snapshot object
 */
function saveSnapshot(urls) {
  const snapshot = {
    urls: urls.sort(), // Sort for consistent comparison
    savedAt: new Date().toISOString(),
    urlCount: urls.length
  };
  
  try {
    fs.writeFileSync(SNAPSHOT_PATH, JSON.stringify(snapshot, null, 2));
  } catch (error) {
    console.error('[SnapshotTracker] Error saving snapshot:', error);
    throw error;
  }
  
  return snapshot;
}

/**
 * Compare current URLs against snapshot
 * @param {string[]} currentUrls - Current array of URLs
 * @param {Object|null} snapshot - Previous snapshot or null
 * @returns {Object} Changes object with isFirstRun, added, removed, unchanged arrays
 */
function getChanges(currentUrls, snapshot) {
  if (!snapshot || !snapshot.urls) {
    return {
      isFirstRun: true,
      added: currentUrls,
      removed: [],
      unchanged: [],
      totalChanges: currentUrls.length
    };
  }
  
  const snapshotSet = new Set(snapshot.urls);
  const currentSet = new Set(currentUrls);
  
  const added = currentUrls.filter(url => !snapshotSet.has(url));
  const removed = snapshot.urls.filter(url => !currentSet.has(url));
  const unchanged = currentUrls.filter(url => snapshotSet.has(url));
  
  return {
    isFirstRun: false,
    added,
    removed,
    unchanged,
    totalChanges: added.length + removed.length
  };
}

module.exports = {
  loadLastSnapshot,
  saveSnapshot,
  getChanges
};
