'use client'

// PILLAR2 Phase 1 — the unified, audience-first "send a message off the cuff"
// surface. One screen: pick audience → pick channel → compose → send now (or
// schedule). It's a FACADE: on send it creates the existing per-channel
// broadcast record and fires the existing send route — the send libs + crons
// are untouched. WhatsApp only since QUICKEMAIL-RETIRE.1: email is written in
// the full editor (/communications/new-email), which has every email feature
// this composer had and more (SMS was retired with Twilio, TWILIO-RETIRE.1).
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Mail, Send, Clock, Check, Users, Filter } from 'lucide-react'
import { Button, Field, Tag, buttonClasses } from '@/components/ui'
import FormSection from '@/components/FormSection'
import NoteStrip from '@/components/NoteStrip'
import { INPUT, TEXT_LINK, chipClasses } from '@/components/field-classes'
import WhatsAppTemplatePreview from '@/components/WhatsAppTemplatePreview'
import AudienceBuilder from '@/components/AudienceBuilder'
import AudienceCount from './AudienceCount'
import { stripUnsetFilterRows } from '@/lib/audience-filter'
import { notKnown, readAnswer } from '@/lib/send-answer'
// FILTER-A.1 — presets are a SEND-composer affordance only. Sequences and
// /contacts render the same builder without them (a sequence audience is a
// continuing condition, so a preset would carry a meaning it does not have).
import { AUDIENCE_PRESETS } from '@/lib/audience-presets'
import ContactMultiSelect from './ContactMultiSelect'
import SavedSegmentChips from './SavedSegmentChips'
import SendQuietHoursNotice from './SendQuietHoursNotice'
import { isoToLocalDatetime } from '@/lib/datetime-local'
import { waBodyVariables, WA_VARIABLE_FIELDS } from '@/lib/communications/compose'
import { groupWaTemplates, UNGROUPED_LABEL } from '@shared/wa-template-groups'
import { resolveZone } from '@shared/zoned-time'
import { dynamicUrlButtonIndex, URL_BUTTON_MAPPING_KEY } from '@/lib/whatsapp-template-buttons'

const EMPTY_FILTER = { logic: 'and', filters: [] }

const WIDE = `${INPUT} w-full`
const PHONE = 'max-md:min-h-[44px]'

