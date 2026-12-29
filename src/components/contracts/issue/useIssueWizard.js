'use client'

// Everything the issue wizard knows and does: the lists it loads, the choices
// made so far, the previews and the requests. The steps only draw it.
// Recipients come from /api/staff, templates from /api/contract-templates.

import { useState, useEffect, useMemo, useRef } from 'react'
import { useRouter } from 'next/navigation'
import {
  renderTemplate, profileVariables, unresolvedPlaceholders, unresolvedPlaceholdersUnion,
  eligibleTemplatesFor, recipientsForTemplate, extractPlaceholders, customVariablesFrom, LOCATION_VAR_KEYS,
  issuingZone, withJobTitle,
} from '@/lib/contracts'
import { useAsk } from '../../use-ask'

// CONTRACTS-VARS.2 — the wizard has no way to know the recipient's
// location fields client-side (they're resolved server-side at issue
// time from the recipient's location + getLocationBranding() — see
// locationVariables() in /api/contracts). Bracket placeholders here
// stand in for the real values so the preview shows the issuer WHERE
// they'll land in the final document, and LOCATION_VAR_KEYS is passed
// as unresolvedPlaceholders()'s assumeKeys so these never show up as
// "still needs a value" prompts.
const LOCATION_VAR_PREVIEW = {
  location_name: '[location name]',
  location_address: '[location address]',
  location_phone: '[location phone]',
  location_email: '[location email]',
  company_name: '[company name]',
  legal_entity_name: '[contracting company]',
}

const NO_ZONES = Object.freeze({})

async function readList(res) {
  const json = await res.json()
  if (!res.ok || json?.success === false) throw new Error(json?.error || `HTTP ${res.status}`)
  return json
}

