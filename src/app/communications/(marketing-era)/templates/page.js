// /communications/templates — combined email + WhatsApp templates.
//
// Single page with a channel filter at the top. Email and WhatsApp
// templates have very different shapes (HTML/JSON vs Meta-approved
// template+variables) so each channel keeps its own editor, at
// /communications/templates/email/* and /communications/templates/
// whatsapp/* — full-screen surfaces in the (editors) route group,
// outside this (hub) chrome.

import Link from 'next/link'
import { redirect } from 'next/navigation'
import { Mail, Plus } from 'lucide-react'
import { createServerClient } from '@/lib/supabase'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { canManageWaTemplatesAt } from '@/lib/wa-template-access'
import { viewerZoneOf } from '@/lib/display-zone'
import { formatRecordDay } from '@/lib/record-time'
import { logError } from '@/lib/log'
import { EmptyState, PageHeader, buttonClasses } from '@/components/ui'
import { chipClasses } from '@/components/field-classes'
import { LIST } from '@/components/requests/row-styles'
import LoadProblem from '@/components/LoadProblem'
import WhatsappTemplatesList from '@/components/WhatsappTemplatesList'

export const dynamic = 'force-dynamic'

export default async function TemplatesListPage(props) {
  const searchParams = await props.searchParams;
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  const canEmail = hasPermission(user, 'email')
  const canWhatsapp = hasPermission(user, 'whatsapp')
  if (!canEmail && !canWhatsapp) redirect('/communications')

  // Filter: 'all' | 'email' | 'whatsapp'. Default 'all' when both
  // perms present, else lock to the one available.
  const requested = searchParams?.channel
  const channel = canEmail && canWhatsapp
    ? (requested === 'email' || requested === 'whatsapp' ? requested : 'all')
    : (canEmail ? 'email' : 'whatsapp')

  const db = createServerClient()
  const locationId = user.activeLocation?.id
  // WATPLROLE.1 — creating, resubmitting and deleting a WhatsApp template
  // decide MANAGER_ROLES at the location (the routes' rule); this list is the
  // active studio's, so that is where it is judged. Nobody else is offered them.
  // GATES-3 (b) — the routes' one rule: MANAGER_ROLES AND `whatsapp` there.
  const canManageWaTemplates = canWhatsapp && canManageWaTemplatesAt(user, locationId)

  const [emailRes] = await Promise.all([
    canEmail && (channel === 'all' || channel === 'email')
      ? db.from('email_templates').select('id, name, subject, updated_at').eq('location_id', locationId).order('updated_at', { ascending: false })
      : Promise.resolve({ data: [] }),
  ])

  if (emailRes.error) logError('templates-page', 'email templates read failed', { message: emailRes.error.message })
  const showEmail = channel === 'all' || channel === 'email'

  const filters = [
    canEmail && canWhatsapp && { key: 'all', label: 'All' },
    canEmail && { key: 'email', label: 'Email' },
    canWhatsapp && { key: 'whatsapp', label: 'WhatsApp' },
  ].filter(Boolean)

  return (
    <div>
      <PageHeader title="Templates" context="Reusable email and WhatsApp content">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {filters.length > 1 && (
            <nav aria-label="Which templates to show" className="flex flex-wrap gap-2">
              {filters.map(f => (
                <Link
                  key={f.key}
                  href={`/communications/templates${f.key !== 'all' ? `?channel=${f.key}` : ''}`}
                  aria-current={channel === f.key ? 'page' : undefined}
                  className={chipClasses(channel === f.key)}
                >
                  {f.label}
                </Link>
              ))}
            </nav>
          )}
          <div className="flex flex-wrap gap-2 max-md:w-full max-md:[&>a]:min-h-[44px] max-md:[&>a]:flex-1">
            {canEmail && (
              <Link href="/communications/templates/email/new" className={buttonClasses()}>
                <Plus size={16} aria-hidden="true" /> New email
              </Link>
            )}
            {canManageWaTemplates && (
              <Link href="/communications/templates/whatsapp/new" className={buttonClasses({ variant: canEmail ? 'secondary' : 'primary' })}>
                <Plus size={16} aria-hidden="true" /> New WhatsApp
              </Link>
            )}
          </div>
        </div>
      </PageHeader>

      {canEmail && showEmail && (
        <section className="mb-8">
          {channel === 'all' && <h2 className="mb-2 text-lg font-bold text-un1t-text">Email</h2>}
          {emailRes.error ? (
            <LoadProblem title="The email templates could not be loaded" />
          ) : (emailRes.data?.length ?? 0) > 0 ? (
            <ul className={LIST}>
              {emailRes.data.map(t => (
                <li key={`e-${t.id}`}>
                  <Link
                    href={`/communications/templates/email/${t.id}`}
                    className="flex min-h-[44px] flex-wrap items-center justify-between gap-x-6 gap-y-1 py-3 hover:bg-un1t-surface"
                  >
                    <span className="min-w-0 max-w-full md:flex-1">
                      <span className="block break-words font-semibold text-un1t-text md:truncate">{t.name}</span>
                      <span className="block break-words text-sm text-un1t-subtle md:truncate">{t.subject || 'No subject'}</span>
                    </span>
                    {t.updated_at && <span className="shrink-0 text-sm text-un1t-subtle">Changed {formatRecordDay(t.updated_at, viewerZoneOf(user))}</span>}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            // EMPTYSTATES.1 — say what a template is for and where to start.
            <EmptyState
              icon={<Mail size={24} aria-hidden="true" />}
              title="Start your first email template"
              description="Design an email once with your studio's logo and colours, then start any campaign or automation email from it instead of a blank page."
              action={<Link href="/communications/templates/email/new" className={buttonClasses({ variant: 'secondary' })}>New email template</Link>}
            />
          )}
        </section>
      )}

      {(channel === 'all' || channel === 'whatsapp') && canWhatsapp && (
        <section>
          {channel === 'all' && <h2 className="mb-2 text-lg font-bold text-un1t-text">WhatsApp</h2>}
          <WhatsappTemplatesList locationId={locationId} canManage={canManageWaTemplates} />
        </section>
      )}
    </div>
  )
}
