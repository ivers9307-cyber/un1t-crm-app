'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import { Plus, Clock, Check, Copy } from 'lucide-react'
import { Button, EmptyState, Loading, PageHeader } from '@/components/ui'
import { LIST } from '@/components/requests/row-styles'
import { useAsk } from '@/components/use-ask'
// ROSTER-FIX.6a — one failure shape and one banner across the schedule
// screens, so no call site can quietly forget to check the response.
import ScheduleErrorBanner from './schedule/ScheduleErrorBanner'
import { readJson } from './schedule/useScheduleData'
// ROSTER-FIX.6c — the 12-hour shift label was a byte-identical local copy in
// three schedule screens. One definition now, in the lib that already owns
// schedule time formatting.
import { formatTime12h as formatTime } from '@/lib/schedule-overlap'
// TPLCLONE.1 — copy templates in from another studio of the same organisation.
import CopyTemplatesModal from './schedule/CopyTemplatesModal'
import { cloneSourceStudios, cloneResultNotice } from '@/lib/shift-template-clone'
// QUALS.1 — what a template asks for (advisory: the coach picker badges, it
// never refuses). Saved by its own route after the template.
import { parseTemplateQualificationsAnswer } from '@shared/qualifications'
import TemplateFormModal from './shift-templates/TemplateFormModal'
import TemplateRow from './shift-templates/TemplateRow'
import { deactivateNotice, usualCoachOptions } from './shift-templates/template-format'

export { usualCoachOptions }

const LOAD_FAILED = 'Could not load shift templates'

