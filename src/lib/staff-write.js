// Pure logic extracted from PUT /api/staff/[id] (Plan C2b.1). These
// functions have NO DB or network access — they're the testable core
// of the staff-update flow. The route still owns orchestration + the
// UniFi/DB side-effects (extracted in C2b.2). Each function reproduces
// the previously-inline behavior exactly; the characterization tests
// pin it.

import { closeDoorsAfterLeaving, doorsStillOnFrom, recordStudioDeparture } from '@/lib/staff-archive'
import { OWNER_ASSIGNABLE_ROLES, MASTER_ASSIGNABLE_ROLES } from '@/lib/schemas'
import { diffPermissionsBlob, hydratePermissions, mergeTemplates } from '@shared/permissions'
import { splitCompFromProfilePatch, upsertCompensationForProfile, getCompensationForProfile } from '@/lib/profile-compensation'
import { recalcAllowancesForYears } from '@/lib/time-off-leave'
import { yearsTouchedByDates } from '@/lib/leave-prorata'
import { allowanceYearIn } from '@/lib/allowance-year'
import { logError } from '@/lib/log'
import { readActiveConnections } from '@/lib/connection-registry'
import {
  getUnifiConfig, findOrCreateUnifiUser,
  syncUnifiUserPolicyForRole, revokeUnifiUserPolicies, UnifiError,
} from '@/lib/unifi-access'

const PROFILE_PATCH_KEYS = [
  'full_name', 'permissions', 'active', 'employment_type',
  'annual_salary', 'hourly_rate', 'contracted_hours_per_week',
  'annual_leave_entitlement', 'overtime_rate',
]

/** Build the profiles update patch from a validated body — only keys
 * actually present (undefined keys are skipped; null/false are kept). */
export function buildStaffProfilePatch(body) {
  const patch = {}
  for (const key of PROFILE_PATCH_KEYS) {
    if (body[key] !== undefined) patch[key] = body[key]
  }
  return patch
}

const ROLE_PRECEDENCE = { owner: 1, manager: 2, head_coach: 3, reception: 4, staff: 5 }

/** Recompute profiles.role: master flag wins, else the highest-
 * precedence role across the current assignments, else the fallback. */
export function computeProfileRole({ isMaster, assignmentRoles, fallbackRole }) {
  if (isMaster) return 'master'
  const highest = [...(assignmentRoles || [])]
    .sort((a, b) => (ROLE_PRECEDENCE[a] || 99) - (ROLE_PRECEDENCE[b] || 99))[0]
  return highest || fallbackRole || 'staff'
}

/** Owner/master assignment-scope authorization. Returns null when
 * allowed, or { status, error } to return from the route. Pure mirror
 * of the inline guard (route ~lines 165-207). */
export function assertOwnerAssignmentScope({ isMaster, callerOwnerLocationIds, targetLocationIds, assignments }) {
  if (!isMaster) {
    const owned = new Set(callerOwnerLocationIds || [])
    const overlap = (targetLocationIds || []).some(l => owned.has(l))
    if (!overlap) {
      return { status: 403, error: 'You can only edit staff assigned to a location where you are an owner.' }
    }
    if (assignments) {
      for (const a of assignments) {
        if (!owned.has(a.location_id)) {
          return { status: 403, error: 'You can only manage assignments at locations where you are an owner.' }
        }
        if (!OWNER_ASSIGNABLE_ROLES.includes(a.role)) {
          return { status: 403, error: `Role '${a.role}' cannot be granted by an owner.` }
        }
      }
    }
    return null
  }
  if (assignments) {
    for (const a of assignments) {
      if (!MASTER_ASSIGNABLE_ROLES.includes(a.role)) {
        return { status: 403, error: `Role '${a.role}' is not a valid per-location role.` }
      }
    }
  }
  return null
}

