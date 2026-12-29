/** How a stored person is paid: by the hour with a rate and no salary. */
export function payBasisOf(staff) {
  return !(Number(staff?.annual_salary) > 0) && Number(staff?.hourly_rate) > 0 ? 'hourly' : 'salary'
}

// The request the staff form saves with, from what is on screen.
export function buildStaffSaveBody({ form, isEdit, datesLoadFailed }) {
  // Per-location permissions (mig 058). Each assignment carries its
  // own permissions blob (web flat + mobile sub-object). The server
  // writes them to profile_locations.permissions; profile.permissions
  // is no longer read by hasPermission().
  const payload = {
    full_name: form.full_name,
    is_master: form.is_master,
    assignments: form.assignments.map(a => ({
      location_id: a.location_id,
      role: a.role,
      position: a.position || null,
      is_default: !!a.is_default,
      unifi_door_access: !!a.unifi_door_access,
      // Manual UniFi user link (mig 120 attendance picker). Sending
      // `null` clears the link, a string sets it, omitting the key
      // leaves whatever the server already has unchanged. We always
      // send the current state so the operator's "Auto" choice
      // (null) reliably wipes the link.
      unifi_user_id: a.unifi_user_id || null,
      // GEO-ATT (mig 463) — mobile geofence attendance opt-out.
      // Always sent so the toggle reliably writes both directions.
      geofence_exempt: !!a.geofence_exempt,
      // UNIFI-DOORS-SCOPE (mig 182) — door allowlist for studio
      // mgmt. Always sent so toggling the picker reliably clears
      // or replaces the existing array. Empty array = no doors;
      // null is reserved for the manager+ legacy "all doors"
      // fallback and isn't reachable from this form.
      unifi_door_ids: Array.isArray(a.unifi_door_ids) ? a.unifi_door_ids : [],
      // AC-ROLE.1 — send the tri-state as-is: null = inherit role
      // default, [] = explicit none, [ids] = those. Always present so
      // buildAssignmentRow writes it (it already round-trips null).
      ac_device_ids: a.ac_device_ids === undefined ? null : a.ac_device_ids,
      permissions: a.permissions || {},
    })),
    active: form.active,
    employment_type: form.employment_type,
    // ONBOARD.1 — an employee has a salary OR an hourly rate, never both.
    annual_salary: form.employment_type === 'fte' && form.pay_basis !== 'hourly' && form.annual_salary ? Number(form.annual_salary) : null,
    hourly_rate: (form.employment_type === 'contractor' || (form.employment_type === 'fte' && form.pay_basis === 'hourly')) && form.hourly_rate
      ? Number(form.hourly_rate) : null,
    contracted_hours_per_week: form.employment_type === 'fte' ? Number(form.contracted_hours_per_week) : null,
    annual_leave_entitlement: form.employment_type === 'fte' ? Number(form.annual_leave_entitlement) : null,
    overtime_rate: form.employment_type === 'fte' && form.overtime_rate ? Number(form.overtime_rate) : null,
  }
  // LEAVEPRORATA.1 — never when they failed to load (blank would clear the
  // real ones). ONBOARD.2: a contractor starts and leaves too.
  if (!datesLoadFailed) {
    payload.employment_start_date = form.employment_start_date || null
    payload.employment_end_date = form.employment_end_date || null
  }

  if (!isEdit) {
    payload.email = form.email
    // No password — Supabase Auth sends an invitation email and the
    // new user sets their own credential at /reset-password. The admin
    // never handles the password.
  }
  return payload
}
