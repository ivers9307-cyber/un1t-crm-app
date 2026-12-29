'use client'

import { useState, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui'
import NoteStrip from './NoteStrip'
import StaffDevicesCard from './settings/StaffDevicesCard'
import {
  OWNER_ASSIGNABLE_ROLES, MASTER_ASSIGNABLE_ROLES,
} from '@/lib/schemas'
import {
  WEB_PERMISSIONS as allPermissions,
  MOBILE_PERMISSIONS as allMobilePermissions,
  hydratePermissions,
  mergeTemplates,
} from '@shared/permissions'
import AccountSection from './staff-form/AccountSection'
import DangerZone from './staff-form/DangerZone'
import FormMenu, { FormGroup } from './staff-form/FormMenu'
import JobSection from './staff-form/JobSection'
import MasterSection from './staff-form/MasterSection'
import OrgAdminCard from './staff-form/OrgAdminCard'
import PermissionsSection from './staff-form/PermissionsSection'
import PhoneSection from './staff-form/PhoneSection'
import StudiosSection from './staff-form/StudiosSection'
import { buildStaffSaveBody, payBasisOf } from './staff-form/save-body'
import { positionOf, positionPermissions } from '@/lib/job-positions'
import { contractPlan, planBeforeSaving } from '@/lib/contract-rules'

/**
 * Wizard-style staff form (mig 051 per-location roles).
 *
 * The user can be assigned to multiple locations, each with its OWN
 * role + door access + default flag. Master is a separate platform-
 * wide flag — owners can't grant or revoke it.
 *
 * Authorization in the UI mirrors the server-side checks:
 *   master:  can grant master flag, add/edit any location, any role
 *   owner:   can NOT grant master, can only add/edit assignments at
 *            locations they themselves are owner at, role limited
 *            to OWNER_ASSIGNABLE_ROLES (which includes 'owner' per
 *            mig 051 — owner-at-X can mint another owner-at-X).
 *
 * Assignments at locations the caller is NOT owner at are shown
 * read-only (so an owner can see "this person is also at Stillorgan
 * as head_coach" but can't edit that row). The server preserves
 * those rows on save.
 */
export default function StaffForm({
  staff,
  locations,
  callerIsMaster = false,
  callerOwnerLocationIds = [],
  // PERM-AUDIT.3 — operator-edited role templates (mig 364), keyed
  // { [location_id]: { [role]: sparseTemplateBlob } }. Hydration and
  // the role-default baseline both honour the template so toggles
  // show the TRUE effective state at each location.
  roleTemplates = {},
  // SAAS-4 (mig 417) — org list + this staff member's current
  // org-admin grants for the master-only Organisation Admin card.
  // Only the edit page passes these (and only for master callers).
  organizations = [],
  orgAdminOrgIds = [],
  // STAFFFORMSETTINGS.1 (review N1) — the page's studios read failed, so
  // `locations` is empty for a reason other than "there are none". The form
  // still renders, says so, and cannot be saved.
  locationsLoadFailed = false,
  // LOOK.7.3 — the same for the role templates. Without them every switch
  // that follows a customised role would be saved as set for this person.
  roleTemplatesLoadFailed = false,
  // The organisation list or this person's grants did not load.
  orgAdminLoadFailed = false,
  // LEAVEPRORATA.1 — { start, end, loadFailed } from profile_compensation
  // (mig 877). Kept off `staff` on purpose: STAFF_EDITOR_FIELDS are profiles
  // columns. The new-staff page passes nothing.
  employmentDates = null,
  // C18 ORGROLE.1 — the staff device fleet (GET /api/staff-devices) is for
  // organisation admins of the active org; the page decides and passes it.
  canSeeDevices = false,
  // ONBOARD.2 — { [location_id]: [why doors should wait] }, as last saved.
  doorReasons = {},
  // ONBOARD.4 — { [organization_id]: templates the rules use }. The add page only.
  contractRules = null,
}) {
  const isEdit = !!staff
  const router = useRouter()

  // Master can grant any role (incl. another master flag); owner
  // can grant any per-location role (including owner) but not master.
  const allowedRoles = callerIsMaster ? MASTER_ASSIGNABLE_ROLES : OWNER_ASSIGNABLE_ROLES
  const callerScope = useMemo(
    () => new Set(callerOwnerLocationIds),
    [callerOwnerLocationIds]
  )

  // Role template for (location, role, employmentType) — null when
  // the operator has never customised that role at that location
  // (code defaults apply). RECEPTION.2 (mig 367): roleTemplates is
  // keyed { locId: { role: { all, fte, contractor, casual } } } —
  // the employment-type variant layers over the 'all' base, matching
  // the server-side resolution exactly.
  function templateFor(locationId, role, employmentType) {
    const variants = roleTemplates?.[locationId]?.[role]
    if (!variants) return null
    return mergeTemplates(
      variants.all || null,
      employmentType ? variants[employmentType] || null : null
    )
  }

  // Build a populated permissions blob for an assignment of `role` at
  // `locationId`. Each new assignment starts at the role's EFFECTIVE
  // defaults (code defaults + the location's role template for the
  // form's employment type); admin can flip individual toggles
  // afterwards. The full blob is sent on save; the SERVER reduces it
  // to the sparse diff vs this same baseline (PERM-AUDIT.3), so
  // untouched toggles keep inheriting.
  // NOTE: reads the form's current employment_type, so it must only
  // be called after the form state below is initialised (all current
  // call sites are render-time or event handlers, which qualify).
  // Initial hydration (initialAssignments) deliberately uses
  // templateFor directly with the target's stored employment type.
  function defaultPermsForRole(role, locationId = null, employmentType = null) {
    const emp = employmentType ?? form.employment_type ?? staff?.employment_type ?? 'fte'
    return hydratePermissions(null, role, templateFor(locationId, role, emp))
  }

  // Hydrate per-assignment permissions from the staff payload via the
  // shared canonical helper (also used by the mobile editor): the
  // role's effective defaults (code + template) are merged UNDER the
  // stored blob — web keys AND the mobile sub-object — so toggles
  // render the effective state even for keys the sparse blob doesn't
  // pin (PR #754 Q1, PERM-AUDIT.3). Stored explicit values always win.
  const targetEmploymentType = staff?.employment_type || 'fte'
  const initialAssignments = (staff?.assignments || []).map(a => ({
    ...a,
    permissions: hydratePermissions(a.permissions, a.role, templateFor(a.location_id, a.role, targetEmploymentType)),
  }))

  // STAFFPROFILEPICK.1 — every `staff.<field>` read here must be in
  // STAFF_EDITOR_FIELDS (src/lib/staff-fields.js): the edit page selects and
  // passes exactly that list, and tests/staff-profile-to-client.test.js
  // fails until a new field is added there too (a field the page does not
  // send would render as a default and be saved back over the real value).
  const [form, setForm] = useState({
    full_name: staff?.full_name || '',
    email: staff?.email || '',
    is_master: !!staff?.is_master,
    active: staff?.active ?? true,
    // assignments: [{ location_id, role, is_default, unifi_door_access, permissions }]
    // permissions is per-assignment (mig 058) — see defaultPermsForRole above.
    assignments: initialAssignments,
    employment_type: staff?.employment_type || 'fte',
    annual_salary: staff?.annual_salary || '',
    hourly_rate: staff?.hourly_rate || '',
    pay_basis: payBasisOf({ annual_salary: staff?.annual_salary, hourly_rate: staff?.hourly_rate }),
    contracted_hours_per_week: staff?.contracted_hours_per_week ?? 40,
    annual_leave_entitlement: staff?.annual_leave_entitlement ?? 20,
    overtime_rate: staff?.overtime_rate || '',
    employment_start_date: employmentDates?.start || '',
    employment_end_date: employmentDates?.end || '',
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  // ACTIVEUSER.1 — a save can succeed AND carry a `warning` (the Active toggle
  // went off but their login could not be disabled, or was deliberately kept).
  // Navigating away on success would throw it away unread.
  const [notice, setNotice] = useState(null)

  // Which assignment's permissions are currently being edited. Set
  // to the first editable assignment's location_id by default; the
  // tab strip above the permissions sections lets the admin switch.
  const firstEditableId = (form.assignments.find(a => callerScope.has(a.location_id)) || form.assignments[0])?.location_id
  const [selectedPermLocationId, setSelectedPermLocationId] = useState(firstEditableId || null)
  // Keep selectedPermLocationId in sync if assignments change underneath us.
  if (selectedPermLocationId && !form.assignments.some(a => a.location_id === selectedPermLocationId)) {
    const fallback = form.assignments[0]?.location_id || null
    if (fallback !== selectedPermLocationId) setSelectedPermLocationId(fallback)
  }
  const selectedAssignment = form.assignments.find(a => a.location_id === selectedPermLocationId) || null
  const selectedLocationName = locations.find(l => l.id === selectedPermLocationId)?.name || ''
  const selectedPerms = selectedAssignment?.permissions || defaultPermsForRole('staff')
  const selectedMobilePerms = selectedPerms.mobile || {}
  // PERM-AUDIT.3 — the role's effective baseline (code defaults +
  // this location's role template) for the selected assignment.
  // Drives the "override" dots and the reset affordance: a toggle
  // matching this baseline is inherited (not stored on save); a
  // toggle differing from it is a per-user override (stored).
  const selectedRoleBase = selectedAssignment
    ? defaultPermsForRole(selectedAssignment.role, selectedAssignment.location_id)
    : defaultPermsForRole('staff')
  const selectedRoleBaseMobile = selectedRoleBase.mobile || {}

  // APPROVALS-PERCAT.1 — hide the location-gate-only approvals_inbox from
  // the per-user grant picker; render the six per-category grants grouped.
  const webGrantItems = allPermissions.filter((p) => !p.locationGateOnly && p.group !== 'approvals')
  const approvalGrantItems = allPermissions.filter((p) => p.group === 'approvals')

  // Reset the selected assignment back to pure role inheritance.
  function resetSelectedToRoleDefaults() {
    if (!selectedAssignment) return
    updateAssignment(selectedAssignment.location_id, {
      permissions: {
        ...selectedRoleBase,
        // Keep the non-permission extras (lead-time overrides ride on
        // .mobile) — resetting toggles shouldn't wipe reminder tuning.
        mobile: {
          ...selectedRoleBase.mobile,
          ...(selectedMobilePerms.lead_time_overrides !== undefined
            ? { lead_time_overrides: selectedMobilePerms.lead_time_overrides } : {}),
          ...(selectedMobilePerms.layout !== undefined
            ? { layout: selectedMobilePerms.layout } : {}),
        },
      },
    })
  }

  // Computed view of the assignments — split into editable (caller can
  // touch) and read-only (caller is not owner at that location, so the
  // row is preserved server-side without modification).
  const editableAssignments = form.assignments.filter(a => callerScope.has(a.location_id))
  const readOnlyAssignments = form.assignments.filter(a => !callerScope.has(a.location_id))

  // Locations the caller could ADD to this user that aren't already
  // assigned. Master gets every location; owner gets only their owned ones.
  const assignedIds = new Set(form.assignments.map(a => a.location_id))
  const addableLocations = locations
    .filter(l => callerScope.has(l.id) && !assignedIds.has(l.id))

  // permissions (per-assignment, mig 058). Switching the tab strip
  // above the permissions sections rebinds the helpers to a
  // different assignment — same toggle logic, different scope.
  function patchSelectedPerms(patch) {
    if (!selectedPermLocationId) return
    setForm(prev => ({
      ...prev,
      assignments: prev.assignments.map(a =>
        a.location_id === selectedPermLocationId
          ? { ...a, permissions: { ...a.permissions, ...patch } }
          : a
      ),
    }))
  }
  function patchSelectedMobilePerms(patch) {
    if (!selectedPermLocationId) return
    setForm(prev => ({
      ...prev,
      assignments: prev.assignments.map(a =>
        a.location_id === selectedPermLocationId
          ? {
              ...a,
              permissions: {
                ...a.permissions,
                mobile: { ...(a.permissions?.mobile || {}), ...patch },
              },
            }
          : a
      ),
    }))
  }
  function togglePermission(key) {
    patchSelectedPerms({ [key]: !selectedPerms[key] })
  }
  function toggleMobilePermission(key) {
    patchSelectedMobilePerms({ [key]: !selectedMobilePerms[key] })
  }
  function setAllMobilePermissions(on) {
    const perms = {}
    allMobilePermissions.forEach(p => { perms[p.key] = on })
    if (!selectedPermLocationId) return
    setForm(prev => ({
      ...prev,
      assignments: prev.assignments.map(a =>
        a.location_id === selectedPermLocationId
          ? { ...a, permissions: { ...a.permissions, mobile: { ...(a.permissions?.mobile || {}), ...perms } } }
          : a
      ),
    }))
  }
  function setAllPermissions(on) {
    const perms = {}
    allPermissions.forEach(p => { perms[p.key] = on })
    if (!selectedPermLocationId) return
    setForm(prev => ({
      ...prev,
      assignments: prev.assignments.map(a =>
        a.location_id === selectedPermLocationId
          ? {
              ...a,
              permissions: { ...perms, mobile: a.permissions?.mobile || {} },
            }
          : a
      ),
    }))
  }

  // Reset an assignment's permissions to the role default whenever
  // its role changes (e.g. promoting a staff to manager grants
  // manager defaults at THAT location only). Per-assignment shadow
  // map keyed by location_id so manual tweaks aren't overwritten on
  // every render.
  const [lastRoleByLocation, setLastRoleByLocation] = useState(() => {
    const m = {}
    for (const a of (staff?.assignments || [])) m[a.location_id] = a.role
    return m
  })
  for (const a of form.assignments) {
    if (a.role && a.role !== lastRoleByLocation[a.location_id]) {
      // Schedule the reset for next render to avoid mid-render mutation
      // of two pieces of state. Functional setState in a microtask.
      Promise.resolve().then(() => {
        setLastRoleByLocation(prev => ({ ...prev, [a.location_id]: a.role }))
        setForm(prev => ({
          ...prev,
          assignments: prev.assignments.map(x =>
            x.location_id === a.location_id
              ? { ...x, permissions: positionPermissions(x.position, a.role, defaultPermsForRole(a.role, a.location_id)) }
              : x
          ),
        }))
      })
    }
  }

  // RECEPTION.2 — same treatment when the employment TYPE changes:
  // the role-template variant shifts (contractor staff can inherit
  // different defaults than FTE staff), so re-baseline the affected
  // assignments to the new effective defaults. Only assignments whose
  // baseline ACTUALLY differs between the two employment types are
  // reset — in the common no-variant case manual tweaks survive.
  const [lastEmploymentType, setLastEmploymentType] = useState(staff?.employment_type || 'fte')
  if (form.employment_type && form.employment_type !== lastEmploymentType) {
    const prevEmp = lastEmploymentType
    const nextEmp = form.employment_type
    Promise.resolve().then(() => {
      setLastEmploymentType(nextEmp)
      setForm(prev => ({
        ...prev,
        assignments: prev.assignments.map(x => {
          const before = templateFor(x.location_id, x.role, prevEmp)
          const after = templateFor(x.location_id, x.role, nextEmp)
          if (JSON.stringify(before) === JSON.stringify(after)) return x
          return { ...x, permissions: positionPermissions(x.position, x.role, defaultPermsForRole(x.role, x.location_id, nextEmp)) }
        }),
      }))
    })
  }

  function addAssignment(locationId) {
    setForm(prev => {
      const role = allowedRoles.includes('staff') ? 'staff' : allowedRoles[0]
      const next = [...prev.assignments, {
        location_id: locationId,
        role,
        is_default: prev.assignments.length === 0,
        unifi_door_access: false,
        // Per-location permissions (mig 058) — start at the role's
        // effective defaults (code + template) for this location;
        // admin can flip individual toggles afterwards via the
        // permissions tab strip.
        permissions: defaultPermsForRole(role, locationId),
      }]
      return { ...prev, assignments: next }
    })
    // Auto-select the newly-added assignment so the permissions
    // tab strip surfaces it without an extra click.
    setSelectedPermLocationId(locationId)
  }

  function removeAssignment(locationId) {
    setForm(prev => {
      const remaining = prev.assignments.filter(a => a.location_id !== locationId)
      // Promote a new default if we just removed the default-flagged one
      if (remaining.length > 0 && !remaining.some(a => a.is_default)) {
        // Prefer an editable assignment as the new default, else the first
        const idx = remaining.findIndex(a => callerScope.has(a.location_id))
        const promoteIdx = idx >= 0 ? idx : 0
        remaining[promoteIdx] = { ...remaining[promoteIdx], is_default: true }
      }
      return { ...prev, assignments: remaining }
    })
  }

  function updateAssignment(locationId, patch) {
    setForm(prev => ({
      ...prev,
      assignments: prev.assignments.map(a => {
        if (a.location_id !== locationId) {
          // If we're setting a new default, others must clear theirs
          if (patch.is_default) return { ...a, is_default: false }
          return a
        }
        return { ...a, ...patch }
      }),
    }))
  }

  // Picking a job sets the role. The switches start again only when the job
  // changes what they should be: a new role (the reset above), or to or from a
  // cleaner. Naming the job of someone already here changes nothing else.
  function pickPosition(locationId, key) {
    setForm(prev => ({
      ...prev,
      assignments: prev.assignments.map(a => {
        if (a.location_id !== locationId) return a
        const next = positionOf(key)
        const reset = next.role !== a.role || !!next.reduced !== !!positionOf(a.position)?.reduced
        return {
          ...a, position: key, role: next.role,
          ...(reset ? { permissions: positionPermissions(key, next.role, defaultPermsForRole(next.role, locationId)) } : {}),
        }
      }),
    }))
  }

  // ONBOARD.4 — the contract they will get, judged on what would be saved.
  const home = form.assignments.find(a => a.is_default) || form.assignments[0]
  const homeOrg = locations.find(l => l.id === home?.location_id)?.organization_id
  const contractLine = contractRules && homeOrg ? planBeforeSaving(contractPlan({
    person: { role: form.is_master ? 'master' : home.role, employment_type: form.employment_type }, role: home.role,
    pay: buildStaffSaveBody({ form, isEdit }), templates: contractRules[homeOrg],
  })) : ''

  // Something stored could not be read, so a save could write over it.
  const cannotSave = locationsLoadFailed || roleTemplatesLoadFailed

  async function handleSubmit(e) {
    e.preventDefault()
    if (cannotSave) return
    setError(null)

    if (form.assignments.length === 0 && !form.is_master) {
      setError('Assign this person to at least one studio (or grant the master flag).')
      return
    }

    setSaving(true)

    const url = isEdit ? `/api/staff/${staff.id}` : '/api/staff'
    const method = isEdit ? 'PUT' : 'POST'
    const payload = buildStaffSaveBody({ form, isEdit, datesLoadFailed: employmentDates?.loadFailed })

    let data
    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      data = await res.json()
    } catch {
      // No readable answer: it may or may not have been saved.
      setError(isEdit
        ? 'No answer came back, so this may not be saved. Everything you typed is still here. Check your connection and save again.'
        : 'No answer came back, so this person may or may not have been added. Everything you typed is still here. Check the team list before trying again.')
      return
    } finally {
      setSaving(false)
    }

    if (data.success && (data.warning || data.notice)) {
      // `notice` (review round 3): a reactivation that landed, with the one
      // thing the operator now has to do by hand (door access stays off).
      setNotice([data.warning, data.notice].filter(Boolean).join(' '))
      router.refresh()
    } else if (data.success) {
      router.push(isEdit ? '/settings' : '/settings/staff?tab=setup')
      router.refresh()
    } else {
      const issues = Array.isArray(data.issues) && data.issues.length
        ? data.issues.map(i => `${i.path || '(root)'}: ${i.message}`).join('; ')
        : null
      const base = issues ? `${data.error || 'Failed to save'}: ${issues}` : (data.error || 'Failed to save')
      // ACTIVEUSER.1 (review S5) — a FAILED save can still carry a login
      // `warning` (the Active flip landed, then the pay write failed).
      setError([base, data.warning].filter(Boolean).join(' '))
    }
  }

  const showOrgAdmin = callerIsMaster && isEdit && !!staff?.id && (organizations.length > 0 || orgAdminLoadFailed)
  const hasStudios = form.assignments.length > 0
  const canClose = isEdit && !!staff?.id
  const groups = [
    { id: 'staff-contact', label: 'Contact details' },
    callerIsMaster && { id: 'staff-platform', label: 'Platform access' },
    { id: 'staff-studios', label: 'Studios' },
    { id: 'staff-job', label: 'Job and pay' },
    hasStudios && { id: 'staff-permissions', label: 'Permissions' },
    hasStudios && { id: 'staff-phone', label: 'Phone app' },
    canClose && { id: 'staff-danger', label: 'Deactivate or delete' },
  ].filter(Boolean)

  return (
    <div className="xl:grid xl:grid-cols-[168px_minmax(0,1fr)] xl:gap-6">
      <FormMenu groups={groups} label="Parts of this form" />
      <form onSubmit={handleSubmit} className="min-w-0 space-y-6">
        {locationsLoadFailed && (
          <NoteStrip>Couldn&apos;t load studios. Reload before editing. Nothing can be saved until they load.</NoteStrip>
        )}
        {roleTemplatesLoadFailed && (
          <NoteStrip>Couldn&apos;t load the permissions set for each role, so the switches below may be wrong. Reload before editing. Nothing can be saved until they load.</NoteStrip>
        )}

        <FormGroup id="staff-contact" label="Contact details">
          <AccountSection
            callerIsMaster={callerIsMaster} form={form} isEdit={isEdit} setForm={setForm} staffId={staff?.id}
          />
        </FormGroup>

        {/* The master flag and the organisation grants: master callers only. The
            grants save on their own (PUT /api/staff/[id]/org-admin): they are a
            whole list, not part of the profile payload. */}
        {callerIsMaster && (
          <FormGroup id="staff-platform" label="Platform access">
            <MasterSection form={form} setForm={setForm} />
            {showOrgAdmin && (
              <OrgAdminCard
                staffId={staff.id} organizations={organizations} initialOrgIds={orgAdminOrgIds} loadFailed={orgAdminLoadFailed}
              />
            )}
          </FormGroup>
        )}

        <FormGroup id="staff-studios" label="Studios">
          <StudiosSection
            addAssignment={addAssignment} addableLocations={addableLocations} allowedRoles={allowedRoles}
            editableAssignments={editableAssignments} form={form} isEdit={isEdit} locations={locations}
            readOnlyAssignments={readOnlyAssignments} removeAssignment={removeAssignment}
            updateAssignment={updateAssignment} pickPosition={pickPosition} doorReasons={doorReasons}
          />
        </FormGroup>

        <FormGroup id="staff-job" label="Job and pay">
          <JobSection employmentDates={employmentDates} form={form} setForm={setForm} contractLine={contractLine} />
        </FormGroup>

        {/* Per studio (mig 058): the studio picked here also decides whose
            phone settings show in the next group. */}
        {hasStudios && (
          <FormGroup id="staff-permissions" label="Permissions">
            <PermissionsSection
              approvalGrantItems={approvalGrantItems} callerScope={callerScope} form={form} locations={locations}
              resetSelectedToRoleDefaults={resetSelectedToRoleDefaults}
              selectedLocationName={selectedLocationName} selectedPermLocationId={selectedPermLocationId}
              selectedPerms={selectedPerms} selectedRoleBase={selectedRoleBase}
              setAllPermissions={setAllPermissions} setSelectedPermLocationId={setSelectedPermLocationId}
              togglePermission={togglePermission} webGrantItems={webGrantItems}
            />
          </FormGroup>
        )}

        {hasStudios && (
          <FormGroup id="staff-phone" label="Phone app">
            <PhoneSection
              form={form} isEdit={isEdit} locations={locations}
              patchSelectedMobilePerms={patchSelectedMobilePerms} selectedAssignment={selectedAssignment}
              selectedLocationName={selectedLocationName} selectedMobilePerms={selectedMobilePerms}
              selectedPermLocationId={selectedPermLocationId} selectedRoleBaseMobile={selectedRoleBaseMobile}
              setAllMobilePermissions={setAllMobilePermissions} staffEmail={staff?.email} staffId={staff?.id}
              toggleMobilePermission={toggleMobilePermission}
            />
          </FormGroup>
        )}

        {/* STAFF-DEV.6 — edit only: a profile that doesn't exist yet has no devices. */}
        {isEdit && staff?.id && canSeeDevices && <StaffDevicesCard profileId={staff.id} />}

        {/* Always in reach, with what the last save said right above the button. */}
        <div className="sticky bottom-0 z-10 space-y-3 border-t border-un1t-border bg-un1t-bg py-3">
          {error && <NoteStrip>{error}</NoteStrip>}
          {notice && <NoteStrip tone="apricot">Saved. {notice}</NoteStrip>}
          <Button type="submit" loading={saving} disabled={cannotSave} className="max-md:min-h-[44px] max-md:w-full">
            {saving ? 'Saving…' : isEdit ? 'Save changes' : 'Create team member'}
          </Button>
        </div>

        {/* Inside the form, so every button there is type="button". */}
        {canClose && (
          <FormGroup id="staff-danger" label="Deactivate or delete">
            <DangerZone
              staffId={staff.id}
              staffName={form.full_name || staff.email}
              isActive={form.active}
              callerIsMaster={callerIsMaster}
            />
          </FormGroup>
        )}
      </form>
    </div>
  )
}
