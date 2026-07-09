---
title: Writing with Frontmatter
slug: writing-with-frontmatter
date: 2026-07-03
author: Alex Morgan
excerpt: YAML frontmatter fields the CMS understands.
section: guides/tutorials
tags: ["Frontmatter", "Markdown", "CMS"]
---

<div class="article-takeaway">

- **title**, **date**, **author**, **excerpt**, and **section** are the core fields.
- **tags** improve discovery; **featured** can pin the homepage hero.
- Optional **emailGate** + **leadMagnetPdf** gate premium content.

</div>

## Example frontmatter

```yaml
---
title: "My Post"
slug: my-post
date: 2026-07-03
author: Alex Morgan
excerpt: Short description for listings.
section: guides/tutorials
tags: ["Example"]
---
```

The `section` key should match a key in `config.js`. Folder paths can also imply the section when `section` is omitted.

## Editorial blocks

Use `<div class="article-takeaway">` and `<div class="article-news">` for styled summary blocks—optional conventions, not required.
