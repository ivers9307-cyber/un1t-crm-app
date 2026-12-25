// APIKEYS.2 — settings sub-page for per-org API key management.
// Organisation admins only (C18 ORGROLE.1); keys are scoped to the caller's
// active organization, which they must administer.

import { createServerClient } from '@/lib/supabase'
import { getCurrentUser } from '@/lib/auth'
import { activeOrganizationId, isOrgAdmin } from '@/lib/org-admin'
import { redirect } from 'next/navigation'
import LoadProblem from '@/components/LoadProblem'
import SettingsPage from '@/components/settings/SettingsPage'
import { logError } from '@/lib/log'
import ApiKeysSettings from '@/components/settings/ApiKeysSettings'

export const dynamic = 'force-dynamic'

export default async function ApiKeysPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  // An admin of the active organisation — the management API's gate.
  const orgId = activeOrganizationId(user)
  if (!isOrgAdmin(user, orgId)) redirect('/settings')

  let keys = []
  let unread = false
  if (orgId) {
    const db = createServerClient()
    const { data, error } = await db
      .from('api_keys')
      .select('id, name, key_prefix, created_at, last_used_at, revoked_at')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false })
    // Never render "no keys" off a failed read: the page says it could not load.
    unread = !!error
    if (error) logError('settings-api-keys', 'keys unreadable', { orgId, code: error.code ?? null })
    keys = data || []
  }

  return (
    <SettingsPage
      title="API keys"
      context={(
        <>
          Programmatic access for integrations, scoped to{' '}
          <span className="font-medium text-un1t-text">{user.activeOrganization?.name || 'this organization'}</span>.
        </>
      )}
    >
      {unread ? (
        <LoadProblem title="The API keys could not be loaded." />
      ) : orgId ? (
        <ApiKeysSettings initialKeys={keys} />
      ) : (
        <p className="text-sm text-un1t-subtle">
          No active organization for your session. Switch to a location that belongs to an organization to manage its API keys.
        </p>
      )}
    </SettingsPage>
  )
}