/** Compute the FULL desired-state assignment list from the request.
 * Master → the body verbatim. Owner → body rows at owned locations,
 * plus every existing row at a NON-owned location preserved verbatim
 * (role, is_default, door access, and the permissions blob — mig 058).
 * Then normalise to exactly one is_default. Pure mirror of route lines
 * 285-322.
 *
 * NOTE: in the master path the body `assignments` objects are pushed by
 * reference, so the single-default normalisation below can mutate
 * `assignments[i].is_default` in place (matching the original inline
 * route behaviour). Callers should not reuse the input array afterward
 * expecting it untouched. */
export function computeDesiredAssignments({ isMaster, callerOwnerLocationIds, assignments, existingLinks }) {
  const links = existingLinks || []
  const desired = []
  if (isMaster) {
    for (const a of assignments) desired.push(a)
  } else {
    const owned = new Set(callerOwnerLocationIds || [])
    for (const a of assignments) {
      if (owned.has(a.location_id)) desired.push(a)
    }
    for (const link of links) {
      if (!owned.has(link.location_id)) {
        desired.push({
          location_id: link.location_id,
          role: link.role,
          is_default: link.is_default,
          unifi_door_access: link.unifi_door_access,
          permissions: link.permissions || {},
        })
      }
    }
  }

  if (desired.length > 0 && !desired.some(a => a.is_default)) {
    desired[0].is_default = true
  }
  let seenDefault = false
  for (const a of desired) {
    if (a.is_default) {
      if (seenDefault) a.is_default = false
      else seenDefault = true
    }
  }
  return desired
}

/** PERM-AUDIT.3 — reduce each assignment's permissions blob to the
 * SPARSE diff vs its effective role base (code defaults + the
 * location's role template, mig 364) before it hits the DB.
 *
 * This is what makes per-user permissions inherit again: a stored
 * blob only pins the keys an admin deliberately changed, so role
 * changes, role-template edits and future code-default changes all
 * flow through automatically. The editors keep sending FULL hydrated
 * blobs (their save shape is unchanged); the server owns the diff.
 *
 * Idempotent: an already-sparse blob diffs to itself. Non-boolean
 * extras riding on .mobile (layout, lead_time_overrides) are
 * preserved. The template fetch failing degrades to diffing against
 * code defaults only — worst case a few extra keys are stored, never
 * a lost override. */
export async function sparsifyAssignmentPermissions({ db, assignments, employmentType = null }) {
  const list = assignments || []
  const locIds = [...new Set(list.map(a => a.location_id).filter(Boolean))]
  let templates = []
  if (locIds.length > 0) {
    try {
      const { data } = await db
        .from('location_role_permissions')
        .select('location_id, role, employment_type, permissions')
        .in('location_id', locIds)
      templates = data || []
    } catch {
      templates = []
    }
  }
  // RECEPTION.2 (mig 367) — the diff base includes the target's
  // employment-type variant layered over the role's 'all' template,
  // matching exactly what the resolver will use for this user.
  const rowFor = (locId, role, emp) =>
    templates.find(t => t.location_id === locId && t.role === role && t.employment_type === emp)?.permissions || null
  const templateFor = (locId, role) =>
    mergeTemplates(
      rowFor(locId, role, 'all'),
      employmentType ? rowFor(locId, role, employmentType) : null
    )
  return list.map(a => ({
    ...a,
    permissions: diffPermissionsBlob(
      a.permissions || {},
      hydratePermissions(null, a.role, templateFor(a.location_id, a.role))
    ),
  }))
}

/** Build the profile_locations row for one desired assignment. PURE —
 * the synced-at timestamp + the per-location UniFi user id are injected
 * (the route does the UniFi sync, this just shapes the DB row). Pure
 * mirror of route lines ~294-328.
 *
 * Optional-key semantics (all mirror unifi_user_id's null/string/omit):
 *   - unifi_door_ids (mig 182) / ac_device_ids (mig 210): null clears,
 *     [] = empty allowlist, array = exactly those, omit leaves the DB
 *     value unchanged (key omitted).
 *   - geofence_exempt (mig 463): boolean (non-true coerces to false),
 *     omit leaves the DB value unchanged (key omitted). */
