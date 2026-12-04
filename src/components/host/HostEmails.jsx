'use client'

// HOST-EMAIL.3/.4 — the host portal's "Email your contacts" surface.
//
// .4 upgrades the composer to parity with the CRM communications editor:
//   - the same Unlayer visual designer (design + plain-text modes; the
//     design document round-trips via host_campaigns.design_json so drafts
//     reopen editable), and
//   - an audience picker: everyone, or confirmed attendees of ONE of the
//     host's events (resolved from registrations server-side at send time).
//
// The server still owns every send gate (verified sender, daily cap,
// consent/suppression, double-send CAS) and its 409 messages are
// user-facing, so they render inline verbatim. The unsubscribe footer is
// injected server-side after sanitization — nothing here can omit it.
//
// HOST-METRICS.1 — a sent/sending row's subject links to its report
// (HostEmailReport, at /host/emails/[id]) and the subline swaps in the
// per-send stats once the list API reports them.
//
// HOSTTHEME.1 — styled from the `host-*` theme tokens and the kit in
// host-ui.js, so it reads in both the light and the dark host theme.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { HOST_BTN_PRIMARY, HOST_BTN_PRIMARY_SM, HOST_BTN_SM, HOST_CHIP, HOST_CHIP_TONE, HOST_EYEBROW, HOST_HINT, HOST_LABEL, HOST_LIST, HOST_NOTICE, HOST_NOTICE_TONE, HOST_PANEL, HOST_SECTION } from '@/components/host/host-ui'
import {
  nextQuarterHour, isoToZonedInputs, zonedLocalToIso, scheduleLabelIn, scheduleZoneLabel, scheduleErrorCopy, TIME_OPTIONS,
} from '@/lib/host-schedule-time'
import HostEmailPreviewModal from './HostEmailPreviewModal.jsx'
import { DEFAULT_TZ } from '@shared/zoned-time'
import { PLATFORM_NAME } from '@/lib/brand-name'

/**
 * The list-row subline once a send has stats: "124 sent · 118 delivered ·
 * 41 opened · 9 clicked". Returns null (not a string) when stats are
 * absent — old rows, or a campaign predating HOST-METRICS.1 — so the caller
 * falls back to the coarser sent/recipient_count line.
 * @param {object|undefined} stats
 */
export function statsLine(stats) {
  if (!stats) return null
  const { sent = 0, delivered = 0, opened = 0, clicked = 0 } = stats
  return `${sent} sent · ${delivered} delivered · ${opened} opened · ${clicked} clicked`
}

/**
 * The list row's one-line status, per campaign state (HOST-SCHEDULE.1):
 * a scheduled row shows its fire time on the host's clock (TZ.9: the anchor
 * studio's zone); a draft the sweeper refused shows the reason in plain
 * words; anything sent keeps the stats line.
 * @param {object} c  campaign row from GET /api/host/emails
 * @param {string} [zone=DEFAULT_TZ]  the host's zone
 * @param {string} [brandName=PLATFORM_NAME]  the host's organisation (W1.S1c)
 */
export function rowSubline(c, zone = DEFAULT_TZ, brandName = PLATFORM_NAME) {
  if (c.status === 'scheduled') return `Scheduled for ${scheduleLabelIn(c.scheduled_for, zone)}`
  if (c.status === 'draft') {
    return c.schedule_error
      ? `Not sent. ${scheduleErrorCopy(c.schedule_error)}. Schedule it again or send it now.`
      : 'Not sent yet'
  }
  if (c.status === 'sending' && c.paused_reason) return `Paused. ${scheduleErrorCopy(c.paused_reason)}. Ask ${brandName}.`
  return statsLine(c.stats) || `${c.sent_count || 0}/${c.recipient_count ?? '—'} sent`
}

/** HOST-EMAILS.2 — fixed audience line for a reminder draft; '' otherwise. */
export function audienceSummary(c, campaignsById) {
  if (c?.audience_kind !== 'non_openers') return ''
  const parent = campaignsById?.get(c.audience_campaign_id)
  return parent?.subject ? `People who didn't open '${parent.subject}'` : "People who didn't open the original email"
}

/** The Send confirm text, per audience kind. */
export function sendConfirmCopy(c, audienceLabelText, campaignsById) {
  const typeNote = c?.email_type === 'utility' ? ' as a UTILITY email (reaches attendees regardless of marketing opt-in)' : ''
  if (c?.audience_kind === 'non_openers') return `Send this email to ${audienceSummary(c, campaignsById).replace(/^People/, 'people')}${typeNote}?`
  return `Send this email to ${audienceLabelText}${typeNote}?`
}

/**
 * What the schedule panel opens on: the row's own time when rescheduling,
 * else the next quarter hour at least 15 minutes out.
 * @param {object} c
 * @param {number} [nowMs=Date.now()]
 * @param {string} [zone=DEFAULT_TZ]  the host's zone
 */
export function schedulePanelDefaults(c, nowMs = Date.now(), zone = DEFAULT_TZ) {
  return (c?.scheduled_for && isoToZonedInputs(c.scheduled_for, zone)) || nextQuarterHour(nowMs, zone)
}

