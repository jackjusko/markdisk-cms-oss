#!/usr/bin/env node
/**
 * Audit markdisk-cms blog markdown for internal pillar links.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BLOG = path.join(ROOT, 'content', 'blog');

const SECTION_LINK = /\]\(\/(?:news|guides|reports)\/[^)]+\)/;

function walk(dir, files = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, files);
    else if (ent.name.endsWith('.md')) files.push(p);
  }
  return files;
}

function bodyAfterFm(raw) {
  const m = raw.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?([\s\S]*)$/);
  return m ? m[1] : raw;
}

function hasPillarInternalLink(body) {
  if (SECTION_LINK.test(body)) return true;
  for (const m of body.matchAll(/\]\((\/[^)]+)\)/g)) {
    if (/^\/(?:news|guides|reports)\//.test(m[1])) return true;
  }
  return false;
}

const all = walk(BLOG);
const missing = [];

for (const file of all) {
  const rel = path.relative(BLOG, file).replace(/\\/g, '/');
  const body = bodyAfterFm(fs.readFileSync(file, 'utf8'));
  if (!hasPillarInternalLink(body)) missing.push(rel);
}

console.log(
  JSON.stringify(
    {
      totalMd: all.length,
      missingLink: missing.length,
      missing
    },
    null,
    2
  )
);