export function buildAssignmentRow({ id, assignment, wantsDoor, unifiUserId, syncedAt }) {
  const a = assignment
  return {
    profile_id: id,
    location_id: a.location_id,
    role: a.role,
    is_default: !!a.is_default,
    unifi_door_access: wantsDoor,
    unifi_synced_at: syncedAt,
    unifi_user_id: unifiUserId,
    permissions: a.permissions || {},
    ...(Object.prototype.hasOwnProperty.call(a, 'geofence_exempt')
      ? { geofence_exempt: a.geofence_exempt === true } : {}),
    ...(Object.prototype.hasOwnProperty.call(a, 'unifi_door_ids')
      ? { unifi_door_ids: a.unifi_door_ids === null ? null : (a.unifi_door_ids || []) } : {}),
    ...(Object.prototype.hasOwnProperty.call(a, 'ac_device_ids')
      ? { ac_device_ids: a.ac_device_ids === null ? null : (a.ac_device_ids || []) } : {}),
  }
}

/** Apply the profile-level update + the compensation dual-write
 * (SECURITY.1 / mig 152) for a staff PUT. Writes buildStaffProfilePatch(body)
 * to `profiles`, then the 5 comp fields to `profile_compensation`
 * (undefined skipped, null clears). Pure mirror of route lines ~190-215.
 * Returns { ok:true } or { ok:false, error } — the route maps a failure
 * to a 400. NO UniFi/door-access here (that's a later increment).
 *
 * ACTIVEUSER.1 — two additions. `extraPatch` rides the SAME profiles UPDATE
 * (the deactivating transition clears the legacy door flag with it, as DELETE
 * does). And a failure reports `profileWritten`: the compensation upsert runs
 * AFTER the profiles write, so "failed" used to hide the fact that `active`
 * had already flipped — the route must still ban/unban the login for a flip
 * that landed. */
export async function applyStaffProfileWrite({ db, id, body, actorId, extraPatch = null }) {
  const profileUpdates = { ...buildStaffProfilePatch(body), ...(extraPatch || {}) }
  let profileWritten = false
  if (Object.keys(profileUpdates).length > 0) {
    const { error } = await db.from('profiles').update(profileUpdates).eq('id', id)
    if (error) return { ok: false, error: error.message, profileWritten: false }
    profileWritten = true
  }

  const { compFields } = splitCompFromProfilePatch({
    annual_salary:             body.annual_salary,
    hourly_rate:               body.hourly_rate,
    contracted_hours_per_week: body.contracted_hours_per_week,
    annual_leave_entitlement:  body.annual_leave_entitlement,
    overtime_rate:             body.overtime_rate,
    employment_start_date:     body.employment_start_date,
    employment_end_date:       body.employment_end_date,
  })
  const cleanComp = Object.fromEntries(
    Object.entries(compFields).filter(([, v]) => v !== undefined)
  )
  // LEAVEPRORATA.1 — a changed start or leaving date recalculates the saved
  // allowances it moves. Read the old dates first so a year the person no
  // longer starts in is recalculated back too.
  const datesInPatch = 'employment_start_date' in cleanComp || 'employment_end_date' in cleanComp
  const before = datesInPatch ? await getCompensationForProfile(db, id) : null
  if (Object.keys(cleanComp).length > 0) {
    const compResult = await upsertCompensationForProfile(db, id, cleanComp, { actorId })
    if (!compResult.ok) {
      const msg = /employment_dates_order/.test(compResult.error || '')
        ? 'The last day must be on or after the start date'
        : `compensation: ${compResult.error}`
      return { ok: false, error: msg, profileWritten }
    }
  }
  if (before) {
    const after = {
      start: 'employment_start_date' in cleanComp ? cleanComp.employment_start_date || null : before.employment_start_date,
      end: 'employment_end_date' in cleanComp ? cleanComp.employment_end_date || null : before.employment_end_date,
    }
    if (after.start !== before.employment_start_date || after.end !== before.employment_end_date) {
      const years = yearsTouchedByDates(
        [{ start: before.employment_start_date, end: before.employment_end_date }, after],
        allowanceYearIn(),
      )
      const { error: recalcErr } = await recalcAllowancesForYears(db, id, years)
      // The dates are saved; a failed recalc leaves the old totals, which a
      // second save repairs. Say so rather than report success.
      if (recalcErr) {
        logError('staff-write', 'allowance recalc after date change failed', { id, err: recalcErr.message })
        return { ok: false, error: 'Dates saved, but the holiday allowance could not be recalculated. Save again to retry.', profileWritten }
      }
    }
  }
  return { ok: true, profileWritten }
}

