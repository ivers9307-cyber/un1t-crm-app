// LOOK.2: the look of a page nobody is signed in on (sign-in, PIN, connecting
// an app), taken from the web address. The organisation comes from the same
// per-host resolver as the logo and the site name (host-brand.js), so a CRM
// address with no organisation of its own is the classic look.
import { createServerClient } from './supabase'
import { resolveHostBrand } from './host-brand'
import { DEFAULT_LOOK, resolveLook } from './staff-look'

/**
 * Never throws: an unknown host or a failed read is the classic look.
 *
 * @param {{ host?: string|null, db?: object|null }} [opts]  host: the raw `Host` header
 * @returns {Promise<'classic'|'green'>}
 */
export async function lookForHost({ host = '', db = null } = {}) {
  try {
    const client = db || createServerClient()
    const { orgId } = await resolveHostBrand({ host, db: client })
    if (!orgId) return DEFAULT_LOOK
    const { data, error } = await client.from('organizations').select('staff_look').eq('id', orgId).maybeSingle()
    return error ? DEFAULT_LOOK : resolveLook({ organization: data?.staff_look })
  } catch {
    return DEFAULT_LOOK
  }
}
