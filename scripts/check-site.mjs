#!/usr/bin/env node
// Checks a site assembled by scripts/build-site.sh before it is published:
//
//  1. Every file a page, stylesheet, module, web app manifest or service-worker list refers to is
//     in the build. scripts/build-site.sh copies only the folders it knows about, so a file an app
//     adds elsewhere would otherwise be missing on GitHub Pages while every app test still passes.
//  2. Every module and stylesheet a static app's page loads (the whole import graph, dynamic
//     imports and workers included) is in that app's service-worker precache list. The first visit
//     loads the page before the worker is in control, so a file missing from the list is never
//     cached and the app does not start offline.
//
// Usage: node scripts/check-site.mjs SITEDIR
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, relative, resolve, posix } from 'node:path';

const site = resolve(process.argv[2] || '');
if (!process.argv[2] || !existsSync(site)) {
  console.error('usage: node scripts/check-site.mjs SITEDIR');
  process.exit(2);
}
// The site is served from https://<owner>.github.io/claude-code/.
const BASE = '/claude-code/';

const problems = [];
const rel = (p) => relative(site, p) || '.';
const read = (p) => readFileSync(p, 'utf8');

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const files = walk(site);

// Resolves a reference made from file `from` to a path in the site, or null for one that leaves
// the site (another origin, data:, an in-page anchor, a template placeholder ...).
function target(from, ref) {
  ref = ref.trim();
  if (!ref || /^(#|[a-z][a-z0-9+.-]*:|\/\/|\$\{|\{)/i.test(ref)) return null;
  ref = ref.replace(/[?#].*$/, '');
  if (!ref) return null;
  let p;
  if (ref.startsWith('/')) {
    if (!ref.startsWith(BASE)) return { bad: `${ref} is outside ${BASE}, where the site is served` };
    p = join(site, ref.slice(BASE.length));
  } else {
    p = join(dirname(from), ref);
  }
  if (ref.endsWith('/') || (existsSync(p) && statSync(p).isDirectory())) p = join(p, 'index.html');
  return { p };
}

function check(from, ref, what) {
  const t = target(from, ref);
  if (!t) return null;
  if (t.bad) problems.push(`${rel(from)}: ${what} ${t.bad}`);
  else if (!existsSync(t.p)) problems.push(`${rel(from)}: ${what} ${ref} is not in the build`);
  else return t.p;
  return null;
}

// Module specifiers a script loads: static and dynamic imports, re-exports, and workers or
// worklets created from `new URL('…', import.meta.url)`.
function moduleRefs(src) {
  const refs = [];
  const add = (re) => { for (const m of src.matchAll(re)) refs.push(m[1]); };
  add(/\bimport\s*(?:[\w*{}\s,$]+?\s*from\s*)?["'](\.{1,2}\/[^"']+)["']/g);
  add(/\bexport\s*(?:\*|\{[^}]*\})\s*from\s*["'](\.{1,2}\/[^"']+)["']/g);
  add(/\bimport\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g);
  add(/new\s+URL\(\s*["']([^"']+)["']\s*,\s*import\.meta\.url\s*\)/g);
  return refs;
}

const strip = (html) => html.replace(/<!--[\s\S]*?-->/g, '');

// 1. References.
const graph = new Map(); // module or page -> modules it loads
for (const f of files) {
  if (f.endsWith('.html')) {
    const html = strip(read(f));
    const loads = [];
    for (const m of html.matchAll(/<(script|link|img|source|audio|video|iframe)\b[^>]*?\s(src|href)\s*=\s*["']([^"']*)["'][^>]*>/gi)) {
      const p = check(f, m[3], `<${m[1].toLowerCase()} ${m[2].toLowerCase()}>`);
      if (p && (m[1].toLowerCase() === 'script' || /\srel\s*=\s*["']?(?:stylesheet|modulepreload)\b/i.test(m[0]))) loads.push(p);
    }
    for (const m of html.matchAll(/<a\b[^>]*?\shref\s*=\s*["']([^"']*)["']/gi)) check(f, m[1], 'link');
    // Inline module scripts import too.
    for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
      for (const r of moduleRefs(m[1])) { const p = check(f, r, 'import'); if (p) loads.push(p); }
    }
    graph.set(f, loads);
  } else if (f.endsWith('.js') || f.endsWith('.mjs')) {
    const loads = [];
    for (const r of moduleRefs(read(f))) { const p = check(f, r, 'import'); if (p) loads.push(p); }
    graph.set(f, loads);
  } else if (f.endsWith('.css')) {
    const loads = [];
    for (const m of read(f).matchAll(/@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?|url\(\s*["']?([^"')]+)["']?\s*\)/g)) {
      const p = check(f, m[1] || m[2], m[1] ? '@import' : 'url()');
      if (p && m[1]) loads.push(p);
    }
    graph.set(f, loads);
  } else if (f.endsWith('.webmanifest')) {
    let man;
    try { man = JSON.parse(read(f)); } catch (e) { problems.push(`${rel(f)}: not valid JSON (${e.message})`); continue; }
    for (const key of ['start_url', 'scope']) if (man[key]) check(f, man[key], key);
    for (const list of ['icons', 'screenshots']) for (const i of man[list] || []) check(f, i.src, list.slice(0, -1));
    for (const s of man.shortcuts || []) check(f, s.url, 'shortcut');
  }
}

// 2. Offline: a static app's precache list (an array of path strings in sw.js) against the modules
//    its page loads. Built apps (voxel-world, logic-lab) read their asset names from the built page
//    at install time instead; their lists only name the fixed files, which part 1 checks.
for (const sw of files.filter((f) => f.endsWith('/sw.js'))) {
  const dir = dirname(sw);
  const src = read(sw);
  const lists = [...src.matchAll(/(?:const|let|var)\s+\w+\s*=\s*\[([^\]]*)\]/g)]
    .map((m) => m[1])
    .filter((body) => /^\s*(?:["'][^"']*["']\s*,?\s*)+$/.test(body));
  const cached = new Set();
  for (const body of lists) {
    for (const [, ref] of body.matchAll(/["']([^"']*)["']/g)) {
      const p = check(sw, ref, 'precache entry');
      if (p) cached.add(p);
    }
  }
  const page = join(dir, 'index.html');
  if (!cached.size || !existsSync(page) || existsSync(join(dir, 'assets'))) continue;
  const seen = new Set();
  const visit = (f) => {
    if (seen.has(f)) return;
    seen.add(f);
    for (const g of graph.get(f) || []) visit(g);
  };
  visit(page);
  for (const f of [...seen].sort()) {
    if (!cached.has(f)) {
      problems.push(`${rel(sw)}: ${posix.normalize(relative(dir, f))} loads with the page but is not precached, so ${rel(dir)}/ does not start offline after a first visit`);
    }
  }
}

if (problems.length) {
  console.error(`Site check found ${problems.length} problem(s):\n` + problems.map((p) => `  - ${p}`).join('\n'));
  console.error('\nThe folders an app publishes are listed in scripts/build-site.sh; the files it keeps for offline use, in its sw.js.');
  process.exit(1);
}
console.log(`Site check: ${files.length} files, every reference resolves and every static app's page loads only precached files.`);