// ── ACTIVEUSER.1 — the DOOR side of "deactivate", shared by both writers ─────
// DELETE /api/staff/[id] always revoked UniFi door policies and cleared the
// door flags; PUT { active:false } (the form's Active toggle) did neither, so
// "deactivated" meant two different things depending on which control was
// pressed. Both now call these two, with DELETE's semantics.

/** Revoke every UniFi door policy the person holds. Runs BEFORE anything is
 * written: on the first failure it answers `{ status: 502, error }` and the
 * caller must return it having written NOTHING — better than silently leaving
 * an ex-employee with working doors. Null means every revoke went through. */
export async function revokeDoorAccessForDeactivation({ db, links, outcome = 'Profile not deactivated.' }) {
  for (const link of links || []) {
    if (!link.unifi_door_access || !link.unifi_user_id || !link.locations) continue
    // INTEG-A2 dual-read: registry row first, legacy settings.unifi otherwise.
    const cfg = await getUnifiConfig(db, link.locations)
    if (!cfg.configured) {
      // A studio with no door system has nothing to turn off. Settings that
      // could not be read look the same, and there the doors may be on.
      const { error } = await readActiveConnections(db, link.locations.id, ['unifi'])
      if (!error) continue
      return {
        status: 502,
        error: `Could not read the door settings at ${link.locations.name}, so their doors may still be on. ${outcome}`,
      }
    }
    try {
      await revokeUnifiUserPolicies(cfg, link.unifi_user_id)
    } catch (e) {
      const msg = e instanceof UnifiError ? e.message : `UniFi revoke failed: ${e.message || e}`
      return {
        status: 502,
        error: `Could not revoke UniFi door access at ${link.locations.name} — ${msg}. ${outcome}`,
      }
    }
  }
  return null
}

/** Clear every per-location door flag so anyone reading
 * profile_locations.unifi_door_access sees the deactivation at once. The
 * policies are already revoked at UniFi by now, so a failure here is a stale
 * FLAG, not an open door: logged, never a reason to fail the deactivation. */
export async function clearLocationDoorFlags({ db, id }) {
  const { error } = await db
    .from('profile_locations')
    .update({ unifi_door_access: false })
    .eq('profile_id', id)
  if (error) logError('staff-write', 'could not clear door flags on deactivate', { profileId: id, err: error })
  return { error: error || null }
}

/** Sync a staff member's profile_locations to the desired-state list:
 * (1) revoke door policies + delete rows no longer desired, (2) insert
 * new / update existing rows with per-row UniFi door sync. Returns the
 * aggregated { unifiErrors } (the route surfaces them as a 502 without
 * rolling back the DB writes — they're independent per-location). Pure
 * mirror of the route's two inline loops. Uses applyDoorAccessChange +
 * buildAssignmentRow (same module) and the @/lib/unifi-access helpers. */
