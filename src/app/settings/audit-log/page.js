// /settings/audit-log — Master-only browser for the unified audit log.
//
// ADMIN.2h Task 1 — moved out of /admin (was /admin/audit-log). Gate
// (below) was already standalone page-level master-only, unaffected
// by the move; the write/read API stays at /api/admin/audit-log
// (not moved — API routes aren't part of this dissolution).
//
// AUDIT-EXPAND.1: previously a viewer for assignment_change_log
// only; now backed by the audit_events table which spans auth,
// business, mutation, and assignment events. Filters at the top of
// the page slice by Category / Action / Actor / Affected user /
// Location / date range — all in one view.
//
// Server component: fetches the dropdown source data (active staff for
// the actor / target filters, locations for the location filter) so the
// client table doesn't have to do a second round-trip. The actual
// log read goes through /api/admin/audit-log so the same backend
// powers an eventual programmatic export.

import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import SettingsPage from '@/components/settings/SettingsPage'
import AuditLogTable from '@/components/AuditLogTable'

export const dynamic = 'force-dynamic'

export default async function AdminAuditLogPage() {
  // STUDIO-GROUP.1 — page-level master gate. /admin layout relaxed
  // so non-master users with Studio Management child permissions
  // can pass; audit log stays master-only at the page level.
  const user = await getCurrentUser()
  if (!user || user.profileRole !== 'master') redirect('/')

  const db = createServerClient()

  // Filter source data — small enough to load whole-cloth.
  const [staffRes, locsRes] = await Promise.all([
    db.from('profiles').select('id, full_name, email, role').eq('active', true).order('full_name'),
    db.from('locations').select('id, name').eq('active', true).eq('is_host_anchor', false).order('name'),
  ])

  return (
    <SettingsPage
      wide
      title="Audit log"
      context={(
        <span className="block max-w-prose">
          Unified record of authentication events, high-value business
          actions, and assignment / role changes across the platform.
          Append-only: entries are never edited or deleted. Filter at the
          top to narrow by category, actor, target, location, or date; click
          any row to expand the full event payload. CSV export available for
          compliance and external review.
        </span>
      )}
    >
      {/* null: the names behind a filter could not be read, which the filter says. */}
      <AuditLogTable
        staff={staffRes.error ? null : staffRes.data || []}
        locations={locsRes.error ? null : locsRes.data || []}
      />
    </SettingsPage>
  )
}
