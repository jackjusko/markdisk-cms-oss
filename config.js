/**
 * markdisk-cms configuration.
 * Override via environment variables or edit directly.
 */
module.exports = {
  /** When true, exposes IndexNow debug/submit HTTP routes (local dev only). */
  debugRoutes: process.env.ENABLE_DEBUG_ROUTES === 'true',
  port: process.env.PORT || 3080,
  baseUrl: process.env.BASE_URL || 'http://localhost:3080',
  siteName: process.env.SITE_NAME || 'Markdisk',
  siteTagline: process.env.SITE_TAGLINE || 'A file-based publishing CMS',
  /**
   * Homepage hero: pin a specific post by section/slug path or short slug.
   * Env HOME_FEATURED_SLUG overrides when non-empty.
   */
  homeFeatured: process.env.HOME_FEATURED_SLUG || null,
  /** Section keys and labels for /section/:key */
  sections: [
    {
      key: 'news',
      label: 'News',
      children: [
        { key: 'news/announcements', label: 'Announcements' },
        { key: 'news/updates', label: 'Updates' }
      ]
    },
    {
      key: 'guides',
      label: 'Guides',
      children: [
        { key: 'guides/tutorials', label: 'Tutorials' },
        { key: 'guides/reference', label: 'Reference' }
      ]
    },
    {
      key: 'reports',
      label: 'Reports',
      children: [
        { key: 'reports/analysis', label: 'Analysis' }
      ]
    }
  ],
  /**
   * Email-gated reports: preview on site, PDF via optional SES, signups in SQLite.
   */
  leadMagnet: {
    dbPath: process.env.LEAD_MAGNET_DB || 'data/lead-magnets/lead-magnets.sqlite',
    pdfDir: process.env.LEAD_MAGNET_PDF_DIR || 'data/lead-magnets/pdfs',
    fromEmail: process.env.SES_FROM_EMAIL || '',
    replyTo: process.env.LEAD_MAGNET_REPLY_TO || '',
    region: process.env.AWS_REGION || 'us-east-1',
    sendEnabled: process.env.LEAD_MAGNET_SEND_EMAIL !== 'false',
    defaultHeadline: 'This report and full data are available free in your email.',
    defaultButton: 'Get my report',
    disclaimer: 'By submitting your email you agree to receive updates. Unsubscribe anytime.'
  },
  /** IndexNow API configuration (optional) */
  indexNow: {
    apiKey: process.env.INDEXNOW_KEY || '',
    apiEndpoint: process.env.INDEXNOW_ENDPOINT || 'https://yandex.com/indexnow',
    host: process.env.INDEXNOW_HOST || '',
    get enabled() {
      return !!(this.apiKey && this.host);
    },
    get keyLocation() {
      return this.apiKey && this.host ? `https://${this.host}/${this.apiKey}.txt` : '';
    }
  }
};
