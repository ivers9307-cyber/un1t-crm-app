// PERF.7 — static markup of a tree that holds next/dynamic components
// (components/landing-page/lazy.jsx). The first render only starts their
// loads; once those settle, the second render has the real components in it.
// An `ssr: false` one loads only in a jsdom environment, as in a browser.
// Not a test file (vitest collects *.test.js only).
import { renderToStaticMarkup } from 'react-dom/server'
import { vi } from 'vitest'

export async function settledMarkup(element) {
  renderToStaticMarkup(element)
  await vi.dynamicImportSettled()
  return renderToStaticMarkup(element)
}
