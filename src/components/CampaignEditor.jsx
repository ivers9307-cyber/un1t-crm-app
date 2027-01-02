'use client'

import { useState, useRef, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { campaignPath, campaignRequest } from '@/lib/campaign-route-client'
import { isoToLocalDatetime, localDatetimeToIso } from '@/lib/datetime-local'
import SendDetailHeader from './communications/SendDetailHeader'
import SendQuietHoursNotice from './communications/SendQuietHoursNotice'
import { stripUnsetFilterRows } from '@/lib/audience-filter'
import { isCampaignContentEditable, campaignLockedReason } from '@/lib/campaign-editability'
import { useLocationBrand } from './use-location-brand'
import { useUnlayerEditor } from './communications/useUnlayerEditor'
import { resendWaitValid } from './communications/ResendSettings'
import SendTabs from './communications/SendTabs'
import { sendTone } from './communications/SendStatusPill'
import { useOnce } from './communications/use-once'
import { useAsk } from './use-ask'
import { askPastDate } from './template-date-ask'
import NoteStrip from './NoteStrip'
import { Tag } from '@/components/ui'
import { neverAnswered, notKnown, readAnswer, SAVE_NOT_KNOWN } from '@/lib/send-answer'
import EditorActions from './campaign-editor/EditorActions'
import { ScheduleTray, TestTray } from './campaign-editor/EditorTrays'
import DesignTab from './campaign-editor/DesignTab'
import AudienceTab from './campaign-editor/AudienceTab'
import SettingsTab from './campaign-editor/SettingsTab'

// One POST per pause, not one per keystroke.
const COUNT_DEBOUNCE_MS = 400

// AUTOSAVE.1 — how often a changed draft is saved without a click.
export const AUTOSAVE_MS = 60_000

export default function CampaignEditor({ campaign, locationId, locationTimeZone = null, userId: _userId, initialAudienceFilter = null }) {
  const router = useRouter()
  const [ask, askDialog] = useAsk()
  const [once, running] = useOnce()

  const [tab, setTab] = useState('design')  // design, code, audience, settings
  const [name, setName] = useState(campaign?.name || '')
  const [subject, setSubject] = useState(campaign?.subject || '')
  const [previewText, setPreviewText] = useState(campaign?.preview_text || '')
  // W1.S2 — the default From NAME is the studio's brand (resolved by the
  // branding route, never spelled); it seeds an empty draft once the brand
  // lands and is then the operator's to edit. The From ADDRESS applies only
  // when it is on the org's verified sending domain; until an org has a live
  // tenant domain (or for an address off it) the platform address sends,
  // with the From name.
  const { companyName: brand } = useLocationBrand(locationId)
  const [fromName, setFromName] = useState(campaign?.from_name || '')
  const fromNameSeeded = useRef(Boolean(campaign?.from_name))
  useEffect(() => {
    if (fromNameSeeded.current || !brand) return
    fromNameSeeded.current = true
    setFromName((v) => v || brand)
  }, [brand])
  const [fromEmail, setFromEmail] = useState(campaign?.from_email || '')
  const [emailType, setEmailType] = useState(campaign?.postmark_stream === 'outbound' ? 'utility' : 'marketing')
  // EDITORRESEND.1 — resend to non-openers (marketing only), as the quick
  // composer offers it; saved with the campaign.
  const [resend, setResend] = useState({
    // RESENDDAY.1 — on by default for marketing, at 11:00 the next day (no
    // hours). A utility email has none; switched to marketing it starts on.
    enabled: !campaign || campaign.postmark_stream === 'outbound' || campaign.resend_enabled === true,
    waitHours: campaign?.resend_wait_hours ?? null,
    subject: campaign?.resend_subject ?? '',
  })
  const [replyTo, setReplyTo] = useState(campaign?.reply_to || '')
  // CAMPAIGN-AB — optional subject-line A/B test (mig 398). Enabled ⇔
  // ab_subject_b is saved non-null; pct/wait are clamped client-side,
  // bounded again by the save route's schema and CHECK-bounded in the DB.
  const [abEnabled, setAbEnabled] = useState(!!campaign?.ab_subject_b)
  const [abSubjectB, setAbSubjectB] = useState(campaign?.ab_subject_b || '')
  const [abTestPct, setAbTestPct] = useState(campaign?.ab_test_pct ?? 10)
  const [abWaitHours, setAbWaitHours] = useState(campaign?.ab_wait_hours ?? 4)
  const [audienceFilter, setAudienceFilter] = useState(
    // Precedence: existing draft > deep-link preset (e.g. ?segment=race_completed
    // from /communications/segments) > empty.
    campaign?.audience_filter || initialAudienceFilter || { filters: [], logic: 'and' }
  )
  // EDITORRESEND.1 — saved segments to start the audience from (as in the
  // quick composer). null while loading; [] when there are none or the read
  // failed (an enhancement, never the critical path).
  const [savedSegments, setSavedSegments] = useState(null)
  const [appliedSegmentId, setAppliedSegmentId] = useState(null)
  useEffect(() => {
    if (!locationId) return undefined
    let alive = true
    ;(async () => {
      try {
        const res = await fetch(`/api/contacts/segments?location_id=${encodeURIComponent(locationId)}`)
        const data = await res.json()
        if (alive) setSavedSegments(data?.success ? (data.segments || []) : [])
      } catch {
        if (alive) setSavedSegments([])
      }
    })()
    return () => { alive = false }
  }, [locationId])
  // Applying a segment seeds the filter; editing a row by hand drops the label.
  const applySegment = (segment) => { setAudienceFilter(segment.filter || { logic: 'and', filters: [] }); setAppliedSegmentId(segment.id) }
  const clearSegment = () => { setAppliedSegmentId(null); setAudienceFilter({ logic: 'and', filters: [] }) }
  const editAudienceFilter = (next) => { setAppliedSegmentId(null); setAudienceFilter(next) }
  const [htmlContent, setHtmlContent] = useState(campaign?.html_content || '')
  const [designJson, setDesignJson] = useState(campaign?.design_json || null)
  const [saving, setSaving] = useState(false)
  const [sending, setSending] = useState(false)

  // CAMPAIGN.13 — campaign-level status + live progress. The
  // status here reflects either the row we loaded in (initial)
  // OR a value the polling effect refreshed from the DB while
  // a send is in flight. Progress counts come from the same poll.
  const [campaignStatus, setCampaignStatus] = useState(campaign?.status || 'draft')

  // CAMPHIST.1 — may this campaign's content still change?
  //
  // This editor used to persist by writing the `campaigns` row DIRECTLY from
  // the browser Supabase client, so no route's 409 guard constrained it. That
  // is how `?edit=1` on a sent campaign came to silently overwrite the record
  // its recipients, opens and clicks describe. MEMBERWRITESWEEP.1e moved every
  // read and write here to /api/communications/campaigns* (session auth, email
  // at the campaign's studio), where the same predicate runs on the server
  // (and mig 684 closes the table to clients). This check stays as the UX
  // lock: the detail page no longer routes a locked campaign here at all, and
  // this covers the two other entry points (UnifiedSendComposer's "open full
  // editor" and CampaignDetail's draft redirect).
  const contentEditable = isCampaignContentEditable(campaignStatus)
  const lockedReason = campaignLockedReason(campaignStatus)
  const [progress, setProgress] = useState({
    total_sent: campaign?.total_sent || 0,
    total_recipients: campaign?.total_recipients || 0,
    cancel_requested_at: campaign?.cancel_requested_at || null,
  })

  // Schedule-send UI state.
  const [scheduleOpen, setScheduleOpen] = useState(false)
  // COMMSFIX.D.3b — seed the datetime-local input in LOCAL time. It used to be
  // `new Date(scheduled_at).toISOString().slice(0, 16)` — a UTC wall clock in a
  // local-time field, the exact mixing CLAUDE.md bans. handleSchedule then
  // reinterprets the shown value as local, so a 10:00 Dublin send reopened as
  // 09:00 and re-confirming (even without touching the time) moved the send an
  // hour earlier — again on every subsequent edit.
  const [scheduleAt, setScheduleAt] = useState(isoToLocalDatetime(campaign?.scheduled_at))
  const [audienceCount, setAudienceCount] = useState(null)
  // CAMPAIGN.5 — distinguish "haven't fetched yet" from "fetched but
  // errored" from "in flight". Without this the banner showed the same
  // "Save the campaign to compute the recipient count" copy whether the
  // campaign was unsaved OR the API call had silently 400'd.
  const [audienceState, setAudienceState] = useState('idle')  // idle | loading | ready | error
  const [audienceError, setAudienceError] = useState(null)
  const [campaignId, setCampaignId] = useState(campaign?.id || null)
  const [error, setError] = useState(null)
  // COMMSFIX.D.3a — initialise the mode FROM THE CONTENT. The old ternary was
  // `designJson ? 'visual' : 'visual'` — vestigial, always visual — so a draft
  // authored in the Code tab (or created through the Bearer /api/campaigns
  // API-key path) opened into a blank Unlayer canvas, and Save exported that blank
  // scaffold over the stored html_content. The branded email was gone with no
  // warning. html_content without a design_json is by definition code-authored.
  const [editorMode, setEditorMode] = useState(
    campaign?.html_content && !campaign?.design_json ? 'code' : 'visual'
  )  // visual or code

  // CAMPAIGN.1 — send-test state. testEmail defaults to the
  // operator's address; testStatus is { kind: 'idle'|'sending'|'sent'|'error', msg? }.
  const [testOpen, setTestOpen] = useState(false)
  const [testEmail, setTestEmail] = useState('')
  const [testStatus, setTestStatus] = useState({ kind: 'idle' })

  // CAMPAIGN.2 — visible save confirmation. Without this the operator
  // hits Save and gets no signal whether anything happened. Cleared
  // automatically after 3s.
  const [savedAt, setSavedAt] = useState(null)

  // EDITORHOOK.1 — the Unlayer script load and init are the shared hook's
  // (src/components/communications/useUnlayerEditor.js), the same one the quick
  // composer uses. It (re)inits whenever the Design tab shows in visual mode and
  // loads the design held in state then, so a Design → Audience → Design round
  // trip keeps the operator's work (stashUnlayerToState puts it in state first).
  // FULLCANVAS.1 — the canvas fills the window from wherever it starts down to
  // the bottom edge, measured, not guessed: the header above it differs by
  // campaign (status pill, buttons wrapping, banners). Still a DEFINITE pixel
  // height, which the Unlayer iframe needs (UNLAYER-H.1); 75vh until measured.
  const [canvasHeight, setCanvasHeight] = useState(null)
  useEffect(() => {
    if (tab !== 'design' || editorMode !== 'visual') return undefined
    const measure = () => {
      const el = document.getElementById('unlayer-editor')
      if (!el) return
      const top = el.getBoundingClientRect().top + window.scrollY
      setCanvasHeight(Math.max(600, Math.round(window.innerHeight - top - 16)))
    }
    measure()
    window.addEventListener('resize', measure)
    // CANVASFIT.1 — banners above the canvas (quiet hours, warnings) load
    // after the first measure and push it down, so it overshot the window by
    // ~122px. Re-measure whenever the page's height changes. Only the canvas
    // TOP feeds the height, so the canvas resizing itself converges: the same
    // top gives the same value and React skips the update.
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    ro?.observe(document.body)
    return () => {
      window.removeEventListener('resize', measure)
      ro?.disconnect()
    }
  }, [tab, editorMode])

  const { ref: unlayerRef } = useUnlayerEditor({
    mountId: 'unlayer-editor',
    active: tab === 'design' && editorMode === 'visual',
    initialDesign: designJson,
  })

  // Get HTML and design JSON from Unlayer.
  // CAMPAIGN.3 — the exportHtml callback never fires when the Unlayer
  // iframe isn't mounted (e.g., operator clicked Save while on the
  // Audience tab). Without a timeout the promise hung forever, which
  // locked Save and Send-Test in a permanent spinner.
  const exportFromUnlayer = useCallback(() => {
    return new Promise((resolve) => {
      if (!window.unlayer || typeof window.unlayer.exportHtml !== 'function') {
        resolve({ html: htmlContent, design: designJson })
        return
      }
      let done = false
      const timer = setTimeout(() => {
        if (done) return
        done = true
        resolve({ html: htmlContent, design: designJson })
      }, 2500)
      try {
        window.unlayer.exportHtml((data) => {
          if (done) return
          done = true
          clearTimeout(timer)
          resolve({ html: data?.html ?? htmlContent, design: data?.design ?? designJson })
        })
      } catch {
        if (done) return
        done = true
        clearTimeout(timer)
        resolve({ html: htmlContent, design: designJson })
      }
    })
  }, [htmlContent, designJson])

  // Save campaign
  // CAMPAIGN.2 — single source of truth for "get the latest content
  // out of Unlayer and into React state". Used by:
  //   - handleSave (so the persisted payload includes in-progress edits)
  //   - switchTab  (so a Design → Audience → Design round-trip doesn't
  //                  re-init Unlayer with a stale designJson and wipe
  //                  the operator's work)
  // Returns { html, design } so handleSave can use the values
  // directly without waiting for setState to flush.
  const stashUnlayerToState = useCallback(async () => {
    // CAMPAIGN.3 — only attempt to export from Unlayer when the Design
    // tab is actually mounted. The Design tab is conditionally rendered
    // ({tab === 'design' && ...}), so on the Audience/Settings tabs the
    // Unlayer iframe is gone and exportHtml's callback never fires —
    // hanging Save and Send-Test forever. When we're not on the Design
    // tab the React state (htmlContent/designJson) already holds the
    // latest stashed content from when the operator last left the tab.
    if (tab !== 'design' || editorMode !== 'visual' || !window.unlayer) {
      return { html: htmlContent, design: designJson }
    }
    try {
      const exported = await exportFromUnlayer()
      // Update React state so the next Design-tab mount has the
      // latest design to load from.
      setHtmlContent(exported.html)
      setDesignJson(exported.design)
      return exported
    } catch {
      return { html: htmlContent, design: designJson }
    }
  }, [tab, editorMode, exportFromUnlayer, htmlContent, designJson])

  // Save. Resolves to the campaign id on success and null on failure (the
  // error is already in the error slot), so Schedule and Send never act on a
  // save that did not land.
  async function handleSave() {
    // CAMPHIST.1 — the Save button is not rendered when the content is
    // locked, but this runs whatever called it; the route refuses too (409).
    if (!contentEditable) {
      setError(lockedReason)
      return null
    }
    if (emailType === 'marketing' && !resendWaitValid(resend)) {
      setError('Pick a wait between 1 and 168 hours before resending, or switch the resend off.')
      return null
    }
    setSaving(true)
    setError(null)

    try {
      const { html, design } = await stashUnlayerToState()

      // MEMBERWRITESWEEP.1e — through the session routes. created_by, status
      // and scheduled_at are never sent: the route sets created_by from the
      // session on create and never rewrites it (DECISION 3).
      const payload = {
        name: name || 'Untitled Campaign',
        subject,
        preview_text: previewText || null,
        from_name: fromName || null,
        from_email: fromEmail || null,
        reply_to: replyTo || null,
        design_json: design,
        html_content: html,
        audience_filter: stripUnsetFilterRows(audienceFilter),
        // Marketing → broadcast stream; Utility → outbound (transactional)
        // stream + email_administrative gate.
        postmark_stream: emailType === 'utility' ? 'outbound' : 'broadcast',
        // CAMPAIGN-AB — a blank/disabled variant B saves NULL (test off).
        // Bounds mirror the DB CHECKs (pct 5-50, wait 1-24h).
        ab_subject_b: abEnabled && abSubjectB.trim() ? abSubjectB.trim() : null,
        ab_test_pct: Math.min(50, Math.max(5, Math.round(Number(abTestPct) || 10))),
        ab_wait_hours: Math.min(24, Math.max(1, Math.round(Number(abWaitHours) || 4))),
        // EDITORRESEND.1 — marketing only; the route refuses it on a utility email.
        resend_enabled: emailType === 'marketing' && resend.enabled,
        resend_wait_hours: emailType === 'marketing' && resend.enabled && resend.waitHours !== null ? Number(resend.waitHours) : null,
        resend_subject: emailType === 'marketing' && resend.enabled && resend.subject.trim() ? resend.subject.trim() : null,
      }

      const result = campaignId
        ? await campaignRequest(campaignPath(campaignId), { method: 'PUT', body: payload })
        : await campaignRequest(campaignPath(), { method: 'POST', body: { ...payload, location_id: locationId } })

      if (!result.ok) {
        if (result.data?.status !== undefined) setCampaignStatus(result.data.status)
        setError(!neverAnswered(result) ? result.error : campaignId ? SAVE_NOT_KNOWN : notKnown('the draft was saved'))
        return null
      }

      const savedId = campaignId || result.data?.id
      if (!campaignId && savedId) {
        setCampaignId(savedId)
        // Update URL without navigation
        window.history.replaceState(null, '', `/communications/sent/email/${savedId}`)
      }

      // CAMPAIGN.2 — visible save confirmation. Cleared after 3s.
      setSavedAt(new Date())
      return savedId
    } catch (err) {
      setError(err?.message || 'Could not save this campaign.')
      return null
    } finally {
      setSaving(false)
    }
  }

  // AUTOSAVE.1 — a saved DRAFT is saved again every AUTOSAVE_MS when anything
  // the Save button would send has changed. Drafts only: a scheduled campaign
  // is left to an explicit Save, because an autosave there would change what
  // goes out at the scheduled time. A never-saved campaign is not created by
  // autosave either (the first Save is the operator's). The first tick only
  // records a baseline, so opening a draft and walking away never re-writes
  // it with Unlayer's re-export of the same design. Skipped while a save is in
  // flight, while the tab is hidden, and while the Design tab is not showing
  // (its content is already stashed in state by switchTab).
  const autosaveBaseline = useRef(null)
  const autosaveTick = useRef(null)
  // Refreshed after every render so the interval always sees current state.
  useEffect(() => { autosaveTick.current = async () => {
    if (campaignStatus !== 'draft' || !campaignId || saving || !contentEditable) return
    // Not while a question is open or a send is being asked for.
    if (running.current.size > 0) return
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
    const { html } = tab === 'design' ? await stashUnlayerToState() : { html: htmlContent }
    const fingerprint = JSON.stringify([
      name, subject, previewText, fromName, fromEmail, replyTo, html,
      stripUnsetFilterRows(audienceFilter), emailType, abEnabled, abSubjectB, abTestPct, abWaitHours, resend,
    ])
    if (autosaveBaseline.current === null) { autosaveBaseline.current = fingerprint; return }
    if (fingerprint === autosaveBaseline.current) return
    const ok = await handleSave()
    if (ok) autosaveBaseline.current = fingerprint
  } })
  useEffect(() => {
    const t = setInterval(() => { autosaveTick.current?.() }, AUTOSAVE_MS)
    return () => clearInterval(t)
  }, [])

  // CAMPAIGN.2 — wrap setTab so leaving the Design tab stashes the
  // current Unlayer content into React state. Without this, switching
  // to another tab and back re-initialises Unlayer with the stale
  // designJson and wipes in-progress edits.
  async function switchTab(nextTab) {
    if (nextTab === tab) return
    if (tab === 'design') {
      await stashUnlayerToState()
    }
    setTab(nextTab)
  }

  // Auto-clear the "Saved" indicator after 3s.
  useEffect(() => {
    if (!savedAt) return
    const t = setTimeout(() => setSavedAt(null), 3000)
    return () => clearTimeout(t)
  }, [savedAt])

  // Send campaign
  async function handleSend() {
    if (!campaignId) {
      if (!(await handleSave())) return
    }

    // The number on screen, or a plain sentence that there is none to quote.
    // Never a number from an earlier filter, and never a 0 nobody counted.
    const counted = audienceState === 'ready' && audienceCount !== null
    const ok = await ask({
      title: 'Send this campaign?',
      body: counted
        ? `Send this campaign to ${audienceCount} contacts? This cannot be undone.`
        : `Send this campaign to all matching contacts? ${audienceState === 'error' ? 'The number of people could not be counted.' : 'The number of people has not been counted yet.'} This cannot be undone.`,
      confirmLabel: 'Send it now',
      cancelLabel: 'Do not send',
    })
    if (!ok) return

    setSending(true)
    setError(null)

    try {
      // Save latest content first; never send content that did not save.
      const savedId = await handleSave()
      if (!savedId) {
        setSending(false)
        return
      }

      const result = await askPastDate(ask, 'Send it anyway', async (body) => (await readAnswer(fetch(`/api/campaigns/${savedId}/send`, {
        method: 'POST',
        ...(body ? { body: JSON.stringify(body) } : {}),
      }), notKnown('the campaign was sent'))).body)
      if (!result) {
        setSending(false)
        return
      }

      if (!result.success) throw new Error(result.error)

      // Optimistic state — the cron will pick this up within 60s.
      setCampaignStatus('queued')
      router.refresh()
    } catch (err) {
      setError(err.message)
      setSending(false)
    }
  }

  // CAMPAIGN.13 — schedule the campaign to send at a future time. The
  // run-campaigns cron's promote step picks it up (status='scheduled' AND
  // scheduled_at <= now()). MEMBERWRITESWEEP.1e — through the schedule route,
  // which applies the send route's status rule and subject/body guard; the
  // checks here are UX only.
  async function handleSchedule() {
    if (!scheduleAt) {
      setError('Pick a date and time first.')
      return
    }
    // The picker's value is a local wall clock; localDatetimeToIso reads it in
    // the operator's zone (the exact inverse of the seeding above).
    const iso = localDatetimeToIso(scheduleAt)
    if (!iso) {
      setError('That date and time could not be read. Pick it again.')
      return
    }
    if (new Date(iso) <= new Date()) {
      setError('Scheduled time must be in the future.')
      return
    }
    const ok = await ask({
      title: 'Schedule this campaign?',
      body: `Schedule "${name}" to send at ${new Date(iso).toLocaleString('en-IE')}?`,
      confirmLabel: 'Schedule it',
      cancelLabel: 'Do not schedule',
    })
    if (!ok) return

    setSending(true)
    setError(null)
    try {
      const savedId = await handleSave()
      if (!savedId) return
      const result = await askPastDate(ask, 'Schedule it anyway', (more) => (
        campaignRequest(campaignPath(savedId, 'schedule'), { method: 'POST', body: { scheduled_at: iso, ...more } })))
      if (!result) return
      if (!result.ok) {
        if (result.data?.status !== undefined) setCampaignStatus(result.data.status)
        throw new Error(neverAnswered(result) ? notKnown('the campaign was scheduled') : result.error)
      }
      setCampaignStatus('scheduled')
      setScheduleOpen(false)
      router.refresh()
    } catch (err) {
      setError(err.message)
    } finally {
      setSending(false)
    }
  }

  // CAMPAIGN.13 — cancel a queued/sending/scheduled campaign.
  // For 'scheduled' it flips back to 'draft' so it stops being a
  // promotion candidate. For 'queued' / 'sending' it sets
  // cancel_requested_at; the run-campaigns cron sees the flag
  // between chunks and transitions status='cancelled' + flips
  // remaining queued recipients to 'cancelled'.
  // MEMBERWRITESWEEP.1e — the stop route picks the branch from the CURRENT
  // status on the server, not from this component's copy of it.
  async function handleCancel() {
    const ok = await ask({
      title: 'Stop this campaign?',
      body: 'Stop this campaign? Already-sent emails cannot be unsent.',
      confirmLabel: 'Stop it',
      cancelLabel: 'Leave it running',
      danger: true,
    })
    if (!ok) return
    setError(null)
    try {
      const result = await campaignRequest(campaignPath(campaignId, 'stop'), { method: 'POST' })
      if (!result.ok) {
        if (result.data?.status !== undefined) setCampaignStatus(result.data.status)
        throw new Error(neverAnswered(result) ? notKnown('the campaign was stopped') : result.error)
      }
      setCampaignStatus(result.data.status)
      if (result.data.cancel_requested_at) {
        setProgress((p) => ({ ...p, cancel_requested_at: result.data.cancel_requested_at }))
      }
      router.refresh()
    } catch (err) {
      setError(err.message)
    }
  }

  // CAMPAIGN.13 — delete the campaign.
  //
  // CAMPDEL.1 — this used to delete straight from the browser Supabase client
  // after re-reading the status itself (the API-key route is Bearer-only), because
  // `campaignStatus` is React state read at load: an operator sitting on a
  // 'scheduled' campaign while the run-campaigns cron sends it still holds
  // 'scheduled' here, and deleting then would cascade away every
  // campaign_recipients and campaign_link_clicks row of a campaign that had
  // just gone out. MEMBERWRITESWEEP.1e — DELETE /api/communications/campaigns/
  // [id] now does that re-read on the server and applies the same predicate
  // (isCampaignContentEditable); its 409 carries the real status and the
  // operator-facing reason, shown here.
  async function handleDelete() {
    setError(null)
    const ok = await ask({
      title: 'Delete this campaign?',
      body: `Delete "${name}"? This can't be undone.`,
      confirmLabel: 'Delete it',
      cancelLabel: 'Keep it',
      danger: true,
    })
    if (!ok) return
    const result = await campaignRequest(campaignPath(campaignId), { method: 'DELETE' })
    if (!result.ok) {
      if (result.data?.status !== undefined) setCampaignStatus(result.data.status)
      setError(neverAnswered(result) ? notKnown('it was deleted') : result.error)
      return
    }
    // COMMSFIX.D.3c — deleting a draft used to land the operator on
    // /email/campaigns, which has no page.js (the list was retired), so they
    // got the Next.js 404 and read it as "did the delete break something?".
    // The Sent list is where the draft was opened from; go straight there.
    router.push('/communications/sent')
  }

  // CAMPAIGN.13 — poll for live progress while a send is in flight.
  // Poll every 3s; stop when status transitions out of queued/sending.
  // MEMBERWRITESWEEP.1e — GET /api/communications/campaigns/[id] returns the
  // status + the total_* counters that CAMPAIGN.12's
  // recalculate_campaign_stats keeps in sync mid-send (it used to be a
  // browser-direct read of campaigns). A failed poll keeps the last state.
  useEffect(() => {
    if (!campaignId) return
    if (!['queued', 'sending'].includes(campaignStatus)) return
    let cancelled = false
    const tick = async () => {
      const result = await campaignRequest(campaignPath(campaignId))
      const data = result.ok ? result.data : null
      if (cancelled || !data) return
      setCampaignStatus(data.status)
      setProgress({
        total_sent: data.total_sent || 0,
        total_recipients: data.total_recipients || 0,
        cancel_requested_at: data.cancel_requested_at,
      })
    }
    const handle = setInterval(tick, 3000)
    tick() // immediate first hit
    return () => { cancelled = true; clearInterval(handle) }
  }, [campaignId, campaignStatus])

  // CAMPAIGN.1 — fire a test send to the operator's chosen address
  // (defaults to themselves). Auto-saves the draft first so the test
  // matches the latest edits.
  async function handleSendTest() {
    if (!subject || !htmlContent) {
      setTestStatus({ kind: 'error', msg: 'Add a subject and body before sending a test.' })
      return
    }
    setTestStatus({ kind: 'sending' })
    try {
      // Save first so the test renders the latest content.
      if (!campaignId) await handleSave()
      else await handleSave()
      const { res: r, body: j } = await readAnswer(fetch(`/api/campaigns/${campaignId}/send-test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(testEmail ? { to: testEmail } : {}),
      }), notKnown('the test was sent', 'the inbox'))
      if (!r.ok || !j.success) {
        setTestStatus({ kind: 'error', msg: j.error || `HTTP ${r.status}` })
        return
      }
      setTestStatus({
        kind: 'sent',
        msg: j.message || `Sent to ${j.to}.`,
      })
      // Clear the success state after 4s so the operator can send again.
      setTimeout(() => setTestStatus((s) => (s.kind === 'sent' ? { kind: 'idle' } : s)), 4000)
    } catch (e) {
      setTestStatus({ kind: 'error', msg: e?.message || 'Network error' })
    }
  }

  // Fetch audience count
  // CAMPAIGN.5 — POSTs the in-flight filter so the count reflects what
  // the operator is currently editing (not just what's been saved).
  // Falls back to the saved filter server-side if body.filter is omitted.
  // Tracks loading + error state so the banner can show what's actually
  // happening rather than always saying "Save the campaign to compute".
  // FILTER-P1.6 — LAST REQUEST WINS. The count used to fire from the
  // builder's onChange AND from a useEffect on the same state — two POSTs per
  // keystroke, un-debounced, unabortable and unordered. A slow earlier
  // response overwrote a later one, leaving a stale number on screen that the
  // Send confirm dialog then quoted verbatim. Every request now carries a
  // sequence number; only the newest may write state, and the previous one is
  // aborted rather than left racing.
  const countSeqRef = useRef(0)
  const countAbortRef = useRef(null)
  const refreshAudienceCount = useCallback(async (filterOverride) => {
    if (!campaignId) {
      setAudienceState('idle')
      return
    }
    const seq = ++countSeqRef.current
    countAbortRef.current?.abort()
    const controller = new AbortController()
    countAbortRef.current = controller
    setAudienceState('loading')
    setAudienceError(null)
    try {
      const response = await fetch(`/api/campaigns/${campaignId}/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // FILTER-P1.1 — a half-built row never reaches the count endpoint.
        body: JSON.stringify({ filter: stripUnsetFilterRows(filterOverride ?? audienceFilter), email_type: emailType }),
        signal: controller.signal,
      })
      const result = await response.json().catch(() => ({}))
      if (seq !== countSeqRef.current) return   // superseded — do not write state
      if (!response.ok || !result.success) {
        setAudienceState('error')
        setAudienceError(result?.error || `HTTP ${response.status}`)
        return
      }
      setAudienceCount(result.audience_count)
      setAudienceState('ready')
    } catch (err) {
      // An abort is this component superseding itself, not a failure to show.
      if (seq !== countSeqRef.current || err?.name === 'AbortError') return
      setAudienceState('error')
      setAudienceError(err?.message || 'Network error')
    }
  }, [campaignId, audienceFilter, emailType])

  useEffect(() => {
    if (!campaignId) return
    // Debounced: one POST per pause, not one per keystroke. This effect is now
    // the ONLY count trigger — the builder's onChange no longer calls it too.
    const t = setTimeout(() => { refreshAudienceCount() }, COUNT_DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [campaignId, audienceFilter, refreshAudienceCount])

  // Who, how, what. The page still opens on the design.
  const tabs = [
    { key: 'audience', label: 'Audience' },
    { key: 'settings', label: 'Settings' },
    { key: 'design', label: 'Design' },
  ]

  return (
    <div>
      {/* COMMS-IA.1 — the shared send-detail chrome. This editor used to take
          the full viewport with a top bar of its own; it now renders inside the
          Communications shell like its SMS and WhatsApp siblings. The name
          field and the whole action rail are body state, so they ride in as
          slots. Back-link target unchanged (COMMSLAYOUT.4). */}
      <SendDetailHeader
        channel="email"
        title={
          <input
            type="text"
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder="Campaign name..."
            aria-label="Campaign name"
            className="-mx-2 w-80 max-w-full rounded-md border border-transparent bg-transparent px-2 text-xl font-bold text-un1t-text placeholder:text-un1t-muted hover:border-un1t-border focus:border-un1t-accent focus:outline-none max-md:min-h-[44px]"
          />
        }
        /* CAMPHIST.1 — was hard-coded to "Draft". A sent campaign opened via
           ?edit=1 therefore LOOKED like a draft while being edited, which is
           what made the corruption invisible to the operator doing it. */
        status={(
          <Tag tone={sendTone(campaignStatus)} data-testid="campaign-status-pill" className="capitalize">
            {campaignStatus || 'draft'}
          </Tag>
        )}
        actions={
          <EditorActions
            audienceCount={audienceCount} audienceState={audienceState} contentEditable={contentEditable} handleSave={handleSave} saving={saving}
            savedAt={savedAt} setTestOpen={setTestOpen} campaignStatus={campaignStatus}
            setScheduleOpen={setScheduleOpen} sending={sending} subject={subject} handleSend={() => once('handleSend', handleSend)}
            handleDelete={() => once('handleDelete', handleDelete)} handleCancel={() => once('handleCancel', handleCancel)} campaign={campaign} progress={progress}
          />
        }
      />

      {/* CAMPHIST.1 — say plainly why nothing can be saved, and where to go
          instead. Without this the editor just silently has no Save button,
          which reads as a bug rather than a rule. */}
      {lockedReason && (
        <NoteStrip tone="apricot" className="mb-4">
          <span data-testid="campaign-locked-notice">{lockedReason}</span>
        </NoteStrip>
      )}

      {/* GAPS-P4 — quiet-hours advisory, sitting under the action bar so it is
          in the same glance as "Send Campaign" and the schedule tray. Only on
          a draft: that is the only state either control can fire from. When
          the tray holds a valid future time we judge THAT instant; otherwise
          we judge now, which is what "Send Campaign" would do. It never
          disables the button. */}
      {campaignStatus === 'draft' && (
        <div className="mb-4">
          <SendQuietHoursNotice
            locationId={locationId}
            at={scheduleOpen && scheduleAt ? localDatetimeToIso(scheduleAt) : null}
            onSuggest={(iso) => {
              setScheduleOpen(true)
              setScheduleAt(isoToLocalDatetime(iso))
            }}
          />
        </div>
      )}

      {/* CAMPAIGN.13 — schedule tray (mirrors the test-send tray). */}
      {scheduleOpen && (
        <ScheduleTray
          scheduleAt={scheduleAt} setScheduleAt={setScheduleAt} handleSchedule={() => once('handleSchedule', handleSchedule)} sending={sending}
          setScheduleOpen={setScheduleOpen}
        />
      )}

      {/* CAMPAIGN.1 — test-send tray. Sits below the top bar so the
          operator can pick a recipient (defaults to their own email
          if blank), fire it, and see the status without leaving the
          editor view. */}
      {testOpen && (
        <TestTray
          testEmail={testEmail} setTestEmail={setTestEmail} handleSendTest={() => once('handleSendTest', handleSendTest)} testStatus={testStatus}
        />
      )}

      {error && <NoteStrip className="mb-4">{error}</NoteStrip>}

      <SendTabs label="Parts of this email" tabs={tabs} active={tab} onChange={switchTab} />

      {/* Content */}
      <div>
        {tab === 'design' && (
          <DesignTab
            editorMode={editorMode} setEditorMode={setEditorMode} exportFromUnlayer={exportFromUnlayer}
            setHtmlContent={setHtmlContent} setDesignJson={setDesignJson} unlayerRef={unlayerRef}
            canvasHeight={canvasHeight} htmlContent={htmlContent}
          />
        )}

        {tab === 'audience' && (
          <AudienceTab
            emailType={emailType} audienceState={audienceState} audienceCount={audienceCount}
            audienceError={audienceError} savedSegments={savedSegments} appliedSegmentId={appliedSegmentId}
            applySegment={applySegment} clearSegment={clearSegment} audienceFilter={audienceFilter}
            editAudienceFilter={editAudienceFilter} locationId={locationId} locationTimeZone={locationTimeZone}
          />
        )}

        {tab === 'settings' && (
          <SettingsTab
            subject={subject} setSubject={setSubject} locationId={locationId}
            stashUnlayerToState={stashUnlayerToState} abEnabled={abEnabled} setAbEnabled={setAbEnabled}
            abSubjectB={abSubjectB} setAbSubjectB={setAbSubjectB} abTestPct={abTestPct} setAbTestPct={setAbTestPct}
            abWaitHours={abWaitHours} setAbWaitHours={setAbWaitHours} emailType={emailType}
            setEmailType={setEmailType} resend={resend} setResend={setResend} previewText={previewText}
            setPreviewText={setPreviewText} fromName={fromName} setFromName={setFromName} brand={brand}
            fromEmail={fromEmail} setFromEmail={setFromEmail} replyTo={replyTo} setReplyTo={setReplyTo}
          />
        )}
      </div>
      {askDialog}
    </div>
  )
}
