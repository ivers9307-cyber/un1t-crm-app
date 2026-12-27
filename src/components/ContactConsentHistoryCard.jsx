'use client'

// CONSENT.3 — Consent history table at the bottom of the contact
// profile. Append-only audit feed of every opt-in / opt-out event
// for the contact, sourced from the consent_log table (mig 005).
//
// Default collapsed because it's not needed daily. When expanded,
// lazy-loads the rows so the contact page's initial render isn't
// paying for it. Once loaded, stays in memory for the session.

import { useState, useCallback } from 'react'
import { ChevronDown, ChevronRight, ArrowDown, ArrowUp, Download } from 'lucide-react'
import { Button, Card, Loading, Tag } from '@/components/ui'
import { Notice, TOUCH } from '@/components/contact/profile-ui'

// Every `source` string a live consent_log row actually carries, as of the
// GAPS-P6 audit. An unmapped source falls back to the raw slug (fmtSource) —
// readable, but a compliance officer should not have to decode
// `leadcap1_scope_correction` on their own, so the known set is spelled out.
const SOURCE_LABELS = {
  preference_centre:        { label: 'Customer self-service',     tone: 'neutral' },
  admin_panel:              { label: 'Admin panel',               tone: 'apricot' },
  auto_classpass:           { label: 'Auto (ClassPass)',          tone: 'plum' },
  auto_classpass_backfill:  { label: 'Auto (ClassPass backfill)', tone: 'plum' },
  un1t_online_sync:         { label: 'un1t.online sync',          tone: 'plum' },
  glofox_sync:              { label: 'Glofox sync',               tone: 'plum' },
  // `one_click_unsubscribe` is the slug the unsubscribe route actually writes
  // (src/app/api/unsubscribe/[token]/route.js). A transposed
  // `unsubscribe_one_click` sat here too until GAPS-P7.2 — a label for a value
  // nothing has ever written, which read as evidence that the value exists.
  one_click_unsubscribe:    { label: 'One-click unsubscribe',     tone: 'neutral' },
  // CONSENT.4 — public-form soft opt-in / explicit opt-out captured
  // alongside a booking or event registration submission.
  booking_form:             { label: 'Booking form',              tone: 'mint' },
  event_form:               { label: 'Event registration form',   tone: 'mint' },
  waitlist_form:            { label: 'Waitlist form',             tone: 'mint' },
  host_mailing_list:        { label: 'Host mailing list',         tone: 'mint' },
  // CONSENT.5 — operator-driven CSV import migrating consent from
  // an external platform (Mailchimp / Klaviyo / etc).
  bulk_import:              { label: 'Bulk import',               tone: 'apricot' },
  // WhatsApp: an inbound STOP/START keyword, Meta's own in-app marketing
  // preference control, and the Flow booking form's consent tick.
  whatsapp_keyword:         { label: 'WhatsApp STOP/START',       tone: 'neutral' },
  meta_user_preferences:    { label: 'Meta in-app preference',    tone: 'neutral' },
  whatsapp_flow:            { label: 'WhatsApp Flow',             tone: 'mint' },
  // Postmark-side signals: the recipient told the ESP, not us.
  postmark_one_click_unsubscribe: { label: 'One-click unsubscribe (Postmark)', tone: 'neutral' },
  postmark_unsubscribe_sync: { label: 'Unsubscribed (found by daily check)', tone: 'neutral' },
  postmark_hard_bounce:     { label: 'Hard bounce (Postmark)',    tone: 'neutral' },
  postmark_spam_complaint:  { label: 'Spam complaint (Postmark)', tone: 'neutral' },
  postmark_suppression_backfill: { label: 'Postmark suppression backfill', tone: 'neutral' },
  // An administrative correction, not a decision the customer made — mig 488
  // deliberately excludes it when deciding whether someone withdrew consent.
  leadcap1_scope_correction: { label: 'Scope correction (admin)', tone: 'apricot' },
}

const CHANNEL_LABELS = {
  email_marketing:         'Email · marketing',
  email_administrative:    'Email · transactional',
  sms_marketing:           'SMS · marketing',
  sms_administrative:      'SMS · transactional',
  whatsapp_marketing:      'WhatsApp · marketing',
  whatsapp_administrative: 'WhatsApp · transactional',
}

// Sources where the person themselves acted — the "By" column says
// "customer" rather than "system" for these.
const CUSTOMER_SOURCES = new Set([
  'preference_centre', 'one_click_unsubscribe',
  'postmark_one_click_unsubscribe', 'whatsapp_keyword', 'meta_user_preferences',
  'booking_form', 'event_form', 'waitlist_form', 'host_mailing_list', 'whatsapp_flow',
])

function fmtSource(s) {
  return SOURCE_LABELS[s] || { label: s || 'unknown', tone: 'neutral' }
}
function fmtChannel(c) { return CHANNEL_LABELS[c] || c }
function fmtDate(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  return d.toLocaleString('en-IE', {
    year: 'numeric', month: 'short', day: '2-digit',
    hour: '2-digit', minute: '2-digit',
  })
}

