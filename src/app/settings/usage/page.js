// SAAS4-M3 — /settings/usage: org-level month-to-date usage + the two
// optional hard caps (SaaS machinery plan §3; decisions settled
// 2026-07-19: allowance = soft band via the plans/wallets track; only
// these operator-set hard caps interrupt service).
//
// Data: live cap-relevant numbers (AI spend, email sends — mig 421
// RPCs) + nightly rollup totals per meter and per location. The
// rollup rows refresh at 02:40 UTC, so the per-location split can lag
// a day; the cap numbers are always live.
//
// Auth (C18 ORGROLE.1, Richard 1 Oct 2026): an organisation admin of the
// active org (master or an org_admin grant) for the view and the caps form
// alike, the /api/settings/org-usage rule. It used to be ADMIN_ROLES +
// `settings` to view and owner/master at the active studio to edit.

import { createServerClient } from '@/lib/supabase'
import { getCurrentUser } from '@/lib/auth'
import { isActiveOrgAdmin } from '@/lib/org-admin'
import { getOrgUsageSummary } from '@/lib/usage-summary'
import { redirect } from 'next/navigation'
import { Stat } from '@/components/ui'
import FormSection from '@/components/FormSection'
import NoteStrip from '@/components/NoteStrip'
import LoadProblem from '@/components/LoadProblem'
import RecordTable from '@/components/requests/RecordTable'
import SettingsPage from '@/components/settings/SettingsPage'
import UsageCapsForm from '@/components/settings/UsageCapsForm'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const METER_LABELS = {
  anthropic_tokens: 'AI tokens',
  email_send: 'Emails sent',
  sms_send: 'SMS sent',
  wa_template_send: 'WhatsApp templates',
}

function fmtQty(meter, m) {
  if (!m) return '—'
  return Number(m.quantity).toLocaleString()
}

export default async function UsageSettingsPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!isActiveOrgAdmin(user)) redirect('/settings')

  const orgId = user.activeOrganization?.id
  if (!orgId) redirect('/settings')

  const db = createServerClient()
  const summary = await getOrgUsageSummary(db, orgId)
  // The page's own gate is the caps PUT's rule, so whoever sees it may edit.
  const canEditCaps = true

  const aiCap = summary.caps.ai_hard_cap_cents
  const emailCap = summary.caps.email_hard_cap_sends

  const { unread } = summary
  const locations = Object.entries(summary.by_location)
  const columns = [
    { key: 'name', header: 'Location', lead: true, render: ([, loc]) => loc.name },
    ...Object.entries(METER_LABELS).map(([meter, label]) => ({
      key: meter, header: label, align: 'right', render: ([, loc]) => fmtQty(meter, loc.meters[meter]),
    })),
  ]
  const capHint = (failed, cap, words) => (
    <>
      {failed && 'This figure could not be read. '}
      {unread.caps ? 'The cap could not be read. ' : cap && `Cap: ${cap}. `}
      {words}
    </>
  )

  return (
    <SettingsPage
      title="Usage & caps"
      context={`${user.activeOrganization?.name} · month starting ${summary.month_start}. Cap numbers are live; the per-location split refreshes nightly.`}
    >
      <div className="space-y-6">
        {/* Live cap-relevant headline numbers */}
        <div className="grid grid-cols-1 gap-x-8 gap-y-5 sm:grid-cols-2">
          <Stat
            label="AI spend (billable, est.)"
            value={unread.ai_spend ? null : `$${(summary.live.ai_spend_cents / 100).toFixed(2)}`}
            hint={capHint(unread.ai_spend, aiCap != null && `$${(aiCap / 100).toFixed(2)}`, 'Customer-facing Mia only. At the cap, Mia pauses with a human handoff.')}
          />
          <Stat
            label="Emails sent"
            value={unread.email_sends ? null : summary.live.email_sends.toLocaleString()}
            hint={capHint(unread.email_sends, emailCap != null && emailCap.toLocaleString(), 'All sent email. At the cap, new campaigns are refused; sequences and reminders keep working.')}
          />
        </div>

        {/* Month-to-date meters (nightly rollups) */}
        <FormSection title="Month to date, all meters">
          {unread.rollups ? (
            <NoteStrip>The nightly totals could not be read, so they and the split by location are not shown. Reload the page to try again.</NoteStrip>
          ) : (
            <div className="grid grid-cols-1 gap-x-6 gap-y-4 min-[420px]:grid-cols-2 lg:grid-cols-4">
              {Object.entries(METER_LABELS).map(([meter, label]) => (
                <Stat key={meter} label={label} value={summary.meters[meter] ? fmtQty(meter, summary.meters[meter]) : '—'} />
              ))}
            </div>
          )}
        </FormSection>

        {/* Per-location split */}
        {!unread.rollups && locations.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-base font-semibold text-un1t-text green:text-lg green:font-bold">By location</h2>
            <RecordTable columns={columns} rows={locations} rowKey={([id]) => id} />
          </section>
        )}

        {/* Hard caps. A form filled from settings that were not read would show
            every cap as blank, and saving it would take them all off. */}
        {unread.caps ? (
          <LoadProblem
            title="The caps could not be loaded"
            description="They are still in force. They are not shown here, so that saving a blank form cannot take them off."
          />
        ) : (
          <UsageCapsForm
            organizationId={orgId}
            canEdit={canEditCaps}
            initialAiCapCents={aiCap}
            initialEmailCapSends={emailCap}
            initialOpsEmails={summary.caps.ops_alert_emails}
            initialVoice={summary.voice}
            initialVoiceReplies={summary.voiceReplies}
          />
        )}
      </div>
    </SettingsPage>
  )
}
