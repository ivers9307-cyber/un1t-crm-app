// APPLOOK.2: a banner above the tabs fills the space under the status bar, so
// the header below it must not add that space again. Pure half; the hooks are
// in components/TopInset.jsx.

/** The banners on show, after one of them says whether it is. */
export function withBanner(shown, id, on) {
  if (shown.includes(id) === Boolean(on)) return shown
  return on ? [...shown, id] : shown.filter((b) => b !== id)
}

/** The space a header leaves at its top. */
export function topInset(insetTop, shown) {
  return shown.length ? 0 : insetTop
}
