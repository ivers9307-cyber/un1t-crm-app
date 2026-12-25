'use client'

// FLOW-GRAPH Phase 2 (PR3c-5) — sequence settings + TRIGGER editor inside the
// builder, so operators never need the classic editor. Saves via the existing
// PUT /api/sequences/[id]. trigger_config keys match exactly what the runner
// reads (src/lib/sequences/triggers.js + cron-triggers.js) — verified per type.
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Save, AlertTriangle, Settings as SettingsIcon, RefreshCw, Copy } from 'lucide-react'
import { Button } from '@/components/ui'
import { TEXT_LINK, chipClasses } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
import { STATE_OPTIONS } from '@/components/automations/on-off'
import { FoldHeader } from './parts'
import { Labeled, Text, Area, Num, Select } from './nodeEditing'
import AudienceBuilder from '@/components/AudienceBuilder'
import AudienceCount from '@/components/communications/AudienceCount'
import AudienceMatchStart from './AudienceMatchStart'
import {
  ANNIVERSARY_FROM_FIELD_OPTIONS,
  DEFAULT_ANNIVERSARY_FROM_FIELD,
  SUGGESTED_ANNIVERSARY_FROM_FIELD,
  UNRELIABLE_ANNIVERSARY_FIELD_WARNINGS,
  isUnreliableAnniversaryFromField,
} from '@/lib/sequences/anniversary-fields'

const PIPELINE_SLUGS = [
  'new_lead', 'rebook', 'first_class', 'second_class', 'trial_done',
  'converted', 'member', 'pack_member', 'classpass', 'cold_lead', 'dormant',
]
export const TO_STAGE_EMPTY_HINT = 'This fires on every stage change. Pick a "To stage" for a stage follow-up.'
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

// SEQEXIT.1 — the audience stopped being an entry gate and became a
// continuing condition. The field looks identical, so the new meaning has
// to be stated next to it; operators cannot infer it from an unchanged UI.
// SEQCOOLDOWN.1 (15 Nov feature audit, area 4) said nobody re-enters, which
// was true until COOLDOWN.1: a contact whose run has ended now re-enters once
// the cooldown has passed (enrol.js re-activates their row), so the hint says
// so again. Empty or 0 keeps the old rule: one run per person, ever.
export const COOLDOWN_HINT =
  'Leave empty or 0 and each contact goes through this flow once. Set a number of days and a contact can go through it again once that many days have passed since their last run ended. They re-enter the next time they match. Nobody is ever in the flow twice at the same time.'

export const AUDIENCE_CONTINUOUS_HINT =
  'These conditions are checked again before every step, not just at enrolment. A contact who stops matching leaves the sequence.'

// Friendly labels for the engine's trigger vocabulary (must stay in sync with
// schema.js TRIGGER_TYPES / the PUT route enum / the runner).
const TRIGGER_OPTIONS = [
  ['manual', 'Manual: you enrol contacts yourself'],
  ['audience_match', 'Everyone who matches the audience below, and anyone who starts matching later'],
  ['contact_created', 'When a new lead is created'],
  ['un1t_account_created', 'When a new un1t.online account is created'],
  ['un1t_paid_trial_purchased', 'When someone buys the €39 trial (un1t.online)'],
  ['paid_trial_checkout_purchased', 'When someone buys the €39 trial on our /trial checkout (Glofox studios)'],
  ['paid_trial_checkout_abandoned', '€39 trial: checkout started, not paid'],
  ['booking_created', 'When a booking is created'],
  ['first_booking', 'On a contact’s first booking'],
  ['pipeline_stage_change', 'When the pipeline stage changes'],
  ['tag_added', 'When a tag is added'],
  ['event_reminder', 'Before a booking (reminder)'],
  ['segment_added', 'When a contact enters a segment'],
  ['segment_removed', 'When a contact leaves a segment'],
  ['membership_state_change', 'When the membership state changes (active / paused / locked)'],
  ['anniversary', 'On an anniversary date'],
  ['inactivity', 'After a period of inactivity'],
  ['race_registered', 'When a contact registers for a race'],
  ['race_finished', 'When a contact finishes a race'],
  ['order_completed', 'When an order completes'],
  ['order_failed', 'When an order fails'],
  ['order_abandoned', 'When an order is abandoned'],
  ['achievement_unlocked', 'When an achievement is unlocked'],
  ['webhook', 'When an inbound webhook fires'],
]
// COMMSFIX.E.3 — must mirror the cron's whitelist (cron-triggers.js
// runAnniversaryTriggers): an option offered here but not allowed there is
// rejected at run time with a logged error (no silent fallback any more).
// GAPS-P3.2 — so stop restating it. The list is imported from
// ./anniversary-fields.js, which the runner also imports; a test renders
// this select and asserts the option values equal that list exactly.
// The constant lives in its own import-free module rather than in
// cron-triggers.js because this is a client component and that module
// pulls createServerClient + the whole enrol path.
const ANNIV_FIELDS = ANNIVERSARY_FROM_FIELD_OPTIONS
const INACT_SIGNALS = [['last_emailed_at', 'Last emailed'], ['last_email_open_at', 'Last email open'], ['last_booking_at', 'Last booking']]
// Glofox membership states (mig 195). 'locked' = payment arrears (churn radar's Overdue tab).
const STATE_OPTS = [['', 'Any state'], ['active', 'active'], ['paused', 'paused'], ['locked', 'locked (arrears)']]
// SEQGAPS.1 — same vocabulary for the membership_state GOAL, minus the
// '' / "Any state" entry: a goal with no value is the unconfigured goal
// isGoalMet deliberately refuses to act on, so it must not be selectable.
const GOAL_STATE_OPTS = STATE_OPTS.filter(([v]) => v !== '')

