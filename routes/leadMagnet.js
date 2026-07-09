'use strict';

const express = require('express');
const path = require('path');
const blogService = require('../services/blog');
const { recordSignup, updateSesMessageId, deleteSignup } = require('../services/leadMagnet/db');
const { sendReportPdfEmail } = require('../services/leadMagnet/ses');
const { resolvePdfPath, normalizePostPath } = require('../services/leadMagnet/paths');
const { findGatedPostByPath, postPathFromPost } = require('../services/leadMagnet/posts');
const { allowRequest } = require('../services/leadMagnet/rateLimit');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeEmail(raw) {
  if (!raw || typeof raw !== 'string') return '';
  return raw.trim().toLowerCase();
}

function clientIp(req) {
  const xf = req.headers['x-forwarded-for'];
  if (typeof xf === 'string' && xf.length) return xf.split(',')[0].trim();
  return req.socket?.remoteAddress || req.ip || '';
}

module.exports = function createLeadMagnetRouter(config) {
  const router = express.Router();
  const lm = config.leadMagnet || {};
  const dbPath = path.resolve(lm.dbPath || 'data/lead-magnets/lead-magnets.sqlite');
  const pdfDir = path.resolve(lm.pdfDir || 'data/lead-magnets/pdfs');
  const siteName = config.siteName || 'Markdisk';

  router.post('/api/lead-magnet', async (req, res) => {
    try {
      const body = req.body || {};
      if (body.website) {
        res.json({ ok: true, message: 'Check your inbox for the PDF.' });
        return;
      }

      const email = normalizeEmail(body.email);
      const postPath = normalizePostPath(body.postPath);

      if (!email || !EMAIL_RE.test(email)) {
        res.status(400).json({ ok: false, error: 'Please enter a valid email address.' });
        return;
      }
      if (!postPath) {
        res.status(400).json({ ok: false, error: 'Invalid report.' });
        return;
      }

      const ip = clientIp(req);
      if (!allowRequest(ip)) {
        res.status(429).json({ ok: false, error: 'Too many requests. Please try again later.' });
        return;
      }

      const posts = blogService.loadAllPosts();
      const post = findGatedPostByPath(postPath, posts);
      if (!post) {
        res.status(400).json({ ok: false, error: 'This report is not available for email delivery.' });
        return;
      }

      const pdfResolved = resolvePdfPath(pdfDir, post.leadMagnetPdf);
      if (!pdfResolved) {
        console.error('[lead-magnet] PDF missing:', post.leadMagnetPdf, 'for', postPath);
        res.status(500).json({ ok: false, error: 'Report file is temporarily unavailable.' });
        return;
      }

      const canonicalPath = postPathFromPost(post);
      const slugPart = post.slug.includes('/') ? post.slug.split('/').pop() : post.slug;
      const pdfFile = path.basename(pdfResolved);

      const signup = await recordSignup({
        dbPath,
        email,
        postSlug: slugPart,
        postPath: canonicalPath,
        pdfFile,
        ip,
        userAgent: req.headers['user-agent']
      });

      if (signup.duplicate) {
        res.json({
          ok: true,
          duplicate: true,
          message: 'You already requested this report. Check your inbox (and spam folder).'
        });
        return;
      }

      const subject = `Your ${siteName} report: ${post.title}`;
      const textBody = [
        `Thanks for your interest in "${post.title}".`,
        '',
        `Your PDF report is attached.`,
        '',
        `You are subscribed to the ${siteName} newsletter. Unsubscribe anytime via future emails.`
      ].join('\n');
      const htmlBody = [
        `<p>Thanks for your interest in <strong>${escapeHtmlInline(post.title)}</strong>.</p>`,
        `<p>Your PDF report is attached.</p>`,
        `<p style="font-size:12px;color:#64748b;">You are subscribed to the ${escapeHtmlInline(siteName)} newsletter. Unsubscribe anytime via future emails.</p>`
      ].join('');

      const sendEnabled = lm.sendEnabled !== false;
      const fromEmail = (lm.fromEmail || process.env.SES_FROM_EMAIL || '').trim();
      const region = process.env.AWS_REGION || lm.region || 'us-east-1';

      if (sendEnabled && !fromEmail) {
        await deleteSignup(dbPath, email, canonicalPath);
        console.error('[lead-magnet] SES_FROM_EMAIL not configured');
        res.status(503).json({
          ok: false,
          error: 'Email delivery is not configured. Please try again later.'
        });
        return;
      }

      if (sendEnabled && fromEmail) {
        try {
          const messageId = await sendReportPdfEmail({
            region,
            fromEmail,
            replyTo: (lm.replyTo || process.env.LEAD_MAGNET_REPLY_TO || '').trim() || undefined,
            toEmail: email,
            subject,
            textBody,
            htmlBody,
            pdfPath: pdfResolved,
            pdfFilename: pdfFile
          });
          if (messageId) {
            await updateSesMessageId(dbPath, email, canonicalPath, messageId);
          }
        } catch (err) {
          console.error('[lead-magnet] SES send failed:', err.message);
          await deleteSignup(dbPath, email, canonicalPath);
          res.status(500).json({
            ok: false,
            error: 'We could not send the email right now. Please try again in a few minutes.'
          });
          return;
        }
      } else {
        console.log('[lead-magnet] Signup recorded (email send skipped):', email, canonicalPath);
      }

      res.json({ ok: true, message: 'Check your inbox for the PDF.' });
    } catch (err) {
      console.error('[lead-magnet] Unexpected error:', err);
      res.status(500).json({ ok: false, error: 'Something went wrong. Please try again.' });
    }
  });

  return router;
};

function escapeHtmlInline(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
