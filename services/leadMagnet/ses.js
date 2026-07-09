'use strict';

const fs = require('fs');
const { SESClient, SendRawEmailCommand } = require('@aws-sdk/client-ses');

/** Encode Subject for non-ASCII / special characters (RFC 2047). */
function encodeSubject(subject) {
  const s = String(subject || '').replace(/\r?\n/g, ' ').trim();
  if (!/[^\x20-\x7E]/.test(s)) return s;
  const b64 = Buffer.from(s, 'utf8').toString('base64');
  return `=?UTF-8?B?${b64}?=`;
}

/**
 * Build RFC 2822 raw message with PDF attachment.
 * @param {object} opts
 * @returns {Buffer}
 */
function buildRawEmail(opts) {
  const {
    from,
    to,
    replyTo,
    subject,
    textBody,
    htmlBody,
    pdfPath,
    pdfFilename
  } = opts;
  const boundary = `----=_Part_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const pdfBuf = fs.readFileSync(pdfPath);
  const pdfBase64 = pdfBuf.toString('base64');
  const wrappedPdf = pdfBase64.replace(/.{1,76}/g, '$&\r\n').trim();

  const headers = [
    `From: ${from}`,
    `To: ${to}`,
    replyTo ? `Reply-To: ${replyTo}` : null,
    `Subject: ${encodeSubject(subject)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`
  ]
    .filter(Boolean)
    .join('\r\n');

  const altBoundary = `----=_Alt_${Date.now()}`;
  const bodyParts = [
    `--${boundary}`,
    `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
    '',
    `--${altBoundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: 7bit',
    '',
    textBody,
    '',
    `--${altBoundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: 7bit',
    '',
    htmlBody,
    '',
    `--${altBoundary}--`,
    '',
    `--${boundary}`,
    `Content-Type: application/pdf; name="${pdfFilename}"`,
    'Content-Transfer-Encoding: base64',
    `Content-Disposition: attachment; filename="${pdfFilename}"`,
    '',
    wrappedPdf,
    '',
    `--${boundary}--`
  ].join('\r\n');

  return Buffer.from(`${headers}\r\n\r\n${bodyParts}`, 'utf8');
}

/**
 * @param {object} opts
 * @param {string} opts.region
 * @param {string} opts.fromEmail
 * @param {string} [opts.replyTo]
 * @param {string} opts.toEmail
 * @param {string} opts.subject
 * @param {string} opts.textBody
 * @param {string} opts.htmlBody
 * @param {string} opts.pdfPath
 * @param {string} opts.pdfFilename
 * @returns {Promise<string>} SES MessageId
 */
async function sendReportPdfEmail(opts) {
  const {
    region,
    fromEmail,
    replyTo,
    toEmail,
    subject,
    textBody,
    htmlBody,
    pdfPath,
    pdfFilename
  } = opts;

  const client = new SESClient({ region: region || 'us-east-1' });
  const raw = buildRawEmail({
    from: fromEmail,
    to: toEmail,
    replyTo,
    subject,
    textBody,
    htmlBody,
    pdfPath,
    pdfFilename
  });

  const result = await client.send(
    new SendRawEmailCommand({
      Source: fromEmail,
      Destinations: [toEmail],
      RawMessage: { Data: raw }
    })
  );
  return result.MessageId || '';
}

module.exports = {
  sendReportPdfEmail
};
