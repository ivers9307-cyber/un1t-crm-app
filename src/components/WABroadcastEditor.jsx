'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Clock } from 'lucide-react'
import { Button } from '@/components/ui'
import NoteStrip from './NoteStrip'
import { useAsk } from './use-ask'
import { useOnce } from './communications/use-once'
import SendTabs from './communications/SendTabs'
import SendDetailHeader from './communications/SendDetailHeader'
import SendStatusPill from './communications/SendStatusPill'
import EditableSendTitle from './communications/EditableSendTitle'
import SendQuietHoursNotice from './communications/SendQuietHoursNotice'
import BroadcastActions from './wa-broadcast/BroadcastActions'
import { ResultsPanel, RecipientsTable } from './wa-broadcast/Results'
import DripPanel from './wa-broadcast/DripPanel'
import SetupForm from './wa-broadcast/SetupForm'
// COMMS-DETAIL-FIX.1 — every figure on this page is counted from
// whatsapp_broadcast_recipients. whatsapp_broadcasts.total_* is still written
// and still on disk; it is just no longer what an operator reads. See
// whatsapp-broadcast-stats.js for the measurements and the two traps.
import { notKnown, readAnswer, SAVE_NOT_KNOWN } from '@/lib/send-answer'
import { whatsappBroadcastDisplayStats } from '@/lib/whatsapp-broadcast-stats'

const nf = (n) => Number(n || 0).toLocaleString()
// The route's JSON, or a plain "not known" when no answer came back.
const answer = async (request, unknown) => (await readAnswer(request, unknown)).body
// News about the broadcast that is neither a problem nor a warning.
const NEWS = 'mb-4 space-y-2 rounded-lg bg-tone-plum p-3 text-sm text-tone-plum-ink'

