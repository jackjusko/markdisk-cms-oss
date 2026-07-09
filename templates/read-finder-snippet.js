'use strict';

/**
 * Shared read-finder markup + scripts for blog-layout and labels layout.
 * @param {{ enabled?: boolean, includeStylesheetLink?: boolean }} [opts]
 * @returns {{ readFinderHtml: string, readFinderScriptsStr: string, readFinderHeadLink: string }}
 */
function getReadFinderFragments(opts = {}) {
  const enabled = opts.enabled !== false;
  if (!enabled) {
    return { readFinderHtml: '', readFinderScriptsStr: '', readFinderHeadLink: '' };
  }
  const readFinderHtml = `<div id="read-finder-root" class="read-finder-root">
  <button type="button" id="read-finder-fab" class="read-finder-fab" aria-expanded="false" aria-controls="read-finder-panel" aria-haspopup="dialog" aria-label="Find something interesting to read" title="Find me something interesting to read">
    <span class="read-finder-fab-inner">
      <svg class="read-finder-fab-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
        <path d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/>
      </svg>
    </span>
    <span class="read-finder-fab-text">Find me something interesting to read</span>
  </button>
  <div id="read-finder-layer" class="read-finder-layer" hidden>
    <div id="read-finder-backdrop" class="read-finder-backdrop" aria-hidden="true"></div>
    <div id="read-finder-panel" class="read-finder-panel" role="dialog" aria-modal="true" aria-labelledby="read-finder-dialog-title">
      <div class="read-finder-panel-header">
        <h2 id="read-finder-dialog-title" class="read-finder-panel-title">Pick your next read</h2>
        <button type="button" id="read-finder-close" class="read-finder-close" aria-label="Close">×</button>
      </div>
      <div id="read-finder-body" class="read-finder-panel-body"></div>
    </div>
  </div>
</div>`;
  const readFinderScriptsStr = `\n<script type="module">import Fuse from "https://cdn.jsdelivr.net/npm/fuse.js@7.3.0/dist/fuse.min.mjs";window.Fuse=Fuse?.default??Fuse;</script>\n<script src="/read-finder.js" defer></script>`;
  const readFinderHeadLink = opts.includeStylesheetLink
    ? '  <link rel="stylesheet" href="/styles.css">\n'
    : '';
  return { readFinderHtml, readFinderScriptsStr, readFinderHeadLink };
}

module.exports = { getReadFinderFragments };