// C140 CONTRACTRECIPIENT.1 (folds C138 d) — `locationOrgs` is the issuer's own
// { location_id: organization_id } (from the host page). The recipient list
// narrows to the chosen template's org and the template list to orgs every
// selected person belongs to, the rule POST /api/contracts enforces.
//
// TZ follow-up — `locationZones` is the issuer's own { location_id: zone },
// built on the server from their studios. Each preview renders {{today}} in
// the zone of the studio POST /api/contracts will issue at (issuingZone, the
// route's own rule), so the preview shows the date the stored body gets.
export function useIssueWizard({ issuerName, fromContractId, locationOrgs = {}, locationZones = NO_ZONES, start = null }) {
  const router = useRouter()
  const [ask, askDialog] = useAsk()
  const [step, setStep] = useState(1)
  // The two lists: 'loading', 'ready' or 'failed'. A list that did not load is
  // never drawn as an empty one.
  const [lists, setLists] = useState('loading')
  const [attempt, setAttempt] = useState(0)
  const [staff, setStaff] = useState([])
  const [templates, setTemplates] = useState([])
  // CONTRACTS-BULK.1 — recipient selection is now a set. The single-
  // recipient case (profileIds.length === 1) must behave exactly like
  // the old `profileId` string state did downstream — every derived
  // value below reduces to its old single-value form when there's
  // just one selected id.
  const [profileIds, setProfileIds] = useState(start ? [start.profileId] : [])
  const [recipientFilter, setRecipientFilter] = useState('')
  const [templateId, setTemplateId] = useState(start?.templateId || '')
  const [vars, setVars] = useState({})
  // The template the details above were last filled in for.
  const [filledFor, setFilledFor] = useState(null)
  const [issuerSig, setIssuerSig] = useState(issuerName || '')
  const [busy, setBusy] = useState(false)
  const [pendingAction, setPendingAction] = useState(null) // 'issue' | 'draft' | null
  const [error, setError] = useState(null)

  // CONTRACTS-BULK.1 — step-3 pager: which recipient's preview tab is
  // showing. Irrelevant (stays 0) for the single-recipient case.
  const [previewIndex, setPreviewIndex] = useState(0)

  // CONTRACTS-BULK.1 — bulk issue/draft results. null until a bulk
  // run (>1 recipient) starts; then one row per recipient tracking
  // pending/success/error, replacing the auto-redirect for N>1.
  // Progress ("Issuing 3 of 5…") is derived from this list rather
  // than tracked separately — see processedCount/bulkTotal below.
  // bulkAsDraft remembers which action (issue vs draft) started the
  // run so "Retry failed" repeats the same one, and so the progress/
  // summary copy reads "Saving"/"Issuing" correctly. State (not a
  // ref) — it's read during render for that copy.
  const [results, setResults] = useState(null)
  const [bulkAsDraft, setBulkAsDraft] = useState(false)

  // CONTRACTS-DRAFT.1 — re-issue prefill. ?from=<contractId> is
  // passed down from the host page; on mount we fetch that contract
  // (owner/master GET — same route the detail page uses) and prefill
  // recipient + template + custom variables from it. The rendered
  // BODY is never prefilled — a hand-edited body only ever comes from
  // the B1 editor on THIS issue, never carried forward.
  const [prefillNote, setPrefillNote] = useState(null) // 'restored' | 'failed' | null

  // CONTRACTS-VARS.2 — holds the re-issue prefill's custom variables
  // between the moment the /api/contracts/[id] fetch resolves and the
  // moment `template` itself resolves (the two fetches — staff+templates
  // vs. the prefill contract — run in parallel, so whichever finishes
  // last is what actually unblocks the defaults-seeding effect below).
  // Consumed (nulled) the first time it's read so a later manual
  // template switch doesn't keep re-applying a stale prefill.
  const pendingPrefillVarsRef = useRef(start?.vars || null)
  // ONBOARD.4 — opened for one person with the template already decided: go to
  // the finished text, or to the details when something is still to be typed.
  const jumpRef = useRef(!!start?.templateId)

  // CONTRACTS-EDIT.1 — per-contract body edit at step 3. null means
  // "untouched" (issue with the plain rendered preview); once set it
  // holds the issuer's hand-edited text and is what actually gets
  // issued. editingBody toggles the textarea; editPreviewMode only
  // matters while editingBody is true (Formatted renders bodyOverride
  // through ContractBody, Raw shows the literal source with any
  // remaining {{placeholder}} highlighted).
  const [bodyOverride, setBodyOverride] = useState(null)
  const [editingBody, setEditingBody] = useState(false)
  const [editPreviewMode, setEditPreviewMode] = useState('formatted')

  useEffect(() => {
    let active = true
    Promise.all([
      fetch('/api/staff').then(readList),
      fetch('/api/contract-templates').then(readList),
    ])
      .then(([staffRes, tplRes]) => {
        if (!active) return
        setStaff(staffRes?.data || staffRes?.staff || [])
        setTemplates((tplRes?.data || []).filter(t => t.active))
        setLists('ready')
      })
      .catch(() => { if (active) setLists('failed') })
    return () => { active = false }
  }, [attempt])

  function reloadLists() {
    setLists('loading')
    setAttempt(n => n + 1)
  }

  useEffect(() => {
    if (!fromContractId) return
    let active = true
    fetch(`/api/contracts/${fromContractId}`)
      .then(r => r.json())
      .then(json => {
        if (!active) return
        if (!json?.success || !json.data) {
          setPrefillNote('failed')
          return
        }
        const c = json.data
        // CONTRACTS-BULK.1 — a re-issue prefill always selects just
        // the one recipient the previous contract was for.
        if (c.profile_id) setProfileIds([c.profile_id])
        if (c.template_id) setTemplateId(c.template_id)
        // CONTRACTS-VARS.2 — stash for the defaults-seeding effect below
        // instead of setting vars directly here: that effect knows how
        // to merge "prefill wins over default" once `template` resolves,
        // which may happen after this fetch (see the ref's doc comment).
        pendingPrefillVarsRef.current = customVariablesFrom(c.variables_data, c.profile)
        setPrefillNote('restored')
      })
      .catch(() => {
        // A failed prefill leaves the wizard blank and says so; the issuer
        // can still fill everything in by hand.
        if (active) setPrefillNote('failed')
      })
    return () => { active = false }
  }, [fromContractId])

  // CONTRACTS-BULK.1 — resolved recipient profiles in selection order.
  const recipients = useMemo(
    () => profileIds.map(id => staff.find(s => s.id === id)).filter(Boolean),
    [staff, profileIds],
  )
  // Back-compat single-recipient alias. Every piece of logic below
  // that only ever cared about "the" recipient (profile-var
  // derivation for the unmapped-keys list, the single-recipient
  // preview/body-override flow) keeps using this — it's recipients[0],
  // so a single selection reduces to byte-for-byte the same value the
  // old `profileId`-derived `recipient` produced.
  const recipient = recipients[0] || null

  const template = useMemo(
    () => templates.find(t => t.id === templateId) || null,
    [templates, templateId],
  )
  const eligibleTemplates = useMemo(
    () => eligibleTemplatesFor(recipients, templates, locationOrgs),
    [templates, recipients, locationOrgs],
  )

  const filteredStaff = useMemo(() => {
    // C140 — only the chosen template's org's people.
    const inOrg = recipientsForTemplate(staff, template, locationOrgs)
    const q = recipientFilter.trim().toLowerCase()
    if (!q) return inOrg
    return inOrg.filter(s => {
      const hay = `${s.full_name || ''} ${s.email || ''} ${s.employment_type || ''}`.toLowerCase()
      return hay.includes(q)
    })
  }, [staff, recipientFilter, template, locationOrgs])

  // CONTRACTS-BULK.1 — if a recipient is added/removed such that the
  // currently-chosen template is no longer eligible for every
  // selected recipient, clear it rather than silently letting an
  // ineligible template ride through to step 2. Guarded on both
  // fetches having resolved (templates.length > 0, and every
  // profileId having resolved to a staff row) so this doesn't fire —
  // and wipe a valid ?from= prefill — while the initial /api/staff +
  // /api/contract-templates or /api/contracts/[id] fetches are still
  // in flight and racing each other.
  useEffect(() => {
    if (!templateId) return
    if (templates.length === 0) return
    if (recipients.length !== profileIds.length) return
    if (!eligibleTemplates.some(t => t.id === templateId)) setTemplateId('')
  }, [eligibleTemplates, templateId, templates, recipients, profileIds])

  function toggleRecipient(id) {
    setProfileIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]))
  }

  const customVarDefs = useMemo(
    () => template?.variables_schema || [],
    [template],
  )
  const declaredKeys = useMemo(
    () => new Set(customVarDefs.map((v) => v.key)),
    [customVarDefs],
  )

  // CONTRACTS-VARS.2 — (re)seed `vars` whenever the SELECTED TEMPLATE
  // actually changes (not on every render — `template` is a stable
  // reference from the `templates` array as long as templateId/templates
  // haven't changed). Precedence: per-key template default < re-issue
  // prefill (consumed once from the ref above, if one is pending) —
  // issuer typing wins over both simply because nothing runs this
  // effect again until templateId changes, so a later setVar() call is
  // never clobbered. Switching to a genuinely different template (no
  // pending prefill) resets to just that template's defaults — old
  // values typed for the previous template don't leak across.
  useEffect(() => {
    if (!template) {
      setVars({})
      return
    }
    const defaults = {}
    for (const row of customVarDefs) {
      if (row.default != null && row.default !== '') defaults[row.key] = row.default
    }
    const prefillVars = pendingPrefillVarsRef.current
    pendingPrefillVarsRef.current = null
    setVars({ ...defaults, ...(prefillVars || {}) })
    setFilledFor(template.id)
  }, [template, customVarDefs])

  // ONBOARD.2 — each person with the job they hold at the studio the contract
  // is issued at. A template that asks for a job title has it filled in when
  // everyone picked shares one; what the issuer types is never replaced.
  const titled = useMemo(
    () => recipients.map((r) => withJobTitle(r, template, { locationOrgs })),
    [recipients, template, locationOrgs],
  )
  const sharedTitle = titled.length > 0 && titled.every((r) => r.job_title === titled[0].job_title) ? titled[0].job_title || '' : ''
  const filledTitleRef = useRef('')
  useEffect(() => {
    const def = customVarDefs.find((v) => v.key === 'job_title')
    if (!def) return
    const filled = filledTitleRef.current
    filledTitleRef.current = sharedTitle
    setVars((v) => {
      const now = v.job_title ?? ''
      if (now !== '' && now !== filled && now !== def.default) return v
      return { ...v, job_title: sharedTitle || def.default || '' }
    })
  }, [sharedTitle, customVarDefs])

  // CONTRACT-VARS.1 — placeholders in the body that are NEITHER
  // auto-fillable from the profile NOR declared in variables_schema.
  // Recomputed whenever the issuer fills more values so the list
  // shortens as they go. The wizard surfaces these as their own
  // input section so an issuer can't accidentally send a contract
  // with `{{notice_period}}` literally in the text.
  const unmappedKeys = useMemo(() => {
    if (!template || !recipient) return []
    // Compute against an EMPTY variables object so we get every
    // unfilled-and-undeclared placeholder, including the ones the
    // issuer is currently typing into. Then subtract declared keys
    // (those have their own field) — what's left is "this template
    // references {{foo}} but {{foo}} isn't declared anywhere".
    // CONTRACTS-VARS.2 — location vars are auto-filled server-side, so
    // they never belong in this "still needs a value" list even though
    // the wizard has no way to resolve them itself.
    const undeclared = unresolvedPlaceholders(template.body_markdown, titled[0], {}, { assumeKeys: LOCATION_VAR_KEYS })
      .filter((k) => !declaredKeys.has(k))
    return undeclared
  }, [template, recipient, titled, declaredKeys])

  // CONTRACTS-VARS.2 — does this template reference any location var?
  // Gates the "filled in automatically" hint and the override warning
  // below so they only show up when relevant.
  const templateUsesLocationVars = useMemo(() => {
    if (!template) return false
    if (start?.locationVars && start.templateId === template.id) return false
    return extractPlaceholders(template.body_markdown).some((k) => LOCATION_VAR_KEYS.includes(k))
  }, [template, start])

  // CONTRACTS-BULK.1 — one rendered preview per selected recipient
  // (custom `vars` are shared; profile auto-fills are per-recipient).
  // Location vars still get the bracketed stand-in — see
  // LOCATION_VAR_PREVIEW above. {{today}} is the issuing studio's day,
  // per recipient (two recipients can be issued at different studios).
  const previews = useMemo(() => {
    if (!template) return []
    return titled.map(r => ({
      profileId: r.id,
      recipient: r,
      name: r.full_name,
      text: renderTemplate(template.body_markdown, {
        ...profileVariables(r, { zone: issuingZone(r, template, { locationOrgs, locationZones }) }),
        ...LOCATION_VAR_PREVIEW,
        ...(start?.profileId === r.id && start.templateId === template.id ? start.locationVars : null),
        ...vars,
      }),
    }))
  }, [template, titled, vars, locationOrgs, locationZones, start])

  // Back-compat: the single-recipient preview. previews[0] is exactly
  // what the old `preview` memo produced when there was one recipient
  // (both are '' when there's no template/recipient).
  const preview = previews[0]?.text ?? ''

  // CONTRACTS-BULK.1 — step-3 pager. Clamp defensively (a recipient
  // could be removed while step 3 was showing a later tab — not
  // reachable via the current UI since step 1 is behind step 3, but
  // cheap insurance).
  useEffect(() => { setPreviewIndex(0) }, [templateId])
  const clampedPreviewIndex = previews.length === 0 ? 0 : Math.min(previewIndex, previews.length - 1)
  const currentPreview = previews[clampedPreviewIndex] || null

  // CONTRACTS-BULK.1 — placeholders that would render literally,
  // unioned across EVERY selected recipient (a key auto-fillable for
  // one recipient can still be missing for another — e.g.
  // annual_salary set on one profile but not the next). Reduces to
  // exactly the old single-recipient unresolvedPlaceholders() list
  // when there's one recipient. Drives the step-3 warning + gates
  // Save/Issue.
  const unresolvedDetail = useMemo(() => {
    if (!template || recipients.length === 0) return []
    return unresolvedPlaceholdersUnion(template.body_markdown, titled, vars, { assumeKeys: LOCATION_VAR_KEYS })
  }, [template, recipients, titled, vars])
  const stillUnfilled = useMemo(() => unresolvedDetail.map(d => d.key), [unresolvedDetail])

  // CONTRACTS-EDIT.1 — once the issuer hand-edits the body, the
  // "still unresolved" check moves from the template-render
  // placeholders to whatever's literally still in the edited text
  // (the override is the final text — there's no further variable
  // merge to reason about).
  const overrideUnresolvedKeys = useMemo(() => {
    if (bodyOverride == null) return []
    return extractPlaceholders(bodyOverride)
  }, [bodyOverride])
  // effectiveUnresolved gates advancing/issuing — the UNION across
  // every recipient (or the override's own placeholders when hand-
  // edited, single-recipient only). effectiveBody is what the visible
  // preview tab currently shows.
  const effectiveUnresolved = bodyOverride != null ? overrideUnresolvedKeys : stillUnfilled
  const effectiveBody = bodyOverride != null ? bodyOverride : (currentPreview?.text ?? '')
  // CONTRACTS-BULK.1 — which placeholders are STILL unresolved for the
  // recipient tab currently on screen (a subset of the union above) —
  // decides whether that one tab renders raw+highlighted or formatted.
  // For a single recipient this is identical to effectiveUnresolved.
  const tabUnresolved = bodyOverride != null
    ? overrideUnresolvedKeys
    : (template && currentPreview
        ? unresolvedPlaceholders(template.body_markdown, currentPreview.recipient, vars, { assumeKeys: LOCATION_VAR_KEYS })
        : [])
  const isBulk = recipients.length > 1

  function setVar(key, val) {
    setVars(v => ({ ...v, [key]: val }))
  }

  // Shared by both Back buttons (step2→1 and step3→2). A
  // non-null override means the issuer has hand-edited the body —
  // changing recipient/template/variables invalidates those edits,
  // so confirm before silently discarding them.
  async function goBack(targetStep) {
    if (bodyOverride != null) {
      const ok = await ask({
        title: 'Go back and lose your edits?',
        body: 'Going back will discard your manual edits to the contract text.',
        confirmLabel: 'Go back',
        cancelLabel: 'Keep editing',
        danger: true,
      })
      if (!ok) return
      setBodyOverride(null)
      setEditingBody(false)
    }
    setStep(targetStep)
  }

  async function resetToTemplate() {
    const ok = await ask({
      title: 'Reset to the template text?',
      body: 'Your manual edits will be discarded.',
      confirmLabel: 'Reset to template',
      cancelLabel: 'Keep editing',
      danger: true,
    })
    if (!ok) return
    setBodyOverride(null)
    setEditingBody(false)
  }

  function canAdvanceStep1() {
    return profileIds.length > 0 && templateId
  }

  function canAdvanceStep2() {
    for (const v of customVarDefs) {
      if (v.required && !vars[v.key]) return false
    }
    // CONTRACT-VARS.1 — every unmapped key must also be filled
    // before advancing. Treats empty string + whitespace-only as
    // unfilled.
    for (const k of unmappedKeys) {
      const v = vars[k]
      if (v == null || String(v).trim() === '') return false
    }
    return true
  }

  const canSkipDetails = !!template && !!recipient && filledFor === template.id && canAdvanceStep2()
  useEffect(() => {
    if (!jumpRef.current || !template || !recipient || filledFor !== template.id) return
    jumpRef.current = false
    setStep(canSkipDetails ? 3 : 2)
  }, [template, recipient, filledFor, canSkipDetails])

  // CONTRACTS-DRAFT.1 — shared submit for both "Issue contract" and
  // "Save as draft"; the only difference is save_as_draft in the
  // payload (and there's never a warning to stash for a draft — the
  // server never attempts an email/push for one).
  //
  // CONTRACTS-BULK.1 — this is now the SINGLE-recipient path only,
  // unchanged from before B4 (redirect + warning-stash). handleIssue()
  // below routes here when exactly one recipient is selected; >1
  // recipient goes through runBulk() instead, which never redirects.
  async function handleIssueSingle(asDraft = false) {
    setBusy(true)
    setPendingAction(asDraft ? 'draft' : 'issue')
    setError(null)
    try {
      const payload = {
        template_id: templateId,
        profile_id: profileIds[0],
        variables: vars,
        issuer_signature: issuerSig,
      }
      // Only send an override when it's actually a hand-edit — a
      // toggled-on-then-untouched textarea equals the plain rendered
      // preview and shouldn't count as an edit server-side.
      if (bodyOverride != null && bodyOverride !== preview) {
        payload.body_override = bodyOverride
      }
      if (asDraft) payload.save_as_draft = true
      const res = await fetch('/api/contracts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error || `HTTP ${res.status}`)
      // CONTRACTS-EDIT.1 — handleIssue used to read json.warning (e.g.
      // "email could not be sent") and drop it on the floor before
      // navigating away. Stash it for the detail page's
      // ContractIssueWarningBanner to pick up on mount.
      if (json.warning) {
        try {
          window.sessionStorage.setItem(`contract-issue-warning:${json.data.id}`, json.warning)
        } catch {
          // Private-browsing storage block — the warning just won't
          // surface on the detail page; the issue itself still went
          // through fine.
        }
      }
      router.push(`/contracts/${json.data.id}`)
      router.refresh()
    } catch (e) {
      setError(e.message)
      setBusy(false)
      setPendingAction(null)
    }
  }

  // CONTRACTS-BULK.1 — one POST per recipient, same payload shape as
  // the single-recipient path MINUS body_override (B1 hand-edits are
  // disabled for >1 recipient — see the step-3 "Edit text" gating
  // below). Never throws — failures come back as a result row so one
  // bad recipient doesn't abort the rest of the batch.
  async function issueOneRecipient(r, asDraft) {
    const payload = {
      template_id: templateId,
      profile_id: r.id,
      variables: vars,
      issuer_signature: issuerSig,
    }
    if (asDraft) payload.save_as_draft = true
    try {
      const res = await fetch('/api/contracts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error || `HTTP ${res.status}`)
      return { profileId: r.id, name: r.full_name, status: 'success', contractId: json.data.id }
    } catch (e) {
      return { profileId: r.id, name: r.full_name, status: 'error', error: e.message }
    }
  }

  // Runs the recipients in `targets` sequentially, live-updating the
  // matching row in `results` after each one settles. Shared by the
  // initial bulk run and "Retry failed" (which only re-runs the rows
  // still in 'error').
  async function runBulk(targets, asDraft) {
    setBulkAsDraft(asDraft)
    for (const r of targets) {
      const outcome = await issueOneRecipient(r, asDraft)
      setResults(prev => (prev || []).map(row => (row.profileId === outcome.profileId ? outcome : row)))
    }
  }

  // CONTRACTS-BULK.1 — dispatcher: exactly one recipient behaves
  // EXACTLY as before (handleIssueSingle, redirect included); more
  // than one recipient switches to the sequential-loop + results-
  // panel flow (no redirect — see the step-3 render below).
  async function handleIssue(asDraft = false) {
    if (recipients.length <= 1) {
      return handleIssueSingle(asDraft)
    }
    setBusy(true)
    setPendingAction(asDraft ? 'draft' : 'issue')
    setError(null)
    setResults(recipients.map(r => ({ profileId: r.id, name: r.full_name, status: 'pending' })))
    await runBulk(recipients, asDraft)
    setBusy(false)
    setPendingAction(null)
  }

  async function retryFailed() {
    if (!results) return
    const failedIds = results.filter(r => r.status === 'error').map(r => r.profileId)
    if (failedIds.length === 0) return
    const targets = recipients.filter(r => failedIds.includes(r.id))
    setBusy(true)
    setPendingAction(bulkAsDraft ? 'draft' : 'issue')
    setResults(prev => prev.map(row => (failedIds.includes(row.profileId) ? { ...row, status: 'pending', error: undefined } : row)))
    await runBulk(targets, bulkAsDraft)
    setBusy(false)
    setPendingAction(null)
  }

  // Live progress figures for the "Issuing 3 of 5…" label + the
  // results-panel summary line.
  const processedCount = results ? results.filter(r => r.status !== 'pending').length : 0
  const bulkTotal = results ? results.length : recipients.length

  return {
    start, askDialog, step, setStep, lists, reloadLists, prefillNote,
    filteredStaff, profileIds, setProfileIds, toggleRecipient, recipientFilter, setRecipientFilter,
    templateId, setTemplateId, template, eligibleTemplates, canAdvanceStep1,
    isBulk, recipients, recipient, customVarDefs, unmappedKeys, vars, setVar, canAdvanceStep2, goBack,
    previews, preview, clampedPreviewIndex, setPreviewIndex, tabUnresolved, effectiveBody, templateUsesLocationVars,
    bodyOverride, setBodyOverride, editingBody, setEditingBody, editPreviewMode, setEditPreviewMode, resetToTemplate,
    effectiveUnresolved, unresolvedDetail, issuerSig, setIssuerSig, busy, pendingAction, error, handleIssue,
    results, bulkAsDraft, processedCount, bulkTotal, retryFailed,
  }
}
