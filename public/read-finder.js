/**
 * Read finder: wizard + Fuse.js fuzzy picks. Expects global Fuse from CDN.
 */
(function () {
  const INDEX_URL = '/api/read-finder-index.json';

  const root = document.getElementById('read-finder-root');
  if (!root) return;

  const fab = document.getElementById('read-finder-fab');
  const layer = document.getElementById('read-finder-layer');
  const backdrop = document.getElementById('read-finder-backdrop');
  const panel = document.getElementById('read-finder-panel');
  const bodyEl = document.getElementById('read-finder-body');
  const btnClose = document.getElementById('read-finder-close');

  if (!fab || !layer || !backdrop || !panel || !bodyEl || !btnClose) return;

  let articles = [];
  let indexLoaded = false;
  let loadInFlight = false;
  let loadError = '';

  /** @type {'all'|'beer'|'wine'|'spirits'|'guest'} */
  let scope = 'all';
  /** @type {string|null} */
  let format = null;
  let query = '';
  /** @type {Set<string>} */
  let excludedPaths = new Set();
  /** @type {{ path: string, title: string, excerpt: string }[]} */
  let lastResults = [];

  function escapeHtml(s) {
    if (s == null) return '';
    const d = document.createElement('div');
    d.textContent = String(s);
    return d.innerHTML;
  }

  function applyScope(list, sc) {
    if (sc === 'all') return list.slice();
    if (sc === 'guest') return list.filter((a) => a.section === 'guest-content/articles');
    if (sc === 'beer') return list.filter((a) => a.section.startsWith('beer/'));
    if (sc === 'wine') return list.filter((a) => a.section.startsWith('wine/'));
    if (sc === 'spirits') return list.filter((a) => a.section.startsWith('spirits/'));
    return list.slice();
  }

  function applyFormat(list, fmt) {
    if (!fmt) return list.slice();
    if (fmt === 'brewery-deep-dive') return list.filter((a) => a.section === 'beer/brewery-deep-dive');
    if (fmt === 'newsletter') return list.filter((a) => a.section === 'newsletter/editions');
    if (fmt === 'guest-articles') return list.filter((a) => a.section === 'guest-content/articles');
    if (fmt === 'industry-press') return list.filter((a) => /\/industry-press$/.test(a.section));
    if (fmt === 'editorials') return list.filter((a) => /\/editorials$/.test(a.section));
    if (fmt === 'reports') return list.filter((a) => /\/reports$/.test(a.section));
    if (fmt === 'lists') return list.filter((a) => /\/lists$/.test(a.section));
    return list.slice();
  }

  function getFilteredPool() {
    let list = applyScope(articles, scope);
    list = applyFormat(list, format);
    return list;
  }

  function shufflePick(pool, count, exclude) {
    const avail = pool.filter((a) => !exclude.has(a.path));
    const arr = avail.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = arr[i];
      arr[i] = arr[j];
      arr[j] = t;
    }
    return arr.slice(0, count);
  }

  function fuseSearch(pool, q) {
    if (typeof Fuse === 'undefined') return shufflePick(pool, 3, excludedPaths);
    /** Fuse `useTokenSearch`: multi-word query → per-term fuzzy + BM25-style scoring (v7.3+ full build). */
    const fuseOpts = {
      keys: [
        { name: 'title', weight: 0.45 },
        { name: 'excerpt', weight: 0.28 },
        { name: 'tagsJoined', weight: 0.17 },
        { name: 'section', weight: 0.05 },
        { name: 'author', weight: 0.05 }
      ],
      useTokenSearch: true,
      threshold: 0.42,
      ignoreLocation: true,
      includeScore: true
    };
    let fuse;
    try {
      fuse = new Fuse(pool, fuseOpts);
    } catch {
      const { useTokenSearch, ...rest } = fuseOpts;
      fuse = new Fuse(pool, rest);
    }
    const hits = fuse.search(q.trim());
    const out = [];
    for (const h of hits) {
      if (out.length >= 3) break;
      if (!excludedPaths.has(h.item.path)) out.push(h.item);
    }
    return out;
  }

  function pickResults() {
    const pool = getFilteredPool();
    if (!pool.length) {
      lastResults = [];
      return;
    }
    const q = query.trim();
    if (q) {
      lastResults = fuseSearch(pool, q);
    } else {
      lastResults = shufflePick(pool, 3, excludedPaths);
    }
  }

  function rollAgain() {
    for (const r of lastResults) excludedPaths.add(r.path);
    const pool = getFilteredPool();
    const q = query.trim();
    const available = pool.filter((a) => !excludedPaths.has(a.path));
    if (available.length === 0) {
      excludedPaths = new Set();
    }
    if (q) {
      lastResults = fuseSearch(pool, q);
    } else {
      lastResults = shufflePick(pool, 3, excludedPaths);
    }
    if (lastResults.length === 0 && pool.length) {
      excludedPaths = new Set();
      lastResults = shufflePick(pool, 3, excludedPaths);
    }
  }

  function resetWizard() {
    scope = 'all';
    format = null;
    query = '';
    excludedPaths = new Set();
    lastResults = [];
    renderScopeStep();
  }

  function btnClass(primary) {
    return primary
      ? 'read-finder-btn read-finder-btn-primary'
      : 'read-finder-btn read-finder-btn-secondary';
  }

  function renderScopeStep() {
    bodyEl.innerHTML = `
      <p class="read-finder-lead">Where should we look?</p>
      <div class="read-finder-actions">
        <button type="button" class="${btnClass(false)}" data-scope="beer">Beer</button>
        <button type="button" class="${btnClass(false)}" data-scope="wine">Wine</button>
        <button type="button" class="${btnClass(false)}" data-scope="spirits">Spirits</button>
        <button type="button" class="${btnClass(false)}" data-scope="guest">Guest &amp; partner posts</button>
        <button type="button" class="${btnClass(true)}" data-scope="all" data-skip="1">Surprise me — any topic</button>
      </div>`;
    bodyEl.querySelectorAll('[data-scope]').forEach((b) => {
      b.addEventListener('click', () => {
        const sc = b.getAttribute('data-scope');
        const skip = b.getAttribute('data-skip');
        scope = sc;
        if (sc === 'guest') {
          format = null;
          renderQueryStep();
        } else if (skip === '1') {
          renderFormatStepAll();
        } else {
          renderFormatStepVertical();
        }
      });
    });
  }

  function verticalLabel() {
    if (scope === 'beer') return 'Beer';
    if (scope === 'wine') return 'Wine';
    if (scope === 'spirits') return 'Spirits';
    return '';
  }

  function renderFormatStepVertical() {
    const v = verticalLabel();
    const breweryBtn =
      scope === 'beer'
        ? `<button type="button" class="${btnClass(false)}" data-format="brewery-deep-dive">Brewery profiles &amp; deep dives</button>`
        : '';
    bodyEl.innerHTML = `
      <p class="read-finder-lead">What kind of piece? (${escapeHtml(v)})</p>
      <div class="read-finder-actions">
        <button type="button" class="${btnClass(false)}" data-format="industry-press">Industry press &amp; news</button>
        <button type="button" class="${btnClass(false)}" data-format="editorials">Editorials</button>
        <button type="button" class="${btnClass(false)}" data-format="reports">Reports</button>
        <button type="button" class="${btnClass(false)}" data-format="lists">Lists &amp; guides</button>
        ${breweryBtn}
        <button type="button" class="${btnClass(true)}" data-skip-format="1">Surprise me in ${escapeHtml(v)}</button>
      </div>
      <button type="button" class="read-finder-back" data-back>← Change category</button>`;
    wireFormatButtons();
    bodyEl.querySelector('[data-back]').addEventListener('click', renderScopeStep);
  }

  function renderFormatStepAll() {
    bodyEl.innerHTML = `
      <p class="read-finder-lead">Narrow the format (optional)</p>
      <div class="read-finder-actions">
        <button type="button" class="${btnClass(false)}" data-format="guest-articles">Guest &amp; partner posts</button>
        <button type="button" class="${btnClass(false)}" data-format="newsletter">Newsletter editions</button>
        <button type="button" class="${btnClass(false)}" data-format="brewery-deep-dive">Brewery deep dives</button>
        <button type="button" class="${btnClass(true)}" data-skip-format="1">Still surprise me — any format</button>
      </div>
      <button type="button" class="read-finder-back" data-back>← Change category</button>`;
    wireFormatButtons();
    bodyEl.querySelector('[data-back]').addEventListener('click', renderScopeStep);
  }

  function wireFormatButtons() {
    bodyEl.querySelectorAll('[data-format]').forEach((b) => {
      b.addEventListener('click', () => {
        format = b.getAttribute('data-format');
        renderQueryStep();
      });
    });
    bodyEl.querySelectorAll('[data-skip-format]').forEach((b) => {
      b.addEventListener('click', () => {
        format = null;
        renderQueryStep();
      });
    });
  }

  function renderQueryStep() {
    bodyEl.innerHTML = `
      <p class="read-finder-lead">Optional: what are you curious about?</p>
      <label class="read-finder-label" for="read-finder-query">Keywords <span class="read-finder-hint">(fuzzy match)</span></label>
      <textarea id="read-finder-query" class="read-finder-textarea" rows="3" placeholder="e.g. bourbon, distribution, sustainability…">${escapeHtml(query)}</textarea>
      <div class="read-finder-actions read-finder-actions-row">
        <button type="button" class="${btnClass(true)}" id="read-finder-ready">I'm ready to read — find me something</button>
      </div>
      <button type="button" class="read-finder-back" data-back>← Back</button>`;
    const ta = document.getElementById('read-finder-query');
    ta.addEventListener('input', () => {
      query = ta.value;
    });
    document.getElementById('read-finder-ready').addEventListener('click', () => {
      query = ta.value;
      excludedPaths = new Set();
      pickResults();
      renderResultsStep();
    });
    bodyEl.querySelector('[data-back]').addEventListener('click', () => {
      if (scope === 'guest') renderScopeStep();
      else if (scope === 'all') renderFormatStepAll();
      else renderFormatStepVertical();
    });
  }

  function renderResultsStep() {
    const pool = getFilteredPool();
    if (!pool.length) {
      bodyEl.innerHTML = `
        <p class="read-finder-empty">No articles match those filters yet. Try a broader category.</p>
        <button type="button" class="${btnClass(true)}" id="read-finder-restart">Start over</button>`;
      document.getElementById('read-finder-restart').addEventListener('click', resetWizard);
      return;
    }
    if (!lastResults.length) {
      bodyEl.innerHTML = `
        <p class="read-finder-empty">No picks left with the current filters${query.trim() ? ' and keywords' : ''}. Try different keywords or roll without exclusions.</p>
        <div class="read-finder-actions">
          <button type="button" class="${btnClass(false)}" id="read-finder-clear-ex">Clear “seen” and try again</button>
          <button type="button" class="${btnClass(true)}" id="read-finder-restart2">Start over</button>
        </div>`;
      document.getElementById('read-finder-clear-ex').addEventListener('click', () => {
        excludedPaths = new Set();
        pickResults();
        renderResultsStep();
      });
      document.getElementById('read-finder-restart2').addEventListener('click', resetWizard);
      return;
    }

    const cards = lastResults
      .map(
        (a) => `
      <article class="read-finder-card">
        <h3 class="read-finder-card-title"><a href="${escapeHtml(a.path)}">${escapeHtml(a.title || 'Untitled')}</a></h3>
        <p class="read-finder-card-meta">${escapeHtml(a.section || '')}${a.date ? ' · ' + escapeHtml(a.date) : ''}</p>
        <p class="read-finder-card-excerpt">${escapeHtml((a.excerpt || '').slice(0, 220))}${(a.excerpt || '').length > 220 ? '…' : ''}</p>
      </article>`
      )
      .join('');

    bodyEl.innerHTML = `
      <p class="read-finder-lead">Here are three reads worth your time</p>
      <div class="read-finder-cards">${cards}</div>
      <div class="read-finder-actions read-finder-actions-row">
        <button type="button" class="${btnClass(false)}" id="read-finder-roll">Roll again — three more</button>
        <button type="button" class="${btnClass(false)}" id="read-finder-tweak">Adjust keywords</button>
        <button type="button" class="${btnClass(false)}" id="read-finder-restart3">Start over</button>
      </div>`;
    document.getElementById('read-finder-roll').addEventListener('click', () => {
      rollAgain();
      renderResultsStep();
    });
    document.getElementById('read-finder-tweak').addEventListener('click', renderQueryStep);
    document.getElementById('read-finder-restart3').addEventListener('click', resetWizard);
  }

  let trapHandler = null;

  function detachTrap() {
    if (trapHandler) {
      panel.removeEventListener('keydown', trapHandler);
      trapHandler = null;
    }
  }

  function getFocusable() {
    if (layer.hidden) return [];
    return Array.from(panel.querySelectorAll('button, [href], input, textarea, select, [tabindex]:not([tabindex="-1"])')).filter(
      (el) => {
        if (el.hasAttribute('disabled') || el.getAttribute('aria-hidden') === 'true') return false;
        if (typeof el.checkVisibility === 'function') return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      }
    );
  }

  function openDialog() {
    detachTrap();
    layer.hidden = false;
    fab.setAttribute('aria-expanded', 'true');
    if (!indexLoaded) {
      bodyEl.innerHTML = '<p class="read-finder-lead">Loading article index…</p>';
      if (!loadInFlight) {
        loadInFlight = true;
        fetch(INDEX_URL)
          .then((r) => {
            if (r.status === 304) {
              if (articles.length) {
                indexLoaded = true;
                return { articles, from304: true };
              }
              throw new Error('Empty cache (304)');
            }
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json();
          })
          .then((data) => {
            if (data && data.from304) {
              loadError = '';
              resetWizard();
              focusPanelFirst();
              return;
            }
            if (data && Array.isArray(data.articles)) {
              articles = data.articles;
              indexLoaded = true;
              loadError = '';
              resetWizard();
              focusPanelFirst();
            } else {
              throw new Error('Bad index payload');
            }
          })
          .catch((e) => {
            loadError = e.message || 'Failed to load';
            bodyEl.innerHTML = `<p class="read-finder-empty">Could not load articles (${escapeHtml(loadError)}). Try again later.</p>
            <button type="button" class="${btnClass(true)}" id="read-finder-retry">Retry</button>`;
            document.getElementById('read-finder-retry').addEventListener('click', () => {
              indexLoaded = false;
              openDialog();
            });
          })
          .finally(() => {
            loadInFlight = false;
          });
      }
    } else {
      resetWizard();
    }

    trapHandler = function (e) {
      if (e.key !== 'Tab') return;
      const nodes = getFocusable();
      if (!nodes.length) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first) {
          e.preventDefault();
          last.focus();
        }
      } else if (document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    panel.addEventListener('keydown', trapHandler);
    setTimeout(() => focusPanelFirst(), 0);
  }

  function focusPanelFirst() {
    const n = getFocusable();
    (n[0] || btnClose).focus();
  }

  function closeDialog() {
    detachTrap();
    layer.hidden = true;
    fab.setAttribute('aria-expanded', 'false');
    fab.focus();
  }

  fab.addEventListener('click', () => {
    if (layer.hidden) openDialog();
    else closeDialog();
  });
  btnClose.addEventListener('click', closeDialog);
  backdrop.addEventListener('click', closeDialog);
  document.addEventListener('keydown', function esc(e) {
    if (e.key === 'Escape' && !layer.hidden) {
      closeDialog();
    }
  });

})();
