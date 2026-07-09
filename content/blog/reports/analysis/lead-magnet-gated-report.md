---
title: Sample Gated Report
slug: lead-magnet-gated-report
date: 2026-07-04
author: Jordan Lee
excerpt: Demonstrates the email-gated PDF pattern.
section: reports/analysis
tags: ["Lead Magnet", "Reports"]
emailGate: true
leadMagnetPdf: demo.pdf
emailGatePreviewSections: 1
emailGateHeadline: "Download the full sample report free by email."
emailGateButton: "Send me the PDF"
---

<div class="article-takeaway">

- The preview above the fold is visible to everyone.
- Submit an email to unlock the rest of the article and receive a PDF link (when SES is configured).
- Signups are stored in SQLite at `data/lead-magnets/lead-magnets.sqlite`.

</div>

## Report preview

This section is part of the public preview. Below the gate you'll find the full analysis text.

## Full analysis (gated)

This content appears after email signup. In production, place charts, tables, or long-form analysis here.

The PDF referenced in frontmatter (`demo.pdf`) lives in `data/lead-magnets/pdfs/` and is not served publicly.
