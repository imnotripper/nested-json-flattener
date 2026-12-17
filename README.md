[![make.fun · u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)
[![rank](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/imnotripper/nested-json-flattener/rank.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)
[![reward](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/imnotripper/nested-json-flattener/reward.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)

# Fastest Nested JSON Flattener to Dotted CSV

Entry for the [make.fun bounty](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce):
flatten a JSON array of objects into a deterministic dotted-column CSV
table, least CPU time wins. `main.ts` is a 19-byte trampoline into
`main.cjs`; the program reads the one `/input/<id>.in` file and writes
`/output/<id>.out` (honouring `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR`).

Design choices, each measured against the kit's practice case
(~0.8 MB, ~1,000 rows, ~900 columns):

- **Startup first.** The trampoline skips the ESM loader and
  type-stripping for the real program, and V8's optimizing tiers are
  switched off up front — a short-lived batch job never earns back the
  Maglev/TurboFan compile CPU.
- **Trie-interned paths.** Each distinct key path is a trie node built
  once, caching its full dotted column name and column index, so later
  rows never rebuild path strings. A name map merges a dotted key
  (`{"a.b":1}`) with the same nested path (`{"a":{"b":2}}`) into one
  column; null-prototype maps keep `__proto__` / `constructor` keys safe.
- **Cells converted during the walk.** Strings as-is, numbers by string
  coercion (the `JSON.stringify` form), arrays as compact JSON text,
  null/missing as empty; quoting only where a comma, quote, LF or CR
  forces it.
- **Density-aware emission.** Sparse rows are insertion-sorted by final
  column position and written as comma runs; dense rows use a filled
  array join. The crossover was measured at roughly a quarter of the
  columns filled — on the practice case sparse emission is about 3x
  faster than a dense join.

Verified locally: all five kit examples byte-exact, plus 60 randomized
fuzz cases against an independent reference implementation (dotted
keys, `__proto__`, unicode/emoji keys, arrays of objects, empty rows).
Node standard library only, no dependencies.

Run it the way the grader does:

```sh
MAKEFUN_INPUT_DIR=/input MAKEFUN_OUTPUT_DIR=/output node main.ts
```
