/**
 * Email gate form for gated reports (POST /api/lead-magnet).
 */
(function () {
  'use strict';

  function init() {
    var root = document.querySelector('[data-lead-magnet]');
    if (!root) return;

    var postPath = (root.getAttribute('data-post-path') || '').trim();
    var form = root.querySelector('.lead-magnet-form');
    var statusEl = root.querySelector('.lead-magnet-status');
    var submitBtn = root.querySelector('.lead-magnet-submit');
    if (!form || !postPath) return;

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var emailInput = form.querySelector('input[name="email"]');
      var honeypot = form.querySelector('input[name="website"]');
      var email = emailInput ? String(emailInput.value || '').trim() : '';
      if (!email) {
        showStatus('Please enter your email address.', true);
        return;
      }
      if (honeypot && honeypot.value) {
        showStatus('Check your inbox for the PDF.', false);
        return;
      }

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.setAttribute('aria-busy', 'true');
      }
      showStatus('Sending…', false);

      fetch('/api/lead-magnet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          email: email,
          postPath: postPath,
          website: honeypot ? honeypot.value : ''
        })
      })
        .then(function (res) {
          return res
            .json()
            .then(function (data) {
              return { ok: res.ok, data: data };
            })
            .catch(function () {
              return { ok: false, data: { error: 'Unexpected server response.' } };
            });
        })
        .then(function (result) {
          if (result.ok && result.data && result.data.ok) {
            showStatus(
              result.data.message || 'Check your inbox for the PDF.',
              false
            );
            form.classList.add('lead-magnet-form--done');
          } else {
            var err =
              (result.data && result.data.error) ||
              'Something went wrong. Please try again.';
            showStatus(err, true);
            if (submitBtn) {
              submitBtn.disabled = false;
              submitBtn.removeAttribute('aria-busy');
            }
          }
        })
        .catch(function () {
          showStatus('Network error. Please try again.', true);
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.removeAttribute('aria-busy');
          }
        });
    });

    function showStatus(msg, isError) {
      if (!statusEl) return;
      statusEl.hidden = false;
      statusEl.textContent = msg;
      statusEl.classList.toggle('lead-magnet-status--error', !!isError);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