/**
 * Which row actions a campaign's status permits: a `sending` row is mid-send
 * and offers neither; `draft`/`scheduled` rows (still editable) offer both;
 * anything else (`sent`, `failed`) offers Duplicate only — there's no draft
 * left to delete.
 * @param {string} status
 */
export function rowActions(status) {
  if (status === 'sending') return { duplicate: false, delete: false }
  if (status === 'draft' || status === 'scheduled') return { duplicate: true, delete: true }
  return { duplicate: true, delete: false }
}

/**
 * HOST-EMAILS.2 — the whole design-mode decision `editDraft` makes when a
 * draft is opened, as one pure function so it can be tested (and so the
 * text-only branch can never again forget to clear state the designed
 * branch set).
 *
 * A designed draft ALWAYS opens in design mode. If the editor is up the
 * design loads immediately (`loadNow`); if it is not, the design waits in
 * `pendingDesign` and the composer says so. A draft with no design opens in
 * text mode with everything design-shaped cleared — pending design included,
 * because a stale pending design from a PREVIOUS draft would otherwise be
 * loaded into this one the moment the designer initialised, and a save would
 * then write the previous draft's design onto this one.
 *
 * @param {object|null} draft                   campaign row from GET /api/host/emails/[id]
 * @param {object}      [opts]
 * @param {boolean}     [opts.editorInited]     has window.unlayer.init() already run?
 * @param {boolean}     [opts.unlayerReady]     is the Unlayer script up (window.unlayer present)?
 * @param {string}      [opts.previousNotice]   current designerNotice ('' | 'loading' | 'failed')
 * @returns {{ mode: 'design'|'text', pendingDesign: object|null, notice: ''|'loading'|'failed', hasDesign: boolean, loadNow: boolean }}
 */
export function designStateForDraft(draft, { editorInited = false, unlayerReady = false, previousNotice = '' } = {}) {
  const design = draft?.design_json || null
  if (!design) return { mode: 'text', pendingDesign: null, notice: '', hasDesign: false, loadNow: false }
  const loadNow = Boolean(editorInited) && Boolean(unlayerReady)
  return {
    mode: 'design',
    pendingDesign: loadNow ? null : design,
    // A designer that already failed to load stays failed: telling the host
    // it is "loading" when the script is never coming would be a lie.
    notice: loadNow ? '' : (previousNotice === 'failed' ? 'failed' : 'loading'),
    hasDesign: true,
    loadNow,
  }
}

const STATUS_CHIP = {
  draft: HOST_CHIP_TONE.neutral,
  scheduled: HOST_CHIP_TONE.info,
  sending: HOST_CHIP_TONE.warn,
  sent: HOST_CHIP_TONE.ok,
  failed: HOST_CHIP_TONE.bad,
}

// The kit's chip, kept from shrinking in the subject line (the tone carries every colour).
const CHIP_BASE = `shrink-0 ${HOST_CHIP}`

const STATUS_LABEL = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  sending: 'Sending',
  sent: 'Sent',
  failed: 'Failed',
}

// The editor follows the host theme the portal wrapper carries (data-host-theme:
// light | dark | system). Read once when the designer starts.
export function unlayerThemeFor(el) {
  const host = el?.closest?.('[data-host-theme]')?.getAttribute('data-host-theme')
  if (host === 'light') return 'light'
  if (host === 'system' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: light)').matches) return 'light'
  return 'dark'
}

const UNLAYER_SRC = 'https://editor.unlayer.com/embed.js'
const EDITOR_DIV_ID = 'host-email-designer'
const EVENT_DRAFT_NOTICE = 'Draft created from your event. The short codes in angle brackets keep the layout and the booking link working: change the words between them, then press Preview as sent to see the email as it will arrive.'

// How long to wait for the embed script before telling the host it failed.
const UNLAYER_LOAD_TIMEOUT_MS = 15000

/**
 * @param {{ zone?: string }} props  zone: the host's anchor studio zone, resolved
 *   by the page (TZ.9); the composer shows and picks times on that clock.
 */
