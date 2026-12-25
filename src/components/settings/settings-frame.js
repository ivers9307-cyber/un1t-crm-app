// Pure helpers for the settings frame, safe in a client component.

export const groupHref = (id) => `/settings?group=${id}`

/** The group an address sits in: its own, else its nearest parent's. Null when none. */
export function groupForPath(paths, pathname) {
  let path = pathname || ''
  while (path.length > '/settings'.length) {
    if (Object.hasOwn(paths, path)) return paths[path]
    path = path.slice(0, path.lastIndexOf('/'))
  }
  return null
}

/** The landing page editor shows a live preview beside its form, so it takes the whole width. */
export const isFullWidth = (pathname) => /^\/settings\/landing-page\/[^/]+/.test(pathname || '')
