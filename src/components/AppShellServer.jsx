import { headers } from 'next/headers'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { listPublicPageSlugs, publicOrgIdForHost } from '@/lib/public-pages-edge'
import { readPersonalLook, resolveLook } from '@/lib/staff-look'
import { isSetupLocked } from '@/lib/my-setup'
import AppShell from './AppShell'

export default async function AppShellServer({ children }) {
  const user = await getCurrentUser()
  // HOST-PORTAL.5 — a linked staff-host holds BOTH a profiles row (staff) and
  // a host_users row (host access to a host in their org, via the admin
  // link-staff action). Resolve it once here so the CRM sidebar can offer a
  // "Host portal" jump-link for that one login. A single lookup by auth id.
  let isLinkedHost = false
  // LOOK.1: the person's own look wins over their organisation's.
  let look = resolveLook()
  let setupLocked = false
  if (user?.id) {
    const db = createServerClient()
    const [{ data }, personal, locked] = await Promise.all([
      db.from('host_users').select('auth_user_id').eq('auth_user_id', user.id).maybeSingle(),
      readPersonalLook(db, user.id),
      isSetupLocked(db, user),
    ])
    isLinkedHost = !!data
    setupLocked = locked
    look = resolveLook({ personal, organization: user.activeOrganization?.staff_look })
  }
  // PAGES.1 — the proxy stamps x-public-page: 1 on a request it admitted as a
  // landing_pages row (and deletes any copy a client sent), so the client shell
  // renders that page bare instead of bouncing the visitor to /login.
  const requestHeaders = await headers()
  const isPublicPage = requestHeaders.get('x-public-page') === '1'
  // The header is read once per document; a soft navigation keeps the old
  // one. The host organisation's page slugs (cached 60 s per org, the
  // in-code fallback on a failed read) let AppShell admit a page by its
  // first segment after a client hop too. Never blocks the shell.
  let publicPageSlugs = []
  try {
    publicPageSlugs = await listPublicPageSlugs(await publicOrgIdForHost(requestHeaders.get('host')))
  } catch {
    publicPageSlugs = []
  }
  return <AppShell user={user} isLinkedHost={isLinkedHost} isPublicPage={isPublicPage} publicPageSlugs={publicPageSlugs} setupLocked={setupLocked} look={look}>{children}</AppShell>
}
