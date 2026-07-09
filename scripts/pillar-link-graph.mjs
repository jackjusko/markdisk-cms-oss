import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const BLOG = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'content', 'blog');
const PRESS = 'industry-presswire';

function walk(d, f = []) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, f);
    else if (e.name.endsWith('.md')) f.push(p);
  }
  return f;
}

function body(raw) {
  const m = raw.match(/^---[\s\S]*?---\r?\n?([\s\S]*)$/);
  return m ? m[1] : raw;
}

function extractLinks(b) {
  const out = [];
  for (const m of b.matchAll(/\]\((\/(?:beer|wine|spirits|guest-content|company)\/[^)]+)\)/g)) {
    if (!/industry-press/i.test(m[1])) out.push(m[1]);
  }
  for (const m of b.matchAll(
    /https:\/\/bevwire\.com(\/(?:beer|wine|spirits|guest-content|company)\/[^\s)"']+)/g
  )) {
    if (!/industry-press/i.test(m[1])) out.push(m[1]);
  }
  return out;
}

const inbound = new Map();
let pillar = 0;
let press = 0;
let pressOut = 0;
let totalOut = 0;
let zeroOut = 0;
let twoPlus = 0;

for (const file of walk(BLOG)) {
  const rel = path.relative(BLOG, file).replace(/\\/g, '/');
  const links = extractLinks(body(fs.readFileSync(file, 'utf8')));
  if (rel.includes(`/${PRESS}/`)) {
    press++;
    if (links.length) pressOut++;
    continue;
  }
  pillar++;
  totalOut += links.length;
  if (!links.length) zeroOut++;
  if (links.length >= 2) twoPlus++;
  for (const u of links) inbound.set(u, (inbound.get(u) || 0) + 1);
}

const top = [...inbound.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
const singleIn = [...inbound.values()].filter((n) => n === 1).length;

console.log(
  JSON.stringify(
    {
      pillarArticles: pillar,
      pressArticles: press,
      pressWithManualPillarOutbound: pressOut,
      pillarZeroOutbound: zeroOut,
      pillarWithTwoPlusOutbound: twoPlus,
      totalPillarOutboundLinks: totalOut,
      avgOutboundPerPillar: (totalOut / pillar).toFixed(2),
      uniqueUrlsReceivingInbound: inbound.size,
      targetsWithOnlyOneInbound: singleIn,
      topInboundTargets: top,
    },
    null,
    2
  )
);
