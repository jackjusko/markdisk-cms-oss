#!/usr/bin/env node
/**
 * Audit BevWire blog markdown for internal pillar links.
 * Excludes industry-presswire folders entirely.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BLOG = path.join(ROOT, 'content', 'blog');

const PILLAR_LINK =
  /\]\(\/(?:beer|wine|spirits|guest-content|company)\/[^)]+\)|\]\(\/(?:beer|wine|spirits)\/[^)]+\)/;
const PRESS_LINK = /industry-press/i;
const PRESS_DIR = 'industry-presswire';

function walk(dir, files = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, files);
    else if (ent.name.endsWith('.md')) files.push(p);
  }
  return files;
}

function parseFrontmatter(raw) {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const fm = {};
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^(\w[\w-]*):\s*(.+)$/);
    if (kv) fm[kv[1]] = kv[2].replace(/^["']|["']$/g, '').trim();
  }
  return fm;
}

function bodyAfterFm(raw) {
  const m = raw.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?([\s\S]*)$/);
  return m ? m[1] : raw;
}

function hasPillarInternalLink(body) {
  const candidates = [
    ...body.matchAll(/\]\((\/[^)]+)\)/g),
    ...body.matchAll(/https:\/\/bevwire\.com(\/(?:beer|wine|spirits|guest-content|company)\/[^\s)"']+)/g),
  ];
  for (const m of candidates) {
    const url = m[1] || m[0];
    if (PRESS_LINK.test(url)) continue;
    if (/^\/(?:beer|wine|spirits|guest-content|company)\//.test(url)) return true;
  }
  return false;
}

function hasPressLink(body) {
  return [...body.matchAll(/\]\((\/[^)]+)\)/g)].some(([, u]) => PRESS_LINK.test(u));
}

const all = walk(BLOG);
const press = [];
const pillar = [];
const pillarNoLink = [];
const pillarWithPressLink = [];

for (const file of all) {
  const rel = path.relative(BLOG, file).replace(/\\/g, '/');
  if (rel.includes(`/${PRESS_DIR}/`) || rel.startsWith(`${PRESS_DIR}/`)) {
    press.push(file);
    const body = bodyAfterFm(fs.readFileSync(file, 'utf8'));
    if (hasPillarInternalLink(body) || hasPressLink(body)) {
      pillarWithPressLink.push(rel);
    }
    continue;
  }
  const raw = fs.readFileSync(file, 'utf8');
  const body = bodyAfterFm(raw);
  pillar.push(rel);
  if (!hasPillarInternalLink(body)) pillarNoLink.push(rel);
}

console.log(JSON.stringify({
  totalMd: all.length,
  pressCount: press.length,
  pillarCount: pillar.length,
  pillarMissingLink: pillarNoLink.length,
  pressWithAnyInternalLink: pillarWithPressLink.length,
  missing: pillarNoLink,
  pressWithLinks: pillarWithPressLink,
}, null, 2));
