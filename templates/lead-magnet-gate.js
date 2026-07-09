'use strict';

const { escapeHtml } = require('./blog-layout');

/**
 * Email gate CTA below truncated report preview.
 * @param {object} opts
 * @param {string} opts.postPath - e.g. beer/reports/my-slug (no leading slash)
 * @param {string} opts.headline
 * @param {string} opts.buttonText
 * @param {string} opts.disclaimer
 */
function renderLeadMagnetGate(opts) {
  const postPath = (opts.postPath || '').replace(/^\/+/, '');
  const headline =
    opts.headline || 'This report and full data are available free in your email.';
  const buttonText = opts.buttonText || 'Get my report';
  const disclaimer =
    opts.disclaimer || 'By submitting your email you agree to receive updates. Unsubscribe anytime.';

  return `<div class="lead-magnet-wrap not-prose" data-lead-magnet data-post-path="${escapeHtml(postPath)}">
  <div class="lead-magnet-card">
    <p class="lead-magnet-headline">${escapeHtml(headline)}</p>
    <form class="lead-magnet-form" novalidate>
      <label class="sr-only" for="lead-magnet-email">Email</label>
      <input type="email" id="lead-magnet-email" name="email" class="lead-magnet-input" placeholder="you@company.com" autocomplete="email" required>
      <input type="text" name="website" class="lead-magnet-honeypot" tabindex="-1" autocomplete="off" aria-hidden="true">
      <button type="submit" class="lead-magnet-submit">${escapeHtml(buttonText)}</button>
    </form>
    <p class="lead-magnet-status" role="status" aria-live="polite" hidden></p>
    <p class="lead-magnet-disclaimer">${escapeHtml(disclaimer)}</p>
  </div>
</div>`;
}

module.exports = { renderLeadMagnetGate };
