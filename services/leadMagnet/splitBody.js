'use strict';

const EMAIL_GATE_MARKER = /\n<!--\s*email-gate\s*-->\s*\n/i;

/**
 * Split markdown body for email-gated articles: preview only (never render gated tail).
 * @param {string} body
 * @param {number} previewSections - level-2 (##) sections when no marker (default 1)
 * @returns {{ preview: string, gated: boolean }}
 */
function splitEmailGateBody(body, previewSections = 1) {
  const raw = body || '';
  if (!raw.trim()) return { preview: '', gated: false };

  if (EMAIL_GATE_MARKER.test(raw)) {
    const parts = raw.split(EMAIL_GATE_MARKER);
    const preview = (parts[0] || '').trimEnd();
    return { preview, gated: parts.length > 1 && (parts[1] || '').trim().length > 0 };
  }

  const n = Math.max(1, Number(previewSections) || 1);
  const lines = raw.split(/\r?\n/);
  const h2Indices = [];
  for (let i = 0; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i])) h2Indices.push(i);
  }

  if (h2Indices.length === 0) {
    return { preview: raw.trimEnd(), gated: false };
  }

  if (h2Indices.length <= n) {
    return { preview: raw.trimEnd(), gated: false };
  }

  const cutLine = h2Indices[n];
  const preview = lines.slice(0, cutLine).join('\n').trimEnd();
  return { preview, gated: true };
}

module.exports = {
  EMAIL_GATE_MARKER,
  splitEmailGateBody
};