export default function HostEmails({ zone = DEFAULT_TZ, brandName = PLATFORM_NAME } = {}) {
  const [campaigns, setCampaigns] = useState(null) // null = loading
  const [audiences, setAudiences] = useState({ all_count: null, mailing_list_count: null, events: [] })
  const [subject, setSubject] = useState('')
  const [audienceEventId, setAudienceEventId] = useState('')
  const [emailType, setEmailType] = useState('marketing')
  const [mode, setMode] = useState('design') // 'design' | 'text'
  const [textBody, setTextBody] = useState('')
  const [editingId, setEditingId] = useState(null) // draft being edited (null = new)
  const [unlayerReady, setUnlayerReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [sendingId, setSendingId] = useState(null)
  const [testingId, setTestingId] = useState(null)
  const [loadingDraftId, setLoadingDraftId] = useState(null)
  const [schedulingId, setSchedulingId] = useState(null) // row whose schedule panel is open
  const [scheduleDate, setScheduleDate] = useState('')
  const [scheduleTime, setScheduleTime] = useState('')
  const [scheduleBusy, setScheduleBusy] = useState(false)
  const [schedulingBusyId, setSchedulingBusyId] = useState(null) // row whose Cancel/Edit/Change-time is mid-request
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const editorInited = useRef(false)
  // HOST-EMAILS.2 — reminder-draft audience, "designed draft waits for the
  // designer" state, preview-as-sent modal, and delete/duplicate row state.
  const [audienceCampaignId, setAudienceCampaignId] = useState(null) // parent id when editing a reminder draft, else null
  const pendingDesignRef = useRef(null)
  const [designerNotice, setDesignerNotice] = useState('') // '' | 'loading' | 'failed'
  const [designDropped, setDesignDropped] = useState(false)
  const [hasDesign, setHasDesign] = useState(false) // does the draft being edited actually carry a design_json?
  const [preview, setPreview] = useState(null) // { html, width } or null
  const [previewBusy, setPreviewBusy] = useState(false)
  const [rowBusyId, setRowBusyId] = useState(null) // delete/duplicate in flight
  const searchParams = useSearchParams()
  const router = useRouter()

  const campaignsById = useMemo(() => new Map((campaigns || []).map((c) => [c.id, c])), [campaigns])

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/host/emails', { cache: 'no-store' })
      const json = await res.json().catch(() => ({}))
      if (res.ok && json.success) setCampaigns(json.data || [])
      else setCampaigns([])
    } catch {
      setCampaigns([])
    }
  }, [])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    fetch('/api/host/emails/audiences', { cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => { if (j?.success) setAudiences(j.data) })
      .catch(() => {})
  }, [])

  // HOST-EMAILS.2 — the reminder report page navigates here after creating
  // a non-openers draft.
  // Once ?open / ?notice have been handled the URL is cleaned (one
  // router.replace) so a reload neither reopens the draft nor repeats the
  // notice. The notice state survives: nothing here clears it.
  const urlCleanedRef = useRef(false)
  const cleanUrl = () => {
    if (urlCleanedRef.current) return
    urlCleanedRef.current = true
    router.replace('/host/emails')
  }
  useEffect(() => {
    const wanted = searchParams?.get('notice')
    if (wanted === 'reminder') setNotice('Reminder draft created. Edit it, test it, then send or schedule.')
    if (wanted === 'event') setNotice(EVENT_DRAFT_NOTICE)
    // With ?open present the open effect below cleans the URL, after the list loads.
    if ((wanted === 'reminder' || wanted === 'event') && !searchParams.get('open')) cleanUrl()
  }, [searchParams]) // eslint-disable-line react-hooks/exhaustive-deps

  // HOSTPORTAL.4 — the Promote tab's "Write an email about this event" lands
  // on ?open=<draft id>. Open it ONCE, after the list has loaded, through the
  // same function the row's Edit uses. An id that is not one of this host's
  // drafts is left alone. editDraft clears the notice, so it is set again after.
  const openHandledRef = useRef(false)
  useEffect(() => {
    const id = searchParams?.get('open')
    if (!id || openHandledRef.current || campaigns === null) return
    openHandledRef.current = true
    if (campaignsById.get(id)?.status !== 'draft') { cleanUrl(); return }
    const wantsNotice = searchParams.get('notice') === 'event'
    editDraft(id).then((opened) => {
      if (opened && wantsNotice) setNotice(EVENT_DRAFT_NOTICE)
      cleanUrl()
    })
  }, [campaigns, campaignsById, searchParams]) // eslint-disable-line react-hooks/exhaustive-deps

  // Load the Unlayer embed script once; fall back to plain text if it never
  // arrives (blocked network, script error) so the host can always write.
  useEffect(() => {
    if (typeof window === 'undefined') return
    if (window.unlayer) { setUnlayerReady(true); return }
    const existing = document.querySelector(`script[src="${UNLAYER_SRC}"]`)
    const script = existing || document.createElement('script')
    let loaded = false
    let timer
    // A script that arrives AFTER the timeout already showed 'failed': take
    // that notice back down, or it sits over a working editor (a parked
    // design keeps 'loading' until the init effect loads it and clears it).
    const onLoad = () => {
      loaded = true
      clearTimeout(timer)
      setUnlayerReady(true)
      setDesignerNotice((n) => (n === 'failed' ? (pendingDesignRef.current ? 'loading' : '') : n))
    }
    const onError = () => { clearTimeout(timer); setDesignerNotice('failed'); if (!pendingDesignRef.current) setMode('text') }
    script.addEventListener('load', onLoad)
    script.addEventListener('error', onError)
    if (!existing) {
      script.src = UNLAYER_SRC
      script.async = true
      document.body.appendChild(script)
    }
    // A tag that is ALREADY in the DOM has usually already fired its `load`
    // event, and it will not fire again for this listener — so the designer
    // would sit on "Loading the designer..." forever. Same shape if the
    // network stalls the request. Give it a bounded wait, then say so.
    timer = setTimeout(() => {
      if (!loaded && !window.unlayer) setDesignerNotice('failed')
    }, UNLAYER_LOAD_TIMEOUT_MS)
    return () => {
      clearTimeout(timer)
      script.removeEventListener('load', onLoad)
      script.removeEventListener('error', onError)
    }
  }, [])

  // Init the designer when the script is up and design mode is showing.
  useEffect(() => {
    if (!unlayerReady || mode !== 'design') return
    if (editorInited.current) return
    const el = document.getElementById(EDITOR_DIV_ID)
    if (!el || !window.unlayer) return
    window.unlayer.init({
      id: EDITOR_DIV_ID,
      displayMode: 'email',
      appearance: { theme: unlayerThemeFor(el) },
      // HOST-EMAIL.6 — the variables guide: Unlayer's built-in merge-tags
      // picker, limited to the tags the host send path substitutes.
      mergeTags: [
        { name: 'First name', value: '{{first_name}}' },
        { name: 'Last name', value: '{{last_name}}' },
        { name: 'Full name', value: '{{name}}' },
        { name: 'Email', value: '{{email}}' },
      ],
    })
    editorInited.current = true
    if (pendingDesignRef.current) {
      try { window.unlayer.loadDesign(pendingDesignRef.current) } catch { /* stale design doc */ }
      pendingDesignRef.current = null
      setDesignerNotice('')
    }
  }, [unlayerReady, mode])

  // The editor may already be initialised (from an earlier draft) by the
  // time a new draft with a pending design is opened — load it then too.
  useEffect(() => {
    if (!unlayerReady || !editorInited.current || !window.unlayer || !pendingDesignRef.current) return
    try { window.unlayer.loadDesign(pendingDesignRef.current) } catch { /* stale design doc */ }
    pendingDesignRef.current = null
    setDesignerNotice('')
  }, [unlayerReady, mode])

  function exportDesign() {
    return new Promise((resolve, reject) => {
      if (!window.unlayer) return reject(new Error('Designer not loaded'))
      try {
        window.unlayer.exportHtml((data) => resolve(data || {}))
      } catch (e) {
        reject(e)
      }
    })
  }

  // Wipe the designer canvas. Whenever the composer stops showing a design
  // (new email, or a draft that has no design_json) the editor must be
  // blanked, or the PREVIOUS draft's design stays on screen and a save
  // exports it onto the draft now being edited.
  function blankEditor() {
    if (!editorInited.current || typeof window === 'undefined' || !window.unlayer) return
    try {
      if (typeof window.unlayer.loadBlankTemplate === 'function') window.unlayer.loadBlankTemplate()
      else window.unlayer.loadDesign({ body: { rows: [] } })
    } catch { /* leave whatever design is showing */ }
  }

  function resetComposer() {
    setSubject('')
    setTextBody('')
    setAudienceEventId('')
    setEmailType('marketing')
    setEditingId(null)
    pendingDesignRef.current = null
    setDesignerNotice('')
    setDesignDropped(false)
    setHasDesign(false)
    setAudienceCampaignId(null)
    blankEditor()
  }

  // HOST-EMAILS.2 — deliberately drop a loaded/pending design and switch to
  // plain text. "Edit as text instead" is the only way in: a designed draft
  // always opens in design mode (Step 3f below).
  function dropDesign() {
    if (!window.confirm('This drops the saved design and keeps only the HTML.')) return
    pendingDesignRef.current = null
    setDesignerNotice('')
    setDesignDropped(true)
    setHasDesign(false)
    setMode('text')
  }

  async function editDraft(id) {
    setError('')
    setNotice('')
    setLoadingDraftId(id)
    try {
      const res = await fetch(`/api/host/emails/${id}`, { cache: 'no-store' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setError(json.error || 'Could not open the draft.')
        return false
      }
      const c = json.data
      setEditingId(c.id)
      setSubject(c.subject || '')
      setAudienceEventId(c.audience_kind === 'mailing_list' ? '__mailing_list__' : (c.audience_event_id || ''))
      setEmailType(c.email_type === 'utility' ? 'utility' : 'marketing')
      setAudienceCampaignId(c.audience_kind === 'non_openers' ? c.audience_campaign_id || null : null)
      setDesignDropped(false)
      setTextBody(c.body_html || '')
      // HOST-EMAILS.2 — one decision, in designStateForDraft (tested there).
      // A designed draft ALWAYS opens in design mode: if the designer is not
      // up yet the design waits in pendingDesignRef and loads the moment the
      // editor initialises; text mode is only ever reached through "Edit as
      // text instead", or by opening a draft that has no design at all.
      const next = designStateForDraft(c, {
        editorInited: editorInited.current,
        unlayerReady: typeof window !== 'undefined' && Boolean(window.unlayer),
        previousNotice: designerNotice,
      })
      setMode(next.mode)
      setHasDesign(next.hasDesign)
      if (next.loadNow) {
        try { window.unlayer.loadDesign(c.design_json) } catch { /* stale design doc */ }
      } else if (!next.hasDesign) {
        // No design on THIS draft: drop any design still parked for another
        // one and clear the canvas, so nothing of the previous draft can be
        // loaded in later or exported over this draft on save.
        blankEditor()
      }
      pendingDesignRef.current = next.pendingDesign
      setDesignerNotice(next.notice)
      document.getElementById('host-email-subject')?.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
      return true
    } catch {
      setError('Could not open the draft.')
      return false
    } finally {
      setLoadingDraftId(null)
    }
  }

  async function saveDraft(e) {
    e.preventDefault()
    setError('')
    setNotice('')
    setBusy(true)
    try {
      let body = textBody
      let designJson = null
      if (mode === 'design') {
        const exported = await exportDesign()
        body = exported.html || ''
        designJson = exported.design || null
        if (!body.trim()) {
          setError('The design is empty — add some content first.')
          return
        }
      }
      const payload = {
        subject,
        body,
        design_json: designJson,
        audience_kind: audienceCampaignId ? 'non_openers' : (audienceEventId === '__mailing_list__' ? 'mailing_list' : (audienceEventId ? 'event' : 'all')),
        audience_event_id: audienceCampaignId ? null : (audienceEventId && audienceEventId !== '__mailing_list__' ? audienceEventId : null),
        audience_campaign_id: audienceCampaignId,
        email_type: emailType,
      }
      const res = await fetch(editingId ? `/api/host/emails/${editingId}` : '/api/host/emails', {
        method: editingId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setError(json.error || 'Could not save the email.')
        return
      }
      resetComposer()
      setNotice('Draft saved — press Send when you’re ready.')
      await load()
    } catch {
      setError('Could not save the email.')
    } finally {
      setBusy(false)
    }
  }

  function audienceLabel(id) {
    if (!id) {
      return audiences.all_count == null
        ? 'all your emailable contacts'
        : `all ${audiences.all_count} contacts (where emailable)`
    }
    if (id === '__mailing_list__') {
      return audiences.mailing_list_count == null
        ? 'your mailing-list signups'
        : `your ${audiences.mailing_list_count} mailing-list signups (where emailable)`
    }
    const ev = audiences.events.find((x) => x.id === id)
    return ev ? `attendees of ${ev.name} (${ev.race_date})` : 'the selected event’s attendees'
  }

  // HOST-EMAIL.10 — a test goes to the signed-in person's own address and to
  // no other (the route decides the address; nothing is typed here).
  async function sendTest(id) {
    if (!window.confirm('Send a test copy of this email to your own email address?')) return
    setError('')
    setNotice('')
    setTestingId(id)
    try {
      const res = await fetch(`/api/host/emails/${id}/send-test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setError(json.error || 'Could not send the test email.')
        return
      }
      const to = json.data?.to || ''
      setNotice(`Test sent to ${to}. This draft is unchanged and nobody on your list was emailed.`)
    } catch {
      setError('Could not send the test email.')
    } finally {
      setTestingId(null)
    }
  }

  async function send(c) {
    const audienceLabelText = audienceLabel(c.audience_kind === 'mailing_list' ? '__mailing_list__' : (c.audience_event_id || ''))
    if (!window.confirm(sendConfirmCopy(c, audienceLabelText, campaignsById))) return
    setError('')
    setNotice('')
    setSendingId(c.id)
    try {
      const res = await fetch(`/api/host/emails/${c.id}/send`, { method: 'POST' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        // The 409 messages ("Daily send limit reached.", "No emailable
        // contacts.", "Sending is not enabled — …") are user-facing.
        setError(json.error || 'Could not send the email.')
        return
      }
      const n = json.data?.recipient_count || 0
      setNotice(`Sending to ${n} contact${n === 1 ? '' : 's'} — this takes a few minutes.`)
      await load()
    } catch {
      setError('Could not send the email.')
    } finally {
      setSendingId(null)
    }
  }

  // HOST-EMAILS.2 — preview as sent: same HTML the recipient's inbox gets
  // (unsubscribe footer included), rendered in a sandboxed iframe so nothing
  // in the design can run script or navigate the host portal.
  async function previewAsSent() {
    setError('')
    setPreviewBusy(true)
    try {
      let body = textBody
      if (mode === 'design') {
        const exported = await exportDesign()
        body = exported.html || ''
      }
      if (!body.trim()) { setError('Add some content first.'); return }
      const res = await fetch('/api/host/emails/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subject, body_html: body }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) { setError(json.error || 'Could not build the preview.'); return }
      setPreview({ html: json.data.html, width: 375 })
    } catch {
      setError('Could not build the preview.')
    } finally {
      setPreviewBusy(false)
    }
  }

  const closePreview = useCallback(() => setPreview(null), [])
  const setPreviewWidth = useCallback((width) => setPreview((p) => (p ? { ...p, width } : p)), [])

  async function deleteCampaign(c) {
    if (!window.confirm(`Delete "${c.subject}"? This cannot be undone.`)) return
    setError('')
    setNotice('')
    setRowBusyId(c.id)
    try {
      const res = await fetch(`/api/host/emails/${c.id}`, { method: 'DELETE' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) { setError(json.error || 'Could not delete the email.'); await load(); return }
      if (editingId === c.id) resetComposer()
      setNotice('Email deleted.')
      await load()
    } catch {
      // The request may have deleted the row before the network gave out, so
      // never leave a phantom row on screen: re-read the list either way.
      setError('Could not delete the email.')
      await load()
    } finally {
      setRowBusyId(null)
    }
  }

  async function duplicateCampaign(c) {
    setError('')
    setNotice('')
    setRowBusyId(c.id)
    try {
      const res = await fetch(`/api/host/emails/${c.id}/duplicate`, { method: 'POST' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) { setError(json.error || 'Could not duplicate the email.'); return }
      setNotice(`Draft created: ${json.data?.subject || 'Copy'}.`)
      await load()
    } catch {
      setError('Could not duplicate the email.')
    } finally {
      setRowBusyId(null)
    }
  }

  // HOST-SCHEDULE.1 — schedule panel + scheduled-row actions.
  function openSchedule(c) {
    setError('')
    setNotice('')
    const d = schedulePanelDefaults(c, Date.now(), zone)
    setScheduleDate(d.date)
    setScheduleTime(d.time)
    setSchedulingId(c.id)
  }

  async function confirmSchedule(id) {
    setError('')
    setNotice('')
    const iso = zonedLocalToIso(scheduleDate, scheduleTime, zone)
    if (!iso) { setError('Pick a valid date and time.'); return }
    setScheduleBusy(true)
    try {
      const res = await fetch(`/api/host/emails/${id}/schedule`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scheduled_for: iso }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setError(json.error || 'Could not schedule the email.')
        return
      }
      setSchedulingId(null)
      setNotice(`Scheduled for ${scheduleLabelIn(json.data?.scheduled_for || iso, zone)}.`)
      await load()
    } catch {
      setError('Could not schedule the email.')
    } finally {
      setScheduleBusy(false)
    }
  }

  // Returns true when the row is a draft again (so callers can chain).
  async function unschedule(id) {
    setError('')
    setNotice('')
    try {
      const res = await fetch(`/api/host/emails/${id}/unschedule`, { method: 'POST' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setError(json.error || 'Could not cancel the schedule.')
        await load() // a 409 means it already fired: show the real state
        return false
      }
      await load()
      return true
    } catch {
      setError('Could not cancel the schedule.')
      return false
    }
  }

  async function cancelSchedule(id) {
    if (!window.confirm('Cancel this scheduled send? The email goes back to your drafts.')) return
    setSchedulingId(null)
    setSchedulingBusyId(id)
    try {
      if (await unschedule(id)) setNotice('Schedule cancelled.')
    } finally {
      setSchedulingBusyId(null)
    }
  }

  async function editScheduled(id) {
    if (!window.confirm('Editing cancels the scheduled send. You can schedule it again after saving.')) return
    setSchedulingId(null)
    setSchedulingBusyId(id)
    try {
      if (await unschedule(id)) await editDraft(id)
    } finally {
      setSchedulingBusyId(null)
    }
  }

  const inputBase =
    'rounded-lg border border-host-edge bg-host-input px-3 py-2 text-sm text-host-text ' +
    'placeholder:text-host-faint focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-host-accent'
  const input = `w-full ${inputBase}`
  const btnSecondary = HOST_BTN_SM
  const btnPrimary = HOST_BTN_PRIMARY_SM

  return (
    <div>
      {(error || notice) && (
        <div
          className={`mt-4 ${HOST_NOTICE} ${error ? HOST_NOTICE_TONE.bad : HOST_NOTICE_TONE.ok}`}
        >
          {error || notice}
        </div>
      )}

      <section className="mt-6">
        <div className="flex items-center justify-between mb-3">
          <h2 className={HOST_SECTION}>
            {editingId ? 'Edit draft' : 'New email'}
          </h2>
          {editingId && (
            <button
              type="button"
              onClick={resetComposer}
              className="text-xs text-host-hint hover:text-host-text"
            >
              Discard changes · start a new email
            </button>
          )}
        </div>
        <form onSubmit={saveDraft} className={`${HOST_PANEL} space-y-3`}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="host-email-subject" className={`${HOST_LABEL} mb-1`}>Subject</label>
              <input
                id="host-email-subject"
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                maxLength={200}
                required
                placeholder="e.g. Early-bird tickets are live"
                className={input}
              />
            </div>
            <div>
              <label htmlFor="host-email-audience" className={`${HOST_LABEL} mb-1`}>Send to</label>
              {audienceCampaignId ? (
                <>
                  <input
                    type="text"
                    id="host-email-audience"
                    readOnly
                    value={audienceSummary({ audience_kind: 'non_openers', audience_campaign_id: audienceCampaignId }, campaignsById)}
                    aria-describedby="host-email-audience-note"
                    className={input}
                  />
                  <p id="host-email-audience-note" className={`${HOST_HINT} mt-0.5`}>Resolved when you send: anyone who has opened since then is left out. Duplicate this email to pick a different audience.</p>
                </>
              ) : (
                <select
                  id="host-email-audience"
                  value={audienceEventId}
                  onChange={(e) => setAudienceEventId(e.target.value)}
                  className={input}
                >
                  <option value="">
                    Everyone{audiences.all_count != null ? ` (${audiences.all_count})` : ''}
                  </option>
                  <option value="__mailing_list__">
                    Mailing list signups{audiences.mailing_list_count != null ? ` (${audiences.mailing_list_count})` : ''}
                  </option>
                  {audiences.events.map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      Attended · {ev.name} — {ev.race_date} ({ev.count})
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          <div>
            <span className={`${HOST_LABEL} mb-1`}>Email type</span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setEmailType('marketing')}
                className={`flex-1 rounded-lg border px-3 py-2 text-left ${emailType === 'marketing' ? 'border-host-accent bg-host-hover' : 'border-host-edge hover:bg-host-hover'}`}
              >
                <span className="block text-sm font-semibold">Marketing</span>
                <span className={`block ${HOST_HINT} mt-0.5`}>Promotions and news. Only goes to contacts opted in to marketing.</span>
              </button>
              <button
                type="button"
                onClick={() => setEmailType('utility')}
                className={`flex-1 rounded-lg border px-3 py-2 text-left ${emailType === 'utility' ? 'border-host-accent bg-host-hover' : 'border-host-edge hover:bg-host-hover'}`}
              >
                <span className="block text-sm font-semibold">Utility</span>
                <span className={`block ${HOST_HINT} mt-0.5`}>Operational info for one event's attendees — time changes, instructions. Reaches them regardless of marketing opt-in, so pick that event under Send to.</span>
              </button>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <span className={HOST_LABEL}>Message</span>
              <div className="flex gap-1 text-[11px]">
                <button
                  type="button"
                  onClick={() => setMode('design')}
                  disabled={!unlayerReady}
                  className={`rounded px-2 py-0.5 ${mode === 'design' ? 'bg-host-panel text-host-text font-semibold ring-1 ring-host-edge' : 'text-host-hint hover:text-host-text'} disabled:opacity-40`}
                >
                  Design
                </button>
                <button
                  type="button"
                  onClick={() => ((pendingDesignRef.current || (hasDesign && mode === 'design' && !designDropped)) ? dropDesign() : setMode('text'))}
                  className={`rounded px-2 py-0.5 ${mode === 'text' ? 'bg-host-panel text-host-text font-semibold ring-1 ring-host-edge' : 'text-host-hint hover:text-host-text'}`}
                >
                  Plain text
                </button>
              </div>
            </div>

            {mode === 'design' ? (
              <div className="rounded-lg overflow-hidden border border-host-edge bg-host-panel">
                {/* Unlayer's iframe sizes to 100% of its container, so the
                    container needs a DEFINITE height — min-height alone lets
                    the iframe collapse (squashed toolbar + dead space). */}
                <div id={EDITOR_DIV_ID} style={{ height: 620 }}>
                  {(!unlayerReady || designerNotice) && (
                    <div className="p-4 text-sm text-host-hint">
                      <p>{designerNotice === 'failed' ? 'The designer could not load. Reload the page, or edit as text (this drops the design).' : 'Loading the designer…'}</p>
                      {designerNotice !== '' && (
                        <button type="button" onClick={dropDesign} className="mt-2 text-xs underline text-host-label hover:text-host-text">Edit as text instead</button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <textarea
                id="host-email-body"
                value={textBody}
                onChange={(e) => setTextBody(e.target.value)}
                maxLength={20000}
                required
                rows={8}
                placeholder="Write your email…"
                className={input}
              />
            )}
            <p className={`${HOST_HINT} mt-1`}>
              Sent with your sender name and an unsubscribe link added automatically.
              {' '}Personalise with variables: {'{{first_name}}'}, {'{{last_name}}'}, {'{{name}}'}, {'{{email}}'} — in the designer they&apos;re under the text toolbar&apos;s merge-tags menu.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={busy}
              className={HOST_BTN_PRIMARY}
            >
              {busy ? 'Saving…' : editingId ? 'Save changes' : 'Save draft'}
            </button>
            <button type="button" onClick={previewAsSent} disabled={previewBusy} className={btnSecondary}>
              {previewBusy ? 'Building…' : 'Preview as sent'}
            </button>
          </div>
        </form>
      </section>

      <section className="mt-8">
        <h2 className={`${HOST_EYEBROW} mb-3`}>Your emails</h2>
        {campaigns === null ? (
          <p className="text-host-hint text-sm">Loading…</p>
        ) : campaigns.length === 0 ? (
          <p className="text-host-hint text-sm">No emails yet — write your first one above.</p>
        ) : (
          <ul className={`${HOST_LIST} overflow-hidden`}>
            {campaigns.map((c) => {
              const chip = STATUS_CHIP[c.status] || HOST_CHIP_TONE.neutral
              const actions = rowActions(c.status)
              return (
                <li key={c.id} className="px-4 py-3">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 font-medium">
                        {c.status === 'draft' || c.status === 'scheduled' ? (
                          <span className="truncate">{c.subject}</span>
                        ) : (
                          <Link href={`/host/emails/${c.id}`} className="truncate hover:underline">{c.subject}</Link>
                        )}
                        <span className={`${CHIP_BASE} ${chip}`}>
                          {STATUS_LABEL[c.status] || c.status}
                        </span>
                        {c.status === 'draft' && c.schedule_error && (
                          <span className={`${CHIP_BASE} ${HOST_CHIP_TONE.warn}`}>
                            Not sent
                          </span>
                        )}
                        {c.email_type === 'utility' && (
                          <span className={`${CHIP_BASE} ${HOST_CHIP_TONE.info}`}>
                            Utility
                          </span>
                        )}
                        {c.stats?.failed > 0 && (
                          <span className={`${CHIP_BASE} ${HOST_CHIP_TONE.warn}`}>
                            {c.stats.failed} failed
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-host-hint mt-0.5">
                        {rowSubline(c, zone, brandName)}
                        {c.audience_kind === 'non_openers' && (
                          <span className="text-host-hint"> · {audienceSummary(c, campaignsById)}</span>
                        )}
                        {c.status !== 'scheduled' && (
                          <>
                            {' · '}
                            {(c.sent_at || c.created_at || '').slice(0, 10) || '—'}
                          </>
                        )}
                      </p>
                    </div>
                    <div className="shrink-0 flex flex-wrap items-center gap-2 sm:gap-3">
                      {c.status === 'draft' && (
                        <div className="shrink-0 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => editDraft(c.id)}
                            disabled={loadingDraftId === c.id || rowBusyId === c.id}
                            className={btnSecondary}
                          >
                            {loadingDraftId === c.id ? 'Opening…' : 'Edit'}
                          </button>
                          <button
                            type="button"
                            onClick={() => sendTest(c.id)}
                            disabled={testingId === c.id || rowBusyId === c.id}
                            className={btnSecondary}
                          >
                            {testingId === c.id ? 'Sending…' : 'Test'}
                          </button>
                          <button
                            type="button"
                            onClick={() => (schedulingId === c.id ? setSchedulingId(null) : openSchedule(c))}
                            disabled={rowBusyId === c.id}
                            aria-expanded={schedulingId === c.id}
                            aria-controls={`schedule-panel-${c.id}`}
                            className={btnSecondary}
                          >
                            Schedule
                          </button>
                          <button
                            type="button"
                            onClick={() => send(c)}
                            disabled={sendingId === c.id || rowBusyId === c.id}
                            className={btnPrimary}
                          >
                            {sendingId === c.id ? 'Sending…' : 'Send'}
                          </button>
                        </div>
                      )}
                      {c.status === 'scheduled' && (
                        <div className="shrink-0 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => (schedulingId === c.id ? setSchedulingId(null) : openSchedule(c))}
                            disabled={schedulingBusyId === c.id || rowBusyId === c.id}
                            aria-expanded={schedulingId === c.id}
                            aria-controls={`schedule-panel-${c.id}`}
                            className={btnSecondary}
                          >
                            Change time
                          </button>
                          <button
                            type="button"
                            onClick={() => editScheduled(c.id)}
                            disabled={loadingDraftId === c.id || schedulingBusyId === c.id || rowBusyId === c.id}
                            className={btnSecondary}
                          >
                            {schedulingBusyId === c.id || loadingDraftId === c.id ? 'Opening…' : 'Edit'}
                          </button>
                          <button
                            type="button"
                            onClick={() => cancelSchedule(c.id)}
                            disabled={schedulingBusyId === c.id || rowBusyId === c.id}
                            className="rounded-lg border border-host-bad-edge text-host-bad text-xs font-semibold px-3 py-1.5 hover:bg-host-bad-bg disabled:opacity-50"
                          >
                            {schedulingBusyId === c.id ? 'Cancelling…' : 'Cancel'}
                          </button>
                        </div>
                      )}
                      {(actions.duplicate || actions.delete) && (
                        <div className="shrink-0 flex items-center gap-2">
                          {actions.duplicate && (
                            <button
                              type="button"
                              onClick={() => duplicateCampaign(c)}
                              disabled={rowBusyId === c.id}
                              className="text-xs text-host-hint hover:text-host-text disabled:opacity-50"
                            >
                              {rowBusyId === c.id ? 'Duplicating…' : 'Duplicate'}
                            </button>
                          )}
                          {actions.delete && (
                            <button
                              type="button"
                              onClick={() => deleteCampaign(c)}
                              disabled={rowBusyId === c.id}
                              className="text-xs text-host-bad hover:underline disabled:opacity-50"
                            >
                              {rowBusyId === c.id ? 'Working…' : 'Delete'}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                  {schedulingId === c.id && (c.status === 'draft' || c.status === 'scheduled') && (
                    <div
                      id={`schedule-panel-${c.id}`}
                      className="mt-3 rounded-lg border border-host-border bg-host-well p-3 flex flex-wrap items-end gap-3"
                    >
                      <label className="block text-xs text-host-label">
                        Date
                        <input
                          type="date"
                          value={scheduleDate}
                          min={isoToZonedInputs(Date.now(), zone).date}
                          onChange={(e) => setScheduleDate(e.target.value)}
                          className={`${inputBase} mt-1`}
                        />
                      </label>
                      <label className="block text-xs text-host-label">
                        Time ({scheduleZoneLabel(zone)})
                        <select
                          value={scheduleTime}
                          onChange={(e) => setScheduleTime(e.target.value)}
                          className={`${inputBase} mt-1`}
                        >
                          {TIME_OPTIONS.map((t) => <option key={t} value={t}>{t}</option>)}
                        </select>
                      </label>
                      <button
                        type="button"
                        onClick={() => confirmSchedule(c.id)}
                        disabled={scheduleBusy}
                        className={btnPrimary}
                      >
                        {scheduleBusy ? 'Saving…' : 'Confirm'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSchedulingId(null)}
                        className="text-xs text-host-hint hover:text-host-text px-2 py-2"
                      >
                        Close
                      </button>
                      <p className={`basis-full ${HOST_HINT} mt-1`}>
                        Starts sending within a few minutes of this time. Every check (sender, list, daily limit) runs again then.
                      </p>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {preview && (
        <HostEmailPreviewModal
          html={preview.html}
          width={preview.width}
          onWidth={setPreviewWidth}
          onClose={closePreview}
        />
      )}
    </div>
  )
}