// SEQPAGEGATE.1 — the stored webhook secret never reaches the browser; the
// panel knows only whether one is set (sequence.has_webhook_secret). It sends
// `webhook_secret` ONLY for an explicit act: a typed or generated value
// ('replace') or Remove ('clear'). An untouched field sends nothing, so a
// settings save can neither wipe the secret nor needs to know it.
export function webhookSecretPatch(action, draft) {
  if (action === 'clear') return { webhook_secret: null }
  if (action === 'replace') {
    const value = String(draft ?? '').trim()
    return value ? { webhook_secret: value } : {}
  }
  return {}
}

// 24 random bytes as hex (48 chars; the PUT schema allows 128).
export function newWebhookSecret() {
  const bytes = new Uint8Array(24)
  globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

// Shown after a successful save of a typed or generated secret, while the
// plaintext is still in the field. No em-dashes (operator copy).
export const SECRET_JUST_SET_MESSAGE = 'Saved. Copy it now; it is not shown again once you leave or refresh this page.'

const GROUP = 'space-y-4 border-t border-un1t-border pt-5'
const GROUP_TITLE = 'text-base font-semibold text-un1t-text'
const HELP = 'text-sm text-un1t-subtle'

// `justSetSecret` / `onJustSetSecret`: SequenceFlowBuilder keys this panel on
// the sequence's saved fields, so the router.refresh() that follows a save
// (has_webhook_secret flips, Publish changes status) REMOUNTS it. The parent
// holds the just-saved plaintext so the remount re-seeds it instead of
// silently dropping a secret the operator has not copied yet.
export default function SequenceSettings({ sequence, locationTimeZone = null, justSetSecret = null, onJustSetSecret }) {
  const [open, setOpen] = useState(!!justSetSecret)
  const [name, setName] = useState(sequence?.name || '')
  const [status, setStatus] = useState(sequence?.status || 'draft')
  const [description, setDescription] = useState(sequence?.description || '')
  const [goal, setGoal] = useState(sequence?.goal_config || null)
  const [windowOn, setWindowOn] = useState(!!sequence?.send_window)
  const [win, setWin] = useState(sequence?.send_window || { start_hour: 9, end_hour: 20, skip_days: [] })
  const [cooldown, setCooldown] = useState(sequence?.re_enrolment_cooldown_days ?? 0)
  const [triggerType, setTriggerType] = useState(sequence?.trigger_type || 'manual')
  const [tcfg, setTcfg] = useState(sequence?.trigger_config || {})
  const [audienceFilter, setAudienceFilter] = useState(sequence?.audience_filter || null)
  const [webhookToken, setWebhookToken] = useState(sequence?.webhook_token || null)
  const [hasSecret, setHasSecret] = useState(sequence?.has_webhook_secret === true)
  const [secretDraft, setSecretDraft] = useState(justSetSecret || '')
  const [secretAction, setSecretAction] = useState(null) // null | 'replace' | 'clear'
  // true once a replace-save succeeded and the saved plaintext is still on screen
  const [justSet, setJustSet] = useState(!!justSetSecret)
  const [origin, setOrigin] = useState('')
  const [segments, setSegments] = useState([])
  // 'loading' | 'ready' | 'failed': a list that could not be read is not "none".
  const [segmentsState, setSegmentsState] = useState('loading')
  // PIPEBUILD.1e — the studio's real stages (enabled boards, not archived),
  // from the stage-coverage read. null until loaded or if the fetch failed.
  const [stageBoards, setStageBoards] = useState(null)
  const [dirty, setDirty] = useState(false)
  // SEQSTART.1 — the latest matching count, for the audience-match Start button.
  const [matchingCount, setMatchingCount] = useState(null)
  // What the server holds now (the PUT answers with the builder shape): the
  // saved trigger, and the start stamp an audience edit clears.
  const [saved, setSaved] = useState(sequence || null)
  const [busy, setBusy] = useState(null) // 'save' | 'rotate' | null
  const [feedback, setFeedback] = useState(null)

  useEffect(() => { if (typeof window !== 'undefined') setOrigin(window.location.origin) }, [])
  useEffect(() => {
    const loc = sequence?.location_id
    if (!loc) return
    let active = true
    fetch(`/api/contacts/segments?location_id=${loc}`)
      .then(r => r.json())
      .then(d => {
        if (!active) return
        const ok = d?.success && Array.isArray(d.segments)
        if (ok) setSegments(d.segments)
        setSegmentsState(ok ? 'ready' : 'failed')
      })
      .catch(() => { if (active) setSegmentsState('failed') })
    return () => { active = false }
  }, [sequence?.location_id])
  useEffect(() => {
    const loc = sequence?.location_id
    if (!loc) return
    let active = true
    fetch(`/api/locations/${loc}/stage-coverage`)
      .then(r => r.json())
      .then(d => { if (active && d?.success && Array.isArray(d.data?.boards)) setStageBoards(d.data.boards) })
      .catch(() => {})
    return () => { active = false }
  }, [sequence?.location_id])

  // From/To stage options: the fetched stages, with a stored slug that is not
  // on an active board kept selectable (never silently rewritten to "Any").
  // PIPEBUILD.1g — while the boards are unknown (still loading, or the fetch
  // failed: stageBoards === null) a stored slug shows bare; we cannot say it is
  // "not on an active board" before we know the boards.
  const stageOptsFor = (stored) => {
    const opts = [['', 'Any stage']]
    for (const b of stageBoards || []) for (const st of b.stages) opts.push([st.slug, `${b.name} · ${st.name}`])
    if (stored && !opts.some(([v]) => v === stored)) {
      opts.push([stored, stageBoards === null ? stored : `${stored} (not on an active board)`])
    }
    return opts
  }
  // PIPEBUILD.2d — goal stage: today's slugs first, then every studio stage not
  // already listed, labelled like the trigger picker.
  const goalStageOpts = () => {
    const opts = PIPELINE_SLUGS.map(v => [v, v])
    for (const b of stageBoards || []) for (const st of b.stages) {
      if (!opts.some(([v]) => v === st.slug)) opts.push([st.slug, `${b.name} · ${st.name}`])
    }
    return opts
  }
  const segmentOpts = () => {
    const opts = [['', 'Choose a segment…'], ...segments.map(s => [s.id, s.name])]
    const stored = tcfg.segment_id
    if (stored && !opts.some(([v]) => v === stored)) {
      opts.push([stored, segmentsState === 'ready' ? 'The segment already picked (no longer listed)' : 'The segment already picked'])
    }
    return opts
  }
  const touch = () => { setDirty(true); setFeedback(null) }
  const leaveJustSet = () => { if (justSet) { setJustSet(false); onJustSetSecret?.(null) } }
  const goalType = goal?.type || ''
  // Seed a value the moment a value-bearing type is picked, so the saved
  // config is never "type set, value missing" (which the runner treats as
  // unconfigured and never exits anyone on).
  const setGoalType = (t) => {
    const seed = t === 'pipeline_stage' ? { value: PIPELINE_SLUGS[0] }
      : t === 'membership_state' ? { value: 'active' }
        : {}
    setGoal(t === '' ? null : { type: t, ...seed }); touch()
  }
  const setCfg = (patch) => { setTcfg(prev => ({ ...prev, ...patch })); touch() }

  // ANNIVSAFE.1 — picking the anniversary trigger SEEDS from_field, the same
  // way setGoalType seeds a goal value above and for the same reason: an
  // operator who never touches the dropdown otherwise saves a trigger_config
  // with no from_field, and the runner's legacy default for that is
  // lead_created_at, the CRM import stamp. The dropdown shows what gets saved
  // before it is saved. An EXISTING sequence is left alone — showing it
  // joined_at when the runner will use lead_created_at would be a nicer lie
  // than the one this replaces, so those render the warning instead.
  const changeTrigger = (v) => {
    setTriggerType(v)
    if (v === 'anniversary') {
      setTcfg(prev => (prev?.from_field ? prev : { ...prev, from_field: SUGGESTED_ANNIVERSARY_FROM_FIELD }))
    }
    touch()
  }

  const annivFromField = tcfg.from_field || DEFAULT_ANNIVERSARY_FROM_FIELD
  const annivWarning = isUnreliableAnniversaryFromField(annivFromField)
    ? UNRELIABLE_ANNIVERSARY_FIELD_WARNINGS[annivFromField]
    : null
  const toggleSkipDay = (d) => {
    const cur = new Set(win.skip_days || [])
    cur.has(d) ? cur.delete(d) : cur.add(d)
    setWin({ ...win, skip_days: [...cur].sort((a, b) => a - b) }); touch()
  }

  const buildPayload = () => ({
    name: name || 'Untitled Sequence',
    status,
    description: description || null,
    goal_config: goal,
    send_window: windowOn ? win : null,
    re_enrolment_cooldown_days: Math.max(0, Math.min(3650, parseInt(cooldown, 10) || 0)),
    trigger_type: triggerType,
    trigger_config: tcfg || {},
    audience_filter: (audienceFilter?.filters?.length) ? audienceFilter : null,
    ...(triggerType === 'webhook' ? webhookSecretPatch(secretAction, secretDraft) : {}),
  })

  const save = async () => {
    setBusy('save')
    try {
      const payload = buildPayload()
      const res = await fetch(`/api/sequences/${sequence.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      const data = await res.json()
      if (data.success) {
        setDirty(false); setFeedback({ ok: true, text: 'Settings saved' })
        if (data.sequence) setSaved(data.sequence)
        if (data.sequence?.webhook_token) setWebhookToken(data.sequence.webhook_token)
        if (typeof data.sequence?.has_webhook_secret === 'boolean') setHasSecret(data.sequence.has_webhook_secret)
        // The typed/generated value stays visible until they leave the page
        // (they may still be copying it); a later save sends nothing.
        const sent = payload.webhook_secret
        if (typeof sent === 'string') { setSecretDraft(sent); setJustSet(true); onJustSetSecret?.(sent) }
        else if ('webhook_secret' in payload) { setJustSet(false); onJustSetSecret?.(null) }
        setSecretAction(null)
      } else setFeedback({ ok: false, text: data.error || 'Could not save settings' })
    } catch { setFeedback({ ok: false, text: 'Network error saving settings' }) } finally { setBusy(null) }
  }

  const regenerateToken = async () => {
    setBusy('rotate')
    try {
      const res = await fetch(`/api/sequences/${sequence.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trigger_type: 'webhook', rotate_webhook_token: true }) })
      const data = await res.json()
      if (data.success && data.sequence?.webhook_token) { setWebhookToken(data.sequence.webhook_token); setFeedback({ ok: true, text: 'New webhook URL generated' }) }
      else setFeedback({ ok: false, text: data.error || 'Could not regenerate' })
    } catch { setFeedback({ ok: false, text: 'Network error' }) } finally { setBusy(null) }
  }

  const webhookUrl = webhookToken ? `${origin}/api/webhooks/sequence/${webhookToken}` : null

  return (
    <section>
      <FoldHeader open={open} onToggle={() => setOpen(o => !o)} icon={SettingsIcon} label={<>Settings &amp; trigger</>}
        aside={dirty ? <span className="font-medium text-tone-apricot-ink">Unsaved changes</span> : null} />
      {open && (
        <div className="max-w-3xl space-y-6 px-4 pb-6 sm:px-6">
          <div className="grid gap-4 md:grid-cols-2">
            <Labeled label="Name"><Text value={name} onChange={v => { setName(v); touch() }} placeholder="Sequence name" /></Labeled>
            <Labeled label="Status">
              <Select value={status} onChange={v => { setStatus(v); touch() }} options={STATE_OPTIONS} />
            </Labeled>
          </div>

          {/* Trigger */}
          <div className={GROUP}>
            <h3 className={GROUP_TITLE}>Trigger</h3>
            <Labeled label="What starts this flow">
              <Select value={triggerType} onChange={changeTrigger} options={TRIGGER_OPTIONS} />
            </Labeled>
            {triggerType === 'audience_match' && (
              <p className={HELP}>
                The audience below becomes the enrolment rule. Publishing enrols <span className="font-semibold">nobody</span>:
                you start it once, from this page, after seeing how many people it would reach.
                From then on anyone who starts matching is enrolled automatically, within five
                minutes, and you never have to come back. Editing the audience asks you to confirm
                the new number before it starts again.
              </p>
            )}
            {triggerType === 'paid_trial_checkout_abandoned' && (
              <p className={HELP}>
                Starts when someone begins the €39 trial checkout on the /trial page and has not paid:
                the payment failed or ran out of time, or an hour has passed with no payment. Checked
                every two minutes. Each person is followed up at most once every 14 days, and anyone
                who already has or has had a trial here is left out. If they pay, they leave this flow
                straight away. Only checkouts abandoned after you switch this on are picked up.
                Emails and WhatsApp messages go only to people with marketing consent at this studio.
                Use <span className="font-mono">{'{{trial_resume_url}}'}</span> in an email for the link back to
                the trial page (it reopens their own checkout while that is still open). In a WhatsApp
                template, map a variable to <span className="font-mono">trial_resume_url</span>, or a link
                button ending <span className="font-mono">/trial?{'{{1}}'}</span> to{' '}
                <span className="font-mono">trial_resume_suffix</span>.
              </p>
            )}
            {triggerType === 'contact_created' && (
              <p className={HELP}>
                Fires when a lead is created by staff in the CRM, through the website form, by a
                connected agent, or in Glofox (new-lead webhook, within seconds). It does <span className="font-semibold">not</span> fire
                for CSV imports or the nightly Glofox bulk sync: those are mass-creates and would
                enrol everyone at once.
              </p>
            )}
            {(triggerType === 'booking_created' || triggerType === 'first_booking') && (
              <Labeled label="Event type ID" hint="Optional. Blank means any event type."><Text value={tcfg.event_type_id} onChange={v => setCfg({ event_type_id: v || undefined })} placeholder="event type id (optional)" /></Labeled>
            )}
            {triggerType === 'pipeline_stage_change' && (
              <div className="grid gap-4 md:grid-cols-2">
                <Labeled label="From stage"><Select value={tcfg.from_status || ''} onChange={v => setCfg({ from_status: v || undefined })} options={stageOptsFor(tcfg.from_status)} /></Labeled>
                <Labeled label="To stage"><Select value={tcfg.to_status || ''} onChange={v => setCfg({ to_status: v || undefined })} options={stageOptsFor(tcfg.to_status)} /></Labeled>
                {!tcfg.to_status && (
                  <p className="text-sm text-un1t-subtle md:col-span-2">{TO_STAGE_EMPTY_HINT}</p>
                )}
              </div>
            )}
            {triggerType === 'tag_added' && (
              <Labeled label="Tag" hint="Fires when this exact tag is added."><Text value={tcfg.tag} onChange={v => setCfg({ tag: v })} placeholder="e.g. trial_expired" /></Labeled>
            )}
            {triggerType === 'event_reminder' && (
              <div className="grid gap-4 md:grid-cols-2">
                <Labeled label="Hours before"><Num value={tcfg.hours_before ?? 24} onChange={v => setCfg({ hours_before: v })} max={2160} /></Labeled>
                <Labeled label="Event type ID" hint="Optional"><Text value={tcfg.event_type_id} onChange={v => setCfg({ event_type_id: v || undefined })} placeholder="optional" /></Labeled>
              </div>
            )}
            {(triggerType === 'segment_added' || triggerType === 'segment_removed') && (
              <div>
                <Labeled label="Segment" hint={segments.length ? 'A saved contact segment.' : null}>
                  <Select value={tcfg.segment_id || ''} onChange={v => setCfg({ segment_id: v || undefined })} options={segmentOpts()} />
                </Labeled>
                {segmentsState === 'loading' && <p className={`${HELP} mt-1`}>Loading the segments…</p>}
                {segmentsState === 'failed' && (
                  <p role="alert" className="mt-1 text-sm text-tone-rose-ink">The segments could not be loaded, so they are not listed. Reload to try again.</p>
                )}
                {segmentsState === 'ready' && segments.length === 0 && (
                  <p className={`${HELP} mt-1`}>No saved segments yet. <Link href="/contacts" className={TEXT_LINK}>Create one on Contacts</Link>, or gate by a contact attribute with the Audience conditions below.</p>
                )}
              </div>
            )}
            {triggerType === 'membership_state_change' && (
              <div className="grid gap-4 md:grid-cols-2">
                <Labeled label="From state"><Select value={tcfg.from_state || ''} onChange={v => setCfg({ from_state: v || undefined })} options={STATE_OPTS} /></Labeled>
                <Labeled label="To state" hint="e.g. → locked starts a dunning flow."><Select value={tcfg.to_state || ''} onChange={v => setCfg({ to_state: v || undefined })} options={STATE_OPTS} /></Labeled>
              </div>
            )}
            {triggerType === 'anniversary' && (
              <div className="space-y-2">
                <div className="grid gap-4 md:grid-cols-2">
                  <Labeled label="Anniversary of"><Select value={annivFromField} onChange={v => setCfg({ from_field: v })} options={ANNIV_FIELDS} /></Labeled>
                  <Labeled label="Days after"><Num value={tcfg.days_after ?? 365} onChange={v => setCfg({ days_after: v })} max={3650} /></Labeled>
                </div>
                {annivWarning && (
                  <p
                    data-testid="anniversary-field-warning"
                    className="flex items-start gap-2 rounded-lg bg-tone-apricot p-3 text-sm text-tone-apricot-ink"
                  >
                    <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <span>{annivWarning}</span>
                  </p>
                )}
              </div>
            )}
            {triggerType === 'inactivity' && (
              <div className="grid gap-4 md:grid-cols-2">
                <Labeled label="No activity on"><Select value={tcfg.signal || 'last_emailed_at'} onChange={v => setCfg({ signal: v })} options={INACT_SIGNALS} /></Labeled>
                <Labeled label="Days inactive"><Num value={tcfg.days_inactive ?? 30} onChange={v => setCfg({ days_inactive: v })} max={3650} /></Labeled>
              </div>
            )}
            {(triggerType === 'race_registered' || triggerType === 'race_finished') && (
              <Labeled label="Race event ID" hint="Optional. Blank means any race."><Text value={tcfg.race_event_id} onChange={v => setCfg({ race_event_id: v || undefined })} placeholder="optional" /></Labeled>
            )}
            {triggerType === 'achievement_unlocked' && (
              <Labeled label="Achievement rule slug" hint="Optional. Blank means any achievement."><Text value={tcfg.rule_slug} onChange={v => setCfg({ rule_slug: v || undefined })} placeholder="optional" /></Labeled>
            )}
            {triggerType === 'webhook' && (
              <div className="space-y-2">
                {webhookUrl ? (
                  <div>
                    <span className="mb-1 block text-sm font-medium text-un1t-text">Inbound webhook URL</span>
                    <code className="block break-all rounded-lg bg-un1t-control px-3 py-2.5 text-sm text-un1t-text">{webhookUrl}</code>
                    <div className="mb-4 mt-2 flex flex-wrap items-center gap-2">
                      <Button variant="secondary" size="sm" icon={Copy} className="max-md:h-11" title="Copy" onClick={() => navigator.clipboard?.writeText(webhookUrl)}>Copy</Button>
                      <Button variant="secondary" size="sm" icon={RefreshCw} className="max-md:h-11" title="Regenerate (invalidates the old URL)" onClick={regenerateToken} loading={busy === 'rotate'} disabled={busy !== null}>Regenerate</Button>
                      <span className={HELP}>Regenerating stops the old URL working straight away.</span>
                    </div>
                  </div>
                ) : (
                  <p className={HELP}>Save to generate the inbound webhook URL.</p>
                )}
                <Labeled
                  label="Shared secret"
                  hint={justSet
                    ? 'The sender puts it in the X-Webhook-Secret header.'
                    : hasSecret
                    ? 'A secret is set (hidden). Type or generate a new one to replace it.'
                    : 'Optional. The sender puts it in the X-Webhook-Secret header; leave it blank and the URL alone authenticates.'}
                >
                  <Text
                    value={secretDraft}
                    onChange={v => { setSecretDraft(v); setSecretAction(v.trim() ? 'replace' : null); leaveJustSet(); touch() }}
                    placeholder={hasSecret ? 'Saved (hidden). Type to replace.' : 'optional secret'}
                  />
                </Labeled>
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                  <button type="button" onClick={() => { setSecretDraft(newWebhookSecret()); setSecretAction('replace'); leaveJustSet(); touch() }} className={`${TEXT_LINK} min-h-[44px] text-sm`}>Generate new secret</button>
                  {hasSecret && secretAction !== 'clear' && (
                    <button type="button" onClick={() => { setSecretDraft(''); setSecretAction('clear'); leaveJustSet(); touch() }} className="min-h-[44px] text-sm font-medium text-un1t-danger underline underline-offset-4">Remove secret</button>
                  )}
                  {secretAction === 'clear' && (
                    <button type="button" onClick={() => setSecretAction(null)} className={`${TEXT_LINK} min-h-[44px] text-sm`}>Keep secret</button>
                  )}
                </div>
                {justSet && secretAction === null && (
                  <p className="text-sm text-tone-apricot-ink">{SECRET_JUST_SET_MESSAGE}</p>
                )}
                {secretAction === 'replace' && (
                  <p className="text-sm text-tone-apricot-ink">Copy this secret into the sending system now. Once you save and leave this page it is never shown again.{hasSecret ? ' Saving replaces the old one.' : ''}</p>
                )}
                {secretAction === 'clear' && (
                  <p className="text-sm text-tone-apricot-ink">The secret is removed when you save; the URL alone will authenticate.</p>
                )}
              </div>
            )}
          </div>

          {/* Audience — who is eligible to enter */}
          <div className={GROUP}>
            <div className="space-y-1">
              {/* SEQEXIT.1 — the old label said "who can enter", which is now the
                  wrong mental model: the same conditions also decide who STAYS. */}
              <h3 className={GROUP_TITLE}>Audience</h3>
              <p className={HELP}>Who this applies to. Only enrol contacts who match these conditions when the trigger fires. Leave empty to allow anyone.</p>
              <p className={HELP}>{AUDIENCE_CONTINUOUS_HINT}</p>
            </div>
            <AudienceBuilder locationId={sequence?.location_id} filter={audienceFilter || { logic: 'and', filters: [] }} onChange={f => { setAudienceFilter(f); touch() }} timeZone={locationTimeZone} />
            {/* FILTER-B.3 — a MATCHING count, deliberately not a send count.
                Since SEQEXIT.1 this filter is a continuing condition: it
                decides who enrols AND who stays, re-checked before every
                step. "N will receive it" would be a recipient count for a
                send that does not exist, so mode="matching" asks
                channel-agnostically and labels the number honestly. */}
            {sequence?.location_id && (
              <AudienceCount
                locationId={sequence.location_id}
                filter={audienceFilter || { logic: 'and', filters: [] }}
                mode="matching"
                onResult={(r) => setMatchingCount(r?.status === 'ready' && Number.isInteger(r.count) ? r.count : null)}
              />
            )}
            {/* SEQSTART.1 — the one place an audience-match flow is started. */}
            {triggerType === 'audience_match' && sequence?.id && (
              <AudienceMatchStart
                key={`${saved?.trigger_type}:${saved?.audience_seeded_at || ''}`}
                sequence={{ ...sequence, ...saved }}
                matchingCount={matchingCount}
                dirty={dirty || saved?.trigger_type !== 'audience_match'}
              />
            )}
          </div>

          {/* Goal */}
          <div className={GROUP}>
          <h3 className={GROUP_TITLE}>Goal</h3>
          <Labeled label="Leave the flow early when…" hint="The contact exits once this is met.">
            <Select value={goalType} onChange={setGoalType} options={[['', 'No goal'], ['pipeline_stage', 'Reaches a pipeline stage'], ['membership_state', 'Reaches a membership state'], ['tag_added', 'Gets a tag'], ['booked_since_enrolment', 'Books a class'], ['booking_made', 'Books an event']]} />
          </Labeled>
          {goalType === 'booked_since_enrolment' && (
            <p className={HELP}>
              Exits when the contact books a Glofox class <em>after</em> joining this sequence. Use this for
              any chase whose audience can include people who have trained here before: a “first booking”
              tag only ever fires once per contact, so it cannot end their chase.
            </p>
          )}
          {goalType === 'pipeline_stage' && (
            <Labeled label="Stage"><Select value={goal.value || PIPELINE_SLUGS[0]} onChange={v => { setGoal({ ...goal, value: v }); touch() }} options={goalStageOpts()} /></Labeled>
          )}
          {goalType === 'membership_state' && (
            <Labeled label="Membership state" hint="For a dunning flow, pick active: paying is a win, so the exit is recorded as “Goal met”, not a drop-out.">
              <Select value={goal.value || 'active'} onChange={v => { setGoal({ ...goal, value: v }); touch() }} options={GOAL_STATE_OPTS} />
            </Labeled>
          )}
          {goalType === 'tag_added' && (
            <Labeled label="Tag"><Text value={goal.tag} onChange={v => { setGoal({ ...goal, tag: v }); touch() }} placeholder="e.g. race_completed" /></Labeled>
          )}

          </div>

          {/* Send window */}
          <div className={GROUP}>
            <h3 className={GROUP_TITLE}>Sending hours</h3>
            <label className="flex min-h-[44px] items-center gap-3 text-sm font-medium text-un1t-text">
              <input type="checkbox" className="h-5 w-5 shrink-0 accent-un1t-accent" checked={windowOn} onChange={e => { setWindowOn(e.target.checked); touch() }} />
              Only send during set hours
            </label>
            {windowOn && (
              <div className="space-y-4">
                <div className="grid gap-4 md:grid-cols-2">
                  <Labeled label="From (hour, 0–23)"><Num value={win.start_hour} onChange={v => { setWin({ ...win, start_hour: v }); touch() }} max={23} /></Labeled>
                  <Labeled label="To (hour, 0–23)"><Num value={win.end_hour} onChange={v => { setWin({ ...win, end_hour: v }); touch() }} max={23} /></Labeled>
                </div>
                <div>
                  <span className="mb-1 block text-sm font-medium text-un1t-text">Days with no sending</span>
                  <div className="flex flex-wrap gap-2">
                    {DAYS.map((d, i) => (
                      <button key={i} type="button" onClick={() => toggleSkipDay(i)} aria-pressed={(win.skip_days || []).includes(i)}
                        className={chipClasses((win.skip_days || []).includes(i))}>{d}</button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className={GROUP}>
          <h3 className={GROUP_TITLE}>Joining again and notes</h3>
          <Labeled label="Re-enrolment cooldown (days)" hint={COOLDOWN_HINT}>
            <Num value={cooldown} onChange={v => { setCooldown(v); touch() }} max={3650} />
          </Labeled>
          <Labeled label="Internal note"><Area value={description} onChange={v => { setDescription(v); touch() }} rows={2} placeholder="Optional memo for your team" /></Labeled>

          </div>

          <div className="space-y-3 border-t border-un1t-border pt-5">
            {feedback && !feedback.ok && <NoteStrip>{feedback.text}</NoteStrip>}
            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={save} variant="primary" className="max-md:h-11" icon={Save} loading={busy === 'save'} disabled={!dirty || busy !== null}>Save settings</Button>
              {feedback?.ok && <span role="status" className="text-sm font-medium text-tone-mint-ink">{feedback.text}</span>}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
