// TVDATE.1 — the public URL of a file in the tv-content bucket. Its own file,
// not in tv-schedule.js, because that one is type-checked (`// @ts-check`, no
// node types) and this reads process.env. The env read is the public feed's
// original: no fallback, so an unset URL shows as "undefined" and fails loud.

/**
 * @param {string} path
 * @returns {string}
 */
export function tvContentPublicUrl(path) {
  return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/tv-content/${path}`
}