export async function syncStaffAssignments({ db, id, targetBefore, desired, desiredIds, existingByLocation, actorId = null }) {
  const unifiErrors = []

  // 1. Revoke + delete rows that are no longer in the desired set.
  for (const link of (targetBefore.profile_locations || [])) {
    if (desiredIds.has(link.location_id)) continue
    let doorsOff = !link.unifi_door_access
    let doorsError = null
    if (link.unifi_door_access && link.unifi_user_id && link.locations) {
      // INTEG-A2 dual-read: registry row first, legacy settings.unifi otherwise.
      const cfg = await getUnifiConfig(db, link.locations)
      if (cfg.configured) {
        try {
          await revokeUnifiUserPolicies(cfg, link.unifi_user_id)
          doorsOff = true
        } catch (e) {
          // Their access goes all the same. The archived link keeps the UniFi
          // user, so the Archived tab can show it and try again.
          doorsError = e instanceof UnifiError ? e.message : `UniFi revoke failed: ${e.message || e}`
        }
      } else {
        doorsError = 'The door system is not set up, or its settings could not be read.'
      }
    }
    // STAFFARCH.1 — they stay on the Archived tab of the studio they left.
    const recorded = await recordStudioDeparture({ db, link: { ...link, profile_id: id, unifi_door_access: !doorsOff }, actorId })
    if (doorsError) unifiErrors.push(`${link.locations.name}: they no longer have access, but their doors may still be on. Turn them off ${recorded ? 'from the Archived tab' : 'in UniFi'}. (${doorsError})`)
    const { error: deleteError } = await db.from('profile_locations')
      .delete()
      .eq('profile_id', id)
      .eq('location_id', link.location_id)
    if (deleteError) {
      logError('staff-write', 'could not remove a studio', { profileId: id, locationId: link.location_id, err: deleteError })
      unifiErrors.push(`${link.locations?.name || 'A studio'}: they could not be removed from this studio. Save again to retry.`)
    }
  }

  // 2. Insert new rows + update existing rows. UniFi sync happens
  //    as part of the iteration so we capture role + door-access
  //    intent in one pass.
  for (const a of desired) {
    const existing = existingByLocation[a.location_id]
    const wantsDoor = !!a.unifi_door_access

    // STAFFARCH.1 — back at a studio whose doors never went off. The new row
    // clears that record, so it must carry the door, or not be added at all.
    // Read before any door is given: it is the door state they start from.
    let stillOn = null
    if (!existing) {
      try {
        stillOn = await doorsStillOnFrom(db, id, a.location_id)
        // Linked to a different UniFi user now: a row holds one, so the old one goes first.
        if (stillOn && a.unifi_user_id && a.unifi_user_id !== stillOn.unifi_user_id) {
          const { open } = await closeDoorsAfterLeaving({ db, id, locationId: a.location_id })
          if (open) throw new Error('They were not added back to a studio, because the door access they had there before could not be turned off. Save again to retry.')
          stillOn = null
        }
      } catch (e) {
        unifiErrors.push(e.message)
        continue
      }
    }
    const prior = existing || stillOn

    // Do the UniFi sync against THIS location with the role this
    // user will have AT THIS location. Critically, the role is
    // a.role (per-location) — not profiles.role.
    let unifiUserId = prior?.unifi_user_id || null

    // Manual UniFi user link (mig 120 attendance picker). If the
    // assignment payload includes an explicit unifi_user_id key:
    //   - string  → set the link to that id (overrides the existing
    //               value AND skips findOrCreateUnifiUser, since the
    //               operator picked exactly which UniFi user to use)
    //   - null    → clear the link
    //   - missing → leave behaviour unchanged (auto-create on toggle)
    // This is what the staff edit page uses to attach a CRM profile
    // to a pre-existing UniFi user that doesn't share the email
    // findOrCreateUnifiUser would otherwise look up.
    const manualLinkProvided = Object.prototype.hasOwnProperty.call(a, 'unifi_user_id')
    if (manualLinkProvided) {
      unifiUserId = a.unifi_user_id || stillOn?.unifi_user_id || null
    }

    // ONBOARD.1 — the door state that is TRUE after this pass. It follows the
    // toggle only once UniFi agreed; on a failure it stays as it was.
    const hadDoor = prior?.unifi_door_access === true
    let doorOn = wantsDoor
    let oldUserRevoked = false
    let syncedAt = new Date().toISOString()

    // A studio being added has no joined row yet: read it, or the toggle would
    // be saved on with no door ever given.
    let locationRow = existing?.locations || null
    let locationUnread = false
    const leaveOn = !!stillOn && !wantsDoor
    if (!locationRow && !leaveOn && (wantsDoor || hadDoor)) {
      const { data, error } = await db.from('locations').select('id, name, settings').eq('id', a.location_id).maybeSingle()
      locationRow = data || null
      locationUnread = !!error || !data
      if (locationUnread) logError('staff-write', 'could not read a studio to change its doors', { profileId: id, locationId: a.location_id, err: error })
    }

    if (leaveOn) {
      doorOn = true
      syncedAt = null
      unifiErrors.push('Their doors were never turned off when they left, so they are shown as on. Turn them off and save.')
    } else if (locationUnread) {
      doorOn = hadDoor
      unifiUserId = hadDoor ? prior.unifi_user_id : unifiUserId
      syncedAt = prior?.unifi_synced_at ?? null
      unifiErrors.push('The studio could not be read, so door access was not changed. Save again to retry.')
    } else if (locationRow) {
      try {
        // Doors that were on go off first: when the toggle is off, and when a
        // different UniFi user (or none) is linked, or the old one keeps a
        // working door. No settings means nothing was turned off, and a failed
        // settings read looks the same, so it is never saved as off.
        const linkChanged = hadDoor && prior.unifi_user_id !== unifiUserId
        if (hadDoor && prior.unifi_user_id && (!wantsDoor || linkChanged)) {
          const cfg = await getUnifiConfig(db, locationRow)
          if (!cfg.configured) {
            throw new UnifiError(`${locationRow.name || 'This studio'}: their doors could not be turned off, because the door system is not set up or its settings could not be read.`)
          }
          await revokeUnifiUserPolicies(cfg, prior.unifi_user_id)
          oldUserRevoked = true
        }
        if (wantsDoor || !oldUserRevoked || (linkChanged && unifiUserId)) unifiUserId = await applyDoorAccessChange({
          db,
          profile: targetBefore,
          location: locationRow,
          enable: wantsDoor,
          role: a.role,
          existingUnifiUserId: unifiUserId,
          // When the operator manually picked a specific UniFi user,
          // skip the find-or-create lookup — we want THIS user, not
          // whoever happens to share the staff member's email.
          skipFindOrCreate: manualLinkProvided && !!unifiUserId,
        })
      } catch (e) {
        const msg = e instanceof UnifiError
          ? e.message
          : `UniFi sync failed at ${locationRow.name || 'location'}: ${e.message || e}`
        unifiErrors.push(msg)
        // Don't apply the door toggle change for this location, but
        // DO still apply role + is_default change. The toggle stays
        // at its previous state so UI / DB / UniFi don't diverge.
        doorOn = hadDoor && !oldUserRevoked
        if (doorOn) unifiUserId = prior.unifi_user_id
        syncedAt = prior?.unifi_synced_at ?? null
        // A failed grant may still have landed. Take it back; if that fails
        // too, record the doors as on with the user id, so they can be seen
        // and turned off. Doors that were on already stay as they were.
        const inDoubt = e?.doorsInDoubtFor
        const alreadyRecorded = doorOn && prior.unifi_user_id === inDoubt
        if (inDoubt && !alreadyRecorded && !(await takeBackDoors(db, locationRow, inDoubt, { profileId: id, locationId: a.location_id }))) {
          doorOn = true
          unifiUserId = inDoubt
          unifiErrors.push(`${locationRow.name || 'This studio'}: their doors may be on, so they are shown as on. Save again, or turn them off.`)
        }
      }
    } else if (manualLinkProvided) {
      // No location row joined (rare), but a manual link was set —
      // honour it without doing any UniFi calls.
      // unifiUserId already holds the manual value above.
    }

    const row = buildAssignmentRow({
      id,
      assignment: a,
      wantsDoor: doorOn,
      unifiUserId,
      syncedAt,
    })

    const { error: rowError } = existing
      ? await db.from('profile_locations')
        .update(row)
        .eq('profile_id', id)
        .eq('location_id', a.location_id)
      : await db.from('profile_locations').insert(row)
    if (rowError) {
      logError('staff-write', 'could not save a studio assignment', { profileId: id, locationId: a.location_id, err: rowError })
      unifiErrors.push(`${locationRow?.name || 'A studio'}: their role there could not be saved. Save again to retry.`)
      // Doors given in this pass now have no row that records them.
      const newlyGiven = doorOn && unifiUserId && (!hadDoor || unifiUserId !== prior.unifi_user_id)
      if (newlyGiven && locationRow && !(await takeBackDoors(db, locationRow, unifiUserId, { profileId: id, locationId: a.location_id }))) {
        unifiErrors.push(`${locationRow.name || 'This studio'}: their doors may still be on. Check them in UniFi.`)
      }
    }
  }

  return { unifiErrors }
}