// TZ.4 — `locationTimeZone` is the studio's IANA zone (the page passes the
// active location's `timezone`; omitted, Europe/Dublin). A drip's window and
// the audience builder's "today" are that studio's wall clock.
export default function UnifiedSendComposer({ locationId, locationTimeZone = null, canEmail = false, templates = [], initialAudienceFilter = null, initialSegmentId = null }) {
  const zone = resolveZone(locationTimeZone)
  const channel = 'whatsapp'
  const [label, setLabel] = useState('')
  const [filter, setFilter] = useState(initialAudienceFilter || EMPTY_FILTER)
  // Explicit "pick people" mode
  const [audienceMode, setAudienceMode] = useState('filter') // 'filter' | 'people'
  // SEGPICK.1 — saved segments (contact_segments) for this location. null while
  // loading so the empty state doesn't flash before the fetch resolves.
  const [savedSegments, setSavedSegments] = useState(null)
  const [appliedSegmentId, setAppliedSegmentId] = useState(null)
  const [people, setPeople] = useState([]) // [{ id, name, email, phone }]
  // WhatsApp
  const [templateId, setTemplateId] = useState('')
  const [variables, setVariables] = useState({})
  // WhatsApp pacing (WA-DRIP)
  const [waMode, setWaMode] = useState('blast') // 'blast' | 'drip'
  const [dailyCap, setDailyCap] = useState(500)
  const [perTickCap, setPerTickCap] = useState('') // blank = code default (100/tick)
  const [windowStart, setWindowStart] = useState('09:00')
  const [windowEnd, setWindowEnd] = useState('20:00')
  // AGENT-TAKEOVER — operator handles the replies to this WhatsApp send, so
  // Mia stays off the recipients' threads. (A single-recipient send does this
  // automatically; the toggle is for bulk sends.)
  const [handleReplies, setHandleReplies] = useState(false)
  // Schedule (WA-SCHEDULE)
  const [scheduleMode, setScheduleMode] = useState('now') // 'now' | 'later'
  const [scheduledAtLocal, setScheduledAtLocal] = useState('')
  // Audience count (debounced). COMMSFIX.B.6 — `count` is the will-receive
  // (eligible) number for every channel since B5; `matched` is the
  // filter-only number; `countError` carries the server's 400 message so an
  // invalid filter (e.g. OR + tag) is VISIBLE instead of being swallowed
  // into the add-a-condition placeholder while Send stayed enabled.
  const [count, setCount] = useState(null)
  const [countError, setCountError] = useState(null)
  const [reachable, setReachable] = useState(null)   // WhatsApp only
  // Submit
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState(null)

  // SEGPICK.1 — one fetch on mount. The route is location-scoped server-side
  // (assertLocationAccess), so a segment id from another gym simply isn't in
  // the list and `?segment_id` for it seeds nothing.
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const res = await fetch(`/api/contacts/segments?location_id=${encodeURIComponent(locationId)}`)
        const data = await res.json()
        if (!alive) return
        const list = data?.success ? (data.segments || []) : []
        setSavedSegments(list)
        if (initialSegmentId) {
          const match = list.find(s => s.id === initialSegmentId)
          // Seed directly, NOT through handleFilterChange — a seed is an
          // apply, and applying is what earns the label.
          if (match) {
            setFilter(match.filter || EMPTY_FILTER)
            setAppliedSegmentId(match.id)
          }
        }
      } catch {
        // Saved segments are an enhancement on top of the filter builder,
        // never the critical path — fall back to "none" rather than erroring.
        if (alive) setSavedSegments([])
      }
    })()
    return () => { alive = false }
  }, [locationId, initialSegmentId])

  // Applying is an assignment: contact_segments.filter is the same JSON as
  // campaigns.audience_filter, so it drops straight in and the existing
  // debounced count recomputes with no special-casing. Deliberately NOT
  // repaired or migrated on the way in — a stale saved filter surfaces as a
  // visible count error (COMMSFIX.B.6), which is the honest path.
  function applySegment(segment) {
    setFilter(segment.filter || EMPTY_FILTER)
    setAppliedSegmentId(segment.id)
    setAudienceMode('filter')
  }

  function clearSegment() {
    setAppliedSegmentId(null)
    setFilter(EMPTY_FILTER)
  }

  // Apply is a ONE-SHOT SEED. The moment the operator edits a row by hand the
  // working filter has diverged from what's stored, so the UI stops claiming
  // the segment is applied — a label naming a segment over a filter that no
  // longer matches it is worse than no label.
  function handleFilterChange(next) {
    setFilter(next)
    setAppliedSegmentId(null)
  }

  const selectedTemplate = useMemo(() => templates.find(t => t.id === templateId) || null, [templates, templateId])
  const waVars = useMemo(() => waBodyVariables(selectedTemplate), [selectedTemplate])
  // A dynamic URL button needs its per-send value or the send is refused.
  const waUrlButton = useMemo(() => {
    const idx = dynamicUrlButtonIndex(selectedTemplate?.components)
    return idx < 0 ? null : selectedTemplate.components.find(c => c.type === 'BUTTONS').buttons[idx]
  }, [selectedTemplate])

  const useExplicit = audienceMode === 'people'
  // FILTER-P1.1 — strip half-built rows here, at the single point the filter
  // leaves the builder for the count endpoint AND for every persist path
  // below, so an unset row can neither be counted nor saved.
  const effectiveFilter = useMemo(() => (
    useExplicit
      ? { logic: 'and', filters: [{ field: 'id', op: 'in', value: people.map(p => p.id) }] }
      : stripUnsetFilterRows(filter)
  ), [useExplicit, people, filter])

  // FILTER-B.3 — the count block moved to the shared <AudienceCount> (mounted
  // below), which owns the debounced fetch for all four builder hosts. The
  // composer keeps the numbers in state only because `canSend` gates on them:
  // one request, one number, no second source of truth.
  const handleCountResult = useCallback((r) => {
    setCount(r.count)
    setReachable(r.reachable)
    setCountError(r.error)
  }, [])
  // The count is asked for the RAW filter (so <AudienceCount> can name any
  // unfinished row); the persist paths keep using effectiveFilter, which is
  // the same thing already stripped.
  const countFilter = useExplicit ? effectiveFilter : filter

  const defaultLabel = () => {
    return label.trim() || `WhatsApp — ${new Date().toLocaleString('en-IE', { dateStyle: 'medium', timeStyle: 'short' })}`
  }

  // ── validation ──────────────────────────────────────────────────
  const scheduledIso = scheduledAtLocal ? new Date(scheduledAtLocal).toISOString() : null
  const scheduleValid = scheduleMode === 'now' || (scheduledIso && new Date(scheduledIso).getTime() > Date.now())
  const composeValid = !!templateId
  const audienceValid = !useExplicit || people.length > 0
  const isSchedule = scheduleMode === 'later'
  const isDrip = waMode === 'drip'
  // For WhatsApp the meaningful gate is the reachable count, not raw matches —
  // an audience of 1 with 0 reachable has nobody to send to.
  const sendableCount = reachable
  // FILTER-P1.6c — the MATCH count, as opposed to the sendable one: for
  // WhatsApp `count` IS the match count and `reachable` is the sendable one.
  // Keeping the two apart is the whole point: "nobody matched" and "matched,
  // none reachable" are different problems with different fixes.
  const matchedCount = count
  const channelNoun = 'on WhatsApp'
  // COMMSFIX.B.6 — Send requires a REAL positive count: null (still loading /
  // failed) and an errored count both disable it. The old `== null` escape
  // let an operator queue a campaign whose audience could never resolve.
  const countReady = typeof sendableCount === 'number' && !countError
  const canSend = !busy && composeValid && scheduleValid && audienceValid
    && countReady && sendableCount > 0

  // ── submit ──────────────────────────────────────────────────────
  // `unknown` is what to say when no answer came back: never failed, never sent.
  async function postJson(url, payload, unknown) {
    const { res, body: data } = await readAnswer(fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    }), unknown)
    if (!res.ok || data?.success === false) {
      const err = new Error(data?.error || `Request failed (${res.status})`)
      // WAORGNUMBER.4 (R7) — the studio's blasts need an organisation admin's sign-off.
      err.signoffRequired = data?.signoff_required === true
      throw err
    }
    return data
  }

  // WAORGNUMBER.4 (R7) — /send refused for sign-off: the broadcast is a saved
  // draft an organisation admin can sign off, so say that and link to it
  // instead of an error (a retry would only leave another draft).
  async function startOrSignoff(id, onStarted) {
    try {
      onStarted(await postJson(`/api/whatsapp/broadcasts/${id}/send`, {}, notKnown(waMode === 'drip' ? 'the drip started' : 'the message was sent')))
    } catch (e) {
      if (!e.signoffRequired) throw e
      setResult({ channel: 'whatsapp', mode: 'needs_signoff', message: e.message, id, detail: `/communications/sent/whatsapp/${id}` })
    }
  }

  async function send() {
    setBusy(true); setError(null); setResult(null)
    try {
      if (channel === 'whatsapp') {
        const drip = waMode === 'drip'
        const scheduled = scheduleMode === 'later'
        // WA-SCHEDULE — a scheduled broadcast is created in
        // its final state in ONE call (status='scheduled' + scheduled_at); the
        // run-whatsapp-broadcasts cron promotes it when due. Works for both
        // pacing modes: a scheduled drip starts dripping at the picked time.
        const { broadcast } = await postJson('/api/whatsapp/broadcasts', {
          name: defaultLabel(), template_id: templateId, variable_mapping: variables,
          audience_filter: effectiveFilter, location_id: locationId,
          delivery_mode: waMode,
          handle_replies_manually: handleReplies,
          ...(drip ? {
            daily_cap: Number(dailyCap) || 500,
            ...(Number(perTickCap) > 0 ? { per_tick_max: Number(perTickCap) } : {}),
            // TZ.4 — no send_window_tz: the route stores the studio's own
            // zone (locations.timezone), the one the hint below names.
            send_window_start: windowStart, send_window_end: windowEnd,
          } : {}),
          ...(scheduled ? { scheduled_at: scheduledIso, status: 'scheduled' } : {}),
        }, notKnown(scheduled ? 'the message was scheduled' : 'the message was saved'))
        if (scheduled) {
          setResult({ channel, mode: 'scheduled', when: scheduledIso, drip, id: broadcast.id, detail: `/communications/sent/whatsapp/${broadcast.id}` })
        } else if (drip) {
          // C120 GATES-3 (e) — the create made a draft; /send runs the entry
          // checks and starts the drip (draft→sending), sending nothing itself.
          // The run-whatsapp-broadcasts cron drives it during the window.
          await startOrSignoff(broadcast.id, () => setResult({ channel, mode: 'drip', id: broadcast.id, detail: `/communications/sent/whatsapp/${broadcast.id}`,
            dailyCap: Number(dailyCap) || 500, windowStart, windowEnd, windowTz: broadcast.send_window_tz || zone }))
        } else {
          await startOrSignoff(broadcast.id, (data) => setResult({ channel, mode: 'sent', id: broadcast.id, detail: `/communications/sent/whatsapp/${broadcast.id}`, ...data }))
        }
      }
    } catch (e) {
      setError(e?.message || 'Something went wrong')
    } finally {
      setBusy(false)
    }
  }

  function reset() {
    setResult(null); setError(null); setTemplateId(''); setVariables({})
    setLabel(''); setFilter(EMPTY_FILTER); setAppliedSegmentId(null); setScheduleMode('now'); setScheduledAtLocal('')
    setWaMode('blast'); setDailyCap(500); setPerTickCap(''); setWindowStart('09:00'); setWindowEnd('20:00')
    setReachable(null); setCountError(null)
  }

  // ── result screen ───────────────────────────────────────────────
  if (result) {
    const nobody = result.mode === 'sent' && (result.sent ?? 0) === 0 && !result.remaining
    const resultTone = nobody || result.mode === 'needs_signoff' ? 'bg-tone-apricot text-tone-apricot-ink' : 'bg-tone-mint text-tone-mint-ink'
    return (
      <div role="status" className="mx-auto mt-6 max-w-xl rounded-2xl border border-un1t-border bg-un1t-surface p-6 text-center green:border-0">
        <div className={`mx-auto mb-3 grid h-12 w-12 place-items-center rounded-full ${resultTone}`}>
          {result.mode === 'sent' ? <Check size={22} aria-hidden="true" /> : <Clock size={22} aria-hidden="true" />}
        </div>
        {result.mode === 'needs_signoff' ? (
          <>
            <h2 className="text-lg font-bold text-un1t-text">Saved, waiting for sign-off</h2>
            <p className="text-sm text-tone-apricot-ink mt-1">{result.message}</p>
            <p className="text-sm text-un1t-subtle mt-1">
              Request sign-off: ask an organisation admin to open this broadcast and press Sign off. Nothing has been sent.
            </p>
          </>
        ) : result.mode === 'drip' ? (
          <>
            <h2 className="text-lg font-bold text-un1t-text">Drip started</h2>
            <p className="text-sm text-un1t-subtle mt-1">
              Up to {result.dailyCap}/day will go out between {result.windowStart} and {result.windowEnd} ({result.windowTz})
              until everyone&apos;s been messaged. Pause or track progress on the details page.
            </p>
          </>
        ) : result.mode === 'scheduled' ? (
          <>
            <h2 className="text-lg font-bold text-un1t-text">Scheduled</h2>
            <p className="text-sm text-un1t-subtle mt-1">
              Your {result.drip ? 'WhatsApp drip' : 'WhatsApp'} will {result.drip ? 'start' : 'go out'} at{' '}
              {new Date(result.when).toLocaleString('en-IE', { dateStyle: 'medium', timeStyle: 'short' })}.
              {' '}You can cancel it from the details page any time before then.
            </p>
          </>
        ) : (
          <>
            <h2 className="text-lg font-bold text-un1t-text">
              {(result.sent ?? 0) === 0 && result.remaining ? 'Sending…'
                : (result.sent ?? 0) === 0 ? 'Nobody was reachable'
                : (result.remaining > 0 ? 'Sending…' : 'Sent')}
            </h2>
            <p className="text-sm text-un1t-subtle mt-1">
              {(() => {
                    const ds = result.delivery_summary
                    const k = ds ? (ds.matched - ds.reachable) : null
                    const reasons = ds && ds.excluded ? [
                      ds.excluded.no_number ? `${ds.excluded.no_number} no WhatsApp number` : null,
                      ds.excluded.no_consent ? `${ds.excluded.no_consent} no marketing opt-in` : null,
                      ds.excluded.opted_out ? `${ds.excluded.opted_out} opted out` : null,
                      ds.excluded.undeliverable ? `${ds.excluded.undeliverable} not on WhatsApp` : null,
                    ].filter(Boolean).join(', ') : ''
                    if ((result.sent ?? 0) === 0 && !result.remaining) {
                      return reasons
                        ? `None of the ${ds.matched} matched contacts could be messaged — ${reasons}.`
                        : 'None of the matched contacts could be messaged on WhatsApp.'
                    }
                    return <>
                      {`${result.sent ?? result.total ?? 0} sent`}
                      {result.failed ? `, ${result.failed} failed` : ''}
                      {result.recipients != null ? ` of ${result.recipients}` : ''}
                      {k > 0 ? ` · ${k} excluded${reasons ? ` (${reasons})` : ''}` : ''}
                      {result.remaining > 0 ? ' — the rest go out automatically over the next few minutes.' : '.'}
                    </>
                  })()}
            </p>
          </>
        )}
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          <Button onClick={reset} variant="primary" size="sm" className={PHONE} icon={Send}>Send another</Button>
          {result.detail && (
            <Link href={result.detail} className={buttonClasses({ variant: 'secondary', size: 'sm', className: PHONE })}>View details</Link>
          )}
        </div>
      </div>
    )
  }

  // ── composer ────────────────────────────────────────────────────
  const pick = (active, onClick, Icon, text) => (
    <button type="button" aria-pressed={active} onClick={onClick} className={chipClasses(active)}>
      <Icon size={14} aria-hidden="true" />{text}
    </button>
  )
  const variableInput = (key, text, placeholder, hint) => (
    <Field key={key} id={`wa-value-${key}`} label={text} hint={hint}>
      {(p) => (
        <input {...p} className={WIDE} list="wa-fields" value={variables[key] || ''} placeholder={placeholder}
          onChange={e => setVariables(v => ({ ...v, [key]: e.target.value }))} />
      )}
    </Field>
  )
  const lowQuality = ['YELLOW', 'RED'].includes(selectedTemplate?.quality_rating)

  return (
    // Who, how, what, when, in that order. From `lg` up the message and the
    // Send button stay beside the form (MKTSHELL.1), so the button is on
    // screen without scrolling; on a phone they come last.
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-10">
      <div className="min-w-0 space-y-5">
        <FormSection title="Who gets it?" hint="Build a filter / pick a saved segment, or choose specific people. Consent + reachability are applied automatically when you send.">
          <div className="flex flex-wrap gap-2">
            {pick(audienceMode === 'filter', () => setAudienceMode('filter'), Filter, 'Filter / segment')}
            {pick(audienceMode === 'people', () => setAudienceMode('people'), Users, 'Pick people')}
          </div>
          {/* SEGPICK.1 — saved segments from /contacts. Filter mode only: an
              explicit people list can't be represented as a stored filter. */}
          {!useExplicit && (
            <SavedSegmentChips segments={savedSegments} appliedSegmentId={appliedSegmentId} onApply={applySegment} onClear={clearSegment} />
          )}
          {useExplicit
            ? <ContactMultiSelect locationId={locationId} value={people} onChange={setPeople} />
            : <AudienceBuilder filter={filter} onChange={handleFilterChange} presets={AUDIENCE_PRESETS} locationId={locationId} timeZone={zone} />}
          {/* FILTER-B.3 — the shared count block: same component, request and
              wording as the other builder hosts. The count is the only thing
              that states a number, which is why no preset chip carries one. */}
          <AudienceCount locationId={locationId} filter={countFilter} channel={channel} onResult={handleCountResult} />
        </FormSection>

        {/* Pacing (WA-DRIP) and replies (AGENT-TAKEOVER). */}
        <FormSection title="How?" hint="Send all at once, or drip a capped number per day until everyone's been messaged — the safe way to work a large list without tripping WhatsApp's per-day limits.">
          <div className="flex flex-wrap gap-2">
            {pick(!isDrip, () => setWaMode('blast'), Send, 'All at once')}
            {pick(isDrip, () => setWaMode('drip'), Clock, 'Drip')}
          </div>
          {isDrip && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="wa-daily-cap" label="Daily limit (messages per 24h)">
                  {(p) => <input {...p} type="number" min={1} max={100000} className={WIDE} value={dailyCap} onChange={e => setDailyCap(e.target.value)} />}
                </Field>
                <Field id="wa-batch" label="Batch size per run (optional)">
                  {(p) => <input {...p} type="number" min={1} max={5000} className={WIDE} value={perTickCap} onChange={e => setPerTickCap(e.target.value)} placeholder="100 (default)" />}
                </Field>
                <Field id="wa-window-start" label="Send from">
                  {(p) => <input {...p} type="time" className={WIDE} value={windowStart} onChange={e => setWindowStart(e.target.value)} />}
                </Field>
                <Field id="wa-window-end" label="Send until">
                  {(p) => <input {...p} type="time" className={WIDE} value={windowEnd} onChange={e => setWindowEnd(e.target.value)} />}
                </Field>
              </div>
              <p className="text-sm text-un1t-subtle">How many go out each 15-min run. Lower = smoother; blank uses the default (100). The daily limit still caps the 24h total.</p>
              <p className="text-sm text-un1t-subtle">{zone} time. The drip pauses overnight and resumes each morning.</p>
            </>
          )}
          <label className="flex cursor-pointer select-none items-start gap-2 border-t border-un1t-border pt-4">
            <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-un1t-accent" checked={handleReplies} onChange={e => setHandleReplies(e.target.checked)} />
            <span className="text-sm text-un1t-text">
              I&apos;ll handle the replies myself
              <span className="mt-0.5 block text-un1t-subtle">Pauses the assistant (Mia) on these threads so she doesn&apos;t reply over you. A message sent to a single person does this automatically.</span>
            </span>
          </label>
        </FormSection>

        <FormSection title="What does it say?">
          <Field id="wa-template" label="Approved template" hint={templates.length === 0 ? 'No approved WhatsApp templates at this location yet.' : undefined}>
            {(p) => (
              <select {...p} className={WIDE} value={templateId} onChange={e => { setTemplateId(e.target.value); setVariables({}) }}>
                <option value="">Choose a template…</option>
                {/* WA-TPL-GROUPS — optgroups by operator-set display_group (mig
                    450); a lone Ungrouped bucket renders flat. */}
                {groupWaTemplates(templates).map((group, _, groups) => {
                  const options = group.templates.map(t => (
                    <option key={t.id} value={t.id}>{t.name}{t.language ? ` (${t.language})` : ''}{t.category ? ` · ${t.category}` : ''}</option>
                  ))
                  if (groups.length === 1 && group.label === UNGROUPED_LABEL) return options
                  return <optgroup key={group.label} label={group.label}>{options}</optgroup>
                })}
              </select>
            )}
          </Field>
          {selectedTemplate && waVars.length > 0 && (
            <>
              <p className="text-sm text-un1t-subtle">Map each variable to a contact field or a literal value.</p>
              {waVars.map(n => variableInput(n, `Variable {{${n}}}`, 'first_name or literal text'))}
            </>
          )}
          {selectedTemplate && waUrlButton && variableInput(
            URL_BUTTON_MAPPING_KEY,
            <>Link value for the &ldquo;{waUrlButton.text}&rdquo; button</>,
            'summer2026, or a contact field like id',
            `Goes on the end of ${waUrlButton.url}. Required — the send is refused without it.`,
          )}
          <datalist id="wa-fields">{WA_VARIABLE_FIELDS.map(f => <option key={f} value={f} />)}</datalist>
          <Field id="wa-label" label="Label (optional, internal only)">
            {(p) => <input {...p} className={WIDE} value={label} onChange={e => setLabel(e.target.value)} placeholder={defaultLabel()} />}
          </Field>
        </FormSection>

        {/* When — scheduled via the broadcast cron. */}
        <FormSection title="When?">
          <div className="flex flex-wrap gap-2">
            {pick(!isSchedule, () => setScheduleMode('now'), Send, isDrip ? 'Start now' : 'Send now')}
            {pick(isSchedule, () => setScheduleMode('later'), Clock, 'Schedule')}
          </div>
          {isSchedule && (
            <input type="datetime-local" aria-label="Send at" className={`${WIDE} sm:max-w-xs`} value={scheduledAtLocal} onChange={e => setScheduledAtLocal(e.target.value)} />
          )}
          {isSchedule && scheduledAtLocal && !scheduleValid && (
            <p className="text-sm text-un1t-danger">Pick a time in the future.</p>
          )}
          {isSchedule && isDrip && (
            <p className="text-sm text-un1t-subtle">The drip starts at this time, then paces itself inside the daily window above.</p>
          )}
          {/* GAPS-P4 — quiet-hours advisory, for "Send now" and a picked time
              alike. A drip is exempt: it already paces itself inside its own
              daily window. Pressing the suggestion flips the composer into
              schedule mode at the next acceptable slot; it never rewrites
              anything by itself, and Send stays enabled either way. */}
          {!isDrip && (scheduleMode === 'now' || scheduleValid) && (
            <SendQuietHoursNotice
              locationId={locationId}
              at={isSchedule ? scheduledIso : null}
              onSuggest={(iso) => {
                setScheduleMode('later')
                setScheduledAtLocal(isoToLocalDatetime(iso))
              }}
            />
          )}
        </FormSection>
      </div>

      <aside aria-labelledby="wa-send-preview" className="min-w-0 space-y-4 lg:sticky lg:top-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="wa-send-preview" className="text-base font-semibold text-un1t-text green:text-lg green:font-bold">What they&apos;ll see</h2>
          {lowQuality && (
            <Tag tone={selectedTemplate.quality_rating === 'RED' ? 'rose' : 'apricot'}>Quality {selectedTemplate.quality_rating}</Tag>
          )}
        </div>
        {selectedTemplate
          ? <WhatsAppTemplatePreview components={selectedTemplate.components || []} />
          : <p className="text-sm text-un1t-subtle">Choose a template to see the message.</p>}

        {error && <NoteStrip>{error}</NoteStrip>}

        <Button onClick={send} variant="primary" className={`w-full ${PHONE}`} icon={isSchedule ? Clock : Send} loading={busy} disabled={!canSend}>
          {isSchedule ? 'Schedule' : isDrip ? 'Start drip' : 'Send now'}
        </Button>
        {/* FILTER-P1.6c — "nobody matched" and "matched, none reachable" are
            different problems with different fixes. */}
        {countReady && sendableCount === 0 && (
          <p className="text-sm text-tone-apricot-ink">
            {(matchedCount ?? 0) > 0
              ? `${matchedCount.toLocaleString()} contact${matchedCount === 1 ? '' : 's'} match this filter, but none can be reached ${channelNoun} — check consent, bounces and suppression.`
              : 'No contacts match this filter.'}
          </p>
        )}
        {/* QUICKEMAIL-RETIRE.1 — email moved to the full editor. */}
        {canEmail && (
          <Link href="/communications/new-email" className={`${TEXT_LINK} inline-flex items-center gap-1.5 text-sm max-md:min-h-[44px]`}>
            <Mail size={14} aria-hidden="true" />Writing an email? Start a new email
          </Link>
        )}
      </aside>
    </div>
  )
}