export default function ContactConsentHistoryCard({ contactId }) {
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [loading, setLoading] = useState(false)
  const [rows, setRows] = useState([])
  const [truncated, setTruncated] = useState(false)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    if (loaded || loading) return
    setLoading(true)
    setError(null)
    try {
      const r = await fetch(`/api/contacts/${contactId}/consent-log`)
      const j = await r.json()
      if (!r.ok || !j.success) {
        setError(j.error || `HTTP ${r.status}`)
      } else {
        setRows(j.rows || [])
        setTruncated(!!j.truncated)
        setLoaded(true)
      }
    } catch (e) {
      setError(e?.message || 'Network error')
    } finally {
      setLoading(false)
    }
  }, [contactId, loaded, loading])

  function toggle() {
    const next = !open
    setOpen(next)
    if (next) load()
  }

  return (
    <Card padding="none">
      <div className="flex w-full flex-wrap items-center justify-between gap-x-2 pr-4">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          className="flex min-h-[44px] flex-1 items-center gap-2 p-4 text-left"
        >
          {open
            ? <ChevronDown size={16} className="shrink-0 text-un1t-subtle" aria-hidden="true" />
            : <ChevronRight size={16} className="shrink-0 text-un1t-subtle" aria-hidden="true" />}
          <h3 className="text-sm font-semibold text-un1t-text green:text-lg green:font-bold green:leading-tight">
            Consent history
          </h3>
          {loaded && (
            <span className="ml-1 text-sm tabular-nums text-un1t-subtle">
              {rows.length}{truncated ? '+' : ''} event{rows.length === 1 ? '' : 's'}
            </span>
          )}
        </button>
        {/* GAPS-P6 — the subject-access-request download. A plain <a> with
            `download`, deliberately NOT <Link> and not a fetch: this points at
            an /api route that answers with a text/csv attachment, so the
            client router has nothing to render and would only get in the way,
            while the browser streams it straight to disk with the session
            cookie attached. Always available — answering a SAR must not
            require expanding a collapsed card first. */}
        <Button
          as="a"
          variant="secondary"
          size="sm"
          icon={Download}
          href={`/api/contacts/${contactId}/consent-log?format=csv`}
          download
          className={`max-sm:mb-3 max-sm:ml-4 ${TOUCH}`}
          title="Download this contact's full consent history as CSV (subject-access request)"
        >
          Export CSV
        </Button>
      </div>

      {open && (
        <div className="px-4 pb-4 border-t border-un1t-border">
          {loading && (
            <div className="py-3"><Loading size="sm" inline label="Loading the consent history…" /></div>
          )}

          {!loading && error && (
            <Notice className="my-3">{error}</Notice>
          )}

          {!loading && loaded && rows.length === 0 && (
            <p className="py-3 text-sm text-un1t-subtle">
              No consent events on file.
            </p>
          )}

          {!loading && loaded && rows.length > 0 && (
            <>
              <div className="overflow-x-auto pt-3">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-un1t-subtle border-un1t-border">
                      <th className="py-2 pr-3 font-medium">When</th>
                      <th className="py-2 pr-3 font-medium">Action</th>
                      <th className="py-2 pr-3 font-medium">Channel</th>
                      <th className="py-2 pr-3 font-medium">Source</th>
                      <th className="py-2 pr-3 font-medium">Location</th>
                      <th className="py-2 pr-3 font-medium">By</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const { label: srcLabel, tone } = fmtSource(r.source)
                      const ActionIcon = r.action === 'opt_in' ? ArrowUp : ArrowDown
                      const actionCls = r.action === 'opt_in' ? 'text-tone-mint-ink' : 'text-tone-rose-ink'
                      return (
                        <tr key={r.id} className="border-b border-un1t-border last:border-0">
                          <td className="py-2 pr-3 text-un1t-subtle tabular-nums whitespace-nowrap">
                            {fmtDate(r.created_at)}
                          </td>
                          <td className="py-2 pr-3">
                            <span className={`inline-flex items-center gap-1 ${actionCls} font-medium`}>
                              <ActionIcon size={14} aria-hidden="true" />
                              {r.action === 'opt_in' ? 'Opt-in' : 'Opt-out'}
                            </span>
                          </td>
                          <td className="py-2 pr-3 text-un1t-text">{fmtChannel(r.channel)}</td>
                          <td className="py-2 pr-3">
                            <Tag tone={tone}>{srcLabel}</Tag>
                          </td>
                          <td className="py-2 pr-3 text-un1t-subtle">
                            {r.location_name || <span className="text-un1t-subtle">—</span>}
                          </td>
                          <td className="py-2 pr-3 text-un1t-subtle">
                            {r.performed_by_name || (
                              <span className="text-un1t-subtle">
                                {CUSTOMER_SOURCES.has(r.source) ? 'customer' : 'system'}
                              </span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              {/* CONSENT-COPY.1 — this used to tell the operator to query
                  consent_log directly, which was the only answer before GAPS-P6
                  shipped the export. It is now wrong advice on the page that
                  answers subject-access requests: the person reading it has a
                  button two inches away that returns the whole history,
                  uncapped, and does not have database access anyway. */}
              {truncated && (
                <p className="mt-2 text-sm text-tone-apricot-ink">
                  Showing the most recent 500 events. Use <b>Export CSV</b> above for this
                  contact&apos;s complete history.
                </p>
              )}
            </>
          )}
        </div>
      )}
    </Card>
  )
}
