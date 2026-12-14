// Pulls the latest AI headlines from a few public RSS/Atom feeds and writes them to data/ai-news.json.
// Run by .github/workflows/ai-news.yml on a schedule; the site then reads that file from its own origin,
// so the page needs no third-party requests and the Content-Security-Policy stays as strict as it is.
// No dependencies: Node 20+ (built-in fetch).
//
//   node scripts/fetch-ai-news.mjs            fetch the feeds and update data/ai-news.json
//   node scripts/fetch-ai-news.mjs --file F   parse a saved feed file instead (for testing)

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const FEEDS = [
  { source: 'TechCrunch', url: 'https://techcrunch.com/category/artificial-intelligence/feed/' },
  { source: 'The Verge', url: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml' },
];
const MAX_ITEMS = 8;          // headlines shown on the site
const PER_SOURCE = 5;         // so one busy feed can't crowd out the other
const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'ai-news.json');

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”' };
function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

// Feed text -> plain text: unwrap CDATA, decode, drop any markup, tidy whitespace.
function clean(s) {
  if (!s) return '';
  s = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  s = decode(s);                          // titles are sometimes double-encoded, so decode before
  s = s.replace(/<[^>]*>/g, ' ');         // stripping tags, then once more after
  return decode(s).replace(/\s+/g, ' ').trim();
}

function tag(block, name) {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? m[1] : '';
}

function safeLink(u) {
  try {
    const url = new URL(clean(u));
    return url.protocol === 'https:' ? url.href : '';      // never pass javascript:, data: or plain http to the page
  } catch { return ''; }
}

export function parseFeed(xml, source) {
  const items = [];
  const rss = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || [];
  const atom = rss.length ? [] : (xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || []);
  for (const b of rss) {
    items.push({ title: clean(tag(b, 'title')), link: safeLink(tag(b, 'link') || tag(b, 'guid')), date: tag(b, 'pubDate') || tag(b, 'dc:date') });
  }
  for (const b of atom) {
    const alt = b.match(/<link\b[^>]*rel=["']alternate["'][^>]*>/i) || b.match(/<link\b[^>]*>/i);
    const href = alt && alt[0].match(/href=["']([^"']+)["']/i);
    items.push({ title: clean(tag(b, 'title')), link: safeLink(href ? href[1] : ''), date: tag(b, 'published') || tag(b, 'updated') });
  }
  return items
    .map((i) => {
      const t = Date.parse(clean(i.date));
      return { title: i.title.slice(0, 200), link: i.link, source, date: Number.isFinite(t) ? new Date(t).toISOString() : null };
    })
    .filter((i) => i.title && i.link && i.date)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, PER_SOURCE);
}

async function getFeed({ source, url }) {
  const res = await fetch(url, {
    headers: { 'user-agent': 'ZephyrDynamicsNews/1.0 (+https://dose2x.github.io/zephyr-dynamics/)', accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, */*;q=0.5' },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return parseFeed(await res.text(), source);
}

function merge(lists) {
  const seen = new Set();
  return lists.flat()
    .filter((i) => { const k = i.link.split(/[?#]/)[0]; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, MAX_ITEMS);
}

async function main() {
  const fileArg = process.argv.indexOf('--file');
  if (fileArg > -1) {
    console.log(JSON.stringify(parseFeed(await readFile(process.argv[fileArg + 1], 'utf8'), 'Test'), null, 2));
    return;
  }

  const results = await Promise.allSettled(FEEDS.map(getFeed));
  const ok = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled' && r.value.length) { ok.push(r.value); console.log(`${FEEDS[i].source}: ${r.value.length} items`); }
    else console.warn(`${FEEDS[i].source}: failed (${r.status === 'rejected' ? r.reason.message : 'no usable items'})`);
  });
  if (!ok.length) {
    // keep yesterday's headlines on the site rather than blanking the section
    console.error('No feed could be read; data/ai-news.json left unchanged.');
    process.exit(1);
  }

  const items = merge(ok);
  let prev = null;
  try { prev = JSON.parse(await readFile(OUT, 'utf8')); } catch {}
  if (prev && JSON.stringify(prev.items) === JSON.stringify(items)) { console.log('No new headlines.'); return; }

  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify({ updated: new Date().toISOString(), items }, null, 2) + '\n');
  console.log(`Wrote ${items.length} headlines.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
