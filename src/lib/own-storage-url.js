// Is this address a public object in this project's own Storage?
//
// Its own small module so a client component can ask without pulling in the
// share-card renderer (src/lib/event-share-image.js re-exports it).
export function ownStorageUrl(url) {
  try {
    const own = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || '')
    const u = new URL(String(url || ''))
    return u.protocol === 'https:' && u.origin === own.origin && u.pathname.startsWith('/storage/v1/object/public/')
  } catch {
    return false
  }
}
