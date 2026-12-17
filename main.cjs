'use strict';
// SPDX-License-Identifier: MIT
// Fastest Nested JSON Flattener to Dotted CSV — make.fun entry.
//
// Design (winner-method for this metric format: least CPU wins, Node
// startup included, so every phase is kept as small as possible):
// - main.ts is a 19-byte trampoline into this CommonJS file, skipping
//   the ESM loader and type-stripping cost for the real program.
// - V8's optimizing tiers are switched off before anything else runs:
//   this is a short-lived batch job, and paying Maglev/TurboFan compile
//   CPU never pays back inside one run.
// - One JSON.parse, then a trie walk: each distinct key path is a trie
//   node built once, caching its full dotted column name and column
//   index, so later rows never rebuild path strings. A name map merges
//   a dotted key ({"a.b":1}) with the same nested path ({"a":{"b":2}})
//   into one column; null-prototype maps keep __proto__/constructor
//   keys safe.
// - Cells are converted during the walk (strings as-is, numbers via
//   string coercion, arrays via JSON.stringify), quoting only fields
//   that hold a comma, quote, LF or CR.
// - Emission is density-aware: sparse rows (the wide-table case) are
//   insertion-sorted by final column position and written as comma
//   runs; dense rows use a filled array join. Crossover measured at
//   roughly a quarter of the columns filled.
require('v8').setFlagsFromString('--no-opt');
const fs = require('fs');
const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
let name = '';
for (const f of fs.readdirSync(inDir)) if (f.endsWith('.in')) name = f;
const rowsIn = JSON.parse(fs.readFileSync(inDir + '/' + name, 'utf8'));

const cols = [];                       // provisional index -> column name
const colOfName = Object.create(null); // column name -> provisional index
const root = { kids: Object.create(null), col: -1, path: '' };
const rows = new Array(rowsIn.length);

function walk(obj, node, pairs) {
  const kids = node.kids;
  for (const k in obj) {
    let child = kids[k];
    if (child === undefined) {
      child = kids[k] = {
        kids: Object.create(null),
        col: -1,
        path: node.path === '' ? k : node.path + '.' + k,
      };
    }
    const v = obj[k];
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      walk(v, child, pairs);
      continue;
    }
    if (child.col < 0) {
      let c = colOfName[child.path];
      if (c === undefined) {
        c = cols.length;
        colOfName[child.path] = c;
        cols.push(child.path);
      }
      child.col = c;
    }
    const t = typeof v;
    let s;
    if (t === 'string') {
      s = v.indexOf(',') >= 0 || v.indexOf('"') >= 0 ||
        v.indexOf('\n') >= 0 || v.indexOf('\r') >= 0
        ? '"' + v.replaceAll('"', '""') + '"' : v;
    } else if (t === 'number') {
      s = '' + v;
    } else if (t === 'boolean') {
      s = v ? 'true' : 'false';
    } else if (v === null) {
      s = '';
    } else { // array: JSON.stringify text; only , and " can force quoting
      const j = JSON.stringify(v);
      s = j.indexOf(',') >= 0 || j.indexOf('"') >= 0
        ? '"' + j.replaceAll('"', '""') + '"' : j;
    }
    pairs.push(child.col, s);
  }
}

for (let i = 0; i < rowsIn.length; i++) {
  const pairs = [];
  walk(rowsIn[i], root, pairs);
  rows[i] = pairs;
}

// Header order is JavaScript's default string sort (UTF-16 code units).
const sorted = cols.slice().sort();
const pos = new Int32Array(cols.length);
for (let i = 0; i < sorted.length; i++) pos[colOfName[sorted[i]]] = i;

const C = cols.length;
const COMMAS = ','.repeat(C);
const parts = new Array(rows.length + 1);
parts[0] = sorted
  .map((s) => (s.indexOf(',') >= 0 || s.indexOf('"') >= 0 ||
    s.indexOf('\n') >= 0 || s.indexOf('\r') >= 0
    ? '"' + s.replaceAll('"', '""') + '"' : s))
  .join(',');

for (let i = 0; i < rows.length; i++) {
  const pairs = rows[i];
  const n = pairs.length / 2;
  if (n * 4 >= C) { // dense row: filled array join
    const line = new Array(C).fill('');
    for (let j = 0; j < pairs.length; j += 2) line[pos[pairs[j]]] = pairs[j + 1];
    parts[i + 1] = line.join(',');
    continue;
  }
  // Sparse row: order pairs by final column position, emit comma runs.
  // Insertion sort in place for the common small row; packed numeric
  // keys (position * 2^20 + pair index) beyond that.
  let ordered = pairs;
  if (n <= 48) {
    for (let a = 1; a < n; a++) {
      const c = pairs[a * 2], v = pairs[a * 2 + 1], p = pos[c];
      let b = a - 1;
      while (b >= 0 && pos[pairs[b * 2]] > p) {
        pairs[(b + 1) * 2] = pairs[b * 2];
        pairs[(b + 1) * 2 + 1] = pairs[b * 2 + 1];
        b--;
      }
      pairs[(b + 1) * 2] = c;
      pairs[(b + 1) * 2 + 1] = v;
    }
  } else {
    const keys = new Array(n);
    for (let j = 0; j < n; j++) keys[j] = pos[pairs[j * 2]] * 1048576 + j;
    keys.sort((a, b) => a - b);
    ordered = new Array(pairs.length);
    for (let j = 0; j < n; j++) {
      const src = (keys[j] % 1048576) * 2;
      ordered[j * 2] = pairs[src];
      ordered[j * 2 + 1] = pairs[src + 1];
    }
  }
  let s = '', prev = -1;
  for (let j = 0; j < n; j++) {
    const p = pos[ordered[j * 2]];
    if (prev >= 0) s += ',';
    const gap = p - prev - 1;
    if (gap > 0) s += COMMAS.slice(0, gap);
    s += ordered[j * 2 + 1];
    prev = p;
  }
  const tail = C - 1 - prev;
  if (tail > 0) s += COMMAS.slice(0, tail);
  if (n === 0 && C > 0) s = COMMAS.slice(0, C - 1);
  parts[i + 1] = s;
}

const outPath = outDir + '/' + name.slice(0, -3) + '.out';
try {
  fs.writeFileSync(outPath, parts.join('\n') + '\n');
} catch (e) {
  if (e.code !== 'ENOENT') throw e;
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(outPath, parts.join('\n') + '\n');
}
