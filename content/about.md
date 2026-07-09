# About Markdisk

Markdisk is a **file-based publishing CMS**. Articles live as markdown files with YAML frontmatter—no database, no admin panel, no build step.

## How it works

1. Add `.md` files under `content/blog/` in hierarchical folders.
2. Configure sections in `config.js`.
3. Run `npm start` and the Express server renders HTML on each request.

This demo site ships with a small set of posts so you can explore sections, search, tags, related posts, and the optional email-gated report pattern.