// Apply a per-location door-access toggle. Returns the unifi_user_id
// that should be persisted on the profile_locations row (or null if
// nothing should change).
//
// Throws UnifiError on failure — the caller surfaces the message to
// the API consumer without persisting the toggle change in
// profile_locations, so the UI state stays consistent with reality.
export async function applyDoorAccessChange({ db, profile, location, enable, role, existingUnifiUserId, skipFindOrCreate = false }) {
  // INTEG-A2 dual-read: registry row first, legacy settings.unifi
  // otherwise. `db` is optional — without it (older callers / tests)
  // this is exactly the legacy read.
  const cfg = await getUnifiConfig(db, location)

  if (!enable) {
    if (cfg.configured && existingUnifiUserId) {
      await revokeUnifiUserPolicies(cfg, existingUnifiUserId)
    }
    return existingUnifiUserId || null
  }

  // Toggle ON requires a fully-configured UniFi instance for THIS location.
  if (!cfg.configured) {
    throw new UnifiError(
      `UniFi Access is not configured for ${location.name || 'this location'}. ` +
      `Add the host, API token and policy IDs in Location settings before ` +
      `enabling door access here.`
    )
  }
  // skipFindOrCreate=true → operator picked the UniFi user manually
  // via the staff edit picker (mig 120). Use the id they chose without
  // looking up by email or creating a new UniFi user. existingUnifiUserId
  // is already the operator-picked value at this point.
  const unifiUserId = existingUnifiUserId
    || (skipFindOrCreate ? null : await findOrCreateUnifiUser(cfg, profile))
  if (!unifiUserId) {
    throw new UnifiError('No UniFi user id available to sync policies for — pick a UniFi user in the staff edit page or rely on the auto-create flow.')
  }
  try {
    await syncUnifiUserPolicyForRole(cfg, unifiUserId, role)
  } catch (e) {
    // The call may have landed before it failed (a timeout). Say whose doors
    // are now in doubt, so the caller can take them back.
    throw Object.assign(e instanceof Error ? e : new UnifiError(String(e)), { doorsInDoubtFor: unifiUserId })
  }
  return unifiUserId
}

/** Takes back doors given in this pass. True only when UniFi confirmed it. */
async function takeBackDoors(db, location, unifiUserId, ref) {
  try {
    const cfg = await getUnifiConfig(db, location)
    if (!cfg.configured) return false
    await revokeUnifiUserPolicies(cfg, unifiUserId)
    return true
  } catch (err) {
    logError('staff-write', 'could not take back doors after a failed save', { ...ref, unifiUserId, err })
    return false
  }
}
