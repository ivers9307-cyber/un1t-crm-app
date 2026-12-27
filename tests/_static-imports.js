// Every specifier a module imports statically, read from its source text. A
// dynamic import() is not matched: only static imports weigh on a page's
// first load. Not a test file (vitest collects *.test.js only).
export function staticImportsOf(source) {
  return [...source.matchAll(/^import\s[^'"]*['"]([^'"]+)['"]/gm)].map((m) => m[1])
}