export default function WABroadcastEditor({ broadcast, signoff = null, templates, locationId, locationTimeZone = null, userId, failedRecipients = [], stats = null, replies = null, dripProgress = null }) {
  const router = useRouter()
  const [ask, askDialog] = useAsk()
  const [once] = useOnce()
  const isSent = broadcast?.status === 'sent'
  const isCancelled = broadcast?.status === 'cancelled'
  const isTerminal = isSent || isCancelled   // finished (sent or cancelled) → read-only results, not the editor
  const isDripInFlight = broadcast?.delivery_mode === 'drip' && broadcast?.status === 'sending'
  // WA-SCHEDULE — scheduled stays editable (SMS idiom: un-schedule via the
  // same page); the cron promotes it at scheduled_at.
  const isScheduled = broadcast?.status === 'scheduled'

  const [name, setName] = useState(broadcast?.name || '')
  const [templateId, setTemplateId] = useState(broadcast?.template_id || '')
  const [variableMapping, setVariableMapping] = useState(broadcast?.variable_mapping || {})
  const [headerMediaUrl, setHeaderMediaUrl] = useState(broadcast?.header_media_url || '')
  const [audienceFilter, setAudienceFilter] = useState(
    broadcast?.audience_filter || { filters: [], logic: 'and' }
  )
  const [broadcastId, setBroadcastId] = useState(broadcast?.id || null)
  const [saving, setSaving] = useState(false)
  const [sending, setSending] = useState(false)
  const [pausing, setPausing] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  // WAORGNUMBER.4 (R7) — blast sign-off. `signoff` is set only while the
  // studio's window is open: { message, canSignOff, signedOff, contentKey }.
  const [signedOff, setSignedOff] = useState(Boolean(signoff?.signedOff))
  const [signingOff, setSigningOff] = useState(false)
  // Review of #2108, Minor 1 — set when a Save cleared the sign-off (the PUT
  // answers signoff_cleared: a manager changed signed content in the window).
  const [signoffCleared, setSignoffCleared] = useState(false)
  const needsSignoff = Boolean(signoff) && !signedOff && !signoff.canSignOff
  // The Sign off button: an org admin, inside the window, on an unsigned
  // draft or scheduled broadcast (the sign-off route accepts both).
  const canSignOffHere = Boolean(signoff?.canSignOff) && !signedOff && Boolean(broadcastId)
  const [error, setError] = useState(null)
  const [tab, setTab] = useState(isTerminal ? 'results' : 'setup')
  // Adjust drip pacing on a running drip (mig 328 / WA-DRIP-SIZE).
  const [editingDrip, setEditingDrip] = useState(false)
  const [savingDrip, setSavingDrip] = useState(false)
  const [scheduling, setScheduling] = useState(false)
  const [capInput, setCapInput] = useState(broadcast?.daily_cap || 500)
  const [tickInput, setTickInput] = useState(broadcast?.per_tick_max || '')


  // MCPWABROADCAST.2 — the send time the person asked for when the draft was
  // prepared with Claude (requested_send_at, mig 883). Nothing sends on it: the
  // button below is the ordinary signed-in schedule (PUT 'scheduled').
  const madeByClaude = broadcast?.created_via === 'mcp'
  const askedFor = broadcast?.requested_send_at ? new Date(broadcast.requested_send_at) : null
  const askedForLabel = askedFor
    ? askedFor.toLocaleString('en-IE', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: locationTimeZone || undefined })
    : null
  // Read once per render from the row, not from a ticking clock: a time that
  // passes while the page is open is refused by the route ("must be in the future").
  const [askedForIsAhead] = useState(() => Boolean(askedFor) && askedFor.getTime() > Date.now())
  const isDraft = (broadcast?.status || 'draft') === 'draft'
  const isDripDraft = isDraft && broadcast?.delivery_mode === 'drip'

  async function handleSave() {
    setSaving(true)
    setError(null)

    try {
      const payload = {
        name: name || 'Untitled Broadcast',
        template_id: templateId || null,
        variable_mapping: variableMapping,
        header_media_url: headerMediaUrl || null,
        audience_filter: audienceFilter,
        location_id: locationId,
        created_by: userId,
      }

      let result
      if (broadcastId) {
        result = await answer(fetch(`/api/whatsapp/broadcasts/${broadcastId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }), SAVE_NOT_KNOWN)
      } else {
        result = await answer(fetch('/api/whatsapp/broadcasts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }), notKnown('the draft was saved'))
      }

      if (!result.success) throw new Error(result.error)

      if (result.signoff_cleared) {
        // The saved content is no longer the signed content: it will not go
        // out until an org admin signs it off again. Refresh so the page's
        // content key (what a sign-off is checked against) is the new one.
        setSignedOff(false)
        setSignoffCleared(true)
        router.refresh()
      }

      if (!broadcastId && result.broadcast?.id) {
        setBroadcastId(result.broadcast.id)
        window.history.replaceState(null, '', `/communications/sent/whatsapp/${result.broadcast.id}`)
      }
      return true
    } catch (err) {
      setError(err.message)
      return false
    } finally {
      setSaving(false)
    }
  }

  // MCPWABROADCAST.2 — schedule the draft for the time the person asked for.
  // Saves the page first (as Send does), then the same PUT a schedule made in
  // the send composer ends in: the route checks the time is ahead and the
  // studio's sign-off window.
  async function handleScheduleAskedTime() {
    if (!broadcastId || !askedFor) return
    if (!await ask({ title: 'Schedule this broadcast?', body: `Schedule this broadcast for ${askedForLabel}? It goes out then without another press.`, confirmLabel: 'Schedule it', cancelLabel: 'Do not schedule' })) return
    setScheduling(true)
    setError(null)
    try {
      if (!(await handleSave())) return
      const result = await answer(fetch(`/api/whatsapp/broadcasts/${broadcastId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'scheduled', scheduled_at: askedFor.toISOString() }),
      }), notKnown('the broadcast was scheduled'))
      if (!result.success) throw new Error(result.error)
      router.refresh()
    } catch (err) {
      setError(err.message)
    } finally {
      setScheduling(false)
    }
  }

  async function handleSignOff() {
    if (!broadcastId) return
    setSigningOff(true)
    setError(null)
    try {
      const result = await answer(fetch(`/api/whatsapp/broadcasts/${broadcastId}/sign-off`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content_key: signoff.contentKey }),
      }), notKnown('it was signed off'))
      if (!result.success) throw new Error(result.error)
      setSignedOff(true)
      setSignoffCleared(false)
      router.refresh()
    } catch (err) {
      setError(err.message)
    } finally {
      setSigningOff(false)
    }
  }

  async function handleSend() {
    if (!broadcastId) await handleSave()
    if (!templateId) {
      setError('Select an approved template first')
      return
    }
    if (!await ask({ title: 'Send this broadcast?', body: 'Send this broadcast? This cannot be undone.', confirmLabel: 'Send it now', cancelLabel: 'Do not send' })) return

    setSending(true)
    setError(null)

    try {
      await handleSave()

      const result = await answer(fetch(`/api/whatsapp/broadcasts/${broadcastId}/send`, {
        method: 'POST',
      }), notKnown('the broadcast was sent'))

      if (!result.success) throw new Error(result.error)

      router.push(`/communications/sent/whatsapp/${broadcastId}`)
      router.refresh()
    } catch (err) {
      setError(err.message)
      setSending(false)
    }
  }

  async function handlePauseToggle() {
    setPausing(true)
    setError(null)
    try {
      const paused = !broadcast.paused_at
      const res = await answer(fetch(`/api/whatsapp/broadcasts/${broadcastId}/pause`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paused }),
      }), notKnown(broadcast.paused_at ? 'the drip was resumed' : 'the drip was paused'))
      if (!res.success) throw new Error(res.error)
      router.refresh()
    } catch (err) {
      setError(err.message)
    } finally {
      setPausing(false)
    }
  }

  // WA-SCHEDULE — cancel-before-send: back to a plain draft (the SMS
  // un-schedule idiom). The cron only promotes status='scheduled' rows, so
  // this reliably stops the send.
  async function handleUnschedule() {
    if (!await ask({ title: 'Cancel the scheduled send?', body: 'Cancel the scheduled send? The broadcast returns to draft — nothing will go out until you send or re-schedule it.', confirmLabel: 'Cancel the send', cancelLabel: 'Keep it scheduled' })) return
    setCancelling(true)
    setError(null)
    try {
      // scheduled_at cleared too (not just the status): the cron's blast
      // resume arm keys on scheduled_at IS NOT NULL, so a stale timestamp
      // would put a later operator-fired send of this row under cron care.
      const res = await answer(fetch(`/api/whatsapp/broadcasts/${broadcastId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'draft', scheduled_at: null }),
      }), notKnown('the schedule was cancelled'))
      if (!res.success) throw new Error(res.error)
      router.refresh()
    } catch (err) {
      setError(err.message)
    } finally {
      setCancelling(false)
    }
  }

  async function handleCancel() {
    if (!await ask({ title: 'Cancel this campaign?', body: 'Cancel this campaign? Messages already sent stay sent, but no more will go out — this cannot be undone.', confirmLabel: 'Cancel the campaign', cancelLabel: 'Keep it going', danger: true })) return
    setCancelling(true)
    setError(null)
    try {
      const res = await answer(fetch(`/api/whatsapp/broadcasts/${broadcastId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'cancelled' }),
      }), notKnown('the drip was cancelled'))
      if (!res.success) throw new Error(res.error)
      router.refresh()
    } catch (err) {
      setError(err.message)
    } finally {
      setCancelling(false)
    }
  }

  async function handleSaveDripSettings() {
    setSavingDrip(true)
    setError(null)
    try {
      const cap = Number(capInput)
      const tick = Number(tickInput)
      const payload = {}
      if (cap > 0) payload.daily_cap = cap
      if (tick > 0) payload.per_tick_max = tick
      const res = await answer(fetch(`/api/whatsapp/broadcasts/${broadcastId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }), notKnown('the new pace was saved'))
      if (!res.success) throw new Error(res.error)
      setEditingDrip(false)
      router.refresh()
    } catch (err) {
      setError(err.message)
    } finally {
      setSavingDrip(false)
    }
  }

  const recipients = broadcast?.whatsapp_broadcast_recipients || []

  // The ONE set of numbers this page renders — cards, drip panel, tab counts
  // and the failed-sends box all read it, so they cannot disagree. The page
  // passes the display object built from live recipient-row counts; with none
  // (an unsaved draft) it degrades to the stored counters and says so.
  const figures = stats || whatsappBroadcastDisplayStats(broadcast, null)
  const failedCount = figures.failed
  const fromCounters = figures.source === 'counters'

  return (
    <div>
      {/* The name on screen is a field, so the page's heading is for screen readers. */}
      <h1 className="sr-only">{broadcast?.name || 'WhatsApp broadcast'}</h1>
      {/* COMMS-IA.1 — the shared send-detail chrome. This view used to render
          bare, outside the Communications shell, with its own full-viewport
          top bar; the name field and the send controls are body state, so they
          ride in as slots. Back-link target unchanged (COMMSLAYOUT.4). */}
      <SendDetailHeader
        channel="whatsapp"
        title={
          // COMMS-DETAIL-FIX.4 — was a fixed `w-64` borderless input: nothing
          // said it was editable, and the status pill after it sat at a
          // constant 256px offset (dead gap after a short name, clipping on a
          // long one). EditableSendTitle sizes to its content and shows it.
          <EditableSendTitle
            value={name}
            onChange={setName}
            disabled={isTerminal}
            placeholder="Broadcast name…"
          />
        }
        // COMMS-DETAIL-FIX.4 — was the raw lowercase column value ("sent") in
        // a bg-green-500/20 pill, beside email's title-cased "Sent" in the /10
        // recipe. One pill for all three channels now.
        status={<SendStatusPill status={broadcast?.status} />}
        meta={broadcast?.sent_at ? (
          <p className="text-sm text-un1t-subtle">
            {isCancelled ? 'Started' : 'Sent'}{' '}
            {new Date(broadcast.sent_at).toLocaleString('en-IE', { dateStyle: 'medium', timeStyle: 'short' })}
          </p>
        ) : null}
        actions={!isTerminal && !isDripInFlight ? (
          <BroadcastActions
            isScheduled={isScheduled} canSignOffHere={canSignOffHere} needsSignoff={needsSignoff} signoff={signoff}
            handleSave={() => once('handleSave', handleSave)} saving={saving} handleSignOff={() => once('handleSignOff', handleSignOff)} signingOff={signingOff}
            handleUnschedule={() => once('handleUnschedule', handleUnschedule)} cancelling={cancelling} handleSend={() => once('handleSend', handleSend)} sending={sending}
            templateId={templateId}
          />
        ) : null}
      />

      {/* GAPS-P4 — quiet-hours advisory for "Send Broadcast", which fires
          immediately. This page has NO schedule picker (WhatsApp scheduling is
          created from /communications/send), so there is nothing to set and
          the notice states the next acceptable slot instead of offering a
          button. A drip is exempt: it paces itself inside its own daily
          window, so pressing send does not put a message on a phone now. */}
      {!isTerminal && !isScheduled && !isDripInFlight && broadcast?.delivery_mode !== 'drip' && (
        <div className="mb-4">
          <SendQuietHoursNotice locationId={locationId} />
        </div>
      )}

      {/* MCPWABROADCAST.2 — a draft prepared with Claude says so, with the send
          time the person asked for and the pace, so nothing about it is a
          surprise at Send. */}
      {isDraft && !isTerminal && (madeByClaude || askedFor || isDripDraft) && (
        <div data-testid="wa-prepared-note" className={NEWS}>
          {madeByClaude && (
            <p data-testid="wa-made-by-claude">Prepared with Claude. Check the template, the variables and the audience before you send it.</p>
          )}
          {isDripDraft && (
            <p data-testid="wa-draft-pace">
              Paced: up to {nf(broadcast.daily_cap)} a day, between {String(broadcast.send_window_start || '').slice(0, 5)} and {String(broadcast.send_window_end || '').slice(0, 5)}. Send starts it; it then paces itself.
            </p>
          )}
          {askedFor && askedForIsAhead && (
            <div className="flex flex-wrap items-center gap-2">
              <span data-testid="wa-asked-time"><Clock size={14} className="mr-1 inline" aria-hidden="true" />Send time asked for: {askedForLabel}.</span>
              {!needsSignoff && broadcastId && (
                <Button
                  variant="secondary" size="sm" className="max-md:min-h-[44px]" data-testid="wa-schedule-asked-time"
                  onClick={() => once('handleScheduleAskedTime', handleScheduleAskedTime)} disabled={scheduling || saving || !templateId}
                >
                  {scheduling ? 'Scheduling…' : `Schedule for ${askedForLabel}`}
                </Button>
              )}
            </div>
          )}
          {askedFor && !askedForIsAhead && (
            <p data-testid="wa-asked-time-passed">The send time asked for ({askedForLabel}) has passed. Send it now, or set a new time.</p>
          )}
        </div>
      )}

      {/* WA-SCHEDULE — scheduled banner: when it goes out + how to stop it. */}
      {isScheduled && (
        <div className={`${NEWS} flex items-start gap-2`}>
          <Clock size={14} className="mt-1 shrink-0" aria-hidden="true" />
          <span className="!mt-0">
            Scheduled — goes out {broadcast?.scheduled_at
              ? new Date(broadcast.scheduled_at).toLocaleString('en-IE', { dateStyle: 'medium', timeStyle: 'short' })
              : 'soon'}
            {broadcast?.delivery_mode === 'drip' ? ' (drip starts then and paces itself inside its daily window)' : ''}.
            {' '}Use “Cancel schedule” to stop it before then.
          </span>
        </div>
      )}

      {/* WAORGNUMBER.4 (R7) — a scheduled blast inside the sign-off window
          that nobody has signed off is refused when its time comes (the cron
          tells managers). Say so on the row, not only on Send. */}
      {isScheduled && signoff && !signedOff && !signoffCleared && (
        <NoteStrip tone="apricot" className="mb-4">
          <span data-testid="wa-signoff-scheduled">
            {signoff.message}{' '}
            {signoff.canSignOff
              ? 'It will not go out until you sign it off.'
              : 'It will not go out until an organisation admin opens this broadcast and presses Sign off.'}
          </span>
        </NoteStrip>
      )}

      {/* Review of #2108, Minor 1 — the Save above cleared a sign-off. */}
      {signoffCleared && !signedOff && (
        <NoteStrip tone="apricot" className="mb-4">
          <span data-testid="wa-signoff-cleared">
            Saved. Your change cleared this broadcast&apos;s sign-off, so it will not go out until an organisation admin signs it off again.
          </span>
        </NoteStrip>
      )}

      {error && <NoteStrip className="mb-4">{error}</NoteStrip>}

      {/* Tabs for sent broadcasts */}
      {isTerminal && (
        <SendTabs
          label="This broadcast"
          active={tab}
          onChange={setTab}
          tabs={[
            { key: 'results', label: 'Results' },
            // Counts the rows the tab actually lists, not the stored
            // total_sent it used to print beside a different-length table.
            { key: 'recipients', label: `Recipients (${nf(figures.queued)})` },
          ]}
        />
      )}

      {/* Content */}
      <div>
        {isTerminal && tab === 'results' && (
          <ResultsPanel
            broadcast={broadcast} figures={figures} fromCounters={fromCounters} replies={replies}
            failedRecipients={failedRecipients} failedCount={failedCount}
          />
        )}

        {isTerminal && tab === 'recipients' && <RecipientsTable recipients={recipients} />}

        {isDripInFlight && (
          // COMMS-DETAIL-FIX.3 — was max-w-2xl here and max-w-3xl on the
          // terminal panel, so the page visibly narrowed the moment a drip
          // finished. Both caps are gone; CommsShell owns the column.
          <DripPanel
            broadcast={broadcast} dripProgress={dripProgress} figures={figures} fromCounters={fromCounters}
            handlePauseToggle={() => once('handlePauseToggle', handlePauseToggle)} pausing={pausing} handleCancel={() => once('handleCancel', handleCancel)}
            cancelling={cancelling} editingDrip={editingDrip} setEditingDrip={setEditingDrip} capInput={capInput}
            setCapInput={setCapInput} tickInput={tickInput} setTickInput={setTickInput}
            handleSaveDripSettings={() => once('handleSaveDripSettings', handleSaveDripSettings)} savingDrip={savingDrip}
            failedRecipients={failedRecipients} failedCount={failedCount}
          />
        )}

        {!isTerminal && !isDripInFlight && (
          // COMMS-DETAIL-FIX.3 — no inner cap: the setup form fills the same
          // column the header rule spans, as the SMS setup form already did.
          <SetupForm
            templates={templates} templateId={templateId} setTemplateId={setTemplateId}
            variableMapping={variableMapping} setVariableMapping={setVariableMapping}
            headerMediaUrl={headerMediaUrl} setHeaderMediaUrl={setHeaderMediaUrl} audienceFilter={audienceFilter}
            setAudienceFilter={setAudienceFilter} locationId={locationId} locationTimeZone={locationTimeZone}
          />
        )}
      </div>
      {askDialog}
    </div>
  )
}