export default function ShiftTemplateManager({ user }) {
  const [templates, setTemplates] = useState([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false) // false, 'new', or template object for editing
  // ROSTER-FIX.6a — the load cleared `loading` on the happy path only, so a
  // refused or dropped request left this screen on "Loading templates..."
  // forever. `busyId` is the single-flight guard for deactivate/reactivate.
  // SHIFTTPL.1 — `error` is no longer only a failed LOAD: a refused hard
  // delete lands here too, and rendering "Could not load shift templates" over
  // "this template has shifts on the calendar" with a Retry button would be
  // three kinds of wrong. The title travels with the message, and Retry is
  // offered only where retrying is the answer.
  const [error, setError] = useState(null)
  const [errorTitle, setErrorTitle] = useState(LOAD_FAILED)
  // SHIFTTPL.1 — the destructive actions now report what they DID (slots
  // cleared, row deleted). There was no success channel on this screen at
  // all, so a deactivate that also removed twelve empty future slots looked
  // identical to one that removed none.
  const [notice, setNotice] = useState(null)
  const [busyId, setBusyId] = useState(null)
  const locationId = user.activeLocation?.id
  // TPLCLONE.1 — the studios this caller could copy templates FROM into this
  // one: same organisation, and a manager at both. Only what the screen
  // offers; the route re-checks all of it.
  const copySources = useMemo(() => cloneSourceStudios(user, locationId), [user, locationId])
  const [showCopy, setShowCopy] = useState(false)
  const [ask, askDialog] = useAsk()
  // Why a save was refused, shown in the form itself: the banner is behind it.
  const [formError, setFormError] = useState(null) // { title, message }
  function openForm(which) {
    setFormError(null)
    setShowForm(which)
  }

  // One place that sets both, so a new call site cannot forget the title.
  const failWith = useCallback((title, message) => {
    setErrorTitle(title)
    setError(message)
  }, [])

  const fetchTemplates = useCallback(async () => {
    if (!locationId) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const data = await readJson(`/api/schedule/templates?location_id=${locationId}`)
      setTemplates(data.data || [])
    } catch (e) {
      setErrorTitle(LOAD_FAILED)
      setError(e?.message || LOAD_FAILED)
    } finally {
      setLoading(false)
    }
  }, [locationId])

  useEffect(() => { fetchTemplates() }, [fetchTemplates])

  // QUALS.1 — the organisation's catalogue and every template's requirements.
  // null = not loaded, refused, or not understood: the editor then shows no
  // field and saves nothing about requirements (the template saves as before).
  const [quals, setQuals] = useState(null)
  const fetchQuals = useCallback(async () => {
    if (!locationId) return
    try {
      const res = await fetch(`/api/schedule/template-qualifications?location_id=${locationId}`)
      const parsed = parseTemplateQualificationsAnswer(await res.json().catch(() => null))
      setQuals(parsed.ok ? parsed : null)
    } catch {
      setQuals(null)
    }
  }, [locationId])
  useEffect(() => { fetchQuals() }, [fetchQuals])

  // USUALCOACH.1 — the studio's active staff, for the usual-coaches field.
  // null = not loaded or refused: the editor then shows no field and the save
  // carries no usual_coach_ids (the server keeps what it has). The pay-free
  // picker shape, narrowed to this studio.
  const [studioStaff, setStudioStaff] = useState(null)
  useEffect(() => {
    if (!locationId) return undefined
    let live = true
    readJson(`/api/staff?fields=picker&location_id=${locationId}`)
      .then((data) => { if (live) setStudioStaff(usualCoachOptions(data?.data, locationId)) })
      .catch(() => { if (live) setStudioStaff(null) })
    return () => { live = false }
  }, [locationId])
  const usualNamesFor = (t) => (t?.usual_coach_ids || [])
    .map((id) => studioStaff?.find((p) => p.id === id)?.full_name)
    .filter(Boolean)

  const requiredIdsFor = (templateId) => (templateId && quals?.requirements?.[templateId]) || []
  // The list chip names ACTIVE types only: the picker does not advise on an
  // archived one, so the chip would promise a check that never happens.
  const requiredNamesFor = (templateId) => requiredIdsFor(templateId)
    .map((id) => quals?.types.find((t) => t.id === id && t.active !== false)?.name)
    .filter(Boolean)
  // The editor offers active types, plus any archived type this template
  // already asks for (so it can be seen and removed).
  const editorTypesFor = (templateId) => (quals
    ? quals.types.filter((t) => t.active !== false || requiredIdsFor(templateId).includes(t.id))
    : null)

  // PUT only when the set changed. A failure is reported, never swallowed:
  // the template itself did save.
  async function saveRequirements(templateId, before, wanted) {
    if (!templateId) return
    if (before.length === wanted.length && before.every((id) => wanted.includes(id))) return
    try {
      await readJson('/api/schedule/template-qualifications', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ template_id: templateId, qualification_type_ids: wanted }),
      })
    } catch (e) {
      failWith('Template saved, but not what it asks for', e?.message || 'Could not save the required qualifications')
    }
    fetchQuals()
  }

  async function handleSave(formData) {
    const isEdit = typeof showForm === 'object'
    const url = isEdit ? `/api/schedule/templates/${showForm.id}` : '/api/schedule/templates'
    const method = isEdit ? 'PUT' : 'POST'

    // QUALS.1 — requirements ride their own route, AFTER the template (a new
    // one has no id until it is created). Absent = the field was not shown.
    // The form sends both halves from the snapshot it took when it OPENED
    // (TemplateFormModal), never from a catalogue that landed later.
    const {
      required_qualification_type_ids: wantedQuals,
      required_qualification_type_ids_before: beforeQuals,
      ...templateFields
    } = formData
    const payload = {
      ...templateFields,
      location_id: locationId,
    }

    setError(null)
    setFormError(null)
    setNotice(null)
    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        setFormError({ title: 'Could not save this template', message: data.error || 'Failed to save' })
        return
      }
      setShowForm(false)
      fetchTemplates()
      if (Array.isArray(wantedQuals)) {
        await saveRequirements(isEdit ? showForm.id : data.data?.id, Array.isArray(beforeQuals) ? beforeQuals : [], wantedQuals)
      }
      // BLOCKEDIT.1 — shifts edited on their own on the calendar keep their
      // own times/staffing; say how many, so a template edit that did not
      // reach them is not a surprise.
      const keptEdited = data.propagation?.futureBlocksKeptEdited || 0
      if (keptEdited > 0) {
        setNotice(`${keptEdited} shift${keptEdited === 1 ? '' : 's'} you edited individually kept ${keptEdited === 1 ? 'its' : 'their'} own times/staffing.`)
      }
      // If the API generated blocks, surface the count so the
      // operator knows their schedule is ready to staff.
      if (data.generated?.inserted > 0) {
        // Use a non-blocking inline pattern via the template list
        // (rebuilt on next render). The transient toast pattern
        // isn't wired across the codebase yet — keeping this simple.
        console.info(`Generated ${data.generated.inserted} blocks for the next 8 weeks.`)
      }
    } catch {
      setFormError({ title: 'Could not save this template', message: 'Network error, please try again' })
    }
  }

  // ROSTER-FIX.6a — both of these DISCARDED the response entirely: they
  // awaited the fetch and refetched regardless, so a refused deactivate or
  // reactivate looked exactly like a successful one and the row simply
  // reappeared where it was.
  async function setTemplateActive(id, active) {
    if (busyId) return
    setBusyId(id)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(`/api/schedule/templates/${id}`, active
        ? { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ active: true }) }
        : { method: 'DELETE' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || data.success === false) {
        failWith(active ? 'Could not reactivate this template' : 'Could not deactivate this template',
          data.error || (active ? 'Failed to reactivate' : 'Failed to deactivate'))
        return
      }
      // D4 UINITS.1 — re-read FIRST, then say what happened: fetchTemplates
      // clears the banner as it starts, so a warning written before it was
      // wiped before anyone saw it (the handleCopied order, TPLCLONE.1).
      await fetchTemplates()
      // SHIFTTPL.1 — the DELETE route clears the empty future slots now (the
      // PUT path always did), so say what went and what was deliberately kept.
      if (!active) setNotice(deactivateNotice(data.propagation))
      if (data.warning) failWith('The template changed, but the calendar did not fully follow', data.warning)
    } catch {
      failWith(active ? 'Could not reactivate this template' : 'Could not deactivate this template', 'Network error, please try again')
    } finally {
      setBusyId(null)
    }
  }

  async function handleDeactivate(t) {
    const yes = await ask({
      title: `Deactivate the ${t.name} template?`,
      body: 'Shifts already on the calendar with a coach on them stay; empty future slots are cleared.',
      confirmLabel: 'Deactivate template',
      danger: true,
    })
    if (yes) await setTemplateActive(t.id, false)
  }

  // SHIFTTPL.1 — a template created by mistake could only ever be
  // deactivated, so it sat in the Inactive list forever. The server decides:
  // it deletes only a template with no shifts and no assignments EVER, and
  // otherwise answers 409 with a sentence naming what is in the way.
  async function handleDelete(t) {
    if (busyId) return
    const yes = await ask({
      title: `Permanently delete "${t.name}"?`,
      body: 'This only works if it has never had a shift on the calendar. Otherwise deactivate it instead.',
      confirmLabel: 'Delete template',
      danger: true,
    })
    if (!yes) return
    setBusyId(t.id)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(`/api/schedule/templates/${t.id}?hard=true`, { method: 'DELETE' })
      const data = await res.json().catch(() => ({}))
      if (data.error === 'template_in_use') {
        failWith('This template was kept', data.message || 'This template has shifts on the calendar, so it cannot be deleted. Deactivate it instead.')
        return
      }
      if (!res.ok || data.success === false) {
        failWith('Could not delete this template', data.error || 'Failed to delete')
        return
      }
      setNotice(`"${t.name}" was deleted.`)
      await fetchTemplates()
    } catch {
      failWith('Could not delete this template', 'Network error, please try again')
    } finally {
      setBusyId(null)
    }
  }

  // TPLCLONE.1 — fetchTemplates clears the error banner as it starts, so it
  // runs FIRST and the outcome is written after it: a warning set before the
  // re-read would be wiped by it.
  async function handleCopied(result) {
    setShowCopy(false)
    await fetchTemplates()
    setNotice(cloneResultNotice(result, result.fromName))
    if (result.warning) failWith('Templates copied, but the calendar did not fully follow', result.warning)
  }

  // SHIFTTPL.1 — `display_order` has existed since the table did and nothing
  // ever wrote it, so every template sat at 0 and the list fell back to
  // start_time. Moving a row writes a dense 0..n-1 order for the ACTIVE list
  // and PUTs only the rows whose number actually changed (a display_order-only
  // PUT is the one edit the route does not regenerate blocks for).
  async function moveTemplate(id, delta) {
    if (busyId) return
    const ordered = activeTemplates.slice()
    const from = ordered.findIndex((t) => t.id === id)
    const to = from + delta
    if (from < 0 || to < 0 || to >= ordered.length) return
    const [moved] = ordered.splice(from, 1)
    ordered.splice(to, 0, moved)

    setBusyId(id)
    setError(null)
    setNotice(null)
    try {
      for (const [index, t] of ordered.entries()) {
        if (t.display_order === index) continue
        const res = await fetch(`/api/schedule/templates/${t.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ display_order: index }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok || data.success === false) {
          // Stop at the first refusal and re-read: a half-applied order is
          // still a valid order, and guessing at the rest would hide it.
          failWith('Could not save the new order', data.error || 'The order was only partly saved')
          break
        }
      }
      await fetchTemplates()
    } catch {
      failWith('Could not save the new order', 'Network error, please try again')
    } finally {
      setBusyId(null)
    }
  }

  const activeTemplates = templates.filter(t => t.active)
  const inactiveTemplates = templates.filter(t => !t.active)

  const loadFailed = !!error && errorTitle === LOAD_FAILED

  const copyButton = copySources.length > 0 && (
    <Button type="button" variant="secondary" icon={Copy} className="max-md:h-11" onClick={() => { setNotice(null); setShowCopy(true) }}>
      Copy from another studio
    </Button>
  )

  return (
    <div>
      <PageHeader
        title="Shift templates"
        context={<>{user.activeLocation?.name}: define your demand windows (when the studio needs coaches)</>}
        action={(
          <div className="flex flex-wrap items-center gap-2">
            {copyButton}
            <Button type="button" icon={Plus} className="max-md:h-11" onClick={() => openForm('new')}>New shift</Button>
          </div>
        )}
      />

      {notice && (
        <div
          className="mb-4 flex items-start gap-2 rounded-lg bg-tone-mint p-3 text-sm text-tone-mint-ink"
          role="status"
          data-testid="template-notice"
        >
          <Check size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div>{notice}</div>
        </div>
      )}

      {error && (
        <ScheduleErrorBanner
          title={errorTitle}
          message={error}
          // Retry re-reads the list, which only answers a failed LOAD. A
          // refused delete is not retryable, and offering it would read as
          // "try again and it might work".
          onRetry={loadFailed ? fetchTemplates : undefined}
          busy={loading}
          onDismiss={() => setError(null)}
        />
      )}

      {loading ? (
        <Loading label="Loading templates..." />
      ) : loadFailed && templates.length === 0 ? null : activeTemplates.length === 0 ? (
        <EmptyState
          icon={<Clock size={24} />}
          title="No shift templates yet"
          description="Create your first shift to start building rosters"
          action={(
            // TPLCLONE.1 — an empty studio (Hatch Street had none) is exactly
            // where copying another studio's templates saves the most typing.
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button type="button" icon={Plus} className="max-md:h-11" onClick={() => openForm('new')}>Create shift</Button>
              {copyButton}
            </div>
          )}
        />
      ) : (
        <>
          <ul className={LIST}>
            {activeTemplates.map((t, index) => (
              <TemplateRow
                key={t.id}
                template={t}
                first={index === 0}
                last={index === activeTemplates.length - 1}
                busy={busyId != null}
                busyId={busyId}
                required={requiredNamesFor(t.id)}
                usual={usualNamesFor(t)}
                onMove={moveTemplate}
                onEdit={openForm}
                onDeactivate={handleDeactivate}
                onDelete={handleDelete}
              />
            ))}
          </ul>

          {inactiveTemplates.length > 0 && (
            <section className="mt-8">
              <h2 className="mb-2 text-lg font-bold text-un1t-text">Inactive</h2>
              <ul className={LIST}>
                {inactiveTemplates.map(t => (
                  <li key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                    <div className="flex min-w-0 flex-[1_1_260px] items-center gap-3">
                      <span className="h-8 w-1.5 shrink-0 rounded-full opacity-60" style={{ backgroundColor: t.color }} aria-hidden="true" />
                      <span className="min-w-0 break-words text-sm tabular-nums text-un1t-subtle">{t.name} ({formatTime(t.start_time)}–{formatTime(t.end_time)})</span>
                    </div>
                    <div className="flex items-center gap-2 max-md:[&>button]:h-11">
                      <Button type="button" variant="secondary" size="sm" aria-label={`Reactivate the ${t.name} template`}
                        onClick={() => setTemplateActive(t.id, true)} disabled={busyId === t.id}>
                        Reactivate
                      </Button>
                      {/* SHIFTTPL.1 — the deactivated list is where a template
                          created by mistake ends up, so this is where deleting
                          it for good has to be reachable. */}
                      <Button type="button" variant="ghost" size="sm" aria-label={`Delete the ${t.name} template permanently`}
                        onClick={() => handleDelete(t)} disabled={busyId === t.id}>
                        Delete
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {showForm && (
        <TemplateFormModal
          template={typeof showForm === 'object' ? showForm : null}
          onSave={handleSave}
          onClose={() => setShowForm(false)}
          error={formError}
          qualificationTypes={editorTypesFor(typeof showForm === 'object' ? showForm.id : null)}
          requiredIds={requiredIdsFor(typeof showForm === 'object' ? showForm.id : null)}
          staffOptions={studioStaff}
        />
      )}

      {showCopy && (
        <CopyTemplatesModal
          sources={copySources}
          target={{ id: locationId, name: user.activeLocation?.name || 'this studio' }}
          onClose={() => setShowCopy(false)}
          onDone={handleCopied}
        />
      )}
      {askDialog}
    </div>
  )
}
