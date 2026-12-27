// PERF.7 — static markup of a tree that holds next/dynamic components
// (components/landing-page/lazy.jsx). The first render only starts their
// loads; once those settle, the second render has the real components in it.
// An `ssr: false` one loads only in a jsdom environment, as in a browser.
// Under vitest `next/dynamic` is not the App Router implementation, so these
// tests prove nothing about production server rendering. A wrapper that never
// settles renders nothing, so a `not.toContain` check would pass vacuously:
// pair every absence check with a positive one.
// Not a test file (vitest collects *.test.js only).
import { renderToStaticMarkup } from 'react-dom/server'
import { vi } from 'vitest'

export async function settledMarkup(element) {
  renderToStaticMarkup(element)
  await vi.dynamicImportSettled()
  return renderToStaticMarkup(element)
}
